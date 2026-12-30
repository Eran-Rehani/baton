// Separate copies: nothing of the owner's is lost, and what Baton says afterwards is true, also when something happens in between.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commit, copyOf, get, git, look, project, put, refusal, state } from "./copies-kit.ts";
import { S, call, down, extra, home, items, until, up } from "./harness.ts";

extra.BATON_HOOK_TIME = "3000";
beforeAll(up, 15000);
afterAll(down);
const bring = async (name: string) => call("copyIn", { name, state: (await look(name)).state }),
  away = async (name: string) => call("copyAway", { name, state: (await look(name)).state }),
  hook = (p: string, n: string, body: string) => put(p, `.git/hooks/${n}`, `#!/bin/sh\n${body}\n`, 0o755),
  /** For Git in a hook that means another folder. */ free = "env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE -u GIT_PREFIX",
  /** The project has moved on, so that bringing in is a real merge. */ goOn = (p: string) => (put(p, "o.txt", "o\n"), commit(p, "owner"));
/** Runs something at the moment when Baton asks Git in the project for its status, with this word in the question. Once. A file that only
 * looks changed makes Git ask a filter of the project, and the filter does it. */
function between(p: string, word: string, body: string) {
  const armed = join(home, `armed-${Math.random().toString(36).slice(2)}`),
    file = armed + ".sh";
  writeFileSync(armed, "");
  put(
    home,
    file.slice(home.length + 1),
    `#!/bin/sh\nif [ "$(pwd -P)" = "${p}" ] && ps -o args= -p $PPID | grep -q -e "${word}" && rm "${armed}" 2>/dev/null; then\n${body}\nfi\ncat\n`,
    0o755,
  );
  git(p, "config", "filter.between.clean", file);
  put(p, ".git/info/attributes", "a.txt filter=between\n");
  utimesSync(join(p, "a.txt"), new Date(), new Date(Date.now() - 60_000));
  return armed;
}

describe("a merge that is not accepted", () => {
  test("work that was prepared for a commit meanwhile is not deleted, and the way out that is named keeps it", async () => {
    const p = project(),
      c = await copyOf(p, "Staged meanwhile");
    put(c.path, "a.txt", "agent\n");
    goOn(p);
    hook(p, "pre-merge-commit", "echo mine > mine.txt; git add mine.txt; exit 1");
    const said = await refusal(bring(c.name));
    expect(said).toContain("has not undone it");
    expect(said).toContain("\nmine.txt\n");
    expect(said).not.toContain("as it was");
    expect([get(p, "mine.txt"), git(p, "show", ":mine.txt"), existsSync(join(p, ".git/MERGE_HEAD"))]).toEqual(["mine\n", "mine", true]);
    git(p, "restore", "--staged", "--", "mine.txt");
    git(p, "merge", "--abort");
    expect([git(p, "status", "--porcelain"), get(p, "mine.txt")]).toEqual(["?? mine.txt", "mine\n"]);
    // Without such work the merge is undone, as before.
    hook(p, "pre-merge-commit", "exit 1");
    expect(await refusal(bring(c.name))).toContain("The project is as it was.");
    expect([git(p, "status", "--porcelain"), existsSync(join(p, ".git/MERGE_HEAD"))]).toEqual(["?? mine.txt", false]);
  }, 20000);
  test("a merge that somebody else begins in the last moment stays, even one of the same commit", async () => {
    const p = project(),
      c = await copyOf(p, "Theirs");
    put(c.path, "a.txt", "agent\n");
    commit(c.path, "agent");
    goOn(p);
    const own = git(c.path, "branch", "--show-current"),
      armed = between(p, "--untracked-files=all", `${free} git merge -q --no-commit ${own} </dev/null >/dev/null 2>&1`),
      said = await refusal(bring(c.name));
    expect(existsSync(armed)).toBe(false);
    expect(said).toContain("Somebody else has begun a merge");
    expect(said).not.toContain("as it was");
    expect([existsSync(join(p, ".git/MERGE_HEAD")), git(p, "diff", "--cached", "--name-only")]).toEqual([true, "a.txt"]);
  }, 20000);
  test("a new file that was left behind is named, also one that Git ignores", async () => {
    const p = project(),
      c = await copyOf(p, "Halfway");
    put(c.path, "left.txt", "l\n");
    put(c.path, "left.dat", "l\n");
    put(c.path, "zz.txt", "z\n");
    git(c.path, "add", "-f", ".");
    commit(c.path, "agent");
    for (const [k, v] of Object.entries({ clean: "cat", smudge: "false", required: "true" })) git(p, "config", `filter.breaks.${k}`, v);
    put(p, ".git/info/attributes", "zz.txt filter=breaks\n");
    const said = await refusal(bring(c.name));
    expect([get(p, "left.txt"), get(p, "left.dat")]).toEqual(["l\n", "l\n"]); // what Git does here
    expect(said).toContain("It stopped halfway");
    for (const f of ["left.txt", "left.dat"]) expect(said).toContain(`\n${f}\n`);
  }, 15000);
});

