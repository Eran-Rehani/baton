// What a shell line really runs. Reads a line the way a shell does, as far as that is needed to tell a command from a text in which its name
// stands: quotes, comments, substitutions, here-documents, and the programs that run another command, here or on another machine. It is for a
// guard rail that helps agents to keep to the owner's rules. It is no wall: a script that is started by its name is not looked into.

/** One command: its words without their quotes, and what the line itself gives it to read. */
interface Cmd {
  words: string[];
  input: string;
  /** What prints into it, on the left of a pipe. */ from?: Cmd;
}
/** The commands of a line in their order, and the lines inside it: $(…), `…`, <(…). */
export function commands(s: string): { cmds: Cmd[]; inner: string[] } {
  const cmds: Cmd[] = [],
    inner: string[] = [],
    /** Here-documents that begin with the next line. */ due: { cmd: Cmd; end: string; tabs: boolean }[] = [];
  let cmd: Cmd = { words: [], input: "" },
    word: string | null = null,
    /** What the next word is, when it is no part of the command. */ to: "" | "file" | "text" | "here" | "here-" = "",
    i = 0;
  const add = (t: string) => void (word = (word ?? "") + t),
    ends = () => {
      if (word === null) return;
      if (to === "text") cmd.input += word + "\n";
      else if (to === "here" || to === "here-") due.push({ cmd, end: word, tabs: to === "here-" });
      else if (!to) cmd.words.push(word);
      to = "";
      word = null;
    },
    next = (pipe = false) => {
      ends();
      if (cmd.words.length) cmds.push(cmd);
      cmd = { words: [], input: "", ...(pipe && cmd.words.length ? { from: cmd } : {}) };
    },
    /** From an opening bracket to the one that closes it; `i` stands behind it afterwards. */
    bracket = (): string => {
      const from = ++i,
        docs: string[] = [];
      for (let deep = 1, q = ""; i < s.length; i++) {
        const c = s[i],
          doc = !q && c === "<" && s[i - 1] !== "<" && /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(s.slice(i, i + 80));
        if (doc) {
          docs.push(doc[2]);
          i += doc[0].length - 1;
        } else if (c === "\n" && docs.length && !q) {
          // The text of a here-document has quotes and brackets of its own, which mean nothing here.
          for (const end of docs.splice(0))
            for (let line = ""; i < s.length && line !== end;) {
              const z = s.indexOf("\n", i + 1);
              line = s.slice(i + 1, z < 0 ? undefined : z).trim();
              i = z < 0 ? s.length : z;
            }
          i--;
        } else if (c === "\\") i++;
        else if (q) q = c === q ? "" : q;
        else if (c === "'" || c === '"') q = c;
        else if (c === "(") deep++;
        else if (c === ")" && !--deep) break;
      }
      return s.slice(from, i++);
    },
    /** $(…) and `…`, also between double quotes. True when there was one. */
    inside = (): boolean => {
      if (s[i] === "$" && s[i + 1] === "(") {
        i++;
        const t = bracket();
        if (!t.startsWith("(")) inner.push(t); // $((…)) only counts
      } else if (s[i] === "`") {
        const z = s.indexOf("`", i + 1);
        inner.push(s.slice(i + 1, z < 0 ? undefined : z));
        i = z < 0 ? s.length : z + 1;
      } else return false;
      add("$()");
      return true;
    };
  while (i < s.length) {
    const c = s[i];
    if (c === "\\") {
      if (s[i + 1] !== "\n") add(s[i + 1] ?? "");
      i += 2;
    } else if (c === "'") {
      const z = s.indexOf("'", i + 1);
      add(s.slice(i + 1, z < 0 ? undefined : z));
      i = z < 0 ? s.length : z + 1;
    } else if (c === '"') {
      add("");
      for (i++; i < s.length && s[i] !== '"';)
        if (s[i] === "\\") {
          add(/["\\$`]/.test(s[i + 1] || "") ? s[i + 1] : s.slice(i, i + 2));
          i += 2;
        } else if (!inside()) add(s[i++]);
      i++;
    } else if (inside()) continue;
    else if (c === "#" && word === null) while (i < s.length && s[i] !== "\n") i++;
    else if (c === "\n") {
      next();
      i++;
      for (const h of due.splice(0))
        while (i < s.length) {
          const z = s.indexOf("\n", i),
            line = s.slice(i, z < 0 ? undefined : z);
          i = z < 0 ? s.length : z + 1;
          if ((h.tabs ? line.replace(/^\t+/, "") : line) === h.end) break;
          h.cmd.input += line + "\n";
        }
    } else if (/\s/.test(c)) {
      ends();
      i++;
    } else if ((c === "<" || c === ">") && s[i + 1] === "(") {
      i++;
      inner.push(bracket());
      add("()");
    } else if (c === "<" || c === ">" || (c === "&" && s[i + 1] === ">")) {
      if (word !== null && /^\d+$/.test(word)) word = null; // the 2 of "2>"
      ends();
      const op = /^(<<<|<<-|<<|&>>|&>|<&|>&|>>|>\||<>|<|>)/.exec(s.slice(i, i + 3))![0];
      to = op === "<<<" ? "text" : op === "<<-" ? "here-" : op === "<<" ? "here" : "file";
      i += op.length;
    } else if (c === "(" && /^\w+\+?=$/.test(word || "")) {
      inner.push(...commands(bracket()).inner); // a list of words: x=(a b)
      add("()");
    } else if (";|&()".includes(c)) {
      next(c === "|" && s[i + 1] !== "|");
      i++;
    } else {
      add(c);
      i++;
    }
  }
  next();
  return { cmds, inner };
}

/** Words of the shell itself, after which a command follows. */
const BEFORE = new Set("if then elif else do while until ! { exec command builtin nohup setsid".split(" "));
/** Programs that run the command behind their own options, and those options that take a word with them. */
const WRAPS: Record<string, string> = {
  sudo: "ugpCThR",
  env: "uCS",
  nice: "n",
  ionice: "cnp",
  timeout: "sk",
  stdbuf: "ioe",
  xargs: "InPLdsEa",
  watch: "n",
  caffeinate: "tw",
  time: "fo",
  parallel: "jNSa",
};
/** The part of tmux that starts something or types it, and the options in it that take a word with them. */
const TMUX = /^(send-keys|send|new-session|new|new-window|neww|split-window|splitw|respawn-pane|respawnp)$/;
/** What a command is known to print, because it stands in the line. */
const prints = (c: Cmd): string => {
  const name = (c.words[0] || "").replace(/^.*\//, "");
  return /^(echo|printf)$/.test(name) ? c.words.slice(1).join(" ") + "\n" : /^(cat|tee|envsubst)$/.test(name) ? reads(c) : "";
};
const reads = (c: Cmd): string => (c.from ? prints(c.from) : "") + c.input;
/** The first word behind the options. */
const behind = (l: string[], take: string): string[] => {
  let i = 1;
  while (l[i]?.startsWith("-")) {
    if (l[i] === "--") return l.slice(i + 1);
    i += /^-\w$/.test(l[i]) && take.includes(l[i][1]) ? 2 : 1;
  }
  return l.slice(i);
};
/**
 * Looks for a command that `match` knows, through everything that runs another one. It gets the name of the program and its words, and gives
 * back what it has found.
 */
export function runs(
  line: string,
  match: (name: string, args: string[]) => string | undefined,
  deep = 0,
  /** What its first command gets to read. */ given = "",
): string | undefined {
  if (deep > 8) return;
  const { cmds, inner } = commands(line),
    sub = (t: string, input = "") => (t.trim() ? runs(t, match, deep + 1, input) : undefined),
    of = (words: string[], input: string): string | undefined => {
      let l = words;
      for (;;) {
        const name = l[0]?.replace(/^.*\//, "");
        if (!name) return;
        if (/^\w+\+?=/.test(l[0]) || BEFORE.has(name)) l = l.slice(1);
        else if (name in WRAPS) {
          l = behind(l, WRAPS[name]);
          while (name === "timeout" && /^[\d.]+[smhd]?$/.test(l[0] || "")) l = l.slice(1);
        } else break;
      }
      const name = l[0].replace(/^.*\//, ""),
        hit = match(name, l.slice(1));
      if (hit) return hit;
      if (name === "ssh") {
        const T = "BbcDEeFIiJLlmOopQRSWw",
          rest = behind(behind(l, T), T); // the first word is the machine; options may stand on both sides of it
        return rest.length ? sub(rest.join(" "), input) : sub(input);
      }
      if (/^(ba|z|da|k)?sh$/.test(name)) {
        const c = l.findIndex((x) => /^-\w*c$/.test(x));
        return c > 0 ? sub(l[c + 1] || "") : l.slice(1).every((x) => x.startsWith("-")) ? sub(input) : undefined;
      }
      if (/^wsl(\.exe)?$/.test(name)) {
        const rest = l.slice(1);
        while (/^-/.test(rest[0] || "")) if (/^(-d|-u|--distribution|--user|--cd)$/.test(rest.shift()!)) rest.shift();
        return of(rest, input);
      }
      if (name === "eval") return sub(l.slice(1).join(" "));
      if (name === "find") {
        const e = l.findIndex((x) => /^-(exec|ok)(dir)?$/.test(x));
        return e > 0 ? of(l.slice(e + 1), "") : undefined;
      }
      // What is typed into, or started in, a terminal that goes on.
      if (name === "tmux") {
        const k = l.findIndex((x) => TMUX.test(x)),
          rest = k < 0 ? [] : behind(l.slice(k), "tncsFxye");
        return /^send/.test(l[k] || "") ? rest.map((x) => sub(x)).find((x) => x) : sub(rest.join(" "));
      }
      if (name === "screen") {
        const k = l.indexOf("stuff");
        return k > 0 ? sub(l[k + 1] || "") : sub(behind(l, "SpTtcehs").join(" "));
      }
      // A program written into the line: the words in its quotes are what it can start.
      if (/^(python[\d.]*|perl|ruby|node)$/.test(name)) {
        const k = l.findIndex((x) => /^-(c|e)$/.test(x));
        return k > 0 ? [...(l[k + 1] || "").matchAll(/(["'])(.*?)\1/g)].map((m) => sub(m[2])).find((x) => x) : undefined;
      }
    };
  if (cmds[0]) cmds[0].input += given;
  for (const x of inner) {
    const y = sub(x);
    if (y) return y;
  }
  for (const c of cmds) {
    const y = of(c.words, reads(c));
    if (y) return y;
  }
}
