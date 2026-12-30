// Schedules on the screen: made in the sheets, listed on the Relay page, and what a phone may do with them. And what keeps the core alive.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S, call, data, down, events, h, has, home, start, th, until, up } from "./harness.ts";
import { makeHome } from "./home.ts";
import { NAME, OWNER, PORT, network, pair, phone, rang, said, post } from "./phone-client.ts";
import { proxy } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";

const main = "claude-work:" + h.main,
  DAILY = [0, 1, 2, 3, 4, 5, 6],
  /** The hour on the clock of this Mac, also when the tests run under another one. */
  hour = +Bun.spawnSync(["/bin/date", "+%H"], { env: {} }).stdout.toString(),
  /** Half a day away from now. */ far = { days: DAILY, time: `${String((hour + 12) % 24).padStart(2, "0")}:30` },
  list = async (): Promise<any[]> => (await call("boot")).triggers,
  clear = async () => {
    for (const t of await list()) await call("cancelTrigger", { id: t.id });
    for (const t of await list()) await call("cancelTrigger", { id: t.id }); // what is cancelled stays in the list once
  };
beforeAll(async () => {
  // The browser of the tests knows only this Mac's own time zone, so the core stays in it as well.
  network({ BATON_AWAY: "1", BATON_AWAY_WAIT: "200", BATON_GRACE: "400" });
  await up();
  await call("prefs", { policyOk: { [`trust:${h.wb}`]: true } }); // a new session begins there
  await call("phonesOn", { on: true });
}, 20000);
afterAll(down);

