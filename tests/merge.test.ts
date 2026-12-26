// Several sessions become one: what the new session gets to read, what must never cross into the company's account, and what happens to the
// old ones.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { claudeSession } from "./home.ts";
import { S, TOKEN, call, data, down, h, has, home, idle, items, last, portOf, restart, say, start, th, until, up } from "./harness.ts";

const RECORDS = join(data, "handoffs"),
  records = () => (existsSync(RECORDS) ? readdirSync(RECORDS) : []),
  main = "claude-work:" + h.main,
  chat = async (account: string, text: string, x: any = {}) => {
    const u = await start(account, text, x);
    await has(u, "You said " + text);
    return u as string;
  },
  look = (uids: string[], account = "claude-1", x: any = {}) => call("mergeLook", { uids, account, ...x }),
  /** As the sheet does it: first the look, then the merging of what it has shown. */
  merge = async (uids: string[], account = "claude-1", x: any = {}) => {
    const l = await look(uids, account);
    return (await call("merge", { draft: l.draft, account, cwd: th, archive: true, ...x })) as string;
  },
  first = async (u: string) => (await items(u)).find((i) => i.k === "user").text as string,
  /** Written before the core starts: more than fits anywhere, with a word at its beginning and one in the middle. */
  huge = claudeSession(home, ".claude-secondary", th, {
    title: "A very long story",
    ago: 60 * 24 * 40,
    turns: Array.from({ length: 12 }, (_, i) => ({
      ask: i === 0 ? "Begin with the ALBATROSS case" : `Question ${i}`,
      steps: [{ name: "Bash", input: { command: `python3 step${i}.py` }, out: `PRINTED${i} ` + "x".repeat(900) }],
      say: `Answer ${i}${i === 5 ? " with the PELICAN result" : ""}: ${"words and more words ".repeat(3000)}`,
    })),
  });
beforeAll(up, 15000);
afterAll(down);

