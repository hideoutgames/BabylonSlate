# Handoff: moving ground, physics in the four hosts, sound, the worker-only player

Snapshot: 2027-01-02T11:57Z. Repository `hideoutgames/babylonslate`. `main` is at `5acb28f712`. Written for a session that knows nothing of this.

## Mission

An orchestrating session runs a bug sweep of the Haptic editor and hands each topic to a session of its own, with a branch a topic. This one had four: sound and triggers; an exported game's page without a second copy of the runtime; characters that moving ground carries; and an audit, by numbers, of physics in the four hosts (editor Play, a Preview Build, a package with the debugger, a plain package). All is built except one decision of the owner.

**Rules that hold for whoever goes on**

- No pull request, no issue, no merge into `main`. The orchestrator gathers reviewed branches into batches. Report through git: a report on a branch of its own, one commit that starts "Handoff only, not for merging:".
- The repository is public. Nothing private in a commit, message or file: no names, addresses, accounts, machines, session links, model names, absolute local paths or keys.
- Commit messages are full sentences that say what changed and credit no one.
- Every fix gets a test that is seen to fail first. No weaker assertion, limit or check. No fixed waits in tests.
- Targeted checks only, never the whole unit suite. One run at a time.
- Haptic is not released: no shims, no old names kept.
- A plain fault is fixed. What changes behaviour goes to the owner as a question, with options and a recommendation.
- Read `AGENTS.md` and the rules it names first.

## Branches

