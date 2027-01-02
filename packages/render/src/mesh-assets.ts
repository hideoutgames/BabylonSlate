import { pooledLeafOf, setActorMeshMaterial } from "./pooled-visuals";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { SpriteAnimationPayload, SpritePayload, TilemapPayload, TilesetPayload, ModelPayload, RetargetAnimationLoad, AreaEmissionPixels } from "@haptic/assets";
import { retainCutoutTexture } from "./nearest-textures";
import { ALBEDO_2D_TEXTURE_SAMPLING, type TextureResources, type ResourceLease } from "./resource-cache";
import { isSpriteQuad } from "./sprite-quad";
import { applyMaterialBounds } from "./material-bounds";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { skyboxMeshPreparation } from "./skybox";
import { foliagePreparation } from "./foliage-mesh";
import { authoredMaterialInstancePreparation } from "./authored-material-instance";
import { setUnlitMaterial, unlitMaterial, type UnlitBinding, type UnlitMaterialKey } from "./unlit-material";
import { onScene2DLightingChanged, scene2DLighting } from "./lights-2d";
import { resolvePixelsPerUnit, SCENE_LAYER_PIXELS_PER_UNIT, type SurfaceShadingMode } from "@haptic/core";
import { ObjectTable } from "./object-table";

/** Bytes and payloads the editor / Play mesh builders use for authored content. */
export interface MeshAssetContext {
  /** Editor views: a Layer Component's preview of its source (`EditorLayerPreviews.texture`). */
  layerPreviewTexture?: (properties: Record<string, unknown>) => import("@babylonjs/core/Materials/Textures/baseTexture").BaseTexture | null;
  renderTargets?: ReadonlyMap<string, import("@haptic/core").RenderTargetPayload>;
  renderTargetTextures?: ReadonlyMap<string, import("@haptic/core").RenderTargetTexturePayload>;
  waters?: ReadonlyMap<string, import("@haptic/core").WaterDefinition>;
  resourceCache?: TextureResources;
  textureBytes?: ReadonlyMap<string, Uint8Array | Blob>;
  /** Validated native emission data, separate from original Texture bytes. */
  areaEmissions?: ReadonlyMap<string, AreaEmissionPixels>;
  /** Authored Texture payload width/height (source pixels), not LOD GPU bytes. */
  texturePixelSizes?: ReadonlyMap<string, { width: number; height: number }>;
  spritePayloads?: ReadonlyMap<string, SpritePayload>;
  spriteAnimations?: ReadonlyMap<string, SpriteAnimationPayload>;
  tilemaps?: ReadonlyMap<string, TilemapPayload>;
  tilesets?: ReadonlyMap<string, TilesetPayload>;
  /**
   * A revision per Tilemap, Tileset and Water guid: a payload whose revision is
   * unchanged is unchanged, however many times a host re-read or re-normalized
   * it. The editor remembers the serialized form of each by revision rather than
   * serializing every payload to compare installs. A guid without a revision is
   * serialized every time.
   */
  payloadRevisions?: ReadonlyMap<string, string>;
  modelBytes?: ReadonlyMap<string, Uint8Array>;
  /** Immutable installed content used by scene-local decoded model generations. */
  modelSources?: ReadonlyMap<string, Blob>;
  modelPayloads?: ReadonlyMap<string, ModelPayload>;
  /**
   * Editor MeshComponent collision dashes. Session **Show Collisions**
   * (default off). 2D worlds and Play omit this (`showcollision` draws
   * physics debug instead).
   */
  drawMeshCollision?: boolean;
  /** Native clipName → Animation guid, keyed by Model guid. */
  modelClipAnimationGuids?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Retargeted Animation loads keyed by the actor (target) Model guid. */
  retargetAnimationLoads?: ReadonlyMap<string, readonly RetargetAnimationLoad[]>;
  /** The project's 2D Pixels per Unit: world units per Sprite or Tilemap pixel. Scene Layer content ignores it (`layerSpace`). */
  pixelsPerUnit?: number;
  /**
   * The content is a Scene Layer's, whose units are design pixels (`SCENE_LAYER_PIXELS_PER_UNIT`): a Sprite or Tilemap
   * draws one design pixel per texel, whatever its own or the project's Pixels per Unit (`spritePixelsPerUnit`).
   */
  layerSpace?: boolean;
  sortingLayers?: readonly string[];
  /** Facetype JSON bytes keyed by Font asset guid (3D Text). */
  fontFacetypeBytes?: ReadonlyMap<string, Uint8Array>;
  /** MSDF bmfont JSON keyed by Font asset guid (overlay 2D Text). */
  fontMsdfJson?: ReadonlyMap<string, Uint8Array>;
  /** MSDF atlas PNG keyed by Font asset guid. */
  fontMsdfPng?: ReadonlyMap<string, Uint8Array | Blob>;
  /** The project's Default Font, which a 2D Text without a Font draws with, its MSDF atlas included (`text2DEffectiveFontGuid`). */
  fontDefaultGuid?: string | null;
  /** CSS font stack when no Font is picked (project default + generic). */
  fontCssStack?: string;
  /** Per-Font compiled CSS stacks for Bitmap 2D Text. */
  fontCssStackByGuid?: ReadonlyMap<string, string>;
  /** The project default Font's Pixel Size (0 when it is no pixel font), for 2D Text with no Font picked. */
  fontPixelSize?: number;
  /** Each pixel Font's Pixel Size; a Font missing here is no pixel font. */
  fontPixelSizeByGuid?: ReadonlyMap<string, number>;
  /** Play pause — overlay letter effects freeze while true. */
  paused?: boolean;
  /** Existing bitmap storage retained while a replacement visual is staged. */
  retainedTextBitmapBytes?: number;
  /** Compiled overlay / mesh Materials (2DMaterial, 2DPanel). */
  resolveMaterial?: (
    guid: string,
    options?: import("./material-library").MaterialResolveOptions & { scene?: Scene },
  ) => Material | null;
  /** Releases private component overrides without retiring shared authored materials. */
  releaseMaterialInstance?: (instanceKey: string, assetGuid?: string) => void;
  validateMaterialParameter?: (guid: string, name: string, value: import("@haptic/core").MaterialParameterValue) => boolean;
}

