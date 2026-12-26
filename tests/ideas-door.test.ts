// "save_idea": an agent keeps something for later that the owner mentions. Who may do it, how often, and that it says where it came from.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { ask, begin, session } from "./connection-kit.ts";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, home, items, until } from "./harness.ts";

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
