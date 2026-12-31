#!/bin/bash
# Builds Baton from this folder and installs it: scripts/linux/install.sh   (again after every `git pull`)
# With apt (Ubuntu, Debian) it makes a package, and apt asks for your password and brings along what is missing. Everywhere else it makes the archive
# and installs it for you alone, without root (portable-install.sh); what is missing is named with the command for it. Agents that work go on with the
# old version; the new one begins when you open Baton while nobody works. scripts/linux/install.sh --build only builds, into dist/linux.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "$(uname)" = Linux ] || { echo "This is for Linux. On a Mac: scripts/build.sh and scripts/install.sh"; exit 1; }
command -v bun >/dev/null || PATH="$HOME/.bun/bin:$PATH"
command -v bun >/dev/null || {
  echo "Bun is needed to build Baton. Its makers' way to install it: curl -fsSL https://bun.sh/install | bash"
  exit 1
}
bun install --frozen-lockfile
rm -f dist/linux/*.deb dist/linux/*.tar.gz
bun scripts/linux/build.ts
[ "${1:-}" != --build ] || exit 0
if ! command -v apt-get >/dev/null; then
  T=$(mktemp -d)
  trap 'rm -rf "$T"' EXIT
  tar -xzf dist/linux/baton-*-linux-*.tar.gz -C "$T"
  "$T/baton/install" # its exit code says the rest: 3 when something has to be installed first
  exit
fi
DEB=$(ls dist/linux/*.deb)
# apt reads a package as a user of its own, which may not look into a home folder. From /tmp it can.
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
chmod 755 "$T"
cp "$DEB" "$T/"
sudo apt-get install -y --allow-downgrades "$T/$(basename "$DEB")" # also back to an earlier commit
echo "Installed. Open Baton from your programs, or with: baton"
