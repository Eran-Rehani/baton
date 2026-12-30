// Separate copies in the real interface: the bar in a session, the two sheets, the comparison, the Relay page, and what a phone gets of it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { commit, copyOf, get, git, project, put, refusal } from "./copies-kit.ts";
import { S, call, down, home, idle, until, up } from "./harness.ts";
import { NAME, OWNER, PORT, network, pair, phone } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";
import { it, ui } from "./webkit.ts";

let px: Proxied;
beforeAll(async () => {
  network();
  await up();
  await call("phonesOn", { on: true });
  px = proxy(PORT, NAME, OWNER);
}, 15000);
afterAll(async () => {
  px?.stop();
  await down();
});
const open = (u: string) => `baton.command("open", ${JSON.stringify(u)}); await U(() => $(".turn"));`,
  foot = `const F = (t) => U(() => B(t, $(".sheet > footer")) && !B(t, $(".sheet > footer")).disabled && B(t, $(".sheet > footer")));`;

it.concurrent(
  "bring in, clean up, and go on in the project",
  async () => {
    const p = project("reader"),
      c = await copyOf(p, "Make the reader faster");
    put(c.path, "a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\nten\n");
    commit(c.path, "agent: faster");
    put(c.path, "notes.txt", "n\n");
    put(c.path, "cache.dat", "x".repeat(50_000));
    const r = await ui(`${open(c.u)} ${foot}
    R.head = txt(".sub button");
    R.bar = (await U(() => $(".cpy"))).textContent;
    B("Changes").click();
    R.files = await U(() => $$(".chg .diff-h .path").map((x) => x.textContent).join()  || null);
    B("Bring in", $(".cpy")).click();
    await F("Bring in");
    R.what = txt(".sheet-b > p");
    R.notes = $$(".cnotes li").map((x) => x.textContent);
    await U(() => $$(".cdiffs .diff").length === 2);
    $(".cdiffs .diff-h").click();
    R.diff = (await U(() => $(".cdiffs .l.a"))).textContent;
    (await F("Bring in")).click();
    const done = await F("Clean up");
    R.title = txt(".sheet h2");
    R.goes = txt(".sheet-b > p");
    R.note = !!(await U(() => $$(".nt").find((x) => x.textContent.includes("Brought into main"))));
    done.click();
    R.gone = (await U(() => $(".ext"))).textContent;
    R.field = !!$(".comp");
    // Until it has looked once more it says that everything is in main.
    R.changes = (await U(() => $$(".insp .empty").find((x) => x.textContent.includes("removed")))).textContent;
    R.read = $$(".say").length > 0;
    B("Go on in the project").click();
    R.brief = (await U(() => $(".brief"))).value;
    R.whole = !!B("Whole conversation");`);
    expect(r).toMatchObject({
      head: "reader, separate copy",
      bar: "2 files changed in a separate copyBring in",
      files: "a.txt,notes.txt",
      what: "2 files +2 into main of reader.",
      diff: "10ten",
      title: "In main",
      note: true,
      field: false,
      read: true,
      whole: false,
    });
    expect(r.notes).toEqual([
      "One file is not committed yet. That is done first, as “Make the reader faster”.",
      "What Git ignores stays in the copy: cache.dat (53 KB)",
    ]);
    expect(r.goes).toContain("also deletes what Git ignores in it: cache.dat");
    expect(r.gone).toMatch(/^Its separate copy was brought into main and removed on .*Go on in the project$/);
    expect(r.changes).toContain("was brought into main");
    expect(r.brief).toContain("a separate copy of this project");
    expect([get(p, "notes.txt"), git(p, "log", "-1", "--format=%s"), existsSync(c.path)]).toEqual(["n\n", "Make the reader faster", false]);
  },
  40000,
);