describe("meanwhile", () => {
  test.concurrent(
    "two copies of one project: the second waits for the first, and the project is whole",
    async () => {
      const p = project(),
        a = await copyOf(p, "First"),
        b = await copyOf(p, "Second");
      put(a.path, "one.txt", "1\n");
      put(b.path, "two.txt", "2\n");
      goOn(p);
      hook(p, "pre-merge-commit", `touch "$HOME/two-on"; while [ ! -e "$HOME/two-go" ]; do sleep 0.05; done`);
      const [x, y] = [await look(a.name), await look(b.name)],
        going = call("copyIn", { name: a.name, state: x.state });
      await until(() => existsSync(join(home, "two-on")));
      const said = [];
      for (const m of ["copyIn", "copyAway"]) said.push(await refusal(call(m, { name: b.name, state: y.state })));
      writeFileSync(join(home, "two-go"), "");
      expect(await going).toMatchObject({ onto: "main" });
      for (const s of said) expect(s).toContain("Another copy is being brought into this project");
      expect([git(p, "status", "--porcelain"), get(p, "one.txt"), get(p, "two.txt")]).toEqual(["", "1\n", null]);
      await bring(b.name);
      expect([git(p, "status", "--porcelain"), get(p, "two.txt")]).toEqual(["", "2\n"]);
    },
    20000,
  );
  test.concurrent(
    "the project goes to another branch, or on, while a hook runs: nothing goes where it was not shown",
    async () => {
      for (const [body, word] of [
        ["checkout -q -b other", "is on other now, no longer on main"],
        ["commit -q --allow-empty --no-verify -m owner", "there are new commits"],
      ]) {
        const p = project(),
          c = await copyOf(p, "Switched");
        put(c.path, "a.txt", "agent\n");
        hook(p, "pre-commit", `${free} git -C "${p}" ${body}`);
        const said = await refusal(bring(c.name));
        expect(said).toContain(word);
        expect(said).toContain("The work is committed in the copy.");
        expect([get(p, "a.txt")!.slice(0, 2), git(p, "status", "--porcelain"), git(c.path, "status", "--porcelain")]).toEqual([
          "1\n",
          "",
          "",
        ]);
        rmSync(join(p, ".git/hooks/pre-commit"));
        await bring(c.name);
        expect(get(p, "a.txt")).toBe("agent\n");
      }
    },
    25000,
  );
  test.concurrent(
    "a hook that runs too long after the commit and after the merge: both are there, and that is said",
    async () => {
      const p = project(),
        c = await copyOf(p, "Slow");
      put(c.path, "a.txt", "agent\n");
      goOn(p);
      hook(p, "post-commit", "exec sleep 6");
      hook(p, "post-merge", "exec sleep 6");
      const r = await bring(c.name);
      expect(r).toMatchObject({ onto: "main", note: expect.stringContaining("hook") });
      expect([get(p, "a.txt"), git(p, "status", "--porcelain"), git(c.path, "status", "--porcelain")]).toEqual(["agent\n", "", ""]);
      expect(existsSync(join(p, ".git/MERGE_HEAD"))).toBe(false);
      expect((await look(c.name)).no.why).toBe("in");
    },
    25000,
  );
  test.concurrent(
    "a file that is saved after the first check is not deleted unseen",
    async () => {
      const p = project(),
        c = await copyOf(p, "Saved late");
      put(c.path, "a.txt", "agent\n");
      const { state: s } = await look(c.name),
        armed = between(p, "--untracked-files=no", `echo late > "${c.path}/late.txt"`);
      expect(await refusal(call("copyAway", { name: c.name, state: s }))).toContain("Look again");
      expect([existsSync(armed), get(c.path, "late.txt")]).toEqual([false, "late\n"]);
      expect((await look(c.name)).lost.files.sort()).toEqual(["a.txt", "late.txt"]);
    },
    15000,
  );
});

