// What Baton remembers of its suggestions, and what it refuses: the same idea in other words, the one next door, and what nothing backs.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContinueSuggestion, FreshSuggestion } from "../core/types.ts";
const root = mkdtempSync(join(tmpdir(), "baton-suggest-"));
process.env.BATON_DATA = root;
const dbm = await import("../core/db.ts"),
  { fts, kv } = dbm,
  hub = await import("../core/hub.ts"),
  before = await import("../core/suggest-past.ts"),
  { ownWords, refuse, saidByOwner, separate, validateSuggestions } = await import("../core/suggest.ts");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const T = Date.now(),
  DAY = 86400_000;
let n = 0;
const idea = (title: string, over: Partial<FreshSuggestion> = {}): FreshSuggestion => ({
  id: `f${++n}`,
  title,
  kind: "tool",
  why: "It came up twice.",
  basedOn: ["claude-1:a", "claude-1:b"],
  backed: { times: 2, last: T },
  area: `field${n}`,
  cwd: "/",
  prompt: `${title}, please, with all that belongs to it.`,
  at: T,
  ...over,
});
const goOn = (uid: string, over: Partial<ContinueSuggestion> = {}): ContinueSuggestion => ({
  id: `c${++n}`,
  title: `Go on with ${uid}`,
  action: "handoff",
  uids: [uid],
  why: "It is open.",
  cwd: "/",
  prompt: "Go on.",
  at: T,
  ...over,
});
const why = (c: any, updated: (u: string) => number = () => 0, ideas: any[] = []) => refuse(c, before.past(), updated, ideas).why;
beforeEach(() => dbm.openDb(":memory:"));
const know = (uid: string, more: Record<string, unknown> = {}) => {
  const o = {
      uid,
      account: "claude-1",
      id: uid.split(":")[1],
      cwd: "/somewhere",
      title: "A session",
      origin: "baton",
      updated: T,
      ...more,
    },
    k = Object.keys(o);
  dbm.db.query(`INSERT INTO sessions(${k}) VALUES(${k.map(() => "?")})`).run(...(Object.values(o) as any[]));
  hub.loadAll();
};

describe("what was suggested before", () => {
  test("the same idea in other words is refused, for good; another one is not", () => {
    const first = idea("Automate the nightly regression check of the solver", { area: "solver" });
    before.remember([first]);
    before.mark(first.id, "dismissed");
    const l = before.past();
    l[0].ended = T - 300 * DAY;
    kv.set("suggestPast", l);
    expect(why(idea("Nightly solver regression checks, automated", { area: "physics" }))).toContain("not wanted");
    expect(why(idea("Index the scanned letters"))).toBeUndefined();
  });
  test("an area is covered while its idea is on the list and for a week after", () => {
    const a = idea("Measure how fast the window opens", { area: "Baton app" });
    before.remember([a]);
    expect(why(idea("Warn when a subscription runs out", { area: "Baton" }))).toContain('the area "Baton" is covered');
    // Only that: it may still fill a place that nothing else takes. The same idea may not.
    expect(refuse(idea("Warn when a subscription runs out", { area: "Baton" }), before.past(), () => 0, []).near).toBe(true);
    expect(refuse(idea("Measure how fast the window opens"), before.past(), () => 0, []).near).toBeUndefined();
    expect(why(idea("Sort the scanned letters", { area: "genealogy app" }))).toBeUndefined();
    before.mark(a.id, "started");
    expect(why(idea("Warn when a subscription runs out", { area: "Baton" }))).toContain("started");
    const l = before.past();
    l[0].ended = T - 8 * DAY;
    kv.set("suggestPast", l);
    expect(why(idea("Warn when a subscription runs out", { area: "Baton" }))).toBeUndefined();
  });
  test("a session comes again only when it has gone on, and then takes the place of its old card", () => {
    const c = goOn("claude-1:x");
    before.remember([c]);
    expect(why(goOn("claude-1:x"))).toContain("nothing has happened there since");
    expect(refuse(goOn("claude-1:x"), before.past(), () => Date.now() + DAY, [])).toEqual({ replaces: [c.id] });
    before.mark(c.id, "dismissed");
    expect(why(goOn("claude-1:x"))).toContain("not wanted");
    expect(refuse(goOn("claude-1:x"), before.past(), () => Date.now() + DAY, [])).toEqual({ replaces: [] });
    before.mark(c.id, "todo");
    expect(why(goOn("claude-1:x"), () => Date.now() + DAY)).toContain("on the to-do list");
  });
  test("what is among the ideas already is not new", () => {
    expect(why(idea("Search inside scanned letters"), undefined, [{ id: "i", title: "Search the scanned letters" }])).toContain(
      "among their ideas",
    );
  });
  test("undo puts it back; what is on the list is never forgotten, of the rest the oldest go", () => {
    const first = idea("The very first one");
    before.remember([first]);
    before.mark(first.id, "dismissed");
    before.mark(first.id, "back");
    for (let i = 0; i < 420; i++) {
      const x = idea(`Number ${i}`);
      before.remember([x]);
      before.mark(x.id, "dismissed");
    }
    const l = before.past();
    expect(l.length).toBe(400);
    expect(l[0].title).toBe("The very first one");
    expect(l.at(-1)!.title).toBe("Number 419");
  });
  test("the model hears what there was, what became of it, and which areas are covered", () => {
    const a = idea("Index the scanned letters", { area: "genealogy" }),
      c = goOn("claude-1:x");
    before.remember([a, c]);
    before.mark(a.id, "dismissed");
    const t = before.told();
    expect(t).toMatch(/- new \| Index the scanned letters \| area: genealogy \| not wanted \d{4}-/);
    expect(t).toContain("- continue | Go on with claude-1:x | on the list | claude-1:x");
    expect(t).toMatch(/covered[^]*\n- genealogy$/);
  });
});

