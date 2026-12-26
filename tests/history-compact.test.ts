// Warm compaction triggered by History writes: when a History entry is written while an idle ≥ 200k-token session is still warm,
// Baton compacts it in place cheaply; cold sessions, small sessions, and shrink=false are left alone, and compaction-only updates do not
// re-trigger another History LLM call.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, home, until, up } from "./harness.ts";
import { long, notes, of } from "./long-kit.ts";

const histCalls = () => sorterLog(home).filter((x) => x.text?.startsWith("HISTORY ENTRY REQUEST"));

beforeAll(async () => {
  sorterOn(home, data);
  // 6s cache TTL: spare.ts only fires in the final 0.6s, while our History write runs in ~100ms well before that.
  Object.assign(extra, { BATON_GRACE: "400", BATON_TTL: "6000", BATON_HISTORY_TICK: "600000" });
  writeFileSync(join(home, "ttl.json"), JSON.stringify({ main: 6000, helper: 333 }));
  writeFileSync(join(home, "meter.jsonl"), "");
  await up();
  await call("prefs", { reserve: {}, shrink: true });
  for (const a of ["claude-1", "claude-2"]) await call("caps", { account: a, force: true });
}, 20000);

afterAll(down);

test("writing a History entry while a >=200k session is still warm compacts it cheaply and skips redundant re-summary", async () => {
  const u = await long("claude-2", 420_000),
    since = Date.now();
  expect(S.get(u).ctxUsed).toBeGreaterThanOrEqual(200_000);
  expect(S.get(u).warm).toBeGreaterThan(Date.now() + 2000);

  const e = await call("historyRefreshOne", { uid: u });
  expect(e?.uid).toBe(u);

  // Immediately compacted from warm cache (not cold rewrite, and well before spare.ts's near-expiry window)
  await until(() => of(u, since).some((x) => x.kind === "summary"), 5000);
  const sum = of(u, since).find((x) => x.kind === "summary");
  expect(sum).toMatchObject({ wrote: 10, read: 420_000 });
  await until(() => S.get(u).ctxUsed < 100_000 && S.get(u).status === "idle", 5000);
  expect(await notes(u)).toContainEqual(expect.stringMatching(/^History updated while warm.*420,000 tokens/));

  // Running historyUpdate afterwards must NOT re-summarize this session just because compaction wrote a compact boundary
  const before = histCalls().filter((x) => x.text.includes(`SESSION UID: ${u}`)).length;
  await call("historyUpdate");
  const after = histCalls().filter((x) => x.text.includes(`SESSION UID: ${u}`)).length;
  expect(after).toBe(before);
}, 20000);

test("does NOT compact small warm sessions (<200k), cold >=200k sessions, or when shrink is disabled", async () => {
  // 1. Small warm session (<200k) -> no compaction
  const small = await long("claude-1", 80_000),
    t1 = Date.now();
  await call("historyRefreshOne", { uid: small });
  await Bun.sleep(250);
  expect(of(small, t1).some((x) => x.kind === "summary")).toBe(false);

  // 2. shrink=false -> warm >=200k session is NOT compacted
  await call("prefs", { shrink: false });
  try {
    const noShrink = await long("claude-2", 350_000),
      t2 = Date.now();
    await call("historyRefreshOne", { uid: noShrink });
    await Bun.sleep(250);
    expect(of(noShrink, t2).some((x) => x.kind === "summary")).toBe(false);

    // 3. Let cache expire (cold), re-enable shrink, write History -> MUST NOT compact a cold >=200k session
    await until(() => S.get(noShrink).warm < Date.now(), 9000);
    await call("prefs", { shrink: true });
    const t3 = Date.now();
    await call("historyRefreshOne", { uid: noShrink });
    await Bun.sleep(250);
    expect(of(noShrink, t3).some((x) => x.kind === "summary")).toBe(false);
  } finally {
    await call("prefs", { shrink: true });
  }
}, 25000);
