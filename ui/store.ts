import { batch, computed, signal } from "@preact/signals";
import { byExpiry, outlook } from "../core/advice.ts";
import { DOES, PATIENCE } from "../core/calls.ts";
import type { Picture } from "../core/pictures/kinds.ts";
import type { Connection } from "../core/connections/catalog.ts";
import type { Folder } from "../core/folders.ts";
import type { Pour, Sorter } from "../core/ideas.ts";
import type { Lease } from "../core/lease.ts";
import type { Machine } from "../core/machines/types.ts";
import type { Notice } from "../core/notices.ts";
import type { Prompt } from "../core/prompt.ts";
import type { Idea } from "../core/sorting.ts";
import { forMac } from "../core/wording.ts";
import type {
  Account,
  AccountCaps,
  Ensemble,
  HistoryState,
  Item,
  Link,
  Monitor,
  Prefs,
  Quota,
  Recap,
  Session,
  SleepState,
  SuggestState,
  Trigger,
  Verdict,
} from "../core/types.ts";

// ---------------------------------------------------------------- native shell
const mh = (window as any).webkit?.messageHandlers?.baton;
export const isNative = !!mh;
const waitingNative = new Map<number, (v: any) => void>();
let nn = 0;
export const native = (m: string, p: any = {}) => mh?.postMessage({ m, ...p });
export const nativeCall = <T>(m: string, p: any = {}): Promise<T | null> =>
  mh
    ? new Promise((ok) => {
        waitingNative.set(++nn, ok);
        mh.postMessage({ m, id: nn, ...p });
      })
    : Promise.resolve(null);

// ---------------------------------------------------------------- connection
export class RpcError extends Error {
  constructor(
    m: string,
    public verdict?: Verdict,
  ) {
    super(m);
  }
}
export const online = signal(false);
/** False on a phone that may only look. The core refuses anyway; this hides what would be refused. */
export const mayAct = signal(true);
/** The same interface on the owner's phone: smaller, and only with what remote.ts allows. */
export const isPhone = document.documentElement.classList.contains("phone");
let ws: WebSocket | null = null,
  n = 0,
  /** Failed connections in a row; 0 before the first one. */ tries = 0,
  greeted = false,
  run = "",
  gone: any = 0;
interface Wait {
  ok: (v: any) => void;
  no: (e: Error) => void;
  m: string;
  p: any;
  key?: string;
  at: number;
}
const waits = new Map<number, Wait>();
/** Calls that mean nothing a moment later, or that are made again anyway after a new connection. */
const MOMENT = /^(term|machineLogin|presence$|close$|boot$|open$)/;
const post = (id: number, w: Wait) => ws!.send(JSON.stringify({ id, m: w.m, p: w.p, key: w.key, age: w.key && Date.now() - w.at }));
/**
 * Calls wait while the connection is broken and are sent again afterwards. Those that do something carry a key, so they are done only
 * once, and they are given up after a while: an old instruction must not surprise anybody.
 */
export function rpc<T = any>(m: string, p: any = {}): Promise<T> {
  return new Promise((ok, no) => {
    if (!greeted && tries && MOMENT.test(m)) return no(new Error("Not connected"));
    const id = ++n,
      w: Wait = { ok, no, m, p, key: DOES.has(m) ? crypto.randomUUID() : undefined, at: Date.now() };
    waits.set(id, w);
    if (greeted) post(id, w);
    else if (tries) arm();
  });
}
const lost: (() => void)[] = [];
export const onLost = (f: () => void) => lost.push(f);
const giveUp = (which: (w: Wait) => boolean, why: (w: Wait) => string) => {
  for (const [id, w] of waits)
    if (which(w)) {
      waits.delete(id);
      w.no(new Error(why(w)));
    }
};
const UNSURE = "Check whether this arrived.",
  tired = (w: Wait) => (w.key ? `No connection. ${UNSURE}` : "No connection to Baton");
