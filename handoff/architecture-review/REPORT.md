# Architecture review for overlap

33 findings on `aa60f46d`: 17 duplicate implementations, 2 overlapping ownership, 10 parallel paths, 3 reference against code, 1 added by the sweep. 20 are in full below, 13 in one line.

The five that matter most:
1. **Stop in a Preview Build never runs Event On End**, which the same Stop in Play does; the saves made there are lost (finding 1).
2. **A Preview Build packs other Texture data than both Play and the export**, for a reason that is not true of Play (finding 2).
3. **Play and the export each build their own compile inputs for graphs**; three past faults came from there (finding 7).
4. **The game's host page exists twice**, in Play and in the player, about 1,200 and 1,600 lines; at least five past faults were one side missing a step (findings 11 and 12).
5. **The Scene viewport and the Prefab viewport collect assets by two different rules**; the Prefab one reads every Water of the project (finding 9).

Kinds: 1 duplicate implementation, 2 overlapping ownership, 3 parallel path, 4 reference against code, 5 added by the sweep. Sizes: small up to about 5 files, medium up to about 20, large beyond. "By reading" means the difference was read in the code, not run.

## Needs the owner's decision

Strongest first.

1. **Should Stop in a Preview Build run Event On End, as Stop in Play does?** (finding 1)
   - A. Yes: the player stops its worker the way Play does, and waits for its saves for a short time. **Recommended.**
   - B. No: the Preview Build page and the Event On End page say it does not run there.
2. **Which Texture data should a Preview Build pack?** (finding 2)
   - A. What the export packs (compressed). The preview then shows what players see. Its first start may take longer; that is not measured. **Recommended, after measuring a cold start.**
   - B. What it packs today (uncompressed), with the stated reason corrected.
   - C. A setting for it.
3. **What should an uncaught error in a running game worker do?** (finding 3)
   - A. The same in both: report it and go on, as Play does. **Recommended**; an infinite loop and a worker that never starts still stop the game.
   - B. The same in both: stop the game with the error screen, as an exported game does.
   - C. Keep the difference and write it down.
4. **Should a Scene that fails to load have the same code everywhere?** (finding 4)
   - A. Yes: the player takes Play's two codes. **Recommended.**
   - B. Keep both and document them.
5. **Should every search field match typed words in any order?** (finding 5)
   - A. Yes, all of them. **Recommended.**
   - B. Only the pickers and browsers that do today, with the rule written down.
6. **What is the rule for how editor UI reaches the renderer?** (finding 6)
   - A. Correct the rule text to what the architecture page already says: UI uses the render package's handles, and the command bus carries only light messages. **Recommended.**
   - B. A, and also forbid direct Babylon value imports in the editor app, which six files have today.
   - C. Keep the rule and move the UI onto the bus (large).

## No behaviour change

Strongest first: 7 compile inputs, 8 content controls, 9 viewport asset collection, 10 transparent split, 11 host wiring, 12 source tracker, 13 worker host, 14 Class check, 15 start roots, 16 stale reference names, 17 component kind lists, 18 Stats merging, 19 transform maths, 20 record readers. Finding 9 changes what a Prefab tab loads, but should not change what it draws.

## Findings in full

### 1. Stop in a Preview Build ends the game without its end events (kind 3)

- **Places:** `stopPlayer` and the worker's release in `apps/player/src/boot.ts`; `stop` in `apps/editor/src/services/play-session.ts`; `finishPreviewPresentation` in `apps/editor/src/context/use-preview-build.ts`; the `stop` and `sessionEnded` cases in `packages/runtime/src/worker-entry.ts`.
- **Evidence (by reading):** Play posts `stop` to the worker, keeps it for up to 3 s until it reports `runtimeStopped`, and only then ends the save server. The player only terminates the worker. The player disagrees with itself too: its in-process fallback does call `inProcess.stop()`. Quit Game is right in both, since the runtime stops itself before `sessionEnded`.
- **Input on which they differ:** a Game Instance that calls Save Game in Event On End, then Stop. Play stores the save; a Preview Build does not. The node page says the event runs when Play stops or the game quits and names only closing the page or app as the exception. Fix `375ec2d6fa` made these saves work for Play.
- **Cost today:** a game that saves at its end looks broken in the preview.
- **Improvement:** the player's stop posts `stop`, keeps the worker and save server until `runtimeStopped` or a time limit, then terminates. The editor must keep the preview frame and its save host that long; today it drops both at once.
- **Size and risk:** small; medium risk, because stop is also the error path.
- **Changes behaviour:** yes, decision 1.
- **Verify:** `boot.test.ts`, `play-session.test.ts` and the save parity browser spec protect the neighbours. Needed: a browser test that saves in Event On End and stops the preview.

