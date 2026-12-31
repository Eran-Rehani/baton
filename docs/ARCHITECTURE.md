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
              recap.ts: short summary (Sonnet, low) since the last user prompt, outside the session's context (over live Transcript + oneshot.ts) ·
              findings.ts: what the agents of that session have found so far, for this summary: from their own conversations, because the lead hears of it
              only at the end. `batch()` says which of them (while one works, all whose work overlapped), `told()` what of each in the room there is
              (words first, then failures, thoughts, and what the last steps gave, since helpers inside Claude Code mostly say nothing before their
              report), and `unreadable()` in recap.ts is asked for each of them before its text goes to an account ·
              overview.ts: one picture of all recent sessions, brought up to date with a click ·
              history.ts + suggest.ts + duplicate.ts: unified HISTORY.md log (quiet auto-updates + manual sweep, MCP `history` tool), 2-turn verified Continue + Something new suggestions, and local zero-LLM duplicate-task warning on New Session ·
              sleep.ts: prepare agents for lid-close/shutdown (wrap up, parallel compact), countdown mode, wake/network detection and auto-resume; sleep-words.ts: what they hear
   bin        deleting sessions, each agent's own way, and putting them back · folders.ts: the owner's folders in the list
   team       agents that work for another agent: starting, waiting, answers
   releases   newer versions on GitHub, for a Baton from there · first.ts: the first page, and what is sent about a problem
   film       a conversation becomes an animated film: the skill that comes with Baton, its tools, how far it is, the player's files · filmed.ts
   todo       what waits for the owner, over all sessions, without asking a model · asks.ts: its words, deadlines, and questions at the end of an answer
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
   policy     account rules, pay-per-token gate, paid-overage breaker · keys.ts: an API key of the owner's shell, for the agent that may use it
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
10. **Guardrails are code**, from the owner's written rules: API keys are removed from agent environments unless the owner wants them there (`keys.ts`); a turn that starts using paid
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
    The exception is `Idea.setup`, which the owner asks for anew himself: what the work takes, in classes of models and never with names (decision 50).
    With names, Sonnet chose a Claude model in 34 of 36 tries, and in 16 of 36 when the names were hidden.
    An accepted proposal sets `agreed`, and from then on the list says *Ready* or how many questions are open. So a proposal must not lose
    one: `readRewrite()` compares, asks for what is missing, and puts it back when the model leaves it out again.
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
    because each has to know the number of those before. It works at the level of its lead (`levelFor()`), or below. `readOnly` is a limit of its
    own and not a level: the drivers keep it at every level, so that a reader of a lead at `auto` need not ask the owner. Answers are handed over once (`told`), either to a waiting call or in one message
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
    hints, open ideas, recent git HEADs), and runs a cached pass (`onceSteps` in `oneshot.ts`) where the model may request up to 10
    sandboxed read-only core checks (`said`, `fts`, `session_tail`, `git_log`, `path_exists` blocking `sealed-runs`/`embargo` and Baton secrets) before
    returning 3 *Continue* and 3 *Something new* cards, which decision 52 checks and adds to the list. Both sweeps and suggestions always use the owner's consistent Claude model (default
    Sonnet for both) by soonest expiry, on `claude-work` only with the owner's switch (decision 43). Agents browse past
    sessions through the read-only `history` MCP tool (`connections/door.ts`), which hides those of others from an account that is kept apart.
    *Names* (`names.ts`, what is asked and read in `naming.ts`): the same sweep says whether the name still fits, so it costs no question of its
    own; past sessions whose entry is up to date are asked about twenty at a time, from their entries alone. `Conf.named` says who has given a
    name; `sortOut()` has worked that out once for the names from before. `HISTORY.md`, links and hand-overs go by the id of a session, so
    another name breaks nothing.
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

