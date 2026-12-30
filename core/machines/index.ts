// The owner's machines: which there are, how they are, and what can be opened on them. Nothing is installed anywhere, and a machine is
// asked only while somebody looks, or while a watched job runs.
import { closeSync, existsSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { kv } from "../db.ts";
import { show } from "../desktop.ts";
import { emit } from "../hub.ts";
import { LINUX } from "../os.ts";
import { blobs } from "../tools.ts";
import { DATA, clip, ensureDir, log, now, readJson, run, which, writeJson } from "../util.ts";
import { CANCEL, ENDED, FILE, JOB, JOBID, LIST, LOG, PEEK, STATUS, file, isClosed, job, list, outcome, read } from "./probe.ts";
import * as agents from "./agents.ts";
import { address, ask, b64, behind, interactive, open, scp } from "./ssh.ts";
import type { Job, Kind, Machine, Place, Use } from "./types.ts";
import * as use from "./use.ts";

const FILE_ = join(DATA, "machines.json");
/** Results of a blind study must not be seen before they are scored, wherever a copy lies. */
const CLOSED = ["sealed-runs", "embargo"];
const KNOWN: Place[] = [
  { id: "mac", name: "This Mac", kind: LINUX ? "linux" : "mac" },
  {
    id: "cluster",
    name: "Cluster",
    kind: "slurm",
    ssh: ["cluster"],
    socket: "/tmp/cluster-%r.sock",
    login:
      "ssh -fNM -S /tmp/cluster-%r.sock -o ControlPersist=10h -o ServerAliveInterval=30 -o ServerAliveCountMax=6 -o ForwardX11=no cluster",
  },
  {
    id: "windows",
    name: "Windows PC",
    kind: "windows",
    ssh: ["gpu-pc", "gpu-pc-lan"],
    jobs: "D:\\work\\jobs",
    wsl: ["Ubuntu"],
    screen: { kind: "moonlight", app: "Desktop" },
    home: "",
    ai: "D:\\AI\\scripts",
  },
  { id: "handheld", name: "Handheld", kind: "linux", ssh: ["handheld"], screen: { kind: "rdp" } },
];
/** Only machines the owner's SSH setup knows. */
const configured = () => {
  try {
    return new Set(
      readFileSync(process.env.BATON_SSH_CONFIG || join(homedir(), ".ssh/config"), "utf8")
        .split("\n")
        .flatMap(
          (l) =>
            l
              .match(/^\s*Host\s+(.+)$/i)?.[1]
              .trim()
              .split(/\s+/) || [],
        ),
    );
  } catch {
    return new Set<string>();
  }
};
let places: Place[] = [];
export function loadPlaces() {
  const have = configured(),
    own = readJson<Place[]>(FILE_) || [];
  places = [
    ...KNOWN.map((p) => ({ ...p, ssh: p.ssh?.filter((a) => have.has(a)), builtin: true })).filter((p) => !p.ssh || p.ssh.length),
    ...own.filter((p) => p.id && p.name && p.ssh?.length),
  ].map((p) => ({ ...p, closed: [...new Set([...CLOSED, ...(p.closed || [])])] }));
}
/** For the parts that start agents on a machine. */
export const placeOf = (id: unknown): Place => place(id);
const place = (id: unknown): Place => {
  const p = places.find((x) => x.id === id);
  if (!p) throw new Error("Unknown machine");
  return p;
};

/** The machines that programs of the owner can be reached on: all but the cluster, which belongs to many. */
export const homes = (): Place[] => places.filter((p) => p.kind !== "slurm" && !p.socket);
/** Nobody answered there a moment ago. */
export const isOff = (id: string) => seen.get(id)?.state === "off" && now() - seen.get(id)!.at < 120_000;

// ---------------------------------------------------------------- how they are
const seen = new Map<string, Machine>(),
  asking = new Map<string, Promise<void>>();
/** Seconds between two questions while somebody looks. The cluster's gateway is shared by many people. */
const EVERY: Record<Kind, number> = { mac: 5, linux: 15, windows: 20, slurm: 45 };
const shells = (p: Place): { id: string; label: string }[] =>
  !p.ssh
    ? []
    : p.kind === "windows"
      ? [{ id: "powershell", label: "PowerShell" }, ...(p.wsl || []).map((w) => ({ id: `wsl:${w}`, label: w }))]
      : p.kind === "linux"
        ? [
            { id: "", label: "Shell" },
            { id: "tmux", label: "tmux" },
          ]
        : [{ id: "", label: "Shell" }];
const blank = (p: Place): Machine => ({
  id: p.id,
  name: p.name,
  kind: p.kind,
  state: "new",
  at: 0,
  can: {
    shells: shells(p),
    screen: !!p.screen || undefined,
    files: !!p.ssh,
    cancel: p.kind === "slurm" || undefined,
    login: (!!p.login && !!p.socket) || undefined,
    agents: agents.takes(p) || undefined,
    builtin: p.builtin,
  },
});
export const machines = (): Machine[] => places.map((p) => seen.get(p.id) || blank(p));
const publish = () => emit({ t: "machines", list: machines() });
async function look(p: Place): Promise<void> {
  const had = seen.get(p.id) || blank(p);
  seen.set(p.id, { ...had, busy: true });
  publish();
  const r = await ask(p, STATUS[p.kind](p), { timeout: p.kind === "windows" ? 25_000 : 15_000 });
  let next: Machine = { ...blank(p), at: now() };
  if (r.ok)
    try {
      next = { ...next, ...read(p, r.out), state: "on" };
      // This Mac's own counters follow at once. What is asked for on another one only knows an average.
      if (!p.ssh && next.cpu) next.cpu = { ...next.cpu, load: use.load() ?? next.cpu.load };
      use.keep(p.id, next);
    } catch (e) {
      log("machine", p.id, e as Error);
      next = { ...had, busy: false, at: now(), state: "on", why: "Its last answer was incomplete" };
    }
  else if (r.why === "locked") next = { ...next, state: "locked", why: "Waits for your login" };
  else next = { ...next, state: "off", why: r.why };
  seen.set(p.id, next);
  publish();
  if (next.state === "on" && !next.why) await watchJobs(p, next);
}
/** Asks the machines whose answer is older than their interval. Returns at once with what is known. */
export function refresh(force = false, only?: string): Machine[] {
  for (const p of places) {
    if ((only && p.id !== only) || asking.has(p.id)) continue;
    const m = seen.get(p.id),
      // a machine that is off is not asked at every look: each try takes seconds
      wait = (m?.state === "off" ? 60 : p.ssh ? EVERY[p.kind] : EVERY.mac) * 1000;
    if (m && now() - m.at < (force ? 3000 : wait)) continue;
    asking.set(
      p.id,
      look(p)
        .catch((e) => log("machine", p.id, e as Error))
        .finally(() => asking.delete(p.id)),
    );
  }
  return machines();
}

// ---------------------------------------------------------------- jobs
interface Watch {
  machine: string;
  id: string;
  name: string;
  at?: number;
}
const watches = () => kv.get<Watch[]>("watches") || [];
export const watched = () => watches();
export function watch(p: { id: unknown; job: unknown; on: unknown }) {
  const m = place(p.id),
    id = String(p.job).slice(0, 80),
    rest = watches().filter((w) => w.machine !== m.id || w.id !== id);
  if (p.on === true) {
    if (rest.length >= 60) throw new Error("Too many jobs are watched already");
    rest.push({ machine: m.id, id, name: seen.get(m.id)?.jobs?.find((j) => j.id === id)?.name || id, at: now() });
  }
  kv.set("watches", rest);
  emit({ t: "watches", list: watches() });
}
const OVER: Record<string, string> = { done: "finished", failed: "failed", cancelled: "was cancelled" };
/**
 * Tells the owner when a watched job is over. Says how it ended, never what came out. A job that is missing from the list is not over:
 * the list may be incomplete, so the accounting is asked, and without a clear answer the job stays watched.
 */
/** How long a watched job had run when it was last seen; the machine forgets that when it is over. */
const ran = new Map<string, number>();
async function watchJobs(p: Place, m: Machine) {
  for (const w of watches().filter((x) => x.machine === p.id)) {
    const group = /^(\d+)_\[/.exec(w.id)?.[1], // a waiting array of jobs; its parts get numbers of their own
      l = (m.jobs || []).filter((x) => (group ? x.id === group || x.id.startsWith(group + "_") : x.id === w.id));
    if (l.some((j) => j.state === "running" || j.state === "waiting")) {
      const t = Math.max(0, ...l.map((j) => (j.state === "running" && j.elapsed) || 0));
      if (t) ran.set(`${p.id} ${w.id}`, t);
      continue;
    }
    let end: string | null = l.length && !group ? l[0].state : null;
    if (!end && p.kind === "slurm") {
      const id = group || w.id;
      if (JOBID.test(id)) {
        const r = await ask(p, ENDED(id));
        end = r.ok ? outcome(r.out) : null;
      }
    }
    if (!end) {
      if (now() - (w.at || 0) > 14 * 86400_000) watch({ id: p.id, job: w.id, on: false }); // nobody knows it any more
      continue;
    }
    watch({ id: p.id, job: w.id, on: false });
    const secs = ran.get(`${p.id} ${w.id}`),
      took = secs && (secs < 5400 ? `${Math.max(1, Math.round(secs / 60))} min` : `${(secs / 3600).toFixed(1)} h`);
    ran.delete(`${p.id} ${w.id}`);
    emit({
      t: "notify",
      kind: "job",
      title: w.name,
      sub: p.name,
      line: `job ${w.id}${took ? `, ran for about ${took}` : ""}`,
      body: OVER[end],
      machine: p.id,
    });
  }
}
/** The last hour of a machine, as far as it is known. */
export const past = (id: unknown): Use[] => use.past(place(id).id);
/** Watched jobs are followed also when nobody looks, every three minutes. And this Mac keeps an eye on itself. */
export function beginMachines() {
  loadPlaces();
  use.load(); // from here on it counts
  setInterval(() => {
    const own = places.find((p) => !p.ssh);
    if (own) use.self(own.id).catch((e) => log("machine", own.id, e as Error));
    for (const id of new Set(watches().map((w) => w.machine))) {
      const m = seen.get(id);
      if (!m || now() - m.at > 170_000) refresh(true, id);
    }
  }, 60_000);
}
const jobId = (v: unknown) => {
  const s = String(v);
  if (!JOBID.test(s)) throw new Error("Unknown job");
  return s;
};
const cluster = (id: unknown) => {
  const p = place(id);
  if (p.kind !== "slurm") throw new Error("Only for cluster jobs");
  return p;
};
const need = async (p: Place, script: string, o: Parameters<typeof ask>[2] = {}) => {
  const r = await ask(p, script, o);
  if (!r.ok) throw new Error(r.why === "locked" ? `${p.name} waits for your login` : `${p.name}: ${r.why || "no answer"}`);
  return r.out;
};
export const SHUT = "Closed until these results are scored";
export async function jobDetail(id: unknown, j: unknown) {
  const p = cluster(id);
  return job(p, await need(p, JOB(jobId(j))));
}
export async function jobLog(id: unknown, j: unknown): Promise<{ text: string; size: number }> {
  const p = cluster(id),
    r = file(await need(p, LOG(p, jobId(j))));
  if (r === "closed") throw new Error(SHUT);
  if (r === "missing") throw new Error("No output yet");
  return { text: plain(r.bytes), size: r.size };
}
export async function jobCancel(id: unknown, j: unknown) {
  const p = cluster(id),
    out = await need(p, CANCEL(p, jobId(j)));
  if (/^@closed/m.test(out)) throw new Error("This job belongs to a closed study. Use its own tools.");
  if (!/^@cancelled/m.test(out)) throw new Error("The cluster did not cancel it");
  setTimeout(() => refresh(true, p.id), 3500);
}
/** Progress bars rewrite their line with carriage returns; only the last state matters. */
const plain = (b: Buffer) =>
  b
    .toString("utf8")
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .split("\n")
    .map((l) => l.replace(/\r$/, "").split("\r").at(-1)!)
    .join("\n");

// ---------------------------------------------------------------- files
export async function files(id: unknown, path: unknown) {
  const p = place(id),
    at = String(path ?? p.home ?? "~").slice(0, 2000);
  if (isClosed(p, at)) throw new Error(SHUT);
  const r = list(p, await need(p, LIST(p, at)));
  if (r === "closed") throw new Error(SHUT);
  if (r === "missing") throw new Error("This folder cannot be opened");
  return r;
}
const PIC: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const MAX_PIC = 12_000_000;
export async function preview(id: unknown, path: unknown): Promise<{ size: number; text?: string; image?: string; cut?: boolean }> {
  const p = place(id),
    at = String(path).slice(0, 2000),
    mime = PIC[at.split(".").pop()!.toLowerCase()];
  if (isClosed(p, at)) throw new Error(SHUT);
  const r = file(await need(p, FILE(p, at, mime ? MAX_PIC : PEEK), { timeout: 40_000, max: mime ? 17_000_000 : 1_000_000 }));
  if (r === "closed") throw new Error(SHUT);
  if (r === "missing") throw new Error("This file cannot be read");
  if (mime) {
    if (r.size > MAX_PIC) return { size: r.size };
    return { size: r.size, image: "/blob/" + blobs.put(mime, r.bytes.toString("base64")) };
  }
  if (r.bytes.subarray(0, 8000).includes(0)) return { size: r.size }; // not a text
  return { size: r.size, text: plain(r.bytes), cut: r.size > r.bytes.length || undefined };
}
/** Copies one file to the Downloads folder (or a staging dir for remote clients). An existing file is never replaced. */
export async function fetchFile(id: unknown, path: unknown, destDir?: string): Promise<string> {
  const p = place(id),
    at = String(path).slice(0, 2000);
  // Asked first: this follows links on the machine and refuses what is closed.
  const r = file(await need(p, FILE(p, at, 1)));
  if (r === "closed" || isClosed(p, at)) throw new Error(SHUT);
  if (r === "missing") throw new Error("This file cannot be read");
  if (r.size > 4e9) throw new Error("Larger than 4 GB: copy it with rsync");
  const dir = ensureDir(destDir || join(homedir(), "Downloads")),
    name = basename(at.replace(/\\/g, "/")).replace(/[/:]/g, "_") || "file",
    [, stem, ext] = name.match(/^(.+?)(\.[^.]{1,8})?$/)!;
  // The name is taken at once, so that two copies at the same time get two names; the file appears under it only when it is complete.
  let to = "";
  for (let i = 1; !to; i++) {
    const at_ = join(dir, i === 1 ? name : `${stem} ${i}${ext || ""}`);
    try {
      closeSync(openSync(at_, "wx", 0o600));
      to = at_;
    } catch (e: any) {
      if (e.code !== "EEXIST" || i > 500) throw new Error("The Downloads folder cannot be written");
    }
  }
  const part = `${to}.part`,
    // scp expands patterns; here every character means itself
    from = (p.kind === "windows" ? "/" + at.replace(/\\/g, "/") : at.startsWith("~/") ? at.slice(2) : at).replace(/[\\[\]*?{}]/g, "\\$&"),
    c = await run(scp(p, from, part), { timeout: 1800_000 });
  if (c.code || !existsSync(part)) {
    rmSync(part, { force: true });
    rmSync(to, { force: true });
    throw new Error(`Copying failed: ${clip(c.err.trim().split("\n").at(-1) || "no answer", 160)}`);
  }
  renameSync(part, to);
  if (!destDir && !process.env.BATON_KEEP) await show(to, "reveal"); // not in tests or remote staging
  return to;
}

// ---------------------------------------------------------------- terminals and screens
/** The command of a terminal on a machine. Passwords are never asked for inside Baton. */
export function shell(id: unknown, which: unknown): string[] {
  const p = place(id),
    s = shells(p).find((x) => x.id === (which ?? shells(p)[0]?.id));
  if (!p.ssh || !s) throw new Error("No terminal on this machine");
  return interactive(
    p,
    s.id === "powershell"
      ? "powershell -NoLogo"
      : s.id.startsWith("wsl:")
        ? `wsl.exe -d ${s.id.slice(4)}`
        : s.id === "tmux"
          ? "tmux new -A -s main"
          : "",
  );
}
/** A shell in one folder, or a step of the setup for agents, in a terminal. */
export function shellAt(id: unknown, cwd: string): string[] {
  const p = place(id);
  return interactive(p, onThere(p, `cd -- "$(echo ${b64(cwd)} | base64 -d)" && exec "\${SHELL:-bash}" -l`));
}
export function setupThere(id: unknown, what: unknown): string[] {
  const p = place(id);
  if (!agents.takes(p)) throw new Error("Agents cannot work on this machine");
  return interactive(p, onThere(p, agents.setup(p, String(what))));
}
/** For a terminal: the script as an argument, because the input belongs to the owner. */
const onThere = (p: Place, script: string) => {
  const s = `exec bash <(echo ${b64(script)} | base64 -d)`;
  return p.kind === "windows" ? `wsl.exe -d ${p.wsl![0]} -e bash -lc "${s}"` : `bash -lc '${s}'`;
};
/** Is Claude Code there, and who is signed in? */
export const agentsThere = (id: unknown) => {
  const p = place(id);
  return agents.takes(p) ? agents.look(p) : Promise.resolve({ installed: false, why: "Agents cannot work on this machine", accounts: {} });
};
const MOONLIGHT = () =>
  LINUX ? which("moonlight") || which("moonlight-qt") : ["/Applications/Moonlight.app/Contents/MacOS/Moonlight"].find((p) => existsSync(p));
export async function screen(id: unknown, remote = false): Promise<{ remote: true; kind: string; host: string; app?: string } | undefined> {
  const p = place(id);
  if (!p.screen || !p.ssh) throw new Error("No screen on this machine");
  // Other programs do not know SSH aliases, so they get the address behind it.
  const host = await address(p);
  if (remote) {
    if (p.screen.kind === "rdp")
      throw new Error("RDP screen sharing uses an SSH tunnel on your local Mac. Open it directly from your MacBook.");
    return { remote: true, kind: p.screen.kind, host, app: p.screen.app };
  }
  if (p.screen.kind === "moonlight") {
    const bin = MOONLIGHT();
    if (!bin) throw new Error("Moonlight is not installed");
    Bun.spawn([bin, "stream", host, p.screen.app || "Desktop"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).unref();
    return;
  }
  if (p.screen.kind === "vnc") {
    if ((await show(`vnc://${host}`)) && LINUX) throw new Error("A program for remote screens is needed, for example Remmina");
    return;
  }
  // The machine shows its screen to itself only; a tunnel brings it here while the connection is open.
  const port = 13389,
    t = await run(behind(p, `127.0.0.1:${port}:127.0.0.1:3389`), { timeout: 12_000 });
  if (t.code && !/address already in use|forwarding failed/i.test(t.err)) throw new Error(`${p.name} is not reachable`);
  if (await show(LINUX ? `rdp://127.0.0.1:${port}` : `rdp://full%20address=s:127.0.0.1:${port}`))
    throw new Error(LINUX ? "A program for remote screens is needed, for example Remmina" : "Windows App is needed to show this screen");
}
/**
 * The owner's own command for a connection with a one-time password. It runs in a terminal inside Baton; what is typed there goes to ssh and
 * nowhere else. When the connection stands, ssh goes into the background and the terminal ends by itself.
 *
 * `set -m` makes ssh a job of its own, as in Terminal. The way to the cluster leads over a gateway, and for that ssh starts a second ssh, which
 * does not go into the background. As part of the terminal it got macOS's hang-up signal when the terminal ended, and took the connection
 * along that had just been made: every right code looked like a wrong one. A job can be stopped with Ctrl-Z, and here nobody could wake it again,
 * so that key is switched off.
 */
export function loginCommand(id: unknown): string[] {
  const p = place(id);
  if (!p.login) throw new Error("This machine needs no login");
  return ["/bin/sh", "-c", `set -m; /bin/stty susp undef${LINUX ? "" : " dsusp undef"}; ${process.env.BATON_LOGIN || p.login}`];
}
/** Is the owner's connection open? If so, the machine is asked at once how it is. */
export async function connected(id: unknown): Promise<boolean> {
  const p = place(id),
    ok = await open(p),
    m = seen.get(p.id);
  if (ok) {
    if (m) m.at = 0; // it has just said that it is locked; that is no reason to wait
    refresh(true, p.id);
  }
  return ok;
}
/** The same question for a monitor, which must not fail where the machine is not set up. */
export const isOpen = async (id: string) => {
  const p = places.find((x) => x.id === id),
    s = p?.socket?.split("%r");
  // Without the file there is no connection, and ssh need not be asked. "%r" is the owner's name on that machine.
  if (!p || !s || !readdirSync(dirname(s[0])).some((f) => f.startsWith(basename(s[0])) && f.endsWith(s[1] || ""))) return false;
  return open(p);
};

// ---------------------------------------------------------------- the owner's own additions
export async function add(p: { name: unknown; ssh: unknown; kind: unknown }) {
  const name = String(p.name || "")
      .trim()
      .slice(0, 40),
    ssh = String(p.ssh || "").trim(),
    kind = (["mac", "linux", "windows"] as Kind[]).find((k) => k === p.kind);
  if (!name || !kind) throw new Error("Give it a name and a kind");
  if (!/^[\w][\w.@-]{0,100}$/.test(ssh)) throw new Error("Enter an SSH alias or user@host");
  const id = `m-${ssh.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  if (places.some((x) => x.id === id || x.ssh?.includes(ssh))) throw new Error("This machine is already there");
  const n: Place = { id, name, kind, ssh: [ssh], ...(kind === "mac" ? { screen: { kind: "vnc" } } : {}) };
  const r = await ask({ ...n, closed: CLOSED }, STATUS[kind](n), { timeout: 25_000 });
  if (!r.ok) throw new Error(r.why || "Not reachable");
  writeJson(FILE_, [...(readJson<Place[]>(FILE_) || []), n]);
  loadPlaces();
  refresh(true, id);
  return id;
}
export function remove(id: unknown) {
  writeJson(
    FILE_,
    (readJson<Place[]>(FILE_) || []).filter((p) => p.id !== id),
  );
  seen.delete(String(id));
  loadPlaces();
  publish();
}
export type { Job };
