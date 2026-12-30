// Updating Baton itself: builds that can be told apart, one installer at a time, and an update that is started inside Baton. Everything is
// pretended: a home, a repository with some commits, apps of a few kilobytes, a "Baton" that only sleeps, and a core that says what it is told.
import { afterAll, afterEach, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, ".."),
  home = realpathSync(mkdtempSync(join(tmpdir(), "baton-inst-"))),
  repo = join(home, "repo"),
  data = join(home, "Library/Application Support/Baton"),
  app = join(home, "Applications/Baton.app"),
  record = join(data, "installer.json"),
  ps = join(home, "ps"),
  env = {
    HOME: home,
    USER: process.env.USER!,
    PATH: process.env.PATH!,
    TMPDIR: process.env.TMPDIR || "/tmp",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "T",
    GIT_AUTHOR_EMAIL: "t@example.org",
    GIT_COMMITTER_NAME: "T",
    GIT_COMMITTER_EMAIL: "t@example.org",
    BATON_LAUNCHCTL: "/usr/bin/true",
    BATON_BUSY_EVERY: "100",
    BATON_BUSY_PATIENCE: "3000",
    /** The real list of processes would show an installer of the owner's. */ BATON_PS: ps,
  };
const sync = (cmd: string[], cwd = repo) => {
  const p = Bun.spawnSync(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode) throw new Error(`${cmd.join(" ")}: ${p.stderr}`);
  return p.stdout.toString().trim();
};
/** What runs in `ps` besides: nothing, until a test says something. */
const others = (s = "") => (writeFileSync(ps, `#!/bin/bash\ncat <<'E'\n${s}\nE\n`), chmodSync(ps, 0o755));

mkdirSync(join(repo, "scripts"), { recursive: true });
mkdirSync(data, { recursive: true });
mkdirSync(join(home, "Applications"));
for (const f of ["install.sh", "env.sh", "guard.ts", "busy.ts", "host-daemon.sh"])
  cpSync(join(root, "scripts", f), join(repo, "scripts", f));
for (const f of ["updates.ts", "util.ts", "os.ts", "version.ts", "types.ts"]) cpSync(join(root, "core", f), join(repo, "core", f));
writeFileSync(join(repo, ".gitignore"), "dist/\n");
others();
// It ends like Baton: with all that runs in it.
writeFileSync(
  join(home, "b.c"),
  `#include <signal.h>
#include <stdlib.h>
#include <unistd.h>
static void end(int s) { kill(0, SIGKILL); }
int main(int n, char **v) { signal(SIGTERM, end); if (n > 1) system(v[1]); for (;;) pause(); }
`,
);
sync(["/usr/bin/cc", "-o", join(home, "sleeper"), join(home, "b.c")], home);
const git = (...a: string[]) => sync(["/usr/bin/git", ...a]),
  commit = (what: string) => (
    writeFileSync(join(repo, "core/what.ts"), `// ${what}\n`),
    git("add", "-A"),
    git("commit", "-qm", what),
    git("rev-parse", "HEAD")
  );
git("init", "-qb", "main");
const A = commit("a"),
  B = commit("b"),
  C = commit("c");
git("checkout", "-qb", "side", A);
const SIDE = commit("side");
git("checkout", "-q", "main");

