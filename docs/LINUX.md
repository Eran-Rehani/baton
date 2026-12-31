# Baton on Linux

## On Linux: install and update

For Ubuntu 22.04 and newer, on Intel, AMD and ARM. With a finished package:

```sh
sudo apt install ./baton_*.deb
```

From the source, with Git and [Bun](https://bun.sh); it builds that package for this computer and installs it:

```sh
scripts/linux/install.sh
```

An update is the same again (from the source: `git pull` before it). It may be installed while agents work: they finish with the old version, and the
new one begins when you open Baton while nobody works. `sudo apt remove baton` removes it. Your data stays in `~/.local/share/baton`, and nothing is
ever changed in the folders of your agents.

Install the agents themselves as their makers say, and sign in once in a terminal, for example with `claude` or `codex`. Baton finds them in the PATH of
your shell, also those of npm, nvm and Bun. After installing one, open Baton again.

## On Linux: what is different

- **The window.** Closing it leaves Baton as an icon in the top bar. Without such a place on your desktop, only the part without a window goes on, for as
  long as agents work or something is planned.
- **Shortcuts** use Ctrl where a Mac has ⌘. `Ctrl+/` lists them. `F9` shows or hides the sessions, `Ctrl+PgUp` and `Ctrl+PgDn` go through them, `Alt+↑` and
  `Alt+↓` through your requests, `Alt+←` goes back.
- **From every program.** *Settings › Appearance* can enter two shortcuts into GNOME: `Ctrl+Alt+Space` for a field that starts a session or keeps an idea,
  `Ctrl+Alt+B` for the window. On another desktop enter the commands `baton --quick` and `baton --toggle` yourself.
- **Logins of connected accounts** are in the keyring of your desktop (GNOME Keyring or KWallet). Without one nothing can be connected.
- **Agents that only read** (reviewers, and conversations about ideas) are held by the kernel: their commands change nothing and have no network. Claude
  Code's own sandbox, which Ubuntu does not let start, is not needed for it. Nothing has to be set up.
- **Local models at *Auto*.** Commands that only read run without a question. One that writes asks, because Linux cannot keep it from places like
  `.git/hooks`. The tools for files work as on a Mac.
- **Videos** are in `~/Videos/Baton`. What they need from the system: `sudo apt install texlive-latex-extra texlive-fonts-recommended lmodern dvisvgm ffmpeg
  build-essential pkg-config libcairo2-dev libpango1.0-dev python3-venv curl`. The sheet says which of them are missing. This part is new and was tried on a Mac only.
- **Not there:** panels above other programs (*Keep in view*), bringing the terminal of a session to the front, and leading a second computer from this window.

In a terminal, `baton core notify --title "Done"` tells you something from a script, on the screen and on your phone.

## On Linux: the phone

The phone reaches Baton through [Tailscale](https://tailscale.com/download/linux). Its service belongs to the system, so allow yourself to give it
orders, once: `sudo tailscale set --operator=$USER`. The rest is in *Settings › Devices*. The computer has to be awake.

## On Linux: when something is wrong

- **The window stays empty**, mostly with NVIDIA: `baton --safe-graphics`.
- **An agent is "not installed"**: does `which claude` find it in a new terminal? Then open Baton again.
- **Commands of Codex fail** with `bwrap: … Operation not permitted`, on Ubuntu 24.04 only: 22.04 does not need this, and from 25.10 on Ubuntu brings
  the file itself, so that the second command ends with "No such file". Codex brings a sandbox of its own, and Ubuntu lets only programs
  start one that it knows. OpenAI's way, once; AppArmor stays switched on. Until then Codex does not review, because nothing would keep it from writing.

  ```sh
  sudo apt update
  sudo apt install bubblewrap apparmor-profiles
  sudo install -m 0644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
  sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
  ```

- **Separate copies and Overleaf are refused**: they need Git 2.38. Ubuntu 22.04 has 2.34; `sudo add-apt-repository ppa:git-core/ppa` brings a newer one.
- **The log** is in `~/.local/share/baton/logs/core.log`.
