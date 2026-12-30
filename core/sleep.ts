// Prepares Baton agents for closing the lid (or shutting down), and brings them back automatically when the Mac wakes and network returns.
// Who still has to go on is kept until it has: in the entries of this departure, and in `owed` once that is over.
// Private sessions stay strictly in memory and never touch baton.db (kv).
import { nextTime } from "./activity.ts";
import { pass } from "./anew.ts";
import { LARGE, thousands } from "./cache.ts";
import { account } from "./config.ts";
import { kv } from "./db.ts";
import { lidClosed } from "./desktop.ts";
import * as hub from "./hub.ts";
import { placeOf } from "./machines/index.ts";
import { ask as sshAsk, open as sshOpen } from "./machines/ssh.ts";
import * as relay from "./relay.ts";
import * as repeat from "./repeat.ts";
import { SLEEP_KEEP, SLEEP_STAYS, SLEEP_WRAP, saysDone, sleepCountdownMsg, sleepResumeMsg, sleepTimerMsg } from "./sleep-words.ts";
import { isSpent, setSpareSleepHold } from "./spare.ts";
import * as team from "./team.ts";
import type { Session, SleepItem, SleepItemState, SleepPhase, SleepState } from "./types.ts";
import { clip, clock, log, now } from "./util.ts";

const envMs = (k: string, d: number) => {
  const v = Number(process.env[k]);
  return Number.isFinite(v) && v > 0 ? v : d;
};
const WRAP_MS = envMs("BATON_SLEEP_WRAP_MS", 75_000),
  ACP_WRAP_MS = envMs("BATON_SLEEP_ACP_WRAP_MS", 20_000),
  LEAD_MS = envMs("BATON_SLEEP_LEAD_MS", 180_000),
  TICK_MS = envMs("BATON_SLEEP_TICK_MS", 5_000),
  JUMP_MS = envMs("BATON_SLEEP_JUMP_MS", 20_000),
  SETTLE_MS = envMs("BATON_SLEEP_SETTLE_MS", 3_000),
  TIMER_GRACE_MS = envMs("BATON_SLEEP_TIMER_GRACE_MS", 10_000),
  UNPLANNED_WIN_MS = envMs("BATON_SLEEP_UNPLANNED_MS", 45_000),
  /** "Safe to close", but the owner goes on using the Mac: after this time the agents go on as well. */
  STAY_MS = envMs("BATON_SLEEP_STAY_MS", 15 * 60_000),
  /** For how long a process that runs may tell its own timer before Baton does. */
  OWN_TIMER_MS = envMs("BATON_SLEEP_OWN_TIMER_MS", 90_000),
  /** How often an agent that loses its connection right after it went on is told again. */
  TRIES = 3;

interface TrackedTimer {
  uid: string;
  id: string;
  at: number;
  text: string;
  cron?: string;
  set?: number;
}
interface Entry extends SleepItem {
  /** Its own work is not finished, so it is told to go on. Without this, only messages that wait for it are sent. */ open?: boolean;
  /** Has heard that the owner leaves. An agent that has not, and ends its turn, is simply finished. */ told?: boolean;
  /** Has ended its turn by itself after that. */ wrapped?: boolean;
  /** Cut off by an unplanned sleep/network drop rather than planned wrap-up. */ unplanned?: boolean;
  /** Was blocked inside wait_for_agents when sleep started. */ leadWaited?: boolean;
  /** Did not stop when it was asked to. */ stuck?: boolean;
  /** What it was asking the owner. */ asked?: string;
  /** Its process is gone, and with it what it had left running. */ ended?: boolean;
  /** Stopped in the middle of its turn, by Baton. */ halted?: boolean;
  /** Woke up by itself and was held: these commands of its had ended. Claude Code does not tell it a second time. */ woke?: string[];
  /** Its timers that came due meanwhile. */ due?: { at: number; text: string }[];
  /** When it was told to go on. */ askedAt?: number;
  tries?: number;
  /** Goes on in a new session. */ moved?: boolean;
  /** What had happened when it should have gone on and did not. It may be told much later, after another departure. */ story?: Story;
}
interface Story {
  from: number;
  to: number;
  how: "slept" | "closed" | "lost" | "stayed";
}
interface Persisted {
  /** 2: with `open` in the entries. Up to 4.1.0 there was no number. */ v?: number;
  phase: SleepPhase;
  leaveAt?: number;
  startedAt?: number;
  readyAt?: number;
  sleptAt?: number;
  quitAfter?: boolean;
  short?: boolean;
  items: Entry[];
  timers: TrackedTimer[];
  owed?: Entry[];
  orphans?: TrackedTimer[];
}

const NET_ERR =
  /econnreset|etimedout|enotfound|enetunreach|ehostunreach|epipe|socket hang up|fetch failed|network|connection (?:closed|reset|lost|refused|terminated)|broken pipe|exited \(255\)|ssh|not reachable|stream ended/i;
const AUTH_ERR = /not logged in|signed out|please run \/login|unauthorized|authentication|invalid api key/i;
const lostNet = (why?: string | null) => !!why && NET_ERR.test(why) && !AUTH_ERR.test(why);

let phase: SleepPhase = "awake",
  leaveAt: number | undefined,
  /** When the owner had said they would leave. */ plannedAt: number | undefined,
  startedAt: number | undefined,
  readyAt: number | undefined,
  sleptAt: number | undefined,
  wokeAt: number | undefined,
  checkedAt: number | undefined,
  lastSleptAt: number | undefined,
  quitAfter = false,
  /** Back within the hour: conversations are left as they are. */ short = false,
  online = true,
  offlineSince = 0,
  /** What has happened since the owner left: did the Mac sleep, was Baton closed? */ slept = false,
  closed = false,
  /** macOS has said that it goes to sleep and not yet that it is awake. What runs meanwhile runs in a dark wake, with the lid closed. */
  asleep = false,
  overdueCount = 0;

/** Persistent (non-private) entries and strictly in-memory private entries. */
const items = new Map<string, Entry>(),
  privItems = new Map<string, Entry>(),
  /** Paused before and not brought back yet, although that departure is over: "I'm back" and the next departure take them along. */
  owed = new Map<string, Entry>(),
  wrapTimers = new Map<string, Timer>(),
  /** Rolling map of currently working sessions for unplanned sleep detection. */
  activeNow = new Map<string, { at: number; place?: string }>(),
  /** Timers snapshotted before sleep so overdue ones can be nudged on wake. */
  trackedTimers = new Map<string, TrackedTimer>(),
  /** Timers whose process ended when Baton was closed. Baton tells their agents when they are due. */
  orphans = new Map<string, TrackedTimer>(),
  /** Overdue timers already nudged so repeated "I'm back" checks never double-nudge. */
  nudgedTimers = new Set<string>(),
  /** When agents woke up by themselves last, said something last, and ended a turn last. For what became of those that went on. */
  stirredAt = new Map<string, number>(),
  signs = new Map<string, number>(),
  ends = new Map<string, { at: number; error?: string }>(),
  /** Sessions whose last turn or process ended with a network/disconnect error, so explicit "I'm back" can recover them even from idle. */
  recentNetDrops = new Map<string, { at: number; reason: string }>();

let swiftOnline: boolean | null = null,
  forcedOnline: boolean | null = process.env.BATON_SLEEP_ONLINE === "1" ? true : process.env.BATON_SLEEP_ONLINE === "0" ? false : null,
  recentSleepAt = 0,
  recentWakeAt = 0,
  lastTick = now(),
  resumeTimer: Timer | null = null,
  machineTimer: Timer | null = null,
  bootTimer: Timer | null = null,
  resumeAttempt = 0,
  resumingNow = false,
  manualResume = false,
  askingWho = false,
  shellConnected: () => boolean = () => false,
  quitCore: () => Promise<unknown> = async () => {};

export const setSleepQuit = (f: typeof quitCore) => {
  quitCore = f;
};
export const setShellConnected = (f: typeof shellConnected) => {
  shellConnected = f;
};
export const holding = () => phase === "preparing" || phase === "ready";
export const isReady = () => phase === "ready";
export const keepCoreAlive = () => phase !== "awake" && phase !== "returned";

/** On macOS, DarkWakes run briefly while the lid stays shut; check AppleClamshellState before treating a clock jump as a real wake. */
async function isLidClosed(): Promise<boolean> {
  if (process.env.BATON_SLEEP_LID_CLOSED === "1") return true;
  if (process.env.BATON_SLEEP_LID_CLOSED === "0") return false;
  return lidClosed().catch(() => false);
}
/**
 * Is this only a dark wake? Then nothing goes on yet: it would be cut off again within seconds, over and over. A closed lid alone does not say
 * so, because a Mac on a desk works closed. And should the word of macOS about the wake have been lost, an owner at the open Mac counts.
 */
async function napping(): Promise<boolean> {
  if (!asleep && shellConnected()) return false;
  const shut = await isLidClosed();
  if (!asleep && !shut) return false;
  if (asleep && shut) return true;
  if (!(await hub.ownerThere())) return true;
  asleep = false;
  return false;
}

