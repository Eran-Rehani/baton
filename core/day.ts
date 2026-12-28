// The last hours of all agents on one line of time: who worked when, and when somebody stood still because nobody answered. What Baton has seen
// itself is exact (stretches.ts). For the time before it kept that, and for work while it was closed, two other sources tell about when it
// was: Claude's files, in which five minutes something was used, and the messages of all agents, when they were said.
import { SLOT } from "./cache.ts";
import { account, accounts, prefs } from "./config.ts";
import { db } from "./db.ts";
import * as hub from "./hub.ts";
import { since, type Stretch } from "./stretches.ts";
import { now } from "./util.ts";

const HOUR = 3600_000,
  MIN = 60_000;
/** 0: it worked. 1: it had asked the owner something. 2: it worked, but the times are known to about five minutes only. */
export type Piece = [from: number, till: number, what: 0 | 1 | 2];
export interface DayRow {
  uid: string;
  title: string;
  account: string;
  l: Piece[];
}
export interface Day {
  from: number;
  at: number;
  list: DayRow[];
  /** Of all agents together. */ work: number;
  /** While at least one of them stood still for an answer. */ waited: number;
  /** So many worked at the same time. */ most: number;
}
interface Said {
  ts: number;
  mine: boolean;
}

/** What was used in which five minutes, as stretches. Where Baton has seen the session itself, that counts. */
export function fromSlots(slots: number[], seen: Piece[], said: Said[], updated: number, t = now()): Piece[] {
  const out: Piece[] = [],
    free = [...new Set(slots)].sort((a, b) => a - b).filter((s) => !seen.some((p) => p[0] < (s + 1) * SLOT && p[1] > s * SLOT));
  for (let i = 0; i < free.length;) {
    let j = i;
    while (j + 1 < free.length && free[j + 1] - free[j] <= 2) j++;
    const begin = free[i] * SLOT,
      last = free[j] * SLOT,
      // It began with a request, if there was one in these minutes, and ended with the last thing that is known of it.
      a = said.find((x) => x.mine && x.ts >= begin && x.ts < begin + SLOT)?.ts ?? begin,
      b =
        updated >= last && updated < last + SLOT
          ? updated
          : (said.findLast((x) => !x.mine && x.ts >= last && x.ts < last + SLOT)?.ts ?? last + SLOT);
    out.push([a, Math.min(t, b > a ? b : a + MIN), 2]);
    i = j + 1;
  }
  return out;
}
/** From each request to the last word of its answer. Some agents tell only when a request was made; the last one ends when the session does. */
export function fromTalk(said: Said[], seen: Piece[], updated: number, t = now()): Piece[] {
  const out: Piece[] = [];
  said.forEach((x, i) => {
    if (!x.mine) return;
    let end = x.ts,
      j = i + 1;
    for (; j < said.length && !said[j].mine; j++) end = said[j].ts;
    if (end <= x.ts && j === said.length) end = updated;
    // An answer after half a day was brought by a timer, and not worked on all the time. And a minute stands for what nobody knows.
    end = Math.min(t, end > x.ts && end - x.ts < 3 * HOUR ? end : x.ts + MIN);
    // Close to what Baton has seen itself, it has seen this as well.
    if (end > x.ts && !seen.some((p) => p[0] - 2 * MIN < end && p[1] + 2000 > x.ts)) out.push([x.ts, end, 2]);
  });
  return out;
}
/** Puts together what touches, and cuts off what lies before the beginning. */
export function join(l: Piece[], from: number): Piece[] {
  const out: Piece[] = [];
  for (const [a, b, what] of l.filter((p) => p[1] > from).sort((x, y) => x[0] - y[0])) {
    const p = out.at(-1);
    if (p && p[2] === what && a - p[1] < 2000) p[1] = Math.max(p[1], b);
    else out.push([Math.max(a, from), b, what]);
  }
  return out;
}
/** The three numbers above the picture. */
export function sums(rows: Piece[][]): Pick<Day, "work" | "waited" | "most"> {
  let work = 0,
    waited = 0,
    most = 0,
    n = 0,
    asking = 0,
    begun = 0;
  const marks = rows.flatMap((l) => l.flatMap(([a, b, what]) => [[a, 1, what] as const, [b, -1, what] as const]));
  // What ends goes before what begins, so that one after the other does not count as two at once.
  for (const [t, d, what] of marks.sort((x, y) => x[0] - y[0] || x[1] - y[1]))
    if (what === 1) {
      if (d > 0 && !asking++) begun = t;
      if (d < 0 && !--asking) waited += t - begun;
    } else {
      work -= d * t;
      most = Math.max(most, (n += d));
    }
  return { work, waited, most };
}

export function day(hours = 24): Day {
  const at = now(),
    from = at - hours * HOUR,
    seen = new Map<string, Stretch[]>(),
    slots = new Map<string, number[]>(),
    into = <T>(m: Map<string, T[]>, k: string, v: T) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);
  for (const x of since(from)) into(seen, x.uid, x);
  for (const a of accounts)
    if (a.provider === "claude")
      for (const r of db
        .query("SELECT f.uid uid, s.slot slot FROM spend s JOIN files f ON f.path=s.src WHERE s.account=? AND s.slot>=?")
        .all(a.id, Math.floor(from / SLOT)) as { uid: string; slot: number }[])
        into(slots, r.uid, r.slot);
  const talk = db.query("SELECT ts, role='user' mine FROM ftsmap WHERE uid=? AND ts>=? ORDER BY ts, role DESC"),
    list: DayRow[] = [];
  for (const { uid } of db
    .query("SELECT uid FROM sessions WHERE updated>=? UNION SELECT uid FROM stretches WHERE till>=?")
    .all(from, from) as {
    uid: string;
  }[]) {
    const s = hub.view(uid);
    if (!s || s.private || s.idea || !account(s.account)?.enabled || (s.origin === "automated" && !prefs.showAutomated)) continue;
    const exact = (seen.get(uid) || []).map((x): Piece => [x.at, x.till, x.wait ? 1 : 0]),
      said = (talk.all(uid, from) as { ts: number; mine: number }[]).map((x) => ({ ts: x.ts, mine: !!x.mine })),
      // Models without a known price leave no slots, and neither do the other agents. There the messages tell.
      used = fromSlots(slots.get(uid) || [], exact, said, s.updated, at),
      l = join([...exact, ...used, ...fromTalk(said, [...exact, ...used], s.updated, at)], from);
    if (l.length) list.push({ uid, title: s.title, account: s.account, l });
  }
  return { from, at, list: list.sort((a, b) => a.l[0][0] - b.l[0][0]), ...sums(list.map((x) => x.l)) };
}
