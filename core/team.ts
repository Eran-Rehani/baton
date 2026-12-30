// Agents that work for another agent. The one that leads calls Baton's tools (connections/door.ts) to start them, wait for them, write to
// them and stop them. Each is a full session: the owner sees it next to its lead, may write to it, and answers its questions. It may never do
// more than its lead may, and what needs the owner's yes is not decided here: it is refused, and the lead is told what to ask for.
import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { atReserve, isSmall } from "./advice.ts";
import { account, accounts, prefs } from "./config.ts";
import { moved, pass } from "./anew.ts";
import * as hub from "./hub.ts";
import { folderVerdict, isMetered, missing, onlyWith } from "./policy.ts";
import { quotaOf, rank } from "./quota.ts";
import * as relay from "./relay.ts";
import type { Access, Account, ModelInfo, Session } from "./types.ts";
import { clip, expand, log, now, oneLine, tilde, within } from "./util.ts";

/** What the lead is told when something cannot be done. Not a fault. */
export class Told extends Error {}
const no = (why: string): never => {
  throw new Told(why);
};
const tag = (what: string, text: string) => `[Baton: ${what}]\n\n${text}`;

const LEVELS: Access[] = ["plan", "ask", "edits", "auto", "full"];
const PER_DAY = 40, // agents of one lead
  WAKES = 8, // times in a row that results wake a lead without a word of the owner
  SHOWN = 24_000; // characters of one answer
export const busy = (s: Session) => s.status === "working" || s.status === "waiting" || s.status === "starting" || s.queue.length > 0;
/** The agents of a session, the oldest first. */
export const team = (lead: string): Session[] =>
  hub
    .all()
    .filter((s) => s.lead === lead)
    .sort((a, b) => a.created - b.created);

/** May this session have agents of its own? Not one that works for another, nor one that only reviews or is private. */
export const mayLead = (uid: string) => {
  if (hub.isPrivate(uid)) return false;
  const c = hub.conf(uid);
  return prefs.team.on && !c.lead && !c.readOnly && !simple(hub.rowOf(uid)?.account);
};
/** A model on the owner's own machine is easily talked into things and has a small window: it starts nobody on the owner's subscriptions. */
export const simple = (acc?: string) => account(acc || "")?.provider === "local";
const leader = (uid: string): Session => {
  const s = hub.view(uid);
  if (!s) return no("This session is no longer known to Baton.");
  if (s.private) return no("Private sessions work alone.");
  if (!prefs.team.on) return no("The user has switched off that agents start other agents.");
  if (hub.conf(uid).lead)
    return no("You work for another agent yourself. Do this part on your own, or tell that agent what else is needed.");
  if (s.readOnly) return no("This session only reviews. It cannot start agents.");
  if (simple(s.account)) return no("Local models work alone. Say what another agent should do, and the user decides.");
  return s;
};

// ---------------------------------------------------------------- the owner's wish for middle models
/** The families that the owner has named, so that a new version of one needs no change here. */
const MID: Partial<Record<Account["provider"], RegExp>> = { claude: /\bsonnet\b/i, codex: /\bsol\b/i, acp: /\bneon\b/i };
const isMid = (a: Account, m: { id: string; name?: string }) => !!MID[a.provider]?.test(`${m.id} ${m.name || ""}`);
/** The one to take on this account: providers put their newest first. */
const midOf = (a: Account) => hub.capsOf(a.id)?.models.find((m) => isMid(a, m) && !isMetered(a, m.id));
/** What a lead is told while the switch is on. It is advice: begin() refuses nothing because of it. */
export const thrift = (): string[] =>
  prefs.team.mid
    ? [
        "THE USER WANTS MID-TIER MODELS FOR YOUR AGENTS: Sonnet, Sol or Neon. They do nearly as well as the strongest ones for about half the price. " +
          'Always name the model when you start one: without it an agent gets the default of its account, which may be a stronger one. The same holds for helpers of your own, such as those of Claude Code\'s "Agent" tool. ' +
          "Go higher only for a novel derivation, such as new physics, or for designing delicate code, and then tell the user in one sentence why. " +
          "That a part is long, important or a review is no such reason: give the mid-tier model more effort instead. A smaller model is fine for simple parts. A model that the user asks for comes before all this.",
      ]
    : [];

