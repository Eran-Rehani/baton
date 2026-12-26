// Claude Code on another of the owner's machines. The program runs there, in a folder of that machine, with the login it has there; Baton talks
// to it through the owner's SSH as if it ran here. Nothing is installed or signed in by Baton: both happen in a terminal, by the owner's hand.
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accounts, accountEnv } from "../config.ts";
import { safeName } from "../files.ts";
import type { Account, Access, Img } from "../types.ts";
import { DATA, HOME, agentEnv, ensureDir, run, which } from "../util.ts";
import { isClosed } from "./probe.ts";
import { alias, b64, open, options, reach } from "./ssh.ts";
import type { Place } from "./types.ts";

const SSH = () => process.env.BATON_SSH || "/usr/bin/ssh";
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** Can agents work on this kind of machine at all? On the PC they work in its Linux. */
export const takes = (p: Place) => !!p.ssh?.length && (p.kind !== "windows" || !!p.wsl?.length);
/** Starts a script on the machine and leaves its input and output to whoever has started it. The script travels as Base64. */
export function command(p: Place, script: string): string[] {
  const s = `exec bash <(echo ${b64(script)} | base64 -d)`;
  return [SSH(), ...options(p), alias(p), p.kind === "windows" ? `wsl.exe -d ${p.wsl![0]} -e bash -lc "${s}"` : `bash -lc '${s}'`];
}
/** A script with an answer. */
export async function there(
  p: Place,
  script: string,
  o: { timeout?: number; max?: number } = {},
): Promise<{ ok: boolean; out: string; why: string }> {
  if (!(await open(p))) return { ok: false, out: "", why: `${p.name} waits for your login` };
  await reach(p);
  const go = () => run(command(p, script), { timeout: o.timeout ?? 20_000, max: o.max ?? 4_000_000 });
  let r = await go();
  // At another place the machine may answer under its other address.
  if (r.code === 255 && p.ssh!.length > 1) {
    await reach(p, true);
    r = await go();
  }
  return {
    ok: r.code === 0,
    out: r.out,
    why: r.timedOut || r.code === 255 ? `${p.name} is not reachable` : r.err.trim().split("\n").at(-1) || "",
  };
}
/** Where Claude Code lies, also when the login shell does not say so. (HOMEBREW_BIN: tests must never find the real one of this Mac.) */
const PATHS = `export PATH="$HOME/.local/bin:$HOME/.claude/local:\${HOMEBREW_BIN-/opt/homebrew/bin}:$PATH"\n`;
/** The profile of an account has the same place there as here, relative to the home folder. */
const profile = (a: Account) => {
  const d = accountEnv(a).CLAUDE_CONFIG_DIR;
  return d ? `export CLAUDE_CONFIG_DIR="$HOME/${d.replace(`${HOME}/`, "")}"\n` : "unset CLAUDE_CONFIG_DIR\n";
};
const CLEAN = `for v in $(env | sed -n 's/^\\([A-Z_0-9]*\\)=.*/\\1/p' | grep -E '^(ANTHROPIC_|CLAUDE|OPENAI_|CODEX_|GEMINI_|GOOGLE_API|GOOGLE_GENAI|OPENROUTER_|AI_GATEWAY)'); do unset "$v"; done\n`;

// ---------------------------------------------------------------- is it the same account
/** Compared and forgotten: neither the address nor this value is ever written down. */
const SALT = randomBytes(16);
const mark = (email?: string, org?: string) =>
  email
    ? createHash("sha256")
        .update(SALT)
        .update(`${email.toLowerCase()}|${org || ""}`)
        .digest("hex")
    : "";
