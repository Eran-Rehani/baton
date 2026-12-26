// The end of a separate copy, the Git worktree that Baton made for a session: what it has changed, bringing that into the project, throwing it
// away. Whatever could go wrong is looked for first, in a way that leaves no trace. Only Git itself merges and removes, with the owner's
// name, settings and hooks. Nothing is pushed.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { account } from "./config.ts";
import { COPIES, gone, hold, keep, nameOf, noteOf, type Note } from "./copy-notes.ts";
import { changes, type Changes } from "./git.ts";
import * as hub from "./hub.ts";
import type { Session } from "./types.ts";
import { WARY, agentEnv, clip, clock, now, oneLine, run, tilde, within } from "./util.ts";

export interface Commit {
  id: string;
  text: string;
}
export interface Sized {
  path: string;
  /** Null when it could not be measured in time. */ bytes: number | null;
}
/** Why a copy cannot be brought in now. */
export interface Hurdle {
  why: "same" | "in" | "busy" | "project" | "copy" | "conflict" | "way" | "nested" | "module" | "name";
  text: string;
  files?: string[];
  /** The agent of the copy can settle it. */ ask?: boolean;
}
export interface Look {
  name: string;
  /** The project's folder and its branch now. */ project: string;
  onto: string | null;
  branch: string | null;
  title: string;
  /** The session that goes with it. */ uid?: string;
  /** What would come in: commits, files that are not committed yet, and what that changes in the project. */ commits: Commit[];
  dirty: string[];
  files: number;
  add: number;
  del: number;
  /** The branch that the project was on when the copy was made, if it is on another one now. */ from?: string;
  /** Commits that would come with it, because the copy started from them and the project's branch does not have them. */ along?: number;
  /** An agent that works in the project's own folder right now. */ near?: string;
  /** Large files that would be committed. A history never gets rid of them again. */ large: Sized[];
  no?: Hurdle;
  /** Changed, but Git would not bring it in: files that it was told not to look at, and work inside a submodule. */ behind: string[];
  /** What exists nowhere else: gone for good when the copy is removed. "more": commits beyond those that are named. */ lost: {
    commits: Commit[];
    files: string[];
    more?: number;
  };
  /** What Git ignores stays in the copy, and goes with it: the largest, and the names of the others, single files first. */ ignored: {
    n: number;
    bytes: number | null;
    some: Sized[];
    rest: string[];
  };
  /** A branch that the agent has made itself. It is not touched. */ stays?: string;
  /** Why the copy cannot be removed now. */ keep?: string;
  /** Fingerprint of everything above. A yes holds only for what was shown. */ state: string;
}
export interface Row {
  name: string;
  path: string;
  at: number;
  bytes: number | null;
  project: string | null;
  onto?: string | null;
  title: string;
  uid?: string;
  /** Commits that the project's branch does not have, and files that are not committed. */ commits: number;
  dirty: number;
  /** Everything it has changed is in the project. */ in?: boolean;
  /** Git no longer knows this folder. */ lost?: string;
}

/** A refusal that is part of normal use: shown, not logged as a fault. */
const no = (text: string): never => {
  throw Object.assign(new Error(text), { expected: true });
};
const MIN = 60_000,
  /** Hooks of a project may run its tests. */ HOOKS = +(process.env.BATON_HOOK_TIME || 0) || 10 * MIN;
type Out = Awaited<ReturnType<typeof run>>;
interface Opt {
  timeout?: number;
  env?: Record<string, string>;
  stdin?: string;
  max?: number;
  /** Only what the owner has asked for runs their hooks. Looking runs none: some would even come from the copy itself. */ hooks?: boolean;
}
const git = (dir: string, a: string[], o: Opt = {}) =>
  run(["git", ...WARY, "-C", dir, ...(o.hooks ? [] : ["-c", "core.hooksPath=/dev/null"]), ...a], {
    timeout: o.timeout ?? MIN,
    max: o.max ?? 20_000_000,
    stdin: o.stdin,
    env: agentEnv({ GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_TERMINAL_PROMPT: "0", ...o.env }),
  });
/** Git's answer, or nothing if it refuses. For looking: it takes no lock that an agent could meet. */
const ask = async (dir: string, ...a: string[]) => {
  const r = await git(dir, ["--no-optional-locks", ...a]);
  return r.code ? "" : r.out.trim();
};
const yes = async (dir: string, ...a: string[]) => !(await git(dir, a)).code;
const words = (r: Out) =>
  r.timedOut ? "It took too long." : clip(`${r.err.trim()}\n${r.out.trim()}`.trim(), 1500) || `Git ended with ${r.code}.`;
const must = (r: Out) => (r.code || r.cut ? no(r.cut ? "There is too much to look at" : words(r)) : r.out);

