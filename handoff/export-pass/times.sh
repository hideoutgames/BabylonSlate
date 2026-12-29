#!/bin/bash
# times.sh <name>=<tree>=<art dir> ... : creating the project, packaging and the first Play, twice each, in turn. Run it on an idle machine.
H=$(cd "$(dirname "$0")" && pwd); WORK=${WORK:-${TMPDIR:-/tmp}/haptic-export-pass}
for i in 1 2; do for v in "$@"; do IFS== read -r n t a <<< "$v"; export TREE=$t ART=$a PORT=7820 OUT=$WORK/time-$n-$i; rm -rf "$OUT"; mkdir -p "$OUT"; node "$H/make.mjs" > "$OUT/make.log" 2>&1; node "$H/ed.mjs" main play 60 > "$OUT/ed.log" 2>&1
echo "$n $i $(grep -oE 'created [0-9]+ ms|packaged [0-9]+ ms [0-9]+ bytes' "$OUT/make.log" | paste -sd' ' -) $(grep -oE 'play ready [0-9]+' "$OUT/ed.log" | head -1)"; done; done
