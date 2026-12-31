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
const asks = (s: string) => /\?["”’')]*$/.test(s);
/** The sentences of the last paragraph, and which of them is the last one that asks. */
function last(text: string): { l: string[]; n: number } {
  const parts = text
      .replace(/```[\s\S]*?(```|$)/g, "\n\n")
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p && !/^\|/.test(p) && !/^(-{3,}|\*{3,})$/.test(p)),
    l = sentences(clean(parts.at(-1) || ""));
  return { l, n: l.findLastIndex(asks) };
}
/** The question with which an answer ends, if it ends with one. What stands before the last paragraph has mostly been answered on the way. */
export function closing(text: string): string | undefined {
  const { l, n } = last(text);
  // After it there may be a short remark, but no new subject.
  if (n < 0 || l.slice(n + 1).join(" ").length > 160) return undefined;
  // "Shall I?" says nothing without what stands before it.
  const q = l[n].length < 30 && n > 0 ? `${l[n - 1]} ${l[n]}` : l[n];
  return q.length > LONG && l[n].length <= LONG ? l[n] : cut(q);
}

// ---------------------------------------------------------------- answered where it stands
const ROOM = 1500, // what stands before the closing paragraph comes along as far as it fits into this
  NEAR = 200, // with less than this in sight, a question is not answered by one word
  WHOLE = 4000; // a closing paragraph that is longer is read in its session
/** Paragraphs as they were written. A block of code stays one piece, whatever stands in it. */
function blocks(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [],
    fence = "";
  const end = () => {
    const b = cur.join("\n").replace(/^(?:[ \t]*\n)+|\s+$/g, "");
    if (b.trim()) out.push(b);
    cur = [];
  };
  for (const line of text.split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      cur.push(line);
      if (f && f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length).trim()) {
        fence = "";
        end();
      }
    } else if (f) {
      end();
      fence = f;
      cur.push(line);
    } else if (line.trim()) cur.push(line);
    else end();
  }
  end();
  return out;
}
const WH = /^(?:what|which|who|whom|whose|where|when|why|how)\b/i,
  WHETHER =
    /^(?:shall|should|do|does|did|is|are|was|were|can|could|would|will|may|might|must|have|has|had|am|want|ok|okay|ready|go|proceed|sounds?|fine|agreed?)\b/i;
/** Does one word answer it? Then it asks whether: not what, and not which of two. Careful, because the word is sent as it is. */
export function whether(q: string): boolean {
  const parts = q
    .split(/[,;:–—]\s+|\s+-\s+/)
    .map((x) => x.replace(/^(?:and|so|but|then|also|now|well)\s+/i, "").trim())
    .filter(Boolean);
  return !/\bor\b/i.test(q) && !parts.some((p) => WH.test(p)) && parts.some((p) => WHETHER.test(p));
}
/**
 * An answer that ends with a question, for the owner to answer where the question stands. "end" is the end of the answer as it was written: the
 * whole closing paragraph, what follows it, and of what stands before it as much as fits. Without "end" it can only be answered in its session.
 * cut: more stands before it. one: it is the only question in sight, and one word answers it.
 */
export function ending(text: string): { q: string; end?: string; cut?: true; one?: true } | undefined {
  const q = closing(text);
  if (!q) return undefined;
  const { l, n } = last(text),
    all = blocks(text),
    plain = (b: string) => !/^\s*(?:`{3,}|~{3,})/.test(b) && !/^\|/.test(b.trim()) && !/^(-{3,}|\*{3,})$/.test(b.trim()),
    at = all.findLastIndex(plain);
  if (at < 0) return { q };
  let from = at,
    size = all.slice(at).join("\n\n").length;
  if (size > WHOLE) return { q };
  while (from > 0 && size + all[from - 1].length + 2 <= ROOM) size += all[--from].length + 2;
  // "Is that all right?" says nothing alone. Of a paragraph that is too long to come along, its end does: from a sentence or a line on.
  let before = "";
  if (from > 0 && size < NEAR && plain(all[from - 1])) {
    const tail = all[from - 1].slice(size - ROOM),
      at = tail.search(/(?<=[.!?…:]["”’')]*)\s|\n/);
    if (at >= 0 && tail.length - at > 40) before = `… ${tail.slice(at).trim()}\n\n`;
  }
  const end = before + all.slice(from).join("\n\n"),
    shown = flat(clean(end)),
    asking = sentences(clean(before + all.slice(from).filter(plain).join("\n\n"))).filter(asks);
  // What is shown has to hold the whole closing paragraph, however the two ways of reading paragraphs differ.
  if (!shown.includes(flat(l.join(" ")))) return { q };
  // One word is offered only for what can be seen: a single question, and enough of what it is about.
  const one = asking.length === 1 && whether(l[n]) && (from === 0 || end.length >= NEAR);
  return { q, end, ...(from > 0 && { cut: true as const }), ...(one && { one: true as const }) };
}
/** For entries from before the History wrote "asks": the sentence that speaks of the owner, or the first one. */
export function fitting(open: string): string {
  const l = sentences(clean(open));
  return cut(l.find((s) => /\b(user|you|your|await\w*|waiting|decid\w*|decision|approv\w*|confirm\w*)\b/i.test(s)) || l[0] || "", 200);
}
