import type { EditorTextureLod, IndexedAsset, AreaEmissionPixels, ModelPayload, SpritePayload, TilemapPayload, TilesetPayload } from "@haptic/assets";
import { sceneComponentAssets } from "@haptic/assets";
import { isClassAssetType, type RenderTargetPayload, type RenderTargetTexturePayload, type SerializedScene, type WaterDefinition } from "@haptic/core";
import type { FontAssetEntry } from "@haptic/render";
import type { MaterialDocument, MaterialFunctionDocument } from "@haptic/shader-graph";
import type { DocumentContextValue } from "../context/document-context-types";
import {
  environmentTextureGuidsFromScenes,
  materialInstanceTextureGuidsFromScenes,
  modelSlotMaterialGuidsFromPayloads,
  postProcessTextureGuidsFromScenes,
  textureGuidsFromPlayPayloads,
} from "./play-content";
import { fontGuidsForSceneRepresentation, fontMsdfMapsFromPairs } from "./play-fonts";
import { sceneViewportRequiredAssets } from "./scene-viewport-assets";

/** The document actions a viewport's assets are read with. */
export type ViewportAssetCollectors = Pick<
  DocumentContextValue,
  | "collectEditorSpritePayloads"
  | "collectEditorWaterContent"
  | "collectEditorRenderTargets"
  | "collectEditorTilemapContent"
  | "collectEditorTextureBytes"
  | "collectEditorTexturePixelSizes"
  | "collectEditorFontFacetypeBytes"
  | "collectEditorAreaEmissions"
  | "collectEditorFontMsdfPair"
  | "collectEditorFontFaceEntries"
  | "collectEditorFontCssStacks"
  | "collectEditorModelBytes"
  | "collectEditorModelPayloads"
  | "collectEditorMaterialLibrary"
  | "getOpenDocuments"
>;

/** `ViewportAssets` as the engine installs them (`setMeshAssets`), with the project's font stacks. */
export function viewportMeshAssets(assets: ViewportAssets, fontCss: ReturnType<DocumentContextValue["collectEditorFontCssStacks"]>) {
  return {
    spritePayloads: assets.sprites,
    tilemaps: assets.tileContent.tilemaps,
    waters: assets.waters,
    ...assets.renderTargetAssets,
    tilesets: assets.tileContent.tilesets,
    textureBytes: assets.textureBytes,
    texturePixelSizes: assets.texturePixelSizes,
    fontFacetypeBytes: assets.fontFacetypeBytes,
    areaEmissions: assets.areaEmissions,
    fontMsdfJson: assets.msdf.json,
    fontMsdfPng: assets.msdf.png,
    fontDefaultGuid: fontCss.fontDefaultGuid,
    fontCssStack: fontCss.fontCssStack,
    fontCssStackByGuid: fontCss.fontCssStackByGuid,
    fontPixelSize: fontCss.fontPixelSize,
    fontPixelSizeByGuid: fontCss.fontPixelSizeByGuid,
    modelBytes: assets.modelBytes,
    modelPayloads: assets.modelPayloads,
  };
}

/** What a viewport installs to draw a scene, before its fonts' CSS stacks. */
export interface ViewportAssets {
  sprites: Map<string, SpritePayload>;
  tileContent: {
    tilemaps: Map<string, TilemapPayload>;
    tilesets: Map<string, TilesetPayload>;
  };
  waters: Map<string, WaterDefinition>;
  renderTargetAssets: {
    renderTargets: Map<string, RenderTargetPayload>;
    renderTargetTextures: Map<string, RenderTargetTexturePayload>;
  };
  modelBytes: Map<string, Uint8Array>;
  modelPayloads: Map<string, ModelPayload>;
  materials: {
    documents: Map<string, MaterialDocument>;
    functions: Map<string, MaterialFunctionDocument>;
    textureGuids: string[];
  };
  textureBytes: Map<string, Uint8Array>;
  texturePixelSizes: Map<string, { width: number; height: number }>;
  fontFacetypeBytes: Map<string, Uint8Array>;
  areaEmissions: Map<string, AreaEmissionPixels>;
  msdf: {
    json: Map<string, Uint8Array>;
    png: Map<string, Uint8Array>;
  };
  fontFaceEntries: FontAssetEntry[];
}