### 2. Three rules for which Texture data a game gets (kind 3)

- **Places:** `transcoderAvailable: false` in `apps/editor/src/context/use-preview-build.ts`; `selectedChunks` in `apps/editor/src/services/play-asset-sources.ts`; `textureChunkIds` in `apps/editor/src/services/export-game-inputs.ts`; `selectTextureChunk` in `packages/assets/src/texture-loader.ts`; the Preview Build line in `.agents/reference/architecture/exporter.md`.
- **Evidence:** all three call one function, but only the Preview Build passes the flag. The comment and the reference give the reason "so a cold iframe matches overlay Play". Play calls the function without the flag, so it takes the compressed data, as the export does. The Preview Build is the odd one out.
- **Input on which they differ:** any compressed color Texture with a fine pattern: only the compressed ones average their smaller versions in light. `8cfa963795` documented this instead of removing it.
- **Cost today:** the build meant for checking the packaged game shows Textures the package will not.
- **Improvement:** drop the flag, measure a cold start on a phone and a computer, correct the reference and the Preview Build page.
- **Size and risk:** small; medium risk (start time and memory).
- **Changes behaviour:** yes, and a documented rule: decision 2.
- **Verify:** needed: a test that a package and a Preview Build choose the same data for one Texture. The Preview Build browser specs cover the rest.

### 3. An uncaught worker error goes on in Play and ends an exported game (kind 3)

- **Places:** `worker.onerror` in `apps/editor/src/services/game-worker-host.ts` and in `apps/player/src/worker-host.ts`; `worker.onError` in `apps/player/src/boot.ts`; the `error` listener in `packages/runtime/src/worker-entry.ts`.
- **Evidence (by reading):** the worker reports its own uncaught errors as diagnostics and does not mark them handled, so the page hears them too. The editor's host ignores one after the start on purpose, and a test holds that. The player's host reports every one, and the boot then shows the error screen and stops.
- **Input on which they differ:** any error thrown while the worker handles a message after its start.
- **Cost today:** a fault that is only a Session Report row in Play ends the released game.
- **Improvement:** one rule in the shared host of finding 13.
- **Size and risk:** small; low risk with option A, since worker start failures keep their path.
- **Changes behaviour:** yes, decision 3.
- **Verify:** both `worker-host` test files; needed: the same case with the same expected result in both.

### 4. A failed Scene load has two codes (kind 3)

- **Places:** `onFailed` in `apps/player/src/boot.ts` (`scene.load.failed`); `onFailed` in `apps/editor/src/services/play-scene-readiness.ts` (`scene.loading.failed`, or `scene.loading.contextLost`).
- **Evidence:** same callback of `createSceneLoadReadiness`, same message, other code. Play also names the Scene (`assetGuid`); the player does not, so its Session Report row has no asset to open. `contextLost` is read by the Feature Test Check, which only knows Play's code.
- **Cost today:** a Preview Build's report row for this fault cannot lead to the Scene.
- **Improvement:** one function in `packages/render/src/scene-load-readiness.ts` that turns the failure into code, message and asset; both call it.
- **Size and risk:** small, low.
- **Changes behaviour:** a visible code and a row that opens: decision 4.
- **Verify:** `boot.test.ts` and `play-session-actors.test.ts` hold today's codes and would change.

### 5. Two rules for matching typed text (kind 5)

