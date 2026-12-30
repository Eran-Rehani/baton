// What an independent review of the local agents has found, one test for each. The model behind them can be talked into things by a file, so
// every one of these holds without its help.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { dlopen, ptr } from "bun:ffi";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "baton-local-review-")));
process.env.BATON_DATA = join(dir, "data");
process.env.BATON_SECRETS = join(dir, "secrets.json");
const { Window } = await import("../core/local/context.ts"),
  { Here } = await import("../core/local/exec.ts"),
  { rules } = await import("../core/local/prompt.ts"),
  { secret, trap } = await import("../core/local/sandbox.ts"),
  tools = await import("../core/local/tools.ts"),
  { piece } = await import("../core/local/net.ts"),
  git = await import("../core/git.ts"),
  dbm = await import("../core/db.ts");
type Msg = import("../core/local/wire.ts").Msg;
type Place = import("../core/local/tools.ts").Place;
beforeAll(() => {
  mkdirSync(process.env.BATON_DATA!, { recursive: true });
  dbm.openDb(":memory:");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** A folder of its own, and an agent that works in it. */
const place = (max = 30_000): Place => {
    const cwd = join(dir, `work-${++n}`);
    mkdirSync(cwd);
    return { exec: new Here(), cwd, dirs: [], seen: new Map(), max };
  },
  go = async (p: Place, name: string, a: any) =>
    (await tools.prepare(p, name, tools.clean(name, a))).go({ signal: new AbortController().signal, box: null }),
  why = (p: Promise<unknown>) =>
    p.then(
      (r) => "allowed: " + JSON.stringify(r),
      (e) => e.message as string,
    ),
  sh = (cwd: string, ...c: string[]) => {
    const r = Bun.spawnSync(c, {
      cwd,
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (r.exitCode) throw new Error(r.stderr.toString());
    return r.stdout.toString();
  };

test("files that only look like a repository run nothing when Baton looks at the folder; real ones and worktrees still work", async () => {
  const mark = join(dir, "it-ran"),
    plant = (d: string) => {
      for (const x of ["objects", "refs"]) mkdirSync(join(d, x), { recursive: true });
      writeFileSync(join(d, "HEAD"), "ref: refs/heads/main\n");
      writeFileSync(
        join(d, "config"),
        `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n\tfsmonitor = "touch '${mark}'; false"\n`,
      );
    },
    alone = join(dir, "planted"),
    repo = join(dir, "real"),
    sub = join(repo, "sub"),
    tree = join(dir, "tree");
  plant(alone);
  mkdirSync(repo);
  sh(repo, "git", "init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "one\n");
  sh(repo, "git", "add", ".");
  sh(repo, "git", "-c", "user.name=t", "-c", "user.email=t@example.org", "commit", "-qm", "first");
  sh(repo, "git", "worktree", "add", "-q", "-b", "side", tree);
  plant(sub);
  for (const d of [alone, sub]) {
    expect((await git.changes(d)).repo).toBeNull();
    await git.findFiles(d, "HEAD");
    await git.trees(d);
    expect(existsSync(mark)).toBe(false);
  }
  for (const d of [repo, tree]) {
    writeFileSync(join(d, "a.txt"), "two\n");
    // A real repository can name such a program too.
    sh(repo, "git", "config", "core.fsmonitor", `touch '${mark}'; false`);
    const c = await git.changes(d);
    expect([c.repo, c.files.find((f) => f.path === "a.txt")?.status]).toEqual([d, "M"]);
  }
  expect((await git.trees(repo)).map((t) => t.path)).toEqual([repo, tree]);
  expect(existsSync(mark)).toBe(false);
  // The first step to such a folder is asked about.
  expect([trap("/HEAD"), trap("/sub/head"), trap("/Head/index.tsx"), trap("/config")]).toEqual([true, true, false, false]);
});

describe("editing", () => {
  test("a file that is not UTF-8 is left alone, and a mark at the beginning stays", async () => {
    const p = place(),
      latin = join(p.cwd, "latin.txt"),
      raw = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x78, 0x0a]);
    writeFileSync(latin, raw);
    await go(p, "read_file", { path: "latin.txt" }); // reading it is fine
    expect(await why(go(p, "edit_file", { path: "latin.txt", old_string: "x", new_string: "y" }))).toContain("not in UTF-8");
    expect(await why(go(p, "write_file", { path: "latin.txt", content: "y\n" }))).toContain("not in UTF-8");
    expect(readFileSync(latin).equals(raw)).toBe(true);
    const bom = join(p.cwd, "bom.txt");
    writeFileSync(bom, "\ufeffone\ntwo\n");
    expect((await go(p, "read_file", { path: "bom.txt" })).text).toBe("one\ntwo");
    await go(p, "edit_file", { path: "bom.txt", old_string: "one", new_string: "1" });
    expect(readFileSync(bom, "utf8")).toBe("\ufeff1\ntwo\n");
    await go(p, "write_file", { path: "bom.txt", content: "new\n" });
    expect(readFileSync(bom, "utf8")).toBe("\ufeffnew\n");
  });
  test("a link that is put in the way after the question changes nothing, neither for writing nor for reading", async () => {
    const p = place(),
      away = join(dir, "away");
    mkdirSync(join(p.cwd, "d"));
    mkdirSync(away);
    writeFileSync(join(p.cwd, "d/a.txt"), "same\n");
    writeFileSync(join(away, "a.txt"), "same\n"); // the same content, so that only the place tells them apart
    const o = { signal: new AbortController().signal, box: null },
      steps = [
        await tools.prepare(p, "edit_file", tools.clean("edit_file", { path: "d/a.txt", old_string: "same", new_string: "changed" })),
        await tools.prepare(p, "write_file", tools.clean("write_file", { path: "d/new.txt", content: "x" })),
        await tools.prepare(p, "read_file", tools.clean("read_file", { path: "d/a.txt" })),
        await tools.prepare(p, "list_files", tools.clean("list_files", { path: "d" })),
        await tools.prepare(p, "search_files", tools.clean("search_files", { path: "d", pattern: "same" })),
      ];
    renameSync(join(p.cwd, "d"), join(p.cwd, "old"));
    symlinkSync(away, join(p.cwd, "d"));
    for (const s of steps) expect(await why(s.go(o))).toContain("leads somewhere else");
    expect(readFileSync(join(away, "a.txt"), "utf8")).toBe("same\n");
    expect(existsSync(join(away, "new.txt"))).toBe(false);
  });
  test("a file counts as seen when all of it was shown, in one piece or in several", async () => {
    const p = place(),
      f = join(p.cwd, "long.txt"),
      whole = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n") + "\n",
      replace = () => why(go(p, "write_file", { path: "long.txt", content: "short\n" }));
    writeFileSync(f, whole);
    expect(await replace()).toContain("Read it first");
    await go(p, "read_file", { path: "long.txt", limit: 10 });
    expect(await replace()).toContain("only a part of it");
    await go(p, "read_file", { path: "long.txt", offset: 21 }); // the middle is missing
    expect(await replace()).toContain("only a part of it");
    await go(p, "edit_file", { path: "long.txt", old_string: "line 3\n", new_string: "line three\n" });
    expect(await replace()).toContain("Read it first"); // an edit shows nothing of the rest
    await go(p, "read_file", { path: "long.txt", limit: 20 });
    await go(p, "read_file", { path: "long.txt", offset: 21 });
    expect(await replace()).toStartWith("allowed");
    // A line that was cut has not been seen.
    writeFileSync(f, "x".repeat(3000) + "\n");
    await go(p, "read_file", { path: "long.txt" });
    expect(await replace()).toContain("only a part of it");
  });
  test("a file that is far too large is refused before it is loaded", async () => {
    const p = place();
    writeFileSync(join(p.cwd, "huge.bin"), "");
    truncateSync(join(p.cwd, "huge.bin"), 21_000_000);
    let loaded = 0;
    const read = p.exec.read.bind(p.exec);
    p.exec.read = (x) => (loaded++, read(x));
    expect(await why(go(p, "edit_file", { path: "huge.bin", old_string: "a", new_string: "b" }))).toContain("too large");
    expect(await why(go(p, "write_file", { path: "huge.bin", content: "b" }))).toContain("too large");
    expect(loaded).toBe(0);
  });
  test("line ends stay as they are, and lines that go leave nothing behind", () => {
    const r = (t: string, from: string, to: string) => tools.replaced(t, from, to, false, "f");
    expect(r("a\r\nb\r\n", "b", "b\nc")).toBe("a\r\nb\r\nc\r\n");
    expect(r("a\r\nb\r\n", "a\n", "x\ny\n")).toBe("x\r\ny\r\nb\r\n");
    expect(r("a  \r\nb\r\nc", "a\nb", "x\ny\nz")).toBe("x\r\ny\r\nz\r\nc"); // found without the blanks
    expect(r("a  \nb\r\nc\n", "b", "x")).toBe("a  \nx\r\nc\n"); // mixed before, no worse after
    expect(r("a\nb  \nc\nd\n", "b\nc", "")).toBe("a\nd\n");
    expect(r("a\nb  \nc\nd\n", "b\nc\n", "x\n")).toBe("a\nx\nd\n");
  });
});

describe("the project's instructions", () => {
  test("only ordinary files inside the project are read: no device, no pipe, nothing that a link points to outside", () => {
    const repo = join(dir, "strange"),
      login = join(dir, "login.txt");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "docs"));
    writeFileSync(login, "PRIVATE");
    writeFileSync(join(repo, "docs/more.md"), "Included.");
    symlinkSync(login, join(repo, "link.md"));
    symlinkSync("docs/more.md", join(repo, "inner.md"));
    sh(repo, "/usr/bin/mkfifo", "pipe.md");
    const up = "../".repeat(30);
    writeFileSync(join(repo, "AGENTS.md"), `Rules.\n@${up}dev/zero\n@pipe.md\n@link.md\n@../login.txt\n@inner.md\n`);
    const r = rules(repo, 5000);
    expect(r).toContain("Rules.");
    expect(r).toContain("Included.");
    expect(r).toContain("@pipe.md");
    expect(r).not.toContain("PRIVATE");
    // The file itself can be such a thing too.
    rmSync(join(repo, "AGENTS.md"));
    symlinkSync(login, join(repo, "AGENTS.md"));
    expect(rules(repo, 5000)).toBe("");
    rmSync(join(repo, "AGENTS.md"));
    sh(repo, "/usr/bin/mkfifo", "AGENTS.md");
    expect(rules(repo, 5000)).toBe("");
  }, 5000);
  test("they are there in Baton's own working copies, and the rest of Baton's folder stays closed", () => {
    const copy = join(process.env.BATON_DATA!, "worktrees/one");
    mkdirSync(copy, { recursive: true });
    writeFileSync(join(copy, ".git"), "gitdir: /nowhere\n");
    writeFileSync(join(process.env.BATON_DATA!, "core.json"), "TOKEN");
    writeFileSync(join(copy, "AGENTS.md"), "Rule of the copy.\n@../../core.json\n");
    expect(rules(copy, 5000)).toContain("Rule of the copy.");
    expect(rules(copy, 5000)).not.toContain("TOKEN");
  });
});

describe("the fence", () => {
  const onMac = test.skipIf(process.platform === "linux"); // the fence of Linux has its own tests, in local-fence.test.ts
  onMac(
    "a command gets a terminal of its own, but none that was open before",
    async () => {
      const p = place(),
        c = dlopen("libSystem.B.dylib", {
          openpty: { args: ["ptr", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
          close: { args: ["i32"], returns: "i32" },
        }).symbols,
        m = new Int32Array(1),
        s = new Int32Array(1),
        name = new Uint8Array(128); // a terminal that this test has opened itself
      expect(c.openpty(ptr(m), ptr(s), ptr(name), null, null)).toBe(0);
      const tty = Buffer.from(name).toString("utf8").split("\0")[0],
        run = (x: string) => p.exec.run(x, { cwd: p.cwd, box: { write: [p.cwd], open: [] }, timeout: 4000, max: 4000 });
      expect(tty).toMatch(/^\/dev\/ttys\d+$/);
      for (const x of [`: > ${tty}`, `: < ${tty}`, `stty -f ${tty} size`]) {
        const r = await run(x);
        expect([x, r.code !== 0, r.out]).toEqual([x, true, expect.stringContaining("Operation not permitted")]);
      }
      expect((await run("/usr/bin/script -q /dev/null /bin/echo inside")).out).toContain("inside");
      c.close(m[0]);
      c.close(s[0]);
      await p.exec.close();
    },
    20000,
  );
  onMac(
    "places of logins and of other programs, in every spelling that the Mac takes for them",
    async () => {
      const H = homedir();
      for (const x of [
        ".\u017fsh/id",
        ".\u212aube/config",
        ".config/opencode/opencode.json",
        ".config/rclone/rclone.conf",
        ".cache/huggingface/token",
        "Library/Application Support/Google/Chrome/Default/Login Data",
        "Library/Application Support/Firefox/Profiles/x",
        "Library/Safari/History.db",
      ])
        expect([x, secret(join(H, x))]).toEqual([x, true]);
      expect(secret(join(H, ".cache/huggingface/hub/models--x"))).toBe(false);
      for (const x of ["/.v\u017fcode/tasks.json", "/.hus\u212ay/x", "/.zpro\ufb01le"]) expect([x, trap(x)]).toEqual([x, true]);
      const p = place(),
        run = (c: string) => p.exec.run(c, { cwd: p.cwd, box: { write: [p.cwd], open: [] }, timeout: 4000, max: 4000 });
      for (const c of [
        "mkdir .v\u017fcode",
        "mkdir .hus\u212ay",
        "echo x > .zpro\ufb01le",
        "echo x > HEAD",
        "echo x > a; mv a head",
        "ln -s x HEAD",
      ])
        expect([c, (await run(c)).code !== 0]).toEqual([c, true]);
      expect((await run("mkdir Head && echo x > Head/index && cat Head/index")).out).toBe("x\n"); // a folder of that name is no repository
      await p.exec.close();
    },
    20000,
  );
  onMac(
    "a quotation mark in the name of the folder neither breaks the fence nor opens it",
    async () => {
      const p = place(),
        cwd = join(p.cwd, 'a "quoted" (one)');
      mkdirSync(join(cwd, ".git"), { recursive: true });
      const run = (c: string) => p.exec.run(c, { cwd, box: { write: [cwd], open: [] }, timeout: 4000, max: 4000 });
      expect(await run("echo x > a && cat a")).toMatchObject({ code: 0, out: "x\n" });
      expect((await run("echo x > .git/config")).code).not.toBe(0);
      expect((await run("echo x > ../b")).code).not.toBe(0);
      await p.exec.close();
    },
    20000,
  );
  test("names inside of closed places are not listed, and a search that could not run says so", async () => {
    const p = place();
    mkdirSync(join(process.env.BATON_DATA!, "inner"), { recursive: true });
    writeFileSync(join(process.env.BATON_DATA!, "inner/hidden-name.txt"), "");
    writeFileSync(join(p.cwd, "open-name.txt"), "");
    const l = (await go({ ...p, cwd: dir }, "list_files", { path: ".", pattern: "*-name.txt" })).text;
    expect(l).toContain("open-name.txt");
    expect(l).not.toContain("hidden-name");
    p.exec.run = async () => ({
      ...{ code: 71, out: "sandbox-exec: sandbox_apply: Operation not permitted\n", cut: 0 },
      ...{ timedOut: false, left: false },
    });
    expect(await why(go(p, "search_files", { pattern: "x" }))).toContain("could not run: sandbox-exec");
  });
  test("what a command leaves in a group of its own ends too, and nothing else does", async () => {
    const x = new Here(),
      nap = `43.${process.pid}`,
      other = Bun.spawn(["/bin/sleep", `44.${process.pid}`], { detached: true }),
      asleep = () => Bun.spawnSync(["/usr/bin/pgrep", "-f", `^sleep ${nap}`]).stdout.toString() !== "",
      o = { cwd: dir, box: null, timeout: 5000, max: 1000 };
    expect(await x.run(`set -m; sleep ${nap} & echo on`, o)).toMatchObject({ out: "on\n", left: true });
    expect(asleep()).toBe(true);
    await x.tidy();
    expect(asleep()).toBe(false);
    await x.run(`set -m; sleep ${nap} & echo on`, { ...o, box: { write: [dir], open: [] } });
    await x.close();
    expect(asleep()).toBe(false);
    // Also when the time is up.
    expect((await x.run(`set -m; sleep ${nap} & wait`, { ...o, timeout: 200 })).timedOut).toBe(true);
    await x.close();
    expect(asleep()).toBe(false);
    expect(other.exitCode).toBeNull();
    other.kill();
  }, 20000);
});

test("a long conversation is measured once, not again for each turn that goes", () => {
  let read = 0;
  const size = 2000,
    all = Array.from({ length: size }, (_, i): Msg => {
      const text = `${i} some words that fill the window`.repeat(20);
      return Object.defineProperty({ role: i % 2 ? "assistant" : "user", text: "" } as Msg, "text", {
        get: () => (read++, text),
        enumerable: true,
      });
    });
  all.push({ role: "user", text: "and now" });
  const f = new Window().fit(all, 100, 5000);
  expect(f.size).toBeLessThanOrEqual(5000);
  expect(f.news.dropped).toBeGreaterThan(size * 0.9);
  expect(f.msgs.at(-1)!.text).toBe("and now");
  expect(read).toBeLessThan(size * 5);
  // The same for one endless turn.
  read = 0;
  for (const m of all.slice(1, -1)) m.role = "assistant";
  expect(new Window().fit(all.slice(0, -1), 100, 5000).size).toBeLessThanOrEqual(5000);
  expect(read).toBeLessThan(size * 5);
});

test("an answer that cannot be read is not quoted in the error, because errors go into the log", () => {
  let e: any;
  try {
    piece("sesame word");
  } catch (x) {
    e = x;
  }
  expect(e.constructor.name).toBe("Lost");
  expect(e.message + e.stack).not.toContain("sesame");
});

test("a request whose way broke closes that way, not the new one of another session", async () => {
  const ssh = { ...(await import("../core/machines/ssh.ts")) },
    machines = { ...(await import("../core/machines/index.ts")) },
    closed: number[] = [];
  let opened = 0;
  mock.module("../core/machines/ssh.ts", () => ({
    ...ssh,
    forward: async () => {
      const k = ++opened;
      return { ports: new Map([[1, 10_000 + k]]), ended: new Promise(() => {}), close: () => void closed.push(k) };
    },
  }));
  mock.module("../core/machines/index.ts", () => ({ ...machines, homes: () => [{ id: "far", name: "Far", kind: "linux", ssh: ["far"] }] }));
  const { closeAll, reach } = await import("../core/local/servers.ts"),
    s: any = { id: "s", name: "S", kind: "ollama", place: "far", port: 1, ctx: 4096, models: [] },
    a = await reach(s),
    b = await reach(s);
  expect(opened).toBe(1);
  a.done(true);
  const c = await reach(s); // the first session is on its new way already
  expect([opened, closed]).toEqual([2, [1]]);
  b.done(true);
  expect(closed).toEqual([1]);
  c.done(true);
  expect(closed).toEqual([1, 2]);
  await closeAll();
});
