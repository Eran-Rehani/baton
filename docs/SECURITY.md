# Who may do what

## On the Mac
The core listens on 127.0.0.1 with a random port. Every request needs the token of this start (in `core.json`, readable by you only),
the right host name and, from a page, the right origin. The window has all rights. Programs that run as you could do the same without
Baton; this protects against other users, web pages and the network.

A session that goes on by itself in a new one (after a long pause) keeps its account, folder, permission level and extra folders, because the
owner has given them to this work. It does not keep the lasting permissions for connected accounts: those were given to the old session.
The hand-over and the full record stay in Baton's own folder and with the same account, so nothing crosses from one account to
another.

The menu bar and the menu of the Dock show titles of sessions, in one line what an agent wants, when the accounts worked in the last hours, and
what is left of each, to whoever sits at this Mac. Private sessions are never among them. Nothing can be approved there: what is asked has to be
read as a whole, so a click opens the session. What is typed into the quick entry goes to a new session that still has to be started, or to your
ideas. Both can be switched off under Settings › Appearance. The panel above other apps shows titles as well, to everybody who sees the screen, also
in a presentation. It is empty until a session is kept in view, or until it is switched on for all that work.

## The company's account
Claude Work is administered by the company. What you use it for is your decision, so Baton treats it like your other accounts: in every folder, with
hand-offs, whole conversations, the history of all sessions, pictures and connected accounts. What an agent reads there goes to that account.

*Settings › Safety* has two switches for it, on the Mac only:

| | off, as at the beginning | on |
|---|---|---|
| **Keep Claude Work apart** | like the others | only in the work folders, a question elsewhere, never in personal projects; from other accounts at most a written brief; no history of theirs, no pictures, no private sessions, and connected accounts only where you allow each |
| **Baton may choose Claude Work by itself** | for summaries of other accounts' sessions, for History, Suggestions and sorting ideas only the other accounts | it takes part when its quota expires first |

Below, *kept apart* means the first switch.

## Your accounts and your keys
**Use your own accounts only, and share them with nobody.** Whoever uses Baton signs in to each agent with an account of their own. Do not lend an account,
do not use one together, and do not sell what it includes. The makers of the agents forbid that and can close such an account. Baton has nothing to share
one with: pairing a phone or another Mac is for devices of the same person.

You sign in with the agent's own program, never in Baton. Baton starts that program as its maker published it, and reads no login of it.

An API key in your shell (`ANTHROPIC_API_KEY` and the like) is left out at first, because an agent that finds one bills it instead of using your subscription.
*Settings › Safety* lists the agents for which your shell has a key, or the login of a cloud provider, with a switch for each. Switched on, that agent gets
it, and each request is billed to it. Baton then starts that agent only when you do: no schedule, no summary, no other agent and no phone uses it. Work that you
have started goes on, also after the Mac has slept. On other machines Claude keeps to its sign-in there. The key itself goes to that one agent. It is not stored, written to a log or shown. What an agent has stored itself, for example
with `claude auth login --console` or `codex login --with-api-key`, works without a switch, and Baton cannot tell that it costs money.

## From the phone
Off until you switch it on in Settings. Then:

1. **Network.** Tailscale Serve shows the gateway to your own Tailscale network with a real certificate. Tailscale Funnel (the public
   internet) is never used, and Baton refuses to run beside it.
2. **Person.** Tailscale names the account behind every request. Any account but yours is refused, also for the pairing page.
3. **Page.** Host name, origin and fetch site have to match, which blocks other websites and DNS tricks.
4. **Device.** Pairing takes an eight-digit code from the Mac: five minutes, five tries, one use. The phone then holds a long secret in a
   cookie that scripts cannot read. The Mac stores only its hash. A phone that is not used for 90 days has to pair again.
5. **Rights.** `core/remote.ts` lists what a phone may call. Everything else is refused.

