#!/bin/bash
# Installs dist/Baton.app to ~/Applications and opens it. Changes no agent's configuration. Refuses while agents work in the running app.
# install.sh [--when-free] [--older] [--no-open] [other/Baton.app]: with a path it installs that one, for example an earlier version unpacked
# from releases/. --when-free waits until no agent works, no agent waits for a timer and no terminal is open, and installs then. --older is
# needed for a build that lacks something the installed one has.
# install.sh --status | --cancel: what is installed, ready and waiting | gives up the installer that waits.
# Only one waits at a time: a newer build takes the place of an older one, and an older one is refused (core/updates.ts).
set -euo pipefail
OPEN=1 SRC= WAIT= OLDER= DO=
for a in "$@"; do
  case "$a" in
    --no-open) OPEN= ;;
    --when-free) WAIT=1 ;;
    --older) OLDER=--older ;;
    --status | --cancel) DO=${a#--} ;;
    *.app) SRC=$(cd "$a" && pwd) ;;
    *) echo "Usage: scripts/install.sh [--when-free] [--older] [--no-open] [other/Baton.app] | --status | --cancel"; exit 2 ;;
  esac
done
cd "$(dirname "$0")/.."
. scripts/env.sh
guard() { "$BUN" run scripts/guard.ts "$@"; }
if [ -n "$DO" ]; then
  guard "$DO"
  [ "$DO" = cancel ] || echo "Baton now: $("$BUN" run scripts/busy.ts || true)"
  exit 0
fi
[ -n "$SRC" ] || SRC=dist/Baton.app
[ -d "$SRC" ] || scripts/build.sh
DST="$HOME/Applications/Baton.app"
TMP="$HOME/Applications/.Baton.new.app"
# -a: without it pgrep leaves out its own ancestors, and in a session of Baton that is Baton itself. It looked as if it did not run then.
running() { pgrep -a -f "^$DST/Contents/MacOS/" || true; }
# Does this script run in a session or a terminal of Baton? The one that guard.ts has started on its own does not, though it still looks like it
# until its parent has ended.
inside() {
  local p=$$ all
  [ -z "${BATON_APART:-}" ] || return 1
  all=" $(running | tr '\n' ' ') "
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do
    case "$all" in *" $p "*) return 0 ;; esac
    p=$(ps -o ppid= -p "$p" | tr -d ' ' || true)
  done
  return 1
}
# The signature is the last step of a build. Without this check, an app that is being built right now would replace the one that works.
whole() {
  codesign --verify --deep "$1" 2>/dev/null || { echo "$SRC is not complete. Is it being built? Run scripts/build.sh, then this again."; exit 1; }
}
whole "$SRC"
# On a Mac that is always on, launchd would start the old one again while it is replaced (scripts/host-daemon.sh).
HOST="$HOME/Library/LaunchAgents/io.github.muzzybear54.baton-host.plist"
[ ! -f "$HOST" ] || OPEN=
if [ -n "$(running)" ] && [ -z "$WAIT" ]; then
  WHAT=$("$BUN" run scripts/busy.ts) || {
    echo "Baton is busy: $WHAT. Try again when that is done, or let it wait for that: scripts/install.sh --when-free"
    exit 1
  }
  ! inside || { echo "This runs inside Baton, which has to end for it. Let it wait on its own: scripts/install.sh --when-free"; exit 1; }
elif inside; then
  exec "$BUN" run scripts/guard.ts apart --when-free $OLDER $([ -n "$OPEN" ] || echo --no-open) "$SRC"
fi

ID=$(guard claim $$ "$SRC" $OLDER) || exit 1
STAGED= PAUSED=
finish() {
  [ -z "$STAGED" ] || rm -rf "$TMP"
  guard release "$ID" || true
  [ -z "$PAUSED" ] || scripts/host-daemon.sh resume
}
trap finish EXIT # also when something goes wrong
while :; do
  [ -z "$WAIT" ] || [ -z "$(running)" ] || "$BUN" run scripts/busy.ts --wait "--claim=$ID"
  guard take "$ID"
  # The copy is made and looked at while the old one still runs. From here on it is this copy that counts, whatever happens in dist/.
  STAGED=1
  mkdir -p "$HOME/Applications"
  rm -rf "$TMP"
  ditto "$SRC" "$TMP"
  whole "$TMP"
  guard approve "$ID" "$TMP"
  [ -n "$(running)" ] || break
  # An agent may have begun meanwhile.
  if WHAT=$("$BUN" run scripts/busy.ts); then break; fi
  [ -n "$WAIT" ] || { echo "Baton is busy: $WHAT. Try again when that is done."; exit 1; }
  rm -rf "$TMP"
  STAGED=
  guard again "$ID"
done
if [ -n "$(running)" ]; then
  # Nothing would be lost: scheduled messages and paired phones are in the database, and the new version opens right away.
  if [ -f "$HOST" ]; then
    PAUSED=1
    scripts/host-daemon.sh pause
  fi
  P=$(running)
  [ -z "$P" ] || kill $P 2>/dev/null || true
  for _ in $(seq 60); do
    [ -n "$(running)" ] || break
    sleep 0.25
  done
  [ -z "$(running)" ] || { echo "Baton did not end. Quit it, then run this again."; exit 1; }
fi
if [ -d "$DST" ]; then
  rm -rf dist/previous.app
  mkdir -p dist
  mv "$DST" dist/previous.app
fi
mv "$TMP" "$DST"
# Not in tests: macOS would take the copy in a temporary home for the app.
[ -n "${BATON_LAUNCHCTL:-}" ] || /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DST" || true
echo "Installed $DST"
[ -z "$OPEN" ] || open "$DST"
