// Saved prompts: what is stored, what a phone may do with them, and saving, inserting and filling them in on the Mac and on the phone.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { S, call, down, events, h, has, items, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair, phone, said } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";

const main = "claude-work:" + h.main;
let p: Awaited<ReturnType<typeof phone>>, px: Proxied;
beforeAll(async () => {
  network({ BATON_AWAY: "0" });
  await up();
  await call("prefs", { policyOk: { [`trust:${h.wb}`]: true } }); // a new session begins there
  await call("phonesOn", { on: true });
  p = await phone(await pair("act"));
  px = proxy(PORT, NAME, OWNER, await pair("act")); // a phone of its own: calls are counted per phone
}, 20000);
afterAll(async () => {
  px?.stop();
  await down();
});
const list = async (): Promise<any[]> => (await call("boot")).prompts,
  names = async () => (await list()).map((x) => x.name),
  clear = async () => {
    for (const x of await list()) await call("promptRemove", { id: x.id });
  };

test("kept in the owner's order, with a name of its own each, and nothing is cut", async () => {
  const a = await call("promptSave", { name: "  Check   citations ", text: "  Check chapter {chapter}.\n" });
  expect(a).toMatchObject({ name: "Check citations", text: "Check chapter {chapter}." });
  const b = await call("promptSave", { name: "Report", text: "Write the report" }),
    c = await call("promptSave", { name: "Third", text: "3" });
  expect(events.filter((e) => e.t === "prompts").at(-1).list).toEqual([a, b, c]);
  await call("promptMove", { id: c.id, by: -1 });
  await call("promptMove", { id: a.id, by: -1 }); // it is the first one already
  expect(await names()).toEqual(["Check citations", "Third", "Report"]);
  expect(await call("promptSave", { id: c.id, name: "Last", text: "Three" })).toEqual({ id: c.id, name: "Last", text: "Three" });
  expect(await names()).toEqual(["Check citations", "Last", "Report"]);
  const no = (x: any) => said(call("promptSave", x));
  expect(await no({ name: "Copy", text: "Write the report " })).toBe("This is saved already as “Report”");
  expect(await no({ name: "REPORT", text: "Another" })).toContain("another prompt with the name");
  expect(await no({ id: b.id, name: "Last", text: "x" })).toContain("another prompt with the name");
  expect(await no({ name: " ", text: "x" })).toBe("Give it a name");
  expect(await no({ name: "x", text: " \n" })).toBe("There is no text to save");
  expect(await no({ name: "x".repeat(61), text: "x" })).toContain("60 characters");
  expect(await no({ name: "x", text: "x".repeat(20_001) })).toBe("This text is too long to save: 20,001 characters, 20,000 at most");
  expect(await call("promptSave", { name: "Long", text: "y".repeat(20_000) })).toMatchObject({ text: "y".repeat(20_000) });
  await call("promptRemove", { id: c.id });
  expect(await no({ id: c.id, name: "Last", text: "again" })).toBe("This prompt was deleted meanwhile");
  expect(await names()).toEqual(["Check citations", "Report", "Long"]);
  await clear();
  for (let i = 0; i < 100; i++) await call("promptSave", { name: `n${i}`, text: `t${i}` });
  expect(await no({ name: "one more", text: "one more" })).toContain("100 prompts are saved already");
  await clear();
});
test("a phone uses them and saves new ones; what is there already is changed on the Mac", async () => {
  const mine = await call("promptSave", { name: "Mine", text: "Written on the Mac" });
  expect((await p.ask("boot")).prompts).toEqual([mine]);
  const x = await p.ask("promptSave", { name: "From the phone", text: "Say {what}" });
  expect(p.got.filter((e) => e.t === "prompts").at(-1).list).toEqual([mine, x]);
  const no = (m: string, q: any) => said(p.ask(m, q));
  expect(await no("promptSave", { id: mine.id, name: "Mine", text: "Something else" })).toBe("Saved prompts are changed on the Mac");
  expect(await no("promptSave", { name: "Mine", text: "Something else" })).toContain("another prompt with the name");
  for (const m of ["promptRemove", "promptMove"]) expect(await no(m, { id: mine.id, by: 1 })).toBe("This works on the Mac only");
  expect(await no("promptSave", { name: "x", text: { a: 1 } })).toContain("Missing");
  expect(await no("promptSave", { name: "x".repeat(61), text: "x" })).toBe("Too long: name");
  expect(await no("promptSave", { name: "x", text: "x".repeat(20_001) })).toBe("Too long: prompt");
  expect(await names()).toEqual(["Mine", "From the phone"]);
  const many = await Promise.all(Array.from({ length: 12 }, (_, i) => no("promptSave", { name: `p${i}`, text: `p${i}` })));
  expect(many.filter((t) => t.includes("Too many requests")).length).toBeGreaterThan(0);
  const look = await phone(await pair("view"));
  expect(await said(look.ask("promptSave", { name: "y", text: "y" }))).toBe("This phone may only look");
  // Sent twice because the connection broke: saved once.
  await clear();
  await call("promptSave", { name: "One", text: "one" });
  expect(await names()).toEqual(["One"]);
  await clear();
});

