# Report: a one-sided Material under a mirroring Lattice cage

Branch `agent/lattice-mirror-culling-s9c2`. Real work, in this order: `6a34e554` (reviewed before), then `e9a67832`, `3d06c56f`, `7312412e`, `fef5545b`, `efc03a18`. The handoff commit between the first and the rest, and the commit of this report, are not to be merged. No pull request, no issue. **Nothing here is merged.** This replaces the first report.

A sub-agent implemented a written plan. Its code was read, and all the checks below were run again afterwards. Skills used: babylonjs, writing-tests, wait-efficiently.

## The review's points

| Point | Commit | Result |
| --- | --- | --- |
| 1. The winding turns before the program with the cage draws | `7312412e` | Fixed |
| 2. A part that turns in the cage alternates | `3d06c56f` | Fixed |
| 3. `delete` on a mesh; a part taken out without a refresh | `e9a67832` | Both fixed |
| 4. The contract test | `fef5545b` | Pins that Babylon asks the mesh itself |
| 5. Pixels | `efc03a18` | Three cases |
| Twisted cages, on record | `3d06c56f` | Said in the reference row |

### 1. Frames while the program compiles

`Mesh.render` is the one path that draws a Material's previous program. There, each sub-mesh's draw now looks at the Effect it draws with: one compiled without the cage keeps the mesh's own winding. `_getWorldMatrixDeterminant` still answers by the cage alone, because Babylon also uses it to batch instances, which would otherwise part and join while programs compile. By reading, shadow maps, outlines and picks have no previous program: they draw a caged mesh only once the cage's program is ready.

The mesh that draws gets two more shared stand-ins for this, `render` and `_getDrawSideOrientation`.

**Pixels were possible.** With the new program held back, three steady frames were black before the fix: the quad was gone. Now they show the quad as it was, then mirrored, with no wrong frame between. Five unit cases hold a Standard and an authored Material, a mesh of two parts, an instance drawn alone and a cage that is removed. All five failed first.

**Also found and fixed:** a Standard or PBR Material that still drew the cage's program after the cage was removed was not told that it had gone.

### 2. A part that turns

A part counts as held once its rest bounds lie wholly in the cage's box, and stays so until their centre leaves it. It is judged afresh when the box or its bounds change, not on every change of the cage: Strength and the offsets are such changes too, and animating them would have brought the alternation back. The tests, a full turn in place and a centre that leaves, failed first.

A part that is first judged while its corners stand out starts unheld and becomes held as it turns: one change, then steady.

### 3. The override's life

The function stays on the mesh once it is set and answers by a map. A property taken off again is what slows an object, so nothing is taken off. It is one shared function, and the map gets an entry when a cage starts to turn a mesh, not per draw, so drawing allocates nothing.

It also asks whether the mesh is still under that cage, so a part taken out of the subtree is right at once, without a refresh. Both tests failed first.

### 4. What Babylon asks

Three cases on Babylon's real classes give one mesh its own answer and check that it is followed: by `Mesh.render` with `_getDrawSideOrientation`, by the shadow generator and by the activation of an instance. They pass on today's Babylon. Each was seen to fail when that Babylon method was made to ignore the mesh's own answer.

### 5. Pixels

The code already did these right, so each case was checked against code broken on purpose.

| Case | Held to | Seen to fail |
| --- | --- | --- |
| Shadow of a one-sided triangle | The shadow of the same mesh mirrored by its scale | Without the turned winding: no shadow at all, against 854 pixels |
| Geometry pass normal, one-sided | The outside is written and nothing on the inside | Without the turned winding: the reverse |
| A mesh that reaches out of the cage | See below | With every part counted as held |

**A mesh that reaches out of the cage, one-sided.** From the front, the half in the cage is missing and the half outside shows. From behind, the half in the cage shows its inside and the other half is culled.

## Known limits

- **A cage that folds only a part of a mesh** is not fixed, by the brief: a one-sided Material shows the inside of that part, and a two-sided Standard or PBR one is lit inward there.
- **A flat mesh with Fit to Mesh** has a cage only 0.0001 thick. Dragging the whole front layer of points behind the back one counts as mirroring, and a one-sided flat mesh would vanish from the front. From reading the code, not tested.
- Only the corners of the cells are tested, so a strongly twisted cage can be judged wrongly in a patch.
- **Instances in one batch, one in the cage and one out of it,** that share a winding only through the cage cannot both be right in the frames before the program links.
- A level of detail added without a refresh lacks the stand-in for `render` and can show the old fault while programs compile.
- The first cage on a Standard or PBR Material drops the programs the Material had: in a unit test the mesh was not drawn until the new one was ready. This was so before.
- A Material that draws its predecessor should be covered, since the draw's own Effect is asked. There is no test of its own for it.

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

## Checks, on `efc03a18`

| Check | Result |
| --- | --- |
| Unit tests: 105 files, the three always run among them | 3117 passed |
| Browser: `gpu-pick`, `two-sided-material`, `normal-map-tangents`, `lattice-deformer`, `render-targets`, `main-pass-exactness`, `geometry-pass-lighting`, `shared-outline` | 21 passed, 1 skipped |
| Type checks: the editor's four programs, render | Pass |
| eslint on the changed files, `pnpm lint:promises` | No errors |
| Policy tests (27), public hygiene | Pass |

The skipped test is the Lattice cost measurement, which runs only on request. All browser runs were on software rendering, with a slightly older Chromium than the repository's Playwright asks for.

New tests, locally: frames while compiling 1.5 s, geometry pass 2.7 s, shadow 3.4 s, reaching out of the cage 1.0 s; unit tests 3 to 47 ms each.

`agent/unlit-geometry-normal-s9c4` was cut from `6a34e554` before this round and does not hold it. It changes `main.tsx` beside a line this round changes.
