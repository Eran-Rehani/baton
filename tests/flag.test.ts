// A safety check of the model stops a message or a step. In the owner's own sessions the owner is asked to write anew, and the model stays; an
// agent that works for another one goes on with the older model, and says so. The scripted agent refuses as long as "flagme" is part of what is
// sent to it, so whatever goes on here shows that Baton has really taken it out.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { S, TOKEN, call, down, events, has, home, idle, items, last, portOf, restart, say, start, th, until, up } from "./harness.ts";
import { network, pair, phone } from "./phone-client.ts";
import { it, ui } from "./webkit.ts";

const STORY = join(th, ".story.json");
beforeAll(async () => {
  const read = (f: string, out: string) => `do ${JSON.stringify({ name: "Read", input: { file_path: join(th, f) }, out, ms: 5 })}`;
  writeFileSync(
    STORY,
    JSON.stringify({
      "read them": ["I look", read("plain.txt", "plain words"), read("stone.txt", "flagme words"), "All read"],
      "read one": [read("plain.txt", "plain words"), "One read"],
    }),
  );
  network({ BATON_AWAY: "0" });
  await up();
  await call("prefs", { reserve: {} });
}, 15000);
afterAll(down);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
  attach = (type: string, name: string, body: any): Promise<any> =>
    fetch(`http://127.0.0.1:${portOf()}/upload`, {
      method: "POST",
      headers: { "x-baton-token": TOKEN, "content-type": type, "x-name": encodeURIComponent(name) },
      body,
    }).then((r) => r.json());
const said = async (u: string) => (await items(u)).filter((i) => i.k === "user" || i.k === "text").map((i) => i.text),
  notes = async (u: string) => (await items(u)).filter((i) => i.k === "note").map((i) => i.text),
  card = (u: string, not?: string): Promise<any> => until(() => S.get(u)?.pending.find((p: any) => p.type === "flag" && p.id !== not)),
  answer = (u: string, p: any, choice: string) => call("answer", { uid: u, id: p.id, answer: { choice } }),
  args = () => last(".claude").args as string[],
  model = (u: string) => S.get(u)?.model;

test("a message: the card asks to write it differently, and the conversation goes on with the same model without it", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  expect(JSON.parse(args()[args().indexOf("--settings") + 1])).toEqual({ switchModelsOnFlag: false });
  await call("send", { uid: u, text: "flagme please" });
  const p = await card(u);
  expect(S.get(u).status).toBe("waiting");
  expect(p.title).toBe("Opus 5.6 did not take your message");
  expect(p.reason).toContain("automatic safety check for biology stopped it. That also happens with harmless texts.");
  expect(p.reason).not.toContain("stopped here before");
  expect(p.choices.map((c: any) => c.label)).toEqual(["Rewrite the message", "Go on with Opus 5"]);

  expect(await answer(u, p, "rewrite")).toEqual({ text: "flagme please" });
  await idle(u);
  expect(await said(u)).toEqual(["hello", "You said hello"]);
  expect(await notes(u)).toEqual([]);
  // Written anew, and stopped once more at the same place.
  await call("send", { uid: u, text: "flagme, please" });
  const p2 = await card(u, p.id);
  expect(p2.reason).toContain("It was stopped here before");
  expect(await answer(u, p2, "rewrite")).toEqual({ text: "flagme, please" });
  await idle(u);
  await say(u, "in other words");
  expect(await said(u)).toEqual(["hello", "You said hello", "in other words", "You said in other words"]);
  expect(model(u)).toBe("claude-opus-5-6");
  expect(args()).toContain("--resume-session-at");
  // Also after Baton has been started again.
  await restart();
  expect(await said(u)).toEqual(["hello", "You said hello", "in other words", "You said in other words"]);
}, 30000);

test("a step: only that is taken out, what was done before stays, and a message to go on with stands ready", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  await call("send", { uid: u, text: "read them" });
  const p = await card(u);
  expect(p.title).toStartWith("Opus 5.6 was stopped after this step: “");
  expect(p.title).toContain("stone.txt");
  expect(p.choices[0].label).toBe("Say how to go on");
  const back = await answer(u, p, "rewrite");
  expect(back.text).toStartWith("Go on, but without the last step (“");
  expect(back.text).toContain("stone.txt");
  await idle(u);
  const l = await items(u);
  expect(l.filter((i) => i.k === "tool").map((i) => i.out)).toEqual(["plain words"]);
  expect(await said(u)).toEqual(["hello", "You said hello", "read them", "I look"]);
  await say(u, "leave it out");
  expect((await said(u)).slice(-2)).toEqual(["leave it out", "You said leave it out"]);
  expect(model(u)).toBe("claude-opus-5-6");
}, 30000);

test("the other model only by the owner's choice; it is kept, also when the session has slept", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  await call("send", { uid: u, text: "flagme once" });
  await answer(u, await card(u), "switch");
  await has(u, "You said flagme once");
  expect(model(u)).toBe("claude-opus-5");
  expect(await notes(u)).toEqual(["Stopped by Opus 5.6's automatic safety check for biology. Opus 5 goes on from here"]);
  await call("release", { uid: u });
  await say(u, "more");
  expect(args()[args().indexOf("--model") + 1]).toBe("claude-opus-5");
  expect(S.get(u).pending).toEqual([]);
}, 30000);

