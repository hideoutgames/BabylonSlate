# Render and core duplicates

Branch `agent/arch-render-core-duplicates-s8a4`, cut from `origin/main` at `aa60f46dfe`. Nothing is merged and no pull request is open. It answers findings 10 and 19 of the architecture review and five of its one-line findings.

## Result

| Item | Copies | Outcome | Commit |
| --- | --- | --- | --- |
| 1. Transparent split | Differ, as the review says | One class; each split keeps its own test. **One decision open, below** | `64bf644285` |
| 2. Transform maths | Equal in places, different in the last bits in others | The part no tick runs is shared. **The per-tick part is ready as a patch and waits for its measurement** | `898f98f4da` |
| 3. `resolveOutlineFadeRange` | Equal | One | `51bf8e5179` |
| 4. Bone lookup and `rigExtent` | Equal | One | `a16349c1c3` |
| 5. Bytes to base64 | Equal output, two speeds | One, in `core`, with the faster path | `70b5dd68fb`, test `e2d50f17a9` |
| 6. `triangleTouchesBox` | Differ in the tolerance, and in a rounding the review did not name | One, both kept by arguments | `6c57f85de4` |
| 7. `sphereFrustumSide` | Equal | One | `f876a2598e` |

Each parity test keeps the old code inside it and compares it with the shared function on seeded random input.

## 1. The transparent split

`TransparentSplitList` (`packages/render/src/transparent-split-list.ts`) holds `beginProbe`, `endProbe`, `splitFrame`, and the private `listed` and `blendsForMesh`. `DecalSplitGraph` and `WaterSceneCopyGraph` hold one each. The note on the emitter rule came along.

**The difference, shown.** A mesh whose Material states an opaque mode and which has visibility below 1 or vertex alpha:

- The picture is the same. Both splits draw it once, in "Forward objects". The later pass of either draws nothing of it, since Babylon queues it as opaque and that pass draws no opaque queue. Where a Material that reads the scene's depth switches that queue on, `LateSurfaces` removes every other mesh from it (by reading, not by a test).
- The preparation is not. The decal split also prepares the mesh for its later pass, so readiness asks for it there too. The water copy does not.

**The decision.** The brief says to stop where the water copy's test changes any prepared shader. It does: the decal split would no longer prepare such a mesh for a pass that draws nothing of it. In the test, on a stock Material, that preparation reuses the program "Forward objects" already has, so no compile would be saved there; I did not find a case with a second program, and did not search every Material. The case is common, because every compiled Material states its mode: a solid mesh faded by its visibility is one.

So the class takes `listsFadedOpaques`, and only the decal split sets it: today's behaviour, exactly. To take the water copy's test, delete the option and its one use in `decal-pass.ts`, and turn the two test cases round. I recommend it.

