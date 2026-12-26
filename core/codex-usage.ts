// What Codex has used, per day and model, from the files of its sessions: ~/.codex/sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl,
// and archived_sessions/. Codex compresses old files (.zst). Read-only. Only numbers and model names are taken, never a text.
import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { localDay } from "./claude-index.ts";
import { accounts } from "./config.ts";
import { db } from "./db.ts";
import type { Account } from "./types.ts";
import { expand, log, shared, sleep } from "./util.ts";

interface Roll {
  key: string;
  path: string;
  size: number;
  mtime: number;
}
/** What has to be known to go on reading a file where the last pass ended. */
interface St {
  /** Model of the current turn. */ m?: string;
  /** The last total that was reported. */ t?: number[];
  /** In this turn every answer has a record of its own; the totals say the same once more. */ own?: boolean;
  /** The file may begin with a copy of another one. */ copy?: boolean;
  /** Fingerprint of the bytes before the place where the last pass ended. */ end?: string;
}
const mine = () => accounts.filter((a) => a.provider === "codex" && a.installed && a.enabled);

/** All session files, the oldest first: a conversation is counted before those that were branched off from it. Null: not readable now. */
function rolls(a: Account): Roll[] | null {
  const home = expand(a.configDir || "~/.codex"),
    out = new Map<string, Roll>();
  for (const dir of ["sessions", "archived_sessions"]) {
    let names: string[] = [];
    try {
      names = readdirSync(join(home, dir), { recursive: true }) as string[];
    } catch (e: any) {
      if (dir === "sessions" || e.code !== "ENOENT") return null;
    }
    for (const n of names) {
      const m = /^(.+)\.jsonl(\.zst)?$/.exec(basename(n)),
        // Archiving and compressing move a file but keep its name, so the name is what it is known by.
        key = `codex:${m?.[1]}`;
      if (!m || (m[2] && out.has(key))) continue; // for a moment both exist; the plain one is the one in use
      try {
        const path = join(home, dir, n),
          s = statSync(path);
        out.set(key, { key, path, size: s.size, mtime: Math.round(s.mtimeMs) });
      } catch {}
    }
  }
  return [...out.values()].sort((x, y) => (x.key < y.key ? -1 : 1));
}

/** The content of a file from a place on, unpacked if it is packed. */
async function* bytes(path: string, from: number, chunk = 4 << 20): AsyncGenerator<Buffer> {
  if (path.endsWith(".zst")) {
    for await (const c of Bun.file(path)
      .stream()
      .pipeThrough(new DecompressionStream("zstd" as any)) as any as AsyncIterable<Uint8Array>) {
      if (from < c.length) yield Buffer.from(c.buffer, c.byteOffset + from, c.length - from);
      from = Math.max(0, from - c.length);
    }
    return;
  }
  const fd = openSync(path, "r");
  try {
    for (;;) {
      const b = Buffer.allocUnsafe(chunk),
        n = readSync(fd, b, 0, chunk, from);
      if (n <= 0) return;
      from += n;
      yield b.subarray(0, n);
      await sleep(0); // the window does not wait for a long file
    }
  } finally {
    closeSync(fd);
  }
}
/** A fingerprint of what lies before a place. If Codex has written a file anew, it is another one. */
async function before(path: string, end: number) {
  const got: Buffer[] = [];
  let left = Math.min(end, 512);
  for await (const b of bytes(path, end - left, 512)) {
    got.push(b.subarray(0, left));
    if ((left -= b.length) <= 0) break;
  }
  return left > 0 ? "" : Bun.hash(Buffer.concat(got)).toString(36);
}
/** The kind of a record stands in its first characters. All others hold the conversation; they are not even parsed. */
const WANT = /"type":"(?:session_meta|turn_context|token_usage_record|token_count)"/;
/** Hands over the complete records from a place on. Returns the place after the last one: a line that is still being written waits. */
async function records(path: string, from: number, on: (r: any) => void) {
  let rest: Buffer[] = [];
  for await (const b of bytes(path, from)) {
    let s = 0;
    for (let e: number; (e = b.indexOf(10, s)) >= 0; s = e + 1) {
      const l = rest.length ? Buffer.concat([...rest, b.subarray(s, e)]) : b.subarray(s, e);
      rest = [];
      from += l.length + 1;
      if (!WANT.test(l.toString("latin1", 0, 240))) continue;
      let r: any;
      try {
        r = JSON.parse(l.toString("utf8"));
      } catch {
        continue; // not reported: the message would quote the line
      }
      on(r);
    }
    if (s < b.length) rest.push(Buffer.from(b.subarray(s)));
  }
  return from;
}

