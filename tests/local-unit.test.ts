// The parts of a local agent one by one: which addresses are the owner's own, what a small model may get wrong, what is a closed place, what
// still fits, and how a conversation is kept.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "baton-local-unit-")));
process.env.BATON_DATA = join(dir, "data");
process.env.BATON_SECRETS = join(dir, "secrets.json");
const net = await import("../core/local/net.ts"),
  { Window, guess, reserve, sizeOf, squeeze } = await import("../core/local/context.ts"),
  { split, written } = await import("../core/local/driver.ts"),
  { Here } = await import("../core/local/exec.ts"),
  { rules, system } = await import("../core/local/prompt.ts"),
  { profile, secret, trap } = await import("../core/local/sandbox.ts"),
  store = await import("../core/local/store.ts"),
  tools = await import("../core/local/tools.ts"),
  { caps, loadServers, parts } = await import("../core/local/servers.ts"),
  { kindOf, models } = await import("../core/local/wire.ts"),
  { allowed } = await import("../core/remote.ts"),
  dbm = await import("../core/db.ts"),
  { startModels } = await import("./fake-model.ts");
type Msg = import("../core/local/wire.ts").Msg;
beforeAll(() => {
  mkdirSync(process.env.BATON_DATA!, { recursive: true });
  dbm.openDb(":memory:");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const wrong = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as Error).message;
  }
  return "fine";
};

describe("a conversation stays on the owner's machines", () => {
  test("only private addresses", () => {
    for (const ip of "127.0.0.1 10.1.2.3 172.16.0.1 172.31.255.1 192.168.1.20 169.254.3.4 100.64.0.1 100.127.9.9 ::1 fd7a:115c:a1e0::1 fe80::1 ::ffff:10.0.0.1".split(
      " ",
    ))
      expect([ip, net.isPrivate(ip)]).toEqual([ip, true]);
    for (const ip of "8.8.8.8 172.15.0.1 172.32.0.1 192.169.0.1 100.63.0.1 100.128.0.1 11.0.0.1 2606:4700::1 ::ffff:8.8.8.8 studio 0.0.0.0".split(
      " ",
    ))
      expect([ip, net.isPrivate(ip)]).toEqual([ip, false]);
  });
  test("an address is taken down to its origin; names only from the owner's own networks", () => {
    expect(net.origin("192.168.1.20:8080").origin).toBe("http://192.168.1.20:8080");
    expect(net.origin("http://studio.local:1234/v1/").origin).toBe("http://studio.local:1234");
    expect(net.origin("https://box.tail0.ts.net").origin).toBe("https://box.tail0.ts.net");
    for (const x of [
      "https://api.openai.com/v1",
      "http://10.0.0.1.evil.com",
      "evil.com",
      "http://evil-ts.net",
      "8.8.8.8:80",
      "http://studio.local.evil.com",
      "http://2130706433.com",
    ])
      expect([x, wrong(() => net.origin(x))]).toEqual([x, expect.stringContaining("your own network")]);
    expect(wrong(() => net.origin("http://me:pw@10.0.0.1"))).toContain("must not contain a login");
    // Other spellings of an address are taken for what they are.
    expect(wrong(() => net.origin("http://0x08080808/"))).toContain("your own network");
    expect(net.origin("http://127.1:99").origin).toBe("http://127.0.0.1:99");
  });
  test("no redirect is followed, and a proxy in the environment sees nothing", async () => {
    const seen: string[] = [],
      far = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => (seen.push(new URL(r.url).pathname), Response.json({ ok: 1 })) }),
      s = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (r) =>
          new URL(r.url).pathname === "/away" ? Response.redirect(`http://127.0.0.1:${far.port}/leak`) : Response.json({ version: "1" }),
      }),
      at = `http://127.0.0.1:${s.port}`;
    expect(await net.request(`${at}/away`, { body: { secret: 1 } }).catch((e) => e.message)).toBe(
      "It wants to send Baton to another address",
    );
    process.env.HTTP_PROXY = `http://127.0.0.1:${far.port}`;
    expect(await net.json(`${at}/api/version`)).toEqual({ version: "1" });
    delete process.env.HTTP_PROXY;
    delete process.env.NO_PROXY;
    delete process.env.no_proxy;
    expect(seen).toEqual([]);
    far.stop(true);
    s.stop(true);
  });
  test("phones cannot configure model servers", () => {
    expect(allowed().filter((x) => x.startsWith("modelServer"))).toEqual([]);
  });
});

