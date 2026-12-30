// The frame of version 4: the rail, a list that can be put away, menus that float, the search with its preview, the appearance, the marks of a
// long conversation, how far an agent has come, and what the menu bar is told. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Glance } from "../core/glance.ts";
import { S, call, down, h, has, idle, say, start, th, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const main = "claude-work:" + h.main,
  TASKS = ["Read the runs", "Fit the rate", "Compare with theory", "Draw the figure"],
  step = (name: string, input: unknown, ms?: number) => "do " + JSON.stringify({ name, input, out: "ok", ms }),
  todo = (n: number) => ({
    todos: TASKS.map((content, i) => ({ content, activeForm: content, status: i < n ? "completed" : i === n ? "in_progress" : "pending" })),
  });
let talk = "",
  works = "";
beforeAll(async () => {
  await up();
  // One agent goes on until it is stopped, with a list of tasks of which one is done.
  writeFileSync(
    join(th, ".story.json"),
    JSON.stringify({
      "Fit the rate for me": [step("TodoWrite", todo(1), 30), step("Bash", { command: "python fit.py", description: "Fits the rate" })],
    }),
  );
  [talk, works] = await Promise.all([start("claude-1", "First request"), start("claude-2", "Fit the rate for me")]);
  await has(talk, "You said First request");
  for (const t of ["Second request", "Third request"]) {
    await say(talk, t);
    await has(talk, `You said ${t}`);
  }
  await until(() => S.get(works)?.todo);
}, 25000);
afterAll(down);

const LIB = `
  const row = (t) => $$(".side .row-s").find((x) => x.textContent.includes(t));
  const right = (e, x, y) => e.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  const shown = (e) => !!e && getComputedStyle(e).visibility === "visible" && e.getBoundingClientRect().width > 0;
`;

it("the list can be put away and stays away; the page has its room", async () => {
  const before = await ui(`${LIB}
    await U(() => row("First request"));
    R.list = shown($(".side"));
    R.page = $(".view").getBoundingClientRect().width;
    R.places = $$(".rail .nav").map((x) => x.title);
    R.on = $(".rail .nav.on").title;
    R.caps = $$(".caps svg").length;
    $(".side-x").click();
    await U(() => $(".app.solo"));
    await W(80);
    R.gone = !shown($(".side"));
    R.more = $(".view").getBoundingClientRect().width - R.page;`);
  expect(before).toMatchObject({
    list: true,
    places: ["Now", "Relay", "Capacity", "Insights", "Machines", "Connections", "Ideas", "To do"],
    on: "Now",
    caps: 3,
    gone: true,
  });
  expect(before.more).toBeGreaterThan(240);
  const after = await ui(`${LIB}
    await U(() => $(".app.solo") && !shown($(".side")));
    baton.command("sidebar");
    await U(() => !$(".app.solo") && shown($(".side")));
    R.back = !!row("First request");`);
  expect(after.back).toBe(true);
}, 25000);

it("a right click opens the menu where the pointer is, above everything and inside the window", async () => {
  const r = await ui(
    `${LIB}
    const e = await U(() => row("First request"));
    right(e, 180, 200);
    const p = await U(() => $(".pop"));
    R.top = p.matches(":popover-open");
    const b = p.getBoundingClientRect();
    R.at = [Math.round(b.left), Math.round(b.top)];
    K(document.body, "Escape");
    await U(() => !$(".pop"));
    // Near the lower right corner there is no room below or beside it.
    right(row("First request"), innerWidth - 20, innerHeight - 20);
    const c = (await U(() => $(".pop"))).getBoundingClientRect();
    R.inside = c.right <= innerWidth && c.bottom <= innerHeight && c.top >= 0 && c.height > 150;
    K(document.body, "Escape");
    await U(() => !$(".pop"));
    // From its button it opens below that.
    const m = $('.side-s [title="Filter and group"]');
    m.click();
    const d = (await U(() => $(".pop"))).getBoundingClientRect(), f = m.getBoundingClientRect();
    R.below = Math.round(d.top - f.bottom);`,
    "studio-menu",
  );
  expect(r).toMatchObject({ top: true, at: [180, 201], inside: true, below: 6 });
}, 20000);

it("archived from the menu of a row, a session comes back with Undo, and is pinned as before", async () => {
  const u = await start("claude-1", "Put me away");
  await has(u, "You said Put me away");
  await call("pin", { uid: u, v: true });
  await until(() => S.get(u)?.pinned);
  const r = await ui(`${LIB}
    right(await U(() => row("Put me away")), 180, 200);
    (await U(() => $$(".pop button").find((b) => b.textContent.includes("Archive")))).click();
    await U(() => !row("Put me away"));
    R.said = (await U(() => txt(".toast span")));
    B("Undo", $(".toast")).click();
    await U(() => row("Put me away"));
    // One that works is not put out of sight.
    right(row("Fit the rate for me"), 180, 240);
    (await U(() => $$(".pop button").find((b) => b.textContent.includes("Archive")))).click();
    await U(() => $$(".toast span").some((x) => x.textContent.includes("still at work")));
    R.stays = !!row("Fit the rate for me");`);
  expect(r).toEqual({ said: "1 session archived", stays: true });
  await until(() => S.get(u)?.pinned && !S.get(u)?.archived);
}, 20000);

it("the appearance: an accent, closer rows, and the group of settings that was asked for", async () => {
  const r = await ui(
    `${LIB}
    await U(() => row("Fit the rate for me"));
    R.line = txt(".row-s .rs");
    baton.command("settings", "look");
    await U(() => $(".set-n .on")?.textContent === "Appearance");
    R.seen = $("#set-look").getBoundingClientRect().top < innerHeight / 2;
    R.themes = $$(".looks button").map((x) => x.textContent);
    $('.swat [data-accent="violet"]').click();
    await U(() => document.documentElement.dataset.accent === "violet");
    R.checked = $('.swat [data-accent="violet"]').getAttribute("aria-checked");
    B("Compact").click();
    await U(() => $(".app.compact"));
    R.lines = $$(".row-s .rs").length;`,
    "studio-look",
  );
  expect(r).toEqual({
    line: expect.stringContaining("Fits the rate"),
    seen: true,
    themes: ["System", "Light", "Dark"],
    checked: "true",
    lines: 0,
  });
  expect((await call("boot")).prefs.look).toMatchObject({ accent: "violet", rows: "compact", bar: true, quick: true });
  await call("prefs", { look: { ...(await call("boot")).prefs.look, accent: "lime", rows: "calm" } });
}, 20000);

it("the search says what a session was about, and does what it finds", async () => {
  const r = await ui(
    `${LIB}
    await U(() => row("First request"));
    baton.command("palette");
    const q = await U(() => $(".pal-i input"));
    V(q, "first request");
    await U(() => txt(".pal-l .on b") === "First request");
    R.about = [txt(".pal-p > b"), txt(".pal-p > p"), $$(".pal-p dt").map((x) => x.textContent)];
    R.keys = txt(".pal-f");
    V(q, "accent teal");
    await U(() => txt(".pal-l .on b") === "Accent: Teal");
    K(q, "Enter");
    await U(() => document.documentElement.dataset.accent === "teal" && !$(".pal"));
    baton.command("palette");
    V(await U(() => $(".pal-i input")), "ring phone");
    await U(() => txt(".pal-l .on b") === "Settings: Notifications");
    K($(".pal-i input"), "Enter");
    await U(() => $(".set-n .on")?.textContent === "Notifications");
    R.there = true;`,
    "studio-search",
  );
  expect(r.about[0]).toBe("First request");
  expect(r.about[1]).toBe("You said Third request");
  expect(r.about[2]).toEqual(expect.arrayContaining(["Folder", "Model", "Last"]));
  expect(r.keys).toContain("Move");
  expect(r.there).toBe(true);
}, 20000);

it("a row on which the pointer rests says what the session was about, until something is done", async () => {
  const r = await ui(
    `${LIB}
    const over = (e, from) => { from?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: e })); e.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", relatedTarget: from })); };
    const one = (await U(() => row("First request"))).querySelector(".rt"), two = row("Fit the rate for me").querySelector(".rt");
    over(one);
    await W(200);
    R.early = !!$(".peek");
    // What listens to the pointer is there a moment after the rows, and a real pointer moves more than once.
    const c = await U(() => $(".peek") || (over(one), null));
    R.says = [txt(".peek > b"), txt(".peek > p")];
    const b = c.getBoundingClientRect();
    R.place = b.left >= $(".side").getBoundingClientRect().right && b.bottom <= innerHeight && b.top >= 0;
    // The next one is there at once, with its tasks.
    over(two, one);
    await U(() => txt(".peek > b") === "Fit the rate for me");
    R.steps = $$(".peek .stepb i").length;
    // The menu of the row has something else to say, and a press ends it.
    over(row("Fit the rate for me").querySelector(".dots"), two);
    await U(() => !$(".peek"));
    over(one, two);
    await U(() => $(".peek"));
    one.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await U(() => !$(".peek"));
    R.tip = !!$(".tipb");
    // Its session is on the page now, so nothing more is said about it while the pointer stays there; and later it is again.
    over(row("First request").querySelector(".badge"), one);
    await W(750);
    R.after = !!$(".peek");
    over($(".view"), one);
    over(one, $(".view"));
    await U(() => $(".peek"));`,
  );
  expect(r).toEqual({ early: false, says: ["First request", "You said Third request"], place: true, steps: 4, tip: false, after: false });
}, 20000);

it("what is new is shown once after an update, and never to somebody who has just begun", async () => {
  const quiet = await ui(`await U(() => $(".side")); await W(400); R.sheet = !!$(".wel");`);
  expect(quiet.sheet).toBe(false);
  await call("ui", { seen: "3.4", sideW: 280 });
  const news = await ui(
    `R.title = txt(".wel h2") || (await U(() => txt(".wel h2")));
    R.what = $$(".wel-l b").length;
    B("Shortcuts", $(".sheet")).click();
    await U(() => $(".keys-l"));
    R.keys = ["⌘K", "⌃⌘S", "⇧⌘A"].every((k) => $$(".keys-l kbd").some((x) => x.textContent === k));
    K(document.body, "Escape");
    await U(() => !$(".sheet"));`,
    "studio-news",
  );
  expect(news).toEqual({ title: "Baton Studio", what: 10, keys: true });
  const again = await ui(`await U(() => $(".side")); await W(400); R.sheet = !!$(".wel");`);
  expect(again.sheet).toBe(false);
}, 20000);

it("the requests of a long conversation are marks at its edge, and a click brings one to the top", async () => {
  const r = await ui(
    `${LIB}
    baton.command("open", ${JSON.stringify(talk)});
    await U(() => $$(".tnav button").length === 3);
    R.marks = $$(".tnav button").map((x) => x.textContent);
    const s = $(".scroll");
    // With room below the last answer there is something to scroll.
    $(".col").style.paddingBottom = "1600px";
    $$(".tnav button")[1].click();
    await W(300);
    R.top = Math.round($$(".user")[1].getBoundingClientRect().top - s.getBoundingClientRect().top);
    await U(() => $$(".tnav button")[1].classList.contains("on"));
    baton.command("nextTurn");
    await W(300);
    R.next = Math.round($$(".user")[2].getBoundingClientRect().top - s.getBoundingClientRect().top);
    R.ring = !!$(".comp .cring svg");`,
    "studio-marks",
  );
  expect(r).toEqual({ marks: ["First request", "Second request", "Third request"], top: 26, next: 26, ring: true });
}, 20000);

it("the page of a machine shows what is in use with its last minutes, how full the disks are, and who works there", async () => {
  const r = await ui(
    `baton.command("systems");
    const c = await U(() => $$(".mc").find((x) => x.textContent.includes("This Mac") && $(".gs", x)));
    R.gauges = $$(".gs > span", c).map((x) => x.lastChild.previousSibling.textContent).slice(0, 2);
    R.memory = / of \\d+ GB$/.test($$(".gs small", c)[1].textContent);
    c.click();
    await U(() => $(".mtile .flw path"));
    R.tiles = $$(".mtile > span:first-child").map((x) => x.textContent).slice(0, 2);
    R.said = txt(".mbody h2");
    R.disks = $$(".mdisks > div").length > 0;
    R.here = $$(".mbody .ln").some((x) => x.textContent.includes("Fit the rate for me"));`,
    "studio-machine",
  );
  expect(r).toEqual({
    gauges: ["CPU", "RAM"],
    memory: true,
    tiles: ["CPU", "RAM"],
    said: "In uselast 5 minutes",
    disks: true,
    here: true,
  });
}, 20000);

it("a card on the first page shows what an agent does and how many of its tasks are done", async () => {
  const r = await ui(
    `const c = await U(() => $$(".lv").find((x) => x.textContent.includes("Fit the rate for me")));
    R.said = c.querySelector(".lv-s").textContent;
    R.steps = [...c.querySelectorAll(".stepb i")].map((x) => x.className);
    c.querySelector('[title="Stop"]').click();
    await U(() => !$$(".lv").some((x) => x.textContent.includes("Fit the rate for me")));`,
    "studio-now",
  );
  expect(r.said).toContain("Fits the rate");
  expect(r.said).toEndWith("1 of 4");
  expect(r.steps).toEqual(["done", "cur", "", ""]);
  await idle(works);
  // It counts while the agent works, and not after it.
  expect(S.get(works)?.todo).toBeUndefined();
}, 20000);

it("what an agent asks keeps its buttons in sight in the smallest window, and says when it goes on below", async () => {
  const asks = await start("claude-2", "question about the mesh");
  await until(() => S.get(asks)?.pending.length);
  const r = await ui(
    `${LIB}
    baton.command("open", ${JSON.stringify(asks)});
    const more = await U(() => $(".pend-w .pend-more")), b = $(".pend-b"), at = (q) => $(q).getBoundingClientRect();
    R.sight = at(".pend header").bottom < at(".pend footer").top && at(".pend footer").bottom <= at(".comp-w").top;
    R.hidden = b.scrollHeight > b.clientHeight + 8;
    more.click();
    b.scrollTop = 9999;
    await U(() => !$(".pend-more"));
    R.last = $$(".opt", b).at(-1).getBoundingClientRect().bottom <= b.getBoundingClientRect().bottom + 1;
    R.still = at(".pend footer").bottom <= at(".comp-w").top;`,
    { size: "860x350", name: "studio-card" },
  );
  expect(r).toEqual({ sight: true, hidden: true, last: true, still: true });
  // With room for all of it there is nothing to say.
  const tall = await ui(
    `baton.command("open", ${JSON.stringify(asks)});
    await U(() => $(".pend-w .pend footer"));
    await W(200);
    R.more = !!$(".pend-more");`,
  );
  expect(tall.more).toBe(false);
  await call("answer", { uid: asks, id: S.get(asks).pending[0].id, answer: { choice: "deny" } });
  await idle(asks);
}, 25000);

test("the menu bar is told who needs the owner, what is finished and what is left, and nothing about private sessions", async () => {
  const asks = await start("claude-2", "question about the grid");
  await until(() => S.get(asks)?.pending.length);
  const done = await start("claude-1", "Finish this");
  await has(done, "You said Finish this");
  await call("unread", { uid: done });
  await until(() => S.get(done)?.unread);
  const g = (await call("glance")) as Glance;
  expect(g.needs.map((x) => [x.uid, x.title, x.badge])).toEqual([[asks, "question about the grid", "C2"]]);
  expect(g.counts.needs).toBe(1);
  expect(g.done.some((x) => x.uid === done)).toBe(true);
  expect(g.caps.map((c) => c.badge)).toEqual(["C1", "C2", "CW"]);
  for (const c of g.caps) expect(c.week! >= 0 && c.week! <= 100).toBe(true);
  expect(g.caps.filter((c) => c.first).length).toBe(1);
  expect(g.look.bar).toBe(true);
  // The last hours in short: rows of minutes, nothing before the beginning and nothing after now, and what waits is marked.
  const long = (g.day!.at - g.day!.from) / 60_000;
  expect(g.day!.lanes.length).toBe(3);
  for (const l of g.day!.lanes)
    for (const r of l.rows) for (const [a, b] of r) expect(a >= 0 && b >= a && b <= Math.round(long)).toBe(true);
  expect(g.day!.lanes.some((l) => l.rows.some((r) => r.some((p) => p[2] === 1)))).toBe(true);
  // It is asked for every few seconds, so it stays small. And it has the titles only, not what was said.
  expect(JSON.stringify(g).length).toBeLessThan(6000);
  // Above other apps stands only what was chosen, or on request everything that works, with what has only just finished.
  const above = async () => {
    const x = (await call("glance")) as Glance;
    return [x.floats, ...x.float.map((f) => [f.uid, f.state, f.kept, f.text])];
  };
  expect(await above()).toEqual([false]);
  await call("keepInView", { uid: asks, v: true });
  expect(await above()).toEqual([true, [asks, "need", true, "Question for you"]]);
  await until(() => S.get(asks)?.inView);
  await call("prefs", { look: { ...g.look, float: true } });
  const all = (await above()).slice(1) as [string, string, boolean, string][];
  expect(all[0]).toEqual([asks, "need", true, "Question for you"]);
  expect(all.at(-1)).toEqual([done, "done", false, "Finished"]);
  const order = all.map((x) => ["need", "work", "done"].indexOf(x[1]));
  expect(order).toEqual([...order].sort());
  // It goes along when the work goes on in a new session, and only a word of the owner ends it.
  await call("prefs", { look: { ...g.look, float: false } });
  await call("keepInView", { uid: asks, v: false });
  expect(await above()).toEqual([false]);
  await call("interrupt", { uid: asks });
  await until(() => !S.get(asks)?.pending.length);
  expect(((await call("glance")) as Glance).counts.needs).toBe(0);
}, 20000);

test("use is compared with the time before only when there is one, and the calendar covers half a year", async () => {
  const week = await call("insights", { days: 7 }),
    all = await call("insights", { days: 0 });
  expect(all.before).toBeNull();
  // The synthetic home begins a few days ago: a comparison would make everything look like growth.
  expect(week.before).toBeNull();
  expect(week.heat.length).toBeGreaterThan(0);
  expect(week.heat.reduce((n: number, d: any) => n + d.tokens, 0)).toBe(all.total.tokens);
  expect(S.has(main)).toBe(true);
}, 15000);
