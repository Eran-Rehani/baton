// Going back to an earlier message: a copy that ends before it, with the files as they were then if the owner wants that.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { codexLog, codexOn } from "./fake-codex.ts";
import { S, call, data, down, has, home, idle, items, last, say, start, th, until, up } from "./harness.ts";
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

test("Claude: the copy ends before the message, shows what was before, and goes on from there; the original stays", async () => {
  const u = await start("claude-1", "first");
  await has(u, "You said first");
  await say(u, "second");
  await say(u, "third");
  const whole = await said(u),
    r = await call("backTo", { uid: u, item: await asked(u, "second") });
  expect(r.text).toBe("second");
  expect(S.get(r.uid)?.title ?? (await until(() => S.get(r.uid)?.title))).toMatch(/^first \(from \d\d:\d\d\)$/);
  // Before the first new message the stored history does not exist yet; the owner sees it all the same.
  expect(await said(r.uid)).toEqual(["first", "You said first"]);
  const a = last(".claude").args;
  expect(a).toContain("--fork-session");
  expect(a[a.indexOf("--resume-session-at") + 1]).toMatch(/^[0-9a-f-]{36}$/);
  await say(r.uid, "second, better");
  expect(await said(r.uid)).toEqual(["first", "You said first", "second, better", "You said second, better"]);
  expect(await said(u)).toEqual(whole);
  // Before the first message there is nothing to copy: a new session with the same settings.
  const n = await call("backTo", { uid: u, item: await asked(u, "first") });
  expect(await said(n.uid)).toEqual([]);
  expect(last(".claude").args).not.toContain("--resume");
}, 25000);

test("Codex: by its turns; an agent that cannot do it says so", async () => {
  const u = await start("openai-plus", "one");
  await has(u, "You said one");
  await say(u, "two");
  await say(u, "three");
  const r = await call("backTo", { uid: u, item: await asked(u, "three") });
  expect(codexLog(home)).toMatch(new RegExp(`fork ${u.split(":")[1]} through turn_\\d+`));
  await say(r.uid, "three, better");
  expect((await said(r.uid)).filter((x: string) => !x.startsWith("You said"))).toEqual(["one", "two", "three, better"]);
  const g = await start("gemini-antigravity", "hello");
  await idle(g);
  await expect(call("backTo", { uid: g, item: "x" })).rejects.toThrow("cannot go back in a conversation");
}, 25000);

test("the files: asked first, changed only on the owner's word, and not while the agent works", async () => {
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
  await call("interrupt", { uid: u });
}, 20000);

it("in the window: from the message to a copy with the same words in the field", async () => {
  const u = await start("claude-1", "alpha");
  await has(u, "You said alpha");
  await say(u, "beta");
  await say(u, "gamma");
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    const m = await U(() => $$(".user").find((x) => txt === txt && $(".ut", x)?.textContent === "beta"));
    $('button[title^="Go back to here"]', m).click();
    const sheet = await U(() => $(".sheet"));
    await U(() => $(".toggle", sheet));
    R.files = $(".toggle small", sheet).textContent;
    B("Continue from here", sheet).click();
    await U(() => !$(".sheet") && txt(".ttl h1").includes("(from "));
    await U(() => $(".comp textarea").value === "beta");
    R.before = $$(".user .ut").map((x) => x.textContent);
    R.links = txt(".links");
  `,
    "back",
  );
  expect(r).toMatchObject({ before: ["alpha"] });
  expect(r.files).toContain("1 file: edited.txt (+3 −1)");
  expect(r.links).toContain("Branched from");
}, 30000);
