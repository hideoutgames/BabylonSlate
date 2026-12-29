# Report: fixes to the follow-ups

Branch `agent/followups-fixes-s9c3`, cut from `35c44bfa`. Head of real work: `eebfc794`. The commit of this report is not to be merged. No pull request, no issue. **Nothing here is merged.**

Skills used: babylonjs, writing-tests, wait-efficiently.

| Item | Commit | Result |
| --- | --- | --- |
| 1. The mark of the restore rounds test | `8faed9de` | Waits for the thumbnails first |
| 2. The Lattice row | `1413ea8c` | Names Babylon's own Materials as the exception |
| 3. Order of the packaging warnings | `200c1f41` | It is the asset registry's |
| 4. Which warnings are listed | `544104d2` | The five that always throw |
| 5. Test gaps for the facing | `eebfc794` | Filled |

## 1. The mark

The spec now waits with the existing `waitForThumbnails` (the test hook `thumbnailsBusy`, which covers captures queued and under way) before it starts to record. The comments say that what the page links or draws with since then is recorded, whoever does it.

**Shown** in two throwaway copies of the spec, alike but for the wait. In both, the mark is set while the project's first capture is under way, and the thumbnails' timer is stretched from 15 s to 35 s, so that it ends after round one. Without the wait it failed: `nodeMaterial13` and `nodeMaterial19` were recorded and gone from round two. With it, it passed. One run each.

The mark had to be moved to the start of the project for this. At its place in the spec, forced captures of a new Material, plain or two-sided, were recorded too (four or five programs), but the editor held those programs until the end, so nothing failed. The hazard is real, but not every capture triggers it.

## 2. The Lattice row

It says that Haptic's own Materials ask `surfaceFrontFacing`, and that Babylon's Standard and PBR Materials still read `gl_FrontFacing` and are lit inward when two-sided. The mirroring cage branch fixes this and changes the row again.

## 3. Order

Play's check lists graphs, then Animation Graphs, then Code assets, each in the order of `registry.list()`. The page, the comment and the test's name say so. The test now has an Animation Graph beside the Code assets, and runs a second time with the registry's order reversed against the export's: the Code lines reverse with it. The behaviour did not change, so this test passed at once.

## 4. Scope

Both points are confirmed. A new test compiles each line, runs it in a game and compares the warning with what happens:

| Line | Warning | In the game |
| --- | --- | --- |
| A call of `MathLib.ecko`, `new` on it, a read from it, setting it | `code.library_function` | Throws |
| `MathLib.ecko ? 1 : 2`, `MathLib.ecko?.(1)`, `MathLib.ecko?.name` | `code.library_member` (new) | Undefined |
| `instanceof` with a class value | `code.class_instanceof` | Throws |
| A missing input, or an asset that is no input of that kind | `code.input_missing`, `code.input_kind` | Throws |
| `loadAsset` of a missing asset | `code.asset_missing` | Throws |

- **Changed:** reading a function that a library lacks has a warning of its own, with its own text and a row in the diagnostics page. The list takes the other five.
- **Not listed:** `code.async_dropped`, because such a method fails only if it calls an engine function after a wait, and references that are no literal, which may be right.
- **Known limit:** in `if (MathLib.ecko) MathLib.ecko()` the call is listed, though the game never reaches it.
- `scripting.md`, `exporter.md` and the publishing page say what is listed.

On the old code four tests failed: the three lines that only read, and the export's list.

## 5. The facing

- A mesh with scale -1 under a mirroring cage: lit, front and back, with and without stored tangents, and the Normal Map's direction.
- A cage that does not mirror, in the lit proof. It turns the mesh by 25 degrees. A cage that shears was tried first: without stored tangents the UV axes are then no longer square, which the expected direction takes them to be.
- The unlit geometry normal: ten quads in one frame of the production frame graph. Each mirrored quad is held to the plain one of its side.
- A program without a cage has no `vHapticLatticeMirror`: every mention stands inside `#ifdef HAPTIC_LATTICE`.

These pass on the code as it was. The one for the unlit normal was seen to fail, on the four rows under a mirroring cage, with `gl_FrontFacing` put back there.

**Found and not fixed:** the unlit Materials write the normal of the inside in the geometry pass, for every mesh, also a plain one, where lit Materials write that of the outside. The code says it follows Babylon's Standard Material, which works its normal out the same way. Ambient occlusion and reflections read it. Whether anything visible is wrong was not looked into. The new test does not pin the direction.

## Local times

| Test | Time |
| --- | --- |
| Lines that fail, 11 cases | 20 to 50 ms each |
| Order of the packaging warnings | 74 ms |
| Which warnings are listed | 31 ms |
| No varying without a cage | 9 ms |
| `normal-map-tangents`, three tests | 3.0 s, 8.3 s, 2.2 s |
| `play-restore-resources` | 1.6 min |

## Checks, on `eebfc794`

| Check | Result |
| --- | --- |
| Unit tests: 43 files, the three always run among them | 1491 passed |
| Browser: `normal-map-tangents`, `play-restore-resources`, `p14-export`, `p14-preview-build`, `preview-build-preparation` | 15 passed |
| Type checks of the editor's four programs | Pass |
| eslint on the changed files, `pnpm lint:promises` | No errors |
| Policy tests (27), public hygiene | Pass |

The render package changed only in a test. All browser runs were on software rendering, with a slightly older Chromium than the repository's Playwright asks for. The restore rounds spec ran once as committed.
