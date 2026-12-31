// Live core + phone + MCP door tests for unified History.md, incremental quiet updates, verified Suggestions,
// consistent personal Claude model selection (never Claude Work for personal history), and institutional MCP isolation.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ask, begin, session } from "./connection-kit.ts";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { call, data, down, home, idle, say, start, th, until } from "./harness.ts";
import { claudeSession } from "./home.ts";
import { NAME, OWNER, PORT, network, pair, phone, said } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";

let pAct: Awaited<ReturnType<typeof phone>>, pView: Awaited<ReturnType<typeof phone>>, px: Proxied, eye: Proxied;
let personalUid = "",
  secondUid = "",
  workUid = "";

const histCalls = () => sorterLog(home).filter((x) => x.text?.startsWith("HISTORY ENTRY REQUEST"));
const suggCalls = () =>
  sorterLog(home).filter((x) => x.text?.startsWith("SUGGESTION REQUEST") || x.text?.startsWith("VERIFICATION RESULTS:"));

beforeAll(async () => {
  sorterOn(home, data);
  network({ BATON_AWAY: "0" });
  const p1 = claudeSession(home, ".claude", th, {
    title: "Solver convergence follow-up",
    ago: 120,
    turns: [
      {
        ask: "Investigate convergence bug and list open TODOs",
        steps: [{ name: "Bash", input: { command: "pytest" }, out: "1 failed" }],
        say: "Found root cause; open follow-up to patch boundary clamp.",
      },
    ],
  });
  const p2 = claudeSession(home, ".claude-secondary", th, {
    title: "Boundary clamp notes",
    ago: 95,
    turns: [
      {
        ask: "Document the boundary clamp behavior",
        say: "Documented the boundary clamp; pending integration with convergence fix.",
      },
    ],
  });
  // Noise session in /private/tmp should be ignored by History
  claudeSession(home, ".claude", "/private/tmp/quota-bench/run", {
    title: "quota benchmark run",
    ago: 80,
    turns: [{ ask: "bench", say: "done" }],
  });
  const h1 = claudeSession(home, ".claude-work", th, {
    title: "Work derivation",
    ago: 70,
    turns: [{ ask: "Derive dispersion relation", say: "Derived the dispersion relation cleanly." }],
  });

  personalUid = `claude-1:${p1}`;
  secondUid = `claude-2:${p2}`;
  workUid = `claude-work:${h1}`;

  await begin({ BATON_HISTORY_TICK: "600000" });
  await call("prefs", { reserve: {} });
  for (const a of ["claude-1", "claude-2", "claude-work"]) await call("caps", { account: a, force: true });
  await call("phonesOn", { on: true });
  const act = await pair("act"),
    view = await pair("view");
  pAct = await phone(act);
  pView = await phone(view);
  px = proxy(PORT, NAME, OWNER, act);
  eye = proxy(PORT, NAME, OWNER, view);
}, 25000);

afterAll(async () => {
  px?.stop();
  eye?.stop();
  await down();
});