/** An app as build.sh leaves it. Without a commit: one from before the stamps. */
function make(at: string, sha?: string, built = Date.now(), dirty = false) {
  rmSync(at, { recursive: true, force: true });
  mkdirSync(join(at, "Contents/MacOS"), { recursive: true });
  cpSync(join(home, "sleeper"), join(at, "Contents/MacOS/Baton"));
  const stamp = sha ? `<key>BatonBuild</key><string>${JSON.stringify({ built, commit: sha, dirty })}</string>` : "";
  writeFileSync(
    join(at, "Contents/Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.pretend</string><key>CFBundleExecutable</key><string>Baton</string><key>CFBundleShortVersionString</key><string>4.1.0</string>${stamp}</dict></plist>`,
  );
  sync(["/usr/bin/codesign", "--force", "--sign", "-", at], home);
  return at;
}
const built = (name: string, sha?: string, t?: number) => make(join(repo, "dist", name, "Baton.app"), sha, t),
  /** What is installed now. */ is = () => readFileSync(join(app, "Contents/Info.plist"), "utf8").match(/"commit":"(\w+)"/)?.[1],
  waits = () => {
    try {
      return JSON.parse(readFileSync(record, "utf8")) as {
        id: string;
        pid: number;
        state: string;
        app: string;
        build: { commit?: string };
      };
    } catch {
      return null;
    }
  },
  lives = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  },
  until = async (what: string, f: () => unknown, ms = 15_000) => {
    for (const t = Date.now(); Date.now() - t < ms; await Bun.sleep(25)) if (f()) return;
    throw new Error("timeout: " + what);
  };

// The core that the scripts ask.
let working = 0,
  asked = 0;
