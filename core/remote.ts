// What a paired phone may ask for, and what it gets to see. Everything that is not listed here is refused, so a new function of the core
// stays closed to phones until someone decides otherwise. A phone cannot open terminals, change settings or accounts, trust a folder,
// allow paid models, make lasting permission rules, or raise an agent above the level the owner chose for it on the Mac.
import { onlyOnce, rpc, type Client } from "./api.ts";
import { rule } from "./calendar.ts";
import { account, prefs } from "./config.ts";
import { record } from "./devices.ts";
import * as hub from "./hub.ts";
import { LONGEST, titleOf } from "./ideas.ts";
import type { Machine } from "./machines/types.ts";
import { lease } from "./lease.ts";
import { isMetered } from "./policy.ts";
import { LONGEST as WORDS } from "./pictures/kinds.ts";
import { MOST } from "./prompt.ts";
import * as relay from "./relay.ts";
import { endOf } from "./suggest.ts";
import { answerable, textOf } from "./todo.ts";
import type {
  Access,
  Account,
  AccountCaps,
  Choice,
  Film,
  FilmTools,
  Item,
  Monitor,
  Pending,
  Prefs,
  Session,
  Trigger,
  Words,
} from "./types.ts";
import { HOME, expand, now, tilde } from "./util.ts";

/** A refusal that is part of normal use: shown on the phone, not logged as a fault. */
export class Denied extends Error {
  expected = true;
}
const no = (why: string): never => {
  throw new Denied(why);
};

// ---------------------------------------------------------------- checking what comes in
const text = (v: unknown, max: number, what: string): string =>
  typeof v !== "string" ? no(`Missing: ${what}`) : v.length > max ? no(`Too long: ${what}`) : v;
const maybe = (v: unknown, max: number, what: string) => (v == null || v === "" ? undefined : text(v, max, what));
const session = (v: unknown) => {
  const u = text(v, 200, "session");
  return hub.view(u) ? u : no("This session no longer exists");
};
const privateSession = (v: unknown) => {
  const u = session(v);
  return hub.isPrivate(u) ? u : no("This is not a private session");
};
const normalSession = (v: unknown) => {
  const u = session(v);
  return hub.isPrivate(u) ? no("Not available in a private session") : u;
};
const agent = (v: unknown): Account => {
  const a = account(text(v, 60, "agent"));
  return a?.enabled && a.installed ? a : no("This agent is not available");
};
/** Only folders in which agents have worked before. New places are opened on the Mac, where the trust question is asked. */
const folder = (v: unknown) => {
  const p = expand(text(v, 1000, "folder"));
  if (!p.startsWith("/")) return no("Choose a folder");
  // A folder of another machine is not known here, whatever its path.
  return hub.all().some((s) => !s.place && (s.cwd === p || s.project === p)) ? p : no("Open a new folder on the Mac first");
};
const LEVELS: Access[] = ["plan", "ask", "edits", "auto", "full"];
/** The highest level a phone may give: what the owner set as this agent's default on the Mac, at least "ask", never full access. */
const top = (id: string) => Math.min(Math.max(LEVELS.indexOf(prefs.defaults[id]?.access ?? "ask"), 1), 3);
/** Always a definite level: what is left out would be filled in by the core with the owner's own default, which may be full access. */
const access = (id: string, v: unknown): Access => {
  if (v == null || v === "") return LEVELS[Math.min(top(id), Math.max(0, LEVELS.indexOf(prefs.defaults[id]?.access ?? "ask")))];
  const n = LEVELS.indexOf(v as Access);
  return n < 0 ? no("Unknown permission level") : n > top(id) ? no("Choose this permission level on the Mac") : LEVELS[n];
};
/** A session into which a phone may put work. What costs money or runs without any question is continued on the Mac. */
const open = (v: unknown) => {
  const uid = session(v),
    s = hub.view(uid)!;
  if (s.access === "full") return no("This session has full access. Lower its level first, or continue it on the Mac.");
  if (isMetered(account(s.account)!, hub.modelOf(uid))) return no("This session's model bills per token. Continue it on the Mac.");
  return uid;
};
const model = (a: Account, v: unknown) => {
  const m = maybe(v, 120, "model");
  if (!m) return undefined;
  if (isMetered(a, m)) return no("This model bills per token. Use it on the Mac.");
  const known = hub.capsOf(a.id)?.models || [];
  return known.some((x) => x.id === m) || m === prefs.defaults[a.id]?.model ? m : no("Unknown model");
};
/** What would really run when a phone names no model. With an account that has paid models as well, it has to be known not to be one of them;
 * also when the owner has allowed such models, because that is for the Mac. */
const covered = (a: Account, m?: string) => {
  const real = m ?? prefs.defaults[a.id]?.model ?? hub.capsOf(a.id)?.defaultModel;
  return a.ownKey || (a.metered?.length && (!real || isMetered(a, real)))
    ? no("This model bills per token. Choose another one, or use it on the Mac.")
    : m;
};
const pictures = (v: unknown) =>
  Array.isArray(v) && v.length
    ? v
        .slice(0, 8)
        .map((i) => ({ path: text(i?.path, 400, "image"), mime: text(i?.mime, 40, "image"), name: maybe(i?.name, 120, "image") }))
    : undefined;
