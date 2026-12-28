// What a safety check stops: the words on the card and in the transcript, and the place to which the conversation goes back. The records look like
// those that Claude Code 2.1.357 has written.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.BATON_DATA = mkdtempSync(join(tmpdir(), "baton-flag-"));
const { card, changed, ended, nameOf, stopped, without } = await import("../core/flagged.ts"),
  { ClaudeParser } = await import("../core/claude-parse.ts"),
  { beforeStop } = await import("../core/claude-index.ts"),
  { wants } = await import("../core/wording.ts");
afterAll(() => rmSync(process.env.BATON_DATA!, { recursive: true, force: true }));

const T = "2026-12-28T10:00:00Z",
  bio = { model: "claude-opus-5-6", to: "claude-opus-5", category: "bio" };

test("the card: what was stopped, by what, and what each answer does", () => {
  const m = card(bio);
  expect(m.title).toBe("Opus 5.6 did not take your message");
  expect(m.reason).toBe(
    "Its automatic safety check for biology stopped it. That also happens with harmless texts. Write it differently, and the conversation goes on with Opus 5.6.",
  );
  expect(m.choices.map((c) => [c.id, c.label, c.kind])).toEqual([
    ["rewrite", "Rewrite the message", "allow"],
    ["switch", "Go on with Opus 5", "allow"],
  ]);
  const s = card({ ...bio, step: ["Read the notes"] }, { ends: 1, again: true });
  expect(s.title).toBe("Opus 5.6 was stopped after this step: “Read the notes”");
  expect(s.reason).toContain(
    "Only this step is taken out of the conversation; files stay as they are. What runs in the background ends with it.",
  );
  expect(s.reason).toEndWith("or “Go back to here” at an earlier message.");
  expect(card({ ...bio, step: ["a", "b", "c", "d"] }).title).toEndWith("after these steps: “a”, “b”, “c” and 1 more");
  expect(card({ ...bio, alone: true }).title).toBe("Opus 5.6 was stopped when it went on by itself");
  // Nothing can be taken out of a private conversation, so nobody is told that it is.
  expect(card({ ...bio, step: ["a"] }, { stays: true, ends: 2 }).reason).not.toMatch(/taken out|background/);
  // No other model, and a kind of check that nobody has named yet.
  const n = card({ model: "claude-opus-5", category: "something_new" });
  expect(n.choices).toHaveLength(1);
  expect(n.reason).toStartWith("Its automatic safety check stopped it.");
  expect(wants({ ...m, id: "x", at: 0 })).toEqual({
    line: "was stopped by a safety check",
    body: "Opus 5.6 did not take your message.\nRewrite the message / Go on with Opus 5",
  });
  expect(without(["Read the notes"])).toStartWith("Go on, but without the last step (“Read the notes”)");
  expect(without()).toBe("");
});

test("names of models", () => {
  expect(
    ["claude-opus-5-6", "claude-opus-5", "claude-sonnet-4-5-20250929", "claude-opus-5-20270101", "opus", undefined].map(nameOf),
  ).toEqual(["Opus 5.6", "Opus 5", "Sonnet 4.5", "Opus 5", "Opus", "The model"]);
  expect(stopped({})).toBe("Stopped by an automatic safety check");
});

test("a changed model is never silent, in the stream and in the transcript", () => {
  const p = new ClaudeParser(),
    text = "Stopped by Opus 5.6's automatic safety check for biology. Opus 5 goes on from here",
    live = {
      ...{
        type: "system",
        subtype: "model_refusal_fallback",
        uuid: "a",
        scope: "session",
        content: "Opus 5.6's safeguards flagged this message.",
      },
      ...{ original_model: "claude-opus-5-6", fallback_model: "claude-opus-5", api_refusal_category: "bio" },
    },
    kept = {
      ...{
        type: "system",
        subtype: "model_refusal_fallback",
        uuid: "b",
        timestamp: T,
        content: "Opus 5.6's safeguards flagged this message.",
      },
      ...{ originalModel: "claude-opus-5-6", fallbackModel: "claude-opus-5", apiRefusalCategory: "bio" },
    };
  expect(p.push(live)[0]).toMatchObject({ k: "note", level: "warn", text, body: live.content });
  expect(p.push(kept)[0]).toMatchObject({ k: "note", id: "b", level: "warn", text });
  expect((changed({ ...live, scope: "local" }, "c", 0) as any).text).toEndWith(". Opus 5 did this one step");
});

test("the end of a turn that was stopped, and what Claude Code says to the model itself", () => {
  const p = new ClaudeParser(),
    said = "API Error: Opus 5.6's safeguards flagged this message (https://www.anthropic.com/legal/aup).\n\nDetails: `[bio]`",
    m = { id: "x", model: "<synthetic>", role: "assistant", stop_reason: "refusal", content: [{ type: "text", text: said }] };
  expect(p.push({ type: "assistant", uuid: "e", timestamp: T, isApiErrorMessage: true, message: m })).toEqual([
    { k: "note", id: "e", ts: Date.parse(T), level: "warn", text: "Stopped by Opus 5.6's automatic safety check for biology", body: said },
  ]);
  expect(ended({ stop_reason: "end_turn" }, said)).toBeNull();
  const inner = {
    type: "user",
    uuid: "s",
    message: { role: "user", content: [{ type: "text", text: "Your response above was stopped" }] },
  };
  expect(p.push({ ...inner, isSynthetic: true })).toEqual([]);
  expect(p.push({ ...inner, isSynthetic: true, origin: { kind: "task-notification" } })[0]).toMatchObject({ k: "note" });
  expect(p.push(inner)[0]).toMatchObject({ k: "user" });
});

