// What the core and the interface both know of films. Nothing is asked of the disk here.
import type { Link } from "./types.ts";

/** How a film comes about, as the skill says it (skills/explainer-video/SKILL.md). */
export const FILM_STEPS = ["Storyboard", "Narration", "Scenes", "Draft", "Film"];
/** The folder of the film that this session makes, and whether it is to have no voice. Whoever goes on with its work goes on with its film. */
export function filmed(links: Link[], uid: string): { dir: string; silent?: boolean } | undefined {
  for (let u: string | undefined = uid, n = 0; u && n < 20; n++) {
    const to = links.filter((l) => l.to === u),
      own = to.find((l) => l.kind === "film");
    if (own) return own.data?.dir ? own.data : undefined;
    u = to.find((l) => ["goOn", "handoff", "move", "branch"].includes(l.kind))?.from;
  }
}
/** One of the more natural voices? They are fetched on their own (setup_ming.sh), and only some Macs can run them. */
export const natural = (voice?: string) => /^(UK|US)_/.test(voice || "");
/** What the owner can choose in the sheet. The first of each is left to whoever makes the film. */
export const VIEWERS: [id: string, label: string, told: string][] = [
  ["", "Auto", ""],
  ["all", "Anyone", "a curious adult with school mathematics, who knows nothing of the subject"],
  ["science", "Scientists", "scientists from another field"],
  ["peers", "Experts", "people who work on this very subject"],
];
export const LENGTHS: [id: string, label: string, told: string][] = [
  ["", "Auto", ""],
  ["short", "1 min", "about one minute: one idea, 3 or 4 scenes"],
  ["mid", "3 min", "about three minutes"],
  ["long", "8 min", "about eight minutes, with a chapter mark for each part"],
];
export const VOICES: [id: string, label: string, told: string][] = [
  ["af_bella", "Bella", 'narrated, with the voice "af_bella"'],
  ["UK_Charlotte", "Charlotte", 'narrated, with the voice "UK_Charlotte", one of the more natural voices in references/voice.md'],
  ["am_puck", "Puck", 'narrated, with the voice "am_puck"'],
  ["none", "No voice", "without a voice: the sentences are written into the picture (--captions), and that version is the one to deliver"],
];
