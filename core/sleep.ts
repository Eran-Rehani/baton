// Prepares Baton agents for closing the lid (or shutting down), and brings them back automatically when the Mac wakes and network returns.
// Private sessions stay strictly in memory and never touch baton.db (kv).
import { lookup } from "node:dns/promises";
import { LARGE, thousands } from "./cache.ts";
import { account, prefs } from "./config.ts";
import { kv } from "./db.ts";
import * as hub from "./hub.ts";
import { placeOf } from "./machines/index.ts";
import { ask as sshAsk, open as sshOpen } from "./machines/ssh.ts";
import { pass } from "./anew.ts";
import * as relay from "./relay.ts";
import * as repeat from "./repeat.ts";
import { isSpent, setSpareSleepHold } from "./spare.ts";
import * as team from "./team.ts";
import type { Session, SleepItem, SleepPhase, SleepState } from "./types.ts";
import { clip, clock, log, now, run } from "./util.ts";
import { SLEEP_KEEP, SLEEP_RESUME, SLEEP_UNPLANNED, SLEEP_WRAP, sleepCountdownMsg, sleepTimerMsg } from "./wording.ts";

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
  UNPLANNED_WIN_MS = envMs("BATON_SLEEP_UNPLANNED_MS", 45_000);

interface TrackedTimer {
  uid: string;
  at: number;
  text: string;
}
interface Entry extends SleepItem {
  /** Cut off by an unplanned sleep/network drop rather than planned wrap-up. */ unplanned?: boolean;
  /** Was blocked inside wait_for_agents when sleep started. */ leadWaited?: boolean;
}
interface Persisted {
  phase: SleepPhase;
  leaveAt?: number;
  startedAt?: number;
  readyAt?: number;
  sleptAt?: number;
  quitAfter?: boolean;
  items: Entry[];
  timers: TrackedTimer[];
}

const NET_ERR =
  /econnreset|etimedout|enotfound|enetunreach|ehostunreach|epipe|socket hang up|fetch failed|network|connection (?:closed|reset|lost|refused|terminated)|broken pipe|exited \(255\)|ssh|not reachable|stream ended/i;
const AUTH_ERR = /not logged in|signed out|please run \/login|unauthorized|authentication|invalid api key/i;

let phase: SleepPhase = "awake",
  leaveAt: number | undefined,
  startedAt: number | undefined,
  readyAt: number | undefined,
  sleptAt: number | undefined,
  wokeAt: number | undefined,
  checkedAt: number | undefined,
  lastSleptAt: number | undefined,
  quitAfter = false,
  online = true,
  summary: string | undefined,
  overdueCount = 0;

/** Persistent (non-private) entries and strictly in-memory private entries. */
const items = new Map<string, Entry>(),
  privItems = new Map<string, Entry>(),
  wrapTimers = new Map<string, Timer>(),
  /** Rolling map of currently working sessions for unplanned sleep detection. */
  activeNow = new Map<string, { at: number; place?: string }>(),
  /** Timers snapshotted before sleep so overdue ones can be nudged on wake. */
  trackedTimers = new Map<string, TrackedTimer>(),
  /** Overdue timers already nudged so repeated "I'm back" checks never double-nudge. */
  nudgedTimers = new Set<string>(),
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
  if (process.platform !== "darwin") return false;
  try {
    const r = await run(["/usr/sbin/ioreg", "-r", "-k", "AppleClamshellState", "-d", "4"], { timeout: 2000 });
    return /"AppleClamshellState"\s*=\s*Yes\b/.test(r.out);
  } catch {
    return false;
  }
}

const allEntries = () => [...items.values(), ...privItems.values()];
const getEntry = (uid: string) => items.get(uid) ?? privItems.get(uid);
const putEntry = (e: Entry) => {
  if (e.private || hub.isPrivate(e.uid)) privItems.set(e.uid, { ...e, private: true });
  else items.set(e.uid, e);
};
const clearEntries = () => {
  items.clear();
  privItems.clear();
  for (const t of wrapTimers.values()) clearTimeout(t);
  wrapTimers.clear();
};

const toPublic = ({ unplanned: _u, leadWaited: _l, ...e }: Entry): SleepItem => e;
export function state(): SleepState {
  if (phase === "awake") {
    return { phase: "awake", online, items: preview(), summary };
  }
  return {
    phase,
    leaveAt,
    startedAt,
    readyAt,
    sleptAt,
    wokeAt,
    checkedAt,
    quitAfter: quitAfter || undefined,
    online,
    items: allEntries().map(toPublic),
    overdueReminders: overdueCount || undefined,
    summary,
  };
}
function emitState() {
  hub.emit({ t: "sleep", state: state() });
}
function save() {
  if (phase === "awake" || phase === "returned") {
    kv.set("sleep", null);
    return;
  }
  // Never persist private sessions to baton.db.
  const data: Persisted = {
    phase,
    leaveAt,
    startedAt,
    readyAt,
    sleptAt,
    quitAfter: quitAfter || undefined,
    items: [...items.values()].filter((e) => !e.private && !hub.isPrivate(e.uid)),
    timers: [...trackedTimers.values()].filter((t) => !hub.isPrivate(t.uid)),
  };
  kv.set("sleep", data);
}

