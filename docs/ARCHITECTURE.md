# Baton: architecture

A core that knows and controls everything, and clients that show it. The Mac window is one client, the phone another. Agents and
machines are reached through adapters, so a new provider or computer changes one file, not the design.

```
Baton.app (Swift, local or remote MacBook)     iPhone (home-screen web app)
window, menus, shortcuts, notifications,       same interface, phone layout
menu bar, quick entry,                         (ui/Phone.tsx, ui/touch.ts)
remote file open, OAuth relay, local fallback         │ https, Tailscale only
   │ local: 127.0.0.1:random (token)                  │
   │ remote: https://<host>.ts.net (scope "mac")      │
   └─────────── server.ts / gateway.ts ── api.ts ─────┘  remote.ts (phone allowlist only)
                                                         devices.ts · push.ts · away.ts
                                │
   hub        live state of every session, approvals, queues, reserve, read/unread
   drivers    claude (stream-json control protocol) · codex (app-server) · acp (Antigravity, OpenCode, any ACP agent)
              local (Baton's own agent around a model on any of the owner's machines)
   index      provider files → SQLite (sessions, usage, full-text search); read-only on provider data
   relay      hand-offs, cross-checks, comparisons, schedules · repeat.ts: what comes again, sessions that start by themselves ·
              calendar.ts: when · merge.ts: several sessions become one · digest.ts: what a conversation holds, without a model ·
              recap.ts: fast Haiku summary since the last user prompt, outside the session's context (over live Transcript + oneshot.ts) ·
              history.ts + suggest.ts + duplicate.ts: unified HISTORY.md log (quiet auto-updates + manual sweep, MCP `history` tool), 2-turn verified Continue + Something new suggestions, and local zero-LLM duplicate-task warning on New Session ·
              sleep.ts: prepare agents for lid-close/shutdown (wrap up, parallel compact), countdown mode, wake/network detection and auto-resume; sleep-words.ts: what they hear
   bin        deleting sessions, each agent's own way, and putting them back · folders.ts: the owner's folders in the list
   team       agents that work for another agent: starting, waiting, answers
   lease      who leads the research programme; keeps the others from submitting jobs (commands.ts: what a shell line really runs)
   prompts    requests to use again, one list for all windows and phones · prompt.ts: the gaps in them
   copies     separate copies (Git worktrees): what changed, bring in, throw away
   quota      asks Claude and Codex + live readings + AI Quota Bar + forecast · advice.ts: which subscription first
   ideas      what the owner pours out → entries, by a model (sorting.ts) that is asked single questions (oneshot.ts)
   pictures   made and changed by models on the owner's PC: comfy (the calls), recipes (the workflows), card (who has the graphics card),
              pc (what runs there), tool (what an agent gets)
   private    ephemeral sessions: self-cleaning folder per session, private uploads & pictures, startup crash sweep (`private.ts`)
   machines   this Mac, Windows, Linux, Slurm over the owner's SSH; nothing installed there · agents.ts: Claude working on one of them
   connections  the owner's accounts at other services → one small MCP server for all agents (door.ts, http 127.0.0.1/mcp)
   systems    read-only monitors of the owner's automations
   glance     what the menu bar and the Dock show, in one small answer
   stretches  when each agent worked, and when it waited for the owner; two weeks of it
   day        the last hours of all agents on one line of time, from that and from the agents' own files · lanes.ts: rows for what overlaps
   policy     account rules, pay-per-token gate, paid-overage breaker
```

## Decisions
1. **Official machine interfaces only.** `claude --input-format stream-json` with host-answered permissions, `codex
   app-server`, ACP. No terminal scraping, no private sockets, no credentials: each CLI keeps its own login.
2. **Provider files stay the source of truth.** A session started in Terminal appears in Baton and one started in Baton
   can be resumed in Terminal. Baton's own database holds only an index and its own metadata (pins, folders, links, triggers);
   deleting it loses no conversation. Baton changes these files in two places only, both by the owner's hand: a conversation that moves to
   another personal Claude account (`relay.ts`), and one that is deleted (`bin.ts`).