const allEntries = () => [...items.values(), ...privItems.values()];
const getEntry = (uid: string) => items.get(uid) ?? privItems.get(uid);
const putEntry = (e: Entry) => {
  owed.delete(e.uid);
  if (e.private || hub.isPrivate(e.uid)) privItems.set(e.uid, { ...e, private: true });
  else items.set(e.uid, e);
};
const dropEntry = (uid: string) => {
  items.delete(uid);
  privItems.delete(uid);
};
const clearEntries = () => {
  items.clear();
  privItems.clear();
  for (const t of wrapTimers.values()) clearTimeout(t);
  wrapTimers.clear();
};
/** Before the entries of a departure go: who has not gone on yet is not forgotten. */
const setAside = () => {
  for (const e of allEntries()) if (e.needsResume) owed.set(e.uid, { ...e, state: "paused", story: storyOf(e) });
};
const storyOf = (e: Entry): Story => {
  if (e.story) return e.story;
  const lost = !!e.unplanned && !slept && !closed;
  return {
    from: (lost ? e.since : slept || closed ? sleptAt : startedAt) || now(),
    to: lost ? now() : wokeAt || now(),
    how: closed ? "closed" : slept ? "slept" : lost ? "lost" : "stayed",
  };
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const count = (f: (e: Entry) => unknown) => allEntries().filter(f).length;
const readySummary = () => {
  const paused = count((e) => e.needsResume),
    compacted = count((e) => e.compacted),
    waiting = count((e) => e.state === "waiting"),
    jobs = allEntries().reduce((n, e) => n + (e.jobs?.length || 0), 0);
  return (
    [
      paused && `${plural(paused, "agent")} paused for wake`,
      compacted && `${compacted} compacted`,
      waiting && `${waiting} waiting for you`,
      jobs &&
        `${plural(jobs, "background command")} ${quitAfter ? (jobs === 1 ? "ends" : "end") : jobs === 1 ? "stands still" : "stand still"}`,
    ]
      .filter(Boolean)
      .join(" · ") || "All agents ready"
  );
};
/** What has become of everybody, as of now. "Told to go on" is not "works": an agent counts as working when something has come from it. */
const report = () => {
  const n = (s: SleepItemState) => count((e) => e.state === s),
    already = count((e) => e.state === "resumed" && e.detail === ALREADY),
    going = n("resumed"),
    parts = [
      going && `${going} working${going > already ? " again" : ""}`,
      n("done") && `${n("done")} finished`,
      n("sent") && `${n("sent")} told to go on`,
      n("error") && `${n("error")} failed`,
      n("waiting") && `${n("waiting")} waiting for you`,
      n("paused") && `${n("paused")} still paused`,
      overdueCount && `ran ${plural(overdueCount, "reminder")}`,
    ].filter(Boolean);
  if (going && going === already && parts.length === 1) return `All clear — ${plural(going, "agent")} already working`;
  return parts.length ? `${manualResume ? "I'm back" : "Back from sleep"} — ${parts.join(", ")}` : "All clear — nothing left paused";
};
const ALREADY = "Already working";
/** Who has not gone on after a pause, for the list of what waits for the owner (todo.ts). */
export const stuck = (): { uid: string; at: number; failed: boolean; why?: string }[] =>
  phase !== "returned"
    ? []
    : [...items.values()]
        .filter((e) => (e.state === "error" || e.state === "paused") && !e.private)
        .map((e) => ({ uid: e.uid, at: e.askedAt || e.since || wokeAt || startedAt || 0, failed: e.state === "error", why: e.detail }));

const toPublic = ({
  open: _o,
  told: _t,
  wrapped: _w,
  unplanned: _u,
  leadWaited: _l,
  stuck: _s,
  asked: _a,
  ended: _e,
  halted: _h,
  woke: _k,
  due: _d,
  askedAt: _at,
  tries: _n,
  moved: _m,
  story: _y,
  ...e
}: Entry): SleepItem => e;
export function state(o: { short?: boolean } = {}): SleepState {
  if (phase === "awake") return { phase, online, items: preview(o) };
  return {
    phase,
    leaveAt,
    startedAt,
    readyAt,
    sleptAt,
    wokeAt,
    checkedAt,
    quitAfter: quitAfter || undefined,
    short: short || undefined,
    online,
    items: allEntries().map(toPublic),
    overdueReminders: overdueCount || undefined,
    summary: phase === "ready" ? readySummary() : phase === "returned" ? report() : undefined,
  };
}
function emitState() {
  hub.emit({ t: "sleep", state: state() });
}
function save() {
  // Never persist private sessions to baton.db.
  const open = (e: Entry) => !e.private && !hub.isPrivate(e.uid),
    over = phase === "awake" || phase === "returned",
    left = [...owed.values(), ...(over ? [...items.values()].filter((e) => e.needsResume) : [])].filter(open);
  if (over && !left.length && !orphans.size) return void kv.set("sleep", null);
  const data: Persisted = {
    v: 2,
    phase: over ? "awake" : phase,
    leaveAt,
    startedAt,
    readyAt,
    sleptAt,
    quitAfter: quitAfter || undefined,
    short: short || undefined,
    items: over ? [] : [...items.values()].filter(open),
    timers: over ? [] : [...trackedTimers.values()].filter((t) => !hub.isPrivate(t.uid)),
    owed: left.length ? left : undefined,
    orphans: orphans.size ? [...orphans.values()] : undefined,
  };
  kv.set("sleep", data);
}
const show = () => {
  save();
  emitState();
};
/** A new departure, or none at all: nothing of the one before counts any more. */
function reset(to: SleepPhase) {
  phase = to;
  leaveAt = plannedAt = startedAt = readyAt = sleptAt = wokeAt = checkedAt = undefined;
  quitAfter = short = slept = closed = manualResume = false;
  overdueCount = 0;
}

const isLargeWarm = (s: Session, t = now()) => !s.private && !s.readOnly && s.ctxUsed >= LARGE && !!s.warm && s.warm > t;
const canCompactNow = (s: Session) => isLargeWarm(s) && hub.canCompact(s.uid) && !isSpent(s.account, s.model);
const isWorking = (s: Session) => s.status === "working" || s.status === "starting";
const isAcp = (s: Session) => account(s.account)?.provider === "acp";
const hhmm = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

// ---------------------------------------------------------------- what becomes of each session
const entry = (s: Session, state: SleepItemState, x: Partial<Entry> = {}): Entry => ({
  uid: s.uid,
  title: s.title,
  account: s.account,
  state,
  wasWorking: isWorking(s),
  needsResume: false,
  private: s.private,
  place: s.place,
  ctxUsed: s.ctxUsed || undefined,
  jobs: s.jobs?.length ? s.jobs.map((j) => (j.kind === "agent" ? `helper: ${j.text}` : j.text)) : undefined,
  timers: s.timers?.length ? s.timers.slice(0, 5) : undefined,
  ...x,
});
/** What stays true of a session when its entry is made anew. */
const kept = (e?: Entry): Partial<Entry> =>
  e
    ? {
        open: e.open,
        told: e.told,
        wrapped: e.wrapped,
        unplanned: e.unplanned,
        asked: e.asked,
        ended: e.ended,
        due: e.due,
        compacted: e.compacted,
        preTokens: e.preTokens,
        postTokens: e.postTokens,
        since: e.since,
        story: e.story,
        halted: e.halted,
        woke: e.woke,
        ...(e.ended ? { jobs: e.jobs } : {}),
      }
    : {};
/** Its question, in case the process that waits for the answer ends with Baton. */
const question = (s: Session) => {
  const p = s.pending[0];
  return !p || p.from
    ? undefined
    : p.questions?.length
      ? p.questions.map((q) => q.question).join(" / ")
      : [p.title, p.detail].filter(Boolean).join(": ");
};
const outside = (s: Session) =>
  entry(s, "external", { jobs: undefined, timers: undefined, detail: "Open in Terminal — Baton cannot pause it" });
const waits = (s: Session) => entry(s, "waiting", { asked: question(s), detail: s.statusText || "Waiting for your answer" });
/** Why a long conversation is not summarized now. */
const handoff = (s: Session) =>
  isAcp(s)
    ? "No compaction protocol — will use handoff if its cache expires"
    : isSpent(s.account, s.model)
      ? "At quota limit — will use handoff on wake"
      : "Hibernated — will use handoff if its cache expires";
/** An idle session needs something before the lid closes, or the owner should know what of it stands still. Otherwise it is not listed. */
function idlePlan(s: Session, brief: boolean, prev?: Entry): Entry | undefined {
  const queued = hub.hasQueue(s.uid),
    base: Partial<Entry> = { ...kept(prev), needsResume: queued || !!prev?.open },
    driver = hub.hasDriver(s.uid),
    held = prev?.open ? "Paused — will resume on wake" : queued ? "Queued message will be sent on wake" : undefined,
    make = (state: SleepItemState, x: Partial<Entry>) => {
      const e = entry(s, state);
      return { ...e, ...base, jobs: base.jobs ?? e.jobs, ...x };
    };
  if (isLargeWarm(s) && !brief)
    return canCompactNow(s)
      ? make("compacting", { preTokens: s.ctxUsed, since: now(), detail: `Compacting ${thousands(s.ctxUsed)} tokens` })
      : make("handoff", { detail: handoff(s) });
  if (s.place && driver) return make("closing", { detail: "Closing SSH cleanly" });
  if (isLargeWarm(s)) return make("ready", { detail: `Left as it is — its cache lasts until ${hhmm(s.warm!)}` });
  if (held) return make("ready", { detail: held });
  if (prev?.compacted) return make("ready", { detail: prev.detail });
  if (s.owner === "baton" && (s.jobs?.length || s.timers?.length)) return make("standby", {});
}

/** What would be prepared right now, without changing anything. */
export function preview(o: { short?: boolean } = {}): SleepItem[] {
  const out: Entry[] = [];
  for (const s of hub.all()) {
    if (s.archived) continue;
    if (s.owner === "external") out.push(outside(s));
    else if (s.status === "waiting") out.push(waits(s));
    else if (isWorking(s))
      out.push(
        entry(s, "wrapping", {
          needsResume: true,
          detail: isAcp(s)
            ? "Will finish or pause, then resume on wake"
            : isLargeWarm(s) && !o.short
              ? `Will wrap up, then compact (${thousands(s.ctxUsed)} tokens)`
              : "Will wrap up and resume on wake",
        }),
      );
    else if (s.status === "idle") {
      const was = owed.get(s.uid),
        e = idlePlan(s, !!o.short, was);
      if (e?.state === "compacting") e.detail = `Will compact ${thousands(s.ctxUsed)} tokens before its cache expires`;
      if (e?.state === "closing") e.detail = "Will close SSH cleanly before sleep";
      if (was) out.push({ ...(e || entry(s, "paused")), state: "paused", detail: was.detail || STILL });
      else if (e) out.push(e);
    }
  }
  return out.map(toPublic);
}
const STILL = "Still paused — “I'm back” lets it go on";
export const look = (o: { short?: boolean } = {}) => state(o);

/** The timers of the agents that run now. They live in those processes, and stand still or end with them. */
function snapshotTimers() {
  const n = now();
  for (const s of hub.all()) {
    if (s.private || s.owner !== "baton") continue;
    for (const { id, at, cron, set, text } of hub.timersOf(s.uid)) {
      const next = cron ? nextTime(cron, n) : at;
      if (next && next > n - 60_000) trackedTimers.set(`${s.uid}:${id}`, { uid: s.uid, id, at: next, text, cron, set });
    }
  }
}

function clearTimersFor(uid: string) {
  const t = wrapTimers.get(uid);
  if (t) {
    clearTimeout(t);
    wrapTimers.delete(uid);
  }
}
/** Tells a working agent something in the middle of its turn, and remembers whether it has heard it. */
const inform = (uid: string, text: string) =>
  hub
    .steerForSleep(uid, text)
    .then((heard) => {
      const e = getEntry(uid);
      if (heard && e) e.told = true;
    })
    .catch((e) => log("sleep steer", e));

// ---------------------------------------------------------------- countdown ("Leaving in X min")
export async function startCountdown(
  p: { minutes?: number; leaveAt?: number; quitAfter?: boolean; short?: boolean } = {},
): Promise<SleepState> {
  const target = Number.isFinite(p.leaveAt) ? Number(p.leaveAt) : now() + Math.max(1, Math.min(720, Number(p.minutes) || 10)) * 60_000;
  if (target - now() <= LEAD_MS) return startPrepare({ quitAfter: p.quitAfter, short: p.short });
  clearTimers();
  setAside();
  clearEntries();
  reset("countdown");
  leaveAt = target;
  startedAt = now();
  quitAfter = p.quitAfter === true;
  short = p.short === true;

  const mins = Math.max(1, Math.round((target - now()) / 60_000)),
    atText = hhmm(target),
    waitingLeadSet = team.waitingLeads();
  for (const s of hub.all()) {
    if (s.archived) continue;
    const prev = owed.get(s.uid);
    if (s.owner === "external") putEntry(outside(s));
    else if (s.status === "waiting") putEntry(waits(s));
    else if (isWorking(s)) {
      putEntry(entry(s, "watching", { needsResume: true, open: true, since: now(), detail: `Notified of ${atText} departure` }));
      if (!waitingLeadSet.has(s.uid)) inform(s.uid, sleepCountdownMsg(atText, mins));
    } else if (s.status === "idle") {
      const e = idlePlan(s, short, prev);
      if (!e || e.state === "closing") continue; // the connection is still of use until then
      putEntry(e);
      if (e.state === "compacting") compactOne(s.uid);
    }
  }
  show();
  return state();
}

// ---------------------------------------------------------------- immediate prepare ("I'm leaving")
export async function startPrepare(p: { quitAfter?: boolean; short?: boolean } = {}): Promise<SleepState> {
  const was = phase === "countdown" ? { quitAfter, short, leaveAt } : undefined,
    prevs = new Map<string, Entry>();
  clearTimers();
  setAside();
  for (const e of [...owed.values(), ...allEntries()]) if (e.state === "compacting" || e.compacted || e.open) prevs.set(e.uid, e);
  clearEntries();
  reset("preparing");
  plannedAt = was?.leaveAt;
  startedAt = now();
  quitAfter = p.quitAfter ?? was?.quitAfter ?? false;
  short = p.short ?? was?.short ?? false;
  if (asleep) {
    // The countdown ended in the closed Mac.
    slept = true;
    sleptAt = recentSleepAt;
  }

  snapshotTimers();
  const waitingLeadSet = team.waitingLeads(),
    workingChildrenByLead = new Set<string>();
  for (const s of hub.all()) if (s.lead && isWorking(s)) workingChildrenByLead.add(s.lead);

  // Unblock any lead stuck in wait_for_agents so it finishes cleanly and can compact.
  if (waitingLeadSet.size) team.unblockWaitsForSleep();

  for (const s of hub.all()) {
    if (s.archived) continue;
    const prev = prevs.get(s.uid);
    if (prev && getCompacting(prev, s)) putEntry(prev);
    else if (hub.isQuiet(s.uid))
      putEntry(
        entry(s, "compacting", {
          ...kept(prev),
          wasWorking: false,
          needsResume: hub.hasQueue(s.uid) || !!prev?.open,
          preTokens: s.ctxUsed,
          since: now(),
          detail: "Being summarized already",
        }),
      );
    else if (s.owner === "external") putEntry(outside(s));
    else if (s.status === "waiting") putEntry(waits(s));
    else if (isWorking(s)) {
      const waited = waitingLeadSet.has(s.uid),
        // If this lead was only inside wait_for_agents waiting on paused children, children resume first and team.ts wakes the lead.
        onKids = waited && workingChildrenByLead.has(s.uid);
      wrapUp(s, {
        needsResume: !onKids,
        open: !onKids,
        leadWaited: onKids || undefined,
        told: waited || undefined,
        detail: isAcp(s) ? "Waiting briefly for turn to finish" : "Wrapping up current step",
      });
      if (!waited) inform(s.uid, SLEEP_WRAP);
    } else if (s.status === "idle") {
      const e = idlePlan(s, short, prev);
      if (!e) continue;
      putEntry(e);
      if (e.state === "compacting") compactOne(s.uid);
      else if (e.state === "closing" || (s.place && hub.hasDriver(s.uid))) closeRemote(s.uid);
    }
  }
  // Paused before, and nothing else to do for them: they go on together with the others.
  for (const [uid, e] of [...owed])
    if (hub.view(uid)) putEntry({ ...e, state: "ready", detail: "Still paused from before — will resume on wake" });
  owed.clear();
  show();
  checkReady();
  return state();
}
/** Its summary has begun during the countdown and is not there yet. */
const getCompacting = (e: Entry, s: Session) =>
  e.state === "compacting" && s.owner !== "external" && (s.status === "idle" || s.status === "working");

/** Gives a working agent some time to end its turn; then it is paused. */
function wrapUp(s: Session, x: Partial<Entry>) {
  const budget = isAcp(s) ? ACP_WRAP_MS : WRAP_MS,
    t = now();
  putEntry(entry(s, "wrapping", { wasWorking: true, needsResume: true, open: true, since: t, wrapUntil: t + budget, ...x }));
  armWrapTimeout(s.uid, budget);
}

function armPauseFallback(uid: string) {
  clearTimersFor(uid);
  wrapTimers.set(
    uid,
    setTimeout(
      () => {
        wrapTimers.delete(uid);
        const cur = getEntry(uid);
        if (!cur || cur.state !== "wrapping") return;
        const s = hub.view(uid);
        if (!s || s.status === "idle" || !hub.hasDriver(uid)) return finishAfterTurn(uid);
        cur.stuck = true;
        cur.state = !short && cur.ctxUsed && cur.ctxUsed >= LARGE ? "handoff" : "ready";
        cur.detail = "Did not finish pausing in time — will recover on wake";
        checkReady();
      },
      Math.min(10_000, Math.max(500, WRAP_MS)),
    ),
  );
}

function pauseWrapping(uid: string) {
  clearTimersFor(uid);
  const e = getEntry(uid);
  if (!e || e.state !== "wrapping") return Promise.resolve();
  const s = hub.view(uid);
  if (!s || s.status === "idle" || !hub.hasDriver(uid)) {
    finishAfterTurn(uid);
    return Promise.resolve();
  }
  e.detail = "Pausing turn";
  emitState();
  armPauseFallback(uid);
  return hub
    .pauseForSleep(uid)
    .catch((err) => log("sleep pause", err))
    .finally(() => {
      const cur = getEntry(uid),
        nowS = hub.view(uid);
      if (cur && cur.state === "wrapping" && (!nowS || nowS.status === "idle" || !hub.hasDriver(uid))) finishAfterTurn(uid);
    });
}

function armWrapTimeout(uid: string, ms: number) {
  clearTimersFor(uid);
  wrapTimers.set(
    uid,
    setTimeout(() => {
      wrapTimers.delete(uid);
      pauseWrapping(uid);
    }, ms),
  );
}

function compactOne(uid: string) {
  const s = hub.view(uid),
    e = getEntry(uid);
  if (!s || !e) return;
  e.state = "compacting";
  e.preTokens = s.ctxUsed;
  e.since = now();
  e.detail = `Compacting ${thousands(s.ctxUsed)} tokens`;
  show();
  hub
    .shrink(uid, "Summarized before sleep.", { keep: SLEEP_KEEP, ignoreQueue: true })
    .then((started) => {
      if (started) return;
      const cur = getEntry(uid);
      if (!cur || cur.state !== "compacting") return;
      const latest = hub.view(uid);
      cur.state = latest && isLargeWarm(latest) ? "handoff" : "ready";
      cur.detail = cur.state === "handoff" ? "Could not compact — will use handoff on wake" : undefined;
      if (phase !== "countdown" && latest?.place && hub.hasDriver(uid)) closeRemote(uid);
      else checkReady();
    })
    .catch((err) => {
      log("sleep compact", err);
      const cur = getEntry(uid);
      if (cur && cur.state === "compacting") {
        cur.state = "handoff";
        cur.detail = "Compaction failed — will use handoff on wake";
        checkReady();
      }
    });
}

function closeRemote(uid: string) {
  const e = getEntry(uid);
  if (!e) return;
  e.state = "closing";
  e.detail = "Closing SSH cleanly";
  if (e.jobs?.length) e.ended = e.open = e.needsResume = true; // they end with the connection, and nobody else would tell it
  emitState();
  hub
    .release(uid)
    .catch((err) => log("sleep release remote", err))
    .finally(() => {
      const cur = getEntry(uid);
      if (!cur || cur.state !== "closing") return;
      cur.state = "ready";
      cur.detail = cur.compacted ? cur.detail : "SSH closed cleanly";
      show();
      checkReady();
    });
}

/**
 * Its turn is over while the owner leaves. Does it have to be told to go on later? Not when the owner has stopped it, and not when it was
 * finished: it says so itself, or it had not even heard that somebody leaves.
 */
function conclude(e: Entry, r: { error?: string; stopped?: boolean; cancelled?: boolean; sleepPaused?: boolean }) {
  if (r.stopped) e.open = false;
  else if (r.sleepPaused || r.cancelled) e.open = e.halted = true;
  else if (r.error) {
    e.open = true;
    e.unplanned = lostNet(r.error);
  } else if (!e.leadWaited) {
    e.open = !!e.told && !saysDone(hub.lastWords(e.uid, e.since || 0));
    e.wrapped = e.open;
    e.woke = undefined; // it has seen to that itself
  }
}
/** Ready, or first summarized or disconnected: what is left to do for an agent that does not work any more. */
function finishAfterTurn(uid: string) {
  clearTimersFor(uid);
  const e = getEntry(uid),
    s = hub.view(uid);
  if (!e) return;
  if (!s) {
    e.state = "ready";
    e.needsResume = false;
    return checkReady();
  }
  e.ctxUsed = s.ctxUsed || undefined;
  e.needsResume = !!e.open || hub.hasQueue(uid);
  const { jobs, timers } = entry(s, "ready");
  if (!e.ended) e.jobs = jobs;
  e.timers = timers;
  if (isLargeWarm(s) && !short) {
    if (canCompactNow(s)) return compactOne(uid);
    e.state = "handoff";
    e.detail = handoff(s);
  } else {
    e.state = "ready";
    e.detail = e.open
      ? isLargeWarm(s)
        ? `Paused, and left as it is — its cache lasts until ${hhmm(s.warm!)}`
        : "Paused — will resume on wake"
      : e.needsResume
        ? "Queued message will be sent on wake"
        : "Finished — nothing left to do";
  }
  if (phase !== "countdown" && s.place && hub.hasDriver(uid)) return closeRemote(uid);
  checkReady();
}

function checkReady() {
  show();
  if (phase !== "preparing") return;
  if (allEntries().some((e) => e.state === "wrapping" || e.state === "compacting" || e.state === "closing")) return;

  phase = "ready";
  readyAt = now();
  sleptAt ||= now();
  hub.stopKeepAwake();
  show();
  hub.emit({
    t: "notify",
    kind: "note",
    id: `sleep-ready-${readyAt}`,
    title: quitAfter ? "Ready — quitting Baton" : "Safe to close the Mac",
    body: readySummary(),
    told: true, // Mac notification only; never ring phones
  });
  if (quitAfter) {
    setTimeout(() => {
      if (phase !== "ready" || !quitAfter) return;
      hub.emit({ t: "quit" }); // the app ends too: without a word it would take this for a crash and start another core
      quitCore().catch((e) => log("sleep quit", e));
    }, 600);
  }
}

// ---------------------------------------------------------------- user controls during sleep flow
export async function stopOne(uid: string): Promise<SleepState> {
  await pauseWrapping(uid);
  return state();
}

export async function skipWrap(): Promise<SleepState> {
  const wrapping = allEntries().filter((e) => e.state === "wrapping");
  await Promise.allSettled(wrapping.map((e) => pauseWrapping(e.uid)));
  return state();
}

/** The report goes away. Who has not gone on yet stays in `owed`, and in the list of the sheet. */
export function dismiss(): SleepState {
  if (phase === "returned") {
    setAside();
    clearEntries();
    reset("awake");
    show();
  }
  return state();
}

export async function cancel(): Promise<SleepState> {
  const was = phase;
  clearTimers();
  if (was === "returned") return dismiss();
  if (was === "countdown") {
    // Some have ended their turn early because of it: they go on now. Those that still work hear that there is time after all.
    if (allEntries().some((e) => e.open && e.state !== "watching")) return resumeNow(); // which tells both
    for (const e of allEntries()) if (e.state === "watching" && e.told) inform(e.uid, SLEEP_STAYS);
    clearEntries();
    reset("awake");
    show();
    return state();
  }
  if (was === "preparing" || was === "ready") return resumeNow();
  if (was === "resuming") {
    // Not now, but not forgotten either.
    for (const e of allEntries())
      if (e.needsResume) {
        e.state = "paused";
        e.detail = STILL;
      }
    arrive(false);
  }
  return state();
}

/** Explicit "I'm back" confirmation: works in every phase (including ready, returned, and awake) to guarantee all paused or interrupted sessions resume. */
export async function resumeNow(): Promise<SleepState> {
  clearTimers();
  const was = phase;
  quitAfter = false;
  asleep = false; // somebody is here
  if (was === "awake") {
    clearEntries();
    reset("resuming");
    sleptAt = lastSleptAt || now() - 12 * 3600_000;
  } else sleptAt ||= lastSleptAt || startedAt || readyAt || now();
  for (const [uid, e] of [...owed]) if (hub.view(uid)) putEntry(e);
  owed.clear();
  for (const e of allEntries())
    if (e.needsResume && (e.state === "error" || e.state === "waiting_machine" || e.state === "paused")) {
      e.state = "resuming";
      e.detail = "Trying again";
      e.tries = 0;
    }
  wokeAt ||= now();
  phase = "resuming";
  manualResume = true;
  resumeAttempt = 0;
  show();
  for (let i = 0; resumingNow && i < 400; i++) await Bun.sleep(25); // one that goes on by itself is at it: its end first
  await tryResume(true, true);
  return state();
}
/** "Safe to close", and then the owner did not go. What was held back for the lid goes on. */
function stay(why: string) {
  log("sleep", `the owner stays (${why})`);
  clearTimers();
  phase = "resuming";
  wokeAt = now();
  manualResume = false;
  resumeAttempt = 0;
  show();
  hub.emit({
    t: "toast",
    level: "info",
    text: "You are still here, so your agents go on. Press “I'm leaving” again before you close the Mac.",
  });
  tryResume(true).catch((e) => log("sleep stay", e));
}

function clearTimers() {
  for (const t of wrapTimers.values()) clearTimeout(t);
  wrapTimers.clear();
  for (const t of [resumeTimer, machineTimer, bootTimer]) if (t) clearTimeout(t);
  resumeTimer = machineTimer = bootTimer = null;
}

// ---------------------------------------------------------------- wake, network & auto-resume
/** Any answer from one of them will do, also a refusal. The login page of a Wi-Fi cannot give one: it has no certificate for these names. */
const PROBES = (process.env.BATON_SLEEP_PROBE || "https://api.anthropic.com/ https://api.openai.com/").split(" ");
async function checkOnline(): Promise<boolean> {
  if (forcedOnline !== null) return forcedOnline;
  if (swiftOnline === false) return false;
  return Promise.any(PROBES.map((u) => fetch(u, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(5000) }))).then(
    () => true,
    () => false,
  );
}

