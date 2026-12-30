// What waits for the owner, with a real core and scripted agents: where the lines come from, when they go, and what a phone may do. The most
// important: no question to a model for it, and no conversation opened.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, events, extra, has, home, idle, restart, say, start, th, until, up } from "./harness.ts";
import { claudeSession } from "./home.ts";
import { network, pair, phone, said } from "./phone-client.ts";

const list = async (): Promise<any[]> => call("todo"),
  of = async (uid: string) => (await list()).filter((x) => x.uid === uid),
  words = async (uid: string) => (await of(uid)).map((x) => x.text),
  /** Waits until the lines of a session are these. */
  become = async (uid: string, want: string[]) => {
    for (const t = Date.now(); Date.now() - t < 6000; await Bun.sleep(40))
      if (JSON.stringify(await words(uid)) === JSON.stringify(want)) return;
    expect(await words(uid)).toEqual(want);
  },
  one = async (uid: string) => {
    for (const t = Date.now(); Date.now() - t < 6000; await Bun.sleep(40)) if ((await words(uid)).length === 1) return;
    expect(await words(uid)).toHaveLength(1);
  },
  asked = () => sorterLog(home).length;
let old = "",
  oldDone = "";
beforeAll(async () => {
  sorterOn(home, data);
  network({ BATON_AWAY: "0" });
  Object.assign(extra, { BATON_TODO_WAIT: "40", BATON_HISTORY_TICK: "600000", BATON_IDEAS_WAIT: "400" });
  old = `claude-1:${claudeSession(home, ".claude", th, { title: "Old one", ago: 300, turns: [{ ask: "Look at the cache", say: "Looked." }] })}`;
  oldDone = `claude-2:${claudeSession(home, ".claude-secondary", th, { title: "Old and done", ago: 200, turns: [{ ask: "x", say: "y" }] })}`;
  await up();
  await call("prefs", { reserve: {} });
  for (const account of ["claude-1", "claude-2"]) await call("caps", { account, force: true });
}, 20000);
afterAll(down);

test("a request stands there until it is answered", async () => {
  const u = await start("claude-1", "question about the sails");
  await until(() => S.get(u)?.pending.length);
  await become(u, ["Which one?"]);
  expect(await of(u)).toMatchObject([{ kind: "request", id: `r:${u}:${S.get(u).pending[0].id}` }]);
  await until(() => events.some((e) => e.t === "todo" && e.list.some((x: any) => x.uid === u)));
  await call("answer", { uid: u, id: S.get(u).pending[0].id, answer: { choice: "deny" } });
  await become(u, []);
}, 15000);

test("a question at the end of an answer, without a model; writing there settles it", async () => {
  const n = asked(),
    u = await start("claude-1", "Everything is ready. Shall I merge the branch into main now?");
  await idle(u);
  await become(u, ["Shall I merge the branch into main now?"]);
  expect((await of(u))[0].kind).toBe("question");
  expect(asked()).toBe(n);
  await say(u, "Yes, do it");
  await become(u, []);
  const quiet = await start("claude-1", "Nothing to ask");
  await idle(quiet);
  await Bun.sleep(200);
  expect(await words(quiet)).toEqual([]);
}, 15000);

test("it outlives a restart, and ticking off can be taken back", async () => {
  const u = await start("claude-2", "Do you want the red one or the blue one?");
  await idle(u);
  const q = ["You said Do you want the red one or the blue one?"];
  await become(u, q);
  const [{ id }] = await of(u);
  await call("todoDue", { id, due: "2030-05-01" });
  await restart();
  expect(await of(u)).toMatchObject([{ id, due: "2030-05-01" }]);
  expect(await call("todoSettle", { id, done: true })).toEqual([id]);
  expect(await words(u)).toEqual([]);
  await call("todoBack", { id });
  expect(await words(u)).toEqual(q);
  await call("todoSettle", { ids: [id] });
  await restart();
  expect(await words(u)).toEqual([]);
  await expect(call("todoSettle", { id })).rejects.toThrow("not in the list any more");
}, 25000);

