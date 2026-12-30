#!/usr/bin/env bun
// A scripted Claude Code CLI: stream-json control protocol plus a transcript file, like the real one. No model, no network.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { useDoor } from "./use-door.ts";
const a = process.argv.slice(2),
  opt = (n: string) => {
    const i = a.indexOf(n);
    return i < 0 ? undefined : a[i + 1];
  },
  dir = process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME!, ".claude"),
  out = (o: any) => process.stdout.write(JSON.stringify(o) + "\n");
if (a[0] === "--version") {
  console.log("2.9.9 (Claude Code)");
  process.exit(0);
}
if (a[0] === "auth" && a[1] === "status") {
  // Who is signed in: by itself the same person in the profile of the same name, on every machine.
  const who = join(dir, "who.json");
  console.log(
    existsSync(who) ? readFileSync(who, "utf8") : JSON.stringify({ loggedIn: true, email: basename(dir) + "@example.org", orgId: "o" }),
  );
  process.exit(0);
}
/** Which places this process can write to, for tests/claude-fence.test.ts, which asks for it with a file. */
const tried = existsSync(join(homedir(), "try-writing"))
  ? Object.fromEntries(
      Object.entries({ project: process.cwd(), home: homedir(), profile: dir, tmp: tmpdir() }).map(([k, d]) => {
        try {
          writeFileSync(join(d, ".fence-test"), "x");
          rmSync(join(d, ".fence-test"));
          return [k, true];
        } catch {
          return [k, false];
        }
      }),
    )
  : undefined;
const probe = a.includes("--no-session-persistence");
if (!probe || process.env.BATON_TEST_LOG_ARGS)
  writeFileSync(
    join(dir, probe ? "last-private.json" : "last-run.json"),
    JSON.stringify({
      args: a,
      env: Object.keys(process.env).filter((k) => /ANTHROPIC|CLAUDE|API_KEY|BATON|TELEMETRY|ERROR_REPORTING|AUTOUPDATER/.test(k)),
      config: process.env.CLAUDE_CONFIG_DIR || null,
      pid: process.pid,
      tried,
    }),
  );
