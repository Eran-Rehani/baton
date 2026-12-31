// The Mac window's own door: only this Mac, only with the token of this start.
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import {
  RUN,
  VERSION,
  clients,
  isSecretInternal,
  join_,
  leave,
  onlyOnce,
  rpc,
  safePath,
  serveRequest,
  stay,
  stop,
  takeDownload,
  type Client,
} from "./api.ts";
import * as hub from "./hub.ts";
import { deliver } from "./away.ts";
import { door, openDoor } from "./connections/door.ts";
import { say } from "./desktop.ts";
import { serveFilm } from "./film.ts";
import { watched } from "./machines/index.ts";
import { keep } from "./notices.ts";
import { LINUX, uiBeside } from "./os.ts";
import { fileOf } from "./pictures/index.ts";
import * as priv from "./private.ts";
import * as relay from "./relay.ts";
import { blobs, mayShow } from "./tools.ts";
import { DATA, log, now, openMode, rid, within, writeJson } from "./util.ts";
import { BUILD } from "./version.ts";
import { forMac } from "./wording.ts";

const TOKEN = process.env.BATON_TOKEN || rid(40);
export const UI =
  process.env.BATON_UI || [uiBeside(process.execPath), join(import.meta.dir, "../dist/ui")].find((p) => existsSync(p)) || "";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
