// What agents hear when they go on.
import { expect, test } from "bun:test";
import { lasting, saysDone, sleepResumeMsg } from "../core/sleep-words.ts";
const to = new Date(2026, 11, 28, 16, 29).getTime(),
  from = to - 134 * 60_000;

test("how long it was, what to look at first, and then on", () => {
  const m = sleepResumeMsg({
    from,
    to,
    how: "slept",
    jobs: ["python sweep.py", "tail -f run.log"],
    due: [{ at: from + 3600_000, text: "check cluster results" }],
  });
  expect(m).toStartWith("[Baton: back from sleep]\n\nThe Mac slept for 2 h 14 min (since ");
  expect(m).not.toContain("since at");
  expect(m).toContain("stood still while the Mac slept");
  expect(m).toContain("  - python sweep.py\n  - tail -f run.log");
  expect(m).toMatch(/15:15: check cluster results/);
  expect(m).toEndWith("Then go on where you left off.");
});
test("nothing is claimed that has not happened", () => {
  const m = sleepResumeMsg({ from, to: from + 120_000, how: "stayed" });
  expect(m).toContain("the Mac did not sleep");
  expect(m).not.toContain("SSH");
  expect(m).toEndWith("\n\nGo on where you left off.");
  const h = sleepResumeMsg({ from, to, how: "slept", halted: true, woke: ["sweep"] });
  expect(h).toContain("The user has not objected");
  expect(h).toContain("have ended meanwhile");
  const c = sleepResumeMsg({ from, to, how: "closed", asked: "Bash: rm -r out", jobs: ["x"], ended: true, kept: [{ at: to, text: "" }] });
  expect(c).toContain("Nothing was approved");
  expect(c).toContain("have ended with your process");
  expect(c).toContain("Do not set them again");
});
test("durations, and the line that says that nothing is left", () => {
  expect([20_000, 25 * 60_000, 60 * 60_000, 125 * 60_000, 72 * 3600_000].map(lasting)).toEqual([
    "1 min",
    "25 min",
    "1 h",
    "2 h 5 min",
    "3 days",
  ]);
  expect(saysDone("All built and committed.\n\nNothing left to do.")).toBe(true);
  expect(saysDone("Done.\n\n**Nothing left to do.**\n")).toBe(true);
  expect(saysDone("Nothing left to do. Next I would add the figures")).toBe(false);
  expect(saysDone("The papers are ready; the story comes next")).toBe(false);
});
