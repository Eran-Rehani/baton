// What is known about separate copies without asking Git: which project one was made from, and what became of it. A note outlives its copy, so
// that a conversation can still say where it took place, and the rules of the accounts still know which project it was about.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { DATA, WARY, now, readJson, run, tilde, writeJson } from "./util.ts";

export const COPIES = join(DATA, "worktrees");
export interface Note {
  /** Folder of the project. */ repo: string;
  /** The branch that Baton made for it. */ branch: string;
  /** The commit it started from, and the project's branch at that time. */ base?: string;
  from?: string;
  at: number;
  /** Brought into the project, the last time. */ in?: { at: number; onto: string; tip: string };
  /** Removed. "in": everything in it had been brought into the project. */ gone?: {
    at: number;
    how: "in" | "away";
    onto?: string;
    tip: string;
  };
}
const FILE = join(DATA, "copies.json");
let notes: Record<string, Note> | undefined;
const all = () => (notes ??= readJson(FILE) || {});
export const noteOf = (name: string | null): Note | undefined => (name && Object.hasOwn(all(), name) ? all()[name] : undefined);
export function keep(name: string, n: Partial<Note>) {
  all()[name] = { ...all()[name], ...n } as Note;
  writeJson(FILE, notes);
}

let real = "";
/** The name of a copy and the way inside it, for a folder that lies in one. */
function split(cwd: string): [name: string, rest: string] | null {
  if (!cwd.includes(`${sep}worktrees${sep}`)) return null; // asked for every session in the list
  if (!real)
    try {
      real = realpathSync(COPIES);
    } catch {}
  const p = resolve(cwd),
    r = [COPIES, real].find((x) => x && p.startsWith(x + sep));
  if (!r) return null;
  const [name] = p.slice(r.length + 1).split(sep);
  return [name, p.slice(r.length + 1 + name.length)];
}
/** The copy that a folder lies in, by the name of its folder; null for every other place. */
export const nameOf = (cwd: string) => split(cwd)?.[0] || null;
/** The same place in the project that a copy was made from; null for every other folder. */
export function homeOf(cwd: string): string | null {
  const [name, rest] = split(cwd) || [];
  if (!name) return null;
  let repo = noteOf(name)?.repo;
  if (!repo)
    try {
      // Made before Baton took notes. The copy itself knows its repository.
      const m = readFileSync(join(COPIES, name, ".git"), "utf8").match(/^gitdir: (.+?)\/\.git\/worktrees\//);
      if (m) repo = resolve(COPIES, name, m[1]);
    } catch {}
  return repo ? repo + rest : null;
}
const day = (t: number) =>
  new Date(t).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: new Date(t).getFullYear() === new Date(now()).getFullYear() ? undefined : "numeric",
  });
/** Why a session cannot go on in its copy; null while the folder is there. */
export function gone(cwd: string): string | null {
  const name = nameOf(cwd);
  if (!name || existsSync(cwd)) return null;
  const g = noteOf(name)?.gone;
  if (!g)
    return existsSync(join(COPIES, name))
      ? `The folder ${tilde(cwd)} no longer exists`
      : "The folder of its separate copy no longer exists";
  return g.how === "in"
    ? `Its separate copy was brought into ${g.onto} and removed on ${day(g.at)}`
    : `Its separate copy was thrown away on ${day(g.at)}`;
}
/** What the list of sessions says about the copy that one works in. */
export function mark(cwd: string) {
  const name = nameOf(cwd);
  return name ? { name, in: noteOf(name)?.in?.onto, gone: gone(cwd) || undefined } : undefined;
}
/** The agent of a new copy did not start, so nothing is in it. If there is something after all, Git refuses, and it stays. */
export async function unmake(cwd: string) {
  const name = nameOf(cwd),
    n = noteOf(name);
  if (!name || !n) return;
  if ((await run(["git", ...WARY, "-C", n.repo, "worktree", "remove", join(COPIES, name)], { timeout: 60_000 })).code) return;
  await run(["git", ...WARY, "-C", n.repo, "branch", "-d", n.branch]);
  delete all()[name];
  writeJson(FILE, notes);
}
/** Copies that something is being done to right now. Meanwhile no agent starts there, and messages wait. A project is held in the same way,
 * by the path of its Git folder, which is never the name of a copy. */
const held = new Map<string, { why: string; over: Promise<void> }>();
export const heldBy = (cwd: string) => held.get(nameOf(cwd) || "")?.why || null;
export const holding = () => [...held.keys()].filter((k) => !k.includes(sep)).length;
export async function free(cwd: string) {
  for (let h; (h = held.get(nameOf(cwd) || ""));) await h.over;
}
export async function hold<T>(name: string, why: string, f: () => Promise<T>): Promise<T> {
  const h = held.get(name);
  if (h) throw Object.assign(new Error(h.why), { expected: true });
  let done = () => {};
  held.set(name, { why, over: new Promise((ok) => (done = ok)) });
  try {
    return await f();
  } finally {
    held.delete(name);
    done();
  }
}
