// What a finger does on the phone: rows drawn to the side, sheets drawn away, pages drawn down; the bar with its places, and Control. And that a
// phone which may only look is offered none of what it may not do. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { S, call, down, has, start, until, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";

let px: Proxied,
  only: Proxied,
  a = "",
  b = "",
  c = "",
  busy = "";
beforeAll(async () => {
  network({ BATON_AWAY: "0" });
  await up();
  [a, b, c] = await Promise.all([start("claude-1", "First sail"), start("claude-2", "Second sail"), start("claude-1", "Third sail")]);
  await Promise.all([has(a, "You said First sail"), has(b, "You said Second sail"), has(c, "You said Third sail")]);
  busy = await start("claude-2", "question about the sails"); // waits for an answer, so it is at work
  await until(() => S.get(busy)?.pending.length);
  await call("phonesOn", { on: true });
  px = proxy(PORT, NAME, OWNER, await pair("act"));
  only = proxy(PORT, NAME, OWNER, await pair("view"));
}, 25000);
afterAll(async () => {
  px?.stop();
  only?.stop();
  await down();
});

const size = "390x844",
  LIB = `
  /** The clock of a hidden page soon ticks once a second only. A message to itself arrives at once. */
  const mail = new MessageChannel(), hop = () => new Promise((r) => { mail.port1.onmessage = r; mail.port2.postMessage(0); });
  const nap = async (ms) => { for (const t = Date.now(); Date.now() - t < ms; ) await hop(); };
  const row = (t) => $$(".row-s").find((x) => x.textContent.includes(t));
  const tab = async (t) => { (await U(() => $$(".tabs button").find((x) => x.textContent.includes(t)))).click(); await U(() => txt(".ph h1").startsWith(t)); };
  /** A finger from here to there. "up": it is lifted at the end. */
  const draw = async (e, x0, y0, x1, y1, up = true) => {
    const f = (t, x, y) => e.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 5, isPrimary: true, button: 0, pointerType: "touch", clientX: x, clientY: y }));
    f("pointerdown", x0, y0);
    for (let i = 1; i <= 6; i++) { f("pointermove", x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * i) / 6); await nap(12); }
    if (up) { f("pointerup", x1, y1); e.click(); } // a real finger is followed by a click, which must not open the session
    await nap(40);
  };
  const side = (t, dx, from) => { const e = row(t).querySelector(".hit-a"), r = row(t).getBoundingClientRect(), x = from ?? (dx < 0 ? 340 : 60), y = r.top + 30; return draw(e, x, y, x + dx, y); };
  const at = (t) => new DOMMatrix(getComputedStyle(row(t).querySelector(".hit-a")).transform).e;
`,
  phone = (js: string, name?: string, p = px) => ui(LIB + js, { url: p.url + "/", size, name });

it("a row that is drawn to the side shows its buttons, and Archive can be undone", async () => {
  const r = await phone(
    `await tab("Sessions");
    await U(() => row("First sail"));
    await side("First sail", -120);
    R.open = at("First sail");
    R.here = !!$(".tabs"); // the session was not opened
    R.buttons = [...row("First sail").querySelectorAll(".swp-a button")].map((x) => x.textContent);
    // Another one closes it.
    await side("Second sail", -120);
    R.one = [at("First sail"), at("Second sail")];
    row("Second sail").querySelector(".pin").click();
    await U(() => at("Second sail") === 0);
    await side("First sail", -120);
    row("First sail").querySelector(".arc").click();
    await U(() => !row("First sail"));
    B("Undo", $(".toast")).click();
    await U(() => row("First sail"));`,
    "studio-swipe",
  );
  expect(r).toEqual({ open: -156, here: true, buttons: ["Unread", "Pin", "Archive"], one: [0, -156] });
  await until(() => S.get(b)?.pinned && !S.get(a)?.archived);
}, 20000);

it("drawn far it is archived at once; to the other side it is marked as unread", async () => {
  await phone(
    `await tab("Sessions");
    await U(() => row("Third sail"));
    await side("Third sail", 110);
    await U(() => row("Third sail").classList.contains("unread"));
    await side("Third sail", -260);
    await U(() => !row("Third sail"));`,
  );
  await until(() => S.get(c)?.archived);
  await call("archive", { uid: c, v: false });
}, 20000);

