# Report: a one-sided Material under a mirroring Lattice cage

Branch `agent/lattice-mirror-culling-s9c2`. Real work, in this order: `6a34e554`, `e9a67832`, `3d06c56f`, `7312412e`, `fef5545b`, `efc03a18`, `6b66dc40`, `7858c1fb`, `cd59a264`, `b343259d`, `c3c718a3`, `90a76f19` (all reviewed before), `6b4114c4` and `24066dfa` (accepted), then `bc1af861` and `0b1209f8`. The commits of the five reports are not to be merged. No pull request, no issue. **Nothing here is merged.** This replaces the report before it.

Written directly, without a sub-agent. Skills used: babylonjs, writing-tests.

## Since the acceptance

| Point | Commit | Result |
| --- | --- | --- |
| 1. A part moved from one mirroring cage into another | `0b1209f8` | Fixed |
| 2. The comment in `surface-facing.ts` | `bc1af861` | Follows the centre rule, with the part outside the cage |

**1.** A cage now skips a listed part whose walk ends at another cage, or at none. It judges the part again as soon as the part is back, at whatever pose. The test moves a part between two components at one place in the world, there and back and there again, and then edits the first cage. It failed at the first move before.

**A related older fault, not fixed:** the widened bounds have no owner. When the first component is refreshed after the part has moved, it takes the part off its list and with it the bounds the second cage gave the part. In a probe the part's largest x went from 3 back to 1. The part can then vanish at the edge of the view until the second cage or the part changes. The probe is not in the branch.

**A group that leaves and returns while its root moved:** a cage no longer changes the winding of a part that is out, so the part comes back with the one it had, and the next judging, before the frame is drawn, corrects it for the new pose. This is by reading; I do not know of a late frame, and no test covers a moved root.

## The third review's points

| Point | Commit | Result |
| --- | --- | --- |
| 1. Take the cached record out | `6b4114c4` | Out, all of it |
| 2. Tests of the two sequences and their reverse | `6b4114c4` | Added; each failed on `90a76f19` |
| 3. Nothing kept that a walk does not need | `6b4114c4` | Only which cage turns a mesh, held weakly |
| 4. Reference row and comments | `24066dfa` | Corrected |

### 1 and 3. The walk is back

Both source files are as they were before `cd59a264`, but for comments. A turned mesh asks by walking its parents each time. What is kept is one weak map from a mesh to the cage that turns it; the entry goes when the cage stops turning the mesh. No parent is kept, so no disposed node stays alive through it.

**The walk is not a real cost.** Measured in a unit test's process, not in a browser, a thousand instances under one cage:

| Groups between | Asks of meshes no cage turned | Asks of turned meshes |
| --- | --- | --- |
| None | 0.006 ms | 0.07 ms |
| 2 | 0.008 ms | 0.07 ms |
| 5 | 0.009 ms | 0.10 ms |

That is about a ten-thousandth of a millisecond for each ask. Counted before, an instance drawn on its own walks four times a frame; a batched one walks once, by reading.

### 2. The sequences

Each of four sequences runs twice: asked at once after every move, and with a frame drawn after each.

- A part moved under a new group inside the component, which then leaves, and enters again deeper.
- A part moved out under a new group, which then enters, and leaves.
- A part in a group that leaves and returns.
- A part in a group that is put under a new group outside, which then enters, and leaves.

Two more have a group out for a frame that returns, or leaves, in the same frame as a Material swap or an edit of the cage. All ten failed on `90a76f19` and pass now, in 13 ms at most.

The last two also have the part return after the cage was judged without it. There the test refreshes the component first; see the known limits.

### 4. Pages and comments

- The reference row says that the winding is left alone by a cage that does not mirror whole, and by one that a mesh's centre is outside, and what such a surface looks like.
- The comment on the tolerance speaks of the centre.
- "Right at once" is true again, and the tests hold it.

## From the second round, unchanged

A part is held while the centre of its rest bounds lies in the cage's box, by its pose alone.

**What a user sees of a one-sided mesh that stands half out of a mirroring cage.** One draw has one winding, so only one half can be right:

| Centre | From the front | From behind |
| --- | --- | --- |
| In the cage | The half in the cage shows; the half outside is missing | The half outside shows its inside; the half in the cage is culled |
| Out of the cage | The half outside shows; the half in the cage is missing | The half in the cage shows its inside; the half outside is culled |

A mesh dragged through the face changes from one row to the other as its centre passes. A browser test holds both rows.

The swap proof waits until every held program is ready and the view draws no previous one. A unit test follows the geometry pass, the pick pass and a shadow map through the same change.

## Known limits

- **A cage that folds only a part of a mesh** is not fixed, by the brief: a one-sided Material shows the inside of that part, and a two-sided Standard or PBR one is lit inward there.
- **A mesh half out of the cage** has one half wrong, as above.
- **A flat mesh with Fit to Mesh** has a cage only 0.0001 thick. Dragging the whole front layer of points behind the back one counts as mirroring, and a one-sided flat mesh would vanish from the front. From reading the code, not tested.
- Only the corners of the cells are tested, so a strongly twisted cage can be judged wrongly in a patch.
- **Instances in one batch, one in the cage and one out of it,** that share a winding only through the cage cannot both be right in the frames before the program links.
- **A part that was out of the component when the cage was judged,** after a Material swap or an edit of the cage, has to be announced by a refresh when it returns, as any new part. Until then it is deformed and keeps its own winding. This was so before.
- A level of detail added without a refresh lacks the stand-in for `render` and can show the old fault while programs compile.
- The first cage on a Standard or PBR Material drops the programs the Material had, so the mesh is not drawn until the new one is ready. This was so before.

## An older fault, for a task of its own

After a mesh's only instance is disposed and the mesh itself is shown, it can be drawn in the wrong pose. **No cage is needed.**

**Steps**

1. Create a plane turned by (0.15, 0.1, 0.5), or by (0.15, pi + 0.1, 0.5) to see it from behind, with a one-sided Material.
2. Create one instance, parent it to the plane and set its rotation to 0.
3. Hide the plane with `isVisible` and draw until the view settles.
4. Dispose the instance, show the plane again and draw.

**Seen**

- From the front, an unlit plane that shows its normal read (0.81, 0.34, 0.14), where (0.81, 0.57, 0.11) is right. A lit one read 0.092, where 0.128 is right.
- From behind, where it should be culled, it was drawn with the same values as from the front, with an unlit, a lit and a Standard Material.
- In an earlier variant it stayed wrong over further frames, and after the plane was hidden and shown again.
- With an instance of scale -1, which is drawn on its own, the plane was right in most cases.

**Suspected, not proven:** Babylon's `mesh.pure.js`. `_registerInstanceForRenderId` starts a new list only when an instance registers. With the last one gone, `_getInstancesRenderList` falls back to an older list that still holds the disposed instance, and the plane is drawn as a batch with that instance's matrix. `removeInstance` clears nothing there. Hiding the last instance instead of disposing it might do the same; that was not tried.

## Checks

On `0b1209f8`:

| Check | Result |
| --- | --- |
| Unit tests: 64 files on the cage, its users and the compiler, with the three always run | 2209 passed |
| Browser: `normal-map-tangents`, `lattice-deformer`, `two-sided-material`, `shared-outline`, `gpu-pick` | 17 passed, 1 skipped |
| Render type check, eslint on the changed files, `pnpm lint:promises`, policy tests (27), public hygiene | Pass |

The editor was not type checked again: nothing in it changed.

On `24066dfa`:

| Check | Result |
| --- | --- |
| Unit tests: 105 files, the three always run among them | 3129 passed |
| Browser: `gpu-pick`, `two-sided-material`, `normal-map-tangents`, `lattice-deformer`, `render-targets`, `main-pass-exactness`, `geometry-pass-lighting`, `shared-outline` | 21 passed, 1 skipped |
| Type checks: the editor's four programs, render | Pass |
| eslint on the changed files, `pnpm lint:promises` | No errors |
| Policy tests (27), public hygiene | Pass |

The skipped test is the Lattice cost measurement, which runs only on request. All browser runs were on software rendering, with a slightly older Chromium than the repository's Playwright asks for.

**Merging with `agent/unlit-geometry-normal-s9c4`** gives one conflict, in `normal-map-tangent-proof.ts`. That branch's report says how to resolve it.