Tests: `transparent-split-list.test.ts` (the opaque case 23 ms, random parity for both splits, a probe's list 4 ms) and `water-scene-copy.test.ts`, "draws a faded mesh of an opaque Material once in a view split for decals" and "for water" (197 and 224 ms), through the real graph.

## 2. Transform maths

**What differs.** "Point through a transform" stood three times in `runtime`:

- The cables and the dynamic mesh collision are equal. They start each sum with the position; the script host ends it there. Same formula, other last bits: over 1,000 of 20,000 random points differ.
- Two rotations by an unnormalized quaternion exist. `runtime` computes `q v q*`, which scales by the length squared. `physics` uses the shorter form that assumes length 1. They agree for no other length.
- The quaternion products are equal everywhere. `multiplyQuats` in `core` is not the same function: it reads all zeros as the identity.
- `rotateVec` in `prefab-preview.ts` sums in yet another order, so only its product is shared.

**Done** (`898f98f4da`): `multiplyQuatTuplesRaw` in `packages/core/src/raw-quaternion.ts` serves the root motion and the Prefab preview. The script host's `transformPoint` and `inverseTransformPoint` use the poses' `rotateVector` instead of their own copy. Both run when a file is read, an edit is made or a script calls them, never once per actor in a tick.

**Not done: the per-tick part.** No Node measurement was made, so the brief's condition is not met and the branch leaves these alone: the composition of actor poses, `rotateQuatVec` and `multiplyQuat` in `physics`, the cables' point and the dynamic mesh collision's (once per vertex). The owner decided that the next session makes the measurement.

It is ready in `measure/`:

- `per-tick.patch` applies on `e2d50f17a9`. It moves `multiplyQuatsRawInto`, `rotateVectorRawInto` and `rotateVectorByUnitRawInto` to `core`, and adds one `transformPointInto` in `actor-world-transform.ts` with `positionFirst` for the two callers that start with the position. With it applied, `core`, `physics`, `assets` and `runtime` type check, ESLint is clean, and 50 files with 641 tests pass, among them parity to the last bit for every former copy, the sign of zero included.
- `build.mjs` and `run.mjs` time the eight affected paths in plain Node. The steps are in the handoff.

Tests: `raw-quaternion.test.ts` (24 ms and 1 ms) and `script-host-helpers.test.ts` (38 ms).

## 3. The outline fade's range

`packages/core/src/outline-fade-range.ts`, not exported from the package. Test: `outline-fade-range.test.ts` (58 ms), old against new on 2,000 pairs, and Cel Shading against Pixel Art.

## 4. A previewed rig's bones

`rigBoneNode` and `rigExtent` in `packages/render/src/rig-preview-nodes.ts`. Test: `rig-preview-nodes.test.ts` (19 ms and 3 ms): a skinned bone before a joint of the same name, no wrapper, overlay or camera, and the extent.

## 5. Bytes to base64

`chunk-base64.ts` moved from `assets` to `core` as `bytes-to-base64.ts`; every package already depends on `core`. Landscape and Foliage in `core` now take Node's encoder where there is one. Browsers use `btoa` as before.

Test: `bytes-to-base64.test.ts` (25 ms and 2 ms): nine lengths of random bytes around the block size, under Node and with `Buffer` taken away.

One existing test failed from this: `scene-brush-input.test.ts` counted a stroke's encodes by watching `btoa`, which Node no longer calls. It now counts them at Node's encoder (`e2d50f17a9`), and there is still exactly one per stroke.

## 6. Triangle and box

`packages/assets/src/triangle-box.ts`. The tolerance is an argument: a billionth for the reverb, 0 for the occluder.

The occluder also adds up the box's reach as `half * (a + b + c)`, the reverb as `halfX * a + halfY * b + halfZ * c`. That rounds differently, and some triangles that only just touch turn on it. So the half-size is one number for a cube or three for a box, and each bake keeps its form. The test fails if the two forms ever agree on all its triangles, because then the second form could go.

Test: `triangle-box.test.ts` (174 ms for 40,000 triangles, half of them on the box's own planes).

## 7. A sphere against the frustum

`packages/render/src/sphere-frustum-side.ts`, with the margin and the rule for a missing number explained once. Test: `sphere-frustum-side.test.ts` (7 ms and under 1 ms).

## Checks

On `e2d50f17a9` unless the table says otherwise. The commit before it, `898f98f4da`, differs only in one test file.

| Check | Result |
| --- | --- |
| Unit tests of every changed file and of what uses it, and the two files that are always run (on `898f98f4da`) | 127 files, 4354 tests: 4353 passed, 1 failed, the brush test of item 5 |
| That test file | 17 passed |
| Browser specs: physics, ragdoll, water (eight specs), Depth Fade, Decals after a context loss, Foliage and pooled models, Tilemap, occlusion, Cel Shading, Pixel Art, particles, audio, Animation Graph and blend space previews, Mannequin, GPU targets, spatial effects | 107 tests: 101 passed, 3 skipped, 3 failed, the three Fog Volume tests below |
| Browser specs: effects compose, Scene modes (Landscape and Foliage among them) and the Feature Test smoke, which plays the starter project | 21 passed |
| The three Fog Volume tests with a longer limit | 3 passed |
| Type check of `core`, `assets`, `runtime` (on `898f98f4da`), `render`, and the editor's four programs | Passed |
| ESLint on every changed file | No problems |
| The six policy test files and the public hygiene check | 22 passed, no violations |

**The Fog Volume tests** in `e2e/spatial-effects.spec.ts` ran into their time limits of 90 and 180 s, without a wrong pixel. They march fog in software here. On main the first one takes 3.5 minutes on the same machine, so it fails there as well; the other two draw twice as much and were not run on main. With the limits raised for one run, and not committed, all three pass on the branch, in 3.4, 7.4 and 8.2 minutes, with every pixel check.

`physics` has no change on the branch.

## Not tested

- A real GPU, iPad, Safari, an exported game. No frame time was measured.
- No browser spec is about Cables or script-made meshes; their code did not change on this branch.
- CI has not run on this branch.

## Skills and rules used

babylonjs and writing-tests, the package import rules in `eslint.config.js`, the architecture reference, the documentation rule (no reference page names what moved) and the Feature Test rule (nothing applies: no feature changed).
