# What a running game allocates at every frame

Branch `agent/frame-allocations-s9b1`, cut from `ca5e673697`. No pull request, no issue.

A page that allocates at every frame makes the browser stop it now and then to collect the garbage, and the player sees a hitch. This branch cuts what Play allocates per frame. All changes are meant to give the same results to the last bit; nothing is drawn or simulated in another way.

## Result

Production build, desktop Chromium on a hardware GPU, Play at Medium in steady state, 60 frames a second, 3 runs of 30 s on each side, the three scenes played one after another. Median, with the lowest and highest run.

| Scene | KB a frame on the page, before | after | Change | Minor collections a minute, before | after |
| --- | --- | --- | --- | --- | --- |
| `main` | 486.9 (484.3 to 491.4) | 393.7 (390.3 to 394.4) | -19% | 64 (64 to 66) | 52 (50 to 52) |
| `FT_World` | 322.3 (321.4 to 323.1) | 251.1 (249.8 to 253.8) | -22% | 44 (44 to 44) | 36 (34 to 36) |
| `FT_Stress` | 468.8 (467.5 to 475.1) | 254.6 (248.0 to 258.3) | -46% | 64 (64 to 188) | 166 (166 to 172), explained below |

Much of what is left are boxed numbers: Chromium allocates 12 bytes for a decimal number it stores in an object or hands on. Safari's engine does not. **Without them, which is what an iPad should see, the page's objects fall from 254 to 175 KB a frame in `main` (-31%), from 173 to 109 in `FT_World` (-37%) and from 169 to 57 in `FT_Stress` (-66%)**, from one sampled run of 25 s each. That was not measured on an iPad.

Game workers, KB a frame: `main` 270.7 to 264.1, `FT_World` 278.1 to 275.6, `FT_Stress` 571.1 to 513.7 (-10%), the water contact worker 250.9 to 232.3. A worker's collection does not stop the page.

**`FT_Stress`, whose minor collections went up.** Its memory is in the wake of the two scenes played before it: a few seconds into every "after" run Chromium finishes a full collection (about 20 ms) that the scene change left behind, then works with a small nursery for a while, so its collections are many and short. One of the three "before" runs shows the same. Played alone, 25 s after it loaded, for 60 s (3 runs before, 2 after):

| `FT_Stress` alone, page | Before | After |
| --- | --- | --- |
| KB a frame | 493.9 (419.8 to 495.5) | 204.7 (204.4 to 205.1), -59% |
| Minor collections a minute | 67 (57 to 68) | 27 (26 to 28) |
| Full collections a minute | 0 | 1 to 2, of 4 to 5 ms |
| Time spent collecting, ms a minute | 31.2 (21.6 to 31.5) | 23.5 (21.4 to 25.5) |

The full collections are new here: Chromium starts them itself when a page allocates little, and they fit within a frame. A single pause did not get shorter anywhere: a minor one takes 0.4 to 0.7 ms before and after. In `main` there is a full collection of about 8 ms in some windows before and after.

## What was done, largest first

1. The render change log keeps its places between frames, and snapshot rows are copied through views made once.
2. A vector whose uniform the program does not have is skipped before Babylon makes a list for it, at every bind.
3. Functions asked of every mesh, caster and draw no longer allocate: a function that makes a closure in a rare branch allocates its captured variables at every call, so that branch is a function of its own.
4. A shadow caster's defines are strings kept once. The effects key and the last pass's defines are written only when they change. Render-transformed 2D nodes are posed with kept matrices.
5. Babylon patch, two more hunks, both in files it already touched: mesh stages are run by index, and a node Material's blocks are asked in a loop.
6. Game worker: an animation evaluation empties only maps that hold something, `FrameMap` and `FrameSet` keep their room and are visited by one object, and the water contact's scanlines, impulses, variable names and snapshot origins are kept.
7. The cascades' reach tests get a caster's bounds in a kept array. Snapshot rows and physics poses are classes of their own (`KeptVector`, `KeptRotation`): all `{ x, y, z }` literals of a program share one shape in V8, and one that once held something else has every number written into any other allocated.

