#!/bin/sh
# Installs Baton for one person, without root, on any Linux with glibc. It lies in the archive as baton/install.
#   ./install             install, or put this version in the place of the one that is there
#   ./install --check     only say what is there and what is missing
#   ./install --remove    take Baton away again; your data stays
# It asks nothing and needs no terminal, and may run while an older Baton works: Baton's own updater runs it like that.
# It never runs sudo: what the system still needs, it says as one command.
# For tests: BATON_PYTHON (the system's Python), BATON_OS_RELEASE, BATON_SYSTEM_DIR (where a package of the system puts Baton).
set -u

say() { printf '%s\n' "$*"; }
stop() {
  printf '%s\n' "$*" >&2
  exit 1
}
usage() {
  say "Usage: install            install or update Baton for you"
  say "       install --check    only report"
  say "       install --remove   remove Baton, keep your data"
}

what=install
case "${1:-}" in
  "") ;;
  --check) what=check ;;
  --remove) what=remove ;;
  -h | --help)
    usage
    exit 0
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac

[ -n "${HOME:-}" ] || stop "HOME is not set, so there is no place to install to."
here=$(cd "$(dirname "$0")" && pwd) || exit 1
# The same file lies in the archive (beside lib/) and in the installed program, so that --remove works after the download is gone.
if [ -f "$here/lib/build.json" ]; then from="$here/lib"; else from="$here"; fi

absolute() { # <value of an XDG variable> <what holds without it>
  case "$1" in
    /*) printf '%s' "$1" ;;
    *) printf '%s' "$2" ;;
  esac
}
data=$(absolute "${XDG_DATA_HOME:-}" "$HOME/.local/share")
config=$(absolute "${XDG_CONFIG_HOME:-}" "$HOME/.config")
lib="$HOME/.local/lib/baton"
bin="$HOME/.local/bin/baton"
entry="$data/applications/io.github.muzzybear54.baton.desktop"
system=${BATON_SYSTEM_DIR:-/usr/lib/baton}
python=${BATON_PYTHON:-/usr/bin/python3}

value() { # <key> <file>: a text of build.json
  sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" "$2" 2>/dev/null
}
has() { command -v "$1" >/dev/null 2>&1; }

if [ "$what" != check ] && [ "$(id -u)" = 0 ]; then
  stop "Baton is installed for one person. Please run this as yourself, without sudo."
fi

# ---------------------------------------------------------------- taking it away
if [ "$what" = remove ]; then
  if [ -e "$lib" ] && [ ! -f "$lib/baton-core" ]; then
    stop "$lib is there and does not look like Baton. Nothing was removed."
  fi
  found=
  [ ! -e "$lib" ] || found=1
  [ ! -f "$entry" ] || ! grep -qF "$lib" "$entry" || found=1
  if [ -z "$found" ]; then
    say "Baton is not installed for you, so there is nothing to remove."
  else
    rm -rf "$lib"
    if [ -L "$bin" ] && [ "$(readlink "$bin")" = "$lib/baton" ]; then rm -f "$bin"; fi
    rm -f "$entry" "$data"/icons/hicolor/*/apps/baton.png \
      "$data/icons/hicolor/symbolic/apps/baton-symbolic.svg" "$data/icons/hicolor/symbolic/apps/baton-attention-symbolic.svg"
    # A package of the system uses the same names for these, so they stay for it.
    if [ ! -e "$system" ]; then
      rm -f "$config/autostart/io.github.muzzybear54.baton.desktop"
      list="$config/mimeapps.list"
      ours="x-scheme-handler/baton=io.github.muzzybear54.baton.desktop" # with or without the ";" that some write after it
      if [ -f "$list" ] && grep -qxF -e "$ours" -e "$ours;" "$list"; then
        t=$(mktemp) && {
          grep -vxF -e "$ours" -e "$ours;" "$list" >"$t"
          cat "$t" >"$list" # written through, because this may be a link into a folder of settings
          rm -f "$t"
        }
      fi
      # The two shortcuts that Settings can enter into GNOME.
      keys=org.gnome.settings-daemon.plugins.media-keys
      at=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings
      if has gsettings && l=$(gsettings get $keys custom-keybindings 2>/dev/null); then
        case "$l" in
          *"$at/baton-"*)
            l=$(printf '%s' "$l" | sed -e "s#'$at/baton-[a-z]*/'##g" -e 's/, *,/,/g' -e 's/\[ *, */[/' -e 's/, *\]/]/' -e 's/, *,/,/g')
            [ "$l" != "[]" ] || l="@as []"
            gsettings set $keys custom-keybindings "$l" 2>/dev/null
            for k in baton-quick baton-show; do
              gsettings reset-recursively "$keys.custom-keybinding:$at/$k/" 2>/dev/null
            done
            ;;
        esac
      fi
    fi
    ! has update-desktop-database || update-desktop-database "$data/applications" >/dev/null 2>&1
    if has gtk-update-icon-cache && [ -f "$data/icons/hicolor/icon-theme.cache" ]; then
      gtk-update-icon-cache -f -t "$data/icons/hicolor" >/dev/null 2>&1
    fi
    say "Baton is removed. If it is still open, quit it."
  fi
  say "Your data stays in $data/baton. Delete that folder yourself if you want it gone."
  exit 0
