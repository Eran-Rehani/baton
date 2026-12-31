# AGENTS.md: Baton

**Are you bringing Baton to another system or another person? Read [PORTING.md](PORTING.md) first.**

Personal Mac app that watches, drives and coordinates the owner's AI coding agents. It also runs on Ubuntu. Read `docs/ARCHITECTURE.md` first, and `docs/DESIGN.md` before
you change the interface.

## Hard rules
- **Provider data is read-only.** Never write to `~/.claude*`, `~/.codex`, `~/.gemini`, OpenCode's database or AI Quota Bar's
  folder. There are two exceptions: `relay.ts` → `handoff` mode `move` copies one transcript between personal Claude profiles, and `bin.ts`
  deletes a session that the owner has selected and confirmed in a sheet (asked for on 25 Dec 2026). Of Claude only what its SDK would
  delete, and into `deleted/`; the others through their own interface. Never delete by a schedule, for an agent or from a phone.
- **No credentials of the agents.** Never read, log or send their logins, keys or Keychain items; the one exception is an API key, below. From Claude's account files only the
  price list (`additionalModelCostsCache`) is read, and from its `settings.json` the chosen model (`actual()` in `hub.ts`).
- **Logins of connected accounts** live in the Keychain through `core/connections/secrets.ts` and nowhere else: never in a file, the
  database, the log, a command line, an answer to an agent, a window or a phone. They are sent only to the service they belong to.
- **Subscriptions, unless the person says otherwise.** `agentEnv()` removes API-key and gateway variables for every child process. The only way back is the
  switch for one agent in *Settings › Safety* (`Account.ownKey`, `core/keys.ts`; owner, 31 Dec 2026, because Anthropic does not allow a program that runs
  Claude Code to take a way of signing in away from its user). Such an agent costs money, so nothing starts it by itself (`isMetered`). A key is handed to its
  agent and is never stored, logged or shown; only its name is. Pay-per-token models need a confirmation; paid overage stops the turn.
- **Everybody uses their own accounts.** No feature may share, pool, lend or resell one, or pass a request of one person through the account of another.
- **Fable 5.2 only with Claude Work**: no other subscription of the owner includes it, although every account lists it. `ONLY` in `config.ts`,
  checked by `missing()` in `policy.ts` on every way that leads to a model. Do not start it elsewhere, also not for helpers of your own.
- **Claude Work**: what it is used for is the owner's decision (27 Dec 2026). Do not build in a refusal for it. Whether it is kept apart is the owner's switch
  (`prefs.apart`, read in `loadAccounts()` only); while it is on, `group` is "institutional" and the checks in `policy.ts` hold on every path that starts
  or continues work or sends content, and raw personal transcripts never enter that profile. What Baton chooses by itself goes through `unasked()`.
- **Official interfaces only**: stream-json, app-server, ACP. No terminal scraping, no private sockets or key files.
- **Nothing is approved without the person.** Never add automatic answers to permission requests. This includes the questions that a
  connected service asks itself: they are shown as they come.
- **A connected account is changed only through `use()`** in `core/connections/index.ts`, which asks first. What is on the card is what is
  sent: cards are never cut (`CARD` refuses what is too large), and a lasting yes names account, tool, way of using it and target. An
  account that is kept apart gets a connection only by an explicit yes, reviewers never.
- **Phones get nothing by default.** A call reaches a phone only through a rule in `core/remote.ts`, with every parameter checked and the
  answer trimmed. Trust questions, money, lasting permission rules, full access, terminals, files and settings stay on the Mac. Another Mac of the
  owner (`scope: "mac"`) may do everything. It is paired with a code of its own; a phone's right is never raised to that.
- **"I got a Mac mini"**, or any other Mac that is to hold the sessions: follow `docs/MAC_MINI_SETUP.md`. Signing in, keys, permissions and the
  access through Tailscale are the owner's.
- **Never switch on Tailscale Serve, Funnel or certificates yourself**, also not for a test. Tests use `tests/phone-proxy.ts`.
- **Other machines**: only through `core/machines/ssh.ts` (no passwords, known hosts only, the cluster only through the owner's open
  connection). Values travel as Base64. Paths with `sealed-runs` or `embargo` are closed; keep the check on the machine and in the tests.
