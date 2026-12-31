// The door for the owner's phone. It listens on this Mac only and is shown to the private Tailscale network by Tailscale Serve, which adds
// the certificate. Off until the owner turns it on. Every request has to come through that network, from the owner's own account, to the
// right address, and from the page itself; and everything beyond the pairing screen needs the secret of a paired phone.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { RUN, VERSION, beforeEnd, join_, leave, onlyOnce, rpc, serveRequest, setGate, type Client } from "./api.ts";
import { beginAway, setWatching, test } from "./away.ts";
import { kv } from "./db.ts";
import * as dev from "./devices.ts";
import * as hub from "./hub.ts";
import { pushHost, vapid, type Subscription } from "./push.ts";
import { described, event, run as runFor } from "./remote.ts";
import { forget } from "./relay.ts";
import { GATE } from "./os.ts";
import { leader, macName, standby } from "./standby.ts";
import { serveFilm } from "./film.ts";
import { CSP, PLAIN, SAFE, UI, asset, keepWhile, openFile, picture, upload } from "./server.ts";
import { expose, serving, tailnet, unexpose, type Tailnet } from "./tailnet.ts";
import { log, now, rid, sleep } from "./util.ts";

export const PORT = Number(process.env.BATON_GATE_PORT) || GATE;
const TARGET = `http://127.0.0.1:${PORT}`;
const COOKIE = "__Host-baton";
interface Phone extends Client {
  device: dev.Device;
  /** When the phone last said that Baton is in front. It repeats that every 25 s, because a suspended app cannot say goodbye. */ front: number;
  end(code: number, why: string): void;
}
interface MacClient extends Client {
  remote: true;
  device: dev.Device;
  end(code: number, why: string): void;
}
const phones = new Set<Phone>();
const macs = new Set<MacClient>();
let srv: ReturnType<typeof listen> | null = null,
  /** This Mac's name and account in the network, as last known. A moment without an answer does not lock the owner out. */
  net: Pick<Tailnet, "name" | "login"> = { name: "", login: "" },
  why = "",
  link = "";
interface Wish {
  on: boolean;
  /** Baton's entry in Tailscale may exist and has to be taken back when phones are switched off. */ shown?: boolean;
}
const wish = (): Wish => kv.get<Wish>("phones") || { on: false },
  /** While another Mac leads, the phone reaches that one. The wish stays, for the day this Mac leads again. */ wanted = () =>
    wish().on === true && standby() == null;
const know = (n: Tailnet) => {
  if (n.name && n.login) net = { name: n.name, login: n.login };
  return n;
};

