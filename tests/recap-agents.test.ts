// The summary of a session whose work is done by others: which of its agents belong into it, what of them, and who may read them.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Found, batch, findings, told } from "../core/findings.ts";
import type { Item } from "../core/types.ts";
import { ask, begin, session } from "./connection-kit.ts";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, home, idle, items, say, th, until } from "./harness.ts";

const span = (at: number, till: number, busy = false) => ({ at, till, busy }),
  text = (id: string, t: string): Item => ({ k: "text", id, ts: 1, text: t }),
  tool = (id: string, o: any = {}): Item => ({ k: "tool", id, ts: 1, name: "Bash", kind: "shell", title: "run " + id, status: "ok", ...o }),
  one = (o: Partial<Found>): Found => ({ name: "a1", who: "Claude 1, opus", busy: true, at: 0, till: 600_000, items: [], ...o });

describe("which of them", () => {
  test("nobody works any more: those that worked since the last message", () => {
    const l = [span(0, 10), span(5, 30), span(40, 50)];
    expect(batch(l, 20)).toEqual({ l: [l[1], l[2]], from: 20 });
  });
  test("as long as one works, the whole batch, however late the last message was", () => {
    const old = span(0, 10),
      a = span(20, 40),
      b = span(35, 60),
      c = span(55, 99, true);
    expect(batch([old, a, b, c], 90)).toEqual({ l: [a, b, c], from: 20 });
  });
  test("none at all", () => expect(batch([], 7)).toEqual({ l: [], from: 7 }));
});

describe("what of one", () => {
  test("a report counts more than steps, and what failed is there", () => {
    const l: Item[] = [
      {
        k: "user",
        id: "u",
        ts: 1,
        text: "[Baton: from Claude 2 that leads this work]\n\nCheck the grid\n\n---\nYou work for another agent that is busy",
      },
      text("t1", "The grid is too coarse."),
      tool("s1", { status: "err", out: "boundary diverged" }),
      tool("s2", { out: "fine" }),
      text("t2", "REPORT chi2 = 1.03"),
    ];
    const s = told(one({ busy: false, title: "Grid", items: l }), 4000);
    expect(s).toStartWith(
      '--- SUBAGENT a1 "Grid" (Claude 1, opus): FINISHED, 10 min, 2 tool calls (1 failed or declined) ---\nTASK: Check the grid\n',
    );
    expect(s).toContain("[REPORT] REPORT chi2 = 1.03");
    expect(s).toContain("[SAID] The grid is too coarse.");
    expect(s).toContain("[FAILED] Bash: run s1 | boundary diverged");
    expect(s).not.toContain("run s2");
  });
  test("one that has said nothing yet: what its last steps gave, the end of a long output, and no picture", () => {
    const s = told(
      one({ items: [tool("s1", { out: "begin " + "x ".repeat(600) + "slope = 2.41", images: [{ mime: "image/png", path: "/p/secret.png", data: "PIXELS" }] }), tool("s2", { status: "run" })] }),
      4000,
    ); // prettier-ignore
    expect(s).toContain("STILL RUNNING");
    expect(s).toContain("slope = 2.41");
    expect(s).toContain("[RUNNING NOW] Bash: run s2");
    expect(s).not.toMatch(/secret|PIXELS/);
  });
  test("little room: steps go first, what was said last stays", () => {
    const l = [...Array(60)].map((_, i) => tool("s" + i, { out: "y".repeat(300) })),
      s = told(one({ items: [...l, text("t", "Found: 7 of 9 agree")] }), 1500);
    expect(s.length).toBeLessThan(1700);
    expect(s).toContain("[SAID LAST] Found: 7 of 9 agree");
    expect(s).toMatch(/\(\d+ more entries left out\)/);
  });
  test("many of them share the room", () => {
    const l = [...Array(16)].map((_, i) => one({ name: "a" + i, items: [...Array(40)].map((_, n) => text(`t${n}`, "z".repeat(800))) }));
    expect(findings(l, () => true).length).toBeLessThan(45_000);
  });
});

const asked = () => sorterLog(home).filter((x) => x.text?.startsWith("SESSION STATE:")),
  kid = (u: string, nick: string) => until(() => [...S.values()].find((s) => s.lead === u && s.nick === nick)),
  has = async (u: string, w: string) => {
    for (let i = 0; i < 300; i++) {
      if ((await items(u)).some((x) => x.text === w)) return;
      await Bun.sleep(20);
    }
    throw new Error("never said: " + w);
  };
