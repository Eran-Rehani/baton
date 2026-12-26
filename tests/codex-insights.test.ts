// Codex on the Insights page and in the details of a session, from its files to the window.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { codexOn } from "./fake-codex.ts";
import { S, call, data, down, home, th, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const id = "01a30000-0000-7000-8000-000000000001",
  uid = "openai-plus:" + id,
  dir = join(home, ".claude/projects"),
  folder = join(
    dir,
    readdirSync(dir).find((d) => d.endsWith("-research"))!,
  ),
  priced = join(folder, readdirSync(folder)[0]),
  away = join(home, ".claude/set-aside", relative(dir, priced)),
  secs = Math.floor(Date.now() / 1000),
  use = (i: number, c: number, o: number) => ({
    input_tokens: i,
    cached_input_tokens: c,
    cache_write_input_tokens: 0,
    output_tokens: o,
    reasoning_output_tokens: 0,
    total_tokens: i + o,
  }),
  line = (type: string, payload: any) => JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + "\n";
beforeAll(async () => {
  codexOn(home, data);
  // The conversations with Claude are set aside, because their models have a known price: at first nothing has one.
  for (const p of [".claude", ".claude-secondary", ".claude-work"]) {
    renameSync(join(home, p, "projects"), join(home, p, "set-aside"));
    mkdirSync(join(home, p, "projects"));
  }
  const day = join(home, ".codex/sessions/2026/12/24"),
    path = join(day, `rollout-2026-12-24T10-00-00-${id}.jsonl`),
    u = use(2_000_000, 1_500_000, 40_000);
  mkdirSync(day, { recursive: true });
  writeFileSync(
    path,
    line("session_meta", { id, session_id: id, source: "cli" }) +
      line("turn_context", { model: "gpt-7-codex" }) +
      line("token_usage_record", { response_id: "r1", model: "gpt-7-codex", usage: u }) +
      line("event_msg", { type: "token_count", info: { total_token_usage: u, last_token_usage: u } }),
  );
  const t = { id, cwd: th, name: "Port the solver", preview: "", createdAt: secs - 900, updatedAt: secs - 300, source: "cli", path };
  writeFileSync(join(home, "codex-threads.json"), JSON.stringify([{ ...t, model: "gpt-7-codex" }]));
  await up();
}, 20000);
afterAll(down);

test("counted at the start, in the list and in the details", async () => {
  await until(() => S.get(uid)?.tokOut === 40_000, 9000);
  expect(S.get(uid)).toMatchObject({ title: "Port the solver", tokIn: 500_000, tokCacheR: 1_500_000, cost: null });
  const i = await call("insights", { days: 7 });
  expect(i.sessions.find((x: any) => x.key === uid)).toMatchObject({ tokens: 2_040_000, noPrice: 2_040_000, title: "Port the solver" });
  expect(i.total.cost).toBe(0);
}, 15000);
it("without any price the page shows tokens first; with one it says what is missing in it", async () => {
  const page = `
    baton.command("insights");
    await U(() => $(".kpis"));
    R.on = $(".seg .on").textContent;
    R.price = txt(".kpis > div");
    R.legend = $$(".bars .leg span").map((x) => x.textContent);
    R.last = $$(".pg > p.quiet").map((x) => x.textContent).at(-1);`;
  const bare = await ui(`${page}
    B("Price").click();
    await U(() => !$(".bars"));
    R.none = $$(".tb .n").every((x) => x.textContent === "no price");`);
  expect(bare).toMatchObject({ on: "Tokens", price: "–no price known", none: true });
  expect(bare.legend).toContain("Codex");
  expect(bare.last).toContain("2.0M tokens of Codex");
  mkdirSync(folder, { recursive: true });
  renameSync(away, priced);
  await until(() => [...S.values()].some((s) => s.cost > 0), 9000);
  const some = await ui(`${page}
    B("Tokens").click();
    await U(() => $$(".bars .leg span").some((x) => x.textContent === "Codex"));
    R.top = $$(".tb").at(-1).querySelector("tr").textContent;`);
  expect(some.on).toBe("Price");
  expect(some.price).toMatch(/^(<\$0\.01|\$\d.*)at API prices\*$/);
  expect(some.legend).toEqual(["Claude 1"]);
  expect(some.last).toContain("2.0M tokens of Codex");
  expect(some.top).toContain("Port the solver");
}, 40000);
