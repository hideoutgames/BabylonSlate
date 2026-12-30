# Audit of the asset types and the editor's tools around them

Branch `agent/feature-audit-assets-s10b`, cut from `7a103c31ac`. Checked at `5d4279e78e`; only this file came after it.

**Stopped at a checkpoint on the owner's word, 2026-12-30. No fix is half made. Every row was given a result, but 13 pages were not reached at all and 39 only in part.**

- **Not reached at all:** `docs/projects/dialogue.md`, `docs/scenes/streaming.md`, `docs/assets/font.md`, `docs/projects/source-control.md`, `docs/projects/extensions.md`, `docs/scenes/landscape.md`, `docs/scenes/timeline.md`, `docs/projects/storage.md`, `docs/debugging/index.md`, `docs/scenes/prefabs.md`, `docs/editor/color-palettes.md`, `docs/scenes/actors.md`, `docs/scenes/scene-layers.md`.
- **Reached in part:** `docs/assets/plugin-settings.md`, `docs/editor/search.md`, `docs/scripting/editor-scripting.md`, `docs/assets/audio-mixer.md`, `docs/assets/global-event.md`, `docs/assets/global-parameter-collection.md`, `docs/assets/material-instance.md`, `docs/assets/skybox-creator.md`, `docs/assets/sound-attenuation.md`, `docs/scenes/index.md`, `docs/assets/curve.md`, `docs/assets/particle-emitter.md`, `docs/assets/particle-system.md`, `docs/assets/save-game.md`, `docs/assets/sprite-animation.md`, `docs/assets/code.md`, `docs/assets/data-tree.md`, `docs/assets/particle-graph.md`, `docs/projects/plugins.md`, `docs/scripting/data.md`, `docs/assets/behaviour-tree.md`, `docs/assets/input-axis.md`, `docs/assets/skeleton.md`, `docs/assets/timeline-clip.md`, `docs/assets/timeline.md`, `docs/assets/input-action.md`, `docs/assets/model.md`, `docs/assets/animation-graph.md`, `docs/assets/tileset.md`, `docs/assets/tilemap.md`, `docs/assets/texture.md`, `docs/scripting/structures-and-enums.md`, `docs/assets/prefab.md`, `docs/projects/index.md`, `docs/editor/content-browser.md`, `docs/assets/material.md`, `docs/assets/class.md`, `docs/editor/undo-and-saving.md`, `docs/editor/settings.md`. The ledger says for each what is left. Of Project Settings, Source Control, Color Palettes, Extensions and most of Plugins are left.

**All 45 types of New Asset can be created, edited, undone, saved, reopened, copied, renamed and deleted without losing anything. Five faults are fixed, and seven matters wait for the owner.**

A development build was driven through its own controls in a browser. For each open document a script changed every plain setting (numbers, texts, switches and lists), checked that Undo and Redo gave back exactly what showed, then saved, closed, reopened and compared. Asset pickers, colors and canvases are not in that sweep; where one was tried by hand, the ledger says so.

## Faults fixed, the worst first

1. **Names with accented letters were mangled** (`617b79bdee`, `5d4279e78e`). A field called `Größe` read **GrößE**, `écran` read **éCran**, and `Player's Health` read **Player'S Health**, on graph pins, in the Inspector and in tables. Reproduce: name a Data Definition's field `größe` and open a Data Tree that uses it.
2. **A tool that does not compile was dropped in silence** (`34ca322d94`). List an Editor Utility Object whose Code has an error and reopen the project: nothing starts and nothing says so. The Output Log now names it.
3. **`quality resolution pixelArtSamples` was refused** (`ff68b345aa`), although the Console page and the Pixel Art page name it and the console prints the setting.
4. **Capitals were lowered** (`8586551dbb`). A Sound Attenuation offered **Hrtf** where the page says **HRTF**, a variable named `HP` read **Hp**, and nodes and pins showed **Two Bone Ik**, **Color to Hsv** and **Set Cel Shading**. One page had spelled a pin the wrong way to match, which failed the documentation build after the fix; `5d4279e78e` corrects it. The message of `8586551dbb` also names a Material's Anti-Aliasing rows: that is wrong, they were not seen to be affected.
5. **An Audio Channel's Routing window missed other tabs' unsaved edits** (`f7520e0038`). Pick a channel on an Audio asset without saving and open the channel: the sound was not listed.

