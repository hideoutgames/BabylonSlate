# Fonts

Font assets, optional facetype/MSDF chunks, CSS fallback stacks and the main-thread `FontFace` registry used by 3D Text and overlay 2D Text.

## Ownership

| Area | Source |
| --- | --- |
| Importer, chunk ids | [`packages/assets/src/importers/font.ts`](../../../packages/assets/src/importers/font.ts) |
| CSS stacks (`compileFontStack`, `compileText2DFontStacks`) — pure | [`packages/assets/src/font-stack.ts`](../../../packages/assets/src/font-stack.ts) |
| `FontRegistry` (main thread only, `document.fonts`) | [`packages/render/src/font-registry.ts`](../../../packages/render/src/font-registry.ts) |
| 3D Text mesh (`createText3DMesh`) | [`packages/render/src/text3d-mesh.ts`](../../../packages/render/src/text3d-mesh.ts) |
| Overlay 2D Text glyph meshes | [`packages/render/src/text2d-mesh.ts`](../../../packages/render/src/text2d-mesh.ts) |
| Export sidecar prefixes | [`packages/exporter/src/constants.ts`](../../../packages/exporter/src/constants.ts) |
| Project font settings (`fonts.defaultFontGuid`, `fonts.globalFallback`) | [`packages/core/src/project.ts`](../../../packages/core/src/project.ts) |

## Asset format

- Imported from woff2 / woff / ttf / otf; New Asset never creates Fonts. A Font can also be created from representation files alone (MSDF JSON + PNG or facetype JSON) and then has no `source` chunk.
- Payload: `family`, `weight`, `style` (`normal` | `italic`), ordered `fallbackGuids`, `pixelSize` (integer 1–128 for a pixel font, else 0; `normalizeFontPixelSize`), `representations` flags (`source`, `facetype`, `msdfJson`, `msdfPng`, `msdf` true only when both MSDF parts exist).
- Optional chunks are import-only, never baked in-engine: `facetype-glyphs` (`FONT_FACETYPE_CHUNK_ID`), `msdf-atlas` (JSON), `msdf-atlas-png` (PNG). The MSDF PNG is a Font companion, not a Texture asset.
- Imported Fonts store their payload on the `.hasset` header (no `document` chunk); `decodeAssetDocument` falls back to `header.payload`. Saving keeps the extra chunks beside the rewritten body.
- Attaching MSDF merges representation flags with OR (never clears `source`) and writes both the header and any saved `document` chunk; an open Font tab merges only those flags into its payload.
- Export packs `font-facetype:<guid>`, `font-msdf:<guid>` and `font-msdf-png:<guid>` sidecars so the source Font stays a font file, each only when the Font has that chunk. A Font without a `source` chunk still packs, as an empty entry that carries its family: the player resolves every required Font by its catalog entry, and loads no FontFace from empty bytes. The player requests only sidecars its catalog lists, so a Scene using a source-only Font still loads. MSDF text loads its Font's source beside the pair (editor viewport `fontGuidsForSceneRepresentation`, Play `MSDF_TEXT_FONT_CHUNKS`, player `prepare`), filtered to chunks the Font has: glyphs the atlas lacks, and the whole text when either half is missing (log once), draw Bitmap in the Font's own face, then its fallbacks.

## Fallback stack

`compileFontStack` order: asset family → `fallbackGuids` families → project default font → global generic (`sans-serif` unless overridden).

- Duplicates drop. Families are always quoted, so a Font named `serif` still names its own face.
- The stack always ends in a generic family so a failed load is never a silent Arial.
- `compileText2DFontStacks` gives editor viewport, Play and player a project default stack plus a per-Font map (`fontCssStack` / `fontCssStackByGuid`). Play compiles them from every project Font in each source acquisition (`playText2DFontStacks` in `play-asset-sources.ts`), because engine source unions keep the last acquisition's `fontCssStack`; the player compiles them from the manifest's Fonts and its `globalFallback` (Project Settings **Global Fallback**).
- A stack that leaves out the Font draws the generic face without any error, so all three hosts must compile stacks the same way.
- The same compile returns `defaultPixelSize` and `pixelSizeByGuid` (Fonts with `pixelSize > 0`), carried beside the stacks as `fontPixelSize` / `fontPixelSizeByGuid` through every host's mesh assets. Export writes `pixelSize` on a pixel Font's catalog entry (`GameAssetIndexEntry.pixelSize`), and the player reads it from the manifest.

## FontRegistry rules

