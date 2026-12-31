// What waits for the owner, over all sessions, one action a line. Nothing here asks a model: requests come from the sessions themselves, a
// question at the end of an answer is read there and then (asks.ts), the rest is what the History sweep has written down anyway (history.ts), what
// has not come back from a pause (sleep.ts), and what the owner puts here from the suggestions and the ideas. No conversation is opened for it.
//
// Most lines are worked out anew each time, so they are gone as soon as their reason is. Only four things are stored: questions, what the owner has
// put here, what they have settled, and dates that they have set.
//
// A question at the end of an answer can be answered where it stands (answer()): it is kept with the end of that answer as it was written, and the
// owner's words go into the session like a message typed there, but only as long as the question is the last that its agent has said. When the
// History has read that answer, its lines take the place of the question; they are answered the same way, through the question of their session.
import { carryOn } from "./anew.ts";
import { dueAt, ending, fitting, same } from "./asks.ts";
import { account } from "./config.ts";
import { db } from "./db.ts";
import * as history from "./history.ts";
import * as hub from "./hub.ts";
import { ideaOf } from "./ideas.ts";
import { noted } from "./overview.ts";
import { links } from "./relay.ts";
import { stuck } from "./sleep.ts";
import { dismiss, safeAction, settled as suggestionSettled, state as suggestions } from "./suggest.ts";
import type { ContinueSuggestion, FreshSuggestion, HistoryEntry, Pending, Session, TodoLine } from "./types.ts";
import { log, now, oneLine } from "./util.ts";

const DAY = 86400_000,
  ROUGH = 14 * DAY, // how far back entries without "asks" are shown
  KEPT = 90 * DAY, // how long it is remembered what was settled
  WAIT = Number(process.env.BATON_TODO_WAIT) || 1000;
const fault = (why: string) => Object.assign(new Error(why), { expected: true });

// ---------------------------------------------------------------- store
interface Row {
  id: string;
  at: number;
  uid?: string;
  /** dated: not a line, but the date that the owner has given to one. */ state: "open" | "done" | "dismissed" | "dated";
  kind: TodoLine["kind"];
  text: string;
  due?: string;
  idea?: string;
  suggestion?: ContinueSuggestion | FreshSuggestion;
  /** When it was settled. */ ended?: number;
  /** Of a question: the end of the answer that asked it (TodoLine.ask). Empty when it can only be answered in its session, and missing in rows
   * from before this was kept (fromBefore()). */
  end?: string;
  cut?: true;
  one?: true;
}
const rows = new Map<string, Row>();
/** Lines that are stored themselves. Of the others only what the owner has done with them. */
const OWN = new Set<TodoLine["kind"]>(["question", "next", "idea"]);
function put(r: Row) {
  const { id, at, uid, state, ...data } = r;
  rows.set(id, r);
  db.query(
    "INSERT INTO todo VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,uid=excluded.uid,state=excluded.state,data=excluded.data",
  ).run(id, at, uid ?? null, state, JSON.stringify(data));
}
function drop(id: string) {
  if (rows.delete(id)) db.query("DELETE FROM todo WHERE id=?").run(id);
}
/** Also after a copy was put back. */
export function reread() {
  rows.clear();
  db.query("DELETE FROM todo WHERE state!='open' AND at<?").run(now() - KEPT);
  for (const r of db.query("SELECT * FROM todo").all() as any[])
    rows.set(r.id, { ...JSON.parse(r.data), id: r.id, at: r.at, uid: r.uid ?? undefined, state: r.state });
  known = undefined;
}
const hash = (s: string) => Bun.hash(s.toLowerCase().replace(/\s+/g, " ")).toString(36);

