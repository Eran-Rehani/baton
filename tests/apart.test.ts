// The account of an institution when the owner does not keep it apart, which is how Baton begins: it works like the others. And the switch.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ask, begin, session } from "./connection-kit.ts";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, events, h, home, start, th, until } from "./harness.ts";
import { claudeSession } from "./home.ts";

const cv = join(h.wb, "personal-site/my-cv"),
  work = "claude-work",
  saved = () => JSON.parse(readFileSync(join(data, "accounts.json"), "utf8")).find((a: any) => a.id === work),
  shown = async () => (await call("boot")).accounts.find((a: any) => a.id === work);
let mine = "";
beforeAll(async () => {
  sorterOn(home, data);
  writeFileSync(join(data, "prefs.json"), "{}");
  mkdirSync(cv, { recursive: true });
  mine = `claude-1:${claudeSession(home, ".claude", cv, {
    title: "Private letter",
    ago: 200,
    turns: [{ ask: "Write the letter", say: "The letter is written; the date is still open." }],
  })}`;
  await begin();
  for (const account of ["claude-1", "claude-2", work]) await call("caps", { account, force: true });
  await until(() => S.has(mine));
}, 15000);
afterAll(down);

test("it works in every folder without a question", async () => {
  expect(await shown()).toMatchObject({ group: "personal", seat: { ask: expect.any(String) } });
  expect((await shown()).policy).toBeUndefined();
  expect((await call("rank", { cwd: cv })).find((r: any) => r.account === work).verdict).toBe("ok");
  expect(await call("verdict", { account: work, cwd: cv })).toEqual({ ok: true });
}, 20000);
test("its agents read what other sessions did, and a whole conversation can move to it", async () => {
  await call("historyUpdate", {});
  await until(async () => (await call("historyList", {}).catch(() => null)) !== undefined);
  const u = await session(work);
  await until(() => sorterLog(home).some((x) => x.text?.startsWith("HISTORY ENTRY REQUEST") && x.text.includes("letter")), 9000);
  let said = "";
  for (let i = 0; i < 40 && !said.includes(mine); i++) {
    said = await ask(u, "history", { query: "" });
    if (!said.includes(mine)) await Bun.sleep(150);
  }
  expect(said).toContain(mine);
  expect(said).toContain("HISTORY.md");
  // Baton itself has not chosen it for that: nobody was asked.
  expect(sorterLog(home).filter((x) => x.text?.startsWith("HISTORY ENTRY REQUEST") && x.dir === ".claude-work")).toEqual([]);
  const nu = await call("handoff", { uid: mine, account: work, mode: "move" });
  expect(nu).toBe(mine.replace("claude-1", work));
  expect(readdirSync(join(home, ".claude-work/projects"), { recursive: true }).join()).toContain(mine.split(":")[1]);
}, 40000);
test("the owner's switch holds at once, and only it decides", async () => {
  await call("account", { id: work, set: { label: "Work seat" } });
  expect(saved()).toEqual({ id: work, label: "Work seat", bin: expect.any(String) }); // neither a group nor rules
  const n = events.length;
  await call("prefs", { apart: { [work]: true } });
  expect(events.slice(n).some((e) => e.t === "accounts" && e.list.find((a: any) => a.id === work).group === "institutional")).toBe(true);
  expect((await call("rank", { cwd: cv })).find((r: any) => r.account === work).verdict).toBe("deny");
  expect(start(work, "x", { cwd: cv })).rejects.toThrow("may not be used");
  const own = await session(work, { cwd: th });
  expect(await ask(own, "history", { query: "letter" })).not.toContain("Private letter");
  await call("prefs", { apart: { [work]: false } });
  expect((await call("rank", { cwd: cv })).find((r: any) => r.account === work).verdict).toBe("ok");
}, 30000);