- Injectable `FontFaceHost` so Node tests mock `FontFace` and `document.fonts`.
- `register` awaits that face's own `FontFace.load()`; a family-wide `document.fonts.load` would only cover the regular face.
- One document face per registered content (family, weight, style and a byte fingerprint). Changed bytes replace the face only after the new one loads; a failed load is removed and recorded in `getWarnings()`, never silently substituted.
- Late resolution sets `consumeDirty()` so hosts can mark the render scheduler dirty. That only redraws: it never re-rasterizes Bitmap 2D Text already built.
- `dispose()` removes only that registry's faces. Engine dispose, construction rollback and the Font document preview dispose their registries.

## Cold load

Bitmap 2D Text measures and rasterizes its glyphs once, when its mesh is built, so a face must be loaded before that build.

- Editor viewports await `registerFonts` before `setMeshAssets`.
- Play and the player install a command source loader before the game worker starts. `CommandSourcePreparation` holds every text `assignMesh` (an empty Font guid means the project default) until `acquireSceneSources` has registered the slot's faces through the Engine's native preparation queue. Requests naming the same sources (GUIDs and font modes) share one loader call: those still waiting join it, later ones join while any slot holds its sources, and the loader's release runs when the last slot lets go (a HUD's widgets mostly name one Font and one Text Material, and each loader call walks the assets' catalog through storage). A face that fails to load rejects the slot with the registry's reason (`Font "<family>" failed to load: …`), and Scene or Scene Layer readiness reports `Scene loading failed` (Play: the session ends and its report lists the error; player: diagnostic, `[player]` console error, playback halts).
- `createEngine({ fontFaceEntries })` also registers the startup faces and world readiness awaits them, but its failures stay registry warnings; the per-slot gate is what fails loudly.
- Proof (`e2e/p14-preview-build.spec.ts`): on a cold load, Play and Preview Build lay out explicit- and default-Font text with the Font's own advances, read as each Text mesh's laid-out width (`EngineHandle.playText2DLayouts`, the test hosts' `text2dLayouts`) and compared, as equal-length digit runs, with an independently loaded copy of the Font. A Font that cannot load ends Play with the error in its session report.
- Gap: Play and player FontFace entries carry no weight or style (every face registers as 400 normal).

## 3D Text

- `Text3DComponent` is a flat triangulated TypeFace mesh (`CreateTextShapePaths` + `CreatePolygon` + injected `earcut`), one unlit two-sided material. It is a scene mesh, not a DynamicTexture plane, and not Development Only.
- Uses the Font's `facetype-glyphs` chunk when it parses, else the bundled ASCII TypeFace (5×7 pixels greedy-merged). 3D Text without a Font uses the bundled face, never the project default Font, so no host loads a Font for it. Play/export collect those bytes independently of `FontFace` source bytes.
- Newlines stack upward from a bottom origin; `alignment` is the horizontal anchor, not a wrap width.

## Overlay 2D Text

- Renderer `bitmap` (default): canvas `FontFace` glyphs packed onto a shared RGBA atlas when the paint is letter-shaped; blank or solid tofu output (Node, NullEngine, broken headless 2D) falls back to the bundled 5×7 bitmap.
- Bitmap raster density: a build draws its canvas glyphs at `bitmapGlyphRasterScale()` texels per text pixel (device pixel ratio rounded, 1–3) under a canvas transform, so the cell has scale² texels; layout, quads and ink bounds stay in text pixels, and the scale is part of the glyph cache key and cell identity. It is read once per build: a ratio change applies to texts built after it, and camera zoom never re-rasterizes. The bundled 5×7 face and pixel fonts stay at one texel per pixel.
- Bitmap cells are straight RGBA sampled bilinearly and alpha-tested at 0.4 (blended while fading): every transparent texel beside ink takes its drawn neighbours' alpha-weighted colour (`bleedGlyphColour`), alpha unchanged, so filtering never mixes black into an edge.
- Pixel font (`resolveText2DFont` gives a Pixel Size > 0; `text2d-bitmap.ts`, `text2d-mesh.ts`): always bitmap. Each glyph rasterizes once at its native size (`rasterizePixelGlyph`) on a whole-pixel alphabetic baseline with every cell of the font the same height, coverage cut at 128 to fully drawn or empty, outline as the fill's square dilation by `round(outline / scale)` native pixels; the cell key ignores the on-screen scale, so all Scales share one atlas cell. A span's scale is `max(1, round(style.size / pixelSize))`; the base size is `pixelSize × pixelScale` (2D Text `pixelScale`, integer 1–64, replaces `size`). Quads are the native cell times the scale, the pen at the cell's origin column and advancing by the font's own advance; every quad edge snaps to `1 / pixelsPerUnit`, and the atlas samples NEAREST. The Inspector shows **Scale** instead of **Size** and **Renderer** when the Font (or, for an empty Font, the project default) is a pixel font (`ComponentPropertyContext.fontPixelSize`). The Font editor previews a pixel font with `rasterizePixelFontLine` (same native size, baseline and `PIXEL_FONT_COVERAGE_CUTOFF` as the glyphs), expanded to whole device-pixel blocks per font pixel (`pixel-font-preview.ts`) and shown as a `currentColor` CSS mask (`PixelFontText`), so it follows the editor theme without redrawing.
- Pixel Art Optimized Create Project imports the four bundled Ark Pixel woff2 (`ARK_PIXEL_FONTS`, `engine-content/fonts/ArkPixel`, OFL, built from source per `Source.txt`) into `assets/Fonts` with their Pixel Sizes and sets `fonts.defaultFontGuid` to 12px Proportional (`scaffoldPixelArtFonts`). The vendored notice entry ships with editor and game notices.
- Cells are scaled from one raw measure per glyph at `TEXT2D_REFERENCE_SIZE` px (`measureRawBitmapGlyph`, kept beside the glyph cache and emptied with it), never measured at their own size; the glyph is drawn at its size inside the cell. Layout computes the same cells in core (`text2DGlyphMetrics`): the editor from this page's canvas (`canvasText2DFontSource`), Play's game worker from the layout fonts the host measured at load once the faces loaded (`measureText2DLayoutFonts`, sent in `load` and the `loadText2DLayoutFonts` source control; the player measures from its packed Fonts at boot, its layers waiting for it; glyphs the table lacks are asked for once with `requestText2DGlyphs` and merged from `loadText2DGlyphs`). See [scene-layers.md](scene-layers.md#slots).
- Effective Font: `text2DEffectiveFontGuid(fontAssetGuid, defaultFontGuid)` (own Font, else the project Default Font, else none) is the one rule for a text's MSDF atlas: core layout (`resolveText2DFontFace`, catalog `defaultFontGuid`), the renderer (`draftText2D`, `MeshAssetContext.fontDefaultGuid`), the game worker (`Text2DLayoutFonts.fontDefaultGuid`), the Inspector Renderer row (`ComponentPropertyContext.defaultFontGuid`), editor viewport and Prefab viewport, Play (`play-asset-sources`) and the player (`packedFontCssStacks`, `artifact.ts`). Hosts publish `fontDefaultGuid` beside `fontCssStack`; it is part of `meshAssetFingerprint`, so a Default Font change or an atlas attached to it rebuilds editor text live. An explicit Font never borrows the Default Font's atlas.
- Renderer `msdf` is enabled only when the effective Font has both JSON and PNG; the Inspector writes `renderer` back to `bitmap` when a Font pick leaves no pair. Missing atlas glyphs fall back to Bitmap cells.
- MSDF parity with Bitmap (`text2DMsdfGlyphCell`): an MSDF glyph's advance and line box are the Bitmap cell `text2DBitmapGlyphCell` computes from the atlas's own raw metrics (`xadvance`, `common.base`, `common.lineHeight - base`, scaled to `TEXT2D_REFERENCE_SIZE`; Bitmap's estimate without a line box), at Bitmap's whole-pixel size; the atlas quad sits at the cell's pad on its baseline. Layout items carry `lineHeight` (the cell height, also what effects scale by) and `baseline`; underlines of MSDF glyphs span the cell. Neither renderer kerns (Bitmap measures glyphs one at a time), so `kernings` is not read. Atlas `xadvance` should be fractional; an integer-rounded one shifts each cell by up to half an atlas texel before Bitmap's whole-pixel rounding.
- MSDF field (`msdfFieldOf`, `msdfCoverage` in `unlit-material-blocks.ts`): `distanceField.distanceRange` (default `TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE` 4) converts Outline pixels and bold to field units, `1 / (range × pixels per texel)` per pixel; outline + bold are clamped to `range × texel / 2 − 0.5` px (`text2DMsdfOutlineLimit`, one warning per Font). Bold moves the edge out by `MSDF_BOLD_EM` of the size; italic shears quads by `MSDF_ITALIC_SHEAR` about the baseline (`GlyphBatchQuad.shear`, `glyphPlanePositions`). Per-style atlases are the full solution for true bold and italic faces.
- MSDF import paths (Content Browser Import, Font document, tile context menu) all use the platform picker (`pickImportFiles`). It offers every file on iPhone and iPad, so `msdfAtlasPickError` refuses anything but JSON and PNG before an attach.
- The Font document and tile menu **Import MSDF Atlas…** attach to one Font, so `msdfAtlasPickError` refuses a pick without a JSON and a PNG, with more than one MSDF JSON (each pair attaches to the same Font chunks, so a second would replace the first), or in which `groupMsdfImportBatch` leaves any PNG unpaired (it would attach as a Texture chunk). A JSON naming no atlas page pairs only with a same-family PNG whose name contains `msdf`. Content Browser Import keeps unpaired PNGs as Textures.
