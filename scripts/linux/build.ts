// Builds Baton for Linux: dist/linux/baton_<version>_<processor>.deb, which apt installs together with all that it needs. Nothing but Bun is needed for
// it, on Linux or on a Mac: the window is a program in Python, and Bun makes the core for either processor.
//   bun scripts/linux/build.ts                 for this computer (on a Mac: for Intel and AMD)
//   bun scripts/linux/build.ts x64 arm64       for these
//   bun scripts/linux/build.ts app.js <folder> only the script of the interface with the words of Linux (scripts/build-ui.sh calls this)
import { $ } from "bun";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { icon } from "./icon.ts";
import { words } from "./words.ts";

const root = join(import.meta.dir, "../.."),
  out = join(root, "dist/linux"),
  ID = "io.github.muzzybear54.baton",
  version: string = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
process.chdir(root);
const fail = (r: Bun.BuildOutput) => {
  if (r.success) return;
  for (const l of r.logs) console.error(l);
  process.exit(1);
};

/** The interface: the same as scripts/build-ui.sh makes for a Mac, but for the words. */
async function ui(to: string) {
  fail(
    await Bun.build({
      entrypoints: ["ui/main.tsx"],
      outdir: to,
      naming: "app.js",
      minify: true,
      target: "browser",
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [words],
    }),
  );
}
if (process.argv[2] === "app.js") {
  await ui(process.argv[3]);
  process.exit(0);
}

// ---------------------------------------------------------------- what is built
const git = async (...a: string[]) => {
    const r = await $`git ${a}`.nothrow().quiet();
    return r.exitCode ? "" : r.stdout.toString().trim();
  },
  commit = await git("rev-parse", "HEAD"),
  dirty =
    !!commit && !!(await git("status", "--porcelain", "--", "core", "ui", "shell", "skills", "scripts/linux", "package.json", "bun.lock")),
  built = Date.now(),
  stamp = { built, ...(commit ? { commit, dirty } : {}) },
  // Every later build has a higher number, so that apt takes it for an update: how many commits there are, then the minute. What comes after that is for
  // people. A copy without Git has no commits, and counts as older than any that has.
  number = `${version}+${commit ? await git("rev-list", "--count", "HEAD") : 0}.${Math.round(built / 60_000)}${commit ? `.g${commit.slice(0, 7)}` : ""}${dirty ? ".changed" : ""}`;

const ARCH = { x64: ["amd64", "bun-linux-x64-baseline"], arm64: ["arm64", "bun-linux-arm64"] } as const;
type Arch = keyof typeof ARCH;
const want = process.argv.slice(2).length ? process.argv.slice(2) : [process.platform === "linux" ? process.arch : "x64"];
for (const a of want)
  if (!(a in ARCH)) {
    console.error(`There is no Baton for "${a}", only for ${Object.keys(ARCH).join(" and ")}`);
    process.exit(2);
  }

// ---------------------------------------------------------------- the files of the package
const DESKTOP = `[Desktop Entry]
Type=Application
Name=Baton
GenericName=AI coding agents
Comment=Watch, drive and coordinate AI coding agents
Exec=baton %U
Icon=baton
Terminal=false
Categories=Development;
Keywords=agent;claude;codex;ai;
StartupNotify=true
StartupWMClass=${ID}
MimeType=x-scheme-handler/baton;
Actions=new;quick;

[Desktop Action new]
Name=New Session
Exec=baton baton://new

[Desktop Action quick]
Name=Quick Entry
Exec=baton --quick
`;
/** What apt brings along. The window needs the first line, the core the second; without the rest something is missing, but Baton works. */
const NEEDS = {
  Depends: [
    ...["python3 (>= 3.10)", "python3-gi", "gir1.2-gtk-3.0", "gir1.2-webkit2-4.1", "gir1.2-soup-3.0"],
    ...["libglib2.0-bin", "xdg-utils", "libnotify-bin", "libsecret-tools", "git", "procps"],
  ],
  Recommends: [
    ...["gir1.2-ayatanaappindicator3-0.1", "gnome-keyring | kwalletd6 | kwalletd5", "openssh-client", "fonts-inter"],
    ...["bubblewrap", "socat"], // for the sandboxes that Codex and Claude Code bring; the second one is used where the kernel is too old for Baton's fence
  ],
};
/** Lays the files as they will lie on the computer. */
async function lay(dir: string, arch: Arch) {
  const lib = join(dir, "usr/lib/baton"),
    share = join(dir, "usr/share"),
    put = (f: string, what: string | Uint8Array, mode = 0o644) => {
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, what);
      chmodSync(f, mode);
    };
  fail(
    await Bun.build({
      entrypoints: ["core/main.ts"],
      compile: { target: ARCH[arch][1] as Bun.Build.CompileTarget, outfile: join(lib, "baton-core") },
      minify: true,
      define: { BATON_BUILD: JSON.stringify(stamp) },
      plugins: [words],
    }),
  );
  chmodSync(join(lib, "baton-core"), 0o755);
  cpSync(join(out, "ui"), join(lib, "ui"), { recursive: true });
  cpSync("skills", join(lib, "skills"), { recursive: true, filter: (f) => !f.endsWith(".DS_Store") });
  put(join(lib, "baton"), readFileSync("shell/linux/baton.py"), 0o755);
  put(join(lib, "build.json"), JSON.stringify({ version, ...stamp }));
  for (const f of readdirSync("shell/linux/icons")) {
    const s = readFileSync(join("shell/linux/icons", f));
    put(join(lib, "icons", f), s);
    put(join(share, "icons/hicolor/symbolic/apps", f), s);
  }
  for (const n of [16, 24, 32, 48, 64, 128, 256, 512]) put(join(share, `icons/hicolor/${n}x${n}/apps/baton.png`), icon(n));
  put(join(share, `applications/${ID}.desktop`), DESKTOP);
  put(
    join(share, "doc/baton/copyright"),
    existsSync("LICENSE") ? readFileSync("LICENSE") : `Copyright ${new Date().getFullYear()} Ben Cohen\n`,
  );
  put(join(share, "doc/baton/LINUX.md"), readFileSync("docs/LINUX.md"));
  mkdirSync(join(dir, "usr/bin"), { recursive: true });
  symlinkSync("../lib/baton/baton", join(dir, "usr/bin/baton"));
}

