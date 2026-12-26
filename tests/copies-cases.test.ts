// Separate copies, the rarer cases: made by an earlier Baton, a project that has moved, a copy of a copy, the owner's own settings for Git.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commit, copyOf, get, git, look, project, put, refusal, state } from "./copies-kit.ts";
import { S, call, data, down, home, idle, until, up } from "./harness.ts";
import { claudeSession } from "./home.ts";

const copies = join(data, "worktrees"),
  bring = async (name: string) => call("copyIn", { name, state: (await look(name)).state }),
  away = async (name: string) => call("copyAway", { name, state: (await look(name)).state }),
  notes = () => JSON.parse(readFileSync(join(data, "copies.json"), "utf8"));
/** A copy as Baton made them before it took notes, with a session in it. */
function older(p: string, name: string, slug: string) {
  const path = join(copies, `${name}-${slug}`);
  git(p, "worktree", "add", "-q", "-b", `baton/${slug}`, path);
  const id = claudeSession(home, ".claude", path, { title: `Older: ${slug}`, ago: 30, turns: [{ ask: "Do it", say: "Done" }] });
  return { path, name: `${name}-${slug}`, u: "claude-1:" + id };
}
const p1 = project("older"),
  p2 = project("no-log"),
  one = older(p1, "older", "first-task-1a2b"),
  two = older(p2, "no-log", "second-3c4d");
beforeAll(up, 15000);
afterAll(down);

test("a copy from before Baton took notes", async () => {
  expect(existsSync(join(data, "copies.json"))).toBe(false);
  expect(S.get(one.u)).toMatchObject({ copy: { name: one.name }, project: p1 });
  put(one.path, "a.txt", "1\nagent\n");
  commit(one.path, "agent");
  put(one.path, "new.txt", "n\n");
  put(p1, "o.txt", "o\n");
  commit(p1, "owner");
  expect((await call("changes", { uid: one.u })).files.map((f: any) => f.path).sort()).toEqual(["a.txt", "new.txt"]);
  expect(notes()[one.name]).toMatchObject({ repo: p1, branch: "baton/first-task-1a2b" });
  const l = await look(one.name);
  expect(l).toMatchObject({ project: p1, onto: "main", title: "Older: first-task-1a2b", uid: one.u, files: 2 });
  await bring(one.name);
  expect([get(p1, "a.txt"), get(p1, "new.txt"), git(p1, "log", "-1", "--format=%s", "HEAD^2")]).toEqual([
    "1\nagent\n",
    "n\n",
    "Older: first-task-1a2b",
  ]);
  await away(one.name);
  await until(() => S.get(one.u).copy.gone);
  expect(existsSync(one.path)).toBe(false);
  // Without the branch's own log, the last common commit is the start.
  rmSync(join(p2, ".git/logs/refs/heads/baton"), { recursive: true });
  put(two.path, "b.txt", "agent\n");
  commit(two.path, "agent");
  expect((await call("changes", { uid: two.u })).files.map((f: any) => f.path)).toEqual(["b.txt"]);
  await bring(two.name);
  expect(get(p2, "b.txt")).toBe("agent\n");
}, 20000);

test("a project that has moved is found again after Git has joined them", async () => {
  const p = project("before"),
    c = await copyOf(p, "Moves"),
    to = join(home, "workspace/projects/after");
  put(c.path, "a.txt", "agent\n");
  renameSync(p, to);
  const said = await refusal(look(c.name));
  expect(said).toContain("before was moved or deleted");
  expect(said).toContain(`git worktree repair "${c.path}"`);
  git(to, "worktree", "repair", c.path);
  expect(await look(c.name)).toMatchObject({ project: to, onto: "main", files: 1 });
  expect(notes()[c.name].repo).toBe(to);
  await bring(c.name);
  expect(get(to, "a.txt")).toBe("agent\n");
}, 15000);

test("a copy of a copy goes back to where it came from, and to the project when that is gone", async () => {
  const p = project("nested"),
    a = await copyOf(p, "Outer"),
    b = await copyOf(a.path, "Inner"),
    outer = git(a.path, "branch", "--show-current");
  expect(S.get(b.u).project).toBe(p);
  put(b.path, "a.txt", "inner\n");
  expect(await look(b.name)).toMatchObject({ project: a.path, onto: outer });
  await bring(b.name);
  expect([get(a.path, "a.txt"), get(p, "a.txt")!.slice(0, 2)]).toEqual(["inner\n", "1\n"]);
  put(b.path, "b.txt", "inner\n");
  // What the inner copy still holds is not lost with the outer one.
  expect((await look(a.name)).lost).toEqual({ commits: [], files: [] });
  await away(a.name);
  expect(await look(b.name)).toMatchObject({ project: p, onto: "main", files: 2 });
  await bring(b.name);
  expect([get(p, "a.txt"), get(p, "b.txt")]).toEqual(["inner\n", "inner\n"]);
}, 20000);

