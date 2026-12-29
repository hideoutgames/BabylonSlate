#!/usr/bin/env bash
# Measures Haptic before the bug sweep against after it, with one harness.
#   ./sweep.sh setup              the three trees, once (worktrees beside the repository)
#   ./sweep.sh <item> [rounds]    one item, interleaved, then its table (default rounds: 5)
#   ./sweep.sh table <item>       the table again
# Items: frame, frame-js, settle, room, load, twice, large, editor, edits, heap (browser); scripts, scale, node, members (Node)
# Env: SWEEP_DIR (work folder, default ../haptic-sweep beside the repository), AFTER (commit, default dc5cba80f3),
#      TREES (default "before old after" where the old content tells something, else "before after"),
#      SWEEP_SOFTWARE=1 (SwiftShader in place of the machine's GPU), SCENES (comma list, frame: all six, heap: main,world)
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); repo=$(cd "$here/../.." && pwd)
W=${SWEEP_DIR:-$(dirname "$repo")/haptic-sweep}; BEFORE=5ea73ad41c; AFTER=${AFTER:-dc5cba80f3}
if [ "${SWEEP_SOFTWARE:-0}" = 1 ]; then PROJECT=perf-software; GPU=(); else PROJECT=perf-gpu; GPU=(HAPTIC_RENDER_NATIVE_GPU=1); fi
mkdir -p "$W/out"; item=${1:-}; rounds=${2:-5}

setup() {
  local t c
  git -C "$repo" fetch origin main
  for t in before old after; do
    c=$AFTER; if [ "$t" = before ]; then c=$BEFORE; fi
    [ -d "$W/$t" ] || git -C "$repo" worktree add --detach "$W/$t" "$c"
    git -C "$W/$t" reset -q --hard "$c"
    if [ "$t" = before ]; then git -C "$W/$t" apply "$here/patches/before-camera-aspect.patch"; fi
    if [ "$t" = old ]; then # the engine after the sweep, with the Feature Test content from before it
      rm -rf "${W:?}/${t:?}/apps/editor/src/lib/feature-test"
      git -C "$W/$t" checkout -q $BEFORE -- apps/editor/src/lib/feature-test
      git -C "$W/$t" checkout -q "$c" -- apps/editor/src/lib/feature-test/ai.ts # custom composites are refused now
      git -C "$W/$t" apply "$here/patches/old-content.patch"
    fi
    git -C "$W/$t" apply "$here/patches/probe.patch"
    cp "$here"/specs/* "$W/$t/e2e/"
    cp "$here/benches/sweep-content.bench.test.ts" "$W/$t/apps/editor/src/services/"
    cp "$here"/benches/sweep-{writes,tick,prof}.bench.test.ts "$W/$t/packages/runtime/src/"
    cp "$here"/benches/sweep-{anim,materials}.bench.test.ts "$W/$t/packages/render/src/"
    cp "$here/benches/sweep-members.bench.test.ts" "$W/$t/packages/physics/src/"
    (cd "$W/$t" && pnpm install --frozen-lockfile --prefer-offline)
  done
}
# browser <tree> <label> <spec path> <config> [ENV=value ...]
browser() {
  local t=$1 l=$2 spec=$3 config=$4; shift 4; local out="$W/out/$l.$t" s=$SECONDS c=0
  (cd "$W/$t" && env ${GPU[@]+"${GPU[@]}"} HAPTIC_PERF_OUT="$out.json" HAPTIC_PERF_LABEL="$l.$t" "$@" pnpm run test:e2e "e2e/$spec.spec.ts" --config "$config" --project $PROJECT) > "$out.log" 2>&1 || c=$?
  echo "$l $t exit=$c $((SECONDS - s))s"
}
unit() { # <tree> <label> <test file> [ENV=value ...]
  local t=$1 l=$2 file=$3 c=0; shift 3
  (cd "$W/$t" && env "$@" pnpm test "$file") > "$W/out/$l.$t.log" 2>&1 || c=$?; echo "$l $t exit=$c"
}
bundle() { # <tree> <bench path>: Vitest's module getters make calls about four times as dear, so these run bundled
  local n; n=$(basename "$2" .bench.test.ts); mkdir -p "$W/shim"
  cat > "$W/shim/vitest.mjs" <<'S'
const jobs = [], befores = [], afters = [];
export const it = (name, run) => jobs.push(run); export const test = it; export const beforeAll = (f) => befores.push(f); export const afterAll = (f) => afters.push(f);
export const describe = (name, run) => run(); describe.skipIf = () => describe; export const expect = () => ({ toEqual() {}, toBe() {}, toHaveLength() {} });
setTimeout(async () => { for (const f of befores) await f(); for (const f of jobs) await f(); for (const f of afters) await f(); process.exit(0); }, 0);
S
  (cd "$W/$1" && node "$(ls -d node_modules/.pnpm/esbuild@*/node_modules/esbuild/bin/esbuild | tail -1)" "$2" --bundle --format=esm --platform=node --target=node22 --minify-syntax \
    --define:import.meta.env.DEV=false '--define:process.env.NODE_ENV="production"' "--alias:vitest=$W/shim/vitest.mjs" --loader:.wasm=binary \
    "--banner:js=import { createRequire } from 'node:module'; const require = createRequire('$W/$1/packages/physics/package.json');" "--outfile=$W/$1/packages/physics/b.$n.mjs" --log-level=error)
}
order() { # <round> <trees...>: each round starts with another tree
  local r=$1; shift; local a=("$@") n=$# i; for ((i = 0; i < n; i++)); do echo "${a[$(((i + r - 1) % n))]}"; done
}
table() { python3 "$here/summary.py" "$W/out" "$1"; }

