// Schedules that repeat, with a real core and scripted agents. The time comes by moving it in the database: no test waits for a clock.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { next } from "../core/calendar.ts";
import { S, call, data, down, events, extra, h, has, home, idle, items, start, th, until, up } from "./harness.ts";

const DAILY = [0, 1, 2, 3, 4, 5, 6],
  MIN = 60_000,
  hm = (t: number) => new Date(t).toTimeString().slice(0, 5),
  /** Never near the moment at which the tests run. */ far = { days: DAILY, time: hm(Date.now() + 12 * 60 * MIN) };
let db: Database;
beforeAll(async () => {
  Object.assign(extra, { BATON_GRACE: "400", TZ: Intl.DateTimeFormat().resolvedOptions().timeZone });
  // As a core that was closed in the middle of a run has left it.
  db = new Database(join(data, "baton.db"), { create: true });
  db.run("CREATE TABLE triggers(id TEXT PRIMARY KEY, at INTEGER, state TEXT, data TEXT)");
  const old = {
    id: "closed",
    when: { type: "time", at: 1 },
    do: { type: "start", spec: { account: "claude-1", cwd: th, prompt: "x", access: "ask" } },
    state: "paused",
    at: 1,
    label: "closed",
    repeat: far,
    dueAt: null,
    last: { at: 1, uid: "claude-1:gone", state: "running" },
  };
  db.query("INSERT INTO triggers VALUES(?,?,?,?)").run(old.id, 1, old.state, JSON.stringify(old));
  await up();
  db.run("PRAGMA busy_timeout=4000");
}, 15000);
afterAll(async () => {
  db?.close();
  await down();
});
const get = (id: string) => {
    const r = db.query("SELECT data FROM triggers WHERE id=?").get(id) as any;
    return r ? JSON.parse(r.data) : null;
  },
  /** The time of this schedule has come, or came some time ago. */
  come = (id: string, at = Date.now() - 1000) => {
    const t = { ...get(id), dueAt: at };
    db.query("UPDATE triggers SET data=? WHERE id=?").run(JSON.stringify(t), id);
  },
  plan = (d: any, repeat: any = far, x: any = {}) =>
    call("trigger", { when: { type: "time", at: 0 }, repeat, do: d, label: x.label || d.text || d.spec.prompt, ...x }),
  fresh = (prompt: string, spec: any = {}, x: any = {}) =>
    plan({ type: "start", spec: { account: "claude-1", cwd: th, prompt, access: "ask", ...spec } }, far, x),
  state = (id: string, s: string) => until(() => get(id)?.last?.state === s && get(id)),
  told = (id: string): string[] => events.filter((e) => e.t === "notify" && e.uid === `relay:${id}`).map((e) => e.body),
  /** The same, as soon as there are so many of them: a notice may arrive after the change in the database. */
  heard = (id: string, n: number) => until(() => (told(id).length >= n ? told(id) : null)),
  drop = (id: string) => call("cancelTrigger", { id }),
  no = (p: Promise<any>) =>
    p.then(
      () => "allowed",
      (e) => e.message as string,
    );

