#!/bin/bash
# All tests, each file in its own process, several at a time. No model, no network, no real account. Usage: test.sh [name …], JOBS=8 test.sh, AGAIN=1 test.sh, SLOW=3 test.sh (tests/slow.ts)
# On Linux: apt install xvfb python3-gi-cairo, besides what the window needs. The pages are shown on a screen that nobody sees.
cd "$(dirname "$0")/.." || exit 1
. scripts/env.sh
export BUN T
T=$(mktemp -d)
rc=0
MAC=
if [ "$(uname)" = Linux ]; then
  # What installs, moves and updates the app of a Mac.
  MAC="host installer move updates-ui"
  # History leaves out what lies in /tmp, on purpose. So the homes of the tests lie elsewhere.
  TMPDIR=$(mktemp -d /var/tmp/baton-tests-XXXXXX)
  export TMPDIR
  SCREEN=
  trap '[ -z "$SCREEN" ] || kill "$SCREEN" 2>/dev/null; rm -rf "$TMPDIR"' EXIT
  if command -v Xvfb >/dev/null; then
    # Not with xvfb-run: a function that bash has exported does not get through it.
    Xvfb -displayfd 8 -screen 0 1600x1200x24 8>"$T/screen" >"$T/xvfb" 2>&1 &
    SCREEN=$!
    # A computer that has just begun may take its time. Without a screen every page would fail, and nobody would know why (GitHub, 1 Jan 2027).
    for _ in $(seq 600); do
      if [ -s "$T/screen" ] || ! kill -0 "$SCREEN" 2>/dev/null; then break; fi
      sleep 0.1
    done
    [ -s "$T/screen" ] || { echo "Xvfb gave no screen, so nothing was tested:"; tail -5 "$T/xvfb"; exit 1; }
    export DISPLAY=":$(cat "$T/screen")"
    unset WAYLAND_DISPLAY
  else
    unset DISPLAY WAYLAND_DISPLAY
    echo "Without Xvfb the tests of the interface are left out."
  fi
fi
"$BUN" x tsc -p . >"$T/types" 2>&1 || { rc=1; cat "$T/types"; }
# Without names all of them; the long ones begin first, so that none of them is left over at the end.
if [ $# -gt 0 ]; then FILES=("${@/%/.test.ts}"); else FILES=($(ls -d tests/{copies,overleaf,going}*.test.ts tests/*-ui.test.ts tests/*.test.ts | awk '!had[$0]++')); fi
FILES=("${FILES[@]##*/}")
for m in $MAC; do FILES=("${FILES[@]/#$m.test.ts/}"); done
FILES=($(printf '%s\n' "${FILES[@]}"))
one() {
  "$BUN" test --timeout $((20000 * ${SLOW:-1})) "tests/$1" >"$T/$1" 2>&1
  echo $? >"$T/$1.rc"
}
export -f one
printf '%s\n' "${FILES[@]}" | xargs -P "${JOBS:-6}" -I{} bash -c 'one {}'
# AGAIN=1, for the slow computers of GitHub: a file that failed gets a second try, alone. It is said, so that nobody takes it for a steady one.
if [ -n "${AGAIN:-}" ]; then
  for b in "${FILES[@]}"; do
    [ "$(cat "$T/$b.rc")" != 0 ] || continue
    grep -E '^\(fail\)|^error:' "$T/$b" | cut -c1-200 | head -12
    one "$b"
    echo "$b: failed at first, and $([ "$(cat "$T/$b.rc")" = 0 ] && echo passed || echo failed) alone"
  done
fi
for b in "${FILES[@]}"; do
  if [ "$(cat "$T/$b.rc")" != 0 ]; then
    rc=1
    grep -vE '^\s+at |^$|^\s*[0-9]+ \|' "$T/$b" | cut -c1-260 | tail -30
  fi
  echo "$b: $(grep -E '^ *[0-9]+ (pass|fail)' "$T/$b" | tr -s ' ' | tr '\n' ' ')$(sed -n 's/^Ran .*\[\(.*\)\]$/\1/p' "$T/$b")"
done
rm -rf "$T"
exit $rc
