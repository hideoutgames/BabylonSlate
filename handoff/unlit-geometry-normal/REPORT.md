# Report: unlit surfaces write the normal of their outside

Branch `agent/unlit-geometry-normal-s9c4`, cut from `6a34e554` of the mirroring cage branch. Real work: `a7e9c09d` (the proof, reported before), then `ce200324`, `87b70ebe`, `8993ebb2`, `0a75204b`, `e486a69c`, `879b3bbb`. The commits of the two reports are not to be merged. No pull request, no issue. **Nothing here is merged.** This replaces the first report.

The owner approved option A. This round was written directly, without a sub-agent. Skills used: babylonjs, writing-tests.

| Point | Commit | Result |
| --- | --- | --- |
| 1. The normal turned round, and the comment | `ce200324` | Done |
| 2. The first test | `ce200324` | Holds the right direction against the lit quad, front and back |
| 3. Not tested before | `87b70ebe` | All tested, all right |
| 4. The Feature Test project | none needed | Its picture does not change, by reading |
| 5. Pages | `8993ebb2` | The Scene Normal page and the render reference |
| Follows from point 1 | `0a75204b`, `e486a69c`, `879b3bbb` | A field nothing read any more is gone |

## 1 and 2. The direction

An unlit surface now writes the outside of its face, from the front and from behind, as a lit one does. Before, it wrote the inside on both sides.

The shader takes the side the camera sees from screen derivatives, and turns it round on a back face. It asks for the facing on every surface, not only on those marked two-sided, through `surfaceFrontFacing`. A face with culling on has no back, so nothing changes there.

| Scene Normal's z, where -1 points to the camera | Lit | Unlit before | Unlit now |
| --- | --- | --- | --- |
| Front | -1 | +1 | -1 |
| Back | +1 | -1 | +1 |

What a user sees of a quad in front of a wall, both facing the same way, under a Material that draws edges where Scene Normal changes:

| Before | Now | Lit |
| --- | --- | --- |
| ![Orange lines on both sides of the quad](edges-unlit.png) | ![No lines](edges-unlit-turned.png) | ![No lines](edges-lit.png) |

The tests of Ambient Occlusion, Real-Time Reflections and World Normal captures pass unchanged: none of them goes by this direction. The pictures are of the first round, which already drew this variant.

## 3. What was not tested before

A new proof spawns the engine's own surfaces as Play does, and reads Scene Normal over every pixel of each, under a perspective and an orthographic camera:

| Surface | Front | Back |
| --- | --- | --- |
| Sprite, in a batch, also at scale -1 | Right | Culled |
| Sprite as a quad of its own | Right | Culled |
| Tilemap, also at scale -1 | Right | Right |
| 3D Text, also at scale -1 | Right | Right |
| Lit quad, to compare | Right | Right |

"Right" is within 0.02 of straight out of the surface, at every pixel. Before `ce200324` all of the unlit ones failed with the opposite direction.

**Under a Lattice cage that mirrors,** and one that does not, `normal-map-tangents` held only that all quads agree. It now also holds that they point outward, front and back.

## 4. The Feature Test project

`FT_MatPostDepthEdges` is in the stack of one Scene, `FT_Lights`. That Scene draws a floor and primitives with the engine's default Material, which is lit, and a sky, whose normal is zero. It has no unlit surface, so its picture stays as it is. This is from reading the Scene's code; the pictures were not compared. The gate `project-service.feature-test.test.ts` passes. The Feature Test reference says nothing that changed, and no picture baseline names the Scene.

## 5. Pages

The Scene Normal page says that the normal points out of the surface, on both sides, and what an unlit surface gives: Sprites, Tilemaps and 3D Text that of their flat faces, and a Material with the Unlit shading model the same as a lit one. Such a Material always gave the mesh's own normal and is not changed here (by reading).

## The field that went

`UnlitBinding.twoSided` did nothing except turn the normal on back faces. With point 1 nothing read it, so `0a75204b` takes it out. That commit touches 49 files, nearly all by one word each. Of what was compared by it, one thing changes: two Scene Layer draws that differed only in it now share a draw. One batching test relied on that. `e486a69c` corrected it wrongly and fails; **`879b3bbb` puts it right, so the two belong together.**

## Merging

- **With the mirroring cage branch** there is one conflict, in `normal-map-tangent-proof.ts`: the unlit quad's Material. Keep the cage branch's `backFaceCulling: !twoSided` and leave `twoSided` out of the second object.
- **With `main`** the two test files, `main.tsx` and `render.md` conflict.

A project whose Post-Process Material makes up for the old direction by hand will look different.

## Checks

| Check | Result |
| --- | --- |
| Unit tests, 56 files with the three always run, on `0a75204b` | 2032 passed, 1 failed: the batching test above |
| Unit tests of the batcher and the unlit Material, on `879b3bbb` | 63 passed |
| Browser, on `0a75204b`: `unlit-geometry-normal`, `normal-map-tangents`, `unlit-parity`, `post-process-buffers`, `world-sprite-batching`, `sprite-blend-space`, `p10-tilemap`, `text-renderer-parity`, `geometry-pass-lighting`, `scene-layer-batching` | 28 passed |
| Type checks on `0a75204b`: the editor's four programs, render; `pnpm lint:promises` | Pass |
| eslint on the changed files | No errors |
| Policy tests (27), public hygiene | Pass |

After `0a75204b` only that one test file changed. All browser runs were on software rendering, with a slightly older Chromium than the repository's Playwright asks for. Not tested: a real GPU.

New tests, locally: the first test 14 s (it draws six scenes, with a limit of 120 s), the engine's surfaces about 3 s for each camera.
