// The line of time in the window: the small one on the first page, the large one under Relay, what they say, and where a click leads.
import { afterAll, beforeAll, expect } from "bun:test";
import { S, call, down, h, has, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const main = "claude-work:" + h.main;
let asks = "";
beforeAll(async () => {
  await up();
  asks = await start("claude-2", "question about the grid");
  await until(() => S.get(asks)?.pending.length);
  await has(await start("claude-1", "Short and done"), "You said Short and done");
  await call("trigger", {
    when: { type: "time", at: Date.now() + 2 * 3600e3 },
    do: { type: "send", uid: main, text: "Go on" },
    label: "Repeat it at night",
  });
}, 25000);
afterAll(down);

it("the first page shows the last twelve hours, and a click leads to the whole of it", async () => {
  const r = await ui(
    `const c = await U(() => $(".now-s .dayb"));
    await U(() => $$(".ch", c).length > 3);
    R.lanes = $$(".day-l", c).length;
    R.asks = !!$(".ch .wait", c);
    R.later = $$(".nx", c).length;
    R.said = $(".day-s", c).textContent;
    const now = $(".day-n", c).getBoundingClientRect().left;
    // Nothing of what was lies behind the line of now, and nothing of what comes before it.
    R.before = $$(".ch", c).every((x) => x.getBoundingClientRect().right <= now + 1);
    R.after = $$(".nx", c).every((x) => x.getBoundingClientRect().left > now);
    c.click();
    await U(() => $(".dayp .ch"));
    R.page = $(".nav.on").title;`,
    "day-now",
  );
  expect(r).toMatchObject({ lanes: 3, asks: true, later: 1, before: true, after: true, page: "Relay" });
  expect(r.said).toContain("of work");
  expect(r.said).toMatch(/\d sessions/);
}, 20000);

it("a lane for every account, each session with its times, and what comes next behind the line of now", async () => {
  const r = await ui(
    `baton.command("relay");
    const p = await U(() => $(".dayp")), chip = (t) => $$("button.ch", p).find((x) => x.title.startsWith(t));
    await U(() => chip("Stability of the drift"));
    R.head = [txt(".dayp h2"), $(".dayp .seg .on").textContent];
    R.lanes = $$(".day-l > .badge", p).map((x) => x.textContent);
    R.known = chip("Stability of the drift").title.split("\\n");
    R.asked = chip("question about the grid").title.split("\\n");
    R.next = $$("button.nx", p).map((x) => x.title.split("\\n")[0]);
    R.resets = $$(".rs5", p).length;
    R.old = !!chip("Outline of the heat transfer");
    // They lie in rows, so none covers another.
    const b = $$("button.ch, button.nx", p).map((x) => [x.closest(".day-l"), x.getBoundingClientRect()]);
    R.apart = b.every(([l, a], i) => b.every(([m, c], k) => k <= i || l !== m || a.right <= c.left || c.right <= a.left || a.bottom <= c.top || c.bottom <= a.top));
    R.inside = b.every(([, a]) => a.left >= p.getBoundingClientRect().left && a.right <= p.getBoundingClientRect().right);
    B("3d", p).click();
    await U(() => chip("Outline of the heat transfer"));
    R.days = [txt(".dayp h2"), $$(".day-g.mid small", p).length >= 2];
    chip("Stability of the drift").click();
    await U(() => $(".ses .ttl h1"));
    R.opened = txt(".ses .ttl h1");`,
    "day-relay",
  );
  expect(r).toMatchObject({
    head: ["Last 24 hours", "24h"],
    lanes: ["C1", "C2", "CW"],
    next: ["Repeat it at night"],
    resets: 3,
    old: false,
    apart: true,
    inside: true,
    days: ["Last three days", true],
    opened: "Stability of the drift solver at small time steps",
  });
  // Before Baton kept a record the times are about; what it has seen itself is exact, and what still goes on ends now.
  expect(r.known[1]).toMatch(/^about .*\d\d:\d\d – \d\d:\d\d$/);
  expect(r.known[2]).toStartWith("worked ");
  expect(r.asked[1]).toMatch(/^\d\d:\d\d – now$/);
  expect(r.asked[2]).toContain("waited for you");
}, 20000);
