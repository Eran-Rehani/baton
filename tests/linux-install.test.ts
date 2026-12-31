// The archive for every Linux without apt, its script that installs Baton for one person (scripts/linux/portable-install.sh), and the PKGBUILD.
// Everything happens in folders of the test, with pretend package tools: nothing of the real home is read or written.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { archive } from "../scripts/linux/pack.ts";

const root = join(import.meta.dir, ".."),
  dir = realpathSync(mkdtempSync(join(tmpdir(), "baton-install-"))),
  arch = process.arch === "arm64" ? "arm64" : "x64";
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const put = (f: string, what: string, mode = 0o644) => {
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, what);
  chmodSync(f, mode);
};

/** An archive with a pretend program, unpacked. */
function unpacked(version: string, extra = "") {
  const at = join(dir, `${version}${extra ? "-" + extra : ""}`),
    laid = join(at, "laid"),
    lib = join(laid, "usr/lib/baton"),
    share = join(laid, "usr/share");
  put(join(lib, "baton"), "#!/usr/bin/python3 -I\n", 0o755);
  put(join(lib, "baton-core"), `#!/bin/sh\n${extra === "broken" ? "exit 126" : `echo ${version}`}\n`, 0o755);
  put(join(lib, "build.json"), JSON.stringify({ version, built: 1, how: "apt" }));
  put(join(lib, `ui/only-in-${version}.js`), "1");
  put(join(share, "icons/hicolor/48x48/apps/baton.png"), "png");
  put(join(share, "icons/hicolor/symbolic/apps/baton-symbolic.svg"), "svg");
  put(join(share, "icons/hicolor/symbolic/apps/baton-attention-symbolic.svg"), "svg");
  put(
    join(share, "applications/io.github.muzzybear54.baton.desktop"),
    "[Desktop Entry]\nName=Baton\nExec=baton %U\nMimeType=x-scheme-handler/baton;\n\n[Desktop Action quick]\nExec=baton --quick\n",
  );
  put(join(share, "doc/baton/copyright"), "Copyright\n");
  const file = join(at, "a.tar.gz");
  writeFileSync(file, archive(laid, join(at, "stage"), { version, built: 1_700_000_000_000, arch }));
  expect(Bun.spawnSync(["tar", "-xzf", file, "-C", at]).exitCode).toBe(0);
  return { file, folder: join(at, "baton") };
}

/** Only what the script may use: a few real tools, and pretend ones for everything that it looks for. */
function computer(name: string, o: { without?: string[]; os?: string } = {}) {
  const at = join(dir, "computer-" + name),
    home = join(at, "home"),
    bin = join(at, "bin"),
    log = join(at, "calls"),
    lacks = new Set(o.without);
  mkdirSync(home, { recursive: true });
  mkdirSync(bin, { recursive: true });
  for (const t of "sh sed awk cp mv rm ln mkdir chmod touch cat tr head cut grep id uname dirname readlink mktemp".split(" "))
    symlinkSync(Bun.which(t)!, join(bin, t));
  const fake = (t: string, body = "exit 0") => {
    rmSync(join(bin, t), { force: true });
    put(join(bin, t), `#!/bin/sh\n${body}\n`, 0o755);
  };
  for (const t of "secret-tool gnome-keyring-daemon notify-send git xdg-open gdbus ps ssh bwrap socat".split(" "))
    if (!lacks.has(t)) fake(t);
  if (!lacks.has("font")) fake("fc-list", "echo Inter");
  fake("xdg-mime", `echo "xdg-mime $*" >>'${log}'`);
  // The pretend Python answers what the script asks: is it new enough, and can each part be loaded?
  fake(
    "python3",
    `case "$3" in
*version_info*) exit ${lacks.has("python") ? 1 : 0} ;;
'import gi') exit ${lacks.has("gi") ? 1 : 0} ;;
*AyatanaAppIndicator3*) exit ${lacks.has("tray") ? 1 : 0} ;;
*WebKit2*) exit ${lacks.has("webkit") ? 1 : 0} ;;
*Soup*) exit ${lacks.has("soup") ? 1 : 0} ;;
*Gtk*) exit ${lacks.has("gtk") ? 1 : 0} ;;
esac
exit 9`,
  );
  put(join(at, "os-release"), o.os ?? 'PRETTY_NAME="Arch Linux"\nID=arch\n');
  const env = {
    HOME: home,
    PATH: bin,
    BATON_PYTHON: join(bin, "python3"),
    BATON_OS_RELEASE: join(at, "os-release"),
    BATON_SYSTEM_DIR: join(at, "system/baton"),
  };
  return {
    at,
    home,
    fake,
    env,
    lib: join(home, ".local/lib/baton"),
    entry: join(home, ".local/share/applications/io.github.muzzybear54.baton.desktop"),
    calls: () => (existsSync(log) ? readFileSync(log, "utf8") : ""),
    run(script: string, ...args: string[]) {
      const r = Bun.spawnSync([join(bin, "sh"), script, ...args], { env, cwd: at, stdin: "ignore" }); // as the updater: nothing to ask
      return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
    },
  };
}
/** Every file below a folder, so that "nothing was changed" can be said. */
const all = (d: string) => [...new Bun.Glob("**/*").scanSync({ cwd: d, dot: true, onlyFiles: false })].sort();

