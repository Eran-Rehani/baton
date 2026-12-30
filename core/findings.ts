// What the agents of a session have found so far, for its summary (recap.ts). The lead hears of them only when they are done, so this looks into
// their own conversations, also of those that are still at work: Baton's agents (team.ts) and the helpers inside Claude Code (spare.ts).
// Never a picture, and it changes nothing in any of them.
import { account } from "./config.ts";
import * as hub from "./hub.ts";
import { atWork, helpersOf } from "./spare.ts";
import { busy, team } from "./team.ts";
import type { Item, Session } from "./types.ts";
import { clip, log, now, oneLine, tilde } from "./util.ts";
import { bare } from "./wording.ts";

export interface Found {
  /** "a1", or for a helper inside Claude Code what it does. */ name: string;
  /** What only somebody who may read it may know: its title. */ title?: string;
  who: string;
  /** In words, for one that has ended badly or waits. */ state?: string;
  busy: boolean;
  at: number;
  till: number;
  items: Item[];
  /** The session it is, for the question who may read it. Helpers inside Claude Code belong to the session of their lead. */ of?: Session;
}
type Span = Pick<Found, "at" | "till" | "busy">;
/**
 * Which of them belong into a summary since `since`. All that worked since then; and as long as one is still at work, the whole batch: those
 * whose work overlapped with it, directly or through others. So a message to the lead in the middle of a batch does not make what was found before it
 * disappear. `from`: where the batch began.
 */
export function batch<T extends Span>(l: T[], since: number): { l: T[]; from: number } {
  let from = Math.min(Infinity, ...l.filter((x) => x.busy).map((x) => x.at));
  if (from < Infinity)
    for (let more = true; more;) {
      more = false;
      for (const x of l) if (x.at < from && x.till >= from) ((from = x.at), (more = true));
    }
  from = Math.min(from, since);
  return { l: l.filter((x) => x.busy || x.till >= from), from };
}

const ALL = 40_000, // characters for all of them together
  LEAST = 1_500,
  MOST = 9_000;
/** What a command has printed: how it begins, and its end, where the result mostly stands. */
const ends = (s: string, n: number) => {
  const t = oneLine(s, 1e6);
  return t.length <= n ? t : `${t.slice(0, Math.floor(n / 3))} … ${t.slice(-Math.floor((n * 2) / 3))}`;
};
/** One of them in at most `max` characters. What it has said counts most, then what failed, its thoughts, and what its last steps gave: many say nothing
 * before they are done. */
