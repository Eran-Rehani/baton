#!/bin/bash
# Downloads the files of models.txt that are not there yet, several at a time, and checks their sha256.
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd -P)"; source "$HERE/env.sh"
get() { f="$X_ENV/models/$1"; [ -s "$f" ] && return 0; mkdir -p "$(dirname "$f")"
  curl -fsSL --retry 3 --max-time 1500 -o "$f.part" "$3" || { echo "FAILED to download $1"; return 1; }
  s="$(shasum -a 256 "$f.part" | cut -d' ' -f1)"
  if [ "$2" != "-" ] && [ "$2" != "$s" ]; then echo "WRONG CHECKSUM $1 ($s)"; rm "$f.part"; return 1; fi
  mv "$f.part" "$f"; echo "ok $1 $s"; }
export -f get; export X_ENV
grep -vE '^(#|$)' "$HERE/models.txt" | xargs -P 6 -L 1 bash -c 'get "$0" "$1" "$2"'