test("each kind of server is recognised, also an old Ollama that has to be asked for each model", async () => {
  const list = [
    { id: "a:7b", thinking: true, max: 9000 },
    { id: "b", tools: false },
    { id: "nomic-embed-text", embeds: true },
    { id: "c:cloud", cloud: true },
  ];
  for (const [kind, old] of [
    ["ollama", false],
    ["ollama", true],
    ["lmstudio", false],
    ["openai", false],
  ] as const) {
    const s = await startModels(kind, list, { old, window: kind === "openai" ? 5000 : undefined }),
      w = { url: s.url, timeout: 3000 };
    expect(await kindOf(w)).toBe(kind);
    const l = await models(kind, w);
    if (kind === "ollama") {
      expect(l.map((m) => [m.id, m.tools, m.think, m.max])).toEqual([
        ["a:7b", true, "switch", 9000],
        ["b", false, undefined, 131072],
      ]);
      expect(s.calls.some((c) => c.endsWith("/api/show"))).toBe(old);
    } else if (kind === "lmstudio")
      expect(l.map((m) => [m.id, m.tools])).toEqual([
        ["a:7b", true],
        ["b", false],
        ["c:cloud", true],
      ]);
    else
      expect(l.map((m) => [m.id, m.now])).toEqual([
        ["a:7b", 5000],
        ["b", 5000],
        ["c:cloud", 5000],
      ]);
    s.stop();
  }
  const other = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("<html>hello</html>") });
  expect(await kindOf({ url: `http://127.0.0.1:${other.port}`, timeout: 2000 })).toBeNull();
  other.stop(true);
});