const isLargeWarm = (s: Session, t = now()) => !s.private && !s.readOnly && s.ctxUsed >= LARGE && !!s.warm && s.warm > t;
const canCompactNow = (s: Session) => isLargeWarm(s) && hub.canCompact(s.uid) && !isSpent(s.account, s.model);
const isWorking = (s: Session) => s.status === "working" || s.status === "starting";

/** What would be prepared right now, without changing anything. */
export function preview(): SleepItem[] {
  const t = now(),
    out: SleepItem[] = [];
  for (const s of hub.all()) {
    if (s.archived) continue;
    if (s.owner === "external") {
      out.push({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "external",
        wasWorking: isWorking(s),
        needsResume: false,
        ctxUsed: s.ctxUsed || undefined,
        detail: "Open in Terminal — Baton cannot pause it",
      });
      continue;
    }
    if (s.status === "waiting") {
      out.push({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "waiting",
        wasWorking: false,
        needsResume: false,
        private: s.private,
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        detail: s.statusText || "Waiting for your answer",
      });
      continue;
    }
    if (isWorking(s)) {
      const a = account(s.account);
      out.push({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "wrapping",
        wasWorking: true,
        needsResume: true,
        private: s.private,
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        detail:
          a?.provider === "acp"
            ? "Will finish or pause, then resume on wake"
            : isLargeWarm(s, t)
              ? `Will wrap up, then compact (${thousands(s.ctxUsed)} tokens)`
              : "Will wrap up and resume on wake",
      });
      continue;
    }
    if (s.status === "idle" && isLargeWarm(s, t)) {
      const ok = canCompactNow(s),
        a = account(s.account);
      out.push({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: ok ? "compacting" : "handoff",
        wasWorking: false,
        needsResume: hub.hasQueue(s.uid),
        place: s.place,
        ctxUsed: s.ctxUsed,
        detail: ok
          ? `Will compact ${thousands(s.ctxUsed)} tokens before cache expires`
          : a?.provider === "acp"
            ? "No compaction protocol — will use handoff if cache expires"
            : isSpent(s.account, s.model)
              ? "At quota limit — will use handoff on wake"
              : "Hibernated — will use handoff if cache expires",
      });
      continue;
    }
    if (s.status === "idle" && (hub.hasQueue(s.uid) || (s.place && hub.hasDriver(s.uid)))) {
      out.push({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: s.place ? "closing" : "ready",
        wasWorking: false,
        needsResume: hub.hasQueue(s.uid),
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        detail: s.place ? "Will close SSH cleanly before sleep" : "Queued message will send on wake",
      });
    }
  }
  return out;
}
export const look = () => state();

