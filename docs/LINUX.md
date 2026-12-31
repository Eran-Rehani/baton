# Baton on Linux

## On Linux: install and update

For Ubuntu 22.04 and newer, Debian, Arch, Fedora, openSUSE and other distributions with glibc, on Intel, AMD and ARM. Alpine and other systems with
musl cannot run it. Baton's window needs Python 3.10, GTK 3, WebKitGTK 4.1 and libsoup 3.

One line does all of it. It knows your distribution, compares what it loads with the checksum of the release, and brings Baton up to date later:

```sh
curl -fsSL https://raw.githubusercontent.com/MuzzyBear54/baton/main/install.sh | bash
```

The rest of this chapter is for those who want to do it by hand, with a file from the [releases](https://github.com/MuzzyBear54/baton/releases).

### Ubuntu and Debian

With a finished package:

```sh
sudo apt install ./baton_*.deb
```

### Arch, Fedora, openSUSE and others

With a finished archive (`x64` for Intel and AMD, `arm64` for ARM):

```sh
tar -xzf baton-*-linux-x64.tar.gz
baton/install
```

It installs Baton for you alone, without root: the program in `~/.local/lib/baton`, `baton` in `~/.local/bin`, the entry and the icons in
`~/.local/share`. It never runs `sudo`. When something is missing it names it and gives you the one command that brings it, for example:

| Distribution | What the window and the core need |
|---|---|
| Arch and relatives | `sudo pacman -S --needed python python-gobject gtk3 webkit2gtk-4.1 libsoup3 libsecret libnotify git xdg-utils` |
| Fedora and relatives | `sudo dnf install python3 python3-gobject gtk3 webkit2gtk4.1 libsoup3 libsecret libnotify git xdg-utils` |
| openSUSE | `sudo zypper install python3 python3-gobject typelib-1_0-Gtk-3_0 typelib-1_0-WebKit2-4_1 typelib-1_0-Soup-3_0 libsecret-tools libnotify-tools git xdg-utils glib2-tools` |

`baton/install --check` only looks. When pacman says that it cannot find a package, update first: `sudo pacman -Syu`. On another distribution install
the same parts with its package manager.

On Arch there is also a `PKGBUILD`, which installs Baton for the whole computer. It lies beside each release; `makepkg -si` in its folder installs it. It is not in
the AUR. If you build the two archives yourself, `bun scripts/linux/pkgbuild.ts` writes one with their checksums into `dist/linux/arch/`.

### From the source

With Git and [Bun](https://bun.sh) (its installer needs `curl` and `unzip`):

```sh
scripts/linux/install.sh
```

With apt it builds the package and installs it. Elsewhere it builds the archive and runs `baton/install` from it.

### Update and removal

A Baton from a release says when there is a newer one. If it is installed for you alone, *Update* does it; for a package it shows the command. By hand an update
is the same again (from the source: `git pull` before it). It may be installed while agents work: they finish with the old version, and the
new one begins when you open Baton while nobody works.

To remove it: `sudo apt remove baton`, `sudo pacman -R baton-bin`, or for an installation of your own `~/.local/lib/baton/install --remove`. Your data
stays in `~/.local/share/baton`, and nothing is ever changed in the folders of your agents. Baton does not install for one person beside a package of
the system.

### What was tried

On 31 Dec 2026, in virtual machines and containers, never on a real computer with a real desktop:

| System | Processor and kernel | What |
|---|---|---|
| Fedora 45, SELinux on | ARM, 7.2.11 | install from the archive, the window on a screen that nobody sees, the tests of the fence |
| Arch Linux ARM | ARM, the same kernel, in a container | the same, and the PKGBUILD with `makepkg`, `namcap` and `pacman -U` |
| openSUSE Tumbleweed | ARM, the same kernel, in a container | install, the window, the tests of the fence |
| Arch Linux and openSUSE Tumbleweed | Intel and AMD, emulated | install only: the window and the fence do not work under this emulator |

**Not tried:** Manjaro, EndeavourOS, RHEL and its relatives, openSUSE Leap, systems that cannot be changed (Silverblue, SteamOS), KDE and other
desktops, NVIDIA, and these distributions on a real Intel or AMD computer. On a minimal system without any font the window shows no text; any
desktop has fonts.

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
- **Agents that only read** (reviewers, and conversations about ideas) are held by the kernel: their commands change nothing and have no network. This
  needs Linux 6.2 or newer. Claude Code's own sandbox, which Ubuntu does not let start, is not needed for it. Nothing has to be set up.
- **Local models at *Auto*.** Commands that only read run without a question. One that writes asks, because Linux cannot keep it from places like
  `.git/hooks`. The tools for files work as on a Mac.
- **Videos** are in `~/Videos/Baton`. What they need from the system: `sudo apt install texlive-latex-extra texlive-fonts-recommended lmodern dvisvgm ffmpeg
  build-essential pkg-config libcairo2-dev libpango1.0-dev python3-venv curl`. The sheet says which of them are missing, with the commands of Ubuntu;
  elsewhere install the same parts. This part is new and was tried on a Mac only.
- **Not there:** panels above other programs (*Keep in view*), bringing the terminal of a session to the front, and leading a second computer from this window.

In a terminal, `baton core notify --title "Done"` tells you something from a script, on the screen and on your phone.

## On Linux: the phone

The phone reaches Baton through [Tailscale](https://tailscale.com/download/linux). Its service belongs to the system, so allow yourself to give it
orders, once: `sudo tailscale set --operator=$USER`. The rest is in *Settings › Devices*. The computer has to be awake.

## On Linux: when something is wrong

- **The window stays empty**, mostly with NVIDIA: `baton --safe-graphics`. With NVIDIA's driver Baton already turns off the part of WebKit that most
  often causes it (`WEBKIT_DISABLE_DMABUF_RENDERER=1`).
- **An agent is "not installed"**: does `which claude` find it in a new terminal? Then open Baton again.
- **Commands of Codex fail** with `bwrap: … Operation not permitted`, on Ubuntu 24.04 only: 22.04 does not need this, and from 25.10 on Ubuntu brings
  the file itself, so that the second command ends with "No such file". This is Ubuntu's AppArmor; on Fedora bubblewrap starts as it is. Codex brings a sandbox of its own, and Ubuntu lets only programs
  start one that it knows. OpenAI's way, once; AppArmor stays switched on. Until then Codex does not review, because nothing would keep it from writing.

  ```sh
  sudo apt update
  sudo apt install bubblewrap apparmor-profiles
  sudo install -m 0644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
  sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
  ```

- **Separate copies and Overleaf are refused**: they need Git 2.38. Of the above only Ubuntu 22.04 is known to be older, with 2.34; `sudo add-apt-repository ppa:git-core/ppa` brings a newer one.
- **The log** is in `~/.local/share/baton/logs/core.log`.
