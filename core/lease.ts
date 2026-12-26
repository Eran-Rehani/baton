// Who leads the owner's research programme. The rules and the record are the owner's own (simulations/AGENTS.md, research/ops/*.sh,
// research/coordination/ACTIVE.md): one session at a time changes the canonical work and submits cluster jobs, everyone else reviews. Baton
// writes none of these files. It shows who leads, passes the lead on with the owner's two standard messages, on which the agents run the
// owner's scripts themselves, and keeps every other session from submitting or cancelling jobs.
import { existsSync, readFileSync, statSync, watch } from "node:fs";
import { join } from "node:path";
import { account, accounts, prefs } from "./config.ts";
import { kv } from "./db.ts";
import { moved, newest, pass as passOn } from "./anew.ts";
import { runs } from "./commands.ts";
import * as hub from "./hub.ts";
import { variants } from "./policy.ts";
import type { Session, StartSpec } from "./types.ts";
import { HOME, agentEnv, log, now, oneLine, run, within } from "./util.ts";

const ROOT = join(HOME, "workspace/simulations"),
  PLACE = join(ROOT, "research/coordination"),
  ACTIVE = join(PLACE, "ACTIVE.md"),
  JOURNAL = join(PLACE, "JOURNAL.md");
export interface Change {
  at: string;
  what: "takeover" | "handoff" | "bind" | "model";
  who: string;
  note: string;
}
export interface Lease {
  /** Folder in which it counts. */ root: string;
  /** Model as the owner's record names it, "claude-opus-5.6". */ holder: string;
  account?: string;
  /** The session that holds it, as Baton names it; absent when the record does not say. */ uid?: string;
  active: boolean;
  /** What the record says instead of "active". */ status: string;
  /** The owner has let it go without a successor: the next session that needs it may take it. */ open?: boolean;
  since: string;
  previous: string;
  history: Change[];
  /** A change of the lead that is under way. */ passing?: Passing;
}
export interface Passing {
  from?: string;
  /** The session that follows; absent when nobody does and the lead becomes free. */ to?: string;
  at: number;
  /** ask: the lead was asked to hand over. turn: the new one was told that it is its turn. */ step: "ask" | "turn";
  /** Without waiting for the lead, on the owner's word. */ forced?: boolean;
  /** The lead has ended its turn and has not handed over. */ stuck?: boolean;
}
const WORDS: Record<string, Change["what"]> = { TAKEOVER: "takeover", HANDOFF: "handoff", BIND: "bind", MODEL: "model" };
const text = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
};
export function read(active: string, journal: string): Omit<Lease, "root" | "passing"> | null {
  const g = (k: string) => active.match(new RegExp(`^${k}: *(.+)$`, "m"))?.[1]?.trim() || "";
  if (!g("holder")) return null;
  // Older records name the account in the line about the interface only.
  const acc = g("account") || accounts.find((a) => new RegExp(`\\b${a.id}\\b`).test(g("interface")))?.id || "",
    session = g("session");
  return {
    holder: g("holder"),
    account: acc || undefined,
    uid: acc && session ? `${acc}:${session}` : undefined,
    active: g("status") === "active",
    status: g("status"),
    since: g("since"),
    previous: g("previous"),
    history: journal
      .split("\n")
      .map((l) => l.split("|").map((x) => x.trim()))
      .filter((p) => p.length > 3 && WORDS[p[1]])
      .slice(-12)
      .reverse()
      .map((p) => ({ at: p[0], what: WORDS[p[1]], who: p[2], note: oneLine(p[3], 120) })),
  };
}
let last: { key: string; v: Omit<Lease, "root" | "passing"> | null } = { key: "", v: null };
const stamp = (p: string) => {
  try {
    const s = statSync(p);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return "";
  }
};
const passing = () => kv.get<Passing | null>("lease-passing") || undefined;
export function lease(): Lease | null {
  if (!existsSync(ACTIVE)) return null;
  const key = stamp(ACTIVE) + stamp(JOURNAL);
  if (key !== last.key) last = { key, v: read(text(ACTIVE), text(JOURNAL)) };
  // Baton may have gone on in a new session: the same work, account and folder. The owner's record still names the old one.
  return (
    last.v && {
      root: ROOT,
      ...last.v,
      uid: last.v.uid && newest(last.v.uid),
      open: (!last.v.active && kv.get<boolean>("lease-open")) || undefined,
      passing: passing(),
    }
  );
}
/** Does this folder belong to the programme? Links and worktrees count as the place they lead to. The folders above it count as well: the
 * owner's lead works in ~/workspace, from where all of the programme is at hand. */