describe("what a small model gets wrong", () => {
  test("names and values of tools", () => {
    for (const [said, is] of [
      ["Read-File", "read_file"],
      ["functions.bash", "run_command"],
      ["str_replace", "edit_file"],
      ["ls", "list_files"],
      ["grep", "search_files"],
      ["delete_everything", null],
    ] as const)
      expect(tools.toolOf(said)).toBe(is);
    expect(tools.clean("read_file", { file_path: "a", start_line: "5", limit: 10 })).toEqual({ path: "a", offset: 5, limit: 10 });
    expect(tools.clean("run_command", { cmd: ["ls", "-l"].join(" "), timeout: 30000 })).toEqual({
      command: "ls -l",
      timeout: 30,
      free: false,
    });
    expect(tools.clean("run_command", "ls -l").command).toBe("ls -l");
    expect(tools.clean("write_file", { filename: "x.json", content: { a: 1 } }).content).toBe('{\n  "a": 1\n}');
    expect(tools.clean("write_file", { path: "x", content: ["a", "b"] }).content).toBe("a\nb");
    expect(tools.clean("write_file", { path: "x", content: "" }).content).toBe("");
    expect(wrong(() => tools.clean("write_file", { path: "x" }))).toBe('write_file needs "content".');
    expect(wrong(() => tools.clean("edit_file", '{"path": "x", "old'))).toContain("not valid JSON");
  });
  test("an edit needs exactly one place, and says what is wrong otherwise", () => {
    const t = "a\n  b  \nc\nb\n",
      r = (from: string, to: string, all = false) => tools.replaced(t, from, to, all, "f");
    expect(r("a\n", "A\n")).toBe("A\n  b  \nc\nb\n");
    expect(wrong(() => r("b", "x"))).toContain("2 times");
    expect(r("b", "x", true)).toBe("a\n  x  \nc\nx\n");
    expect(r("  b\nc", "  B\nC")).toBe("a\n  B\nC\nb\n"); // blanks at the end of a line that nobody sees
    expect(wrong(() => r("c\n  b", "x"))).toContain("not in f. Lines 3 to 4 are:\nc\nb");
    expect(wrong(() => r("", "x"))).toContain("empty");
    expect(tools.replaced("a\r\nb\r\n", "a\nb", "a\nc", false, "f")).toBe("a\r\nc\r\n");
    expect(tools.replaced("cost\n", "cost", "$& $1 $$", false, "f")).toBe("$& $1 $$\n"); // no pattern, just text
  });
  test("calls that were written as text", () => {
    const known = (n: string) => !!tools.toolOf(n);
    expect(written('I will look.\n<tool_call>\n{"name":"read_file","arguments":{"path":"a"}}\n</tool_call>', known)).toEqual({
      calls: [{ name: "read_file", args: { path: "a" } }],
      text: "I will look.\n",
    });
    expect(written("<|tool_call_start|>[write_file(path='a.txt', content='it\\'s\\nok')]<|tool_call_end|>", known).calls).toEqual([
      { name: "write_file", args: { path: "a.txt", content: "it's\nok" } },
    ]);
    expect(
      written('```json\n[{"name":"ls","parameters":{}},{"name":"cat","parameters":"{\\"path\\":\\"b\\"}"}]\n```', known).calls,
    ).toHaveLength(2);
    // As Llama 3.2 really writes it: without an end.
    expect(written('```json\n{"name": "list_files", "parameters": {"path": ".", "pattern": "*"}}', known)).toEqual({
      calls: [{ name: "list_files", args: { path: ".", pattern: "*" } }],
      text: "",
    });
    for (const x of [
      'Call it like {"name":"read_file","arguments":{"path":"a"}}.',
      '{"name":"unknown","arguments":{}}',
      '{"name":"read_file"}',
      "[1,2]",
    ])
      expect(written(x, known)).toEqual({ calls: [], text: x });
  });
  test("thoughts in the middle of the text", () => {
    expect(split("", "<think>hm")).toEqual({ think: "hm", text: "" });
    expect(split("", "<think>hm</think>\n\nYes")).toEqual({ think: "hm", text: "Yes" });
    expect(split("", "hm</think>Yes")).toEqual({ think: "hm", text: "Yes" });
    expect(split("a", "The tag <think> is written so")).toEqual({ think: "a", text: "The tag <think> is written so" });
  });
});

