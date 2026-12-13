# Sprites

Sprite and Sprite Animation assets and `SpriteComponent`, rendered as UV-baked quad meshes.

## Decisions

- `SpriteComponent` is a quad **mesh**, not `BABYLON.Sprite`, because a Babylon Sprite is not a Mesh: it cannot parent, take a shader, hold a physics shape or share the gizmo path.
- Play world `SpriteComponent` visuals batch into persistent thin-instanced unit quads (`WorldSpriteBatcher`, [`world-sprite-batcher.ts`](../../../packages/render/src/world-sprite-batcher.ts)), keyed by rendering group, sort key, lighting, blend mode, mirrored winding, shadows, and texture (with `LayerImageAtlas` auto-atlasing for `<= 256×256` nearest textures). Batches keep the order and picture of the same sprites drawn one by one ([render.md](render.md)). Each batched slot keeps a geometry-free root `Mesh` in `binding.meshes`; custom Materials, Deformers, active Outlines, casting shadows, Simulation Edit's transform tools and `worlddebug spritebatching off` promote it in place to a standalone `createSpriteQuad` mesh. Editor viewports keep pickable `createSpriteQuad` meshes, and Scene Layer sprites batch through `OverlayDrawBatcher`.
- Shading Mode (`shadingMode`, `parseSurfaceShadingMode`; Sprites and Tilemaps): `2d` (default) draws the unlit Material's 2D-lit variant while its Scene is 2D-lit and unlit otherwise, `3d` its 3D-lit variant, `unlit` unlit always ([render.md](render.md#lighting-and-shadows)). The editor fingerprints it, so a change rebuilds the visual; Play sends it only when not `2d`, never for Scene Layer actors.
- Sprites default to alpha **test** (opaque pass). `alphaIndex` from [`sorting.ts`](../../../packages/render/src/sorting.ts) orders draws and does not opt into blending. A fractional `visibility` switches the owned material to test + blend; only an `alwaysBlend` binding uses plain blend. Changing the default to blend needs an on-device fill-rate measurement first.
- Sampling is pixel-art: NEAREST, no mips, anisotropy 1, through a dedicated `ResourceCache` sampling wrapper (`PIXEL_ART_TEXTURE_SAMPLING`) so a mipped 3D load of the same texture cannot bleed. Sprite textures stay uncompressed.
- A Sprite is one whole Texture: no frames, clips or atlas sub-rects. Moving images are Sprite Animation assets (Texture or Sprite frames, or the cells of one sheet Texture). Sprites are made with New Asset; there is no atlas-JSON or loose-frame importer.
- A Sprite frame references its Sprite instead of copying it, so the Sprite stays the one place its pivot and collision are edited.
- **Texture-backed Sprite values** (`textureSpriteId` / `textureGuidOfSpriteId`, `TEXTURE_SPRITE_ID_PREFIX` `texture-sprite:`, [`texture-sprite.ts`](../../../packages/assets/src/texture-sprite.ts)): Convert To Sprite (`render.convertToSprite`, `ctx.convertTextureToSprite`) returns `texture-sprite:<textureGuid>` as a Sprite value; it names no asset, so nothing is created or saved. An empty Texture or a Render Target Texture (catalog type) gives `""`. The prefix is not `engine:`, which names built-in content `ScriptAssetLoads.needsLoad` never loads.
- **Every Sprite lookup resolves through `resolveSpritePayload`** (renderer: `spritePayloadFor` in `mesh-assets.ts`, which adds a Texture-byte size sniff; physics: `SpriteTileColliders.spriteSources`): a Sprite guid reads the stored payload; a texture-backed value synthesises what `buildSpriteAssetResult` (Create Sprite) makes: `createDefaultSpritePayload(project Pixels Per Unit)`, the Texture, centred pivot, one full-image Physics And Light box, `width`/`height` from the Texture's pixel size (unknown: `DEFAULT_SPRITE_PIXEL_SIZE`). Results are memoised per Texture, size and Pixels Per Unit (`textureSpritePayload`), so per-frame lookups allocate nothing. Never read `spritePayloads.get` directly.
- A texture-backed Sprite's Texture is not an atlas texture (`ATLAS_TEXTURES_META` lists only Tileset, Sprite and Sprite Animation referrers), so its KTX2 encode may be padded to the 4-texel block grid. Drawing (batched and unbatched) reads only the Texture's bytes and size, so it renders either way; pixel-exact art that compresses wants a Sprite asset.

## Ownership

