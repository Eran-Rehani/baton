// What things are called on Linux. The sources speak of a Mac, of Finder and of ⌘K. The build for Linux changes these words in the texts of the
// program: in strings, templates and JSX. Names, comments and patterns stay, and so does everything that a person or an agent has written, because
// that is not in the sources. So nobody has to think of Linux while writing a text, and nothing has to be merged.
//   bun scripts/linux/words.ts            lists every text that changes, as it will be read
//   bun scripts/linux/words.ts --left     lists the texts that still name something of a Mac
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BunPlugin } from "bun";
import ts from "typescript";

/** Shortcuts that are others here, because the desktop uses the plain translation itself, or because every program on Linux has this one. The keys
 * are heard in ui/main.tsx; docs/LINUX.md lists them. */
const KEYS: Record<string, string> = {
  "⌃⌘S": "F9",
  "⌃⌘F": "F11",
  "⌃⌘↓": "Alt+↓",
  "⌃⌘↑": "Alt+↑",
  "⌥⌘↓": "Ctrl+PgDn",
  "⌥⌘↑": "Ctrl+PgUp",
  "⌘[": "Alt+←",
  "⌘]": "Alt+→",
};
const MODS: [string, string][] = [
  ["⌃", "Ctrl"],
  ["⌘", "Ctrl"],
  ["⌥", "Alt"],
  ["⇧", "Shift"],
];
const key = (all: string, mods: string, rest: string) =>
  KEYS[all] ??
  [...new Set(MODS.filter(([m]) => mods.includes(m)).map(([, n]) => n)), ...(rest ? [rest === "⏎" ? "Enter" : rest] : [])].join("+");

/** In this order: the longer ones first. */
const WORDS: [RegExp, string][] = [
  [/System Settings › Privacy & Security › \w+/g, "your desktop's settings"],
  [/System Settings(?: › [A-Z][\w &]+)*/g, "your desktop's settings"],
  [/\b([Tt])he Mac's keychain/g, "$1he keyring"],
  [/\bmacOS keychain\b/gi, "keyring"],
  [/\bKeychain\b/g, "keyring"],
  [/\bkeychain\b/g, "keyring"],
  [/\bIn Finder\b/g, "In the file manager"],
  [/\bFinder\b/g, "the file manager"],
  [/\bin the menu bar\b/g, "in the top bar"],
  [/\bThe menu bar\b/g, "The top bar"],
  [/\bmenu bar\b/g, "top bar"],
  [/\bin Terminal\b/g, "in a terminal"],
  [/\bIn Terminal\b/g, "In a terminal"],
  [/\bTerminal\.app\b/g, "the terminal"],
  [/\b(open|Open) Terminal\b/g, "$1 a terminal"],
  [/\bMacBook\b/g, "computer"],
  [/\bthe (?:other )?Mac mini\b/g, "the other computer"],
  [/\bMac mini\b/g, "computer that is always on"],
  [/\bMacs\b/g, "computers"],
  [/\bMac\b/g, "computer"],
  [/\bmacOS\b/g, "The system"],
  [/~\/Library\/Application Support\/Baton/g, "~/.local/share/baton"],
];
/** A text as it reads on Linux. */
export function linux(s: string): string {
  // One key follows the signs, or a name; without either the sign stands for the key itself, as in "⌥-click".
  s = s.replace(/([⌃⌥⇧⌘]+)(Space|[A-Z0-9](?![a-z])|[.,/\\'`[\]↓↑←→⏎])?/gu, (all, mods, rest) => key(all, mods, rest || ""));
  for (const [a, b] of WORDS) s = s.replace(a, b);
  return s;
}
/** "The system" in the middle of a sentence is small. */
const small = (s: string) => s.replace(/(?<=[\p{L}\d,;:)] )The system\b/gu, "the system");

interface Change {
  line: number;
  was: string;
  is: string;
}
/** Here a Mac is meant, and no other computer: its name in a list, and what is to be done on one. */
const MEANT = /^["'`]Mac["'`]$|Remote Login under Sharing/;
/** The same for a source file. Only texts change; an import names a file and is none. */
export function texts(code: string, file: string): { code: string; changes: Change[] } {
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS),
    changes: (Change & { from: number; to: number })[] = [];
  const see = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isTypeNode(n)) return;
    if (
      ts.isStringLiteral(n) ||
      ts.isNoSubstitutionTemplateLiteral(n) ||
      ts.isTemplateHead(n) ||
      ts.isTemplateMiddle(n) ||
      ts.isTemplateTail(n) ||
      ts.isJsxText(n)
    ) {
      const from = ts.isJsxText(n) ? n.pos : n.getStart(src),
        was = code.slice(from, n.end),
        is = MEANT.test(was) ? was : small(linux(was));
      if (is !== was) changes.push({ from, to: n.end, was, is, line: src.getLineAndCharacterOfPosition(from).line + 1 });
    }
    ts.forEachChild(n, see);
  };
  see(src);
  let out = code;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.is + out.slice(c.to);
  return { code: out, changes };
}
/** Parts that never run on Linux, or that name a Mac because they mean one. */
const REAL = /(^|\/)(ui\/RemoteHost\.tsx|core\/(host-cli|standby|desktop|os|updates|local\/sandbox)\.ts|core\/machines\/probe\.ts)$/;
export const words: BunPlugin = {
  name: "words for Linux",
  setup(build) {
    build.onLoad({ filter: /\/(core|ui)\/.*\.tsx?$/ }, async ({ path }) => {
      const code = await Bun.file(path).text(),
        loader = /x$/.test(path) ? "tsx" : "ts";
      return { contents: REAL.test(path) ? code : texts(code, path).code, loader };
    });
    // The guide that Baton shows, with what is different here in front.
    build.onLoad({ filter: /\/docs\/(USER_GUIDE|SECURITY)\.md$/ }, async ({ path }) => {
      const s = small(linux(await Bun.file(path).text())),
        more = path.endsWith("USER_GUIDE.md") ? await Bun.file(join(path, "../LINUX.md")).text() : "";
      return { contents: more ? s.replace(/\n(?=## )/, `\n${more.replace(/^# .*\n/, "").trim()}\n\n`) : s, loader: "text" };
    });
  },
};

if (import.meta.main) {
  const left = process.argv.includes("--left"),
    root = join(import.meta.dir, "../..");
  for (const f of new Bun.Glob("{core,ui}/**/*.{ts,tsx}").scanSync(root)) {
    if (REAL.test("/" + f)) continue;
    const { code, changes } = texts(readFileSync(join(root, f), "utf8"), f);
    if (!left) for (const c of changes) console.log(`${f}:${c.line}: ${c.is.replace(/\s+/g, " ").trim()}`);
    else
      for (const c of texts(code.replace(/\b(iCloud|Dock|launchd|osascript|TCC|Sharing|Spotlight|Preview|Homebrew)\b/g, "Mac $1"), f)
        .changes)
        console.log(`${f}:${c.line}: ${c.was.replace(/\s+/g, " ").trim().slice(0, 160)}`);
  }
}