let one: ReturnType<typeof unpacked>, two: ReturnType<typeof unpacked>;
beforeAll(() => {
  one = unpacked("1.0.0");
  two = unpacked("2.0.0");
});

test("the archive holds one folder with the program, what the desktop shows, and the script", () => {
  const names = Bun.spawnSync(["tar", "-tzf", one.file]).stdout.toString().trim().split("\n");
  expect(names.every((n) => n.startsWith("baton/"))).toBe(true);
  for (const n of ["install", "lib/baton", "lib/baton-core", "lib/build.json", "share/applications/io.github.muzzybear54.baton.desktop"])
    expect(names).toContain("baton/" + n);
  for (const n of ["install", "lib/baton", "lib/baton-core"]) expect(statSync(join(one.folder, n)).mode & 0o111).not.toBe(0);
  expect(readFileSync(join(one.folder, "install"), "utf8")).toBe(readFileSync(join(root, "scripts/linux/portable-install.sh"), "utf8"));
  expect(JSON.parse(readFileSync(join(one.folder, "lib/build.json"), "utf8"))).toEqual({
    version: "1.0.0",
    built: 1_700_000_000_000,
    arch,
    how: "user",
  });
});

test("installs for one person, with an entry that names the program in full", () => {
  const c = computer("fresh"),
    r = c.run(join(one.folder, "install"));
  expect([r.code, r.out]).toEqual([0, expect.stringContaining("Baton 1.0.0 is installed.")]);
  expect(r.out).toContain(`Open it from your programs, or with: ${c.home}/.local/bin/baton`);
  expect(r.out).not.toContain("sudo");
  expect(readlinkSync(join(c.home, ".local/bin/baton"))).toBe(c.lib + "/baton");
  expect(statSync(join(c.lib, "install")).mode & 0o111).not.toBe(0);
  const entry = readFileSync(c.entry, "utf8");
  expect(entry).toContain(`Exec=${c.lib}/baton %U\n`);
  expect(entry).toContain(`Exec=${c.lib}/baton --quick\n`);
  expect(existsSync(join(c.home, ".local/share/icons/hicolor/48x48/apps/baton.png"))).toBe(true);
  expect(c.calls()).toContain("xdg-mime default io.github.muzzybear54.baton.desktop x-scheme-handler/baton");
});

test("a home folder with blanks and signs in its name is quoted as desktop files want it", () => {
  const c = computer("odd"),
    home = join(c.at, "a $b `c` 100%");
  mkdirSync(home);
  c.env.HOME = home;
  expect(c.run(join(one.folder, "install")).code).toBe(0);
  const entry = readFileSync(join(home, ".local/share/applications/io.github.muzzybear54.baton.desktop"), "utf8");
  expect(entry).toContain(`Exec="${c.at}/a \\\\$b \\\\\`c\\\\\` 100%%/.local/lib/baton/baton" %U\n`);
});

test("a newer version takes the place of the old one as a whole", () => {
  const c = computer("update");
  c.run(join(one.folder, "install"));
  const r = c.run(join(two.folder, "install"));
  expect([r.code, r.out]).toEqual([0, expect.stringContaining("Baton 2.0.0 is installed, in the place of 1.0.0.")]);
  expect(readdirSync(join(c.lib, "ui"))).toEqual(["only-in-2.0.0.js"]);
  expect(readdirSync(dirname(c.lib))).toEqual(["baton"]); // nothing of the old one or of the copying is left
});