// ---------------------------------------------------------------- when the owner last wrote
const heard = new Map<string, { at: number; v: number }>();
/** By hand here. In a terminal, and from before Baton kept that, it is seen by the messages in the index. */
function wrote(s: Session): number {
  const mine = hub.conf(s.uid).wroteAt || 0;
  if (mine && s.owner !== "external") return mine;
  const c = heard.get(s.uid);
  if (c?.at === s.updated) return Math.max(mine, c.v);
  const l = db
      .query(
        "SELECT m.ts, substr(f.text,1,8) t FROM ftsmap m JOIN fts f ON f.rowid=m.rowid WHERE m.uid=? AND m.role='user' ORDER BY m.ts DESC LIMIT 5",
      )
      .all(s.uid) as { ts: number; t: string }[],
    v = l.find((x) => x.t !== "[Baton: " && !x.t.startsWith("/compact"))?.ts || 0;
  heard.set(s.uid, { at: s.updated, v });
  return Math.max(mine, v);
}

// ---------------------------------------------------------------- the lines
/** The entries that can have something, kept until one of them changes. */
let known: { n: number; l: HistoryEntry[]; solved: Map<string, number> } | undefined;
function entries() {
  if (known?.n === history.changes) return known;
  const all = history.allEntries(),
    solved = new Map<string, number>();
  for (const e of all) for (const u of e.resolves || []) solved.set(u, Math.max(solved.get(u) || 0, e.updated));
  return (known = { n: history.changes, l: all.filter((e) => e.asks || e.status === "waiting-on-user"), solved });
}
/** Its work goes on in another session, so whatever waits is asked there. */
const LEFT = new Set(["handoff", "goOn", "move", "merge"]);
const ours = (s: Session | null | undefined): s is Session =>
  !!s && !s.private && !hub.isPrivate(s.uid) && !s.archived && !!account(s.account)?.enabled;
/** Conversations about ideas stand there with their open questions, and an agent of an agent asks its lead. */
const speaks = (s: Session) => !s.idea && !s.lead && !s.readOnly && !s.next && s.origin !== "automated";

const words = (p: Pending): string => {
  if (p.type === "question") {
    const l = p.questions || [];
    return `${l[0]?.question || p.title}${l.length > 1 ? ` (and ${l.length - 1} more)` : ""}`;
  }
  if (p.type === "plan") return "Review the plan";
  if (p.type === "flag" || p.from) return p.title;
  return `Allow ${p.tool || "a step"}: ${p.title}`;
};

