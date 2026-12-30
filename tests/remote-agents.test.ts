// Agents on the owner's other machines: they work there, with the login they have there. Closed results stay closed, the cluster gets nothing
// without a yes, and nobody works there under another name than here.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeSsh } from "./fake-ssh.ts";
import { S, TOKEN, call, data, down, extra, has, home, idle, items, portOf, say, start, th, until, up } from "./harness.ts";

const R = (...p: string[]) => join(home, "remote", ...p),
  why = (p: Promise<any>) =>
    p.then(
      (r) => "allowed: " + JSON.stringify(r),
      (e: any) => e.message as string,
    ),
  /** Starts it with everything answered that the owner is asked. */
  begin = async (x: any = {}) => {
    const p = { account: "claude-work", place: "cluster", cwd: R("runs"), prompt: "hello", ...x };
    try {
      return (await call("start", p)) as string;
    } catch (e: any) {
      if (!e.v?.confirm) throw e;
      return (await call("start", { ...p, confirm: e.v.confirm.map((c: any) => c.key) })) as string;
    }
  },
  ran = (d = ".claude-work") => JSON.parse(readFileSync(R(d, "last-run.json"), "utf8")),
  logged = () => readFileSync(join(home, "ssh.log"), "utf8").trim().split("\n");
const git = (...a: string[]) =>
  Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "init.defaultBranch=main", ...a], {
    cwd: R("runs"),
    env: { PATH: process.env.PATH!, HOME: home, GIT_CONFIG_NOSYSTEM: "1" },
  });

beforeAll(async () => {
  Object.assign(extra, fakeSsh(home));
  writeFileSync(R("runs/model.py"), "dt = 1\n");
  git("init", "-q");
  git("add", "model.py");
  git("commit", "-qm", "first");
  writeFileSync(R("runs/model.py"), "dt = 0.5\n");
  await up();
}, 15000);
afterAll(down);

