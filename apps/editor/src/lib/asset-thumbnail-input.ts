import {
  DOCUMENT_CHUNK_ID,
  modelMaterialGuids,
  normalizeModelPayload,
  type AssetRegistry,
  type IndexedAsset,
  type ModelPayload,
} from "@haptic/assets";
import { applyRootScaleToComponents, componentSurface, resolveRootScale, type ActorDefaults, type SerializedComponent, type SerializedScene } from "@haptic/core";
import { engineParentOf } from "@haptic/editor-kit";
import type { AssetThumbnailRequest } from "@haptic/render";
import {
  materialDependencies,
  materialInstanceDependencies,
  materializeMaterialInstances,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  normalizeMaterialInstanceDocument,
  type MaterialDocument,
  type MaterialFunctionDocument,
  type MaterialInstanceDocument,
} from "@haptic/shader-graph";
import { classIdForGraphPath } from "../services/script-compiler";
import { texturePixelSizeFromHeader, texturePixelSizesFromHeaders } from "./collect-gpu-texture-bytes";
import {
  materialAssetGuidsFromScene,
  modelAssetGuidsFromScene,
  overlayTextureGuidsFromScene,
  playSpritePayloadsFromGuids,
  spriteAssetGuidsFromScene,
} from "./play-content";
import {
  mergePrefabComponents,
  prefabComponentsFromGraph,
  previewSceneFor,
} from "./prefab-preview";

export interface AssetThumbnailInputOptions {
  asset: IndexedAsset;
  registry: Pick<AssetRegistry, "list" | "getByGuid">;
  readAssetChunk: (path: string, chunkId: string) => Promise<Uint8Array | null>;
  collectTextureBytes: (guids: readonly string[]) => Promise<Map<string, Uint8Array>>;
  shouldContinue?: () => boolean;
  pixelsPerUnit?: number;
}

function classAsset(asset: IndexedAsset): boolean {
  return asset.header.type === "Class";
}

