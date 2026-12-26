// What a successor gets to read of a conversation: every word when there is room, and what counts most when there is not.
import { expect, test } from "bun:test";
import { AGAIN, dialogue, digest, fit, framed, lastAnswer } from "../core/digest.ts";
import type { Item } from "../core/types.ts";
import { ATTACHED } from "../core/wording.ts";

let n = 0;
const at = (t: number) => `t${t}`,
  user = (text: string): Item => ({ k: "user", id: `u${++n}`, ts: n, text }),
  say = (text: string): Item => ({ k: "text", id: `s${++n}`, ts: n, text }),
  step = (title: string, more: any = {}): Item => ({
    k: "tool",
    id: `t${++n}`,
    ts: n,
    name: "Bash",
    kind: "shell",
    title,
    status: "ok",
    ...more,
  }),
  long = (mark: string, size: number) => `${mark}-BEGIN ${"word ".repeat(size / 5)}${mark}-END`;

test("with room it is every word, in the order in which it was said, and the steps are named", () => {
  n = 0;
  const l = [
    user("Fix the grid"),
    say("Let me look."),
    step("cat grid.py", { out: "SECRET OUTPUT" }),
    step("pytest", { status: "err" }),
    say("The step is too large."),
    user("Then limit it"),
    step("sed"),
    say("Done."),
  ];
  expect(dialogue(l, at)).toBe(
    [
      "**Owner, t1:**\nFix the grid",
      "**Agent, t2:**\nLet me look.\n\n(2 steps: Bash cat grid.py; Bash pytest (failed))\n\nThe step is too large.",
      "**Owner, t6:**\nThen limit it",
      "**Agent, t8:**\n(1 step: Bash sed)\n\nDone.",
    ].join("\n\n"),
  );
});
test("what Baton has sent by itself is left out, and what another agent wrote does not count as the owner's word", () => {
  const t = dialogue(
    [user(AGAIN), user("/compact Keep all"), user("[Baton: your agent has finished]\n\n## a1\nAll fine"), say("Good")],
    at,
  );
  expect(t).not.toContain("usage limit");
  expect(t).not.toContain("/compact");
  expect(t).toStartWith("**your agent has finished, ");
  expect(t).not.toContain("Owner");
});
test("attached files are named with the message that they came with", () => {
  expect(dialogue([user(`Read this\n\n${ATTACHED}\n- /a/runs.csv (1 KB)\n- /a/b.pdf (2 MB)`)], at)).toEndWith(
    "Read this\n\nAttached:\n- /a/runs.csv (1 KB)\n- /a/b.pdf (2 MB)",
  );
});
test("when room is scarce the answers come before the remarks, the new before the old, and the owner's words stay", () => {
  const turns = (k: number) => [
      user(`Question ${k}: ${"why ".repeat(200)}`),
      say("Let me see."),
      say(long(`R${k}`, 3000)),
      step("ls"),
      say(long(`A${k}`, 9000)),
    ],
    l = [1, 2, 3, 4].flatMap(turns),
    t = dialogue(l, at, 2000),
    size = (k: number) => t.indexOf(`A${k}-END`) - t.indexOf(`A${k}-BEGIN`);
  for (const k of [1, 2, 3, 4]) {
    expect(t).toContain(`Question ${k}: ${"why ".repeat(199)}`);
    // The beginning and the end of each answer, and of the remarks that say something.
    for (const x of [`A${k}-BEGIN`, `A${k}-END`, `R${k}-BEGIN`, `R${k}-END`]) expect(t).toContain(x);
  }
  expect(t).not.toContain("Let me see.");
  expect(t).toMatch(/\*\*Agent, t\d+, 1 step:\*\*/);
  expect(size(1)).toBeLessThan(size(2));
  expect(size(2)).toBeLessThan(size(3));
  expect(size(4)).toBeGreaterThan(7000); // where it stands now
  // Scarcer still: no remarks at all.
  const s = dialogue(l, at, 400);
  expect(s).not.toContain("R3-BEGIN");
  expect(s).toContain("A1-BEGIN");
  expect(s).toContain(`Question 1: ${"why ".repeat(199)}`);
  expect(s.length).toBeLessThan(t.length);
});
test("less room never gives more text", () => {
  const l = Array.from({ length: 30 }, (_, i) => [user(`Q${i}`), say(long(`r${i}`, 500)), step("x"), say(long(`a${i}`, 4000))]).flat();
  let last = dialogue(l, at).length;
  for (const most of [40_000, 10_000, 4000, 2500, 1600, 1000, 600, 300]) {
    const now = dialogue(l, at, most).length;
    expect([most, now <= last + 400]).toEqual([most, true]);
    last = now;
  }
});
test("the essence: words of the owner, questions that were answered, the agent's summary, what is open, and which files", () => {
  const l: Item[] = [
      user("Fix the grid"),
      say("Old words"),
      { k: "note", id: "n1", ts: ++n, level: "info", text: "Earlier conversation summarized", body: "THE SUMMARY" },
      step("asked", { name: "AskUserQuestion", out: "Which one? B" }),
      step("edit", { files: [{ path: "/x/grid.py", diff: "", add: 3, del: 1 }] }),
      step("todo", {
        todos: [
          { text: "Plot it", status: "in_progress" },
          { text: "Read", status: "completed" },
        ],
      }),
      say("New words"),
      user("Go on"),
      say("The end"),
    ],
    d = new Map(digest(l, 1, at));
  expect([...d.keys()].map((x) => x.split(" (")[0])).toEqual([
    "What the owner has asked for and decided",
    "Questions that the owner has answered",
    "Summary by the agent itself",
    "What the agent has said on the way",
    "Where it stopped",
    "Open to-dos",
    "Files changed in that session",
  ]);
  expect([...d.values()].flat().join("\n")).not.toContain("Old words"); // the summary has them
  expect(d.get("Open to-dos")).toEqual(["- [ ] Plot it (in progress)"]);
  expect(d.get("Files changed in that session")).toEqual(["- /x/grid.py (+3 −1)"]);
  expect(lastAnswer(l)).toBe("The end");
});
test("what does not fit is said, and the first word of the owner stays", () => {
  const l = ["first", ...Array.from({ length: 9 }, (_, i) => `item ${i} ${"x".repeat(90)}`)];
  expect(fit(l, 320, 1)).toEqual(["first", "(6 more in the full record)", ...l.slice(-3)]);
  expect(fit(["a", "b"], 100)).toEqual(["a", "b"]);
});
test("a session that was merged itself tells the next one where the records lie, and not everything again", () => {
  const merged = `[Baton: 2 sessions merged]\n\nThe work of 2 …\n\n1. “A”\n2. “B”\n\n<session number="1" title="A">\n${"said ".repeat(9000)}\n</session>\n\n<session number="2" title="B">\nmore\n</session>\n\n## Full records\n- Session 1: /r/1.md\n\n## Your task\nGo on`;
  expect(framed("Just <session x> a word")).toBe("Just <session x> a word");
  expect(framed(merged)).toBe(
    "[Baton: 2 sessions merged]\n\nThe work of 2 …\n\n1. “A”\n2. “B”\n\n(What was said there stands in the full records.)\n\n## Full records\n- Session 1: /r/1.md\n\n## Your task\nGo on",
  );
  const l = [user(merged), say("Both stand still.")];
  expect(digest(l, 1, at)[0][1][0]).toContain("- Session 1: /r/1.md");
  expect(dialogue(l, at, 2000)).toContain("- Session 1: /r/1.md");
  expect(dialogue(l, at, 2000).length).toBeLessThan(600);
  expect(dialogue(l, at)).toContain("said said"); // with room it is every word
});
