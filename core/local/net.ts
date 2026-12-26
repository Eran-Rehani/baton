// Requests to model servers. A conversation must not leave the owner's own machines: only private addresses are talked to, nothing is
// redirected, and no proxy gets to see it.
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

/** What a model server said or did, in words for the owner. */
export class Lost extends Error {
  /** Nothing came back at all: the server is not there, or the way to it is broken. */ gone = false;
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}
const v4 = (ip: string) => {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b < 128) // carrier networks, and Tailscale
  );
};
/** An address that only the owner's own networks know. */
export function isPrivate(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return v4(ip);
  if (kind !== 6) return false;
  const s = ip.toLowerCase(),
    mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mapped ? v4(mapped) : s === "::1" || /^f[cd]/.test(s) || /^fe[89ab]/.test(s);
}
const OUTSIDE = "Only addresses in your own network can be used, so that conversations stay on your machines";
/** "192.168.1.20:8080" or "http://studio.local:1234/v1" as an address to talk to. */
export function origin(text: string): URL {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    throw new Lost("This is not an address");
  }
  if (u.username || u.password) throw new Lost("An address must not contain a login");
  const h = u.hostname.replace(/^\[|\]$/g, "");
  if (!(isIP(h) ? isPrivate(h) : /(^|\.)localhost$|\.(local|ts\.net)$/i.test(h))) throw new Lost(OUTSIDE);
  return new URL(u.origin);
}
/** A name can lead anywhere. It is looked up before anything is sent. */
export async function inside(u: URL): Promise<void> {
  const h = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(h)) return void (isPrivate(h) || outside());
  const l = await lookup(h, { all: true }).catch(() => []);
  if (!l.length) throw Object.assign(new Lost("Unknown address"), { gone: true });
  if (!l.every((x) => isPrivate(x.address))) outside();
}
const outside = () => {
  throw new Lost(OUTSIDE);
};
/** Bun sends requests through a proxy that the environment names, also those to this very machine. */
function direct(host: string) {
  const e = process.env;
  if (!["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"].some((k) => e[k] || e[k.toLowerCase()])) return;
  for (const k of ["NO_PROXY", "no_proxy"]) if (!`,${e[k] || ""},`.includes(`,${host},`)) e[k] = e[k] ? `${e[k]},${host}` : host;
}
export interface Ask {
  body?: unknown;
  key?: string;
  signal?: AbortSignal;
  /** For the whole of it. None: a model may take minutes to load. */ timeout?: number;
}
/** The answer as soon as it begins. An error of the server becomes a Lost with its own words. */
export async function request(url: string, o: Ask = {}): Promise<Response> {
  const u = new URL(url),
    late = o.timeout ? AbortSignal.timeout(o.timeout) : undefined,
    signal = o.signal && late ? AbortSignal.any([o.signal, late]) : (o.signal ?? late);
  await inside(u);
  direct(u.hostname);
  let r: Response;
  try {
    r = await fetch(u.href, {
      method: o.body === undefined ? "GET" : "POST",
      headers: {
        accept: "application/json",
        ...(o.body === undefined ? {} : { "content-type": "application/json" }),
        ...(o.key ? { authorization: `Bearer ${o.key}` } : {}),
      },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      redirect: "error",
      signal,
      timeout: false, // Bun's own limit of five minutes is shorter than some models need to load
    } as RequestInit);
  } catch (e) {
    if (o.signal?.aborted) throw e;
    if (/redirect/i.test(String((e as any)?.code))) throw new Lost("It wants to send Baton to another address");
    throw Object.assign(new Lost(late?.aborted ? "No answer" : "Not running"), { gone: true });
  }
  if (r.ok) return r;
  const said = await text(r, 20_000).catch(() => "");
  if (r.status === 401 || r.status === 403) throw new Lost("It wants a key", r.status);
  throw new Lost(words(said) || `It answered with an error (${r.status})`, r.status);
}
/** The message in an error, however the server wraps it. */
export function words(s: string): string {
  let v: any;
  try {
    v = JSON.parse(s);
  } catch {
    return /^\s*</.test(s) ? "" : s.trim().slice(0, 300);
  }
  const e = v?.error?.message ?? v?.error ?? v?.message ?? v?.detail;
  return typeof e === "string" ? e.trim().slice(0, 400) : "";
}
export async function text(r: Response, max: number): Promise<string> {
  const l: Uint8Array[] = [];
  let n = 0;
  for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
    if ((n += c.length) > max) throw new Lost("Its answer is too long");
    l.push(c);
  }
  return Buffer.concat(l).toString("utf8");
}
/** A short question. Null: this server does not know it. LM Studio says so with a friendly 200. */
export async function json(url: string, o: Ask = {}): Promise<any> {
  try {
    const r = await request(url, { timeout: 6000, ...o }),
      v = JSON.parse(await text(r, 8_000_000));
    return v && typeof v === "object" && !(typeof v.error === "string" || (v.error && !v.data)) ? v : null;
  } catch (e) {
    if (e instanceof Lost && !e.gone && e.status !== 401 && e.status !== 403) return null;
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}
/** One piece of an answer. What it says is the conversation, so an error does not quote it: errors go into the log. */
export function piece(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    throw new Lost("The server has sent something that cannot be read");
  }
}
/** The lines of an answer that comes bit by bit. */
export async function* lines(r: Response, signal?: AbortSignal): AsyncGenerator<string> {
  const d = new TextDecoder();
  let buf = "";
  try {
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
      buf += d.decode(c, { stream: true });
      let i: number,
        from = 0;
      while ((i = buf.indexOf("\n", from)) >= 0) {
        yield buf.slice(from, buf[i - 1] === "\r" && i > from ? i - 1 : i);
        from = i + 1;
      }
      buf = buf.slice(from);
      if (buf.length > 20_000_000) throw new Lost("Its answer is too long");
    }
  } catch (e) {
    if (signal?.aborted || e instanceof Lost) throw e;
    throw Object.assign(new Lost("The connection to the model broke off"), { gone: true });
  }
  if (buf.trim()) yield buf;
}
