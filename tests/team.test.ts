// Agents that work for another agent: who may start them, what they may do, how answers come back, and that the owner comes first.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ask, begin, session } from "./connection-kit.ts";
import { codexLog, codexOn } from "./fake-codex.ts";
import { S, call, data, down, events, h, has, home, idle, items, last, portOf, start, th, until } from "./harness.ts";

const sink = join(home, "push.jsonl"),
  kids = (u: string) => [...S.values()].filter((s) => s.lead === u).sort((a, b) => a.created - b.created),
  kid = (u: string, nick = "a1") => until(() => kids(u).find((s) => s.nick === nick)),
  go = (u: string, x: any) => ask(u, "start_agent", { name: "Part", ...x }),
  story = (s: Record<string, string[]>) => writeFileSync(join(th, ".story.json"), JSON.stringify(s)),
  text = async (u: string) => (await items(u)).filter((i) => i.k === "text").at(-1)?.text as string;
beforeAll(async () => {
  codexOn(home, data);
  await begin({ BATON_TEAM_WAIT: "150", BATON_PUSH_SINK: sink });
  await call("prefs", { reserve: {} }); // Codex's week is nearly used up in the synthetic home
  for (const a of ["claude-1", "claude-2", "openai-plus"]) await call("caps", { account: a, force: true });
}, 15000);
afterAll(down);

