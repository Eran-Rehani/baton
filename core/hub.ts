// Live state of every session, whoever runs it. The only place that starts, feeds and stops agents.
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, unlinkSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { countShells, due } from "./activity.ts";
import { AcpDriver, AcpTranscript, acpClient, acpClients, probeAcp } from "./acp.ts";
import { ClaudeDriver, probeClaude } from "./claude-driver.ts";
import { stripAnsi } from "./claude-parse.ts";
import {
  beforeStop,
  ClaudeTranscript,
  SubagentTranscript,
  indexFile,
  keepUse,
  listFiles,
  pruneMissing,
  setCutoff,
  stale,
  subagentPath,
} from "./claude-index.ts";
import { CodexDriver, CodexTranscript, codexClient, codexClients } from "./codex.ts";
import { codexBehind, codexTokens, codexUsage } from "./codex-usage.ts";
import { account, accounts, prefs, profileDir, setPrefs } from "./config.ts";
import { free, gone, heldBy, holding, homeOf, keep, mark, unmake } from "./copy-notes.ts";
import { db, fts, kv } from "./db.ts";
import { mayStayAwake, stayAwake } from "./desktop.ts";
import type { Answer, Driver, Pass, Sink } from "./driver.ts";
import { isFolder } from "./folders.ts";
import { LocalDriver } from "./local/driver.ts";
import { LOCAL, caps as localCaps } from "./local/servers.ts";
import { LocalTranscript, index as indexOneLocal, indexAll as indexLocal, put as putLocal } from "./local/store.ts";
import { TMP } from "./os.ts";
import { OpenCodeTranscript, ocFirst, ocIds, ocSessions, ocStamp, ocTexts, ocUsage } from "./opencode-db.ts";
import { check, missing, setListed } from "./policy.ts";
import { Transcript } from "./transcript.ts";
import type { Access, Account, AccountCaps, Img, Item, Pending, Queued, Session, StartSpec, Status, Verdict, Words } from "./types.ts";
import {
  DATA,
  HOME,
  FILMS,
  IDEAS,
  PRIVATE,
  QUIET,
  WARY,
  alive,
  clip,
  clock,
  ensureDir,
  expand,
  log,
  now,
  oneLine,
  readJson,
  rid,
  run,
  shared,
  sleep,
  tilde,
  within,
} from "./util.ts";
import { folderOf, give, isPicture, safeName, tidyFiles } from "./files.ts";
import { card, without, type Stop } from "./flagged.ts";
import * as priv from "./private.ts";
import { blobs, unshow } from "./tools.ts";
import * as away from "./machines/agents.ts";
import { placeOf } from "./machines/index.ts";
import { LARGE, life, share } from "./cache.ts";
import { heard } from "./signin.ts";
import * as stretches from "./stretches.ts";
import { ATTACHED, KEEP, bare, finished, plain, wants } from "./wording.ts";

export class Refused extends Error {
  constructor(public verdict: Verdict) {
    super(verdict.refuse || "Needs confirmation");
  }
}
interface Conf {
  baton?: boolean;
  model?: string;
  effort?: string;
  access?: Access;
  addDirs?: string[];
  doneAt?: number;
  cwd?: string;
  accountSwitch?: boolean;
  title?: string;
  /** Who has given its name: the owner, then no model changes it, or a model (names.ts). */ named?: "owner" | "model";
  /** When a sweep last looked whether the name fits. */ nameAt?: number;
  /** When the owner last wrote here by hand (todo.ts). */ wroteAt?: number;
  readOnly?: boolean;
  /** What the owner has allowed for the whole session in connected accounts. */ grants?: string[];
  /** The machine on which it works; see machines/agents.ts. */ place?: string;
  /** The session it works for, and its short name there; see team.ts. */ lead?: string;
  nick?: string;
  /** The lead has its answer. */ told?: boolean;
  /** The idea it talks about, and the one it began with; see ideas.ts. */ idea?: string;
  from?: string;
  /** All that it began with, in the order of its brief, when they were several. */ ideas?: string[];
  /** Its folder in the list; see folders.ts. */ folder?: string;
  /** Kept in view above other apps; see glance.ts. */ inView?: boolean;
  /** Its work went on in this session; see anew.ts. */ next?: string;
  /** Private session has started its ephemeral driver at least once. */ liveOnce?: boolean;
  /** Pending Claude in-place rewind cutoff uuid, passed as --resume-session-at until the rewritten turn writes to disk. */
  rewindAt?: string;
  /** Pending Claude --fork-session parameters until the first message creates the forked transcript on disk. */
  pendingFork?: { resume: string; at?: string };
}
interface Live {
  uid: string;
  driver?: Driver;
  starting?: Promise<void>;
  tr?: Transcript;
  status: Status;
  text?: string;
  pending: Pending[];
  /** Questions of Baton itself, about connected accounts. */ own: { p: Pending; done: (a: Answer) => void }[];
  queue: Queued[];
  since: number;
  used: number;
  bg: number;
  info: Partial<Session> & { cachedAt?: number; ttl?: number };
  turnAt: number;
  watchers: number;
  external?: Ext;
  limit?: { resetsAt?: number | null };
  /** Stopped before paid usage, and when the plan's own usage starts again. */ over?: { until?: number | null };
  /** Which process may report. */ gen: number;
  /** Counts presses of Stop. */ stops: number;
  /** Being stopped at the owner's reserve. */ held?: boolean;
  /** The owner pressed Stop in this turn: nothing goes on by itself after it. */ stopped?: boolean;
  /** Paused cleanly by sleep-prep: keeps queued messages and auto-continue intact. */ sleepPaused?: boolean;
  /** Baton itself has it summarized: not an answer, so nobody is told. */ quiet?: boolean;
  /** How often in a row a safety check has stopped it; see flagged.ts. */ flags?: number;
  /** What it was sent since the last turn that ended well, as it was given: words and files, should they have to be written anew. */ sent?: Queued[];
  delivering: number;
  ensuring?: Promise<Driver>;
  closing?: Promise<void>;
  /** A client has viewed this private session; dropping to 0 watchers wipes it after a brief reconnect grace. */ watchedPriv?: boolean;
  privGrace?: Timer;
}
interface Ext {
  pid: number;
  status: Status;
  text?: string;
  name?: string;
  since: number;
  prompted: number;
  kind: string;
  tty?: string;
}
type Listener = (e: any) => void;

const listeners = new Set<Listener>();
export const onEvent = (f: Listener) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
export const emit = (e: any) => {
  for (const f of listeners)
    try {
      f(e);
    } catch (x) {
      log("listener", x as Error);
    }
};
/** What Baton itself knows about a session, besides what its agent has stored. */
export interface Meta {
  pinned: number;
  archived: number;
  readAt: number;
  title: string | null;
  note: string | null;
  conf: Conf;
}
const live = new Map<string, Live>(),
  rows = new Map<string, any>(),
  meta = new Map<string, Meta>(),
  ext = new Map<string, Ext>(),
  /** PIDs of Baton's own drivers currently shutting down, so readRegistry() never mistakes them for Terminal sessions. */
  closingPids = new Set<number>(),
  /** Sessions kept strictly in memory and wiped on close or restart. */
  privSet = new Set<string>();
export const isPrivate = (uid: string) => privSet.has(uid);
const noPriv = (uid: string, why = "Not available in a private session") => {
  if (isPrivate(uid)) throw Object.assign(new Error(why), { expected: true });
};
export const turnEnded = new Set<(uid: string, r: { error?: string; limit?: boolean; cancelled?: boolean }) => void>();
/** Pictures that are being made for a session, or for all of them. Set by pictures/. */
let paints: (uid?: string) => number = () => 0;
export const setPaints = (f: typeof paints) => {
  paints = f;
};
let haltPictures: (uid: string) => Promise<void> = async () => {};
export const setHaltPictures = (f: typeof haltPictures) => {
  haltPictures = f;
};
let trash: {
  look(uids: string[]): Promise<{ list: { uid: string; no?: string }[] }>;
  remove(uids: string[]): Promise<{ gone: number; kept: string[]; left: { title: string; why: string }[] }>;
} = {
  look: async () => ({ list: [] }),
  remove: async () => ({ gone: 0, kept: [], left: [{ title: "", why: "Trash is not ready" }] }),
};
export const setTrash = (t: typeof trash) => {
  trash = t;
};
setCutoff((uid) => conf(uid).rewindAt);
/** A session has gone on in a new one. */ export const succeeded = new Set<(old: string, nu: string) => void>();
/** The owner has pressed Stop. */ export const interrupted = new Set<(uid: string) => void>();
/** A session has got its first message, and nobody has given it a name. */ export const began = new Set<
  (uid: string, prompt: string) => void
>();
/** The owner has written to a session. byHand: now, and not some time ago for a time that has come. */ export const written = new Set<
  (uid: string, byHand: boolean) => void
>();
export let limitSink: (acc: string, l: Parameters<Sink["limits"]>[0]) => void = () => {};
export const setLimitSink = (f: typeof limitSink) => {
  limitSink = f;
};
/** Asked before a command of an agent runs: why it may not, or nothing. lease.ts and spare.ts know. */
type Guard = (uid: string, cwd: string, tool: string, input: any) => string | undefined;
const guards: Guard[] = [],
  guard: Guard = (...a) => {
    for (const f of guards) {
      const why = f(...a);
      if (why) return why;
    }
  };
export const setGuard = (f: Guard) => void guards.push(f);
/** What spare.ts tells an agent or one of its helpers, and which idle agents it still needs. */
let spare: { hint(uid: string, helper?: string): string | undefined; keep(uid: string): boolean } = {
  hint: () => undefined,
  keep: () => false,
};
export const setSpare = (s: typeof spare) => {
  spare = s;
};
/** Sleep/wake hooks set by sleep.ts. */
let sleepHooks: {
  holding(): boolean;
  ready(): boolean;
  onTurnEnd(
    uid: string,
    r: { error?: string; limit?: boolean; cancelled?: boolean; stopped?: boolean; sleepPaused?: boolean; held?: boolean; paid?: boolean },
  ): void;
  onCompacted(uid: string, error?: string): void;
  onExit(uid: string, info: { reason: string | null; wasWorking: boolean; wasStopped: boolean }): void;
  /** Nobody has written to it: a command that it had left running has ended, or its own timer is due. */ onStirred(uid: string): void;
  /** The agent itself has said or done something. */ onSign(uid: string): void;
} = {
  holding: () => false,
  ready: () => false,
  onTurnEnd: () => {},
  onCompacted: () => {},
  onExit: () => {},
  onStirred: () => {},
  onSign: () => {},
};
export const setSleep = (s: typeof sleepHooks) => {
  sleepHooks = s;
};
/** The way of one agent to the owner's connected accounts. Set by connections/door.ts. */
let passes: { issue(account: string, uid: string): Pass | undefined; end(uid: string): void } = { issue: () => undefined, end: () => {} };
export const setPasses = (p: typeof passes) => {
  passes = p;
};
/** Asked before an agent uses what the owner keeps for themselves; quota.ts knows the numbers. */
let reserveOf: (acc: string, model?: string) => (NonNullable<Verdict["confirm"]>[number] & { until?: number | null })[] = () => [],
  release_: (keys?: string[]) => void = () => {};
/** Messages that cannot go out before the reserve resets. relay.ts turns them into scheduled ones. */
let park: (uid: string, text: string, until: number | null | undefined) => void = () => {};
export const setParking = (f: typeof park) => {
  park = f;
};
/** An agent whose work goes on elsewhere has woken up by itself; anew.ts passes the news on. */
let stirred: (uid: string) => void = () => {};
export const setStirred = (f: typeof stirred) => {
  stirred = f;
};
/** What goes on by itself after a reset. relay.ts plans it. `goOn` gives back when, or null; `drop`: the owner has gone on already. */
let plan: { goOn(uid: string, until?: number | null): { at: number; how: string } | null; drop(uid: string): void } = {
  goOn: () => null,
  drop: () => {},
};
export const setPlan = (p: typeof plan) => {
  plan = p;
};
export const setReserve = (f: typeof reserveOf, g: typeof release_) => {
  reserveOf = f;
  release_ = g;
};
const askReserve = (acc: string, model?: string, confirm?: string[]) => {
  release_(confirm);
  return reserveOf(acc, model).map(({ key, title, text }) => ({ key, title, text }));
};
/** Agents stop where the reserve begins. The conversation stays, and continues after the reset or as soon as the owner says so. */
export function guardReserve(acc: string) {
  for (const l of live.values()) {
    if (privSet.has(l.uid)) continue; // private sessions stay in memory until explicitly ended or Baton quits
    if (!l.driver || l.status !== "working" || rows.get(l.uid)?.account !== acc) continue;
    const r = reserveOf(acc, l.info.model);
    if (!r.length) continue;
    l.driver.interrupt(); // again if it still runs at the next reading
    if (l.held) continue;
    l.held = true;
    note(l.uid, "warn", "Stopped at your reserve", r.map((x) => x.text).join("\n"));
    notify("needs", l.uid, "Stopped at your reserve");
  }
}
/** What each connected client has in front of it right now. */
const viewers = new Map<string, { uids: string[]; focused: boolean; until: number }>();
/** ttl: for phones, which can fall asleep without a word; they repeat their presence. */
export const setPresence = (client: string, p: { uid: string | null; also?: string; focused: boolean } | null, ttl = Infinity) => {
  if (!p) return void viewers.delete(client);
  const uids = [p.uid, p.also].filter(Boolean).map(String);
  viewers.set(client, { uids, focused: !!p.focused, until: now() + ttl });
  if (p.focused) uids.forEach(markRead);
};
export const viewing = (uid: string) => [...viewers.values()].some((v) => v.focused && v.uids.includes(uid) && v.until > now());
/** Is the owner really in front of a screen that shows Baton? A window can be in front of an empty chair. Set by away.ts. */
let someoneThere = async () => true;
export const setSomeoneThere = (f: typeof someoneThere) => {
  someoneThere = f;
};
export const ownerThere = () => someoneThere();

