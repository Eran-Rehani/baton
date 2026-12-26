// Messages to the owner that do not come from a session's own state: from scripts on this Mac (baton-core notify …) and from agents that
// want to tell something now. They ring the phone and stay on the Now page until they are put away.
import { db } from "./db.ts";
import { emit } from "./hub.ts";
import { now, rid } from "./util.ts";

export interface Notice {
  id: string;
  at: number;
  title: string;
  body: string;
  /** Who says it: the name of a script, or of an agent and its session. */ who: string;
  uid?: string;
}
export const beginNotices = () => {
  db.run(
    "CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY, at INTEGER, title TEXT, body TEXT, who TEXT, uid TEXT, seen INTEGER DEFAULT 0)",
  );
  db.query("DELETE FROM notices WHERE at<?").run(now() - 30 * 86400_000);
};
export const notices = (): Notice[] =>
  (db.query("SELECT * FROM notices WHERE seen=0 ORDER BY at DESC LIMIT 30").all() as any[]).map(({ seen, uid, ...n }) => ({
    ...n,
    ...(uid ? { uid } : {}),
  }));
const publish = () => emit({ t: "notices", list: notices() });
export function away(id?: string) {
  if (id) db.query("UPDATE notices SET seen=1 WHERE id=?").run(id);
  else db.run("UPDATE notices SET seen=1");
  publish();
}
const line = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
/** Cleans and stores a message. "key": a newer one with the same key takes the place of the older one. */
export function keep(p: { title?: unknown; body?: unknown; who?: unknown; key?: unknown; uid?: string }): Notice {
  const n: Notice = {
    id: p.key ? `k:${line(p.key, 80)}` : rid(),
    at: now(),
    title: line(p.title, 160) || "Message",
    body: line(p.body, 2000),
    who: line(p.who, 80),
    uid: p.uid,
  };
  db.query("INSERT OR REPLACE INTO notices VALUES(?,?,?,?,?,?,0)").run(n.id, n.at, n.title, n.body, n.who, n.uid ?? null);
  publish();
  return n;
}