| a paired phone may | only on the Mac |
|---|---|
| see sessions and when each of them worked, conversations, capacity, machines and what was in use on them in the last hour, jobs and their output; restore a machine's one-time-code SSH login on the Mac (no shell, nothing logged) | interactive terminals, files and screens of machines, cancelling jobs |
| write, start, stop, answer, hand off, cross-check, compare, schedule | opening files or folders, settings, accounts |
| see what an agent has changed, also in a separate copy | bringing a separate copy into its project, throwing it away |
| start in folders where agents have worked before | a new folder (trust question), an account that is kept apart in an unlisted folder, sessions on other machines |
| go back to an earlier message | putting files back as they were |
| choose a permission level up to the default you set for that agent | full access, "always allow" rules |
| use subscription models | models that bill per token, also when you have allowed them on the Mac |
| schedule messages, also repeating ones | schedules that start new sessions; the phone sees their name, when they run and how it went, not the whole request |
| use saved prompts and save new ones | changing and deleting saved prompts: a changed one could later go to an agent with more rights than a phone can give |
| write down, read, change and talk about ideas; make a project of one in a known folder | deleting or joining ideas, renaming categories, choosing the model that reads them, what they may look up without asking |
| see what waits for you (*To do*), tick it off, dismiss it, and answer a question at the end of an answer in its line, in the sessions it may write to | setting its dates, putting suggestions and ideas there |
| put sessions into folders of the list or into the archive, merge them | deleting sessions and putting them back, renaming and removing folders; reading and changing the text of a merge beforehand |
| pass the research lead on or release it, also without a hand-over | starting a new session that is to lead |
| look at pictures; make and change them, unless you have switched that off | saving pictures into folders or projects, deleting single ones, starting and ending the server on the PC |

A phone can also be set to *look only*. Removing it, or changing its rights, ends its connection at once. What it had scheduled does not
happen once it is removed, may only look, or was not used for 90 days. What phones did is listed in Settings › Devices › iPhone.

**If you lose the phone:** Settings › Devices › iPhone › Remove. Or remove the device in the Tailscale console.

A phone that may act can approve commands on your Mac. Whoever holds it unlocked can do that too, so protect it with a passcode.

**Notifications** are encrypted for the phone; Apple only relays them. They say what they are about, also on the lock screen. *Show message
text* on the phone, or *Hide message text* on the Mac, leaves only who needs you. An agent can write to you itself, at most six times an hour.

## From another Mac of yours
Your sessions can live on a Mac that is always on, and this one shows them ([setup](MAC_MINI_SETUP.md)). It comes through the same door as the
phone: only your private Tailscale network, only your own account, never the internet, and only after it was paired with a code that you ask
for on the other Mac (five minutes, five tries, one use).

- **A paired Mac may do everything** that the window there may do, terminals included. So pair only a Mac that is yours alone, and remove one
  that is lost under *Settings › Devices › Another Mac*: its open connections end at once.
- **A phone never becomes a Mac.** Its code is another one, its right cannot be raised to that, and it gets none of the files.
- **The secret of the pairing** lies in the keychain of the MacBook (`Baton remote`). The other Mac stores only a hash. The page gets it as a
  cookie that no script can read. `client.json` says which Mac it is, and holds no login.
- **Files** come only from your home folder, other disks and the temporary folder, as with links in a conversation. The key that signs Baton,
  private sessions and what opens the core are left out. Programs and scripts are never opened by a click, only saved. Copies that were opened
  lie in `~/Library/Caches/Baton` for two weeks.
- **Signing in to a connected account** opens the browser in front of you. Its answer goes through a port on this Mac that is open for that
  moment only, and on to the other Mac. The login itself is made and kept there.
- **Working alone.** While another Mac leads, this one opens no door, leaves the second backup alone and does not run what was planned before
  the pairing. It forgets the pairing only when the other Mac says clearly that it does not know it any more, not when it cannot be reached.
- **On the Mac that is always on** the core runs from login on (`scripts/host-daemon.sh`). Without FileVault somebody who takes that Mac can read
  its disk; with it, it waits for a password after a power cut.

## Deleting and merging sessions
Baton deletes a conversation only when you have selected it, have seen what becomes of it, and have pressed *Delete*. No agent can ask for it,
and no phone. Each is looked at once more at that moment: what works, is open in a terminal, or leads the research stays.

- **Claude:** what goes is what Anthropic's own SDK deletes: the transcript, and the folder of the same name with what helpers said. Both move
  into Baton's folder (`deleted/`, readable by you only) and back to the same place if you put them back. After 30 days they are destroyed.
  What Claude Code keeps elsewhere, such as earlier states of edited files, goes with its own cleaning up.
