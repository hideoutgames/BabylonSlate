# Names of the content collectors

Branch `agent/collector-names-s9e7`, cut from `7a103c31ac`. Checked at `1719ded94f`; only this file came after it. No behaviour changes.

**The fifteen loaders that Play never calls are named after the editor now, and the compile that Play, Simulation, the toolbar and the export share is `compileGameScripts`.**

## Old and new names

The list was checked against `7a103c31ac` by the callers of each name outside tests. All fifteen still have none in Play.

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

**The pattern:** `collectEditor` and what is collected. Each has a caller in the editor's own views only, so one word covers the viewports, the previews and the bakes. The compile left the family, since it compiles rather than collects.

**Kept:** `collectPlayInputAssets`, which Play calls, and `collectPlayScriptDocuments`, a step of the compile. `collectEditorUtilityScripts` existed before and is about Editor Utilities, not of this family.

No file was renamed: `play-content-service.ts` and `play-content.ts` hold what Play uses as well. `play-content.ts` still has helpers with `play` in their names that the viewports use too, such as `playSpritePayloadsFromGuids`. They were outside this task.

## The commits, and how to replay them

1. **`925eb68413`, the fifteen.** One substitution, and one comment in `play-content-service.ts` that described the family as Play's:

   ```bash
   git grep -lwE 'collectPlay(AreaEmissions|Audio|FontCssStacks|FontFaceEntries|FontFacetypeBytes|FontMsdfPair|MaterialLibrary|ModelBytes|ModelPayloads|RenderTargets|SpritePayloads|TextureBytes|TexturePixelSizes|TilemapContent|WaterContent)' -- apps packages e2e scripts .agents docs | xargs sed -i -E 's/\bcollectPlay(AreaEmissions|Audio|FontCssStacks|FontFaceEntries|FontFacetypeBytes|FontMsdfPair|MaterialLibrary|ModelBytes|ModelPayloads|RenderTargets|SpritePayloads|TextureBytes|TexturePixelSizes|TilemapContent|WaterContent)\b/collectEditor\1/g'
   ```

2. **`dc52b2e341`, the compile.** One substitution:

   ```bash
   git grep -lw collectPlayPreviewScripts -- apps packages e2e scripts .agents docs | xargs sed -i 's/\bcollectPlayPreviewScripts\b/compileGameScripts/g'
   ```

3. **`1719ded94f`, the wrappers.** `spriteAssetGuidsFromScene`, `tilemapAssetGuidsFromScene` and `modelAssetGuidsFromScene` are gone. Their callers ask `sceneComponentAssetGuids` with the use. `asset-thumbnail-input.ts` asked for Materials, Textures, Models and Sprites of one scene and now takes them from one pass (`sceneComponentAssets`), in the same order.

Whoever lands second: take the other side's version of a conflicting file, run both commands again over the tree, and the renames are whole. Run on `7a103c31ac`, the two commands give these commits but for that one comment.

## Pages

The second command also renamed `compileGameScripts` on six pages of the agent reference, and the first `collectEditorTilemapContent` on the Tilemaps page. `docs/` names none of them. The data flow diagram on the architecture page names no renamed function, so it stands.

## Checks

- Unit tests: 927 passed in 33 files: the tests of the changed files, the boot imports, the Feature Test gate and the three always-run files.
- Browser: `p4-play`, `editor-smoke`, `asset-thumbnails`, `timeline-clip-proxy` and `p14-export`: 18 passed, in Chromium 159, older than the version the repository pins.
- The editor's four type checks and ESLint over `apps/editor/src` (0 errors, 101 warnings). Tooling tests, the reference's code names among them: 283 passed. Hygiene: no violations.
- The first two commits also pass the editor's type checks on their own.

The work was done directly, without sub-agents.