export function lines(): TodoLine[] {
  const out: TodoLine[] = [],
    { l: written, solved } = entries(),
    // What the picture of all sessions has seen since the last entry (overview.ts) takes its place until the next one.
    newer = noted().filter((n) => (history.getEntry(n.uid)?.updated || 0) < n.updated),
    l: Pick<HistoryEntry, "uid" | "updated" | "asks" | "status" | "open">[] = [
      ...written.filter((e) => !newer.some((n) => n.uid === e.uid)),
      ...newer.filter((n) => !hub.view(n.uid)?.pending.length).map((n) => ({ ...n, status: "waiting-on-user" as const, open: "" })),
    ],
    byUid = new Map(l.map((e) => [e.uid, e])),
    left = new Map<string, number>();
  for (const x of links()) if (LEFT.has(x.kind)) left.set(x.from, x.at);

  for (const s of hub.attention()) {
    if (!ours(s)) continue;
    if (!s.pending.length) {
      const at = s.since || s.updated;
      out.push({ id: `r:${s.uid}:${at}`, kind: "request", text: s.statusText || "Answer in its terminal", at, uid: s.uid });
    }
    for (const p of s.pending) out.push({ id: `r:${s.uid}:${p.id}`, kind: "request", text: oneLine(words(p), 200), at: p.at, uid: s.uid });
  }
  for (const x of stuck()) {
    const s = hub.view(x.uid);
    if (!ours(s) || s.status === "working" || s.status === "waiting" || wrote(s) > x.at) continue;
    const text = x.failed ? "Look at it: it could not go on" : "Let it go on: it is still paused";
    out.push({ id: `s:${x.uid}:${x.at}`, kind: "stuck", text: x.why ? `${text} (${oneLine(x.why, 100)})` : text, at: x.at, uid: x.uid });
  }
  for (const r of rows.values()) {
    if (r.state !== "open") continue;
    if (r.kind === "question") {
      const s = hub.view(r.uid!),
        e = byUid.get(r.uid!);
      // As soon as the History has seen this answer, it says what really waits.
      if (!ours(s) || !speaks(s) || (left.get(s.uid) || 0) > r.at || wrote(s) > r.at || (e?.asks && e.updated >= r.at)) continue;
      out.push({ id: r.id, kind: r.kind, text: r.text, at: r.at, due: r.due, uid: r.uid, ...inPlace(r, s) });
    } else if (r.kind === "idea") {
      const i = ideaOf(r.idea!);
      if (i?.stage === "open")
        out.push({ id: r.id, kind: r.kind, text: oneLine(i.step || i.title, 200), at: r.at, due: r.due, idea: i.id });
    } else if (r.suggestion) {
      const g = r.suggestion,
        uids = ("action" in g ? g.uids : g.basedOn).filter((u) => hub.view(u));
      if (!uids.length) continue;
      // Since it was suggested the conversation may have become long and cold, or have gone.
      const suggestion = "action" in g ? { ...g, uids, action: safeAction({ ...g, uids }) } : g;
      out.push({ id: r.id, kind: r.kind, text: r.text, at: r.at, due: r.due, uid: "action" in g ? uids[0] : undefined, suggestion });
    }
  }
  for (const e of l) {
    if (!e.asks?.length && (e.asks || e.updated < now() - ROUGH)) continue;
    const s = hub.view(e.uid);
    if (!ours(s) || !speaks(s) || e.status === "superseded") continue;
    if ((left.get(e.uid) || 0) > e.updated || (solved.get(e.uid) || 0) >= e.updated || wrote(s) > e.updated) continue;
    for (const a of e.asks || [{ do: fitting(e.open), due: undefined }])
      if (a.do)
        out.push({
          id: `h:${e.uid}:${hash(a.do)}`,
          kind: "open",
          text: a.do,
          at: e.updated,
          due: a.due,
          uid: e.uid,
          ...(!e.asks && { rough: true as const }),
          // The History says in its own words what waits. If the answer still ends with its question, that is answered from here too.
          ...asking(s),
        });
  }
  return out
    .filter((x) => !settled(x))
    .map((x) => dated(x))
    .sort((a, b) => (a.due ? dueAt(a.due) : Infinity) - (b.due ? dueAt(b.due) : Infinity) || rank(a) - rank(b) || b.at - a.at);
}
const rank = (x: TodoLine) => (x.kind === "request" ? 0 : x.kind === "stuck" ? 1 : x.rough ? 3 : 2);
/** The piece of the conversation that a question was read from. */
const itemOf = (r: { id: string; uid?: string }) => r.id.slice(`q:${r.uid}:`.length);
const tails = new Map<string, { at: number; v: { id: string; role: string } }>();
/** Is the question still the last that was said there? From the conversation if it is in memory, otherwise from the index, which costs no
 * reading. What neither of them knows counts as yes: answer() reads the conversation itself before anything is sent. */
