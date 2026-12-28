// The line of time: what Baton has seen itself, what the agents' own files tell about the time before, and the three numbers above it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import type { Day, Piece } from "../core/day.ts";
import { writeFileSync } from "node:fs";
import { S, call, data, down, h, restart, start, th, until, up } from "./harness.ts";

// Some of it is tried here by itself. That looks into the synthetic home as well, and never into the owner's.
process.env.BATON_DATA = data;
const { SLOT } = await import("../core/cache.ts"),
  { fromSlots, fromTalk, join: glue, sums } = await import("../core/day.ts");
beforeAll(up, 20000);
afterAll(down);
const day = (hours = 24) => call("day", { hours }) as Promise<Day>,
  rowOf = (d: Day, uid: string) => d.list.find((x) => x.uid === uid),
  MIN = 60_000,
  /** The owner says no to what it asks, and it comes to its end. */
  no = async (uid: string) => {
    await call("answer", { uid, id: S.get(uid).pending[0].id, answer: { choice: "deny" } });
    await until(() => S.get(uid)?.status === "idle");
  };

test("five-minute slots become stretches, with the request and the last answer as their ends", async () => {
  const T = 1000 * SLOT,
    now = T + 100 * SLOT,
    said = [
      { ts: T + 2 * MIN, mine: true },
      { ts: T + 3 * SLOT + 90_000, mine: false },
    ];
  // Slots 1000 to 1003, with one missing in between: a long command. Then a pause, and one more.
  expect(fromSlots([1003, 1000, 1001, 1003, 1020], [], said, T + 20 * SLOT + 40_000, now)).toEqual([
    [T + 2 * MIN, T + 3 * SLOT + 90_000, 2],
    [T + 20 * SLOT, T + 20 * SLOT + 40_000, 2],
  ]);
  // Nothing is known but the slot: then it is the whole of it, and never the future.
  expect(fromSlots([1000], [], [], 0, now)).toEqual([[T, T + SLOT, 2]]);
  expect(fromSlots([1000], [], [], 0, T + MIN)).toEqual([[T, T + MIN, 2]]);
  // What Baton has seen itself counts, also where it only touches the slot.
  expect(fromSlots([1000, 1001, 1002], [[T - MIN, T + SLOT + 1, 0]], [], 0, now)).toEqual([[T + 2 * SLOT, T + 3 * SLOT, 2]]);
  expect(fromSlots([], [], [], 0, now)).toEqual([]);
});

test("the talk of other agents: from a request to the end of its answer", async () => {
  const T = 1.7e12,
    me = (m: number) => ({ ts: T + m * MIN, mine: true }),
    it = (m: number) => ({ ts: T + m * MIN, mine: false });
  expect(fromTalk([it(-5), me(0), it(3), it(9), me(30), it(31)], [], T + 31 * MIN, T + 99 * MIN)).toEqual([
    [T, T + 9 * MIN, 2],
    [T + 30 * MIN, T + 31 * MIN, 2],
  ]);
  // Codex tells only when a request was made. The last one ended when the session did, the others are drawn as short as can be.
  expect(fromTalk([me(0), it(0), me(20), it(20)], [], T + 26 * MIN, T + 99 * MIN)).toEqual([
    [T, T + MIN, 2],
    [T + 20 * MIN, T + 26 * MIN, 2],
  ]);
  // A quick answer is as short as it was, and does not count as a minute.
  expect(fromTalk([me(0), { ts: T + 4000, mine: false }], [], T, T + 99 * MIN)).toEqual([[T, T + 4000, 2]]);
  // Woken up by a timer in the night: nobody worked on that for ten hours.
  expect(fromTalk([me(0), it(600)], [], T + 600 * MIN, T + 700 * MIN)).toEqual([[T, T + MIN, 2]]);
  expect(fromTalk([me(0), it(5)], [[T + MIN, T + 2 * MIN, 0]], T, T + 99 * MIN)).toEqual([]);
  // Baton was there and saw the question that came of it. The second before that is no work that is known only about.
  expect(fromTalk([me(0)], [[T + 900, T + 9 * MIN, 1]], T + 700, T + 99 * MIN)).toEqual([]);
});

test("the numbers: work is added up, waiting for the owner is not counted twice, and one after the other is not two at once", async () => {
  const a: Piece[] = [
      [0, 10, 0],
      [10, 40, 1],
      [40, 50, 0],
    ],
    b: Piece[] = [
      [5, 10, 0],
      [20, 60, 1],
    ],
    c: Piece[] = [[50, 70, 2]];
  expect(sums([a, b, c])).toEqual({ work: 10 + 10 + 5 + 20, waited: 50, most: 2 });
  expect(sums([])).toEqual({ work: 0, waited: 0, most: 0 });
  expect(
    glue(
      [
        [8000, 9000, 0],
        [100, 2000, 0],
        [2500, 7000, 0],
        [7000, 8000, 1],
      ],
      1000,
    ),
  ).toEqual([
    [1000, 7000, 0],
    [7000, 8000, 1],
    [8000, 9000, 0],
  ]);
});

