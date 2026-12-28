// Unified Suggestions engine ("Continue / Resume" + "Something New") powered by History.md + a fast 2-turn read-only verification pass.
// Always uses the same configured Claude model (Sonnet or Opus) on the soonest-expiring Claude subscription, on the
// account of an institution only if the owner has allowed that (policy.ts, `unasked`), and never exposes private sessions, pictures, credentials, or closed research paths.
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { LONG } from "./calls.ts";
import { prefs } from "./config.ts";
import { db, kv } from "./db.ts";
import { framed } from "./digest.ts";
import * as history from "./history.ts";
import * as hub from "./hub.ts";
import { ideaOf, openIdeas } from "./ideas.ts";
import { NoAnswer, onceSteps } from "./oneshot.ts";
import type { ContinueSuggestion, FreshSuggestion, HistoryEntry, Session, SuggestAction, SuggestScope, SuggestState } from "./types.ts";
import { DATA, HOME, WARY, agentEnv, clip, expand, log, now, oneLine, rid, run, tilde, within } from "./util.ts";
import { bare } from "./wording.ts";

const MAX_HISTORY_CHARS = 160_000;
const MAX_CHECKS = 6;
const CLOSED_PATH = /(^|\/)(sealed-runs|embargo)(\/|$)/i;
const fault = (why: string) => Object.assign(new Error(why), { expected: true });

export const SUGGEST_SYSTEM = `You help the owner decide what productive AI agent work to run right now, based on their Baton Session History and a Live Snapshot.

You produce BOTH:
1. Up to 3 **Continue / Resume** options: past sessions (or a merge of multiple sessions, or an unstarted Idea) that genuinely still have unfinished, high-leverage work worth pursuing now.
2. Up to 3 **Something New** options: concrete, non-generic new session ideas (small app improvements, research directions, useful tools, workflow/Mac optimizations, CV/portfolio updates, etc.) grounded directly in patterns or unmet needs from the owner's real past sessions.

CRITICAL RULES:
- **Never suggest already-completed, blocked, superseded, or currently active work.** Check the Live Snapshot (active sessions, recent git commits, open ideas) carefully.
- **Respect autonomous research sessions with live timers.** If a session is marked AUTONOMOUS / TIMER-ARMED in the Live Snapshot, do NOT suggest interrupting it to poke its simulations; only surface human decisions genuinely waiting on the owner (if any), or choose other sessions.
- **Avoid cold-cache blowups.** If a target session is marked COLD and >= 200k tokens, choose action "handoff" (new session with Handoff) rather than "send" (sending directly into the old session).
- **Use verification before finalizing when anything could be stale!** In Turn 1, if you suspect an unlinked later session or git commit might have resolved an open thread (or a /tmp file or artifact might already be gone/scored), request up to 6 lightweight read-only checks FIRST instead of guessing:
  {
    "checks": [
      { "type": "fts", "query": "search terms across Baton sessions" },
      { "type": "session_tail", "uid": "account:session-id" },
      { "type": "git_log", "path": "~/path/to/repo" },
      { "type": "path_exists", "path": "/path/to/check" }
    ]
  }
- Otherwise (or after receiving check results), return ONLY the final JSON object (no markdown fences, no prose outside JSON):
{
  "continue": [
    {
      "title": "Short crisp title (max 80 chars)",
      "action": "send | handoff | merge | idea",
      "uids": ["exact session UID(s) from History; empty only if action is 'idea'"],
      "ideaId": "exact idea id ONLY when action is 'idea'",
      "why": "1-2 concrete sentences explaining why this is high-leverage right now and not already resolved.",
      "verified": "Optional brief note of what checks/snapshot confirmed",
      "cwd": "~/canonical/project/folder",
      "prompt": "Ready-to-send opening prompt for the agent (specific, concrete, referencing exact files/decisions)"
    }
  ],
  "fresh": [
    {
      "title": "Short crisp title (max 80 chars)",
      "kind": "app | research | workflow | personal | tool",
      "why": "1-2 concrete sentences explaining the unmet need or opportunity spotted across past sessions.",
      "basedOn": ["1-4 exact session UIDs from History that prompted this idea"],
      "cwd": "~/canonical/project/folder",
      "prompt": "Ready-to-send opening prompt for a new session"
    }
  ]
}

Every "fresh" suggestion MUST cite at least 1 real session UID from History in "basedOn". Never invent UIDs, file paths, or commits.`;

