// Going on after a long pause. What comes into a session by itself (after a limit, at a time, from another agent) passes here. A conversation
// that is long and whose cache has expired is not read again: the work goes on in a new session of the same account, from a hand-over that is
// put together from the stored conversation, without a model. The old session stays as it is, one click away.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { LARGE, about, thousands } from "./cache.ts";
import { account, prefs } from "./config.ts";
import { gone } from "./copy-notes.ts";
import { AGAIN, digest, fit, type Part } from "./digest.ts";
import { changes, changesThere, trees } from "./git.ts";
import * as hub from "./hub.ts";
import { link, newRecord, record, retarget, sendPlanned } from "./relay.ts";
import { helpersOf, nameOf } from "./spare.ts";
import type { Access, Img, Session } from "./types.ts";
import { clip, clock, log, now, tilde } from "./util.ts";

/** Called when the work of a session has moved into a new one. */
export const moved = new Set<(old: string, nu: string) => void>();
export function beginAnew() {
  hub.setStirred((uid) => {
    hub.note(uid, "info", "A command that was left running here has ended. The session in which the work goes on hears of it.");
    pass(
      uid,
      "[Baton: a command of your earlier session has ended]\n\nIt was still running when the work moved here. The hand-over says where it prints to. Look at that and go on.",
      { relayed: true },
    ).catch((e) => log("anew", e));
  });
}
/** The session in which the work of this one goes on now. */
export function newest(uid: string): string {
  const seen = new Set<string>();
  for (let u = uid; ;) {
    const n = hub.view(u)?.next;
    if (!n || seen.has(n)) return u;
    seen.add((u = n));
  }
}
/** Would the next step at this time read a long conversation again, all of it? */
export function heavy(uid: string, at = now()): boolean {
  const s = hub.view(uid);
  return !!s && s.owner !== "external" && s.ctxUsed >= LARGE && !!s.warm && s.warm < at && s.status !== "working" && s.status !== "waiting";
}
/** For the note about a plan: in which way it goes on at that time. */
export function manner(uid: string, at: number): string {
  if (!prefs.anew || !heavy(uid, at)) return "";
  const s = hub.view(uid)!;
  return `, in a new session with a hand-over: by then this one, with its ${thousands(s.ctxUsed)} tokens, would have to be read again${about(s.reread)}`;
}

const line = new Map<string, Promise<unknown>>();
/** Is something on its way into this session, or into the one that takes its place? */
export const underway = (uid: string) => line.has(uid);
/** Every message that does not come from the owner's hand. Gives back the session in which it has arrived. */
export function pass(
  uid: string,
  text: string,
  o: { confirm?: string[]; way?: "here" | "new"; relayed?: boolean; /** The owner has clicked. */ byHand?: boolean } = {},
): Promise<string> {
  // One after the other: what follows a message that has opened a new session goes there as well.
  const p = (line.get(uid) || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const at = newest(uid);
      if (o.way === "new" || (o.way !== "here" && prefs.anew && heavy(at))) return carryOn(at, text, o);
      const say = text === AGAIN ? again(at) : text;
      if (o.byHand) await hub.send(at, say, undefined, "steer", o.confirm);
      else await sendPlanned(at, say, o.confirm, o.relayed);
      return at;
    });
  line.set(uid, p);
  p.catch(() => {}).finally(() => line.get(uid) === p && line.delete(uid));
  return p;
}
/** After a limit the agent also has to know which of its helpers it can wake up. */
function again(uid: string): string {
  const l = helpersOf(uid).filter((h) => h.cut);
  if (!l.length) return AGAIN;
  const old = (h: (typeof l)[0]) => h.tokens >= LARGE && h.warm < now();
  return `${AGAIN}\n\nThe limit has stopped these helpers of yours as well:\n${l
    .map(
      (h) =>
        `- “${nameOf(h)}” (${h.id}), ${thousands(h.tokens)} tokens${h.tree ? `, worktree ${tilde(h.tree)}` : ""}: ${old(h) ? "do not wake it, its cache has expired and one message would read all of it again" : "SendMessage can wake it"}`,
    )
    .join(
      "\n",
    )}\n\nLook first at what each of them has left. Save what is not committed, if this project commits. Give what is left of a long one to a new helper with a short brief: what to do, which files matter, what is already done.`;
}

