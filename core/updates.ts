// Which build of Baton is installed, which one is ready, and who waits to install one. For Settings, and for scripts/guard.ts, which install.sh
// and build.sh call. Nothing here ends a process: an installer that was replaced or cancelled finds that out itself and gives up.
import { closeSync, constants, existsSync, openSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { LINUX } from "./os.ts";
import type { Build, Installer, Updates } from "./types.ts";
import { DATA, HOME, WARY, ensureDir, now, readJson, run, sleep, tilde, writeJson } from "./util.ts";
import { BUILD } from "./version.ts";

export const APP = join(HOME, "Applications/Baton.app");
/** Who waits or installs, and the apps that build.sh has finished, the last one first. */
const FILE = join(DATA, "installer.json"),
  BUILDS = join(DATA, "builds.json");
const no = (m: string) => Object.assign(new Error(m), { expected: true });

// ---------------------------------------------------------------- builds
/** What an app says about itself. Builds from before 28 Dec 2026 name no commit; for them the time of the file has to do. */
export function buildOf(app: string): Build | null {
  const f = join(app, "Contents/Info.plist");
  try {
    const s = readFileSync(f, "utf8"),
      get = (k: string) => s.match(new RegExp(`<key>${k}</key>\\s*<string>([^<]*)</string>`))?.[1],
      version = get("CFBundleShortVersionString");
    if (!version) return null;
    const x = JSON.parse(get("BatonBuild") || "{}");
    return {
      version,
      built: Number(x.built) || Math.round(statSync(f).mtimeMs),
      ...(/^[0-9a-f]{40}$/.test(x.commit) ? { commit: x.commit as string } : {}),
      ...(x.dirty ? { dirty: true } : {}),
      ...(x.release ? { release: true } : {}),
    };
  } catch {
    return null;
  }
}
export const describe = (b: Build) =>
  `Baton ${b.version} (${b.commit ? b.commit.slice(0, 7) : "commit unknown"}${b.dirty ? " with changes" : ""}, built ${new Date(
    b.built,
  ).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })})`;

/** Ancestry never changes, so every pair is asked for once. */
const kin = new Map<string, boolean>();
/** Is commit `a` contained in `b`? null: no Git here knows both. */
async function contains(a: string, b: string, dirs: string[]): Promise<boolean | null> {
  const had = kin.get(a + b);
  if (had !== undefined) return had;
  for (const d of new Set(dirs)) {
    const r = await run(["/usr/bin/git", ...WARY, "-C", d, "merge-base", "--is-ancestor", a, b], { timeout: 5000 });
    if (r.code > 1) continue;
    kin.set(a + b, !r.code);
    return !r.code;
  }
  return null;
}
/**
 * How build `a` stands to `b`. The commit decides, and only for the same one the time: an old commit that was built a minute ago is still old.
 * "apart": each has something the other lacks, or nobody here can say.
 */
export async function order(a: Build, b: Build, dirs: string[]): Promise<"same" | "newer" | "earlier" | "older" | "apart"> {
  const byTime = a.built === b.built ? "same" : a.built > b.built ? "newer" : "earlier";
  if (!a.commit && !b.commit) return byTime === "earlier" ? "older" : byTime;
  if (!a.commit || !b.commit) return a.commit ? "newer" : "older";
  if (a.commit === b.commit) return byTime;
  if (await contains(b.commit, a.commit, dirs)) return "newer";
  return (await contains(a.commit, b.commit, dirs)) ? "older" : "apart";
}
/** The signature is the last step of a build. */
const whole = (app: string) => existsSync(join(app, "Contents/_CodeSignature/CodeResources"));
/** The checkout in whose dist/ an app lies. */
const repoOf = (app: string) => dirname(dirname(app));

export const noteBuild = (app: string) =>
  locked(() => {
    const l: string[] = readJson(BUILDS) || [];
    writeJson(BUILDS, [app, ...l.filter((x) => x !== app && existsSync(x))].slice(0, 20));
  });
/** The newest finished build, in whatever worktree, that has all that the installed one has and more. */
async function newest(): Promise<Updates["ready"]> {
  const is = buildOf(APP);
  let best: Updates["ready"] = null;
  for (const app of (readJson<string[]>(BUILDS) || []).filter(whole)) {
    const build = buildOf(app),
      than = best?.build || is,
      dirs = [repoOf(app)];
    if (build && (!than || (await order(build, than, dirs)) === "newer")) best = { app, build };
  }
  return best;
}
/** Why this build should not replace the installed one, or nothing. */
async function tooOld(b: Build, dirs: string[]): Promise<string> {
  const is = buildOf(APP),
    o = is && (await order(b, is, dirs));
  if (o !== "older" && o !== "apart") return "";
  return `${describe(b)} ${o === "older" ? "is older than" : "does not contain"} what is installed: ${describe(is!)}. To install it all the same, add --older.`;
}

// ---------------------------------------------------------------- one installer at a time
/** The system takes this lock back when its holder ends, however it ends. 0x20 is O_EXLOCK of macOS, which Node does not name. */
async function locked<T>(f: () => T | Promise<T>): Promise<T> {
  ensureDir(DATA);
  let fd = 0;
  for (const t = now(); !fd;)
    try {
      fd = openSync(join(DATA, "installer.lock"), constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | 0x20, 0o600);
    } catch (e: any) {
      if (e?.code !== "EAGAIN") throw e;
      if (now() - t > 20_000) throw no("Another installer does not let go of its lock");
      await sleep(40);
    }
  try {
    return await f();
  } finally {
    closeSync(fd);
  }
}
/** When a process began, as the system says it: a number alone may belong to another process by now. */
const began = async (pid: number) =>
  (await run(["/bin/ps", "-o", "lstart=", "-p", String(pid)], { env: { TZ: "UTC", LC_ALL: "C" }, timeout: 5000 })).out.trim();
/** Who waits or installs now. What an installer that was killed has left behind does not count. */
export async function installer(): Promise<Installer | null> {
  const r = readJson<Installer>(FILE);
  return r?.id && r.pid > 1 && r.start && (await began(r.pid)) === r.start ? r : null;
}
const whose = (w: Installer) => `process ${w.pid}, ${tilde(w.app)}`;

/** An installer reports. It gets a name for itself, or an error that says why not. A newer build takes the place of an older one that waits. */
export const claim = (pid: number, app: string, older = false) =>
  locked(async (): Promise<{ id: string; said: string }> => {
    const b = buildOf(app);
    if (!b) throw no(`${app} is not a build of Baton`);
    const dirs = [repoOf(app), process.cwd()],
      bad = older ? "" : await tooOld(b, dirs);
    if (bad) throw no(bad);
    const [other] = await strangers();
    if (other)
      throw no(
        `An installer from before this guard waits (process ${other.pid}, ${tilde(other.folder)}). It would put its own build in place later, whatever is installed then. End it first: kill ${other.pid}`,
      );
    const w = await installer(),
      o = w && (await order(b, w.build, [...dirs, repoOf(w.app)]));
    if (w?.state === "installing") throw no(`${describe(w.build)} is being installed right now (${whose(w)}).`);
    if (w && o !== "newer")
      throw no(
        `${o === "same" ? "This build waits already" : o === "apart" ? "Another build waits already, and neither contains the other" : "A newer build waits already"}: ${describe(w.build)}, ${whose(w)}. To give that one up: scripts/install.sh --cancel`,
      );
    const id = crypto.randomUUID();
    writeJson(FILE, { id, pid, start: await began(pid), since: now(), state: "waiting", app, build: b, older } satisfies Installer);
    return { id, said: w ? `Takes the place of ${describe(w.build)}, which waited (${whose(w)}).` : "" };
  });
/** Why the installer with this name has to give up, or nothing. */
export function lost(id: string): string {
  const r = readJson<Installer>(FILE);
  if (r?.id === id) return "";
  return r?.id ? `Gives up: ${describe(r.build)} is to be installed instead (${whose(r)}).` : "Gives up: it was cancelled.";
}
const own = <T>(id: string, f: (r: Installer) => T | Promise<T>) =>
  locked(async () => {
    const why = lost(id);
    if (why) throw no(why);
    return f(readJson<Installer>(FILE)!);
  });
/** From "installing" on nobody takes its place and nobody cancels it. */
export const turn = (id: string, state: Installer["state"]) => own(id, (r) => writeJson(FILE, { ...r, state }));
/** The copy that is about to be put in place. While the installer waited, its app may have been built anew, and another one installed. */
export const approve = (id: string, copy: string) =>
  own(id, async (r) => {
    const b = buildOf(copy),
      dirs = [repoOf(r.app), process.cwd()],
      o = b && (await order(b, r.build, dirs));
    if (!b || (o !== "same" && o !== "newer"))
      throw no(`${tilde(r.app)} has changed while this waited: it was ${describe(r.build)}, and is ${b ? describe(b) : "no build"} now.`);
    const bad = r.older ? "" : await tooOld(b, dirs);
    if (bad) throw no(bad);
    writeJson(FILE, { ...r, build: b });
  });
export const release = (id: string) =>
  locked(() => {
    if (!lost(id)) rmSync(FILE, { force: true });
  });
/** With a name only that one: the owner has seen it, and another may have taken its place since. */
export const cancel = (id?: string) =>
  locked(async () => {
    const w = await installer();
    if (id && w && w.id !== id) throw no("Another build waits by now. Look again");
    if (w?.state === "installing") throw no("It is being installed already");
    rmSync(FILE, { force: true });
    return w;
  });

/** Installers of a checkout from before this guard: they take no notice of it. Found by their command line. BATON_PS is for tests. */
export async function strangers(): Promise<Updates["strangers"]> {
  const r = await run([process.env.BATON_PS || "/bin/ps", "-axo", "pid=,ppid=,command="], { timeout: 5000 }),
    l = [...r.out.matchAll(/^\s*(\d+)\s+(\d+)\s+(?:\S*\/)?bash (?:\S*\/)?install\.sh(?= )(?=.* --when-free( |$)).*$/gm)],
    out: Updates["strangers"] = [];
  for (const [, pid, parent] of l) {
    if (l.some((x) => x[1] === parent)) continue; // a part of the same one
    const d = (await run(["/usr/sbin/lsof", "-a", "-p", pid, "-d", "cwd", "-Fn"], { timeout: 5000 })).out.match(/^n(.+)$/m)?.[1];
    if (d && !existsSync(join(d, "scripts/guard.ts"))) out.push({ pid: +pid, folder: d });
  }
  return out;
}

/**
 * On Linux the package manager installs, and it needs nobody's leave: a program that runs keeps its old file until it ends. So nothing waits, and
 * no build is looked for. build.json lies beside the program (scripts/linux/build.ts); after an update it is that of the new one.
 */
const packaged = (): Build | null => readJson<Build>(join(dirname(process.execPath), "build.json"));

export const updates = async (): Promise<Omit<Updates, "holds">> => {
  if (LINUX) return { running: BUILD, installed: packaged(), ready: null, installer: null, strangers: [] };
  return installedHere();
};
const installedHere = async (): Promise<Omit<Updates, "holds">> => ({
  running: BUILD,
  installed: buildOf(APP),
  ready: await newest(),
  installer: await installer(),
  strangers: await strangers(),
});
