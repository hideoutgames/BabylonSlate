# Small faults, seventh batch

Branch `agent/small-faults-s7b8`, cut from `origin/main` at `aa60f46dfe`. Nothing is merged and no pull request is open.

## Result

Nine of the eleven items are changed: eight faults reproduced and fixed, each with a test that failed first, and the opt-in spec of item 11 changed but not run. Item 4 no longer reproduces. Item 5 reproduces by reading the code and is left, as its fix is a design choice.

| Item | Reproduced | Outcome | Commit |
| --- | --- | --- | --- |
| 1. Tilemap layer names cut | Yes, in the running editor | Fixed | `49ffecc4b7` |
| 2. Open Dropdown marks no option | Yes, in a test and in Play | Fixed | `2de60cf718`, Play test `dd3f70a24b` |
| 3. Narrow Outliner search at 2x | Yes, in the running editor | Fixed | `12beafa1d5`, corrected by `38cd859717` |
| 4. Slider with Step 0 | No, the page says so already | Nothing to do | |
| 5. Mirror black in a capture | Yes, by reading the code | Left, options below | |
| 6. Empty Multiply thumbnail | Yes, in the running editor | Fixed | `787bc1a554` |
| 7. Missing input listed twice | Yes, in a test | Fixed | `0e5e65527e` |
| 8. Size field cuts 100000 | Yes, in the running editor | Fixed | `5c0f5b4e9d` |
| 9. Clip name collision on duplicate | Yes, in a test | Fixed | `9656e63458` |
| 10. Imported normal map's UV | Yes, in a test | Fixed | `5ba7cbb284`, its test's type `82ab94662f` |
| 11. Frame cost spec's pictures | Yes, by reading the code | Changed, not run | `eb0a23a281` |

## The items

### 1. Tilemap layer names

At Touch Target Size 1.5x and 1194 px wide, the name "Ground" had 29 of the 44 px it needs. At 1x that name fits, and at 2x the buttons already went under it. A named list row now takes 8rem for its name in the touch layout, as `pin-list-editor.tsx` does; the desktop keeps 5rem. It applies to every named list. The component catalog says so.

Test: `e2e/touch-target-size.spec.ts`, "shows a layer's whole name at every size, its buttons under it where both do not fit" (1x, 1.5x and 2x). Before: 15 px hidden at 1.5x. Time: 8 s.

### 2. The open Dropdown

It is the in-game 2D Dropdown: every row of its open list drew the control's own background, the selected one too, although the arrow keys move the selection while the list is open. The selected row now carries the look that marks selected text in a 2D Text Input (the same blue at 40%), over the row's own Material or Texture and under its text. It follows the selection, and nothing is marked while nothing is selected. The page says so.

I took the existing selection look rather than a new setting. If the owner wants an authored one, it would be a new Material and Texture pair on the component.

Tests: `packages/render/src/ui-controls2d.test.ts`, "marks the selected option's row in an open Dropdown, and follows the selection" (18 ms), and the existing controls test in `e2e/scene-layer-controls.spec.ts`, which now opens a Dropdown with a red row Material in Play and reads the pixels of its rows. It fails with the mark taken out.

### 3. The narrow Outliner's search

"Search actors" needs 84 px. In the default panel of 256 px it had about 59 at 2x, and in a narrower one less still.

Two changes. An empty search field no longer keeps room for the clear button it does not show, which gives every search field 22 px more for its placeholder; the field's size does not change. And in the touch layout the Outliner's header wraps where less than 7rem is left for the field: New Folder and Add Actor then go under it, 8 px apart, since each button's hit area reaches 4 px past its top and bottom. The desktop layout does not wrap, and the default panel keeps one row at every size.

My first version (`12beafa1d5`) wrapped from 8rem, which put the default panel in two rows at 2x. An existing test caught it: in a 720 px high window the list was left too short to show its first row. `38cd859717` corrects that.

Test: `e2e/touch-target-size.spec.ts`, "keeps a narrow Outliner's search wide enough to read at every size" (three sizes, panels of 256 and 200 px, all but the last letter of the placeholder shows, no control lies over another). It failed first. Time: 20 s, most of it changing the setting three times.

