// Going on after a long pause without reading huge conversations again. The scripted agent counts like the provider: from the cache while that
// lives, at the full price after it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { S, call, down, data, has, idle, items, restart, say, start, th, until } from "./harness.ts";
import { AGAIN, HELPERS, MAIN, begin, limit, list, long, meter, native, next, notes, of, users, wrote } from "./long-kit.ts";

beforeAll(begin, 15_000);
afterAll(down);

test("24 December again: five long conversations, a limit, a long wait, and nobody there", async () => {
  // The same story three times, each with its own account: as it goes now; with a short main conversation; and as it went that day.
  const now_ = async () => {
      const u = await long("claude-work", MAIN, HELPERS, { model: "opus", effort: "high", access: "edits" });
      await call("rename", { uid: u, title: "Drift solver" });
      await say(u, "Never touch the reference run");
      await call("pin", { uid: u, v: true });
      writeFileSync(join(th, "half-done.py"), "x = 1\n");
      const t = await limit(u, 5),
        since = Date.now();
      await call("trigger", { when: { type: "session", uid: u }, do: { type: "send", uid: u, text: "after it" }, label: "after it" });
      return { u, t, since, n: await next(u) };
    },
    small = async () => {
      const u = await long("claude-1", 50_000, [824_110, 40_000]);
      await limit(u, 5);
      const since = Date.now();
      await until(async () => (await users(u)).length > 3 && S.get(u)?.status === "idle", 15_000);
      return { u, since };
    },
    then = async () => {
      const u = await long("claude-2", MAIN, HELPERS),
        t = await limit(u, 5),
        since = Date.now();
      await call("prefs", {}); // nothing changes for the others
      await call("setWay", { id: t.id, way: "here" });
      await until(() => of(u, since).length > 0, 15_000);
      await idle(u);
      return { u, since };
    },
    [a, b, c] = await Promise.all([now_(), small(), then()]);

  // Now: the work goes on in a new session, and not one of the five is read again.
  await idle(a.n);
  expect(of(a.u, a.since)).toEqual([]);
  expect(meter(a.since).filter((x) => x.id === native(a.n))).toMatchObject([{ kind: "new", wrote: 25_000 }]);
  // With its own choice "here" the owner gets what happened that day, apart from the helpers, which stay asleep.
  expect(wrote(of(c.u, c.since))).toBe(
    MAIN +
      of(c.u, c.since)
        .filter((x) => x.kind === "main")
        .slice(1).length *
        10,
  );
  expect(of(c.u, c.since).filter((x) => x.kind === "helper")).toEqual([]);

  // It was said before it happened.
  expect(await notes(a.u)).toContainEqual(
    expect.stringMatching(/^Goes on by itself after the reset, .*in a new session with a hand-over.*888,000 tokens/),
  );
  // The new session is the old one's in everything that counts.
  const o = S.get(a.u),
    n = S.get(a.n);
  expect(n).toMatchObject({ account: "claude-work", cwd: o.cwd, title: "Drift solver", effort: "high", access: "edits", pinned: true });
  expect(o).toMatchObject({ next: a.n, archived: true, pinned: false, status: "idle" });
  expect((await call("boot")).links).toContainEqual(expect.objectContaining({ kind: "goOn", from: a.u, to: a.n }));
  // Nothing is lost: words, helpers, their folders, what is not committed, the full record.
  const [text] = await users(a.n);
  for (const x of [
    "Never touch the reference run",
    "888,000 tokens",
    "824,000 tokens",
    "582,000 tokens",
    "Part 3 is half done. The grid is missing.",
    "stopped in the middle of its work",
    ".claude/worktrees/part2",
    "half-done.py",
    "give what is left of a helper's part to a new helper",
  ])
    expect(text.toLowerCase()).toContain(x.toLowerCase());
  const record = /^(\/.+transcript\.md)$/m.exec(text)![1];
  expect(readFileSync(record, "utf8")).toContain("Never touch the reference run");
  expect(record.startsWith(join(data, "handoffs"))).toBe(true);
  // What waited for the old session waits for the new one, and nothing wakes the old one again.
  await has(a.n, "You said after it");
  expect(list().filter((t: any) => t.state === "armed" && (t.do.uid === a.u || t.when.uid === a.u))).toEqual([]);

  // A short conversation goes on where it is. Its agent wants to wake both helpers: the long one stays asleep.
  expect(S.get(b.u).next).toBeUndefined();
  const again = (await users(b.u)).at(-1)!;
  expect(again).toStartWith(AGAIN);
  expect(again).toMatch(/“Part 1” \(\w+\), 824,000 tokens, worktree .*part1: do not wake it/);
  expect(again).toMatch(/“Part 2” \(\w+\), 40,000 tokens.*SendMessage can wake it/);
  expect(of(b.u, b.since).filter((x) => x.kind === "helper")).toMatchObject([{ wrote: 40_000 }]);
  const last = (await items(b.u)).findLast((i) => i.k === "text").text;
  expect(last).toStartWith(
    "Refused 1: Baton did not pass this message on. The helper “Part 1” holds 824,000 tokens and its cache has expired",
  );
  expect(last).toContain("part1");
}, 40_000);

