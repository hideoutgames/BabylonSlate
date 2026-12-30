# Audit of the asset types and the editor's tools around them

In progress. The counts are of test files that name the feature, so they say where nothing looks and not that everything is checked. The thinnest rows come first.

| Page | Browser specs | Feature Test modules | Unit test files (of them UI) | Result |
| --- | --- | --- | --- | --- |
| `docs/assets/audio.md` | 0 | none | 13 (5) | not reached yet |
| `docs/assets/camera-shake.md` | 0 | scene-layers,scripting | 17 (5) | not reached yet |
| `docs/assets/plugin-settings.md` | 0 | none | 31 (8) | not reached yet |
| `docs/editor/search.md` | 0 | none | 9 (9) | not reached yet |
| `docs/scripting/editor-scripting.md` | 0 | scripting | 41 (7) | not reached yet |
| `docs/assets/audio-channel.md` | 1: p16-audio | audio | 26 (6) | not reached yet |
| `docs/assets/audio-mixer.md` | 1: p16-audio | audio | 22 (5) | not reached yet |
| `docs/assets/global-event.md` | 1: global-event | code,scripting | 40 (6) | not reached yet |
| `docs/assets/global-parameter-collection.md` | 1: touch-target-size | index,materials,particles,scripting | 21 (7) | not reached yet |
| `docs/assets/material-function.md` | 1: p9-content | materials | 39 (9) | not reached yet |
| `docs/assets/material-instance.md` | 1: live-asset-chain-refresh | materials,particles,scene-layers | 53 (13) | not reached yet |
| `docs/assets/render-target-texture.md` | 1: live-asset-chain-refresh | rendering,world | 73 (7) | not reached yet |
| `docs/assets/script-interface.md` | 1: type-editor-chrome | scripting | 29 (4) | not reached yet |
| `docs/assets/skybox-creator.md` | 1: skybox-creator | rendering | 18 (5) | not reached yet |
| `docs/assets/sound-attenuation.md` | 1: p16-audio | audio | 25 (7) | not reached yet |
| `docs/assets/sprite-blend-space.md` | 1: sprite-blend-space | two-d | 15 (3) | not reached yet |
| `docs/projects/dialogue.md` | 1: extension-dialogue | none | 36 (9) | not reached yet |
| `docs/scenes/index.md` | 1: p7-physics | none | 2 (1) | not reached yet |
| `docs/scenes/streaming.md` | 1: scene-streaming | default-actors,layout,scripting | 51 (2) | not reached yet |
| `docs/assets/blackboard.md` | 2: p11-ai, touch-target-size | ai,code | 77 (12) | not reached yet |
| `docs/assets/blend-space.md` | 2: blend-space, sprite-blend-space | animation,two-d | 27 (4) | not reached yet |
| `docs/assets/curve.md` | 2: curve-key-bar, p16-audio | audio,scripting | 25 (8) | not reached yet |
| `docs/assets/data-definition.md` | 2: data-assets, data-tree-entry | scripting | 46 (16) | not reached yet |
| `docs/assets/font.md` | 2: p14-preview-build, text-renderer-parity | imports | 32 (6) | not reached yet |
| `docs/assets/particle-emitter.md` | 2: p17-particles, particle-graph | particles | 34 (9) | not reached yet |
| `docs/assets/particle-system.md` | 2: p17-particles, particle-graph | particles | 51 (7) | not reached yet |
| `docs/assets/save-game.md` | 2: save-game-parity, save-game-workflow | code,scripting | 66 (11) | not reached yet |
| `docs/assets/sprite-animation.md` | 2: p9-content, touch-target-size | two-d | 51 (11) | not reached yet |
| `docs/assets/animation.md` | 3: editor-density, mannequin-empty, p9-content | layout,two-d | 27 (8) | not reached yet |
| `docs/assets/code.md` | 3: code-asset, code-components, mouse-look | code | 67 (9) | not reached yet |
| `docs/assets/data-tree.md` | 3: data-assets, data-tree-entry, touch-target-size | scripting | 57 (14) | not reached yet |
| `docs/assets/particle-graph.md` | 3: open-writes-nothing, particle-graph, particle-reroute | particles | 50 (9) | not reached yet |
| `docs/assets/water.md` | 3: water-style-editor, water-style, water | physics,world | 45 (18) | not reached yet |
| `docs/projects/plugins.md` | 3: feature-test-automation, p13-plugins, pooled-lod | engine-content-files | 157 (28) | not reached yet |
| `docs/projects/source-control.md` | 3: new-project-safe-area, p15-source-control, source-control-integrated | none | 60 (32) | not reached yet |
| `docs/scripting/data.md` | 3: data-assets, data-tree-entry, touch-target-size | scripting | 30 (14) | not reached yet |
| `docs/assets/behaviour-tree.md` | 4: bt-editor, p11-ai, play-debug-console, simulation-tree-debug | ai,code | 54 (11) | not reached yet |
| `docs/assets/input-axis.md` | 4: input-assets, input-mode, mouse-look, p5-scripting | code,scene-layers,scripting | 28 (5) | not reached yet |
| `docs/assets/render-target.md` | 4: basic-3d-mannequin-shadow-hosts, live-asset-chain-refresh, render-target-quality, render-targets | rendering,world | 87 (14) | not reached yet |
| `docs/assets/skeleton.md` | 4: blend-space, mannequin-empty, pose-bounds, sprite-blend-space | anim-pose-graphs,animation,context,imports | 111 (14) | not reached yet |
| `docs/assets/structure.md` | 4: array-by-field-nodes, p5-scripting, play-gpu-steps, scene-layer-wrap-and-slots | context,scene-layers,scripting | 66 (16) | not reached yet |
| `docs/assets/timeline-clip.md` | 4: documentation, scene-modes, timeline-clip-proxy, touch-target-size | scene-layers,scene-scripts,timeline | 58 (16) | not reached yet |
| `docs/assets/timeline.md` | 4: profiler, scene-modes, timeline-clip-proxy, touch-target-size | timeline | 19 (7) | not reached yet |
| `docs/projects/extensions.md` | 4: engine-extensions, extension-dialogue, palette-converter-extension, play-paused-context-loss | audio | 129 (33) | not reached yet |
| `docs/assets/enum.md` | 5: content-browser-portable-names, content-browser-tile-drag, editor-density, touch-target-size, type-editor-chrome | scripting,two-d | 51 (16) | not reached yet |
| `docs/assets/input-action.md` | 5: input-mode, mouse-look, qa-animation-overlap, qa-core-runtime, qa-input | code,scene-layers,scripting | 36 (6) | not reached yet |
| `docs/scenes/landscape.md` | 5: document-dock-sizing, new-project-safe-area, panel-header-touch-sizes, scene-modes, tileset-autotiles | context,layout,materials,physics | 69 (9) | not reached yet |
| `docs/assets/model.md` | 7: large-project-route, model-source-files, particle-graph, scene-change-keeps-shared-assets, scene-layer-inspector-size and more | imports | 109 (24) | not reached yet |
| `docs/assets/animation-graph.md` | 8: anim-graph-preview, p10-tilemap, p5-scripting, p9-content, qa-animation-overlap and more | ai,anim-pose-graphs,animation,imports | 90 (21) | not reached yet |
| `docs/assets/tileset.md` | 8: editor-edit-profile, live-asset-chain-refresh, p10-tilemap, tile-asset-thumbnails, tileset-autotiles and more | imports,two-d | 69 (9) | not reached yet |
| `docs/debugging/profiler.md` | 8: effects-compose, feature-test-heap-route, large-project-route, p8-trace, play-touch-trace and more | animation,physics | 116 (18) | not reached yet |
| `docs/scenes/timeline.md` | 8: documentation, feature-test-perf-route, p5-scripting, p8-trace, profiler and more | context,index,scene-layers,scene-scripts | 90 (25) | not reached yet |
| `docs/assets/tilemap.md` | 9: color-grading, editor-edit-profile, live-asset-chain-refresh, main-pass-exactness, p10-tilemap and more | ai,two-d | 81 (9) | not reached yet |
| `docs/assets/sprite.md` | 10: p10-tilemap, p9-content, runtime-scene-loading, scene-layer-inspector-size, tile-asset-thumbnails and more | two-d | 53 (14) | not reached yet |
| `docs/assets/texture.md` | 15: area-light-authoring, large-project-route, live-asset-chain-refresh, play-restore-resources, runtime-scene-loading and more | imports | 221 (60) | not reached yet |
| `docs/projects/storage.md` | 17: add-node-search-focus, asset-thumbnails, editor-camera-memory, editor-density, feature-test-perf-route and more | context,materials,particles,scripting | 271 (50) | not reached yet |
| `docs/debugging/index.md` | 20: bt-editor, feature-test-heap-route, feature-test-perf-route, feature-test-smoke, graph-compact-nodes and more | none | 41 (19) | not reached yet |
| `docs/debugging/console.md` | 22: basic-3d-mannequin-shadow-hosts, feature-test-memory-route, mouse-look, p4-play, p8-trace and more | rendering,scripting | 100 (7) | not reached yet |
| `docs/scripting/structures-and-enums.md` | 22: array-by-field-nodes, code-asset, component-gallery, data-assets, data-tree-entry and more | ai,animation,code,context | 459 (94) | not reached yet |
| `docs/assets/prefab.md` | 23: asset-thumbnails, compiler-results-open, component-gallery, editor-edit-profile, editor-smoke and more | animation,context,default-actors,layer-components | 129 (29) | not reached yet |
| `docs/scenes/prefabs.md` | 23: asset-thumbnails, compiler-results-open, component-gallery, editor-edit-profile, editor-smoke and more | animation,context,default-actors,layer-components | 129 (29) | not reached yet |
| `docs/assets/scene.md` | 27: documentation, editor-density, editor-edit-profile, editor-smoke, global-search and more | context | 139 (58) | not reached yet |
| `docs/editor/color-palettes.md` | 27: add-node-search-focus, array-by-field-nodes, code-method-override, color-palettes, compiler-results-open and more | physics,scripting,settings | 75 (27) | not reached yet |
| `docs/projects/index.md` | 27: application-theme, asset-thumbnails, basic-3d-mannequin-shadow-hosts, basic-3d-mannequin-shadows, builtin-fonts and more | none | 48 (29) | not reached yet |
| `docs/scenes/actors.md` | 42: area-light-authoring, code-asset, code-components, code-method-override, document-dock-sizing and more | none | 28 (13) | not reached yet |
| `docs/assets/index.md` | 43: app-icon-preview, array-by-field-nodes, asset-thumbnails, blend-space, content-browser-portable-names and more | context,materials,particles,scripting | 28 (12) | not reached yet |
| `docs/editor/content-browser.md` | 43: app-icon-preview, array-by-field-nodes, asset-thumbnails, blend-space, content-browser-portable-names and more | context,materials,particles,scripting | 28 (12) | not reached yet |
| `docs/scenes/scene-layers.md` | 44: black-bars-world-size, code-components, document-dock-sizing, editor-camera-memory, engine-settings and more | context,index,layer-components,scene-layers | 105 (18) | not reached yet |
| `docs/assets/scene-layer.md` | 46: black-bars-world-size, code-components, document-dock-sizing, editor-camera-memory, engine-settings and more | code,context,default-actors,index | 292 (35) | not reached yet |
| `docs/assets/material.md` | 54: app-icon-preview, asset-thumbnails, cel-render-mode, code-asset, code-components and more | none | 48 (23) | not reached yet |
| `docs/assets/class.md` | 66: add-node-search-focus, asset-thumbnails, class-member-clipboard, code-method-override, compiler-results-open and more | context | 176 (68) | not reached yet |
| `docs/editor/undo-and-saving.md` | 69: area-light-authoring, bt-editor, cel-render-mode, class-member-clipboard, code-asset and more | none | 108 (50) | not reached yet |
| `docs/editor/settings.md` | 110: add-node-search-focus, app-icon-preview, auto-build-number, basic-3d-mannequin-shadow-hosts, basic-3d-mannequin-shadows and more | ai,animation,audio,context | 537 (145) | not reached yet |
| `docs/editor/importing.md` | 287: add-node-search-focus, anim-graph-preview, animation-events, anti-aliasing, app-icon-preview and more | ai,anim-pose-graphs,animation,audio | 2384 (429) | not reached yet |