it.concurrent(
  "a conflict goes to the agent; what is in the way is named; throwing away says what is lost",
  async () => {
    const p = project("grid"),
      c = await copyOf(p, "Rename the function");
    put(c.path, "a.txt", "agent\n");
    put(p, "a.txt", "owner\n");
    commit(p, "owner");
    const one = await ui(`${open(c.u)} ${foot}
    (await U(() => $(".cpy") && B("Bring in", $(".cpy")))).click();
    const ask = await F("Let Claude 1 settle it");
    R.text = txt(".sheet-b > p");
    R.names = $$(".names li").map((x) => x.textContent);
    ask.click();
    await U(() => !$(".sheet"));
    R.sent = (await U(() => $$(".bub").find((x) => x.textContent.includes("git merge main")))).textContent.includes("a.txt");`);
    expect(one).toEqual({ text: "main and this copy have changed the same places:", names: ["a.txt"], sent: true });
    await idle(c.u);
    commit(c.path, "agent: rename");
    git(c.path, "merge", "-q", "-X", "ours", "--no-edit", "main");
    put(p, "a.txt", "unfinished\n");
    put(c.path, "extra.txt", "e\n");
    const two = await ui(`${open(c.u)} ${foot}
    (await U(() => $(".cpy") && B("Bring in", $(".cpy")))).click();
    await F("Look again");
    R.way = $$(".names li").map((x) => x.textContent);
    K($(".sheet"), "Escape");
    await U(() => !$(".sheet"));
    $('.cpy [title^="Throw"]').click();
    const away = await F("Throw away");
    R.red = away.classList.contains("danger");
    R.lost = $$(".cpart").map((x) => x.textContent);
    away.click();
    R.gone = (await U(() => $(".ext"))).textContent;`);
    expect(two.way).toEqual(["a.txt"]);
    expect(two.red).toBe(true);
    expect(two.lost[0]).toBe("1 file not committedextra.txt");
    expect(two.lost[1]).toMatch(/^2 commits on no other branch[0-9a-f]+ Merge.*[0-9a-f]+ agent: rename$/);
    expect(two.gone).toStartWith("Its separate copy was thrown away on");
    expect(get(p, "a.txt")).toBe("unfinished\n");
  },
  40000,
);

it.concurrent(
  "each answer of a comparison has the two actions, and the Relay page lists what is left",
  async () => {
    const p = project("spectra"),
      e = await call("ensemble", {
        prompt: "Plot the spectra",
        cwd: p,
        isolate: true,
        members: [{ account: "claude-1" }, { account: "claude-2" }],
        confirm: [`trust:${p}`],
      });
    const m = (await call("boot")).ensembles.find((x: any) => x.id === e.id).members;
    for (const u of m) await idle(u);
    put(S.get(m[0]).cwd, "plot.txt", "first\n");
    put(S.get(m[1]).cwd, "plot.txt", "second\n");
    const q = project("vanished"),
      d = await copyOf(q, "Left over");
    rmSync(q, { recursive: true });
    const r = await ui(`${foot}
    baton.command("relay");
    const row = (t) => $$(".ln").find((x) => $(".cacts", x) && x.textContent.includes(t));
    await U(() => row("Left over"));
    R.left = row("Left over").querySelector(".ln-t").textContent;
    R.only = [...row("Left over").querySelectorAll(".cacts button")].map((b) => b.title);
    R.rows = $$(".ln").filter((x) => x.textContent.includes("spectra: 1 file not committed")).length;
    B("Plot the spectra").click();
    await U(() => $$(".mem").length === 2);
    R.acts = $$(".mem footer").map((f) => [!!B("Bring in", f), !!$('[title^="Throw"]', f)].join());
    B("Bring in", $$(".mem footer")[1]).click();
    (await F("Bring in")).click();
    (await F("Clean up")).click();
    await U(() => !$(".sheet") && $$(".mem footer")[1].textContent.includes("Copy removed"));
    $('[title^="Throw"]', $$(".mem footer")[0]).click();
    (await F("Throw away")).click();
    await U(() => $$(".mem footer")[0].textContent.includes("Copy removed"));
    baton.command("relay");
    R.after = !!(await U(() => row("Left over") && !row("spectra:")));`);
    expect(r).toEqual({
      left: "Left overvanished: Git no longer knows it",
      only: ["Show folder"],
      rows: 2,
      acts: ["true,true", "true,true"],
      after: true,
    });
    expect(get(p, "plot.txt")).toBe("second\n");
    expect(existsSync(d.path)).toBe(true);
  },
  40000,
);