// ---------------------------------------------------------------- on and off
let line: Promise<unknown> = Promise.resolve();
/** Switching on, off and checking happen one after the other. */
const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
  const p = line.then(f, f);
  line = p.catch(() => {});
  return p;
};
/** Starts the door if the owner wants it and the network is there. Called again until it works. */
async function openGate(): Promise<void> {
  const n = know(await tailnet());
  why = link = "";
  if (!n.installed) why = "Tailscale is not installed on this Mac";
  else if (!n.running || !n.name || !n.login) why = "Tailscale is not connected";
  else if (!n.https) why = "HTTPS certificates are off in Tailscale";
  if (why || !wanted()) return;
  if (!srv)
    try {
      srv = listen();
    } catch (e) {
      why = `Port ${PORT} is in use by another program`;
      log("gateway", e as Error);
      await takeBack(); // our address must not lead to that program
      return;
    }
  kv.set("phones", { ...wish(), shown: true });
  const r = await expose(net.name, TARGET);
  if (r.ok && wanted()) return;
  why = r.why || "";
  link = r.link || "";
  close_();
  if (!wanted()) await takeBack();
}
/** Removes Baton's entry from Tailscale. If there is no answer it is tried again later. */
async function takeBack() {
  if (!wish().shown) return;
  if (!net.name) know(await tailnet());
  if (net.name && (await unexpose(net.name, TARGET))) kv.set("phones", { ...wish(), shown: false });
}
function close_() {
  for (const p of phones) p.end(1001, "off");
  for (const m of macs) m.end(1001, "off");
  srv?.stop(true);
  srv = null;
}
export async function turn(on: boolean) {
  if (on && standby() != null) throw new Error(`Your phone and other Macs reach Baton on ${leader()}`);
  kv.set("phones", { ...wish(), on });
  if (on) await inTurn(openGate);
  else {
    // The door closes at once; taking back the address may take a moment.
    dev.cancelCode();
    close_();
    why = link = "";
    await inTurn(takeBack);
  }
  return status();
}
/** When the core ends, the address must not stay behind for whoever takes the port next. */
export const shut = () => (wish().shown ? Promise.race([inTurn(takeBack), sleep(2500)]) : Promise.resolve());
export const on = () => wanted() && !!srv;
/** Everything the settings page shows. */
export async function status() {
  if (wanted() && !srv) await inTurn(openGate); // the owner may just have fixed what was missing
  const n = know(await tailnet());
  return {
    on: wanted(),
    ready: on() && (await serving(n.name, TARGET)) === "ours",
    why,
    link,
    url: n.name ? `https://${n.name}` : "",
    host: macName(),
    tailscale: { installed: n.installed, running: n.running, https: n.https, phones: n.phones, macs: n.macs },
    pairing: dev.pairing(),
    devices: dev.devices().map(({ push, ...d }) => ({
      ...d,
      push: !!push,
      online: [...phones, ...macs].some((p) => p.device.id === d.id),
    })),
    activity: dev.activity(40).map((a) => ({ ...a, target: described(a.target) })),
  };
}
/** Calls of the Mac window about phones and remote Macs. No phone can reach these. */
export const calls = {
  phones: status,
  phonesOn: (p: any) => turn(p.on === true),
  pairStart: (p: any) => {
    if (!on()) throw new Error("Turn on access first");
    const scope = p.scope === "mac" ? "mac" : p.scope === "view" ? "view" : "act";
    return dev.offerCode(scope);
  },
  pairCancel: () => void dev.cancelCode(),
  phoneSet: (p: any) => {
    dev.change(String(p.id), {
      ...(typeof p.name === "string" && p.name.trim() ? { name: p.name } : {}),
      ...(p.scope === "view" || p.scope === "act" ? { scope: p.scope } : {}),
      ...(typeof p.details === "boolean" ? { details: p.details } : {}),
    });
    return status();
  },
  phoneRemove: (p: any) => {
    dev.revoke(String(p.id));
    return status();
  },
  phoneTest: (p: any) => test(String(p.id)),
};
export function beginGateway() {
  dev.beginDevices();
  dev.whenRevoked((id) => {
    const gone = !dev.device(id);
    for (const p of phones) if (p.device.id === id) p.end(gone ? 4001 : 4000, "changed");
    for (const m of macs) if (m.device.id === id) m.end(gone ? 4001 : 4000, "changed");
    if (gone || dev.device(id)?.scope === "view") forget(id);
  });
  setGate(on);
  keepWhile(on); // a phone or remote Mac can only reach a core that runs
  setWatching((id) => [...phones].some((p) => p.device.id === id && now() - p.front < 40_000));
  Object.assign(rpc, calls);
  beginAway();
  hub.onEvent((e) => {
    for (const p of phones) {
      const x = event(e, p);
      if (x) p.send(x);
    }
  });
  const check = () => {
    dev.expire();
    if (srv && !wanted()) close_(); // this Mac was just paired to another one
    const todo = !wanted() ? takeBack : srv ? async () => void know(await tailnet()) : openGate;
    inTurn(todo).catch((e) => log("gateway", e));
  };
  beforeEnd(shut);
  check();
  setInterval(check, 60_000);
}

