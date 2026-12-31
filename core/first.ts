// The first minutes with Baton: which agents are there, and what is still missing for each. And what somebody may hand on when something is wrong.
import { existsSync, readFileSync } from "node:fs";
import { release as kernel } from "node:os";
import { accounts, loadAccounts, prefs, several } from "./config.ts";
import { keyNames, lookForKeys } from "./keys.ts";
import { LINUX, shell } from "./os.ts";
import { emit, capsOf, refreshCaps } from "./hub.ts";
import { release } from "./releases.ts";
import type { Account, FirstAgent } from "./types.ts";
import { LOG, loadLoginPath, run, which } from "./util.ts";
import { BUILD, VERSION } from "./version.ts";

/** What the makers themselves say (31 Dec 2026): code.claude.com/docs/en/setup, github.com/openai/codex, antigravity.google/docs, opencode.ai/docs. */
const GET: Record<string, { how: string; page: string; plan: string }> = {
  claude: {
    how: "curl -fsSL https://claude.ai/install.sh | bash",
    page: "https://code.claude.com/docs/en/setup",
    plan: "Claude Pro, Max, Ultra, Team or Enterprise, or an API key",
  },
  codex: {
    how: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
    page: "https://github.com/openai/codex",
    plan: "a ChatGPT plan, or an API key",
  },
  agy: {
    how: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    page: "https://antigravity.google/docs/getting-started?tab=cli",
    plan: "a Google account",
  },
  opencode: {
    how: "curl -fsSL https://opencode.ai/v2/install | bash",
    page: "https://opencode.ai/docs",
    plan: "the providers that you connect in it",
  },
};
/** By what it is and not by the name of its program, which may be a path that somebody has set. */
const kind = (a: Account) =>
  a.provider === "claude" || a.provider === "codex" ? a.provider : a.id === "gemini-antigravity" ? "agy" : a.id === "opencode" ? a.id : "";
/** `deep`: the shell is asked again where programs lie and which keys it has, after something was installed in a terminal. */
export async function agents(deep = false): Promise<FirstAgent[]> {
  if (deep) await Promise.all([loadLoginPath(), lookForKeys()]);
  const had = accounts.map((a) => `${a.id}${a.installed}`).join();
  loadAccounts();
  if (had !== accounts.map((a) => `${a.id}${a.installed}`).join())
    emit({ t: "accounts", list: accounts.map((a) => ({ ...a, accountFile: undefined })) });
  const l = accounts.filter((a) => a.enabled && kind(a));
  if (deep) await Promise.all(l.filter((a) => a.installed).map((a) => refreshCaps(a.id, 0)));
  return l.map((a) => ({
    id: a.id,
    // A program that was never opened has no settings yet; opening it is also how one signs in.
    state: !which(a.bin) ? "none" : !a.installed || a.signedOut || capsOf(a.id)?.signedIn === false ? "out" : "ready",
    ...GET[kind(a)],
    keys: keyNames(a),
  }));
}

/** Without anything of the person: no names, folders, addresses, titles or texts. Of the log only when which part of Baton had something to say. */
export async function diagnostics(): Promise<string> {
  const one = async (cmd: string[]) => (await run(cmd, { timeout: 4000 })).out.trim().split("\n")[0].slice(0, 80),
    os = LINUX
      ? (await run(["/bin/sh", "-c", '. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME"'])).out.trim().slice(0, 80)
      : `macOS ${await one(["/usr/bin/sw_vers", "-productVersion"])}`,
    how = release(),
    text = existsSync(LOG) ? readTail(readFileSync(LOG, "utf8").slice(-40_000)) : "",
    seen = await Promise.all(
      accounts
        .filter((a) => a.enabled && kind(a))
        .map(async (a) => {
          const v = which(a.bin)
            ? (await one([which(a.bin)!, "--version"])).match(/\d+(\.\d+)+/)?.[0] || "version unknown"
            : "not installed";
          return `- ${kind(a)}: ${v}${a.installed ? `, ${a.signedOut || capsOf(a.id)?.signedIn === false ? "signed out" : capsOf(a.id)?.signedIn ? "signed in" : "does not say whether signed in"}, ${capsOf(a.id)?.models.length || 0} models` : ""}${a.ownKey ? ", own API key" : ""}`;
        }),
    );
  return [
    `Baton ${VERSION}${BUILD.commit ? ` (${BUILD.commit.slice(0, 7)}${BUILD.dirty ? ", changed" : ""})` : ""}, ${how.on ? `release, installed ${how.how === "command" ? "as a package" : "for one user"}` : "built from source"}`,
    `${os}, ${process.arch}, kernel ${kernel()}`,
    ...(LINUX
      ? [
          `Desktop: ${[process.env.XDG_CURRENT_DESKTOP, process.env.XDG_SESSION_TYPE].map((x) => (x || "?").replace(/[^\w:.-]/g, "").slice(0, 30)).join(", ")}; NVIDIA: ${existsSync("/proc/driver/nvidia/version") ? "yes" : "no"}`,
        ]
      : []),
    `Shell: ${shell().split("/").at(-1)}; several Claude accounts: ${several() ? "yes" : "no"}; agents may start agents: ${prefs.team.on ? "yes" : "no"}`,
    "Agents:",
    ...seen,
    `Last entries of the log, without what they say: ${text || "none"}`,
  ].join("\n");
}
/** With what an entry of the log begins. Only these words are Baton's own; what follows them may come from anywhere. */
const PARTS =
  "backup card claude codex connection copies core delete film gateway history ideas keys lease local machine names notify opencode overleaf overview pictures push question quota recap registry relay release remote rpc scan schedule shells sign sleep spare start stretches suggest summary team todo uncaught unhandled watch window".split(
    " ",
  );
/** "12-31 22:10 claude": when, and which part. */
const readTail = (s: string) =>
  [...s.matchAll(/^\d{4}-(\d\d-\d\d)T(\d\d:\d\d)\S* (\S+)/gm)]
    .slice(-12)
    .map((m) => `${m[1]} ${m[2]} ${PARTS.find((w) => m[3].replace(/[^a-z].*$/, "") === w) || "other"}`)
    .join("; ");