## The fix commits, and what a user sees differently

| Commit | What a user sees | Changes a project that works today |
| --- | --- | --- |
| `8586551dbb` | A name keeps its capitals: **HRTF**, **HP**, **Two Bone IK** | **Yes, for the owner:** how names are derived |
| `617b79bdee` | A name keeps accented letters and apostrophes whole: **Größe**, **Player's Health** | **Yes, for the owner:** how names are derived |
| `5d4279e78e` | A lone symbol such as `π` stays as typed; one page spells **CEL Outline Color** as the node does | Belongs to the two above and merges with them |
| `f7520e0038` | An Audio Channel's Routing window shows other tabs' unsaved edits | No: the window only shows |
| `ff68b345aa` | `quality resolution pixelArtSamples` works and is suggested | No: it was refused before |
| `34ca322d94` | The Output Log names an editor tool that does not compile; the page says when an edited tool runs | No: one more log line |
| `7c3b4e5fc0`, `9023de082c` | Documentation pages only | No |

### What the change to names reaches

The same functions name more than labels, which the commit messages do not say. For a name with an acronym, an accented letter or an apostrophe:

- **Code classes:** the name graphs see for a method, parameter, field or dispatcher, and the compiled name of a method, change. `takeHP` was **Take Hp** and is **Take HP**; `größe` was **GrößE** and is **Größe**. Two members whose names only differed by the old spelling can now count as different, or the other way round.
- **Custom events and Event Dispatchers:** a newly typed `Boss HP Changed` was stored as **Boss Hp Changed** and is now stored as typed. One already stored as **Boss Hp Changed** keeps that name.
- **Promote to Variable** and generated node titles follow the same rule.

A graph's Call keeps a Code method by its id and takes the current name, so it should follow. **That was read in the code and not tested: no project saved before the change was opened after it.** Try one whose graphs use a Code field, method and dispatcher with an acronym in their names before this merges. `HRTF` alone can be fixed without the rest, by adding it to the list of known acronyms.

## For the owner

1. **A new plugin starts switched off, so its folder is not in the Content Browser.** The page's next step was to add assets inside that folder. The page now says to switch it on first. Options: keep it so, or switch a new plugin on when it is created. Recommended: switch it on.
2. **An edited Editor Utility Object runs its new version only once the project is reopened.** The page now says so. Options: keep it so, or restart the tools when one of them is saved. Recommended: restart on save.
3. **Enabled by Default passes the Experimental and Beta question by.** Marking a plugin Experimental with Enabled by Default on switches it on in this project, with no confirmation. Options: ask there too, or leave it to the plugin's author. Recommended: ask.
4. **Global Search lists engine classes by their ids** (`SaveGameComponent`), where the class pickers say **Save Game Component**. A test pins it, so it may be meant. Recommended: show the display name and keep finding by id.
5. **A Tileset's typed Tile Width is lost without a word** when the tab closes before **Confirm Tile Size**. Options: keep it, ask on closing, or count it as unsaved. Recommended: count it as unsaved.
6. **The bundled plugin is called EditorPrimitives**, beside Starter Content. Recommended: **Editor Primitives**, on its page as well.
7. **A retained value goes by the field's older name.** Rename a Data Definition's field, then remove it: the Data Tree's warning names what the field was called when the entry was last changed. Small; recommended to leave.

## Seen once and not explained

In the first browser, a private one that keeps its files in memory, all files of the project and of the editor's own cache were gone after about 15 minutes, while every folder was still there. The page had just been reloaded by a source change. Creating, reloading and reopening in a new private browser kept everything, and four browsers with storage on disk ran for the rest of the audit without it. The editor has no operation that would do this to both stores, so the browser is the likelier cause.

## Pages corrected

- Console: the `waterstyle` command had no row (`7c3b4e5fc0`).
- Structure: **Unit**. Script Interface: **Require Implementation**. Timeline Clip: which Timeline a new clip gets. Content Browser: **Open Documentation** (`7c3b4e5fc0`).
- Plugins and Plugin Settings: a new plugin starts off, and Enabled by Default counts in this project too (`9023de082c`).
- Editor Scripting: when an edited tool runs, and what happens to one that does not compile (`34ca322d94`).