const here = new Map<string, Promise<string>>();
const local = (a: Account) => {
  let p = here.get(a.id);
  if (!p) {
    p = run([which(a.bin) || a.bin, "auth", "status"], { env: agentEnv(accountEnv(a)), timeout: 15_000 }).then((r) => read(r.out));
    here.set(a.id, p);
    p.then((m) => m || here.delete(a.id));
  }
  return p;
};
const read = (s: string) => {
  try {
    const j = JSON.parse(s);
    return j.loggedIn ? mark(j.email, j.orgId) : "";
  } catch {
    return "";
  }
};
export interface There {
  /** Why nothing can be said, or that Claude Code is missing. */ why?: string;
  installed: boolean;
  version?: string;
  /** in: the same account as here. other: somebody else is signed in there. out: nobody. */ accounts: Record<
    string,
    "in" | "out" | "other"
  >;
}
/** What a machine has: Claude Code, and which of the owner's accounts are signed in there. */
export async function look(p: Place): Promise<There> {
  const l = accounts.filter((a) => a.provider === "claude" && a.enabled && a.installed),
    r = await there(
      p,
      `${PATHS}command -v claude >/dev/null || { echo "@none"; exit 0; }\necho "@version $(claude --version 2>/dev/null | head -1)"\n${l
        .map(
          (a) =>
            `(${CLEAN}${profile(a)}[ -z "$CLAUDE_CONFIG_DIR" ] || [ -d "$CLAUDE_CONFIG_DIR" ] || exit 0\necho "@${a.id} $(claude auth status 2>/dev/null | tr -d '\\n')")`,
        )
        .join("\n")}\n`,
      { timeout: 40_000 },
    );
  if (!r.ok) return { why: r.why || "No answer", installed: false, accounts: {} };
  if (r.out.includes("@none")) return { installed: false, accounts: {} };
  const out: There = { installed: true, version: /^@version (\S+)/m.exec(r.out)?.[1], accounts: {} };
  for (const a of l) {
    const m = read(
      r.out
        .split("\n")
        .find((x) => x.startsWith(`@${a.id} `))
        ?.slice(a.id.length + 2) || "",
    );
    out.accounts[a.id] = !m ? "out" : m === (await local(a)) ? "in" : "other";
  }
  return out;
}
/** Refuses a session whose program is signed in as somebody else than the account says. Personal and company work must not mix. */
export async function same(a: Account, p: Place): Promise<void> {
  const t = await there(
      p,
      `${PATHS}${CLEAN}${profile(a)}command -v claude >/dev/null || { echo "@none"; exit 0; }\nclaude auth status 2>/dev/null\nexit 0\n`,
    ),
    m = read(t.out);
  if (!t.ok) throw new Error(t.why || `${p.name} is not reachable`);
  if (t.out.includes("@none"))
    throw new Error(`Claude Code is not installed on ${p.name}. Install it on its page under Machines › Agents.`);
  if (!m) throw new Error(`${a.label} is not signed in on ${p.name}. Sign in on its page under Machines › Agents.`);
  if (m !== (await local(a))) throw new Error(`On ${p.name} another account is signed in than ${a.label}. Nothing was started.`);
}

// ---------------------------------------------------------------- working there
/** The highest level there. The cluster is shared, and results that must stay closed lie on it: what changes something is shown first. */
export const cap = (p: Place, level: Access): Access => (p.kind === "slurm" && !["plan", "ask"].includes(level) ? "ask" : level);
/** Why a tool call may not run on this machine, or nothing. Names of closed results are looked for in everything the agent asks for. */
export function closed(p: Place, input: unknown): string | undefined {
  const w = p.closed?.find((x) => isClosed({ closed: [x] }, JSON.stringify(input ?? "")));
  return (
    w &&
    `Baton has stopped this: "${w}" belongs to results that stay closed until they are scored. Do not try to reach them in another way.`
  );
}
const safe = (s: string) => s.replace(/[^\w.-]/g, "");
/** The same letters in both cases: Linux tells "EMBARGO" and "embargo" apart. */
const anyCase = (s: string) => s.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
/** The same for Claude Code itself: a search through a folder never opens them, also when they appear there later. */
export const denials = (p: Place) =>
  p.closed?.length
    ? [
        "--settings",
        JSON.stringify({
          permissions: {
            deny: p.closed.flatMap((c) => [safe(c), anyCase(safe(c))]).flatMap((n) => [`Read(//**/*${n}*)`, `Read(//**/*${n}*/**)`]),
          },
        }),
      ]
    : [];
const files = (id: string) => `$HOME/.baton-files/${id.replace(/[^\w-]/g, "")}`;
/** The command that runs Claude Code there. */
export function claude(p: Place, a: Account, cwd: string, id: string, args: string[], compactAt = 0): string[] {
  return command(
    p,
    [
      PATHS + CLEAN + profile(a),
      `export CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=1${compactAt ? ` CLAUDE_CODE_AUTO_COMPACT_WINDOW=${Math.round(compactAt)}` : ""}\nmkdir -p "${files(id)}"`,
      `cd "$(echo ${b64(cwd)} | base64 -d)" || { echo "The folder is not there any more" >&2; exit 97; }`,
      `command -v claude >/dev/null || { echo "Claude Code is not installed on this machine" >&2; exit 98; }`,
      `exec claude ${args.map(shq).join(" ")} --add-dir "${files(id)}"`,
    ].join("\n") + "\n",
  );
}
/**
 * The folder as that machine names it. An agent may read everything below its folder without a question, so one that holds closed results,
 * or a link to them, is no place to work: the machine looks through it first. "again": a session that has begun there goes on. Then only the
 * upper levels are looked at, for some seconds; the names of closed results are refused in every step anyway.
 */
