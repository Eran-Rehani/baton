// What is left of a subscription, without AI Quota Bar: Baton asks Claude Code and Codex themselves.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { usageOf } from "../core/claude-driver.ts";
import { codexOn } from "./fake-codex.ts";
import { call, data, down, extra, home, up } from "./harness.ts";

const H = 3600_000,
  iso = (h: number) => new Date(Math.floor(Date.now() / 1000) * 1000 + h * H).toISOString(),
  /** As Claude Code 2.1.357 answered on 29 Dec 2026, without what Baton does not read. */
  usage = (five: number, week: number, fable?: number, ends = 2) => ({
    subscription_type: "pro",
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: Math.ceil(five), utilization_precise: five, resets_at: iso(ends) },
      seven_day: { utilization: Math.ceil(week), utilization_precise: week, resets_at: iso(30) },
      seven_day_opus: null,
      limits: [
        { kind: "session", percent: Math.ceil(five), scope: null, resets_at: iso(ends) },
        { kind: "weekly_all", percent: Math.ceil(week), scope: null, resets_at: iso(30) },
        ...(fable == null
          ? []
          : [
              {
                kind: "weekly_scoped",
                percent: Math.ceil(fable),
                percent_precise: fable,
                resets_at: iso(30),
                scope: { model: { id: null, display_name: "Fable" }, surface: null },
              },
            ]),
      ],
    },
  }),
  tell = (dir: string, v: unknown) => writeFileSync(join(home, dir, "usage.json"), JSON.stringify(v)),
  of = async (id: string) => (await call("boot")).quotas.find((q: any) => q.account === id),
  used = async (id: string) => Object.fromEntries((await of(id)).windows.map((w: any) => [w.id, w.used])),
  /** Waits for what Baton does by itself. */
  comes = async (id: string, window: string, v: number, ms = 9000) => {
    const t = Date.now();
    for (;;) {
      const u = (await used(id))[window];
      if (u === v) return;
      if (Date.now() - t > ms) throw new Error(`${id} ${window}: ${u}, not ${v}`);
      await Bun.sleep(50);
    }
  };

test("the answer of Claude Code: percent, the end of each window, the week of a single model, the plan", () => {
  const u = usageOf(usage(15.2, 63, 16.9))!;
  expect(u.plan).toBe("Claude Pro");
  expect(u.windows.map((w) => [w.id, w.used, w.span])).toEqual([
    ["claude.session", 15.2, 300],
    ["claude.weekly", 63, 10080],
    ["claude.weekly.fable", 16.9, 10080],
  ]);
  expect(Math.abs(u.windows[0].resetsAt! - Date.now() - 2 * H)).toBeLessThan(5000);
  expect(usageOf(usage(1, 2))!.windows.length).toBe(2);
});
test("what is not understood is left out, never guessed", () => {
  expect(usageOf({})).toBeNull();
  expect(usageOf(undefined)).toBeNull();
  expect(usageOf({ rate_limits_available: false, rate_limits: null })).toBeNull(); // an API key
  const odd = (five_hour: unknown, limits: unknown = "?") =>
    usageOf({ rate_limits_available: true, rate_limits: { five_hour, limits } })!.windows;
  expect(odd(null)).toEqual([]);
  expect(odd({ utilization: "71%", resets_at: iso(1) })).toEqual([]);
  expect(odd({ utilization: 710, resets_at: iso(1) })).toEqual([]);
  expect(odd({ utilization: 71, resets_at: "8:30pm" })).toEqual([]);
  expect(odd({ utilization: 0, resets_at: null })).toEqual([{ id: "claude.session", span: 300, used: 0, resetsAt: null }]); // nothing used yet
  expect(odd(null, [null, { kind: "weekly_scoped", percent: 5, scope: { model: { display_name: "Another" } } }])).toEqual([]);
});

beforeAll(async () => {
  rmSync(join(home, "Library/Application Support/AIQuotaBar"), { recursive: true });
  codexOn(home, data);
  tell(".claude", usage(70.8, 94.7));
  tell(".claude-work", usage(15.2, 63, 16.9));
  extra.BATON_QUOTA_MS = "2000";
  await up();
}, 15000);
afterAll(down);

test("after the start every account has its figures, without the other app", async () => {
  await comes("claude-1", "claude.weekly", 94.7);
  expect(await used("claude-1")).toEqual({ "claude.session": 70.8, "claude.weekly": 94.7 });
  await comes("claude-work", "claude.weekly.fable", 16.9);
  await comes("openai-plus", "codex.weekly", 10);
  const q = await of("claude-1");
  expect(q.plan).toBe("Claude Pro");
  expect(q.binding).toBe("claude.weekly");
  expect(q.windows.every((w: any) => !w.stale && w.source === "Claude Code")).toBe(true);
  // This one says nothing about limits, as with an API key.
  expect((await of("claude-2")).note).toBe("No reading yet");
  expect((await call("boot")).quotaBar).toBe(false);
});
test("it goes on by itself, for each account", async () => {
  tell(".claude", usage(80, 95));
  tell(".claude-work", usage(20, 64, 30));
  await comes("claude-1", "claude.session", 80);
  await comes("claude-work", "claude.weekly.fable", 30);
}, 25000);
test("who does not answer keeps the old reading with its time, and the others go on", async () => {
  const bin = join(home, "fake-claude"),
    before = (await of("claude-1")).windows[0];
  chmodSync(bin, 0o644);
  try {
    await call("refreshQuota");
    await Bun.sleep(2500);
    await call("refreshQuota");
    const after = (await of("claude-1")).windows[0];
    expect(after.used).toBe(80);
    expect(after.at).toBeGreaterThanOrEqual(before.at);
    expect(Date.now() - after.at).toBeGreaterThan(2000);
    expect((await of("openai-plus")).windows.length).toBe(2);
  } finally {
    chmodSync(bin, 0o755);
  }
  tell(".claude", usage(81, 96));
  await comes("claude-1", "claude.session", 81);
}, 25000);
test("asking starts no session and leaves none behind", async () => {
  expect((await call("boot")).sessions.some((s: any) => /probe$/.test(s.cwd))).toBe(false);
  expect(existsSync(join(data, "probe"))).toBe(true);
});