- **Codex, OpenCode, Antigravity:** their own program is asked, by its official interface. That cannot be undone.
- **Copies go too:** files you had attached, and the full records of other conversations that only this session could read. What another
  session got from this one, in a hand-off or a merge, belongs to that one and stays until it is deleted.

A merged session is a hand-off of several. The same rules hold for each of them: an account that is kept apart gets nothing from a personal project, and of a
personal conversation only a written brief, never the conversation, its record, your note or the attached files. The text is made for one
account, and Baton refuses to send it to another.

## Pictures
What you ask for in the pink field, and the pictures, go between this Mac and your PC only, over your own SSH connection.

- **No agent hears of them.** They have a store of their own (`pictures/`, readable by you only) and never stand in the conversation. So hand-offs,
  summaries, merges and the search cannot contain them either.
- **An agent sees one only by your hand or your yes:** *Show it to …* puts it into your message, and for an agent that asks by itself a card appears
  for each picture. With that an agent in the cloud sends it to its maker. The same holds for a picture that lies in a project: its agents can
  open every file there. An account that is kept apart is offered neither.
- **A fence, not a wall:** Baton refuses commands and file views of agents that name the folder of the pictures. An agent with full access that goes
  looking on another way can read what you can read.
- **Nothing hidden:** ComfyUI is started so that it does not write your words into the file, and Baton keeps only the parts of a file that draw the
  picture. Photos lose what a camera has written into them before they are sent.
- **On the PC** Baton starts servers with your own scripts, ends only processes that it has started (known by number and start time), and deletes
  only its own files, in folders named `baton`. A small watch that ends with the server stops it if this Mac disappears.

## Videos

- **What is fetched** for *Make a 3b1b video* comes from GitHub (Python, by uv), PyPI, CTAN and Hugging Face, most of it in fixed versions, and the large models with
  their checksums. It goes into one folder of Baton's own, after you clicked, and runs nothing outside of it. Nothing is installed in the system.
- **Making a video sends nothing anywhere** except to the agent that makes it. The voice and the speech recognizer run on this Mac.
- The session that makes it can read in the folder of the conversation, and is told to change nothing there. Its level of permission is what you
  choose in the sheet. An account that is kept apart gets the essence of the conversation, as with a hand-off, and never the full record.
- A paired phone may begin a video and watch those of your sessions. It gets the film and its captions, and no other file of that folder.

## Agents that start agents
An agent can let others work for it, on any of your accounts. That gives it no more rights:

| | |
|---|---|
| **Level** | that of the lead, or a lower one if you have set that for the account, and never full access. A local model asks unless you have set something else. A lead that only plans gets agents that only read |
| **Agents that only read** | Claude and Codex work in a sandbox that cannot write there, whatever their level is. Where that of Codex cannot start (Ubuntu 24.04 as it comes), Codex does not review. When the lead is at *Auto*, Codex's own reviewer decides about a request to leave the sandbox, as it does for every session at that level; it can allow a harmless one. Otherwise you are asked |
| **Who may lead** | sessions that run in Baton on this Mac. None that works for another agent itself, no reviewer, no local model, and nobody when the switch in Settings is off. As many at a time as you have set, and 40 a day for each lead |
| **Accounts** | only those that need no yes in this folder. The rules for an account that is kept apart and for Fable 5.2 hold here too. No model that bills per token, and nothing from your reserve |
| **Folder** | the lead's own or one inside it; a link that leads out does not count |
| **Questions** | go to you. The lead is told only that its agent waits for you |
| **What they learn** | the task that the lead writes. The lead gets their answer. Nothing else of a conversation crosses |

Your *Stop* for the lead stops all of them.

## Connected accounts
Agents never get a login. They ask Baton, with a key that belongs to their session, opens nothing else, and ends with it.

| | |
|---|---|
| **Looking** | asks once per session, unless you choose *Freely* or *Always ask*. An agent with full access is asked about in any case |
| **Changing** | every change is shown completely, with the account, before it happens. What is too large for a card is refused. *Never* takes the tools away |
| **Google** | asks its own question before anything is sent, shared or deleted. Baton shows it to you and never answers it. This is believed of each tool only after it was seen; until then, and again if it ever fails to ask, Baton asks as well |
| **A yes for the whole session** | only for one tool and one way of using it, on one file, project or repository, or for something that others do not notice. Never for sending, sharing or deleting. *Details › Accounts* takes it back |
| **A changed rule** | counts at once: open cards about something that is no longer allowed go away |
| **Who** | your agents. One that is kept apart only where you allow it. Cross-check reviewers and agents on other machines never |
| **The phone** | may answer a card for this one time, also one about looking. It sees no list of connections and cannot change one |
| **Record** | what was looked at and changed, by which session, for 90 days |

