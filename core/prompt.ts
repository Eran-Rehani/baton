// Saved prompts: what they may be, the name that is suggested, finding one, and the gaps in them. Pure functions, shared by the core and the
// interface.
export interface Prompt {
  id: string;
  name: string;
  text: string;
}
/** Nothing is cut to fit. What is more than this is refused, with the number. */
export const MOST = { prompts: 100, name: 60, text: 20_000 };

// ---------------------------------------------------------------- gaps
/** A gap is a name in braces that stands by itself, `{paper}` or `{first name}`. */
export interface Gap {
  name: string;
  at: number;
  end: number;
}
/** Code, formulas and LaTeX commands with their arguments: the braces in there are theirs. Only `{file}`, alone in its backticks, is a gap. */
const THEIRS =
  /(`\{[^{}`\n]*\}`)|```[\s\S]*?(?:```|$)|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$(?! )[^$\n]*[^$\n ]\$(?!\d)|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\\begin\{(\w+\*?)\}[\s\S]*?\\end\{\2\}|\\[a-z]+\*?(?:\s*(?:\[[^\]\n]*\]|\{[^{}\n]*\}))+/gi;
const NAME = /\{(\p{L}[\p{L}\p{M}\p{N} _'’-]{0,38}[\p{L}\p{M}\p{N}])\}/gu;
/** Text goes before a gap with a space, a line or a sign between them. Code attaches it, `f{x}`, `${x}`, or assigns it, `= {x}`. */
const BEFORE = /(?:^|[\s/:*–—-])["'“‘«„([`]*$/,
  ASSIGNS = /(?:=>?|\))\s*$/,
  AFTER = /^(?:[({[}]|\s*=|\s+from\s*["'])/;
/**
 * The gaps of a text, in their order. When in doubt a brace is not a gap: then the text is simply inserted as it is, while a wrong gap would
 * be selected and typed over.
 */
export function gaps(text: string): Gap[] {
  if (!text.includes("{")) return [];
  const t = text.replace(THEIRS, (m, alone) => alone ?? "x".repeat(m.length)), // as long as before, so that every position stays
    out: Gap[] = [];
  for (const m of t.matchAll(NAME)) {
    const end = m.index + m[0].length,
      before = t.slice(Math.max(0, m.index - 40), m.index);
    if (BEFORE.test(before) && !ASSIGNS.test(before) && !AFTER.test(t.slice(end, end + 40))) out.push({ name: m[1], at: m.index, end });
  }
  return out;
}

// ---------------------------------------------------------------- names
/** A name from the first words of a text, so that one click is enough to save it. */
export function nameFor(text: string, taken: string[] = []): string {
  const line =
    text
      .split("\n")
      .map((l) =>
        l
          .replace(/^[\s#>*+-]+|[*`]/g, "")
          .replace(NAME, "…")
          .trim(),
      )
      .find(Boolean) || "";
  let name = "";
  for (const w of line.split(/\s+/)) {
    if (name && name.length + 1 + w.length > 40) break;
    name += (name && " ") + w;
  }
  name = [...name.replace(/^[\s,.;:…–—-]+|[\s,.;:…–—-]+$/g, "")].slice(0, 40).join("") || "Prompt";
  const has = new Set(taken.map((x) => x.toLowerCase()));
  for (let n = 2, first = name; has.has(name.toLowerCase()); n++) name = `${first} ${n}`;
  return name;
}
/** The prompts that contain every word, those with the words in their name first. */
export function find(list: Prompt[], query: string): Prompt[] {
  const q = query.trim().toLowerCase(),
    words = q.split(/\s+/),
    rank = (p: Prompt) => {
      const name = p.name.toLowerCase(),
        all = (s: string) => words.every((w) => s.includes(w));
      return name.startsWith(q) ? 0 : all(name) ? 1 : all(`${name} ${p.text.toLowerCase()}`) ? 2 : 3;
    };
  return list
    .map((p) => ({ p, r: rank(p) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r)
    .map((x) => x.p);
}