describe("a lead and its agents", () => {
  test("an agent that a safety check has ended, with no other model for it: its lead hears why", async () => {
    writeFileSync(join(home, "no-other-model"), "");
    const lead = await session("claude-2");
    await call("configure", { uid: lead, set: { model: "claude-opus-5" } }); // it has the same words in its own conversation
    await go(lead, { agent: "claude-1", task: "flagme" });
    const said = await ask(lead, "wait_for_agents");
    rmSync(join(home, "no-other-model"));
    expect(said).toContain("(It gave no answer. Stopped by Opus 5.6's automatic safety check for biology.)");
    expect((await kid(lead)).pending).toEqual([]); // nobody else is asked
  }, 15000);

  test("work goes to other accounts at the same time, and the answers come back", async () => {
    const lead = await session("claude-2"),
      who = await ask(lead, "agents");
    expect(who).toContain("At most 4 of your agents work at the same time; 0 do now.");
    expect(who).toMatch(/- claude-1 \(Claude 1\)(:|\n)/);
    // Its own subscription can work for it as well, and it is told so.
    expect(who).toMatch(/- claude-2 \(Claude 2\), the subscription you run on yourself/);
    const same = await session("claude-2");
    expect(await go(same, { agent: "claude-2", task: "t" })).toContain('Started a1 "Part" (Claude 2');
    expect((await kid(same)).account).toBe("claude-2");
    expect(who).toMatch(/opus = Opus 5\.6 \[effort: low, high\]/);
    story({
      "do both": [
        `mcp start_agent ${JSON.stringify({ agent: "claude-1", task: "check the numbers", name: "Numbers", model: "opus", effort: "high" })}`,
        `mcp start_agent ${JSON.stringify({ agent: "Antigravity", task: "look for simpler ways", name: "Simpler" })}`,
        "mcp wait_for_agents {}",
        "All of it is done",
      ],
    });
    await call("send", { uid: lead, text: "do both" });
    await has(lead, "All of it is done", 9000);
    const got = (await items(lead)).filter((i) => i.k === "tool");
    expect(got.map((i) => i.out).join("\n")).toContain("Started a2");
    await until(() => kids(lead).length === 2);
    const [a, b] = kids(lead);
    expect([a.nick, a.account, a.title, b.nick, b.account, b.title]).toEqual([
      "a1",
      "claude-1",
      "Numbers",
      "a2",
      "gemini-antigravity",
      "Simpler",
    ]);
    expect([a.lead, b.lead]).toEqual([lead, lead]);
    expect(last(".claude").args.join(" ")).toContain("--model opus --effort high");
    expect(got.map((i) => i.kind)).toEqual(["agent", "agent", "agent", "agent"]);
    expect(got[1]).toMatchObject({ title: "Numbers", detail: "claude-1, opus, high" });
    expect(got[3].out).toContain('a1 "Numbers" (Claude 1');
    expect(got[3].out).toContain("check the numbers"); // the scripted agent repeats its task
    expect(got[3].out).toContain('a2 "Simpler" (Antigravity');
    // The agent knows for whom it works; the owner sees who wrote it.
    const first = (await items(a.uid)).find((i) => i.k === "user").text;
    expect(first).toStartWith("[Baton: from Claude 2 that leads this work]\n\ncheck the numbers");
    expect(first).toContain("The user can see this session and may write to you");
    // An account at its limit is refused, with the time at which that ends.
    expect(await go(lead, { agent: "Codex", task: "t" })).toMatch(/Codex cannot take this now: at its limit until \w+ \d\d:\d\d/);
    // Which time that is depends on the window that is used up: an empty 5-hour window is back long before the week ends.
    const file = join(home, "Library/Application Support/AIQuotaBar/openai-rate-limits.json"),
      was = readFileSync(file, "utf8"),
      // In the clock of the Mac, which the core of the tests keeps: this process has UTC, or what TZ says.
      day = (t: string) =>
        Bun.spawnSync(["date", "-r", `${Math.floor(+new Date(t) / 1000)}`, "+%a %H:%M"], { env: { LC_ALL: "C", PATH: "/bin" } })
          .stdout.toString()
          .trim(),
      q = JSON.parse(was);
    for (const [five, week, back] of [
      [100, 32, q.primary.resetsAt],
      [40, 100, q.secondary.resetsAt],
      [100, 100, q.secondary.resetsAt],
    ]) {
      q.primary.usedPercent = five;
      q.secondary.usedPercent = week;
      writeFileSync(file, JSON.stringify({ ...q, capturedAt: new Date(Date.now() + 500).toISOString() }));
      await call("refreshQuota");
      expect(await go(lead, { agent: "Codex", task: "t" })).toContain(`at its limit until ${day(back)}`);
    }
    writeFileSync(file, was);
    // Its end is reported to the lead, not to the owner.
    expect(events.some((e) => e.t === "notify" && [a.uid, b.uid].includes(e.uid) && e.kind === "done")).toBe(false);
    expect(await ask(lead, "agents")).toContain("finished, you have its answer");
    expect(await ask(lead, "wait_for_agents")).toContain("you have all their answers");
  }, 20000);

  test("an agent never may more than its lead, and never works without any question", async () => {
    await call("prefs", { defaults: { "claude-1": { access: "full" }, "claude-2": { access: "auto" } } });
    const level = async (lead: any, x: any = {}) => {
      const u = await session("claude-2", lead);
      expect(await go(u, { agent: "claude-1", task: "t", ...x })).toContain("Started a1");
      const k = await kid(u);
      return [k.access, !!k.readOnly];
    };
    expect(await level({ access: "ask" })).toEqual(["ask", false]);
    expect(await level({ access: "edits" })).toEqual(["edits", false]);
    expect(await level({ access: "full", confirm: [] })).toEqual(["auto", false]);
    expect((await level({ access: "auto" }, { read_only: true }))[1]).toBe(true);
    expect((await level({ access: "plan" }))[1]).toBe(true);
    // Antigravity cannot be kept from writing, it only asks. So it gets no more than a lead that may only look.
    expect(await level({ access: "plan" }, { agent: "gemini-antigravity" })).toEqual(["plan", true]);
    await call("prefs", { defaults: {} });
  }, 30000);

  test("an agent asks nobody about what its lead may do without a question, also one that only reads", async () => {
    // Codex has something left for once.
    const file = join(home, "Library/Application Support/AIQuotaBar/openai-rate-limits.json"),
      was = readFileSync(file, "utf8"),
      q = JSON.parse(was);
    q.primary.usedPercent = q.secondary.usedPercent = 5;
    writeFileSync(file, JSON.stringify({ ...q, capturedAt: new Date(Date.now() + 1000).toISOString() }));
    await call("refreshQuota");
    const rights = async (access: string, x: any = {}) => {
      const u = await session("claude-2", { access });
      expect(await go(u, { agent: "openai-plus", task: "t", ...x })).toContain("Started a1");
      const k = await kid(u);
      return [k.access, codexLog(home).split("\n").find((l) => l.startsWith(`rights ${k.id} `))?.split(" ").slice(2).join(" ")]; // prettier-ignore
    };
    // No level is set for Codex here, so it is that of the lead. It never writes when it only reads, whoever decides about the rest.
    expect(await rights("auto")).toEqual(["auto", "workspace-write on-request auto_review"]);
    expect(await rights("auto", { read_only: true })).toEqual(["auto", "read-only on-request auto_review"]);
    expect(await rights("edits", { read_only: true })).toEqual(["plan", "read-only on-request user"]);
    expect(await rights("ask")).toEqual(["ask", "workspace-write untrusted user"]);
    // A lower one that the owner has set for the account holds.
    await call("prefs", { defaults: { "openai-plus": { access: "ask" } } });
    expect(await rights("auto")).toEqual(["ask", "workspace-write untrusted user"]);
    expect(await rights("auto", { read_only: true })).toEqual(["plan", "read-only on-request user"]);
    await call("prefs", { defaults: {} });
    writeFileSync(file, JSON.stringify({ ...JSON.parse(was), capturedAt: new Date(Date.now() + 2000).toISOString() }));
    await call("refreshQuota");
  }, 30000);

  test("one that works for another starts none itself, and a reviewer gets no tools", async () => {
    const u = await session("claude-2");
    await go(u, { agent: "claude-1", task: "t" });
    const k = await kid(u);
    await idle(k.uid);
    expect(await go(k.uid, { agent: "claude-2", task: "t" })).toContain("You work for another agent yourself");
    expect(await ask(k.uid, "tell_user", { title: "x", text: "y" })).toContain("Your report goes to the agent you work for");
    const r = await call("crosscheck", { uid: u, account: "claude-1" });
    await idle(r);
    expect(last(".claude").args).not.toContain("--mcp-config");
  }, 20000);

  test("refusals say why: unknown names, a folder that is closed to an account, too many at a time", async () => {
    const u = await session("claude-2");
    expect(await go(u, { agent: "gpt", task: "t" })).toContain('There is no agent "gpt"');
    expect(await go(u, { agent: "claude-1", task: "t", model: "gpt-9" })).toContain('has no model "gpt-9". It has: default, opus');
    expect(await go(u, { agent: "claude-1", task: "t", model: "opus", effort: "max" })).toContain('no effort "max". It has: low, high');
    expect(await go(u, { agent: "claude-1", task: "t", folder: "/etc" })).toContain("Choose a folder inside");
    expect(await go(u, { agent: "claude-1", task: "t", folder: "x/../../y" })).toContain("There is no folder");
    // Neither ".." nor a link leads out of the lead's own folder.
    symlinkSync(h.wb, join(th, "way-out"));
    for (const folder of ["..", "research/..", "way-out", "way-out/personal-site", "~"]) {
      const said = await go(u, { agent: "claude-1", task: "t", folder });
      if (folder === "research/..") expect(said).toContain("Started a1");
      else expect(said).toContain("Choose a folder inside");
    }
    rmSync(join(th, "way-out"));
    await idle((await kid(u)).uid);
    const cv = await session("claude-2", { cwd: join(h.wb, "personal-site"), confirm: [] });
    expect(await go(cv, { agent: "claude-work", task: "t" })).toContain("Claude Work cannot take this now: not allowed in this folder");
    await call("prefs", { team: { on: true, most: 1 } });
    expect(await go(u, { agent: "claude-1", task: "long" })).toContain("Started a2");
    expect(await go(u, { agent: "claude-1", task: "t" })).toContain("1 of your agents work already");
    expect(await ask(u, "stop_agent", { agent: "a2" })).toContain("a2 is stopped");
    await call("prefs", { team: { on: false, most: 4 } });
    expect(await go(u, { agent: "claude-1", task: "t" })).toContain("switched off");
    await call("prefs", { team: { on: true, most: 4 } });
    expect(kids(u)).toHaveLength(2);
  }, 30000);

  test("the owner's switch for middle models: off nothing is said, on it is advice with a reminder, and nothing is refused", async () => {
    const read = async (u: string) => {
      const said = await ask(u, "agents"), // its key is written down with every call
        r = await fetch(`http://127.0.0.1:${portOf()}/mcp`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${readFileSync(join(home, ".claude-secondary/key.txt"), "utf8")}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
        });
      return [((await r.json()) as any).result.instructions as string, said];
    };
    writeFileSync(join(home, "with-sonnet"), "");
    await call("caps", { account: "claude-1", force: true });
    expect((await call("boot")).prefs.team.mid).toBeFalsy();
    const u = await session("claude-2");
    for (const t of await read(u)) expect(t).not.toMatch(/MID-TIER|mid-tier/);
    expect((await read(u))[0]).toContain("A strong model with high effort for hard reasoning");
    expect(await go(u, { agent: "claude-1", task: "t", model: "opus" })).not.toContain("mid-tier");
    await call("prefs", { team: { on: true, most: 4, mid: true } });
    const [intro, who] = await read(u);
    for (const t of [intro, who]) expect(t).toContain("THE USER WANTS MID-TIER MODELS FOR YOUR AGENTS: Sonnet, Sol or Neon.");
    expect(intro).not.toContain("A strong model with high effort for hard reasoning");
    expect(who).toContain("sonnet = Sonnet 5.6 (mid-tier, take this one)");
    const high = await go(u, { agent: "claude-1", task: "t", model: "opus" });
    expect(high).toContain("Started a2");
    expect(high).toContain("tell the user in one sentence");
    expect(await go(u, { agent: "claude-1", task: "t" })).toContain("tell the user in one sentence"); // the default of the account
    expect(await go(u, { agent: "claude-1", task: "t", model: "sonnet" })).not.toContain("tell the user in one sentence");
    await call("prefs", { team: { on: true, most: 4 } });
    rmSync(join(home, "with-sonnet"));
    await call("caps", { account: "claude-1", force: true });
  }, 30000);

  test("several asked for in the same moment have names of their own, and the limit holds for them too", async () => {
    await call("prefs", { team: { on: true, most: 3 } });
    const u = await session("claude-2"),
      one = (agent: string, n: number) => `start_agent ${JSON.stringify({ agent, task: `long ${n}`, name: `Part ${n}` })}`;
    await call("send", {
      uid: u,
      text: `mcps ${[one("claude-1", 1), one("claude-2", 2), one("claude-1", 3), one("claude-1", 4), one("claude-1", 5)].join("\n")}`,
    });
    let said = "";
    for (let i = 0; i < 200 && !said.includes("work already"); i++) {
      await Bun.sleep(50);
      said = await text(u);
    }
    expect(said.match(/Started a\d/g)?.sort()).toEqual(["Started a1", "Started a2", "Started a3"]);
    expect(said.match(/3 of your agents work already/g)).toHaveLength(2);
    await until(() => kids(u).length > 2); // the list comes a moment after the answers
    expect(kids(u).map((k) => k.nick)).toEqual(["a1", "a2", "a3"]);
    for (const k of kids(u)) await call("interrupt", { uid: k.uid });
    await call("prefs", { team: { on: true, most: 4 } });
  }, 30000);

  test("what is left for the owner is not given away", async () => {
    await call("prefs", { reserve: { "openai-plus": { week: 90, five: 0 } } });
    const u = await session("claude-2");
    expect(await ask(u, "agents")).toMatch(/openai-plus \(Codex\): not now, (what is left is kept for the user|at its limit)/);
    expect(await go(u, { agent: "openai-plus", task: "t" })).toContain("Codex cannot take this now");
    await call("prefs", { reserve: {} });
  });
});

