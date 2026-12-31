// The picture of all recent sessions with a real core and scripted agents: what is read for a click, what stays, what waits, and who may see it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { call, data, down, events, extra, home, idle, restart, say, start, up } from "./harness.ts";
import { network, pair, phone, said } from "./phone-client.ts";

const asked = () => sorterLog(home).filter((x) => x.text?.startsWith("OVERVIEW REQUEST")),
  words = async (u: string) => ((await call("todo")) as any[]).filter((x) => x.uid === u).map((x) => x.text),
  of = (o: any, u: string) => o.uids.filter((x: string) => x === u);
let a = "",
  b = "";
beforeAll(async () => {
  sorterOn(home, data);
  network({ BATON_AWAY: "0" });
  Object.assign(extra, { BATON_TODO_WAIT: "40", BATON_HISTORY_TICK: "600000" });
  writeFileSync(join(home, "with-sonnet"), "");
  await up();
  await call("prefs", { reserve: {} });
  for (const account of ["claude-1", "claude-2", "claude-work"]) await call("caps", { account, force: true });
  a = await start("claude-1", "Check the solver WAITS(Send the draft to Dana)");
  await idle(a);
  b = await start("claude-2", "Look at the figure");
  await idle(b);
}, 30000);
afterAll(down);

test("one question for all sessions; two clicks are one; what waits is known before the History has it", async () => {
  const [o, same] = await Promise.all([call("overviewRun"), call("overviewRun")]);
  expect(asked()).toHaveLength(1);
  expect(same).toEqual(o);
  expect(o).toMatchObject({ state: "idle" });
  expect(o.error).toBeUndefined();
  expect(of(o, a)).toHaveLength(1);
  expect(of(o, b)).toHaveLength(1);
  expect(o.text).toContain("Found in Check the solver");
  const q = asked()[0],
    arg = (f: string) => q.args[q.args.indexOf(f) + 1];
  expect([arg("--model"), arg("--effort"), arg("--tools")]).toEqual(["sonnet", "low", ""]);
  expect(q.dir).not.toBe(".claude-work");
  expect(q.text).toContain("Check the solver");
  await Bun.sleep(150);
  expect(await words(a)).toEqual(["Send the draft to Dana"]);
  expect(events.some((e) => e.t === "overview" && e.overview.state === "busy")).toBe(true);
}, 15000);

test("nothing has changed: no question, the same picture, also after a restart", async () => {
  const before = (await call("boot")).overview;
  await restart();
  const o = await call("overviewRun");
  expect(asked()).toHaveLength(1);
  expect(o.text).toBe(before.text);
  expect(o.checked).toBeGreaterThan(before.checked);
}, 20000);

test("only what has gone on is read again; what stands about the others stays", async () => {
  const before = (await call("boot")).overview;
  await say(b, "Now the other figure");
  const o = await call("overviewRun"),
    q = asked()
      .at(-1)
      .text.split(/^SESSIONS.*$/m)[1];
  expect(asked()).toHaveLength(2);
  expect(q).toContain("Now the other figure");
  expect(q).not.toContain("Check the solver");
  expect(of(o, a)).toEqual(of(before, a));
  expect(of(o, b)).toHaveLength(1);
  expect(o.text).toContain("Found in Check the solver");
}, 15000);

test("once the History has noted a session, its note is what counts and is read", async () => {
  await call("historyRefreshOne", { uid: a });
  expect(await words(a)).toEqual(["Send the draft to Dana"]);
  await say(a, "I have sent it");
  await Bun.sleep(150);
  expect(await words(a)).toEqual([]);
  await call("historyRefreshOne", { uid: a });
  await call("overviewRun");
  const q = asked()
    .at(-1)
    .text.split(/^SESSIONS.*$/m)[1];
  expect(q).toContain("Done: ");
  expect(q).not.toContain("FRESH");
}, 15000);

test("private sessions are never in it, and a deleted one takes the text with it until the next click", async () => {
  const p = await start("claude-1", "My secret plan", { private: true });
  await idle(p);
  const c = await start("claude-1", "A short-lived thing");
  await idle(c);
  const o = await call("overviewRun");
  expect(asked().at(-1).text).not.toContain("secret");
  expect(of(o, c)).toHaveLength(1);
  await call("privateEnd", { uid: p });
  await call("delete", { uids: [c], confirm: true });
  expect((await call("boot")).overview).toMatchObject({ text: "", uids: [] });
  const anew = await call("overviewRun");
  expect(anew.text).toContain("Found in Check the solver");
  expect(of(anew, c)).toEqual([]);
}, 15000);

test("a limit leads to the next account, never to one that is not chosen by itself; a failure keeps the picture", async () => {
  for (const d of [".claude", ".claude-secondary"]) writeFileSync(join(home, d, "overview-limit"), "1");
  await say(b, "Once more");
  const n = asked().length,
    before = (await call("boot")).overview,
    o = await call("overviewRun");
  expect(
    asked()
      .slice(n)
      .map((x) => x.dir)
      .sort(),
  ).toEqual([".claude", ".claude-secondary"]);
  expect(o).toMatchObject({ state: "err", text: before.text });
  expect(o.error).toContain("limit");
  for (const d of [".claude", ".claude-secondary"]) rmSync(join(home, d, "overview-limit"));
  await restart(); // the accounts rest after a limit
  const again = await call("overviewRun");
  expect(again.error).toBeUndefined();
  expect(asked().at(-1).text).toContain("Once more"); // it was not taken for read
}, 25000);

test("a phone gets nothing of it", async () => {
  await call("phonesOn", { on: true });
  const p = await phone(await pair("act"));
  expect((await p.ask("boot")).overview).toBeUndefined();
  expect(await said(p.ask("overviewRun"))).toBeTruthy();
  await say(a, "One more step");
  await call("overviewRun");
  await Bun.sleep(100);
  expect(p.got.some((e: any) => e.t === "overview")).toBe(false);
}, 20000);