const doors = opt("--mcp-config") ? JSON.parse(readFileSync(opt("--mcp-config")!, "utf8")).mcpServers : null; // read once, at the start
if (doors) writeFileSync(join(dir, "key.txt"), doors.baton.headers.Authorization.slice(7)); // for the tests of the door
const resume = opt("--resume"),
  fork = a.includes("--fork-session"),
  at = opt("--resume-session-at"),
  id = fork || !resume ? opt("--session-id") || crypto.randomUUID() : resume,
  slug = join(dir, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-")),
  file = join(slug, id + ".jsonl");
if (!probe) mkdirSync(slug, { recursive: true });
/** Like the real one: the copy is stored with the first message, not before. */
let kept = "";
if (resume && fork)
  for (const d of readdirSync(join(dir, "projects"))) {
    const f = join(dir, "projects", d, resume + ".jsonl");
    if (existsSync(f)) {
      // --resume-session-at: up to and including this message.
      const l = readFileSync(f, "utf8").trimEnd().split("\n"),
        n = at ? l.findIndex((x) => JSON.parse(x).uuid === at) : l.length - 1;
      if (n < 0) {
        process.stderr.write("No message found with message.uuid of: " + at);
        process.exit(1);
      }
      kept = l.slice(0, n + 1).join("\n") + "\n";
    }
  }
if (resume && !fork && !existsSync(file)) {
  process.stderr.write("No conversation found with session ID: " + resume);
  process.exit(1);
}
if (resume && !fork && at) {
  const l = readFileSync(file, "utf8").trimEnd().split("\n");
  if (!l.some((x) => x && JSON.parse(x).uuid === at)) {
    process.stderr.write("No message found with message.uuid of: " + at);
    process.exit(1);
  }
}
const slow = (n: string) => !probe && existsSync(join(process.cwd(), "." + n)),
  mark = (w: string) => {
    if (!probe) appendFileSync(join(dir, "starts.log"), `${w} ${id} ${process.pid}\n`);
  };
mark("start");
/** Every record names the one before it. In-place --resume-session-at branches off `at` inside the same file. */
let prev: string | null = null;
if (resume && !fork && at) prev = at;
else for (const l of (kept || (existsSync(file) ? readFileSync(file, "utf8") : "")).split("\n")) if (l) prev = JSON.parse(l).uuid || prev;
if (!probe && existsSync(join(process.env.HOME!, "fail-start"))) {
  process.stderr.write("This agent does not start");
  process.exit(1);
}
let mode = opt("--permission-mode") || "default",
  n = 0,
  always = false,
  stop = false,
  steered = false,
  flaky = 0,
  hooks: any = null;
/** Background commands, and what ends them. */
const ends = new Map<string, () => void>();
const ACTIVE = join(process.cwd(), "research/coordination/ACTIVE.md");
/** Without a model on the command line, the settings of the project decide, as with the real one. */
const chosen = join(process.cwd(), ".claude/settings.json");
let model: string =
  opt("--model") === "claude-opus-5"
    ? "claude-opus-5"
    : (!opt("--model") && existsSync(chosen) && JSON.parse(readFileSync(chosen, "utf8")).model) || "claude-opus-5-6";
const rec = (o: any) => {
    if (probe) return;
    if (kept) writeFileSync(file, kept);
    kept = "";
    const parentUuid = prev;
    prev = o.uuid || prev;
    appendFileSync(
      file,
      JSON.stringify({
        parentUuid,
        sessionId: id,
        cwd: process.cwd(),
        timestamp: new Date().toISOString(),
        entrypoint: "sdk-cli",
        isSidechain: false,
        ...o,
      }) + "\n",
    );
  },
  waits = new Map<string, (v: any) => void>(),
  U = { input_tokens: 5, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10 };
/**
 * What the provider would count. "hold 888000" makes this conversation as long as that; then every step reads all of it, from the cache while
 * that lives and at the full price after it. Written down in meter.jsonl of the home folder, if a test has put one there.
 */
const METER = join(process.env.HOME!, "meter.jsonl"),
  meter = (o: any) => existsSync(METER) && !probe && appendFileSync(METER, JSON.stringify({ at: Date.now(), id, ...o }) + "\n"),
  ttl = (() => {
    const f = join(process.env.HOME!, "ttl.json");
    return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { main: 3600_000, helper: 300_000 };
  })();
let ctx = 0,
  lastAt = 0,
  win = Number(process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW) || 0,
  first = !resume;
for (const l of (kept || (existsSync(file) ? readFileSync(file, "utf8") : "")).split("\n")) {
  if (!l.includes('"usage"') && !l.includes("compact_boundary")) continue;
  const r = JSON.parse(l),
    u = r.message?.usage,
    n = u ? u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens : 60_000;
  if (n > 5000) ctx = n;
  lastAt = Date.parse(r.timestamp);
}
const cold = () => Date.now() - lastAt > ttl.main;
function count() {
  if (!ctx) {
    if (first) meter({ kind: "new", wrote: 25_000, read: 0 });
    first = false;
    return U;
  }
  squeeze();
  const c = cold();
  lastAt = Date.now();
  meter({ kind: "main", wrote: c ? ctx : 10, read: c ? 0 : ctx });
  const w = c ? ctx : 10;
  return {
    input_tokens: 5,
    output_tokens: 20,
    cache_read_input_tokens: c ? 0 : ctx,
    cache_creation_input_tokens: w,
    cache_creation: { ephemeral_1h_input_tokens: w, ephemeral_5m_input_tokens: 0 },
  };
}
/** Helpers of this session: their files, and which of them work now. */
const subs = join(slug, id, "subagents"),
  helpers = new Map<string, { tokens: number; at: number; on: boolean; tool: string }>();
if (existsSync(subs))
  for (const f of readdirSync(subs))
    if (f.endsWith(".jsonl")) {
      const u = readFileSync(join(subs, f), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
        .filter((r) => r.message?.usage?.cache_read_input_tokens)
        .at(-1);
      helpers.set(f.slice(6, -6), {
        tokens: u ? u.message.usage.cache_read_input_tokens : 0,
        at: u ? Date.parse(u.timestamp) : 0,
        on: false,
        tool: "",
      });
    }
const helperRec = (k: string, o: any) =>
    appendFileSync(
      join(subs, `agent-${k}.jsonl`),
      JSON.stringify({
        sessionId: id,
        agentId: k,
        isSidechain: true,
        uuid: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        ...o,
      }) + "\n",
    ),
  helperStep = (k: string, text: string) => {
    const h = helpers.get(k)!,
      c = Date.now() - h.at > ttl.helper;
    h.at = Date.now();
    meter({ kind: "helper", helper: k, wrote: c ? h.tokens : 10, read: c ? 0 : h.tokens });
    helperRec(k, {
      type: "assistant",
      message: {
        id: "msg_" + crypto.randomUUID().slice(0, 12),
        model,
        role: "assistant",
        content: [{ type: "text", text }],
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          cache_read_input_tokens: h.tokens,
          cache_creation_input_tokens: 0,
          cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 0 },
        },
      },
    });
    out({ type: "system", subtype: "task_progress", task_id: k, tool_use_id: h.tool, usage: { total_tokens: h.tokens, tool_uses: 1 } });
  };
