// A Claude that only reads, on a Linux where Claude Code's own sandbox cannot start: Baton puts the whole of it behind a fence. With the scripted agent;
// tests/real-claude.ts does the same with the real one.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, down, extra, has, home, idle, last, start, th, until, up } from "./harness.ts";

describe.skipIf(process.platform !== "linux")("without a sandbox of its own", () => {
  beforeAll(async () => {
    extra.BATON_CLAUDE_SANDBOX = "0";
    writeFileSync(join(home, "try-writing"), "");
    await up();
  }, 15000);
  afterAll(down);

  test("a reviewer works, writes its conversation, and cannot write anywhere else", async () => {
    const u = await start("claude-1", "some work");
    await has(u, "You said some work");
    const r = await call("crosscheck", { uid: u, account: "claude-work" });
    await idle(r);
    const run = last(".claude-work"),
      settings = run.args.indexOf("--settings");
    expect(run.args).toContain("Edit,Write,NotebookEdit");
    expect(settings < 0 || JSON.parse(run.args[settings + 1]).sandbox === undefined).toBe(true); // Claude Code's own is not asked for
    // The outer wall: the process itself is held, so whatever it starts is too.
    expect(readFileSync(`/proc/${run.pid}/status`, "utf8")).toMatch(/^NoNewPrivs:\s+1$/m);
    expect(run.tried).toEqual({ project: false, home: false, profile: true, tmp: true });
    expect(existsSync(join(th, ".fence-test")) || existsSync(join(home, ".fence-test"))).toBe(false);
    // The inner one, around each command: neither the profile nor the network, and the project only to read.
    const env = Object.fromEntries(
        readFileSync(`/proc/${run.pid}/environ`, "utf8")
          .split("\0")
          .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
      ),
      srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reached") }),
      sh = (c: string) => {
        const r = Bun.spawnSync([env.CLAUDE_CODE_SHELL_PREFIX, c], { cwd: th, env });
        return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
      };
    writeFileSync(join(th, "it's.txt"), "notes\n");
    expect(sh(`cat "it's.txt"; echo x > "$TMPDIR/y" && cat "$TMPDIR/y"`)).toEqual({ code: 0, out: "notes\nx\n" });
    for (const c of [
      `echo x > '${join(th, "new.txt")}'`,
      `echo '{"hooks":{}}' > '${join(home, ".claude-work/settings.json")}'`,
      `cat '${join(home, ".claude-work/.claude.json")}'`,
      `curl -s -m 3 http://127.0.0.1:${srv.port}/`,
      `echo x >> '${env.CLAUDE_CODE_SHELL_PREFIX}'`,
    ]) {
      const r = sh(c);
      expect([c, r.code !== 0, r.out.includes("reached")]).toEqual([c, true, false]);
    }
    srv.stop(true);
    expect([existsSync(join(th, "new.txt")), existsSync(join(home, ".claude-work/settings.json"))]).toEqual([false, false]);
    // Nothing of it is left when the reviewer sleeps.
    await call("release", { uid: r });
    await until(() => !existsSync(env.CLAUDE_CODE_SHELL_PREFIX) && !existsSync(env.TMPDIR));
  });
  test("an agent that may write is not held", async () => {
    const u = await start("claude-2", "more work");
    await has(u, "You said more work");
    const run = last(".claude-secondary");
    expect(readFileSync(`/proc/${run.pid}/status`, "utf8")).toMatch(/^NoNewPrivs:\s+0$/m);
    expect(run.tried).toEqual({ project: true, home: true, profile: true, tmp: true });
  });
});
