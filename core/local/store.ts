// Conversations with local models. No other program keeps them, so Baton does: one file per session, one line per thing that happened, only
// ever added to. The database is an index of these files and can be made again from them.
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { localDay } from "../claude-index.ts";
import { db, fts } from "../db.ts";
import { cutOut, type ToolView } from "../tools.ts";
import { Transcript } from "../transcript.ts";
import type { DiffFile, Img, Item } from "../types.ts";
import { DATA, clip, ensureDir, oneLine } from "../util.ts";
import type { Call, Msg } from "./wire.ts";

export type Rec =
  | {
      t: "session";
      v: 1;
      id: string;
      at: number;
      cwd: string;
      model: string;
      effort?: string;
      access?: string;
      title?: string;
      from?: string;
    }
  | { t: "user"; id: string; at: number; text: string; images?: Img[] }
  | {
      t: "say";
      id: string;
      at: number;
      model: string;
      text?: string;
      think?: string;
      /** When it began to think and to write, so that the times are the same live and reopened. */ begun?: number;
      wrote?: number;
      /** How long it thought. */ ms?: number;
      calls?: (Call & { view: ToolView })[];
      /** Tokens. */ in?: number;
      out?: number;
      cached?: number;
      ctx?: number;
    }
  | { t: "result"; id: string; name: string; at: number; ms: number; text: string; status: "ok" | "err" | "denied"; files?: DiffFile[] }
  | { t: "note"; id: string; at: number; level: "info" | "warn" | "error"; text: string; body?: string }
  | { t: "set"; at: number; model?: string; effort?: string; access?: string };

const DIR = join(DATA, "local");
const ID = /^[0-9a-f-]{36}$/;
export const fileOf = (id: string) => {
  if (!ID.test(id)) throw new Error("This is not a session of a local model");
  return join(DIR, id + ".jsonl");
};
export function put(id: string, ...l: Rec[]) {
  ensureDir(DIR);
  appendFileSync(fileOf(id), l.map((r) => JSON.stringify(r) + "\n").join(""), { mode: 0o600 });
}
/** The whole lines after `from`. A last line that was cut off by a crash is not there. */
function read(path: string, from = 0): { recs: Rec[]; end: number; whole: boolean } {
  let b: Buffer;
  try {
    const size = statSync(path).size;
    if (size <= from) return { recs: [], end: from, whole: true };
    if (!from) b = readFileSync(path);
    else {
      b = Buffer.alloc(size - from);
      const fd = openSync(path, "r");
      try {
        b = b.subarray(0, readSync(fd, b, 0, b.length, from));
      } finally {
        closeSync(fd);
      }
    }
  } catch {
    return { recs: [], end: from, whole: true };
  }
  const stop = b.lastIndexOf(10) + 1,
    recs: Rec[] = [];
  for (const l of b.toString("utf8", 0, stop).split("\n"))
    try {
      if (l) recs.push(JSON.parse(l));
    } catch {} // a line that was cut off, with a later one behind it
  return { recs, end: from + stop, whole: stop === b.length };
}
/** Everything of a session, ready to go on: a line that was cut off gets an end, so that the next one starts anew. */
export function load(id: string): Rec[] {
  const r = read(fileOf(id));
  if (!r.whole) appendFileSync(fileOf(id), "\n");
  return r.recs;
}
/** A copy that goes its own way. Its answers were counted where they were given. */
export function fork(from: string, to: string, head: Rec) {
  const l = load(from).filter((r) => r.t !== "session");
  put(to, head, ...l.map((r) => (r.t === "say" ? { ...r, in: undefined, out: undefined, cached: undefined } : r)));
}