test("removing takes all away but the data, also from the installed copy", () => {
  const c = computer("remove"),
    data = join(c.home, ".local/share/baton/baton.db"),
    mime = join(c.home, ".config/mimeapps.list"),
    auto = join(c.home, ".config/autostart/io.github.muzzybear54.baton.desktop"),
    before = () => all(c.home);
  put(data, "mine");
  put(mime, "[Default Applications]\nx-scheme-handler/baton=io.github.muzzybear54.baton.desktop;\ntext/plain=nano.desktop\n");
  put(auto, "[Desktop Entry]\n");
  c.fake(
    "gsettings",
    `case "$1 $3" in "get custom-keybindings") echo "['/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom0/', '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/baton-quick/', '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/baton-show/']" ;; *) echo "$*" >>'${join(c.at, "keys")}' ;; esac`,
  );
  c.run(join(one.folder, "install"));
  const r = c.run(join(c.lib, "install"), "--remove");
  expect([r.code, r.out]).toEqual([0, expect.stringContaining(`Your data stays in ${c.home}/.local/share/baton.`)]);
  expect(readFileSync(data, "utf8")).toBe("mine");
  expect(before().filter((f) => /baton/i.test(f))).toEqual([".local/share/baton", ".local/share/baton/baton.db"]);
  expect(readFileSync(mime, "utf8")).toBe("[Default Applications]\ntext/plain=nano.desktop\n");
  expect(readFileSync(join(c.at, "keys"), "utf8")).toContain(
    "set org.gnome.settings-daemon.plugins.media-keys custom-keybindings ['/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom0/']\n",
  );
  expect(c.run(join(one.folder, "install"), "--remove").out).toContain("nothing to remove");
});

describe("it refuses and changes nothing", () => {
  const nothing = (c: ReturnType<typeof computer>, code: number, say: string) => {
    const was = all(c.home),
      r = c.run(join(one.folder, "install"));
    expect([r.code, r.out]).toEqual([code, expect.stringContaining(say)]);
    expect(all(c.home)).toEqual(was);
    return r.out;
  };
  test("as root", () => {
    const c = computer("root");
    c.fake("id", "echo 0");
    nothing(c, 1, "without sudo");
  });
  test("beside a package of the system", () => {
    const c = computer("system");
    mkdirSync(c.env.BATON_SYSTEM_DIR, { recursive: true });
    nothing(c, 1, "already installed for the whole computer");
  });
  test("for another processor", () => {
    const c = computer("processor");
    c.fake("uname", `echo ${arch === "x64" ? "aarch64" : "x86_64"}`);
    nothing(c, 1, `This archive is for ${arch} processors`);
  });
  test("where the program does not start", () => {
    const c = computer("musl"),
      r = c.run(join(unpacked("3.0.0", "broken").folder, "install"));
    expect([r.code, r.out]).toEqual([1, expect.stringContaining("needs a Linux with glibc")]);
    expect(all(c.home)).toEqual([]);
  });
  test("over a program of somebody else", () => {
    const c = computer("other");
    put(join(c.home, ".local/bin/baton"), "#!/bin/sh\necho another\n", 0o755);
    nothing(c, 1, "is not from this installer");
    rmSync(join(c.home, ".local/bin/baton"));
    put(join(c.lib, "notes.txt"), "mine");
    nothing(c, 1, "does not look like Baton");
    expect(c.run(join(one.folder, "install"), "--remove").code).toBe(1);
    expect(readFileSync(join(c.lib, "notes.txt"), "utf8")).toBe("mine");
  });
  test("when a required part is missing: code 3 and one command", () => {
    const c = computer("bare", { without: ["gi", "git"] }),
      out = nothing(c, 3, "Nothing was installed.");
    expect(out).toContain("  sudo pacman -S --needed python-gobject gtk3 webkit2gtk-4.1 libsoup3 git\n");
    expect(nothing(computer("old-python", { without: ["python"] }), 3, "Python 3.10 or newer")).toContain(
      "sudo pacman -S --needed python ",
    );
  });
});

