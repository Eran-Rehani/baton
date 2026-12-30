// Where the tools of a local agent really act. The agent itself knows only this small interface, with absolute paths, so its work can take
// place on another machine too. Here is the one for the machine that Baton runs on.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dlopen, ptr } from "bun:ffi";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { LINUX } from "../os.ts";
import { agentEnv, sleep } from "../util.ts";
import { behindFence, fenceFile, profile, type Box } from "./sandbox.ts";

export interface Ran {
  code: number;
  /** What it wrote to both of its outputs, in order. */ out: string;
  /** Characters that were left out of the middle. */ cut: number;
  timedOut: boolean;
  /** Something it started is still running. */ left: boolean;
}
export interface Entry {
  /** Relative to the folder that was asked for. */ path: string;
  dir: boolean;
  size: number;
}
export interface Exec {
  /** In words for the model: what its commands run on. */ readonly system: string;
  /** `box`: the fence around the command. Null: it may do everything, because the owner has said yes. */
  run(command: string, o: { cwd: string; box: Box | null; timeout: number; max: number; signal?: AbortSignal }): Promise<Ran>;
  /** Where a path leads when all links are followed, also when its last parts do not exist yet. */ real(path: string): Promise<string>;
  /** Null: there is nothing. */ stat(path: string): Promise<{ dir: boolean; size: number } | null>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, text: string): Promise<void>;
  /** The entries of a folder, or with `deep` everything below it. */ list(
    path: string,
    o: { deep: boolean; max: number; /** Folders that are not looked into. */ skip?: (path: string) => boolean },
  ): Promise<Entry[]>;
  /** Ends whatever commands have left running. */ tidy(): Promise<void>;
  close(): Promise<void>;
}
/** Folders that are full of what nobody has written. */
export const DULL = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".DS_Store",
  ".mypy_cache",
  ".pytest_cache",
  ".build",
  ".next",
]);

/** Without a path of its own, mktemp takes a folder of the system that the fence closes. */
const MKTEMP = `#!/bin/sh
o=; p=tmp
while [ $# -gt 0 ]; do
  case "$1" in
    -t) p=$2; shift 2 ;;
    -*) o="$o $1"; shift ;;
    *) exec /usr/bin/mktemp $o "$@" ;;
  esac
done
exec /usr/bin/mktemp $o "\${TMPDIR%/}/$p.XXXXXXXXXX"
`;

