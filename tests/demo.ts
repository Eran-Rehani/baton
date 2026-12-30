// A complete synthetic world for design work and screenshots: scripted agents, scripted machines, a scripted Tailscale and one paired phone.
// Usage: demo.ts [seconds to live]. Prints the address of the Mac interface and of the phone interface. With DEMO_QUIET=1 nobody works and nobody
// needs the owner: what the window shows most of the time.
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startOverleaf } from "./fake-overleaf.ts";
import { startService } from "./fake-service.ts";
import { fakeSsh } from "./fake-ssh.ts";
import { claudeSession, makeHome } from "./home.ts";
import { fakeTailscale, proxy } from "./phone-proxy.ts";

const QUIET = !!process.env.DEMO_QUIET,
  NAME = "mac.tail0.ts.net",
  WHO = "owner@example.org",
  TOKEN = "demodemodemodemodemodemodemodemo",
  gate = 48100 + Math.floor(Math.random() * 400),
  root = join(import.meta.dir, ".."),
  home = realpathSync(mkdtempSync(join(tmpdir(), "baton-demo-"))),
  data = join(home, "Library/Application Support/Baton"),
  h = makeHome(home, process.execPath, { fakeClaude: true });
writeFileSync(join(home, "tailscale"), fakeTailscale(process.execPath, NAME, WHO, join(home, "net.json")), { mode: 0o755 });
const ssh = fakeSsh(home);
writeFileSync(join(home, "handheld-on"), "");
// What is left of the subscriptions, with a past that fits to it: a week in which more is used by day than by night.
const HOUR = 3600e3,
  bar = join(home, "Library/Application Support/AIQuotaBar"),
  begun = Date.now(),
  plans: [file: string, past: string, week: number, reset: number, five: number, five_reset: number][] = [
    ["claude-usage.json", "primary", 72, 31, 22, 2.6],
    ["claude-usage-secondary.json", "secondary", 34, 98, 61, 1.1],
    ["claude-usage-work.json", "work", 19, 52, 38, 3.4],
  ];