type PayloadKind = "sprites" | "spriteAnims" | "tilemaps" | "waters" | "tilesets";

/**
 * Serializes installed payloads, remembering each one's form under the revision
 * the host reported for it (`MeshAssetContext.payloadRevisions`), so a payload
 * whose revision is unchanged is not serialized again. Only the payloads of the
 * latest call are kept.
 */
export class PayloadFingerprints {
  private readonly remembered = new Map<PayloadKind, Map<string, { revision: string; json: string }>>();

  /** `map`'s payloads, serialized, by guid. */
  serialize(
    kind: PayloadKind,
    map: ReadonlyMap<string, unknown> | undefined,
    revisions: ReadonlyMap<string, string> | undefined,
  ): Map<string, string> {
    const before = this.remembered.get(kind);
    const after = new Map<string, { revision: string; json: string }>();
    const serialized = new Map<string, string>();
    for (const [guid, payload] of map ?? []) {
      const revision = revisions?.get(guid);
      const known = revision === undefined ? undefined : before?.get(guid);
      const json = known && known.revision === revision ? known.json : JSON.stringify(payload);
      if (revision !== undefined) after.set(guid, { revision, json });
      serialized.set(guid, json);
    }
    this.remembered.set(kind, after);
    return serialized;
  }
}

import { installAssetBytes, installTextureSource, sniffImageSize, sniffKtx2Size, textureGuidOfSpriteId, textureSpritePayload } from "@haptic/assets";
import { isDisposedGpuTexture } from "./gpu-resource-live";
import { assetByteFingerprint } from "./asset-byte-fingerprint";

/** A Texture's pixel size: its authored size, else its installed bytes' header; null when neither is known. */
function spriteTextureSize(
  assets: Pick<MeshAssetContext, "texturePixelSizes" | "textureBytes"> | undefined,
  guid: string,
): { width: number; height: number } | null {
  const authored = assets?.texturePixelSizes?.get(guid);
  if (authored && authored.width > 0 && authored.height > 0) return authored;
  const bytes = assets?.textureBytes?.get(guid);
  return bytes instanceof Uint8Array ? sniffKtx2Size(bytes) ?? sniffImageSize(bytes) : null;
}

/**
 * The Sprite a SpriteComponent's Sprite value shows (`resolveSpritePayload` for the renderer): the installed Sprite
 * for a Sprite guid, or for a texture-backed value (Convert to Sprite) the Sprite Create Sprite would make from its
 * Texture, sized from the Texture's authored pixels or bytes, at the project's Pixels per Unit. Every renderer Sprite
 * lookup goes through here; texture-backed results are memoised, so per-frame calls do not allocate. `spritePayloads`
 * replaces the installed Sprites when a caller holds its own.
 */
