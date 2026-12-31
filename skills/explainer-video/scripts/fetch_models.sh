#!/bin/bash
# Downloads the files of a list (models.txt) that are not there yet, several at a time, and checks their sha256. A download that broke off goes on where it stopped.
# Usage: fetch_models.sh [list] [folder]
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd -P)"; source "$HERE/env.sh"
get() { f="$TO/$1"; [ -s "$f" ] && return 0; mkdir -p "$(dirname "$f")"
  curl -fsSL --retry 3 --speed-limit 1000 --speed-time 60 -C - -o "$f.part" "$3" || [ "$(sum "$f.part")" = "$2" ] || { echo "FAILED to download $1"; return 1; }
  s="$(sum "$f.part")"
  if [ "$2" != "-" ] && [ "$2" != "$s" ]; then echo "WRONG CHECKSUM $1 ($s)"; rm "$f.part"; return 1; fi
  mv "$f.part" "$f"; echo "ok $1 $s"; }
sum() { [ -f "$1" ] && shasum -a 256 "$1" | cut -d' ' -f1; }
export -f get sum; export TO="${2:-$X_ENV/models}"
grep -vE '^(#|$)' "${1:-$HERE/models.txt}" | xargs -P 6 -L 1 bash -c 'get "$0" "$1" "$2"'