// ---------------------------------------------------------------- to where
type Rec = [id: string, more: any, parent?: string | null];
/** A transcript in which every record follows the one before it, unless it names another one. */
const file = (l: Rec[]) => {
  const p = join(process.env.BATON_DATA!, `${crypto.randomUUID()}.jsonl`);
  writeFileSync(
    p,
    l
      .map(([uuid, more, parent], i) =>
        JSON.stringify({
          uuid,
          parentUuid: parent !== undefined ? parent : (l[i - 1]?.[0] ?? null),
          timestamp: T,
          isSidechain: false,
          ...more,
        }),
      )
      .join("\n") + "\n",
  );
  return p;
};
const you = (text: string, more: any = {}) => ({ type: "user", message: { role: "user", content: [{ type: "text", text }] }, ...more }),
  says = (id: string, stop = "end_turn") => ({
    type: "assistant",
    message: { id, model: "claude-opus-5-6", stop_reason: stop, content: [{ type: "text", text: "…" }] },
  }),
  does = (id: string, tool: string) => ({
    type: "assistant",
    message: { id, model: "claude-opus-5-6", stop_reason: "tool_use", content: [{ type: "tool_use", id: tool, name: "Read", input: {} }] },
  }),
  came = (tool: string) => ({
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: "…" }] },
  }),
  steer = (text: string, source: string) => ({
    type: "attachment",
    attachment: { type: "queued_command", prompt: text, source_uuid: source },
  }),
  other = (type: string) => ({ type: "attachment", attachment: { type } }),
  no = { type: "assistant", isApiErrorMessage: true, message: { id: "no", model: "<synthetic>", stop_reason: "refusal", content: [] } },
  begin: Rec[] = [
    ["u1", you("hello")],
    ["a1", says("m1")],
    ["x1", other("prompt_snapshot")],
  ];

test("a message: right before it", async () => {
  expect(await beforeStop(file([...begin, ["u2", you("stopped")], ["e", no]]))).toEqual({ at: "x1", words: ["u2"] });
  // Half an answer had come already.
  expect(await beforeStop(file([...begin, ["u2", you("stopped")], ["h", says("m2", "refusal")], ["e", no]]))).toEqual({
    at: "x1",
    words: ["u2"],
  });
  // The step before it had been stopped by hand: that one is complete, and stays.
  const hand: Rec[] = [...begin, ["u2", you("look")], ["a2", does("m2", "t1")], ["r1", came("t1")], ["u3", you("stopped")], ["e", no]];
  expect(await beforeStop(file(hand))).toEqual({ at: "r1", words: ["u3"] });
  // Nothing came before it.
  expect(
    await beforeStop(
      file([
        ["u1", you("stopped")],
        ["e", no],
      ]),
    ),
  ).toBeNull();
});

test("a step: before the calls whose results were on their way", async () => {
  const work: Rec[] = [...begin, ["u2", you("look")], ["a2", does("m2", "t1")], ["r1", came("t1")]];
  expect(await beforeStop(file([...work, ["a3", does("m3", "t2")], ["r2", came("t2")], ["e", no]]))).toEqual({ at: "r1", words: [] });
  // Two calls of one answer are one step.
  const two: Rec[] = [
    ...work,
    ["a3", does("m3", "t2")],
    ["a4", does("m3", "t3")],
    ["r2", came("t2"), "a3"],
    ["r3", came("t3"), "a4"],
    ["e", no],
  ];
  expect(await beforeStop(file(two))).toEqual({ at: "r1", words: [] });
  // The owner has written into it: these words go with it, and are given back.
  const said: Rec[] = [...work, ["a3", does("m3", "t2")], ["r2", came("t2")], ["q", steer("and this", "w1")], ["e", no]];
  expect(await beforeStop(file(said))).toEqual({ at: "r1", words: ["w1"] });
});

test("a turn that began by itself: after the last answer", async () => {
  const note = you("", {
    origin: { kind: "task-notification" },
    message: { role: "user", content: "<task-notification>done</task-notification>" },
  });
  expect(await beforeStop(file([...begin, ["n", note], ["e", no]]))).toEqual({ at: "a1", words: [] });
});

test("two messages without an answer go together, but not one that Claude Code has left out itself", async () => {
  const l: Rec[] = [...begin, ["u2", you("first")], ["e", no], ["u3", you("second")], ["e2", no]];
  expect(await beforeStop(file(l))).toEqual({ at: "x1", words: ["u2", "u3"] });
  const out = { type: "attachment", attachment: { type: "blocked_prompts_withdrawn", prompts: ["u2"], rest: [] } };
  expect(await beforeStop(file([...l.slice(0, 6), ["w", out], ["e2", no]]))).toEqual({ at: "e", words: ["u3"] });
});

test("never to before a summary: that would bring the whole old conversation back", async () => {
  const cut: Rec[] = [
    ...begin,
    ["c", { type: "system", subtype: "compact_boundary", logicalParentUuid: "x1" }, null],
    ["s", you("What was done so far", { isCompactSummary: true })],
  ];
  expect(await beforeStop(file([...cut, ["u2", you("stopped")], ["e", no]]))).toEqual({ at: "s", words: ["u2"] });
  expect(await beforeStop(file([...cut, ["e", no]]))).toBeNull();
});

test("what was taken out of the conversation before counts no more", async () => {
  const l: Rec[] = [...begin, ["u2", you("old way")], ["a2", says("m2")], ["u3", you("new way, stopped"), "x1"], ["e", no]];
  expect(await beforeStop(file(l))).toEqual({ at: "x1", words: ["u3"] });
});
