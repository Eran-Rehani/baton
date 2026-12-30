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
    BATON_SLEEP_LID_CLOSED: "0",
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
  // What has become of them, and not only that they were told
  expect(r.returnedBanner).toMatch(/I'm back — 1 (told to go on|working again|finished)/);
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

it("lists what stands still in the closed Mac, leaves conversations alone for a short way, and keeps who is left paused in sight", async () => {
  const sJob = await start("claude-1", "leaves 600000");
  await has(sJob, "It runs");
  const sTimer = await start("claude-1", "timer in 3000");
  await has(sTimer, "Timer armed");
  const sBig = await start("claude-2", "hold 300000");
  await has(sBig, "You said hold 300000");
  const sWork = await start("claude-2", "long");
  await until(() => S.get(sWork)?.status === "working" && S.get(sBig)?.ctxUsed >= 200_000 && S.get(sTimer)?.timers?.length);

  const r = await ui(
    `
      const pick = (t) => $$(".slp-when button, .slp-when label").find((b) => b.textContent.includes(t)).click();
      baton.command("sleep");
      await U(() => $$(".slp-note").length >= 2);
      R.notes = $$(".slp-note").map((n) => n.textContent);
      await U(() => txt(".slp-list").includes("Will compact 300,000 tokens"));
      R.spins = $$(".slp-item .spin").length;
      pick("Quit Baton when ready");
      await U(() => $$(".slp-note").some((n) => n.textContent.includes("ends with Baton")));
      R.quits = $$(".slp-note").map((n) => n.textContent);
      pick("Quit Baton when ready");
      pick("Back within the hour");
      await U(() => txt(".slp-list").includes("its cache lasts until"));
    `,
    "sleep-leaving",
  );
  expect(r.notes.some((n: string) => n.startsWith("Background command, stands still meanwhile: The long run"))).toBe(true);
  expect(r.notes.some((n: string) => /^Timer .*\d\d:\d\d, needs the Mac awake: check cluster results/.test(n))).toBe(true);
  expect(r.spins).toBe(0); // nothing has begun yet
  expect(r.quits.some((n: string) => n.includes("needs Baton open"))).toBe(true);

  // Its work lasts four seconds, and two pages take longer than that to come up on some computers. So it gets work that lasts until it is told.
  await idle(sWork);
  await call("send", { uid: sWork, text: "long, long" });
  await until(() => S.get(sWork)?.status === "working");
  const safe = await ui(
    `
      baton.command("sleep");
      await U(() => $(".slp-when"));
      $$(".slp-when button, .slp-when label").find((b) => b.textContent.includes("Back within the hour")).click();
      await U(() => txt(".slp-list").includes("its cache lasts until"));
      $$(".sheet footer button").find((b) => b.textContent.includes("I'm leaving now")).click();
      await U(() => $(".sheet h2")?.textContent?.includes("Safe to close"), 10000);
      R.ready = txt(".slp-ok");
    `,
    "sleep-safe",
  );
  expect(safe.ready).toContain("1 agent paused");
  expect(S.get(sBig).ctxUsed).toBeGreaterThan(290_000);

  // Opened where there is no network: not now, but not forgotten.
  await call("systemEvent", { kind: "network", online: false });
  await call("systemEvent", { kind: "wake" });
  const q = await ui(
    `
      baton.command("sleep");
      await U(() => $$(".sheet footer button").some((b) => b.textContent.includes("Leave them paused")));
      R.foot = $$(".sheet footer button").map((b) => b.textContent.trim());
      $$(".sheet footer button").find((b) => b.textContent.includes("Leave them paused")).click();
      await U(() => $(".sheet h2")?.textContent?.includes("Back from sleep"));
      R.report = txt(".slp-ok b");
      R.amber = !!$(".slp-ok.slp-open");
      const on = () => $$(".slp-next [aria-checked=true], .slp-next input:checked, .slp-next .on").length;
      await U(() => $(".slp-next") && !on(), 3000).catch(() => {}); // it is put back a moment after the page has changed
      R.on = on();
    `,
    "sleep-paused",
  );
  expect(q.foot).toEqual(["Leave them paused", "I'm leaving now", "I'm back — retry now"]);
  expect(q.report).toContain("1 still paused");
  expect(q.amber).toBe(true); // no green when somebody is left
  expect(q.on).toBe(0); // the choice was for that departure only
  const d = await ui(
    `
      baton.command("sleep");
      await U(() => $(".sheet footer"));
      $$(".sheet footer button").find((b) => b.textContent === "Dismiss").click();
      await U(() => $(".sheet h2")?.textContent?.includes("Prepare for sleep"));
      await U(() => txt(".slp-list").includes("Still paused"));
    `,
    "sleep-later",
  );
  expect(d).toEqual({});
  await call("systemEvent", { kind: "network", online: true });
  await call("sleepResumeNow");
  await call("sleepDismiss");
  await idle(sWork);
}, 40_000);
