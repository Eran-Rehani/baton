// What was in use on a machine: what an answer says about it, the hour that is kept, and how this Mac looks at itself.
import { expect, test } from "bun:test";
import { inPercent } from "../core/machines/types.ts";
import { inUse, keep, load, past, self } from "../core/machines/use.ts";

const MIN = 60_000,
  GB = 2 ** 30,
  now = Date.now(),
  at = (minutes: number, cpu: number) => ({ at: now - minutes * MIN, cpu: { load: cpu, cores: 8 } });

test("an answer becomes percents, and what it does not say stays unknown", () => {
  expect(
    inPercent({
      at: 5,
      cpu: { load: 0.314, cores: 8 },
      mem: { used: 8 * GB, total: 32 * GB },
      gpus: [{ name: "One", load: 87, used: 9100, total: 12288 }, { name: "Two" }],
    }),
  ).toEqual([5, 31.4, 25, 87, 74.1]);
  expect(inPercent({ at: 5, gpus: [{ name: "One", load: 0 }] })).toEqual([5, null, null, 0, null]);
  // More than all of it is all of it, and a total of nothing says nothing.
  expect(inPercent({ at: 5, cpu: { load: 1.7, cores: 8 }, mem: { used: 3, total: 0 } })).toEqual([5, 100, null, null, null]);
});
test("an hour is kept, in the order of time, and what says nothing is not", () => {
  keep("a", at(75, 0.1));
  keep("a", at(50, 0.2));
  keep("a", { at: now - 40 * MIN });
  keep("a", at(2, 0.3));
  keep("a", at(0, 0.4));
  expect(past("a").map((x) => x[1])).toEqual([20, 30, 40]);
  // The same answer again is still one answer.
  keep("a", at(0, 0.4));
  expect(past("a")).toHaveLength(3);
  expect(past("b")).toEqual([]);
});
test("memory in use is that of programs, of the system, and what is compressed", () => {
  const said = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               26001.
Pages active:                            229333.
Pages wired down:                        200000.
Pages purgeable:                          27754.
Anonymous pages:                         300000.
Pages stored in compressor:              900000.
Pages occupied by compressor:            100000.`;
  expect(inUse(said)).toBe(600_000 * 16384);
  expect(inUse("")).toBe(0);
});
test("this Mac tells how busy it was since it was asked last, and looks at itself once a minute", async () => {
  load();
  await Bun.sleep(1300); // its counters go on in steps of about a second
  const busy = load();
  expect(busy === undefined || (busy >= 0 && busy <= 1)).toBe(true);
  await self("mac");
  await self("mac");
  const l = past("mac");
  expect(l).toHaveLength(1);
  expect(l[0][2]).toBeGreaterThan(5);
  expect(l[0][2]).toBeLessThanOrEqual(100);
});