test("the History brings the actions and their deadlines, and knows better than the question before", async () => {
  const u = await start(
    "claude-1",
    "The review is on 30 May 2027 WAITS(Schedule the review|2027-05-30|30 May 2027) WAITS(Send the figure to Dana|2027-01-01|-) Is that all right?",
  );
  await idle(u);
  await one(u);
  const n = asked();
  await call("historyRefreshOne", { uid: u });
  expect(asked()).toBe(n + 1); // the one of the sweep, as before
  // The second deadline is said nowhere in the conversation, so it is no deadline.
  await become(u, ["Schedule the review", "Send the figure to Dana"]);
  expect((await of(u)).map((x) => [x.kind, x.due])).toEqual([
    ["open", "2027-05-30"],
    ["open", undefined],
  ]);

  // Dismissed: the next sweep hears of it, and the same action does not come back.
  const [review, figure] = await of(u);
  await call("todoSettle", { id: figure.id });
  await call("todoDue", { id: review.id, due: "2027-05-29" });
  expect(await of(u)).toMatchObject([{ text: "Schedule the review", due: "2027-05-29" }]);
  await call("historyRefreshOne", { uid: u });
  expect(sorterLog(home).at(-1).text).toContain("--- SETTLED BY THE USER ---\n- Send the figure to Dana (not wanted, ");
  expect(await of(u)).toMatchObject([{ text: "Schedule the review", due: "2027-05-29" }]);
  await call("todoDue", { id: review.id, due: null });
  expect((await of(u))[0].due).toBeUndefined();
  await expect(call("todoDue", { id: review.id, due: "31 May" })).rejects.toThrow("Choose a day");

  // The owner writes: all of its lines go. The next entry says what is still open, and was told what was before.
  await say(u, "I have done something WAITS(Schedule the review)");
  await become(u, []);
  await call("historyRefreshOne", { uid: u });
  expect(sorterLog(home).at(-1).text).toContain("WAITING ON THE USER SO FAR:\n- Schedule the review (due 2027-05-30)");
  await become(u, ["Schedule the review"]);

  // Ticked off, it stays away. But when the same is asked for once more after the owner has written, it is there again.
  await call("todoSettle", { id: (await of(u))[0].id, done: true });
  await call("historyRefreshOne", { uid: u });
  expect(await words(u)).toEqual([]);
  await say(u, "Once more please WAITS(Schedule the review)");
  await call("historyRefreshOne", { uid: u });
  await become(u, ["Schedule the review"]);

  // In the archive nothing waits, and back again it does.
  await call("archive", { uid: u, v: true });
  await become(u, []);
  await call("archive", { uid: u, v: false });
  await become(u, ["Schedule the review"]);

  // Another session has settled it.
  const by = await start("claude-1", `RESOLVES(${u})`);
  await idle(by);
  await call("historyRefreshOne", { uid: by });
  expect((await call("historyList")).find((x: any) => x.uid === by).resolves).toEqual([u]);
  await become(u, []);
}, 30000);

test("work that goes on elsewhere asks there", async () => {
  const u = await start("claude-1", "Which colour should the sails have?");
  await idle(u);
  await one(u);
  const nu = await call("handoff", { uid: u, mode: "brief", account: "claude-2", brief: "Go on with the sails" });
  await become(u, []);
  expect(typeof (nu.uid ?? nu)).toBe("string");
}, 15000);

test("older entries show one sentence, for two weeks, and are marked; nothing is asked for them", async () => {
  const n = asked(),
    db = new Database(join(data, "baton.db")),
    put = (uid: string, status: string, open: string, updated: number) =>
      db
        .query("INSERT OR REPLACE INTO history VALUES(?,?,?,?,?,?,?,?)")
        .run(
          uid,
          updated,
          updated,
          2,
          status,
          th,
          "Old",
          JSON.stringify({ account: uid.split(":")[0], model: "", cwd: th, created: 1, turns: 1, ctxUsed: 0, done: "x", open, by: "" }),
        );
  db.run("PRAGMA busy_timeout=4000");
  const now = Date.now();
  put(old, "waiting-on-user", "The scan is over. Awaiting the user's decision on the 12 GB of cache. More later.", now);
  put(oldDone, "open-next-steps", "The user may look at it.", now);
  db.close();
  await restart();
  expect(await of(old)).toMatchObject([{ text: "Awaiting the user's decision on the 12 GB of cache.", rough: true, kind: "open" }]);
  expect(await of(oldDone)).toEqual([]);
  const l = await list();
  expect(l.at(-1).rough).toBe(true); // below everything else
  await call("todoSettle", { ids: l.filter((x) => x.rough).map((x) => x.id) });
  expect((await list()).some((x) => x.rough)).toBe(false);
  expect(asked()).toBe(n);
}, 20000);

