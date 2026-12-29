# Handoff: what the bug sweep cost (performance)

This folder is for the next agent only. Do not merge it. Nothing in it is needed by the product.

## The task

Measure Haptic before the sweep and after it with the same harness, find every place that got slower or heavier, name the change that did it, fix only what is a clear gain that no user sees, and report one table: medians, spreads, change, and whether software rendering can be trusted for it.

- Before: `5ea73ad41c`. After: `dc5cba80f3` (main, with the sixth batch).
- Batch merges, for bisecting: `a025ae36`, `bbb0755d`, `253b9484`, `944c45e0`, `7cc0e67155`, `3a84cd5a8f` (fifth), `dc5cba80f3` (sixth).
- Rules agreed: one thing at a time on the machine; interleave the trees; five runs each; a difference is real only when it is larger than the spread of both; no test or threshold is changed to look faster. If another regression turns up above the spread, name the commit range and ask before fixing it.

"Before" always carries the one fix `patches/before-camera-aspect.patch`: until the sweep, the camera of a Play view kept the aspect of an older canvas size. Without the fix the two builds draw a different picture and the frame numbers do not compare.

## State of the code

Everything I changed is merged. My branch has nothing that main lacks, except this folder.

| Commit on main | What it does |
| --- | --- |
| `116bc98284` | Set variable on a component looks its range and options up in maps; Set Light Intensity makes no arrays |
| `3a1561ce7a`, `82dfc0cfb1` | An engine component's Code members are compiled when a class first uses one; the reference says so |
| `2313bac7d6`, `26a2a676e2` | The selection warm-up listens to the Scene from its first step only, so it no longer holds meshes a load disposed |
| `b56f977df7`, `ad3a387c8f`, `b31a939b50` | Earlier scripting fixes, not performance |

Nothing is held. No open pull request belongs to this work.

## Rerun it: one command per item

From a fresh checkout, with Node, pnpm and Python 3. On the Mac the scripts use the real GPU by default: Playwright project `perf-gpu` with `HAPTIC_RENDER_NATIVE_GPU=1`. `SWEEP_SOFTWARE=1` goes back to SwiftShader. Playwright's Chromium for the repository's pinned version must be installed.

```sh
cd handoff/performance
./sweep.sh setup          # three worktrees in ../haptic-sweep beside the repository
SCENES=main ./sweep.sh frame   # a first check that the GPU is used: read "adapter" in ../haptic-sweep/out/frame1-main.after.json
```

| Command | What it measures | On a GPU |
| --- | --- | --- |
| `./sweep.sh frame` | Six Feature Test scenes in the editor and in Play, with real draws: frame CPU, fps, boot, heap, programs | Replaces every frame, boot and scene ready time below |
| `./sweep.sh frame-js` | The same with WebGL draws stubbed: the engine's own script only | Compare with the numbers below |
| `./sweep.sh room` | Synthetic room, 200 and 1,000 movers (`STUB=1` stubs the draws, as below) | Replaces |
| `./sweep.sh load` | Cold load: programs and their compile time per scene | Replaces the times; counts stand |
| `./sweep.sh twice` | Two Plays of main in one session: scripts cold, then cached | Replaces |
| `./sweep.sh scripts` | Script compile cold and warm, and creating the Feature Test (Node) | No GPU involved |
| `./sweep.sh scale` | Open, rescan, search, save, rename, export of a small and a large project (Node) | No GPU involved |
| `./sweep.sh large` | The large project in the browser. Run `scale` first, it generates the projects | Replaces |
| `./sweep.sh editor` | First selection left alone and at once, Prefab, warm-up, memory | Replaces the times |
| `./sweep.sh edits` | React commit cost per edit (profiling build) | Replaces |
| `./sweep.sh heap` | Live heap growth per minute in the editor and in Play, main and world | Stands on either |
| `./sweep.sh node` | Variable writes, animation, Material builds, the tick with 31 kinds of content | No GPU involved |
| `./sweep.sh members` | The Code member table: time and memory | No GPU involved |

A second argument sets the rounds: `./sweep.sh frame 3`. Every item ends with its table; `python3 summary.py ../../../haptic-sweep/out <item> '<regular expression>'` filters it. `*` marks a difference larger than both spreads. Items marked with three trees also run `old`: the engine of today with the Feature Test content from before the sweep, which tells engine cost from content the sweep added.