- **System monitors and machine probes only read.**
- **Pictures reach no agent by the way.** They never go into a transcript, a hand-off, a summary, a log or the search. An agent gets a number and no
  path; what shows it a picture needs the owner's hand or yes, and an account that is kept apart gets nothing. Do not open the owner's pictures.
- **On the PC end only what Baton has started** (`end()` in `pictures/pc.ts`: process number and start time), never with the owner's stop scripts,
  and delete only in folders named `baton`.
- Commit locally when asked to work on Baton; never push or publish without a new, explicit request.
- **A release** for others: raise the version in `package.json` and `core/version.ts`, write its part of `CHANGELOG.md`, and run all tests. Pushing
  `main` and the tag `v<version>` needs the owner's yes, each time. GitHub then tests, builds and lays down a draft, and the owner publishes it. Never move a tag
  or change the files of a release that is out. `BATON_RELEASE=1` belongs to that workflow only: such a build replaces itself with the newest release.
- **Separate copies** end only through `copies.ts`: look first, refuse when anything of the owner's is in the way, never push, never write Git
  settings, remove only a folder in `worktrees/` that the project's Git knows, and only a branch that starts with `baton/`.
- **Git for Overleaf** runs only through `raw()` in `overleaf.ts`: never in the folder's own Git, never with the Mac's Git settings.
- **Two systems, one source, and the Mac version is the main one** (owner, 30 Dec 2026). Whatever asks a program of the system, or names a path of it,
  goes into `core/desktop.ts` or `core/os.ts`, for both systems at once. Write texts and shortcuts as for a Mac; the build for Linux changes them (`scripts/linux/words.ts`). A change for Linux must not change the Mac.
- **The fence on Linux** (`core/local/fence.py`) is what keeps readers from writing. After every change there or in `sandbox.ts` run `local-fence` and
  `claude-fence` on a real Linux. Never add a way around it for convenience, and never tell anybody to switch off AppArmor.
- **macOS permissions are the owner's.** Never edit the TCC database or click such a question away. `scripts/sign.sh` keeps the signature.
- Tests never touch the real Keychain (`BATON_SECRETS`), browser (`BATON_OPEN`) or services (`BATON_SERVICES`, `BATON_OVERLEAF`).
- When testing, never print or screenshot the owner's real sessions. Use `tests/home.ts` (synthetic home) and the scripted agents.

