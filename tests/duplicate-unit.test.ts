// Unit tests for local duplicate-task matching: exact/paraphrased matches, History & Suggest reuse,
// hard-negative resistance, framing stripping, private-session isolation, and cold-cache handoff hints.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { findDuplicates, resetDuplicate, stripFraming, type DuplicateCandidate } from "../core/duplicate.ts";
import { HOME } from "../core/util.ts";

const T = 1798315000000;
const WB = join(HOME, "workspace");
const APP = join(WB, "projects/app-alpha");
const PAPER = join(WB, "papers/survey-paper");
const OPS = join(WB, "ops/compute");

const cand = (over: Partial<DuplicateCandidate> & { uid: string; title: string; firstPrompt: string }): DuplicateCandidate => ({
  account: "claude-1",
  cwd: WB,
  project: WB,
  created: T - 300_000,
  updated: T - 120_000,
  status: "idle",
  ctxUsed: 24_000,
  archived: false,
  pinned: false,
  origin: "baton",
  ...over,
});

describe("duplicate-task matcher unit", () => {
  test("catches exact and paraphrased backup prompts both before and after History exists", () => {
    resetDuplicate();
    const backupPrompt =
      "Check what has been backed up off this Mac since Tuesday for these repositories: papers/survey-paper, projects/app-alpha, labs/tide-model, and labs/wave-tank. Start from existing backup scripts and manifests, report the newest verified copy and what is missing, then propose one repeatable command that archives, uploads and reads back with SHA-256. Ask before uploading anything. Job SIM-42 is running on the lab desktop under another session, so do not write to it.";

    const activeNoHist = cand({
      uid: "gemini-antigravity:bak1",
      account: "gemini-antigravity",
      cwd: WB,
      project: WB,
      status: "working",
      title: "Check repository backups",
      firstPrompt: backupPrompt,
      ctxUsed: 30_000,
    });
    const unrelated = [
      cand({
        uid: "claude-2:watch1",
        account: "claude-2",
        cwd: OPS,
        project: OPS,
        title: "Simulation watchdog for lab desktop",
        firstPrompt:
          "Design a small watchdog for long simulations on the lab desktop that works while the Mac is asleep. Detect finished, stalled, crashed, and restart states from logs and notify my phone. Job SIM-42 is running on the lab desktop now, so test on a dummy job first.",
      }),
      cand({
        uid: "claude-1:ui1",
        cwd: APP,
        project: APP,
        title: "Fix sidebar dark-mode contrast",
        firstPrompt: "Fix dark-mode contrast on the sidebar toggle buttons and settings sliders in ui/styles.css.",
      }),
    ];

    // Exact match while original is active with NO History entry yet
    const exact = findDuplicates({ prompt: backupPrompt, cwd: WB, nowMs: T }, [activeNoHist, ...unrelated]);
    expect(exact.length).toBe(1);
    expect(exact[0].uid).toBe(activeNoHist.uid);
    expect(exact[0].confidence).toBe("high");
    expect(exact[0].score).toBeGreaterThanOrEqual(0.95);
    expect(exact[0].recommendedAction).toBe("open");

    // Paraphrase while original is still active without History
    const para = findDuplicates(
      {
        prompt:
          "Check off-Mac backups for survey-paper, app-alpha, tide-model, and wave-tank and build a repeatable Google Drive upload script with SHA-256 verification.",
        cwd: WB,
        nowMs: T,
      },
      [activeNoHist, ...unrelated],
    );
    expect(para[0]?.uid).toBe(activeNoHist.uid);
    expect(para[0]?.confidence).toBe("high");

    // Same paraphrase when original is now idle, cold >= 200k, and has a History summary -> recommends handoff
    const idleWithHist: DuplicateCandidate = {
      ...activeNoHist,
      status: "idle",
      ctxUsed: 310_000,
      warm: T - 60_000,
      history: {
        uid: activeNoHist.uid,
        updated: activeNoHist.updated,
        summarizedAt: T - 60_000,
        status: "open-next-steps",
        project: WB,
        title: "Off-Mac backup of four repos: upload and SHA-256 verification running",
        done: "Wrote backup_4repos_drive.py and verified git bundles for survey-paper and app-alpha on Google Drive.",
        open: "tide-model and wave-tank archives plus SHA256SUMS still verifying.",
      },
    };
    const paraCold = findDuplicates(
      { prompt: "Back up the four repositories off this Mac to Google Drive with SHA-256 verification", cwd: WB, nowMs: T },
      [idleWithHist, ...unrelated],
    );
    expect(paraCold[0]?.uid).toBe(activeNoHist.uid);
    expect(paraCold[0]?.coldLarge).toBe(true);
    expect(paraCold[0]?.recommendedAction).toBe("handoff");

    // Wrong folder / stale CWD still matches when text strongly matches
    const wrongFolder = findDuplicates(
      {
        prompt:
          "Check off-Mac backups for survey-paper, app-alpha, tide-model, and wave-tank and upload verified SHA-256 archives to Google Drive.",
        cwd: APP,
        nowMs: T,
      },
      [idleWithHist, ...unrelated],
    );
    expect(wrongFolder[0]?.uid).toBe(activeNoHist.uid);
  });

  test("rejects unrelated tasks even in the same folder or sharing a constraint", () => {
    resetDuplicate();
    const corpus: DuplicateCandidate[] = [
      cand({
        uid: "claude-1:bak",
        cwd: WB,
        project: WB,
        title: "Repository backups to Drive",
        firstPrompt:
          "Check what has been backed up off this Mac for survey-paper and app-alpha, then upload verified SHA-256 archives. Job SIM-42 is running on the lab desktop under another session, so do not load it.",
      }),
      cand({
        uid: "claude-2:exam",
        cwd: PAPER,
        project: PAPER,
        title: "Mock review of draft v3",
        firstPrompt:
          "Act as a demanding reviewer of draft v3 and the slides in papers/survey-paper/talk/. Ask one question at a time, grade my answer with page references, and press on sampling and noise. Do not edit the paper.",
      }),
      cand({
        uid: "claude-1:histdone",
        cwd: APP,
        project: APP,
        title: "Session History and Suggestions",
        firstPrompt: "Build unified session History and verified Suggestions in core/history.ts and core/suggest.ts.",
        history: {
          uid: "claude-1:histdone",
          updated: T - 120_000,
          summarizedAt: T - 60_000,
          status: "done",
          project: APP,
          title: "Session History and Suggestions",
          done: "Built core/history.ts and core/suggest.ts.",
          open: "Cleanly completed.",
        },
      }),
      cand({
        uid: "claude-1:privfeat",
        cwd: APP,
        project: APP,
        title: "Private mode for app-alpha",
        firstPrompt: "Add disappearing private sessions that wipe automatically and never write to the database.",
      }),
    ];

    // Watchdog sharing SIM-42 + lab desktop constraint should NOT match backup
    expect(
      findDuplicates(
        {
          prompt:
            "Design a small watchdog for long simulations on the lab desktop while the Mac is asleep. Detect stalled or crashed runs and notify my phone. Job SIM-42 is running on the lab desktop now.",
          cwd: OPS,
          nowMs: T,
        },
        corpus,
      ),
    ).toEqual([]);

    // Page-limit check in the SAME paper folder should NOT match mock review
    expect(
      findDuplicates(
        {
          prompt:
            "Verify whether journal guidelines cap the report body at 40 printed pages, quote the exact wording, and count draft v3 chapters. Do not edit the paper.",
          cwd: PAPER,
          nowMs: T,
        },
        corpus,
      ),
    ).toEqual([]);

    // New feature referencing History/Suggest/private in the SAME app folder should NOT match done History or Private mode
    expect(
      findDuplicates(
        {
          prompt:
            "Design a lightweight duplicate-task warning for app-alpha that reuses core/history.ts and core/suggest.ts and respects private sessions.",
          cwd: APP,
          nowMs: T,
        },
        corpus,
      ),
    ).toEqual([]);

    // Too-short prompts never trigger
    expect(findDuplicates({ prompt: "check status", cwd: WB, nowMs: T }, corpus)).toEqual([]);
  });

  test("reuses History summaries for /resume sessions and Suggest continue cards for old open threads", () => {
    resetDuplicate();
    const resumeSession = cand({
      uid: "claude-1:res1",
      cwd: WB,
      project: WB,
      title: "Resume submission rules check",
      firstPrompt: "/resume",
      updated: T - 20 * 86400_000, // older than 14d, kept eligible via Suggest continue card
      ctxUsed: 260_000,
      history: {
        uid: "claude-1:res1",
        updated: T - 20 * 86400_000,
        summarizedAt: T - 20 * 86400_000,
        status: "open-next-steps",
        project: PAPER,
        title: "Checked journal submission rules against draft v3",
        done: "Journal of Examples guidelines specify a 40 printed page limit for the report body.",
        open: "Still need to count chapter pages and verify binding rules with the editor.",
      },
      suggest: {
        title: "Verify 40-page report limit and count chapters",
        why: "Open submission-rules check left chapter counting undone.",
        prompt: "Verify the Journal of Examples 40 printed page limit and count draft v3 chapters.",
        action: "handoff",
        cwd: PAPER,
      },
    });

    const hits = findDuplicates(
      {
        prompt: "Verify the Journal of Examples 40 printed page limit for the report body and count chapters in draft v3.",
        cwd: PAPER,
        nowMs: T,
      },
      [resumeSession],
    );
    expect(hits.length).toBe(1);
    expect(hits[0].uid).toBe(resumeSession.uid);
    expect(hits[0].recommendedAction).toBe("handoff");
  });

  test("strictly isolates private sessions in both directions, excludes archived/resolved/same-idea, and separates remote machines", () => {
    resetDuplicate();
    const prompt = "Back up the four repositories off this Mac to Google Drive with SHA-256 verification and test restore.";
    const privCand = cand({ uid: "claude-1:priv", private: true, title: "Private session", firstPrompt: prompt, status: "working" });
    const normCand = cand({ uid: "claude-1:norm", title: "Repo backup", firstPrompt: prompt, status: "working" });
    const archCand = cand({ uid: "claude-1:arch", title: "Archived backup", firstPrompt: prompt, archived: true });
    const resolvedCand = cand({
      uid: "claude-1:old",
      title: "Old backup",
      firstPrompt: prompt,
      history: {
        uid: "claude-1:old",
        updated: T - 3600_000,
        summarizedAt: T - 3600_000,
        status: "open-next-steps",
        project: WB,
        title: "Old backup",
        done: "Started backup.",
        open: "Finish uploads.",
      },
    });
    const resolver = cand({
      uid: "claude-2:fin",
      title: "Finished backup",
      firstPrompt: "Other prompt",
      history: {
        uid: "claude-2:fin",
        updated: T - 60_000,
        summarizedAt: T - 60_000,
        status: "done",
        project: WB,
        title: "Finished backup",
        done: "All verified.",
        open: "Cleanly completed.",
        resolves: ["claude-1:old"],
      },
    });
    const sameIdea = cand({ uid: "claude-1:from-idea", title: "Idea project", firstPrompt: prompt, from: "idea-42" });
    const remoteCand = cand({ uid: "claude-1:rem", place: "cluster", cwd: WB, project: WB, title: "Remote backup", firstPrompt: prompt });

    // Private query NEVER returns any match
    expect(findDuplicates({ prompt, cwd: WB, private: true, nowMs: T }, [normCand])).toEqual([]);
    // Private candidate NEVER appears for a normal query
    expect(findDuplicates({ prompt, cwd: WB, nowMs: T }, [privCand])).toEqual([]);
    // Archived, resolved, and same-idea sessions are skipped
    expect(findDuplicates({ prompt, cwd: WB, ideaId: "idea-42", nowMs: T }, [archCand, resolvedCand, resolver, sameIdea])).toEqual([]);
    // Remote session on another machine gets folderRel = "different" even with identical path string
    const rem = findDuplicates({ prompt, cwd: WB, nowMs: T }, [remoteCand]);
    expect(rem[0]?.folderRel).toBe("different");
  });

  test("stripFraming removes Baton boilerplate so unrelated idea briefs do not collide, and handles Hebrew", () => {
    resetDuplicate();
    const wrap = (title: string, goal: string) =>
      `# ${title}\n\nThis project begins with an idea of mine. What follows is what I have so far. What a model has noted is a thought and not a checked fact.\n\n## Goal\n${goal}`;
    expect(stripFraming(wrap("X", "Build a calendar widget"))).not.toContain("begins with an idea");

    const ideaA = cand({
      uid: "claude-1:ia",
      cwd: APP,
      project: APP,
      title: "Calendar widget",
      firstPrompt: wrap("Calendar widget", "Build a weekly calendar widget for scheduling reminders."),
    });
    expect(
      findDuplicates({ prompt: wrap("Sound alerts", "Add custom chime sounds when a long render completes."), cwd: APP, nowMs: T }, [
        ideaA,
      ]),
    ).toEqual([]);

    // Unicode / Hebrew support
    const heb = cand({
      uid: "claude-1:heb",
      cwd: WB,
      project: WB,
      status: "working",
      title: "גיבוי ריפוז לגוגל דרייב",
      firstPrompt: "תבדוק מה גובה מהמק לגוגל דרייב עבור הריפוז ותציע פקודה חוזרת עם אימות SHA-256",
    });
    const hebHit = findDuplicates({ prompt: "תבדוק גיבוי מהמק לגוגל דרייב עבור הריפוז עם אימות SHA-256", cwd: WB, nowMs: T }, [heb]);
    expect(hebHit[0]?.uid).toBe(heb.uid);
    expect(findDuplicates({ prompt: "תתקן את הצבעים של הכפתורים במסך ההגדרות באייפון", cwd: WB, nowMs: T }, [heb])).toEqual([]);
  });
});
