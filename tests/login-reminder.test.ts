// A login that ends soon: the phone hears of it four days ahead and on the last day, once each, by day only, and never after a new sign-in.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, data, down, extra, home, restart, up } from "./harness.ts";
import { network, pair, post, rang } from "./phone-client.ts";

const DAY = 86400_000,
  bar = join(home, "Library/Application Support/AIQuotaBar"),
  FILE = { "claude-1": "claude-usage.json", "claude-2": "claude-usage-secondary.json", "claude-work": "claude-usage-work.json" };
/** What AI Quota Bar writes, with a login that ends in so many days. */
const ends = (id: keyof typeof FILE, days: number) => {
  const at = new Date(Date.now() + days * DAY);
  writeFileSync(
    join(bar, FILE[id]),
    JSON.stringify({ capturedAt: new Date().toISOString(), credentialExpiresAt: at.toISOString(), windows: [] }),
  );
  return at;
};
/** A time zone in which it is this hour now, so that the test says the same by day and by night. */
const zone = (hour: number) => {
  const d = ((hour - new Date().getUTCHours() + 36) % 24) - 12;
  return `Etc/GMT${d > 0 ? "-" : "+"}${Math.abs(d)}`;
};
/** One look, as every minute, and time for a notice to go out. */
const look = async () => {
  await call("refreshQuota");
  await call("systems", { force: true });
  await Bun.sleep(150);
  return rang().map((m) => m.title as string);
};
const inDb = (f: (db: Database) => unknown) => {
  const db = new Database(join(data, "baton.db"));
  db.run("PRAGMA busy_timeout=3000");
  f(db);
  db.close();
};
const notes = async () => (await call("boot")).notices.map((n: any) => n.title as string);

beforeAll(async () => {
  mkdirSync(bar, { recursive: true });
  for (const id of Object.keys(FILE)) ends(id as keyof typeof FILE, 20);
  network({ BATON_AWAY: "0", TZ: zone(12) });
  await up();
  await call("phonesOn", { on: true });
  await post(
    "/push",
    { sub: { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "BK", auth: "a" } } },
    { cookie: await pair("act") },
  );
}, 20000);
afterAll(down);

test("nothing is said while there is time", async () => {
  ends("claude-1", 4.2);
  expect(await look()).toEqual([]);
});
test("four days ahead it is said once, with the date and the command", async () => {
  const at = ends("claude-1", 3.5);
  expect(await look()).toHaveLength(1);
  const [m] = rang(),
    time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: extra.TZ });
  expect(m.title).toMatch(/^Claude 1: sign in before \w{3} \d{1,2} \w{3,4}, /);
  expect(m.title).toEndWith(time);
  expect(m).toMatchObject({ kind: "note", body: "In Terminal on the Mac: claude1 auth login" });
  expect(await look()).toHaveLength(1);
});
test("a restart does not say it again", async () => {
  await restart();
  expect(await look()).toHaveLength(1);
});
test("a new sign-in takes the notice away, and the next date counts anew", async () => {
  expect(await notes()).toHaveLength(1);
  ends("claude-1", 30);
  expect(await look()).toHaveLength(1);
  expect(await notes()).toEqual([]);
  ends("claude-1", 3);
  expect(await look()).toHaveLength(2);
});
test("on the last day it is said once more, in place of the first notice", async () => {
  const at = ends("claude-1", 0.9);
  // As if the same login had been announced three days ago.
  inDb((db) => db.query("UPDATE kv SET v=? WHERE k='loginTold'").run(JSON.stringify({ "claude-1": { ends: at.getTime(), days: 4 } })));
  expect(await look()).toHaveLength(3);
  expect(await look()).toHaveLength(3);
  expect(await notes()).toHaveLength(1);
});
test("a notice that reached no phone is said again", async () => {
  const to = (host: string) =>
    inDb((db) => db.query("UPDATE devices SET push=json_set(push,'$.endpoint',?) WHERE push IS NOT NULL").run(`https://${host}/abc`));
  to("nobody.example"); // send() refuses it, as if the network were gone
  await restart();
  ends("claude-2", 3);
  expect(await look()).toHaveLength(3);
  expect(await notes()).toHaveLength(2); // the Mac has it
  to("web.push.apple.com");
  await restart(); // instead of half an hour
  expect((await look()).slice(3)).toEqual([expect.stringContaining("Claude 2: sign in before ")]);
});
test("the company's login waits for the morning, and then names its own sign-in", async () => {
  extra.TZ = zone(3);
  await restart();
  ends("claude-work", 0.9);
  expect(await look()).toHaveLength(4);
  extra.TZ = zone(12);
  await restart();
  expect(await look()).toHaveLength(5);
  expect(rang().at(-1)).toMatchObject({ body: "In Terminal on the Mac: claudework auth login --sso" });
  expect(rang().at(-1).title).toStartWith("Claude Work: sign in before ");
});
test("a login that has ended is not announced", async () => {
  ends("claude-2", -0.1);
  expect(await look()).toHaveLength(5);
});
test("while another Mac leads, that one says it", async () => {
  const file = join(data, "client.json");
  writeFileSync(file, JSON.stringify({ remote: { name: "mini" }, since: Date.now() }));
  ends("claude-2", 2);
  expect(await look()).toHaveLength(5);
  rmSync(file);
  expect(await look()).toHaveLength(6);
});