three="${TREES:-before old after}"; two="${TREES:-before after}"
PLAY=(HAPTIC_PERF_FEATURE_TEST=1 HAPTIC_PERF_SAMPLES=2 HAPTIC_PERF_SAMPLE_MS=8000 HAPTIC_PERF_EDITOR_SAMPLES=1 HAPTIC_PERF_WARMUP_MS=6000 HAPTIC_PERF_SETTLE_MS=4000 HAPTIC_PERF_LIVE_HEAP=1)
case "$item" in
  setup) setup; exit ;;
  table) table "${2:?item}"; exit ;;
  frame|frame-js) # frame: with the real draws; frame-js: WebGL draws stubbed, so frame CPU is the engine's own script
    stub=(); if [ "$item" = frame-js ]; then stub=(HAPTIC_PERF_STUB_DRAWS=1); fi
    for r in $(seq "$rounds"); do for s in $(echo "${SCENES:-main,stress,world,lights,occlusion,2d}" | tr , ' '); do for t in $(order "$r" $three); do
      browser "$t" "$item$r-$s" feature-test-perf-route playwright.perf.config.ts "${PLAY[@]}" ${stub[@]+"${stub[@]}"} HAPTIC_PERF_SCENES="$s"; done; done; done ;;
  settle) # the editor's frames in four windows of 8 s from the moment a Scene shows: how long the warm-up slows it
    for r in $(seq "$rounds"); do for t in $(order "$r" $two); do
      browser "$t" "settle$r" feature-test-perf-route playwright.perf.config.ts "${PLAY[@]}" HAPTIC_PERF_SCENES="${SCENES:-world}" HAPTIC_PERF_EDITOR_SAMPLES=4 HAPTIC_PERF_SAMPLES=1 HAPTIC_PERF_LIVE_HEAP=0; done; done ;;
  room) # the synthetic room at two sizes: movers, still, spawns; STUB=1 stubs the draws
    for r in $(seq "$rounds"); do for z in "200 500 2" "1000 3000 8"; do read -r movers still spawns <<< "$z"; for t in $(order "$r" $two); do
      browser "$t" "room$r-$movers" play-performance-route playwright.perf.config.ts HAPTIC_PERF_ROUTE=1 HAPTIC_PERF_MOVERS="$movers" HAPTIC_PERF_STILL="$still" HAPTIC_PERF_SPAWNS="$spawns" HAPTIC_PERF_QUALITY=medium HAPTIC_PERF_WARMUP_MS=5000 HAPTIC_PERF_SAMPLES=1 HAPTIC_PERF_SAMPLE_MS=8000 HAPTIC_PERF_STUB_DRAWS="${STUB:-0}"; done; done; done ;;
  load) for r in $(seq "$rounds"); do for t in $(order "$r" $three); do
      browser "$t" "load$r" feature-test-load-route playwright.perf.config.ts HAPTIC_PERF_LOAD=1 HAPTIC_PERF_SCENES=main,world,lights,occlusion,2d,stress HAPTIC_PERF_SETTLE_MS=6000; done; done ;;
  twice) # two Plays of the main scene in one session: the scripts compiled cold, then cached
    for r in $(seq "$rounds"); do for t in $(order "$r" $three); do
      browser "$t" "twice$r" feature-test-perf-route playwright.perf.config.ts HAPTIC_PERF_FEATURE_TEST=1 HAPTIC_PERF_SCENES=main HAPTIC_PERF_PLAYS=2 HAPTIC_PERF_SAMPLES=1 HAPTIC_PERF_SAMPLE_MS=5000 HAPTIC_PERF_EDITOR_SAMPLES=1 HAPTIC_PERF_WARMUP_MS=5000 HAPTIC_PERF_SETTLE_MS=3000 HAPTIC_PERF_REOPEN=0; done; done ;;
  large) # needs `scale` first: it generates the projects
    for r in $(seq "$rounds"); do for t in $(order "$r" $two); do
      browser "$t" "large$r" large-project-route playwright.perf.config.ts HAPTIC_PERF_PROJECT="$W/scale/$t/copies-10" HAPTIC_PERF_STEPS=rescan,search,save,reopen; done; done ;;
  editor) for r in $(seq "$rounds"); do for t in $(order "$r" $two); do browser "$t" "editor$r" sweep-editor e2e/sweep.config.ts; done; done ;;
  edits) for r in $(seq "$rounds"); do for t in $(order "$r" $two); do browser "$t" "edits$r" editor-edit-profile playwright.perf.config.ts VITE_REACT_PROFILING=true; done; done ;;
  heap) for r in $(seq "$rounds"); do for t in $(order "$r" $two); do
      browser "$t" "heap$r" feature-test-heap-route playwright.perf.config.ts HAPTIC_PERF_HEAP=1 HAPTIC_PERF_SCENES="${SCENES:-main,world}" HAPTIC_PERF_HEAP_MS=20000; done; done ;;
  scripts) for r in $(seq "$rounds"); do for t in $(order "$r" $three); do : > "$W/out/scripts$r.$t.jsonl"
      unit "$t" "scripts$r" apps/editor/src/services/sweep-content.bench.test.ts SWEEP_OUT="$W/out/scripts$r.$t.jsonl"; done; done ;;
  scale) for r in $(seq "$rounds"); do for t in $(order "$r" $two); do
      keep=(); if [ "$r" = 1 ]; then mkdir -p "$W/scale/$t"; keep=(HAPTIC_SCALE_DIR="$W/scale/$t"); fi
      unit "$t" "scale$r" apps/editor/src/services/project-scale.bench.test.ts ${keep[@]+"${keep[@]}"} HAPTIC_SCALE_BENCH=1 HAPTIC_SCALE_OUT="$W/out/scale$r.$t.json"; done; done ;;
  node) # variable writes, animation, Material builds (both trees build the Materials from before the sweep) and the tick
    m="$W/out/materials.before.jsonl"
    if [ ! -f "$m.materials.json" ]; then unit before materials apps/editor/src/services/sweep-content.bench.test.ts SWEEP_OUT="$m"; fi
    for t in $two; do for b in runtime/src/sweep-writes runtime/src/sweep-tick render/src/sweep-anim render/src/sweep-materials; do bundle "$t" "packages/$b.bench.test.ts"; done; done
    loads=${LOADS:-still,movers,churn,bodies,walkers,walkers2d,ranges,tweens,traces,families,flicker,brains,animated,chasers,events,graphs,code,delays,globals,bursts,carrier,zone,bodies2d,readouts,oneTree,feed,numbers,hud,menus,hudChurn,layerBodies}
    for r in $(seq "$rounds"); do for t in $(order "$r" $two); do : > "$W/out/node$r.$t.jsonl"
      for b in writes anim materials; do
        (cd "$W/$t" && SWEEP_MATERIALS="$m.materials.json" SWEEP_OUT="$W/out/node$r.$t.jsonl" node "packages/physics/b.sweep-$b.mjs" > "$W/out/node$r.$t.log" 2>&1) || echo "sweep-$b $t failed"; done
      (cd "$W/$t" && HAPTIC_TICK_BENCH=1 HAPTIC_TICK_BENCH_LOADS="$loads" HAPTIC_TICK_BENCH_OUT="$W/out/node$r.$t.json" node packages/physics/b.sweep-tick.mjs > "$W/out/tick$r.$t.log" 2>&1) || echo "sweep-tick $t failed"
      echo "node$r $t"; done; done ;;
  members) for t in $two; do bundle "$t" packages/physics/src/sweep-members.bench.test.ts; done
    for r in $(seq "$rounds"); do for t in $(order "$r" $two); do : > "$W/out/members$r.$t.jsonl"
      (cd "$W/$t" && SWEEP_OUT="$W/out/members$r.$t.jsonl" node --expose-gc packages/physics/b.sweep-members.mjs > "$W/out/members$r.$t.log" 2>&1) || echo "members $t failed"; done; done ;;
  *) sed -n '2,9p' "$0"; exit 2 ;;
esac
table "$item"
