// The button above the list of sessions and its page. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, home, idle, say, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

let a = "";
beforeAll(async () => {
  sorterOn(home, data);
  Object.assign(extra, { BATON_TODO_WAIT: "40", BATON_HISTORY_TICK: "600000", BATON_IDEAS_WAIT: "400" });
  await up();
  await call("prefs", { reserve: {} });
  for (const account of ["claude-1", "claude-2"]) await call("caps", { account, force: true });
  a = await start("claude-1", "Check the solver WAITS(Send the draft of the long chapter about collision rates to Dana)");
  await idle(a);
  const asks = await start("claude-2", "question about the sails");
  await until(() => S.get(asks)?.pending.length);
  await call("ideaPour", { text: "todo call the bank #Money" });
}, 30000);
afterAll(down);

it("one click opens the page and fills it, and nothing can be ticked off there", async () => {
  const r = await ui(
    `
    (await U(() => $('.side-t button[title="Summary of recent sessions"]'))).click();
    await U(() => $(".ovw"));
    R.waitsAtOnce = $$(".ovw-w .td").length;
    await U(() => $$(".ovw li").length > 1);
    await U(() => $$(".ovw-w .td").some((x) => x.textContent.includes("Send the draft")));
    R.order = !!($(".ovw").compareDocumentPosition($(".ovw-w")) & Node.DOCUMENT_POSITION_FOLLOWING);
    R.ticks = $$(".ovw-w .td-tick, .ovw-w [title=Dismiss], .ovw-w button.td-due").length;
    R.lines = $$(".ovw-w .td b").map((x) => x.textContent);
    R.found = $$(".ovw li").map((x) => x.textContent).filter((x) => x.includes("Check the solver")).length;
    R.fits = document.documentElement.scrollWidth <= innerWidth;
    await W(500);
    `,
    "overview",
  );
  expect(r.waitsAtOnce).toBeGreaterThan(0);
  expect(r.order).toBe(true);
  expect(r.ticks).toBe(0);
  expect(r.lines).toContain("Send the draft of the long chapter about collision rates to Dana");
  expect(r.lines.some((x: string) => x.includes("bank"))).toBe(false);
  expect(r.found).toBe(1);
  expect(r.fits).toBe(true);
}, 25000);

it("the next look marks what has changed", async () => {
  await say(a, "And the next step");
  const r = await ui(
    `
    (await U(() => $('.side-t button[title="Summary of recent sessions"]'))).click();
    const mine = () => $$(".ovw li").find((x) => x.textContent.includes("Check the solver"));
    await U(() => mine()?.classList.contains("ovw-new"));
    R.marked = $$(".ovw-new").length;
    R.all = $$(".ovw li").length;
    await W(500);
    `,
    "overview-again",
    "dark",
  );
  expect(r.marked).toBe(1);
  expect(r.all).toBeGreaterThan(1);
}, 25000);

it("a finding leads to its session", async () => {
  const r = await ui(`
    (await U(() => $('.side-t button[title="Summary of recent sessions"]'))).click();
    const mine = await U(() => $$(".ovw li").find((x) => x.textContent.includes("Check the solver")));
    $("button", mine).click();
    await U(() => $$(".turn").length > 0);
    R.opened = $(".view").textContent.includes("And the next step");
  `);
  expect(r.opened).toBe(true);
}, 25000);

it("the header of the list has room for all its buttons, also when the list is as narrow as it can be", async () => {
  await call("ui", { sideW: 100 });
  const r = await ui(
    `
    const head = await U(() => $(".side-t"));
    await U(() => $$("button", head).length === 4);
    await W(300);
    const box = head.getBoundingClientRect();
    R.over = $$("button", head).filter((x) => x.getBoundingClientRect().right > box.right + 0.5).length;
    const h = $("h2", head).getBoundingClientRect(), first = $("button", head).getBoundingClientRect();
    R.apart = first.left - h.right >= -0.5 && $("h2", head).scrollWidth <= $("h2", head).clientWidth + 1;
    `,
    { name: "overview-narrow" },
  );
  expect(r).toMatchObject({ over: 0, apart: true });
}, 20000);
