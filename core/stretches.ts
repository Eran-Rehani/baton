// When agents worked, and when they stood still because they had asked the owner something. The hub shows every session here whenever its state
// changes; each stretch becomes one row as soon as it ends, and those that go on are written down every minute, so that little is lost when
// Baton is ended by force. day.ts draws a line of time from it. Private sessions are never written down.
import { db } from "./db.ts";
import type { Session } from "./types.ts";
import { log, now } from "./util.ts";

const KEEP = 15 * 86400_000,
  /** Shorter ones are only the way from one state to the next. */ LEAST = 1000,
  open = new Map<string, { at: number; wait: boolean }>();
let written = 0;
/** This is told in passing, in the middle of what matters more. Whatever goes wrong here is written to the log, and nothing else suffers from it. */
const quietly = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    log("stretches", e as Error);
  }
};
const put = (uid: string, at: number, till: number, wait: boolean) =>
  till - at >= LEAST &&
  quietly(() =>
    db
      .query("INSERT INTO stretches VALUES(?,?,?,?) ON CONFLICT(uid,at) DO UPDATE SET till=max(till,excluded.till),wait=excluded.wait")
      .run(uid, at, till, wait ? 1 : 0),
  );

/** This is how a session is now. */
export function saw(s: Pick<Session, "uid" | "status" | "since" | "private">) {
  if (s.private) return;
  const t = now(),
    had = open.get(s.uid),
    wait = s.status === "waiting";
  if (!wait && s.status !== "working" && s.status !== "starting") {
    if (had) put(s.uid, had.at, t, had.wait);
    open.delete(s.uid);
    return;
  }
  if (had?.wait === wait) return;
  if (had) put(s.uid, had.at, t, had.wait);
  // One that Baton meets in the middle of its work, for example in a terminal, tells since when it has been at it.
  open.set(s.uid, { at: had ? t : Math.min(t, s.since || t), wait });
}
/** Writes down what is not over yet. "known": is there still such a session? New ones have another name until their agent has chosen one. */
export function keep(known: (uid: string) => boolean, always = false) {
  const t = now();
  if (!always && t - written < 60_000) return;
  written = t;
  for (const [uid, o] of open) known(uid) ? put(uid, o.at, t, o.wait) : open.delete(uid);
}
export const erase = (uid: string) => {
  open.delete(uid);
  quietly(() => db.query("DELETE FROM stretches WHERE uid=?").run(uid));
};
export const tidy = () => quietly(() => db.query("DELETE FROM stretches WHERE till<?").run(now() - KEEP));

export interface Stretch {
  uid: string;
  at: number;
  till: number;
  wait: boolean;
}
/** Everything since then, also what goes on at this moment. */
export function since(from: number): Stretch[] {
  const t = now(),
    m = new Map<string, Stretch>();
  // What goes on now counts from its first moment; whoever looks sees it grow.
  for (const r of db.query("SELECT uid,at,till,wait FROM stretches WHERE till>? ORDER BY at").all(from) as any[])
    m.set(`${r.uid} ${r.at}`, { ...r, wait: !!r.wait });
  for (const [uid, o] of open) m.set(`${uid} ${o.at}`, { uid, at: o.at, till: t, wait: o.wait });
  return [...m.values()].filter((x) => x.till > x.at);
}