export function onSystemEvent(p: { kind?: string; online?: boolean }) {
  if (p.kind === "sleep") {
    recentSleepAt = now();
    snapshotTimers();
    if (phase === "preparing" || phase === "ready") {
      if (!asleep) sleptAt = now();
      slept = true;
      save();
    }
    asleep = true;
    return;
  }
  if (p.kind === "network") {
    swiftOnline = p.online === true;
    if (forcedOnline !== null) forcedOnline = swiftOnline;
    online = swiftOnline;
    emitState();
    if (swiftOnline && phase === "resuming") again(0);
    return;
  }
  if (p.kind === "wake") {
    recentWakeAt = now();
    asleep = false;
    handleWake("shell").catch((e) => log("sleep wake", e));
  }
}

export function onMachineConnected(id: string) {
  if (phase !== "resuming") return;
  if (allEntries().some((e) => e.state === "waiting_machine" && e.place === id)) {
    resumeRemote().catch((e) => log("sleep remote resume", e));
  }
}

async function handleWake(source: "shell" | "clock" | "boot") {
  log("sleep", `wake detected (${source}), phase=${phase}`);
  const left = phase === "preparing" || phase === "ready" || (phase === "countdown" && leaveAt && now() >= leaveAt);
  if (left || phase === "resuming") {
    clearTimers();
    // Before the first sleep nothing was said about one: then it began when everything was ready, or while it was still being prepared.
    sleptAt ||= recentSleepAt || readyAt || leaveAt || startedAt || now();
    wokeAt = now();
    if (source !== "boot") slept = true;
    quitAfter = false;
    phase = "resuming";
    resumeAttempt = 0;
    show();
    return tryResume();
  }
  if (phase === "countdown") return;
  // Unplanned sleep while awake or returned: check missed reminders, overdue timers, and any turns that error around wake.
  const since = recentSleepAt || now() - JUMP_MS;
  sleptAt = lastSleptAt = since;
  slept = true;
  wokeAt = now();
  snapshotTimers();
  setTimeout(() => {
    if (phase === "awake" || phase === "returned") recoverAfterUnplanned(since).catch((e) => log("sleep unplanned", e));
  }, SETTLE_MS);
}

