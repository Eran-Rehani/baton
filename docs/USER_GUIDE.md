# Using Baton

## Your first session

Baton works with agents that are installed on your computer and signed in: Claude Code, Codex, Antigravity, OpenCode. One is enough.

1. When you open Baton for the first time, it shows which ones it has found. For the others it has the command of their makers that installs them; paste
   it into a terminal, then press *Look again*.
2. *Sign in* opens the agent's own sign-in in a terminal. Baton never sees it. Use an account of your own, and share it with nobody: their makers
   forbid it.
3. *Start a first session* opens the sheet for a new one. Choose the folder it should work in, and say what should be done.
4. When the agent wants to change something or run a command, it asks, and you see what exactly. Under the message field stands how much it may do
   without asking ([permission levels](#permission-levels)).

The rest can wait until you want it: [your phone](#on-your-iphone), [other machines](#machines), [accounts of yours](#connections) that agents may use, and
[schedules](#schedules). The page comes back with *Help › Set Up Agents*.

## The window

The rail at the left edge has your places: **Now** (what needs you, what works, what finished), **Relay** ([the last hours](#the-last-hours),
comparisons, scheduled messages, links between sessions), **Capacity**, **Insights**, **Machines**, **Connections**, **Ideas**, **To do** ([what waits for you](#to-do)). Below them a small gauge for each account shows
what is left of it; a click leads to *Capacity*. The moon prepares for [sleep](#preparing-for-sleep), the wheel opens the settings.

Beside the rail stand the sessions. What works says in a second line what it does. ⌃⌘S, or the button at the top left, gives the room of this list
to the page and brings it back; its edge can be dragged, and a double click there gives it its usual width.

Hold the pointer over anything for its meaning and its keys; over a session of the list for its whole title, its last answer, its tasks and where it
works. A right click on a row opens its menu where the pointer is. *Settings › Appearance* has
light and dark, seven accents, the size of the text, a list with closer rows, and what stands outside the window. ⌘/ shows all shortcuts.

The settings stand in groups: *Agents* (with your local models), *Safety*, *Appearance*, *Notifications*, *Tools* (pictures, ideas, history, saved
prompts), *Devices* (iPhone, another Mac) and *Data* (backup, archive, deleted sessions). ⌘K finds each of them by what it is about.

The coloured tiles are the accounts: C1, C2, CW, CX, AG, OC, and LO for local models. At the end of a row:

| mark | meaning |
|---|---|
| moving bars, time | working, since when |
| red dot | needs you |
| green dot | new answer |
| red ? | you have read its answer, and the question at its end is still open; [To do](#to-do) answers it |
| ring | open in a terminal, idle |
| `>_ 2` | two shell commands run in this session, also in the background |
| clock | a scheduled message, or a timer the agent has set; hold the pointer over it for the time |

The funnel above the list shows one agent only, groups the sessions by project, brings out the runs of your automations, or shows the
archive.

### The last hours

*Now* has the last twelve hours of all agents as a small picture, *Relay* the whole of it: 12 hours, 24 hours or three days. Every account has a
lane, and in it the sessions stand side by side where they ran at the same time. The line in the accent colour is now; what comes after it is
planned: scheduled messages, and the moment at which the 5-hour window of an account begins anew. A click opens the session.

- **Red** is the time in which an agent had asked you something and nobody answered. The sum above the picture counts it once, however many of
  them waited at the same time. The other work is added up, so a day can have more than 24 hours of it.
- **Pale** means about. Baton writes down exactly what it has seen itself, for two weeks. For the time before that, and for work in a terminal
  while Baton was closed, it goes by the files of the agents, which are exact to about five minutes. Antigravity's say nothing about it, so its part
  begins with this version.
- Private sessions are never in it, and a deleted session goes from it as well.

## Keeping order

**Drag** a session into a folder to put it there, or onto what stands below the folders to take it out again. A folder that is closed opens when
you hold something over it. Dragged onto the page, a session opens there; if there is one already, to the left or the right of it, whichever half
you choose. If several are selected, they go together. Esc takes it back while you drag, and *Undo* afterwards.

**Select** several sessions with the *Select* button above the list, with ⌘ click, or everything up to a row with ⇧ click. *All* in the
line of a section takes the whole section, for example what stands under *Earlier*. A bar below the list says what can be done with them.
*Done* or Esc ends it.

- **Folder** puts them into a folder of this list, one that is there or a new one. A folder shows everything that lies in it, also what works
  or is pinned. What comes out of its sessions (a branch, a hand-off, a cross-check) goes into it as well. Its menu starts a session in it,
  renames it or removes it; the sessions stay. Folders exist in this list only: nothing on the disk moves.
- **Archive** takes them out of the list. *Undo* brings them back at once; later the funnel shows the archive, a list like this one, from
  which you can restore, merge or delete. ⌘K finds archived sessions too. What still works is not archived, and a session that a timer or
  a command wakes up is back in the list.
- **Merge** makes one new session out of several, see [below](#merging-sessions).
- **Delete** asks first, and says what becomes of each, see [below](#deleting-sessions).

The menu of a single row (⋯, or a right click) has all of this but *Merge*. On the phone, draw a row to the left for *Pin* and *Archive*, or to the
right to mark it as unread; long-press any session on *Now* or *Sessions* (or tap *Select* at the top of *Sessions*) to select it and tap others to
add them.

### Merging sessions

One new session gets the conversations of all the others, up to twenty, and goes on from there. Baton puts them together from what is
stored, so that uses no quota. Reading them the first time does; the sheet says how much.

- **As much as fits.** Each conversation goes along complete, or with every word but without what its steps have printed, or with long answers
  of the agent shortened. The sheet says which it is. All of them together get up to 120,000 tokens, and less with a model whose window is
  small. *Compact* takes 30,000: that costs less at the start and with every later step, and the agent looks up more.
- **Nothing is lost.** The full record of each lies beside the new session, with the files that were attached. The agent looks there for what
  is missing. Your private notes move to the new session as well, but no agent gets to read them.
- **You choose** who goes on, in which folder, and what comes first. Without an instruction the new session tells you where each of them
  stands, what overlaps or contradicts, and waits for you.
- **The old ones** go to the archive, unless you switch that off in the sheet. Messages that were planned for them go to the new one. The
  timers of their agents end, and the new session is told of them, so that it can set again what is still needed. If you write to an old
  one, it is back in the list. The session that leads the research stays as it is.
- **An account that you keep apart** (*Settings › Safety*) gets no personal conversation, only a written brief of it, as with a hand-off.

### Deleting sessions

| where the session ran | what happens |
|---|---|
| Claude on this Mac, local models | Baton keeps it for 30 days. *Undo* brings it back at once, *Settings › Data › Deleted sessions* later. Claude Code itself does not know it any more |
| Codex, OpenCode, Antigravity | their own program deletes it, at once and for good |
| on another machine | not possible, because Baton only reads there. Archive it instead |

What is at work, open in a terminal, or leads the research is not deleted. Agents that worked for a session go with it, each in the way of
its own program. Messages planned for it are cancelled, and the timers of its agent end. *Put back* returns what Baton has kept, and the
plans whose time has not passed.

These stay: files that agents have changed, separate copies, and what other sessions got from this one in a hand-off or a merge. What it has
used still counts under *Insights*. The daily copies from before still hold its name and your note.

## Finding, quoting, two at a time

- **⌘K** searches everything: sessions, the words in all conversations, machines, ideas, saved prompts, commands, settings, and this guide. Beside
  the list stands what the marked one is, for a session the end of its last answer. ⌥Return opens a session beside the one on the screen.
- **A long conversation** has its requests as marks at the right edge. With the pointer there they become a list; a click brings one to the top, and
  ⌃⌘↑ ⌃⌘↓ go from one to the next.
- **⌘F** finds words in the open conversation, also in parts that are not on the screen yet. Return goes to the one before, ⇧Return to the
  next.
- **⌘\\** puts a second session next to the open one; a click in the list with ⌥ held does the same. Drag the line between the two to change
  their widths. The cross at the top of a side closes it.
- **Equations** in answers are typeset, and agents are told so. If one still writes them as plain text, ask for LaTeX. *Copy* below an answer gives the
  TeX source.
- **Quote:** select something in a conversation or in a terminal, then press *Quote* next to it (⌘' in a conversation). It goes above the
  message field, with a formula as TeX and code with its lines. With two sessions on the screen, the second button quotes it in the other one.

## Starting work

**⌘N**, describe the task, press Return. It starts in `~/workspace`, unless a suggestion, an idea, a hand-off or the place
where you pressed the button leads elsewhere. If that folder no longer exists, the sheet says so and takes `~/workspace` instead.

The recommended agent is the one whose quota expires first: the week decides, then the 5-hour window. That way the least goes unused.
Agents at their limit, or not allowed in that folder, are never recommended. The green time on the Now and Capacity pages marks the same
account.

Fable 5.2 is offered with Claude Work only, because no other subscription includes it. Elsewhere Baton refuses it and says so, to you and to
agents that want to start one.

- `@` completes file names, `/` completes the agent's own commands, `//` your saved prompts.
- **Attach** files with the paper clip, or paste or drop them: any kind, up to 300 MB each, 60 MB from the phone. Pictures go to the model
  itself. Everything else is copied into a folder of the session, and the agent is told where. A folder cannot be attached; write its path
  into the message.
- **Separate copy** gives the agent its own Git worktree and branch, so your files stay as they are. How its work gets back to you is under
  [Separate copies](#separate-copies).
- **Compare** sends the request to more than one agent. Without separate copies they only read, as in a cross-check.
- The button **This Mac** lets you choose another computer on which the agent works, if one can be reached:
  [Claude on other machines](#claude-on-other-machines).
- In a folder where no agent has worked before, Baton asks whether you trust its files. Agents load the instructions and
  settings of a folder, and those can run commands.

From elsewhere: `open -a Baton <folder>` or `open 'baton://new?dir=~/workspace/research&prompt=…'`.

## Private sessions

**⇧⌘N** (or the lock icon beside **+** on the Mac and iPhone) opens a disappearing private chat.

- **Accounts:** all but one that you keep apart. Switch on **Extra private (Local only)** to use only local text models
  and local PC Pictures so nothing leaves your Mac and Windows PC.
- **Disappearing chat (never in the sidebar):** private chats do not appear in the sidebar, the Now page, search, or Back/Forward history.
  As soon as you leave the conversation (navigate elsewhere, click **End & wipe**, close the window, or disconnect), everything is wiped
  automatically.
- **One self-cleaning folder:** the agent gets a fresh temporary folder with no shell commands and no connected accounts, asks before
  writing files, and keeps web search on (for cloud accounts). Any files it creates appear under **Temporary files** in Details (⌘I) so you
  can save or download what you want to keep before leaving.
- **Pictures & iPhone:** local PC Pictures work normally inside private sessions (including uploading and editing your own photos on both
  Mac and iPhone), never copy to your auto-save folder, and wipe automatically when you leave unless you save them. Phone calls for private
  sessions leave no audit entries and trigger no push notifications.
- **Wiping:** nothing is saved to Baton's database, search index, backups, notifications, or local transcripts. If Baton crashes, leftover
  private folders are wiped automatically on the next launch.
- **Provider retention:** Baton can only erase what is on your machines. With Claude, Anthropic keeps cloud chats for 30 days if model
  improvement is off (5 years if on — check your claude.ai privacy settings). For complete privacy, use **Extra private (Local only)**.

## Saved prompts

The bookmark in a message field saves what is written there with one click; the first words become its name. The same menu inserts a saved
prompt. So does `//` at the start of a message, followed by some letters of its name, and ⌘K, which opens a new session with it.

A name in braces, like `{paper}` or `{main worry}`, is a gap: after inserting, the first one is selected and what you type replaces it. Tab
goes to the next; on the phone tap its name below the text. A gap stands by itself, so braces in code and formulas stay as they are. The
sheet in which you edit a prompt shows what will be asked.

*Settings › Tools › Saved prompts* is the place to rename, change, order and delete them. A phone can use prompts and save new ones.

## Permission levels

| level | the agent may |
|---|---|
| Plan | read and plan, change nothing |
| Ask | read; it asks before edits and commands |
| Edits | edit files; it asks before commands |
| Auto | work on its own; it asks, or is checked automatically, when something is risky |
| Full | do everything without asking. Use it only for work you could undo |

Each tool has its own modes; Baton maps these levels to the nearest one. OpenCode follows the permissions in its own configuration.

## While it works

- Type to **steer** Claude, Codex or a local model in the middle of a turn. **⌥Return** waits until the turn is over (Antigravity and
  OpenCode always do).
- **Esc** or **⌘.** stops the turn.
- When a card asks for permission: **⌘Return** allows it once. The shortcut ignores the first half second and never acts
  while you have text in the message field. *Deny* lets you say what to do instead; **⌘⌫** refuses without a word.
- **Commands in the background:** what Claude has left running stands below the conversation. Click a command to read what it prints. The
  square stops this one, and the agent goes on.
- **Files and folders:** a path in a message is a link when there is such a file or folder on the Mac: a full one, one from the folder of the session
  (`core/api.ts`, `figures/`), or just the name of a file in that folder. Hold the pointer over it to see the full path. A click opens the folder
  in Finder, or the document in its usual app. Nothing is ever run: scripts open in the text editor, and apps and other programs are only shown in Finder. Paths
  inside blocks of code and in commands stay plain, and so do those of sessions on other machines.
- Every message and update shows when it was sent; a line marks a new day. Hold the pointer over a step for its time.
- The small ring in the message field shows how full the conversation is. A click there has *Summarize it now*, for Claude, and going on in a new
  session.
- **⌘I** shows context use, tasks and how many of them are done, edited files, cost and the repository's uncommitted changes; in a separate copy everything that was
  changed since it was made, committed or not. **⌃`** opens a shell in the
  session's folder, set to the session's account.

## Going back to an earlier message

Under each of your messages to Claude and Codex is an arrow, *Go back to here*. It rewinds the session in place to before that message and
puts the message back into the field, so that you can write it differently. On Claude's very first message—where there is no earlier point
inside the same session—Baton starts a fresh session with the same settings and moves the old one to the trash (on the Mac). Use *Branch*
when you want to keep both timelines side by side.

With Claude, *Put the files back as they were then* is switched on by default when Claude has file checkpoints to revert, and the sheet
says which files that are and how many lines. Switch it off if you only want to rewind the conversation. It covers what Claude has edited
itself; what its commands have changed stays.

A message that you sent into a running turn is no place to go back to. Take the one before it.

## When a safety check stops a message

The newest Claude models have automatic safety checks, for example for biology and cybersecurity, and they sometimes stop harmless work too.
By itself Claude Code would then go on with an older model for the rest of the session. In your sessions a card asks you first:

- **Rewrite the message** takes it out of the conversation and puts it back into the field, with what you had attached. Write it differently and
  send it. The model stays the same.
- **Say how to go on** stands there when it was not your message, but something that came up while the agent worked. Only the last step is taken
  out of the conversation; what was done before it stays, and so do the files. A message to go on with is ready in the field. Change it as you like.
- **Go on with Opus 5**, or whichever model Claude Code offers, changes the model of this session until you choose another one.

You can also leave the card and write a new message: that counts as the first answer. If the same place is stopped once more, the reason is
probably further up in the conversation. Then a new session helps, or *Go back to here* at an earlier message. The checks belong to the model;
Baton cannot switch them off, and it is not told what exactly they object to.

Agents that work for another agent ask nobody. They go on with the older model, and a line in their conversation says so. Helpers inside Claude
Code end with an error instead, and the agent that has started them decides what to do.

## Working with several agents

- **Summary of recent sessions** (the sheet of paper above the list of sessions) is one picture of all of them: the key findings, each with the
  sessions it comes from, and at the bottom [what waits for you](#to-do). One click opens it and brings it up to date.
  - **What has not changed stays word for word.** A dot marks what is new or different. The model decides what is still recent and what goes.
  - **It costs little.** The first click of a day reads the History's notes of the last seven days, each later one only the sessions that have
    gone on since. If none has, no model is asked. It runs Sonnet at low effort on the subscription whose quota expires first.
  - **What waits for you** is there at once, because it needs no model. It is the to-do list without your ideas and suggestions, and without
    circles to tick: a line goes when you answer or write in its session. Sessions that the History has not noted yet are read for it too.
  - Private sessions and agents that work for another agent are not in it. It is on the Mac only, not on the phone.
- **Summary** (the spark) summarizes everything important since your last message, also while the agent is still working. It runs Sonnet at
  low effort on the eligible Claude subscription whose quota expires first, falls back to the next one if needed, and shows up in a small box below the
  last message without entering the session's context (sessions of other accounts go to Claude Work only if you allow that under *Settings › Safety*). Use **Refresh** to update it mid-run,
  or **×** to hide it; sending a new message clears it.
  - **What other agents have found** for this one is in it as well, a line or two for each: those that Baton has started and the helpers inside
    Claude Code, also those that are still running and of which the leading agent has heard nothing yet. Theirs is marked as "so far".
  - **As long as one of them works, all of its batch is in it**, also what was found before your last message. After that only those that
    have worked since your last message are.
  - Baton's agents are told to write down what matters as soon as they find it. Helpers inside Claude Code mostly say nothing before their
    report; of those the box tells what their last steps gave.
  - The box grows with their number. An account that may not read the conversation of one of them gets only its short name, and the box says that its
    findings are missing. Subagents that Codex or OpenCode start inside themselves are not in it.
- **Suggestions & History** (**Suggest** on the Now page, the spark in the sidebar, or `⇧⌘S`) maintains one unified `HISTORY.md` log of all
  past sessions (dates, canonical project, what was done, where each left off) and uses it to suggest **3 sessions to continue** (in-session
  prompt, Handoff, multi-session Merge, or unstarted Idea) plus **3 new ideas** that something in your past work backs. After an hour without activity,
  a quiet session's entry updates incrementally using only new messages (and whenever a History write finishes while an idle ≥ 200k-token
  session is still warm, Baton also compacts it cheaply before its cache expires); clicking **Update History** catches up everything on demand, and
  clicking **Suggest** catches up recent activity and verifies top candidates (git commits, FTS, session tails) before showing the cards. Each
  card says what the work takes, as in [Ideas](#ideas), and what it opens begins with that model and effort.
  Active autonomous research sessions with live timers are never interrupted. Configure auto-updates and your consistent Claude models
  (Haiku/Sonnet for History, Sonnet/Opus for Suggestions, picked from Claude 1 or Claude 2 by soonest expiry) under *Settings › Tools › History &
  Suggestions*. All agents in Baton can also search this log efficiently through the read-only `history` tool.
- **More suggestions:** *Refresh* adds others on top and leaves the ones you have, so you can press it until you have enough. New ideas come first
  from areas that your list does not cover yet. If there are fewer than three and three, Baton asks for the rest before it shows them. Each one says what backs it: the separate pieces of work in which it came up, or your own words. When
  nothing passes, it adds nothing and says so. **×** deletes a suggestion for good, with an *Undo* for a few seconds; it does not come again, in
  other words either. A session comes again only after it has gone on, and its new card then takes the place of the old one.
- **Names of sessions:** a new session gets a short name from your first message, by Haiku, a few seconds after it has begun. The better one comes
  with the History, when it is known what the session has changed, and only if it is needed: a name that fits stays, and one that no longer does
  is replaced as a whole. Past sessions get theirs the same way, the first time that the History is brought up to date. **What you have typed
  yourself is never changed.** Empty the name to have it chosen anew. *Settings › Tools › History & Suggestions* switches this off.
- **Cross-check** (the shield) starts an independent review by another model family. The reviewer can run commands to check things but
  cannot change your files (Antigravity asks before every change instead). *Send back* returns its findings to the original agent, which
  is told to judge each point on its merits.
- **Hand off** (the arrow) continues the work elsewhere.
  - *Whole conversation*: Claude 1 ↔ Claude 2. The other account continues the same conversation.
  - *Written brief*: any agent. The brief is taken from the transcript, uses no quota, and can be edited before sending.
  - The same subscription can be chosen too, for a fresh start or another model. The new session begins with the brief and is called
    “… (continued)”; the old one stays as it is.
- **Combine** (in a comparison) lets one agent settle the disagreements and write the best single answer.
- **Branch** continues in a copy and leaves the original alone.
- **Merge** is the opposite: several conversations become one, see [Merging sessions](#merging-sessions).

## Agents that start agents

An agent can give parts of its task to others that work at the same time, on any of your accounts and models, also on the subscription that
it runs on itself. It decides so on its own when a task has separate parts. You can also ask for it: *"Let Codex check the derivation while
you make the plots."*

- **You see each of them.** They stand below the conversation of the agent that leads, with their model, how long they have worked, and a
  square that stops one. A click opens one beside it, where you can read along and write to it.
- **Their questions** stand in the session that leads, on the Now page and on the phone.
- **A safety check** that stops one of them changes its model, see [When a safety check stops a message](#when-a-safety-check-stops-a-message).
- **None may do more than its lead, and none asks about what its lead may do.** Each works at the level of the lead, unless you have set a
  lower one for its account, and never at *Full*. So with a lead at *Auto*, the agent's own check decides about its commands and you are not
  asked. One that only reads keeps a sandbox in which it cannot write; at *Auto*, Codex's own reviewer decides when it wants to leave that,
  for example to open a web page. Antigravity has no such sandbox: there a reader still asks before it changes something.
- **They start no agents of their own.** What would need your yes is not started: an account that is not allowed in this folder, has reached
  its limit or is kept for you, and a model that bills per token.
- **Several that change the same files** can work in separate copies. The lead checks and merges those itself.
- **The answers** go to the lead. If it has ended its turn meanwhile, it goes on when all are done: up to eight times without a word from you,
  then it waits.
- **Stop** in the lead's session stops its agents too. What they have changed stays.
- **What they use** counts in their own sessions. *Details* of the lead shows the sum under *With its agents*, also for those in the archive.
  Codex and Antigravity have no price list on this Mac, so it says how many are missing.

*Settings › Agents › Agents may start other agents* switches this off. *At the same time* sets how many may work for one session at once: 4
unless you change it. Each of them uses quota, and 100 to 200 MB of memory. Agents that only review, local models, and Claude on another
machine start none.

*Mid-tier models for these agents*, in the same place and off by default, tells every agent that leads to start others on Sonnet, Sol or Neon. A stronger
model is then for two things only, a new derivation such as new physics and the design of delicate code, and the agent says in a sentence why it takes
one. It is advice: Baton refuses nothing because of it, and a model that you ask for yourself comes first. An agent that is already running reads it the next
time it looks who is available, and every other one when it starts.

Claude Code also has helpers of its own. They are in the same list, marked *Inside this agent*. You can read along, but not write to them.

## Separate copies

When the agent has finished in its copy, a line above the message field says how much it has changed. In a comparison, each answer has the
same two actions.

- **Bring in** shows every difference, then puts the work into the branch that your project is on. What the agent has not committed is
  committed first, under your name, with the session's title. Your hooks run. Nothing is pushed.
  - Files of yours that would be overwritten stop it: changed and not committed, or lying where a new file has to go, also ignored ones.
    Baton names them and changes nothing.
  - If both sides have changed the same places, nothing happens either. *Let … settle it* asks the agent to merge your branch into its copy
    and to settle the conflicts there. Then bring it in.
  - One copy of a project at a time. If the project has gone to another branch or has new commits while your hooks ran, nothing is brought in;
    look again.
  - If one of your hooks refuses the merge, Baton undoes it. It does not when something else was prepared for a commit in the project
    meanwhile, or when somebody else has begun a merge there: then it leaves everything as it is and says how to go on. So stage nothing in
    the project while your hooks run. If they succeed, Git puts it into the merge.
- **Clean up** removes the copy afterwards. **Throw away** removes it without bringing it in, and says before what would be lost: files that
  are not committed (also those that Git was told not to look at), commits that are on no other branch or that were pushed nowhere from a
  submodule, and what Git ignores in it, for example results or a `.env`. Your yes counts for exactly that; if anything has changed, you
  are asked to look again. The conversation notes the last commit that went. Git may still have it for a while, but there is no promise.
- If a copy can only be removed in part, for example because of a folder that is write-protected, Baton names the folder and the branch that
  are left. Deleting them is up to you then.
- The conversation stays readable. *Go on in the project* continues the work there with a written brief.

The Relay page lists all copies with size and age, also those whose session or project is gone. The phone shows the changes; bringing in and
throwing away stay on the Mac.

## Schedules

The clock next to the message field schedules any message: at a time, when capacity resets, or after another session finishes. The clock in
the sheet of a new session, or *Schedule* on the Relay page, starts a session later. If Baton was closed at that moment, it asks instead of
doing it late.

Both also **repeat**: daily, on weekdays (Sunday to Thursday when the Mac is in Israel), or on the days you mark. The time is the one on the
Mac's clock, so 08:00 stays 08:00 when the clocks change.

- A message goes to the same session every time. A new session is started every time and named after the request and the day; that is made
  and changed on the Mac only.
- Whether you trust a folder is asked when you make the schedule. Full access and models that bill per token are not
  possible for what starts by itself. At the levels *Ask* and *Edits* a run waits for you as soon as it asks.
- **Skipped** is what was missed while the Mac slept or Baton was closed, and a time at which the last run is still working. You are told
  once, and it goes on with the next time.
- **A run that cannot start**, because a folder is gone, a limit or your reserve is reached, or a question only you can answer, is
  reported. After three failures in a row the schedule is paused.

The Relay page shows the next time and how the last run ended; click that to open its session. ⋯ has *Run now*, *Pause*, *Edit* and *Delete*.

## Capacity

A gauge for each account: outside what is left of the week, inside of the five hours, and as a number the smaller of both, because that one stops
the work. Beside it the week as a line. It ends at the dot, which is now; the dots after it go on at the pace of the last hours, and the words below
say what comes of it: used up on Tuesday, or 12% that will expire. The thin dashes are what even use would look like.

*Use first* marks the account whose week ends soonest: what is left there would be lost first. The line at the top has all weekly resets of the
next days. Pale values are older than half an hour. *Refresh* asks for new ones and uses no quota.

Baton asks Claude Code and Codex themselves, by itself about every ten minutes and when a window has ended; that calls no model. No other app is
needed. If [AI Quota Bar](https://github.com/MuzzyBear54/ai-quota-bar) is installed, its readings are used as well, and the newest one counts. It
adds the history from before Baton and the day on which a Claude login ends. Figures of Antigravity need a script that is not part of Baton;
without it the page says *No reading yet*.

## The company's account
Claude Work works like your other accounts, and what it is used for is up to you. *Settings › Safety › Keep Claude Work apart* changes that with one
click: then it works in your work folders only, asks elsewhere, and reads nothing from sessions of other accounts. *Baton may choose Claude Work
by itself* is for summaries, History and ideas, which read your sessions without asking; it is off as well. [What each of them does](SECURITY.md).

## Limits and your reserve

When a limit ends a turn, the session **goes on by itself after the reset**, like Claude Code in a terminal, and for every agent whose reset
is known. It says when, and offers *Hand off* and *Don't*. It waits for the week only when the week is used up: with 2 % of it left, it goes on
as soon as the 5-hour window resets. The same holds after a stop at your reserve or before paid usage. Only an
account that you keep apart waits for you after a stop before paid usage, and says so.

A session goes on up to three times in a row, and only if the reset is less than a day away; otherwise it offers *After reset*. Your own
message, Stop, or a hand-off takes its place. The Mac has to be awake: if it slept through the reset by more than half an hour, the session
offers *Go on*. When the time comes, Baton looks again at what it knows about the account: if a limit is still reached, it waits for that one
as well, and gives up with a note if that is more than a day away. Settings › Agents switches this off, also for what is planned already.

**Settings › Safety › Keep Codex for me** keeps a part of the OpenAI subscription for ChatGPT, separately for the week and for the
5-hour window. Agents stop when that level is reached. Going on asks once and then holds until the window resets. Scheduled messages wait
for the reset; one that repeats skips that day and says so.

### With an API key

Baton uses the subscriptions that your agents are signed in to. If your shell has an API key for one of them, *Settings › Safety* offers to use that instead.
Each request is then billed to the key, so nothing starts that agent by itself: no schedule, no summary, no other agent. Accounts are personal: use your
own, and share them with nobody. [More](SECURITY.md)

## Long conversations

Every step of an agent reads its whole conversation. For about an hour after the last step the provider keeps it ready (the *cache*), and
reading it costs little. After that the next step reads all of it again at the full price: a conversation of 900,000 tokens can use up
several percent of a 5-hour window before any work is done, and its helpers come on top. So for conversations of more than 200,000 tokens:

- **It is said beforehand.** *Details* shows how long the conversation is, until about when it is in the cache, and what going on costs after
  that. Once it has probably left the cache, the same stands above the message field, with *New session* next to it. Your message is never
  held up. The percentages are estimates from your own use in the last weeks, because nobody publishes how the quota weighs tokens.
- **It is summarized while that is cheap**: when a limit comes near and the reset is further away than the cache lives, and shortly before an
  idle conversation leaves the cache. The agent writes the summary itself and goes on in the same session. *Summarize now* in the details does
  it at once.
- **What goes on by itself after a long pause does so in a new session**: after a limit, at a planned time, or when another agent is done. It
  begins with a hand-over that Baton puts together without a model: your words, open tasks, folders with uncommitted files, what each
  helper did, and where the full record lies. Messages that wait, planned ones, the pin and the lead of the research move along. The old
  session is in the archive, linked from the new one. A planned continuation says so in time, and *Here instead* reads everything again.
- **Helpers with a long history stay asleep.** If an agent wants to wake one up whose cache has gone, Baton refuses, says where its work lies,
  and asks for a new helper with a short brief. The list of agents below a conversation shows how much each of them holds.

*Settings › Agents* has a switch for the summaries, one for the new session, and *Longest conversation*: from which size on Claude Code
summarizes at all. *Its own* is what you have chosen there with `/autocompact`.

## Notifications

- **What** is reported: *Settings › Notifications* has a switch each for what needs you, for what has finished, and for sessions in
  terminals. The end of a watched cluster job is always reported.
- **Where:** on the Mac, and on every phone with notifications, unless you have the session in front of you on the Mac. If *Ring the phone*
  is set to *When I am away*, the phone rings at once when the Mac is locked or was not used for three minutes, and otherwise only when a
  question stays open for a minute.
- **What they say:** who it is, what it wants or has done, and the beginning of the text, also on the lock screen. *Show message text* on the
  phone (*Control › This phone*) switches the text off for this phone, *Hide message text* in the Mac's settings for all.
- **A Claude login that ends soon** is announced four days ahead and once more on the last day, between 9:00 and 21:00, with the command that
  renews it. Baton takes the date from AI Quota Bar; without that app there is no such notice.
- **Agents can write to you** when you ask for it: *"Tell me on the phone when the fit has converged."* This rings, and stays on the Now page
  until you put it away.
- **Scripts on the Mac** can do the same, also while Baton is closed. A message with the same `--key` replaces the one before:

```sh
~/Applications/Baton.app/Contents/MacOS/baton-core notify --title "Backup" --body "The disk is full" --key backup
```

## The menu bar and quick entry

The baton in the menu bar of the Mac has a bright trail while agents work, and a red dot with a number when somebody needs you. A click shows who that
is, what works and how far it has come, what is finished, [the last twelve hours](#the-last-hours), and what is left. A click on a session opens it. Nothing is approved there: for that you
need the whole question in front of you. A right click opens the window.

**⌃⌥⌘Space** opens a field above whatever you are doing. ⏎ takes what you typed into a new session, where you still choose the agent and start it. ⌘⏎
keeps it under *Ideas* and lets you go on. Esc closes it, and what you typed is still there the next time.

A right click on Baton in the Dock lists who needs you. *Settings › Appearance* switches the menu bar and the quick entry off.

### Kept in view

**Keep in view**, in the menu of a session, puts it into a small panel above all other apps. It says what the agent does and how many of its tasks are
done, turns red when it needs you, and shows a green dot when it has finished, until you have read the answer. As long as Baton itself is in front, or
nothing happens in what you keep in view, the panel is not there.

- A click opens the session in Baton. Nothing is approved in the panel, for the same reason as in the menu bar.
- With the pointer on it a cross appears that lets it go. Drag the panel to where it disturbs you least; it stays there, also on other desktops and
  beside apps in full screen.
- *Settings › Appearance › Working agents above other apps* shows all that work there, not only what you have chosen. What you put away with the cross
  comes back when something else happens in it, for example when it asks you something.

When you share your screen, others see the titles in it.

## On your iPhone

Four places at the bottom: *Now*, *Sessions*, *Ideas* and *Control*, which has everything else as tiles that already say what is going on. The round
button starts a session. Draw a page down to refresh it, a sheet down to close it, a row to the side for what can be done with it; whatever you archive
that way has *Undo* for some seconds. *Control › This phone* has notifications and a light or dark of its own.

**Settings › Devices › iPhone** shows what is missing. Once:

1. Install Tailscale on the iPhone and sign in with the same account as on the Mac.
2. Turn on HTTPS certificates in the Tailscale console (DNS page). This puts the Mac's Tailscale name into a public register.
3. Switch on *Reach Baton from my phone*, press *Pair a phone*, scan the code with the camera.
4. On the phone: Share › Add to Home Screen, open Baton there, enter the eight digits, allow notifications.

[Notifications](#notifications) says when it rings.

The Mac has to be awake. Baton keeps it awake while agents work, on the power adapter. *Open Baton at login* makes sure that Baton runs
after a restart. What a phone may and may not do is in [SECURITY.md](SECURITY.md).

## Ideas

Write down whatever is on your mind, several things at once if they come that way, and press ⌘⏎. Your text is stored first, word for word.
Then a model makes entries of it: a title, your thought written clearly in your own voice, a category, what it thinks about it, and what
kind of model it would take. What belongs to the same project and is the same kind of note becomes one entry, however many points it has;
another project, or something to do next to an idea, gets one of its own. If you have had the same idea before, that entry grows instead of a
second one appearing. Sentences that went into no entry are named, so that nothing gets lost unseen. From anywhere else: ⌘K, type the
thought, *Keep for later*.

- **An entry** can be changed where it stands: click the title, the text, a question, a note. Your own words stay below it, with everything
  you wrote that time. A thing to do is done with a click on its circle. The menu puts an entry away or into another one; the menu of a
  category renames it or joins it with another.
- **Model** says what the work takes, always in the same form: `SOTA · xhigh · unknown cause, concurrency`. First the class of model (low-level,
  mid-tier or SOTA), then the effort (low, medium, high, xhigh, max), then a few words of why. *Update the entry* judges it anew after a
  conversation, and the arrow next to it does when you have changed the entry yourself. When you make a project of the entry, a model of that
  class and that effort are chosen already; you can change both, and *Choose what is suggested* goes back. Of several ideas the hardest counts.
- **Where that comes from:** the model that suggests follows a guide. A stronger one has written it from published measurements of how models do at
  each effort, and it goes by your wish that less done better beats more done cheaply. What was measured and what is judgement is in
  [MODEL_GUIDE.md](MODEL_GUIDE.md). The guide names no models; which one stands for a class at each provider is a table of its own. Both grow old:
  have them made anew when your models change much.
- **Talk about it** opens a conversation next to the entry, with the model that sorts or, through the arrow, with another account. It only
  talks and changes no files. It is not listed among your sessions. *Update the entry* lets the model write down what has come out of it;
  you see what would change and decide. A question that was open stays open unless you have answered it, and what counts as answered is listed.
- **Ready or not:** once you have used such a proposal, the list says *Ready* when no question is open, or *2 open*. Nothing keeps you from
  making a project of an entry with open questions, but you see that it has some. Talking about it once more changes nothing until you use
  the next proposal. When you answer or delete a question by hand, the number follows.
- **Looking things up:** in Settings › Tools › Ideas you can let these conversations search the web and read the sites of a list without asking, one
  list for all of them. It is off until you switch it on. Any other site still asks, also one that a listed site leads to. The list begins
  with what your sessions had opened before; add a site with its whole name, one a line. This is for Claude; the other agents have no such list.
- **Make it a project** starts a normal session with a strong model. The brief is put together from the entry and the conversation, uses no
  quota, and can be edited. The folder is the project that fits, otherwise
  `~/workspace`; the menu also offers a new one, which is made when you start. The entry is *Done* with that and
  leaves the list of the open ones; *Open again* brings it back.
- **Several as one project:** *Select* above the list, ⌘ click, or ⇧ click for everything up to a row; on the phone also a long press. The
  selection stays while you search for the next one. *Make one project* starts a single session with one numbered brief. It leaves the order
  to the agent, lets it use other agents at the same time, and asks for one round of testing at the end, for all of them together. All of the
  ideas become *Started* and not yet *Done*. The agent ticks each one off when it is finished and tested, so *Done* is what the agent says: *Open again* in the
  entry takes it back. Above the conversation, *Began as 3 of your ideas* shows how far they are.
- **If no model can be used**, the text waits and is sorted by itself later. *Sort again* tries at once, *Keep it as one entry* does without.
- **Agents** can put something here too when you mention it in passing ("that would be something for later"). The entry says who brought it.
- **Who reads this:** Sonnet, on the Claude account whose quota expires first. If no Claude account can answer, a similar model of another
  provider does. In Settings › Tools › Ideas you can choose any model of your subscriptions instead. Claude Work only if you choose it there or allow it under *Safety*.
- **Deleting** an entry deletes your text too, unless another entry came from the same text. A conversation about it moves to the archive,
  and the daily copies from before still hold the entry.

## To do

One list of what waits for you in all sessions (⌘8, on the phone in *Control*): one action a line, its deadline if it has one, and a click that
opens the session. What has a deadline comes first, then agents that stand still, then the newest. The number at the left edge is red when
something is due today or overdue.

- **What comes into it by itself:** requests and questions of agents; a question with which an agent ended its answer; what the
  [History](#working-with-several-agents) has noted as yours when a session went quiet, three actions for a session at most; and agents that
  did not go on after a [pause](#preparing-for-sleep). None of this asks a model more often than before, and no old conversation is opened for it.
- **What you put there:** *To do* on a suggestion, and *Put on the to-do list* in the menu of an open idea. The suggestion moves there with
  its prompt, its model and its effort.
- **Answer** stands at the end of a line when the last answer of its session ends with a question. It opens the end of that answer as
  the agent wrote it, with the whole question, and a field for your words; Return sends them into the session like a message typed there,
  and the session does not have to be opened. *Yes* and *No* stand there only when it is the one question in sight and asks whether, not what
  or which of two. After an answer the next such line opens, and its buttons wait half a second, so that a second click answers nothing
  that you have not read. The lines that the History has written for such a session have *Answer* too, and so has *Waiting for you* under the
  summary of recent sessions.
  - It answers only what you see. If the agent has said more since, or works again, nothing is sent and the line leads to the session.
  - A long conversation that is no longer in the cache says so, as the message field does. *Send* reads all of it again; *New session*
    lets the same agent go on from a [hand-over](#long-conversations) that carries the question and your answer.
  - A request for permission is never answered here: its card shows all of it, in the session and on the page *Now*. Sessions that are open
    in a terminal are answered there.
- **A line goes** when you answer, or write anything in its session. It also goes when the session is archived, deleted or continued elsewhere, when
  another session has settled it, and when a suggestion or an idea begins. The circle ticks it off, × dismisses it, and both have an *Undo*.
- **If one session waits for several things**, writing to it takes all of them away. What is still open comes back with its next History entry,
  about an hour after the session went quiet.
- **A deadline** is taken over only if its words stand in the conversation. Point at a line and click the clock to set another day; an empty
  date takes it away.
- **From before** holds sentences out of History entries that are older than this list, for two weeks. They do not count in the number.
- **Not in it:** private sessions, conversations about ideas (the idea shows its open questions), agents that work for another agent unless they
  stand still, and what belongs to no session, like signing in.

## Connections

An account is connected once and can then be used by all agents, without changing anything in the agents themselves. Just ask for it:
*"Find the referee's mail and list what he wants"*, *"Put the runs of this week into the table"*, *"Correct the caption in Overleaf"*.

| | what you do once |
|---|---|
| **Google** | *Open Google* leads to a page that makes a personal key: any name, *Continue*, copy the client ID and the secret into Baton, *Sign in*. One sign-in covers Gmail, Calendar, Drive, Docs, Sheets, Slides and Tasks. For a second Google account do the same with that account |
| **GitHub** | *Open GitHub* leads to a new token with the permissions filled in. Choose the repositories, *Generate token*, paste it |
| **Overleaf** | Account settings › Git integration › new token. Paste it together with the address of a project. This needs an Overleaf plan with Git access; many universities have one |
| **Notion, Todoist, Linear** | sign in on their page |
| **Other** | the address of any MCP server. If it wants a login, its page opens |

- **Look** and **Change** on the page of a connection say when you are asked. *Look only* at connecting asks the service for less from the
  start.
- **A card** shows the account and the whole request: every recipient, the full text, all differences in a file. What does not fit on a
  card is not done. *Always for this file* holds in this session, for this file and this kind of change. *Details › Accounts* takes such
  permissions back. If you change a rule while a card is open, the card goes.
- **Google** asks its own question before sending, sharing and deleting. The first time for each of these, Baton asks as well, until it has
  seen that Google really does.
- **Agents** decides who may use it. An account that you keep apart is off until you allow it.
- **Overleaf projects** also get a folder in `~/Overleaf`. Start a session there (＋) to work on a chapter with everything at hand, compile
  it, and let the agent send the result. The folder follows Overleaf file by file; a file that you have changed is left alone until it is
  sent. Files that LaTeX makes stay on the Mac. If a co-author has changed the same lines, nothing is overwritten. The folder holds plain
  files: Baton keeps what Git needs elsewhere, so a Git of your own in it changes nothing.
- Files from mails and from Drive are kept in Baton's folder for two weeks.

The first page of the connections says when each was used last, and **Lately** what your agents looked at or changed there, with those that you refused. A
click opens the session in which it was. The page of a connection has the same for that one alone.

Sessions that run in a terminal have no connections. *Take over* brings them into Baton.

## Local models

Agents can also work with models on your own machines: this Mac, the PC, or a Mac mini later. They use no quota, and what you say to them
stays with you. **Settings › Agents › Local models**:

- **Find** looks on all your machines that are on, for Ollama, LM Studio and similar servers. **Add** takes a machine and a port, or an
  address in your own network. Nothing is installed on the other machines; Baton uses your SSH access.
- **⋯** sets the *window*, which is how much a model keeps in view. A larger one needs more memory on that machine.
- **Start** starts LM Studio on this Mac. Baton also does that by itself when you use one of its models, and frees the memory again when
  the session sleeps.
- **Qwen4 and Muse on the PC** are found by their scripts, also while neither runs. Baton starts the one you write to, so that the first answer
  takes about 25 seconds, and ends it when its sessions sleep. A picture and a text model do not fit on the graphics card together, so they take turns: a
  picture waits until an answer is finished, and the text model comes back with your next message.

After that *Local* is an agent like the others, with the models grouped by machine. Some can only talk; the list says so. In a long
conversation older parts drop out of the model's view, and the session tells you. You still see everything.

**What to expect:** a model with about 10 billion parameters does small, clear tasks well. Very small ones (1 to 3 billion) lose the thread,
overwrite too much, and may say that something works when it does not. Use *Ask* with them and read the changes.

## Pictures

Every message field has a picture button (⌘P). It turns the field pink: what you write there now goes to the picture models on your PC, and the
agent of the session does not see it. Esc brings the message field back.

- **New picture:** choose ＋, describe it, press Return. Model, shape and style can be chosen below the field.
- **Change one:** above the field stands every picture of the session. The marked one is what your next message changes; after a result that
  is the newest. To go back, click an earlier one.
- **Under each picture:** *Edit*, *Again* (the same request once more), *Vary* (a little different), save, copy. ⋯ shows it to the agent of the
  session, puts it into the project, or deletes it.
- **Large:** click a picture. The arrow keys flip through the versions in place, so that a difference is easy to see.
- **Your own pictures:** drop, paste or attach them in the pink field. A picture that an agent has shown or that you had attached: click it,
  then *Change it on your PC*. Photos are turned upright, and the place where they were taken is removed.
- **Without an agent:** ⌘N › *Picture* starts a session with local models. In it you can make pictures and write to a text model.

**Waiting.** The card says what happens: the PC is looked at, the server starts (about 15 s, only the first time), the model paints step by step.
*Stop* ends it. If the connection breaks off, the PC goes on and Baton fetches the picture later, also after Baton was closed.

**When something else uses the PC**, such as a game or a research job, Baton says what it is and asks. It never ends anything that it has not
started itself. Its own picture server ends after five minutes without a picture, and by itself if your Mac disappears.

**Settings › Tools › Pictures** has the rest: the usual models, shape, size and style, how long pictures are kept, a folder that gets a copy of each, and
whether the iPhone may make them. Pictures belong to their session: they are deleted with it, and come back with it for 30 days. The copies on
the PC are deleted as soon as the picture is here.

**Agents may ask for pictures** if you switch that on there. An agent gets only a number; you see the picture. When it wants to look at one, or
to have it as a file in the project, you are asked for that picture. An account that you keep apart does not get this.

| Model | for | takes about |
|---|---|---|
| Krea 2 | new pictures, looks and styles, large ones | 10 s, large 45 s |
| FLUX 3 | new pictures, fast, text in the picture | 6 s |
| Fibo 2 | changing a picture. Not for commercial use | 7 s |
| Krea 2 Edit | changing a picture. Not for commercial use | 28 s |

## Videos

**Make a 3b1b video** (the film strip above a conversation, or below a longer answer) turns what was found out into a short animated film in the
style of 3Blue1Brown: formulas that change step by step, curves from your data, a narrator, captions. The strip above is about the whole
conversation, the one below an answer only about that answer. ⌘K finds it too.

- **What it should explain** can stay empty. Then the agent chooses the best question in the conversation and proposes it to you. For whom, how
  long and which voice are left to it as well, unless you choose.
- A **new session** makes the video, with any agent except local models; yours stays as it is. The new one can read in the folder of your
  session, for example the data for a curve, and is told to change nothing there. It treats what was said as claims to check, and before the final
  film another agent compares every sentence, number and picture with the sources.
- **The storyboard comes first**: a table of scenes that you can still change with a sentence. It waits for your OK, unless you switch that off.
- **How far it is** stands above the message field, with *Watch the draft* and then *Watch*. To change something, say it in the session: only the
  scenes that change are drawn anew. The files are in `~/Movies/Baton`, one folder for each video. `out/SOURCES.md` in it says what is data, what is
  theory and what is only drawn.
- **The first time** Baton fetches the tools (Manim, a voice, a speech recognizer): about 3 GB, in one folder of Baton's own, which can be deleted
  and set up again. LaTeX, ffmpeg and Cairo have to be on the Mac; if one is missing, the sheet has the command for it. If you have the skill
  `explainer-video` with its tools already, those are used.
- **Charlotte** sounds more like a person than the other voices. She needs about 3.5 GB more, which Baton fetches when you choose her for the first
  time, and a Mac with Apple's own chip and macOS 15 or newer; elsewhere she is not offered. An agent whose commands run in a sandbox, such as Codex,
  has to ask you once to let her speak outside of it, because she needs the graphics chip.
- It is **long work**, and can take most of a 5-hour window of a small plan. The voice speaks English; for another language, record it
  yourself (the agent tells you how).
- **In any session** you can also just ask for one: every agent in Baton except local models knows where the skill is.
- **On the iPhone** you can begin a video and watch it. The tools are set up on the Mac.

The style is modelled on the films of Grant Sanderson. Baton has nothing to do with 3Blue1Brown, and the skill leaves its characters and logo alone.

## Machines

Each card shows load, memory, graphics and the fullest disk; green, clock and red count jobs that run, wait and failed. A click leads to the page of the
machine: what is in use there at this moment, each with the line of the last minutes, how full the disks are, its jobs, and the agents that work there.

- **The line** ends at the last answer. It goes back as far as somebody has looked without a long pause, at most an hour, and says so. Dots stand for the
  time that nobody knows. This Mac looks at itself once a minute, so its line is there as soon as you come; the others are not asked for that.
- **Jobs**: click one for its details and the end of its output. The bell tells you when it is over, on the Mac or the phone. *Cancel job*
  asks first.
- **Files**: click to look into texts and pictures; the arrow copies a file to Downloads.
- **Terminal**: PowerShell or Linux on the PC, a shell or tmux elsewhere. Terminals keep running while you look at something else.
- **Screen**: the PC opens in Moonlight, the handheld in Windows App, a Mac in Screen Sharing.
- **Cluster** uses the connection you open yourself. If it is closed, *Log in* (here, or on the Now page — on the Mac or a paired iPhone
  that may act) asks for the one-time code and your password right away and closes by itself when the connection stands. The connection
  stays on your Mac when you quit Baton. If there is none, the window says whether you were refused, and what `ssh` said last.
- **Agents**: lets Claude work on that machine itself, see [Claude on other machines](#claude-on-other-machines).
- **Another Mac or Linux machine**: ⋯ › *Add a machine*. It has to accept your SSH key; on a Mac turn on Remote Login under Sharing.

Machines are asked only while you look, or while a job is watched. Folders marked as closed cannot be opened here.

## Claude on other machines

Claude can work on another computer itself, with the files and programs that are there: in the Linux of the PC, on the cluster, on another Mac or
Linux machine.

1. **Once for each machine:** Machines › the machine › *Agents*. *Install …* opens a terminal there with the official installer, *Sign in …*
   the sign-in of one account. Both are done by your hand. It has to be the same account as on this Mac, otherwise nothing is started.
2. **New session:** press *This Mac* and choose the machine. Type a folder there, for example `~/runs`; the menu next to it has those that
   were used before.

After that it is a session like the others. Its line says on which machine it works. The terminal and the changes are those of the folder
there. Attached files are sent into `~/.baton-files` on that machine. Baton keeps a copy of the conversation, so you can also read it while
the machine is off. Schedules can start sessions there too.

- **The cluster is shared.** There the level is never above *Ask*: nothing is changed without your yes. Only the research lead submits jobs. A
  folder that holds closed results is refused, and so is every step that names them. If the connection is closed, log in first.
- **Not possible there:** separate copies, comparisons and cross-checks, your connected accounts, and agents of its own. *Hand off* stays on
  that machine: to a Claude account, with a written brief.
- **From the phone** you can follow, answer and write. New sessions there are started on the Mac.

## The research lead

In your research programme one session at a time changes the canonical work and submits cluster jobs; all others review. The record of that is
your own `ACTIVE.md`. Your scripts write it, Baton only reads it.

The session that leads has a crown in the list and stands at the top of it, among the pinned ones, or first of all while it works. When the
lead changes, crown and place go to the next one, and the old one is back where it was. A pin that you have set yourself stays.

The card *Research lead* on the Now page shows who leads. Sessions of the programme say *Lead* or *Reviewer* next to their title. A click on
that, or on the arrow of the card, opens the sheet in which you decide **who leads next**:

- **A session:** Baton asks the lead to conclude its work and to write the hand-off. When your script has recorded that, the next one is told
  that it is its turn. The Now page shows how far this is. You are told when the lead has changed, and when one of the two has ended its turn
  without doing its part.
- **Nobody:** the lead concludes its work in the same way, and then the next session that needs the lead takes it.
- **Without a hand-over** (*At once* when nobody follows) is for a lead that cannot answer any more, for example at its limit. The new one
  works out the state from the repositories itself.

**Cluster jobs:** a session of the programme that does not lead is stopped before `sbatch`, `scancel` and the like. For Claude and local
models that is certain. The others decide themselves whether they ask first; if they do, the card says that this session does not lead.
*Settings › Safety › Only the research lead submits cluster jobs* switches it off.

If work goes on by itself in a new session, the lead moves along.

## Sessions in Terminal

They appear by themselves, with live text. *Show* brings the window forward (macOS asks for permission the first time). *Take over*
closes the agent in the terminal and continues the same conversation in Baton. The other direction is ⋯ → *Open in Terminal*.

## Insights

The tiles at the top compare with the same time before, when there is one. The calendar shows half a year, whatever is chosen above: the stronger the
colour, the more was used on that day compared with the others.

Tokens by day, project, model and session, with what they would cost at API list prices. The helpers inside Claude Code count with their
session; agents that a session has started are sessions of their own here, and in all totals. Your plans are flat fees, so this is a measure
of use, not a bill. For Codex no price list exists on this Mac: it counts in *Tokens*, and *Price* says *no price*. If
nothing in the chosen time has a price, the page opens with the tokens. What deleted sessions have used stays in, as *Deleted sessions*.

## Closing and quitting

Closing the window leaves Baton in the Dock. If agents work, messages are scheduled or phones may connect when you quit, Baton asks
whether to stay in the background. Idle agents go to sleep after ten minutes to free memory; their next message wakes them with the full
conversation.

## Updating Baton
If you have installed Baton from a release, it asks GitHub once a day whether there is a newer one, and says so on the *Now* page and at the end of *Settings*.
*What is new* shows its text. *Update* loads it, compares it with the checksum of the release, and waits until no agent works, no agent waits for a timer
and no terminal is open. Then Baton closes, and opens again as the new version. *Cancel* gives that up. If something goes wrong, the old one stays. On Linux a
package of the system is updated by the system: Baton shows the command. *Settings › Data* switches the daily question off.

If you build Baton yourself, it never looks for releases. The last lines of *Settings* say which build is installed (its commit and when it was built; the version number alone does not tell two builds
apart), and whether a newer one is ready and in which folder. *With changes* means that it also has something that was not committed.

An update waits until no agent works, no agent waits for a timer, no picture is being made and no terminal is open. While one waits, the same
place names what it waits for, and *Cancel* gives it up. Only one waits at a time: a newer build takes the place of an older one. A build that lacks
something the installed one has is refused, unless `--older` is given. In Terminal, `scripts/install.sh --status` and `--cancel` do the same.

## Preparing for sleep

**⇧⌘L** (or the moon icon in the top bar / **I'm leaving** on the Now page) opens the sleep sheet before you close the lid or shut down:

- **I'm leaving now:** asks running agents to finish their current step cleanly (with a manual *Stop now* or *Skip wrap-up* if you are in a
  hurry), compacts all live large warm conversations (200k+ tokens, Claude and Codex) in parallel before their caches expire, shows any
  waiting permission or question cards inline, closes remote SSH sessions cleanly, and tells you when it is **Safe to close the lid**.
- **What stands still** is in the list too: idle agents with a command in the background or a timer of their own, for example one that needs the
  Mac awake tomorrow at 11:52. Local background commands and private sessions stay in memory across sleep and go on after it.
- **Leaving in X min:** immediately compacts large idle conversations, tells working agents when you plan to leave so they avoid starting
  long new tasks, and starts final wrap-up and compaction three minutes before departure. If you cancel, whoever stopped early goes on.
- **Back within the hour** (a switch, for one departure) pauses without compacting, because caches last about an hour. If you stay away longer, long
  conversations go on from a hand-over.
- **Quit Baton when ready** (a switch, for one departure) closes the app as well. Until you open Baton again, planned messages wait and your phone does
  not reach it. After the next start an agent that had asked you something asks again, one whose background command ended with Baton looks how far it
  came, and Baton keeps the timers that agents had set and tells them when they are due.
- **In the closed Mac** nothing runs. macOS wakes for some seconds now and then; an agent that wakes up by itself in one of them is held until you
  are back, and a network that comes back meanwhile starts nobody.
- **If you do not go after all**, that ends by itself: as soon as you give an agent work, or after a quarter of an hour in which you use the Mac.

**Coming back.** When you open the Mac and the internet answers (a Wi-Fi with a login page does not count), paused agents go on by themselves. Each hears
how long the Mac slept and what to look at first: background commands, timers that came due, a turn that was cut off. An agent that had said that nothing
is left to do is not disturbed. A message that waited for an agent arrives after the turn that was interrupted. Missed one-shot reminders run,
daily and weekly ones skip, and sessions on other machines wait until those are reachable.

The **Back from sleep** report stays until you dismiss it, and says what has become of everybody: told to go on, working, finished, failed, waiting for
you. When a connection breaks again right away, Baton tries up to three times. **I'm back**, on the Now page and in the sheet, tries again whatever was left.
**Leave them paused** stops the waiting, for example for a cluster that you cannot log in to now: they stay in the list of the sheet until you press
*I'm back*, leave the next time, or write to them.

## Another Mac
Your sessions, agents and files can live on a Mac that is always on, such as a Mac mini at home. The MacBook shows them in the same window, from
wherever you are, and you can close it while they work. An agent can do the move: [MAC_MINI_SETUP.md](MAC_MINI_SETUP.md).

- **At the foot of the side bar** stands which Mac you see. A click there shows the files of the other Mac, or changes to this one.
- **A PDF or another file** in a conversation is fetched and opens in the usual app of the MacBook; a script is shown in the list of files. *Show in Finder* shows the files of the other
  Mac instead, where you can open or save them. What you save lies in the downloads of the MacBook. A change you make to such a file stays on the
  MacBook.
- **Terminals** open in Baton's window and run on the other Mac. They end when the connection does; sessions do not.
- **Signing in** to a connected account opens your browser here.
- **Closing the MacBook** needs no preparation. When you open it again, the window reconnects by itself. While you are at the MacBook, the phone
  rings as if you were at the other one.
- **If the other Mac cannot be reached**, a bar offers *Work on this Mac*, and a Baton that is just opened does that by itself. You see the sessions
  of this Mac and can begin new ones. When the other one is back, the window returns to it, unless you have begun something here: then it asks.
- What you begin on this Mac stays on this Mac and goes on there. Schedules from before the pairing, your phone and the second backup belong to the
  other one.

## Shortcuts

| | | | |
|---|---|---|---|
| ⌘N | new session | ⇧⌘N | new private session |
| ⌃⌥⌘Space | quick entry, from anywhere | ⌃⌥⌘B | show or hide Baton, from anywhere |
| ⌘K | search and commands | ⌘1 … ⌘8 | Now, Relay, Capacity, Insights, Machines, Connections, Ideas, To do |
| ⇧⌘A | the agent that needs me | ⇧⌘L | prepare for sleep (I'm leaving) |
| ⌘[ ⌘] | back, forward | ⌥⌘↑ ⌥⌘↓ | previous, next session |
| ⌘Return / ⌘⌫ | allow once / deny | Esc, ⌘. | stop the agent |
| ⌥Return | send when the turn is over | ⌘F | find in the conversation |
| ⌘' | quote what is selected | ⌘P | make a picture, or back to the message |
| ← → | versions of a picture, when it is large | ⌘I | details |
| ⌘\\ | two sessions side by side | ⌃` | terminal |
| ⌘? | this guide | ⌘/ | all shortcuts |
| ⌃⌘↑ ⌃⌘↓ | previous, next request in a conversation | ⌃⌘S | hide or show the list of sessions |
| ⌘, | settings | ⌘ click, ⇧ click | select sessions in the list |
| ⌥ click | open a session beside the other | ⇧⌘S | suggestions & session history |

## If something is wrong

- **macOS asks again and again whether Baton may use a folder**: Settings › Agents › *Use all folders* opens the page of System Settings
  where you switch on Full Disk Access for Baton. Then open Baton again. The questions come from what agents do, and an agent runs with
  Baton's permissions. Without the switch macOS asks once for each place and remembers the answer.
- **No notifications on the Mac**: the Now page says so and opens the right page of System Settings.
- **An agent is not signed in**: the session shows a button that opens that account in Terminal. Sign in there with `/login`.
- **No reply from Claude** (or **Couldn’t reach Claude**) means the connection to Anthropic is down and Claude Code is retrying
  the request. You can change networks while it waits. With Claude Code 2.1.336 or newer, your local sessions — including Idea
  conversations and read-only reviews — can retry up to 36 times. **Stop** cancels the wait. One-shot actions such as updating an
  idea entry or summarizing fail quickly instead of hanging until they time out.
- **A connection wants a new sign-in**: it says so with a yellow dot. Agents go on without it until then.
- **Google says that the caller has no permission**: at the sign-in a box was not ticked, or a service is not switched on for your key.
  Sign in again, or make the key again with the link in Baton.
- **Capacity is stale**: press Refresh on the Capacity page. If it stays pale, the agent did not answer: open a session with that account, and see
  whether it is signed in. An update of Claude Code can also change how it reports its limits; then Baton shows no new figure rather than a wrong one.
- **The phone does not reach the Mac**: is the Mac awake, is Tailscale on (both sides), does Settings › Devices › iPhone show a problem?
- **The phone still looks as before an update**: it takes the new page by itself when you open Baton again, unless something unsent is written in it.
  Versions before 4.0 could not do that: close Baton in the app switcher once, and open it again.
- **A session looks out of date**: View → Reload.
- **Start over**: quit Baton and delete `~/Library/Application Support/Baton/baton.db`. The index is rebuilt in about ten
  seconds, and pins, names, notes, schedules and paired phones come back from the latest daily copy. To be rid of them as well, delete the
  folder `backups` next to it. Conversations are never touched.
- **Backup**: Settings › Data › Backup makes a copy of these things every day, keeps two weeks of them and one for each month before, and can put a
  second one into another folder, for example in Google Drive. *Put a copy back* returns to an earlier day. Folders of the list are in it.
  Conversations are not: those
  with local models exist only in Baton's own folder (`local`), all others belong to the agents.
- Log: `~/Library/Application Support/Baton/logs/core.log`. It contains errors and timings, no conversation text, but names of folders and files can be
  in it.
- **Something else**: *Help › Report a Problem* puts together what helps to find it: versions, your system, which agents are there, and which part of
  Baton had something to say when. It has no names, folders or texts of yours, and you read it before it goes anywhere. *Open the form on GitHub* takes it
  along into your browser; it is sent only when you send it there, and everybody can read it then.

## Adding another agent

Any tool that speaks the Agent Client Protocol can be added to `~/Library/Application Support/Baton/accounts.json` (the file
appears after the first change to an agent in Settings), then restart Baton:

```json
{ "id": "my-agent", "provider": "acp", "label": "My agent", "badge": "MY", "color": "gray", "family": "other",
  "group": "personal", "enabled": true, "bin": "my-agent", "args": ["acp"], "history": "acp", "terminal": "my-agent" }
```

A `policy` with `allow`, `deny` and `ask` limits an account to certain folders. `metered` lists model
prefixes that bill per token.
