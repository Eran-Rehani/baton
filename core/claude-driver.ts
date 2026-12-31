// Drives one Claude Code session over its stream-json control protocol. The CLI keeps its own login and transcript.
import type { Subprocess } from "bun";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accountEnv, profileDir } from "./config.ts";
import type { Answer, Driver, DriverOpts, Rewound } from "./driver.ts";
import { ClaudeTranscript, afterSummary, contextMax, lifeOf } from "./claude-index.ts";
import { retryLabel } from "./claude-parse.ts";
import { DIALOG, SWITCH, card, stopped, type Stop } from "./flagged.ts";
import { CLOSED, holdsReaders, reader, type Reader } from "./local/sandbox.ts";
import * as away from "./machines/agents.ts";
import { MATH_NOTE } from "./math.ts";
import { LINUX } from "./os.ts";
import { lookups } from "./sites.ts";
import { describeTool } from "./tools.ts";
import type { Access, Account, AccountCaps, Choice, Img, Item, Job, Pending } from "./types.ts";
import { DATA, HOME, agentEnv, clip, ensureDir, expand, jsonLines, log, rid, shared, sleep, which } from "./util.ts";

export const CLAUDE_MODE: Record<Access, string> = {
  plan: "plan",
  ask: "manual",
  edits: "acceptEdits",
  auto: "auto",
  full: "bypassPermissions",
};
export const claudeAccess = (m?: string): Access =>
  m === "plan"
    ? "plan"
    : m === "acceptEdits"
      ? "edits"
      : m === "auto"
        ? "auto"
        : m === "bypassPermissions" || m === "dontAsk"
          ? "full"
          : "ask";
const WINDOWS: Record<string, { id: string; span: number }> = {
  five_hour: { id: "claude.session", span: 300 },
  seven_day: { id: "claude.weekly", span: 10080 },
};

export function capsFromInit(r: any): AccountCaps {
  const hide = new Set([
    "clear",
    "color",
    "focus",
    "doctor",
    "reload-plugins",
    "resume",
    "login",
    "logout",
    "exit",
    "heapdump",
    "__remote-workflow",
    "workflow-launch-exec",
  ]);
  return {
    at: Date.now(),
    signedIn: r.account ? r.account.tokenSource !== "none" : undefined,
    version: r.claude_code_version,
    access: ["plan", "ask", "edits", "auto", "full"],
    defaultModel: "default",
    models: (r.models || []).map((m: any) => ({
      id: m.value,
      name: m.value === "default" ? "My default" : m.displayName,
      desc: m.value === "default" ? "The model in your Claude Code settings" : m.description,
      efforts: m.supportedEffortLevels,
      isDefault: m.value === "default",
    })),
    commands: (r.commands || [])
      .filter((c: any) => !hide.has(c.name))
      .map((c: any) => ({ name: c.name, desc: clip(c.description || "", 160), hint: c.argumentHint || undefined })),
  };
}

const turn = (on = false, asked = false) => ({ on, asked, call: { msg: "", titles: [] as string[] }, step: [] as string[] });
/** Claude Code's own name for the size at which it summarizes. */
const WINDOW = "CLAUDE_CODE_AUTO_COMPACT_WINDOW";
// Ten retries ran out in five minutes during a fifteen-minute outage. Let Claude Code retry the same request without
// sending another prompt. Bound waits for capacity and leave plan resets to Baton, including for Claude's helpers.
const RETRIES = {
  CLAUDE_CODE_RETRY_WATCHDOG: "1",
  CLAUDE_CODE_MAX_RETRIES: "36",
  CLAUDE_CODE_RETRY_WATCHDOG_MAX_WAIT_MS: "120000",
  CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS: "1",
};
function supportsRetryCaps(version?: string) {
  return typeof version === "string" && Bun.semver.satisfies(version, ">=2.1.336");
}
const PROBE_DEFAULT = "https://api.anthropic.com/";
const probeUrl = () => {
  const v = process.env.BATON_CLAUDE_PROBE;
  if (v === "off" || v === "0") return null;
  return v || PROBE_DEFAULT;
};
const probeTimeout = () => Number(process.env.BATON_CLAUDE_PROBE_MS) || 5000;
const probeTtl = () => (process.env.BATON_CLAUDE_PROBE_TTL_MS != null ? Number(process.env.BATON_CLAUDE_PROBE_TTL_MS) : 8000);
const silenceWait = () => Number(process.env.BATON_CLAUDE_SILENCE_MS) || 10_000;
let netCache: { ok: boolean; at: number } | null = null;
const netProbe = shared<boolean>();
/** Clears a negative reachability cache as soon as any Claude session hears back from the API. */
export function claudeAlive() {
  if (netCache && !netCache.ok) netCache = null;
}
/**
 * Fast TLS reachability check to Anthropic's endpoint. Any HTTP status means the route is up; only TCP/DNS/TLS failure
 * or timeout returns false. Cached briefly and deduplicated so concurrent callers share one probe.
 */
export async function claudeReachable(fresh = false): Promise<boolean> {
  const url = probeUrl();
  if (!url) return true;
  const ttl = probeTtl(),
    age = netCache ? Date.now() - netCache.at : Infinity;
  if (netCache && ttl > 0 && age < ttl && (!fresh || !netCache.ok)) return netCache.ok;
  return netProbe(async () => {
    try {
      const r = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(probeTimeout()) });
      r.body?.cancel().catch(() => {});
      netCache = { ok: true, at: Date.now() };
      return true;
    } catch {
      netCache = { ok: false, at: Date.now() };
      return false;
    }
  });
}
const PRIVATE_NOTE =
  "This is a private, ephemeral session. Act as a helpful chatbot with web search. Only read or write files inside your working folder when asked; everything in this folder is wiped when the session ends. Keep notes minimal.";
