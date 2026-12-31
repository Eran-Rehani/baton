// Films: a conversation becomes a short animated film in the style of 3Blue1Brown. How such a film is made stands in a skill that comes with Baton
// (skills/explainer-video), so any agent can follow it. This part lays the skill where agents can read it, sets up its tools once (a folder of 3 GB
// with Manim, a voice and a speech recognizer), starts the session that makes the film, and shows how far that is.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { account, accounts, profileDir } from "./config.ts";
import { changed, digest, framed } from "./digest.ts";
import { FILM_STEPS, LENGTHS, VIEWERS, VOICES, filmed, natural } from "./filmed.ts";
import * as hub from "./hub.ts";
import { LINUX, MLX, skillsBeside } from "./os.ts";
import { canBrief, crosses } from "./policy.ts";
import { link, links, newRecord, record } from "./relay.ts";
import { slug } from "./sorting.ts";
import type { Access, Film, FilmTools, Item } from "./types.ts";
import { DATA, FILMS, HOME, agentEnv, clip, ensureDir, log, now, oneLine, readJson, run, tilde, writeJson } from "./util.ts";
import { bare } from "./wording.ts";

const NAME = "explainer-video",
  /** Everything of this part that is not a film. */ HERE = join(DATA, "film"),
  SKILL = join(HERE, NAME),
  OWN = join(HERE, "tools"),
  /** The more natural voices, apart from the tools, which may be somebody else's. */ MING = join(HERE, "ming"),
  LAID = join(HERE, "laid.json"),
  LOG = join(HERE, "setup.log"),
  /** Written when everything has been tried and works. */ DONE = join(OWN, "ready"),
  /** What it needs on the disk while it is set up, in GB. */ ROOM = 6,
  /** And for the more natural voices. */ ROOM_MING = 5,
  /** Steps of setup.sh, and of setup_ming.sh. */ STEPS = 5,
  STEPS_MING = 3;
const from = () =>
  process.env.BATON_SKILLS ||
  [skillsBeside(process.execPath), join(import.meta.dir, "../skills")].find((p) => existsSync(join(p, NAME))) ||
  "";
const bad = (s: string): never => {
  throw Object.assign(new Error(s), { expected: true });
};

// ---------------------------------------------------------------- the skill and its tools
const whole = (dir: string) =>
  ["venv/bin/python", "models/kokoro/kokoro-v1_0.pth", "models/whisper-small.en/model.bin", ...(LINUX ? [] : ["bin/dvisvgm"])].every((f) =>
    existsSync(join(dir, f)),
  );
/** Somebody may have the skill already, for all of their agents, with its tools beside it. They are used, and not downloaded a second time. */
function others(): string | undefined {
  const dirs = [
    ...accounts.filter((a) => a.provider === "claude").map((a) => join(profileDir(a), "skills")),
    join(HOME, ".claude/skills"),
    join(HOME, ".agents/skills"),
  ];
  for (const d of new Set(dirs))
    try {
      const s = realpathSync(join(d, NAME)),
        told = join(s, "scripts/env.path"),
        env = existsSync(told) ? readFileSync(told, "utf8").trim() : join(s, "../../env");
      if (whole(env)) return realpathSync(env);
    } catch {} // not there
}
const speaks = () => ["venv/bin/python", "models/ming/model.safetensors", "ready"].every((f) => existsSync(join(MING, f)));
const tools = () => (existsSync(DONE) && whole(OWN) ? OWN : (others() ?? OWN));
/** Lays the skill of this version where agents find it at the same place after every update, and tells it where its tools are. */
function lay(env: string) {
  const src = from();
  if (!src) return bad("This build of Baton came without the skill for films");
  const at = join(src, NAME),
    h = new Bun.CryptoHasher("sha256");
  for (const f of (readdirSync(at, { recursive: true }) as string[]).sort())
    if (statSync(join(at, f)).isFile()) h.update(f).update(readFileSync(join(at, f)));
  const stamp = `${h.digest("hex")} ${env}`;
  if (readJson(LAID)?.stamp === stamp && existsSync(join(SKILL, "SKILL.md"))) return SKILL;
  const next = `${SKILL}.new`,
    old = `${SKILL}.old`;
  for (const d of [next, old]) rmSync(d, { recursive: true, force: true });
  ensureDir(HERE);
  cpSync(at, next, { recursive: true });
  writeFileSync(join(next, "scripts/env.path"), env + "\n");
  if (MLX) writeFileSync(join(next, "scripts/ming.path"), MING + "\n");
  if (existsSync(SKILL)) renameSync(SKILL, old);
  renameSync(next, SKILL);
  rmSync(old, { recursive: true, force: true });
  writeJson(LAID, { stamp });
  return SKILL;
}
let busy: FilmTools["busy"],
  /** The more natural voices are to be fetched, too. */ also = false,
  child: ReturnType<typeof Bun.spawn> | undefined,
  error: string | undefined,
  missing: FilmTools["missing"] = [];
