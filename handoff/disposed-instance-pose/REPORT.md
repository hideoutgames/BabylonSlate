# Report: a mesh went on drawing an instance that was gone

Branch `agent/disposed-instance-pose-s9c5`, cut from `7a103c31`. Real work: `c00c3271` (reviewed), then `fcf02b13` and `5359db72`. The commits of the two reports are not to be merged. No pull request, no issue. **Nothing here is merged.**

**The Babylon patch changed again in this round, and the lockfile's patch hash with it. Whoever takes the branch has to install again** (`pnpm install`). This replaces the report before it.

Written directly, without a sub-agent: the changes are a few lines. That departs from the brief. Skills used: babylonjs, writing-tests.

## What was wrong

The fault is wider than the first notes said. **A mesh that shows itself and has an instance went on drawing that instance after it was disposed, hidden or disabled.** It was not the mesh that stood in the wrong pose: it was right, and the gone instance was drawn with it, in one draw of two copies. A disposed instance also loses its parent, so its copy jumped to another place. In the first notes it lay over the mesh and looked like a wrong pose.

**Cause.** The suspicion was right. Babylon lists a mesh's visible instances for each render. Where none registered, `_getInstancesRenderList` fell back to the last list there was, from any earlier frame, for as long as the mesh was drawn.

Counted in a unit test, on Babylon alone, each drew two copies instead of one: an instance that is disposed, hidden, disabled, or left out of one pass of a frame. By the same path, one whose scale starts to mirror was drawn on its own and in the old list too.

## Where users meet it

Only a source that **shows itself** can do it.

| Path | Affected | Why |
| --- | --- | --- |
| Pooled Models and primitives, in the editor and in Play | No | A pool's source is hidden and draws only when a member registers. Members that leave, are ejected or move to another group are safe |
| The LOD levels of a pool | No | Hidden as their source is |
| **A Model that uses one mesh for two or more of its nodes** | **Yes** | The first node's mesh shows itself and the others are its instances. The pool does not take it, so it stays so in Play too. Checked by loading such a file |
| Such a Model passing a Portal | **Yes, Play** | Each repeated part gets a copy on the other side, another instance of the visible part. It is disabled or disposed afterwards |
| Such a Model with its own LOD levels | **Yes, likely** | A part that changes level could stay in the old level's list while the first part draws that level |
| Such a Model with an animation that mirrors one part | **Yes, rare** | The part is drawn twice |
| Hiding or deleting the whole actor | No | The source goes with its instances |
| Culling by view | No visible effect | The old copy stands where the instance does, out of view |
| Foliage, batched world Sprites | No | Thin instances, which have a count and no such list. An empty Sprite batch is disabled |
| Particles, Tilemap chunks | No | No Babylon instances |

**What a user would see:** after a character with repeated parts has walked through a Portal, some of its limbs or accessories stay in the air at the opening, until the character is removed. With levels of detail, a part would show in two levels at once.

The table is from reading the code, apart from the structure of the loaded Model. The Portal case was not played through. The tests make the same change to an instance as the Portal copies do.

## The review's points

| Point | Commit | Result |
| --- | --- | --- |
| 1. A Scene Layer's retained draw list | `fcf02b13` | Fixed |
| 2. The draw and those who predict it disagree | `fcf02b13` | They agree, by one rule |
| 3. A frozen Scene's list | `fcf02b13` | Guarded, by one comparison |
| 4. The reference, the patch's comments and the proof | `fcf02b13`, and the commit after it | Corrected |

**1.** A source that has no instances left reads no list at all, so none can still hold a disposed one. That holds for every render that evaluates nothing, not only for the layer's list. A test disposes the last instance in a Scene Layer and draws five frames from the retained lists: one copy each, where the reviewed patch drew two.

**The world's retained paths do not have this shape.** The lean preparation evaluates every source in every pass. The retained shadow casters draw from buffers of their own and read no list of Babylon's. Both by reading.

**2.** A source that has drawn instances now goes on saying so: `hasInstances` stays true. The review named two that predict by it. Babylon's `Scene.isReady`, its pick pass and Haptic's shadow, outline and warm-up code ask the same question, and a pick pass prepared for the plain shader would have found the instanced one not ready. So the rule sits at the source, and each of them follows. Whoever needs live instances reads `instances.length`, as the layer's list now does.

- After a Material change on such a source, its instanced shader is prepared, and drawing compiles nothing. A test holds it.
- The browser proof has the case in which the plain shader was never compiled: right from the first frame on, with nothing compiled since. Whether it fails on the reviewed patch is not known: that run did not finish.

**3.** Babylon keys the lists of frozen queues below -1. An evaluation outside them no longer overwrites such a key.

**4.** The reference row says what the code does, without its history. In the proof a plain draw now counts as 0 copies, so it tells the two shaders apart.

## The fix, as it stands

Haptic's own code cannot reach this: the choice is made inside Babylon's draw. So it is in `patches/@babylonjs__core@9.40.0.patch`, in `Meshes/mesh.pure.js` and one line of `scene.pure.js`:

- **A render that evaluated the mesh** and registered no instance falls back to no other render's list.
- **A render that evaluates nothing itself** falls back to a list of the same frame at most, and to none once the source has no instances left.
- **The mesh then draws alone by the instanced shader,** with an empty list, and `hasInstances` says that it draws instanced.

Four rows in `babylon-internals-contract.test.ts` pin the functions, and `render.md` describes the hunk.

**Left as it is:** a source keeps the last list as an object until an instance registers again, so a disposed instance can stay in memory as long as its source. It is never drawn.

## Cost

One or two comparisons for each source evaluated in a pass, and as many for each draw without instances. The empty list is one shared object. The allocation measure in `frame-allocations.test.ts` reads under 4 bytes a pass, with instances and without.

## Tests

| Test | Fails without |
| --- | --- |
| `visible-instance-lists.test.ts`: 25 cases on Babylon's real code | The first round's hunk: 11 of the first 21. This round's: 3 of the 4 new ones; the fourth holds what was right |
| `layer-draw-list.test.ts`: 1 new case | This round's hunk |
| `frame-allocations.test.ts`: 1 case | The first round's hunk |
| `e2e/disposed-instance.spec.ts`: 12 cases, about 6 s together | The first round's hunk, in the 6 it had then |

## Checks, on `fcf02b13`

| Check | Result |
| --- | --- |
| Unit tests: 75 files on instances, pools, outlines, shadows, picking, warm-up and layers, with the three always run | 2656 passed |
| Browser: `disposed-instance`, `scene-layer-batching`, `world-sprite-batching`, `main-pass-exactness`, `instancing-parity`, `instance-parameters`, `shared-outline`, `portal`, `gpu-pick`, `pooled-lod`, `p10-tilemap`, `sprite-blend-space`, `p17-particles` | 32 passed |
| Type checks: the editor's four programs, render; `pnpm lint:promises` | Pass |
| eslint on the changed files, policy tests (27), public hygiene | Pass |

The commit after it changes one sentence of the reference. In the first round one tooling test, "local preserves argument boundaries" in `agent-wait.test.mjs`, failed in this environment, on `7a103c31` too; it was not run again.

All browser runs were on software rendering, with a slightly older Chromium than the repository's Playwright asks for. Not tested: a real GPU, and WebGPU, which keeps a list for each pass.
