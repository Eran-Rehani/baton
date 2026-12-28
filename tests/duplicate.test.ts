// Live core + phone RPC tests for duplicateCheck: matches active/open sessions, excludes private sessions
// and completed History entries, and works safely through core/remote.ts without writing phone audit entries.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { begin } from "./connection-kit.ts";
import { call, data, down, has, home, idle, start, th, until } from "./harness.ts";
import { claudeSession } from "./home.ts";
import { NAME, OWNER, PORT, network, pair, phone } from "./phone-client.ts";
import { proxy, type Proxied } from "./phone-proxy.ts";

// A template whose rules alone are longer than what is stored of a first prompt.
const RULES = [
  "Work autonomously: I am not available, so don't ask me questions or wait for permission.",
  "If something is unclear, decide, write down the assumption and continue.",
  "If one route is blocked, take another and say so in the report.",
  "Read the instructions of the folder before you touch anything in it.",
  "Write only in your own folder, and leave what other sessions use as it is.",
  "Commit only what you have written yourself, with a message that says why.",
  "Never push, publish or send anything to anybody outside this computer.",
  "Spend no money and do not sign up for any service.",
  "Run at most one heavy job at a time, since another session shares this computer.",
  "Write down your prediction before each run that tests something.",
  "Keep failed predictions, and check resolution and noise before trusting a result.",
  "Say how sure you are about each finding, and what would change your mind.",
  "Quote exact file names and line numbers for every claim about the code.",
  "Prefer a small test that can fail over a long argument that it must work.",
  "Stop when the question is answered or more work would not change the conclusion.",
  "End with a report of half a page in plain language, then the evidence and a figure.",
].join("\n- ");
const ofTemplate = (question: string) => `RULES\n- ${RULES}\n\nQUESTION: ${question}`;
const ASKED = ofTemplate("why does the pressure oscillate near the inlet of the channel flow solver on coarse grids?");
let templateUid = "";

let pAct: Awaited<ReturnType<typeof phone>>, pView: Awaited<ReturnType<typeof phone>>, px: Proxied, eye: Proxied;
let existingUid = "";
let doneUid = "";

const BACKUP_PROMPT =
  "Check what has been backed up off this Mac for our three repositories (report-draft, solver-core, control-app) and write a repeatable Google Drive upload script with SHA-256 read-back verification.";
const PRIVATE_SECRET_PROMPT =
  "Draft confidential medical insurance reimbursement appeal letter for orthopedics claim number 88412 with itemized receipts.";