3. **One transcript model** (`core/types.ts` `Item`). Live events and stored history go through the same parser, so a
   session looks the same live and reopened.
4. **One function table, two doors.** `api.ts` holds every call. `server.ts` gives all of them to the local Mac window. `gateway.ts`
   sits behind Tailscale Serve for the owner's account only and separates paired **phones** (`scope: "view" | "act"`, strictly filtered by
   `remote.ts` — a new call is closed to phones by default) from paired **Macs** (`scope: "mac"`, paired only with
   a code of its own and never raised from a phone; they get everything).
5. **Exactly once.** Calls that do something carry a key. The client sends them again after a broken connection, the core does them once
   (`serveRequest`). After a restart of the core they are given up and reported, never sent late.
6. **Tell the person where they are.** `hub.notify` always reports, marked as seen when a window shows the session. The Mac shows a
   notice unless it was seen; a paired Mac says whether somebody sits at it.
   The phone rings when nobody is at the Mac, or when a question stays open for a
   minute (`away.ts`).
7. **Machines without agents on them.** A machine is an SSH alias and a kind. One script per kind only reads and is asked only while
   somebody looks or a watched job runs; the cluster's shared gateway at most every 45 s. Values travel as Base64, never inside a
   command. The cluster is reached only through the connection the owner has opened; if that is gone, the address leads nowhere, so
   no login can start by itself. What the answers say about load and memory is kept for an hour, in memory only (`use.ts`), for the lines on the
   page of a machine. This Mac adds a reading of its own counters once a minute, which takes no shell.
8. **Memory first** (16 GB Mac): idle agents hibernate (process ends, session resumes on the next message), list
   processes are started on demand, WebKit instead of Electron.
9. **The newest reading counts.** Claude Code (`get_usage`) and Codex (`account/rateLimits/read`) are asked through their own interfaces, without a
   model call; running sessions and AI Quota Bar, if it is installed, add theirs. Stale is stale; a passed reset is unknown, not 100 %.
   What an old reading does still tell is when a window ends, and that is what the recommendation uses.
10. **Guardrails are code**, from the owner's written rules: API keys are removed from agent environments; a turn that starts using paid
    overage is stopped; agents stop at the owner's reserve; an account of an institution that the owner keeps apart is refused in personal
    projects (also through a worktree or a link), and personal transcripts are never copied into it (decision 43). A model that only one subscription includes (`ONLY` in `config.ts`, now Fable 5.2) is
    not offered with the others and refused there, for sessions, for agents of agents and for Claude Code's own helpers.
11. **One process per session.** `ensure()` starts at most one agent per session, `retire()` waits until the old one is gone, and
    events of a replaced process are ignored. Stop is honoured in every phase, also while an agent is starting.
