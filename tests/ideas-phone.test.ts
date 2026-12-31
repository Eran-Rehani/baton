// Ideas on a paired phone: what it may do and what stays on the Mac, and the pages at iPhone size. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, home, th, until, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair, phone, said } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { SLOW } from "./slow.ts";
import { app, shows } from "./webkit.ts";

const it = shows ? test : test.skip;
let p: Awaited<ReturnType<typeof phone>>, look: Awaited<ReturnType<typeof phone>>, px: Proxied, eye: Proxied;
const titled = async (t: string): Promise<any> => {
  for (const at = Date.now(); Date.now() - at < 8000; await Bun.sleep(25)) {
    const i = (await call("ideas")).list.find((x: any) => x.title === t);
    if (i) return i;
  }
  throw new Error("no entry: " + t);
};
beforeAll(async () => {
  sorterOn(home, data);
  network({ BATON_AWAY: "0" });
  extra.BATON_IDEAS_WAIT = "400";
  await up();
  for (const account of ["claude-1", "claude-2"]) await call("caps", { account, force: true });
  await call("phonesOn", { on: true });
  const act = await pair("act"),
    view = await pair("view");
  p = await phone(act);
  look = await phone(view);
  px = proxy(PORT, NAME, OWNER, act);
  eye = proxy(PORT, NAME, OWNER, view);
}, 20000);
afterAll(async () => {
  px?.stop();
  eye?.stop();
  await down();
});

test("it pours and edits; only the fields that are meant for it get through", async () => {
  const id = crypto.randomUUID();
  expect(await p.ask("ideaPour", { id, text: "Track the comet #Sky\ntodo clean the lens #Sky" })).toBe(id);
  const i = await titled("Track the comet");
  expect(i.words).toEqual([{ pour: id, at: expect.any(Number), text: "Track the comet #Sky", from: "Test phone" }]);
  await until(() => p.got.some((e) => e.t === "ideas" && e.list.some((x: any) => x.id === i.id)));
  await p.ask("ideaSet", { id: i.id, set: { title: "Follow the comet", words: [], session: "claude-1:x", chat: "claude-1:y", notes: [] } });
  expect(await titled("Follow the comet")).toMatchObject({ words: i.words, notes: i.notes });
  expect((await titled("Follow the comet")).session).toBeUndefined();
  await p.ask("ideaNote", { id: i.id, text: "Ask at the observatory" });
  expect((await titled("Follow the comet")).notes.at(-1)).toMatchObject({ text: "Ask at the observatory" });
  expect(await said(p.ask("ideaPour", { text: "x".repeat(20_001) }))).toContain("long");
  expect(await said(p.ask("ideaSet", { id: "nothing", set: { title: "x" } }))).toBe("This entry no longer exists");
  expect(await said(p.ask("ideaSet", { id: i.id, set: { stage: "lost" } }))).toBe("Unknown state");
  expect(await said(p.ask("ideaSet", { id: i.id, set: { open: "a" } }))).toContain("Missing: open");
});
test("deleting, joining, renaming categories and the choice of the reader stay on the Mac; a phone that only looks only reads", async () => {
  const { id } = await titled("Follow the comet"),
    other = (await titled("clean the lens")).id;
  for (const [m, x] of [
    ["ideaDelete", { id }],
    ["ideaMerge", { id, into: other }],
    ["ideaSplit", { id, n: 0 }],
    ["ideaCategory", { from: "Sky", to: "Air" }],
    ["ideaDrop", { id }],
    ["prefs", { ideaWeb: { on: true, sites: ["example.org"] } }],
    ["ideaModel", { account: "claude-work", confirm: [`folder:claude-work|${join(data, "ideas")}`] }],
  ] as const)
    expect(await said(p.ask(m, x))).not.toStartWith("allowed");
  expect((await call("boot")).prefs.ideas).toEqual({});
  expect((await call("boot")).prefs.ideaWeb.on).toBe(false);
  expect((await look.ask("ideas")).list).toHaveLength(2);
  expect((await look.ask("ideaBrief", { id })).title).toBe("Follow the comet");
  for (const [m, x] of [
    ["ideaPour", { text: "From a phone that only looks" }],
    ["ideaSet", { id, set: { title: "x" } }],
    ["ideaNote", { id, text: "x" }],
    ["ideaTalk", { id }],
    ["ideaPush", { id, account: "claude-1", cwd: th, prompt: "x" }],
  ] as const)
    expect(await said(look.ask(m, x))).not.toStartWith("allowed");
  expect((await call("ideas")).list).toHaveLength(2);
});
test("a project from the phone: only in a folder that is known, never a new one, never with full access", async () => {
  const { id } = await titled("Follow the comet"),
    b = await p.ask("ideaBrief", { id }),
    go = (x: any) => p.ask("ideaPush", { id, account: "claude-2", prompt: b.text, model: "opus", cwd: th, ...x });
  expect(b.fresh).toBeUndefined();
  const fresh = join(home, "new-from-phone");
  expect(await said(go({ cwd: fresh, make: true }))).toBe("Open a new folder on the Mac first");
  expect(existsSync(fresh)).toBe(false);
  expect(await said(go({ access: "full" }))).toContain("on the Mac");
  const u = await go({});
  await until(() => S.get(u)?.status === "idle");
  expect(S.get(u)).toMatchObject({ from: id, cwd: th, title: "Follow the comet" });
  expect((await titled("Follow the comet")).stage).toBe("done");
});
test("several as one project from the phone: only entries that are there, and not without end", async () => {
  const l = [await titled("Follow the comet"), await titled("clean the lens")],
    ids = l.map((i) => i.id),
    b = await p.ask("ideaBrief", { ids });
  expect(b.title).toBe("2 ideas: Follow the comet and clean the lens");
  const go = (x: any) => p.ask("ideaPush", { ids, account: "claude-2", prompt: b.text, model: "opus", cwd: th, ...x });
  expect(await said(go({ ids: [ids[0], "nothing"] }))).toBe("This entry no longer exists");
  expect(await said(go({ ids: Array(25).fill(ids[0]) }))).toBe("These are too many entries");
  expect(await said(look.ask("ideaPush", { ids, account: "claude-1", cwd: th, prompt: "x" }))).not.toStartWith("allowed");
  const u = await go({ ideas: ["something else"] });
  await until(() => S.get(u)?.status === "idle");
  expect(S.get(u)).toMatchObject({ from: ids[0], ideas: ids });
});

