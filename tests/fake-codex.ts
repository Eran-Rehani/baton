// A scripted `codex app-server`. No model, no network; the text of a message decides what happens.
// "limits85": reports that 85 % of the 5-hour window are used · "long": works until it is interrupted.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { useDoor } from "./use-door.ts";

const HOME = process.env.HOME!;
/** Turns the Codex account of a synthetic home on, with this script as its program. Call before the core starts. */
export function codexOn(home: string, data: string) {
  const bin = join(home, "fake-codex"),
    file = join(data, "accounts.json");
  writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} run ${JSON.stringify(import.meta.path)}\n`, { mode: 0o755 });
  const l = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify(l.map((a: any) => (a.id === "openai-plus" ? { id: a.id, enabled: true, bin } : a))));
}
/** What the program was asked to do. */
export const codexLog = (home: string) => (existsSync(join(home, "codex.log")) ? readFileSync(join(home, "codex.log"), "utf8") : "");

if (import.meta.main) {
  const log = (s: string) => appendFileSync(join(HOME, "codex.log"), s + "\n"),
    out = (o: any) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n"),
    note = (method: string, params: any) => out({ method, params }),
    stop = new Set<string>(),
    steered = new Set<string>(),
    /** Earlier conversations, when a test has written some down. */ earlier = join(HOME, "codex-threads.json"),
    threads = new Map<string, any>((existsSync(earlier) ? JSON.parse(readFileSync(earlier, "utf8")) : []).map((t: any) => [t.id, t])),
    doors = new Map<string, any>(),
    past = new Map<string, any[]>(),
    secs = () => Math.floor(Date.now() / 1000);
  // Which keys it was started with, by name (tests/own-key.test.ts).
  writeFileSync(join(HOME, "codex-env.json"), JSON.stringify(Object.keys(process.env).filter((k) => /API_KEY/.test(k))));
  let n = 0;
  const limits = (five: number, id = "codex") => ({
    limitId: id,
    primary: { usedPercent: five, windowDurationMins: 300, resetsAt: secs() + 7200 },
    secondary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: secs() + 200_000 },
    planType: "plus",
    rateLimitReachedType: null,
  });
  const turn = async (threadId: string, turnId: string, text: string) => {
    const done = (status: string) => note("turn/completed", { threadId, turn: { id: turnId, items: [], status, error: null } });
    note("turn/started", { threadId, turn: { id: turnId, items: [], status: "inProgress", error: null } });
    const m = text.match(/limits(\d+)/),
      id = "item_" + ++n;
    if (m) {
      note("account/rateLimits/updated", { rateLimits: limits(1, "some-other-model") });
      note("account/rateLimits/updated", { rateLimits: limits(+m[1]) });
    }
    const hold = text.match(/^hold (\d+)/);
    if (hold) {
      note("thread/tokenUsage/updated", { threadId, tokenUsage: { last: { totalTokens: +hold[1] }, modelContextWindow: 200_000 } });
    }
    for (let i = 0; i < (/(?:long|steerable)/.test(text) ? 400 : 2); i++) {
      if (stop.delete(turnId)) {
        log(`interrupted ${turnId}`);
        return done("interrupted");
      }
      if (/steerable/.test(text) && steered.delete(threadId)) {
        note("item/completed", { threadId, turnId, item: { type: "agentMessage", id, text: "Codex wrapped up cleanly" } });
        log(`wrapped ${turnId}`);
        return done("completed");
      }
      await Bun.sleep(15);
    }
    const d = doors.get(threadId),
      said = text.startsWith("mcp ")
        ? d
          ? await useDoor(d.url, d.http_headers.Authorization, text.replace("mcp ", "mcp old "))
          : "no connections"
        : "You said " + text;
    note("item/completed", { threadId, turnId, item: { type: "agentMessage", id, text: said } });
    log(`completed ${turnId} ${text}`);
    done("completed");
  };
  let buf = "";
  for await (const c of Bun.stdin.stream() as any) {
    buf += new TextDecoder().decode(c);
    for (let i; (i = buf.indexOf("\n")) >= 0;) {
      const m = JSON.parse(buf.slice(0, i)),
        p = m.params || {};
      buf = buf.slice(i + 1);
      if (!m.method || m.id === undefined) continue;
      let r: any = {};
      if (m.method === "thread/list") r = { data: [...threads.values()], nextCursor: null };
      else if (/^thread\/(start|resume|fork)$/.test(m.method)) {
        const id = m.method === "thread/resume" ? p.threadId : crypto.randomUUID();
        if (m.method === "thread/fork") {
          const l = past.get(p.threadId) || [];
          log(`fork ${p.threadId} through ${p.lastTurnId ?? "all"}`);
          past.set(id, p.lastTurnId ? l.slice(0, l.findIndex((t) => t.id === p.lastTurnId) + 1) : l.slice());
        }
        log(`rights ${id} ${p.sandbox} ${p.approvalPolicy} ${p.approvalsReviewer}`);
        doors.set(id, p.config?.["mcp_servers.baton"]);
        threads.set(id, { id, cwd: p.cwd, name: null, preview: "", createdAt: secs(), updatedAt: secs(), source: "appServer", path: null });
        r = { thread: threads.get(id), model: p.model || "gpt-6-codex", cwd: p.cwd, reasoningEffort: "medium" };
      } else if (m.method === "turn/start") {
        const text = p.input.map((x: any) => x.text || "").join(""),
          id = "turn_" + ++n,
          slow = join(HOME, "slow-turn-start");
        past.set(p.threadId, [
          ...(past.get(p.threadId) || []),
          {
            id,
            startedAt: secs(),
            items: [
              { type: "userMessage", id: "u" + id, clientId: p.clientUserMessageId, content: [{ type: "text", text }] },
              { type: "agentMessage", id: "a" + id, text: "You said " + text },
            ],
          },
        ]);
        // the answer that names the turn may take a while
        setTimeout(
          () => {
            out({ id: m.id, result: { turn: { id, items: [], status: "inProgress", error: null } } });
            turn(p.threadId, id, text);
          },
          existsSync(slow) ? Number(readFileSync(slow, "utf8")) : 0,
        );
        continue;
      } else if (m.method === "thread/revert") {
        const l = past.get(p.threadId) || [],
          idx = l.findIndex((t) => t.id === p.beforeTurnId),
          t = threads.get(p.threadId);
        log(`revert ${p.threadId} before ${p.beforeTurnId}`);
        if (!t || idx < 0) {
          out({ id: m.id, error: { code: -32600, message: `turn not found: ${p.beforeTurnId}` } });
          continue;
        }
        past.set(p.threadId, l.slice(0, idx));
        note("thread/reverted", { threadId: p.threadId });
        r = { thread: { ...t, turns: [] }, turnsBackwardsCursor: null, itemsBackwardsCursor: null };
      } else if (m.method === "thread/delete") {
        const t = threads.get(p.threadId);
        log(`delete ${p.threadId}`);
        // The words of the real program (0.177).
        if (!t) {
          out({ id: m.id, error: { code: -32600, message: `no rollout found for thread id ${p.threadId}` } });
          continue;
        }
        if (existsSync(join(HOME, "codex-refuses"))) {
          out({ id: m.id, error: { code: -32600, message: "the thread is in use" } });
          continue;
        }
        threads.delete(p.threadId);
        if (t.path) rmSync(t.path, { force: true });
      } else if (m.method === "turn/interrupt") stop.add(p.turnId);
      else if (m.method === "turn/steer") {
        const text = (p.input || []).map((x: any) => x.text || "").join("");
        log(`steered ${p.threadId} ${text.slice(0, 60)}`);
        if (/\[Baton: preparing for sleep\]/.test(text)) steered.add(p.threadId);
      } else if (m.method === "thread/compact/start") {
        const turnId = "cmp_" + ++n;
        out({ id: m.id, result: {} });
        setTimeout(() => {
          note("turn/started", { threadId: p.threadId, turn: { id: turnId, items: [], status: "inProgress", error: null } });
          note("item/completed", { threadId: p.threadId, turnId, item: { type: "contextCompaction", id: "item_" + ++n } });
          note("thread/tokenUsage/updated", {
            threadId: p.threadId,
            tokenUsage: { last: { totalTokens: 35_000 }, modelContextWindow: 200_000 },
          });
          log(`compacted ${p.threadId}`);
          note("turn/completed", { threadId: p.threadId, turn: { id: turnId, items: [], status: "completed", error: null } });
        }, 40);
        continue;
      } else if (m.method === "thread/turns/list")
        r = { data: p.itemsView && existsSync(join(HOME, "codex-history")) ? past.get(p.threadId) || [] : [], nextCursor: null };
      else if (m.method === "model/list")
        r = { data: [{ id: "gpt-6-codex", displayName: "GPT-6 Codex", isDefault: true, supportedReasoningEfforts: [] }] };
      else if (m.method === "account/rateLimits/read") r = { rateLimits: limits(1) };
      else if (m.method === "command/exec") {
        // Where Ubuntu keeps its sandbox from starting, no command begins. The words of the real program (0.180).
        const no = existsSync(join(HOME, "codex-no-sandbox"));
        log(`exec ${p.command.join(" ")} ${p.sandboxPolicy?.type}`);
        r = { exitCode: no ? 1 : 0, stdout: "", stderr: no ? "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted\n" : "" };
      }
      out({ id: m.id, result: r });
    }
  }
}
