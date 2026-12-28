// Going back to an earlier message: rewinds the session in place, with the files as they were then (default on when available).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { codexLog, codexOn } from "./fake-codex.ts";
import { S, call, data, down, has, home, idle, items, last, restart, say, start, th, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";
beforeAll(async () => {
  codexOn(home, data);
  writeFileSync(join(home, "codex-history"), "");
  await up();
  await call("prefs", { reserve: {} });
}, 15000);
afterAll(down);
const said = async (u: string) => (await items(u)).filter((i) => i.k === "user" || i.k === "text").map((i) => i.text),
  asked = async (u: string, text: string) => (await items(u)).find((i) => i.k === "user" && i.text === text).id;

test("Claude: rewinds in place under the same session ID, survives hibernation/effort change/restart, and replaces+trashes on message #1", async () => {
  const u = await start("claude-1", "first");
  await has(u, "You said first");
  await say(u, "second");
  await say(u, "third");
  const r = await call("backTo", { uid: u, item: await asked(u, "second") });
  expect(r.uid).toBe(u);
  expect(r.text).toBe("second");
  expect(await said(u)).toEqual(["first", "You said first"]);

  // Survives effort change + restart BEFORE sending the rewritten message (no "session id not found").
  await call("configure", { uid: u, set: { effort: "high" } });
  await restart();
  expect(await said(u)).toEqual(["first", "You said first"]);

  await say(u, "second, better");
  const a = last(".claude").args;
  expect(a).toContain("--resume");
  expect(a).not.toContain("--fork-session");
  expect(a[a.indexOf("--resume-session-at") + 1]).toMatch(/^[0-9a-f-]{36}$/);
  expect(await said(u)).toEqual(["first", "You said first", "second, better", "You said second, better"]);

  // After another restart, only the active rewound branch is shown (abandoned "second"/"third" stay hidden).
  await restart();
  expect(await said(u)).toEqual(["first", "You said first", "second, better", "You said second, better"]);

  // Before the first message on Claude: fresh replacement session with the same settings, old one moved to Baton's trash.
  const n = await call("backTo", { uid: u, item: await asked(u, "first") });
  expect(n.uid).not.toBe(u);
  expect(n.replaced).toBe(true);
  expect(n.trashed).toBeTruthy();
  await until(() => !S.has(u));
  expect((await call("bin")).some((e: any) => e.id === n.trashed)).toBe(true);
  expect(await said(n.uid)).toEqual([]);
  expect(last(".claude").args).not.toContain("--resume");
  // Even after hibernating before the first message is sent, sending works without "session id not found".
  await call("release", { uid: n.uid });
  await say(n.uid, "brand new first");
  expect(await said(n.uid)).toEqual(["brand new first", "You said brand new first"]);

  // Ordinary branch without an immediate prompt also survives hibernation before its first message.
  const b = await call("branch", { uid: n.uid });
  await call("release", { uid: b });
  await say(b, "branched after sleep");
  expect(await said(b)).toEqual(["brand new first", "You said brand new first", "branched after sleep", "You said branched after sleep"]);
}, 40000);

test("Codex: rewinds in place via thread/revert (including message #1); unsupported agents say so", async () => {
  const u = await start("openai-plus", "one");
  await has(u, "You said one");
  await say(u, "two");
  await say(u, "three");
  const r = await call("backTo", { uid: u, item: await asked(u, "three") });
  expect(r.uid).toBe(u);
  expect(r.text).toBe("three");
  expect(codexLog(home)).toMatch(new RegExp(`revert ${u.split(":")[1]} before turn_\\d+`));
  expect((await said(u)).filter((x: string) => !x.startsWith("You said"))).toEqual(["one", "two"]);
  await say(u, "three, better");
  expect((await said(u)).filter((x: string) => !x.startsWith("You said"))).toEqual(["one", "two", "three, better"]);

  // Codex also supports reverting before the very first message in place.
  const r1 = await call("backTo", { uid: u, item: await asked(u, "one") });
  expect(r1.uid).toBe(u);
  expect(r1.text).toBe("one");
  expect(await said(u)).toEqual([]);
  await say(u, "one, anew");
  expect((await said(u)).filter((x: string) => !x.startsWith("You said"))).toEqual(["one, anew"]);

  const g = await start("gemini-antigravity", "hello");
  await idle(g);
  await expect(call("backTo", { uid: g, item: "x" })).rejects.toThrow("cannot go back in a conversation");
}, 25000);

test("the files: asked first, changed on confirm, and neither file rewind nor backTo runs while the agent works", async () => {
  const u = await start("claude-2", "edit something"),
    f = join(th, "edited.txt");
  await has(u, "You said edit something");
  rmSync(f, { force: true });
  const item = await asked(u, "edit something"),
    r = await call("rewindFiles", { uid: u, item, dry: true });
  expect(r).toEqual({ can: true, files: [f], add: 3, del: 1 });
  expect(existsSync(f)).toBe(false);
  await call("rewindFiles", { uid: u, item, dry: false });
  expect(readFileSync(f, "utf8")).toBe(`as at ${item}`);
  await call("send", { uid: u, text: "long" });
  await until(() => S.get(u)?.status === "working");
  await expect(call("rewindFiles", { uid: u, item, dry: true })).rejects.toThrow("Wait for the current turn");
  await expect(call("backTo", { uid: u, item })).rejects.toThrow("Wait for the current turn");
  await call("interrupt", { uid: u });
}, 20000);

it("in the window: rewinds in place with file toggle defaulting ON and puts the message back into the field", async () => {
  const u = await start("claude-1", "alpha"),
    f = join(th, "edited.txt");
  await has(u, "You said alpha");
  await say(u, "beta");
  await say(u, "gamma");
  rmSync(f, { force: true });
  const betaId = await asked(u, "beta");
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    const m = await U(() => $$(".user").find((x) => $(".ut", x)?.textContent === "beta"));
    $('button[title^="Go back to here"]', m).click();
    const sheet = await U(() => $(".sheet"));
    const tog = await U(() => $(".toggle", sheet));
    R.files = $(".toggle small", sheet).textContent;
    R.checked = $("input", tog).checked;
    B("Go back here", sheet).click();
    await U(() => !$(".sheet"));
    await U(() => $(".comp textarea").value === "beta");
    await U(() => $$(".user .ut").length === 1);
    R.before = $$(".user .ut").map((x) => x.textContent);
    R.links = txt(".links");
  `,
    "back",
  );
  expect(r).toMatchObject({ before: ["alpha"], checked: true });
  expect(r.files).toContain("1 file: edited.txt (+3 −1)");
  expect(r.links).not.toContain("Branched from");
  expect(readFileSync(f, "utf8")).toBe(`as at ${betaId}`);

  // Toggling file revert OFF leaves files untouched while still rewinding in place.
  await say(u, "beta2");
  await say(u, "gamma2");
  rmSync(f, { force: true });
  const r2 = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    const m = await U(() => $$(".user").find((x) => $(".ut", x)?.textContent === "gamma2"));
    $('button[title^="Go back to here"]', m).click();
    const sheet = await U(() => $(".sheet"));
    const tog = await U(() => $(".toggle input", sheet));
    tog.click();
    await U(() => !tog.checked);
    B("Go back here", sheet).click();
    await U(() => !$(".sheet"));
    await U(() => $(".comp textarea").value === "gamma2");
    await U(() => $$(".user .ut").length === 2);
    R.before = $$(".user .ut").map((x) => x.textContent);
  `,
    "back-nofiles",
  );
  expect(r2).toEqual({ before: ["alpha", "beta2"] });
  expect(existsSync(f)).toBe(false);
}, 40000);
