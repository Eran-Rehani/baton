// What was in use on each machine in the last hour, for the lines on its page. The others are asked only while somebody looks, so theirs have
// gaps. This Mac looks at itself once a minute, without a shell and without asking anybody. In memory only: it begins anew with Baton.
import { cpus, totalmem } from "node:os";
import { memory } from "../desktop.ts";
import { LINUX } from "../os.ts";
import { now, run } from "../util.ts";
import { type Machine, type Use, inPercent } from "./types.ts";

const HOUR = 3600_000,
  all = new Map<string, Use[]>();
export const past = (id: string): Use[] => all.get(id) || [];
/** Writes an answer down, if it says anything about this at all. A cluster does not. */
export function keep(id: string, m: Pick<Machine, "at" | "cpu" | "mem" | "gpus">) {
  const u = inPercent(m);
  if (u.slice(1).every((x) => x === null)) return;
  const l = [...past(id).filter((x) => x[0] > m.at - HOUR && x[0] < m.at), u];
  all.set(id, l);
}

let ticks = { busy: 0, all: 0 };
/** How busy this Mac was since this was asked last, from its own counters. The first time nobody can know. */
export function load(): number | undefined {
  const t = { busy: 0, all: 0 },
    was = ticks;
  for (const { times: x } of cpus()) {
    const busy = x.user + x.nice + x.sys + x.irq;
    t.busy += busy;
    t.all += busy + x.idle;
  }
  ticks = t;
  return was.all && t.all > was.all ? (t.busy - was.busy) / (t.all - was.all) : undefined;
}
/** Memory in use as Activity Monitor counts it: of programs, of the system, and what is compressed. */
export function inUse(vmstat: string): number {
  const n = (what: string) => +(vmstat.match(new RegExp(`${what}\\D+(\\d+)`))?.[1] || 0);
  return (n("Anonymous pages") + n("Pages wired down") + n("Pages occupied by compressor")) * n("page size of");
}
/** Called every minute. Nothing is done when somebody has looked just now anyway. */
export async function self(id: string) {
  if (now() - (past(id).at(-1)?.[0] ?? 0) < 50_000) return;
  const used = LINUX ? memory()?.used : inUse((await run(["/usr/bin/vm_stat"])).out),
    busy = load();
  keep(id, {
    at: now(),
    cpu: busy === undefined ? undefined : { load: busy, cores: cpus().length },
    mem: used ? { used, total: totalmem() } : undefined,
  });
}