/** Timers of a hidden page are slowed down to a second; messages are not. T: what typing does to the field, it replaces what is selected. */
const TYPE = `
const chan = new MessageChannel(), tick = () => new Promise((r) => { chan.port1.onmessage = r; chan.port2.postMessage(0); });
const Q = async (f, m = 7000) => { const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > m) throw new Error("timeout " + f); await tick(); } };
const T = (e, s) => { e.setRangeText(s, e.selectionStart, e.selectionEnd, "end"); e.dispatchEvent(new Event("input", { bubbles: true })); };
const sel = (e) => e.value.slice(e.selectionStart, e.selectionEnd);
const left = () => $$(".gaps button").map((b) => b.textContent);
const pop = async (l) => (await Q(() => $$(".pop button").find((b) => b.textContent.startsWith(l)))).click();
`;
it("one click saves what is written; // finds it, the gaps are filled in one after the other", async () => {
  await call("promptSave", { name: "Formula", text: "Explain \\frac{ab}{cd} and ${home}, where x_{max} is the limit" });
  const r = await ui(`${TYPE}
    baton.command("open", ${JSON.stringify(main)});
    const c = await Q(() => $(".comp textarea"));
    V(c, "Check chapter {chapter} of {report part}, slowly");
    $(".comp .prm button").click();
    R.offered = (await Q(() => $(".pop button"))).textContent;
    $(".pop button").click();
    const t = await Q(() => $$(".toast").find((x) => x.textContent.startsWith("Saved as")));
    R.kept = c.value;
    B("Rename", t).click();
    const n = await Q(() => $(".sheet input"));
    await Q(() => document.activeElement === n && n.selectionEnd > 0);
    R.selected = n.value.slice(n.selectionStart, n.selectionEnd);
    R.asks = txt(".sheet p.quiet");
    V(n, "Slow check");
    await tick();
    K(n, "Enter");
    await Q(() => !$(".sheet"));
    // the same text again
    $(".comp .prm button").click();
    await pop("Save this text");
    R.twice = (await Q(() => $(".toast.error"))).textContent;
    // found by a word of its name, chosen with the keyboard
    c.focus();
    V(c, "//");
    R.all = (await Q(() => $(".hints"))).querySelectorAll("button").length;
    V(c, "//check sl");
    await Q(() => $$(".hints button").length === 1);
    K(c, "Enter");
    await Q(() => left().length === 2);
    R.first = sel(c);
    T(c, "2");
    await Q(() => left().length === 1);
    R.tab = [K(c, "Tab"), sel(c)];
    R.back = [K(c, "Tab", { shiftKey: true }), sel(c)]; // nothing is left before it
    T(c, "the introduction");
    await Q(() => !left().length);
    R.last = [K(c, "Tab"), c.selectionStart === c.value.length];
    R.leaves = K(c, "Tab"); // not held any more
    K(c, "Enter");
    await Q(() => $$(".user").at(-1).textContent.includes("Check chapter 2 of the introduction, slowly"));
    // braces of a formula are left alone: nothing is selected, and the end is where one writes on
    $(".comp .prm button").click();
    await pop("Formula");
    await Q(() => c.value.startsWith("Explain"));
    R.formula = [c.value, sel(c), c.selectionStart === c.value.length, left().length, K(c, "Tab")];
    // into the middle of something
    V(c, "Before after");
    c.setSelectionRange(6, 6);
    $(".comp .prm button").click();
    await pop("Slow check");
    R.middle = c.value;
    R.gap = sel(c);
    $$(".gaps button")[1].click();
    R.chosen = sel(c);
    V(c, "");`);
  expect(r).toEqual({
    offered: "Save this text“Check chapter … of …, slowly”",
    kept: "Check chapter {chapter} of {report part}, slowly",
    selected: "Check chapter … of …, slowly",
    asks: "To fill in: chapter, report part",
    twice: "This is saved already as “Slow check”",
    all: 2,
    first: "{chapter}",
    tab: [false, "{report part}"],
    back: [true, "{report part}"],
    last: [false, true],
    leaves: true,
    formula: ["Explain \\frac{ab}{cd} and ${home}, where x_{max} is the limit", "", true, 0, true],
    middle: "Before\nCheck chapter {chapter} of {report part}, slowly after",
    gap: "{chapter}",
    chosen: "{report part}",
  });
  await has(main, "You said Check chapter 2 of the introduction, slowly");
}, 40000);
it("from ⌘K into a new session, and in the sheet Tab stays in the text until it is complete", async () => {
  await clear();
  await call("promptSave", { name: "Referee", text: "Read {paper} as a referee.\n".padEnd(2000, "one more line\n") + "Look for {worry}." });
  const r = await ui(`${TYPE}
    baton.command("palette");
    V(await Q(() => $(".pal input")), "refer");
    const hit = await Q(() => $$(".pal-l section").find((s) => s.textContent.startsWith("Saved prompts")).querySelector("button"));
    hit.click();
    const c = await Q(() => $(".sheet textarea"));
    await Q(() => sel(c) === "{paper}");
    R.first = document.activeElement === c;
    await Q(() => $(".ag.on"));
    T(c, "the draft");
    await tick();
    K(c, "Tab");
    R.next = [sel(c), document.activeElement === c];
    R.seen = !!(await Q(() => c.scrollTop + c.clientHeight > c.scrollHeight - 40)); // a long text is scrolled to the gap at its end
    T(c, "errors");
    await tick();
    K(c, "Enter");
    await Q(() => !$(".sheet") && $(".user"));
    R.sent = txt(".user .ut").startsWith("Read the draft as a referee.");
    baton.command("new");
    const d = await Q(() => $(".sheet textarea"));
    R.empty = d.value;
    V(d, "//ref");
    await Q(() => $(".sheet .hints button"));
    K(d, "Tab");
    R.again = sel(d);`);
  expect(r).toEqual({ first: true, next: ["{worry}", true], seen: true, sent: true, empty: "", again: "{paper}" });
}, 30000);
it("one place in Settings: add, change, order, delete", async () => {
  await clear();
  for (const x of ["One", "Two", "Three"]) await call("promptSave", { name: x, text: `Text ${x}` });
  const r = await ui(`${TYPE}
    baton.command("settings");
    const sec = await Q(() => $$("section").find((s) => s.textContent.startsWith("Saved prompts"))), row = (n) => $$(".ln", sec).find((x) => x.querySelector("b").textContent === n), all = () => $$(".ln b", sec).map((b) => b.textContent);
    R.start = all();
    $('[title="Move down"]', row("One")).click();
    await Q(() => all()[1] === "One");
    R.ends = [$('[title="Move up"]', row("Two")).disabled, $('[title="Move down"]', row("Three")).disabled];
    $('[title="New prompt"]', sec).click();
    const t = await Q(() => $(".sheet textarea"));
    R.shut = B("Save", $(".sheet > footer")).disabled;
    V(t, "Compare {first} with {second}");
    await tick();
    R.suggested = $(".sheet input").placeholder;
    R.asks = txt(".sheet p.quiet");
    B("Save", $(".sheet > footer")).click();
    await Q(() => !$(".sheet") && all().length === 4);
    $(".ln-m", row("One")).click();
    const e = await Q(() => $(".sheet textarea"));
    V(e, "x".repeat(20001));
    R.much = (await Q(() => $(".sheet p.need-t"))).textContent;
    R.stop = B("Save", $(".sheet > footer")).disabled;
    V(e, "Text 1");
    V($(".sheet input"), "First");
    await tick();
    B("Save", $(".sheet > footer")).click();
    await Q(() => !$(".sheet") && all().includes("First"));
    $('[title="Delete"]', row("Two")).click();
    await Q(() => $(".sheet"));
    B("Cancel", $(".sheet")).click();
    await tick();
    R.kept = all().length;
    $('[title="Delete"]', row("Two")).click();
    B("Delete", await Q(() => $(".sheet > footer"))).click();
    await Q(() => all().length === 3);
    R.end = all();`);
  expect(r).toEqual({
    start: ["One", "Two", "Three"],
    ends: [true, true],
    shut: true,
    suggested: "Compare … with",
    asks: "To fill in: first, second",
    much: "20,001 characters, 20,000 at most",
    stop: true,
    kept: 4,
    end: ["First", "Three", "Compare … with"],
  });
  expect((await list())[0]).toMatchObject({ name: "First", text: "Text 1" });
}, 30000);
it("on the phone: saved with one tap, inserted from the menu, filled in by tapping; nothing there changes an old one", async () => {
  await clear();
  await call("promptSave", { name: "Ask", text: "What about {topic}, {when}?" });
  const r = await ui(
    `${TYPE}
    R.errors = [];
    addEventListener("error", (e) => /^ResizeObserver loop/.test(e.message) || R.errors.push(e.message));
    await Q(() => $(".tabs"));
    $$(".tabs button")[1].click();
    (await Q(() => $$(".hit-a").find((b) => b.title.startsWith("Stability")))).click();
    const c = await Q(() => $(".comp textarea"));
    V(c, "Is it done yet?");
    $(".comp .prm button").click();
    await Q(() => $(".pop"));
    R.menu = $$(".pop button .ml > span").map((b) => b.textContent);
    await pop("Save this text");
    const t = await Q(() => $$(".toast").find((x) => x.textContent.startsWith("Saved as")));
    R.rename = !!B("Rename", t);
    V(c, "");
    await tick();
    $(".comp .prm button").click();
    await pop("Ask");
    await Q(() => left().length === 2);
    R.first = sel(c);
    T(c, "the solver");
    await Q(() => left().length === 1);
    $(".gaps button").click();
    R.next = sel(c);
    T(c, "today");
    await tick();
    R.wide = document.documentElement.scrollWidth > innerWidth;
    $(".go").click();
    await Q(() => $$(".user").at(-1).textContent.includes("What about the solver, today?"));`,
    { url: px.url + "/", size: "390x844" },
  );
  expect(r).toEqual({
    errors: [],
    menu: ["Save this text", "Ask"],
    rename: false,
    first: "{topic}",
    next: "{when}",
    wide: false,
  });
  expect(await names()).toEqual(["Ask", "Is it done yet?"]);
  await has(main, "You said What about the solver, today?");
  expect((await items(main)).length).toBeGreaterThan(5);
  void S;
}, 30000);