// ---------------------------------------------------------------- views
const roots = new Map<string, string>();
export function projectOf(cwd: string): string {
  if (!cwd) return "";
  let r = roots.get(cwd);
  if (r) return r;
  const home = homeOf(cwd); // a separate copy belongs to the project that it was made from
  if (home) r = projectOf(home);
  else if (within(cwd, PRIVATE)) r = "private";
  else if (/^(\/private)?\/(tmp|var\/folders)\//.test(cwd) && !within(cwd, HOME)) r = "scratch";
  else if (within(cwd, IDEAS)) r = IDEAS;
  else if (within(cwd, FILMS)) r = FILMS;
  else {
    let d = cwd,
      inst = "";
    r = cwd;
    while (d !== HOME && d !== "/" && d.length > 1) {
      if (existsSync(join(d, ".git"))) {
        inst = d;
        break;
      }
      if (!inst && (existsSync(join(d, "AGENTS.md")) || existsSync(join(d, "CLAUDE.md")))) inst = d;
      d = dirname(d);
    }
    if (inst) r = inst;
  }
  roots.set(cwd, r);
  return r;
}
const AUTOMATED = new Set(["sdk-cli", "sdk-ts", "sdk-py", "opencode", "exec", "mcp"]);
export function view(uid: string): Session | null {
  const r = rows.get(uid);
  if (!r) return null;
  const m = meta.get(uid),
    l = live.get(uid),
    x = ext.get(uid),
    c = m?.conf || {},
    i = l?.info || {};
  const own = !!(l?.driver || l?.starting),
    ask = l?.own[0],
    status: Status = ask
      ? "waiting"
      : own || l?.pending.length
        ? l!.status
        : x
          ? x.status
          : l?.status === "error"
            ? "error"
            : r.liveStatus || "idle",
    done = c.doneAt || 0,
    isPriv = privSet.has(uid),
    ctxUsed = i.ctxUsed ?? r.ctxUsed ?? 0,
    // Codex and others do not say when their cache ends; an hour is their longest.
    // A model on the owner's own machine costs nothing to ask again.
    last = account(r.account)?.provider === "local" ? 0 : (i.cachedAt ?? r.cachedAt ?? (ctxUsed ? r.updated : 0));
  return {
    uid,
    account: r.account,
    id: r.id,
    cwd: r.cwd || "",
    project: isPriv ? "private" : projectOf(r.cwd || ""),
    title: isPriv
      ? r.account === LOCAL
        ? "Private · Local"
        : "Private session"
      : m?.title || (r.titleRank > 1 ? r.title : x?.name) || bare(r.title || "") || "Untitled",
    preview: isPriv ? "" : r.preview || "",
    firstPrompt: isPriv ? "" : bare(r.firstPrompt || ""),
    model: i.model || r.model || "",
    effort: i.effort || c.effort || r.effort || "",
    access: i.access || c.access || (r.access ? accessOf(r.access) : ""),
    readOnly: c.readOnly || undefined,
    private: isPriv || undefined,
    place: c.place,
    lead: c.lead && rows.has(c.lead) ? c.lead : undefined,
    nick: c.nick,
    idea: c.idea,
    from: c.from,
    ideas: c.ideas,
    folder: isPriv ? undefined : isFolder(c.folder) ? c.folder : undefined,
    inView: (!isPriv && c.inView) || undefined,
    created: r.created,
    updated: Math.max(r.updated || 0, i.updated || 0),
    turns: r.turns,
    tools: r.tools,
    tokIn: r.tokIn,
    tokOut: r.tokOut,
    tokCacheR: r.tokCacheR,
    tokCacheW: r.tokCacheW,
    cost: r.cost,
    ctxUsed,
    ctxMax: i.ctxMax || r.ctxMax || 0,
    warm: isPriv ? undefined : last ? last + life(i.ttl ?? r.ttl) : undefined,
    reread: isPriv ? undefined : ctxUsed >= LARGE ? share(r.account, i.model || r.model || "", ctxUsed, i.ttl ?? r.ttl) : undefined,
    next: c.next && rows.has(c.next) ? c.next : undefined,
    origin: c.baton ? "baton" : AUTOMATED.has(r.origin) ? "automated" : r.origin || "",
    parent: r.parent,
    path: isPriv ? undefined : r.path,
    pinned: !!m?.pinned,
    archived: !!m?.archived,
    unread: done > (m?.readAt || 0) && status !== "working",
    note: m?.note || undefined,
    status,
    statusText: ask
      ? ask.p.flag
        ? ask.p.title
        : `Wants to use ${ask.p.tool}`
      : own || l?.pending.length
        ? l!.text
        : (x?.text ?? (l?.limit ? l.text : undefined)),
    owner: own ? "baton" : x ? "external" : null,
    pid: own ? l!.driver?.pid : x?.pid,
    since: own ? l!.since : x?.since,
    pending: l ? [...l.pending, ...l.own.map((o) => o.p)] : [],
    queue: l?.queue || [],
    branch: r.branch || undefined,
    copy: mark(r.cwd || ""),
    shells: running(uid, r, l) || undefined,
    paints: paints(uid) || undefined,
    jobs: jobsOf(l),
    todo: own && (status === "working" || status === "waiting") ? i.todo : undefined,
    grants: c.grants?.length || undefined,
    timers: r.timers && (own || x) ? due(JSON.parse(r.timers), now()) : undefined,
  };
}
const jobsOf = (l?: Live) => {
  const j = l?.driver?.jobs?.();
  return j?.length ? j : undefined;
};
/** Where Claude Code writes what a background command prints. Nothing else can be read this way: the place belongs to this session. */
export function outputOf(uid: string, id: string): string | null {
  const r = rows.get(uid),
    job = live
      .get(uid)
      ?.driver?.jobs?.()
      .find((j) => j.id === id),
    step = job?.tool ? live.get(uid)?.tr?.get(job.tool) : undefined,
    said = step?.k === "tool" ? /written to: (\/\S[^\n]*?\.output)/.exec(step.out || "")?.[1] : undefined,
    p = said || `${TMP}/claude-${process.getuid!()}/${String(r?.cwd || "").replace(/[^a-zA-Z0-9]/g, "-")}/${r?.id}/tasks/${id}.output`;
  if (!r || !/^[\w-]{1,80}$/.test(id) || !p.endsWith(`/${r.id}/tasks/${id}.output`) || p.includes("/../")) return null;
  try {
    const real = realpathSync(p);
    return /^(\/private)?\/(tmp|var\/folders)\//.test(real) || within(real, tmpdir()) ? real : null;
  } catch {
    return null;
  }
}
/** The end of what a background command has printed so far. */
export async function jobOutput(uid: string, id: string, max = 40_000): Promise<{ text: string; size: number; at: number } | null> {
  const p = outputOf(uid, id);
  if (!p) return null;
  const f = Bun.file(p),
    size = f.size;
  return {
    text: stripAnsi(await f.slice(Math.max(0, size - max)).text()).replace(/^[^\n]*\n/, (l) => (size > max ? "" : l)),
    size,
    at: f.lastModified,
  };
}
export async function stopJob(uid: string, id: string) {
  const d = live.get(uid)?.driver;
  if (!d?.stopJob) throw new Error("This agent cannot stop a single command. Stop the whole turn instead.");
  await d.stopJob(id);
  touch(uid);
}
const shells = new Map<string, number>();
/** Claude Code's commands are counted as processes; the other agents report theirs as steps. */
const running = (uid: string, r: any, l?: Live) =>
  account(r.account)?.provider === "claude"
    ? shells.get(uid) || 0
    : l?.driver
      ? (l.tr?.items.slice(-80).filter((i) => i.k === "tool" && i.kind === "shell" && i.status === "run").length ?? 0)
      : 0;
/** Looks at the processes of the running Claude sessions. Only while a window or a phone is connected. */
async function lookAtShells() {
  const l = [...ext]
    .map(([uid, x]) => [uid, x.pid] as const)
    .concat(
      [...live.values()]
        .filter((v) => v.driver?.pid && account(rows.get(v.uid)?.account)?.provider === "claude")
        .map((v) => [v.uid, v.driver!.pid!] as const),
    );
  const n = await countShells(l.map((x) => x[1])),
    now_ = new Map(l.map(([uid, pid]) => [uid, n.get(pid) || 0]));
  for (const uid of new Set([...shells.keys(), ...now_.keys()])) {
    const v = now_.get(uid) || 0;
    if (v === (shells.get(uid) || 0)) continue;
    v ? shells.set(uid, v) : shells.delete(uid);
    touch(uid);
  }
}
let lookedAt = 0;
const maybeLook = () => {
  const focused = [...viewers.values()].some((v) => v.focused);
  if (!viewers.size || (!ext.size && !live.size) || now() - lookedAt < (focused ? 2500 : 12_000)) return;
  lookedAt = now();
  lookAtShells().catch((e) => log("shells", e));
};
const lite = (s: Session) => ({ ...s, preview: clip(s.preview, 180), firstPrompt: clip(s.firstPrompt, 180) });
export const all = () => [...rows.keys()].map((u) => view(u)!).filter((s) => s.account && account(s.account)?.enabled);
export const list = () =>
  all()
    .filter((s) => !(s.turns === 0 && s.origin !== "baton" && account(s.account)?.provider === "claude" && s.status !== "working"))
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 1500)
    .map(lite);
/** The sessions of certain folders, also those of agents that are switched off. */
export const sessionsIn = (f: (cwd: string) => boolean) => [...rows.values()].filter((r) => f(r.cwd || "")).map((r) => view(r.uid)!);
const dirty = new Set<string>();
let dirtyT: Timer | null = null;
export function touch(uid: string) {
  dirty.add(uid);
  dirtyT ??= setTimeout(() => {
    dirtyT = null;
    const l = [...dirty]
      .map((u) => view(u))
      .filter(Boolean)
      .map((s) => lite(s!));
    dirty.clear();
    if (l.length) emit({ t: "sessions", list: l });
    emit({ t: "badge", n: attention().length, busy: working().length });
    l.forEach(stretches.saw);
  }, 60);
}
export const attention = () => [...rows.keys()].map((u) => view(u)!).filter((s) => s.status === "waiting" && account(s.account)?.enabled);

// ---------------------------------------------------------------- stored rows
function loadRow(uid: string) {
  if (privSet.has(uid)) return rows.get(uid);
  const r = db.query("SELECT * FROM sessions WHERE uid=?").get(uid) as any;
  if (r) {
    const o = rows.get(uid);
    if (o?.liveStatus) r.liveStatus = o.liveStatus;
    rows.set(uid, r);
  } else rows.delete(uid);
  return r;
}
export function loadAll() {
  for (const r of db.query("SELECT * FROM sessions").all() as any[]) rows.set(r.uid, r);
  for (const m of db.query("SELECT * FROM meta").all() as any[]) meta.set(m.uid, { ...m, conf: m.conf ? JSON.parse(m.conf) : {} });
}
function setMeta(uid: string, p: Partial<Meta>) {
  const m = { ...(meta.get(uid) || { pinned: 0, archived: 0, readAt: 0, title: null, note: null, conf: {} }), ...p };
  meta.set(uid, m);
  if (!privSet.has(uid))
    db.query(
      "INSERT INTO meta VALUES(?,?,?,?,?,?,?) ON CONFLICT(uid) DO UPDATE SET pinned=excluded.pinned,archived=excluded.archived,readAt=excluded.readAt,title=excluded.title,note=excluded.note,conf=excluded.conf",
    ).run(uid, m.pinned, m.archived, m.readAt, m.title, m.note, JSON.stringify(m.conf));
  touch(uid);
}
export const conf = (uid: string) => meta.get(uid)?.conf || {};
const setConf = (uid: string, c: Conf) => setMeta(uid, { conf: { ...conf(uid), ...c } });
export const pin = (uid: string, v: boolean) => (noPriv(uid), setMeta(uid, { pinned: v ? 1 : 0 }));
export const keepInView = (uid: string, v: boolean) => {
  noPriv(uid);
  if (!rows.has(uid)) throw new Error("This session no longer exists");
  setConf(uid, { inView: v || undefined });
};
export const archive = (uid: string, v: boolean) => {
  noPriv(uid);
  if (v) plan.drop(uid);
  setMeta(uid, { archived: v ? 1 : 0, ...(v ? { pinned: 0 } : {}) });
  // Its agents go and come back with it.
  for (const [u, m] of meta) if (m.conf.lead === uid && !!m.archived !== v) archive(u, v);
};
/** "by": who has thought of it, when it is not Baton. Without a title it is called again as its agent calls it. */
export const rename = (uid: string, title: string, by?: Conf["named"]) => (
  noPriv(uid),
  setMeta(uid, {
    title: title.trim() || null,
    conf: { ...conf(uid), named: title.trim() ? by : undefined, ...(!title.trim() && { nameAt: undefined }) },
  })
);
/** The name that somebody has given it in Baton, if anybody has. */
export const given = (uid: string) => meta.get(uid)?.title || undefined;
/** What follows from a session has its name with something added. If the owner has typed that name, it stays the owner's. */
export const nameAfter = (from: string, to: string, title: string) => rename(to, title, conf(from).named === "owner" ? "owner" : undefined);
/** Into a folder of the list, or out of it. */
export const lay = (uid: string, folder?: string) => (noPriv(uid), rows.has(uid) && setConf(uid, { folder }));
/** What comes out of a session in a folder belongs there as well, unless it lies in one already. */
export const together = (from: string, to: string) => {
  if (privSet.has(from) || privSet.has(to)) return;
  const f = conf(from).folder;
  if (isFolder(f) && !isFolder(conf(to).folder)) lay(to, f);
};
export const annotate = (uid: string, note: string) => (noPriv(uid), setMeta(uid, { note: note.trim() || null }));
export function markRead(uid: string) {
  const m = meta.get(uid);
  if ((m?.conf.doneAt || 0) > (m?.readAt || 0)) setMeta(uid, { readAt: now() });
}
export const markUnread = (uid: string) => setMeta(uid, { readAt: 0, conf: { ...conf(uid), doneAt: conf(uid).doneAt || now() } });
function putRow(
  uid: string,
  a: Account,
  id: string,
  p: { cwd: string; title: string; first?: string; model?: string; origin?: string },
  isPriv = false,
) {
  if (isPriv) {
    privSet.add(uid);
    rows.set(uid, {
      uid,
      account: a.id,
      id,
      cwd: p.cwd,
      title: oneLine(p.title, 90),
      titleRank: 1,
      preview: "",
      firstPrompt: "",
      model: p.model || "",
      effort: "",
      access: "ask",
      created: now(),
      updated: now(),
      turns: 0,
      tools: 0,
      tokIn: 0,
      tokOut: 0,
      tokCacheR: 0,
      tokCacheW: 0,
      cost: null,
      ctxUsed: 0,
      ctxMax: 0,
      origin: "baton",
      path: "",
    });
    touch(uid);
    return;
  }
  db.query(
    "INSERT INTO sessions(uid,account,id,cwd,title,titleRank,preview,firstPrompt,model,effort,access,created,updated,origin) VALUES(?,?,?,?,?,1,'',?,?,'','',?,?,?) ON CONFLICT(uid) DO NOTHING",
  ).run(uid, a.id, id, p.cwd, oneLine(p.title, 90), p.first || "", p.model || "", now(), now(), p.origin || "baton");
  loadRow(uid);
  touch(uid);
}

// ---------------------------------------------------------------- transcripts
function L(uid: string): Live {
  let l = live.get(uid);
  if (!l)
    live.set(
      uid,
      (l = {
        uid,
        status: "idle",
        pending: [],
        own: [],
        queue: [],
        since: now(),
        used: now(),
        bg: 0,
        info: {},
        turnAt: 0,
        watchers: 0,
        gen: 0,
        stops: 0,
        delivering: 0,
      }),
    );
  return l;
}
function makeTranscript(uid: string): Transcript {
  const r = rows.get(uid)!,
    a = account(r.account)!,
    ver = () => rows.get(uid)?.updated || 0;
  if (privSet.has(uid)) return a.provider === "claude" ? new ClaudeTranscript("") : new Transcript();
  if (a.provider === "claude") return new ClaudeTranscript(r.path || findClaude(a, r.id) || "", conf(uid).rewindAt);
  if (a.provider === "codex") return new CodexTranscript(codexClient(a), r.id, ver);
  if (a.history === "opencode-db") return new OpenCodeTranscript(r.id);
  if (a.provider === "local") return new LocalTranscript(r.id);
  // Looking works without the folder, too: a separate copy may have been removed.
  return new AcpTranscript(acpClient(a), r.id, () => (gone(r.cwd) ? homeOf(r.cwd) : r.cwd) || HOME, ver);
}
function findClaude(a: Account, id: string): string | null {
  const root = join(profileDir(a), "projects");
  try {
    for (const d of readdirSync(root)) {
      const p = join(root, d, id + ".jsonl");
      if (existsSync(p)) return p;
    }
  } catch {}
  return null;
}
const brought = new Map<string, number>();
/** Another machine stores this conversation. Its copy here is brought up to date after each turn, and when it is opened again. */
async function bring(uid: string, l: Live, max = 60_000) {
  const r = rows.get(uid),
    a = account(r.account)!,
    c = conf(uid);
  if (!(l.tr instanceof ClaudeTranscript)) return;
  l.tr.path = away.copyOf(c.place!, a.id, r.id);
  // While it works everything comes by itself; and nobody waits for a machine that has just been asked.
  if (l.status === "working" || now() - (brought.get(uid) || 0) < max) return;
  brought.set(uid, now());
  const got = await away.fetch_(placeOf(c.place), a, r.id).catch((e) => void log("remote", e));
  if (!got) return;
  const s = statSync(l.tr.path);
  await indexFile({ path: l.tr.path, account: a, uid, sub: false, size: s.size, mtime: Math.round(s.mtimeMs) });
  loadRow(uid);
}
export async function transcript(uid: string, quiet = false): Promise<Transcript> {
  if (!rows.has(uid)) throw new Error("This session no longer exists");
  const l = L(uid);
  l.used = now();
  l.tr ??= makeTranscript(uid);
  if (conf(uid).place) await bring(uid, l);
  else if (!privSet.has(uid) && l.tr instanceof ClaudeTranscript && !l.tr.path)
    l.tr.path = findClaude(account(rows.get(uid).account)!, rows.get(uid).id) || "";
  const c = await l.tr.sync();
  if (conf(uid).rewindAt && l.tr instanceof ClaudeTranscript && !l.tr.pendingCutoff) setConf(uid, { rewindAt: undefined });
  const big = l.tr.moved || c.length > 300;
  l.tr.moved = false;
  if (quiet || !l.watchers) return l.tr;
  if (big) emit({ t: "reset", uid });
  else if (c.length) emit({ t: "items", uid, items: c });
  return l.tr;
}
const PAGE = 160;
let gcT: Timer | null = null;
const compactSoon = () => {
  if (gcT) clearTimeout(gcT);
  gcT = setTimeout(() => {
    gcT = null;
    Bun.gc(true);
  }, 1500);
};
/** quiet: looking changes nothing, not even the unread mark. */
export async function open(uid: string, quiet = false) {
  const cold = !live.get(uid)?.tr,
    t = await transcript(uid, true);
  if (cold && t.items.length > 800) compactSoon();
  if (!quiet) markRead(uid);
  return { session: view(uid), items: t.items.slice(-PAGE), more: t.items.length > PAGE, total: t.items.length };
}
export async function earlier(uid: string, before: string, until?: string) {
  const t = await transcript(uid),
    i = t.items.findIndex((x) => x.id === before);
  if (i < 0) return { items: [], more: false };
  const j = until ? Math.max(0, t.items.findIndex((x) => x.id === until) - 4) : Math.max(0, i - PAGE);
  return { items: t.items.slice(j, i), more: j > 0 };
}
/** Every place in a conversation where these words stand, from the first to the last. The words are looked for as they are written. */
export async function find(uid: string, q: string, max = 500): Promise<{ item: string; snip: string }[]> {
  const w = q.trim().toLowerCase();
  if (w.length < 2) return [];
  const out: { item: string; snip: string }[] = [];
  for (const i of (await transcript(uid, true)).items) {
    const texts = i.k === "tool" ? [i.title, i.detail, i.input, i.out] : i.k === "turn" ? [] : [i.text, i.k === "note" ? i.body : ""],
      t = texts.find((x) => x?.toLowerCase().includes(w));
    if (!t) continue;
    const n = t.toLowerCase().indexOf(w);
    out.push({ item: i.id, snip: oneLine(t.slice(Math.max(0, n - 40), n + 80), 120) });
  }
  return out.slice(-max);
}
const PRIV_GRACE_MS = Math.max(50, Number(process.env.BATON_PRIVATE_GRACE_MS) || 5000);
export const watching = (uid: string, d: number) => {
  const l = L(uid);
  l.watchers = Math.max(0, l.watchers + d);
  l.used = now();
  if (!privSet.has(uid)) return;
  if (d > 0) {
    l.watchedPriv = true;
    if (l.privGrace) {
      clearTimeout(l.privGrace);
      l.privGrace = undefined;
    }
  } else if (l.watchers === 0 && l.watchedPriv && !l.privGrace) {
    l.privGrace = setTimeout(() => {
      l.privGrace = undefined;
      if (privSet.has(uid) && l.watchers === 0 && !sleepHooks.holding()) endPrivate(uid).catch((e) => log("private auto-end", e));
    }, PRIV_GRACE_MS);
  }
};
export async function subagent(uid: string, agent: string) {
  const r = rows.get(uid),
    p = r?.path && subagentPath(r.path, agent);
  if (!p) throw new Error("No transcript was stored for this subagent");
  const t = new SubagentTranscript(p);
  await t.sync();
  return t.items;
}