| Area | Source |
| --- | --- |
| Sprite payload (`parseSpritePayload`, `parseSpriteCollision2D`, `applyTexturePixelSizeToSprite`, `spriteWorldSize`) | [`packages/assets/src/sprite-payload.ts`](../../../packages/assets/src/sprite-payload.ts) |
| Texture-backed Sprite values and the Sprite resolver (`textureSpriteId`, `resolveSpritePayload`, `textureSpritePayload`) | [`packages/assets/src/texture-sprite.ts`](../../../packages/assets/src/texture-sprite.ts) |
| Shared 2D collision (`Collision2D`, parse, flip, `spriteCollision2DFrame`, physics geometry, light outlines, edit helpers) | [`packages/assets/src/collision-2d.ts`](../../../packages/assets/src/collision-2d.ts), [physics.md](physics.md#2d-collision-shapes) |
| Sprite Animation payload, `resolveSpriteAnimation`, `hydrateSpriteAnimations`, sheet grid helpers | [`packages/assets/src/sprite-animation-payload.ts`](../../../packages/assets/src/sprite-animation-payload.ts) |
| Quad builder (`createSpriteQuad`, `populateSpriteQuadGeometry`, `setSpriteQuadSize`, `setSpriteQuadUvs`) | [`packages/render/src/sprite-quad.ts`](../../../packages/render/src/sprite-quad.ts) |
| Play world sprite batcher (`WorldSpriteBatcher`, `SpriteBatchVertexBlock`) | [`packages/render/src/world-sprite-batcher.ts`](../../../packages/render/src/world-sprite-batcher.ts), [`packages/render/src/sprite-batch-block.ts`](../../../packages/render/src/sprite-batch-block.ts) |
| Animation frame apply (`applySpriteAnimationAssetFrame`) | [`packages/render/src/anim-apply.ts`](../../../packages/render/src/anim-apply.ts) |
| Editor resolve and preload (`useResolvedSpriteAnimation`, `useTexturePreviews`) | [`sprite-animation-sources.ts`](../../../apps/editor/src/components/sprite-animation-sources.ts), [`texture-preview-status.tsx`](../../../apps/editor/src/components/texture-preview-status.tsx) |
| Pixel-art sampling wrapper | [`packages/render/src/resource-cache.ts`](../../../packages/render/src/resource-cache.ts) |
| Albedo binding and alpha mode (`applyAlbedoTexture`) | [`packages/render/src/mesh-assets.ts`](../../../packages/render/src/mesh-assets.ts) |
| Sprite Collision colliders and 2D light casters (`SpriteTileColliders`) | [`packages/runtime/src/physics-sprite-tile-colliders.ts`](../../../packages/runtime/src/physics-sprite-tile-colliders.ts) |
| Shape editor (`Collision2DOverlay`, `Collision2DShapeList`) | [`packages/editor-kit/src/collision-2d-editor.tsx`](../../../packages/editor-kit/src/collision-2d-editor.tsx) |

## Sprite asset

| Field | Role |
| --- | --- |
| `textureGuid` | The Texture, shown whole (full UVs) |
| `pixelsPerUnit` | Texels per world unit. New Sprites take the project's (`DEFAULT_PIXELS_PER_UNIT`, 1: a texel is a unit, as on a layer); `resolvePixelsPerUnit` falls back to it |
| `pivot` | Normalized point on the actor origin, v down |
| `collision` | `Collision2D` shape list over the image ([physics.md](physics.md#2d-collision-shapes)); absent parses to one full-image Physics And Light box, `[]` is none |
| `width` / `height` | Never authored: loaders set them from the Texture's size (`applyTexturePixelSizeToSprite`), so a re-imported Texture resizes the Sprite. Play, the viewports and thumbnails read Texture headers (`playSpritePayloadsFromGuids`); the player reads catalog sizes, then source bytes (`hydrateSpritePixelSizes`). Unknown sizes fall back to 100 px (`DEFAULT_SPRITE_PIXEL_SIZE`) |

The quad is `width` / `height` over `pixelsPerUnit` (`spriteWorldSize`), offset so the pivot sits on the actor origin; `spriteCollision2DFrame` places collision shapes on the same rect.

## Sprite Animation asset

- Separate `.spriteanim.hasset` in the Content Browser Animation group. Payload: `frameDurationMs` (default 100), `source` (`frames` | `sheet`), `sheet` `{ textureGuid, cellWidth, cellHeight, margin, spacing }` (default 32 px cells; kept while `source` is `frames` so switching back restores it) and `frames[]` of `{ textureGuid, spriteGuid?, cell?, durationMsOverride?, durationMs, pivot, collision, width?, height?, uv? }`.
- `frames` source: a frame shows `spriteGuid` (that Sprite's Texture, pivot and collision) or else `textureGuid` (whole Texture, its own pivot and collision). `sheet` source: every frame shows its 1-based `cell` of `sheet.textureGuid`, counted row by row from the top-left; the grid is a Tileset grid (`spriteAnimationSheetGrid`), so cell rects and inset UVs match Tilesets.
- `resolveSpriteAnimation(payload, { sprite, textureSize })` turns authored frames into what renderers and physics read: Sprite frames take the Sprite's `textureGuid`, `pivot`, `collision` and Texture size; sheet cells take the sheet Texture, the cell size and `uv` (GL, v up; absent outside the Texture); Texture frames take the Texture size. Known sizes replace stored `width` / `height`. Frames whose Sprite is missing keep their fields.
- Play and the player resolve in the exporter hydrate (`hydrateSpriteAnimations`): Sprites from the sized Sprite payloads, Texture sizes from the catalog, else source bytes. The editor resolves for its preview from Texture headers and Sprite documents (open tabs first).
- Effective duration = sum of per-frame durations (`durationMs` when `durationMsOverride` is true, else `frameDurationMs`).
- Header `dependencies[]` (`spriteAnimationDependencyGuids`) lists the frame Textures (or the sheet Texture) and the frame Sprites for Show References and the export closure; `atlasTextures` lists only Textures sampled directly (a Sprite lists its own).
- Content Browser, Textures only: **Convert to 2D** (`CONVERT_TO_2D_ACTIONS`) gathers **Create Sprite** (one Sprite per Texture), **Create Animation** (one Sprite Animation, a frame per Texture) and **Create Sheet Animation** (one Sheet animation per Texture, `buildSheetSpriteAnimationAssetResult`: square cells along a strip whose long side is a whole multiple of its short one, else the whole image; a frame per cell). **Create Sprite Animation** stays top level for Sprites or Textures and Sprites mixed (no folders): one frame per asset in natural name order beside the first, named `spriteAnimationNameFor(first)`; **Create Tileset** (one Texture) writes a Tileset with the Texture's name and header size. See [Create from assets](asset-registry.md#create-from-assets).
- Animation Graph and Behaviour Tree **Sprite** clips pick Sprite Animation assets. A Sprite clip whose guid names no loaded Sprite Animation is reported once as a missing clip (`onceMissingClip`); the quad keeps what it showed and a blend overlay hides.

## Runtime and render

- Play loads sprite payloads from scene `SpriteComponent.assetGuid` (the asset need not be open). Play `assignMesh` with `meshKind: "sprite"` builds the same quad as the editor.
- Every write of a component's `assetGuid` variable (`ActorComponent.setVariable`: Set Sprite, Set Mesh, a Save Game load and its rollback) also moves the component's `assetGuid` stub, which the render emitter and physics read before the variable; a Save Game load also refreshes each component property it changed (`SaveGameWorldHost.synchronize` `changed`), so a loaded Sprite or Mesh is drawn. The runtime Inspector cannot change asset properties other than `materialGuid` (`restart` capability). A texture-backed value waits for (and admits against the catalog) its Texture, not a Sprite (`ScriptAssetLoads.deferComponentWrite`). Physics sizes it from the load control's `texturePixelSizes` (`RuntimePhysicsWorlds.registerSpriteContent` `textureSizes`); the renderer from `texturePixelSizes`, then the Texture bytes.
- For a Sprite Animation clip, `applySpriteAnimationAssetFrame` binds the resolved frame's Texture, sets the quad UVs to the cell's `uv` (or the whole Texture), resizes the quad from pixels / `pixelsPerUnit` and re-offsets the pivot.
- A `ColliderComponent` with shape `{ kind: "sprite" }` (Sprite Collision) takes every physics-blocking shape of the current frame (flipped by Flip Frame), one Rapier collider each (`collectSpriteCollider`, ids `mesh-collider:[actor, component, "sprite:<i>"]`), republished when the shown frame object or its flips change (`pushSpriteDescriptor`). Leaving a sprite clip returns to the Sprite's shapes. Other shapes stay as authored; there is no implicit box override.
- The shown frame's Light Only shapes cast with no Collider or body; its Physics And Light shapes cast only while the actor has a non-trigger Sprite Collision Collider (and collision on), so a decorative Sprite casts nothing by default (`SpriteTileColliders.lightOutlines`, mirrored by `authoredOccluders2D`). The driver re-sends the actor's casters when `spriteLightKey` (frame object and flips) changes.
- Trace frames record each actor's Sprite Animation clip; restore reapplies it (or clears it).
- 2D projection golden: a sprite at world +X renders right of origin (left-handed, camera at −Z).

## Editor

- Sprite and Sprite Animation documents are DockView shells (Preview + Inspector), composed from catalog components. The Texture picker shows the asset identity (icon, name, type), never a raw guid.
- The Sprite Preview shows the whole Texture on a checkerboard with the pivot crosshair and `Collision2DOverlay`. The Inspector has Texture, Pixels Per Unit, Pivot and a **Collision** `Collision2DShapeList`; both share the selection through `useCollision2DSelection("<doc>:sprite")`. Drags merge as `sprite:collision:shape`, field scrubs as `sprite:collision:<index>:<field>`.
- The Sprite Animation Preview loads and decodes every frame Texture once (`useTexturePreviews`) so playback swaps images without a load state, crops sheet cells from the sheet image, and shows a Sprite frame's collision read-only (overlay and shape list without `onChange`). Its **Sheet** view reuses `AtlasTileGrid` on the sheet grid: a tap sets the selected frame's cell, a drag makes the covered cells the frames. The Inspector shows a Sprite frame's Pivot disabled and its Collision list read-only, with **Open Sprite**; a frame's selection key is per frame index.
