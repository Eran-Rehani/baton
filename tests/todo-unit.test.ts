// What waits for the owner, in words (core/asks.ts): deadlines that have to be proven, questions at the end of an answer, and wordings that mean
// the same.
import { describe, expect, test } from "bun:test";
import { closing, dueAt, dueWords, fitting, pressing, readAsks, same } from "../core/asks.ts";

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
  test("the sentence of an older entry that speaks of the owner", () => {
    expect(fitting("Chapter 2 is at page 18. User to schedule the review for Wed 30 Dec. More later.")).toBe(
      "User to schedule the review for Wed 30 Dec.",
    );
    expect(fitting("Nothing else.")).toBe("Nothing else.");
    expect(fitting("")).toBe("");
  });
});
