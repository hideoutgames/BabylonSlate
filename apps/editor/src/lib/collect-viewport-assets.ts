import type { EditorTextureLod, IndexedAsset, AreaEmissionPixels, ModelPayload, SpritePayload, TilemapPayload, TilesetPayload } from "@haptic/assets";
import { sceneComponentAssetGuids } from "@haptic/assets";
import type { RenderTargetPayload, RenderTargetTexturePayload, SerializedScene, WaterDefinition } from "@haptic/core";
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
  | "collectPlaySpritePayloads"
  | "collectPlayWaterContent"
  | "collectPlayRenderTargets"
  | "collectPlayTilemapContent"
  | "collectPlayTextureBytes"
  | "collectPlayTexturePixelSizes"
  | "collectPlayFontFacetypeBytes"
  | "collectPlayAreaEmissions"
  | "collectPlayFontMsdfPair"
  | "collectPlayFontFaceEntries"
  | "collectPlayFontCssStacks"
  | "collectPlayModelBytes"
  | "collectPlayModelPayloads"
  | "collectPlayMaterialLibrary"
  | "getOpenDocuments"
>;

/** `ViewportAssets` as the engine installs them (`setMeshAssets`), with the project's font stacks. */
export function viewportMeshAssets(assets: ViewportAssets, fontCss: ReturnType<DocumentContextValue["collectPlayFontCssStacks"]>) {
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
  /** Also read what an open tab's unsaved content names, before it is saved. */
  followUnsavedReferences?: boolean;
  /** Read only Models, Materials and the Textures those and the 2D quads draw with; everything else comes back empty. */
  surfacesOnly?: boolean;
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
 * those need in turn (`sceneViewportRequiredAssets`), and no other asset of the project.
 *
 * Independent collectors read at once. When no open Model or Water tab can introduce unindexed references, Materials
 * and Textures start immediately from the transitive header closure instead of waiting behind a 3-deep waterfall. The
 * Scene viewport's loading time depends on this order.
 */
export async function collectViewportAssets(scene: SerializedScene, options: ViewportAssetOptions): Promise<ViewportAssets> {
  const { collectors, catalog, defaultFontGuid, effectsAssetGuids = [], editorLod, surfacesOnly = false, signal } = options;
  const fontSources = catalog.map((asset) => ({ guid: asset.header.guid, path: asset.path, type: asset.header.type, payload: asset.header.payload }));
  const bitmapFonts = new Set(fontGuidsForSceneRepresentation([scene], fontSources, "source", defaultFontGuid));
  const preserveSourceGuids = effectsAssetGuids.length > 0 ? new Set(effectsAssetGuids) : undefined;
  const openDocuments = collectors.getOpenDocuments();
  const required = sceneViewportRequiredAssets(scene, catalog, [
    ...effectsAssetGuids,
    ...bitmapFonts,
    ...fontGuidsForSceneRepresentation([scene], fontSources, "msdf", defaultFontGuid),
  ], options.followUnsavedReferences ? openDocuments : []);
  const hasOpenModelOrWater = openDocuments.some((doc) => doc.ref.kind === "model" || doc.ref.kind === "water");
  const { materials: requiredMaterialGuids, textures: prefetchedTextureGuids } = requiredMaterialsAndTextures(required, catalog);
  const readTextures = (guids: readonly string[]) =>
    collectors.collectPlayTextureBytes(new Map(), new Map(), guids, undefined, false, editorLod, preserveSourceGuids);

  /** Work `surfacesOnly` leaves out. */
  const other = <T>(empty: T, read: () => Promise<T>): Promise<T> => surfacesOnly ? Promise.resolve(empty) : started(read());

  const spritesWork = other<ViewportAssets["sprites"]>(new Map(), () => collectors.collectPlaySpritePayloads(scene));
  const tileContentWork = other<ViewportAssets["tileContent"]>({ tilemaps: new Map(), tilesets: new Map() }, () => collectors.collectPlayTilemapContent(scene));
  const watersWork = other<ViewportAssets["waters"]>(new Map(), () => collectors.collectPlayWaterContent(required));
  const renderTargetsWork = other<ViewportAssets["renderTargetAssets"]>({ renderTargets: new Map(), renderTargetTextures: new Map() }, () => collectors.collectPlayRenderTargets(required));
  const modelBytesWork = started(collectors.collectPlayModelBytes(scene, [], required));
  const modelPayloadsWork = started(collectors.collectPlayModelPayloads(scene));
  const materialsWork = started(
    !hasOpenModelOrWater
      ? collectors.collectPlayMaterialLibrary(scene, [], requiredMaterialGuids)
      : Promise.all([modelPayloadsWork, watersWork]).then(([payloads, waterContent]) => collectors.collectPlayMaterialLibrary(
          scene,
          [],
          [...modelSlotMaterialGuidsFromPayloads(payloads), ...[...waterContent.values()].flatMap((water) => water.materialGuid ? [water.materialGuid] : [])],
        )),
  );
  const prefetchedTexturesWork = prefetchedTextureGuids.length > 0 ? started(readTextures(prefetchedTextureGuids)) : null;
  const texturesWork = started(Promise.all([spritesWork, tileContentWork, materialsWork]).then(async ([spritePayloads, tiles, materialLibrary]) => {
    const extraTextureGuids = surfacesOnly ? [...materialLibrary.textureGuids, ...sceneComponentAssetGuids(scene, "Texture")] : [
      ...environmentTextureGuidsFromScenes([scene]),
      ...postProcessTextureGuidsFromScenes([scene]),
      // A component's own Material Instance values (a Mesh's or a Decal's) may sample other Textures.
      ...materialInstanceTextureGuidsFromScenes([scene]),
      ...materialLibrary.textureGuids,
      ...sceneComponentAssetGuids(scene, "SkyboxFace"),
      ...sceneComponentAssetGuids(scene, "Texture"),
      ...effectsAssetGuids,
    ];
    const pixelSizes = () => collectors.collectPlayTexturePixelSizes(spritePayloads, tiles.tilesets, extraTextureGuids);
    if (!prefetchedTexturesWork) {
      const bytes = await collectors.collectPlayTextureBytes(spritePayloads, tiles.tilesets, extraTextureGuids, undefined, false, editorLod, preserveSourceGuids);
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
  const fontFacetypeWork = other<ViewportAssets["fontFacetypeBytes"]>(new Map(), () => collectors.collectPlayFontFacetypeBytes(scene));
  const areaEmissionsWork = other<ViewportAssets["areaEmissions"]>(new Map(), () => collectors.collectPlayAreaEmissions([scene]));
  const msdfWork = other<Awaited<ReturnType<ViewportAssetCollectors["collectPlayFontMsdfPair"]>>>(new Map(), () => collectors.collectPlayFontMsdfPair(scene));
  const fontFaceEntriesWork = other<ViewportAssets["fontFaceEntries"]>([], () => collectors.collectPlayFontFaceEntries(bitmapFonts));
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

function requiredMaterialsAndTextures(required: ReadonlySet<string>, catalog: readonly IndexedAsset[]): { materials: string[]; textures: string[] } {
  const typeOf = new Map(catalog.map((asset) => [asset.header.guid, asset.header.type]));
  const materials: string[] = [];
  const textures: string[] = [];
  for (const guid of required) {
    const type = typeOf.get(guid);
    if (type === "Material" || type === "MaterialInstance") materials.push(guid);
    else if (type === "Texture") textures.push(guid);
  }
  return { materials, textures };
}
