// The page of what waits for the owner, in the window and on the phone. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, home, idle, start, up, until } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";

let px: Proxied;
/** Noon today on the clock of this computer, which the core has too, also when the tests run under another one. */
const noon = Bun.spawnSync(["/bin/date", "+%Y-%m-%dT12:00"], { env: {} }).stdout.toString().trim(),
  day = (n: number) => {
    const d = new Date(noon);
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  },
  left = async () => ((await call("todo")) as any[]).map((x) => x.text),
  /** The line that begins like this, inside the page. */
  row = (t: string) => `$$(".td").find((x) => $("b", x).textContent.startsWith(${JSON.stringify(t)}))`;
beforeAll(async () => {
  sorterOn(home, data);
  network({ BATON_AWAY: "0" });
  Object.assign(extra, { BATON_TODO_WAIT: "40", BATON_HISTORY_TICK: "600000", BATON_IDEAS_WAIT: "400" });
  await up();
  await call("prefs", { reserve: {} });
  for (const account of ["claude-1", "claude-2"]) await call("caps", { account, force: true });
  const asks = await start("claude-2", "question about the sails");
  await until(() => S.get(asks)?.pending.length);
  const long = "Decide whether the figure with the long caption about collision rates goes into chapter 6 or into the appendix",
    u = await start("claude-1", `Due ${day(0)} WAITS(${long}|${day(0)}|${day(0)}) WAITS(Send the draft to Dana)`);
  await idle(u);
  await call("historyRefreshOne", { uid: u });
  await call("suggestRun", { scope: "all" });
  const q = await start("claude-1", "All is well. Shall I keep the old cache of the solver?");
  await idle(q);
  await call("ideaPour", { text: "todo call the bank #Money" });
  await call("phonesOn", { on: true });
  px = proxy(PORT, NAME, OWNER, await pair("act"));
}, 30000);
afterAll(async () => {
  px?.stop();
  await down();
});

it("in the window: suggestions and ideas are put there, and the bar says that something is due today", async () => {
  const r = await ui(
    `
    baton.command("suggest");
    const card = await U(() => $$(".sg-card").find((x) => x.textContent.includes("Automate regression check")));
    B("To do", card).click();
    await U(() => !$$(".sg-card").some((x) => x.textContent.includes("Automate regression check")));
    B("Close", $(".sheet > footer")).click();
    await U(() => !$(".sheet"));
    baton.command("ideas");
    (await U(() => $$(".id-row .ln-m").find((x) => x.textContent.includes("call the bank")))).click();
    (await U(() => $('.acts [title="More"]'))).click();
    (await U(() => B("Put on the to-do list"))).click();
    const nav = $(".nav[aria-label='To do']");
    await U(() => $(".cnt", nav)?.textContent === "6");
    R.tone = $(".cnt", nav).className;
    nav.click();
    await U(() => $$(".td").length === 6);
    R.heads = $$(".tds h2").map((x) => x.firstChild.textContent);
    R.first = $$(".td b").slice(0, 2).map((x) => x.textContent);
    R.due = txt(".td-due.td-late");
    R.wide = document.documentElement.scrollWidth <= innerWidth;
    await W(700);
    `,
    "todo",
  );
  expect(r.tone).toContain("need");
  expect(r.heads).toEqual(["With a deadline", "Agents that stand still", "Everything else"]);
  expect(r.first[0]).toStartWith("Decide whether the figure");
  expect(r.first[1]).toBe("Which one?");
  expect(r.due).toBe("Today");
  expect(r.wide).toBe(true);
}, 40000);

it("in the window: ticked off and back, a date, dismissed, a suggestion begins, and a line leads to its session", async () => {
  const r = await ui(`
    baton.command("todo");
    await U(() => $$(".td").length === 6);
    $(".td-tick", ${row("Send the draft")}).click();
    await U(() => $$(".td").length === 5);
    B("Undo", await U(() => $(".toast"))).click();
    await U(() => $$(".td").length === 6);
    $(".td-due", ${row("Send the draft")}).click();
    const f = await U(() => document.activeElement?.matches(".td-date") && document.activeElement);
    f.value = "${day(3)}";
    f.blur();
    await U(() => $$(".td-due:not(.none)").length === 2);
    R.dated = $$(".td b")[1].textContent;
    $('[title="Dismiss"]', ${row("call the bank")}).click();
    await U(() => $$(".td").length === 5);
    $(".ln-m", ${row("Automate regression")}).click();
    await U(() => txt(".sheet h2") === "New session");
    R.prompt = $(".sheet textarea").value.includes("regression check");
    B("Cancel", $(".sheet > footer")).click();
    await U(() => !$(".sheet"));
    $(".ln-m", ${row("Shall I")}).click();
    await U(() => $(".comp textarea"));
    R.at = await U(() => txt(".user .ut"));
  `);
  expect(r.dated).toStartWith("Send the draft");
  expect(r.prompt).toBe(true);
  expect(r.at).toContain("old cache");
  expect(await left()).toContain("Automate regression check"); // the sheet was cancelled, so it still waits
  expect((await call("ideas")).list.find((x: any) => x.title === "call the bank").stage).toBe("open"); // only the line has gone
}, 60000);

it("in the window: nothing waits", async () => {
  const ids = ((await call("todo")) as any[]).map((x) => x.id);
  await call("todoSettle", { ids });
  const r = await ui(
    `
    baton.command("todo");
    R.page = await U(() => txt(".page").includes("Nothing waits for you"));
    R.cnt = !!$(".nav[aria-label='To do'] .cnt");
    `,
    "todo-empty",
  );
  expect(r).toEqual({ page: true, cnt: false });
  await call("todoBack", { ids });
}, 20000);

it("on the phone: the tile in Control says what is first, and lines are ticked off there", async () => {
  const r = await ui(
    `
    (await U(() => B("Control", $(".tabs")))).click();
    const tile = await U(() => $$(".tile").find((x) => x.textContent.includes("To do")));
    R.tile = tile.textContent;
    tile.click();
    await U(() => $$(".td").length === 5);
    await W(700);
    R.off = $$(".td button").filter((b) => { const x = b.getBoundingClientRect(); return x.left < -1 || x.right > innerWidth + 1; }).length;
    R.dates = $$("button.td-due").length;
    `,
    { url: px.url, size: "390x844", name: "todo-phone" },
  );
  expect(r.tile).toContain("Decide whether the figure");
  expect(r).toMatchObject({ off: 0, dates: 0 });
  await ui(
    `
    (await U(() => B("Control", $(".tabs")))).click();
    (await U(() => $$(".tile").find((x) => x.textContent.includes("To do")))).click();
    await U(() => $$(".td").length === 5);
    $(".td-tick", ${row("Send the draft")}).click();
    await U(() => $$(".td").length === 4);
    await W(500);
    `,
    { url: px.url, size: "320x640", name: "todo-phone-narrow" },
  );
  expect(await left()).not.toContain("Send the draft to Dana");
}, 60000);