export function spritePayloadFor(
  assets: Pick<MeshAssetContext, "spritePayloads" | "texturePixelSizes" | "textureBytes" | "pixelsPerUnit"> | undefined,
  guid: unknown,
  spritePayloads: ReadonlyMap<string, SpritePayload> | undefined = assets?.spritePayloads,
): SpritePayload | undefined {
  if (typeof guid !== "string" || guid.length === 0) return undefined;
  const textureGuid = textureGuidOfSpriteId(guid);
  if (textureGuid === null) return spritePayloads?.get(guid);
  return textureSpritePayload(textureGuid, spriteTextureSize(assets, textureGuid), assets?.pixelsPerUnit);
}

/**
 * The Pixels per Unit a Sprite or Tilemap converts its pixels to units with: 1 in Scene Layer space (`layerSpace`,
 * design pixels), else its own (`own`, a Sprite's) or the project's, `DEFAULT_PIXELS_PER_UNIT` when neither is set.
 */
export function spritePixelsPerUnit(
  own: number | undefined,
  assets: Pick<MeshAssetContext, "pixelsPerUnit" | "layerSpace"> | undefined,
  layerSpace = assets?.layerSpace === true,
): number {
  if (layerSpace) return SCENE_LAYER_PIXELS_PER_UNIT;
  if (own !== undefined && own > 0) return own;
  return resolvePixelsPerUnit(assets?.pixelsPerUnit);
}

/** A view's Model sources: its installed `modelSources`, else its `modelBytes` installed now (Blobs pass through). */
export function installModelSources(
  assets: { modelBytes?: ReadonlyMap<string, Uint8Array | Blob>; modelSources?: ReadonlyMap<string, Blob> },
): ReadonlyMap<string, Blob> | undefined {
  if (assets.modelSources) return assets.modelSources;
  if (!assets.modelBytes) return undefined;
  return new Map([...assets.modelBytes].map(([guid, bytes]) => [guid, installAssetBytes(bytes, "model/gltf-binary")]));
}

function byteMapFingerprint(
  map: ReadonlyMap<string, Uint8Array | Blob> | undefined,
): string {
  if (!map || map.size === 0) return "";
  return [...map.entries()]
    .map(([guid, bytes]) => `${guid}:${assetByteFingerprint(bytes)}`)
    .sort()
    .join(",");
}

/** The inputs whose change rebuilds editor meshes, keyed by what brings them (`meshAssetKeys`). */
export interface MeshAssetKeys {
  /** The project's Pixels per Unit, or a Scene Layer's. */
  units: string;
  /** The project's Default Font. */
  defaultFont: string;
  /** What is installed under each asset guid. */
  assets: ReadonlyMap<string, string>;
}

/**
 * Keys of everything whose change rebuilds editor meshes, except Model bytes
 * and area-light emission, which reapply in place. With `payloads`, a Sprite,
 * Sprite Animation, Tilemap, Tileset or Water whose revision
 * (`payloadRevisions`) is unchanged since the last call with it is not
 * serialized again; the keys are the same.
 */
export function meshAssetKeys(assets: MeshAssetContext | undefined, payloads = new PayloadFingerprints()): MeshAssetKeys {
  const keys = new Map<string, string>();
  const add = <T>(kind: string, map: ReadonlyMap<string, T> | undefined, key: (value: T) => string) => {
    for (const [guid, value] of map ?? []) keys.set(guid, `${keys.get(guid) ?? ""}|${kind}:${key(value)}`);
  };
  const revisions = assets?.payloadRevisions;
  add("sprite", payloads.serialize("sprites", assets?.spritePayloads, revisions), String);
  add("spriteAnim", payloads.serialize("spriteAnims", assets?.spriteAnimations, revisions), String);
  add("tilemap", payloads.serialize("tilemaps", assets?.tilemaps, revisions), String);
  add("water", payloads.serialize("waters", assets?.waters, revisions), String);
  add("tileset", payloads.serialize("tilesets", assets?.tilesets, revisions), String);
  add("tex", assets?.textureBytes, assetByteFingerprint);
  add("texPx", assets?.texturePixelSizes, (size) => `${size.width}x${size.height}`);
  add("font", assets?.fontFacetypeBytes, assetByteFingerprint);
  add("msdfJson", assets?.fontMsdfJson, assetByteFingerprint);
  add("msdfPng", assets?.fontMsdfPng, assetByteFingerprint);
  add("fontCss", assets?.fontCssStackByGuid, String);
  add("fontPixel", assets?.fontPixelSizeByGuid, String);
  return {
    units: `${assets?.pixelsPerUnit ?? ""}:${assets?.layerSpace === true ? "layer" : ""}`,
    defaultFont: `${assets?.fontDefaultGuid ?? ""}:${assets?.fontCssStack ?? ""}:${assets?.fontPixelSize ?? 0}`,
    assets: keys,
  };
}

