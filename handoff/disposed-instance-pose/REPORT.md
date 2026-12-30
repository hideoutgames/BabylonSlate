# Report: a mesh went on drawing an instance that was gone

Branch `agent/disposed-instance-pose-s9c5`, cut from `7a103c31`. Real work: `c00c3271`. The commit of this report is not to be merged. No pull request, no issue. **Nothing here is merged.**

**The Babylon patch changed, so the lockfile's patch hash did too. Whoever takes the branch has to install again** (`pnpm install`).

Written directly from a design settled first, without a sub-agent: the fix is about ten lines. That departs from the brief. Skills used: babylonjs, writing-tests.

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

## The fix

Haptic's own code cannot reach this: the choice is made inside Babylon's draw. So it is in `patches/@babylonjs__core@9.40.0.patch`, in `Meshes/mesh.pure.js`:

- **A render that evaluated the mesh** and registered no instance no longer falls back to another render's list.
- **A render that evaluates nothing itself,** as the outline's mask, falls back to a list of the same frame at most.
- **The mesh then draws alone by the instanced shader it already draws with,** with an empty list. The plain shader might still have to compile, and the previous one would be drawn meanwhile without its matrices.

Two rows in `babylon-internals-contract.test.ts` pin the two functions, and `render.md` describes the hunk.

**Left as it is:** a source keeps the last list as an object until an instance registers again, so a disposed instance can stay in memory as long as its source. That was so before, and it is no longer drawn.

## Cost

One comparison for each source evaluated in a pass, and one or two for each draw without instances. The empty list is one shared object. The allocation measure in `frame-allocations.test.ts` reads under 4 bytes a pass, with instances and without.

## Tests

| Test | Before the fix | Time |
| --- | --- | --- |
| `visible-instance-lists.test.ts`: 21 new cases on Babylon's real code | 11 failed; the other 10 hold what was right | under 0.1 s each |
| `frame-allocations.test.ts`: 1 new case | Failed | 19 ms |
| `babylon-internals-contract.test.ts`: two rows | Failed | |
| `e2e/disposed-instance.spec.ts`: pixels | Failed in all six cases | about 4 s |

The browser test compares the mesh with itself before it had an instance: disposed, hidden and disabled, with the mesh shown or hidden before. No pixel differs, from the first frame after on. Before the fix 709 or 794 pixels differed, of a mesh of about 960.

## Checks, on `c00c3271`

| Check | Result |
| --- | --- |
| Unit tests: 66 files on instances, pools, outlines and shadows, with the three always run | 2466 passed |
| Browser: `disposed-instance`, `scene-layer-batching`, `world-sprite-batching`, `sprite-blend-space`, `p10-tilemap`, `p17-particles`, `particle-graph`, `particle-launch`, `main-pass-exactness`, `instancing-parity`, `instance-parameters`, `shared-outline`, `portal`, `gpu-pick` | 33 passed |
| Browser: `pooled-lod` (with Foliage), `scene-modes` | 13 passed |
| Type checks: the editor's four programs, render; `pnpm lint:promises` | Pass |
| eslint on the changed files, public hygiene | No errors |
| Tooling tests | 282 passed, **1 failed** |

The tooling test that failed is "local preserves argument boundaries" in `agent-wait.test.mjs`. It fails in the same way on `7a103c31` in this environment, and the branch changes nothing under `scripts/`.

All browser runs were on software rendering, with a slightly older Chromium than the repository's Playwright asks for. Not tested: a real GPU, and WebGPU, which keeps a list for each pass.
