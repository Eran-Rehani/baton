// Several sessions at once on a paired phone: what it may do with them, and the page at iPhone size. BATON_SHOTS=<folder> keeps the pictures.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { S, call, down, h, has, items, start, th, until, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair, phone, said } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";

const main = "claude-work:" + h.main;
let p: Awaited<ReturnType<typeof phone>>, eye: Awaited<ReturnType<typeof phone>>, px: Proxied, only: Proxied;
let a = "",
  b = "",
  c = "";
beforeAll(async () => {
  network({ BATON_AWAY: "0" });
  await up();
  [a, b, c] = await Promise.all([start("claude-1", "First grid"), start("claude-2", "Second grid"), start("claude-1", "Third grid")]);
  await Promise.all([has(a, "You said First grid"), has(b, "You said Second grid"), has(c, "You said Third grid")]);
  await call("phonesOn", { on: true });
  const act = await pair("act"),
    view = await pair("view");
  p = await phone(act);
  eye = await phone(view);
  px = proxy(PORT, NAME, OWNER, act);
  only = proxy(PORT, NAME, OWNER, view);
}, 20000);
afterAll(async () => {
  px?.stop();
  only?.stop();
  await down();
});

test("it puts several into a folder or the archive; deleting them and changing folders stay on the Mac", async () => {
  const id = await p.ask("folderPut", { uids: [a, b], name: "Grids" });
  await until(() => S.get(a)?.folder === id && S.get(b)?.folder === id);
  await until(() => p.got.some((e) => e.t === "folders" && e.list[0]?.name === "Grids"));
  expect((await p.ask("boot")).folders).toEqual([{ id, name: "Grids" }]);
  await p.ask("archive", { uids: [a, b], v: true });
  await until(() => S.get(a)?.archived && S.get(b)?.archived);
  await p.ask("archive", { uids: [a, b], v: false });
  await until(() => !S.get(a)?.archived && !S.get(b)?.archived);
  for (const [m, x] of [
    ["delete", { uids: [a] }],
    ["deleteLook", { uids: [a] }],
    ["bin", {}],
    ["binBack", { id: "x" }],
    ["binEmpty", {}],
    ["folderRename", { id, name: "Mine" }],
    ["folderRemove", { id }],
  ] as const)
    expect([m, await said(p.ask(m, x))]).toEqual([m, "This works on the Mac only"]);
  expect(await said(p.ask("folderPut", { name: "Empty" }))).toBe("Select a session first");
  expect(await said(p.ask("folderPut", { uids: ["claude-1:nothing"], name: "x" }))).toBe("This session no longer exists");
  for (const [m, x] of [
    ["folderPut", { uids: [a], name: "x" }],
    ["archive", { uids: [a], v: true }],
    ["merge", { draft: "x", account: "claude-1", cwd: th }],
  ] as const)
    expect([m, await said(eye.ask(m, x))]).toEqual([m, "This phone may only look"]);
});

test("merging: the phone hears how much goes along, not the text; and it cannot send another one", async () => {
  const l = await p.ask("mergeLook", { uids: [a, main], account: "claude-1", place: "cluster" });
  expect(l).toMatchObject({ text: "", title: "First grid + 1 more", pieces: [{ how: "all" }, { how: "all" }] });
  const go = (x: any = {}) => p.ask("merge", { draft: l.draft, account: "claude-1", cwd: th, archive: false, ...x });
  expect(await said(go({ access: "full" }))).toBe("Choose this permission level on the Mac");
  expect(await said(go({ cwd: "/private/tmp" }))).toBe("Open a new folder on the Mac first");
  const n = await go({ text: "something else", title: "Both", instruction: "Sum up" }),
    first = (await items(n))[0].text;
  expect(first).toStartWith("[Baton: 2 sessions merged]");
  expect(first).toContain("The blow-up is numerical");
  expect(first).toEndWith("## Your task\nSum up");
  await until(() => S.get(n)?.title === "Both");
  expect(S.get(a).archived).toBe(false);
  // What it did is listed on the Mac.
  expect((await call("phones")).activity.slice(0, 1)).toMatchObject([{ action: "merge" }]);
}, 15000);

