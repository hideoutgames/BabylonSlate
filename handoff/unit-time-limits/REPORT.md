# Time limits for slow unit tests: report

Branch `agent/unit-test-time-limits-s7b6`, cut from `main` at `aa60f46d`. Real commits end at `9cbef490`: one each for `apps/docs`, `apps/editor`, ten packages and the repository root (`playwright.config.test.ts`). Only limits changed: 89 lines in 65 files, one per test call.

Task A: `0ad2e438` on `agent/packaging-graph-errors-s7b1` states the known plugin limit in `exporter.md`. It comes after that branch's handoff-only commit `718586ef`, so leave that one out and take this one.

## Result

- 158 tests took 2 s or more in at least one of the three CI runs (83 of them 3 s or more). Every stage of the unit job is included, also the short fourth one. All 158 were matched to a test in the source.
- 102 of them, in 89 test calls, got a new or higher limit. The table counts each case of an `it.each`; one limit covers all cases of a call.
- 56 of them, in 44 calls, already satisfied the rule and are unchanged.
- New limits are four times the slowest time, rounded up to the next 10 s, and at least 30 s.

## Choices to check

- **Limits set for a whole file or describe block.** Some files already had one. It counts as an explicit limit: kept where it satisfies the rule (8 of the 44 calls), and where it does not, the test got its own. No file-wide or block-wide limit was added or changed.
- **Shared constant.** One test in `shadows-2d.test.ts` used `REFERENCE_TIMEOUT_MS` (30 s) and needed more, so it has its own number; the constant is unchanged.

## What the logs do not show

- No line gives the time of a `beforeAll` or `beforeEach`, so no hook limit was changed. A slow hook could only hide in a file's total.
- Those totals can be much larger than the listed tests: 57 s in `particle-graph-realize.test.ts`, 34 s in `graph-editor.test.tsx`, 29 s in `create-engine.play.test.ts`. None of these three has a `beforeAll` or `beforeEach`. The log does not say what the rest is; many tests too short to be listed would explain it.
- `runtime-navigation.test.ts` has 9 s unlisted and does have such hooks, on the default limit. That is the one place a slow hook is plausible; the logs cannot confirm it.

## Checks, all on `9cbef490`

| Check | Result |
| --- | --- |
| The 65 changed files and the two always-run files, once each, in three runs (797, 167 and 1,511 tests) | 67 files, 2,475 tests passed |
| Type check: editor (app, test, node, e2e), `apps/docs` and the ten packages | Passed |
| eslint on the changed files | No errors; one warning about a hook dependency in `material-editing-context.test.tsx`, on a line not changed here |
| Six policy test files | 22 passed |
| Public hygiene | No violations |

`playwright.config.test.ts` was run and linted but is in none of those type checks. Nothing ran under coverage or on a hosted runner. Skill used: writing-tests.

## Tests changed

Times and limits in milliseconds.

