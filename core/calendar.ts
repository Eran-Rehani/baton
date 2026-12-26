// When a repeating schedule is due. It is a time on the wall clock, so every date is built from its parts: adding 24 hours would move 08:00
// to 07:00 or 09:00 when the clocks change. Pure functions, shared by the core and the interface.
import type { Repeat } from "./types.ts";

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Sunday to Thursday in Israel, Monday to Friday elsewhere. A browser tells the time zone, not the country. */
export const workdays = (zone = Intl.DateTimeFormat().resolvedOptions().timeZone) =>
  zone === "Asia/Jerusalem" ? [0, 1, 2, 3, 4] : [1, 2, 3, 4, 5];
/** What a client sent, as a rule that has a next time; null if it has none. */
export function rule(r: any): Repeat | null {
  const days = Array.isArray(r?.days) ? DAYS.map((_, d) => d).filter((d) => r.days.includes(d)) : [];
  return days.length && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? { days, time: r.time } : null;
}
/**
 * The first time after the given moment. A time that the clocks skip in spring becomes a later one on the same day; one that comes twice in
 * autumn counts once.
 */
export function next(r: Repeat, after: number): number {
  const d = new Date(after),
    [h, m] = r.time.split(":").map(Number);
  for (let i = 0; ; i++) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m);
    if (t.getTime() > after && r.days.includes(t.getDay())) return t.getTime();
    if (i > 7) throw new Error("This schedule has no next time");
  }
}
/** "Every day at 08:00", "Mon–Fri at 08:00", "Every Monday at 08:00", "Mon, Thu at 08:00" */
export function words(r: Repeat, first = workdays()[0]): string {
  const at = ` at ${r.time}`,
    short = (d: number) => DAYS[d].slice(0, 3);
  if (r.days.length === 7) return "Every day" + at;
  if (r.days.length === 1) return `Every ${DAYS[r.days[0]]}${at}`;
  // The week as a circle: Friday to Sunday is one stretch, wherever the week begins.
  const starts = r.days.filter((d) => !r.days.includes((d + 6) % 7));
  if (starts.length === 1 && r.days.length > 2) return `${short(starts[0])}–${short((starts[0] + r.days.length - 1) % 7)}${at}`;
  return (
    r.days
      .toSorted((a, b) => ((a - first + 7) % 7) - ((b - first + 7) % 7))
      .map(short)
      .join(", ") + at
  );
}
