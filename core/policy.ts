import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ONLY, account, accounts, prefs } from "./config.ts";
import { homeOf } from "./copy-notes.ts";
import type { Account, StartSpec, Verdict } from "./types.ts";
import { expand, tilde, within } from "./util.ts";

/** The folder itself, where its links lead, and for a Git worktree the repository it belongs to, also when the worktree is gone. */
export function variants(cwd: string): string[] {
  const out = new Set([cwd]);
  let real = cwd;
  try {
    real = realpathSync(cwd);
    out.add(real);
  } catch {}
  for (let h = homeOf(cwd); h && !out.has(h); h = homeOf(h)) out.add(h);
  for (let d = real; d.length > 1; d = dirname(d)) {
    try {
      if (!statSync(join(d, ".git")).isFile()) break;
      const m = readFileSync(join(d, ".git"), "utf8").match(/^gitdir: (.+?)\/\.git\/worktrees\//);
      if (m) out.add(resolve(d, m[1]) + real.slice(d.length));
      break;
    } catch {}
  }
  return [...out];
}
const roots = (p: string) => {
  const e = expand(p);
  try {
    return [e, realpathSync(e)];
  } catch {
    return [e];
  }
};
const longest = (path: string, l: string[] = []) =>
  l
    .flatMap(roots)
    .filter((p) => within(path, p))
    .reduce((m, p) => Math.max(m, p.length), -1);
/** Is this folder fine for this account? The most specific rule wins; a refusal of any variant refuses. */
export function folderVerdict(a: Account, cwd: string): "ok" | "ask" | "deny" {
  const p = a.policy;
  // The company's cluster is for company work only, so that is what a session there is.
  if (!p || cwd.startsWith("cluster:")) return "ok";
  let ok = false;
  for (const v of variants(cwd)) {
    const d = longest(v, p.deny),
      y = longest(v, p.allow);
    if (d >= 0 && d >= y) return "deny";
    if (y >= 0 || prefs.policyOk[`${a.id}|${v}`]) ok = true;
  }
  return ok || !p.ask ? "ok" : "ask";
}
/** What an account's own list says about a model, name and description. Set by hub.ts, which knows the lists. */
let listed: (account: string, model: string) => string | undefined = () => undefined;
export const setListed = (f: typeof listed) => void (listed = f);
const holders = (l: string[]) => l.map((id) => `${account(id)?.label || id} (${id})`).join(" or ");
/** Without the subscription that has the model nobody here knows whether another one includes it. */
const onlySome = () => (accounts.length ? ONLY.filter((x) => x.accounts.some((id) => account(id))) : ONLY);
/** Why this account cannot use this model, or nothing: only some of the owner's subscriptions include it. */
export function missing(a: Pick<Account, "id">, model?: string, said = (model && listed(a.id, model)) || ""): string | undefined {
  // "fable" is the newest Fable. The list says which one that is, in the name or in the description. As long as it does not, it is taken for
  // the one that is meant.
  const o =
    !!model &&
    onlySome().find(
      (x) => !x.accounts.includes(a.id) && (x.model.test(model) || x.model.test(said) || (x.alias.test(model) && !x.versions.test(said))),
    );
  return o
    ? `${o.name} is included only in the subscription of ${holders(o.accounts)}. Choose another model here, or that account.`
    : undefined;
}
/** The same for agents, before they choose. */
export const onlyWith = () =>
  onlySome().map(
    (o) =>
      `${o.name} is included only in the subscription of ${holders(o.accounts)}. Never choose it with another account, also not for helpers of your own there: it would end at once.`,
  );
const byModel = (a: Account, model?: string) => !!model && (a.metered || []).some((m) => model.startsWith(m));
/** Does this cost money for each request? With a key of the owner's own everything does. */
export const isMetered = (a: Account, model?: string) => !!a.ownKey || byModel(a, model);
/** What starts by itself while nobody is there costs no money and does not get every right, whatever the owner allows for work he watches. */
export const unwatched = (a: Account, model?: string, access?: string): string | null =>
  isMetered(a, model)
    ? `${a.ownKey ? `${a.label} uses your API key, which` : model} bills per token. What starts by itself uses subscriptions only.`
    : access === "full"
      ? "Full access is not possible for what starts by itself. Choose a lower level."
      : null;
export function check(spec: Pick<StartSpec, "account" | "cwd" | "model" | "confirm" | "private">): Verdict {
  const a = account(spec.account);
  if (!a) return { ok: false, refuse: "Unknown account" };
  if (!a.enabled) return { ok: false, refuse: `${a.label} is turned off in Settings.` };
  if (spec.private && a.group === "institutional")
    return { ok: false, refuse: `${a.label} is an institutional account and cannot be used in private mode.` };
  if (!a.installed)
    return {
      ok: false,
      refuse:
        a.provider === "local"
          ? "No model server is known. Add one in Settings › Agents › Local models."
          : `${a.label} is not installed or not set up on this Mac.`,
    };
  const need: NonNullable<Verdict["confirm"]> = [],
    f = folderVerdict(a, spec.cwd),
    lacks = missing(a, spec.model);
  if (lacks) return { ok: false, refuse: lacks };
  if (f === "deny")
    return {
      ok: false,
      refuse: `${a.label} may not be used in ${tilde(spec.cwd)}: it is listed as a personal project. ${a.policy?.note || ""}`.trim(),
    };
  if (f === "ask")
    need.push({
      key: `folder:${a.id}|${spec.cwd}`,
      title: `Is ${tilde(spec.cwd)} part of your work?`,
      text: `${a.policy!.ask} Confirm once and Baton remembers it for this folder.`,
    });
  // Whoever has switched on a key of their own has said yes to its costs there.
  if (byModel(a, spec.model) && !prefs.allowMetered)
    need.push({
      key: `metered:${spec.model}`,
      title: "This model bills per token",
      text: `${spec.model} uses a paid API key in ${a.label}, not a subscription. Each request costs money.`,
    });
  const left = need.filter((n) => !spec.confirm?.includes(n.key));
  return left.length ? { ok: false, confirm: left } : { ok: true };
}
/** Raw transcripts move only inside the same group of the same provider, never into an institutional account. */
export function canMove(from: Account, to: Account): string | null {
  if (from.id === to.id) return "Same account";
  if (from.provider !== "claude" || to.provider !== "claude") return "Only between Claude accounts";
  if (from.group !== to.group || to.group === "institutional")
    return "Personal and institutional history stay separate; use a brief instead";
  return null;
}
/** A brief quotes the source conversation, so its project has to be allowed for the target too. */
export function canBrief(to: Account, sourceCwd: string): string | null {
  return folderVerdict(to, sourceCwd) === "deny" ? `${to.label} may not receive content from ${tilde(sourceCwd)}` : null;
}
/** Would content of a personal account enter an institutional one? Then only the written brief goes, never the record. */
export const crosses = (from: Account, to: Account) => to.group === "institutional" && from.group !== "institutional";
/** What is said in the sessions of the company's account does not belong among the owner's private notes. */
export const mayNote = (a?: Pick<Account, "group">) => !!a && a.group !== "institutional";
/** Baton chooses this account by itself, for summaries, History or ideas. One of an institution only if the owner has allowed that, who
 * decides what it gets to read: here nobody asks. */
export const unasked = (a: Pick<Account, "id" | "seat">) => !a.seat || !!prefs.unasked[a.id];
export const families = () => [...new Set(accounts.map((a) => a.family))];
