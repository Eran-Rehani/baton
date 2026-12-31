// What sessions are called: the first name from the first prompt, the one that the History sweep gives, and that nobody touches what the owner
// has typed. The model is scripted (fake-sorter.ts).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { KEEPING, NAMING, pastQuestion, readName, readPast, rough } from "../core/naming.ts";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, has, home, idle, start, th, until, up } from "./harness.ts";
import { claudeSession } from "./home.ts";

describe("what counts as a name", () => {
  test("the beginning of a prompt is none, also with what Baton adds, and also when it was the prompt of the session before", () => {
    const first = "Work in the folder of the solver and find out why the second run is slower than the first one, then repair it";
    expect(rough(first.slice(0, 90), first)).toBe(true);
    expect(rough(`${first.slice(0, 50)}… (continued 2)`, first)).toBe(true);
    expect(rough("New session")).toBe(true);
    expect(rough("Solver notes + 2 more")).toBe(true);
    expect(rough("Slow second run", first)).toBe(false);
    expect(rough("Slow second run (continued)", "This continues work that another agent did")).toBe(false);
    const known = new Set([first.toLowerCase().slice(0, 40), "hi"]);
    expect(rough("Work in the folder of the solver and find", "This continues work", known)).toBe(true);
    expect(rough("Hi", "This continues work", known)).toBe(true);
  });
  test("an answer is cleaned, and what is too long is none", () => {
    expect(readName(' "Solver speed fix." ')).toBe("Solver speed fix");
    expect([readName("x".repeat(61)), readName(""), readName(7), readName("ab")]).toEqual(["", "", "", ""]);
  });
  test("many in one question: each gets an answer, and one that is no name is asked for again", () => {
    const l = [1, 2].map((n) => ({ s: { title: `Name ${n}`, firstPrompt: `Name ${n}` }, e: { title: "T", done: "D" } }));
    expect(pastQuestion(l)).toContain('"n": 2');
    expect(readPast('{"names": {"1": "", "2": "Solver speed fix"}}', 2, false)).toEqual(["", "Solver speed fix"]);
    expect(() => readPast('{"names": {"1": "A name"}}', 2, false)).toThrow("for 2.");
    expect(readPast('{"names": {"1": "A name"}}', 2, true)).toEqual(["A name", ""]);
    expect(() => readPast('{"names": {"1": "Solver fix and new plots", "2": ""}}', 2, false)).toThrow("for 1 are lists");
  });
  test("the rules say what the owner has asked for", () => {
    expect(NAMING).toContain("Never a list");
    expect(KEEPING).toContain("do not add to the old one");
  });
});

const title = (u: string) => S.get(u)?.title,
  asked = (what: string) => sorterLog(home).filter((x) => x.text?.startsWith(what)),
  LONG = "Please look at the solver in this folder and find out why the second run is so much slower";
let past: string[] = [];
beforeAll(async () => {
  sorterOn(home, data);
  Object.assign(extra, { BATON_NAMES: "1", BATON_HISTORY_TICK: "600000" });
  past = [
    "Compare the two grids of the last run and tell me which one is better for the thin layer",
    "Plot the density of all runs over time and put the figure into the notes of this week",
  ].map((ask, n) => `claude-1:${claudeSession(home, ".claude", th, { title: "", ago: 100 + n, turns: [{ ask, say: "Done." }] })}`);
  await up();
}, 20000);
afterAll(down);

describe("new sessions", () => {
  test("get a short name from the first prompt; a short prompt is its own name", async () => {
    const u = await start("claude-1", LONG),
      hi = await start("claude-1", "hi there");
    await until(() => title(u) === "Named look at the");
    await Promise.all([idle(u), idle(hi)]);
    expect(asked("NAME THIS SESSION")).toHaveLength(1);
    expect(asked("NAME THIS SESSION")[0].args.join(" ")).toContain("--model haiku");
    expect(title(hi)).toBe("hi there");
  }, 15000);
  test("a name that the owner types meanwhile stays, and one that comes with the session is not replaced", async () => {
    const u = await start("claude-1", `${LONG}, slowly`); // the answer takes a while
    await call("rename", { uid: u, title: "Mine" });
    await until(() => asked("NAME THIS SESSION").length === 2);
    await Bun.sleep(700);
    expect(title(u)).toBe("Mine");
    await start("claude-1", LONG, { title: "Given" });
    await Bun.sleep(200);
    expect(asked("NAME THIS SESSION")).toHaveLength(2);
  }, 15000);
});