function stillLast(r: Row, s: Session): boolean {
  const said = hub.lastText(s.uid);
  if (said) return said.id === itemOf(r);
  let c = tails.get(s.uid);
  if (c?.at !== s.updated) {
    const v = db.query("SELECT m.item id, m.role FROM ftsmap m WHERE m.uid=? ORDER BY m.ts DESC, m.rowid DESC LIMIT 1").get(s.uid);
    // The index comes a little later than the answer. What it does not know yet is asked again.
    if (!v) return true;
    tails.set(s.uid, (c = { at: s.updated, v: v as { id: string; role: string } }));
  }
  return c.v.role !== "user" && c.v.id === itemOf(r);
}
const tried = new Map<string, number>();
/** A question from before Baton kept the end of the answer with it. The index still has that answer, so it can be answered where it stands too. */
function fromBefore(r: Row): Row {
  if ((tried.get(r.id) || 0) > now() - 2000) return r;
  tried.set(r.id, now());
  const t = (
    db
      .query("SELECT f.text FROM ftsmap m JOIN fts f ON f.rowid=m.rowid WHERE m.uid=? AND m.item=? AND m.role!='user' LIMIT 1")
      .get(r.uid!, itemOf(r)) as { text: string } | null
  )?.text;
  if (t === undefined) return r;
  // The index keeps the first 24,000 characters of a message. Of a longer one its end is missing, and that is the part that asks.
  const e = t.length < 24_000 ? ending(t) : undefined,
    nu = { ...r, end: e?.end ?? "", cut: e?.cut, one: e?.one };
  tried.delete(r.id);
  put(nu);
  later();
  return nu;
}
/** The question with which the last answer of a session ended, as long as nobody has settled it. There is one at most (unask()). */
const questionOf = (uid: string) => [...rows.values()].find((r) => r.uid === uid && r.kind === "question" && r.state === "open");
/** For a line that comes from the History: the question of its session, if it can be answered where it stands. */
function asking(s: Session): Pick<TodoLine, "ask"> {
  const r = questionOf(s.uid);
  return r && wrote(s) <= r.at ? inPlace(r, s) : {};
}
/** Can it be answered where it stands? Only while its agent rests, in a session that Baton can write to, and while the question is the last that
 * was said there. */
function inPlace(r: Row, s: Session): Pick<TodoLine, "ask"> {
  if (s.status !== "idle" || s.owner === "external" || !stillLast(r, s)) return {};
  if (r.end === undefined) r = fromBefore(r);
  if (!r.end) return {};
  return { ask: { end: r.end, ...(r.cut && { cut: true as const }), ...(r.one && { one: true as const }) } };
}
/** The History may say in other words what was settled. That holds until the owner writes there again; from then on it knows better. */
function settled(x: TodoLine): boolean {
  const r = rows.get(x.id);
  if (x.kind !== "open") return !!r && r.state !== "open";
  const last = wrote(hub.view(x.uid!)!);
  return [...rows.values()].some(
    (o) => o.uid === x.uid && (o.state === "done" || o.state === "dismissed") && (o.ended || 0) >= last && same(o.text, x.text),
  );
}
function dated(x: TodoLine): TodoLine {
  if (OWN.has(x.kind)) return x;
  const r =
    rows.get(`d:${x.id}`) ??
    (x.kind === "open" ? [...rows.values()].find((o) => o.state === "dated" && o.uid === x.uid && same(o.text, x.text)) : undefined);
  return r ? { ...x, due: r.due } : x;
}

/** For the start of a window, which must not fail for the sake of a list. */
export function current(): TodoLine[] {
  try {
    return lines();
  } catch (e) {
    log("todo", e as Error);
    return [];
  }
}

// ---------------------------------------------------------------- telling the clients
let soon: Timer | null = null,
  last = "";
function tell() {
  if (soon) clearTimeout(soon);
  soon = null;
  try {
    const list = lines(),
      s = JSON.stringify(list);
    if (s === last) return;
    last = s;
    hub.emit({ t: "todo", list });
  } catch (e) {
    log("todo", e as Error);
  }
}
const later = () => void (soon ??= setTimeout(tell, WAIT));