/** Key of the Model bytes and area-light emission, whose change reapplies without rebuilding a mesh. */
export function modelAssetFingerprint(assets: MeshAssetContext | undefined): string {
  return [
    `area:${[...(assets?.areaEmissions ?? [])].map(([guid, data]) => `${guid}:${data.metadata.pixelsHash}`).sort().join(",")}`,
    `models:${byteMapFingerprint(assets?.modelSources ?? assets?.modelBytes)}`,
  ].join("|");
}

/** Stable key of everything visuals are built from: equal installs, new Map instances included, give an equal key. */
export function meshAssetFingerprint(assets: MeshAssetContext | undefined): string {
  if (!assets) return "";
  const { units, defaultFont, assets: keys } = meshAssetKeys(assets);
  return [`units:${units}`, `defaultFont:${defaultFont}`, ...[...keys].map(([guid, key]) => `${guid}${key}`).sort(), modelAssetFingerprint(assets)].join("\n");
}

/** A number per installed map (or other object value), keyed weakly: a revision compares identities and keeps none. */
const installedIdentities = new WeakMap<object, number>();
let lastInstalledIdentity = 0;
/** Each context's install revision, with the identities of what it held when that revision was taken. */
const installRevisions = new WeakMap<MeshAssetContext, { key: string; revision: number }>();

/**
 * The revision of the installed assets `meshAssetFingerprint` hashes, as `assets` holds them now. An install replaces
 * these maps and values rather than editing them, so the revision moves on whenever one was replaced since the last
 * call, and an equal revision means the same maps, without hashing any bytes or holding any map: a record of what a
 * visual was built with keeps the number, never the superseded bytes (a scene's sources released since).
 */
export function meshAssetInstallRevision(assets: MeshAssetContext): number {
  const key = [
    assets.pixelsPerUnit, assets.layerSpace, assets.spritePayloads, assets.spriteAnimations, assets.tilemaps, assets.waters, assets.tilesets,
    assets.payloadRevisions, assets.textureBytes, assets.texturePixelSizes, assets.fontFacetypeBytes, assets.fontMsdfJson,
    assets.fontMsdfPng, assets.fontDefaultGuid, assets.fontCssStack, assets.fontCssStackByGuid, assets.fontPixelSize, assets.fontPixelSizeByGuid, assets.areaEmissions, assets.modelSources ?? assets.modelBytes,
  ].map((value) => {
    if (typeof value !== "object" || value === null) return `${typeof value}:${String(value)}`;
    let identity = installedIdentities.get(value);
    if (identity === undefined) installedIdentities.set(value, (identity = ++lastInstalledIdentity));
    return `#${identity}`;
  }).join("|");
  const last = installRevisions.get(assets);
  if (last?.key === key) return last.revision;
  const revision = (last?.revision ?? 0) + 1;
  installRevisions.set(assets, { key, revision });
  return revision;
}

export function modelSlotFingerprint(
  payloads: ReadonlyMap<string, ModelPayload> | undefined,
): string {
  if (!payloads || payloads.size === 0) return "";
  return [...payloads.entries()]
    .map(([guid, payload]) => {
      const slots = payload.materialSlots
        .map((slot) => `${slot.index}=${slot.materialGuid ?? ""}`)
        .join(",");
      const colliders = JSON.stringify(payload.simpleColliders ?? []);
      return `${guid}:${payload.importScale}:${payload.autoLod}:${slots}:${colliders}`;
    })
    .sort()
    .join(";");
}

/**
 * Install mutable bytes once; resource lookups use immutable identities.
 * `verifiedSha256` names the hex SHA-256 a host already verified for a guid's exact bytes.
 */
export function installTextureBytes(
  bytes: ReadonlyMap<string, Uint8Array | Blob> | undefined,
  verifiedSha256?: (guid: string) => string | undefined,
): ReadonlyMap<string, Blob> | undefined {
  if (!bytes) return undefined;
  return new Map([...bytes].map(([guid, source]) => [guid, installTextureSource(source, verifiedSha256?.(guid))]));
}

