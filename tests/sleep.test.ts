// Prepare for sleep ("I'm leaving"), countdown mode, parallel compaction (Claude + Codex),
// wake + network-gated auto-resume, missed reminders & overdue timers, unplanned recovery, and reboot persistence.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { allowed } from "../core/remote.ts";
import { codexLog, codexOn } from "./fake-codex.ts";
import {
  S,
  TOKEN,
  call,
  data,
  down,
  events,
  extra,
  has,
  home,
  idle,
  items,
  portOf,
  restart,
  say,
  start,
  th,
  until,
  up,
} from "./harness.ts";

const users = async (u: string) => (await items(u)).filter((i) => i.k === "user").map((i) => i.text as string);
const waitFor = async <T>(f: () => Promise<T>, ms = 10_000): Promise<NonNullable<T>> => {
  const t = Date.now();
  for (;;) {
    const r = await f();
    if (r) return r as NonNullable<T>;
    if (Date.now() - t > ms) throw new Error("timeout: " + f.toString().slice(0, 120));
    await Bun.sleep(25);
  }
};
const sleepState = () => events.filter((e) => e.t === "sleep").at(-1)?.state;
const readKvSleep = () => {
  const db = new Database(join(data, "baton.db"), { readonly: true });
  try {
    const r = db.query("SELECT v FROM kv WHERE k='sleep'").get() as any;
    return r ? JSON.parse(r.v) : null;
  } finally {
    db.close();
  }
};

beforeAll(async () => {
  codexOn(home, data);
  // Give Codex headroom in the synthetic home (default home.ts sets weekly usedPercent: 99).
  writeFileSync(
    join(home, "Library/Application Support/AIQuotaBar/openai-rate-limits.json"),
    JSON.stringify({
      capturedAt: new Date(Date.now() - 60_000).toISOString(),
      planType: "plus",
      primary: { usedPercent: 10, resetsAt: new Date(Date.now() + 5 * 3600e3).toISOString(), windowDurationMins: 300 },
      secondary: { usedPercent: 10, resetsAt: new Date(Date.now() + 80 * 3600e3).toISOString(), windowDurationMins: 10080 },
    }),
  );
  Bun.spawnSync(["git", "init", "-q"], { cwd: th });
  Object.assign(extra, {
    BATON_SLEEP_WRAP_MS: "500",
    BATON_SLEEP_ACP_WRAP_MS: "300",
    BATON_SLEEP_LEAD_MS: "700",
    BATON_SLEEP_TICK_MS: "150",
    BATON_SLEEP_SETTLE_MS: "80",
    BATON_SLEEP_TIMER_GRACE_MS: "120",
    BATON_SLEEP_ONLINE: "1",
    BATON_SLEEP_LID_CLOSED: "0",
    BATON_GRACE: "400",
  });
  await up();
  await call("prefs", { reserve: {} });
}, 20_000);
afterAll(down);

