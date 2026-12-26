// A project under Git in the synthetic home, for the tests of separate copies. Git gets a home and settings of its own; nothing of the Mac's.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { S, call, extra, has, home, start, until } from "./harness.ts";

const env = { HOME: home, PATH: process.env.PATH!, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", LANG: "en_US.UTF-8" };
extra.GIT_CONFIG_NOSYSTEM = "1";
writeFileSync(
  join(home, ".gitconfig"),
  '[user]\n\tname = The Owner\n\temail = owner@example.org\n[init]\n\tdefaultBranch = main\n[protocol "file"]\n\tallow = always\n',
);
/** Runs Git and gives back what it says. Fails the test when Git fails, unless `soft`. */
export function git(dir: string, ...a: string[]) {
  const r = Bun.spawnSync(["git", "-C", dir, ...a], { env });
  if (r.exitCode) throw new Error(`git ${a.join(" ")}: ${r.stderr}${r.stdout}`);
  return r.stdout.toString().trim();
}
export const put = (dir: string, file: string, text: string, mode?: number) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text, { mode });
};
export const get = (dir: string, file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : null);
export const commit = (dir: string, text: string) => {
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", text);
  return git(dir, "rev-parse", "HEAD");
};
let n = 0;
/** A new project with one commit: a.txt with nine lines, b.txt, and an ignore list. */
export function project(name = `proj${++n}`) {
  const dir = join(home, "workspace/projects", name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  put(dir, "a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n");
  put(dir, "b.txt", "b\n");
  put(dir, ".gitignore", "*.dat\nout/\n");
  commit(dir, "start");
  return dir;
}
/** A session in a separate copy of a project, idle, with its folder and the name of the copy. */
export async function copyOf(dir: string, title: string, account = "claude-1", more: any = {}) {
  const p = { prompt: "hello", title, cwd: dir, worktree: true, ...more },
    u = await start(account, p.prompt, p).catch((e) =>
      e.v?.confirm ? start(account, p.prompt, { ...p, confirm: e.v.confirm.map((x: any) => x.key) }) : Promise.reject(e),
    );
  await has(u, account.startsWith("claude") ? "You said hello" : "Echo: hello");
  await call("rename", { uid: u, title }); // the scripted agent does not keep the name that it was given
  const s = await until(() => S.get(u)?.copy && S.get(u));
  return { u, path: s.cwd as string, name: s.copy.name as string };
}
export const look = (name: string) => call("copyLook", { name });
/** Everything that must not change when something is refused. */
export const state = (dir: string) => ({
  head: git(dir, "rev-parse", "HEAD"),
  branch: git(dir, "branch", "--show-current"),
  status: git(dir, "status", "--porcelain=v2", "--untracked-files=all", "--ignored"),
  staged: git(dir, "diff", "--cached"),
  work: git(dir, "diff"),
});
export const refusal = (p: Promise<any>): Promise<string> =>
  p.then(
    (r) => "allowed: " + JSON.stringify(r),
    (e) => e.message,
  );