test("without optional parts it installs and says what will not work", () => {
  const c = computer("optional", { without: ["secret-tool", "tray", "bwrap"] }),
    r = c.run(join(one.folder, "install"));
  expect([r.code, r.out]).toEqual([0, expect.stringContaining("Baton works without these, but then:")]);
  expect(r.out).toContain("no accounts can be connected (secret-tool)");
  expect(r.out).toContain("  sudo pacman -S --needed libayatana-appindicator libsecret bubblewrap\n");
  expect(lstatSync(c.lib).isDirectory()).toBe(true);
});

test("the build of a release says that it is one, as the Mac's does", () => {
  expect(readFileSync(join(root, "scripts/linux/build.ts"), "utf8")).toContain('process.env.BATON_RELEASE === "1" ? { release: true }');
});

test("--check only looks", () => {
  const c = computer("check", { without: ["webkit"] }),
    r = c.run(join(one.folder, "install"), "--check");
  expect([r.code, r.out]).toEqual([3, expect.stringContaining("Baton is not installed for you.")]);
  expect(all(c.home)).toEqual([]);
  const d = computer("check-fine");
  d.run(join(one.folder, "install"));
  const s = d.run(join(d.lib, "install"), "--check");
  expect([s.code, s.out]).toEqual([0, expect.stringContaining("Installed for you: Baton 1.0.0")]);
  expect(s.out).toContain("Everything Baton needs is there.");
});

test("the distribution is known from os-release, and its packages have their own names", () => {
  const webkit: Record<string, string> = {
    'ID=arch\nPRETTY_NAME="Arch Linux"': "sudo pacman -S --needed webkit2gtk-4.1",
    "ID=manjaro\nID_LIKE=arch": "sudo pacman -S --needed webkit2gtk-4.1",
    "ID=endeavouros\nID_LIKE=arch": "sudo pacman -S --needed webkit2gtk-4.1",
    "ID=fedora": "sudo dnf install webkit2gtk4.1",
    'ID="rocky"\nID_LIKE="rhel centos fedora"': "sudo dnf install webkit2gtk4.1",
    'ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"': "sudo zypper install typelib-1_0-WebKit2-4_1",
    'ID="opensuse-leap"\nID_LIKE="suse opensuse"': "sudo zypper install typelib-1_0-WebKit2-4_1",
    "ID=ubuntu\nID_LIKE=debian": "sudo apt install gir1.2-webkit2-4.1",
    'ID=linuxmint\nID_LIKE="ubuntu debian"': "sudo apt install gir1.2-webkit2-4.1",
    "ID=debian": "sudo apt install gir1.2-webkit2-4.1",
    'ID="void"': "Install them with the package manager of your distribution",
  };
  let n = 0;
  for (const [os, say] of Object.entries(webkit)) {
    const r = computer(`os-${n++}`, { without: ["webkit"], os: os + "\n" }).run(join(one.folder, "install"), "--check");
    expect([os, r.out]).toEqual([os, expect.stringContaining(say)]);
    if (os.includes("void")) expect(r.out).not.toContain("sudo");
  }
});

test("the PKGBUILD gets the version and the checksums of what was built", () => {
  const from = join(dir, "built"),
    to = join(dir, "arch"),
    { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")),
    go = () => Bun.spawnSync([process.execPath, join(root, "scripts/linux/pkgbuild.ts"), from, to]);
  mkdirSync(from);
  expect(go().exitCode).toBe(1); // nothing was built
  for (const a of ["x64", "arm64"]) writeFileSync(join(from, `baton-${version}-linux-${a}.tar.gz`), a);
  expect(go().exitCode).toBe(0);
  const text = readFileSync(join(to, "PKGBUILD"), "utf8"),
    sum = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
  expect(text).toContain(`pkgver=${version}\n`);
  expect(text).toContain(`sha256sums_x86_64=('${sum("x64")}')`);
  expect(text).toContain(`sha256sums_aarch64=('${sum("arm64")}')`);
  expect(text).not.toContain("@SHA256");
});

test("no script of the build needs shasum, which Arch does not have in its PATH", () => {
  expect(readFileSync(join(root, "scripts/build-ui.sh"), "utf8").replace(/^\s*#.*$/gm, "")).not.toContain("shasum");
});