Other tools: `specs/sweep-names.spec.ts` with `compare-draws.py` counts draws by mesh and pass; `specs/sweep-diag.spec.ts` logs one scene's Play state per second; `heap/*.mjs` compare two heap snapshots (`SWEEP_SNAPSHOT_READY` and `SWEEP_SNAPSHOT` name the files `sweep-editor.spec.ts` writes, before and after its idle window); `patches/probe.patch` slows one readiness poll that disturbed the view it waited for and adds frame CPU to the room route.

What to know before measuring:

- Take no snapshot in a run whose heap or times count: it changes both.
- Do not set `HAPTIC_PERF_QUALITY` on the stress scene: the route hung with it here.
- The `streamed` tick workload stops when bundled, so it is left out of `node`.
- Do not time `node` items through Vitest: its module getters make calls about four times as dear.

**Not tested:** `sweep.sh` is the scripts I ran, rewritten to be portable. Its order, table and syntax are checked; it has not run end to end, and nothing here has run on macOS.

## What stands and what a GPU run must replace

All numbers were taken on a shared 4-core Linux machine with SwiftShader and Chromium 159 (the repository pins a newer one). The machine has slow spells of up to 1.6 times, so read the lowest value beside the median.

- **Stand as they are:** live heap, bytes of textures and buffers, program, texture and draw counts, storage calls, member counts, allocated KB per tick.
- **Stand as ratios, not as absolute values:** the Node benchmarks and frame CPU with draws stubbed. They are script time of this machine.
- **Must be replaced:** every time with drawing or shader compilation in it: scene ready, Play boot, first selection, warm-up settling, project create and open, cold load, fps, editor frame CPU. Software rendering also takes the cores the script needs.
- **Never measured:** GPU time of any pass, real driver cost of draws, compile time on Metal or D3D, Safari's engine, an iPad, thermal behaviour.

Each run's value is in `results/*.json` as `{ "name": { "commit": [values] } }`.

## Numbers so far

Median [lowest..highest], n = runs.

### Final build, `dc5cba80f3` (queue still running)

<!-- final -->
Main scene, the runs done when this was written. "Old content" is the final engine with the Feature Test from before the sweep.

| | Before, n1 | Final engine, old content, n2 | Final, n2 |
| --- | --- | --- | --- |
| Editor heap, MB | 149.1 | 157.8 [157.6..157.9] | 157.3 [157.1..157.5] |
| Play heap, MB | 225.4 | 233.7 [232.5..234.8] | 233.8 [233.0..234.5] |
| Play frame CPU, draws stubbed, ms | 12.1 | 12.3 [11.7..12.8] | 13.4 [13.2..13.6] |

If this holds, main's extra frame time is content the sweep added and not the engine, and the extra heap is the engine. A last commit in this folder brings the finished table.
<!-- /final -->

### Interim build, `3a84cd5a8f` against before, n5 each

`results/frame-interim-3a84cd5a8f.json`. Draws stubbed.

| Scene | Editor heap MB | Play heap MB | Play frame CPU ms | Programs in Play |
| --- | --- | --- | --- | --- |
| main | 148.2 to 158.8 (+7 %, real) | 225.7 to 236.4 (+5 %, real) | 12.8 [12.2..15.1] to 14.4 [12.4..15.3] | 59 to 60 |
| stress | 118.0 to 126.8 (+7 %, real) | 159.9 to 167.1 (+5 %, real) | 6.18 [5.64..7.84] to 6.38 [5.68..8.20] | 17 to 16 |
| world | 110.5 to 117.7 (+7 %, real) | 132.8 to 142.7 (+7 %, real) | 5.99 [4.85..6.91] to 5.81 [5.19..6.80] | 21 to 19 |
| lights | 90.9 to 99.4 (+9 %, real) | 104.1 to 112.7 (+8 %, real) | 1.34 [1.13..1.62] to 1.55 [1.39..1.96] | 14 to 16 (real) |
| occlusion | 96.0 to 103.9 (+8 %, real) | 115.4 to 122.6 (+6 %, real) | 1.92 [1.38..2.26] to 2.07 [1.43..2.54] | 15 to 16 |
| 2d | 90.6 to 97.3 (+7 %, real) | 111.4 to 118.6 (+6 %, real) | 2.57 [2.27..2.98] to 2.35 [2.10..3.04] | 23 to 22 |

No frame CPU difference is larger than the spreads. Lights draws 16 instead of 12 meshes per frame. Scene ready and Play boot show no real difference.

Synthetic room, n5: frame CPU at 200 movers 9.3 [8.6..13.4] to 12.5 [8.1..14.8] ms, at 1,000 movers 41.8 [31.2..49.1] to 43.0 [32.5..49.7] ms; fps at 1,000 movers 19.6 [18.8..27.3] to 19.5 [18.1..23.4]. Not real by the rule, but 200 movers was higher in four of five pairs: watch it.