// ---------------------------------------------------------------- which copy
interface Place {
  name: string;
  path: string;
  /** Git's own folder for this copy, and the one that all copies of the project share. */ admin: string;
  common: string;
  repo: string;
  note: Note;
}
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return "";
  }
};
const read = (p: string) => {
  try {
    return readFileSync(p, "utf8").trim();
  } catch {
    return "";
  }
};
/** Finds a copy that Baton made: a folder where Baton makes them, known to the Git of its project. Everything else is left alone. */
async function place(name: string): Promise<Place> {
  const at = join(COPIES, typeof name === "string" ? name : ""),
    path = name && nameOf(at) === name ? real(at) : "";
  if (!path || path !== join(real(COPIES), name) || !lstatSync(path).isDirectory()) return no(gone(at) || "There is no such copy");
  // Both have to name each other. A file in the copy alone could lead Git anywhere, with settings that run something.
  const admin = resolve(path, read(join(path, ".git")).replace(/^gitdir: /, "")),
    common = dirname(dirname(admin));
  if (
    basename(dirname(admin)) !== "worktrees" ||
    within(real(admin), real(COPIES)) ||
    real(resolve(admin, read(join(admin, "gitdir")))) !== join(path, ".git")
  ) {
    const n = noteOf(name),
      l = n && existsSync(n.repo) ? await ask(n.repo, "worktree", "list", "--porcelain") : "";
    // The project is where it was, but its Git has no record of the copy. Nothing can join them again.
    if (n && l && !l.split("\n").some((x) => x.startsWith("worktree ") && real(x.slice(9)) === path)) {
      const b = n.branch && (await ask(n.repo, "rev-parse", "-q", "--verify", `refs/heads/${n.branch}`)) ? n.branch : "";
      return no(
        `Git no longer knows this copy, for example because removing it stopped halfway. Still there: the folder ${tilde(path)} with what is left in it${b ? `, and in ${tilde(n.repo)} the branch ${b} with what was committed on it` : ""}. Baton does not touch ${b ? "them" : "it"} any more. Take out what you need, then delete the folder yourself${b ? `, and the branch with: git branch -D ${b}` : ""}.`,
      );
    }
    return no(
      `Git no longer knows this copy. Its project${noteOf(name) ? ` ${tilde(noteOf(name)!.repo)}` : ""} was moved or deleted. If it was moved, this joins them again, in its new folder: git worktree repair "${path}"`,
    );
  }
  const shares = async (d: string) => real(await ask(d, "rev-parse", "--path-format=absolute", "--git-common-dir")) === real(common),
    has = (d: string, id: string) => yes(d, "cat-file", "-e", `${id}^{commit}`);
  let note = noteOf(name),
    repo = note?.repo || "";
  if (note && existsSync(repo)) {
    if (!(await shares(repo))) return no(`This copy does not belong to ${tilde(repo)} any more. Baton leaves it alone.`);
  } else {
    // Made before Baton took notes; or the project has moved, or was itself such a copy. Then it is the first folder of the same repository.
    repo = (await ask(path, "worktree", "list", "--porcelain")).split("\n\n")[0].match(/^worktree (.+)(?![\s\S]*\nbare)/)?.[1] || "";
    if (!repo || !(await shares(repo)) || (note?.base && !((await has(repo, note.base)) && (await has(repo, note.branch)))))
      return no("The project of this copy has no folder to bring it into");
    const own =
      note?.branch ||
      (await ask(repo, "for-each-ref", "--format=%(refname:short)", "refs/heads/baton/"))
        .split("\n")
        .filter((b) => name.endsWith("-" + b.slice(6)))
        .sort((a, b) => b.length - a.length)[0] ||
      "";
    note = { at: Math.round(statSync(path).birthtimeMs), ...note, repo, branch: own };
    if (own) keep(name, note);
  }
  return { name, path, admin, common, repo, note };
}
const inside = (name: string) => hub.sessionsIn((cwd) => nameOf(cwd) === name).sort((a, b) => b.updated - a.updated);
/** The session whose work this is: the one that is asked for, otherwise the latest that may write. */
const whose = (l: Session[], uid?: string) => l.find((s) => s.uid === uid && !s.readOnly) || l.find((s) => !s.readOnly) || l[0];
function busy(l: Session[]) {
  // Not counted: a message that waits because something is being done to the copy.
  const on = new Set(
      hub
        .working()
        .filter((x) => x.bg > 0 || x.starting || x.ensuring)
        .map((x) => x.uid),
    ),
    s = l.find((x) => on.has(x.uid) || ["working", "waiting", "starting"].includes(x.status)),
    c = l.find((x) => x.shells);
  return s ? `${account(s.account)?.label} is working in this copy.` : c ? "A command still runs in this copy." : null;
}

// ---------------------------------------------------------------- looking
interface Entry {
  xy: string;
  path: string;
  from?: string;
  /** A submodule in which something is not committed, while it stands at the commit that is noted for it. */ within?: boolean;
}
/** What is not committed in a folder, with "?" for new files and "!" for ignored ones. */
async function status(dir: string, ...more: string[]): Promise<Entry[]> {
  const l = must(await git(dir, ["--no-optional-locks", "status", "--porcelain=v2", "-z", ...more])).split("\0"),
    out: Entry[] = [];
  for (let i = 0; i < l.length; i++) {
    const f = l[i].split(" ");
    if (f[0] === "?" || f[0] === "!") out.push({ xy: f[0], path: l[i].slice(2) });
    else if (f[0] === "1") out.push({ xy: f[1], path: f.slice(8).join(" "), within: f[1] === ".M" && f[2].startsWith("S.") });
    else if (f[0] === "2") out.push({ xy: f[1], path: f.slice(9).join(" "), from: l[++i] });
    else if (f[0] === "u") out.push({ xy: "UU", path: f.slice(10).join(" ") });
  }
  return out;
}
async function heads(c: Place) {
  const [mine, branch, theirs, onto, own] = await Promise.all([
    ask(c.path, "rev-parse", "-q", "--verify", "HEAD"),
    ask(c.path, "symbolic-ref", "-q", "--short", "HEAD"),
    ask(c.repo, "rev-parse", "-q", "--verify", "HEAD"),
    ask(c.repo, "symbolic-ref", "-q", "--short", "HEAD"),
    c.note.branch.startsWith("baton/") ? ask(c.repo, "rev-parse", "-q", "--verify", `refs/heads/${c.note.branch}`) : "",
  ]);
  return { mine, branch: branch || null, theirs, onto: onto || null, own };
}
type Heads = Awaited<ReturnType<typeof heads>>;
/** Where a copy started: noted by Baton, otherwise the first line in the log of its branch. */
async function origin(c: Place) {
  if (c.note.base && (await yes(c.repo, "cat-file", "-e", `${c.note.base}^{commit}`))) return c.note.base;
  const l = c.note.branch ? (await ask(c.repo, "reflog", "show", "--format=%H %gs", c.note.branch)).split("\n").at(-1)! : "";
  return /^\w+ branch: Created from/.test(l) ? l.split(" ")[0] : "";
}
/** What the copy is compared with: where it started, or where it last met the project's branch, so that nothing of the project itself is
 * shown as the agent's work. */
