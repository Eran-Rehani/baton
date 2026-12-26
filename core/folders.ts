// Folders in the list of sessions. The owner makes them to keep together what belongs together. They exist in Baton only: a list of names, and
// with each session the one it lies in (hub.ts). Nothing on the disk moves.
import { kv } from "./db.ts";
import { rid } from "./util.ts";

export interface Folder {
  id: string;
  name: string;
}
const MOST = 100,
  LONGEST = 60;
let list: Folder[] | undefined;
/** Kept in memory, because it is asked for with every session of the list. */
export const folders = (): Folder[] => (list ??= kv.get<Folder[]>("folders") || []);
export const isFolder = (id?: string): id is string => !!id && folders().some((f) => f.id === id);
/** After a copy of Baton's data was put back. */
export const reread = () => void (list = undefined);
const keep = (l: Folder[]) => {
  kv.set("folders", l);
  list = l;
};
const fault = (why: string) => Object.assign(new Error(why), { expected: true });
const named = (v: unknown) => {
  const name = String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) throw fault("The folder needs a name");
  if (name.length > LONGEST) throw fault(`The name is too long: ${LONGEST} characters at most`);
  return name;
};
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The folder of this name. A new one only if there is none: two of the same name would be a riddle. */
export function make(name: unknown): string {
  const n = named(name),
    had = folders().find((f) => same(f.name, n));
  if (had) return had.id;
  if (folders().length >= MOST) throw fault(`There are ${MOST} folders already. Remove one first.`);
  const f = { id: rid(), name: n };
  keep([...folders(), f]);
  return f.id;
}
export function rename(id: unknown, name: unknown) {
  const n = named(name);
  if (!isFolder(String(id))) throw fault("This folder no longer exists");
  if (folders().some((f) => f.id !== id && same(f.name, n))) throw fault(`There is another folder with the name “${n}”`);
  keep(folders().map((f) => (f.id === id ? { ...f, name: n } : f)));
}
export const remove = (id: unknown) => keep(folders().filter((f) => f.id !== id));
