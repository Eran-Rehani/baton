// Two sessions next to each other, in the real interface.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { S, call, down, has, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";
beforeAll(up, 15000);
afterAll(down);

it("two sessions stand next to each other; both are live, and the keyboard belongs to the one in use", async () => {
  const a = await start("claude-1", "left one"),
    b = await start("claude-2", "right one"),
    c = await start("claude-2", "third one");
  await has(a, "You said left one");
  await has(b, "You said right one");
  await has(c, "You said third one");
  const r = await ui(`
    const pane = (u) => $$(".ses-m").find((x) => x.dataset.uid === u);
    const one = ${JSON.stringify(a)}, two = ${JSON.stringify(b)}, three = ${JSON.stringify(c)};
    baton.command("open", one);
    await U(() => pane(one)?.textContent.includes("You said left one"));
    R.one = $$(".ses-m").length;
    baton.command("split");
    const box = await U(() => $(".pal input"));
    R.asks = box.placeholder;
    V(box, "right one");
    await U(() => $$(".pal-l button").length === 1);
    K(box, "Enter");
    await U(() => pane(two)?.textContent.includes("You said right one"));
    R.two = $$(".ses-m").map((x) => Math.round(x.getBoundingClientRect().width));
    R.leftStays = pane(one).textContent.includes("You said left one");
    R.active = [pane(one).classList.contains("aside"), pane(two).classList.contains("aside")];
    // Written on the right, answered on the right.
    const box2 = $(".comp textarea", pane(two));
    V(box2, "hello right");
    await U(() => !$(".go", pane(two)).disabled);
    K(box2, "Enter");
    await U(() => pane(two).textContent.includes("You said hello right"));
    R.notLeft = !pane(one).textContent.includes("hello right");
    // A click into the left one, then another session from the list: it takes the left place.
    pane(one).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await U(() => pane(two).classList.contains("aside"));
    $$(".row-s .hit-a").find((x) => x.textContent.includes("third one")).click();
    await U(() => pane(three)?.textContent.includes("You said third one"));
    R.kept = !!pane(two) && !pane(one);
    // Back leads to the pair before; closing one side leaves the other.
    baton.command("back");
    await U(() => pane(one)?.textContent.includes("You said left one") && pane(two));
    $$('button[title="Close this side"]', pane(one))[0].click();
    await U(() => $$(".ses-m").length === 1);
    R.left = !!pane(two);
  `);
  expect(r).toMatchObject({
    one: 1,
    asks: "Which session?",
    leftStays: true,
    active: [true, false],
    notLeft: true,
    kept: true,
    left: true,
  });
  expect(r.two).toHaveLength(2);
  expect(Math.abs(r.two[0] - r.two[1])).toBeLessThan(12);
  expect(r.two[0]).toBeGreaterThan(400);
}, 40000);
test("both are in front of the owner, so both count as read", async () => {
  const a = await start("claude-1", "one"),
    b = await start("claude-2", "two");
  await has(a, "You said one");
  await has(b, "You said two");
  for (const u of [a, b]) await call("unread", { uid: u });
  await until(() => S.get(a)?.unread && S.get(b)?.unread);
  await call("presence", { uid: a, also: b, focused: true });
  await until(() => !S.get(a).unread && !S.get(b).unread);
  await call("presence", { uid: null, focused: true });
});