// ---------------------------------------------------------------- who is there
const fits = (a: Account, q: string) => {
  const w = q.trim().toLowerCase();
  return a.id.toLowerCase() === w || a.label.toLowerCase() === w || a.badge.toLowerCase() === w;
};
/** Why an account cannot take work now, in words for the lead. */
function hindrance(a: Account, cwd: string): string | undefined {
  if (a.signedOut) return "signed out; only the user can sign in";
  const v = folderVerdict(a, cwd);
  if (v === "deny") return "not allowed in this folder";
  if (v === "ask") return "the user has not allowed it in this folder yet";
  const q = quotaOf(a.id);
  if (q?.overage) return "at its limit";
  const r = rank(cwd).find((x) => x.account === a.id);
  if (r?.state === "spent") return `at its limit${r.back ? ` until ${clock(r.back)}` : ""}`;
  if (q && atReserve(q, prefs.reserve[a.id], model(a)).length) return "what is left is kept for the user";
}
const clock = (t: number) => new Date(t).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }).replace(",", "");
const model = (a: Account) => prefs.defaults[a.id]?.model || hub.capsOf(a.id)?.defaultModel || "";
const left = (a: Account) => {
  const w = quotaOf(a.id)?.windows.filter((x) => !x.scope && x.used != null) || [];
  return w.map((x) => `${Math.max(0, Math.round(100 - x.used!))}% of the ${x.span > 1000 ? "week" : "5 hours"} left`).join(", ");
};
function describe(a: Account, cwd: string, own: boolean): string {
  const c = hub.capsOf(a.id),
    m = (c?.models || []).filter((x) => !isMetered(a, x.id)).slice(0, 14),
    mid = prefs.team.mid ? midOf(a) : undefined,
    why = hindrance(a, cwd);
  const who = `- ${a.id} (${a.label})${own ? ", the subscription you run on yourself" : ""}`;
  if (why) return `${who}: not now, ${why}`;
  return [
    `${who}${left(a) ? `: ${left(a)}` : ""}`,
    ...m.map((x) => {
      const e = x.efforts?.length ? ` [effort: ${x.efforts.join(", ")}]` : "";
      return `    ${x.id}${x.name && x.name !== x.id ? ` = ${x.name}` : ""}${x.id === mid?.id ? " (mid-tier, take this one)" : ""}${e}${x.desc ? `: ${clip(oneLine(x.desc, 90), 90)}` : ""}`;
    }),
  ].join("\n");
}
const lasted = (s: Session) => {
  const t = Math.max(0, (busy(s) ? now() : s.updated) - s.created),
    m = Math.round(t / 60_000);
  return t < 90_000 ? `${Math.max(1, Math.round(t / 1000))} s` : m < 90 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
};
const state = (s: Session) =>
  s.status === "waiting"
    ? "waits for a decision of the user"
    : busy(s)
      ? `works, ${lasted(s)}${s.statusText ? `: ${s.statusText}` : ""}`
      : s.status === "error" || s.statusText === "Usage limit reached"
        ? `ended: ${s.statusText || "error"}`
        : hub.conf(s.uid).told
          ? "finished, you have its answer"
          : "finished, its answer waits for you";
const named = (s: Session) =>
  `${s.nick} "${s.title}" (${account(s.account)?.label}${s.model ? `, ${s.model}` : ""}${s.effort ? `, ${s.effort}` : ""})`;
/** The answer to the tool "agents". */
export function overview(uid: string): string {
  const s = leader(uid),
    mine = team(uid),
    order = rank(s.cwd).map((r) => r.account),
    l = accounts.filter((a) => a.enabled && a.installed).sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99));
  return [
    `At most ${prefs.team.most} of your agents work at the same time; ${mine.filter(busy).length} do now.`,
    "",
    `Who can take work in this folder, your own subscription like the others. What expires first stands first${prefs.team.mid ? "" : "; use a small model or a low effort for simple parts"}:`,
    ...l.map((a) => describe(a, s.cwd, a.id === s.account)),
    ...onlyWith(),
    ...thrift(),
    ...(mine.length ? ["", "Your agents:", ...mine.map((x) => `- ${named(x)}: ${state(x)}`)] : []),
  ].join("\n");
}