test("suggestions and ideas are put there by hand, and go when they begin", async () => {
  await call("historyUpdate");
  const s = await call("suggestRun", { scope: "all" }),
    fresh = s.fresh[0],
    cont = s.continue[0];
  await call("todoPush", { suggestion: fresh.id });
  await call("todoPush", { suggestion: cont.id });
  const kept = await call("suggestState");
  expect([...kept.fresh, ...kept.continue].some((x: any) => x.id === fresh.id || x.id === cont.id)).toBe(false);
  await call("suggestRun", { scope: "all" }); // others take the place of the old ones, but not in the list
  const l = (await list()).filter((x) => x.kind === "next");
  expect(l.map((x) => x.text).sort()).toEqual([fresh.title, cont.title].sort());
  expect(l.find((x) => x.text === fresh.title).suggestion).toMatchObject({ prompt: fresh.prompt, takes: fresh.takes });
  await call("suggestDismiss", { id: fresh.id }); // this is what every sheet says when the work has begun
  expect((await list()).filter((x) => x.kind === "next").map((x) => x.text)).toEqual([cont.title]);
  await expect(call("todoPush", { suggestion: "gone" })).rejects.toThrow("not there any more");

  await call("ideaPour", { text: "todo call the bank #Money" });
  let i: any;
  for (const t = Date.now(); !i && Date.now() - t < 6000; await Bun.sleep(40))
    i = (await call("ideas")).list.find((x: any) => x.title === "call the bank");
  await call("todoPush", { idea: i.id });
  await call("todoPush", { idea: i.id }); // once
  const mine = async () => (await list()).filter((x) => x.idea === i.id).length;
  expect(await mine()).toBe(1);
  await call("ideaSet", { id: i.id, set: { stage: "done" } });
  expect(await mine()).toBe(0);
  await expect(call("todoPush", { idea: i.id })).rejects.toThrow("Only an open idea");
  await call("ideaSet", { id: i.id, set: { stage: "open" } });
  expect(await mine()).toBe(1);
}, 30000);

test("private sessions are never in it, nor anything of them in the database", async () => {
  const u = await call("start", { account: "claude-1", cwd: th, prompt: "Is this secret question stored somewhere?", private: true }),
    uid = u.uid ?? u;
  await until(() => S.get(uid)?.status === "idle");
  await Bun.sleep(300);
  expect(await of(uid)).toEqual([]);
  const db = new Database(join(data, "baton.db"), { readonly: true });
  expect((db.query("SELECT count(*) n FROM todo WHERE data LIKE '%secret question%'").get() as any).n).toBe(0);
  db.close();
  await call("privateEnd", { uid });
}, 15000);

test("a session in a terminal: its question comes through the index, and what is typed there settles it", async () => {
  const id = claudeSession(home, ".claude-secondary", th, {
      title: "In a terminal",
      ago: 1,
      turns: [{ ask: "Check the rig", say: "Checked. Shall I oil the blocks as well?" }],
    }),
    uid = `claude-2:${id}`,
    p = Bun.spawn(["sleep", "60"]),
    state = (status: string) =>
      writeFileSync(
        join(home, `.claude-secondary/sessions/${p.pid}.json`),
        JSON.stringify({ pid: p.pid, sessionId: id, cwd: th, status, statusUpdatedAt: Date.now() - 100_000, kind: "interactive" }),
      );
  try {
    state("busy");
    await until(() => S.get(uid)?.owner === "external" && S.get(uid)?.status === "working", 9000);
    expect(await words(uid)).toEqual([]);
    state("idle");
    await until(() => S.get(uid)?.status === "idle", 9000);
    for (const t = Date.now(); Date.now() - t < 9000 && !(await words(uid)).length; await Bun.sleep(100));
    expect(await words(uid)).toEqual(["Shall I oil the blocks as well?"]);
    const dir = join(home, ".claude-secondary/projects"),
      file = readdirSync(dir)
        .map((d) => join(dir, d, `${id}.jsonl`))
        .find((x) => existsSync(x))!,
      rec = readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((x) => JSON.parse(x))
        .find((x) => x.type === "user");
    rec.uuid = crypto.randomUUID();
    rec.timestamp = new Date().toISOString();
    rec.message = { role: "user", content: "Yes please" };
    appendFileSync(file, JSON.stringify(rec) + "\n");
    for (const t = Date.now(); Date.now() - t < 9000 && (await words(uid)).length; await Bun.sleep(100));
    expect(await words(uid)).toEqual([]);
  } finally {
    p.kill();
  }
}, 40000);

test("a phone sees the list and ticks off; the rest is done on the Mac, and one that may only look only looks", async () => {
  const u = await start("claude-1", "Which harbour is it?");
  await idle(u);
  await one(u);
  await call("phonesOn", { on: true });
  const p = await phone(await pair("act")),
    look = await phone(await pair("view")),
    [{ id }] = await of(u);
  expect((await look.ask("todo")).map((x: any) => x.id)).toContain(id);
  expect(await said(look.ask("todoSettle", { id }))).toBe("This phone may only look");
  for (const [m, x] of [
    ["todoPush", { idea: "x" }],
    ["todoDue", { id, due: "2027-01-01" }],
  ] as const)
    expect(await said(p.ask(m, x))).toBe("This works on the Mac only");
  expect(await p.ask("todoSettle", { ids: [id], done: true })).toEqual([id]);
  await until(() => look.got.some((e) => e.t === "todo" && !e.list.some((x: any) => x.id === id)));
  await p.ask("todoBack", { ids: [id] });
  expect((await of(u)).length).toBe(1);
}, 20000);

test("a deleted session takes its lines along", async () => {
  const u = await start("claude-1", "Which rope do you prefer?");
  await idle(u);
  await one(u);
  await call("delete", { uids: [u] });
  await until(() => !S.has(u));
  expect(await of(u)).toEqual([]);
}, 15000);