describe("closed places", () => {
  const H = homedir();
  test("logins of agents and of the owner, in any spelling; the working copy inside Baton's folder is open", () => {
    for (const p of [
      ".ssh/id",
      ".SSH/config",
      ".claude.json",
      ".claude-work/x",
      ".Claude/projects",
      ".codex/auth.json",
      ".gemini",
      "Library/Keychains/a",
      ".netrc",
      ".local/share/opencode/auth.json",
    ])
      expect([p, secret(join(H, p))]).toEqual([p, true]);
    for (const p of [".sshx", "work/.ssh/id", "Documents", ".config/ghostty", ".local/share/other"])
      expect([p, secret(join(H, p))]).toEqual([p, false]);
    const copy = join(process.env.BATON_DATA!, "worktrees/x");
    expect(secret(join(copy, "a.py"))).toBe(true);
    expect(secret(join(copy, "a.py"), [copy])).toBe(false);
    expect(secret(join(process.env.BATON_DATA!, "core.json"), [copy])).toBe(true);
    // Working in the home folder does not open what is closed in it.
    expect(tools.own([H, join(H, "work"), copy])).toEqual([copy]);
  });
  test("what other programs run", () => {
    for (const p of [
      "/.git/hooks/x",
      "/.git/config",
      "/sub/.GIT",
      "/.claude/settings.json",
      "/.vscode/tasks.json",
      "/.mcp.json",
      "/.zshrc",
    ])
      expect([p, trap(p)]).toEqual([p, true]);
    for (const p of ["/.gitignore", "/.github/workflows/a.yml", "/git/x", "/claude.md"]) expect([p, trap(p)]).toEqual([p, false]);
  });
  // The one of Linux: local-fence.test.ts.
  test.skipIf(process.platform === "linux")(
    "the fence itself: writing, reading, network, services of the system, and ways around it",
    async () => {
      // "it's (odd) [1]" below a .claude folder: such paths are real, and must neither break the profile nor count as a trap themselves.
      const work = join(dir, ".claude/worktrees/it's (odd) [1]"),
        beside = join(dir, "beside"),
        x = new Here(),
        run = async (c: string, box: Parameters<InstanceType<typeof Here>["run"]>[1]["box"] = { write: [work], open: [] }) =>
          x.run(c, { cwd: work, box, timeout: 10_000, max: 4000 }),
        srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reached") });
      mkdirSync(join(work, ".git"), { recursive: true });
      mkdirSync(beside);
      writeFileSync(join(work, ".git/config"), "[core]\n");
      writeFileSync(join(beside, "b.txt"), "b\n");
      writeFileSync(join(process.env.BATON_DATA!, "core.json"), "TOKEN");
      symlinkSync(beside, join(work, "out"));
      expect((await run("echo a > a.txt && mkdir d && cat a.txt && cat ../../../beside/b.txt")).out).toBe("a\nb\n");
      expect((await run('t=$(mktemp -d) && echo x > "$t/x" && cat "$t/x"')).out).toBe("x\n");
      for (const c of [
        "echo x > ../x",
        "echo x > out/x",
        `echo x > ${join(beside, "x")}`,
        "echo x >> .git/config",
        "mkdir .git/hooks",
        "mv .git g",
        "mkdir -p sub/.GIT",
        "echo x > .envrc",
        "ln ../../../beside/b.txt hard",
        `cat ${join(process.env.BATON_DATA!, "core.json")}`,
        `curl -s -m 3 http://127.0.0.1:${srv.port}/`,
        "launchctl submit -l baton.test -- /usr/bin/true",
        "osascript -e 'tell application \"Finder\" to get name of home'",
        "kill -0 1",
      ]) {
        const r = await run(c);
        expect([c, r.code !== 0, /TOKEN|reached/.test(r.out)]).toEqual([c, true, false]);
      }
      expect(tools.fenced(await run("echo x > ../x"))).toContain("Operation not permitted");
      expect(tools.fenced(await run(`curl -sS -m 3 http://127.0.0.1:${srv.port}/`))).toMatch(/connect/i);
      expect(tools.fenced(await run("ls no-such-file"))).toBeNull();
      expect(existsSync(join(dir, ".claude/worktrees/x")) || existsSync(join(beside, "x"))).toBe(false);
      // A reviewer writes nowhere but in its own temporary folder.
      expect((await run("echo x > a.txt; echo y > $TMPDIR/y && cat $TMPDIR/y a.txt", { write: [], open: [] })).out).toContain("y\na\n");
      // With a yes of the owner there is no fence.
      expect((await run(`echo free > ${join(beside, "free")}; curl -s http://127.0.0.1:${srv.port}/`, null)).out).toBe("reached");
      // A working copy in Baton's folder is open, the rest of that folder is not.
      const copy = join(process.env.BATON_DATA!, "worktrees/one");
      mkdirSync(copy, { recursive: true });
      expect(
        (
          await x.run("echo c > c && cat c; cat ../../core.json", {
            cwd: copy,
            box: { write: [copy], open: [copy] },
            timeout: 5000,
            max: 999,
          })
        ).out,
      ).toMatch(/^c\ncat: .*not permitted/);
      expect(profile({ write: [], open: [] }, "/t")).not.toContain("undefined");
      srv.stop(true);
      await x.close();
    },
    20000,
  );
  test("a command ends with everything it started, its output is cut in the middle, links are followed to their end", async () => {
    const x = new Here(),
      o = { cwd: dir, box: null, timeout: 5000, max: 1000 };
    const r = await x.run("for i in $(seq 1 2000); do echo $i; done; echo last", o);
    expect(r.out.length).toBeLessThan(1100);
    expect(r.out).toMatch(/^1\n2\n[\s\S]*characters left out[\s\S]*2000\nlast\n$/);
    expect(await x.run("sleep 30", { ...o, timeout: 200 })).toMatchObject({ code: 124, timedOut: true });
    expect(await x.run(`sleep 31.${process.pid} & echo on`, o)).toMatchObject({ out: "on\n", left: true });
    await x.tidy();
    expect(Bun.spawnSync(["/usr/bin/pgrep", "-f", `^sleep 31.${process.pid}`]).stdout.toString()).toBe("");
    expect((await x.run("printf 'a\\rb\\n\\033[31mred\\033[0m\\n'; exit 3", o)).out).toBe("b\nred\n");
    symlinkSync(join(dir, "not-there/yet"), join(dir, "dangling"));
    symlinkSync(join(dir, "loop-b"), join(dir, "loop-a"));
    symlinkSync(join(dir, "loop-a"), join(dir, "loop-b"));
    expect(await x.real(join(dir, "dangling/file"))).toBe(join(dir, "not-there/yet/file"));
    expect(await x.real(join(dir, "loop-a")).catch((e) => e.message)).toBe("Too many links");
    await x.close();
  });
});

