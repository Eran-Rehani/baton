// "save_idea": an agent keeps something for later that the owner mentions. Who may do it, how often, and that it says where it came from.
// "idea_done": the agent of a project of several ideas ticks them off, these and no others.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { ask, begin, session } from "./connection-kit.ts";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, home, idle, items, portOf, th, until } from "./harness.ts";

const titled = async (t: string): Promise<any> => {
  for (const at = Date.now(); Date.now() - at < 8000; await Bun.sleep(25)) {
    const i = (await call("ideas")).list.find((x: any) => x.title === t);
    if (i) return i;
  }
  throw new Error("no entry: " + t);
};
beforeAll(async () => {
  sorterOn(home, data);
  await begin({ BATON_IDEAS_WAIT: "120" });
  for (const a of ["claude-1", "claude-2"]) await call("caps", { account: a, force: true });
}, 15000);
afterAll(down);

test("an agent keeps what the owner wants for later; the entry says who brought it, and the conversation shows it", async () => {
  const u = await session("claude-2");
  expect(await ask(u, "save_idea", { text: "todo renew the passport #Papers" })).toBe("Kept. The user finds it under Ideas.");
  const i = await titled("renew the passport");
  expect(i).toMatchObject({ kind: "todo", category: "Papers" });
  expect(i.words).toEqual([
    { pour: i.words[0].pour, at: expect.any(Number), text: "todo renew the passport #Papers", from: `Claude 2, ${S.get(u)!.title}` },
  ]);
  expect((await items(u)).find((x) => x.k === "tool")?.title).toBe("Kept for later: todo renew the passport #Papers");
  expect(await ask(u, "save_idea", { text: "  " })).toContain('Say in "text"');
});
test("ten within an hour, and no more", async () => {
  const u = await session("claude-1");
  for (let n = 0; n < 10; n++) expect(await ask(u, "save_idea", { text: `Thought ${n}` })).toContain("Kept");
  expect(await ask(u, "save_idea", { text: "Thought 10" })).toContain("Ten ideas within an hour");
  await titled("Thought 9");
  expect(sorterLog(home).some((x) => x.text?.includes("Thought 10"))).toBe(false);
}, 20000);
test("not from the company's account, and not from an agent that works for another one", async () => {
  const u = await session("claude-work");
  expect(await ask(u, "save_idea", { text: "From the company" })).toContain("This session cannot save ideas");
  const lead = await session("claude-2");
  await ask(lead, "start_agent", { name: "Part", agent: "claude-1", task: "count" });
  const kid = await until(() => [...S.values()].find((s) => s.lead === lead && s.status === "idle" && s.turns));
  expect(await ask(kid.uid, "save_idea", { text: "From a helper" })).toContain("This session cannot save ideas");
  const all = await call("ideas");
  expect(JSON.stringify([all.list, all.pours])).not.toMatch(/From the company|From a helper/);
}, 20000);
test("a project of several ideas: its agent ticks off these and no others, and opens them again", async () => {
  await call("ideaPour", { text: "First thing #Tool\nSecond thing #Tool\nThird thing #Tool\nPrivate matter #Diary" });
  const ids = [(await titled("First thing")).id, (await titled("Second thing")).id, (await titled("Third thing")).id],
    stage = async (t: string) => (await titled(t)).stage,
    b = await call("ideaBrief", { ids }),
    u = await call("ideaPush", { ids, account: "claude-2", cwd: th, prompt: b.text, model: "opus" });
  await idle(u);
  expect(await ask(u, "idea_done", { number: 2 })).toBe("Ticked off: 2. Second thing. Not finished yet: 1, 3.");
  expect([await stage("First thing"), await stage("Second thing"), await stage("Third thing")]).toEqual(["started", "done", "started"]);
  expect((await items(u)).findLast((x) => x.k === "tool")?.title).toBe("Idea 2 is done");
  expect(await ask(u, "idea_done", { number: 2, done: false })).toBe("Open again: 2. Second thing. Not finished yet: 1, 2, 3.");
  expect(await stage("Second thing")).toBe("started");
  for (const number of [0, 4, 1.5, "2", null]) expect(await ask(u, "idea_done", { number })).toContain("from 1 to 3");
  // What the owner has put away, deleted or given to another session stays as it is.
  await call("ideaSet", { id: ids[0], set: { stage: "away" } });
  expect(await ask(u, "idea_done", { number: 1 })).toContain("put idea 1 away");
  expect(await stage("First thing")).toBe("away");
  await call("ideaDelete", { id: ids[2] });
  expect(await ask(u, "idea_done", { number: 3 })).toContain("no longer part of this session");
  const other = await call("ideaPush", { id: ids[1], account: "claude-2", cwd: th, prompt: "Only this one", model: "opus" });
  await idle(other);
  expect(await ask(u, "idea_done", { number: 2 })).toContain("no longer part of this session");
  expect(await stage("Second thing")).toBe("done"); // sent alone, an idea is done
  // So a project of one idea has nothing to tick off, and no other session has the tool.
  expect(await ask(other, "idea_done", { number: 1 })).toContain("no ideas to tick off");
  expect(await ask(await session("claude-1"), "idea_done", { number: 1 })).toContain("no ideas to tick off");
}, 40000);
test("it hears of its ideas from the start, and only the session that carries them out has the tool", async () => {
  await call("ideaPour", { text: "Green door #House\nBlue door #House" });
  const ids = [(await titled("Green door")).id, (await titled("Blue door")).id],
    key = () => readFileSync(join(home, ".claude-secondary/key.txt"), "utf8"),
    say = async (method: string) =>
      (
        await (
          await fetch(`http://127.0.0.1:${portOf()}/mcp`, {
            method: "POST",
            headers: { authorization: `Bearer ${key()}`, "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
          })
        ).json()
      ).result,
    tools = async () => (await say("tools/list")).tools.map((t: any) => t.name);
  await ask(await session("claude-2"), "agents");
  expect(await tools()).not.toContain("idea_done");
  expect((await say("initialize")).instructions).not.toContain("idea_done");
  const u = await call("ideaPush", { ids, account: "claude-2", cwd: th, prompt: "Both doors", model: "opus" });
  await idle(u);
  await ask(u, "agents");
  expect(await tools()).toContain("idea_done");
  const said = (await say("initialize")).instructions;
  expect(said).toContain("carries out 2 ideas of the user: 1. Green door; 2. Blue door.");
  expect(said).toContain("round of tests that covers it has passed");
}, 30000);