describe("in a session", () => {
  beforeAll(async () => {
    sorterOn(home, data);
    writeFileSync(
      join(th, ".story.json"),
      JSON.stringify({
        "check the grid": ["The grid is too coarse at the shock", `do ${JSON.stringify({ name: "Bash", input: { command: "sweep" } })}`],
        "check the units": ["Units agree within 0.3 percent"],
      }),
    );
    await begin({ BATON_TEAM_WAIT: "60000" });
    await call("prefs", { reserve: {} });
    for (const a of ["claude-1", "claude-2", "claude-work"]) await call("caps", { account: a, force: true });
  }, 20000);
  afterAll(down);

  test("findings of a finished and of a running agent, also after a message in the middle of the batch", async () => {
    const u = await session("claude-2");
    await ask(u, "start_agent", { agent: "claude-1", task: "check the grid", name: "Grid" });
    await ask(u, "start_agent", { agent: "claude-1", task: "check the units", name: "Units" });
    const grid = await kid(u, "a1");
    await has(grid.uid, "The grid is too coarse at the shock");
    await idle((await kid(u, "a2")).uid);
    // It was told not to keep what it finds for the report, and that rule does not count as its task.
    expect((await items(grid.uid))[0].text).toContain("say it in a sentence right away");
    await say(u, "How far are you");
    const n = (await items(grid.uid)).length,
      r = await call("recap", { uid: u });
    expect(r).toMatchObject({ state: "ok", live: true });
    const q = asked().at(-1);
    expect(q.text).toStartWith("SESSION STATE: ITS OWN TURN IS OVER, 1 OF ITS SUBAGENTS STILL RUNNING");
    expect(q.text).toMatch(/SUBAGENT a1 "Grid" \(Claude 1[^)]*\): STILL RUNNING/);
    expect(q.text).toContain("The grid is too coarse at the shock");
    expect(q.text).toContain("[RUNNING NOW] Bash: sweep");
    expect(q.text).not.toContain("right away");
    expect(q.text).toMatch(/SUBAGENT a2 "Units" \(Claude 1[^)]*\): FINISHED/);
    expect(q.text).toContain("[REPORT] Units agree within 0.3 percent");
    expect(q.args.join(" ")).toContain("Add **Subagents**");
    // Looking changes nothing: it still works, and has nothing new in its conversation.
    expect(S.get(grid.uid).status).toBe("working");
    expect(await items(grid.uid)).toHaveLength(n);
    // When the batch is over, only what worked since the last message counts.
    await call("interrupt", { uid: grid.uid });
    await idle(grid.uid);
    await Bun.sleep(20);
    await say(u, "And now something else");
    await call("recap", { uid: u });
    expect(asked().at(-1).text).not.toContain("SUBAGENT");
    expect(asked().at(-1).args.join(" ")).not.toContain("Add **Subagents**");
  }, 40000);

  test("helpers inside Claude Code are in it too", async () => {
    const u = await session("claude-2");
    await call("send", { uid: u, text: "helpers 1000 2000" });
    await has(u, "They work");
    await until(() => S.get(u)?.path); // where Claude Code writes them down
    await call("recap", { uid: u });
    const q = asked().at(-1).text;
    expect(q).toMatch(/SUBAGENT "Part 1" \(inside this agent\): STILL RUNNING/);
    expect(q).toContain("Part 2 is half done. The grid is missing.");
  }, 20000);

  test("an account that may not read an agent does not get it: another reader is preferred, and without one it is only named", async () => {
    const u = await session("claude-work");
    await ask(u, "start_agent", { agent: "claude-1", task: "check the units", name: "Private title" });
    const units = (await kid(u, "a1")).uid;
    await has(units, "Units agree within 0.3 percent");
    await idle(units);
    expect(await call("recap", { uid: u })).toMatchObject({ state: "ok" });
    expect(asked().at(-1).dir).not.toBe(".claude-work");
    expect(asked().at(-1).text).toContain("Units agree within 0.3 percent");
    for (const d of [".claude", ".claude-secondary"]) writeFileSync(join(home, d, "recap-limit"), "1");
    expect(await call("recap", { uid: u })).toMatchObject({ state: "ok", account: "claude-work" });
    const q = asked().at(-1);
    expect(q.dir).toBe(".claude-work");
    const part = q.text.slice(q.text.indexOf("--- SUBAGENT"));
    expect(part).toContain("its findings are missing here");
    expect(part).not.toMatch(/Units agree|Private title/);
    for (const d of [".claude", ".claude-secondary"]) rmSync(join(home, d, "recap-limit"), { force: true });
  }, 30000);
});
