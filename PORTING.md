# Bringing Baton to another system or another person

For the agent that does it, and the person it works for. Baton was built for one Mac and its owner's habits. Nobody has ported it. This page
says what was found out, so that you do not have to.

Read this, then `docs/ARCHITECTURE.md`. `AGENTS.md` holds the rules of the original; where they speak of "the owner", that is now your person.

## Ask first

Do not guess these. They decide most of the work.

1. Which distribution, desktop (X11 or Wayland), processor and graphics card?
2. Is a browser tab enough, or should Baton have a window of its own?
3. Which agents are installed and signed in? Which of them bill per token?
4. Which model may do Baton's small jobs (summaries, history, sorting ideas), and what may that cost in a day?
5. A phone? iPhone or Android? Is Tailscale in use?
6. Other machines, a Slurm cluster, local models, Overleaf, Google?
7. Is one of the accounts a company's or an institution's? Then ask whether to keep it apart. Since 4.1.0 that is a switch, and it is off.

Leave out what nobody needs. Most parts do nothing until they are set up.

## Stay able to update

The original changes almost daily, as new commits on `main`. So:

- Keep it as a remote (`upstream`) and merge from it now and then. Do not copy files out of it.
- **Put your system's version beside the Mac's and keep edits in existing files small:** one new file, for example `core/os/linux.ts`, and one
  line where the Mac's program is called. Do not rename, reformat or tidy up; every such line can be a conflict next week.
- Accounts and machines need no code. `accounts.json` and `machines.json` in the data folder change or add them (user guide, *Adding
  another agent*; fields in `core/types.ts` and `core/machines/types.ts`). `"enabled": false` turns an account off.
- After each merge: `bun x tsc -p .` and `scripts/test.sh`. Then look for new Mac programs:
  `git diff ORIG_HEAD HEAD -- core scripts | grep -E '^\+.*(/usr/bin/|/usr/sbin/|osascript|/bin/zsh|Library/)'`

## Coming from 3.3.0

What a port that exists has to know before it merges 4.2.0:

- **The interface was made anew.** `ui/styles.css` is gone; the sheets are in `ui/styles/`, and `scripts/build-ui.sh` joins them in a fixed
  order. Changes of your own to the old sheet have to be made again. `docs/DESIGN.md` says what to use.
- **The interface does not load** until the name of the computer is sorted out: the first row of the table below.
- **Three parts of the Swift shell are new** (menu bar panel, quick entry, *Keep in view*), and so is a second Mac that holds the sessions.
  All of it may be left out.
- **A company's account is no longer kept apart by itself.** Look at *Settings › Safety* after the merge.
- New, without anything of the Mac in it: the line of time (`core/day.ts`, `stretches.ts`, `lanes.ts`), saved web sites that ideas may look
  things up on (`core/sites.ts`), and the data behind the menu bar (`core/glance.ts`).
- Baton's own updates (`core/updates.ts`) ask `/bin/ps` and `/usr/sbin/lsof`, and look for an app bundle. Without the Mac's app they may be left out.

## What already works on Linux

Tried with **3.3.0** on 26 December 2026 on Ubuntu 22.04 (x86_64), with the source unchanged and scripted agents: the core compiles
(`bun build --compile --target=bun-linux-x64 core/main.ts`), starts and serves the interface. **The Swift window is not needed.** The
interface notices that it is missing (`isNative` in `ui/store.ts`).

Of the tests that could run there, about 22 of 735 failed because of the system. Another 82 were skipped, because they drive the interface
through the Mac's window (`tests/webkit.ts`).

**4.2.0 has not been run on Linux.** Its core still cross-compiles. By reading 4.1.0, and by running it on a Mac with the program's path pointed
at nothing, one new fault is known: without `/usr/sbin/scutil` the first request of the interface fails. Set `BATON_HOST_NAME`, or catch the
error in `macName()` (`core/standby.ts`).

**Not tried:** a real browser on Linux, real agents, the phone, a desktop session, ARM.

To see it: take the icon step out of `scripts/build-ui.sh` (the lines with `swiftc` and `dist/icon`; the phone needs its icons as finished PNGs),
then `BATON_HOST_NAME=$(hostname) scripts/dev.sh`. It prints an address for the browser and uses a data folder of its own.
`scripts/demo.sh` shows a synthetic world without any account.

**Git 2.38 or newer is required** for separate copies and Overleaf. Ubuntu 22.04 has 2.34, and then about 40 more tests fail.

## Tied to the Mac

In the order in which it gets in the way:

| What | Where | On Linux as it is | Direction |
|---|---|---|---|
| Name of the computer | `macName()` in `core/standby.ts` | The call throws, and the interface does not load | `BATON_HOST_NAME` works; `hostname()` is better |
| Icons | `scripts/build-ui.sh` | Stops the build | Finished PNGs |
| Finding the agents | `loadLoginPath()` in `core/util.ts` | Asks `/bin/zsh`. Without it, only a fixed list of folders: agents from npm, nvm or bun count as not installed | `$SHELL` |
| Data folder | `DATA` in `core/util.ts`, `scripts/busy.ts` | `~/Library/Application Support/Baton` | `BATON_DATA` works; XDG is better |
| Terminals | `core/pty.ts`, `terminal()` in `core/api.ts` | `/bin/zsh`, Terminal.app | `$SHELL`, the person's terminal |
| Opening files and pages | `core/api.ts`, `connections/connect.ts`, `machines/index.ts` | `/usr/bin/open`. `safePath()` refuses `/tmp`, `/mnt` and `/media` | `xdg-open` |
| Notices | `core/server.ts`, `notify-cli.ts` | `osascript`, so none | `notify-send` |
| Own computer | `KNOWN` in `core/machines/index.ts`; `mac()` in `core/systems.ts` | "Failed", and false alarms for memory and disk | The kind `linux` exists in `machines/probe.ts` |
| Shortcuts | `ui/main.tsx`, `Ideas.tsx`, `Pending.tsx`, `Sidebar.tsx` | ⌘ only, the Super key | Ctrl |
| Logins of connected accounts | `core/connections/secrets.ts` | macOS Keychain, so none can be kept | libsecret |
| Sandbox of local agents | `core/local/exec.ts`, `sandbox.ts` | `sandbox-exec` and `libSystem`. Commands at *Auto* fail | bubblewrap; `/proc` |
| Phone | `core/tailnet.ts` | Does not look for Tailscale in `/usr/bin`; lists only iPhones and iPads | A path, Android |
| Is somebody there? | `atMac()` in `core/away.ts` | Always yes | logind |
| Staying awake, sleep | `caffeinate` in `core/hub.ts`, `core/sleep.ts` | Nothing happens; a line in the log every 20 s while agents work | `systemd-inhibit`, logind |
| Output of background commands | `/private/tmp` in `core/hub.ts`, `private.ts` | Not found | `/tmp` |
| Small pictures | `sips` in `core/pictures/index.ts` | Not made | ImageMagick or the like |
| Window, start at login, install | `shell/`, `scripts/build.sh`, `sign.sh`, `install.sh`, `locked()` in `core/updates.ts` | Missing; the lock uses `O_EXLOCK` | `flock`; a `.desktop` file and a systemd user service. Without a client the core ends by itself; `BATON_KEEP=1` keeps it |
| Menu bar, quick entry, *Keep in view* | `shell/panel.swift`, `shell/inview.swift`; data from `core/glance.ts` | Missing | A tray icon, if wanted |
| Load of this computer | `self()` in `core/machines/use.ts` | Asks `vm_stat`, so no figure for memory | `/proc/meminfo` |
| A second machine that holds the sessions | `scripts/host-daemon.sh`, `move.sh`, `core/host-cli.ts`, `--host` in `shell/main.swift`, `docs/MAC_MINI_SETUP.md` | Written for two Macs, with `launchd` | Leave it out, or a systemd user service |

Some tests fail only because of the Mac's `sed -i ''`, its file names without case, or the order of variables. Say which ones you leave.

## Without Claude

Sessions, hand-offs, cross-checks, merging, schedules, and connections work with other agents, sorting ideas with Codex. These ask Claude only:

- **Summary**: `pickAccount()` and `eligible()` in `core/recap.ts`
- **History and Suggestions**: `pickPersonalClaude()` in `core/history.ts`, used by `core/suggest.ts`; the models in `core/types.ts` and `ui/History.tsx`
- **Agents on other machines**: `core/machines/agents.ts`. That is real work, not a switch

The first two are easy: `once()` in `core/oneshot.ts` asks any agent the same way, so only the choice of the account has to change. Codex is the
safe choice. Agents over ACP (Antigravity, OpenCode) cannot have their tools taken away beforehand, and what they read may come from anywhere;
`choose()` in `core/ideas.ts` leaves them out for that reason.

## Paying per token

The original has subscriptions only, and treats money per token as an accident. If cheap API models are your person's everyday choice, this is the
largest difference:

- `agentEnv()` in `core/util.ts` takes API keys out of every agent's environment. A key that is stored in OpenCode itself should still work; try it.
- `metered` in `core/config.ts` says which models cost money. They ask for a yes each time, or *Settings* allows them.
- Even then they are refused by `isMetered` and `unwatched` for ideas, summaries and history, the phone, repeating schedules, agents of agents, and
  going on after a limit.

There is no spending limit behind these gates. **Whoever opens one should put a daily budget in its place**, and ask before anything that
runs by itself may spend.

Capacity: Codex says itself what is left. Most figures of Claude and all of Antigravity come from outside (`core/quota.ts`): from AI Quota Bar, a Mac app,
and for Antigravity from a script that is not part of this repository.

## Only the owner's taste

Change freely: the accounts and their colours, the reserve of 20 % on Codex, `ONLY` (a model that only one account includes), the rule for a
company's account (`seat` in `core/config.ts`), going on by itself after a
limit, the monitors in `core/systems.ts`, the research lease in `core/lease.ts` (does nothing without its folder), the closed folder names, the
models and workflows in `core/pictures/` and `core/local/servers.ts`, and that ideas prefer Claude.

## Do not trade these away

They look like obstacles in a port, and are the reason why one can leave Baton alone:

- **No logins in plain files.** `BATON_SECRETS` writes one, and is for tests. Without a keyring, leave connections off.
- **No commands of local agents without a sandbox.** Until there is one, *Auto* has to ask.
- **Nothing is approved without the person,** and phones get only what `core/remote.ts` lists.
- **The core listens on 127.0.0.1 only.** The way in from outside is Tailscale and a paired device.
- **Never write into the agents' own files,** except the two cases that `AGENTS.md` names.

## A good order

1. The questions above. 2. Core and interface in a browser, with `scripts/demo.sh`. 3. Finding the agents, terminals, notices, opening files.
4. One real session with each agent. 5. Accounts, costs and small jobs. 6. Only then the rest, and only what is wanted.