export function told(f: Found, max: number): string {
  const steps = f.items.filter((x) => x.k === "tool") as Extract<Item, { k: "tool" }>[],
    bad = steps.filter((x) => x.status === "err" || x.status === "denied").length,
    ask = f.items.find((x) => x.k === "user") as Extract<Item, { k: "user" }> | undefined,
    last = f.items.findLast((x) => x.k === "text" && !!x.text.trim()),
    mins = Math.max(0, Math.round((f.till - f.at) / 60_000)),
    task = ask && bare(ask.text),
    head = [
      `--- SUBAGENT ${f.name}${f.title ? ` "${f.title}"` : ""} (${f.who}): ${f.busy ? "STILL RUNNING" : "FINISHED"}${f.state ? ` (${f.state})` : ""}, ${mins} min, ${steps.length} tool calls (${bad} failed or declined) ---`,
      ...(task ? [`TASK: ${oneLine(task, 300)}`] : []),
    ].join("\n"),
    lines: { i: number; p: number; text: string }[] = [];
  let shown = 0;
  for (let i = f.items.length - 1; i >= 0; i--) {
    const x = f.items[i],
      put = (p: number, text: string) => lines.push({ i, p, text });
    if (x.k === "text" && x.text.trim())
      x === last
        ? put(0, `${f.busy ? "[SAID LAST]" : "[REPORT]"} ${clip(x.text.trim(), Math.max(900, Math.floor(max * 0.7)))}`)
        : put(1, `[SAID] ${clip(x.text.trim(), 900)}`);
    else if (x.k === "think" && x.text.trim()) put(3, `[THOUGHT] ${oneLine(x.text, 400)}`);
    else if (x.k === "note" && x.level !== "info") put(2, `[NOTE] ${oneLine(x.text, 200)}`);
    else if (x.k === "tool") {
      const title = `${x.name}: ${oneLine(tilde(x.title), 140)}`;
      if (x.status === "err" || x.status === "denied")
        put(2, `[${x.status === "err" ? "FAILED" : "DECLINED"}] ${title}${x.out ? ` | ${ends(x.out, 260)}` : ""}`);
      else if (x.status === "run") put(1, `[RUNNING NOW] ${title}`);
      // The report of one that has finished says what its steps gave.
      else if (f.busy && shown < 25) {
        shown++;
        put(4, `[STEP] ${title}${x.out && ["shell", "web", "agent"].includes(x.kind) ? ` | ${ends(x.out, 260)}` : ""}`);
      }
    }
  }
  let room = max - head.length;
  const kept = lines
    .sort((a, b) => a.p - b.p || b.i - a.i)
    .filter((x) => x.p === 0 || (room >= x.text.length && ((room -= x.text.length + 1), true)));
  const left = lines.length - kept.length;
  return [
    head,
    ...kept.sort((a, b) => a.i - b.i).map((x) => x.text),
    ...(left ? [`(${left} more entries left out)`] : []),
    ...(lines.length ? [] : ["(nothing said or done yet)"]),
  ].join("\n");
}
/** All of them for one reader. What this one may not read is only named, and without its title, which may come from what was said there. */
export function findings(l: Found[], may: (s: Session) => boolean): string {
  const open = l.filter((f) => !f.of || may(f.of)),
    each = Math.min(MOST, Math.max(LEAST, Math.floor(ALL / (open.length || 1))));
  return l
    .map((f) =>
      open.includes(f)
        ? told(f, each)
        : `--- SUBAGENT ${f.name} (${f.who}): ${f.busy ? "STILL RUNNING" : "FINISHED"}. Its conversation may not be read by the account that writes this summary, so its findings are missing here ---`,
    )
    .join("\n\n");
}

/** Those that belong into the summary of this session since `since`, the first one first. */
export async function found(uid: string, since: number): Promise<Found[]> {
  const lead = hub.view(uid);
  if (!lead) return [];
  const mine = team(uid).map((s) => ({ s, h: undefined, at: s.created, till: busy(s) ? now() : s.updated, busy: busy(s) })),
    on = new Set(atWork(uid).map((x) => x.id)),
    // In a terminal Baton does not hear of them: there one that has just written is at work.
    seen = lead.owner === "external" && lead.status === "working",
    own = helpersOf(uid).map((h) => {
      const works = on.has(h.id) || (seen && now() - h.wrote < 120_000);
      return { s: undefined, h, at: h.began, till: works ? now() : h.wrote, busy: works };
    }),
    { l, from } = batch(
      [...mine, ...own].sort((a, b) => a.at - b.at),
      since,
    );
  const all = await Promise.all(
    l.map(async ({ s, h, ...span }): Promise<Found | undefined> => {
      try {
        const items = s ? (await hub.transcript(s.uid, true)).items : await hub.subagent(uid, h!.id),
          // One that was there before the batch began: only what it has done since. The times of a file and of its first lines differ a little.
          part = span.at >= from ? items : items.filter((x) => x.ts >= from || !x.ts);
        return s
          ? {
              ...span,
              name: s.nick || "agent",
              title: s.title,
              who: `${account(s.account)?.label || s.account}${s.model ? `, ${s.model}` : ""}`,
              state: s.pending.length
                ? `waits for the user: ${s.pending.map((p) => oneLine(p.title, 100)).join("; ")}`
                : s.status === "error" || s.statusText === "Usage limit reached"
                  ? s.statusText || "error"
                  : undefined,
              items: part,
              of: s,
            }
          : { ...span, name: `"${h!.what}"`, who: "inside this agent", state: h!.cut && !span.busy ? "cut off" : undefined, items: part };
      } catch (e) {
        log("findings", e as Error);
      }
    }),
  );
  return all.filter((x): x is Found => !!x);
}
