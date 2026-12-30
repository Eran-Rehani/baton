// What sessions are called. An agent names its session after the first prompt, and nobody finds it again by that. So a new one gets a short name
// from its first prompt at once, by a small model, and the History sweep (history.ts) gives it the one that counts, when there is something to
// name: what it changed, and where. A name that fits stays, because the owner remembers it. What the owner has typed is never touched.
import { db, kv } from "./db.ts";
import { framed } from "./digest.ts";
import { allEntries, noteLimit, pickPersonalClaude } from "./history.ts";
import * as hub from "./hub.ts";
import { NoAnswer, once } from "./oneshot.ts";
import { prefs } from "./config.ts";
import { FIRST, LONGEST, PAST, listed, object, pastQuestion, readName, readPast, rough, words } from "./naming.ts";
import type { HistoryEntry, Session } from "./types.ts";
import { log, now, oneLine } from "./util.ts";
import { bare } from "./wording.ts";

/** Past sessions that are looked at in one question. */ const BATCH = 20;
/** The beginnings of all first prompts: a hand-over takes the name of the session before it, whose prompt that was. */
const openings = () =>
  new Set((db.query("SELECT firstPrompt p FROM sessions").all() as any[]).map((r) => words(bare(r.p || "")).slice(0, 40)));
/** Has the owner given this name, here or in a terminal? */
const owners = (s: Session) =>
  hub.conf(s.uid).named === "owner" || (s.origin !== "baton" && (hub.rowOf(s.uid)?.titleRank || 0) >= 3 && !hub.conf(s.uid).named);
/** Conversations about ideas are called like their entry, agents of an agent like their part of the work. */
export const mayName = (s: Session) =>
  on() && !s.private && !hub.isPrivate(s.uid) && !s.idea && !s.lead && s.origin !== "automated" && !owners(s);
const on = () => prefs.history?.names !== false && process.env.BATON_NAMES !== "0";

/** Takes over what a sweep says about the name. An empty one means that the current one stays. */
export function take(uid: string, name: string) {
  const s = hub.view(uid);
  if (!s || !mayName(s)) return;
  if (name && name !== s.title) hub.rename(uid, name, "model");
  hub.adopt(uid, { nameAt: now() });
}
/** What the sweep tells its model about the name that is there. */
export const current = (s: Session) =>
  mayName(s) ? `CURRENT NAME: ${s.title}${rough(s.title, s.firstPrompt) ? " (only the beginning of a prompt)" : ""}` : undefined;

/** Asks on whichever subscription has some left. Undefined: nobody could answer; there is always a next time. */
async function ask<T>(
  model: "haiku" | "sonnet",
  system: string,
  text: string,
  read: (answer: string, last: boolean) => T,
): Promise<T | undefined> {
  const tried = new Set<string>();
  for (;;) {
    const p = pickPersonalClaude(model, tried);
    if ("why" in p) return;
    tried.add(p.account.id);
    try {
      return await once(
        { account: p.account, model: p.model.id, effort: p.model.efforts?.includes("low") ? "low" : undefined, system, text },
        read,
      );
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
      log("names", p.account.id, e.why, e.message);
      if (e.why === "limit") noteLimit(p.account.id, e.until);
      if (e.why !== "limit" && e.why !== "login") return;
    }
  }
}
/** Short enough to be a name as it stands: "hi", "fix the login". */
const brief = (s: string) => s.length <= 48 && s.split(/\s+/).length <= 7;
const asking = new Set<string>();
/** The first name, from the first prompt. */
async function first(uid: string, prompt: string) {
  const s = hub.view(uid),
    text = bare(framed(prompt)).trim();
  if (!s || !text || asking.has(uid) || !mayName(s) || hub.conf(uid).named || !rough(s.title, prompt)) return;
  if (brief(oneLine(text))) return;
  asking.add(uid);
  try {
    // What was pasted stands mostly in the middle, and what is asked for at one of the ends.
    const long = text.length > 5000 ? `${text.slice(0, 3000)}\n[…]\n${text.slice(-2000)}` : text,
      name = await ask("haiku", FIRST, `NAME THIS SESSION:\n${JSON.stringify({ message: long }, null, 1)}`, (a, last) => {
        const n = readName(object(a).name);
        if (!n) throw new Error(`"name" has to be a text of 3 to ${LONGEST} characters.`);
        if (listed(n) && !last) throw new Error(`"name" is a list. Give one name for the whole, without "and", commas or "+".`);
        return n;
      }),
      t = hub.view(uid);
    // The owner may have named it meanwhile.
    if (name && t && mayName(t) && !hub.conf(uid).named && rough(t.title, prompt)) hub.rename(uid, name, "model");
  } finally {
    asking.delete(uid);
  }
}

/** Sessions of the History whose name no sweep has looked at yet. */
const waiting = (): { s: Session; e: HistoryEntry }[] =>
  allEntries().flatMap((e) => {
    const s = hub.conf(e.uid).nameAt ? null : hub.view(e.uid);
    return s && mayName(s) ? [{ s, e }] : [];
  });
export const unnamed = () => waiting().length;
/** Past sessions, whose History entry is there but whose name nobody has looked at: many in one question, from the entries alone. */
export async function catchUp(on_: (left: number) => boolean): Promise<void> {
  for (let l = waiting(); l.length; l = waiting()) {
    if (!on_(l.length)) return;
    const part = l.slice(0, BATCH),
      names = await ask(prefs.history?.sweepModel || "sonnet", PAST, pastQuestion(part, openings()), (a, last) =>
        readPast(a, part.length, last),
      );
    if (!names) return;
    part.forEach(({ s }, i) => take(s.uid, names[i]));
  }
}

/** Names from before Baton kept who had given them. What is no beginning of a prompt and no name of Baton's was typed by the owner. */
export function sortOut() {
  if (kv.get("names-sorted")) return;
  const known = openings();
  for (const s of hub.all()) {
    const c = hub.conf(s.uid);
    if (!hub.given(s.uid) || c.named || c.idea || c.lead || c.from) continue;
    if (!rough(s.title, s.firstPrompt, known)) hub.adopt(s.uid, { named: "owner" });
  }
  kv.set("names-sorted", now());
}
export function beginNames() {
  sortOut();
  const go = (uid: string, prompt: string) => void first(uid, prompt).catch((e) => log("names", e as Error));
  hub.began.add(go);
}