// ---------------------------------------------------------------- what the owner does
const find = (id: unknown) => {
  const x = lines().find((l) => l.id === String(id));
  if (!x) throw fault("This is not in the list any more");
  return x;
};
/** Done, or not wanted: either way the line goes. The session, the idea and the agent stay as they are. */
export function settle(ids: unknown[], done: boolean): string[] {
  const all = lines(),
    l = ids.flatMap((id) => all.find((x) => x.id === String(id)) ?? []);
  if (!l.length) throw fault("This is not in the list any more");
  for (const x of l) {
    const r = rows.get(x.id) ?? { id: x.id, at: x.at, uid: x.uid, kind: x.kind, text: x.text };
    put({ ...r, state: done ? "done" : "dismissed", ended: now() });
    if (x.suggestion) suggestionSettled(x.suggestion.id, done ? "started" : "dismissed");
  }
  tell();
  return l.map((x) => x.id);
}
export function back(ids: unknown[]) {
  for (const id of ids.map(String)) {
    const r = rows.get(id);
    if (!r || r.state === "open" || r.state === "dated") continue;
    OWN.has(r.kind) ? put({ ...r, state: "open", ended: undefined }) : drop(id);
    if (r.suggestion) suggestionSettled(r.suggestion.id, "todo");
  }
  tell();
}
export function setDue(id: unknown, due: unknown) {
  const d = due ? String(due) : undefined,
    x = find(id);
  if (d && Number.isNaN(dueAt(d))) throw fault("Choose a day");
  if (OWN.has(x.kind)) put({ ...rows.get(x.id)!, due: d });
  else put({ id: `d:${x.id}`, at: now(), uid: x.uid, state: "dated", kind: x.kind, text: x.text, due: d });
  tell();
}
/** From the suggestions or from the ideas. */
export function push(p: { suggestion?: unknown; idea?: unknown }) {
  const s = p.suggestion ? [...suggestions().continue, ...suggestions().fresh].find((x) => x.id === p.suggestion) : undefined;
  if (p.suggestion && !s) throw fault("This suggestion is not there any more");
  const idea = p.idea ? String(p.idea) : s && "action" in s && s.action === "idea" ? s.ideaId : undefined;
  if (idea) {
    const i = ideaOf(idea);
    if (i?.stage !== "open") throw fault("Only an open idea can wait for you");
    put({ ...rows.get(`i:${idea}`), id: `i:${idea}`, at: now(), state: "open", kind: "idea", text: i.title, idea, ended: undefined });
  } else if (s)
    put({
      id: `n:${s.id}`,
      at: now(),
      uid: "action" in s ? s.uids[0] : undefined,
      state: "open",
      kind: "next",
      text: s.title,
      suggestion: s,
    });
  else throw fault("There is nothing to put on the list");
  if (s) dismiss(s.id, "todo");
  tell();
}
/** The work that was suggested has begun. */
export function begun(suggestion: string) {
  const r = rows.get(`n:${suggestion}`);
  if (r?.state !== "open") return;
  put({ ...r, state: "done", ended: now() });
  tell();
}
/** For the activity list of the phones. */
export const textOf = (id: string) => rows.get(id)?.text;
/** The session of a line that can be answered where it stands, for the rules of the phones. */
export const answerable = (id: string) => current().find((x) => x.id === id && x.ask)?.uid;

// ---------------------------------------------------------------- answered where it stands
/**
 * The owner answers a question where it stands. It is a message of theirs like one that is typed in the session, and no approval of anything:
 * requests of an agent are answered on their cards. It goes only to the question that was shown. If the agent has said more since, or works
 * again, the owner has to read that first, so nothing is sent and the line leads to the session from then on.
 * way "new": for a long conversation whose cache has expired. The same agent goes on in a new session, from a hand-over (anew.ts), and gets the
 * question with the answer.
 */
