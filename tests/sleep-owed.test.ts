// Nobody is forgotten on the way back: messages that wait, agents that stay paused, connections that break again, and who needs no word at all.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { S, call, down, has, idle, restart, say, start, until, up } from "./harness.ts";
import { BACK, kept, leave, of, phase, quick, soon, state, system, told, users, works } from "./sleep-kit.ts";

beforeAll(async () => {
  quick();
  await up();
  await call("prefs", { reserve: {} });
}, 20_000);
afterAll(down);
const dismiss = () => call("sleepDismiss");
const openedOffline = async () => {
  await system("sleep");
  await system("network", { online: false });
  await system("wake");
  await until(() => state()?.phase === "resuming" && state()?.online === false);
};

test("a message that cannot be sent on the way back still waits, and arrives after the unfinished turn", async () => {
  const a = await start("claude-1", "long");
  await works(a);
  await call("send", { uid: a, text: "precious message", mode: "queue" });
  await until(() => S.get(a)?.queue?.length === 1);
  await leave();
  await call("prefs", { reserve: { "claude-1": { week: 0, five: 99 } } });
  await call("sleepResumeNow");
  expect(of(a).state).toBe("error");
  expect(of(a).detail).toContain("Needs your yes");
  expect(state().summary).toContain("1 failed");
  expect((await call("open", { uid: a })).session?.queue ?? S.get(a).queue).toHaveLength(1);

  await call("prefs", { reserve: {} });
  await call("sleepResumeNow");
  await has(a, "You said precious message");
  const l = await users(a);
  expect(l.findIndex((t) => t.startsWith(BACK))).toBeGreaterThan(0);
  expect(l.at(-1)).toBe("precious message");
  await dismiss();

  // The same without an unfinished turn: only the message waits.
  const b = await start("claude-2", "steerable done");
  await works(b);
  await call("send", { uid: b, text: "and then this", mode: "queue" });
  await leave();
  await call("prefs", { reserve: { "claude-2": { week: 0, five: 99 } } });
  await call("sleepResumeNow");
  expect(of(b).state).toBe("error");
  await call("prefs", { reserve: {} });
  await call("sleepResumeNow");
  await has(b, "You said and then this");
  expect(await told(b)).toHaveLength(0);
  await dismiss();
}, 30_000);

test("left paused is not forgotten: not by the report, not by a new start of Baton, not by the next departure", async () => {
  const a = await start("claude-1", "long");
  await works(a);
  await leave();
  await openedOffline();
  const st = await call("sleepCancel");
  expect(st.phase).toBe("returned");
  expect(of(a).state).toBe("paused");
  expect(st.summary).toContain("1 still paused");
  // The list of what waits for the owner says it too, for as long as the report is there.
  const waits = async () => ((await call("todo")) as any[]).filter((x) => x.kind === "stuck").map((x) => [x.uid, x.text.slice(0, 32)]);
  expect(await waits()).toEqual([[a, "Let it go on: it is still paused"]]);
  expect((await dismiss()).items.find((i: any) => i.uid === a)?.state).toBe("paused");
  expect(kept().owed.map((e: any) => e.uid)).toEqual([a]);
  expect(await waits()).toEqual([]);

  await restart();
  expect((await call("sleepLook")).phase).toBe("awake");
  await Bun.sleep(600);
  expect(await told(a)).toHaveLength(0); // the owner had said: not now

  // The next departure takes it along, also one that begins while the network is still away.
  await leave();
  expect(of(a).needsResume).toBe(true);
  await openedOffline();
  await leave();
  expect(of(a).needsResume).toBe(true);
  await system("sleep");
  await system("network", { online: true });
  await system("wake");
  await phase("returned");
  await soon(async () => (await told(a)).length === 1);
  await until(() => of(a)?.state === "done");
  expect(state().summary).toContain("1 finished");
  await dismiss();
  expect(kept()).toBeNull();
}, 30_000);

test("I'm back brings back what was left paused", async () => {
  const a = await start("claude-2", "long");
  await works(a);
  await leave();
  await openedOffline();
  await call("sleepCancel");
  await dismiss();
  await system("network", { online: true });
  await call("sleepResumeNow");
  await soon(async () => (await told(a)).length === 1);
  await idle(a);
  await dismiss();
}, 20_000);