Tried and taken out again: a Babylon patch that makes matrices as arrays of doubles. It worked when one scene was played alone. Once another scene had played, V8 turned the arrays back and `FT_Stress` allocated a third more than without it.

## What is left

- Under about 2 percent of the frame each, by site: shadow admission and the shadow controller's closures, the lists of a drawn batch, a mover's world bounds, the worker message handler, a source's list of visible instances (Babylon), the shared outline's upkeep, the water contact field's rebuild, `activeCameras` (Babylon).
- Above 2 percent, not local: Babylon's shadow readiness check joins its defines for each caster (`FT_World`, 3 percent), and binding a texture allocates 32 bytes in a place not found (1 to 2 percent).
- Boxed numbers, Chromium only: Babylon's matrix copies (9 percent of the frame in `main`, 26 in `FT_Stress`), the environment's block (3 to 6 percent; keeping its values in an array was tried and saved nothing), the shadow casters' rows (7 percent in `FT_Stress`), animation poses and bounds (2 to 4 percent each), and the water's footprint with its `Math.hypot` (17 percent in `FT_World`). `Math.hypot` was left on purpose: a square root of squares gives other last bits.
- The animation evaluator makes a new state for each actor at every tick, about half of the `FT_Stress` worker's objects. Keeping them needs two states an actor that take turns: a change of its own.
- Recast's polygon query, 8 percent of the `main` worker, is the library's.

## Play's and the player's frame wiring: left alone

No file of Play's or the player's frame wiring is changed here. What its measured path allocates on the page is small: the worker's message handler with what the browser makes for each message 4.3 KB a frame in `main`, 2.3 in `FT_World`, 2.9 in `FT_Stress` (about 1 percent of the frame); handing commands on, 1 to 1.5 KB; polling gamepads under 0.1 KB. The frame signal itself is below what the profile shows. The test readouts of the Play overlay (0.2 to 2.6 KB) exist only in test builds.

Beside the frame pump's batch branch (`origin/agent/arch-batch9-p4k7` as of this report) a trial merge conflicts only in `pnpm-lock.yaml`, over the hash of the Babylon patch: run `pnpm install` after taking either side.

## Two questions looked into

**Animation frames that drew nothing.** On the desktop there was 1 in 240 s of `main`, while the scene was still getting ready, and none in the measured windows (1,800 of 1,800 drawn in each). The 30 a minute seen on an iPad do not happen here and need the iPad.

**"The Stumbler did not stand up on the ground".** It happens on the desktop too, after 240 s, and it is the scene's doing, not the engine's. Each round the ragdoll falls to the same side and stands up where it lay, so the Stumbler drifts about 10 cm a round until it walks off the edge of its zone's floor. The assertion is right. The game then stands still because **Pause on Errors** pauses it at the first error; nothing is broken. Not fixed here: the starter should put the Stumbler back on its place each round.

## Checks

- Unit tests, all passing: every test of `core`, `object-model`, `anim-graph`, `bridge`, `physics`, `runtime` and `render`, the two always-run files and the Feature Test gate. New tests hold the paths at no allocation or a stated bound (`frame-allocations.test.ts`, `shadow-defines.test.ts` and additions beside the changed files).
- Type checks of the changed packages and the editor, eslint, the policy checks.
- Browser specs, software rendering: `p4-play`, `play-repeated-frames`, `viewport-repeated-frames`, `play-frame-cost` (one of its tests skips itself) and four more of Play, 15 passed; shadows, lights, reflections, effects, 21 passed and 1 failed; Scene Layers, physics and animation, 26 passed; water, portals, mirrors, particles, colour: not run yet, the shared browser is in use.
- The failure is `haptic-lights.spec.ts:64`, two mirror pixels. It fails on the commit before this branch in the same way, two runs of two, on the same computer.
- Not confirmed: anything on an iPad or another Safari (the smaller share of objects, whether the hitches get rarer, the frames that drew nothing). Not checked: pictures of the Feature Test scenes before and after side by side.
