# Report: a one-sided Material under a mirroring Lattice cage

Branch `agent/lattice-mirror-culling-s9c2`. One commit of real work: `6a34e554`. The commit of this report is not to be merged. No pull request, no issue. **Nothing here is merged.**

**The base differs from the brief.** The work was done on `828bbb0c` and then moved onto `eebfc794`, the head of the fix round without its report, since both change the same proof, spec and page. The conflicts were resolved by keeping both sides, and all checks after the fix ran on the combined code.

A sub-agent implemented a written plan; its diff was reviewed and the checks were run again. Skills used: babylonjs, writing-tests, wait-efficiently.

## What was found

The finding was right. A one-sided Material under a cage that mirrors the whole mesh showed the inside. The fault also reached GPU picking, which found nothing where the outside should be, and Babylon's own two-sided Standard and PBR Materials, which were lit inward.

**Seen to fail before the fix:** the one-sided quad with an unlit, a lit and a Standard Material; the mirrored triangle in the Lattice proof; both variants of the GPU pick spec; and two-sided Standard and PBR, flat and with a normal map, front and back.

**Not seen to fail:** the later cases of the Lattice proof, which stops at its first failure; the frozen two-sided case, which was right before and guards the new value; and the new unit tests, which were not run on the old code.

## The fix

- When the cage changes, its owner works out whether the whole cage mirrors: a negative determinant at every corner of every cell, with Strength applied.
- A mesh that such a cage holds wholly answers `_getWorldMatrixDeterminant` with its sign turned. Babylon and Haptic ask that one method wherever they cull by winding. One shared function stands in for it, so nothing is allocated per mesh or draw. It goes when the cage stops mirroring, is switched off or is removed, or the mesh leaves it.
- A mesh that reaches out of the cage keeps its winding, since what stands outside is not mirrored. This is judged again only when the mesh or the cage's root moves.
- **The two corrections:** `hapticLatticeEnabled` is 2 where the winding is turned, and the varying gives its sign against that, so they neither cancel nor double. The facing tests of the fix round, with scale -1 under a mirroring cage among them, pass on the combined code.
- **Standard and PBR Materials** are right once the winding is turned, so `lattice-deformer-native.ts` did not change. As with a negative scale, this needs `twoSidedLighting`.

## Passes

| Pass | How it was confirmed |
| --- | --- |
| Main | Browser, pixels |
| GPU picking | Browser, orthographic and perspective |
| Outlines | Browser, and a unit test of the side culled |
| Geometry | A unit test of the side culled, and the browser for a two-sided unlit Material. No pixels of a one-sided one |
| Shadow casting | A unit test of the side culled. **No shadow pixels were checked** |

A cage that starts or stops to mirror by its Strength alone is covered in the browser for the main pass and by unit tests for the prepared batches, the shadow maps and the outline's kept entries.

## A cage that folds only a part of a mesh

Not fixed, by the brief; a unit test holds that it keeps its winding. A user sees the inside of the folded part with a one-sided Material: its front faces are missing and the far side shows through. A two-sided Haptic Material is lit rightly there; a two-sided Standard or PBR Material is lit inward on that part. The Deformer's documentation page does not speak of mirroring, so it did not change.

## Known limits

- **A flat mesh with Fit to Mesh:** its cage is only 0.0001 thick, so dragging the whole front layer of points behind the back one counts as mirroring. A one-sided flat mesh would then vanish from the front, where before it was drawn but lit from the wrong side. This comes from reading the code and was not tested. Moving single points does not cause it.
- A skinned mesh, or one whose Material moves vertices, is judged by its bounds at rest.
- For an extreme cage, negative corners do not prove that a cell is negative everywhere inside.
- **An older fault, not fixed:** after a mesh's only instance is disposed and the mesh itself is shown, it can be drawn in the wrong pose. It also happens without a cage.

## Checks, on `6a34e554`

| Check | Result |
| --- | --- |
| Unit tests: 105 files, the three always run among them | 3107 passed |
| Browser: `gpu-pick`, `two-sided-material`, `normal-map-tangents`, `lattice-deformer`, `render-targets`, `main-pass-exactness`, `geometry-pass-lighting`, `shared-outline` | 17 passed, 1 skipped |
| Type checks: the editor's four programs, render | Pass |
| eslint on the changed files, `pnpm lint:promises` | No errors |
| Policy tests (27), public hygiene | Pass |

The skipped test is the Lattice cost measurement, which runs only on request. All browser runs were on software rendering, with a slightly older Chromium than the repository's Playwright asks for.

New tests, locally: the one-sided case 9.5 s, the two-sided one 9.0 s, unit tests 2 to 64 ms each. With the added cases the Lattice proof takes 27 s and each GPU pick variant 4.5 s.
