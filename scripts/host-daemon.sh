#!/bin/bash
# Keeps Baton's core running on a Mac that is always on, from login on and without a window, for the owner's other Macs and phone.
#   scripts/host-daemon.sh install [--name "Mac mini"]   starts it now and at every login, and again if it ends
#   scripts/host-daemon.sh uninstall
#   scripts/host-daemon.sh status
#   scripts/host-daemon.sh pause | resume                 for scripts/install.sh, which replaces the app in between
# It never touches Tailscale: the access from other devices is switched on by the owner (docs/MAC_MINI_SETUP.md).
set -euo pipefail
usage() {
  sed -n '2,6p' "$0" | cut -c3-
  exit 2
}
CMD="${1:-status}"
[ $# -eq 0 ] || shift
NAME=
while [ $# -gt 0 ]; do
  case "$1" in
    --name)
      [ $# -gt 1 ] || usage
      NAME=$2
      shift 2
      ;;
    *) usage ;;
  esac
done
LABEL=io.github.muzzybear54.baton-host
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
APP="$HOME/Applications/Baton.app/Contents/MacOS"
DATA="$HOME/Library/Application Support/Baton"
ME="gui/$(id -u)"
CTL="${BATON_LAUNCHCTL:-/bin/launchctl}" # another one in tests
running() { "$CTL" print "$ME/$LABEL" >/dev/null 2>&1; }
pause() {
  running || return 0
  "$CTL" bootout "$ME/$LABEL" 2>/dev/null || true
  # launchd needs a moment to forget a job. Until then it refuses the same name.
  for _ in $(seq 80); do
    running || return 0
    sleep 0.25
  done
  echo "$LABEL did not end" >&2
  return 1
}
resume() {
  [ -f "$PLIST" ] || return 0
  running || "$CTL" bootstrap "$ME" "$PLIST"
}
case "$CMD" in
  install)
    [ -x "$APP/Baton" ] || {
      echo "Baton is not in ~/Applications yet: scripts/build.sh && scripts/install.sh --no-open"
      exit 1
    }
    if [ -f "$DATA/client.json" ]; then
      echo "This Mac is paired to another one that holds the sessions. Forget that one first: Baton › Settings › Another Mac."
      exit 1
    fi
    mkdir -p "$HOME/Library/LaunchAgents" "$DATA/logs"
    chmod 700 "$DATA" "$DATA/logs"
    T=$(mktemp)
    trap 'rm -f "$T"' EXIT
    put() { /usr/bin/plutil "$@" "$T" >/dev/null; }
    put -create xml1
    put -insert Label -string "$LABEL"
    put -insert ProgramArguments -array
    put -insert ProgramArguments -string "$APP/Baton" -append
    put -insert ProgramArguments -string --host -append
    put -insert RunAtLoad -bool YES
    put -insert KeepAlive -bool YES
    put -insert ProcessType -string Interactive # otherwise macOS slows down what runs in the background
    put -insert WorkingDirectory -string "$HOME"
    put -insert StandardOutPath -string "$DATA/logs/host.log"
    put -insert StandardErrorPath -string "$DATA/logs/host.log"
    if [ -n "$NAME" ]; then
      put -insert EnvironmentVariables -dictionary
      put -insert EnvironmentVariables.BATON_HOST_NAME -string "$NAME"
    fi
    pause
    cp "$T" "$PLIST"
    chmod 644 "$PLIST"
    resume
    for _ in $(seq 60); do
      grep -q '"port"' "$DATA/core.json" 2>/dev/null && break
      sleep 0.25
    done
    echo "Baton runs on this Mac, from login on."
    "$APP/baton-core" host-status || true
    ;;
  uninstall)
    pause
    rm -f "$PLIST"
    echo "Baton no longer starts by itself. Its data and the sessions are untouched."
    ;;
  pause) pause ;;
  resume) resume ;;
  status)
    if running; then
      echo "Starts at login, and runs"
    elif [ -f "$PLIST" ]; then
      echo "Starts at login, but does not run now"
    else
      echo "Does not start by itself"
    fi
    [ ! -x "$APP/baton-core" ] || "$APP/baton-core" host-status || true
    ;;
  *) usage ;;
esac
