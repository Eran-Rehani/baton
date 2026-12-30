// How the answer of a model is read: what is refused and why, that the owner's words are found again as they wrote them, and which
// model counts as small. Pure functions, no core.
import { describe, expect, test } from "bun:test";
import { isSmall, smallOf, strongOf, thinkerOf } from "../core/advice.ts";
import {
  REWRITE,
  SETUP,
  SORT,
  briefOf,
  briefOfAll,
  titleOfAll,
  leftOut,
  locate,
  opening,
  readRewrite,
  readSetup,
  readSorted,
  setupQuestion,
  slug,
  sortQuestion,
  type Idea,
} from "../core/sorting.ts";
import { bare } from "../core/wording.ts";

const TEXT = `Buy a lamp for the desk - the old one “flickers”.\nMaybe write to Dana about the lines?? And sleep more.`,
  entry = (x: any = {}) => ({
    as: "new",
    title: "Desk lamp",
    text: "I want to buy a lamp.",
    words: "Buy a lamp for the desk",
    kind: "todo",
    category: "Home",
    setup: { class: "low-level", effort: "low", why: "simple." },
    ...x,
  }),
  o = {
    text: TEXT,
    categories: ["Home", "Report"],
    notebook: [{ id: "e1", title: "Lines", category: "Report", state: "open" as const }],
  },
  read = (l: any, last = false) => readSorted(typeof l === "string" ? l : JSON.stringify({ entries: l }), o, last),
  why = (l: any, last = false) => {
    try {
      read(l, last);
      return "accepted";
    } catch (e) {
      return (e as Error).message;
    }
  };

describe("the answer", () => {
  test("is taken with a fence or a remark around it, and in the owner's spelling of a category", () => {
    const r = read("Here you are:\n```json\n" + JSON.stringify({ entries: [entry({ category: "HOME", kind: "To-Do" })] }) + "\n```");
    expect(r.entries).toEqual([
      {
        extend: undefined,
        title: "Desk lamp",
        text: "I want to buy a lamp.",
        words: "Buy a lamp for the desk",
        kind: "todo",
        category: "Home",
        thoughts: "",
        open: [],
        step: "",
        setup: "low-level · low · simple",
        related: [],
      },
    ]);
  });
  test("what an entry takes is asked for once more when it is missing, and never keeps an entry from being made", () => {
    expect(why([entry({ setup: undefined })])).toBe('entry 1: "setup" has to be an object with "class", "effort" and "why".');
    expect(why([entry({ setup: " " })])).toContain('"setup" has to be an object');
    expect(read([entry({ setup: undefined })], true).entries[0].setup).toBe("");
    expect(read([entry({ as: "extend", id: "e1", setup: undefined })]).entries[0].setup).toBe("");
  });
  test("is refused with a reason that names the place", () => {
    expect(why("I cannot do that")).toBe("there is no JSON object in it.");
    expect(why('{"entries": [}')).toStartWith("it is not valid JSON");
    expect(why([])).toContain("at least one entry");
    expect(why([entry(), entry({ kind: "wish" })])).toStartWith('entry 2: "kind" has to be one of');
    expect(why([entry({ as: "more" })])).toContain('"as" has to be');
    expect(why([entry({ as: "extend", id: "e7" })])).toBe('entry 1: there is no "e7" in the notebook.');
    expect(why([entry({ title: "" })])).toBe('entry 1: "title" is empty.');
    expect(why([entry({ open: "one" })])).toContain("list of texts");
    expect(why(Array(25).fill(entry()))).toContain("more than 24");
  });
  test("words that he never wrote are refused once; then the whole text stands there, which is never wrong", () => {
    const l = [entry({ words: "Purchase a new lamp" })];
    expect(why(l)).toContain("Copy them letter by letter");
    expect(read(l, true).entries[0].words).toBe(TEXT);
  });
  test("a new entry for the same idea goes to the one that is there", () => {
    expect(read([entry({ as: "extend", id: "e1", title: undefined, category: undefined, kind: undefined })]).entries[0]).toMatchObject({
      extend: "e1",
      text: "I want to buy a lamp.",
    });
  });
});