| File | Test | Slowest CI time | Limit before | Limit after |
| --- | --- | ---: | --- | ---: |
| `apps/docs/src/node-previews.test.ts` | leaves no style on a drawing's svg, which Vue would not compile to a static string | 8,345 | 30_000 | 40_000 |
| `apps/docs/src/sidebar.test.ts` | reaches every docs page except the home page | 2,125 | default 5_000 | 30_000 |
| `apps/editor/src/components/anim-graph-editor.test.tsx` | hydrates typed row reads and offers Definition nodes in transition rules | 2,059 | default 5_000 | 30_000 |
| `apps/editor/src/components/content-browser-workspace.grid.test.tsx` | offers no deleted Parent Class again, and keeps the last choice that still exists | 3,719 | 20_000 | 30_000 |
| `apps/editor/src/components/content-browser-workspace.grid.test.tsx` | opens every asset New Asset makes, whatever its kind | 3,373 | default 5_000 | 30_000 |
| `apps/editor/src/components/content-browser-workspace.grid.test.tsx` | starts a Data Tree without the Data Definition chosen last once that is deleted, and keeps one that still exists | 2,732 | default 5_000 | 30_000 |
| `apps/editor/src/components/content-browser-workspace.grid.test.tsx` | takes a Class name whose class id another Class uses in New Asset and Rename: the file-name rule numbers it | 2,247 | default 5_000 | 30_000 |
| `apps/editor/src/components/content-browser-workspace.grid.test.tsx` | renames, moves and deletes nothing while Play is stopped, when an open document could not follow, and says why | 2,033 | default 5_000 | 30_000 |
| `apps/editor/src/components/feature-test-check-dialog.test.tsx` | starts the automated run its project was opened for without a tap, and hands it the text Copy Report gives | 2,112 | default 5_000 | 30_000 |
| `apps/editor/src/components/git-benchmark-dialog.test.tsx` | prefills an Integrated project's repository and default branch | 3,672 | default 5_000 | 30_000 |
| `apps/editor/src/components/homepage-theme-settings.test.tsx` | shows a non-interactive preview and keeps Style collapsed until opened | 2,099 | default 5_000 | 30_000 |
| `apps/editor/src/components/homepage.test.tsx` | deletes only the selected projects it can delete, after the confirmation phrase | 2,028 | default 5_000 | 30_000 |
| `apps/editor/src/components/keybind-settings.test.tsx` | records a second chord pressed straight after as a two-step shortcut | 2,054 | default 5_000 | 30_000 |
| `apps/editor/src/components/material-custom-glsl.test.tsx` | offers Texture for inputs and keeps output types numeric | 2,355 | default 5_000 | 30_000 |
| `apps/editor/src/components/project-extensions-settings.test.tsx` | keep the new file when it replaces a removed one on a disk that ignores case | 3,150 | default 5_000 | 30_000 |
| `apps/editor/src/components/project-extensions-settings.test.tsx` | keep the new file when it replaces a removed one on a disk that tells case apart | 3,117 | default 5_000 | 30_000 |
| `apps/editor/src/components/project-extensions-settings.test.tsx` | turns a package gameplay and saves its game entry and new code files under code/ | 2,089 | default 5_000 | 30_000 |
| `apps/editor/src/components/project-extensions-settings.test.tsx` | are refused by New Code File and Add Code File | 2,003 | default 5_000 | 30_000 |
| `apps/editor/src/components/render-quality-fields.test.tsx` | applies the local shadow count with each preset and makes its category Custom after an edit | 3,288 | default 5_000 | 30_000 |
| `apps/editor/src/components/render-quality-fields.test.tsx` | caps Mirror Reflections within the Geometry tier, with no cap at any tier | 2,471 | default 5_000 | 30_000 |
| `apps/editor/src/components/render-quality-fields.test.tsx` | shows each Post-Processing tier's effect detail and keeps a manual detail Custom | 2,069 | default 5_000 | 30_000 |
| `apps/editor/src/components/render-quality-fields.test.tsx` | edits Water quality within its tier and disables rows whose feature is off | 2,035 | default 5_000 | 30_000 |
| `apps/editor/src/components/scene-layer-switcher-fields.test.tsx` | keeps class-only entries and edits inherited defaults without losing other entries | 2,592 | default 5_000 | 30_000 |
| `apps/editor/src/components/settings-modal.test.tsx` | shows CEL controls only in CEL and retains their values when returning from PBR | 2,328 | default 5_000 | 30_000 |
| `apps/editor/src/components/settings-text-fields.test.tsx` | keeps the app's Display Name | 2,281 | default 5_000 | 30_000 |
| `apps/editor/src/components/timeline-clip-asset-editor.test.tsx` | names a new proxy from the dialog's Name field, numbered when another proxy has it | 2,838 | 20_000 | 30_000 |
| `apps/editor/src/components/timeline-clip-asset-editor.test.tsx` | adds an Actor proxy from the Class list, and edits its name and Editor Preview in the Inspector | 2,075 | default 5_000 | 30_000 |
| `apps/editor/src/context/material-editing-context.test.tsx` | says that the shader took too long when the build outlasts Compile's wait, until the build ends | 10,222 | 20_000 | 50_000 |
| `apps/editor/src/context/particle-graph-editing-context.test.tsx` | says that the build took too long when it outlasts Compile's wait, until it ends | 3,191 | 12_000 | 30_000 |
| `apps/editor/src/lib/code-api-declarations.test.ts` | type loadAsset's result by its type argument, as the node functions taking that asset type accept it | 2,147 | default 5_000 | 30_000 |
| `apps/editor/src/lib/code-save-game.test.ts` | write a field by its name, save, start a new game, load and read it back, as the field's Set and Get Save nodes do | 2,297 | default 5_000 | 30_000 |
| `apps/editor/src/panels/graph-panel.test.tsx` | shows the event a graph already has instead of adding a second, and puts a dragged wire on it | 4,967 | 20_000 (file) | 30_000 |
| `apps/editor/src/panels/graph-panel.test.tsx` | renders no other open function graph for a selection in the focused one | 3,062 | 20_000 (file) | 30_000 |
| `apps/editor/src/panels/graph-panel.test.tsx` | offers a Get row for a component its parent Class adds, and counts its parent's Rigid Body for its own Collider | 2,470 | 20_000 (file) | 30_000 |
| `apps/editor/src/panels/graph-panel.test.tsx` | shows a broken node after a compile, clears it once fixed, and holds it back when it breaks again | 2,254 | 20_000 (file) | 30_000 |
| `apps/editor/src/panels/graph-panel.test.tsx` | keeps the type and value when Out is unhooked right after an Inspector edit (saved and reopened between: true) | 2,155 | 20_000 (file) | 30_000 |
| `apps/editor/src/panels/inspector-panel.execute-script.test.tsx` | adds inputs and outputs and persists object, array and map types | 3,803 | default 5_000 | 30_000 |
| `apps/editor/src/panels/save-game-panels.test.tsx` | changes the type and container of a field with a typed starting value | 2,313 | default 5_000 | 30_000 |
| `apps/editor/src/panels/save-game-panels.test.tsx` | adds a field of the picked type under a free NewField name and renames it inline | 2,043 | default 5_000 | 30_000 |
| `apps/editor/src/panels/scene-details-panel.test.tsx` | adds a 2D element to one Scene Layer actor inside its root layout box, and to several as root components | 2,407 | default 5_000 | 30_000 |
| `apps/editor/src/panels/scene-details-panel.test.tsx` | starts rendering override categories closed and restores manual collapse state after search | 2,271 | default 5_000 | 30_000 |
| `apps/editor/src/panels/scene-details-panel.test.tsx` | opens selectable immutable Entry IDs on demand and preserves each repeated pass through reordering | 2,198 | default 5_000 | 30_000 |
| `apps/editor/src/panels/scene-details-panel.test.tsx` | follows the prefab's text and lists on a placed copy until edited, and again after Reset | 2,159 | default 5_000 | 30_000 |
| `apps/editor/src/panels/scene-outliner-panel.menu.test.tsx` | bounds actor and asset reads when selection rebuilds many row menus | 2,364 | default 5_000 | 30_000 |
| `apps/editor/src/panels/viewport-panel.test.tsx` | keeps Engine Settings open, focused and interactive while its Scalability change waits, then updates rendering once it closes | 2,799 | default 5_000 | 30_000 |
| `apps/editor/src/panels/water-panels.test.tsx` | records a Wave Height scrub as one undo step and keeps the earlier history | 4,135 | default 5_000 | 30_000 |
| `apps/editor/src/services/feature-test-check.test.ts` | probes every Profile row's GPU work: the window's counters on each, and serialised frames after each but the warm-up and the hold windows before the last | 39,876 | 120_000 (describe) | 160_000 |
| `apps/editor/src/services/feature-test-check.test.ts` | skips a step whose setting already holds its value, and the baseline after it, without sampling either | 2,721 | default 5_000 | 30_000 |
| `packages/assets/src/area-emission.test.ts` | prefilters minified source detail instead of aliasing the original raster | 21,870 | 30_000 | 90_000 |
| `packages/assets/src/move-notes.test.ts` | a folder's rename that changes only letter case settles the same when the open that settles it is cut short too | 3,475 | default 5_000 | 30_000 |
| `packages/assets/src/msdf/onest-msdf.test.ts` | is reproduced byte for byte from Onest-Latin-Variable.woff2 with the default options at weight 400 | 34,064 | 120_000 (file) | 140_000 |
| `packages/assets/src/occluder-bake.test.ts` | never reaches outside a random convex model (fuzz) | 3,626 | default 5_000 | 30_000 |
| `packages/assets/src/tilemap-chains-reference.test.ts` | builds generated maps as the reference does, from nothing and through a cache over a run of edits | 12,096 | 30_000 | 50_000 |
| `packages/core/src/text2d-renderer-parity.test.ts` | breaks, sizes and places every glyph the same for the same Font and size | 3,226 | default 5_000 | 30_000 |
| `packages/core/src/water-blend.test.ts` | shows one body's waves running on into the other's water, alike from both sides of every seam | 2,059 | default 5_000 | 30_000 |
| `packages/core/src/water-reused-outputs.test.ts` | samples the surface and its blends into a kept sample as into a new one, found or not | 14,176 | 30_000 | 60_000 |
| `packages/editor-kit/src/property-grid.context-menu.test.tsx` | copies a row's value and pastes it into a row that takes it, as one finished edit | 3,207 | default 5_000 | 30_000 |
| `packages/graph-ui/src/graph-detail.test.tsx` | never shows boxes for a pan, at full detail, in a small graph, or for a move with no user event | 2,098 | default 5_000 | 30_000 |
| `packages/graph-ui/src/graph-editor.test.tsx` | mounts only viewport-near nodes when the host has a measured size | 2,728 | 15_000 | 30_000 |
| `packages/graph-ui/src/graph-editor.test.tsx` | keeps a selected off-screen node mounted so Copy stays available | 2,259 | 15_000 | 30_000 |
| `packages/graph-ui/src/graph-editor.test.tsx` | keeps a focused off-screen node mounted when virtualizing | 2,138 | 15_000 | 30_000 |
| `packages/graph-ui/src/graph-editor.test.tsx` | keeps virtualizing after a later 0×0 host size (hidden tab) | 2,009 | 15_000 | 30_000 |
| `packages/graph-ui/src/graph-format.test.ts` | routes only Start and Target around the nodes in their way, left to right, with at most two knots each | 2,012 | default 5_000 | 30_000 |
| `packages/navigation/src/bake.test.ts` | dynamic, closes ground with less than Walkable Height of room under it, as a static one does | 2,345 | default 5_000 | 30_000 |
| `packages/physics/src/character-simulation.test.ts` | a character that runs and jumps at random through 3d rooms never gets stuck, inside something or lost | 20,682 | 60_000 | 90_000 |
| `packages/physics/src/havok-place-bodies.test.ts` | leaves every body, contact and query as a teleport and a target at the same pose do, one body at a time | 3,190 | default 5_000 | 30_000 |
| `packages/render/src/asset-thumbnail.test.ts` | ends a capture at the ceiling it was given instead | 2,732 | 20_000 | 30_000 |
| `packages/render/src/atmosphere-sky.test.ts` | spreads a moving sun's table over frames, shows only whole ones and ends at the sun's own | 2,352 | default 5_000 | 30_000 |
| `packages/render/src/create-engine.play.test.ts` | draws again until a Scene Layer that was left out of the frame is ready | 2,536 | default 5_000 | 30_000 |
| `packages/render/src/create-engine.quality-memory.test.ts` | applies a level that fits alone but not beside the one it replaces, back and forth | 3,896 | default 5_000 | 30_000 |
| `packages/render/src/create-engine.quality-memory.test.ts` | draws a level that does not fit without the effects it names, and all of the next one that does | 2,163 | default 5_000 | 30_000 |
| `packages/render/src/editor-scene-sync.order.test.ts` | draws ties after any run of deletes, undos, moves, inserts and reparents as a Scene opened in that state does | 8,083 | 30_000 | 40_000 |
| `packages/render/src/material-node-domains.test.ts` | compiles to the same shader inside a Material Function and through a Named Reroute | 4,098 | default 5_000 | 30_000 |
| `packages/render/src/render-target-capture-quality.test.ts` | retries a failed Full Quality preparation at most once a second and warns once | 2,933 | 15_000 | 30_000 |
| `packages/render/src/repeated-frames.test.ts` | copies every recorded frame into the same memory, however many there are | 3,430 | default 5_000 | 30_000 |
| `packages/render/src/retained-frustum-cull.test.ts` | never makes a reader that drains once a frame start over because another never drains | 2,528 | default 5_000 | 30_000 |
| `packages/render/src/scene-render-coordinator.test.ts` | finishes a cold load whose short links together outlast every preparation bound | 2,835 | default 5_000 | 30_000 |
| `packages/render/src/scene-render-coordinator.test.ts` | finishes a cold load whose short links together outlast every preparation bound | 2,831 | default 5_000 | 30_000 |
| `packages/render/src/shadows-2d.test.ts` | gives the identical ring for a long chain through the radius | 8,813 | 30_000 | 40_000 |
| `packages/render/src/skeleton-preview.test.ts` | leaves out the Velociraptor's armature object and end markers, and selects a marker's bone for it | 2,034 | default 5_000 | 30_000 |
| `packages/render/src/text2d-mesh.test.ts` | give a glyph larger than a page a page of its own size | 2,759 | default 5_000 | 30_000 |
| `packages/render/src/water-contact-field.test.ts` | slices a floating object into the arrays of its last slice, exactly as a field that never saw it before | 11,569 | 30_000 | 50_000 |
| `packages/render/src/water-contact-field.test.ts` | keeps the contacts of more objects than one interval slices up with a surface that never stops, while some objects move every frame | 4,278 | default 5_000 | 30_000 |
| `packages/render/src/water-contact-field.test.ts` | keeps the contacts of more objects than one interval slices up with a surface that never stops, while nothing else moves | 3,680 | default 5_000 | 30_000 |
| `packages/render/src/water-contact-raster.test.ts` | builds the same bytes in tiles of any size as in one window (range 3 m) | 2,489 | default 5_000 | 30_000 |
| `packages/runtime/src/physics-sync-preparation.test.ts` | reads the ordered actor list once and each body pose into a pooled object for 2048 body readbacks | 2,476 | default 5_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 8, under one root) | 4,000 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 4, of many trees) | 3,206 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 5, of many trees) | 3,186 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 2, of many trees) | 2,874 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 1, of many trees) | 2,790 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 6, of many trees) | 2,779 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 7, under one root) | 2,591 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 11, under one root) | 2,540 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 3, of many trees) | 2,357 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 10, under one root) | 2,212 | 20_000 | 30_000 |
| `packages/runtime/src/scene-layer-layout-trees.test.ts` | places and reports every element as laying the whole layer out does, whatever changed (seed 9, under one root) | 2,077 | 20_000 | 30_000 |
| `packages/runtime/src/snapshot-incremental.test.ts` | publishes the frames and despawns a whole-World pass publishes, for every seeded edit sequence | 4,060 | default 5_000 | 30_000 |
| `packages/source-control/src/git/repository.test.ts` | answers an asset's history without reading a long branch to its end, which only a request for older history does | 5,242 | 20_000 | 30_000 |
| `packages/source-control/src/sync-port.contract.test.ts` | starts a branch at HEAD that the next push creates on the remote, where another copy lists it and switches to it | 2,898 | default 5_000 | 30_000 |
| `packages/test-kit/src/public-hygiene.test.ts` | has no violations in tracked content | 3,146 | 20_000 | 30_000 |
| `playwright.config.test.ts` | runs touch and landscape tests on iPad and keeps the rest on desktop | 34,676 | 60_000 | 140_000 |
