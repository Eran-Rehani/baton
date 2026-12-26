// What a deleted session has used stays in the books: once, also when it comes back, and also when the index is made anew.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "baton-bin-"));
process.env.BATON_DATA = root;
const dbm = await import("../core/db.ts"),
  { forgetUse, keepUse } = await import("../core/claude-index.ts");
afterAll(() => rmSync(root, { recursive: true, force: true }));
const U = "claude-1:a",
  q = (s: string, ...p: any[]) => dbm.db.query(s).all(...p) as any[],
  add = (src: string, uid = U, tokens = 100) => {
    dbm.db.query("INSERT INTO usage VALUES(?,?,'2026-12-24','opus',?,0,0,0,1,1)").run(src, uid, tokens);
    dbm.db.query("INSERT INTO files VALUES(?,?,0,1,1,1,'{}')").run(src, uid);
    dbm.db.query("INSERT INTO spend VALUES(?,'claude-1',5,1)").run(src);
    dbm.db.query("INSERT INTO seen VALUES(?,?)").run(`m-${src}`, src);
  },
  all = () => q("SELECT sum(tin) n FROM usage")[0].n;
beforeEach(() => dbm.openDb(":memory:"));

test("its rows lose their files, those of others stay as they are", () => {
  add("/p/a.jsonl");
  add("/p/a/subagents/x.jsonl", U, 20);
  add("/p/b.jsonl", "claude-1:b", 7);
  dbm.db.query("INSERT INTO usage VALUES('oc:s','claude-1:a','2026-12-23','x',3,0,0,0,0,1)").run(); // without a file, as OpenCode has it
  keepUse(U);
  expect(all()).toBe(130);
  expect(q("SELECT src FROM usage ORDER BY src").map((r) => r.src)).toEqual([
    "/p/b.jsonl",
    "gone:/p/a.jsonl",
    "gone:/p/a/subagents/x.jsonl",
    "gone:oc:s",
  ]);
  expect(q("SELECT path FROM files").map((r) => r.path)).toEqual(["/p/b.jsonl"]);
  // An answer that was counted there is not counted once more in a branch of the conversation.
  expect(q("SELECT src FROM seen WHERE mid='m-/p/a.jsonl'")).toEqual([{ src: "gone:/p/a.jsonl" }]);
  expect(q("SELECT count(*) n FROM spend WHERE account='claude-1'")[0].n).toBe(3);
  keepUse(U); // twice does no harm
  expect(all()).toBe(130);
  // It comes back: its files are counted anew, so the old rows go.
  forgetUse(U);
  expect(all()).toBe(7);
  expect(q("SELECT src FROM seen").map((r) => r.src)).toEqual(["/p/b.jsonl"]);
});
test("a new form of the index is made from the files, and what is in no file any more is taken along", () => {
  const f = join(root, "x.db");
  dbm.openDb(f);
  add("/p/a.jsonl");
  add("/p/b.jsonl", "claude-1:b", 7);
  keepUse(U);
  dbm.db.run("PRAGMA user_version=1");
  dbm.db.close();
  dbm.openDb(f);
  expect(q("SELECT src,tin FROM usage")).toEqual([{ src: "gone:/p/a.jsonl", tin: 100 }]);
  expect(q("SELECT src FROM seen")).toEqual([{ src: "gone:/p/a.jsonl" }]);
  expect(q("SELECT src FROM spend")).toEqual([{ src: "gone:/p/a.jsonl" }]);
  expect(q("SELECT * FROM files")).toEqual([]);
  dbm.db.close();
});