test("I'm leaving: wraps up, compacts Claude & Codex in parallel, keeps queue & waiting card, keeps private out of db, resumes once online", async () => {
  // 1. Working large steerable Claude session
  const clSteer = await start("claude-1", "hold 400000");
  await has(clSteer, "You said hold 400000");
  await call("send", { uid: clSteer, text: "steerable" });
  await until(() => S.get(clSteer)?.status === "working");

  // 2. Idle large warm Claude session
  const clIdle = await start("claude-2", "hold 500000");
  await has(clIdle, "You said hold 500000");

  // 3. Idle large warm Codex session
  const cxIdle = await start("openai-plus", "hold 300000");
  await has(cxIdle, "You said hold 300000");
  await until(() => (S.get(cxIdle)?.ctxUsed || 0) >= 200_000);

  // 4. Working unsteerable-until-timeout Claude with a queued message
  const clLong = await start("claude-1", "long");
  await until(() => S.get(clLong)?.status === "working");
  await call("send", { uid: clLong, text: "queued after sleep", mode: "queue" });
  await until(() => (S.get(clLong)?.queue?.length || 0) === 1);

  // 5. Session waiting on a permission card (must NEVER be auto-approved)
  const clWait = await start("claude-1", "run it");
  await until(() => S.get(clWait)?.status === "waiting");

  // 6. Working private session (must stay alive in memory and NEVER touch baton.db)
  const priv = await start("claude-1", "steerable", { private: true });
  await until(() => S.get(priv)?.status === "working");

  // Trigger "I'm leaving now"
  await call("sleepStart", {});
  await until(() => sleepState()?.phase === "ready", 12_000);

  const st = sleepState();
  // Working & idle large Claude + Codex all compacted in parallel
  expect(S.get(clSteer).ctxUsed).toBeLessThan(100_000);
  expect(S.get(clIdle).ctxUsed).toBeLessThan(100_000);
  expect(S.get(cxIdle).ctxUsed).toBeLessThan(100_000);
  expect(codexLog(home)).toContain("compacted ");
  expect(st.items.find((x: any) => x.uid === clSteer)?.compacted).toBe(true);
  expect(st.items.find((x: any) => x.uid === clIdle)?.compacted).toBe(true);
  expect(st.items.find((x: any) => x.uid === cxIdle)?.compacted).toBe(true);

  // Permission card was NOT auto-approved
  expect(S.get(clWait).status).toBe("waiting");
  expect(st.items.find((x: any) => x.uid === clWait)?.state).toBe("waiting");

  // Queued message on clLong was preserved (not wiped by pauseForSleep)
  expect(S.get(clLong).queue.length).toBe(1);

  // Private session wrapped up cleanly, is in live state, and NEVER touches baton.db
  expect(st.items.find((x: any) => x.uid === priv)?.state).toBe("ready");
  const persisted = readKvSleep();
  expect(persisted?.phase).toBe("ready");
  expect(JSON.stringify(persisted)).not.toContain(priv);

  // Simulate lid-close sleep, then wake while OFFLINE first
  await call("systemEvent", { kind: "sleep" });
  await call("systemEvent", { kind: "network", online: false });
  await call("systemEvent", { kind: "wake" });
  await until(() => sleepState()?.phase === "resuming" && sleepState()?.online === false);
  await Bun.sleep(180);
  // While offline, nothing resumes yet
  expect(S.get(clLong).queue.length).toBe(1);

  // Network comes back online -> paused sessions resume automatically and enter persistent "returned" report!
  await call("systemEvent", { kind: "network", online: true });
  await until(() => sleepState()?.phase === "returned", 12_000);
  expect(readKvSleep()).toBeNull();

  // Compacted clSteer resumed IN-PLACE (no new-session handoff needed)
  await waitFor(async () => (await users(clSteer)).some((t) => t.startsWith("[Baton: back from sleep]")));
  expect(S.get(clSteer).next).toBeUndefined();

  // clLong received its preserved queued message
  await has(clLong, "You said queued after sleep");

  // Private session resumed in-place
  await waitFor(async () => (await users(priv)).some((t) => t.startsWith("[Baton: back from sleep]")));
  await idle(priv);

  // Dismissing the post-wake report returns to awake cleanly
  const dismissed = await call("sleepDismiss");
  expect(dismissed.phase).toBe("awake");

  // Cleanup waiting & private session for subsequent tests (deny permission card cleanly)
  const askId = S.get(clWait)?.pending?.[0]?.id;
  if (askId) await call("answer", { uid: clWait, id: askId, answer: { choice: "deny" } });
  await idle(clWait);
  await call("privateEnd", { uid: priv });
  expect(readKvSleep()).toBeNull();
}, 30_000);

test("Leaving in X min countdown compacts idle large sessions immediately, warns working agents, and auto-prepares before departure", async () => {
  const clIdle = await start("claude-2", "hold 450000");
  await has(clIdle, "You said hold 450000");
  const clWork = await start("claude-1", "steerable");
  await until(() => S.get(clWork)?.status === "working");

  // Start countdown ~1.6s ahead (BATON_SLEEP_LEAD_MS = 700ms -> transitions to preparing after ~900ms)
  const target = Date.now() + 1600;
  const st0 = await call("sleepCountdown", { leaveAt: target });
  expect(st0.phase).toBe("countdown");

  // Idle large session compacts right away during countdown
  await until(() => S.get(clIdle)?.ctxUsed < 100_000, 6000);
  // Working session received departure-time notice
  await waitFor(async () => (await users(clWork)).some((t) => t.startsWith("[Baton: leaving at ")));

  // Auto-transitions to preparing and reaches ready before departure
  await until(() => sleepState()?.phase === "ready", 8000);
  await call("sleepResumeNow");
  await until(() => sleepState()?.phase === "returned", 8000);
  await call("sleepDismiss");
  await idle(clWork);
}, 25_000);

