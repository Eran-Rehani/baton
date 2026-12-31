// What waits for the owner, in words (core/asks.ts): deadlines that have to be proven, questions at the end of an answer, and wordings that mean
// the same.
import { describe, expect, test } from "bun:test";
import { closing, dueAt, dueWords, ending, fitting, pressing, readAsks, same, whether } from "../core/asks.ts";

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime(),
  NOW = at(2026, 12, 28, 17, 0);

describe("deadlines", () => {
  test("a day lasts until its end, an hour is exact, and what is no date is none", () => {
    expect(dueAt("2026-12-30T09:00")).toBe(at(2026, 12, 30, 9));
    expect(dueAt("2026-12-30")).toBeGreaterThan(at(2026, 12, 30, 23, 59));
    for (const x of ["2026-02-31", "2026-13-01", "2026-12-30T25:00", "2026-12-30T10:75", "tomorrow", "", "2026-12-30 09:00"])
      expect([x, dueAt(x)]).toEqual([x, NaN]);
  });
  test("how it is said, and when it is pressing", () => {
    const say = (d: string) => dueWords(d, NOW);
    expect(say("2026-12-27")).toBe("Overdue, 27 Dec");
    expect(say("2026-12-28T09:00")).toBe("Overdue, today 09:00");
    expect(say("2026-12-28")).toBe("Today");
    expect(say("2026-12-28T20:25")).toBe("Today 20:25");
    expect(say("2026-12-29T09:00")).toBe("Tomorrow 09:00");
    expect(say("2026-12-30T09:00")).toBe("Wed 09:00");
    expect(say("2027-01-15")).toBe("15 Jan 2027");
    expect(["2026-12-27", "2026-12-28", "2026-12-29", undefined].map((d) => pressing(d, NOW))).toEqual([true, true, false, false]);
  });
});

describe("what the model says", () => {
  const digest = "[U 2026-12-27 10:13] The review is on Wed 30 Dec 09:00. The report is due 15 January.";
  const one = (x: any) => readAsks([{ do: "Schedule the review", ...x }], digest, NOW)[0];
  test("a deadline counts only with words that stand in the text and can name a day", () => {
    expect(one({ due: "2026-12-30T09:00", said: "Wed 30 Dec, 09:00" })).toEqual({ do: "Schedule the review", due: "2026-12-30T09:00" });
    expect(one({ due: "2027-01-15", said: "due 15 January" }).due).toBe("2027-01-15");
    expect(one({ due: "2026-12-31", said: "by 31 December" }).due).toBeUndefined(); // stands nowhere
    expect(one({ due: "2026-12-31", said: "The report" }).due).toBeUndefined(); // names no day
    expect(one({ due: "2026-12-31" }).due).toBeUndefined();
    expect(one({ due: "soon", said: "15 January" }).due).toBeUndefined();
    expect(one({ due: "2126-12-31", said: "15 January" }).due).toBeUndefined();
    expect(one({ due: "2026-12-30", said: "5 Januar" }).due).toBeUndefined(); // not in the middle of words
  });
  test("three at most, none twice, and what is out of order is left out instead of refused", () => {
    expect(readAsks(undefined, digest, NOW)).toEqual([]);
    expect(readAsks("x", digest, NOW)).toEqual([]);
    expect(readAsks([null, 5, {}, { do: "" }, { do: "Approve the plan" }, { do: "approve  the plan." }], digest, NOW)).toEqual([
      { do: "Approve the plan" },
    ]);
    expect(
      readAsks(
        ["one", "two", "three", "four"].map((x) => ({ do: `Read chapter ${x}` })),
        digest,
        NOW,
      ),
    ).toHaveLength(3);
    expect(readAsks([{ do: "Read ".repeat(100) }], digest, NOW)[0].do.length).toBeLessThanOrEqual(160);
  });
});

test("the same in other words, but not another thing about the same subject", () => {
  for (const [a, b] of [
    ["Decide whether to delete the 12 GB of NVIDIA shader cache", "Decide on deleting the 12 GB NVIDIA shader cache"],
    ["Decide whether branch updates is merged into main", "Merge branch updates into main?"],
    ["Log in to Cluster", "log in to Cluster."],
  ])
    expect([a, same(a, b)]).toEqual([a, true]);
  for (const [a, b] of [
    ["Approve merging the branch updates", "Approve installing the branch updates"],
    ["Read chapter 2 of the report", "Read chapter 3 of the report"],
    ["Install the build", "Delete the build"],
    ["Decide", "Choose"],
  ])
    expect([a, same(a, b)]).toEqual([a, false]);
});

