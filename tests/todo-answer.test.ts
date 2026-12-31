// A question at the end of an answer is answered where it stands (answer() in core/todo.ts), with a real core and scripted agents. The owner's
// words go into the session like a message typed there, but only to the question that was shown: not when the agent has said more since, not
// to a request, and from a phone only where a phone may write. A long conversation whose cache has expired can go on in a new session instead.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, has, home, idle, items, restart, say, start, until } from "./harness.ts";
import { begin, long, users } from "./long-kit.ts";
import { network, pair, phone, said } from "./phone-client.ts";

const of = async (uid: string): Promise<any[]> => ((await call("todo")) as any[]).filter((x) => x.uid === uid),
  /** Waits for the one line of a session, with or without the answer in place. */
  line = async (uid: string, ask = true) => {
    let l: any[] = [];
    for (const t = Date.now(); Date.now() - t < 9000; await Bun.sleep(40)) {
      l = await of(uid);
      if (l.length === 1 && !!l[0].ask === ask) return l[0];
    }
    throw new Error(`no line ${ask ? "to answer" : "without an answer"} in ${JSON.stringify(l)}`);
  },
  gone = async (uid: string) => {
    for (const t = Date.now(); Date.now() - t < 9000; await Bun.sleep(40)) if (!(await of(uid)).length) return;
    expect(await of(uid)).toEqual([]);
  },
  asked = () => sorterLog(home).length,
  REPORT = "The totals of all stations agree.\n\nThe report is ready. Shall I send it to the committee now?";
beforeAll(async () => {
  sorterOn(home, data);
  network({ BATON_AWAY: "0" });
  Object.assign(extra, { BATON_TODO_WAIT: "40", BATON_HISTORY_TICK: "600000" });
  await begin();
  await call("prefs", { reserve: {} });
  for (const account of ["claude-1", "claude-2"]) await call("caps", { account, force: true });
}, 30000);
afterAll(down);

test("the answer goes into the session like a typed message, without a model, and the line goes", async () => {
  const n = asked(),
    u = await start("claude-1", REPORT);
  await idle(u);
  const x = await line(u);
  // The whole end of the answer is there, as it was written, and one word can answer it.
  expect(x).toMatchObject({
    kind: "question",
    text: "Shall I send it to the committee now?",
    ask: { end: `You said ${REPORT}`, one: true },
  });
  expect(x.ask.cut).toBeUndefined();
  expect(await call("todoAnswer", { id: x.id, text: "  Yes  " })).toEqual({ uid: u });
  const it = await has(u, "You said Yes");
  expect(it.filter((i) => i.k === "user").at(-1).text).toBe("Yes");
  await gone(u);
  expect(asked()).toBe(n);
  // It was the answer to that question and to no other one.
  await expect(call("todoAnswer", { id: x.id, text: "Yes" })).rejects.toThrow("not in the list any more");
}, 30000);

test("two answers at the same moment, from two windows or a second click, send one message", async () => {
  const u = await start("claude-1", "The buoy is moored.\n\nShall I log it now?");
  await idle(u);
  const x = await line(u),
    // Going on in a new session takes a while, and until it is done the question looks open: the second answer comes into that time.
    one = () => call("todoAnswer", { id: x.id, text: "Yes", way: "new" }),
    l = await Promise.allSettled([one(), one()]);
  expect(l.map((r: any) => r.reason?.message ?? "sent")).toEqual(["sent", "Your answer to this is on its way"]);
  const nu = (l[0] as PromiseFulfilledResult<any>).value.uid;
  await idle(nu);
  await Bun.sleep(300);
  expect((await users(nu)).filter((t) => t.includes("The owner's answer to it"))).toHaveLength(1);
  expect((await users(nu)).filter((t) => t === "Yes")).toEqual([]);
  await gone(u);
}, 30000);

