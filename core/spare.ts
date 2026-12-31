// Keeps conversations short while that is cheap. Claude Code summarizes a long conversation that somebody has left alone before its cache
// expires, but only in its own windows, not for programs around it. Here Baton does it: shortly before a limit, because at the limit nothing
// can be summarized any more, and before the cache of an idle conversation expires. And helpers with a long history are not woken up again.
import { closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { limits } from "./advice.ts";
import { LARGE, about, life, share, thousands } from "./cache.ts";
import { lifeOf } from "./claude-index.ts";
import { account, prefs } from "./config.ts";
import type { Driver } from "./driver.ts";
import * as hub from "./hub.ts";
import { quotaOf } from "./quota.ts";
import type { Quota, Session } from "./types.ts";
import { clip, log, now, tilde } from "./util.ts";

const HELPER = 300_000, // the caches of helpers live five minutes
  /** Claude Code begins 33,000 tokens before the number it is given. So this summarizes what is long, and not again what has just been. */
  LOW = LARGE + 33_000,
  /** Helpers are summarized from here on, as long as that does not touch a longer conversation of their lead. */ CAP = 2 * LARGE,
  /** So many long helpers may work at once in one session. */ MANY = 3,
  /** At these sizes a helper is told what it holds. */ STEPS = [1.25 * LARGE, 2 * LARGE, 3 * LARGE, 4 * LARGE];

// ---------------------------------------------------------------- the helpers inside a Claude session
export interface Helper {
  id: string;
  name?: string;
  what: string;
  tokens: number;
  /** Until when its cache probably lives. */ warm: number;
  /** An error ended it in the middle of its work, for example a limit. */ cut: boolean;
  /** What it has said last. */ said: string;
  /** When its file was begun and last written. */ began: number;
  wrote: number;
  tree?: string;
  branch?: string;
}
const known = new Map<string, { key: string; h: Helper }>();
/** The end of a file: a transcript can have hundreds of megabytes. */
function tail(path: string, max = 600_000): string {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size,
      from = Math.max(0, size - max),
      b = Buffer.alloc(size - from);
    return b.subarray(0, readSync(fd, b, 0, b.length, from)).toString("utf8");
  } finally {
    closeSync(fd);
  }
}
/** Every helper this session has had, from what Claude Code has written down about them. Reads only. */
export function helpersOf(uid: string): Helper[] {
  const s = hub.view(uid);
  if (!s?.path || s.place || !s.path.endsWith(".jsonl")) return [];
  const dir = join(s.path.slice(0, -6), "subagents");
  let l: string[] = [];
  try {
    l = readdirSync(dir).filter((f) => /^agent-[\w-]+\.jsonl$/.test(f));
  } catch {
    return [];
  }
  return l.flatMap((f) => {
    try {
      const p = join(dir, f),
        at = statSync(p),
        key = `${at.size}:${at.mtimeMs}`,
        had = known.get(p);
      if (had?.key === key) return [had.h];
      const id = f.slice(6, -6),
        meta = (() => {
          try {
            return JSON.parse(readFileSync(p.replace(/\.jsonl$/, ".meta.json"), "utf8"));
          } catch {
            return {};
          }
        })(),
        h: Helper = {
          id,
          name: meta.name,
          what: clip(String(meta.description || meta.name || id), 120),
          tokens: 0,
          warm: 0,
          cut: false,
          said: "",
          began: at.birthtimeMs || at.ctimeMs,
          wrote: at.mtimeMs,
          tree: meta.worktreePath,
          branch: meta.worktreeBranch,
        };
      let first = true;
      for (const line of tail(p).split("\n").reverse()) {
        if (!line.includes('"assistant"')) continue;
        let r: any;
        try {
          r = JSON.parse(line);
        } catch {
          continue; // the first line of the piece may be cut
        }
        if (r.type !== "assistant" || !r.message) continue;
        const u = r.message.usage,
          real = r.message.model !== "<synthetic>";
        if (first) h.cut = !real || !!r.isApiErrorMessage;
        first = false;
        if (real && !h.said)
          h.said = (Array.isArray(r.message.content) ? r.message.content : [])
            .filter((b: any) => b.type === "text")
            .map((b: any) => b.text)
            .join("\n")
            .trim();
        if (real && u && !h.tokens) {
          h.tokens =
            (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
          h.warm = (Date.parse(r.timestamp) || 0) + life(lifeOf(u) || HELPER);
        }
        if (h.tokens && h.said) break;
      }
      known.set(p, { key, h });
      return [h];
    } catch (e) {
      log("helper", e as Error);
      return [];
    }
  });
}
/** The helpers inside the agent that work now. */
export const atWork = (uid: string) =>
  hub
    .running4()
    .find((x) => x.uid === uid)
    ?.driver.helpers?.() || [];
const where = (h: Helper) =>
  h.tree ? `Its worktree is ${tilde(h.tree)}${h.branch ? ` (branch ${h.branch})` : ""}.` : "It worked in the folder of this session.";
/** Each message to an old helper reads all of it again. Those that are small may be woken, as long as it does not add up. */
const woken = new Map<string, { at: number; sum: number }>();
function waking(uid: string, input: any): string | undefined {
  const to = String(input?.recipient || input?.to || "").replace(/^agent-/, ""),
    h = helpersOf(uid).find((x) => x.id === to || (x.name && x.name === to));
  if (!prefs.anew || !h || h.warm > now() || atWork(uid).some((x) => x.id === h.id)) return;
  const s = hub.view(uid)!,
    w = woken.get(uid),
    sum = w && now() - w.at < 1800_000 ? w.sum : 0;
  if (h.tokens < LARGE && sum + h.tokens <= CAP) {
    woken.set(uid, { at: now(), sum: sum + h.tokens });
    return;
  }
  return `Baton did not pass this message on. The helper “${h.what}” holds ${thousands(h.tokens)} tokens and its cache has expired, so one message to it reads all of that again${about(share(s.account, s.model, h.tokens, HELPER))}. ${where(h)} Take over from what it left there: look at the state, save what is not committed if this project commits, and give what is left to a new helper with a short brief. Its last words are in its report; do not read its whole transcript.`;
}
function crowd(uid: string): string | undefined {
  const l = prefs.shrink ? atWork(uid).filter((h) => (h.tokens || 0) >= LARGE) : [];
  if (l.length >= MANY)
    return `Baton did not start another helper: ${l.length} helpers of this session hold more than ${thousands(LARGE)} tokens each, and every step of each reads all of that. Wait until one of them has finished, or do this part yourself.`;
}
const told = new Map<string, number>();
function hint(uid: string, helper?: string): string | undefined {
  if (!helper || !prefs.shrink) return;
  const t = atWork(uid).find((h) => h.id === helper)?.tokens || 0,
    step = STEPS.filter((x) => t >= x).at(-1);
  if (!step || (told.get(helper) || 0) >= step) return;
  told.set(helper, step);
  return `Baton: you hold ${thousands(t)} tokens by now, and every further step reads all of that again. Read only what you still need, in parts, and print no whole files.${step > STEPS[0] ? " Finish the part you are on, commit it if this project commits, and then report what is done and what is left, so that a fresh helper can take the rest." : ""}`;
}

// ---------------------------------------------------------------- before the limit, and before the cache expires
/** Is a window of this account nearly used up? Then when it ends (null: unknown). Nothing: there is time. */
function near(q: Quota, model: string): number | null | undefined {
  const keep = prefs.reserve[q.account],
    l = limits(q, model).filter((w) => {
      const long = w.span > 1000,
        left = w.used == null ? 100 : 100 - w.used - ((long ? keep?.week : keep?.five) || 0);
      return left <= (long ? 3 : 15);
    });
  return l.length ? l.reduce<number | null>((t, w) => (t === null || w.resetsAt === null ? null : Math.max(t, w.resetsAt)), 0) : undefined;
}
/** Nothing can be summarized at the limit itself, and paid usage is not for this. */
const spent = (q: Quota, model: string) => !!q.overage || limits(q, model).some((w) => w.used != null && 100 - w.used < 1);
export const isSpent = (acc: string, model: string) => {
  const q = quotaOf(acc);
  return !!q && spent(q, model);
};
let sleepHold = () => false;
export const setSpareSleepHold = (f: () => boolean) => {
  sleepHold = f;
};
const given = new WeakMap<Driver, number | null>();
function give(uid: string, d: Driver, want: number | null, why?: string) {
  if ((given.get(d) ?? null) === want) return;
  given.set(d, want);
  d.window!(want).then(
    () => why && hub.note(uid, "info", why),
    (e) => log("window", e),
  );
}
const worthKeeping = (s: Session) => s.ctxUsed >= LARGE && !!s.warm && s.warm > now();
/** An idle conversation that is still to be summarized needs its running agent: one that is started again may read all of it anew. */
function keep(uid: string): boolean {
  if (!prefs.shrink) return false;
  const l = hub
    .running4()
    .filter((x) => x.driver.compact)
    .map((x) => hub.view(x.uid)!)
    .filter((s) => s && s.status === "idle" && worthKeeping(s))
    .sort((a, b) => b.warm! - a.warm!);
  return l.slice(0, 4).some((s) => s.uid === uid); // each of them holds some hundred megabytes
}
export function look() {
  if (sleepHold()) return;
  const t = now();
  for (const { uid, driver: d } of hub.running4()) {
    const s = hub.view(uid);
    if (!d.window || !d.compact || !s || s.readOnly || account(s.account)?.ownKey) continue; // with a key each summary would cost money
    const q = quotaOf(s.account),
      end = prefs.shrink && q && !spent(q, s.model) ? near(q, s.model) : undefined,
      pause = end === undefined ? 0 : (end ?? Infinity) - t,
      most = Math.max(0, ...(d.helpers?.() || []).map((h) => h.tokens || 0)),
      long = s.ctxUsed >= LARGE,
      busy = s.status === "working" || s.status === "waiting";
    // The reset comes before the cache ends: then there is nothing to spare.
    const lasts = (long && pause > life()) || (most >= LARGE && pause > life(HELPER));
    if (lasts && (busy || most))
      give(
        uid,
        d,
        LOW,
        `The limit is near. What is long here is summarized with the next step, as long as that is cheap: ${what(s, most)}.`,
      );
    else if (prefs.shrink && most >= 0.75 * CAP && s.ctxUsed < CAP - 60_000) give(uid, d, CAP);
    else give(uid, d, null);
    if (s.status !== "idle" || !worthKeeping(s) || !prefs.shrink || !q || spent(q, s.model)) continue;
    if (s.statusText === "Usage limit reached") continue; // it would be refused
    if ((hub.ttlOf(uid) ?? 0) < 3600_000) continue; // five minutes are over before anybody can say that the owner is away
    if (s.timers?.some((x) => x.at < s.warm!)) continue; // its own timer comes first and keeps the cache alive
    const soon = s.warm! - t < life() * 0.1;
    if (soon || (end !== undefined && pause > s.warm! - t))
      hub.shrink(
        uid,
        `${soon ? "Its cache expires soon" : "The limit is near"}, so this conversation is summarized while that is cheap: ${what(s, 0)}.`,
      );
  }
}
const what = (s: Session, helper: number) =>
  [s.ctxUsed >= LARGE && `${thousands(s.ctxUsed)} tokens`, helper >= LARGE && `helpers with up to ${thousands(helper)} tokens`]
    .filter(Boolean)
    .join(", ");
/** Now, because the owner wants it. */
export async function shrinkNow(uid: string) {
  const s = hub.view(uid);
  if (s?.warm && s.warm < now() && s.ctxUsed >= LARGE)
    throw new Error("Its cache has probably expired, so a summary would read all of it again. Go on in a new session instead.");
  if (!(await hub.shrink(uid, "Summarized because you asked for it.")))
    throw new Error("This works when the agent runs and has nothing to do. Send it a message first, or wait for its turn to end.");
}
export function beginSpare() {
  hub.setSpare({ hint, keep });
  hub.setGuard((uid, _cwd, tool, input) =>
    tool === "SendMessage" ? waking(uid, input) : /^(Agent|Task)$/.test(tool) ? crowd(uid) : undefined,
  );
  const go = () => {
    try {
      look();
    } catch (e) {
      log("spare", e as Error);
    }
  };
  setInterval(go, Math.min(20_000, life() / 40));
  hub.onEvent((e) => e.t === "quotas" && go());
}
export const nameOf = (h: Helper) => h.what || basename(h.tree || h.id);