test("what a machine has, and who is signed in there", async () => {
  const machines = (await call("boot")).machines;
  expect(machines.filter((m: any) => m.can.agents).map((m: any) => m.id)).toEqual(["cluster", "windows", "handheld"]);
  writeFileSync(R(".claude/who.json"), JSON.stringify({ loggedIn: true, email: "somebody@example.org", orgId: "o" }));
  writeFileSync(R(".claude-secondary/who.json"), JSON.stringify({ loggedIn: false }));
  const t = await call("agentsThere", { id: "cluster" });
  expect(t).toEqual({ installed: true, version: "2.9.9", accounts: { "claude-1": "other", "claude-2": "out", "claude-work": "in" } });
  expect(JSON.stringify(t)).not.toContain("example.org"); // no address leaves the comparison
  expect(await call("agentsThere", { id: "windows" })).toMatchObject({ installed: true }); // on its second address, in its Linux
  expect((await call("agentsThere", { id: "handheld" })).why).toContain("not reachable");
  rmSync(R(".local/bin/claude"));
  try {
    expect(await call("agentsThere", { id: "cluster" })).toEqual({ installed: false, accounts: {} });
    expect(await why(begin())).toContain("not installed on Cluster");
  } finally {
    fakeSsh(home);
  }
});
test("a conversation on the cluster", async () => {
  // The folder is a new place, also when the same path is known here.
  const e = await call("start", { account: "claude-work", place: "cluster", cwd: R("empty"), prompt: "hello" }).catch((e) => e);
  expect(e.v.confirm.map((c: any) => c.key)).toEqual([`trust:cluster:${R("empty")}`]);
  const u = await begin({ access: "full" });
  await has(u, "You said hello");
  expect(S.get(u)).toMatchObject({ place: "cluster", cwd: R("runs"), access: "ask", account: "claude-work" });
  // It ran there: with that machine's profile, without a key from this Mac, and below the level that was asked for.
  const r = ran();
  expect(r.config).toBe(R(".claude-work"));
  expect(r.env.filter((k: string) => /API_KEY|ANTHROPIC|BATON/.test(k))).toEqual([]);
  expect(r.args[r.args.indexOf("--permission-mode") + 1]).toBe("manual");
  expect(r.args).not.toContain("--allow-dangerously-skip-permissions");
  expect(r.args).not.toContain("--mcp-config"); // the door to the connected accounts is on this Mac only
  expect(r.args.join(" ")).toContain("Read(//**/*sealed-runs*/**)");
  expect(existsSync(join(home, ".claude-work/last-run.json"))).toBe(false);
  // The rest of the conversation comes back too, from the transcript that lies there.
  await say(u, "again");
  const copy = join(data, "remote/cluster/claude-work", `${u.split(":")[1]}.jsonl`);
  await until(() => existsSync(copy) && readFileSync(copy, "utf8").includes("You said again"));
  await call("configure", { uid: u, set: { access: "full" } });
  expect((await idle(u)).access).toBe("ask");
  // Stopped and continued: the same conversation, on the same machine.
  await call("release", { uid: u });
  await say(u, "third");
  expect((await items(u)).filter((i) => i.k === "user").map((i) => i.text)).toEqual(["hello", "again", "third"]);
  expect(ran().args).toContain("--resume");
});
test("closed results cannot be reached, by no way", async () => {
  expect(await why(begin({ cwd: R("sealed-runs/out") }))).toContain("stay");
  expect(await why(begin({ cwd: R("innocent") }))).toContain("stay"); // a link to them
  expect(await why(begin({ cwd: "~" }))).toBe("Results that stay closed lie in this folder. Choose one beside them.");
  mkdirSync(R("other/deep"), { recursive: true });
  symlinkSync(R("sealed-runs/out"), R("other/deep/harmless"));
  expect(await why(begin({ cwd: R("other") }))).toContain("Results that stay closed");
  rmSync(R("other"), { recursive: true });
  expect(await why(begin({ cwd: R("nowhere") }))).toContain("There is no folder");
  const u = await begin();
  await has(u, "You said hello");
  for (const c of ["cat ../sealed-runs/out/result.txt", "ls ../SEALED-RUNS", "sacct --name scan_EMBARGO_b"]) {
    await call("send", { uid: u, text: `shell ${c}` });
    await has(u, "Refused");
    const it = await items(u);
    expect(JSON.stringify(it)).toContain("stay closed until they are scored");
  }
  await say(u, "shell ls", "Ran ls");
});
test("jobs of the cluster are for the lead only", async () => {
  mkdirSync(join(th, "research/coordination"), { recursive: true });
  writeFileSync(
    join(th, "research/coordination/ACTIVE.md"),
    "# Active research responsibility (lease)\nholder: claude-opus-5.6\ninterface: Claude Code, claude-1\naccount: claude-1\nsession: 11111111-2222-4333-8444-555555555555\nstatus: active\nsince: 2026-12-24 12:01 IST\nprevious: none\n",
  );
  const u = await begin();
  await has(u, "You said hello");
  await call("send", { uid: u, text: "shell sbatch run.sh" });
  await has(u, "Refused");
  await say(u, "shell squeue --me", "Ran squeue --me");
  rmSync(join(th, "research"), { recursive: true });
});
test("files, changes and names of files come from there", async () => {
  const u = await begin(),
    id = u.split(":")[1];
  await has(u, "You said hello");
  const c = await call("changes", { uid: u });
  expect(c.repo).toBe(R("runs"));
  expect(c.files.map((f: any) => f.path).sort()).toEqual(["fields.bin", "model.py", "scan-01/", "עברית קובץ.txt"].sort());
  expect(c.files.find((f: any) => f.path === "model.py").diff).toContain("+dt = 0.5");
  expect(await call("files", { place: "cluster", cwd: R("runs"), q: "model" })).toEqual(["model.py"]);
  const f = await fetch(`http://127.0.0.1:${portOf()}/upload`, {
    method: "POST",
    headers: { "x-baton-token": TOKEN, "x-name": encodeURIComponent("it's a table.csv"), "content-type": "text/csv" },
    body: "a,b\n1,2\n",
  }).then((r) => r.json());
  await call("send", { uid: u, text: "look", images: [f] });
  const at = R(".baton-files", id, "it's a table.csv");
  await until(() => existsSync(at));
  expect(readFileSync(at, "utf8")).toBe("a,b\n1,2\n");
  await until(() =>
    readFileSync(R(".claude-work/projects", readdirSync(R(".claude-work/projects"))[0], id + ".jsonl"), "utf8").includes(at),
  );
});
test("a folder with a difficult name", async () => {
  const d = R("it's a $(folder); x"),
    u = await begin({ cwd: d });
  await has(u, "You said hello");
  expect(S.get(u).cwd).toBe(d);
});
test("on the PC, in its Linux, at the level that was chosen", async () => {
  const u = await begin({ place: "windows", access: "edits", account: "claude-work" });
  await has(u, "You said hello");
  expect(S.get(u)).toMatchObject({ place: "windows", access: "edits" });
  expect(logged().some((l) => l.startsWith("gpu-pc-lan|") && l.includes("wsl.exe -d Ubuntu -e bash -lc"))).toBe(true);
});
test("nobody works there under another name", async () => {
  writeFileSync(R(".claude/who.json"), JSON.stringify({ loggedIn: true, email: "somebody@example.org", orgId: "o" }));
  writeFileSync(R(".claude-secondary/who.json"), JSON.stringify({ loggedIn: false }));
  expect(await why(begin({ account: "claude-1" }))).toContain("another account is signed in");
  expect(await why(begin({ account: "claude-2" }))).toContain("not signed in on Cluster");
  expect(existsSync(R(".claude/last-run.json"))).toBe(false);
  expect(existsSync(R(".claude-secondary/last-run.json"))).toBe(false);
  expect(await why(begin({ account: "openai-plus" }))).toContain("Claude account");
});
test("a branch and a hand-over stay on the machine, a cross-check does not go there", async () => {
  const u = await begin();
  await has(u, "You said hello");
  const b = await call("branch", { uid: u });
  await say(b, "in the branch");
  expect(S.get(b)).toMatchObject({ place: "cluster", cwd: R("runs") });
  rmSync(R(".claude-secondary/who.json"), { force: true });
  const nu = await call("handoff", {
    uid: u,
    account: "claude-2",
    mode: "brief",
    text: "The grid is missing",
    instruction: "Go on with the grid",
  });
  await has(nu.uid || nu, "You said The grid is missing\n\n## Your task\nGo on with the grid");
  expect(S.get(nu.uid || nu)).toMatchObject({ place: "cluster", account: "claude-2" });
  expect(await why(call("crosscheck", { uid: u, account: "claude-2" }))).toContain("on this Mac only");
  expect(await why(call("handoff", { uid: u, account: "claude-2", mode: "move" }))).toMatch(/another machine|stay separate/);
});
test("one that lies there is not deleted from here; merged, the new one works here or there", async () => {
  const u = await begin({ prompt: "Which runs are done?" }),
    id = u.split(":")[1];
  await has(u, "You said Which runs are done?");
  await until(() => existsSync(join(data, "remote/cluster/claude-work", `${id}.jsonl`)));
  expect((await call("deleteLook", { uids: [u] })).list[0].no).toBe("is stored on Cluster, where Baton only reads. Archive it instead");
  expect(await call("delete", { uids: [u] })).toMatchObject({ gone: 0, left: [{ title: "Which runs are done?" }] });
  expect(existsSync(R(".claude-work/projects"))).toBe(true);
  const a = await start("claude-work", "Plot them here");
  await has(a, "You said Plot them here");
  // Here: Baton's copy of the conversation is the record.
  const here = await call("mergeLook", { uids: [a, u], account: "claude-work" });
  for (const x of [`in ${R("runs")} on Cluster`, "You said Which runs are done?", "- Session 1: /", "- Session 2: /"])
    expect(here.text).toContain(x);
  expect(here.text).toMatch(/session 1: .* on Cluster, branch \w+: \d+ files? not committed: .*model\.py/);
  // There: only what took place there can be looked up, because nothing of this Mac can be read from there.
  const there = await call("mergeLook", { uids: [a, u], account: "claude-work", place: "cluster" });
  expect(there.text).toContain(`- Session 1: projects/*/${id}.jsonl in the folder of Claude Code`);
  expect(there.text).not.toContain("- Session 2: ");
  expect(there.text).not.toContain(join(data, "handoffs"));
  const n = await call("merge", { draft: there.draft, account: "claude-work", place: "cluster", archive: true });
  await idle(n);
  expect(S.get(n)).toMatchObject({ place: "cluster", cwd: R("runs"), access: "ask" });
  expect((await items(n))[0].text).toContain("You said Plot them here");
  expect(await why(call("mergeLook", { uids: [a, u], account: "gemini-antigravity", place: "cluster" }))).toContain("only Claude can work");
}, 20000);
test("without the owner's login nothing starts, and nobody logs in", async () => {
  const u = await begin();
  await has(u, "You said hello");
  await call("release", { uid: u });
  rmSync(join(home, "master-open"));
  const n = logged().length;
  expect(await why(begin())).toContain("waits for your login");
  expect(await why(call("send", { uid: u, text: "still there?" }))).toContain("waits for your login");
  expect(
    logged()
      .slice(n)
      .filter((l) => l.startsWith("cluster|") && !l.includes("|check=1|")),
  ).toEqual([]);
  // What was said can be read all the same: the copy is here.
  expect((await items(u)).map((i) => i.text)).toContain("You said hello");
  writeFileSync(join(home, "master-open"), "");
});