test("Missed one-shot reminder fires on wake and overdue agent timer nudges idle session", async () => {
  const sRem = await start("claude-1", "hello");
  await has(sRem, "You said hello");

  // A session with a timer of its own that comes due while the Mac sleeps
  const sTimer = await start("claude-2", "timer in 3");
  await has(sTimer, "Timer armed");
  await Bun.sleep(1100); // wait for jsonl indexer (900ms debounce)

  // Schedule a one-shot reminder due in 300ms, then enter sleep immediately so it comes due during sleep
  await call("trigger", {
    when: { type: "time", at: Date.now() + 300 },
    do: { type: "send", uid: sRem, text: "reminder after wake" },
    label: "After wake reminder",
  });

  await call("sleepStart", {});
  await until(() => sleepState()?.phase === "ready");
  await Bun.sleep(1900); // both are now past due while held in sleep

  // Reminder must NOT have fired yet while asleep
  expect((await users(sRem)).includes("reminder after wake")).toBe(false);

  await call("systemEvent", { kind: "sleep" });
  await call("systemEvent", { kind: "wake" });
  await until(() => sleepState()?.phase === "returned", 10_000);
  await call("sleepDismiss");

  // One-shot reminder fired automatically on wake
  await has(sRem, "You said reminder after wake");
  // Overdue internal timer nudged the idle session
  await waitFor(
    async () => (await users(sTimer)).some((t) => t.startsWith("[Baton: overdue reminder from while the Mac was asleep]")),
    8000,
  );
  await idle(sTimer);
}, 25_000);

test("Unplanned sleep drop auto-recovers active turn on wake, while explicit Stop is never auto-resumed", async () => {
  const sDrop = await start("claude-1", "neterr");
  await until(() => S.get(sDrop)?.status === "working");
  // Simulate unexpected sleep/wake right as network error occurs
  await call("systemEvent", { kind: "sleep" });
  await call("systemEvent", { kind: "wake" });

  // Auto-recovered once back online
  await waitFor(async () => (await users(sDrop)).some((t) => t.startsWith("[Baton: back from sleep]")), 10_000);
  await idle(sDrop);

  // Explicit user Stop must NOT trigger unplanned recovery
  const sStop = await start("claude-1", "long");
  await until(() => S.get(sStop)?.status === "working");
  await call("interrupt", { uid: sStop });
  await idle(sStop);
  await Bun.sleep(300);
  expect((await users(sStop)).some((t) => t.startsWith("[Baton: back from sleep]"))).toBe(false);
}, 20_000);

test("Persisted resume manifest survives a Baton restart (shutdown / quit-after) and auto-resumes on next boot", async () => {
  const sBoot = await start("claude-1", "steerable");
  await until(() => S.get(sBoot)?.status === "working");
  await call("sleepStart", {});
  await until(() => sleepState()?.phase === "ready", 8000);

  // Restart core completely (as after shutdown or quit-after)
  await restart();

  await waitFor(async () => (await users(sBoot)).some((t) => t.startsWith("[Baton: back from sleep]")), 12_000);
  await waitFor(async () => (await call("sleepLook")).phase === "returned", 8000);
  await call("sleepDismiss");
  await idle(sBoot);
}, 25_000);

test("sleepStopOne and sleepSkipWrap pause working turns immediately, and sleepCancel from countdown returns to awake", async () => {
  const s1 = await start("claude-1", "long");
  const s2 = await start("claude-2", "long");
  await until(() => S.get(s1)?.status === "working" && S.get(s2)?.status === "working");

  // Start a far-out countdown, then cancel it cleanly
  const c = await call("sleepCountdown", { minutes: 15 });
  expect(c.phase).toBe("countdown");
  const back = await call("sleepCancel");
  expect(back.phase).toBe("awake");

  // Start preparing, stop s1 individually, then skip remaining wrap-up
  await call("sleepStart", {});
  await until(() => sleepState()?.phase === "preparing");
  await call("sleepStopOne", { uid: s1 });
  await idle(s1);
  await call("sleepSkipWrap", {});
  await until(() => sleepState()?.phase === "ready", 8000);
  await idle(s2);

  await call("sleepResumeNow");
  await until(() => sleepState()?.phase === "returned", 8000);
  await call("sleepDismiss");
  await idle(s1);
  await idle(s2);
}, 25_000);

test("Uncompacted large session whose cache expires during sleep recovers via anew.ts handoff instead of re-reading", async () => {
  extra.BATON_TTL = "2000";
  writeFileSync(join(home, "ttl.json"), JSON.stringify({ main: 2000, helper: 333 }));
  await restart();
  await call("prefs", { shrink: false, reserve: {} });

  const sBig = await start("claude-1", "hold 500000");
  await has(sBig, "You said hold 500000");
  await call("send", { uid: sBig, text: "neterr" });
  await until(() => S.get(sBig)?.status === "working");

  // Simulate unplanned sleep while offline until the 2s cache expires
  await call("systemEvent", { kind: "sleep" });
  await call("systemEvent", { kind: "network", online: false });
  await call("systemEvent", { kind: "wake" });
  await until(() => S.get(sBig)?.warm && S.get(sBig).warm < Date.now(), 6000);

  // Come back online -> pass() routes through carryOn() to a fresh session (S.get(sBig).next)
  await call("systemEvent", { kind: "network", online: true });
  const nextUid = await until(() => S.get(sBig)?.next, 12_000);
  expect(typeof nextUid).toBe("string");
  await until(() => sleepState()?.phase === "returned", 8000);
  await call("sleepDismiss");
  await idle(nextUid);
  delete extra.BATON_TTL;
}, 25_000);

