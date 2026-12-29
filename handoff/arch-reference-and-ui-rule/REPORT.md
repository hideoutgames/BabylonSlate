# Reference pages and the rule for UI and renderer

Branch `agent/arch-reference-and-ui-rule-s8a8`, cut from `ca5e673697`. The checks below ran on `e776d2c5b2`; only this file came after it. No pull request was opened.

## Left open

1. **`.agents/rules/agent-workflow.md` is not changed.** It holds the instructions this session works under, so its wording is the owner's to apply. On line 30, replace

   > UI talks to Babylon through `engineCommandBus` in `@haptic/core`; graph execution emits commands and never touches Babylon;

   with

   > Editor components and panels draw through functions of `@haptic/render` and import only Babylon's types; `engineCommandBus` in `@haptic/core` carries light messages to the viewport, such as logs and drop queries; graph execution emits commands and never touches Babylon;

   Until then that line contradicts the code, the lint rule and `architecture.md`.
2. **`apps/editor/src/panels/prefab-viewport-panel.tsx` still imports Babylon's `Vector3`.** `agent/arch-viewport-assets-s8a3` rewrites the panel, was not on main and still has the import. The file is an exception of the lint rule, with the reason beside it. Once that branch is in: in `actorCanvasFraction` return `mesh ? meshViewFraction(mesh) : null`, drop the import (and `syncSceneRenderTransforms` if unused) and delete the exception.

## 1. Corrected names

One commit per page, all under `.agents/reference/`. "Dropped" means the sentence stands without the name.

| Page | Named | Now |
| --- | --- | --- |
| architecture | `searchNodeTitles()` | `searchNodeTitle` |
| anim-graph | `AnimGraphRuntime.checkSkeleton` | `AnimGraphRuntime.checkVisual` |
| anim-graph | `leavingFacts` | `leavingClock` |
| anim-graph | `tickAnimGraphs` | `AnimGraphRuntime.tick` |
| anim-graph | `sameLayering` and a serialised signature | `sameLayeringSnapshot` and a copy (`recordLayeringSnapshot`) |
| anim-graph | `isGround` (twice) | `isPotentialGround`, `isGroundForActor` |
| asset-registry | `readExistingAssetMeta` | `readStoredAsset` |
| asset-registry | `moveCompanion` / `copyCompanion` | `withMovedCompanion` for a move or rename |
| asset-registry | `onUnpackagedMatch` | `onQueryMiss(folder, "unpackaged")` |
| command-layer | `ProjectService.assetMovedFrom` | `ProjectService.assetMovedTo` |
| debugger | `InlineRename` | `InlineRenameInput` |
| editor-extensions | `classIdConflict` | the registry numbers the name (`newAssetPath`) |
| exporter | `documentFonts` | `documentTextFonts` |
| exporter | shortened `CFBundle` keys, `resources/app/main.cjs` | the whole keys; `main.cjs` in `resources/app/` |
| input | `FocusNavigate` and other shortened names | the four whole `applySceneLayer…` names |
| keybinds | `blocksBrowserTextHistory`, Undo and Redo only | `blocksBrowserEditing`, Select All too |
| navigation | `importBakedNavMesh` | `importRecastNavMesh` |
| object-model | `reportDiagnosticLog` | `receiveDiagnostic`, which logs nothing already `logged` |
| particles | `allRecords` | `visitRecords` |
| render | `blitFallback`: a layer that is not ready shows its last output | it is left out until it presents; the last composite stands in where layer post-processing makes none (`drawStackHeld`, `drawHeld`) |
| render | `SceneStreamAdmission.cover` | `cover` of `createSceneStreamAdmission` |
| render | `CelMaterial` | dropped |
| render | `followRenderMode` | `followLightingDefines` |
| render | `drawnIntoCascade` | `cascadesDrawnInto` |
| render | `isReady`, `compiledMaterialGuids` | `isCompiled`, with what it answers |
| render | `HAPTIC_WATER_PLANAR` | `HAPTIC_WATER_NODE_PLANAR` |
| render | `setMeshReceivesShadows` | `setMeshShadowFlags` |
| render | `cutSource` | dropped |
| scene-editing | `ProjectSearch.revealAsset` | `revealAsset` of `useProjectSearch` |
| scene-layers | `slottedTextWrap` | `MeasuredText.slottedWrap` |
| scene-layers | `overlayTextLinesSize` | `MeasuredText.linesSize` |
| scene-layers | `cachedTextLayout`, layouts cached | `MeasuredText.extent`, sizes cached |
| scripting | `usePublishCodeTabDiagnostics` | `usePublishDocumentDiagnostics` |
| scripting | `enumMemberNameForId` | dropped; `enumCaseName` is Switch on Enum's |
| scripting | `compileModule` | `assembleModule` |
| scripting | `codeAnnotationType` | `codeAnnotationValueType` |
| scripting | `MegaphoneIcon` | `RadioIcon` |
| scripting | `functionCallPaletteNodes` | `callFunctionPaletteNodes` |
| scripting | `AppSettings` | `EngineSettings` |
| scripting | `applyMemberCallSignature`, `memberCallSignature` | `applyMemberReference`, by the stored id, so a renamed member is followed |
| scripting | `memberCallsFingerprint` | `withMemberReferences`, read by the compile and its cache key |
| scripting | `forEachStoredValue` | `mapDocumentTypedValues` |
| source-control | `GIT_REPOSITORY_FOLDERS` | `isGitRepositoryEntry` |
| components | `PACKAGING_TARGETS`, "only Web is available" | `packagingTargets`, with when each platform is available |
| components | `GitCommitHorizontal`, `Route`, `LayoutGrid`, `GitBranch` | the same names with `Icon`, as the code imports them |
| distribution | `SOURCE_SHA` | the `source_sha` input |
| engine-plan | `OnCreation` / `OnTick` / `OnDestroyed` | the hooks `onCreation` / `onTick` / `onDestroyed` |
| feature-test | `otherBuild` | `OtherBuildCheck` |