### Editor, n5 each

`results/editor-first-selection.json`: before, `3a84cd5a8f`, and my branch with the memory fixes that are now on main.

| | Before | `3a84cd5a8f` | With the fixes |
| --- | --- | --- | --- |
| First selection, Scene left alone, ms to selected | 944 [817..979] | 106 [104..118] | 111 [103..116] |
| The same, to outlined | 1,201 [1,065..1,277] | 132 [129..148] | 140 [128..142] |
| First selection at once, ms to selected | 1,099 [1,015..1,155] | 826 [197..978] | 233 [222..834] |
| First selection in a Prefab, ms | none within 30 s | 65 [60..70] | 66 [65..78] |
| Programs linked by the first selection | 9 | 0 | 0 |
| Warm-up settled after, s: starter, Prefab, Feature Test | no warm-up | 1.3, 3.1, 13.2 | 1.8, 3.6, 13.7 (ranges overlap) |
| Main thread task time in the 20 s after a load, starter, s | 5.5 [5.1..6.4] | 7.6 [6.6..8.8] | 7.6 [7.3..8.2] |
| Feature Test editor heap when ready, MB | 137.0 [136.8..137.1] | 145.7 [145.4..145.8] | 139.6 [139.5..139.7] |
| The same after 20 s, MB | 142.2 [142.0..142.3] | 152.5 [151.9..152.6] | 150.7 [150.4..150.7] |
| Starter heap after 20 s, MB | 68.0 | 71.5 | 71.5 |
| Starter textures, MB | 99.3, then 101.6 once selected | 101.6 | 101.6 |
| Programs held in the Feature Test after 20 s | 124 | 140 | 140 |
| Project usable, s | 6.45 [6.38..6.69] | 6.42 [6.27..6.71] | 6.45 [6.03..6.64] |
| Feature Test created, s | 5.18 [4.94..5.25] | 5.57 [5.20..6.08] | 5.65 [5.21..5.83] |
| Feature Test main ready, s | 22.3 [21.3..25.0] | 24.5 [20.9..26.7] | 23.6 [23.5..26.0] |

"At once" has two outcomes, depending on whether the click meets the warm-up, so its medians do not compare.

### Code member table, n7 each (Node, `results/member-table.json`)

| | Before | `7cc0e67155` | Fifth batch | With `3a1561ce7a` |
| --- | --- | --- | --- | --- |
| Members | 366 | 1,489 | 1,408 | 1,408 |
| First use, ms | 92 [79..96] | 306 [294..315] | 306 [289..368] | 81 [76..116] |
| Kept, MB | 1.4 | 5.1 | 4.9 | 2.6 |

### Node benchmarks, n9 each (`results/node.json`)

Before, `7cc0e67155`, fifth batch at `cab7058e90`. `dc5cba80f3` has not been measured here: rerun `./sweep.sh node`.

| | Before | `7cc0e67155` | `cab7058e90` |
| --- | --- | --- | --- |
| 100,000 changing writes, ranged component property, ms | 6.7 [6.2..10.0] | 9.7 [9.4..10.7] | 13.2 [12.5..25.8] |
| 100,000 writes, project component | 6.6 [6.2..11.9] | 7.8 [7.6..13.2] | 10.3 [9.8..18.4] |
| 100,000 held writes, list property | 6.4 [5.6..10.1] | 7.6 [7.3..16.2] | 15.2 [13.8..18.8] |
| 100,000 Set Light Intensity | 5.5 [4.9..8.6] | 12.3 [10.2..24.0] | 14.3 [12.3..26.6] |
| 100,000 sprite tints | 19.7 [17.9..43.0] | 24.5 [20.5..49.4] | 38.7 [36.6..65.2] |
| 100,000 text strings | 24.1 [23.1..40.8] | 27.0 [23.6..35.7] | 33.0 [29.6..58.9] |
| 100 graphs, crossfade, evaluate, ms | 0.66 [0.57..0.96] | 0.78 [0.77..1.14] | 1.00 [0.84..1.35] |
| 100 graphs, interrupted blends, evaluate, ms | 0.58 [0.54..0.79] | 0.66 [0.63..0.95] | 1.21 [1.00..1.55] |
| 100 graphs, interrupted blends, pose, ms | 2.9 [2.8..8.9] | 2.9 [2.7..4.8] | 5.3 [4.5..9.3] |
| Tick, 60 animated characters, ms | 0.37 [0.34..0.55] | 0.42 [0.39..0.65] | 0.44 [0.43..0.69] |
| Allocated per tick, the same, KB | 450 [449..455] | 498 [496..499] | 533 [530..534] |
| Tick, menus, ms | 0.80 [0.73..0.88] | 0.80 [0.77..0.99] | 0.86 [0.82..0.92] |
| Tick, Scene Layer with bodies, ms | 1.32 [1.15..1.65] | 1.25 [1.19..1.84] | 1.29 [1.25..1.48] |
| Tick, 500 Behaviour Trees, 60 ticks, ms | 43.0 [37.1..60.8] | 45.3 [37.8..65.4] | 39.9 [38.2..64.4] |
| Build the Feature Test's Materials, ms | 151 [135..173] | 163 [139..195] | 162 [151..190] |

