// The Ideas page in the real interface, with a scripted model: pouring, entries, the conversation, the proposal, and a project out of an
// idea. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, h, has, home, items, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

/** One evening's thoughts, and what the model makes of them. */
const POUR = `Fit the spectrum with two temperatures instead of one, the residuals above 2 keV look like a second component. Maybe that also explains the odd line ratios
have to renew the passport before the conference in March!!
why does the wind slow down so far out, is there anything measured?
A small app that tells me which of the boxes in the cellar holds what. photo of the box, model writes a list, search. could be a weekend`;
const [P1, P2, P3, P4] = POUR.split("\n");
const one = (x: any) => ({
  as: "new",
  open: [],
  related: [],
  step: "",
  thoughts: "",
  setup: { class: "low-level", effort: "low", why: "simple and short" },
  ...x,
});
const ANSWER = [
  one({
    title: "Two-temperature fit of the spectrum",
    text: "I want to fit the spectrum with two temperatures instead of one. The residuals above 2 keV look like a second component, and it might also explain the odd line ratios.",
    words: P1,
    kind: "idea",
    category: "Report",
    thoughts:
      "A second component always fits better, so the question is whether it fits enough better. The line ratios are the stronger test, because they were not used in the fit.",
    open: ["Is the improvement larger than two more parameters would give by chance?", "Which lines are free of blends?"],
    step: "Fit one observation with both models and compare the residuals",
    related: ["#3"],
  }),
  one({
    title: "Renew the passport",
    text: "I have to renew my passport before the conference in March.",
    words: P2,
    kind: "todo",
    category: "Errands",
  }),
  one({
    title: "Why does the wind slow down far out?",
    text: "Why does the wind slow down so far out? Has anybody measured it?",
    words: P3,
    kind: "question",
    category: "Report",
    thoughts: "Radio observations reach much further out than X-rays, so that is where a measurement would be.",
  }),
  one({
    title: "App that knows what is in the cellar boxes",
    text: "A small app that tells me which box in the cellar holds what: I take a photo of the box, a model writes the list, and I can search it. It could be done in a weekend.",
    words: P4,
    kind: "idea",
    category: "Projects",
    thoughts: "The list goes out of date as soon as somebody moves a thing. A photo when the box is closed may be all the upkeep there is.",
    open: ["Does it have to work without the internet in the cellar?"],
    step: "Photograph three boxes and see how good the lists are",
    setup: { class: "mid-tier", effort: "high", why: "photos, lists and search belong together" },
  }),
];
const found = async (t: string): Promise<any> => {
  for (const at = Date.now(); Date.now() - at < 8000; await Bun.sleep(25)) {
    const i = (await call("ideas")).list.find((x: any) => x.title === t);
    if (i) return i;
  }
  throw new Error("no entry: " + t);
};
const OPEN = (id: string) => `
    baton.command("ideas");
    (await U(() => $$(".id-row .ln-m").find((b) => b.textContent.includes(${JSON.stringify(id)})))).click();
    await U(() => $(".id-p h1"));`;
beforeAll(async () => {
  sorterOn(home, data);
  writeFileSync(join(home, "answers.json"), JSON.stringify({ [POUR]: ANSWER }));
  extra.BATON_IDEAS_WAIT = "400";
  await up();
  for (const account of ["claude-1", "claude-2", "claude-work"]) await call("caps", { account, force: true });
}, 15000);
afterAll(down);