fi

# ---------------------------------------------------------------- the distribution
osr=${BATON_OS_RELEASE:-/etc/os-release}
[ -f "$osr" ] || osr=/usr/lib/os-release
release() { sed -n "s/^$1=//p" "$osr" 2>/dev/null | tr -d "\"'" | head -n 1; }
name=$(release PRETTY_NAME)
family=
for id in $(release ID) $(release ID_LIKE); do
  case "$id" in
    arch | archarm | manjaro | endeavouros) family=pacman ;;
    fedora | rhel | centos) family=dnf ;;
    opensuse* | suse | sles) family=zypper ;;
    debian | ubuntu) family=apt ;;
    *) continue ;;
  esac
  break
done

# The name of a part in the package manager of this distribution: pacman dnf zypper apt
package() {
  case "$1" in
    python) set -- python python3 python3 python3 ;;
    gi) set -- python-gobject python3-gobject python3-gobject python3-gi ;;
    gtk) set -- gtk3 gtk3 typelib-1_0-Gtk-3_0 gir1.2-gtk-3.0 ;;
    webkit) set -- webkit2gtk-4.1 webkit2gtk4.1 typelib-1_0-WebKit2-4_1 gir1.2-webkit2-4.1 ;;
    soup) set -- libsoup3 libsoup3 typelib-1_0-Soup-3_0 gir1.2-soup-3.0 ;;
    secret) set -- libsecret libsecret libsecret-tools libsecret-tools ;;
    notify) set -- libnotify libnotify libnotify-tools libnotify-bin ;;
    git) set -- git git git git ;;
    xdg) set -- xdg-utils xdg-utils xdg-utils xdg-utils ;;
    gdbus) set -- glib2 glib2 glib2-tools libglib2.0-bin ;;
    ps) set -- procps-ng procps-ng procps procps ;;
    tray) set -- libayatana-appindicator libayatana-appindicator-gtk3 typelib-1_0-AyatanaAppIndicator3-0_1 gir1.2-ayatanaappindicator3-0.1 ;;
    keyring) set -- gnome-keyring gnome-keyring gnome-keyring gnome-keyring ;;
    ssh) set -- openssh openssh-clients openssh-clients openssh-client ;;
    bwrap) set -- bubblewrap bubblewrap bubblewrap bubblewrap ;;
    socat) set -- socat socat socat socat ;;
    font) set -- inter-font rsms-inter-fonts inter-fonts fonts-inter ;;
  esac
  case "$family" in
    pacman) printf '%s' "$1" ;;
    dnf) printf '%s' "$2" ;;
    zypper) printf '%s' "$3" ;;
    apt) printf '%s' "$4" ;;
  esac
}

