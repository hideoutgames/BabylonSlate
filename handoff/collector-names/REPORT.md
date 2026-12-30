# Names of the content collectors

Branch `agent/collector-names-s9e7`, cut from `7a103c31ac`. Checked at `a807d9751a`; only this file came after it. This replaces the first report. No behaviour changes.

**`collectEditor…` now names the content loaders of the editor's own views and nothing else. What compiles is called a compile: `compileGameScripts` and `compileEditorUtilityScripts`.**

## Old and new names

The loaders and the compile:

| Old | New | Asked by |
| --- | --- | --- |
| `collectPlayAreaEmissions` | `collectEditorAreaEmissions` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayAudio` | `collectEditorAudio` | the audio debug view |
| `collectPlayFontCssStacks` | `collectEditorFontCssStacks` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayFontFaceEntries` | `collectEditorFontFaceEntries` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayFontFacetypeBytes` | `collectEditorFontFacetypeBytes` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayFontMsdfPair` | `collectEditorFontMsdfPair` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayMaterialLibrary` | `collectEditorMaterialLibrary` | Scene and Prefab viewports, the Timeline Clip preview, the Particle, Model and Water previews |
| `collectPlayModelBytes` | `collectEditorModelBytes` | Scene and Prefab viewports, the Timeline Clip preview, the Particle preview |
| `collectPlayModelPayloads` | `collectEditorModelPayloads` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayRenderTargets` | `collectEditorRenderTargets` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlaySpritePayloads` | `collectEditorSpritePayloads` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayTextureBytes` | `collectEditorTextureBytes` | Scene and Prefab viewports, the Timeline Clip preview, the Particle, Model and Water previews |
| `collectPlayTexturePixelSizes` | `collectEditorTexturePixelSizes` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayTilemapContent` | `collectEditorTilemapContent` | Scene and Prefab viewports, the Timeline Clip preview, navmesh baking |
| `collectPlayWaterContent` | `collectEditorWaterContent` | Scene and Prefab viewports, the Timeline Clip preview |
| `collectPlayPreviewScripts` | `compileGameScripts` | Play, Simulation, the toolbar's Compile, the export's error check, the Animation Graph preview |
| `collectEditorUtilityScripts` | `compileEditorUtilityScripts` | The Editor Utilities' runtime |

What belongs to the compile of the game's scripts:

| Old | New |
| --- | --- |
| `collectPlayScriptDocuments` | `collectGameScriptDocuments` |
| `filterPlayScriptDocuments` | `filterGameScriptDocuments` |
| `PlayScriptCompileOptions` | `GameScriptCompileOptions` |
| `onPreviewScriptsCompiled` | `onGameScriptsCompiled` |

Helpers that the loaders call. The Sprites' one also serves the asset thumbnails, and `loadAssetContent` also `collectPlayInputAssets`, so they are named for what they do:

| Old | New |
| --- | --- |
| `loadPlayAssetContent` | `loadAssetContent` |
| `modelGuidsForPlayRetarget` | `modelGuidsForRetarget` |
| `playSpritePayloadsFromGuids` | `spritePayloadsFromGuids` |
| `playTilemapPayloadsFromGuids` | `tilemapPayloadsFromGuids` |
| `playTilesetPayloadsFromGuids` | `tilesetPayloadsFromGuids` |
| `playMaterialGuidsFromSources` | `materialGuidsFromSources` |
| `textureGuidsFromPlayPayloads` | `textureGuidsFromPayloads` |
| `playAudioLibraryFromAssets` | `audioLibraryFromAssets` |
| `createPlayAudioSourceLoader` | `createAudioSourceLoader` |

## Why the Editor Utilities' function was renamed, and not the family

- "Viewport" would be wrong for part of the family: the Particle, Model and Water previews and the navmesh bake use the loaders without a viewport. `ViewportAssetCollectors` stays right for what it is, the set a viewport takes.
- `collectEditorUtilityScripts` was the one with the wrong verb: it returns compiled scripts, as `compileGameScripts` does. Renamed, the two compiles read as a pair, and one rename of 29 places does what fifteen of 413 would have.

## What is Play's and stays

- `collectPlayInputAssets`: Play calls it.
- `checkPlayContent`, `behaviourTreePlayDiagnostics`, `PlayContentDocument`, `StoredPlayDocument`, `PlayAssetSourceHost`, `PlaySourceError`: Play's preparation and its checks.
- `playSceneByGuid`: Play's Scene readiness.
- `PlayAnimGraphEntry`, `PlayBehaviourTreeEntry`, `PlayBlackboardEntry`, `PlayAudioLibrary`, `PlayAudioSourceLoader`: types that Play's content and its overlay hold.
- `createPlayContentService`, `play-content-service.ts`, `play-content.ts` and `play-audio.ts`: they hold what Play uses beside the editor's loaders.

## The commits, and how to replay them

Renames, whole words over `apps`, `packages`, `e2e`, `scripts`, `.agents` and `docs`:

1. `925eb68413`, the fifteen loaders, and one comment that described them as Play's:

   ```bash
   git grep -lwE 'collectPlay(AreaEmissions|Audio|FontCssStacks|FontFaceEntries|FontFacetypeBytes|FontMsdfPair|MaterialLibrary|ModelBytes|ModelPayloads|RenderTargets|SpritePayloads|TextureBytes|TexturePixelSizes|TilemapContent|WaterContent)' -- apps packages e2e scripts .agents docs | xargs sed -i -E 's/\bcollectPlay(AreaEmissions|Audio|FontCssStacks|FontFaceEntries|FontFacetypeBytes|FontMsdfPair|MaterialLibrary|ModelBytes|ModelPayloads|RenderTargets|SpritePayloads|TextureBytes|TexturePixelSizes|TilemapContent|WaterContent)\b/collectEditor\1/g'
   ```

2. `dc52b2e341`, the compile: `collectPlayPreviewScripts` to `compileGameScripts`.
3. `99567b4d95`, the Editor Utilities' compile.
4. `f2ab541d84`, the four names of the compile's own parts.
5. `4fb6e0c568`, the nine helpers.

For 2 to 5, run this for each pair of the tables above:

   ```bash
   git grep -lw OLD -- apps packages e2e scripts .agents docs | xargs sed -i 's/\bOLD\b/NEW/g'
   ```

Not renames:

- `1719ded94f`: the three wrappers `spriteAssetGuidsFromScene`, `tilemapAssetGuidsFromScene` and `modelAssetGuidsFromScene` are gone; their callers ask `sceneComponentAssetGuids`, and the asset thumbnail takes its four uses from one pass (`sceneComponentAssets`).
- `0b4bd74082`: comments. The three the review named, with the one on Input assets moved off the audio loader, and five more that named Play for what the editor's loaders do.
- `a807d9751a`: tests, below.

Whoever lands second: take the other side's version of a conflicting file and run the renames again over the tree.

## Tests

The three cases of `play-content.test.ts` that only asked `sceneComponentAssetGuids` for a scene's Sprites, Tilemaps and Models are deleted. The assets package's own tests already covered Sprites and Models. They did not ask for Tilemaps, so one line there does now. A few more cases in that file test the same function for Materials, Skybox faces and Textures. They stood there before this branch and were left.

## Pages

Every page of the agent reference that named one of these follows. `docs/` names none. The data flow diagram on the architecture page names none.

## Checks

- Unit tests: 944 passed in 35 files: the tests of the changed files, the boot imports, the asset thumbnails, the Feature Test gate and the three always-run files.
- Browser: `p4-play`, `editor-smoke`, `asset-thumbnails`, `timeline-clip-proxy` and `p14-export`: 18 passed, in Chromium 159, older than the version the repository pins.
- The editor's four type checks pass at every commit. ESLint over `apps/editor/src`: 0 errors, 101 warnings. Tooling tests, the reference's code names among them: 283 passed. Hygiene: no violations.

The work was done directly, without sub-agents.
