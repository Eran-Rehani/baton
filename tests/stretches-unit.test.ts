// The record of who worked when: what becomes a row and what does not, and that nothing else suffers when it cannot be written.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "baton-stretches-"));
process.env.BATON_DATA = root;
const dbm = await import("../core/db.ts"),
  { erase, keep, saw, since, tidy } = await import("../core/stretches.ts");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const DAY = 86400_000,
  rows = () => dbm.db.query("SELECT uid,till-at ms,wait FROM stretches ORDER BY at").all() as { uid: string; ms: number; wait: number }[],
  be = (uid: string, status: any, ago = 0, more = {}) => saw({ uid, status, since: Date.now() - ago, ...more }),
  /** About so many seconds. */ s = (n: number) => Math.round(n / 1000);
beforeEach(() => {
  dbm.openDb(":memory:");
  keep(() => false, true); // forgets what the test before has left open
});

test("work and waiting are told apart, and what is over in a moment is no stretch", () => {
  be("a", "working", 9000);
  be("a", "waiting");
  be("a", "waiting", 5000); // another question of the same agent changes nothing
  expect(rows().map((r) => [r.uid, s(r.ms), r.wait])).toEqual([["a", 9, 0]]);
  be("a", "working");
  be("a", "idle");
  expect(rows().length).toBe(1);
  be("a", "idle");
  be("b", "error", 9000);
  expect(rows().length).toBe(1);
});

test("starting is work already, private sessions are never written down, and a deleted one is gone", () => {
  be("a", "starting", 4000);
  be("a", "working");
  be("p", "working", 9000, { private: true });
  be("p", "idle", 0, { private: true });
  keep(() => true, true);
  expect(rows().map((r) => [r.uid, s(r.ms)])).toEqual([["a", 4]]);
  expect(since(0).map((x) => x.uid)).toEqual(["a"]);
  erase("a");
  expect([rows(), since(0)]).toEqual([[], []]);
});

test("what goes on is written down as well, in one row that grows, and only for sessions that there still are", () => {
  be("a", "working", 60_000);
  be("gone", "working", 60_000);
  keep((u) => u === "a", true);
  keep((u) => u === "a", true);
  expect(rows().map((r) => [r.uid, s(r.ms)])).toEqual([["a", 60]]);
  // Not more often than once a minute, unless it has to be.
  be("b", "working", 5000);
  keep(() => true);
  expect(rows().length).toBe(1);
});

test("after two weeks it is forgotten", () => {
  const put = dbm.db.query("INSERT INTO stretches VALUES(?,?,?,0)"),
    t = Date.now();
  put.run("old", t - 16 * DAY, t - 15.5 * DAY);
  put.run("new", t - 16 * DAY, t - 14 * DAY);
  tidy();
  expect(rows().map((r) => r.uid)).toEqual(["new"]);
});

test("when it cannot be written, that stands in the log and nothing else happens", () => {
  dbm.db.run("DROP TABLE stretches");
  be("a", "working", 9000);
  expect(() => be("a", "idle")).not.toThrow();
  be("b", "working", 9000);
  expect(() => keep(() => true, true)).not.toThrow();
  expect(() => erase("b")).not.toThrow();
  expect(() => tidy()).not.toThrow();
  // One line each: the end of the first, the second still going on, the third taken out, the clearing up.
  const said = readFileSync(join(root, "logs/core.log"), "utf8").match(/^\S+ stretches .*no such table/gm);
  expect(said?.length).toBe(4);
});
