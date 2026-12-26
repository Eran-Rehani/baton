// Session summary button and gray box in the real WebKit interface.
import { afterAll, beforeAll, expect } from "bun:test";
import { sorterOn } from "./fake-sorter.ts";
import { call, data, down, home, idle, start, th, up } from "./harness.ts";
import { claudeSession } from "./home.ts";
import { it, ui } from "./webkit.ts";

let uid = "";
beforeAll(async () => {
  sorterOn(home, data);
  const id = claudeSession(home, ".claude", th, {
    title: "Long run for summary UI test",
    ago: 10,
    turns: [
      {
        ask: "Check why the solver stalls",
        steps: [{ think: "Step size collapses at boundary." }, { name: "Bash", input: { command: "pytest" }, out: "1 failed" }],
        say: "Found boundary clamping issue and prepared a patch.",
      },
    ],
  });
  uid = `claude-1:${id}`;
  await up();
  await call("prefs", { reserve: {} });
  for (const account of ["claude-1", "claude-2"]) await call("caps", { account, force: true });
}, 20000);
afterAll(down);

it("shows a small gray summary box below the last message, refreshes, hides, persists across navigation, and clears on new prompt", async () => {
  const liveUid = await start("claude-1", "First message for live clear check");
  await idle(liveUid);

  const shown = await ui(
    `
    baton.command("open", ${JSON.stringify(uid)});
    await U(() => $$(".turn").length > 0);
    R.turnsBefore = $$(".turn").length;

    const btn = await U(() => $('button[title="Summarize since your last message"]'));
    btn.click();

    await U(() => $(".recap.ok"));
    const box = $(".recap.ok");
    const lastTurn = $$(".turn").at(-1);
    R.belowLast = !!(lastTurn.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING);
    R.turnsAfter = $$(".turn").length;
    R.boxText = box.textContent;

    const boxFont = parseFloat(getComputedStyle(box).fontSize);
    const msgFont = parseFloat(getComputedStyle($(".turn .md")).fontSize);
    R.smallerText = boxFont < msgFont;
    R.grayBg = getComputedStyle(box).backgroundColor !== getComputedStyle($(".view")).backgroundColor;
  `,
    "recap-visible",
  );

  expect(shown.turnsAfter).toBe(shown.turnsBefore);
  expect(shown.belowLast).toBe(true);
  expect(shown.smallerText).toBe(true);
  expect(shown.grayBg).toBe(true);
  expect(shown.boxText).toContain("Summary");
  expect(shown.boxText).toContain("Check why the solver stalls");

  const flow = await ui(
    `
    // Persisted in core across reopening the window / switching views
    baton.command("open", ${JSON.stringify(uid)});
    await U(() => $(".recap.ok"));
    R.persisted = $(".recap.ok").textContent.includes("Check why the solver stalls");

    // Refresh works in place
    $('button[title="Refresh summary"]', $(".recap.ok")).click();
    await W(120);
    await U(() => $(".recap.ok"));
    R.refreshed = !!$(".recap.ok");

    // Hide removes it
    $('button[title="Hide summary"]', $(".recap.ok")).click();
    await U(() => !$(".recap"));
    R.hidden = !$(".recap");

    // Sending a new prompt clears the old summary automatically
    baton.command("open", ${JSON.stringify(liveUid)});
    await U(() => $$(".turn").length > 0);
    $('button[title="Summarize since your last message"]').click();
    await U(() => $(".recap.ok"));
    const ta = await U(() => $(".comp textarea"));
    V(ta, "Follow-up prompt");
    await U(() => !$(".comp .go").disabled);
    K(ta, "Enter");
    await U(() => !$(".recap"));
    R.clearedOnSend = !$(".recap");
  `,
    "recap-flow",
  );

  expect(flow.persisted).toBe(true);
  expect(flow.refreshed).toBe(true);
  expect(flow.hidden).toBe(true);
  expect(flow.clearedOnSend).toBe(true);
}, 25000);
