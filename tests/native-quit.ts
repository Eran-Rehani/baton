// The real app and its core, when one of them ends. On 27 Dec 2026 "Quit Baton when ready" ended the core, and the app, which knew nothing of it,
// took that for a crash and started another. A quit has to stay a quit, and after a crash the core has to come back. The app is a copy with a name
// of its own and pretend data, so it never meets the Baton that is running; its window stays off the screen. Needs dist/Baton.app, or another
// one in BATON_APP. Run: bun tests/native-quit.ts
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeHome } from "./home.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "baton-quit-"))),
  data = join(home, "Library/Application Support/Baton"),
  dir = join(home, "drive"),
  app = join(home, "Baton Quit Test.app"),
  t0 = Date.now();
let fails = 0;
const ok = (what: string, yes: unknown, more: unknown = "") => {
  if (!yes) fails++;
  console.log(
    `${yes ? "ok  " : "FAIL"} ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${what}${more === "" ? "" : `  ${JSON.stringify(more)}`}`,
  );
};
const run = (...c: string[]) => {
  const r = Bun.spawnSync(c, { stderr: "pipe" });
  if (r.exitCode) throw new Error(`${c[0]}: ${r.stderr}`);
};
const plist = (...c: string[]) => run("/usr/libexec/PlistBuddy", ...c.flatMap((x) => ["-c", x]), join(app, "Contents/Info.plist"));

/** The core that the app has now, or null. */
const core = (): { pid: number; port: number; token: string } | null => {
  try {
    const c = JSON.parse(readFileSync(join(data, "core.json"), "utf8"));
    process.kill(c.pid, 0);
    return c;
  } catch {
    return null;
  }
};
const until = async <T>(f: () => T | Promise<T>, ms = 15_000): Promise<T | null> => {
  for (const t = Date.now(); Date.now() - t < ms; await Bun.sleep(50)) {
    const r = await f();
    if (r) return r;
  }
  return null;
};
/** One call to the core of the test. Null: it does not answer. */
const call = (m: string, p: any = {}) =>
  new Promise<any>((done) => {
    const c = core();
    if (!c) return done(null);
    const ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws`, { headers: { "x-baton-token": c.token } } as any),
      end = (r: any) => (clearTimeout(t), ws.close(), done(r)),
      t = setTimeout(() => end(null), 4000);
    ws.onerror = () => end(null);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, m, p }));
    ws.onmessage = (e) => {
      const d = JSON.parse(String(e.data));
      if (d.id === 1) end(d.r ?? { error: d.e });
    };
  });

let shell: ReturnType<typeof Bun.spawn>, n: number;
const open = async () => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  n = 0;
  shell = Bun.spawn([join(app, "Contents/MacOS/Baton")], {
    env: {
      HOME: home,
      USER: process.env.USER!,
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      TMPDIR: process.env.TMPDIR!,
      BATON_DATA: data,
      BATON_TAILSCALE: join(home, "no-tailscale"),
      BATON_SECRETS: join(home, "secrets.json"),
      BATON_OPEN: "/usr/bin/true",
      BATON_SELFTEST: `drive:${dir}`,
      BATON_SLEEP_ONLINE: "1",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  return linked();
};
/** What the app says about its line to the core. */
const linked = () =>
  until(async () => {
    const f = join(dir, `${++n}.js`);
    writeFileSync(f + ".new", "native:state");
    renameSync(f + ".new", f); // the app looks for it all the time, and must not find it half written
    const out = join(dir, `${n}.out`);
    return (await until(() => existsSync(out), 5000)) && (await Bun.sleep(20), JSON.parse(readFileSync(out, "utf8")).link) && core();
  }, 20_000);
const alive = () => shell.exitCode === null && !shell.killed;

try {
  makeHome(home, process.execPath, { fakeClaude: true });
  run("/usr/bin/ditto", process.env.BATON_APP || join(import.meta.dir, "../dist/Baton.app"), app);
  // Another name for macOS: no notices in the owner's name, and baton:// links and folders still go to the real one.
  plist("Set :CFBundleIdentifier io.github.muzzybear54.baton.quit-test", "Delete :CFBundleURLTypes", "Delete :CFBundleDocumentTypes");
  run("/usr/bin/codesign", "--force", "--sign", "-", app);
  const first = await open();
  ok("the app starts its core", first);

  // ---- a crash
  process.kill(first!.pid, "SIGKILL");
  // The app does not collect its dead child, so the old number still looks alive: another one has to stand in the file.
  const second = await until(() => (core()?.pid !== first!.pid ? core() : null));
  ok("when the core crashes, the app starts another one", second && (await linked()) && alive());

  // ---- ready for sleep, without quitting
  await call("sleepStart", {});
  ok("ready for sleep", await until(async () => (await call("sleepLook"))?.phase === "ready"));
  await Bun.sleep(3000);
  ok("the app and its core stay until the Mac sleeps", alive() && core()?.pid === second!.pid);
  await call("sleepCancel");
  await until(async () => ["returned", "awake"].includes((await call("sleepLook"))?.phase));

  // ---- "Quit Baton when ready"
  const t = Date.now();
  await call("sleepStart", { quitAfter: true });
  ok("with the option the core ends", await until(() => core()?.pid !== second!.pid));
  await until(() => !alive(), 5000);
  const quit = !alive();
  await Bun.sleep(5000);
  const other = core();
  ok("and Baton stays quit: no app, no other core", quit && !other, {
    app: quit ? "ended" : "still open",
    core: other ? "another one runs" : "ended",
    after: Date.now() - t,
  });

  // ---- opened again by hand
  if (quit) {
    ok("opened again it works as before", await open());
    ok("and is back from sleep", await until(async () => ["returned", "awake"].includes((await call("sleepLook"))?.phase)));
  }
} catch (e: any) {
  ok("the test ran to its end", false, e.message);
}
shell!?.kill();
await Promise.race([shell!?.exited, Bun.sleep(4000)]);
const left = core();
if (left) process.kill(left.pid);
await until(() => !core(), 10_000);
rmSync(home, { recursive: true, force: true });
console.log(fails ? `native-quit: ${fails} FAILED` : "native-quit: pass");
process.exit(fails ? 1 : 0);
