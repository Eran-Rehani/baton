// The Mac that is always on: the core without a window, the job that launchd keeps, and installing a new version there. launchd is played by a
// script that does what it is told with real processes; the app is the built one (without it these tests are skipped).
import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeHome } from "./home.ts";

const root = join(import.meta.dir, ".."),
  built = join(root, "dist/Baton.app"),
  it = existsSync(join(built, "Contents/MacOS/Baton")) ? test : test.skip,
  /** The scripts run from a copy: installing keeps the version before in the folder next to them, and there lies the owner's own. */
  home = realpathSync(mkdtempSync(join(tmpdir(), "baton-host-"))),
  repo = join(home, "repo"),
  data = join(home, "Library/Application Support/Baton"),
  plist = join(home, "Library/LaunchAgents/io.github.muzzybear54.baton-host.plist"),
  job = join(home, "job.pid"),
  app = join(home, "Applications/Baton.app/Contents/MacOS");
makeHome(home, process.execPath, { fakeClaude: true });
cpSync(join(root, "scripts"), join(repo, "scripts"), { recursive: true });
cpSync(join(root, "core"), join(repo, "core"), { recursive: true }); // install.sh asks core/updates.ts
mkdirSync(join(repo, "dist"));
// "print" asks whether the job is there, "bootstrap" starts what the file names, "bootout" ends it.
const launchctl = join(home, "launchctl");
writeFileSync(
  launchctl,
  `#!/bin/bash
PID=$(cat ${JSON.stringify(job)} 2>/dev/null)
echo "$1" >> ${JSON.stringify(join(home, "launchctl.log"))}
case "$1" in
  print) [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null ;;
  bootout) [ -n "$PID" ] && kill "$PID" ;;
  bootstrap)
    A=$(/usr/bin/plutil -extract ProgramArguments.0 raw "$3"); B=$(/usr/bin/plutil -extract ProgramArguments.1 raw "$3")
    export BATON_HOST_NAME=$(/usr/bin/plutil -extract EnvironmentVariables.BATON_HOST_NAME raw "$3" 2>/dev/null)
    nohup "$A" "$B" >/dev/null 2>&1 & echo $! > ${JSON.stringify(job)} ;;
esac
`,
  { mode: 0o755 },
);
const env = {
    HOME: home,
    USER: process.env.USER!,
    PATH: process.env.PATH!,
    TMPDIR: process.env.TMPDIR || "/tmp",
    BATON_DATA: data,
    BATON_TAILSCALE: join(home, "no-tailscale"),
    BATON_SECRETS: join(home, "secrets.json"),
    BATON_LAUNCHCTL: launchctl,
    BATON_PS: "/usr/bin/true", // an installer of the owner's is none of this test's business
  },
  sh = async (...a: string[]) => {
    const p = Bun.spawn(a, { cwd: repo, env, stdout: "pipe", stderr: "pipe" });
    const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
    return { code: await p.exited, out };
  },
  core = () => {
    try {
      return JSON.parse(readFileSync(join(data, "core.json"), "utf8")) as { pid?: number; port?: number };
    } catch {
      return {};
    }
  },
  lives = (pid?: number) => {
    try {
      return !!pid && process.kill(pid, 0);
    } catch {
      return false;
    }
  },
  soon = async (f: () => unknown, ms = 12_000) => {
    for (const t = Date.now(); Date.now() - t < ms; await Bun.sleep(50)) if (f()) return true;
    return false;
  };
afterAll(async () => {
  await sh("scripts/host-daemon.sh", "pause");
  if (lives(core().pid)) process.kill(core().pid!);
  // A core that ends while it reads the history for the first time leaves its helper behind.
  Bun.spawnSync(["/usr/bin/pkill", "-f", `^${home}/Applications/Baton.app/`]);
  rmSync(home, { recursive: true, force: true });
});

it("refuses without the app, and on a Mac that is paired to another one", async () => {
  expect(await sh("scripts/host-daemon.sh", "install")).toMatchObject({ code: 1, out: expect.stringContaining("not in ~/Applications") });
  mkdirSync(join(home, "Applications"));
  await sh("/usr/bin/ditto", built, join(home, "Applications/Baton.app"));
  writeFileSync(join(data, "client.json"), "{}");
  expect(await sh("scripts/host-daemon.sh", "install")).toMatchObject({ code: 1, out: expect.stringContaining("paired to another one") });
  rmSync(join(data, "client.json"));
  expect(existsSync(plist)).toBe(false);
  expect((await sh("scripts/host-daemon.sh", "--name")).code).toBe(2);
}, 20_000);

it("runs the core without a window, with the name of the Mac, and keeps it when no window is there", async () => {
  const r = await sh("scripts/host-daemon.sh", "install", "--name", 'Sam\'s <Mac> & "mini"');
  expect(r.out).toContain("Baton runs on this Mac");
  expect(r.out).toContain('Sam\'s <Mac> & "mini"');
  expect((await sh("/usr/bin/plutil", "-lint", plist)).code).toBe(0);
  const j = JSON.parse((await sh("/usr/bin/plutil", "-convert", "json", "-o", "-", plist)).out);
  expect(j).toMatchObject({ RunAtLoad: true, KeepAlive: true, ProgramArguments: [join(app, "Baton"), "--host"] });
  expect(lives(core().pid)).toBe(true);
  expect((await sh("scripts/host-daemon.sh", "status")).out).toStartWith("Starts at login, and runs");
  // Off until the owner opens it. The script says so and leaves it.
  expect((await sh(join(app, "baton-core"), "host-status")).out).toStartWith("off");
  expect((await sh(join(app, "baton-core"), "pair-mac")).code).toBe(1);
}, 30_000);

it("a new version is installed there without the old one coming back in between", async () => {
  const before = core().pid!;
  const r = await sh("scripts/install.sh", built);
  expect(r).toMatchObject({ code: 0, out: expect.stringContaining("Installed") });
  expect(await soon(() => lives(core().pid) && core().pid !== before)).toBe(true);
  expect(lives(before)).toBe(false);
  expect(existsSync(join(repo, "dist/previous.app"))).toBe(true);
  expect((await sh("scripts/host-daemon.sh", "status")).out).toStartWith("Starts at login, and runs");
}, 40_000);

it("a second one waits for the first, and takes over when that ends", async () => {
  const first = core().pid!,
    second = Bun.spawn([join(app, "Baton"), "--host"], { env, stdout: "ignore", stderr: "ignore" });
  await Bun.sleep(1200);
  expect([core().pid, second.exitCode]).toEqual([first, null]);
  await sh("scripts/host-daemon.sh", "uninstall");
  expect(existsSync(plist)).toBe(false);
  expect(await soon(() => lives(core().pid) && core().pid !== first)).toBe(true);
  // The signal reaches the core behind it, which ends in order.
  second.kill();
  await second.exited;
  expect(core().pid).toBeUndefined();
}, 40_000);
