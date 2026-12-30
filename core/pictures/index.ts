// Pictures in a session, made and changed by models on the owner's PC. They have a store of their own, and the window puts them between the
// messages. The conversation that agents read, and everything made of it (hand-offs, summaries, the search), never contains them: so nothing of
// them can reach an agent by the way. One picture is made at a time.
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prefs } from "../config.ts";
import * as hub from "../hub.ts";
import { Lost } from "../local/net.ts";
import { LINUX } from "../os.ts";
import * as priv from "../private.ts";
import { DATA, clip, ensureDir, log, now, readJson, run, sleep, writeJson } from "../util.ts";
import { Taken, clear, pc, tidy, withComfy, type Turn } from "./card.ts";
import { plain } from "./clean.ts";
import { Refused, type Comfy, type Job, type Stats } from "./comfy.ts";
import { LONGEST, SHAPES, STYLES, isOpen, modelOf, type How, type Picture, type Shape } from "./kinds.ts";
import { Off } from "./pc.ts";
import { PLACE, VARY, fitting, recipe, sizeOf, story } from "./recipes.ts";

const ROOT = join(DATA, "pictures"),
  LIST = "list.json",
  /** The longer side of the small copy that conversations and phones show. */ SMALL = 1100,
  /** Seconds between two tries to find the PC again. */ TRIES = [3, 5, 10, 20, 40, 60, 60, 60, 60, 120, 120],
  SEC = Number(process.env.BATON_SECOND) || 1000; // shorter in tests
/** Not a fault: something the owner should know, or do. */
const no = (why: string): never => {
  throw Object.assign(new Error(why), { expected: true });
};

// ---------------------------------------------------------------- the store
/** Every session has a folder of its own; private sessions keep theirs inside DATA/private so ending wipes everything. */
export const picturesOf = (uid: string) => (hub.isPrivate(uid) && priv.picturesDir(uid)) || join(ROOT, uid.replace(/[^\w.-]+/g, "_"));
const shelves = new Map<string, Picture[]>();
function shelf(uid: string): Picture[] {
  let l = shelves.get(uid);
  if (!l) {
    const v = readJson<{ v: number; list: Picture[] }>(join(picturesOf(uid), LIST));
    // One of the owner's that was only half taken in is none.
    l = (v?.v === 1 && Array.isArray(v.list) ? v.list : []).filter((p) => p.how !== "own" || p.state === "ok");
    // Baton was closed in the middle of it. A job that the PC has got can still be fetched.
    for (const p of l)
      if (isOpen(p) && !turns.has(p.id))
        Object.assign(
          p,
          p.sent ? { state: "lost", say: "Baton was closed meanwhile" } : { state: "err", say: "Baton was closed before it began" },
        );
    shelves.set(uid, l);
  }
  return l;
}
/** Nobody looks at them any more, or the folder has moved: the next look reads it anew. */
export const forget = (uid: string) => void shelves.delete(uid);
export const list = (uid: string): Picture[] => (hub.rowOf(uid) ? shelf(uid) : []);
const find = (uid: string, n: unknown): Picture => shelf(uid).find((p) => p.n === Number(n)) ?? no("This picture is not there any more");
function save(uid: string) {
  const dir = picturesOf(uid),
    l = shelf(uid);
  if (l.length || existsSync(dir)) writeJson(join(ensureDir(dir), LIST), { v: 1, list: l });
}
/** Pictures are asked for by their number, so no path ever leaves the core. */
export function fileOf(uid: string, n: number, small = false): string | null {
  const dir = picturesOf(uid),
    l = small ? [`${n}.jpg`, `${n}.png`] : [`${n}.png`];
  return l.map((f) => join(dir, f)).find((f) => existsSync(f)) ?? null;
}
const told = new Map<string, Timer>();
function tell(uid: string, p: Picture, quick = false) {
  if (!quick) {
    clearTimeout(told.get(p.id));
    told.delete(p.id);
    hub.emit({ t: "pictures", uid, list: [{ ...p }] });
  } else if (!told.has(p.id))
    told.set(
      p.id,
      setTimeout(() => {
        told.delete(p.id);
        hub.emit({ t: "pictures", uid, list: [{ ...p }] });
      }, 120),
    );
}
function set(uid: string, p: Picture, x: Partial<Picture>, quick = false) {
  Object.assign(p, x);
  if (!quick) save(uid);
  tell(uid, p, quick);
  if (!quick) hub.touch(uid);
}
async function store(uid: string, p: Picture, bytes: Uint8Array): Promise<void> {
  const x = plain(bytes),
    dir = ensureDir(picturesOf(uid)),
    f = join(dir, `${p.n}.png`);
  writeFileSync(f, x.bytes, { mode: 0o600 });
  Object.assign(p, { w: x.w, h: x.h });
  await shrink(f, join(dir, `${p.n}.jpg`), Math.max(x.w, x.h) > SMALL ? ["-Z", String(SMALL)] : []);
}
/** What `sips` does on a Mac, with what Bun can do itself. `how` is one of its two ways to say the size, or nothing. */
async function convert(f: string, to: string, how: string[], format: string) {
  try {
    let i = new Bun.Image(f);
    const [a, b] = how.slice(1).map(Number);
    if (how[0] === "-Z") i = i.resize(a, a, { fit: "inside", withoutEnlargement: true });
    else if (how[0] === "--resampleHeightWidth") i = i.resize(b, a, { fit: "fill" }); // the height comes first there
    writeFileSync(to, await (format === "png" ? i.png() : i.jpeg({ quality: 82 })).bytes(), { mode: 0o600 });
    return true;
  } catch (e) {
    log("pictures", e as Error);
    return false;
  }
}
/** A smaller copy, or one in another format. Without it the picture itself is shown. */
async function shrink(f: string, to: string, how: string[], format = "jpeg") {
  if (LINUX) return convert(f, to, how, format);
  const r = await run(
    ["/usr/bin/sips", "-s", "format", format, ...(format === "jpeg" ? ["-s", "formatOptions", "82"] : []), ...how, f, "--out", to],
    {
      timeout: 30_000,
    },
  );
  if (r.code) log("pictures", `sips: ${r.err.slice(0, 200)}`);
  if (r.code || !existsSync(to)) return false;
  chmodSync(to, 0o600);
  return true;
}