const FIELDS = [
  "input_tokens",
  "cached_input_tokens",
  "cache_write_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
];
const nums = (u: any): number[] => FIELDS.map((k) => Math.max(0, Number(u?.[k]) || 0));
/** The session a file belongs to. What Codex starts by itself, subagents and its reviewer, counts for the session that started it. */
const root = (p: any): string =>
  p.parent_thread_id || p.source?.subagent
    ? [p.session_id, p.parent_thread_id, p.source?.subagent?.thread_spawn?.parent_thread_id].find((x) => x && x !== p.id) || p.id
    : p.id;

async function index(a: Account, f: Roll, anew = false): Promise<string | null> {
  const row = db.query("SELECT uid,offset,state FROM files WHERE path=?").get(f.key) as any,
    more = row && !anew,
    st: St = more ? JSON.parse(row.state) : {},
    from: number = more ? row.offset : 0,
    days = new Map<string, number[]>(),
    fresh = new Set<string>();
  let uid: string = more ? row.uid : "";
  if (from && (await before(f.path, from)) !== st.end) return index(a, f, true);
  /** Counted already: in this file, or in the one that this one is a copy of. */
  const had = (id: string) => {
    const s = db.query("SELECT src FROM seen WHERE mid=?").get(id) as any;
    return fresh.has(id) || (!!s && !(anew && s.src === f.key));
  };
  const add = (r: any, model: string | undefined, [all, cached, written, out]: number[]) => {
    const at = Date.parse(r.timestamp);
    if (!at || all + out <= 0) return;
    const c = Math.min(cached, all), // the input contains what came from the cache and what went into it
      w = Math.min(written, all - c),
      k = `${localDay(at)}\n${model || "unknown"}`,
      d = days.get(k) || [0, 0, 0, 0, 0];
    [all - c - w, out, c, w, 1].forEach((x, i) => (d[i] += x));
    days.set(k, d);
  };
  const end = await records(f.path, from, (r) => {
    const p = r.payload || {};
    if (r.type === "session_meta") {
      if (uid || !p.id) return void (st.copy ||= !!uid); // the head of another conversation, copied with it
      uid = `${a.id}:${root(p)}`;
      st.copy = !!p.forked_from_id || !!db.query("SELECT 1 FROM files WHERE uid=? AND path<>?").get(uid, f.key);
    } else if (r.type === "turn_context") {
      st.m = p.model || st.m;
      st.own = false; // each turn may come from another version of Codex
    } else if (r.type === "token_usage_record") {
      st.own = true;
      const id = `cx:${p.response_id || `${p.thread_id}:${nums(p.thread_token_usage)}`}`;
      if (had(id)) return;
      fresh.add(id);
      add(r, p.model || st.m, nums(p.usage));
    } else if (p.type === "token_count" && p.info) {
      const all = nums(p.info.total_token_usage),
        last = nums(p.info.last_token_usage),
        was = st.t;
      if (was && all.every((x, i) => x === was[i])) return; // the same report again, for example when a session is opened
      st.t = all;
      const id = `cx:${Bun.hash([...all, ...last].join()).toString(36)}`,
        copied = st.copy && had(id); // only then: short automatic runs can have the same numbers by chance
      fresh.add(id);
      // A branch goes on with the total of its origin, so the first report of a file counts with its last answer only.
      if (!st.own && !copied) add(r, st.m, was && all.every((x, i) => x >= was[i]) ? all.map((x, i) => x - was[i]) : last);
    }
  });
  if (!uid) return null; // its first line is still being written
  st.end = await before(f.path, end);
  db.transaction(() => {
    const now = db.query("SELECT offset FROM files WHERE path=?").get(f.key) as any;
    if (now?.offset !== row?.offset) return; // another process of Baton was here first; the next look goes on from there
    if (anew) drop(f.key);
    for (const id of fresh) db.query("INSERT OR IGNORE INTO seen VALUES(?,?)").run(id, f.key);
    for (const [k, d] of days) {
      const [day, model] = k.split("\n");
      // There is no price list for these models on this Mac. A cost that is not known stays empty.
      db.query(
        "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?,NULL,?) ON CONFLICT(src,day,model) DO UPDATE SET tin=tin+excluded.tin,tout=tout+excluded.tout,tcr=tcr+excluded.tcr,tcw=tcw+excluded.tcw,msgs=msgs+excluded.msgs",
      ).run(f.key, uid, day, model, d[0], d[1], d[2], d[3], d[4]);
    }
    db.query(
      "INSERT INTO files VALUES(?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET uid=excluded.uid,size=excluded.size,mtime=excluded.mtime,offset=excluded.offset,state=excluded.state",
    ).run(f.key, uid, 0, f.size, f.mtime, end, JSON.stringify(st));
  }).immediate();
  return uid;
}
const drop = (key: string) => {
  for (const [t, c] of [
    ["files", "path"],
    ["usage", "src"],
    ["seen", "src"],
  ])
    db.query(`DELETE FROM ${t} WHERE ${c}=?`).run(key);
};
/** Tokens of one session: input, output, read from the cache, written to it. */
export function codexTokens(uid: string): number[] {
  const s = db.query("SELECT sum(tin) a,sum(tout) b,sum(tcr) c,sum(tcw) d FROM usage WHERE uid=?").get(uid) as any;
  return [s.a || 0, s.b || 0, s.c || 0, s.d || 0];
}
const known = (a: Account) =>
  new Map((db.query("SELECT * FROM files WHERE path LIKE 'codex:%' AND uid LIKE ?").all(a.id + ":%") as any[]).map((r) => [r.path, r]));