## Layout
`core/`: `os` + `desktop` (what differs between macOS and Linux), `api` (all calls), `server` (Mac door), `gateway` + `remote` + `devices` + `push` + `away` + `tailnet` (door for phones and other Macs), `standby` (does another Mac lead?), `host-cli` (commands on that Mac), `hub` (live
state), `private` (ephemeral sessions, self-cleaning workspace, crash sweep), `*-driver`/`codex`/`acp` (agents), `signin` (who is signed out), `claude-index`/`opencode-db` (history), `codex-usage` (tokens of
Codex), `insights`, `stretches` + `day` + `lanes` (when each agent worked or waited for the owner, and the line of time), `activity` (running commands, timers), `files` (what the owner attaches), `folders` (of the list), `bin` (deleting),
`relay`, `merge` + `digest` (several sessions become one; what a conversation holds), `team` (agents of agents), `lease` +
`commands` (who leads the research, what a shell line really runs), `notices` + `notify-cli` + `wording` (messages, and how they read), `math` (formulas: what agents are told of them, and how they read as plain text),
`repeat` + `calendar` (schedules that come again), `prompts` + `prompt` (saved ones), `copies` + `copy-notes` (separate copies), `ideas` +
`sorting` + `oneshot` (ideas, and single/multi-step questions to a model), `takes` + `guide/` (which class of model and effort a piece of work takes), `sites` (what conversations about ideas look up without asking), `recap` + `findings` (fast session summary since the last prompt, and what its agents have found so far), `overview` (one picture of all recent sessions, kept up to date), `history` + `suggest` + `duplicate` (unified `HISTORY.md` log with quiet auto-updates, agent `history` MCP tool, verified 3+3 session suggestions, and local duplicate-task warning on New Session), `todo` + `asks` (what waits for the owner, over all sessions, without a model), `names` + `naming` (what sessions are called), `quota`, `advice` (which subscription first), `flagged` (what a safety check of a model stops), `cache` (what a long
conversation costs), `spare` (summaries in time, helpers), `anew` (goes on in a new session), `updates` (which build is installed, ready, or waited for; the rules of `scripts/install.sh`), `releases` (newer versions on GitHub, for a Baton from there), `first` (the first page, and what is sent about a problem), `keys` (an API key of the shell, for the agent that may use it), `sleep` + `sleep-words` (prepare for lid-close, countdown, wake and recovery, and what agents hear of it), `policy`, `systems`, `machines/` (`probe`
looks, `use` keeps the last hour of load and memory, `ssh` leads there, `tunnels` keeps ports open, `agents` lets Claude work there), `local/` (Baton's own agent for local models: `servers`,
`wire`, `driver`, `tools`, `exec` + `sandbox`, `context`, `store`), `film` + `filmed` (a conversation becomes a video: the skill in `skills/explainer-video`, its tools, how far it is), `pictures/` (`index` store and line, `comfy` + `recipes`, `card` + `pc` the
graphics card, `clean`, `tool` for agents), `connections/` (other accounts: `catalog` services, `connect` sign-in, `index` rules and requests,
`door` the tools agents get, `client` + `mcp` the protocol, `overleaf` over Git) · `ui/` Preact, the same bundle for Mac and phone
(`isPhone`) · `shell/` Swift: `main` the window, `panel` the menu bar and the quick entry, `inview` what is kept above other apps, `icon` · `shell/linux/` Python: `baton` the window, `snapshot` for tests · `skills/` what comes with the app for agents · `tests/` · `scripts/`, `scripts/linux/`:
`build` (the package), `words`, `icon`, `install` · `install.sh`: the line that others install Baton with

## Work on it
`scripts/dev.sh` runs the core from source with its own data and prints a browser link. `scripts/test.sh` runs everything in about two
minutes (`JOBS=8` for eight files at a time); the interface tests need a fresh `scripts/build.sh`. `scripts/demo.sh` starts a synthetic world
(agents, machines, a paired phone) and prints two addresses for a browser; `scripts/screenshots.sh` takes the pictures of the documentation
from it. `tests/native.sh` opens the real window for some seconds: run it when nobody uses the Mac. `bun tests/native-mac.ts` (half a minute, nothing on the
screen) runs the real app against a pretend Mac mini behind TLS: after every change in `shell/`, of `gateway.ts` or `ui/RemoteHost.tsx`.
`bun tests/native-quit.ts` (15 seconds, nothing on the screen): after a crash the app starts its core again, after a quit it does not.
`bun tests/native-leak.ts` (half a minute, nothing on the screen): whether WebKit gives back what it draws. After every change of an area that scrolls.

**On Linux** the same `scripts/test.sh` runs, the interface included (`apt install xvfb python3-gi-cairo` besides what the package needs), and
`scripts/build-ui.sh` comes before it. `bun scripts/linux/build.ts` makes the package, also on the Mac. `xvfb-run bun tests/native-linux.ts` leads the
real window for a quarter of a minute: after every change of `shell/linux/baton.py`. Without a Linux at hand: `limactl create --mount-none
template:ubuntu-24.04` gives one on the Mac in two minutes, with nothing of the owner's in it. A real GNOME runs there without a screen, in
`dbus-run-session`: `gnome-shell --headless --virtual-monitor 1500x940 --wayland --unsafe-mode`. Then `org.gnome.Shell.Eval` presses keys (a virtual
device of Clutter) and closes windows, and `org.gnome.Shell.Screenshot` takes pictures. Other versions of Ubuntu: `podman run`, but not as root, or GTK on
26.04 cannot draw its icons.