// ---------------------------------------------------------------- driving
/** Events of a process that was replaced or put to sleep are ignored: they must not touch its successor. */
function sink(uid: string): Sink {
  const l = L(uid),
    me = ++l.gen,
    s = reports(uid, l) as any;
  for (const k of Object.keys(s)) {
    const f = s[k];
    s[k] = (...a: any[]) => {
      if (l.gen === me) f(...a);
    };
  }
  return s;
}
function reports(uid: string, l: Live): Sink {
  return {
    items(items) {
      l.info.updated = now();
      if (items.some((x) => x.k === "text" || x.k === "think" || x.k === "tool")) sleepHooks.onSign(uid);
      const list = items.findLast((x) => x.k === "tool" && !!x.todos?.length) as Extract<Item, { k: "tool" }> | undefined;
      if (list) {
        const all = list.todos!.length,
          done = list.todos!.filter((x) => x.status === "completed").length;
        if (l.info.todo?.[0] !== done || l.info.todo[1] !== all) {
          l.info.todo = [done, all];
          touch(uid);
        }
      }
      if (l.watchers) emit({ t: "items", uid, items });
    },
    drop(id) {
      l.tr?.remove(id);
      emit({ t: "drop", uid, id });
    },
    status(s, text) {
      // A command that was left running has ended, or a timer is due, and Claude Code wakes the agent up.
      const stirs = s === "working" && l.status === "idle" && !l.delivering && !l.quiet;
      if (stirs) {
        const { next, lead } = conf(uid);
        // But the work has moved on, and one step here would read the whole old conversation again.
        if (next) {
          l.driver?.interrupt().catch(() => {});
          stirred(uid);
          return;
        }
        // Nothing works in the archive, where nobody would see what it does or asks. An agent comes back with its lead.
        if (meta.get(uid)?.archived) archive(lead && meta.get(lead)?.archived ? lead : uid, false);
      }
      if (l.status !== s) {
        l.since = now();
        if (s === "working" && l.status !== "waiting") l.turnAt = now();
      }
      if (l.status === s && l.text === text) return;
      if (l.status === "waiting" && s === "working" && l.pending.length) return;
      if (text || s !== "working") l.text = text;
      else if (l.status === "waiting") l.text = "Working";
      l.status = s;
      if (stirs) sleepHooks.onStirred(uid); // first: what others hear of it must already say that nobody has written
      touch(uid);
    },
    pending(p) {
      const fresh = p.filter((x) => !l.pending.some((y) => y.id === x.id));
      l.pending = p;
      touch(uid);
      for (const x of fresh) {
        // Agents that cannot be stopped before a command still ask: then the card says what is wrong with it.
        const why = x.type === "permission" && guard(uid, rows.get(uid)?.cwd || "", x.tool || "", { command: x.detail || x.title });
        if (why) x.reason = why;
        if (x.flag) Object.assign(x, flagged(uid, l, x.flag));
        const w = wants(x);
        notify("needs", uid, w.body, { ask: x.id, line: w.line });
      }
    },
    info(p) {
      const { background, title, nativeId, cwd, cost, ...r } = p as any;
      for (const [k, v] of Object.entries(r)) if (v !== undefined) (l.info as any)[k] = v;
      // Whatever else has decided about the model, for example the settings of a project: what really runs counts.
      const why = p.model && l.status === "working" && missing({ id: rows.get(uid)?.account }, p.model);
      if (why && !l.stopped) {
        l.stopped = true;
        l.driver?.interrupt().catch(() => {});
        note(uid, "error", why);
        notify("needs", uid, why);
      }
      if (background !== undefined) l.bg = background;
      if (privSet.has(uid)) {
        if (nativeId) priv.track(uid, { nativeId });
        touch(uid);
        return;
      }
      if (title && !(rows.get(uid)?.titleRank > 1)) {
        db.query("UPDATE sessions SET title=?,titleRank=2 WHERE uid=?").run(title, uid);
        loadRow(uid);
      }
      touch(uid);
    },
    caps(c) {
      const a = rows.get(uid)?.account;
      if (a) saveCaps(a, c as AccountCaps);
    },
    limits(x) {
      const a = rows.get(uid)?.account;
      if (!a) return;
      limitSink(a, x);
      if (x.overage && prefs.overageBreaker) {
        l.driver?.interrupt(); // again if it still runs at the next reading
        if (l.over) return;
        l.over = { until: x.resetsAt };
        note(uid, "error", "Stopped: this turn had started to use paid usage beyond the plan.");
        notify("needs", uid, "Stopped before paid overage");
      }
    },
    turnEnd(r) {
      if (l.quiet) return summarized(uid, l, r.error);
      const ms = l.turnAt ? now() - l.turnAt : 0,
        a = rows.get(uid)?.account,
        wasStopped = !!l.stopped,
        wasSleepPaused = !!l.sleepPaused,
        wasHeld = !!l.held,
        // Ended by a limit, by the owner's reserve, or before paid usage: then it was not finished.
        cut = r.limit
          ? { until: r.resetsAt }
          : r.cancelled && l.held
            ? { until: reserveOf(a, l.info.model)[0]?.until }
            : r.cancelled
              ? l.over
              : undefined,
        // The owner's Stop counts, whatever else ended the turn in the same moment. And the company's seat reports a stop before
        // paid usage and then waits for the owner, also after the reset: its rule is "stop and report".
        // An agent that works for another is not continued by itself either: its lead hears of it and decides.
        alone =
          !l.stopped && !wasSleepPaused && !conf(uid).lead && !(cut && cut === l.over && !!a && account(a)?.group === "institutional");
      if (a && !r.cancelled && !r.limit && !wasSleepPaused) heard(a, r.error);
      l.status = "idle";
      l.text = undefined;
      l.held = false;
      if (l.info.todo?.[0] === l.info.todo?.[1]) l.info.todo = undefined; // done with it; the next turn makes its own
      const paid = l.over;
      l.over = undefined;
      l.stopped = false;
      l.sleepPaused = false;
      l.since = now();
      l.used = now();
      l.info.updated = now();
      if (!r.error && !r.cancelled) [l.flags, l.sent] = [0, undefined];
      if (r.limit) {
        l.limit = { resetsAt: r.resetsAt };
        l.text = "Usage limit reached";
        if (!r.error) r.error = "Usage limit reached";
      } else l.limit = undefined;
      const isPriv = privSet.has(uid),
        on = !isPriv && cut && alone ? plan.goOn(uid, cut.until) : null;
      if (on) note(uid, "info", `Goes on by itself after the reset, ${clock(on.at)}${on.how}`);
      if (isPriv && rows.get(uid)) {
        const r_ = rows.get(uid),
          n = l.tr?.items.reduce((c, x) => c + (x.k === "user" ? 1 : 0), 0) || 0,
          tl = l.tr?.items.reduce((c, x) => c + (x.k === "tool" ? 1 : 0), 0) || 0;
        Object.assign(r_, {
          turns: Math.max(r_.turns || 0, n),
          tools: Math.max(r_.tools || 0, tl),
          updated: now(),
          ctxUsed: l.info.ctxUsed || 0,
          ctxMax: l.info.ctxMax || 0,
          model: l.info.model || r_.model || "",
          effort: l.info.effort || r_.effort || "",
        });
      } else if (rows.get(uid) && account(rows.get(uid).account)?.provider !== "claude") {
        const said = lastSaid(l, 400),
          n = l.tr?.items.reduce((c, x) => c + (x.k === "user" ? 1 : 0), 0) || 0,
          tl = l.tr?.items.reduce((c, x) => c + (x.k === "tool" ? 1 : 0), 0) || 0;
        db.query(
          "UPDATE sessions SET preview=CASE WHEN ?='' THEN preview ELSE ? END,turns=max(turns,?),tools=max(tools,?),updated=?,ctxUsed=?,ctxMax=?,model=CASE WHEN ?='' THEN model ELSE ? END,effort=? WHERE uid=?",
        ).run(
          said,
          said,
          n,
          tl,
          now(),
          l.info.ctxUsed || 0,
          l.info.ctxMax || 0,
          l.info.model || "",
          l.info.model || "",
          l.info.effort || "",
          uid,
        );
        loadRow(uid);
      }
      if (!r.cancelled && !wasSleepPaused) {
        const donePatch: Partial<Conf> = { doneAt: now() };
        if (!isPriv && !r.limit && !r.error && conf(uid).rewindAt) {
          donePatch.rewindAt = undefined;
          if (l.tr instanceof ClaudeTranscript) l.tr.clearCutoff();
        }
        if (!isPriv && conf(uid).pendingFork) {
          const row = rows.get(uid),
            acc = row && account(row.account);
          if (acc?.provider === "claude" && ((row.path && existsSync(row.path)) || findClaude(acc, row.id)))
            donePatch.pendingFork = undefined;
        }
        setConf(uid, donePatch);
        // Nobody was asked, because there is no other model or the agent's program is an older one. An agent of an agent has its lead for that.
        if (r.stop && !conf(uid).lead) askRewrite(uid, l, r.stop);
        else if (!isPriv) {
          const w = finished(l.tr?.items || [], ms, r.error && clip(r.error, 200), on ? clock(on.at) : undefined),
            say = () => notify("done", uid, w.body, { line: w.line }),
            tell = () => (ms > 8000 || r.error) && !working4(uid) && say();
          if (!viewing(uid)) tell();
          else someoneThere().then((yes) => (yes ? markRead(uid) : tell()));
        }
      }
      touch(uid);
      if (!isPriv && (l.tr instanceof ClaudeTranscript || l.tr instanceof OpenCodeTranscript))
        setTimeout(() => {
          if (l.tr instanceof OpenCodeTranscript) l.tr.hold = false;
          brought.delete(uid);
          transcript(uid).catch(() => {});
        }, 400);
      else if (!isPriv && l.tr instanceof AcpTranscript) l.tr.mark(now() + 5000);
      const kept = l.queue.length ? reserveOf(rows.get(uid)?.account, l.info.model) : [];
      if (kept.length) {
        // The messages wait as scheduled ones; pictures cannot, so a message with pictures stays where it is.
        for (const q of l.queue.filter((x) => !x.images?.length)) park(uid, q.text, kept[0].until);
        l.queue = l.queue.filter((x) => x.images?.length);
        touch(uid);
      } else if (paid && l.queue.length && !r.cancelled) {
        // The turn ended by itself just when paid usage had begun. What waits behind it would be paid for, so it waits for the reset; at the
        // company's seat for the owner.
        const own = account(a || "")?.group === "institutional";
        if (!own) {
          for (const q of l.queue.filter((x) => !x.images?.length)) park(uid, q.text, paid.until);
          l.queue = l.queue.filter((x) => x.images?.length);
        }
        note(
          uid,
          "warn",
          own
            ? "What waits here is not sent: it would be paid for."
            : "What waited here is sent after the reset. Now it would be paid for.",
        );
        touch(uid);
      } else if (l.queue.length && !r.error && !r.cancelled && !wasSleepPaused && !sleepHooks.holding()) {
        const q = l.queue.shift()!;
        touch(uid);
        deliver(uid, q).catch((e) => fail(uid, e));
        return;
      }
      sleepHooks.onTurnEnd(uid, {
        error: r.error,
        limit: r.limit,
        cancelled: r.cancelled,
        stopped: wasStopped,
        sleepPaused: wasSleepPaused,
        held: wasHeld,
        paid: !!paid,
      });
      for (const f of turnEnded) f(uid, r);
    },
    exit(reason) {
      const d = l.driver,
        wasWorking = l.status === "working" || l.status === "starting" || l.delivering > 0,
        wasStopped = !!l.stopped || !!l.sleepPaused;
      l.driver = undefined;
      l.pending = [];
      shut(l);
      l.bg = 0;
      l.held = false;
      // A process that ends without ending its turn must not leave these marks to the next turn.
      l.over = undefined;
      l.stopped = false;
      l.sleepPaused = false;
      l.quiet = false;
      if (d && reason) {
        l.status = "error";
        l.text = clip(reason.split("\n")[0], 160);
        note(uid, "error", "The agent process stopped", reason);
        if (l.turnAt) notify("done", uid, "Stopped unexpectedly");
      } else if (l.status !== "error") {
        l.status = "idle";
        if (!l.limit) l.text = undefined;
      }
      touch(uid);
      if (d) sleepHooks.onExit(uid, { reason, wasWorking, wasStopped });
    },
  };
}
/**
 * Baton itself asks the owner something for a session: whether its agent may use a connected account. The card looks like the agent's own
 * ones, on the Mac and on the phone. It goes when the agent stops waiting.
 */
export function askOwner(uid: string, p: Omit<Pending, "id" | "at">, signal: AbortSignal): Promise<Answer> {
  if (!rows.has(uid)) return Promise.reject(new Error("There is no such session, so nobody would see the question"));
  const l = L(uid);
  return new Promise((ok, no) => {
    if (signal.aborted) return no(signal.reason);
    const q = {
        p: { ...p, id: `bt-${rid(12)}`, at: now() },
        done: (a: Answer) => {
          off();
          ok(a);
        },
      },
      gone = () => {
        off();
        no(signal.reason);
      },
      off = () => {
        l.own = l.own.filter((x) => x !== q);
        l.used = now();
        signal.removeEventListener("abort", gone);
        touch(uid);
      };
    signal.addEventListener("abort", gone, { once: true });
    l.own = [...l.own, q];
    touch(uid);
    const w = wants(q.p);
    notify("needs", uid, w.body, { ask: q.p.id, line: w.line });
  });
}
/** The card, with what the hub knows of the session. */
const flagged = (uid: string, l: Live, stop: Stop) =>
  card(stop, { again: (l.flags = (l.flags || 0) + 1) > 1, ends: l.bg, stays: privSet.has(uid) });
