// Selecting several sessions in the real interface, and what the bar below the list does with them. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { S, call, down, h, has, idle, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const main = "claude-work:" + h.main;
let a = "",
  b = "",
  c = "";
beforeAll(async () => {
  await up();
  [a, b, c] = await Promise.all([
    start("claude-1", "Compare the two grids"),
    start("claude-2", "Plot the density"),
    start("claude-1", "List the open questions"),
  ]);
  await Promise.all([
    has(a, "You said Compare the two grids"),
    has(b, "You said Plot the density"),
    has(c, "You said List the open questions"),
  ]);
}, 20000);
afterAll(down);

/** What every script below needs: a row by its title, the bar, and what is selected. */
const LIB = `
  const row = (t) => $$(".side .row-s .hit-a").find((x) => x.textContent.includes(t));
  const click = (e, o = {}) => e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o }));
  const bar = (t) => $$(".selb > div button").find((x) => x.textContent === t);
  const marked = () => [...new Set($$(".side .row-s.choose.on .rt").map((x) => x.textContent))].sort();
  const count = () => txt(".selb header b");
  const secs = () => $$(".side .sec-h > [aria-expanded] > span[dir]").map((x) => x.textContent);
`;

it("⌘ and ⇧ select as in Mail, Escape ends it without stopping the agent, and a plain click opens again", async () => {
  const r = await ui(
    `${LIB}
    baton.command("open", ${JSON.stringify(a)});
    await U(() => txt(".ttl h1") === "Compare the two grids" && row("Plot the density"));
    R.quiet = !$(".selb") && !$(".row-s .bx");
    click(row("Plot the density"), { metaKey: true });
    await U(() => $(".selb"));
    R.open = marked(); // the one that is open belongs to it
    R.title = txt(".ttl h1"); // and stays open
    R.count = count();
    // A click takes one out and puts it in again.
    row("Compare the two grids").click();
    await U(() => count() === "1 selected");
    R.out = marked();
    R.checks = [row("Plot the density").getAttribute("aria-checked"), row("Compare the two grids").getAttribute("aria-checked")];
    // From here to there, in the order of the list.
    const order = $$(".side .row-s .rt").map((x) => x.textContent), first = order[0], last = order.at(-1);
    row(first).click();
    await W(40);
    if (!marked().includes(first)) row(first).click();
    click(row(last), { shiftKey: true });
    await U(() => marked().length === new Set(order).size);
    R.range = true;
    K($(".comp textarea"), "Escape");
    await U(() => !$(".selb"));
    row("Plot the density").click();
    await U(() => txt(".ttl h1") === "Plot the density");
    R.back = true;`,
  );
  expect(r).toEqual({
    quiet: true,
    open: ["Compare the two grids", "Plot the density"],
    title: "Compare the two grids",
    count: "2 selected",
    out: ["Plot the density"],
    checks: ["true", "false"],
    range: true,
    back: true,
  });
}, 30000);

