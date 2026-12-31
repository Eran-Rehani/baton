// Settings says which build is installed, which is ready, who waits to install one and for what, and can cancel that. The real core and the real
// page; the apps are pretended, and the "installer" is a process that only sleeps.
import { afterAll, beforeAll, expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { S, call, data, down, extra, home, start, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";
import { VERSION } from "../core/version.ts";

const repo = join(home, "checkout"),
  record = join(data, "installer.json"),
  builds = join(data, "builds.json"),
  git = (...a: string[]) =>
    Bun.spawnSync(["/usr/bin/git", "-C", repo, "-c", "user.name=T", "-c", "user.email=t@example.org", ...a], {
      env: { HOME: home, PATH: process.env.PATH!, GIT_CONFIG_NOSYSTEM: "1" },
    })
      .stdout.toString()
      .trim(),
  commit = (m: string) => (git("commit", "-q", "--allow-empty", "-m", m), git("rev-parse", "HEAD")),
  app = (at: string, sha: string, built: number, dirty = false) => {
    mkdirSync(join(at, "Contents/_CodeSignature"), { recursive: true });
    writeFileSync(join(at, "Contents/_CodeSignature/CodeResources"), "");
    const stamp = JSON.stringify({ built, commit: sha, dirty });
    writeFileSync(
      join(at, "Contents/Info.plist"),
      `<plist><dict><key>CFBundleShortVersionString</key><string>${VERSION}</string><key>BatonBuild</key><string>${stamp}</string></dict></plist>`,
    );
    return at;
  };
let a = "",
  b = "",
  c = "";
const sleeper = Bun.spawn(["/bin/sleep", "300"], { stdout: "ignore" });
/** As claim() writes it. */
const waits = (sha: string, state = "waiting") => {
  const start = Bun.spawnSync(["/bin/ps", "-o", "lstart=", "-p", `${sleeper.pid}`], { env: { TZ: "UTC", LC_ALL: "C" } }).stdout.toString();
  writeFileSync(
    record,
    JSON.stringify({
      id: "one",
      pid: sleeper.pid,
      start: start.trim(),
      since: Date.now(),
      state,
      app: join(repo, "dist/Baton.app"),
      build: { version: VERSION, built: Date.now() - 60_000, commit: sha },
      older: false,
    }),
  );
};
beforeAll(async () => {
  mkdirSync(repo);
  git("init", "-qb", "main");
  [a, b, c] = ["a", "b", "c"].map(commit);
  app(join(home, "Applications/Baton.app"), b, Date.now() - 3600_000);
  extra.BATON_PS = "/usr/bin/true"; // not the real list of processes
  await up();
}, 15_000);
afterAll(async () => {
  sleeper.kill();
  await down();
});
/** Opens Settings and reads the last lines once they say something. */
const READ = `
  baton.command("settings");
  await U(() => /build is ready|build ready/.test(txt(".upd")));
  R.t = txt(".upd");
  $(".upd").scrollIntoView();
`;

it("names the installed commit, and only a build that has more than that as ready", async () => {
  // An older commit, although it was built last.
  writeFileSync(builds, JSON.stringify([app(join(repo, "old/dist/Baton.app"), a, Date.now())]));
  const one = await ui(READ);
  expect(one.t).toContain(`Baton ${VERSION} · ${b.slice(0, 7)}, built `);
  expect(one.t).toContain("No newer build is ready, and no installer waits");
  const l = [join(repo, "old/dist/Baton.app"), app(join(repo, "dist/Baton.app"), c, Date.now(), true), join(repo, "gone/dist/Baton.app")];
  writeFileSync(builds, JSON.stringify(l));
  const two = await ui(READ, "updates-ready");
  expect(two.t).toContain(`Newest build ready: ${VERSION} · ${c.slice(0, 7)} with changes, built `);
  expect(two.t).toContain("in ~/checkout. No installer waits");
}, 30_000);

it("names the agent for which an installer waits, and cancels it", async () => {
  const u = await start("claude-1", "long, long"); // half a minute, or until it is stopped
  await until(() => S.get(u)?.status === "working");
  waits(c);
  await ui(`${READ} await U(() => $(".upd-w")); $(".upd").scrollIntoView();`, "updates-waiting");
  const title = S.get(u)!.title,
    r = await ui(
      `${READ}
      await U(() => $(".upd-w"));
      R.w = txt(".upd-w");
      R.who = txt(".upd-w .tl");
      B("Cancel", $(".upd-w")).click();
      await U(() => !$(".upd-w"));
      R.after = txt(".upd");`,
    );
  expect(r.w).toMatch(
    new RegExp(`An installer has waited since \\d\\d:\\d\\d with ${VERSION} · ${c.slice(0, 7)}, built .*, until this is done: `),
  );
  expect(r.who).toBe(title);
  expect(r.after).toContain("No installer waits");
  // It finds out by itself that its note is gone; its process is not touched.
  expect([existsSync(record), sleeper.exitCode]).toEqual([false, null]);
}, 30_000);

it("what is being installed cannot be cancelled, one that has ended does not count, and another one is not cancelled by mistake", async () => {
  waits(c, "installing");
  const r = await ui(`${READ} await U(() => $(".upd-w")); R.w = txt(".upd-w"); R.b = $$(".upd-w .btn").length;`);
  expect([r.w.startsWith(`Being installed now: ${VERSION}`), r.b]).toEqual([true, 0]);
  const refused = async (id: string) => call("updateCancel", { id }).then(String, (e) => e.message);
  expect(await refused("one")).toContain("being installed already");
  waits(c);
  expect(await refused("another")).toContain("Another build waits by now");
  expect(JSON.parse(readFileSync(record, "utf8")).id).toBe("one");
  // The number belongs to another process by now.
  writeFileSync(record, readFileSync(record, "utf8").replace(/"start":"[^"]*"/, '"start":"Thu Jan  1 00:00:00 1970"'));
  expect((await call("updates")).installer).toBe(null);
}, 30_000);