// ---------------------------------------------------------------- what the owner sees
const src = (i: Img): Img => ({
  ...i,
  data: undefined,
  path: i.path?.startsWith("/file?") ? i.path : `/file?path=${encodeURIComponent(i.path || "")}`,
});
/** Live and stored sessions go through here alike. Gives back what has changed. */
export function show(t: Transcript, r: Rec): Item[] {
  switch (r.t) {
    case "user":
      if (t.get(r.id)) return []; // shown already when it was sent
      return t.upsert([{ k: "user", id: r.id, ts: r.at, text: r.text, images: r.images?.length ? r.images.map(src) : undefined }]);
    case "say": {
      const out: Item[] = [];
      if (r.think?.trim()) out.push({ k: "think", id: `${r.id}:think`, ts: r.begun ?? r.at, text: r.think, ms: r.ms });
      if (r.text?.trim()) out.push({ k: "text", id: `${r.id}:text`, ts: r.wrote ?? r.at, text: r.text, model: r.model });
      for (const c of r.calls || []) if (!t.get(c.id)) out.push({ k: "tool", id: c.id, ts: r.at, name: c.name, status: "run", ...c.view });
      return t.upsert(out);
    }
    case "result": {
      const old = t.get(r.id);
      if (old?.k !== "tool" || (old.status !== "run" && old.end === r.at)) return [];
      return t.upsert([
        {
          ...old,
          status: r.status,
          end: r.at,
          ms: r.ms || undefined,
          files: r.files ?? old.files,
          ...(r.files && r.status === "ok" ? {} : cutOut(r.text)),
        },
      ]);
    }
    case "note":
      return t.upsert([{ k: "note", id: r.id, ts: r.at, level: r.level, text: r.text, body: r.body }]);
  }
  return [];
}
export class LocalTranscript extends Transcript {
  private at = 0;
  constructor(private id: string) {
    super();
    this.more();
    // Nobody works in a session that is only now read. What was open when Baton ended has no result any more.
    this.upsert(
      this.items.filter((i) => i.k === "tool" && i.status === "run").map((i) => ({ ...i, status: "err", out: "Interrupted" }) as Item),
    );
  }
  private more(): Item[] {
    if (!this.id) return [];
    const { recs, end } = read(fileOf(this.id), this.at);
    this.at = end;
    return recs.flatMap((r) => show(this, r));
  }
  override async sync() {
    return this.more();
  }
}

// ---------------------------------------------------------------- what the model sees
/** The conversation in the words of the model. Thoughts stay out once a turn is over: they are long, and the answer holds what counts. */
export function messages(l: Rec[], pictures: (i: Img[]) => string[]): Msg[] {
  const out: Msg[] = [],
    open = new Map<string, string>(),
    settle = () => {
      for (const [id, name] of open) out.push({ role: "tool", id, name, text: "Interrupted." });
      open.clear();
    };
  for (const r of l)
    if (r.t === "user") {
      settle();
      out.push({ role: "user", text: r.text, images: r.images?.length ? pictures(r.images) : undefined });
    } else if (r.t === "say") {
      settle();
      const calls = r.calls?.map(({ id, name, args }) => ({ id, name, args }));
      if (r.text || calls?.length) out.push({ role: "assistant", text: r.text || "", calls: calls?.length ? calls : undefined });
      for (const c of calls || []) open.set(c.id, c.name);
    } else if (r.t === "result" && open.delete(r.id)) out.push({ role: "tool", id: r.id, name: r.name, text: r.text });
  settle();
  return out;
}

