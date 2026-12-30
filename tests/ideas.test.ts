// Ideas in the core, with scripted models: nothing is lost, entries are made and extended, who may read them, that the questions leave no
// trace, and how an entry becomes a conversation and a project.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TAKES, sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, h, has, home, idle, items, th, until, up } from "./harness.ts";

const all = () => call("ideas"),
  list = async (): Promise<any[]> => (await all()).list,
  /** Waits for something that has to be asked for. */ soon = async <T>(f: () => Promise<T>, ms = 8000): Promise<NonNullable<T>> => {
    for (const t = Date.now(); ;) {
      const v = await f();
      if (v) return v as any;
      if (Date.now() - t > ms) throw new Error("timeout: " + f.toString().slice(0, 160));
      await Bun.sleep(25);
    }
  },
  titled = (t: string) => soon(async () => (await list()).find((i) => i.title === t)),
  waits = (text: string) =>
    soon(async () => (await all()).pours.find((p: any) => p.text === text && p.state === "waiting" && p.why && !p.busy)),
  on = (id: string, enabled: boolean) => call("account", { id, set: { enabled } }),
  /** Questions to a model, without what the protocols of Codex and ACP say besides. */ asked = () => sorterLog(home).filter((x) => x.text),
  no = (p: Promise<any>): Promise<any> =>
    p.then(
      () => "allowed",
      (e) => e,
    );
const caps = async () => {
  for (const account of ["claude-1", "claude-2", "claude-work", "openai-plus", "gemini-antigravity"])
    await call("caps", { account, force: true });
};
beforeAll(async () => {
  sorterOn(home, data, ["openai-plus", "gemini-antigravity"]);
  extra.BATON_IDEAS_WAIT = "120"; // instead of a minute
  // In the synthetic home the week of Codex is used up. Here it has to answer.
  const f = join(home, "Library/Application Support/AIQuotaBar/openai-rate-limits.json"),
    q = JSON.parse(readFileSync(f, "utf8"));
  writeFileSync(f, JSON.stringify({ ...q, secondary: { ...q.secondary, usedPercent: 40 } }));
  await up();
  await call("prefs", { reserve: {} });
  await on("openai-plus", false);
  await on("gemini-antigravity", false);
  await caps();
}, 20000);
afterAll(down);