function parentClass(asset: IndexedAsset): string {
  return asset.header.parentClass ?? "Object";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * How a Class thumbnail draws its Prefab: a SceneLayerActor Class (any depth) as its Scene Layer shows it, whatever
 * its components; any other actor Class in 2D when it draws a 2D surface and no 3D one, else from the angled pose.
 */
function classThumbnailView(sceneLayerActor: boolean, components: readonly SerializedComponent[]): "2d" | "3d" {
  if (sceneLayerActor) return "2d";
  const surfaces = new Set(components.map((component) => componentSurface(component.classId)));
  return surfaces.has("2d") && !surfaces.has("3d") ? "2d" : "3d";
}

type ThumbnailSourceOptions = Omit<AssetThumbnailInputOptions, "asset" | "pixelsPerUnit">;

/** An asset's saved document (its document chunk, else its header payload), or null once the capture stopped. */
function documentReader(options: ThumbnailSourceOptions) {
  const current = options.shouldContinue ?? (() => true);
  const readChunk = async (entry: IndexedAsset, id: string) =>
    current() ? options.readAssetChunk(entry.path, id) : null;
  const readDocument = async (entry: IndexedAsset) => {
    if (!current()) return null;
    if (!entry.header.chunks.some((chunk) => chunk.id === DOCUMENT_CHUNK_ID)) {
      return entry.header.payload;
    }
    const bytes = await readChunk(entry, DOCUMENT_CHUNK_ID);
    if (!current() || !bytes?.byteLength) return null;
    try {
      return asRecord(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      return null;
    }
  };
  return { current, readChunk, readDocument };
}

/**
 * The saved Material documents `materialGuids` name (a Material Instance as its parent chain), the functions they
 * call and the bytes of every texture they or `textureGuids` sample. Null once the capture stopped.
 */
export async function prepareThumbnailMaterialSources(
  options: ThumbnailSourceOptions,
  materialGuids: Iterable<string>,
  textureGuids: Iterable<string> = [],
) {
  const { registry } = options;
  const { current, readDocument } = documentReader(options);
  const textures = new Set(textureGuids);
  const materials = new Map<string, MaterialDocument>();
  const instances = new Map<string, MaterialInstanceDocument>();
  const functions: Record<string, MaterialFunctionDocument> = {};
  const needed: Array<{ guid: string; type: "Material" | "MaterialFunction" }> =
    [...materialGuids].map((guid) => ({ guid, type: "Material" }));
  const visited = new Set<string>();
  for (let index = 0; index < needed.length; index += 1) {
    if (!current()) return null;
    const { guid, type } = needed[index]!;
    if (visited.has(guid)) continue;
    visited.add(guid);
    const entry = registry.getByGuid(guid);
    // A material reference may name a Material Instance; it renders as its parent chain.
    const instance = type === "Material" && entry?.header.type === "MaterialInstance";
    if (!entry || (entry.header.type !== type && !instance)) continue;
    const content = await readDocument(entry);
    if (!current()) return null;
    if (!content) continue;
    if (instance) {
      const document = normalizeMaterialInstanceDocument(content);
      instances.set(guid, document);
      const dependencies = materialInstanceDependencies(document);
      for (const texture of dependencies.textures) textures.add(texture);
      if (dependencies.parent) needed.push({ guid: dependencies.parent, type: "Material" });
      continue;
    }
    const document = type === "Material"
      ? normalizeMaterialDocument(content)
      : normalizeMaterialFunctionDocument(content);
    if (type === "Material") materials.set(guid, document as MaterialDocument);
    else functions[guid] = document as MaterialFunctionDocument;
    const dependencies = materialDependencies(document);
    for (const texture of dependencies.textures) textures.add(texture);
    for (const fn of dependencies.functions) needed.push({ guid: fn, type: "MaterialFunction" });
  }
  for (const [guid, document] of materializeMaterialInstances(materials, instances)) {
    materials.set(guid, document);
  }
  if (!current()) return null;
  const textureList = [...textures];
  const textureBytes = textureList.length > 0
    ? await options.collectTextureBytes(textureList)
    : new Map<string, Uint8Array>();
  if (!current()) return null;
  return { materials, functions, textureBytes, textures: textureList };
}

/**
 * Saved, dependency-scoped capture input. No open document, gameplay graph,
 * or unrelated project payload is read while browsing an asset tile.
 */
export async function prepareAssetThumbnailInput(
  options: AssetThumbnailInputOptions,
): Promise<AssetThumbnailRequest | null> {
  const { asset, registry } = options;
  const { current, readChunk, readDocument } = documentReader(options);
  if (!current()) return null;

  let prefab: SerializedScene | undefined;
  let view: "2d" | "3d" = "3d";
  if (classAsset(asset)) {
    const byClass = new Map<string, IndexedAsset>();
    for (const entry of registry.list()) {
      if (!classAsset(entry)) continue;
      byClass.set(classIdForGraphPath(entry.path), entry);
    }
    const chain: IndexedAsset[] = [];
    const seen = new Set<string>([classIdForGraphPath(asset.path)]);
    let parent: string | null = parentClass(asset);
    let isActor = false;
    let overlay = false;
    while (parent && !seen.has(parent)) {
      if (parent === "SceneLayerActor") overlay = true;
      if (parent === "Actor") {
        isActor = true;
        break;
      }
      seen.add(parent);
      const entry = byClass.get(parent);
      if (entry) {
        chain.push(entry);
        parent = parentClass(entry);
      } else {
        parent = engineParentOf(parent) ?? null;
      }
    }
    if (!isActor) return null;
    const ancestors: Array<{ classId: string; components: SerializedComponent[] }> = [];
    // Each Class's Actor Defaults, nearest first, for the lineage's Root Scale.
    const defaultsChain: unknown[] = [];
    for (const entry of chain.reverse()) {
      const content = await readDocument(entry);
      if (!current() || !content) return null;
      defaultsChain.unshift(content.actorDefaults);
      if (Array.isArray(content.components)) {
        ancestors.push({
          classId: classIdForGraphPath(entry.path),
          components: content.components as SerializedComponent[],
        });
      }
    }
    const content = await readDocument(asset);
    if (!current() || !content) return null;
    const local = Array.isArray(content.components)
      ? content.components as SerializedComponent[]
      : ancestors.length > 0
        ? []
        : prefabComponentsFromGraph(null, overlay ? "2d" : "3d");
    // The thumbnail shows a placed copy: the lineage's Root Scale is baked in, as in every template.
    const merged = mergePrefabComponents(ancestors, local);
    const components = overlay ? merged : applyRootScaleToComponents(merged, resolveRootScale(
      [content.actorDefaults, ...defaultsChain] as Array<ActorDefaults | undefined>,
    ));
    view = classThumbnailView(overlay, components);
    // A 2D view realises in a 2D world, as the Prefab editor realises a SceneLayerActor Class.
    prefab = previewSceneFor(components, view);
  } else if (asset.header.type !== "Material") {
    return null;
  }

  const materialGuids = new Set(prefab ? materialAssetGuidsFromScene(prefab) : [asset.header.guid]);
  const textureGuids = new Set(overlayTextureGuidsFromScene(prefab));
  const modelBytes = new Map<string, Uint8Array>();
  const modelPayloads = new Map<string, ModelPayload>();
  for (const guid of modelAssetGuidsFromScene(prefab)) {
    if (!current()) return null;
    const entry = registry.getByGuid(guid);
    if (!entry || entry.header.type !== "Model") return null;
    const content = await readDocument(entry);
    if (!current()) return null;
    const payload = normalizeModelPayload(content ?? entry.header.payload);
    // A static, tiny capture does not need to generate automatic model LODs.
    modelPayloads.set(guid, { ...payload, autoLod: false });
    for (const material of modelMaterialGuids(payload)) materialGuids.add(material);
    const source = entry.header.chunks.find((chunk) => chunk.id === "source" || chunk.kind === "source");
    if (!source) return null;
    const bytes = await readChunk(entry, source.id);
    if (!current() || !bytes?.byteLength) return null;
    modelBytes.set(guid, bytes);
  }

  const spriteDocuments = new Map<string, unknown>();
  for (const guid of spriteAssetGuidsFromScene(prefab)) {
    if (!current()) return null;
    const entry = registry.getByGuid(guid);
    if (entry?.header.type !== "Sprite") continue;
    const content = await readDocument(entry);
    if (!current()) return null;
    if (content) spriteDocuments.set(guid, content);
  }
  const spritePayloads = playSpritePayloadsFromGuids(
    [...spriteDocuments.keys()],
    (guid) => spriteDocuments.get(guid) ?? null,
    (textureGuid) => texturePixelSizeFromHeader(registry.getByGuid(textureGuid)),
  );
  for (const sprite of spritePayloads.values()) {
    if (sprite.textureGuid) textureGuids.add(sprite.textureGuid);
  }

  const sources = await prepareThumbnailMaterialSources(options, materialGuids, textureGuids);
  if (!sources) return null;
  const { materials, functions, textureBytes, textures } = sources;
  if (!prefab && !materials.has(asset.header.guid)) return null;
  const assets = {
    textureBytes,
    texturePixelSizes: texturePixelSizesFromHeaders(
      textures.flatMap((guid) => {
        const entry = registry.getByGuid(guid);
        return entry ? [entry] : [];
      }),
      textures,
    ),
    modelBytes,
    modelPayloads,
    spritePayloads,
    ...(options.pixelsPerUnit ? { pixelsPerUnit: options.pixelsPerUnit } : {}),
  };
  return prefab
    ? { kind: "ActorPrefab", prefab, view, materials, functions, assets }
    : { kind: "Material", materialGuid: asset.header.guid, materials, functions, assets };
}
