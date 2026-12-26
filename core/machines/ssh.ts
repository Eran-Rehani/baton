// The only way to another machine. Uses the owner's SSH setup as it is, never asks for a password, never accepts an unknown host key, and
// for a machine that needs a one-time password uses nothing but the connection the owner has opened.
import { lstatSync, mkdirSync } from "node:fs";
import { agentEnv, run, sleep } from "../util.ts";
import type { Place } from "./types.ts";

const SSH = () => process.env.BATON_SSH || "/usr/bin/ssh";
/** Repeated questions share one connection. Socket paths must be short, so this cannot live in Baton's own folder. */
function shared(): string[] {
  const dir = `/tmp/baton-${process.getuid!()}`;
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch {}
  try {
    const s = lstatSync(dir);
    if (!s.isDirectory() || s.uid !== process.getuid!() || (s.mode & 0o077) !== 0) return []; // somebody else's folder is not used
  } catch {
    return [];
  }
  return ["-o", "ControlMaster=auto", "-o", `ControlPath=${dir}/%C`, "-o", "ControlPersist=120"];
}
const STRICT = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "ConnectionAttempts=1", "-o", "StrictHostKeyChecking=yes"];
/**
 * Through the owner's open connection only. Should it be gone, the address below leads nowhere, so that no new login can even start.
 */
const through = (socket: string) => [
  "-o",
  `ControlPath=${socket}`,
  "-o",
  "ControlMaster=no",
  "-o",
  "ProxyJump=none",
  "-o",
  "HostName=127.0.0.1",
  "-o",
  "Port=9",
];
export const options = (p: Place) => [...STRICT, ...(p.socket ? through(p.socket) : [...shared(), "-o", "ServerAliveInterval=15"])];

const good = new Map<string, string>(); // the alias that worked last
export const alias = (p: Place) => good.get(p.id) || p.ssh![0];
/** The host name behind the alias, for programs that do not read the SSH setup. */
export async function address(p: Place): Promise<string> {
  const r = await run([SSH(), "-G", alias(p)], { timeout: 4000 });
  return r.out.match(/^hostname (\S+)$/m)?.[1] || alias(p);
}
export interface Said {
  ok: boolean;
  out: string;
  /** Why it failed, in words for the owner. */ why?: string;
}
const reason = (err: string, timedOut: boolean) =>
  timedOut
    ? "No answer"
    : /host key verification failed|no .* host key is known/i.test(err)
      ? "Unknown host key: connect once in Terminal"
      : /permission denied/i.test(err)
        ? "No access with your SSH key"
        : /could not resolve/i.test(err)
          ? "Unknown address"
          : "Not reachable";
/** Is the owner's own connection open? */
export const open = async (p: Place) =>
  !p.socket || (await run([SSH(), "-o", `ControlPath=${p.socket}`, "-O", "check", p.ssh![0]], { timeout: 4000 })).code === 0;
/** Runs a script on the machine. The script goes in through standard input, so nothing in it needs quoting. */
export async function ask(p: Place, script: string, o: { timeout?: number; max?: number } = {}): Promise<Said> {
  const timeout = o.timeout ?? 15_000,
    max = o.max ?? 2_000_000;
  if (!p.ssh) {
    const r = await run(["/bin/sh", "-s"], { stdin: script, timeout, max });
    return { ok: r.code === 0, out: r.out, why: r.code ? "Failed" : undefined };
  }
  if (!(await open(p))) return { ok: false, out: "", why: "locked" };
  const shell =
      p.kind === "windows"
        ? `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`
        : p.kind === "slurm"
          ? "bash -l -s"
          : "sh -s",
    first = alias(p);
  let last: Said = { ok: false, out: "", why: "Not reachable" };
  for (const a of p.socket ? [p.ssh[0]] : [first, ...p.ssh.filter((x) => x !== first)]) {
    const r = await run([SSH(), ...options(p), a, shell], { stdin: p.kind === "windows" ? "" : script, timeout, max });
    // 255 is ssh's own failure; anything else came from the machine
    if (r.code !== 255 && !r.timedOut) {
      good.set(p.id, a);
      return { ok: r.code === 0, out: r.out, why: r.code ? r.err.trim().split("\n")[0]?.slice(0, 200) || "Failed" : undefined };
    }
    last = { ok: false, out: "", why: reason(r.err, r.timedOut) };
  }
  return last;
}
/** Finds the address that answers, when several lead to the machine and none has been tried yet. */
export async function reach(p: Place, again = false) {
  if (again) good.delete(p.id);
  if ((p.ssh?.length || 0) > 1 && !good.has(p.id)) await ask(p, "exit 0", { timeout: 9000 });
}
/** Values travel as Base64 and are never part of a command. */
export const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
export const scp = (p: Place, from: string, to: string): string[] => [
  process.env.BATON_SCP || "/usr/bin/scp",
  "-q",
  ...options(p),
  `${alias(p)}:${from}`,
  to,
];
/**
 * For a terminal. It uses the shared connection when there is one, but never opens it: behind a gateway, the second ssh that leads through it
 * belongs to the terminal, so closing that would cut off an agent that works on the same machine. (ssh takes the first of two values.)
 */