/** Until no session works and nothing is asked any more: one that still works, or that the index has not read yet, is left out of a sweep and comes with the next, a name for a session that
 * has just begun may be on its way, and a sweep that runs already would be taken for
 * the one that is meant here, although it began before the last message. */
const calm = async () => {
    for (let n = -1, same = 0; same < 8; await Bun.sleep(50)) {
      const works = [...S.values()].some((x) => x.owner === "baton" && (!x.turns || ["working", "starting"].includes(x.status))),
        now = works || (await call("historyState")).running ? -1 : sorterLog(home).length;
      same = now === n && n >= 0 ? same + 1 : 0;
      n = now;
    }
  },
  sweep = async () => (await calm(), await call("historyUpdate"), await calm());
describe("the History sweep", () => {
  test("names past sessions by what was done, keeps names that fit, and leaves those of the owner alone", async () => {
    await call("rename", { uid: past[1], title: "Density figure" });
    await sweep();
    await until(() => title(past[0]) === "Swept Compare the two");
    expect(title(past[1])).toBe("Density figure");
    const q = asked("HISTORY ENTRY REQUEST");
    expect(q.find((x) => x.text.includes(past[0]))!.text).toContain("(only the beginning of a prompt)");
    expect(q.find((x) => x.text.includes(past[1]))!.text).not.toContain("CURRENT NAME");
    // HISTORY.md goes by the id: another name breaks nothing in it, and the entry keeps its own title.
    const md = () => readFileSync(join(data, "HISTORY.md"), "utf8");
    expect(md()).toContain(`\`${past[0]}\``);
    expect(md()).not.toContain("Swept Compare");
    // Once more: nothing is new, so nobody is asked and no name changes.
    const n = sorterLog(home).length,
      was = past.map(title);
    await sweep();
    await Bun.sleep(150);
    expect([sorterLog(home).length, past.map(title)]).toEqual([n, was]);
  }, 20000);
  test("a session that goes on keeps its name as long as it fits, and gets a wholly new one when it has moved on", async () => {
    const [u] = past;
    await call("send", { uid: u, text: "And now the same for the thick layer" });
    await has(u, "You said And now the same for the thick layer");
    await idle(u);
    await sweep();
    await until(() => asked("HISTORY ENTRY REQUEST").at(-1)?.text.includes("thick layer"));
    expect(asked("HISTORY ENTRY REQUEST").at(-1).text).toContain("CURRENT NAME: Swept Compare the two\n");
    expect(title(u)).toBe("Swept Compare the two");
    await call("send", { uid: u, text: "Moved on to the backup of the server" });
    await has(u, "You said Moved on to the backup of the server");
    await idle(u);
    await sweep();
    await until(() => title(u) === "Swept Moved on to");
  }, 20000);
  test("entries from before there were names: many in one question, once, and a hand-over keeps the owner's word", async () => {
    const [u] = past,
      n = asked("NAME PAST SESSIONS").length;
    await call("rename", { uid: u, title: "" }); // called again as its agent calls it: then it may be named
    await sweep();
    await until(() => asked("NAME PAST SESSIONS").length > n);
    await until(() => title(u)?.startsWith("Past "));
    const m = asked("NAME PAST SESSIONS").length;
    await sweep();
    await Bun.sleep(150);
    expect(asked("NAME PAST SESSIONS")).toHaveLength(m);
    const nu = await call("handoff", { uid: past[1], account: "claude-1", mode: "brief" });
    await idle(nu);
    expect(title(nu)).toBe("Density figure (continued)");
    await until(() => S.get(nu)?.turns); // it is in the index
    await sweep();
    await until(() => asked("HISTORY ENTRY REQUEST").some((x) => x.text.includes(`SESSION UID: ${nu}`)));
    expect(asked("HISTORY ENTRY REQUEST").findLast((x) => x.text.includes(`SESSION UID: ${nu}`))!.text).not.toContain("CURRENT NAME");
    expect(title(nu)).toBe("Density figure (continued)");
  }, 25000);
  test("switched off, nobody is asked for a name", async () => {
    const { history } = (await call("boot")).prefs;
    await call("prefs", { history: { ...history, names: false } });
    const n = asked("NAME THIS SESSION").length,
      u = await start("claude-1", `${LONG} once more`);
    await idle(u);
    await sweep();
    expect(asked("NAME THIS SESSION")).toHaveLength(n);
    expect(title(u)).toStartWith("Please look at the solver");
    expect(existsSync(join(data, "HISTORY.md"))).toBe(true);
  }, 15000);
});