test("a schedule starts sessions there as well, and what has to be asked is asked when it is made", async () => {
  const time = new Date(Date.now() + 12 * 3600_000).toTimeString().slice(0, 5),
    plan = async (cwd: string) => {
      const p = {
        when: { type: "time", at: 0 },
        repeat: { days: [0, 1, 2, 3, 4, 5, 6], time },
        do: { type: "start", spec: { account: "claude-work", place: "cluster", cwd, prompt: "hello", access: "edits", worktree: true } },
        label: "Nightly",
      };
      return call("trigger", p).catch((e: any) => {
        if (!e.v?.confirm) throw e;
        return call("trigger", { ...p, confirm: e.v.confirm.map((c: any) => c.key) });
      });
    },
    t = await plan(R("runs"));
  expect(t.do.spec).toMatchObject({ place: "cluster", cwd: expect.stringMatching(/\/runs$/) });
  expect(t.do.spec.worktree).toBeUndefined();
  const u = await call("fireTrigger", { id: t.id });
  await has(u, "You said hello");
  expect(S.get(u)).toMatchObject({ place: "cluster", access: "ask" }); // the cluster gets no more, whatever was chosen
  await call("cancelTrigger", { id: t.id });
  expect(await why(plan(R("sealed-runs")))).not.toStartWith("allowed");
  expect(await why(plan(R("nowhere")))).toContain("There is no folder");
}, 25_000);