export const inside = (cwd: string) => !!cwd && variants(cwd).some((v) => within(v, ROOT) || (within(ROOT, v) && within(v, HOME)));
/** Does this session hold the lead? A record without a session is taken by its account and model, as the owner's script does. */
export function leads(uid: string): boolean {
  const l = lease(),
    s = hub.view(uid);
  if (!l?.active || !s) return false;
  if (l.uid) return l.uid === uid;
  return l.account === s.account && !s.lead && !s.readOnly && inside(s.cwd);
}

// ---------------------------------------------------------------- only the lead sends jobs
/** Programs that start, stop or change jobs on the cluster. Looking at them is everyone's. */
const JOBS = /^(sbatch|scancel|srun|salloc)$/,
  CHANGES = /^(update|hold|uhold|release|requeue|requeuehold|suspend|resume|top)$/;
/** The part of a command that does something to jobs, if one of the programs that it really runs does. */
export const jobCommand = (cmd: string): string | undefined =>
  runs(cmd, (name, args) => {
    if (JOBS.test(name)) return args.some((x) => /^--(help|usage|version)$/.test(x)) ? undefined : name;
    const verb = name === "scontrol" ? args.find((x) => !x.startsWith("-")) : undefined;
    return verb && CHANGES.test(verb) ? `scontrol ${verb}` : undefined;
  });
/** Why this session may not run this command, or nothing. Asked before every command, so a change of the lead counts at once. */
export function refusal(uid: string, cwd: string, cmd: string): string | undefined {
  // An agent on the cluster itself is asked wherever it works there.
  if (!prefs.leaseGuard || !(inside(cwd) || hub.view(uid)?.place === "cluster")) return;
  const what = jobCommand(cmd);
  if (!what || leads(uid)) return;
  const l = lease(),
    s = hub.view(uid);
  if (!l) return;
  if (l.open && s && !s.lead && !s.readOnly)
    return `Baton has stopped this: "${what}" needs the research lease. ${CLAIM(s)} Then run this again.`;
  return (
    `Baton has stopped this: "${what}" starts, stops or changes cluster jobs, and only the session that holds the research lease may do that. ` +
    (l.active
      ? `It is held by ${account(l.account || "")?.label || l.account || "another account"} (${l.holder}, since ${l.since}). `
      : "Nobody holds it at the moment. ") +
    "You are a reviewer here. Say what you would submit and why; the user or the lead decides. Do not try another way."
  );
}

/** How a session takes the free lead. The owner's script finds out by itself which session calls it. */
const CLAIM = (s: Session) =>
  `The lease is free, and the user has said that the next session that needs it may take it. If your task needs it, claim it: ` +
  `research/ops/takeover.sh "<your model id>" "<interface, effort>" in ${ROOT}${s.model ? ` (you run ${s.model}${s.effort ? ` at effort ${s.effort}` : ""} in Baton)` : ""}, then read research/coordination/HANDOFF.md as AGENTS.md says.`;
/** For the start of a session in the programme: what it should know about a free lead. */
export function opening(uid: string): string | undefined {
  const s = hub.view(uid);
  if (s && !s.lead && !s.readOnly && inside(s.cwd) && lease()?.open) return `RESEARCH LEAD: ${CLAIM(s)} Without it you review only.`;
}

// ---------------------------------------------------------------- passing it on
/** The owner's two standard messages (AGENTS.md, "Switching models"). The agents know what to do with them. */
export const CONCLUDE = "We are about to switch models. Conclude your current work and prepare the handoff.",
  YOURS = "It is your turn. Catch up with the current research and continue autonomously.";
