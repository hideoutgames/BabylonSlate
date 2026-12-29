# Handoff: rendering

Not for merging. Take real work by sha. "Main" is `dc5cba80f3be5f03bc9b0b51ef35d3dd5ca440f8` throughout.

The task was to test and fix rendering, materials, particles, water and world building, then to find why the picture test `e2e/play-repeated-frames.spec.ts` fails in CI now and then. Rules in force: small fixes with a test that fails first; behaviour choices go to the user; no pull request and no merge without the go-ahead.

## Do this first

**Take `8a2e10e8ce`. Main's e2e (5) is red without it.** It is two commits directly on main, tests only:

| Commit | What it does | State |
| --- | --- | --- |
| `b0b69fb27a` | `play-paused-context-loss.spec.ts` waits for the ball lit by the room | Finished, not reviewed by the coordinator |
| `8a2e10e8ce` | The picture comparisons leave the page's controls out | Finished to the coordinator's written specification, not reviewed |

Next step: put exactly these two on a branch from main, open the pull request, and check in CI that `play-repeated-frames.spec.ts` passes on its first try in e2e (1) and e2e (5). CI has not run them yet.

## What is on the branch `agent/bugsweep-render-q7m2`

Everything I made earlier is in main, except what is listed here. The branch's history shows more commits as unmerged; their content reached main under other shas, so do not take them: `59d99c32e5`, `b88e83ed2c`, `98b09f6285`, `b07d9eb92a`, `38af4dca85`, `91f529d0d1`, `e9e7fb9c94`, `344fd60bd1`, `319b6f89b6`, `d7f631b8fb`. In main they are:

- `7ccecba878`: world Gravity in a Particle Graph without a vector per particle
- `576d66e8f5`: a newborn particle drawn as born when its update divides by Delta Time
- `a2d3988ef8`: the GPU test of two-sided Materials on mirrored meshes and thin instances
- `05e450f420` and `35151518b2`: the message of a failed picture comparison

NOT merged:

| Commit | What | State |
| --- | --- | --- |
| `b0b69fb27a`, `8a2e10e8ce` | See above | Ready |
| `51d382190d` | Water Depth Fade measures the real depth | HELD for the user |
| `dd4286826c` | Normal Map follows stored tangents | HELD for the user |

Do not merge the branch head: it contains both held changes and this folder.

## The two held changes

Both wait for the user's go-ahead. The user has seen the pictures and my recommendation (yes to both) and had not answered at the time of writing. The coordinator had read my reports, not yet the diffs. Checked: each cherry-picks onto `8a2e10e8ce` without a conflict, alone or both in the order below.

### Water Depth Fade: `51d382190d`

- **Before:** the measured depth was capped by an estimate from the distance to the water's edge. A floor 100 cm down, 2.6 m from the edge of a body 150 cm deep, read as 68 cm.
- **After:** where the scene behind the water is seen, Depth is the measured depth, straight down. Over open sky the estimate stays. Terrain known under the water still caps it; the coordinator agreed to that.
- **Test:** `e2e/water-depth.spec.ts`, which fails without the change.
- **Feature Test pictures** (FT_World in the editor viewport, Medium quality, one picture per view and side: lake, river, ocean, shore, dry dock, puddle): nothing visible changes. The river differs by more than 4 of 255 levels in 0.43% of its picture, by 16 at most.
- **Steep pool pictures** (10 x 10 m, tiled, built-in water at its defaults, one picture per depth and side): clearly darker. No starter has such a pool.

| Pool depth | Changed area | Mean brightness change there (of 255) | Largest darkening |
| --- | --- | --- | --- |
| 1.5 m | 37% | -17 | -39 |
| 3 m | 37% | -31 | -74 |
| 5 m | 37% | -47 | -143 |

- To make a pool paler again, raise the Water asset's Depth Color Distance (default 650). Of 975, 1300, 1950 and 2600, the closest to the old look was 1950 for the 1.5 m pool and 2600 for the other two. None restores it exactly.
- **Question put to the user:** does the measured depth go in with the default left at 650?

### Stored tangents: `dd4286826c`

