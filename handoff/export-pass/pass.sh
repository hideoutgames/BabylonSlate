#!/bin/bash
# pass.sh <name> <tree> <art dir> <port> [scenes] : the whole pass. Logs, records and pictures go to $WORK/<name>.
H=$(cd "$(dirname "$0")" && pwd); WORK=${WORK:-${TMPDIR:-/tmp}/haptic-export-pass}; N=$1; export TREE=$2 ART=$3 PORT=$4 OUT=$WORK/$1; mkdir -p "$OUT/release"; L=$OUT
S=${5:-main,FT_2D,FT_World,FT_Lights,FT_Occlusion,FT_Portals,FT_Animation,FT_Stress}
node "$H/make.mjs" > "$L/make.log" 2>&1; node "$H/make.mjs" open debugger > "$L/dbg.log" 2>&1
(EXACT=240 DIR=export-dbg node "$H/exp.mjs" $S 100 > "$L/exp.log" 2>&1; EXACT=240 MODE=release DIR=export node "$H/exp.mjs" $S 100 > "$L/rel.log" 2>&1
 [ -n "$NOFUNC" ] || { node "$H/func.mjs" export > "$L/func-export.log" 2>&1; node "$H/func.mjs" export ipad > "$L/func-ipad.log" 2>&1; node "$H/joy.mjs" > "$L/joy.log" 2>&1; }) &
(EXACT=240 node "$H/ed.mjs" $S play,preview 100 > "$L/ed.log" 2>&1
 [ -n "$NOFUNC" ] || { node "$H/func.mjs" preview > "$L/func-preview.log" 2>&1; node "$H/func.mjs" play > "$L/func-play.log" 2>&1; }) &
wait; echo "ALL DONE"
