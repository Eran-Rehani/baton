// macOS or Linux: what differs without asking anybody. What needs a program of the system is in desktop.ts. The rest of the core is the same on
// both, so a change for one of them belongs here or there, and not where it is used.
import { dlopen } from "bun:ffi";
import { closeSync, existsSync, openSync, readFileSync, rmSync } from "node:fs";
import { homedir, release, userInfo } from "node:os";
import { isAbsolute, join } from "node:path";

export const LINUX = process.platform === "linux";

/** Where Baton keeps its own data, unless BATON_DATA says otherwise. The window (shell/linux/baton.py) and scripts/busy.ts look there too. */
export function dataFolder(home: string): string {
  if (!LINUX) return join(home, "Library/Application Support/Baton");
  const x = process.env.XDG_DATA_HOME;
  return join(x && isAbsolute(x) ? x : join(home, ".local/share"), "baton");
}

/** Can models for Apple's own chips run here (MLX)? That needs such a chip and macOS 15, which is Darwin 24. */
export const MLX = !LINUX && process.arch === "arm64" && Number(release().split(".")[0]) >= 24;

/** A name as the disk compares it. A Mac takes a.txt and A.txt, and "é" in two spellings, for one file; Linux keeps two. */
export const spelled = (name: string) => (LINUX ? name : name.normalize("NFC").toLowerCase());

/**
 * The door for phones, behind Tailscale. Linux gives the ports from 32768 on to outgoing connections, and nobody can listen on one that such a
 * connection has, or had a minute ago. A Mac begins at 49152, and does not mind.
 */
export const GATE = LINUX ? 27615 : 47615;

/** Where programs put what they need for a short time. On a Mac /tmp is a link, and paths are compared after links were followed. */
export const TMP = LINUX ? "/tmp" : "/private/tmp";

/** What the system itself is made of. A disk of the owner's is never mounted there. */
const SYSTEM = /^\/(boot|dev|efi|etc|proc|root|run\/(?!media\/)|snap|sys|usr|var)(\/|$)/;
/** Kinds of file systems that hold files of people, besides those that lie on a disk of this computer. */
const NETWORK = /^(nfs4?|cifs|smb3|fuse\.(sshfs|rclone|glusterfs)|ceph|lustre|beegfs|gpfs|afs|9p|virtiofs|zfs)$/;
/** Where other disks are. Linux has no one place for them: a workstation keeps its data under /data or /scratch as often as under /mnt. */
export function disks(mounts?: string, home = homedir()): string[] {
  if (!LINUX && mounts === undefined) return ["/Volumes"];
  let s = mounts;
  if (s === undefined)
    try {
      s = readFileSync("/proc/self/mounts", "utf8");
    } catch {
      s = "";
    }
  const at = s
    .split("\n")
    .map((l) => l.split(" "))
    .map(([from, to = "", kind = ""]) => ({ from, kind, to: to.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))) }))
    // A disk that holds all home folders, or everything, does not open what belongs to others.
    .filter(({ to }) => /^\/[^/]/.test(to) && !SYSTEM.test(to) && !(home + "/").startsWith(to.replace(/\/+$/, "") + "/") && to !== "/home")
    .filter(({ from, kind }) => (from.startsWith("/dev/") && kind !== "squashfs") || NETWORK.test(kind))
    .map(({ to }) => to);
  return [...new Set(["/media", "/run/media", "/mnt", ...at])];
}
/** Besides the home folder only what lies in these may be opened or shown. */
export const outside = (): string[] => [TMP, ...disks()];

/** The shell that the owner works with. */
export function shell(): string {
  if (!LINUX) return "/bin/zsh";
  let own = "";
  try {
    own = userInfo().shell || "";
  } catch {}
  return [process.env.SHELL, own, "/bin/bash"].find((s) => s && isAbsolute(s) && existsSync(s)) || "/bin/sh";
}
/** The same as a terminal starts it. */
export const loginShell = (): string[] => {
  const s = shell();
  return /\/(sh|dash)$/.test(s) ? [s, "-i"] : LINUX ? [s, "-i", "-l"] : [s, "-il"];
};
/** Folders with programs that are looked into also when the owner's shell does not name them. On Linux a program with a window has the PATH that
 * the system gives to everybody (/etc/environment), on a Mac hardly any. */
export const programs = (home: string): string[] =>
  LINUX
    ? [
        ...(process.env.PATH || "").split(":"),
        ...[".local/bin", "bin", ".bun/bin", ".opencode/bin", ".npm-global/bin", ".cargo/bin"].map((d) => join(home, d)),
        ...["/usr/local/bin", "/usr/bin", "/bin", "/usr/local/sbin", "/usr/sbin", "/sbin", "/snap/bin"],
      ]
    : ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", join(home, ".local/bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
/**
 * How the owner's shell is asked for its PATH. Ubuntu's .bashrc does nothing in a shell that is not interactive, and that is where nvm and
 * others add theirs. An interactive shell without a terminal of its own would take hold of the one Baton was started from, so it gets a session
 * of its own.
 */
export const askPath = (): string[] => askShell(LINUX ? `printf '__BATON__%s\\n' "$PATH"` : "print -r -- __BATON__$PATH");
/** The same shell with any other question. */
export function askShell(say: string): string[] {
  if (!LINUX) return ["/bin/zsh", "-ilc", say];
  const s = shell();
  return ["/usr/bin/setsid", "-w", s, /\/(sh|dash)$/.test(s) ? "-lc" : "-ilc", say];
}
/** Where the files of the interface lie next to the finished program, and where the skills lie that come with it. */
export const uiBeside = (program: string) => join(program, LINUX ? "../ui" : "../../Resources/ui"),
  skillsBeside = (program: string) => join(program, LINUX ? "../skills" : "../../Resources/skills");
/** Where people look for films. Without blanks in it, because LaTeX and many scripts still stumble over them. */
export const filmFolder = (home: string) => join(home, LINUX ? "Videos/Baton" : "Movies/Baton");

type Flock = (fd: number, how: number) => number;
/** `flock` of the C library. Where that has another name nobody is kept out. */
function flock(): Flock | null {
  try {
    return dlopen("libc.so.6", { flock: { args: ["i32", "i32"], returns: "i32" } }).symbols.flock;
  } catch {
    return null;
  }
}
/**
 * For Linux: takes a lock that belongs to one process at a time. The kernel takes it back when that process ends, however it ends. False: another one
 * has it.
 */
export function lock(file: string, call = flock()): boolean {
  if (!call) return true;
  const take = (f: string) => {
    const fd = openSync(f, "a", 0o600);
    if (!call(fd, 2 | 4)) return fd; // for this process alone, and without waiting
    closeSync(fd);
    return null;
  };
  if (take(file) !== null) return true; // it stays open for as long as this process lives
  // Has another one it, or does this drive know no locks, as some in a network do? Then a file that nobody else knows cannot be locked either.
  const own = `${file}.${process.pid}`,
    fd = take(own);
  if (fd !== null) closeSync(fd);
  rmSync(own, { force: true });
  return fd === null;
}
