// The fence around commands that a model runs without being asked about: macOS's own sandbox, or on Linux what the kernel offers (fence.py).
// Everything is closed unless it is listed here, because a program that may talk to the services of the system can have them do outside what it
// may not do inside (open an app, ask the keychain, start a job).
import { existsSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LINUX, TMP } from "../os.ts";
import { DATA, HOME, ensureDir } from "../util.ts";
import FENCE from "./fence.py" with { type: "text" };

/** What a command may do: read everything but the places of logins, write only here, and no network. All paths are real ones. */
export interface Box {
  write: string[];
  /** Folders of the task that lie in a closed place, for example the working copy of a session in Baton's own folder. */ open: string[];
}
/** Logins and private records of agents, of the system and of common tools. No file tool of a local agent opens them, and no command. */
export const CLOSED = [
  ...[
    ".ssh",
    ".codex",
    ".gemini",
    ".aws",
    ".azure",
    ".gnupg",
    ".kube",
    ".docker",
    ".netrc",
    ".npmrc",
    ".pypirc",
    ".git-credentials",
    ".config/gh",
    ".config/gcloud",
    ".config/git/credentials",
    ".config/opencode",
    ".config/rclone",
    ".rclone.conf",
    ".local/share/opencode",
    ".huggingface/token",
    ".cache/huggingface/token",
    ".cache/huggingface/stored_tokens",
    "Library/Keychains",
    "Library/Cookies",
    "Library/Safari",
    "Library/Containers/com.apple.Safari",
    "Library/Application Support/Google/Chrome",
    "Library/Application Support/Chromium",
    "Library/Application Support/Firefox",
    "Library/Application Support/Microsoft Edge",
    "Library/Application Support/BraveSoftware",
    "Library/Application Support/Vivaldi",
    "Library/Application Support/Arc",
    "Library/Application Support/com.operasoftware.Opera",
    "Library/Application Support/Claude",
    "Library/Application Support/Baton",
    "Library/Application Support/com.apple.TCC",
    ...(LINUX
      ? [
          ...[".local/share/keyrings", ".local/share/kwalletd", ".pki", ".password-store", ".local/share/baton", ".config/Claude"],
          ...[".mozilla", ".thunderbird", ".config/google-chrome", ".config/chromium", ".config/microsoft-edge", ".config/BraveSoftware"],
          ...[".config/vivaldi", ".config/opera", ".var/app", "snap", ".cache/mozilla", ".cache/google-chrome", ".cache/chromium"],
        ]
      : []),
  ].map((p) => join(HOME, p)),
  DATA,
];
/** Every profile of Claude Code: ~/.claude, ~/.claude-secondary, ~/.claude.json … */
const PROFILES = join(HOME, ".claude");
/** The home folder may itself be a link, for example to another disk. On Linux its closed places are then closed under both names. */
const HOMES = LINUX ? [...new Set([HOME, ((h) => (existsSync(h) ? realpathSync(h) : h))(HOME)])] : [HOME];
/** A Mac takes many spellings for one file: ".SSH", and also ".ſsh" with the long s. */
const fold = (s: string) => s.normalize("NFKC").toLowerCase();
const under = (p: string, root: string) => p === root || p.startsWith(root + "/");
const SHUT = [...new Set(HOMES.flatMap((h) => CLOSED.map((c) => (under(c, HOME) ? h + c.slice(HOME.length) : c))))].map(fold);
/** Is this a closed place? `open` are the folders inside such places that belong to the task. */
export const secret = (path: string, open: string[] = []) => {
  const p = fold(path);
  return (
    (HOMES.some((h) => p.startsWith(fold(join(h, ".claude")))) || SHUT.some((s) => under(p, s))) && !open.some((o) => under(p, fold(o)))
  );
};

/**
 * Other programs run what is written in these, without a fence, or keep in them what a mistake can be undone with. A change is always
 * asked about.
 */
const TRAPS =
  ".git .claude .codex .gemini .cursor .vscode .idea .husky .mcp.json .envrc .gitconfig .zshrc .zshenv .zprofile .zlogin .bashrc .bash_profile .profile LaunchAgents"
    .split(" ")
    .concat(LINUX ? [".config", ".bash_login", ".bash_aliases", ".xprofile", ".xsessionrc", ".pam_environment", "autostart"] : []);
/** Git takes every folder with a file of this name, and two folders beside it, for a repository, and runs what is set there. */
const HEAD = "HEAD";
export const trap = (path: string) => {
  const l = path.split("/").map(fold);
  return l.at(-1) === fold(HEAD) || l.some((x) => TRAPS.some((t) => fold(t) === x));
};

