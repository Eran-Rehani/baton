// What a piece of work takes: a class of model, an effort, and a few words of why. Always in the same form, "SOTA · xhigh · unknown cause,
// concurrency", so that suggestions can be compared at a glance. The model that suggests follows a guide that a stronger one has written from
// measurements (guide/GUIDE.md, the findings behind it in docs/MODEL_GUIDE.md). It never names a model: names grow old, and a model prefers its own
// family. Which model stands for a class at each provider is in guide/models.json. Pure functions, shared by the core and the interface.
import { isSmall, strongOf, thinkerOf, smallOf } from "./advice.ts";
import MODELS from "./guide/models.json";
import type { Account, ModelInfo } from "./types.ts";

export const CLASSES = ["low-level", "mid-tier", "SOTA"] as const,
  EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export interface Takes {
  cls: (typeof CLASSES)[number];
  effort: (typeof EFFORTS)[number];
  why: string;
}
const MOST = 160;
/** For every question whose answer holds a suggestion. The guide itself comes after it (guide() in the callers). */
export const ASK_TAKES = `{"class": "low-level", "mid-tier" or "SOTA", "effort": "low", "medium", "high", "xhigh" or "max", "why": the reason, at most 12 words}`;
export const sayTakes = (t: Takes) => [t.cls, t.effort, t.why].filter(Boolean).join(" · ");
/** Reads the line again. Undefined for what the owner has written in other words, and for the sentences from before 28 Dec 2026. */
export function readTakes(s = ""): Takes | undefined {
  const m = /^\s*(low-level|mid-tier|sota)\s*·\s*(low|medium|high|xhigh|max)\s*(?:·\s*([^]*))?$/i.exec(s);
  return (
    m
      ? { cls: CLASSES.find((c) => c.toLowerCase() === m[1].toLowerCase())!, effort: m[2].toLowerCase(), why: (m[3] || "").trim() }
      : undefined
  ) as Takes | undefined;
}
/** A sentence that a model wrote before there was a guide. It is not shown to a model again: it would only be repeated. */
export const fromBefore = (s = "") => !readTakes(s) && /^an? (guess: ?)?.*\b(low-level|mid-tier|SOTA)\b.*\beffort\b/i.test(s);
/** The line out of what a model has answered. Throws an error that says what is wrong with it. */
export function takesOf(v: any, where = '"setup"'): string {
  if (typeof v === "string" && readTakes(v)) v = { ...readTakes(v), class: readTakes(v)!.cls };
  if (!v || typeof v !== "object") throw new Error(`${where} has to be an object with "class", "effort" and "why".`);
  const cls = CLASSES.find((c) => c.toLowerCase() === String(v.class ?? "").trim().toLowerCase()), // prettier-ignore
    effort = EFFORTS.find((e) => e === String(v.effort ?? "").trim().toLowerCase()), // prettier-ignore
    why = typeof v.why === "string" ? v.why.replace(/\s+/g, " ").replace(/·/g, ",").trim().replace(/\.$/, "") : "";
  if (!cls) throw new Error(`"class" in ${where} has to be one of ${CLASSES.join(", ")}.`);
  if (!effort) throw new Error(`"effort" in ${where} has to be one of ${EFFORTS.join(", ")}.`);
  if (!why || why.length > MOST) throw new Error(`"why" in ${where} has to be a reason of at most 12 words.`);
  return sayTakes({ cls, effort, why });
}
/** Several pieces of work for one agent: it has to be right for the hardest of them. */
export function hardest(l: (Takes | undefined)[]): Takes | undefined {
  const all = l.filter((x): x is Takes => !!x),
    top = <T>(of: readonly T[], get: (t: Takes) => T) => of[Math.max(...all.map((t) => of.indexOf(get(t))))];
  return all.length ? { cls: top(CLASSES, (t) => t.cls), effort: top(EFFORTS, (t) => t.effort), why: "" } : undefined;
}

// ---------------------------------------------------------------- the models of an account
type Provider = keyof typeof MODELS.providers;
const providerOf = (a: Pick<Account, "provider" | "history">): Provider | undefined =>
  a.provider === "acp"
    ? a.history === "acp"
      ? "antigravity"
      : undefined
    : a.provider in MODELS.providers
      ? (a.provider as Provider)
      : undefined;
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); // prettier-ignore
/** Is this the model of that name? "Opus 5.6" stands in the list as "opus" with that name, or as claude-opus-5-6. */
const is = (m: ModelInfo, name: string) => {
  const n = plain(name);
  return plain(m.name) === n || plain(m.name).endsWith(` ${n}`) || plain(m.id) === n || plain(m.id).endsWith(` ${n}`);
};
/** What to choose for it on this account, as far as there is something that deserves it. */
export function chooseFor(t: Takes, a: Pick<Account, "provider" | "history">, models: ModelInfo[]): { model?: string; effort?: string } {
  const p = providerOf(a),
    of = p && MODELS.providers[p],
    can = models.filter((m) => !m.metered && m.id !== "default"),
    named = of?.[t.cls].flatMap((n) => can.find((m) => is(m, n)) ?? [])[0],
    // The list does not know the models of this account yet: then by the names that providers give to their small, middle and strong ones.
    m =
      named ??
      (a.provider === "local"
        ? undefined
        : t.cls === "SOTA"
          ? strongOf(can)
          : t.cls === "mid-tier"
            ? ([thinkerOf(can)].find((x) => x && !isSmall(x)) ?? strongOf(can))
            : (smallOf(can) ?? thinkerOf(can)));
  if (!m) return {};
  // Where the strong model of a provider is no better than its middle one below some effort, it begins there.
  const least = EFFORTS.indexOf((of as { least?: Record<string, Takes["effort"]> } | undefined)?.least?.[t.cls] ?? "low"),
    asked = EFFORTS[Math.max(least, EFFORTS.indexOf(t.effort))],
    want = (of?.effort as Record<string, string> | undefined)?.[asked] ?? asked,
    l = m.efforts || [],
    // The highest one that the model has and that is not above it, otherwise its lowest.
    at = EFFORTS.indexOf(want as Takes["effort"]),
    effort = l.includes(want) ? want : (EFFORTS.slice(0, at + 1).findLast((e) => l.includes(e)) ?? EFFORTS.find((e) => l.includes(e)));
  return { model: m.id, effort };
}