test("the very first message: Claude Code itself leaves it out, and the session is the same", async () => {
  const u = await start("claude-1", "flagme from the start");
  const back = await answer(u, await card(u), "rewrite");
  expect(back.text).toBe("flagme from the start");
  await idle(u);
  await say(u, "from the start, better");
  expect(model(u)).toBe("claude-opus-5-6");
  expect(args()).not.toContain("--resume");
  // Stopped once more: the card says that it is not the first time.
  await call("send", { uid: u, text: "flagme again" });
  const a = await card(u);
  expect(a.reason).not.toContain("stopped here before");
  await answer(u, a, "rewrite");
  await call("send", { uid: u, text: "flagme and again" });
  expect((await card(u, a.id)).reason).toContain("It was stopped here before");
  await call("interrupt", { uid: u });
  await idle(u);
  expect(S.get(u).pending).toEqual([]);
}, 30000);

test("a new message is an answer too; what Baton sends by itself waits behind the card", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  await call("send", { uid: u, text: "read them" });
  const p = await card(u);
  await call("send", { uid: u, text: "for later", mode: "queue" });
  expect((await until(() => S.get(u).queue.length && S.get(u).queue)).map((q: any) => q.text)).toEqual(["for later"]);
  expect(S.get(u).pending[0].id).toBe(p.id);
  // The step goes, also when nobody has looked at the card; then what waited is sent.
  await call("send", { uid: u, text: "written straight away" });
  await has(u, "You said for later");
  const l = await said(u);
  expect(l).toContain("You said written straight away");
  expect((await items(u)).filter((i) => i.k === "tool")).toHaveLength(1);
  expect(model(u)).toBe("claude-opus-5-6");
  // Of a message the words stay in sight, because they are nowhere else.
  await call("send", { uid: u, text: "flagme but keep me" });
  await card(u);
  await say(u, "something else");
  expect(await said(u)).toContain("flagme but keep me");
  expect(await notes(u)).toContain("The message that was stopped is not part of the conversation any more");
  expect(S.get(u).pending).toEqual([]);
}, 30000);

test("a turn that began by itself, and a background command that would end with it", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  writeFileSync(join(home, "wake-flag"), "");
  await call("send", { uid: u, text: "leaves 150" });
  const p = await card(u);
  rmSync(join(home, "wake-flag"));
  expect(p.title).toBe("Opus 5.6 was stopped when it went on by itself");
  expect(await answer(u, p, "rewrite")).toEqual({ text: "" });
  await idle(u);
  await say(u, "never mind the run");
  expect(model(u)).toBe("claude-opus-5-6");

  await say(u, "job sleep 30", "It runs");
  await until(() => S.get(u).jobs?.length || S.get(u).shells);
  const starts = () => readFileSync(join(home, ".claude/starts.log"), "utf8").split("\n").length,
    n = starts();
  await call("send", { uid: u, text: "flagme meanwhile" });
  await answer(u, await card(u), "rewrite");
  await say(u, "meanwhile");
  expect(starts()).toBe(n); // the same process, so the command goes on
  await call("send", { uid: u, text: "read them" });
  expect((await card(u)).reason).toContain("What runs in the background ends with it.");
  await call("interrupt", { uid: u });
  await call("release", { uid: u });
}, 30000);

test("Baton ends while the card is open: the next message asks again, and then both are taken out", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  await call("send", { uid: u, text: "flagme before the end" });
  await card(u);
  await restart();
  expect(S.get(u).pending).toEqual([]);
  expect(await said(u)).toContain("flagme before the end");
  await call("send", { uid: u, text: "are you there" });
  expect((await answer(u, await card(u), "rewrite")).text).toBe("flagme before the end\n\nare you there");
  await say(u, "both in one");
  expect(await said(u)).toEqual(["hello", "You said hello", "both in one", "You said both in one"]);
}, 30000);

test("pictures and files come back with the words, and can be sent once more", async () => {
  const u = await start("claude-1", "hello"),
    raw = [await attach("image/png", "stone 1.png", PNG), await attach("text/csv", "graves.csv", "a,b\n")],
    list = raw.map(({ mime, name, path }) => ({ mime, name, path }));
  await has(u, "You said hello");
  await call("send", { uid: u, text: "flagme on this stone", images: list });
  const back = await answer(u, await card(u), "rewrite");
  expect(back).toEqual({ text: "flagme on this stone", images: list }); // as it was given, without what Baton had added for the agent
  await call("send", { uid: u, text: "what does this stone say", images: back.images });
  await until(() => S.get(u).status === "idle");
  await call("send", { uid: u, text: "flagme and a stone", images: list.slice(0, 1) });
  await card(u);
  // After a new start of Baton the picture is taken from the conversation itself.
  await restart();
  await call("send", { uid: u, text: "still there" });
  const later = await answer(u, await card(u), "rewrite");
  expect(later.text).toBe("flagme and a stone\n\nstill there");
  expect(readFileSync(later.images[0].path)).toEqual(PNG);
  await say(u, "enough");
}, 30000);

