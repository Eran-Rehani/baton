// The research lease: who leads, passing it on with the owner's own messages, and that nobody else sends jobs to the cluster.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { S, call, down, events, h, has, home, idle, items, start, th, until, up } from "./harness.ts";
import { it, ui } from "./webkit.ts";

const place = join(th, "research/coordination"),
  ACTIVE = join(place, "ACTIVE.md"),
  record = (uid: string, status = "active") =>
    writeFileSync(
      ACTIVE,
      `# Active research responsibility (lease)\nholder: claude-opus-5.6\ninterface: Claude Code, ${uid.split(":")[0]}, xhigh\naccount: ${uid.split(":")[0]}\nsession: ${uid.split(":")[1]}\nbound: 2026-12-23 13:53 IST\nstatus: ${status}\nsince: 2026-12-23 13:53 IST\nprevious: claude-opus-5.5 (active)\n`,
    ),
  now = async () => (await call("boot")).lease,
  /** The record names this session, and Baton has seen that the change is over. The first is told up to 300 ms before the second. */
  settled = (uid: string) =>
    until(() => {
      const l = events.filter((e) => e.t === "lease").at(-1)?.lease;
      return l?.uid === uid && !l.passing;
    }, 9000),
  shell = async (u: string, cmd: string) => {
    const n = (await items(u)).filter((i) => i.k === "tool").length;
    await call("send", { uid: u, text: `shell ${cmd}` });
    for (let i = 0; i < 300; i++) {
      const l = (await items(u)).filter((x) => x.k === "tool");
      if (l.length > n && l.at(-1).status !== "run") return l.at(-1);
      await Bun.sleep(20);
    }
    throw new Error("no command");
  };
let lead = "",
  other = "";
beforeAll(async () => {
  mkdirSync(place, { recursive: true });
  writeFileSync(ACTIVE, "# nothing yet\n");
  writeFileSync(
    join(place, "JOURNAL.md"),
    "# Journal\n2026-12-22 09:00 | TAKEOVER | claude-opus-5.5 | Claude Code, claude-1 | baseline tag x | research=abc\n2026-12-23 13:53 | MODEL | claude-opus-5.6 | account claude-1, session 8c5c | same session, was claude-opus-5.5\n",
  );
  await up();
  lead = await start("claude-1", "I lead");
  other = await start("claude-2", "I review");
  await has(lead, "You said I lead");
  await has(other, "You said I review");
  record(lead);
  await until(() => events.some((e) => e.t === "lease" && e.lease?.uid === lead));
}, 20000);
afterAll(down);

test("Baton reads the owner's record: who, since when, and what was before", async () => {
  expect(await now()).toMatchObject({
    holder: "claude-opus-5.6",
    account: "claude-1",
    uid: lead,
    active: true,
    since: "2026-12-23 13:53 IST",
  });
  expect((await now()).history.map((x: any) => x.what)).toEqual(["model", "takeover"]);
});

describe("only the lead sends jobs", () => {
  test("others are stopped before the command runs, and told why", async () => {
    expect(await shell(lead, "sbatch run.slurm")).toMatchObject({ status: "ok", out: "ran" });
    const no = await shell(other, "sbatch run.slurm");
    expect(no.status).toBe("err");
    expect(no.out).toContain('Baton has stopped this: "sbatch"');
    expect(no.out).toContain("It is held by Claude 1 (claude-opus-5.6, since 2026-12-23 13:53 IST)");
    for (const c of [
      `ssh -o BatchMode=yes cluster 'bash -lc "scancel 123"'`,
      "cd x && sbatch a.sh",
      "squeue; scontrol hold 5",
      "env A=1 srun -n 2 ./a",
    ])
      expect((await shell(other, c)).status).toBe("err");
  }, 20000);
  test("the folder above the programme counts as well: the real lead works there", async () => {
    const above = await start("claude-2", "above", { cwd: h.wb, confirm: [`trust:${h.wb}`] });
    await has(above, "You said above");
    expect((await shell(above, "sbatch x")).status).toBe("err");
    record(above);
    await until(() => events.filter((e) => e.t === "lease").at(-1)?.lease?.uid === above);
    expect((await shell(above, "sbatch x")).status).toBe("ok");
    expect((await shell(lead, "sbatch x")).status).toBe("err");
    record(lead);
    await until(() => events.filter((e) => e.t === "lease").at(-1)?.lease?.uid === lead);
  }, 20000);
  test("looking is free for all, and other folders are none of its business", async () => {
    for (const c of [
      "squeue -u me",
      "grep -rn sbatch research/ops",
      "cat run.sh | grep 'sbatch '",
      "scontrol show job 5",
      "sacct -j 5",
      "git log --grep sbatch",
    ])
      expect(await shell(other, c)).toMatchObject({ status: "ok" });
    const far = await start("claude-2", "elsewhere", { cwd: join(h.wb, "personal-site") });
    await has(far, "You said elsewhere");
    expect((await shell(far, "sbatch x")).status).toBe("ok");
  }, 20000);
  test("an agent of the lead does not lead, and full access changes nothing", async () => {
    const full = await start("claude-2", "all", { access: "full" });
    await has(full, "You said all");
    expect((await shell(full, "sbatch x")).status).toBe("err");
    await call("send", { uid: lead, text: 'mcp start_agent {"agent":"claude-2","task":"shell sbatch x","name":"Submit"}' });
    const kid = await until(() => [...S.values()].find((s) => s.lead === lead));
    await idle(kid.uid);
    const t = (await items(kid.uid)).find((i) => i.k === "tool");
    expect(t.out).toContain("only the session that holds the research lease");
    await idle(lead);
  }, 20000);
  test("the owner can switch it off", async () => {
    await call("prefs", { leaseGuard: false });
    expect((await shell(other, "sbatch x")).status).toBe("ok");
    await call("prefs", { leaseGuard: true });
  });
});