function snapshotTimers() {
  const n = now();
  for (const s of hub.all()) {
    if (s.private) continue;
    for (const tm of hub.timersOf(s.uid)) {
      const at = tm.at;
      if (at && at > n - 60_000) {
        trackedTimers.set(`${s.uid}:${tm.id}:${at}`, { uid: s.uid, at, text: tm.text });
      }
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

// ---------------------------------------------------------------- countdown ("Leaving in X min")
export async function startCountdown(p: { minutes?: number; leaveAt?: number; quitAfter?: boolean } = {}): Promise<SleepState> {
  const target = Number.isFinite(p.leaveAt) ? Number(p.leaveAt) : now() + Math.max(1, Math.min(720, Number(p.minutes) || 10)) * 60_000;
  if (target - now() <= LEAD_MS) return startPrepare({ quitAfter: p.quitAfter });
  clearTimers();
  clearEntries();
  phase = "countdown";
  leaveAt = target;
  startedAt = now();
  readyAt = undefined;
  sleptAt = undefined;
  wokeAt = undefined;
  checkedAt = undefined;
  quitAfter = p.quitAfter === true;
  summary = undefined;
  overdueCount = 0;

  const mins = Math.max(1, Math.round((target - now()) / 60_000)),
    atText = new Date(target).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
    waitingLeadSet = team.waitingLeads(),
    t = now();

  for (const s of hub.all()) {
    if (s.archived) continue;
    if (s.owner === "external") {
      putEntry({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "external",
        wasWorking: isWorking(s),
        needsResume: false,
        detail: "Open in Terminal — Baton cannot pause it",
      });
      continue;
    }
    if (s.status === "waiting") {
      putEntry({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "waiting",
        wasWorking: false,
        needsResume: false,
        private: s.private,
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        detail: s.statusText || "Waiting for your answer",
      });
      continue;
    }
    if (isWorking(s)) {
      putEntry({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "watching",
        wasWorking: true,
        needsResume: true,
        private: s.private,
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        since: t,
        detail: `Notified of ${atText} departure`,
      });
      if (!waitingLeadSet.has(s.uid)) {
        hub.steerForSleep(s.uid, sleepCountdownMsg(atText, mins)).catch((e) => log("sleep countdown steer", e));
      }
      continue;
    }
    if (s.status === "idle" && isLargeWarm(s, t)) {
      if (canCompactNow(s)) {
        putEntry({
          uid: s.uid,
          title: s.title,
          account: s.account,
          state: "compacting",
          wasWorking: false,
          needsResume: false,
          place: s.place,
          ctxUsed: s.ctxUsed,
          preTokens: s.ctxUsed,
          since: t,
          detail: `Compacting ${thousands(s.ctxUsed)} tokens ahead of time`,
        });
        compactOne(s.uid);
      } else {
        putEntry({
          uid: s.uid,
          title: s.title,
          account: s.account,
          state: "handoff",
          wasWorking: false,
          needsResume: false,
          place: s.place,
          ctxUsed: s.ctxUsed,
          detail: "Will use handoff if cache expires",
        });
      }
    }
  }
  save();
  emitState();
  return state();
}

// ---------------------------------------------------------------- immediate prepare ("I'm leaving")
export async function startPrepare(p: { quitAfter?: boolean } = {}): Promise<SleepState> {
  const wasCountdown = phase === "countdown";
  clearTimers();
  const prevCompacting = new Map<string, Entry>();
  for (const e of allEntries()) if (e.state === "compacting" || e.compacted) prevCompacting.set(e.uid, e);
  clearEntries();

  phase = "preparing";
  leaveAt = undefined;
  startedAt = now();
  readyAt = undefined;
  sleptAt = undefined;
  wokeAt = undefined;
  checkedAt = undefined;
  quitAfter = p.quitAfter !== undefined ? p.quitAfter === true : wasCountdown && quitAfter;
  summary = undefined;
  overdueCount = 0;

  snapshotTimers();
  const waitingLeadSet = team.waitingLeads(),
    t = now(),
    workingChildrenByLead = new Set<string>();
  for (const s of hub.all()) if (s.lead && isWorking(s)) workingChildrenByLead.add(s.lead);

  // Unblock any lead stuck in wait_for_agents so it finishes cleanly and can compact.
  if (waitingLeadSet.size) team.unblockWaitsForSleep();

  for (const s of hub.all()) {
    if (s.archived) continue;
    const prev = prevCompacting.get(s.uid);
    if (prev && prev.state === "compacting") {
      putEntry(prev);
      continue;
    }
    if (s.owner === "external") {
      putEntry({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "external",
        wasWorking: isWorking(s),
        needsResume: false,
        detail: "Open in Terminal — Baton cannot pause it",
      });
      continue;
    }
    if (s.status === "waiting") {
      putEntry({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "waiting",
        wasWorking: false,
        needsResume: false,
        private: s.private,
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        detail: s.statusText || "Waiting for your answer",
      });
      continue;
    }
    if (isWorking(s)) {
      const a = account(s.account),
        isAcp = a?.provider === "acp",
        budget = isAcp ? ACP_WRAP_MS : WRAP_MS,
        waitedOnKids = waitingLeadSet.has(s.uid) && workingChildrenByLead.has(s.uid);
      const entry: Entry = {
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: "wrapping",
        wasWorking: true,
        // If this lead was only inside wait_for_agents waiting on paused children, children resume first and team.ts wakes the lead.
        needsResume: !waitedOnKids,
        leadWaited: waitedOnKids || undefined,
        private: s.private,
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        since: t,
        wrapUntil: t + budget,
        detail: isAcp ? "Waiting briefly for turn to finish" : "Wrapping up current step",
      };
      putEntry(entry);
      if (!isAcp && !waitingLeadSet.has(s.uid) && s.status === "working") {
        hub.steerForSleep(s.uid, SLEEP_WRAP).catch((e) => log("sleep wrap steer", e));
      }
      armWrapTimeout(s.uid, budget);
      continue;
    }
    if (s.status === "idle" && isLargeWarm(s, t)) {
      if (canCompactNow(s)) {
        putEntry({
          uid: s.uid,
          title: s.title,
          account: s.account,
          state: "compacting",
          wasWorking: false,
          needsResume: hub.hasQueue(s.uid),
          place: s.place,
          ctxUsed: s.ctxUsed,
          preTokens: s.ctxUsed,
          since: t,
          detail: `Compacting ${thousands(s.ctxUsed)} tokens`,
        });
        compactOne(s.uid);
      } else {
        const a = account(s.account),
          entry: Entry = {
            uid: s.uid,
            title: s.title,
            account: s.account,
            state: "handoff",
            wasWorking: false,
            needsResume: hub.hasQueue(s.uid),
            place: s.place,
            ctxUsed: s.ctxUsed,
            detail:
              a?.provider === "acp"
                ? "No compaction protocol — will use handoff on wake"
                : isSpent(s.account, s.model)
                  ? "At quota limit — will use handoff on wake"
                  : "Hibernated — will use handoff on wake",
          };
        putEntry(entry);
        if (s.place && hub.hasDriver(s.uid)) closeRemote(s.uid);
      }
      continue;
    }
    if (prev?.compacted) {
      putEntry({ ...prev, state: "ready" });
      if (s.place && hub.hasDriver(s.uid)) closeRemote(s.uid);
      continue;
    }
    if (s.status === "idle" && (hub.hasQueue(s.uid) || (s.place && hub.hasDriver(s.uid)))) {
      putEntry({
        uid: s.uid,
        title: s.title,
        account: s.account,
        state: s.place ? "closing" : "ready",
        wasWorking: false,
        needsResume: hub.hasQueue(s.uid),
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        detail: s.place ? "Closing SSH cleanly" : "Queued message held for wake",
      });
      if (s.place && hub.hasDriver(s.uid)) closeRemote(s.uid);
    }
  }
  save();
  emitState();
  checkReady();
  return state();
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
        cur.state = cur.ctxUsed && cur.ctxUsed >= LARGE ? "handoff" : "ready";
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
  save();
  emitState();
  hub
    .shrink(uid, "Summarized before sleep.", { keep: SLEEP_KEEP, ignoreQueue: true })
    .then((started) => {
      if (started) return;
      const cur = getEntry(uid);
      if (!cur || cur.state !== "compacting") return;
      const latest = hub.view(uid);
      cur.state = latest && isLargeWarm(latest) ? "handoff" : "ready";
      cur.detail = cur.state === "handoff" ? "Could not compact — will use handoff on wake" : undefined;
      if (latest?.place && hub.hasDriver(uid)) closeRemote(uid);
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
  emitState();
  hub
    .release(uid)
    .catch((err) => log("sleep release remote", err))
    .finally(() => {
      const cur = getEntry(uid);
      if (!cur || cur.state !== "closing") return;
      cur.state = "ready";
      cur.detail = cur.compacted ? cur.detail : "SSH closed cleanly";
      save();
      emitState();
      checkReady();
    });
}

function finishAfterTurn(uid: string) {
  clearTimersFor(uid);
  const e = getEntry(uid),
    s = hub.view(uid);
  if (!e) return;
  if (!s) {
    e.state = "ready";
    return checkReady();
  }
  e.ctxUsed = s.ctxUsed || undefined;
  if (isLargeWarm(s)) {
    if (canCompactNow(s)) return compactOne(uid);
    const a = account(s.account);
    e.state = "handoff";
    e.detail =
      a?.provider === "acp"
        ? "No compaction protocol — will use handoff on wake"
        : isSpent(s.account, s.model)
          ? "At quota limit — will use handoff on wake"
          : "Will use handoff on wake";
    if (s.place && hub.hasDriver(uid)) return closeRemote(uid);
    return checkReady();
  }
  if (s.place && hub.hasDriver(uid)) return closeRemote(uid);
  e.state = "ready";
  e.detail = e.needsResume ? "Paused — will resume on wake" : "Ready";
  checkReady();
}

function checkReady() {
  if (phase !== "preparing") {
    save();
    emitState();
    return;
  }
  const pending = allEntries().some((e) => e.state === "wrapping" || e.state === "compacting" || e.state === "closing");
  save();
  emitState();
  if (pending) return;

  phase = "ready";
  readyAt = now();
  sleptAt ||= now();
  hub.stopKeepAwake();
  const compacted = allEntries().filter((e) => e.compacted).length,
    paused = allEntries().filter((e) => e.needsResume).length,
    waiting = allEntries().filter((e) => e.state === "waiting").length;
  summary =
    [
      paused && `${paused} ${paused === 1 ? "agent" : "agents"} paused for wake`,
      compacted && `${compacted} compacted`,
      waiting && `${waiting} waiting for you`,
    ]
      .filter(Boolean)
      .join(" · ") || "All agents ready";
  save();
  emitState();
  hub.emit({
    t: "notify",
    kind: "note",
    id: `sleep-ready-${readyAt}`,
    title: quitAfter ? "Ready — quitting Baton" : "Safe to close the Mac",
    body: summary,
    told: true, // Mac notification only; never ring phones
  });
  if (quitAfter) {
    setTimeout(() => {
      if (phase === "ready" && quitAfter) quitCore().catch((e) => log("sleep quit", e));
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

export function dismiss(): SleepState {
  if (phase === "returned") {
    phase = "awake";
    leaveAt = startedAt = readyAt = sleptAt = wokeAt = checkedAt = undefined;
    quitAfter = false;
    summary = undefined;
    overdueCount = 0;
    clearEntries();
    save();
    emitState();
  }
  return state();
}

export async function cancel(): Promise<SleepState> {
  const was = phase;
  clearTimers();
  if (was === "returned") return dismiss();
  if (was === "countdown") {
    phase = "awake";
    leaveAt = startedAt = readyAt = sleptAt = wokeAt = checkedAt = undefined;
    quitAfter = false;
    summary = undefined;
    clearEntries();
    save();
    emitState();
    return state();
  }
  if (was === "preparing" || was === "ready") {
    return resumeNow();
  }
  if (was === "resuming") {
    phase = "awake";
    leaveAt = startedAt = readyAt = sleptAt = wokeAt = checkedAt = undefined;
    quitAfter = false;
    clearEntries();
    trackedTimers.clear();
    save();
    emitState();
  }
  return state();
}

/** Explicit "I'm back" confirmation: works in every phase (including ready, returned, and awake) to guarantee all paused or interrupted sessions resume. */
export async function resumeNow(): Promise<SleepState> {
  clearTimers();
  const was = phase;
  quitAfter = false;
  if (was === "awake") {
    clearEntries();
    sleptAt = lastSleptAt || now() - 12 * 3600_000;
  } else {
    sleptAt ||= lastSleptAt || startedAt || readyAt || now();
    for (const e of allEntries()) {
      if (e.state === "error" || e.state === "waiting_machine") {
        e.needsResume = true;
        e.state = "resuming";
        e.detail = "Retrying…";
      }
    }
  }
  wokeAt ||= now();
  phase = "resuming";
  manualResume = true;
  resumeAttempt = 0;
  save();
  emitState();
  await tryResume(true, true);
  return state();
}

function clearTimers() {
  for (const t of wrapTimers.values()) clearTimeout(t);
  wrapTimers.clear();
  if (resumeTimer) {
    clearTimeout(resumeTimer);
    resumeTimer = null;
  }
  if (machineTimer) {
    clearTimeout(machineTimer);
    machineTimer = null;
  }
  if (bootTimer) {
    clearTimeout(bootTimer);
    bootTimer = null;
  }
}

// ---------------------------------------------------------------- wake, network & auto-resume
async function checkOnline(): Promise<boolean> {
  if (forcedOnline !== null) return forcedOnline;
  if (swiftOnline === false) return false;
  try {
    await Promise.race([lookup("api.anthropic.com"), new Promise((_, no) => setTimeout(() => no(new Error("dns timeout")), 3000))]);
    return true;
  } catch {
    return false;
  }
}

export function onSystemEvent(p: { kind?: string; online?: boolean }) {
  if (p.kind === "sleep") {
    recentSleepAt = now();
    snapshotTimers();
    if (phase === "preparing" || phase === "ready") {
      sleptAt = now();
      save();
    }
    return;
  }
  if (p.kind === "network") {
    swiftOnline = p.online === true;
    if (forcedOnline !== null) forcedOnline = swiftOnline;
    online = swiftOnline;
    emitState();
    if (swiftOnline && phase === "resuming") {
      if (resumeTimer) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
      tryResume(false, manualResume).catch((e) => log("sleep net resume", e));
    }
    return;
  }
  if (p.kind === "wake") {
    recentWakeAt = now();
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
  if (phase === "preparing") {
    // Lid closed before preparation finished: cancel wrap timers and recover on wake.
    clearTimers();
    sleptAt ||= recentSleepAt || startedAt || now();
    quitAfter = false;
    phase = "resuming";
    resumeAttempt = 0;
    save();
    emitState();
    await tryResume();
    return;
  }
  if (phase === "ready") {
    clearTimers();
    sleptAt ||= readyAt || now();
    quitAfter = false;
    phase = "resuming";
    resumeAttempt = 0;
    save();
    emitState();
    await tryResume();
    return;
  }
  if (phase === "countdown" && leaveAt && now() >= leaveAt) {
    clearTimers();
    sleptAt ||= recentSleepAt || leaveAt;
    quitAfter = false;
    phase = "resuming";
    resumeAttempt = 0;
    save();
    emitState();
    await tryResume();
    return;
  }
  if (phase === "resuming") {
    await tryResume();
    return;
  }
  // Unplanned sleep while awake or returned: check missed reminders, overdue timers, and any turns that error around wake.
  const since = recentSleepAt || now() - JUMP_MS;
  sleptAt = since;
  lastSleptAt = since;
  snapshotTimers();
  setTimeout(() => {
    if (phase === "awake" || phase === "returned") recoverAfterUnplanned(since).catch((e) => log("sleep unplanned", e));
  }, SETTLE_MS);
}

async function recoverAfterUnplanned(since: number) {
  if (!(await checkOnline())) {
    // Re-check once network is back.
    setTimeout(
      () => (phase === "awake" || phase === "returned") && recoverAfterUnplanned(since).catch(() => {}),
      Math.min(5000, SETTLE_MS * 2),
    );
    return;
  }
  const fired = relay.catchUpAfterSleep(since);
  const timers = collectOverdueTimers(since);
  if (fired)
    hub.emit({ t: "toast", level: "info", text: `Back from sleep — ran ${fired} missed ${fired === 1 ? "reminder" : "reminders"}` });
  if (timers.length) scheduleOverdueTimers(timers, since);
}

function finishToReturned(resumedCount: number, reminders: number, manual: boolean) {
  const activeCount = allEntries().filter(
    (e) => e.state === "resumed" && (e.detail === "Already working" || e.detail === "Already active"),
  ).length;
  const errCount = allEntries().filter((e) => e.state === "error").length;
  const parts = [
    resumedCount && `resumed ${resumedCount} ${resumedCount === 1 ? "agent" : "agents"}`,
    reminders && `ran ${reminders} ${reminders === 1 ? "reminder" : "reminders"}`,
    errCount && `${errCount} failed`,
  ].filter(Boolean);
  summary = parts.length
    ? `${manual ? "I'm back" : "Back from sleep"} — ${parts.join(", ")}`
    : activeCount
      ? `All clear — ${activeCount} ${activeCount === 1 ? "agent" : "agents"} already working`
      : "All clear — nothing left paused";
  if (parts.length || manual) hub.emit({ t: "toast", level: "info", text: summary });
  lastSleptAt = sleptAt || lastSleptAt || now();
  wokeAt ||= now();
  checkedAt = now();
  phase = "returned";
  manualResume = false;
  leaveAt = undefined;
  quitAfter = false;
  save();
  emitState();
}

async function tryResume(immediate = false, manual = false) {
  if (resumingNow || phase !== "resuming") return;
  resumingNow = true;
  try {
    const netUp = await checkOnline();
    online = netUp;
    if (!netUp) {
      emitState();
      const delay = Math.min(15_000, Math.max(500, SETTLE_MS) * 2 ** Math.min(resumeAttempt++, 3));
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        tryResume(false, manual).catch((e) => log("sleep retry", e));
      }, delay);
      return;
    }
    emitState();
    if (!immediate && SETTLE_MS > 0) {
      await Bun.sleep(SETTLE_MS);
      if (phase !== "resuming") return;
    }
    const since = sleptAt || recentSleepAt || startedAt || now();
    wokeAt ||= now();
    let resumedCount = 0;

    // On an explicit "I'm back" check, sweep live sessions for queued messages, disconnect errors, and currently active agents.
    if (manual) {
      const n = now();
      for (const s of hub.all()) {
        if (s.archived || s.owner === "external" || s.private) continue;
        const existing = getEntry(s.uid),
          dropInfo = recentNetDrops.get(s.uid);
        const netDropped =
          (s.status === "error" &&
            !!s.statusText &&
            NET_ERR.test(s.statusText) &&
            !AUTH_ERR.test(s.statusText) &&
            n - s.updated < 36 * 3600_000) ||
          (s.status === "idle" && !!dropInfo && n - dropInfo.at < 36 * 3600_000);
        if (existing) {
          if (netDropped && existing.state !== "resuming") {
            existing.needsResume = true;
            existing.unplanned = true;
            existing.state = "resuming";
            existing.detail = "Recovering from disconnect";
          } else if (s.status === "idle" && hub.hasQueue(s.uid) && !existing.needsResume) {
            existing.needsResume = true;
            existing.state = "resuming";
            existing.detail = "Sending queued message";
          } else if (isWorking(s) && existing.state === "resumed") {
            existing.detail = "Already working";
          }
          continue;
        }
        if (netDropped) {
          putEntry({
            uid: s.uid,
            title: s.title,
            account: s.account,
            state: "resuming",
            wasWorking: true,
            needsResume: true,
            unplanned: true,
            place: s.place,
            ctxUsed: s.ctxUsed || undefined,
            detail: "Recovering from disconnect",
          });
        } else if (s.status === "idle" && hub.hasQueue(s.uid)) {
          putEntry({
            uid: s.uid,
            title: s.title,
            account: s.account,
            state: "resuming",
            wasWorking: false,
            needsResume: true,
            place: s.place,
            ctxUsed: s.ctxUsed || undefined,
            detail: "Sending queued message",
          });
        } else if (isWorking(s)) {
          putEntry({
            uid: s.uid,
            title: s.title,
            account: s.account,
            state: "resumed",
            wasWorking: true,
            needsResume: false,
            place: s.place,
            ctxUsed: s.ctxUsed || undefined,
            detail: "Already working",
          });
        } else if (s.status === "waiting") {
          putEntry({
            uid: s.uid,
            title: s.title,
            account: s.account,
            state: "waiting",
            wasWorking: false,
            needsResume: false,
            place: s.place,
            ctxUsed: s.ctxUsed || undefined,
            detail: s.statusText || "Waiting for your answer",
          });
        }
      }
    }

    // 1. Resume local sessions marked needsResume.
    for (const e of allEntries()) {
      if (!e.needsResume || e.place || e.state === "resumed" || e.state === "error") continue;
      const s = hub.view(e.uid);
      if (!s) {
        e.state = "resumed";
        continue;
      }
      if (s.status === "working" || s.status === "waiting") {
        // If the lid closed while a turn was still wrapping/compacting, interrupt it before resuming if its cache expired.
        if (s.status === "working" && s.ctxUsed >= LARGE && s.warm && s.warm < now()) {
          await hub.pauseForSleep(e.uid).catch(() => {});
        } else {
          e.state = "resumed";
          e.detail = s.status === "waiting" ? "Waiting for your answer" : "Already working";
          continue;
        }
      }
      e.state = "resuming";
      e.detail = "Resuming";
      emitState();
      try {
        await resumeOne(e);
        recentNetDrops.delete(e.uid);
        e.state = "resumed";
        e.detail = "Resumed";
        resumedCount++;
      } catch (err: any) {
        e.state = "error";
        e.detail = clip(String(err?.message || err), 160);
        hub.note(e.uid, "warn", "Could not auto-resume after sleep", e.detail);
      }
    }

    // 2. Wake team leads whose children are already done.
    team.resumeTeam();

    // 3. Fire missed one-shot reminders / triggers (repeating schedules stay on their skip rule).
    const reminders = relay.catchUpAfterSleep(since);
    overdueCount = reminders;

    // 4. Nudge any overdue agent-internal timers (ScheduleWakeup / CronCreate).
    const dueTimers = collectOverdueTimers(since);
    if (dueTimers.length) {
      if (manual) resumedCount += await nudgeOverdueTimersNow(dueTimers);
      else scheduleOverdueTimers(dueTimers, since);
    }

    // 5. Resume remote SSH sessions (or hold cleanly if waiting on login / reachability).
    const remoteResumed = await resumeRemote();
    resumedCount += remoteResumed;

    const stillWaiting = allEntries().some((e) => e.state === "waiting_machine" || e.state === "resuming");
    if (stillWaiting) {
      summary = `Resumed ${resumedCount} — waiting for remote machine`;
      save();
      emitState();
      scheduleMachineRetry();
      return;
    }

    finishToReturned(resumedCount, reminders, manual);
  } finally {
    resumingNow = false;
  }
}

async function resumeOne(e: Entry) {
  const queued = hub.takeQueue(e.uid);
  if (queued.length) {
    for (const q of queued) {
      if (q.images?.length) await hub.send(e.uid, q.text, q.images, "queue", undefined, true, true);
      else await pass(e.uid, q.text, { relayed: true });
    }
    return;
  }
  await pass(e.uid, e.unplanned ? SLEEP_UNPLANNED : SLEEP_RESUME, { relayed: true });
}

async function resumeRemote(): Promise<number> {
  let resumed = 0;
  for (const e of allEntries()) {
    if (!e.needsResume || !e.place || e.state === "resumed" || e.state === "error") continue;
    const s = hub.view(e.uid);
    if (!s) {
      e.state = "resumed";
      continue;
    }
    if (s.status === "working" || s.status === "waiting") {
      e.state = "resumed";
      continue;
    }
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
    e.state = "resuming";
    e.detail = `Reconnecting to ${place.name}`;
    emitState();
    try {
      await resumeOne(e);
      recentNetDrops.delete(e.uid);
      e.state = "resumed";
      e.detail = "Resumed";
      resumed++;
    } catch (err: any) {
      e.state = "error";
      e.detail = clip(String(err?.message || err), 160);
      hub.note(e.uid, "warn", "Could not auto-resume after sleep", e.detail);
    }
  }
  const stillWaiting = allEntries().some((e) => e.state === "waiting_machine" || e.state === "resuming");
  if (!stillWaiting && phase === "resuming" && !resumingNow) {
    finishToReturned(resumed, overdueCount, false);
  } else {
    save();
    emitState();
  }
  return resumed;
}

function scheduleMachineRetry() {
  if (machineTimer) return;
  machineTimer = setTimeout(
    () => {
      machineTimer = null;
      if (phase !== "resuming") return;
      if (!allEntries().some((e) => e.state === "waiting_machine")) return;
      resumeRemote()
        .catch((e) => log("sleep remote retry", e))
        .finally(() => {
          if (phase === "resuming" && allEntries().some((e) => e.state === "waiting_machine")) scheduleMachineRetry();
        });
    },
    Math.min(15_000, Math.max(1000, SETTLE_MS * 3)),
  );
}

function collectOverdueTimers(since: number): TrackedTimer[] {
  const n = now(),
    out: TrackedTimer[] = [],
    seen = new Set<string>();
  const add = (t: TrackedTimer) => {
    const k = `${t.uid}:${t.at}`;
    if (seen.has(k) || nudgedTimers.has(k) || t.at < since - 60_000 || t.at > n) return;
    seen.add(k);
    out.push(t);
  };
  for (const [k, t] of [...trackedTimers]) {
    if (t.at <= n) {
      add(t);
      trackedTimers.delete(k);
    }
  }
  for (const s of hub.all()) {
    if (s.private || s.archived) continue;
    for (const tm of hub.timersOf(s.uid)) {
      if (!tm.at) continue;
      // One-shot CronCreate timers include `set`; if the session already ran after `at`, the timer already fired.
      if (tm.set != null && s.updated > tm.at + 5_000) continue;
      add({ uid: s.uid, at: tm.at, text: tm.text });
    }
  }
  return out;
}

async function nudgeOverdueTimersNow(list: TrackedTimer[]): Promise<number> {
  let nudged = 0;
  for (const t of list) {
    const k = `${t.uid}:${t.at}`;
    if (nudgedTimers.has(k)) continue;
    const s = hub.view(t.uid);
    if (!s || s.archived || s.status !== "idle") continue;
    if (getEntry(t.uid)?.needsResume) continue;
    nudgedTimers.add(k);
    try {
      await pass(t.uid, sleepTimerMsg(clock(t.at), t.text), { relayed: true });
      putEntry({
        uid: t.uid,
        title: s.title,
        account: s.account,
        state: "resumed",
        wasWorking: false,
        needsResume: false,
        place: s.place,
        ctxUsed: s.ctxUsed || undefined,
        detail: "Nudged overdue reminder",
      });
      nudged++;
    } catch (e) {
      log("sleep timer nudge", e);
    }
  }
  return nudged;
}

function scheduleOverdueTimers(list: TrackedTimer[], since: number) {
  const wakeAt = now();
  setTimeout(async () => {
    if (holding()) return;
    for (const t of list) {
      const k = `${t.uid}:${t.at}`;
      if (nudgedTimers.has(k)) continue;
      const s = hub.view(t.uid);
      if (!s || s.archived || s.status !== "idle" || s.updated > wakeAt + 1000) continue;
      if (getEntry(t.uid)?.needsResume) continue;
      nudgedTimers.add(k);
      try {
        await pass(t.uid, sleepTimerMsg(clock(t.at), t.text), { relayed: true });
      } catch (e) {
        log("sleep timer nudge", e);
      }
    }
    if (since && (phase === "awake" || phase === "returned")) trackedTimers.clear();
  }, TIMER_GRACE_MS);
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
  putEntry({
    uid,
    title: s.title,
    account: s.account,
    state: "resuming",
    wasWorking: true,
    needsResume: true,
    unplanned: true,
    private: s.private,
    place: s.place,
    ctxUsed: s.ctxUsed || undefined,
    since: now(),
    detail: "Interrupted by sleep — will resume online",
  });
  sleptAt ||= recentSleepAt || now();
  if (phase === "awake" || phase === "returned") {
    if (phase === "returned") clearEntries();
    phase = "resuming";
    resumeAttempt = 0;
  }
  save();
  emitState();
  tryResume().catch((e) => log("sleep unplanned resume", e));
}

function onTurnEnd(
  uid: string,
  r: { error?: string; limit?: boolean; cancelled?: boolean; stopped?: boolean; sleepPaused?: boolean; held?: boolean; paid?: boolean },
) {
  const wasTracked = activeNow.delete(uid);
  if (phase === "preparing") {
    const e = getEntry(uid);
    if (e && (e.state === "wrapping" || e.state === "waiting")) {
      finishAfterTurn(uid);
      return;
    }
  }
  if (phase === "countdown") {
    const e = getEntry(uid),
      s = hub.view(uid);
    if (e && e.state === "watching" && s && isLargeWarm(s) && canCompactNow(s)) {
      compactOne(uid);
      return;
    }
  }
  if (r.error) {
    if (NET_ERR.test(r.error) && !AUTH_ERR.test(r.error) && !r.stopped && !r.sleepPaused && !r.limit && !r.held && !r.paid) {
      recentNetDrops.set(uid, { at: now(), reason: r.error });
    }
    maybeUnplanned(uid, r.error, {
      wasWorking: wasTracked,
      stopped: r.stopped || r.sleepPaused,
      limit: r.limit,
      held: r.held,
      paid: r.paid,
    });
  } else {
    recentNetDrops.delete(uid);
  }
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
  if (phase === "preparing") {
    if (s?.place && hub.hasDriver(uid)) return closeRemote(uid);
    e.state = error && s && isLargeWarm(s) ? "handoff" : "ready";
    return checkReady();
  }
  e.state = error ? "handoff" : "ready";
  save();
  emitState();
}

function onExit(uid: string, info: { reason: string | null; wasWorking: boolean; wasStopped: boolean }) {
  const wasTracked = activeNow.delete(uid);
  if (phase === "preparing") {
    const e = getEntry(uid);
    if (e && e.state === "wrapping") {
      clearTimersFor(uid);
      e.state = e.ctxUsed && e.ctxUsed >= LARGE ? "handoff" : "ready";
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
    if (NET_ERR.test(info.reason) && !AUTH_ERR.test(info.reason) && !info.wasStopped) {
      recentNetDrops.set(uid, { at: now(), reason: info.reason });
    }
    maybeUnplanned(uid, info.reason, { wasWorking: true, stopped: info.wasStopped });
  }
}

// ---------------------------------------------------------------- startup
export function beginSleep() {
  hub.setSleep({ holding, ready: isReady, onTurnEnd, onCompacted, onExit });
  setSpareSleepHold(holding);
  team.setTeamSleepHold(holding);
  relay.setRelaySleepHold(holding);
  repeat.setRepeatSleepHold(holding);

  // Watch session updates to track currently working sessions and waiting cards answered during sleep prep.
  hub.onEvent((ev) => {
    if (ev.t !== "sessions") return;
    for (const s of ev.list as Session[]) {
      if (s.owner !== "external" && isWorking(s)) activeNow.set(s.uid, { at: now(), place: s.place });
      else if (s.status === "idle") activeNow.delete(s.uid);

      if (phase === "preparing" || phase === "ready") {
        const e = getEntry(s.uid);
        if (e && e.state === "waiting" && s.status === "working") {
          // User answered a waiting card while sleep sheet was open: fold it into wrap-up/compact!
          if (phase === "ready") phase = "preparing";
          e.state = "wrapping";
          e.wasWorking = true;
          e.needsResume = true;
          e.since = now();
          const isAcp = account(s.account)?.provider === "acp",
            budget = isAcp ? ACP_WRAP_MS : WRAP_MS;
          e.wrapUntil = now() + budget;
          e.detail = "Wrapping up after your answer";
          armWrapTimeout(s.uid, budget);
          save();
          emitState();
        }
      }
    }
  });

  // Restore persisted sleep state after a shutdown, quit-after, or battery drain.
  const saved = kv.get<Persisted>("sleep");
  if (saved && saved.phase && saved.phase !== "awake") {
    for (const e of saved.items || []) items.set(e.uid, e);
    for (const tm of saved.timers || []) trackedTimers.set(`${tm.uid}:${tm.at}`, tm);
    sleptAt = saved.sleptAt || saved.readyAt || saved.startedAt || now();
    leaveAt = saved.leaveAt;
    if (saved.phase === "countdown" && leaveAt && leaveAt > now() + LEAD_MS) {
      phase = "countdown";
      startedAt = saved.startedAt;
      quitAfter = !!saved.quitAfter;
    } else if (allEntries().some((e) => e.needsResume) || trackedTimers.size || saved.phase === "ready" || saved.phase === "resuming") {
      phase = "resuming";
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
    } else {
      kv.set("sleep", null);
    }
  }

  // Heartbeat: detects wall-clock sleep jumps when running headless (ignoring macOS DarkWakes), and fires countdown → preparing.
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
            .then((closed) => {
              if (closed) {
                log("sleep", `ignoring ${Math.round(dt / 1000)}s clock jump while lid closed (DarkWake)`);
                return;
              }
              recentSleepAt = n - dt;
              recentWakeAt = n;
              handleWake("clock").catch((e) => log("sleep clock wake", e));
            })
            .catch(() => {});
        }
      }
      if (phase === "countdown" && leaveAt && n >= leaveAt - LEAD_MS) {
        startPrepare({ quitAfter }).catch((e) => log("sleep countdown transition", e));
      }
    },
    Math.min(TICK_MS, Math.max(250, LEAD_MS / 4)),
  );
}