describe("the owner's words", () => {
  test("are found again although quotes, dashes, capitals and line breaks were changed, and come back as they were", () => {
    const at = (w: string) => {
      const p = locate(TEXT, w);
      return p && p.map((x) => TEXT.slice(...x)).join("|");
    };
    expect(at('buy a lamp for the desk – the old one "flickers"')).toBe("Buy a lamp for the desk - the old one “flickers”");
    expect(at("“Maybe write to  Dana")).toBe("Maybe write to Dana");
    expect(at("Buy a lamp … sleep more")).toBe("Buy a lamp|sleep more");
    expect(at("sleep more … Buy a lamp")).toBeUndefined();
    const he = "לקנות מנורה לשולחן. ואז לכתוב לדנה";
    expect(he.slice(...locate(he, "ואז לכתוב לדנה")![0])).toBe("ואז לכתוב לדנה");
  });
  test("one entry can come from several places; what stands between them and went nowhere is still named", () => {
    const [e] = read([entry({ words: "Buy a lamp for the desk … And sleep more." })]).entries;
    expect(e.words).toBe("Buy a lamp for the desk … And sleep more.");
    expect(read([entry({ words: "Buy a lamp for the desk … And sleep more." })]).left).toEqual(["Maybe write to Dana about the lines??"]);
  });
  test("a sentence that went into no entry is named; a greeting of two words is not", () => {
    expect(leftOut(TEXT, locate(TEXT, "Buy a lamp for the desk - the old one “flickers”.")!)).toEqual([
      "Maybe write to Dana about the lines??",
      "And sleep more.",
    ]);
    expect(leftOut("Hi there! Buy a lamp today.", locate("Hi there! Buy a lamp today.", "Buy a lamp today")!)).toEqual([]);
  });
});

test("the question holds the day, the titles and the text, and nothing else of what is there", () => {
  const q = sortQuestion({ at: Date.UTC(2026, 11, 24, 12), text: 'say "hi"', categories: o.categories, notebook: o.notebook });
  expect(q).toContain("Thursday");
  expect(JSON.parse(q.slice(q.indexOf("{")))).toEqual({
    written: expect.stringContaining("24 December 2026"),
    categories: ["Home", "Report"],
    notebook: o.notebook,
    text: 'say "hi"',
  });
});
test("a proposal has to be whole", () => {
  const r = {
    title: "T",
    text: "X",
    kind: "idea",
    step: "",
    setup: { class: "SOTA", effort: "high", why: "it is delicate" },
    open: ["a", "a"],
    decided: [],
    note: "",
  };
  expect(readRewrite(JSON.stringify(r))).toEqual({ ...r, open: ["a"], setup: "SOTA · high · it is delicate" } as any);
  expect(() => readRewrite(JSON.stringify({ ...r, text: "" }))).toThrow('"text" is empty');
  expect(() => readRewrite(JSON.stringify({ ...r, setup: undefined }))).toThrow('"setup"');
  expect(readRewrite(JSON.stringify({ ...r, setup: undefined }), true).setup).toBe("");
});
test("a proposal cannot lose an open question: it is open, answered, asked for, or put back", () => {
  const r = {
      title: "T",
      text: "X",
      kind: "idea",
      step: "",
      setup: { class: "SOTA", effort: "high", why: "it is delicate" },
      open: ["How “bright”?"],
      decided: [],
      note: "",
    },
    of = (x: any, before: string[], last = false) => {
      const { open, answered } = readRewrite(JSON.stringify({ ...r, ...x }), last, before);
      return { open, answered };
    };
  // A copy may lose a quote or a capital.
  expect(of({}, ['how "bright"?'])).toEqual({ open: ["How “bright”?"], answered: undefined });
  expect(of({ answered: [{ question: "Which room", answer: "the small one" }] }, ["Which room?"])).toEqual({
    open: ["How “bright”?"],
    answered: [{ q: "Which room?", a: "the small one" }],
  });
  expect(() => of({}, ["How bright?", "Which room?"])).toThrow(
    'neither in "open" nor in "answered", copy them letter by letter: ["Which room?"]',
  );
  expect(of({}, ["Which room?"], true).open).toEqual(["Which room?", "How “bright”?"]);
  // Open and answered at once is open. An answer to a question that nobody had asked is none.
  const both = [
    { question: "How bright?", answer: "very" },
    { question: "Why?", answer: "so" },
  ];
  expect(of({ answered: both }, ["How bright?"]).answered).toBeUndefined();
  expect(() => of({ answered: ["yes"] }, [])).toThrow('"answered"');
});

