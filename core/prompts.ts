// Requests that the owner keeps to use again: one list in Baton's database for the Mac and the phone, in the order that he gives it.
import { kv } from "./db.ts";
import { emit } from "./hub.ts";
import { MOST, type Prompt } from "./prompt.ts";
import { rid } from "./util.ts";

export const prompts = (): Prompt[] => kv.get<Prompt[]>("prompts") || [];
const keep = (l: Prompt[]) => {
  kv.set("prompts", l);
  emit({ t: "prompts", list: l });
};
const n = (x: number) => x.toLocaleString("en-US");
/** Saves a new one, or changes the one with this id. */
export function save(p: { id?: unknown; name?: unknown; text?: unknown }): Prompt {
  const l = prompts(),
    name = String(p.name ?? "")
      .replace(/\s+/g, " ")
      .trim(),
    text = String(p.text ?? "").trim(),
    old = l.findIndex((x) => x.id === p.id),
    others = l.filter((_, i) => i !== old);
  if (p.id != null && old < 0) throw new Error("This prompt was deleted meanwhile");
  if (!text) throw new Error("There is no text to save");
  if (!name) throw new Error("Give it a name");
  if (name.length > MOST.name) throw new Error(`The name is too long: ${MOST.name} characters at most`);
  if (text.length > MOST.text) throw new Error(`This text is too long to save: ${n(text.length)} characters, ${n(MOST.text)} at most`);
  const same = others.find((x) => x.text === text);
  if (same) throw new Error(`This is saved already as “${same.name}”`);
  if (others.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is another prompt with the name “${name}”`);
  if (old < 0 && l.length >= MOST.prompts) throw new Error(`${MOST.prompts} prompts are saved already. Delete one first, in Settings.`);
  const x: Prompt = { id: old < 0 ? rid() : l[old].id, name, text };
  keep(old < 0 ? [...l, x] : l.with(old, x));
  return x;
}
/** One place up (-1) or down (1). */
export function move(id: string, by: number) {
  const l = prompts(),
    i = l.findIndex((x) => x.id === id),
    j = i + Math.sign(by);
  if (i < 0 || !l[j]) return;
  [l[i], l[j]] = [l[j], l[i]];
  keep(l);
}
export function remove(id: string) {
  const l = prompts();
  if (l.some((x) => x.id === id)) keep(l.filter((x) => x.id !== id));
}