it("nothing there yet; then one text becomes entries in groups, which can be filtered and searched", async () => {
  const none = await ui(
    `
    baton.command("ideas");
    await U(() => $(".id-pour"));
    R.head = txt(".ph h1").trim();
    R.empty = await U(() => txt(".empty b"));
    R.focus = document.activeElement === $(".id-pour textarea");
    R.off = B("Keep").disabled;
    R.nav = $(".nav.on").textContent;
  `,
    "ideas-empty",
  );
  expect(none).toEqual({ head: "Ideas", empty: "Nothing kept yet", focus: true, off: true, nav: "Ideas" });
  const r = await ui(
    `
    baton.command("ideas");
    const box = await U(() => $(".id-pour textarea"));
    V(box, ${JSON.stringify(POUR)});
    K(box, "Enter"); // a line break and nothing else
    await W(50);
    R.stays = box.value.length > 0;
    await U(() => txt(".id-pour footer").includes("Haiku 5"));
    K(box, "Enter", { metaKey: true });
    await U(() => $$(".id-row").length === 4);
    await U(() => box.value === "");
    R.groups = $$(".pg section h2").map((x) => x.textContent);
    R.made = $$(".id-made").map((x) => x.textContent);
    R.rows = $$(".id-row b").map((x) => x.textContent);
    const find = $(".id-find input");
    V(find, "passport");
    R.found = await U(() => $$(".id-row").length === 1 && txt(".id-row b"));
    V(find, "");
    await U(() => $$(".id-row").length === 4);
    $(".id-bar .chip").click();
    (await U(() => B("Questions", $(".pop")))).click();
    R.asked = await U(() => $$(".id-row").length === 1 && txt(".id-row b"));
    $(".id-bar .chip").click();
    (await U(() => B("Everything", $(".pop")))).click();
    await U(() => $$(".id-row").length === 4);
  `,
    "ideas-list",
  );
  expect(r).toMatchObject({
    stays: true,
    made: [
      "Two-temperature fit of the spectrum",
      "Renew the passport",
      "Why does the wind slow down far out?",
      "App that knows what is in the cellar boxes",
    ],
    found: "Renew the passport",
    asked: "Why does the wind slow down far out?",
  });
  expect(r.groups.sort()).toEqual(["Errands", "Projects", "Report"]);
  expect(r.rows).toHaveLength(4);
}, 30000);

it("an entry is changed where it stands: title, text, category, questions, notes; done and back again", async () => {
  const r = await ui(
    `${OPEN("Two-temperature")}
    R.first = [txt(".id-p h1"), $$(".id-note").length, $$(".id-own").length, txt(".id-rel")];
    // Escape takes it back, leaving the field keeps it.
    const edit = async (el, v, end) => { el.click(); const t = await U(() => $("textarea.ed")); if (v !== null) V(t, v); end === "esc" ? K(t, "Escape") : end === "enter" ? K(t, "Enter") : t.blur(); await U(() => !$("textarea.ed")); };
    await edit($(".id-p h1").parentElement, "Nonsense", "esc");
    R.kept = txt(".id-p h1");
    R.takes = txt(".id-takes .ed").trim();
    $(".id-takes .btn").click();
    R.again = await U(() => txt(".id-takes .ed").includes("for Two-temperature fit") && txt(".id-takes .ed").trim());
    await edit($(".id-p h1").parentElement, "Fit with two temperatures", "enter");
    await U(() => txt(".id-p h1") === "Fit with two temperatures");
    const dd = $$(".id-p dl dd .ed");
    await edit(dd[2], "Is it better than chance?\\n- Which lines?", "blur");
    await U(() => $$(".id-p dl li").length === 2 && txt(".id-p dl li") === "Is it better than chance?");
    R.open = $$(".id-p dl li").map((x) => x.textContent);
    await edit($$(".ed.none").find((x) => x.textContent === "Add a note"), "Ask **Dana** about the lines", "blur");
    await U(() => $$(".id-note").length === 2);
    R.note = $$(".id-note").at(-1).textContent;
    $$(".id-meta .chip")[1].click();
    (await U(() => B("New category", $(".pop")))).click();
    const n = await U(() => $(".id-name"));
    V(n, "Spectra");
    K(n, "Enter");
    await U(() => $$(".id-meta .chip")[1]?.textContent === "Spectra");
    $$(".id-own .tl")[0].click();
    R.all = await U(() => $(".id-own mark") && txt(".id-own p"));
    $$(".id-own .tl")[0].click();
    await U(() => !$(".id-own mark"));
  `,
    "ideas-entry",
  );
  expect(r).toMatchObject({
    first: ["Two-temperature fit of the spectrum", 1, 1, "Why does the wind slow down far out?"],
    kept: "Two-temperature fit of the spectrum",
    takes: "Low-level · low simple and short",
    again: "Low-level · high for Two-temperature fit of the spectrum",
    open: ["Is it better than chance?", "Which lines?"],
    all: POUR,
  });
  expect(r.note).toContain("You");
  expect(r.note).toContain("Ask Dana about the lines");
  expect(await found("Fit with two temperatures")).toMatchObject({
    category: "Spectra",
    open: ["Is it better than chance?", "Which lines?"],
  });
  // A thing to do is done with one click in the list, and one more brings it back.
  const d = await ui(`
    baton.command("ideas");
    const row = await U(() => $$(".id-row").find((x) => x.textContent.includes("passport")));
    $("button.id-tick", row).click();
    const t = await U(() => $(".toast"));
    R.toast = t.textContent;
    await U(() => !$$(".id-row").some((x) => x.textContent.includes("passport")));
    B("Undo", t).click();
    await U(() => $$(".id-row").some((x) => x.textContent.includes("passport")));
  `);
  expect(d.toast).toContain("Done: Renew the passport");
}, 40000);

