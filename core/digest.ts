// What a stored conversation holds, in the order in which a successor needs it: the owner's words, what was decided, the agent's own summary,
// what is open. Taken from the transcript as it is, without a model. For work that goes on in a new session (anew.ts) and for several
// conversations that become one (merge.ts).
import type { Item } from "./types.ts";
import { TAG, attachedTo, bare } from "./wording.ts";
import { clip, clock, oneLine, tilde } from "./util.ts";

export type Part = [title: string, lines: string[]];
type User = Extract<Item, { k: "user" }>;
type Said = Extract<Item, { k: "text" }>;
type Step = Extract<Item, { k: "tool" }>;
export const AGAIN = "The usage limit has reset. Continue where you stopped.";
/** What Baton itself has sent in the owner's place. */
const OWN = /^(The usage limit has reset\. Continue where you stopped\.|\/compact\b)/;
/** A session that was merged from others begins with all of their conversations. For the next one the frame is enough: which they were, and
 * where their full records lie. */
export const framed = (s: string) => {
  const a = s.indexOf("\n<session "),
    z = s.lastIndexOf("</session>\n");
  return /^\[Baton: \d+ sessions merged\]/.test(s) && a > 0 && z > a
    ? `${s.slice(0, a)}\n(What was said there stands in the full records.)\n${s.slice(z + 11)}`
    : s;
};
const inset = (s: string) => s.replace(/\n/g, "\n  ");
/** The last thing that the agent has said: all pieces of its last answer. */
export const lastAnswer = (l: Item[]) => {
  const out: string[] = [];
  for (let i = l.length - 1; i >= 0; i--) {
    const x = l[i];
    if (x.k === "text") out.unshift(x.text);
    else if (x.k === "user") break;
    else if (x.k === "tool" && out.length) break;
  }
  return out.join("\n\n");
};
/** The newest pieces that fit, in their order; what is left out is said. */
export function fit(l: string[], room: number, first = 0): string[] {
  const head = l.slice(0, first),
    out: string[] = [];
  let left = room - head.join("").length,
    i = l.length - 1;
  for (; i >= first && left - l[i].length > 0; i--) {
    out.unshift(l[i]);
    left -= l[i].length;
  }
  return i >= first ? [...head, `(${i - first + 1} more in the full record)`, ...out] : [...head, ...out];
}
/** Which files its steps have changed, and by how many lines. */
export function changed(items: Item[]): Map<string, [add: number, del: number]> {
  const files = new Map<string, [number, number]>();
  for (const x of items)
    if (x.k === "tool" && x.status === "ok")
      for (const f of x.files || []) {
        const c = files.get(f.path) || [0, 0];
        files.set(f.path, [c[0] + f.add, c[1] + f.del]);
      }
  return files;
}
/** The essence. "size": 1 is about 25,000 tokens at most; the parts keep their proportions. */
export function digest(items: Item[], size = 1, when: (t: number) => string = clock): Part[] {
  const n = (x: number) => Math.round(x * size),
    said = items
      .filter((x): x is User => x.k === "user" && !!x.text.trim() && !OWN.test(x.text))
      .map((x) => `- ${when(x.ts)}: ${inset(clip(bare(framed(x.text)), n(6000)))}`),
    asked = items.filter((x): x is Step => x.k === "tool" && x.name === "AskUserQuestion" && !!x.out),
    sum = items.findLast((x) => x.k === "note" && x.text === "Earlier conversation summarized"),
    told = sum?.k === "note" && sum.body ? sum : undefined,
    words = items.filter((x): x is Said => x.k === "text" && x.ts > (sum?.ts || 0)).map((x) => clip(x.text, n(2500))),
    last = lastAnswer(items),
    todo = items.findLast((x) => x.k === "tool" && !!x.todos);
  const out: Part[] = [
    ["What the owner has asked for and decided (oldest first)", fit(said, n(30_000), 1)],
    [
      "Questions that the owner has answered",
      asked.slice(-Math.max(3, Math.min(20, n(20)))).map((x) => `- ${inset(clip(x.out!, Math.max(300, Math.min(900, n(900)))))}`),
    ],
    [`Summary by the agent itself (${told ? when(told.ts) : ""}; older than what follows)`, told ? [clip(told.body!, n(24_000))] : []],
    ["What the agent has said on the way (latest last)", fit(words.slice(0, -1), n(10_000)).map((x) => `- ${inset(x)}`)],
    ["Where it stopped (its last message)", last ? [clip(last, n(8000))] : []],
    [
      "Open to-dos",
      (todo?.k === "tool" ? todo.todos! : [])
        .filter((x) => x.status !== "completed")
        .map((x) => `- [ ] ${x.text}${x.status === "in_progress" ? " (in progress)" : ""}`),
    ],
    [
      "Files changed in that session",
      [...changed(items)].slice(-Math.max(10, Math.min(60, n(60)))).map(([p, c]) => `- ${tilde(p)} (+${c[0]} −${c[1]})`),
    ],
  ];
  return out.filter(([, l]) => l.length);
}
/**
 * What was said, turn by turn. Without "most" it is every word, with the steps in between as one line; only what the steps have printed is left
 * out. With "most" there is less room: an answer keeps its beginning and its end, the newest ones up to twice that length and the oldest half
 * of it. Remarks between the steps get a quarter, and none if that is next to nothing; the steps are only counted. The owner's words stay in
 * any case, except for what was pasted by the page, and so does the last answer.
 */
