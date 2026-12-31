// New versions of Baton for somebody who has installed a finished one. The owner of a checkout builds their own (updates.ts), and hears nothing here.
// Once a day a small file is read that lies beside the newest release on GitHub: which version it is, what is new, and the checksums of its files.
// Nothing is loaded before the person says so, and nothing is put in place while an agent works. On a Mac a script does that, because Baton has to
// end for it (scripts/swap.sh); on Linux the new one lies beside the old one, which works on until it is closed.
import { spawn } from "node:child_process";
import { chmodSync, closeSync, cpSync, existsSync, openSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { prefs } from "./config.ts";
import { kv } from "./db.ts";
import { emit } from "./hub.ts";
import { LINUX } from "./os.ts";
import type { Release } from "./types.ts";
import { buildOf } from "./updates.ts";
import { DATA, HOME, ensureDir, log, now, readJson, run, writeJson } from "./util.ts";
import { BUILD, VERSION } from "./version.ts";

const PAGE = "https://github.com/MuzzyBear54/baton",
  FROM = process.env.BATON_RELEASES || `${PAGE}/releases/latest/download`,
  /** What brings the newest version onto any computer. */ LINE =
    "curl -fsSL https://raw.githubusercontent.com/MuzzyBear54/baton/main/install.sh | bash",
  /** The same for a package that pacman knows: install.sh would find it in its way. */ PACMAN = `mkdir -p ~/.cache/baton-bin && cd ~/.cache/baton-bin && curl -fsSLO ${PAGE}/releases/latest/download/PKGBUILD && makepkg -sif`,
  DAY = 24 * 3600_000,
  EVERY = +(process.env.BATON_BUSY_EVERY || 10_000),
  LARGEST = 400e6,
  DIR = join(DATA, "updates"),
  LAST = join(DIR, "last.json");
const no = (m: string) => Object.assign(new Error(m), { expected: true });

/** What the release says about itself (scripts/manifest.ts). */
interface Manifest {
  version: string;
  notes: string;
  files: Record<string, { sha256: string; size: number }>;
}
/** Is version `a` newer than `b`? Only plain ones, "4.10.0" after "4.9.2". Whatever looks different is not. */
export function newer(a: string, b: string): boolean {
  const n = (s: string) => /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/.exec(s)?.slice(1).map(Number);
  const x = n(a),
    y = n(b);
  if (!x || !y) return false;
  const i = x.findIndex((v, k) => v !== y[k]);
  return i >= 0 && x[i] > y[i];
}
export function read(s: string): Manifest {
  const j = JSON.parse(s),
    files: Manifest["files"] = {};
  if (typeof j?.version !== "string" || !/^\d+\.\d+\.\d+$/.test(j.version)) throw no("The release does not say which version it is");
  for (const [k, v] of Object.entries<any>(j.files || {}))
    if (/^[\w.+-]{1,120}$/.test(k) && /^[0-9a-f]{64}$/.test(v?.sha256) && v.size > 0 && v.size < LARGEST)
      files[k] = { sha256: v.sha256, size: v.size };
  // The notes are text from outside: a link in them leads to a page and never to a file of this computer.
  const notes = String(j.notes || "")
    .slice(0, 6000)
    .replace(/\]\((?!https:\/\/)[^)]*\)/g, "]");
  return { version: j.version, notes, files };
}

// ---------------------------------------------------------------- how this one was installed
const beside = dirname(process.execPath);
/** The app that runs, when it is a finished one that was downloaded. */
const appOf = () => {
  const a = process.env.BATON_APP || join(beside, "../..");
  return a.endsWith(".app") ? a : "";
};
/** user: Baton's own archive in the home folder. apt, pacman: a package of the system, which only its manager may change. */
const how = (): Pick<Release, "how" | "line"> => {
  const by = LINUX ? readJson<{ how?: string }>(join(beside, "build.json"))?.how : "user";
  return { how: by === "user" ? "here" : "command", line: by === "pacman" ? PACMAN : LINE };
};
const file = (v: string) => (LINUX ? `baton-${v}-linux-${process.arch}.tar.gz` : `Baton-${v}-mac-${process.arch}.zip`);

let state: Release = { on: false, state: "none", how: "here", line: LINE },
  found: Manifest | null = null,
  busy: () => boolean = () => true,
  /** Which run counts. One that was cancelled finds out by it, also when the next has begun already. */ turn = 0,
  timer: Timer | null = null;
