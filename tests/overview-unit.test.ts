// The picture of all sessions: what the model is given, and what is made of its answer.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.BATON_DATA ||= mkdtempSync(join(tmpdir(), "baton-unit-"));
const { read, request } = await import("../core/overview.ts");
import type { Note } from "../core/overview.ts";

const T = new Date(2026, 11, 30, 12).getTime(),
  entry = (done: string, open = "Nothing.") => ({ title: "t", status: "done" as const, done, open }),
  note = (uid: string, n: number, x: Partial<Note> = {}): Note => ({
    uid,
    title: `Title ${uid}`,
    project: "/p",
    updated: T - n * 60_000,
    entry: entry(`Did ${uid}.`),
    ...x,
  }),
  prev = { text: "The solver converges, but the figure is wrong.", uids: ["a", "b", "z"], at: T - 8e6 };

test("the newest comes first, and the earlier summary names the same sessions, also those without news", () => {
  const q = request(prev, [note("b", 5), note("c", 1)], T);
  expect([...q.ids]).toEqual([
    ["S1", "c"],
    ["S2", "b"],
    ["S3", "a"],
    ["S4", "z"],
  ]);
  expect(q.text).toContain("[S3, S2, S4]:\nThe solver converges, but the figure is wrong.");
  expect(q.text.indexOf("Did c.")).toBeLessThan(q.text.indexOf("Did b."));
  expect(q.text).not.toContain("FRESH");
});

test("what is read from the conversation is marked, with what the History knew and what waited so far", () => {
  const e = { ...entry("Old work.", "Old end."), asks: [{ do: "Send the draft" }] },
    { text } = request(undefined, [note("a", 1, { entry: e, trace: "SESSION STATE: IDLE" }), note("b", 2, { entry: undefined, trace: "NEW" })], T);
  expect(text).toMatch(/S1 \| .* \| FRESH\nEarlier: Old work\.\nLeft off then: Old end\.\nWAITING ON THE USER SO FAR:\n- Send the draft\n/);
  expect(text).toMatch(/S2 \| .* \| FRESH\nNEW/);
  expect(text).not.toContain("undefined");
});

test("when there is no room the oldest notes lose words, but none goes", () => {
  const l = Array.from({ length: 40 }, (_, i) => note(`s${i}`, i, { entry: entry("x ".repeat(400), "END") })),
    { text } = request(undefined, l, T, 10_000);
  for (let i = 0; i < 40; i++) expect(text).toContain(`Title s${i} |`);
  expect(text.match(/Left off: END/g)!.length).toBeLessThan(15);
});

const ids = new Map([
    ["S1", "c"],
    ["S2", "b"],
  ]),
  answer = (o: unknown) => read(JSON.stringify(o), prev, ids, T, "");

test("the paragraph comes with the sessions that it draws on", () => {
  expect(answer({ summary: " All well. ", sessions: ["S1", "S1", "S9"] })).toMatchObject({ text: "All well.", uids: ["c"] });
  expect(read('{"summary":""}', undefined, ids, T)).toMatchObject({ text: "", uids: [] });
});

test("an answer that would lose the picture, or has no session behind it, is refused", () => {
  for (const bad of [{ summary: "" }, { summary: 3 }, {}]) expect(() => answer(bad)).toThrow("summary");
  expect(() => answer({ summary: "Made up." })).toThrow("sessions");
  expect(() => read("Sure!", prev, ids, T)).toThrow("JSON");
});

test("what waits: only for known sessions, and a deadline only with words that stand there", () => {
  const ask = (due: string, said: string) => ({ do: "Send the draft to Dana", due, said }),
    of = (x: unknown) =>
      read(JSON.stringify({ summary: "A.", sessions: ["S1"], waiting: [{ session: "S1", asks: [x] }] }), prev, ids, T, "by 31 December").asks;
  expect(of(ask("2026-12-31", "31 December")).get("c")).toEqual([{ do: "Send the draft to Dana", due: "2026-12-31" }]);
  expect(of(ask("2026-12-31", "on Friday")).get("c")).toEqual([{ do: "Send the draft to Dana" }]);
  expect(answer({ summary: "A.", sessions: ["S1"], waiting: [{ session: "S7", asks: [{ do: "Do it now" }] }] }).asks.size).toBe(0);
});