async function recoverAfterUnplanned(since: number) {
  if (asleep) return; // closed again meanwhile: the next wake looks after it
  if (!(await checkOnline())) {
    // Re-check once network is back.
    setTimeout(
      () => (phase === "awake" || phase === "returned") && recoverAfterUnplanned(since).catch(() => {}),
      Math.min(5000, SETTLE_MS * 2),
    );
    return;
  }
  const fired = relay.catchUpAfterSleep(since);
  if (fired) hub.emit({ t: "toast", level: "info", text: `Back from sleep — ran ${plural(fired, "missed reminder")}` });
  nudgeLater(collectOverdueTimers(since));
}

/** Everybody has been told, or is left alone for now. From here on the entries follow what becomes of them. */
function arrive(manual: boolean) {
  manualResume = manual;
  lastSleptAt = sleptAt || lastSleptAt || now();
  wokeAt ||= now();
  checkedAt = now();
  phase = "returned";
  leaveAt = undefined;
  quitAfter = false;
  trackedTimers.clear();
  for (const e of allEntries()) {
    const s = hub.view(e.uid);
    if (e.state === "external")
      dropEntry(e.uid); // it never was in Baton's hands
    else if (e.needsResume) e.story = storyOf(e);
    else if (e.state === "waiting") e.askedAt ||= now();
    else if (s && isWorking(s) && ["wrapping", "watching", "closing"].includes(e.state)) goesOn(e, s);
    else if (["standby", "ready", "handoff", "wrapping", "watching", "closing"].includes(e.state)) calm(e);
  }
  slept = closed = short = false; // told. What happens from now on is another story, and the next departure another choice
  const text = report();
  if (manual || !text.startsWith("All clear")) hub.emit({ t: "toast", level: "info", text });
  show();
}
/** Nothing had to be done for it on the way back. It stays in the report only when something of it was running. */
function calm(e: Entry) {
  if (!e.jobs?.length && !e.timers?.length) return dropEntry(e.uid);
  e.state = "standby";
  e.detail = e.jobs?.length ? "Idle — see whether its command still runs" : undefined;
}
/** Tries once more after this time, instead of what was planned before. */
function again(ms: number, manual = manualResume) {
  if (resumeTimer) clearTimeout(resumeTimer);
  resumeTimer = setTimeout(() => {
    resumeTimer = null;
    tryResume(false, manual).catch((e) => log("sleep retry", e));
  }, ms);
}

