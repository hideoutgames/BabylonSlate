# Fixes to the frame allocation package

Branch `agent/frame-allocations-s9b2`, cut from `b936b85085`: the package's fifteen commits, then the fixes. Checked at `5d33480888`; only this file came after it. The lockfile conflicts were settled by installing again; it names one hash for the Babylon patch, `b17748f4…`, which is the patch file's.

## 1. The regression

**Confirmed and fixed.** `identityTransform()` returns plain objects again. `KeptVector` and `KeptRotation` are used only for the poses `WorldTransformComposer` keeps and writes over.

**What it broke, as the test shows on the old code.** Reading a component's World Location gave a script a class instance. An actor's World Location, Rotation and Scale nodes gave plain objects even then. The functions behind them, `actorWorldTransform`, `actorChainWorldTransform` and the map of `composeActorWorldTransforms`, did hand out instances to their other callers, and no longer do.

**The saving is kept.** 100 moving actors, half of them attached, after other `{ x, y, z }` objects in the program had held something other than numbers:

| Composer | Bytes per actor and pass |
| --- | --- |
| Without the package | 27 and 35, two runs |
| The package as reviewed | 10.8 |
| Now | 10.8 |

**Search for other ways out, by reading every use of the two classes.** None found:

- physics interpolation, readback and sync: scratch objects; their numbers are copied out, and `physicsChainTransforms` copies the true pose it is handed;
- Havok's body poses: `getBodyTransform` fills a new plain object;
- observed transforms: scripts see the accessors, not the numbers behind them;
- navigation, which reads the composer's poses: it copies numbers or spreads them;
- snapshot rows in the render package: written into matrices and arrays.

**Tests, both failing on the old code:** a graph reads the World Location, Rotation and Scale of an actor and of a component, and the component's World Transform; each is a plain object by its prototype and is saved with Set Save Field. And the poses of the three functions named above are plain objects.

## 2. The measurement

`allocatedBytesPerCall` now adds back what each collection freed (`GCProfiler` of Node), so a reading cannot wrap. On Linux with Node 22.24, a function that allocates 1,011 bytes a call, over 20,000 calls:

| | Reads |
| --- | --- |
| Before | 186, which passes the bound of 200 |
| Now | 1,011 |

It takes the third lowest of nine readings. The compiler adds to some of them, and V8's sweeping after a full collection takes from one now and then: one reading came out at -26, which the lowest alone would have believed. It makes 2,000 calls a reading instead of 20,000.

**Five tests guarded nothing.** With the old code put back, all six cases of "answers … without allocating" still passed. V8 leaves out the allocations of a branch it never saw run, and the tests ran the rare branch once. They now ask about new subjects between the known ones, as a game does. The sixth, a plain box asked whether its data is a runtime's, could not fail; the test in item 4 replaces it.

Each bounded test with its regression put back, in bytes a call. All fail in a plain run and in a coverage run:

| Test | Bound | Now | Regression put back |
| --- | --- | --- | --- |
| A mesh of several Materials reflects | 4 | 0.1 | 176 |
| The change log follows a node | 4 | 0.1 | 40 |
| A pool member's level | 4 | 0.1 | 56 to 112 |
| A compiled Material moves vertices | 4 | 0.1 | 96 |
| The texture without screen shadows | 4 | 0.1 | 40 |
| A runtime's own mesh | 4 | 0 | 96 |
| A ready graph Material (Babylon patch) | 4 | 0.1 | 96 |
| A frame's own set and map | 200 | 65 | 12,665 |
| A snapshot's rows | 40 | 31 | 190 |
| A caster's defines | 200 | 152 | 440 |
| A view's effects key | 4 | 0.1 | 352 |

Two bounds are close to what they read (31 of 40, 152 of 200). Both read the same at every run here. Where the 31 bytes come from was not looked for.

## 3. Test weight

No bounded case is above 0.3 s, so none needed a limit of its own. The two heaviest, plain and in a coverage run of 13 test files:

| Test | Plain | Coverage |
| --- | --- | --- |
| A frame's own set and map | 34 ms | 153 ms |
| A caster's defines | 50 ms | 69 ms |

The other cases take 5 to 46 ms plain and up to 85 ms under coverage. The package's remaining new tests take 31 ms or less each, plain. The coverage run was here, not on a CI runner.

## 4. Untested paths

- A runtime's own mesh reaches the loop: it answers yes, then no once its last channel holds other data, and allocates nothing beyond Babylon's own getters. Those allocate 120 bytes under coverage, so they are measured beside it.
- The `isReadyForSubMesh` hunk: blocks are asked in order until one is not ready, and a ready Material is asked without allocating.

## 5. Comments and pages

`kept-uniform-values.ts` says what Babylon does alone and what is skipped now. `render.md` mentions the skipped vector, and that `gpudebug uniformvalues off` does not bring it back. `architecture.md` asks for counts or a bound in bytes, never timings, and says to put the regression back once to see the test fail.

## Checks

- Unit tests: 13,169 passed, 31 skipped, in 883 files: all of `core`, `runtime` and `render`, the always-run files and the Feature Test gate.
- Browser: `p4-play`, `save-game-parity`, `save-game-workflow` and `p11-ai`, 17 passed. They ran in Chromium 159, older than the version the repository pins.
- Type checks of `core`, `object-model`, `bridge`, `physics`, `anim-graph`, `runtime`, `render` and the editor pass. ESLint on every changed file: no errors. Tooling tests: 283 passed. Hygiene: no violations.
- The page's allocation in a real game was not measured again.

The work was done directly, without sub-agents.