test("a new session every time, each named after its day, and the next time follows the calendar", async () => {
  const t = await fresh("write the report", {}, { label: "Report" });
  expect(t).toMatchObject({ state: "armed", dueAt: next(far, Date.now()), repeat: far });
  const uids: string[] = [];
  for (let i = 0; i < 2; i++) {
    come(t.id);
    const x = await until(() => get(t.id).last?.uid !== uids[0] && get(t.id).last?.state === "done" && get(t.id));
    expect(x).toMatchObject({ state: "armed", dueAt: next(far, Date.now()) });
    await has(x.last.uid, "You said write the report");
    const day = (d: number) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    expect([Date.now() - MIN, Date.now()].map((d) => `Report, ${day(d)}`)).toContain(S.get(x.last.uid).title); // midnight may pass meanwhile
    uids.push(x.last.uid);
  }
  await Bun.sleep(400);
  expect([...S.values()].filter((s) => s.title.startsWith("Report, "))).toHaveLength(2);
  expect(told(t.id)).toEqual([]);
  await drop(t.id);
  expect(get(t.id)).toBeNull();
});
test("the same session again, after what is going on there", async () => {
  const u = await start("claude-2", "hello");
  await has(u, "You said hello");
  const t = await plan({ type: "send", uid: u, text: "any news?" });
  come(t.id);
  await has(u, "You said any news?");
  expect((await state(t.id, "done")).last.uid).toBe(u);
  // The owner is using the session himself: that is not a run of the schedule, so the message waits for the end of his turn.
  await call("send", { uid: u, text: "long question of mine" });
  await until(() => S.get(u).status === "working");
  come(t.id);
  await until(() => S.get(u).queue?.length === 1);
  expect(get(t.id).last.state).toBe("running");
  await has(u, "You said any news?", 9000);
  await state(t.id, "done");
  expect((await items(u)).filter((i) => i.k === "user").map((i) => i.text)).toEqual([
    "hello",
    "any news?",
    "long question of mine",
    "any news?",
  ]);
  await drop(t.id);
}, 20000);
test("what was missed is skipped and told once; a little late is not missed", async () => {
  const t = await fresh("morning"),
    from = next(far, Date.now() - 4 * 24 * 60 * MIN);
  let n = 0;
  for (let x = from; x <= Date.now(); x = next(far, x)) n++;
  expect(n).toBeGreaterThan(2);
  come(t.id, from);
  const x = await until(() => get(t.id).note && get(t.id));
  expect(x.note.text).toBe(`Skipped ${n} times: the Mac was asleep or Baton was closed`);
  expect(x).toMatchObject({ state: "armed", dueAt: next(far, Date.now()) });
  await Bun.sleep(500);
  expect(get(t.id).last).toBeUndefined();
  expect(await heard(t.id, 1)).toEqual([expect.stringMatching(/^Skipped \d times: .*\. Next time: (\w+day )?at \d\d:\d\d\.$/)]);
  // The Mac wakes up five minutes after the time: one run for today, none for the days before.
  const soon = { days: DAILY, time: hm(Date.now() - 5 * MIN) },
    s = await plan({ type: "start", spec: { account: "claude-1", cwd: th, prompt: "just now", access: "ask" } }, soon);
  come(s.id, next(soon, Date.now() - 3.5 * 24 * 60 * MIN));
  await state(s.id, "done");
  expect(await heard(s.id, 1)).toEqual([
    expect.stringMatching(/^Skipped \d times: the Mac was asleep or Baton was closed\. It runs now\.$/),
  ]);
  await Bun.sleep(300);
  expect([...S.values()].filter((v) => v.title.startsWith("just now"))).toHaveLength(1);
  await drop(t.id);
  await drop(s.id);
});
test("never two at once: a run that works or waits for an answer is not joined by another", async () => {
  const t = await fresh("long job"),
    mine = () => [...S.values()].filter((s) => s.title.startsWith("long job"));
  come(t.id);
  const { last } = await state(t.id, "running");
  await until(() => S.get(last.uid)?.status === "working");
  come(t.id);
  await until(() => get(t.id).note);
  expect(get(t.id)).toMatchObject({ note: { text: "Skipped: the last run is still working" }, last: { uid: last.uid, state: "running" } });
  expect(await no(call("fireTrigger", { id: t.id }))).toBe("The last run is still working.");
  expect(mine()).toHaveLength(1);
  await call("interrupt", { uid: last.uid });
  await state(t.id, "stopped"); // by the owner: not a failure
  expect(get(t.id).fails).toBeUndefined();
  const q = await fresh("run it");
  come(q.id);
  const r = (await state(q.id, "running")).last.uid;
  await until(() => S.get(r)?.status === "waiting");
  come(q.id);
  await until(() => get(q.id).note);
  expect(get(q.id).note.text).toBe("Skipped: the last run still waits for your answer");
  await call("answer", { uid: r, id: S.get(r).pending[0].id, answer: { choice: "allow" } });
  await state(q.id, "done");
  await drop(t.id);
  await drop(q.id);
}, 15000);
test("what needs a yes is asked when it is made; what cannot start is told, and three times in a row end in a pause", async () => {
  const dir = join(h.wb, "automation"),
    spec = { cwd: dir },
    e = await fresh("tidy up", spec).catch((x) => x);
  expect(e.v.confirm.map((c: any) => c.title)).toEqual([expect.stringContaining("Do you trust the files in")]);
  const t = await fresh("tidy up", spec, { confirm: [e.v.confirm[0].key] });
  // The yes is taken back before the first run: nobody answers it a second time.
  await call("prefs", { policyOk: {} });
  come(t.id);
  let x = await until(() => get(t.id).fails === 1 && get(t.id));
  expect(x.last).toMatchObject({
    state: "failed",
    text: expect.stringMatching(/^Only you can answer this: Do you trust the files in .*\?$/),
  });
  expect(x).toMatchObject({ state: "armed", dueAt: next(far, Date.now()) });
  await call("prefs", { policyOk: { ["trust:" + dir]: true } });
  rmSync(dir, { recursive: true });
  come(t.id);
  x = await until(() => get(t.id).fails === 2 && get(t.id));
  expect(x.last.text).toMatch(/^Folder not found: .*automation\.$/);
  come(t.id);
  x = await until(() => get(t.id).state === "paused" && get(t.id));
  expect(x).toMatchObject({ fails: 3, dueAt: null, note: { text: "Paused after three failures in a row" } });
  const say = await heard(t.id, 3);
  expect(say).toHaveLength(3);
  expect(say[0]).toMatch(/^Only you can answer this: .*\? Next time: /);
  expect(say[1]).toMatch(/^Folder not found: .*\. Next time: /);
  expect(say[2]).toMatch(/^Folder not found: .*\. Paused after three failures in a row\.$/);
  // Going on is asked and checked like a new schedule.
  expect(await no(call("pauseTrigger", { id: t.id, on: false }))).toContain("Folder not found");
  mkdirSync(dir, { recursive: true });
  expect(await call("pauseTrigger", { id: t.id, on: false })).toMatchObject({ state: "armed", dueAt: next(far, Date.now()) });
  expect(get(t.id).fails).toBeUndefined();
  come(t.id);
  await state(t.id, "done");
  await drop(t.id);
}, 15000);
test("a run that ends with an error counts as well, and a good one starts the count anew", async () => {
  const u = await start("claude-2", "again");
  await has(u, "You said again");
  const t = await plan({ type: "send", uid: u, text: "limitreached" }); // as when an agent is signed out: the turn ends with an error
  for (const n of [1, 2]) {
    come(t.id);
    await until(() => get(t.id).fails === n);
  }
  expect(get(t.id)).toMatchObject({ state: "armed", last: { state: "failed", uid: u, text: expect.stringContaining("limit") } });
  await call("trigger", {
    id: t.id,
    when: { type: "time", at: 0 },
    repeat: far,
    do: { type: "send", uid: u, text: "fine" },
    label: "fine",
  });
  come(t.id);
  await state(t.id, "done");
  expect(get(t.id).fails).toBeUndefined();
  await call("trigger", {
    id: t.id,
    when: { type: "time", at: 0 },
    repeat: far,
    do: { type: "send", uid: u, text: "crash" },
    label: "crash",
  });
  expect(told(t.id)).toEqual([]); // the session itself has told it
  for (const n of [1, 2, 3]) {
    come(t.id);
    await until(() => get(t.id).fails === n, 9000);
  }
  expect(get(t.id)).toMatchObject({ state: "paused", last: { state: "failed" } });
  expect(await heard(t.id, 1)).toEqual([expect.stringMatching(/^Paused after three failures in a row\. The last one: /)]);
  await drop(t.id);
}, 25000);
test("the reserve and a known limit stop a run before it starts; the owner himself is asked", async () => {
  const t = await fresh("with reserve");
  await call("prefs", { reserve: { "claude-1": { week: 0, five: 99 } } });
  try {
    come(t.id);
    await until(() => get(t.id).fails === 1);
    expect((await heard(t.id, 1))[0]).toMatch(/^Claude 1 is down to what you keep for yourself\. Next time/);
    const e = await call("fireTrigger", { id: t.id }).catch((x) => x);
    expect(e.v.confirm.map((c: any) => c.title)).toEqual(["Use your reserve?"]);
    expect(get(t.id)).toMatchObject({ fails: 1, last: { state: "failed" } }); // asking is not a failure
    const uid = await call("fireTrigger", { id: t.id, confirm: e.v.confirm.map((c: any) => c.key) });
    await has(uid, "You said with reserve");
    expect(await state(t.id, "done")).toMatchObject({ state: "armed", dueAt: next(far, Date.now()) });
  } finally {
    await call("prefs", { reserve: {} });
  }
  await drop(t.id);
  // A limit cuts the run off, and it goes on by itself later: until then it is not over.
  const l = await fresh("limit in 3600", { account: "claude-work" });
  come(l.id);
  await until(() => get(l.id).last?.text === "Waits for its limit to reset");
  come(l.id);
  await until(() => get(l.id).note);
  expect(get(l.id).note.text).toBe("Skipped: the last run waits for its limit to reset");
  const { uid } = get(l.id).last,
    on = (await call("boot")).triggers.find((x: any) => x.goOn && x.state === "armed" && x.do.uid === uid);
  await call("cancelTrigger", { id: on.id });
  await state(l.id, "stopped");
  // The account is known to be at its limit: then nothing is started at all.
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
  writeFileSync(
    join(home, "Library/Application Support/AIQuotaBar/claude-usage-work.json"),
    JSON.stringify({ capturedAt: iso(500), windows: [{ id: "claude.session", remainingFraction: 0, resetsAt: iso(60 * MIN) }] }),
  );
  await call("refreshQuota");
  come(l.id);
  await until(() => get(l.id).fails === 1);
  expect((await heard(l.id, 2)).at(-1)).toMatch(/^Claude Work is at its limit, which resets (\w+day )?at \d\d:\d\d\. Next time/);
  await drop(l.id);
}, 20000);
test("no money and no full access while nobody watches, and nothing half made", async () => {
  expect(await no(fresh("x", { access: "full" }))).toContain("Full access is not possible");
  await call("prefs", { allowMetered: true, defaults: { "claude-1": { access: "full" }, opencode: { model: "paid/big" } } });
  expect(await no(fresh("x", { access: undefined }))).toContain("Full access is not possible"); // the default counts when nothing is said
  expect(await no(fresh("x", { account: "opencode", model: "paid/big" }))).toContain("bills per token");
  expect(await no(fresh("x", { account: "opencode" }))).toContain("bills per token");
  // Also once, not only repeating.
  const once = (spec: any) =>
    call("trigger", {
      when: { type: "time", at: Date.now() + 9e6 },
      do: { type: "start", spec: { account: "claude-1", cwd: th, prompt: "x", access: "ask", ...spec } },
      label: "x",
    });
  expect(await no(once({ access: "full" }))).toContain("Full access is not possible");
  expect(await no(once({ account: "opencode", model: "paid/big" }))).toContain("bills per token");
  await call("prefs", { allowMetered: false, defaults: {} });
  const u = await start("claude-2", "careful");
  await has(u, "You said careful");
  const t = await plan({ type: "send", uid: u, text: "daily" });
  await call("configure", { uid: u, set: { access: "full" } });
  expect(await no(plan({ type: "send", uid: u, text: "daily" }))).toContain("Full access is not possible");
  come(t.id); // the level was raised after the schedule was made
  await until(() => get(t.id).fails === 1);
  expect(get(t.id).last.text).toContain("Full access is not possible");
  expect((await items(u)).some((i) => i.text === "daily")).toBe(false);
  await drop(t.id);
  expect(await no(plan({ type: "send", uid: "claude-1:nobody", text: "x" }))).toBe("This session no longer exists");
  expect(await no(plan({ type: "send", uid: u, text: "  " }))).toBe("Write a message first");
  expect(await no(plan({ type: "check", uid: u, spec: { account: "claude-1" }, text: "x" }))).toContain("Only messages and new sessions");
  expect(await no(fresh("x", { cwd: join(h.wb, "nowhere") }))).toContain("Folder not found");
  expect(await no(fresh("x", { account: "claude-work", cwd: join(h.wb, "personal-site") }))).toContain("may not be used");
  expect(await no(fresh("x", { images: [{ path: "/x", mime: "image/png" }] }))).toContain("Pictures");
  for (const r of [{ days: [], time: "08:00" }, { days: [1], time: "25:00" }, true])
    expect(await no(plan({ type: "start", spec: { account: "claude-1", cwd: th, prompt: "x" } }, r))).toBe(
      "Choose a time and at least one day",
    );
});
test("pause, go on, change, run now, delete", async () => {
  const t = await fresh("one"),
    list = async () => (await call("boot")).triggers.filter((x: any) => x.id === t.id);
  expect(await call("pauseTrigger", { id: t.id, on: true })).toMatchObject({ state: "paused", dueAt: null });
  await Bun.sleep(300);
  expect(get(t.id)).toMatchObject({ state: "paused", dueAt: null });
  const week = { days: [1, 3], time: far.time },
    change = (x: any) =>
      call("trigger", {
        id: t.id,
        when: { type: "time", at: 0 },
        repeat: week,
        do: { type: "start", spec: { account: "claude-2", cwd: th, prompt: "two", access: "plan", effort: "high" } },
        label: "Two",
        ...x,
      });
  // A pause of the owner outlives a change.
  expect(await change({})).toMatchObject({ id: t.id, at: t.at, state: "paused", dueAt: null, label: "Two", repeat: week });
  const uid = await call("fireTrigger", { id: t.id });
  expect(uid).toStartWith("claude-2:");
  await has(uid, "You said two");
  expect(S.get(uid)).toMatchObject({ access: "plan", effort: "high" });
  expect(await state(t.id, "done")).toMatchObject({ state: "paused", dueAt: null, last: { uid } });
  expect(await call("pauseTrigger", { id: t.id, on: false })).toMatchObject({ state: "armed", dueAt: next(week, Date.now()) });
  expect(await list()).toHaveLength(1);
  // Into one that happens once: it takes the place of the other.
  const at = Date.now() + 9e6,
    once = await change({ when: { type: "time", at }, repeat: undefined });
  expect(once).toMatchObject({ state: "armed", dueAt: at });
  expect(once.repeat).toBeUndefined();
  expect(await list()).toHaveLength(0);
  await call("cancelTrigger", { id: once.id });
  expect(await no(change({}))).toBe("This is no longer waiting");
  expect(await no(call("pauseTrigger", { id: t.id, on: true }))).toBe("This schedule no longer exists");
});
test("a session that starts once: at its time, and it is known which one it was", async () => {
  const t = await call("trigger", {
    when: { type: "time", at: Date.now() + 700 },
    do: { type: "start", spec: { account: "claude-1", cwd: th, prompt: "only once", access: "ask", title: "x", readOnly: true } },
    label: "only once",
  });
  expect(t.do.spec).toEqual({ account: "claude-1", cwd: th, prompt: "only once", access: "ask" }); // nothing else is taken over
  await state(t.id, "done");
  expect(get(t.id).state).toBe("fired");
  await has(get(t.id).last.uid, "You said only once");
});
test("the clock and the time zone may change: the next time is worked out again", async () => {
  const t = await fresh("clock");
  come(t.id, Date.now() + 40 * 24 * 60 * MIN); // as if the clock had been wrong when it was worked out
  await until(() => get(t.id).dueAt === next(far, Date.now()));
  expect(get(t.id).last).toBeUndefined();
  await drop(t.id);
});
test("Baton was closed in the middle of a run: it did not end well, and is not started again", async () => {
  expect(get("closed")).toMatchObject({ state: "paused", last: { state: "stopped", text: "Baton was closed before it ended" } });
  await idle((await fresh("last one").then(async (t) => (await call("fireTrigger", { id: t.id })) as string)) as string);
});