describe("passing it on", () => {
  test("the lead concludes, the record says so, and only then the next one gets its turn", async () => {
    await call("leasePass", { to: other });
    await until(() => events.some((e) => e.t === "notify" && e.uid === other && e.title === "The research lead has changed"), 9000);
    expect((await items(lead)).filter((i) => i.k === "user").at(-1).text).toStartWith("We are about to switch models.");
    const t = (await items(other)).filter((i) => i.k === "user").at(-1).text;
    expect(t).toStartWith("It is your turn. Catch up with the current research and continue autonomously.");
    expect(t).toContain("account claude-2");
    expect(t).not.toContain("OWNER_APPROVED");
    expect(await now()).toMatchObject({ uid: other, active: true });
    expect((await now()).passing).toBeUndefined();
    expect((await shell(lead, "sbatch x")).status).toBe("err");
    expect((await shell(other, "sbatch x")).status).toBe("ok");
  }, 20000);
  test("a lead that does not hand over is reported; the owner can take over without it, and that is said", async () => {
    writeFileSync(join(th, ".stubborn"), "");
    await call("leasePass", { to: lead });
    await until(() => events.some((e) => e.t === "notify" && e.title === "The research lead has not handed over yet"), 9000);
    expect((await now()).passing.stuck).toBe(true);
    expect((await now()).uid).toBe(other);
    await expect(call("leasePass", { to: lead })).rejects.toThrow("being passed on already");
    await call("leaseStop");
    await call("leasePass", { to: lead, force: true });
    await settled(lead);
    expect((await items(lead)).filter((i) => i.k === "user").at(-1).text).toContain("run takeover.sh with OWNER_APPROVED=1");
    rmSync(join(th, ".stubborn"));
    await idle(lead);
  }, 25000);
  test("released without a successor: free for the next one that needs it, which is told how to claim it", async () => {
    await call("leaseFree", {});
    await until(() => events.filter((e) => e.t === "lease").at(-1)?.lease?.open, 9000);
    expect((await items(lead)).filter((i) => i.k === "user").at(-1).text).toContain("the next session that needs it takes it");
    expect(await now()).toMatchObject({ active: false, open: true });
    await until(() => events.some((e) => e.t === "notify" && e.title === "The research lead is free"));
    // Whoever tries to submit something hears that it may take the lead, and how.
    const no = await shell(other, "sbatch x");
    expect(no.status).toBe("err");
    expect(no.out).toContain("the user has said that the next session that needs it may take it");
    expect(no.out).toContain("research/ops/takeover.sh");
    await call("send", { uid: other, text: "claim the lead" });
    await settled(other);
    expect((await now()).open).toBeUndefined();
    expect((await shell(other, "sbatch x")).status).toBe("ok");
    expect((await shell(lead, "sbatch x")).out).toContain("It is held by Claude 2");
  }, 25000);
  test("at once, for a lead that cannot answer: the owner's own script runs with the owner's word", async () => {
    const script = join(th, "research/ops/handoff.sh");
    mkdirSync(join(th, "research/ops"), { recursive: true });
    writeFileSync(
      script,
      [
        "#!/bin/bash",
        '[ "$OWNER_APPROVED" = 1 ] || { echo "REFUSED"; exit 1; }',
        `env | grep -c ANTHROPIC > "${home}/leaked"`,
        `echo "$1" > "${home}/handoff-by"`,
        `sed -i.was "s/^status: .*/status: released by $1/" "${ACTIVE}"`,
      ].join("\n"),
    );
    await call("leaseFree", { force: true });
    expect(readFileSync(join(home, "handoff-by"), "utf8").trim()).toBe("claude-opus-5.6");
    expect(readFileSync(join(home, "leaked"), "utf8").trim()).toBe("0");
    expect(await now()).toMatchObject({ active: false, open: true });
    // Given to a session, it is no longer open.
    await call("leasePass", { to: lead });
    await settled(lead);
    expect((await now()).open).toBeUndefined();
    // A script that does not do it is reported, and nothing is claimed to be free.
    writeFileSync(script, '#!/bin/bash\necho "WARNING: something is not committed"\nexit 1\n');
    await expect(call("leaseFree", { force: true })).rejects.toThrow("something is not committed");
    expect((await now()).active).toBe(true);
    await idle(lead);
  }, 25000);
  test("not to a reviewer, an agent of another session, or a folder outside", async () => {
    const r = await start("claude-2", "look", { readOnly: true }),
      far = await start("claude-2", "far", { cwd: join(h.wb, "personal-site") });
    await expect(call("leasePass", { to: r })).rejects.toThrow("cannot lead");
    await expect(call("leasePass", { to: far })).rejects.toThrow("does not work in the research programme");
    await expect(call("leasePass", { to: lead })).rejects.toThrow("leads already");
    const kid = [...S.values()].find((s) => s.lead === lead)!;
    await expect(call("leasePass", { to: kid.uid })).rejects.toThrow("cannot lead");
  }, 15000);
  test("Baton itself writes nothing into the owner's record", () => {
    expect(readFileSync(join(place, "JOURNAL.md"), "utf8").split("\n")).toHaveLength(4);
  });
});

