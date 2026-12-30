// Baton with somebody who is not its owner: one Claude, one Codex, a home folder of their own. Nothing of the owner's setup is in the way.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, data, down, has, home, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

beforeAll(async () => {
  for (const d of readdirSync(home)) if (/^(\.claude-|workspace$)/.test(d)) rmSync(join(home, d), { recursive: true });
  rmSync(join(data, "prefs.json"), { force: true });
  await up();
}, 15000);
afterAll(down);

test("one Claude is called so, and accounts of somebody else are not there", async () => {
  const b = await call("boot"),
    l = b.accounts.map((a: any) => [a.id, a.label]);
  expect(l).toContainEqual(["claude-1", "Claude"]);
  expect(l.map((x: string[]) => x[0])).toEqual(expect.arrayContaining(["openai-plus", "gemini-antigravity", "opencode", "local"]));
  expect(l.map((x: string[]) => x[0]).filter((x: string) => /^claude/.test(x))).toEqual(["claude-1"]);
  expect(b.prefs.reserve).toEqual({}); // that part of Codex is kept back for the owner's chats
  expect(b.root).toBe(home);
  expect(b.systems.map((m: any) => m.group).filter((g: string) => g !== "This Mac" && g !== "Agents")).toEqual([]);
});
test("a model that only one of the owner's accounts includes is left to their own plan", async () => {
  const u = await call("start", {
    account: "claude-1",
    cwd: home,
    prompt: "hello",
    model: "claude-fable-5-2",
    confirm: [`trust:${home}`],
  });
  await has(u, "You said hello");
});
test("another profile of their own is kept, and what they change is written down", async () => {
  await call("account", { id: "claude-1", set: { label: "My Claude" } });
  const saved = JSON.parse(readFileSync(join(data, "accounts.json"), "utf8"));
  expect(saved.find((a: any) => a.id === "claude-1").label).toBe("My Claude");
  writeFileSync(
    join(data, "accounts.json"),
    JSON.stringify([
      ...saved,
      {
        id: "claude-lab",
        provider: "claude",
        label: "Lab",
        badge: "LB",
        color: "orange",
        family: "anthropic",
        group: "personal",
        enabled: true,
        bin: "claude",
        configDir: "~/.claude-lab",
        accountFile: "~/.claude-lab/.claude.json",
        quotaKey: "claude-lab",
        terminal: "claude",
      },
    ]),
  );
  await call("account", { id: "claude-1", set: { color: "blue" } }); // reads them again
  expect((await call("boot")).accounts.map((a: any) => a.label)).toEqual(expect.arrayContaining(["My Claude"]));
});
it("where no agent is installed, the sheet says so instead of offering nothing", async () => {
  const on = (await call("boot")).accounts.filter((a: any) => a.enabled).map((a: any) => a.id);
  for (const id of on) await call("account", { id, set: { enabled: false } });
  const r = await ui(`
    baton.command("new");
    V(await U(() => $(".sheet textarea")), "hello");
    R.text = (await U(() => $(".sheet .hint"))).textContent;
    R.cards = $$(".sheet .ag").length;
    R.start = B("Start", $(".sheet > footer")).disabled;`);
  expect(r).toMatchObject({ cards: 0, start: true, text: expect.stringContaining("No agent can be used here yet") });
  for (const id of on) await call("account", { id, set: { enabled: true } });
}, 25000);
