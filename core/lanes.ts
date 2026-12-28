// What runs at the same time stands in rows below each other: for the line of time in the window (ui/Day.tsx) and in the menu bar (glance.ts).

/** Lays things in rows so that none lies over another. What belongs together ("key") stays in its row where that is free. */
export function pack<T extends { key: string; from: number; to: number }>(
  l: T[],
  gap: number,
): { rows: number; list: (T & { row: number })[] } {
  const ends: number[] = [],
    home = new Map<string, number>(),
    list = [...l]
      .sort((a, b) => a.from - b.from || b.to - a.to)
      .map((x) => {
        const free = (r: number) => ends[r] + gap <= x.from,
          own = home.get(x.key);
        let row = own !== undefined && free(own) ? own : ends.findIndex((_, r) => free(r));
        if (row < 0) row = ends.length;
        ends[row] = x.to;
        home.set(x.key, row);
        return { ...x, row };
      });
  return { rows: ends.length, list };
}
