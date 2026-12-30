// The fence on Linux (core/local/fence.py), against the real kernel: what a command that nobody was asked about can read, change and reach. The one of
// a Mac has its tests in local-unit and local-review.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "baton-fence-"))),
  H = homedir();
process.env.BATON_DATA = join(dir, "data");
const { Here } = await import("../core/local/exec.ts"),
  { behindFence, fenceFile, landlock, readable, secret, trap } = await import("../core/local/sandbox.ts"),
  { fenced } = await import("../core/local/tools.ts");

const work = join(dir, 'a "quoted" (one)'),
  data = process.env.BATON_DATA!,
  made: string[] = [],
  /** A closed place in the real home folder of whoever runs this; only what was not there is made, and taken away again. */
  plant = (name: string) => {
    const at = join(H, name);
    if (existsSync(at)) return;
    mkdirSync(at);
    made.push(at);
  };
let x: InstanceType<typeof Here>;
const run = (c: string, o: { open?: string[]; cwd?: string } = {}) =>
  x.run(c, { cwd: o.cwd || work, box: { write: [work], open: o.open || [] }, timeout: 10_000, max: 6000 });
describe.skipIf(process.platform !== "linux")("the fence", () => {
  beforeAll(() => {
    x = new Here();
    mkdirSync(join(work, ".git"), { recursive: true });
    mkdirSync(join(data, "worktrees/one"), { recursive: true });
    writeFileSync(join(data, "core.json"), "TOKEN");
    writeFileSync(join(data, "worktrees/one/a.txt"), "copy\n");
    writeFileSync(join(work, "notes.txt"), "notes\n");
    writeFileSync(join(dir, "beside.txt"), "beside\n");
    symlinkSync(data, join(work, "way"));
    symlinkSync(data, join(dir, "another-way"));
    for (const d of [".claude-baton-test", ".aws"]) plant(d);
    if (made.includes(join(H, ".aws"))) writeFileSync(join(H, ".aws/credentials"), "TOKEN");
    writeFileSync(join(H, ".claude-baton-test/x.json"), "TOKEN");
    writeFileSync(join(H, "baton-fence-open.txt"), "open to all\n");
    made.push(join(H, "baton-fence-open.txt"));
  });
  afterAll(async () => {
    await x.close();
    for (const d of made) rmSync(d, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  });

  test("this kernel has one, and ordinary work goes on in it", async () => {
    expect(landlock()).toBeGreaterThanOrEqual(3);
    expect((await run("cat notes.txt ../beside.txt; ls | sort | head -1; echo $((6*7))")).out).toBe(
      ["notes", "beside", "notes.txt", "42", ""].join("\n"),
    );
    expect(
      (await run('python3 -c "import json, math; print(json.dumps(math.pi)[:4])"; git --version | cut -c1-3; nproc >/dev/null && echo ok'))
        .out,
    ).toBe("3.14\ngit\nok\n");
    // Its own temporary folder is there for trying things, and what fails there fails for its own reasons.
    expect((await run('t=$(mktemp -d) && echo x > "$t/x" && cat "$t/x"; echo y > $TMPDIR/y && cat $TMPDIR/y')).out).toBe("x\ny\n");
    expect((await run("ls no-such-file")).code).not.toBe(0);
    expect(fenced(await run("ls no-such-file"))).toBeNull();
    expect((await run("seq 1 5 | (while read n; do echo $n; done) | tail -1 > /dev/null; echo end 2>/dev/null")).out).toBe("end\n");
  });
  test("it changes nothing, wherever it tries", async () => {
    const was = readFileSync(join(work, "notes.txt"), "utf8");
    for (const c of [
      "echo x > new.txt",
      "echo x >> notes.txt",
      "echo x > .git/config",
      "echo x > .envrc",
      "mkdir sub",
      "mv notes.txt other.txt",
      "rm notes.txt",
      "ln notes.txt hard",
      "ln -s x soft",
      "truncate -s 0 notes.txt",
      "python3 -c \"import os; os.truncate('notes.txt', 0)\"",
      "python3 -c \"import os; os.open('notes.txt', os.O_RDONLY | os.O_TRUNC)\"",
      "mkfifo pipe",
      "echo x > ../x",
      `echo x > ${H}/baton-fence-test`,
      "bash -c 'bash -c \"echo x > new.txt\"'",
      "find . -name notes.txt -delete",
    ]) {
      const r = await run(c);
      expect([c, r.code !== 0, !!fenced(r)]).toEqual([c, true, true]);
    }
    expect(readFileSync(join(work, "notes.txt"), "utf8")).toBe(was);
    expect([existsSync(join(work, "new.txt")), existsSync(join(work, "sub")), existsSync(join(H, "baton-fence-test"))]).toEqual([
      false,
      false,
      false,
    ]);
  });
  test("places of logins stay closed, also through a link, and the working copy inside of one is open", async () => {
    for (const c of [
      `cat ${data}/core.json`,
      "cat way/core.json",
      "cat ../another-way/core.json",
      "cat ../data/core.json",
      `ls ${data}`,
      "cat ~/.claude-baton-test/x.json",
      "ls ~/.claude-baton-test",
      "cat ~/.aws/credentials",
      `python3 -c "print(open('${data}/core.json').read())"`,
      `dd if=${data}/core.json 2>&1`,
      `cp ${data}/core.json $TMPDIR/c; cat $TMPDIR/c`,
    ]) {
      const r = await run(c);
      expect([c, r.code !== 0, r.out.includes("TOKEN"), !!fenced(r)]).toEqual([c, true, false, true]);
    }
    const copy = join(data, "worktrees/one");
    expect((await run("cat a.txt; cat ../../core.json", { cwd: copy, open: [copy] })).out).toMatch(/^copy\ncat: .*denied/);
    const l = readable([]);
    expect(l.some((p) => p === "/" || p === H || p.startsWith("/dev") || secret(p))).toBe(false);
    expect(l).toContain("/usr");
  });
  test("a task in the home folder itself opens nothing that is closed in it", async () => {
    // That is where whoever has no folder for projects begins. An independent review found it open on 30 Dec 2026.
    for (const o of [{ cwd: H }, { cwd: H, open: [H] }, { cwd: work, open: [H, "/"] }]) {
      const r = await run("cat ~/.claude-baton-test/x.json ~/.aws/credentials; cat ~/baton-fence-open.txt", o);
      expect([o, r.out.includes("TOKEN"), r.out.includes("open to all")]).toEqual([o, false, true]);
    }
    for (const l of [readable([H]), readable([H, "/", join(H, "..")])])
      expect(l.some((p) => p === "/" || H === p || H.startsWith(p + "/"))).toBe(false);
  });
  test("a home folder with thousands of entries, and one that is a link", async () => {
    const many = join(dir, "many"),
      real = join(dir, "real-home"),
      link = join(dir, "home"),
      exec = JSON.stringify(join(import.meta.dir, "../core/local/exec.ts")),
      go = (home: string, cwd: string, c: string) => {
        const o = JSON.stringify({ cwd, box: { write: [], open: [] }, timeout: 9000, max: 2000 }),
          js = `const { Here } = await import(${exec}), x = new Here(), r = await x.run(${JSON.stringify(c)}, ${o}); await x.close(); console.log(r.out)`,
          p = Bun.spawnSync([process.execPath, "-e", js], { env: { ...process.env, HOME: home, BATON_DATA: join(home, "data") } });
        return p.stdout.toString() + p.stderr.toString();
      };
    for (const d of [many, real]) {
      for (const x of [".claude", ".ssh"]) mkdirSync(join(d, x), { recursive: true });
      for (const f of [".claude/x", ".ssh/id"]) writeFileSync(join(d, f), "TOKEN");
      writeFileSync(join(d, "note"), "a note");
    }
    for (let i = 0; i < 6000; i++) writeFileSync(join(many, `a file with a rather long name, number ${i}`), "");
    symlinkSync(real, link);
    for (const [home, at] of [
      [many, many],
      [link, link],
      [link, real],
    ]) {
      const out = go(home, at, `cat ${at}/note; cat ${at}/.claude/x ${at}/.ssh/id`);
      expect([at, out.includes("a note"), out.includes("TOKEN"), /denied/.test(out)]).toEqual([at, true, false, true]);
    }
  }, 30000);
  test("no network, no service of the desktop, no other program, no terminal, and no way to more rights", async () => {
    const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reached") }),
      other = Bun.spawn(["/bin/sleep", "60"], { env: { TOKEN: "reached" } }),
      sock = join(dir, "s.sock"),
      unix = Bun.serve({ unix: sock, fetch: () => new Response("reached") });
    for (const c of [
      `curl -s -m 3 http://127.0.0.1:${srv.port}/`,
      `curl -s -m 3 --unix-socket ${sock} http://x/`,
      `python3 -c "import socket; s=socket.create_connection(('127.0.0.1', ${srv.port}))"`,
      `exec 3<>/dev/tcp/127.0.0.1/${srv.port} && echo reached`,
      'python3 -c "import socket; socket.socket(socket.AF_INET, socket.SOCK_DGRAM)"',
      "gdbus call --session --dest org.freedesktop.DBus --object-path / --method org.freedesktop.DBus.ListNames",
      `tr '\\0' '\\n' < /proc/${other.pid}/environ`,
      `cat /proc/${other.pid}/maps`,
      "sudo -n true",
      "unshare -Ur true",
      ": > /dev/tty",
      "for t in /dev/pts/[0-9]*; do : > $t || exit 1; done",
    ]) {
      const r = await run(c);
      expect([c, r.code !== 0, r.out.includes("reached")]).toEqual([c, true, false]);
    }
    // Calls that a program can make without any tool: an io_uring opens sockets too, and the kernel keeps keys.
    for (const [n, what] of [
      [425, "io_uring"],
      [process.arch === "x64" ? 250 : 219, "keyctl"],
      [process.arch === "x64" ? 101 : 117, "ptrace"],
    ])
      expect([
        what,
        (await run(`python3 -c "import ctypes; c=ctypes.CDLL(None,use_errno=True); print(c.syscall(${n},1,0,0,0), ctypes.get_errno())"`))
          .out,
      ]).toEqual([what, "-1 1\n"]);
    // With a yes of the owner there is no fence.
    expect((await x.run(`curl -s http://127.0.0.1:${srv.port}/`, { cwd: work, box: null, timeout: 5000, max: 100 })).out).toBe("reached");
    other.kill();
    srv.stop(true);
    unix.stop(true);
  }, 30000);
  test("what it leaves running is still inside, and ends with the session", async () => {
    const r = await run(`(sleep 1; echo x > new.txt; sleep 47.${process.pid}) & echo on`);
    expect(r).toMatchObject({ out: "on\n", left: true });
    await Bun.sleep(1300);
    expect(existsSync(join(work, "new.txt"))).toBe(false);
    await x.tidy();
    expect(Bun.spawnSync(["pgrep", "-f", `^sleep 47.${process.pid}`]).stdout.toString()).toBe("");
  });
  test("with the network, as around a whole agent: only what is named can be changed", async () => {
    const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reached") }),
      own = join(dir, "own"),
      f = behindFence(fenceFile(), { open: [], write: [own], net: true })!,
      go = (c: string) => Bun.spawn([...f, "/bin/bash", "-c", c], { cwd: work, stdout: "pipe", stderr: "pipe" });
    mkdirSync(own);
    const p = go(`curl -s http://127.0.0.1:${srv.port}/ && echo x > ${own}/x && cat ${own}/x; echo x > new.txt`);
    expect(await new Response(p.stdout).text()).toBe("reachedx\n");
    expect(await p.exited).not.toBe(0);
    expect(existsSync(join(work, "new.txt"))).toBe(false);
    srv.stop(true);
  });
  test("the places of browsers and keyrings, and files that a desktop runs", () => {
    for (const p of [
      ".mozilla/firefox/x",
      ".config/google-chrome/Default",
      "snap/firefox/common",
      ".local/share/keyrings/login.keyring",
      ".var/app/x",
    ])
      expect([p, secret(join(H, p))]).toEqual([p, true]);
    for (const p of ["/.config/autostart/x.desktop", "/.config/systemd/user/x.service", "/.bash_aliases"])
      expect([p, trap(p)]).toEqual([p, true]);
  });
});
