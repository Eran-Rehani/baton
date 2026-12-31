// The first minutes with Baton, and what somebody sends when something is wrong. The real page, scripted agents.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { call, data, down, extra, home, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";
extra.BATON_FIRST = "1";
extra.ANTHROPIC_API_KEY = "sk-test-4711";
beforeAll(up, 20_000);
afterAll(down);

test("says of each agent whether it is there and signed in, and how its maker installs it", async () => {
  const l = await call("first", { deep: true }),
    of = (id: string) => l.find((a: any) => a.id === id);
  expect(of("claude-1")).toMatchObject({ state: "ready", keys: ["ANTHROPIC_API_KEY"] });
  expect(of("claude-1").how).toBe("curl -fsSL https://claude.ai/install.sh | bash");
  expect(l.every((a: any) => /^curl -fsSL https:\/\//.test(a.how) && /^https:/.test(a.page))).toBe(true);
  expect(l.some((a: any) => a.id === "local")).toBe(false);
  // The program is there, but nobody has opened it yet.
  renameSync(join(home, ".claude.json"), join(home, "away.json"));
  expect((await call("first")).find((a: any) => a.id === "claude-1").state).toBe("out");
  renameSync(join(home, "away.json"), join(home, ".claude.json"));
  expect((await call("first")).find((a: any) => a.id === "claude-1").state).toBe("ready");
}, 30_000);

it("comes by itself once, and leads to a first session", async () => {
  const r = await ui(
    `await U(() => $(".fst-a.ready"));
    R.t = txt(".sheet");
    await U(() => !B("Start a first session").disabled);
    B("Start a first session").click();
    await U(() => /Look around in this folder/.test($$("textarea").map((e) => e.value).join()));
    R.ok = true;`,
  );
  expect(r.t).toContain("Welcome to Baton");
  expect(r.t).toContain("share them with nobody");
  expect(r.ok).toBe(true);
  const again = await ui(`await U(() => $(".now")); await W(500); R.n = $$(".fst").length;`);
  expect(again.n).toBe(0);
}, 40_000);

it("can be opened again", async () => {
  const r = await ui(
    `await U(() => $(".now")); baton.command("first"); await U(() => $(".fst-a")); await W(900); R.n = $$(".fst-a").length;`,
    "first",
  );
  expect(r.n).toBeGreaterThan(2);
}, 20_000);

test("what is sent about a problem holds nothing of the person", async () => {
  mkdirSync(join(data, "logs"), { recursive: true });
  const at = new Date().toISOString();
  appendFileSync(
    join(data, "logs/core.log"),
    `${at} claude no such file ${home}/secret-project/letter-to-anna.txt\n${at} anna@example.org wrote\n`,
  );
  const t = await call("diagnostics");
  expect(t).toMatch(/^Baton \d+\.\d+\.\d+/);
  expect(t).toMatch(/- claude: 2\.9\.9, does not say whether signed in/);
  expect(t).toMatch(/\d\d-\d\d \d\d:\d\d claude; \d\d-\d\d \d\d:\d\d other/);
  for (const x of [home, home.split("/").at(-1)!, "anna", "secret", "sk-test", "@"]) expect(t).not.toContain(x);
}, 20_000);

it("shows it before it goes anywhere", async () => {
  const r = await ui(
    `await U(() => $(".now")); baton.command("report"); await U(() => $(".rep")); R.t = txt(".rep"); R.s = txt(".sheet");`,
    "report",
  );
  expect(r.t).toContain("Agents:");
  expect(r.s).toContain("write nothing private into");
}, 20_000);
