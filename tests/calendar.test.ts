// When a repeating schedule is due: weeks, months and years, and the days on which the clocks change. Bun takes a new time zone at once.
import { afterAll, describe, expect, test } from "bun:test";
import { DAYS, next, rule, words, workdays } from "../core/calendar.ts";

const was = process.env.TZ,
  in_ = (zone: string) => (process.env.TZ = zone);
afterAll(() => {
  if (was === undefined) delete process.env.TZ;
  else process.env.TZ = was;
});
const DAILY = [0, 1, 2, 3, 4, 5, 6],
  /** "Sun 2026-03-29 03:30" on the clock of the current zone. */
  say = (t: number) => {
    const d = new Date(t),
      two = (n: number) => String(n).padStart(2, "0");
    return `${DAYS[d.getDay()].slice(0, 3)} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  },
  run = (days: number[], time: string, from: Date, n: number) => {
    const out: string[] = [];
    for (let t = from.getTime(); out.length < n;) out.push(say((t = next({ days, time }, t))));
    return out;
  };
const ZONES = [
  "UTC",
  "Asia/Jerusalem",
  "Europe/Moscow",
  "America/Los_Angeles",
  "Australia/Lord_Howe",
  "Africa/Cairo",
  "Pacific/Kiritimati",
];

describe.each(ZONES)("in %s", (zone) => {
  test("a whole year of days at the same time on the clock, each exactly once", () => {
    in_(zone);
    let t = new Date(2026, 0, 1, 12, 0).getTime();
    for (const d = new Date(2026, 0, 2, 12); d.getFullYear() === 2026; d.setDate(d.getDate() + 1)) {
      t = next({ days: DAILY, time: "08:00" }, t);
      expect(say(t)).toBe(say(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 8, 0).getTime()));
      expect(new Date(t).getHours()).toBe(8);
    }
  });
  test("at every hour of the night a day gives one run and no more, also when the clocks change", () => {
    in_(zone);
    for (const time of ["00:00", "00:30", "01:30", "02:00", "02:30", "03:15", "23:59"]) {
      const seen: string[] = [];
      for (let t = new Date(2026, 0, 1, 0, 0).getTime() - 1, n = 0; n < 365; n++)
        seen.push(say((t = next({ days: DAILY, time }, t))).slice(4, 14));
      expect(new Set(seen).size).toBe(365);
      expect([seen[0], seen.at(-1)]).toEqual(["2026-01-01", "2026-12-31"]);
    }
  });
  test("the end of a month, of February and of a year", () => {
    in_(zone);
    expect(run(DAILY, "09:15", new Date(2026, 11, 30, 10), 3)).toEqual([
      "Thu 2026-12-31 09:15",
      "Fri 2027-01-01 09:15",
      "Sat 2027-01-02 09:15",
    ]);
    expect(run(DAILY, "09:15", new Date(2028, 1, 28, 10), 2)).toEqual(["Tue 2028-02-29 09:15", "Wed 2028-03-01 09:15"]);
    expect(run([1], "09:15", new Date(2026, 3, 28, 10), 2)).toEqual(["Mon 2026-05-04 09:15", "Mon 2026-05-11 09:15"]);
  });
  test("chosen days, today only while the time is still to come", () => {
    in_(zone);
    const mwf = [1, 3, 5];
    expect(run(mwf, "18:00", new Date(2026, 11, 23, 17, 59), 3)).toEqual([
      "Wed 2026-12-23 18:00",
      "Fri 2026-12-25 18:00",
      "Mon 2026-12-28 18:00",
    ]);
    expect(run(mwf, "18:00", new Date(2026, 11, 23, 18, 0), 1)).toEqual(["Fri 2026-12-25 18:00"]);
    expect(run([3], "18:00", new Date(2026, 11, 23, 18, 0), 1)).toEqual(["Wed 2026-12-30 18:00"]);
  });
});
test("a time that is skipped in spring comes later on that day; one that comes twice in autumn counts once", () => {
  in_("America/New_York");
  expect(run(DAILY, "02:30", new Date(2026, 2, 7, 3), 2)).toEqual(["Sun 2026-03-08 03:30", "Mon 2026-03-09 02:30"]);
  const first = next({ days: DAILY, time: "01:30" }, new Date(2026, 9, 31, 12).getTime());
  expect(new Date(first).toISOString()).toBe("2026-11-01T05:30:00.000Z"); // still summer time
  expect(say(next({ days: DAILY, time: "01:30" }, first))).toBe("Mon 2026-11-02 01:30");
  expect(next({ days: DAILY, time: "08:00" }, first) - first).toBe(7.5 * 3600_000); // 08:00 stays 08:00, one hour later than a day's count
  in_("Africa/Cairo"); // the clocks go forward at midnight
  expect(run([5], "00:00", new Date(2026, 3, 20), 2)).toEqual(["Fri 2026-04-24 01:00", "Fri 2026-05-01 00:00"]);
});
test("a rule needs a real time and a day", () => {
  expect(rule({ days: [5, 1, 1, 9, "2"], time: "07:05" })).toEqual({ days: [1, 5], time: "07:05" });
  for (const bad of [
    null,
    {},
    { days: [], time: "08:00" },
    { days: [1] },
    { days: [1], time: "8:00" },
    { days: [1], time: "24:00" },
    { days: [1], time: "08:60" },
    { days: "1", time: "08:00" },
    { days: [1], time: 800 },
  ])
    expect(rule(bad)).toBeNull();
  expect(() => next({ days: [], time: "08:00" }, 0)).toThrow("no next time");
});
test("in words", () => {
  const say = (days: number[], first?: number) => words({ days, time: "08:00" }, first);
  expect(say(DAILY)).toBe("Every day at 08:00");
  expect(say([1])).toBe("Every Monday at 08:00");
  expect(say([1, 2, 3, 4, 5])).toBe("Mon–Fri at 08:00");
  expect(say([0, 1, 2, 3, 4])).toBe("Sun–Thu at 08:00");
  expect(say([0, 5, 6])).toBe("Fri–Sun at 08:00");
  expect(say([0, 6], 1)).toBe("Sat, Sun at 08:00");
  expect(say([0, 2, 4], 1)).toBe("Tue, Thu, Sun at 08:00");
  expect(say([0, 2, 4], 0)).toBe("Sun, Tue, Thu at 08:00");
  expect(workdays("Asia/Jerusalem")).toEqual([0, 1, 2, 3, 4]);
  expect(workdays("Europe/Berlin")).toEqual([1, 2, 3, 4, 5]);
});