# ---------------------------------------------------------------- what is there
need="" # required parts that are missing, one per line: <key> <text>
want="" # the others
missing() { # <required|optional> <key> <text>
  if [ "$1" = required ]; then need="$need$2 $3
"; else want="$want$2 $3
"; fi
}
# Baton's window is started with the Python of the system, not with one from the PATH, so that one is asked.
py() { "$python" -I -c "$1" >/dev/null 2>&1; }
if py 'import sys; sys.exit(sys.version_info < (3, 10))'; then
  if py 'import gi'; then
    py 'import gi; gi.require_version("Gtk", "3.0"); from gi.repository import Gtk; Gtk.get_major_version()' ||
      missing required gtk "GTK 3 for Python"
    py 'import gi; gi.require_version("WebKit2", "4.1"); from gi.repository import WebKit2; WebKit2.get_major_version()' ||
      missing required webkit "WebKitGTK 4.1 for Python"
    py 'import gi; gi.require_version("Soup", "3.0"); from gi.repository import Soup; Soup.get_major_version()' ||
      missing required soup "libsoup 3 for Python"
    py 'import gi
for n in ("AyatanaAppIndicator3", "AppIndicator3"):
    try:
        gi.require_version(n, "0.1")
        getattr(__import__("gi.repository", fromlist=[n]), n)
        raise SystemExit(0)
    except (ImportError, ValueError, AttributeError):
        pass
raise SystemExit(1)' || missing optional tray "no icon in the top bar"
  else
    missing required gi "Python's bindings for the system (gi)"
    missing required gtk "GTK 3 for Python"
    missing required webkit "WebKitGTK 4.1 for Python"
    missing required soup "libsoup 3 for Python"
  fi
else
  missing required python "Python 3.10 or newer, as $python"
  missing required gi "Python's bindings for the system (gi)"
  missing required gtk "GTK 3 for Python"
  missing required webkit "WebKitGTK 4.1 for Python"
  missing required soup "libsoup 3 for Python"
fi
has secret-tool || missing optional secret "no accounts can be connected (secret-tool)"
has gnome-keyring-daemon || has kwalletd6 || has kwalletd5 || missing optional keyring "no keyring, so no accounts can be connected"
has notify-send || missing optional notify "no messages while the window is closed (notify-send)"
has git || missing optional git "no changes shown, no separate copies, no Overleaf (git)"
has xdg-open || missing optional xdg "files and links do not open (xdg-open)"
has gdbus || missing optional gdbus "files are not shown in your file manager (gdbus)"
has ps || missing optional ps "running commands are not shown (ps)"
has ssh || missing optional ssh "no other machines (ssh)"
has bwrap || missing optional bwrap "the sandboxes of Codex and Claude Code do not start (bubblewrap)"
has socat || missing optional socat "the sandbox of Claude Code does not start (socat)"
# Without any font at all the window shows no text, and a bare system has none. With fc-list missing there is none either.
{ has fc-list && fc-list : family 2>/dev/null | grep -q '^Inter'; } || missing optional font "other letters than Baton is laid out for (Inter)"

# One command for all of it.
command_for() { # <lines of "key text">
  list=
  for k in $(printf '%s' "$1" | cut -d ' ' -f 1); do list="$list $(package "$k")"; done
  case "$family" in
    pacman) say "  sudo pacman -S --needed$list" ;;
    dnf) say "  sudo dnf install$list" ;;
    zypper) say "  sudo zypper install$list" ;;
    apt) say "  sudo apt install$list" ;;
  esac
}
lines() { printf '%s' "$1" | cut -d ' ' -f 2- | sed 's/^/  - /'; }

report() {
  say "System: ${name:-unknown Linux}"
  if [ -n "$need" ]; then
    say "Baton cannot run yet. Missing:"
    lines "$need"
  fi
  if [ -n "$want" ]; then
    say "Baton works without these, but then:"
    lines "$want"
  fi
  if [ -z "$need$want" ]; then
    say "Everything Baton needs is there."
  elif [ -n "$family" ]; then
    say "This command brings what is missing:"
    command_for "$need$want"
  else
    say "Install them with the package manager of your distribution, then run this again."
  fi
}

# ---------------------------------------------------------------- may it be installed?
if [ "$what" = check ]; then
  if [ -f "$lib/build.json" ]; then
    say "Installed for you: Baton $(value version "$lib/build.json") in $lib"
  else
    say "Baton is not installed for you."
  fi
  [ ! -e "$system" ] || say "A package of the system has Baton in $system."
  report
  [ -z "$need" ] || exit 3
  exit 0
fi

[ -f "$here/lib/baton-core" ] || stop "Run this from the unpacked archive: the program is not beside this script."
if [ -e "$system" ]; then
  stop "Baton is already installed for the whole computer, in $system. Go on using that one, or remove its package first