describe("what a yes to throwing away rests on", () => {
  test("two copies with the same commit: when one is gone, the old yes for the other does not count", async () => {
    const p = project(),
      a = await copyOf(p, "Twin one"),
      b = await copyOf(p, "Twin two");
    put(a.path, "a.txt", "agent\n");
    const id = commit(a.path, "in both");
    git(b.path, "merge", "-q", "--ff-only", id);
    const [x, y] = [await look(a.name), await look(b.name)];
    expect([x.lost.commits, y.lost.commits]).toEqual([[], []]);
    // Both at once: at most one of them.
    const said = await Promise.all([a, b].map((c, i) => refusal(call("copyAway", { name: c.name, state: [x, y][i].state }))));
    expect(said.filter((t) => t.startsWith("allowed")).length).toBe(1);
    const left = existsSync(a.path) ? a : b;
    expect(await refusal(call("copyAway", { name: left.name, state: (left === a ? x : y).state }))).toContain("Look again");
    expect((await look(left.name)).lost.commits.map((c: any) => c.text)).toEqual(["in both"]);
  }, 20000);
  test("what Git ignores counts as far as it was shown, and a small file is not hidden behind large folders", async () => {
    const p = project();
    put(p, ".gitignore", "*.dat\nout*/\n.env\n");
    commit(p, "ignore");
    const c = await copyOf(p, "Ignored");
    for (let i = 0; i < 8; i++) put(c.path, `out${i}/x.bin`, "x".repeat(20_000 + i * 5000));
    put(c.path, ".env", "KEY=1\n");
    const l = await look(c.name);
    expect([l.ignored.n, l.ignored.some.length, l.ignored.rest]).toEqual([9, 6, [".env", "out0/", "out1/"]]);
    put(c.path, "out7/x.bin", "x".repeat(200_000));
    expect(await refusal(call("copyAway", { name: c.name, state: l.state }))).toContain("Look again");
    const m = await look(c.name);
    put(c.path, ".env", "KEY=22\n");
    expect(await refusal(call("copyAway", { name: c.name, state: m.state }))).toContain("Look again");
    await away(c.name);
  }, 15000);
  test("the note names the commit that is gone, not the one that stays", async () => {
    const p = project(),
      c = await copyOf(p, "Rescue"),
      start = git(p, "rev-parse", "HEAD");
    put(c.path, "a.txt", "lost\n");
    const gone = commit(c.path, "goes");
    git(c.path, "checkout", "-q", "-b", "fix/agent", start);
    put(c.path, "b.txt", "stays\n");
    const kept = commit(c.path, "stays");
    expect((await look(c.name)).lost.commits.map((x: any) => x.text)).toEqual(["goes"]);
    await away(c.name);
    const note = (await items(c.u)).find((i) => JSON.stringify(i).includes("was thrown away")),
      text = JSON.stringify(note);
    expect(text).toContain(`git branch rescued ${gone}`);
    expect(text).not.toContain(kept);
    expect(text).not.toContain("two weeks");
    git(p, "branch", "rescued", gone);
    expect(git(p, "show", "rescued:a.txt")).toBe("lost");
  }, 15000);
  test("commits inside a submodule that were pushed nowhere", async () => {
    const p = project(),
      lib = project();
    git(p, "submodule", "--quiet", "add", lib, "deep/lib");
    commit(p, "with a submodule");
    const c = await copyOf(p, "Module"),
      sub = join(c.path, "deep/lib");
    git(c.path, "submodule", "--quiet", "update", "--init");
    expect((await look(c.name)).lost).toEqual({ commits: [], files: [] });
    git(sub, "checkout", "-q", "-b", "work");
    put(sub, "a.txt", "inside\n");
    const id = commit(sub, "only in here");
    git(sub, "checkout", "-q", "--detach", "HEAD~1");
    const l = await look(c.name);
    expect(l.dirty).toEqual([]);
    expect(l.lost.commits.map((x: any) => x.text)).toEqual(["deep/lib: only in here"]);
    expect(l.no).toMatchObject({ why: "copy" });
    // Not committed in there: Git would not bring that in either.
    put(sub, "b.txt", "open\n");
    expect(await look(c.name)).toMatchObject({ behind: ["deep/lib"], lost: { files: ["deep/lib"] } });
    git(sub, "checkout", "-q", "--", ".");
    // The project's own clone has it now.
    git(join(p, "deep/lib"), "fetch", "-q", sub, "work:work");
    expect(git(join(p, "deep/lib"), "rev-parse", "work")).toBe(id);
    expect((await look(c.name)).lost.commits).toEqual([]);
    await away(c.name);
    expect(existsSync(c.path)).toBe(false);
  }, 20000);
  test("a copy of the copy, inside it in an ignored folder", async () => {
    const p = project(),
      c = await copyOf(p, "Inside"),
      sub = join(c.path, "out/sub");
    git(c.path, "worktree", "add", "-q", "--detach", sub);
    expect((await look(c.name)).no.why).toBe("same");
    put(sub, "found.txt", "f\n");
    commit(sub, "on no branch");
    put(sub, "open.txt", "o\n");
    const l = await look(c.name);
    expect(l.lost.files).toEqual(["out/sub/open.txt"]);
    expect(l.lost.commits.map((x: any) => x.text)).toEqual(["out/sub: on no branch"]);
    expect(l.no).toMatchObject({ why: "copy" });
  }, 15000);
  test("more commits than can be named are counted", async () => {
    const p = project(),
      c = await copyOf(p, "Many"),
      own = git(c.path, "branch", "--show-current"),
      lines = Array.from({ length: 305 }, (_, i) => {
        const from = i ? "" : `from ${git(p, "rev-parse", "HEAD")}\n`;
        return `commit refs/heads/${own}\ncommitter T <t@example.org> ${1700000000 + i} +0000\ndata 2\nc\n${from}`;
      });
    const r = Bun.spawnSync(["git", "-C", c.path, "fast-import", "--quiet"], { stdin: Buffer.from(lines.join("\n") + "\n") });
    expect(r.exitCode).toBe(0);
    const { lost } = await look(c.name);
    expect([lost.commits.length, lost.more]).toEqual([300, 5]);
  }, 15000);
});

