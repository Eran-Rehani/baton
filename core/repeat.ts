// Schedules that repeat, and sessions that start by themselves. When the time comes, nobody may be there. So everything that needs a yes is
// asked when the schedule is made and never answered for the owner later; what was missed is skipped, not caught up; and a run that is
// still at work is not joined by a second one. The dates are in calendar.ts, schedules that happen once in relay.ts.
import { outlook, usableAt } from "./advice.ts";
import { heavy, moved, newest, pass, underway } from "./anew.ts";
import { next, rule } from "./calendar.ts";
import { account, prefs } from "./config.ts";
import * as hub from "./hub.ts";
import { folder } from "./machines/agents.ts";
import { placeOf } from "./machines/index.ts";
import { unwatched } from "./policy.ts";
import { quotaOf, reserved } from "./quota.ts";
import * as relay from "./relay.ts";
import { elsewhere } from "./standby.ts";
import type { Account, Run, Trigger, TriggerDo, TriggerWhen } from "./types.ts";
import { clock, expand, log, now, oneLine, rid } from "./util.ts";

const MOST = 50,
  /** A run this late is still a run in time; as for messages that are sent once. */ LATE = 15 * 60_000,
  TRIES = 3,
  PAUSED = "Paused after three failures in a row",
  EVERY = Math.min(10_000, (Number(process.env.BATON_GRACE) || 60_000) / 4); // shorter in tests

const find = (id: string) => relay.triggers().find((t) => t.id === id);
/** Changes what is stored now. While a run was starting, the owner may have changed the schedule or removed it. */
function change(id: string, f: (t: Trigger) => void) {
  const t = find(id);
  if (t) {
    f(t);
    relay.saveTrig(t);
  }
  return t;
}