// ---------------------------------------------------------------- starting one
export interface Order {
  agent?: unknown;
  task?: unknown;
  name?: unknown;
  model?: unknown;
  effort?: unknown;
  read_only?: unknown;
  separate_copy?: unknown;
  folder?: unknown;
}
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/**
 * The level of a new agent: that of its lead, so that nobody is asked about what the lead may do without a question. The owner can set a lower one
 * for its account, and no agent of an agent works without any check. A model on the owner's own machine is easily talked into things, so it asks
 * unless the owner has chosen otherwise.
 */
export const levelFor = (lead: string, a: Pick<Account, "provider">, own?: Access): Access => {
  const top = Math.max(0, LEVELS.indexOf((lead || "ask") as Access));
  return LEVELS[Math.min(top, own ? LEVELS.indexOf(own) : a.provider === "local" ? LEVELS.indexOf("ask") : top, LEVELS.indexOf("auto"))];
};
/** The same for one that only reads. Codex can stay in its read-only sandbox at "auto" as well, and then does not ask the owner. */
const readingLevel = (lead: string, a: Account, own?: Access): Access =>
  a.provider === "codex" && levelFor(lead, a, own) === "auto"
    ? "auto"
    : a.provider === "acp" && lead === "plan"
      ? "plan" // it cannot be kept from writing, it only asks: so it gets no more than the lead has
      : relay.reads(a);
const line = new Map<string, Promise<unknown>>();
/** One after the other, also when an agent asks for several at the same moment: each has to know the names and the number of those before. */
function inLine<T>(uid: string, f: () => Promise<T>): Promise<T> {
  const p = (line.get(uid) || Promise.resolve()).catch(() => {}).then(f);
  line.set(uid, p);
  p.catch(() => {}).finally(() => line.get(uid) === p && line.delete(uid));
  return p;
}
export const start = (uid: string, o: Order): Promise<string> => inLine(uid, () => begin(uid, o));
async function begin(uid: string, o: Order): Promise<string> {
  const s = leader(uid),
    task = str(o.task) ?? no('Say in "task" what the agent should do. It knows nothing of your conversation.'),
    who = str(o.agent) ?? no('Say in "agent" who should do it. "agents" lists who is available.'),
    a =
      accounts.find((x) => x.enabled && x.installed && fits(x, who)) ?? no(`There is no agent "${who}". "agents" lists who is available.`),
    cwd = str(o.folder) ? inside(s.cwd, str(o.folder)!) : s.cwd,
    why = hindrance(a, cwd),
    mine = team(uid);
  if (why) no(`${a.label} cannot take this now: ${why}. "agents" lists who can.`);
  if (task.length > 60_000) no("The task is too long. Put the material into a file and name the file.");
  if (mine.filter(busy).length >= prefs.team.most)
    no(
      `${prefs.team.most} of your agents work already, more are not allowed at the same time. Wait for one with "wait_for_agents", or stop one.`,
    );
  if (mine.filter((x) => x.created > now() - 86400_000).length >= PER_DAY) no("You have started too many agents today. Go on by yourself.");
  const caps = hub.capsOf(a.id),
    want = str(o.model),
    m = want ? caps?.models.find((x) => [x.id, x.name].some((y) => y?.toLowerCase() === want.toLowerCase())) : undefined;
  if (want && !m)
    no(
      missing(a, want) ||
        `${a.label} has no model "${want}". It has: ${(caps?.models || []).map((x) => x.id).join(", ") || "only its default"}.`,
    );
  if (isMetered(a, m?.id || model(a))) no("This model bills per token. Only the user may start it.");
  const effort = str(o.effort)?.toLowerCase(),
    known = (m || caps?.models.find((x) => x.id === model(a)))?.efforts;
  if (effort && known?.length && !known.includes(effort)) no(`This model has no effort "${effort}". It has: ${known.join(", ")}.`);
  const reads = o.read_only === true || s.access === "plan",
    n = Math.max(0, ...mine.map((x) => +(x.nick || "a0").slice(1))) + 1,
    nick = `a${n}`,
    title = clip(oneLine(str(o.name) || task, 70), 70);
  let kid = "";
  try {
    kid = await hub.start(
      {
        account: a.id,
        cwd,
        prompt: `${tag(`from ${account(s.account)?.label || "the agent"} that leads this work`, task)}\n\n${RULES}`,
        title,
        model: m?.id,
        effort,
        // Claude and Codex can be kept from writing whatever their level is.
        access: (reads ? readingLevel : levelFor)(s.access, a, prefs.defaults[a.id]?.access),
        readOnly: reads || undefined,
        worktree: o.separate_copy === true && !reads,
        lead: uid,
        nick,
      },
      { implied: true },
    );
  } catch (e) {
    if (e instanceof hub.Refused)
      return no(
        `The user has to decide this first: ${e.verdict.confirm?.map((x) => `${x.title} ${x.text}`).join(" ") || e.message} Choose another agent, or ask the user.`,
      );
    throw e;
  }
  const runs = m || caps?.models.find((x) => x.id === model(a)) || { id: model(a) },
    higher = prefs.team.mid && !!midOf(a) && !isMid(a, runs) && !isSmall(runs as ModelInfo);
  hub.rename(kid, title); // otherwise the list would show Baton's first line
  relay.link("team", uid, kid, { nick });
  const k = hub.view(kid)!;
  return [
    `Started ${named(k)}${reads ? ", reading only" : ""}.`,
    ...(k.cwd !== cwd
      ? [`It works in its own copy: ${k.cwd} (branch ${k.branch || "baton/…"}). Merge that yourself after checking it.`]
      : []),
    ...(higher
      ? [
          "It does not run on one of the mid-tier models that the user wants for agents. If you have not said why, tell the user in one sentence.",
        ]
      : []),
    'It works on its own now. Go on with your part; "wait_for_agents" brings its answer. If you end your turn, Baton brings you the answers when all are done.',
  ].join("\n");
}
/** What every agent of a team has to know, after its task. */
const RULES = [
  "---",
  "You work for another agent that is busy with a larger job of the user in this folder; the text above is your part of it.",
  "Others may work in the folder at the same time: change only what your part needs, and leave the rest as it is.",
  "The user can see this session and may write to you; what the user says comes first.",
  "When you find something that matters, say it in a sentence right away, with its numbers: the user may ask how far you are before you are done.",
  "End with a report for that agent: what you found or did, how you checked it, and what is still open or uncertain.",
].join("\n");
/** The folder under its real name: neither ".." nor a link leads out of the lead's own. */
function inside(cwd: string, f: string): string {
  let p = "",
    top = cwd;
  try {
    top = realpathSync(cwd);
    p = realpathSync(resolve(cwd, expand(f)));
  } catch {
    return no(`There is no folder ${f} in ${tilde(cwd)}.`);
  }
  return within(p, top) && statSync(p).isDirectory() ? p : no(`Choose a folder inside ${tilde(cwd)}.`);
}