test("Baton writes down when an agent works and when it waits, exactly, and not for private sessions", async () => {
  const t = Date.now(),
    asks = await start("claude-2", "question about the grid");
  await until(() => S.get(asks)?.pending.length);
  await Bun.sleep(1300);
  await no(asks);
  // This one goes on until it is stopped.
  writeFileSync(
    join(th, ".story.json"),
    JSON.stringify({ "Go on for long": [`do ${JSON.stringify({ name: "Bash", input: {}, out: "" })}`] }),
  );
  const long = await start("claude-1", "Go on for long");
  await until(() => S.get(long)?.status === "working");
  const priv = await call("start", { account: "claude-1", cwd: "", prompt: "hello", private: true });
  await until(() => S.get(priv));
  await Bun.sleep(1200);
  const d = await day(1),
    w = rowOf(d, asks)!.l.find((p) => p[2] === 1)!;
  expect(w[1] - w[0]).toBeGreaterThan(1200);
  expect(w[0]).toBeGreaterThanOrEqual(t);
  expect(d.waited).toBeGreaterThan(1200);
  // Before and after the question it worked, and nothing of that is lost in between.
  const l = rowOf(d, asks)!.l;
  for (let i = 1; i < l.length; i++) expect(l[i][0] - l[i - 1][1]).toBeLessThan(1500);
  // What still goes on ends now.
  expect(S.get(long).status).toBe("working");
  expect(d.at - rowOf(d, long)!.l.at(-1)![1]).toBeLessThan(200);
  expect(d.most).toBeGreaterThan(0);
  await call("interrupt", { uid: long });
  expect(rowOf(d, priv)).toBeUndefined();
  expect(JSON.stringify(d)).not.toContain("Private");
  await call("privateEnd", { uid: priv });
}, 20000);

test("the time before Baton kept a record comes from the files, and says that it is about", async () => {
  const d = await day(),
    main = rowOf(d, `claude-work:${h.main}`)!;
  expect(main.title).toBe("Stability of the drift solver at small time steps");
  expect(main.account).toBe("claude-work");
  expect(main.l.every((p) => p[2] === 2)).toBe(true);
  // Two requests within a quarter of an hour, the last answer a few minutes ago.
  const s = S.get(main.uid);
  expect(main.l.at(-1)![1]).toBe(s.updated);
  expect(main.l[0][0]).toBeGreaterThan(d.at - 40 * MIN);
  // This one worked with a model whose price is not known, so nothing was written down about its use. Its messages tell all the same.
  const cheap = d.list.find((x) => x.title.startsWith("Check the citations"))!;
  expect(cheap.l.length).toBe(1);
  expect(d.at - cheap.l[0][1]).toBeGreaterThan(290 * MIN);
  // What is older than the time that was asked for is not there, and nothing reaches out of it.
  expect(d.list.some((x) => x.title.startsWith("Two-column"))).toBe(false);
  const hour = await day(1);
  expect(hour.list.some((x) => x.title.startsWith("Check the citations"))).toBe(false);
  // Whatever is asked for: four days at most, and a day when it is nothing.
  for (const [ask, get] of [
    [1e9, 96],
    ["x", 24],
    [-5, 1],
  ] as const) {
    const w = await day(ask as number);
    expect((w.at - w.from) / 3600e3).toBe(get);
  }
  for (const x of hour.list) for (const [a, b] of x.l) expect(a >= hour.from && b <= hour.at + 50 && b > a).toBe(true);
}, 15000);

test("it is kept over a new start, and goes with the session when that is deleted", async () => {
  const u = await start("claude-1", "question number two");
  await until(() => S.get(u)?.pending.length);
  await Bun.sleep(1300);
  await restart();
  const kept = rowOf(await day(1), u)!;
  expect(kept.l.some((p) => p[2] === 1 && p[1] - p[0] > 1200)).toBe(true);
  await until(() => S.get(u)?.status === "idle");
  await call("delete", { uids: [u] });
  await until(() => !S.has(u));
  expect(rowOf(await day(1), u)).toBeUndefined();
  const db = new Database(join(data, "baton.db"), { readonly: true });
  expect(db.query("SELECT count(*) n FROM stretches WHERE uid=?").get(u)).toEqual({ n: 0 });
  expect((db.query("SELECT count(*) n FROM stretches").get() as any).n).toBeGreaterThan(0);
  db.close();
}, 30000);
