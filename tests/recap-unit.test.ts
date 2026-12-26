// Pure unit tests for session recap slicing and trace formatting.
import { describe, expect, test } from "bun:test";
import { afterLastPrompt, formatTrace } from "../core/recap.ts";
import type { Item } from "../core/types.ts";

const t0 = 1_700_000_000_000;
const u = (id: string, text: string, dtMin = 0, images?: any[]): Item => ({
  k: "user",
  id,
  ts: t0 + dtMin * 60_000,
  text,
  ...(images ? { images } : {}),
});
const say = (id: string, text: string, dtMin = 1): Item => ({ k: "text", id, ts: t0 + dtMin * 60_000, text });
const think = (id: string, text: string, dtMin = 1): Item => ({ k: "think", id, ts: t0 + dtMin * 60_000, text });
const tool = (id: string, o: Partial<Extract<Item, { k: "tool" }>> & { dtMin?: number }): Item => ({
  k: "tool",
  id,
  ts: t0 + (o.dtMin ?? 1) * 60_000,
  name: o.name ?? "Bash",
  kind: o.kind ?? "shell",
  title: o.title ?? "run check",
  status: o.status ?? "ok",
  out: o.out,
  files: o.files,
  todos: o.todos,
  images: o.images,
});

describe("afterLastPrompt", () => {
  test("ignores /compact, reset continuation, and relayed team messages when a human prompt exists", () => {
    const items: Item[] = [
      u("u1", "Fix the bug", 0),
      say("a1", "I will check the parser first.", 1),
      u("u2", "Yes do it", 2),
      tool("t1", { title: "Read parser", dtMin: 3 }),
      u("u3", "/compact Keep word for word", 4),
      u("u4", "The usage limit has reset. Continue where you stopped.", 5),
      u("u5", "[Baton: a1 finished]\nSubagent checked tests.", 6),
      say("a2", "All tests pass now.", 7),
    ];
    const cut = afterLastPrompt(items)!;
    expect(cut.user.id).toBe("u2");
    expect(cut.prev).toBe("I will check the parser first.");
    expect(cut.after.map((x) => x.id)).toEqual(["t1", "u3", "u4", "u5", "a2"]);
  });

  test("falls back to a relayed prompt when no plain human prompt exists", () => {
    const items: Item[] = [u("u1", "[Baton: handoff]\nContinue fixing login", 0), say("a1", "Starting now", 1)];
    const cut = afterLastPrompt(items)!;
    expect(cut.user.id).toBe("u1");
    expect(cut.prev).toBe("");
    expect(cut.after).toHaveLength(1);
  });

  test("returns null when no prompt exists", () => {
    expect(afterLastPrompt([say("a1", "hello", 0)])).toBeNull();
  });
});

describe("formatTrace", () => {
  test("marks empty when nothing happened after the last prompt yet", () => {
    const r = formatTrace([u("u1", "Do work", 0)])!;
    expect(r.empty).toBe(true);
    expect(r.userId).toBe("u1");
  });

  test("includes thinking, running/failed tools, file diffs, todos, pending requests, jobs, and strips pictures", () => {
    const items: Item[] = [
      u("u1", "Diagnose the sign-in bug", 0, [{ mime: "image/png", path: "/Users/me/secret.png", data: "BASE64SECRET" }]),
      think("th1", "Closing the terminal kills the gateway ssh hop.", 1),
      tool("t1", {
        name: "Edit",
        kind: "edit",
        title: "/tmp/scratch.ts",
        files: [{ path: "/tmp/scratch.ts", diff: "", add: 10, del: 0 }],
        dtMin: 2,
      }),
      tool("t2", {
        name: "Edit",
        kind: "edit",
        title: "core/machines/index.ts",
        files: [{ path: "/Users/me/baton/core/machines/index.ts", diff: "", add: 5, del: 2 }],
        dtMin: 3,
      }),
      tool("t3", {
        name: "Bash",
        kind: "shell",
        title: "Run tests",
        status: "denied",
        out: "Blocked by safety check",
        images: [{ mime: "image/png", path: "/Users/me/shot.png", data: "IMGDATA" }],
        dtMin: 4,
      }),
      tool("t4", {
        name: "TodoWrite",
        kind: "todo",
        title: "Tasks",
        todos: [
          { text: "Fix hop", status: "completed" },
          { text: "Run full suite", status: "in_progress" },
        ],
        dtMin: 5,
      }),
      tool("t5", { name: "Bash", kind: "shell", title: "scripts/test.sh", status: "run", dtMin: 6 }),
      say("a1", "Running the test suite now.", 6.5),
    ];
    const r = formatTrace(items, {
      status: "working",
      statusText: "Running scripts/test.sh",
      jobs: [{ id: "j1", kind: "shell", text: "scripts/test.sh", at: t0 }],
      pending: [{ id: "p1", at: t0, type: "question", title: "Install now?", choices: [] }],
    })!;
    expect(r.empty).toBe(false);
    expect(r.text).toContain("SESSION STATE: STILL RUNNING (Running scripts/test.sh)");
    expect(r.text).toContain("TOOL CALLS: 5 (0 failed, 1 declined/blocked)");
    expect(r.text).toContain("FILES MODIFIED: /Users/me/baton/core/machines/index.ts (+5/-2)");
    expect(r.text).toContain("TEMP FILES WRITTEN: 1 in /tmp (scratch.ts)");
    expect(r.text).toContain("OPEN TO-DOS: Run full suite (in progress)");
    expect(r.text).toContain("RUNNING JOBS: shell: scripts/test.sh");
    expect(r.text).toContain("PENDING REQUESTS: question: Install now?");
    expect(r.text).toContain("[+1.0m THINK] Closing the terminal kills the gateway ssh hop.");
    expect(r.text).toContain("[+4.0m TOOL] Bash [DENIED]: Run tests | out: Blocked by safety check");
    expect(r.text).toContain("[+6.0m TOOL] Bash [RUNNING]: scripts/test.sh");
    // Pictures must never leak into the summary trace.
    expect(r.text).not.toContain("BASE64SECRET");
    expect(r.text).not.toContain("secret.png");
    expect(r.text).not.toContain("IMGDATA");
    expect(r.text).not.toContain("shot.png");
  });

  test("includes short shell output snippets when trace has no thinking blocks", () => {
    const items: Item[] = [
      u("u1", "Check git status", 0),
      tool("t1", { name: "Bash", kind: "shell", title: "git status", out: "On branch main\nnothing to commit", dtMin: 1 }),
    ];
    const r = formatTrace(items)!;
    expect(r.text).toContain("out: On branch main nothing to commit");
  });

  test("truncates very long activity keeping head and tail", () => {
    const items: Item[] = [u("u1", "Long marathon", 0)];
    for (let i = 0; i < 60; i++) items.push(say(`s${i}`, `Step ${i}: ${"x".repeat(400)}`, i + 1));
    const r = formatTrace(items, {}, 6000)!;
    expect(r.text).toContain("Step 0:");
    expect(r.text).toContain("Step 59:");
    expect(r.text).toContain("characters in the middle omitted");
    expect(r.text.length).toBeLessThan(7000);
  });
});