describe("sorting", () => {
  test("one text becomes several entries, with the owner's exact words, by a model without tools", async () => {
    await call("ideaPour", { text: "Fit two temperatures #Simulations\ntodo call the bank #Money\nDoes the wind slow down?" });
    const a = await titled("Fit two temperatures"),
      b = await titled("call the bank"),
      c = await titled("Does the wind slow down?");
    expect(a).toMatchObject({
      kind: "idea",
      category: "Simulations",
      stage: "open",
      step: "Try it small",
      setup: TAKES,
      text: "I want this: Fit two temperatures",
    });
    expect(a.words).toEqual([{ pour: expect.any(String), at: expect.any(Number), text: "Fit two temperatures #Simulations" }]);
    expect(a.notes).toEqual([{ id: expect.any(String), at: expect.any(Number), by: "Haiku 5", text: "It could work." }]);
    expect(b).toMatchObject({ kind: "todo", category: "Money", notes: [] });
    expect(c.kind).toBe("question");
    const q = asked().at(-1);
    expect(q.dir).toBe(".claude"); // the one whose quota expires first, though the company's would come next
    expect(q.cwd).toBe(join(data, "quiet"));
    expect(readdirSync(q.cwd)).toEqual([]);
    expect(q.env).toBe("1");
    const arg = (n: string) => q.args[q.args.indexOf(n) + 1];
    expect([arg("--model"), arg("--effort"), arg("--tools"), arg("--permission-mode")]).toEqual(["haiku", "low", "", "manual"]);
    for (const f of ["--no-session-persistence", "--safe-mode", "--strict-mcp-config"]) expect(q.args).toContain(f);
    expect(q.args).not.toContain("--mcp-config");
    expect((await call("ideaRaw", { id: a.words[0].pour })).text).toContain("todo call the bank #Money\nDoes");
  });
  test("a thought that is there already is extended and not doubled", async () => {
    await call("ideaPour", { text: "Fit two temperatures: also try three" });
    const i = await soon(async () => (await list()).find((x) => x.words.length === 2));
    expect(i).toMatchObject({ title: "Fit two temperatures", text: "I want this: Fit two temperatures\n\nalso try three" });
    expect(i.notes.map((n: any) => n.text)).toEqual(["It could work.", "That goes further."]);
    expect((await list()).filter((x) => /two temperatures/i.test(x.title))).toHaveLength(1);
    // The model knows titles, not what stands in the entries.
    expect(asked().at(-1).text).toContain('"title": "call the bank"');
    expect(asked().at(-1).text).not.toContain("I want this");
    // It was wrong after all: the text gets an entry of its own, and the old one is as before.
    const n = await call("ideaSplit", { id: i.id, n: 1 });
    const l = await list();
    expect(l.find((x) => x.id === n)).toMatchObject({ title: "also try three", related: [i.id] });
    expect(l.find((x) => x.id === i.id)).toMatchObject({ text: "I want this: Fit two temperatures", words: [expect.anything()] });
    await call("ideaDelete", { id: n });
  });
  test("a broken answer gets one more try; after that the text stays as it is until somebody sorts it", async () => {
    const n = asked().length;
    await call("ideaPour", { text: "garbage collector" });
    await titled("garbage collector");
    expect(asked().length).toBe(n + 2);
    expect(asked().at(-1).text).toStartWith("Your answer cannot be used: it is not valid JSON");
    expect(asked().at(-1).pid).toBe(asked().at(-2).pid); // in the same conversation
    await call("ideaPour", { text: "garbage always" });
    const p = await waits("garbage always");
    expect(p.why).toBe("Haiku 5: Its answer was not in the form that was asked for");
    expect((await all()).pours.find((x: any) => x.id === p.id).text).toBe("garbage always");
    // The next try, by itself, is somebody else's.
    const dirs = () =>
      asked()
        .filter((x) => x.text.includes("garbage always"))
        .map((x) => x.dir);
    await soon(async () => dirs().length > 1);
    expect(dirs().slice(0, 2)).toEqual([".claude", ".claude-secondary"]);
    // Kept as it stands, without a model.
    const id = await soon(() => call("ideaAsIs", { id: p.id }).catch(() => null));
    expect((await list()).find((x) => x.id === id)).toMatchObject({
      title: "garbage always",
      category: "",
      words: [{ text: "garbage always" }],
    });
    expect(await no(call("ideaSort", { id: p.id }))).toMatchObject({ message: "This is sorted already" });
  });
  test("what an entry takes: asked for again when it is missing, and by hand for one that has none", async () => {
    const n = asked().length;
    await call("ideaPour", { text: "bare walls" });
    expect((await titled("bare walls")).setup).toBe(TAKES);
    expect(asked().at(-1).text).toContain('"setup" has to be an object');
    await call("ideaPour", { text: "bare always" });
    const i = await titled("bare always");
    expect([i.setup, asked().length - n]).toEqual(["", 4]);
    await call("ideaSetup", { id: i.id });
    expect((await titled("bare always")).setup).toBe("low-level · high · for bare always");
    const q = asked().at(-1);
    expect(q.text).toStartWith("Say what this takes:");
    expect(q.args[q.args.indexOf("--system-prompt") + 1]).toContain('"low-level", "mid-tier" or "SOTA"');
    expect(q.args[q.args.indexOf("--system-prompt") + 1]).toContain("# Class and effort for a task"); // the guide goes along
    // The owner's own words about it stand, also when the entry grows.
    await call("ideaSet", { id: i.id, set: { setup: " Any model " } });
    await call("ideaPour", { text: "bare always: and the ceiling" });
    await soon(async () => (await titled("bare always")).words.length === 2);
    expect(await titled("bare always")).toMatchObject({ setup: "Any model" });
    // Everybody is at the limit: it says so, and the entry is as before.
    await call("ideaSet", { id: i.id, set: { title: "limit of walls", text: "limit" } });
    expect((await no(call("ideaSetup", { id: i.id }))).message).toBe("No model can be used for this right now");
    expect(await titled("limit of walls")).toMatchObject({ setup: "Any model" });
    expect((await titled("limit of walls")).busy).toBeUndefined();
    expect((await no(call("ideaSetup", { id: "nothing" }))).message).toBe("This entry no longer exists");
    for (const t of ["limit of walls", "bare walls"]) await call("ideaDelete", { id: (await titled(t)).id });
    await Bun.sleep(1900); // the accounts rest for 15 waits
  });
  test("a model that reaches for tools is stopped, and one at its limit makes room for the next", async () => {
    await call("ideaPour", { text: "tools please" });
    expect((await waits("tools please")).why).toContain("wanted to use tools");
    const p = (await all()).pours.find((x: any) => x.text === "tools please");
    await soon(() =>
      call("ideaDrop", { id: p.id }).then(
        () => true,
        () => false,
      ),
    );
    await call("ideaPour", { text: "limit test" });
    await waits("limit test");
    expect(
      asked()
        .filter((x) => x.text.includes("limit test"))
        .map((x) => x.dir),
    ).toEqual([".claude", ".claude-secondary"]);
    await call("ideaDrop", { id: (await waits("limit test")).id });
  });
  test("the same text sent twice is taken once, and an empty or endless one is refused", async () => {
    const id = crypto.randomUUID();
    expect(await call("ideaPour", { id, text: "Sent twice" })).toBe(id);
    expect(await call("ideaPour", { id, text: "Sent twice" })).toBe(id);
    await titled("Sent twice");
    expect((await list()).filter((x) => x.title === "Sent twice")).toHaveLength(1);
    expect((await no(call("ideaPour", { text: "  \n" }))).message).toBe("There is nothing to keep");
    expect((await no(call("ideaPour", { text: "x".repeat(20_001) }))).message).toContain("too long");
  });
});