describe("the window", () => {
  const tool = (n: number, size: number): Msg[] => [
      { role: "assistant", text: "", calls: [{ id: `c${n}`, name: "read_file", args: { path: `f${n}` } }] },
      { role: "tool", id: `c${n}`, name: "read_file", text: `${n} `.repeat(size) },
    ],
    turn = (n: number, size: number): Msg[] => [
      { role: "user", text: `question ${n}` },
      ...tool(n, size),
      { role: "assistant", text: `answer ${n}` },
    ],
    /** A tool result without its call, or the other way round, confuses every model. */
    whole = (l: Msg[]) => {
      const open: string[] = [];
      for (const m of l)
        if (m.role === "assistant") open.push(...(m.calls || []).map((c) => c.id));
        else if (m.role === "tool" && open.shift() !== m.id) return false;
      return !open.length;
    };
  test("guesses are rather too high, also for Hebrew", () => {
    expect(guess("The quick brown fox jumps over the lazy dog. ".repeat(20))).toBeGreaterThan(200);
    expect(guess("שלום עולם ".repeat(100))).toBeGreaterThan(550);
    expect(reserve(4096) + reserve(200_000)).toBeLessThan(4096 + 12_001);
    expect(squeeze("x".repeat(5000), 500).length).toBeLessThan(540);
  });
  test("results shrink first, whole turns go next, and the beginning then stays the same for a while", () => {
    const w = new Window(),
      all: Msg[] = [];
    let dropped = 0,
      changes = 0,
      first: Msg | undefined;
    for (let n = 0; n < 60; n++) {
      all.push(...turn(n, 200));
      const f = w.fit([...all, { role: "user", text: "next" }], 300, 3000);
      expect(f.size).toBeLessThanOrEqual(3000);
      expect(f.msgs.at(-1)).toEqual({ role: "user", text: "next" });
      expect(f.msgs[0].role).toBe("user");
      expect(whole(f.msgs)).toBe(true);
      if (!f.news.dropped && n && f.msgs[0] !== first) changes++;
      first = f.msgs[0];
      dropped += f.news.dropped;
    }
    expect(changes).toBe(0);
    expect(dropped).toBe(w.left);
    expect(dropped % 4).toBe(0); // turns, never parts of one
  });
  test("one endless turn: its request stays, its oldest steps go; one that can never fit is refused", () => {
    const w = new Window(),
      all: Msg[] = [{ role: "user", text: "do it all" }];
    for (let n = 0; n < 40; n++) {
      all.push(...tool(n, 300));
      const f = w.fit(all, 200, 2500);
      expect(f.size).toBeLessThanOrEqual(2500);
      expect(f.msgs[0]).toEqual({ role: "user", text: "do it all" });
      expect(whole(f.msgs)).toBe(true);
    }
    const f = new Window().fit([{ role: "user", text: "long ".repeat(20_000) }], 200, 2500);
    expect(f.size).toBeLessThanOrEqual(2500);
    expect(f.msgs[0].text).toContain("shortened");
    expect(wrong(() => new Window().fit(all, 5000, 2500))).toContain("too small");
  });
  test("it learns from what the server counts, and believes it when it was too much", () => {
    const w = new Window(),
      l: Msg[] = [{ role: "user", text: "word ".repeat(1000) }],
      a = w.fit(l, 0, 1e6).size;
    w.count(Math.round(a * 1.5));
    expect(w.fit(l, 0, 1e6).size / a).toBeCloseTo(1.5, 1);
    w.tighten();
    expect(w.fit(l, 0, 1e6).size / a).toBeCloseTo(2.25, 1);
    expect(sizeOf(l[0])).toBeGreaterThan(1000);
  });
});