- **Places:** `searchWords` and `holdsSearchWords` in `packages/core/src/search-words.ts`, used by the Content Browser, Assets, Outliner, Place Actors and `search-dialog.tsx`. Its own word splitting: `settings-modal.tsx`, `packages/graph-ui/src/node-palette-search.ts`. Whole text only: `useCatalogFilter` in `packages/editor-kit/src/catalog-dialog.tsx`, `checklist-dialog.tsx`, `tag-picker.tsx`, `behaviour-tree-editor.tsx`, `listed-projects.ts`, `timeline-rows.ts`, `play-inspect-tree.ts`, `trace-snapshot.ts`, `actor-prefab-panel.tsx`, `scene-details-panel.tsx`, `clone-project-dialog.tsx` and others.
- **Evidence:** `8f743cdd01` made the shared helper in the sweep and moved four places to it. The rest still look for the whole typed text.
- **Input on which they differ:** "node set" finds a node named Set Node in the pickers and nothing in a catalog dialog.
- **Cost today:** the same typing works in one field and not in the next.
- **Improvement:** the helper stays; the other fields call it. Settings keeps its hyphen rule on top, and the node palette its ranking.
- **Size and risk:** medium, low.
- **Changes behaviour:** yes, decision 5.
- **Verify:** `search-words.test.ts`; needed: one word-order case per changed field.

### 6. The rule for UI and the renderer contradicts the architecture page (kind 4)

- **Places:** `.agents/rules/agent-workflow.md` ("UI talks to Babylon through `engineCommandBus`"); `.agents/reference/architecture.md` (the bus carries light messages such as logs and drop queries); the `boundary/app` and `boundary/ui-packages` blocks in `eslint.config.js`.
- **Evidence:** 40 component and panel files import `@haptic/render`. Outside tests the bus is used by four editor files, for logs and drops. Six editor files import Babylon values directly: `feature-test-check-dialog.tsx`, `model-preview-canvas.tsx`, `use-model-slot-materials.ts`, `prefab-viewport-panel.tsx`, `viewport-test-host.ts`, `water-panels.tsx`. The lint rule forbids that for the UI packages, not for the app.
- **Cost today:** a session that follows the rule text builds what the code does not do.
- **Improvement:** correct the sentence; with option B, move the six uses behind render functions and lint it.
- **Size and risk:** small (A) or medium (B), low.
- **Changes a documented rule:** decision 6.
- **Verify:** link review; for B, lint and the panels' tests.

### 7. Graph compile inputs are built once for Play and once for the export (kind 3)

- **Places:** `collectPlayPreviewScripts` and `compileOpenGraphs` in `apps/editor/src/services/play-content-service.ts`; the catalogs and `compileOptions` in `collectAndExportGame` in `apps/editor/src/services/export-game.ts`; the collectors `global-event-catalog.ts`, `anim-graph-catalog.ts`, `data-graph.ts` and `input-asset-catalog.ts` in `apps/editor/src/lib/`.
- **Evidence:** both call `compileGraphDocuments` and `compileAnimGraphScripts`, but fill the options apart. The export writes its own Global Event, Animation Graph, Data Tree and Input lists beside the collectors Play uses. Differences by reading: Play passes every project Class as `spawnClassGraphs`, the export only the Classes it includes; Play gives the headers of all Code assets to `codeGraphCompileClasses`, the export none; Play's catalogs read headers, the export's read documents, so an asset the export did not load gives an empty entry.
- **Faults from here:** `cffc7e8587` (an Animation Event node compiled differently), `f301356f38` (graph Classes missing as class values in the export), `2eaeccaaf3` (waiting for functions of other Classes, fixed in both).
- **Cost today:** every new catalog must be added in both places by memory.
- **Improvement:** one `graphCompileInputs({ assets, contentOf, project })` that returns the whole option set; the caller adds only what is its own (tracing, stripping Development Only nodes, stopping on an error). Move Play first, then the export, then Compile on Save.
- **Size and risk:** medium, medium: a wrong catalog changes generated code.
- **Verify:** `export-game.test.ts`, `play-content-service.test.ts` and the Feature Test gate protect it. Needed: a test that compiles the Feature Test project both ways with the same flags and compares the scripts.