describe("who may read them", () => {
  test("nobody is there: the text waits and is sorted by itself later; the company's account is not asked", async () => {
    await on("claude-1", false);
    await on("claude-2", false);
    expect((await call("boot")).caps["claude-work"].models.some((m: any) => m.id === "haiku")).toBe(true);
    expect((await all()).sorter).toEqual({ why: "None of your agents has a model for this" });
    const n = asked().length;
    await call("ideaPour", { text: "Wait for someone" });
    expect((await waits("Wait for someone")).why).toBe("None of your agents has a model for this");
    await Bun.sleep(400);
    expect(asked().length).toBe(n);
    expect((await no(call("ideaTalk", { id: (await list())[0].id }))).message).toContain("Choose who you want to talk with");
    await on("claude-2", true);
    await titled("Wait for someone");
    expect(asked().at(-1).dir).toBe(".claude-secondary");
    await on("claude-1", true);
  });
  test("chosen by the owner, the company's account needs a yes, and then it is the only one", async () => {
    const e = await no(call("ideaModel", { account: "claude-work" }));
    expect(e.v.confirm).toEqual([
      {
        key: `folder:claude-work|${join(data, "ideas")}`,
        title: "Give your ideas to Claude Work?",
        text: expect.stringContaining("work projects only"),
      },
    ]);
    // The setting alone, without the yes, opens nothing.
    await call("prefs", { ideas: { account: "claude-work", model: "haiku" } });
    expect((await all()).sorter.why).toBe("Claude Work needs your yes first, in Settings");
    await call("ideaModel", { account: "claude-work", confirm: [e.v.confirm[0].key] });
    expect((await all()).sorter).toEqual({ account: "claude-work", model: "haiku", name: "Haiku 5" });
    await call("ideaPour", { text: "For the company" });
    await titled("For the company");
    expect(asked().at(-1).dir).toBe(".claude-work");
    await on("claude-work", false);
    await call("ideaPour", { text: "Not for the others" });
    expect((await waits("Not for the others")).why).toContain("Claude Work is turned off");
    await on("claude-work", true);
    await titled("Not for the others");
    // Back to Baton's choice: the yes is gone with the choice.
    await call("ideaModel", {});
    expect((await call("boot")).prefs.policyOk).toEqual({});
    expect((await all()).sorter.account).toBe("claude-1");
  });
  test("Sonnet by itself, on the Claude account whose quota expires first; every model by choice, except where it is not included", async () => {
    const f = join(home, "with-sonnet");
    writeFileSync(f, "");
    await caps();
    expect((await all()).sorter).toEqual({ account: "claude-1", model: "sonnet", name: "Sonnet 5.6" });
    await call("ideaPour", { text: "Judged by Sonnet" });
    await titled("Judged by Sonnet");
    expect(asked().at(-1).args).toContain("sonnet");
    // Codex comes only when no Claude account can.
    await on("openai-plus", true);
    await call("caps", { account: "openai-plus", force: true });
    expect((await all()).sorter.account).toBe("claude-1");
    await on("claude-1", false);
    expect((await all()).sorter.account).toBe("claude-2");
    await on("claude-2", false);
    expect((await all()).sorter.account).toBe("openai-plus");
    for (const [id, x] of [
      ["claude-1", true],
      ["claude-2", true],
      ["openai-plus", false],
    ] as const)
      await on(id, x);
    await call("ideaModel", { account: "claude-1", model: "opus" });
    expect((await all()).sorter).toEqual({ account: "claude-1", model: "opus", name: "Opus 5.6" });
    expect((await no(call("ideaModel", { account: "claude-1", model: "default" }))).message).toBe("Choose a model by its name");
    expect((await no(call("ideaModel", { account: "claude-1", model: "fable" }))).message).toBe("This account does not offer this model");
    await call("ideaModel", {});
    rmSync(f);
    await caps();
    expect((await all()).sorter.model).toBe("haiku");
  });
  test("a model that bills per token is refused, and a reserve is respected", async () => {
    expect((await no(call("ideaModel", { account: "opencode", model: "paid/big" }))).message).toContain("bills per token");
    await call("prefs", { reserve: { "claude-1": { week: 50, five: 0 } } }); // 13 % are left
    expect((await all()).sorter.account).toBe("claude-2");
    await call("prefs", { reserve: {} });
    expect((await all()).sorter.account).toBe("claude-1");
  });
  test("Codex and an ACP agent sort as well, with a model of their own and low effort", async () => {
    for (const [id, model] of [
      ["openai-plus", "gpt-6-luna"],
      ["gemini-antigravity", "gemini-helium"],
    ]) {
      await on(id, true);
      await call("caps", { account: id, force: true });
      await call("ideaModel", { account: id });
      expect((await call("boot")).prefs.ideas).toEqual({ account: id, model });
      await call("ideaPour", { text: `Sorted by ${id}` });
      await titled(`Sorted by ${id}`);
    }
    const l = sorterLog(home),
      start = l.find((x) => x.m === "thread/start"),
      ask = l.find((x) => x.m === "session/prompt");
    expect(start).toMatchObject({
      ephemeral: true,
      sandbox: "read-only",
      model: "gpt-6-luna",
      config: { "features.shell_tool": false, web_search: "disabled" },
    });
    expect(start.baseInstructions).toContain("You keep the notebook of one person");
    expect(l.find((x) => x.m === "turn/start").effort).toBe("low");
    expect(l.filter((x) => x.m === "session/set_config_option").map((x) => x.value)).toEqual(
      expect.arrayContaining(["gemini-helium", "low"]),
    );
    expect(ask.prompt[0].text).toStartWith("You keep the notebook of one person");
    await call("ideaModel", {});
    await on("openai-plus", false);
  });
});

