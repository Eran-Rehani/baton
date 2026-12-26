#!/bin/bash
# All tests, each file in its own process, several at a time. No model, no network, no real account. Usage: test.sh [name …], JOBS=8 test.sh
cd "$(dirname "$0")/.." || exit 1
. scripts/env.sh
export BUN T
T=$(mktemp -d)
rc=0
"$BUN" x tsc -p . >"$T/types" 2>&1 || { rc=1; cat "$T/types"; }
# Without names all of them; the long ones begin first, so that none of them is left over at the end.
if [ $# -gt 0 ]; then FILES=("${@/%/.test.ts}"); else FILES=($(ls -d tests/{copies,overleaf,going}*.test.ts tests/*-ui.test.ts tests/*.test.ts | awk '!had[$0]++')); fi
FILES=("${FILES[@]##*/}")
one() {
  "$BUN" test --timeout 20000 "tests/$1" >"$T/$1" 2>&1
  echo $? >"$T/$1.rc"
}
export -f one
printf '%s\n' "${FILES[@]}" | xargs -P "${JOBS:-6}" -I{} bash -c 'one {}'
for b in "${FILES[@]}"; do
  if [ "$(cat "$T/$b.rc")" != 0 ]; then
    rc=1
    grep -vE '^\s+at |^$|^\s*[0-9]+ \|' "$T/$b" | cut -c1-260 | tail -30
  fi
  echo "$b: $(grep -E '^ *[0-9]+ (pass|fail)' "$T/$b" | tr -s ' ' | tr '\n' ' ')$(sed -n 's/^Ran .*\[\(.*\)\]$/\1/p' "$T/$b")"
done
rm -rf "$T"
exit $rc
