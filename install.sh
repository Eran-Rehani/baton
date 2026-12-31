#!/bin/bash
# Installs the newest Baton, or brings it up to date:
#   curl -fsSL https://raw.githubusercontent.com/MuzzyBear54/baton/main/install.sh | bash
# On a Mac with Apple silicon it puts Baton.app into the Applications folder of your home. On Ubuntu and Debian apt installs a package and asks for
# your password. On every other Linux Baton goes into your home folder, without root. Each file is checked against the checksum of the release.
# Nothing is changed in your agents, and your data stays. BATON_VERSION=4.3.0 takes that version instead of the newest.
set -euo pipefail

say() { printf '%s\n' "$*"; }
stop() {
  printf '\n%s\n' "$*" >&2
  exit 1
}
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
load() { curl -fsSL --retry 3 --connect-timeout 20 -o "$2" "$FROM/$1"; }
# Loads a file of the release and compares it with the list of checksums.
take() {
  local want
  want=$(awk -v f="$1" '$2 == f { print $1 }' "$T/SHA256SUMS")
  [ -n "$want" ] || stop "Baton $V has nothing for this computer ($1)."
  say "Loading Baton $V…"
  load "$1" "$T/$1" || stop "$1 could not be loaded. Try again in a moment."
  [ "$(sum "$T/$1")" = "$want" ] || stop "The download is damaged, so nothing was installed. Try again."
}
agents() {
  local a found=
  for a in claude codex agy opencode; do
    if command -v "$a" >/dev/null 2>&1 || [ -x "$HOME/.local/bin/$a" ]; then found=1; fi
  done
  say ""
  if [ -n "$found" ]; then
    say "Baton $V is installed. It shows you the rest."
  else
    say "Baton $V is installed. It works with an AI agent such as Claude Code or Codex, and none is here yet. Baton shows you how to get one."
  fi
  say "Use your own accounts only, and share them with nobody."
}

# Does this app run? By the folder in which a program really lies: a home folder may be reached through a link, and then has two names.
open_there() {
  local c here
  here=$(cd "$1/Contents/MacOS" 2>/dev/null && pwd -P) || return 0
  ps -axo comm= | while read -r c; do
    case "$c" in *.app/Contents/MacOS/*) [ "$(cd "$(dirname "$c")" 2>/dev/null && pwd -P)" != "$here" ] || echo yes ;; esac
  done
}

mac() {
  [ "$(uname -m)" = arm64 ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] || stop "Baton needs a Mac with Apple silicon (M1 or later). This one has an Intel processor."
  local os app dir new old id
  os=$(sw_vers -productVersion)
  [ "${os%%.*}" -ge 14 ] || stop "Baton needs macOS 14 or later. This Mac has $os."
  dir="$HOME/Applications" app="$HOME/Applications/Baton.app" new="$HOME/Applications/.Baton.new.app"
  old="$HOME/Library/Application Support/Baton/updates/previous.app"
  if [ -n "$(open_there "$app")" ]; then
    stop "Baton is open. Quit it (⌘Q) when your agents are done, then run this again. A Baton from a release updates itself: Settings, at the end."
  fi
  take "Baton-$V-mac-arm64.zip"
  ditto -x -k "$T/Baton-$V-mac-arm64.zip" "$T/app"
  codesign --verify --deep "$T/app/Baton.app" 2>/dev/null || stop "The app is not complete, so nothing was installed."
  if [ -d "$app" ]; then
    id=$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist" 2>/dev/null || true)
    [ "$id" = "$(plutil -extract CFBundleIdentifier raw "$T/app/Baton.app/Contents/Info.plist")" ] ||
      stop "There is another Baton in $dir ($id), which somebody has built for themselves. Move it away first if you want this one."
  fi
  # With a key that is made on this Mac. macOS remembers by it what you allow Baton, also after an update.
  /bin/bash "$T/app/Baton.app/Contents/Resources/sign.sh" "$T/app/Baton.app" >/dev/null
  mkdir -p "$dir" "$(dirname "$old")"
  rm -rf "$new"
  ditto "$T/app/Baton.app" "$new"
  if [ -d "$app" ]; then
    rm -rf "$old"
    mv "$app" "$old"
  fi
  mv "$new" "$app" || {
    rm -rf "$app"
    [ ! -d "$old" ] || mv "$old" "$app"
    stop "Baton could not be put into $dir. What was there before is there again."
  }
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app" 2>/dev/null || true
  agents
  say "It is in $dir."
  [ -n "${BATON_NO_OPEN:-}" ] || open "$app"
}

linux() {
  local arch deb
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 deb=amd64 ;;
    aarch64 | arm64) arch=arm64 deb=arm64 ;;
    *) stop "There is no Baton for this processor ($(uname -m)), only for 64-bit Intel, AMD and ARM." ;;
  esac
  [ "$(id -u)" != 0 ] || stop "Run this as yourself, not as root. If apt is needed, it asks for your password."
  if command -v apt-get >/dev/null && [ ! -d "$HOME/.local/lib/baton" ]; then
    take "baton_${V}_$deb.deb"
    # apt reads a package as a user of its own, which may not look into a private folder.
    chmod 755 "$T"
    chmod 644 "$T/baton_${V}_$deb.deb"
    say "apt installs it now and may ask for your password."
    # The keyboard, not the script that comes through the pipe.
    if (: </dev/tty) 2>/dev/null; then
      sudo apt-get install -y --allow-downgrades "$T/baton_${V}_$deb.deb" </dev/tty
    else
      sudo apt-get install -y --allow-downgrades "$T/baton_${V}_$deb.deb"
    fi
  else
    take "baton-$V-linux-$arch.tar.gz"
    tar -xzf "$T/baton-$V-linux-$arch.tar.gz" -C "$T"
    "$T/baton/install" || exit $? # it has said what is missing
  fi
  agents
  say "Open Baton from your programs, or with: baton"
}

# All of it stands in functions and begins here, so that half a script does nothing when the connection breaks.
main() {
  local page=https://github.com/MuzzyBear54/baton/releases
  command -v curl >/dev/null || stop "This needs curl."
  T=$(mktemp -d)
  trap 'rm -rf "$T"' EXIT
  if [ -n "${BATON_VERSION:-}" ]; then FROM="$page/download/v$BATON_VERSION"; else FROM="$page/latest/download"; fi
  FROM=${BATON_RELEASES:-$FROM} # tests
  load latest.json "$T/latest.json" || stop "There is no release of Baton to load, or GitHub cannot be reached. See $page"
  V=$(sed -n 's/^ *"version": *"\([0-9][0-9.]*\)".*/\1/p' "$T/latest.json" | head -1)
  [ -n "$V" ] || stop "The release does not say which version it is. See $page"
  load SHA256SUMS "$T/SHA256SUMS" || stop "The checksums could not be loaded. Try again in a moment."
  case "$(uname -s)" in
    Darwin) mac ;;
    Linux) linux ;;
    *) stop "Baton runs on macOS and Linux." ;;
  esac
}
main "$@"