test("questions are not among the sessions: not while they run, not in the usage, and not after the index was built anew", async () => {
  const before = (await call("boot")).sessions.map((s: any) => s.uid).sort();
  await call("ideaPour", { text: "slow thought" });
  await soon(async () => (await all()).pours.some((p: any) => p.busy));
  const s = await call("status");
  expect([s.working, s.live]).toEqual([[], []]);
  expect((await call("boot")).sessions.map((x: any) => x.uid).sort()).toEqual(before);
  await titled("slow thought");
  await call("ideaPour", { text: "Unfinished, slow business" });
  await soon(async () => (await all()).pours.some((p: any) => p.busy));
  const pid = asked().at(-1).pid;
  // The core ends in the middle of a question, and the index is rebuilt.
  const n = (await list()).length;
  call("quit").catch(() => {});
  await until(() => !JSON.parse(readFileSync(join(data, "core.json"), "utf8")).port, 9000);
  expect(() => process.kill(pid, 0)).toThrow(); // its program did not outlive the core
  rmSync(join(data, "core.json"));
  const d = new Database(join(data, "baton.db"));
  d.run("PRAGMA busy_timeout=5000"); // the old core may still be closing it
  d.run("PRAGMA user_version=1");
  d.close();
  await up();
  expect((await list()).length).toBeGreaterThanOrEqual(n);
  await titled("Unfinished, slow business");
  await Bun.sleep(600); // the agents' own lists have been read
  const after = (await call("boot")).sessions;
  expect(after.filter((x: any) => x.cwd.startsWith(join(data, "quiet")))).toEqual([]);
  expect(after.length).toBeGreaterThan(3);
}, 30000);