it.concurrent(
  "hooks take their time: how it ended is also told after the sheet was closed",
  async () => {
    const p = project("slow"),
      c = await copyOf(p, "Slow hooks");
    put(p, ".git/hooks/pre-commit", '#!/bin/sh\nsleep 2\n[ -e "$HOME/hook-ok" ] || { echo "the tests fail"; exit 1; }\n', 0o755);
    put(c.path, "a.txt", "agent\n");
    const js = `${open(c.u)} ${foot}
    (await U(() => $(".cpy") && B("Bring in", $(".cpy")))).click();
    (await F("Bring in")).click();
    await W(100);
    K($(".sheet"), "Escape");
    R.closed = !!(await U(() => !$(".sheet")));
    R.told = (await U(() => $(".toast span"))).textContent;`;
    const no = await ui(js);
    expect(no.closed).toBe(true);
    expect(no.told).toContain("the tests fail");
    put(home, "hook-ok", "");
    expect(await ui(js)).toEqual({ closed: true, told: "Brought into main" });
    expect(get(p, "a.txt")).toBe("agent\n");
  },
  40000,
);

test("a phone may look at the changes; everything else stays on the Mac", async () => {
  const p = project("onphone"),
    c = await copyOf(p, "Seen from the phone");
  put(c.path, "a.txt", "agent\n");
  commit(c.path, "agent");
  const f = await phone(await pair("act"));
  const seen = await f.ask("changes", { uid: c.u });
  expect(seen).toMatchObject({ files: [{ path: "a.txt" }], copy: { commits: 1, onto: "main" } });
  expect(await refusal(f.ask("changes", { copy: c.name }))).toContain("Missing: session");
  for (const [m, q] of [
    ["copies", {}],
    ["copyLook", { name: c.name }],
    ["copyIn", { name: c.name, state: "x" }],
    ["copyAway", { name: c.name, state: "x" }],
    ["copyAsk", { name: c.name }],
  ] as const)
    expect(await refusal(f.ask(m, q))).toBe("This works on the Mac only");
  expect(existsSync(c.path)).toBe(true);
  await until(() => S.get(c.u)?.status === "idle");
}, 20000);
it("the phone shows them without the buttons, and says when a copy is gone", async () => {
  const c = [...S.values()].find((s) => s.title === "Seen from the phone")!,
    { code } = await call("pairStart", { scope: "act" });
  expect(
    (
      await fetch(px.url + "/pair", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name: "iPhone" }),
      })
    ).status,
  ).toBe(200);
  const see = (js: string) => ui(js, { url: px.url + "/", size: "390x844" });
  const r = await see(`
    await U(() => $(".tabs"));
    baton.command("open", ${JSON.stringify(c.uid)});
    await U(() => $(".turn") && $(".comp"));
    await W(300);
    R.bar = !!$(".cpy");
    baton.command("inspector");
    $('.acts [title="More"]').click();
    (await U(() => B("Details", $(".pop")))).click();
    (await U(() => $(".sheet") && B("Changes", $(".sheet")))).click();
    R.file = (await U(() => $(".chg .diff-h"))).textContent;
    R.acts = !!B("Bring in");
    baton.command("relay");
    await W(300);
    R.list = document.body.textContent.includes("Separate copies");`);
  expect(r).toEqual({ bar: false, file: "a.txtchanged+1−9", acts: false, list: false });
  const l = await call("copyLook", { name: c.copy.name });
  await call("copyAway", { name: c.copy.name, state: l.state });
  await until(() => S.get(c.uid).copy.gone);
  const g = await see(`
    await U(() => $(".tabs"));
    baton.command("open", ${JSON.stringify(c.uid)});
    R.gone = (await U(() => $(".ext"))).textContent;
    R.field = !!$(".comp");`);
  expect(g.gone).toStartWith("Its separate copy was thrown away");
  expect(g.field).toBe(false);
  expect(existsSync(join(home, "workspace/projects/onphone/a.txt"))).toBe(true);
}, 40000);
