// The ways to servers that listen on another machine only for itself: a model server, or ComfyUI. One SSH connection per machine and port. It is
// opened when somebody needs it and closes when nobody has used it for a while.
import { Lost } from "../local/net.ts";
import { now } from "../util.ts";
import { forward, type Tunnel } from "./ssh.ts";
import type { Place } from "./types.ts";

interface Open {
  t: Tunnel;
  used: number;
  /** Requests that run over it right now. */ n: number;
}
const tunnels = new Map<string, Open>(),
  opening = new Map<string, Promise<Open>>();
/** So long a way stays open without use. */
const IDLE = Number(process.env.BATON_TUNNEL_IDLE) || 5 * 60_000; // shorter in tests
let sweep: Timer | null = null;
function tidy() {
  for (const [k, o] of tunnels) if (!o.n && now() - o.used > IDLE) shut(k);
  if (!tunnels.size && sweep) {
    clearInterval(sweep);
    sweep = null;
  }
}
function shut(key: string) {
  const o = tunnels.get(key);
  tunnels.delete(key);
  o?.t.close();
}
export const closeTunnels = () => {
  for (const k of [...tunnels.keys()]) shut(k);
};
function tunnel(p: Place, port: number): Promise<Open> {
  const key = `${p.id}:${port}`,
    had = tunnels.get(key);
  if (had) return Promise.resolve(had);
  let o = opening.get(key);
  if (!o) {
    o = forward(p, [port])
      .then((t) => {
        const x: Open = { t, used: now(), n: 0 };
        tunnels.set(key, x);
        t.ended.then(() => tunnels.get(key) === x && tunnels.delete(key));
        sweep ??= setInterval(tidy, Math.min(20_000, IDLE / 2));
        return x;
      })
      .finally(() => opening.delete(key));
    opening.set(key, o);
  }
  return o;
}
export interface Road {
  url: string;
  /** Has to be called when the request is over. `broken`: the way did not hold, the next request opens a new one. */ done(
    broken?: boolean,
  ): void;
}
/** The way to a port of a machine, for one request. */
export async function road(p: Place, port: number): Promise<Road> {
  if (!p.ssh) return { url: `http://127.0.0.1:${port}`, done: () => {} };
  let o: Open;
  try {
    o = await tunnel(p, port);
  } catch (e) {
    throw Object.assign(new Lost((e as Error).message), { gone: true });
  }
  o.n++;
  let over = false;
  return {
    url: `http://127.0.0.1:${o.t.ports.get(port)}`,
    done(broken) {
      if (over) return;
      over = true;
      o.n--;
      o.used = now();
      const k = `${p.id}:${port}`;
      if (broken && tunnels.get(k) === o) shut(k); // another request may have opened a new way already
    },
  };
}