describe("out of a text, without a model", () => {
  test("the question with which an answer ends", () => {
    expect(closing("All tests pass.\n\n**Shall I merge `updates` into main and start the installer?**")).toBe(
      "Shall I merge updates into main and start the installer?",
    );
    expect(
      closing("Two ways are open, v1.2 e.g. with a cache.\n\n- Which one do you want, the fast one or the safe one? Both are tested."),
    ).toBe("Which one do you want, the fast one or the safe one?");
    expect(closing("The 12 GB of old cache can go. Delete it?")).toBe("The 12 GB of old cache can go. Delete it?");
    expect(closing("הכול מוכן.\n\nלהתקין את הגרסה החדשה עכשיו או לחכות לסוף היום?")).toContain("להתקין");
  });
  test("no question, or one that was answered on the way", () => {
    for (const s of [
      "Done.",
      "",
      "Why did it fail? The clamp was missing.\n\nIt is fixed and committed.",
      "```\nis this code?\n```",
      `Really? ${"It goes on with another subject for quite a while. ".repeat(6)}`,
      "See https://example.com/?q=1 for more.",
    ])
      expect([s, closing(s)]).toEqual([s, undefined]);
  });
  test("the end of an answer, for a question that is answered where it stands", () => {
    // Short answers come as a whole, as they were written.
    const short = "All tests pass.\n\n**Shall I merge `updates` into main and start the installer?**";
    expect(ending(short)).toEqual({ q: "Shall I merge updates into main and start the installer?", end: short, one: true });
    expect(ending("Done.")).toBeUndefined();
    // Code and a table after the question belong to it, and a blank line in the code does not part it.
    const code =
      "The totals agree.\n\n```sh\nmake report\n\necho done?\n```\n\nShall I send the report now?\n\n| a | b |\n|---|---|\n| 1 | 2 |";
    expect(ending(code)).toMatchObject({ q: "Shall I send the report now?", end: code, one: true });
    // Of a long answer the end: whole paragraphs as far as they fit, and it says that more stands before.
    const para = (n: number) => `Paragraph ${n} about the rainfall totals of the stations. `.repeat(8).trim(),
      long = ending(`${[1, 2, 3, 4, 5, 6].map(para).join("\n\n")}\n\nShall I go on with station 7?`)!;
    expect(long.cut).toBe(true);
    expect(long.end!.length).toBeLessThanOrEqual(1500);
    expect(long.end!.startsWith("Paragraph")).toBe(true);
    expect(long.end!.endsWith("Shall I go on with station 7?")).toBe(true);
    expect(long.end).not.toContain("Paragraph 1 ");
    expect(long.one).toBe(true);
    // A paragraph that is too long to come along gives its end, from a sentence on, so that the question does not stand alone.
    const tail = ending(`${"The totals of station 4 were measured again. ".repeat(60).trim()}\n\nIs that all right?`)!;
    expect(tail.end!.startsWith("… The totals of station 4")).toBe(true);
    expect(tail.end!.length).toBeLessThanOrEqual(1500);
    expect(tail).toMatchObject({ cut: true, one: true });
    // What cannot be seen is not answered with one word, and a closing paragraph that is too long is read in its session.
    const diff = `\`\`\`diff\n${"+ a line of the change\n".repeat(200)}\`\`\``;
    expect(ending(`${diff}\n\nShall I apply this?`)).toEqual({ q: "Shall I apply this?", end: "Shall I apply this?", cut: true });
    expect(ending(`${"word ".repeat(1000)}Shall I go on?`)!.end).toBeUndefined();
  });
  test("one word answers only a single question that asks whether", () => {
    for (const q of [
      "Shall I merge the branch into main now?",
      "If the tests pass, shall I merge?",
      "So, is that all right?",
      "Want me to push?",
      "OK to proceed?",
    ])
      expect([q, whether(q)]).toEqual([q, true]);
    for (const q of [
      "Do you want the red one or the blue one?",
      "Which harbour is it?",
      "Before I go on, which of the two should I take?",
      "What should I do next?",
      "Merge now?",
      "להתקין את הגרסה החדשה עכשיו?",
    ])
      expect([q, whether(q)]).toEqual([q, false]);
    // Two questions in sight: which one would "yes" answer?
    expect(ending("Should the old figures go?\n\nAnd shall I send the report now?")!.one).toBeUndefined();
    expect(ending("Two ways are open.\n\n- Which one do you want, the fast one or the safe one? Both are tested.")!.one).toBeUndefined();
  });
  test("the sentence of an older entry that speaks of the owner", () => {
    expect(fitting("Chapter 2 is at page 18. User to schedule the review for Wed 30 Dec. More later.")).toBe(
      "User to schedule the review for Wed 30 Dec.",
    );
    expect(fitting("Nothing else.")).toBe("Nothing else.");
    expect(fitting("")).toBe("");
  });
});
