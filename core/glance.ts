// What the Mac shows outside Baton's window: the panel in the menu bar, the menu of the Dock, and what is kept in view above other apps. It is asked
// for again and again while one of them is open, so it is small. It only tells; whoever wants to answer an agent opens its session, where the
// whole question stands.
import { byExpiry, outlook } from "./advice.ts";
import { accounts, prefs } from "./config.ts";
import { day } from "./day.ts";
import * as hub from "./hub.ts";
import { pack } from "./lanes.ts";
import * as quota from "./quota.ts";
import * as relay from "./relay.ts";
import type { Look, Session } from "./types.ts";
import { log } from "./util.ts";

export interface GlanceRow {
  uid: string;
  title: string;
  /** Two letters and the colour of its account. */ badge: string;
  color: string;
  /** What it wants, or what it does. */ text: string;
  /** Since when, or when it was finished. */ at: number;
  todo?: [done: number, all: number];
}
/** One that stands above other apps. */
export interface GlanceFloat extends GlanceRow {
  state: "need" | "work" | "done";
  /** The owner has chosen it. Otherwise it is there because everything is that works. */ kept: boolean;
}
export interface GlanceCap {
  id: string;
  label: string;
  badge: string;
  color: string;
  /** Percent left; null when nobody knows. */ week: number | null;
  five: number | null;
  /** When the tighter of both begins anew. */ resetsAt: number | null;
  stale: boolean;
  /** Its week ends first, so it is to be used first. */ first: boolean;
  out: boolean;
}
export interface Glance {
  needs: GlanceRow[];
  working: GlanceRow[];
  done: GlanceRow[];
  /** All of them, also those that are not listed. */ counts: { needs: number; working: number; done: number };
  caps: GlanceCap[];
  /** Above other apps: what is kept in view, or everything if the owner wants that, as long as something happens in it. */ float: GlanceFloat[];
  /** Something may have to stand there, so it is worth asking. */ floats: boolean;
  next?: { label: string; at: number };
  /** The last hours: for each account rows of [from, till, waited for the owner], in minutes since "from". Short, because it is asked for often. */
  day?: { from: number; at: number; lanes: { color: string; rows: [from: number, till: number, waited: 0 | 1][][] }[] };
  look: Look;
}
const MOST = 5,
  /** What works is shown above other apps, and when it has finished, for so long. What was chosen stays until it is read. */ FRESH =
    15 * 60_000,
  /** The picture has so many hours, and moves on by a minute at a time. */ HOURS = 12,
  MIN = 60_000;
const ORDER: GlanceFloat["state"][] = ["need", "work", "done"];
let drawn: { at: number; busy: string; v: Glance["day"] } | null = null;
/** The panel asks every three seconds. Half a minute old is new enough for a line on which a minute is a third of a point. */
function lately(busy: string): Glance["day"] {
  if (drawn && drawn.busy === busy && Date.now() - drawn.at < 30_000) return drawn.v;
  try {
    drawn = { at: Date.now(), busy, v: draw() };
  } catch (e) {
    // Who needs the owner is what the menu bar is for. It says so without the picture as well.
    log("menu bar", e as Error);
    drawn = { at: Date.now(), busy, v: undefined };
  }
  return drawn.v;
}
function draw(): Glance["day"] {
  const d = day(HOURS),
    m = (t: number) => Math.round((t - d.from) / MIN),
    lanes = accounts.flatMap((a) => {
      const { rows, list } = pack(
        d.list
          .filter((x) => x.account === a.id)
          .map((x) => ({ key: x.uid, from: m(x.l[0][0]), to: Math.max(m(x.l[0][0]) + 3, m(x.l.at(-1)![1])), l: x.l })),
        4,
      );
      return rows
        ? [
            {
              color: a.color,
              rows: Array.from({ length: Math.min(rows, 6) }, (_, r) =>
                list
                  .filter((x) => x.row === r)
                  .flatMap((x) => x.l.map((p): [number, number, 0 | 1] => [m(p[0]), m(p[1]), p[2] === 1 ? 1 : 0])),
              ),
            },
          ]
        : [];
    });
  return lanes.length ? { from: d.from, at: d.at, lanes } : undefined;
}
const left = (used: number | null | undefined) => (used == null ? null : Math.max(0, Math.round(100 - used)));