50. **What a piece of work takes is one line** (`takes.ts`): class of model, effort, why. Ideas and Suggestions ask for it in the same words, the core
    checks it against the lists of classes and efforts, and everything shows it through `ui/Takes.tsx`. The model that suggests is a middle one on
    low effort and judges badly by itself, so `guide/GUIDE.md` stands at the end of the question: rules in their order, a table of kinds of work,
    signs, examples. It was written on 28 Dec 2026 by Fable 5.2 on xhigh from published measurements and checked by GPT-6.3-Astra. `chooseFor()` turns
    the line into a model and an effort of an account by `guide/models.json`; where that table knows none, by the names that providers give to
    their small, middle and strong models. A sheet begins with that choice (`wanted()`), and what the owner chooses there comes before it.
    To renew it: a strong model gets `docs/MODEL_GUIDE.md`, looks for newer measurements, and writes the three files again;
    `tests/takes-unit.test.ts` looks whether they still fit together.

51. **What waits for the owner is worked out, not collected** (`todo.ts`; asked for on 28 Dec 2026). `lines()` makes the list anew from the sessions'
    requests, the History entries, the report after a pause and the table `todo`, so a line is gone as soon as its reason is. The table holds only
    what is known nowhere else: questions at the end of an answer, what the owner has put there, what they have settled, and their dates.
    - *No question of its own:* the actions (`HistoryEntry.asks`) are one more field in the answer that the sweep asks for anyway. `closing()` finds
      a question at the end of an answer without a model; as soon as an entry has seen that answer, the entry counts and not the question.
    - *Acted on* means that the owner has written there by hand (`Conf.wroteAt`, set by `written`), later than what the line comes from. In a
      terminal, and in sessions from before, the messages in the index say it. What Baton or a schedule sends does not count.
    - *Settled* is remembered by the id of a line and, for the same action in other words, by `same()`, until the owner writes there again. The sweep
      is told what was settled. `same()` is careful: a line that comes back is a nuisance, one that is hidden for the sake of another is lost.
    - *A deadline* is believed only with words that stand in what the model was given and that can name a day (`readAsks()`).
    - *A suggestion* on the list may be days old, so `safeAction()` decides each time whether its conversation can still be written to.
    - *Answered where it stands* (`answer()`, `TodoLine.ask`). A question row keeps the end of the answer that asked it, as it was written
      (`ending()` in `asks.ts`): the whole closing paragraph, what follows it, and of what stands before it as much as fits. What the owner
      types in the line is a message of theirs through `hub.send`, like one typed in the session, so it settles the line the same way. It is
      no approval: requests of agents keep their cards, and `find()` gives this call nothing else than a line that carries `ask`.
      The answer is bound to what was shown. A line carries `ask` only while its session rests, can be written to from Baton, and the
      question is the last that was said there (`stillLast()`: from the conversation in memory, else from the index); before anything is
      sent, `answer()` reads the conversation itself, and if more has been said the row loses its text and the line leads to the session.
      One answer at a time for a session (`sending`): while a new session is being made the question still looks open, and a second click or
      a phone would send the words twice.
      One word (*Yes*, *No*) is offered only for a single question in sight that asks whether (`whether()`), because the word is sent as
      it is. When the History has read the answer, its lines take the place of the question, as before; they carry the same `ask`
      (`asking()`) and are answered through the question of their session. A long conversation whose cache has expired can go on in a
      new session instead (`carryOn()`), which gets the question with the answer. Rows from before get their text from the index once
      (`fromBefore()`). A phone may do this where it may `send`.
