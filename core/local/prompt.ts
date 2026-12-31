// What a local model is told before the conversation. Short on purpose: small models lose the thread in long instructions, and every word
// of it takes room from the work.
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { HOME, tilde, within } from "../util.ts";
import { squeeze } from "./context.ts";
import { secret } from "./sandbox.ts";
import { own } from "./tools.ts";

export interface Situation {
  cwd: string;
  system: string;
  /** What it can do: nothing but talk, look, look and try, or everything. */ can: "talk" | "look" | "try" | "work";
  /** Something had to be left out. */ short?: boolean;
  /** Private session: ephemeral chatbot confined to one temporary folder, no project rules. */ private?: boolean;
  /** Characters for the instructions of the project. */ room: number;
}
const WORK = `- Do the work with the tools. Do not only describe it, and never say that something is done when no tool has done it.
- Look at a file before you change it, and check the result when that is quick.
- When a tool fails, read what it says and try it another way. Do not repeat the same call.
- When the user declines something, do not try it again. Go on without it, or ask.`;
const CAN: Record<Situation["can"], string> = {
  talk: "You cannot open files or run commands here. When you need something from the user's files, ask them to paste it.",
  look: "You may only look: read, list and search files. Change nothing. End with a plan, or with what you have found out.",
  try: "You may look at files and run commands that check something. You cannot change anything here.",
  work: WORK,
};
export const system = (s: Situation): string =>
  s.private
    ? [
        `You are a private chatbot running locally on the user's own machines (${s.system}). Nothing leaves their machines.`,
        `Your only folder is ${s.cwd}. Only read or write files inside it when asked; everything there is deleted when this session ends. Keep notes minimal.`,
        `Answer in the user's language, briefly, in Markdown, with formulas as LaTeX between $ signs. Today is ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`,
        s.short ? "The beginning of this conversation is left out, because it no longer fits. Ask when something is missing." : "",
      ]
        .filter(Boolean)
        .join("\n\n")
    : [
        `You are an agent that works for the user on their computer (${s.system}).${s.can === "talk" ? "" : ` The working folder is ${s.cwd}. Paths can be relative to it.`}`,
        CAN[s.can],
        `Answer in the user's language, briefly, in Markdown, with formulas as LaTeX between $ signs. Today is ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`,
        s.short ? "The beginning of this conversation is left out, because it no longer fits. Ask when something is missing." : "",
        s.can === "talk" ? "" : rules(s.cwd, s.room),
      ]
        .filter(Boolean)
        .join("\n\n");

/**
 * A project may come from anywhere, so its instructions are only taken from ordinary files inside of it, wherever a link or an "@" points.
 * The core waits for this reading: a pipe or a device would stop all of Baton.
 */
const read = (path: string, root: string, cwd: string) => {
  let fd = -1;
  try {
    const p = realpathSync(path);
    if (!within(p, realpathSync(root)) || secret(p, own([cwd]))) return "";
    fd = openSync(p, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const s = fstatSync(fd);
    return s.isFile() && s.size < 400_000 ? readFileSync(fd, "utf8").trim() : "";
  } catch {
    return "";
  } finally {
    if (fd >= 0) closeSync(fd);
  }
};
/** The folders from here up to the repository. Without one there is no telling where the project ends. */
function around(cwd: string): { dirs: string[]; top?: string } {
  const dirs: string[] = [];
  for (let d = cwd; d.length > 1 && d !== HOME; d = dirname(d)) {
    dirs.push(d);
    if (existsSync(join(d, ".git"))) return { dirs, top: d };
  }
  return { dirs };
}
/** So many files are included at most. */
const PARTS = 20;
/** The instructions that the owner has written for agents: of this folder first, then of those around it up to the repository. */
export function rules(cwd: string, room: number): string {
  const found: { path: string; text: string }[] = [],
    { dirs, top } = around(cwd);
  let parts = 0;
  for (const d of dirs)
    for (const f of ["AGENTS.md", "CLAUDE.md"]) {
      const path = join(d, f);
      let text = read(path, top ?? d, cwd);
      // "@AGENTS.md" is Claude Code's way to include another file.
      text = text
        .replace(/^@(\S+)[ \t]*$/gm, (all, x: string) =>
          found.some((y) => basename(y.path) === x) ? "" : (parts++ < PARTS && read(join(d, x), top ?? d, cwd)) || all,
        )
        .trim();
      if (text) {
        found.push({ path, text });
        break;
      }
    }
  if (!found.length || room < 200) return "";
  const out: string[] = [];
  for (const f of found) {
    if (room < 200) break;
    const t = squeeze(f.text, room);
    out.push(
      `## Instructions of this project (${tilde(f.path)}${t.length < f.text.length ? ", shortened; read the file when you need all of it" : ""})\n\n${t}`,
    );
    room -= t.length;
  }
  return out.join("\n\n");
}