export function glance(): Glance {
  const acc = new Map(accounts.map((a) => [a.id, a])),
    all = hub.list().filter((s) => !s.private && !s.archived && (s.origin !== "automated" || s.status !== "idle")),
    own = all.filter((s) => !s.idea && !s.lead),
    needs = all.filter((s) => s.status === "waiting").sort((a, b) => (a.since || 0) - (b.since || 0)),
    working = own.filter((s) => s.status === "working" || s.status === "starting").sort((a, b) => (b.since || 0) - (a.since || 0)),
    done = own.filter((s) => s.unread && s.status === "idle"),
    row = (s: Session): GlanceRow => ({
      uid: s.uid,
      title: s.title,
      badge: acc.get(s.account)?.badge || "",
      color: acc.get(s.account)?.color || "gray",
      text: s.statusText || (s.status === "waiting" ? "Needs you" : s.status === "idle" ? "" : "Working"),
      at: s.status === "idle" ? s.updated : s.since || s.updated,
      todo: s.todo,
    }),
    state = (s: Session): GlanceFloat["state"] | null =>
      s.status === "waiting" ? "need" : s.status === "working" || s.status === "starting" ? "work" : s.unread ? "done" : null,
    /** An agent that works for another one stands there with its question only, as in the menu bar. */
    seen = (s: Session) =>
      !!state(s) &&
      (s.inView ||
        (prefs.look.float && !s.idea && (!s.lead || s.status === "waiting") && (state(s) !== "done" || Date.now() - s.updated < FRESH))),
    float = all
      .filter(seen)
      .sort((a, b) => ORDER.indexOf(state(a)!) - ORDER.indexOf(state(b)!) || (a.since || a.updated) - (b.since || b.updated))
      .slice(0, MOST)
      .map((s): GlanceFloat => ({ ...row(s), text: s.statusText || row(s).text || "Finished", state: state(s)!, kept: !!s.inView })),
    quotas = quota.quotas(),
    first = quotas
      .map((q) => ({
        account: q.account,
        verdict: "ok" as const,
        ...outlook(q, prefs.defaults[q.account]?.model || "", prefs.reserve[q.account]),
      }))
      .sort(byExpiry)
      .find((r) => r.state === "ok" && r.week != null)?.account,
    next = relay
      .armed()
      .filter((t) => t.dueAt)
      .sort((a, b) => a.dueAt! - b.dueAt!)[0];
  return {
    needs: needs.slice(0, MOST).map(row),
    working: working.slice(0, MOST).map(row),
    done: done.slice(0, MOST).map(row),
    counts: { needs: needs.length, working: working.length, done: done.length },
    float,
    floats: prefs.look.float || all.some((s) => s.inView),
    caps: quotas
      .filter((q) => q.windows.length)
      .map((q) => {
        const a = acc.get(q.account)!,
          week = q.windows.find((w) => !w.scope && w.span > 1000),
          five = q.windows.find((w) => !w.scope && w.span <= 1000),
          tight = q.windows.find((w) => w.id === q.binding) || week || five;
        return {
          id: q.account,
          label: a.label,
          badge: a.badge,
          color: a.color,
          week: left(week?.used),
          five: left(five?.used),
          resetsAt: tight?.resetsAt ?? null,
          stale: !!tight?.stale,
          first: q.account === first,
          out: !!a.signedOut,
        };
      }),
    next: next && { label: next.label, at: next.dueAt! },
    day: lately([...needs, ...working].map((s) => s.uid).join()),
    look: prefs.look,
  };
}