/** Of all questions the core may ask, only the owner's own reserve can be answered on a phone. */
const yes = (v: unknown) =>
  (Array.isArray(v) ? v.slice(0, 6) : []).map((k) => text(k, 200, "confirmation")).filter((k) => k.startsWith("reserve:"));
const spec = (p: any) => {
  const a = agent(p.account);
  return {
    account: a.id,
    model: covered(a, model(a, p.model)),
    effort: maybe(p.effort, 20, "effort"),
    access: access(a.id, p.access),
    confirm: yes(p.confirm),
  };
};
const PROMPT = 60_000;
/** Making pictures from the phone is the owner's choice. Looking at them is part of looking at the session. */
const painter = (p: any) => {
  if (!prefs.pictures.phone) no("Pictures are made on the Mac only. You can change that there, in the settings");
  return { uid: session(p.uid) };
};
const count = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) < 1e6 ? (v as number) : no("Choose a picture"));
const idea = (p: any) => {
  const id = text(p.id, 60, "entry");
  return { id: titleOf(id) === undefined ? no("This entry no longer exists") : id };
};
/** One entry, or several that become one project. */
const someIdeas = (p: any) =>
  Array.isArray(p.ids)
    ? { ids: p.ids.length <= 24 ? p.ids.map((id: unknown) => idea({ id }).id) : no("These are too many entries") }
    : idea(p);
/** Lines of what waits for the owner. */
const lines = (p: any): string[] => (Array.isArray(p.ids) ? p.ids.slice(0, 100) : [p.id]).map((x: unknown) => text(x, 300, "line"));
/** What a phone may change in an entry, and how long it may be. */
const FIELDS = { title: 300, text: 40_000, step: 2000, setup: 2000, category: 200, kind: 20, stage: 20 };
const fields = (s: any) => {
  const set: any = {};
  for (const [k, max] of Object.entries(FIELDS)) if (s?.[k] !== undefined) set[k] = text(s[k], max, k);
  for (const k of ["open", "decided"])
    if (s?.[k] !== undefined) set[k] = Array.isArray(s[k]) ? s[k].slice(0, 40).map((x: unknown) => text(x, 1000, k)) : no(`Missing: ${k}`);
  return set;
};

/** The buttons a phone offers. Lasting rules and higher levels are given on the Mac. */
export function choices(s: Pick<Session, "account">, p: Pending): Choice[] {
  const level = (c: Choice) =>
      p.type === "plan" && c.id.startsWith("plan:") ? LEVELS.indexOf(c.id.slice(5) as Access) : c.kind === "always" || c.lasting ? 99 : 0,
    l = p.choices.filter((c) => c.kind === "deny" || level(c) <= top(s.account));
  if (l.some((c) => c.kind === "allow")) return l;
  const first = l.find((c) => c.kind !== "deny");
  return l.map((c) => (c === first ? { ...c, kind: "allow" as const } : c));
}
function answer(p: any) {
  const uid = session(p.uid),
    s = hub.view(uid)!,
    q = s.pending.find((x) => x.id === p.id) ?? no("This was already answered"),
    a = p.answer || {},
    c = text(a.choice, 200, "answer"),
    say = maybe(a.text, 8000, "text"),
    confirm = yes(p.confirm);
  if (c === "deny") return { uid, id: q.id, answer: { choice: c, text: say }, confirm };
  if (q.type === "question") {
    if (c !== "ok") return no("Unknown answer");
    const given = a.answers || {};
    return {
      uid,
      id: q.id,
      answer: { choice: c, answers: Object.fromEntries((q.questions || []).map((x) => [x.id, text(given[x.id] ?? "", 8000, "answer")])) },
      confirm,
    };
  }
  return choices(s, q).some((x) => x.id === c)
    ? { uid, id: q.id, answer: { choice: c, text: say }, confirm }
    : no("Choose this on the Mac");
}
/** A scheduled message. What starts new sessions is made, run and changed on the Mac. */
const message = (v: unknown): Trigger & { do: { type: "send" } } => {
  const id = text(v, 40, "message"),
    t = relay.triggers().find((x) => x.id === id);
  return t?.do.type === "send" ? (t as any) : no("This message is no longer waiting");
};
function trigger(p: any) {
  if (p.do?.type !== "send") return no("Only messages can be scheduled from a phone");
  const w = p.when || {},
    uid = open(p.do.uid),
    id = p.id == null ? undefined : message(p.id).id,
    repeat = p.repeat == null ? undefined : (rule(p.repeat) ?? no("Choose a time and at least one day"));
  const when =
    repeat || (w.type === "time" && Number.isFinite(w.at))
      ? { type: "time", at: +w.at || 0 }
      : w.type === "quota"
        ? { type: "quota", account: agent(w.account).id, window: text(w.window, 60, "window") }
        : w.type === "session"
          ? { type: "session", uid: session(w.uid) }
          : no("Choose when to send it");
  return {
    id,
    when,
    repeat,
    do: { type: "send", uid, text: text(p.do.text, PROMPT, "message") },
    label: text(p.label ?? "", 200, "label"),
    way: p.way === "here" || p.way === "new" ? p.way : undefined,
  };
}