test("a choice is answered in words; one word is offered only for a question that asks whether", async () => {
  const u = await start("claude-2", "Two colours are left.\n\nDo you want the red one or the blue one?");
  await idle(u);
  const x = await line(u);
  expect(x.ask.one).toBeUndefined();
  expect(x.ask.end).toContain("Two colours are left.");
  await expect(call("todoAnswer", { id: x.id, text: "   " })).rejects.toThrow("Write an answer first");
  expect((await of(u)).length).toBe(1);
  await call("todoAnswer", { id: x.id, text: "The blue one" });
  await has(u, "You said The blue one");
  await gone(u);
}, 30000);

test("a request of an agent is not answered this way", async () => {
  const u = await start("claude-1", "question about the sails");
  await until(() => S.get(u)?.pending.length);
  let x: any;
  for (const t = Date.now(); !x && Date.now() - t < 6000; await Bun.sleep(40)) x = (await of(u))[0];
  expect(x).toMatchObject({ kind: "request" });
  expect(x.ask).toBeUndefined();
  await expect(call("todoAnswer", { id: x.id, text: "Yes" })).rejects.toThrow("Answer this one in its session");
  expect(S.get(u).pending.length).toBe(1);
  await call("answer", { uid: u, id: S.get(u).pending[0].id, answer: { choice: "deny" } });
}, 30000);

test("when the agent has said more since, the line stays and leads to the session; nothing is sent", async () => {
  // The question comes in a later turn: what the owner has written by hand before it is known then (Conf.wroteAt).
  const u = await start("claude-1", "Check the rig");
  await idle(u);
  await say(u, "The mast is checked.\n\nShall I oil the blocks as well?");
  const x = await line(u);
  // Something that comes by itself, not from the owner's hand, so the question is not settled by it.
  await call("trigger", {
    when: { type: "time", at: Date.now() + 300 },
    do: { type: "send", uid: u, text: "Report the state of the harbour." },
    label: "Harbour",
  });
  await has(u, "You said Report the state of the harbour.", 15000);
  const y = await line(u, false);
  expect(y.id).toBe(x.id);
  await expect(call("todoAnswer", { id: x.id, text: "Yes" })).rejects.toThrow("Answer this one in its session");

  // After a restart the conversation is not in memory. The index says the same, and a conversation that says otherwise is believed.
  await restart();
  expect((await line(u, false)).id).toBe(x.id);
  const db = new Database(join(data, "baton.db"));
  db.run("PRAGMA busy_timeout=4000");
  const last = db.query("SELECT rowid, item FROM ftsmap WHERE uid=? ORDER BY ts DESC, rowid DESC LIMIT 1").get(u) as any;
  db.query("DELETE FROM fts WHERE rowid=?").run(last.rowid);
  db.query("DELETE FROM ftsmap WHERE rowid=?").run(last.rowid);
  db.query("DELETE FROM fts WHERE rowid IN (SELECT rowid FROM ftsmap WHERE uid=? AND role='user' AND ts>?)").run(u, x.at);
  db.query("DELETE FROM ftsmap WHERE uid=? AND role='user' AND ts>?").run(u, x.at);
  db.close();
  await restart();
  await line(u); // by the index alone the question is the last word now
  await expect(call("todoAnswer", { id: x.id, text: "Yes" })).rejects.toThrow("More has been said there since");
  await line(u, false);
  expect((await users(u)).some((t) => t === "Yes")).toBe(false);
}, 60000);

test("it outlives a restart, and a question from before this was built gets the end of its answer from the index", async () => {
  const u = await start("claude-2", "The sails are dry.\n\nShall I fold them now?"),
    v = await start("claude-1", "The log is written.\n\nShall I close the hatch now?");
  await Promise.all([idle(u), idle(v)]);
  const x = await line(u),
    y = await line(v);
  const db = new Database(join(data, "baton.db"));
  db.run("PRAGMA busy_timeout=4000");
  db.query("UPDATE todo SET data=json_remove(data,'$.end','$.cut','$.one') WHERE id=?").run(y.id);
  expect(JSON.parse((db.query("SELECT data FROM todo WHERE id=?").get(y.id) as any).data).end).toBeUndefined();
  db.close();
  await restart();
  expect(await line(u)).toMatchObject({ id: x.id, ask: x.ask });
  expect(await line(v)).toMatchObject({ id: y.id, ask: y.ask });
  await call("todoAnswer", { id: x.id, text: "Yes" });
  await has(u, "You said Yes");
  await gone(u);
  await call("todoAnswer", { id: y.id, text: "No, leave it open" });
  await has(v, "You said No, leave it open");
  await gone(v);
}, 60000);

