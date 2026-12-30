// The tools of a local agent. Few and plain, because small models lose their way among many, and forgiving about how they are called. What
// a call would do is worked out first, so that the owner can be shown exactly that; only then is it done.
import { basename, join, resolve } from "node:path";
import { describeTool, makeDiff, type ToolView } from "../tools.ts";
import type { DiffFile } from "../types.ts";
import { HOME, clip, tilde } from "../util.ts";
import { LINUX } from "../os.ts";
import { DULL, type Exec, type Ran } from "./exec.ts";
import { secret, trap, type Box } from "./sandbox.ts";
import type { ToolSpec } from "./wire.ts";

/** Something the model got wrong. The text goes back to it. */
export class Wrong extends Error {}
export interface Place {
  exec: Exec;
  /** Real path of the folder. */ cwd: string;
  /** Further folders that belong to the task. They may be read. */ dirs: string[];
  /** Private session: refuse every path outside cwd. */ confined?: boolean;
  /** Files that the model has seen: a mark of their content, and up to which line without a gap. Infinity: all of it. */
  seen: Map<string, { mark: string; to: number }>;
  /** Characters that one answer may have; depends on the window of the model. */ max: number;
}
export interface Step {
  kind: "look" | "edit" | "run";
  view: ToolView;
  /** edit: the real path, what would change, and why that is asked about even where edits are free. */ path?: string;
  files?: DiffFile[];
  whole?: DiffFile[];
  outside?: string;
  /** run */ command?: string;
  /** The model says itself that this needs more than the fence allows. */ free?: boolean;
  /** Does it. `box` counts for commands. */ go(o: {
    signal: AbortSignal;
    box: Box | null;
  }): Promise<{ text: string; ok: boolean; ran?: Ran }>;
}

// ---------------------------------------------------------------- what the model is told
const S = { type: "string" },
  N = { type: "integer" };
const tool = (name: string, description: string, properties: any, required: string[]): ToolSpec => ({
  name,
  description,
  parameters: { type: "object", properties, required },
});
const READ = tool(
  "read_file",
  "Shows the text of a file. Long files come in parts.",
  {
    path: S,
    offset: { ...N, description: "First line, from 1" },
    limit: { ...N, description: "Number of lines" },
  },
  ["path"],
);
const LIST = tool(
  "list_files",
  "Lists a folder. With a pattern such as *.py it finds files by name, also in the folders below.",
  { path: { ...S, description: "Folder, . for the working folder" }, pattern: S },
  [],
);
const SEARCH = tool(
  "search_files",
  "Finds text in files. Answers with file:line: text.",
  {
    pattern: { ...S, description: "Regular expression" },
    path: { ...S, description: "Folder or file" },
    include: { ...S, description: "Only files like *.py" },
  },
  ["pattern"],
);
const EDIT = tool(
  "edit_file",
  "Replaces a piece of text in a file. old_string must be copied exactly from the file, with enough lines around it to be found only once.",
  { path: S, old_string: S, new_string: S, replace_all: { type: "boolean" } },
  ["path", "old_string", "new_string"],
);
const WRITE = tool(
  "write_file",
  "Creates a file, or replaces all of it. To change a part of a file use edit_file.",
  { path: S, content: S },
  ["path", "content"],
);
const run = (fenced: boolean, more: boolean) =>
  tool(
    "run_command",
    fenced
      ? `Runs a bash command in the working folder. It runs in a sandbox: no network${more && !LINUX ? ", and it can write only in the working folder" : ", and it can change nothing"}.`
      : "Runs a bash command in the working folder.",
    {
      command: S,
      timeout_seconds: { ...N, description: "Default 120, at most 1800" },
      ...(fenced && more ? { outside_sandbox: { type: "boolean", description: "Only if it cannot work inside. The user is asked." } } : {}),
    },
    ["command"],
  );
/** What the model may use: only looking, looking with fenced commands, or everything. */
export const specs = (o: { edit: boolean; run: "no" | "fenced" | "asked" }): ToolSpec[] => [
  READ,
  LIST,
  SEARCH,
  ...(o.edit ? [EDIT, WRITE] : []),
  ...(o.run === "no" ? [] : [run(o.run === "fenced", o.edit)]),
];

