// A turn that a limit has ended goes on by itself after the reset: visibly, not for ever, and never against the owner.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { S, call, down, events, extra, has, home, idle, items, start, th, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";
beforeAll(async () => {
  Object.assign(extra, { BATON_GRACE: "400" });
  await up();
}, 15000);
afterAll(down);
const AGAIN = "The usage limit has reset. Continue where you stopped.",
  list = () => events.filter((e) => e.t === "triggers").at(-1)?.list || [],
  plan = (u: string, state = "armed") => list().find((t: any) => t.goOn && t.do.uid === u && t.state === state),
  planned = (u: string) => until(() => plan(u)) as Promise<any>,
  asked = async (u: string) => (await items(u)).filter((i) => i.k === "user" && i.text === AGAIN).length;

test("at the owner's reserve it waits as well, and what was queued behind the turn comes after the rest of it", async () => {
  const u = await start("claude-1", "long job");
  await until(() => S.get(u)?.status === "working");
  await call("send", { uid: u, text: "and then this", mode: "queue" });
  await call("prefs", { reserve: { "claude-1": { week: 0, five: 70 } } }); // the turn itself reported 67 % left
  const mine = () => list().filter((t: any) => t.do.uid === u && t.state === "armed");
  try {
    await idle(u);
    await until(() => mine().length === 2);
    // The reset is two hours away: late in the evening that is tomorrow, and the note names the day.
    expect((await items(u)).filter((i) => i.k === "note").map((i) => i.text.replace(/(\w+day )?at \d\d:\d\d$/, "at …"))).toEqual([
      "Stopped at your reserve",
      "Goes on by itself after the reset, at …",
    ]);
    expect((await planned(u)).dueAt).toBeGreaterThan(Date.now() + 3600_000);
  } finally {
    await call("prefs", { reserve: {} }); // also when this test fails: the others start sessions with this account
  }
  // Both are due at the same moment. Sent now, in the order in which the core sends them.
  for (const t of mine().toSorted((a: any, b: any) => a.at - b.at)) await call("fireTrigger", { id: t.id });
  await has(u, "You said and then this");
  expect((await items(u)).filter((i) => i.k === "user").map((i) => i.text)).toEqual(["long job", AGAIN, "and then this"]);
}, 20000);
test("it says when, and then goes on", async () => {
  const u = await start("claude-2", "limit in 2"),
    t = await planned(u);
  await until(() => S.get(u)?.statusText === "Usage limit reached");
  expect(t.dueAt - Date.now()).toBeLessThan(3500);
  expect((await items(u)).some((i) => i.k === "note" && /^Goes on by itself after the reset, (\w+day )?at \d\d:\d\d$/.test(i.text))).toBe(
    true,
  );
  expect(events.some((e) => e.t === "notify" && e.uid === u && /Goes on by itself (\w+day )?at /.test(e.body))).toBe(true);
  await has(u, "You said " + AGAIN, 9000);
  expect(await asked(u)).toBe(1);
  expect(plan(u, "fired")).toBeTruthy();
});
test("a week that is nearly used up does not hold it back, one that is used up does", async () => {
  const H = 3600_000;
  try {
    // Refused by the 5-hour window. 2 % of the week are left, so it goes on after two seconds and not after 20 hours.
    const u = await start("claude-2", "limit in 2, week at 98");
    expect((await planned(u)).dueAt - Date.now()).toBeLessThan(3500);
    await has(u, "You said " + AGAIN, 9000); // and when the time comes, the week does not put it off either
    expect(await asked(u)).toBe(1);
    const v = await start("claude-2", "limit in 2, week at 100");
    expect((await planned(v)).dueAt - Date.now()).toBeGreaterThan(19 * H);
    await call("cancelTrigger", { id: plan(v).id });
  } finally {
    await idle(await start("claude-2", "enough again, week at 5"));
  }
}, 25000);
test("the owner is first: a message, Stop, the archive, or a no end the plan", async () => {
  const wait = async () => {
    const u = await start("claude-2", "limit in 3600");
    return [u, await planned(u)] as const;
  };
  const [a] = await wait();
  await call("send", { uid: a, text: "I go on myself" });
  await has(a, "You said I go on myself");
  const [b] = await wait();
  await call("interrupt", { uid: b });
  const [c] = await wait();
  await call("archive", { uid: c, v: true });
  const [d, t] = await wait();
  await call("cancelTrigger", { id: t.id });
  await until(() => ![a, b, c, d].some((u) => plan(u)));
  // Handed to another agent, it goes on there and not here as well.
  const [e] = await wait();
  await call("handoff", { uid: e, account: "claude-1", mode: "brief" });
  await until(() => !plan(e));
}, 20000);
test("not when the reset is far away or unknown, and not when it is switched off", async () => {
  const none = async (text: string) => {
    const u = await start("claude-2", text);
    await until(() => S.get(u)?.statusText === "Usage limit reached");
    await Bun.sleep(150);
    expect(plan(u)).toBeUndefined();
  };
  await none(`limit in ${30 * 3600}`);
  await call("prefs", { goOn: false });
  await none("limit in 3600");
  await call("prefs", { goOn: true });
});
test("switched off, what is planned already does not go on either", async () => {
  const u = await start("claude-2", "limit in 2");
  await planned(u);
  await call("prefs", { goOn: false });
  try {
    await until(() => !plan(u), 6000);
    await Bun.sleep(600);
    expect(await asked(u)).toBe(0);
    expect(plan(u, "fired")).toBeUndefined();
  } finally {
    await call("prefs", { goOn: true });
  }
}, 15000);
test("three times in a row, then it waits for the owner", async () => {
  // The scripted agent runs into the limit again each time it is told to go on.
  const u = await start("claude-2", "always limit"),
    over = async () => (await items(u)).some((x) => x.k === "note" && x.text.includes("three times"));
  for (let i = 0; i < 300 && !(await over()); i++) await Bun.sleep(50);
  expect(await asked(u)).toBe(3);
  await Bun.sleep(1200);
  expect(await asked(u)).toBe(3);
  expect(plan(u)).toBeUndefined();
  // A message of the owner starts the count anew.
  await call("send", { uid: u, text: "limit in 3600" });
  await planned(u);
}, 25000);
test("before paid usage it waits as well, and says so once", async () => {
  const u = await start("claude-1", "overage long"),
    t = await planned(u);
  expect((await items(u)).filter((i) => i.k === "note" && /paid usage/.test(i.text))).toHaveLength(1);
  await call("cancelTrigger", { id: t.id });
}, 20000);
test("what waits behind a turn that ends just when paid usage begins is not sent, so that it costs nothing", async () => {
  const u = await start("claude-1", "slowly");
  await has(u, "You said slowly");
  const before = events.length;
  await Promise.all([call("send", { uid: u, text: "overage short" }), call("send", { uid: u, text: "this would be paid", mode: "queue" })]);
  await until(() =>
    events.slice(before).some((e) => e.t === "triggers" && e.list.some((t: any) => t.do.uid === u && t.do.text === "this would be paid")),
  );
  await idle(u);
  await Bun.sleep(200);
  expect((await items(u)).filter((i) => i.k === "user").map((i) => i.text)).toEqual(["slowly", "overage short"]);
  expect((await items(u)).some((i) => i.k === "note" && /sent after the reset/.test(i.text))).toBe(true);
  for (const t of list().filter((t: any) => t.do.uid === u && t.state === "armed")) await call("cancelTrigger", { id: t.id });
}, 20000);
test("what has gone on in a terminal meanwhile does not go on here as well", async () => {
  const u = await start("claude-2", "limit in 3");
  const t = await planned(u);
  // The owner resumes it in a terminal, writes, and closes that again before the time has come.
  const name = `${u.split(":")[1]}.jsonl`,
    root = join(home, ".claude-secondary/projects"),
    file = join(
      root,
      (readdirSync(root, { recursive: true }) as string[]).find((f) => f.endsWith(name))!,
    );
  await Bun.sleep(1700);
  appendFileSync(
    file,
    JSON.stringify({
      type: "user",
      uuid: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      sessionId: u.split(":")[1],
      cwd: th,
      message: { role: "user", content: "I went on in the terminal" },
      origin: { kind: "human" },
    }) + "\n",
  );
  await until(() => !plan(u), 6000);
  expect(plan(u, "cancelled")?.id).toBe(t.id);
  expect(await asked(u)).toBe(0);
}, 20000);
test("the company's seat reports a stop before paid usage, and then waits for the owner", async () => {
  const u = await start("claude-work", "overage long"),
    notes = async () => (await items(u)).filter((i) => i.k === "note").map((i) => i.text);
  for (let i = 0; i < 200 && !(await notes()).some((x) => /paid usage/.test(x)); i++) await Bun.sleep(50);
  await idle(u);
  await Bun.sleep(400);
  expect((await notes()).filter((x) => /paid usage/.test(x))).toHaveLength(1);
  expect((await notes()).some((x) => /Goes on by itself/.test(x))).toBe(false);
  expect(plan(u)).toBeUndefined();
}, 20000);
it("the session shows it, and takes a no", async () => {
  const u = await start("claude-2", "limit in 3600");
  await planned(u);
  const r = await ui(`
    baton.command("open", ${JSON.stringify(u)});
    const l = await U(() => $$(".limit").find((x) => x.textContent.includes("goes on by itself")));
    R.text = l.querySelector("span").textContent;
    R.rows = $$(".limit").length;
    B("Don't", l).click();
    await U(() => !$$(".limit").some((x) => x.textContent.includes("goes on by itself")));
    baton.command("settings");
    R.set = (await U(() => $$(".toggle").find((x) => x.textContent.includes("Go on after a limit resets")))).textContent;
  `);
  expect(r.text).toMatch(/^Limit reached, goes on by itself /);
  expect(r.rows).toBe(1);
  expect(r.set).toContain("three times");
  expect(plan(u)).toBeUndefined();
}, 40000);
it("switched off, it offers the reset of the window that has stopped it, also when the week is nearly used up", async () => {
  await call("prefs", { goOn: false });
  try {
    const u = await start("claude-2", "limit in 7200, week at 98");
    await until(() => S.get(u)?.statusText === "Usage limit reached");
    const r = await ui(`
      baton.command("open", ${JSON.stringify(u)});
      const l = await U(() => $$(".limit").find((x) => x.textContent.includes("After reset")));
      R.text = l.querySelector("span").textContent;
      B("After reset", l).click();
      await U(() => $(".sheet .opt.on"));
      R.on = $$(".sheet .opt.on b").map((x) => x.textContent);
      R.all = $$(".sheet .opt b").map((x) => x.textContent);
    `);
    expect(r.text).toMatch(/^Limit reached, resets /);
    expect(r.on).toEqual(["5-hour"]);
    expect(r.all).toContain("Weekly");
  } finally {
    await call("prefs", { goOn: true });
    await idle(await start("claude-2", "enough again, week at 5"));
  }
}, 40000);
