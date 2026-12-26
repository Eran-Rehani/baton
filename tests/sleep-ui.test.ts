// Real WebKit UI test for the Prepare for Sleep ("I'm leaving") sheet, countdown, inline waiting card, and banner.
import { afterAll, beforeAll, expect } from "bun:test";
import { S, call, down, extra, has, idle, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

beforeAll(async () => {
  Object.assign(extra, {
    BATON_SLEEP_WRAP_MS: "500",
    BATON_SLEEP_LEAD_MS: "700",
    BATON_SLEEP_TICK_MS: "150",
    BATON_SLEEP_SETTLE_MS: "80",
    BATON_SLEEP_ONLINE: "1",
  });
  await up();
}, 15_000);
afterAll(down);

it("opens sleep sheet from Now button, prepares working & large idle agents, shows Safe to close, keeps Back report, and always offers I'm back", async () => {
  const sLarge = await start("claude-2", "hold 400000");
  await has(sLarge, "You said hold 400000");
  const sWork = await start("claude-1", "steerable");
  await until(() => S.get(sWork)?.status === "working");

  const r = await ui(`
      baton.command("now");
      await U(() => $$("button").some((b) => b.textContent.includes("I'm leaving")));
      R.hasNowImBack = $$(".ph button").some((b) => b.textContent.includes("I'm back"));
      $$("button").find((b) => b.textContent.includes("I'm leaving")).click();
      await U(() => $(".sheet h2")?.textContent?.includes("Prepare for sleep"));
      R.hasSheetImBack = $$(".sheet footer button").some((b) => b.textContent.includes("I'm back"));
      R.previewCount = $$(".slp-item").length;
      $$(".sheet footer button").find((b) => b.textContent.includes("I'm leaving now")).click();
      await U(() => $(".slp-ok")?.textContent?.includes("Safe to close the lid"), 10000);
      R.readyTitle = txt(".sheet h2");
      R.chipText = txt(".slp-chip");
      // Close sheet and verify persistent Now banner appears
      $$(".sheet footer button").find((b) => b.textContent === "Close").click();
      await U(() => !$(".sheet"));
      R.banner = txt(".slp-bar");
      // Click "I'm back" on banner -> transitions to persistent "returned" banner with I'm back & Dismiss
      $$(".slp-bar button").find((b) => b.textContent.includes("I'm back")).click();
      await U(() => $(".slp-bar.slp-p-returned"), 8000);
      R.returnedBanner = txt(".slp-bar");
      R.returnedHasImBack = $$(".slp-bar button").some((b) => b.textContent.includes("I'm back"));
      // Dismiss returned banner cleanly
      $('.slp-bar button[title="Dismiss"]').click();
      await U(() => !$(".slp-bar"), 8000);
      R.afterDismiss = !!$(".slp-bar");
      // Even when awake, clicking "I'm back" on Now works anytime and reports status
      $$(".ph button").find((b) => b.textContent.includes("I'm back")).click();
      await U(() => $(".slp-bar.slp-p-returned"), 8000);
      R.awakeCheckBanner = txt(".slp-bar");
      $('.slp-bar button[title="Dismiss"]').click();
      await U(() => !$(".slp-bar"), 8000);
    `);

  expect(r.hasNowImBack).toBe(true);
  expect(r.hasSheetImBack).toBe(true);
  expect(r.previewCount).toBeGreaterThanOrEqual(2);
  expect(r.readyTitle).toContain("Safe to close");
  expect(r.chipText).toContain("Safe");
  expect(r.banner).toContain("Safe to close the lid");
  expect(r.returnedBanner).toContain("resumed");
  expect(r.returnedHasImBack).toBe(true);
  expect(r.afterDismiss).toBe(false);
  expect(r.awakeCheckBanner.length).toBeGreaterThan(0);
  await idle(sWork);
  expect(S.get(sLarge).ctxUsed).toBeLessThan(100_000);
}, 25_000);

it("shows waiting permission card inline inside sleep sheet and supports countdown mode", async () => {
  const sWait = await start("claude-1", "run it");
  await until(() => S.get(sWait)?.status === "waiting");

  const r = await ui(`
      baton.command("sleep");
      await U(() => $(".sheet h2")?.textContent?.includes("Prepare for sleep"));
      await U(() => $(".slp-pend .pend"));
      R.hasInlineCard = !!$(".slp-pend .pend");
      // Start 15 min countdown from quick pill
      $$(".slp-pills button").find((b) => b.textContent.includes("15 min")).click();
      await U(() => $(".sheet h2")?.textContent?.includes("Leaving in"));
      R.countdownTitle = txt(".sheet h2");
      // Cancel countdown
      $$(".sheet footer button").find((b) => b.textContent === "Cancel").click();
      await U(() => $(".sheet h2")?.textContent?.includes("Prepare for sleep"));
      R.cancelled = txt(".sheet h2");
    `);

  expect(r.hasInlineCard).toBe(true);
  expect(r.countdownTitle).toContain("Leaving in");
  expect(r.cancelled).toContain("Prepare for sleep");

  const askId = S.get(sWait)?.pending?.[0]?.id;
  if (askId) await call("answer", { uid: sWait, id: askId, answer: { choice: "deny" } });
  await idle(sWait);
}, 25_000);
