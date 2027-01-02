/**
 * Assets the Content Browser's Create actions build from a selection: Sprites
 * and Materials from Textures, a Tilemap from Tilesets, a Prefab or Actor
 * Class from Models (and Sprites or Particle Systems), a Particle System from
 * emitters, a Data Definition from a Structure and a Render Target Texture
 * from a Render Target. Each builder is pure; the menu writes the result.
 */
import {
  ATLAS_TEXTURES_META,
  PARTICLE_SYSTEM_MAX_EMITTERS,
  addTilemapTileset,
  createDefaultParticleSystemPayload,
  createDefaultSpritePayload,
  createDefaultTilemapPayload,
  type ImportResult,
  type TilesetPayload,
  type TextureMap,
  modelStartsWithCollision,
  textureMapName,
} from "@haptic/assets";
import {
  createDataDefinitionAsset,
  createDefaultRenderTargetTexturePayload,
  createMeshComponent,
  type DataDefinitionAsset,
  type DataDefinitionField,
  type SerializedComponent,
} from "@haptic/core";
import {
  createDefaultMaterialDocument,
  materialDependencies,
  type MaterialDocument,
  type MaterialGraphEdge,
  type MaterialGraphNode,
} from "@haptic/shader-graph";
import { defaultPropertiesFor } from "../panels/add-component-catalog";
import { assetHeaderDependencies } from "./asset-header-dependencies";
import { documentAsset } from "./new-asset-result";
import type { StructureAsset } from "@haptic/scripting";

type AssetRef = { guid: string; name: string };

/** A Sprite showing the whole Texture at the project's Pixels per Unit, with the default pivot and full collision box. */
export function buildSpriteAssetResult(textureGuid: string, guid: string, name: string, pixelsPerUnit?: number): ImportResult {
  const result = documentAsset("Sprite", name, guid, { ...createDefaultSpritePayload(pixelsPerUnit), textureGuid });
  return { ...result, payload: { ...result.payload, [ATLAS_TEXTURES_META]: [textureGuid] }, dependencies: [textureGuid] };
}

/** A Tilemap painting with `tilesets`, in order, at the first Tileset's tile size. */
export function buildTilemapAssetResult(
  tilesets: ReadonlyArray<{ guid: string; payload: TilesetPayload }>,
  guid: string,
  name: string,
): ImportResult {
  const known = new Map(tilesets.map((entry) => [entry.guid, entry.payload]));
  const first = tilesets[0]?.payload;
  let map = createDefaultTilemapPayload();
  if (first) map = { ...map, tileWidth: first.tileWidth, tileHeight: first.tileHeight };
  for (const entry of tilesets) map = addTilemapTileset(map, entry.guid, entry.payload, known);
  return {
    ...documentAsset("Tilemap", name, guid, map as unknown as Record<string, unknown>),
    dependencies: map.tilesets.map((ref) => ref.guid),
  };
}

/** One Material's Textures: the shared name before the map suffix, and each slot's Texture. */
export interface MaterialTextureGroup {
  name: string;
  maps: Partial<Record<TextureMap, string>>;
  /** The group's first Texture, which the Material is written beside. */
  firstGuid: string;
  /** Its normal map's green points down (`dx`) and nothing turns it round, so the Material shows the bumps upside down. */
  greenDown?: true;
}

/**
 * Groups Textures by the name they share without their map's word (`Rock_albedo`, `Rock_normal` → `Rock`), by
 * `textureMapName` as image import picks Usage; a Texture without one is its group's Base Color.
 * The first Texture of each slot wins, but a normal map whose green points up, as Materials read it, wins over one
 * whose green points down, unless Flip Green Channel turns that one round. Groups keep the order of `textures`.
 */
export function materialTextureGroups(textures: readonly (AssetRef & { flipGreenChannel?: boolean })[]): MaterialTextureGroup[] {
  const groups = new Map<string, MaterialTextureGroup>();
  const greenDown = new Set<string>();
  for (const texture of textures) {
    const map = textureMapName(texture.name), down = map?.greenDown && !texture.flipGreenChannel;
    const shared = map?.name || texture.name;
    const slot = map?.map ?? "baseColor";
    const key = shared.toLowerCase();
    // `Color_2` leaves only its number, which names nothing.
    const group = groups.get(key) ?? { name: /\p{L}/u.test(shared.replace(/^\d+k$/i, "")) ? shared : texture.name, maps: {}, firstGuid: texture.guid };
    groups.set(key, group);
    const taken = group.maps[slot];
    if (taken && (slot !== "normal" || down || !greenDown.has(taken))) continue;
    group.maps[slot] = texture.guid;
    if (down) greenDown.add(texture.guid);
  }
  for (const group of groups.values()) if (group.maps.normal && greenDown.has(group.maps.normal)) group.greenDown = true;
  return [...groups.values()];
}

