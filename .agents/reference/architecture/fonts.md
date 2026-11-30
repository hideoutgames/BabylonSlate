# Fonts

Font assets, optional facetype/MSDF chunks, CSS fallback stacks and the main-thread `FontFace` registry used by 3D Text and overlay 2D Text.

## Ownership

| Area | Source |
| --- | --- |
| Importer, chunk ids | [`packages/assets/src/importers/font.ts`](../../../packages/assets/src/importers/font.ts) |
| MSDF atlas generator (fontkit + msdfgen port), its worker and client; options (`@haptic/assets/msdf-atlas-options`) | [`packages/assets/src/msdf/`](../../../packages/assets/src/msdf/) |
| Editor generate / attach / remove, options dialog | [`apps/editor/src/lib/font-msdf-atlas.ts`](../../../apps/editor/src/lib/font-msdf-atlas.ts), [`msdf-atlas-dialog.tsx`](../../../apps/editor/src/components/msdf-atlas-dialog.tsx), [`use-msdf-atlas-generation.tsx`](../../../apps/editor/src/components/use-msdf-atlas-generation.tsx) |
| CSS stacks (`compileFontStack`, `compileText2DFontStacks`) — pure | [`packages/assets/src/font-stack.ts`](../../../packages/assets/src/font-stack.ts) |
| `FontRegistry` (main thread only, `document.fonts`) | [`packages/render/src/font-registry.ts`](../../../packages/render/src/font-registry.ts) |
| 3D Text mesh (`createText3DMesh`) | [`packages/render/src/text3d-mesh.ts`](../../../packages/render/src/text3d-mesh.ts) |
| Overlay 2D Text glyph meshes | [`packages/render/src/text2d-mesh.ts`](../../../packages/render/src/text2d-mesh.ts) |
| Export sidecar prefixes | [`packages/exporter/src/constants.ts`](../../../packages/exporter/src/constants.ts) |
| Project font settings (`fonts.defaultFontGuid`, `fonts.globalFallback`) | [`packages/core/src/project.ts`](../../../packages/core/src/project.ts) |

## Asset format

