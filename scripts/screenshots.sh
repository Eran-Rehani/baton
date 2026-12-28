#!/bin/bash
# Renders docs/images from the synthetic world of scripts/demo.sh. No real session or machine is ever shown.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/env.sh
OUT=$(mktemp "${TMPDIR:-/tmp}/baton-shots-XXXXXX")
"$BUN" run tests/demo.ts 90 >"$OUT" 2>/dev/null &
DEMO=$!
trap 'kill $DEMO 2>/dev/null || true' EXIT
for _ in $(seq 1 150); do grep -q '^phone' "$OUT" && break; sleep 0.2; done
MAC=$(sed -n 's/^mac //p' "$OUT")
PHONE=$(sed -n 's/^phone //p' "$OUT")
LIB='const W=(ms)=>new Promise((r)=>setTimeout(r,ms)); const $=(q)=>document.querySelector(q), $$=(q)=>[...document.querySelectorAll(q)];
const U=async(f)=>{for(let i=0;i<200;i++){const v=f();if(v)return v;await W(50)}throw new Error("timeout "+f)};
const open=async(t)=>{(await U(()=>$$(".row-s .hit-a").find((b)=>b.title.startsWith(t)))).click();await W(900)};
const tab=async(t)=>{(await U(()=>$$(".tabs button").find((b)=>b.textContent.includes(t)))).click();await W(900)};
await U(()=>$(".side,.tabs"));'
shot() { # name address size theme script
  dist/Baton.app/Contents/MacOS/Baton --snapshot "$2" "docs/images/$1.png" "$3" "$4" "$LIB $5" 0.8 >/dev/null
}
mkdir -p docs/images
P=()
shot now "$MAC" 1280x820 light "await W(3200);" & P+=($!)
shot mail "$MAC" 1280x820 light "await open('Ask the group');" & P+=($!)
shot session "$MAC" 1280x820 dark "await open('Stability');" & P+=($!)
shot machines "$MAC" 1280x820 light "baton.command('systems'); await W(2500);" & P+=($!)
wait "${P[@]}"
P=()
shot capacity "$MAC" 1280x820 dark "baton.command('capacity'); await W(1200);" & P+=($!)
shot insights "$MAC" 1280x820 light "baton.command('insights'); await W(1500);" & P+=($!)
shot search "$MAC" 1280x820 dark "baton.command('palette'); await W(900);" & P+=($!)
shot relay "$MAC" 1280x820 light "baton.command('relay'); await W(1500);" & P+=($!)
shot phone "$PHONE" 390x844 dark "await tab('Sessions');" & P+=($!)
shot control "$PHONE" 390x844 light "await tab('Control'); await W(900);" & P+=($!)
wait "${P[@]}"
for f in now relay session mail machines capacity insights search; do sips -Z 1600 "docs/images/$f.png" >/dev/null; done
for f in phone control; do sips -Z 1100 "docs/images/$f.png" >/dev/null; done
ls -la docs/images | awk 'NR>3{print $5,$9}'
