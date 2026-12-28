// "Quit Baton when ready" ends the processes of the agents. Their questions, commands and timers are not lost with them.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { S, call, data, down, has, idle, restart, start, until, up } from "./harness.ts";
import { kept, leave, of, phase, quick, soon, state, told, users, works } from "./sleep-kit.ts";

beforeAll(async () => {
  quick();
  await up();
  await call("prefs", { reserve: {} });
}, 20_000);
afterAll(down);

test("after the next start a lost question is asked again, ended commands are looked at, and timers still ring", async () => {
  const asks = await start("claude-1", "run it"),
    runs = await start("claude-1", "leaves 600000"),
    rings = await start("claude-2", "timer in 9"),
    calm = await start("claude-2", "hello");
  await until(() => S.get(asks)?.status === "waiting");
  await has(runs, "It runs");
  await has(rings, "Timer armed");
  await has(calm, "You said hello");
  await until(() => S.get(rings)?.timers?.length);
  const due = S.get(rings).timers[0].at;

  await leave({ quitAfter: true });
  expect(state().summary).toContain("1 waiting for you");
  expect(state().summary).toContain("1 background command ends");
  expect(of(rings).timers).toHaveLength(1);
  expect(of(calm)).toBeUndefined();
  await Bun.sleep(1200);
  await restart();
  await phase("returned");

  const q = await soon(async () => (await told(asks))[0]);
  expect(q).toContain("Baton was closed for");
  expect(q).toContain("echo hi");
  expect(q).toContain("Nothing was approved");
  const c = await soon(async () => (await told(runs))[0]);
  expect(c).toContain("have ended with your process");
  expect(c).toContain("The long run");
  expect(await told(rings)).toHaveLength(0);
  expect(await users(calm)).toEqual(["hello"]);

  // Baton keeps the timer, also over one more start, and tells its agent when it is due. Not before, and once.
  expect(kept().orphans.map((t: any) => t.uid)).toEqual([rings]);
  await call("sleepDismiss");
  await restart();
  expect(kept().orphans).toHaveLength(1);
  expect(Date.now()).toBeLessThan(due);
  expect(await users(rings)).toHaveLength(1);
  const m = await soon(async () => (await users(rings))[1], 12_000);
  expect(Date.now()).toBeGreaterThanOrEqual(due);
  expect(m).toContain("[Baton: overdue reminder");
  expect(m).toContain("ended with your earlier process");
  await soon(async () => kept() === null);
  await Bun.sleep(500);
  expect(await users(rings)).toHaveLength(2);
}, 45_000);

test("a departure that Baton 4.1.0 has written down is taken up by the version after it", async () => {
  await soon(async () => (await call("sleepDismiss")).phase === "awake");
  const a = await start("claude-1", "long");
  await works(a);
  await leave();
  const { v, items, ...old } = kept();
  expect(v).toBe(2);
  const db = new Database(join(data, "baton.db"));
  db.query("UPDATE kv SET v=? WHERE k='sleep'").run(
    JSON.stringify({
      ...old,
      items: items.map(({ uid, title, account, state, wasWorking, needsResume, detail }: any) => ({
        uid,
        title,
        account,
        state,
        wasWorking,
        needsResume,
        detail,
      })),
    }),
  );
  db.close();
  await restart();
  await soon(async () => (await told(a)).length === 1, 9000);
  await idle(a);
}, 30_000);