/** From this size on it summarizes by itself, with the next step, like the real one. */
const full = () => (win || 1_000_000) - 33_000;
function squeeze(by = "auto") {
  if (ctx && (by !== "auto" || ctx >= full())) {
    const c = cold(),
      pre = ctx;
    meter({ kind: "summary", wrote: c ? ctx : 10, read: c ? 0 : ctx });
    out({ type: "system", subtype: "status", status: "compacting", session_id: id });
    ctx = 60_000;
    lastAt = Date.now();
    const uuid = crypto.randomUUID();
    out({ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: by, pre_tokens: pre, post_tokens: 35_000 }, uuid });
    rec({
      type: "system",
      subtype: "compact_boundary",
      uuid,
      compactMetadata: { trigger: by, preTokens: pre, postTokens: 35_000 },
    });
    rec({
      type: "user",
      uuid: crypto.randomUUID(),
      isCompactSummary: true,
      message: { role: "user", content: "What was done so far, in short." },
    });
  }
  for (const [k, h] of helpers)
    if (h.on && h.tokens >= full()) {
      meter({ kind: "helper summary", helper: k, wrote: 10, read: h.tokens });
      h.tokens = 60_000;
      helperStep(k, "Summarized");
    }
}
/** What the program around the agent says to a call: nothing, a reason against it, or something to know. */
async function hooked(name: string, input: any, helper?: string): Promise<{ why?: string; hint?: string }> {
  const m = (hooks?.PreToolUse || []).find((h: any) => h.matcher === "*" || h.matcher.split("|").includes(name)),
    cb = m?.hookCallbackIds?.[0];
  if (!cb) return {};
  const rid = "hook" + ++n,
    said = new Promise<any>((ok) => waits.set(rid, ok));
  out({
    type: "control_request",
    request_id: rid,
    request: {
      subtype: "hook_callback",
      callback_id: cb,
      input: { tool_name: name, tool_input: input, agent_id: helper },
      tool_use_id: "toolu_h" + n,
    },
  });
  const h = (await said)?.hookSpecificOutput;
  return { why: h?.permissionDecision === "deny" ? h.permissionDecisionReason : undefined, hint: h?.additionalContext };
}
const block = (b: any) => {
  const mid = "msg_" + crypto.randomUUID().slice(0, 12),
    m = { id: mid, model, role: "assistant", content: [b], usage: count() };
  out({ type: "stream_event", event: { type: "message_start", message: { id: mid } }, api_message_id: mid });
  out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { ...b, text: "" } }, api_message_id: mid });
  if (b.type === "text")
    for (const w of b.text.split(/(?<= )/))
      out({
        type: "stream_event",
        event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: w } },
        api_message_id: mid,
      });
  const u = crypto.randomUUID();
  out({ type: "assistant", uuid: u, message: m, session_id: id });
  rec({ type: "assistant", uuid: u, message: m, apiBlockIndex: 0, requestId: mid });
};
/**
 * The safety check of Opus 5.6: it refuses as long as "flagme" is anywhere in the conversation that would be sent, whoever has said it. What
 * follows is what the real one did (2.1.357, tests/real-claude.ts). Told to ask, and if somebody can answer, it asks. Otherwise it goes on
 * with another model and stays with it.
 */