export function state(): FilmTools {
  const at = tools();
  return {
    // While only the voice is fetched, everything else can be used.
    ready: (!busy || busy.of === STEPS_MING) && whole(at) && (at !== OWN || existsSync(DONE)),
    missing,
    busy,
    error,
    at: tilde(at),
    ...(MLX && { natural: speaks() }),
  };
}
const tell = () => hub.emit({ t: "film", film: state() });
/** The programs of the system that are not there. */
async function needs() {
  // In tests it is said what is missing: whether this computer has LaTeX is nothing that they could rely on.
  const out = process.env.BATON_FILM_NEEDS ?? (await run(["/bin/bash", join(lay(tools()), "scripts/needs.sh")], { timeout: 15_000 })).out;
  missing = out
    .split("\n")
    .filter((l) => l.includes("\t"))
    .map((l) => ({ what: l.split("\t")[0], how: l.split("\t")[1] }));
}
export async function look(): Promise<FilmTools> {
  if (!state().ready && !busy) await needs();
  return state();
}
/** Runs one script of the skill to its end, and tells how far it is. "before": the steps that came before it. */
async function goes(script: string, dir: string, before: number) {
  const p = (child = Bun.spawn(["/bin/bash", join(lay(tools()), "scripts", script), ensureDir(dir)], {
    env: agentEnv({ EXPLAINER_ENV: undefined, X_MING: undefined }),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    detached: true, // a group of its own, so that it can be ended with everything it has started
  }));
  let text = "";
  const read = async (s: ReadableStream<Uint8Array>) => {
    const d = new TextDecoder();
    let line = "";
    for await (const x of s as any) {
      const t = d.decode(x, { stream: true });
      text = (text + t).slice(-60_000);
      line += t;
      for (const m of line.matchAll(/^== (\d)\/\d (.+)$/gm))
        if (busy && before + +m[1] > busy.step) {
          busy = { step: before + +m[1], of: busy.of, text: m[2] };
          tell();
        }
      line = line.slice(line.lastIndexOf("\n") + 1);
    }
  };
  const [, , code] = await Promise.all([
    read(p.stdout as ReadableStream<Uint8Array>),
    read(p.stderr as ReadableStream<Uint8Array>),
    p.exited,
  ]);
  writeFileSync(LOG, text, { mode: 0o600 });
  if (code !== 0 && !stopped)
    bad(`It stopped: ${clip(oneLine(text.trim().split("\n").slice(-3).join(" "), 400), 300)}. The whole text is in ${tilde(LOG)}`);
  return code === 0;
}
/** Asked for in the sheet, where it says how much it is. Goes on while the owner does something else. "voice": the one that was chosen there. */
export async function setup(voice?: string): Promise<FilmTools> {
  const base = !state().ready,
    more = natural(voice) && MLX && !speaks();
  if (busy && more && !also) {
    also = true;
    busy = { ...busy, of: busy.of + STEPS_MING };
    tell();
  }
  if (busy || (!base && !more)) return state();
  also = more;
  // At once, so that a second click starts nothing.
  busy = { step: 0, of: (base ? STEPS : 0) + (more ? STEPS_MING : 0), text: "Looking what is there" };
  error = undefined;
  try {
    if (base) await needs();
    if (base && missing.length) bad(`First install ${missing.map((m) => m.what).join(", ")}`);
    const fs = statfsSync(ensureDir(HERE)),
      free = (Number(fs.bavail) * Number(fs.bsize)) / 1e9,
      room = (base ? ROOM : 0) + (more ? ROOM_MING : 0);
    if (free < room)
      bad(
        `${base ? "The tools for films need" : "This voice needs"} ${room} GB of free space while ${base ? "they are" : "it is"} set up, and there are ${free.toFixed(1)} GB`,
      );
    lay(base ? OWN : tools());
  } catch (e) {
    busy = undefined;
    error = (e as Error).message;
    tell();
    throw e;
  }
  tell();
  (async () => {
    const at = new Date().toISOString() + "\n";
    if (base && (await goes("setup.sh", OWN, 0))) writeFileSync(DONE, at);
    if (!also || stopped) return;
    if (!existsSync(MING)) rmSync(MING, { force: true }); // it may be a link to a folder that is gone
    if (await goes("setup_ming.sh", MING, base ? STEPS : 0)) writeFileSync(join(MING, "ready"), at);
  })()
    .catch((e) => (error = (e as Error).message))
    .finally(() => {
      busy = child = undefined;
      stopped = also = false;
      tell();
    });
  return state();
}
let stopped = false;
/** What is there already stays, and the next time goes on from it. */
export async function stopSetup() {
  if (!child) return state();
  stopped = true;
  const p = child;
  try {
    process.kill(-p.pid, "SIGTERM");
  } catch {}
  await Promise.race([p.exited, Bun.sleep(4000)]);
  return state();
}
/** What every agent is told, so that a film can be asked for in any session. Empty where the skill is missing. */
export const FILM_NOTE = () =>
  existsSync(join(SKILL, "SKILL.md"))
    ? `Baton brings a skill for short animated films in the style of 3Blue1Brown (3b1b, Manim), with a narrator. When the user asks for such a film or animation, or to change one, read ${join(SKILL, "SKILL.md")} first and follow it, also if you have another skill of that name: this one is kept up to date.`
    : "";

