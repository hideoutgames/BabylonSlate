#!/bin/bash
# floor.sh <name> <tree> <art dir> <port> : the checker floor compressed, with compression held back, and as Pixel Art with Mipmaps on.
H=$(cd "$(dirname "$0")" && pwd); WORK=${WORK:-${TMPDIR:-/tmp}/haptic-export-pass}; export TREE=$2 ART=$3 PORT=$4; O=$WORK/floor-$1; mkdir -p "$O"
OUT=$O node "$H/make.mjs" > "$O/make.log" 2>&1; for c in normal pending pixel; do rm -rf "$O-$c"; mkdir -p "$O-$c"; cp -R "$O/prof" "$O-$c/"; done
OUT=$O-normal node "$H/tex.mjs" > "$O-normal/log" 2>&1; HOLD=basis/encode-worker MODES=play OUT=$O-pending node "$H/tex.mjs" > "$O-pending/log" 2>&1; CASE=pixel OUT=$O-pixel node "$H/tex.mjs" > "$O-pixel/log" 2>&1
for c in normal pending pixel; do node "$H/patch-colour.mjs" 560,400,160,6 "$O-$c"/pic-main-{tex-play,tex-preview,export}.png; done