/** A safety check has ended the turn: the owner may write it differently. The card stays until there is an answer or a new message. */
function askRewrite(uid: string, l: Live, stop: Stop) {
  const q = {
    p: { ...flagged(uid, l, stop), id: `bt-${rid(12)}`, at: now() },
    done: () => {
      l.own = l.own.filter((x) => x !== q);
      touch(uid);
    },
  };
  l.own = [...l.own, q];
  const w = wants(q.p);
  if (!privSet.has(uid)) notify("needs", uid, w.body, { ask: q.p.id, line: w.line });
}
export const asks = (uid: string) => !!live.get(uid)?.own.length;
/** Baton's own questions of a session are over: its turn was stopped, or its process has ended. */
const hush = (l: Live) => {
  for (const q of l.own.slice()) q.done({ choice: "cancel" });
};
/** Ends what the process of a session could still do with connected accounts. */
const shut = (l: Live) => {
  hush(l);
  passes.end(l.uid);
};
/** A yes for the whole session. It is kept with the session, not with its process. */
export const grant = (uid: string, key: string) => setConf(uid, { grants: [...new Set([...(conf(uid).grants || []), key])].slice(-200) });
export const ungrant = (uid: string) => setConf(uid, { grants: undefined });
const lastSaid = (l: Live, max = 160) => {
  const i = l.tr?.items || [];
  for (let n = i.length - 1; n >= 0; n--) if (i[n].k === "text") return oneLine((i[n] as any).text.replace(/[#*`_>]/g, ""), max);
  return "";
};
/** The end of what the agent has said since then. */
export function lastWords(uid: string, since: number): string {
  const i = live.get(uid)?.tr?.items.findLast((x) => x.k === "text");
  return i?.k === "text" && i.ts >= since ? i.text.slice(-300) : "";
}
/** The last answer of a session that is in use here. Undefined when something was written after it. */
export function lastText(uid: string): { id: string; text: string; ts: number } | undefined {
  const i = live.get(uid)?.tr?.items.findLast((x) => x.k === "text" || x.k === "user");
  return i?.k === "text" ? { id: i.id, text: i.text, ts: i.ts } : undefined;
}
export function note(uid: string, level: "info" | "warn" | "error", text: string, body?: string) {
  const l = L(uid),
    it: Item = { k: "note", id: "b" + crypto.randomUUID().slice(0, 8), ts: now(), level, text, body };
  const c = l.tr?.upsert([it]) || [it];
  emit({ t: "items", uid, items: c });
}
function fail(uid: string, e: any) {
  const l = L(uid);
  l.status = "error";
  l.text = clip(String(e?.message || e), 160);
  note(uid, "error", l.text);
  touch(uid);
}
/** A notice about a session that is not its own state, for example that it now leads the research. */
export const tell = (e: { title: string; sub?: string; line?: string; body: string; uid?: string }) =>
  emit({ t: "notify", kind: "needs", ...e });
/** Does it work for another agent that is still there? Then that one hears when it is done, not the owner. */
const working4 = (uid: string) => {
  const u = conf(uid).lead;
  return !!u && rows.has(u) && !meta.get(u)?.archived;
};
/** "seen": a window shows this session already, so the Mac says nothing more; the phone may still ring if nobody is there. */
/** "who": when it is not the agent that has something to say. */
export function notify(kind: "needs" | "done", uid: string, body: string, x: { ask?: string; line?: string; who?: string } = {}) {
  if (privSet.has(uid)) return;
  const s = view(uid);
  if (!s) return;
  if (kind === "needs" ? !prefs.notify.needs : !prefs.notify.done) return;
  const seen = viewing(uid) || undefined,
    who = x.who ?? `${account(s.account)?.label || "An agent"}${s.lead ? ` (${s.nick})` : ""}`;
  emit({ t: "notify", kind, uid, title: s.title, sub: who, line: x.line, body: prefs.privacy ? "" : clip(body, 900), seen, ask: x.ask });
}

/** Has an idle conversation summarized by its own agent, while its cache still lives. Gives back whether that has begun. */
export async function shrink(uid: string, why: string, opts?: { keep?: string; ignoreQueue?: boolean }): Promise<boolean> {
  if (privSet.has(uid)) return false;
  const l = live.get(uid),
    d = l?.driver;
  if (
    !d?.compact ||
    l!.status !== "idle" ||
    l!.pending.length ||
    l!.own.length ||
    l!.delivering ||
    (!opts?.ignoreQueue && l!.queue.length) ||
    l!.quiet
  )
    return false;
  l!.quiet = true;
  note(uid, "info", why);
  try {
    await d.compact(opts?.keep ?? KEEP);
  } catch (e) {
    log("summary", e as Error);
    summarized(uid, l!, String((e as Error).message));
    return false;
  }
  // Should its end stay away, the session must not look busy for ever.
  setTimeout(() => l!.quiet && l!.driver === d && summarized(uid, l!, "No answer"), 600_000);
  return true;
}
function summarized(uid: string, l: Live, error?: string) {
  l.quiet = false;
  l.stopped = false;
  l.status = "idle";
  l.text = undefined;
  l.since = now();
  if (error) note(uid, "warn", "The conversation could not be summarized", error);
  touch(uid);
  sleepHooks.onCompacted(uid, error);
  if (!sleepHooks.holding()) {
    const q = l.queue.shift(); // what the owner has written meanwhile
    if (q) deliver(uid, q).catch((e) => fail(uid, e));
  }
}
/** For how long the cache of this session lives, as its last step has said. */
export const ttlOf = (uid: string): number | undefined => live.get(uid)?.info.ttl ?? rows.get(uid)?.ttl ?? undefined;
/** The agents that run now, for spare.ts. */
export const running4 = () => [...live.values()].filter((l) => l.driver).map((l) => ({ uid: l.uid, driver: l.driver! }));
/** Detaches the running process. Nothing new starts for this session until it is really gone, so two never write at once. */
function retire(l: Live): Promise<void> {
  const d = l.driver;
  if (!d) return l.closing || Promise.resolve();
  const pid = d.pid;
  if (pid) closingPids.add(pid);
  l.gen++;
  l.driver = undefined;
  l.pending = [];
  l.bg = 0;
  shut(l);
  const p: Promise<void> = d
    .close()
    .catch((e) => log("close", e))
    .finally(() => {
      if (pid) {
        closingPids.delete(pid);
        if (ext.get(l.uid)?.pid === pid) ext.delete(l.uid);
      }
      if (l.closing === p) l.closing = undefined;
    });
  return (l.closing = p);
}
/** The running agent of a session, started if needed. Callers at the same moment share one start. */
async function ensure(uid: string, confirm: string[] = []): Promise<Driver> {
  const l = L(uid);
  if (l.driver?.alive) return l.driver;
  return (l.ensuring ??= (async () => {
    await null;
    try {
      await l.closing;
      await l.starting;
      if (l.driver?.alive) return l.driver;
      const r = rows.get(uid),
        a = account(r.account)!,
        c = conf(uid),
        isPriv = privSet.has(uid),
        at = seat(r.cwd, c.place),
        v = check({
          account: a.id,
          cwd: at,
          model: actual(a, c.model || r.model),
          confirm: [...confirm, `folder:${a.id}|${at}`],
          private: isPriv || undefined,
        });
      if (!v.ok && !v.confirm) throw new Refused(v);
      if (isPriv) {
        if (c.liveOnce || a.provider !== "local")
          throw Object.assign(new Error("This private session has ended. Start a new private session."), { expected: true });
        await launch(uid, a, {
          cwd: r.cwd,
          model: c.model || r.model || undefined,
          effort: c.effort,
          access: "ask",
          private: true,
        });
        setConf(uid, { liveOnce: true });
        return l.driver!;
      }
      // In another folder it would be another session, with other files around it.
      if (!c.place && !existsSync(r.cwd)) throw new Error(gone(r.cwd) || "The folder of this session no longer exists");
      const need = [...(v.confirm || []), ...trustAsk(c.place ? at : real(r.cwd), confirm)];
      if (need.length) throw new Refused({ ok: false, confirm: need });
      const x = ext.get(uid);
      if (x && alive(x.pid)) throw new Error("This session is open in another window. Take it over or branch it first.");
      if (c.place) await away.folder(placeOf(c.place), r.cwd, true); // results that stay closed may have come into it since
      await transcript(uid);
      const cl = a.provider === "claude",
        saved = !cl || !!c.place || !!(r.path && existsSync(r.path)) || !!findClaude(a, r.id);
      if (cl && saved && c.pendingFork) setConf(uid, { pendingFork: undefined });
      await launch(uid, a, {
        cwd: r.cwd,
        ...(cl && !saved
          ? c.pendingFork
            ? { resume: c.pendingFork.resume, fork: true, at: c.pendingFork.at, newId: r.id }
            : { newId: r.id }
          : { resume: r.id, at: cl ? c.rewindAt : undefined }),
        model: c.model || (cl ? r.model || undefined : undefined),
        effort: c.effort || (cl && /^(low|medium|high|xhigh|max)$/.test(r.effort) ? r.effort : undefined),
        access: c.access || (r.access ? accessOf(r.access) : "ask"),
        addDirs: c.addDirs,
        accountSwitch: c.accountSwitch,
        readOnly: c.readOnly,
      });
      return l.driver!;
    } finally {
      l.ensuring = undefined;
    }
  })());
}
/** The model that will really run, for the pay-per-token question. */
export const modelOf = (uid: string) => {
  const r = rows.get(uid),
    a = r && account(r.account);
  return a ? effective(a, live.get(uid)?.info.model || conf(uid).model || r.model) : undefined;
};
const effective = (a: Account, model?: string) => model || (a.metered?.length ? capsOf(a.id)?.defaultModel : undefined);
/** The same for the rules: "My default" of a Claude account is the model in the settings of its profile. */
const actual = (a: Account, model?: string) =>
  a.provider === "claude" && (!model || model === "default")
    ? (readJson(join(profileDir(a), "settings.json"))?.model as string | undefined) || model
    : effective(a, model);
/** For the agents that choose the id of a session themselves. */
const driverOf = (a: Account, o: ConstructorParameters<typeof AcpDriver>[0]): Driver =>
  a.provider === "codex" ? new CodexDriver(o) : a.provider === "local" ? new LocalDriver(o) : new AcpDriver(o);
async function launch(
  uid: string,
  a: Account,
  o: {
    cwd: string;
    resume?: string;
    newId?: string;
    fork?: boolean;
    at?: string;
    model?: string;
    effort?: string;
    access?: Access;
    addDirs?: string[];
    accountSwitch?: boolean;
    title?: string;
    readOnly?: boolean;
    private?: boolean;
  },
) {
  const l = L(uid);
  l.status = "starting";
  l.text = "Starting";
  l.since = now();
  touch(uid);
  if (l.tr instanceof OpenCodeTranscript) l.tr.hold = true;
  const isPriv = !!o.private || privSet.has(uid),
    access = isPriv ? "ask" : conf(uid).place ? away.cap(placeOf(conf(uid).place), o.access || "ask") : o.access || "ask",
    // Claude Code asks before it reads outside the project. What the owner attaches is meant to be read.
    place = isPriv || !conf(uid).place ? undefined : placeOf(conf(uid).place),
    addDirs = isPriv || place ? undefined : a.provider === "claude" ? [...(o.addDirs || []), ensureDir(folderOf(uid))] : o.addDirs,
    opts = {
      ...o,
      addDirs,
      place,
      private: isPriv || undefined,
      guard: (tool: string, input: any) => (place && away.closed(place, input)) || guard(uid, o.cwd, tool, input),
      hint: isPriv ? undefined : (helper?: string) => spare.hint(uid, helper),
      asks: !conf(uid).lead,
      lookup: conf(uid).idea ? prefs.ideaWeb : undefined,
      compactAt: isPriv ? undefined : prefs.compactAt || undefined,
      account: a,
      access,
      // Baton's tools listen on this Mac only. Private sessions get no connected accounts.
      pass: isPriv || o.readOnly || place ? undefined : passes.issue(a.id, uid),
      transcript: l.tr!,
      sink: sink(uid),
    };
  const d: Driver = a.provider === "claude" ? new ClaudeDriver(opts) : driverOf(a, opts);
  l.starting = (async () => {
    try {
      await d.start();
      l.driver = d;
      if (isPriv && d.pid) priv.track(uid, { pid: d.pid });
      if (l.status === "starting") {
        l.status = "idle";
        l.text = undefined;
      }
      l.info.access = access;
      if (o.effort) l.info.effort = o.effort;
    } catch (e) {
      l.gen++;
      shut(l);
      d.close().catch(() => {});
      l.status = "error";
      l.text = clip(String((e as Error).message), 160);
      throw e;
    } finally {
      l.starting = undefined;
      touch(uid);
    }
  })();
  await l.starting;
}
/** Level of a session that ran elsewhere. Full access is never inherited: it has to be given here. */
function accessOf(m: string): Access {
  return m === "plan" ? "plan" : m === "acceptEdits" || m === "edits" ? "edits" : m === "auto" ? "auto" : "ask";
}
async function deliver(uid: string, q: Queued, confirm?: string[]) {
  const l = L(uid);
  l.delivering++;
  try {
    await hand(uid, l, q, confirm);
  } finally {
    l.delivering--;
  }
}
/** Files for an agent on another machine are laid down there. */
async function giveThere(uid: string, text: string, list?: Img[]) {
  const p = placeOf(conf(uid).place),
    images = list?.filter((i) => isPicture(i.mime)),
    at: string[] = [];
  for (const f of (list || []).filter((i) => !isPicture(i.mime) && i.path))
    at.push(`- ${await away.put(p, rows.get(uid).id, f)} (${Math.max(1, Math.round(statSync(f.path!).size / 1000))} KB)`);
  return {
    text: at.length ? `${text}${text ? "\n\n" : ""}${ATTACHED}\n${at.join("\n")}` : text,
    images: images?.length ? images : undefined,
  };
}
async function hand(uid: string, l: Live, q: Queued, confirm?: string[]) {
  const stops = l.stops;
  await free(rows.get(uid)?.cwd || ""); // its separate copy may be on the way into the project
  const d = await ensure(uid, confirm);
  l.used = now();
  if (l.stops !== stops) {
    if (l.status !== "working" && l.status !== "waiting") {
      l.status = "idle";
      l.text = undefined;
    }
    note(uid, "warn", "Stopped before the message was sent", q.text);
    touch(uid);
    return;
  }
  l.limit = undefined;
  if (l.status !== "waiting") {
    l.status = "working";
    l.text = "Sending";
    l.since = now();
    l.turnAt = now();
  }
  const isPriv = privSet.has(uid),
    imgs0 = isPriv && q.images?.length ? q.images.map((i) => (i.path ? { ...i, path: priv.adoptUpload(uid, i.path) } : i)) : q.images,
    g = conf(uid).place
      ? await giveThere(uid, q.text, imgs0)
      : give(uid, q.text, imgs0, isPriv ? priv.workDir(uid) || undefined : undefined),
    imgs: Img[] | undefined = g.images?.map((i) => ({
      mime: i.mime,
      name: i.name,
      path: i.path?.startsWith("/file?path=") ? i.path : i.path ? "/file?path=" + encodeURIComponent(i.path) : undefined,
    }));
  if (conf(uid).rewindAt && l.tr instanceof ClaudeTranscript) l.tr.armBranch();
  l.sent = [...(l.sent || []), { ...q, images: imgs0 }].slice(-20);
  const c = l.tr!.upsert([{ k: "user", id: q.id, ts: now(), text: g.text, images: imgs?.length ? imgs : undefined }]);
  l.info.updated = now();
  emit({ t: "items", uid, items: c });
  touch(uid);
  await d.send(g.text, g.images, q.id);
}
/** steer: delivered to the running turn when the agent supports it. queue: sent when the current turn is over. "relayed": not from the owner. */
export async function send(
  uid: string,
  text: string,
  images?: Img[],
  mode: "steer" | "queue" = "steer",
  confirm?: string[],
  relayed = false,
  /** By a plan of the owner, not by hand. */ planned = false,
) {
  const r = rows.get(uid);
  if (!r) throw new Error("This session no longer exists");
  const l = L(uid),
    a = account(r.account)!,
    q: Queued = { id: crypto.randomUUID(), text, images },
    // A running agent is asked no more questions, but a refusal counts at once: an account switched off, a folder closed to it.
    v = check({
      account: a.id,
      cwd: seat(r.cwd, conf(uid).place),
      model: actual(a, l.info.model || conf(uid).model || r.model),
      confirm: [`folder:${a.id}|${seat(r.cwd, conf(uid).place)}`],
      private: privSet.has(uid) || undefined,
    }),
    ask = askReserve(a.id, l.info.model || conf(uid).model || r.model, confirm);
  if (v.refuse) throw new Refused(v);
  if (ask.length) throw new Refused({ ok: false, confirm: ask });
  // A new message of the owner answers the card of a safety check, whatever stands on it. What Baton itself sends waits behind it: Claude Code
  // would take it for the owner's answer.
  const flag = flagOf(l),
    behind = flag && (relayed || planned || mode === "queue");
  if (flag && !behind) await rewrite(uid, l, flag, true);
  plan.drop(uid);
  if (!relayed) for (const f of written) f(uid, !planned);
  if (!relayed && !r.turns && !r.firstPrompt && !privSet.has(uid)) for (const f of began) f(uid, text);
  // The owner goes on here after all: then what comes by itself comes here again as well.
  if (!relayed && conf(uid).next && !planned) setConf(uid, { next: undefined });
  if (meta.get(uid)?.archived) setMeta(uid, { archived: 0 });
  setConf(uid, { baton: true });
  if (!relayed) markRead(uid);
  if (r.origin === "" || !r.origin) loadRow(uid);
  const busy =
    l.delivering > 0 || ((l.driver || l.ensuring) && (l.status === "working" || l.status === "waiting" || l.status === "starting"));
  if (behind || (busy && (mode === "queue" || a.provider === "acp" || l.quiet))) {
    l.queue.push(q);
    touch(uid);
    return { queued: true };
  }
  try {
    await deliver(uid, q, confirm);
  } catch (e) {
    if (!(e instanceof Refused)) fail(uid, e);
    throw e;
  }
  return { queued: false };
}
export function unqueue(uid: string, id: string) {
  const l = L(uid),
    q = l.queue.find((x) => x.id === id);
  l.queue = l.queue.filter((x) => x.id !== id);
  touch(uid);
  return q;
}
/** Stop works in every phase: a message still waiting for its agent to start is not sent. */
export async function interrupt(uid: string) {
  const l = L(uid);
  l.queue = [];
  l.stops++;
  if (l.status === "working" || l.status === "waiting") l.stopped = true;
  plan.drop(uid);
  for (const f of interrupted) f(uid);
  hush(l);
  await l.driver?.interrupt();
  touch(uid);
}
/** Pauses a working turn for sleep without wiping its queue, cancelling auto-continue, or permanently stopping team children. */
export async function pauseForSleep(uid: string) {
  const l = live.get(uid);
  if (!l) return;
  l.stops++;
  if (l.status === "working" || l.status === "starting") l.sleepPaused = true;
  await l.driver?.interrupt();
  touch(uid);
}
/** Steers a short sleep/countdown message into an actively running turn (Claude, Codex, Local). Never starts a new process. */
export async function steerForSleep(uid: string, text: string): Promise<boolean> {
  const r = rows.get(uid),
    l = live.get(uid),
    a = r && account(r.account);
  if (!r || !a || a.provider === "acp" || !l?.driver?.alive || l.status !== "working" || l.quiet) return false;
  const id = crypto.randomUUID();
  const c = l.tr?.upsert([{ k: "user", id, ts: now(), text }]) || [];
  l.info.updated = now();
  if (c.length) emit({ t: "items", uid, items: c });
  touch(uid);
  await l.driver.send(text, undefined, id);
  return true;
}
/** Takes the first message that waits, so that it can go through pass(). What waits behind it follows by itself when that turn is over. */
export function takeFirst(uid: string): Queued | undefined {
  const q = live.get(uid)?.queue.shift();
  if (q) touch(uid);
  return q;
}
/** It could not be sent: it waits again, in its old place. */
export function giveBack(uid: string, q: Queued) {
  L(uid).queue.unshift(q);
  touch(uid);
}
/** It is being summarized. */ export const isQuiet = (uid: string) => !!live.get(uid)?.quiet;
export const hasQueue = (uid: string) => !!live.get(uid)?.queue.length;
export const canCompact = (uid: string) => !!live.get(uid)?.driver?.compact && !!live.get(uid)?.driver?.alive;
export const hasDriver = (uid: string) => !!live.get(uid)?.driver?.alive;
export const timersOf = (uid: string): { id: string; at?: number; cron?: string; job?: string; set?: number; text: string }[] => {
  const raw = rows.get(uid)?.timers;
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
};
export function stopKeepAwake() {
  if (caf) {
    caf();
    caf = null;
  }
}
/** The card of a safety check that waits for the owner. */
const flagOf = (l: Live) => [...l.pending, ...l.own.map((o) => o.p)].find((p) => p.flag);
/**
 * The owner writes anew what a safety check has stopped. As long as that is part of the conversation, everything after it is stopped as well,
 * so it is taken out: the message, or the last step with what came back. "typed": the new message is there already, and the old one stays in
 * sight, because its words are nowhere else.
 */
async function rewrite(uid: string, l: Live, p: Pending, typed = false): Promise<Words> {
  const { step, alone } = p.flag!,
    message = !step && !alone,
    had = l.tr?.items.slice() || [],
    mine = had.filter((x) => x.k === "user"),
    own = l.own.find((o) => o.p === p);
  l.stopped = true; // it ends here because the owner wants it to
  if (own) own.done({ choice: "rewrite" });
  else if (l.driver) {
    const over = new Promise<void>((ok) => {
      const f = (u: string) => {
        if (u !== uid) return;
        turnEnded.delete(f);
        clearTimeout(t);
        ok();
      };
      const t = setTimeout(() => f(uid), 6000);
      turnEnded.add(f);
    });
    await l.driver.answer(p.id, { choice: "rewrite" });
    await over;
  }
  l.stopped = false;
  // A message that was stopped is left out by Claude Code itself from the next one on. That has to do where nothing came before it, and where
  // a command or a timer would end with the process. A private conversation is not stored, so nothing else can be done there.
  let words = message ? mine.slice(-1) : [];
  if (!privSet.has(uid) && !(message && (typed || mine.length < 2 || l.bg > 0 || hasTimer(uid))))
    try {
      await retire(l); // now everything is on the disk
      brought.delete(uid);
      const tr = await transcript(uid, true),
        to = tr instanceof ClaudeTranscript && tr.path ? await beforeStop(tr.path) : null;
      if (to) {
        words = mine.filter((x) => to.words.includes(x.id));
        await cutAfter(uid, to.at);
      }
    } catch (e) {
      log("rewrite", e as Error); // then it is asked once more with the next message; the owner's words come back in any case
    }
  touch(uid);
  const given = words.map((x) => l.sent?.find((q) => q.id === x.id) ?? stored(x)),
    images = given.flatMap((q) => q.images || []);
  return {
    text:
      given
        .map((q) => q.text)
        .filter(Boolean)
        .join("\n\n") || without(step),
    images: images.length ? images : undefined,
  };
}
/** The same from the transcript, after Baton has been started again. Files that were attached are named in the text, and pictures become files. */
function stored(x: Item): Pick<Queued, "text" | "images"> {
  if (x.k !== "user") return { text: "" };
  const images = (x.images || []).flatMap((i): Img[] => {
    const b = i.path?.startsWith("/blob/") ? blobs.get(i.path.slice(6)) : undefined;
    if (!b) return [];
    const name = `${Date.now().toString(36)}-${rid(8)}.${b.mime.split("/")[1] || "png"}`,
      path = join(ensureDir(join(DATA, "attachments")), name);
    writeFileSync(path, Buffer.from(b.data, "base64"), { mode: 0o600 });
    return [{ mime: b.mime, path, name: i.name || "Picture" }];
  });
  return { text: x.text.replace(/^\[Baton: [^\]]+\]\s+/, ""), images };
}
export async function answer(uid: string, id: string, a: Answer, confirm?: string[]): Promise<Words | void> {
  const l = L(uid),
    own = l.own.find((x) => x.p.id === id),
    flag = flagOf(l);
  if (!l.driver && !own) throw new Error("The agent is no longer running");
  if (flag?.id === id && a.choice !== "switch") return rewrite(uid, l, flag);
  if (a.choice !== "deny") {
    // Going on uses quota. Asked here, because otherwise the approved step would be stopped in the middle.
    const ask = askReserve(rows.get(uid).account, flag?.flag?.to || l.info.model, confirm);
    if (ask.length) throw new Refused({ ok: false, confirm: ask });
  }
  own ? own.done(a) : await l.driver!.answer(id, a);
  // Kept as the owner's choice. Otherwise the session would wake up with the first model, and be stopped at the same place.
  if (flag?.id === id && flag.flag?.to) setConf(uid, { model: flag.flag.to });
  touch(uid);
}
export async function configure(uid: string, c: { model?: string; effort?: string; access?: Access; confirm?: string[] }) {
  const r = rows.get(uid),
    l = L(uid);
  if (c.model) {
    const v = check({
      account: r.account,
      cwd: r.cwd,
      model: actual(account(r.account)!, c.model),
      confirm: [...(c.confirm || []), `folder:${r.account}|${r.cwd}`],
    });
    if (!v.ok) throw new Refused(v);
  }
  const { confirm, ...k } = c;
  if (privSet.has(uid)) delete k.access;
  if (k.access && conf(uid).place) k.access = away.cap(placeOf(conf(uid).place), k.access);
  setConf(uid, k);
  Object.assign(l.info, k);
  touch(uid);
  if (l.driver?.alive && !(await l.driver.configure(k))) {
    if (privSet.has(uid))
      throw Object.assign(new Error("This setting cannot be changed while a private session is running."), { expected: true });
    if (l.status === "working" || l.status === "waiting") note(uid, "info", "The new setting applies after this turn.");
    const d = l.driver;
    if (l.status === "idle") await retire(l);
    else {
      const off = (u: string) => {
        if (u !== uid) return;
        turnEnded.delete(off);
        if (l.driver === d) retire(l);
      };
      turnEnded.add(off);
    }
    touch(uid);
  }
}
/** Ends the process; the conversation stays and resumes with the next message. */
export async function release(uid: string) {
  noPriv(uid, "Private sessions stay awake until you end and wipe them");
  const l = live.get(uid);
  if (!l?.driver) return void (await l?.closing); // one that is ending already may still write
  const p = retire(l);
  l.status = "idle";
  l.text = undefined;
  touch(uid);
  await p;
}
/** Headless agents skip their own trust dialog, so Baton asks once per folder. Earlier work by the owner in the folder counts as trust. */
function trusted(cwd: string) {
  if (within(cwd, join(DATA, "worktrees")) || within(cwd, IDEAS) || within(cwd, FILMS) || within(cwd, PRIVATE)) return true;
  for (let d = cwd; d.length > 1 && d !== HOME; d = dirname(d)) {
    if (prefs.policyOk["trust:" + d]) return true;
    for (const r of rows.values()) if (!AUTOMATED.has(r.origin) && !conf(r.uid).place && (r.cwd === d || real(r.cwd) === d)) return true;
  }
  return false;
}
/** Folders in which only automations have worked are not trusted yet. A yes is remembered. */
function trustAsk(cwd: string, confirm: string[] = []): NonNullable<Verdict["confirm"]> {
  const key = `trust:${cwd}`;
  if (trusted(cwd)) return [];
  if (confirm.includes(key)) {
    setPrefs({ policyOk: { ...prefs.policyOk, [key]: true } });
    return [];
  }
  return [
    {
      key,
      title: `Do you trust the files in ${tilde(cwd)}?`,
      text: "No agent has worked here before. Agents read this folder's instructions and settings, and those can run commands without asking.",
    },
  ];
}
const reals = new Map<string, string>();
const real = (p: string) => {
  let x = reals.get(p);
  if (x === undefined) {
    try {
      x = realpathSync(p);
    } catch {
      x = p;
    }
    reals.set(p, x);
  }
  return x;
};
/** A folder with its machine, for the rules about folders: the same path on two machines is not the same place. */
const seat = (cwd: string, place?: string) => (place ? `${place}:${cwd}` : cwd);
let launching = 0;
/** Work in progress in any phase. The core must not end while this is above zero. */ export const active = () =>
  working().length + launching + timed().length + holding() + paints();
interface Extra {
  resume?: string;
  fork?: boolean;
  at?: string;
  accountSwitch?: boolean;
  implied?: boolean;
}
export async function start(spec: StartSpec, extra: Extra = {}): Promise<string> {
  launching++;
  try {
    return await begin1(spec, extra);
  } finally {
    launching--;
  }
}
/** What the owner has to be asked before this may start. Throws when it is refused outright. */
export function questions(
  spec: Pick<StartSpec, "account" | "cwd" | "model" | "confirm" | "prompt" | "place" | "private">,
): NonNullable<Verdict["confirm"]> {
  const a = account(spec.account);
  if (!a) throw new Error("Unknown account");
  if (spec.private) {
    if (spec.place) throw Object.assign(new Error("Private sessions run on this Mac only."), { expected: true });
    const m = spec.model || prefs.defaults[a.id]?.model,
      v = check({ ...spec, cwd: PRIVATE, model: actual(a, m), private: true });
    if (!v.ok && !v.confirm) throw new Refused(v);
    const unknown = !!a.metered?.length && !effective(a, m) && !prefs.allowMetered && !spec.confirm?.includes("metered:?");
    return [
      ...(v.confirm || []),
      ...(unknown
        ? [
            {
              key: "metered:?",
              title: "This may bill per token",
              text: `${a.label} has not said yet which model it starts with, and some of its models use a paid API key. Choose a model, or go on.`,
            },
          ]
        : []),
      ...(spec.prompt.trim() ? askReserve(a.id, m, spec.confirm) : []),
    ];
  }
  if (spec.place) {
    if (a.provider !== "claude") throw new Error(`${a.label} works on this Mac only. On another machine choose a Claude account.`);
    if (!away.takes(placeOf(spec.place))) throw new Error("Agents cannot work on this machine");
  } else {
    const why = heldBy(expand(spec.cwd)) || gone(expand(spec.cwd));
    if (why) throw new Error(why);
    if (!existsSync(expand(spec.cwd))) throw new Error(`Folder not found: ${tilde(expand(spec.cwd))}`);
  }
  const cwd = spec.place ? seat(spec.cwd, spec.place) : realpathSync(expand(spec.cwd)),
    m = spec.model || prefs.defaults[a.id]?.model,
    v = check({ ...spec, cwd, model: actual(a, m) });
  if (!v.ok && !v.confirm) throw new Refused(v);
  // Which model it would take by itself is not known yet, and some of them cost money.
  const unknown = !!a.metered?.length && !effective(a, m) && !prefs.allowMetered && !spec.confirm?.includes("metered:?");
  return [
    ...(v.confirm || []),
    ...(unknown
      ? [
          {
            key: "metered:?",
            title: "This may bill per token",
            text: `${a.label} has not said yet which model it starts with, and some of its models use a paid API key. Choose a model, or go on.`,
          },
        ]
      : []),
    ...(spec.prompt.trim() ? askReserve(a.id, m, spec.confirm) : []), // without a message nothing is used
    ...(trusted(cwd) || spec.confirm?.includes(`trust:${cwd}`) ? [] : trustAsk(cwd)),
  ];
}
/** Remembers what the owner has said yes to: only folders that this very request has asked about, whatever else a client sends along. */
export function keepYes(spec: Parameters<typeof questions>[0]) {
  if (!spec.confirm?.some((k) => /^(folder|trust):/.test(k))) return;
  const asked = new Set(questions({ ...spec, prompt: "", confirm: [] }).map((q) => q.key));
  for (const k of spec.confirm)
    if (/^(folder|trust):/.test(k) && asked.has(k)) setPrefs({ policyOk: { ...prefs.policyOk, [k.replace(/^folder:/, "")]: true } });
}
async function begin1(spec: StartSpec, extra: Extra): Promise<string> {
  const isPriv = !!spec.private;
  if (isPriv && (spec.place || spec.worktree || spec.idea || spec.lead || extra.resume || extra.fork))
    throw Object.assign(new Error("Not available in a private session"), { expected: true });
  // The name that the machine itself gives to the folder; closed ones are refused here.
  if (spec.place) spec = { ...spec, cwd: await away.folder(placeOf(spec.place), spec.cwd), worktree: undefined };
  if (spec.place && spec.readOnly) throw new Error("Reviews and comparisons run on this Mac only");
  const need = questions(spec),
    a = account(spec.account)!;
  let cwd = isPriv ? "" : spec.place ? spec.cwd : realpathSync(expand(spec.cwd));
  if (need.length) throw new Refused({ ok: false, confirm: need });
  if (!extra.implied && !isPriv) keepYes(spec);
  if (spec.worktree) cwd = await worktree(cwd, spec.title || spec.prompt);
  const d = prefs.defaults[a.id] || {},
    model = spec.model || d.model,
    effort = spec.effort || d.effort,
    level = isPriv ? "ask" : spec.access || d.access || "ask",
    access = isPriv ? "ask" : spec.place ? away.cap(placeOf(spec.place), level) : level,
    title = isPriv ? (a.id === LOCAL ? "Private · Local" : "Private session") : spec.title || oneLine(spec.prompt, 90) || "New session";
  const c: Conf = {
    baton: true,
    model,
    effort,
    access,
    addDirs: isPriv ? undefined : spec.addDirs,
    title: isPriv ? undefined : spec.title,
    accountSwitch: isPriv ? undefined : extra.accountSwitch,
    readOnly: isPriv ? undefined : spec.readOnly,
    place: isPriv ? undefined : spec.place,
    lead: isPriv ? undefined : spec.lead,
    nick: isPriv ? undefined : spec.nick,
    idea: isPriv ? undefined : spec.idea,
    ideas: isPriv ? undefined : spec.ideas,
    ...(isPriv ? { liveOnce: true } : {}),
    ...(a.provider === "claude" && !isPriv && extra.fork && extra.resume
      ? { pendingFork: { resume: extra.resume, ...(extra.at ? { at: extra.at } : {}) } }
      : {}),
  };
  let uid: string;
  if (a.provider === "claude") {
    const id = crypto.randomUUID();
    uid = `${a.id}:${id}`;
    if (isPriv) cwd = priv.open(uid, a.id).cwd;
    putRow(uid, a, id, { cwd, title, first: isPriv ? "" : spec.prompt, model }, isPriv);
    setConf(uid, c);
    L(uid).tr = new ClaudeTranscript("");
    try {
      await launch(uid, a, {
        cwd,
        newId: isPriv ? undefined : id,
        resume: extra.resume,
        fork: extra.fork,
        at: extra.at,
        model,
        effort,
        access,
        addDirs: isPriv ? undefined : spec.addDirs,
        accountSwitch: extra.accountSwitch,
        title: isPriv ? undefined : spec.title,
        readOnly: isPriv ? undefined : spec.readOnly,
        private: isPriv || undefined,
      });
    } catch (e) {
      drop(uid);
      if (isPriv) await priv.wipe(uid);
      if (spec.worktree) await unmake(cwd);
      throw e;
    }
  } else {
    // the agent chooses the id
    const tmp = `${a.id}:new-${crypto.randomUUID()}`;
    if (isPriv) cwd = priv.open(tmp, a.id).cwd;
    putRow(tmp, a, "", { cwd, title, first: isPriv ? "" : spec.prompt, model }, isPriv);
    setConf(tmp, c); // its tools are looked up before it has its real name
    const l = L(tmp);
    l.tr = new Transcript();
    let native = "";
    const s = sink(tmp),
      info = s.info;
    s.info = (p) => {
      if (p.nativeId) native = p.nativeId;
      info(p);
    };
    const pass = isPriv || spec.readOnly ? undefined : passes.issue(a.id, tmp);
    const opts = {
      account: a,
      pass,
      cwd,
      model,
      effort,
      access,
      resume: extra.resume,
      fork: extra.fork,
      at: extra.at,
      addDirs: isPriv ? undefined : spec.addDirs,
      readOnly: isPriv ? undefined : spec.readOnly,
      private: isPriv || undefined,
      guard: (tool: string, input: any) => guard(uid ?? tmp, cwd, tool, input),
      title: isPriv ? undefined : spec.title,
      transcript: l.tr,
      sink: new Proxy(s, { get: (_t, k) => (cur as any)[k] }),
    };
    let cur: Sink = s;
    const drv = driverOf(a, opts);
    try {
      // Known as starting: whoever counts agents, or wants to remove the folder, has to see it.
      l.status = "starting";
      await (l.starting = drv.start());
    } catch (e) {
      drop(tmp);
      if (isPriv) await priv.wipe(tmp);
      passes.end(tmp);
      drv.close().catch(() => {});
      if (spec.worktree) await unmake(cwd);
      throw e;
    }
    uid = `${a.id}:${native}`;
    if (isPriv) {
      priv.move(tmp, uid);
      priv.track(uid, { nativeId: native, pid: drv.pid });
    }
    if (pass) pass.uid = uid;
    const li = l.info;
    drop(tmp);
    putRow(uid, a, native, { cwd, title, first: isPriv ? "" : spec.prompt, model }, isPriv);
    setConf(uid, c);
    const n = L(uid);
    n.driver = drv;
    n.info = li;
    // Same transcript object, typed for this provider, so later syncs reconcile with stored history.
    n.tr = makeTranscript(uid);
    n.tr.upsert(l.tr.items);
    if (n.tr instanceof OpenCodeTranscript) n.tr.hold = true;
    if (n.tr instanceof AcpTranscript) n.tr.mark(now());
    (opts as any).transcript = n.tr;
    cur = sink(uid);
  }
  if (spec.prompt.trim() || spec.images?.length)
    deliver(uid, { id: crypto.randomUUID(), text: spec.prompt, images: spec.images }).catch((e) => fail(uid, e));
  if (!isPriv && !spec.title && spec.prompt.trim()) for (const f of began) f(uid, spec.prompt);
  touch(uid);
  return uid;
}
function drop(uid: string) {
  if (!privSet.has(uid)) {
    db.query("DELETE FROM sessions WHERE uid=?").run(uid);
    db.query("DELETE FROM meta WHERE uid=?").run(uid);
  }
  privSet.delete(uid);
  rows.delete(uid);
  meta.delete(uid);
  live.delete(uid);
  emit({ t: "gone", uid });
}
/** Ends one private session, kills its agent and picture jobs, and wipes every local trace. */
export async function endPrivate(uid: string): Promise<boolean> {
  if (!privSet.has(uid)) return false;
  const l = live.get(uid),
    root = priv.rootOf(uid);
  if (l) {
    if (l.privGrace) {
      clearTimeout(l.privGrace);
      l.privGrace = undefined;
    }
    l.queue = [];
    l.stops++;
    l.stopped = true;
    hush(l);
  }
  await haltPictures(uid).catch((e) => log("private pictures", e as Error));
  if (l) await retire(l);
  for (const it of l?.tr?.items || []) {
    const imgs = it.k === "user" || it.k === "tool" ? it.images : undefined;
    for (const im of imgs || []) if (im.path?.startsWith("/blob/")) blobs.drop(im.path.slice(6));
  }
  if (root) unshow(root);
  await priv.wipe(uid);
  // Keep in erased so delayed listings from ACP/Codex cannot re-index this session into baton.db.
  erased.set(uid, now());
  ext.delete(uid);
  shells.delete(uid);
  drop(uid);
  return true;
}
export async function endAllPrivate() {
  await Promise.allSettled([...privSet].map((u) => endPrivate(u)));
}
/** Sessions that the owner has deleted a moment ago. A list that their agent's program has begun before that still names them. */
const erased = new Map<string, number>(),
  LATE = 600_000;
export const metaOf = (uid: string): Meta | undefined => meta.get(uid);
/** Takes a session out of everything that Baton knows, except what it has used. Where it was stored is the business of bin.ts. */
export function erase(uid: string) {
  erased.set(uid, now());
  fts.clear(uid);
  keepUse(uid);
  stretches.erase(uid);
  ext.delete(uid);
  shells.delete(uid);
  drop(uid);
}
/** It is stored again where it was. What Baton knew about it comes first, so that it shows up as it was. */
export function revive(uid: string, m?: Meta) {
  erased.delete(uid);
  if (m) setMeta(uid, m);
}
/** What the owner has said yes to for this session: its account in its folder. Trust in a folder is not a matter of the session: where only
 * automations have worked, going on is the first time that somebody has to say yes to it. */
export const known = (uid: string) => {
  const r = rows.get(uid);
  return [`folder:${r.account}|${seat(r.cwd, conf(uid).place)}`];
};
/** Its own timers would only wake up the old agent. They end with its process; the new session knows of them from its first message. */
const settle = (uid: string) => {
  if (hasTimer(uid) && !live.get(uid)?.bg) release(uid).catch(() => {});
};
/**
 * Its work goes on in another session together with that of others (merge.ts). What waits for it waits there, and it goes to the archive, with
 * its agents, unless something still runs in it. Nothing of it is deleted; a word of the owner brings it back.
 */
export function absorb(old: string, nu: string) {
  const l = live.get(old),
    c = conf(old),
    m = meta.get(old);
  setConf(old, { next: nu, from: undefined, inView: undefined });
  if (c.from && !conf(nu).from) setConf(nu, { from: c.from });
  if (c.inView) setConf(nu, { inView: true });
  for (const f of succeeded) f(old, nu);
  if (l?.queue.length) {
    L(nu).queue.push(...l.queue);
    l.queue = [];
  }
  if (m?.pinned) setMeta(nu, { pinned: 1 });
  if (l?.bg) setMeta(old, { pinned: 0 });
  else {
    archive(old, true);
    for (const u of rows.keys()) if (u === old || conf(u).lead === old) settle(u);
  }
  touch(old);
  touch(nu);
}
/** Everything that belonged to a session belongs to its successor: what waits, its agents, its lead, its pin. The old one stays readable. */
export function succeed(old: string, nu: string) {
  const l = live.get(old),
    c = conf(old),
    m = meta.get(old);
  setConf(old, { next: nu, lead: undefined, nick: undefined, idea: undefined, from: undefined, ideas: undefined, inView: undefined });
  setConf(nu, { lead: c.lead, nick: c.nick, idea: c.idea, from: c.from, ideas: c.ideas, folder: c.folder, inView: c.inView });
  for (const f of succeeded) f(old, nu);
  if (l?.queue.length) {
    L(nu).queue.push(...l.queue);
    l.queue = [];
  }
  for (const u of rows.keys()) if (conf(u).lead === old) setConf(u, { lead: nu });
  if (m?.pinned) {
    setMeta(nu, { pinned: 1 });
    setMeta(old, { pinned: 0 });
  }
  setMeta(nu, { title: view(old)!.title, ...(m?.note ? { note: m.note } : {}) });
  setConf(nu, { named: c.named, nameAt: c.nameAt });
  // Two sessions of the same name would be a riddle. The old one is one click away from the new one, and nothing of it is deleted.
  if (!l?.bg) setMeta(old, { archived: 1 });
  settle(old);
  touch(old);
  touch(nu);
}
/** Continue in a copy; the original stays untouched. */
/** "at": where the copy ends (see DriverOpts); null: before everything, so it is a new session with the same settings. */
export async function branch(
  uid: string,
  prompt = "",
  over: Partial<StartSpec> = {},
  confirm: string[] = [],
  at?: string | null,
): Promise<string> {
  noPriv(uid);
  const r = rows.get(uid),
    c = conf(uid);
  if (!r) throw new Error("This session no longer exists");
  const s = view(uid)!,
    m = c.model || r.model || undefined;
  const n = await start(
    {
      account: r.account,
      cwd: r.cwd,
      prompt,
      model: m,
      effort: c.effort,
      access: c.access,
      title: `${s.title} (branch)`,
      readOnly: c.readOnly,
      place: c.place,
      addDirs: c.addDirs,
      // On the Mac the owner chose all this for the session itself; a phone passes its own, shorter list.
      confirm: [...known(uid), `metered:${m}`, ...confirm],
      ...over,
    },
    at === null ? { implied: true } : { resume: r.id, fork: true, implied: true, at: at ?? c.rewindAt },
  );
  nameAfter(uid, n, over.title || `${s.title} (branch)`);
  // The copy is as long as the original, and its first message costs as much. Where it ends earlier, nobody knows yet.
  const i = L(n).info;
  if (at === undefined && !c.rewindAt && !i.ctxUsed)
    Object.assign(i, { ctxUsed: s.ctxUsed, cachedAt: live.get(uid)?.info.cachedAt ?? r.cachedAt, ttl: r.ttl });
  return n;
}
/** Updates stored preview, counts and search index after an in-place rewind. */
function syncRewoundMeta(uid: string, before: Item[]) {
  const lastText = before.findLast((x) => x.k === "text"),
    preview = lastText && lastText.k === "text" ? clip(lastText.text.trim(), 400) : "",
    turns = before.reduce((n, x) => n + (x.k === "user" ? 1 : 0), 0),
    tools = before.reduce((n, x) => n + (x.k === "tool" ? 1 : 0), 0);
  db.transaction(() => {
    fts.clear(uid);
    for (const x of before) {
      if (x.k === "user" && x.text) fts.add(uid, x.id, "user", x.ts, x.text);
      else if (x.k === "text" && x.text) fts.add(uid, x.id, "assistant", x.ts, x.text);
    }
    db.query("UPDATE sessions SET preview=?,turns=?,tools=?,updated=? WHERE uid=?").run(preview, turns, tools, now(), uid);
  })();
  loadRow(uid);
}
/** Can this conversation rewind to before an earlier message? */
export const goesBack = (a?: Account) => a?.provider === "claude" || a?.provider === "codex";
/**
 * Rewinds a conversation in place to before one of the owner's messages, so that it can be written anew.
 * For Claude's very first message (no earlier point inside the same session ID), starts a fresh session with the same
 * settings and moves the old one to Baton's trash (Mac only).
 */
export async function backTo(
  uid: string,
  item: string,
  confirm: string[] = [],
  fromPhone = false,
): Promise<{ uid: string; text: string; replaced?: boolean; trashed?: string }> {
  noPriv(uid);
  const r = rows.get(uid),
    a = account(r?.account);
  if (!r || !a) throw new Error("This session no longer exists");
  if (!goesBack(a)) throw new Error(`${a.label} cannot go back in a conversation. Hand the work over with a written brief instead.`);
  if (working().some((l) => l.uid === uid)) throw new Error("Wait for the current turn to finish, or stop it first.");
  const x = ext.get(uid);
  if (x && alive(x.pid)) throw new Error("This session is open in another window. Take it over first.");
  const c = conf(uid),
    atPlace = seat(r.cwd, c.place),
    v = check({
      account: a.id,
      cwd: atPlace,
      model: actual(a, c.model || r.model),
      confirm: [...confirm, `folder:${a.id}|${atPlace}`],
    });
  if (!v.ok && !v.confirm) throw new Refused(v);
  if (!c.place && !existsSync(r.cwd)) throw new Error(gone(r.cwd) || "The folder of this session no longer exists");
  const need = [...(v.confirm || []), ...trustAsk(c.place ? atPlace : real(r.cwd), confirm)];
  if (need.length) throw new Refused({ ok: false, confirm: need });

  const t0 = await transcript(uid, true),
    l = t0.items,
    i = l.findIndex((x) => x.id === item),
    m = l[i];
  if (m?.k !== "user") throw new Error("This message is not in the conversation any more");
  const before = l.slice(0, i);

  if (a.provider === "codex") {
    await ensure(uid, confirm);
    const turnId = await codexClient(a).turnOf(r.id, item);
    if (!turnId)
      throw new Error("This message was sent while the agent was working, so nothing can be cut there. Choose the one before it.");
    await codexClient(a).revert(r.id, turnId);
    const lv = L(uid);
    if (lv.tr instanceof CodexTranscript) lv.tr.rewindTo(before);
    else if (lv.tr) {
      lv.tr.replace(before);
      lv.tr.moved = true;
    }
    lv.queue = [];
    lv.limit = undefined;
    syncRewoundMeta(uid, before);
    touch(uid);
    emit({ t: "reset", uid });
    return { uid, text: bare(m.text) };
  }

  // Claude Code: before the very first message there is no ancestor UUID inside the same session file.
  if (!before.some((x) => x.k === "user")) {
    if (fromPhone)
      throw Object.assign(
        new Error("Going back to the first message of a Claude session moves the old one to the trash, which can only be done on the Mac."),
        { expected: true },
      );
    const looked = await trash.look([uid]),
      no = looked.list[0]?.no;
    if (no) throw Object.assign(new Error(`This session ${no}.`), { expected: true });
    const oldMeta = meta.get(uid),
      oldTitle = oldMeta?.title || undefined,
      model = c.model || r.model || undefined;
    const n = await start(
      {
        account: r.account,
        cwd: r.cwd,
        prompt: "",
        model,
        effort: c.effort,
        access: c.access,
        title: oldTitle,
        readOnly: c.readOnly,
        place: c.place,
        addDirs: c.addDirs,
        confirm: [...known(uid), `metered:${model}`, ...confirm],
      },
      { implied: true },
    );
    setConf(n, {
      folder: c.folder,
      inView: c.inView,
      idea: c.idea,
      from: c.from,
      lead: c.lead,
      nick: c.nick,
      grants: c.grants,
    });
    if (oldMeta?.pinned || oldMeta?.note || oldTitle)
      setMeta(n, {
        ...(oldMeta?.pinned ? { pinned: 1 } : {}),
        ...(oldMeta?.note ? { note: oldMeta.note } : {}),
        ...(oldTitle ? { title: oldTitle } : {}),
      });
    const del = await trash.remove([uid]);
    if (del.gone !== 1) {
      await release(n).catch(() => {});
      drop(n);
      throw new Error(del.left[0]?.why || "Could not move the previous session to the trash");
    }
    touch(n);
    return { uid: n, text: bare(m.text), replaced: true, trashed: del.kept[0] };
  }

  // Claude Code message #2+: rewind in place under the same session ID.
  // A session that began in Baton a moment ago is not in the index yet, but its file is known.
  const file = r.path || (t0 instanceof ClaudeTranscript ? t0.path : "") || findClaude(a, r.id) || "",
    g = file ? await run(["/usr/bin/grep", "-m1", `"uuid":"${item.replace(/[^\w-]/g, "")}"`, file], { max: 60e6, timeout: 20_000 }) : null;
  let at: string | undefined;
  try {
    const rec = JSON.parse(g?.out || "null");
    at = (rec?.type === "user" && (rec.parentUuid || rec.logicalParentUuid)) || undefined;
  } catch {}
  if (!at) throw new Error("This message was sent while the agent was working, so nothing can be cut there. Choose the one before it.");
  L(uid).queue = [];
  await cutAfter(uid, at, before);
  return { uid, text: bare(m.text) };
}
/** What came after this record is no longer part of the conversation, and the next message goes on from there. "before": what is still shown. */
async function cutAfter(uid: string, at: string, before?: Item[]) {
  const lv = L(uid);
  if (lv.driver) await retire(lv);
  setConf(uid, { rewindAt: at, next: undefined });
  if (lv.tr instanceof ClaudeTranscript && before) lv.tr.rewindTo(at, before);
  else if (lv.tr instanceof ClaudeTranscript) before = await lv.tr.cutTo(at);
  else if (lv.tr) {
    lv.tr.replace(before || []);
    lv.tr.moved = true;
  }
  lv.limit = undefined;
  lv.status = "idle";
  lv.text = undefined;
  syncRewoundMeta(uid, before || []);
  touch(uid);
  emit({ t: "reset", uid });
}
/** Puts the files back as they were when a message was sent, as far as the agent's program has kept them. */
export async function rewindFiles(uid: string, item: string, dry: boolean) {
  noPriv(uid);
  const a = account(rows.get(uid)?.account);
  if (a?.provider !== "claude")
    return { can: false, why: "Only Claude Code keeps copies of the files it edits", files: [], add: 0, del: 0 };
  if (working().some((l) => l.uid === uid)) throw new Error("Wait for the current turn to finish, or stop it first.");
  const d = await ensure(uid);
  return d.rewind!(item, dry);
}
/** Stops the process that holds an external session (a Claude Code terminal), then continues here. */
export async function takeover(uid: string) {
  noPriv(uid);
  const x = ext.get(uid);
  if (!x) return;
  if (x.status === "working") throw new Error("The agent is still working in its terminal. Wait for the turn to end, or stop it there.");
  if (!alive(x.pid)) {
    ext.delete(uid);
    touch(uid);
    return;
  }
  process.kill(x.pid, "SIGTERM");
  for (let i = 0; i < 40 && alive(x.pid); i++) await sleep(150);
  if (alive(x.pid)) throw new Error("The terminal session did not close. Exit it there, then try again.");
  ext.delete(uid);
  setConf(uid, { baton: true });
  touch(uid);
}
export async function worktree(cwd: string, label: string): Promise<string> {
  const top = (await run(["git", ...WARY, "-C", cwd, "rev-parse", "--show-toplevel"])).out.trim();
  if (!top) throw new Error("A separate worktree needs a Git repository");
  const slug =
      oneLine(label, 32)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "task",
    id = `${slug}-${crypto.randomUUID().slice(0, 4)}`,
    dir = join(ensureDir(join(DATA, "worktrees")), `${top.split(sep).pop()}-${id}`);
  const r = await run(["git", ...WARY, "-C", top, "worktree", "add", "-b", `baton/${id}`, dir], { timeout: 60000 });
  if (r.code) throw new Error("Could not create a worktree: " + clip(r.err.trim(), 300));
  const at = async (d: string, ...a: string[]) => (await run(["git", ...WARY, "-C", d, ...a])).out.trim() || undefined;
  keep(dir.split(sep).pop()!, {
    repo: top,
    branch: `baton/${id}`,
    base: await at(dir, "rev-parse", "HEAD"),
    from: await at(top, "symbolic-ref", "-q", "--short", "HEAD"),
    at: now(),
  });
  // A folder that Git does not know is not in the copy. The agent still belongs there, and not one level up among other things.
  const sub = cwd.slice(top.length).replace(/^\//, "");
  return sub ? ensureDir(join(dir, sub)) : dir;
}
export async function contextDetail(uid: string) {
  const d = live.get(uid)?.driver;
  return d?.context ? d.context() : null;
}

// ---------------------------------------------------------------- capabilities per account
const caps = new Map<string, AccountCaps>(),
  /** As the agent's program says it. */ told = (id: string) => caps.get(id) || kv.get<AccountCaps>("caps:" + id),
  /** Without the models that this subscription does not include, although its program lists them. */
  included = (id: string, c: AccountCaps): AccountCaps => ({ ...c, models: c.models.filter((m) => !missing({ id }, m.id, says(m))) }),
  says = (m: AccountCaps["models"][number]) => `${m.name} ${m.desc || ""}`;
setListed(
  (id, model) =>
    told(id)
      ?.models.filter((m) => m.id === model)
      .map(says)[0],
);
export const capsOf = (id: string) => {
  const c = told(id);
  return c && included(id, c);
};
function saveCaps(id: string, c: AccountCaps) {
  if (!c.models?.length && id !== LOCAL) return; // an agent that did not answer; without model servers there really are none
  caps.set(id, c);
  kv.set("caps:" + id, c);
  emit({ t: "caps", account: id, caps: included(id, c) });
}
const probing = new Map<string, Promise<AccountCaps>>();
export function refreshCaps(id: string, maxAge = 12 * 3600_000): Promise<AccountCaps> {
  const have = capsOf(id);
  if (have && now() - have.at < maxAge) return Promise.resolve(have);
  const a = account(id)!;
  let p = probing.get(id);
  if (!p) {
    p = (async () => {
      await null;
      try {
        const c =
          a.provider === "claude"
            ? await probeClaude(a)
            : a.provider === "codex"
              ? await codexClient(a).caps()
              : a.provider === "local"
                ? localCaps()
                : await probeAcp(a, ensureDir(join(DATA, "probe")));
        if (c.models.length || a.provider === "local") saveCaps(id, c);
        if (c.signedIn !== undefined || c.error) heard(id, c.signedIn === false ? "Not signed in" : c.error);
        else if (a.provider === "acp" && c.models.length) heard(id);
        return included(id, c);
      } catch (e: any) {
        return { models: [], commands: [], access: [], at: now(), error: clip(String(e.message || e), 300) };
      } finally {
        probing.delete(id);
      }
    })();
    probing.set(id, p);
  }
  return p;
}

// ---------------------------------------------------------------- discovery
const claudes = () => accounts.filter((a) => a.provider === "claude" && a.installed && a.enabled);
export async function scanClaude(): Promise<number> {
  let n = 0;
  for (const a of claudes()) {
    const files = listFiles(a);
    for (const f of stale(files)) {
      try {
        const u = await indexFile(f);
        if (!u) continue;
        loadRow(u);
        touch(u);
        n++;
      } catch (e) {
        log("not indexed", (e as Error).message); // gone meanwhile, or unreadable: the next scan tries again
      }
    }
    for (const g of pruneMissing(files, [a.id])) {
      rows.delete(g);
      emit({ t: "gone", uid: g });
    }
  }
  return n;
}
const timers = new Map<string, Timer>();
function fileChanged(a: Account, root: string, name: string) {
  if (!name.endsWith(".jsonl") || !indexed) return; // before that, the scan at the end of the start picks it up
  const path = join(root, name),
    parts = name.split(sep),
    sub = parts.includes("subagents"),
    id = sub ? parts[1] : parts[1]?.slice(0, -6);
  if (!id) return;
  const uid = `${a.id}:${id}`;
  const l = live.get(uid);
  if (!sub && l?.tr && (l.watchers || l.driver)) {
    if (l.tr instanceof ClaudeTranscript && !l.tr.path) l.tr.path = path;
    clearTimeout(timers.get("t" + uid));
    timers.set(
      "t" + uid,
      setTimeout(() => transcript(uid).catch(() => {}), 40),
    );
  }
  if (timers.has(path)) return;
  timers.set(
    path,
    setTimeout(async () => {
      timers.delete(path);
      try {
        const s = statSync(path);
        await indexFile({ path, account: a, uid, sub, size: s.size, mtime: Math.round(s.mtimeMs) });
        loadRow(uid);
        touch(uid);
      } catch {}
    }, 900),
  );
}
/** Watches a folder of Claude Code. Before its first conversation there is none, so it is looked for until it is there. */
function follow(dir: string, begin: () => unknown) {
  if (existsSync(dir))
    try {
      begin();
      return;
    } catch (e) {
      return log("watch", dir, e as Error); // it is there and cannot be watched: that does not change by waiting
    }
  const t = setInterval(() => {
    if (!existsSync(dir)) return;
    clearInterval(t);
    follow(dir, begin);
    scanClaude().catch((e) => log("scan", dir, e as Error));
  }, 15_000);
}
/** Claude Code publishes one file per running session with its state. */
export async function readRegistry() {
  const seen = new Set<string>();
  for (const a of claudes()) {
    const dir = join(profileDir(a), "sessions");
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((f) => /^\d+\.json$/.test(f));
    } catch {}
    for (const f of names) {
      const j = readJson(join(dir, f));
      if (!j?.sessionId || !alive(j.pid)) continue;
      if (j.cwd && within(j.cwd, PRIVATE)) continue;
      const uid = `${a.id}:${j.sessionId}`;
      if (privSet.has(uid) || priv.isTrackedNative(a.id, j.sessionId)) continue;
      const own = live.get(uid)?.driver?.pid;
      if (closingPids.has(j.pid) || own === j.pid || [...live.values()].some((l) => l.driver?.pid === j.pid)) continue;
      seen.add(uid);
      const st: Status = j.status === "busy" || j.status === "shell" ? "working" : j.status === "waiting" ? "waiting" : "idle",
        old = ext.get(uid),
        n: Ext = {
          pid: j.pid,
          status: st,
          text: st === "waiting" ? `Waiting: ${j.waitingFor || "needs you"}` : j.status === "shell" ? "Background command" : undefined,
          name: j.name,
          since: j.statusUpdatedAt || j.updatedAt || now(),
          prompted: j.promptedAt || 0,
          kind: j.kind,
          tty: old?.tty,
        };
      if (!rows.has(uid)) {
        const p = findClaude(a, j.sessionId);
        if (p) {
          const s = statSync(p);
          await indexFile({ path: p, account: a, uid, sub: false, size: s.size, mtime: Math.round(s.mtimeMs) });
          loadRow(uid);
        }
      }
      ext.set(uid, n);
      if (!rows.has(uid)) continue;
      if (!old || old.status !== n.status || old.text !== n.text || old.name !== n.name) {
        touch(uid);
        if (old && n.status === "waiting" && prefs.notify.external)
          notify("needs", uid, n.text || "", { line: "waits for you in its terminal" });
        if (old?.status === "working" && n.status === "idle" && now() - old.since > 60_000) {
          setConf(uid, { doneAt: now() });
          if (prefs.notify.external) notify("done", uid, plain(rows.get(uid)?.preview || ""), { line: "finished in its terminal" });
          for (const f2 of turnEnded) f2(uid, {});
        }
        if (n.status === "working" && conf(uid).doneAt) markRead(uid);
      }
    }
  }
  for (const u of [...ext.keys()])
    if (!seen.has(u)) {
      ext.delete(u);
      touch(u);
    }
}
export async function ttyOf(uid: string) {
  const x = ext.get(uid);
  if (!x) return null;
  if (!x.tty) x.tty = (await run(["/bin/ps", "-o", "tty=", "-p", String(x.pid)])).out.trim();
  return x.tty && x.tty !== "??" ? "/dev/" + x.tty : null;
}

function upsertForeign(
  a: Account,
  x: {
    id: string;
    cwd: string;
    title: string;
    created: number;
    updated: number;
    model?: string;
    effort?: string;
    first?: string;
    preview?: string;
    path?: string;
    turns?: number;
    tools?: number;
    t?: number[];
    cost?: number | null;
    origin?: string;
    branch?: string;
  },
  st?: Status,
): boolean {
  if (within(x.cwd || "", QUIET) || within(x.cwd || "", PRIVATE)) return false; // a single question or private session, never indexed
  const uid = `${a.id}:${x.id}`,
    o = rows.get(uid),
    sig = `${x.updated}|${x.title}|${x.model}`;
  if (privSet.has(uid) || priv.isTrackedNative(a.id, x.id)) return false;
  if (!o && now() - (erased.get(uid) || 0) < LATE) return false;
  if (o) o.liveStatus = st;
  if (o?.sig === sig) return false;
  db.query(
    `INSERT INTO sessions(uid,account,id,cwd,title,titleRank,preview,firstPrompt,model,effort,created,updated,turns,tools,tokIn,tokOut,tokCacheR,tokCacheW,cost,origin,path,branch,sig) VALUES(?,?,?,?,?,2,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(uid) DO UPDATE SET cwd=excluded.cwd,title=excluded.title,titleRank=2,preview=CASE WHEN excluded.preview='' THEN preview ELSE excluded.preview END,firstPrompt=CASE WHEN excluded.firstPrompt='' THEN firstPrompt ELSE excluded.firstPrompt END,model=CASE WHEN excluded.model='' THEN model ELSE excluded.model END,effort=excluded.effort,updated=excluded.updated,turns=max(turns,excluded.turns),tools=max(tools,excluded.tools),tokIn=excluded.tokIn,tokOut=excluded.tokOut,tokCacheR=excluded.tokCacheR,tokCacheW=excluded.tokCacheW,cost=excluded.cost,path=excluded.path,sig=excluded.sig`,
  ).run(
    uid,
    a.id,
    x.id,
    x.cwd,
    x.title || oneLine(x.first || "", 90) || "Untitled",
    x.preview || "",
    x.first || "",
    x.model || "",
    x.effort || "",
    x.created,
    x.updated,
    x.turns || 0,
    x.tools || 0,
    x.t?.[0] || 0,
    x.t?.[1] || 0,
    x.t?.[2] || 0,
    x.t?.[3] || 0,
    x.cost ?? null,
    x.origin || "",
    x.path || "",
    x.branch || "",
    sig,
  );
  loadRow(uid);
  if (st) rows.get(uid).liveStatus = st;
  touch(uid);
  return true;
}
/** Sessions deleted in their own tool leave the list too. Only for complete lists, and never a session in use. */
function forget(a: Account, ids: Set<string>) {
  if (!ids.size) return;
  for (const [uid, r] of rows) {
    if (privSet.has(uid) || r.account !== a.id || !r.id || ids.has(r.id)) continue;
    const l = live.get(uid);
    if (l && (l.driver || l.ensuring || l.delivering || l.watchers)) continue;
    if (now() - r.updated < 120_000) continue;
    fts.clear(uid);
    db.query("DELETE FROM usage WHERE uid=? AND src NOT LIKE 'codex:%'").run(uid); // what Codex used goes with its files (codex-usage.ts)
    db.query("DELETE FROM sessions WHERE uid=?").run(uid);
    rows.delete(uid);
    live.delete(uid);
    emit({ t: "gone", uid });
  }
}
/** Conversations with local models are Baton's own files, so nothing but Baton changes them while it runs. */
export async function scanLocal() {
  const { changed, gone } = indexLocal(LOCAL);
  for (const uid of changed) {
    loadRow(uid);
    touch(uid);
  }
  for (const uid of gone) {
    rows.delete(uid);
    emit({ t: "gone", uid });
  }
}
let ocSince = 0,
  ocAt = 0,
  ocUsedAt = 0;
const ocRun = shared<void>();
/** Yields between sessions so the window never waits for it. */
export const scanOpenCode = (full = false) =>
  ocRun(async () => {
    const a = accounts.find((x) => x.history === "opencode-db" && x.enabled);
    if (!a) return;
    const s = ocStamp();
    if (!s || (s === ocAt && !full)) return;
    ocAt = s;
    let t0 = now();
    const breathe = async () => {
      if (now() - t0 > 25) {
        await sleep(1);
        t0 = now();
      }
    };
    if (!ocSince) ocSince = (db.query("SELECT max(updated) m FROM sessions WHERE account=?").get(a.id) as any)?.m || 0;
    let top = ocSince;
    for (const x of ocSessions(ocSince - 200_000)) {
      const m = x.model ? JSON.parse(x.model) : null,
        uid = `${a.id}:${x.id}`,
        busy = x.busy && (!x.idle || x.busy > x.idle) && now() - x.updated < 180_000,
        was = rows.get(uid)?.liveStatus;
      const ch = upsertForeign(
        a,
        {
          id: x.id,
          cwd: x.cwd,
          title: x.title,
          created: x.created,
          updated: x.updated,
          model: m ? `${m.providerID}/${m.id}` : "",
          effort: m?.variant,
          turns: x.turns,
          tools: x.tools,
          t: [x.tin, x.tout, x.tcr, x.tcw],
          cost: x.cost,
          origin: "",
        },
        busy ? "working" : undefined,
      );
      if (!!was !== !!busy) touch(uid);
      if (ch) {
        const t = ocTexts(x.id);
        db.transaction(() => {
          fts.clear(uid);
          for (const y of t) fts.add(uid, y.id, y.role, y.ts, y.text);
        })();
        const last = t.filter((y) => y.role === "assistant").at(-1);
        if (last) {
          db.query("UPDATE sessions SET preview=?,firstPrompt=? WHERE uid=?").run(
            clip(last.text, 400),
            clip(t.find((y) => y.role === "user")?.text || "", 1200),
            uid,
          );
          loadRow(uid);
        }
        if (live.get(uid)?.watchers) transcript(uid).catch(() => {});
      }
      top = Math.max(top, x.updated);
      await breathe();
    }
    ocSince = top;
    if (full || now() - ocUsedAt > 600_000) {
      const last = (db.query("SELECT max(day) d FROM usage WHERE src LIKE 'oc:%'").get() as any)?.d;
      const from = new Date(last ? last + "T00:00:00" : ocFirst());
      from.setHours(0, 0, 0, 0); // whole local days: a day is replaced as one piece, so it must never be split between two queries
      ocUsedAt = now();
      forget(a, new Set(ocIds()));
      const q = db.query(
        "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(src,day,model) DO UPDATE SET tin=excluded.tin,tout=excluded.tout,tcr=excluded.tcr,tcw=excluded.tcw,cost=excluded.cost,msgs=excluded.msgs",
      );
      while (ocFirst() && from.getTime() < now()) {
        const start = from.getTime();
        from.setDate(from.getDate() + 1); // also right on the days when the clock changes
        const u = ocUsage(start, from.getTime());
        db.transaction(() => {
          for (const r of u)
            if (r.model)
              q.run(
                "oc:" + r.uid,
                `${a.id}:${r.uid}`,
                r.day,
                r.model,
                r.tin || 0,
                r.tout || 0,
                r.tcr || 0,
                r.tcw || 0,
                r.cost ?? null,
                r.msgs,
              );
        })();
        await breathe();
      }
    }
  });
const listed = new Map<string, number>();
const mtime = (p: string) => {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return 0;
  }
};
/** Codex and Antigravity are asked through their own servers, and only when their stores changed. */
export async function scanServers(force = false) {
  for (const a of accounts) {
    if (!a.installed || !a.enabled) continue;
    try {
      if (a.provider === "codex") {
        const st = Math.max(
          mtime(expand("~/.codex/state_5.sqlite")),
          mtime(expand("~/.codex/state_5.sqlite-wal")),
          mtime(expand("~/.codex/session_index.jsonl")),
        );
        if (!force && listed.get(a.id) === st) continue;
        const c = codexClient(a);
        const all = await c.list();
        forget(a, new Set(all.map((t) => t.id)));
        for (const t of all) {
          const at = (t.recencyAt || t.updatedAt) * 1000,
            act = t.path && now() - mtime(t.path) < 15_000;
          const src = typeof t.source === "string" ? t.source : "";
          if (
            upsertForeign(
              a,
              {
                id: t.id,
                cwd: t.cwd,
                title: t.name || oneLine(t.preview || "", 90),
                first: t.preview,
                created: t.createdAt * 1000,
                updated: Math.max(at, t.updatedAt * 1000),
                model: t.model || "",
                effort: t.reasoningEffort || "",
                path: t.path || "",
                t: codexTokens(`${a.id}:${t.id}`),
                origin: src === "exec" ? "exec" : src === "cli" ? "cli" : "",
                branch: t.gitInfo?.branch,
              },
              act ? "working" : undefined,
            )
          )
            texts.push({ a, id: t.id });
        }
        listed.set(a.id, st);
      } else if (a.history === "acp") {
        const dir = a.bin === "agy" ? expand("~/.gemini/antigravity-cli/conversations") : "",
          st = dir ? mtime(dir) : 1;
        if (!force && listed.get(a.id) === st) continue;
        const all = await acpClient(a).list();
        if (all.length < 1500) forget(a, new Set(all.map((s) => s.sessionId)));
        for (const s of all) {
          if (privSet.has(`${a.id}:${s.sessionId}`) || priv.isTrackedNative(a.id, s.sessionId)) continue;
          const u = Date.parse(s.updatedAt) || now();
          upsertForeign(a, {
            id: s.sessionId,
            cwd: s.cwd || HOME,
            title: s.title,
            created: rows.get(`${a.id}:${s.sessionId}`)?.created || u,
            updated: u,
          });
        }
        listed.set(a.id, st);
        heard(a.id);
      }
    } catch (e) {
      // An agent that is signed out says so at every look. Once in the log is enough; the owner sees it on the Now page.
      if (!a.signedOut) log("scan", a.id, (e as Error).message);
      heard(a.id, (e as Error).message);
    }
  }
  await scanUsage();
  await drainTexts();
}
/** What Codex has used since the last look. */
export async function scanUsage() {
  for (const uid of await codexUsage()) {
    loadRow(uid);
    touch(uid);
  }
}
const texts: { a: Account; id: string }[] = [];
let draining = false;
async function drainTexts() {
  // Codex search text, one thread at a time
  if (draining) return;
  draining = true;
  try {
    while (texts.length) {
      const { a, id } = texts.shift()!,
        uid = `${a.id}:${id}`;
      let last = "",
        n = 0,
        tl = 0;
      fts.clear(uid);
      await codexClient(a).turns(id, (turns) =>
        db.transaction(() => {
          for (const t of turns)
            for (const i of t.items) {
              const at = (t.startedAt || 0) * 1000;
              if (i.type === "userMessage") {
                n++;
                fts.add(uid, i.clientId || i.id, "user", at, i.content.map((c: any) => c.text || "").join(" "));
              } else if (i.type === "agentMessage") {
                last = i.text || last;
                fts.add(uid, i.id, "assistant", at, i.text || "");
              } else if (/commandExecution|fileChange|mcpToolCall/.test(i.type)) tl++;
            }
        })(),
      );
      db.query("UPDATE sessions SET preview=?,turns=?,tools=? WHERE uid=?").run(clip(last, 400), n, tl, uid);
      loadRow(uid);
      touch(uid);
      await sleep(30);
    }
  } catch (e) {
    log("codex texts", (e as Error).message);
  } finally {
    draining = false;
  }
}

// ---------------------------------------------------------------- housekeeping
/** Ends what keeps the computer awake, while something does. */
let caf: (() => void) | null = null;
export const working = () =>
  [...live.values()].filter(
    (l) => l.delivering > 0 || !!l.starting || !!l.ensuring || (l.driver && (l.status === "working" || l.status === "waiting" || l.bg > 0)),
  );
/** Agents that wait for a timer of their own. The timer lives in their process, so that must neither sleep nor end. */
export const timed = () => [...live.values()].filter((l) => l.driver && hasTimer(l.uid));
const hasTimer = (uid: string) => {
  const t = rows.get(uid)?.timers;
  return !!t && due(JSON.parse(t), now()).length > 0;
};
/** How an account signs in has changed, and what runs was started the other way. Idle agents end, and their next message starts them the new way. */
export async function renew(id: string) {
  const l = [...live.values()].filter((x) => x.driver && rows.get(x.uid)?.account === id),
    busy = [...working(), ...timed()];
  if (l.some((x) => busy.includes(x))) throw new Error(`${account(id)?.label} is working. Change this when it is done`);
  await Promise.all(l.map((x) => (privSet.has(x.uid) ? undefined : retire(x))));
  await Promise.allSettled([...codexClients(), ...acpClients()].filter((c) => c.account.id === id).map((c) => c.close()));
}
export function tick() {
  const t = now(),
    idle = prefs.hibernateMin * 60_000;
  for (const l of live.values()) {
    if (privSet.has(l.uid)) continue; // private sessions stay in memory until explicitly ended or Baton quits
    if (
      l.driver &&
      l.status === "idle" &&
      !l.pending.length &&
      !l.own.length &&
      l.bg === 0 &&
      idle &&
      t - l.used > idle &&
      !hasTimer(l.uid) &&
      !l.quiet &&
      !spare.keep(l.uid) &&
      !sleepHooks.holding() &&
      !(viewing(l.uid) && t - l.used < idle * 2)
    )
      release(l.uid).catch(() => {});
    if (l.tr && !l.driver && !l.ensuring && !l.delivering && !l.watchers && t - l.used > (l.tr.items.length > 800 ? 25_000 : 180_000)) {
      const big = l.tr.items.length > 800;
      l.tr = undefined;
      if (big) setTimeout(() => Bun.gc(true), 50);
    }
  }
  for (const c of codexClients()) if (c.alive && !c.active && c.idleFor > 120_000 && !texts.length) c.close();
  for (const c of acpClients()) if (c.alive && !c.active && c.idleFor > 120_000) c.close();
  stretches.keep((uid) => rows.has(uid));
  const busy = prefs.keepAwake && !sleepHooks.ready() && working().length > 0;
  if (busy && mayStayAwake()) caf ??= stayAwake();
  else if (caf) {
    caf();
    caf = null;
  }
}
export let indexed = false;
const selfCmd = (arg: string) =>
  /\bbun(\.exe)?$/.test(process.execPath) ? [process.execPath, "run", join(import.meta.dir, "main.ts"), arg] : [process.execPath, arg];
/** Runs in the child: everything heavy once, then exit. */
export async function indexOnce() {
  loadAll();
  await scanClaude();
  await scanOpenCode(true);
  await scanServers(true);
  await shutdown();
}
const step = async (name: string, f: () => Promise<unknown>) => {
  try {
    await f();
  } catch (e) {
    log("start:", name, e as Error);
  }
};
export async function begin() {
  loadAll();
  // Codex tells its limits while it works. The reserve depends on hearing them.
  for (const a of accounts) if (a.provider === "codex") codexClient(a).onLimits = (l) => limitSink(a.id, l);
  for (const [uid, q] of Object.entries(kv.get<Record<string, Queued[]>>("unsent") || {})) if (rows.has(uid)) L(uid).queue = q;
  kv.set("unsent", {});
  // Housekeeping first: it must run even if reading the history fails.
  setInterval(() => readRegistry().catch((e) => log("registry", e)), 4000);
  setInterval(() => indexed && scanOpenCode().catch((e) => log("opencode", e)), 5000);
  setInterval(() => indexed && scanClaude().catch((e) => log("scan", e)), 90_000);
  setInterval(tick, 20_000);
  stretches.tidy();
  tidyUploads();
  tidyFiles();
  setInterval(maybeLook, 1000);
  setInterval(() => indexed && scanServers().catch(() => {}), 60_000);
  if (!kv.get("since")) kv.set("since", now());
  for (const a of claudes()) {
    const root = join(profileDir(a), "projects"),
      reg = join(profileDir(a), "sessions");
    let t: Timer | null = null;
    follow(root, () => watch(root, { recursive: true }, (_e, f) => f && fileChanged(a, root, String(f))));
    follow(reg, () =>
      watch(reg, () => {
        t ??= setTimeout(() => {
          t = null;
          readRegistry().catch(() => {});
        }, 80);
      }),
    );
  }
  // A large backlog (first run, long absence) is indexed by a short-lived child, so this process stays small.
  const back = claudes()
      .flatMap((a) => stale(listFiles(a)))
      .reduce((n, f) => n + f.size, codexBehind()),
    foreign = accounts.some(
      (a) =>
        a.provider !== "claude" &&
        a.provider !== "local" &&
        a.installed &&
        a.enabled &&
        ![...rows.values()].some((r) => r.account === a.id),
    );
  if (back > 25_000_000 || foreign) {
    emit({ t: "indexing", on: true });
    const t = now();
    await step("registry", readRegistry);
    const c = await run(selfCmd("index"), { timeout: 240_000, env: { ...process.env, BATON_DATA: DATA } as any });
    if (c.code) log("index child", c.code, c.err);
    for (const r of db.query("SELECT uid FROM sessions").all() as any[]) {
      loadRow(r.uid);
      touch(r.uid);
    }
    log("backlog indexed", Math.round(back / 1e6) + " MB", now() - t + " ms");
  }
  await step("history", scanClaude);
  await step("local", scanLocal);
  await step("registry", readRegistry);
  indexed = true;
  emit({ t: "indexing", on: false });
  scanOpenCode().catch((e) => log("opencode", e));
  setTimeout(
    () =>
      scanServers().then(async () => {
        for (const a of accounts) if (a.installed && a.enabled) await refreshCaps(a.id).catch(() => {});
      }),
    300,
  );
}
export async function shutdown() {
  stretches.keep((uid) => rows.has(uid), true);
  // Wipe all private sessions before persisting any queues or closing shared clients.
  await endAllPrivate();
  // Messages that still waited behind a turn come back with the next start. They are shown, not sent.
  kv.set(
    "unsent",
    Object.fromEntries([...live.values()].filter((l) => l.queue.length && !privSet.has(l.uid)).map((l) => [l.uid, l.queue])),
  );
  await Promise.allSettled([...live.values()].map((l) => l.driver?.close()));
  await Promise.allSettled([...codexClients().map((c) => c.close()), ...acpClients().map((c) => c.close())]);
  caf?.();
}
/** Files a client may send: only what it uploaded. Private sessions take private uploads only, and never vice versa. */
export function uploads(list: unknown, isPriv = false): Img[] | undefined {
  if (!Array.isArray(list) || !list.length) return undefined;
  const dir = join(DATA, "attachments");
  return list.slice(0, 12).map((i: any) => {
    const path = String(i?.path || "");
    const ok = isPriv ? within(path, PRIVATE) && !path.includes("/../") : dirname(path) === dir;
    if (!ok || !existsSync(path)) throw new Error("An attached file is no longer available");
    return { mime: String(i.mime || "image/png"), path, name: i.name ? String(i.name).slice(0, 120) : undefined };
  });
}
/** Pictures sent to agents are kept, up to a gigabyte; then the oldest go. The conversations keep their own copies. */
export function tidyUploads(max = 1e9) {
  const dir = join(DATA, "attachments");
  if (!existsSync(dir)) return;
  const l = readdirSync(dir)
    .map((f) => ({ p: join(dir, f), s: statSync(join(dir, f)) }))
    .filter((x) => x.s.isFile())
    .sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
  let n = 0;
  for (const x of l) if ((n += x.s.size) > max) unlinkSync(x.p);
}
export async function saveUpload(name: string, mime: string, body: Response, isPriv = false): Promise<Img & { size: number }> {
  const dir = isPriv ? priv.stageDir() : ensureDir(join(DATA, "attachments")),
    ext2 = isPicture(mime) ? `.${mime.split("/")[1]}` : safeName(name).match(/\.[A-Za-z0-9]{1,15}$/)?.[0] || "",
    p = join(dir, `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}${ext2}`);
  writeFileSync(p, "", { mode: 0o600 });
  await Bun.write(p, body);
  return { mime, path: p, name: safeName(name), size: statSync(p).size };
}
/** A private local session with no text yet, ready for pictures on the PC or chatting. Never touches the database or local/*.jsonl. */
export function blankPrivate(): string {
  const id = crypto.randomUUID(),
    uid = `${LOCAL}:${id}`,
    a = account(LOCAL)!,
    { cwd } = priv.open(uid, LOCAL);
  putRow(uid, a, id, { cwd, title: "Private · Local", model: localCaps().defaultModel || "" }, true);
  L(uid).tr = new Transcript();
  setConf(uid, { baton: true, access: "ask" });
  touch(uid);
  return uid;
}
/** A session with local models in which nobody has said anything yet. A picture can begin one. */
export function blank(cwd: string, title: string): string {
  const dir = realpathSync(expand(cwd || "~"));
  if (!statSync(dir).isDirectory()) throw new Error(`Folder not found: ${tilde(dir)}`);
  const id = crypto.randomUUID(),
    uid = `${LOCAL}:${id}`;
  putLocal(id, { t: "session", v: 1, id, at: now(), cwd: dir, model: localCaps().defaultModel || "", title: oneLine(title, 90) });
  indexOneLocal(LOCAL, id);
  loadRow(uid);
  setConf(uid, { baton: true });
  touch(uid);
  return uid;
}
export function adopt(uid: string, c: Conf) {
  setConf(uid, { ...c, baton: true });
  if (c.title) setMeta(uid, { title: c.title });
}
export const rowOf = (uid: string) => rows.get(uid);
export const liveInfo = () =>
  [...live.values()].filter((l) => l.driver).map((l) => ({ uid: l.uid, pid: l.driver!.pid, status: l.status, idleMs: now() - l.used }));