export const release = () => ({ ...state, look: prefs.newVersions });
function put(x: Partial<Release>) {
  state = { ...state, ...x };
  emit({ t: "release", v: release() });
}

// ---------------------------------------------------------------- is there a newer one
async function get(name: string, max: number, ms: number): Promise<Uint8Array> {
  const r = await fetch(`${FROM}/${name}`, { signal: AbortSignal.timeout(ms), headers: { "user-agent": "Baton" } });
  if (!r.ok) throw no(r.status === 404 ? "There is no release yet" : `GitHub answered with ${r.status}`);
  const l: Uint8Array[] = [];
  let n = 0;
  for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
    n += c.length;
    if (n > max) throw no("What came is larger than it should be");
    l.push(c);
  }
  return Buffer.concat(l);
}
/** Asks now. By itself it says nothing about a failure: the next day is soon enough. */
export async function look(asked = false): Promise<Release> {
  if (!state.on || ["loading", "waiting", "installing"].includes(state.state)) return release();
  try {
    const m = read(Buffer.from(await get("latest.json", 200_000, 20_000)).toString("utf8")),
      is = newer(m.version, VERSION);
    kv.set("release", { at: now(), found: is ? m : null });
    found = is ? m : null;
    put({
      at: now(),
      ...(asked ? { why: undefined } : {}), // why the last one did not arrive stays until somebody has looked
      ...(is
        ? { state: "new", version: m.version, notes: m.notes, url: `${PAGE}/releases/tag/v${m.version}` }
        : { state: "none", version: undefined, notes: undefined, url: undefined }),
    });
  } catch (e: any) {
    log("release", e?.message || e);
    if (asked) throw e?.expected ? e : no("GitHub could not be reached");
  }
  return release();
}