(sudo apt remove baton, or sudo pacman -R baton-bin). Nothing was changed."
fi
arch=$(value arch "$from/build.json")
machine=$(uname -m)
case "$machine" in
  x86_64 | amd64) machine=x64 ;;
  aarch64 | arm64) machine=arm64 ;;
esac
[ -z "$arch" ] || [ "$arch" = "$machine" ] || stop "This archive is for $arch processors, and yours is $machine. Take the other one."
if [ -e "$lib" ] && [ ! -f "$lib/baton-core" ]; then
  stop "$lib is there and does not look like Baton. Move it away first. Nothing was changed."
fi
if [ -e "$bin" ] || [ -L "$bin" ]; then
  [ -L "$bin" ] && [ "$(readlink "$bin")" = "$lib/baton" ] ||
    stop "$bin is there and is not from this installer. Move it away first. Nothing was changed."
fi
if [ -n "$need" ]; then
  report
  say "Nothing was installed. Run this again afterwards."
  exit 3
fi
"$here/lib/baton-core" --version >/dev/null 2>&1 ||
  stop "Baton's program does not start on this computer. It needs a Linux with glibc (not Alpine or other musl systems). Nothing was changed."

# ---------------------------------------------------------------- installing
# The new folder is made beside the old one and then takes its name. A Baton that is running keeps the files that it has open.
new="$lib.new.$$" old="$lib.old.$$"
trap 'rm -rf "$new"' EXIT
trap 'exit 1' HUP INT TERM
mkdir -p "$HOME/.local/lib" "$HOME/.local/bin" "$data/applications" "$data/icons/hicolor" || stop "Cannot make the folders in $HOME."
rm -rf "$new" "$old"
cp -R "$here/lib" "$new" && cp "$here/install" "$new/install" && chmod 755 "$new/install" || stop "Could not copy the program. Nothing was changed."
before=$(value version "$lib/build.json")
[ ! -e "$lib" ] || mv "$lib" "$old" || stop "Could not move the old version away. Nothing was changed."
if ! mv "$new" "$lib"; then
  [ ! -e "$old" ] || mv "$old" "$lib"
  stop "Could not put the new version in place. Nothing was changed."
fi
rm -rf "$old"
ln -sf "$lib/baton" "$bin"

cp -R "$here/share/icons/hicolor/." "$data/icons/hicolor/"
# The programs of a desktop often do not have ~/.local/bin in their PATH, so the entry names the program in full.
exec_path=$lib/baton
case "$exec_path" in
  *[!A-Za-z0-9/._+-]*)
    exec_path="\"$(printf '%s' "$exec_path" | sed -e 's/["`$\\]/\\&/g' -e 's/\\/\\\\/g' -e 's/%/%%/g')\""
    ;;
esac
EXEC="$exec_path" awk 'index($0, "Exec=baton") == 1 { $0 = "Exec=" ENVIRON["EXEC"] substr($0, 11) } { print }' \
  "$here/share/applications/io.github.muzzybear54.baton.desktop" >"$entry.new" && mv -f "$entry.new" "$entry" || stop "Could not write $entry."

! has update-desktop-database || update-desktop-database "$data/applications" >/dev/null 2>&1
# Only a cache that is there is made anew: a new one would hide the icons that other programs add later without making it again.
touch "$data/icons/hicolor"
if has gtk-update-icon-cache && [ -f "$data/icons/hicolor/icon-theme.cache" ]; then
  gtk-update-icon-cache -f -t "$data/icons/hicolor" >/dev/null 2>&1
fi
! has xdg-mime || xdg-mime default io.github.muzzybear54.baton.desktop x-scheme-handler/baton >/dev/null 2>&1

version=$(value version "$lib/build.json")
if [ -n "$before" ]; then
  say "Baton $version is installed, in the place of $before."
  say "Agents that work go on with the old one. The new one starts when you open Baton while nobody works."
else
  say "Baton $version is installed."
fi
case ":${PATH:-}:" in
  *":$HOME/.local/bin:"*) say "Open it from your programs, or with: baton" ;;
  *) say "Open it from your programs, or with: $bin" ;;
esac
if [ -n "$want" ]; then
  say ""
  report
fi
say "To remove it: $lib/install --remove"