`tests/real-claude.ts` (run it with Bun) puts the installed Claude Code into Baton, in a synthetic home and against a pretend API
(`tests/fake-api.ts`): no login, no quota, a few seconds. Do that after an update of Claude Code and whenever its driver, the hook or the door
has changed. The scripted agents only do what somebody believed that Claude Code does.

`skills/explainer-video` is the skill for videos, and this copy is the one that is shipped: improve it here. It speaks of bells and pendulums and never of the
owner's field, because it is public. After a change: `scripts/video test`, `scripts/video preview` of a new example (`EXPLAINER_ENV` names the tools), then the tests `film` and
`film-ui` (`BATON_FILM=<file.mp4>` plays a real film in it).

## Lessons that cost time
- `homeDirectoryForCurrentUser` and `NSHomeDirectory()` ignore `HOME`: a test of the app wrote into the owner's Downloads. Use `homeFolder`. And
  `UserDefaults` ignores it as well: a test wrote two settings into the owner's own. Nothing is written there while a test runs the app (`tested`).
- `pgrep` and `pkill` leave out their own ancestors unless `-a` is given. In a session of Baton that is Baton itself: `install.sh` took it for closed
  and put the new app under agents that worked. And what is started in a session ends with Baton, so an installer there starts itself anew on
  its own (`apart` in `scripts/guard.ts`). For Baton it is `scripts/install.sh --when-free` and nothing else, no script of your own beside it:
  the guard only knows who reports to it. Look first with `--status`.
- The bash of macOS (3.2) cannot read a here-document inside `$( )`: it runs the text on *this* Mac. Put it into a function. Its `rsync` is
  openrsync and knows no `--info`.
- `until(async () => …)` in a test waits for nothing: a promise is true. And `install.sh` run from the repository in a test would replace the
  owner's `dist/previous.app`; run a copy of the scripts.
- `x ??= (async () => { try … finally { x = null } })()` hangs forever if the function ends before its first await. Use `shared()`.
- One process per session: start agents only through `ensure()`, stop them only through `retire()`. Late events of a replaced process
  must not reach its successor (`sink()` checks this).
- Animation frames and `useEffect` stall in hidden windows. Transcript updates have a timer fallback; keep it. What has to listen at once (Escape in a
  menu, a finger on a row) is attached in `useLayoutEffect`.
- A signal that an `effect` reads and writes makes it wait for itself: `x.value++` does both. It ended the start of the window without a word. Use
  `peek()`.
- Swift starts the core with a clean signal mask. Without it, agents and their commands ignore SIGTERM.
- `USER` must be set for agents: Claude Code looks up its login by user name.
- Codex's `total_token_usage` leaves out the requests that compact a conversation, and goes on from the origin in a branch. Count
  `token_usage_record` where it exists, otherwise the steps of the total.
- A reply of the Codex app-server can be over 100 MB on one line. Parse bytes, page histories, and copy slices of large strings (`own()`).
- `claude -p` skips the folder-trust dialog, so Baton asks itself (`trusted()` in `hub.ts`).
- Screen captures are blank while the Mac is locked. Use `BATON_SELFTEST=<file.png>` instead.
- An effect can run after the click it must not overrule. Remember a person's choice in a ref, not in state read by the effect.
- "The window shows it" does not mean that somebody is there. Notices are always reported and marked as seen; `away.ts` decides.
- A suspended phone cannot say goodbye: presence of phones expires, and calls carry keys because the answer may be lost.
- macOS answers a notification request that nobody sees with a lasting "no". Ask only after a click.
- The Keychain tool reads lines of 4096 characters and cuts the rest without an error. `secrets.ts` stores pieces and reads them back.
- Claude Code gives up a tool call after five minutes without a sign of life. The door sends one every 15 s while the owner decides.
- Google's servers refuse to send, share or delete for programs that cannot show Google's own question (`onInput`).
- An ad hoc signature is a new app to macOS with every build, and all permissions are gone. Sign with the same key.
- `codesign` finds a key only in keychains on the search list. An own `HOME` for the command gives it an own list.
- `body.cancel()` does nothing while a reader holds the stream. Use `pieces()` in `http.ts`, which has the time limits too.
- A Mac takes `é` in two spellings, and `a.tex` and `A.tex`, for one file; Git and Overleaf do not. Compare names folded (`snapshot()`).
- `git clone` or `push` with the Mac's settings reaches the real Keychain, also in a test. Set `GIT_CONFIG_NOSYSTEM`.
- A real `git merge` overwrites ignored files without a word, also with `--no-overwrite-ignore`, which only holds for a fast-forward. And
  `git merge-tree` ends with 1 for a conflict and for a mistake: look at what it prints.