- Imported from woff2 / woff / ttf / otf; New Asset never creates Fonts. A Font can also be created from representation files alone (MSDF JSON + PNG or facetype JSON) and then has no `source` chunk.
- Payload: `family`, `weight`, `style` (`normal` | `italic`), ordered `fallbackGuids`, `pixelSize` (integer 1–128 for a pixel font, else 0; `normalizeFontPixelSize`), `representations` flags (`source`, `facetype`, `msdfJson`, `msdfPng`, `msdf` true only when both MSDF parts exist).
- Optional chunks: `facetype-glyphs` (`FONT_FACETYPE_CHUNK_ID`, import-only), `msdf-atlas` (JSON) and `msdf-atlas-png` (PNG), imported or generated in-engine ([MSDF generation](#msdf-generation)). The MSDF PNG is a Font companion, not a Texture asset.
- Imported Fonts store their payload on the `.hasset` header (no `document` chunk); `decodeAssetDocument` falls back to `header.payload`. Saving keeps the extra chunks beside the rewritten body.
- Attaching MSDF merges representation flags with OR (never clears `source`) and writes both the header and any saved `document` chunk; an open Font tab merges only those flags into its payload. `AssetRegistry.removeFontMsdfAtlas` drops both MSDF chunks and clears both flags the same two places (`detachFromExistingAsset`); not undoable, so the Font editor confirms it.
- Export packs `font-facetype:<guid>`, `font-msdf:<guid>` and `font-msdf-png:<guid>` sidecars so the source Font stays a font file, each only when the Font has that chunk. A Font without a `source` chunk still packs, as an empty entry that carries its family: the player resolves every required Font by its catalog entry, and loads no FontFace from empty bytes. The player requests only sidecars its catalog lists, so a Scene using a source-only Font still loads. MSDF text whose Font lacks either half of the pair falls back to Bitmap (log once); the player then loads the Font's source instead of the lone sidecar, so the fallback keeps the Font's face.

## MSDF generation

- In-engine, offline: `generateMsdfAtlas(fontBytes, request, { signal, onProgress })` (`msdf/msdf-atlas.ts`) reads ttf / otf (CFF) / woff / woff2 with fontkit 3 (`fontkit/core` + the TTF, WOFF and WOFF2 formats; WOFF2 through its pure-JS Brotli), instances a variable font at the Font's `weight` (`wght`, clamped; `ital` 1 for an italic Font; other axes at their defaults), and draws each glyph with a TypeScript port of msdfgen (`msdfgen-shape.ts`, `msdfgen-generate.ts`, from msdfgen commit `ec84cd5`, MIT). Pipeline is msdf-atlas-gen's without Skia: `Shape::normalize`, reverse a shape wound inside-out, ink-trap edge colouring (3 rad, seed 0), overlapping contour combiner, scanline sign correction (non-zero fill), edge-priority error correction without distance checks; box per `wrapBox` with the origin pixel-aligned and miter limit 1.
- Output: one RGB PNG page (pure-JS encoder, fflate level 9) and msdf-bmfont JSON: `info.size` = Glyph Size, `common.lineHeight` / `base` from the font's line metrics (hhea, or OS/2 typo with USE_TYPO_METRICS), `chars` sorted by code point with BMFont semantics (`xoffset` from the pen to the cell's left, `yoffset` from the line top (`base` above the baseline) down to the cell's top, cells include half the range on every side, empty glyphs 0 × 0 with their advance), `kernings` (GPOS `kern` pair candidates, amounts from fontkit's layout of each pair; legacy `kern` table too), `distanceField { fieldType: "msdf", distanceRange }`, `pages` = `[<Family>-msdf.png]`. Glyphs shelf-pack tallest first into the smallest power-of-two page up to Maximum Atlas Size; a charset that does not fit throws `MsdfAtlasError("atlasFull")` (no second page: the parser reads one).
- Deterministic: same bytes + options → same JSON and PNG bytes. `engine-content/fonts/Onest/Onest-msdf.*` is its output, pinned by `msdf/onest-msdf.test.ts`.
- Runs in a module worker (`msdf-atlas-worker.ts`) behind `generateMsdfAtlasInWorker` (`@haptic/assets/msdf-atlas-client`), which the editor `import()`s at first use; Cancel terminates the worker. Nothing in the boot path or the player imports `@haptic/assets/msdf-atlas*` or fontkit (the player's ESLint boundary rejects them).
- Editor entry points all call `generateAndAttachMsdfAtlas` (reads the `source` chunk, attaches via `importFile` with `attachToGuid` and the PNG as sidecar, exactly as an imported pair): Font editor **Generate / Regenerate MSDF Atlas**, Content Browser **Generate MSDF Atlas…**, and Content Browser import, which generates with the defaults for each Font a batch created when Engine Settings `fontImportGenerateMsdf` is on, after all files imported, skipping Fonts whose family an MSDF JSON in the batch names; a failure leaves the Font imported and adds an import error. Pixel fonts (`pixelSize > 0`) and Fonts without `source` never generate (`msdfGenerationBlocker`).
- Options and defaults: `@haptic/assets/msdf-atlas-options` (Latin Extended charset, 42 px, range 4, padding 2, max 2048).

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
- Renderer `msdf` is enabled only when the Font has both JSON and PNG; the Inspector writes `renderer` back to `bitmap` if the pair becomes incomplete. Missing atlas glyphs fall back to Bitmap cells.
- MSDF import paths (Content Browser Import, Font document, tile context menu) all use the platform picker (`pickImportFiles`). It offers every file on iPhone and iPad, so `msdfAtlasPickError` refuses anything but JSON and PNG before an attach.
- The Font document and tile menu **Import MSDF Atlas…** attach to one Font, so `msdfAtlasPickError` refuses a pick without a JSON and a PNG, with more than one MSDF JSON (each pair attaches to the same Font chunks, so a second would replace the first), or in which `groupMsdfImportBatch` leaves any PNG unpaired (it would attach as a Texture chunk). A JSON naming no atlas page pairs only with a same-family PNG whose name contains `msdf`. Content Browser Import keeps unpaired PNGs as Textures.