**Logins** are in the macOS keychain ("Baton connection"), on Linux in the keyring of the desktop, and go only to the service they belong to, over HTTPS. Removing a connection
deletes the login and ends it at the service where that is possible. A new login replaces the old one only when it works. If a service
repeats a login in an error message, Baton blanks it out before anybody sees it. An address that contains a key is kept like a key. A
program that runs as you can ask the keychain for them, as it can for the logins of your agents. That includes an agent whose commands you
do not check, so give full access with care.

**Texts from outside can contain instructions for an agent.** Baton marks what comes from your accounts as data, but a model can still be
misled. What protects you are the questions before changes, and before the first look. Read a card before you allow it.

What a service says about its own tools, for example that one only looks, is believed. Connect only services you trust.

**Overleaf.** Git works in a copy of Baton's own, with Baton's settings and addresses only. The folder in `~/Overleaf` is plain files, so
nothing that an agent or a co-author puts there can redirect Git, run something, or hide a difference. A yes is bound to the exact content
of every file.

**Signing in** follows the MCP rules of July 2026: the service names its sign-in page, Baton checks that it is the same everywhere, sends a
proof that only this process has (PKCE), and takes the answer on this Mac only.

## Your ideas
What you write under Ideas are private thoughts. They lie in Baton's database, in its daily copies, and in the second folder for copies if
you have chosen one. To be sorted, a text goes to one model of an account of yours, without tools and without access to files.
(Antigravity and OpenCode cannot be kept from their tools beforehand. They are used only if you choose them, and Baton ends the question as
soon as they reach for one.) That model also sees the titles and categories of your entries, but not what stands in them. Only when you ask for an entry's *Model* line
anew does it get that one entry, without your notes and your own words. The company's
account is used for this only with your choice or your switch in Settings. A conversation about an idea goes only to the account
you talk with, and only that account writes the proposal.

A conversation about an idea may read your files, and with your switch in Settings also search the web and read the sites of your list without
asking. A page can try to talk an agent into passing on what it has read. So its commands have no network at all, also after a yes on a card
and for sites that you have allowed in Claude Code itself. They cannot open the folders of logins and Baton's own data either, where the other
ideas are. A page is only ever fetched, and only from a site of the list; one that leads elsewhere asks again. What remains is the address
that is asked for and the words that are searched for: they go to that site and to Anthropic's search. Therefore list only sites where nobody
but the publisher sees them, no pastebins, link shorteners, forms or pages that anybody can host. A phone cannot change the switch or the list.
All this holds for Claude. The other agents ask by their own rules.

Agents can add an idea (`save_idea`, ten an hour for each session); they have no tool to read them. Sessions of an account that is kept apart and
agents that work for another agent cannot add any. The agent of a project that you have made of several ideas can also tick off these ideas and
open them again (`idea_done`), by their number in its brief. It changes nothing else in them and reaches no other entry, and what you have put
away, deleted or given to another session stays as it is.

## Local models
Conversations with them stay on your machines. Only Baton keeps them, in its own folder (`local/`), and the daily copies do not contain
them. Baton talks to model servers on your own machines only: through SSH, or at private addresses, which are checked each time. Redirects
are not followed, a proxy is not used, and models that Ollama runs at its maker are not offered. A key for a server is in the macOS
keychain.

A small model makes mistakes, also dangerous ones, so the fence does not depend on it:

| level | what holds |
|---|---|
| Plan, and every cross-check | no tool that changes something. Reviewers may run commands, in a sandbox that cannot write |
| Ask, Edits | every command is shown first. At *Edits* files in the folder change freely |
| Auto | commands run in a macOS sandbox: they write only in the folder and in a temporary one, and have no network. If one needs more, you are asked. On Linux they write only in the temporary one |
| Full | no questions and no sandbox |

