// What the list of sessions shows, for the sidebar of the Mac and the page of the phone: its sections, the owner's folders among them, or the
// archive. And which of them are closed.
import { computed, signal } from "@preact/signals";
import type { Session } from "../core/types.ts";
import { project } from "./format.ts";
import { folders, isBusy, leadUid, list, prefs, rpc, sessions, slow, team } from "./store.ts";

export const filter = signal<string>(""),
  group = signal<"time" | "project">("time"),
  /** The list shows the archive. */ away = signal(false),
  /** So many rows are drawn; more come while one scrolls. */ shown = signal(60),
  /** Sections that are closed, by their key. */ shut = signal<Set<string>>(new Set()),
  /** Sessions whose agents the owner has opened (true) or closed (false) by hand. */ unfolded = signal<Record<string, boolean>>({});
export interface Section {
  key: string;
  title: string;
  /** All that belongs to it. */ list: Session[];
  /** How many of them are drawn. */ n: number;
  /** It is a folder of the owner. */ folder?: string;
}
/** What lies in the archive, the newest first. Agents of an agent went there with their lead. */
export const archived = computed(() =>
  [...sessions.value.values()]
    .filter(
      (s) =>
        !s.private &&
        s.archived &&
        !s.idea &&
        (!s.lead || !sessions.value.has(s.lead)) &&
        (s.origin !== "automated" || !!prefs.value?.showAutomated),
    )
    .sort((a, b) => b.updated - a.updated),
);
const source = () => (away.value ? archived.value : list.value).filter((s) => !s.private && (!filter.value || s.account === filter.value));
const DAY = 86400e3;
const when = (t: number, today: number) =>
  t >= today
    ? "Today"
    : t >= today - DAY
      ? "Yesterday"
      : t >= today - 6 * DAY
        ? "This week"
        : t >= today - 29 * DAY
          ? "This month"
          : "Earlier";
export function sections(): Section[] {
  const l = source(),
    known = new Set(folders.value.map((f) => f.id)),
    out: Section[] = [],
    add = (key: string, title: string, list: Session[], n = list.length, folder?: string) =>
      out.push({ key, title, list, n: Math.max(0, Math.min(n, list.length)), folder });
  let rest = l;
  if (!away.value) {
    const plain = l.filter((s) => !s.private),
      // Who leads the research stands first, as if it were pinned, for as long as it leads. Nothing is stored for that.
      leads = (s: Session) => s.uid === leadUid.value,
      up = (a: Session, b: Session) => Number(leads(b)) - Number(leads(a)),
      live = plain
        .filter((s) => isBusy(s) || team(s.uid).some(isBusy))
        .sort((a, b) => up(a, b) || Number(b.status === "waiting") - Number(a.status === "waiting") || b.created - a.created),
      pins = plain.filter((s) => (s.pinned || leads(s)) && !live.includes(s)).sort(up);
    if (live.length) add("active", "Active", live);
    if (pins.length) add("pinned", "Pinned", pins);
    // A folder always shows everything that lies in it. What works or is pinned stands above as well.
    for (const f of [...folders.value].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      const inside = plain.filter((s) => s.folder === f.id);
      if (inside.length || !filter.value) add(`f:${f.id}`, f.name, inside, shown.value, f.id);
    }
    rest = plain.filter((s) => !pins.includes(s) && !live.includes(s) && !known.has(s.folder || ""));
  }
  const today = new Date(slow.value).setHours(0, 0, 0, 0),
    m = new Map<string, { list: Session[]; n: number }>();
  rest.forEach((s, i) => {
    const k = group.value === "project" ? project(s.project) : when(s.updated, today),
      x = m.get(k) ?? m.set(k, { list: [], n: 0 }).get(k)!;
    x.list.push(s);
    if (i < shown.value) x.n++;
  });
  for (const [k, x] of m) if (x.n) add(`g:${k}`, k, x.list, x.n);
  return out;
}
export const isShut = (key: string) => shut.value.has(key);
/** Opens or closes a section. Folders stay as they were left, also after Baton was closed. */
export function fold(key: string) {
  const s = new Set(shut.value);
  if (!s.delete(key)) s.add(key);
  shut.value = s;
  rpc("ui", { shut: [...s].filter((k) => k.startsWith("f:")) }).catch(() => {});
}
/** Opens or closes the agents of a session, and keeps it so. */
export function unfold(uid: string, open: boolean) {
  unfolded.value = { ...unfolded.value, [uid]: open };
  rpc("ui", { unfolded: unfolded.value }).catch(() => {});
}
/** The rows as they stand on the screen, for a selection from one to another. */
export const rows = (): [section: string, uid: string][] =>
  sections().flatMap((x) => (isShut(x.key) ? [] : x.list.slice(0, x.n).map((s): [string, string] => [x.key, s.uid])));
/** All sessions that the list shows now, also those further down that are not drawn yet. */
export const everyone = () => [...new Set(sections().flatMap((x) => x.list.map((s) => s.uid)))];
export const nearEnd = (e: Event) => {
  const x = e.target as HTMLElement;
  if (x.scrollHeight - x.scrollTop - x.clientHeight < 300 && shown.value < source().length) shown.value += 60;
};
/** Shows the archive, or the sessions again. */
export function showAway(on: boolean) {
  away.value = on;
  shown.value = 60;
  document.querySelector(".side-l, .phone .page")?.scrollTo(0, 0);
}