describe("by hand", () => {
  test("every field, notes, related entries", async () => {
    const i = await titled("Fit two temperatures");
    await call("ideaSet", {
      id: i.id,
      set: {
        title: " Two temperatures ",
        text: "New text",
        kind: "question",
        category: "money",
        stage: "done",
        step: "",
        setup: "Any model",
        open: ["a", "", "b"],
        decided: ["c"],
      },
    });
    await call("ideaNote", { id: i.id, text: "Ask Dan" });
    let x = (await list()).find((y) => y.id === i.id);
    expect(x).toMatchObject({
      title: "Two temperatures",
      text: "New text",
      kind: "question",
      category: "Money",
      stage: "done",
      step: "",
      setup: "Any model",
      open: ["a", "b"],
      decided: ["c"],
    });
    const n = x.notes.at(-1);
    expect(n).toEqual({ id: n.id, at: n.at, text: "Ask Dan" });
    await call("ideaNote", { id: i.id, note: n.id, text: "Ask Dana" });
    await call("ideaNote", { id: i.id, note: x.notes[0].id, text: "" });
    x = (await list()).find((y) => y.id === i.id);
    expect(x.notes.map((y: any) => y.text)).toEqual(["That goes further.", "Ask Dana"]);
    expect((await no(call("ideaSet", { id: i.id, set: { stage: "lost" } }))).message).toBe("Unknown state");
    await call("ideaSet", { id: i.id, set: { stage: "open", category: "Simulations" } });
  });
  test("categories are renamed and become one; entries are merged; what is deleted is gone", async () => {
    await call("ideaPour", { text: "Paper on winds #Papers\nPaper on heat #Drafts" });
    const a = await titled("Paper on winds"),
      b = await titled("Paper on heat");
    await call("ideaCategory", { from: "Drafts", to: "papers" });
    expect((await titled("Paper on heat")).category).toBe("Papers");
    await call("ideaMerge", { id: b.id, into: a.id });
    const m = await titled("Paper on winds");
    expect(m).toMatchObject({
      text: "I want this: Paper on winds\n\nPaper on heat\n\nI want this: Paper on heat",
      words: [expect.anything(), expect.anything()],
    });
    expect((await list()).some((x) => x.id === b.id)).toBe(false);
    await call("ideaDelete", { id: a.id });
    expect((await list()).some((x) => x.id === a.id)).toBe(false);
    expect((await no(call("ideaRaw", { id: a.words[0].pour }))).message).toBe("The text is no longer there");
    const d = new Database(join(data, "baton.db"), { readonly: true });
    expect(JSON.stringify([d.query("SELECT * FROM ideas").all(), d.query("SELECT * FROM pours").all()])).not.toContain("Paper on");
    d.close();
  });
});