interface AlbedoBinding {
  /** The unlit Material the mesh draws its texture with, once published; an authored assignment draws in its place. */
  material: NodeMaterial | null;
  /** The mesh's unlit key: a sprite's, or a tilemap chunk's (both sides, no fog, the atlas's image processing). */
  key: UnlitMaterialKey;
  /** A Sprite or Tilemap's Shading Mode, which picks the key's lit variant (`drawnAlbedoKey`); other surfaces have none. */
  shading?: SurfaceShadingMode;
  /** What the unlit Material samples for the mesh. */
  unlit: UnlitBinding;
  /** Smooth alpha animation must not discard pixels below the cutout threshold. */
  alwaysBlend?: boolean;
  lease?: ResourceLease<Texture | CubeTexture>;
  /** The leased texture noted as a cut-out, and the call that takes the note back (`noteAlbedoCutout`). */
  cutout?: { texture: Texture | CubeTexture; release: () => void };
  source?: Uint8Array | Blob;
  guid?: string;
  identity?: string;
  failed?: string;
  pending?: ResourceLease<Texture | CubeTexture>;
  preparation?: Promise<void>;
}
const albedoBindings = new ObjectTable<AbstractMesh, AlbedoBinding>();

type BatchedSpriteTextureHooks = {
  preparation: (mesh: AbstractMesh) => Promise<void> | undefined;
  refresh: (mesh: AbstractMesh, assets: MeshAssetContext, changed: ReadonlySet<string>) => Promise<void>[];
};
let batchedSpriteTextureHooks: BatchedSpriteTextureHooks | null = null;

/** Registers `WorldSpriteBatcher`'s texture preparation/refresh hooks without creating a module cycle. */
export function registerBatchedSpriteTextureHooks(hooks: BatchedSpriteTextureHooks): void {
  batchedSpriteTextureHooks = hooks;
}

/** Construction-time readiness for owned sprite/tilemap and skybox textures only. */
export function ownedVisualTexturePreparation(root: AbstractMesh): Promise<void> | undefined {
  const pending: Promise<void>[] = [];
  for (const mesh of [root, ...root.getChildMeshes()]) {
    const foliage = foliagePreparation(mesh as Mesh);
    if (foliage) pending.push(foliage);
    const materialInstance = authoredMaterialInstancePreparation(mesh as Mesh);
    if (materialInstance) pending.push(materialInstance);
    const binding = albedoBindings.get(mesh);
    const albedo = binding?.preparation;
    const skybox = skyboxMeshPreparation(mesh);
    const batchedSprite = batchedSpriteTextureHooks?.preparation(mesh);
    if (albedo) pending.push(albedo);
    if (skybox) pending.push(skybox);
    if (batchedSprite) pending.push(batchedSprite);
  }
  return pending.length ? Promise.all(pending).then(() => undefined) : undefined;
}

/**
 * Draws `mesh` with its albedo binding. A pooled visual's leaf cannot draw a per-mesh binding, so it leaves the pool
 * for a mesh of its own under the visual, which draws the visual's binding.
 */
function drawAlbedo(mesh: AbstractMesh, binding: AlbedoBinding): NodeMaterial {
  const material = setUnlitMaterial(mesh, drawnAlbedoKey(mesh, binding), binding.unlit);
  if (pooledLeafOf(mesh)) {
    const own = setActorMeshMaterial(mesh, material);
    if (own) applyMaterialBounds(own);
  }
  return material;
}

/** A sprite's key: alpha-tested (blended while it fades), culled, fogged. */
const SPRITE_MATERIAL: UnlitMaterialKey = { textured: true, backFaceCulling: true, fog: true, role: "world" };
/** A tilemap chunk's: readable from either side, without fog, in the atlas's exact display colours. */
const TILEMAP_MATERIAL: UnlitMaterialKey = { textured: true, backFaceCulling: false, fog: false, role: "world", imageProcessing: "atlas" };

/** Each base key's lit variants: 2D-lit keeps the base's look; 3D-lit goes through the Scene's image processing. */
const LIT_KEYS = new Map<UnlitMaterialKey, { "2d": UnlitMaterialKey; "3d": UnlitMaterialKey }>([
  [SPRITE_MATERIAL, { "2d": { ...SPRITE_MATERIAL, lighting: "2d" }, "3d": { ...SPRITE_MATERIAL, lighting: "3d" } }],
  [TILEMAP_MATERIAL, { "2d": { ...TILEMAP_MATERIAL, lighting: "2d" }, "3d": { ...TILEMAP_MATERIAL, imageProcessing: "scene", lighting: "3d" } }],
]);

