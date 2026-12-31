// New versions from GitHub: Baton finds one, loads it, waits until nothing is interrupted and puts it in place; and the line that installs the
// first one. GitHub, the apps and the agents are pretended. The core, scripts/swap.sh, scripts/sign.sh and install.sh are the real ones.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { call, down, events, extra, home, idle, restart, start, until, up } from "./harness.ts";
import { VERSION } from "../core/version.ts";

const root = join(import.meta.dir, ".."),
  MAC = process.platform === "darwin",
  on = MAC ? test : test.skip,
  ID = "io.example.baton",
  NEXT = "99.1.0",
  apps = join(home, "Applications"),
  app = join(apps, "Baton.app"),
  hub = join(home, "github"),
  sha = (f: string) => new Bun.CryptoHasher("sha256").update(readFileSync(f)).digest("hex"),
  sync = (cmd: string[], env: Record<string, string> = {}) => {
    const p = Bun.spawnSync(cmd, { env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", ...env }, stdout: "pipe", stderr: "pipe" });
    return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };
/** A few kilobytes that look like Baton.app: a program that only sleeps, and the scripts that come with it. */
function pretend(at: string, version: string, o: { release?: boolean; id?: string } = {}) {
  const c = join(at, "Contents");
  mkdirSync(join(c, "MacOS"), { recursive: true });
  mkdirSync(join(c, "Resources"), { recursive: true });
  for (const n of ["Baton", "baton-core"]) cpSync(join(home, "sleeper"), join(c, "MacOS", n));
  for (const f of ["sign.sh", "swap.sh"]) cpSync(join(root, "scripts", f), join(c, "Resources", f));
  const stamp = JSON.stringify({ built: 1, ...(o.release === false ? {} : { release: true }) });
  writeFileSync(
    join(c, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${o.id || ID}</string><key>CFBundleExecutable</key><string>Baton</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${version}</string><key>BatonBuild</key><string>${stamp}</string></dict></plist>`,
  );
  const s = sync(["/usr/bin/codesign", "--force", "--deep", "--sign", "-", at]);
  if (s.code) throw new Error(s.out);
  return at;
}
const versionOf = (a: string) =>
  sync(["/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", join(a, "Contents/Info.plist")]).out.trim();
/** Lays a release onto the pretended GitHub. */
function publish(version: string, o: { release?: boolean; id?: string; damaged?: boolean; notes?: string } = {}) {
  rmSync(hub, { recursive: true, force: true });
  mkdirSync(hub, { recursive: true });
  const name = `Baton-${version}-mac-${process.arch}.zip`,
    src = pretend(join(home, "made", version, "Baton.app"), version, o);
  expect(sync(["/usr/bin/ditto", "-c", "-k", "--keepParent", src, join(hub, name)]).code).toBe(0);
  const size = readFileSync(join(hub, name)).length,
    sum = sha(join(hub, name));
  writeFileSync(
    join(hub, "latest.json"),
    JSON.stringify({ version, notes: o.notes || "- **Faster**", files: { [name]: { sha256: sum, size } } }, null, 2),
  );
  writeFileSync(join(hub, "SHA256SUMS"), `${sum}  ${name}\n`);
  if (o.damaged) {
    const b = readFileSync(join(hub, name));
    b[b.length - 1] ^= 1;
    writeFileSync(join(hub, name), b);
  }
}
let asked: string[] = [];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(r) {
    const n = new URL(r.url).pathname.slice(1);
    asked.push(n);
    return existsSync(join(hub, n)) ? new Response(Bun.file(join(hub, n))) : new Response("no", { status: 404 });
  },
});
const from = `http://127.0.0.1:${server.port}`,
  state = () => call("newVersion");
beforeAll(async () => {
  mkdirSync(hub, { recursive: true });
  if (MAC) {
    writeFileSync(join(home, "s.c"), "#include <unistd.h>\nint main(void) { for (;;) pause(); }\n");
    expect(sync(["/usr/bin/cc", "-o", join(home, "sleeper"), join(home, "s.c")]).code).toBe(0);
    pretend(app, VERSION);
  }
  Object.assign(extra, {
    BATON_RELEASES: from,
    BATON_APP: app,
    BATON_NO_OPEN: "1",
    BATON_BUSY_EVERY: "100",
    BATON_RELEASE_WAIT: "3600000",
  });
  await up();
}, 40_000);
afterAll(async () => {
  server.stop(true);
  await down();
});

describe("what a release says", async () => {
  const { newer, read } = await import("../core/releases.ts");
  test("which version is newer", () => {
    expect([newer("4.10.0", "4.9.2"), newer("5.0.0", "4.9.9"), newer("4.3.1", "4.3.0")]).toEqual([true, true, true]);
    expect([newer("4.3.0", "4.3.0"), newer("4.2.9", "4.3.0"), newer("5.0.0-beta", "4.3.0"), newer("", "4.3.0")]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
  test("a link in its text leads to a page and never to a file", () => {
    const n = read(JSON.stringify({ version: "5.0.0", notes: "[a](~/x.pdf) [b](file:///etc/hosts) [c](https://example.org/c)" })).notes;
    expect(n).toBe("[a] [b] [c](https://example.org/c)");
  });
  test("only files with a name, a size and a checksum count", () => {
    const ok = { sha256: "a".repeat(64), size: 5 };
    expect(
      Object.keys(
        read(
          JSON.stringify({
            version: "5.0.0",
            files: { "a.zip": ok, "../b.zip": ok, "c.zip": { ...ok, sha256: "x" }, "d.zip": { ...ok, size: 9e9 } },
          }),
        ).files,
      ),
    ).toEqual(["a.zip"]);
    expect(() => read(JSON.stringify({ version: "5.0.0; rm" }))).toThrow("which version");
  });
});

on(
  "nothing is loaded before the person says so, and an older release is none",
  async () => {
    await expect(call("newVersionLook")).rejects.toThrow("no release yet");
    publish("4.0.0");
    expect(await call("newVersionLook")).toMatchObject({ on: true, state: "none" });
    publish(NEXT, { notes: "- **Faster** than before" });
    asked = [];
    expect(await call("newVersionLook")).toMatchObject({ state: "new", version: NEXT, notes: "- **Faster** than before", how: "here" });
    expect(asked).toEqual(["latest.json"]);
    expect(events.some((e) => e.t === "release" && e.v.version === NEXT)).toBe(true);
  },
  30_000,
);
on(
  "a damaged file, another app and an app that is no release are refused, and the old one stays",
  async () => {
    for (const [o, why] of [
      [{ damaged: true }, "damaged"],
      [{ id: "io.example.other" }, "not the Baton it should be"],
      [{ release: false }, "not the Baton it should be"],
    ] as const) {
      publish(NEXT, o);
      await call("newVersionLook");
      await call("newVersionInstall");
      let s = await state();
      for (let i = 0; i < 200 && s.state !== "failed"; i++) s = (await Bun.sleep(50), await state());
      expect(s).toMatchObject({ state: "failed", why: expect.stringContaining(why) });
      expect([versionOf(app), readdirSync(apps)]).toEqual([VERSION, ["Baton.app"]]);
    }
  },
  60_000,
);
on(
  "it waits for an agent that works, can be cancelled, and then takes the place of the one that runs",
  async () => {
    publish(NEXT);
    await call("newVersionLook");
    const u = await start("claude-1", "long, long");
    const uid = u.uid ?? u;
    await call("newVersionInstall");
    let s = await state();
    for (let i = 0; i < 200 && s.state !== "waiting"; i++) s = (await Bun.sleep(50), await state());
    expect(s.state).toBe("waiting");
    await Bun.sleep(700);
    expect([(await state()).state, versionOf(app)]).toEqual(["waiting", VERSION]);
    expect(await call("newVersionCancel")).toMatchObject({ state: "new" });
    await until(() => !existsSync(join(apps, ".Baton.new.app")));
    await call("interrupt", { uid });
    await idle(uid);
    // The app that runs, as a process: it has to end before it is replaced.
    const p = Bun.spawn([join(app, "Contents/MacOS/Baton")], { stdout: "ignore" });
    await call("newVersionInstall");
    await until(() => versionOf(app) === NEXT, 30_000);
    await p.exited;
    expect(sync(["/usr/bin/codesign", "--verify", "--deep", app]).code).toBe(0);
    // Signed with the key of this Mac and not as it came, so that macOS remembers what it has allowed.
    expect(sync(["/usr/bin/codesign", "-dv", "--verbose=2", app]).out).toContain("Authority=Baton (made on this Mac)");
    expect(readdirSync(apps)).toEqual(["Baton.app"]);
  },
  90_000,
);
on(
  "cancelled and begun again at once, only the second one goes on",
  async () => {
    rmSync(app, { recursive: true });
    pretend(app, VERSION);
    await restart(); // the one before has done its work and waits for its end
    publish(NEXT);
    await call("newVersionLook");
    const r = await start("claude-1", "long, long"),
      uid = r.uid ?? r;
    for (let i = 0; i < 3; i++) {
      await call("newVersionInstall");
      await Bun.sleep(i * 60);
      await call("newVersionCancel");
    }
    await call("newVersionInstall");
    let s = await state();
    for (let i = 0; i < 300 && s.state === "loading"; i++) s = (await Bun.sleep(50), await state());
    expect(s.state).toBe("waiting");
    await call("interrupt", { uid });
    await until(() => versionOf(app) === NEXT, 30_000);
    await Bun.sleep(500);
    const log = readFileSync(join(home, "Library/Application Support/Baton/logs/install.log"), "utf8");
    expect(log.match(/new version for/g)!.length).toBe(2); // this one, and that of the test before
  },
  90_000,
);
on(
  "GitHub is asked once a day, and what it said is still known after Baton was closed",
  async () => {
    rmSync(app, { recursive: true });
    pretend(app, VERSION);
    await restart();
    publish(NEXT);
    await call("newVersionLook");
    extra.BATON_RELEASE_WAIT = "50";
    asked = [];
    await restart();
    await Bun.sleep(600);
    expect(asked).toEqual([]);
    expect(await state()).toMatchObject({ state: "new", version: NEXT });
    extra.BATON_RELEASE_WAIT = "3600000";
  },
  60_000,
);
on(
  "a program that was started through a link to the folder is ended as well",
  async () => {
    const box = join(home, "linked"),
      old = pretend(join(box, "Baton.app"), "1.0.0"),
      next = pretend(join(box, ".Baton.new.app"), "2.0.0");
    symlinkSync(box, join(home, "link"));
    const p = Bun.spawn([join(home, "link/Baton.app/Contents/MacOS/baton-core")], { stdout: "ignore" }),
      other = Bun.spawn([join(home, "sleeper")], { stdout: "ignore" });
    await Bun.sleep(100);
    // As a process of its own, because the end of this one is collected here.
    const s = Bun.spawn(["/bin/bash", join(root, "scripts/swap.sh"), next, old, join(box, "previous.app"), String(p.pid)], {
      env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", BATON_NO_OPEN: "1" },
      stdout: "ignore",
    });
    expect(await s.exited).toBe(0);
    expect([p.signalCode, other.exitCode, versionOf(old)]).toEqual(["SIGTERM", null, "2.0.0"]);
    other.kill();
  },
  30_000,
);
on("when the new one cannot be put there, the old one is there again", () => {
  const box = join(home, "swap"),
    old = pretend(join(box, "Baton.app"), "1.0.0"),
    s = sync(["/bin/bash", join(root, "scripts/swap.sh"), join(box, "missing.app"), old, join(box, "previous.app")], {
      BATON_NO_OPEN: "1",
    });
  expect([s.code, versionOf(old)]).toEqual([1, "1.0.0"]);
});

describe("the line that installs Baton", () => {
  const own = (n: string) => {
    const h = join(home, n);
    mkdirSync(h, { recursive: true });
    return h;
  };
  on(
    "puts the newest one into the Applications folder of the home, and says what is missing",
    async () => {
      publish(NEXT);
      const h = own("anna home"),
        r = await installAt(h);
      expect(r.out).toContain(`Baton ${NEXT} is installed`);
      expect(r.out).toContain("none is here yet");
      expect(r.out).toContain("share them with nobody");
      expect([r.code, versionOf(join(h, "Applications/Baton.app"))]).toEqual([0, NEXT]);
      // Again, over the one that is there; that one is kept.
      publish("99.2.0");
      expect((await installAt(h)).code).toBe(0);
      expect(versionOf(join(h, "Applications/Baton.app"))).toBe("99.2.0");
      expect(versionOf(join(h, "Library/Application Support/Baton/updates/previous.app"))).toBe(NEXT);
    },
    60_000,
  );
  on(
    "installs nothing that is damaged, over a Baton that is open, or over one that somebody has built",
    async () => {
      const h = own("bert"),
        at = join(h, "Applications/Baton.app");
      publish(NEXT, { damaged: true });
      expect(await installAt(h)).toMatchObject({ code: 1, out: expect.stringContaining("damaged, so nothing was installed") });
      expect(existsSync(at)).toBe(false);
      publish(NEXT);
      pretend(at, "1.0.0", { id: "io.example.own" });
      expect(await installAt(h)).toMatchObject({ code: 1, out: expect.stringContaining("built for themselves") });
      rmSync(at, { recursive: true });
      pretend(at, "1.0.0");
      const p = Bun.spawn([join(at, "Contents/MacOS/Baton")], { stdout: "ignore" });
      expect(await installAt(h)).toMatchObject({ code: 1, out: expect.stringContaining("Baton is open") });
      p.kill();
      await p.exited;
      expect(versionOf(at)).toBe("1.0.0");
    },
    60_000,
  );
  test("half of it does nothing", async () => {
    const s = readFileSync(join(root, "install.sh"), "utf8"),
      f = join(home, "half.sh");
    writeFileSync(f, s.slice(0, s.lastIndexOf('main "$@"')));
    chmodSync(f, 0o700);
    expect(sync(["/bin/bash", f], { BATON_RELEASES: from })).toEqual({ code: 0, out: "" });
    expect(await installAt(own("carl"), `${from}/nothing`)).toMatchObject({
      code: 1,
      out: expect.stringContaining("There is no release of Baton to load"),
    });
  });
  /** Not at once: the pretended GitHub answers in this process. */
  async function installAt(h: string, at = from) {
    const p = Bun.spawn(["/bin/bash", join(root, "install.sh")], {
      env: { HOME: h, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", BATON_RELEASES: at, BATON_NO_OPEN: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [a, b] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out: a + b };
  }
});

test("the list beside a release names every file, and none is made without its text", () => {
  const v = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
    d = join(home, "out"),
    make = (tag = `v${v}`) => sync([process.execPath, join(root, "scripts/manifest.ts"), d, tag], { PATH: dirname(process.execPath) });
  mkdirSync(d, { recursive: true });
  expect(make()).toMatchObject({ code: 1, out: expect.stringContaining(`Missing: Baton-${v}-mac-arm64.zip`) });
  for (const n of [
    `Baton-${v}-mac-arm64.zip`,
    `baton-${v}-linux-x64.tar.gz`,
    `baton-${v}-linux-arm64.tar.gz`,
    `baton_${v}_amd64.deb`,
    `baton_${v}_arm64.deb`,
    "PKGBUILD",
  ])
    writeFileSync(join(d, n), n);
  expect(make("v0.0.1")).toMatchObject({ code: 1, out: expect.stringContaining("The tag is v0.0.1") });
  expect(make().code).toBe(0);
  const j = JSON.parse(readFileSync(join(d, "latest.json"), "utf8"));
  expect([j.version, Object.keys(j.files).length, j.files[`baton_${v}_amd64.deb`].sha256]).toEqual([
    v,
    6,
    sha(join(d, `baton_${v}_amd64.deb`)),
  ]);
  expect(readFileSync(join(d, "NOTES.md"), "utf8")).toContain("install.sh | bash");
  expect(readFileSync(join(d, "SHA256SUMS"), "utf8").trim().split("\n").length).toBe(6);
});
