// Moving to a Mac that is always on: what goes over, what never does, and that Baton there knows its sessions, pins and schedules. The other Mac
// is a second home folder; "ssh" is a script that runs there what it is given, and rsync is the real one.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { call, data, down, has, home, start, th, up } from "./harness.ts";

const there = `${home} the other Mac`,
  ssh = join(home, "ssh"),
  APP = "Applications/Baton.app/Contents/MacOS/baton-core",
  DATA = "Library/Application Support/Baton",
  put = (p: string, s: string) => (mkdirSync(dirname(p), { recursive: true }), writeFileSync(p, s)),
  read = (p: string) => readFileSync(join(there, p), "utf8"),
  move = async (...a: string[]) => {
    const p = Bun.spawn([join(import.meta.dir, "../scripts/move.sh"), ...a], {
      env: { PATH: process.env.PATH!, HOME: home, USER: process.env.USER!, TMPDIR: process.env.TMPDIR || "/tmp", BATON_SSH: ssh },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out, err };
  };
let uid = "";
beforeAll(async () => {
  await up();
  mkdirSync(there);
  writeFileSync(
    ssh,
    `#!/bin/bash\nwhile [[ "$1" == -* ]]; do [ "$1" = -o ] && shift; [ "$1" = -l ] && shift; shift; done\n[ "$1" = mini ] || exit 255\nshift\ncd ${JSON.stringify(there)} && HOME=${JSON.stringify(there)} exec /bin/bash -c "$*"\n`,
    { mode: 0o755 },
  );
  put(
    join(home, APP),
    `#!/bin/bash\nexec ${JSON.stringify(process.execPath)} run ${JSON.stringify(join(import.meta.dir, "../core/main.ts"))} "$@"\n`,
  );
  await Bun.$`chmod +x ${join(home, APP)}`;
  uid = await start("claude-1", "a talk that moves");
  await has(uid, "You said a talk that moves");
  await call("pin", { uid, v: true });
  await call("trigger", {
    when: { type: "time", at: Date.now() + 86400_000 },
    do: { type: "send", uid, text: "tomorrow" },
    label: "tomorrow",
  });
  put(join(home, ".codex/auth.json"), "LOGIN");
  put(join(home, ".codex/sessions/2026/a.jsonl"), "{}");
  put(join(home, ".codex/config.toml"), "x = 1");
  put(join(home, ".claude/.credentials.json"), "LOGIN");
  put(join(home, ".claude/skills/mine/credentials.json"), "LOGIN");
  put(join(home, ".claude/skills/mine/SKILL.md"), "how");
  put(join(home, ".local/share/opencode/auth.json"), "LOGIN");
  put(join(home, ".ssh/id_ed25519"), "LOGIN");
  put(join(home, ".ssh/known_hosts"), "h");
  put(join(home, "Overleaf/a paper/main.tex"), "\\relax");
  put(join(data, "pictures/x/1.png"), "png");
  put(join(home, "private.txt"), "stays");
  await Bun.$`/usr/bin/sqlite3 ${join(home, ".local/share/opencode/opencode.db")} "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS mine(x); INSERT INTO mine VALUES(7)"`.quiet();
}, 20000);
afterAll(async () => {
  await down();
  for (const d of [there, `${home} before`]) rmSync(d, { recursive: true, force: true });
});
const all = () =>
  readdirSync(there, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name));

test("says how it is used, and what the other Mac lacks", async () => {
  for (const a of [[], ["copy"], ["copy", "-oProxyCommand=x"], ["copy", "mini", "--all"], ["eat", "mini"]])
    expect([a, (await move(...a)).code]).toEqual([a, 2]);
  expect(await move("check", "nobody")).toMatchObject({ code: 1, out: expect.stringContaining("missing  SSH") });
  const r = await move("check", "mini");
  expect(r.code).toBe(1);
  expect(r.out).toContain("missing  the same home folder");
  expect(r.out).toContain("missing  Baton in ~/Applications");
  expect(r.out).toContain("ok       SSH");
  expect(all()).toEqual([]);
}, 20000);

test("a try copies nothing", async () => {
  const r = await move("copy", "mini", "--try");
  expect([r.code, r.err]).toEqual([0, ""]);
  expect(r.out).toContain("transferred");
  expect(all()).toEqual([]);
}, 20000);