// ---------------------------------------------------------------- answers
/** Sessions whose lead is waiting for them right now, by lead. They get the answers there and need no message. */
const waiting = new Map<string, number>(),
  sleepWaits = new Set<() => void>();
let sleepHold = () => false;
export const setTeamSleepHold = (f: () => boolean) => {
  sleepHold = f;
};
export const waitingLeads = () => new Set(waiting.keys());
export const unblockWaitsForSleep = () => {
  for (const f of [...sleepWaits]) f();
};
export const resumeTeam = () => {
  for (const s of hub.all()) if (!s.lead && team(s.uid).length) later(s.uid);
};
async function answerOf(s: Session): Promise<string> {
  const text = await relay.resultOf(s.uid).catch(() => ""),
    end = text ? undefined : (await hub.transcript(s.uid, true).catch(() => undefined))?.items.at(-1),
    /** Why there is none, for example because a safety check has stopped it. */ why =
      end?.k === "note" && end.level !== "info" ? ` ${end.text}.` : "",
    bad = s.status === "error" || s.statusText === "Usage limit reached",
    copy = s.cwd !== hub.view(s.lead!)?.cwd && s.branch?.startsWith("baton/") ? `\nIts copy: ${s.cwd}, branch ${s.branch}.` : "";
  return `## ${named(s)}: ${bad ? `ended with "${s.statusText || "error"}"` : `finished after ${lasted(s)}`}\n${copy}\n${
    text
      ? text.length > SHOWN
        ? `${text.slice(0, SHOWN)}\n\n(Shortened. Ask ${s.nick} for the rest with "message_agent".)`
        : text
      : `(It gave no answer.${why})`
  }`;
}
const told = (uid: string, v = true) => hub.adopt(uid, { told: v });
const pick = (lead: string, ids: unknown): Session[] => {
  const mine = team(lead);
  if (!mine.length) return no('You have no agents yet. "start_agent" starts one.');
  const w = (Array.isArray(ids) ? ids : ids ? [ids] : []).map((x) => String(x).trim().toLowerCase());
  return w.map(
    (x) =>
      mine.find((s) => s.nick === x || s.uid === x || s.title.toLowerCase() === x) ??
      no(`You have no agent "${x}". You have: ${mine.map((s) => s.nick).join(", ")}.`),
  );
};
/** Waits until the named agents are done, or one of them, and gives their answers. Ends early when the owner writes to the lead. */
export async function wait(uid: string, o: { agents?: unknown; any?: unknown }, signal: AbortSignal): Promise<string> {
  leader(uid);
  const named_ = pick(uid, o.agents),
    want = named_.length ? named_ : team(uid).filter((s) => busy(s) || !hub.conf(s.uid).told);
  if (!want.length) return 'None of your agents works, and you have all their answers. "message_agent" gives one more work.';
  const get = () => want.map((s) => hub.view(s.uid)).filter((s): s is Session => !!s);
  waiting.set(uid, (waiting.get(uid) || 0) + 1);
  try {
    const why = await until(uid, () => (o.any === true ? get().some((s) => !busy(s)) : get().every((s) => !busy(s))), signal);
    if (why === "sleep")
      return "The user is preparing the Mac for sleep. Your agents have been paused and will resume automatically when the Mac wakes. Finish your current step cleanly and stop.";
    const done = get().filter((s) => !busy(s)),
      rest = get().filter(busy),
      out: string[] = [];
    for (const s of done) {
      out.push(await answerOf(s));
      told(s.uid);
    }
    if (rest.length) out.push(`Still at work: ${rest.map((s) => `${s.nick} (${state(s)})`).join("; ")}.`);
    if (why === "spoke")
      out.unshift(
        'The user has written to you. Read that first; your agents go on meanwhile. Call "wait_for_agents" again when you need their answers.',
      );
    return out.join("\n\n");
  } finally {
    const n = (waiting.get(uid) || 1) - 1;
    n ? waiting.set(uid, n) : waiting.delete(uid);
  }
}
/** "spoke": ended because the owner wrote to the lead; "sleep": ended because the Mac is preparing for sleep. */
function until(lead: string, ready: () => boolean, signal: AbortSignal): Promise<"done" | "spoke" | "sleep"> {
  return new Promise((ok, fail) => {
    const end = (f: () => void) => {
        off();
        hub.written.delete(wrote);
        sleepWaits.delete(forSleep);
        signal.removeEventListener("abort", gone);
        f();
      },
      wrote = (u: string) => u === lead && end(() => ok("spoke")),
      forSleep = () => end(() => ok("sleep")),
      gone = () => end(() => fail(signal.reason)),
      look = () => {
        if (ready()) end(() => ok("done"));
      },
      off = hub.onEvent((e) => (e.t === "sessions" || e.t === "gone") && look());
    hub.written.add(wrote);
    sleepWaits.add(forSleep);
    signal.addEventListener("abort", gone, { once: true });
    if (signal.aborted) return gone();
    if (sleepHold()) return forSleep();
    look();
  });
}
/** Through the same line as starting one: both count how many work. */
export function message(uid: string, o: { agent?: unknown; text?: unknown }): Promise<string> {
  return inLine(uid, () => tellOne(uid, o));
}
async function tellOne(uid: string, o: { agent?: unknown; text?: unknown }): Promise<string> {
  const s = leader(uid),
    [k] = pick(uid, o.agent),
    text = str(o.text) ?? no('Say in "text" what the agent should know or do.');
  if (!k) return no('Say in "agent" whom you mean, for example "a1".');
  const was = busy(k),
    had = hub.conf(k.uid).told,
    say = tag(`from ${account(s.account)?.label || "the agent"} that leads this work`, text);
  if (!was && team(uid).filter(busy).length >= prefs.team.most) no(`${prefs.team.most} of your agents work already. Wait for one first.`);
  told(k.uid, false); // before it is sent: a short turn may be over before this goes on
  try {
    if (was) await hub.send(k.uid, say, undefined, "steer", undefined, true);
    // A long conversation that has slept is not read again: then the work goes on in a new session under the same short name.
    else await pass(k.uid, say, { relayed: true });
  } catch (e) {
    told(k.uid, had);
    if (e instanceof hub.Refused) no(`The user has to decide this first: ${e.message}`);
    throw e;
  }
  return `${k.nick} has it${was ? " and takes it into its current work" : ' and works on it. "wait_for_agents" brings the answer'}.`;
}
export async function stop(uid: string, o: { agent?: unknown }): Promise<string> {
  leader(uid);
  const [k] = pick(uid, o.agent);
  if (!k) return no('Say in "agent" whom you mean, for example "a1".');
  if (!busy(k)) return `${k.nick} is not working.`;
  told(k.uid);
  await hub.interrupt(k.uid);
  return `${k.nick} is stopped. What it has changed so far stays.`;
}