/** What Create Material says of the Materials it made from a normal map that Materials read upside down; null without one. */
export function greenDownNotice(groups: readonly Pick<MaterialTextureGroup, "name" | "greenDown">[]): string | null {
  const names = groups.filter((group) => group.greenDown).map((group) => group.name);
  if (names.length === 0) return null;
  const [have, their] = names.length === 1 ? ["has", "its"] : ["have", "their"];
  return `${names.join(", ")} ${have} a DirectX normal map (dx), whose green points down, so ${their} bumps look upside down. In the Texture, set Usage to Normal and turn on Flip Green Channel.`;
}

/** The maps whose channels are known: a `mixed` one only joins its group. */
type WiredMap = Exclude<TextureMap, "mixed">;

const SLOT_LABEL: Record<WiredMap, string> = {
  baseColor: "Base Color",
  normal: "Normal",
  roughness: "Roughness",
  metallic: "Metallic",
  emissive: "Emissive",
  ao: "Ambient Occlusion",
  orm: "Occlusion, Roughness and Metallic",
  rm: "Roughness and Metallic",
};

/**
 * The sample's outputs each slot wires, and to which inputs of Material Output; Normal goes through a Normal Map node.
 * An input takes the first slot that has it, so a map of its own wins over one packed with others. `data`: the image holds
 * directions or amounts, which are read as stored instead of converted from sRGB as colors are.
 */
const SLOT_WIRING: Record<WiredMap, { wires: readonly (readonly [sample: string, output: string])[]; data?: true }> = {
  baseColor: { wires: [["rgb", "baseColor"]] },
  normal: { wires: [["rgb", "normal"]], data: true },
  roughness: { wires: [["r", "roughness"]], data: true },
  metallic: { wires: [["r", "metallic"]], data: true },
  emissive: { wires: [["rgb", "emissive"]] },
  ao: { wires: [["r", "ambientOcclusion"]], data: true },
  orm: { wires: [["r", "ambientOcclusion"], ["g", "roughness"], ["b", "metallic"]], data: true },
  rm: { wires: [["g", "roughness"], ["b", "metallic"]], data: true },
};

/** Graph units from one column to the next and from one Texture Sample to the one below it, which clear a node and its wires. */
const COLUMN = 420;
const ROW = 420;
/** Above the first row: the UV, and the default color. */
const TOP = -160;

/** A Surface Material sampling each group Texture into its input; without a Base Color map it keeps the default color. */
export function textureMaterialDocument(group: MaterialTextureGroup): MaterialDocument {
  const base = createDefaultMaterialDocument(group.name);
  const output = base.nodes.find((node) => node.type === "output.surface")!;
  const nodes: MaterialGraphNode[] = [{ ...output, position: { x: (group.maps.normal ? 3 : 2) * COLUMN, y: 0 } }];
  const edges: MaterialGraphEdge[] = [];
  if (!group.maps.baseColor) {
    nodes.push(...base.nodes.filter((node) => node.id !== output.id).map((node) => ({ ...node, position: { x: COLUMN, y: TOP } })));
    edges.push(...base.edges);
  }
  const taken = new Set<string>();
  const wiresOf = (Object.keys(SLOT_WIRING) as WiredMap[]).filter((slot) => group.maps[slot]).map((slot) => {
    const wires = SLOT_WIRING[slot].wires.filter(([, input]) => !taken.has(input));
    for (const [, input] of wires) taken.add(input);
    return { slot, wires };
  });
  // A packed image whose every channel has a map of its own gives nothing, and is not sampled.
  const slots = wiresOf.filter(({ wires }) => wires.length > 0);
  if (slots.length > 0) nodes.push({ id: "uv", type: "input.uv", position: { x: 0, y: TOP }, properties: {} });
  slots.forEach(({ slot, wires }, index) => {
    const y = index * ROW;
    const param = `${slot}-texture`;
    const sample = `${slot}-sample`;
    nodes.push(
      { id: param, type: "param.texture", position: { x: 0, y }, properties: { textureGuid: group.maps[slot], name: SLOT_LABEL[slot] } },
      { id: sample, type: "texture.sample", position: { x: COLUMN, y }, properties: SLOT_WIRING[slot].data ? { colorSpace: "data" } : {} },
    );
    edges.push(
      { id: `e-${param}`, sourceNodeId: param, sourcePinId: "out", targetNodeId: sample, targetPinId: "texture" },
      { id: `e-${slot}-uv`, sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: sample, targetPinId: "uv" },
    );
    if (slot === "normal") {
      nodes.push({ id: "normal-map", type: "shading.normalMap", position: { x: 2 * COLUMN, y }, properties: {} });
      edges.push(
        { id: "e-normal-packed", sourceNodeId: sample, sourcePinId: "rgb", targetNodeId: "normal-map", targetPinId: "packed" },
        { id: "e-normal-map-uv", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "normal-map", targetPinId: "uv" },
        { id: "e-normal-output", sourceNodeId: "normal-map", sourcePinId: "normal", targetNodeId: output.id, targetPinId: "normal" },
      );
      return;
    }
    for (const [pin, input] of wires) edges.push({ id: `e-${slot}-${input}`, sourceNodeId: sample, sourcePinId: pin, targetNodeId: output.id, targetPinId: input });
  });
  return { ...base, nodes, edges };
}