## New tests and their times

| Test | Time |
| --- | --- |
| `humanize-property-label.test.ts`: accents and apostrophes | 2 ms |
| `humanize-property-label.test.ts`: capitals | under 1 ms |
| `editor-utility-runtime.test.tsx`: the class that did not start | 57 ms |
| `execute-console.test.ts`: `pixelArtSamples` | 6 ms |
| `audio-routing-tree.test.ts`: other tabs' edits | under 1 ms |

Each failed before its fix.

## Checks

- Unit tests of the changed files with the three always-run files: 336 passed in 32 files, before the last change to names. The two changes to names ran over far more: 11,219 tests for the capitals, and 7,986 for the accents. After the last change, 4,284 tests of the editor's libraries and 2,380 of the packages that name nodes passed.
- The editor's four type checks and ESLint over the changed packages (0 errors, 101 warnings). Tooling tests: 283 passed. Hygiene: no violations. The documentation site builds.
- Browser: `play-debug-console`, `p16-audio`, `data-assets`, `data-tree-entry`, `type-editor-chrome`, `p13-plugins`, `global-event`, `documentation`, `global-search` and `editor-smoke`: 27 passed, in Chromium 159, older than the version the repository pins.

The work was done directly, without sub-agents.

## The ledger

The counts are of test files that name the feature before this audit, so they say where nothing looked, not that everything was checked. The thinnest rows come first.