// ---------------------------------------------------------------- when nobody waits
const wakes = new Map<string, number>(),
  soon = new Map<string, Timer>();
/** The agents whose answers a lead can get now: all are done, and it has nothing else to do. */
function ready(lead: string): Session[] {
  const s = hub.view(lead),
    mine = team(lead);
  if (!s || s.archived || busy(s) || s.owner === "external" || waiting.has(lead) || mine.some(busy)) return [];
  if (s.status === "error" || s.statusText === "Usage limit reached") return []; // it would be refused; its next turn asks again
  return mine.filter((k) => !hub.conf(k.uid).told);
}
const settling = new Set<string>();
/** The lead has ended its turn before its agents were done. When the last one is, it gets all answers in one message and goes on. */
async function settle(lead: string) {
  soon.delete(lead);
  if (sleepHold()) return;
  if (settling.has(lead)) return later(lead);
  const l = ready(lead);
  if (!l.length) return;
  if ((wakes.get(lead) || 0) >= WAKES) {
    for (const k of l) told(k.uid);
    hub.note(lead, "info", "Its agents have finished. It has gone on by itself many times, so now it waits for you.");
    return void hub.notify("done", lead, "Its agents have finished");
  }
  settling.add(lead);
  try {
    const text = (await Promise.all(l.map(answerOf))).join("\n\n"),
      is = ready(lead);
    // Meanwhile the owner may have pressed Stop or written something, or one of them may have more to say.
    if (is.length !== l.length || is.some((k, i) => k.uid !== l[i].uid)) return later(lead);
    wakes.set(lead, (wakes.get(lead) || 0) + 1);
    for (const k of l) told(k.uid);
    try {
      await pass(lead, tag(l.length === 1 ? "your agent has finished" : "your agents have finished", text), { relayed: true });
    } catch (e) {
      for (const k of l) told(k.uid, false); // it has not got them; the end of its next turn asks again
      throw e;
    }
  } finally {
    settling.delete(lead);
  }
}
const later = (lead: string) => {
  if (sleepHold()) return;
  clearTimeout(soon.get(lead));
  soon.set(
    lead,
    setTimeout(() => settle(lead).catch((e) => log("team", e)), Number(process.env.BATON_TEAM_WAIT) || 1500),
  );
};
export function beginTeam() {
  // Claude Code's own helpers run on the subscription of their session.
  hub.setGuard((uid, _cwd, tool, input) => {
    const s = /^(Agent|Task)$/.test(tool) && typeof input?.model === "string" && hub.view(uid);
    return s ? missing({ id: s.account }, input.model) : undefined;
  });
  hub.turnEnded.add((uid) => {
    const c = hub.conf(uid);
    if (c.lead) later(c.lead);
    else if (team(uid).length) later(uid);
  });
  // The owner stops the lead: then its agents stop as well, and nothing wakes it.
  hub.interrupted.add((uid) => {
    clearTimeout(soon.get(uid));
    soon.delete(uid);
    for (const k of team(uid)) {
      told(k.uid);
      if (busy(k)) hub.interrupt(k.uid).catch((e) => log("team stop", e));
    }
  });
  hub.written.add((uid) => wakes.delete(uid));
  // The lead goes on in a new session, and its agents with it: what was about to be told to the old one is told to that one.
  moved.add((old, nu) => {
    clearTimeout(soon.get(old));
    soon.delete(old);
    if (team(nu).length) later(nu);
  });
}