### 8. One set of content messages, two builders and three readers (kind 3)

- **Places:** builders `packedPlayControls` in `packages/exporter/src/hydrate.ts`, and `playSessionBootControls` in `play-session-boot.ts` with `playLoadSpritesControl`, `playLoadModelsControl` and `playLoadTilemapsControl` in `apps/editor/src/lib/play-content.ts`. Readers `applyRuntimeSourceControl` in `packages/runtime/src/source-content-control.ts`, the matching cases of `worker-entry.ts`, and the hand-written registration in `bootInProcessPlay` and in the `catch` of `apps/player/src/boot.ts`.
- **Evidence:** the builders make the same messages from the same maps; Play itself uses `packedPlayControls` for later loads and its own builders only for the first. The in-process code of Play and of the player is the same block of about 45 lines, and does what `applyRuntimeSourceControl` already does for later loads.
- **Input on which they differ (by reading):** a game without Water: Play's first message list has an empty Water entry, the player's has none. Harmless today; it shows the two are not one.
- **Cost today:** a new content type needs up to five edits.
- **Improvement:** keep `packedPlayControls` and `applyRuntimeSourceControl`. Delete Play's three builders; the worker calls the shared reader for every type except scripts and the navigation mesh, which the boot order owns; both in-process starts feed the same messages through it.
- **Size and risk:** medium, low.
- **Verify:** `hydrate.test.ts`, `worker-entry.test.ts`, `boot.test.ts`, `play-session.test.ts`. Needed: one test that starts the in-process runtime from the message list.

### 9. Viewports find a Scene's assets by hand-written lists (kind 3)

- **Places:** `use-viewport-scene-load.ts`, `prefab-viewport-panel.tsx` and `timeline-clip-preview-panel.tsx` in `apps/editor/src/panels/`; `materialAssetGuidsFromScene` and its neighbours in `apps/editor/src/lib/play-content.ts`; `COMPONENT_ASSET_FIELDS` in `packages/assets/src/asset-dependencies.ts`; `sceneViewportRequiredAssets` in `apps/editor/src/lib/scene-viewport-assets.ts`.
- **Evidence:** two tables say which component fields name assets. The one in `assets` gives Sprite, Tilemap and 3D Text a Material; the one in `play-content.ts` does not. The Scene viewport covers the gap by also taking the closure from the first table. The Prefab viewport does not, and repeats the rest of the collection by hand.
- **Input on which they differ (by reading):** a project with many Waters. The Scene viewport reads those the Scene uses. The Prefab viewport calls `collectPlayWaterContent()` and `collectPlayRenderTargets()` without a list, so it reads all of them, and then the Material of every Water, for any Prefab.
- **Not shown:** I did not find an Inspector row that sets a Material on those three components, so the gap in the second table may not be visible today.
- **Cost today:** needless reads for each opened Prefab, and one more place for every component with an asset.
- **Improvement:** one `collectViewportAssets(scene, options)` built on `sceneViewportRequiredAssets`, which all three panels call. Then delete the second table where nothing else needs it.
- **Size and risk:** medium, medium: the Scene viewport's order of reads was tuned for its loading time.
- **Verify:** the viewport load tests. Needed: a test that a Prefab without Water reads none.

### 10. The transparent split is written twice (kind 1)

- **Places:** `DecalSplitGraph` with `blendsForMesh` and `listed` in `packages/render/src/decal-pass.ts`; the graph in `packages/render/src/water-scene-copy.ts` with the same helpers, `beginProbe`, `endProbe` and `splitFrame`.
- **Evidence:** `beginProbe`, `endProbe` and `listed` are the same code; `splitFrame` has the same loops over meshes and particle emitters.
- **Input on which they differ (by reading):** a mesh whose Material states its transparency mode as opaque and which has vertex alpha or visibility below 1. The decal copy calls it transparent before asking the Material; the water copy asks the Material, as Babylon's own sorting does. The mesh then stands in the later pass's list, where it draws nothing; at most the pass prepares a shader it never uses.
- **Cost today:** the note in the water copy that explains the emitter rule is missing in the other, so a fix can reach one only.
- **Improvement:** a `TransparentSplitList` with these five pieces, using the water copy's test; both graphs hold one.
- **Size and risk:** small, low.
- **Verify:** `decal-pass.test.ts`, `water-scene-copy.test.ts`. Needed: the opaque case above.