/** The use of a week as a share of what it has reached: less at night, and never the same twice. */
const curve = (from: number, to: number, n: number, seed: number) => {
  const w = Array.from({ length: n }, (_, i) => {
      const h = new Date(from + ((to - from) * i) / n).getHours();
      return (h > 8 && h < 23 ? 1 : 0.06) * (0.35 + Math.abs(Math.sin(i * 1.7 + seed) * Math.cos(i * 0.31 + seed)));
    }),
    all = w.reduce((a, b) => a + b, 0);
  let s = 0;
  return w.map((x) => (s += x) / all);
};
plans.forEach(([, past, week, reset, five, five_reset], k) => {
  const end = begun + reset * HOUR,
    from = end - 7 * 24 * HOUR,
    n = Math.floor((begun - from) / 1800e3),
    c = curve(from, begun, n, k + 1);
  writeFileSync(
    join(bar, `history/claude-${past}.jsonl`),
    c
      .map((x, i) =>
        JSON.stringify({
          t: new Date(from + ((i + 1) / n) * (begun - from)).toISOString(),
          windows: [
            { id: "claude.weekly", used_pct: Math.round(week * x * 10) / 10, resets_at: new Date(end).toISOString() },
            ...(n - i < 5
              ? [{ id: "claude.session", used_pct: (five * (5 - n + i)) / 5, resets_at: new Date(begun + five_reset * HOUR).toISOString() }]
              : []),
          ],
        }),
      )
      .join("\n") + "\n",
  );
});
// A day and a night of work, and a little of the days before: when each of them worked, and when it waited for an answer ("1"), in hours before now.
const PAST: [account: string, folder: string, title: string, say: string, hours: [number, number, 1?][]][] = [
    [
      "claude-1",
      "research",
      "Port the field solver to Metal",
      "The solver runs on the GPU, 11 times as fast for 256³.",
      [
        [21.4, 20.2],
        [20.2, 19.7, 1],
        [19.7, 17.9],
      ],
    ],
    [
      "claude-1",
      "research",
      "Check the energy budget of run 9",
      "The budget closes to 0.3 %. What is missing goes through the lower boundary.",
      [[16.8, 15.9]],
    ],
    [
      "claude-1",
      "research",
      "Tests for the time stepper",
      "41 new tests, all pass. The periodic branch had none before.",
      [
        [9.6, 6.3],
        [6.1, 4.4],
      ],
    ],
    [
      "claude-1",
      "automation/cluster",
      "Index the outputs of all simulations",
      "1,204 files are in the index, 3 could not be read.",
      [
        [2.9, 2.2],
        [1.6, 1.1],
      ],
    ],
    [
      "claude-2",
      "report",
      "Rewrite section 3.2 around the new figure",
      "Section 3.2 now begins with the figure and is a page shorter.",
      [
        [19.5, 18.6],
        [18.6, 17.2, 1],
        [17.2, 16.5],
      ],
    ],
    [
      "claude-2",
      "report",
      "Answer the third point of the referee",
      "The answer is in reply.tex, with the run that shows it.",
      [
        [14.2, 13.1],
        [12.9, 12.2],
      ],
    ],
    ["claude-2", "simulations", "Four ways to limit the time step", "The local limiter wins: same accuracy, 40 % fewer steps.", [[9.2, 5]]],
    [
      "claude-2",
      "simulations",
      "Plot the velocity field of run 12",
      "The figure is in figures/field12.pdf.",
      [
        [2, 0.9],
        [0.9, 0.4, 1],
        [0.4, 0.15],
      ],
    ],
    [
      "claude-work",
      "simulations",
      "Growth rate of the slowest mode",
      "The growth rate follows $S^{-1/2}$ up to $S = 10^5$.",
      [
        [22.9, 19.9],
        [15, 13.2],
      ],
    ],
    [
      "claude-work",
      "simulations",
      "Less noise in the spectra",
      "Welch's method with 50 % overlap takes the noise down by 6 dB.",
      [
        [9.4, 8.1],
        [8.1, 5.6, 1],
        [5.6, 3.9],
      ],
    ],
    [
      "claude-work",
      "research",
      "New papers on adaptive meshes",
      "Seven papers matter for you. The second one contradicts figure 4.",
      [[3.2, 2.4]],
    ],
    [
      "claude-1",
      "personal-site",
      "A plainer page for the talks",
      "The page has one column now.",
      [
        [47, 45.6],
        [44, 43.1],
      ],
    ],
    [
      "claude-2",
      "research",
      "Convergence of the implicit scheme",
      "Second order in time, as it should be.",
      [
        [52, 49.5],
        [41, 38.4],
        [30.5, 28],
      ],
    ],
    [
      "claude-work",
      "report",
      "Outline of the talk in January",
      "Twelve slides, one thought on each.",
      [
        [66, 64.8],
        [33, 31.2],
      ],
    ],
  ],
  DIR: Record<string, string> = { "claude-1": ".claude", "claude-2": ".claude-secondary", "claude-work": ".claude-work" },
  past = PAST.map(([account, folder, title, say, hours]) => ({
    uid: `${account}:${claudeSession(home, DIR[account], join(h.wb, folder), { title, ago: hours.at(-1)![1] * 60, turns: [{ ask: `${title}, please.`, say }] })}`,
    hours,
  }));
/** The readings stay fresh as long as the world lives, or they would fade. */
const fresh = () =>
  plans.forEach(([file, , week, reset, five, five_reset]) => {
    const f = join(bar, file),
      j = JSON.parse(readFileSync(f, "utf8")),
      put = (id: string, used: number, h: number) =>
        j.windows.some(
          (x: any) =>
            x.id === id && Object.assign(x, { remainingFraction: 1 - used / 100, resetsAt: new Date(begun + h * HOUR).toISOString() }),
        );
    put("claude.session", five, five_reset);
    put("claude.weekly", week, reset);
    put("claude.weekly.fable", week + 11, reset);
    writeFileSync(f, JSON.stringify({ ...j, capturedAt: new Date().toISOString() }));
  });
