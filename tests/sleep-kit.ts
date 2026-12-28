import { S, call, data, events, extra, items, until } from "./harness.ts";
import { Database } from "bun:sqlite";
import { join } from "node:path";
/** What the tests about leaving and coming back share. */
export const quick = (x: Record<string, string> = {}) =>
  Object.assign(
    extra,
    {
      BATON_SLEEP_WRAP_MS: "500",
      BATON_SLEEP_ACP_WRAP_MS: "300",
      BATON_SLEEP_LEAD_MS: "700",
      BATON_SLEEP_TICK_MS: "150",
      BATON_SLEEP_SETTLE_MS: "80",
      BATON_SLEEP_TIMER_GRACE_MS: "120",
      BATON_SLEEP_OWN_TIMER_MS: "300",
      BATON_SLEEP_ONLINE: "1",
      BATON_SLEEP_LID_CLOSED: "0",
      BATON_GRACE: "400",
    },
    x,
  );
export const users = async (u: string) => (await items(u)).filter((i) => i.k === "user").map((i) => i.text as string),
  BACK = "[Baton: back from sleep]",
  /** What it was told when it was to go on. */ told = async (u: string) => (await users(u)).filter((t) => t.startsWith(BACK)),
  state = () => events.filter((e) => e.t === "sleep").at(-1)?.state,
  phase = (p: string, ms = 9000) => until(() => state()?.phase === p, ms),
  of = (u: string) => state()?.items.find((i: any) => i.uid === u),
  works = (u: string) => until(() => S.get(u)?.status === "working"),
  system = (kind: string, x: any = {}) => call("systemEvent", { kind, ...x }),
  leave = async (x: any = {}) => {
    await call("sleepStart", x);
    await phase("ready");
  },
  kept = () => {
    const db = new Database(join(data, "baton.db"), { readonly: true });
    try {
      return JSON.parse((db.query("SELECT v FROM kv WHERE k='sleep'").get() as any)?.v ?? "null");
    } finally {
      db.close();
    }
  };
export async function soon<T>(f: () => Promise<T>, ms = 6000): Promise<NonNullable<T>> {
  for (const t = Date.now(); ; await Bun.sleep(25)) {
    const r = await f();
    if (r) return r as NonNullable<T>;
    if (Date.now() - t > ms) throw new Error("timeout: " + f.toString().slice(0, 140));
  }
}