let kinds: string[] = [];
const open: { ask?: (a: any) => void } = {};
const stored = () => (existsSync(file) ? readFileSync(file, "utf8") : "");
function flagged(): boolean {
  if (model !== "claude-opus-5-6" || probe || !stored().includes("flagme")) return false;
  const all = stored()
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l)),
    by = new Map(all.filter((r) => r.uuid).map((r) => [r.uuid, r])),
    out_ = new Set(all.flatMap((r) => r.attachment?.prompts || []));
  for (let u = prev; u; u = by.get(u)?.parentUuid) {
    const m = by.get(u)?.message;
    if (m && m.model !== "<synthetic>" && !out_.has(u) && JSON.stringify(m.content).includes("flagme")) return true;
  }
  return false;
}
/** True: the turn goes on, with the other model. */
async function goesOn(): Promise<boolean> {
  const why = { api_refusal_category: "bio", api_refusal_explanation: null },
    text =
      "Opus 5.6's safeguards flagged this message. Our intentionally broad safeguards allow us to deliver more capabilities faster, but can sometimes flag legitimate biology tasks.",
    end = () => {
      const u = crypto.randomUUID(),
        said = `API Error: ${text}\n\nDetails: \`[bio]\``,
        message = { id: u, model: "<synthetic>", role: "assistant", stop_reason: "refusal", content: [{ type: "text", text: said }] };
      out({ type: "assistant", uuid: u, message, session_id: id });
      rec({ type: "assistant", uuid: u, message, isApiErrorMessage: true });
      out({ type: "result", subtype: "success", is_error: true, stop_reason: "refusal", result: said, terminal_reason: "api_error" });
      return false;
    };
  const alone = existsSync(join(process.env.HOME!, "no-other-model"));
  if (alone || JSON.parse(opt("--settings") || "{}").switchModelsOnFlag === false) {
    if (alone || !kinds.includes("refusal_fallback_prompt") || existsSync(join(process.env.HOME!, "no-questions"))) {
      out({ type: "system", subtype: "model_refusal_no_fallback", original_model: model, ...why, content: "" });
      return end();
    }
    const rid = "flag" + crypto.randomUUID(),
      a = await new Promise<any>((ok) => {
        open.ask = ok;
        waits.set(rid, ok);
        out({
          type: "control_request",
          request_id: rid,
          request: {
            subtype: "request_user_dialog",
            dialog_kind: "refusal_fallback_prompt",
            payload: { originalModel: model, fallbackModel: "claude-opus-5", apiRefusalCategory: "bio", retractedMessageUuids: [] },
          },
        });
      });
    open.ask = undefined;
    if (a?.gone) out({ type: "control_cancel_request", request_id: rid });
    if (a?.behavior !== "completed" || a.result !== "retry_fallback") return end();
  }
  const uuid = crypto.randomUUID(),
    from = model,
    content = `${text} Switched to Opus 5.\n\nDetails: \`[bio]\``;
  model = "claude-opus-5";
  out({
    type: "system",
    subtype: "model_refusal_fallback",
    scope: "session",
    original_model: from,
    fallback_model: model,
    ...why,
    retracted_message_uuids: [],
    content,
    uuid,
  });
  rec({
    type: "system",
    subtype: "model_refusal_fallback",
    scope: "session",
    originalModel: from,
    fallbackModel: model,
    apiRefusalCategory: "bio",
    content,
    uuid,
  });
  return true;
}
/** A message that was stopped before anything was done is left out from the next one on, also by a new process. What a tool said is not. */
function leaveOut() {
  if (!stored().includes('"refusal"')) return;
  const by = new Map(
      stored()
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
        .map((r) => [r.uuid, r]),
    ),
    no = by.get(by.get(prev)?.parentUuid),
    was = no?.message?.stop_reason === "refusal" ? by.get(no.parentUuid) : null;
  if (was?.type !== "user" || !Array.isArray(was.message.content) || was.message.content.some((b: any) => b.type === "tool_result")) return;
  rec({ type: "attachment", uuid: crypto.randomUUID(), attachment: { type: "blocked_prompts_withdrawn", prompts: [was.uuid], rest: [] } });
  const say = {
    type: "system",
    subtype: "informational",
    uuid: crypto.randomUUID(),
    level: "warning",
    content: "Claude no longer sees what you sent that got the error. Repeat anything you still need.",
  };
  out({ ...say, tag: "blocked_prompt_withdrawn" });
  rec(say);
}
/** What a message makes the agent do: one call to Baton's tools, or a small story written down in the folder (for pictures). */
const script = (t: string): string[] | undefined => {
  if (/^mcps? /.test(t)) return [t]; // "mcps": one call per line, all in the same moment
  const f = join(process.cwd(), ".story.json");
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8"))[t] : undefined;
};
/** "do {name, input, out, ms}": a step with a tool of Claude Code. It takes its time, and without "ms" until it is stopped. */
async function step(t: string): Promise<string> {
  const { name, input, out: said = "", ms } = JSON.parse(t.slice(3)),
    tid = "toolu_" + crypto.randomUUID().slice(0, 12),
    till = Date.now() + (ms ?? 9e9);
  block({ type: "tool_use", id: tid, name, input });
  while (!stop && Date.now() < till) await Bun.sleep(30);
  const x = {
    type: "user",
    uuid: crypto.randomUUID(),
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: said }] },
  };
  out({ ...x, session_id: id });
  rec(x);
  return stop ? "" : said || "ok";
}
async function door(t: string): Promise<string> {
  const s = doors?.baton,
    tid = "toolu_" + crypto.randomUUID().slice(0, 12),
    [, name, ...rest] = t.replace("mcp old ", "mcp ").split(" "),
    halt = new AbortController(),
    watch = setInterval(() => stop && halt.abort(), 20);
  block({ type: "tool_use", id: tid, name: "mcp__baton__" + name, input: rest.length ? JSON.parse(rest.join(" ")) : {} });
  const text = s ? await useDoor(s.url, s.headers.Authorization, t, halt.signal).catch((e) => "stopped: " + e.name) : "no connections";
  clearInterval(watch);
  const x = {
    type: "user",
    uuid: crypto.randomUUID(),
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: text }] },
  };
  out({ ...x, session_id: id });
  rec(x);
  return stop ? "" : text;
}
async function turn(said: string) {
  // What another agent asks for comes with a first line of Baton and some rules at its end.
  const t = said.replace(/^\[Baton: [^\]]+\]\n+/, "").split("\n\n---\nYou work for another agent")[0];
  out({ type: "system", subtype: "init", session_id: id, model, permissionMode: mode, cwd: process.cwd() });
  const limit = /^overage/.test(t); // "overage short": the turn ends by itself before anybody can stop it
  // "…, week at 98": the week as well, which ends in 20 hours.
  const pct = t.match(/, week at (\d+)$/)?.[1],
    week = pct && { seven_day: { utilization: +pct / 100, resetsAt: Math.floor(Date.now() / 1000) + 20 * 3600 } };
  out({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      isUsingOverage: limit,
      unifiedWindows: { five_hour: { utilization: limit ? 1 : 0.33, resetsAt: Math.floor(Date.now() / 1000) + 7200 }, ...week },
    },
  });
  if (limit && !/^overage short/.test(t)) await Bun.sleep(400);
  leaveOut();
  if (flagged() && !(await goesOn())) return;
  // "limit in 2": refused, and the limit ends in two seconds. "always limit": it runs into the limit again and again.
  if (/^always limit/.test(t)) always = true;
  const secs = always && !/^limit in/.test(t) ? "1" : t.match(/^limit in (\d+)/)?.[1];
  if (secs) {
    // The limit ends its helpers as well.
    for (const [k, h] of helpers)
      if (h.on) {
        h.on = false;
        helperRec(k, {
          type: "assistant",
          isApiErrorMessage: true,
          message: {
            id: "x" + k,
            model: "<synthetic>",
            role: "assistant",
            content: [{ type: "text", text: "You've hit your session limit" }],
          },
        });
        out({ type: "system", subtype: "task_updated", task_id: k, patch: { status: "failed" } });
        out({ type: "system", subtype: "task_notification", task_id: k, status: "failed" });
      }
    const at = Math.ceil(Date.now() / 1000) + +secs;
    out({
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", resetsAt: at, unifiedWindows: { five_hour: { utilization: 1, resetsAt: at }, ...week } },
    });
    return out({ type: "result", subtype: "success", is_error: true, api_error_status: 429, result: "You've hit your session limit" });
  }
  if (/^limitreached/.test(t))
    return out({ type: "result", subtype: "success", is_error: true, api_error_status: 429, result: "You've hit your session limit" });
  if (/^signedout/.test(t)) return out({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" });
  // "flaky 2": the next two times that it is told to go on, the connection breaks off.
  if (/^flaky \d/.test(t)) flaky = +t.slice(6);
  else if (/^\[Baton: back from sleep\]/.test(said) && flaky-- > 0)
    return out({ type: "result", subtype: "success", is_error: true, result: "fetch failed: ECONNRESET" });
  if (/^neterr/.test(t)) {
    for (let i = 0; i < 40 && !stop; i++) await Bun.sleep(15);
    return out({ type: "result", subtype: "success", is_error: true, result: "fetch failed: ECONNRESET" });
  }
  if (/^crash/.test(t)) {
    process.stderr.write("boom");
    process.exit(2);
  }
  const held = t.match(/^hold (\d+)/);
  if (held) {
    ctx = +held[1];
    lastAt = Date.now();
  }
  if (/^\/compact/.test(t)) {
    squeeze("manual");
    return out({ type: "result", subtype: "success", is_error: false, result: "", num_turns: 0, modelUsage: {} });
  }
  if (/^near/.test(t))
    out({
      type: "rate_limit_event",
      rate_limit_info: {
        status: "allowed_warning",
        unifiedWindows: { five_hour: { utilization: 0.9, resetsAt: Math.floor(Date.now() / 1000) + 7200 } },
      },
    });
  // "near long": it works for a while, step by step, and its helpers with it.
  if (/^near long/.test(t))
    for (let i = 0; i < 40 && !stop; i++) {
      await Bun.sleep(50);
      if (i % 4 === 3) {
        for (const [k, h] of helpers) if (h.on) helperStep(k, "Step " + i);
        block({ type: "text", text: "Step " + i });
      }
    }
  // Four seconds of work; "long, long" is half a minute, for a test that has to get two pages up before the turn may end.
  if (/^(overage )?long/.test(t)) for (let i = 0; i < (t.startsWith("long, long") ? 1500 : 200) && !stop; i++) await Bun.sleep(20);
  if (/^steerable/.test(t)) {
    steered = false;
    for (let i = 0; i < 200 && !stop && !steered; i++) await Bun.sleep(20);
    if (steered) {
      steered = false;
      block({ type: "text", text: /^steerable done/.test(t) ? "All of it is finished.\n\nNothing left to do." : "Wrapped up cleanly" });
      return out({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "ok",
        modelUsage: { [model]: { contextWindow: 1000000 } },
      });
    }
  }
  // "timer in 3": a timer of its own that is due in three seconds. This agent never rings it, like a process that sleeps or is gone.
  const due = t.match(/^timer in (\d+)/);
  if (due) {
    const oldTs = new Date(Date.now() - 60_000 + +due[1] * 1000).toISOString();
    rec({
      type: "assistant",
      uuid: crypto.randomUUID(),
      timestamp: oldTs,
      message: {
        id: "msg_" + crypto.randomUUID().slice(0, 12),
        model,
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "toolu_wake_old",
            name: "ScheduleWakeup",
            input: { delaySeconds: 60, reason: "check cluster results", prompt: "x" },
          },
        ],
        usage: U,
      },
    });
    block({ type: "text", text: "Timer armed" });
    return out({ type: "result", subtype: "success", is_error: false, result: "ok", modelUsage: { [model]: { contextWindow: 1000000 } } });
  }
  if (/^(background|Repeat the runs)/.test(t)) {
    // what Claude Code does for a command in the background, and for a timer
    Bun.spawn(["/bin/sh", "-c", ": shell-snapshots/snapshot-zsh-test.sh; sleep 20"], { stdout: "ignore", stderr: "ignore" });
    block({
      type: "tool_use",
      id: "toolu_wake",
      name: "ScheduleWakeup",
      input: { delaySeconds: 1200, reason: "look at the run again", prompt: "x" },
    });
  }
  if (stop) {
    stop = false;
    return out({ type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted" });
  }
  const steps = script(t);
  if (steps) {
    let text = "";
    for (const x of steps) {
      if (x.startsWith("mcps "))
        text = (
          await Promise.all(
            x
              .slice(5)
              .split("\n")
              .map((l) => door(`mcp ${l}`)),
          )
        ).join("\n");
      else if (x.startsWith("do ")) {
        if ((text = await step(x)) === "") break;
        if (flagged() && !(await goesOn())) return;
      } else if (!x.startsWith("mcp ")) block({ type: "text", text: (text = x) });
      else if ((text = await door(x)) === "") break;
    }
    if (stop) {
      stop = false;
      return out({ type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted" });
    }
    if (/^mcps? /.test(t)) block({ type: "text", text });
  } else if (t.startsWith("job ")) {
    // A command in the background, as Claude Code reports it: a step that ends at once, a file with what it prints, and a task.
    const tid = "toolu_" + crypto.randomUUID().slice(0, 12),
      task = "b" + crypto.randomUUID().slice(0, 8),
      dirs = join(
        process.platform === "linux" ? "/tmp" : "/private/tmp",
        `claude-${process.getuid!()}`,
        process.cwd().replace(/[^a-zA-Z0-9]/g, "-"),
        id,
        "tasks",
      ),
      f = join(dirs, `${task}.output`);
    mkdirSync(dirs, { recursive: true });
    writeFileSync(f, "");
    block({
      type: "tool_use",
      id: tid,
      name: "Bash",
      input: { command: t.slice(4), description: "Run the sweep", run_in_background: true },
    });
    out({
      type: "system",
      subtype: "task_started",
      task_id: task,
      tool_use_id: tid,
      description: "Run the sweep",
      task_type: "local_bash",
      is_backgrounded: true,
    });
    // One in the foreground, whose end nobody reports.
    out({
      type: "system",
      subtype: "task_started",
      task_id: "f" + task,
      description: "Foreground",
      task_type: "local_bash",
      is_backgrounded: false,
    });
    const x = {
      type: "user",
      uuid: crypto.randomUUID(),
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: tid,
            content: `Command running in background with ID: ${task}. Output is being written to: ${f}`,
          },
        ],
      },
    };
    out({ ...x, session_id: id });
    rec(x);
    let n = 0;
    const tick = setInterval(() => appendFileSync(f, `step ${++n}\n`), 60);
    ends.set(task, () => {
      clearInterval(tick);
      out({
        type: "system",
        subtype: "task_notification",
        task_id: task,
        status: "stopped",
        output_file: f,
        summary: "Run the sweep was stopped",
      });
    });
    block({ type: "text", text: "It runs" });
  } else if (t.startsWith("helpers ")) {
    // Helpers in the background, each with a history of this size, as Claude Code writes them down.
    mkdirSync(subs, { recursive: true });
    for (const [i, x] of t.slice(8).split(" ").entries()) {
      const k = "a" + crypto.randomUUID().replace(/-/g, "").slice(0, 15),
        tool = "toolu_" + k;
      helpers.set(k, { tokens: +x, at: Date.now(), on: true, tool });
      writeFileSync(
        join(subs, `agent-${k}.meta.json`),
        JSON.stringify({
          agentType: "general-purpose",
          description: `Part ${i + 1}`,
          toolUseId: tool,
          worktreePath: join(process.cwd(), ".claude/worktrees", "part" + (i + 1)),
        }),
      );
      helperRec(k, { type: "user", message: { role: "user", content: `Do part ${i + 1}` } });
      out({
        type: "system",
        subtype: "task_started",
        task_id: k,
        tool_use_id: tool,
        description: `Part ${i + 1}`,
        task_type: "local_agent",
        is_backgrounded: true,
      });
      helperStep(k, `Part ${i + 1} is half done. The grid is missing.`);
    }
    block({ type: "text", text: "They work" });
  } else if (t.startsWith("leaves ")) {
    // A command that ends only after a while: then Claude Code wakes the agent up by itself.
    const task = "b" + crypto.randomUUID().slice(0, 8);
    out({
      type: "system",
      subtype: "task_started",
      task_id: task,
      description: "The long run",
      task_type: "local_bash",
      is_backgrounded: true,
    });
    setTimeout(async () => {
      out({ type: "system", subtype: "task_notification", task_id: task, status: "completed", summary: "The long run is over" });
      out({ type: "system", subtype: "status", status: "requesting" });
      // "wake-flag": what the command said is stopped by the safety check.
      if (existsSync(join(process.env.HOME!, "wake-flag"))) {
        const content = "<task-notification><summary>flagme</summary></task-notification>";
        rec({ type: "user", uuid: crypto.randomUUID(), origin: { kind: "task-notification" }, message: { role: "user", content } });
        if (flagged() && !(await goesOn())) return;
      }
      await Bun.sleep(150);
      if (stop)
        return (
          out({ type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted" }),
          void (stop = false)
        );
      block({ type: "text", text: "I look at the run" });
      out({ type: "result", subtype: "success", is_error: false, result: "ok", modelUsage: {} });
    }, +t.slice(7));
    block({ type: "text", text: "It runs" });
  } else if (/^another helper/.test(t)) {
    const model = t.split(" ")[2],
      { why } = await hooked("Agent", { description: "One more", prompt: "x", ...(model ? { model } : {}) });
    block({ type: "text", text: why || "Started" });
  } else if (/^helper reads/.test(t)) {
    const [k] = [...helpers.keys()],
      { hint } = await hooked("Bash", { command: "cat big.py" }, k);
    block({ type: "text", text: hint || "Nothing said" });
  } else if (t.startsWith("The usage limit has reset") && helpers.size) {
    // The agent does what it did on 24 December: it wakes all its helpers.
    const no: string[] = [];
    for (const k of helpers.keys()) {
      const { why } = await hooked("SendMessage", { to: k, message: "Go on" });
      if (why) no.push(why);
      else helperStep(k, "Going on");
    }
    block({ type: "text", text: no.length ? `Refused ${no.length}: ${no[0]}` : "All go on" });
  } else if (t.startsWith("shell ")) {
    // A command. The program around the agent may have a say before it runs.
    const tid = "toolu_" + crypto.randomUUID().slice(0, 12),
      command = t.slice(6);
    block({ type: "tool_use", id: tid, name: "Bash", input: { command } });
    const { why } = await hooked("Bash", { command });
    const x = {
      type: "user",
      uuid: crypto.randomUUID(),
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: why || "ran", is_error: !!why }] },
    };
    out({ ...x, session_id: id });
    rec(x);
    block({ type: "text", text: why ? "Refused" : `Ran ${command}` });
  } else if (/^(We are about to switch models|It is your turn|claim the lead)/.test(t) && existsSync(ACTIVE)) {
    // What the owner's scripts handoff.sh and takeover.sh write.
    const old = readFileSync(ACTIVE, "utf8"),
      acc = /secondary/.test(process.env.CLAUDE_CONFIG_DIR || "")
        ? "claude-2"
        : /claude-work/.test(process.env.CLAUDE_CONFIG_DIR || "")
          ? "claude-work"
          : "claude-1";
    if (t.startsWith("We are")) {
      if (!existsSync(join(process.cwd(), ".stubborn")))
        writeFileSync(
          ACTIVE,
          old.replace(/^status: .*$/m, "status: released by claude-opus-5.6 at 2026-12-24 12:00 IST (next model: run ops/takeover.sh)"),
        );
    } else if (/^status: released/m.test(old) || t.includes("OWNER_APPROVED=1"))
      writeFileSync(
        ACTIVE,
        `# Active research responsibility (lease)\nholder: claude-opus-5.6\ninterface: Claude Code, ${acc}\naccount: ${acc}\nsession: ${id}\nstatus: active\nsince: 2026-12-24 12:01 IST\nprevious: claude-opus-5.6 (released)\n`,
      );
    block({ type: "text", text: "Done with the lease" });
  } else if (/^(run it|question|make a plan)/.test(t)) {
    const q = /^question/.test(t),
      tid = "toolu_" + crypto.randomUUID().slice(0, 12),
      plan = /^make a plan/.test(t),
      name = q ? "AskUserQuestion" : plan ? "ExitPlanMode" : "Bash",
      input = q
        ? { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A" }, { label: "B" }] }] }
        : plan
          ? { plan: "1. Look\n2. Change" }
          : { command: "echo hi", description: "Say hi" };
    block({ type: "tool_use", id: tid, name, input });
    const rid = "perm" + ++n;
    const r = await new Promise<any>((ok) => {
      waits.set(rid, ok);
      out({
        type: "control_request",
        request_id: rid,
        request: {
          subtype: "can_use_tool",
          tool_name: name,
          input,
          permission_suggestions: q
            ? []
            : [
                { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "echo *" }], behavior: "allow", destination: "localSettings" },
                { type: "setMode", mode: "acceptEdits", destination: "session" },
              ],
        },
      });
    });
    const ok = r.behavior === "allow",
      res = q ? JSON.stringify(r.updatedInput?.answers) : ok ? "hi" : r.message,
      x = {
        type: "user",
        uuid: crypto.randomUUID(),
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: res, is_error: !ok }] },
      };
    out({ ...x, session_id: id });
    rec(x);
    block({ type: "text", text: `${ok ? "Done" : "Refused"}: ${res}${r.updatedPermissions ? " +rules" : ""}` });
  } else block({ type: "text", text: `You said ${t}` });
  out({ type: "result", subtype: "success", is_error: false, result: "ok", modelUsage: { [model]: { contextWindow: 1000000 } } });
}
let buf = "",
  chain: Promise<any> = Promise.resolve();