### 11. Play and the player each wire the view to the game (kind 3)

- **Places:** `startPlaySession` in `play-session.ts`, `playSessionLoad` in `play-session-boot.ts` and `playLoadControl` in `play-physics.ts` (all in `apps/editor/src/services/`); `initializePlayer` in `apps/player/src/boot.ts`.
- **Evidence:** about fifteen view callbacks (Scene Layer pointer, scroll, control, focus and size, game view, voices, particles, visibility, frustum, ragdoll, scalability) have the same body: post to the worker, else call the runtime. The frame pump, the snapshot handling and the start message are also written twice.
- **Faults from here:** `b7825af3bb` (an exported game started without its Timeline Clips: one missing field of the start message), `9be9988a62` (repeats were not counted in a Preview Build), `7f3b6c7861` (the same fix made in both files).
- **Cost today:** each new callback or start field must be added twice, and nothing fails when one is forgotten.
- **Improvement, in order:** (1) a `runtimePort(worker, runtime)` with one method per message, in `packages/runtime`; (2) `viewToRuntimeCallbacks(port)`, which both spread into their options; (3) one builder for the start message, with its required fields required by type; (4) one frame pump. Pausing, Simulation, tracing and error screens stay with their host.
- **Size and risk:** medium for steps 1 to 3, large with 4; medium risk.
- **Verify:** `boot.test.ts`, `play-session.test.ts` and the Play and Preview Build browser specs. Needed: a table test that every callback reaches a worker and an in-process runtime alike.

### 12. Two owners of what a running game has loaded (kind 2)

- **Places:** `createPlaySourceTracker` in `apps/editor/src/services/play-session-sources.ts`; `heldSources`, `refreshSourceContent`, `publishAssetStates`, `receivePreload` and `acquireScene` in `apps/player/src/boot.ts`.
- **Evidence:** both hold scopes for Scenes, preloads and commands, publish load states, answer preloads and drop the first Scene's sources. They do it differently: Play sends only changed scripts, the player the whole list when any changed; the player shares a held scope between loads, Play does not; a failed preload names its assets in Play and gives only the error text in the player.
- **Faults from here:** `dd1b6bd7a7` (particles and sounds lost after Change Scene, player only), `911bb980cb` (the same rule added to both), `a4915ace04` and `6212e867da` (fonts of later loads, player only).
- **Cost today:** the hardest code of both hosts, kept in step by hand.
- **Improvement:** after finding 11, move the scope and state book-keeping into `packages/runtime` beside `ReliantLoads` and `createSceneSourceHost`, with the way to load as an argument. Take over states first, then preloads, then scopes.
- **Size and risk:** large, high. Worth it only step by step.
- **Verify:** `play-session-sources.test.ts` and `boot.test.ts`; run each suite's cases against the shared part before removing a copy.

### 13. The worker host is written twice (kind 1)

- **Places:** `apps/editor/src/services/game-worker-host.ts`, `apps/player/src/worker-host.ts`.
- **Evidence:** the same message switch, snapshot return, ready timer of 10 s, prewarming and physics preload; most lines are equal. They differ in the error rule (finding 3), the session trail and who owns the prewarmed worker.
- **Fault from here:** a worker that cannot run was handled in the player by `2b2579e48e` and in Play only by `1e14fcce6e`.
- **Improvement:** `createGameWorkerHost({ worker, onTrail? })` in `packages/bridge`. Each app keeps the line that makes the worker, which the bundler needs to see, and its prewarm policy.
- **Size and risk:** small, low.
- **Verify:** both existing test files, run against the shared host.

### 14. Play and the editor each assemble the check of a Class (kind 3)

