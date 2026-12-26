// Who has the graphics card of the PC. A text model and a picture model do not fit on it together, so everybody who needs it comes here: one
// kind of work at a time, in the order in which they ask, and nobody is cut off in the middle. Baton makes room by ending a server that it has
// started itself. Whatever else holds the card (a game, a research job, a server that the owner has started) stays, and the owner is asked.
import { prefs } from "../config.ts";
import { kv } from "../db.ts";
import { Lost } from "../local/net.ts";
import { homes } from "../machines/index.ts";
import { road } from "../machines/tunnels.ts";
import type { Place } from "../machines/types.ts";
import { log, now, shared, sleep } from "../util.ts";
import { Comfy, type Stats } from "./comfy.ts";
import { Off, after, end, look, present, start, sweep, type Proc, type Seen } from "./pc.ts";
import { PLACE } from "./recipes.ts";

/** Where ComfyUI listens on the PC, and where the text models of the owner's scripts do. */
export const COMFY = 8188,
  TEXT = 8080;
const MIN = Number(process.env.BATON_MINUTE) || 60_000, // shorter in tests
  /** MB. The desktop itself takes about 1.5 GB, spread over many programs; one that holds more than this is at work. */ BIG = 1500,
  /** So much in use altogether, although nobody of ours is there, is somebody at work too. */ MUCH = 4000,
  /** Minutes after the last use at which a server on the PC ends by itself, if Baton has not done it by then. */ SPARE = 25;
/** A server that Baton has started and not ended yet. Kept over a restart: otherwise it would belong to nobody. */
interface Own extends Proc {
  what: "pictures" | "text";
  port: number;
  name: string;
}
let own: Own[] = [];
const keep = (l: Own[]) => kv.set("card", (own = l));
const same = (a: Proc, b: Proc) => a.pid === b.pid && a.start === b.start;

/** Something that Baton did not start holds the card. The owner decides. */
export class Taken extends Error {
  constructor(
    public who: string,
    public mb: number,
    public total: number,
  ) {
    super(`${who} ${mb ? `holds ${gb(mb)} of ${gb(total)} GB` : "is using it"}`);
  }
}
const gb = (mb: number) => (mb / 1024).toFixed(mb < 10240 ? 1 : 0);
/** The desktop itself is never at work. */
const DESK = /^(dwm|csrss|explorer)$/i;
const nameOf = (n: string) =>
  /^(vmmem|vmwp)/i.test(n)
    ? "Linux on the PC (WSL), perhaps a research job,"
    : /^llama-server/i.test(n)
      ? "A text model (llama-server)"
      : /^ollama/i.test(n)
        ? "Ollama"
        : n
          ? `${n}.exe`
          : "Another program";

export interface Turn {
  signal: AbortSignal;
  /** The owner has said that it should be tried although something else holds the card. */ anyway?: boolean;
  /** What is being done now, and what is done, in words. */ say(text: string): void;
  done(text: string): void;
}
export const pc = (): Place | undefined => homes().find((p) => p.kind === "windows" && p.ai);
const need = (): Place => {
  const p = pc();
  if (!p) throw new Off("No PC with picture models is known. Baton looks for the Windows PC of your SSH setup");
  return p;
};

// ---------------------------------------------------------------- one after the other
let holder: { key: string; n: number } | null = null;
/** Goes up whenever the card has gone to another kind of work. Whoever remembers what runs on the PC has to look again then. */
export let turn = 0;
const line: { key: string; go(): void }[] = [];
function next() {
  if (holder?.n || !line.length) return;
  if (holder?.key !== line[0].key) turn++;
  holder = { key: line[0].key, n: 0 };
  while (line[0]?.key === holder.key) {
    holder.n++;
    line.shift()!.go();
  }
}
/** Gives back what has to be called when the card is no longer needed. `wait` is called when others are before it. */
function take(key: string, signal: AbortSignal, wait: () => void): Promise<() => void> {
  return new Promise((ok, no) => {
    if (signal.aborted) return no(signal.reason);
    const w = {
        key,
        go() {
          signal.removeEventListener("abort", gone);
          const h = holder!;
          let over = false;
          ok(() => {
            if (over) return;
            over = true;
            h.n--;
            next();
          });
        },
      },
      gone = () => {
        const i = line.indexOf(w);
        if (i < 0) return;
        line.splice(i, 1);
        no(signal.reason);
      };
    signal.addEventListener("abort", gone, { once: true });
    if (line.length || (holder?.n && holder.key !== key)) {
      line.push(w);
      return wait();
    }
    if (holder?.key !== key) turn++;
    if (!holder?.n) holder = { key, n: 0 };
    holder.n++;
    w.go();
  });
}

