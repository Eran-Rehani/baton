# Moving Baton to a Mac that is always on

For the agent that hears "I got a Mac mini, let's move the server there". Afterwards the sessions, agents and files live on the mini. The
MacBook shows them in the same window, at home and away, and can be closed while they work. If the mini cannot be reached, the MacBook works
alone.

Settled with the owner on 26 Dec 2026: the mini is reached from anywhere, through Tailscale; the files live on the mini, and what is opened on
the MacBook is fetched; when the mini is out of reach it is enough to begin something new on the MacBook.

**Tested** with a pretend mini, the real app and a real copy between two home folders (`tests/native-mac.ts`, `mac`, `host` and `move.test.ts`).
**Not tested**, because there was no mini: the real Tailscale between two Macs, real sign-ins there, and a real power cut. Look at these first.

## Rules
- The owner does by hand: signing in anywhere, passwords, macOS permissions, private keys, and switching on Tailscale Serve (step 4). Ask for
  each when it is its turn, all of one step at once.
- The user name on the mini has to be the same. Paths stand in conversations, rules, settings and the research lease.
- Nothing is deleted on the MacBook. It stays a complete Baton for when the mini is out of reach.
- The copy takes all of `~/workspace` as files, the closed study folders too. Nobody reads them for that. Say so to the owner before.

## 1. The mini, by the owner
Give the owner this list. It needs a screen, a keyboard and a mouse once.

1. Set it up with the same user name, connected by cable if possible.
2. System Settings › General › Sharing: **Remote Login** and **Screen Sharing** on.
3. Decide about *After a power cut* (below), then in Terminal: `sudo pmset -a sleep 0 autorestart 1`
4. Install **Tailscale** and sign in to the same account as on the MacBook.
5. Install **Google Drive** and sign in.
6. On the MacBook: `ssh-copy-id <mini>` once, so that the agent gets in without a password. The name goes into `~/.ssh/config`.

## 2. The tools and the first copy, by the agent
```sh
cd ~/workspace/projects/baton
scripts/move.sh check <mini>       # what is missing; run it after every step
scripts/move.sh copy <mini> --try  # how much it is
scripts/move.sh copy <mini>        # can be stopped and run again; take the cable for the first time
```
Install on the mini through SSH what `check` names: Command Line Tools, Homebrew, Bun, Git, Claude Code, Codex, Antigravity, OpenCode, AI Quota
Bar. `node_modules` of `~/.config/opencode` are not copied; install them there. Then build Baton there:
```sh
ssh <mini> 'zsh -ilc "cd ~/workspace/projects/baton && scripts/build.sh && scripts/install.sh --no-open"'
```
The build makes a signing key of its own there. That is right: the permissions of macOS belong to each Mac.

## 3. Signing in, by the owner
Through Screen Sharing, before Baton starts there: an account counts from the first start after its sign-in.

- `claude` · `CLAUDE_CONFIG_DIR=~/.claude-secondary claude` · `CLAUDE_CONFIG_DIR=~/.claude-work claude`, each with its own account
- `codex`, `agy`, `opencode`
- Full Disk Access for `~/Applications/Baton.app` in System Settings › Privacy & Security
- Private SSH keys for the cluster, the PC and GitHub: a new key on the mini is better than a copy. The settings and known hosts are there.

`scripts/move.sh check <mini>` should now find nothing missing.

## 4. The move itself
Choose a moment when no agent works (`bun scripts/busy.ts`). The session that does this may go on: it ends on the MacBook.

```sh
scripts/move.sh copy <mini>        # what has changed since
scripts/move.sh data <mini>        # pins, folders, notes, schedules, ideas, pictures
ssh <mini> 'cd ~/workspace/projects/baton && scripts/host-daemon.sh install --name "Mac mini"'
```
From here to the pairing both Macs know the same schedules, so go on at once. **Ask the owner**: *"May I switch on the access to the mini in your
Tailscale network?"* Only after a yes:
```sh
ssh <mini> '~/Applications/Baton.app/Contents/MacOS/baton-core pair-mac --enable'
```
It prints an address and a code for five minutes. If it prints a link, the owner has to allow Serve or HTTPS there first. On the MacBook, the
owner enters both under **Settings › Devices › Another Mac**. The window changes to the mini.

From the pairing on, the MacBook leaves to the mini what would happen twice: schedules from before, the phone's door and the second backup.

## 5. What else moves
- **iPhone**: pair it again, Settings › Devices › iPhone, now in the window that shows the mini. Delete the old Baton from the home screen.
- **Connected accounts**: sign in again under Connections. The browser opens on the MacBook, the login stays on the mini.
- **Second backup**: Settings › Data › Backup shows whether the Drive folder is found on the mini.
- **Cluster**: log in once from Machines. The connection then belongs to the mini and survives closing the MacBook.
- **Background jobs**: `io.owner.cluster-keepalive` (with the EMBARGO watcher), `io.owner.agent-quota` and `io.github.muzzybear54.aiquotabar` go to the mini's
  `~/Library/LaunchAgents`. Start them there, then stop them here with `launchctl bootout gui/$(id -u)/<name>` and put the files aside.
  `io.owner.keep-awake` is not needed on either. Never let the watcher run on both.
- **Notes for agents**: `automation/cluster/RESOURCES.md` calls the MacBook "this machine". Propose the change to the owner.

## 6. Look at it together
1. Click a PDF in a conversation: it opens in Preview on the MacBook.
2. Start something longer, close the lid, take the MacBook out of the house, open it: the window reconnects by itself, and the work went on.
3. Try it over the phone's hotspot. If it is slow, `tailscale ping <mini>` says whether the way is direct or over a relay.
4. *Work on this Mac* at the foot of the side bar, begin something, and go back.
5. Restart the mini. It should be back without anybody touching it, or as agreed below.

## After a power cut
Baton, the keychain and Tailscale's app need the user to be logged in on the mini. There are two ways, and the owner chooses:

| | FileVault off, automatic login | FileVault on |
|---|---|---|
| after a power cut | back by itself | waits until somebody unlocks it |
| if the mini is stolen | its files can be read | they cannot |

With FileVault on, macOS 26 can be unlocked over SSH with the password (`man apple_ssh_and_filevault`), then logged in through Screen Sharing.
Tailscale's app does not run before that, so this works at home only, unless another machine there is reachable. Automatic login cannot be
switched on while FileVault is on.

## Day to day
- **A new version**: `scripts/build.sh && scripts/install.sh --when-free` on the mini. The window on the MacBook loads it by itself. Only when
  `shell/main.swift` has changed, the MacBook needs it as well: there `git pull <mini>:workspace/projects/baton main`, build and install.
- **State**: `scripts/host-daemon.sh status` on the mini; its log is `~/Library/Application Support/Baton/logs/`.
- **Work begun on the MacBook alone** stays there: *Work on this Mac* shows it again. Files reach the mini as with any two computers, through Git
  or Drive. `move.sh` refuses to run after the pairing, because the mini has the newer files.
- **Back to one Mac**: Settings › Devices › Another Mac › Forget on the MacBook, then `scripts/host-daemon.sh uninstall` on the mini. Schedules from before
  run on the MacBook again; delete them on the mini, or they run twice.