- **After:** Normal Map bends along a mesh's stored tangents and their handedness. A mesh without tangents runs the same code as before. If the node's UV pin is wired to anything but an unchanged UV node, the frame still comes from that UV.
- **Test:** `e2e/normal-map-tangents.spec.ts`, 14 cases within 1.5 degrees.
- **Pictures** (Khronos samples Avocado and BoomBox, lit, one picture per side): a small change at UV seams, at most 15 and 23 of 255 levels. 0.11% and 0.05% of the picture change by more than 8 levels. In NormalTangentMirrorTest, stored and derived directions are at most 1.4 degrees apart over 78,730 pixels.
- No starter picture can change: their only Normal Map node is on a Decal, which keeps its own path.
- Memory: no extra bytes, since tangents were already uploaded. Shader cost was read from the code, not timed.
- Not tested: merged meshes.
- **Question put to the user:** does the change go in as pictured?

After either is released: cherry-pick it onto main, run the render, shader-graph and docs tests, `e2e/water-depth.spec.ts` or `e2e/normal-map-tangents.spec.ts`, and the other water or material specs. On `51d382190d` 7979 unit tests and 24 e2e tests passed; on `dd4286826c` 19 e2e tests passed. Neither was rerun on today's main.

## The intermittent picture test

**What CI showed on main** (`play-repeated-frames.spec.ts:101`, all three tries alike): 1 of 921600 pixels, at (1206, 31), went from 174,176,177 to 175,177,178 and stayed so. It lies under the icon of the Debug Tools button (`play-tools-open`), which the page draws over the canvas. The game's own picture was not shown to differ.

**The fix:** `canvasShot` in `e2e/canvas-pixels.ts` takes the screenshot with every element hidden that neither is nor holds a canvas. All three Play comparisons and `viewport-repeated-frames.spec.ts` use it. The comparison stays exact. The viewport spec's two checks that an edit makes the picture differ use it too: with the old capture they would always pass.

**Known about the button:** closing the console un-presses it, and `transition-colors` fades it back. Of 43 captures after three console commands, only the one right after the first command differed; the next, 327 ms later, and all others equalled the one from before. Its resting style was identical before and after, so I found no lasting fault of the page.

**Not known:** why CI's change lasts. I never reproduced it. The fade is too short to explain it. A guess, not measured: the browser rasterises the icon again after the fade and rounds one antialiased pixel differently, depending on the processor.

**Ruled out here** (software renderer; every picture equal):

| Tried | Count |
| --- | --- |
| One core, `3a84cd5a` | 8 of 8 tests |
| Two cores with 2 busy loops, `3a84cd5a` | 20 of 20 tests |
| Browser already used by pixel-art, mirror and context-loss specs | 11 tests, 17 comparisons |
| Pictures after console commands, idle and loaded | 100 of 100 |
| Pictures directly after a command, smaller and faster view | 80 of 80 |
| CI's own test order, `3a84cd5a` | 4 full replays, 12 comparisons |
| CI's own test order, `7cc0e671` | 3 full replays and one extra sequence, 10 comparisons |

- Ten replays per commit were planned; I stopped when CI's message named the cause.
- Nothing arrives late in the minimal project: in 45 s after the load, no program link, upload or allocation.
- No product commit accounts for it: in CI, 0 of 10 first tries failed up to `944c45e0b1` and 4 of 8 from `7cc0e67155`, and the only commit between them changes CI scripts.
- Lack of CPU does not: the failing tries were among the fastest.

**The context-loss test (`b0b69fb27a`)** is a separate fault, found during the replays, where it failed twice, once on each commit. When Play reports loaded, the canvas still shows the load's last, black frame for about 215 ms (6 of 6 traces), and the old check took that black for the lit ball. Showing that frame is by design. With the frames held for 1.5 s after the load, the old check failed 6 of 6 and the new one passed 6 of 6. Without the hold both passed 10 of 10. This is not the cause of the picture test's failure.

**Checks on `8a2e10e8ce`:** the three specs, 3 repeats each, 12 of 12 passed. ESLint and types clean. `scripts/*.test.mjs`: 278 of 279 passed. `scripts/agent-wait.test.mjs` had one failure ("local preserves argument boundaries"), and the file also has one failure on main in the same container. I did not look into it.

## Open, not started

