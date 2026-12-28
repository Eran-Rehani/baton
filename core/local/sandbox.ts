// The fence around commands that a model runs without being asked about: macOS's own sandbox. Everything is closed unless it is listed
// here, because a program that may talk to the services of the system can have them do outside what it may not do inside (open an app, ask
// the keychain, start a job).
import { join } from "node:path";
import { DATA, HOME } from "../util.ts";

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
  ].map((p) => join(HOME, p)),
  DATA,
];
/** Every profile of Claude Code: ~/.claude, ~/.claude-secondary, ~/.claude.json … */
const PROFILES = join(HOME, ".claude");
/** A Mac takes many spellings for one file: ".SSH", and also ".ſsh" with the long s. */
const fold = (s: string) => s.normalize("NFKC").toLowerCase();
const under = (p: string, root: string) => p === root || p.startsWith(root + "/");
const SHUT = CLOSED.map(fold);
/** Is this a closed place? `open` are the folders inside such places that belong to the task. */
export const secret = (path: string, open: string[] = []) => {
  const p = fold(path);
  return (p.startsWith(fold(PROFILES)) || SHUT.some((s) => under(p, s))) && !open.some((o) => under(p, fold(o)));
};

/**
 * Other programs run what is written in these, without a fence, or keep in them what a mistake can be undone with. A change is always
 * asked about.
 */
const TRAPS =
  ".git .claude .codex .gemini .cursor .vscode .idea .husky .mcp.json .envrc .gitconfig .zshrc .zshenv .zprofile .zlogin .bashrc .bash_profile .profile LaunchAgents".split(
    " ",
  );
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