// ---------------------------------------------------------------- live snapshot (zero LLM cost)
const fmtDate = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function hasLiveTimer(s: Session): boolean {
  const t = now() - 60_000;
  return !!s.timers?.some((x) => x.at >= t);
}

function isColdLarge(s: Session): boolean {
  return (s.ctxUsed || 0) >= LONG && (!s.warm || s.warm <= now());
}

async function gitPulse(roots: string[]): Promise<string[]> {
  const unique = [...new Set(roots.filter((r) => r && existsSync(r) && !CLOSED_PATH.test(r)))].slice(0, 6);
  const out = await Promise.all(
    unique.map(async (root) => {
      const r = await run(["git", ...WARY, "-C", root, "log", "-n", "8", "--oneline"], {
        env: { ...agentEnv(), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
        timeout: 3000,
        max: 1200,
      });
      if (r.code !== 0 || !r.out.trim()) return null;
      return `Repo ${tilde(root)}:\n${r.out
        .trim()
        .split("\n")
        .map((l) => `  ${l}`)
        .join("\n")}`;
    }),
  );
  return out.filter((x): x is string => !!x);
}

export async function buildLiveSnapshot(entries: HistoryEntry[]): Promise<string> {
  const t = now();
  const lines: string[] = ["# Live Snapshot (Real-Time State)", `- **Current local time**: ${fmtDate(t)}`];

  const all = hub.all().filter((s) => !s.private && !hub.isPrivate(s.uid));
  const active = all.filter((s) => s.status === "working" || s.status === "waiting" || s.status === "starting");
  lines.push("\n## Active Sessions Right Now (DO NOT re-suggest work already in progress)");
  if (active.length) {
    for (const s of active) {
      lines.push(
        `- \`${s.uid}\` (${s.title}) — ${s.status}${s.statusText ? `: ${s.statusText}` : ""}${s.from ? ` [from idea ${(s.ideas || [s.from]).join(", ")}]` : ""}`,
      );
    }
  } else {
    lines.push("- None currently running.");
  }

  const autonomous = all.filter((s) => hasLiveTimer(s));
  if (autonomous.length) {
    lines.push("\n## Autonomous Sessions With Live Timers (DO NOT INTERRUPT — surface human decisions only)");
    for (const s of autonomous) {
      const nextTimers = (s.timers || [])
        .filter((x) => x.at >= t - 60_000)
        .map((x) => `${fmtDate(x.at)} (${oneLine(x.text, 80)})`)
        .join("; ");
      lines.push(`- \`${s.uid}\` (${s.title}): timers at ${nextTimers}`);
    }
  }

  const openCache = entries
    .filter((e) => ["open-next-steps", "waiting-on-user", "paused-or-interrupted"].includes(e.status))
    .slice(0, 20)
    .map((e) => {
      const s = hub.view(e.uid);
      if (!s || s.private) return null;
      const cold = isColdLarge(s) ? "COLD >=200k (use handoff)" : s.warm && s.warm > t ? "warm" : "small/idle";
      return `- \`${e.uid}\` (${e.title}): ctx=${Math.round((s.ctxUsed || 0) / 1000)}k, ${cold}${hasLiveTimer(s) ? ", AUTONOMOUS-TIMER" : ""}`;
    })
    .filter((x): x is string => !!x);
  if (openCache.length) {
    lines.push("\n## Open Session Cache Hints", ...openCache);
  }

  const ideas = openIdeas().slice(0, 15);
  if (ideas.length) {
    lines.push("\n## Unstarted Open Ideas (eligible for action='idea')");
    for (const i of ideas) {
      lines.push(`- id=\`${i.id}\` | "${i.title}" (${i.category || "Notes"}): ${oneLine(i.step || i.text, 140)}`);
    }
  }

  const repoRoots = entries.map((e) => history.gitRoot(e.project || e.cwd)).filter(Boolean);
  const pulse = await gitPulse(repoRoots);
  if (pulse.length) {
    lines.push("\n## Recent Git HEADs of Active Repositories", ...pulse);
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------- safe read-only verification checks
interface CheckReq {
  type: "fts" | "session_tail" | "git_log" | "path_exists";
  query?: string;
  uid?: string;
  path?: string;
}

function safeCheckPath(raw: string): string | null {
  const p = expand(String(raw || "").trim());
  if (!p.startsWith("/") || CLOSED_PATH.test(p)) return null;
  if (!within(p, HOME) && !within(p, "/tmp") && !within(p, "/private/tmp")) return null;
  // Never inspect Baton credentials/key files or private session folders.
  if (within(p, DATA) && !within(p, `${DATA}/handoffs`) && p !== history.HISTORY_FILE) return null;
  if (existsSync(p)) {
    try {
      const real = realpathSync(p);
      if (CLOSED_PATH.test(real)) return null;
      if (!within(real, HOME) && !within(real, "/tmp") && !within(real, "/private/tmp")) return null;
      return real;
    } catch {
      return null;
    }
  }
  return p;
}

export async function runCheck(req: CheckReq): Promise<string> {
  if (req.type === "fts") {
    const q = String(req.query || "")
      .replace(/[^\p{L}\p{N}_-]+/gu, " ")
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 6)
      .map((w) => `"${w}"`)
      .join(" AND ");
    if (!q) return "FTS: empty query";
    try {
      const rows = db
        .query(
          "SELECT m.uid, m.role, m.ts, snippet(fts,0,'[',']','…',14) snip FROM fts JOIN ftsmap m ON m.rowid=fts.rowid WHERE fts MATCH ? ORDER BY m.ts DESC LIMIT 6",
        )
        .all(q) as { uid: string; role: string; ts: number; snip: string }[];
      const visible = rows.filter((r) => {
        const s = hub.view(r.uid);
        return s && !s.private && !hub.isPrivate(r.uid);
      });
      if (!visible.length) return `FTS(${req.query}): no matches`;
      return `FTS(${req.query}):\n` + visible.map((r) => `  - ${r.uid} (${fmtDate(r.ts)}, ${r.role}): ${oneLine(r.snip, 160)}`).join("\n");
    } catch {
      return `FTS(${req.query}): query error`;
    }
  }

  if (req.type === "session_tail") {
    const uid = String(req.uid || "").trim();
    const s = hub.view(uid);
    if (!s || s.private || hub.isPrivate(uid)) return `session_tail(${uid}): not accessible`;
    try {
      const tr = await hub.transcript(uid, true);
      const users = tr.items.filter((x): x is Extract<typeof x, { k: "user" }> => x.k === "user" && !!x.text.trim()).slice(-2);
      const texts = tr.items.filter((x): x is Extract<typeof x, { k: "text" }> => x.k === "text" && !!x.text.trim()).slice(-2);
      const out = [`session_tail(${uid} · ${s.title} · ${s.status} · updated ${fmtDate(s.updated)}):`];
      for (const u of users) out.push(`  [U ${fmtDate(u.ts)}] ${clip(bare(framed(u.text)), 400)}`);
      for (const a of texts) out.push(`  [A ${fmtDate(a.ts)}] ${clip(a.text, 700)}`);
      if (!users.length && !texts.length) out.push("  (empty transcript: 0 messages)");
      return out.join("\n");
    } catch (e) {
      return `session_tail(${uid}): error (${(e as Error).message})`;
    }
  }

  if (req.type === "git_log") {
    const p = safeCheckPath(req.path || "");
    if (!p || !existsSync(p)) return `git_log(${req.path}): path not found or not allowed`;
    const r = await run(["git", ...WARY, "-C", p, "log", "-n", "15", "--oneline"], {
      env: { ...agentEnv(), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
      timeout: 3000,
      max: 2000,
    });
    return r.code === 0 && r.out.trim() ? `git_log(${tilde(p)}):\n${r.out.trim()}` : `git_log(${req.path}): not a git repo or no commits`;
  }

  if (req.type === "path_exists") {
    const p = safeCheckPath(req.path || "");
    if (!p) return `path_exists(${req.path}): path not allowed`;
    if (!existsSync(p)) return `path_exists(${tilde(p)}): DOES NOT EXIST`;
    try {
      const st = statSync(p);
      if (st.isDirectory()) {
        const names = readdirSync(p)
          .filter((n) => !CLOSED_PATH.test(n))
          .slice(0, 20);
        return `path_exists(${tilde(p)}): DIRECTORY (mtime ${fmtDate(st.mtimeMs)}, ${names.length} shown): ${names.join(", ")}`;
      }
      return `path_exists(${tilde(p)}): FILE (${st.size} bytes, mtime ${fmtDate(st.mtimeMs)})`;
    } catch {
      return `path_exists(${tilde(p)}): unreadable`;
    }
  }

  return `Unknown check type: ${String((req as any).type)}`;
}

// ---------------------------------------------------------------- JSON parsing & validation
function extractJson(raw: string): any {
  const s = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const candidate = fenced ? fenced[1].trim() : s;
  const a = candidate.indexOf("{"),
    z = candidate.lastIndexOf("}");
  if (a < 0 || z <= a) throw new Error("Expected a JSON object");
  return JSON.parse(candidate.slice(a, z + 1));
}

function defaultCwdFor(uids: string[], fallback = ""): string {
  const clean = expand(fallback || "");
  if (clean && existsSync(clean)) return clean;
  for (const uid of uids) {
    const e = history.getEntry(uid);
    if (e?.project && existsSync(e.project)) return e.project;
    const s = hub.view(uid);
    if (s?.cwd && existsSync(s.cwd)) return s.cwd;
  }
  return HOME;
}

export function validateSuggestions(o: any, knownUids: Set<string>): { continue: ContinueSuggestion[]; fresh: FreshSuggestion[] } {
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("Response must be a JSON object");
  if (!Array.isArray(o.continue) || !Array.isArray(o.fresh)) throw new Error("Response must include 'continue' and 'fresh' arrays");

  const validActions = new Set<SuggestAction>(["send", "handoff", "merge", "idea"]);
  const cont: ContinueSuggestion[] = [];
  for (const raw of o.continue.slice(0, 3)) {
    if (!raw || typeof raw !== "object") continue;
    const title = oneLine(String(raw.title || ""), 100);
    const why = clip(String(raw.why || "").trim(), 450);
    const prompt = clip(String(raw.prompt || "").trim(), 4000);
    let action = String(raw.action || "").trim() as SuggestAction;
    if (!title || !why || !prompt || !validActions.has(action)) continue;

    const uids: string[] = Array.isArray(raw.uids)
      ? [
          ...new Set<string>(
            (raw.uids as unknown[])
              .map((x) => String(x).trim())
              .filter((u) => {
                const s = hub.view(u);
                return !!s && !s.private && !hub.isPrivate(u);
              }),
          ),
        ]
      : [];
    const ideaId = raw.ideaId ? String(raw.ideaId).trim() : undefined;

    if (action === "idea") {
      if (!ideaId || !ideaOf(ideaId)) continue;
    } else {
      if (!uids.length) continue;
      if (action === "merge" && uids.length < 2) action = "handoff";
      // Protect cold >= 200k sessions and autonomous timer-armed sessions from unsafe direct `send`.
      if (action === "send") {
        const s = hub.view(uids[0])!;
        if (isColdLarge(s) || hasLiveTimer(s)) action = "handoff";
      }
    }

    cont.push({
      id: rid(8),
      title,
      action,
      uids,
      ...(ideaId ? { ideaId } : {}),
      why,
      ...(raw.verified ? { verified: oneLine(String(raw.verified), 180) } : {}),
      cwd: defaultCwdFor(uids, String(raw.cwd || "")),
      prompt,
    });
  }

  const fresh: FreshSuggestion[] = [];
  for (const raw of o.fresh.slice(0, 3)) {
    if (!raw || typeof raw !== "object") continue;
    const title = oneLine(String(raw.title || ""), 100);
    const why = clip(String(raw.why || "").trim(), 450);
    const prompt = clip(String(raw.prompt || "").trim(), 4000);
    const kind = oneLine(String(raw.kind || "workflow"), 30);
    const basedOn: string[] = Array.isArray(raw.basedOn)
      ? [...new Set<string>((raw.basedOn as unknown[]).map((x) => String(x).trim()).filter((u) => knownUids.has(u) && !hub.isPrivate(u)))]
      : [];
    if (!title || !why || !prompt || !basedOn.length) continue;

    fresh.push({
      id: rid(8),
      title,
      kind,
      why,
      basedOn: basedOn.slice(0, 5),
      cwd: defaultCwdFor(basedOn, String(raw.cwd || "")),
      prompt,
    });
  }

  if (!cont.length && !fresh.length) {
    throw new Error(
      "At least one valid 'continue' (with real session uids or ideaId) or 'fresh' (with real basedOn uids) suggestion is required",
    );
  }
  return { continue: cont, fresh };
}

// ---------------------------------------------------------------- state & execution
let current: SuggestState = { state: "idle", scope: "all", continue: [], fresh: [] };
let inflight: Promise<SuggestState> | null = null;

const emit = () => hub.emit({ t: "suggest", state: current });

export function state(): SuggestState {
  return current;
}

/** Removes an acted-on or dismissed suggestion from the persisted list and syncs all clients. */
export function dismiss(id: string): SuggestState {
  if (!id) return current;
  const cont = current.continue.filter((x) => x.id !== id);
  const fresh = current.fresh.filter((x) => x.id !== id);
  if (cont.length === current.continue.length && fresh.length === current.fresh.length) return current;
  current =
    !cont.length && !fresh.length && current.state === "ok"
      ? { state: "idle", scope: current.scope, continue: [], fresh: [] }
      : { ...current, continue: cont, fresh };
  kv.set("lastSuggest", current);
  emit();
  return current;
}

export function beginSuggest() {
  const saved = kv.get<SuggestState>("lastSuggest");
  if (saved && saved.state === "ok") current = saved;
}

export async function suggest(scope: SuggestScope = "all"): Promise<SuggestState> {
  if (inflight) return inflight;

  const modelPref = prefs.history?.suggestModel || "sonnet";
  const first = history.pickPersonalClaude(modelPref);
  if ("why" in first) throw fault(first.why);

  const prev = current.state === "ok" ? current : null;
  current = {
    state: "catchup",
    scope,
    phaseText: "Updating recent History entries…",
    at: now(),
    continue: prev?.continue || [],
    fresh: prev?.fresh || [],
  };
  emit();

  const job = (async (): Promise<SuggestState> => {
    try {
      // Step 1: Catch up any unrecorded/stale recent or active sessions without disturbing them.
      await history.catchUpForSuggestions(scope);

      const all = history.allEntries();
      const scopeDays = scope === "7d" ? 7 : scope === "30d" ? 30 : undefined;
      const entries = scopeDays ? all.filter((e) => e.updated >= now() - scopeDays * 86400_000) : all;
      if (!entries.length && !openIdeas().length) {
        current = {
          state: "err",
          scope,
          at: now(),
          continue: [],
          fresh: [],
          error: "No History entries yet. Click Update History first to summarize your past sessions.",
        };
        emit();
        return current;
      }

      current = {
        ...current,
        state: "thinking",
        phaseText: `Analyzing ${entries.length} History ${entries.length === 1 ? "entry" : "entries"}…`,
        historyCount: entries.length,
      };
      emit();

      const snapshot = await buildLiveSnapshot(entries);
      let historyMd = history.renderHistoryMd(all, scopeDays);
      if (historyMd.length > MAX_HISTORY_CHARS) {
        historyMd = historyMd.slice(0, MAX_HISTORY_CHARS) + "\n\n[... older entries omitted to fit context ...]";
      }
      const prompt = `SUGGESTION REQUEST (scope=${scope})\n\n${snapshot}\n\n---\n\n${historyMd}`;
      const knownUids = new Set(all.map((e) => e.uid));

      const tried = new Set<string>();
      let lastErr = "Suggestions failed";

      for (;;) {
        const picked = history.pickPersonalClaude(modelPref, tried);
        if ("why" in picked) break;
        const { account: a, model: m } = picked;
        tried.add(a.id);
        let checksRun = 0;

        try {
          const result = await onceSteps<{ continue: ContinueSuggestion[]; fresh: FreshSuggestion[] }>(
            {
              account: a,
              model: m.id,
              effort: m.efforts?.includes("high") ? "high" : undefined,
              system: SUGGEST_SYSTEM,
              text: prompt,
            },
            async (ans, turn) => {
              let parsed: any;
              try {
                parsed = extractJson(ans);
              } catch (e) {
                if (turn >= 2) throw new NoAnswer("The model did not return valid JSON");
                return { reply: `Your answer could not be parsed as JSON (${(e as Error).message}). Return ONLY the JSON object.` };
              }

              // Turn 0: allow the model to request up to 6 read-only core verification checks on the warm cache!
              if (turn === 0 && Array.isArray(parsed.checks) && parsed.checks.length > 0 && !parsed.continue && !parsed.fresh) {
                const reqs = (parsed.checks as CheckReq[]).slice(0, MAX_CHECKS);
                checksRun = reqs.length;
                current = {
                  ...current,
                  state: "verifying",
                  phaseText: `Verifying ${reqs.length} candidate ${reqs.length === 1 ? "detail" : "details"}…`,
                  checksRun,
                };
                emit();
                const outputs = await Promise.all(reqs.map((r) => runCheck(r)));
                return {
                  reply:
                    `VERIFICATION RESULTS:\n\n${outputs.join("\n\n")}\n\n` +
                    `Now return ONLY the final JSON object with "continue" (up to 3) and "fresh" (up to 3). Drop or adjust any candidate invalidated by the verification results.`,
                };
              }

              try {
                return { done: validateSuggestions(parsed, knownUids) };
              } catch (e) {
                if (turn >= 2) throw new NoAnswer((e as Error).message);
                return {
                  reply: `Your JSON could not be used: ${(e as Error).message}\nReturn ONLY the corrected final JSON object with valid session UIDs from History.`,
                };
              }
            },
            3,
          );

          current = {
            state: "ok",
            scope,
            at: now(),
            by: `${m.name} · ${a.label}`,
            account: a.id,
            historyCount: entries.length,
            checksRun,
            continue: result.continue,
            fresh: result.fresh,
          };
          kv.set("lastSuggest", current);
          emit();
          return current;
        } catch (e) {
          if (e instanceof NoAnswer) {
            lastErr = `${a.label}: ${e.message}`;
            if (e.why === "closing" || e.why === "network") break;
            if (e.why === "limit") history.noteLimit(a.id, e.until);
            log("suggest fallback", a.id, e.why, e.message);
            continue;
          }
          lastErr = `${a.label}: ${(e as Error).message || "Suggestions failed"}`;
          log("suggest", a.id, e as Error);
          continue;
        }
      }

      current = {
        state: "err",
        scope,
        at: now(),
        continue: prev?.continue || [],
        fresh: prev?.fresh || [],
        error: lastErr,
      };
      emit();
      return current;
    } catch (e) {
      current = {
        state: "err",
        scope,
        at: now(),
        continue: prev?.continue || [],
        fresh: prev?.fresh || [],
        error: (e as Error).message || "Suggestions failed",
      };
      emit();
      return current;
    }
  })().finally(() => {
    if (inflight === job) inflight = null;
  });

  inflight = job;
  return job;
}

/** For tests: resets in-memory suggestion state. */
export function resetSuggest() {
  current = { state: "idle", scope: "all", continue: [], fresh: [] };
  inflight = null;
}