export interface ViewportAssetOptions {
  collectors: ViewportAssetCollectors;
  /** Every asset of the project, as the registry lists them. */
  catalog: readonly IndexedAsset[];
  defaultFontGuid?: string | null;
  /** Assets the view's rendering settings name (a Color Grading LUT). Their Textures keep their source pixels. */
  effectsAssetGuids?: readonly string[];
  /** Editor Texture LOD; the stored Engine Settings when absent. */
  editorLod?: EditorTextureLod;
  /** Stops the collection between its steps. */
  signal?: AbortSignal;
}

/** Work started now and awaited later: a failure waits for its `await` instead of being reported as unhandled. */
function started<T>(work: Promise<T>): Promise<T> {
  work.catch(() => undefined);
  return work;
}

/**
 * Reads the assets a viewport needs to draw `scene`: those its components, settings and rendering effects name and what
 * those need in turn, an open tab's unsaved content included (`sceneViewportRequiredAssets`), and no other asset of the
 * project.
 *
 * Independent collectors read at once. When no open Model or Water tab can introduce unindexed references, Materials
 * and Textures start immediately from the transitive header closure instead of waiting behind a 3-deep waterfall. The
 * Scene viewport's loading time depends on this order.
 */
export async function collectViewportAssets(scene: SerializedScene, options: ViewportAssetOptions): Promise<ViewportAssets> {
  const { collectors, catalog, defaultFontGuid, effectsAssetGuids = [], editorLod, signal } = options;
  const fontSources = catalog.map((asset) => ({ guid: asset.header.guid, path: asset.path, type: asset.header.type, payload: asset.header.payload }));
  const bitmapFonts = new Set(fontGuidsForSceneRepresentation([scene], fontSources, "source", defaultFontGuid));
  const preserveSourceGuids = effectsAssetGuids.length > 0 ? new Set(effectsAssetGuids) : undefined;
  const openDocuments = collectors.getOpenDocuments();
  const required = sceneViewportRequiredAssets(scene, catalog, [
    ...effectsAssetGuids,
    ...bitmapFonts,
    ...fontGuidsForSceneRepresentation([scene], fontSources, "msdf", defaultFontGuid),
  ], openDocuments);
  const hasOpenModelOrWater = openDocuments.some((doc) => doc.ref.kind === "model" || doc.ref.kind === "water");
  const named = sceneComponentAssets(scene);
  // The Textures the scene itself names as pictures, in two lists: the Materials' Textures are read between them.
  const settingsTextures = [
    ...environmentTextureGuidsFromScenes([scene]),
    ...postProcessTextureGuidsFromScenes([scene]),
    // A component's own Material Instance values (a Mesh's or a Decal's) may sample other Textures.
    ...materialInstanceTextureGuidsFromScenes([scene]),
  ];
  const componentTextures = [...named.get("SkyboxFace") ?? [], ...named.get("Texture") ?? [], ...effectsAssetGuids];
  const { materials: requiredMaterialGuids, textures: prefetchedTextureGuids } = requiredMaterialsAndTextures(
    required, catalog, [...settingsTextures, ...componentTextures], named.get("AreaEmission") ?? []);
  const readTextures = (guids: readonly string[]) =>
    collectors.collectEditorTextureBytes(new Map(), new Map(), guids, undefined, false, editorLod, preserveSourceGuids);

  const spritesWork = started(collectors.collectEditorSpritePayloads(scene));
  const tileContentWork = started(collectors.collectEditorTilemapContent(scene));
  const watersWork = started(collectors.collectEditorWaterContent(required));
  const renderTargetsWork = started(collectors.collectEditorRenderTargets(required));
  const modelBytesWork = started(collectors.collectEditorModelBytes(scene, [], required));
  const modelPayloadsWork = started(collectors.collectEditorModelPayloads(scene));
  const materialsWork = started(
    !hasOpenModelOrWater
      ? collectors.collectEditorMaterialLibrary(scene, [], requiredMaterialGuids)
      : Promise.all([modelPayloadsWork, watersWork]).then(([payloads, waterContent]) => collectors.collectEditorMaterialLibrary(
          scene,
          [],
          [...modelSlotMaterialGuidsFromPayloads(payloads), ...[...waterContent.values()].flatMap((water) => water.materialGuid ? [water.materialGuid] : [])],
        )),
  );
  const prefetchedTexturesWork = prefetchedTextureGuids.length > 0 ? started(readTextures(prefetchedTextureGuids)) : null;
  const texturesWork = started(Promise.all([spritesWork, tileContentWork, materialsWork]).then(async ([spritePayloads, tiles, materialLibrary]) => {
    const extraTextureGuids = [...settingsTextures, ...materialLibrary.textureGuids, ...componentTextures];
    const pixelSizes = () => collectors.collectEditorTexturePixelSizes(spritePayloads, tiles.tilesets, extraTextureGuids);
    if (!prefetchedTexturesWork) {
      const bytes = await collectors.collectEditorTextureBytes(spritePayloads, tiles.tilesets, extraTextureGuids, undefined, false, editorLod, preserveSourceGuids);
      return { bytes, pixelSizes: pixelSizes() };
    }
    const prefetched = await prefetchedTexturesWork;
    const wanted = new Set<string>([...textureGuidsFromPlayPayloads(spritePayloads, tiles.tilesets), ...extraTextureGuids]);
    const bytes = new Map([...prefetched].filter(([guid]) => wanted.has(guid)));
    const prefetchedSet = new Set(prefetchedTextureGuids);
    const missing = [...wanted].filter((guid) => guid && !prefetchedSet.has(guid));
    if (missing.length > 0) for (const [guid, data] of await readTextures(missing)) bytes.set(guid, data);
    return { bytes, pixelSizes: pixelSizes() };
  }));
  const fontFacetypeWork = started(collectors.collectEditorFontFacetypeBytes(scene));
  const areaEmissionsWork = started(collectors.collectEditorAreaEmissions([scene]));
  const msdfWork = started(collectors.collectEditorFontMsdfPair(scene));
  const fontFaceEntriesWork = started(collectors.collectEditorFontFaceEntries(bitmapFonts));
  /** The first failure in this order is the one reported. */
  const step = async <T>(work: Promise<T>): Promise<T> => {
    const result = await work;
    signal?.throwIfAborted();
    return result;
  };
  const sprites = await step(spritesWork);
  const tileContent = await step(tileContentWork);
  const waters = await step(watersWork);
  const renderTargetAssets = await step(renderTargetsWork);
  const modelBytes = await step(modelBytesWork);
  const modelPayloads = await step(modelPayloadsWork);
  const materials = await step(materialsWork);
  const { bytes: textureBytes, pixelSizes: texturePixelSizes } = await step(texturesWork);
  const fontFacetypeBytes = await step(fontFacetypeWork);
  const areaEmissions = await step(areaEmissionsWork);
  const msdf = fontMsdfMapsFromPairs(await step(msdfWork));
  const fontFaceEntries = await step(fontFaceEntriesWork);
  return {
    sprites, tileContent, waters, renderTargetAssets, modelBytes, modelPayloads, materials, textureBytes, texturePixelSizes,
    fontFacetypeBytes, areaEmissions, msdf, fontFaceEntries,
  };
}