const core = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (req, s) => (s.upgrade(req) ? undefined : new Response("")),
  websocket: {
    message(ws, m) {
      asked++;
      ws.send(JSON.stringify({ id: JSON.parse(String(m)).id, r: { working: Array(working).fill({}), timers: 0, terms: 0 } }));
    },
  },
});
const procs: ReturnType<typeof Bun.spawn>[] = [];
/** The installed Baton runs, with a command inside it as an agent would have one. */
function runs(inside?: string) {
  writeFileSync(join(data, "core.json"), JSON.stringify({ port: core.port, token: "t" }));
  const p = Bun.spawn([join(app, "Contents/MacOS/Baton"), ...(inside ? [inside] : [])], {
    cwd: repo,
    env,
    detached: true,
    stdout: "ignore",
    stderr: "ignore",
  });
  procs.push(p);
  return p;
}
function install(...a: string[]) {
  const p = Bun.spawn(["scripts/install.sh", "--no-open", ...a], { cwd: repo, env, stdout: "pipe", stderr: "pipe" });
  procs.push(p);
  const said = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]).then((x) => x.join(""));
  return { pid: p.pid, kill: (s: NodeJS.Signals) => p.kill(s), done: Promise.all([p.exited, said]).then(([code, out]) => ({ code, out })) };
}
const script = async (...a: string[]) => {
  const p = Bun.spawn(["scripts/install.sh", ...a], { cwd: repo, env, stdout: "pipe", stderr: "pipe" });
  return (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
};
afterEach(async () => {
  await script("--cancel");
  for (const p of procs.splice(0)) if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
  working = 0;
  others();
});
afterAll(() => {
  core.stop(true);
  Bun.spawnSync(["/usr/bin/pkill", "-f", `^${home}/Applications/Baton.app/`]);
  rmSync(home, { recursive: true, force: true });
});

test("the stamp names the commit, the time, and what was not committed", () => {
  const stamp = () => JSON.parse(sync([process.execPath, "run", "scripts/guard.ts", "stamp"]));
  expect(stamp()).toMatchObject({ commit: C, dirty: false });
  expect(Math.abs(stamp().built - Date.now())).toBeLessThan(20_000);
  writeFileSync(join(repo, "notes.txt"), "not a part of the app");
  expect(stamp().dirty).toBe(false);
  writeFileSync(join(repo, "core/new.ts"), "");
  expect(stamp()).toMatchObject({ commit: C, dirty: true });
  rmSync(join(repo, "core/new.ts"));
  rmSync(join(repo, "notes.txt"));
  // A copy without Git, in a folder that belongs to another repository.
  cpSync(join(repo, "scripts"), join(repo, "dist/copy/scripts"), { recursive: true });
  cpSync(join(repo, "core"), join(repo, "dist/copy/core"), { recursive: true });
  expect(Object.keys(JSON.parse(sync([process.execPath, "run", "scripts/guard.ts", "stamp"], join(repo, "dist/copy"))))).toEqual(["built"]);
});

test("an older commit needs --older, also when it was built later; the same version number says nothing", async () => {
  make(app, B, 1000);
  const old = built("a", A);
  expect(await install(old).done).toMatchObject({ code: 1, out: expect.stringMatching(/is older than what is installed.*--older/s) });
  // A branch that has something else, but not what is installed.
  expect(await install(built("side", SIDE)).done).toMatchObject({
    code: 1,
    out: expect.stringContaining("does not contain what is installed"),
  });
  // One from before the stamps says nothing about itself, so it counts as older.
  expect(await install(built("bare")).done).toMatchObject({ code: 1, out: expect.stringContaining("commit unknown") });
  expect([is(), waits()]).toEqual([B, null]);
  expect(await install("--older", old).done).toMatchObject({ code: 0, out: expect.stringContaining("Installed") });
  expect(is()).toBe(A);
  expect(await install(built("c", C)).done).toMatchObject({ code: 0 });
  expect([is(), waits()]).toEqual([C, null]);
  // The same commit once more is not an older one.
  expect((await install(built("again", C, 5)).done).code).toBe(0);
}, 40_000);

test("over a build from before the stamps goes every build that has one", async () => {
  make(app);
  expect((await install(built("a", A)).done).code).toBe(0);
  expect(is()).toBe(A);
}, 20_000);

test("one waits at a time: a newer build takes the place of an older one, an older one is refused", async () => {
  make(app, A);
  const baton = runs();
  working = 1;
  const first = install("--when-free", built("b", B));
  await until("the first waits", () => waits()?.pid === first.pid);
  // The same one again, and one that is neither.
  expect(await install("--when-free", built("b2", B, 5)).done).toMatchObject({ code: 1, out: expect.stringContaining("waits already") });
  expect(await install("--when-free", built("side", SIDE)).done).toMatchObject({
    code: 1,
    out: expect.stringContaining("neither contains the other"),
  });
  expect(waits()?.pid).toBe(first.pid);

  const second = install("--when-free", built("c", C));
  expect(await first.done).toMatchObject({ code: 3, out: expect.stringContaining("to be installed instead") });
  expect(waits()).toMatchObject({ pid: second.pid, state: "waiting", build: { commit: C } });
  expect(await install("--when-free", built("b", B)).done).toMatchObject({
    code: 1,
    out: expect.stringContaining("A newer build waits already"),
  });
  expect([is(), lives(baton.pid)]).toEqual([A, true]);

  working = 0;
  const r = await second.done;
  expect(r.code).toBe(0);
  for (const x of ["Takes the place of", "Installed"]) expect(r.out).toContain(x);
  await baton.exited;
  expect([is(), waits()]).toEqual([C, null]);
}, 60_000);

test("many at once: one is left, and it is the newest", async () => {
  make(app, A);
  const baton = runs();
  working = 1;
  const l = [built("m1", B, 1), built("m2", C, 2), built("m3", B, 3), built("m4", C, 4), built("m5", B, 5)].map((x) =>
    install("--when-free", x),
  );
  await until("four have given up", () => l.filter((x) => lives(x.pid)).length === 1, 30_000);
  const w = waits()!;
  expect(l.filter((x) => lives(x.pid)).map((x) => x.pid)).toEqual([w.pid]);
  expect(w).toMatchObject({ app: join(repo, "dist/m4/Baton.app"), build: { commit: C } });
  expect([is(), lives(baton.pid)]).toEqual([A, true]);
}, 60_000);

test("cancelled, or killed: nothing is installed, and the next one can wait", async () => {
  make(app, A);
  runs();
  working = 1;
  const one = install("--when-free", built("b", B));
  await until("it waits", () => waits()?.pid === one.pid);
  expect(await script("--status")).toMatch(
    new RegExp(
      `Installed: Baton 4.1.0 \\(${A.slice(0, 7)}[^]*Installer: waits with Baton 4.1.0 \\(${B.slice(0, 7)}[^]*Baton now: 1 agent working`,
    ),
  );
  expect(await script("--cancel")).toContain("Cancelled");
  expect(await one.done).toMatchObject({ code: 3, out: expect.stringContaining("it was cancelled") });
  expect(await script("--cancel")).toContain("No installer waits");
  const two = install("--when-free", built("c", C));
  await until("the second waits", () => waits()?.pid === two.pid);
  two.kill("SIGKILL"); // leaves its note behind
  await until("it is gone", () => !lives(two.pid));
  expect(waits()?.pid).toBe(two.pid);
  expect(await script("--status")).toContain("none waits");
  const three = install("--when-free", built("b", B));
  await until("an older one than the dead one may wait", () => waits()?.pid === three.pid);
  expect(is()).toBe(A);
}, 60_000);

test("without --when-free it refuses while an agent works, and leaves alone who waits", async () => {
  make(app, A);
  const baton = runs();
  working = 2;
  const one = install("--when-free", built("b", B));
  await until("it waits", () => waits()?.pid === one.pid);
  expect(await install(built("c", C)).done).toMatchObject({ code: 1, out: expect.stringContaining("Baton is busy: 2 agents working") });
  expect(waits()?.pid).toBe(one.pid);
  expect([is(), lives(baton.pid)]).toEqual([A, true]);
}, 40_000);

test("an app that was built anew from something older while it waited is not installed", async () => {
  make(app, A);
  const baton = runs();
  working = 1;
  const one = install("--when-free", built("x", C));
  await until("it waits", () => waits()?.pid === one.pid);
  built("x", B);
  working = 0;
  expect(await one.done).toMatchObject({ code: 1, out: expect.stringContaining("has changed while this waited") });
  expect([is(), lives(baton.pid), waits(), existsSync(join(home, "Applications/.Baton.new.app"))]).toEqual([A, true, null, false]);
}, 40_000);

test("started inside Baton it sees Baton, goes on by itself, and outlives the end of Baton", async () => {
  make(app, A);
  built("b", B);
  working = 1;
  const out = join(home, "inside.txt"),
    baton = runs(
      `(scripts/install.sh --no-open dist/b/Baton.app; echo "code $?"; scripts/install.sh --no-open --when-free dist/b/Baton.app; echo "code $?") > '${out}' 2>&1`,
    );
  const said = () => (existsSync(out) ? readFileSync(out, "utf8") : "");
  await until("both have answered", () => (said().match(/^code \d$/gm) || []).length === 2, 30_000);
  // Before, it did not see Baton here, and put the new app under the one that worked.
  expect(said()).toMatch(/Baton is busy: 1 agent working[^]*code 1[^]*goes on by itself[^]*code 0/);
  const w = waits()!;
  expect([w.state, is(), lives(baton.pid)]).toEqual(["waiting", A, true]);
  expect(sync(["/bin/ps", "-o", "ppid=", "-p", `${w.pid}`])).toBe("1");
  working = 0;
  await baton.exited;
  await until("it is installed", () => !waits());
  expect(is()).toBe(B);
}, 60_000);

test("an installer that does not know the others is named, and nothing is installed beside it", async () => {
  make(app, A);
  const old = join(home, "old");
  mkdirSync(join(old, "scripts"), { recursive: true });
  const p = Bun.spawn(["/bin/sleep", "60"], { cwd: old, env, stdout: "ignore" }),
    mine = Bun.spawn(["/bin/sleep", "60"], { cwd: repo, env, stdout: "ignore" });
  procs.push(p, mine);
  // Its own subshell, one of a checkout with the guard, and somebody who only talks about it.
  others(`  ${p.pid}     1 /bin/bash scripts/install.sh --when-free
 99991 ${p.pid} /bin/bash scripts/install.sh --when-free
 ${mine.pid}     1 /bin/bash scripts/install.sh --when-free
 99992     1 /bin/zsh -c scripts/install.sh --when-free`);
  const r = await install(built("b", B)).done;
  expect(r).toMatchObject({ code: 1, out: expect.stringContaining(`process ${p.pid}, ~/old`) });
  expect(await script("--status")).toContain(`Also waits, from before the guard: process ${p.pid}`);
  expect([is(), lives(p.pid)]).toEqual([A, true]);
  others();
  expect((await install(built("b", B)).done).code).toBe(0);
}, 30_000);
