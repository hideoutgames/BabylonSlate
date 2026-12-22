import type { CollisionTriangleMesh, SerializedScene, SerializedSceneLayer, Text2DLayoutFonts } from "@haptic/core";
import type { ScriptBundleEntry } from "@haptic/bridge";
import type { AreaEmissionPixels, AudioPayload, ModelPayload } from "@haptic/assets";
import type { GameAssetIndexEntry, GameManifest } from "./types";

/**
 * Prepared sources shared by Play, Preview Build, and the standalone player. A published payload
 * (`payloads`, `decodedPayloads`) is never edited in place: a host that reloads an asset publishes
 * new objects. `packedContentFromGame` keeps each payload's normalized documents by its identity.
 */
export type GameSourceContent = {
  decodedPayloads?: ReadonlyMap<string, unknown>;
  /** Cooked Complex Collision meshes; omitted means "cook the scanned Models from `modelBytes`". */
  complexMeshes?: ReadonlyMap<string, CollisionTriangleMesh>;
  manifest: GameManifest;
  scripts: ScriptBundleEntry[];
  scenes: Map<string, SerializedScene>;
  sceneLayers: Map<string, SerializedSceneLayer>;
  /** Raw bytes, or an installed Blob that owns them (the exported player installs Textures, Models and MSDF atlases as it loads them). */
  textureBytes: Map<string, Uint8Array | Blob>;
  areaEmissions: Map<string, AreaEmissionPixels>;
  /** Each Model's GLB source, raw or installed (see `textureBytes`). */
  modelBytes: Map<string, Uint8Array | Blob>;
  modelPayloads: Map<string, ModelPayload>;
  fontBytes: Map<string, Uint8Array>;
  fontFacetypeBytes: Map<string, Uint8Array>;
  fontMsdfJson: Map<string, Uint8Array>;
  fontMsdfPng: Map<string, Uint8Array | Blob>;
  fontFamilies: Map<string, string>;
  audioBytes: Map<string, Uint8Array>;
  audioPayloads: Map<string, AudioPayload>;
  payloads: Map<string, Uint8Array>;
  navmeshBytes: Map<string, Uint8Array>;
  audioReverbBytes: Map<string, Uint8Array>;
  /** Binary Landscape (`HPLD`) and Foliage (`HPFG`) component chunks keyed by `<ownerGuid>:<chunkId>`. */
  componentChunks?: Map<string, Uint8Array>;
  /**
   * 2D Text layout fonts the host measured from these sources' Fonts once they loaded (`measureText2DLayoutFonts`), one
   * per measurement: the game worker lays Scene Layer text out from their union (`loadText2DLayoutFonts`).
   */
  text2dLayoutFonts?: Map<string, Text2DLayoutFonts>;
};

type CatalogRow = { entry: GameAssetIndexEntry; order: number };
/** Each catalog's rows by guid: every sound a game plays asks for a few of them. A catalog array is never edited in place. */
const catalogRows = new WeakMap<GameManifest["assets"], ReadonlyMap<string, CatalogRow>>();

function rowsOf({ assets }: GameManifest): ReadonlyMap<string, CatalogRow> {
  let rows = catalogRows.get(assets);
  if (!rows) catalogRows.set(assets, rows = new Map(assets.map((entry, order) => [entry.guid, { entry, order }])));
  return rows;
}

/** Required edges only; deferred references stay in the catalog for later use. */
export function requiredGameAssets(manifest: GameManifest, roots: readonly string[]): Set<string> {
  const rows = rowsOf(manifest);
  const result = new Set<string>();
  const visit = (guid: string) => {
    if (result.has(guid)) return;
    result.add(guid);
    for (const dependency of rows.get(guid)?.entry.requiredDependencies ?? []) visit(dependency);
  };
  for (const root of roots) visit(root);
  return result;
}

/**
 * Snapshot the sources of `ids`, including sidecars keyed by their owner, with
 * a catalog of only those entries.
 */
export function gameSourceSubset(game: GameSourceContent, ids: ReadonlySet<string>): GameSourceContent {
  const rows = rowsOf(game.manifest);
  const keys = new Set(ids);
  for (const id of ids) {
    // Prefixed sidecars (`navmesh:<scene>`, `landscape:<scene>:<chunkId>`) are keyed by their owner.
    const owner = rows.get(id)?.entry.ownerGuid || (id.includes(":") ? id.slice(id.indexOf(":") + 1) : undefined);
    if (owner) keys.add(owner);
  }
  // In catalog order.
  const assets = [...keys].flatMap(key => rows.get(key) ?? []).sort((a, b) => a.order - b.order).map(row => row.entry);
  const select = <T>(map: ReadonlyMap<string, T>): Map<string, T> => {
    const selected = new Map<string, T>();
    for (const key of keys) if (map.has(key)) selected.set(key, map.get(key)!);
    return selected;
  };
  // Unpacked clips are keyed `assetGuid:chunkId` beside the default clip's plain guid.
  const audioBytes = new Map([...game.audioBytes].filter(([key]) => {
    const colon = key.indexOf(":");
    return keys.has(key) || (colon > 0 && keys.has(key.slice(0, colon)));
  }));
  // Binary landscape chunks are keyed `<ownerGuid>:<chunkId>`.
  const componentChunks = game.componentChunks
    ? new Map([...game.componentChunks].filter(([key]) => {
        const colon = key.indexOf(":");
        return keys.has(key) || (colon > 0 && keys.has(key.slice(0, colon)));
      }))
    : undefined;
  return {
    ...game,
    manifest: { ...game.manifest, assets },
    scripts: game.scripts.filter(script => keys.has(script.assetGuid)),
    ...(game.decodedPayloads ? { decodedPayloads: select(game.decodedPayloads) } : {}),
    ...(game.complexMeshes ? { complexMeshes: select(game.complexMeshes) } : {}),
    scenes: select(game.scenes), sceneLayers: select(game.sceneLayers),
    textureBytes: select(game.textureBytes), areaEmissions: select(game.areaEmissions),
    modelBytes: select(game.modelBytes), modelPayloads: select(game.modelPayloads),
    fontBytes: select(game.fontBytes), fontFamilies: select(game.fontFamilies),
    fontFacetypeBytes: select(game.fontFacetypeBytes), fontMsdfJson: select(game.fontMsdfJson), fontMsdfPng: select(game.fontMsdfPng),
    audioBytes, audioPayloads: select(game.audioPayloads),
    payloads: select(game.payloads), navmeshBytes: select(game.navmeshBytes), audioReverbBytes: select(game.audioReverbBytes),
    ...(componentChunks ? { componentChunks } : {}),
  };
}