// ---------------------------------------------------------------- the index
interface St {
  cwd: string;
  title: string;
  first: string;
  preview: string;
  model: string;
  effort: string;
  access: string;
  created: number;
  updated: number;
  turns: number;
  tools: number;
  used: number;
  ctx: number;
}
/** Brings the index up to date with one file. True when there was something new. */
export function index(account: string, id: string): boolean {
  const path = fileOf(id),
    uid = `${account}:${id}`,
    row = db.query("SELECT offset,state FROM files WHERE path=?").get(path) as { offset: number; state: string } | null,
    { recs, end } = read(path, row?.offset || 0);
  if (!recs.length) return false;
  const st: St = row
      ? JSON.parse(row.state)
      : {
          cwd: "",
          title: "",
          first: "",
          preview: "",
          model: "",
          effort: "",
          access: "",
          created: 0,
          updated: 0,
          turns: 0,
          tools: 0,
          used: 0,
          ctx: 0,
        },
    use = new Map<string, [number, number, number, number]>();
  db.transaction(() => {
    if (!row) {
      fts.clear(uid);
      db.query("DELETE FROM usage WHERE src=?").run(path);
    }
    for (const r of recs) {
      st.updated = Math.max(st.updated, r.at);
      st.created ||= r.at;
      if (r.t === "session")
        Object.assign(st, {
          cwd: r.cwd,
          title: r.title || "",
          model: r.model,
          effort: r.effort || "",
          access: r.access || "",
          created: r.at,
        });
      else if (r.t === "set") Object.assign(st, JSON.parse(JSON.stringify({ model: r.model, effort: r.effort, access: r.access })));
      else if (r.t === "user") {
        st.turns++;
        st.first ||= clip(r.text, 1200);
        fts.add(uid, r.id, "user", r.at, r.text);
      } else if (r.t === "say") {
        st.model = r.model;
        st.tools += r.calls?.length || 0;
        if (r.text?.trim()) {
          st.preview = clip(r.text.trim(), 400);
          fts.add(uid, `${r.id}:text`, "assistant", r.at, r.text);
        }
        if (r.in || r.out) {
          st.used = (r.in || 0) + (r.out || 0);
          st.ctx = r.ctx || st.ctx;
          const k = `${localDay(r.at)}\n${r.model}`,
            u = use.get(k) || use.set(k, [0, 0, 0, 0]).get(k)!,
            cached = Math.min(r.cached || 0, r.in || 0);
          u[0] += (r.in || 0) - cached;
          u[1] += r.out || 0;
          u[2] += cached;
          u[3]++;
        }
      }
    }
    // They run on the owner's machines, so they cost nothing.
    for (const [k, u] of use) {
      const [day, model] = k.split("\n");
      db.query(
        "INSERT INTO usage VALUES(?,?,?,?,?,?,?,0,0,?) ON CONFLICT(src,day,model) DO UPDATE SET tin=tin+excluded.tin,tout=tout+excluded.tout,tcr=tcr+excluded.tcr,msgs=msgs+excluded.msgs",
      ).run(path, uid, day, model, u[0], u[1], u[2], u[3]);
    }
    db.query(
      "INSERT INTO files VALUES(?,?,0,?,0,?,?) ON CONFLICT(path) DO UPDATE SET size=excluded.size,offset=excluded.offset,state=excluded.state",
    ).run(path, uid, end, end, JSON.stringify(st));
    db.query(
      `INSERT INTO sessions(uid,account,id,cwd,title,titleRank,preview,firstPrompt,model,effort,access,created,updated,turns,tools,ctxUsed,ctxMax,origin,path) VALUES(?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,'baton',?)
      ON CONFLICT(uid) DO UPDATE SET preview=excluded.preview,firstPrompt=excluded.firstPrompt,model=excluded.model,effort=excluded.effort,access=excluded.access,updated=excluded.updated,turns=excluded.turns,tools=excluded.tools,ctxUsed=excluded.ctxUsed,ctxMax=excluded.ctxMax,path=excluded.path`,
    ).run(
      ...[uid, account, id, st.cwd, st.title || oneLine(st.first, 90) || "Untitled", st.preview, st.first, st.model, st.effort, st.access],
      ...[st.created, st.updated, st.turns, st.tools, st.used, st.ctx, path],
    );
    const s = db.query("SELECT sum(tin) a,sum(tout) b,sum(tcr) c FROM usage WHERE uid=?").get(uid) as any;
    db.query("UPDATE sessions SET tokIn=?,tokOut=?,tokCacheR=?,cost=0 WHERE uid=?").run(s.a || 0, s.b || 0, s.c || 0, uid);
  })();
  return true;
}
/** Once at the start: files the index does not know yet, and sessions whose file somebody has deleted. */
export function indexAll(account: string): { changed: string[]; gone: string[] } {
  const ids = (existsSync(DIR) ? readdirSync(DIR) : [])
      .filter((f) => ID.test(f.slice(0, -6)) && f.endsWith(".jsonl"))
      .map((f) => f.slice(0, -6)),
    have = new Set(ids),
    changed = ids.filter((id) => index(account, id)).map((id) => `${account}:${id}`),
    gone = (db.query("SELECT uid,id FROM sessions WHERE account=?").all(account) as { uid: string; id: string }[])
      .filter((s) => ID.test(s.id) && !have.has(s.id))
      .map((s) => s.uid);
  for (const uid of gone) {
    fts.clear(uid);
    for (const t of ["usage", "files", "sessions"]) db.query(`DELETE FROM ${t} WHERE uid=?`).run(uid);
  }
  return { changed, gone };
}