- The tools of Google alone are 800 kB of descriptions. Agents get two tools and look up the rest.
- WebKit slows the timers of hidden pages to one second; long interface tests take longer for that reason only.
- Class names in `ui/styles/` are global. `.off`, `.go`, `.pick`, `.now` and `.tile` each hit two different things once. Look whether a name is in use
  first.
- In a grid like `.sheet-b` a list that scrolls by itself is squeezed to nothing when the sheet is long (`grid-auto-rows: max-content`). And in
  a grid row of a fixed size WebKit leaves an item with `align: end` where it was when its content grows. Limit the item, not the row.
- A row of buttons that cannot wrap loses its last one on a phone, and that is the one that does something: on 25 Dec 2026 a fourth choice in
  the sheet for a new session had pushed *Start* off the screen of every iPhone. The width of the page does not show it, because a sheet cuts off
  what is too wide. `tests/phone-fit.test.ts` looks at each button, with the longest names, sideways, and with the keyboard open. Whoever adds a
  button to a row runs it.
- On an iPhone `vh` is the whole screen, also what lies behind the keyboard. What has to stay above the keyboard is measured by `--vh`, which
  `fit()` in `Phone.tsx` sets. And a window on the Mac has no `env(safe-area-inset-*)`: that test writes the real numbers in.
- What a program lists can be older than what was just done to it: Codex and Antigravity still name a session for a moment that they have
  deleted. And a file that is being indexed brings its session back into the database after it was erased (`readOut()`).
- A test that expects "at 01:30" passes by day and fails from 22:00, when that is tomorrow and the text names the day. Before saying
  "all tests pass", run them once more under another clock: `TZ=Europe/Moscow scripts/test.sh`. The window keeps the clock of the Mac even then,
  so a date that it should show is worked out inside it.
- "Is Baton busy?" for a script is `active()` in `hub.ts`, not only who works now: a timer of an agent dies with its process.
- **A pause makes long conversations dear.** The cache of a conversation lives an hour, that of a helper five minutes. On 24 Dec 2026
  "Continue where you stopped" and four messages to old helpers read 3.9 million tokens again: 24 % of a 5-hour window in one minute, for
  6,000 tokens of work. So: whatever sends into a session by itself goes through `pass()` in `anew.ts`, never through `hub.send` directly.
  And as an agent working here: do not wake up an old helper. Commit what lies in its worktree and give the rest to a new one with a short
  brief.
- A summary has to come before the limit. At the limit nothing can be summarized, and after the pause a summary reads everything once more.
- The real Claude Code can be tested without quota (`tests/real-claude.ts`). A pretend API reports any size of context and shows what is really
  sent. It needs an own `HOME` and an own `security` in the path, so that it never reaches the Keychain.
- When the first process of a terminal ends, macOS hangs up on all that is left in its foreground group. `ssh -f` protects itself, but not the
  second ssh that it starts for a `ProxyJump`, and the connection dies in the moment of success: every right one-time code looked wrong.
  `set -m` makes ssh a job of its own. With a pretend ssh all tests had passed; `login-gateway.test.ts` has the real one and two servers here.
- With `ControlPersist` ssh drops what the gateway says. All that is left of a refusal is `Connection closed by UNKNOWN port 65535`.
- A terminal writes out what is typed before a program asks, passwords too. `openTerm(…, hidden)` switches that off before anything starts.
- Run the tests, read the result, and commit in a separate step: a pipe hides the exit code. The sheets in `ui/styles/` have one rule per line and are
  not formatted by Prettier.
