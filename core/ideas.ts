// The owner's ideas. What they pour out is stored first, word for word, and never changed. Then a model sorts it into entries: with
// nothing but that text and the titles of what is there already. These are private thoughts, so the company's account never gets them
// unless the owner has chosen it for that. An entry can be talked about, in a session that stands next to it and not among the others, and
// it can become a project: a normal session that begins with a brief.
import { existsSync, mkdirSync, realpathSync, rmdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { byExpiry, outlook, thinkerOf, type Outlook } from "./advice.ts";
import { account, accounts, prefs, setPrefs } from "./config.ts";
import { db } from "./db.ts";
import * as hub from "./hub.ts";
import { NoAnswer, endQuestions, once } from "./oneshot.ts";
import { check, isMetered, missing, unasked } from "./policy.ts";
import { quotaOf, quotas, reserved } from "./quota.ts";
import { reads } from "./relay.ts";
import {
  KINDS,
  REWRITE,
  SETUP,
  SORT,
  STAGES,
  briefOf,
  briefOfAll,
  opening,
  readRewrite,
  readSetup,
  readSorted,
  rewriteQuestion,
  setupQuestion,
  slug,
  sortQuestion,
  titleOfAll,
  type Entry,
  type Idea,
  type Kind,
  type Said,
  type Stage,
} from "./sorting.ts";
import type { Access, Account, ModelInfo, StartSpec } from "./types.ts";
import { DATA, HOME, IDEAS, clip, ensureDir, expand, log, now, oneLine, rid, tilde, within } from "./util.ts";

/** What the owner has poured out in one go. */
export interface Pour {
  id: string;
  at: number;
  text: string;
  /** The phone or the agent it came from. */ from?: string;
  state: "waiting" | "sorted";
  /** A model is at it. Never stored. */ busy?: boolean;
  /** Why it is not sorted yet. */ why?: string;
  /** Failed attempts, the account of the last one, and when the next one is due; null: not by itself anymore. */ tries: number;
  last?: string;
  next?: number | null;
  /** What came of it. */ made?: { id: string; added: boolean }[];
  /** Sentences that no entry has taken up. */ left?: string[];
  by?: string;
  done?: number;
}
/** The model that is asked now, or why there is none. */
export interface Sorter {
  account?: string;
  model?: string;
  name?: string;
  why?: string;
}
export const LONGEST = 20_000;
const WAIT = Number(process.env.BATON_IDEAS_WAIT) || 60_000,
  /** After an answer that could not be used. Then it waits for the owner. */ LATER = [10, 60, 360].map((m) => m * WAIT),
  SHOWN = 10 * 60_000, // how long the page says what became of a text
  NOTEBOOK = 150; // entries the model gets to see
const fault = (why: string) => Object.assign(new Error(why), { expected: true });

// ---------------------------------------------------------------- store
const ideas = new Map<string, Idea>(),
  pours = new Map<string, Pour>(),
  dirty = new Set<string>(),
  gone = new Set<string>();
let tell: Timer | null = null;
const latest = () => [...ideas.values()].sort((a, b) => b.updated - a.updated);
const shown = () => [...pours.values()].filter((p) => p.state === "waiting" || p.done! > now() - SHOWN).sort((a, b) => b.at - a.at);
/** Clients get what has changed, together. */
function changed(id?: string) {
  if (id) dirty.add(id);
  tell ??= setTimeout(() => {
    tell = null;
    hub.emit({ t: "ideas", list: [...dirty].flatMap((x) => ideas.get(x) ?? []), gone: [...gone], pours: shown(), sorter: sorter() });
    dirty.clear();
    gone.clear();
  }, 30);
}
function save(i: Idea, fresh = true) {
  if (fresh) i.updated = now();
  const { busy, ...x } = i;
  ideas.set(i.id, i);
  db.query("INSERT INTO ideas VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,data=excluded.data").run(
    i.id,
    i.at,
    i.updated,
    JSON.stringify(x),
  );
  changed(i.id);
}
/** The text stands in a column of its own that is written once. */
function keep(p: Pour) {
  const { id, at, text, from, state, busy, ...x } = p;
  pours.set(id, p);
  db.query("INSERT INTO pours VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,data=excluded.data").run(
    id,
    at,
    text,
    from ?? null,
    state,
    JSON.stringify(x),
  );
  changed();
}
const row = (r: any): Pour => ({ ...JSON.parse(r.data), id: r.id, at: r.at, text: r.text, from: r.from_ || undefined, state: r.state });
const need = (id: unknown): Idea => {
  const i = ideas.get(String(id));
  if (!i) throw fault("This entry no longer exists");
  return i;
};
export const titleOf = (id: string) => ideas.get(id)?.title;
export const ideaOf = (id: string) => ideas.get(id);
export const openIdeas = () => latest().filter((i) => i.stage === "open");
const categories = () => [
  ...new Set(
    latest()
      .map((i) => i.category)
      .filter(Boolean),
  ),
];
/** The spelling that is in use already. */
const spelled = (c: string) => categories().find((x) => x.toLowerCase() === c.toLowerCase()) ?? c;
const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
const paragraphs = (...l: string[]) =>
  l
    .map((x) => x.trim())
    .filter(Boolean)
    .join("\n\n");
const blank = (at: number, x: Partial<Idea> = {}): Idea => ({
  id: rid(),
  at,
  updated: now(),
  title: "",
  text: "",
  kind: "thought",
  category: "",
  stage: "open",
  step: "",
  setup: "",
  open: [],
  decided: [],
  words: [],
  notes: [],
  related: [],
  ...x,
});
/** An entry without a model: the owner's words, and their beginning as the title. */
const plain = (text: string) => {
  const first = text.trim().split("\n")[0];
  return { title: oneLine(first, 70), text: text.trim() === first && first.length <= 70 ? "" : text.trim() };
};
function relate(a: Idea, b?: Idea) {
  if (!b || a === b) return;
  a.related = union(a.related, [b.id]);
  b.related = union(b.related, [a.id]);
}

// ---------------------------------------------------------------- who sorts
/** Accounts that have just refused, although nothing that is known about them says so. */
const resting = new Map<string, number>();
/** The model of an account that is asked. The owner's own machines have no small and large ones, only what is there. */
const fitting = (a: Account): ModelInfo | undefined => {
  const l = hub.capsOf(a.id)?.models || [];
  return thinkerOf(l) ?? (["claude", "codex", "acp"].includes(a.provider) ? undefined : (l.find((m) => m.isDefault) ?? l[0]));
};
const outlookOf = (a: Account, model = "", q = quotaOf(a.id)): Outlook =>
  a.signedOut || !q
    ? { state: a.signedOut ? "out" : "unknown", week: null, five: null }
    : // A reserve that the owner has released for this window does not count.
      outlook(q, model, reserved(a.id, model).length ? prefs.reserve[a.id] : undefined);
const WHY = { out: "is signed out", spent: "is at its limit", kept: "is down to what you keep for yourself" };
/** Why this account cannot be asked right now. */
function hindrance(a: Account, m: ModelInfo | undefined, cwd: string, o = outlookOf(a, m?.id)): string | undefined {
  const v = check({ account: a.id, cwd });
  if (v.refuse) return v.refuse;
  if (v.confirm) return `${a.label} needs your yes first, in Settings`;
  if (!m) return `${a.label} has not said which models it has`;
  const lacks = missing(a, m.id);
  if (lacks) return lacks;
  if (m.metered || isMetered(a, m.id)) return `${m.name} bills per token`;
  if (o.state !== "ok" && o.state !== "unknown") return `${a.label} ${WHY[o.state]}`;
  if ((resting.get(a.id) || 0) > now()) return `${a.label} did not answer`;
}
interface Pick_ {
  account: Account;
  model: ModelInfo;
}
/** The model that gets the next text. "not": accounts that have been tried for it. */
function choose(not = new Set<string>()): Pick_ | { why: string } {
  const own = prefs.ideas.account;
  if (own) {
    // What the owner has chosen is not replaced by something else: these are private thoughts, and the choice says who may read them.
    const a = account(own);
    if (!a) return { why: "The agent that you chose for this no longer exists" };
    const m = hub.capsOf(a.id)?.models.find((x) => x.id === prefs.ideas.model) ?? fitting(a),
      why = hindrance(a, m, IDEAS);
    return why || not.has(a.id) ? { why: why ?? `${a.label} did not answer` } : { account: a, model: m! };
  }
  // By itself the company's account only if the owner allows that, and no model on this Mac: loading one can take most of its memory. Nor an agent whose tools
  // cannot be taken away beforehand (ACP): what is poured out here can come from elsewhere.
  const known = quotas(),
    l = accounts
      .filter((a) => a.enabled && a.installed && a.group !== "institutional" && unasked(a) && ["claude", "codex"].includes(a.provider))
      .flatMap((a) => {
        const m = fitting(a);
        return m
          ? [
              {
                a,
                m,
                account: a.id,
                verdict: "ok" as const,
                ...outlookOf(
                  a,
                  m.id,
                  known.find((q) => q.account === a.id),
                ),
              },
            ]
          : [];
      });
  if (!l.length) return { why: "None of your agents has a model for this" };
  // The owner wants Claude's middle model for this. Another family answers when no Claude account can.
  const claude = (x: { a: Account }) => Number(x.a.provider === "claude"),
    free = l
      .filter((x) => !not.has(x.account) && !hindrance(x.a, x.m, IDEAS, x))
      .sort((x, y) => claude(y) - claude(x) || byExpiry(x, y))[0];
  return free ? { account: free.a, model: free.m } : { why: "No model can be used for this right now" };
}
export function sorter(): Sorter {
  const c = choose();
  return "why" in c ? c : { account: c.account.id, model: c.model.id, name: c.model.name };
}
const lightly = (m: ModelInfo) => (m.efforts?.includes("low") ? "low" : undefined);
/** An account that is at its limit is not asked again before that ends. */
const rests = (a: Account, x: NoAnswer) =>
  x.why === "limit" && resting.set(a.id, Math.min(x.until || now() + 15 * WAIT, now() + 6 * 3600_000));

// ---------------------------------------------------------------- pouring and sorting
/**
 * Takes a thought of the owner, from wherever it comes: the page, the phone, or later an agent. It is stored before anything else happens.
 * With an id of the sender's own, the same text is taken once however often it arrives.
 */
export function pour(text: string, from?: string, o: { id?: string; at?: number } = {}): string {
  if (!text.trim()) throw fault("There is nothing to keep");
  if (text.length > LONGEST) throw fault("This is too long for one go. Split it, or give it to a new session");
  const id = o.id && /^[\w-]{8,60}$/.test(o.id) ? o.id : rid();
  if (db.query("SELECT 1 FROM pours WHERE id=?").get(id)) return id;
  const at = o.at && o.at > now() - 90 * 86400_000 && o.at < now() ? Math.round(o.at) : now();
  keep({ id, at, text, from: from && oneLine(from, 60), state: "waiting", tries: 0 });
  kick(10);
  return id;
}
let working = false,
  soon: Timer | null = null;
/** Looks whether something waits and whether somebody can sort it. */
function kick(ms = 300) {
  soon ??= setTimeout(() => {
    soon = null;
    work().catch((e) => log("ideas", e));
  }, ms);
}
/** One text after the other: the second one may go on with what the first has brought. */
async function work() {
  if (working) return;
  working = true;
  try {
    for (;;) {
      const p = [...pours.values()]
        .filter((x) => x.state === "waiting" && x.next !== null && (x.next ?? 0) <= now())
        .sort((a, b) => a.at - b.at)[0];
      if (!p || !(await sort(p))) return;
    }
  } finally {
    working = false;
  }
}
/** False when nobody can sort now. */
async function sort(p: Pour): Promise<boolean> {
  const tried = new Set<string>();
  for (;;) {
    // After an answer that could not be used somebody else is asked first.
    const other = p.last && !tried.has(p.last) ? choose(new Set([...tried, p.last])) : undefined,
      c = other && !("why" in other) ? other : choose(tried);
    if ("why" in c) {
      if (p.why !== c.why) keep(Object.assign(p, { why: c.why }));
      return false;
    }
    const known = latest()
        .filter((i) => i.stage === "open" || i.stage === "started")
        .slice(0, NOTEBOOK),
      ask = {
        at: p.at,
        text: p.text,
        categories: categories(),
        notebook: known.map((i, n) => ({ id: `e${n + 1}`, title: i.title, category: i.category, state: i.stage })),
      };
    p.busy = true;
    changed();
    try {
      const r = await once(
        { account: c.account, model: c.model.id, effort: lightly(c.model), system: SORT, text: sortQuestion(ask) },
        (answer, last) => readSorted(answer, ask, last),
      );
      p.busy = undefined;
      if (pours.get(p.id) === p && p.state === "waiting") apply(p, r.entries, r.left, known, c.model.name);
      return true;
    } catch (e) {
      const x = e as NoAnswer;
      p.busy = undefined;
      if (x.why === "closing") return false; // nobody answers anymore; the text waits for the next start
      if (pours.get(p.id) !== p || p.state !== "waiting") return true;
      if (x.why === "limit" || x.why === "login") {
        tried.add(c.account.id);
        rests(c.account, x);
        continue;
      }
      if (x.why === "network") {
        for (const a of accounts) if (a.provider === c.account.provider) tried.add(a.id);
        if (!("why" in choose(tried))) continue;
      }
      log("idea not sorted", c.account.id, c.model.id, x.message);
      const next = LATER[p.tries];
      keep(
        Object.assign(p, {
          tries: p.tries + 1,
          last: c.account.id,
          next: next ? now() + next : null,
          why: `${c.model.name}: ${x.message}`,
        }),
      );
      return true;
    } finally {
      changed();
    }
  }
}
/** Takes over what the model has made of a text. */
function apply(p: Pour, entries: Entry[], left: string[], known: Idea[], by: string) {
  const at = now(),
    made: { i: Idea; added: boolean }[] = [];
  db.transaction(() => {
    for (const e of entries) {
      const old = e.extend ? ideas.get(known[+e.extend.slice(1) - 1]?.id) : undefined, // it may have been deleted meanwhile
        note = e.thoughts ? [{ id: rid(), at, by, text: e.thoughts }] : [],
        words = { pour: p.id, at: p.at, text: e.words, from: p.from };
      if (old) {
        old.text = paragraphs(old.text, e.text);
        old.words.push({ ...words, added: e.text });
        old.notes.push(...note);
        old.open = union(old.open, e.open);
        old.step ||= e.step;
        old.setup ||= e.setup;
        made.push({ i: old, added: true });
      } else
        made.push({
          i: blank(p.at, {
            title: e.title || oneLine(e.text, 70),
            text: e.text,
            kind: e.kind,
            category: spelled(e.category),
            step: e.step,
            setup: e.setup,
            open: e.open,
            words: [words],
            notes: note,
          }),
          added: false,
        });
    }
    entries.forEach((e, n) => {
      for (const r of e.related) {
        const m = /^(#|e)(\d+)$/.exec(r);
        if (m) relate(made[n].i, m[1] === "#" ? made[+m[2] - 1]?.i : ideas.get(known[+m[2] - 1]?.id));
      }
    });
    // Also those that are only named as related have changed.
    for (const { i } of made) save(i);
    for (const { i } of made) for (const r of i.related) if (ideas.has(r) && !made.some((m) => m.i.id === r)) save(ideas.get(r)!, false);
    keep(
      Object.assign(p, {
        state: "sorted",
        done: at,
        by,
        made: [...new Map(made.map((m) => [m.i.id, { id: m.i.id, added: m.added }])).values()],
        left: left.length ? left : undefined,
        why: undefined,
        next: undefined,
      }),
    );
  })();
}
const waiting = (id: unknown): Pour => {
  const p = pours.get(String(id));
  if (p?.state !== "waiting") throw fault("This is sorted already");
  return p;
};
/** The owner asks for it, so earlier failures do not count. */
function again(id: unknown) {
  const p = waiting(id);
  Object.assign(p, { tries: 0, next: undefined, why: undefined });
  resting.clear();
  keep(p);
  kick(10);
}
/** Makes an entry of a text as it stands. */
function asIs(id: unknown): string {
  const p = waiting(id);
  if (p.busy) throw fault("A model is sorting this right now");
  const i = blank(p.at, { ...plain(p.text), words: [{ pour: p.id, at: p.at, text: p.text, from: p.from }] });
  save(i);
  keep(Object.assign(p, { state: "sorted", done: now(), made: [{ id: i.id, added: false }], why: undefined }));
  return i.id;
}
/** Sentences that the model has left out become an entry after all. */
function takeLeft(id: unknown): string {
  const p = pours.get(String(id));
  if (!p?.left?.length) throw fault("Nothing is left of this text");
  const text = p.left.join("\n"),
    i = blank(p.at, { ...plain(text), words: [{ pour: p.id, at: p.at, text, from: p.from }] });
  save(i);
  keep(Object.assign(p, { left: undefined, made: [...(p.made || []), { id: i.id, added: false }] }));
  return i.id;
}
function forget(pourId: string) {
  pours.delete(pourId);
  db.query("DELETE FROM pours WHERE id=?").run(pourId);
  changed();
}
function raw(id: unknown) {
  const r = db.query("SELECT id,at,text,source from_,state,data FROM pours WHERE id=?").get(String(id));
  if (!r) throw fault("The text is no longer there");
  const { text, at, from } = row(r);
  return { text, at, from };
}

// ---------------------------------------------------------------- changing entries by hand
const text = (v: unknown, max: number, what: string): string => {
  if (typeof v !== "string") throw fault(`Missing: ${what}`);
  if (v.length > max) throw fault(`Too long: ${what}`);
  return v.trim();
};
const lines = (v: unknown, what: string) =>
  Array.isArray(v) ? [...new Set(v.map((x) => text(x, 1000, what)).filter(Boolean))].slice(0, 40) : text(v, 0, what).split("\n");
function change(id: unknown, set: any) {
  const i = need(id),
    s = set && typeof set === "object" ? set : {};
  if (s.title !== undefined) {
    i.title = oneLine(text(s.title, 300, "title"), 200) || i.title;
    sameName(i);
  }
  if (s.text !== undefined) i.text = text(s.text, 40_000, "text");
  if (s.step !== undefined) i.step = text(s.step, 2000, "first step");
  if (s.setup !== undefined) i.setup = text(s.setup, 2000, "model");
  if (s.category !== undefined) i.category = spelled(oneLine(text(s.category, 200, "category"), 40));
  if (s.kind !== undefined) {
    if (!KINDS.includes(s.kind)) throw fault("Unknown kind");
    i.kind = s.kind as Kind;
  }
  if (s.stage !== undefined) {
    if (!STAGES.includes(s.stage)) throw fault("Unknown state");
    i.stage = s.stage as Stage;
  }
  if (s.open !== undefined) i.open = lines(s.open, "questions");
  if (s.decided !== undefined) i.decided = lines(s.decided, "decisions");
  if (s.unrelate !== undefined) {
    const o = ideas.get(String(s.unrelate));
    i.related = i.related.filter((r) => r !== s.unrelate);
    if (o) {
      o.related = o.related.filter((r) => r !== i.id);
      save(o, false);
    }
  }
  save(i);
}
/** Adds a note, changes one, or removes it when nothing is left of it. */
function note(id: unknown, noteId: unknown, t: unknown) {
  const i = need(id),
    v = text(t, 10_000, "note"),
    n = noteId ? i.notes.find((x) => x.id === noteId) : undefined;
  if (noteId && !n) throw fault("This note no longer exists");
  if (n && v) n.text = v;
  else if (n) i.notes = i.notes.filter((x) => x !== n);
  else if (v) i.notes.push({ id: rid(), at: now(), text: v });
  save(i);
}
/** Puts one entry into another. Nothing of either is lost. */
function merge(id: unknown, into: unknown): string {
  const a = need(id),
    b = need(into);
  if (a === b) throw fault("Choose another entry");
  b.text = paragraphs(b.text, a.text === b.text ? "" : paragraphs(a.title.toLowerCase() === b.title.toLowerCase() ? "" : a.title, a.text));
  b.words = [...b.words, ...a.words].sort((x, y) => x.at - y.at);
  b.notes = [...b.notes, ...a.notes].sort((x, y) => x.at - y.at);
  b.open = union(b.open, a.open);
  b.decided = union(b.decided, a.decided);
  b.step ||= a.step;
  b.setup ||= a.setup;
  if (a.session) {
    if (!b.session) Object.assign(b, { session: a.session, stage: b.stage === "open" ? a.stage : b.stage });
    unlink(a, b);
    a.session = undefined;
  }
  if (!b.chat && a.chat) {
    Object.assign(b, { chat: a.chat, before: a.before, dir: a.dir, settled: a.settled });
    hub.adopt(a.chat, { idea: b.id });
    a.chat = undefined;
  }
  for (const r of a.related) relate(b, ideas.get(r));
  leave(a);
  save(b);
  return b.id;
}
/** One of the owner's texts was put into the wrong entry: it gets its own. */
function split(id: unknown, n: unknown): string {
  const i = need(id),
    w = i.words[Number(n)];
  if (!w || i.words.length < 2) throw fault("This is the only text of the entry");
  const x = blank(w.at, { ...plain(w.added || w.text), category: i.category, words: [{ ...w, added: undefined }] });
  i.words = i.words.filter((y) => y !== w);
  if (w.added) i.text = paragraphs(...`\n\n${i.text}`.split(`\n\n${w.added}`));
  relate(x, i);
  save(x);
  save(i);
  return x.id;
}
/** A conversation that belongs to no entry anymore is an ordinary session in the archive, so that it can still be found. */
const retired = (uid: string) => {
  hub.adopt(uid, { idea: undefined });
  hub.archive(uid, true);
};
/** The project of an entry leads to the one that has taken it in, or no longer to any. Where there are several, all keep their numbers. */
function unlink(i: Idea, to?: Idea) {
  const l = hub.conf(i.session!).ideas?.map((x) => (to && x === i.id ? to.id : x));
  hub.adopt(i.session!, l ? { ideas: l, from: l.find((x) => x !== i.id && ideas.has(x)) } : { from: to?.id });
}
/** The entry leaves the list, and its conversation goes to the archive. */
function leave(i: Idea) {
  ideas.delete(i.id);
  db.query("DELETE FROM ideas WHERE id=?").run(i.id);
  for (const o of ideas.values())
    if (o.related.includes(i.id)) {
      o.related = o.related.filter((r) => r !== i.id);
      save(o, false);
    }
  if (i.session && hub.rowOf(i.session)) unlink(i);
  if (i.chat && hub.rowOf(i.chat)) retired(i.chat);
  gone.add(i.id);
  changed();
}
/** Deleted means deleted: also the text it came from goes, unless another entry comes from it as well. */
function remove(id: unknown) {
  const i = need(id);
  leave(i);
  for (const w of i.words) if (![...ideas.values()].some((o) => o.words.some((x) => x.pour === w.pour))) forget(w.pour);
}
/** Gives a category another name. If that one is in use, the two become one. */
function category(from: unknown, to: unknown) {
  const name = spelled(oneLine(text(to, 200, "category"), 40));
  if (!name) throw fault("The category needs a name");
  for (const i of ideas.values())
    if (i.category === from) {
      i.category = name;
      save(i, false);
    }
}

// ---------------------------------------------------------------- talking about an entry
const chatOf = (i: Idea) => (i.chat ? hub.view(i.chat) : null);
/** The conversation is called like its entry: that is what a notice says, and what a search finds. */
const sameName = (i: Idea) => void (i.chat && hub.rowOf(i.chat) && hub.rename(i.chat, i.title));
/** The session in which this entry is talked about. The first time, or with "fresh", a new one begins. */
async function talk(
  id: unknown,
  o: { account?: string; model?: string; effort?: string; fresh?: boolean; confirm?: string[] },
): Promise<string> {
  const i = need(id),
    old = chatOf(i);
  if (old && !o.fresh) return old.uid;
  let a = o.account ? account(o.account) : undefined,
    model = o.model;
  if (!a) {
    const c = choose();
    if ("why" in c) throw fault(`${c.why}. Choose who you want to talk with`);
    a = c.account;
    model = c.model.id;
  } else model ??= fitting(a)?.id;
  const cwd = ensureDir((i.dir ??= join(IDEAS, `${slug(i.title) || "idea"}-${rid(4)}`))),
    chosen = !!a.policy && prefs.ideas.account === a.id && check({ account: a.id, cwd: IDEAS }).ok, // for all ideas, so not asked about for each
    uid = await hub.start({
      account: a.id,
      model,
      effort: o.effort,
      cwd,
      prompt: opening(i),
      title: i.title,
      // Claude's own way to ask is the right one here; the write-blocked "auto" of a review would let it work instead of talk.
      access: a.provider === "claude" ? "ask" : reads(a),
      readOnly: true,
      idea: i.id,
      confirm: [...(o.confirm || []), ...(chosen ? [`folder:${a.id}|${realpathSync(cwd)}`] : [])],
    });
  if (old) retired(old.uid);
  hub.rename(uid, i.title);
  i.chat = uid;
  i.before = i.settled = undefined;
  save(i);
  return uid;
}
/** Who said what in the conversation, without the first message of each session: it holds the entry, or what was said before. */
async function said(i: Idea, after = 0): Promise<Said[]> {
  const out: (Said & { ts: number })[] = [];
  for (const uid of [...(i.before || []), i.chat]) {
    if (!uid || !hub.rowOf(uid)) continue;
    const l = (await hub.transcript(uid, true)).items.flatMap((x): (Said & { ts: number })[] =>
      x.k === "user" ? [{ who: "person", text: x.text, ts: x.ts }] : x.k === "text" ? [{ who: "ai", text: x.text, ts: x.ts }] : [],
    );
    out.push(...l.slice(l.findIndex((x) => x.who === "person") + 1));
  }
  return out.filter((x) => x.ts > after).map(({ ts, ...x }) => x);
}
/** The end of a long conversation, as much as such a model reads well. */
const tail = (l: Said[], max: number) => {
  const out: Said[] = [];
  let n = 0;
  for (const x of [...l].reverse()) {
    const t = clip(x.text, 8000);
    if ((n += t.length) > max) break;
    out.unshift({ ...x, text: t });
  }
  return out;
};
/** A model writes the entry anew from the conversation. What it writes is shown to the owner and changes nothing yet. */
async function rewrite(id: unknown) {
  const i = need(id),
    s = chatOf(i),
    a = s && account(s.account);
  if (!s || !a) throw fault("There is no conversation about this entry");
  if (i.busy) throw fault("A model is writing already");
  // The conversation goes to nobody but the account that has held it.
  const l = await said(i),
    m = fitting(a) ?? hub.capsOf(a.id)?.models.find((x) => x.id === s.model),
    why = hindrance(a, m, s.cwd);
  if (!l.some((x) => x.who === "person")) throw fault("Say something first, then there is something to take over");
  if (why) throw fault(why);
  i.busy = true;
  changed(i.id);
  try {
    const at = now(),
      r = await once(
        { account: a, model: m!.id, effort: lightly(m!), system: REWRITE, text: rewriteQuestion(i, tail(l, 60_000), at) },
        (answer, last) => readRewrite(answer, last, i.open),
      );
    if (ideas.get(i.id) === i) i.rewrite = { ...r, setup: r.setup || i.setup, at, by: m!.name };
  } catch (e) {
    throw e instanceof NoAnswer ? fault(`${m!.name}: ${e.message}`) : e;
  } finally {
    i.busy = undefined;
    if (ideas.get(i.id) === i) save(i, false);
  }
}
/** Asks for the sentence on model and effort alone: for entries that have none, or that have changed since. */
async function recommend(id: unknown) {
  const i = need(id),
    tried = new Set<string>();
  if (i.busy) throw fault("A model is writing already");
  i.busy = true;
  changed(i.id);
  try {
    for (;;) {
      const c = choose(tried);
      if ("why" in c) throw fault(c.why);
      try {
        const s = await once(
          { account: c.account, model: c.model.id, effort: lightly(c.model), system: SETUP, text: setupQuestion(i) },
          readSetup,
        );
        if (ideas.get(i.id) === i) i.setup = s;
        return;
      } catch (e) {
        if (!(e instanceof NoAnswer)) throw e;
        if (e.why === "network") {
          for (const a of accounts) if (a.provider === c.account.provider) tried.add(a.id);
          if (!("why" in choose(tried))) continue;
          throw fault(`${c.model.name}: ${e.message}`);
        }
        if (e.why !== "limit" && e.why !== "login") throw fault(`${c.model.name}: ${e.message}`);
        rests(c.account, e);
        tried.add(c.account.id);
      }
    }
  } finally {
    i.busy = undefined;
    if (ideas.get(i.id) === i) save(i, false);
  }
}
/** The owner's word about it. */
function settle(id: unknown, use: boolean) {
  const i = need(id),
    r = i.rewrite;
  if (!r) throw fault("There is no proposal anymore");
  if (use) {
    const { note: n, at, by, answered, ...x } = r;
    Object.assign(i, x);
    sameName(i);
    if (n) i.notes.push({ id: rid(), at, by, text: n });
    i.settled = at;
    i.agreed = now();
  }
  i.rewrite = undefined;
  save(i, use);
}

// ---------------------------------------------------------------- becoming a project
const here = () => hub.all().filter((s) => !s.place);
/** Where projects live on this Mac: next to most of the others. */
function home(): string {
  const n = new Map<string, number>();
  for (const p of new Set(here().map((s) => s.project)))
    if (within(p, HOME) && p !== HOME && !within(p, DATA)) n.set(dirname(p), (n.get(dirname(p)) || 0) + 1);
  const top = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? HOME,
    own = join(top, "projects");
  return existsSync(own) ? own : top;
}
/** Names of categories that say nothing about a folder. */
const GENERAL = /^(projects?|ideas?|things?|work|general|notes?|tasks?|todos?|personal|private|other|misc|apps?|tools?)$/;
/** A folder that fits: where this category has gone before, or a project of that name. */
function near(i: Idea): string | undefined {
  const there = (p?: string) => !!p && p !== "scratch" && !within(p, DATA) && existsSync(p),
    before = latest().find((x) => x !== i && x.category === i.category && x.session && there(hub.view(x.session)?.project)),
    words = slug(i.category)
      .split("-")
      .filter((w) => w.length > 3 && !GENERAL.test(w));
  if (before) return hub.view(before.session!)!.project;
  return here()
    .sort((a, b) => b.updated - a.updated)
    .map((s) => s.project)
    .find((p) => there(p) && words.some((w) => slug(basename(p)).split("-").includes(w)));
}
const TOGETHER = 24; // more than a session can keep in mind
/** The entries that become one project, in the order in which they were chosen. */
const several = (ids: unknown): Idea[] => {
  const l = [...new Set(Array.isArray(ids) ? ids : [ids])].map(need);
  if (!l.length) throw fault("Choose at least one entry");
  if (l.length > TOGETHER) throw fault(`One project takes up to ${TOGETHER} entries`);
  return l;
};
const nameOf = (l: Idea[]) => (l.length > 1 ? titleOfAll(l) : l[0].title);
/** The folder that fits most of them. */
function nearest(l: Idea[]): string | undefined {
  const n = new Map<string, number>();
  for (const p of l.map(near)) if (p) n.set(p, (n.get(p) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}
/** Everything the sheet needs that makes a project of an entry, or of several. */
async function brief(ids: unknown) {
  const l = several(ids),
    dir = home(),
    same = l.length > 1 && l.every((i) => i.category === l[0].category) && slug(l[0].category),
    name = same ? `${same}-ideas` : slug(nameOf(l)) || "new-project",
    talks = await Promise.all(l.map(async (i) => ({ idea: i, talk: await said(i, i.settled) })));
  let fresh = join(dir, name);
  for (let n = 2; existsSync(fresh); n++) fresh = join(dir, `${name}-${n}`);
  return {
    title: nameOf(l),
    text: l.length > 1 ? briefOfAll(talks) : briefOf(l[0], talks[0].talk),
    near: nearest(l),
    fresh,
  };
}
/** Starts the project. A new folder is made only now, and it goes again if nothing starts in it. */
async function push(ids: unknown, o: StartSpec & { make?: boolean }): Promise<string> {
  const l = several(ids),
    title = nameOf(l),
    all = l.length > 1 ? l.map((i) => i.id) : undefined,
    cwd = resolve(expand(text(o.cwd, 1000, "folder")));
  let made: string | undefined;
  if (!existsSync(cwd)) {
    if (!o.make) throw fault(`Folder not found: ${tilde(cwd)}`);
    if (!within(cwd, HOME) || within(cwd, DATA)) throw fault("Choose a place in your home folder");
    // Whether this account may work there is asked before anything is made.
    const v = check({ account: o.account, cwd, model: o.model, confirm: o.confirm });
    if (!v.ok) throw new hub.Refused(v);
    made = mkdirSync(cwd, { recursive: true });
  }
  try {
    const { make, ...spec } = o,
      uid = await hub.start({
        ...spec,
        cwd,
        place: undefined, // it begins on this Mac
        title,
        idea: undefined,
        ideas: all,
        // An empty folder that the owner has just ordered holds nothing that would have to be trusted.
        confirm: [...(o.confirm || []), ...(made ? [`trust:${realpathSync(cwd)}`] : [])],
      });
    hub.adopt(uid, { from: l[0].id, ideas: all, title });
    for (const i of l) {
      i.session = uid;
      // Sent is done, by the owner's wish (28 Dec 2026). Of several the agent says when each of them is finished, so that one sees what is left.
      i.stage = all ? "started" : "done";
      if (ideas.get(i.id) === i) save(i); // it may have been deleted meanwhile
    }
    return uid;
  } catch (e) {
    // Only empty folders go, and only those that were made here.
    for (let d = cwd; made && within(d, made); d = dirname(d))
      try {
        rmdirSync(d);
      } catch {
        break;
      }
    throw e;
  }
}

/** The ideas that a session carries out, by their numbers in its brief. Undefined: deleted since. */
export const partsOf = (uid: string): (Idea | undefined)[] => (hub.conf(uid).ideas || []).map((id) => ideas.get(id));
/**
 * The agent of a project of several ideas says that one of them is finished, or after all is not. The owner has decided that it may (28 Dec
 * 2026). It reaches the state of these entries and nothing else, and what the owner has put away stays there.
 */
export function tick(uid: string, n: unknown, done: boolean): string {
  const l = partsOf(uid),
    i = l[Number(n) - 1];
  if (!Number.isInteger(n) || !((n as number) >= 1 && (n as number) <= l.length))
    throw fault(`Say in "number" which idea you mean, from 1 to ${l.length}.`);
  if (i?.session !== uid) throw fault(`Idea ${n} is no longer part of this session: the user has deleted it or given it to another one.`);
  if (i.stage === "away") throw fault(`The user has put idea ${n} away. Leave it as it is.`);
  const to: Stage = done ? "done" : "started";
  if (i.stage !== to) {
    i.stage = to;
    save(i);
  }
  const left = l.flatMap((x, k) => (x?.session === uid && (x.stage === "started" || x.stage === "open") ? [k + 1] : []));
  return `${done ? "Ticked off" : "Open again"}: ${n}. ${i.title}. ${left.length ? `Not finished yet: ${left.join(", ")}.` : "All of them are finished."}`;
}

// ---------------------------------------------------------------- the owner's choice of a model
/** Without an account: the choice is left to Baton. */
function choice(p: { account?: string; model?: string; confirm?: string[] }) {
  const a = p.account ? account(p.account) : undefined,
    models = (a && hub.capsOf(a.id)?.models) || [],
    m = p.model ? models.find((x) => x.id === p.model) : a && (fitting(a) ?? models.find((x) => x.isDefault) ?? models[0]);
  if (p.account && !a) throw fault("Unknown account");
  if (p.model && !m) throw fault("This account does not offer this model");
  if (a && m && (m.metered || isMetered(a, m.id))) throw fault("This model bills per token. Choose one that a subscription covers");
  // "default" is whatever stands in Claude Code's own settings, also a model that this account does not include.
  if (a?.provider === "claude" && m?.id === "default") throw fault("Choose a model by its name");
  const lacks = a && missing(a, p.model ?? m?.id);
  if (lacks) throw fault(lacks);
  const policyOk = { ...prefs.policyOk };
  // A yes for an account that wants one belongs to this choice and ends with it.
  for (const x of accounts) if (x.id !== a?.id) delete policyOk[`${x.id}|${IDEAS}`];
  if (a) {
    const v = check({ account: a.id, cwd: IDEAS }),
      key = `folder:${a.id}|${IDEAS}`;
    if (v.refuse) throw new hub.Refused(v);
    if (v.confirm) {
      if (!p.confirm?.includes(key))
        throw new hub.Refused({
          ok: false,
          confirm: [
            {
              key,
              title: `Give your ideas to ${a.label}?`,
              text: `${a.policy?.ask || ""} Everything you write here would go to it.`.trim(),
            },
          ],
        });
      policyOk[`${a.id}|${IDEAS}`] = true;
    }
  }
  hub.emit({ t: "prefs", prefs: setPrefs({ ideas: a ? { account: a.id, model: m?.id } : {}, policyOk }) });
}

// ---------------------------------------------------------------- calls
interface Asker {
  device?: { name: string };
}
export const calls = {
  ideas: () => ({ list: latest(), pours: shown(), sorter: sorter() }),
  ideaPour: (p: any, c: Asker) => pour(String(p.text ?? ""), c.device?.name, { id: p.id, at: p.at }),
  ideaSort: (p: any) => again(p.id),
  ideaAsIs: (p: any) => asIs(p.id),
  ideaTakeLeft: (p: any) => takeLeft(p.id),
  ideaDrop: (p: any) => forget(waiting(p.id).id),
  ideaRaw: (p: any) => raw(p.id),
  ideaSet: (p: any) => change(p.id, p.set),
  ideaNote: (p: any) => note(p.id, p.note, p.text),
  ideaMerge: (p: any) => merge(p.id, p.into),
  ideaSplit: (p: any) => split(p.id, p.n),
  ideaDelete: (p: any) => remove(p.id),
  ideaCategory: (p: any) => category(p.from, p.to),
  ideaTalk: (p: any) => talk(p.id, p),
  ideaRewrite: (p: any) => rewrite(p.id),
  ideaSetup: (p: any) => recommend(p.id),
  ideaSettle: (p: any) => settle(p.id, p.use === true),
  ideaBrief: (p: any) => brief(p.ids ?? p.id),
  ideaPush: ({ id, ids, ...p }: any) => push(ids ?? id, { ...p, images: hub.uploads(p.images) }),
  ideaModel: (p: any) => choice(p),
};
/** Reads what is stored, and goes on with what was waiting. Gives back what has to be done before the core ends. */
export function beginIdeas(): () => Promise<unknown> {
  for (const r of db.query("SELECT data FROM ideas").all() as any[]) {
    const i = blank(0, JSON.parse(r.data));
    i.agreed ??= i.settled; // accepted before there was a mark for it
    ideas.set(i.id, i);
  }
  for (const r of db.query("SELECT id,at,text,source from_,state,data FROM pours WHERE state='waiting'").all()) {
    const p = row(r);
    pours.set(p.id, p);
  }
  hub.succeeded.add((old, nu) => {
    for (const i of ideas.values()) {
      if (i.chat === old) Object.assign(i, { chat: nu, before: [...(i.before || []), old] });
      else if (i.session === old) i.session = nu;
      else continue;
      save(i, false);
    }
  });
  hub.turnEnded.add((uid) => {
    const i = [...ideas.values()].find((x) => x.chat === uid);
    if (i) save(i);
  });
  // A model is there again as soon as one of these says so. Clients hear of it when somebody else would sort than before.
  let was = "";
  const look = () => {
    const s = JSON.stringify(sorter());
    if (s !== was) changed();
    was = s;
    kick();
  };
  hub.onEvent((e) => ["quotas", "caps", "accounts", "prefs"].includes(e.t) && look());
  setInterval(() => {
    for (const [id, p] of pours) if (p.state === "sorted" && p.done! < now() - SHOWN) pours.delete(id);
    look();
  }, WAIT);
  kick(1500);
  return endQuestions;
}