export class Here implements Exec {
  readonly system = `${LINUX ? "Linux" : "macOS"}, commands run in bash`;
  /** Commands that may have left something running, by the number of their first process, which is that of their session too. */
  private groups = new Set<number>();
  private tmp_ = "";
  /** What its fenced commands may do, on Linux. */ private allows = "";
  /** A folder of its own for each session, gone when it ends. */
  private get tmp() {
    if (!this.tmp_ || !existsSync(this.tmp_)) {
      this.tmp_ = realpathSync(mkdtempSync(join(tmpdir(), "baton-local-")));
      mkdirSync(join(this.tmp_, "bin"));
      writeFileSync(join(this.tmp_, "bin/mktemp"), MKTEMP, { mode: 0o755 });
    }
    return this.tmp_;
  }
  async run(command: string, o: Parameters<Exec["run"]>[1]): Promise<Ran> {
    const tmp = this.tmp,
      cache = join(tmp, "cache"),
      sh = ["/bin/bash", "-c", `exec 2>&1\n${command}`],
      fence = !o.box
        ? []
        : LINUX
          ? behindFence((this.allows ||= fenceFile()), { open: o.box.open, write: [tmp] })
          : ["/usr/bin/sandbox-exec", "-p", profile(o.box, tmp)];
    // Never without the fence when there should be one. The words are those of a fence that was in the way, so the owner is asked.
    if (!fence)
      return { code: 126, out: "Operation not permitted: this Linux has no fence for commands\n", cut: 0, timedOut: false, left: false };
    const p = Bun.spawn([...fence, ...sh], {
        cwd: o.cwd,
        env: o.box ? fenced(tmp) : agentEnv({ TMPDIR: tmp + "/" }),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        detached: true, // a group of its own, so that everything it starts can be ended with it
      }),
      group = p.pid,
      keep = new Keep(o.max);
    this.groups.add(group);
    let timedOut = false,
      enough = () => {};
    const over = new Promise<null>((ok) => (enough = () => ok(null))),
      stop = () => {
        kill(group, "SIGTERM");
        setTimeout(() => kill(group, "SIGKILL"), 1500);
        setTimeout(enough, 2500);
      },
      t = setTimeout(() => {
        timedOut = true;
        stop();
      }, o.timeout);
    o.signal?.addEventListener("abort", stop, { once: true });
    if (o.signal?.aborted) stop();
    // What it has written can be read as soon as it has ended. What it left running may hold the pipe open and is not waited for.
    p.exited.then(() => setTimeout(enough, 400));
    // The sandbox itself speaks on the second pipe, for example when it cannot start.
    const said = new Response(p.stderr).text().catch(() => ""),
      r = p.stdout.getReader();
    for (;;) {
      const x = await Promise.race([r.read().catch(() => null), over]);
      if (!x || x.done) break;
      keep.add(x.value);
    }
    r.cancel().catch(() => {});
    const code = await Promise.race([p.exited, sleep(3000).then(() => 124)]);
    clearTimeout(t);
    o.signal?.removeEventListener("abort", stop);
    const left = kill(group, 0);
    if (!left) this.groups.delete(group);
    if (code && !keep.size) keep.add(new TextEncoder().encode(await Promise.race([said, sleep(200).then(() => "")])));
    return { code: timedOut ? 124 : code, ...keep.text(), timedOut, left };
  }
  async real(path: string, depth = 0): Promise<string> {
    if (depth > 20) throw new Error("Too many links");
    const rest: string[] = [];
    for (let d = path; ; d = dirname(d)) {
      try {
        return join(realpathSync(d), ...rest);
      } catch {
        // A link that leads to nothing yet: what is written through it lands where it points.
        const to = link(d);
        if (to) return this.real(join(to, ...rest), depth + 1);
        if (d === dirname(d)) return path;
        rest.unshift(basename(d));
      }
    }
  }
  async stat(path: string) {
    const s = statSync(path, { throwIfNoEntry: false });
    return s ? { dir: s.isDirectory(), size: s.size } : null;
  }
  async read(path: string): Promise<Uint8Array> {
    if (!statSync(path).isFile()) throw new Error("This is not a file");
    return readFileSync(path);
  }
  async write(path: string, text: string) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  async list(path: string, o: Parameters<Exec["list"]>[1]): Promise<Entry[]> {
    const out: Entry[] = [],
      walk = (dir: string, at: string) => {
        const l = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
        for (const f of l) {
          if (out.length >= o.max) return;
          const rel = at ? `${at}/${f.name}` : f.name,
            s = f.isFile() ? statSync(join(dir, f.name), { throwIfNoEntry: false }) : undefined;
          out.push({ path: rel, dir: f.isDirectory(), size: s?.size || 0 });
          if (o.deep && f.isDirectory() && !DULL.has(f.name) && !o.skip?.(join(dir, f.name)))
            try {
              walk(join(dir, f.name), rel);
            } catch {} // a folder that may not be read
        }
      };
    walk(path, "");
    return out;
  }
  async tidy() {
    if (![...this.groups].map((g) => kill(g, "SIGTERM")).some(Boolean)) return this.groups.clear();
    for (let i = 0; i < 15 && [...this.groups].some((g) => kill(g, 0)); i++) await sleep(100);
    for (const g of this.groups) kill(g, "SIGKILL");
    this.groups.clear();
  }
  async close() {
    await this.tidy();
    if (this.tmp_) rmSync(this.tmp_, { recursive: true, force: true });
    if (this.allows) rmSync(this.allows, { force: true });
    this.tmp_ = this.allows = "";
  }
}
/** Programs keep caches in the home folder, which the fence closes. Those that can be told get another place. */
const fenced = (tmp: string) => {
  const cache = join(tmp, "cache"),
    e = agentEnv({
      TMPDIR: tmp + "/",
      TMPPREFIX: join(tmp, "zsh"),
      XDG_CACHE_HOME: cache,
      npm_config_cache: join(cache, "npm"),
      GOCACHE: join(cache, "go"),
      GIT_OPTIONAL_LOCKS: "0",
    });
  return { ...e, PATH: `${join(tmp, "bin")}:${e.PATH}` };
};
/** The system's own list of processes, and to which session each belongs. No program on a Mac tells this; Linux has it as files. */
const sys = (() => {
  if (LINUX) return null;
  try {
    return dlopen("libSystem.B.dylib", {
      getsid: { args: ["i32"], returns: "i32" },
      proc_listallpids: { args: ["ptr", "i32"], returns: "i32" },
    }).symbols;
  } catch {
    return null;
  }
})();
/** Everybody in a session, also those that a shell has given a group of their own ("set -m"). */
function members(session: number): number[] {
  if (LINUX)
    return readdirSync("/proc")
      .filter((p) => /^\d+$/.test(p) && +p !== process.pid)
      .map(Number)
      .filter((p) => {
        try {
          // "7 (name) S parent group session …", and the name may hold anything, brackets too.
          const s = readFileSync(`/proc/${p}/stat`, "utf8");
          return +s.slice(s.lastIndexOf(")") + 2).split(" ")[3] === session;
        } catch {
          return false; // it has ended meanwhile
        }
      });
  if (!sys) return [];
  const b = new Int32Array(16_384),
    n = sys.proc_listallpids(ptr(b), b.byteLength);
  return [...b.subarray(0, Math.max(0, n))].filter((p) => p > 1 && p !== process.pid && sys.getsid(p) === session);
}
/** Sends a signal to everything that a command has started. False: nobody is left. */
const kill = (first: number, s: NodeJS.Signals | 0) => {
  let any = false;
  for (const p of [-first, ...members(first)])
    try {
      process.kill(p, s);
      any = true;
    } catch {}
  return any;
};
/** Where a link points, when `path` is one whose end is missing. */
function link(path: string): string | null {
  try {
    if (!lstatSync(path).isSymbolicLink()) return null;
    const to = readlinkSync(path);
    return to.startsWith("/") ? to : join(dirname(path), to);
  } catch {
    return null;
  }
}
/** The beginning and the end of a long output. The middle goes, and does not fill the memory meanwhile. */
class Keep {
  private head: Uint8Array[] = [];
  private tail: Uint8Array[] = [];
  private h = 0;
  private t = 0;
  size = 0;
  constructor(private max: number) {}
  add(b: Uint8Array) {
    this.size += b.length;
    const room = Math.max(0, Math.floor(this.max * 0.6) - this.h);
    if (room) {
      this.head.push(b.slice(0, room));
      this.h += Math.min(room, b.length);
      b = b.subarray(room);
    }
    if (!b.length) return;
    this.tail.push(b.slice());
    this.t += b.length;
    while (this.t - this.tail[0].length > this.max * 0.4) this.t -= this.tail.shift()!.length;
  }
  text(): { out: string; cut: number } {
    const last = Buffer.concat(this.tail),
      end = last.subarray(Math.max(0, last.length - Math.floor(this.max * 0.4))),
      cut = this.size - this.h - end.length,
      a = Buffer.concat(this.head).toString("utf8"),
      b = Buffer.from(end).toString("utf8");
    return { out: plain(cut ? `${a}\n[… ${cut} characters left out …]\n${b}` : a + b), cut };
  }
}
/** Progress bars rewrite their line, and colours are for people. Neither helps a model. */
const plain = (s: string) =>
  s
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .split("\n")
    .map((l) => l.replace(/\r$/, "").split("\r").at(-1)!)
    .join("\n");
