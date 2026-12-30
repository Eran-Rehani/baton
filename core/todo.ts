// What waits for the owner, over all sessions, one action a line. Nothing here asks a model: requests come from the sessions themselves, a
// question at the end of an answer is read there and then (asks.ts), the rest is what the History sweep has written down anyway (history.ts), what
// has not come back from a pause (sleep.ts), and what the owner puts here from the suggestions and the ideas. No conversation is opened for it.
//
// Most lines are worked out anew each time, so they are gone as soon as their reason is. Only four things are stored: questions, what the owner has
// put here, what they have settled, and dates that they have set.
import { dueAt, closing, fitting, same } from "./asks.ts";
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
      out.push({ id: r.id, kind: r.kind, text: r.text, at: r.at, due: r.due, uid: r.uid });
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
        });
  }
  return out
    .filter((x) => !settled(x))
    .map((x) => dated(x))
    .sort((a, b) => (a.due ? dueAt(a.due) : Infinity) - (b.due ? dueAt(b.due) : Infinity) || rank(a) - rank(b) || b.at - a.at);
}
const rank = (x: TodoLine) => (x.kind === "request" ? 0 : x.kind === "stuck" ? 1 : x.rough ? 3 : 2);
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
  const q = closing(said.text),
    id = `q:${uid}:${said.id}`;
  if (!q || rows.has(id)) return;
  unask(uid); // the newer question takes the place of the one before
  put({ id, at: said.ts, uid, state: "open", kind: "question", text: q });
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
      for (const r of [...rows.values()]) if (r.uid === e.uid && r.kind !== "next") drop(r.id);
    }
    if (["sessions", "history", "ideas", "sleep", "links", "gone", "accounts", "overview"].includes(e.t)) later();
  });
  later(); // a window may have been faster
}