// ---------------------------------------------------------------- pictures
let looked = 0;
/** When a server of each kind was last needed. */
const used = { pictures: 0, text: 0 };
async function stats(p: Place, signal?: AbortSignal): Promise<Stats | null> {
  const r = await road(p, COMFY);
  let broken = false;
  try {
    return await new Comfy(r.url, signal).stats();
  } catch (e) {
    broken = e instanceof Lost && e.gone;
    if (broken) return null;
    throw e;
  } finally {
    r.done(broken);
  }
}
/** Ends servers of ours that stand in the way, and forgets those that are gone already. */
async function room(p: Place, seen: Seen, what: Own["what"], keepPort: number, t: Pick<Turn, "say" | "done">) {
  for (const x of own.slice()) {
    const there = seen.listen.some((l) => l.port === x.port && same(l, x));
    if (there && x.what === what && x.port === keepPort) continue;
    if (there) {
      t.say(`${x.name} makes room on the graphics card`);
      await end(p, x.port, x);
      t.done(`${x.name} has made room`);
    }
    keep(own.filter((y) => y !== x));
  }
}
/** Is anybody else at work there? `mine`: processes that may hold the card. */
function foreign(seen: Seen, mine: Set<number>): Taken | null {
  const x = seen.top.find((y) => y.mb >= BIG && !mine.has(y.pid) && !DESK.test(y.name));
  if (x) return new Taken(nameOf(x.name), x.mb, seen.total);
  // Nobody of ours runs, and still so much is in use: somebody is there, also when Windows does not say who.
  return !seen.listen.some((y) => mine.has(y.pid)) && seen.used > MUCH ? new Taken("Another program", seen.used, seen.total) : null;
}
async function ready(p: Place, t: Turn): Promise<Stats> {
  // It has just worked, so nobody can have come in between without the owner noticing it.
  if (now() - looked < 1.5 * MIN) {
    const s = await stats(p, t.signal).catch(() => null);
    if (s) return s;
  }
  t.say(`Looking at ${p.name}`);
  await freed(p.id);
  const seen = await look(p, [COMFY, TEXT]),
    here = seen.listen.find((l) => l.port === COMFY),
    who = t.anyway ? null : foreign(seen, new Set([...own, ...(here ? [here] : [])].map((x) => x.pid)));
  t.signal.throwIfAborted();
  if (who) throw who;
  await room(p, seen, "pictures", COMFY, t);
  t.signal.throwIfAborted();
  if (!here) {
    t.say("Starting the picture server, about 15 s");
    const x = await start(p, COMFY, `${p.ai}\\comfy_start.ps1`, ["--disable-metadata"], stays("pictures"));
    if (!x) throw new Off("The picture server on the PC did not start. Its log is D:\\AI\\logs\\comfyui.log");
    keep([...own, { ...x, what: "pictures", port: COMFY, name: "The picture server" }]);
    // The owner has changed their mind meanwhile. It is ours now, so it ends like any other that nobody uses.
    t.signal.throwIfAborted();
    t.done("The picture server runs");
  }
  let s: Stats | null = null;
  for (let i = 0; i < 20 && !s; i++) {
    s = await stats(p, t.signal);
    if (!s) await sleep(500);
  }
  if (!s) throw new Off(`Port ${COMFY} of the PC does not answer like ComfyUI`);
  looked = now();
  return s;
}
/** Does something with ComfyUI, for as long as that has the card. */
export async function withComfy<T>(t: Turn, f: (c: Comfy, s: Stats) => Promise<T>): Promise<T> {
  const p = need(),
    off = await take("pictures", t.signal, () => t.say("Waiting until the text model has finished its answer"));
  try {
    const s = await ready(p, t),
      r = await road(p, COMFY);
    let broken = false;
    try {
      return await f(new Comfy(r.url, t.signal), s);
    } catch (e) {
      broken = e instanceof Lost && e.gone;
      if (broken) looked = 0;
      throw e;
    } finally {
      r.done(broken);
    }
  } finally {
    used.pictures = now();
    off();
    rest();
  }
}

// ---------------------------------------------------------------- text models
/**
 * A text model on the PC answers: it has the card for so long, and what else wants it waits. Not for a whole turn: between two answers its
 * agent uses tools, and one of them may ask for a picture.
 */
export async function hold(key: string, signal: AbortSignal, say: (s: string) => void): Promise<() => void> {
  const off = await take(`text:${key}`, signal, () => say("Waiting until the picture is finished"));
  return () => {
    off();
    used.text = now();
    rest();
    if (own.some((x) => x.what === "text") && now() - extended > 5 * MIN) {
      extended = now();
      const p = pc();
      if (p) after(p, TEXT, stays("text"), []).catch(() => {});
    }
  };
}
let extended = 0;
/** Another text server there needs the card, such as Ollama, which loads its models itself: the picture server of ours goes. */
export async function clearFor(t: Pick<Turn, "say">) {
  if (!own.some((x) => x.what === "pictures")) return;
  t.say("The picture server makes room on the graphics card");
  await stopAll("pictures");
}
/**
 * Starts a text model with a script of the owner. The caller holds the card. Gives back when its server listens; the model may still load.
 * False: a server that Baton has not started listens there already.
 */