describe("what backs a new idea", () => {
  test("one session is not enough, two that are one piece of work neither", () => {
    expect(why(idea("A dashboard", { backed: { times: 1, last: T } }))).toContain("2 separate pieces of work");
    expect(why(idea("A dashboard", { backed: { times: 1, last: T, quote: "I want to see it" } }))).toBeUndefined();
    const links: Record<string, string[]> = {
      "a:1": ["out:handoff → a:2 (x)"],
      "a:2": [],
      "b:1": ["in:merge → z:9 (x)"],
      "b:2": ["in:merge → z:9 (x)"],
    };
    const of = (...l: string[]) => separate(l, (u) => links[u] || []);
    expect([of("a:1", "a:2"), of("a:2", "a:1"), of("a:1", "b:1"), of("b:1", "b:2"), of("a:1", "a:1")]).toEqual([1, 1, 2, 1, 1]);
  });
  test("words of Baton, of an agent or from the clipboard are not the owner's", () => {
    expect(ownWords("I want a list of open letters", [])).toBe("I want a list of open letters");
    expect(ownWords('Fix this <pasted_content id="1">I want a pony</pasted_content id="1"> now', [])).toBe("Fix this now");
    expect(ownWords("# Letters\n\nThis project begins with an idea of mine. I want a pony", [])).toBe("");
    expect(ownWords("[Baton: 3 sessions merged]\nI want a pony", [])).toBe("");
    const prompt = "Add a fast automated regression check based on the recent solver work.";
    expect(ownWords(`${prompt} And quickly.`, [before.begins(prompt)])).toBe("");
  });
  test("a quote of a session that is not there counts for nothing", () => {
    fts.add("claude-1:none", "i", "user", T, "I want a list of all open letters");
    expect(saidByOwner("I want a list of all open letters", "claude-1:none")).toBeUndefined();
  });
  test("the owner's words are found where they stand, also in other capitals, and no others", () => {
    const uid = "claude-1:said";
    know(uid);
    fts.add(uid, "1", "user", T - DAY, "Please fix it. I'd really like a list of ALL open letters, sorted by date!");
    fts.add(uid, "2", "assistant", T, "You need a dashboard for every open letter in here");
    expect(saidByOwner("i'd really like a list of all open letters", uid)).toMatchObject({ at: T - DAY });
    expect(saidByOwner("You need a dashboard for every open letter", uid)).toBeUndefined();
    expect(saidByOwner("I'd really like a dashboard of all open letters", uid)).toBeUndefined();
    expect(saidByOwner("open letters", uid)).toBeUndefined(); // too short to say anything
  });
  test("what a script or another agent has written to a session is not the owner's", () => {
    know("claude-1:script", { origin: "automated" });
    fts.add("claude-1:script", "1", "user", T, "I want a list of all open letters");
    expect(saidByOwner("I want a list of all open letters", "claude-1:script")).toBeUndefined();
  });
  test("nothing at all is an answer, something unusable is not", () => {
    expect(validateSuggestions({ continue: [], fresh: [] }, new Set())).toEqual({ continue: [], fresh: [] });
    expect(() => validateSuggestions({ continue: [], fresh: [{ title: "x" }] }, new Set())).toThrow("At least one valid");
  });
});