it("talking about it: the conversation stands beside the entry and in no list; the proposal replaces nothing until it is taken", async () => {
  const r = await ui(
    `${OPEN("Fit with two")}
    B("Talk about it").click();
    const pane = await U(() => $$(".ses-m")[1]);
    R.first = await U(() => txt(".relayed .md"));
    R.head = txt(".relayed header b");
    R.hidden = !txt(".relayed").includes("thinking partner");
    R.update = await U(() => B("Update the entry").disabled);
    const box = await U(() => $(".comp textarea", pane));
    V(box, "Only the brightest star, the others are too faint.");
    await U(() => !$(".go", pane).disabled);
    K(box, "Enter");
    await U(() => $$(".turn .md", pane).some((x) => x.textContent.includes("You said Only the brightest")));
    R.listed = $$(".row-s .rt").some((x) => x.textContent.includes("two temperatures"));
    await U(() => !B("Update the entry").disabled);
  `,
    "ideas-talk",
  );
  expect(r).toMatchObject({ head: "Your idea", hidden: true, update: true, listed: false });
  expect(r.first).toContain("Fit with two temperatures");
  const i = await found("Fit with two temperatures");
  expect(S.get(i.chat)).toMatchObject({ idea: i.id, readOnly: true });
  const p = await ui(
    `${OPEN("Fit with two")}
    await U(() => $$(".ses-m")[1]);
    await U(() => !B("Update the entry").disabled);
    B("Update the entry").click();
    R.card = await U(() => txt(".id-prop"));
    R.title = txt(".id-p h1");
    R.marked = $$(".id-prop ins").map((x) => x.textContent.trim());
  `,
    "ideas-proposal",
  );
  expect(p.title).toBe("Fit with two temperatures");
  expect(p.card).toContain("It has become smaller.");
  expect(p.card).toContain("SOTA · max · it is needed now");
  expect(p.marked.join(" ")).toContain("thought through");
  expect((await found("Fit with two temperatures")).text).not.toContain("brightest");
  // In a narrow window the two halves take turns.
  const n = await ui(
    `${OPEN("Fit with two")}
    await U(() => $$(".ses-m")[1]);
    const seen = () => $$(".ses-m").map((x) => getComputedStyle(x).visibility === "visible");
    R.first = seen();
    B("Conversation", $(".seg")).click();
    R.then = await U(() => !seen()[0] && seen());
    R.fits = $$(".ses-m")[1].getBoundingClientRect().right <= innerWidth + 1 && $(".comp textarea").clientHeight >= 20;
  `,
    "ideas-narrow",
    undefined,
    "900x640",
  );
  expect(n).toEqual({ first: [true, false], then: [false, true], fits: true });
  await ui(`${OPEN("Fit with two")}
    B("Use it", await U(() => $(".id-prop"))).click();
    await U(() => !$(".id-prop") && txt(".id-p h1") === "Fit with two temperatures, thought through");`);
  expect((await found("Fit with two temperatures, thought through")).text).toContain("Only the brightest star");
  // The list says whether something is left to decide. What was not talked about has no mark.
  const LIST = `
    baton.command("ideas");
    const row = (t) => $$(".id-row").find((x) => x.textContent.includes(t)),
      marks = (t) => $$(".tag", row(t)).map((x) => x.textContent);
    await U(() => row("thought through"));`;
  expect(await ui(`${LIST} R.one = marks("thought through"); R.none = marks("cellar boxes");`)).toEqual({ one: ["3 open"], none: [] });
  await call("send", { uid: i.chat, text: "answered: nothing" });
  await has(i.chat, "You said answered: nothing");
  await until(() => S.get(i.chat)?.status === "idle");
  const a = await ui(
    `${OPEN("thought through")}
    await U(() => $$(".ses-m")[1] && !B("Update the entry").disabled);
    B("Update the entry").click();
    R.card = await U(() => txt(".id-prop"));
    B("Use it", $(".id-prop")).click();
    await U(() => !$(".id-prop"));
    R.tag = txt(".id-meta .tag");`,
    "ideas-answered",
  );
  expect(a.card).toMatch(/Answered.*What does it cost\? nothing/);
  expect(a.tag).toBe("Ready");
  expect(await ui(`${LIST} R.one = marks("thought through");`, "ideas-ready")).toEqual({ one: ["Ready"] });
}, 40000);

