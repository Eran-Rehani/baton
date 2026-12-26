// Long conversations for the tests: how to get one, and what the scripted provider has counted.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { S, call, events, extra, has, home, items, say, start, th, until, up } from "./harness.ts";

export const AGAIN = "The usage limit has reset. Continue where you stopped.",
  HELPERS = [824_110, 813_036, 748_060, 581_686], // 24 December
  MAIN = 888_000,
  meter = (since = 0) =>
    readFileSync(join(home, "meter.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((x) => x.at >= since),
  wrote = (l: any[]) => l.reduce((n, x) => n + (x.wrote || 0), 0),
  native = (u: string) => u.split(":")[1],
  of = (u: string, since = 0) => meter(since).filter((x) => x.id === native(u)),
  list = () => events.filter((e) => e.t === "triggers").at(-1)?.list || [],
  plan = (u: string) => until(() => list().find((t: any) => t.goOn && t.do.uid === u && t.state === "armed")) as Promise<any>,
  users = async (u: string) => (await items(u)).filter((i) => i.k === "user").map((i) => i.text as string),
  notes = async (u: string) => (await items(u)).filter((i) => i.k === "note").map((i) => i.text as string),
  next = (u: string, ms = 15_000) => until(() => S.get(u)?.next, ms) as Promise<string>,
  /** A session with a long history, and helpers with theirs. */
  long = async (account: string, size: number, helpers: number[] = [], x: any = {}) => {
    const u = await start(account, `hold ${size}`, x);
    await has(u, `You said hold ${size}`);
    if (helpers.length) await say(u, "helpers " + helpers.join(" "), "They work");
    return u;
  },
  limit = async (u: string, secs: number) => {
    await call("send", { uid: u, text: `limit in ${secs}` });
    return plan(u);
  };

/** An hour lasts four seconds here, and the five minutes of a helper a third of one. */
export async function begin() {
  Object.assign(extra, { BATON_GRACE: "400", BATON_TTL: "4000" });
  writeFileSync(join(home, "ttl.json"), JSON.stringify({ main: 4000, helper: 333 }));
  writeFileSync(join(home, "meter.jsonl"), "");
  Bun.spawnSync(["git", "init", "-q"], { cwd: th });
  await up();
}
