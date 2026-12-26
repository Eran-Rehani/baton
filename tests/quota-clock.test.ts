// A capacity reading with a date in the future must not hide the real ones. It happened on 23 Dec 2026: Codex stood at 60 % for hours while
// 1 % was left, and the owner's reserve was not kept.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { codexOn } from "./fake-codex.ts";
import { call, data, down, home, up } from "./harness.ts";

const file = join(home, "Library/Application Support/AIQuotaBar/openai-rate-limits.json"),
  say = (at: number, used: number) =>
    writeFileSync(
      file,
      JSON.stringify({
        capturedAt: new Date(at).toISOString(),
        planType: "plus",
        primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: at / 1000 + 3600 },
        secondary: { usedPercent: used, windowDurationMins: 10080, resetsAt: at / 1000 + 86400 },
      }),
    ),
  week = async () => (await call("boot")).quotas.find((q: any) => q.account === "openai-plus").windows.find((w: any) => w.span === 10080);

beforeAll(async () => {
  codexOn(home, data);
  mkdirSync(join(file, ".."), { recursive: true });
  say(Date.now() + 22 * 86400_000, 40);
  await up();
}, 15000);
afterAll(down);

test("a reading from the future is ignored, and the next real one counts", async () => {
  expect((await week())?.used).not.toBe(40);
  await Bun.sleep(20);
  say(Date.now(), 99);
  await call("refreshQuota");
  expect((await week()).used).toBe(99);
  const { Database } = await import("bun:sqlite");
  const db = new Database(join(data, "baton.db"), { readonly: true });
  expect((db.query("SELECT count(*) n FROM quota_samples WHERE at>?").get(Date.now() + 3600_000) as any).n).toBe(0);
  db.close();
});