it("a project out of it: brief, new folder, a strong model; the entry leads to the session and the session back to the entry", async () => {
  const r = await ui(
    `${OPEN("cellar boxes")}
    B("Make it a project").click();
    const box = await U(() => $(".sheet .editor textarea"));
    R.brief = box.value;
    R.usual = $(".sheet .chip.big").title;
    $(".sheet .chip.big").click();
    (await U(() => B("New folder", $(".folders .pop")))).click();
    await U(() => txt(".sheet .chip.big").trim() !== "workspace");
    R.folder = txt(".sheet .chip.big").trim();
    R.new = await U(() => $$(".sheet .quiet").map((x) => x.textContent).find((x) => x.startsWith("New, made")));
    R.agent = await U(() => txt(".ag.on b"));
    R.model = await U(() => txt(".cfg .chip"));
    R.compare = !!B("Compare", $(".sheet"));
    R.takes = txt(".sheet .id-hint");
    // It is chosen already. Another choice stands, and one click goes back.
    const chips = () => $$(".sheet .cfg .chip").map((x) => x.textContent.trim());
    R.chosen = chips()[1];
    $$(".sheet .cfg .chip")[1].click();
    (await U(() => $$(".pop button").find((x) => /^low/i.test(x.textContent.trim())))).click();
    const again = await U(() => B("Choose what is suggested", $(".sheet .id-hint")));
    R.other = chips()[1];
    again.click();
    await U(() => txt(".sheet .id-hint").includes("Chosen below"));
    R.back = chips()[1];
  `,
    "ideas-push",
  );
  expect([r.chosen, r.other, r.back].map((x: string) => x.toLowerCase())).toEqual(["high", "low", "high"]);
  expect(r.takes).toMatch(/Chosen below: .+, high\. You can change it/);
  expect(r.brief).toStartWith("# App that knows what is in the cellar boxes");
  expect(r.brief).toContain("## First step\nPhotograph three boxes");
  expect(r).toMatchObject({ folder: "app-that-knows-what-is-in-the-cellar-box", agent: "Claude 1", compare: false });
  expect(r.model).not.toContain("Haiku");
  expect(r.takes).toStartWith("Mid-tier · high photos, lists and search belong together");
  expect(r.brief).not.toContain("mid-tier");
  const dir = join(h.wb, "projects/app-that-knows-what-is-in-the-cellar-box");
  expect(r.usual).toBe("~/workspace");
  expect(r.new).toContain("projects/app-that-knows");
  expect(existsSync(dir)).toBe(false);
  const s = await ui(
    `${OPEN("cellar boxes")}
    B("Make it a project").click();
    await U(() => $(".sheet .editor textarea"));
    $(".sheet .chip.big").click();
    (await U(() => B("New folder", $(".folders .pop")))).click();
    await U(() => $$(".sheet .quiet").some((x) => x.textContent.startsWith("New, made")));
    const go = await U(() => { const b = B("Start", $(".sheet footer")); return !b.disabled && b; });
    go.click();
    await U(() => !$(".sheet") && $(".ses .links"));
    R.from = txt(".links");
    R.title = txt(".ttl h1");
    $(".links button").click();
    R.back = await U(() => txt(".id-link"));
    R.tag = txt(".id-meta .tag");
  `,
    "ideas-started",
  );
  expect(s.from).toContain("Began as your idea");
  expect(s.title).toBe("App that knows what is in the cellar boxes");
  expect(s.back).toContain("Became a project");
  expect(s.tag).toBe("Done");
  expect(existsSync(dir)).toBe(true);
  const u = (await found("App that knows what is in the cellar boxes")).session;
  await until(() => S.get(u)?.status === "idle");
  expect((await items(u))[0].text).toStartWith("# App that knows what is in the cellar boxes");
  expect(readFileSync(join(home, ".claude/last-run.json"), "utf8")).not.toContain('"haiku"');
}, 40000);

