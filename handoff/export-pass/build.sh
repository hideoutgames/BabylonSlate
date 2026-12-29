#!/bin/bash
# build.sh <tree> <art dir> : the editor and the player of a checkout, built as the browser specs need them.
set -e; A=$2; cd "$1"; export VITE_TEST_MODE=true; pnpm install --frozen-lockfile
pnpm --filter player exec vite build; pnpm --filter editor exec vite build --outDir "$A" --emptyOutDir; cp -R apps/player/dist "$A/player"; echo "build complete"