test("when the History has read the answer, its lines stand there instead, and they are answered the same way", async () => {
  const u = await start(
    "claude-2",
    "The review is planned. WAITS(Decide whether the room is booked) WAITS(Send the agenda to Dana)\n\nShall I book the room now?",
  );
  await idle(u);
  const q = await line(u);
  expect(q).toMatchObject({ kind: "question", text: "Shall I book the room now?" });
  await call("historyRefreshOne", { uid: u });
  let l: any[] = [];
  for (const t = Date.now(); Date.now() - t < 9000 && l.length !== 2; await Bun.sleep(40)) l = await of(u);
  expect(l.map((x) => [x.kind, x.text])).toEqual([
    ["open", "Decide whether the room is booked"],
    ["open", "Send the agenda to Dana"],
  ]);
  // Each of them is a way to the same question: what is shown is the end of the answer, and the words go to that session.
  for (const x of l) expect(x.ask).toEqual(q.ask);
  expect(q.ask.end).toContain("Shall I book the room now?");
  // Ticked off, a line goes, and the other one still leads to the question.
  await call("todoSettle", { id: l[0].id, done: true });
  expect(await line(u)).toMatchObject({ id: l[1].id, ask: q.ask });
  expect(await call("todoAnswer", { id: l[1].id, text: "Yes" })).toEqual({ uid: u });
  await has(u, "You said Yes");
  await gone(u);
}, 40000);

test("a phone answers where it may write, and one that may only look only looks", async () => {
  const u = await start("claude-1", "The anchor holds.\n\nShall I set the second one too?"),
    full = await start("claude-2", "The tide turns.\n\nShall I move the boat now?", { access: "full" });
  await Promise.all([idle(u), idle(full)]);
  const x = await line(u),
    f = await line(full);
  await call("phonesOn", { on: true });
  const p = await phone(await pair("act")),
    look = await phone(await pair("view"));
  expect((await look.ask("todo")).find((l: any) => l.id === x.id).ask.end).toContain("The anchor holds.");
  expect(await said(look.ask("todoAnswer", { id: x.id, text: "Yes" }))).toBe("This phone may only look");
  expect(await said(p.ask("todoAnswer", { id: f.id, text: "Yes" }))).toContain("full access");
  expect(await said(p.ask("todoAnswer", { id: "q:nothing:here", text: "Yes" }))).toBe(
    "This cannot be answered from here. Open the session",
  );
  expect(await said(p.ask("todoAnswer", { id: x.id, text: "x".repeat(60_001) }))).toBe("Too long: answer");
  expect((await of(u)).length + (await of(full)).length).toBe(2);
  expect(await p.ask("todoAnswer", { id: x.id, text: "Yes" })).toEqual({ uid: u });
  await has(u, "You said Yes");
  await gone(u);
  await call("todoSettle", { id: f.id });
}, 40000);

test("a long conversation whose cache has expired: the answer can go on in a new session, with the question", async () => {
  const u = await long("claude-1", 300_000);
  await say(u, "The totals agree. Shall I send the report now?");
  await call("release", { uid: u });
  await until(() => S.get(u).warm < Date.now(), 12000);
  const x = await line(u),
    r = await call("todoAnswer", { id: x.id, text: "Yes, send it", way: "new" });
  expect(r.uid).not.toBe(u);
  await until(() => S.get(u)?.next === r.uid, 9000);
  const first = (await items(r.uid)).find((i) => i.k === "user").text as string;
  expect(first).toContain("> You said The totals agree. Shall I send the report now?");
  expect(first).toContain("The owner's answer to it:\n\nYes, send it");
  // The old one has not been read again, and its line is gone, because its work goes on elsewhere.
  expect((await users(u)).some((t) => t.includes("Yes, send it"))).toBe(false);
  await gone(u);
}, 60000);