12. **Read-only means blocked, not asked.** Claude reviewers run in Claude Code's own macOS sandbox with writing to the project and
    the home folder denied, without edit tools and without connectors; Codex uses its read-only sandbox.
    A turn that a limit has cut off goes on after the reset (`goOn()` in `relay.ts`), as a scheduled message that everybody can see and
    cancel. Claude Code does this only in its own window, not in the mode that Baton uses, so it cannot happen twice.
    What comes into a session by itself passes through `pass()` in `anew.ts`. If the conversation is long and its cache has expired
    (`cache.ts`), it is not sent there: `carryOn()` starts a new session of the same account from a hand-over made of the transcript, the
    worktrees and the notes of its helpers, and `succeed()` moves over everything that waited for the old one. `spare.ts` works before that:
    it lowers the size at which Claude Code summarizes (`apply_flag_settings` with `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, which a running agent
    takes over with its next step, helpers included) when a limit is near, sends `/compact` to an idle conversation before its cache ends,
    and refuses through the hook before each tool call that a long helper is woken up again. Claude Code does the second of these only in its
    own windows. What a percent of the 5-hour window is worth is estimated from `spend` (cost per five minutes, from all transcripts) and
    the readings.
    A **schedule that repeats** (`repeat.ts`) runs when nobody may be there: what needs a yes is asked when it is made, paid models and full
    access are refused, a missed time is skipped, and a run that is still at work is not joined by another one. The next time is worked
    out from the calendar, and stored before a run starts, so none can come twice.
13. **The core lives as long as there is a reason**: a window, a working agent, something scheduled, or phone access. Otherwise it ends
    by itself.

14. **Accounts are connected once, behind one door.** Every session gets a key of its own to an MCP server in the core with two tools:
    `connections` (what is there) and `use_connection` (use it). Behind them stand hundreds of tools of the services, which would fill
    every conversation if they were described in full. No agent's configuration is changed: the key is handed over when a session
    starts (`--mcp-config`, `thread/start`, `session/new`) and ends with its process.
15. **The rules sit in one place** (`connections/index.ts`): who may use what, whether looking is asked about, that a change is shown
    first. The question is a card like the agents' own ones (`hub.askOwner`), so it reaches the Mac and the phone the same way. A change
    is bound to what was on the card; if the target has changed meanwhile, it is not made.
16. **The services speak for themselves.** Google asks its own question before anything that others notice; Baton shows that question
    instead of a second one, once it has seen the tool ask (`Connection.asked`). Services without a tool server get a small one here
    (Overleaf, over its Git access).
17. **Git for Overleaf is Baton's own** (`overleaf.ts`): a bare copy per project in `overleaf/`, with two versions: Overleaf's, and file by
    file the one that the folder comes from. The folder is plain files. `follow()` replaces a file only if it lies there exactly as Overleaf
    last had it, so whatever is in the way counts as a change of this Mac and is merged when the folder is sent. A yes is bound to paths
    and content ids.
18. **Errors carry no logins.** Every text of a service becomes an `Http` error, and its constructor blanks out all logins that this process
    knows (`veil()` in `secrets.ts`).
19. **Ideas: the text first, the model second** (`ideas.ts`). What the owner pours out is a row that is written once, before anybody is asked.
    The model gets it with the titles of the entries that are there, and nothing else. Its answer is checked field by field (`sorting.ts`):
    his words have to be found in his text, sentences in no entry are shown, and a refused answer goes back with the reason once. After that
    the text waits, for another account or for the owner. A model never replaces what stands in an entry; it proposes (`Idea.rewrite`).
    The exception is `Idea.setup`, which the owner asks for anew himself: what the work takes, in classes of models and never with names.
    With names, Sonnet chose a Claude model in 34 of 36 tries, and in 16 of 36 when the names were hidden.
20. **A single question leaves no trace** (`oneshot.ts`): the drivers of the sessions with `once`, that is without tools, without the owner's
    setup, in an empty folder, and without a record (`--no-session-persistence`, an ephemeral thread; what an ACP agent keeps is deleted
    where it can be, and `upsertForeign` leaves out that folder). Whatever would need the owner ends the question.
21. **A conversation about an idea is an ordinary session** that only reads and carries `idea`. The interface shows it with its entry
    (`placed()` in `ui/store.ts`) and leaves it out of the lists. A project that began as an idea carries `from`, and one of several ideas
    also `ideas`: all of them in the order of its brief, where a deleted one keeps its place, because the agent ticks them off by number
    (`tick()`). It has them from its start (`StartSpec.ideas`), since the tools it is offered depend on it. What a conversation may look up without
    asking is `prefs.ideaWeb` (`sites.ts`), given to Claude Code as `--allowedTools`. Never as a rule in its settings: from there
    `WebFetch(domain:…)` opens the site to sandboxed commands too (seen with 2.1.357). `deniedDomains: ["*"]` closes that for good.
22. **A separate copy ends by Git's own commands** (`copies.ts`), and only after a look that leaves no trace: uncommitted work is written as
    a tree into a temporary object folder, merged there with `merge-tree`, and compared with the project's files. Git's own checks are not
    enough, because a merge overwrites ignored files without a word. A yes is bound to a fingerprint of what was shown. While something is
    done to a copy, messages to its sessions wait (`hold()` in `copy-notes.ts`). A copy counts as Baton's only if its folder lies in
    `worktrees/`, the project's Git knows it, and its `baton/` branch exists. The project is held as well: one copy at a time, and its
    branch and commit have to be those that were shown. A merge that a hook refuses is undone only when everything that is staged comes from
    it. All Git calls in a folder that an agent may have written to are wary (`WARY` in `util.ts`): no planted repository, no file watcher.
23. **Local models: the place is a property, not an assumption** (`local/`). A model server is a kind (Ollama, LM Studio, OpenAI-like), a
    machine of `machines/` or a private address, and a port (`servers.ts`). On another machine it is reached through an SSH connection of its
    own that opens when needed and ends with Baton (`forward()` in `ssh.ts`). `wire.ts` turns the protocols into the same few pieces.
24. **Around a local model Baton is the agent** (`driver.ts`): a short prompt, six tools that forgive how small models call them, and cards at
    the usual levels. The tools act through the small interface `Exec`; an agent on other hardware needs only another one of those. Baton is
    also the source of truth here: one file per session, only ever added to; the database is an index of it (`store.ts`).
25. **Never more than fits** (`context.ts`): a server would cut a conversation itself, silently and at the wrong place. Old results of tools
    shrink first, then whole turns go from the front, and the beginning then stays the same for a while, so that servers can reuse it.
26. **An agent of an agent is an ordinary session** with `lead` and a short name (`team.ts`). The lead has five more tools at the door
    (`agents`, `start_agent`, `wait_for_agents`, `message_agent`, `stop_agent`). What it may start goes through the same checks as a start
    of the owner, but nobody is asked: what needs a yes is refused, and the lead is told why. Orders of one lead run one after the other,
    because each has to know the number of those before. Answers are handed over once (`told`), either to a waiting call or in one message
    when all are done.
27. **On another machine the same driver works** (`machines/agents.ts`): `ssh <machine>` starts `claude` there, and the control protocol
    runs over its standard input and output. The transcript stays there; its copy in `remote/` is brought up to date after each turn and
    indexed like any other. A path belongs to its machine (`seat()` in `hub.ts`), so trust in a folder here says nothing about the same path
    there. The hook before each tool call sees every tool, not only commands, and stops what names closed results.
28. **Who leads the research is the owner's record** (`lease.ts`): `ACTIVE.md` and the owner's scripts. Baton reads it, sends the owner's
    two standard messages, and waits until the record shows the change. The guard reads a command as the shell would (`commands.ts`), so
    that a name in a text or a comment stops nobody.

29. **Deleting goes each agent's own way** (`bin.ts`): `thread/delete`, `session/delete`, or a command of its program (`Account.clean`). Claude
    Code has none for a single session, so what its SDK would delete moves into `deleted/`, with a note that is written before anything
    moves: what Baton knew about the session, its plans, and where every file was. A move that fails halfway is taken back. A list that an
    agent's program has begun before may still name the session, so `upsertForeign` passes over what was erased in the last ten minutes.
    What it has used stays in `usage`, `spend` and `seen` under a name that no file has (`keepUse()`).
30. **A merged session is a hand-off of several** (`merge.ts`). `look()` puts the text together and keeps it under a number, `merge()` sends what
    was shown under that number, for the account it was made for; a conversation that has gone on meanwhile is read once more. Room is shared
    out from the short ones to the long ones: first the words of all, then the steps of the shortest. A long one loses the middle of its
    long answers before anything else. Attached files and full records are copied, so the old sessions can be deleted. Timers of the old
    agents end with their processes (`settle()` in `hub.ts`), and the new session is told of them. Any other archived session that wakes up
    by itself comes back into the list, because nobody would see it work or ask in the archive.
31. **Folders are a name and an id with each session** (`folders.ts`, `Conf.folder`). What is linked to a session inherits its folder
    (`hub.together()` in `link()`). The list for Mac and phone is worked out in one place (`ui/list.ts`), the archive included.
32. **Pictures stand beside the conversation, never in it** (`pictures/`). They have a list and files of their own for each session, and only the
    window puts them between the messages, by their time (`blocks()` in `ui/Transcript.tsx`). Everything that is made of a transcript is
    therefore free of them without a rule that somebody could forget. A picture is asked for by its number; no path leaves the core.
33. **A job on the PC has a name that Baton has chosen and written down before it is sent** (`pictures/comfy.ts`). So it can be asked for after a
    broken connection or a restart of Baton, and found as a file when ComfyUI itself has begun anew. Only this one is ever cancelled:
    `/interrupt` would end whatever runs. The workflows (`recipes.ts`) are those that were tried by hand, node by node.
34. **One keeper for the graphics card** (`pictures/card.ts`). Text and pictures of the PC stand in one line. A text model holds the card for one
    answer and not for a turn, so an agent that asks for a picture in the middle of its turn does not wait for itself. What Baton has started it
    knows by process number and start time, also after a restart (`kv` "card"), and ends that and nothing else. Whatever else holds the card
    is named, and the owner decides (`Taken`): one program with more than 1.5 GB, or more than 4 GB in use while nothing of Baton runs there.
    Windows' own count for single programs is wrong for some of them, so the smaller of its two counters is taken and the desktop left out.
    `epoch()` in `local/servers.ts` tells the local agent that its model may be gone since the last answer.
35. **Private sessions live only in memory and one self-cleaning folder** (`private.ts`). They never touch `baton.db`, `local/`,
    `attachments/`, `files/`, `pictures/`, `backups/`, notifications, or the phone's `audit` table. Institutional accounts (`claude-work`)
    are refused in `policy.ts`. Claude runs with `--no-session-persistence --safe-mode --strict-mcp-config --disable-slash-commands
    --restricted` and file + web-search tools only (no Bash, no MCP, no file checkpointing); Codex runs with `ephemeral: true`, live web
    search, and shell/memories off; local models run in memory with shell off and file access confined to the temporary folder; ACP agents
    are cleaned via `session/delete` or `Account.clean` on close. Private chats never appear in the sidebar, Now page, or navigation
    history, and wipe themselves automatically as soon as the owner leaves the conversation, closes the window, or disconnects (with a short
    reconnect grace on `watching()`), as well as on quit or crash recovery (`private/sweep.json`).
36. **Prepare for sleep (`sleep.ts`) pauses cleanly and brings agents back on wake.** Pressing **I'm leaving** (or **Leaving in X min**)
    steers working agents to wrap up (falling back to a queue-preserving pause), compacts all live ≥ 200k Claude and Codex sessions in
    parallel while their caches are warm (not with *Back within the hour*), surfaces waiting approval cards inline without auto-approving, keeps
    local background jobs and ephemeral private sessions alive in memory (private sessions never touch `baton.db`), and closes remote SSH drivers
    cleanly. What agents hear stands in `sleep-words.ts`.
    - *Who goes on:* `open` in an entry means that its own work is unfinished. `needsResume` stays set until its message has really been delivered;
      until then nothing may drop it. What is left when a departure is over moves to `owed`, which is stored, and which *I'm back* and the next
      departure take along. A queued message is taken out only to be sent, and put back if that fails.
    - *Finished or not:* an agent that was told ends its message with "Nothing left to do." when it needs no word later (`saysDone`). One that ended
      its turn without having heard of the departure is finished.
    - *Dark wakes:* between `willSleep` and `didWake` of the shell (`asleep`) nothing goes on, also when a network appears. `AppleClamshellState` alone
      does not decide, because a Mac at a desk works closed. An agent that wakes up by itself (`onStirred`) while everything is ready is held.
    - *Online* means that a provider answers over TLS. A name that can be looked up proves nothing: the login page of a Wi-Fi answers for every name.
    - *After a quit* the processes are gone: questions, background commands and timers are restored from the stored entries (`restore()`), and timers
      ring from Baton (`orphans`) unless Claude Code has brought them back itself.
    - *The report* follows each agent (`follow()`): "told" becomes "working" only when something has come from the agent.
37. **Unified session History (`history.ts`) and verified Suggestions (`suggest.ts`).** Every substantive non-private session gets one concise
    entry in SQLite `history` (backed up by `backup.ts`) and rendered atomically into `~/Library/Application Support/Baton/HISTORY.md`,
    inferring the canonical project from edited git repos rather than stale session CWDs, folding team helpers into their lead, and emitting
    stubs for referenced 0-turn branches. Idle sessions updated since the watermark auto-update incrementally after an hour quiet (passing
    the old entry + only new items; warm ≥ 200k sessions run slightly before cache expiry at ~15% TTL left); whenever a History write finishes
    for an idle session ≥ 200k tokens whose cache is still warm, it also compacts that session in place via `hub.shrink()` (respecting
    `prefs.shrink`, sleep hold, usage limits, and live timers), and subsequent compact-only updates advance the watermark with zero LLM calls.
    **Update History** sweeps all stale sessions on demand. Pressing **Suggest** catches up recent/active
    sessions, prepends a zero-token live snapshot (active sessions, autonomous timer-armed sessions marked do-not-interrupt, cold ≥ 200k
    hints, open ideas, recent git HEADs), and runs a 2-turn cached pass (`onceSteps` in `oneshot.ts`) where the model may request up to 6
    sandboxed read-only core checks (`fts`, `session_tail`, `git_log`, `path_exists` blocking `sealed-runs`/`embargo` and Baton secrets) before
    returning 3 *Continue* and 3 *Something new* cards. Both sweeps and suggestions always use the owner's consistent Claude model (default
    Haiku for History, Sonnet for Suggestions) by soonest expiry, on `claude-work` only with the owner's switch (decision 43). Agents browse past
    sessions through the read-only `history` MCP tool (`connections/door.ts`), which hides those of others from an account that is kept apart.
38. **Local duplicate-task warning (`duplicate.ts`).** While composing a non-private New Session (Mac and phone), `duplicateCheck` compares
    the opening prompt and folder locally (IDF-weighted multi-view matching over live `hub.all()`, History summaries/canonical projects, and
    open Suggest `continue` cards — zero model calls, zero persistence) and shows a non-blocking inline notice with **Open session**,
    **Hand off** (emphasized for cold ≥ 200k or timer-armed sessions, routed through the existing `Handoff` policy checks), and **Start
    anyway**. Private sessions are excluded in both directions. Prompts from one template share their opening and rules, so sentences that
    both prompts have, or nearly have, are left out before they are compared, and the start of what remains gets the extra weight. The two
    are compared as a whole when next to nothing remains on one side (the same prompt again, or with small edits), or when both state the
    same `QUESTION:`, `TASK:` or `PROBLEM:`. The stored first prompt ends after 1,200 characters; the rest is read from the search index.
39. **Another Mac.** The core can run on a Mac that is always on; `Baton.app` elsewhere is then a window to it (`scope: "mac"` in `gateway.ts`: all
    calls, the page of the Mac, `/open-file`). The shell names itself in a header and gets the cookie for its page from the first answer. It
    keeps a line of its own to that core for notices and for `shellPresence`, which counts as "somebody is at the Mac" in `away.ts`; no answer
    within ten seconds means that the line is dead. What belongs in front of the owner happens in the shell: opening and saving files, the
    clipboard, screens of machines, and the browser with its way back (`oauthCallback`); calls that would do it on the core's Mac answer
    `remote: true` with what the shell needs.
40. **Out of reach is not removed.** Only `/me` with `gone` ends a pairing. After sleep or a lost network the shell looks for the host for as long
    as it takes and the page stays; it works locally only when it is started without the host (8 s) or when the owner says so. It goes back by
    itself only if nothing was begun (`begun`, `drafts` in `store.ts`).
41. **Who leads** is one file, `client.json`, written by the shell and looked at by the core each time (`standby.ts`), so a core that runs already
    notices it too. While another Mac leads, the door, the second backup and every schedule from before the pairing (`elsewhere()`) rest. They are
    not deleted: forgetting the other Mac brings them back.
42. **Always on.** `Baton --host` runs the core as a child, without a window; launchd keeps it (`scripts/host-daemon.sh`), and `install.sh` pauses that
    while it replaces the app. `scripts/move.sh` copies by a list of names, so that a login is not among them.
43. **Outside the window** (`shell/panel.swift`, `shell/inview.swift`, `core/glance.ts`). The panel of the menu bar, the field above other apps and the
    panel for what is kept in view are native, because a second web page would cost more memory than all the rest of the shell. The core tells the
    shell how many need the owner and how many work (`badge`); the rest is asked for when that number changes, and every three seconds while one of
    the panels is open. What is kept in view belongs to the session (`Conf.inView`), so it goes along when the work goes on in a new one. Neither can approve anything, and what is typed
    into the field still has to be started in the window. The owner's choice (`prefs.look`) is kept in the shell's own settings as well, so that the
    menu bar is there before the core has answered.
44. **One interface, two frames.** `ui/Sidebar.tsx` has the rail and the list of the Mac, `ui/Phone.tsx` the bar and Control of the phone; between them
    stand the same pages (`Page` in `ui/Pages.tsx`). Styles, colours, movement and what to look at are in [DESIGN.md](DESIGN.md).
45. **How far an agent is** comes from its own list of tasks: the hub counts it whenever a step brings a new one (`Session.todo`) and shows it only while
    the agent works.
46. **Who worked when** is seen in one place: every change of a session goes through `touch()`, and what it collects goes to `stretches.saw()`. A stretch
    is a row of times without a word of the conversation. What goes on is written down once a minute, so a crash costs a minute. `day.ts` prefers these
    rows and fills in what they lack: the five-minute slots of `spend` (Claude, exact to the slot) and the times of the messages (all others, and
    models without a price). Both are marked as "about" all the way to the window. The table is not in the backups.
47. **A phone that slept through an update.** iOS can keep the page of the web app for days, so an old page would talk to a new core. `/me`, which the
    phone asks whenever it is taken up, names the build of the page the Mac has now; a page that carries another one loads itself anew at the same
    place (`renew()` in `ui/Phone.tsx`), but not while something unsent stands in it, and only once for each build.
48. **What a safety check stops is the owner's to write anew** (`flagged.ts`; asked for on 28 Dec 2026). When a check of its model refuses a request,
    Claude Code goes on with an older one for the rest of the session. Baton starts the sessions that the owner leads with
    `switchModelsOnFlag: false` and says at `initialize` that it can show the question (`supportedDialogKinds`), so that it asks. An agent
    of an agent (`Conf.lead`) keeps the change by itself, and `claude-parse.ts` writes every change down as a note.
    - *Why something has to go:* the check looks at all that is sent. As long as the refused part is in the conversation, every later message is
      refused as well.
    - *A message* is left out by Claude Code itself from the next one on, also in a new process, if its question was answered with "cancelled"
      (after "edit_prompt" it stays in). Baton goes back to before it all the same, so that it also leaves the screen; not when it is
      the first one, or when a command or timer would end with the process.
    - *A step* is never left out by Claude Code. `beforeStop()` in `claude-index.ts` finds the record before the last calls, and the session goes on
      from there like after *Go back to here* (`rewindAt`). It never goes to before a summary, which would bring the old conversation back.
    - *The words* come back as they were given (`Live.sent`), attached files too. A new message of the owner answers the card as well; what
      Baton itself sends waits behind it, because Claude Code would take it for the answer.
    - *The other model* is kept as the owner's choice (`Conf.model`). Otherwise the session would wake up with the first one and be refused again.
    - *Nobody could be asked*, because there is no other model or Claude Code is an older one: then the hub shows the card after the turn.

43. **Whether an account of an institution is kept apart is the owner's switch** (`prefs.apart`, off until it is used; asked for on 27 Dec 2026). It
    is read in one place: `loadAccounts()` gives such an account the group and the rules of an institution or those of the others, and every check
    follows from the group. `Account.seat` holds the rules in both cases and says what the account *is* (its sign-in, its label). What Baton does by
    itself reads other sessions and asks nobody, so for that such an account needs a second switch (`prefs.unasked`, `unasked()` in `policy.ts`).
49. **Baton's own updates** (`core/updates.ts`, used by Settings and, through `scripts/guard.ts`, by the scripts). `build.sh` writes one stamp (commit,
    whether something was not committed, time) into `Info.plist` and into the core, so the app on the disk and the core that runs can both be asked. Which of
    two builds is newer is decided by Git: the one whose commit contains the other. The time only decides between builds of the same commit, because
    an old commit can be built today. Two that do not contain each other are not compared by date but refused, as an older one is, until `--older` is given.
    Who waits stands in `installer.json` with its process and the time that process began; it is changed only under a lock that the kernel takes back
    when its holder ends. Nobody ends an installer: it looks every second whether the note is still its own, and gives up if not, so *Cancel* is
    the removal of the note. From `installing` on it can be neither replaced nor cancelled. The copy is made, checked and compared while the old app still runs,
    and after that Baton is asked once more whether it is free. An installer that is started inside Baton goes on in a session of its own, since it
    would end with Baton, and Baton would wait for it. Installers of checkouts from before this are found in the list of processes and named, not ended.

## Data
`~/Library/Application Support/Baton/` (0700): `baton.db`, `core.json` (port and token of this start), `installer.json` (who waits to install a new Baton) and `builds.json` (where finished builds lie), `client.json` (the Mac that leads, if it is another one), `accounts.json`, `prefs.json`,
`machines.json` (added machines), `push-key.json` (signs notifications), `worktrees/` (separate copies), `copies.json` (which project each
copy came from and what became of it, also after it is gone), `handoffs/` (full records of conversations that were handed over or merged),
`deleted/` (sessions that can still be put back, for 30 days), `attachments/`, `downloads/` (files from connected accounts, for
two weeks), `models.json` (model servers) and `local/` (conversations with local models, the only ones that exist nowhere else), `remote/` (copies
of the conversations that other machines store), `files/` (what the owner has attached, by session), `overleaf/` (Git copies of the projects),
`ideas/` (folders of the conversations about ideas), `pictures/` (those of each session, with their list), `private/` (ephemeral folders,
uploads and pictures of open private sessions, wiped on close and on startup), `quiet/` (the empty folder of single
questions), `backups/`, `signing/` (the key that signs the app), `logs/`. SSH connections are shared through sockets in `/tmp/baton-<uid>/`
(0700). Logins of connected accounts are Keychain items named "Baton connection". Overleaf projects are folders in `~/Overleaf`.

The index is derived: a new `SCHEMA` in `db.ts` rebuilds it from the provider files, and Baton's own tables stay. The one thing in it that
cannot be made again is what deleted sessions have used; `openDb()` takes those rows along.

What Codex used is read from its session files (`codex-usage.ts`), also compressed and archived ones. A file is known by its name, because
archiving and compressing move it. Newer versions write one record per answer, with an id; older ones only a running total. Branches can
carry a copy of their origin with new times, so files are read in the order in which they were made and every answer counts once (`seen`).

## Where it can grow
- **Video.** ComfyUI lists it like a picture. It needs `media-src` in the content policy, a player, and most of the PC's memory.
- **More services**: an entry in `connections/catalog.ts`, or nothing at all if the service has an MCP server and a sign-in page.
- **Other agents on other machines.** Claude works there already. Local models need an `Exec` over SSH, Codex and ACP agents what
  `machines/agents.ts` does for Claude: the start over SSH, the copy of the transcript, and the check of the account.
- **Agents of agents on other machines** need the door there: a way back to this Mac's port, and a key that is worth nothing elsewhere.
- **Two Macs, one list.** A Mac shows its own sessions or those of another one. One list of both would need an identity per core in the session id.
- **Other phones and tablets** work through the same gateway. A native iOS app would use the same calls.
- **Another provider**: a driver (`driver.ts`), or only an entry in `accounts.json` if it speaks ACP.