async function base(c: Place, h: Heads) {
  const [from, met] = await Promise.all([origin(c), h.theirs ? ask(c.repo, "merge-base", h.theirs, h.mine) : ""]);
  if (!from || !met || from === met) return { from, base: from || met || h.mine };
  const [later, kept] = await Promise.all([
    yes(c.repo, "merge-base", "--is-ancestor", from, met),
    yes(c.repo, "merge-base", "--is-ancestor", from, h.mine),
  ]);
  return { from, base: later || !kept ? met : from };
}
/** Both fail when Git fails. "Nothing" must mean nothing, because it is what a yes to throwing away rests on. */
const count = async (dir: string, ...range: string[]) => +must(await git(dir, ["rev-list", "--count", ...range]));
const NAMED = 300;
async function log(dir: string, range: string[], flags: string[] = []): Promise<{ commits: Commit[]; more: number }> {
  const commits = must(await git(dir, [...flags, "log", "--no-show-signature", "--format=%h %s", "-n", `${NAMED}`, ...range, "--"]))
    .split("\n")
    .filter(Boolean)
    .map((l) => ({ id: l.split(" ")[0], text: l.split(" ").slice(1).join(" ") }));
  return {
    commits,
    more: commits.length < NAMED ? 0 : +must(await git(dir, [...flags, "rev-list", "--count", ...range, "--"])) - commits.length,
  };
}
/** Something that Git has begun in a folder and not finished. */
const begun = (gitDir: string) =>
  [
    ["MERGE_HEAD", "merge"],
    ["rebase-merge", "rebase"],
    ["rebase-apply", "rebase"],
    ["CHERRY_PICK_HEAD", "cherry-pick"],
    ["REVERT_HEAD", "revert"],
  ].find(([f]) => existsSync(join(gitDir, f)))?.[1];

interface Touch {
  path: string;
  /** Kind of the file before and after, and its new content. */ before: string;
  after: string;
  id: string;
}
/** Reads what Git writes with --raw -z. */
function touches(raw: string) {
  const f = raw.split("\0"),
    out: Touch[] = [];
  for (let i = 0; i + 1 < f.length; i += 2)
    out.push({ before: f[i].slice(1, 7), after: f[i].slice(8, 14), id: f[i].split(" ")[3], path: f[i + 1] });
  return out;
}
/** An index of its own for a question, so that the one of the copy stays as it is. */
async function apart<T>(c: Place, f: (dir: string, index: string) => Promise<T>) {
  const q = mkdtempSync(join(tmpdir(), "baton-copy-")),
    index = join(q, "index");
  try {
    if (existsSync(join(c.admin, "index"))) copyFileSync(join(c.admin, "index"), index);
    return await f(q, index);
  } finally {
    rmSync(q, { recursive: true, force: true });
  }
}
const NONE = "000000",
  MODULE = "160000";