test("nothing lifts an agent on the cluster above asking, also not the owner's click on a plan", async () => {
  const ids = async (u: string, text: string) => {
      await call("send", { uid: u, text });
      const p = (await until(() => S.get(u)?.pending[0], 9000)) as any;
      return {
        id: p.id,
        all: p.choices.map((c: any) => c.id),
        first: p.choices.find((c: any) => c.kind === "allow")?.id,
        labels: p.choices,
      };
    },
    there = await begin({ access: "auto" }),
    here = await start("claude-2", "hello", { access: "ask" });
  await until(() => S.get(there)); // the list of sessions hears of it a moment later
  expect(S.get(there).access).toBe("ask"); // as it is stored, not only as it runs
  await has(there, "You said hello");
  await has(here, "You said hello");
  const plan = await ids(there, "make a plan");
  expect([plan.all, plan.first]).toEqual([["plan:ask", "deny"], "plan:ask"]);
  const mine = await ids(here, "make a plan"),
    no = (id: string) => call("answer", { uid: here, id, answer: { choice: "deny" } });
  expect(mine.all).toEqual(["plan:auto", "plan:edits", "plan:ask", "deny"]);
  await no(mine.id);
  expect(await why(call("answer", { uid: there, id: plan.id, answer: { choice: "plan:auto" } }))).toContain("not one of the answers");
  await call("answer", { uid: there, id: plan.id, answer: { choice: "plan:ask" } });
  await idle(there);
  const names = (x: any) => x.labels.map((c: any) => c.label);
  const run = await ids(there, "run it");
  expect(names(run)).toEqual(["Allow", "Always in this project", "Deny"]);
  await call("answer", { uid: there, id: run.id, answer: { choice: "allow" } });
  await idle(here);
  const cmd = await ids(here, "run it");
  expect(names(cmd)).toContain("Accept all edits");
  await no(cmd.id);
}, 30_000);

