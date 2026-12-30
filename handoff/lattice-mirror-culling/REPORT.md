# Report: a one-sided Material under a mirroring Lattice cage

Branch `agent/lattice-mirror-culling-s9c2`. Real work, in this order: `6a34e554`, `e9a67832`, `3d06c56f`, `7312412e`, `fef5545b`, `efc03a18` (reviewed before), then this round's `6b66dc40`, `7858c1fb`, `cd59a264`, `b343259d`, `c3c718a3`, `90a76f19`. The commits of the three reports are not to be merged. No pull request, no issue. **Nothing here is merged.** This replaces the report before it.

This round was written directly, without a sub-agent: the changes are small. Skills used: babylonjs, writing-tests.

## The second review's points

| Point | Commit | Result |
| --- | --- | --- |
| 1. The hold rule depends on history | `6b66dc40` | Replaced: the centre alone decides |
| 2. Comments | `7858c1fb`, `b343259d` | Corrected |
| 3. The parents walked on every ask | `cd59a264` | Resolved once, until a parent changes |
| 4. The swap proof's twenty frames, and the other passes | `90a76f19`, `c3c718a3` | Waits for the program; three passes added |

### 1. One answer for one pose

A part is held while the centre of its rest bounds lies in the cage's box, and not otherwise. Nothing is remembered. The test moves a part to seven poses, each reached from inside and from far out, after another box, by a new owner and after a spell with the Deformer off. It has one answer for each. Centres 0.01 inside and 0.01 outside the face are among them. The bar that turns in place stays turned.

**What a user sees of a one-sided mesh that stands half out of a mirroring cage.** One draw has one winding, so only one half can be right:

| Centre | From the front | From behind |
| --- | --- | --- |
| In the cage | The half in the cage shows; the half outside is missing | The half outside shows its inside; the half in the cage is culled |
| Out of the cage | The half outside shows; the half in the cage is missing | The half in the cage shows its inside; the half outside is culled |

A mesh dragged through the face changes from one row to the other as its centre passes. A browser test holds both rows.

### 2. Comments

The three named are corrected. Writing the test of point 4 showed one more thing: only an authored Material has a pick program of its own, which draws nothing until it is ready. A Standard or PBR Material picks as it draws, with its previous program meanwhile. The comment and the reference row say so.

### 3. The walk

Each turned mesh keeps one small record: its cage, and whether it was under it when last resolved. It is made when a cage first turns the mesh and reused after that, so asking allocates nothing. The parents are walked again only if the mesh's own parent, its master or any cage's marks changed. A bind of a turned mesh uses the same record instead of two walks.

**A mesh cannot see a group above it move.** The cage therefore keeps the nodes between its root and its parts, compares their parents once each frame, and has the records resolved again when one changed. A group that leaves is followed from the next frame, and a mesh moved itself at once.

A unit test has a hundred instances in a group under one mirroring cage, each asked three times a frame (the determinant, the draw's side, the bind). The first frame walks 100 times, and those after it none. With the record ignored it reads 400 in the first frame. With the check of the groups taken out, the test of a group that leaves fails.

### 4. The swap proof and the other passes

- **The proof** goes on until every held program is ready and the view draws no previous one, for 60 seconds at most, then five frames more. With the release delayed by two seconds it still passed.
- **The unit test** now follows the geometry pass, the engine's own pick pass and a shadow map through the same change, for a Standard and an authored Material. While the program is held, the geometry pass draws the previous one with the mesh's own winding, the shadow map draws nothing, and a pick does as said in point 2. Afterwards all three draw deformed and turned. This passed on the code as it was.

## Known limits

- **A cage that folds only a part of a mesh** is not fixed, by the brief: a one-sided Material shows the inside of that part, and a two-sided Standard or PBR one is lit inward there.
- **A mesh half out of the cage** has one half wrong, as above.
- **A flat mesh with Fit to Mesh** has a cage only 0.0001 thick. Dragging the whole front layer of points behind the back one counts as mirroring, and a one-sided flat mesh would vanish from the front. From reading the code, not tested.
- Only the corners of the cells are tested, so a strongly twisted cage can be judged wrongly in a patch.
- **Instances in one batch, one in the cage and one out of it,** that share a winding only through the cage cannot both be right in the frames before the program links.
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

On `c3c718a3`; the commit after it changes only the swap proof, whose spec was run again on it.

| Check | Result |
| --- | --- |
| Unit tests: 105 files, the three always run among them | 3121 passed |
| Browser: `gpu-pick`, `two-sided-material`, `normal-map-tangents`, `lattice-deformer`, `render-targets`, `main-pass-exactness`, `geometry-pass-lighting`, `shared-outline` | 20 passed, 1 skipped, 1 failed: the swap proof |
| Browser: `normal-map-tangents`, on `90a76f19` | 9 passed |
| Type checks: the editor's four programs, render | Pass |
| eslint on the changed files, `pnpm lint:promises` | No errors |
| Policy tests (27), public hygiene | Pass |

The swap proof failed because its first version of the new wait looked for the program in the wrong render pass and ran into its own time limit; `90a76f19` corrects that. The skipped test is the Lattice cost measurement, which runs only on request. All browser runs were on software rendering, with a slightly older Chromium than the repository's Playwright asks for.

New tests, locally: the unit tests 3 to 240 ms each, the swap proof 1.1 s, both rows of the half-out mesh 1.1 s.