async function tryResume(immediate = false, manual = false) {
  if (resumingNow || phase !== "resuming") return;
  resumingNow = true;
  try {
    if (!immediate && (await napping())) return again(Math.max(500, SETTLE_MS * 5), manual);
    const netUp = await checkOnline();
    if (phase !== "resuming") return;
    online = netUp;
    emitState();
    if (!netUp) {
      if (!offlineSince) log("sleep", "no network yet");
      offlineSince ||= now();
      return again(Math.max(500, SETTLE_MS) * (resumeAttempt++ < 20 ? 1 : 5), manual);
    }
    if (offlineSince) log("sleep", `online after ${Math.round((now() - offlineSince) / 1000)} s`);
    offlineSince = 0;
    if (!immediate) {
      await Bun.sleep(SETTLE_MS);
      if (phase !== "resuming") return;
      if (asleep) return again(Math.max(500, SETTLE_MS * 5), manual);
    }
    const since = sleptAt || recentSleepAt || startedAt || now();
    wokeAt ||= now();
    if (manual) sweep();

    // A timer that came due belongs to what its agent hears first. Agents that hear nothing get it by itself.
    const rest: TrackedTimer[] = [];
    for (const t of collectOverdueTimers(since)) {
      const e = getEntry(t.uid);
      if (!e?.needsResume) rest.push(t);
      else {
        e.open = true;
        (e.due ||= []).push({ at: t.at, text: t.text });
        nudgedTimers.add(`${t.uid}:${t.at}`);
      }
    }

    // 1. Resume local sessions marked needsResume.
    for (const e of allEntries()) {
      if (!e.needsResume || e.place || e.state === "error" || e.state === "paused") continue;
      if (phase !== "resuming") return; // the owner wants them to stay paused
      if (asleep) return again(Math.max(500, SETTLE_MS * 5), manual); // closed again: the others hear of it another time
      const s = hub.view(e.uid);
      if (!s) {
        dropEntry(e.uid);
        continue;
      }
      if (s.status === "working" || s.status === "waiting") {
        // If the lid closed while a turn was still wrapping/compacting, interrupt it before resuming if its cache expired.
        if (s.status === "working" && s.ctxUsed >= LARGE && s.warm && s.warm < now()) await hub.pauseForSleep(e.uid).catch(() => {});
        else if (await stillAtIt(e, s)) continue;
      }
      await tell(e);
    }

    // 2. Wake team leads whose children are already done.
    team.resumeTeam();

    // 3. Fire missed one-shot reminders / triggers (repeating schedules stay on their skip rule).
    overdueCount = relay.catchUpAfterSleep(since);

    // 4. Nudge any overdue agent-internal timers (ScheduleWakeup / CronCreate).
    nudgeLater(rest);

    // 5. Resume remote SSH sessions (or hold cleanly if waiting on login / reachability).
    await resumeRemote();
    if (phase !== "resuming") return;
    if (asleep) return again(Math.max(500, SETTLE_MS * 5), manual);
    if (allEntries().some((e) => e.state === "waiting_machine" || e.state === "resuming")) {
      show();
      return scheduleMachineRetry();
    }
    log("sleep", `everybody told ${Math.round((now() - (wokeAt || now())) / 1000)} s after the wake`);
    arrive(manual);
  } finally {
    resumingNow = false;
  }
}