const q = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;
/** For #"…", which knows no way to write a quotation mark: any character may stand in its place. It is only used to forbid. */
const literal = (s: string) => s.replace(/[.\\[\]{}()*+?^$|]/g, "\\$&").replace(/"/g, ".");
/** The sandbox knows no "ignore case", and none of the letters that the file system takes for others. */
const MORE: Record<string, string> = { s: "|ſ", k: "|K", fi: "|ﬁ" };
const anyCase = (s: string) =>
  literal(s).replace(/fi|[a-z]/gi, (c) => {
    const l = c.toLowerCase();
    return `(${[...l].map((x) => `[${x}${x.toUpperCase()}]`).join("")}${MORE[l] || ""})`;
  });
const folders = (l: string[]) => l.map((p) => `(subpath ${q(p)})`).join(" ");

/**
 * `tmp`: a folder that nobody else looks into; there everything may be tried. Of the terminals a command gets only those that it has opened
 * itself: in the others the owner works.
 */
export function profile(b: Box, tmp: string): string {
  const closed = `(regex #"^${literal(PROFILES)}") ${folders(CLOSED)}`,
    own = b.write.filter((w) => b.open.includes(w)),
    // Only below the folder: its own path may well lead through a ".claude/worktrees".
    traps = b.write.flatMap((w) => [
      `(regex #"^${literal(w)}(/.*)?/(${TRAPS.map(anyCase).join("|")})(/|$)")`,
      `(require-all (regex #"^${literal(w)}(/.*)?/${anyCase(HEAD)}$") (require-not (vnode-type DIRECTORY)))`,
    ]);
  return `(version 1)
(deny default)
(allow process-exec process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow user-preference-read)
(allow sysctl-read)
(allow iokit-open (iokit-registry-entry-class "RootDomainUserClient"))
(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.bsd.dirhelper")
  (global-name "com.apple.logd")
  (global-name "com.apple.system.notification_center")
  (global-name "com.apple.PowerManagement.control"))
(allow ipc-posix-sem)
(allow ipc-posix-shm-read* (ipc-posix-name "apple.shm.notification_center") (ipc-posix-name-prefix "apple.cfprefs."))
(allow pseudo-tty)
(allow file-write-data file-ioctl
  (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (literal "/dev/tty")
  (regex #"^/dev/(fd/[0-9]+|stdout|stderr)$"))
(allow file-read*)
(deny file-read* file-write* file-ioctl (regex #"^/dev/(tty|cu).+$"))
(allow file-read* file-write* file-ioctl (literal "/dev/ptmx")
  (require-all (regex #"^/dev/ttys[0-9]+$") (extension "com.apple.sandbox.pty")))
(deny file-read-data file-read-xattr ${closed})
${b.open.length ? `(allow file-read-data file-read-xattr ${folders(b.open)})` : ""}
(allow file-write* ${folders([...b.write, tmp])})
(deny file-write* ${closed})
${own.length ? `(allow file-write* ${folders(own)})` : ""}
${traps.length ? `(deny file-write* ${traps.join(" ")})` : ""}
`;
}

// ---------------------------------------------------------------- Linux
/**
 * What may be read there. The kernel can only be told what is allowed, not what is excepted from it. So a folder that has a closed place in it is
 * not named itself, and everything else in it is. Its own list of names cannot be read then: `ls ~` is refused, a file in it is not.
 */
export function readable(open: string[]): string[] {
  const real = (p: string) => {
      try {
        return realpathSync(p);
      } catch {
        return p;
      }
    },
    shut = [...new Set([...CLOSED, "/dev", `/run/user/${process.getuid!()}`].flatMap((p) => [p, real(p)]))],
    closed = (p: string) => secret(p) || shut.some((s) => under(p, s)),
    /** Is something closed below it? The profiles of Claude Code lie in the home folder itself, under any name that begins with ".claude". */
    holds = (p: string) => [...shut, ...HOMES].some((s) => under(s, p === "/" ? "" : p)),
    // What belongs to the task is open also where it lies in a closed place. But a task in the home folder does not open what is closed in there:
    // that folder is taken apart like the others.
    out = new Set(open.map(real).filter((p) => !holds(p)));
  const walk = (d: string) => {
    let l;
    try {
      l = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of l) {
      const p = join(d, e.name);
      if (closed(p)) continue;
      // A link would open the place that it leads to.
      const to = e.isSymbolicLink() ? real(p) : p;
      if (closed(to)) continue;
      if (!holds(to)) out.add(to);
      else if (e.isDirectory()) walk(p);
    }
  };
  walk("/");
  return [...out];
}
/** Which version of the kernel's fence there is; 0: none that holds. Asked once. */
let version: number | undefined;
export const landlock = (): number =>
  (version ??= (() => {
    try {
      const n = +Bun.spawnSync(["/usr/bin/python3", "-I", "-S", "-c", FENCE, "probe"]).stdout.toString();
      return n >= 3 ? n : 0;
    } catch {
      return 0;
    }
  })());
/** Before version 6 the kernel cannot keep a command from ending other programs of the owner. */
export const holdsSignals = () => !LINUX || landlock() >= 6;
/** What a command needs of the devices. The terminals are not among it: the owner works in them. */
const DEVICES = ["null", "zero", "full", "random", "urandom"].map((d) => `/dev/${d}`);
/** A file for the list of what is allowed. It can be longer than a program may get as an argument (128 kB): a home folder with thousands of entries. It
 * lies in Baton's own folder, which no command in the fence can write to, and whoever asks for it takes it away again. */
export const fenceFile = () => join(ensureDir(join(DATA, "run")), `fence-${crypto.randomUUID()}.json`);
/** What a Baton that was ended from outside has left. Called at the start, when nothing runs in a fence. */
export function sweepFences() {
  const d = join(DATA, "run");
  if (existsSync(d)) for (const f of readdirSync(d)) if (/^(fence|reader)-/.test(f)) rmSync(join(d, f), { force: true });
}
/**
 * What has to stand before a program so that it runs in the fence. Null: this Linux has none, and then nothing may run without a question.
 * Unlike on a Mac a command in it writes only into `write`, and that is never the folder of the task: the kernel cannot be told to keep a `.git`
 * or an `.envrc` out of a folder that is open, not to speak of one that does not exist yet. So a command that writes there asks.
 */
export function behindFence(file: string, o: { open: string[]; write: string[]; net?: boolean }): string[] | null {
  if (!landlock()) return null;
  // In one step: a command that begins at the same moment reads the old list or the new one, and never half of it.
  writeFileSync(`${file}.new`, JSON.stringify({ read: readable(o.open), write: [...o.write, ...DEVICES], net: !!o.net }), { mode: 0o600 });
  renameSync(`${file}.new`, file);
  return ["/usr/bin/python3", "-I", "-S", "-c", FENCE, file];
}

export interface Reader {
  /** What has to stand before Claude Code. */ around: string[];
  env: Record<string, string>;
  /** Has a command gone through the fence? Asked after the first one that has done something. */ kept(): boolean;
  end(): void;
}
/** Does Baton hold a Claude that only reads by itself? On Linux, because Claude Code's own sandbox needs bubblewrap, and since 23.10 Ubuntu keeps
 * that from what it needs. BATON_CLAUDE_SANDBOX is for tests, which look at both ways. */
export const holdsReaders = (): boolean => LINUX && process.env.BATON_CLAUDE_SANDBOX !== "1" && landlock() > 0;
/**
 * Two walls for it. Each command runs in the strict fence, changes nothing and has no network, as in Claude Code's own sandbox on a Mac; Claude Code hands all
 * of them to the program in CLAUDE_CODE_SHELL_PREFIX. Around Claude Code itself stands a wider one, for the day on which a version forgets that. It has to
 * let it write into its profile, where its login is renewed and its conversation stands. That alone would not do: a command could leave a hook there
 * that another session runs.
 */
export function reader(o: { profile: string; account: string; cwd: string; dirs: string[]; files: string[] }): Reader {
  const tmp = mkdtempSync(join(TMP, "baton-reader-")),
    ran = join(tmp, ".ran"),
    sh = join(ensureDir(join(DATA, "run")), `reader-${crypto.randomUUID()}.sh`),
    [near, far] = [fenceFile(), fenceFile()],
    q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`,
    // Its commands begin with a file that holds the owner's shell as it was at the start. Nothing else of the profile is open to them.
    inner = behindFence(near, { open: [o.cwd, ...o.dirs, join(o.profile, "shell-snapshots")], write: [tmp] })!,
    // The inner fence reads its list when the outer one has closed already.
    outer = { open: [o.profile, o.account, o.cwd, ...o.dirs, ...o.files, sh, near], write: [o.profile, o.account, tmp], net: true };
  writeFileSync(sh, `#!/bin/sh\n: >> ${q(ran)}\nexec ${inner.map(q).join(" ")} /bin/bash -c "$1"\n`, { mode: 0o700 });
  return {
    around: behindFence(far, outer)!,
    env: { CLAUDE_CODE_SHELL_PREFIX: sh, SHELL: "/bin/bash", TMPDIR: tmp, DISABLE_AUTOUPDATER: "1" },
    kept: () => existsSync(ran),
    end: () => {
      for (const f of [sh, near, far]) rmSync(f, { force: true });
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}