export const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const SAFE = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store" };
export const eq = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Without this Bun answers a fault with a page that shows source code and folders. */
export const PLAIN = {
  development: false,
  error(e: Error) {
    log("http", e);
    return new Response("Something went wrong", { status: 500, headers: SAFE });
  },
};
/** Pictures of a conversation and nothing else on the disk. */
export function picture(u: URL): Response | null {
  if (u.pathname.startsWith("/blob/")) {
    const b = blobs.get(u.pathname.slice(6));
    return b && /^image\/(png|jpeg|gif|webp)$/.test(b.mime)
      ? new Response(Buffer.from(b.data, "base64"), { headers: { ...SAFE, "content-type": b.mime } })
      : new Response("Gone", { status: 404 });
  }
  // A picture that was made here: /picture/<session>/<number>, and /s behind it for the small one.
  const made = /^\/picture\/([^/]+)\/(\d{1,6})(\/s)?$/.exec(u.pathname);
  if (made) {
    const f = fileOf(decodeURIComponent(made[1]), +made[2], !!made[3]);
    return f ? new Response(Bun.file(f), { headers: SAFE }) : new Response("Gone", { status: 404 });
  }
  // A file created inside a private session's temporary folder: /private-file/<uid>/<relative path>
  const pf = /^\/private-file\/([^/]+)\/(.+)$/.exec(u.pathname);
  if (pf) {
    const uid = decodeURIComponent(pf[1]),
      rel = decodeURIComponent(pf[2]),
      f = hub.isPrivate(uid) ? priv.resolveFile(uid, rel) : null;
    if (!f) return new Response("Gone", { status: 404, headers: SAFE });
    const name = basename(f).replace(/["\\\r\n]/g, "_");
    return new Response(Bun.file(f), { headers: { ...SAFE, "content-disposition": `attachment; filename="${name}"` } });
  }
  if (u.pathname !== "/file") return null;
  try {
    const f = safePath(u.searchParams.get("path") || "");
    if (mayShow(f) && /\.(png|jpe?g|gif|webp)$/i.test(f) && statSync(f).size < 30e6) return new Response(Bun.file(f), { headers: SAFE });
  } catch {}
  return new Response("Not found", { status: 404 });
}
const FILE_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".md": "text/plain; charset=utf-8",
  ".markdown": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".tsv": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".tex": "text/plain; charset=utf-8",
  ".bib": "text/plain; charset=utf-8",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};
const SAFE_INLINE = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "text/plain; charset=utf-8",
  "video/mp4",
  "video/quicktime",
]);
/** Streams a file to a local or paired Mac client (never phones). Respects safePath and openMode. */
export function openFile(u: URL): Response | null {
  const fetched = /^\/fetch-file\/([a-z2-7]{24})$/.exec(u.pathname);
  if (fetched) {
    const item = takeDownload(fetched[1]);
    if (!item || !existsSync(item.path)) return new Response("Gone", { status: 404, headers: SAFE });
    const name = item.name.replace(/["\\\r\n]/g, "_");
    if (item.removeAfter) setTimeout(() => rmSync(item.path, { force: true }), 60_000);
    return new Response(Bun.file(item.path), {
      headers: {
        ...SAFE,
        "content-security-policy": "default-src 'none'",
        "content-disposition": `attachment; filename="${name}"`,
      },
    });
  }
  if (u.pathname !== "/open-file") return null;
  try {
    const f = safePath(u.searchParams.get("path") || "");
    if (isSecretInternal(f)) return new Response("Forbidden", { status: 403, headers: SAFE });
    const st = statSync(f);
    if (!st.isFile()) return new Response("Not a file", { status: 400, headers: SAFE });
    if (st.size > 500e6) return new Response("File is larger than 500 MB", { status: 413, headers: SAFE });
    const mode = openMode(f, st),
      mime = FILE_MIME[extname(f).toLowerCase()] || "application/octet-stream",
      inline = u.searchParams.get("inline") === "1" && mode === "open" && SAFE_INLINE.has(mime),
      name = basename(f).replace(/["\\\r\n]/g, "_");
    return new Response(Bun.file(f), {
      headers: {
        ...SAFE,
        "content-type": mime,
        "content-security-policy": "default-src 'none'",
        "x-baton-open-mode": mode,
        "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
      },
    });
  } catch {
    return new Response("Not found", { status: 404, headers: SAFE });
  }
}
/** Any file that the owner attaches. It goes to the disk as it comes, not through memory. */
export async function upload(req: Request, max: number): Promise<Response> {
  const mime = (req.headers.get("content-type") || "application/octet-stream").split(";")[0].slice(0, 100),
    big = () =>
      Response.json({ error: `Larger than ${Math.round(max / 1e6)} MB. Write its path into the message instead` }, { status: 413 });
  if (Number(req.headers.get("content-length") || 0) > max) return big();
  let name = "file";
  try {
    name = decodeURIComponent(req.headers.get("x-name") || name).slice(0, 200);
  } catch {}
  const f = await hub.saveUpload(name, mime, new Response(req.body), req.headers.get("x-private") === "1");
  if (f.size <= max && f.size > 0) return Response.json(f);
  rmSync(f.path!, { force: true });
  return f.size ? big() : Response.json({ error: "This file is empty, or it is a folder" }, { status: 400 });
}
/**
 * On Linux an update replaces the files of the interface while this core still works. A page that is loaded after it would come from the new version
 * and talk to the old core. So the core keeps the interface that it was started with. (On a Mac nothing is installed before the core has ended.)
 */
const own = new Map<string, Uint8Array>();
if (LINUX && UI && existsSync(join(dirname(process.execPath), "build.json")))
  for (const f of readdirSync(UI, { recursive: true, withFileTypes: true }))
    if (f.isFile()) own.set(join(f.parentPath, f.name).slice(UI.length), readFileSync(join(f.parentPath, f.name)));
/** A file of the interface. */
export function asset(path: string, headers: Record<string, string> = {}): Response {
  const p = join(UI, path),
    kept = own.get(path);
  if (kept)
    return new Response(kept as BodyInit, {
      headers: { ...SAFE, "content-type": TYPES[extname(p)] || "application/octet-stream", "content-security-policy": CSP, ...headers },
    });
  if (!UI || !/^(\/[\w-][\w.-]*)+$/.test(path) || !statSync(p, { throwIfNoEntry: false })?.isFile())
    return new Response("Not found", { status: 404, headers: SAFE });
  return new Response(Bun.file(p), {
    headers: { ...SAFE, "content-type": TYPES[extname(p)] || "application/octet-stream", "content-security-policy": CSP, ...headers },
  });
}

export function serve() {
  let port = 0,
    lastClient = now();
  // Baton can work on without its window; the Mac app is then not there to show notifications.
  hub.onEvent((e) => {
    if (e.t === "notify" && !e.seen && ![...clients].some((c) => c.kind === "shell") && !process.env.BATON_KEEP) {
      const w = forMac(e);
      say(w.title, w.line, w.body || "Open Baton to see it");
    }
  });
  hub.onEvent((e) => {
    for (const c of clients) {
      if (c.kind === "phone") continue; // gateway.ts decides what those get
      if (e.t === "notify") {
        if (!e.seen) c.send({ ...e, mac: forMac(e) });
        continue;
      }
      if ((e.t === "items" || e.t === "drop" || e.t === "pictures" || e.t === "recap") && !c.subs.has(e.uid)) continue;
      if (e.t === "quit" && (c.kind !== "shell" || c.remote)) continue; // for the app on this Mac, not for one that looks in from another
      if (c.kind === "shell" && !["notify", "badge", "prefs", "quit"].includes(e.t)) continue;
      c.send(e);
    }
  });
  const srv = Bun.serve<{ c: Client }>({
    hostname: "127.0.0.1",
    port: Number(process.env.BATON_PORT || 0),
    idleTimeout: 120,
    maxRequestBodySize: 310e6,
    ...PLAIN,
    async fetch(req, s) {
      const u = new URL(req.url),
        host = req.headers.get("host") || "";
      if (host !== `127.0.0.1:${port}`) return new Response("Wrong host", { status: 421 }); // blocks DNS rebinding
      const origin = req.headers.get("origin");
      if (origin && origin !== `http://127.0.0.1:${port}`) return new Response("Forbidden", { status: 403 });
      if (u.pathname === "/mcp") return origin ? new Response("Forbidden", { status: 403 }) : door(req); // for agents, with their own keys
      const cookie = (req.headers.get("cookie") || "").match(/(?:^|;\s*)baton=([a-z2-7]+)/)?.[1] || "",
        given = u.searchParams.get("t") || req.headers.get("x-baton-token") || cookie;
      if (!eq(given, TOKEN)) return new Response("Open Baton from the app.", { status: 401 });
      if (u.pathname === "/ws")
        return s.upgrade(req, { data: { c: { id: rid(), subs: new Set(), terms: new Set(), kind: "ui", send: () => {} } } })
          ? undefined
          : new Response("WebSocket expected", { status: 400 });
      if (u.pathname === "/upload" && req.method === "POST") return upload(req, 300e6);
      if (u.pathname === "/notify" && req.method === "POST") {
        const m: any = await req.json().catch(() => null);
        if (!m || typeof m !== "object") return new Response("One message as JSON", { status: 400 });
        return Response.json({ phones: await deliver(keep(m)) });
      }
      if (req.method !== "GET") return new Response("Not found", { status: 404 });
      const pic = picture(u) || serveFilm(u, req, SAFE);
      if (pic) return pic;
      const dl = openFile(u);
      if (dl) return dl;
      const f = u.pathname === "/" ? "/index.html" : u.pathname;
      return asset(f, f === "/index.html" ? { "set-cookie": `baton=${TOKEN}; Path=/; HttpOnly; SameSite=Strict` } : {});
    },
    websocket: {
      maxPayloadLength: 8 << 20,
      idleTimeout: 240,
      sendPings: true,
      open(ws) {
        ws.data.c.send = (m) => {
          try {
            ws.send(JSON.stringify(m));
          } catch {}
        };
        join_(ws.data.c);
        stay(false);
      },
      close(ws) {
        leave(ws.data.c);
        lastClient = now();
      },
      message(ws, raw) {
        const c = ws.data.c;
        return serveRequest(c, String(raw), async (m, p, key) => {
          if (!Object.hasOwn(rpc, m)) throw new Error("Unknown request");
          return key ? onlyOnce("mac", key, async () => rpc[m](p, c)) : rpc[m](p, c);
        });
      },
    },
  });
  port = srv.port!;
  openDoor(port);
  writeJson(join(DATA, "core.json"), { port, token: TOKEN, pid: process.pid, version: VERSION, built: BUILD.built, at: now(), run: RUN });
  // Nothing of Baton keeps running without a reason: no window, no working agent, nothing scheduled, no phone access → exit.
  const grace = Number(process.env.BATON_GRACE) || 45_000;
  setInterval(
    () => {
      if ([...clients].some((c) => c.kind !== "phone") || process.env.BATON_KEEP || keeps.some((f) => f())) {
        lastClient = now();
        return;
      }
      if (hub.active() || (stay() && (relay.armed().length || watched().length))) {
        lastClient = Math.max(lastClient, now() - grace / 2);
        return;
      }
      if (now() - lastClient > grace) {
        log("nothing left to do");
        stop();
      }
    },
    Math.min(10_000, grace / 3),
  );
  return srv;
}
/** Further reasons to stay, set by the parts that have them. */
const keeps: (() => boolean)[] = [];
export const keepWhile = (f: () => boolean) => {
  keeps.push(f);
};
