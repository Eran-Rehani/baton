// Live core + phone tests for per-session summaries: Sonnet, the account via byExpiry, fallback, institutional policy isolation,
// mid-run snapshots, cross-provider (ACP) sessions, deduplication, invalidation on new prompts, and phone permissions.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, home, idle, items, say, start, th, until, up } from "./harness.ts";
import { claudeSession } from "./home.ts";
import { NAME, OWNER, PORT, network, pair, phone, said } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";

let pAct: Awaited<ReturnType<typeof phone>>, pView: Awaited<ReturnType<typeof phone>>, px: Proxied, eye: Proxied;
let personalUid = "",
  workUid = "";
const asked = () => sorterLog(home).filter((x) => x.text?.startsWith("SESSION STATE:"));

beforeAll(async () => {
  sorterOn(home, data);
  network({ BATON_AWAY: "0" });
  const pid = claudeSession(home, ".claude", th, {
    title: "Personal session",
    ago: 15,
    turns: [
      {
        ask: "Check the solver convergence",
        steps: [
          { think: "The time step is too large near shock fronts." },
          { name: "Bash", input: { command: "pytest" }, out: "2 failed" },
        ],
        say: "Found two failures near shock fronts.",
      },
    ],
  });
  const hid = claudeSession(home, ".claude-work", th, {
    title: "Work session",
    ago: 12,
    turns: [
      {
        ask: "Review the harbour model",
        steps: [{ think: "Checking the damping terms." }],
        say: "The damping terms look consistent.",
      },
    ],
  });
  personalUid = `claude-1:${pid}`;
  workUid = `claude-work:${hid}`;
  writeFileSync(join(home, "with-sonnet"), "");
  await up();
  await call("prefs", { reserve: {} });
  for (const account of ["claude-1", "claude-2", "claude-work"]) await call("caps", { account, force: true });
  await call("phonesOn", { on: true });
  const act = await pair("act"),
    view = await pair("view");
  pAct = await phone(act);
  pView = await phone(view);
  px = proxy(PORT, NAME, OWNER, act);
  eye = proxy(PORT, NAME, OWNER, view);
}, 20000);

afterAll(async () => {
  px?.stop();
  eye?.stop();
  await down();
});