export class ClaudeDriver implements Driver {
  private p?: Subprocess<"pipe", "pipe", "pipe">;
  private waits = new Map<string, { ok: (v: any) => void; no: (e: Error) => void }>();
  /** The walls around one that only reads, on Linux, and its commands that have not ended yet. */
  private reader: Reader | null = null;
  private commands = new Set<string>();
  private asks = new Map<string, { req: any; pending: Pending; suggestions: any[][] }>();
  private err = "";
  private closing = false;
  private block: { msg: string; index: number; type: string; text: string } | null = null;
  /** Everything that Claude Code reports as a task. Those in the foreground are part of the turn and end with it. */
  private tasks = new Map<string, Job & { back: boolean }>();
  private flush: Timer | null = null;
  private wait: Timer | null = null;
  private waitSeq = 0;
  private started = false;
  /** This turn, for the case that a safety check stops it: whether it began with a message, what has been done, and which check it was. */
  private turn = turn();
  private check?: Stop;
  private byOwner = false;
  /** The items of an answer, should Claude Code take it back. */ private made = new Map<string, string[]>();
  constructor(private o: DriverOpts) {}
  get alive() {
    return !!this.p && this.p.exitCode === null && !this.closing;
  }
  get pid() {
    return this.p?.pid;
  }
  private get tr() {
    return this.o.transcript as ClaudeTranscript;
  }