describe("the new session", () => {
  test("gets every conversation completely when there is room, and knows where the full records lie", async () => {
    const a = await chat("claude-1", "the grid is 128"),
      l = await look([main, a]);
    expect(l.pieces.map((p: any) => [p.uid, p.how])).toEqual([
      [main, "all"],
      [a, "all"],
    ]);
    expect(l.title).toBe("the grid is 128 + 1 more"); // the latest one gives the name
    expect(l.tokens).toBeLessThan(6000);
    expect(records()).toEqual([]); // looking writes nothing
    const n = await merge([a, main], "claude-1", { instruction: "Compare both", title: "Solver and grid" }),
      text = await first(n);
    expect(text).toStartWith("[Baton: 2 sessions merged]\n");
    // The oldest first, whatever the order of the clicks.
    expect(text.indexOf("Stability of the drift solver")).toBeLessThan(text.indexOf("the grid is 128"));
    for (const x of [
      "The drift solver blows up",
      "step 212: max|v| = 8.4e+03",
      "14 passed in 3.21s",
      "You said the grid is 128",
      "Below: complete.",
    ])
      expect(text).toContain(x);
    expect(text).toContain("### Open to-dos\n- [ ] Repeat at double resolution\n</session>");
    expect(text).toEndWith("## Your task\nCompare both");
    const [id] = records(),
      dir = join(RECORDS, id);
    expect(text).toContain(`- Session 1: ${join(dir, "1.md")}`);
    expect(readdirSync(dir).sort()).toEqual(["1.md", "2.md"]);
    expect(readFileSync(join(dir, "1.md"), "utf8")).toContain("The blow-up is numerical");
    expect(statSync(join(dir, "1.md")).mode & 0o77).toBe(0);
    expect(last(".claude").args.join(" ")).toContain(`--add-dir ${dir}`);
    await idle(n);
    expect(S.get(n)).toMatchObject({ title: "Solver and grid", account: "claude-1", cwd: th });
    const links = (await call("boot")).links.filter((x: any) => x.kind === "merge" && x.to === n);
    expect(links.map((x: any) => x.from).sort()).toEqual([a, main].sort());
  }, 20000);

  test("of a very long one it gets what fits, in its order, and the short one beside it stays complete", async () => {
    const long = "claude-2:" + huge,
      a = await chat("claude-1", "a short word"),
      l = await look([long, a]);
    expect(l.pieces.map((p: any) => p.how)).toEqual(["short", "all"]);
    // The room is used, and not more than that.
    expect(l.tokens).toBeLessThan(125_000);
    expect(l.tokens).toBeGreaterThan(60_000);
    // The owner's words are all there, and each answer has its beginning. The rest is in the record.
    for (const x of ["Begin with the ALBATROSS case", "Question 11", "Answer 0", "with the PELICAN result", "[… shortened …]"])
      expect(l.text).toContain(x);
    expect(l.text).not.toContain("PRINTED3");
    expect(l.text).toContain("Below: all of the owner's words, with long answers of the agent shortened.");
    // Compact, when the owner would rather spend less: still something of everything.
    const s = await look([long, a], "claude-1", { small: true });
    expect(s.tokens).toBeLessThan(33_000);
    expect(s.tokens).toBeGreaterThan(12_000);
    for (const x of ["ALBATROSS", "Question 11", "You said a short word"]) expect(s.text).toContain(x);
    const n = await merge([long, a]),
      record = /^- Session 1: (\/.+)$/m.exec(await first(n))![1];
    expect(readFileSync(record, "utf8")).toContain("PRINTED3");
    await idle(n);
  }, 20000);

  test("a model with a small window gets less, but something of each", async () => {
    // A local model whose server has not said anything yet is taken for one with 16K.
    const l = await look([main, "claude-2:" + huge], "local");
    expect(l.tokens).toBeLessThan(9000);
    for (const x of ["The drift solver blows up", "ALBATROSS"]) expect(l.text).toContain(x);
  }, 20000);

  test("attached files go along, so that the old session can be deleted", async () => {
    const up_ = await (
        await fetch(`http://127.0.0.1:${portOf()}/upload`, {
          method: "POST",
          headers: { "x-baton-token": TOKEN, "content-type": "text/csv", "x-name": "runs.csv" },
          body: "a,b\n1,2\n",
        })
      ).json(),
      a = await start("claude-1", "read the table", { images: [up_] });
    await idle(a);
    const b = await chat("claude-1", "and the plots"),
      old = /- (\/.+runs\.csv)/.exec(await first(a))![1],
      n = await merge([a, b]),
      text = await first(n),
      now_ = /(\/\S.*\/handoffs\/.+runs\.csv)/.exec(text)![1];
    expect(text).not.toContain(old);
    expect(readFileSync(now_, "utf8")).toBe("a,b\n1,2\n");
    expect(readFileSync(join(dirname(dirname(now_)), "1.md"), "utf8")).toContain(now_);
    expect((await call("delete", { uids: [a, b] })).gone).toBe(2);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(now_)).toBe(true);
    await call("binEmpty", { id: (await call("bin")).map((e: any) => e.id) });
  }, 20000);

  test("what the owner has changed in the text is what is sent, word for word", async () => {
    const [a, b] = await Promise.all([chat("claude-1", "red"), chat("claude-1", "blue")]),
      l = await look([a, b]),
      n = await call("merge", {
        draft: l.draft,
        account: "claude-1",
        cwd: th,
        archive: false,
        text: "Only this counts: green",
        instruction: "",
      });
    expect(await first(n)).toStartWith("Only this counts: green\n\n## Your task\nGet an overview first.");
    await idle(n);
  }, 15000);

  test("one that has gone on meanwhile is read once more, and a text that was changed is not sent as if nothing had happened", async () => {
    const [a, b] = await Promise.all([chat("claude-1", "north"), chat("claude-1", "south")]),
      l = await look([a, b]);
    await say(b, "and now west");
    await expect(call("merge", { draft: l.draft, account: "claude-1", cwd: th, text: "mine" })).rejects.toThrow("has gone on since");
    const n = await call("merge", { draft: l.draft, account: "claude-1", cwd: th, archive: false });
    expect(await first(n)).toContain("You said and now west");
    await idle(n);
  }, 15000);
});

