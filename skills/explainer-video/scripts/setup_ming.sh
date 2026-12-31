#!/bin/bash
# Adds the more natural voices (Ming 3.0, MIT licence): about 3.5 GB in a folder of their own. Only for a Mac with Apple's own chip and macOS 15 or newer.
# setup.sh comes first. Run it again at any time: finished steps are skipped.   Usage: setup_ming.sh [full path of the folder]
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd -P)"
[ -z "${1:-}" ] || export X_MING="$1"
source "$HERE/env.sh"
step() { printf '\n== %s\n' "$*"; }
[ "$(uname -sm)" = "Darwin arm64" ] && [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 15 ] || { echo "The more natural voices need a Mac with Apple's own chip and macOS 15 or newer. The other voices work here."; exit 1; }
UV="$X_ENV/bootstrap/bin/uv"; [ -x "$UV" ] || { echo "Run setup.sh first."; exit 1; }
mkdir -p "$X_MING/models"; echo "Folder: $X_MING"

step "1/3 More natural voice: packages"
export UV_CACHE_DIR="$X_MING/cache"                              # nothing is written into the other folder, which may belong to another installation
[ -x "$X_MING/venv/bin/python" ] || "$UV" venv -q --clear --managed-python --python "$PYVER" "$X_MING/venv"
"$UV" pip sync -q --python "$X_MING/venv/bin/python" "$HERE/requirements-ming.lock"
rm -rf "${X_MING:?}/cache"

step "2/3 More natural voice: model (3 GB)"
"$HERE/fetch_models.sh" "$HERE/models-ming.txt" "$X_MING/models"

step "3/3 More natural voice: test"
"$HERE/video" doctor --ming