export async function answer(id: unknown, text: unknown, o: { way?: "new"; confirm?: string[] } = {}): Promise<{ uid: string }> {
  const x = find(id),
    words = typeof text === "string" ? text.trim() : "",
    // A line of the History has no question of its own: it is answered through the one of its session.
    q = x.uid && x.ask ? questionOf(x.uid) : undefined;
  if (!x.uid || !q) throw fault("Answer this one in its session");
  if (!words) throw fault("Write an answer first");
  const uid = x.uid;
  // One answer at a time for a session: while the first is still on its way, the question looks open to a second one.
  if (sending.has(uid)) throw fault("Your answer to this is on its way");
  sending.add(uid);
  try {
    return await give(uid, q, words, o);
  } finally {
    sending.delete(uid);
  }
}
const sending = new Set<string>();
async function give(uid: string, q: Row, words: string, o: { way?: "new"; confirm?: string[] }): Promise<{ uid: string }> {
  const t = await hub.transcript(uid, true),
    said = t.items.findLast((i) => i.k === "text" || i.k === "user");
  if (hub.view(uid)?.status !== "idle") throw fault("Its agent works again. Wait for it, or write to it in the session");
  if (said?.k !== "text" || said.id !== itemOf(q)) {
    put({ ...q, end: "", cut: undefined, one: undefined });
    tell();
    throw fault("More has been said there since. Read it in the session and answer there");
  }
  if (o.way !== "new") {
    await hub.send(uid, words, undefined, "steer", o.confirm);
    return { uid };
  }
  const nu = await carryOn(
    uid,
    `The earlier session ended with a question to the owner. It stands at the end of “Where it stopped”:\n\n> ${q.text}\n\nThe owner's answer to it:\n\n${words}`,
    { confirm: o.confirm },
  );
  later();
  return { uid: nu };
}

// ---------------------------------------------------------------- the end of an answer
/** Whoever writes in a terminal is seen through the index, which comes a little later. */
function lastIndexed(uid: string) {
  const r = db
    .query(
      "SELECT m.item id, m.role, m.ts, f.text FROM ftsmap m JOIN fts f ON f.rowid=m.rowid WHERE m.uid=? ORDER BY m.ts DESC, m.rowid DESC LIMIT 1",
    )
    .get(uid) as { id: string; role: string; ts: number; text: string } | null;
  return r && r.role !== "user" ? r : undefined;
}
function hear(uid: string, more = [3000, 20_000]) {
  const s = hub.view(uid);
  if (!ours(s) || !speaks(s)) return;
  const said = s.owner === "external" ? lastIndexed(uid) : hub.lastText(uid);
  if (!said) {
    if (s.owner === "external" && more.length) setTimeout(() => hear(uid, more.slice(1)), more[0]);
    return;
  }
  const e = ending(said.text),
    id = `q:${uid}:${said.id}`;
  if (!e || rows.has(id)) return;
  unask(uid); // the newer question takes the place of the one before
  put({ id, at: said.ts, uid, state: "open", kind: "question", text: e.q, end: e.end ?? "", cut: e.cut, one: e.one });
  later();
}
const unask = (uid: string) => {
  for (const r of [...rows.values()]) if (r.uid === uid && r.kind === "question" && r.state === "open") drop(r.id);
};

export function beginTodo() {
  reread();
  history.setSettled((uid) =>
    [...rows.values()]
      .filter((r) => r.uid === uid && (r.kind === "open" || r.kind === "question") && (r.state === "done" || r.state === "dismissed"))
      .map((r) => ({ text: r.text, at: r.ended || r.at, done: r.state === "done" }))
      .sort((a, b) => a.at - b.at),
  );
  hub.written.add((uid, byHand) => {
    if (!byHand || hub.isPrivate(uid)) return;
    hub.adopt(uid, { wroteAt: now() });
    unask(uid);
    later();
  });
  hub.turnEnded.add((uid, r) => {
    if (r.error || r.limit || r.cancelled || hub.isPrivate(uid)) return;
    try {
      hear(uid);
    } catch (e) {
      log("todo", e as Error); // others wait behind this
    }
  });
  hub.onEvent((e) => {
    if (e.t === "gone") {
      heard.delete(e.uid);
      tails.delete(e.uid);
      for (const id of tried.keys()) if (id.startsWith(`q:${e.uid}:`)) tried.delete(id);
      for (const r of [...rows.values()]) if (r.uid === e.uid && r.kind !== "next") drop(r.id);
    }
    if (["sessions", "history", "ideas", "sleep", "links", "gone", "accounts", "overview"].includes(e.t)) later();
  });
  later(); // a window may have been faster
}