const idea: Idea = {
  id: "i",
  at: 0,
  updated: 0,
  title: "Desk lamp",
  text: "I want a lamp.",
  kind: "idea",
  category: "Home",
  stage: "open",
  step: "Measure the desk",
  setup: "low-level · low · simple",
  open: ["How bright?"],
  decided: ["No plastic"],
  words: [{ pour: "p", at: 0, text: "lamp!\nfor the desk" }],
  notes: [
    { id: "n", at: 0, by: "Haiku", text: "Clamp lamps need no space." },
    { id: "m", at: 0, text: "Dana has one" },
  ],
  related: [],
};
test("the brief of a project tells apart what he said and what a model noted, and ends with the task", () => {
  const b = briefOf(idea, [
    { who: "ai", text: "Which room?" },
    { who: "person", text: "The small one" },
    { who: "ai", text: "Then a clamp lamp." },
  ]);
  for (const x of [
    "# Desk lamp",
    "## Goal\nI want a lamp.",
    "- (Haiku) Clamp lamps need no space.",
    "Dana has one",
    "## Decided\n- No plastic",
    "## Open questions\n- How bright?",
    "- I said: The small one",
    "Where it ended (the model):\nThen a clamp lamp.",
    "> lamp!\n> for the desk",
    "## First step\nMeasure the desk",
  ])
    expect(b).toContain(x);
  expect(b).toEndWith("Ask me before you settle something that is still open.");
  expect(briefOf({ ...idea, step: "", open: [], decided: [], notes: [], words: [] })).not.toContain("## Decided");
});
test("the brief of several ideas numbers them, keeps what is known apart, and asks for one round of tests", () => {
  const b = briefOfAll([
    { idea, talk: [{ who: "person", text: "The small one" }] },
    {
      idea: { ...idea, id: "j", title: "Bookshelf", text: "I want a shelf.", step: "", open: [], decided: [], notes: [], words: [] },
      talk: [],
    },
    { idea: { ...idea, id: "k", title: "Curtain" }, talk: [] },
  ]);
  expect(b).toStartWith("# 3 ideas: Desk lamp, Bookshelf and 1 more\n");
  expect(b).toContain("\n1. Desk lamp\n2. Bookshelf\n3. Curtain\n");
  const [, one, two] = b.split(/^## (?=\d\. )/m);
  expect(one).toStartWith("1. Desk lamp\n\n### Goal\nI want a lamp.");
  for (const x of [
    "### Decided\n- No plastic",
    "### Open questions\n- How bright?",
    "- I said: The small one",
    "### First step\nMeasure the desk",
  ])
    expect(one).toContain(x);
  expect(two.trim()).toBe("2. Bookshelf\n\n### Goal\nI want a shelf.");
  expect(b.match(/^## Your task$/gm)).toHaveLength(1);
  expect(b).toContain("One round of testing for all of it");
  expect(b).toEndWith("Ask me before you settle something that is still open.");
  expect(titleOfAll([idea, { ...idea, title: "Bookshelf" }])).toBe("2 ideas: Desk lamp and Bookshelf");
  // What the owner chooses may be an agent without the tool, so the brief does not speak of it.
  expect(b).not.toContain("idea_done");
});
test("a note is split only where the project or the kind of note changes", () => {
  expect(SORT).toContain('Everything about the same project or matter that is of the same "kind" is ONE entry');
  expect(SORT).toContain("Begin another entry only where the text goes over to a different project or matter, or to a different kind");
  expect(SORT).not.toContain("One entry for each separate thought");
});
test("what an idea takes is asked for in classes, never with names, and stays out of what the agent gets to read", () => {
  for (const q of [SORT, REWRITE, SETUP]) {
    expect(q).toContain('"low-level", "mid-tier" or "SOTA"');
    expect(q).not.toMatch(/claude|opus|sonnet|haiku|fable|gpt|gemini|openai|anthropic|google/i);
  }
  const q = setupQuestion(idea);
  expect(JSON.parse(q.slice(q.indexOf("{")))).toEqual({
    entry: {
      title: "Desk lamp",
      text: "I want a lamp.",
      kind: "idea",
      decided: ["No plastic"],
      open: ["How bright?"],
      step: "Measure the desk",
    },
  });
  expect(readSetup('{"setup": {"class": "sota", "effort": "XHigh", "why": " unknown\\ncause. "}}')).toBe("SOTA · xhigh · unknown cause");
  expect(() => readSetup("{}")).toThrow('"setup" has to be an object');
  expect(() => readSetup('{"setup": {"class": "strong", "effort": "high", "why": "x"}}')).toThrow('"class" in "setup" has to be one of');
  expect(briefOf(idea) + opening(idea)).not.toContain("low-level");
});
test("lists and notices show the idea and not the rules that follow it", () => {
  expect(bare(opening(idea))).toStartWith("**Desk lamp**");
  expect(bare(opening(idea))).not.toContain("thinking partner");
  expect(bare(opening(idea).replace(/\s+/g, " "))).not.toContain("thinking partner");
});
test("folder names", () => {
  expect(slug("Réseau: a *new* way, to see (it)!")).toBe("reseau-a-new-way-to-see-it");
  expect(slug("מנורה")).toBe("");
  expect(slug("x".repeat(80))).toHaveLength(40);
});
test("small and strong models are told apart by whole words in their names", () => {
  const m = (id: string, more = {}) => ({ id, name: id, ...more });
  expect(["haiku", "gpt-6-luna", "gemini-helium", "GPT mini", "Flash (Low)"].every((x) => isSmall(m(x)))).toBe(true);
  expect(["opus", "gemini-pro", "minimax-m3", "sonnet"].some((x) => isSmall(m(x)))).toBe(false);
  expect(smallOf([m("opus"), m("flash"), m("haiku", { metered: true }), m("gpt-mini")])?.id).toBe("gpt-mini");
  expect(smallOf([m("opus")])).toBeUndefined();
  expect(strongOf([m("haiku", { isDefault: true }), m("sonnet"), m("opus")])?.id).toBe("sonnet");
  expect(strongOf([m("sonnet"), m("opus", { isDefault: true })])?.id).toBe("opus");
});
test("ideas go to the middle model of an account, the newest one, and to a small one only where there is none", () => {
  const m = (id: string, more = {}) => ({ id, name: id, ...more }),
    of = (...l: any[]) => thinkerOf(l.map((x) => (typeof x === "string" ? m(x) : x)))?.id;
  expect(of("default", "opus", "sonnet", "haiku", "claude-sonnet-5-5")).toBe("sonnet");
  expect(of("gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna")).toBe("gpt-6.1-terra");
  expect(of("gemini-4-neon", "gemini-4-carbon", "gemini-helium", "claude-sonnet-5-5")).toBe("gemini-4-neon");
  expect(of("opus", "haiku")).toBe("haiku");
  expect(of(m("sonnet", { metered: true }), "haiku")).toBe("haiku");
  expect(of("opus", "solar")).toBeUndefined();
});
