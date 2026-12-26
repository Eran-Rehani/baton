// The model servers of the owner: which there are, where, how they are, and the way to them. They can be on any of the owner's machines.
// One is asked only when the owner looks at the page, starts it, or works with a model of it; never in the background.
import { existsSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { accounts, loadAccounts } from "../config.ts";
import { forget, keep, secret } from "../connections/secrets.ts";
import * as hub from "../hub.ts";
import { homes, isOff } from "../machines/index.ts";
import { forward } from "../machines/ssh.ts";
import { closeTunnels, road } from "../machines/tunnels.ts";
import type { Place } from "../machines/types.ts";
import * as card from "../pictures/card.ts";
import type { AccountCaps, ModelInfo } from "../types.ts";
import { DATA, HOME, log, now, readJson, run, shared, sleep, writeJson } from "../util.ts";
import { Lost, origin } from "./net.ts";
import { KINDS, type LocalModel, type ModelServer, type ServerView, type Starter } from "./types.ts";
import { healthy, kindOf, load, loaded, models, putAway, unload, type Way } from "./wire.ts";

/** The account of all local models. */
export const LOCAL = "local";
const FILE = join(DATA, "models.json"),
  /** Where model servers usually listen: Ollama, LM Studio, llama.cpp and MLX, vLLM. */
  PORTS = (process.env.BATON_MODEL_PORTS || "11434,1234,8080,8000").split(",").map(Number), // others in tests
  /** The machine that Baton runs on. It needs no way to it. */ HERE = "mac";
let servers: ModelServer[] = [];
interface State {
  state: ServerView["state"];
  at: number;
  why?: string;
  busy?: boolean;
}
const states = new Map<string, State>();
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const WINDOWS = [4096, 8192, 16384, 32768, 65536, 131072, 262144];
/** Room for real work, where the machine has room for it. A plain server that does not tell its window gets a careful guess. */
const usual = (place?: string, silent = false) => (silent ? 8192 : place === HERE && totalmem() < 20e9 ? 16384 : 32768);
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "server";

export function loadServers() {
  const l = readJson<{ servers?: ModelServer[] }>(FILE)?.servers;
  // Somebody may have edited the file. What makes no sense is left out.
  servers = (Array.isArray(l) ? l : []).filter(
    (s) =>
      typeof s?.id === "string" &&
      /^[a-z0-9-]{1,50}$/.test(s.id) &&
      Object.hasOwn(KINDS, s.kind) &&
      ((typeof s.place === "string" && Number.isInteger(s.port)) || (typeof s.address === "string" && URL.canParse(s.address))),
  );
  for (const s of servers) {
    s.models = Array.isArray(s.models) ? s.models : [];
    s.ctx = WINDOWS.includes(s.ctx) ? s.ctx : usual(s.place);
    s.name = text(s.name, 40) || KINDS[s.kind];
    if (starts(s)) s.models = both([]); // whether one of them runs is found out when it is asked
  }
}
export function beginLocal() {
  loadServers();
  card.setFreed(freeOllama);
  hub.refreshCaps(LOCAL, 0).catch((e) => log("local", e as Error));
}
function save() {
  writeJson(FILE, { servers });
  const a = accounts.find((x) => x.id === LOCAL);
  if (a && !!a.installed !== servers.length > 0) {
    loadAccounts();
    hub.emit({ t: "accounts", list: accounts.map((x) => ({ ...x, accountFile: undefined })) });
  }
  hub.refreshCaps(LOCAL, 0).catch(() => {});
}
const server = (id: unknown): ModelServer => {
  const s = servers.find((x) => x.id === id);
  if (!s) throw new Error("This model server is not in the list any more");
  return s;
};
const place = (s: ModelServer): Place | undefined => (s.place ? homes().find((p) => p.id === s.place) : undefined);
const where = (s: ModelServer) => (s.address ? new URL(s.address).host : place(s)?.name || "A machine that was removed");
const LMS = () => process.env.BATON_LMS || join(HOME, ".lmstudio/bin/lms");
/** The text models of the owner's PC that Baton can start. They share one port, and the graphics card with the picture models (pictures/card.ts). */
const STARTERS: Starter[] = [
  { id: "qwen4", name: "Qwen4 35B", script: "llama_start.ps1", args: { Mode: "cache" }, like: "qwen4", ctx: 32768 },
  { id: "muse", name: "Muse Glimmer 30B", script: "muse_start.ps1", args: { Mode: "draft" }, like: "muse", ctx: 32768 },
];
/** On this server Baton starts the models itself. */
const starts = (s: ModelServer) => s.port === card.TEXT && !!s.place && s.place === card.pc()?.id && s.kind === "openai";
/** It runs on the PC with the one graphics card. */
const shares = (s: ModelServer) => !!s.place && s.place === card.pc()?.id;
/** What the server says it has, together with what Baton could start instead. */
const both = (l: LocalModel[]): LocalModel[] => {
  const is = (m: LocalModel) => STARTERS.find((x) => `${m.id} ${m.name}`.toLowerCase().includes(x.like));
  return [
    ...STARTERS.map((x): LocalModel => {
      const m = l.find((y) => is(y) === x);
      return { ...m, id: x.id, name: x.name, max: x.ctx, now: m ? (m.now ?? x.ctx) : undefined, as: m?.id };
    }),
    ...l.filter((m) => !is(m)),
  ];
};
const startable = (s: ModelServer) => s.kind === "lmstudio" && s.place === HERE && existsSync(LMS());
export const view = (): ServerView[] =>
  servers.map((s) => {
    const st = states.get(s.id);
    return {
      ...{ ...s, where: where(s), state: st?.state || "new", why: st?.why, busy: st?.busy },
      ...{ start: startable(s) || undefined, auto: starts(s) || undefined },
    };
  });

// ---------------------------------------------------------------- the way to them
export interface Lease extends Way {
  /** Has to be called when the request is over. `broken`: the way did not hold, the next request opens a new one. */ done(
    broken?: boolean,
  ): void;
}
/** The way to a server for one request. */
export async function reach(s: ModelServer, signal?: AbortSignal): Promise<Lease> {
  const key = s.key ? (await secret<{ access: string }>(`model-${s.id}`))?.access : undefined;
  if (s.address) return { url: origin(s.address).origin, key, signal, done: () => {} };
  const p = place(s);
  if (!p) throw new Lost(where(s));
  return { ...(await road(p, s.port!)), key, signal };
}
export async function closeAll() {
  for (const k of [...held.keys()]) drop(k);
  await Promise.allSettled(freeing);
  closeTunnels();
}

// ---------------------------------------------------------------- how they are
const looks = new Map<string, ReturnType<typeof shared<LocalModel[]>>>();
/** Asks a server what it has. Callers at the same moment share one question. */
export function look(s: ModelServer): Promise<LocalModel[]> {
  let one = looks.get(s.id);
  if (!one) looks.set(s.id, (one = shared<LocalModel[]>()));
  return one(async () => {
    states.set(s.id, { ...(states.get(s.id) || { state: "new", at: 0 }), busy: true });
    let w: Lease | undefined;
    try {
      w = await reach(s);
      const l = starts(s) ? both(await models(s.kind, w)) : await models(s.kind, w);
      w.done();
      states.set(s.id, { state: "on", at: now() });
      if (servers.includes(s) && !Bun.deepEquals(s.models, l)) {
        s.models = l;
        save();
      }
      return l;
    } catch (e) {
      w?.done(e instanceof Lost && e.gone);
      states.set(s.id, { state: "off", at: now(), why: (e as Error).message });
      throw e;
    }
  });
}
/** The owner looks at the list: servers whose answer is old are asked again. One that is off is not asked at every look. */
export function refresh(): ServerView[] {
  for (const s of servers) {
    const st = states.get(s.id);
    if (!st?.busy && now() - (st?.at || 0) > (st?.state === "off" ? (s.place === HERE ? 5000 : 60_000) : 15_000)) look(s).catch(() => {});
  }
  return view();
}
/** Asks the usual ports of every machine that answers. */
export const finding = shared<{ found: number }>();
export const find = () =>
  finding(async () => {
    const before = servers.length;
    await Promise.allSettled(
      homes().map(async (p) => {
        const ports = PORTS.filter((x) => !servers.some((s) => s.place === p.id && s.port === x));
        if (!ports.length || isOff(p.id)) return;
        const t = p.ssh ? await forward(p, ports) : null;
        try {
          await Promise.allSettled(
            ports.map(async (port) => {
              const w = { url: `http://127.0.0.1:${t ? t.ports.get(port) : port}`, timeout: 4000 },
                kind = await kindOf(w);
              if (kind) enter({ place: p.id, port, kind }, await models(kind, w).catch(() => []));
            }),
          );
        } finally {
          t?.close();
        }
        // The text models of the PC are normally off. Their scripts say that they are there.
        if (p.id !== card.pc()?.id || servers.some((s) => s.place === p.id && s.port === card.TEXT)) return;
        if ((await card.scripts(STARTERS.map((x) => x.script))).length) enter({ place: p.id, port: card.TEXT, kind: "openai" }, []);
      }),
    );
    // LM Studio's server is normally off. The program itself says that it is there.
    if (existsSync(LMS()) && !servers.some((s) => s.place === HERE && s.kind === "lmstudio"))
      enter({ place: HERE, port: 1234, kind: "lmstudio" }, []);
    refresh();
    return { found: servers.length - before };
  });
function enter(x: Pick<ModelServer, "place" | "port" | "address" | "kind"> & { name?: string }, l: LocalModel[]): ModelServer {
  const base = slug(`${x.place || new URL(x.address!).hostname} ${x.kind === "openai" ? "models" : x.kind}`),
    twin = servers.some((s) => s.place === x.place && s.address === x.address && s.kind === x.kind);
  let id = base;
  for (let n = 2; servers.some((s) => s.id === id); n++) id = `${base}-${n}`;
  const s: ModelServer = {
    ...x,
    id,
    name: x.name || KINDS[x.kind] + (twin && x.port ? ` ${x.port}` : ""),
    ctx: usual(x.place, x.kind === "openai" && !l.some((m) => m.now)),
    models: l,
  };
  if (starts(s)) Object.assign(s, { name: x.name || "llama.cpp", models: both(l) });
  servers = [...servers, s];
  if (l.length) states.set(id, { state: "on", at: now() });
  save();
  return s;
}

// ---------------------------------------------------------------- what the owner changes
export async function add(p: { place?: unknown; port?: unknown; address?: unknown; name?: unknown; key?: unknown }): Promise<string> {
  const key = text(p.key, 500) || undefined,
    name = text(p.name, 40) || undefined,
    typed = text(p.address, 300);
  let x: Pick<ModelServer, "place" | "port" | "address">;
  if (typed) x = { address: origin(typed).origin };
  else {
    const m = homes().find((h) => h.id === p.place),
      port = Number(p.port);
    if (!m) throw new Error("Choose a machine");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Enter the port of the server");
    x = { place: m.id, port };
  }
  if (servers.some((s) => (x.address ? s.address === x.address : s.place === x.place && s.port === x.port)))
    throw new Error("This server is in the list already");
  const probe: ModelServer = { ...x, id: "new", name: "", kind: "openai", ctx: 0, models: [] },
    w = await reach(probe);
  let kind: ModelServer["kind"] | null, l: LocalModel[];
  try {
    const way = { url: w.url, key, timeout: 8000 };
    kind = await kindOf(way);
    if (!kind) throw new Error("There is no model server that Baton knows");
    l = await models(kind, way);
  } finally {
    w.done();
  }
  const s = enter({ ...x, kind, name }, l);
  if (key) await setKey(s, key);
  return s.id;
}
async function setKey(s: ModelServer, key: string) {
  if (key) await keep(`model-${s.id}`, { access: key }, () => servers.includes(s));
  else await forget(`model-${s.id}`);
  s.key = !!key || undefined;
  save();
}
export async function set(p: { id: unknown; name?: unknown; ctx?: unknown; key?: unknown }) {
  const s = server(p.id);
  if (p.name !== undefined) s.name = text(p.name, 40) || KINDS[s.kind];
  if (p.ctx !== undefined) {
    if (!WINDOWS.includes(p.ctx as number)) throw new Error("Choose one of the sizes");
    s.ctx = p.ctx as number;
  }
  if (p.key !== undefined) return setKey(s, text(p.key, 500));
  save();
}
export async function remove(id: unknown) {
  const s = server(id);
  servers = servers.filter((x) => x !== s);
  states.delete(s.id);
  if (s.key) await forget(`model-${s.id}`).catch((e) => log("model key", e as Error));
  save();
}
const starting = shared<void>();
/** Starts LM Studio's server on the machine that Baton runs on. */
export async function start(id: unknown): Promise<void> {
  const s = server(id);
  if (!startable(s)) throw new Error("Start this server on its own machine");
  await starting(async () => {
    const r = await run([LMS(), "server", "start", "--port", String(s.port), "--bind", "127.0.0.1"], { timeout: 60_000 });
    if (r.code) throw new Error("LM Studio did not start");
  });
  await look(s);
}

// ---------------------------------------------------------------- models
export interface Chosen {
  server: ModelServer;
  model: LocalModel;
}
/** "windows-ollama/qwen3.5:latest" → the server and its model, as far as they are known. */
export function parts(full: string): { server?: ModelServer; model: string } {
  const i = full.indexOf("/");
  return { server: servers.find((s) => s.id === full.slice(0, i)), model: full.slice(i + 1) };
}
/** A model that Baton starts when it is needed. A session can begin before that. */
export function ahead(full: string): Chosen | null {
  const { server: s, model } = parts(full),
    m = s && starts(s) && STARTERS.some((x) => x.id === model) ? s.models.find((x) => x.id === model) : undefined;
  return m ? { server: s!, model: m } : null;
}
/** Has the graphics card of the PC while one of its models answers. For every other machine there is nothing to wait for. */
export async function onCard(full: string, t: card.Turn): Promise<() => void> {
  const { server: s, model } = parts(full);
  if (!s || !shares(s)) return () => {};
  const off = await card.hold(starts(s) ? model : s.id, t.signal, t.say);
  try {
    if (!starts(s)) await card.clearFor(t);
  } catch (e) {
    off();
    throw e;
  }
  if (s.kind === "ollama") (lent.get(s.id) || lent.set(s.id, new Set()).get(s.id)!).add(model);
  return off;
}
/** Which kind of work the card has now. A model that was found before another one had the card is not there any more. */
export const epoch = (full: string) => {
  const s = parts(full).server;
  return s && shares(s) ? card.turn : 0;
};
/** Models that Ollama on the PC has loaded for Baton. Before a picture they make room; Ollama itself goes on. */
const lent = new Map<string, Set<string>>();
async function freeOllama(at: string) {
  for (const s of servers.filter((x) => x.place === at && lent.get(x.id)?.size)) {
    const w = await reach(s).catch(() => null);
    if (!w) continue;
    for (const m of lent.get(s.id)!) await putAway(w, m).catch(() => {});
    w.done();
    lent.delete(s.id);
  }
}
/** The one that is wanted runs on the PC. What runs there otherwise makes room, if it is Baton's. The caller holds the card. */
async function started(s: ModelServer, id: string, t: card.Turn): Promise<Chosen> {
  const x = STARTERS.find((y) => y.id === id),
    find = () => s.models.find((m) => m.id === id && (m.now || !x)),
    seen = await look(s).then(find, () => undefined);
  if (seen) return { server: s, model: seen };
  if (!x) throw new Error(`${id} does not run on ${where(s)} any more. Choose another model.`);
  if (!(await card.startText(x, t))) {
    // It may be the right one, and only an old connection to its predecessor has failed.
    const m = await look(s).then(find, () => undefined);
    if (m) return { server: s, model: m };
    throw new Error(`Another model runs on ${where(s)}, and Baton did not start it. Choose that one, or end it there first`);
  }
  // The port stands long before the model is there.
  for (const until = now() + 180_000; now() < until;) {
    t.signal.throwIfAborted();
    const w = await reach(s, t.signal).catch(() => null);
    if (w && (await healthy(w))) {
      w.done();
      const m = await look(s).then(find, () => undefined);
      if (m) return { server: s, model: m };
    } else w?.done(true);
    await sleep(500);
  }
  throw new Error(`${x.name} does not answer on ${where(s)}. Its log is in D:\\AI\\logs`);
}
/** Makes sure that a model is really there. Servers can quietly take another one, or be off. */
export async function choose(full: string, t?: card.Turn): Promise<Chosen> {
  const { server: s, model } = parts(full);
  if (!s) throw new Error("The server of this model is not in the list any more. Choose another model.");
  if (starts(s) && t) return started(s, model, t);
  let l: LocalModel[];
  try {
    l = await look(s);
  } catch (e) {
    if (!(e instanceof Lost && e.gone && startable(s))) throw new Error(`${s.name}, ${where(s)}: ${(e as Error).message}`);
    await start(s.id);
    l = s.models;
  }
  const m = l.find((x) => x.id === model);
  if (!m) throw new Error(`${model} is no longer on ${s.name}, ${where(s)}. Choose another model.`);
  return { server: s, model: m };
}
/** The window for a model: as it is loaded, or what the owner set, and never more than the model can take. */
export const windowOf = ({ server: s, model: m }: Chosen): number =>
  (s.kind === "ollama" ? undefined : m.now) ?? Math.min(s.ctx, m.max ?? s.ctx);

/** Models that Baton has loaded itself, and the sessions that work with a model. It goes again when none of them does. */
const held = new Map<string, { server: ModelServer; instance: string }>(),
  users = new Map<string, Set<string>>(),
  loading = new Map<string, Promise<void>>();
/**
 * Before the first request of a turn. LM Studio would load the model with a small window; so Baton loads it, once for all sessions.
 * Ollama loads by itself, with the window that comes with the request.
 */
export async function ready(c: Chosen, user: string, w: Way): Promise<Chosen> {
  const { server: s, model: m } = c,
    k = `${s.id}/${m.id}`;
  if (starts(s)) (users.get(k) || users.set(k, new Set()).get(k)!).add(user);
  if (s.kind !== "lmstudio") return c;
  (users.get(k) || users.set(k, new Set()).get(k)!).add(user);
  if (m.now) return c;
  let p = loading.get(k);
  if (!p) {
    p = (async () => {
      const instance = await load({ url: w.url, key: w.key }, m.id, windowOf(c));
      if (instance) held.set(k, { server: s, instance });
      if (!users.has(k)) return drop(k); // everybody has left meanwhile
      await look(s).catch(() => {});
    })().finally(() => loading.delete(k));
    loading.set(k, p);
  }
  // Whoever is stopped meanwhile does not wait any longer; the others do.
  await Promise.race([p, new Promise((_, no) => w.signal?.addEventListener("abort", () => no(w.signal!.reason), { once: true }))]);
  return { server: s, model: s.models.find((x) => x.id === m.id) ?? m };
}
/** Models that are being freed right now. The ways to their servers stay open for so long. */
const freeing = new Set<Promise<void>>();
function drop(k: string): Promise<void> {
  const h = held.get(k);
  held.delete(k);
  if (!h) return Promise.resolve();
  const p = (async () => {
    const w = await reach(h.server).catch(() => null);
    if (!w) return;
    await unload(w, h.instance);
    w.done();
  })().finally(() => freeing.delete(p));
  freeing.add(p);
  return p;
}
/** A session has ended or sleeps. */
export async function leave(user: string) {
  for (const [k, u] of users)
    if (u.delete(user) && !u.size) {
      users.delete(k);
      await drop(k);
      // Nobody works with it any more, so the graphics card is free for whatever the owner does there.
      const s = parts(k).server;
      if (s && starts(s) && ![...users.keys()].some((x) => parts(x).server === s))
        await card.stopAll("text").catch((e) => log("card", e as Error));
    }
}
export const inMemory = (c: Chosen, w: Way) => loaded(c.server.kind, { ...w, timeout: 4000 }, c.model.id).catch(() => undefined);

/** "9.7B" → 9.7 */
const billions = (s = "") => (/^\d/.test(s) ? parseFloat(s) / (/m$/i.test(s) ? 1000 : 1) : 0);
const K = (n: number) => `${Math.round(n / 1024)}K`;
/** What the pickers show. Only what is known already: nothing is asked for it. */
export function caps(): AccountCaps {
  const alone = (s: ModelServer) => servers.filter((x) => where(x) === where(s)).length < 2,
    l: ModelInfo[] = servers.flatMap((s) =>
      s.models.map((m) => ({
        id: `${s.id}/${m.id}`,
        name: m.name,
        group: alone(s) ? where(s) : `${where(s)}, ${s.name}`,
        desc: [m.size, `${K(windowOf({ server: s, model: m }))} window`, m.tools === false && "can only talk, no tools"]
          .filter(Boolean)
          .join(", "),
        efforts: m.think === "levels" ? ["low", "medium", "high"] : m.think ? ["none", "default"] : undefined,
        defaultEffort: m.think === "levels" ? "medium" : m.think ? "default" : undefined,
      })),
    ),
    // The first model of each server that can work, which with Ollama is the one that was installed last. Of these the largest one, because
    // small models are not up to much, and rather one whose server has just answered.
    able = servers.flatMap((s) => {
      const m = s.models.find((x) => x.tools !== false);
      return m ? [{ id: `${s.id}/${m.id}`, on: states.get(s.id)?.state === "on", size: billions(m.size) }] : [];
    }),
    best = able.sort((a, b) => Number(b.on) - Number(a.on) || b.size - a.size)[0],
    first = l.find((m) => m.id === best?.id) ?? l[0];
  if (first) first.isDefault = true;
  return {
    at: now(),
    models: l,
    commands: [],
    access: ["plan", "ask", "edits", "auto", "full"],
    defaultModel: first?.id,
    error: l.length ? undefined : servers.length ? "None of the model servers has shown its models yet" : "Add a model server in Settings",
  };
}