- Files with scripts in them are written with a file tool. A safety check of Claude Code stops long here-documents that it cannot read.
- A closed Mac is not off. Every few minutes macOS wakes it for some seconds, processes run, and a command that ends then wakes its agent: on
  27 Dec 2026 one fought with `ENOTFOUND` for 25 minutes in the bag. What holds while the lid is closed has to be tried against dark wakes.
- `track()` keeps a `ScheduleWakeup` after it has rung. Whether it did is seen by `updated` of its session, not by the list.
- The owner's Claude profiles have `autoCompactWindow` at 1,000,000, so conversations can grow that far. Baton leaves that alone and offers
  less under Settings › Agents › *Longest conversation*. It is the owner's decision.
- What Claude Code says and `claude-parse.ts` does not know is dropped without a word. On 27 Dec 2026 it changed the model of the owner's sessions nine
  times and explained it each time, and all that could be seen was another name in the corner. After an update of Claude Code look for new kinds of
  `system` records in the transcripts, and in `sdk.d.ts` of its Agent SDK.
- An `interrupt` does not close a question that Claude Code has asked with `request_user_dialog`. It has to be answered, or the turn never ends. The
  scripted agent did close it, and only `tests/real-claude.ts` showed that.
- Windows cuts a command line at 8,191 characters. A PowerShell script that is sent encoded has almost three times its length.
- A process that WMI starts on the PC may have another temporary folder than the SSH session that started it. Notes between the two need a fixed place.
- Windows' counter `GPU Process Memory(*)\Dedicated Usage` is wrong for some programs: on 25 Dec 2026 it gave an overlay 5.8 TB and the desktop
  five times what it had. `Total Committed` is right there, but missing for others. Take the smaller one, and the card's total as the limit.
- Linux on the PC (WSL 2) holds the graphics card under the name `vmwp`, the worker of its virtual machine, not `vmmem`.
- After a server was restarted, the first request may go over an old connection and fail. Look once more before you conclude that it is off.
- A file that several processes read and write is replaced in one step (`writeJson()`, or a temporary file and `renameSync`). `writeFileSync` leaves
  half a file for a moment, and a test that read one all the time failed once in forty runs, in a place that had nothing to do with it.
- A test that looks for one event right after another one passes on a free Mac and fails on a busy one. Wait for what is checked. Before a
  release run everything once with `yes > /dev/null` in the background.
- `autofocus` counts once in a page, by the standard. WebKitGTK 2.52 keeps to it: from the second sheet on, what was typed went nowhere, and every test on
  the Mac passed. `ui/focus.ts` gives the focus to each field that appears; it has to stay the first import of `main.tsx`.
- Ubuntu keeps user namespaces from ordinary programs (since 23.10). bubblewrap ends with "setting up uid map: Permission denied", and with it the
  sandbox of Claude Code; it then only asks, and after a yes a reviewer could write. Try such things on a stock system.
- Who may write into a profile of Claude Code can have another session run something (hooks, `shell-snapshots/`). So a reader's commands never may.
- `xvfb-run` is a script of `sh`, and functions that bash has exported do not get through it. The scripts start `Xvfb -displayfd` themselves.
- History leaves out what lies in `/tmp`. On Linux that is where temporary folders are, so homes of tests have to lie elsewhere (`TMPDIR` in `test.sh`).
- Codex's sandbox is made of bubblewrap too. It says so once, at the start (`configWarning`), and then every command fails. `holds()` in `codex.ts` tries it.
- A click by script on a button that is off does nothing and says nothing. Wait until it is on: `const b = B("Start"); return !b.disabled && b;`
- GNU grep knows `\d` only with `-P`, GNU stty no `dsusp`, GNU sed no `-i ''`. A process that has ended and was not collected still answers `kill 0`.
- WebKit on macOS 26 loses memory where something scrolls: when the content grows beyond 2048 points it gets another layer, and the first one is never
  freed. On 28 Dec 2026 that was 1 GB in Baton's window after 19 hours, as "owned unmapped (graphics)" of the page and held by the app itself, so that
  loading the page again does not help. An area that scrolls must draw nothing itself: no background, and `will-change: opacity` on what is in it.