`render.md` also said that the UI packages reach Babylon through the command bus; that is corrected with the lint rule. `.agents/rules` names no code that is gone.

## 2. The test

`scripts/reference-code-names.test.mjs`, about 4 seconds, run in CI by `pnpm test:tooling`, which takes every `scripts/*.test.mjs`. `testing.md` names it.

- **A code name** is, in inline backticks outside a fenced block: an identifier with a capital after a small letter or digit, one in capitals with an underscore, one written as a call, each part of a dotted name by the same rules, or a path ending as a source file does. Nothing else in backticks is checked.
- **It exists** when it is a whole word in a tracked source file or in Babylon's typings. A file exists when a tracked path ends with it, when it is `<package>/<file>`, when it is Babylon's, or when the code names it.
- **Skipped pages:** the four designs that are not built (agents, cli, multiplayer, export stripping), whose names are proposals.
- **Exceptions**, each with its reason in the file: names of Clerk, Unreal, Apple, Android, Capacitor, Babylon, Detour, Rapier, Dockview, React, XYFlow and a coding agent's tool; names a page says the engine lacks or must not use (Babylon GUI, `planck.js`, `opentype.js`, `ModelComponent` and others); examples (`RegisterX`, `vecN`, `X_1`). A second test fails when an exception is no longer needed.

It proves only that a name exists, not that the sentence round it is true.

With main's pages it fails and lists 55 distinct ones, each as `page:line name`. With the corrected pages it passes.

## 3. UI and renderer

| File | New functions of `@haptic/render` |
| --- | --- |
| `feature-test-check-dialog.tsx` | `isEngineRenderLoop`, `isRenderingContextLost`, `shaderHoldings`, `textureHoldings`, `sceneHoldings` (`engine-holdings.ts`) |
| `model-preview-canvas.tsx` | `placeColliderVisual` (`collider-visual.ts`) |
| `use-model-slot-materials.ts` | `prewarmModelMaterial` (`model-material-prewarm.ts`) |
| `viewport-test-host.ts` | `liveEngineCount`, `drawnTexts2D`, `aimOrbitCamera`, `meshViewFraction` (`viewport-probe.ts`) |
| `water-panels.tsx` | `stageWaterPreview` (`water-preview.ts`) |
| `prefab-viewport-panel.tsx` | not moved, see above |

The lint rule is a block beside `boundary/app`, `boundary/app-babylon-values`: that one still covers tests and the browser proof hooks in `src/testing`, which build scenes. The new one covers all other editor source, so hooks and services too. Types stay allowed. `scripts/eslint-config.test.mjs` pins it.

## 4. The diagram

Play's line now names `acquirePlayStartupSources`, the start list `requiredProjectAssets` and the shared `graphCompileInputs`.

**Misleading names.** Play calls three of the `collectPlay…` functions: `collectPlayPreviewScripts`, `collectPlayInputAssets` and, inside the first, `collectPlayScriptDocuments`. The first misleads too: it is the compile of Play, Simulation, the toolbar's Compile and the export's error check, not of a preview.

The others are not Play's. They load content for the Scene and Prefab viewports, previews, navmesh baking and the audio debug view: `collectPlayAreaEmissions`, `collectPlayAudio`, `collectPlayFontCssStacks`, `collectPlayFontFaceEntries`, `collectPlayFontFacetypeBytes`, `collectPlayFontMsdfPair`, `collectPlayMaterialLibrary`, `collectPlayModelBytes`, `collectPlayModelPayloads`, `collectPlayRenderTargets`, `collectPlaySpritePayloads`, `collectPlayTextureBytes`, `collectPlayTexturePixelSizes`, `collectPlayTilemapContent`, `collectPlayWaterContent`. None was renamed.

## Checks

On `e776d2c5b2`:

- Policy tests: 28 passed in 6 files (`reference-code-names`, `eslint-config`, `dot-separators`, `workflow-runner-policy`, `verification-policy`, `preflight-selection`). `check-public-hygiene.mjs`: no violations.
- ESLint over `apps/editor/src` with the new rule: 0 errors, 101 warnings. It ran before the last commits, which touch no editor source.
- Type checks: the editor's four programs and `packages/render` pass.
- Unit tests: 223 passed in 14 files, the three always-run files among them. `use-model-slot-materials.ts` and `viewport-test-host.ts` have no test file of their own; the tests of the panels and canvases that use them ran.
- Browser: 22 passed, 1 failed, over `viewport-shading`, `fbx-import`, `mannequin-empty`, `feature-test-automation`, `check-stubbed-draws`, `water-style-editor`, `text-renderer-parity`, `viewport-tap-pick`, `basic-3d-mannequin-shadows`, `first-selection` and `uv-orientation`.

**The browser failure is on main too.** In `mannequin-empty.spec.ts`, "the Animation preview pauses, steps and scrubs the idle clip" sometimes finds that the canvas back at frame 2 is not pixel for pixel the first picture (line 230). Repeated 12 times on each, it failed 4 times on `ca5e673697` and 3 times on this branch, at the same line. The cause was not looked for and the test is unchanged.

Not run: the other browser specs that use the viewport test hooks, the full unit suite and the desktop and iPad projects beyond what those specs select.

