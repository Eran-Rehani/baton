// Before the pause: long conversations are summarized while that is cheap, and helpers do not grow without anybody noticing.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { S, call, down, events, idle, items, say, start, until } from "./harness.ts";
import { AGAIN, HELPERS, MAIN, begin, limit, long, next, notes, of, users, wrote } from "./long-kit.ts";

beforeAll(begin, 15_000);
afterAll(down);

test("before the limit: long conversations are summarized while that is cheap, without a stop", async () => {
  const u = await long("claude-work", MAIN, HELPERS.slice(0, 2)),
    since = Date.now();
  await say(u, "near long", "You said near long");
  const l = of(u, since);
  // All three with the next step, from the cache.
  expect(
    l
      .filter((x) => /summary/.test(x.kind))
      .map((x) => [x.kind, x.wrote, x.read])
      .sort(),
  ).toEqual([
    ["helper summary", 10, 813_036],
    ["helper summary", 10, 824_110],
    ["summary", 10, MAIN],
  ]);
  expect(S.get(u).ctxUsed).toBeLessThan(100_000);
  expect(await notes(u)).toContainEqual(expect.stringMatching(/^The limit is near\..*888,000 tokens, helpers with up to 824,000 tokens/));
  // Afterwards the owner's own setting holds again.
  await until(() => of(u, since).findLast((x) => x.kind === "window")?.to === 0);
  // The limit itself: now the conversation is short, so it goes on where it is.
  await limit(u, 5);
  await until(async () => (await users(u)).at(-1)!.startsWith(AGAIN), 15_000);
  await idle(u);
  expect(S.get(u).next).toBeUndefined();
  expect(wrote(of(u, since))).toBeLessThan(200_000);
}, 40_000);

test("an idle conversation is summarized just before its cache expires, silently, and only then", async () => {
  const u = await long("claude-2", 500_000),
    since = Date.now(),
    told = () => events.filter((e) => e.t === "notify" && e.uid === u).length,
    had = told();
  await until(() => of(u, since).some((x) => x.kind === "summary"), 9000);
  const s = of(u, since).find((x) => x.kind === "summary");
  expect(s).toMatchObject({ wrote: 10, read: 500_000 });
  expect(s.at - since).toBeGreaterThan(2500);
  await until(() => S.get(u).ctxUsed < 100_000 && S.get(u).status === "idle");
  expect(await notes(u)).toContainEqual(expect.stringMatching(/^Its cache expires soon, .*500,000 tokens/));
  expect(told()).toBe(had);
  expect((await users(u)).some((x) => x.startsWith("/compact"))).toBe(false);
  await say(u, "And now this"); // it is there at once
  // Switched off, it is left alone.
  await call("prefs", { shrink: false });
  try {
    const v = await long("claude-2", 500_000);
    await until(() => S.get(v).warm < Date.now(), 9000);
    expect(of(v).some((x) => x.kind === "summary")).toBe(false);
  } finally {
    await call("prefs", { shrink: true });
  }
}, 30_000);

test("helpers: not too many long ones at once, and each hears what it holds", async () => {
  const u = await long("claude-1", 100_000, [260_000, 300_000]);
  await say(u, "another helper", "Started");
  const [k] = (await items(u)).filter((i) => i.k === "text").slice(-1);
  expect(k.text).toBe("Started");
  await call("send", { uid: u, text: "helper reads" });
  await until(async () => (await items(u)).some((i) => i.k === "text" && /^Baton: you hold 260,000 tokens by now/.test(i.text)));
  await say(u, "helper reads", "Nothing said"); // once for each size
  await say(u, "helpers 250000", "They work");
  await call("send", { uid: u, text: "another helper" });
  await until(async () => (await items(u)).some((i) => i.k === "text" && /^Baton did not start another helper: 3 helpers/.test(i.text)));
}, 20_000);