test("what that day cost, measured the same way", async () => {
  await call("prefs", { anew: false });
  try {
    const u = await long("claude-work", MAIN, HELPERS);
    await limit(u, 5);
    const since = Date.now();
    await until(() => of(u, since).filter((x) => x.kind === "helper").length === 4, 15_000);
    await idle(u);
    const l = of(u, since);
    expect(wrote(l.filter((x) => x.kind === "helper")) + l.find((x) => x.kind === "main").wrote).toBe(
      MAIN + HELPERS.reduce((a, b) => a + b),
    );
    expect(S.get(u).next).toBeUndefined();
  } finally {
    await call("prefs", { anew: true });
  }
}, 25_000);

test("a cache that still lives, a message planned for later, and Baton starting anew in between", async () => {
  const warm = async () => {
      const u = await long("claude-work", MAIN);
      await limit(u, 1);
      const since = Date.now();
      await has(u, "You said " + AGAIN, 9000);
      return { u, since };
    },
    /** Not after a limit, but simply hours later, with nobody at the Mac. */
    planned = async () => {
      const u = await long("claude-1", MAIN);
      await call("release", { uid: u }); // no running agent that could be summarized in time
      const since = Date.now(),
        at = (text: string) =>
          call("trigger", { when: { type: "time", at: Date.now() + 5000 }, do: { type: "send", uid: u, text }, label: text });
      await at("Look at the runs");
      await at("Then write it down");
      return { u, since, n: await next(u) };
    },
    [w, p] = await Promise.all([warm(), planned()]);
  expect(S.get(w.u).next).toBeUndefined();
  expect(
    of(w.u, w.since)
      .filter((x) => x.kind === "main")
      .every((x) => x.read === MAIN && x.wrote === 10),
  ).toBe(true);
  await has(p.n, "You said Then write it down");
  const [first, second] = await users(p.n);
  expect(first).toEndWith("## Your task now\nLook at the runs");
  expect(second).toBe("Then write it down"); // not in a third session
  expect(of(p.u, p.since)).toEqual([]);

  const u = await long("claude-2", MAIN);
  await limit(u, 7);
  const since = Date.now();
  await restart();
  expect(S.get(u).ctxUsed).toBeGreaterThan(MAIN - 100);
  const n = await next(u);
  await idle(n);
  expect(of(u, since)).toEqual([]);
  expect((await users(n))[0]).toContain("The usage limit has reset. Go on where the earlier session stopped.");
}, 45_000);

test("the owner is never held up, and sees what it costs", async () => {
  const u = await long("claude-1", MAIN);
  await call("release", { uid: u });
  await until(() => S.get(u).warm < Date.now(), 9000);
  // By hand it goes on right here, whatever it costs.
  const since = Date.now();
  await say(u, "I want it here");
  expect(wrote(of(u, since))).toBeGreaterThan(MAIN - 1);
  expect(S.get(u).next).toBeUndefined();
  // The cheaper choice, one click away; and then the owner writes to the old one all the same.
  const n = await call("carryOn", { uid: u, text: "Go on with the plots" });
  expect((await users(n))[0]).toEndWith("## Your task now\nGo on with the plots");
  await until(() => S.get(u).next === n);
  await say(u, "One more thing here");
  await until(() => !S.get(u).next && !S.get(u).archived);
}, 30_000);

test("two hand-overs at once are one: both end in the same new session, with the words of both", async () => {
  const u = await long("claude-2", MAIN);
  await call("release", { uid: u });
  const [a, b] = await Promise.all(["First thing", "Second thing"].map((text) => call("carryOn", { uid: u, text })));
  expect(a).toBe(b);
  await has(a, "You said Second thing");
  expect((await users(a))[0]).toEndWith("## Your task now\nFirst thing");
  expect((await call("boot")).links.filter((l: any) => l.from === u && l.kind === "goOn")).toHaveLength(1);
}, 25_000);

