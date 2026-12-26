// Models that only one of the owner's subscriptions includes. The agents' own lists offer them everywhere, and with the wrong account a
// session ends at once as if a limit was reached. So Baton refuses them there, on every way that leads to one, and says who has them.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { missing, onlyWith, setListed } from "../core/policy.ts";
import { ask, begin, session } from "./connection-kit.ts";
import { S, call, down, has, home, say, start, th, until } from "./harness.ts";
import { claudeSession } from "./home.ts";

const OLD = "33333333-3333-4333-8333-333333333333",
  WHY = "Fable 5.2 is included only in the subscription of Claude Work (claude-work)",
  no = (p: Promise<any>) =>
    p.then(
      () => "allowed",
      (e) => e.message as string,
    ),
  begun = (account: string, x: any = {}) => no(call("start", { account, cwd: th, prompt: "hello", ...x }));
beforeAll(async () => {
  // A conversation from the time before the rule.
  claudeSession(home, ".claude", th, {
    id: OLD,
    title: "Older one",
    ago: 90,
    model: "claude-fable-5-2",
    turns: [{ ask: "hello", say: "Hi" }],
  });
  await begin();
  for (const account of ["claude-1", "claude-2", "claude-work"]) await call("caps", { account, force: true });
}, 15_000);
afterAll(down);

test("every way to write the name, and nothing else", () => {
  const a = { id: "claude-1" };
  for (const m of ["fable", "fable[1m]", "claude-fable-5-2", "claude-fable-5-2[1m]", "Fable 5.2", "claude-agent/fable"]) {
    expect(missing(a, m)).toContain("Fable 5.2 is included only in");
    expect(missing({ id: "claude-work" }, m)).toBeUndefined();
  }
  for (const m of [
    undefined,
    "",
    "default",
    "opus",
    "claude-fable-5-1",
    "claude-fable-5",
    "claude-fable-5-20",
    "claude-agent/claude-fable-5",
  ])
    expect(missing(a, m)).toBeUndefined();
  // Claude Code calls the newest one "Fable 5.2", or just "Fable" with the version in the description.
  for (const said of ["Fable 5.2 For your toughest challenges", "Fable Fable 5.2 · For your toughest challenges", "Fable "]) {
    setListed((_a, m) => (m === "fable" ? said : undefined));
    expect(missing(a, "fable")).toBeDefined();
    expect(missing(a, "fable", said)).toBeDefined();
  }
  // It may be another one some day. The list of the account says so, and that counts.
  for (const said of ["Fable 5.3 For your toughest challenges", "Fable Fable 6 · For your toughest challenges"]) {
    setListed((_a, m) => (m === "fable" ? said : undefined));
    expect(missing(a, "fable")).toBeUndefined();
    expect(missing(a, "claude-fable-5-2")).toBeDefined();
  }
  setListed(() => undefined);
  expect(onlyWith().join()).toContain("(claude-work)");
});

test("the lists offer it where it is included, and it starts there only", async () => {
  const caps = (await call("boot")).caps,
    ids = (a: string) => caps[a].models.map((m: any) => m.id);
  for (const a of ["claude-1", "claude-2"]) expect(ids(a)).toEqual(["default", "opus", "haiku", "claude-fable-5-1"]);
  expect(ids("claude-work")).toContain("fable");
  for (const model of ["fable", "claude-fable-5-2"]) expect(await begun("claude-1", { model })).toContain(WHY);
  // Chosen as the default in Baton, or in the settings of the profile, which is what "My default" means.
  await call("prefs", { defaults: { "claude-2": { model: "fable" } } });
  expect(await begun("claude-2")).toContain(WHY);
  await call("prefs", { defaults: {} });
  const settings = join(home, ".claude/settings.json");
  writeFileSync(settings, JSON.stringify({ model: "fable" }));
  expect([await begun("claude-1"), await begun("claude-1", { model: "default" })]).toEqual([
    expect.stringContaining(WHY),
    expect.stringContaining(WHY),
  ]);
  expect(await begun("claude-1", { model: "opus" })).toBe("allowed");
  rmSync(settings);
  const u = await start("claude-work", "hello", { model: "fable" });
  await has(u, "You said hello");
});

test("a session does not get there later either, and one from before goes on with another model", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  expect(await no(call("configure", { uid: u, set: { model: "fable" } }))).toContain(WHY);
  await say(u, "still here");
  const old = `claude-1:${OLD}`;
  await until(() => S.get(old)?.model === "claude-fable-5-2");
  expect(await no(call("send", { uid: old, text: "go on" }))).toContain(WHY);
  await call("configure", { uid: old, set: { model: "opus" } });
  await say(old, "go on");
});

test("what really runs counts: a model that the settings of a project have chosen stops the turn, and says why", async () => {
  const d = join(th, "with-settings");
  mkdirSync(join(d, ".claude"), { recursive: true });
  writeFileSync(join(d, ".claude/settings.json"), JSON.stringify({ model: "claude-fable-5-2" }));
  const u = (await call("start", { account: "claude-1", cwd: d, prompt: "long", confirm: [`trust:${d}`] })) as string;
  await until(() => S.get(u)?.status === "idle" && S.get(u).turns !== undefined, 9000);
  const notes = (await call("open", { uid: u })).items.filter((i: any) => i.k === "note").map((i: any) => i.text);
  expect(notes).toContainEqual(expect.stringContaining(WHY));
}, 15_000);

test("agents know it beforehand, and are told when they try all the same", async () => {
  const lead = await session("claude-1"),
    list = await ask(lead, "agents"),
    part = (id: string) => list.split(/^- /m).find((x) => x.startsWith(id))!;
  expect(list).toContain(`${WHY}. Never choose it with another account`);
  expect(part("claude-2")).not.toContain("Fable 5.2 [");
  expect(part("claude-work")).toContain("fable = Fable 5.2 [effort: low, high]");
  const go = (agent: string, model: string) => ask(lead, "start_agent", { agent, model, task: "look at it", name: "Part" });
  for (const m of ["fable", "Fable 5.2", "claude-fable-5-2"]) expect(await go("claude-2", m)).toContain(WHY);
  expect(await go("claude-work", "fable")).toContain('Started a1 "Part" (Claude Work, fable');
  // The helpers of Claude Code itself run on the subscription of their session.
  const mine = await start("claude-2", "hello"),
    theirs = await start("claude-work", "hello");
  await say(mine, "another helper fable", `${WHY}. Choose another model here, or that account.`);
  await say(mine, "another helper haiku", "Started");
  await say(theirs, "another helper fable", "Started");
});