test("DarkWakes (lid closed or shell connected) never cancel ready state prematurely; I'm back works even from awake", async () => {
  // 1. Simulate lid-closed DarkWake clock jumps (dt ~250ms > JUMP_MS 120ms): ready MUST persist!
  extra.BATON_SLEEP_JUMP_MS = "120";
  extra.BATON_SLEEP_TICK_MS = "250";
  extra.BATON_SLEEP_LID_CLOSED = "1";
  await restart();
  await call("prefs", { reserve: {} });

  const sHold = await start("claude-1", "steerable");
  await until(() => S.get(sHold)?.status === "working");
  await call("sleepStart", {});
  await until(() => sleepState()?.phase === "ready", 8000);
  await Bun.sleep(650); // multiple DarkWake clock jumps while lid is closed
  expect((await call("sleepLook")).phase).toBe("ready");

  // 2. When the Mac shell is connected (even with lid open), clock jumps are ignored in favor of shell FullWake!
  extra.BATON_SLEEP_LID_CLOSED = "0";
  await restart();
  await call("prefs", { reserve: {} });
  // Wait for boot resume of sHold to finish, then dismiss
  await waitFor(async () => (await call("sleepLook")).phase === "returned", 8000);
  await call("sleepDismiss");
  await idle(sHold);

  const shellWs = new WebSocket(`ws://127.0.0.1:${portOf()}/ws`, { headers: { "x-baton-token": TOKEN } } as any);
  await new Promise((ok) => (shellWs.onopen = ok));
  shellWs.send(JSON.stringify({ id: 1, m: "hello", p: { kind: "shell" } }));
  await new Promise((ok) => (shellWs.onmessage = ok));

  await call("send", { uid: sHold, text: "steerable" });
  await until(() => S.get(sHold)?.status === "working");
  await call("sleepStart", {});
  await until(() => sleepState()?.phase === "ready", 8000);
  await Bun.sleep(650); // multiple clock jumps while shell connected -> ignored!
  expect((await call("sleepLook")).phase).toBe("ready");

  // Real shell FullWake transitions to returned and resumes sHold
  await call("systemEvent", { kind: "wake" });
  await until(() => sleepState()?.phase === "returned", 8000);
  shellWs.close();
  await call("sleepDismiss");
  await idle(sHold);

  // 3. Explicit "I'm back" from awake recovers a disconnect-errored session without double-messaging an already-working one
  delete extra.BATON_SLEEP_JUMP_MS;
  extra.BATON_SLEEP_LID_CLOSED = "0";
  await restart();
  await call("prefs", { reserve: {} });

  const sErr = await start("claude-1", "neterr");
  await until(() => S.get(sErr)?.status === "working", 5000);
  await idle(sErr); // neterr turn ended with ECONNRESET -> session is now idle with recorded disconnect error
  const sActive = await start("claude-2", "long");
  await until(() => S.get(sActive)?.status === "working");
  const activeBefore = (await users(sActive)).length;

  const back = await call("sleepResumeNow");
  expect(back.phase).toBe("returned");
  await waitFor(async () => (await users(sErr)).some((t) => t.startsWith("[Baton: back from sleep]")), 8000);
  await idle(sErr);
  // Already-working session was listed as active and NOT double-messaged
  expect(back.items.find((x: any) => x.uid === sActive)?.detail).toBe("Already working");
  expect((await users(sActive)).length).toBe(activeBefore);

  // Calling I'm back a second time from returned is safe & idempotent
  const errMsgsBefore = (await users(sErr)).length;
  const back2 = await call("sleepResumeNow");
  expect(back2.phase).toBe("returned");
  expect((await users(sErr)).length).toBe(errMsgsBefore);

  await call("interrupt", { uid: sActive });
  await idle(sActive);
  await call("sleepDismiss");
}, 35_000);

test("Phones cannot call sleep controls or spoof system sleep/wake events", () => {
  const phoneCalls = allowed();
  for (const m of [
    "sleepLook",
    "sleepStart",
    "sleepCountdown",
    "sleepCancel",
    "sleepStopOne",
    "sleepSkipWrap",
    "sleepResumeNow",
    "sleepDismiss",
    "systemEvent",
  ])
    expect(phoneCalls).not.toContain(m);
});