// ---------------------------------------------------------------- the list
interface Rule {
  /** Changes something: needs the "act" right and is written to the activity list. */ act?: true;
  /** Starts agents, now or later: limited more tightly. */ spawns?: true | ((q: any) => number);
  /** Calls per minute, when lower than the general limit. */ max?: number;
  clean: (p: any, c: Client) => any;
  shape?: (r: any, c: Client) => any;
}
const u = (p: any) => ({ uid: session(p.uid) });
/** What the owner has selected in the list. */
const several = (v: unknown) => (Array.isArray(v) && v.length ? v.slice(0, 200).map(session) : no("Select a session first"));
const work = (p: any) => ({ uid: open(p.uid) });
/** One session is on the screen; a few more may still be followed. The oldest is let go. */
function follow(p: any, c: Client) {
  const q = u(p);
  if (!c.subs.has(q.uid) && c.subs.size >= 4) rpc.close({ uid: c.subs.values().next().value }, c);
  return q;
}
/** Whether films can be made there, without where anything is. */
const tooling = (t: FilmTools) => ({ ready: t.ready, busy: t.busy, missing: [], at: "", natural: t.natural });
const RULES: Record<string, Rule> = {
  hello: { clean: () => ({}) },
  boot: { max: 30, clean: () => ({}), shape: (r, c) => boot(r, c.device?.scope === "act") },
  open: {
    clean: follow,
    shape: (r) => ({ ...r, session: r.session && forPhone(r.session), items: r.items.map(item), recap: trimRecap(r.recap) }),
  },
  recap: { act: true, spawns: true, max: 10, clean: (p) => ({ uid: normalSession(p.uid) }), shape: (r) => trimRecap(r) },
  recapClear: { act: true, clean: (p) => ({ uid: normalSession(p.uid) }) },
  close: { clean: u },
  earlier: {
    clean: (p) => ({ ...u(p), before: text(p.before, 200, "position"), until: maybe(p.until, 200, "position") }),
    shape: (r) => ({ ...r, items: r.items.map(item) }),
  },
  subagent: { max: 30, clean: (p) => ({ ...u(p), agent: text(p.agent, 200, "agent") }), shape: (r: Item[]) => r.slice(-200).map(item) },
  result: { clean: u },
  guide: { max: 6, clean: () => ({}) },
  jobOutput: {
    max: 60,
    clean: (p) => ({ ...u(p), id: text(p.id, 80, "command") }),
    shape: (r) => r && { ...r, text: r.text.slice(-MAX_OUT) },
  },
  jobStop: { act: true, clean: (p) => ({ ...u(p), id: text(p.id, 80, "command") }) },
  find: { max: 60, clean: (p) => ({ ...u(p), q: text(p.q, 200, "search") }) },
  search: { max: 60, clean: (p) => ({ q: text(p.q, 200, "search") }) },
  insights: { max: 20, clean: (p) => ({ days: [7, 30, 90].includes(+p.days) ? +p.days : 0 }) },
  day: { max: 30, clean: (p) => ({ hours: Math.min(96, Math.max(1, +p.hours || 24)) }) },
  quotaHistory: { clean: (p) => ({ account: agent(p.account).id, hours: Math.min(24 * 14, Math.max(1, +p.hours || 24)) }) },
  rank: { clean: (p) => ({ cwd: text(p.cwd, 1000, "folder") }) },
  caps: { max: 12, clean: (p) => ({ account: agent(p.account).id }), shape: () => null }, // the answer arrives as an event
  changes: { max: 30, clean: u },
  files: {
    max: 120,
    clean: (p) => ({ cwd: folder(p.cwd), q: text(p.q ?? "", 200, "search") }),
  },
  folder: { clean: (p) => ({ path: folder(p.path) }) },
  // A phone that may only look also leaves no trace of looking: no session counts as read or seen because of it.
  presence: {
    clean: (p, c) => ({
      uid: p.uid == null || c.device!.scope !== "act" ? null : text(p.uid, 200, "session"),
      focused: p.focused === true,
    }),
  },
  refreshQuota: { max: 3, clean: () => ({}) },
  systems: { max: 6, clean: () => ({}), shape: (r: Monitor[], c) => r.map((m) => monitor(m, c.device?.scope === "act")) },
  // Machines: how they are, their jobs, and the end of a job's output. Files, terminals, screens and cancelling stay on the Mac;
  // an act phone may open a machine's preconfigured one-time-code login (never a shell, never logged).
  machines: {
    max: 12,
    clean: (p) => ({ force: p.force === true, id: maybe(p.id, 60, "machine") }),
    shape: (r: Machine[], c) => r.map((m) => computer(m, c.device?.scope === "act")),
  },
  machinePast: { max: 20, clean: (p) => ({ id: text(p.id, 60, "machine") }) },
  machineJob: { max: 20, clean: (p) => ({ id: text(p.id, 60, "machine"), job: text(p.job, 40, "job") }) },
  machineLog: { max: 20, clean: (p) => ({ id: text(p.id, 60, "machine"), job: text(p.job, 40, "job") }) },
  machineWatch: { act: true, clean: (p) => ({ id: text(p.id, 60, "machine"), job: text(p.job, 80, "job"), on: p.on === true }) },
  machineLoginStart: { act: true, max: 6, clean: (p) => ({ id: text(p.id, 60, "machine") }) },
  machineLoginSend: { act: true, max: 20, clean: (p) => ({ id: text(p.id, 60, "login"), text: text(p.text ?? "", 512, "answer") }) },
  machineLoginCancel: { act: true, max: 20, clean: (p) => ({ id: text(p.id, 60, "login") }) },
  machineConnected: { act: true, max: 20, clean: (p) => ({ id: text(p.id, 60, "machine") }) },

  send: {
    act: true,
    max: 20,
    clean: (p) => ({
      ...work(p),
      text: text(p.text, PROMPT, "message"),
      images: pictures(p.images),
      mode: p.mode === "queue" ? "queue" : "steer",
      confirm: yes(p.confirm),
    }),
  },
  start: {
    act: true,
    spawns: true,
    clean: (p) => {
      const priv = p.private === true,
        s = spec(p);
      if (priv && account(s.account)?.group === "institutional") return no(`${account(s.account)!.label} cannot be used in private mode`);
      return {
        ...s,
        access: priv ? "ask" : s.access,
        cwd: priv ? "" : folder(p.cwd),
        prompt: text(priv ? (p.prompt ?? "") : p.prompt, PROMPT, "message"),
        images: pictures(p.images),
        worktree: !priv && p.worktree === true,
        private: priv || undefined,
      };
    },
  },
  privateEnd: { act: true, clean: (p) => ({ uid: privateSession(p.uid) }) },
  privateFiles: { max: 30, clean: (p) => ({ uid: privateSession(p.uid) }) },
  answer: { act: true, clean: answer, shape: (r?: Words) => r && { text: r.text, pictures: r.images?.length } },
  configure: {
    act: true,
    clean: (p) => {
      const uid = session(p.uid),
        a = account(hub.view(uid)!.account)!,
        s = p.set || {},
        set: any = {};
      // Empty values are refused: they would erase the owner's choice, and the session would fall back to an older one.
      if (s.model !== undefined) set.model = model(a, s.model) ?? no("Choose a model");
      if (s.effort !== undefined) set.effort = maybe(s.effort, 20, "effort") ?? no("Choose an effort");
      if (s.access !== undefined) set.access = s.access ? access(a.id, s.access) : no("Choose a permission level");
      return { uid, set };
    },
  },
  interrupt: { act: true, clean: u },
  release: { act: true, clean: (p) => ({ uid: normalSession(p.uid) }) },
  unqueue: { act: true, clean: (p) => ({ ...u(p), id: text(p.id, 80, "message") }) },
  branch: {
    act: true,
    spawns: true,
    clean: (p) => {
      const uid = normalSession(p.uid),
        s = hub.view(uid)!,
        level = Math.min(Math.max(0, LEVELS.indexOf((s.access || "ask") as Access)), top(s.account));
      if (isMetered(account(s.account)!, hub.modelOf(uid))) return no("This session's model bills per token. Continue it on the Mac.");
      // Trust and money are asked about again; only the folder rule of the session itself carries over.
      return {
        uid,
        prompt: maybe(p.prompt, PROMPT, "message"),
        over: { access: LEVELS[level], confirm: [`folder:${s.account}|${s.cwd}`, ...yes(p.confirm)] },
      };
    },
  },
  backTo: {
    act: true,
    spawns: true,
    clean: (p) => ({ uid: normalSession(open(p.uid)), item: text(p.item, 200, "message"), confirm: yes(p.confirm) }),
  },
  takeover: { act: true, spawns: true, clean: (p) => ({ uid: normalSession(p.uid) }) },
  pin: { act: true, clean: (p) => ({ uid: normalSession(p.uid), v: p.v === true }) },
  archive: {
    act: true,
    clean: (p) => ({ ...(p.uids ? { uids: several(p.uids).map(normalSession) } : { uid: normalSession(p.uid) }), v: p.v === true }),
  },
  // Renaming and removing folders of the list, and deleting sessions, stay on the Mac.
  folderPut: {
    act: true,
    clean: (p) => ({ uids: several(p.uids).map(normalSession), name: maybe(p.name, 60, "name"), folder: maybe(p.folder, 40, "folder") }),
  },
  rename: { act: true, clean: (p) => ({ uid: normalSession(p.uid), title: text(p.title, 200, "title") }) },
  // Pictures go to the owner's own PC and to no agent. Copying them into a project or a folder, and the server there, stay on the Mac.
  pictures: { clean: u },
  pictureMake: {
    act: true,
    max: 12,
    clean: (p) => ({
      ...painter(p),
      text: maybe(p.text, WORDS, "description"),
      how: maybe(p.how, 10, "kind"),
      from: p.from == null ? undefined : count(p.from),
      model: maybe(p.model, 30, "model"),
      shape: maybe(p.shape, 20, "shape"),
      style: p.style === "" ? "" : maybe(p.style, 40, "style"),
    }),
  },
  pictureStart: {
    act: true,
    max: 6,
    clean: (p) => {
      const priv = p.private === true;
      return {
        ...(prefs.pictures.phone ? {} : no("Pictures are made on the Mac only. You can change that there, in the settings")),
        cwd: priv ? "" : folder(p.cwd),
        text: text(p.text, WORDS, "description"),
        model: maybe(p.model, 30, "model"),
        shape: maybe(p.shape, 20, "shape"),
        style: p.style === "" ? "" : maybe(p.style, 40, "style"),
        private: priv || undefined,
      };
    },
  },
  pictureStop: { act: true, clean: (p) => ({ ...u(p), n: count(p.n) }) },
  pictureRetry: { act: true, max: 12, clean: (p) => ({ ...painter(p), n: count(p.n), anyway: p.anyway === true }) },
  pictureOwn: {
    act: true,
    max: 12,
    clean: (p) => ({ ...painter(p), image: pictures([p.image])?.[0] ?? no("Choose a picture") }),
  },
  pictureGive: { act: true, max: 12, clean: (p) => ({ ...work(p), n: count(p.n) }) },
  annotate: { act: true, clean: (p) => ({ uid: normalSession(p.uid), note: text(p.note, 5000, "note") }) },
  // The owner's word, given from wherever they are. A new session for it is started on the Mac.
  leasePass: {
    act: true,
    spawns: true,
    clean: (p) => {
      const from = !p.force && lease()?.uid; // it is asked for a last turn
      if (from && hub.view(from)) open(from);
      return { to: normalSession(open(p.to)), force: p.force === true, confirm: yes(p.confirm) };
    },
  },
  leaseFree: { act: true, clean: (p) => ({ force: p.force === true, confirm: yes(p.confirm) }) },
  leaseStop: { act: true, clean: () => ({}) },
  noticeAway: { act: true, clean: (p) => ({ id: maybe(p.id, 100, "message") }) },
  read: { act: true, clean: u },
  unread: { act: true, clean: u },
  brief: {
    max: 20,
    clean: (p) => ({ uid: normalSession(p.uid), account: p.account ? agent(p.account).id : undefined }),
    shape: (r) => ({ text: r.text.replace(/\n+## Full record[\s\S]*$/, "") }),
  },
  handoff: {
    act: true,
    spawns: true,
    clean: (p) => ({
      uid: normalSession(p.uid),
      ...spec(p),
      mode: p.mode === "move" ? "move" : "brief",
      text: maybe(p.text, 100_000, "brief"),
      instruction: maybe(p.instruction, PROMPT, "instruction"),
    }),
  },
  // The text is put together on the Mac, and only there it can be read and changed beforehand: it can be a megabyte long.
  mergeLook: {
    max: 20,
    clean: (p) => {
      const a = agent(p.account);
      return { uids: several(p.uids).map(normalSession), account: a.id, model: model(a, p.model), small: p.small === true };
    },
    shape: (r) => ({ ...r, text: "" }),
  },
  merge: {
    act: true,
    spawns: true,
    clean: (p) => ({
      draft: text(p.draft, 40, "text"),
      ...spec(p),
      cwd: folder(p.cwd),
      title: maybe(p.title, 200, "title"),
      instruction: maybe(p.instruction, PROMPT, "instruction"),
      archive: p.archive === true,
    }),
  },
  crosscheck: {
    act: true,
    spawns: true,
    clean: (p) => ({ uid: normalSession(p.uid), ...spec({ ...p, access: undefined }), focus: maybe(p.focus, 5000, "focus") }),
  },
  // The film of a session is part of looking at the session. Its tools are set up on the Mac: they are 3 GB.
  film: { clean: u, shape: (r: Film | null) => r && { ...r, dir: "" } },
  filmTools: { max: 20, clean: () => ({}), shape: tooling },
  filmMake: {
    act: true,
    spawns: true,
    clean: (p) => ({
      uid: normalSession(p.uid),
      ...spec(p),
      about: maybe(p.about, 2000, "question"),
      item: maybe(p.item, 200, "answer"),
      viewer: maybe(p.viewer, 20, "viewer"),
      length: maybe(p.length, 20, "length"),
      voice: maybe(p.voice, 20, "voice"),
      ask: p.ask !== false,
    }),
  },
  carryOn: {
    act: true,
    spawns: true,
    clean: (p) => ({ uid: open(p.uid), text: maybe(p.text, PROMPT, "message"), images: pictures(p.images), confirm: yes(p.confirm) }),
  },
  shrink: { act: true, clean: (p) => ({ uid: open(p.uid) }) },
  setWay: {
    act: true,
    clean: (p) => {
      const id = text(p.id, 40, "message"),
        t = relay.triggers().find((x) => x.id === id && ["armed", "missed", "paused"].includes(x.state));
      if (t?.do.type !== "send") return no("This message is no longer waiting");
      open(t.do.uid);
      return { id, way: p.way === "here" || p.way === "new" ? p.way : undefined };
    },
  },
  sendBack: {
    act: true,
    clean: (p) => {
      const { uid } = u(p),
        l = relay.links().find((x) => x.to === uid && x.kind === "check");
      if (l) open(l.from);
      return { uid, confirm: yes(p.confirm) };
    },
  },
  ensemble: {
    act: true,
    spawns: (q) => q.members.length,
    clean: (p) => ({
      prompt: text(p.prompt, PROMPT, "message"),
      images: pictures(p.images),
      cwd: folder(p.cwd),
      isolate: p.isolate === true,
      members: (Array.isArray(p.members) ? p.members : []).slice(0, 5).map((m: any) => {
        const { confirm, ...s } = spec(m);
        return s;
      }),
      confirm: yes(p.confirm),
    }),
  },
  synthesize: {
    act: true,
    spawns: true,
    clean: (p) => ({
      id: text(p.id, 40, "comparison"),
      ...spec({ ...p, access: undefined }),
      instruction: maybe(p.instruction, 5000, "text"),
    }),
  },
  winner: { act: true, clean: (p) => ({ id: text(p.id, 40, "comparison"), uid: session(p.uid) }) },
  dropEnsemble: { act: true, clean: (p) => ({ id: text(p.id, 40, "comparison") }) },
  trigger: { act: true, spawns: true, clean: trigger, shape: (r) => ({ dueAt: r.dueAt }) },
  cancelTrigger: { act: true, clean: (p) => ({ id: message(p.id).id }) },
  fireTrigger: {
    act: true,
    spawns: true,
    clean: (p) => {
      const t = message(p.id);
      if (!(t.state === "armed" || t.repeat || (t.state === "missed" && t.goOn))) return no("This message is no longer waiting");
      open(t.do.uid);
      return { id: t.id, confirm: yes(p.confirm) };
    },
  },
  pauseTrigger: {
    act: true,
    spawns: (q) => (q.on ? 0 : 1),
    clean: (p) => {
      const t = message(p.id),
        on = p.on === true;
      if (!on) open(t.do.uid);
      return { id: t.id, on };
    },
    shape: (r) => ({ dueAt: r.dueAt }),
  },
  // New ones only. One that the owner knows by its name may later be sent from the Mac, to an agent with more rights than a phone can give:
  // what it says is changed there.
  promptSave: {
    act: true,
    max: 10,
    clean: (p) =>
      p.id == null
        ? { name: text(p.name, MOST.name, "name"), text: text(p.text, MOST.text, "prompt") }
        : no("Saved prompts are changed on the Mac"),
  },
  // Ideas: writing them down, reading them and going on with them. Deleting, merging, new folders and the choice of the model that reads
  // them stay on the Mac.
  ideas: { max: 30, clean: () => ({}) },
  ideaRaw: { max: 60, clean: (p) => ({ id: text(p.id, 60, "text") }) },
  ideaPour: {
    act: true,
    max: 20,
    clean: (p) => ({
      id: maybe(p.id, 60, "text"),
      text: text(p.text, LONGEST, "text"),
      at: Number.isFinite(p.at) ? +p.at : undefined,
    }),
  },
  ideaSort: { act: true, max: 10, clean: (p) => ({ id: text(p.id, 60, "text") }) },
  ideaAsIs: { act: true, clean: (p) => ({ id: text(p.id, 60, "text") }) },
  ideaTakeLeft: { act: true, clean: (p) => ({ id: text(p.id, 60, "text") }) },
  ideaSet: { act: true, clean: (p) => ({ ...idea(p), set: fields(p.set) }) },
  ideaNote: { act: true, clean: (p) => ({ ...idea(p), note: maybe(p.note, 60, "note"), text: text(p.text ?? "", 10_000, "note") }) },
  ideaTalk: {
    act: true,
    spawns: true,
    clean: (p) => {
      const a = p.account ? agent(p.account) : undefined;
      return {
        ...idea(p),
        account: a?.id,
        model: a && covered(a, model(a, p.model)),
        effort: maybe(p.effort, 20, "effort"),
        fresh: p.fresh === true,
        confirm: yes(p.confirm),
      };
    },
  },
  ideaRewrite: { act: true, max: 6, clean: idea },
  ideaSetup: { act: true, max: 6, clean: idea },
  ideaSettle: { act: true, clean: (p) => ({ ...idea(p), use: p.use === true }) },
  ideaBrief: { max: 20, clean: someIdeas, shape: ({ fresh, ...r }) => r },
  ideaPush: {
    act: true,
    spawns: true,
    clean: (p) => ({
      ...someIdeas(p),
      ...spec(p),
      cwd: folder(p.cwd),
      prompt: text(p.prompt, PROMPT, "brief"),
      images: pictures(p.images),
      worktree: p.worktree === true,
    }),
  },
  historyState: { max: 30, clean: () => ({}), shape: (r) => trimHistoryState(r) },
  historyList: {
    max: 20,
    clean: (p) => ({ limit: Math.min(200, Math.max(1, Number(p?.limit) || 120)) }),
    shape: (l) => (Array.isArray(l) ? l.map(trimHistoryEntry) : []),
  },
  historyUpdate: { act: true, max: 4, clean: () => ({}), shape: (r) => trimHistoryState(r) },
  historyStop: { act: true, max: 10, clean: () => ({}), shape: (r) => trimHistoryState(r) },
  historyRefreshOne: {
    act: true,
    max: 6,
    clean: (p) => ({ uid: normalSession(p.uid) }),
    shape: (r) => (r ? trimHistoryEntry(r) : null),
  },
  suggestState: { max: 30, clean: () => ({}), shape: (r) => trimSuggest(r) },
  suggestRun: {
    act: true,
    max: 4,
    clean: (p) => ({ scope: p?.scope === "7d" || p?.scope === "30d" ? p.scope : "all" }),
    shape: (r) => trimSuggest(r),
  },
  suggestDismiss: {
    act: true,
    max: 30,
    clean: (p) => ({ id: text(p.id, 60, "suggestion"), how: endOf(p.how) }),
    shape: (r) => trimSuggest(r),
  },
  suggestBack: { act: true, max: 30, clean: (p) => ({ id: text(p.id, 60, "suggestion") }), shape: (r) => trimSuggest(r) },
  // What waits for the owner: seen and ticked off. Dates are set, and lines put there, on the Mac.
  todo: { max: 30, clean: () => ({}) },
  todoSettle: { act: true, max: 60, clean: (p) => ({ ids: lines(p), done: p.done === true }) },
  todoBack: { act: true, max: 60, clean: (p) => ({ ids: lines(p) }) },
  // An answer to a question at the end of an answer is a message into its session, so it is closed to a phone where `send` is.
  todoAnswer: {
    act: true,
    spawns: (q) => (q.way === "new" ? 1 : 0),
    max: 20,
    clean: (p) => {
      const id = text(p.id, 300, "line");
      return {
        uid: open(answerable(id) ?? no("This cannot be answered from here. Open the session")),
        id,
        text: text(p.text, PROMPT, "answer"),
        way: p.way === "new" ? "new" : undefined,
        confirm: yes(p.confirm),
      };
    },
    shape: (r) => r && { uid: r.uid },
  },
  duplicateCheck: {
    max: 60,
    clean: (p) =>
      p.private === true
        ? { prompt: "", cwd: "", private: true }
        : {
            prompt: text(p.prompt ?? "", PROMPT, "message"),
            cwd: maybe(p.cwd, 1000, "folder") ?? "",
            ideaIds: Array.isArray(p.ideaIds) ? p.ideaIds.slice(0, 24).map((id: unknown) => text(id, 60, "idea")) : undefined,
            limit: Math.min(3, Math.max(1, Number(p.limit) || 2)),
          },
    shape: (l) => (Array.isArray(l) ? l.slice(0, 3).map(trimDuplicate) : []),
  },
};
export const allowed = () => Object.keys(RULES);

// ---------------------------------------------------------------- limits
const seen = new Map<string, number[]>();
/** At most n calls in the given time, per device and kind of call. */
function under(key: string, n: number, ms: number) {
  const t = now(),
    l = (seen.get(key) || []).filter((x) => x > t - ms);
  if (l.length >= n) return false;
  l.push(t);
  seen.set(key, l);
  return true;
}
/** Runs a request of a phone: known, permitted, within the limits, with cleaned values; the result is trimmed for the phone. */
export async function run(c: Client, m: string, p: any, key: string | null = null): Promise<unknown> {
  const r = Object.hasOwn(RULES, m) ? RULES[m] : undefined,
    d = c.device!;
  if (!r) return no("This works on the Mac only");
  if (r.act && d.scope !== "act") return no("This phone may only look");
  const many = () => no("Too many requests. Wait a moment.");
  if (!under(d.id, 600, 60_000)) return many();
  // A call that was sent again gets its first answer. It is looked up before the narrower limits, which it has passed already.
  if (r.act && key) return onlyOnce(d.id, key, () => run(c, m, p));
  if (r.max && !under(`${d.id}:${m}`, r.max, 60_000)) return many();
  const q = r.clean(p || {}, c);
  if (r.spawns) for (let n = r.spawns === true ? 1 : r.spawns(q); n > 0; n--) if (!under(`${d.id}:*`, 15, 600_000)) return many();
  const isPrivCall =
    q.private === true ||
    (typeof q.uid === "string" && hub.isPrivate(q.uid)) ||
    (Array.isArray(q.uids) && q.uids.some((x: unknown) => typeof x === "string" && hub.isPrivate(x)));
  if (r.act && !isPrivCall && !["read", "unread", "machineLoginSend", "machineLoginCancel", "machineConnected"].includes(m))
    record(d.id, m, q.uid || q.uids?.[0] || q.account || q.id || q.ids?.[0] || "");
  try {
    const v = await rpc[m](q, c);
    return r.shape ? r.shape(v, c) : v;
  } catch (e) {
    // Questions about trust, folders or money are for the Mac; the owner's own reserve can be released here.
    if (e instanceof hub.Refused && e.verdict.confirm?.some((x) => !x.key.startsWith("reserve:")))
      return no(`${e.verdict.confirm.find((x) => !x.key.startsWith("reserve:"))!.title} Answer this on the Mac.`);
    throw e;
  }
}

// ---------------------------------------------------------------- what a phone gets to see
const MAX_OUT = 6000;
const trimRecap = (r: any) => (r ? { ...r, text: r.text?.slice(0, 8000), error: r.error?.slice(0, 400) } : null);
const trimHistoryState = (s: any) => (s ? { ...s, path: undefined, error: s.error?.slice(0, 400) } : null);
const trimHistoryEntry = (e: any) => ({ ...e, done: e.done?.slice(0, 1200), open: e.open?.slice(0, 900) });
const trimDuplicate = (m: any) => ({
  ...m,
  title: m.title?.slice(0, 160),
  reason: m.reason?.slice(0, 180),
  sharedTerms: Array.isArray(m.sharedTerms) ? m.sharedTerms.slice(0, 6) : [],
});
const trimSuggest = (s: any) =>
  s
    ? {
        ...s,
        error: s.error?.slice(0, 400),
        // The list has no end on the Mac. The latest are first, and nobody goes through more than these on a phone.
        continue: (s.continue || []).slice(0, 40),
        fresh: (s.fresh || []).slice(0, 40),
      }
    : null;
/** Very long tool output is shortened: phones are often on mobile data. Requests for a decision are never shortened. */
function item(i: Item): Item {
  if (i.k !== "tool") return i;
  const o = { ...i };
  if (o.out && o.out.length > MAX_OUT) {
    o.outCut = Math.max(o.outCut || 0, o.out.length);
    o.out = o.out.slice(0, MAX_OUT) + "\n…";
  }
  if (o.input && o.input.length > MAX_OUT) o.input = o.input.slice(0, MAX_OUT) + "\n…";
  if (o.files?.some((f) => f.diff.length > 20_000))
    o.files = o.files.map((f) => (f.diff.length > 20_000 ? { ...f, diff: f.diff.slice(0, f.diff.lastIndexOf("\n", 20_000)) + "\n⋯" } : f));
  return o;
}
export const forPhone = (s: Session): Session => ({
  ...s,
  path: undefined,
  pid: undefined,
  pending: s.pending.map((p) => ({ ...p, choices: choices(s, p) })),
});
const relevant = (s: Session) => s.origin !== "automated" || s.status !== "idle" || s.pinned;
const monitor = ({ path: _p, action, ...m }: Monitor, act = false): Monitor => ({
  ...m,
  ...(act && action?.id?.startsWith("login-machine:") ? { action } : {}),
});
const computer = (m: Machine, act = false): Machine => ({
  ...m,
  can: { shells: [], files: false, ...(act && m.can.login ? { login: true } : {}) },
});
const settings = (p: Prefs) => ({ ...p, policyOk: {}, allowMetered: false });
const person = (a: Account) => ({
  id: a.id,
  provider: a.provider,
  label: a.label,
  badge: a.badge,
  color: a.color,
  family: a.family,
  group: a.group,
  seat: a.seat && {},
  enabled: a.enabled,
  installed: a.installed,
  signedOut: a.signedOut && { since: a.signedOut.since, why: "" },
  history: a.history,
  policy: a.policy?.note ? { note: a.policy.note } : undefined,
  bin: "",
  terminal: "",
});
const abilities = (id: string, c: AccountCaps | null | undefined) =>
  c && { ...c, access: c.access.filter((x) => LEVELS.indexOf(x) <= top(id)), models: c.models.filter((m) => !m.metered) };
/** Messages as they are. Of a schedule that starts sessions: that it exists, when, and how it went; not what it asks. */
const messages = (l: Trigger[]) =>
  l.flatMap((t): Trigger[] =>
    t.do.type === "send"
      ? [t]
      : t.do.type === "start" && t.repeat
        ? [{ ...t, do: { type: "start", spec: { account: t.do.spec.account, cwd: t.do.spec.cwd, prompt: "" } } }]
        : [],
  );
function boot(b: any, act = false) {
  const list = (b.sessions as Session[]).filter(relevant),
    keep = new Set(b.links.flatMap((l: any) => [l.from, l.to]));
  return {
    version: b.version,
    home: HOME,
    accounts: b.accounts.map(person),
    sessions: list.filter((s, n) => n < 400 || s.pinned || s.idea || s.private || s.status !== "idle" || keep.has(s.uid)).map(forPhone),
    caps: Object.fromEntries(Object.entries(b.caps).map(([k, v]) => [k, abilities(k, v as AccountCaps)])),
    quotas: b.quotas,
    prefs: settings(b.prefs),
    links: b.links,
    ensembles: b.ensembles,
    triggers: messages(b.triggers),
    prompts: b.prompts,
    folders: b.folders,
    paints: b.paints,
    systems: b.systems.map((m: Monitor) => monitor(m, act)),
    machines: b.machines.map((m: Machine) => computer(m, act)),
    watches: b.watches,
    notices: b.notices,
    lease: b.lease,
    history: trimHistoryState(b.history),
    suggest: trimSuggest(b.suggest),
    todo: b.todo,
    indexing: b.indexing,
  };
}
/** An event as this phone may see it, or null. */
export function event(e: any, c: Client): unknown {
  switch (e.t) {
    case "sessions": {
      const list = e.list.filter(relevant).map(forPhone);
      return list.length ? { t: e.t, list } : null;
    }
    case "items":
      return c.subs.has(e.uid) ? { ...e, items: e.items.map(item) } : null;
    case "film":
      return { t: "film", film: tooling(e.film) };
    case "pictures":
    case "drop":
    case "reset":
      return c.subs.has(e.uid) ? e : null;
    case "recap":
      return c.subs.has(e.uid) ? { ...e, recap: trimRecap(e.recap) } : null;
    case "history":
      return { t: "history", state: trimHistoryState(e.state) };
    case "suggest":
      return { t: "suggest", state: trimSuggest(e.state) };
    case "gone":
    case "badge":
    case "quotas":
    case "links":
    case "watches":
    case "ensembles":
    case "indexing":
    case "prompts":
    case "folders":
    case "toast":
    case "notices":
    case "ideas":
    case "todo":
    case "lease":
      return e;
    case "notify":
      return e.seen ? null : e;
    case "caps":
      return { t: e.t, account: e.account, caps: abilities(e.account, e.caps) };
    case "prefs":
      return { t: e.t, prefs: settings(e.prefs) };
    case "accounts":
      return { t: e.t, list: e.list.map(person) };
    case "triggers":
      return { t: e.t, list: messages(e.list) };
    case "systems":
      return { t: e.t, list: e.list.map((m: Monitor) => monitor(m, c.device?.scope === "act")) };
    case "machines":
      return { t: e.t, list: e.list.map((m: Machine) => computer(m, c.device?.scope === "act")) };
    default:
      return null;
  }
}
/** For the activity list on the Mac. */
export const described = (target: string) =>
  hub.view(target)?.title || titleOf(target) || textOf(target) || (target.startsWith("/") ? tilde(target) : target);
