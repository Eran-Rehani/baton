#!/bin/bash
# Puts a new Baton.app in the place of the one that runs, and opens it: swap.sh <new.app> <Baton.app> <where the old one goes> [<process of its core>]
# Baton itself starts this when it updates (core/releases.ts), and ends for it. If anything goes wrong, the old one is there again.
set -euo pipefail
NEW=$1 DST=$2 OLD=$3 CORE=${4:-}
echo "$(date '+%F %T') new version for $DST"
[ -d "$NEW" ] || { echo "There is no new version"; exit 1; }
# By the folder in which they really lie: a home folder may hold any letters, and may be reached through a link, so that one folder has two names.
running() {
  local p c here
  here=$(cd "$DST/Contents/MacOS" 2>/dev/null && pwd -P) || return 0
  ps -axo pid=,comm= | while read -r p c; do
    case "$c" in *.app/Contents/MacOS/*) [ "$(cd "$(dirname "$c")" 2>/dev/null && pwd -P)" != "$here" ] || echo "$p" ;; esac
  done
  if [ -n "$CORE" ] && kill -0 "$CORE" 2>/dev/null; then echo "$CORE"; fi
}
back() {
  echo "The new version could not be put in place"
  if [ -n "$AWAY" ]; then
    rm -rf "$DST" # nothing, or half of the new one
    mv "$OLD" "$DST"
  fi
  rm -rf "$NEW"
  [ -n "${BATON_NO_OPEN:-}" ] || open "$DST"
}
P=$(running)
[ -z "$P" ] || kill $P 2>/dev/null || true
for _ in $(seq 80); do
  [ -n "$(running)" ] || break
  sleep 0.25
done
[ -z "$(running)" ] || { echo "Baton did not end"; rm -rf "$NEW"; exit 1; }
rm -rf "$OLD"
mkdir -p "$(dirname "$OLD")"
AWAY=
trap back ERR
mv "$DST" "$OLD"
AWAY=1
mv "$NEW" "$DST"
trap - ERR
if [ -z "${BATON_NO_OPEN:-}" ]; then
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DST" || true
  open "$DST"
fi
echo "Installed $DST"
