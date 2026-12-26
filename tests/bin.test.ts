// Deleting sessions: what goes, how each agent does it, what can be put back, and what must stay where it is.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { codexLog, codexOn } from "./fake-codex.ts";
import { S, call, data, down, h, has, home, idle, restart, say, start, th, until, up } from "./harness.ts";

const BIN = join(data, "deleted"),
  acp = join(import.meta.dir, "fake-acp.ts"),
  log = (f: string) => (existsSync(join(home, f)) ? readFileSync(join(home, f), "utf8") : ""),
  mark = (f: string, on = true) => (on ? writeFileSync(join(home, f), "") : Bun.spawnSync(["rm", "-f", join(home, f)])),
  tokens = async () => (await call("insights", { days: 7 })).total.tokens,
  triggers = async () => (await call("boot")).triggers as any[],
  clear = async () => call("binEmpty", { id: (await call("bin")).map((e: any) => e.id) }),
  /** All files of Claude's profiles, with their sizes. */
  profiles = () =>
    [".claude", ".claude-secondary", ".claude-work"].flatMap((p) =>
      (readdirSync(join(home, p), { recursive: true }) as string[])
        .filter((f) => statSync(join(home, p, f)).isFile())
        .map((f) => `${p}/${f}:${statSync(join(home, p, f)).size}`),
    );
beforeAll(async () => {
  codexOn(home, data);
  // Two agents as they are: OpenCode deletes over the protocol, Antigravity with a command of its own.
  const file = join(data, "accounts.json"),
    bun = JSON.stringify(process.execPath);
  writeFileSync(join(home, "fake-opencode"), `#!/bin/sh\nexport ACP_DELETES=1\nexec ${bun} run ${JSON.stringify(acp)}\n`, { mode: 0o755 });
  writeFileSync(
    join(home, "fake-agy"),
    `#!/bin/sh
if [ "$1" = conversations ]; then
  echo "$*" >> "$HOME/agy.log"
  [ -e "$HOME/agy-refuses" ] && { echo "Error: the store is locked" >&2; exit 1; }
  [ -e "$HOME/agy-forgot" ] && { echo "Error: conversation \\"$4\\" not found" >&2; exit 1; }
  exit 0
fi
exec ${bun} run ${JSON.stringify(acp)}
`,
    { mode: 0o755 },
  );
  const l = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(
    file,
    JSON.stringify(
      l.map((a: any) =>
        a.id === "opencode"
          ? { ...a, bin: join(home, "fake-opencode") }
          : a.id === "gemini-antigravity"
            ? { ...a, bin: join(home, "fake-agy") }
            : a,
      ),
    ),
  );
  await up();
  await call("prefs", { reserve: {} });
}, 15000);
afterAll(down);