| Branch | Head | Holds | Where it stands |
| --- | --- | --- | --- |
| `agent/based-movement-s15an` | `111f77aa9b` | Ground that moves or turns carries a Movement character; the settings Keep Base Velocity and Turn With Base; the node Get Movement Base; all review points; the lower jump from a sinking lift | In [pull request 2328](https://github.com/hideoutgames/babylonslate/pull/2328), **not in `main`** |
| `agent/hosts-physics-s15at` | `2d84260781` | The first physics step one step of game time after Begin Play; the browser test of physics in the four hosts | In pull request 2328, **not in `main`** |
| `agent/worker-fallback-removal-s15w` | `aa4e94a654` | An exported game's page has no copy of the runtime; where the browser makes no worker the game stops on its error screen | **Not in `main` and in no pull request.** Waits for the desktop run |
| `agent/audio-input-answers-s15ab` | `9576cd8e9b` | Play Sound Attached, 2D and at Location; analog triggers; the Cone in 2D | In `main` |
| `agent/export-size-small-s15s` | `85385fd838` | Smaller exports | In `main` |
| `agent/export-size-s15r` | `731d596715` | An old report alone | Nothing to do |

Pull request 2328 is `agent/batch36-k7q2` at `5eaef224ee`, by the orchestrator. At the snapshot it was open and its checks were running, so none of it counts as done.

| Report | Head | File |
| --- | --- | --- |
| `agent/based-movement-s15an-report` | `95788aa110` | `handoff/based-movement-points/REPORT.md` |
| `agent/hosts-physics-s15at-report` | `9a4d55e76b` | `handoff/hosts-physics/REPORT.md` |
| `agent/audio-input-answers-s15ab-report` | `54d6efbe11` | `handoff/sound-points/REPORT.md` |

## The owner's decisions

Word for word, and binding.

| Question | Answer | State |
| --- | --- | --- |
| Is a character carried by what it stands on? | "Yes, as Unreal (Recommended)" | BUILT, in 2328 |
| A jump from a sinking lift | "Lower, as Unreal" | BUILT, `111f77aa9b`, in 2328 |
| When game time begins | "At the first Begin Play (Recommended)" | **DECIDED AND NOT BUILT** |
| The fallback that ran an exported game on the page | "Test first, then remove", later "Remove it now" | BUILT, `aa4e94a654`, in no pull request |

## Decided and not built: game time begins at the first Begin Play

Get Game Time in Seconds reads about 0 at the first Begin Play of a session. The waves start there. What runs while the game loads (the Game Instance) reads 0 until then. A later Change Scene sets nothing back.

**Why: the floating crate.** Another session saw a crate on water a little further in one host and put it down to the number of steps made. It is real, but it is neither the steps nor the host. After the same number of steps, its height in centimetres:

| Run | Begin Play at a game time of | after 60 steps | after 180 | after 420 |
| --- | --- | --- | --- | --- |
| Play, both runs | 0.1000 s | 1.65 | 19.05 | 0.30 |
| Preview Build | 0.0333 s | 2.80 | 17.19 | 1.54 |
| Preview Build again | 0.1000 s | 1.65 | 19.05 | 0.30 |
| Package with the debugger | 0.2000 s | -0.08 | 20.96 | -0.98 |
| Package with the debugger again | 0.1000 s | 1.65 | 19.05 | 0.30 |
| Package | 0.1667 s | 0.51 | 20.45 | -0.63 |
| Package again | 0.1833 s | 0.21 | 20.73 | -0.81 |

Runs that began at the same game time agree to the last digit in every host. Waves move by a clock that runs while the game loads, so the crate meets another wave each time.

**What it touches.** Lines are those of 2328.

| Place | What |
| --- | --- |
| `packages/runtime/src/runtime-tick-phases.ts` 50 and 53 | `gameTimeSeconds` and `waterClock` go on in loading frames too. Both should wait for the first Scene to begin |
| `packages/runtime/src/runtime-composition-systems.ts` 437 | `physicsWaterClock` goes on with each step of a loading frame. It has to stay with `waterClock`, or buoyancy works on other waves than are drawn |
| `packages/runtime/src/scene-realizer.ts` 715, `runtime-composition-scene.ts` 129 (`startPhysicsClock`) | The place where a Scene begins. It drops what loading frames left of a step and moves the physics water on by it. At the first Scene both water clocks can start at 0. Keep line 131 (H1): with a ready Scene Layer that has physics that time stays |
| `packages/runtime/src/navigation-ground.ts` 402, `ground-walks.ts` 97, `runtime-navigation.ts` | **Look here first.** The Dynamic NavMesh counts game time and builds ground before the Scene is shown. If any of it needs game time while loading, it needs a clock of its own |
| `docs/scripting/class/get-game-time-in-seconds.md` and its row in that folder's `index.md` | They say "since Play started" |
| `apps/editor/src/lib/feature-test/physics.ts` (`saveFlyer`), `animation.ts`, `scripting.ts`, `.agents/reference/feature-test.md` | They read game time. The Flyer counts from its own Begin Play because of this |
| `e2e/host-pictures.ts`, `e2e/dynamic-navmesh.spec.ts` | They read game time |

Delays, timers and tweens add up each frame's time by themselves. Real time is not meant. Trace replay and saved games were not looked at.

**What a test must hold**

1. Get Game Time reads 0 in the Game Instance in every loading frame, however many and however long. In the first Begin Play it reads at most one frame.
2. From there on both water clocks are equal after every frame, also with a Scene Layer with physics that was ready before the Scene.
3. A Change Scene sets neither back.
4. A crate on default waves has the same pose to the last bit after 420 steps in two runs with other loading times, and in `e2e/physics-hosts.spec.ts` in all four hosts, twice each. For the measurement that test held a `WaterLakeComponent` (width and length 3000, depth 1000) 5000 units aside and a box of 50 with mass 400 and a `WaterBuoyancyComponent` of 100 each way. It was taken out, as a crate that differs also moves a sleeping body 50 metres away by 0.0004 cm.

## Two small points the last review left open

Neither blocks 2328. Lines are those of 2328.

- **C5, the allocation test misses a temporary in `advance`.** `packages/runtime/src/movement-base-allocations.test.ts` 48 to 66 runs the pieces that a base needs (`noteFrameEnd`, `noteFrame`, `baseMotion`, `noteBaseSpeed`, `movementBase`, `impart`, the drawing) and not `MovementWorldSync.advance` itself (`movement.ts` 488) nor `advanceBody` (563). An object made there passes. `advance` makes some for every character, carried or not (`translation` at 526, the copy of the velocity after the move), and the backend's answer is an object. So the way to close it is to run `advance` with a stand-in for the backend whose answers are kept objects, once carried and once on still ground, and to limit the difference. An object of three coordinates is 48 bytes and the readings are steady to about 32.
- **K1, the first step can come up to one step early again.** `runtime-composition-scene.ts` 131: with a Scene Layer that has physics and is ready while the Scene loads, what the loading frames left of a step stays, as its steps are paid from the same store. It is as on `main`. The way out is a store of its own for the Scene's first step: note at `startPhysicsClock` how much was left, and let the main Scene's physics skip until that much more has passed, while the layers step on. `physics-first-step.test.ts` has both cases to extend.

## Known limits, older or accepted

- A jump in the very frame of a landing keeps the speed of one step if the base hangs from a parent that moves, or moves late in frames of uneven length (`physics-sync.ts` 2672, `noteCame`).
- Beside a Dynamic Rigid Body a character is drawn up to a step behind a platform that a script moves: 5 cm at 3 m/s. Get Movement Base has no Component there when the body stood on has several shapes.
- Beside a Dynamic Rigid Body the ground check sees ground whose collision is off (`physics-sync.ts` 2755).
- While one clip is decoded, later commands of other sounds wait behind it (`packages/render/src/audio-service.ts`).
- Unreal's side of every comparison is from knowledge. Nothing was run in Unreal. Unsure: what its floor check does after a jump from a lift that sinks faster than the jump goes up.

## The worker-only player

`agent/worker-fallback-removal-s15w` at `aa4e94a654`: built and reviewed.

- **Runs of a packaged game:** iOS passed in the Simulator; Android was not run; the desktop run is still owed, on the owner's Mac. That is as the orchestrator has it. Nothing was run on a device from here.
- **It no longer merges cleanly.** It stands on `f74ba1c960`. Against `5acb28f712` four files conflict:
  - `apps/player/src/boot.ts`, an import list: `main` has `runtimePort` and `keepEndedWaitsQuiet`, the branch has neither. Keep what the merged file still uses.
  - `apps/player/vite.config.ts`, two imports: `main` has `dynamicNavMeshFile` and `nothingOfTheEditor`, the branch has `nothingLeftOut`, a wider form of the second in the same file. The Dynamic NavMesh stays; check the plugin list below and `vite-left-out-modules.ts`.
  - `scripts/bundle-budgets.json` and `scripts/bundle-budgets-test-build.json`: 3,230,000 on `main`, 2,566,000 on the branch. Take neither. Build, measure, and set the limit a little above the number.
- After the merge: `e2e/worker-refused.spec.ts`, the player's build (it fails when the runtime comes back into the page), the exporter's tests.

## Measured and not

| What | Result | At |
| --- | --- | --- |
| Speed kept on leaving a base at 3 m/s, both modes, 30 to 144 frames a second and uneven frames, a base moved before, in and after the physics, a jump in Coyote Time and in the frame of the landing | 3.00 everywhere; before it 0 to 5.98 | `50b7440eac`; C1 to C4 measured again by the reviewer |
| Take-off from a lift that sinks at 3 m/s, Jump Speed 6 | 3.00, before it 6.00; with Keep Base Velocity off 6.00 | `111f77aa9b` |
| Still ground against `main`: a walk over a slope and a step with jumps | The same to the last bit | before the last two rounds, not again since |
| Physics in the four hosts, 420 steps, each host twice, 3D and 2D: poses, sleep and waking, overlaps, hits, queries, Movement | The same to the last bit | `2d84260781` |
| First step against game time since Begin Play | Ahead by up to 1.00 step before the fix, never after it | `ad3f1f13c0` |
| Runtime, physics, docs | 5,313 passed, 40 skipped | `111f77aa9b` |
| Moving bases in four hosts | Passed | `111f77aa9b` |
| The Feature Test gate, tooling (316), both other Movement specs | Passed | `50b7440eac` |
| Physics, Scene, water and tick suites | 909 passed, 31 skipped | `2d84260781` |

**Not measured:** the two branches together (only 2328's own checks do that), a Spring Arm camera on a moving platform as a picture, a Dynamic Rigid Body character on a walking one over a long time, any device, and the whole unit suite on either branch.

## Commands

From the repository root. Unit tests by file or part of a path:

```bash
pnpm --silent agent:wait local --script test -- packages/runtime/src/movement packages/runtime/src/physics packages/physics/src
```

The allocation test and the first step alone:

```bash
pnpm --silent agent:wait local --script test -- packages/runtime/src/movement-base-allocations.test.ts packages/runtime/src/physics-first-step.test.ts
```

The four hosts tests (about 1.3 and 3.3 minutes):

```bash
pnpm --silent agent:wait local --script test:e2e -- e2e/moving-base-hosts.spec.ts e2e/physics-hosts.spec.ts
```

The starter's gate:

```bash
pnpm --silent agent:wait local --script test -- apps/editor/src/services/project-service.feature-test.test.ts
```

Types of the editor and the browser tests, tooling, hygiene, the docs:

```bash
node apps/editor/scripts/typecheck.mjs
```

```bash
pnpm test:tooling
```

```bash
node scripts/check-public-hygiene.mjs --range origin/main..HEAD --commits origin/main..HEAD
```

```bash
cd apps/docs && node scripts/build-site.mjs
```

The size of the bundles, with Node 22 and after a test build of both (`VITE_TEST_MODE=true pnpm exec vite build` in `apps/player` with `VITE_BASE_PATH=/`, and in `apps/editor`):

```bash
node scripts/bundle-report.mjs --budgets scripts/bundle-budgets-test-build.json apps/player/dist apps/editor/dist
```

The references made from code are written anew with `HAPTIC_UPDATE_NODE_API_MANIFEST=1` before the first command, on `packages/scripting-nodes/src/node-api.test.ts`, `apps/docs/src/engine-functions.test.ts`, `apps/docs/src/component-members.test.ts` and `apps/editor/src/lib/code-component-members.test.ts`.

## Next steps

1. Check every head above against the remote, and whether 2328 is merged. Done when you know which of the two branches is in `main`.
2. If 2328 fails in something from these branches: fix it on the topic's branch, a test that fails first, `main` merged in before the push.
3. Build "game time begins at the first Begin Play", on a new branch from `main` once 2328 is in. Read the Dynamic NavMesh's use of game time first. Done when the four points under "What a test must hold" are tests that failed before and pass.
4. K1 with it, as it is the same place. C5 whenever `movement.ts` is next open.
5. When the desktop run of the worker-only player is in: merge `main` into its branch as described, measure the budgets, run its checks, report the new head.

## In flight

Nothing from this session: no process, subscription, scheduled task or uncommitted work. It starts nothing new. Pull request 2328 is the orchestrator's.