A write costs about 0.05 microseconds before and 0.08 to 0.13 after. `116bc98284` (measured as `ef3b99a51a`, n7, `results/node-writes-with-ef3b99a51a.json`) brings Set Light Intensity from 14.4 to 7.8 ms and held list properties from 15.6 to 11.8. The animated tick by batch, n10, is in `results/tick-by-batch.json`; its lowest values rise step by step (0.353, 0.350, 0.369, 0.379, 0.403, 0.431 ms), so no single commit did it.

## What was slower or heavier, and why

1. **Heap, +7 to +11 MB in every scene: real.** Found so far: the Code member table (`7f7b6415e0`, now 2.6 instead of 4.9 MB), the warm-up holding disposed meshes (fixed: 520 held before the fix, 35 after, 34 before the sweep, one snapshot each), about 2 MB of selection Materials built ahead of the first selection (which built them anyway), about 1.3 MB of new code. **The rest is unexplained**, and the fixes helped the editor right after a load more than later: 139.6 MB when ready, 150.7 MB after 20 s.
2. **Component writes from scripts, 1.5 to 2 times:** ranges, options and lists are now checked. Correct by design; partly won back in `116bc98284`.
3. **Animated characters, +14 to +28 % tick time, +18 % allocation:** the cost of correct blending, spread over all batches. An option not taken: caching variable names in the animation graph runtime gains only 1 to 3 %.
4. **Interrupted blends, twice the evaluation and pose cost:** by design, they now hold 4 layers instead of 2.
5. **Lights scene, 12 to 16 draws and 14 to 16 programs:** scene content the sweep added is the likely reason; not confirmed yet.

What the sweep bought: the first selection about nine times faster (software times), and one in a Prefab that never came within 30 s.

## Looked at and ruled out

- World's draws, 89 against 115 per frame: not a regression. A captures pass of 53 draws runs on some frames only, and a median lands between. Per pass, the objects drawn are the same.
- Stress paces lower than at `5ea73ad41c`: the camera aspect fix shows the right, wider picture. Compare with the fix on both sides.
- Behaviour Trees with 500 agents and shader length (+0.1 %): no change.
- Material build time, +7 to +8 %: inside the spread.

## Known limit

Once started, the warm-up's change reader is not emptied while a view draws without a pause, for example in Simulate. The change log is bounded at 65,536 entries.

## Unfinished, in order

1. The rest of the queue on `dc5cba80f3`: frame (main n5 on three trees, other scenes n3), room, script compile, cold load, Play twice, project scale, large project, heap, editor, edits. Results arrive in this file if this machine lasts; otherwise rerun the items above, best on the GPU.
2. Explain the remaining heap growth. Next step: `SWEEP_SNAPSHOT_READY` on `before` and `after`, then `heap/compare-types.mjs` and `heap/compare-holders.mjs`. Start with the `old` tree if its heap is still as high as `after`: the content is then ruled out.
3. Script compile, one run only so far: cold 0.96 to 1.03 s before, 1.33 to 1.38 s at `7cc0e67155`, probably the member table and so fixed. Confirm with `./sweep.sh scripts`.
4. Local Space particles with gravity: `7ccecba878` changed the cost on main and nobody has measured it here.
5. The memory route on a long Play (`e2e/feature-test-memory-route.spec.ts`, project `perf-webkit`) has not run.

## For the person's own hardware

- iPad: stress and main in Play, frame rate and heat after ten minutes; memory after a long Play; the first tap on an actor straight after a Scene opens.
- Desktop GPU: fps and GPU busy time in main, world and stress; the hitch of a first selection; Play start in main.
- Both: whether the 10 to 20 seconds after a Scene opens, in which the warm-up prepares the first selection, feel slower than before.
