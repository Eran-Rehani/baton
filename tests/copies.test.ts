// Separate copies: what an agent changed in one, bringing it into the project, and throwing it away. Real Git, scripted agents.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { commit, copyOf, get, git, look, project, put, refusal, state } from "./copies-kit.ts";
import { S, call, data, down, h, has, home, idle, items, start, until, up } from "./harness.ts";

beforeAll(up, 15000);
afterAll(down);
/** Does the disk take "a.txt" and "A.txt" for one file? A Mac does, Linux does not. */
const folds = (writeFileSync(join(home, "spelled"), ""), existsSync(join(home, "SPELLED")));
const copies = join(data, "worktrees"),
  bring = async (name: string) => call("copyIn", { name, state: (await look(name)).state }),
  away = async (name: string) => call("copyAway", { name, state: (await look(name)).state }),
  branches = (dir: string) => git(dir, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").sort();

describe("what it changed", () => {
  test("commits, uncommitted work and new files together, against the point where it started", async () => {
    const p = project(),
      c = await copyOf(p, "Look at everything");
    expect(c.path.startsWith(copies)).toBe(true);
    expect(await call("changes", { uid: c.u })).toMatchObject({ files: [], dirty: 0, copy: { project: p, onto: "main", commits: 0 } });
    put(c.path, "a.txt", "1\n2\nTHREE\n4\n5\n6\n7\n8\n9\n");
    git(c.path, "mv", "b.txt", "moved.txt");
    commit(c.path, "agent: first");
    put(c.path, "a.txt", "1\n2\nTHREE\n4\n5\n6\n7\n8\nNINE\n");
    put(c.path, "new/deep.txt", "x\ny\n");
    put(c.path, "run.dat", "ignored");
    // The project goes on meanwhile; what happens there is not the agent's work.
    put(p, "owner.txt", "o\n");
    commit(p, "owner");
    const r = await call("changes", { uid: c.u }),
      a = r.files.find((f: any) => f.path === "a.txt");
    expect(r.files.map((f: any) => [f.path, f.status, f.add, f.del]).sort()).toEqual([
      ["a.txt", "M", 2, 2],
      ["moved.txt", "R", 0, 0],
      ["new/deep.txt", "?", 2, 0],
    ]);
    expect(a.diff).toContain("+THREE");
    expect(a.diff).toContain("+NINE");
    expect(r).toMatchObject({ dirty: 2, copy: { commits: 1 }, branch: git(c.path, "branch", "--show-current") });
    // When the agent has taken over the project's work, only its own is shown.
    commit(c.path, "agent: second");
    git(c.path, "merge", "-q", "--no-edit", "main");
    expect((await call("changes", { uid: c.u })).files.map((f: any) => f.path).sort()).toEqual(["a.txt", "moved.txt", "new/deep.txt"]);
    // A session without a copy shows what it always did.
    const u = await start("claude-1", "here", { cwd: p, confirm: [`trust:${p}`] });
    await has(u, "You said here");
    put(p, "a.txt", "changed\n");
    const n = await call("changes", { uid: u });
    expect(n.files.map((f: any) => f.path)).toEqual(["a.txt"]);
    expect(n.copy).toBeUndefined();
    // Both count for the same project.
    expect([S.get(u).project, S.get(c.u).project]).toEqual([p, p]);
    expect(S.get(u).copy).toBeUndefined();
  }, 20000);
});

describe("bring in", () => {
  test("into a project that stands still, then clean up; the conversation stays", async () => {
    const p = project(),
      c = await copyOf(p, "Add the limiter");
    put(c.path, "a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\nten\n");
    put(c.path, "limit.txt", "new\n");
    put(c.path, "out/big.bin", "x".repeat(200_000));
    const objects = git(p, "count-objects"),
      l = await look(c.name);
    expect(l).toMatchObject({ project: p, onto: "main", title: "Add the limiter", uid: c.u, files: 2, add: 2, del: 0, commits: [] });
    expect(l.dirty.sort()).toEqual(["a.txt", "limit.txt"]);
    expect(l.ignored).toMatchObject({ n: 1, some: [{ path: "out/" }] });
    expect(l.ignored.bytes).toBeGreaterThan(190_000);
    expect(l.no).toBeUndefined();
    // Looking leaves nothing behind, neither in the copy nor in the project.
    expect(git(c.path, "status", "--porcelain")).toBe("M a.txt\n?? limit.txt");
    expect(git(p, "count-objects")).toBe(objects);
    expect(await call("copyIn", { name: c.name, state: l.state })).toEqual({ onto: "main", files: 2 });
    expect([get(p, "limit.txt"), git(p, "status", "--porcelain"), git(p, "branch", "--show-current")]).toEqual(["new\n", "", "main"]);
    expect(git(p, "log", "--format=%an <%ae>|%s", "-2").split("\n")).toEqual([
      "The Owner <owner@example.org>|Add the limiter",
      "The Owner <owner@example.org>|start",
    ]);
    await until(() => S.get(c.u).copy.in === "main");
    const after = await look(c.name);
    expect(after).toMatchObject({ no: { why: "in" }, lost: { commits: [], files: [] }, commits: [], dirty: [] });
    expect(after.keep).toBeUndefined();
    expect((await call("changes", { uid: c.u })).files).toEqual([]);
    expect(await call("copyAway", { name: c.name, state: after.state })).toEqual({ branch: null });
    expect([existsSync(c.path), branches(p), git(p, "worktree", "list").split("\n").length]).toEqual([false, ["main"], 1]);
    // Still readable, and it says why it does not go on.
    await until(() => S.get(c.u).copy.gone);
    expect(S.get(c.u).copy.gone).toMatch(/^Its separate copy was brought into main and removed on \d+ \w+$/);
    expect((await items(c.u)).map((i) => i.text)).toContain("You said hello");
    expect(await refusal(call("send", { uid: c.u, text: "go on" }))).toContain("was brought into main and removed");
    expect(await refusal(call("branch", { uid: c.u }))).toContain("was brought into main and removed");
    expect(S.get(c.u).project).toBe(p);
    expect(await call("changes", { uid: c.u })).toEqual({ repo: null, files: [] });
    expect(await refusal(look(c.name))).toContain("was brought into main and removed");
  }, 20000);
  test("into a project that moved on: a merge, and the owner's unfinished work is not touched", async () => {
    const p = project(),
      c = await copyOf(p, "Two sides");
    put(c.path, "a.txt", "ONE\n2\n3\n4\n5\n6\n7\n8\n9\n");
    commit(c.path, "agent");
    put(c.path, "c.txt", "c\n");
    put(p, "a.txt", "1\n2\n3\n4\n5\n6\n7\n8\nNINE\n");
    commit(p, "owner");
    put(p, "b.txt", "unfinished\n");
    put(p, "mine.txt", "new, unfinished\n");
    put(p, "mine.dat", "ignored");
    expect(await bring(c.name)).toMatchObject({ onto: "main" });
    expect(get(p, "a.txt")).toBe("ONE\n2\n3\n4\n5\n6\n7\n8\nNINE\n");
    expect([get(p, "b.txt"), get(p, "mine.txt"), get(p, "mine.dat"), get(p, "c.txt")]).toEqual([
      "unfinished\n",
      "new, unfinished\n",
      "ignored",
      "c\n",
    ]);
    expect(git(p, "status", "--porcelain")).toBe("M b.txt\n?? mine.txt");
    expect(git(p, "log", "-1", "--format=%s %an")).toBe(`Merge branch '${git(c.path, "branch", "--show-current")}': Two sides The Owner`);
    expect(git(p, "log", "-1", "--format=%P").split(" ").length).toBe(2);
    // It can go on in the copy and be brought in again.
    await call("send", { uid: c.u, text: "more" });
    await has(c.u, "You said more");
    put(c.path, "c.txt", "c\nd\n");
    expect((await call("changes", { uid: c.u })).files.map((f: any) => [f.path, f.add])).toEqual([["c.txt", 1]]);
    await bring(c.name);
    expect(get(p, "c.txt")).toBe("c\nd\n");
  }, 20000);
  test("nothing of the owner's is ever in danger: whatever lies in the way is named, and nothing happens", async () => {
    const p = project();
    put(p, "tracked/x.txt", "x\n");
    commit(p, "more");
    const c = await copyOf(p, "In the way");
    put(c.path, "a.txt", "agent\n");
    git(c.path, "rm", "-q", "tracked/x.txt");
    put(c.path, "tracked", "now a file\n");
    for (const f of ["fresh.txt", "Case.txt", "result.dat", "folder", "sub/inner.txt", "out/list.txt", "link/in.txt"])
      put(c.path, f, "agent\n");
    git(c.path, "add", "-f", "result.dat", "out/list.txt");
    git(c.path, "rm", "-q", "b.txt");
    commit(c.path, "agent");
    put(c.path, "late.txt", "not committed\n");
    // The owner, meanwhile: changed, deleted, new, ignored, a folder where a file goes, a file where a folder goes, a link, other spelling.
    put(p, "a.txt", "owner\n");
    rmSync(join(p, "b.txt"));
    put(p, "fresh.txt", "owner\n");
    put(p, "case.txt", "owner\n");
    put(p, "result.dat", "hours of computing");
    put(p, "folder/notes.txt", "owner\n");
    put(p, "folder/run.dat", "ignored inside");
    put(p, "sub", "owner\n");
    put(p, "tracked/new.dat", "ignored where a file goes");
    mkdirSync(join(home, "elsewhere"));
    symlinkSync(join(home, "elsewhere"), join(p, "link"));
    put(p, "far.txt", "owner, far away from all of it\n");
    const before = [state(p), state(c.path)],
      l = await look(c.name);
    expect(l.no.why).toBe("way");
    // Where "case.txt" and "Case.txt" are one file, the owner's is in the way. Where they are two, both stay.
    expect(l.no.files).toEqual(
      [
        ...(folds ? ["Case.txt"] : []),
        "a.txt",
        "b.txt",
        "folder/notes.txt",
        "folder/run.dat",
        "fresh.txt",
        "link",
        "result.dat",
        "sub",
        "tracked/new.dat",
      ].sort(),
    );
    const said = await refusal(call("copyIn", { name: c.name, state: l.state }));
    expect(said).toContain("in the way");
    expect(said).toContain("result.dat");
    expect([state(p), state(c.path)]).toEqual(before);
    expect(readdirSync(join(home, "elsewhere"))).toEqual([]);
    expect(get(p, "result.dat")).toBe("hours of computing");
    // Out of the way, it goes in.
    for (const f of ["fresh.txt", ...(folds ? ["case.txt"] : []), "result.dat", "folder", "sub", "tracked/new.dat", "link"])
      rmSync(join(p, f), { recursive: true });
    git(p, "checkout", "-q", "--", ".");
    await bring(c.name);
    expect([get(p, "result.dat"), get(p, "folder"), get(p, "tracked"), get(p, "late.txt"), get(p, "b.txt")]).toEqual([
      "agent\n",
      "agent\n",
      "now a file\n",
      "not committed\n",
      null,
    ]);
    expect(get(p, "far.txt")).toBe("owner, far away from all of it\n");
    if (!folds) expect([get(p, "case.txt"), get(p, "Case.txt")]).toEqual(["owner\n", "agent\n"]);
  }, 20000);
  // Only where case counts can the owner have both. Git overwrites an ignored file without a word, so it has to be seen here.
  test.skipIf(folds)(
    "an ignored file that differs only in case from one that goes is seen",
    async () => {
      const p = project();
      put(p, "table.dat", "rows\n");
      git(p, "add", "-f", "table.dat");
      git(p, "commit", "-qm", "table");
      const c = await copyOf(p, "Another spelling");
      git(c.path, "mv", "table.dat", "Table.dat");
      commit(c.path, "agent");
      put(p, "Table.dat", "hours of computing");
      expect((await look(c.name)).no).toMatchObject({ why: "way", files: ["Table.dat"] });
      expect(await refusal(bring(c.name))).toContain("in the way");
      expect([get(p, "table.dat"), get(p, "Table.dat")]).toEqual(["rows\n", "hours of computing"]);
    },
    20000,
  );
  test("work that is prepared for a commit stops a merge, but not a simple step forward", async () => {
    const p = project(),
      c = await copyOf(p, "Staged");
    put(c.path, "a.txt", "agent\n");
    put(p, "b.txt", "staged\n");
    git(p, "add", "b.txt");
    expect((await look(c.name)).no).toBeUndefined();
    put(p, "o.txt", "o\n");
    git(p, "add", "o.txt");
    git(p, "commit", "-qm", "owner", "--", "o.txt");
    const l = await look(c.name);
    expect(l.no).toMatchObject({ why: "way", files: ["b.txt"] });
    git(p, "reset", "-q");
    await bring(c.name);
    expect(git(p, "status", "--porcelain")).toBe("M b.txt");
  }, 15000);
  test("conflicts change nothing and are named; the agent is asked to settle them in its copy", async () => {
    const p = project(),
      c = await copyOf(p, "Conflict");
    put(c.path, "a.txt", "agent\n2\n3\n4\n5\n6\n7\n8\n9\n");
    put(c.path, "same.txt", "agent\n");
    put(p, "a.txt", "owner\n2\n3\n4\n5\n6\n7\n8\n9\n");
    put(p, "same.txt", "owner\n");
    commit(p, "owner");
    const before = [state(p), state(c.path)],
      l = await look(c.name);
    expect(l.no).toMatchObject({ why: "conflict", files: ["a.txt", "same.txt"], ask: true });
    expect(await refusal(call("copyIn", { name: c.name, state: l.state }))).toContain("same places");
    expect([state(p), state(c.path)]).toEqual(before);
    expect(await call("copyAsk", { name: c.name, uid: c.u })).toBe(c.u);
    const asked = await until(() => S.get(c.u)?.status === "idle" && S.get(c.u).turns > 1).then(() => items(c.u));
    const text = asked.filter((i) => i.k === "user").at(-1).text;
    for (const x of ["- a.txt", "- same.txt", "git merge main", c.path, "do not push"]) expect(text).toContain(x);
    // What the agent would do now.
    commit(c.path, "agent");
    expect(() => git(c.path, "merge", "main")).toThrow("CONFLICT");
    const half = await look(c.name);
    expect(half.no).toMatchObject({ why: "copy", files: ["a.txt", "same.txt"], ask: true });
    put(c.path, "a.txt", "both\n2\n3\n4\n5\n6\n7\n8\n9\n");
    put(c.path, "same.txt", "both\n");
    commit(c.path, "settled");
    expect((await call("changes", { uid: c.u })).files.map((f: any) => f.path).sort()).toEqual(["a.txt", "same.txt"]);
    await bring(c.name);
    expect([get(p, "a.txt")!.slice(0, 4), get(p, "same.txt")]).toEqual(["both", "both\n"]);
  }, 20000);
  test("hooks run and may refuse, and then everything is as it was", async () => {
    const p = project(),
      c = await copyOf(p, "Hooks"),
      hook = (n: string, body: string) => put(p, `.git/hooks/${n}`, `#!/bin/sh\n${body}\n`, 0o755);
    put(c.path, "a.txt", "agent\n");
    git(c.path, "add", "a.txt");
    put(c.path, "loose.txt", "loose\n");
    put(p, "o.txt", "o\n");
    commit(p, "owner");
    put(p, "b.txt", "unfinished\n");
    hook("pre-commit", 'echo "the tests fail" >&2; exit 1');
    let before = [state(p), state(c.path)];
    expect(await refusal(bring(c.name))).toMatch(/could not be committed[\s\S]*the tests fail/);
    expect([state(p), state(c.path)]).toEqual(before);
    rmSync(join(p, ".git/hooks/pre-commit"));
    hook("pre-merge-commit", 'echo "no merges on Fridays"; exit 1');
    before = [state(p)] as any;
    expect(await refusal(bring(c.name))).toMatch(/The project is as it was\.[\s\S]*no merges on Fridays/);
    expect([state(p)]).toEqual(before as any);
    expect(existsSync(join(p, ".git/MERGE_HEAD"))).toBe(false);
    rmSync(join(p, ".git/hooks/pre-merge-commit"));
    // Git gives up while it writes the files: "as it was" is only said when that is so.
    put(c.path, "zz.txt", "z\n");
    git(c.path, "add", "zz.txt");
    git(c.path, "commit", "-qm", "agent: a file that cannot be written");
    for (const [k, v] of Object.entries({ clean: "cat", smudge: "false", required: "true" })) git(p, "config", `filter.breaks.${k}`, v);
    put(p, ".git/info/attributes", "zz.txt filter=breaks\n");
    const broken = await refusal(bring(c.name)),
      clean = git(p, "status", "--porcelain") === "M b.txt" && !existsSync(join(p, ".git/MERGE_HEAD"));
    expect(broken).toContain(clean ? "The project is as it was." : "It stopped halfway");
    expect(get(p, "b.txt")).toBe("unfinished\n");
    rmSync(join(p, ".git/info/attributes"));
    git(p, "reset", "-q", "--merge");
    git(p, "checkout", "-q", "--", "a.txt");
    for (const f of ["loose.txt", "zz.txt"]) rmSync(join(p, f), { force: true });
    hook("commit-msg", 'echo ran >> "$HOME/hook.log"');
    await bring(c.name);
    expect(readFileSync(join(home, "hook.log"), "utf8")).toBe("ran\n"); // the merge; the work was committed before
    expect([get(p, "loose.txt"), get(p, "b.txt")]).toEqual(["loose\n", "unfinished\n"]);
  }, 20000);
  test("not while something is unfinished, on no branch, or with what Git would lose", async () => {
    const p = project(),
      c = await copyOf(p, "Not now");
    expect((await look(c.name)).no).toMatchObject({ why: "same" });
    put(c.path, "a.txt", "agent\n");
    git(p, "checkout", "-q", "--detach");
    expect((await look(c.name)).no).toMatchObject({ why: "project" });
    git(p, "checkout", "-q", "main");
    git(p, "checkout", "-q", "-b", "side");
    put(p, "b.txt", "side\n");
    commit(p, "side");
    git(p, "checkout", "-q", "main");
    put(p, "b.txt", "main\n");
    commit(p, "main");
    expect(() => git(p, "merge", "side")).toThrow("CONFLICT");
    const m = await look(c.name);
    expect(m.no).toMatchObject({ why: "project" });
    expect(await refusal(call("copyIn", { name: c.name, state: m.state }))).toContain("merge has been begun in the project");
    git(p, "merge", "--abort");
    // A repository that the agent has put into the copy.
    mkdirSync(join(c.path, "tool"));
    git(join(c.path, "tool"), "init", "-q");
    put(c.path, "tool/x.txt", "x\n");
    commit(join(c.path, "tool"), "x");
    expect((await look(c.name)).no).toMatchObject({ why: "nested", files: ["tool/"] });
    rmSync(join(c.path, "tool"), { recursive: true });
    // It goes into the branch that the project is on now, whichever that is.
    git(p, "checkout", "-q", "side");
    await bring(c.name);
    expect([git(p, "branch", "--show-current"), get(p, "a.txt"), get(p, "b.txt")]).toEqual(["side", "agent\n", "side\n"]);
  }, 20000);
  test("commits of another branch that come along are counted; a pointer to a submodule is refused", async () => {
    const p = project();
    git(p, "branch", "old");
    put(p, "two.txt", "2\n");
    commit(p, "second on main");
    const c = await copyOf(p, "Along");
    put(c.path, "a.txt", "agent\n");
    git(p, "checkout", "-q", "old");
    expect(await look(c.name)).toMatchObject({ along: 1, from: "main", onto: "old" });
    git(p, "checkout", "-q", "main");
    const same = await look(c.name);
    expect([same.along, same.from]).toEqual([undefined, undefined]);
    const lib = project();
    git(p, "submodule", "--quiet", "add", lib, "lib");
    commit(p, "with a submodule");
    const d = await copyOf(p, "Submodule");
    git(d.path, "submodule", "--quiet", "update", "--init");
    put(d.path, "lib/a.txt", "inside\n");
    commit(join(d.path, "lib"), "only here");
    commit(d.path, "pointer");
    expect((await look(d.name)).no).toMatchObject({ why: "module", files: ["lib"] });
    git(d.path, "reset", "-q", "--hard", "HEAD~1");
    git(d.path, "submodule", "--quiet", "update");
    put(d.path, "a.txt", "beside\n");
    await bring(d.name);
    expect(get(p, "a.txt")).toBe("beside\n");
    await away(d.name); // also with a submodule in it
    expect(existsSync(d.path)).toBe(false);
  }, 20000);
  test("a yes holds only for what was shown", async () => {
    const p = project(),
      c = await copyOf(p, "Stale");
    put(c.path, "a.txt", "agent\n");
    for (const change of [
      () => put(c.path, "a.txt", "agent, later\n"),
      () => put(c.path, "more.txt", "m\n"),
      () => commit(c.path, "agent"),
      () => (put(p, "o.txt", "o\n"), commit(p, "owner")),
      () => git(p, "checkout", "-q", "-b", "other"),
    ]) {
      const { state: s } = await look(c.name);
      change();
      const was = state(p);
      for (const m of ["copyIn", "copyAway"]) expect(await refusal(call(m, { name: c.name, state: s }))).toContain("Look again");
      expect(state(p)).toEqual(was);
      expect(existsSync(c.path)).toBe(true);
    }
  }, 20000);
});

describe("throw away", () => {
  test("says exactly what would be lost, and takes nothing else", async () => {
    const p = project(),
      c = await copyOf(p, "Lost");
    put(c.path, "a.txt", "one\n");
    commit(c.path, "kept elsewhere");
    git(c.path, "branch", "agent-made");
    put(c.path, "a.txt", "two\n");
    commit(c.path, "only here");
    put(c.path, "a.txt", "three\n");
    put(c.path, "new.txt", "n\n");
    put(c.path, "run.dat", "ignored");
    const l = await look(c.name);
    expect(l.lost.commits.map((x: any) => x.text)).toEqual(["only here"]);
    expect(l.lost.files.sort()).toEqual(["a.txt", "new.txt"]);
    expect(l.ignored).toMatchObject({ n: 1, some: [{ path: "run.dat" }] });
    const before = state(p);
    expect(await call("copyAway", { name: c.name, state: l.state })).toEqual({ branch: null });
    expect(existsSync(c.path)).toBe(false);
    expect(branches(p)).toEqual(["agent-made", "main"]);
    expect(state(p)).toEqual(before);
    await until(() => S.get(c.u).copy.gone);
    expect(S.get(c.u).copy.gone).toStartWith("Its separate copy was thrown away on ");
  }, 15000);
  test("a branch that the agent made stays, and without Baton's own branch nothing is removed", async () => {
    const p = project(),
      c = await copyOf(p, "Own branch"),
      own = git(c.path, "branch", "--show-current");
    git(c.path, "checkout", "-q", "-b", "fix/agent");
    put(c.path, "a.txt", "agent\n");
    commit(c.path, "on its own branch");
    const l = await look(c.name);
    expect(l).toMatchObject({ branch: "fix/agent", stays: "fix/agent", lost: { commits: [], files: [] } });
    git(c.path, "branch", "-m", own, "renamed");
    const r = await look(c.name);
    expect(r.keep).toContain("no longer exists; it is on fix/agent now");
    expect(await refusal(call("copyAway", { name: c.name, state: r.state }))).toContain("only what it made itself");
    expect(existsSync(c.path)).toBe(true);
    git(c.path, "branch", "-m", "renamed", own);
    await away(c.name);
    expect(branches(p)).toEqual(["fix/agent", "main"]);
  }, 15000);
  test("only what Baton made: no other folder, no link, no name that leads out", async () => {
    const p = project();
    git(p, "worktree", "add", "-q", "-b", "baton/fake", join(home, "outside"));
    symlinkSync(join(home, "outside"), join(copies, "outside-fake"));
    mkdirSync(join(copies, "plain-0000"));
    put(copies, "plain-0000/x.txt", "x");
    for (const name of ["../outside", "outside-fake", "plain-0000", "..", ".", "", "nosuch", "a/b", null, 7])
      for (const m of ["copyLook", "copyIn", "copyAway", "copyAsk"])
        expect(await refusal(call(m, { name, state: "x" }))).toMatch(/no such copy|no longer knows|no longer exists/);
    expect([existsSync(join(home, "outside/a.txt")), existsSync(join(copies, "plain-0000/x.txt")), branches(p)]).toEqual([
      true,
      true,
      ["baton/fake", "main"],
    ]);
    // A copy whose own link was turned to another repository, with settings that would run something.
    const c = await copyOf(p, "Turned"),
      evil = project();
    put(evil, ".git/worktrees/x/gitdir", join(c.path, ".git") + "\n");
    put(evil, ".git/worktrees/x/commondir", "../..\n");
    put(evil, ".git/worktrees/x/HEAD", "ref: refs/heads/main\n");
    git(evil, "config", "core.fsmonitor", `touch ${join(home, "ran")}`);
    writeFileSync(join(c.path, ".git"), `gitdir: ${join(evil, ".git/worktrees/x")}\n`);
    expect(await refusal(look(c.name))).toContain("does not belong to");
    expect(existsSync(join(home, "ran"))).toBe(false);
  }, 15000);
  test("never while an agent works there, and not under a terminal", async () => {
    const p = project(),
      c = await copyOf(p, "Busy");
    put(c.path, "a.txt", "agent\n");
    const l = await look(c.name);
    await call("send", { uid: c.u, text: "long work" });
    await until(() => S.get(c.u).status === "working");
    const b = await look(c.name);
    expect(b).toMatchObject({ no: { why: "busy" }, keep: "Claude 1 is working in this copy." });
    for (const m of ["copyIn", "copyAway", "copyAsk"])
      expect(await refusal(call(m, { name: c.name, state: l.state }))).toContain("is working in this copy");
    await call("interrupt", { uid: c.u });
    await idle(c.u);
    // The same session, open in a terminal.
    await call("release", { uid: c.u });
    const t = Bun.spawn(["sleep", "60"]),
      f = join(home, `.claude/sessions/${t.pid}.json`);
    writeFileSync(f, JSON.stringify({ pid: t.pid, sessionId: c.u.split(":")[1], status: "idle", kind: "interactive" }));
    await until(() => S.get(c.u)?.owner === "external", 9000);
    expect((await look(c.name)).keep).toContain("open in a terminal");
    expect(await refusal(away(c.name))).toContain("open in a terminal");
    t.kill();
    rmSync(f);
    await until(() => S.get(c.u)?.owner !== "external", 9000);
    await away(c.name);
    expect(existsSync(c.path)).toBe(false);
  }, 30000);
  test("a message that comes while a copy is being brought in waits for the end of it", async () => {
    const p = project(),
      c = await copyOf(p, "Meanwhile");
    put(p, ".git/hooks/pre-commit", "#!/bin/sh\nsleep 1.2\n", 0o755);
    put(c.path, "a.txt", "agent\n");
    const { state: s } = await look(c.name),
      going = call("copyIn", { name: c.name, state: s });
    await Bun.sleep(400);
    expect(await refusal(call("copyAway", { name: c.name, state: s }))).toContain("being brought into its project");
    expect(await refusal(start("claude-1", "x", { cwd: c.path }))).toContain("being brought into its project");
    const sent = call("send", { uid: c.u, text: "and now" });
    await Bun.sleep(200);
    expect((await items(c.u)).some((i) => i.text === "and now")).toBe(false);
    await going;
    await sent;
    await has(c.u, "You said and now");
    expect(get(p, "a.txt")).toBe("agent\n");
  }, 15000);
});

describe("what is left over", () => {
  test("the list has all copies, also without session, project or Git", async () => {
    const p = project("listed"),
      a = await copyOf(p, "In the list"),
      b = await copyOf(p, "Without a project");
    put(a.path, "a.txt", "agent\n");
    commit(a.path, "agent");
    put(a.path, "new.txt", "n\n");
    let l = await call("copies");
    const row = l.find((r: any) => r.name === a.name);
    expect(row).toMatchObject({ title: "In the list", uid: a.u, project: p, onto: "main", commits: 1, dirty: 1 });
    expect(row.bytes).toBeGreaterThan(1000);
    expect(Date.now() - row.at).toBeLessThan(60_000);
    put(copies, "loose-0001/x.txt", "x"); // a folder that is no copy at all, or no longer
    l = await call("copies");
    expect(l.find((r: any) => r.name === "loose-0001")).toMatchObject({ project: null, lost: expect.stringContaining("no longer knows") });
    // A copy from before Baton took notes, and without its session.
    const n = JSON.parse(readFileSync(join(data, "copies.json"), "utf8"));
    expect(n[a.name]).toMatchObject({ repo: p, from: "main", base: git(p, "rev-parse", "HEAD") });
    // The project of the other one goes.
    const q = project("goes"),
      d = await copyOf(q, "Orphan");
    put(d.path, "a.txt", "still here\n");
    rmSync(q, { recursive: true });
    l = await call("copies");
    expect(l.find((r: any) => r.name === d.name)).toMatchObject({ project: q, lost: expect.stringContaining("goes was moved or deleted") });
    expect(await refusal(look(d.name))).toContain("was moved or deleted");
    expect(get(d.path, "a.txt")).toBe("still here\n");
    expect((await call("changes", { uid: d.u })).repo).toBeNull();
    await away(b.name);
    expect((await call("copies")).some((r: any) => r.name === b.name)).toBe(false);
  }, 20000);
  test("when a copy can only be removed in part, what is left is named, folder and branch, without wrong advice", async () => {
    const p = project(),
      c = await copyOf(p, "Stubborn"),
      own = git(c.path, "branch", "--show-current");
    put(c.path, "a.txt", "agent\n");
    commit(c.path, "stays on the branch");
    put(c.path, "shut/x.txt", "x\n");
    chmodSync(join(c.path, "shut"), 0o555);
    const said = await refusal(away(c.name));
    expect(said).toMatch(/could not remove the copy[\s\S]*Permission denied/);
    chmodSync(join(c.path, "shut"), 0o755);
    expect(get(c.path, "shut/x.txt")).toBe("x\n");
    // Git has forgotten the copy by now. Baton says so, then and later, and what the owner can do.
    for (const t of [said, (await call("copies")).find((r: any) => r.name === c.name).lost, await refusal(look(c.name))]) {
      expect(t).toContain("no longer knows");
      expect(t).toContain(`worktrees/${c.name}`);
      expect(t).toContain(`git branch -D ${own}`);
      expect(t).not.toMatch(/worktree repair|moved or deleted/);
    }
    expect(git(p, "show", `${own}:a.txt`)).toBe("agent");
    expect(S.get(c.u).copy.gone).toBeUndefined();
  }, 15000);
  test("an agent that does not start leaves no copy behind", async () => {
    const p = project(),
      was = readdirSync(copies).length;
    git(p, "worktree", "prune");
    writeFileSync(join(home, "fail-start"), "");
    expect(await refusal(start("claude-1", "hello", { cwd: p, worktree: true, title: "Fails", confirm: [`trust:${p}`] }))).not.toStartWith(
      "allowed",
    );
    rmSync(join(home, "fail-start"));
    expect(readdirSync(copies).length).toBe(was);
    expect(branches(p)).toEqual(["main"]);
  }, 15000);
  test("the rules of the company's account outlive a copy, and work goes on in the project", async () => {
    const cv = join(h.wb, "personal-site");
    git(cv, "init", "-q");
    commit(cv, "start");
    const c = await copyOf(cv, "Personal", "claude-1");
    put(c.path, "secret.txt", "personal\n");
    await bring(c.name);
    await away(c.name);
    await until(() => S.get(c.u).copy.gone);
    for (const m of ["handoff", "crosscheck"])
      expect(await refusal(call(m, { uid: c.u, account: "claude-work", mode: "brief" }))).toMatch(/may not (receive|be used)/);
    // Another agent goes on where the work is now.
    const n = await call("handoff", { uid: c.u, account: "claude-2", mode: "brief", instruction: "go on" });
    await idle(n);
    expect(S.get(n).cwd).toBe(cv);
    expect(S.get(n).copy).toBeUndefined();
    expect((await items(n))[0].text).toContain("Its separate copy was brought into main and removed");
  }, 15000);
  test("an agent of another kind stays readable, too", async () => {
    const p = project(),
      c = await copyOf(p, "Antigravity", "gemini-antigravity");
    put(c.path, "a.txt", "agent\n");
    await call("release", { uid: c.u });
    await away(c.name);
    await until(() => S.get(c.u).copy?.gone);
    expect((await items(c.u)).some((i) => i.text === "Echo: hello")).toBe(true);
    expect(await refusal(call("send", { uid: c.u, text: "x" }))).toContain("was thrown away");
    expect(existsSync(dirname(c.path))).toBe(true);
  }, 15000);
});