  async start() {
    const { account: a, sink, place } = this.o,
      bin = which(a.bin);
    if (!bin) throw new Error("Claude Code is not installed (claude not found).");
    if (place) await away.same(a, place);
    const args = [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--replay-user-messages",
      "--permission-prompt-tool",
      "stdio",
    ];
    const priv = !!this.o.private;
    if (this.o.resume && !priv) {
      args.push("--resume", this.o.resume);
      if (this.o.fork) args.push("--fork-session");
      if (this.o.at) args.push("--resume-session-at", this.o.at);
      if (this.o.accountSwitch) args.push("--allow-account-switch");
    }
    if (!priv && this.o.newId && (!this.o.resume || this.o.fork)) args.push("--session-id", this.o.newId);
    if (this.o.model && this.o.model !== "default") args.push("--model", this.o.model);
    if (this.o.effort) args.push("--effort", this.o.effort);
    // A single question is not asked in plan mode: there Claude Code answers "haiku" with Sonnet, without a word. It has no tools to be kept from,
    // and whatever asks for a permission ends it (oneshot.ts).
    args.push("--permission-mode", CLAUDE_MODE[priv || this.o.once != null ? "ask" : this.o.access || "ask"]);
    if (!priv && this.o.access === "full") args.push("--allow-dangerously-skip-permissions");
    if (!priv) for (const d of this.o.addDirs || []) args.push("--add-dir", d);
    // Read-only is enforced by the system: commands run in Claude Code's sandbox and cannot write to the project or the home folder. On Linux they
    // run in Baton's own fence (local/sandbox.ts), which allows the same.
    const look = this.o.lookup,
      fence = !!this.o.readOnly && !priv && !place && holdsReaders();
    const settings: Record<string, unknown> = this.o.asks ? { switchModelsOnFlag: false } : {};
    if (this.o.readOnly && !priv) {
      args.push("--strict-mcp-config", "--disallowedTools", "Edit,Write,NotebookEdit");
      if (fence) args.push("--allowedTools", "Bash");
      else
        settings.sandbox = {
          enabled: true,
          ...(LINUX && !place && { failIfUnavailable: true }),
          autoAllowBashIfSandboxed: true,
          allowUnsandboxedCommands: false,
          // What may be looked up is for reading pages only. Without "deniedDomains" a site that is allowed for that, by the owner's
          // settings or by a click on a card, is open to commands as well, and a command can send files there.
          ...(look && { network: { deniedDomains: ["*"] } }),
          filesystem: {
            denyWrite: [this.o.cwd, HOME],
            ...(look && { denyRead: CLOSED, allowRead: [this.o.cwd, ...(this.o.addDirs || [])] }),
          },
        };
      // By the command line and not by the settings, whose rules for sites hold for commands too.
      if (look?.on) args.push("--allowedTools", lookups(look.sites).join(","));
    }
    if (Object.keys(settings).length) args.push("--settings", JSON.stringify(settings));
    if (place) args.push(...away.denials(place));
    if (this.o.title && !this.o.resume && !priv) args.push("--name", this.o.title);
    const once = this.o.once;
    if (once != null) args.push("--no-session-persistence", "--safe-mode", "--strict-mcp-config", "--tools", "", "--system-prompt", once);
    else if (priv)
      args.push(
        "--no-session-persistence",
        "--safe-mode",
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--restricted",
        "--tools",
        "Read,Glob,Grep,Write,Edit,WebSearch,WebFetch",
        "--append-system-prompt",
        `${PRIVATE_NOTE}\n\n${MATH_NOTE}`,
      );
    else args.push("--append-system-prompt", MATH_NOTE);
    const env = {
        ...accountEnv(a),
        // Without the variable a word like "@notes.txt" in the text would bring the content of that file with it.
        ...(once != null
          ? { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" }
          : priv
            ? {
                CLAUDE_CODE_SKIP_PROMPT_HISTORY: "1",
                CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
                DISABLE_TELEMETRY: "1",
                DISABLE_ERROR_REPORTING: "1",
                DISABLE_AUTOUPDATER: "1",
                CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
              }
            : // Copies of the files before each edit, so that the owner can go back to an earlier message with the files as they were then.
              this.o.readOnly
              ? {}
              : { CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: "1" }),
        ...(this.o.compactAt ? { [WINDOW]: String(this.o.compactAt) } : {}),
      },
      pass = priv ? undefined : this.o.pass;
    let door = "";
    if (pass) {
      // Baton asks about every use itself, by the rules of the connection. So Claude Code does not ask as well. The key goes through a file
      // that is gone when Claude Code has read it: a command line can be read by everyone on this Mac, and the environment by every
      // command that the agent runs.
      const server = { type: "http", url: pass.url, headers: { Authorization: `Bearer ${pass.token}` }, timeout: 86_400_000 };
      door = join(ensureDir(join(DATA, "run")), `door-${crypto.randomUUID()}.json`);
      writeFileSync(door, JSON.stringify({ mcpServers: { baton: server } }), { mode: 0o600 });
      args.push("--mcp-config", door, "--allowedTools", "mcp__baton");
    }
    const held = fence
      ? reader({
          profile: profileDir(a),
          account: expand(a.accountFile || "~/.claude.json"),
          cwd: this.o.cwd,
          dirs: this.o.addDirs || [],
          files: door ? [door] : [],
        })
      : null;
    this.reader = held;
    Object.assign(env, held?.env);
    try {
      this.p = Bun.spawn(
        place
          ? away.claude(place, a, this.o.cwd, this.o.newId || this.o.resume || "", args, this.o.compactAt)
          : [...(held?.around || []), bin, ...args],
        {
          cwd: place ? HOME : this.o.cwd,
          env: agentEnv(place ? {} : env),
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
        },
      );
    } catch (e) {
      held?.end();
      throw e;
    }
    const p = this.p;
    jsonLines(p.stdout, (m) => this.on(m)).catch((e) => log("claude stdout", e));
    (async () => {
      const d = new TextDecoder();
      for await (const c of p.stderr as any) this.err = (this.err + d.decode(c)).slice(-4000);
    })().catch(() => {});
    p.exited.then((code) => {
      held?.end();
      const why = this.closing ? null : this.err.trim() || (code ? `Claude Code exited (${code})` : null);
      for (const w of this.waits.values()) w.no(new Error(why || "Claude Code closed"));
      this.waits.clear();
      this.asks.clear();
      this.clearWait();
      this.closing = true;
      sink.pending([]);
      sink.exit(why);
    });
    // Files are looked at only when there is one that no agent should open by itself: a picture that was made for the owner (pictures/tool.ts).
    const reads = existsSync(join(DATA, "pictures")) ? "|Read" : "",
      hooks = this.o.guard
        ? { PreToolUse: [{ matcher: place ? "*" : `Bash|SendMessage|Agent|Task${reads}`, hookCallbackIds: ["guard"], timeout: 20 }] }
        : null,
      kinds = this.o.asks ? { supportedDialogKinds: [DIALOG] } : {},
      init = await this.ask({ subtype: "initialize", hooks, ...kinds }, 30000).finally(() => door && rmSync(door, { force: true }));
    if (!place && once == null && supportsRetryCaps(init.claude_code_version)) {
      try {
        await this.ask({ subtype: "apply_flag_settings", settings: { env: RETRIES } }, 8000);
      } catch (err) {
        if (!this.alive) throw err;
        log("Claude kept its own retry limits");
      }
    }
    this.started = true;
    sink.caps(capsFromInit(init));
  }
  private write(o: any) {
    if (!this.p || this.p.exitCode !== null) throw new Error("Claude Code is not running");
    this.p.stdin.write(JSON.stringify(o) + "\n");
    this.p.stdin.flush();
  }
  private ask(request: any, timeout = 15000): Promise<any> {
    const id = rid();
    return new Promise((ok, no) => {
      const t = setTimeout(() => {
        this.waits.delete(id);
        no(new Error(`Claude Code did not answer (${request.subtype})`));
      }, timeout);
      this.waits.set(id, {
        ok: (v) => {
          clearTimeout(t);
          ok(v);
        },
        no: (e) => {
          clearTimeout(t);
          no(e);
        },
      });
      try {
        this.write({ type: "control_request", request_id: id, request });
      } catch (e) {
        clearTimeout(t);
        this.waits.delete(id);
        no(e as Error);
      }
    });
  }
  async send(text: string, images: Img[] | undefined, id: string) {
    const content: any[] = [];
    for (const i of images || [])
      content.push({
        type: "image",
        source: { type: "base64", media_type: i.mime, data: i.data || readFileSync(i.path!).toString("base64") },
      });
    if (text) content.push({ type: "text", text });
    if (!this.turn.on) this.turn = turn(true, true);
    this.o.sink.status("working", "Waiting for Claude");
    this.armWait();
    this.write({ type: "user", uuid: id, message: { role: "user", content }, parent_tool_use_id: null, session_id: "" });
  }
  async interrupt() {
    this.clearWait();
    // Its question about a safety check outlives an interrupt. Answered, it ends the turn, and there is nothing left to stop.
    const flag = [...this.asks.values()].find((a) => a.pending.type === "flag");
    if (flag) return this.answer(flag.pending.id, { choice: "rewrite" });
    await this.ask({ subtype: "interrupt" }, 8000).catch(() => {});
    if (!this.asks.size) return; // nothing was open: saying so would make an idle session look busy
    this.asks.clear();
    this.emitPending();
  }
  async configure(c: { model?: string; effort?: string; access?: Access }) {
    if (c.effort !== undefined) return false; // effort is a launch setting
    if (c.access && !this.o.private) {
      if (c.access === "full" && this.o.access !== "full") return false;
      await this.ask({ subtype: "set_permission_mode", mode: CLAUDE_MODE[c.access] === "manual" ? "default" : CLAUDE_MODE[c.access] });
      this.o.access = c.access;
    }
    if (c.model) await this.ask({ subtype: "set_model", model: c.model === "default" ? undefined : c.model });
    return true;
  }
  async context() {
    return this.ask({ subtype: "get_context_usage" }, 12000);
  }
  async close() {
    this.clearWait();
    const p = this.p;
    if (!p || p.exitCode !== null) {
      this.closing = true;
      return;
    }
    this.closing = true;
    try {
      p.stdin.end();
    } catch {}
    if (await Promise.race([p.exited.then(() => true), sleep(4000).then(() => false)])) return;
    p.kill("SIGTERM");
    if (!(await Promise.race([p.exited.then(() => true), sleep(3000).then(() => false)]))) p.kill("SIGKILL");
  }

  // ------------------------------------------------------------ incoming
  /**
   * The commands of a Claude that only reads have to go through Baton's fence. That depends on a setting of Claude Code. The first one that did
   * something without it is the last, and until then the outer wall has kept it from the project.
   */
  private keepsToFence(m: any) {
    for (const c of Array.isArray(m.message?.content) ? m.message.content : []) {
      if (c.type === "tool_use" && c.name === "Bash") this.commands.add(c.id);
      if (c.type !== "tool_result" || !this.commands.delete(c.tool_use_id) || c.is_error || this.reader!.kept()) continue;
      this.err = "This version of Claude Code does not keep to the fence around a reviewer's commands, so it was stopped";
      this.p?.kill();
    }
  }
  private on(m: any) {
    const { sink } = this.o;
    switch (m.type) {
      case "control_response": {
        const r = m.response,
          w = this.waits.get(r?.request_id);
        if (!w) return;
        this.waits.delete(r.request_id);
        if (r.subtype === "success") w.ok(r.response || {});
        else w.no(new Error(String(r.error || "refused")));
        return;
      }
      case "control_request":
        return this.request(m);
      case "control_cancel_request":
        if (this.asks.delete(m.request_id)) this.emitPending();
        return;
      case "stream_event":
        if (m.parent_tool_use_id) return;
        this.clearWait();
        claudeAlive();
        return this.stream(m);
      case "assistant":
      case "user": {
        if (this.reader) this.keepsToFence(m);
        if (!m.parent_tool_use_id) this.follow(m);
        if (m.type === "assistant" && !m.parent_tool_use_id) {
          if (m.message?.model !== "<synthetic>" && !m.isApiErrorMessage) {
            this.clearWait();
            claudeAlive();
          }
          sink.status("working", this.describe(m));
          const u = m.message?.usage;
          if (u && m.message.model !== "<synthetic>")
            sink.info({
              model: m.message.model,
              ctxUsed:
                (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0),
              ctxMax: contextMax(m.message.model),
              cachedAt: Date.now(),
              ttl: lifeOf(u),
            });
          // Stream records carry one block each; its index is the block that is currently open.
          if (this.block && m.message?.id === this.block.msg) {
            m.apiBlockIndex = this.block.index;
            this.stopFlush();
          }
        }
        const c = this.tr.live(m);
        if (m.type === "assistant" && m.uuid && c.length)
          this.made.set(
            m.uuid,
            c.map((x) => x.id),
          );
        if (c.length) sink.items(c);
        return;
      }
      case "system":
        return this.system(m);
      case "rate_limit_event": {
        const i = m.rate_limit_info || {},
          w = Object.entries(i.unifiedWindows || {})
            .filter(([k]) => WINDOWS[k])
            .map(([k, v]: any) => ({ ...WINDOWS[k], used: v.utilization * 100, resetsAt: v.resetsAt ? v.resetsAt * 1000 : null }));
        // A refusal says when it ends. The answer to the turn does not repeat it.
        if (i.status === "rejected") this.until = i.resetsAt ? i.resetsAt * 1000 : null;
        sink.limits({
          windows: w,
          overage: !!i.isUsingOverage,
          blocked: i.status === "rejected",
          resetsAt: i.resetsAt ? i.resetsAt * 1000 : null,
        });
        return;
      }
      case "result": {
        // What ran in the foreground is over with the turn, also when nobody has said so.
        for (const [k, t] of this.tasks) if (!t.back) this.tasks.delete(k);
        this.stopFlush();
        this.block = null;
        for (const u of Object.values(m.modelUsage || {}) as any[]) if (u.contextWindow) sink.info({ ctxMax: u.contextWindow });
        const text = typeof m.result === "string" ? m.result : (m.errors || []).join("\n"),
          limit = m.is_error && (m.api_error_status === 429 || /hit your .*limit|usage limit|limit reached/i.test(text));
        if (m.is_error && m.stop_reason === "refusal" && !limit) {
          const mine = this.byOwner, // then it is over because the owner writes anew, and that is no fault
            stop = this.stop();
          this.over();
          return sink.turnEnd(mine ? { cancelled: true } : { error: stopped(stop), stop });
        }
        this.over();
        sink.turnEnd({
          error:
            m.is_error && !/interrupted/i.test(m.terminal_reason || "") && m.subtype !== "error_during_execution"
              ? clip(text || m.subtype, 400)
              : undefined,
          limit,
          resetsAt: limit ? this.until : undefined,
          cancelled: m.subtype === "error_during_execution",
        });
        return;
      }
    }
  }
  private over() {
    this.clearWait();
    this.turn = turn();
    this.check = undefined;
    this.byOwner = false;
    this.made.clear();
    // Its question ends with the turn, whoever has ended that. Those of helpers in the background stay open.
    const n = this.asks.size;
    for (const [k, a] of this.asks) if (a.pending.type === "flag") this.asks.delete(k);
    if (this.asks.size < n) this.o.sink.pending([...this.asks.values()].map((a) => a.pending));
  }
  /** What has been done in this turn. A step counts when its results are there: they are what goes to the model next. */
  private follow(m: any) {
    const l: any[] = Array.isArray(m.message?.content) ? m.message.content : [];
    if (m.type === "user") {
      if (l.some((b) => b.type === "tool_result")) {
        this.turn.step = this.turn.call.titles;
        if (this.turn.on && !this.asks.size) this.armWait();
      }
      return;
    }
    if (!this.turn.on) this.turn = turn(true);
    if (m.message?.id !== this.turn.call.msg) this.turn.call = { msg: m.message?.id, titles: [] };
    for (const b of l) if (b.type === "tool_use") this.turn.call.titles.push(describeTool(b.name, b.input).title || b.name);
  }
  private stop(): Stop {
    const { step, asked } = this.turn;
    return { model: this.o.model, ...this.check, ...(step.length ? { step } : asked ? {} : { alone: true }) };
  }
  /** Claude Code takes back what a model had begun to say before it was stopped. */
  private takeBack(uuids: unknown) {
    for (const u of Array.isArray(uuids) ? uuids : []) for (const id of this.made.get(u) || []) this.o.sink.drop(id);
  }
  private describe(m: any) {
    const t = (m.message?.content || []).find((b: any) => b.type === "tool_use");
    if (!t) return "Writing";
    const v = describeTool(t.name, t.input);
    return clip(`${VERB[v.kind] || "Using"} ${v.title}`, 90);
  }
  private system(m: any) {
    const { sink } = this.o;
    if (m.subtype === "init") sink.info({ nativeId: m.session_id, model: m.model, access: claudeAccess(m.permissionMode), cwd: m.cwd });
    else if (m.subtype === "status") {
      if (m.permissionMode) {
        this.o.access = claudeAccess(m.permissionMode);
        sink.info({ access: this.o.access });
      }
      if (m.status === "compacting") {
        sink.status("working", "Compacting context");
        this.armWait();
      } else if (m.status === "requesting") {
        sink.status("working", "Waiting for Claude");
        this.armWait();
      }
    } else if (m.subtype === "api_retry") {
      // The live retry is api_retry. Its record on disk is api_error and already has its own transcript note.
      if (m.parent_tool_use_id || !this.turn.on || this.asks.size) return;
      this.clearWait();
      const why = m.error_status ? `Claude returned HTTP ${m.error_status}` : "No reply from Claude";
      sink.status("working", retryLabel(why, m.attempt, m.max_retries));
    } else if (m.subtype === "task_started") {
      this.tasks.set(m.task_id, {
        id: m.task_id,
        kind: /agent|workflow/.test(m.task_type || (m.subagent_type ? "agent" : "")) ? "agent" : "shell",
        text: clip(String(m.description || "Command"), 200),
        at: Date.now(),
        tool: m.tool_use_id,
        back: m.is_backgrounded !== false,
      });
      this.told();
    } else if (m.subtype === "task_progress") {
      const t = this.tasks.get(m.task_id),
        n = m.usage?.total_tokens;
      if (!t || !n) return;
      t.tokens = n;
      this.told();
    } else if (m.subtype === "task_updated") {
      const t = this.tasks.get(m.task_id),
        p = m.patch || {};
      if (!t) return;
      if (/^(completed|failed|killed)$/.test(p.status || "")) this.tasks.delete(m.task_id);
      else {
        if (p.is_backgrounded !== undefined) t.back = p.is_backgrounded;
        if (p.description) t.text = clip(String(p.description), 200);
      }
      this.told();
    } else if (m.subtype === "task_notification") {
      this.tasks.delete(m.task_id);
      this.told();
    } else {
      if (m.subtype === "compact_boundary" && !m.parent_tool_use_id) sink.info({ ctxUsed: afterSummary(m.compact_metadata) });
      if (m.subtype === "model_refusal_no_fallback") this.check = { model: m.original_model, category: m.api_refusal_category };
      if (m.subtype === "model_refusal_fallback") {
        this.takeBack(m.retracted_message_uuids);
        if (m.scope !== "local") sink.info({ model: m.fallback_model });
      }
      const c = this.tr.live(m);
      if (c.length) sink.items(c);
    }
  }
  /** Helpers that work now, also those the turn waits for. */
  helpers() {
    return [...this.tasks.values()].filter((t) => t.kind === "agent").map(({ back, ...t }) => t);
  }
  /**
   * From how many tokens on Claude Code summarizes the conversation and those of its helpers, from their next step on. Null: as the owner has
   * set it. Settings are the only ones that a running agent takes over, and this one it takes from their environment part.
   */
  async window(tokens: number | null) {
    const v = tokens ?? (this.o.compactAt || null);
    await this.ask({ subtype: "apply_flag_settings", settings: { env: { [WINDOW]: v === null ? null : String(v) } } }, 8000);
  }
  /** Summarizes an idle conversation. It ends like a turn. */
  async compact(keep: string) {
    this.o.sink.status("working", "Compacting context");
    this.write({
      type: "user",
      uuid: crypto.randomUUID(),
      message: { role: "user", content: [{ type: "text", text: `/compact ${keep}` }] },
      parent_tool_use_id: null,
      session_id: "",
    });
  }
  jobs() {
    return [...this.tasks.values()].filter((t) => t.back).map(({ back, ...t }) => t);
  }
  private told() {
    this.o.sink.info({ background: this.jobs().length });
  }
  async rewind(message: string, dry: boolean): Promise<Rewound> {
    const r = await this.ask({ subtype: "rewind_files", user_message_id: message, dry_run: dry }, 30_000);
    return { can: !!r.canRewind, why: r.error, files: r.filesChanged || [], add: r.insertions || 0, del: r.deletions || 0 };
  }
  async stopJob(id: string) {
    await this.ask({ subtype: "stop_task", task_id: id }, 8000);
    // Its end is reported by itself. Should that stay away, it must not look as if it went on.
    setTimeout(() => this.tasks.delete(id) && this.told(), 3000);
  }
  private stream(m: any) {
    const e = m.event,
      id = m.api_message_id || e.message?.id || this.block?.msg || "";
    if (e.type === "content_block_start") {
      this.stopFlush();
      this.block = { msg: id, index: e.index, type: e.content_block.type, text: "" };
      if (e.content_block.type === "tool_use") this.o.sink.status("working", `Preparing ${e.content_block.name}`);
      else if (e.content_block.type === "thinking") this.o.sink.status("working", "Thinking");
      else this.o.sink.status("working", "Writing");
    } else if (e.type === "content_block_delta" && this.block) {
      const d = e.delta;
      const t = d.type === "text_delta" ? d.text : d.type === "thinking_delta" ? d.thinking : "";
      if (!t) return;
      this.block.text += t;
      this.flush ??= setTimeout(() => {
        this.flush = null;
        this.partial();
      }, 45);
    }
  }
  private partial() {
    const b = this.block;
    if (!b?.text) return;
    const it = {
      k: b.type === "thinking" ? "think" : "text",
      id: `${b.msg}:${b.index}`,
      ts: Date.now(),
      text: b.text,
      partial: true,
    } as Item;
    const old = this.tr.get(it.id);
    if (old) it.ts = old.ts;
    const c = this.tr.upsert([it]);
    if (c.length) this.o.sink.items(c);
  }
  private until: number | null = null;
  private stopFlush() {
    if (this.flush) {
      clearTimeout(this.flush);
      this.flush = null;
    }
  }
  private clearWait() {
    this.waitSeq++;
    if (this.wait) {
      clearTimeout(this.wait);
      this.wait = null;
    }
  }
  /**
   * When packets to Anthropic are silently dropped, macOS waits ~75 s before TCP connect times out and Claude Code emits
   * api_retry. After a short silence on a local session, probe once so the user sees why there is no reply.
   */
  private armWait() {
    if (this.o.place || !probeUrl()) return;
    this.clearWait();
    const seq = this.waitSeq;
    this.wait = setTimeout(() => {
      this.wait = null;
      if (this.waitSeq !== seq || !this.alive || !this.turn.on || this.asks.size) return;
      claudeReachable(true)
        .then((ok) => {
          if (this.waitSeq !== seq || !this.alive || !this.turn.on || this.asks.size) return;
          if (!ok) this.o.sink.status("working", "Couldn’t reach Claude · waiting to retry");
          else this.armWait();
        })
        .catch(() => {});
    }, silenceWait());
  }

  // ------------------------------------------------------------ approvals and questions
  private request(m: any) {
    const r = m.request,
      id = m.request_id;
    if (r.subtype === "hook_callback") {
      const mine = r.callback_id === "guard",
        why = mine ? this.o.guard?.(r.input?.tool_name || "", r.input?.tool_input) : undefined,
        hint = mine && !why ? this.o.hint?.(r.input?.agent_id) : undefined,
        say = why
          ? { permissionDecision: "deny", permissionDecisionReason: why }
          : hint
            ? { additionalContext: hint } // no word about permission: that stays as it is
            : null;
      return this.reply(id, say ? { hookSpecificOutput: { hookEventName: "PreToolUse", ...say } } : {});
    }
    if (r.subtype === "request_user_dialog" && r.dialog_kind === DIALOG) {
      const q = r.payload || {};
      this.check = { model: q.originalModel, to: q.fallbackModel, category: q.apiRefusalCategory };
      const pending = { id, at: Date.now(), ...card(this.stop()) };
      this.asks.set(id, { req: r, pending, suggestions: [] });
      return this.emitPending();
    }
    if (r.subtype !== "can_use_tool") {
      if (r.subtype === "elicitation") return this.reply(id, { action: "decline" });
      return this.write({
        type: "control_response",
        response: { subtype: "error", request_id: id, error: `Baton does not support ${r.subtype}` },
      });
    }
    const suggestions: any[][] = [];
    let pending: Pending;
    const at = Date.now(),
      v = describeTool(r.tool_name, r.input);
    if (r.tool_name === "AskUserQuestion") {
      pending = {
        id,
        at,
        type: "question",
        title: r.input.questions?.length > 1 ? `${r.input.questions.length} questions` : "Question",
        choices: [{ id: "deny", label: "Skip", kind: "deny" }],
        questions: (r.input.questions || []).map((q: any) => ({
          id: q.question,
          header: q.header,
          question: q.question,
          multi: !!q.multiSelect,
          allowOther: true,
          options: (q.options || []).map((o: any) => ({ label: o.label, desc: o.description, preview: o.preview })),
        })),
      };
    } else if (r.tool_name === "ExitPlanMode") {
      pending = {
        id,
        at,
        type: "plan",
        title: "Plan ready for review",
        plan: r.input.plan || lastText(this.tr.items),
        choices: [
          ...(
            [
              ["auto", "Auto", "Works on its own and asks only when it is risky"],
              ["edits", "Edits", "Edits freely, asks before commands"],
              ["ask", "Ask", "Asks before every edit and command"],
            ] as const
          )
            .filter(([level]) => this.may(level))
            .map(([level, name, hint], n): Choice => ({
              id: `plan:${level}`,
              label: `Approve · ${name}`,
              kind: n ? "always" : "allow",
              hint,
            })),
          { id: "deny", label: "Keep planning", kind: "deny" },
        ],
      };
    } else {
      const choices: Choice[] = [{ id: "allow", label: "Allow", kind: "allow" }],
        s: any[] = r.permission_suggestions || [];
      const rules = s.filter((x) => x.type !== "setMode"),
        modes = s.filter((x) => x.type === "setMode" && this.may(claudeAccess(x.mode)));
      if (rules.length) {
        const names = rules.flatMap((x) =>
            (x.rules || []).map((y: any) => (y.ruleContent ? `${y.toolName}(${y.ruleContent})` : y.toolName)),
          ),
          dirs = rules.flatMap((x) => x.directories || []);
        const where = rules.some((x) => /Settings$/.test(x.destination)) ? "in this project" : "in this session";
        choices.push({
          id: `s${suggestions.push(rules) - 1}`,
          label: `Always ${where}`,
          kind: "always",
          hint: clip([...names, ...dirs].join(", "), 160),
        });
      }
      for (const x of modes)
        choices.push({
          id: `s${suggestions.push([x]) - 1}`,
          label: x.mode === "acceptEdits" ? "Accept all edits" : `Switch to ${x.mode}`,
          kind: "always",
        });
      choices.push({ id: "deny", label: "Deny", kind: "deny" });
      pending = {
        id,
        at,
        type: "permission",
        tool: r.display_name || r.tool_name,
        title: v.title || r.description || r.tool_name,
        detail: v.input || v.detail || (v.files ? undefined : clip(JSON.stringify(r.input, null, 1), 3000)),
        files: v.files,
        reason: r.decision_reason || (r.blocked_path && `Outside the working folder: ${r.blocked_path}`) || undefined,
        choices,
      };
    }
    this.asks.set(id, { req: r, pending, suggestions });
    this.emitPending();
  }
  private emitPending() {
    const l = [...this.asks.values()].map((a) => a.pending);
    this.o.sink.pending(l);
    if (l.length) {
      this.clearWait();
      this.o.sink.status(
        "waiting",
        l[0].type === "question"
          ? "Question for you"
          : l[0].type === "plan"
            ? "Plan ready"
            : l[0].type === "flag"
              ? "Stopped by a safety check"
              : `Wants to use ${l[0].tool}`,
      );
    } else if (this.alive) {
      this.o.sink.status("working");
      if (this.turn.on) this.armWait();
    }
  }
  private reply(id: string, response: any) {
    this.write({ type: "control_response", response: { subtype: "success", request_id: id, response } });
  }
  /** Nothing lifts an agent on a shared machine above the level that is allowed there, also not the owner's click on a plan. */
  private may(level: Access) {
    if (this.o.private) return level === "ask" || level === "plan";
    return !this.o.place || away.cap(this.o.place, level) === level;
  }
  async answer(id: string, a: Answer) {
    const q = this.asks.get(id);
    if (!q) throw new Error("This request is no longer open");
    if (a.choice !== "deny" && q.pending.type !== "question" && !q.pending.choices.some((c) => c.id === a.choice))
      throw new Error("This was not one of the answers");
    const input = q.req.input;
    if (q.pending.type === "flag") {
      this.byOwner = a.choice !== "switch";
      this.reply(id, this.byOwner ? { behavior: "cancelled" } : { behavior: "completed", result: SWITCH });
    } else if (a.choice === "deny")
      this.reply(id, {
        behavior: "deny",
        message:
          a.text?.trim() ||
          (q.pending.type === "question"
            ? "The user skipped the questions. Continue with your best judgment."
            : q.pending.type === "plan"
              ? "The user wants to keep planning."
              : "The user declined this action."),
        interrupt: false,
      });
    else if (q.pending.type === "question") this.reply(id, { behavior: "allow", updatedInput: { ...input, answers: a.answers || {} } });
    else if (a.choice.startsWith("plan:")) {
      const mode = a.choice === "plan:auto" ? "auto" : a.choice === "plan:edits" ? "acceptEdits" : "default";
      this.reply(id, { behavior: "allow", updatedInput: input, updatedPermissions: [{ type: "setMode", mode, destination: "session" }] });
      this.o.access = claudeAccess(mode);
      this.o.sink.info({ access: this.o.access });
    } else {
      const s = /^s(\d+)$/.exec(a.choice);
      this.reply(id, { behavior: "allow", updatedInput: input, ...(s ? { updatedPermissions: q.suggestions[+s[1]] } : {}) });
      const mode = s && q.suggestions[+s[1]].find((x) => x.type === "setMode")?.mode;
      if (mode) {
        this.o.access = claudeAccess(mode);
        this.o.sink.info({ access: this.o.access });
      }
    }
    this.asks.delete(id);
    this.emitPending();
  }
}
const lastText = (l: Item[]) => {
  for (let i = l.length - 1; i >= 0; i--) if (l[i].k === "text") return (l[i] as any).text as string;
  return "";
};
export const VERB: Record<string, string> = {
  shell: "Running",
  edit: "Editing",
  write: "Writing",
  read: "Reading",
  search: "Searching",
  web: "Looking up",
  agent: "Delegating",
  todo: "Updating tasks:",
  plan: "Planning",
  ask: "Asking",
  mcp: "Using",
  other: "Using",
};

/** Asks Claude Code something about itself: no model call, no saved session. Gives the answer to the last request. */
async function askClaude(
  a: Account,
  bin: string,
  requests: Record<string, unknown>[],
  args: string[] = [],
  cwd = process.env.HOME,
): Promise<any> {
  const p = Bun.spawn(
      [bin, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", ...args],
      { cwd, env: agentEnv(accountEnv(a)), stdin: "pipe", stdout: "pipe", stderr: "ignore" },
    ),
    last = String(requests.length - 1);
  const kill = setTimeout(() => p.kill(), 20000);
  try {
    requests.forEach((request, i) => p.stdin.write(JSON.stringify({ type: "control_request", request_id: String(i), request }) + "\n"));
    p.stdin.flush();
    return await new Promise<any>((ok, no) => {
      jsonLines(p.stdout, (m) => {
        if (m.type !== "control_response") return;
        if (m.response.subtype !== "success") no(new Error(String(m.response.error)));
        else if (m.response.request_id === last) ok(m.response.response);
      }).then(() => no(new Error("closed")), no);
    });
  } finally {
    clearTimeout(kill);
    try {
      p.stdin.end();
    } catch {}
    setTimeout(() => p.exitCode === null && p.kill(), 3000);
  }
}
const INIT = { subtype: "initialize", hooks: null };
/** Model and command list of an account, without a model call or a saved session. */
export async function probeClaude(a: Account): Promise<AccountCaps> {
  const none = (error: string): AccountCaps => ({ models: [], commands: [], access: [], at: Date.now(), error }),
    bin = which(a.bin);
  if (!bin) return none("Claude Code is not installed");
  try {
    return capsFromInit(await askClaude(a, bin, [INIT]));
  } catch (e: any) {
    return none(String(e.message || e));
  }
}
/**
 * What Claude Code says about the limits of the subscription, in percent. Only what is understood is taken: a window that is missing or looks
 * different is left out, so that it goes stale instead of showing a wrong number. Null without a subscription, for example with an API key.
 */
export function usageOf(r: any): { plan?: string; windows: { id: string; used: number; resetsAt: number | null; span: number }[] } | null {
  const l = r?.rate_limits;
  if (!r?.rate_limits_available || !l) return null;
  const windows: { id: string; used: number; resetsAt: number | null; span: number }[] = [],
    add = (w: { id: string; span: number }, used: unknown, resets: unknown) => {
      const at = resets == null ? null : Date.parse(String(resets));
      if (typeof used === "number" && used >= 0 && used <= 100 && !Number.isNaN(at)) windows.push({ ...w, used, resetsAt: at });
    };
  for (const [k, w] of Object.entries(WINDOWS)) if (l[k]) add(w, l[k].utilization_precise ?? l[k].utilization, l[k].resets_at);
  const fable = (Array.isArray(l.limits) ? l.limits : []).find(
    (x: any) => x?.kind === "weekly_scoped" && /^fable\b/i.test(x.scope?.model?.display_name || ""),
  );
  if (fable) add({ id: "claude.weekly.fable", span: 10080 }, fable.percent_precise ?? fable.percent, fable.resets_at);
  const plan = typeof r.subscription_type === "string" && r.subscription_type;
  return { plan: plan ? `Claude ${plan[0].toUpperCase()}${plan.slice(1)}` : undefined, windows };
}
/** The limits of an account. Without its settings, hooks and servers, in an empty folder: this runs every few minutes. */
export async function claudeUsage(a: Account) {
  const bin = which(a.bin);
  if (!bin) return null;
  const bare = ["--strict-mcp-config", "--setting-sources", ""];
  return usageOf(await askClaude(a, bin, [INIT, { subtype: "get_usage" }], bare, ensureDir(join(DATA, "probe"))));
}