/** It works already, or asks something: nobody has to tell it anything. */
function goesOn(e: Entry, s: Session) {
  e.needsResume = e.open = false;
  e.state = s.status === "waiting" ? "waiting" : "resumed";
  e.detail = s.status === "waiting" ? s.statusText || "Waiting for your answer" : ALREADY;
  e.askedAt = now();
}
/**
 * The lid was closed before it was done, or the departure is off: it still works, but it has been told to come to an end and that it will hear
 * when to go on. So it hears that now, in the middle of its turn. False: that turn has just ended, and it has to be told like the others.
 */
async function stillAtIt(e: Entry, s: Session): Promise<boolean> {
  if (s.status === "working" && e.told && !(await hub.steerForSleep(e.uid, slept ? resumeText(e) : SLEEP_STAYS).catch(() => false))) {
    const now_ = hub.view(e.uid);
    if (!now_ || (now_.status !== "working" && now_.status !== "waiting")) return false;
  }
  goesOn(e, hub.view(e.uid) || s);
  return true;
}
/** On an explicit "I'm back", look also at the live sessions: queued messages, disconnect errors, and who is active right now. */
function sweep() {
  const n = now(),
    recent = (t: number) => n - t < 36 * 3600_000;
  for (const s of hub.all()) {
    if (s.archived || s.owner === "external" || s.private) continue;
    const e = getEntry(s.uid),
      drop = recentNetDrops.get(s.uid),
      cut = (s.status === "error" && lostNet(s.statusText) && recent(s.updated)) || (s.status === "idle" && !!drop && recent(drop.at)),
      queued = s.status === "idle" && hub.hasQueue(s.uid);
    if (e?.state === "resuming") continue;
    if (cut || queued)
      putEntry({
        ...entry(s, "resuming"),
        ...kept(e),
        needsResume: true,
        ...(cut ? { open: true, unplanned: true, wasWorking: true, since: drop?.at || s.updated } : {}),
        detail: cut ? "Recovering from disconnect" : "Sending queued message",
      });
    else if (isWorking(s) || s.status === "waiting") {
      const x = e || entry(s, "resumed");
      goesOn(x, s);
      putEntry(x);
    }
  }
}

/** Tells one agent to go on, and leaves everything as it was when that is not possible: also a message that waits is still there then. */
async function tell(e: Entry): Promise<void> {
  e.state = "resuming";
  e.detail = e.place ? `Reconnecting to ${placeOf(e.place).name}` : "Resuming";
  e.askedAt = now();
  emitState();
  try {
    const at = await resumeOne(e);
    recentNetDrops.delete(e.uid);
    e.needsResume = e.open = e.unplanned = false;
    e.asked = e.due = e.story = e.woke = e.halted = undefined;
    e.state = "resuming";
    if (at !== e.uid) {
      dropEntry(e.uid); // the rest of its story is that of the new session
      e.uid = at;
      e.moved = true;
    }
    putEntry(e);
    follow(at);
  } catch (err: any) {
    e.state = "error";
    e.detail = whyNot(err);
    hub.note(e.uid, "warn", "Could not auto-resume after sleep", e.detail);
  }
}
const whyNot = (err: any) => {
  const ask = err instanceof hub.Refused ? err.verdict.confirm : undefined;
  return clip(ask?.length ? `Needs your yes: ${ask.map((x) => x.title).join(" ")}` : String(err?.message || err), 160);
};
/** Gives back the session in which it has arrived. */
async function resumeOne(e: Entry): Promise<string> {
  // Its unfinished turn comes first, as it would have without the pause. What waits behind it follows when that is over.
  if (e.open) return pass(e.uid, resumeText(e), { relayed: true });
  const q = hub.takeFirst(e.uid);
  if (!q) return e.uid;
  try {
    if (!q.images?.length) return await pass(e.uid, q.text, { relayed: true });
    await hub.send(e.uid, q.text, q.images, "queue", undefined, true, true);
    return e.uid;
  } catch (err) {
    hub.giveBack(e.uid, q);
    throw err;
  }
}
function resumeText(e: Entry): string {
  const story = storyOf(e);
  return sleepResumeMsg({
    ...story,
    cut: e.unplanned,
    wrapped: e.wrapped,
    halted: e.halted,
    woke: e.woke,
    jobs: e.jobs,
    ended: e.ended,
    due: e.due,
    kept: [...orphans.values()].filter((t) => t.uid === e.uid),
    asked: story.how === "closed" ? e.asked : undefined,
  });
}

async function resumeRemote(): Promise<void> {
  for (const e of allEntries()) {
    if (!e.needsResume || !e.place || e.state === "error" || e.state === "paused") continue;
    if (phase !== "resuming" || asleep) return;
    const s = hub.view(e.uid);
    if (!s) {
      dropEntry(e.uid);
      continue;
    }
    if ((s.status === "working" || s.status === "waiting") && (await stillAtIt(e, s))) continue;
    let place;
    try {
      place = placeOf(e.place);
    } catch {
      e.state = "error";
      e.detail = "Unknown machine";
      continue;
    }
    const openOk = await sshOpen(place).catch(() => false);
    if (!openOk) {
      e.state = "waiting_machine";
      e.detail = `Waiting for ${place.name} login`;
      continue;
    }
    const ping = place.ssh ? await sshAsk(place, "exit 0", { timeout: 8000 }).catch(() => ({ ok: false, out: "" })) : { ok: true, out: "" };
    if (!ping.ok) {
      e.state = "waiting_machine";
      e.detail = `Waiting for ${place.name} to be reachable`;
      continue;
    }
    await tell(e);
  }
  const stillWaiting = allEntries().some((e) => e.state === "waiting_machine" || e.state === "resuming");
  if (!stillWaiting && phase === "resuming" && !resumingNow) arrive(false);
  else show();
}

function scheduleMachineRetry() {
  if (machineTimer) return;
  machineTimer = setTimeout(
    () => {
      machineTimer = null;
      if (phase !== "resuming") return;
      if (!allEntries().some((e) => e.state === "waiting_machine")) return;
      (asleep ? Promise.resolve() : resumeRemote())
        .catch((e) => log("sleep remote retry", e))
        .finally(() => {
          if (phase === "resuming" && allEntries().some((e) => e.state === "waiting_machine")) scheduleMachineRetry();
        });
    },
    Math.min(15_000, Math.max(1000, SETTLE_MS * 3)),
  );
}

// ---------------------------------------------------------------- what becomes of those that were told
/** Told, at work, done, or failed? Only what has come from the agent itself since then counts. */
function follow(uid: string) {
  const e = getEntry(uid);
  if (!e?.askedAt || e.needsResume || !["resuming", "sent", "resumed", "waiting"].includes(e.state)) return;
  const end = ends.get(uid),
    was = e.state;
  if (end && end.at >= e.askedAt) {
    e.state = end.error ? "error" : "done";
    e.detail = end.error
      ? clip(end.error, 160)
      : e.moved
        ? "Went on in a new session, and its turn is over"
        : "Went on, and its turn is over";
  } else if ((signs.get(uid) || 0) >= e.askedAt) {
    if (was === "resumed" || was === "waiting") return;
    e.state = "resumed";
    e.detail = e.moved ? "Working, in a new session" : "Working";
  } else if (was === "resuming") {
    e.state = "sent";
    e.since = e.askedAt;
    e.detail = undefined;
  } else return;
  if (phase === "returned" || phase === "resuming") show();
}
/** The connection broke again right after it went on. A few times that is tried again without the owner. */
function onceMore(uid: string, error: string): boolean {
  const e = getEntry(uid);
  if (!e?.askedAt || e.needsResume || !lostNet(error) || now() - e.askedAt > 10 * 60_000 || (e.tries || 0) >= TRIES) return false;
  if (phase !== "returned" && phase !== "resuming") return false;
  e.tries = (e.tries || 0) + 1;
  e.needsResume = e.open = e.unplanned = true;
  e.since = now();
  e.state = "resuming";
  e.detail = "Lost its connection again — trying once more";
  phase = "resuming";
  show();
  again(SETTLE_MS * 2 * e.tries, false);
  return true;
}

// ---------------------------------------------------------------- timers of the agents
/** Timers that came due while nothing could run, and that have not run since. */
function collectOverdueTimers(since: number): TrackedTimer[] {
  const n = now(),
    out: TrackedTimer[] = [],
    seen = new Set<string>();
  const add = (t: TrackedTimer) => {
    const k = `${t.uid}:${t.at}`,
      s = hub.view(t.uid);
    if (t.cron || seen.has(k) || nudgedTimers.has(k) || t.at < since - 60_000 || t.at > n) return;
    // When its agent has done something after that moment, the timer has rung. Work that moved on has taken its timers along.
    if (!s || s.next || s.updated > t.at + 5_000) return;
    seen.add(k);
    out.push(t);
  };
  for (const [k, t] of [...trackedTimers]) {
    if (t.at > n) continue;
    add(t);
    trackedTimers.delete(k);
  }
  for (const s of hub.all()) {
    if (s.private || s.archived || s.owner === "external") continue;
    for (const tm of hub.timersOf(s.uid)) if (tm.at) add({ uid: s.uid, id: tm.id, at: tm.at, text: tm.text });
  }
  return out;
}