it("what is at work stays, a finger that scrolls opens nothing, and the edge belongs to the way back", async () => {
  const r = await phone(
    `await tab("Sessions");
    await U(() => row("question about the sails"));
    await side("question about the sails", -260);
    R.said = await U(() => txt(".toast span"));
    await U(() => at("question about the sails") === 0);
    const e = row("First sail").querySelector(".hit-a"), y = row("First sail").getBoundingClientRect().top + 30;
    await draw(e, 200, y, 215, y + 160, false);
    R.down = at("First sail");
    e.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 5, isPrimary: true, clientX: 215, clientY: y + 160 }));
    await draw(e, 8, y, 190, y, false);
    R.edge = at("First sail");`,
  );
  expect(r).toEqual({ said: "It is still at work, so it stays", down: 0, edge: 0 });
  expect(S.get(busy)?.archived).toBe(false);
}, 20000);

it("a sheet is drawn away by its head, and comes back when that was not meant", async () => {
  const r = await phone(
    `await U(() => $(".fab"));
    $(".fab").click();
    const h = await U(() => $(".sheet > header"));
    const y = h.getBoundingClientRect().top + 12;
    await draw(h, 150, y, 150, y + 60, false);
    R.with = Math.round(new DOMMatrix(getComputedStyle($(".sheet")).transform).f);
    h.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 5, isPrimary: true, clientX: 150, clientY: y + 60 }));
    await nap(30);
    R.back = [!!$(".sheet"), $(".sheet").style.transform];
    await draw(h, 150, y, 150, y + 320, false);
    h.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 5, isPrimary: true, clientX: 150, clientY: y + 320 }));
    await U(() => !$(".sheet"));
    R.gone = true;`,
    "studio-sheet",
  );
  expect(r).toEqual({ with: 60, back: [true, ""], gone: true });
}, 20000);

it("four places, and everything else in Control, each with the way back", async () => {
  const r = await phone(
    `R.places = (await U(() => $$(".tabs button").length && $$(".tabs button"))).map((x) => x.textContent.replace(/\\d+$/, ""));
    await tab("Control");
    await U(() => txt(".hub .big") !== "–");
    R.tiles = $$(".hub .tile").map((x) => x.querySelector("header, b").textContent.replace(/\\d+$/, ""));
    R.rings = $$(".hub .rings svg").length;
    $$(".hub .tile")[0].click();
    await U(() => txt(".ph h1") === "Capacity");
    R.back = txt(".backb");
    R.on = txt(".tabs .on").replace(/\\d+$/, "");
    $(".backb").click();
    await U(() => $(".hub"));
    // Its own light and dark, which only this phone knows.
    $$(".hub .tile").at(-1).click();
    await U(() => txt(".ph h1") === "This phone");
    B("Dark", $(".page")).click();
    R.dark = [document.documentElement.dataset.theme, localStorage.getItem("baton.theme"), getComputedStyle(document.body).backgroundColor];
    R.bar = [...new Set($$('meta[name="theme-color"]').map((x) => x.content))];`,
    "studio-control",
  );
  expect(r).toEqual({
    places: ["Now", "Sessions", "Ideas", "Control"],
    tiles: ["Capacity", "Machines", "Insights", "Relay", "To do", "Suggest", "This phone"],
    rings: 3,
    back: "Control",
    on: "Control",
    dark: ["dark", "dark", "rgb(15, 17, 21)"],
    bar: ["rgb(15, 17, 21)"],
  });
  expect((await call("boot")).prefs.theme).toBe("system"); // the Mac keeps its own
}, 20000);

it("the last hours stand in Control, and as a whole under Relay; also for a phone that may only look", async () => {
  for (const p of [px, only]) {
    const r = await phone(
      `await tab("Control");
      const t = await U(() => $$(".hub .tile").find((x) => x.textContent.startsWith("Relay") && $(".day.small .ch", x)));
      R.asks = !!$(".ch .wait", t);
      t.click();
      const d = await U(() => $(".dayp .ch") && $(".dayp"));
      R.head = [txt(".dayp h2"), $(".seg .on", d).textContent];
      R.lanes = $$(".day-l > .badge", d).length;
      R.fits = document.documentElement.scrollWidth <= innerWidth && d.getBoundingClientRect().right <= innerWidth;
      $$("button.ch", d).find((x) => x.title.startsWith("question about the sails")).click();
      await U(() => txt(".ses .ttl h1") === "question about the sails");
      R.opened = true;`,
      p === px ? "studio-day" : undefined,
      p,
    );
    expect(r).toEqual({ asks: true, head: ["Last 12 hours", "12h"], lanes: 3, fits: true, opened: true });
  }
}, 30000);