describe("from a thought to a project", () => {
  test("switched on, conversations about ideas read the sites of the list without asking, and no other session does", async () => {
    const args = () => JSON.parse(readFileSync(join(home, ".claude/last-run.json"), "utf8")).args as string[],
      talk = async () => {
        const u = await call("ideaTalk", { id: (await titled("slow thought")).id, account: "claude-1", fresh: true });
        await until(() => S.get(u)?.status === "idle" && S.get(u)?.turns);
        return u;
      },
      first = (await call("boot")).prefs.ideaWeb;
    expect(first.on).toBe(false);
    expect(first.sites).toContain("arxiv.org");
    expect((await no(call("prefs", { ideaWeb: { on: true, sites: ["*.example.com"] } }))).message).toContain("Not the name of a site");
    expect((await call("boot")).prefs.ideaWeb).toEqual(first);
    await call("prefs", { ideaWeb: { on: true, sites: ["https://www.example.org/page", "example.org"] } });
    expect((await call("boot")).prefs.ideaWeb).toEqual({ on: true, sites: ["example.org"] });
    const u = await talk(),
      a = args();
    expect(a[a.indexOf("--allowedTools") + 1]).toBe("WebSearch,WebFetch(domain:example.org),WebFetch(domain:www.example.org)");
    // The rules must not come by the settings: from there they open the sites to commands as well.
    expect(a[a.indexOf("--settings") + 1]).not.toContain("WebFetch");
    const v = await call("start", { account: "claude-1", cwd: th, prompt: "x", readOnly: true });
    await until(() => S.get(v)?.status === "idle" && S.get(v)?.turns);
    expect(args()).not.toContain("--allowedTools");
    expect(args().join(" ")).not.toContain("deniedDomains");
    // It counts also when a conversation goes on after a pause, as it stands then.
    await call("prefs", { ideaWeb: { ...first, on: false } });
    await call("release", { uid: u });
    await call("send", { uid: u, text: "Again" });
    await has(u, "You said Again");
    expect(args()).toContain("--resume");
    expect(args()).not.toContain("--allowedTools");
  });
  test("a conversation: a session of its own that only reads, linked to the entry and marked for the lists", async () => {
    const i = await titled("Two temperatures"),
      u = await call("ideaTalk", { id: i.id });
    await until(() => S.get(u)?.status === "idle" && S.get(u)?.turns);
    expect(await call("ideaTalk", { id: i.id })).toBe(u);
    expect(S.get(u)).toMatchObject({
      idea: i.id,
      readOnly: true,
      title: "Two temperatures",
      project: join(data, "ideas"),
      account: "claude-1",
    });
    expect(S.get(u).cwd).toStartWith(join(data, "ideas/fit-two-temperatures-").replace("fit-", ""));
    const first = (await items(u))[0];
    expect(first.text).toStartWith("[Baton: your idea]\n\n**Two temperatures**\n\nNew text");
    expect(first.text).toContain("Ask one question at a time");
    expect(S.get(u).firstPrompt).not.toContain("thinking partner");
    const run = JSON.parse(readFileSync(join(home, ".claude/last-run.json"), "utf8")).args;
    expect(run).toContain("--disallowedTools");
    expect(run[run.indexOf("--model") + 1]).toBe("haiku");
    // Its commands have no network and see neither logins nor Baton's own data, and nothing is looked up without a question.
    const { network, filesystem: f } = JSON.parse(run[run.indexOf("--settings") + 1]).sandbox;
    expect(network).toEqual({ deniedDomains: ["*"] });
    expect(f.denyWrite).toEqual([S.get(u).cwd, home]);
    expect(f.denyRead).toEqual(expect.arrayContaining([data, join(home, ".ssh"), join(home, ".codex")]));
    expect(f.allowRead).toEqual([S.get(u).cwd, expect.stringContaining(join(data, "files/"))]);
    expect(run).not.toContain("--allowedTools");
    // The model writes the entry anew only from what was said, and only as a proposal.
    expect((await no(call("ideaRewrite", { id: i.id }))).message).toContain("Say something first");
    await call("send", { uid: u, text: "Only for hot stars." });
    await has(u, "You said Only for hot stars.");
    await call("ideaRewrite", { id: i.id });
    let x = await titled("Two temperatures");
    expect(x.rewrite).toMatchObject({ title: "Two temperatures, thought through", decided: ["Only for hot stars."], by: "Haiku 5" });
    expect([x.text, x.setup]).toEqual(["New text", "Any model"]);
    expect(asked().at(-1).text).toContain('"setup": "Any model"');
    const q = JSON.parse(asked().at(-1).text.split("\n").slice(1).join("\n"));
    expect(q.conversation.map((y: any) => y.who)).toEqual(["ai", "person", "ai"]);
    expect(q.conversation[0].text).not.toBe(first.text);
    await call("ideaSettle", { id: i.id, use: false });
    expect((await titled("Two temperatures")).rewrite).toBeUndefined();
    await call("ideaRewrite", { id: i.id });
    await call("ideaSettle", { id: i.id, use: true });
    x = await titled("Two temperatures, thought through");
    expect(x).toMatchObject({
      text: "New text Only for hot stars.",
      kind: "idea",
      step: "Write down three numbers",
      setup: "SOTA · max · it is needed now",
      open: ["a", "b", "What does it cost?"], // what was open and is not answered stays
    });
    expect(x.notes.at(-1)).toMatchObject({ by: "Haiku 5", text: "It has become smaller." });
    // The mark of the list: from the first proposal that was used, and talking once more takes nothing back.
    expect(x.agreed).toBeGreaterThan(0);
    const { agreed } = x;
    await call("ideaSet", { id: i.id, set: { open: ["What does it cost?", "For how long?"] } });
    await call("send", { uid: u, text: "forget the rest" });
    await has(u, "You said forget the rest");
    expect(await titled(x.title)).toMatchObject({ agreed, open: ["What does it cost?", "For how long?"] });
    await call("ideaRewrite", { id: i.id }); // it leaves one out, is asked, and leaves it out again
    expect(asked().at(-1).text).toContain("For how long?");
    expect((await titled(x.title)).rewrite.open).toEqual(["For how long?", "What does it cost?"]);
    await call("ideaSettle", { id: i.id, use: true });
    expect((await titled(`${x.title}, thought through`)).agreed).toBeGreaterThan(agreed);
    const { title, text, decided } = x;
    await call("ideaSet", { id: i.id, set: { title, text, decided, open: ["What does it cost?"] } }); // as it was, for what follows
  }, 20000);
  test("a project in a new folder, which is made only when it starts, and goes again when nothing starts", async () => {
    const i = await titled("Two temperatures, thought through"),
      n = asked().length,
      b = await call("ideaBrief", { id: i.id });
    expect(asked().length).toBe(n); // no model, no quota
    expect(b).toMatchObject({ title: i.title, near: th, fresh: join(h.wb, "projects/two-temperatures-thought-through") });
    for (const part of [
      "## Goal",
      "## What is known",
      "## Decided\n- Only for hot stars.",
      "## Open questions\n- What does it cost?",
      "## In my own words\n> Fit two temperatures #Simulations",
      "## First step\nWrite down three numbers",
    ])
      expect(b.text).toContain(part);
    expect(b.text).not.toContain("## From our conversation"); // it is in the entry already
    expect(existsSync(b.fresh)).toBe(false);
    const go = (x: any) =>
      call("ideaPush", { id: i.id, account: "claude-2", cwd: b.fresh, prompt: b.text, model: "opus", effort: "high", access: "ask", ...x });
    expect((await no(go({}))).message).toContain("Folder not found");
    expect((await no(go({ make: true, cwd: "/tmp/elsewhere" }))).message).toContain("home folder");
    expect((await no(go({ make: true, cwd: join(data, "x") }))).message).toContain("home folder");
    // The usual questions come first: nothing is made before they are answered, and nothing stays of a start that fails.
    expect((await no(go({ make: true, account: "claude-work" }))).v.confirm[0].title).toContain("part of your work");
    expect((await no(go({ make: true, account: "nobody" }))).message).toBe("Unknown account");
    expect((await no(go({ make: true, worktree: true, cwd: join(b.fresh, "deep/er") }))).message).toContain("Git repository");
    expect(existsSync(b.fresh)).toBe(false);
    expect((await titled(i.title)).stage).toBe("open");
    const u = await go({ make: true });
    await idle(u);
    expect(existsSync(b.fresh)).toBe(true);
    expect(await titled(i.title)).toMatchObject({ stage: "done", session: u }); // sent is done
    expect(S.get(u)).toMatchObject({ cwd: b.fresh, title: i.title, account: "claude-2" });
    expect(S.get(u).idea).toBeUndefined();
    expect(S.get(u).from).toBe(i.id);
    expect((await items(u))[0].text).toBe(b.text);
    // The next idea of this category belongs there too.
    await call("ideaPour", { text: "Three temperatures #Simulations" });
    expect((await call("ideaBrief", { id: (await titled("Three temperatures")).id })).near).toBe(b.fresh);
  }, 20000);
  test("a conversation that goes on in a new session stays with its entry, and what was said before still counts", async () => {
    const i = await titled("Does the wind slow down?"),
      old = await call("ideaTalk", { id: i.id });
    await until(() => S.get(old)?.status === "idle" && S.get(old)?.turns);
    await call("send", { uid: old, text: "Only far out." });
    await has(old, "You said Only far out.");
    await idle(old);
    const nu = await call("carryOn", { uid: old, text: "And closer in?" });
    await idle(nu);
    expect(await titled(i.title)).toMatchObject({ chat: nu, before: [old] });
    await until(() => S.get(nu)?.idea === i.id && S.get(old)?.archived);
    expect(S.get(nu).readOnly).toBe(true);
    expect(S.get(old).idea).toBeUndefined();
    await call("ideaRewrite", { id: i.id });
    const q = JSON.parse(asked().at(-1).text.split("\n").slice(1).join("\n"));
    expect(q.conversation.filter((y: any) => y.who === "person").map((y: any) => y.text)).toEqual(["Only far out."]);
    await call("ideaSettle", { id: i.id, use: false });
  }, 20000);
  test("several ideas become one project: one brief, one session, all of them started; what joins or goes keeps the numbers", async () => {
    await call("ideaPour", { text: "Quiet mode #Tool\nLoud mode #Tool\nDark mode #Tool\nPaint the fence #Garden" });
    const l = [await titled("Quiet mode"), await titled("Loud mode"), await titled("Dark mode")],
      ids = l.map((i) => i.id),
      fence = await titled("Paint the fence"),
      n = asked().length,
      b = await call("ideaBrief", { ids });
    expect(asked().length).toBe(n); // no model, no quota
    expect(b).toMatchObject({ title: "3 ideas: Quiet mode, Loud mode and 1 more", fresh: join(h.wb, "projects/tool-ideas") });
    expect(b.text).toContain("\n1. Quiet mode\n2. Loud mode\n3. Dark mode\n");
    expect((await call("ideaBrief", { ids: [ids[1], fence.id] })).title).toBe("2 ideas: Loud mode and Paint the fence");
    // One in a list is what it was before.
    expect(await call("ideaBrief", { ids: [ids[0]] })).toEqual(await call("ideaBrief", { id: ids[0] }));
    expect((await no(call("ideaBrief", { ids: [] }))).message).toContain("at least one");
    expect((await no(call("ideaBrief", { ids: [ids[0], "nothing"] }))).message).toContain("no longer exists");
    const go = (x: any) => call("ideaPush", { ids, account: "claude-2", cwd: b.fresh, prompt: b.text, model: "opus", access: "ask", ...x });
    // A start that fails starts none of them.
    expect((await no(go({}))).message).toContain("Folder not found");
    for (const i of l) expect((await titled(i.title)).stage).toBe("open");
    const u = await go({ make: true });
    await idle(u);
    for (const i of l) expect(await titled(i.title)).toMatchObject({ stage: "started", session: u });
    expect((await titled("Paint the fence")).stage).toBe("open");
    expect(S.get(u)).toMatchObject({ from: ids[0], ideas: ids, title: b.title });
    expect((await items(u))[0].text).toBe(b.text);
    // The rest of the category belongs there too.
    await call("ideaPour", { text: "Slow mode #Tool" });
    const slow = await titled("Slow mode");
    expect((await call("ideaBrief", { ids: [slow.id, fence.id] })).near).toBe(b.fresh);
    // Another entry takes one of them in, and the first one is deleted.
    await call("ideaMerge", { id: ids[1], into: slow.id });
    await until(() => S.get(u)?.ideas[1] === slow.id);
    expect(await titled("Slow mode")).toMatchObject({ session: u, stage: "started" });
    await call("ideaDelete", { id: ids[0] });
    await until(() => S.get(u)?.from === slow.id);
    expect(S.get(u).ideas).toEqual([ids[0], slow.id, ids[2]]);
    // What goes on in a new session takes all of them along.
    const nu = await call("carryOn", { uid: u, text: "Go on" });
    await idle(nu);
    await until(() => S.get(nu)?.ideas && !S.get(u)?.ideas);
    expect(S.get(nu)).toMatchObject({ from: slow.id, ideas: [ids[0], slow.id, ids[2]] });
    for (const t of ["Slow mode", "Dark mode"]) expect((await titled(t)).session).toBe(nu);
  }, 30000);
  test("the refusal for a personal folder holds here as well, and a deleted entry leaves its conversation in the archive", async () => {
    const i = await titled("Three temperatures"),
      cv = join(h.wb, "personal-site/new");
    const e = await no(call("ideaPush", { id: i.id, account: "claude-work", cwd: cv, make: true, prompt: "x" }));
    expect(e.message).toContain("may not be used");
    expect(existsSync(cv)).toBe(false);
    mkdirSync(join(home, "plain"), { recursive: true });
    const t = await call("ideaTalk", { id: i.id, account: "claude-2", model: "opus" });
    await until(() => S.get(t)?.status === "idle");
    await call("ideaDelete", { id: i.id });
    await until(() => S.get(t)?.archived && !S.get(t)?.idea);
    expect((await call("open", { uid: t })).items.length).toBeGreaterThan(0);
  }, 20000);
});
