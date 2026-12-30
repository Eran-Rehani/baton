// What waits for the owner, in words: reading it out of a model's answer or out of the end of a message, its deadline, and whether two wordings
// mean the same. Without state and without Node, because the interface uses it as well. The list itself is made in todo.ts.
import type { HistoryAsk } from "./types.ts";

export const MOST = 3; // asks of one session
const LONG = 160;

// ---------------------------------------------------------------- deadlines
/** "2026-12-30" for a whole day, or "2026-12-30T09:00". In the time of the place, as people say it. */
const DUE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
/** When it is over: the end of that day, when no hour is given. NaN for what is no date. */
export function dueAt(due: string): number {
  const m = DUE.exec(due);
  if (!m) return NaN;
  const [y, mo, d] = [+m[1], +m[2], +m[3]],
    t = m[4] ? new Date(y, mo - 1, d, +m[4], +m[5]) : new Date(y, mo - 1, d, 23, 59, 59);
  // 31 February would otherwise be a day in March.
  return t.getMonth() === mo - 1 && t.getDate() === d && +(m[4] || 0) < 24 && +(m[5] || 0) < 60 ? t.getTime() : NaN;
}
const midnight = (t: number, days = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
};
/** Due today or over already. */
export const pressing = (due: string | undefined, now: number) => !!due && dueAt(due) < midnight(now, 1);
/** How it stands in the list. */
export function dueWords(due: string, now: number): string {
  const t = dueAt(due);
  if (Number.isNaN(t)) return due;
  const at = new Date(t),
    hour = due.includes("T") ? ` ${due.slice(11)}` : "",
    day = (o: Intl.DateTimeFormatOptions) => at.toLocaleDateString("en-GB", o);
  if (t < now) return `Overdue, ${t >= midnight(now) ? `today${hour}` : day({ day: "numeric", month: "short" })}`;
  if (t < midnight(now, 1)) return `Today${hour}`;
  if (t < midnight(now, 2)) return `Tomorrow${hour}`;
  if (t < midnight(now, 7)) return `${day({ weekday: "short" })}${hour}`;
  return day({ day: "numeric", month: "short", ...(at.getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) }) + hour;
}

// ---------------------------------------------------------------- what the model of the History says
export const ASKS_FIELD = `"asks": [{ "do": "what the user has to do, one action", "due": "YYYY-MM-DD or YYYY-MM-DDTHH:MM", "said": "the words that name this deadline" }]`;
export const ASKS_RULES = `"asks" is what now waits for the user and for nobody else: a question to answer, a choice, an approval, something to run, send, read or sign by hand.
- At most ${MOST}, the most important first. [] when nothing waits for the user. That is the usual case for finished work.
- "do" is ONE concrete action that can be understood without the session. It begins with a verb and has at most 110 characters: "Decide whether branch updates is merged into main".
- Leave out what the agent does next by itself, what waits for a job or a timer, and offers of more work that nothing depends on.
- "due" only if the digest names a deadline for exactly this action. "said" is then copied from the digest word for word. Otherwise leave both out. Never estimate a deadline.
- What stands under WAITING ON THE USER SO FAR and is still open stays, in the same words. What the new activity has settled goes.
- What stands under SETTLED BY THE USER never comes back, unless the new activity asks for it anew.`;

const flat = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** Words that can name a day. "The report" cannot, so it proves no deadline. */
const NAMES_A_DAY =
  /\d|\b(today|tonight|tomorrow|noon|midnight|(mon|tues|wednes|thurs|fri|satur|sun)day|mon|tue|wed|thu|fri|sat|sun|week|month|year)\b/i;