// ---------------------------------------------------------------- making one
const usual = (a: Account) => prefs.defaults[a.id]?.model || (a.metered?.length ? hub.capsOf(a.id)?.defaultModel : undefined);
/** Who works, where, with which model and rights. Null when the session or the agent is gone. */
function who(d: TriggerDo) {
  if (d.type === "start") {
    const a = account(d.spec.account);
    return a ? { a, cwd: d.spec.cwd, place: d.spec.place, model: d.spec.model || usual(a), access: d.spec.access as string } : null;
  }
  const s = hub.view(d.uid),
    a = s && account(s.account);
  return a ? { a, cwd: s.cwd, place: s.place, model: hub.modelOf(d.uid), access: s.access } : null;
}
/** What is stored: only what is known here, with a definite level, and with every question about trust and folders answered now. */
async function prepared(d: TriggerDo, confirm: string[] = []): Promise<TriggerDo> {
  let act: TriggerDo,
    own: string[] = [];
  if (d?.type === "send") {
    act = { type: "send", uid: d.uid, text: String(d.text ?? "") };
    if (hub.view(d.uid)) own = hub.known(d.uid).filter((k) => k.startsWith("folder:")); // said yes to when the session was started
  } else if (d?.type === "start") {
    const { account: id, cwd, place, prompt, model, effort, access, worktree } = d.spec || {},
      a = account(id);
    if (!a) throw new Error("Unknown account");
    if (d.spec.images?.length) throw new Error("Pictures cannot be scheduled");
    act = {
      type: "start",
      spec: {
        account: id,
        // The name that another machine gives to its folder: the questions below are about that one, and it is asked for when it starts.
        cwd: place ? await folder(placeOf(String(place)), String(cwd || "~")) : expand(String(cwd || "")),
        place: place ? String(place) : undefined,
        prompt: String(prompt ?? ""),
        model: model || (a.metered?.length ? usual(a) : undefined), // a later default may be one that costs money
        effort: effort || undefined,
        access: access || prefs.defaults[id]?.access || "ask",
        worktree: (worktree === true && !place) || undefined,
      },
    };
  } else throw new Error("Only messages and new sessions can be scheduled this way");
  if (!(act.type === "send" ? act.text : act.spec.prompt).trim()) throw new Error("Write a message first");
  const w = who(act);
  if (!w) throw new Error("This session no longer exists");
  const no = unwatched(w.a, w.model, w.access);
  if (no) throw new Error(no);
  // Without a message, so that the reserve is not asked about: that is a question of the moment when it runs.
  const ask = { account: w.a.id, cwd: w.cwd, place: w.place, model: w.model, prompt: "" },
    need = hub.questions({ ...ask, confirm: [...confirm, ...own] });
  if (need.length) throw new hub.Refused({ ok: false, confirm: need });
  hub.keepYes({ ...ask, confirm });
  return act;
}
interface Plan {
  /** Takes the place of this one. */ id?: string;
  when: TriggerWhen;
  repeat?: unknown;
  do: TriggerDo;
  label: string;
  /** Where a message goes if its conversation is long by then. One that repeats goes to a new session only when that is so. */ way?:
    "here" | "new";
  confirm?: string[];
}
/** Every schedule is made and changed here, once or repeating. `by`: the phone that asks for it. */
export async function schedule(p: Plan, by?: string): Promise<Trigger> {
  const old = p.id ? find(p.id) : undefined;
  if (p.id && !(old && ["armed", "missed", "paused"].includes(old.state))) throw new Error("This is no longer waiting");
  const to = p.do && "uid" in p.do ? account(hub.view(p.do.uid)?.account || "") : undefined,
    no = to?.ownKey ? unwatched(to) : null;
  if (no) throw new Error(no);
  const act = p.repeat || p.do?.type === "start" ? await prepared(p.do, p.confirm) : p.do,
    label = p.label || oneLine(act?.type === "send" ? act.text : act?.type === "start" ? act.spec.prompt : "", 90);
  if (!p.repeat) {
    const t = relay.addTrigger(p.when, act, label, by);
    if (p.way) relay.setWay(t.id, p.way);
    if (old) relay.dropTrigger(old.id);
    return t;
  }
  const repeat = rule(p.repeat);
  if (!repeat) throw new Error("Choose a time and at least one day");
  if (!old?.repeat && relay.triggers().filter((t) => t.repeat).length >= MOST)
    throw new Error(`There are ${MOST} repeating schedules already. Delete one first.`);
  const at = next(repeat, now()),
    // A pause of the owner stays. One after failures ends here: whoever changes the schedule has seen to them.
    paused = old?.state === "paused" && (old.fails || 0) < TRIES,
    t: Trigger = {
      ...(old?.repeat ? old : { id: rid(), at: now() }),
      when: { type: "time", at },
      do: act,
      state: paused ? "paused" : "armed",
      label,
      dueAt: paused ? null : at,
      by,
      repeat,
      way: p.way,
      fails: undefined,
      note: undefined,
    };
  if (old && !old.repeat) relay.dropTrigger(old.id);
  relay.saveTrig(t);
  return t;
}
export async function pause(id: string, on: boolean, confirm?: string[]): Promise<Trigger> {
  const now_ = () => {
    const x = find(id);
    if (!x?.repeat) throw new Error("This schedule no longer exists");
    return x;
  };
  let t = now_();
  if (on && t.state === "paused") return t;
  if (!on) {
    const act = await prepared(t.do, confirm); // going on is like making it: what has changed since is asked now
    t = now_();
    t.do = act;
  }
  t.state = on ? "paused" : "armed";
  t.dueAt = on ? null : next(t.repeat!, now());
  t.fails = t.note = undefined;
  relay.saveTrig(t);
  return t;
}

// ---------------------------------------------------------------- running
/** Runs whose agent is not there yet. */
const starting = new Set<string>();
/** Is the turn of a session not over: under way, waiting for its agent, or for the owner? */
const busy = (uid: string) =>
  hub
    .working()
    .some((l) => l.uid === uid && (l.delivering > 0 || !!l.starting || !!l.ensuring || l.status === "working" || l.status === "waiting"));
