// Codex keeps its commands in a sandbox of its own, and a stock Ubuntu does not let that start. Then nobody reviews with it, and a session says why its
// commands fail. On a Mac nothing is asked.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { codexLog, codexOn } from "./fake-codex.ts";
import { call, data, down, has, home, idle, items, start, up } from "./harness.ts";

const LINUX = process.platform === "linux",
  no = join(home, "codex-no-sandbox"),
  asked = () => codexLog(home).split("exec true readOnly").length - 1,
  notes = async (u: string) => (await items(u)).filter((i) => i.k === "note" && i.id === "sandbox");
beforeAll(async () => {
  codexOn(home, data);
  writeFileSync(no, "");
  await up();
  await call("prefs", { reserve: {} });
}, 15000);
afterAll(down);

test("a reviewer does not start without it, a session says what is wrong, and both are over once it is put right", async () => {
  const main = await start("claude-1", "hello");
  await has(main, "You said hello");
  await idle(main);
  const u = await start("openai-plus", "first");
  await has(u, "You said first");
  if (!LINUX) {
    const c = await call("crosscheck", { uid: main, account: "openai-plus" });
    expect([(await notes(u)).length, asked(), typeof c]).toEqual([0, 0, "string"]);
    return;
  }
  expect(await notes(u)).toMatchObject([
    { level: "warn", text: expect.stringContaining("sandbox cannot start"), body: expect.stringContaining("guide") },
  ]);
  await expect(call("crosscheck", { uid: main, account: "openai-plus" })).rejects.toThrow("nothing would keep it from writing");
  rmSync(no);
  const c = await call("crosscheck", { uid: main, account: "openai-plus" });
  await idle(c);
  expect(codexLog(home)).toContain(" read-only on-request user");
  const v = await start("openai-plus", "second");
  await has(v, "You said second");
  expect(await notes(v)).toEqual([]);
  expect(asked()).toBe(3); // it works now, and is not tried again
}, 30000);
