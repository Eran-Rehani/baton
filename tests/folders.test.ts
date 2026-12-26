// Folders in the list of sessions, and what happens to several sessions at once.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { S, call, down, events, h, has, idle, restart, start, until, up } from "./harness.ts";

beforeAll(up, 15000);
afterAll(down);
const names = () => (events.findLast((e) => e.t === "folders")?.list || []).map((f: any) => f.name),
  all = () => [...S.values()].filter((s) => s.owner !== "external");

test("sessions lie in a folder, and what comes out of them does too", async () => {
  const [a, b] = await Promise.all([start("claude-1", "one"), start("claude-2", "two")]);
  await has(a, "You said one");
  await has(b, "You said two");
  const id = await call("folderPut", { uids: [a, b], name: "  My \n report " });
  await until(() => S.get(a)?.folder === id && S.get(b)?.folder === id);
  expect(names()).toEqual(["My report"]);
  // The same name is the same folder, however it is written.
  expect(await call("folderPut", { name: "MY REPORT" })).toBe(id);
  // A branch, a hand-off and a cross-check stand with what they came from.
  const made = await Promise.all([
    call("branch", { uid: a }),
    call("handoff", { uid: a, account: "claude-2", mode: "brief" }),
    call("crosscheck", { uid: b, account: "claude-1" }),
  ]);
  for (const u of made) await until(() => S.get(u)?.folder === id);
  // But not an agent that works for one of them: it stands with its lead.
  const k = await start("claude-1", "part", { lead: a, nick: "a1" });
  await idle(k);
  expect(S.get(k).folder).toBeUndefined();
  // One that lies in a folder of its own stays there.
  const other = await call("folderPut", { uids: [b], name: "Plots" });
  await call("handoff", { uid: b, account: "claude-1", mode: "brief" }).then((u) => until(() => S.get(u)?.folder === other));
  await call("folderPut", { uids: [b] }); // out of it
  await until(() => S.get(b)?.folder === undefined);
}, 20000);

test("renaming, removing, and starting again", async () => {
  const u = "claude-work:" + h.main,
    id = await call("folderPut", { uids: [u], name: "Solver" });
  await expect(call("folderRename", { id, name: "plots" })).rejects.toThrow("another folder with the name “plots”");
  await expect(call("folderRename", { id, name: " " })).rejects.toThrow("needs a name");
  await call("folderRename", { id, name: "solver" }); // only its spelling
  await call("folderRename", { id, name: "Drift solver" });
  await until(() => names().includes("Drift solver"));
  await restart();
  expect((await call("boot")).folders.map((f: any) => f.name)).toContain("Drift solver");
  expect(S.get(u).folder).toBe(id);
  await call("folderRemove", { id });
  expect((await call("boot")).sessions.find((s: any) => s.uid === u).folder).toBeUndefined();
  await expect(call("folderPut", { uids: [u], folder: id })).rejects.toThrow("no longer exists");
}, 20000);

test("several go into the archive with one call, and come back", async () => {
  const l = all()
    .slice(0, 4)
    .map((s) => s.uid);
  await call("archive", { uids: l, v: true });
  await until(() => l.every((u) => S.get(u)?.archived));
  await call("archive", { uids: l, v: false });
  await until(() => l.every((u) => !S.get(u)?.archived));
}, 12000);

test("an archived session that wakes up by itself is back in the list, an agent with its lead", async () => {
  const [u, lead] = await Promise.all([start("claude-1", "leaves 1500"), start("claude-2", "lead them")]);
  await Promise.all([has(u, "It runs"), has(lead, "You said lead them")]);
  const k = await start("claude-1", "leaves 1500", { lead, nick: "a1" });
  await has(k, "It runs");
  await call("archive", { uids: [u, lead], v: true });
  await until(() => [u, lead, k].every((x) => S.get(x)?.archived));
  await Promise.all([has(u, "I look at the run"), has(k, "I look at the run")]);
  await until(() => [u, lead, k].every((x) => S.get(x)?.archived === false));
}, 15000);