/** The processes ring by themselves when they still can, a moment after the wake. The others hear of their timers from Baton. */
function nudgeLater(list: TrackedTimer[]) {
  if (!list.length) return;
  const wakeAt = now();
  setTimeout(async () => {
    for (const t of list) {
      const k = `${t.uid}:${t.at}`,
        s = hub.view(t.uid);
      if (holding() || asleep) trackedTimers.set(`${t.uid}:${t.id}`, t);
      else if (!nudgedTimers.has(k) && s && !s.archived && s.status === "idle" && s.updated <= wakeAt + 1000) {
        nudgedTimers.add(k);
        await ring(t, false);
      }
    }
  }, TIMER_GRACE_MS);
}
async function ring(t: TrackedTimer, gone: boolean) {
  const s = hub.view(t.uid);
  if (!s) return;
  const e = entry(s, "resuming", { ...kept(getEntry(t.uid)), askedAt: now(), detail: "Its timer was due" });
  try {
    const at = await pass(t.uid, sleepTimerMsg(clock(t.at), t.text, gone), { relayed: true });
    if (phase !== "returned" && phase !== "resuming") return;
    dropEntry(t.uid);
    putEntry({ ...e, uid: at, moved: at !== t.uid });
    follow(at);
  } catch (err) {
    log("sleep timer nudge", err);
  }
}

/** Is the timer still set? Its agent may have changed its mind since. */
const stillSet = (t: TrackedTimer) =>
  hub
    .timersOf(t.uid)
    .some((x) => (x.id === t.id || !t.id) && (t.cron ? x.cron === t.cron && now() - (t.set || now()) < 7 * 86400_000 : x.at === t.at));
/** Timers whose process ended with Baton. Claude Code may have brought them back with the session: then they ring there first. */
async function ringOrphans() {
  const n = now();
  for (const [k, t] of [...orphans]) {
    if (t.at > n) continue;
    const s = hub.view(t.uid);
    if (s && !s.archived && !s.next && s.owner !== "external" && stillSet(t)) {
      const rang = (stirredAt.get(t.uid) || 0) >= t.at - 1000;
      if (!rang) {
        if (s.status !== "idle" || (hub.hasDriver(t.uid) && n - t.at < OWN_TIMER_MS)) continue; // later
        nudgedTimers.add(`${t.uid}:${t.at}`);
        await ring(t, true);
      }
      const next = t.cron && nextTime(t.cron, n);
      if (next) {
        t.at = next;
        continue;
      }
    }
    orphans.delete(k);
    save();
  }
}

// ---------------------------------------------------------------- hooks from hub
function maybeUnplanned(
  uid: string,
  reason: string | undefined,
  opts: { wasWorking?: boolean; stopped?: boolean; limit?: boolean; held?: boolean; paid?: boolean },
) {
  if (phase === "preparing" || phase === "ready") return;
  if (opts.stopped || opts.limit || opts.held || opts.paid) return;
  if (reason && AUTH_ERR.test(reason)) return;
  const s = hub.view(uid);
  if (!s || s.archived) return;
  // A socket error can fire 1ms after wake before the 5s heartbeat ticks: check wall-clock jump directly too.
  if (now() - lastTick > JUMP_MS) {
    recentSleepAt = lastTick;
    recentWakeAt = now();
    lastTick = recentWakeAt;
  }
  const nearSleep =
    (recentWakeAt > 0 && now() - recentWakeAt < UNPLANNED_WIN_MS) || (recentSleepAt > 0 && now() - recentSleepAt < UNPLANNED_WIN_MS);
  const tracked = activeNow.has(uid) || opts.wasWorking;
  if (!tracked) return;
  if (!nearSleep && !(reason && NET_ERR.test(reason) && swiftOnline === false)) return;
  if (!reason && !nearSleep) return;

  const existing = getEntry(uid);
  if (existing && (existing.state === "resuming" || existing.state === "waiting_machine")) return;
  // A report that nobody has dismissed for a while is an old story.
  if (phase === "returned" && now() - (checkedAt || 0) > 10 * 60_000) {
    setAside();
    clearEntries();
  }
  if (phase === "awake" || phase === "returned") {
    if (phase === "awake" || !allEntries().length) reset("resuming");
    phase = "resuming";
    resumeAttempt = 0;
  }
  if (nearSleep) slept = true;
  sleptAt ||= recentSleepAt || now();
  putEntry(
    entry(s, "resuming", {
      wasWorking: true,
      needsResume: true,
      open: true,
      unplanned: true,
      since: now(),
      detail: "Interrupted by sleep — will resume online",
    }),
  );
  show();
  tryResume().catch((e) => log("sleep unplanned resume", e));
}

function onTurnEnd(
  uid: string,
  r: { error?: string; limit?: boolean; cancelled?: boolean; stopped?: boolean; sleepPaused?: boolean; held?: boolean; paid?: boolean },
) {
  const wasTracked = activeNow.delete(uid),
    e = getEntry(uid);
  if (phase === "preparing" && e && (e.state === "wrapping" || e.state === "waiting")) {
    if (e.state === "wrapping") conclude(e, r);
    return finishAfterTurn(uid);
  }
  if (phase === "countdown" && e?.state === "watching") {
    conclude(e, r);
    return finishAfterTurn(uid);
  }
  if (phase === "ready" && r.error && !r.stopped && !r.sleepPaused && !r.limit && lostNet(r.error)) {
    // Written to while the Mac was asleep already, from the phone for example.
    const s = hub.view(uid);
    if (s)
      putEntry({
        ...entry(s, "ready"),
        ...kept(e),
        open: true,
        unplanned: true,
        needsResume: true,
        detail: "Cut off — will resume on wake",
      });
    return show();
  }
  if (!r.sleepPaused) {
    ends.set(uid, { at: now(), error: r.stopped || r.cancelled ? undefined : r.error });
    if (r.error && !r.stopped && !r.limit && !r.held && !r.paid && onceMore(uid, r.error)) return;
    follow(uid);
  }
  if (r.error) {
    if (lostNet(r.error) && !r.stopped && !r.sleepPaused && !r.limit && !r.held && !r.paid) {
      recentNetDrops.set(uid, { at: now(), reason: r.error });
    }
    maybeUnplanned(uid, r.error, {
      wasWorking: wasTracked,
      stopped: r.stopped || r.sleepPaused,
      limit: r.limit,
      held: r.held,
      paid: r.paid,
    });
  } else recentNetDrops.delete(uid);
}

function onCompacted(uid: string, error?: string) {
  const e = getEntry(uid);
  if (!e || e.state !== "compacting") return;
  const s = hub.view(uid);
  if (!error) {
    e.compacted = true;
    e.postTokens = s?.ctxUsed || undefined;
    e.ctxUsed = s?.ctxUsed || undefined;
    e.detail = e.preTokens && e.postTokens ? `${thousands(e.preTokens)} → ${thousands(e.postTokens)} tokens` : "Compacted";
  } else {
    e.detail = "Compaction failed — will use handoff on wake";
  }
  if (phase === "preparing" && s?.place && hub.hasDriver(uid)) return closeRemote(uid);
  e.state = error && (phase !== "preparing" || (s && isLargeWarm(s))) ? "handoff" : "ready";
  if (phase === "returned" && !e.needsResume) calm(e); // the owner was back before it was done
  checkReady();
}

function onExit(uid: string, info: { reason: string | null; wasWorking: boolean; wasStopped: boolean }) {
  const wasTracked = activeNow.delete(uid);
  if (phase === "preparing") {
    const e = getEntry(uid);
    if (e && e.state === "wrapping") {
      clearTimersFor(uid);
      if (e.jobs?.length) e.ended = true;
      e.state = !short && e.ctxUsed && e.ctxUsed >= LARGE ? "handoff" : "ready";
      e.detail = e.state === "handoff" ? "Stopped — will use handoff on wake" : "Paused — will resume on wake";
      return checkReady();
    }
    if (e && e.state === "compacting") {
      e.state = "handoff";
      e.detail = "Ended during compaction — will use handoff on wake";
      return checkReady();
    }
  }
  if (info.reason && (info.wasWorking || wasTracked)) {
    if (!info.wasStopped) {
      if (lostNet(info.reason)) recentNetDrops.set(uid, { at: now(), reason: info.reason });
      ends.set(uid, { at: now(), error: info.reason });
      if (onceMore(uid, info.reason)) return;
      follow(uid);
    }
    maybeUnplanned(uid, info.reason, { wasWorking: true, stopped: info.wasStopped });
  }
}

/**
 * Nobody has written to it: a command that it had left running has ended, or its own timer rings. While the owner leaves, it gets the same time
 * as the others. Once everything is ready, and above all in the closed Mac, it is held at once: there it would only run from one lost connection
 * into the next. What it was woken for stands in its conversation, and it goes on with that later.
 */
