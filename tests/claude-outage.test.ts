// Outage handling for Claude oneshots (Ideas update/sort/suggest, Recap, History) and silent TCP hangs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sorterLog, sorterOn } from "./fake-sorter.ts";
import { S, call, data, down, extra, has, home, idle, th, until, up } from "./harness.ts";

let probe: ReturnType<typeof Bun.serve> | null = null;
let blackhole: { stop(force?: boolean): void } | null = null;
let blackholeSockets: any[] = [];
let probePort = 0;

function startProbe() {
  stopProbe();
  probe = Bun.serve({
    port: probePort,
    hostname: "127.0.0.1",
    fetch: () => new Response("", { status: 404 }),
  });
  probePort = probe.port!;
}
function stopProbe() {
  if (probe) {
    probe.stop(true);
    probe = null;
  }
  for (const s of blackholeSockets) {
    try {
      s.end();
    } catch {}
  }
  blackholeSockets = [];
  if (blackhole) {
    blackhole.stop(true);
    blackhole = null;
  }
}
function startBlackhole() {
  stopProbe();
  blackhole = Bun.listen({
    hostname: "127.0.0.1",
    port: probePort,
    socket: {
      open(s) {
        blackholeSockets.push(s);
      },
      data() {},
    },
  });
}

const asked = () => sorterLog(home).filter((x) => x.text),
  no = (p: Promise<any>) =>
    p.then(
      () => "allowed",
      (e) => e,
    ),
  allIdeas = () => call("ideas"),
  soon = async <T>(f: () => Promise<T>, ms = 6000): Promise<NonNullable<T>> => {
    for (const t = Date.now(); ;) {
      const v = await f();
      if (v) return v as any;
      if (Date.now() - t > ms) throw new Error("timeout");
      await Bun.sleep(25);
    }
  };

beforeAll(async () => {
  startProbe();
  sorterOn(home, data, ["openai-plus"]);
  const f = join(home, "Library/Application Support/AIQuotaBar/openai-rate-limits.json"),
    q = JSON.parse(readFileSync(f, "utf8"));
  writeFileSync(f, JSON.stringify({ ...q, secondary: { ...q.secondary, usedPercent: 40 } }));
  Object.assign(extra, {
    BATON_IDEAS_WAIT: "120",
    BATON_ONESHOT_TIME: "8000",
    BATON_CLAUDE_PROBE: `http://127.0.0.1:${probePort}/`,
    BATON_CLAUDE_PROBE_MS: "300",
    BATON_CLAUDE_PROBE_TTL_MS: "0",
    BATON_CLAUDE_SILENCE_MS: "200",
  });
  await up();
  await call("prefs", { reserve: {} });
  await call("account", { id: "openai-plus", set: { enabled: false } });
  for (const account of ["claude-1", "claude-2", "openai-plus"]) await call("caps", { account, force: true });
}, 20000);

afterAll(async () => {
  stopProbe();
  await down();
});

