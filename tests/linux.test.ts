// What differs on Linux and has no other place in the tests: paths, disks, power and memory as the kernel tells them, words, keys, one core at a time.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { memory, power, script, waiting } from "../core/desktop.ts";
import { disks, lock } from "../core/os.ts";
import { linux, texts } from "../scripts/linux/words.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "baton-linux-"))),
  onLinux = test.skipIf(process.platform !== "linux");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the computer", () => {
  test("disks of people are open, the system and what holds all home folders are not", () => {
    const m = [
      "/dev/nvme0n1p2 / ext4 rw 0 0",
      "/dev/nvme0n1p1 /boot/efi vfat rw 0 0",
      "/dev/nvme0n1p3 /home ext4 rw 0 0",
      "/dev/sda1 /data ext4 rw 0 0",
      "/dev/sdb1 /media/dana/My\\040Disk exfat rw 0 0",
      "server:/export /scratch nfs4 rw 0 0",
      "//nas/share /srv/share cifs rw 0 0",
      "/dev/loop3 /snap/core22/1 squashfs ro 0 0",
      "tmpfs /run tmpfs rw 0 0",
      "gvfsd-fuse /run/user/1000/gvfs fuse.gvfsd-fuse rw 0 0",
      "/dev/sdc1 // ext4 rw 0 0",
      "",
    ].join("\n");
    expect(disks(m, "/home/dana")).toEqual(["/media", "/run/media", "/mnt", "/data", "/media/dana/My Disk", "/scratch", "/srv/share"]);
    expect(disks("/dev/sda1 /data ext4 rw 0 0\n", "/data/people/dana")).not.toContain("/data"); // the home folder lies on it, with those of others
    expect(disks("nonsense\n\n", "/home/dana")).toEqual(["/media", "/run/media", "/mnt"]);
  });
  test("power: no battery, one, two, one that says nothing, and the battery of a mouse", () => {
    const at = (name: string, l: Record<string, Record<string, string>>) => {
      for (const [n, f] of Object.entries(l)) {
        mkdirSync(join(dir, name, n), { recursive: true });
        for (const [k, v] of Object.entries(f)) writeFileSync(join(dir, name, n, k), v + "\n");
      }
      return power(join(dir, name));
    };
    expect(power(join(dir, "nowhere"))).toEqual({ battery: null, mains: true });
    expect(at("desk", { hidpp_battery_0: { type: "Battery", scope: "Device", capacity: "40" } })).toEqual({ battery: null, mains: true });
    expect(at("away", { BAT0: { type: "Battery", capacity: "61", status: "Discharging" }, AC: { type: "Mains", online: "0" } })).toEqual({
      battery: 61,
      mains: false,
    });
    expect(
      at("two", {
        BAT0: { type: "Battery", capacity: "50", status: "Full" },
        BAT1: { type: "Battery", capacity: "70", status: "Charging" },
        AC: { type: "Mains", online: "1" },
      }),
    ).toEqual({ battery: 60, mains: true });
    expect(at("mute", { BAT0: { type: "Battery", status: "Discharging" } })).toEqual({ battery: null, mains: false }); // not "0 %"
  });
  test("memory: what the kernel would give back does not count as used", () => {
    expect(memory("MemTotal:       16000000 kB\nMemFree:  100 kB\nMemAvailable:    4000000 kB\n")).toEqual({
      used: 12000000 * 1024,
      total: 16000000 * 1024,
    });
    expect(memory("MemTotal: 100 kB\nMemAvailable: 200 kB\n")).toEqual({ used: 0, total: 102400 });
    expect([memory(""), memory("MemTotal: 100 kB\n")]).toEqual([null, null]);
    expect([waiting("some avg10=0.00 avg60=7.25 avg300=1.00 total=9\nfull avg10=0"), waiting("")]).toEqual([7.25, null]);
  });
  onLinux("a terminal gets the folder and the command whatever they are called, and no key of an API", () => {
    const odd = join(dir, 'it\'s $(touch pwned) `x` "q" \n line'),
      f = join(dir, "run.sh");
    mkdirSync(odd);
    writeFileSync(f, script(odd, "", `printf '%s|' "$PWD" "$OPENAI_API_KEY" "$KEPT"`), { mode: 0o700 });
    const r = Bun.spawnSync([f], { cwd: dir, env: { ...process.env, TERM: "dumb", OPENAI_API_KEY: "must-not-leak", KEPT: "kept" } });
    expect(r.stdout.toString()).toContain(`${odd}||kept|`);
    expect(readdirSync(dir)).not.toContain("pwned");
  });
});

