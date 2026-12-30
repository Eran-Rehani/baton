// Sessions that are carried with the pointer: into a folder and back, beside another one, and nowhere at all.
import { afterAll, beforeAll, expect } from "bun:test";
import { S, call, down, h, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const main = "claude-work:" + h.main,
  of = (t: string) => [...S.values()].find((s) => s.title.startsWith(t))!;
let folder = "";
beforeAll(async () => {
  await up();
  folder = await call("folderPut", { name: "Report", uids: [of("Check the citations").uid] });
  await until(() => of("Check the citations").folder === folder);
}, 25000);
afterAll(down);

const LIB = `
  const P = (e, t, x, y) => e.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, isPrimary: true, pointerId: 1, pointerType: "mouse", clientX: x, clientY: y }));
  const row = (t) => $$(".side .row-s").find((r) => r.textContent.includes(t));
  const sec = (t) => $$(".side .sec").find((s) => s.querySelector(".sec-h").textContent.startsWith(t));
  const mid = (e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
  let at = [0, 0];
  const hold = async (t, x, y) => {
    const e = (await U(() => row(t))).querySelector(".hit-a"), [a, b] = mid(e);
    P(e, "pointerdown", a, b);
    for (let i = 1; i <= 6; i++) P(window, "pointermove", a + ((x - a) * i) / 6, b + ((y - b) * i) / 6);
    at = [x, y];
    await W(60);
  };
  // As the browser does it: the pointer goes up, and a click follows on what lies below.
  const drop = async () => { P(window, "pointerup", ...at); document.elementFromPoint(...at)?.click(); await W(120); };
  // What is let go flies to its place, or back, for up to a third of a second. A copy of what hung on the pointer does that.
  const landed = () => U(() => !$(".carried"), 2000);
`;

it("into a folder, where it is seen what would take it, and back with Undo", async () => {
  const r = await ui(
    `${LIB}
    await U(() => sec("Report"));
    R.none = !!$(".carried");
    await hold("Parse the new", ...mid(sec("Report")));
    R.hangs = txt(".carried b");
    R.takes = $$(".sec.take").map((x) => x.querySelector("[dir]").textContent);
    R.gap = row("Parse the new").classList.contains("gone");
    await drop();
    await U(() => sec("Report").textContent.includes("Parse the new"));
    R.said = await U(() => txt(".toast span"));
    await landed();
    R.over = [!!$(".carried"), document.documentElement.classList.contains("carrying"), !!$(".sec.take")];
    // Nothing was opened by letting it go.
    R.page = $(".nav.on").title;
    B("Undo", $(".toast")).click();
    await U(() => !sec("Report").textContent.includes("Parse the new"));`,
  );
  expect(r).toEqual({
    none: false,
    hangs: "Parse the new usage format",
    takes: ["Report"],
    gap: true,
    said: "1 session moved to “Report”",
    over: [false, false, false],
    page: "Now",
  });
  await until(() => !of("Parse the new").folder);
}, 20000);

it("a closed folder opens below it, its own folder takes nothing, and outside of the folders it is taken out", async () => {
  const r = await ui(
    `${LIB}
    const f = await U(() => sec("Report"));
    f.querySelector("[aria-expanded]").click();
    await U(() => !sec("Report").querySelector(".row-s"));
    await hold("Parse the new", ...mid(sec("Report")));
    await U(() => sec("Report").querySelector(".row-s"));
    R.opened = true;
    K(document.body, "Escape");
    await landed();
    R.escaped = [!!$(".carried"), sec("Report").textContent.includes("Parse the new")];
    // Letting go after that is only that.
    P(window, "pointerup", ...at);
    await hold("Check the citations", ...mid(sec("Report").querySelector(".sec-h")));
    R.same = $$(".sec.take").length;
    P(window, "pointermove", ...(at = mid(sec("Today").querySelector(".sec-h"))));
    await W(60);
    R.out = $$(".sec.take").map((x) => x.querySelector("[dir]").textContent);
    await drop();
    await U(() => !sec("Report").querySelector(".row-s"));
    R.said = await U(() => txt(".toast span"));`,
  );
  expect(r).toEqual({
    opened: true,
    escaped: [false, false],
    same: 0,
    out: ["Today"],
    said: "1 session taken out of the folder",
  });
  await until(() => !of("Check the citations").folder);
}, 20000);

it("onto the page: open, beside the one that is there on the side that is chosen, and in place of one of two", async () => {
  const r = await ui(
    `${LIB}
    const titles = () => $$(".ses .ttl h1").map((x) => x.textContent.slice(0, 9));
    const zone = () => { const z = $(".dropz")?.getBoundingClientRect(), v = $(".view").getBoundingClientRect(); return z && [txt(".dropz span").trim(), Math.round(((z.left + z.width / 2 - v.left) / v.width) * 100)]; };
    const page = (part) => { const v = $(".view").getBoundingClientRect(); return [v.left + v.width * part, v.top + v.height / 2]; };
    await hold("Stability of", ...page(0.5));
    R.first = zone();
    await drop();
    await U(() => titles().length === 1);
    R.one = titles();
    await hold("Stability of", ...page(0.5));
    R.itself = zone() || null;
    K(document.body, "Escape");
    P(window, "pointerup", ...at);
    await hold("Parse the new", ...page(0.2));
    R.left = zone();
    P(window, "pointermove", ...(at = page(0.8)));
    await W(60);
    R.right = zone();
    await drop();
    await U(() => titles().length === 2);
    R.two = titles();
    await hold("Two-column", ...page(0.2));
    R.instead = zone();
    await drop();
    await U(() => titles()[0].startsWith("Two"));
    R.three = titles();`,
    "drag-page",
  );
  expect(r).toEqual({
    first: ["Open", 50],
    one: ["Stability"],
    itself: null,
    left: ["Open beside", 25],
    right: ["Open beside", 75],
    two: ["Stability", "Parse the"],
    instead: ["Open here", 25],
    three: ["Two-colum", "Parse the"],
  });
}, 25000);

it("a small movement is a click, and several that are selected go together", async () => {
  const r = await ui(
    `${LIB}
    const e = (await U(() => row("Parse the new"))).querySelector(".hit-a"), [x, y] = mid(e);
    P(e, "pointerdown", x, y);
    P(window, "pointermove", x + 3, y + 2);
    R.still = !!$(".carried");
    P(window, "pointerup", x + 3, y + 2);
    e.click();
    await U(() => txt(".ses .ttl h1").startsWith("Parse the new"));
    B("Select", $(".side-s")).click();
    await U(() => row("Parse the new").querySelector(".bx"));
    for (const t of ["Parse the new", "Two-column", "Outline of"]) row(t).querySelector(".hit-a").click();
    await U(() => $$(".row-s.choose.on").length === 3);
    await hold("Two-column", ...mid(sec("Report")));
    R.many = [txt(".carried .cnt"), $$(".row-s.gone").length];
    await drop();
    await U(() => sec("Report").querySelectorAll(".row-s").length === 3);
    R.done = !$(".bx");`,
    "drag-many",
  );
  expect(r).toEqual({ still: false, many: ["3", 3], done: true });
  await until(() => [...S.values()].filter((s) => s.folder === folder).length === 3);
  expect(S.get(main).folder).toBeUndefined();
}, 20000);

it("a private session stays where it is, and none is wiped because something was dropped on it", async () => {
  await call("start", { account: "claude-1", cwd: "", prompt: "", private: true }).catch(() => {});
  const uid = await until(() => [...S.values()].find((s) => s.private)?.uid);
  const r = await ui(
    `${LIB}
    baton.command("open", ${JSON.stringify(uid)});
    await U(() => $(".ses-m.priv-s"));
    const v = $(".view").getBoundingClientRect();
    await hold("Stability of", v.left + v.width / 2, v.top + v.height / 2);
    R.hangs = !!$(".carried");
    R.zone = !!$(".dropz");
    await drop();
    await W(200);
    R.stays = !!$(".ses-m.priv-s");`,
  );
  expect(r).toEqual({ hangs: true, zone: false, stays: true });
}, 20000);