describe("Claude outage handling in Ideas, Recap, and History", () => {
  test("Update the entry fails fast with Couldn’t reach Claude on refused and blackholed routes", async () => {
    await call("ideaPour", { text: "Outage check idea" });
    const entry = await soon(async () => (await allIdeas()).list.find((i: any) => i.title === "Outage check idea"));
    const chat = (await call("ideaTalk", { id: entry.id, account: "claude-1" })) as string;
    await idle(chat);
    await call("send", { uid: chat, text: "Keep it simple." });
    await has(chat, "You said Keep it simple.");

    // 1. Connection refused
    stopProbe();
    const nBefore = asked().length;
    const t0 = Date.now();
    const err1 = await no(call("ideaRewrite", { id: entry.id }));
    expect(err1.message).toContain("Couldn’t reach Claude");
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(asked().length).toBe(nBefore); // did not even spawn a doomed Claude subprocess
    expect((await allIdeas()).list.find((i: any) => i.id === entry.id).busy).toBeUndefined();

    // 2. Silent blackhole (accepts TCP, sends nothing — simulates dropped SYN/packets)
    startBlackhole();
    const t1 = Date.now();
    const err2 = await no(call("ideaRewrite", { id: entry.id }));
    expect(err2.message).toContain("Couldn’t reach Claude");
    expect(Date.now() - t1).toBeLessThan(3000);
    expect((await allIdeas()).list.find((i: any) => i.id === entry.id).busy).toBeUndefined();

    // 3. Recovery: works immediately once reachable again
    startProbe();
    await call("ideaRewrite", { id: entry.id });
    const updated = (await allIdeas()).list.find((i: any) => i.id === entry.id);
    expect(updated.rewrite?.title).toBe("Outage check idea, thought through");
  });

  test("Pouring an idea and Suggest model skip other Claude seats and fall back to Codex when automatic", async () => {
    await call("account", { id: "openai-plus", set: { enabled: true } });
    await call("caps", { account: "openai-plus", force: true });
    stopProbe();
    const before = sorterLog(home).length;
    await call("ideaPour", { text: "Fallback while Claude is down" });
    const created = await soon(async () => (await allIdeas()).list.find((i: any) => i.title === "Fallback while Claude is down"));
    expect(created.title).toBe("Fallback while Claude is down");
    const calls = sorterLog(home).slice(before);
    expect(calls.some((c) => c.kind === "codex" && c.m === "turn/start")).toBe(true);
    expect(calls.some((c) => c.kind === "claude")).toBe(false);

    // Suggest model also falls back to Codex without hanging.
    await call("ideaSetup", { id: created.id });
    expect((await allIdeas()).list.find((i: any) => i.id === created.id).setup).toContain("Fallback while Claude is down");
    await call("account", { id: "openai-plus", set: { enabled: false } });

    // With only Claude enabled, Suggest model fails fast with Couldn’t reach Claude.
    const t0 = Date.now();
    const err = await no(call("ideaSetup", { id: created.id }));
    expect(err.message).toContain("Couldn’t reach Claude");
    expect(Date.now() - t0).toBeLessThan(3000);
    startProbe();
  });

  test("Recap and History stop immediately on a Claude outage instead of retrying every Claude seat", async () => {
    const uid = (await call("start", { account: "claude-1", cwd: th, prompt: "Check outage sweep" })) as string;
    await has(uid, "You said Check outage sweep");
    stopProbe();
    const before = asked().length;

    const t0 = Date.now();
    const recap = await call("recap", { uid });
    expect(recap.state).toBe("err");
    expect(recap.error).toContain("Couldn’t reach Claude");
    expect(Date.now() - t0).toBeLessThan(3000);

    const t1 = Date.now();
    const hist = await call("historyUpdate", {});
    expect(hist.running).toBe(false);
    expect(hist.error).toContain("Couldn’t reach Claude");
    expect(Date.now() - t1).toBeLessThan(3000);

    const t2 = Date.now();
    const sug = await call("suggestRun", { scope: "7d" });
    expect(sug.state).toBe("err");
    expect(sug.error).toContain("Couldn’t reach Claude");
    expect(Date.now() - t2).toBeLessThan(3000);
    expect(asked().length).toBe(before); // zero doomed Claude spawns across either claude-1 or claude-2
    startProbe();
  });

  test("mid-request network drop fails a slow Claude oneshot fast instead of waiting for the full timeout", async () => {
    startProbe();
    await call("ideaPour", { text: "Mid-request drop test" });
    const entry = await soon(async () => (await allIdeas()).list.find((i: any) => i.title === "Mid-request drop test"));
    const chat = (await call("ideaTalk", { id: entry.id, account: "claude-1" })) as string;
    await idle(chat);
    await call("send", { uid: chat, text: "slow mid-drop trigger" });
    await has(chat, "You said slow mid-drop trigger");

    // Probe is up when rewrite starts, then drops while the slow fake-sorter is mid-reply (350ms > 200ms silence wait).
    const p = no(call("ideaRewrite", { id: entry.id }));
    await Bun.sleep(60);
    stopProbe();
    const t0 = Date.now();
    const err = await p;
    expect(err.message).toContain("Couldn’t reach Claude");
    expect(Date.now() - t0).toBeLessThan(3000);
    startProbe();
  });
});