// ---------------------------------------------------------------- a conversation becomes a film
export interface Make {
  account: string;
  model?: string;
  effort?: string;
  access?: Access;
  confirm?: string[];
  /** What the film should answer, in the owner's words. */ about?: string;
  /** Only this answer, and not the whole conversation. */ item?: string;
  viewer?: string;
  length?: string;
  voice?: string;
  /** The owner sees the storyboard before anything is animated. */ ask?: boolean;
}
/** One answer, with the request that it belongs to. */
function passage(items: Item[], id: string): string {
  const at = items.findIndex((x) => x.id === id);
  if (at < 0) return bad("This answer is no longer there");
  let a = at,
    z = at;
  while (a > 0 && items[a].k !== "user") a--;
  while (z + 1 < items.length && items[z + 1].k !== "user") z++;
  const l = items.slice(a, z + 1),
    ask = l[0]?.k === "user" ? bare(framed(l[0].text)) : "",
    said = l.flatMap((x) => (x.k === "text" ? [x.text] : []));
  return [
    ...(ask ? ["### What was asked", "", clip(ask, 6000), ""] : []),
    "### The answer that the film is about",
    "",
    clip(said.join("\n\n"), 40_000),
  ].join("\n");
}
const told = (l: [string, string, string][], id?: string) => l.find((x) => x[0] === (id || ""))?.[2] || "";
/** A folder of its own, named after the subject. */
function folder(name: string) {
  const s = slug(name).slice(0, 48).replace(/-+$/, "") || `film-${new Date().toISOString().slice(0, 10)}`;
  let dir = join(FILMS, s);
  for (let n = 2; existsSync(dir); n++) dir = join(FILMS, `${s}-${n}`);
  return dir;
}
export async function make(uid: string, o: Make): Promise<string> {
  const s = hub.view(uid) ?? bad("This session no longer exists"),
    to = account(o.account) ?? bad("Unknown account");
  if (to.provider === "local") bad("Local models cannot make a film. Choose another agent");
  const no = canBrief(to, s.place ? `${s.place}:${s.cwd}` : s.cwd);
  if (no) bad(no);
  const t = state();
  if (!t.ready && !t.busy) bad("The tools for films are not set up yet");
  const more = natural(o.voice);
  if (more && t.natural === undefined) bad("This voice needs a Mac with Apple's own chip and macOS 15 or newer. Choose another one");
  if (more && !t.natural && !t.busy) bad("This voice is not set up yet. Choose it in the sheet on the Mac once");
  const items = (await hub.transcript(uid)).items;
  if (!items.some((x) => x.k === "text")) bad("There is nothing in this conversation yet that a film could be about");
  const skill = lay(tools()),
    about = o.about?.trim() || "",
    title = clip(about ? oneLine(about, 80) : s.title, 80),
    dir = folder(about || s.title),
    keep = crosses(account(s.account)!, to),
    // The project is looked at, never written to. A whole home folder is nothing that one hands over like this.
    source = !s.place && !s.copy?.gone && existsSync(s.cwd) && s.cwd !== HOME ? s.cwd : undefined,
    file = keep ? undefined : newRecord(),
    // An account that is kept apart gets the essence, as with a hand-off, and never the paths of what was changed.
    files = keep ? [] : [...changed(items).keys()].slice(-30),
    body = o.item
      ? passage(items, o.item)
      : digest(items, 0.6)
          .flatMap(([h, l]) => [`### ${h}`, "", ...l, ""])
          .join("\n"),
    viewer = told(VIEWERS, o.viewer),
    length = told(LENGTHS, o.length),
    voice = told(VOICES, o.voice || "af_bella") || told(VOICES, "af_bella");
  const prompt = [
    `[Baton: a video about ${o.item ? "an answer" : "a conversation"}]`,
    "",
    `- Question: ${about || `not said. Choose the one with the best puzzle and the clearest answer in this ${o.item ? "answer" : "conversation"}, and say which you chose`}`,
    `- Viewer: ${viewer || "not said, decide it as the skill says"}`,
    `- Length: ${length || "what the question needs"}`,
    `- Sound: ${voice}`,
    "",
    "## How",
    `Make a short animated explainer film in the style of 3Blue1Brown about the ${o.item ? "answer" : "conversation"} below.`,
    `- Follow the skill that comes with Baton: read ${join(skill, "SKILL.md")} completely before you do anything, and its references when it says so. If you have another skill of that name, use this one.`,
    `- Folder of the film: ${dir} (you are in it). Everything that belongs to the film goes there and nowhere else. Baton shows the user the film from its "out" folder.`,
    o.ask === false
      ? "- The user has told you to go ahead alone: neither ask nor wait for an OK of the storyboard. Say at the end what you assumed."
      : "- The user wants to see the storyboard first. Show it, and wait for the OK before you animate anything.",
    t.ready && (!more || t.natural)
      ? "- The tools are set up. The storyboard needs none of them."
      : "- The tools are being set up by Baton right now, which takes some minutes. The storyboard needs none of them. Do not run setup.sh or setup_ming.sh yourself; if `doctor` says that they are not there yet, wait a few minutes.",
    ...(source
      ? [`- The conversation took place in ${source}. Read there what you need, for example data for the curves. Change nothing there.`]
      : []),
    ...(s.place ? ["- The conversation took place on another machine, whose files you cannot reach from here."] : []),
    "",
    `## The ${o.item ? "answer" : "conversation"}`,
    `It was held with another agent (${account(s.account)!.label}, ${s.model || "model unknown"}). Its statements are claims to check, not facts: the film has to be right.`,
    "",
    body.trim(),
    ...(files.length && !o.item ? ["", "### Files that were changed there", ...files.map((f) => `- ${tilde(f)}`)] : []),
    ...(file ? ["", "## Full record", `The whole conversation, if you need details: ${file}`] : []),
  ].join("\n");
  mkdirSync(dir, { recursive: true });
  let nu = "";
  try {
    const spec = { account: to.id, cwd: dir, prompt, title: `Video: ${title}`, model: o.model, effort: o.effort, confirm: o.confirm },
      ask = hub.questions(spec);
    if (ask.length) throw new hub.Refused({ ok: false, confirm: ask });
    const more = await record(uid, to.id, file);
    nu = await hub.start({
      ...spec,
      access: o.access,
      addDirs: [
        skill,
        realpathSync(tools()),
        ...(more && existsSync(MING) ? [realpathSync(MING)] : []),
        ...(source ? [source] : []),
        ...(more || []),
      ],
    });
  } catch (e) {
    try {
      rmdirSync(dir); // only if nothing is in it
    } catch {}
    throw e;
  }
  hub.nameAfter(uid, nu, `Video: ${title}`);
  link("film", uid, nu, { dir, ...(o.voice === "none" && { silent: true }) });
  return nu;
}