/** A limit has cut the turn off, and it goes on by itself after the reset (`goOn` in relay.ts). */
const resting = (uid: string) => relay.armed().some((t) => t.goOn && t.do.type === "send" && t.do.uid === uid);
/** Why another run would be a second one at the same time. */
function still(t: Trigger): string | null {
  if (starting.has(t.id)) return "the last run is still starting";
  const { uid, state } = t.last || {};
  if (!uid) return null;
  if (state === "running" && (busy(uid) || underway(uid)))
    return hub.view(uid)?.status === "waiting" ? "the last run still waits for your answer" : "the last run is still working";
  if (state === "running" && resting(uid)) return "the last run waits for its limit to reset";
  // A new session would work beside what the last one has left running. The same session knows about that itself.
  const left = t.do.type === "start" && (hub.working().some((l) => l.uid === uid && l.bg > 0) || hub.timed().some((l) => l.uid === uid));
  return left ? "the last run still has a command or a timer running" : null;
}
/** Why a run that nobody watches cannot start now. The session, its level, its model and the quota may have changed since it was planned. */
function against(d: TriggerDo): string | null {
  const w = who(d);
  if (!w) return d.type === "start" ? "The agent is no longer set up" : "The session no longer exists";
  const no = unwatched(w.a, w.model, w.access),
    q = quotaOf(w.a.id);
  if (no) return no;
  if (q && outlook(q, w.model).state === "spent") {
    const u = usableAt(q, w.model);
    return `${w.a.label} is at its limit${u ? `, which resets ${clock(u)}` : ""}`;
  }
  return reserved(w.a.id, w.model).length ? `${w.a.label} is down to what you keep for yourself` : null;
}
const reason = (e: any): string =>
  e instanceof hub.Refused && e.verdict.confirm
    ? `Only you can answer this: ${e.verdict.confirm.map((c) => c.title).join(" ")}`
    : String(e?.message || e);
const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : s + ".");
const nextTime = (t: Trigger) => (t.dueAt ? `Next time: ${clock(t.dueAt)}.` : "");
/** One run. `confirm`: the owner is there and is asked; without it nobody is, and he is told what went wrong. */
async function run(t: Trigger, confirm?: string[]): Promise<string | undefined> {
  const { id, do: d, last, note } = t,
    at = now(),
    begun = (uid: string) => change(id, (x) => Object.assign(x, { last: { at, uid, state: "running" }, note: undefined }));
  starting.add(id);
  try {
    const no = confirm ? null : against(d);
    if (no) throw new Error(no);
    if (d.type === "send") {
      const to = newest(d.uid);
      begun(to); // before it is sent: the turn may be over before this goes on
      return await pass(to, d.text, { confirm, way: t.way === "new" && !heavy(to) ? undefined : t.way });
    }
    if (d.type !== "start") return;
    // Every day the same request, so the day is what tells the sessions apart.
    const title = `${oneLine(t.label, 70)}, ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`,
      uid = await hub.start({ ...d.spec, title, confirm });
    hub.rename(uid, title);
    begun(uid);
    return uid;
  } catch (e) {
    if (confirm) {
      if (d.type === "send") change(id, (x) => Object.assign(x, { last, note }));
      throw e;
    }
    const why = sentence(reason(e)),
      x = failed(id, { at, uid: d.type === "send" ? d.uid : undefined, state: "failed", text: why });
    if (x) relay.tell(x, "could not start", `${why} ${x.state === "paused" ? sentence(PAUSED) : nextTime(x)}`.trim());
  } finally {
    starting.delete(id);
  }
}
function failed(id: string, r: Run) {
  return change(id, (t) => {
    t.last = r;
    if (!t.repeat) return;
    t.fails = (t.fails || 0) + 1;
    if (t.fails < TRIES || t.state !== "armed") return;
    t.state = "paused";
    t.dueAt = null;
    t.note = { at: now(), text: PAUSED };
  });
}
/** The owner wants it now, whatever the calendar says. */
export async function runNow(id: string, confirm: string[] = []) {
  const t = find(id);
  if (!t?.repeat) return relay.fire(id, false, confirm);
  const why = still(t);
  if (why) throw new Error(sentence(why[0].toUpperCase() + why.slice(1)));
  return run(t, confirm);
}
/** The time has come, or has passed while the Mac slept or Baton was closed. */
function due(t: Trigger) {
  const n = now();
  let at = t.dueAt!,
    missed = 0;
  for (let x = next(t.repeat!, at); x <= n; x = next(t.repeat!, x)) {
    at = x;
    missed++;
  }
  const late = n - at > LATE,
    why = late ? null : still(t),
    times = missed + (late || why ? 1 : 0),
    because = [(missed > 0 || late) && "the Mac was asleep or Baton was closed", why].filter(Boolean).join(", and ");
  // The next time is settled before anything starts, so that this one can never come twice.
  t.past = at;
  t.dueAt = next(t.repeat!, n);
  if (times) t.note = { at: n, text: `Skipped${times > 1 ? ` ${times} times` : ""}: ${because}` };
  relay.saveTrig(t);
  if (times) relay.tell(t, "was skipped", `${sentence(t.note!.text)} ${late || why ? nextTime(t) : "It runs now."}`);
  if (!late && !why) run(t).catch((e) => log("schedule", e));
}

