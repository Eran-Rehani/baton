// Claude on the owner's other machines, in the interface: choosing the machine and a folder there, what is missing on it, and a session that
// says where it works. With BATON_SHOTS=<folder> the pictures are kept.
import { afterAll, beforeAll, expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeSsh } from "./fake-ssh.ts";
import { S, call, down, extra, home, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const R = (...p: string[]) => join(home, "remote", ...p);
beforeAll(async () => {
  Object.assign(extra, fakeSsh(home));
  writeFileSync(R(".claude-secondary/who.json"), JSON.stringify({ loggedIn: false }));
  mkdirSync(R("grids"));
  await up();
  await call("machines", { force: true });
}, 20_000);
afterAll(down);
/** Opens the sheet and chooses a machine in it. */
const choose = (name: string) => `
  baton.command("new");
  await U(() => $(".sheet .ag.on"));
  (await U(() => $('.sheet [title="The machine on which the agent works"]'))).click();
  (await U(() => $$(".pop button").find((b) => b.textContent.startsWith(${JSON.stringify(name)})))).click();
  await U(() => $(".sheet .field.path"));
  var agents = () => $$(".sheet .ag").map((b) => b.querySelector("b").textContent);
  await U(() => agents().every((x) => x.startsWith("Claude")));`;

it("the page of a machine says whether Claude Code is there and who is signed in", async () => {
  const r = await ui(
    `
    baton.command("machine", "cluster");
    (await U(() => B("Agents"))).click();
    await U(() => $$(".there .toggle").length === 4);
    R.rows = $$(".there .toggle").map((x) => [x.querySelector("small").textContent, $$("button", x).map((b) => b.textContent.trim())]);
    R.shared = $(".there p").textContent.includes("nothing is changed without your yes");`,
    "machine-agents",
  );
  expect(r).toEqual({
    rows: [
      ["Installed, version 2.9.9", []],
      ["Signed in", []],
      ["Not signed in", ["Sign in …"]],
      ["Signed in", []],
    ],
    shared: true,
  });
}, 30_000);

it("a session on the cluster: only Claude is offered, the folder is one of there, and the session says where it is", async () => {
  const r = await ui(
    `${choose("Cluster")}
    R.agents = agents();
    // An account that is not signed in there: the sheet says so before anything starts, and leads to the page where that is done.
    $$(".sheet .ag").find((b) => b.textContent.includes("Claude 2")).click();
    await U(() => txt(".sheet .limit").includes("not signed in there yet"));
    B("Set up", $(".sheet .limit")).click();
    await U(() => txt(".sheet h2") === "Agents on Cluster" && $$(".sheet .there .toggle").length === 4);
    $('.sheet [title="Close"]').click();
    await U(() => !$(".sheet"));
    ${choose("Cluster")}
    $$(".sheet .ag").find((b) => b.textContent.includes("Claude Work")).click();
    await U(() => !$(".sheet .limit"));
    V($(".sheet textarea"), "Check the grids of the last scan");
    V($(".sheet .field.path"), ${JSON.stringify(R("grids"))});
    await W(100);
    B("Start", $(".sheet")).click();
    // The machine asks nothing, but nobody has worked in this folder yet: that is the owner's question.
    const more = await U(() => (!$(".sheet") ? "none" : $$(".sheet").length === 2 && B("Continue")));
    if (more !== "none") {
      R.asked = $$(".sheet h2").at(-1).textContent;
      more.click();
    }
    await U(() => !$(".sheet") && txt(".ttl h1").startsWith("Check the grids"));
    await U(() => $(".say"));
    R.where = txt(".place").trim();
    R.level = txt('.comp .chip[title="What it may do without asking"]').trim();`,
    "session-there",
  );
  expect(r).toMatchObject({ agents: ["Claude 1", "Claude 2", "Claude Work"], where: "Cluster ·", level: "Ask" });
  const s = (await until(() => [...S.values()].find((x: any) => x.title.startsWith("Check the grids")))) as any;
  expect(s).toMatchObject({ place: "cluster", cwd: R("grids"), account: "claude-work", access: "ask" });
}, 40_000);

it("a closed folder is refused in the sheet, which stays open with everything in it", async () => {
  const r = await ui(
    `${choose("Cluster")}
    $$(".sheet .ag").find((b) => b.textContent.includes("Claude Work")).click();
    V($(".sheet textarea"), "Look at the results");
    V($(".sheet .field.path"), ${JSON.stringify(R("sealed-runs/out"))});
    await W(100);
    B("Start", $(".sheet")).click();
    R.said = (await U(() => $(".toast"))).textContent;
    R.kept = [$$(".sheet").length, $(".sheet textarea").value];`,
    "closed-there",
  );
  expect(r.said).toMatch(/stay closed|stays closed/);
  expect(r.kept).toEqual([1, "Look at the results"]);
}, 30_000);