fresh();
setInterval(fresh, 10 * 60e3).unref();
// Accounts at scripted services, connected the way the owner would do it. The scripted browser follows every page by itself.
const google = startService({ asks: ["send_message"] }),
  github = startService({ auth: "key" }),
  latex = startOverleaf("demo-key"),
  CLIENT = "1-demo.apps.googleusercontent.com",
  PAPER = "0123456789abcdef01234567";
google.known(CLIENT);
latex.project(PAPER, { "main.tex": "\\title{Closures for channel flow}\n\\begin{document}\nThe flow is slow.\n\\end{document}\n" });
writeFileSync(join(home, "browser"), `#!/bin/sh\n[ -e "${home}/no-browser" ] || curl -sL --max-time 5 "$1" > /dev/null &\n`, {
  mode: 0o755,
});
const parts = Object.fromEntries(["gmail", "calendar", "drive", "docs", "sheets", "slides", "tasks"].map((p) => [p, google.url]));
// What was on somebody's mind in the last weeks. The core reads it when it starts, so it has to be there before.
Bun.spawnSync([process.execPath, "-e", `(await import(${JSON.stringify(join(root, "core/db.ts"))})).openDb()`], {
  env: { ...process.env, HOME: home, BATON_DATA: data },
});
{
  const db = new Database(join(data, "baton.db")),
    DAY = 24 * HOUR,
    all: [days: number, category: string, kind: string, stage: string, title: string, text: string, more?: object][] = [
      [
        0.1,
        "Report",
        "idea",
        "open",
        "Two-temperature fit of the spectrum",
        "I want to fit the spectrum with two temperatures instead of one. The residuals above 2 keV look like a second component, and it might also explain the odd line ratios.",
        {
          agreed: begun,
          step: "Fit one observation with both models and compare the residuals",
          setup: "SOTA · high · whether it is enough better is easy to get wrong",
          open: ["Is the improvement larger than two more parameters would give by chance?", "Which lines are free of blends?"],
          notes: [
            {
              id: "n1",
              at: begun - 0.1 * DAY,
              by: "Sonnet 5.6",
              text: "A second component always fits better, so the question is whether it fits *enough* better. The line ratios are the stronger test, because they were not used in the fit.",
            },
          ],
        },
      ],
      [
        0.8,
        "Report",
        "question",
        "open",
        "Why does the flow slow down far out?",
        "Why does the flow slow down so far out? Has anybody measured it?",
      ],
      [
        2.2,
        "Report",
        "todo",
        "open",
        "Ask for more time on the cluster",
        "The allocation ends in January. I need about 40,000 core hours for the last two runs.",
      ],
      [5, "Report", "todo", "done", "Send the abstract for the spring meeting", "The abstract has to be in by the 20th."],
      [
        1.1,
        "Projects",
        "idea",
        "started",
        "App that knows what is in the cellar boxes",
        "A small app that tells me which box in the cellar holds what: I take a photo of the box, a model writes the list, and I can search it.",
        { step: "Photograph three boxes and see how good the lists are" },
      ],
      [
        6,
        "Projects",
        "idea",
        "open",
        "Weekly summary of all agents",
        "Every Sunday one page: what was finished, what stands still and why, and what it has used.",
        { agreed: begun, decided: ["One page, on Sundays"], step: "Write one by hand and see what is missing" },
      ],
      [
        9,
        "Projects",
        "thought",
        "open",
        "Small tools age better than large ones",
        "What I still use after a year does one thing. Everything that wanted to do more I have rewritten.",
      ],
      [3, "Everyday", "todo", "open", "Renew the passport", "I have to renew my passport before the conference in March."],
      [
        12,
        "Everyday",
        "question",
        "open",
        "Which bicycle light survives rain?",
        "The last two gave up after a month. Is there one that is really tight?",
      ],
    ];
  all.forEach(([days, category, kind, stage, title, text, more], i) => {
    const at = begun - days * DAY,
      id = `demo-${i}`;
    db.query("INSERT INTO ideas VALUES(?,?,?,?)").run(
      id,
      at,
      at,
      JSON.stringify({
        ...{ id, at, updated: at, title, text, kind, category, stage, step: "", setup: "", open: [], decided: [], notes: [], related: [] },
        words: [{ pour: `p${i}`, at, text, ...(i % 3 ? {} : { from: "iPhone" }) }],
        ...more,
      }),
    );
  });
  db.close();
}
if (QUIET) for (const d of Object.values(DIR)) for (const f of readdirSync(join(home, d, "sessions"))) rmSync(join(home, d, "sessions", f));
const core = Bun.spawn([process.execPath, "run", join(root, "core/main.ts")], {
  env: {
    ...ssh,
    PATH: process.env.PATH!,
    HOME: home,
    BATON_DATA: data,
    BATON_KEEP: "1",
    BATON_TOKEN: TOKEN,
    BATON_PORT: process.env.BATON_PORT || "0",
    BATON_UI: join(root, "dist/ui"),
    BATON_TAILSCALE: join(home, "tailscale"),
    BATON_CLAUDE_PROBE: "off",
    BATON_GATE_PORT: String(gate),
    BATON_AWAY: "0",
    BATON_PUSH_SINK: join(home, "push.log"),
    BATON_SECRETS: join(home, "secrets.json"),
    BATON_OPEN: join(home, "browser"),
    BATON_OVERLEAF: latex.url,
    BATON_SERVICES: JSON.stringify({ ...parts, github: github.url }),
  },
  stdout: "pipe",
  stderr: "inherit",
});
const end = () => {
  core.kill();
  latex.stop();
  rmSync(home, { recursive: true, force: true });
  process.exit(0);
};
process.on("SIGTERM", end);
process.on("SIGINT", end);
let port = "";
const lines = (core.stdout as ReadableStream<Uint8Array>).getReader();
while (!port) port = new TextDecoder().decode((await lines.read()).value).match(/ready (\d+)/)?.[1] || "";
if (!QUIET) await Bun.spawn([process.execPath, "run", join(import.meta.dir, "seed.ts"), data, h.wb], { stdout: "ignore" }).exited;