52. **A refresh adds to the suggestions, and each one has to be another one** (`suggest-past.ts`, `refuse()` in `suggest.ts`; asked for on
    29 Dec 2026, because new ideas were generic and came again). The list grows from the top until the owner starts or deletes what is on it.
    - *What was suggested before* is kept in `kv` `suggestPast` with what became of it (not wanted, started, kept as an idea, on the to-do list;
      400 at most, what is on the list is never dropped). The model reads it, and the core checks the answer against it, because a model that is
      told "not again" still words an old idea anew. What is refused is told with the reason.
    - *Three and three.* Until 30 Dec 2026 the model was told that fewer is better than weak, and that empty lists are a good answer. It then offered one
      to three in all, with 150 sessions open, and the rules had refused next to nothing. Now it is told to fill both lists, and `suggest()`
      asks for what is missing, twice at most (`MORE`), with another round of checks if it wants one. A list stays short only when it has nothing more to say.
      It sees every session: what does not fit into 160,000 characters has one line each (`max` in `renderHistoryMd()`); before, the older half was cut off.
    - *A new idea* is refused when it is like one from before or like an open idea (`alike()`). It has to wait when its area is covered (`near`): an idea of the
      same area is on the list, or left it less than a week ago. The model names the area; a word in common that means something makes two the same. Ideas from other areas are
      asked for first; one that had to wait takes a place that is still empty at the end.
    - *A session to continue* comes again only when it has gone on since. Then the new card takes the place of the old one.
    - *Proof.* A new idea needs two separate pieces of work (`separate()`: what was handed over, merged or branched is one) or a quote of the
      owner, which `saidByOwner()` looks up word for word. Hand-overs, briefs, pasted text, sessions of helpers and scripts, and prompts that Baton
      has suggested itself do not count: otherwise it would take its own words for a wish. That the two sessions show the *same* need is what the
      model says; the core only knows that they are there and separate. The card names them, so that it can be seen.
    - `state()` looks at the cards anew each time: what was deleted goes, a session that has cooled down gets a hand-off, and one that has gone on
      since says so.
53. **Middle models for agents of agents are advice** (`thrift()` in `team.ts`, `prefs.team.mid`; asked for on 29 Dec 2026, off by default). It stands in what a
    lead reads at its start (`intro()` in `connections/door.ts`), in place of the sentence about strong models, and again in the answer of `agents`, where the
    model to take is marked on each account. `MID` names families and not versions: Sonnet, Sol and Neon are the owner's choice, and not the class
    "mid-tier" of `guide/models.json`, where Neon counts as SOTA. A start on something stronger goes through, and its answer reminds the lead to say why.
54. **A path is a link only if it leads somewhere** (asked for on 30 Dec 2026). `markdown.ts` marks what could be a path, as code or in plain text, with an
    `<a data-path>` without an address: a full path, one with a slash, or a name with an ending. The last two are looked up in the folder of the
    session and nowhere else, so a name never leads to a file that was only guessed; the full path is shown under the pointer. When the message is complete, `Md` in `Transcript.tsx` asks the core which of them exist (`pathsThere`, many
    at a time) and gives those an address. So `/compact` and a path with a mistake stay text, and nothing jumps, because only the line under it
    is new. That one is missing is not remembered, since an agent often names a file before it writes it. The question only reads properties; what a
    click does is decided by `openPath`: `openMode()` for documents, the text editor (`open -t`, which runs nothing) for everything else that is
    text, and Finder for the rest. From another Mac scripts are shown in the list of files instead. Phones get no links and may not ask.

55. **A single question is not asked in plan mode, and Sonnet does what the owner relies on** (30 Dec 2026). In plan mode Claude Code answers the
    alias `haiku` with Sonnet and says so only in the usage of the answer, so until then the History set to Haiku, the summaries and the names were
    all written by Sonnet at low effort. `once` now runs in `manual`; `oneshot.ts` writes to the log when another model than the one asked for
    has answered, and `tests/real-claude.ts` looks at what reaches the API. Then both were compared on the owner's own sessions, blind, with
    GPT-6.2 Sol as the judge. History entries: Sonnet better in 25 of 30, Haiku in 4. Summaries (both low): 22 of 24 against 2. First names: no
    difference (10 against 8, 6 equal). So the summary and the default for the History are Sonnet, and the first name of a session is Haiku.