/** Reads "asks". What is not in order is left out instead of refused: the entry is worth more than this. "source": what the model was given. */
export function readAsks(v: unknown, source: string, now: number): HistoryAsk[] {
  const out: HistoryAsk[] = [],
    text = ` ${flat(source)} `;
  for (const x of Array.isArray(v) ? v : []) {
    const say = String(x?.do ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (say.length < 4 || out.some((o) => same(o.do, say))) continue;
    const due = String(x?.due ?? "").trim(),
      said = String(x?.said ?? ""),
      t = dueAt(due),
      // A deadline that is made up would be worse than none.
      proven = flat(said) !== "" && NAMES_A_DAY.test(said) && text.includes(` ${flat(said)} `);
    out.push({
      do: say.length > LONG ? `${say.slice(0, LONG - 1).trimEnd()}…` : say,
      ...(proven && t > now - 366 * 86400_000 && t < now + 3 * 366 * 86400_000 ? { due } : {}),
    });
    if (out.length === MOST) break;
  }
  return out;
}

// ---------------------------------------------------------------- the same in other words
const EMPTY = new Set(
  (
    "a an the and or of to in on at for from with by as is are be was were it its this that these those user you your whether if decide deciding " +
    "decision choose tell say please want would should shall could can will now me my i agent agents baton not"
  ).split(" "),
);
const stem = (w: string) => (w.length > 5 ? w.replace(/(ing|ed|es|s|e)$/, "") : w.length > 3 ? w.replace(/s$|e$/, "") : w);
const words = (s: string) => {
  const all = flat(s).split(" ").filter(Boolean),
    l = all.filter((w) => !EMPTY.has(w));
  return new Set((l.length ? l : all).map(stem));
};
/** Do both ask for the same? Careful: one that comes back is a nuisance, but one that is hidden for the sake of another is lost. */
export function same(a: string, b: string): boolean {
  if (flat(a) === flat(b)) return true;
  const x = words(a),
    y = words(b),
    both = [...x].filter((w) => y.has(w)).length;
  return both >= 2 && both / (x.size + y.size - both) >= 0.67;
}

// ---------------------------------------------------------------- out of a text, without a model
const clean = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[-*+•]|\d+[.)]|#{1,6}|>)\s+/gm, "")
    .replace(/\*\*|__|`|(?<![\p{L}\p{N}])[*_]|[*_](?![\p{L}\p{N}])/gu, "")
    .replace(/\s+/g, " ")
    .trim();
/** Not at "e.g.", not within "v1.2" or a path. */
const sentences = (s: string): string[] =>
  s
    .split(/(?<!\b(?:e\.g|i\.e|vs|etc|ch|sect|fig|eq|no|approx|dr|al))(?<=[.!?…]["”’')]*)\s+/iu)
    .map((x) => x.trim())
    .filter(Boolean);
const cut = (s: string, max = LONG) => (s.length > max ? `${s.slice(0, s.lastIndexOf(" ", max - 1)).trimEnd()} …` : s);
/** The question with which an answer ends, if it ends with one. What stands before the last paragraph has mostly been answered on the way. */
export function closing(text: string): string | undefined {
  const parts = text
      .replace(/```[\s\S]*?(```|$)/g, "\n\n")
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p && !/^\|/.test(p) && !/^(-{3,}|\*{3,})$/.test(p)),
    l = sentences(clean(parts.at(-1) || "")),
    asks = (s: string) => /\?["”’')]*$/.test(s),
    n = l.findLastIndex(asks);
  // After it there may be a short remark, but no new subject.
  if (n < 0 || l.slice(n + 1).join(" ").length > 160) return undefined;
  // "Shall I?" says nothing without what stands before it.
  const q = l[n].length < 30 && n > 0 ? `${l[n - 1]} ${l[n]}` : l[n];
  return q.length > LONG && l[n].length <= LONG ? l[n] : cut(q);
}
/** For entries from before the History wrote "asks": the sentence that speaks of the owner, or the first one. */
export function fitting(open: string): string {
  const l = sentences(clean(open));
  return cut(l.find((s) => /\b(user|you|your|await\w*|waiting|decid\w*|decision|approv\w*|confirm\w*)\b/i.test(s)) || l[0] || "", 200);
}
