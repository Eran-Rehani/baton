// Deleting sessions: only what the owner has selected, was shown, and has said yes to. Each agent has its own way, and only those are used.
// Codex, OpenCode and Antigravity delete a conversation themselves, for good. Claude Code has no command for a single one; what goes is what
// Anthropic's own SDK deletes, the transcript and the folder of the same name. That, and what only Baton stores (local models), is not
// destroyed at once: it lies in Baton's folder for a while and can be put back. What the agents have changed in the projects is not touched.
import { cpSync, existsSync, lstatSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { acpClient } from "./acp.ts";
import { forgetUse, listFiles, readOut } from "./claude-index.ts";
import { codexClient } from "./codex.ts";
import { account, accountEnv, profileDir } from "./config.ts";
import { heldBy } from "./copy-notes.ts";
import { folderOf } from "./files.ts";
import * as hub from "./hub.ts";
import { lease } from "./lease.ts";
import { fileOf } from "./local/store.ts";
import { placeOf } from "./machines/index.ts";
import { forget, list as picturesIn, picturesOf } from "./pictures/index.ts";
import { RECORDS, cancelTrigger, saveTrig, triggers } from "./relay.ts";
import type { Account, Session, Trigger } from "./types.ts";
import { DATA, agentEnv, clip, ensureDir, log, now, oneLine, readJson, rid, run, which, within, writeJson } from "./util.ts";

const BIN = join(DATA, "deleted"),
  NOTE = "entry.json",
  DAY = 86400_000,
  /** So long what was deleted can be put back. */ KEEP = Number(process.env.BATON_KEEP_DELETED) || 30 * DAY,
  ID = /^\d{4}-\d{2}-\d{2}-[a-z2-7]{8}$/;
const fault = (why: string) => Object.assign(new Error(why), { expected: true });

/** What was deleted together: a session and the agents that worked for it. Written down before anything moves. */
interface Entry {
  v: 1;
  id: string;
  at: number;
  title: string;
  account: string;
  bytes: number;
  sessions: { uid: string; account: string; files: { name: string; from: string }[]; meta?: hub.Meta }[];
  /** What was planned for them. */ plans: Trigger[];
}

// ---------------------------------------------------------------- what can be deleted, and how
const team = (uid: string, l = hub.all()): Session[] => l.filter((s) => s.lead === uid);
const busy = (s: Session) => ["working", "waiting", "starting"].includes(s.status) || hub.working().some((l) => l.uid === s.uid);
/** Why this session cannot be deleted now, as the end of a sentence that begins with its name. */
function hindrance(s: Session): string | undefined {
  if (s.private) return "is a private session. Use End & wipe instead";
  if (s.place) return `is stored on ${placeOf(s.place).name}, where Baton only reads. Archive it instead`;
  if (s.owner === "external") return "is open in a terminal";
  if (busy(s)) return "is still at work";
  if (s.paints) return "still waits for a picture";
  if (heldBy(s.cwd)) return "works in a separate copy with which something is being done right now";
  const l = lease();
  if (l?.active && l.uid === s.uid) return "leads the research. Pass the lead on first";
}
/** "kept": it can be put back for a while. "final": its own program deletes it, and nobody can bring it back. */
const wayOf = (a: Account): "kept" | "final" => (a.provider === "claude" || a.provider === "local" ? "kept" : "final");
const able = async (a: Account) => wayOf(a) === "kept" || a.provider === "codex" || !!a.clean || (await acpClient(a).deletes());
const about = (t: Trigger, l: string[]) =>
  ["armed", "missed", "paused"].includes(t.state) &&
  ((t.do.type !== "start" && l.includes(t.do.uid)) || (t.when.type === "session" && l.includes(t.when.uid)));

export interface Fate {
  uid: string;
  title: string;
  /** Why it stays. */ no?: string;
  /** It and its agents: how each of them goes. */ parts: { account: string; way: "kept" | "final" }[];
}
/** For the question before it happens: what would become of each of them. Changes nothing. */
export async function look(uids: string[]) {
  const list: Fate[] = [],
    everyone = hub.all();
  for (const uid of uids) {
    const s = hub.view(uid);
    if (!s) continue; // gone meanwhile
    const l = [s, ...team(uid, everyone)];
    let no = hindrance(s);
    for (const k of l.slice(1)) no ??= hindrance(k) && `has an agent that ${hindrance(k)}: “${clip(k.title, 60)}”`;
    for (const x of l) {
      const a = account(x.account)!;
      if (!no && !(await able(a).catch(() => false))) no = `cannot be deleted: ${a.label} offers no way to do that. Archive it instead`;
    }
    list.push({ uid, title: s.title, no, parts: l.map((x) => ({ account: x.account, way: wayOf(account(x.account)!) })) });
  }
  const all = list.filter((f) => !f.no).flatMap((f) => [f.uid, ...team(f.uid, everyone).map((k) => k.uid)]);
  return {
    list,
    days: Math.round(KEEP / DAY),
    plans: triggers().filter((t) => about(t, all)).length,
    /** Pictures that were made there. They go with their session, in the same way. */
    pictures: all.reduce((n, u) => n + picturesIn(u).filter((p) => p.state === "ok").length, 0),
    /** Those that the agents have set themselves. They live in their processes. */ timers: all.reduce(
      (n, u) => n + (hub.view(u)?.timers?.length || 0),
      0,
    ),
    copies: new Set(all.map((u) => hub.view(u)?.copy).flatMap((c) => (c && !c.gone ? [c.name] : []))).size,
  };
}

// ---------------------------------------------------------------- doing it
/** Within one disk this is a renaming: it happens completely or not at all. */
function move(from: string, to: string) {
  ensureDir(dirname(to));
  try {
    renameSync(from, to);
  } catch (e: any) {
    if (e.code !== "EXDEV") throw e;
    cpSync(from, to, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false });
    rmSync(from, { recursive: true });
  }
}
const sizeOf = (p: string): number => {
  const s = lstatSync(p);
  return s.isDirectory() ? readdirSync(p).reduce((n, f) => n + sizeOf(join(p, f)), 0) : s.size;
};
/** The places from which Baton takes something, and to which it puts it back. Nothing else, whatever stands in a file. */
const ours = (a: Account, p: string) =>
  !p.includes("/../") && (a.provider === "claude" ? within(p, join(profileDir(a), "projects")) : within(p, join(DATA, "local")));
