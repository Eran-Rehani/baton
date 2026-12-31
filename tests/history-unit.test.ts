// Unit tests for History canonical project detection, noise filtering, JSON validation, markdown rendering, and verification check safety.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalProject, isSkippedSession, parseEntryResponse, renderHistoryMd } from "../core/history.ts";
import { runCheck } from "../core/suggest.ts";
import type { HistoryEntry, Item, Session } from "../core/types.ts";
import { DATA, HOME, QUIET } from "../core/util.ts";

const baseSession = (over: Partial<Session> = {}): Session => ({
  uid: "claude-1:s1",
  account: "claude-1",
  id: "s1",
  cwd: join(HOME, "other-dir"),
  project: join(HOME, "other-dir"),
  title: "Test session",
  preview: "",
  firstPrompt: "",
  model: "opus",
  effort: "high",
  access: "auto",
  created: 1700000000000,
  updated: 1700000100000,
  turns: 2,
  tools: 3,
  tokIn: 0,
  tokOut: 0,
  tokCacheR: 0,
  tokCacheW: 0,
  cost: null,
  ctxUsed: 12000,
  ctxMax: 200000,
  origin: "sdk-cli",
  pinned: false,
  archived: false,
  unread: false,
  status: "idle",
  owner: null,
  pending: [],
  queue: [],
  ...over,
});

describe("history unit", () => {
  test("canonicalProject infers git repo root from edited files even when session cwd is stale", () => {
    const tmp = mkdtempSync(join(HOME, ".baton-hist-unit-"));
    try {
      const repo = join(tmp, "my-app");
      mkdirSync(join(repo, ".git"), { recursive: true });
      mkdirSync(join(repo, "core"), { recursive: true });
      const items: Item[] = [
        {
          k: "tool",
          id: "t1",
          ts: 1,
          name: "Edit",
          kind: "edit",
          title: "edit core/a.ts",
          status: "ok",
          files: [
            { path: join(repo, "core/a.ts"), diff: "", add: 10, del: 2 },
            { path: join(repo, "core/b.ts"), diff: "", add: 5, del: 1 },
          ],
        },
      ];
      expect(canonicalProject(baseSession({ cwd: join(tmp, "unrelated-folder") }), items)).toBe(repo);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("isSkippedSession excludes private sessions, team helpers, automated runs, and /tmp noise", () => {
    expect(isSkippedSession(baseSession())).toBe(false);
    expect(isSkippedSession(baseSession({ private: true }))).toBe(true);
    expect(isSkippedSession(baseSession({ lead: "claude-1:lead" }))).toBe(true);
    expect(isSkippedSession(baseSession({ origin: "automated" }))).toBe(true);
    expect(isSkippedSession(baseSession({ cwd: "/private/tmp/quota-bench/run" }))).toBe(true);
    expect(isSkippedSession(baseSession({ cwd: QUIET }))).toBe(true);
  });

  test("parseEntryResponse validates schema and filters resolves to allowed UIDs only", () => {
    const allowed = new Set(["claude-1:old-1"]);
    const ok = parseEntryResponse(
      '```json\n{"title":"Fix bug","status":"done","done":"Fixed it.","open":"Cleanly completed.","commits":["abc1234"],"resolves":["claude-1:old-1","claude-1:hallucinated"]}\n```',
      allowed,
    );
    expect(ok).toEqual({
      title: "Fix bug",
      status: "done",
      done: "Fixed it.",
      open: "Cleanly completed.",
      commits: ["abc1234"],
      resolves: ["claude-1:old-1"],
      asks: [],
      name: "",
    });
    expect(() => parseEntryResponse('{"title":"x","status":"bogus","done":"a","open":"b"}', allowed)).toThrow(/Invalid 'status'/);
  });

  test("renderHistoryMd annotates resolved entries cleanly", () => {
    const e1: HistoryEntry = {
      uid: "claude-1:old",
      title: "Old open item",
      account: "claude-1",
      model: "opus",
      project: join(HOME, "proj"),
      cwd: join(HOME, "proj"),
      created: 1700000000000,
      updated: 1700000100000,
      summarizedAt: 1700000200000,
      itemsCount: 4,
      turns: 2,
      ctxUsed: 50000,
      status: "open-next-steps",
      done: "Started feature.",
      open: "Finish wiring tests.",
      by: "Haiku · Claude 1",
    };
    const e2: HistoryEntry = {
      ...e1,
      uid: "claude-2:new",
      title: "Finished tests",
      updated: 1700000500000,
      status: "done",
      resolves: ["claude-1:old"],
      done: "Finished wiring tests.",
      open: "Cleanly completed; no open threads.",
    };
    const md = renderHistoryMd([e2, e1]);
    expect(md).toContain("*(resolved by claude-2:new)*");
    expect(md).toContain("resolves: claude-1:old");
    expect(md).toContain("claude-1:old");
    expect(md).toContain("claude-2:new");
  });

  test("a History that is too long keeps every session: the oldest get one line each", () => {
    const l = Array.from({ length: 60 }, (_, i): HistoryEntry => ({
      uid: `claude-1:s${i}`,
      title: `Session ${i}`,
      account: "claude-1",
      project: join(HOME, "proj"),
      cwd: join(HOME, "proj"),
      created: 1700000000000 - i * 1000,
      updated: 1700000000000 - i * 1000,
      summarizedAt: 1700000000000,
      itemsCount: 4,
      model: "opus",
      ctxUsed: 0,
      turns: 2,
      status: i % 2 ? "done" : "open-next-steps",
      done: "What was done. ".repeat(50),
      open: `Left open in ${i}.`,
      by: "Haiku · Claude 1",
    }));
    const all = renderHistoryMd(l),
      md = renderHistoryMd(l, undefined, 25_000);
    expect(renderHistoryMd(l, undefined, all.length + 100)).toBe(all);
    expect(all).not.toContain("in short");
    expect(md.length).toBeLessThan(25_100);
    for (const e of l) expect(md).toContain(`\`${e.uid}\``);
    const [full, short] = md.split("## Older sessions, in short");
    expect(full).toContain("### ");
    expect(full).toContain("Session 0\n");
    expect(short).toMatch(/`claude-1:s58` .* \| open: Left open in 58\./);
    expect(short).toMatch(/`claude-1:s59` .* \| done \| Session 59\n/);
  });

  test("verification path checks block closed research paths, Baton data secrets, and paths outside HOME", async () => {
    expect(await runCheck({ type: "path_exists", path: "/etc/passwd" })).toContain("not allowed");
    expect(await runCheck({ type: "path_exists", path: join(HOME, "research/sealed-runs/out.h5") })).toContain("not allowed");
    expect(await runCheck({ type: "path_exists", path: join(HOME, "research/embargo/run") })).toContain("not allowed");
    expect(await runCheck({ type: "path_exists", path: join(DATA, "accounts.json") })).toContain("not allowed");
    expect(await runCheck({ type: "git_log", path: "/etc" })).toContain("not found or not allowed");

    // Existing safe temp path works
    const f = join("/tmp", `baton-check-${Date.now()}.txt`);
    writeFileSync(f, "ok");
    try {
      expect(await runCheck({ type: "path_exists", path: f })).toContain("FILE");
    } finally {
      rmSync(f, { force: true });
    }
  });
});
