// Agents that work for a session, messages and signed-out agents, in the real interface. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect } from "bun:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { ask, begin, session } from "./connection-kit.ts";
import { S, call, down, has, idle, th, until } from "./harness.ts";
import { it, ui } from "./webkit.ts";

beforeAll(() => begin({ BATON_TEAM_WAIT: "150" }), 15000);
afterAll(down);
const kids = (u: string) => [...S.values()].filter((s) => s.lead === u),
  usd = (v: number) => "$" + v.toFixed(2);

it("they stand below the conversation and under their session, open beside it, and ask there", async () => {
  const u = await session("claude-2");
  await call("rename", { uid: u, title: "Improve the solver" });
  for (const a of ["claude-1", "claude-2"]) await call("caps", { account: a, force: true });
  await ask(u, "start_agent", {
    agent: "claude-1",
    task: "long look at the numerics",
    name: "Check the numerics",
    model: "opus",
    effort: "high",
  });
  await ask(u, "start_agent", { agent: "Antigravity", task: "look for simpler ways", name: "Look for simpler ways" });
  await ask(u, "start_agent", { agent: "claude-1", task: "run it", name: "Run the tests" });
  await until(() => kids(u).length === 3 && kids(u).some((k) => k.status === "waiting"));
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    const strip = await U(() => $(".team"));
    R.head = $(".team-h").textContent;
    R.names = $$(".tm b").map((x) => x.textContent);
    R.model = $$(".tm-m").map((x) => x.textContent)[0];
    // Their questions stand in the session, with the name of the one that asks.
    R.asks = txt(".pend-of > button");
    R.card = !!$(".pend-of .pend");
    // In the list they stand under their session and not on their own.
    R.sub = $$(".row-s.sub .rt").map((x) => x.textContent).sort();
    R.top = $$(".row-s:not(.sub) .rt").filter((x) => ["Check the numerics", "Run the tests"].includes(x.textContent)).length;
    // They can be closed, and opened again. One that needs the owner stays.
    $(".row-s .kids").click();
    await U(() => $$(".row-s.sub").length === 1);
    R.shut = [$(".row-s .kids").getAttribute("aria-expanded"), txt(".row-s.sub .rt")];
    $(".row-s .kids").click();
    await U(() => $$(".row-s.sub").length === 3);
    // It lies over the badge, and with ⌘ it selects like the rest of the row.
    const at = (q) => $(q).getBoundingClientRect(), k = at(".row-s .kids"), b = at(".row-s .fan");
    R.over = k.left <= b.left && k.right >= b.right && k.right <= at(".row-s .rb").left;
    $(".row-s .kids").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true, ctrlKey: true }));
    await U(() => $(".row-s.choose.on"));
    R.plain = !$(".kids") && !$(".fan");
    K(document.body, "Escape");
    await U(() => $(".kids") && $$(".row-s.sub").length === 3);
    // A step that has started one opens it; so does a click in the strip.
    $$(".tm").find((x) => x.textContent.includes("Check the numerics")).click();
    const right = await U(() => $$(".ses-m")[1]);
    await U(() => $(".relayed", right));
    R.relayed = txt(".relayed header b");
    R.task = $(".relayed .md", right).textContent.trim();
    R.works = $(".links", right).textContent;
    // The owner speaks to it like to any session.
    const box = $(".comp textarea", right);
    V(box, "also look at the time step");
    await U(() => !$(".go", right).disabled);
    K(box, "Enter");
    await U(() => $$(".user .ut", right).some((x) => x.textContent === "also look at the time step"));
    // The answer to the question from the lead's side.
    B("Allow", $(".pend-of")).click();
    await U(() => !$(".pend-of"));
    R.done = true;
  `,
    "team",
  );
  expect(r).toMatchObject({
    head: "3 agents2 working",
    names: ["Check the numerics", "Look for simpler ways", "Run the tests"],
    asks: "C1Run the tests",
    card: true,
    sub: ["Check the numerics", "Look for simpler ways", "Run the tests"],
    top: 0,
    shut: ["false", "Run the tests"],
    over: true,
    plain: true,
    relayed: "From Claude 2 that leads this work",
    task: "long look at the numerics",
    done: true,
  });
  expect(r.model).toBe("Opus 5.6, high");
  expect(r.works).toContain("Works for");
  expect(r.works).toContain("Improve the solver");
  for (const k of kids(u)) await call("interrupt", { uid: k.uid });
}, 40000);

it("the lead gets the answers in a message of their own, and the Now page shows what was said", async () => {
  const u = await session("claude-2");
  writeFileSync(
    join(th, ".story.json"),
    JSON.stringify({ go: ['mcp start_agent {"agent":"claude-1","task":"one part","name":"One part"}', "I go on when it is done"] }),
  );
  await call("send", { uid: u, text: "go" });
  await until(() => kids(u).length === 1);
  await idle(kids(u)[0].uid);
  await ask(u, "tell_user", { title: "The fit converged", text: "chi2 = 1.03 after 400 steps. The table is in results.csv." });
  const r = await ui(
    `
    await U(() => $(".msg"));
    R.msg = [txt(".msg b"), txt(".msg p")];
    $$(".msg button").find((x) => x.textContent === "Open session").click();
    await U(() => $$(".relayed header b").some((x) => x.textContent === "Your agent has finished"));
    R.kid = !!$(".step .kid") || !!$(".work-h");
    baton.command("now");
    (await U(() => $('.msg button[title="Put away"]'))).click();
    await U(() => !$(".msg"));
    R.gone = true;
    baton.command("settings");
    const t = await U(() => $$(".toggle").find((x) => x.textContent.includes("Agents may start other agents")));
    R.on = $("input", t).checked;
    const mid = () => $$(".toggle").find((x) => x.textContent.includes("Mid-tier models for these agents"));
    R.mid = $("input", mid()).checked;
    $("input", mid()).click();
    await U(() => $("input", mid()).checked);
    R.midOn = true;
    R.ring = $$(".toggle").some((x) => x.textContent.includes("Ring the phone"));
  `,
    "message",
  );
  expect(r).toMatchObject({
    msg: ["The fit converged", "chi2 = 1.03 after 400 steps. The table is in results.csv."],
    kid: true,
    gone: true,
    on: true,
    mid: false,
    midOn: true,
    ring: true,
  });
  expect((await call("boot")).prefs.team).toMatchObject({ on: true, mid: true });
  await call("prefs", { team: { on: true, most: 4, mid: false } });
}, 40000);

it("Details adds up what a session has used with its agents: also those in the archive, and it says whose price is not known", async () => {
  const u = await session("claude-2"),
    alone = await session("claude-2"),
    look = async (uid: string, name?: string) => {
      const r = await ui(
        `
    baton.command("open", ${JSON.stringify(uid)});
    await U(() => txt(".ttl h1"));
    if (!$(".insp")) baton.command("inspector");
    await U(() => $$(".insp dt").some((x) => x.textContent === "Runs in"));
    const dt = $$(".insp dt").find((x) => x.textContent.endsWith("gents"));
    R.row = dt ? [dt.textContent, dt.nextElementSibling.textContent, dt.nextElementSibling.title] : null;
  `,
        { name },
      );
      return r.row;
    },
    /** All have ended, the lead has their answers, and everything is counted. */
    settled = async () => {
      for (let same = 0, was = ""; same < 5; await Bun.sleep(300)) {
        const now = JSON.stringify([S.get(u), ...kids(u)].map((s) => [s.status, s.cost]));
        same = now === was && !/working|starting/.test(now) ? same + 1 : 0;
        was = now;
      }
    };
  await call("send", { uid: u, text: "hold 800000" });
  await has(u, "You said hold 800000");
  await ask(u, "start_agent", { agent: "Antigravity", task: "look at it", name: "No price" });
  await settled();
  expect(await look(u)).toEqual(["Its agents", "No price", "No price is known for Antigravity"]);
  await ask(u, "start_agent", { agent: "claude-1", task: "hold 700000", name: "First" });
  await ask(u, "start_agent", { agent: "claude-1", task: "hold 900000", name: "Second" });
  await settled();
  const cost = (n: string) => kids(u).find((k) => k.title === n)!.cost,
    own = S.get(u).cost,
    theirs = cost("First") + cost("Second");
  expect([own > 0.5, cost("First") > 0.1, cost("Second") > 0.15]).toEqual([true, true, true]); // nothing that gets lost in rounding
  const is = [
    "With its agents",
    `${usd(own + theirs)}1 without a price`,
    `This session ${usd(own)}, 2 agents ${usd(theirs)}, at list prices\nNo price is known for Antigravity`,
  ];
  expect(await look(u, "cost")).toEqual(is);
  await call("archive", { uid: kids(u).find((k) => k.title === "Second")!.uid, v: true });
  await until(() => kids(u).some((k) => k.archived));
  expect(await look(u)).toEqual(is);
  expect(await look(alone)).toBeNull();
}, 60000);

it("an agent that is signed out says so, is not chosen for new work, and comes back after the sign-in", async () => {
  const u = await session("claude-1");
  await call("send", { uid: u, text: "signedout" });
  await until(() => S.get(u)?.status === "idle");
  const accounts = async () => (await call("boot")).accounts.find((a: any) => a.id === "claude-1").signedOut;
  for (let i = 0; i < 100 && !(await accounts()); i++) await Bun.sleep(30);
  expect((await accounts()).why).toContain("/login");
  const lead = await session("claude-2");
  expect(await ask(lead, "start_agent", { agent: "claude-1", task: "t", name: "n" })).toContain("signed out; only the user can sign in");
  const r = await ui(
    `
    const l = await U(() => $$(".limit").find((x) => x.textContent.includes("Claude 1 is signed out")));
    R.button = !!B("Sign in", l);
    baton.command("new");
    const a = await U(() => $$(".ag").find((x) => x.textContent.includes("Claude 1")));
    R.agent = [a.disabled, a.textContent.includes("Signed out")];
  `,
    "signedout",
  );
  expect(r).toMatchObject({ button: true, agent: [true, true] });
  // It answers again: the notice is over without anybody pressing something.
  await call("send", { uid: u, text: "back" });
  await has(u, "You said back");
  for (let i = 0; i < 100 && (await accounts()); i++) await Bun.sleep(30);
  expect(await accounts()).toBeUndefined();
}, 40000);