- **Places:** the validation in `collectPlayPreviewScripts` (`play-content-service.ts`); `scriptGraphDiagnostics` in `apps/editor/src/lib/script-graph-diagnostics.ts` with the catalogs of `open-graph-diagnostics.ts`.
- **Evidence:** both call `validateSerializedGraph`, but gather members, known classes and names themselves. The editor adds engine Classes' graphs, every Scene Layer's graph and the physics pairing check; Play adds none of these. Animation Graphs already use one function for both, and `graph-check-parity.test.tsx` compares Play's rows for those only.
- **Experiment:** six small Class graphs, five with a wrong wire (Enum, Structure, Scene Layer, Scene, Class) and one with only components, gave the same rows both ways. So no wrong result is shown, only that nothing holds it.
- **Improvement:** Play calls `scriptGraphDiagnostics` for Classes and embedded scripts too, keeping its cache around it. Leave out the physics rows by an option if Play should not list them.
- **Size and risk:** small to medium; medium risk (Play's start time, since the check runs on every Class).
- **Verify:** first extend the parity test to Play's rows for Classes and Scene scripts. It is worth having even without the change.

### 15. What a game loads at its start is decided twice (kind 3)

- **Places:** `requiredProjectAssets` in `play-asset-sources.ts`; `rootsFromIndex` in `packages/exporter/src/closure.ts`.
- **Evidence:** both walk Class parents to find subsystems and Classes named by text, and add the Game Instance, Audio Mixer, effects and layer passes. They share only the list of base classes. `exportRootSettings` already exists so that both read the settings alike, but Play's function reads them itself. By reading, both give the same set today: Play lists only the last subsystem of a parent chain, and its parents follow as requirements.
- **Fault from here:** `bb3fad47a9` (the project's color table had to be added to both).
- **Improvement:** export the start list from `closure.ts` (`startupGuids`) for Play to use; keep Play's error for a Game Instance that does not exist.
- **Size and risk:** small to medium, low.
- **Verify:** `closure.test.ts`, `play-asset-sources.test.ts`. Needed: both functions on the Feature Test project give the same start assets.

### 16. Reference pages name functions that are gone (kind 4)

- **Places and evidence:** none of these names is anywhere in `packages/`, `apps/` or `scripts/`.
  - `scripting.md`: `applyMemberCallSignature`, `memberCallSignature`, `memberCallsFingerprint`, `codeAnnotationType`, `enumMemberNameForId`, `usePublishCodeTabDiagnostics`, `forEachStoredValue`
  - `scene-layers.md`: `slottedTextWrap` (three times), `overlayTextLinesSize`, `cachedTextLayout` (twice)
  - `render.md`: `setMeshReceivesShadows`, `followRenderMode`, `cutSource`, `drawnIntoCascade`, `blitFallback`
  - `asset-registry.md`: `readExistingAssetMeta`, `moveCompanion`, `copyCompanion`, `onUnpackagedMatch`
  - `anim-graph.md`: `leavingFacts`, `sameLayering`
  - `object-model.md`: `reportDiagnosticLog`, placed in `play-session.ts`
- **Cost today:** an agent looks for code that is not there, or writes it again.
- **Improvement:** correct each sentence against the code. Then a tooling test that every code name in backticks exists, with a short list of allowed exceptions (Babylon names, names a page says must not be used).
- **Size and risk:** small, low.
- **Verify:** the new test. My own scan for this was a throwaway script with about 60 hits, most of them such exceptions.

### 17. The list of visible components is kept in several places (kind 2)

- **Places:** `isPlayRenderable` and `playMeshKindOf` in `packages/runtime/src/render-command-emitter.ts`; `createPlayMesh` in `snapshot-visual-factory.ts`; `VISUAL_COMPONENT_CLASS_IDS` in `scene-visual-classify.ts`; `componentVisualKind` in `scene-visual-fingerprint.ts`; `createComponentMesh` in `scene-component-mesh.ts`; `isOverlayOnlyMeshKind` in `create-engine.ts` (the last five in `packages/render/src/`). `ENGINE_COMPONENT_DESCRIPTORS` in `packages/core/src/engine-components.ts` has the ids, placement and surface, but not these facts.
- **Evidence:** each is a hand-written chain over the same class ids. The header comments of the fingerprint and the mesh builder tell the reader to keep the two in step. The meshes themselves are shared: both sides call the same builders.
- **Cost today:** a new component needs up to six edits, and a missed fingerprint shows as an edit the viewport ignores.
- **Improvement:** put `drawnInPlay`, `drawnInEditor`, `playMeshKind` and `layerOnly` on the descriptor and derive the three lists. Leave the fingerprint and the builders as code, but type them over the descriptor's ids so that a missing one fails the type check.
- **Size and risk:** medium, low to medium.
- **Verify:** `scene-loader.test.ts` and the Feature Test gate.

### 18. Stats are merged by two copies (kind 1)

- **Places:** `applyWorkerPlayStats`, `applyPlayFpsSample`, `frameRates` and `objectLifetimeStats` in `play-session-helpers.ts`; `applyWorkerPlayerStats`, `applyPlayerFpsSample`, `frameRates` and `lifetimeStats` in `apps/player/src/hud.ts`.
- **Evidence:** the two small helpers are identical; the two large ones differ only in host fields. The panel model and styles are already shared in `packages/debugger`.
- **Improvement:** the merge for the fields a worker sends moves to `packages/debugger`; each host adds its own.
- **Size and risk:** small, low.
- **Verify:** `hud.test.ts` and the Play session tests.

### 19. Transform maths is written again in five places (kind 1)

- **Places:** `packages/core/src/euler.ts` and `affine-transform.ts` (the shared ones); `actor-world-transform.ts`, `script-host-helpers.ts`, `cable-sync.ts` and `dynamic-mesh-collision.ts` in `packages/runtime/src/`; `collider-bake.ts` in `packages/physics/src/`; `prefab-preview.ts` in the editor; `animation-root-motion.ts` in `assets`.
- **Evidence:** multiplying, turning a point and reading a rotation from axes are repeated. "Point through a transform" stands three times in `runtime` alone.
- **Input on which they differ (by reading):** a rotation that is not of length 1. `quatRotateVector` in `core` makes it length 1 first; the three in `runtime` do not, so they also scale the point.
- **Cost today:** no fault found from it.
- **Improvement:** first one `transformPoint` in `runtime`. Then move the plain versions that write into a given object to `core`, named for not normalizing. Do not replace hot loops without a measurement.
- **Size and risk:** medium; medium risk, because results must stay the same to the last bit where poses are compared.
- **Verify:** the existing pose tests, plus a test that old and new give equal numbers on random input.

### 20. Small readers for untyped data are rewritten everywhere (kind 1)

- **Places:** 76 functions named `asRecord`, `record`, `isRecord`, `object`, `isPlainObject` or similar. The clearest group is `record`, `text` and `optionalText` in `extension-classes.ts`, `extension-fields.ts`, `extension-graph-types.ts` and `extension-pin-types.ts` (`packages/assets/src/`), equal in all four; `list` is equal in two of them.
- **Evidence:** compared by normalized function bodies. They fall into a few rules: arrays allowed or not, an empty object or null for bad input.
- **Input on which they differ:** an array: some return it as a record, others do not.
- **Cost today:** reading only; no fault found.
- **Improvement:** one `manifest-readers.ts` for the four extension files now. For the rest, `recordOf` and `recordOrNull` in `core`, adopted when a file is touched anyway.
- **Size and risk:** small for the first step, low.
- **Verify:** the extension tests.

## Further findings, one line each

- Kind 1: `resolveOutlineFadeRange` is equal in `cel-shading.ts` and `pixel-art.ts` (`packages/core/src/`).
- Kind 1: the bone lookup and `rigExtent` are equal in `skeletal-control-preview.ts` and `skeleton-socket-preview.ts` (`packages/render/src/`).
- Kind 1: `isNode`, `patternNames` and `isReference` are equal in `code-api-compile.ts` and `code-class-values.ts` (`apps/editor/src/lib/`).
- Kind 1: `splitTopLevel` in `code-types.ts` counts the `>` of `=>` as a closing bracket; the one in `code-source.ts` does not. I did not check whether a user can see it.
- Kind 1: bytes to base64 stands in `foliage.ts` and `landscape.ts` (`core`) and in `chunk-base64.ts` (`assets`), which is faster under Node.
- Kind 1: `triangleTouchesBox` stands in `audio-reverb.ts` and `occluder-bake.ts` (`packages/assets/src/`); only the first has a tolerance for touching.
- Kind 1: `sphereFrustumSide` is the same test in `decal-pass.ts` and `fog-volumes.ts`; only one explains its margin.
- Kind 1: the picker rows hook is equal in `tilemap-editor.tsx` and `tileset-editor.tsx`.
- Kind 1: `listedParent` is equal in `outliner-structure.tsx` and `prefab-preview.ts`.
- Kind 1: `movableBuffer` is equal in `desktop-package-client.ts` and `convert-fbx-to-glb.ts`.
- Kind 1: the play, pause and speed clock is equal in `anim-graph-preview-session.ts` and `blend-space-preview-session.ts`; both use the game's evaluator.
- Kind 1: `vite-engine-plugins.ts` reads the asset file header by hand instead of through the codec in `packages/assets/src/hasset.ts`.
- Kind 4: the diagram in `architecture.md` says Play collects its content through `PlayContentService`. Play uses `acquirePlayStartupSources`; most `collectPlay...` functions serve viewports and previews, and their names mislead.

## Looked at, no overlap found

- **Largest modules.** `create-engine.ts`: besides the mesh kind list (finding 17) nothing in its outline has a second home. `graph-editor.tsx`: its helpers belong to the canvas; placement, connecting and formatting already have modules. `material-block-registry.ts`: one adapter table; the compiler calls it. Only their outlines and the parts named here were read.
- **Content checks:** Play, the export and open documents share `contentDiagnostics` and `behaviourTreePlayDiagnostics`.
- **Decoding packed content:** Play, the Preview Build and exported games share `packedContentFromGame`.
- **Choice of Texture data** has one function; only its argument differs (finding 2).
- **Material and Particle graphs:** pins, edges and type resolution share `node-graph-core.ts`; validators and hashes differ because their plans do.
- **Physics backends, storage adapters, engine plugin and extension libraries, breakpoint and watch stores:** same method names behind a shared port or base, with different work inside.
- **Desktop file transfer** wraps the one in `vfs`. **The fake source control port** is a test double by design.
- **Audio and Texture caches** both evict the least recently used, but account and hold entries differently.
- **Import boundaries:** no Capacitor use outside `vfs`, and platform detection goes through `vfs`. Small UI preferences are written straight to browser storage in several editor files; the stated rule is about files, so I do not count it.
- **The sweep:** lost pointer releases share one watcher (`pointer-release.ts`). Mirrored meshes have one owner now (`mirrored-winding.ts`), with foliage handled apart for a stated reason.
- **The deferred plans** resolve none of the findings by themselves. The shared authoring core in `cli-plan.md` would need finding 7 first.

## Not looked at

- The inside of `edit`, `input`, `ui`, `test-kit`, `navigation`, `behaviour-tree`, most of `source-control` and `vfs`, `apps/desktop`, `apps/docs` and the bundled extensions. I only looked at what they own, and for repeated functions.
- Water, shadows, portals, particles and Scene Layer layout in depth, and test fixtures.
- The reference pages in full: I read `architecture.md` and searched the others by subject. `engine-plan.md` was read in part.
- About 950 commits of the sweep were read by title, by the files they share and by the new modules, not one by one.
- No game was run. No suite was run apart from two throwaway tests, both deleted.

**How sure:** high that each named place exists and does what is described, since I read both sides. High for findings 2, 4, 6, 8, 10, 13, 16 and 18. Medium for the effects in findings 1, 3, 7 and 9, which are read and not run: reproduce each before acting. The estimates of size and risk are judgement. The search for equal functions covers whole functions only, so similar code inside long functions can be missing.