// ---------------------------------------------------------------- putting it in place
/** Loads it and looks at it. What is not exactly the file that the release names is thrown away. */
async function load(m: Manifest): Promise<string> {
  const name = file(m.version),
    is = m.files[name];
  if (!is) throw no("This release has nothing for this computer");
  tidy();
  const data = await get(name, is.size, 15 * 60_000);
  if (data.length !== is.size || new Bun.CryptoHasher("sha256").update(data).digest("hex") !== is.sha256)
    throw no("The download is damaged. Try again");
  const f = join(ensureDir(DIR), name);
  writeFileSync(f, data, { mode: 0o600 });
  return f;
}
/** The version before stays, in case somebody wants it back. */
const tidy = () => {
  if (existsSync(DIR)) for (const f of readdirSync(DIR)) if (f !== "previous.app") rmSync(join(DIR, f), { recursive: true, force: true });
};
const tool = async (what: string, cmd: string[]) => {
  const r = await run(cmd, { timeout: 180_000 });
  if (r.code) {
    log("release", what, r.err.slice(0, 400));
    throw no(what);
  }
};
/** A Mac: the new app, checked and signed with this Mac's key, beside the one that runs. */
async function stage(m: Manifest, zip: string): Promise<{ app: string; next: string }> {
  const at = appOf(),
    app = at && existsSync(at) ? realpathSync(at) : "", // where it really lies: from there to there the last step is one rename
    box = join(DIR, "new"),
    fresh = join(box, "Baton.app"),
    id = async (a: string) =>
      (await run(["/usr/bin/plutil", "-extract", "CFBundleIdentifier", "raw", join(a, "Contents/Info.plist")])).out.trim();
  if (!app) throw no("Baton does not know where it is installed");
  if (app.includes("/AppTranslocation/")) throw no("macOS runs Baton from a hidden place. Move it to the Applications folder first");
  if (existsSync(join(HOME, "Library/LaunchAgents", `${await id(app)}-host.plist`)))
    throw no("This Mac holds the sessions for others and starts Baton by itself. Update it as docs/MAC_MINI_SETUP.md says");
  await tool("The download could not be opened", ["/usr/bin/ditto", "-x", "-k", zip, box]);
  await tool("The new app is not complete", ["/usr/bin/codesign", "--verify", "--deep", fresh]);
  const b = buildOf(fresh);
  if (b?.version !== m.version || !b.release || (await id(fresh)) !== (await id(app)))
    throw no("The download is not the Baton it should be");
  // With the script of the app that runs. The key is of this Mac, so what macOS has allowed Baton stays allowed.
  await tool("The new app could not be signed", ["/bin/bash", join(app, "Contents/Resources/sign.sh"), fresh]);
  const next = join(dirname(app), ".Baton.new.app");
  try {
    rmSync(next, { recursive: true, force: true });
    try {
      renameSync(fresh, next);
    } catch {
      cpSync(fresh, next, { recursive: true, verbatimSymlinks: true }); // another disk
    }
  } catch {
    try {
      rmSync(next, { recursive: true, force: true });
    } catch {}
    throw no(
      `Baton may not write into ${dirname(app)}, or the disk is full. Move Baton into the Applications folder of your home, then try again`,
    );
  }
  return { app, next };
}
/** Goes on when Baton has ended, and with it everything that runs in it. */
function swap(app: string, next: string, version: string) {
  // The script lies in the app that it moves away, so a copy of it runs.
  const s = join(DIR, "swap.sh"),
    out = openSync(join(ensureDir(join(DATA, "logs")), "install.log"), "a", 0o600);
  cpSync(join(app, "Contents/Resources/swap.sh"), s);
  chmodSync(s, 0o700);
  writeJson(LAST, { from: VERSION, to: version, at: now() });
  put({ state: "installing" });
  spawn("/bin/bash", [s, next, app, join(DIR, "previous.app"), ...(process.env.BATON_APP ? [] : [String(process.pid)])], {
    detached: true,
    stdio: ["ignore", out, out],
  }).unref();
  closeSync(out);
}
/** Loads the new version, waits until nothing would be interrupted, and puts it in place. */
export async function install(): Promise<Release> {
  const m = found;
  if (!m || !["new", "failed"].includes(state.state)) throw no("There is no newer version");
  if (state.how === "command") throw no("Baton was installed as a package. Use the line below in a terminal");
  const mine = ++turn;
  put({ state: "loading", why: undefined });
  // One after the other: a run that was cancelled may still be reading or signing in the same folder.
  before = before
    .then(() => work(m, () => mine !== turn))
    .catch((e: any) => {
      log("release", e?.message || e);
      if (mine !== turn) return;
      put({ state: "failed", why: e?.expected ? e.message : "The new version could not be installed" });
    });
  return release();
}
let before: Promise<unknown> = Promise.resolve();
async function work(m: Manifest, gone: () => boolean) {
  if (gone()) return;
  const f = await load(m);
  if (gone()) return;
  if (LINUX) {
    await tool("The download could not be opened", ["tar", "-xzf", f, "-C", DIR]);
    await tool("The new version could not be installed", [join(DIR, "baton/install")]);
    tidy();
    found = null;
    kv.set("release", { at: now(), found: null });
    return put({ state: "ready" });
  }
  const { app, next } = await stage(m, f);
  if (gone()) return rmSync(next, { recursive: true, force: true });
  put({ state: "waiting" });
  // Free twice in a row: a turn that follows another at once is not cut in between.
  for (let calm = 0; calm < 2; calm = busy() ? 0 : calm + 1) {
    await Bun.sleep(calm ? Math.min(EVERY, 3000) : EVERY);
    if (gone()) return rmSync(next, { recursive: true, force: true });
  }
  swap(app, next, m.version);
}
export function cancel(): Release {
  if (!["loading", "waiting"].includes(state.state)) throw no("It is being installed already");
  turn++;
  put({ state: "new" });
  return release();
}

/** `works`: would ending Baton interrupt anything? */
export function beginReleases(works: () => boolean) {
  busy = works;
  state = { ...state, on: !!BUILD.release || !!process.env.BATON_RELEASES, ...how() };
  if (!state.on) return;
  // Did the last one arrive?
  const l = readJson<{ to: string; at: number }>(LAST);
  if (l && l.to !== VERSION && newer(l.to, VERSION))
    state = {
      ...state,
      why: `Baton ${l.to} could not be put in place. What went wrong stands in ${join(basename(DATA), "logs/install.log")}`,
    };
  tidy();
  // What was found before Baton was closed still holds, unless it is this one by now.
  const had = kv.get<{ at: number; found?: Manifest | null }>("release");
  if (had?.found && newer(had.found.version, VERSION)) {
    found = had.found;
    state = { ...state, state: "new", version: found.version, notes: found.notes, url: `${PAGE}/releases/tag/v${found.version}` };
  }
  state = { ...state, at: had?.at };
  const go = () => {
    if (prefs.newVersions && now() - (kv.get<{ at: number }>("release")?.at || 0) > DAY) look();
  };
  setTimeout(go, +(process.env.BATON_RELEASE_WAIT || 20_000));
  timer = setInterval(go, 6 * 3600_000);
  timer.unref?.();
}