it("the answer to a request stands above the bar on the smallest phone, and what lies below it is announced", async () => {
  const see = (size: string) =>
    ui(
      `${LIB}
      const pos = (q) => $(q).getBoundingClientRect(), f = await U(() => $(".now .pend footer button")), b = f.getBoundingClientRect();
      await nap(150);
      R.above = b.bottom <= pos(".dock").top;
      R.mine = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest("button") === f;
      R.first = pos(".now .pend").bottom <= pos(".askbar").top; // whoever waits comes before the field for something new
      R.more = !!$(".pend-more");
      // At the end of it nothing is left to announce.
      for (let i = 0; i < 30 && $(".pend-more"); i++) { $(".pend-b").scrollTop = 9999; $(".page").scrollTop += 60; await nap(40); }
      R.end = !$(".pend-more") && pos(".pend-b").bottom <= pos(".pend footer").top + 8;`,
      { url: px.url + "/", size, name: `studio-ask-${size}` },
    );
  expect(await Promise.all([see("320x540"), see("440x956")])).toEqual([
    { above: true, mine: true, first: true, more: true, end: true },
    { above: true, mine: true, first: true, more: false, end: true },
  ]);
}, 25000);

it("the phone sees what is in use on a machine", async () => {
  const r = await phone(
    `await tab("Control");
    (await U(() => $$(".tile").find((x) => x.textContent.includes("Machines")))).click();
    (await U(() => $$(".mc").find((x) => x.textContent.includes("This Mac") && $(".gs", x)))).click();
    await U(() => $(".mtile .flw path"));
    R.tiles = $$(".mtile > span:first-child").map((x) => x.textContent).slice(0, 2);
    R.wide = $(".mbody").scrollWidth > $(".mbody").clientWidth;`,
    "studio-machine-phone",
  );
  expect(r).toEqual({ tiles: ["CPU", "RAM"], wide: false });
}, 20000);

it("a page that is drawn down is asked for anew", async () => {
  const r = await phone(
    `await tab("Sessions");
    const p = $(".page"), touch = (t, y) => { const e = new Event(t, { bubbles: true }); e.touches = [{ clientX: 200, clientY: y }]; p.dispatchEvent(e); };
    touch("touchstart", 200);
    touch("touchmove", 230);
    R.little = +$(".pullr").style.opacity > 0.3;
    for (let y = 240; y < 420; y += 30) touch("touchmove", y);
    R.mark = $(".pullr").style.opacity;
    p.dispatchEvent(new Event("touchend"));
    await U(() => $(".pullr").classList.contains("go"));
    await U(() => $(".pullr").style.opacity === "0", 9000);
    R.there = !!row("First sail") && !$(".lostbar");`,
  );
  expect(r).toEqual({ little: true, mark: "1", there: true });
}, 25000);

it("a page that slept while Baton was updated begins anew at the same place, but not in the middle of a sentence", async () => {
  // It says that it is an older one than what the Mac has. Then the phone is taken up again.
  const wakes = (written: string, stay?: number) =>
    ui(
      `${LIB}
      R.anew = !!sessionStorage.getItem("baton.page");
      if (R.anew) R.at = await U(() => txt(".ses .ttl h1"));
      else {
        await tab("Sessions");
        (await U(() => row("First sail"))).querySelector(".hit-a").click();
        const box = await U(() => $(".comp textarea"));
        Object.defineProperty(document, "visibilityState", { get: () => "visible" });
        const up = () => document.dispatchEvent(new Event("visibilitychange"));
        up(); // the same build: nothing happens
        await nap(400);
        V(box, ${JSON.stringify(written)});
        $('script[src^="/app.js"]').src = "/app.js?v=older";
        up();
        ${stay ? "" : "await nap(1200); R.text = box.value; R.anew = !!sessionStorage.getItem('baton.page');"}
      }`,
      { url: px.url + "/", size, stay },
    );
  expect(await Promise.all([wakes("Half a sent"), wakes("", 6)])).toEqual([
    { anew: false, text: "Half a sent" },
    { anew: true, at: "First sail" },
  ]);
}, 30000);

it("a phone that may only look has no button for new sessions, and its rows stay where they are", async () => {
  const r = await phone(
    `await tab("Sessions");
    await U(() => row("First sail"));
    R.plus = !!$(".fab");
    R.behind = $$(".swp-a").length;
    await side("First sail", -200);
    R.at = $(".row-s .hit-a") ? at("First sail") : "opened";`,
    undefined,
    only,
  );
  expect(r).toMatchObject({ plus: false, behind: 0 });
  expect(S.get(a)?.archived).toBe(false);
}, 20000);