const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { "x-baton-token": TOKEN } } as any),
  waits = new Map<number, (v: any) => void>();
let n = 0;
await new Promise((ok) => (ws.onopen = ok));
ws.onmessage = (e) => {
  const d = JSON.parse(String(e.data));
  if (!d.t) waits.get(d.id)?.(d.r);
};
const call = (m: string, p: any = {}) =>
  new Promise<any>((ok) => {
    waits.set(++n, ok);
    ws.send(JSON.stringify({ id: n, m, p }));
  });
const add = async (p: any) => {
  const { id } = await call("connectionAdd", p);
  while ((await call("boot")).connections.find((c: any) => c.id === id)?.state === "busy") await Bun.sleep(50);
  return id as string;
};
await add({ service: "google", clientId: CLIENT, clientSecret: "demo" });
await add({ service: "github", token: github.knobs.key });
await add({ service: "overleaf", token: "demo-key", project: PAPER });
// One agent has looked something up in the mail and now wants to send one.
const PROMPT = "Ask the group whether somebody still has the output of run 14",
  via = (connection: string, tool: string, args: any) => "mcp use_connection " + JSON.stringify({ connection, tool, arguments: args });
writeFileSync(
  join(h.wb, "report/.story.json"),
  JSON.stringify({
    [PROMPT]: [
      "I will look for the list of runs first, so that the question is precise.",
      via("gmail", "search_mail", { query: "run 14 strong field" }),
      via("overleaf", "search", { text: "flow" }),
      "Run 14 is the strong-field case at 256³. It is not in the shared folder, so I ask the group.",
      via("gmail", "send_message", {
        to: ["group@example.org"],
        cc: ["adviser@example.org"],
        subject: "Output of run 14 (strong field)",
        body: "Hi all,\n\nthe output of run 14 (strong field, 256³) is missing in the shared folder. Does anyone still have a copy?\n\nThank you!",
      }),
      "Sent. I will continue as soon as there is an answer.",
    ],
  }),
);
// Two more are in the middle of something, step by step, and stay there.
const tool = (name: string, input: any, out = "", ms?: number) => "do " + JSON.stringify({ name, input, out, ms }),
  todos = (n: number, all: string[]) => ({
    todos: all.map((content, i) => ({ content, activeForm: content, status: i < n ? "completed" : i === n ? "in_progress" : "pending" })),
  }),
  FIT = "Fit the decay rate for all nine runs",
  FIT_LIST = ["Read the energy of every run", "Fit the first three e-folds", "Compare with linear theory", "Draw the figure for the paper"],
  CI = "Make the figure script twice as fast";