describe("words", () => {
  test("shortcuts and names of a Mac read as they are called here", () => {
    for (const [mac, here] of [
      ["Search (⌘K)", "Search (Ctrl+K)"],
      ["⇧⌘A", "Ctrl+Shift+A"],
      ["Hide (⌃`)", "Hide (Ctrl+`)"],
      ["⌃⌘S gives their room to the page", "F9 gives their room to the page"],
      ["⌥⌘↓ ⌥⌘↑", "Ctrl+PgDn Ctrl+PgUp"],
      ["⌥⏎", "Alt+Enter"],
      ["Open beside (⌥ click)", "Open beside (Alt click)"],
      ["Show in Finder", "Show in the file manager"],
      ["The Mac's keychain did not take the login", "The keyring did not take the login"],
      ["on this Mac", "on this computer"],
      ["Machine, Macro and MacCormack", "Machine, Macro and MacCormack"],
    ])
      expect(linux(mac)).toBe(here);
  });
  test("only texts of the program change: no name, no pattern, no comment, and no Mac that is meant", () => {
    const src = `import x from "./Mac.ts"; // on the Mac
const isMac = /\\bMac\\b/.test(s), a = { Mac: 1 }, t = \`On \${isMac} Mac\`, n = "Mac";
const j = <b title="⌘K">This Mac {isMac}</b>;`;
    expect(texts(src, "a.tsx").code).toBe(
      src.replace("} Mac`", "} computer`").replace('"⌘K"', '"Ctrl+K"').replace(">This Mac {", ">This computer {"),
    );
  });
  test("nothing in the interface still speaks of a Mac's keys, and what looks for a key knows both ways to write it", () => {
    const root = join(import.meta.dir, ".."),
      signs = /[⌘⌥⇧⌃]/;
    for (const f of new Bun.Glob("ui/*.{ts,tsx}").scanSync(root)) {
      const src = ts.createSourceFile(f, texts(readFileSync(join(root, f), "utf8"), f).code, ts.ScriptTarget.Latest, true),
        see = (n: ts.Node) => {
          if (ts.isRegularExpressionLiteral(n)) {
            if (signs.test(n.text)) expect([f, n.text]).toEqual([f, expect.stringMatching(/Ctrl|Alt/)]);
          } else if (!n.getChildCount() && !ts.isTypeNode(n)) expect([f, n.getText().match(signs)?.input]).toEqual([f, undefined]);
          ts.forEachChild(n, see);
        };
      see(src);
    }
  });
});

onLinux(
  "one core for one folder, also when three are started at once, and its agents do not inherit the lock",
  async () => {
    const data = join(dir, "data"),
      go = () =>
        Bun.spawn([process.execPath, "run", join(import.meta.dir, "../core/main.ts")], {
          env: {
            PATH: process.env.PATH!,
            HOME: dir,
            BATON_DATA: data,
            BATON_KEEP: "1",
            BATON_TAILSCALE: join(dir, "none"),
            BATON_CLAUDE_PROBE: "off",
          },
          stdout: "pipe",
          stderr: "ignore",
        }),
      all = [go(), go(), go()];
    await Promise.race([Promise.all(all.map((p) => p.exited)), Bun.sleep(6000)]);
    const live = all.filter((p) => p.exitCode === null);
    expect(live.length).toBe(1);
    expect(JSON.parse(readFileSync(join(data, "core.json"), "utf8")).pid).toBe(live[0].pid);
    expect(all.filter((p) => p !== live[0]).map((p) => p.exitCode)).toEqual([0, 0]);
    const fds = readdirSync(`/proc/${live[0].pid}/fd`).filter((n) => {
      try {
        return readlinkSync(`/proc/${live[0].pid}/fd/${n}`).endsWith("core.lock");
      } catch {
        return false;
      }
    });
    expect(fds.length).toBe(1);
    expect(readFileSync(`/proc/${live[0].pid}/fdinfo/${fds[0]}`, "utf8")).toMatch(/^flags:\s+0?2\d{6}$/m); // O_CLOEXEC
    live[0].kill("SIGKILL");
    await live[0].exited;
    const next = go(); // killed, and the next one gets in at once
    await Bun.sleep(3500);
    expect(next.exitCode).toBeNull();
    next.kill();
    await next.exited;
  },
  25000,
);
test("a drive that knows no locks keeps nobody out, and a lock that another one has does", () => {
  const f = join(dir, "x.lock");
  expect(lock(f, () => -1)).toBe(true);
  expect(lock(f, () => 0)).toBe(true);
  let n = 0;
  expect(lock(f, () => (n++ ? 0 : -1))).toBe(false);
  expect(readdirSync(dir).filter((x) => x.startsWith("x.lock"))).toEqual(["x.lock"]);
});
test("the home folder of this computer is not one of its disks", () =>
  expect(disks().some((d) => (homedir() + "/").startsWith(d + "/"))).toBe(false));