describe("what a look says", () => {
  test("it runs no hooks, neither the project's nor some from the copy", async () => {
    const p = project(),
      c = await copyOf(p, "Quiet");
    git(p, "config", "core.hooksPath", "tools");
    put(c.path, "tools/post-index-change", `#!/bin/sh\necho ran >> "${home}/hooks-ran"\n`, 0o755);
    put(c.path, "a.txt", "agent\n");
    expect((await look(c.name)).files).toBe(2);
    expect(existsSync(join(home, "hooks-ran"))).toBe(false);
  }, 15000);
  test("a merge driver that keeps the project's version is not the same as having it all", async () => {
    const p = project(),
      c = await copyOf(p, "Driver");
    put(c.path, "a.txt", "1\nagent\n");
    commit(c.path, "agent");
    put(p, "a.txt", "1\nowner\n");
    commit(p, "owner");
    git(p, "config", "merge.ours.driver", "true");
    put(p, ".git/info/attributes", "a.txt merge=ours\n");
    const before = state(p),
      l = await look(c.name);
    expect(l.no).toMatchObject({ why: "project", files: ["a.txt"] });
    expect(l.no.text).toContain("keep its own version");
    expect(await refusal(call("copyIn", { name: c.name, state: l.state }))).toContain("keep its own version");
    expect(state(p)).toEqual(before);
    // The driver alone does not raise the alarm: here the project has the change, in a commit of its own.
    const d = await copyOf(p, "Same");
    put(d.path, "b.txt", "both\n");
    commit(d.path, "agent");
    put(p, "b.txt", "both\n");
    commit(p, "owner, the same");
    expect((await look(d.name)).no).toMatchObject({ why: "in" });
  }, 15000);
  test("work that is stashed, on another branch, taken back, or hidden from Git", async () => {
    const p = project(),
      c = await copyOf(p, "Elsewhere"),
      own = git(c.path, "branch", "--show-current");
    expect((await look(c.name)).no).toEqual({ why: "same", text: "Nothing has been changed in this copy." });
    put(c.path, "a.txt", "agent\n");
    git(c.path, "stash", "-q");
    expect((await look(c.name)).no).toMatchObject({ why: "same", text: expect.stringContaining("stashed (git stash list shows it)") });
    git(c.path, "stash", "drop", "-q");
    git(c.path, "checkout", "-q", "-b", "fix/there");
    put(c.path, "a.txt", "agent\n");
    commit(c.path, "there");
    git(c.path, "checkout", "-q", own);
    expect((await look(c.name)).no).toMatchObject({ why: "same", text: expect.stringContaining("is on fix/there, and stays") });
    git(p, "branch", "-D", "fix/there");
    expect((await look(c.name)).no.text).toContain("were taken back");
    git(c.path, "update-index", "--assume-unchanged", "a.txt");
    git(c.path, "update-index", "--skip-worktree", "b.txt");
    expect((await look(c.name)).behind).toEqual([]); // only marked, not changed
    put(c.path, "a.txt", "hidden\n");
    put(c.path, "b.txt", "hidden too\n");
    const l = await look(c.name);
    expect(l).toMatchObject({ no: { why: "copy", files: ["a.txt", "b.txt"] }, behind: ["a.txt", "b.txt"], dirty: [] });
    expect(l.lost.files).toEqual(["a.txt", "b.txt"]);
    // Other work can come in; these two stay where they are.
    mkdirSync(join(c.path, "new"));
    put(c.path, "new/n.txt", "n\n");
    await bring(c.name);
    expect([get(p, "new/n.txt"), get(p, "b.txt")]).toEqual(["n\n", "b\n"]);
    expect((await look(c.name)).no.why).toBe("copy");
    await until(() => S.get(c.u).copy.in === "main"); // the list of sessions hears it a moment later
  }, 25000);
});