/**
 * The key `mesh` draws its albedo with: its base key unlit (no Shading Mode, Unlit, or 2D in a Scene without 2D
 * lighting), else the base's 2D- or 3D-lit variant.
 */
function drawnAlbedoKey(mesh: AbstractMesh, binding: AlbedoBinding): UnlitMaterialKey {
  const shading = binding.shading;
  if (!shading || shading === "unlit" || (shading === "2d" && !scene2DLighting(mesh.getScene()))) return binding.key;
  return LIT_KEYS.get(binding.key)?.[shading] ?? binding.key;
}

const followedScenes = new WeakSet<Scene>();

/**
 * Redraws the Scene's 2D-shaded albedo surfaces when its 2D lighting turns on or off (an editor edit adding the first
 * 2D Light or removing the last); Play decides it at load, before its surfaces exist.
 */
function follow2DLighting(scene: Scene): void {
  if (followedScenes.has(scene)) return;
  followedScenes.add(scene);
  onScene2DLightingChanged(scene, () => {
    for (const mesh of scene.meshes) {
      const binding = albedoBindings.get(mesh);
      if (binding?.shading !== "2d" || !binding.material || mesh.material !== binding.material) continue;
      binding.material = drawAlbedo(mesh, binding);
    }
    markSceneReadinessDirty(scene, "meshAssets");
  });
}

/**
 * The sprite's cutout: discarded below 0.4, unless it always blends (smooth alpha animation). A fractional visibility
 * blends the cutout (Standard's alpha test and blend), which the unlit Material decides per draw.
 */
function albedoUnlitBinding(texture: Texture | CubeTexture | null, alwaysBlend: boolean | undefined): UnlitBinding {
  return {
    texture, color: [1, 1, 1], alpha: 1, cutoff: alwaysBlend ? 0 : 0.4, blend: alwaysBlend === true, textureAlpha: true,
  };
}

/**
 * Keeps the note that `binding` cuts its texture's alpha (`retainCutoutTexture`) in step with its lease and its values:
 * none for a surface that always blends. Called before a lease it moved off is released.
 */
function noteAlbedoCutout(binding: AlbedoBinding, engine: AbstractEngine): void {
  const texture = binding.unlit.cutoff > 0 ? binding.lease?.resource : undefined;
  if (binding.cutout?.texture === texture) return;
  const previous = binding.cutout;
  binding.cutout = texture && { texture, release: retainCutoutTexture(engine, texture) };
  previous?.release();
}

/** Weight changes preserve owned cutouts while opting fractional weights into blending. */
export function applySpriteVisibility(mesh: AbstractMesh, visibility: number): void {
  // Asked every animation tick: an unchanged weight writes nothing.
  if (mesh.visibility === visibility) return;
  const material = mesh.material;
  const blended = material?.needAlphaBlendingForMesh(mesh);
  mesh.visibility = visibility;
  // The draw moves between the opaque and transparent lists; no shader changes. Not scoped to this mesh: in FT_2D Play a
  // whole probe after each such scoped one still requested an Effect (`verifyScopedReadinessProbes`).
  if (material && blended !== material.needAlphaBlendingForMesh(mesh)) markSceneReadinessDirty(mesh.getScene(), "blendChange");
}

/** Restore the mesh's owned construction material after a borrowed assignment clears. */
export function restoreAlbedoMaterial(mesh: AbstractMesh): boolean {
  const binding = albedoBindings.get(mesh);
  if (!binding?.material) return false;
  binding.material = drawAlbedo(mesh, binding);
  applyMaterialBounds(mesh);
  return true;
}

/** The textures `assets`' Sprites, Sprite Animations and Tilesets draw: each leased in `ALBEDO_2D_TEXTURE_SAMPLING`. */
export function albedo2DTextureGuids(assets: MeshAssetContext | undefined): Set<string> {
  const guids = new Set<string>();
  const add = (guid: string | null | undefined) => { if (guid) guids.add(guid); };
  for (const sprite of assets?.spritePayloads?.values() ?? []) add(sprite.textureGuid);
  for (const animation of assets?.spriteAnimations?.values() ?? []) {
    if (animation.source === "sheet") add(animation.sheet.textureGuid);
    for (const frame of animation.frames) add(frame.textureGuid);
  }
  for (const tileset of assets?.tilesets?.values() ?? []) add(tileset.textureGuid);
  return guids;
}

