// What Codex used, read from files as its versions write them. The forms were taken from real files and from forks and archives that the
// real program made of an invented conversation (0.174); every number and word here is invented.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "baton-codex-"));
process.env.BATON_DATA = join(root, "data");
const dbm = await import("../core/db.ts"),
  cfg = await import("../core/config.ts"),
  cx = await import("../core/codex-usage.ts"),
  { localDay } = await import("../core/claude-index.ts"),
  { insights } = await import("../core/insights.ts");
afterAll(() => rmSync(root, { recursive: true, force: true }));
let home = "",
  n = 0;
beforeEach(() => {
  home = join(root, "codex-" + ++n);
  mkdirSync(join(home, "sessions"), { recursive: true });
  dbm.openDb(":memory:");
  cfg.loadPrefs();
  cfg.loadAccounts();
  for (const a of cfg.accounts) a.installed = a.id === "openai-plus";
  cfg.account("openai-plus")!.configDir = home;
});

type N = [input: number, cached: number, output: number];
const use = ([i, c, o]: N, w = 0) => ({
    input_tokens: i,
    cached_input_tokens: c,
    cache_write_input_tokens: w,
    output_tokens: o,
    reasoning_output_tokens: Math.floor(o / 2),
    total_tokens: i + o,
  }),
  plus = (a: N, b: N): N => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  /** A moment by this Mac's own clock, wherever the test runs. */ at = (d: number, h = 12, m = 0) => new Date(2026, 11, d, h, m).getTime();
/** Writes a session the way Codex does. */
class Roll {
  lines: string[] = [];
  total: N = [0, 0, 0];
  constructor(
    public id: string,
    public t: number,
    meta: any = {},
  ) {
    this.rec("session_meta", {
      session_id: id,
      id,
      cwd: "/secret/folder",
      source: "cli",
      base_instructions: { text: "secret words" },
      ...meta,
    });
  }
  rec(type: string, payload: any) {
    this.lines.push(JSON.stringify({ timestamp: new Date((this.t += 1000)).toISOString(), ordinal: this.lines.length, type, payload }));
    return this;
  }
  turn(model: string) {
    this.rec("event_msg", { type: "task_started", turn_id: "t" });
    this.rec("turn_context", { turn_id: "t", model, collaboration_mode: { settings: { developer_instructions: "secret words" } } });
    return this.rec("response_item", {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: 'secret "type":"token_count" words' }],
    });
  }
  count(last: N) {
    return this.rec("event_msg", {
      type: "token_count",
      info: { total_token_usage: use(this.total), last_token_usage: use(last), model_context_window: 1 },
    });
  }
  /** An answer. Newer versions write down each one with its id before they report the new total. */
  say(u: N, id?: string, model?: string) {
    this.total = plus(this.total, u);
    if (id)
      this.rec("token_usage_record", { thread_id: this.id, response_id: id, model, usage: use(u), thread_token_usage: use(this.total) });
    return this.count(u);
  }
  get name() {
    const d = new Date(this.t0 ?? this.t),
      p = (x: number) => String(x).padStart(2, "0");
    return `rollout-2026-12-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-00-${this.file ?? this.id}`;
  }
  t0?: number;
  file?: string;
  get path() {
    return join(home, "sessions/2026/12", String(new Date(this.t0 ?? this.t).getDate()).padStart(2, "0"), this.name + ".jsonl");
  }
  save() {
    this.t0 ??= this.t;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, this.lines.join("\n") + "\n");
    return this;
  }
}
const rows = () =>
    (
      dbm.db
        .query(
          "SELECT uid,day,model,sum(tin) i,sum(tcr) c,sum(tout) o,sum(msgs) n,sum(cost) p FROM usage GROUP BY uid,day,model ORDER BY day,uid,model",
        )
        .all() as any[]
    ).map((r) => [r.uid.replace("openai-plus:", ""), r.day, r.model, r.i, r.c, r.o, r.n, r.p].join(" ")),
  sum = () => {
    const r = dbm.db.query("SELECT sum(tin+tcr+tcw) i,sum(tcr) c,sum(tout) o,sum(msgs) n FROM usage").get() as any;
    return [r.i, r.c, r.o, r.n];
  },
  day = (d: number) => localDay(at(d));