test("closed results: also behind a link, also when they come later, and never among the changes", async () => {
  const shut = "Results that stay closed lie in this folder";
  mkdirSync(R("batch/out"), { recursive: true });
  writeFileSync(R("batch/out/SEALED-RUNS_scores.csv"), "1\n");
  mkdirSync(R("linked"));
  symlinkSync(R("batch"), R("linked/results"));
  expect(await why(begin({ cwd: R("linked") }))).toContain(shut);
  // A session that sleeps while results arrive in its folder does not go on there.
  mkdirSync(R("quiet"));
  const u = await begin({ cwd: R("quiet") });
  await has(u, "You said hello");
  await call("release", { uid: u });
  writeFileSync(R("quiet/EMBARGO_table.txt"), "1\n");
  expect(await why(call("send", { uid: u, text: "go on" }))).toContain(shut);
  // The program there is told the names in both spellings, because Linux tells them apart.
  expect(ran().args.join(" ")).toContain("Read(//**/*[eE][mM][bB][aA][rR][gG][oO]*)");
  const v = await begin();
  await has(v, "You said hello");
  writeFileSync(R("runs/sealed-runs-note.txt"), "secret\n");
  try {
    const c = await call("changes", { uid: v });
    expect(c.files.map((f: any) => f.path)).toContain("model.py");
    expect(JSON.stringify(c)).not.toContain("sealed-runs");
    expect(await call("files", { place: "cluster", cwd: R("runs"), q: "persist" })).toEqual([]);
  } finally {
    rmSync(R("runs/sealed-runs-note.txt"));
  }
}, 30_000);

test("two files of the same name both arrive there, and a name cannot lead out of the folder", async () => {
  const u = await begin(),
    id = u.split(":")[1],
    up_ = (name: string, body: string) =>
      fetch(`http://127.0.0.1:${portOf()}/upload`, {
        method: "POST",
        headers: { "x-baton-token": TOKEN, "x-name": encodeURIComponent(name), "content-type": "text/csv" },
        body,
      }).then((r) => r.json());
  await has(u, "You said hello");
  const a = await up_("table.v1.csv", "one\n"),
    b = await up_("table.v1.csv", "two\n");
  await call("send", { uid: u, text: "look", images: [a, b, { ...a, name: "../../.." }] });
  await until(() => readdirSync(R(".baton-files", id)).length === 3, 9000);
  const at = (n: string) => readFileSync(R(".baton-files", id, n), "utf8");
  expect([at("table.v1.csv"), at("table.v1 2.csv"), at("file")]).toEqual(["one\n", "two\n", "one\n"]);
}, 20_000);
