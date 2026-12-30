// WebKit UI test for Suggestions & History sheet and Settings controls.
import { afterAll, beforeAll, expect } from "bun:test";
import { sorterOn } from "./fake-sorter.ts";
import { call, data, down, home, th, up } from "./harness.ts";
import { claudeSession } from "./home.ts";
import { it, ui } from "./webkit.ts";

beforeAll(async () => {
  sorterOn(home, data);
  claudeSession(home, ".claude", th, {
    title: "Solver convergence follow-up",
    ago: 90,
    turns: [{ ask: "Check convergence bug", say: "Found root cause; open follow-up to patch clamp." }],
  });
  claudeSession(home, ".claude-secondary", th, {
    title: "Clamp notes",
    ago: 80,
    turns: [{ ask: "Document clamp notes", say: "Notes written; pending integration." }],
  });
  await up();
  await call("prefs", { reserve: {} });
  for (const a of ["claude-1", "claude-2"]) await call("caps", { account: a, force: true });
}, 20000);
afterAll(down);

it("opens Suggestions & History from Now, updates History, runs Suggestions, previews prompt, and opens pre-filled New session / Merge", async () => {
  const r = await ui(
    `
    const btn = await U(() => B("Suggest"));
    btn.click();
    await U(() => $(".sheet") && $(".sheet h2").textContent.includes("Suggestions & History"));

    // Update History and wait until the sweep completes
    B("Update History", $(".sheet")).click();
    await U(() => !B("Stop", $(".sheet")) && /History [(][2-9][0-9]*[)]/.test(B("History (", $(".sheet"))?.textContent || ""), 15000);

    // Switch to History tab and verify entries + filter
    B("History (", $(".sheet")).click();
    await U(() => $$(".hs-item").length >= 2);
    R.histCount = $$(".hs-item").length >= 2;
    V($(".hs-filt input"), "Clamp");
    await U(() => $$(".hs-item").length === 1);
    R.filteredCount = $$(".hs-item").length;

    // Switch back to Suggestions and run Suggest
    B("Suggestions", $(".sheet")).click();
    await U(() => $(".sg-top-r .solid") && !$(".sg-top-r .solid").disabled);
    $(".sg-top-r .solid").click();
    await U(() => $$(".sg-card").length >= 2);
    R.cards = $$(".sg-card").length;
    R.hasContinue = $(".sg-body").textContent.includes("Continue or resume");
    R.hasFresh = $(".sg-body").textContent.includes("Something new");
    R.hasVerified = !!$(".sg-ver");

    // Toggle prompt preview and click Start session on Something new card
    const freshSec = $$(".sg-sec").find((x) => x.textContent.includes("Something new"));
    B("Prompt", freshSec).click();
    await U(() => $(".sg-edit", freshSec));
    R.promptShown = $(".sg-edit", freshSec).value.length > 10;

    // Cancelling New session keeps the suggestion in the list
    R.takes = $$(".sg-takes").map((x) => x.textContent);
    B("Start session", freshSec).click();
    // The sheet begins with what was suggested; another choice is possible, and the way back.
    await U(() => $(".sheet .id-hint"));
    R.hint = txt(".sheet .id-hint");
    await U(() => $(".sheet h2").textContent === "New session");
    R.prefilledNew = $(".sheet textarea").value.includes("regression check");
    B("Cancel", $(".sheet > footer")).click();
    await U(() => !$(".sheet"));

    baton.command("suggest");
    await U(() => $$(".sg-card").length === 3);
    R.keptAfterCancel = $$(".sg-card").length === 3;

    // Actually starting the session removes the suggestion from the list
    const freshSec2 = $$(".sg-sec").find((x) => x.textContent.includes("Something new"));
    B("Start session", freshSec2).click();
    await U(() => $(".sheet h2").textContent === "New session");
    const c1 = $$(".sheet .ag").find((x) => x.textContent.includes("Claude 1"));
    if (c1) c1.click();
    await U(() => $(".sheet > footer .solid") && !$(".sheet > footer .solid").disabled);
    $(".sheet > footer .solid").click();
    await U(() => {
      const sheets = $$(".sheet");
      if (sheets.length > 1) {
        const ok = $(".sheet:last-of-type footer .solid") || B("Continue", sheets.at(-1));
        if (ok) ok.click();
      }
      return !$(".sheet");
    }, 10000);

    baton.command("suggest");
    await U(() => $(".sheet h2").textContent.includes("Suggestions & History"));
    await U(() => $$(".sg-card").length === 2);
    R.removedAfterStart = $$(".sg-card").length === 2 && !$(".sg-body").textContent.includes("Automate regression check");
    B("Close", $(".sheet > footer")).click();
    await U(() => !$(".sheet"));

    // A refresh adds others on top. What is deleted goes, says so, and can be put back.
    baton.command("suggest");
    await U(() => $$(".sg-card").length === 2);
    const before = $$(".sg-head b").map((x) => x.textContent);
    $(".sg-top-r .solid").click();
    const news = () => $$(".sg-sec").find((x) => x.textContent.includes("Something new")),
      name = () => $(".sg-head b", news())?.textContent;
    await U(() => news() && !$(".sg-top-r .solid").disabled, 10000);
    R.added = name();
    R.isNew = !!$(".sg-new", news());
    R.kept = before.every((t) => $$(".sg-head b").some((x) => x.textContent === t));
    R.backed = $(".sg-back", news()).textContent.replace(/last on .*/, "");
    $('[title="Delete, and do not suggest it again"]', news()).click();
    await U(() => !news());
    (await U(() => B("Undo"))).click();
    await U(() => news());
    R.back = name() === R.added;
    B("Close", $(".sheet > footer")).click();
    await U(() => !$(".sheet"));

    // Check Settings > History & Suggestions controls
    baton.command("settings");
    await U(() => $(".page").textContent.includes("History & Suggestions"));
    R.settingsHasAuto = $(".page").textContent.includes("Auto-update History when sessions go quiet");
    R.settingsHasModels = $(".page").textContent.includes("Model for History sweeps") && $(".page").textContent.includes("Model for Suggestions");
  `,
    "history-ui",
  );

  // Every suggestion says in the same form what it takes.
  const { takes, hint, ...rest } = r;
  expect(takes).toEqual([
    "SOTA · high the cause is still unknown",
    "SOTA · high two threads that depend on each other",
    "Mid-tier · high small, and the tests check it",
  ]);
  expect(hint).toContain("Mid-tier · high small, and the tests check it");
  expect(rest).toEqual({
    histCount: true,
    filteredCount: 1,
    cards: 3,
    hasContinue: true,
    hasFresh: true,
    hasVerified: true,
    promptShown: true,
    prefilledNew: true,
    keptAfterCancel: true,
    removedAfterStart: true,
    added: "Index the scanned letters",
    isNew: true,
    kept: true,
    backed: "Came up in 2 separate pieces of work, ",
    back: true,
    settingsHasAuto: true,
    settingsHasModels: true,
  });
}, 30000);