describe("tokens of Codex", () => {
  test("by day and model; the input contains the cached part; a repeated report is one answer", async () => {
    const r = new Roll("a", at(20, 23, 58)).turn("gpt-x").say([1000, 400, 50]);
    r.count([1000, 400, 50]); // the same again
    r.t = at(21, 0, 1);
    r.say([1200, 1000, 70]).turn("gpt-y");
    r.count([1200, 1000, 70]);
    r.say([300, 0, 5]).save();
    expect(await cx.codexUsage()).toEqual(["openai-plus:a"]);
    expect(rows()).toEqual([`a ${day(20)} gpt-x 600 400 50 1 `, `a ${day(21)} gpt-x 200 1000 70 1 `, `a ${day(21)} gpt-y 300 0 5 1 `]);
    expect(await cx.codexUsage()).toEqual([]);
    expect(cx.codexBehind()).toBe(0);
  });
  test("an answer with a record of its own is counted once, and compacting counts too", async () => {
    const r = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50], "r1", "gpt-x").say([1100, 900, 60], "r2", "gpt-x");
    r.rec("token_usage_record", { thread_id: "a", response_id: "r3", model: "gpt-x", usage: use([5000, 4000, 900]) }); // in no total
    r.rec("compacted", { message: "secret words" }).turn("gpt-x").say([200, 100, 10], "r4", "gpt-x").save();
    await cx.codexUsage();
    expect(rows()).toEqual([`a ${day(20)} gpt-x ${600 + 200 + 1000 + 100} 5400 1020 4 `]);
  });
  test("a file that grows is read on from where it was, and half a line waits", async () => {
    const r = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50]).save(),
      old = r.lines.length;
    await cx.codexUsage();
    r.say([1100, 900, 60]).turn("gpt-y").say([10, 0, 1], "r1");
    const more = r.lines.slice(old).join("\n") + "\n";
    appendFileSync(r.path, more.slice(0, -30));
    expect(await cx.codexUsage()).toEqual(["openai-plus:a"]);
    expect(sum()).toEqual([2110, 1300, 111, 3]); // the record is complete, its repetition in the total is not
    appendFileSync(r.path, more.slice(-30));
    await cx.codexUsage();
    expect(sum()).toEqual([2110, 1300, 111, 3]);
    expect(rows().at(-1)).toBe(`a ${day(20)} gpt-y 10 0 1 1 `);
  });
  test("a turn of an older version after one of a newer version", async () => {
    new Roll("a", at(20)).turn("gpt-x").say([100, 0, 1], "r1").turn("gpt-x").say([200, 0, 2]).turn("gpt-x").say([400, 0, 4], "r2").save();
    await cx.codexUsage();
    expect(sum()).toEqual([700, 0, 7, 3]);
  });
  test("a branch that carries a copy of its origin adds only what is new in it", async () => {
    const a = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50]).turn("gpt-x").say([1100, 900, 60], "r1", "gpt-x").save(),
      // An older Codex copies all lines and gives them the time of the branch.
      b = new Roll("b", at(22), { forked_from_id: "a" });
    for (const l of a.lines) {
      const x = JSON.parse(l);
      b.rec(x.type, x.payload);
    }
    b.total = a.total;
    b.turn("gpt-y").say([70, 10, 7]).say([80, 60, 8], "r2", "gpt-y").save();
    const c = new Roll("c", at(23), { forked_from_id: "b" }); // and a branch of the branch
    for (const l of b.lines) c.rec(JSON.parse(l).type, JSON.parse(l).payload);
    c.total = b.total;
    c.turn("gpt-z").say([5, 0, 1]).save();
    await cx.codexUsage();
    expect(rows()).toEqual([
      `a ${day(20)} gpt-x ${600 + 200} 1300 110 2 `,
      `b ${day(22)} gpt-y ${60 + 20} 70 15 2 `,
      `c ${day(23)} gpt-z 5 0 1 1 `,
    ]);
  });
  test("a branch without a copy goes on with the total of its origin", async () => {
    const a = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50]).save(),
      b = new Roll("b", at(21), { forked_from_id: "a", history_base: {} });
    b.total = a.total;
    b.turn("gpt-x").say([70, 10, 7]).say([80, 60, 8]).save();
    await cx.codexUsage();
    expect(sum()).toEqual([1150, 470, 65, 3]);
  });
  test("subagents and the reviewer count for the session that started them; short runs may look alike", async () => {
    new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50], "r1").save();
    new Roll("sub", at(20, 13), {
      session_id: "a",
      parent_thread_id: "a",
      forked_from_id: "a",
      source: { subagent: { thread_spawn: { parent_thread_id: "a" } } },
    })
      .rec("session_meta", { id: "a", session_id: "a" })
      .turn("gpt-y")
      .say([10, 0, 1], "r2")
      .save();
    new Roll("old", at(20, 14), { session_id: undefined, source: { subagent: { thread_spawn: { parent_thread_id: "a" } } } })
      .turn("gpt-y")
      .say([20, 0, 2])
      .save();
    for (const id of ["x", "y"]) new Roll(id, at(21, id === "x" ? 9 : 10)).turn("gpt-x").say([9000, 8000, 5]).save();
    await cx.codexUsage();
    expect(rows()).toEqual([
      `a ${day(20)} gpt-x 600 400 50 1 `,
      `a ${day(20)} gpt-y 30 0 3 2 `,
      `x ${day(21)} gpt-x 1000 8000 5 1 `,
      `y ${day(21)} gpt-x 1000 8000 5 1 `,
    ]);
    expect(cx.codexTokens("openai-plus:a")).toEqual([630, 53, 400, 0]);
  });
  test("compressed, unpacked again, archived: still the same session", async () => {
    const r = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50]).save(),
      want = [1000, 400, 50, 1];
    await cx.codexUsage();
    writeFileSync(r.path + ".zst", Bun.zstdCompressSync(readFileSync(r.path)));
    await cx.codexUsage(); // for a moment both are there
    expect(sum()).toEqual(want);
    rmSync(r.path);
    await cx.codexUsage();
    expect(sum()).toEqual(want);
    rmSync(r.path + ".zst");
    r.save();
    appendFileSync(r.path, (r.say([10, 0, 1]), r.lines.at(-1)) + "\n");
    await cx.codexUsage();
    expect(sum()).toEqual([1010, 400, 51, 2]);
    mkdirSync(join(home, "archived_sessions"));
    renameSync(r.path, join(home, "archived_sessions", r.name + ".jsonl"));
    await cx.codexUsage();
    expect(sum()).toEqual([1010, 400, 51, 2]);
    // Codex no longer lists it, but it was used.
    const i = insights(0);
    expect(i.total).toMatchObject({ tokens: 1061, noPrice: 1061, unpriced: 2, cost: 0, sessions: 1 });
    expect(i.accounts.map((x: any) => x.key)).toEqual(["openai-plus"]);
    expect(i.projects.map((x: any) => x.key)).toEqual(["Other Codex sessions"]);
    expect(i.sessions).toEqual([]);
  });
  test("a compressed file that was never seen before, and one that is broken", async () => {
    const r = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50]).save(),
      z = Bun.zstdCompressSync(readFileSync(r.path));
    rmSync(r.path);
    writeFileSync(r.path + ".zst", z.subarray(0, z.length - 9));
    expect(await cx.codexUsage()).toEqual([]);
    expect(rows()).toEqual([]);
    await Bun.sleep(5);
    writeFileSync(r.path + ".zst", z);
    await cx.codexUsage();
    expect(sum()).toEqual([1000, 400, 50, 1]);
  });
  test("a file that does not say whose it is: read once, and again when it has changed", async () => {
    const r = new Roll("a", at(20)).turn("gpt-x").say([1000, 0, 50]),
      meta = r.lines.shift()!,
      then = new Date(at(20));
    r.save();
    utimesSync(r.path, then, then);
    expect(cx.codexBehind()).toBeGreaterThan(0);
    expect(await cx.codexUsage()).toEqual([]);
    expect(cx.codexBehind()).toBe(0); // nothing more is to be had from it
    // Read again, it would be found now: the same size and time say that there is no reason to.
    const was = statSync(r.path),
      whole = readFileSync(r.path);
    writeFileSync(r.path, meta.padEnd(whole.length - 1).slice(0, whole.length - 1) + "\n");
    utimesSync(r.path, then, then);
    expect([statSync(r.path).size, await cx.codexUsage(), rows()]).toEqual([was.size, [], []]);
    r.lines.unshift(meta);
    r.save();
    expect(await cx.codexUsage()).toEqual(["openai-plus:a"]);
    expect(sum()).toEqual([1000, 0, 50, 1]);
  });
  test("written anew: read anew, also when it is longer than before", async () => {
    const r = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50], "r1").say([1, 0, 1], "r2").save();
    await cx.codexUsage();
    const s = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50], "r1");
    s.t0 = r.t0;
    for (let i = 0; i < 9; i++) s.rec("response_item", { type: "message", content: "secret words" });
    s.save();
    await cx.codexUsage();
    expect(sum()).toEqual([1000, 400, 50, 1]);
    s.lines.length = 2; // and shorter
    s.save();
    await cx.codexUsage();
    expect(sum()[3]).toBeNull();
  });
  test("a deleted session goes; a folder that cannot be read deletes nothing; a new index counts the same", async () => {
    const a = new Roll("a", at(20)).turn("gpt-x").say([1000, 400, 50], "r1").save();
    new Roll("b", at(21)).turn("gpt-x").say([10, 0, 1]).save();
    await cx.codexUsage();
    const all = rows();
    renameSync(join(home, "sessions"), join(home, "away"));
    mkdirSync(join(home, "archived_sessions"));
    expect(await cx.codexUsage()).toEqual([]);
    expect(rows()).toEqual(all);
    renameSync(join(home, "away"), join(home, "sessions"));
    dbm.openDb(":memory:");
    await cx.codexUsage();
    expect(rows()).toEqual(all);
    rmSync(a.path);
    expect(await cx.codexUsage()).toEqual(["openai-plus:a"]);
    expect(sum()).toEqual([10, 0, 1, 1]);
    expect(dbm.db.query("SELECT count(*) n FROM seen WHERE mid='cx:r1'").get()).toEqual({ n: 0 });
  });
  test("two processes at the same time count once, and no word of a conversation is kept", async () => {
    const file = join(root, "shared.db"),
      r = new Roll("a", at(20)).turn("gpt-x");
    for (let i = 1; i <= 9000; i++) r.say([1000, 400, 50], "r" + i).rec("response_item", { type: "message", content: "secret words" });
    r.save();
    dbm.openDb(file);
    const go = Date.now() + 900; // all of them read at the same moment
    const p = Array.from({ length: 3 }, () =>
      Bun.spawn(
        [
          process.execPath,
          "-e",
          `const d = await import(${JSON.stringify(join(import.meta.dir, "../core/db.ts"))}), c = await import(${JSON.stringify(join(import.meta.dir, "../core/config.ts"))}), x = await import(${JSON.stringify(join(import.meta.dir, "../core/codex-usage.ts"))});
           d.openDb(${JSON.stringify(file)}); c.loadAccounts(); const a = c.account("openai-plus"); a.installed = true; a.configDir = ${JSON.stringify(home)}; await Bun.sleep(${go} - Date.now()); await x.codexUsage();`,
        ],
        { env: { ...process.env, BATON_DATA: join(root, "data") }, stderr: "inherit" },
      ),
    );
    await Bun.sleep(go - Date.now());
    await Promise.all([cx.codexUsage(), ...p.map((x) => x.exited)]);
    expect(sum()).toEqual([9_000_000, 3_600_000, 450_000, 9000]);
    const kept = ["files", "usage", "seen"].map((t) => JSON.stringify(dbm.db.query(`SELECT * FROM ${t}`).all())).join();
    expect(kept).not.toMatch(/secret/);
  });
});
test("Insights names what has no price, and does not lose it behind what has one", async () => {
  new Roll("big", at(20)).turn("gpt-x").say([900_000, 800_000, 50]).save();
  await cx.codexUsage();
  dbm.db
    .query("INSERT INTO sessions(uid,account,id,cwd,title) VALUES(?,?,?,?,?)")
    .run("openai-plus:big", "openai-plus", "big", "/p/zero", "The big one");
  for (let i = 0; i < 20; i++) {
    const uid = `claude-1:s${i}`;
    dbm.db
      .query("INSERT INTO sessions(uid,account,id,cwd,title) VALUES(?,?,?,?,?)")
      .run(uid, "claude-1", `s${i}`, `/p/${i}`, `Session ${i}`);
    dbm.db.query("INSERT INTO usage VALUES(?,?,?,?,?,?,?,?,?,?)").run(uid, uid, day(20), `claude-m-${i}`, 10, 1, 0, 0, 1 + i, 1);
  }
  (await import("../core/hub.ts")).loadAll();
  const i = insights(0);
  for (const l of [i.models, i.projects, i.sessions]) expect(l.some((x: any) => x.noPrice === 900_050 && !x.cost)).toBe(true);
  expect(i.sessions.length).toBeLessThan(21);
  expect(i.total).toMatchObject({ unpriced: 1, noPrice: 900_050, cost: 210, sessions: 21 });
  expect(i.accounts.find((x: any) => x.key === "openai-plus")).toMatchObject({ noPrice: 900_050, tokens: 900_050 });
});