export function dialogue(items: Item[], when: (t: number) => string, most = Infinity): string {
  const tight = most !== Infinity,
    short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max * 0.65)}\n[… shortened …]\n${s.slice(-max * 0.3)}` : s),
    texts = items.filter((x): x is Said => x.k === "text"),
    age = new Map(texts.map((x, i) => [x, i / Math.max(1, texts.length - 1)])),
    out: string[] = [];
  let said: Said[] = [],
    steps: string[] = [],
    lines: string[] = [];
  const pause = () => {
    if (!steps.length) return;
    // Hundreds of steps say less than their beginning and their end.
    const l = steps.length > 24 ? [...steps.slice(0, 10), `… ${steps.length - 20} more …`, ...steps.slice(-10)] : steps;
    lines.push(`(${steps.length === 1 ? "1 step" : `${steps.length} steps`}: ${l.join("; ")})`);
    steps = [];
  };
  /** The end of a turn: everything that the agent has said and done since the last word of somebody else. */
  const turn = () => {
    pause();
    const answer = said.at(-1),
      n = lines.length;
    if (!tight && n) out.push(`${said[0] ? `**Agent, ${when(said[0].ts)}:**\n` : ""}${lines.join("\n\n")}`);
    if (tight && answer) {
      const room = answer === texts.at(-1) ? Math.max(8000, most * 2) : most * (0.5 + 1.5 * age.get(answer)!),
        remarks = most > 600 ? said.slice(0, -1).filter((x) => x.text.length > 80) : [];
      out.push(
        `**Agent, ${when(said[0].ts)}${done ? `, ${done === 1 ? "1 step" : `${done} steps`}` : ""}:**\n${[
          ...remarks.map((x) => short(x.text, most / 4)),
          short(answer.text, room),
        ].join("\n\n")}`,
      );
    }
    said = [];
    lines = [];
    done = 0;
  };
  let done = 0;
  for (const x of items) {
    if (x.k === "tool") {
      done++;
      steps.push(
        `${x.name} ${oneLine(tilde(x.title), 110)}${x.status === "err" ? " (failed)" : x.status === "denied" ? " (denied)" : ""}`.trim(),
      );
    }
    if (x.k === "user" && x.text.trim() && !OWN.test(x.text)) {
      turn();
      // What Baton or another agent has written there is not the owner's word.
      const files = attachedTo(x.text);
      out.push(
        `**${TAG.exec(x.text)?.[1] ?? "Owner"}, ${when(x.ts)}:**\n${short(bare(tight ? framed(x.text) : x.text), Math.max(6000, most))}${files.length ? `\n\nAttached:\n${files.join("\n")}` : ""}`,
      );
    }
    if (x.k === "text") {
      pause();
      said.push(x);
      lines.push(x.text);
    }
  }
  turn();
  return out.join("\n\n");
}