test("from a phone: both answers are there, and the words come back without a path of the Mac", async () => {
  const u = await start("claude-1", "hello"),
    { mime, name, path } = await attach("image/png", "stone 1.png", PNG);
  await has(u, "You said hello");
  await call("send", { uid: u, text: "flagme from afar", images: [{ mime, name, path }] });
  const id = (await card(u)).id;
  await call("phonesOn", { on: true });
  const p = await phone(await pair("act")),
    seen = (await p.ask("boot")).sessions.find((s: any) => s.uid === u).pending[0];
  expect(seen.choices.map((c: any) => c.id)).toEqual(["rewrite", "switch"]);
  await expect(p.ask("answer", { uid: u, id, answer: { choice: "something" } })).rejects.toThrow("Choose this on the Mac");
  expect(await p.ask("answer", { uid: u, id, answer: { choice: "rewrite" } })).toEqual({ text: "flagme from afar", pictures: 1 });
  p.ws.close();
  await call("phonesOn", { on: false });
  await say(u, "from near");
}, 30000);

it("in the window: the words go from the card into the field, before what was typed there since", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  await call("send", { uid: u, text: "flagme in the window" });
  await card(u);
  const r = await ui(
    `
    baton.command("open", ${JSON.stringify(u)});
    const c = await U(() => $(".pend.flag"));
    R.head = txt(".pend.flag header b");
    R.said = txt(".pend.flag .pt");
    R.buttons = $$("footer button", c).map((b) => b.firstChild.textContent.trim());
    V($(".comp textarea"), "and one thing more");
    B("Rewrite the message", c).click();
    await U(() => !$(".pend.flag"));
    await U(() => $(".comp textarea").value.startsWith("flagme"));
    R.field = $(".comp textarea").value;
    R.focus = await U(() => document.activeElement === $(".comp textarea"));
    R.users = $$(".user .ut").map((x) => x.textContent);
  `,
    "flag-after",
  );
  expect(r).toEqual({
    head: "Write it differently?",
    said: "Opus 5.6 did not take your message",
    buttons: ["Rewrite the message", "Go on with Opus 5"],
    field: "flagme in the window\n\nand one thing more",
    focus: true,
    users: ["hello"],
  });
}, 30000);

it("on the page Now: the session opens with a message to go on with", async () => {
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  await call("send", { uid: u, text: "read them" });
  await card(u);
  const r = await ui(
    `
    baton.command("now");
    const c = await U(() => $(".pend.flag"));
    R.head = txt(".pend.flag header b");
    B("Say how to go on", c).click();
    await U(() => $(".comp textarea")?.value);
    R.field = $(".comp textarea").value;
  `,
    "flag-step",
  );
  expect(r.head).toBe("How should it go on?");
  expect(r.field).toStartWith("Go on, but without the last step (“");
  await say(u, "leave it out");
}, 30000);

test("nobody can be asked, for example by an older Claude Code: then Baton asks after the turn", async () => {
  writeFileSync(join(home, "no-questions"), "");
  const u = await start("claude-1", "hello");
  await has(u, "You said hello");
  await call("send", { uid: u, text: "flagme without a question" });
  const p = await card(u);
  expect(p.choices.map((c: any) => c.id)).toEqual(["rewrite"]);
  expect(S.get(u).statusText).toBe("Opus 5.6 did not take your message");
  expect(await answer(u, p, "rewrite")).toEqual({ text: "flagme without a question" });
  await say(u, "and on");
  expect(await said(u)).toEqual(["hello", "You said hello", "and on", "You said and on"]);
  rmSync(join(home, "no-questions"));
}, 30000);

test("an agent of an agent asks nobody: it goes on with the other model, and the transcript says why", async () => {
  const lead = await start("claude-1", "hello");
  await has(lead, "You said hello");
  const kid = await call("start", { account: "claude-1", cwd: th, prompt: "flagme for the team", lead, nick: "a1" });
  await has(kid, "You said flagme for the team");
  expect(args()).not.toContain("--settings");
  expect(model(kid)).toBe("claude-opus-5");
  expect((await notes(kid))[0]).toBe("Stopped by Opus 5.6's automatic safety check for biology. Opus 5 goes on from here");
  expect(events.some((e) => e.t === "sessions" && e.list.some((s: any) => s.uid === kid && s.pending.length))).toBe(false);
}, 30000);

test("one notice says what has happened, and an answered card is told to nobody as a fault", async () => {
  const n = events.length,
    u = await start("claude-1", "hello");
  await has(u, "You said hello");
  await call("send", { uid: u, text: "flagme aloud" });
  await answer(u, await card(u), "rewrite");
  await idle(u);
  const told = events.slice(n).filter((e) => e.t === "notify" && e.uid === u);
  expect(told.map((e) => e.kind)).toEqual(["needs"]);
  expect(told[0].body).toContain("Opus 5.6 did not take your message");
  expect(existsSync(STORY)).toBe(true);
}, 30000);