/**
 * The Materials and Textures of the closure `required` to read ahead. A Texture that only a Class's graph or an area
 * light's emission names is left out: the view does not draw a graph's assets, and `collectEditorAreaEmissions` reads an
 * emission's prepared pixels. `pictures` are the Textures the scene names to draw. A Texture left out that a Material
 * turns out to sample is read after the Materials, as any other.
 */
function requiredMaterialsAndTextures(
  required: ReadonlySet<string>, catalog: readonly IndexedAsset[], pictures: readonly string[], emissions: Iterable<string>,
): { materials: string[]; textures: string[] } {
  const typeOf = new Map(catalog.map((asset) => [asset.header.guid, asset.header.type]));
  const drawn = new Set(pictures);
  const undrawn = new Set(emissions);
  for (const { header } of catalog) {
    if (required.has(header.guid)) for (const guid of header.requiredDependencies) (isClassAssetType(header.type) ? undrawn : drawn).add(guid);
  }
  const materials: string[] = [];
  const textures: string[] = [];
  for (const guid of required) {
    const type = typeOf.get(guid);
    if (type === "Material" || type === "MaterialInstance") materials.push(guid);
    else if (type === "Texture" && (drawn.has(guid) || !undrawn.has(guid))) textures.push(guid);
  }
  return { materials, textures };
}