describe("without waiting", () => {
  test("a lead that has ended its turn is woken once, with all answers", async () => {
    const u = await session("claude-2");
    story({
      "start and leave": [
        `mcp start_agent ${JSON.stringify({ agent: "claude-1", task: "first part", name: "One" })}`,
        `mcp start_agent ${JSON.stringify({ agent: "claude-1", task: "second part", name: "Two" })}`,
        "I will report when they are done",
      ],
    });
    await call("send", { uid: u, text: "start and leave" });
    const woke = () => items(u).then((l) => l.filter((i) => i.k === "user" && i.text.startsWith("[Baton: your agent")));
    for (let i = 0; i < 200 && !(await woke()).length; i++) await Bun.sleep(40);
    const [w] = await woke();
    expect(w.text).toStartWith("[Baton: your agents have finished]");
    expect(w.text).toContain('a1 "One"');
    expect(w.text).toContain('a2 "Two"');
    await Bun.sleep(700);
    expect(await woke()).toHaveLength(1);
  }, 20000);

  test("a message to an agent gives it more work, and its new answer comes back too", async () => {
    const u = await session("claude-2");
    await go(u, { agent: "claude-1", task: "part" });
    expect(await ask(u, "wait_for_agents", { agents: ["a1"] })).toContain("part");
    expect(await ask(u, "message_agent", { agent: "a1", text: "and the rest" })).toContain("a1 has it and works on it");
    expect(await ask(u, "wait_for_agents", { any: true })).toContain("and the rest");
    expect(await ask(u, "message_agent", { agent: "a7", text: "x" })).toContain('You have no agent "a7". You have: a1.');
  }, 20000);

  test("the owner is first: writing to the lead ends its waiting, and its agents go on", async () => {
    const u = await session("claude-2");
    await go(u, { agent: "claude-1", task: "long" });
    const k = await kid(u);
    await call("send", { uid: u, text: "mcp wait_for_agents {}" });
    await until(() => S.get(u)?.status === "working");
    await Bun.sleep(300);
    await call("send", { uid: u, text: "what is going on?" });
    await has(u, "You said what is going on?", 5000);
    const w = (await items(u)).filter((i) => i.k === "tool").at(-1);
    expect(w.out).toStartWith("The user has written to you.");
    expect(w.out).toContain("Still at work: a1");
    expect(S.get(k.uid).status).toBe("working");
    await call("interrupt", { uid: k.uid });
  }, 20000);

  test("Stop on the lead stops its agents, and nothing wakes it", async () => {
    const u = await session("claude-2");
    await go(u, { agent: "claude-1", task: "long" });
    const k = await kid(u);
    await until(() => S.get(k.uid)?.status === "working");
    await call("interrupt", { uid: u });
    await idle(k.uid);
    await Bun.sleep(600);
    expect((await items(u)).some((i) => i.k === "user" && i.text.startsWith("[Baton"))).toBe(false);
    await call("archive", { uid: u, v: true });
    await until(() => S.get(k.uid)?.archived);
  }, 20000);

  test("a copy of its own: the lead hears where the work lies", async () => {
    const git = (...a: string[]) =>
      Bun.spawnSync(["git", "-C", th, ...a], { env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } });
    git("init", "-q", "-b", "main");
    // Without a name of its own Git asks what this computer is called for every line of its logs, and that can take seconds.
    git("config", "user.name", "t");
    git("config", "user.email", "t@example.org");
    git("commit", "-q", "--allow-empty", "-m", "start");
    const u = await session("claude-2"),
      r = await go(u, { agent: "claude-1", task: "change it", separate_copy: true }),
      k = await kid(u);
    expect(k.cwd).toContain("/worktrees/");
    expect(existsSync(k.cwd)).toBe(true);
    expect(r).toContain(`It works in its own copy: ${k.cwd}`);
    expect(await ask(u, "wait_for_agents")).toContain("change it");
  }, 20000);
});

test("an agent can tell the owner something: on the Now page, and not without end", async () => {
  const u = await session("claude-2");
  expect(await ask(u, "tell_user", { title: "The run is done", text: "It converged at step 400." })).toContain("No phone could be reached");
  const n = (await call("boot")).notices;
  expect(n[0]).toMatchObject({ title: "The run is done", body: "It converged at step 400.", uid: u });
  expect(n[0].who).toStartWith("Claude 2, ");
  for (let i = 0; i < 5; i++) await ask(u, "tell_user", { title: "t", text: "x" });
  expect(await ask(u, "tell_user", { title: "t", text: "x" })).toContain("six messages within an hour");
  await call("noticeAway", { id: n[0].id });
  expect((await call("boot")).notices.some((x: any) => x.id === n[0].id)).toBe(false);
  await call("noticeAway", {});
  expect((await call("boot")).notices).toEqual([]);
  expect(existsSync(sink) ? readFileSync(sink, "utf8") : "").toBe("");
}, 20000);
test("the last answer of a session without agents is untouched by all this", async () => {
  const u = await start("claude-1", "plain");
  await has(u, "You said plain");
  expect(await text(u)).toBe("You said plain");
});