test("agents of agents, and the lead of the research, move with the work", async () => {
  const u = await long("claude-1", MAIN),
    k = await start("claude-2", "hello");
  await has(k, "You said hello");
  mkdirSync(join(th, "research/coordination"), { recursive: true });
  writeFileSync(
    join(th, "research/coordination/ACTIVE.md"),
    `# Active research responsibility (lease)\nholder: claude-opus-5.6\ninterface: Claude Code, claude-1\naccount: claude-1\nsession: ${native(u)}\nstatus: active\nsince: 2026-12-24 12:01 IST\nprevious: none\n`,
  );
  for (let i = 0; i < 100 && (await call("boot")).lease?.uid !== u; i++) await Bun.sleep(50);
  await say(u, "shell sbatch run.sh", "Ran sbatch run.sh");
  const n = await call("carryOn", { uid: u, text: "Submit the rest" });
  await idle(n);
  await say(n, "shell sbatch run.sh", "Ran sbatch run.sh");
  await say(k, "shell sbatch run.sh", "Refused");
  expect((await call("boot")).lease.uid).toBe(n);
}, 25_000);

test("a command left running in the old session does not wake the old agent; the new one hears of it", async () => {
  const u = await long("claude-2", MAIN);
  await say(u, "leaves 2500", "It runs");
  const since = of(u).at(-1)!.at + 1, // what it asks after this message; that itself may be of the same millisecond as "now"
    n = await call("carryOn", { uid: u, text: "Go on" });
  await idle(n);
  expect((await users(n))[0]).toContain("The long run");
  expect(S.get(u).archived).toBe(false); // its process still has something to do
  await until(async () => (await users(n)).some((x) => x.startsWith("[Baton: a command of your earlier session has ended]")), 9000);
  await idle(n);
  expect(of(u, since)).toEqual([]);
}, 25_000);

test("a timer of the old agent ends with its session, and the new one is told of it", async () => {
  const u = await long("claude-1", MAIN);
  await say(u, "background look");
  await until(() => S.get(u)?.timers?.length === 1, 8000);
  const n = await call("carryOn", { uid: u, text: "Go on" });
  await idle(n);
  expect((await users(n))[0]).toMatch(/\n## Timers that you had set\n- .*at \d\d:\d\d: look at the run again\nThey have ended/);
  await until(() => S.get(u)?.archived && S.get(u)?.owner === null);
  expect(S.get(u).timers).toBeUndefined();
}, 20_000);

const DAILY = { days: [0, 1, 2, 3, 4, 5, 6], time: new Date(Date.now() + 12 * 3600_000).toTimeString().slice(0, 5) },
  /** A message that comes again every day. */ daily = (u: string, text: string) =>
    call("trigger", { when: { type: "time", at: 0 }, repeat: DAILY, do: { type: "send", uid: u, text }, label: text }),
  kept = (id: string) => list().find((t: any) => t.id === id);
test("a message that repeats goes where the work has gone, also one that is paused, and nothing is read twice", async () => {
  const u = await long("claude-1", MAIN),
    [t, off] = [await daily(u, "What is new?"), await daily(u, "And the rest?")];
  await call("pauseTrigger", { id: off.id, on: true });
  await call("release", { uid: u });
  await until(() => S.get(u).warm < Date.now(), 9000);
  const since = Date.now(),
    n = await call("fireTrigger", { id: t.id });
  expect(n).not.toBe(u);
  await until(() => S.get(u).next === n && kept(t.id).last?.state === "done");
  expect(kept(t.id)).toMatchObject({ state: "armed", do: { uid: n }, last: { uid: n } });
  expect(kept(off.id)).toMatchObject({ state: "paused", do: { uid: n } });
  expect((await users(n))[0]).toEndWith("## Your task now\nWhat is new?");
  // The next one finds a short conversation there and stays in it.
  await idle(n);
  expect(await call("fireTrigger", { id: t.id })).toBe(n);
  await has(n, "You said What is new?");
  expect(of(u, since)).toEqual([]);
  for (const x of [t, off]) await call("cancelTrigger", { id: x.id });
}, 25_000);

test("a run that a limit cuts off ends where it goes on, not where it was cut", async () => {
  const u = await long("claude-2", MAIN),
    t = await daily(u, "limit in 5");
  expect(await call("fireTrigger", { id: t.id })).toBe(u);
  await until(() => kept(t.id).last?.text === "Waits for its limit to reset");
  const seen = new Set<string>(),
    n = await until(() => {
      seen.add(kept(t.id).last.state);
      return S.get(u).next;
    }, 15_000);
  await until(() => kept(t.id).last?.state !== "running");
  expect(seen).not.toContain("stopped"); // also not while the new session was being made
  expect(kept(t.id)).toMatchObject({ do: { uid: n }, last: { uid: n, state: "done" } });
  await call("cancelTrigger", { id: t.id });
}, 30_000);
