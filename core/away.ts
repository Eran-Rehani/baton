// Decides when the phone rings. While the owner is at the Mac, the Mac shows notices itself and the phone stays quiet; a question that
// nobody answers there within a minute is sent on.
import { change, devices } from "./devices.ts";
import * as hub from "./hub.ts";
import { account, prefs } from "./config.ts";
import type { Notice } from "./notices.ts";
import { send, type PushMessage } from "./push.ts";
import { whenSignedOut } from "./signin.ts";
import { log, now, run } from "./util.ts";
import { forPhone, type Telling } from "./wording.ts";

const IDLE = 180; // seconds without mouse or keyboard after which the owner counts as away
const WAIT = Number(process.env.BATON_AWAY_WAIT) || 60_000;

/** Connected Mac shells (including a remote MacBook) report whether the owner is actively at that Mac. */
const shellPresence = new Map<string, { atMac: boolean; until: number }>();
export function setShellAtMac(clientId: string, active: boolean | null, ttl = 45_000) {
  if (active === null) shellPresence.delete(clientId);
  else shellPresence.set(clientId, { atMac: active, until: now() + ttl });
}

/** Is somebody at the Mac (either this host or a connected paired Mac client)? Asked only when there is something to tell. */
export async function atMac(): Promise<boolean> {
  const t = now();
  for (const [id, v] of shellPresence) {
    if (v.until <= t) shellPresence.delete(id);
    else if (v.atMac) return true;
  }
  if (process.env.BATON_AWAY) return process.env.BATON_AWAY === "0";
  const [lock, idle] = await Promise.all([
    run(["/usr/sbin/ioreg", "-n", "Root", "-d1"], { timeout: 3000 }),
    run(["/usr/sbin/ioreg", "-c", "IOHIDSystem", "-r", "-k", "HIDIdleTime", "-d", "1"], { timeout: 3000 }),
  ]);
  const secs = Number(idle.out.match(/"HIDIdleTime" = (\d+)/)?.[1] ?? 0) / 1e9;
  return !/"IOConsoleLocked" = Yes/.test(lock.out) && secs < IDLE;
}
let watching: (device: string) => boolean = () => false;
/** Told by the gateway: is Baton open in front of the owner on this phone? */
export const setWatching = (f: typeof watching) => {
  watching = f;
};
/** Rings the phones on which Baton is not open, and returns the others: a suspended phone looks open for a while. */
async function ring(m: (details: boolean) => PushMessage, only?: string[], count?: { n: number }): Promise<string[]> {
  const l = devices().filter((d) => d.push && (!only || only.includes(d.id))),
    skipped = l.filter((d) => watching(d.id)).map((d) => d.id);
  await Promise.all(
    l
      .filter((d) => !skipped.includes(d.id))
      .map(async (d) => {
        const r = await send(d.push!, m(d.details));
        if (r === "gone") change(d.id, { push: null });
        if (r === "sent" && count) count.n++;
      }),
  );
  return skipped;
}
/** Tells the owner what a script or an agent has to say: on the phone always, on the Mac as well. Returns how many phones have it. */
export async function deliver(n: Notice): Promise<number> {
  const e: Telling & { t: string; id: string; uid?: string; told: true } = {
      t: "notify",
      kind: "note",
      id: n.id,
      title: n.title,
      sub: n.who || undefined,
      body: n.body,
      uid: n.uid,
      told: true, // the phone hears it from here, once
    },
    count = { n: 0 };
  hub.emit(e);
  const open = await ring(
    (d) => ({ kind: "note", uid: n.uid, id: n.id, badge: hub.attention().length, ...forPhone(e, d) }),
    undefined,
    count,
  );
  return count.n + open.length;
}
const later = (f: () => Promise<unknown>) => setTimeout(() => f().catch((x) => log("away", x)), WAIT);
/** Is this notice still worth a ring? A request until it is answered, anything else until the session was looked at. */
const open = (e: { uid?: string; ask?: string }) => {
  if (!e.uid || e.uid.startsWith("relay:")) return true; // about a job or a schedule, not about a session
  const s = hub.view(e.uid);
  return !!s && (e.ask ? s.pending.some((p) => p.id === e.ask) : s.unread || s.status === "error");
};
const ROUNDS = 60; // a question is followed for an hour
export function beginAway() {
  hub.setSomeoneThere(atMac);
  whenSignedOut((id) => {
    const a = account(id)!;
    hub.emit({
      t: "notify",
      kind: "needs",
      title: `${a.label} is signed out`,
      sub: a.label,
      line: "is signed out",
      body: "Sign in on the Mac: Baton › Now",
    });
  });
  hub.onEvent((e) => {
    if (e.t !== "notify" || e.told || !devices().some((d) => d.push)) return;
    const say = (details: boolean): PushMessage => ({
      kind: e.kind,
      uid: e.uid,
      badge: hub.attention().length,
      ...forPhone(e, details && (!prefs.privacy || e.kind === "job")),
    });
    const now_ = async () => {
      const skipped = await ring(say);
      if (skipped.length) later(async () => open(e) && !(e.uid && hub.viewing(e.uid)) && ring(say, skipped));
    };
    const look = async (round: number): Promise<unknown> => {
      if (round && !open(e)) return; // answered or read meanwhile
      // Always, unless the session is on the screen in front of the owner anyway.
      if (!round && prefs.ring === "always" && !(e.uid && hub.viewing(e.uid))) return now_();
      if (!(await atMac()) || (round && !hub.viewing(e.uid))) return now_();
      if (e.kind === "needs" && round < ROUNDS) later(() => look(round + 1));
    };
    look(0).catch((x) => log("away", x));
  });
}
/** Lets the owner see that notices arrive. */
export async function test(id: string) {
  const d = devices().find((x) => x.id === id);
  if (!d?.push) throw new Error("This phone has not turned notifications on");
  const r = await send(d.push, { kind: "test", title: "Baton", body: "Notifications work.", badge: hub.attention().length });
  if (r === "gone") change(d.id, { push: null });
  if (r !== "sent")
    throw new Error(
      r === "gone" ? "The phone no longer accepts notifications. Turn them on again there." : "The push service did not accept it.",
    );
}