writeFileSync(
  join(h.wb, "research/.story.json"),
  JSON.stringify({
    [FIT]: [
      tool("TodoWrite", todos(0, FIT_LIST), "ok", 40),
      "I begin with the energy of each run, because the fit is only as good as its window.",
      tool("Read", { file_path: join(h.wb, "research/runs.csv") }, "run,n,dt,gamma\n1,128,0.02,0.153\n2,128,0.01,0.151\n", 60),
      tool(
        "Bash",
        { command: "python energy.py --all --out energy.npz", description: "Reads the energy of all runs" },
        "9 runs, 4096 samples each",
        90,
      ),
      tool("TodoWrite", todos(1, FIT_LIST), "ok", 40),
      "All nine runs are complete. The first three e-folds lie well above the noise, so I fit there.",
      tool("Bash", { command: "python fit_decay.py energy.npz --folds 3", description: "Fits the decay rate of nine runs" }),
    ],
    [CI]: [
      tool("Grep", { pattern: "savefig", path: join(h.wb, "research") }, "figure.py:88", 50),
      tool("Read", { file_path: join(h.wb, "research/figure.py") }, "import numpy as np\n", 60),
      "Most of the time goes into drawing 40,000 points one by one. I draw them as one collection.",
      tool("Bash", { command: "pytest -q tests/test_figure.py", description: "Compares the new figure with the old one" }),
    ],
  }),
);
if (!QUIET) {
  await call("start", { account: "claude-work", cwd: join(h.wb, "research"), prompt: FIT, access: "full" });
  await call("start", { account: "claude-1", cwd: join(h.wb, "research"), prompt: CI, access: "full" });
}
const u = QUIET ? "" : await call("start", { account: "claude-2", cwd: join(h.wb, "report"), prompt: PROMPT, access: "ask" });
for (let yes = QUIET ? 2 : 0; yes < 2;) {
  const p = (await call("boot")).sessions.find((s: any) => s.uid === u)?.pending[0];
  if (p) {
    await call("answer", { uid: u, id: p.id, answer: { choice: "ok" } });
    yes++;
  }
  await Bun.sleep(60);
}
// Half a year of use, so that the calendar and the days have something to show.
{
  const db = new Database(join(data, "baton.db")),
    all = (await call("boot")).sessions.filter((s: any) => s.account.startsWith("claude") && s.updated > 0),
    iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    models = ["claude-opus-5-6", "claude-fable-5-2", "claude-sonnet-5-6"];
  db.run("PRAGMA busy_timeout=4000");
  for (let i = 181; i >= 1; i--) {
    const d = new Date(begun - i * 24 * HOUR),
      // More from month to month, less at the weekend, and now and then a day off.
      base = (0.25 + (181 - i) / 190) * (d.getDay() % 6 ? 1 : 0.3) * (0.3 + Math.abs(Math.sin(i * 2.3) + Math.cos(i * 0.9)));
    if (Math.sin(i * 5.1) < -0.86) continue;
    all.forEach((s: any, k: number) => {
      const n = base * Math.abs(Math.sin(i * 1.3 + k * 2.1));
      if (n < 0.22) return;
      db.query("INSERT OR REPLACE INTO usage VALUES(?,?,?,?,?,?,?,?,?,?)").run(
        `demo:${k}`,
        s.uid,
        iso(d),
        models[(k + (i % 5 ? 0 : 1)) % 3],
        Math.round(n * 9_000),
        Math.round(n * 21_000),
        Math.round(n * 2_400_000 * (0.7 + 0.3 * Math.sin(i))),
        Math.round(n * 140_000),
        Math.round(n * 390) / 100,
        Math.round(n * 60) + 1,
      );
    });
  }
  // What agents have done with the connected accounts in the last days.
  const at = Object.fromEntries((await call("boot")).connections.map((c: any) => [c.service, c.id])),
    did: [hours: number, service: string, part: string, tool: string, look: 0 | 1, session: number, state: string, what: string][] = [
      [51, "google", "calendar", "list_events", 1, 11, "ok", "next week"],
      [50.8, "google", "calendar", "create_event", 0, 11, "declined", "Practice talk, Thursday 10:00"],
      [33, "google", "drive", "search_files", 1, 11, "ok", "slides group meeting"],
      [26, "github", "github", "list_issues", 1, 0, "ok", "field-solver"],
      [25.9, "github", "github", "create_issue", 0, 0, "ok", "Halo cells are copied twice on the GPU"],
      [18, "overleaf", "overleaf", "read_file", 1, 4, "ok", "main.tex"],
      [17.3, "overleaf", "overleaf", "edit_file", 0, 4, "ok", "main.tex, section 3.2"],
      [13, "google", "gmail", "search_mail", 1, 5, "ok", "from the editor, November"],
      [12.4, "google", "gmail", "create_draft", 0, 5, "ok", "Reply to the referees"],
      [4.6, "github", "github", "get_pull_request", 1, 2, "ok", "field-solver #41"],
      [0.6, "google", "sheets", "append_rows", 0, 7, "ok", "Runs, 3 rows"],
    ];
  for (const [hours, service, part, tool, look, session, state, what] of did)
    db.query("INSERT INTO connlog(at,conn,part,tool,look,uid,account,state,ms,what) VALUES(?,?,?,?,?,?,?,?,?,?)").run(
      ...[begun - hours * HOUR, at[service], part, tool, look, past[session].uid, PAST[session][0], state, 400, what],
    );
  for (const { uid, hours } of past)
    for (const [a, b, asked] of hours)
      db.query("INSERT OR REPLACE INTO stretches VALUES(?,?,?,?)").run(uid, begun - a * HOUR, begun - b * HOUR, asked || 0);
  db.close();
}
// One of them is to go on in the night.
await call("trigger", {
  when: { type: "time", at: begun + 1.6 * HOUR },
  do: { type: "send", uid: past[3].uid, text: "Look again for new files." },
  label: "Look again for new files",
});
// The owner keeps two of them together.
const titled = (await call("boot")).sessions.filter((s: any) => /^(Outline of the|Check the citations)/.test(s.title));
await call("folderPut", { uids: titled.map((s: any) => s.uid), name: "Report" });
await call("phonesOn", { on: true });
const { code } = await call("pairStart", { scope: "act" }),
  phone = proxy(gate, NAME, WHO);
await fetch(phone.url + "/pair", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ code, name: "iPhone" }),
});
console.log(`mac http://127.0.0.1:${port}/?t=${TOKEN}\nphone ${phone.url}/`);
if (process.argv[2]) setTimeout(end, +process.argv[2] * 1000);
await core.exited;