const LIB = `
  const row = (t) => $$(".row-s .hit-a").find((x) => x.textContent.includes(t));
  const bar = (t) => $$(".selb > div button").find((x) => x.textContent === t);
  const count = () => txt(".selb header b");
`;
it("the page: selecting takes the place of the tabs, folders open and close, and merging starts from here", async () => {
  const size = "390x844",
    r = await ui(
      `${LIB}
      await U(() => $(".tabs"));
      B("Sessions", $(".tabs")).click();
      await U(() => row("First grid"));
      R.sections = $$(".sec-h [aria-expanded] > span[dir]").map((x) => x.textContent).slice(0, 2);
      $('.page > .bar [title="Filter and group"]').click();
      R.menu = (await U(() => $(".pop"))).textContent.includes("New folder");
      $(".shade").click();
      B("Select", $(".page > .bar")).click();
      await U(() => $(".selb") && !$(".tabs"));
      R.acts = $$(".selb > div small").map((x) => x.textContent);
      row("First grid").click();
      row("Second grid").click();
      await U(() => count() === "2 selected");
      await W(150);`,
      { url: px.url + "/", size, name: "phone-select" },
    );
  expect(r).toEqual({ sections: ["Active", "Grids"], menu: false, acts: ["Folder", "Archive", "Merge"] });
  const r2 = await ui(
    `${LIB}
      await U(() => $(".tabs"));
      B("Sessions", $(".tabs")).click();
      await U(() => row("Third grid"));
      B("Select", $(".page > .bar")).click();
      await U(() => $(".selb"));
      row("Third grid").click();
      row("Second grid").click();
      await U(() => count() === "2 selected");
      bar("Merge").click();
      await U(() => $(".mrg") && $(".ag.on") && $(".mrg li > span:last-of-type").textContent.includes("complete"));
      R.text = !!$(".brief") || !!B("Read or change");
      // The sheet ends where the screen ends, and its list is not squeezed.
      R.fits = $(".sheet").getBoundingClientRect().bottom <= innerHeight + 1 && $(".mrg").scrollHeight <= $(".mrg").clientHeight;
      $(".sheet-b").scrollTop = 0;
      await W(150);`,
    { url: px.url + "/", size, name: "phone-merge" },
  );
  expect(r2).toEqual({ text: false, fits: true });
  const r3 = await ui(
    `${LIB}
      await U(() => $(".tabs"));
      B("Sessions", $(".tabs")).click();
      await U(() => row("Third grid"));
      B("Select", $(".page > .bar")).click();
      await U(() => $(".selb"));
      row("Third grid").click();
      row("Second grid").click();
      await U(() => count() === "2 selected");
      bar("Merge").click();
      await U(() => $(".ag.on") && !B("Merge", $(".sheet > footer")).disabled);
      B("Merge", $(".sheet > footer")).click();
      await U(() => !$(".sheet") && $(".relayed"));
      R.head = txt(".relayed header b");
      R.title = txt(".ttl h1");`,
    { url: px.url + "/", size },
  );
  expect(r3.head).toBe("2 sessions merged");
  expect(r3.title).toMatch(/grid \+ 1 more$/);
  await until(() => S.get(c)?.archived && S.get(b)?.archived);
  // A phone that only looks is offered nothing of this (not even via long press).
  const r4 = await ui(
    `${LIB}
      const hold = async (e) => {
        const b = e.getBoundingClientRect(), x = b.left + 20, y = b.top + 20;
        e.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, isPrimary: true, clientX: x, clientY: y, pointerType: "touch" }));
        await W(520);
        e.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, isPrimary: true, clientX: x, clientY: y, pointerType: "touch" }));
      };
      await U(() => $(".tabs"));
      B("Sessions", $(".tabs")).click();
      await U(() => row("First grid"));
      R.select = !!B("Select", $(".page > .bar"));
      await hold(row("First grid"));
      R.held = !!$(".selb");
      $('.page > .bar [title="Filter and group"]').click();
      R.menu = (await U(() => $(".pop"))).textContent;`,
    { url: only.url + "/", size },
  );
  expect(r4.select).toBe(false);
  expect(r4.held).toBe(false);
  expect(r4.menu).not.toMatch(/Select|folder/);
}, 60000);

it("long-press on phone enters selection mode on Sessions and Now, ignores scrolls, and keeps selection across All sessions", async () => {
  // Unarchive b and c so all three are active on Now and Sessions.
  await p.ask("archive", { uids: [b, c], v: false });
  await until(() => !S.get(b)?.archived && !S.get(c)?.archived);
  const size = "390x844",
    HOLD = `
      const hold = async (e, move = 0) => {
        const b = e.getBoundingClientRect(), x = b.left + 20, y = b.top + 20;
        e.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, isPrimary: true, clientX: x, clientY: y, pointerType: "touch" }));
        if (move) {
          await W(120);
          e.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, isPrimary: true, clientX: x, clientY: y + move, pointerType: "touch" }));
        }
        await W(520);
        e.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, isPrimary: true, clientX: x, clientY: y + move, pointerType: "touch" }));
        if (!move) e.click(); // real touch fires a synthetic click right after pointerup; long-press must swallow it
      };
    `,
    r = await ui(
      `${LIB}${HOLD}
      // 1. On Now tab: long-press selects in-place, tap adds a second, All sessions switches to Sessions keeping both selected.
      const line = (t) => $$(".ln-m").find((x) => x.textContent.includes(t));
      await U(() => $(".tabs") && line("First grid") && line("Second grid"));
      // Moving >10px (scrolling) must NOT trigger selection.
      await hold(line("First grid"), 24);
      R.scrollIgnored = !$(".selb");
      // Holding steady enters selection mode with First grid selected (trailing click swallowed).
      await hold(line("First grid"));
      await U(() => $(".selb") && !$(".tabs"));
      R.nowFirst = [count(), line("First grid").getAttribute("aria-checked")];
      line("Second grid").click();
      await U(() => count() === "2 selected");
      R.nowTwo = [count(), bar("Merge").disabled];
      B("All sessions", $(".selb header")).click();
      await U(() => row("Third grid") && count() === "2 selected");
      R.carried = count();
      $('.selb header [title="Done"]').click();
      await U(() => !$(".selb") && $(".tabs"));

      // 2. On Sessions tab: long-press selects row, tap adds another, Merge opens.
      await hold(row("Third grid"));
      await U(() => $(".selb") && count() === "1 selected");
      R.sesFirst = [count(), row("Third grid").getAttribute("aria-checked")];
      row("Second grid").click();
      await U(() => count() === "2 selected");
      bar("Merge").click();
      await U(() => $(".mrg"));
      R.mergeTitle = txt(".sheet h2");`,
      { url: px.url + "/", size, name: "phone-longpress" },
    );
  expect(r).toEqual({
    scrollIgnored: true,
    nowFirst: ["1 selected", "true"],
    nowTwo: ["2 selected", false],
    carried: "2 selected",
    sesFirst: ["1 selected", "true"],
    mergeTitle: "Merge 2 sessions",
  });
}, 40000);