// ---------------------------------------------------------------- how it ended
/** The end of a turn is the end of the run that it belongs to, unless it goes on by itself. */
function over(uid: string, r: { error?: string; cancelled?: boolean }) {
  for (const t of relay.triggers())
    if (t.last?.state === "running" && t.last.uid === uid) {
      if (resting(uid)) change(t.id, (x) => (x.last!.text = "Waits for its limit to reset"));
      else if (r.error && !r.cancelled) broken(t, r.error);
      else ended(t.id, r.cancelled ? "stopped" : "done");
    }
}
const ended = (id: string, state: Run["state"], text?: string) =>
  change(id, (t) => {
    t.last = { ...t.last!, state, text };
    if (state === "done") t.fails = undefined;
  });
/** The session itself has told the owner already; only the pause is news. */
function broken(t: Trigger, why: string) {
  const x = failed(t.id, { ...t.last!, state: "failed", text: why });
  if (x?.state === "paused" && t.state !== "paused") relay.tell(x, "is paused", `${PAUSED}. The last one: ${sentence(why)}`);
}
/** A run can end without a word: its agent has crashed, or was stopped before it had read the message. */
function settle(t: Trigger) {
  const uid = t.last!.uid!;
  if (starting.has(t.id) || busy(uid) || resting(uid) || underway(uid)) return;
  const s = hub.view(uid);
  if (s?.status === "error") broken(t, s.statusText || "The agent process stopped");
  else ended(t.id, "stopped");
}
function look(was: Trigger) {
  let t: Trigger | undefined = was;
  if (t.last?.state === "running") {
    settle(t);
    t = find(t.id);
  }
  if (!t?.repeat || t.state !== "armed" || elsewhere(t)) return;
  if (t.dueAt && t.dueAt <= now()) return due(t);
  // Worked out again every time: the clock or the time zone of this Mac may have changed. A clock that was a little fast and is corrected
  // must not bring a time back that has been dealt with; one that was days ahead does not hold up the schedule.
  const past = t.past && t.past - now() < 3600_000 ? t.past : 0,
    at = next(t.repeat, Math.max(now(), past));
  if (at !== t.dueAt) change(t.id, (x) => (x.dueAt = at));
}
let sleepHold = () => false;
export const setRepeatSleepHold = (f: () => boolean) => {
  sleepHold = f;
};
export function beginRepeat() {
  for (const t of relay.triggers())
    if (t.last?.state === "running" && !resting(t.last.uid!)) ended(t.id, "stopped", "Baton was closed before it ended");
  hub.turnEnded.add(over);
  // The work of a run can go on in a new session: when it begins, or after a limit. Then its end is the end of the run.
  moved.add((old, nu) => {
    for (const t of relay.triggers())
      if (t.last?.state === "running" && t.last.uid === old) change(t.id, (x) => (x.last = { ...x.last!, uid: nu, text: undefined }));
  });
  setInterval(() => {
    if (!hub.indexed || sleepHold()) return; // sessions and trusted folders are not all known yet
    for (const t of relay.triggers())
      if (t.repeat || t.last?.state === "running")
        try {
          look(t);
        } catch (e) {
          log("schedule", t.id, e as Error);
        }
  }, EVERY);
}
