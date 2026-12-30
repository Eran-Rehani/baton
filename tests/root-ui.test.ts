// Where a new session begins: in the usual folder, unless something leads it elsewhere; and what is said when that place is gone.
import { afterAll, beforeAll, expect } from "bun:test";
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { S, call, down, h, home, idle, start, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const gone = join(home, "workspace/projects/gone-by-now");
let lost = "";
beforeAll(async () => {
  await up();
  await call("prefs", { reserve: {} });
  for (const a of ["claude-1", "claude-2"]) await call("caps", { account: a, force: true });
  mkdirSync(gone, { recursive: true });
  lost = await start("claude-1", "work that loses its folder", { cwd: gone, confirm: [`trust:${gone}`] });
  await idle(lost);
  await idle(await start("claude-1", "the latest work, elsewhere"));
  renameSync(gone, gone + "-moved");
}, 30000);
afterAll(down);

const link = (dir: string) => `baton.command("link", "baton://new?prompt=hello&dir=" + encodeURIComponent(${JSON.stringify(dir)}));`;
it("begins in the usual folder and not in that of the latest session; what leads elsewhere is followed", async () => {
  const r = await ui(`
    baton.command("new");
    R.title = await U(() => $(".sheet .chip.big")?.title);
    $(".sheet .chip.big").click();
    R.first = (await U(() => $$(".folders .pop button").length && $$(".folders .pop button")))[0].textContent;
  `);
  expect(r.title).toBe("~/workspace");
  expect(r.first).toContain("workspace");
  const l = await ui(`
    ${link(join(h.wb, "report"))}
    R.led = await U(() => $(".sheet .chip.big")?.title);
    R.said = !!$(".sheet .lost");
  `);
  expect(l).toMatchObject({ led: "~/workspace/report", said: false });
}, 40000);
it("a folder that is gone: the usual one, and the sheet says so", async () => {
  const r = await ui(`
    ${link(gone)}
    R.said = await U(() => txt(".sheet .lost"));
    R.title = $(".sheet .chip.big").title;
  `);
  expect(r.title).toBe("~/workspace");
  expect(r.said).toContain("gone-by-now no longer exists");
  expect(r.said).toContain("Starts in ~/workspace instead");
}, 30000);
it("a hand-off whose folder is gone goes on in the usual one only after that was said", async () => {
  expect(await call("handoffSeat", { uid: lost })).toEqual({ cwd: h.wb, lost: gone });
  const go = (x: any = {}) => call("handoff", { uid: lost, account: "claude-2", mode: "brief", confirm: [`trust:${h.wb}`], ...x });
  await expect(go()).rejects.toThrow("no longer exists");
  const nu = await go({ root: true });
  await idle(nu);
  expect(S.get(nu).cwd).toBe(h.wb);
  const r = await ui(`
    baton.command("open", ${JSON.stringify(lost)});
    await U(() => $(".ses"));
    baton.command("palette");
    V(await U(() => $(".pal-i input")), "Hand off");
    await U(() => txt(".pal-l .on b") === "Hand off");
    K($(".pal-i input"), "Enter");
    R.said = await U(() => txt(".sheet .lost"));
  `);
  expect(r.said).toContain("The new session starts in ~/workspace instead");
}, 40000);
