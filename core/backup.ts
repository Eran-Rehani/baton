// A daily copy of what exists only in Baton: pins, names, notes, links, schedules, saved prompts, ideas, connections (without their logins) and
// settings. Conversations are not in it; they belong to the agents. The copy lies next to the database, and in a second folder if the owner
// has chosen one, for example in Google Drive. A new database takes up the latest copy by itself.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { prefs, setPrefs } from "./config.ts";
import { db, kv } from "./db.ts";
import { standby } from "./standby.ts";
import { DATA, ensureDir, expand, log, now, readJson, tilde, writeJson } from "./util.ts";
import { VERSION } from "./version.ts";

const DIR = join(DATA, "backups"),
  /** Made anew from the agents' files, or a record of what happened. */
  DERIVED = /^(sessions|files|usage|seen|spend|ftsmap|quota_samples|stretches|audit|connlog|sqlite_.*|fts.*)$/,
  /** What lets a phone in and rings it stays on this Mac. */
  HERE = /^(devices)$/,
  /** The same in the table of single values: the owner's wish that phones reach this Mac, and where they do. */
  HERE_KV = /^(phones|sleep.*)$/,
  FILES = ["prefs.json", "accounts.json", "machines.json", "models.json", "copies.json"],
  NAME = /^baton-(\d{4}-\d{2}-\d{2})\.json\.gz$/;
interface Copy {
  version: string;
  at: number;
  tables: Record<string, Record<string, unknown>[]>;
  files: Record<string, unknown>;
}
const day = (t = now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const tables = (): string[] =>
  (db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
    .map((t) => t.name)
    .filter((n) => !DERIVED.test(n));
function collect(everything: boolean): Copy {
  const out: Copy = { version: VERSION, at: now(), tables: {}, files: {} };
  for (const t of tables()) {
    if (!everything && HERE.test(t)) continue;
    const l = db.query(`SELECT * FROM "${t}"`).all() as Record<string, unknown>[];
    out.tables[t] = t === "kv" ? l.filter((r) => !/^caps:/.test(String(r.k)) && (everything || !HERE_KV.test(String(r.k)))) : l;
  }
  for (const f of FILES) {
    const v = readJson(join(DATA, f));
    if (v) out.files[f] = v;
  }
  return out;
}
const list = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => NAME.test(f))
        .sort()
        .reverse()
    : [];
const pack = (c: Copy) => Bun.gzipSync(new Uint8Array(Buffer.from(JSON.stringify(c))));
/** Two weeks day by day, and before that the first copy of each month. */
function thin(dir: string) {
  const months = new Set<string>();
  const l = list(dir);
  for (const f of l.slice(14).reverse()) {
    const m = NAME.exec(f)![1].slice(0, 7);
    if (months.has(m)) unlinkSync(join(dir, f));
    months.add(m);
  }
}
let trouble = "";
export function backup() {
  const f = `baton-${day()}.json.gz`;
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  writeFileSync(join(DIR, f), pack(collect(true)), { mode: 0o600 });
  thin(DIR);
  trouble = "";
  if (prefs.backupTo && standby() == null)
    try {
      const to = expand(prefs.backupTo);
      if (!existsSync(to)) throw new Error("the folder is not there");
      const sub = ensureDir(join(to, "Baton backup"));
      writeFileSync(join(sub, f), pack(collect(false)), { mode: 0o600 });
      thin(sub);
    } catch (e) {
      trouble = `The second copy failed: ${(e as Error).message}`;
      log("backup", trouble);
    }
  return state();
}
export const state = () => {
  const l = list(DIR);
  return {
    copies: l.map((f) => ({ name: f, day: NAME.exec(f)![1], size: statSync(join(DIR, f)).size })),
    last: l[0] ? statSync(join(DIR, l[0])).mtimeMs : null,
    to: prefs.backupTo ? tilde(expand(prefs.backupTo)) : null,
    trouble,
  };
};
/** For another Mac that takes over: everything but what belongs to this one. Lies in a file until it is fetched. */
export function moveCopy(): { path: string; name: string } {
  const name = `baton-${day()}.json.gz`,
    path = join(ensureDir(join(DATA, "run")), `move-${name}`);
  writeFileSync(path, pack(collect(false)), { mode: 0o600 });
  return { path, name };
}
/** A second folder for the copies, or none. */
export function backupTo(path: string | null) {
  const p = path ? expand(path) : "";
  if (p && !(existsSync(p) && statSync(p).isDirectory())) throw new Error("This folder does not exist");
  setPrefs({ backupTo: p });
  return backup();
}
/** Puts back what a copy holds. Entries that exist are replaced, others stay. */
export function restore(name: string) {
  const f = join(DIR, basename(name));
  if (!NAME.test(basename(name)) || !existsSync(f)) throw new Error("This copy is not there any more");
  const c = JSON.parse(Buffer.from(Bun.gunzipSync(new Uint8Array(readFileSync(f)))).toString()) as Copy,
    known = new Set(tables());
  let n = 0;
  db.transaction(() => {
    for (const [t, rows] of Object.entries(c.tables)) {
      if (!known.has(t) || !rows.length) continue;
      // A table may have gained or lost columns since.
      const cols = (db.query(`PRAGMA table_info("${t}")`).all() as { name: string }[]).map((x) => x.name).filter((x) => x in rows[0]);
      const q = db.query(`INSERT OR REPLACE INTO "${t}"(${cols.map((x) => `"${x}"`).join(",")}) VALUES(${cols.map(() => "?").join(",")})`);
      for (const r of rows) {
        q.run(...(cols.map((x) => r[x]) as any[]));
        n++;
      }
    }
  })();
  for (const [file, v] of Object.entries(c.files))
    if (FILES.includes(file) && !existsSync(join(DATA, file))) writeJson(join(DATA, file), v);
  return { entries: n, at: c.at };
}
/** Before anything is read from the database: a new one takes up the latest copy. True if settings and accounts have to be read again. */
export function takeUp(): boolean {
  const fresh = !kv.get("since") && !(db.query("SELECT count(*) n FROM meta").get() as { n: number }).n,
    f = list(DIR)[0];
  if (!fresh || !f) return false;
  try {
    const r = restore(f);
    log("backup", `new database: ${r.entries} entries taken from ${f}`);
    return true;
  } catch (e) {
    log("backup", e as Error);
    return false;
  }
}
/** The copy of today, soon after the start and then as soon as a new day has begun. Whoever starts over keeps the last ones. */
export function beginBackup() {
  const look = () => {
    try {
      if (list(DIR)[0] !== `baton-${day()}.json.gz`) backup();
    } catch (e) {
      log("backup", e as Error);
    }
  };
  setTimeout(look, 60_000);
  setInterval(look, 3 * 3600_000);
}
