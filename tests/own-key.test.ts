// An agent signs in with the API key of the owner's shell only after they have said so, and what that key is never leaves the core.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { codexOn } from "./fake-codex.ts";
import { S, call, data, down, events, extra, home, idle, last, restart, start, up } from "./harness.ts";
const KEY = "sk-test-owner-key-4711";
Object.assign(extra, { ANTHROPIC_API_KEY: KEY, OPENAI_API_KEY: "sk-test-openai-4711", BATON_RELAY_TICK: "100" });
beforeAll(async () => {
  codexOn(home, data);
  await up();
}, 20_000);
afterAll(down);
const env = async () => {
  const u = await start("claude-1", "Hello");
  await idle(u.uid ?? u);
  return last(".claude").env as string[];
};
const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));

test("without a yes no key reaches an agent, and the settings say that there is one", async () => {
  expect(await env()).not.toContain("ANTHROPIC_API_KEY");
  const k = await call("keys");
  expect(k["claude-1"]).toContain("ANTHROPIC_API_KEY");
  expect(k["openai-plus"] || []).not.toContain("ANTHROPIC_API_KEY");
});
test("with it the agent gets the key, also after Baton has started again", async () => {
  await call("account", { id: "claude-1", set: { ownKey: true } });
  expect(await env()).toContain("ANTHROPIC_API_KEY");
  await restart();
  expect((await call("boot")).accounts.find((a: any) => a.id === "claude-1").ownKey).toBe(true);
  expect(await env()).toContain("ANTHROPIC_API_KEY");
}, 30_000);
test("what costs money does not begin by itself", async () => {
  const spec = { account: "claude-1", cwd: home, prompt: "Later" };
  await expect(
    call("trigger", { when: { type: "time", at: Date.now() + 3600_000 }, do: { type: "start", spec }, label: "x" }),
  ).rejects.toThrow("your API key");
});
test("neither does a message that was planned before the switch, and a new one is not taken", async () => {
  await call("account", { id: "claude-1", set: { ownKey: false } });
  const r = await start("claude-1", "Hello"),
    uid = r.uid ?? r;
  await idle(uid);
  const t = await call("trigger", {
    when: { type: "time", at: Date.now() + 1500 },
    do: { type: "send", uid, text: "Planned" },
    label: "x",
  });
  await call("account", { id: "claude-1", set: { ownKey: true } });
  await expect(
    call("trigger", { when: { type: "time", at: Date.now() + 3600_000 }, do: { type: "send", uid, text: "Later" }, label: "y" }),
  ).rejects.toThrow("your API key");
  const of = async () => (await call("boot")).triggers.find((x: any) => x.id === t.id);
  for (let i = 0; i < 300 && (await of())?.state === "armed"; i++) await Bun.sleep(100);
  expect((await of())?.state).toBe("failed");
  expect((await call("open", { uid })).items.some((i: any) => i.text === "Planned")).toBe(false);
}, 60_000);
test("the switch counts at once, also for an agent whose program serves all its sessions", async () => {
  const keys = () => JSON.parse(readFileSync(join(home, "codex-env.json"), "utf8")),
    go = async () => {
      const r = await start("openai-plus", "Hello");
      await idle(r.uid ?? r);
      return keys();
    };
  await call("prefs", { reserve: {} });
  expect(await go()).toEqual([]);
  await call("prefs", { reserve: { "openai-plus": { week: 20, five: 20 } } }); // with the key nothing of it is used, so nobody asks
  await call("account", { id: "openai-plus", set: { ownKey: true } });
  expect(await go()).toEqual(["OPENAI_API_KEY"]);
  await call("account", { id: "openai-plus", set: { ownKey: false } });
  await call("prefs", { reserve: {} });
  expect(await go()).toEqual([]);
  // Not under one that works.
  const r = await start("openai-plus", "long");
  const uid = r.uid ?? r;
  for (let i = 0; i < 100 && S.get(uid)?.status !== "working"; i++) await Bun.sleep(30);
  await expect(call("account", { id: "openai-plus", set: { ownKey: true } })).rejects.toThrow("is working");
  await call("interrupt", { uid });
  await idle(uid);
}, 60_000);
test("a Claude that nobody has opened yet can be signed in to, and works with a key alone", async () => {
  const f = join(home, ".claude.json");
  mkdirSync(join(home, "away"), { recursive: true });
  await call("account", { id: "claude-1", set: { ownKey: false } });
  renameSync(f, join(home, "away/claude.json"));
  const state = async () => (await call("first")).find((a: any) => a.id === "claude-1").state;
  expect(await state()).toBe("out");
  await expect(call("start", { account: "claude-1", cwd: home, prompt: "Hello" })).rejects.toThrow();
  const id = await call("term", { signIn: "claude-1", cols: 80, rows: 24 });
  expect(typeof id).toBe("string");
  await call("termEnd", { id });
  await call("account", { id: "claude-1", set: { ownKey: true } });
  expect(await state()).toBe("ready");
  await call("account", { id: "claude-1", set: { ownKey: false } });
  renameSync(join(home, "away/claude.json"), f);
}, 30_000);
test("an agent for which the shell has no key cannot be switched", async () => {
  await expect(call("account", { id: "gemini-antigravity", set: { ownKey: true } })).rejects.toThrow("no API key");
});
test("the key stands in no file of Baton and in nothing that the window is told", async () => {
  await call("account", { id: "claude-1", set: { ownKey: false } });
  expect(await env()).not.toContain("ANTHROPIC_API_KEY");
  for (const f of files(data)) expect(readFileSync(f).includes(KEY)).toBe(false);
  expect(JSON.stringify(events)).not.toContain(KEY);
});