/** While the connection is broken nothing waits longer than this, however long the break lasts. */
const arm = () => {
  gone ||= setTimeout(() => {
    gone = 0;
    giveUp((w) => Date.now() - w.at > 44_000, tired);
    if (waits.size) arm();
  }, 45_000);
};
/** Another start of the core knows nothing of what was in flight. What was reported as failed is never sent later. */
function greet(r: { run: string }) {
  if (run && r.run !== run)
    giveUp(
      (w) => !!w.key,
      () => `Baton was restarted. ${UNSURE}`,
    );
  giveUp((w) => Date.now() - w.at > PATIENCE, tired); // timers stand still while a phone sleeps
  run = r.run;
  greeted = true;
  clearTimeout(gone);
  gone = 0;
  for (const [id, w] of waits) post(id, w);
}
export function connect() {
  clearTimeout(timer);
  const before = ws;
  ws = null;
  before?.close();
  greeted = false;
  const me = (ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`));
  me.onopen = () => me.send(JSON.stringify({ id: -1, m: "hello", p: { kind: "ui" } }));
  me.onmessage = async (e) => {
    if (ws !== me) return;
    const d = JSON.parse(e.data);
    if (d.t) return event(d);
    if (d.id === -1) {
      if (!d.r) return me.close();
      greet(d.r);
      try {
        await load();
      } catch {
        return me.close(); // half a start is no start: try again
      }
      if (ws !== me) return;
      tries = 0;
      online.value = true;
      for (const u of shownNow()) openSession(u, true);
      presence();
      return;
    }
    const w = waits.get(d.id);
    if (!w) return;
    waits.delete(d.id);
    d.e ? w.no(new RpcError(d.e, d.v)) : w.ok(d.r);
  };
  me.onclose = (e) => {
    if (ws !== me) return;
    const was = greeted;
    ws = null;
    greeted = false;
    online.value = false;
    tries++;
    giveUp(
      (w) => MOMENT.test(w.m),
      () => "Connection lost",
    );
    arm();
    if (was) lost.forEach((f) => f());
    native("offline");
    if (e.code === 4001) return onRemoved();
    if (e.code === 4002) return; // open in too many places; coming back to this one connects again
    // A refused connection has no reason a page could read. After some tries the phone asks whether it still belongs.
    if (tries === 5) onDoubt();
    timer = setTimeout(connect, Math.min(4000, 300 * 2 ** tries));
  };
}
let timer: any = 0,
  onRemoved = () => {},
  onDoubt = () => {};
/** For the phone: it was removed on the Mac, or it cannot get in and should ask why. */
export const whenRemoved = (removed: () => void, doubt: () => void) => {
  onRemoved = removed;
  onDoubt = doubt;
};
/** A phone that comes back from the background has a dead connection that still looks open. */
export async function wake() {
  const me = ws;
  if (!me || me.readyState > 1 || !greeted) {
    tries = Math.min(tries, 1);
    return connect();
  }
  let there = false;
  const id = ++n;
  waits.set(id, { ok: () => (there = true), no: () => {}, m: "close", p: {}, at: Date.now() });
  me.send(JSON.stringify({ id, m: "hello", p: {} }));
  for (let i = 0; i < 25 && !there && ws === me; i++) await new Promise((r) => setTimeout(r, 100));
  if (!there && ws === me) connect();
}

// ---------------------------------------------------------------- state
export type View =
  | { v: "now" }
  | { v: "session"; uid: string; /** A second session next to it. */ beside?: string }
  | { v: "capacity" }
  | { v: "relay" }
  | { v: "ensemble"; id: string }
  | { v: "systems" }
  | { v: "machine"; id: string }
  | { v: "connections" }
  | { v: "connection"; id: string }
  | { v: "ideas" }
  | { v: "idea"; id: string; /** The conversation about it, on the screen as well. */ chat?: string }
  | { v: "insights" }
  | { v: "settings" }
  | { v: "sessions" };
export const sessions = signal<Map<string, Session>>(new Map()),
  accounts = signal<Account[]>([]),
  caps = signal<Record<string, AccountCaps | null>>({}),
  quotas = signal<Quota[]>([]),
  prefs = signal<Prefs | null>(null),
  links = signal<Link[]>([]),
  ensembles = signal<Ensemble[]>([]),
  triggers = signal<Trigger[]>([]),
  prompts = signal<Prompt[]>([]),
  /** The owner's folders in the list of sessions. */ folders = signal<Folder[]>([]),
  systems = signal<Monitor[]>([]),
  machines = signal<Machine[]>([]),
  connections = signal<Connection[]>([]),
  /** Who leads the owner's research programme; null where there is none. */ lease = signal<Lease | null>(null),
  /** Sleep / leaving preparation and wake-resume state (Mac only). */ sleep = signal<SleepState>({ phase: "awake", items: [] }),
  /** Unified History sweep progress & counts. */ historyState = signal<HistoryState>({
    running: false,
    done: 0,
    total: 0,
    count: 0,
    stale: 0,
  }),
  /** Suggestions ("Continue" + "Something new") state. */ suggestState = signal<SuggestState>({
    state: "idle",
    scope: "all",
    continue: [],
    fresh: [],
  }),
  /** From scripts and agents, until they are put away. */ messages = signal<Notice[]>([]),
  /** Ideas.tsx asks for them when they are needed first; from then on they follow the events. */ ideas = signal<Map<string, Idea>>(
    new Map(),
  ),
  pours = signal<Pour[]>([]),
  sorter = signal<Sorter>({}),
  /** Jobs whose end is reported. */ watches = signal<{ machine: string; id: string; name: string }[]>([]);
export const view = signal<View>({ v: "now" }),
  indexing = signal(false),
  home = signal(""),
  clock = signal(Date.now()),
  ready = signal(false),
  version = signal("");
export const slow = signal(Date.now()),
  phonesTick = signal(0);
setInterval(() => (clock.value = Date.now()), 1000);
setInterval(() => (slow.value = Date.now()), 15_000);
export const acc = (id: string) => accounts.value.find((a) => a.id === id);
export const quota = (id: string) => quotas.value.find((q) => q.account === id);
const every = computed(() =>
  [...sessions.value.values()]
    .filter((s) => !s.private && !s.archived && (s.origin !== "automated" || prefs.value?.showAutomated || s.status !== "idle" || s.pinned))
    .sort((a, b) => b.updated - a.updated),
);
/** The agents of every session that has some, the oldest first, also those in the archive. */
const teams = computed(() => {
  const m = new Map<string, Session[]>();
  for (const s of sessions.value.values()) if (s.lead) m.get(s.lead)?.push(s) ?? m.set(s.lead, [s]);
  for (const l of m.values()) l.sort((a, b) => a.created - b.created);
  return m;
});
/** All that have ever worked for this session. What they have used stays used when they are put away. */
export const everyAgent = (uid: string): Session[] => teams.value.get(uid) || [];
export const team = (uid: string): Session[] => everyAgent(uid).filter((s) => !s.archived);
export const isBusy = (s: Session) => s.status === "working" || s.status === "waiting" || s.status === "starting";
/** Sessions as the lists show them: agents that work for another one stand with it and not on their own, conversations about ideas there. */
export const list = computed(() => every.value.filter((s) => !s.idea && (!s.lead || !sessions.value.has(s.lead))));
export const needs = computed(() => every.value.filter((s) => s.status === "waiting"));
export const working = computed(() =>
  list.value.filter((s) => s.status === "working" || s.status === "starting" || (s.status === "idle" && team(s.uid).some(isBusy))),
);
export const unread = computed(() => list.value.filter((s) => s.unread && s.status !== "waiting" && s.status !== "working"));
/** New answers in conversations about ideas, and texts that no model could sort. */
export const ideaNews = computed(
  () =>
    every.value.filter((s) => s.idea && s.unread && s.status !== "working").length +
    pours.value.filter((p) => p.state === "waiting" && p.next === null).length,
);

/** The share of a window that agents leave to the owner. */
export const kept = (account: string, span: number) => {
  const r = prefs.value?.reserve[account];
  return r ? (span > 1000 ? r.week : r.five) : 0;
};
/** The subscription to use first: its week ends soonest. */
export const expiring = computed(
  () =>
    quotas.value
      .map((q) => ({
        account: q.account,
        verdict: "ok" as const,
        ...outlook(
          q,
          prefs.value?.defaults[q.account]?.model || caps.value[q.account]?.defaultModel || "",
          prefs.value?.reserve[q.account],
        ),
      }))
      .sort(byExpiry)
      .find((r) => r.state === "ok" && r.week != null)?.account,
);
/** What still waits. A schedule that repeats always does, so it counts only when something is wrong with it. */
export const armedCount = computed(
  () => triggers.value.filter((t) => (t.repeat ? !!t.fails : t.state === "armed" || t.state === "missed")).length,
);

async function load() {
  const b = await rpc("boot");
  batch(() => {
    sessions.value = new Map(b.sessions.map((s: Session) => [s.uid, s]));
    accounts.value = b.accounts;
    caps.value = b.caps;
    quotas.value = b.quotas;
    prefs.value = b.prefs;
    links.value = b.links;
    ensembles.value = b.ensembles;
    triggers.value = b.triggers;
    prompts.value = b.prompts;
    folders.value = b.folders || [];
    paints.value = !!b.paints;
    systems.value = b.systems;
    machines.value = b.machines;
    watches.value = b.watches;
    connections.value = b.connections || [];
    messages.value = b.notices || [];
    lease.value = b.lease || null;
    if (b.sleep) sleep.value = b.sleep;
    if (b.history) historyState.value = b.history;
    if (b.suggest) suggestState.value = b.suggest;
    indexing.value = b.indexing;
    home.value = b.home;
    version.value = b.version;
    ready.value = true;
  });
}
function event(d: any) {
  switch (d.t) {
    case "sessions": {
      const m = new Map(sessions.value);
      for (const s of d.list) m.set(s.uid, s);
      sessions.value = m;
      return;
    }
    case "gone": {
      const m = new Map(sessions.value);
      m.delete(d.uid);
      sessions.value = m;
      gotRecap(d.uid, null);
      drafts.delete(d.uid);
      setQuotes(d.uid, []);
      dropTr(d.uid);
      const v = view.value;
      if (v.v === "session") {
        if (v.uid === d.uid) show(v.beside ? { v: "session", uid: v.beside } : { v: "now" });
        else if (v.beside === d.uid) show({ v: "session", uid: v.uid });
      }
      return;
    }
    case "items":
      return gotItems(d.uid, d.items);
    case "pictures":
      return gotPictures(d.uid, d.list, d.gone);
    case "recap":
      return gotRecap(d.uid, d.recap);
    case "drop": {
      const t = trOf(d.uid);
      if (t) setTr({ ...t, items: t.items.filter((i) => i.id !== d.id) });
      return;
    }
    case "reset":
      if (trOf(d.uid)) openSession(d.uid, true);
      return;
    case "quotas":
      quotas.value = d.list;
      return;
    case "caps":
      caps.value = { ...caps.value, [d.account]: d.caps };
      return;
    case "prefs":
      prefs.value = d.prefs;
      return;
    case "accounts":
      accounts.value = d.list;
      return;
    case "links":
      links.value = d.list;
      return;
    case "ensembles":
      ensembles.value = d.list;
      return;
    case "triggers":
      triggers.value = d.list;
      return;
    case "prompts":
      prompts.value = d.list;
      return;
    case "folders":
      folders.value = d.list;
      return;
    case "systems":
      systems.value = d.list;
      return;
    case "machines":
      machines.value = d.list;
      return;
    case "watches":
      watches.value = d.list;
      return;
    case "connections":
      connections.value = d.list;
      return;
    case "notices":
      messages.value = d.list;
      return;
    case "ideas":
      return batch(() => {
        const m = new Map(ideas.value);
        for (const i of d.list) m.set(i.id, i);
        for (const id of d.gone) m.delete(id);
        ideas.value = m;
        pours.value = d.pours;
        sorter.value = d.sorter;
      });
    case "lease":
      lease.value = d.lease;
      return;
    case "sleep":
      sleep.value = d.state;
      return;
    case "history":
      historyState.value = d.state;
      return;
    case "suggest":
      suggestState.value = d.state;
      return;
    case "connected":
      native("front"); // the last step was in the browser
      return toast(`${d.name} is connected`);
    case "indexing":
      indexing.value = d.on;
      return;
    case "phones":
      phonesTick.value++;
      return;
    case "toast":
      toast(d.text, d.level);
      return;
    case "term":
      termSink.get(d.id)?.(d.d, d.code);
      return;
    case "loginTerm": {
      const f = loginTermSink.get(d.id);
      if (f) f(d.d, d.code);
      else {
        const q = pendingLoginTerm.get(d.id) || [];
        q.push({ d: d.d, code: d.code });
        pendingLoginTerm.set(d.id, q);
        if (pendingLoginTerm.size > 8) pendingLoginTerm.delete(pendingLoginTerm.keys().next().value!);
      }
      return;
    }
    case "notify":
      if (!isNative) {
        const w = forMac(d);
        toast([w.title, w.line].filter(Boolean).join(": "), d.kind === "needs" ? "warn" : "info", {
          label: "Open",
          run: () => (d.kind === "job" ? go({ v: "machine", id: d.machine }) : d.uid ? commands.open(d.uid) : go({ v: "now" })),
        });
      }
      return;
  }
}
/** What a terminal shows; `null` is its end, with the exit code. */
export const termSink = new Map<string, (d: string | null, code?: number) => void>();
/** What a scoped machine-login prompt shows on the phone; `null` is its end, with the exit code. */
const loginTermSink = new Map<string, (d: string | null, code?: number) => void>(),
  pendingLoginTerm = new Map<string, { d: string | null; code?: number }[]>();
export function watchLoginTerm(id: string, f: (d: string | null, code?: number) => void) {
  loginTermSink.set(id, f);
  const q = pendingLoginTerm.get(id);
  if (q) {
    pendingLoginTerm.delete(id);
    for (const e of q) f(e.d, e.code);
  }
  return () => {
    loginTermSink.delete(id);
    pendingLoginTerm.delete(id);
  };
}

// ---------------------------------------------------------------- open transcript
export interface Tr {
  uid: string;
  items: Item[];
  more: boolean;
  loading: boolean;
  error?: string;
  focus?: string;
}
/** The conversations on the screen: one, or two next to each other. */
const opened = signal<Map<string, Tr>>(new Map());
export const trOf = (uid: string): Tr | undefined => opened.value.get(uid);
export const setTr = (t: Tr) => {
  const m = new Map(opened.value);
  m.set(t.uid, t);
  opened.value = m;
};
const dropTr = (uid: string) => {
  const m = new Map(opened.value);
  if (m.delete(uid)) opened.value = m;
  const p = new Map(pictures.value);
  if (p.delete(uid)) pictures.value = p;
  const r = new Map(recaps.value);
  if (r.delete(uid)) recaps.value = r;
};
/** Short per-session summaries since the last user prompt. Never part of the conversation itself. */
export const recaps = signal<Map<string, Recap>>(new Map());
export const recapOf = (uid: string): Recap | undefined => recaps.value.get(uid);
function gotRecap(uid: string, r: Recap | null | undefined) {
  if (!r && !recaps.value.has(uid)) return;
  const m = new Map(recaps.value);
  if (r) m.set(uid, r);
  else m.delete(uid);
  recaps.value = m;
}
export const askRecap = (uid: string) => act(rpc("recap", { uid }));
export const dropRecap = (uid: string) => act(rpc("recapClear", { uid }));
/** There is a PC that can make pictures. */ export const paints = signal(false);
/** The pictures of the sessions on the screen, by their number. They are no part of the conversation (core/pictures/). */
export const pictures = signal<Map<string, (Picture & { ts: number })[]>>(new Map());
function gotPictures(uid: string, list: Picture[], gone: number[] = [], all = false) {
  if (!trOf(uid)) return;
  const l = all ? [] : (pictures.value.get(uid) || []).filter((p) => !gone.includes(p.n));
  for (const p of list) {
    const x = { ...p, ts: p.at },
      i = l.findIndex((y) => y.n === p.n);
    if (i < 0) l.push(x);
    else l[i] = x;
  }
  pictures.value = new Map(pictures.value).set(
    uid,
    l.sort((a, b) => a.n - b.n),
  );
}
let frame = 0,
  pendT = 0;
const pend = new Map<string, Map<string, Item>>();
/** Updates are merged by item and drawn once per frame. Frames stop while the window is hidden, so a timer backs them up. */
function gotItems(uid: string, items: Item[]) {
  if (!trOf(uid)) return;
  let p = pend.get(uid);
  if (!p) pend.set(uid, (p = new Map()));
  for (const i of items) p.set(i.id, i);
  if (!pendT) {
    pendT = setTimeout(flush, 160) as any;
    frame = requestAnimationFrame(flush);
  }
}
function flush() {
  cancelAnimationFrame(frame);
  clearTimeout(pendT);
  frame = pendT = 0;
  const all = [...pend];
  pend.clear();
  for (const [uid, p] of all) {
    const t = trOf(uid);
    if (!t || t.loading || !p.size) continue;
    const next = t.items.slice(),
      pos = new Map(next.map((x, i) => [x.id, i]));
    for (const x of p.values()) {
      const i = pos.get(x.id);
      if (i === undefined) {
        pos.set(x.id, next.length);
        next.push(x);
      } else next[i] = x;
    }
    setTr({ ...t, items: next });
  }
}
export async function openSession(uid: string, silent = false, focus?: string) {
  if (!silent || !trOf(uid)) setTr({ uid, items: [], more: false, loading: true, focus });
  if (paints.value || pictures.value.has(uid))
    rpc<Picture[]>("pictures", { uid }).then(
      (l) => gotPictures(uid, l, [], true),
      () => {},
    );
  try {
    const r = await rpc("open", { uid });
    pend.delete(uid);
    if (!trOf(uid)) return; // closed meanwhile
    if (r.session) {
      const m = new Map(sessions.value);
      m.set(uid, r.session);
      sessions.value = m;
    }
    setTr({ uid, items: r.items, more: r.more, loading: false, focus });
    gotRecap(uid, r.recap);
    if (focus && !r.items.some((i: Item) => i.id === focus)) await more(uid, focus);
  } catch (e: any) {
    if (trOf(uid)) setTr({ uid, items: [], more: false, loading: false, error: e.message });
  }
}
export async function more(uid: string, until?: string) {
  const t = trOf(uid);
  if (!t || !t.more || !t.items.length) return;
  const r = await rpc("earlier", { uid, before: t.items[0].id, until }),
    now_ = trOf(uid);
  if (now_) setTr({ ...now_, items: [...r.items, ...now_.items], more: r.more, focus: until });
}
/** Shows one item of a conversation that is open already, loading what lies before it if necessary. */
export async function reveal(uid: string, item: string) {
  const t = trOf(uid);
  if (!t) return;
  if (t.items.some((i) => i.id === item)) setTr({ ...t, focus: item });
  else await more(uid, item);
}

// ---------------------------------------------------------------- navigation
const back: View[] = [],
  fwd: View[] = [];
export const canBack = signal(false),
  canFwd = signal(false);
/** The sessions that the current view shows. */
const shownNow = (v: View = view.value) =>
  v.v === "session" ? [v.uid, ...(v.beside ? [v.beside] : [])] : v.v === "idea" && v.chat ? [v.chat] : [];
const isPrivView = (v: View) => shownNow(v).some((u) => !!sessions.value.get(u)?.private);
const wipingPriv = new Set<string>();
/** Disappearing private chats wipe themselves as soon as the owner leaves them. */
function wipePriv(uid: string) {
  if (wipingPriv.has(uid)) return;
  wipingPriv.add(uid);
  rpc("close", { uid }).catch(() => {});
  rpc("privateEnd", { uid })
    .catch(() => {})
    .finally(() => wipingPriv.delete(uid));
  if (sessions.value.has(uid)) {
    const m = new Map(sessions.value);
    m.delete(uid);
    sessions.value = m;
  }
  gotRecap(uid, null);
  drafts.delete(uid);
  setQuotes(uid, []);
  dropTr(uid);
  toast("Private chat wiped");
}
/** A conversation about an idea opens with the idea, from wherever it is asked for. Next to it on the Mac, on a page of its own on a phone. */
const placed = (v: View): View => {
  const id = v.v === "session" && !v.beside ? sessions.value.get(v.uid)?.idea : undefined;
  if (id) return { v: "idea", id, chat: (v as any).uid };
  return v.v === "idea" && !isPhone ? { ...v, chat: ideas.value.get(v.id)?.chat } : v;
};
/** The one of them that keys and menu commands are meant for: where the last click or key press was. */
export const active = signal<string | null>(null);
export function show(v0: View = view.value, focus?: string) {
  const v = placed(v0),
    want = shownNow(v),
    had = shownNow(),
    leavingPriv = had.filter((u) => !want.includes(u) && sessions.value.get(u)?.private);
  view.value = v;
  if (!want.includes(active.value || "")) active.value = want[0] ?? null;
  if (isPhone) modal.value = null;
  for (const u of leavingPriv) wipePriv(u);
  for (const u of opened.value.keys())
    if (!want.includes(u)) {
      rpc("close", { uid: u }).catch(() => {});
      dropTr(u);
    }
  // What is on the screen already stays as it is, unless something else in it was asked for.
  for (const u of want)
    if (!trOf(u) || !had.includes(u)) openSession(u, false, u === want[0] ? focus : undefined);
    else if (focus && u === want[0]) reveal(u, focus);
  canBack.value = back.length > 0;
  canFwd.value = fwd.length > 0;
  presence();
}
export function go(v0: View, focus?: string) {
  const c = view.value,
    v = placed(v0);
  if (JSON.stringify(c) !== JSON.stringify(v)) {
    // Disappearing private chats never enter Back/Forward history.
    if (!isPrivView(c)) {
      back.push(c);
      if (back.length > 60) back.shift();
    }
    fwd.length = 0;
    if (isPhone) history.pushState(null, ""); // the swipe from the edge goes back
  }
  show(v, focus);
}
/** Opens a session next to the one on the screen, or takes the second one away. */
export function beside(uid?: string) {
  const v = view.value;
  if (v.v !== "session") return uid && go({ v: "session", uid });
  if (!uid) return go({ v: "session", uid: v.uid });
  if (uid === v.uid) return;
  // Private chats stay standalone; opening another session exits and wipes the private chat.
  if (isPhone || !roomForTwo() || isPrivView(v) || sessions.value.get(uid)?.private) return go({ v: "session", uid });
  go({ v: "session", uid: v.uid, beside: uid });
  active.value = uid;
}
export const roomForTwo = () => innerWidth - sideW.value >= 760;
export const goBack = () => (isPhone && back.length ? history.back() : pop());
function pop() {
  const v = back.pop();
  if (v) {
    if (!isPrivView(view.value)) fwd.push(view.value);
    show(v);
  } else if (isPhone || isPrivView(view.value)) show({ v: "now" });
}
if (isPhone) window.addEventListener("popstate", pop);
window.addEventListener("pagehide", () => {
  for (const u of shownNow()) if (sessions.value.get(u)?.private) rpc("privateEnd", { uid: u }).catch(() => {});
});
export const goFwd = () => {
  const v = fwd.pop();
  if (v) {
    if (!isPrivView(view.value)) back.push(view.value);
    show(v);
  }
};
/** Whether macOS lets Baton notify: "ask" (never asked), "on", "off" (refused). */
export const notices = signal<string | null>(null);
let notifier = (ask: boolean): Promise<string | null> =>
  isNative ? nativeCall<string>(ask ? "notifyAsk" : "notifyState") : Promise.resolve(null);
/** The phone has its own way to ask; see Phone.tsx. */
export const setNotifier = (f: typeof notifier) => {
  notifier = f;
};
export const checkNotices = (ask = false) => notifier(ask).then((v) => (notices.value = v));
export const openNoticeSettings = () => native("notifySettings");
window.addEventListener("focus", () => checkNotices());
checkNotices();
/** Whether macOS lets Baton, and with it the agents, use every folder without asking: "on" or "off". Null: not in the Mac's window. */
export const disk = signal<string | null>(null);
const checkDisk = () => isNative && nativeCall<string>("diskState").then((v) => (disk.value = v));
export const openDiskSettings = () => native("diskSettings");
window.addEventListener("focus", checkDisk);
checkDisk();
export const presence = () => {
  const v = view.value,
    focused = isPhone ? document.visibilityState === "visible" : document.hasFocus();
  rpc("presence", { uid: shownNow()[0] ?? null, also: v.v === "session" ? v.beside : undefined, focused }).catch(() => {});
};
if (isPhone) setInterval(() => document.visibilityState === "visible" && presence(), 25_000);
window.addEventListener("focus", presence);
window.addEventListener("blur", presence);

// ---------------------------------------------------------------- overlays
export interface Toast {
  id: number;
  text: string;
  level: string;
  act?: { label: string; run: () => void };
}
export const toasts = signal<Toast[]>([]);
let tn = 0;
export function toast(text: string, level = "info", act?: Toast["act"]) {
  const id = ++tn;
  toasts.value = [...toasts.value.slice(-3), { id, text, level, act }];
  setTimeout(() => (toasts.value = toasts.value.filter((t) => t.id !== id)), level === "error" ? 9000 : act ? 7000 : 4000);
}
export type Modal =
  | {
      m: "new";
      /** It begins with a picture. */ paint?: boolean;
      /** Ephemeral private session. */ priv?: boolean;
      /** Extra private: local models only. */ extra?: boolean;
      prompt?: string;
      cwd?: string;
      account?: string;
      multi?: boolean;
      /** It works for this session. */ lead?: string;
      /** On this machine. */ place?: string;
      /** The prompt is a saved one, perhaps with gaps. */ fill?: boolean;
      /** Not now, but at a time that is chosen there. */ later?: boolean;
      /** A schedule that is changed instead. */ edit?: Trigger;
      /** It begins in this folder of the list. */ folder?: string;
      /** Suggestion card to dismiss once this session is created. */ suggestionId?: string;
    }
  | { m: "handoff"; uid: string; instruction?: string; suggestionId?: string }
  /** What the owner has selected in the list: becomes one session, or is deleted. */
  | { m: "join" | "delete"; uids: string[]; instruction?: string; suggestionId?: string }
  /** Into a folder of the list. Without sessions: a new folder, or one that gets another name. */
  | { m: "folder"; uids: string[]; id?: string }
  | { m: "check"; uid: string }
  | { m: "details"; uid: string }
  | { m: "schedule"; uid?: string; text?: string; edit?: Trigger }
  | { m: "confirm"; title: string; text: string; ok: string; danger?: boolean; run: () => void }
  | { m: "agent"; uid: string; agent: string; title: string }
  | { m: "image"; src: string; /** The session in which it stands. */ uid?: string }
  | { m: "picture"; uid: string; n: number }
  | { m: "synth"; id: string }
  | { m: "copy"; name: string; act: "in" | "away"; uid?: string }
  | { m: "machine" }
  | { m: "push" | "merge"; /** The idea. */ id: string; suggestionId?: string }
  | { m: "login"; id: string }
  /** What a machine needs for agents. */
  | { m: "agents"; id: string }
  | { m: "help"; at?: string }
  /** Going back to one of the owner's messages. */
  | { m: "back"; uid: string; item: string; text: string }
  | { m: "lease"; to?: string }
  | { m: "sleep" }
  | { m: "suggest"; tab?: "suggest" | "history" }
  | { m: "connect"; service?: string; id?: string };
/** Removes a suggestion locally at once and persists the removal in core. */
export function dismissSuggestion(id?: string) {
  if (!id) return;
  const s = suggestState.value,
    cont = s.continue.filter((x) => x.id !== id),
    fresh = s.fresh.filter((x) => x.id !== id);
  if (cont.length !== s.continue.length || fresh.length !== s.fresh.length) {
    suggestState.value =
      !cont.length && !fresh.length && s.state === "ok"
        ? { state: "idle", scope: s.scope, continue: [], fresh: [] }
        : { ...s, continue: cont, fresh };
  }
  rpc("suggestDismiss", { id }).catch(() => {});
}
export const modal = signal<Modal | null>(null),
  palette = signal(false),
  /** The search is open to choose what is shown next to the current session. */ choosing = signal(false),
  inspector = signal(true),
  terminal = signal(false),
  sideW = signal(272),
  /** The share of the left one of two sessions. */ split = signal(0.5),
  /** The panel beside a session: what it shows, and how wide it is. A terminal needs more room than the rest. */
  panel = signal<"info" | "changes" | "term">("info"),
  panelW = signal({ info: 272, term: 520 }),
  /** Where the terminal of a session opens. */ termAt = signal<"side" | "below">("side"),
  /** The session whose terminal was asked for. Without that a shell would start in every session one passes by. */
  termFor = signal<string | null>(null);
export interface Quote {
  id: number;
  text: string;
  /** Title of the session it comes from, when that is another one. */ from?: string;
}
/** What stands above the message field of each session, waiting to be sent with the next message. */
export const quotes = signal<Map<string, Quote[]>>(new Map());
let qn = 0;
export function quote(uid: string, text: string, from?: string) {
  const m = new Map(quotes.value);
  m.set(uid, [...(m.get(uid) || []), { id: ++qn, text, from }]);
  quotes.value = m;
}
export function setQuotes(uid: string, l: Quote[]) {
  const m = new Map(quotes.value);
  l.length ? m.set(uid, l) : m.delete(uid);
  quotes.value = m;
}
export const act = async (p: Promise<any> | (() => Promise<any>), done?: string) => {
  try {
    const r = await (typeof p === "function" ? p() : p);
    if (done) toast(done);
    return r;
  } catch (e: any) {
    toast(e.message || String(e), "error");
    return undefined;
  }
};
/** Runs a call that the policy may send back for a confirmation. */
export async function guarded<T>(f: (confirm: string[]) => Promise<T>, confirm: string[] = []): Promise<T | undefined> {
  try {
    return await f(confirm);
  } catch (e: any) {
    const need = (e as RpcError).verdict?.confirm;
    if (!need?.length) throw e;
    const ok = await new Promise<boolean>((r) => {
      asks.value = { items: need, done: r };
    });
    if (!ok) return undefined;
    return guarded(f, [...confirm, ...need.map((x) => x.key)]);
  }
}
export const asks = signal<{
  items: { title: string; text: string }[];
  done: (ok: boolean) => void;
  /** What "yes" is called. */ ok?: string;
  danger?: boolean;
} | null>(null);
/** A question on top of what is open. A "confirm" in `modal` takes the place of an open sheet, and what was entered there is gone. */
export const sure = (title: string, text: string, ok: string, danger = false) =>
  new Promise<boolean>((done) => (asks.value = { items: [{ title, text }], done, ok, danger }));
/** Files for the message field of a session, from somewhere else in the window. It takes them as soon as it is there. */
export const handed = signal<{ uid: string; images: any[] } | null>(null);
export const drafts = new Map<string, { text: string; images: any[]; /** What it was made of. */ of?: string }>();

(window as any).baton = {
  reply: (id: number, v: any) => {
    waitingNative.get(id)?.(v);
    waitingNative.delete(id);
  },
  command: (c: string, a?: any) => commands[c]?.(a),
  toast: (t: string) => toast(t, "warn"),
  poke: () => (quotas.value = [...quotas.value]), // for tests: everything that depends on capacity is worked out again
};
export const commands: Record<string, (a?: any) => void> = {
  new: () => (modal.value = { m: "new" }),
  newPrivate: () => (modal.value = { m: "new", priv: true }),
  palette: () => (palette.value = !palette.value),
  /** The message field of the session on the screen asks for pictures, or for messages again. */
  picture: () => {
    const v = view.value,
      uid = active.value;
    if (!paints.value) return toast("Baton knows no PC that can make pictures", "warn");
    if (v.v === "session" && uid) import("./Pictures.tsx").then((x) => x.togglePainting(uid));
    else modal.value = { m: "new", paint: true };
  },
  /** Two sessions next to each other: asks which one, or ends it. */
  split: () => {
    const v = view.value;
    if (v.v !== "session") return;
    if (v.beside) return beside();
    if (!roomForTwo()) return toast("The window is too narrow for two sessions", "warn");
    batch(() => {
      choosing.value = true;
      palette.value = true;
    });
  },
  now: () => go({ v: "now" }),
  relay: () => go({ v: "relay" }),
  capacity: () => go({ v: "capacity" }),
  insights: () => go({ v: "insights" }),
  systems: () => go({ v: "systems" }),
  machine: (id: string) => go({ v: "machine", id }),
  connections: () => go({ v: "connections" }),
  ideas: () => go({ v: "ideas" }),
  connection: (id: string) => go({ v: "connection", id }),
  settings: () => go({ v: "settings" }),
  help: (at?: string) => (modal.value = { m: "help", at }),
  back: goBack,
  forward: goFwd,
  inspector: () => (inspector.value = !inspector.value),
  terminal: () => {
    const v = view.value;
    if (v.v !== "session") return;
    // Two sessions, or a narrow window: there is no panel, so it opens below.
    if (termAt.value === "below" || v.beside || innerWidth <= 1040) return void (terminal.value = !terminal.value);
    const on = inspector.value && panel.value === "term";
    batch(() => {
      inspector.value = true;
      panel.value = on ? "info" : "term";
      if (!on) termFor.value = v.uid;
    });
  },
  /** Set by main.tsx. */ quote: () => {},
  /** Also what a click on a notice opens. Notices about a schedule lead to the Relay page. */
  open: (uid: string) => go(uid.startsWith("relay:") ? { v: "relay" } : sessions.value.has(uid) ? { v: "session", uid } : { v: "now" }),
  beside: (uid?: string) => (!uid || sessions.value.has(uid)) && beside(uid),
  /** Set by main.tsx, which knows the parts of the page. */ find: () => {},
  stop: () => {
    if (active.value) act(rpc("interrupt", { uid: active.value }));
  },
  sleep: () => {
    if (!isPhone) modal.value = { m: "sleep" };
  },
  suggest: () => (modal.value = { m: "suggest", tab: "suggest" }),
  history: () => (modal.value = { m: "suggest", tab: "history" }),
  windowClosed: () => {
    if (isPrivView(view.value)) show({ v: "now" });
  },
  attention: () => {
    const s = needs.value[0] || unread.value[0];
    if (s) go({ v: "session", uid: s.uid });
    else toast("Nothing needs you right now");
  },
  next: () => step(1),
  prev: () => step(-1),
  link: (u: string) => {
    try {
      const x = new URL(u);
      if (x.host === "session") commands.open(decodeURIComponent(x.pathname.slice(1)));
      else if (x.host === "new")
        modal.value = { m: "new", prompt: x.searchParams.get("prompt") || "", cwd: x.searchParams.get("dir") || undefined };
    } catch {}
  },
};
function step(d: number) {
  const l = list.value,
    v = view.value,
    i = v.v === "session" ? l.findIndex((s) => s.uid === v.uid) : -1,
    s = l[Math.max(0, Math.min(l.length - 1, i + d))];
  if (s) go({ v: "session", uid: s.uid });
}