describe("unified History & verified Suggestions", () => {
  test("updates History with consistent Sonnet on soonest-expiring personal Claude, writes HISTORY.md, skips /tmp noise", async () => {
    const n0 = histCalls().length;
    const st = await call("historyUpdate");
    expect(st.running).toBe(false);
    expect(st.count).toBeGreaterThanOrEqual(3);
    expect(st.path).toBe(join(data, "HISTORY.md"));
    expect(existsSync(join(data, "HISTORY.md"))).toBe(true);

    const md = readFileSync(join(data, "HISTORY.md"), "utf8");
    expect(md).toContain(personalUid);
    expect(md).toContain(secondUid);
    expect(md).toContain(workUid);
    expect(md).not.toContain("quota benchmark run");

    const calls = histCalls().slice(n0);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const q of calls) {
      // Must always use personal Claude (never claude-work) and consistent model (Sonnet unless the owner chooses Haiku)
      expect(q.dir).toBe(".claude");
      const arg = (flag: string) => q.args[q.args.indexOf(flag) + 1];
      expect(arg("--model")).toBe("sonnet");
      expect(q.args).toContain("--no-session-persistence");
    }
  }, 20000);

  test("incremental refresh passes EXISTING HISTORY ENTRY and only new activity", async () => {
    const u = await start("claude-1", "Start an incremental history test");
    await idle(u);
    const e1 = await call("historyRefreshOne", { uid: u });
    expect(e1?.uid).toBe(u);

    await say(u, "Second turn adding new open TODO");
    await idle(u);
    const n0 = histCalls().length;
    const e2 = await call("historyRefreshOne", { uid: u });
    expect(e2?.uid).toBe(u);
    const q = histCalls().slice(n0).at(-1);
    expect(q.text).toContain("--- EXISTING HISTORY ENTRY");
    expect(q.text).toContain("Second turn adding new open TODO");
  }, 20000);

  test("Suggestions runs 2-turn cached verification on consistent Sonnet and returns Continue + Something new", async () => {
    const n0 = suggCalls().length;
    const res = await call("suggestRun", { scope: "all" });
    expect(res.state).toBe("ok");
    expect(res.by).toContain("Claude 1");
    expect(res.checksRun).toBeGreaterThan(0);
    expect(res.continue.length).toBeGreaterThan(0);
    expect(res.fresh.length).toBeGreaterThan(0);
    expect(res.fresh[0].basedOn.length).toBeGreaterThan(0);

    // Two turns on the EXACT same ephemeral driver PID (warm prompt cache!)
    const calls = suggCalls().slice(n0);
    expect(calls.length).toBe(2);
    expect(calls[0].pid).toBe(calls[1].pid);
    expect(calls[0].dir).toBe(".claude");
    const arg = (flag: string) => calls[0].args[calls[0].args.indexOf(flag) + 1];
    expect(arg("--model")).toBe("sonnet");
    expect(calls[1].text).toContain("VERIFICATION RESULTS:");
    expect(calls[1].text).toContain("FTS(convergence):");
  }, 20000);

  test("a refresh adds to the list: what comes again is refused and asked for anew, and what was deleted does not come back", async () => {
    const one = await call("suggestState"),
      n0 = suggCalls().length,
      asked = () => sorterLog(home).filter((x) => x.text?.startsWith("NOT TAKEN:"));
    const two = await call("suggestRun", { scope: "all" });
    // It is told what there was, says the same again, and is asked for others once.
    expect(suggCalls()[n0].text).toContain("- new | Automate regression check | area: solver | on the list");
    expect(asked().at(-1).text).toContain('"Automate regression check": the same idea as "Automate regression check" (on the list)');
    expect(asked().at(-1).text).toContain("nothing has happened there since");
    expect(two.added).toBe(1);
    expect(two.fresh.map((x: any) => x.title)).toEqual(["Index the scanned letters", "Automate regression check"]);
    expect(two.fresh[0].backed.times).toBe(2);
    expect(two.continue.map((x: any) => x.id)).toEqual(one.continue.map((x: any) => x.id));

    // Deleted, and back again.
    const id = two.fresh[0].id;
    await call("suggestDismiss", { id, how: "dismissed" });
    expect((await call("suggestState")).fresh.length).toBe(1);
    expect((await call("suggestBack", { id })).fresh.map((x: any) => x.id)).toEqual(two.fresh.map((x: any) => x.id));
    await expect(call("suggestBack", { id })).rejects.toThrow("not there any more");
    await call("suggestDismiss", { id, how: "dismissed" });

    const three = await call("suggestRun", { scope: "all" });
    expect(suggCalls().at(-2).text).toContain("- new | Index the scanned letters | area: genealogy | not wanted");
    expect(three.fresh.map((x: any) => x.title)).toEqual(["Print the packing list", "Automate regression check"]);

    // It has nothing else left to say. That is an answer and no fault, and the list stays.
    const four = await call("suggestRun", { scope: "all" });
    expect(four).toMatchObject({ state: "ok", added: 0 });
    expect(four.fresh.length).toBe(2);
  }, 30000);

  test("what is missing is asked for twice at most, and an idea from a covered area is better than an empty place", async () => {
    const u = await start("claude-1", "Look at the HAS_MORE parcels");
    await idle(u);
    await call("historyRefreshOne", { uid: u });
    const asked = () => sorterLog(home).filter((x) => /^(NOT TAKEN|MORE):/.test(x.text || "")),
      n0 = asked().length,
      r = await call("suggestRun", { scope: "all" }),
      l = asked().slice(n0);
    expect(l.length).toBe(2);
    expect(l[0].text).toContain('for "continue" and 3 for "fresh"');
    expect(l[1].text).toContain('for "continue" and 2 for "fresh"');
    expect(l[1].text).toContain("TAKEN, do not repeat them:");
    expect(r.fresh.slice(0, 2).map((x: any) => x.title)).toEqual(["Weigh the parcels", "Plot the residuals by step"]);
  }, 30000);

  test("MCP history tool lets personal agents browse History + file path, while isolating Claude Work from personal entries", async () => {
    const pAgent = await session("claude-2");
    const pOut = await ask(pAgent, "history", { query: "convergence" });
    expect(pOut).toContain(personalUid);
    expect(pOut).toContain("HISTORY.md");

    // Institutional Work agent must NOT see personal sessions or the unified personal HISTORY.md path
    const hAgent = await session("claude-work");
    const hPersonal = await ask(hAgent, "history", { query: "convergence" });
    expect(hPersonal).not.toContain(personalUid);
    expect(hPersonal).not.toContain("HISTORY.md");
    const hOwn = await ask(hAgent, "history", { query: "dispersion" });
    expect(hOwn).toContain(workUid);
    expect(hOwn).not.toContain("HISTORY.md");
  }, 20000);

  test("phone permissions: act phone can run Suggestions/History without Mac path; view phone can read only", async () => {
    const hs = await pView.ask("historyState");
    expect(hs.count).toBeGreaterThan(0);
    expect(hs.path).toBeUndefined(); // Mac data path stripped on phone

    expect(await said(pView.ask("historyUpdate"))).toBe("This phone may only look");
    expect(await said(pView.ask("suggestRun", { scope: "all" }))).toBe("This phone may only look");

    const sg = await pAct.ask("suggestRun", { scope: "all" });
    expect(sg.state).toBe("ok");
    await until(() => pView.got.some((e) => e.t === "suggest" && e.state?.state === "ok"));
    expect((await pView.ask("suggestState")).state).toBe("ok");

    // View phone cannot dismiss; act phone dismisses one suggestion and syncs to all clients
    const firstId = sg.continue[0].id;
    expect(await said(pView.ask("suggestDismiss", { id: firstId }))).toBe("This phone may only look");
    const afterOne = await pAct.ask("suggestDismiss", { id: firstId });
    expect(afterOne.continue.some((x: any) => x.id === firstId)).toBe(false);
    expect((await call("suggestState")).continue.some((x: any) => x.id === firstId)).toBe(false);

    // Dismissing every remaining suggestion returns state to idle
    for (const x of [...afterOne.continue, ...afterOne.fresh]) await call("suggestDismiss", { id: x.id });
    const cleared = await call("suggestState");
    expect(cleared).toMatchObject({ state: "idle", continue: [], fresh: [] });
  }, 20000);

  test("falls back from Claude 1 to Claude 2 on limit and NEVER sends History or Suggestions to Claude Work", async () => {
    writeFileSync(join(home, ".claude/history-limit"), "1");
    const n0 = suggCalls().length;
    const res = await call("suggestRun", { scope: "7d" });
    expect(res.state).toBe("ok");
    expect(res.account).toBe("claude-2");
    const dirs = suggCalls()
      .slice(n0)
      .map((x) => x.dir);
    expect(dirs).toEqual([".claude", ".claude-secondary", ".claude-secondary"]);
    expect(dirs.every((d) => d !== ".claude-work")).toBe(true);

    // If Claude 2 ALSO hits a limit, fails cleanly without touching claude-work.
    writeFileSync(join(home, ".claude-secondary/history-limit"), "1");
    const n1 = suggCalls().length;
    const fail = await call("suggestRun", { scope: "7d" });
    expect(fail.state).toBe("err");
    expect(
      suggCalls()
        .slice(n1)
        .every((x) => x.dir !== ".claude-work"),
    ).toBe(true);

    rmSync(join(home, ".claude/history-limit"), { force: true });
    rmSync(join(home, ".claude-secondary/history-limit"), { force: true });
  }, 20000);
});
