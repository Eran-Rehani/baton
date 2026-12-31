// A question at the end of an answer is answered in its line: in the window, on the page with the summary, and on the phone. What is checked
// here is what a person sees and presses; that the words arrive as a message, and when they must not, is in todo-answer.test.ts.
// BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { sorterOn } from "./fake-sorter.ts";
import { call, data, down, extra, has, home, idle, start, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";

let px: Proxied, report: string, colours: string, anchor: string, hatch: string, mast: string;
const lines = async () => ((await call("todo")) as any[]).map((x) => x.text as string),
  /** The line that begins like this, inside the page. */
  row = (t: string) => `$$(".td").find((x) => $("b", x).textContent.startsWith(${JSON.stringify(t)}))`,
  /** A button of that name that can be pressed: those of an answer wait for a moment after they appear. */
  on = (name: string, inside: string) =>
    `await U(() => { const b = B(${JSON.stringify(name)}, ${inside}); return b && !b.disabled && b; })`;
beforeAll(async () => {
  sorterOn(home, data);
  network({ BATON_AWAY: "0" });
  Object.assign(extra, { BATON_TODO_WAIT: "40", BATON_HISTORY_TICK: "600000" });
  await up();
  await call("prefs", { reserve: {} });
  for (const account of ["claude-1", "claude-2"]) await call("caps", { account, force: true });
  // One after the other, so that the newest stands first: hatch, anchor, colours, report.
  report = await start("claude-1", "The totals of all stations agree.\n\nThe report is ready. Shall I send it to the committee now?");
  await idle(report);
  colours = await start("claude-2", "Two colours are left for the hull.\n\nDo you want the red one or the blue one?");
  await idle(colours);
  anchor = await start("claude-1", "The anchor holds in this wind.\n\nShall I set the second one too?");
  await idle(anchor);
  hatch = await start("claude-2", "The log is written and the lamps are out.\n\nShall I close the hatch now?");
  await idle(hatch);
  // What the History has read stands in the list in its words from then on (core/todo.ts). The test says them with WAITS().
  mast = await start(
    "claude-1",
    "The mast is checked and the rig is tight. WAITS(Decide whether the blocks are oiled)\n\nShall I oil the blocks as well?",
  );
  await idle(mast);
  await call("historyRefreshOne", { uid: mast });
  await call("read", { uid: report });
  await call("phonesOn", { on: true });
  px = proxy(PORT, NAME, OWNER, await pair("act"));
}, 40000);
afterAll(async () => {
  px?.stop();
  await down();
});

it("in the window: the line opens with the end of the answer, one click answers it, and the next question opens", async () => {
  const r = await ui(
    `
    baton.command("todo");
    await U(() => $$(".td").length === 5);
    // What has been read keeps a mark in the list of sessions as long as its question is open.
    R.marks = await U(() => $$(".row-s .dot-q").length);
    R.mark = $(".row-s .dot-q").title;
    R.closed = $$(".td-in").length;
    B("Answer", ${row("Shall I send it")}).click();
    const p = await U(() => $(".td-in", ${row("Shall I send it")}));
    R.end = $(".td-end", p).textContent;
    R.focus = document.activeElement === $("input", p);
    R.wide = document.documentElement.scrollWidth <= innerWidth;
    await W(650);
    (${on("Yes", "p")}).click();
    await U(() => $$(".td").length === 4);
    R.toast = txt(".toast");
    // The next one has opened by itself, and its buttons wait until it can have been read.
    const n = await U(() => $(".td-in"));
    R.next = $("b", n.closest(".td")).textContent;
    R.one = $$(".td-in").length;
    ${on("Yes", "n")};
    K($("input", n), "Escape");
    await U(() => !$(".td-in"));
    R.still = $$(".td").length;
    `,
    "todo-answer",
  );
  expect(r.marks).toBe(1);
  expect(r.mark).toContain("Asked you something");
  expect(r.closed).toBe(0);
  expect(r.end).toContain("The totals of all stations agree.");
  expect(r.end).toContain("Shall I send it to the committee now?");
  expect(r).toMatchObject({ focus: true, wide: true, one: 1, still: 4 });
  expect(r.toast).toContain("Answered");
  // The newest one: what the History has written about the mast, which leads to the question that its answer ends with.
  expect(r.next).toBe("Decide whether the blocks are oiled");
  await has(report, "You said Yes");
  expect(await lines()).not.toContain("Shall I send it to the committee now?");
}, 60000);

it("in the window: a choice has no Yes and No; what is typed is sent with Return and is still there when the line is opened again", async () => {
  const r = await ui(`
    baton.command("todo");
    await U(() => $$(".td").length === 4);
    B("Answer", ${row("Do you want")}).click();
    const p = await U(() => $(".td-in", ${row("Do you want")}));
    R.buttons = $$(".td-say button", p).map((b) => b.textContent.trim());
    R.off = B("Send", p).disabled;
    V($("input", p), "The blue");
    B("Answer", ${row("Do you want")}).click();
    await U(() => !$(".td-in"));
    B("Answer", ${row("Do you want")}).click();
    const q = await U(() => $(".td-in", ${row("Do you want")}));
    R.kept = $("input", q).value;
    V($("input", q), "The blue one");
    ${on("Send", "q")};
    K($("input", q), "Enter");
    await U(() => $$(".td").length === 3);
  `);
  expect(r.buttons).toEqual(["Send"]);
  expect(r).toMatchObject({ off: true, kept: "The blue" });
  await has(colours, "You said The blue one");
}, 60000);

it("on the phone: every button of an answer is on the screen, also on a narrow one, and it answers", async () => {
  const r = await ui(
    `
    (await U(() => B("Control", $(".tabs")))).click();
    (await U(() => $$(".tile").find((x) => x.textContent.includes("To do")))).click();
    await U(() => ${row("Shall I set the second")});
    B("Answer", ${row("Shall I set the second")}).click();
    const p = await U(() => $(".td-in"));
    await W(700);
    R.buttons = $$(".td button, .td input").length;
    R.off = $$(".td button, .td input").filter((b) => { const x = b.getBoundingClientRect(); return x.left < -1 || x.right > innerWidth + 1 || x.width < 20; }).length;
    R.wide = document.documentElement.scrollWidth <= innerWidth;
    R.end = $(".td-end", p).textContent.includes("The anchor holds in this wind.");
    (${on("Yes", "p")}).click();
    await U(() => !${row("Shall I set the second")});
    `,
    { url: px.url, size: "320x640", name: "todo-answer-phone" },
  );
  expect(r.buttons).toBeGreaterThanOrEqual(6); // tick, the line, Answer, Yes, No, the field, Send
  expect(r).toMatchObject({ off: 0, wide: true, end: true });
  await has(anchor, "You said Yes");
  expect(await lines()).not.toContain("Shall I set the second one too?");
}, 60000);

// The summary comes last: what it has read is noted by it, and a question that its model does not count as waiting leaves the list then
// (core/overview.ts). The questions above are answered before that.
it("on the page with the summary: a line that the History has written is answered there, through the question of its session", async () => {
  const r = await ui(
    `
    baton.command("overview");
    const line = await U(() => ${row("Decide whether the blocks")});
    R.ticks = $$(".ovw-w .td-tick, .ovw-w [title=Dismiss]").length;
    B("Answer", line).click();
    const p = await U(() => $(".ovw-w .td-in"));
    R.end = $(".td-end", p).textContent.includes("Shall I oil the blocks as well?");
    (${on("No", "p")}).click();
    await U(() => !${row("Decide whether the blocks")});
    `,
    "todo-answer-summary",
  );
  expect(r).toEqual({ ticks: 0, end: true });
  await has(mast, "You said No");
}, 60000);