/** What Baton itself holds for a session: copies of attached files, and the full records of other conversations that only this one could read
 * (hand-offs, merged sessions). What others got from this session stays with them. */
function held(uid: string): string[] {
  const others = new Set(hub.sessionsIn(() => true).flatMap((s) => (s.uid === uid ? [] : hub.conf(s.uid).addDirs || [])));
  return [folderOf(uid), picturesOf(uid), ...(hub.conf(uid).addDirs || []).filter((d) => dirname(d) === RECORDS && !others.has(d))].filter(
    existsSync,
  );
}
/** Where a conversation is stored: its transcript, and for Claude the folder of the same name with what its helpers said. */
function stored(s: Session, a: Account): string[] {
  if (a.provider === "local") return [fileOf(s.id)].filter(existsSync);
  const l = listFiles(a)
    .filter((f) => f.uid === s.uid && !f.sub)
    .map((f) => f.path);
  return l
    .flatMap((p) => [p, p.slice(0, -".jsonl".length)])
    .filter((p) => {
      if (!existsSync(p)) return false;
      const x = lstatSync(p);
      if (!ours(a, p) || !basename(p).startsWith(s.id) || !(x.isFile() || x.isDirectory()))
        throw fault("it is stored in an unexpected way");
      return true;
    });
}
/** Its own program deletes it. One that this program does not know any more is gone already. */
async function final(s: Session, a: Account) {
  if (!/^\w[\w-]{5,100}$/.test(s.id)) throw fault("its name is not understood");
  if (a.provider === "codex")
    await codexClient(a)
      .remove(s.id)
      .catch((e) => {
        if (!/no rollout found/i.test(e.message)) throw e; // nothing was ever written in it, or somebody was faster
      });
  else if (a.clean) {
    const bin = which(a.bin);
    if (!bin) throw fault(`${a.label} is not installed`);
    const r = await run([bin, ...a.clean, s.id], { env: agentEnv(accountEnv(a)), timeout: 60_000 }),
      said = oneLine(r.err.trim() || r.out.trim() || `exit code ${r.code}`, 200);
    if (r.code && !/conversation \S+ not found/i.test(said)) throw new Error(said);
    const c = acpClient(a);
    if (c.alive && !c.active) await c.close(); // it still has the old list in its memory
  } else await acpClient(a).remove(s.id);
  for (const p of held(s.uid)) rmSync(p, { recursive: true, force: true });
}
/** Does something lie there besides what is written about it? */
const holds = (dir: string) => existsSync(dir) && readdirSync(dir).some((f) => f !== NOTE);
async function one(uid: string): Promise<{ kept?: string; left: { title: string; why: string }[] }> {
  const s = hub.view(uid)!,
    l = [s, ...team(uid)],
    uids = l.map((x) => x.uid),
    plans = triggers().filter((t) => about(t, uids)),
    e: Entry = {
      v: 1,
      id: `${new Date().toISOString().slice(0, 10)}-${rid(8)}`,
      at: now(),
      title: s.title,
      account: s.account,
      bytes: 0,
      sessions: [],
      plans,
    },
    dir = join(BIN, e.id),
    note = () => writeJson(join(dir, NOTE), e),
    left: { title: string; why: string }[] = [];
  for (const x of l) {
    const a = account(x.account)!;
    try {
      await hub.release(x.uid); // its idle process; what that still writes is written after this
      const why = hub.view(x.uid) ? hindrance(hub.view(x.uid)!) : "is not in the list any more"; // it may have got a message meanwhile
      if (why) throw fault(`it ${why}`);
      if (wayOf(a) === "final") await final(x, a);
      else {
        const from = stored(x, a);
        if (from.length) from.push(...held(x.uid));
        const n = e.sessions.length,
          files = from.map((p, i) => ({ name: `${n}-${i}-${basename(p)}`, from: p }));
        if (files.length) {
          const had = e.bytes;
          e.sessions.push({ uid: x.uid, account: a.id, files, meta: hub.metaOf(x.uid) });
          e.bytes += from.reduce((b, p) => b + sizeOf(p), 0);
          note();
          const done: typeof files = [];
          try {
            for (const f of files) {
              move(f.from, join(dir, f.name));
              done.push(f);
            }
          } catch (err) {
            // Should this fail as well, the entry stays as it is written down, and "Put back" can try it again.
            for (const f of done.reverse()) move(join(dir, f.name), f.from);
            e.sessions.pop();
            e.bytes = had;
            note();
            throw err;
          }
          if (a.provider === "claude") await readOut(from);
        } else for (const p of held(x.uid)) rmSync(p, { recursive: true, force: true }); // nothing was ever said in it
      }
      hub.erase(x.uid);
      forget(x.uid);
    } catch (err) {
      // An agent of the session may stay when its program refuses. The session itself is all or nothing.
      if (x === s) {
        if (!holds(dir)) rmSync(dir, { recursive: true, force: true });
        throw err;
      }
      log("delete", x.account, (err as Error).message);
      left.push({ title: x.title, why: oneLine((err as Error).message, 200) });
    }
  }
  for (const t of plans) cancelTrigger(t.id);
  if (!e.sessions.length && !holds(dir)) rmSync(dir, { recursive: true, force: true });
  return { kept: e.sessions.length ? e.id : undefined, left };
}
let line: Promise<unknown> = Promise.resolve();
/** One after the other, also when two windows ask at the same moment. */
const inLine = <T>(f: () => Promise<T>): Promise<T> => {
  const p = line.catch(() => {}).then(f);
  line = p;
  return p;
};
/** Deletes them, each for itself: what is in the way of one does not hold up the others. Everything is looked at again. */
export const remove = (uids: string[]) => inLine(() => removeNow(uids));
async function removeNow(uids: string[]) {
  await hub.readRegistry(); // a terminal may have opened one of them a moment ago
  const out = { gone: 0, kept: [] as string[], left: [] as { title: string; why: string }[] };
  for (const uid of new Set(uids)) {
    const s = hub.view(uid);
    if (!s) continue;
    const no = (await look([uid])).list[0]?.no;
    if (no) {
      out.left.push({ title: s.title, why: no });
      continue;
    }
    try {
      const r = await one(uid);
      out.gone++;
      if (r.kept) out.kept.push(r.kept);
      out.left.push(...r.left);
    } catch (e) {
      log("delete", s.account, (e as Error).message);
      out.left.push({ title: s.title, why: `could not be deleted: ${oneLine((e as Error).message, 200)}` });
    }
  }
  return out;
}