56. **The picture of all recent sessions stands, and a click only adds what is new** (`overview.ts`; asked for on 30 Dec 2026). It has to be fast and
    cheap enough to be clicked without thinking.
    - *What is read:* with the first click of a day the History entries of seven days, with each later one the last picture and the sessions whose
      `updated` has moved (`seen`). Without news no model is asked. In a trial on the owner's entries one, three and seven days all took 11 to 15 seconds:
      the length of the answer decides, not that of the question. It is one paragraph of prose (the owner found a list of
      separate findings hard to read, 30 Dec 2026), which the model writes anew from the last one and the news. A deleted source empties it.
    - *Sessions ahead of their entry* (6 of 154 when it was counted) are read from the conversation with `formatTrace()`, 15 at most for a click. The
      others are not taken for read and come with the next one, like what could not be reached and what a failed click has left.
    - *What waits* is the list of `todo.ts`. For the sessions ahead of their entry the same answer names the actions (`asks`), and `lines()` takes
      them as if the History had written them, until it has. So there is one list and not two.
    - *Who reads:* only an account that Baton may choose by itself (`pickAccount(null, …)`), and of each session only what `unreadable()` allows. A
      paragraph that draws on a session it may not read is not sent, and is written anew from what it may read. Phones get nothing of it.

57. **Linux is a second system and not a second Baton** (asked for on 30 Dec 2026, for somebody who works with Ubuntu). The Mac version stays the main
    one, as decided by the owner: what is made for Linux changes nothing there, and in doubt the Mac comes first. A friend had written the core
    anew in Rust, from version 1.0. All that has come since would have to be written twice. So there is one core and one interface, and what differs has
    its place: `os.ts` holds paths and habits, `desktop.ts` what programs of the system do for the owner, each with both systems side by side. No other
    file names a program of macOS that Linux would need too. The idea of such a layer, the calls to logind and to the file manager, and what is known
    about WebKitGTK with NVIDIA come from that port (by Eran Rehani, github.com/Eran-Rehani, MIT).
    - *The window* (`shell/linux/baton.py`) is a program in Python with the GTK 3 and WebKitGTK that Ubuntu brings. It says and hears the same words as
      `main.swift`. Python, because it needs no compiler: `scripts/linux/build.ts` makes the package for both processors with nothing but Bun, on a
      Mac as well. What stands above other apps, and leading another computer, are missing; `isMacApp` in `ui/store.ts` hides them.
    - *Words and keys.* Nobody writes a text twice. The build for Linux changes "Mac", "Finder" and "⌘K" in the texts of the program
      (`scripts/linux/words.ts`), read as a program and not as a text, so that names, patterns and what people have written stay. Orders are heard
      by `cmd()` and `letter()` in `ui/keys.ts`, also while Hebrew is switched on.
    - *The fence* (`local/fence.py`) is the kernel's: Landlock for files, seccomp for the network and every socket. bubblewrap would have been closer to
      macOS's sandbox, but Ubuntu keeps it from ordinary programs. Landlock can only be told what is open and not what is excepted, so a folder with a
      closed place in it is taken apart (`readable()`), and commands cannot be let into the project without its `.git/hooks`: one that writes there
      asks. A Claude that only reads is held by it too, because Claude Code's own sandbox is made of bubblewrap: each of its commands runs in the strict
      fence (`CLAUDE_CODE_SHELL_PREFIX`), and around Claude Code stands a wider one that leaves it its profile. One wall would not do. A command that
      may write into the profile can leave a hook there for another session, and a setting may be forgotten by a later version; the first command
      that did something outside of the fence stops the session (`keepsToFence()`).
    - *Updates* belong to apt and wait for nobody. A program that runs keeps its old file on Linux, and the core keeps the interface that it was started
      with in memory. The next window looks whether the core is the one of its own build (`built` in `core.json`) and replaces it when nothing would
      be lost. That two never work with the same files is seen to by the kernel (`lock()` in `os.ts`, on `core.lock`).
    - *Somebody else.* `several()` in `config.ts` asks whether one of the owner's other Claude profiles is there. If not, there is one Claude, called so,
      and what only makes sense with several accounts is left out. This holds on a Mac too.
    - *Tests* are the same on both. `tests/webkit.ts` takes `shell/linux/snapshot.py` for `Baton --snapshot`; `tests/native-linux.ts` leads the real window.