it("in the window: a word in every session of the programme, and the sheet that passes it on", async () => {
  const r = await ui(
    `
    const card = await U(() => $$(".now-s section").find((x) => x.textContent.includes("Research lead")));
    R.card = card.textContent;
    baton.command("open", ${JSON.stringify(lead)});
    R.lead = (await U(() => $(".role"))).textContent;
    baton.command("open", ${JSON.stringify(other)});
    await U(() => txt(".role") === "Reviewer");
    R.crownless = $(".role svg").innerHTML !== $(".crown svg").innerHTML; // the crown is the lead's alone
    $(".role").click();
    const sheet = await U(() => $(".sheet"));
    R.chosen = $(".pick .on", sheet).textContent;
    R.says = $$(".quiet", sheet).at(-1).textContent;
    R.may = !B("Pass the lead on", sheet).disabled;
    baton.command("open", ${JSON.stringify(`claude-work:${h.main}`)});
    await U(() => $(".role"));
    R.other = txt(".role");
  `,
    "lease",
  );
  expect(r.card).toContain("I lead");
  expect(r).toMatchObject({ lead: "Lead", may: true, other: "Reviewer", crownless: true });
  expect(r.chosen).toContain("I review");
  expect(r.says).toContain("Baton asks Claude 1 to conclude its work");
}, 30000);

it("in the list: the one that leads has the crown and stands first, for as long as it leads", async () => {
  record(lead);
  await settled(lead);
  await Promise.all([idle(lead), idle(other)]);
  const top = `
    const secs = () => $$(".side .sec").map((x) => [$(".sec-h > [aria-expanded] > span[dir]", x).textContent, $$(".row-s:not(.sub) .rt", x).map((r) => r.textContent)]),
      crowned = () => $$(".side .row-s:has(.crown) .rt").map((x) => x.textContent);`;
  const r = await ui(`${top}
    await U(() => crowned().length);
    R.crown = [...new Set(crowned())];
    R.pinned = secs().find(([t]) => t === "Pinned")?.[1];`);
  expect(r).toEqual({ crown: ["I lead"], pinned: ["I lead"] });
  expect(S.get(lead).pinned).toBe(false); // nothing is stored, so nothing has to be taken back
  record(other);
  await settled(other);
  const n = await ui(`${top}
    await U(() => crowned().includes("I review"));
    R.crown = [...new Set(crowned())];
    R.pinned = secs().find(([t]) => t === "Pinned")?.[1];`);
  expect(n).toEqual({ crown: ["I review"], pinned: ["I review"] });
  record(other, "released by claude-opus-5.6");
  await until(() => events.filter((e) => e.t === "lease").at(-1)?.lease?.active === false);
  const f = await ui(`${top}
    await U(() => $$(".side .row-s").length);
    await W(200);
    R.crown = crowned();
    R.pinned = secs().some(([t]) => t === "Pinned");`);
  expect(f).toEqual({ crown: [], pinned: false });
}, 40000);