// ---------------------------------------------------------------- what is asked for
export interface Wish {
  text?: unknown;
  how?: unknown;
  from?: unknown;
  model?: unknown;
  shape?: unknown;
  style?: unknown;
  /** The agent that asks, by name. */ by?: string;
  /** Goes ahead although something else uses the card. */ anyway?: boolean;
}
const words = (v: unknown) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > LONGEST ? no(`A description can have ${LONGEST} characters`) : s;
};
/** Puts a picture into the line. What it needs is checked here, before anything happens. */
export function make(uid: string, w: Wish): Picture {
  if (!hub.rowOf(uid)) return no("This session no longer exists");
  if (!pc()) return no("No PC with picture models is known. Baton looks for the Windows PC of your SSH setup");
  const l = shelf(uid),
    how: How = (["new", "edit", "again", "vary"] as const).find((h) => h === w.how) ?? "new",
    src = w.from === undefined ? undefined : find(uid, w.from),
    p: Picture = { id: crypto.randomUUID(), n: Math.max(0, ...l.map((x) => x.n)) + 1, at: now(), how, text: words(w.text), state: "wait" },
    P = prefs.pictures,
    // One that is still being made will be there when its turn has come: they are made one after the other.
    has = (x: Picture) => (isOpen(x) || (x.state === "ok" && !x.gone && fileOf(uid, x.n)) ? x : no("The file of this picture is gone")),
    model = (does: "make" | "change", usual: string) => {
      const m = modelOf(w.model === undefined ? usual : String(w.model)) ?? no("Unknown model");
      return m.does === does ? m.id : no(does === "make" ? `${m.name} only changes pictures` : `${m.name} only makes new pictures`);
    };
  if (how === "again") {
    // The same request, with another roll of the dice.
    const s = src ?? no("Choose a picture");
    if (s.how === "own") return no("This picture was not made here");
    if (s.from) has(find(uid, s.from));
    Object.assign(p, {
      how: s.how,
      same: s.n,
      text: s.text,
      from: s.from,
      model: s.model,
      shape: s.shape,
      style: s.style,
      strength: s.strength,
      w: s.w,
      h: s.h,
    });
  } else if (how === "new") {
    if (!p.text) return no("Describe the picture");
    p.model = model("make", P.make);
    p.shape = Object.hasOwn(SHAPES, String(w.shape)) ? (w.shape as Shape) : P.shape;
    if (modelOf(p.model)!.styles) {
      p.style = STYLES.find((s) => s.id === (w.style === undefined ? P.style : w.style))?.id;
      if (p.style) p.strength = P.strength;
    }
    Object.assign(p, sizeOf(p.shape, p.model, P.large));
  } else {
    const s = has(src ?? no("Choose a picture"));
    p.from = s.n;
    if (how === "edit") {
      if (!p.text) return no("Say what should change");
      p.model = model("change", P.change);
    } else {
      // The model that made it goes on from it. One that came from elsewhere is given to the one that changes pictures.
      const by = modelOf(s.model)?.does === "make" ? s : undefined;
      Object.assign(p, by ? { model: by.model, style: by.style, strength: by.strength } : { model: model("change", P.change) });
      p.text = by ? story(l, s) : VARY;
    }
  }
  p.seed = Math.floor(Math.random() * 2 ** 48);
  p.by = w.by;
  l.push(p);
  set(uid, p, {});
  begin(uid, p, w.anyway);
  return p;
}
/** A new session with local models that begins with a picture. In it one can also write to a text model. */
export function begun(w: Wish & { cwd?: unknown; private?: boolean }): string {
  if (!words(w.text)) return no("Describe the picture");
  if (!pc()) return no("No PC with picture models is known. Baton looks for the Windows PC of your SSH setup");
  const uid = w.private ? hub.blankPrivate() : hub.blank(String(w.cwd || ""), String(w.text));
  make(uid, { ...w, how: "new", from: undefined });
  return uid;
}
/** Pictures of the owner, to be changed here. The window sends them upright and without anything that a camera has written into them. */
export async function own(uid: string, bytes: Uint8Array, name: string): Promise<Picture> {
  if (!hub.rowOf(uid)) return no("This session no longer exists");
  plain(bytes); // before it gets a number
  const l = shelf(uid),
    n = Math.max(0, ...l.map((x) => x.n)) + 1,
    p: Picture = { id: crypto.randomUUID(), n, at: now(), how: "own", text: clip(name, 120), state: "work", say: "Reading the picture" };
  l.push(p);
  try {
    await store(uid, p, bytes);
  } catch (e) {
    l.splice(l.indexOf(p), 1);
    throw e;
  }
  set(uid, p, { state: "ok", say: undefined });
  return p;
}