export async function startText(m: { name: string; script: string; args: Record<string, string> }, t: Turn): Promise<boolean> {
  const p = need();
  t.say(`Looking at ${p.name}`);
  const seen = await look(p, [COMFY, TEXT]),
    here = seen.listen.find((l) => l.port === TEXT),
    who = t.anyway ? null : foreign(seen, new Set([...own, ...(here ? [here] : [])].map((x) => x.pid)));
  t.signal.throwIfAborted();
  if (here && !own.some((x) => x.what === "text" && same(x, here))) return false;
  if (who) throw who;
  await room(p, seen, "text", 0, t);
  t.signal.throwIfAborted();
  t.say(`${m.name} is started, which takes about 15 s`);
  const x = await start(p, TEXT, `${p.ai}\\${m.script}`, m.args, stays("text"));
  if (!x) throw new Off(`${m.name} did not start on ${p.name}. Its log is in D:\\AI\\logs`);
  keep([...own, { ...x, what: "text", port: TEXT, name: m.name }]);
  extended = now();
  looked = 0;
  return true;
}
/** The scripts of the owner that are really there. */
export const scripts = async (names: string[]): Promise<string[]> => {
  const p = pc();
  return p
    ? (
        await present(
          p,
          names.map((n) => `${p.ai}\\${n}`),
        )
      ).map((f) => f.split("\\").at(-1)!)
    : [];
};

// ---------------------------------------------------------------- the end
/** Minutes without use after which a server ends. A text model normally goes when its sessions sleep; this is for those that never do. */
const spell = (what: Own["what"]) => (what === "text" ? 30 : prefs.pictures.idle);
/** When it ends by itself on the PC, should Baton not be there any more. */
const stays = (what: Own["what"]) => (spell(what) ? spell(what) + SPARE : 720);
let timer: Timer | null = null;
/** Nobody needs it now. After some time without use a server ends, so that the card is free for whatever the owner does there. */
function rest() {
  if (timer) clearTimeout(timer);
  timer = null;
  const due = (["pictures", "text"] as const)
    .filter((k) => spell(k) && own.some((x) => x.what === k))
    .map((k) => ({ k, at: used[k] + spell(k) * MIN }))
    .sort((x, y) => x.at - y.at)[0];
  if (!due) return;
  timer = setTimeout(
    () => {
      timer = null;
      if (holder?.n || line.length) return; // whoever has it now comes back to this
      stopAll(due.k)
        .catch((e) => log("card", (e as Error).message))
        .finally(rest);
    },
    Math.max(1000, due.at - now()),
  );
}
const stopping = shared<void>();
/** Ends the servers that Baton has started there, and only those. */
export const stopAll = (what?: Own["what"]) =>
  stopping(async () => {
    const p = pc();
    for (const x of own.slice()) {
      if (!p || (what && x.what !== what)) continue;
      await end(p, x.port, x);
      keep(own.filter((y) => y !== x));
    }
    looked = 0;
  });
/** Baton's own copies of a finished picture go, and the watch on the PC hears that the server is still in use. */
export function tidy(files: string[]) {
  const p = pc();
  if (p) after(p, COMFY, stays("pictures"), files).catch((e) => log("pictures", `copies on the PC: ${(e as Error).message}`));
}
let swept = 0;
/** Once a day, when something is done there anyway: what was left lying because a connection broke off. */
export function clear(s: Stats) {
  const p = pc();
  if (!p || now() - swept < 86400_000) return;
  swept = now();
  const l = [s.out, s.in].filter((x) => !!x).map((x) => `${x}\\${PLACE}`);
  if (l.length) sweep(p, l).catch((e) => log("pictures", `sweep: ${(e as Error).message}`));
}
/** Models that another server there has loaded for Baton, such as Ollama. Set by local/servers.ts, which knows them. */
let freed: (place: string) => Promise<void> = async () => {};
export const setFreed = (f: typeof freed) => {
  freed = f;
};

// ---------------------------------------------------------------- for the settings
export interface CardView {
  place?: string;
  state: "on" | "off" | "busy" | "gone";
  /** Baton has started it, so Baton may end it. */ own?: boolean;
  version?: string;
  why?: string;
}
let starting = false;
/** How ComfyUI is right now. Asks the PC, so only when the owner looks. */
export async function view(): Promise<CardView> {
  const p = pc();
  if (!p) return { state: "gone", why: "No Windows PC in your SSH setup" };
  if (starting) return { place: p.name, state: "busy" };
  try {
    const s = await stats(p);
    return { place: p.name, state: s ? "on" : "off", version: s?.version, own: own.some((x) => x.what === "pictures") };
  } catch (e) {
    return { place: p.name, state: "gone", why: (e as Error).message };
  }
}
/** The owner starts it by hand. */
export async function startNow(anyway = false) {
  starting = true;
  try {
    await withComfy({ signal: AbortSignal.timeout(200_000), anyway, say: () => {}, done: () => {} }, async () => {});
  } finally {
    starting = false;
  }
}
export function beginCard() {
  own = kv.get<Own[]>("card") || [];
  used.pictures = used.text = now();
  rest();
}
/** Baton ends: nothing of it stays behind on the PC. Only a picture that is being made is not cut off: its server ends later by itself, and the
 * picture is fetched when Baton is there again. */
export const endCard = () => (own.length && !holder?.n ? stopAll().catch(() => {}) : Promise.resolve());
