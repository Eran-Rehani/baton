#!/bin/bash
# Builds Baton from this folder and lets apt install it: scripts/linux/install.sh   (again after every `git pull`)
# apt asks for your password and brings along what is missing. Agents that work go on with the old version; the new one begins when you open Baton while
# nobody works. scripts/linux/install.sh --build only makes the package, in dist/linux.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "$(uname)" = Linux ] || { echo "This is for Linux. On a Mac: scripts/build.sh and scripts/install.sh"; exit 1; }
command -v apt-get >/dev/null || { echo "This needs a system with apt, such as Ubuntu or Debian."; exit 1; }
command -v bun >/dev/null || PATH="$HOME/.bun/bin:$PATH"
command -v bun >/dev/null || {
  echo "Bun is needed to build Baton. Its makers' way to install it: curl -fsSL https://bun.sh/install | bash"
  exit 1
}
bun install --frozen-lockfile
rm -f dist/linux/*.deb
bun scripts/linux/build.ts
DEB=$(ls dist/linux/*.deb)
[ "${1:-}" != --build ] || exit 0
# apt reads a package as a user of its own, which may not look into a home folder. From /tmp it can.
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
chmod 755 "$T"
cp "$DEB" "$T/"
sudo apt-get install -y --allow-downgrades "$T/$(basename "$DEB")" # also back to an earlier commit
echo "Installed. Open Baton from your programs, or with: baton"