describe("what must not happen", () => {
  test("one that works, only one, or a session that is gone", async () => {
    const works = await start("claude-2", "long one"),
      a = await chat("claude-1", "x");
    await until(() => S.get(works)?.status === "working");
    await expect(look([works, a])).rejects.toThrow("“long one” is still at work");
    await call("interrupt", { uid: works });
    await idle(works);
    await expect(look([a, a])).rejects.toThrow("Select at least two");
    await expect(look([a, "claude-1:nothing"])).rejects.toThrow("not in the list any more");
    const l = await look([works, a]);
    await expect(call("merge", { draft: l.draft, account: "claude-2", cwd: th })).rejects.toThrow("made for another agent");
    await restart();
    await expect(call("merge", { draft: l.draft, account: "claude-1", cwd: th })).rejects.toThrow("before Baton was started again");
  }, 20000);

  test("one whose agent is still at work: nobody would hear what that one says at its end", async () => {
    const u = await chat("claude-2", "lead them"),
      b = await chat("claude-1", "beside"),
      k = await start("claude-1", "long part", { lead: u, nick: "a1" });
    await until(() => S.get(k)?.status === "working");
    await expect(look([u, b])).rejects.toThrow("An agent of “lead them” is still at work: “long part”");
    await call("interrupt", { uid: k });
    await idle(k);
    expect((await look([u, b])).pieces).toHaveLength(2);
  }, 15000);

  test("a personal conversation never enters the company's account: a brief at most, and nothing from a personal project", async () => {
    const a = await chat("claude-1", "my first secret is KINGFISHER");
    await say(a, "second");
    for (let i = 0; i < 6; i++) await say(a, `later ${i}`);
    await call("annotate", { uid: a, note: "note with a HERON" });
    const before = records(),
      l = await look([a, main], "claude-work");
    expect(l.pieces.map((p: any) => p.how).sort()).toEqual(["all", "brief"]);
    // A brief quotes the first request and the last answer, and none of the answers in between.
    expect(l.text).toContain("my first secret is KINGFISHER");
    expect(l.text).not.toContain("You said my first secret is KINGFISHER");
    expect(l.text).not.toContain("HERON");
    const n = await call("merge", { draft: l.draft, account: "claude-work", cwd: th, archive: true });
    await idle(n);
    expect(S.get(n).note).toBeUndefined();
    const [id] = records().filter((x) => !before.includes(x));
    // Only the record of the company's own session was written, and only that one is named.
    const k = l.pieces.findIndex((p: any) => p.uid === main) + 1;
    expect(readdirSync(join(RECORDS, id))).toEqual([`${k}.md`]);
    expect((await first(n)).match(/^- Session \d+: \//gm)).toHaveLength(1);

    const cv = [...S.values()].find((x) => x.title === "Two-column layout for the site")!;
    await expect(look([cv.uid, a], "claude-work")).rejects.toThrow("may not receive content from");
    // In a folder that is on no list it asks, as for every other start.
    const o = await look([a, await chat("claude-work", "y")], "claude-work"),
      e = await call("merge", { draft: o.draft, account: "claude-work", cwd: join(h.wb, "projects/ai-quota-bar") }).catch((x) => x);
    expect(e.v.confirm.map((x: any) => x.key.split(":")[0])).toEqual(["folder"]);
  }, 25000);
});

describe("the old sessions", () => {
  test("go to the archive, and what waited for them waits for the new one", async () => {
    const [a, b] = await Promise.all([chat("claude-1", "alpha"), chat("claude-2", "beta")]),
      folder = await call("folderPut", { uids: [a, b], name: "Greek" });
    await call("pin", { uid: b, v: true });
    await call("annotate", { uid: a, note: "ask Dana" });
    const at = (text: string, when: any) => call("trigger", { when, do: { type: "send", uid: a, text }, label: text });
    await at("much later", { type: "time", at: Date.now() + 3600_000 });
    await until(() => S.get(a)?.folder === folder && S.get(b)?.pinned);
    const n = await merge([a, b]);
    await idle(n);
    await until(() => S.get(a)?.archived && S.get(b)?.archived);
    expect(S.get(n)).toMatchObject({ pinned: true, folder, note: "alpha: ask Dana", archived: false });
    expect(await first(n)).not.toContain("ask Dana"); // a private note is not for agents
    expect([S.get(a).next, S.get(b).next, S.get(b).pinned]).toEqual([n, n, false]);
    expect((await call("boot")).triggers.filter((t: any) => t.state === "armed").map((t: any) => t.do.uid)).toEqual([n]);
    // A word of the owner brings one of them back.
    await say(a, "still there?");
    await until(() => S.get(a)?.archived === false && S.get(a)?.next === undefined);
  }, 20000);

  test("a timer of an old agent ends with its session, and the new one is told of it", async () => {
    const [a, b] = await Promise.all([chat("claude-1", "background sweep"), chat("claude-1", "gamma")]);
    await until(() => S.get(a)?.timers?.length === 1);
    const n = await merge([a, b]);
    await idle(n);
    expect(await first(n)).toMatch(
      /\n## Timers that the agents had set\n- .*at \d\d:\d\d: look at the run again \(session [12]\)\nA timer ends when its session/,
    );
    await until(() => S.get(a)?.archived && S.get(a)?.owner === null);
    expect((await call("status")).timers).toBe(0); // nothing wakes up beside the new one, and nothing keeps Baton from ending
  }, 15000);

  test("stay as they are when the owner wants that, and the lead of the research always does", async () => {
    const [a, b] = await Promise.all([chat("claude-1", "one"), chat("claude-1", "two")]),
      n = await merge([a, b], "claude-1", { archive: false });
    await idle(n);
    expect([a, b].map((u) => [S.get(u).archived, S.get(u).next])).toEqual([
      [false, undefined],
      [false, undefined],
    ]);
    const active = join(th, "research/coordination/ACTIVE.md");
    mkdirSync(dirname(active), { recursive: true });
    writeFileSync(
      active,
      `# lease\nholder: claude-opus-5.6\naccount: claude-1\nsession: ${a.split(":")[1]}\nstatus: active\nsince: 2026-12-24 12:01 IST\n`,
    );
    const l = await look([a, b]);
    expect(l.stays).toEqual([{ uid: a, why: "leads the research" }]);
    const m = await call("merge", { draft: l.draft, account: "claude-1", cwd: th, archive: true });
    await idle(m);
    await until(() => S.get(b)?.archived);
    expect(S.get(a)).toMatchObject({ archived: false });
    expect(S.get(a).next).toBeUndefined();
  }, 20000);
});