test("projects, conversations and settings go over; logins and everything else stay", async () => {
  const r = await move("copy", "mini");
  expect([r.code, r.err]).toEqual([0, ""]);
  expect(existsSync(join(there, "workspace/simulations/AGENTS.md"))).toBe(true);
  expect(read("Overleaf/a paper/main.tex")).toBe("\\relax");
  expect([read(".codex/config.toml"), read(".claude/skills/mine/SKILL.md"), read(".ssh/known_hosts")]).toEqual(["x = 1", "how", "h"]);
  expect(all().filter((f) => readFileSync(f).includes("LOGIN"))).toEqual([]);
  expect(existsSync(join(there, "private.txt"))).toBe(false);
  expect((await Bun.$`/usr/bin/sqlite3 ${join(there, ".local/share/opencode/opencode.db")} "SELECT x FROM mine"`.text()).trim()).toBe("7");
  // Again: what is newer there stays, what is new here follows, and nothing is deleted.
  writeFileSync(join(there, ".codex/config.toml"), "x = 2");
  put(join(there, "workspace/there.md"), "made there");
  put(join(home, "workspace/here.md"), "made later");
  expect((await move("copy", "mini")).code).toBe(0);
  expect([read(".codex/config.toml"), read("workspace/there.md"), read("workspace/here.md")]).toEqual([
    "x = 2",
    "made there",
    "made later",
  ]);
}, 30000);

test("Baton's own data goes over, without what lets others in here", async () => {
  const r = await move("data", "mini");
  expect([r.code, r.err]).toEqual([0, ""]);
  expect(r.out).toContain("when it starts for the first time");
  expect(read(`${DATA}/pictures/x/1.png`)).toBe("png");
  for (const f of ["baton.db", "core.json", "push-key.json", "signing"]) expect(existsSync(join(there, DATA, f))).toBe(false);
  const again = await move("data", "mini");
  expect(again).toMatchObject({ code: 0, out: expect.stringContaining("first time") });
}, 40000);

test("after the move nothing is copied over what is newer there", async () => {
  writeFileSync(join(data, "client.json"), JSON.stringify({ remote: { name: "Mac mini" }, since: Date.now() }));
  for (const c of ["copy", "data"])
    expect(await move(c, "mini")).toMatchObject({ code: 1, out: expect.stringContaining("paired to another one already") });
  rmSync(join(data, "client.json"));
});

// Last, because the first Baton ends here: the other Mac has the same home folder, as the guide asks for, or no path in a conversation would hold.
test("Baton there has the session, its pin, its accounts and what was planned, and its door is shut", async () => {
  await call("quit", { mode: "stop" });
  for (let i = 0; i < 100 && JSON.parse(readFileSync(join(data, "core.json"), "utf8")).pid; i++) await Bun.sleep(50);
  renameSync(home, `${home} before`);
  renameSync(there, home);
  // The owner has signed in there: only then an account and its sessions count.
  for (const f of ["fake-claude", APP, ".claude.json", ".claude-secondary/.claude.json"]) {
    put(join(home, f), readFileSync(join(`${home} before`, f), "utf8"));
    await Bun.$`chmod +x ${join(home, f)}`;
  }
  const env = {
      PATH: process.env.PATH!,
      HOME: home,
      USER: process.env.USER!,
      BATON_KEEP: "1",
      BATON_TAILSCALE: join(home, "no-tailscale"),
    },
    core = Bun.spawn([join(home, APP)], { env, stdout: "ignore", stderr: "ignore" });
  try {
    const f = join(data, "core.json");
    for (let i = 0; i < 200 && !existsSync(f); i++) await Bun.sleep(50);
    const c = JSON.parse(readFileSync(f, "utf8")),
      ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws`, { headers: { "x-baton-token": c.token } } as any),
      ask = (m: string, p = {}) =>
        new Promise<any>((ok) => {
          ws.onmessage = (e) => {
            const d = JSON.parse(String(e.data));
            if (d.id === 1) ok(d.r);
          };
          ws.send(JSON.stringify({ id: 1, m, p }));
        });
    await new Promise((ok) => (ws.onopen = ok));
    let b: any;
    for (let i = 0; i < 100 && ((b = await ask("boot")).indexing || !b.sessions.length); i++) await Bun.sleep(100);
    const mine = () => b.sessions.find((x: any) => x.uid === uid);
    expect(mine()).toMatchObject({ pinned: true, title: "a talk that moves" });
    // At once and not after the next start: which accounts there are, and how they are started.
    expect(b.accounts.find((a: any) => a.id === "openai-plus").enabled).toBe(false);
    expect(b.accounts.find((a: any) => a.id === "claude-1").bin).toBe(join(home, "fake-claude"));
    expect(b.triggers.map((t: any) => t.label)).toEqual(["tomorrow"]);
    expect(await ask("phones")).toMatchObject({ on: false, devices: [] });
    // A Baton that runs already takes a newer copy up when it is told to.
    await ask("pin", { uid, v: false });
    const name = readdirSync(join(data, "backups"))[0],
      r = Bun.spawnSync([join(home, APP), "take-up", name], { env });
    expect([r.exitCode, r.stdout.toString()]).toEqual([0, expect.stringMatching(/^\d+ entries taken up/)]);
    ws.close();
  } finally {
    core.kill();
    await core.exited;
  }
}, 40000);