function onStirred(uid: string) {
  stirredAt.set(uid, now());
  if (!holding()) return;
  const s = hub.view(uid),
    e = getEntry(uid);
  if (!s || e?.state === "compacting" || e?.state === "closing") return;
  const why = wakers(s, e);
  // The word that the owner leaves can meet a turn that has just ended. Then it begins one more, only to answer that.
  const answers = phase === "ready" && !asleep && !!e?.told && now() - (readyAt || 0) < 15_000;
  if (phase === "preparing" || answers) {
    phase = "preparing";
    wrapUp(s, { ...kept(e), ...why, since: now(), open: true, needsResume: true, detail: "Woke up by itself — wrapping up" });
    if (!e?.told) inform(uid, SLEEP_WRAP);
    return show();
  }
  putEntry({
    ...entry(s, "ready"),
    ...kept(e),
    ...why,
    wasWorking: true,
    open: true,
    wrapped: false,
    halted: true,
    needsResume: true,
    detail: "Woke up by itself — held until you are back",
  });
  log("sleep", "an agent woke up by itself and is held");
  hub.pauseForSleep(uid).catch((err) => log("sleep hold", err));
  show();
}
/** What has woken it: commands that are not there any more, and timers that are due now. */
function wakers(s: Session, e?: Entry): Partial<Entry> {
  const left = entry(s, "ready").jobs || [],
    gone = (e?.jobs || []).filter((j) => {
      const i = left.indexOf(j);
      if (i >= 0) left.splice(i, 1);
      return i < 0;
    }),
    due = [...trackedTimers].filter(([, t]) => t.uid === s.uid && t.at <= now() + 30_000 && !nudgedTimers.has(`${t.uid}:${t.at}`));
  for (const [k, t] of due) {
    nudgedTimers.add(`${t.uid}:${t.at}`);
    trackedTimers.delete(k);
  }
  return {
    woke: gone.length || e?.woke ? [...(e?.woke || []), ...gone] : undefined,
    due: due.length || e?.due ? [...(e?.due || []), ...due.map(([, { at, text }]) => ({ at, text }))] : undefined,
  };
}
const onSign = (uid: string) => {
  if (phase !== "resuming" && phase !== "returned") return;
  signs.set(uid, now());
  follow(uid);
};

/** What the lists of sessions say while an entry is open. */
function seen(s: Session) {
  if (s.owner !== "external" && isWorking(s)) activeNow.set(s.uid, { at: now(), place: s.place });
  else if (s.status === "idle") activeNow.delete(s.uid);
  const e = getEntry(s.uid);
  if (s.owner !== "external" && isWorking(s) && owed.delete(s.uid)) save();
  if (holding()) {
    if (e?.state === "waiting" && s.status === "working") {
      // User answered a waiting card while sleep sheet was open: fold it into wrap-up/compact!
      phase = "preparing";
      wrapUp(s, { detail: "Wrapping up after your answer" });
      inform(s.uid, SLEEP_WRAP);
      return show();
    }
    // Held ones are on their way to a stop. Anybody else who works now was sent there by the owner, who is still at the open Mac.
    if (phase === "ready" && !asleep && !quitAfter && isWorking(s) && s.owner === "baton" && !e?.stuck && !heldNow(s.uid)) {
      if (e) goesOn(e, s);
      stay("a session was given work");
    }
    return;
  }
  if (!e) return;
  if (phase === "countdown") {
    if (isWorking(s) && !["watching", "compacting", "waiting"].includes(e.state)) {
      putEntry(entry(s, "watching", { needsResume: true, open: true, told: e.told, since: now(), detail: "Working until you leave" }));
      show();
    } else if (e.state === "waiting" && s.status === "working") {
      putEntry(entry(s, "watching", { needsResume: true, open: true, since: now(), detail: "Working until you leave" }));
      show();
    }
    return;
  }
  if (phase !== "returned" && phase !== "resuming") return;
  if (s.status === "waiting" && ["sent", "resumed", "done"].includes(e.state)) {
    e.state = "waiting";
    e.detail = s.statusText || "Waiting for your answer";
    show();
  } else if (isWorking(s) && ["waiting", "done", "error", "paused", "standby"].includes(e.state)) {
    // Answered, or somebody has written to it.
    e.needsResume = e.open = false;
    e.state = "resumed";
    e.detail = "Working";
    e.askedAt = now();
    show();
  }
}
const heldNow = (uid: string) => (stirredAt.get(uid) || 0) >= (readyAt || 0) && !!getEntry(uid)?.open;

// ---------------------------------------------------------------- startup
/** What was on the way when Baton ended. The processes of the agents have ended with it, and with them questions, commands and timers. */
function restore(saved: Persisted) {
  const n = now(),
    live = saved.phase !== "awake";
  for (const e of saved.owed || []) owed.set(e.uid, { ...e, state: "paused" });
  for (const t of [...(saved.orphans || []), ...(saved.timers || [])]) {
    const next = t.cron ? nextTime(t.cron, n) : t.at,
      k = `${t.uid}:${t.id ?? t.at}`;
    if (next && next > n) orphans.set(k, { ...t, at: next });
    else if (next) (live ? trackedTimers : orphans).set(k, t);
  }
  if (!live) return;
  for (const e of saved.items || []) {
    const over = ["sent", "resumed", "done", "external"].includes(e.state);
    if (!saved.v && e.needsResume) e.open = true;
    if (!over && e.state === "waiting") e.open = e.needsResume = true;
    if (!over && e.jobs?.length) e.open = e.needsResume = e.ended = true;
    items.set(e.uid, e);
  }
  sleptAt = saved.sleptAt || saved.readyAt || saved.startedAt || n;
  leaveAt = saved.leaveAt;
  short = !!saved.short;
  if (saved.phase === "countdown" && leaveAt && leaveAt > n + LEAD_MS) {
    phase = "countdown";
    startedAt = saved.startedAt;
    quitAfter = !!saved.quitAfter;
  } else if (allEntries().some((e) => e.needsResume) || trackedTimers.size || saved.phase === "ready" || saved.phase === "resuming") {
    phase = "resuming";
    closed = true;
    const bootResume = () => {
      bootTimer = null;
      if (phase !== "resuming") return;
      if (!hub.indexed) {
        bootTimer = setTimeout(bootResume, 250);
        return;
      }
      handleWake("boot").catch((e) => log("sleep boot resume", e));
    };
    bootTimer = setTimeout(bootResume, 300);
  } else clearEntries();
  save();
}
/** Ready since long ago, the lid still open, and the owner at the Mac: they have not left. */
function stillHere(n: number) {
  if (phase !== "ready" || quitAfter || asleep || askingWho || n < Math.max(readyAt || 0, plannedAt || 0) + STAY_MS) return;
  askingWho = true;
  hub
    .ownerThere()
    .then((here) => here && phase === "ready" && !asleep && stay("still at the Mac"))
    .catch((e) => log("sleep still here", e))
    .finally(() => (askingWho = false));
}

export function beginSleep() {
  hub.setSleep({ holding, ready: isReady, onTurnEnd, onCompacted, onExit, onStirred, onSign });
  setSpareSleepHold(holding);
  team.setTeamSleepHold(holding);
  relay.setRelaySleepHold(holding);
  repeat.setRepeatSleepHold(holding);
  hub.onEvent((ev) => {
    if (ev.t === "sessions") for (const s of ev.list as Session[]) seen(s);
  });

  const saved = kv.get<Persisted>("sleep");
  if (saved?.phase) restore(saved);

  // Heartbeat: detects wall-clock sleep jumps when running headless (ignoring macOS DarkWakes), and fires countdown → preparing.
  let ringing = false;
  lastTick = now();
  setInterval(
    () => {
      const n = now(),
        dt = n - lastTick;
      lastTick = n;
      if (dt > JUMP_MS && n - recentWakeAt > 10_000) {
        if (shellConnected()) {
          // When Baton.app is connected, NSWorkspace.didWakeNotification reports real FullWakes and ignores lid-closed DarkWakes.
          log("sleep", `ignoring ${Math.round(dt / 1000)}s clock jump while shell connected (DarkWake)`);
        } else {
          isLidClosed()
            .then((shut) => {
              if (shut) {
                log("sleep", `ignoring ${Math.round(dt / 1000)}s clock jump while lid closed (DarkWake)`);
                return;
              }
              recentSleepAt = n - dt;
              recentWakeAt = n;
              asleep = false;
              handleWake("clock").catch((e) => log("sleep clock wake", e));
            })
            .catch(() => {});
        }
      } else stillHere(n);
      if (phase === "countdown" && leaveAt && n >= leaveAt - LEAD_MS) {
        startPrepare().catch((e) => log("sleep countdown transition", e));
      }
      if (orphans.size && hub.indexed && !holding() && !asleep && phase !== "resuming" && !ringing) {
        ringing = true;
        ringOrphans()
          .catch((e) => log("sleep timers", e))
          .finally(() => (ringing = false));
      }
    },
    Math.min(TICK_MS, Math.max(250, LEAD_MS / 4)),
  );
}