// ---------------------------------------------------------------- what the model says
const ALIAS: Record<string, string> = {
  run_command: "run_command|bash|shell|sh|execute_command|execute|terminal|run|run_shell_command|exec|command",
  read_file: "read_file|read|cat|view|open_file|view_file|get_file|show_file",
  write_file: "write_file|write|create_file|create|save_file|new_file",
  edit_file: "edit_file|edit|str_replace|replace|replace_in_file|search_replace|modify_file|update_file",
  list_files: "list_files|list|ls|list_dir|list_directory|glob|find|find_files|dir",
  search_files: "search_files|search|grep|ripgrep|rg|find_in_files|search_file_content",
};
const NAMES = new Map(Object.entries(ALIAS).flatMap(([k, v]) => v.split("|").map((x) => [x, k])));
/** The tool that is meant, or null. */
export const toolOf = (name: string): string | null =>
  NAMES.get(
    name
      .trim()
      .toLowerCase()
      .replace(/^(functions?|tools?)[.:]/, "")
      .replace(/[- ]/g, "_"),
  ) ?? null;
const PATHS = ["path", "file_path", "filePath", "filepath", "file", "filename", "file_name", "absolute_path", "directory", "dir", "folder"];
const pick = (a: any, keys: string[]) => keys.map((k) => a[k]).find((v) => v !== undefined && v !== null);
const str = (v: unknown): string | undefined =>
  v === undefined || v === null
    ? undefined
    : typeof v === "string"
      ? v
      : Array.isArray(v) && v.every((x) => typeof x === "string")
        ? v.join("\n")
        : typeof v === "object"
          ? JSON.stringify(v, null, 2)
          : String(v);