/** Tries the merge without touching the copy or the project: what Git writes on the way goes to a folder that is deleted afterwards. */
const trial = (c: Place, h: Heads, dirty: boolean) =>
  apart(c, async (q, own) => {
    const have = join(c.common, "objects"),
      env: Record<string, string> = {
        GIT_OBJECT_DIRECTORY: join(q, "objects"),
        GIT_ALTERNATE_OBJECT_DIRECTORIES: /^"|:/.test(have) ? JSON.stringify(have) : have,
      };
    mkdirSync(env.GIT_OBJECT_DIRECTORY);
    let tip = h.mine;
    if (dirty) {
      const index = { ...env, GIT_INDEX_FILE: own },
        who = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((x) => [`GIT_${x}_NAME`, `GIT_${x}_EMAIL`].map((k) => [k, "trial"])));
      must(await git(c.path, ["-c", "core.looseCompression=0", "add", "-A"], { env: index, timeout: 3 * MIN }));
      const tree = must(await git(c.path, ["write-tree"], { env: index })).trim();
      tip = must(await git(c.path, ["commit-tree", "-m", "trial", "-p", h.mine, tree], { env: { ...env, ...who } })).trim();
    }
    const merge = (...set: string[]) =>
        git(c.repo, [...set, "merge-tree", "--write-tree", "--no-messages", "--name-only", "-z", h.theirs, tip], { env }),
      m = await merge(),
      [tree, ...both] = m.out.split("\0").filter(Boolean);
    // Git answers with 1 for a conflict and for a mistake; only a conflict comes with a result.
    if (/^usage:/m.test(m.err)) return no("Bringing in needs Git 2.38 or newer");
    if (m.cut || m.timedOut || !/^[0-9a-f]{40,64}$/.test(tree || "")) return no(words(m));
    const [raw, sum] = await Promise.all([
        git(c.repo, ["diff-tree", "-r", "-z", "--raw", "--no-renames", h.theirs, tree], { env }),
        git(c.repo, ["diff", "--shortstat", "--no-ext-diff", h.theirs, tree], { env }),
      ]),
      touched = touches(must(raw)),
      n = (w: string) => +(sum.out.match(new RegExp(`(\\d+) ${w}`))?.[1] || 0);
    // Nothing would change. Either the project has it all, or a merge driver of the project keeps its version whatever comes. Without
    // those drivers the difference shows.
    let refused: string[] = [];
    const drivers = m.code || touched.length ? "" : await ask(c.repo, "config", "--name-only", "--get-regexp", "^merge\\..*\\.driver$");
    if (drivers) {
      const plain = (await merge(...drivers.split("\n").flatMap((d) => ["-c", `${d}=git merge-file %A %O %B`]))).out.split("\0")[0];
      if (plain !== tree)
        refused = must(await git(c.repo, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", h.theirs, plain], { env }))
          .split("\0")
          .filter(Boolean);
    }
    return { conflicts: m.code ? [...new Set(both)] : [], touched, refused, files: n("file"), add: n("insertion"), del: n("deletion") };
  });
/** The owner's files that stand in the way of a merge: changed and not committed, or lying where a new file has to go. Ignored files count as
 * well, because Git overwrites those without a word. */
async function inTheWay(repo: string, touched: Touch[], forward: boolean) {
  const st = await status(repo, "--untracked-files=no"),
    changed = new Set(st.flatMap((e) => (e.from ? [e.path, e.from] : [e.path]))),
    fold = (p: string) => p.normalize("NFC").toLowerCase(), // for a Mac, a.txt and A.txt are one file
    goes = new Set(touched.filter((t) => t.after === NONE && !changed.has(t.path)).map((t) => fold(t.path))),
    // A real merge starts from an index without anything prepared for the next commit.
    out = new Set(forward ? [] : st.filter((e) => e.xy[0] !== ".").map((e) => e.path));
  for (const t of touched) {
    if (changed.has(t.path)) out.add(t.path);
    if (t.before !== NONE) continue;
    const way = t.path.split("/");
    for (let i = 1; i <= way.length; i++) {
      const p = way.slice(0, i).join("/");
      let s;
      try {
        s = lstatSync(join(repo, p));
      } catch {
        break; // nothing there, so nothing below it
      }
      if (i < way.length && s.isDirectory()) continue;
      if (s.isDirectory()) {
        // A file has to go where a folder is. What Git knows in there is safe in its history; what it does not know would be deleted.
        const l = must(await git(repo, ["--no-optional-locks", "ls-files", "--others", "-z", "--", `:(literal)${p}/`]));
        for (const f of l.split("\0")) if (f) out.add(f);
      } else if (!goes.has(fold(p))) out.add(p);
      break;
    }
  }
  return [...out].sort();
}
async function sizes(dir: string, paths: string[]): Promise<Sized[]> {
  if (!paths.length) return [];
  const r = await run(["/usr/bin/du", "-sk", ...paths.slice(0, 400).map((p) => `./${p}`)], { cwd: dir, timeout: 6000, max: 1_000_000 });
  const m = new Map(
    r.out
      .split("\n")
      .map((l) => l.match(/^(\d+)\t\.\/(.+)$/))
      .filter((x) => !!x)
      .map((x) => [x[2].replace(/\/+$/, ""), +x[1] * 1024]),
  );
  return paths.map((path) => ({ path, bytes: m.get(path.replace(/\/+$/, "")) ?? null })).sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0));
}
/** Files that Git was told not to look at (assume-unchanged, skip-worktree) and that are changed all the same. */
async function veiled(c: Place, marked: string[]) {
  const there = marked.filter((p) => exists(join(c.path, p)));
  if (!there.length) return [];
  return apart(c, async (_, index) => {
    const env = { GIT_INDEX_FILE: index },
      stdin = there.map((p) => p + "\0").join("");
    for (const x of ["--no-assume-unchanged", "--no-skip-worktree"])
      must(await git(c.path, ["update-index", "-z", x, "--stdin"], { env, stdin }));
    const now = new Set(must(await git(c.path, ["diff", "--no-ext-diff", "--name-only", "-z"], { env })).split("\0"));
    return there.filter((p) => now.has(p));
  });
}
/** Where Git keeps the submodules of a copy. A name can have several parts, and a submodule its own submodules. */
function modules(dir: string, name = ""): { dir: string; name: string }[] {
  let l: string[] = [];
  try {
    l = readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {}
  return l.flatMap((d) => {
    const p = join(dir, d),
      n = name + d;
    return existsSync(join(p, "HEAD")) && existsSync(join(p, "objects"))
      ? [{ dir: p, name: n }, ...modules(join(p, "modules"), n + "/")]
      : modules(p, n + "/");
  });
}
/** What lies in other repositories inside the copy and goes with it: commits that were pushed nowhere, and files that are not committed.
 * Submodules, repositories that the agent has put there, and copies that it has made of its own copy. */
async function inner(c: Place, h: Heads, links: string[], ignored: string[]) {
  const out = { commits: [] as Commit[], files: [] as string[], more: 0 },
    own = ["--git-dir=.", "--work-tree=."],
    of = (p: string) => existsSync(join(c.path, p, ".git")) && lstatSync(join(c.path, p, ".git")).isDirectory(),
    add = (name: string, l: { commits: Commit[]; more: number }) => {
      out.commits.push(...l.commits.map((x) => ({ id: x.id, text: `${name}: ${x.text}` })));
      out.more += l.more;
    },
    /** A repository that Git cannot read is named as a whole. */
    each = async (name: string, f: () => Promise<void>) => f().catch(() => void out.files.push(name.replace(/\/*$/, "/"))),
    open = async (p: string) => (await status(join(c.path, p), "--untracked-files=all")).map((e) => join(p, e.path)),
    pushed = async (name: string, dir: string, known: string[] = []) => {
      const head = (await git(dir, [...own, "rev-parse", "-q", "--verify", "HEAD"])).code ? [] : ["HEAD"];
      add(name, await log(dir, ["--ignore-missing", ...head, "--branches", "--not", "--remotes", ...known], own));
    };
  for (const m of modules(join(c.admin, "modules")))
    await each(m.name, async () => {
      // What the project's own clone of the submodule has is safe, too.
      const twin = join(c.common, relative(c.admin, m.dir)),
        known = existsSync(twin) ? await ask(twin, ...own, "for-each-ref", "--format=%(objectname)") : "",
        head = known && (await ask(twin, ...own, "rev-parse", "-q", "--verify", "HEAD"));
      await pushed(m.name, m.dir, [...known.split("\n").slice(0, 5000), head].filter(Boolean));
    });
  for (const p of links.filter(of)) await each(p, () => pushed(p, join(c.path, p, ".git")));
  for (const p of ignored.filter((x) => x.endsWith("/") && of(x)))
    await each(p, async () => {
      out.files.push(...(await open(p)));
      await pushed(p.slice(0, -1), join(c.path, p, ".git"));
    });
  for (const b of must(await git(c.repo, ["worktree", "list", "--porcelain"])).split("\n\n")) {
    const path = real(b.match(/^worktree (.+)$/m)?.[1] || ""),
      head = b.match(/^HEAD (\w+)$/m)?.[1];
    if (!path.startsWith(c.path + "/")) continue;
    const p = relative(c.path, path);
    await each(p, async () => {
      out.files.push(...(await open(p)));
      if (head && /^detached$/m.test(b)) add(p, await log(c.repo, [head, "--not", ...stays(c, h)]));
    });
  }
  return out;
}
/** What keeps a commit alive when the copy and its branch are gone: another branch, a tag, something that was pushed. */
const stays = (c: Place, h: Heads) => [h.theirs, `--exclude=${c.note.branch}`, "--branches", "--remotes", "--tags"];
/** The last commit of what is lost with the copy; two when its branch and what is checked out in it have parted. */
async function tips(c: Place, h: Heads) {
  const l = [...new Set([h.mine, h.own])].filter(Boolean),
    apart = l.length < 2 ? l : (await ask(c.repo, "merge-base", "--independent", ...l)).split("\n").filter(Boolean),
    n = await Promise.all(apart.map((x) => count(c.repo, x, "--not", ...stays(c, h))));
  return apart.filter((_, i) => n[i]);
}
/** What to say about a copy that stands where it started: work that was done in it can lie elsewhere in the project's Git. */
async function aside(c: Place, h: Heads) {
  const names = new Set([h.branch, c.note.branch]),
    stashed = (await ask(c.repo, "stash", "list", "--format=%gs"))
      .split("\n")
      .some((l) => names.has(l.match(/^(?:WIP on|On) (.+?): /)?.[1] || "")),
    made = read(join(c.admin, "logs/HEAD"))
      .split("\n")
      .filter((l) => /\tcommit\b/.test(l))
      .map((l) => l.split(" ")[1])
      .slice(-200),
    on = made.length
      ? (await ask(c.repo, "for-each-ref", "--format=%(refname:short)", ...made.map((x) => `--contains=${x}`), "refs/heads"))
          .split("\n")
          .filter((b) => b && !names.has(b))
      : [];
  if (stashed || on.length)
    return `Nothing is changed in this copy now. What was done in it is ${[stashed && "stashed (git stash list shows it)", on.length && `on ${on.slice(0, 5).join(", ")}`].filter(Boolean).join(" and ")}, and stays there.`;
  return made.length
    ? "Nothing is changed in this copy now. Commits that were made in it were taken back."
    : "Nothing has been changed in this copy.";
}
const exists = (p: string) => {
  try {
    return !!lstatSync(p);
  } catch {
    return false;
  }
};
/** What a look has found, and what only the core needs of it. */
interface Seen {
  c: Place;
  h: Heads;
  l: Look;
  /** What a merge would change in the project. */ touched: Touch[];
  /** Git removes the copy only when it is told that something goes with it. */ force: boolean;
}
/** Everything that has to be known before a copy is brought in or thrown away. Changes nothing. */
export const look = async (name: string, uid?: string): Promise<Look> => (await examine(name, uid)).l;
async function examine(name: string, uid?: string): Promise<Seen> {
  const c = await place(name),
    who = inside(name),
    s = whose(who, uid),
    h = await heads(c);
  if (!h.mine || !h.theirs) return no("There is no commit yet to compare with");
  const all = await status(c.path, "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none"),
    tracked = must(await git(c.path, ["--no-optional-locks", "ls-files", "-s", "-v", "-z"], { max: 100_000_000 })).split("\0"),
    links = tracked.filter((x) => x.slice(2, 8) === MODULE).map((x) => x.slice(x.indexOf("\t") + 1)),
    hidden = await veiled(c, [
      ...new Set(tracked.filter((x) => x[0] === "S" || (x[0] >= "a" && x[0] <= "z")).map((x) => x.slice(x.indexOf("\t") + 1))),
    ]),
    kept = all.filter((e) => e.xy === "!" && basename(e.path) !== ".DS_Store").map((e) => e.path),
    open = all.filter((e) => e.xy !== "!"),
    dirty = open.map((e) => e.path),
    onto = h.onto || "the project",
    behind = [...hidden, ...open.filter((e) => e.within).map((e) => e.path)],
    [from, { commits }, coming, met, gone, ignored, nest] = await Promise.all([
      origin(c),
      log(c.repo, [`${h.theirs}..${h.mine}`]),
      count(c.repo, `${h.theirs}..${h.mine}`),
      ask(c.repo, "merge-base", h.theirs, h.mine),
      log(c.repo, [...[...new Set([h.mine, h.own])].filter(Boolean), "--not", ...stays(c, h)]),
      sizes(c.path, kept),
      inner(c, h, links, kept),
    ]),
    lost: Look["lost"] = {
      commits: [...gone.commits, ...nest.commits],
      files: [...new Set([...dirty, ...hidden, ...nest.files])],
      more: gone.more + nest.more || undefined,
    },
    some = ignored.slice(0, 6),
    // Single files first, except those that programs make anew: a small .env must not disappear behind a hundred folders of a cache.
    rank = (p: string) => (/(\/|\.(pyc|pyo|o|class|log|tmp))$/.test(p) ? 1 : 0),
    rest = ignored
      .slice(6)
      .map((x) => x.path)
      .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1)),
    along = from && h.onto ? await count(c.repo, `${h.theirs}..${from}`) : 0,
    b = busy(who),
    sum = { files: 0, add: 0, del: 0 };
  let touched: Touch[] = [];
  /** Nothing would come in. That is only the end of it when nothing else lies in the copy. */
  const done = (why: "same" | "in", text: string): Hurdle =>
    behind.length || nest.files.length || nest.commits.length
      ? {
          why: "copy",
          text: "Git would bring in nothing more from this copy, but there is something in it that exists only here.",
          files: [...new Set([...behind, ...nest.files, ...nest.commits.map((x) => `${x.id} ${x.text}`)])],
        }
      : { why, text };
  const hurdle = async (): Promise<Hurdle | undefined> => {
    if (b) return { why: "busy", text: b };
    if (!coming && !dirty.length)
      return from === h.mine ? done("same", await aside(c, h)) : done("in", `There is nothing in this copy that ${onto} does not have.`);
    const here = await ask(c.repo, "rev-parse", "--absolute-git-dir"),
      one = begun(here),
      two = begun(c.admin),
      split = open.filter((e) => e.xy === "UU").map((e) => e.path),
      nested = open.filter((e) => e.xy === "?" && e.path.endsWith("/")).map((e) => e.path);
    if (one) return { why: "project", text: `A ${one} has been begun in the project and is not finished. Finish it first.` };
    if (!h.onto) return { why: "project", text: "The project is not on a branch right now. Switch to one first." };
    if (two || split.length)
      return { why: "copy", text: `A ${two || "merge"} has been begun in this copy and is not finished.`, files: split, ask: true };
    if (nested.length)
      return { why: "nested", text: "These folders are repositories of their own. Git would not bring in what is in them.", files: nested };
    // A failure here says something about the copy, and must not keep it from being thrown away.
    const t = await trial(c, h, dirty.length > 0).catch((e: Error) => e);
    if (t instanceof Error) return { why: "copy", text: t.message };
    if (t.conflicts.length)
      return { why: "conflict", text: `${h.onto} and this copy have changed the same places.`, files: t.conflicts, ask: true };
    Object.assign(sum, { files: t.files, add: t.add, del: t.del });
    if (t.refused.length)
      return {
        why: "project",
        text: `A merge would change nothing in ${h.onto}: the project's settings for merging keep its own version of these files. Take over by hand what you want of them.`,
        files: t.refused,
      };
    if (!t.touched.length) return done("in", `${h.onto} has all of this already, in commits of its own.`);
    touched = t.touched;
    const mod = t.touched.filter((x) => x.before === MODULE || x.after === MODULE).map((x) => x.path);
    if (mod.length)
      return { why: "module", text: "These are submodules. Their commits exist only in this copy; push them there first.", files: mod };
    const forward = met === h.theirs,
      way = await inTheWay(c.repo, t.touched, forward);
    if (way.length)
      return {
        why: "way",
        text: "These files in the project are in the way: they are changed and not committed, or lie where new files would go. Commit or move them first.",
        files: way,
      };
    if ((dirty.length || !forward) && !(await yes(c.path, "var", "GIT_COMMITTER_IDENT")))
      return {
        why: "name",
        text: "Git needs your name and address for a commit. Set them once in a terminal: git config --global user.name and user.email.",
      };
  };
  const halt = await hurdle(),
    timer = who.find((x) => x.timers?.length),
    near = hub.sessionsIn((cwd) => within(cwd, c.repo)).find((x) => x.status === "working"),
    stamp = (p: string) => {
      try {
        const x = lstatSync(join(c.path, p));
        return [x.size, x.mtimeMs];
      } catch {
        return null;
      }
    },
    stamps = open.map((e) => [e.xy, e.path, stamp(e.path)] as const),
    also = [...hidden, ...nest.files, ...kept].map((p) => [p, stamp(p)]);
  const l: Look = {
    name,
    project: c.repo,
    onto: h.onto,
    branch: h.branch,
    title: s?.title || c.note.branch || name,
    uid: s?.uid,
    commits,
    dirty,
    ...sum,
    from: c.note.from && h.onto && c.note.from !== h.onto ? c.note.from : undefined,
    along: along || undefined,
    near: near && account(near.account)?.label,
    large: stamps
      .map(([, path, x]) => ({ path, bytes: x?.[0] || 0 }))
      .filter((x) => x.bytes > 10e6)
      .sort((a, b) => b.bytes - a.bytes),
    no: halt,
    behind,
    lost,
    ignored: {
      n: ignored.length,
      bytes: ignored.some((x) => x.bytes === null) ? null : ignored.reduce((n, x) => n + x.bytes!, 0),
      some,
      rest: rest.slice(0, 200),
    },
    stays: h.branch && h.branch !== c.note.branch ? h.branch : undefined,
    keep:
      b ||
      (who.some((x) => x.owner === "external")
        ? "A session in this copy is open in a terminal. Close it there first."
        : timer
          ? `The agent goes on by itself ${clock(timer.timers![0].at)}. Put it to sleep first, or wait.`
          : !h.own
            ? `The branch that Baton made for this copy no longer exists${h.branch ? `; it is on ${h.branch} now` : ""}. Baton removes only what it made itself.`
            : existsSync(join(c.admin, "locked"))
              ? "Git has locked this copy. Unlock it first (git worktree unlock)."
              : undefined),
    state: Bun.hash(JSON.stringify([h, stamps, also, lost, halt?.why, some])).toString(36),
  };
  return { c, h, l, touched, force: open.length > 0 || links.length > 0 || existsSync(join(c.admin, "modules")) };
}

// ---------------------------------------------------------------- doing
const STALE = "Something has changed since you looked. Look again.",
  full = (h: Hurdle) => (h.files?.length ? `${h.text.replace(/\.$/, ":")}\n${h.files.join("\n")}` : h.text),
  tell = (name: string, uid: string | undefined, text: string, body?: string) => {
    if (uid) hub.note(uid, "info", text, body);
    for (const s of inside(name)) hub.touch(s.uid);
  };
/** Two at once would meet in the project: one merge in the middle of another, or two copies that each count on the other for the same commit. */
const alone = async <T>(name: string, why: string, others: string, f: () => Promise<T>) =>
  hold(name, why, async () => hold(real((await place(name)).common), `${others} Try again in a moment.`, f));
const SLOW = `Git had not ended after ${Math.round(HOOKS / MIN)} minutes, probably because of a hook that runs afterwards. It was stopped.`;
/** What is prepared for the next commit in the project and does not come from the merge that Baton has begun. */
async function foreign(repo: string, touched: Touch[]) {
  const r = await git(repo, ["--no-optional-locks", "diff-index", "--cached", "--raw", "--no-renames", "-z", "HEAD"]);
  if (r.code || r.cut) return null;
  const key = (t: Touch) => [t.after, t.id, t.path].join(" "),
    is = touches(r.out),
    [have, want] = [new Set(is.map(key)), new Set(touched.map(key))];
  return [...new Set([...is.filter((t) => !want.has(key(t))), ...touched.filter((t) => !have.has(key(t)))].map((t) => t.path))].sort();
}
/** Puts the work of a copy into the project's current branch. What is not committed becomes a commit on the copy's own branch first. */
export const bringIn = (name: string, state: string, uid?: string) =>
  alone(
    name,
    "This copy is being brought into its project. Try again in a moment.",
    "Another copy is being brought into this project.",
    async () => {
      const first = await examine(name, uid),
        { c, l } = first;
      if (l.no?.why === "busy") return no(l.no.text);
      if (l.state !== state) return no(STALE);
      if (l.no) return no(full(l.no));
      let seen = first,
        slow = false;
      if (l.dirty.length) {
        const index = join(c.admin, "index"),
          old = readFileSync(index),
          add = await git(c.path, ["add", "-A"], { timeout: 3 * MIN, hooks: true }),
          made = await ask(c.path, "write-tree"),
          // Other line ends alone can make a file look changed, and then there is nothing to commit.
          r =
            add.code || (await yes(c.path, "diff", "--cached", "--quiet"))
              ? add
              : await git(c.path, ["commit", "-q", "-m", oneLine(l.title, 200)], { timeout: HOOKS, hooks: true });
        // A hook that runs after the commit can take too long. The commit is there all the same.
        slow = !!r.code && (await ask(c.path, "rev-parse", "-q", "--verify", "HEAD^1")) === first.h.mine;
        if (r.code && !slow) {
          // As it was: the agent finds prepared for a commit what it had prepared, no more. Unless somebody has prepared something meanwhile.
          if (made && !existsSync(index + ".lock") && (await ask(c.path, "write-tree")) === made) await Bun.write(index, old);
          return no(`The work could not be committed in the copy, so nothing was brought in.\n${words(r)}`);
        }
        seen = await examine(name, uid); // a hook may have changed what goes in
      }
      /** The project as Git sees it, to be sure that a merge that failed has left nothing behind; also new files that Git ignores. */
      const fresh = seen.touched.filter((t) => t.before === NONE).map((t) => t.path),
        looks = async () => [
          ...(await status(c.repo, "--untracked-files=all")).map((e) => `${e.xy} ${e.path}`),
          ...fresh.filter((p) => exists(join(c.repo, p))).map((p) => `+ ${p}`),
        ],
        before = await looks().catch(() => null),
        at = await ask(c.repo, "rev-parse", "--absolute-git-dir"),
        was = await heads(c);
      // What was shown was one branch of the project, as it stood then. A hook can take minutes.
      if (was.onto !== first.h.onto || was.theirs !== first.h.theirs || was.mine !== seen.h.mine)
        return no(
          `Nothing was brought in: ${was.onto !== first.h.onto ? `the project is ${was.onto ? `on ${was.onto}` : "on no branch"} now, no longer on ${first.h.onto}` : "there are new commits since you looked"}.${l.dirty.length ? " The work is committed in the copy." : ""} Look again.`,
        );
      if (seen.l.no) return no(full(seen.l.no));
      const text = `Merge branch '${was.branch || c.note.branch}': ${oneLine(l.title, 120)}`,
        r = await git(
          c.repo,
          // The owner's own options for merging hold, except those that would leave it half done or move their uncommitted work about.
          ["merge", "--commit", "--no-squash", "--no-autostash", "--no-overwrite-ignore", "--no-edit", "-m", text, was.mine],
          { timeout: HOOKS, hooks: true },
        ),
        has = (ref: string) => yes(c.repo, "merge-base", "--is-ancestor", was.mine, ref),
        begun = read(join(at, "MERGE_HEAD")),
        // Somebody else can have begun a merge in the last moment, even of the same commit. Theirs has another text.
        ours = begun === was.mine && read(join(at, "MERGE_MSG")).startsWith(text),
        onto = (await has(`refs/heads/${was.onto}`)) ? was.onto! : (await has("HEAD")) ? (await heads(c)).onto || "the project" : null;
      if (!onto) {
        // Undoing deletes everything that is prepared for a commit, so only when all of it comes from this merge.
        const others = ours ? await foreign(c.repo, seen.touched) : [];
        if (ours && others && !others.length) await git(c.repo, ["merge", "--abort"], { hooks: true });
        const after = await looks().catch(() => null),
          head = await ask(c.repo, "rev-parse", "-q", "--verify", "HEAD"),
          differ =
            before && after ? [...new Set(before).symmetricDifference(new Set(after))].map((x) => x.slice(x.indexOf(" ") + 1)) : null,
          names = (l: string[] | null) => {
            const u = [...new Set(l || [])];
            return u.slice(0, 30).join("\n") + (u.length > 30 ? `\nand ${u.length - 30} more` : "");
          },
          open = existsSync(join(at, "MERGE_HEAD"));
        const how =
          open && !ours
            ? "Somebody else has begun a merge in the project meanwhile. Baton has not touched it."
            : open && others?.length
              ? `The merge has begun in the project and is not finished. Baton has not undone it, because something else was prepared for a commit there meanwhile, and that would be deleted:\n${names(others)}\n"git commit" finishes the merge, together with these files. To undo it and keep them, first "git restore --staged" with these files, then "git merge --abort".`
              : !open && differ && !differ.length && head === was.theirs
                ? "The project is as it was."
                : `It stopped halfway: look at the project with git status before you go on.${open ? " The merge has begun and is not finished." : ""}${differ?.length ? ` Different from before:\n${names(differ)}` : ""}`;
        return no(`Git did not accept the merge. ${how}${l.dirty.length ? "\nThe work is committed in the copy." : ""}\n${words(r)}`);
      }
      // Stopped in the last hook, Git has not cleared up: the project would say that it is still merging.
      if (ours) await git(c.repo, ["merge", "--quit"]);
      const note = slow || r.code ? SLOW : undefined;
      keep(name, { in: { at: now(), onto, tip: was.mine } });
      tell(name, l.uid, `Brought into ${onto}`, note);
      return { onto, files: l.files, note };
    },
  );
/** Removes a copy and its branch, for good. */
export const throwAway = (name: string, state: string) =>
  alone(name, "This copy is being removed.", "Another copy of this project is being removed.", async () => {
    const check = async () => {
      const x = await examine(name);
      return x.l.keep ? no(x.l.keep) : x.l.state !== state ? no(STALE) : x;
    };
    await check();
    for (const s of inside(name)) await hub.release(s.uid);
    // Once more: putting the agents to sleep takes a while, and what was saved meanwhile was not shown.
    const { c, h, l, force } = await check(),
      last = l.lost.commits.length ? await tips(c, h) : [],
      all = l.no?.why === "in"; // the project has it, in these commits or in others
    // Noted first: it is read as soon as the folder is gone.
    keep(name, { gone: { at: now(), how: all ? "in" : "away", onto: c.note.in?.onto || h.onto || "its project", tip: last[0] || h.mine } });
    // That files go which are not committed was shown and confirmed. If there are none, Git looks once more itself.
    const r = await git(c.repo, ["worktree", "remove", ...(force ? ["--force"] : []), c.path], { timeout: 5 * MIN, hooks: true });
    if (r.code && existsSync(c.path)) {
      keep(name, { gone: undefined });
      const now = await look(name).then(
        (x) => (x.state === state ? "It is as it was." : "It is still there, but no longer as you saw it. Look again."),
        (e: Error) => e.message,
      );
      return no(`Git could not remove the copy. ${now}\n${words(r)}`);
    }
    const b = await git(c.repo, ["branch", "-D", c.note.branch], { hooks: true }),
      went = last.filter((x) => !b.code || x !== h.own);
    tell(
      name,
      l.uid,
      all ? "The separate copy was removed" : "The separate copy was thrown away",
      went.length
        ? `The last commit that went with it: ${went.join(" and ")}. As long as Git still has it, this brings it back, in the project: git branch rescued ${went[0]}`
        : undefined,
    );
    return { branch: b.code ? c.note.branch : null };
  });
/** Lets the agent of a copy settle what stands between it and the project, in its copy. */
export async function settle(name: string, uid?: string, confirm?: string[]) {
  const l = await look(name, uid),
    c = await place(name),
    files = (l.no?.files || []).map((f) => `- ${f}`);
  if (!l.no?.ask) return no(l.no?.text || "There is nothing to settle. The copy can be brought in.");
  if (!l.uid || hub.view(l.uid)?.readOnly) return no("No agent that may write belongs to this copy");
  const here = [
    `Do this only here, in your separate copy ${c.path}. Leave the project's own folder ${c.repo} and its branch ${l.onto} as they are, and do not push.`,
    "Say at the end what was in conflict and how you settled it. If both sides cannot be kept, stop and ask me which one counts.",
  ];
  const text =
    l.no.why === "copy"
      ? [
          l.no.text,
          ...files,
          "",
          "Finish it: settle what is open so that both intentions are kept, check that it still works, and commit.",
          "",
          ...here,
        ]
      : [
          `Your work is to go into the project's branch ${l.onto}, but both have changed the same places in:`,
          ...files,
          "",
          `Commit what you have not committed yet. Then merge ${l.onto} into your own branch (git merge ${l.onto}), settle the conflicts so that both intentions are kept, check that it still works, and commit the merge.`,
          "",
          ...here,
        ];
  await hub.send(l.uid, text.join("\n"), undefined, "steer", confirm);
  return l.uid;
}

// ---------------------------------------------------------------- lists
async function known(name: string) {
  const c = await place(name),
    h = await heads(c);
  return { c, h };
}
/** What has been changed in a copy, committed or not. Null when there is no such copy, or Git no longer knows it. */
export async function copyChanges(name: string | undefined): Promise<Changes | null> {
  const k = name ? await known(name).catch(() => null) : null;
  if (!k?.h.mine) return null;
  const { base: b } = await base(k.c, k.h),
    [r, commits] = await Promise.all([changes(k.c.path, b), k.h.theirs ? count(k.c.repo, `${k.h.theirs}..${k.h.mine}`) : 0]);
  return { ...r, branch: k.h.branch || "", ahead: 0, behind: 0, copy: { project: k.c.repo, onto: k.h.onto, commits } };
}
/** All copies that still exist, the latest first, also those that nobody works in any more. */
export async function list(): Promise<Row[]> {
  let names: string[] = [];
  try {
    names = readdirSync(COPIES, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {}
  const weighed = sizes(COPIES, names),
    todo = names.slice(),
    out: Row[] = [];
  const one = async (name: string) => {
    const path = join(COPIES, name),
      s = whose(inside(name)),
      n = noteOf(name),
      row = { name, path, bytes: null, title: s?.title || n?.branch || name, uid: s?.uid, commits: 0, dirty: 0 };
    try {
      const { c, h } = await known(name),
        [dirty, commits, from] = await Promise.all([
          status(c.path, "--untracked-files=all"),
          h.mine && h.theirs ? count(c.repo, `${h.theirs}..${h.mine}`) : 0,
          origin(c),
        ]);
      const all = !dirty.length && !commits && (!!c.note.in || (!!from && from !== h.mine));
      out.push({ ...row, at: c.note.at, project: c.repo, onto: h.onto, commits, dirty: dirty.length, in: all || undefined });
    } catch (e) {
      out.push({ ...row, at: n?.at || Math.round(statSync(path).birthtimeMs), project: n?.repo || null, lost: (e as Error).message });
    }
  };
  // A few at a time: each one asks Git several times.
  await Promise.all(
    [1, 2, 3, 4].map(async () => {
      for (let n; (n = todo.shift());) await one(n);
    }),
  );
  for (const x of await weighed) out.find((r) => r.name === x.path)!.bytes = x.bytes;
  return out.sort((a, b) => b.at - a.at);
}