test("the owner's settings for Git hold, but neither leave a merge half done nor move unfinished work", async () => {
  const p = project("settings"),
    c = await copyOf(p, "Settings");
  git(p, "config", "merge.autoStash", "true");
  git(p, "config", "merge.ff", "false");
  git(p, "config", "branch.main.mergeOptions", "--squash --no-commit");
  put(p, "b.txt", "unfinished\n");
  put(c.path, "a.txt", "agent\n");
  await bring(c.name);
  expect(git(p, "log", "-1", "--format=%P").split(" ").length).toBe(2); // their wish for a merge commit counts
  expect([git(p, "status", "--porcelain"), git(p, "stash", "list"), get(p, "b.txt")]).toEqual(["M b.txt", "", "unfinished\n"]);
  // No name for Git: said before anything is done.
  put(c.path, "a.txt", "agent again\n");
  git(p, "config", "user.name", "");
  git(p, "config", "user.useConfigOnly", "true");
  const before = [state(p), state(c.path)];
  expect((await look(c.name)).no).toMatchObject({ why: "name" });
  expect(await refusal(bring(c.name))).toContain("Git needs your name");
  expect([state(p), state(c.path)]).toEqual(before);
}, 15000);

test("a hook that rewrites files, a renamed letter, large files, and work that was brought in by hand", async () => {
  const p = project("odd"),
    c = await copyOf(p, "Odd");
  put(p, ".git/hooks/pre-commit", "#!/bin/sh\nprintf 'tidy\\n' > a.txt\ngit add a.txt\n", 0o755);
  put(c.path, "a.txt", "untidy\n");
  git(c.path, "mv", "b.txt", "B.txt");
  put(c.path, "large.bin", "x".repeat(11_000_000));
  const l = await look(c.name);
  expect(l.large).toEqual([{ path: "large.bin", bytes: 11_000_000 }]);
  expect(l.no).toBeUndefined();
  await bring(c.name);
  expect([get(p, "a.txt"), git(p, "ls-files", "B.txt", "b.txt"), git(p, "status", "--porcelain")]).toEqual(["tidy\n", "B.txt", ""]);
  rmSync(join(p, ".git/hooks/pre-commit"));
  // The owner takes the next piece over by hand, in a commit of their own.
  put(c.path, "piece.txt", "p\n");
  commit(c.path, "agent: a piece");
  const own = git(c.path, "branch", "--show-current");
  git(p, "merge", "--squash", own);
  commit(p, "the piece, in my words");
  const m = await look(c.name);
  expect(m.no).toEqual({ why: "in", text: "main has all of this already, in commits of its own." });
  expect(m.lost.commits.map((x: any) => x.text)).toEqual(["agent: a piece"]);
  // On no branch at all: its commits would go with it.
  git(c.path, "checkout", "-q", "--detach");
  put(c.path, "loose.txt", "l\n");
  commit(c.path, "on no branch");
  expect((await look(c.name)).lost.commits.map((x: any) => x.text)).toEqual(["on no branch", "agent: a piece"]);
  await bring(c.name);
  expect(get(p, "loose.txt")).toBe("l\n");
  await away(c.name);
  expect(git(p, "worktree", "list").split("\n").length).toBe(1);
}, 20000);

test("the agent's label, its timer, and an agent in the project itself", async () => {
  const p = project("timer"),
    c = await copyOf(p, "Timer");
  put(c.path, "a.txt", "agent\n");
  const here = await call("start", { account: "claude-2", cwd: p, prompt: "long work here", confirm: [`trust:${p}`] });
  await until(() => S.get(here)?.status === "working");
  expect((await look(c.name)).near).toBe("Claude 2");
  await call("interrupt", { uid: here });
  await idle(here);
  expect((await look(c.name)).near).toBeUndefined();
  writeFileSync(join(c.path, ".story.json"), "{}");
  await call("send", { uid: c.u, text: "background" });
  await until(() => S.get(c.u)?.status === "idle" && S.get(c.u).timers?.length, 9000);
  const l = await look(c.name);
  expect(l.keep).toMatch(/goes on by itself|still runs/);
  expect(await refusal(call("copyAway", { name: c.name, state: l.state }))).toMatch(/goes on by itself|still runs/);
  await call("release", { uid: c.u });
  for (let i = 0; i < 60 && (await look(c.name)).keep; i++) await Bun.sleep(100);
  expect((await look(c.name)).keep).toBeUndefined(); // put to sleep: its timer is gone, too
}, 25000);