/** Whether a call without a texture would leave `binding` as it is: it draws, holds, awaits and remembers none, and blends so already. */
function holdsNoAlbedo(binding: AlbedoBinding, alwaysBlend: boolean): boolean {
  return !binding.material && !binding.lease && !binding.pending && !binding.preparation && !binding.cutout && binding.source === undefined && binding.guid === undefined &&
    binding.identity === undefined && binding.failed === undefined && binding.alwaysBlend === alwaysBlend && binding.unlit.blend === alwaysBlend;
}

const NO_OPTIONS = {};

export function applyAlbedoTexture(
  mesh: AbstractMesh,
  _scene: Scene,
  textureGuid: string | null | undefined,
  assets?: MeshAssetContext,
  options: { alwaysBlend?: boolean; tilemap?: boolean; shadingMode?: SurfaceShadingMode } = NO_OPTIONS,
): void {
  const binding = albedoBindings.get(mesh);
  // Without a texture before and now: nothing of it is left to end.
  if (!textureGuid && binding && !options.tilemap && !options.shadingMode && holdsNoAlbedo(binding, options.alwaysBlend === true)) return;
  bindAlbedoTexture(mesh, textureGuid, assets, options);
}

/** Its own function: what its closures capture is made at every call, and most calls change nothing. */
function bindAlbedoTexture(
  mesh: AbstractMesh,
  textureGuid: string | null | undefined,
  assets: MeshAssetContext | undefined,
  options: { alwaysBlend?: boolean; tilemap?: boolean; shadingMode?: SurfaceShadingMode },
): void {
  let binding = albedoBindings.get(mesh);
  const scene = mesh.getScene();
  if (!binding) {
    binding = { material: null, key: SPRITE_MATERIAL, unlit: albedoUnlitBinding(null, false) };
    albedoBindings.set(mesh, binding);
    mesh.onDisposeObservable.addOnce(() => {
      binding!.pending?.release();
      const held = binding!.lease;
      binding!.lease = undefined;
      noteAlbedoCutout(binding!, scene.getEngine());
      held?.release();
      albedoBindings.delete(mesh);
    });
  }
  binding.alwaysBlend = options.alwaysBlend === true;
  if (options.tilemap) binding.key = TILEMAP_MATERIAL;
  if (options.shadingMode && binding.shading !== options.shadingMode) {
    binding.shading = options.shadingMode;
    follow2DLighting(scene);
    // A published draw moves to its new key now; one still loading picks it up when it publishes.
    if (binding.material && mesh.material === binding.material) binding.material = drawAlbedo(mesh, binding);
  }
  /** Rebinds the mesh's unlit values: its draw when it draws them, otherwise only the values a restore reapplies. */
  const rebind = (texture: Texture | CubeTexture | null) => {
    binding!.unlit = albedoUnlitBinding(texture, binding!.alwaysBlend);
    if (binding!.material && mesh.material === binding!.material) binding!.material = setUnlitMaterial(mesh, drawnAlbedoKey(mesh, binding!), binding!.unlit);
    noteAlbedoCutout(binding!, scene.getEngine());
  };
  if (binding.unlit.blend !== binding.alwaysBlend) rebind(binding.unlit.texture as Texture | CubeTexture | null);
  if (!textureGuid) {
    binding.pending?.release(); binding.pending = undefined;
    binding.preparation = undefined;
    const held = binding.lease;
    binding.lease = undefined;
    if (binding.material) rebind(null);
    noteAlbedoCutout(binding, scene.getEngine());
    held?.release();
    binding.source = undefined; binding.guid = undefined; binding.identity = undefined; binding.failed = undefined;
    return;
  }
  // An authored material owns its own texture contract. Keep the construction
  // material and its exact lease alive so clearing the override can restore it.
  if (mesh.material && mesh.material !== binding.material && (binding.material || isSpriteQuad(mesh))) {
    return;
  }
  if (!mesh.material && binding.material) restoreAlbedoMaterial(mesh);
  const source = assets?.textureBytes?.get(textureGuid);
  if (!source || !assets?.resourceCache) return;
  const identity = source instanceof Blob && binding.source === source ? binding.identity : assetByteFingerprint(source);
  if (binding.identity === identity && binding.guid === textureGuid &&
    ((binding.lease && !isDisposedGpuTexture(binding.lease.resource)) || binding.pending)) { binding.source = source; return; }
  if (binding.failed === `${textureGuid}:${identity}`) return;
  let next: ResourceLease<Texture | CubeTexture>;
  try { next = assets.resourceCache.acquireTexture(textureGuid, scene.getEngine(), source, ALBEDO_2D_TEXTURE_SAMPLING); }
  catch (error) {
    binding.failed = `${textureGuid}:${identity}`;
    binding.preparation = Promise.reject(error);
    void binding.preparation.catch(() => {});
    console.error("Sprite texture replacement failed", error);
    return;
  }
  binding.pending?.release();
  binding.source = source; binding.guid = textureGuid; binding.identity = identity;
  binding.pending = next;
  binding.preparation = next.ready;
  const publish = () => {
    if (albedoBindings.get(mesh) !== binding || binding.pending !== next || mesh.isDisposed()) { next.release(); return; }
    const publishToMesh = !mesh.material || mesh.material === binding.material || (!binding.material && !isSpriteQuad(mesh));
    binding.unlit = albedoUnlitBinding(next.resource, binding.alwaysBlend);
    // Preparation may finish after an authored assignment. Update only our
    // retained binding in that case; the borrowed material remains attached.
    // Otherwise the borrowed material keeps drawing; `restoreAlbedoMaterial` reapplies these values.
    binding.material = publishToMesh ? drawAlbedo(mesh, binding) : unlitMaterial(scene, drawnAlbedoKey(mesh, binding));
    const previous = binding.lease;
    binding.lease = next; binding.pending = undefined;
    noteAlbedoCutout(binding, scene.getEngine());
    previous?.release();
  };
  const failed = (error: unknown) => {
    if (albedoBindings.get(mesh) !== binding || (binding.pending !== next && binding.lease !== next)) return;
    if (binding.pending === next) binding.pending = undefined;
    if (binding.lease === next) {
      binding.lease = undefined;
      if (binding.material) rebind(null);
      noteAlbedoCutout(binding, scene.getEngine());
    }
    binding.failed = `${textureGuid}:${identity}`;
    next.release();
    console.error("Sprite texture replacement failed", error);
  };
  if (!binding.lease) {
    publish();
    void next.ready?.catch(failed);
  } else if (next.ready) {
    // Native readiness can precede asynchronous byte accounting/admission.
    // Keep the working lease until the complete successor preparation succeeds.
    void next.ready.then(publish, failed);
  } else if (next.resource.isReady()) publish();

}