export function buildTextureMaterialAssetResult(group: MaterialTextureGroup, guid: string, name: string): ImportResult {
  const document = { ...textureMaterialDocument(group), name };
  return {
    ...documentAsset("Material", name, guid, document as unknown as Record<string, unknown>),
    dependencies: materialDependencies(document).all,
  };
}

/** Asset types Create Actor turns into components. */
export const ACTOR_SOURCE_TYPES: ReadonlySet<string> = new Set(["Model", "Sprite", "ParticleSystem"]);

/** What {@link componentsForAssets} reads of an asset's header. */
type ComponentSourceHeader = { guid: string; type: string; payload?: Record<string, unknown> };

/**
 * One component per asset, as placing it in a scene makes: a Mesh for a
 * Model, a Sprite for a Sprite, a Particle (playing on start) for a Particle
 * System. Other types are skipped. Ids are stable per kind and order.
 */
export function componentsForAssets(
  assets: ReadonlyArray<ComponentSourceHeader>,
  idPrefix: string,
): SerializedComponent[] {
  const counts = new Map<string, number>();
  const nextId = (kind: string) => {
    const count = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, count);
    return `${idPrefix}-${kind}-${count}`;
  };
  return assets.flatMap((asset): SerializedComponent[] => {
    if (asset.type === "Model") {
      const component = createMeshComponent(nextId("mesh"), "box", modelStartsWithCollision(asset.payload) ? "simple" : "none");
      component.properties.assetGuid = asset.guid;
      return [component];
    }
    if (asset.type === "Sprite") {
      return [{ id: nextId("sprite"), classId: "SpriteComponent", properties: { ...defaultPropertiesFor("SpriteComponent"), assetGuid: asset.guid } }];
    }
    if (asset.type === "ParticleSystem") {
      return [{
        id: nextId("particle"),
        classId: "ParticleComponent",
        properties: { ...defaultPropertiesFor("ParticleComponent"), particleSystemGuid: asset.guid, playOnStart: true },
      }];
    }
    return [];
  });
}

/** A Prefab holding one Mesh component per Model, all at its origin. */
export function buildModelPrefabAssetResult(models: readonly ComponentSourceHeader[], guid: string, name: string): ImportResult {
  const payload = { components: componentsForAssets(models, "prefab") };
  const result = documentAsset("Prefab", name, guid, payload);
  return { ...result, dependencies: assetHeaderDependencies("Prefab", result.payload) };
}

/** A Particle System playing `emitterGuids` (Basic Particle Emitters and Particle Graphs), up to its limit. */
export function buildParticleSystemAssetResult(emitterGuids: readonly string[], guid: string, name: string): ImportResult {
  const payload = { ...createDefaultParticleSystemPayload(), emitterGuids: emitterGuids.slice(0, PARTICLE_SYSTEM_MAX_EMITTERS) };
  const result = documentAsset("ParticleSystem", name, guid, payload as unknown as Record<string, unknown>);
  return { ...result, dependencies: assetHeaderDependencies("ParticleSystem", result.payload) };
}

/** A Data Definition whose fields start as the Structure's; fields without an id get `field-N`. */
export function dataDefinitionFromStructure(structure: StructureAsset): DataDefinitionAsset {
  return createDataDefinitionAsset(structure.fields.map((field): DataDefinitionField => ({ ...field })));
}

/** A Render Target Texture bound to `renderTargetGuid`. */
export function buildRenderTargetTextureAssetResult(renderTargetGuid: string, guid: string, name: string): ImportResult {
  const payload = { ...createDefaultRenderTargetTexturePayload(), renderTargetGuid };
  return {
    ...documentAsset("RenderTargetTexture", name, guid, payload as unknown as Record<string, unknown>),
    dependencies: [renderTargetGuid],
  };
}