beforeAll(async () => {
  const id1 = claudeSession(home, ".claude", th, {
    title: "Check repository backups to Drive",
    ago: 20,
    turns: [{ ask: BACKUP_PROMPT, say: "Checked repositories; upload script ready for SHA-256 verification." }],
  });
  const id2 = claudeSession(home, ".claude-secondary", th, {
    title: "Completed linter migration",
    ago: 40,
    turns: [{ ask: "Migrate eslint config to biome across all TypeScript packages", say: "Done and verified." }],
  });
  const id3 = claudeSession(home, ".claude", th, {
    title: "Inlet pressure oscillation",
    ago: 30,
    turns: [{ ask: ASKED, say: "Looking at the boundary condition." }],
  });
  templateUid = `claude-1:${id3}`;
  network({ BATON_AWAY: "0" });
  existingUid = `claude-1:${id1}`;
  doneUid = `claude-2:${id2}`;

  await begin({ BATON_HISTORY_TICK: "600000" });
  await call("prefs", { reserve: {} });
  for (const a of ["claude-1", "claude-2"]) await call("caps", { account: a, force: true });

  // Seed a completed History entry for doneUid so duplicateCheck verifies History status filtering
  const db = new Database(join(data, "baton.db"));
  const now = Date.now();
  db.query("INSERT OR REPLACE INTO history(uid,updated,summarizedAt,itemsCount,status,project,title,data) VALUES(?,?,?,?,?,?,?,?)").run(
    doneUid,
    now,
    now,
    2,
    "done",
    th,
    "Completed linter migration",
    JSON.stringify({
      account: "claude-2",
      model: "claude-opus-5-6",
      cwd: th,
      created: now - 40 * 60_000,
      turns: 1,
      ctxUsed: 20_000,
      done: "Migrated eslint config to biome across all TypeScript packages.",
      open: "Cleanly completed; no open threads.",
      by: "Haiku · Claude 2",
    }),
  );
  db.close();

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

describe("duplicateCheck RPC (Mac & phone)", () => {
  test("detects exact and paraphrased duplicates while ignoring unrelated and completed sessions", async () => {
    const exact = await call("duplicateCheck", { prompt: BACKUP_PROMPT, cwd: th });
    expect(exact.length).toBeGreaterThanOrEqual(1);
    expect(exact[0].uid).toBe(existingUid);
    expect(exact[0].confidence).toBe("high");

    const para = await call("duplicateCheck", {
      prompt: "Back up report-draft, solver-core, and control-app off this Mac to Google Drive with SHA-256 verification.",
      cwd: th,
    });
    expect(para[0]?.uid).toBe(existingUid);

    const unrelated = await call("duplicateCheck", {
      prompt: "Fix dark-mode contrast on the settings toggles and keyboard shortcut hints.",
      cwd: th,
    });
    expect(unrelated).toEqual([]);

    // Session marked done in History is excluded
    const completed = await call("duplicateCheck", {
      prompt: "Migrate eslint config to biome across all TypeScript packages",
      cwd: th,
    });
    expect(completed.some((m: any) => m.uid === doneUid)).toBe(false);
  });

  test("compares what was asked, also where the stored prompt ends before it", async () => {
    expect(ASKED.indexOf("QUESTION")).toBeGreaterThan(1200);
    const other = await call("duplicateCheck", {
      prompt: ofTemplate("which journals would take a manuscript about sediment transport in estuaries?"),
      cwd: th,
    });
    expect(other).toEqual([]);
    const again = await call("duplicateCheck", { prompt: ASKED, cwd: th });
    expect(again[0]?.uid).toBe(templateUid);
    expect(again[0]?.confidence).toBe("high");
  });

  test("strictly isolates private sessions in both directions", async () => {
    const privUid = await call("start", {
      account: "claude-1",
      cwd: "",
      prompt: PRIVATE_SECRET_PROMPT,
      private: true,
    });
    await has(privUid, `You said ${PRIVATE_SECRET_PROMPT}`);

    // Normal duplicateCheck must NEVER surface the live private session
    const leak = await call("duplicateCheck", { prompt: PRIVATE_SECRET_PROMPT, cwd: th });
    expect(leak).toEqual([]);

    // Private duplicateCheck must NEVER return matches even on an exact match
    const suppressed = await call("duplicateCheck", { prompt: BACKUP_PROMPT, cwd: th, private: true });
    expect(suppressed).toEqual([]);

    await call("privateEnd", { uid: privUid });
  });

  test("phone duplicateCheck returns trimmed matches, suppresses private queries, and writes zero audit rows", async () => {
    const actHits = await pAct.ask("duplicateCheck", { prompt: BACKUP_PROMPT, cwd: th });
    expect(actHits[0]?.uid).toBe(existingUid);
    expect(actHits[0]?.confidence).toBe("high");

    const viewHits = await pView.ask("duplicateCheck", { prompt: BACKUP_PROMPT, cwd: th });
    expect(viewHits[0]?.uid).toBe(existingUid);

    // Private query on phone returns empty without error
    expect(await pAct.ask("duplicateCheck", { prompt: BACKUP_PROMPT, cwd: th, private: true })).toEqual([]);

    // No audit row written for duplicateCheck
    const db = new Database(join(data, "baton.db"), { readonly: true });
    const audit = db.query("SELECT * FROM audit WHERE action='duplicateCheck'").all();
    db.close();
    expect(audit).toEqual([]);
  });

  test("catches newly started live session before any History entry exists", async () => {
    const livePrompt = "Audit Kubernetes ingress certificates and renew expiring wildcard TLS secrets in staging cluster.";
    const liveUid = await start("claude-1", livePrompt);
    await has(liveUid, `You said ${livePrompt}`);
    await idle(liveUid);

    const hits = await call("duplicateCheck", {
      prompt: "Check expiring wildcard TLS certificates for Kubernetes ingress in the staging cluster and renew secrets.",
      cwd: th,
    });
    expect(hits[0]?.uid).toBe(liveUid);
  });
});