| Page | Browser specs | Feature Test modules | Unit test files (of them UI) | Result |
| --- | --- | --- | --- | --- |
| `docs/assets/audio.md` | 0 | none | 13 (5) | works, whole page: import, playback, clips and their shares, settings, undo limits, reopen, a deleted Sound Attenuation |
| `docs/assets/camera-shake.md` | 0 | scene-layers,scripting | 17 (5) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; preview plays and stops, limits hold; its curves were not picked |
| `docs/assets/plugin-settings.md` | 0 | none | 31 (8) | page corrected (`9023de082c`); settings work; fault for the owner (1, 6). Dependencies and Editor Utility Objects of a plugin not reached |
| `docs/editor/search.md` | 0 | none | 9 (9) | works for assets, functions and classes; fault for the owner (4). Actors, components, variables and nodes not reached |
| `docs/scripting/editor-scripting.md` | 0 | scripting | 41 (7) | fault fixed (`34ca322d94`); events and one object per class work for a Code tool; fault for the owner (2). Graph tools and the Data nodes not reached |
| `docs/assets/audio-channel.md` | 1: p16-audio | audio | 26 (6) | fault fixed (`f7520e0038`); rename, move, folder copy and delete reach what refers to it |
| `docs/assets/audio-mixer.md` | 1: p16-audio | audio | 22 (5) | works: Global Volume, adding a channel and no channel twice; Play's volumes not reached |
| `docs/assets/global-event.md` | 1: global-event | code,scripting | 40 (6) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; fields; calls in graphs not reached |
| `docs/assets/global-parameter-collection.md` | 1: touch-target-size | index,materials,particles,scripting | 21 (7) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; names refused as the page says; use in graphs not reached |
| `docs/assets/material-function.md` | 1: p9-content | materials | 39 (9) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted |
| `docs/assets/material-instance.md` | 1: live-asset-chain-refresh | materials,particles,scene-layers | 53 (13) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; Create Instance; parameters not reached |
| `docs/assets/render-target-texture.md` | 1: live-asset-chain-refresh | rendering,world | 73 (7) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; made from a Render Target |
| `docs/assets/script-interface.md` | 1: type-editor-chrome | scripting | 29 (4) | page corrected (`7c3b4e5fc0`); works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; methods |
| `docs/assets/skybox-creator.md` | 1: skybox-creator | rendering | 18 (5) | works: created, saved, reopened, copied, renamed and deleted; slicing not reached |
| `docs/assets/sound-attenuation.md` | 1: p16-audio | audio | 25 (7) | fault fixed (`8586551dbb`); works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; Create Curve From not reached |
| `docs/assets/sprite-blend-space.md` | 1: sprite-blend-space | two-d | 15 (3) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted |
| `docs/projects/dialogue.md` | 1: extension-dialogue | none | 36 (9) | not reached |
| `docs/scenes/index.md` | 1: p7-physics | none | 2 (1) | Scene Settings work, saved and reopened; viewport and modes not reached |
| `docs/scenes/streaming.md` | 1: scene-streaming | default-actors,layout,scripting | 51 (2) | not reached |
| `docs/assets/blackboard.md` | 2: p11-ai, touch-target-size | ai,code | 77 (12) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; keys |
| `docs/assets/blend-space.md` | 2: blend-space, sprite-blend-space | animation,two-d | 27 (4) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted |
| `docs/assets/curve.md` | 2: curve-key-bar, p16-audio | audio,scripting | 25 (8) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; Add Key and the key bar; dragging keys not reached |
| `docs/assets/data-definition.md` | 2: data-assets, data-tree-entry | scripting | 46 (16) | works: fields, refused names, rename and removal reaching a Data Tree, undo |
| `docs/assets/font.md` | 2: p14-preview-build, text-renderer-parity | imports | 32 (6) | not reached |
| `docs/assets/particle-emitter.md` | 2: p17-particles, particle-graph | particles | 34 (9) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; bursts, bindings and colors not reached |
| `docs/assets/particle-system.md` | 2: p17-particles, particle-graph | particles | 51 (7) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; adding emitters not reached |
| `docs/assets/save-game.md` | 2: save-game-parity, save-game-workflow | code,scripting | 66 (11) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; fields, refused names, a linked Data Definition; saving in Play not reached |
| `docs/assets/sprite-animation.md` | 2: p9-content, touch-target-size | two-d | 51 (11) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; frames not reached |
| `docs/assets/animation.md` | 3: editor-density, mannequin-empty, p9-content | layout,two-d | 27 (8) | settings work, saved and reopened (the Mannequin's) |
| `docs/assets/code.md` | 3: code-asset, code-components, mouse-look | code | 67 (9) | works as a class of its own and as an editor tool; the rest of the page not reached |
| `docs/assets/data-tree.md` | 3: data-assets, data-tree-entry, touch-target-size | scripting | 57 (14) | works: entries, values, copies, Retained Values and their undo; fault for the owner (7). Paste, sort, columns and Move to not reached |
| `docs/assets/particle-graph.md` | 3: open-writes-nothing, particle-graph, particle-reroute | particles | 50 (9) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; nodes not reached |
| `docs/assets/water.md` | 3: water-style-editor, water-style, water | physics,world | 45 (18) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted |
| `docs/projects/plugins.md` | 3: feature-test-automation, p13-plugins, pooled-lod | engine-content-files | 157 (28) | page corrected (`9023de082c`); fault for the owner (1, 3, 6). Import and export not reached |
| `docs/projects/source-control.md` | 3: new-project-safe-area, p15-source-control, source-control-integrated | none | 60 (32) | not reached |
| `docs/scripting/data.md` | 3: data-assets, data-tree-entry, touch-target-size | scripting | 30 (14) | reached through the two pages above; nodes not reached |
| `docs/assets/behaviour-tree.md` | 4: bt-editor, p11-ai, play-debug-console, simulation-tree-debug | ai,code | 54 (11) | created, edited, saved, reopened, copied, renamed and deleted; tasks and decorators not reached |
| `docs/assets/input-axis.md` | 4: input-assets, input-mode, mouse-look, p5-scripting | code,scene-layers,scripting | 28 (5) | works: presets, controls, settings, reopen; Play not reached |
| `docs/assets/render-target.md` | 4: basic-3d-mannequin-shadow-hosts, live-asset-chain-refresh, render-target-quality, render-targets | rendering,world | 87 (14) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted |
| `docs/assets/skeleton.md` | 4: blend-space, mannequin-empty, pose-bounds, sprite-blend-space | anim-pose-graphs,animation,context,imports | 111 (14) | opens and saves (the Mannequin's); its tools not reached |
| `docs/assets/structure.md` | 4: array-by-field-nodes, p5-scripting, play-gpu-steps, scene-layer-wrap-and-slots | context,scene-layers,scripting | 66 (16) | page corrected (`7c3b4e5fc0`); works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; fields, an Enum field |
| `docs/assets/timeline-clip.md` | 4: documentation, scene-modes, timeline-clip-proxy, touch-target-size | scene-layers,scene-scripts,timeline | 58 (16) | page corrected (`7c3b4e5fc0`); works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; proxies not reached |
| `docs/assets/timeline.md` | 4: profiler, scene-modes, timeline-clip-proxy, touch-target-size | timeline | 19 (7) | created, described, saved, reopened, copied and deleted; bound clips not reached |
| `docs/projects/extensions.md` | 4: engine-extensions, extension-dialogue, palette-converter-extension, play-paused-context-loss | audio | 129 (33) | not reached |
| `docs/assets/enum.md` | 5: content-browser-portable-names, content-browser-tile-drag, editor-density, touch-target-size, type-editor-chrome | scripting,two-d | 51 (16) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; members; a member in use renamed, deleted, undone and redone across assets |
| `docs/assets/input-action.md` | 5: input-mode, mouse-look, qa-animation-overlap, qa-core-runtime, qa-input | code,scene-layers,scripting | 36 (6) | created, saved, reopened, copied, renamed and deleted; bindings not reached |
| `docs/scenes/landscape.md` | 5: document-dock-sizing, new-project-safe-area, panel-header-touch-sizes, scene-modes, tileset-autotiles | context,layout,materials,physics | 69 (9) | not reached |
| `docs/assets/model.md` | 7: large-project-route, model-source-files, particle-graph, scene-change-keeps-shared-assets, scene-layer-inspector-size and more | imports | 109 (24) | opens and saves (the Mannequin's); import not reached |
| `docs/assets/animation-graph.md` | 8: anim-graph-preview, p10-tilemap, p5-scripting, p9-content, qa-animation-overlap and more | ai,anim-pose-graphs,animation,imports | 90 (21) | created, saved, reopened, copied and deleted; states and transitions not reached |
| `docs/assets/tileset.md` | 8: editor-edit-profile, live-asset-chain-refresh, p10-tilemap, tile-asset-thumbnails, tileset-autotiles and more | imports,two-d | 69 (9) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; fault for the owner (5). Tiles and autotiles not reached |
| `docs/debugging/profiler.md` | 8: effects-compose, feature-test-heap-route, large-project-route, p8-trace, play-touch-trace and more | animation,physics | 116 (18) | only through `profile`, `snapshot` and `capture frame` |
| `docs/scenes/timeline.md` | 8: documentation, feature-test-perf-route, p5-scripting, p8-trace, profiler and more | context,index,scene-layers,scene-scripts | 90 (25) | not reached |
| `docs/assets/tilemap.md` | 9: color-grading, editor-edit-profile, live-asset-chain-refresh, main-pass-exactness, p10-tilemap and more | ai,two-d | 81 (9) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; painting not reached |
| `docs/assets/sprite.md` | 10: p10-tilemap, p9-content, runtime-scene-loading, scene-layer-inspector-size, tile-asset-thumbnails and more | two-d | 53 (14) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; a Texture was not picked |
| `docs/assets/texture.md` | 15: area-light-authoring, large-project-route, live-asset-chain-refresh, play-restore-resources, runtime-scene-loading and more | imports | 221 (60) | settings work, saved and reopened (the Mannequin's); import not reached |
| `docs/projects/storage.md` | 17: add-node-search-focus, asset-thumbnails, editor-camera-memory, editor-density, feature-test-perf-route and more | context,materials,particles,scripting | 271 (50) | not reached |
| `docs/debugging/index.md` | 20: bt-editor, feature-test-heap-route, feature-test-perf-route, feature-test-smoke, graph-compact-nodes and more | none | 41 (19) | not reached (the graph debugger) |
| `docs/debugging/console.md` | 22: basic-3d-mannequin-shadow-hosts, feature-test-memory-route, mouse-look, p4-play, p8-trace and more | rendering,scripting | 100 (7) | fault fixed (`ff68b345aa`), page corrected (`7c3b4e5fc0`); every command ran but `quit` and `behaviourtreedebug`. That a command was accepted was checked, not what each one draws |
| `docs/scripting/structures-and-enums.md` | 22: array-by-field-nodes, code-asset, component-gallery, data-assets, data-tree-entry and more | ai,animation,code,context | 459 (94) | works where the two asset pages reach it; nodes not reached |
| `docs/assets/prefab.md` | 23: asset-thumbnails, compiler-results-open, component-gallery, editor-edit-profile, editor-smoke and more | animation,context,default-actors,layer-components | 129 (29) | Root Scale works, saved, reopened, copied and deleted; components not reached |
| `docs/scenes/prefabs.md` | 23: asset-thumbnails, compiler-results-open, component-gallery, editor-edit-profile, editor-smoke and more | animation,context,default-actors,layer-components | 129 (29) | not reached |
| `docs/assets/scene.md` | 27: documentation, editor-density, editor-edit-profile, editor-smoke, global-search and more | context | 139 (58) | copied, renamed and deleted; settings under Scenes |
| `docs/editor/color-palettes.md` | 27: add-node-search-focus, array-by-field-nodes, code-method-override, color-palettes, compiler-results-open and more | physics,scripting,settings | 75 (27) | not reached |
| `docs/projects/index.md` | 27: application-theme, asset-thumbnails, basic-3d-mannequin-shadow-hosts, basic-3d-mannequin-shadows, builtin-fonts and more | none | 48 (29) | creating and reopening a project works; import and backup not reached |
| `docs/scenes/actors.md` | 42: area-light-authoring, code-asset, code-components, code-method-override, document-dock-sizing and more | none | 28 (13) | not reached |
| `docs/assets/index.md` | 43: app-icon-preview, array-by-field-nodes, asset-thumbnails, blend-space, content-browser-portable-names and more | context,materials,particles,scripting | 28 (12) | works: every type of the page is in **New Asset**, in the page's groups |
| `docs/editor/content-browser.md` | 43: app-icon-preview, array-by-field-nodes, asset-thumbnails, blend-space, content-browser-portable-names and more | context,materials,particles,scripting | 28 (12) | page corrected (`7c3b4e5fc0`); works: 22 names of the naming rules, search, the six sorts, filter, folders, move, copy, four of the Create items. Drag, Select mode, import and thumbnails not reached |
| `docs/scenes/scene-layers.md` | 44: black-bars-world-size, code-components, document-dock-sizing, editor-camera-memory, engine-settings and more | context,index,layer-components,scene-layers | 105 (18) | not reached |
| `docs/assets/scene-layer.md` | 46: black-bars-world-size, code-components, document-dock-sizing, editor-camera-memory, engine-settings and more | code,context,default-actors,index | 292 (35) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted of the document's own settings |
| `docs/assets/material.md` | 54: app-icon-preview, asset-thumbnails, cel-render-mode, code-asset, code-components and more | none | 48 (23) | works: created, every plain setting changed, undone and redone, saved and reopened; copied, renamed and deleted; the graph not reached |
| `docs/assets/class.md` | 66: add-node-search-focus, asset-thumbnails, class-member-clipboard, code-method-override, compiler-results-open and more | context | 176 (68) | created, saved, reopened, copied, deleted, and a child made; members not reached |
| `docs/editor/undo-and-saving.md` | 69: area-light-authoring, bt-editor, cel-render-mode, class-member-clipboard, code-asset and more | none | 108 (50) | undo, redo, Save All and the unsaved marks work everywhere they were used; auto-save, recovery and outside changes not reached |
| `docs/editor/settings.md` | 110: add-node-search-focus, app-icon-preview, auto-build-number, basic-3d-mannequin-shadow-hosts, basic-3d-mannequin-shadows and more | ai,animation,audio,context | 537 (145) | works: 90 controls of nine pages compared after a reload; four sliders were not moved, and Assets, Keybinds and the Projects pages not reached |
| `docs/editor/importing.md` | 287: add-node-search-focus, anim-graph-preview, animation-events, anti-aliasing, app-icon-preview and more | ai,anim-pose-graphs,animation,audio | 2384 (429) | sounds only |
| `docs/projects/` (Project Settings) | | | | works: 157 controls of ten of its 14 pages compared after reopening. Seven refused the value the script tried and disabled ones were left. Source Control, Color Palettes, Extensions and most of Plugins not reached |