- `e2e/play-frame-cost.spec.ts` (lines 222 to 230 on main) compares Play pictures that include the toolbar, also after console commands. It could use `canvasShot`.
- The glTF importer does not wire a normal texture's second UV set or texture transform into Normal Map's UV pin. Read in the code, not reproduced.
- A visible band between far water and the sky in FT_World's Play. The sky darkens towards the ground colour just under the horizon (`sky-shader.ts`), while fog takes one averaged colour (`atmosphere-sky.ts`). No change was decided.
- Low severity, noted during testing and not checked again since: a Render Target Capture shows a Mirror black until the main camera has seen that Mirror; `FT_MatTextMultiply` gets an empty thumbnail; Compiler Results lists a missing input twice for recursive Material Functions; the Skybox Cubemap Size field cuts off 100000; duplicating FT_World reports a timeline clip name collision.

## Harnesses

All in `harness/`, run from the repository root. I ran each once from a clean checkout before this commit, on Linux with the software renderer. I never ran any of them on a real GPU.

**Specs** (copy, run, delete):

```sh
cp handoff/rendering/harness/forced-pixel.ts e2e/zz-forced.spec.ts
cp handoff/rendering/harness/held-after-load.ts e2e/zz-held.spec.ts
pnpm test:e2e zz-forced zz-held --project desktop-chrome --trace off
OLD_CHECK=1 pnpm test:e2e zz-held --project desktop-chrome --trace off   # fails: the check before b0b69fb27a
rm e2e/zz-forced.spec.ts e2e/zz-held.spec.ts
```

- `forced-pixel.ts` needs `8a2e10e8ce`. Read its printed lines, since it asserts little: "BUTTON whole page" must differ, "BUTTON new capture" must say EQUAL, "GAME new capture" must differ in 1 pixel. Its second position, (1206, 31), assumes the 1280 x 720 view.
- `held-after-load.ts` shows the race of the context-loss test.

**Pictures of the held changes** (check out a branch with the change; the page modules import engine sources through the dev server):

```sh
cp handoff/rendering/harness/pool.ts apps/editor/src/testing/zz-pool.ts
cp handoff/rendering/harness/tangents.ts apps/editor/src/testing/zz-tangents.ts
(cd apps/editor && VITE_TEST_MODE=true npx vite --port 5199 --strictPort)   # in a second terminal
node handoff/rendering/harness/page-shots.mjs pool test-results/shots '[["pool-500",500,[0,420,-1000],[0,-60,60],{}],["pool-500-1950",500,[0,420,-1000],[0,-60,60],{"depthColorDistance":1950}]]'
node handoff/rendering/harness/page-shots.mjs tangents test-results/shots '[["after","Avocado.glb",{"dir":[0,0,1],"lit":true}],["before","Avocado.glb",{"dir":[0,0,1],"lit":true,"strip":true}]]'
python3 handoff/rendering/harness/picture-diff.py test-results/shots/before.png test-results/shots/after.png
rm apps/editor/src/testing/zz-*.ts
```

- Pool: the numbers are depth in cm, eye and target. For "before", run the same command on a checkout without `51d382190d`. It redrew my 5 m "after" picture exactly.
- Tangents: `strip` removes the stored tangents, which gives the old look on the same checkout; no `lit` shows the normals as colours. The models are not in the repository: get `Avocado.glb`, `BoomBox.glb` and `NormalTangentMirrorTest.glb` from the Khronos glTF-Sample-Assets repository, `Models/<name>/glTF-Binary/`. The new run was seen to work; I did not tune its camera to the figures above.
- `picture-diff.py` needs Pillow and numpy.

**On the Mac's GPU:**

- `HAPTIC_RENDER_NATIVE_GPU=1` makes `page-shots.mjs`, `play-repeated-frames.spec.ts`, `viewport-repeated-frames.spec.ts` and `forced-pixel.ts` leave out the software renderer's arguments. The specs ignore it when `CI` is set. The headless browser of the default configuration may still draw in software without them, so the `perf-gpu` project of `playwright.perf.config.ts` is the way to a real GPU; its `testMatch` does not list these specs, so add them to it in a scratch change. Check the WebGL renderer string before trusting a run.
- `play-paused-context-loss.spec.ts`, `water-depth.spec.ts`, `normal-map-tangents.spec.ts` and `held-after-load.ts` always ask for the software renderer: remove their `test.use` line of `SOFTWARE_GL_ARGS` in a scratch copy.
- Every colour, level and timing above comes from the software renderer. Expect a level or two of difference on a GPU, and far shorter times.