it("several at once: select, one sheet with a numbered brief, one session that leads back to each of them", async () => {
  await call("ideaPour", {
    text: "A lamp that follows the sun #Tools\nA shelf that counts its books #Tools\nA door that knows the cat #Tools",
  });
  for (const t of ["A lamp that follows the sun", "A shelf that counts its books", "A door that knows the cat"]) await found(t);
  const r = await ui(
    `
    baton.command("ideas");
    const row = (t) => $$(".id-row").find((x) => x.textContent.includes(t)),
      bar = () => txt(".id-sel b");
    await U(() => row("the cat"));
    B("Select", $(".id-bar")).click();
    R.none = await U(() => bar());
    R.off = B("Make one project", $(".id-sel")).disabled;
    R.ticks = $$(".id-row button.id-tick").length; // a to-do is selected and not done
    $(".ln-m", row("the cat")).click();
    R.one = await U(() => bar() === "1 selected" && !!B("Make it a project", $(".id-sel")) && row("the cat").matches(".on"));
    $(".id-tick", row("its books")).click();
    await U(() => bar() === "2 selected");
    // The selection stays while something else is searched for; Escape empties the field first.
    const find = $(".id-find input");
    find.focus();
    V(find, "follows the sun");
    await U(() => $$(".id-row").length === 1);
    $(".ln-m", row("the sun")).click();
    await U(() => bar() === "3 selected");
    K(find, "Escape");
    await U(() => $$(".id-row").length > 3);
    R.kept = bar();
    R.checked = $$(".id-row [role=checkbox][aria-checked=true]").length;
    const seen = $(".id-sel").getBoundingClientRect();
    R.inside = seen.bottom <= innerHeight && seen.right <= innerWidth;
  `,
    "ideas-select",
  );
  expect(r).toEqual({ none: "Select entries", off: true, ticks: 0, one: true, kept: "3 selected", checked: 3, inside: true });
  await ui(`
    baton.command("ideas");
    const row = (t) => $$(".id-row").find((x) => x.textContent.includes(t)),
      click = (t, x) => $(".ln-m", row(t)).dispatchEvent(new MouseEvent("click", { bubbles: true, ...x }));
    await U(() => row("the cat"));
    const l = $$(".id-row b").map((x) => x.textContent);
    click(l[0], { metaKey: true }); // begins to select
    await U(() => txt(".id-sel b") === "1 selected");
    click(l[2], { shiftKey: true });
    await U(() => txt(".id-sel b") === "3 selected");
    B("All", $(".id-sel")).click();
    await U(() => txt(".id-sel b") === l.length + " selected");
    B("None", $(".id-sel")).click();
    await U(() => txt(".id-sel b") === "Select entries");
    K(document.body, "Escape");
    await U(() => !$(".id-sel") && !$(".id-row .bx"));
  `);
  const s = await ui(
    `
    baton.command("ideas");
    const row = (t) => $$(".id-row").find((x) => x.textContent.includes(t));
    await U(() => row("the cat"));
    B("Select", $(".id-bar")).click();
    await U(() => $(".id-sel"));
    for (const t of ["the cat", "the sun", "its books"]) {
      $(".ln-m", row(t)).click();
      await U(() => row(t).matches(".on"));
    }
    B("Make one project", $(".id-sel")).click();
    const box = await U(() => $(".sheet .editor textarea"));
    R.brief = box.value;
    R.title = $(".sheet").textContent.includes("Make one project of 3 ideas");
    R.takes = $$(".sheet .id-hint .tk").length;
    R.usual = $(".sheet .chip.big").title;
    $(".sheet .chip.big").click();
    (await U(() => B("New folder", $(".folders .pop")))).click();
    await U(() => txt(".sheet .chip.big").trim() !== "workspace");
    R.folder = txt(".sheet .chip.big").trim();
    await U(() => $$(".sheet .quiet").some((x) => x.textContent.startsWith("New, made")));
    const go = await U(() => { const b = B("Start", $(".sheet footer")); return !b.disabled && b; });
    go.click();
    await U(() => !$(".sheet") && $(".ses .links"));
    R.from = await U(() => txt(".links").includes("3 of your ideas") && txt(".links"));
    $(".links .menu button").click();
    R.list = (await U(() => $(".pop") && $$(".pop button"))).map((x) => x.textContent);
    $$(".pop button")[1].click();
    R.back = await U(() => txt(".id-p h1"));
    R.tag = txt(".id-meta .tag");
  `,
    "ideas-together",
  );
  expect(s.brief).toStartWith("# 3 ideas: A door that knows the cat, A lamp that follows the sun and 1 more\n");
  expect(s.brief).toContain("## 3. A shelf that counts its books");
  expect(s).toMatchObject({
    title: true,
    takes: 3,
    usual: "~/workspace",
    folder: "tools-ideas",
    back: "A lamp that follows the sun",
    tag: "Started",
  });
  expect(s.from).toContain("0 done");
  expect(s.list).toHaveLength(3);
  expect(s.list[1]).toContain("2. A lamp that follows the sun");
  const u = (await found("A lamp that follows the sun")).session;
  for (const t of ["A shelf that counts its books", "A door that knows the cat"])
    expect(await found(t)).toMatchObject({ stage: "started", session: u });
  await until(() => S.get(u)?.status === "idle");
}, 60000);