The Inspector's and the Prefab window's headers use the same field with at most one button beside it, and were not changed.

### 4. A slider with Step 0

Not reproduced. The **2D Slider** page on main says both: an arrow key moves by 1/100 of the range when Step is 0, and **Increment** then counts each step as 1, "not as the 1/100 of the range a key moves by". The **2D Numeric Input** page says the same for its buttons. An earlier commit on main (`659a03cf`) added it.

Whether they should differ is open. In the default range of 0 to 1, Increment at Step 0 jumps from one end to the other, which is hardly what a graph author wants. Options: keep it as documented, or let Increment at Step 0 add its number itself or 1/100 of the range. Each changes what existing graphs do, so nothing was changed.

### 5. A Mirror in a Render Target Capture

Reproduced by reading. A Mirror draws only for the main camera, and only while that camera sees it (`mirrors.ts`: `update` returns while a capture draws, `place` asks the main view's frustum). Until its first draw it has no image, and its surface then outputs black (`mirror-reflection-block.ts`). The Mirror page says that captures show the reflection drawn for the main camera, but not what they show before there is one.

A capture that shows the main camera's reflection is a decision already made, so what stands in before it is one too. Options:

1. Show the environment until the first reflection, as a Mirror set to Moving Actors or Environment does. The code for it exists, but the surface compiles a second shader variant and switches between the two, which costs a compile on first sight.
2. Draw such a Mirror once for the main camera although it is out of view, when a capture shows it. No new variant, one extra scene draw, and the image is that of a camera that cannot see the Mirror, so it looks wrong rather than black.
3. Draw the reflection for the capture's own camera. Right in every case, but a scene draw for each Mirror and capture, and a second image for each.
4. Leave it and say on the page that the surface is black until the main camera has seen it.

I would take 1, or 4 if the cost is not wanted.

### 6. Multiply thumbnails

`FT_MatTextMultiply` is a Text Material with the Multiply blend. Multiply only darkens what is beneath, and a thumbnail is drawn over nothing. The same fault was wider than noted: a User Interface Multiply Material (`FT_MatUiMultiply`) was empty too, and a Surface one was a black ball. A Multiply Material's thumbnail is now drawn over white, where its colour shows as it is, and what it leaves white stays clear. Decal Materials already had a stage behind them and do not change.

I checked it with Materials of the same three kinds, not with the Feature Test project itself. The starter was not touched. A Prefab whose mesh has a Multiply Material still draws over nothing.

Tests: `packages/render/src/asset-thumbnail.test.ts`, "draws a Multiply Material over white, where its color shows, and leaves clear what it does not darken" (132 ms), and `e2e/asset-thumbnails.spec.ts`, "a Multiply Material's thumbnail shows its color, clear around it" (7 s), which reads the stored pictures.

### 7. Recursive Material Functions

With function A open and A calling B calling A, the check read A once as the open document and once more through the calls. The check now knows the open function's own asset and does not read its body again. The error about the loop itself is unchanged.

Test: `packages/shader-graph/src/validate.test.ts`, "reports what is wrong in the open function once, not again through the call that leads back to it" (under 1 ms).

### 8. The Skybox's Size

The field beside a slider had a fixed 4rem, which leaves 30 px for digits; 100000 needs 44 and the largest Size, 1000000, needs 52. The field now has room for the largest whole number it takes. Fields up to 9999 keep 4rem, so only rows with a larger limit change, among them a light's Intensity. The slider beside them gets shorter by as much.

Test: `e2e/editor-density.spec.ts`, "a slider row's number field shows the largest value it takes" (13 s, most of it opening the project).

### 9. Duplicating a Scene with bound Timeline Clips

`FT_World` has a clip bound to a Timeline asset. The duplicate kept the binding, so the asset held two clips of one name, which is an error. The Timeline page already states the rule for a single clip: Duplicate, Copy and Paste leave the copy unbound. Copying the whole Scene or Scene Layer now follows it. When a folder is copied and the Timeline is in it, the copied clip belongs to the copied Timeline, as before. 2D and 3D Timeline Clip assets keep their binding: they cannot be without one, and a copy has a name of its own. The page says so.

Test: `packages/assets/src/registry.test.ts`, "leaves a copied Scene's Timeline Clips unbound, as a copied clip is, unless their Timeline is copied with it" (4 ms). It uses a small Scene, not `FT_World` itself.

### 10. An imported normal map's UV

Reproduced: the texture was sampled with its own UV, but the Normal Map node's UV pin stayed empty, so the bend followed the mesh's first UV set. The pin is now wired where that changes a direction: another UV set, a rotation, or a scale that mirrors, moving rotations included. A texture that is only tiled or offset leaves the pin empty, since its directions are those of the mesh's UV.

**How this meets the tangents change.** On that branch a Normal Map with a wired UV pin does not use the mesh's stored tangents. Wiring every transform would have taken the stored tangents away from every tiled import for no gain, which is why tiling and offsets stay unwired. For the cases that are wired:

- Rotated or mirrored on the first UV set: the per-pixel frame is the right one, as the stored tangents lie along the unturned UV.
- A map on the second UV set: a file's tangents are meant for the set its normal map uses, so they would fit, but the rule ignores them and the per-pixel frame, which follows the same UV, stands in. The result is right up to the difference between baked and derived tangents. Using the stored ones would need a mark on the imported node, which I leave as an idea.

Test: `packages/assets/src/importers/gltf-material.test.ts`, "gives Normal Map the UV its texture lies in where that turns its directions, and leaves tiling and offset to the mesh's UV" (1 ms). It checks the imported graph, not a drawn picture.

### 11. The frame cost spec

The `pixels` phase now takes its pictures with `canvasShot`. It was type checked and linted, **and not run**: the spec is opt-in and needs a GPU.

## Checks

The branch's last real commit is `38cd859717`. It changes the shared search field's padding, the Outliner header and one test, so what those touch was run again on it, and the rest was not.

| Check | Ran on | Result |
| --- | --- | --- |
| Unit tests: every changed test file, the tests of what uses the changed code (registry, importers, property grid, lists, Outliner, Material editor, Tilemap editor, 2D controls, overlays, thumbnails), all of `packages/shader-graph` and the docs site, the Feature Test gate and the two files that are always run | `82ab94662f` | 79 files, 1641 tests, all passed |
| Unit tests of everything that uses a search field, the Outliner and the two files that are always run | `38cd859717` | 15 files, 304 tests, all passed |
| Browser specs of all touched areas (touch sizes, panel headers, Outliner, Place Actors, Scene Layer controls and sizes, thumbnails, density, sliders, gallery, area lights, Tilemap, Timeline clips, Scene modes, Skybox, Materials, Compiler Results, UV orientation) | `82ab94662f` | 84 passed, 2 skipped, 1 failed: the Outliner at 2x, corrected as item 3 says |
| Touch sizes and panel headers, the failed test among them, in the desktop and the iPad project | `38cd859717` | 20 passed |
| Add Node search, Global Search, Place Actors, Outliner folders, gallery, density | `38cd859717` | 24 passed, 3 skipped |
| Type check: the editor's four programs, `packages/render`, `assets`, `shader-graph` | Before the last commit; the editor's app and browser test programs again on `38cd859717` | Passed |
| Type check of `packages/editor-kit` | `38cd859717` | Passed |
| ESLint on every changed source file | `38cd859717` for the files it changes, earlier for the others | No errors; 5 warnings on lines this branch did not write |
| Node tooling tests (six files) and the public hygiene check | `38cd859717` | 22 passed, no violations |

The skipped tests run only on the iPad project or a real touch screen. The browser specs ran in the Chromium already present, one revision older than the project's Playwright asks for.

## Not tested

- A real GPU, a real iPad, Safari.
- The Feature Test project itself for items 6 and 9.
- A phone's layout for items 1 and 3, whose lists and headers have their own sizes there.
- A drawn picture of an imported model with a second UV set.

## Skills and rules used

babylonjs, editor-ui-components, shadcn and writing-tests, the component catalog's rules, the gesture rules and the Feature Test rule (which does not apply: no feature or authored data changed).