it("a folder: made from a selection, closed, renamed, removed; its sessions stay", async () => {
  const r = await ui(
    `${LIB}
    await U(() => row("Plot the density"));
    B("Select", $(".side-s")).click();
    await U(() => $(".selb") && B("Done", $(".side-s")));
    R.empty = [count(), bar("Folder").disabled, bar("Merge").disabled];
    B("Done", $(".side-s")).click();
    await U(() => !$(".selb") && B("Select", $(".side-s")));
    B("Select", $(".side-s")).click();
    await U(() => $(".selb"));
    row("Plot the density").click();
    row("Compare the two grids").click();
    await U(() => count() === "2 selected");
    bar("Folder").click();
    const t = await U(() => $(".sheet input"));
    R.sheet = txt(".sheet h2");
    V(t, "Report");
    await W(40);
    K(t, "Enter");
    await U(() => !$(".sheet") && !$(".selb") && secs().includes("Report"));
    const fld = () => $$(".side .fld").find((x) => x.textContent.includes("Report"));
    await U(() => $$(".rt", fld()).length === 2);
    R.inside = $$(".rt", fld()).map((x) => x.textContent).sort();
    R.once = $$(".side .rt").filter((x) => x.textContent === "Plot the density").length;`,
    "select-folder",
  );
  expect(r).toEqual({
    empty: ["Select sessions", true, true],
    sheet: "Move 2 sessions to a folder",
    inside: ["Compare the two grids", "Plot the density"],
    once: 1,
  });
  await until(() => S.get(a)?.folder && S.get(a).folder === S.get(b)?.folder);
  const r2 = await ui(
    `${LIB}
    const fld = () => $$(".side .fld")[0];
    await U(() => fld() && $$(".rt", fld()).length === 2);
    $("[aria-expanded]", fld()).click();
    await U(() => !$$(".rt", fld()).length);
    await W(200);`,
  );
  expect(r2).toEqual({});
  const r3 = await ui(
    `${LIB}
    const fld = () => $$(".side .fld")[0];
    // It is still closed in another window.
    await U(() => fld());
    await W(300);
    R.closed = $$(".rt", fld()).length;
    R.n = txt(".fld small");
    // A third one goes in through the menu of its row, and the folder opens to show it.
    const r = row("List the open questions").parentElement;
    row("List the open questions").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    (await U(() => B("Move to a folder", r))).click();
    await U(() => $(".sheet .fold .opt"));
    B("Report", $(".sheet")).click();
    await U(() => !$(".sheet") && $$(".rt", fld()).length === 3);
    $(".sec-h .dots", fld()).click();
    // A new one begins in the folder, and where the latest one there works.
    (await U(() => B("New session in it", fld()))).click();
    const box = await U(() => $(".sheet textarea"));
    R.where = txt(".sheet .folders .chip").trim();
    await U(() => $(".ag.on"));
    $$(".ag").find((x) => x.textContent.includes("Claude 1")).click();
    V(box, "Begin in the folder");
    await U(() => !B("Start", $(".sheet > footer")).disabled);
    B("Start", $(".sheet > footer")).click();
    await U(() => !$(".sheet") && $$(".rt", fld()).some((x) => x.textContent === "Begin in the folder"));
    $(".sec-h .dots", fld()).click();
    (await U(() => B("Rename", fld()))).click();
    const t = await U(() => $(".sheet input"));
    V(t, "Lab");
    await W(40);
    B("Rename", $(".sheet > footer")).click();
    await U(() => !$(".sheet") && secs().includes("Lab"));
    $(".sec-h .dots", fld()).click();
    (await U(() => B("Remove the folder", fld()))).click();
    await U(() => $(".sheet"));
    R.sure = txt(".sheet p");
    B("Remove", $(".sheet > footer")).click();
    await U(() => !$(".sheet") && !$(".fld"));
    R.there = ["Compare the two grids", "Plot the density", "List the open questions"].every((x) => row(x));`,
  );
  expect(r3).toEqual({
    closed: 0,
    n: "2",
    where: "simulations",
    sure: "The 4 sessions in it stay and go back into the list.",
    there: true,
  });
}, 60000);

it("archive and back with Undo; the archive is a list of its own", async () => {
  await call("pin", { uid: c, v: true });
  const r = await ui(
    `${LIB}
    await U(() => row("List the open questions"));
    click(row("List the open questions"), { metaKey: true });
    click(row("Plot the density"), { metaKey: true });
    await U(() => count() === "2 selected");
    bar("Archive").click();
    await U(() => $(".toast") && !row("Plot the density"));
    R.toast = $(".toast span").textContent;
    B("Undo").click();
    await U(() => row("Plot the density") && secs().includes("Pinned"));
    click(row("Plot the density"), { metaKey: true });
    await U(() => count() === "1 selected");
    bar("Archive").click();
    await U(() => !row("Plot the density"));
    // The archive takes the place of the list.
    $('.side-s [title="Filter and group"]').click();
    (await U(() => B("Archive (1)", $(".pop")))).click();
    await U(() => $(".arch") && row("Plot the density"));
    R.only = $$(".side .rt").map((x) => x.textContent);
    click(row("Plot the density"), { metaKey: true });
    await U(() => $(".selb"));
    R.acts = $$(".selb > div small").map((x) => x.textContent);
    bar("Restore").click();
    await U(() => !row("Plot the density"));
    R.none = txt(".side .pad");
    $('[title="Back to the sessions"]').click();
    await U(() => row("Plot the density"));`,
  );
  expect(r).toEqual({
    toast: "2 sessions archived",
    only: ["Plot the density"],
    acts: ["Folder", "Restore", "Merge", "Delete"],
    none: "Nothing is archived",
  });
  expect(S.get(c).pinned).toBe(true);
  await call("pin", { uid: c, v: false });
}, 40000);
