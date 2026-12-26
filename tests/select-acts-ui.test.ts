// Merging and deleting what is selected in the list, in the real interface. BATON_SHOTS=<folder> keeps the pictures.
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

it("merge: the sheet says what goes along, one can be left out, and the new session opens", async () => {
  const works = await start("claude-2", "long thought");
  await until(() => S.get(works)?.status === "working");
  const r = await ui(
    `${LIB}
    await U(() => row("Stability of the drift") && row("long thought"));
    for (const t of ["Compare the two grids", "Stability of the drift", "long thought"]) click(row(t), { metaKey: true });
    await U(() => count() === "3 selected");
    bar("Merge").click();
    await U(() => $(".sheet .mrg"));
    R.title = txt(".sheet h2");
    R.blocked = [txt(".sheet .hint").includes("still at work"), B("Merge", $(".sheet > footer")).disabled];
    $$(".mrg li").find((x) => x.textContent.includes("long thought")).querySelector("button").click();
    await U(() => B("Read or change the text") && $(".ag.on"));
    // The oldest first.
    R.rows = $$(".mrg li").map((x) => [x.querySelector("b").textContent.slice(0, 9), x.children[3].textContent.replace(/, .*/, "")]);
    B("Read or change the text").click();
    await U(() => $(".brief"));
    R.text = $(".brief").value.includes("[Baton: 2 sessions merged]") && $(".brief").value.includes("14 passed in 3.21s");
    R.name = $('[aria-label="Name"]').value;
    // The latest of them says in which folder it goes on.
    R.folder = txt(".sheet .folders .chip").trim();
    $$(".ag").find((x) => x.textContent.includes("Claude 1")).click();
    await U(() => $(".ag.on").textContent.includes("Claude 1"));
    await U(() => $(".mrg li > span:last-of-type").textContent.includes("complete"));
    V($('[aria-label="Name"]'), "Grids and stability");
    V($$(".sheet input.field").at(-1), "Compare their results");
    B("Hide the text").click();
    $(".sheet-b").scrollTop = 0;
    await W(60);`,
    "select-merge",
  );
  expect(r).toMatchObject({
    title: "Merge 3 sessions",
    blocked: [true, true],
    rows: [
      ["Stability", "complete"],
      ["Compare t", "complete"],
    ],
    text: true,
    name: "Compare the two grids + 1 more",
    folder: "simulations",
  });
  await call("interrupt", { uid: works });
  await idle(works);
  const r2 = await ui(
    `${LIB}
    await U(() => row("Stability of the drift"));
    for (const t of ["Compare the two grids", "Stability of the drift"]) click(row(t), { metaKey: true });
    await U(() => count() === "2 selected");
    bar("Merge").click();
    const ready = () => B("Read or change the text") && $(".ag.on");
    await U(ready);
    $$(".ag").find((x) => x.textContent.includes("Claude 1")).click();
    await U(() => $(".ag.on").textContent.includes("Claude 1"));
    await W(100);
    await U(ready);
    V($('[aria-label="Name"]'), "Grids and stability");
    V($$(".sheet input.field").at(-1), "Compare their results");
    await W(60);
    B("Merge", $(".sheet > footer")).click();
    await U(() => !$(".sheet") && txt(".ttl h1") === "Grids and stability");
    await U(() => $(".relayed"));
    R.head = txt(".relayed header b");
    R.links = $$(".links button").map((x) => x.textContent.slice(0, 11));
    await U(() => !row("Stability of the drift"));
    R.gone = !row("Compare the two grids");
    $(".links button").click();
    await U(() => $(".limit") && txt(".limit").includes("went on in a new session"));
    R.old = true;`,
    "select-merged",
  );
  expect(r2).toEqual({ head: "2 sessions merged", links: ["Merged from", "Merged from"], gone: true, old: true });
  const n = [...S.values()].find((s) => s.title === "Grids and stability")!;
  expect(n.account).toBe("claude-1");
  expect([S.get(a).next, S.get(main).next]).toEqual([n.uid, n.uid]);
}, 60000);

it("delete: it is said what becomes of each, Undo brings them back, and the settings keep the rest", async () => {
  const [ag, t] = await Promise.all([start("gemini-antigravity", "Short echo"), start("claude-1", "background watch")]);
  await idle(ag);
  await until(() => S.get(t)?.status === "idle" && S.get(t)?.timers?.length === 1);
  const r = await ui(
    `${LIB}
    baton.command("open", ${JSON.stringify(b)});
    await U(() => txt(".ttl h1") === "Plot the density" && row("Short echo") && row("background watch"));
    for (const t of ["Short echo", "background watch"]) click(row(t), { metaKey: true });
    await U(() => count() === "3 selected");
    bar("Delete").click();
    await U(() => $(".dels") && $(".sheet p"));
    R.title = txt(".sheet h2");
    R.names = $$(".dels b").map((x) => x.textContent);
    R.says = $$(".sheet-b p").map((x) => x.textContent);`,
    "select-delete",
  );
  expect(r).toEqual({
    title: "Delete 3 sessions?",
    names: ["Plot the density", "Short echo", "background watch"],
    says: [
      "Baton keeps 2 of them for 30 days. Until then you can put them back, in Settings.",
      "Antigravity deletes 1 of them right away and for good. This cannot be undone.",
      "1 timer of an agent ends.",
      "Files that the agents have changed stay as they are.",
    ],
  });
  const r2 = await ui(
    `${LIB}
    baton.command("open", ${JSON.stringify(b)});
    await U(() => txt(".ttl h1") === "Plot the density");
    const del = async () => {
      $(".dots", row("Plot the density").parentElement).click();
      (await U(() => B("Delete", row("Plot the density").parentElement))).click();
      await U(() => $(".dels"));
      B("Delete", $(".sheet > footer")).click();
      await U(() => !$(".sheet") && !row("Plot the density"));
    };
    await del();
    R.now = !$(".ttl h1"); // what is gone is not shown any more
    R.toast = $(".toast span").textContent;
    B("Undo").click();
    await U(() => row("Plot the density"));
    await del();
    baton.command("settings");
    (await U(() => B("Deleted sessions (1)"))).click();
    const l = await U(() => $$(".ln").find((x) => x.textContent.includes("Plot the density")));
    R.line = l.textContent.includes("deleted just now") && l.textContent.includes("30 days");
    l.scrollIntoView();
    B("Put back", l).click();
    await U(() => row("Plot the density") && !B("Deleted sessions"));
    R.back = true;`,
  );
  expect(r2).toEqual({ now: true, toast: "1 session deleted", line: true, back: true });
}, 50000);