/** Files that could not be read, or do not say which session they belong to, stay unread until they change. */
const bad = new Map<string, string>(),
  stamp = (f: Roll) => `${f.mtime}:${f.size}`;
const once = shared<string[]>();
/** Reads what is new. Returns the sessions whose numbers have changed. */
export const codexUsage = () =>
  once(async () => {
    const changed = new Set<string>();
    for (const a of mine()) {
      const l = rolls(a),
        old = known(a);
      if (!l) continue;
      for (const f of l) {
        const k = old.get(f.key);
        old.delete(f.key);
        if ((k && k.size === f.size && k.mtime === f.mtime) || bad.get(f.key) === stamp(f)) continue;
        try {
          const uid = await index(a, f);
          if (uid) changed.add(uid);
          else bad.set(f.key, stamp(f));
        } catch (e) {
          bad.set(f.key, stamp(f));
          log("codex usage", (e as Error).message);
        }
      }
      // What the owner deletes in Codex goes here too.
      for (const [key, k] of old) {
        db.transaction(() => drop(key))();
        changed.add(k.uid);
      }
    }
    for (const uid of changed)
      db.query("UPDATE sessions SET tokIn=?,tokOut=?,tokCacheR=?,tokCacheW=? WHERE uid=?").run(...codexTokens(uid), uid);
    return [...changed];
  });
/** How much there is to read, roughly in bytes. */
export const codexBehind = () =>
  mine().reduce((n, a) => {
    const old = known(a);
    return (rolls(a) || []).reduce((m, f) => {
      if (bad.get(f.key) === stamp(f)) return m;
      const k = old.get(f.key);
      return m + (f.path.endsWith(".zst") ? (k ? 0 : f.size * 5) : Math.max(0, f.size - (k?.offset || 0)));
    }, n);
  }, 0);
