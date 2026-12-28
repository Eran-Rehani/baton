// Unit tests for local duplicate-task matching: exact/paraphrased matches, History & Suggest reuse,
// hard-negative resistance, framing stripping, private-session isolation, and cold-cache handoff hints.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { findDuplicates, resetDuplicate, stripFraming, type DuplicateCandidate } from "../core/duplicate.ts";
import { briefOfAll, type Idea } from "../core/sorting.ts";
import { HOME, clip, oneLine } from "../core/util.ts";

const T = 1798315000000;
const WB = join(HOME, "workspace");
const APP = join(WB, "projects/app-alpha");
const PAPER = join(WB, "papers/survey-paper");
const OPS = join(WB, "ops/compute");

const IDEA: Idea = {
  id: "i",
  at: 0,
  updated: 0,
  title: "",
  text: "",
  kind: "idea",
  category: "",
  stage: "open",
  step: "",
  setup: "",
  open: [],
  decided: [],
  words: [],
  notes: [],
  related: [],
};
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
    expect(findDuplicates({ prompt, cwd: WB, ideaIds: ["idea-42"], nowMs: T }, [archCand, resolvedCand, resolver, sameIdea])).toEqual([]);
    // Also one that carries it out together with others
    const among = { ...sameIdea, from: "idea-1", ideas: ["idea-1", "idea-42"] };
    expect(findDuplicates({ prompt, cwd: WB, ideaIds: ["idea-42"], nowMs: T }, [among])).toEqual([]);
    expect(findDuplicates({ prompt, cwd: WB, ideaIds: ["idea-2"], nowMs: T }, [among])).toHaveLength(1);
    // Remote session on another machine gets folderRel = "different" even with identical path string
    const rem = findDuplicates({ prompt, cwd: WB, nowMs: T }, [remoteCand]);
    expect(rem[0]?.folderRel).toBe("different");
  });

  // Several sessions started from one template: the same opening and rules, and another question.
  const REPORT = join(WB, "report");
  const OPENING =
    "Work in ~/workspace/report (read AGENTS.md first). Work autonomously: I am not available, so don't ask me questions or wait for permission. If something is unclear, decide, write down the assumption and continue. If one route is blocked, take another.";
  const rules = (dir: string) => `RULES
- Write only in verification/${dir}/. Don't edit report/, coordination/ or other sessions' folders. Commit only your own folder. Never push.
- I authorize you to run jobs directly on this Mac, one heavy job at a time, shared with another session. Spend no money.
- Keep failed predictions and check numerical convergence before trusting a result.
- Stop when the question is answered or more work would not change what the report says.

END with REPORT.md: half a page in plain language (what you found, how sure you are, what the report should change), then the evidence, a figure, and the exact text you propose.`;
  const BASIN = `QUESTION: do the shallow-water results of my report (Chapters 5-6) hold for a basin with the depth profile of a real harbour? In our model the basin has far more shallow side bays than a harbour does, and the breakwater belongs to the fixed walls. We gave each bay grid cells in proportion to its area, so smaller bays were unaffordable.

WHAT EXISTS: linear theory (a longer period and weaker damping) and an estimate that harbour bays would lose a few percent of their energy (Sect. 6.1). I know of no nonlinear run with harbour bays; check that first. The finite-volume code can give narrow bays more cells of smaller size.`;
  const SEICHE = `QUESTION: why does our theory of the build-up and decay of the first seiche mode fail at large initial amplitude? (Sect. 4.3 and Appendix F.) It works in the runs at moderate amplitude. At the highest amplitudes it puts the later peaks at the wrong times. The report gives the cause as unknown.

WHAT EXISTS: the registered tests (REGISTRATION and RESULTS files), the harmonic theory and the raw runs. Another model proposed a cause, but nobody has confirmed it. Form your own explanation from the runs before you read it, then compare.`;
  // The same question as BASIN in other words.
  const BASIN_AGAIN = `QUESTION: would the shallow-water findings in Chapters 5-6 of my report survive if the basin had the depth profile of a realistic harbour? Our simulations built the basin with many more side bays than a real harbour has, and the breakwater is actually part of the fixed walls. Small bays were too expensive because cell numbers followed area.`;
  const prompt = (body: string, dir: string) => `${OPENING}\n\n${body}\n\n${rules(dir)}`;
  const basin = prompt(BASIN, "harbour_shape"),
    seiche = prompt(SEICHE, "large_amplitude");
  /** A session that works now. Its stored prompt ends after 1,200 characters, as that of a Claude session does. */
  const running = (full: string, title: string) =>
    cand({
      uid: "claude-1:tpl",
      cwd: REPORT,
      project: REPORT,
      status: "working",
      title,
      firstPrompt: clip(full, 1200),
      wholePrompt: () => full,
    });
  const check = (asked: string, c: DuplicateCandidate) => {
    resetDuplicate();
    return findDuplicates({ prompt: asked, cwd: REPORT, nowMs: T }, [c]);
  };

  test("does not warn about another question in the same template", () => {
    expect(check(seiche, running(basin, "Depth profile of the harbour"))).toEqual([]);
    expect(check(basin, running(seiche, "Seiche theory at large amplitude"))).toEqual([]);
    // A title that is only the beginning of the prompt says nothing about the task either.
    expect(check(seiche, running(basin, oneLine(basin, 90)))).toEqual([]);
    // Without the whole prompt, the stored beginning is enough here.
    expect(check(seiche, { ...running(basin, "Depth profile"), wholePrompt: undefined })).toEqual([]);
    // Rules before the question: the stored beginning holds none of it.
    const after = (question: string) => `${OPENING}\n\n${rules("review")}\n\n${question}`;
    const long = after(BASIN);
    expect(long.indexOf("QUESTION")).toBeGreaterThan(700);
    expect(check(after(SEICHE), running(long, "Depth profile"))).toEqual([]);
    // Short questions are not lost in a long template.
    expect(
      check(
        prompt("Why does the energy drift in the finite-volume code at small time steps?", "drift"),
        running(prompt("Which referees would suit the manuscript on tidal flows?", "referees"), "Referees"),
      ),
    ).toEqual([]);
  });

  test("warns about the same question of the same template in other words", () => {
    const hits = check(prompt(BASIN_AGAIN, "harbour_two"), running(basin, "Depth profile of the harbour"));
    expect(hits[0]?.uid).toBe("claude-1:tpl");
    // The reason names what the two questions share, not the template.
    expect(hits[0].sharedTerms).toContain("harbour");
    expect(hits[0].sharedTerms).not.toContain("workbench");
  });

  test("warns about the same prompt again, also with small edits", () => {
    const same = check(basin, running(basin, "Depth profile of the harbour"));
    expect(same[0]?.confidence).toBe("high");
    expect(same[0].score).toBeGreaterThanOrEqual(0.95);
    for (const again of [
      basin.replace("real harbour?", "realistic harbour?").replace("unaffordable", "unafordable"),
      `${basin}\n\nAlso make the figure readable in grayscale.`,
      basin.replace("Spend no money.", "Ask before any paid service is used."),
      basin.slice(0, basin.indexOf("\n\nRULES")),
      // The question in so many words, and everything around it new.
      basin.replace(BASIN.slice(BASIN.indexOf("WHAT EXISTS")), "WHAT EXISTS: nothing beyond the draft and the finite-volume code."),
    ]) {
      expect(again).not.toBe(basin);
      expect(check(again, running(basin, "Depth profile of the harbour"))[0]?.confidence).toBe("high");
    }
  });

  test("stripFraming removes Baton boilerplate so unrelated idea briefs do not collide, and handles Hebrew", () => {
    resetDuplicate();
    const wrap = (title: string, goal: string) =>
      `# ${title}\n\nThis project begins with an idea of mine. What follows is what I have so far. What a model has noted is a thought and not a checked fact.\n\n## Goal\n${goal}`;
    expect(stripFraming(wrap("X", "Build a calendar widget"))).not.toContain("begins with an idea");
    const idea = (title: string, text: string) => ({ idea: { ...IDEA, title, text }, talk: [] }),
      many = stripFraming(briefOfAll([idea("Calendar", "Build a calendar widget"), idea("Shelf", "Build a shelf")]));
    expect(many).toContain("Build a calendar widget");
    expect(many).not.toMatch(/carried out together|round of testing|still open/);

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