test("who is finished is not told to go on; who only wrapped up is, and hears what has happened", async () => {
  const done = await start("claude-1", "steerable done"),
    open = await start("claude-2", "steerable"),
    stopped = await start("claude-2", "long");
  await Promise.all([done, open, stopped].map(works));
  await call("sleepStart", {});
  await call("interrupt", { uid: stopped });
  await phase("ready");
  expect(of(done).detail).toBe("Finished — nothing left to do");
  expect(of(done).needsResume).toBe(false);
  expect(of(open).needsResume).toBe(true);
  expect(of(stopped)?.needsResume ?? false).toBe(false); // the owner's Stop counts here as well
  await system("sleep");
  await Bun.sleep(100);
  await system("wake");
  await phase("returned");
  const m = await soon(async () => (await told(open))[0]);
  expect(m).toContain("The Mac slept for");
  expect(m).toContain("If everything was finished already");
  await until(() => of(open)?.state === "done");
  expect(await told(done)).toHaveLength(0);
  expect(await told(stopped)).toHaveLength(0);
  await dismiss();

  // It did not sleep: then it does not say so.
  await call("send", { uid: open, text: "steerable" });
  await works(open);
  await leave();
  await call("sleepResumeNow");
  await soon(async () => (await told(open)).at(-1)?.includes("The user has not left after all"));
  await idle(open);
  await dismiss();
}, 30_000);

test("early in a countdown: who has ended because of it goes on when it is called off or over", async () => {
  const a = await start("claude-1", "near long");
  await works(a);
  await call("sleepCountdown", { minutes: 15 });
  await idle(a); // by itself, after it has heard of the departure
  await until(() => of(a)?.state === "ready");
  expect(of(a).needsResume).toBe(true);
  await call("sleepCancel");
  await soon(async () => (await told(a)).length === 1);
  await phase("returned");
  await idle(a);
  await dismiss();
}, 20_000);

test("a connection that breaks again right after the way back is tried again, and the report says what became of it", async () => {
  const a = await start("claude-1", "flaky 2");
  await has(a, "You said flaky 2");
  await call("send", { uid: a, text: "steerable" });
  await works(a);
  await leave();
  await system("sleep");
  await system("wake");
  await soon(async () => (await told(a)).length === 3, 9000);
  await until(() => of(a)?.state === "done");
  expect((await told(a))[1]).toContain("cut off in the middle");
  await phase("returned");
  await dismiss();

  // More often than that it is the owner's turn.
  await call("send", { uid: a, text: "flaky 4" });
  await has(a, "You said flaky 4");
  await call("send", { uid: a, text: "steerable" });
  await works(a);
  await leave();
  await system("wake");
  await until(() => state()?.phase === "returned" && of(a)?.state === "error", 9000);
  expect(of(a).detail).toContain("ECONNRESET");
  expect(state().summary).toContain("1 failed");
  await call("sleepResumeNow");
  await until(() => state()?.phase === "returned" && of(a)?.state === "done", 9000);
  await dismiss();
}, 30_000);

test("a timer that has rung is not told of again, one that could not ring is", async () => {
  const rang = await start("claude-1", "timer in 1"),
    missed = await start("claude-2", "timer in 4");
  await has(rang, "Timer armed");
  await has(missed, "Timer armed");
  await Bun.sleep(6200 - 100); // both are over, and one of them has worked since
  await say(rang, "hello");
  await Bun.sleep(1000); // the reader of the records waits a moment
  const before = await users(rang);
  await call("sleepResumeNow");
  await soon(async () => (await users(missed)).some((t) => t.startsWith("[Baton: overdue reminder")));
  await Bun.sleep(300);
  expect(await users(rang)).toEqual(before);
  await idle(missed);
  await dismiss();
}, 30_000);

test("Back within the hour: nothing is summarized, and the sheet says until when that is good", async () => {
  const a = await start("claude-2", "hold 400000");
  await has(a, "You said hold 400000");
  await until(() => S.get(a)?.ctxUsed >= 200_000);
  const seen = await call("sleepLook", { short: true });
  expect(seen.items.find((i: any) => i.uid === a).detail).toContain("its cache lasts until");
  await leave({ short: true });
  expect(state().short).toBe(true);
  expect(S.get(a).ctxUsed).toBeGreaterThan(390_000);
  expect(of(a).compacted).toBeUndefined();
  await call("sleepResumeNow");
  await dismiss();
  expect((await call("sleepLook")).items.find((i: any) => i.uid === a).state).toBe("compacting");
}, 20_000);