export const interactive = (p: Place, command: string): string[] => [
  SSH(),
  "-o",
  "ControlMaster=no",
  ...options(p),
  "-t",
  alias(p),
  ...(command ? [command] : []),
];
/** Brings one port of the machine here, in the background. */
export const behind = (p: Place, way: string): string[] => [SSH(), ...options(p), "-f", "-N", "-L", way, alias(p)];

/** Ports of a machine that only the machine itself can use, brought here: its port → the one on this side. */
export interface Tunnel {
  ports: Map<number, number>;
  /** Settles when the connection is over, whoever ended it. */ ended: Promise<void>;
  close(): void;
}
const freePort = () => {
  const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }),
    p = l.port;
  l.stop(true);
  return p;
};
const opt = (x: string) => ["-o", x];
/**
 * A shell around ssh, so that the connection never outlives Baton, not even when Baton is killed: it ends ssh as soon as nobody holds the
 * other end of its input any more. When ssh ends by itself, so does the shell.
 */
const TIED =
  'exec 3<&0; "$@" </dev/null 3<&- & p=$!; { read x; kill $p; } <&3 >/dev/null 2>&1 & w=$!; exec 3<&-; wait $p; r=$?; kill $w 2>/dev/null; exit $r';
/**
 * Opens a connection of its own for some ports. Never through a machine with one-time passwords. ssh says itself when the ports stand: its
 * local command runs after they are bound, so no other program can sit behind them.
 */
export async function forward(p: Place, wanted: number[]): Promise<Tunnel> {
  if (!p.ssh || p.socket || p.kind === "slurm") throw new Error(`${p.name} cannot be used for this`);
  const first = alias(p);
  let why = "Not reachable";
  for (const a of [first, ...p.ssh.filter((x) => x !== first)])
    for (let n = 0; n < 3; n++) {
      const ports = new Map(wanted.map((x) => [x, freePort()])),
        args = [
          ...opt("ConnectTimeout=10"), // a private network that has slept needs a moment for the first connection
          ...STRICT,
          ...["ServerAliveInterval=15", "ServerAliveCountMax=3", "ExitOnForwardFailure=yes"].flatMap(opt),
          ...["ControlMaster=no", "ControlPath=none", "PermitLocalCommand=yes", "LocalCommand=echo up"].flatMap(opt),
          "-N",
          ...[...ports].flatMap(([there, here]) => ["-L", `127.0.0.1:${here}:127.0.0.1:${there}`]),
          a,
        ],
        t = Bun.spawn(["/bin/sh", "-c", TIED, "sh", SSH(), ...args], { env: agentEnv(), stdin: "pipe", stdout: "pipe", stderr: "pipe" }),
        said = new Response(t.stderr).text().catch(() => ""),
        close = () => void t.stdin.end(),
        // Its output says no more than "up", and can end long before the connection does.
        first_ = t.stdout.getReader().read(),
        up = await Promise.race([first_.then((x) => !x.done), sleep(15_000).then(() => null)]);
      if (up) {
        good.set(p.id, a);
        return { ports, ended: t.exited.then(close), close };
      }
      close();
      const err = up === null ? "" : await said;
      why = reason(err, up === null);
      if (!/address already in use|cannot listen/i.test(err)) break; // somebody was faster with the port: another one
    }
  throw new Error(why);
}