// ---------------------------------------------------------------- one after the other
interface Turn_ {
  uid: string;
  p: Picture;
  stop: AbortController;
  anyway?: boolean;
  /** Settles when the PC has nothing more to do with it, whatever has come out. */ over: Promise<void>;
}
const turns = new Map<string, Turn_>();
let last: Promise<unknown> = Promise.resolve();
export const open = (uid?: string) => [...turns.values()].filter((t) => (!uid || t.uid === uid) && isOpen(t.p)).length;
/** Waits until nothing more happens to this picture by itself. */
export const settled = async (p: Picture) => {
  await turns.get(p.id)?.over;
  return p;
};
function begin(uid: string, p: Picture, anyway?: boolean) {
  const stop = new AbortController(),
    go = async () => {
      try {
        if (!stop.signal.aborted) await work(uid, p, stop.signal, anyway);
        else if (isOpen(p)) set(uid, p, { state: "stop", say: undefined, step: undefined });
      } finally {
        turns.delete(p.id);
        hub.touch(uid);
      }
    },
    over = (last = last.then(go, go).catch((e) => log("pictures", e as Error)));
  turns.set(p.id, { uid, p, stop, anyway, over: over as Promise<void> });
  hub.touch(uid);
}
/** From the look at the PC to the finished file, or to words about why there is none. */
async function work(uid: string, p: Picture, signal: AbortSignal, anyway?: boolean) {
  const since = now(),
    t: Turn = {
      signal,
      anyway,
      say: (say) => set(uid, p, { state: "work", say, step: undefined }, true),
      done: (x) => set(uid, p, { done: [...(p.done || []), x] }, true),
    };
  p.done = undefined;
  for (let n = 0; ; n++)
    try {
      await withComfy(t, (c, s) => paint(uid, p, c, s, t));
      alsoTo(uid, p);
      set(uid, p, { state: "ok", say: undefined, step: undefined, done: undefined });
      if (now() - since > 4000) hub.notify("done", uid, "", { who: `Picture ${p.n}`, line: "is ready" });
      return;
    } catch (e) {
      if (signal.aborted) return set(uid, p, { state: "stop", say: undefined, step: undefined, done: undefined });
      const off = e instanceof Off || (e instanceof Lost && e.gone);
      // The PC has the job and goes on with it, whatever happens to the connection.
      if (off && p.sent && n < TRIES.length) {
        set(uid, p, { state: "lost", say: "The connection broke off. The PC goes on, and Baton fetches the picture", step: undefined });
        await Promise.race([sleep(TRIES[n] * SEC), new Promise((ok) => signal.addEventListener("abort", ok, { once: true }))]);
        continue;
      }
      if (e instanceof Taken) {
        const need = "A picture needs about 10 GB. Baton did not start this, so it does not end it.";
        set(uid, p, { state: "ask", say: `${e.message}. ${need}`, step: undefined, done: undefined });
        return hub.notify("needs", uid, "The graphics card of the PC is in use", { who: `Picture ${p.n}` });
      }
      if (off && p.sent) set(uid, p, { state: "lost", say: "The PC does not answer. The picture may be there already", step: undefined });
      else {
        if (!(off || e instanceof Lost || e instanceof Refused || (e as any)?.expected)) log("pictures", e as Error);
        set(uid, p, {
          state: "err",
          say: clip((e as Error).message || "That did not work", 300),
          step: undefined,
          done: undefined,
          sent: undefined,
        });
      }
      if (now() - since > 4000) hub.notify("needs", uid, p.say || "", { who: `Picture ${p.n}`, line: "could not be made" });
      return;
    }
}
async function paint(uid: string, p: Picture, c: Comfy, s: Stats, t: Turn) {
  const m = modelOf(p.model)!,
    client = `baton-${p.id}`;
  clear(s);
  let r: ReturnType<typeof recipe> | undefined,
    sent: string[] = [];
  const job = p.sent ? await c.job(p.id) : null;
  if (!job && p.sent) {
    // Perhaps it was finished, and then the server has begun anew. The file has the name of its job. Without a file it never arrived there, or
    // was lost with the server: then it is sent once more, which can do no harm.
    const b = await c.fetch({ filename: `${p.id}_00001_.png`, subfolder: PLACE, type: "output" }).catch((e) => {
      if (e instanceof Lost && e.gone) throw e;
      return null;
    });
    if (b) {
      await store(uid, p, b);
      return tidy(copies(s, p, p.from ? [`${p.id}.png`] : []));
    }
  }
  if (!job) {
    let source: string | undefined;
    if (p.from) {
      t.say("Sending the picture to the PC");
      const { bytes, w, h } = await sendable(uid, find(uid, p.from));
      if (!p.shape) Object.assign(p, { w, h });
      source = await c.upload(`${p.id}.png`, PLACE, bytes);
      sent = [`${p.id}.png`];
    }
    r = recipe({
      ...{ id: p.id, model: p.model!, text: p.text, seed: p.seed!, w: p.w || 1024, h: p.h || 1024, source },
      ...{ style: p.style, strength: p.strength, helper: prefs.pictures.helper, how: p.how as "new" | "edit" | "vary" },
    });
  } else if (p.from) sent = [`${p.id}.png`];
  // From here on the PC may have it, also when its answer gets lost.
  const stop = c.listen(client, p.id, (b) => {
    const on = !r || b.node === r.paints;
    set(uid, p, { state: "work", say: on ? `${m.name} paints` : `${m.name} gets ready`, step: on ? b.step : undefined }, true);
  });
  const quit = () => void c.cancel(p.id).catch(() => {});
  t.signal.addEventListener("abort", quit, { once: true });
  try {
    if (r) {
      set(uid, p, { state: "work", say: `${m.name} gets ready`, sent: now() });
      try {
        await c.submit(p.id, client, r.flow);
      } catch (e) {
        if (e instanceof Refused) p.sent = undefined;
        throw e;
      }
    } else t.say(`${m.name} paints`);
    const j = await wait(c, p.id, t.signal);
    if (j.state === "cancelled") return void no("It was stopped on the PC");
    if (j.state === "failed")
      return void no(j.full ? "The graphics card of the PC is full. Another program may be using it" : `ComfyUI: ${j.why || "it failed"}`);
    if (j.state !== "done" || !j.files.length) return void no("ComfyUI has finished without a picture");
    t.say("Fetching the picture");
    await store(uid, p, await c.fetch(j.files[0]));
    p.ms = j.ms;
    c.forget(p.id).catch(() => {});
    tidy(
      copies(
        s,
        p,
        sent,
        j.files.map((f) => f.filename),
      ),
    );
  } catch (e) {
    // Stopped, or it did not work out: what was sent there to be changed goes at once as well. Only a job that goes on still needs it.
    if (!(e instanceof Lost && e.gone)) tidy(copies(s, p, sent));
    throw e;
  } finally {
    stop();
    t.signal.removeEventListener("abort", quit);
  }
}
async function wait(c: Comfy, id: string, signal: AbortSignal): Promise<Job> {
  for (let miss = 0; ;) {
    const j = await c.job(id);
    if (j && j.state !== "waits" && j.state !== "runs") return j;
    // Between two lists of ComfyUI a job can be in neither for a moment.
    if (!j && ++miss > 5) throw Object.assign(new Lost("ComfyUI on the PC was started again"), { gone: true });
    if (j) miss = 0;
    await sleep(Math.min(500, SEC / 2));
    signal.throwIfAborted();
  }
}
/** The files of a job on the PC, as it knows them. */
const copies = (s: Stats, p: Picture, sent: string[], made = [`${p.id}_00001_.png`]) => [
  ...(s.out ? made.map((f) => `${s.out}\\${PLACE}\\${f}`) : []),
  ...(s.in ? sent.map((f) => `${s.in}\\${PLACE}\\${f}`) : []),
];
/** A picture as it is sent to be changed: not larger than the models can take. */
async function sendable(uid: string, src: Picture): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const f = (src.state === "ok" && fileOf(uid, src.n)) || no(`Picture ${src.n} is not there, so it cannot be changed`),
    read = async (x: string) => plain(new Uint8Array(await Bun.file(x).arrayBuffer())),
    x = await read(f),
    to = fitting(x.w, x.h);
  if (to.w === x.w && to.h === x.h) return x;
  const tmp = join(picturesOf(uid), `.${src.n}.png`);
  try {
    return (await shrink(f, tmp, ["--resampleHeightWidth", String(to.h), String(to.w)], "png")) ? await read(tmp) : x;
  } finally {
    rmSync(tmp, { force: true });
  }
}

