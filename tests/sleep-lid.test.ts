// The closed Mac stays quiet, and "Safe to close" ends when the owner does not go.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { S, call, down, events, extra, has, idle, restart, start, until, up } from "./harness.ts";
import { leave, of, phase, quick, soon, state, system, told, users, works } from "./sleep-kit.ts";

let hits = 0,
  portal = true;
const net = Bun.serve({
  port: 0,
  fetch: () => {
    hits++;
    if (portal) throw new Error("no answer");
    return new Response("", { status: 404 }); // any answer will do
  },
  error: () => new Response("", { status: 500 }),
});
beforeAll(async () => {
  quick({ BATON_SLEEP_LID_CLOSED: "1", BATON_AWAY: "0", BATON_SLEEP_STAY_MS: "2500" });
  await up();
  await call("prefs", { reserve: {} });
}, 20_000);
afterAll(async () => {
  net.stop(true);
  await down();
});

test("an agent that wakes up by itself in the closed Mac is held, and goes on when it is opened", async () => {
  const a = await start("claude-1", "leaves 900");
  await has(a, "It runs");
  await leave();
  expect(of(a).state).toBe("standby");
  expect(of(a).jobs).toEqual(["The long run"]);
  expect(state().summary).toContain("1 background command stands still");
  await system("sleep");
  await until(() => of(a)?.needsResume, 4000);
  expect(of(a).detail).toContain("held until you are back");
  await idle(a);
  expect(state().phase).toBe("ready");
  await Bun.sleep(300);
  expect((await call("open", { uid: a })).items.some((i: any) => i.text === "I look at the run")).toBe(false);
  await system("wake");
  await phase("returned");
  await soon(async () => (await told(a)).length === 1);
  // Claude Code tells it only once that its command has ended, and that was in the turn that was held.
  expect((await told(a))[0]).toContain("have ended meanwhile");
  expect((await told(a))[0]).toContain("  - The long run");
  await until(() => of(a)?.state === "done");
  await call("sleepDismiss");
}, 20_000);

test("the lid is closed before everybody is done: who still works hears that it need not stop any more", async () => {
  // It neither reads nor ends what it is at before the lid closes, as with a long command.
  const a = await start("claude-1", "long");
  await works(a);
  await call("sleepStart", {});
  await until(() => of(a)?.state === "wrapping");
  await Bun.sleep(100);
  await system("sleep");
  await system("wake");
  await phase("returned");
  await soon(async () => (await told(a)).length);
  const l = await users(a);
  expect(l[1]).toStartWith("[Baton: preparing for sleep]");
  expect(l[2]).toContain("The Mac slept for");
  await call("interrupt", { uid: a });
  await idle(a);
  await call("sleepDismiss");
}, 20_000);

test("opened without a network and closed again: a network that comes in the closed Mac wakes nobody", async () => {
  const a = await start("claude-1", "long");
  await works(a);
  await leave();
  await system("sleep");
  await system("network", { online: false });
  await system("wake");
  await until(() => state()?.phase === "resuming" && state()?.online === false);
  await system("sleep");
  await system("network", { online: true });
  await Bun.sleep(1500);
  expect(state().phase).toBe("resuming");
  expect(await told(a)).toHaveLength(0);
  await system("wake");
  await phase("returned");
  await soon(async () => (await told(a)).length === 1);
  await idle(a);
  await call("sleepDismiss");
}, 20_000);

test("the owner gives work after Safe to close: everybody goes on, and nothing is held back any more", async () => {
  const a = await start("claude-1", "long"),
    b = await start("claude-2", "hello");
  await works(a);
  await has(b, "You said hello");
  await leave();
  await call("trigger", {
    when: { type: "time", at: Date.now() + 300 },
    do: { type: "send", uid: b, text: "my reminder" },
    label: "r",
  });
  await call("send", { uid: b, text: "steerable" });
  await phase("returned", 2000);
  expect(events.some((e) => e.t === "toast" && e.text.startsWith("You are still here"))).toBe(true);
  await soon(async () => (await told(a))[0]?.includes("The user has not left after all"));
  await has(b, "You said my reminder", 9000);
  await call("sleepDismiss");
}, 20_000);

test("or simply stays at the Mac", async () => {
  const a = await start("claude-1", "steerable");
  await works(a);
  await leave();
  await Bun.sleep(1200);
  expect(state().phase).toBe("ready");
  await phase("returned", 4000);
  await soon(async () => (await told(a)).length === 1);
  await idle(a);
  await call("sleepDismiss");
}, 20_000);

test("online is who gets an answer from the other side, not who can look up a name", async () => {
  delete extra.BATON_SLEEP_ONLINE;
  // The certificate of a login page is not the right one; here nobody speaks TLS at all.
  extra.BATON_SLEEP_PROBE = `https://localhost:${net.port}/`;
  await restart();
  const a = await start("claude-1", "steerable");
  await works(a);
  await leave();
  await system("wake");
  await until(() => state()?.phase === "resuming" && state()?.online === false);
  await Bun.sleep(700);
  expect(await told(a)).toHaveLength(0);

  extra.BATON_SLEEP_PROBE = `http://localhost:${net.port}/`;
  portal = false;
  await restart();
  await soon(async () => (await told(a)).length === 1, 9000);
  expect(hits).toBeGreaterThan(0);
  expect((await users(a)).at(-1)).toContain("Baton was closed for");
  await idle(a);
}, 30_000);
