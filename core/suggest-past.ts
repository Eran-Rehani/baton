// What Baton has suggested before, and what became of it. A refresh adds to the list instead of replacing it (decided 29 Dec 2026), so the next
// suggestions have to be others: not the same idea in other words, and not the one next door. The model is told what there was, and what it
// answers is checked here against the same list, because a model that is told "not again" still words an old idea anew.
import { kv } from "./db.ts";
import type { ContinueSuggestion, FreshSuggestion, SuggestEnd } from "./types.ts";
import { now, oneLine } from "./util.ts";

export interface Past {
  id: string;
  title: string;
  why: string;
  fresh: boolean;
  /** The field it belongs to, in the words of the model: "report defence". */ area?: string;
  cwd: string;
  uids: string[];
  ideaId?: string;
  /** How its prompt begins. A session that was started with it holds these words as if the owner had said them. */ begins: string;
  at: number;
  /** Undefined: it is on the list. */ how?: SuggestEnd;
  ended?: number;
}
const DAY = 86400_000,
  KEY = "suggestPast",
  MOST = 400,
  /** How long an area counts as covered after its last suggestion has left the list. The idea itself stays known for good. */ AREA_DAYS = 7,
  /** As many are shown to the model, the latest first. */ SHOWN = 150;
export const HOW: Record<SuggestEnd, string> = {
  dismissed: "not wanted",
  started: "started",
  saved: "kept as an idea",
  todo: "on the to-do list",
};

export const past = (): Past[] => kv.get<Past[]>(KEY) || [];
function keep(l: Past[]) {
  // What is on the list is never forgotten; of the rest the oldest go.
  let over = l.length - MOST;
  kv.set(KEY, over > 0 ? l.filter((p) => !(p.how && over-- > 0)) : l);
}
export const begins = (prompt: string) => oneLine(prompt, 90).replace(/…$/, "").toLowerCase();
type Card = ContinueSuggestion | FreshSuggestion;
export const asPast = (cards: Card[]) =>
  cards.map((c): Past => ({
    id: c.id,
    title: c.title,
    why: oneLine(c.why, 160),
    fresh: !("action" in c),
    area: c.area,
    cwd: c.cwd,
    uids: "action" in c ? c.uids : c.basedOn,
    ideaId: "action" in c ? c.ideaId : undefined,
    begins: begins(c.prompt),
    at: c.at || now(),
  }));
export function remember(cards: Card[]) {
  const l = past(),
    had = new Set(l.map((p) => p.id)),
    add = asPast(cards).filter((c) => !had.has(c.id));
  if (add.length) keep([...l, ...add]);
}
/** What became of it. "back" puts it on the list again. */
export function mark(id: string, how: SuggestEnd | "back") {
  const l = past(),
    p = l.find((x) => x.id === id);
  if (!p) return;
  p.how = how === "back" ? undefined : how;
  p.ended = how === "back" ? undefined : now();
  keep(l);
}
/** A newer suggestion for the same work has taken its place. */
export function drop(ids: string[]) {
  if (ids.length) keep(past().filter((p) => !ids.includes(p.id)));
}

// ---------------------------------------------------------------- alike
const FILLER = new Set(
  (
    "the and for from into with that this your you our its are was were not but than then them they their what when which while where how all any each " +
    "one two new now add make use using run check build create write set get past recent existing current session sessions work project small short " +
    "simple single based before after across every still have has had will can should would could"
  ).split(" "),
);
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ations?|ings?|ed|es|s|e)$/, "") : w);
export const words = (s: string) =>
  new Set(
    s
      .normalize("NFKC")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2 && !FILLER.has(w))
      .map(stem),
  );
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
/** The same idea in other words, by its title and by what it is about. */
export function alike(a: { title: string; why?: string }, b: { title: string; why?: string }): boolean {
  const ta = words(a.title),
    tb = words(b.title),
    t = shared(ta, tb),
    small = Math.min(ta.size, tb.size);
  if (!small) return false;
  if (t / (ta.size + tb.size - t) >= 0.5 || (small >= 3 && t / small >= 0.75)) return true;
  const wa = words(`${a.title} ${a.why || ""}`),
    wb = words(`${b.title} ${b.why || ""}`),
    w = shared(wa, wb);
  return t >= 2 && w / Math.min(wa.size, wb.size) >= 0.5;
}
// Words that say nothing about which area it is: "Baton app" and "Baton tests" are the same one, "CV tools" and "Mac tools" are not.
const VAGUE = words(
  "app apps tool tools research workflow automation maintenance improvements testing tests quality development personal software agent agents ai",
);
/** The same area: a word in common that means something. */
export function sameArea(a = "", b = ""): boolean {
  const wa = words(a),
    wb = words(b),
    real = [...wa].filter((w) => !VAGUE.has(w)),
    other = [...wb].filter((w) => !VAGUE.has(w));
  if (!real.length || !other.length) return !!wa.size && shared(wa, wb) === Math.max(wa.size, wb.size);
  return real.some((w) => other.includes(w));
}
/** The areas of new ideas that are on the list or have left it only lately. */
export const covered = (l = past(), t = now()) => l.filter((p) => p.fresh && (!p.how || t - (p.ended || p.at) < AREA_DAYS * DAY));

// ---------------------------------------------------------------- what the model hears of it
const day = (ms: number) => new Date(ms).toLocaleDateString("sv-SE");
export function told(l = past()): string {
  if (!l.length) return "";
  const line = (p: Past) =>
      `- ${p.fresh ? "new" : "continue"} | ${p.title}${p.area ? ` | area: ${p.area}` : ""} | ${p.how ? `${HOW[p.how]} ${day(p.ended || p.at)}` : "on the list"}${p.fresh ? "" : ` | ${[...p.uids, p.ideaId || ""].filter(Boolean).join(", ")}`}`,
    latest = [...l].reverse(),
    shown = [...latest.filter((p) => !p.how), ...latest.filter((p) => p.how)].slice(0, SHOWN),
    areas = [...new Set(covered(l).map((p) => p.area || p.title))];
  return [
    "# Suggested before (do not suggest these again, in no other words either)",
    ...shown.map(line),
    ...(areas.length ? ["", "## Areas that are covered: every new idea has to come from another one", ...areas.map((a) => `- ${a}`)] : []),
  ].join("\n");
}