const publish = () => hub.emit({ t: "lease", lease: lease() });
const keep = (p: Passing | null) => {
  kv.set("lease-passing", p);
  publish();
};
const who = (s: Session) => `${account(s.account)?.label || s.account}, ${s.title}`;
/** What the new lead is told. It includes how it runs, because the owner's script asks for that. */
const turn = (s: Session, forced: boolean) =>
  [
    YOURS,
    ...(forced
      ? [
          "The previous lead could not hand over. I approve that you take over from it: run takeover.sh with OWNER_APPROVED=1, and reconstruct the state as AGENTS.md says.",
        ]
      : []),
    `(For the record: account ${s.account}${s.model ? `, model ${s.model}` : ""}${s.effort ? `, effort ${s.effort}` : ""}, running in Baton.)`,
  ].join("\n\n");
let acting = false;
/** One change of the lead at a time, also while its first message is still on its way. */
async function alone<T>(f: () => Promise<T>): Promise<T> {
  if (acting || passing()) throw new Error("The lead is being passed on already. End that first.");
  acting = true;
  try {
    return await f();
  } finally {
    acting = false;
  }
}
/** Starts the change. "to" is a session, or what a new one is started from. */
export const pass = (p: { to?: string; start?: StartSpec; force?: boolean; confirm?: string[] }): Promise<string> => alone(() => pass_(p));
async function pass_(p: { to?: string; start?: StartSpec; force?: boolean; confirm?: string[] }): Promise<string> {
  const l = lease();
  if (!l) throw new Error("There is no research lease on this Mac");
  if (p.to) {
    const s = hub.view(p.to);
    if (!s || !inside(s.cwd)) throw new Error("This session does not work in the research programme");
    if (s.lead || s.readOnly) throw new Error("An agent of another session, or a reviewer, cannot lead");
    if (leads(p.to)) throw new Error("This session leads already");
    if (s.owner === "external") throw new Error("This session runs in a terminal. Take it over first.");
  } else if (!p.start || !inside(p.start.cwd)) throw new Error("Choose a session in the research programme");
  const from = l.active && l.uid && hub.view(l.uid) ? l.uid : undefined,
    old = from ? hub.view(from)! : undefined,
    ask = !!old && !p.force;
  // The new session is made first, so that a question of the owner's rules comes before the lead is disturbed.
  const to = p.to || (await hub.start({ ...p.start!, prompt: "", confirm: p.confirm }));
  if (ask && old!.owner !== "external") await hub.send(from!, CONCLUDE, undefined, "steer", p.confirm);
  if (ask) keep({ from, to, at: now(), step: "ask" });
  else {
    const f = l.active; // an active lease is taken over on the owner's word only
    await hub.send(to, turn(hub.view(to)!, f), undefined, "queue", p.confirm);
    keep({ from, to, at: now(), step: "turn", forced: f || undefined });
  }
  return to;
}
/** Lets the lead go without a successor. The lead concludes its work first; "force" is for one that cannot answer any more. */
export const release = (p: { force?: boolean; confirm?: string[] }): Promise<void> => alone(() => release_(p));
async function release_(p: { force?: boolean; confirm?: string[] }): Promise<void> {
  const l = lease();
  if (!l) throw new Error("There is no research lease on this Mac");
  const old = l.uid ? hub.view(l.uid) : null;
  if (l.active && !p.force) {
    if (!old) throw new Error("The session that leads is not known to Baton. Release it at once instead.");
    if (old.owner !== "external")
      await hub.send(
        old.uid,
        `${CONCLUDE}\n\nNobody follows at once: after the handoff the lead is free, and the next session that needs it takes it.`,
        undefined,
        "steer",
        p.confirm,
      );
    return keep({ from: old.uid, at: now(), step: "ask" });
  }
  if (l.active) {
    // The owner's own script, with the word that it asks for when somebody else than the holder calls it.
    const r = await run(["/bin/bash", join(ROOT, "research/ops/handoff.sh"), l.holder], {
      cwd: ROOT,
      env: { ...agentEnv(), OWNER_APPROVED: "1" },
      timeout: 170_000,
    });
    if (lease()?.active)
      throw new Error(
        `handoff.sh has not released it: ${oneLine((r.err || r.out).trim().split("\n").at(-1) || `exit code ${r.code}`, 200)}`,
      );
  }
  kv.set("lease-open", true);
  publish();
}
/** Nothing is taken back: messages that were sent stay sent. Baton only stops following the change. */
export const endPassing = () => keep(null);
/** A session has ended its turn without doing what the record would show. */
function stuck(p: Passing, uid: string) {
  keep({ ...p, stuck: true });
  const s = hub.view(uid)!;
  hub.tell({
    title: p.step === "ask" ? "The research lead has not handed over yet" : "The new lead has not taken over yet",
    sub: account(s.account)?.label,
    line: "has ended its turn",
    body: `Look at the session: ${s.title}`,
    uid,
  });
}
let busy = false;
/** What has happened while something was being sent. */
const meanwhile = new Set<string | undefined>();
/** Looks how far the change is. Called when the record changes and when a turn ends. */
async function follow(ended?: string): Promise<void> {
  const p = passing(),
    l = lease();
  if (!p || !l) return;
  if (busy) return void meanwhile.add(ended);
  busy = true;
  try {
    if (!p.to) {
      if (!l.active) {
        kv.set("lease-open", true);
        keep(null);
        hub.tell({ title: "The research lead is free", line: "", body: "The next session that needs it takes it.", uid: p.from });
      } else if (ended && ended === p.from && !p.stuck) stuck(p, ended);
      return;
    }
    const to = hub.view(p.to);
    if (!to) return keep(null);
    if (leads(p.to)) {
      keep(null);
      hub.tell({
        title: "The research lead has changed",
        sub: account(to.account)?.label,
        line: "leads now",
        body: `${who(to)} (${l.holder})`,
        uid: p.to,
      });
    } else if (p.step === "ask" && !l.active) {
      const at = await passOn(p.to, turn(to, false)); // it may have slept so long that the work goes on in a new session
      keep({ ...p, to: at, step: "turn", stuck: undefined });
    } else if (ended && !p.stuck && ended === (p.step === "ask" ? p.from : p.to)) {
      stuck(p, ended);
    }
  } catch (e) {
    log("lease", e as Error);
    if (e instanceof hub.Refused) {
      keep({ ...p, stuck: true });
      hub.tell({
        title: "The new research lead could not be told that it is its turn",
        line: "needs you",
        body: e.verdict.confirm?.map((x) => x.title).join(" ") || e.message,
        uid: p.to,
      });
    }
  } finally {
    busy = false;
  }
  for (const u of meanwhile) {
    meanwhile.delete(u);
    await follow(u);
  }
}
export function beginLease() {
  if (!existsSync(PLACE)) return;
  let t: Timer | undefined;
  const look = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (kv.get("lease-open") && lease()?.active) kv.set("lease-open", false); // somebody has taken it
      publish();
      follow().catch(() => {});
    }, 300);
  };
  try {
    watch(PLACE, (_e, f) => (!f || /^(ACTIVE|JOURNAL)\.md$/.test(String(f))) && look());
  } catch (e) {
    log("lease", e as Error);
  }
  hub.turnEnded.add((uid) => void setTimeout(() => follow(uid).catch(() => {}), 800)); // the script writes just before the end of the turn
  moved.add((old, nu) => {
    const p = passing();
    if (p && (p.from === old || p.to === old)) keep({ ...p, from: p.from === old ? nu : p.from, to: p.to === old ? nu : p.to });
    look();
  });
  hub.setGuard((uid, cwd, tool, input) =>
    /^(Bash|Shell|bash|shell|run_command|exec_command)$/.test(tool)
      ? refusal(uid, cwd, String(input?.command ?? input?.cmd ?? input?.CommandLine ?? ""))
      : undefined,
  );
  look(); // the record may have changed while Baton was closed
}