Changing something outside the folder, or in places that other programs run (`.git`, `.claude`, `.vscode`, shell settings, and a file named
`HEAD`, which makes a folder a repository for Git), is asked about below *Full*. Git's history is closed to sandboxed commands, so you can
undo what a model breaks. The places of logins (`~/.ssh`, the profiles of your agents and of the common browsers, keychains, Baton's own
data) are closed to its file tools at every level, and to sandboxed commands. These get no terminal but one of their own, so not the ones
you have open. A command you allow yourself runs without the sandbox. *Always in this session* means the command as you saw it: given
outside *Auto*, it does not lift the sandbox at *Auto*, and the files that the command uses may have changed since.

A file is replaced only when the model has seen all of it, and changed only when nothing of it gets lost: one that is not in UTF-8 is
refused. The instructions of a project (`AGENTS.md`, `CLAUDE.md`) are read only from ordinary files inside the project.

Two limits of the sandbox are known. A command can prepare a folder with a `.git` or `.vscode` of its own in the temporary folder and then move
it into the project. And a process that puts itself into a session of its own goes on after the turn, still in the sandbox.

## On other machines
Baton uses your SSH aliases and keys and never asks for a password. Unknown host keys are refused. The cluster is reached only through
the connection you open yourself. *Log in* shows a terminal on the Mac — or a dedicated login-only prompt on a paired phone that may act —
in which `ssh` asks for the one-time code and your password. What you type goes to `ssh` on the Mac only (never a shell). It is never shown,
not even when you type before `ssh` asks, and neither written down nor logged. The prompt ends as soon as the connection stands, or if the
phone closes or disconnects.

Baton itself only reads there. Something changes only when you open a terminal or a screen, cancel a job, which asks first, or let Claude work
on that machine.

`sealed-runs` and `embargo` are closed: folders, files, links that lead there, job output and cancelling. The check runs on the machine, so
nothing of it is even sent. It goes by names: an output file whose name does not say what it belongs to, such as `slurm-<id>.out`, is not
recognised.

**Claude on another machine** has the rights that your user has there.

- Installing and signing in happen in a terminal, by your hand. Baton does neither, and sees no login. Before each start it compares the
  account there with the one on this Mac, by a fingerprint that is never stored. Another account is refused, so that personal and company
  work do not mix. Variables with keys are removed there as well.
- The first time in a folder Baton asks whether you trust it.
- **On the cluster** the level is never above *Ask*, whichever button is pressed. The machine looks through the folder first. One that holds
  closed results or a link to them is refused, and so is one that is too large to be looked through. Every step that names them is stopped
  before it runs, and Claude Code itself is told not to read them. Only the session with the research lease may submit or cancel jobs.
- Such a session gets none of your connected accounts and starts no agents. What you attach lies in `~/.baton-files` there. The conversation
  is stored there by Claude Code, and Baton keeps a copy on this Mac.

**The research lease** is a rule that agents are held to, not a wall. Claude and local models are stopped before a command that submits,
cancels or changes jobs. The other agents are not asked by Baton before each command; if they ask you, the card says so. A script that does
it under another name is not recognised.

## What macOS allows
Agents run with the permissions that macOS gives to Baton. It asks for Desktop, Documents, Downloads, other disks and the data of other apps
one by one, and remembers the answer for Baton's signature. `scripts/sign.sh` therefore signs every build with the same key. It is made on
this Mac, only for this, and lies next to Baton's data (`signing/`). A program that runs as you could use it to pass for Baton.

*Full Disk Access* ends the questions about files. It then holds for every agent in Baton, and includes mail, messages and the data of all
apps. Only you can switch it on, in System Settings. Baton shows where, and whether it is on.

## What Baton never does
It deletes and changes no conversation of your agents by itself.

It reads no login of your agents, and no Keychain item that is not its own. It sends nothing anywhere except to the agents you use, to the
accounts you have connected, to your own machines and phones, and encrypted notices to Apple's push service. It has no telemetry.

A Baton from a release reads one small file at GitHub once a day, to see whether there is a newer version; GitHub sees your address then, as with every page.
*Settings › Data* switches that off. A new version is loaded only when you say so, and put in place only if it is exactly the file that the release names.
That protects against a damaged download, not against somebody who has taken over the account that publishes Baton. A Baton that you have built
yourself asks nothing.

*Report a Problem* (on Linux at the end of *Settings*) sends nothing by itself. It shows you a text without names, folders, addresses or contents, which you can copy or take to a form.