describe("Claude", () => {
  test("goes with all that belongs to it, and comes back as it was", async () => {
    const u = "claude-work:" + h.main,
      path = S.get(u).path as string,
      side = path.replace(/\.jsonl$/, "");
    // What a helper has said lies in the folder of the same name.
    mkdirSync(join(side, "subagents"), { recursive: true });
    writeFileSync(join(side, "subagents/agent-x1.jsonl"), readFileSync(path, "utf8").split("\n").slice(0, 2).join("\n") + "\n");
    await call("rename", { uid: u, title: "Drift solver" });
    await call("annotate", { uid: u, note: "keep the plots" });
    const folder = await call("folderPut", { uids: [u], name: "Report" });
    await call("trigger", {
      when: { type: "time", at: Date.now() + 3600_000 },
      do: { type: "send", uid: u, text: "later" },
      label: "Later",
    });
    await until(() => S.get(u)?.folder === folder && S.get(u)?.note === "keep the plots");
    const was = { ...S.get(u) },
      before = profiles(),
      used = await tokens();
    expect((await call("search", { q: "viscosity" })).length).toBeGreaterThan(0);

    const look = await call("deleteLook", { uids: [u] });
    expect(look).toMatchObject({ days: 30, plans: 1, copies: 0 });
    expect(look.list).toEqual([{ uid: u, title: "Drift solver", parts: [{ account: "claude-work", way: "kept" }] }]);
    expect(profiles()).toEqual(before); // looking changes nothing

    const r = await call("delete", { uids: [u] });
    expect(r).toMatchObject({ gone: 1, left: [] });
    expect(r.kept).toHaveLength(1);
    await until(() => !S.has(u));
    expect(existsSync(path) || existsSync(side)).toBe(false);
    // Nothing else has changed there.
    expect(before.filter((f) => !f.includes(h.main))).toEqual(profiles());
    expect((await call("search", { q: "viscosity" })).filter((x: any) => x.uid === u)).toEqual([]);
    expect((await triggers()).map((t) => t.state)).toEqual(["cancelled"]);
    // What it has used stays used.
    expect(await tokens()).toBe(used);
    expect((await call("insights", { days: 7 })).projects.map((p: any) => p.key)).toContain("Deleted sessions");
    const [e] = await call("bin");
    expect(e).toMatchObject({ id: r.kept[0], title: "Drift solver", account: "claude-work", n: 1, archived: false });
    expect(e.bytes).toBeGreaterThan(1000);
    expect(e.until - e.at).toBe(30 * 86400_000);
    for (const f of [BIN, join(BIN, e.id)]) expect(statSync(f).mode & 0o77).toBe(0);
    expect(statSync(join(BIN, e.id, "entry.json")).mode & 0o77).toBe(0);

    // It is still gone after Baton has started again, and still there to be put back.
    await restart();
    expect(S.has(u)).toBe(false);
    expect(await tokens()).toBe(used);

    expect(await call("binBack", { id: r.kept })).toEqual([u]);
    await until(() => S.get(u)?.title === "Drift solver");
    expect(profiles()).toEqual(before);
    for (const k of ["title", "note", "folder", "turns", "tools", "tokIn", "tokOut", "tokCacheR", "cost", "created", "updated", "model"])
      expect([k, S.get(u)[k]]).toEqual([k, was[k]]);
    expect(await tokens()).toBe(used);
    expect((await call("insights", { days: 7 })).projects.map((p: any) => p.key)).not.toContain("Deleted sessions");
    expect((await call("search", { q: "viscosity" })).filter((x: any) => x.uid === u).length).toBeGreaterThan(0);
    expect((await triggers()).map((t) => [t.label, t.state])).toEqual([["Later", "armed"]]);
    expect(await call("bin")).toEqual([]);
    await say(u, "go on");
  }, 25000);

  test("one that has just ended goes too, with its sleeping process, and nothing of it comes back by itself", async () => {
    const u = await start("claude-1", "short one");
    await has(u, "You said short one");
    expect(S.get(u).owner).toBe("baton");
    const r = await call("delete", { uids: [u] });
    expect(r.gone).toBe(1);
    await Bun.sleep(1500); // the watch on the folder has looked again by now
    expect((await call("boot")).sessions.some((s: any) => s.uid === u)).toBe(false);
    // Only what is named is destroyed: a call that has lost its names does nothing.
    for (const p of [{}, { id: [] }, { id: "../claude" }]) await call("binEmpty", p);
    expect(readdirSync(BIN)).toEqual([r.kept[0]]);
    await call("binEmpty", { id: r.kept[0] });
    expect(readdirSync(BIN)).toEqual([]);
    await expect(call("binBack", { id: r.kept[0] })).rejects.toThrow("not there any more");
  }, 12000);

  test("what must not go stays, and each says why; the others go all the same", async () => {
    const works = await start("claude-2", "long one"),
      fine = await start("claude-1", "fine");
    await until(() => S.get(works)?.status === "working");
    await has(fine, "You said fine");
    const terminal = "claude-2:" + h.live,
      l = (await call("deleteLook", { uids: [works, terminal, fine] })).list;
    expect(l.map((f: any) => f.no)).toEqual(["is still at work", "is open in a terminal", undefined]);
    const r = await call("delete", { uids: [works, terminal, fine] });
    expect(r.gone).toBe(1);
    expect(r.left.map((x: any) => x.why)).toEqual(["is still at work", "is open in a terminal"]);
    expect(S.get(works).status).toBe("working");
    expect(existsSync(S.get(terminal).path)).toBe(true);
    await call("interrupt", { uid: works });
    await idle(works);
    await clear();
  }, 12000);

  test("a timer that its agent has set ends with it, and that is said before", async () => {
    const u = await start("claude-1", "background watch");
    await has(u, "You said background watch");
    await until(() => S.get(u)?.timers?.length === 1);
    expect(await call("deleteLook", { uids: [u] })).toMatchObject({ timers: 1, plans: 0 });
    expect((await call("delete", { uids: [u] })).gone).toBe(1);
    expect((await call("status")).timers).toBe(0);
    await clear();
  }, 12000);

  test("the session that leads the research stays", async () => {
    const u = await start("claude-1", "lead");
    await has(u, "You said lead");
    const active = join(th, "research/coordination/ACTIVE.md"),
      was = existsSync(active) ? readFileSync(active, "utf8") : "";
    mkdirSync(dirname(active), { recursive: true });
    writeFileSync(
      active,
      `# lease\nholder: claude-opus-5.6\naccount: claude-1\nsession: ${u.split(":")[1]}\nstatus: active\nsince: 2026-12-24 12:01 IST\n`,
    );
    expect((await call("delete", { uids: [u] })).left[0].why).toStartWith("leads the research");
    writeFileSync(active, was);
    expect((await call("delete", { uids: [u] })).gone).toBe(1);
    await clear();
  }, 12000);

  test("when the files cannot be moved nothing has changed", async () => {
    const u = await start("claude-1", "locked in");
    await has(u, "You said locked in");
    const path = (await until(() => S.get(u)?.path)) as string;
    chmodSync(dirname(path), 0o500);
    try {
      const r = await call("delete", { uids: [u] });
      expect(r).toMatchObject({ gone: 0, kept: [] });
      expect(r.left[0].why).toStartWith("could not be deleted: ");
    } finally {
      chmodSync(dirname(path), 0o700);
    }
    expect(existsSync(path)).toBe(true);
    expect(await call("bin")).toEqual([]);
    await say(u, "still here");
  }, 12000);

  test("agents go with their lead and come back with it; one that works keeps both", async () => {
    const u = await start("claude-2", "lead them"),
      k = await start("claude-1", "part one", { lead: u, nick: "a1" });
    await has(u, "You said lead them");
    await has(k, "You said part one");
    const busy = await start("claude-1", "long part", { lead: u, nick: "a2" });
    await until(() => S.get(busy)?.status === "working");
    expect((await call("deleteLook", { uids: [u] })).list[0].no).toContain("has an agent that is still at work");
    await call("interrupt", { uid: busy });
    await idle(busy);
    expect((await call("deleteLook", { uids: [u] })).list[0].parts).toHaveLength(3);
    const r = await call("delete", { uids: [u] });
    await until(() => ![u, k, busy].some((x) => S.has(x)));
    expect((await call("bin"))[0].n).toBe(3);
    await call("binBack", { id: r.kept[0] });
    await until(() => S.get(k)?.lead === u && S.get(busy)?.lead === u);
    expect(S.get(k).nick).toBe("a1");
    // From the archive into the archive, and it is said beforehand.
    await call("archive", { uid: u, v: true });
    const again = (await call("delete", { uids: [u] })).kept;
    expect((await call("bin"))[0]).toMatchObject({ archived: true, n: 3 });
    await call("binBack", { id: again });
    await until(() => S.get(u)?.archived && S.get(k)?.archived);
  }, 15000);
});