// ---------------------------------------------------------------- what lies there
const entries = (): Entry[] =>
  (existsSync(BIN) ? readdirSync(BIN) : [])
    .filter((d) => ID.test(d))
    .flatMap((d) => {
      const e = readJson<Entry>(join(BIN, d, NOTE));
      return e?.v === 1 && e.id === d ? [e] : [];
    })
    .sort((a, b) => b.at - a.at);
export const list = () =>
  entries().map((e) => ({
    id: e.id,
    at: e.at,
    until: e.at + KEEP,
    title: e.title,
    account: e.account,
    n: e.sessions.length,
    bytes: e.bytes,
    /** It comes back into the archive, where it was. */ archived: !!e.sessions[0]?.meta?.archived,
  }));
const need = (id: unknown): Entry => entries().find((e) => e.id === id) ?? bad("This is not there any more");
const bad = (why: string): never => {
  throw fault(why);
};
/** Everything goes back to where it was, with its name, its folder and what was planned. */
export const back = (ids: unknown) => inLine(() => backNow(ids));
async function backNow(ids: unknown): Promise<string[]> {
  const out: string[] = [];
  for (const id of Array.isArray(ids) ? ids : [ids]) {
    const e = need(id),
      dir = join(BIN, e.id),
      there = e.sessions.flatMap((s) => s.files.filter((f) => existsSync(join(dir, f.name))).map((f) => ({ ...f, s })));
    for (const { s, from } of there) {
      const a = account(s.account);
      if (!a || !(ours(a, from) || from === folderOf(s.uid) || from === picturesOf(s.uid) || dirname(from) === RECORDS))
        return bad("Its old place is not known any more");
      if (existsSync(from)) return bad(`“${clip(e.title, 60)}” is there again already, so nothing was put back`);
    }
    for (const f of there) move(join(dir, f.name), f.from);
    for (const s of e.sessions) {
      forgetUse(s.uid);
      forget(s.uid);
      hub.revive(s.uid, s.meta);
    }
    rmSync(dir, { recursive: true, force: true });
    if (e.sessions.some((s) => account(s.account)?.provider === "claude")) await hub.scanClaude();
    if (e.sessions.some((s) => account(s.account)?.provider === "local")) await hub.scanLocal();
    // What repeats skips the times that have passed; the rest would come too late.
    for (const t of e.plans) if (t.repeat || t.when.type === "session" || (t.dueAt || 0) > now()) saveTrig(t);
    out.push(...e.sessions.map((s) => s.uid));
  }
  return out;
}
/** For good, and exactly those that are named: nothing goes that was not on the screen. */
export const empty = (ids: unknown) =>
  inLine(async () => {
    const named = Array.isArray(ids) ? ids : [ids];
    for (const e of entries()) if (named.includes(e.id)) rmSync(join(BIN, e.id), { recursive: true, force: true });
  });
/** What has lain there long enough goes. Only folders that this file has made. */
export const tidy = () =>
  inLine(async () => {
    for (const d of existsSync(BIN) ? readdirSync(BIN) : []) {
      const p = join(BIN, d),
        at = ID.test(d) ? (readJson<Entry>(join(p, NOTE))?.at ?? statSync(p).mtimeMs) : now();
      if (at + KEEP < now()) rmSync(p, { recursive: true, force: true });
    }
  });
export function beginBin() {
  hub.setTrash({ look, remove });
  const go = () => tidy().catch((e) => log("deleted", e as Error));
  setTimeout(go, 30_000);
  setInterval(go, 6 * 3600_000);
}
