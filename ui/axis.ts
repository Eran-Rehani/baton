// What a drawing needs to know before anything is drawn: round steps for an axis, hours for a line of time, rows for what overlaps.

const HOUR = 3600e3;
/** Round steps for an axis that begins at zero: three to five of them, and as little empty room above the data as they allow. */
export function scale(most: number): { step: number; n: number } {
  const p = 10 ** Math.floor(Math.log10(most)),
    all = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5].map((x) => {
      const step = +(x * p).toPrecision(3);
      return { step, n: Math.ceil(most / step - 1e-9) };
    });
  return all.filter((x) => x.n >= 3 && x.n <= 5).sort((a, b) => a.step * a.n - b.step * b.n || a.n - b.n)[0] || { step: most, n: 1 };
}
export interface Mark {
  at: number;
  name: string;
  /** Another day begins here. */ day: boolean;
}
/** Full hours between two moments, as many as there is room for ("least": points for each). A midnight carries the name of its day. */
export function hours(from: number, to: number, w: number, least = 54): Mark[] {
  const per = w / ((to - from) / HOUR),
    step = [1, 2, 3, 6, 12].find((n) => n * per >= least) || 24,
    d = new Date(from),
    out: Mark[] = [];
  for (let h = d.getHours() + 1; ; h++) {
    // Counted on the wall clock, so that it is right on the two days on which the clock is changed.
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h),
      at = t.getTime();
    if (at >= to) return out;
    if (at <= from || t.getHours() % step || out.at(-1)?.at === at) continue;
    const day = t.getHours() === 0;
    out.push({ at, day, name: day ? t.toLocaleDateString("en-GB", { weekday: "short" }) : String(t.getHours()).padStart(2, "0") });
  }
}
export { pack } from "../core/lanes.ts";
