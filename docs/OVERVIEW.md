# What Baton can do

| A session | An agent wants to send a mail | Machines | On the phone |
|---|---|---|---|
| ![Session](images/session.png) | ![Mail](images/mail.png) | ![Machines](images/machines.png) | ![Phone](images/phone.png) |

*The pictures show a synthetic world: scripted agents, accounts and machines. Only the card "This Mac" is real.*

Most of this does nothing until you set it up.

| | |
|---|---|
| **Watch** | All sessions of all your agents in one list with their live state, also those that run in a terminal, with the commands and timers inside them |
| **Drive** | Start, continue, steer, stop and branch sessions; approve commands and edits with the diff in view; change model, effort and permission level while an agent runs; go back to an earlier message in a copy |
| **Coordinate** | Hand work to another agent. Have a result checked by another model family. Send one request to several agents, compare the answers and combine them. Let an agent start others for parts of its task, each in a separate copy if you like |
| **Explain** | *Make a 3b1b video*: a conversation, or one answer in it, becomes a short animated film in the style of 3Blue1Brown, with formulas, curves from your data and a narrator. You approve the storyboard, another agent checks the facts, and the voice runs on your computer |
| **Keep order** | Folders you drag sessions into, an archive, a bin, and several sessions merged into one that goes on with all of them |
| **Schedule** | Send a message at a time, when an account's capacity resets, or after another session ends; once or on the days you choose |
| **Look back** | The last hours of all agents on one line of time: who worked when, and what stood waiting for you. Full-text search, a summary of a session at a button, a history of what was done, suggestions of what to go on with; tokens and API-equivalent cost by day, project and model |
| **At a glance** | A panel in the menu bar, a field above every other app, and sessions you keep in view while you work elsewhere |
| **Ideas** | Pour out what is on your mind. A model sorts it, you talk it over, and what is ready becomes a project |
| **Capacity** | What is left of each of your subscriptions, when it resets, and which one to use first. Long conversations are shortened while that is cheap |
| **Connections** | Gmail, Calendar, Drive, Docs, Sheets, GitHub, Overleaf, Notion and any other MCP server: connected once, usable by every agent. You see every change before it happens |
| **Local models** | Agents on Ollama, LM Studio and similar servers, in a sandbox; nothing leaves your machines |
| **Pictures** | Made and changed by ComfyUI on a PC of your own, from any session. No agent sees them unless you show one |
| **Private** | Sessions that leave nothing behind |
| **Machines** | Load, disks, graphics, Slurm jobs with their output, files, terminals and screens of other computers over SSH. Claude can work on them |
| **Phone** | Follow, answer, start and stop from an iPhone, with notifications |
| **Another Mac** | Sessions, agents and files on a Mac that is always on, shown in this one's window ([setup](MAC_MINI_SETUP.md)) |

## What it takes care of

- **Nothing is approved without the person.** Nothing is sent, shared or deleted in a connected account without a yes, also not by an
  agent with full access.
- **Logins stay where they belong.** Each agent keeps its own, and Baton never reads one. Logins of connected accounts are in the macOS
  keychain, on Linux in the keyring; agents never see them.
- **No paid surprises.** An API key reaches an agent only if you switch that on for it, and nothing starts such an agent by itself. A turn that starts to
  use paid overage is stopped.
- **Reviewers cannot write.** Claude's commands run in a sandbox, on Linux behind a fence of the kernel. Codex uses its read-only sandbox, and does not
  review where that cannot start: Ubuntu 24.04 needs one setting for it first ([how](LINUX.md)). Antigravity has no such mode and asks before
  every change.
- **A company's account can be kept apart.** One switch in *Settings › Safety* limits it to certain folders, and no raw personal
  conversation is copied into it then. **The switch is off until you use it:** until then the account works like your others.
- **Closed folders stay closed.** Marked names (in the example setup `sealed-runs` and `embargo`) are refused on the remote machine
  itself, also behind links.
- **The phone gets nothing by default.** Every call it may make is on a list, and it needs the same Tailscale account and a pairing code.
  Another Mac that you pair, with a code of its own, may do everything.
- **No telemetry.** A Baton that you have installed from a release asks GitHub once a day whether there is a newer one. You can switch that off in
  *Settings › Data*.

## What it cannot do

- The Mac has to be awake for the phone to reach it. A second Mac that is always on can hold the sessions instead; this has been tried
  with a pretend one only.
- A session in a terminal can be followed, branched or taken over, but not typed into.
- On other machines only Claude can work. The other agents run where Baton runs.
- Linux is new (30 December 2026). [What was tried there](LINUX.md), and what is missing.
- Apple does not know the maker of Baton, so macOS stops an app that was loaded with a browser. The line in the [README](../README.md) avoids that.

## How it is built

- **Core** in TypeScript on Bun: one process that knows the state of everything. Agents are reached only through their official
  interfaces (stream-json, app-server, Agent Client Protocol), so there is no scraping of terminals.
- **Interface** in Preact. The Mac window, a browser and the phone load the same bundle.
- **Shell** in Swift: window, menus, menu bar panel, global shortcuts, notifications. On Linux a smaller one in Python, with GTK and WebKitGTK.
- **Tests** run against scripted agents, a scripted cluster, scripted web services and a synthetic home folder. No model, network or real
  account is needed.

[ARCHITECTURE.md](ARCHITECTURE.md) explains the design, and [DESIGN.md](DESIGN.md) how it looks and moves. I built Baton with AI coding agents, for my own
work with them. [AGENTS.md](../AGENTS.md) holds the rules they had to follow and the lessons that cost time.