/** Timers of a hidden page are slowed down to a second; messages are not. */
const LIB = `
const chan = new MessageChannel(), tick = () => new Promise((r) => { chan.port1.onmessage = r; chan.port2.postMessage(0); });
const Q = async (f, m = 7000) => { const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > m) throw new Error("timeout " + f); await tick(); } };
const row = (t) => $$(".rep").find((x) => x.querySelector(".ln-t b")?.textContent === t);
const days = () => $$(".dys button").map((b) => b.getAttribute("aria-pressed") === "true");
const foot = (t) => B(t, $(".sheet > footer"));
const time = (v) => { const e = $('.sheet [type="time"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); };
const more = async (t, what) => { $(".menu button", row(t)).click(); (await Q(() => $$(".pop button").find((b) => b.textContent === what))).click(); };
`;
it("from the new-session sheet: repeating, then changed, run, paused, resumed and deleted on the Relay page", async () => {
  const r = await ui(`${LIB}
    baton.command("new");
    const t = await Q(() => $(".sheet textarea"));
    await Q(() => $(".ag.on"));
    $$(".ag").find((b) => b.textContent.includes("Claude 2")).click();
    V(t, "Look through the new papers");
    $('[title^="Start later"]').click();
    await Q(() => foot("Schedule"));
    R.title = txt(".sheet h2");
    R.once = !!$('.sheet [type="datetime-local"]');
    B("Weekdays").click();
    await Q(() => $(".dys"));
    const d = days(), free = d.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0);
    R.weekdays = [d.filter(Boolean).length, free.length === 2 && (free[1] - free[0] === 1 || free[1] - free[0] === 6)]; // five in a row
    time("${far.time}");
    R.next = !!(await Q(() => /^Next .*${far.time}$/.test(txt(".whn p"))));
    $$(".dys button")[free[0]].click(); // one day more
    await Q(() => days().filter(Boolean).length === 6);
    R.some = B("Some days").getAttribute("aria-selected");
    foot("Schedule").click();
    await Q(() => !$(".sheet"));
    R.toast = /${far.time}, next /.test(txt(".toast"));
    baton.command("relay");
    await Q(() => row("Look through the new papers"));
    R.badge = !!$('.nav[title="Relay"] .cnt'); // what always comes again is not counted as waiting
    R.words = / at ${far.time}, Claude 2 in [a-z-]+$/.test($(".ln-t span", row("Look through the new papers")).textContent);
    $(".ln-m", row("Look through the new papers")).click();
    const e = await Q(() => $(".sheet textarea"));
    await Q(() => $(".ag.on"));
    R.edit = [txt(".sheet h2"), e.value, $(".ag.on b").textContent, days().filter(Boolean).length, $('.sheet [type="time"]').value];
    V(e, "Look at the papers");
    B("Daily").click();
    await Q(() => days().every(Boolean));
    foot("Save").click();
    await Q(() => !$(".sheet") && row("Look at the papers"));
    R.daily = $(".ln-t span", row("Look at the papers")).textContent.startsWith("Every day at ${far.time}");
    await more("Look at the papers", "Run now");
    await Q(() => $(".lst.done", row("Look at the papers")));
    await more("Look at the papers", "Pause");
    await Q(() => $("time", row("Look at the papers")).textContent === "Paused");
    await more("Look at the papers", "Resume");
    await Q(() => $("time", row("Look at the papers")).textContent !== "Paused");
    (await Q(() => $(".lst:not(:disabled)", row("Look at the papers")))).click();
    R.session = (await Q(() => txt(".ttl h1"))).startsWith("Look at the papers, ");
    baton.command("relay");
    await Q(() => row("Look at the papers"));
    await more("Look at the papers", "Delete");
    foot("Delete").click();
    await Q(() => !row("Look at the papers"));
    R.gone = true;
    // What was typed for a schedule does not come back in the next new session.
    baton.command("new");
    R.empty = (await Q(() => $(".sheet textarea"))).value;`);
  expect(r).toEqual({
    title: "New session, later",
    once: true,
    weekdays: [5, true],
    some: "true",
    next: true,
    toast: true,
    badge: false,
    words: true,
    edit: ["Edit schedule", "Look through the new papers", "Claude 2", 6, far.time],
    daily: true,
    session: true,
    gone: true,
    empty: "",
  });
  expect(await list()).toEqual([]);
}, 45000);
it("the questions come when it is made; full access and pictures are refused; what failed says why", async () => {
  const fresh = join(h.wb, "never-used");
  mkdirSync(fresh, { recursive: true });
  await call("prefs", { defaults: { "claude-1": { access: "full" } }, policyOk: {} });
  const r = await ui(`${LIB}
    baton.command("link","baton://new?dir=" + encodeURIComponent(${JSON.stringify(fresh)}) + "&prompt=Tidy%20up");
    await Q(() => $(".sheet textarea").value === "Tidy up");
    await Q(() => $(".ag.on"));
    $$(".ag").find((b) => b.textContent.includes("Claude 1")).click();
    $('[title^="Start later"]').click();
    (await Q(() => B("Daily"))).click();
    await Q(() => $(".dys"));
    const hint = (t) => $$(".sheet p").some((p) => p.textContent.includes(t));
    R.full = hint("Full access is not possible");
    foot("Schedule").click();
    R.refused = (await Q(() => $(".toast.error"))).textContent.startsWith("Full access is not possible");
    $(".cfg .chip.ac-full").click();
    (await Q(() => $$(".pop button").find((b) => b.textContent.startsWith("Ask first")))).click();
    R.level = await Q(() => hint("At this permission level"));
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
    $(".sheet .editor").dispatchEvent(drop);
    R.picture = await Q(() => hint("Pictures cannot be scheduled"));
    R.shut = foot("Schedule").disabled;
    $(".sheet .imgs button").click();
    await Q(() => !foot("Schedule").disabled);
    foot("Schedule").click();
    await Q(() => $$(".sheet").length === 2);
    R.asks = $$(".sheet h2").at(-1).textContent.startsWith("Do you trust the files in");
    B("Continue", $$(".sheet").at(-1)).click();
    await Q(() => !$(".sheet"));
    baton.command("relay");
    await Q(() => row("Tidy up"));`);
  expect(r).toEqual({ full: true, refused: true, level: true, picture: true, shut: true, asks: true });
  await call("prefs", { defaults: {}, policyOk: { [`trust:${h.wb}`]: true } });
  const [t] = await list();
  expect(t).toMatchObject({ state: "armed", do: { type: "start", spec: { account: "claude-1", cwd: fresh, access: "ask" } } });
  // The folder goes away, and the time comes.
  rmSync(fresh, { recursive: true });
  const db = new Database(join(data, "baton.db")),
    now = JSON.parse((db.query("SELECT data FROM triggers WHERE id=?").get(t.id) as any).data);
  db.run("PRAGMA busy_timeout=4000");
  db.query("UPDATE triggers SET data=? WHERE id=?").run(JSON.stringify({ ...now, dueAt: Date.now() - 1000 }), t.id);
  db.close();
  await until(() => events.some((e) => e.t === "notify" && e.uid === `relay:${t.id}`));
  const q = await ui(`${LIB}
    baton.command("open", "relay:${t.id}"); // what a click on the notice does
    await Q(() => row("Tidy up"));
    R.why = $("p", row("Tidy up")).textContent;
    R.last = $(".lst.failed", row("Tidy up")).textContent.startsWith("Failed");
    R.badge = txt('.nav[title="Relay"] .cnt');`);
  expect(q).toEqual({ why: expect.stringMatching(/^Folder not found: .*never-used\.$/), last: true, badge: "1" });
  await clear();
}, 45000);
it("a new session once: made from the Relay page, looked at again there, and sent before its time", async () => {
  const r = await ui(`${LIB}
    baton.command("relay");
    (await Q(() => B("Schedule"))).click();
    const t = await Q(() => $(".sheet textarea"));
    await Q(() => $(".ag.on"));
    $$(".ag").find((b) => b.textContent.includes("Antigravity")).click();
    R.shut = foot("Schedule").disabled;
    V(t, "Draft the abstract");
    await Q(() => !foot("Schedule").disabled);
    const at = $('.sheet [type="datetime-local"]').value;
    foot("Schedule").click();
    await Q(() => !$(".sheet"));
    R.toast = txt(".toast").startsWith("Scheduled for ");
    const line = () => $$(".ln").find((x) => x.querySelector(".ln-t b")?.textContent === "Draft the abstract");
    R.line = /^Antigravity in [a-z-]+$/.test($(".ln-t span", await Q(line)).textContent);
    $(".ln-m", line()).click();
    const e = await Q(() => $(".sheet textarea"));
    R.edit = [txt(".sheet h2"), e.value, B("Once").getAttribute("aria-selected"), $('.sheet [type="datetime-local"]').value === at];
    B("Cancel", $(".sheet > footer")).click();
    await Q(() => !$(".sheet"));
    $('[title="Send now"]', line()).click();
    (await Q(() => $('.dim [title="Open its session"]'))).click();
    R.session = await Q(() => txt(".ttl h1"));`);
  expect(r).toEqual({
    shut: true,
    toast: true,
    line: true,
    edit: ["Edit schedule", "Draft the abstract", "true", true],
    session: "Draft the abstract",
  });
  await clear();
}, 40000);
it("a message to the same session: made in “Send later”, shown at the session, and changed", async () => {
  const r = await ui(`${LIB}
    baton.command("open", ${JSON.stringify(main)});
    await Q(() => $(".turn"));
    $('.comp [title="Send later"]').click();
    V(await Q(() => $(".sheet textarea")), "Is the run finished?");
    B("At a time").click();
    (await Q(() => B("Daily"))).click();
    await Q(() => $('.sheet [type="time"]'));
    time("${far.time}");
    await Q(() => /${far.time}$/.test(txt(".whn p")));
    foot("Schedule").click();
    await Q(() => !$(".sheet"));
    R.mark = (await Q(() => $(".bar .mk"))).title;
    baton.command("relay");
    await Q(() => row("Is the run finished?"));
    R.where = $(".ln-t span", row("Is the run finished?")).textContent;
    $(".ln-m", row("Is the run finished?")).click();
    const t = await Q(() => $(".sheet textarea"));
    R.edit = [t.value, $('.sheet [type="time"]').value];
    for (let i = 6; i; i--) { // all but one day
      $$(".dys button")[i].click();
      await Q(() => days().filter(Boolean).length === i);
    }
    R.one = foot("Save").disabled;
    $$(".dys button")[0].click();
    await Q(() => txt(".whn p") === "Choose at least one day");
    R.none = foot("Save").disabled;
    $$(".dys button")[0].click();
    await Q(() => !foot("Save").disabled);
    foot("Save").click();
    await Q(() => !$(".sheet") && /^Every \\w+day at ${far.time}/.test($(".ln-t span", row("Is the run finished?")).textContent));
    R.ok = true;`);
  expect(r).toMatchObject({
    where: `Every day at ${far.time}, Stability of the drift solver at small time steps`,
    edit: ["Is the run finished?", far.time],
    one: false,
    none: true,
    ok: true,
  });
  expect(r.mark).toMatch(new RegExp(`^Every day at ${far.time}, next .*${far.time}: Is the run finished\\?$`));
  expect(await list()).toHaveLength(1);
  await clear();
}, 40000);