// ---------------------------------------------------------------- the door
const text = (s: string, status: number) => new Response(s, { status, headers: { "cache-control": "no-store" } });
const page = () => ({
  "content-security-policy":
    CSP.replace("connect-src 'self'", `connect-src 'self' wss://${net.name}`) + "; manifest-src 'self'; worker-src 'self'",
});
const packed = new Map<string, { at: number; gz: Uint8Array<ArrayBuffer> }>();
/** Interface files, compressed for mobile data. */
async function shell(path: string, req: Request): Promise<Response> {
  const r = asset(path, page());
  if (r.status !== 200 || !/\.(js|css|html)$/.test(path) || !/\bgzip\b/.test(req.headers.get("accept-encoding") || "")) return r;
  const f = join(UI, path), // one copy per file, however the address was written
    at = statSync(f).mtimeMs;
  let p = packed.get(f);
  if (p?.at !== at) packed.set(f, (p = { at, gz: Bun.gzipSync(new Uint8Array(await Bun.file(f).arrayBuffer())) }));
  const h = new Headers(r.headers);
  h.set("content-encoding", "gzip");
  return new Response(p.gz, { headers: h });
}
/** Which script the phone's page loads now. A page that the phone has kept asleep since before an update sees by it that it is an old one. */
function build(): string | undefined {
  try {
    return readFileSync(join(UI, "phone.html"), "utf8").match(/\/app\.js\?v=(\w+)/)?.[1];
  } catch {}
}
const cookieOf = (req: Request) => (req.headers.get("cookie") || "").match(/(?:^|;\s*)__Host-baton=([\w.-]+)/)?.[1];
/** Good for a year; no script can read it, and no other page can use it. */
const cookie = (secret: string) => `${COOKIE}=${secret}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=31536000`;
/** The paired device behind a request, or null. The app on another Mac names itself in a header, which no web page can do unasked. */
function deviceOf(req: Request): dev.Device | null {
  const byCookie = dev.authenticate(cookieOf(req));
  if (byCookie) return byCookie;
  const hdr = req.headers.get("x-baton-device") || undefined;
  if (!hdr) return null;
  const byHdr = dev.authenticate(hdr);
  return byHdr?.scope === "mac" ? byHdr : null;
}
/** Why a request is not let in at all. Runs before anything else, also for the pairing screen. */
function refuse(req: Request, u: URL): Response | null {
  const h = req.headers,
    origin = h.get("origin"),
    from = h.get("sec-fetch-site");
  if (!wanted()) return text("Off", 403);
  if (!net.name || h.get("host") !== net.name) return text("Wrong address", 421); // also blocks DNS rebinding
  if (h.has("tailscale-funnel-request")) return text("Not from the internet", 403);
  if (!net.login || h.get("tailscale-user-login") !== net.login) return text("This Baton belongs to someone else", 403);
  if (origin && origin !== `https://${net.name}`) return text("Forbidden", 403);
  if (from && from !== "same-origin" && from !== "none" && u.pathname !== "/") return text("Forbidden", 403);
  return null;
}
const small = async (req: Request, max = 4096): Promise<any> => {
  if (!/^application\/json/.test(req.headers.get("content-type") || "") || Number(req.headers.get("content-length") || 0) > max)
    return null;
  const s = await req.text();
  try {
    return s.length <= max ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};
/** Uploads count against a limit of their own: they take disk space. */
const sent = new Map<string, number[]>();
const mayUpload = (id: string) => {
  const l = (sent.get(id) || []).filter((t) => t > now() - 600_000);
  sent.set(id, [...l, now()]);
  return l.length < 30;
};
function listen() {
  return Bun.serve<{ p?: Phone; mac?: MacClient }>({
    hostname: "127.0.0.1",
    port: PORT,
    idleTimeout: 120,
    maxRequestBodySize: 310e6,
    ...PLAIN,
    async fetch(req, s) {
      const u = new URL(req.url),
        bad = refuse(req, u);
      if (bad) return bad;
      const d = deviceOf(req),
        isMac = d?.scope === "mac",
        get = req.method === "GET" || req.method === "HEAD";

      // Before pairing: the empty shell of the app, whether this device is known, and the code.
      if (u.pathname === "/me" && get)
        return Response.json(
          d
            ? {
                name: d.name,
                scope: d.scope,
                details: d.details,
                push: !!d.push,
                ...(isMac ? {} : { key: (await vapid()).pub, page: build() }),
                host: macName(),
                version: VERSION,
                run: RUN,
              }
            : // A Mac that was removed is told so clearly: it must not take a door that is closed for a moment for that.
              req.headers.has("x-baton-device")
              ? { gone: true }
              : {},
          { headers: { "cache-control": "no-store" } },
        );
      if (u.pathname === "/pair" && req.method === "POST") {
        const b = await small(req),
          r = b && dev.redeem(String(b.code || ""), String(b.name || ""));
        if (!r)
          return Response.json(
            { error: dev.pairing() ? "Wrong code" : "The code is no longer valid. Show a new one on the Mac." },
            { status: 403 },
          );
        dev.record(r.device.id, "paired");
        hub.emit({ t: "phones" });
        return Response.json(
          { ok: true, scope: r.device.scope, deviceId: r.device.id, name: r.device.name, host: macName() },
          { headers: { "set-cookie": cookie(r.cookie) } },
        );
      }
      if (get && isMac && (u.pathname === "/" || u.pathname === "/index.html")) {
        // The window of the other Mac comes with the header; what its page loads and asks later carries the cookie.
        const r = await shell("/index.html", req),
          given = req.headers.get("x-baton-device");
        if (given) r.headers.set("set-cookie", cookie(given));
        return r;
      }
      if (
        get &&
        !["/ws", "/file", "/open-file", "/app.html", "/index.html"].includes(u.pathname) &&
        !/^\/(blob|picture|film|private-file|fetch-file)\//.test(u.pathname)
      )
        return shell(u.pathname === "/" ? "/phone.html" : u.pathname, req);

      // From here on only paired devices.
      if (!d) return text("Pair this phone first", 401);
      if (u.pathname === "/ws") {
        if (isMac) {
          const mac: MacClient = {
            id: rid(),
            kind: "ui",
            remote: true,
            device: d,
            subs: new Set(),
            terms: new Set(),
            send: () => {},
            end: () => {},
          };
          return s.upgrade(req, { data: { mac } }) ? undefined : text("WebSocket expected", 400);
        }
        const p: Phone = {
          id: rid(),
          kind: "phone",
          device: d,
          front: now(),
          subs: new Set(),
          terms: new Set(),
          send: () => {},
          end: () => {},
        };
        return s.upgrade(req, { data: { p } }) ? undefined : text("WebSocket expected", 400);
      }
      if (u.pathname === "/upload" && req.method === "POST") {
        if (isMac) return upload(req, 300e6);
        return d.scope !== "act"
          ? Response.json({ error: "This phone may only look" }, { status: 403 })
          : mayUpload(d.id)
            ? upload(req, 60e6)
            : Response.json({ error: "Too many files. Wait a moment." }, { status: 429 });
      }
      if (u.pathname === "/push" && req.method === "POST") {
        if (isMac) return Response.json({ ok: true });
        const b = (await small(req)) || {},
          sub: Subscription | null | undefined = b.sub;
        if (sub && (!pushHost(String(sub.endpoint)) || String(sub.endpoint).length > 1000 || !sub.keys?.p256dh || !sub.keys?.auth))
          return Response.json({ error: "This push service is not supported" }, { status: 400 });
        dev.change(d.id, {
          ...(sub === undefined
            ? {}
            : {
                push: sub && {
                  endpoint: sub.endpoint,
                  keys: { p256dh: String(sub.keys.p256dh).slice(0, 200), auth: String(sub.keys.auth).slice(0, 100) },
                },
              }),
          ...(typeof b.details === "boolean" ? { details: b.details } : {}),
        });
        hub.emit({ t: "phones" });
        return Response.json({ ok: true });
      }
      if (u.pathname === "/leave" && req.method === "POST") {
        dev.revoke(d.id);
        hub.emit({ t: "phones" });
        return Response.json(
          { ok: true },
          { headers: { "set-cookie": `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0` } },
        );
      }
      if (get && (u.pathname === "/open-file" || u.pathname.startsWith("/fetch-file/"))) {
        if (!isMac) return text("This works on the Mac only", 403);
        return openFile(u) || text("Not found", 404);
      }
      return (get && (picture(u) || serveFilm(u, req, SAFE))) || text("Not found", 404);
    },
    websocket: {
      maxPayloadLength: 8 << 20,
      idleTimeout: 180,
      sendPings: true,
      perMessageDeflate: true,
      backpressureLimit: 16 << 20,
      closeOnBackpressureLimit: true,
      open(ws) {
        if (ws.data.mac) {
          const mc = ws.data.mac;
          mc.send = (m) => {
            try {
              ws.send(JSON.stringify(m), true);
            } catch {}
          };
          mc.end = (code, reason) => ws.close(code, reason);
          const mine = [...macs].filter((x) => x.device.id === mc.device.id);
          if (mine.length >= 8) mine[0].end(4000, "too many connections");
          macs.add(mc);
          join_(mc);
          return;
        }
        const p = ws.data.p!;
        p.send = (m) => {
          try {
            ws.send(JSON.stringify(m), true);
          } catch {}
        };
        p.end = (code, reason) => ws.close(code, reason);
        const mine = [...phones].filter((x) => x.device.id === p.device.id);
        if (mine.length >= 4) mine[0].end(4000, "too many connections");
        phones.add(p);
        join_(p);
      },
      close(ws) {
        if (ws.data.mac) {
          macs.delete(ws.data.mac);
          leave(ws.data.mac);
          return;
        }
        phones.delete(ws.data.p!);
        leave(ws.data.p!);
      },
      message(ws, raw) {
        if (ws.data.mac) {
          const mc = ws.data.mac;
          return serveRequest(mc, String(raw), async (m, a, key) => {
            if (!macs.has(mc) || dev.device(mc.device.id)?.scope !== "mac") throw new Error("This Mac was removed");
            if (!Object.hasOwn(rpc, m)) throw new Error("Unknown request");
            return key ? onlyOnce(`mac:${mc.device.id}`, key, async () => rpc[m](a, mc)) : rpc[m](a, mc);
          });
        }
        const s = String(raw);
        if (s.length > 1 << 20) return; // phones stay strictly capped at 1 MB per message
        const p = ws.data.p!;
        return serveRequest(p, s, async (m, a, key) => {
          if (m === "presence") p.front = a.focused === true ? now() : 0;
          if (!phones.has(p) || !dev.device(p.device.id)) throw new Error("This phone was removed");
          return runFor(p, m, a, key);
        });
      },
    },
  });
}
