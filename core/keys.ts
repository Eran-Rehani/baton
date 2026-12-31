// Agents that sign in with what stands in the owner's shell: an API key, or the login of a cloud provider. By itself Baton starts every agent
// without it, because a program that finds a key bills it instead of using the subscription it is signed in to. Whether an agent is to use it is
// the owner's choice, one switch for each (Account.ownKey). A key that an agent has stored itself, for example with `claude auth login --console`
// or `codex login --with-api-key`, is none of Baton's business and works without the switch.
// What is found here is handed to the agent it belongs to and to nobody else. It is never written down, logged or shown: only its name is.
import { askShell } from "./os.ts";
import type { Account } from "./types.ts";
import { HOME, log, run, shellEnv } from "./util.ts";

const CLOUD =
    "AWS_|GOOGLE_APPLICATION_CREDENTIALS$|GOOGLE_CLOUD_PROJECT$|GOOGLE_CLOUD_LOCATION$|GCLOUD_PROJECT$|CLOUD_ML_REGION$|VERTEX_REGION_|AZURE_",
  CLAUDE = `ANTHROPIC_|CLAUDE_CODE_OAUTH_TOKEN$|CLAUDE_CODE_USE_|CLAUDE_CODE_SKIP_[A-Z]+_AUTH$|${CLOUD}`,
  OPENAI = "OPENAI_|CODEX_API_KEY$|AZURE_OPENAI_",
  GOOGLE = "GEMINI_|GOOGLE_";
/** What the program of an agent looks for in its environment to sign in. */
const NAMES: Record<string, RegExp> = Object.fromEntries(
  Object.entries({
    anthropic: CLAUDE,
    openai: OPENAI,
    google: GOOGLE,
    mixed: `ANTHROPIC_|DEEPSEEK_|OPENROUTER_|MISTRAL_|XAI_|GROQ_|AI_GATEWAY|${OPENAI}|${GOOGLE}|${CLOUD}`,
  }).map(([k, v]) => [k, new RegExp(`^(${v})`)]),
);
/** Without one of these the rest only says where, and signs nobody in. */
const SIGNS = /(_KEY|_TOKEN|_CREDENTIALS|_PROFILE)$|^CLAUDE_CODE_USE_/;
const ALL = `^(ANTHROPIC_|CLAUDE_CODE_|OPENAI_|CODEX_|GEMINI_|GOOGLE_|DEEPSEEK_|OPENROUTER_|MISTRAL_|XAI_|GROQ_|AI_GATEWAY|AWS_|GCLOUD_|CLOUD_ML_|VERTEX_|AZURE_)`;

let had: Record<string, string> = {};
/** What a shell of the owner's has under these names. A window's programs do not get what .zshrc or .bashrc sets, so the shell is asked. */
export async function lookForKeys(): Promise<void> {
  const now: Record<string, string> = {},
    mine = new RegExp(ALL);
  for (const [k, v] of Object.entries(process.env)) if (v && mine.test(k)) now[k] = v;
  const r = await run(
    askShell(`printf __BATON__; awk 'BEGIN { for (k in ENVIRON) if (k ~ /${ALL}/) printf "%s=%s\\036", k, ENVIRON[k] }'`),
    { env: shellEnv(), cwd: HOME, timeout: 6000 },
  );
  for (const x of (r.out.split("__BATON__")[1] || "").split("\x1e")) {
    const i = x.indexOf("=");
    if (i > 0 && x.length > i + 1) now[x.slice(0, i)] = x.slice(i + 1);
  }
  if (r.code) log("keys", `the shell did not say what it has (${r.code})`); // never what it said
  had = now;
}
/** What of it belongs to this agent. */
const of = (a: Pick<Account, "family">) => Object.entries(had).filter(([k]) => NAMES[a.family]?.test(k));
/** The names of what this agent could sign in with, for the settings. */
export const keyNames = (a: Pick<Account, "family">): string[] =>
  of(a)
    .map(([k]) => k)
    .filter((k) => SIGNS.test(k))
    .sort();
/** A line for a shell that has just set all of them again: takes away what is meant for other agents. */
export const without = (a: Pick<Account, "family">): string => {
  const others = Object.keys(had).filter(
    (k) => !NAMES[a.family]?.test(k) && /^\w+$/.test(k) && SIGNS.test(k) && !/^(AWS|GOOGLE_APPLICATION)_/.test(k),
  );
  return others.length ? `unset ${others.join(" ")}; ` : "";
};
/** The variables themselves, for the environment of the agent (config.ts), if its owner wants that. */
export const keysFor = (a: Pick<Account, "family" | "ownKey">): Record<string, string> => (a.ownKey ? Object.fromEntries(of(a)) : {});