export async function folder(p: Place, path: string, again = false): Promise<string> {
  const names = (p.closed || []).map(safe).filter(Boolean),
    skip = `\\( -name .git -o -name node_modules -o -name __pycache__ -o -name site-packages \\) -prune`,
    /** All of the folder as it is; then its first levels once more through links, because a folder of results may be linked into it. */
    look = (how: string, secs: number, more = "") =>
      `f=$(\${T:+$T ${secs}} find ${how} ${skip} -o \\( ${names
        .map((n) => `-iname '*${n}*'${more.replace("%", n)}`)
        .join(" -o ")} \\) -print -quit 2>/dev/null)\ns=$?\n[ -z "$f" ] || { echo @inside; exit 0; }\n[ $s != 124 ] || echo @large\n`,
    r = await there(
      p,
      `d=$(echo ${b64(path)} | base64 -d)\ncase "$d" in "~") d=$HOME;; "~/"*) d="$HOME/\${d#"~/"}";; esac\ncd -- "$d" 2>/dev/null || exit 3\n${
        names.length
          ? `T=$(command -v timeout || command -v gtimeout)\n${look(again ? ". -maxdepth 4" : ".", again ? 6 : 20, " -o -ilname '*%*'")}${look(`-L . -maxdepth ${again ? 3 : 4}`, again ? 4 : 10)}`
          : ""
      }pwd -P\n`,
      { timeout: 45_000 },
    );
  const d = r.out.trim().split("\n").at(-1) || "";
  if (/^@inside$/m.test(r.out)) throw new Error("Results that stay closed lie in this folder. Choose one beside them.");
  if (/^@large$/m.test(r.out) && !again)
    throw new Error("This folder is too large to be looked through for closed results. Choose one further down.");
  if (!r.ok || !d.startsWith("/"))
    throw new Error(r.why.includes("reachable") || r.why.includes("login") ? r.why : `There is no folder ${path} on ${p.name}`);
  if (closed(p, d)) throw new Error("This folder stays closed");
  return d;
}
/** Lays a file into the folder of the session there and says where it is. */
export async function put(p: Place, id: string, f: Img): Promise<string> {
  const name = safeName(f.name || "file");
  if (!(await open(p))) throw new Error(`${p.name} waits for your login`);
  await reach(p);
  // A second file of the same name gets a number; "set -C" makes the choice of the name and its creation one step.
  const argv = command(
      p,
      `mkdir -p "${files(id)}" && cd "${files(id)}" || exit 3\nn=$(echo ${b64(name)} | base64 -d)\ncase "$n" in ?*.*) b=\${n%.*}; e=.\${n##*.};; *) b=$n; e=;; esac\nm=$n; i=2\nwhile ! (set -C; : > "./$m") 2>/dev/null; do [ $i -lt 200 ] || exit 4; m="$b $i$e"; i=$((i+1)); done\ncat > "./$m" && printf '%s' "$PWD/$m"\n`,
    ),
    q = Bun.spawn(argv, { stdin: Bun.file(f.path!), stdout: "pipe", stderr: "ignore", env: agentEnv() }),
    late = setTimeout(() => q.kill(), 60_000 + statSync(f.path!).size / 100), // a connection that hangs, not one that is slow
    out = await new Response(q.stdout).text();
  const code = await q.exited;
  clearTimeout(late);
  if (code || !out.startsWith("/")) throw new Error(`${name} could not be sent to ${p.name}`);
  return out;
}
/** Where Baton keeps its copy of a conversation that another machine stores. */
export const copyOf = (place: string, account: string, id: string) =>
  join(ensureDir(join(DATA, "remote", place.replace(/[^\w-]/g, "_"), account)), `${id}.jsonl`);
const fetching = new Map<string, Promise<boolean>>();
/** Brings that copy up to date: only what is new. Returns whether something came. Two at once would both add the same piece. */
export function fetch_(p: Place, a: Account, id: string): Promise<boolean> {
  const f = copyOf(p.id, a.id, id),
    q = (fetching.get(f) || Promise.resolve(false)).catch(() => false).then(() => fetchNew(p, a, id));
  fetching.set(f, q);
  q.catch(() => {}).finally(() => fetching.get(f) === q && fetching.delete(f));
  return q;
}
async function fetchNew(p: Place, a: Account, id: string): Promise<boolean> {
  const f = copyOf(p.id, a.id, id),
    had = existsSync(f) ? statSync(f).size : 0,
    r = await there(
      p,
      `${profile(a)}f=$(ls "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects/*/${id.replace(/[^\w-]/g, "")}.jsonl 2>/dev/null | head -1)\n[ -n "$f" ] || exit 0\ns=$(wc -c < "$f" | tr -d ' ')\n[ "$s" -ge ${had} ] || { echo "@again"; exit 0; }\ntail -c +${had + 1} "$f" | base64\n`,
      { timeout: 60_000, max: 200e6 },
    );
  if (!r.ok || !r.out.trim()) return false;
  if (r.out.startsWith("@again")) {
    writeFileSync(f, "", { mode: 0o600 });
    return fetchNew(p, a, id);
  }
  appendFileSync(f, Buffer.from(r.out.replace(/\s+/g, ""), "base64"), { mode: 0o600 });
  return true;
}
/** What the owner runs in a terminal there: the official installer, or the sign-in of one account. */
export function setup(p: Place, what: string): string {
  const a = accounts.find((x) => x.id === what && x.provider === "claude");
  if (what !== "install" && !a) throw new Error("Unknown step");
  return what === "install"
    ? `echo "The official installer of Claude Code: curl -fsSL https://claude.ai/install.sh | bash"; echo "Press Return to run it, or close this window."; read -r _ && curl -fsSL https://claude.ai/install.sh | bash; echo; echo "Done. You can close this window."; read -r _\n`
    : `${PATHS}${CLEAN}${profile(a!)}echo ${shq(`Sign in as ${a!.label} on ${p.name}. Open the address below in your browser.`)}; claude auth login; echo; echo "You can close this window."; read -r _\n`;
}