describe("session summary", () => {
  test("summarizes a session with Sonnet on the soonest-expiring eligible Claude account without touching the transcript", async () => {
    const beforeItems = await items(personalUid);
    const n0 = asked().length;
    const r = await call("recap", { uid: personalUid });
    expect(r).toMatchObject({
      uid: personalUid,
      state: "ok",
      account: "claude-1",
      live: false,
    });
    expect(r.by).toContain("Claude 1");
    expect(r.text).toContain("Check the solver convergence");

    // Verify exact isolated one-shot flags and clean environment.
    const q = asked().at(-1);
    expect(asked().length).toBe(n0 + 1);
    expect(q.dir).toBe(".claude");
    expect(q.cwd).toBe(join(data, "quiet"));
    expect(q.env).toBe("1");
    const arg = (flag: string) => q.args[q.args.indexOf(flag) + 1];
    expect([arg("--model"), arg("--effort"), arg("--tools"), arg("--permission-mode")]).toEqual(["sonnet", "low", "", "manual"]);
    for (const f of ["--no-session-persistence", "--safe-mode", "--strict-mcp-config"]) expect(q.args).toContain(f);
    expect(q.text).toContain("The time step is too large near shock fronts.");

    // Transcript of the session itself is untouched, and open() returns the cached recap.
    const opened = await call("open", { uid: personalUid });
    expect(opened.items).toHaveLength(beforeItems.length);
    expect(opened.recap).toMatchObject({ state: "ok", text: r.text });

    // Clearing hides it.
    await call("recapClear", { uid: personalUid });
    expect((await call("open", { uid: personalUid })).recap).toBeNull();
  });

  test("works on a non-Claude (ACP) session mid-run while waiting on permission without interrupting it", async () => {
    const u = await start("gemini-antigravity", "Limit the time step, with permission", { access: "ask" });
    await until(() => S.get(u)?.pending?.length > 0);
    const r = await call("recap", { uid: u });
    expect(r).toMatchObject({ uid: u, state: "ok", account: "claude-1", live: true });
    expect(r.text).toContain("WAITING FOR USER");
    expect(r.text).toContain("Limit the time step, with permission");
    // The pending permission is still waiting — summarizing did not touch or interrupt the turn.
    expect(S.get(u)?.pending?.length).toBeGreaterThan(0);
    await call("interrupt", { uid: u });
    await idle(u);
  });

  test("deduplicates concurrent clicks and clears the old summary when the user sends a new prompt", async () => {
    const u = await start("claude-1", "recap-slow first check");
    await idle(u);
    const n0 = asked().length;
    const [a, b] = await Promise.all([call("recap", { uid: u }), call("recap", { uid: u })]);
    expect(a.state).toBe("ok");
    expect(b.text).toBe(a.text);
    expect(asked().length).toBe(n0 + 1); // deduplicated to one model call

    // Sending a new user message automatically clears the previous turn's summary.
    await say(u, "Second follow-up");
    expect((await call("open", { uid: u })).recap).toBeNull();
  });

  test("phone permissions: act phone can summarize and clear; view-only phone is refused but can read", async () => {
    await pAct.ask("open", { uid: personalUid });
    await pView.ask("open", { uid: personalUid });
    const r = await pAct.ask("recap", { uid: personalUid });
    expect(r).toMatchObject({ uid: personalUid, state: "ok" });
    await until(() => pView.got.some((e) => e.t === "recap" && e.uid === personalUid && e.recap?.state === "ok"));
    expect((await pView.ask("open", { uid: personalUid })).recap).toMatchObject({ state: "ok", text: r.text });

    // A view-only phone cannot trigger or clear summaries.
    expect(await said(pView.ask("recap", { uid: personalUid }))).toBe("This phone may only look");
    expect(await said(pView.ask("recapClear", { uid: personalUid }))).toBe("This phone may only look");

    // Act phone can clear.
    await pAct.ask("recapClear", { uid: personalUid });
    expect((await call("open", { uid: personalUid })).recap).toBeNull();
  });

  test("falls back on limit, and NEVER sends a personal session to Claude Work", async () => {
    // Make claude-1 hit a limit. In home.ts, claude-work expires sooner (30h) than claude-2 (120h),
    // yet a personal session MUST skip claude-work and fall back to claude-2.
    writeFileSync(join(home, ".claude/recap-limit"), "1");
    const n0 = asked().length;
    const r = await call("recap", { uid: personalUid });
    expect(r).toMatchObject({ state: "ok", account: "claude-2" });
    const dirs = asked()
      .slice(n0)
      .map((x) => x.dir);
    expect(dirs).toEqual([".claude", ".claude-secondary"]);

    // Institutional Work session CAN use claude-work when claude-1 is resting after the limit above.
    const n1 = asked().length;
    const rh = await call("recap", { uid: workUid });
    expect(rh).toMatchObject({ state: "ok", account: "claude-work" });
    expect(asked().at(-1).dir).toBe(".claude-work");
    expect(asked().length).toBe(n1 + 1);

    // If claude-2 ALSO hits a limit, a personal session fails cleanly instead of falling back to claude-work.
    writeFileSync(join(home, ".claude-secondary/recap-limit"), "1");
    const n2 = asked().length;
    const fail = await call("recap", { uid: personalUid });
    expect(fail.state).toBe("err");
    expect(
      asked()
        .slice(n2)
        .every((x) => x.dir !== ".claude-work"),
    ).toBe(true);

    rmSync(join(home, ".claude/recap-limit"), { force: true });
    rmSync(join(home, ".claude-secondary/recap-limit"), { force: true });
  });
});