for await (const c of Bun.stdin.stream() as any) {
  buf += new TextDecoder().decode(c);
  let i: number;
  while ((i = buf.indexOf("\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (m.type === "control_response") {
      waits.get(m.response.request_id)?.(m.response.response);
      waits.delete(m.response.request_id);
    } else if (m.type === "control_request") {
      const r = m.request,
        ok = (v: any = {}) => out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: v } });
      if (r.subtype === "initialize") {
        hooks = r.hooks;
        kinds = r.supportedDialogKinds || [];
        if (slow("slowinit")) await Bun.sleep(500);
        ok({
          models: [
            { value: "default", displayName: "Default" },
            { value: "opus", displayName: "Opus 5.6", supportedEffortLevels: ["low", "high"] },
            // Only where a test asks for it: the lists of the others are compared as a whole.
            ...(existsSync(join(process.env.HOME!, "with-sonnet"))
              ? [{ value: "sonnet", displayName: "Sonnet 5.6", supportedEffortLevels: ["low", "high"] }]
              : []),
            { value: "haiku", displayName: "Haiku 5", supportedEffortLevels: ["low", "high"] },
            { value: "fable", displayName: "Fable 5.2", supportedEffortLevels: ["low", "high"] },
            { value: "claude-fable-5-1", displayName: "Fable 5.1", supportedEffortLevels: ["low", "high"] },
          ],
          commands: [{ name: "compact", description: "" }],
        });
      } else if (r.subtype === "get_usage") {
        // Only where a test has written it down, in the folder of the account.
        const f = join(process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME!, ".claude"), "usage.json");
        ok(existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {});
      } else if (r.subtype === "interrupt") {
        if (!open.ask) stop = true; // the real one goes on waiting for an answer to its question
        ok();
      } else if (r.subtype === "set_model") {
        model = r.model === "claude-opus-5" ? r.model : "claude-opus-5-6";
        ok();
      } else if (r.subtype === "rewind_files") {
        const f = join(process.cwd(), "edited.txt");
        if (!r.dry_run) writeFileSync(f, `as at ${r.user_message_id}`);
        ok({ canRewind: true, filesChanged: [f], insertions: 3, deletions: 1 });
      } else if (r.subtype === "apply_flag_settings") {
        const v = r.settings?.env?.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
        if (v !== undefined) {
          win = Number(v) || 0;
          meter({ kind: "window", to: win });
        }
        ok();
      } else if (r.subtype === "stop_task") {
        ok();
        ends.get(r.task_id)?.();
        ends.delete(r.task_id);
      } else if (r.subtype === "set_permission_mode") {
        mode = r.mode;
        ok({ mode });
      } else ok();
    } else if (m.type === "user") {
      const t = m.message.content.map((b: any) => b.text || "").join(""),
        x = { type: "user", uuid: m.uuid, message: m.message };
      // The real one takes a new message for an answer to its question.
      if (open.ask) {
        open.ask({ behavior: "cancelled", gone: true });
        await Bun.sleep(20);
      }
      rec(x);
      out({ ...x, session_id: id, isReplay: true });
      if (/^\[Baton: preparing for sleep\]/.test(t)) {
        steered = true;
        continue;
      }
      if (/^\[Baton: (leaving at |the user stays)/.test(t)) continue;
      chain = chain.then(() => turn(t));
    }
  }
}
await chain;
if (slow("slowclose")) await Bun.sleep(700);
mark("end");
