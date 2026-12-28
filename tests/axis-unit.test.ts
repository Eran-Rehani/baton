// The arithmetic behind the drawings: round steps, full hours, and rows for what overlaps.
import { expect, test } from "bun:test";
import { hours, pack, scale } from "../ui/axis.ts";

test("an axis has three to five round steps and ends close above the data", () => {
  const top = (n: number) => {
    const { step, n: k } = scale(n);
    return [step, +(step * k).toPrecision(4)];
  };
  expect(top(59.9)).toEqual([20, 60]);
  expect(top(60.6)).toEqual([25, 75]);
  expect(top(100)).toEqual([25, 100]);
  expect(top(0.31)).toEqual([0.1, 0.4]);
  expect(top(2_650_000)).toEqual([1_000_000, 3_000_000]);
  for (let i = -6; i < 60; i++) {
    const most = 1.37 ** i,
      { step, n } = scale(most);
    expect(n).toBeGreaterThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(5);
    expect(step * n).toBeGreaterThanOrEqual(most * 0.999);
    expect(step * n).toBeLessThan(most * 1.7);
  }
});
test("full hours on the wall clock, as many as there is room for, and midnight has the name of its day", () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime(),
    names = (l: ReturnType<typeof hours>) => l.map((x) => x.name).join(" ");
  expect(names(hours(at(26, 14, 26), at(27, 5, 26), 1500))).toBe("15 16 17 18 19 20 21 22 23 Sun 01 02 03 04 05");
  expect(names(hours(at(26, 14, 26), at(27, 5, 26), 330))).toBe("15 18 21 Sun 03");
  expect(names(hours(at(24, 2), at(27, 20), 830))).toBe("06 12 18 Fri 06 12 18 Sat 06 12 18 Sun 06 12 18");
  expect(names(hours(at(24, 2), at(27, 20), 200))).toBe("Fri Sat Sun");
  expect(hours(at(27, 1), at(27, 2), 500)).toEqual([]);
  expect(hours(at(26, 23), at(27, 1), 500).map((x) => [x.name, x.day, x.at])).toEqual([["Sun", true, at(27, 0)]]);
});
test("the days on which the clock is changed have no hour twice and none out of order", () => {
  for (const [m, d] of [
    [2, 27],
    [9, 25],
  ]) {
    const l = hours(new Date(2026, m, d - 1, 12).getTime(), new Date(2026, m, d + 1, 12).getTime(), 9000);
    for (let i = 1; i < l.length; i++) expect(l[i].at).toBeGreaterThan(l[i - 1].at);
    expect(l.filter((x) => x.day).length).toBe(2);
  }
});
test("what overlaps stands in rows, and what belongs together stays in its row", () => {
  const x = (key: string, from: number, to: number) => ({ key, from, to }),
    rows = (l: ReturnType<typeof x>[], gap = 3) => pack(l, gap).list.map((r) => `${r.key}${r.row}`);
  expect(rows([x("a", 0, 50), x("b", 20, 60), x("c", 52, 70), x("d", 53, 80)])).toEqual(["a0", "b1", "c2", "d0"]);
  // "b" was in the second row and goes back there, although the first one is free as well.
  expect(rows([x("a", 0, 50), x("b", 20, 60), x("b", 90, 99)])).toEqual(["a0", "b1", "b1"]);
  expect(pack([], 3)).toEqual({ rows: 0, list: [] });
  expect(pack([x("a", 0, 10), x("b", 0, 30)], 0).list.map((r) => r.key)).toEqual(["b", "a"]);
});
