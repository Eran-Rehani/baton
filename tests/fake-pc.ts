// Plays the Windows PC as far as models on its graphics card go. The scripted ssh hands over what Baton has sent (the first line says what it is
// for); what is there stands in pc.json, which the tests read and change. A server "runs" when its port leads somewhere (ports.json).
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface Proc {
  pid: number;
  start: string;
  path: string;
  mb: number;
  name: string;
}
export interface Pc {
  total: number;
  /** Who holds the card besides the servers below. `all`: what Windows calls committed, where it differs. */ top: {
    pid: number;
    mb: number;
    name: string;
    all?: number;
  }[];
  /** MB in use altogether, where that is not the sum. */ used?: number;
  /** By port: who listens there. */ procs: Record<string, Proc>;
  /** By port: where the scripted server really listens. */ real: Record<string, number>;
  /** By the name of a script: what it starts, and how large that is. */ scripts: Record<
    string,
    { name: string; mb: number; port: number; as?: string }
  >;
  /** What was asked, in order. */ log: string[];
  /** Files that Baton has deleted there. */ deleted: string[];
  /** Scripts that do nothing. */ broken?: boolean;
  /** Milliseconds that a start takes. */ slow?: number;
  /** Per port: which script runs. */ now?: Record<string, string>;
}
const at = (home: string) => join(home, "pc.json"),
  read = (home: string): Pc => JSON.parse(readFileSync(at(home), "utf8")),
  write = (home: string, p: Pc) => put(at(home), JSON.stringify(p, null, 1));
/** In one step: others read these files all the time, and would find half of one. */
function put(file: string, text: string) {
  const tmp = `${file}.${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}
function ports(home: string, p: Pc) {
  const f = join(home, "ports.json"),
    old = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  for (const k of Object.keys(p.real)) delete old[k];
  for (const k of Object.keys(p.procs)) if (p.real[k]) old[k] = p.real[k];
  put(f, JSON.stringify(old));
}
/** Several scripts run there at the same time, and the tests change it as well. One after the other, or one would undo what another has done. */
function change<T>(home: string, f: (p: Pc) => T): T {
  const lock = join(home, "pc.lock");
  for (;;)
    try {
      mkdirSync(lock);
      break;
    } catch {
      Bun.sleepSync(2);
    }
  try {
    const p = read(home),
      r = f(p);
    write(home, p);
    ports(home, p);
    return r;
  } finally {
    rmdirSync(lock);
  }
}
/** For the tests: the PC as they want it, and what has become of it. */
export function pcAt(home: string) {
  const me = {
    get: () => read(home),
    set: (f: (p: Pc) => void) => void change(home, f),
    /** Off, asleep, or out of reach: nothing answers, and what was connected is cut. */ off() {
      writeFileSync(join(home, "pc-off"), "");
      me.cut();
    },
    cut: () => void Bun.spawnSync(["pkill", "-f", `fake-forward.ts ${home}/ports.json`]),
    on: () => rmSync(join(home, "pc-off"), { force: true }),
    /** Somebody other than Baton starts a server there. */ foreign(port: number, name: string, mb: number, script = "") {
      me.set((p) => {
        p.procs[port] = { pid: 7000 + (port % 1000), start: "1", path: "D:\\AI\\engines\\x.exe", mb, name };
        (p.now ??= {})[port] = script;
      });
    },
  };
  write(home, {
    total: 12288,
    top: [{ pid: 4, mb: 420, name: "dwm" }],
    procs: {},
    real: {},
    scripts: {
      "comfy_start.ps1": { name: "python", mb: 8900, port: 8188 },
      "llama_start.ps1": { name: "llama-server", mb: 10100, port: 8080 },
      "muse_start.ps1": { name: "llama-server", mb: 10900, port: 8080 },
    },
    log: [],
    deleted: [],
  });
  return me;
}

if (import.meta.main) {
  const home = process.argv[2],
    script = Buffer.from(process.argv[3], "base64").toString("utf16le"),
    [, what, port] = /^# baton: (\S+)(?: (\d+))?/.exec(script)!,
    /** Every value that came as Base64, without the note for the watch. */ values = [...script.matchAll(/\(V '([^']*)'\)/g)]
      .map((m) => Buffer.from(m[1], "base64").toString("utf8"))
      .filter((v) => !/baton-\d+\.txt$/.test(v)),
    log = (x: string) => change(home, (p) => (p.log.push(x), p)),
    out = (v: unknown) => console.log(JSON.stringify(v));
  const list = <T>(l: T[]) => (l.length === 1 ? l[0] : l); // as PowerShell does it
  if (what === "look") {
    const p = log("look"),
      top = [...p.top, ...Object.values(p.procs).map(({ pid, mb, name }) => ({ pid, mb, name, all: mb + 90 }))].sort((a, b) => b.mb - a.mb);
    out({
      ...{ used: p.used ?? top.reduce((n, x) => n + Math.min(x.mb, x.all || x.mb), 200), total: p.total, top: list(top) },
      listen: list(Object.entries(p.procs).map(([k, x]) => ({ port: +k, pid: x.pid, start: x.start, path: x.path }))),
    });
  } else if (what === "start") {
    const file = values[0],
      name = file.split("\\").at(-1)!,
      p = log(["start", file, ...values.slice(1)].join(" ")),
      s = p.scripts[name];
    if (!s) out({ missing: true });
    else {
      if (p.slow) await Bun.sleep(p.slow);
      const x = change(home, (q) => {
        if (q.broken) return null;
        const id = q.log.length;
        (q.now ??= {})[port] = name;
        return (q.procs[port] = {
          ...{ pid: 9000 + id, start: String(133_000_000 + id), path: `D:\\AI\\engines\\${s.name}.exe` },
          ...{ mb: s.mb, name: s.name },
        });
      });
      out(x ? { pid: x.pid, start: x.start } : { said: "ready: False" });
    }
  } else if (what === "present") {
    const p = log("present");
    out({ files: list(values.filter((f) => p.scripts[f.split("\\").at(-1)!])) });
  } else if (what === "end") {
    const pid = +/Get-Process -Id (\d+)/.exec(script)![1],
      start = /-eq '(\d+)'/.exec(script)![1],
      same = change(home, (p) => {
        const x = p.procs[port];
        return x?.pid === pid && x.start === start && delete p.procs[port];
      });
    await Bun.sleep(60); // its connections are cut with it (fake-forward.ts)
    log(`end ${port}${same ? "" : " (somebody else)"}`);
    out({ done: true });
  } else {
    change(home, (p) => {
      p.log.push(what === "after" ? `after ${port}` : what);
      if (what === "after") p.deleted.push(...values);
    });
    out({ done: true });
  }
}
