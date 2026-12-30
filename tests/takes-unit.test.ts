// The line that says what a piece of work takes, how it is read out of an answer, the guide behind it, and which model it means where.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import MODELS from "../core/guide/models.json";
import { SUGGEST_SYSTEM } from "../core/suggest.ts";
import { CLASSES, EFFORTS, chooseFor, fromBefore, hardest, readTakes, takesOf } from "../core/takes.ts";
import type { ModelInfo } from "../core/types.ts";

const why = (f: () => unknown) => {
  try {
    f();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
test("one form for all of them, and what does not fit is refused with a reason", () => {
  const line = takesOf({ class: "sota", effort: "XHigh", why: "Unknown cause · concurrency." });
  expect(line).toBe("SOTA · xhigh · Unknown cause , concurrency");
  expect(readTakes(line)).toEqual({ cls: "SOTA", effort: "xhigh", why: "Unknown cause , concurrency" });
  expect(takesOf(line)).toBe(line); // a model that repeats the line of the entry instead of its parts
  expect(why(() => takesOf({ class: "Opus", effort: "high", why: "x" }))).toContain("has to be one of low-level, mid-tier, SOTA");
  expect(why(() => takesOf({ class: "SOTA", effort: "highest", why: "x" }))).toContain("low, medium, high, xhigh, max");
  expect(why(() => takesOf({ class: "SOTA", effort: "high", why: "" }))).toContain("at most 12 words");
  expect(why(() => takesOf("A SOTA model on high effort", '"takes"'))).toStartWith('"takes" has to be an object');
});
test("what the owner has written, and the sentences from before, are no line and choose nothing", () => {
  expect(readTakes("A SOTA model can be used, since it is delicate, on high effort")).toBeUndefined();
  expect(readTakes("Opus, please")).toBeUndefined();
  // Only what a model once wrote is kept from being repeated. The owner's own words count.
  expect(
    ["A SOTA model can be used, since it is delicate, on high effort, since it is long.", "Any model", "SOTA · high · x"].map(fromBefore),
  ).toEqual([true, false, false]);
  expect(readTakes("mid-tier · high")).toEqual({ cls: "mid-tier", effort: "high", why: "" });
  expect(hardest([undefined])).toBeUndefined();
});
test("several ideas for one agent take the hardest class and the highest effort among them", () => {
  const of = (...l: string[]) => hardest(l.map((x) => readTakes(x)));
  expect(of("mid-tier · max · a", "SOTA · low · b", "words")).toMatchObject({ cls: "SOTA", effort: "max" });
  expect(of("low-level · low · a")).toMatchObject({ cls: "low-level", effort: "low" });
});

const all = [...EFFORTS],
  m = (id: string, name: string, efforts: string[] = all, x: Partial<ModelInfo> = {}) => ({ id, name, efforts, ...x }) as ModelInfo,
  claude = { provider: "claude" } as any,
  codex = { provider: "codex" } as any,
  gemini = { provider: "acp", history: "acp" } as any,
  local = { provider: "local" } as any,
  t = (s: string) => readTakes(s)!;
test("a class means the first model of the table that the account has", () => {
  const l = [
    m("default", "My default"),
    m("opus", "Opus 5.6", all, { isDefault: true }),
    m("claude-opus-5-5", "Opus 5.5"),
    m("sonnet", "Sonnet 5.6"),
    m("haiku", "Haiku 5.5"),
  ];
  expect(chooseFor(t("SOTA · xhigh"), claude, l)).toEqual({ model: "opus", effort: "xhigh" });
  expect(chooseFor(t("mid-tier · high"), claude, l)).toEqual({ model: "sonnet", effort: "high" });
  expect(chooseFor(t("low-level · low"), claude, l)).toEqual({ model: "haiku", effort: "low" });
  const c = [
    m("gpt-6.3-astra", "GPT-6.3-Astra", [...all, "ultra", "persistent"]),
    m("gpt-6.2-sol", "GPT-6.2-Sol"),
    m("gpt-6-luna", "GPT-6-Luna"),
  ];
  expect(chooseFor(t("SOTA · max"), codex, c)).toEqual({ model: "gpt-6.3-astra", effort: "max" });
  expect(chooseFor(t("mid-tier · medium"), codex, c)).toEqual({ model: "gpt-6.2-sol", effort: "medium" });
});
test("an effort that a provider lacks becomes the nearest below it, and one that bills per token is not chosen", () => {
  const g = [
    m("gemini-4-neon", "Gemini Neon", all.slice(0, 4)),
    m("gemini-4-carbon", "Gemini Carbon", all.slice(0, 3)),
    m("gemini-helium", "Gemini Helium", all.slice(0, 4)),
  ];
  expect(chooseFor(t("SOTA · max"), gemini, g)).toEqual({ model: "gemini-4-neon", effort: "xhigh" });
  expect(chooseFor(t("mid-tier · xhigh"), gemini, g)).toEqual({ model: "gemini-4-carbon", effort: "high" });
  expect(chooseFor(t("SOTA · medium"), gemini, g)).toEqual({ model: "gemini-4-neon", effort: "high" }); // below that its middle one is as good
  // Nothing there deserves the lowest class, so it is the smallest one.
  expect(chooseFor(t("low-level · low"), gemini, g)).toEqual({ model: "gemini-helium", effort: "low" });
  expect(chooseFor(t("SOTA · high"), claude, [m("opus", "Opus 5.6", all, { metered: true }), m("sonnet", "Sonnet 5.6")]).model).not.toBe(
    "opus",
  );
});
test("models that nobody has heard of yet are taken by what their provider puts first; a local one is not taken for a strong one", () => {
  const l = [m("opus", "Opus 7", all, { isDefault: true }), m("sonnet", "Sonnet 7"), m("haiku", "Haiku 7")];
  expect(["SOTA · high", "mid-tier · high", "low-level · high"].map((x) => chooseFor(t(x), claude, l).model)).toEqual([
    "opus",
    "sonnet",
    "haiku",
  ]);
  expect(chooseFor(t("SOTA · high"), local, [m("windows-models/qwen4", "Qwen4 35B", [])])).toEqual({});
  expect(chooseFor(t("low-level · low"), local, [m("windows-models/qwen4", "Qwen4 35B", [])])).toEqual({
    model: "windows-models/qwen4",
    effort: undefined,
  });
  expect(chooseFor(t("SOTA · high"), claude, [])).toEqual({});
});
test("the guide speaks of classes and never of models, uses the words that are read, and goes along with every suggestion", () => {
  const g = readFileSync(join(import.meta.dir, "../core/guide/GUIDE.md"), "utf8");
  expect(g).not.toMatch(/claude|opus|sonnet|haiku|fable|gpt|gemini|openai|anthropic|google/i);
  expect(g.length).toBeLessThan(6000); // it is read with every note that is sorted
  for (const w of [...CLASSES, ...EFFORTS]) expect(g).toContain(`**${w}**`);
  // Every level that its examples name exists.
  const ex = [...g.matchAll(/-> ([\w-]+), (\w+)\. /g)];
  expect(ex.length).toBeGreaterThan(7);
  for (const [, c, e] of ex) expect([CLASSES.includes(c as any), EFFORTS.includes(e as any)]).toEqual([true, true]);
  expect(SUGGEST_SYSTEM).toContain(g.trim());
  for (const p of Object.values(MODELS.providers)) expect(Object.keys(p.effort)).toEqual(all);
});