/**
 * Point the owned albedo bindings under `root` at the current bytes of Textures
 * whose stored encoding changed (PNG to KTX2). Each binding takes a successor
 * lease that replaces the working one only once it is ready, so a failed upload
 * leaves the visual as it was. Returns the successor preparations.
 */
export function refreshAlbedoTextures(
  root: AbstractMesh,
  assets: MeshAssetContext,
  changed: ReadonlySet<string>,
): Promise<void>[] {
  const pending: Promise<void>[] = [];
  for (const mesh of [root, ...root.getChildMeshes()]) {
    const batched = batchedSpriteTextureHooks?.refresh(mesh, assets, changed);
    if (batched?.length) pending.push(...batched);
    const binding = albedoBindings.get(mesh);
    if (!binding?.guid || !changed.has(binding.guid)) continue;
    const before = binding.preparation;
    applyAlbedoTexture(mesh, mesh.getScene(), binding.guid, assets, { alwaysBlend: binding.alwaysBlend, tilemap: binding.key === TILEMAP_MATERIAL, shadingMode: binding.shading });
    if (binding.preparation && binding.preparation !== before) pending.push(binding.preparation);
  }
  return pending;
}

/** A chunk of an atlas without an image draws its tiles' placeholder colours, from its vertex colours. */
const TILEMAP_PLACEHOLDER: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: false, role: "world", imageProcessing: "atlas" };

/** Bind each tilemap chunk child (or just `children`) to the atlas stored on `metadata.tilemapTextureGuid`. */
export function applyTilemapAlbedoTextures(
  mesh: Mesh,
  scene: Scene,
  assets?: MeshAssetContext,
  children: readonly AbstractMesh[] = mesh.getChildMeshes(),
  shadingMode: SurfaceShadingMode = "2d",
): void {
  for (const child of children) {
    const guid = child.metadata?.tilemapTextureGuid as string | null | undefined;
    if (!guid) {
      // Without an atlas image Babylon's lit default material would draw the
      // chunk black or grey; its vertex colours carry each tile's placeholder.
      setUnlitMaterial(child, TILEMAP_PLACEHOLDER, {
        texture: null, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: false,
      });
      continue;
    }
    // Tilemaps remain readable from either side, including inside 3D actors.
    applyAlbedoTexture(child, scene, guid, assets, { tilemap: true, shadingMode });
  }
}