it("a text that nobody can sort waits and says why; the palette keeps a thought; the settings say who reads them", async () => {
  for (const id of ["claude-1", "claude-2"]) await call("account", { id, set: { enabled: false } });
  const r = await ui(
    `
    baton.command("ideas");
    const box = await U(() => $(".id-pour textarea"));
    await U(() => txt(".id-pour footer").includes("Kept now, sorted later"));
    V(box, "todo water the plants #Home");
    await U(() => !B("Keep").disabled);
    B("Keep").click();
    const line = await U(() => $(".id-line .id-cut") && $(".id-line"));
    await U(() => B("Sort again", line));
    R.line = line.textContent;
  `,
    "ideas-waiting",
  );
  expect(r.line).toContain("todo water the plants #Home");
  expect(r.line).toContain("None of your agents has a model for this");
  await call("account", { id: "claude-1", set: { enabled: true } });
  await found("water the plants");
  const s = await ui(
    `
    baton.command("palette");
    const q = await U(() => $(".pal-i input"));
    V(q, "Learn to bake bread");
    (await U(() => $$(".pal-l button").find((b) => b.textContent.startsWith("Keep for later")))).click();
    await U(() => $(".toast"));
    baton.command("settings");
    const sec = await U(() => $$(".pg section").find((x) => x.textContent.startsWith("Ideas")));
    R.now = await U(() => $(".chip.big", sec)?.textContent.includes("Haiku") && $(".chip.big", sec).textContent);
    $(".chip.big", sec).click();
    R.offers = await U(() => $$(".pop button", sec).length > 1 && $$(".pop .mh", sec).map((x) => x.textContent));
    R.models = $$(".pop button .ml > span", sec).map((x) => x.textContent);
    $(".chip.big", sec).click();
    const web = $$(".toggle", sec).find((x) => x.textContent.startsWith("Look things up")),
      sites = $$(".toggle", sec).find((x) => x.textContent.startsWith("Sites they may read"));
    R.web = $("input", web).checked;
    $("input", web).click();
    await U(() => $("input", web).checked);
    B("Show", sites).click();
    const list = await U(() => $("textarea", sec));
    R.sites = list.value.split("\\n");
    V(list, "arxiv.org\\n*.example.com");
    await W(80); // until the page knows what was typed
    B("Save", sec).click();
    R.bad = await U(() => $$(".toast").map((x) => x.textContent).find((x) => x.includes("Not the name")));
    R.kept = $("textarea", sec).value;
    V(list, "arxiv.org\\nhttps://www.example.org/a");
    await W(80); // until the page knows what was typed
    B("Save", sec).click();
    await U(() => !$("textarea", sec) && sites.textContent.includes("2 sites"));
    sec.scrollIntoView();
  `,
    "ideas-settings",
  );
  expect([s.web, s.kept]).toEqual([false, "arxiv.org\n*.example.com"]);
  expect(s.sites).toContain("arxiv.org");
  expect(s.bad).toContain("*.example.com");
  expect((await call("boot")).prefs.ideaWeb).toEqual({ on: true, sites: ["arxiv.org", "example.org"] });
  expect(s.now).toBe("Automatic: Haiku 5, Claude 1");
  expect(s.offers).toContain("Claude Work");
  expect(s.models).toEqual(expect.arrayContaining(["Automatic", "Opus 5.6", "Haiku 5"]));
  expect(s.models).not.toContain("Default");
  expect(s.models.filter((x: string) => x === "Fable 5.2")).toHaveLength(1); // only where it is included
  await found("Learn to bake bread");
}, 40000);