58. **Agents are told that formulas are typeset** (asked for on 30 Dec 2026). KaTeX had been in Baton from the start, and hardly anything of it was
    seen: Claude Code tells its model that it writes for a terminal, so of about 7,000 answers of Claude in a month one had TeX, while Codex wrote it by itself.
    `MATH_NOTE` in `math.ts` goes to Claude with `--append-system-prompt`, on every machine, and to ACP agents with the instructions of the door. It holds
    for answers only, not for files. Its words are always the same, because they stand in front of the conversation in the cache: whoever changes them
    makes every conversation be read anew once.
    - *What is typeset:* `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, bare `equation`, `align`, `alignat`, `gather` and `multline`, and blocks of code called `math`. One called
      `latex` stays source. Money and shell variables are told apart by `DOLLARS` and `mathy()`.
    - *Numbers of equations* are left out unless there is a `\tag`: KaTeX counts them through the whole page, over all messages.
    - *While it is written* a display equation is not shown until it is complete. What KaTeX does not know stands there in grey, not in red.
    - The owner's own words stay as they were typed. Only in quotes the formulas are set, because *Quote* brings them along as TeX.
59. **A conversation becomes a video** (`film.ts`, `ui/Film.tsx`; asked for on 31 Dec 2026). How such a film is made stands in a skill,
    `skills/explainer-video`, and not in the core: it is text and scripts, so every agent can follow it, and it gets better without a change here. The build
    puts it beside the interface (`skillsBeside()`); at its start the core lays it into `film/explainer-video`, where it has the same path after every update,
    and writes the folder of its tools into `scripts/env.path`. This copy is the one that agents are told of (`FILM_NOTE`, with the instructions of the door),
    also those that have a skill of the same name.
    - *The tools* are 3 GB and not in the app. `setup.sh` fetches them into `film/tools` after a click, with fixed versions and checksums, and tests them. A
      skill of that name that is there already, with its tools, is found by its link and used (`others()`). `needs.sh` says what the system lacks.
    - *The more natural voices* (Ming 3.0, MIT) are apart, 3.5 GB in `film/ming` with a Python of their own, because their packages need other versions, and
      because the tools may be somebody else's folder, where nothing is written. `setup_ming.sh` fetches them when one is chosen in the sheet; `natural` in
      `FilmTools` says whether they are there, and is missing where they cannot run (`MLX` in `os.ts`). The skill finds them by `scripts/ming.path`.
    - *A session of its own* in `~/Movies/Baton/<name>`: the film is no part of the project, and the brief (`digest()` at 0.6, or one answer) is much
      shorter than the conversation. The project is given to it as a further folder, so that it can read data there. With Codex further folders are
      `writable_roots`, as they are with `--add-dir` in Claude Code. That it changes nothing in the project is an instruction and not a wall.
    - *How far it is* is read from the files of the film (`film()`): nobody has to report it. The link `film` holds the folder, and whoever goes on with the
      session goes on with the film (`filmed()`).
    - *Playing* needs parts of a file (`part()`), or WebKit plays nothing. `/film/<session>/<name>` gives out films and captions of that session only,
      also to a paired phone.
60. **Releases for others** (asked for on 31 Dec 2026, when colleagues had begun to use Baton). Until then everybody built it from the source, and heard of no update.
    - *Made in public:* a tag in the public repository runs `.github/workflows/release.yml` , which tests, builds and lays down a draft. Only a
      person publishes it.
    - *Who hears of it:* a build knows whether it comes from a release (`BATON_RELEASE=1` → `BUILD.release`). Only such a one looks (`releases.ts`). The owner's build and
      everybody's own never do, so the public one cannot take their place. `install.sh` refuses for the same reason where a Baton with another identifier lies, such as the owner's.
    - *No question to GitHub's API:* a company shares one address, and 60 questions an hour are used up quickly. `latest.json` lies beside the newest
      release and says the version, its text and the checksums (`scripts/manifest.ts`).
    - *Signature:* there is no Developer ID (99 dollars a year, the owner's decision). What `curl` loads has no quarantine mark, so macOS does not stop it. The app is signed on the
      user's Mac with `sign.sh`, which lies in the app, by the key that `scripts/build.sh` has always used; what macOS has allowed stays allowed.
    - *Replacing the running one:* the core waits until `occupied()` says no twice, starts `swap.sh` on its own and is ended by it. On Linux the archive's own
      script puts the new one beside the old one. `updates.ts` and `scripts/install.sh` stay what they are, for checkouts.
    - *The first page* (`first.ts`, `ui/First.tsx`) comes once, when nobody has used this Baton. It names the makers' own commands and runs none of them.
    - *Diagnostics* (`diagnostics()` in `first.ts`) take nothing from the log but the time and the part of Baton that wrote it, because an error may hold a path.
    - *API keys* (`keys.ts`): Anthropic's conditions for programs that run Claude Code do not allow taking a way of signing in away from its user. So the key of the shell is a switch
      for each agent. It stays off at first: an agent that finds a key bills it without a word, and most people here have a subscription.

## Data
On Linux `~/.local/share/baton/`, on a Mac `~/Library/Application Support/Baton/` (0700): `baton.db`, `core.json` (port and token of this start), `core.lock` (Linux: held by the core that works), `installer.json` (who waits to install a new Baton) and `builds.json` (where finished builds lie), `client.json` (the Mac that leads, if it is another one), `accounts.json`, `prefs.json`,
`machines.json` (added machines), `push-key.json` (signs notifications), `worktrees/` (separate copies), `copies.json` (which project each
copy came from and what became of it, also after it is gone), `handoffs/` (full records of conversations that were handed over or merged),
`deleted/` (sessions that can still be put back, for 30 days), `attachments/`, `downloads/` (files from connected accounts, for
two weeks), `models.json` (model servers) and `local/` (conversations with local models, the only ones that exist nowhere else), `remote/` (copies
of the conversations that other machines store), `files/` (what the owner has attached, by session), `overleaf/` (Git copies of the projects),
`ideas/` (folders of the conversations about ideas), `film/` (the skill for videos and its tools; the videos themselves are in `~/Movies/Baton`, on Linux `~/Videos/Baton`), `pictures/` (those of each session, with their list), `private/` (ephemeral folders,
uploads and pictures of open private sessions, wiped on close and on startup), `quiet/` (the empty folder of single
questions), `backups/`, `signing/` (the key that signs the app), `logs/`. SSH connections are shared through sockets in `/tmp/baton-<uid>/`
(0700). Logins of connected accounts are Keychain items named "Baton connection", on Linux entries of that name in the keyring. Overleaf projects are folders in `~/Overleaf`.

The index is derived: a new `SCHEMA` in `db.ts` rebuilds it from the provider files, and Baton's own tables stay. The one thing in it that
cannot be made again is what deleted sessions have used; `openDb()` takes those rows along.

What Codex used is read from its session files (`codex-usage.ts`), also compressed and archived ones. A file is known by its name, because
archiving and compressing move it. Newer versions write one record per answer, with an id; older ones only a running total. Branches can
carry a copy of their origin with new times, so files are read in the order in which they were made and every answer counts once (`seen`).

## Where it can grow
- **Generated video.** ComfyUI lists it like a picture. There is a player now (decision 59); it needs most of the PC's memory.
- **More services**: an entry in `connections/catalog.ts`, or nothing at all if the service has an MCP server and a sign-in page.
- **Other agents on other machines.** Claude works there already. Local models need an `Exec` over SSH, Codex and ACP agents what
  `machines/agents.ts` does for Claude: the start over SSH, the copy of the transcript, and the check of the account.
- **Agents of agents on other machines** need the door there: a way back to this Mac's port, and a key that is worth nothing elsewhere.
- **Two Macs, one list.** A Mac shows its own sessions or those of another one. One list of both would need an identity per core in the session id.
- **Other phones and tablets** work through the same gateway. A native iOS app would use the same calls.
- **Another provider**: a driver (`driver.ts`), or only an entry in `accounts.json` if it speaks ACP.