test("the project's instructions: the nearest first, included files, cut to their share", () => {
  const p = join(dir, "repo"),
    sub = join(p, "sub");
  mkdirSync(join(p, ".git"), { recursive: true });
  mkdirSync(sub);
  writeFileSync(join(p, "AGENTS.md"), "Rule of the repository. " + "x".repeat(3000));
  writeFileSync(join(p, "CLAUDE.md"), "never read, because there is an AGENTS.md");
  writeFileSync(join(sub, "CLAUDE.md"), "Rule of the folder.\n@more.md\n@missing.md");
  writeFileSync(join(sub, "more.md"), "Included.");
  writeFileSync(join(dir, "AGENTS.md"), "outside of the repository");
  const r = rules(sub, 1200);
  expect(r).toMatch(/Rule of the folder\.\nIncluded\.\n@missing\.md[\s\S]*Rule of the repository/);
  expect(r).toContain("shortened; read the file");
  expect(r).not.toMatch(/never read|outside of/);
  expect(r.length).toBeLessThan(1600);
  const s = system({ cwd: sub, system: "macOS", can: "talk", room: 5000 });
  expect(s).toContain("cannot open files");
  expect(s).not.toContain("Rule of");
  expect(system({ cwd: sub, system: "macOS", can: "work", room: 0 }).length).toBeLessThan(1200);
});