// ---------------------------------------------------------------- the package: an "ar" of two "tar"s, written here, because a Mac has no dpkg
interface Entry {
  name: string;
  mode: number;
  data?: Uint8Array;
  link?: string;
}
function tar(l: Entry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const e of l) {
    const h = Buffer.alloc(512),
      oct = (n: number, at: number, len: number) => h.write(n.toString(8).padStart(len - 1, "0") + "\0", at, "latin1"),
      size = e.data?.length ?? 0,
      dir = !e.data && !e.link;
    if (Buffer.byteLength(e.name) > 99) throw new Error(`Too long for a package: ${e.name}`);
    h.write(e.name, 0, "utf8");
    oct(e.mode, 100, 8);
    oct(0, 108, 8); // root
    oct(0, 116, 8);
    oct(size, 124, 12);
    oct(Math.floor(built / 1000), 136, 12);
    h.write("        ", 148, "latin1");
    h.write(e.link ? "2" : dir ? "5" : "0", 156, "latin1");
    if (e.link) h.write(e.link, 157, "utf8");
    h.write("ustar\0" + "00", 257, "latin1");
    h.write("root", 265, "latin1");
    h.write("root", 297, "latin1");
    h.write(
      h
        .reduce((a, b) => a + b, 0)
        .toString(8)
        .padStart(6, "0") + "\0 ",
      148,
      "latin1",
    );
    parts.push(h);
    if (e.data) parts.push(e.data, Buffer.alloc((512 - (size % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}
/** Everything below a folder, folders first, in the order of the names. */
function entries(dir: string, at = "."): Entry[] {
  return readdirSync(join(dir, at), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((f): Entry[] => {
      const name = `${at}/${f.name}`,
        p = join(dir, name);
      if (f.isSymbolicLink()) return [{ name, mode: 0o777, link: readlinkSync(p) }];
      if (f.isDirectory()) return [{ name: name + "/", mode: 0o755 }, ...entries(dir, name)];
      return [{ name, mode: statSync(p).mode & 0o111 ? 0o755 : 0o644, data: readFileSync(p) }];
    });
}
function deb(dir: string, arch: Arch): Uint8Array {
  const l = entries(dir),
    md5 = l.filter((e) => e.data).map((e) => `${new Bun.CryptoHasher("md5").update(e.data!).digest("hex")}  ${e.name.slice(2)}\n`),
    control = `Package: baton
Version: ${number}
Architecture: ${ARCH[arch][0]}
Maintainer: Ben Cohen (https://github.com/MuzzyBear54/baton)
Installed-Size: ${Math.round(l.reduce((a, e) => a + (e.data?.length ?? 0), 0) / 1024)}
${Object.entries(NEEDS)
  .map(([k, v]) => `${k}: ${v.join(", ")}`)
  .join("\n")}
Section: devel
Priority: optional
Homepage: https://github.com/MuzzyBear54/baton
Description: watches, drives and coordinates AI coding agents
 One window for Claude Code, Codex and other agents: their sessions, what they
 ask, what is left of each subscription, and the machines they work on. It uses
 the agents that are installed and signed in, and keeps no login of theirs.
`,
    pack = (e: Entry[]) => Bun.zstdCompressSync(tar([{ name: "./", mode: 0o755 }, ...e]), { level: 15 }),
    text = (name: string, s: string): Entry => ({ name, mode: 0o644, data: Buffer.from(s) }),
    member = (name: string, data: Uint8Array) =>
      Buffer.concat([
        Buffer.from(
          name.padEnd(16) +
            String(Math.floor(built / 1000)).padEnd(12) +
            "0".padEnd(6) +
            "0".padEnd(6) +
            "100644".padEnd(8) +
            String(data.length).padEnd(10) +
            "`\n",
        ),
        data,
        Buffer.from(data.length % 2 ? "\n" : ""),
      ]);
  return Buffer.concat([
    Buffer.from("!<arch>\n"),
    member("debian-binary", Buffer.from("2.0\n")),
    member("control.tar.zst", pack([text("./control", control), text("./md5sums", md5.join(""))])),
    member("data.tar.zst", pack(l)),
  ]);
}

await $`scripts/build-ui.sh`.env({ ...process.env, OUT: join(out, "ui"), WORDS: "linux" }).quiet();
await Promise.all(
  (want as Arch[]).map(async (arch) => {
    const dir = join(out, "root", arch);
    rmSync(dir, { recursive: true, force: true });
    await lay(dir, arch);
    const f = join(out, `baton_${number}_${ARCH[arch][0]}.deb`);
    writeFileSync(f, deb(dir, arch));
    console.log(`Built ${f.slice(root.length + 1)}, ${(statSync(f).size / 1e6).toFixed(0)} MB`);
  }),
);
// The original has its owner's accounts, machines and folders in it. The public version lacks this file.
if (existsSync(join(root, "public/make.ts")))
  console.log("Only for the owner: their own setup is in it. For anybody else build from the public version (bun public/make.ts).");