const send = (uid: string, text: string, x: any = {}) => ({
  when: { type: "time", at: 0 },
  repeat: far,
  do: { type: "send", uid, text },
  label: text,
  ...x,
});
test("a phone repeats messages, and nothing else: no sessions, no paid models, no full access", async () => {
  const cookie = await pair("act"),
    p = await phone(cookie),
    u = await start("claude-2", "for the phone");
  await has(u, "You said for the phone");
  const t = await p.ask("trigger", send(u, "daily from the phone"));
  expect(Object.keys(t)).toEqual(["dueAt"]);
  expect(Math.abs(t.dueAt - Date.now() - 12 * 3600_000)).toBeLessThan(2.1 * 3600_000); // about half a day, also when the clocks change
  const mine = (await list())[0],
    no = (m: string, q: any) => said(p.ask(m, q));
  expect(mine).toMatchObject({ repeat: far, state: "armed", label: "daily from the phone" });
  expect((await p.ask("boot")).triggers.map((x: any) => x.id)).toEqual([mine.id]);
  // changed, paused, resumed and sent now
  await p.ask("trigger", send(u, "changed", { id: mine.id, repeat: { days: [2], time: far.time } }));
  expect((await list())[0]).toMatchObject({ id: mine.id, label: "changed", repeat: { days: [2] } });
  expect(await p.ask("pauseTrigger", { id: mine.id, on: true })).toEqual({ dueAt: null });
  expect((await p.ask("pauseTrigger", { id: mine.id, on: false })).dueAt).toBeGreaterThan(Date.now());
  await p.ask("fireTrigger", { id: mine.id });
  await has(u, "You said changed");
  await until(() => p.got.some((e) => e.t === "triggers" && e.list.some((x: any) => x.last?.state === "done")));
  expect(await no("trigger", send(u, "x", { repeat: { days: [], time: "08:00" } }))).toBe("Choose a time and at least one day");
  expect(await no("trigger", send(u, "x", { id: "nope" }))).toBe("This message is no longer waiting");
  // What starts sessions: a phone sees that it is there and how it went, not what it asks, and cannot make, run or change it.
  const spec = { account: "claude-1", cwd: th, prompt: "secret request", access: "ask" },
    s = await call("trigger", { ...send(u, "x"), do: { type: "start", spec }, label: "Morning" });
  const seen = (await p.ask("boot")).triggers.find((x: any) => x.id === s.id);
  expect(seen).toMatchObject({ label: "Morning", do: { type: "start", spec: { account: "claude-1", cwd: th, prompt: "" } } });
  expect(JSON.stringify(await p.ask("boot"))).not.toContain("secret request");
  expect(await no("trigger", { ...send(u, "x"), do: { type: "start", spec } })).toBe("Only messages can be scheduled from a phone");
  for (const [m, q] of [
    ["fireTrigger", {}],
    ["pauseTrigger", { on: true }],
    ["pauseTrigger", { on: false }],
    ["trigger", send(u, "x")],
  ] as const)
    expect(await no(m, { ...q, id: s.id })).toBe("This message is no longer waiting");
  expect(await no("cancelTrigger", { id: s.id })).toBe("This message is no longer waiting");
  expect((await list()).find((x) => x.id === s.id)).toMatchObject({ state: "armed", label: "Morning" });
  // The level was raised on the Mac: then a phone puts no work into it, now or later.
  await call("configure", { uid: u, set: { access: "full" } });
  expect(await no("trigger", send(u, "x"))).toContain("full access");
  expect(await no("fireTrigger", { id: mine.id })).toContain("full access");
  await p.ask("pauseTrigger", { id: mine.id, on: true });
  expect(await no("pauseTrigger", { id: mine.id, on: false })).toContain("full access");
  const look = await phone(await pair("view"));
  for (const m of ["trigger", "pauseTrigger", "cancelTrigger"])
    expect(await said(look.ask(m, { ...send(u, "x"), id: mine.id, on: true }))).toBe("This phone may only look");
  // What goes wrong is told on the phone; without permission it does not say about what.
  const sub = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "BK", auth: "a" } };
  await post("/push", { sub, details: false }, { cookie });
  await p.ask("presence", { uid: null, focused: false });
  await call("prefs", { reserve: { "claude-1": { week: 0, five: 99 } } });
  const db = new Database(join(data, "baton.db")),
    row = JSON.parse((db.query("SELECT data FROM triggers WHERE id=?").get(s.id) as any).data);
  db.run("PRAGMA busy_timeout=4000");
  db.query("UPDATE triggers SET data=? WHERE id=?").run(JSON.stringify({ ...row, dueAt: Date.now() - 1000 }), s.id);
  db.close();
  await until(() => rang().some((x: any) => x.uid === `relay:${s.id}`));
  expect(rang().find((x: any) => x.uid === `relay:${s.id}`)).toMatchObject({ kind: "needs", title: "A schedule needs you", body: "" });
  await call("prefs", { reserve: {} });
  // A removed phone leaves nothing behind that sends messages, also nothing that is only paused.
  await p.ask("trigger", { when: { type: "time", at: Date.now() + 9e6 }, do: { type: "send", uid: main, text: "once" }, label: "once" });
  const d = (await call("phones")).devices.find((x: any) => x.push);
  // One that may only look from now on sends nothing later either.
  const waits = async () => (await list()).filter((x) => x.state === "armed" && x.by === d.id).length;
  expect(await waits()).toBeGreaterThan(0);
  await call("phoneSet", { id: d.id, scope: "view" });
  expect(await waits()).toBe(0);
  await call("phoneRemove", { id: d.id });
  expect((await list()).filter((x) => x.state !== "cancelled").map((x) => x.id)).toEqual([s.id]);
  await clear();
}, 30000);
it("on the phone: the page fits, a message can be repeated there, and a schedule of the Mac is only shown", async () => {
  await call("trigger", {
    ...send(main, "x"),
    do: { type: "start", spec: { account: "claude-1", cwd: th, prompt: "Every morning, look for something new", access: "ask" } },
    label: "Every morning, look for something new and tell me about it in one paragraph",
  });
  const px = proxy(PORT, NAME, OWNER, await pair("act")),
    r = await ui(
      `${LIB}
    R.errors = [];
    addEventListener("error", (e) => /^ResizeObserver loop/.test(e.message) || R.errors.push(e.message));
    await Q(() => $(".tabs"));
    $$(".tabs button")[1].click();
    (await Q(() => $$(".hit-a").find((b) => b.title.startsWith("Stability")))).click();
    (await Q(() => $('.comp [title="Send later"]'))).click();
    V(await Q(() => $(".sheet textarea")), "Anything new?");
    B("At a time").click();
    (await Q(() => B("Some days"))).click();
    await Q(() => $(".dys"));
    const s = $(".sheet").getBoundingClientRect();
    R.fits = [s.right <= innerWidth, s.bottom <= innerHeight + 1, $(".dys").getBoundingClientRect().right < innerWidth];
    R.clock = txt(".whn p");
    foot("Schedule").click();
    await Q(() => !$(".sheet"));
    history.back();
    await Q(() => $(".tabs"));
    $$(".tabs button").find((b) => b.textContent.includes("Control")).click();
    (await Q(() => $$(".tile").find((b) => b.textContent.includes("Relay")))).click();
    await Q(() => $$(".rep").length === 2);
    R.wide = $(".page").scrollWidth > $(".page").clientWidth;
    const other = $$(".rep").find((x) => x !== row("Anything new?"));
    R.other = [!!$(".menu", other), $(".ln-m", other).disabled];
    $(".menu button", row("Anything new?")).click();
    R.menu = (await Q(() => $(".pop"))) && $$(".pop button").map((b) => b.textContent);
    $$(".pop button").find((b) => b.textContent === "Pause").click();
    await Q(() => $("time", row("Anything new?")).textContent === "Paused");
    baton.command("new");
    await Q(() => $(".sheet textarea"));
    R.later = !!$('[title^="Start later"]');`,
      { url: px.url + "/", size: "390x844" },
    );
  px.stop();
  expect(r).toEqual({
    errors: [],
    fits: [true, true, true],
    clock: "By the clock of your Mac",
    wide: false,
    other: [false, true],
    menu: ["Run now", "Pause", "Edit", "Delete"],
    later: false,
  });
  await clear();
  void [S, home];
}, 40000);

