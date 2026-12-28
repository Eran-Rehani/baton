// The safety check of a Claude model has stopped a request. Left to itself, Claude Code then goes on with an older model for the rest of the
// session. In the sessions that the owner leads it asks instead (`switchModelsOnFlag`), and Baton shows the question as a card: the message
// can be written anew, and the conversation stays with its model. Here are the words for that. To where the conversation goes back is found by
// `beforeStop()` in claude-index.ts, and done in hub.ts.
import type { Item, Pending } from "./types.ts";
import { clip, oneLine } from "./util.ts";

/** The question as Claude Code names it, and its answer for the other model. "cancelled" ends the turn, and the model stays. */
export const DIALOG = "refusal_fallback_prompt",
  SWITCH = "retry_fallback";
export interface Stop {
  /** The model whose check it was, and the one that could go on. */ model?: string;
  to?: string;
  category?: string | null;
  /** What the agent had just done. Absent: nothing yet in this turn. */ step?: string[];
  /** The turn had not begun with a message, but by itself, for example because a command had ended. */ alone?: boolean;
}

const ABOUT: Record<string, string> = {
  bio: "biology",
  cyber: "cybersecurity",
  cryptanalysis: "cryptography",
  frontier_llm: "AI development",
};
/** "claude-opus-5-6" → "Opus 5.6" */
export const nameOf = (m?: string) => {
  const c = m?.match(/^(?:claude-)?([a-z]+)(?:-(\d+)(?:-(\d{1,2}))?(?!\d).*)?$/);
  return c ? `${c[1][0].toUpperCase()}${c[1].slice(1)}${c[2] ? ` ${c[2]}${c[3] ? `.${c[3]}` : ""}` : ""}` : m || "The model";
};
const check = (category?: string | null) => `automatic safety check${ABOUT[category || ""] ? ` for ${ABOUT[category!]}` : ""}`;
const steps = (l: string[]) =>
  l
    .slice(0, 3)
    .map((x) => `“${clip(oneLine(x, 90), 90)}”`)
    .join(", ") + (l.length > 3 ? ` and ${l.length - 3} more` : "");
/** One line for a turn that has ended this way. */
export const stopped = (s: Stop) => `Stopped by ${s.model ? `${nameOf(s.model)}'s` : "an"} ${check(s.category)}`;

/**
 * "again": it was stopped here before. "ends": commands in the background, which end when the conversation goes back a step. "stays": nothing
 * can be taken out of this conversation.
 */
export function card(s: Stop, more: { again?: boolean; ends?: number; stays?: boolean } = {}): Omit<Pending, "id" | "at"> {
  const m = nameOf(s.model),
    message = !s.step && !s.alone,
    several = (s.step?.length || 0) > 1;
  return {
    type: "flag",
    flag: s,
    title: message
      ? `${m} did not take your message`
      : s.step
        ? `${m} was stopped after ${several ? "these steps" : "this step"}: ${steps(s.step)}`
        : `${m} was stopped when it went on by itself`,
    reason: [
      `Its ${check(s.category)} stopped ${message ? "it" : s.step ? "what came back, or the answer to it" : "what had come in"}. That also happens with harmless texts.`,
      message
        ? `Write it differently, and the conversation goes on with ${m}.`
        : more.stays
          ? ""
          : `Say how to go on. ${s.step ? (several ? "Only these steps are" : "Only this step is") : "That is"} taken out of the conversation; files stay as they are.`,
      !message && !more.stays && more.ends ? "What runs in the background ends with it." : "",
      more.again
        ? "It was stopped here before, so the reason probably lies further up. Then a new session helps, or “Go back to here” at an earlier message."
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    choices: [
      {
        id: "rewrite",
        label: message ? "Rewrite the message" : "Say how to go on",
        kind: "allow",
        hint: message ? "It comes back into the field below" : "A message to go on with comes into the field below",
      },
      ...(s.to
        ? [
            {
              id: "switch",
              label: `Go on with ${nameOf(s.to)}`,
              kind: "allow" as const,
              hint: `The session then stays with ${nameOf(s.to)} until you choose another model`,
            },
          ]
        : []),
    ],
  };
}
/** A message to go on with. The agent does not know of the step any more, so it is named: otherwise it would do the same again. */
export const without = (step?: string[]) =>
  step?.length
    ? `Go on, but without the last step (${steps(step)}): an automatic safety check stopped it. Do that part in another way, or leave it out and tell me.`
    : "";

/** Claude Code has changed the model by itself, for the session or for one step only. The stream and the transcript spell it differently. */
export function changed(r: any, id: string, ts: number): Item {
  const s = { model: r.original_model ?? r.originalModel, category: r.api_refusal_category ?? r.apiRefusalCategory },
    to = nameOf(r.fallback_model ?? r.fallbackModel);
  return {
    k: "note",
    id,
    ts,
    level: "warn",
    text: `${stopped(s)}. ${r.scope === "local" ? `${to} did this one step` : `${to} goes on from here`}`,
    body: r.content ? clip(String(r.content), 1200) : undefined,
  };
}
/** The message with which Claude Code ends a turn that was stopped. */
export function ended(m: any, text: string): { text: string; body: string } | null {
  if (m.stop_reason !== "refusal") return null;
  const who = text.match(/(?:^|: )([A-Z][a-z]+ \d+(?:\.\d+)?)'s safeguards/)?.[1],
    category = m.stop_details?.category ?? text.match(/`\[(\w+)\]`/)?.[1];
  return { text: `Stopped by ${who ? `${who}'s` : "an"} ${check(category)}`, body: clip(text, 1200) };
}
