// Quoting what is selected, and the terminal as a tab beside the conversation.
import { afterAll, beforeAll, expect } from "bun:test";
import { call, down, h, has, items, start, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";
beforeAll(up, 15000);
afterAll(down);
const MARK = `
    const pick = (e) => { const r = document.createRange(); r.selectNodeContents(e); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
    const part = (e, from, to) => { const r = document.createRange(); r.setStart(e, from); r.setEnd(e, to); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
    const pane = (u) => $$(".ses-m").find((x) => x.dataset.uid === u);
    // The message field of a pane that has just come takes the focus a moment later, and with it what was selected. Then it is selected again.
    const marked = (again) => U(() => $(".quote-b") || (getSelection().isCollapsed && again(), null));
`;

it("what is selected goes above the message field, formulas as TeX, and is sent as a quote", async () => {
  const main = `claude-work:${h.main}`,
    u = await start("claude-2", "second");
  await has(u, "You said second");
  const r = await ui(
    `${MARK}
    baton.command("open", ${JSON.stringify(main)});
    const p = await U(() => $$(".say .md p").find((x) => x.textContent.includes("The blow-up is numerical")));
    pick(p);
    const b = await marked(() => pick(p));
    R.buttons = $$("button", b).length;
    B("Quote", b).click();
    await U(() => $(".quoted blockquote"));
    R.text = txt(".quoted span");
    R.gone = !$(".quote-b") && getSelection().isCollapsed;
    // A second one, taken back again.
    pick($$(".say .md p").at(-1));
    baton.command("quote");
    await U(() => $$(".quoted blockquote").length === 2);
    $$('.quoted button[title="Remove"]')[1].click();
    await U(() => $$(".quoted blockquote").length === 1);
    // From one session into the one beside it.
    baton.command("beside", ${JSON.stringify(u)});
    await U(() => pane(${JSON.stringify(u)})?.textContent.includes("You said second"));
    const t = $$(".user .ut", pane(${JSON.stringify(main)}))[0].firstChild;
    part(t, 0, 28);
    const c = await marked(() => part(t, 0, 28));
    R.two = $$("button", c).length;
    $$("button", c)[1].click();
    const right = pane(${JSON.stringify(u)});
    await U(() => $(".quoted blockquote", right));
    R.from = $(".quoted small", right).textContent;
    const box = $(".comp textarea", right);
    V(box, "what do you think?");
    await U(() => !$(".go", right).disabled);
    K(box, "Enter");
    await U(() => $(".cited", right));
    R.cited = $(".cited", right).textContent;
    R.rest = $$(".user .ut", right).at(-1).textContent;
    R.empty = !$(".quoted", right);
  `,
    "quote",
  );
  expect(r).toMatchObject({ buttons: 1, gone: true, two: 2, rest: "what do you think?", empty: true });
  expect(r.text).toContain("The step is fixed at $\\Delta t = 0.04$");
  expect(r.from).toBe("From “Stability of the drift solver at small time steps”");
  expect(r.cited).toStartWith("From “Stability of the drift solver at small time steps”:");
  const said = (await items(u)).filter((i) => i.k === "user").at(-1).text as string;
  expect(said).toMatch(/^> From “Stability of the drift solver at small time steps”:\n>\n> The drift solver blows up/);
  expect(said).toEndWith("\n\nwhat do you think?");
}, 40000);

it("the terminal is a tab beside the conversation, keeps running, and can be moved below", async () => {
  const u = await start("claude-1", "with a shell"),
    v = await start("claude-1", "without one");
  await has(u, "You said with a shell");
  await has(v, "You said without one");
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    await U(() => $(".insp"));
    R.tabs = $$(".insp-h button").map((x) => x.textContent);
    const narrow = $(".insp").getBoundingClientRect().width;
    B("Terminal", $(".insp-h")).click();
    await U(() => $(".insp .term .xterm"));
    const shell = $(".insp .term-x");
    R.wider = $(".insp").getBoundingClientRect().width > narrow + 150;
    R.where = $(".insp .term header span").textContent;
    // Another session: no shell starts by itself there.
    baton.command("open", ${JSON.stringify(v)});
    await U(() => $(".insp .empty"));
    R.offers = $(".insp .empty button").textContent;
    // Back: the same shell is still there.
    baton.command("open", ${JSON.stringify(u)});
    await U(() => $(".insp .term .xterm"));
    R.kept = $(".insp .term-x") === shell;
    $('.insp .term button[title="Show it below the conversation"]').click();
    await U(() => $(".ses-m .term .xterm"));
    R.below = !$(".insp .term") && $(".ses-m .term-x") === shell;
    $('.ses-m .term button[title="Show it at the side"]').click();
    await U(() => $(".insp .term .xterm"));
    $('.insp .term button[title="End"]').click();
    await U(() => !$(".term"));
    R.back = $(".insp-h .on").textContent;
  `,
    "terminal",
  );
  expect(r).toMatchObject({ tabs: ["Details", "Changes", "Terminal"], wider: true, kept: true, below: true, back: "Details" });
  expect(r.where).toEndWith("simulations");
  expect(r.offers).toBe("Open one in simulations");
  expect((await call("status")).terms).toBe(0);
}, 40000);