const LIB = `
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (q, r = document) => r.querySelector(q);
const $$ = (q, r = document) => [...r.querySelectorAll(q)];
const U = async (f, m = 7000) => { m *= ${SLOW}; const t = Date.now(); for (;;) { let v; try { v = f(); } catch {} if (v) return v; if (Date.now() - t > m) throw new Error("timeout " + f); await W(20); } };
const V = (e, v) => { const p = e.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype, "value").set.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); };
const B = (t, r = document) => $$("button", r).find((b) => b.textContent.trim().startsWith(t));
const txt = (q) => $(q)?.textContent || "";
const wide = () => document.documentElement.scrollWidth > innerWidth || $$(".page, .id-b").some((x) => x.scrollWidth > x.clientWidth);
const R = { errors: [] };
addEventListener("error", (e) => /^ResizeObserver loop/.test(e.message) || R.errors.push(e.message));
addEventListener("unhandledrejection", (e) => R.errors.push(String(e.reason)));
`;
async function ui(js: string, name?: string, at = px): Promise<any> {
  const keep = name && process.env.BATON_SHOTS,
    shot = keep ? join(keep, `${name}.png`) : join(home, `p-${crypto.randomUUID().slice(0, 6)}.png`),
    r = Bun.spawn(
      [
        app,
        "--snapshot",
        at.url + "/",
        shot,
        "390x844",
        process.env.BATON_SHOT_MODE || "light",
        LIB + js + "\nreturn JSON.stringify(R);",
        "0.05",
      ],
      { stdout: "pipe", stderr: "ignore" },
    ),
    out = await new Response(r.stdout).text(),
    line = out.split("\n").find((x) => x.startsWith("{"));
  if (!line) throw new Error("UI: " + out.slice(0, 500));
  return JSON.parse(line);
}
it("the page on a phone: write, read, change", async () => {
  const r = await ui(
    `
    (await U(() => B("Ideas", $(".tabs")))).click();
    const box = await U(() => $(".id-pour textarea"));
    R.focus = document.activeElement === box; // no keyboard before it is asked for
    V(box, "A map of all the benches with shade in summer, with how long the sun is away #Projects\\ntodo buy a present for Noa #Home");
    await U(() => !B("Keep").disabled);
    B("Keep").click();
    await U(() => $$(".id-row").length === 4);
    R.wide = wide();
  `,
    "ideas-phone-list",
  );
  expect(r).toEqual({ errors: [], focus: false, wide: false });
  const e = await ui(
    `
    (await U(() => B("Ideas", $(".tabs")))).click();
    (await U(() => $$(".id-row .ln-m").find((b) => b.textContent.includes("benches")))).click();
    await U(() => $(".id-p h1"));
    R.tabs = !!$(".tabs");
    R.foot = $$(".id-f .btn").map((b) => b.textContent.trim()).filter(Boolean);
    R.wide = wide();
    $(".id-v .acts .menu .btn").click();
    R.menu = (await U(() => $(".pop") && $$(".pop button"))).map((b) => b.textContent.trim());
    $(".shade").click();
    await U(() => !$(".pop"));
  `,
    "ideas-phone-entry",
  );
  expect(e).toEqual({ errors: [], tabs: false, foot: ["Talk about it", "Make it a project"], wide: false, menu: ["Put away"] });
}, 40000);
it("selecting several on a phone: the bar takes the place of the tabs, and everything fits", async () => {
  const r = await ui(
    `
    (await U(() => B("Ideas", $(".tabs")))).click();
    await U(() => $$(".id-row").length === 4);
    B("Select", $(".id-bar")).click();
    await U(() => $(".id-sel") && !$(".tabs"));
    for (const x of $$(".id-row .ln-m").slice(0, 2)) x.click();
    await U(() => txt(".id-sel b") === "2 selected");
    // It comes up from below, so it is looked at when it stands.
    const out = () =>
      $$(".id-sel button")
        .map((x) => [x.textContent.trim(), x.getBoundingClientRect()])
        .filter(([, q]) => q.left < 0 || q.right > innerWidth || q.bottom > innerHeight || q.width < 28 || q.height < 28)
        .map(([t, q]) => t + " " + [q.left, q.right, q.bottom, q.width, q.height].map(Math.round));
    await U(() => !out().length, 2000).catch(() => {});
    R.out = out();
    R.wide = wide();
    const n = $(".id-sel b").getBoundingClientRect();
    R.line = n.height < 30 && n.right <= B("All", $(".id-sel")).getBoundingClientRect().left;
  `,
    "ideas-phone-select",
  );
  expect(r).toEqual({ errors: [], out: [], wide: false, line: true });
  const s = await ui(
    `
    (await U(() => B("Ideas", $(".tabs")))).click();
    await U(() => $$(".id-row").length === 4);
    B("Select", $(".id-bar")).click();
    await U(() => $(".id-sel"));
    for (const x of $$(".id-row .ln-m").slice(0, 2)) x.click();
    await U(() => txt(".id-sel b") === "2 selected");
    B("Make one project", $(".id-sel")).click();
    R.title = await U(() => $(".sheet .editor textarea") && $(".sheet").textContent.includes("Make one project of 2 ideas"));
  `,
    "ideas-phone-together",
  );
  expect(s).toEqual({ errors: [], title: true });
}, 40000);
it("the conversation on a page of its own, back to the entry with the proposal, and the sheet for a project", async () => {
  const r = await ui(
    `
    (await U(() => B("Ideas", $(".tabs")))).click();
    (await U(() => $$(".id-row .ln-m").find((b) => b.textContent.includes("benches")))).click();
    (await U(() => B("Talk about it"))).click();
    const box = await U(() => $(".comp textarea"));
    R.title = txt(".ttl h1");
    await U(() => $(".say"));
    V(box, "Only our town at first");
    await U(() => !$(".go").disabled);
    $(".go").click();
    await U(() => $$(".say").at(-1).textContent.includes("You said Only our town"));
    R.wide = wide();
    await U(() => !B("Update").disabled);
  `,
    "ideas-phone-talk",
  );
  expect(r).toMatchObject({ errors: [], wide: false });
  expect(r.title).toContain("benches");
  const u = await ui(
    `
    (await U(() => B("Ideas", $(".tabs")))).click();
    (await U(() => $$(".id-row .ln-m").find((b) => b.textContent.includes("benches")))).click();
    (await U(() => B("Conversation"))).click();
    (await U(() => { const b = B("Update"); return b && !b.disabled && b; })).click();
    await U(() => $(".id-prop"));
    R.chat = !!$(".comp");
    R.wide = wide();
  `,
    "ideas-phone-proposal",
  );
  expect(u).toEqual({ errors: [], chat: false, wide: false });
  const s = await ui(
    `
    (await U(() => B("Ideas", $(".tabs")))).click();
    (await U(() => $$(".id-row .ln-m").find((b) => b.textContent.includes("benches")))).click();
    (await U(() => B("Make it a project"))).click();
    await U(() => $(".sheet .editor textarea"));
    R.folder = txt(".sheet .chip.big").trim();
    R.off = B("Start", $(".sheet footer")).disabled;
    $(".sheet .chip.big").click();
    R.fresh = (await U(() => $$(".folders .pop button").length && $$(".folders .pop button"))).some((b) => b.textContent.includes("New folder"));
    $(".shade").click();
    await U(() => !$(".pop"));
  `,
    "ideas-phone-push",
  );
  expect(s).toEqual({ errors: [], folder: "Choose a folder", off: true, fresh: false });
}, 60000);
it("a phone that only looks sees the entries and no way to change them", async () => {
  const r = await ui(
    `
    (await U(() => B("Ideas", $(".tabs")))).click();
    await U(() => $$(".id-row").length === 4);
    R.pour = !!$(".id-pour");
    R.ticks = $$("button.id-tick").length;
    (await U(() => $$(".id-row .ln-m").find((b) => b.textContent.includes("Follow the comet")))).click();
    await U(() => $(".id-p h1"));
    R.may = $$(".ed.may, .id-f, .id-v .acts").length;
    R.note = $$(".id-note").length;
  `,
    undefined,
    eye,
  );
  expect(r).toEqual({ errors: [], pour: false, ticks: 0, may: 0, note: 2 });
}, 20000);
