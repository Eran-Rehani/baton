// WebKit UI test for the non-blocking duplicate-task notice in New Session:
// Open session, Hand off, Start anyway, Dismiss, Private-mode suppression, and unrelated quiet pass.
import { afterAll, beforeAll, expect } from "bun:test";
import { call, down, h, home, th, up } from "./harness.ts";
import { claudeSession } from "./home.ts";
import { it, ui } from "./webkit.ts";

const EXISTING_PROMPT =
  "Check what has been backed up off this Mac for our repositories (report-draft, solver-core, control-app) and build a repeatable Google Drive upload script with SHA-256 read-back verification.";
let existingUid = "";

beforeAll(async () => {
  const id = claudeSession(home, ".claude", th, {
    title: "Check repository backups to Drive",
    ago: 15,
    turns: [{ ask: EXISTING_PROMPT, say: "Prepared the backup manifest and SHA-256 verification plan." }],
  });
  existingUid = `claude-1:${id}`;
  await up();
  await call("prefs", { policyOk: { [`trust:${h.wb}`]: true } }); // a new session begins there
  await call("prefs", { reserve: {} });
  for (const a of ["claude-1", "claude-2"]) await call("caps", { account: a, force: true });
}, 20000);
afterAll(down);

it("shows a non-blocking duplicate notice with Open session, Hand off, Start anyway, and stays quiet in Private mode or unrelated prompts", async () => {
  const r = await ui(
    `
    // 1. Open New session and paste a duplicate prompt -> notice appears while Start stays enabled
    baton.command("new");
    await U(() => $(".sheet textarea"));
    V($(".sheet textarea"), ${JSON.stringify(EXISTING_PROMPT)});
    await U(() => $(".dup-box"));
    R.shown = $(".dup-box").textContent.includes("Check repository backups to Drive");
    R.nonBlocking = !$(".sheet > footer .solid").disabled;

    // 2. Switching to Private mode immediately hides the notice
    B("Private", $(".sheet > footer")).click();
    await U(() => !$(".dup-box"));
    R.hiddenInPrivate = !$(".dup-box");
    B("One", $(".sheet > footer")).click();
    await U(() => $(".dup-box"));

    // 3. Clicking "Open session" closes the sheet and navigates to the existing session
    B("Open session", $(".dup-box")).click();
    await U(() => !$(".sheet") && $(".ttl h1")?.textContent.includes("Check repository backups to Drive"));
    R.openedExisting = $(".ttl h1").textContent.includes("Check repository backups to Drive");

    // 4. Re-open New session with a paraphrased duplicate -> "Hand off" opens Handoff sheet with instruction prefilled
    baton.command("new");
    await U(() => $(".sheet textarea"));
    const para = "Back up report-draft, solver-core, and control-app off this Mac to Google Drive with SHA-256 verification.";
    V($(".sheet textarea"), para);
    await U(() => $(".dup-box"));
    B("Hand off", $(".dup-box")).click();
    await U(() => $(".sheet h2")?.textContent === "Hand off");
    R.openedHandoff = $(".sheet h2").textContent === "Hand off" && $(".sheet header p")?.textContent.includes("Check repository backups to Drive");
    R.handoffPrefilled = $$(".sheet input.field").some((i) => i.value.includes("SHA-256"));
    B("Cancel", $(".sheet > footer")).click();
    await U(() => !$(".sheet"));

    // 5. Re-open New session with duplicate -> "Start anyway" starts the new session cleanly
    baton.command("new");
    await U(() => $(".sheet textarea"));
    V($(".sheet textarea"), para);
    await U(() => $(".dup-box") && !$(".sheet > footer .solid").disabled);
    B("Start anyway", $(".dup-box")).click();
    await U(() => {
      const sheets = $$(".sheet");
      if (sheets.length > 1) {
        const ok = $(".sheet:last-of-type footer .solid") || B("Continue", sheets.at(-1));
        if (ok) ok.click();
      }
      return !$(".sheet");
    }, 10000);
    R.startedAnyway = !$(".sheet");

    // 6. Unrelated prompt in the same folder does NOT show the duplicate notice
    baton.command("new");
    await U(() => $(".sheet textarea"));
    V($(".sheet textarea"), "Fix dark-mode button contrast and padding in the sidebar filter menu.");
    await new Promise((ok) => setTimeout(ok, 450));
    R.unrelatedQuiet = !$(".dup-box");
    B("Cancel", $(".sheet > footer")).click();
    await U(() => !$(".sheet"));
  `,
    "duplicate-ui",
  );

  expect(r).toEqual({
    shown: true,
    nonBlocking: true,
    hiddenInPrivate: true,
    openedExisting: true,
    openedHandoff: true,
    handoffPrefilled: true,
    startedAnyway: true,
    unrelatedQuiet: true,
  });
}, 30000);