test("a repeating schedule keeps the core alive without a window; a paused one does not", async () => {
  const own = realpathSync(mkdtempSync(join(tmpdir(), "baton-repeat-"))),
    dir = join(own, "Library/Application Support/Baton"),
    file = join(dir, "core.json"),
    w = makeHome(own, process.execPath, { fakeClaude: true });
  const core = Bun.spawn([process.execPath, "run", join(import.meta.dir, "../core/main.ts")], {
    env: {
      PATH: process.env.PATH!,
      HOME: own,
      BATON_DATA: dir,
      BATON_GRACE: "900",
      BATON_TAILSCALE: join(own, "none"),
      BATON_CLAUDE_PROBE: "off",
    },
    stdout: "ignore",
    stderr: "inherit",
  });
  try {
    await until(() => existsSync(file), 9000);
    await Bun.sleep(80);
    const c = JSON.parse(readFileSync(file, "utf8"));
    /** One window: opens, does something, and closes again. */
    const visit = async (f: (ask: (m: string, p?: any) => Promise<any>) => Promise<unknown>) => {
      const ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws`, { headers: { "x-baton-token": c.token } } as any),
        waits = new Map<number, any>();
      let n = 0;
      await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
      ws.onmessage = (e) => {
        const d = JSON.parse(String(e.data));
        if (!d.t) d.e ? waits.get(d.id).no(new Error(d.e)) : waits.get(d.id).ok(d.r);
      };
      const ask = (m: string, p: any = {}) =>
        new Promise<any>((ok, no) => {
          waits.set(++n, { ok, no });
          ws.send(JSON.stringify({ id: n, m, p }));
        });
      await f(ask);
      await ask("quit", { mode: "background" });
      ws.close();
    };
    const ended = (ms: number) => Promise.race([core.exited.then(() => true), Bun.sleep(ms).then(() => false)]);
    let id = "";
    await visit(async (ask) => {
      while ((await ask("boot")).indexing) await Bun.sleep(50);
      const spec = { account: "claude-2", cwd: join(w.wb, "simulations"), prompt: "later", access: "ask" };
      id = (await ask("trigger", { when: { type: "time", at: 0 }, repeat: far, do: { type: "start", spec }, label: "later" })).id;
      expect((await ask("status")).armed).toBe(1);
    });
    expect(await ended(3500)).toBe(false);
    await visit(async (ask) => {
      await ask("pauseTrigger", { id, on: true });
      expect((await ask("status")).armed).toBe(0);
    });
    expect(await ended(6000)).toBe(true);
  } finally {
    core.kill();
    await core.exited;
    rmSync(own, { recursive: true, force: true });
  }
}, 30000);