// ---------------------------------------------------------------- the hand-over
/** The helpers inside a Claude session, with what each of them has said last. "size": see digest.ts. */
export const helpers = (uid: string, size = 1): Part => [
  "Its helpers (they belong to the old session and cannot be woken from here)",
  fit(
    helpersOf(uid)
      .filter((h) => h.tokens > 0)
      .map(
        (h) =>
          `- “${nameOf(h)}”, ${thousands(h.tokens)} tokens, ${h.cut ? "stopped in the middle of its work" : "ended by itself"}${h.tree ? `, worktree ${tilde(h.tree)}` : ""}. It said last: ${clip(h.said || "nothing", Math.round(1500 * size)).replace(/\n/g, "\n  ")}`,
      ),
    14_000 * size,
  ),
];
/** What a session has left running, and where that prints to. */
export const jobs = (s: Session): Part => [
  "Commands that still run",
  (s.jobs?.filter((j) => j.kind === "shell") || []).map((j) => {
    const at = hub.outputOf(s.uid, j.id);
    return `- ${clip(j.text, 200)}${at ? `, prints to ${at}` : ""}`;
  }),
];
/** What its agent had wanted to come back to by itself. Its timers do not move along (settle() in hub.ts): the new session has to set them. */
export const timers = (s: Session): string[] => (s.timers || []).map((t) => `- ${clock(t.at)}${t.text ? `: ${clip(t.text, 200)}` : ""}`);
/** Built from the transcript and from the folders themselves, so it costs nothing and is there also when nobody could write one in time. */
async function handover(s: Session, task: string, file: string): Promise<string> {
  const t = await hub.transcript(s.uid),
    a = account(s.account)!,
    out: string[] = [],
    part = (title: string, l: string[]) => l.length && out.push("", `## ${title}`, ...l);
  out.push(
    `You go on with work that you have begun in an earlier session (“${s.title}”). That conversation holds about ${thousands(s.ctxUsed)} tokens and its cache has expired. Reading it again would use up quota before any work is done${about(s.reread)}. So Baton has started this session instead and has put this hand-over together from the stored conversation and the folders, without a model.`,
    "What the owner has said is quoted. What the agent has said are claims: check them before you build on them.",
  );
  for (const [title, l] of digest(t.items)) part(title, l);
  const [g, w] = await Promise.all([
    (s.place ? changesThere(s.place, s.cwd) : changes(s.cwd)).catch(() => null),
    s.place ? [] : trees(s.cwd).catch(() => []),
  ]);
  if (g?.repo) {
    const open = w.filter((x) => x.path !== g.repo);
    part("The folders now", [
      `- ${tilde(g.repo)}, branch ${g.branch || "?"}: ${
        g.files.length
          ? `${g.files.length} files not committed: ${g.files
              .slice(0, 30)
              .map((f) => f.path)
              .join(", ")}${g.files.length > 30 ? " …" : ""}`
          : "everything is committed"
      }`,
      ...open.map(
        (x) =>
          `- worktree ${tilde(x.path)}, branch ${x.branch || "?"}: ${x.open ? `${x.open} files not committed` : "everything is committed"}, last commit “${clip(x.last, 90)}”`,
      ),
    ]);
  }
  for (const [title, l] of [helpers(s.uid), jobs(s)]) part(title, l);
  const due = timers(s);
  if (due.length) part("Timers that you had set", [...due, "They have ended with the earlier session. Set again what is still needed."]);
  part("Full record", [
    // An agent on another machine cannot read files of this Mac, but the conversation itself lies there.
    s.place
      ? `The stored conversation lies on this machine: projects/*/${s.id}.jsonl in the folder of Claude Code (one record per line).`
      : file,
    "It is long. Search in it for what you need (grep) and read only those lines.",
  ]);
  part("How to go on", [
    "1. Look at the state yourself first. Nothing in the folders may get lost: save what is not committed, if this project commits, before you build on it.",
    "2. Do not repeat what is done, and do not read everything again.",
    "3. Give what is left of a helper's part to a new helper with a short brief: what to do, which files matter, what is already done.",
    ...(a.group === "institutional" ? ["4. This account is for company work only, as before."] : []),
  ]);
  part("Your task now", [task === AGAIN ? "The usage limit has reset. Go on where the earlier session stopped." : task]);
  return out.join("\n");
}
const moving = new Map<string, Promise<string>>();
/** The work of a session goes on in a new one. Everything that waited for the old one waits for the new one. One hand-over at a time: a click
 * can meet what goes on by itself, and then its words follow into the same new session. */
export async function carryOn(uid: string, task: string, o: { confirm?: string[]; images?: Img[] } = {}): Promise<string> {
  const nu = await moving.get(uid)?.catch(() => undefined);
  if (nu) {
    if (task.trim() || o.images?.length) await hub.send(nu, task, o.images, "queue", o.confirm);
    return nu;
  }
  const p = moveOn(uid, task, o);
  moving.set(uid, p);
  p.catch(() => {}).finally(() => moving.get(uid) === p && moving.delete(uid));
  return p;
}
async function moveOn(uid: string, task: string, o: { confirm?: string[]; images?: Img[] }): Promise<string> {
  const s = hub.view(uid),
    c = hub.conf(uid);
  if (!s) throw new Error("This session no longer exists");
  if (s.owner === "external") throw new Error("This session is open in a terminal. Take it over first.");
  if (s.status === "working" || s.status === "waiting") throw new Error("Wait for the current turn to finish, or stop it first.");
  if (!s.place && !existsSync(s.cwd)) throw new Error(gone(s.cwd) || "The folder of this session no longer exists");
  const file = newRecord(),
    text = await handover(s, task.trim() || AGAIN, file),
    dirs = await record(uid, s.account, file),
    nu = await hub.start(
      {
        account: s.account,
        cwd: s.cwd,
        place: s.place,
        prompt: text,
        images: o.images,
        title: s.title,
        model: c.model || s.model || undefined,
        effort: c.effort || s.effort || undefined,
        access: (c.access || s.access || undefined) as Access | undefined,
        addDirs: [...(c.addDirs || []), ...(dirs || [])],
        readOnly: c.readOnly,
        idea: c.idea,
        // From the start, because the tools that it is offered depend on it.
        ideas: c.ideas,
        lead: c.lead,
        nick: c.nick,
        // The same account in the same folder, as the owner has allowed for the old session. Everything else is asked again.
        confirm: [...hub.known(uid), ...(o.confirm || [])],
      },
      { implied: true },
    );
  link("goOn", uid, nu, { tokens: s.ctxUsed, pct: s.reread, record: statSync(file, { throwIfNoEntry: false })?.size });
  hub.succeed(uid, nu);
  retarget(uid, nu);
  for (const f of moved) f(uid, nu);
  hub.note(uid, "info", `Goes on in a new session, because this one holds ${thousands(s.ctxUsed)} tokens and its cache has expired.`);
  return nu;
}