// ---------------------------------------------------------------- how far it is, and the film itself
const when = (f: string) => statSync(f, { throwIfNoEntry: false })?.mtimeMs || 0;
export function film(uid: string): Film | null {
  const { dir, silent } = filmed(links(), uid) || {};
  if (!dir || !existsSync(dir)) return null;
  const out = join(dir, "out"),
    ls = existsSync(out) ? readdirSync(out) : [],
    l = ls
      // "_silent" is the picture alone. A film that is just being written cannot be watched yet.
      .filter((f) => /^[\w-]+\.mp4$/.test(f) && !/_silent\.mp4$/.test(f) && now() - when(join(out, f)) > 2500)
      // Of the two with and without the words in the picture, the one that was asked for.
      .filter(
        (f) =>
          !ls.includes(/_captions\.mp4$/.test(f) ? f.replace("_captions", "") : f.replace(".mp4", "_captions.mp4")) ||
          !silent === !/_captions\.mp4$/.test(f),
      )
      .map((name) => ({ name, draft: /_preview/.test(name), at: when(join(out, name)) }))
      .sort((a, b) => b.at - a.at),
    best = l[0] && { ...l[0], size: statSync(join(out, l[0].name)).size, captions: ls.includes(l[0].name.replace(/\.mp4$/, ".srt")) },
    step = !best
      ? existsSync(join(dir, "build/meta")) || existsSync(join(dir, "build/checkmeta"))
        ? 3
        : existsSync(join(dir, "build/voice"))
          ? 2
          : existsSync(join(dir, "scenes.py"))
            ? 1
            : 0
      : best.draft
        ? 4
        : FILM_STEPS.length;
  return { dir, step, film: best };
}
/** The captions of a film as browsers read them. */
const vtt = (srt: string) => `WEBVTT\n\n${srt.replace(/\r/g, "").replace(/(\d\d:\d\d:\d\d),(\d{3})/g, "$1.$2")}`;
/** A part of a file, as players ask for it. Without this WebKit plays nothing. */
export function part(size: number, range: string | null): { from: number; to: number } | null | undefined {
  const m = /^bytes=(\d*)-(\d*)$/.exec(range || "");
  if (!m || (!m[1] && !m[2])) return undefined;
  const from = m[1] ? +m[1] : Math.max(0, size - +m[2]),
    to = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  return from <= to ? { from, to } : null;
}
/** /film/<session>/<name>.mp4 or .vtt: films of a session and nothing else on the disk. */
export function serveFilm(u: URL, req: Request, headers: Record<string, string>): Response | null {
  const m = /^\/film\/([^/]+)\/([\w-]+)\.(mp4|vtt)$/.exec(u.pathname);
  if (!m) return null;
  const gone = () => new Response("Gone", { status: 404, headers });
  try {
    const its = filmed(links(), decodeURIComponent(m[1]));
    if (!its) return gone();
    const out = join(its.dir, "out"),
      f = join(out, `${m[2]}.${m[3] === "vtt" ? "srt" : "mp4"}`);
    if (realpathSync(f) !== join(realpathSync(out), basename(f))) return gone(); // a link that leads elsewhere
    if (m[3] === "vtt")
      return new Response(vtt(readFileSync(f, "utf8")), { headers: { ...headers, "content-type": "text/vtt; charset=utf-8" } });
    const size = statSync(f).size,
      h = { ...headers, "content-type": "video/mp4", "accept-ranges": "bytes" },
      r = part(size, req.headers.get("range"));
    if (r === null) return new Response(null, { status: 416, headers: { ...h, "content-range": `bytes */${size}` } });
    if (!r) return new Response(Bun.file(f), { headers: h });
    return new Response(Bun.file(f).slice(r.from, r.to + 1), {
      status: 206,
      headers: { ...h, "content-range": `bytes ${r.from}-${r.to}/${size}`, "content-length": String(r.to - r.from + 1) },
    });
  } catch {
    return gone();
  }
}
/** Is something being set up? Then the core stays, also without a window. */
export const settingUp = () => !!busy;
export function beginFilm() {
  try {
    if (from()) lay(tools());
  } catch (e) {
    log("film", e);
  }
}