// ---------------------------------------------------------------- what the owner does with them
/** Stop, also while it only waits. */
export async function halt(uid: string, n: unknown) {
  const p = find(uid, n),
    t = turns.get(p.id);
  if (!t) {
    if (p.state !== "ok" && p.state !== "stop") set(uid, p, { state: "stop", say: undefined, step: undefined, done: undefined });
    return;
  }
  t.stop.abort(new Error("Stopped"));
  set(uid, p, { state: "stop", say: undefined, step: undefined, done: undefined });
}
const tried = new Set<string>();
/** The owner looks at a session: what was on the PC when Baton was closed is fetched now, without a click. */
export function resume(uid: string) {
  for (const p of shelf(uid))
    if (p.state === "lost" && p.sent && now() - p.sent < 86400_000 && !turns.has(p.id) && !tried.has(p.id)) {
      tried.add(p.id);
      begin(uid, p);
    }
}
/** Once more, after a question or a failure. */
export function retry(uid: string, n: unknown, anyway = false) {
  const p = find(uid, n);
  if (turns.has(p.id) || p.state === "ok") return;
  // A stopped one may still lie on the PC under its old name.
  if (p.state !== "lost") Object.assign(p, { id: crypto.randomUUID(), sent: undefined });
  set(uid, p, { state: "wait", say: undefined });
  begin(uid, p, anyway);
}
export async function drop(uid: string, n: unknown) {
  const p = find(uid, n);
  if (turns.has(p.id)) await halt(uid, n);
  const l = shelf(uid);
  l.splice(l.indexOf(p), 1);
  for (const f of [`${p.n}.png`, `${p.n}.jpg`]) rmSync(join(picturesOf(uid), f), { force: true });
  save(uid);
  hub.emit({ t: "pictures", uid, list: [], gone: [p.n] });
}
/** What an agent has got of it by the owner's word. */
export const mark = (uid: string, n: number, x: Pick<Partial<Picture>, "shown" | "put">) => set(uid, find(uid, n), x);
/** A name that says what it is: "A lighthouse on a cliff 3.png". */
export const nameOf = (p: Picture, uid: string) => {
  const l = shelf(uid),
    first = story(l, p).split(/[.\n]/)[0] || "Picture";
  return `${
    clip(
      first
        .replace(/[^\p{L}\p{N} _-]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim(),
      50,
    )
      .replace(/…$/, "")
      .trim() || "Picture"
  } ${p.n}.png`;
};
/** Lays a copy into a folder, never over something that is there. Gives back where. */
export function copyTo(uid: string, n: unknown, dir: string, name?: string): string {
  const p = find(uid, n),
    f = fileOf(uid, p.n) ?? no("The file of this picture is gone"),
    full = name || nameOf(p, uid),
    dot = full.lastIndexOf("."),
    stem = dot > 0 ? full.slice(0, dot) : full,
    ext = dot > 0 ? full.slice(dot) : ".png";
  mkdirSync(dir, { recursive: true });
  for (let i = 1; ; i++) {
    const to = join(dir, `${stem}${i > 1 ? ` (${i})` : ""}${ext}`);
    try {
      copyFileSync(f, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      chmodSync(to, 0o644);
      return to;
    } catch (e: any) {
      if (e.code !== "EEXIST" || i > 999) throw e;
    }
  }
}
/** Stop all open picture jobs of a session (used when ending a private session). */
export async function haltAll(uid: string) {
  const mine = [...turns.values()].filter((t) => t.uid === uid);
  for (const t of mine) t.stop.abort(new Error("Stopped"));
  if (mine.length) await Promise.race([Promise.allSettled(mine.map((t) => t.over)), sleep(5000)]);
  forget(uid);
}
/** The owner wants every picture in a folder of theirs as well. Never auto-copy private session pictures. */
function alsoTo(uid: string, p: Picture) {
  if (!prefs.pictures.folder || hub.isPrivate(uid)) return;
  try {
    copyTo(uid, p.n, prefs.pictures.folder);
  } catch (e) {
    log("pictures", `copy: ${(e as Error).message}`);
  }
}

/** The conversation goes on in another session: a branch, the next one after a long pause, or on another account. Its pictures go along as copies,
 * which take no room on the disk. */
export function along(from: string, to: string) {
  const a = picturesOf(from),
    b = picturesOf(to);
  if (!existsSync(join(a, LIST)) || existsSync(b)) return;
  const l = shelf(from).filter((p) => p.state === "ok");
  if (!l.length) return;
  ensureDir(b);
  for (const f of l.flatMap((p) => [`${p.n}.png`, `${p.n}.jpg`]))
    if (existsSync(join(a, f))) copyFileSync(join(a, f), join(b, f), constants.COPYFILE_FICLONE);
  // What an agent has got of a picture, only the one before has got.
  writeJson(join(b, LIST), { v: 1, list: l.map(({ shown, put, ...p }) => ({ ...p, id: crypto.randomUUID() })) });
  forget(to);
}

// ---------------------------------------------------------------- keeping them
/** How much all of them take. */
export function size(): { bytes: number; n: number } {
  let bytes = 0,
    n = 0;
  for (const d of existsSync(ROOT) ? readdirSync(ROOT) : [])
    for (const f of readdirSync(join(ROOT, d)))
      if (/\.(png|jpg)$/.test(f)) {
        bytes += statSync(join(ROOT, d, f), { throwIfNoEntry: false })?.size || 0;
        if (f.endsWith(".png")) n++;
      }
  return { bytes, n };
}
/** Only if the owner has set a time: older pictures go, and their place in the conversation says so. */
export function expire() {
  const days = prefs.pictures.keep;
  if (!days) return;
  const before = now() - days * 86400_000;
  for (const r of hub.all()) {
    if (!existsSync(join(picturesOf(r.uid), LIST))) continue;
    for (const p of shelf(r.uid).filter((x) => x.at < before && !x.gone && !turns.has(x.id))) {
      for (const f of [`${p.n}.png`, `${p.n}.jpg`]) rmSync(join(picturesOf(r.uid), f), { force: true });
      set(r.uid, p, { gone: true });
    }
  }
}
export function beginPictures() {
  hub.setPaints(open);
  hub.setHaltPictures(haltAll);
  setTimeout(expire, 45_000);
  setInterval(expire, 12 * 3600_000);
}