test("records of other conversations go with the last session that could read them", async () => {
  const a = await start("claude-1", "the source");
  await has(a, "You said the source");
  const n = await call("handoff", { uid: a, account: "claude-2", mode: "brief" });
  await idle(n);
  const [dir] = readdirSync(join(data, "handoffs")).map((d) => join(data, "handoffs", d));
  // A branch of the new one reads the same record.
  const b = await call("branch", { uid: n, prompt: "go another way" });
  await has(b, "You said go another way");
  expect((await call("delete", { uids: [a] })).gone).toBe(1);
  expect(existsSync(dir)).toBe(true); // it was made for the other one
  const r = await call("delete", { uids: [n] });
  expect(existsSync(dir)).toBe(true);
  const last = await call("delete", { uids: [b] });
  expect(existsSync(dir)).toBe(false);
  await call("binBack", { id: last.kept });
  expect(readFileSync(join(dir, "transcript.md"), "utf8")).toContain("You said the source");
  await call("binBack", { id: r.kept });
  await say(n, "and on");
  await clear();
}, 20000);

describe("the others delete by themselves, for good", () => {
  test("Codex", async () => {
    const u = await start("openai-plus", "count to three");
    await has(u, "You said count to three");
    expect((await call("deleteLook", { uids: [u] })).list[0].parts).toEqual([{ account: "openai-plus", way: "final" }]);
    mark("codex-refuses");
    expect((await call("delete", { uids: [u] })).left[0].why).toBe("could not be deleted: the thread is in use");
    expect(S.has(u)).toBe(true);
    mark("codex-refuses", false);
    expect(await call("delete", { uids: [u] })).toEqual({ gone: 1, kept: [], left: [] });
    expect(codexLog(home)).toContain(`delete ${u.split(":")[1]}`);
    expect(S.has(u)).toBe(false);
  }, 12000);
  test("one that Codex does not know any more is gone already", async () => {
    const u = await start("openai-plus", "count to four");
    await has(u, "You said count to four");
    await restart(); // the scripted Codex keeps nothing
    expect(S.has(u)).toBe(true);
    expect(await call("delete", { uids: [u] })).toEqual({ gone: 1, kept: [], left: [] });
  }, 15000);
  test("OpenCode over the protocol, Antigravity with its own command", async () => {
    const oc = await start("opencode", "hello", { model: "fast" }),
      ag = await start("gemini-antigravity", "hello");
    await Promise.all([idle(oc), idle(ag)]);
    mark("agy-refuses");
    const r = await call("delete", { uids: [oc, ag] });
    expect(r).toEqual({ gone: 1, kept: [], left: [{ title: "hello", why: "could not be deleted: Error: the store is locked" }] });
    expect(log("acp-deleted.log").trim().split("\n").at(-1)).toBe(oc.split(":")[1]);
    expect(S.has(ag)).toBe(true);
    mark("agy-refuses", false);
    mark("agy-forgot"); // it knows nothing of it any more: then it is gone
    // Its list, which was asked for before, still names the conversation.
    const id = ag.split(":")[1];
    writeFileSync(
      join(home, "acp-sessions.json"),
      JSON.stringify([{ sessionId: id, cwd: th, title: "hello", updatedAt: new Date().toISOString() }]),
    );
    expect((await call("delete", { uids: [ag] })).gone).toBe(1);
    expect(log("agy.log").trim().split("\n").at(-1)).toBe(`conversations clean --yes ${id}`);
    await Bun.sleep(300);
    expect((await call("boot")).sessions.some((s: any) => s.uid === ag)).toBe(false);
  }, 15000);
});

test("what lies there long enough goes by itself, and nothing else in that folder", async () => {
  const u = await start("claude-1", "old one");
  await has(u, "You said old one");
  const [id] = (await call("delete", { uids: [u] })).kept,
    note = join(BIN, id, "entry.json"),
    e = JSON.parse(readFileSync(note, "utf8"));
  mkdirSync(join(BIN, "something else"));
  const tidy = () =>
    Bun.spawnSync(
      [process.execPath, "-e", `await (await import(${JSON.stringify(join(import.meta.dir, "../core/bin.ts"))})).tidy(); process.exit(0)`],
      { env: { PATH: process.env.PATH!, HOME: home, BATON_DATA: data } },
    ).exitCode;
  expect(tidy()).toBe(0);
  expect(readdirSync(BIN).sort()).toEqual([id, "something else"].sort());
  writeFileSync(note, JSON.stringify({ ...e, at: Date.now() - 31 * 86400_000 }));
  expect(tidy()).toBe(0);
  expect(readdirSync(BIN)).toEqual(["something else"]);
}, 15000);
