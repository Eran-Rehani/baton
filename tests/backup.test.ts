// The daily copy of what exists only in Baton, and a new database that takes it up.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, data, down, has, home, start, up } from "./harness.ts";

const dir = join(data, "backups"),
  read = (f: string) => JSON.parse(Buffer.from(Bun.gunzipSync(new Uint8Array(readFileSync(f)))).toString());
let kept = "";
beforeAll(up, 15000);
afterAll(down);

test("pins, names, notes and schedules are copied, conversations and logins of phones are not given away", async () => {
  const u = await start("claude-1", "a secret conversation");
  await has(u, "You said a secret conversation");
  kept = u;
  await call("pin", { uid: u, v: true });
  await call("rename", { uid: u, title: "Kept name" });
  await call("annotate", { uid: u, note: "my note" });
  await call("trigger", {
    when: { type: "time", at: Date.now() + 86400_000 },
    do: { type: "send", uid: u, text: "later" },
    label: "Later",
  });
  const s = await call("backupNow");
  expect(s.copies).toHaveLength(1);
  const f = join(dir, s.copies[0].name),
    c = read(f);
  expect(statSync(f).mode & 0o77).toBe(0);
  expect(c.tables.meta.find((r: any) => r.uid === u)).toMatchObject({ pinned: 1, title: "Kept name", note: "my note" });
  expect(c.tables.triggers).toHaveLength(1);
  expect(Object.keys(c.tables)).not.toContain("sessions");
  expect(JSON.stringify(c)).not.toContain("a secret conversation");
  // A second folder gets no way into Baton.
  const to = join(home, "Drive");
  await expect(call("backupTo", { path: to })).rejects.toThrow("does not exist");
  mkdirSync(to);
  expect((await call("backupTo", { path: to })).to).toBe("~/Drive");
  const second = read(join(to, "Baton backup", s.copies[0].name));
  expect(Object.keys(c.tables)).toContain("devices");
  expect(Object.keys(second.tables)).not.toContain("devices");
  // A folder that has gone away is said, and the first copy is made all the same.
  rmSync(to, { recursive: true });
  expect((await call("backupNow")).trouble).toContain("the folder is not there");
}, 20000);

test("old copies are thinned: two weeks by day, then one for each month", async () => {
  for (let i = 1; i <= 80; i++) {
    const d = new Date(Date.now() - i * 86400_000);
    writeFileSync(join(dir, `baton-${d.toISOString().slice(0, 10)}.json.gz`), "x");
  }
  await call("backupNow");
  const l = readdirSync(dir).sort();
  expect(l.length).toBeGreaterThanOrEqual(15);
  expect(l.length).toBeLessThanOrEqual(18);
  for (const f of l) if (readFileSync(join(dir, f)).length === 1) rmSync(join(dir, f));
});

test("whoever starts over with a new database gets all of it back", async () => {
  const u = kept;
  await down2();
  for (const f of readdirSync(data)) if (f.startsWith("baton.db")) rmSync(join(data, f));
  await up();
  const b = await call("boot"),
    s = b.sessions.find((x: any) => x.uid === u);
  expect(s).toMatchObject({ pinned: true, title: "Kept name", note: "my note" });
  expect(b.triggers.map((t: any) => t.label)).toEqual(["Later"]);
}, 20000);
/** Ends the core and leaves its folder. */
async function down2() {
  const pid = JSON.parse(readFileSync(join(data, "core.json"), "utf8")).pid;
  process.kill(pid, "SIGTERM");
  for (let i = 0; i < 200; i++) {
    try {
      process.kill(pid, 0);
      await Bun.sleep(25);
    } catch {
      break;
    }
  }
  rmSync(join(data, "core.json"), { force: true });
}
