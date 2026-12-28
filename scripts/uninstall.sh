#!/bin/bash
# Removes the app. Baton's own index and settings are kept unless --data is given. No conversation is ever touched.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/env.sh
"$BUN" run scripts/guard.ts cancel >/dev/null # an installer that waits would put the app back as soon as it is gone
"$BUN" run scripts/busy.ts --close || { echo "Baton is busy. Quit it, then run this again."; exit 1; }
scripts/host-daemon.sh uninstall >/dev/null
pkill -f "^$HOME/Applications/Baton.app/Contents/MacOS/" || true
sleep 2
rm -rf "$HOME/Applications/Baton.app"
echo "Removed the app."
D="$HOME/Library/Application Support/Baton"
if [ "${1:-}" = "--data" ] && [ -d "$D" ]; then
  # Conversations with local models exist nowhere else, so they stay.
  find "$D" -mindepth 1 -maxdepth 1 ! -name local -exec rm -rf {} +
  echo "Removed Baton's index, pins, notes, schedules and paired phones."
  if [ -d "$D/local" ]; then echo "Your conversations with local models are still in $D/local"; else rmdir "$D"; fi
fi