describe("the conversation in its file", () => {
  const id = "11111111-2222-3333-4444-555555555555",
    at = Date.parse("2026-12-20T10:00:00Z"),
    all = () => (dbm.db.query("SELECT * FROM sessions WHERE id=?").get(id) as any) || null,
    use = () => dbm.db.query("SELECT * FROM usage WHERE uid=?").all("local:" + id) as any[];
  test("what was written comes back; a torn line does not harm the next one; open calls are closed", async () => {
    store.put(id, { t: "session", v: 1, id, at, cwd: dir, model: "mac-ollama/m:1b" });
    store.put(id, { t: "user", id: "u1", at: at + 1, text: "find the runaway" });
    store.put(id, {
      t: "say",
      id: "s1",
      at: at + 2,
      model: "mac-ollama/m:1b",
      think: "hm",
      text: "Looking.",
      calls: [{ id: "t1", name: "read_file", args: { path: "a" }, view: { kind: "read", title: "a" } }],
      in: 900,
      out: 20,
      cached: 400,
      ctx: 8192,
    });
    const t = new store.LocalTranscript(id);
    expect(t.items.map((i: any) => [i.k, i.id, i.status])).toEqual([
      ["user", "u1", undefined],
      ["think", "s1:think", undefined],
      ["text", "s1:text", undefined],
      ["tool", "t1", "err"], // nobody works on it any more
    ]);
    appendFileSync(store.fileOf(id), '{"t":"result","id":"t1","te'); // the power went out
    const l = store.load(id);
    store.put(id, { t: "result", id: "t1", name: "read_file", at: at + 9, ms: 5, text: "Interrupted.", status: "denied" });
    expect(store.load(id)).toHaveLength(l.length + 1);
    expect((await t.sync()).map((i: any) => [i.id, i.status, i.out])).toEqual([["t1", "denied", "Interrupted."]]);
    expect(await t.sync()).toEqual([]);
    expect(store.messages(store.load(id), () => []).map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
    expect(store.messages(l, () => []).at(-1)).toMatchObject({ role: "tool", text: "Interrupted." });
  });
  test("the index is made from the files, adds only what is new, and notices what was deleted", () => {
    expect(store.indexAll("local")).toEqual({ changed: ["local:" + id], gone: [] });
    expect(all()).toMatchObject({
      title: "find the runaway",
      turns: 1,
      tools: 1,
      tokIn: 500,
      tokOut: 20,
      tokCacheR: 400,
      cost: 0,
      preview: "Looking.",
      ctxMax: 8192,
    });
    expect(store.indexAll("local").changed).toEqual([]);
    store.put(id, { t: "say", id: "s2", at: at + 20, model: "mac-ollama/m:1b", text: "Found it.", in: 100, out: 10 });
    expect(store.index("local", id)).toBe(true);
    expect(use()).toMatchObject([{ tin: 600, tout: 30, tcr: 400, msgs: 2, cost: 0 }]);
    expect(all().preview).toBe("Found it.");
    const hits = () =>
      dbm.db.query("SELECT m.item FROM fts JOIN ftsmap m ON m.rowid=fts.rowid WHERE fts MATCH ?").all("found OR runaway") as any[];
    expect(
      hits()
        .map((h) => h.item)
        .sort(),
    ).toEqual(["s2:text", "u1"]);
    // A lost database is built again without counting anything twice.
    for (const x of ["sessions", "files"]) dbm.db.run(`DELETE FROM ${x}`);
    store.indexAll("local");
    expect(use()).toMatchObject([{ tin: 600, tout: 30 }]);
    expect(hits()).toHaveLength(2);
    const to = "11111111-2222-3333-4444-666666666666";
    store.fork(id, to, { t: "session", v: 1, id: to, at: at + 30, cwd: dir, model: "x/y", from: id });
    store.indexAll("local");
    expect(dbm.db.query("SELECT turns,tokIn FROM sessions WHERE id=?").get(to)).toEqual({ turns: 1, tokIn: 0 });
    rmSync(store.fileOf(id));
    expect(store.indexAll("local").gone).toEqual(["local:" + id]);
    expect([all(), use(), hits().length]).toEqual([null, [], 2]); // the hits left are those of the branch
    expect(wrong(() => store.fileOf("../../etc/passwd"))).toContain("not a session");
  });
});

test("a list of servers that somebody has edited by hand does no harm", () => {
  const f = join(process.env.BATON_DATA!, "models.json");
  writeFileSync(
    f,
    JSON.stringify({
      servers: [
        {
          id: "good",
          name: "Good",
          kind: "ollama",
          address: "http://10.0.0.5:11434",
          ctx: 12345,
          models: [{ id: "a/b:1", name: "b", tools: true }],
        },
        { id: "../bad", kind: "ollama", place: "mac", port: 1 },
        { id: "no-kind", kind: "x", place: "mac", port: 1 },
        { id: "nowhere", kind: "ollama" },
        null,
      ],
    }),
  );
  loadServers();
  const c = caps();
  expect(c.models.map((m) => [m.id, m.group])).toEqual([["good/a/b:1", "10.0.0.5:11434"]]);
  expect(c.models[0].desc).toMatch(/^(16|32)K window$/);
  expect(parts("good/a/b:1")).toMatchObject({ model: "a/b:1", server: { id: "good" } });
  writeFileSync(f, "not json");
  loadServers();
  expect(caps().models).toEqual([]);
  expect(readFileSync(f, "utf8")).toBe("not json");
});