const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== "" && v !== null ? Math.floor(Number(v)) : undefined);
const yes = (v: unknown) => v === true || /^(true|yes|1)$/i.test(String(v));
/** Values under the names that this harness uses. */
export function clean(tool: string, a: any): Record<string, any> {
  if (typeof a === "string") {
    // Broken JSON, or just the one value that matters.
    if (/^\s*[{[]/.test(a)) throw new Wrong("The arguments are not valid JSON. Send them again.");
    a = { [tool === "run_command" ? "command" : tool === "search_files" ? "pattern" : "path"]: a };
  }
  a = a && typeof a === "object" && !Array.isArray(a) ? a : {};
  const need = (v: string | undefined, name: string) => {
      if (v === undefined) throw new Wrong(`${tool} needs "${name}".`);
      return v;
    },
    path = str(pick(a, PATHS));
  switch (tool) {
    case "run_command": {
      const t = num(pick(a, ["timeout_seconds", "timeout"]));
      return {
        command: need(
          Array.isArray(a.command) ? a.command.join(" ") : str(pick(a, ["command", "cmd", "script", "code", "input"])),
          "command",
        ),
        timeout: t && t > 0 ? Math.min(1800, t > 5000 ? Math.ceil(t / 1000) : t) : 120,
        free: yes(pick(a, ["outside_sandbox", "unsandboxed", "no_sandbox"])),
      };
    }
    case "read_file":
      return {
        path: need(path, "path"),
        offset: num(pick(a, ["offset", "start_line", "line", "from", "start"])),
        limit: num(pick(a, ["limit", "max_lines", "lines", "count"])),
      };
    case "write_file":
      return { path: need(path, "path"), content: need(str(pick(a, ["content", "contents", "text", "data", "body"])), "content") };
    case "edit_file":
      return {
        path: need(path, "path"),
        old: need(str(pick(a, ["old_string", "old_str", "old_text", "oldText", "oldString", "search", "find", "old"])), "old_string"),
        new: need(
          str(pick(a, ["new_string", "new_str", "new_text", "newText", "newString", "replacement", "replace", "new"])),
          "new_string",
        ),
        all: yes(pick(a, ["replace_all", "replaceAll", "all"])),
      };
    case "list_files":
      return { path: path || ".", pattern: str(pick(a, ["pattern", "glob", "query", "name"])) || undefined };
    default:
      return {
        pattern: need(str(pick(a, ["pattern", "query", "regex", "text", "search"])), "pattern"),
        path: path || ".",
        include: str(pick(a, ["include", "glob", "file_pattern"])) || undefined,
      };
  }
}

// ---------------------------------------------------------------- what a call would do
const mark = (b: Uint8Array | string) => Bun.hash(typeof b === "string" ? Buffer.from(b) : b).toString(36);
const where = (p: Place, path: string) => (path === "~" ? HOME : path.startsWith("~/") ? join(HOME, path.slice(2)) : resolve(p.cwd, path));
const inside = (path: string, root: string) => path === root || path.startsWith(root.endsWith("/") ? root : root + "/");
/** The path as the model and the owner should see it. */
const short = (p: Pick<Place, "cwd">, real: string) =>
  real === p.cwd ? "." : inside(real, p.cwd) ? real.slice(p.cwd.length + 1) : tilde(real);
const open = (p: Place) => [p.cwd, ...p.dirs];
/** Whether a folder of the task lies in a closed place itself, as the working copies in Baton's own folder do. */
export const own = (dirs: string[]) => dirs.filter((d) => secret(d));
async function locate(p: Place, path: string) {
  const real = await p.exec.real(where(p, path));
  if (p.confined && !inside(real, p.cwd))
    throw new Wrong("In a private session you may only use files inside your temporary working folder.");
  if (closed(p)(real)) throw new Wrong(`${path} is closed: logins and private records are there.`);
  return real;
}
const closed = (p: Place) => (path: string) => secret(path, own(open(p)));
/** Right before something is done: a link may have been put in the way since the path was looked at, or since the owner was asked. */
async function still(p: Place, path: string, real: string) {
  if ((await locate(p, path)) !== real) throw new Wrong(`${path} leads somewhere else than before. Try again.`);
}
const lines = (s: string) => (s === "" ? [] : s.replace(/\n$/, "").split("\n"));
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** One line for a call, before anything is known about the files. */
export function viewOf(tool: string, a: Record<string, any>, cwd: string): ToolView {
  const at = (path: string) => (path === "." || path === cwd ? `${basename(cwd)}/` : tilde(path));
  switch (tool) {
    case "run_command":
      return describeTool("bash", a);
    case "read_file":
      return { kind: "read", title: at(a.path), detail: a.offset > 1 ? `from line ${a.offset}` : undefined };
    case "write_file":
      return { kind: "write", title: at(a.path) };
    case "edit_file":
      return { kind: "edit", title: at(a.path) };
    default:
      return { kind: "search", title: a.pattern || at(a.path), detail: a.pattern ? at(a.path) : undefined };
  }
}
export async function prepare(p: Place, name: string, a: Record<string, any>): Promise<Step> {
  switch (name) {
    case "read_file": {
      const path = await locate(p, a.path);
      return {
        kind: "look",
        view: viewOf(name, a, p.cwd),
        go: async () => {
          await still(p, a.path, path);
          const s = await p.exec.stat(path);
          if (!s) throw new Wrong(`${a.path} does not exist.${await near(p, path)}`);
          if (s.dir) return { ok: true, text: `${a.path} is a folder:\n${await listing(p, path)}` };
          return { ok: true, text: await part(p, path, a.path, s.size, a.offset, a.limit) };
        },
      };
    }
    case "list_files": {
      const path = await locate(p, a.path);
      return {
        kind: "look",
        view: viewOf(name, a, p.cwd),
        go: async () => {
          await still(p, a.path, path);
          const s = await p.exec.stat(path);
          if (!s?.dir) throw new Wrong(`${a.path} is not a folder.`);
          return { ok: true, text: await listing(p, path, a.pattern) };
        },
      };
    }
    case "search_files": {
      const path = await locate(p, a.path);
      return {
        kind: "look",
        view: viewOf(name, a, p.cwd),
        go: async ({ signal }) => {
          await still(p, a.path, path);
          const s = await p.exec.stat(path);
          if (!s) throw new Wrong(`${a.path} does not exist.`);
          const grep = (how: string) =>
              p.exec.run(
                `grep -${s.dir ? "r" : ""}nIH${how} ${[...DULL].map((d) => `--exclude-dir=${quote(d)}`).join(" ")} ${a.include ? `--include=${quote(a.include)}` : ""} -e ${quote(a.pattern)} -- ${s.dir ? "." : quote(basename(path))}`,
                { cwd: s.dir ? path : resolve(path, ".."), box: { write: [], open: own(open(p)) }, timeout: 30_000, max: 400_000, signal },
              ),
            // What models write are patterns like "\\d+", which only the grep of a Mac takes with -E.
            r = await grep(LINUX ? "P" : "E"),
            all = r.code > 1 && !/^\.?\/?[^:\n]+:\d+:/.test(r.out) ? await grep("F") : r, // not a pattern after all: taken as it is
            l = lines(all.out)
              .filter((x) => /:\d+:/.test(x))
              .map((x) => clip(x.replace(/^\.\//, ""), 300));
          if (!l.length && all.timedOut) throw new Wrong("The search took too long. Search in a smaller folder.");
          // grep itself ends with 2 at most, also when it may not open some of the files. This is the sandbox, or the shell.
          if (!l.length && all.code > 2)
            throw new Wrong(`The search could not run: ${clip(all.out.trim(), 200) || `exit code ${all.code}`}`);
          if (!l.length) return { ok: true, text: `No text matches.${s.dir ? await alike(p, path, a.pattern) : ""}` };
          const most = fit(l, Math.min(200, l.length), p.max);
          return {
            ok: true,
            text: most.join("\n") + (most.length < l.length ? `\n[${l.length - most.length} more, narrow the search]` : ""),
          };
        },
      };
    }
    case "write_file": {
      const path = await locate(p, a.path),
        s = await p.exec.stat(path);
      if (s?.dir) throw new Wrong(`${a.path} is a folder.`);
      const before = s ? await present(p, path, a.path, s.size) : "",
        had = p.seen.get(path);
      if (before && !(had?.to === Infinity && had.mark === mark(before)))
        throw new Wrong(
          had?.mark === mark(before)
            ? `${a.path} exists already, and you have seen only a part of it. Read all of it first, or change it with edit_file.`
            : `${a.path} exists already${had ? " and has changed since you read it" : ""}. Read it first. Then change it with edit_file, or call write_file again.`,
        );
      // A model does not see the mark at the beginning that some programs need, so it cannot want it gone.
      const after = before.startsWith(BOM) && !a.content.startsWith(BOM) ? BOM + a.content : a.content;
      if (before === after && s) throw new Wrong(`${a.path} has exactly this content already.`);
      return change(p, "write", path, a.path, before, after, !s);
    }
    case "edit_file": {
      const path = await locate(p, a.path),
        s = await p.exec.stat(path);
      if (!s) throw new Wrong(`${a.path} does not exist.${await near(p, path)} Use write_file to create it.`);
      if (s.dir) throw new Wrong(`${a.path} is a folder.`);
      const before = await present(p, path, a.path, s.size);
      return change(p, "edit", path, a.path, before, replaced(before, a.old, a.new, a.all, a.path), false);
    }
    default: {
      return {
        kind: "run",
        view: viewOf(name, a, p.cwd),
        command: a.command,
        free: a.free,
        go: async ({ signal, box }) => {
          const r = await p.exec.run(a.command, { cwd: p.cwd, box, timeout: a.timeout * 1000, max: p.max, signal }),
            out = r.out.trimEnd();
          return {
            ran: r,
            ok: r.code === 0,
            text: [
              out || (r.code ? "" : "(no output)"),
              r.timedOut ? `[stopped after ${a.timeout} seconds]` : r.code ? `[exit code ${r.code}]` : "",
              r.left ? "[something it started is still running; it ends with your turn]" : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        },
      };
    }
  }
}
const BOM = "\ufeff";
/** Before a file is loaded at all. */
const small = (size: number, name: string) => {
  if (size > 20_000_000) throw new Wrong(`${name} is too large (${Math.round(size / 1e6)} MB). Use search_files or a command.`);
};
const isText = (b: Uint8Array, name: string) => {
  if (b.subarray(0, 8000).includes(0)) throw new Wrong(`${name} is not a text file.`);
};
/** The text of a file that is going to be written back: nothing of it may be lost, so it is read exactly or not at all. */
async function present(p: Place, path: string, name: string, size: number): Promise<string> {
  small(size, name);
  const b = await p.exec.read(path);
  isText(b, name);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b);
  } catch {
    throw new Wrong(`${name} is not in UTF-8, so changing it here would damage its special characters. Convert it with a command first.`);
  }
}
/** As many lines as may be shown. */
function fit(l: string[], most: number, max: number): string[] {
  let n = 0,
    size = 0;
  while (n < most && size + l[n].length < max) size += l[n++].length + 1;
  return l.slice(0, Math.max(1, n));
}
async function part(p: Place, path: string, name: string, size: number, offset = 1, limit?: number): Promise<string> {
  small(size, name);
  const b = await p.exec.read(path);
  isText(b, name);
  const all = new TextDecoder().decode(b).split("\n");
  if (all.length > 1 && all.at(-1) === "") all.pop();
  if (!b.length) return `[${name} is empty]`;
  const from = Math.max(1, offset < 0 ? all.length + offset + 1 : offset);
  if (from > all.length) throw new Wrong(`${name} has only ${all.length} lines.`);
  const l = fit(
      all.slice(from - 1).map((x) => clip(x, 2000)),
      Math.min(limit && limit > 0 ? limit : 2000, all.length - from + 1),
      p.max,
    ),
    to = from + l.length - 1,
    m = mark(b),
    had = p.seen.get(path),
    known = had?.mark === m ? had.to : 0,
    upTo = from <= known + 1 && all.slice(from - 1, to).every((x) => x.length <= 2000) ? Math.max(known, to) : known;
  p.seen.set(path, { mark: m, to: upTo >= all.length ? Infinity : upTo });
  return from === 1 && to === all.length
    ? l.join("\n")
    : `[lines ${from} to ${to} of ${all.length}]\n${l.join("\n")}${to < all.length ? `\n[continue with offset ${to + 1}]` : ""}`;
}
async function listing(p: Place, path: string, pattern?: string): Promise<string> {
  const all = await p.exec.list(path, { deep: !!pattern, max: pattern ? 20_000 : 1000, skip: closed(p) }),
    glob = pattern ? new Bun.Glob(/[\\/]/.test(pattern) ? pattern.replace(/^\.?\//, "") : `**/${pattern}`) : null,
    l = all.filter((e) => (glob ? glob.match(e.path) : true)).map((e) => (e.dir ? `${e.path}/` : e.path));
  if (!l.length) return pattern ? "No file has such a name." : "(empty folder)";
  const some = fit(l, Math.min(400, l.length), p.max);
  return some.join("\n") + (some.length < l.length ? `\n[${l.length - some.length} more]` : "");
}
/** Small models also look for files this way. */
async function alike(p: Place, path: string, pattern: string): Promise<string> {
  const w = pattern.toLowerCase(),
    l = w.length < 3 ? [] : await p.exec.list(path, { deep: true, max: 5000, skip: closed(p) }).catch(() => []),
    hit = l.filter((e) => e.path.toLowerCase().includes(w)).slice(0, 5);
  return hit.length ? ` Files with such a name: ${hit.map((e) => e.path).join(", ")}` : "";
}
/** A file of the same name nearby: small models often lose a folder on the way. */
async function near(p: Place, path: string): Promise<string> {
  const l = await p.exec.list(p.cwd, { deep: true, max: 5000, skip: closed(p) }).catch(() => []),
    hit = l.filter((e) => basename(e.path).toLowerCase() === basename(path).toLowerCase()).slice(0, 3);
  return hit.length ? ` Did you mean ${hit.map((e) => e.path).join(" or ")}?` : "";
}
/** The new text of a file, or words about why the piece was not found. */
export function replaced(before: string, from: string, to: string, all: boolean, name: string): string {
  if (!from) throw new Wrong("old_string is empty. Copy the piece that should be replaced from the file.");
  if (from === to) throw new Wrong("old_string and new_string are the same.");
  const windows = before.includes("\r\n") && !from.includes("\r"),
    ends = () => {
      // The file has Windows line ends, which a model does not see.
      from = from.replace(/\n/g, "\r\n");
      to = to.replace(/\r?\n/g, "\r\n");
    };
  if (windows && !/(^|[^\r])\n/.test(before)) ends(); // everywhere, so also what is new gets them
  let n = before.split(from).length - 1;
  if (!n && windows && !from.includes("\r")) {
    ends();
    n = before.split(from).length - 1;
  }
  if (!n) {
    // Blanks at the ends of lines are not seen either. Only when there is one such place and no doubt.
    const f = lines(from).map((x) => x.trimEnd()),
      b = before.split("\n"),
      at = b.flatMap((_, i) => (f.every((x, k) => b[i + k]?.trimEnd() === x) ? [i] : []));
    if (at.length === 1 && f.some(Boolean)) {
      // Whole lines are replaced: by nothing when there is nothing new, and with the line ends that are there.
      const old = b.slice(at[0], at[0] + f.length),
        fresh = to === "" ? [] : to.replace(/\r?\n$/, "").split(/\r?\n/),
        cr = (x: string | undefined) => (x?.endsWith("\r") ? "\r" : "");
      return [
        ...b.slice(0, at[0]),
        ...fresh.map((x, i) => x + cr(i < fresh.length - 1 ? old[0] : old.at(-1))),
        ...b.slice(at[0] + f.length),
      ].join("\n");
    }
    throw new Wrong(`old_string is not in ${name}.${like(b, f)}`);
  }
  if (n > 1 && !all) throw new Wrong(`old_string is ${n} times in ${name}. Add lines around it, or set replace_all.`);
  return all ? before.split(from).join(to) : before.replace(from, () => to);
}
/** The place that looks most like what was asked for. */
function like(b: string[], f: string[]): string {
  const first = f.find((x) => x.trim())?.trim();
  if (!first) return "";
  const i = b.findIndex((x) => x.trim() === first),
    j = i >= 0 ? i : b.findIndex((x) => x.includes(first.slice(0, 40)));
  return j < 0
    ? " Read the file again."
    : ` Lines ${j + 1} to ${Math.min(b.length, j + f.length)} are:\n${b.slice(j, j + Math.min(12, f.length)).join("\n")}`;
}
function change(p: Place, how: "write" | "edit", path: string, name: string, before: string, after: string, fresh: boolean): Step {
  const out = !inside(path, p.cwd),
    risky = !out && trap(path.slice(p.cwd.length));
  return {
    kind: "edit",
    view: { kind: how, title: out ? tilde(path) : short(p, path) },
    path,
    files: [diff(path, before, after, 600)],
    whole: [diff(path, before, after)],
    outside: out ? "Outside the working folder" : risky ? "Other programs run what is written here" : undefined,
    go: async () => {
      // The owner may have taken a while to answer. What was shown is what is written, or nothing.
      const s = await p.exec.stat(path),
        now = s ? await present(p, path, name, s.size) : "",
        had = p.seen.get(path);
      if (now !== before || !s !== fresh) throw new Wrong(`${name} has changed meanwhile. Read it again.`);
      await still(p, name, path);
      await p.exec.write(path, after);
      // After an edit it knows the whole file only when it did before.
      if (how === "write" || (had?.to === Infinity && had.mark === mark(before))) p.seen.set(path, { mark: mark(after), to: Infinity });
      else p.seen.delete(path);
      const n = lines(after).length,
        text = fresh
          ? `Created, ${n} lines.`
          : how === "edit"
            ? "Changed."
            : `Replaced. It had ${lines(before).length} lines, now it has ${n}.`;
      return { ok: true, text: `${short(p, path)}: ${text}` };
    },
  };
}
/** The differences with three lines around each. `max`: what the transcript keeps; the owner's card shows everything. */
export function diff(path: string, before: string, after: string, max = Infinity): DiffFile {
  const d = makeDiff(path, before, after, 1, true),
    [head, ...l] = d.diff.split("\n"),
    m = /^@@ -(\d+) \+(\d+) @@$/.exec(head);
  if (!m) return d;
  let a = +m[1],
    b = +m[2];
  const out = [head];
  for (let i = 0; i < l.length;) {
    let n = i;
    while (n < l.length && l[n][0] === " ") n++;
    const same = n - i;
    if (same > 8 && i > 0 && n < l.length) {
      out.push(...l.slice(i, i + 3), `@@ -${a + same - 3} +${b + same - 3} @@`, ...l.slice(n - 3, n));
      a += same;
      b += same;
      i = n;
      continue;
    }
    out.push(l[i]);
    if (l[i][0] !== "+") a++;
    if (l[i][0] !== "-") b++;
    i++;
  }
  return {
    ...d,
    diff: (out.length > max ? [...out.slice(0, max), `⋯ ${out.length - max} more lines`] : out)
      .map((x) => (max < Infinity && x.length > 600 ? x.slice(0, 600) + "…" : x))
      .join("\n"),
  };
}
/** Whether a command failed at the fence, and at what. */
export function fenced(r: Ran): string | null {
  if (!r.code || r.timedOut) return null;
  const l = lines(r.out).filter((x) =>
    /operation not permitted|permission denied|read-only file system|sandbox_apply|could ?n.t (resolve|connect)|could not (resolve|connect)|failed to connect|connection refused|network is unreachable|no route to host|nodename nor servname|name resolution|getaddrinfo|\bE(NOTFOUND|CONNREFUSED|PERM|ACCES)\b|unable to connect|no internet/i.test(
      x,
    ),
  );
  // Some programs draw their progress in front of the message.
  return l.length
    ? clip(
        l
          .at(-1)!
          .replace(/^[\s\d:.%-]+(?=[A-Za-z/])/, "")
          .trim(),
        200,
      )
    : null;
}
