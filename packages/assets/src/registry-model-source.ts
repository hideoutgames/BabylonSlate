import { ENGINE_VERSION } from "@haptic/core";
import { normalizeAnimationPayload } from "./animation-payload";
import { AREA_EMISSION_CHUNK_KIND } from "./area-emission";
import { collectAssetDependencyMetadata } from "./asset-dependencies";
import { DOCUMENT_CHUNK_ID } from "./asset-document";
import { sha256Hex, stableStringify } from "./bytes";
import { encodeHasset, isCarriedChunk, readHassetHeader, type EncodableChunk, type HassetHeader } from "./hasset";
import { applyImportGuidRemap, remapImportResultGuids, type ImportOptions, type ImportResult } from "./importers";
import { normalizeModelPayload, type ModelMaterialSlot, type ModelPayload } from "./model-payload";
import { modelPartKey, MODEL_SOURCE_META, pathInRoot, storedModelSource, type ModelSourceEntry, type ModelSourceFile } from "./model-source-file";
import { createImportLinks, dependencyClasses, importedHeaderSplit, importSkeletons, maybeWriteThumbnail, writeImportResults } from "./registry-import";
import { parentPath } from "./registry-paths";
import { maybeEnqueueTextureEncode } from "./registry-texture-encoding";
import { readForRewrite } from "./registry-texture-rewrite";
import type { AssetImportControl, IndexedAsset, RegistryHost } from "./registry-types";
import { normalizeSkeletonPayload } from "./skeleton-payload";
import { IMPORTED_COLLISION_CHUNK_ID } from "./imported-collision";
import { scaledSimpleCollider } from "./simple-collision";
import { shouldCompressTexture } from "./texture-compression";

export interface FollowModelFileOptions extends AssetImportControl {
  /** Import Scale of a Model made here; one that is updated keeps its own. */
  modelImportScale?: number;
  /** The project's Nearest Texture Filtering (`ImportOptions.nearestTextures`). */
  nearestTextures?: boolean;
}

export interface FollowedModelFile {
  model: IndexedAsset;
  /** The assets that hold something else now, the Model last. Empty for a file imported for the first time. */
  updated: IndexedAsset[];
  created: IndexedAsset[];
}

const textDecoder = new TextDecoder();

/** Texture payload fields that describe an encode of the pixels, which new pixels make void. */
const ENCODE_FIELDS = ["compressionState", "ktx2ChunkId", "encodeError", "encodeWallMs", "ktx2Width", "ktx2Height", "ktx2BlockAlign", "ktx2Sha256"] as const;

/** Written before what refers to them, and the Model last: with it the file counts as taken over. */
const WRITE_ORDER = ["Texture", "Skeleton", "Animation", "Material"] as const;

const documentDigest = (header: HassetHeader): string | undefined => header.chunks.find((chunk) => chunk.id === DOCUMENT_CHUNK_ID)?.sha256;

/**
 * Of the Simple Collision in the file's own units, so that another Import Scale is no edit of it. To nine digits:
 * scaling it there and back is not exact. Without the ids, which each making of the same shapes gives anew.
 */
function collisionDigest({ simpleColliders, importScale }: ModelPayload): Promise<string> {
  const inFile = simpleColliders.map((collider) => ({ ...scaledSimpleCollider(collider, 1 / importScale), id: "" }));
  const rounded = JSON.parse(JSON.stringify(inFile), (_key, value: unknown) => typeof value === "number" ? Number(value.toPrecision(9)) : value) as unknown;
  return sha256Hex(new TextEncoder().encode(stableStringify(rounded)));
}

/** See `AssetRegistry.followModelFile`. */
export async function followModelFile(
  host: RegistryHost,
  file: Pick<ModelSourceEntry, "rootId" | "path">,
  modelGuid: string | null,
  bytes: Uint8Array,
  options: FollowModelFileOptions = {},
): Promise<FollowedModelFile | null> {
  const { signal } = options;
  const root = host.getRootOrThrow(file.rootId);
  host.assertWritable(root);
  const path = pathInRoot(root, file.path), fileName = path.slice(path.lastIndexOf("/") + 1);
  const version = { path, size: bytes.byteLength, sha256: await sha256Hex(bytes) };
  const model = modelGuid === null ? null : host.byGuid.get(modelGuid);
  if (modelGuid !== null && (!model || model.placeholder)) throw new Error("The Model that follows this file is no longer in the project.");
  const known = model ? storedModelSource(model.header) : null;
  if (model && known?.sha256 === version.sha256) {
    // The same version, at another place when its folder moved.
    if (known.path !== path) await rewriteAsset(host, model.header.guid, ({ payload }) => ({ payload, source: { ...known, path } }));
    return null;
  }

  const stored = model ? normalizeModelPayload(await storedDocument(host, model)) : null;
  const importOptions: ImportOptions = {
    fileName,
    existingGuids: new Set(host.byGuid.keys()),
    // Of two that fit as well, the rig stays on the one it has.
    skeletons: [...importSkeletons(host, file.rootId)].sort((a, b) => Number(b.guid === stored?.skeletonGuid) - Number(a.guid === stored?.skeletonGuid)),
    modelImportScale: stored?.importScale ?? options.modelImportScale,
    nearestTextures: options.nearestTextures,
    signal,
    onProgress: options.onProgress,
  };
  const imported = remapImportResultGuids(await host.runImport(fileName, bytes, importOptions), importOptions.existingGuids);
  signal?.throwIfAborted();
  const replaces = model && stored ? replacedAssets(host, model, stored, known, imported) : new Map<ImportResult, IndexedAsset>();
  // Pairs of a result, which names the assets of the project now, and the asset it replaces.
  const results = applyImportGuidRemap(imported, new Map([...replaces].map(([result, asset]) => [result.guid, asset.header.guid])))
    .map((result, index) => ({ result, asset: replaces.get(imported[index]!) }));
  const newest = results.find(({ result }) => result.type === "Model")!.result;
  const report = () => { for (const notice of newest.notices ?? []) options.onNotice?.(notice); };
  const digestOf = (result: ImportResult) => known?.parts[modelPartKey(result.type, result.name)]?.imported;

  // What changes is known before anything is written, so a teammate's lock on one of the files leaves all of them alone.
  const changes = new Map<ImportResult, () => Promise<IndexedAsset | null>>();
  for (const { result, asset } of results) {
    const change = asset && result !== newest ? await partChange(host, asset, result, digestOf(result)) : null;
    if (!change) continue;
    host.assertAssetWritable(asset!);
    changes.set(result, change);
  }
  if (model) host.assertAssetWritable(model);

  return host.withOperation(async () => {
    const folder = model ? pathInRoot(host.getRootOrThrow(model.rootId), parentPath(model.path)) : parentPath(path);
    const { created } = await writeImportResults(host, model?.rootId ?? file.rootId, folder, fileName,
      results.flatMap(({ result, asset }) => asset ? [] : [result]), { links: createImportLinks([]), signal });
    try {
      const updated: IndexedAsset[] = [];
      // A part that this version leaves out stays known while its asset is there, for a later version that has it again.
      const parts = Object.fromEntries(Object.entries(known?.parts ?? {}).filter(([, part]) => host.byGuid.has(part.guid)));
      const note = (result: ImportResult, asset: IndexedAsset, imported?: string) => {
        parts[modelPartKey(result.type, result.name)] = { guid: asset.header.guid, ...(imported ? { imported } : {}) };
      };
      for (const type of WRITE_ORDER) {
        for (const { result, asset } of results) {
          if (!asset || result.type !== type) continue;
          const written = await changes.get(result)?.();
          if (written) updated.push(written);
          note(result, asset, written && type === "Material" ? documentDigest(written.header) : digestOf(result));
        }
      }
      for (const { result, asset } of created) if (result.type !== "Model") note(result, asset, result.type === "Material" ? documentDigest(asset.header) : undefined);

      const fresh = normalizeModelPayload(newest.payload), collision = await collisionDigest(fresh);
      if (!model || !stored) {
        const made = created.find(({ result }) => result.type === "Model")!.asset;
        const linked = (await rewriteAsset(host, made.header.guid, ({ payload }) => ({ payload, source: { ...version, collision, parts } })))!;
        report();
        return { model: linked, updated: [], created: created.map(({ asset }) => asset === made ? linked : asset) };
      }
      let keepsCollision = false;
      const linked = (await rewriteAsset(host, model.header.guid, async ({ payload, chunks }) => {
        const current = normalizeModelPayload(payload);
        keepsCollision = known?.collision !== undefined && known.collision !== await collisionDigest(current);
        chunks.delete(IMPORTED_COLLISION_CHUNK_ID);
        for (const chunk of newest.chunks) chunks.set(chunk.id, chunk);
        return {
          payload: { ...updatedModelPayload(current, fresh, keepsCollision) },
          dependencies: results.flatMap(({ result }) => result.type === "Animation" ? [result.guid] : []),
          // Of this version's own, kept or not: once the Model has them again, it goes on following the file.
          source: { ...version, collision, parts },
        };
      }))!;
      report();
      if (keepsCollision && known?.collision !== collision) {
        options.onNotice?.({ message: `The collision of Model "${linked.header.name}" was edited and stays as it is. To take the file's, open the Model and choose Regenerate under Colliders.` });
      }
      return { model: linked, updated: [...updated, linked], created: created.map(({ asset }) => asset) };
    } catch (error) {
      // The Model does not name them yet, and the next try makes them again.
      for (const { asset } of [...created].reverse()) {
        try { await host.deleteAsset(asset.header.guid); } catch { /* Already gone or unwritable; the update still fails. */ }
      }
      throw error;
    }
  });
}

/** The assets that an earlier version of the file became, by the results that replace them. */
function replacedAssets(
  host: RegistryHost,
  model: IndexedAsset,
  stored: ModelPayload,
  known: ModelSourceFile | null,
  results: readonly ImportResult[],
): Map<ImportResult, IndexedAsset> {
  const replaces = new Map<ImportResult, IndexedAsset>();
  // A Model imported by hand before knows no parts: those beside it with the names its import gave them are.
  const beside = known ? [] : host.list().filter((asset) => !asset.placeholder && parentPath(asset.path) === parentPath(model.path));
  for (const result of results) {
    if (result.attachToGuid) continue;
    if (result.type === "Model") {
      replaces.set(result, model);
      continue;
    }
    const part = known?.parts[modelPartKey(result.type, result.name)];
    const asset = part ? host.byGuid.get(part.guid) : beside.find(({ header }) => header.type === result.type && header.name === result.name);
    if (!asset || asset.placeholder || asset.header.type !== result.type) continue;
    // Other Models move by a shared Skeleton: a rig that does not fit it any more gets its own.
    if (result.type === "Skeleton" && (asset.header.guid !== stored.skeletonGuid || isSharedSkeleton(host, asset.header.guid, model))) continue;
    if (result.type === "Animation" && asset.header.payload.modelGuid !== model.header.guid) continue;
    replaces.set(result, asset);
  }
  return replaces;
}

const isSharedSkeleton = (host: RegistryHost, guid: string, model: IndexedAsset): boolean =>
  host.list().some((asset) => asset.header.type === "Model" && asset !== model && asset.header.payload.skeletonGuid === guid);

/**
 * Writes what the newer version of its file holds into an asset, and keeps what people set on it. Null when nothing is
 * new, which is asked again of what is stored when the write's turn comes: an edit saved until then stays too.
 */
async function partChange(host: RegistryHost, asset: IndexedAsset, result: ImportResult, importedDigest: string | undefined): Promise<(() => Promise<IndexedAsset | null>) | null> {
  const { guid } = asset.header;
  if (result.type === "Texture") return textureChange(host, asset, result);
  if (result.type === "Material") {
    // One that was edited here keeps its graph; its Textures are updated all the same.
    const edited = (header: HassetHeader) => importedDigest === undefined || documentDigest(header) !== importedDigest;
    if (edited(asset.header)) return null;
    if (await sha256Hex(importedHeaderSplit(result.type, result.payload)!.document.data) === importedDigest) return null;
    return () => rewriteAsset(host, guid, ({ header }) => edited(header) ? null : { payload: result.payload, dependencies: result.dependencies });
  }
  const change = (document: Record<string, unknown>): AssetRewrite | null => {
    let stored: object, next: object;
    if (result.type === "Animation") {
      const old = normalizeAnimationPayload(document), { clipDurationMs, durationMs, skeletonGuid } = normalizeAnimationPayload(result.payload);
      // A Duration that somebody set stays; one that follows the clip goes on doing so.
      const follows = old.durationMs === old.clipDurationMs;
      stored = old;
      next = normalizeAnimationPayload({ ...old, clipDurationMs, durationMs: follows ? durationMs : old.durationMs, skeletonGuid });
    } else {
      // Sockets stay, also one on a bone that is gone, which the Skeleton editor shows.
      const { bones, kind } = normalizeSkeletonPayload(result.payload);
      stored = normalizeSkeletonPayload(document);
      next = { ...stored, bones, kind };
    }
    return stableStringify(next) === stableStringify(stored) ? null : { payload: { ...next }, dependencies: [] };
  };
  if (!change(await storedDocument(host, asset))) return null;
  return () => rewriteAsset(host, guid, ({ payload }) => change(payload));
}

/** New pixels under the Texture's own settings. Encodes and other data made from the old ones go, and it is encoded again. */
async function textureChange(host: RegistryHost, asset: IndexedAsset, result: ImportResult): Promise<(() => Promise<IndexedAsset | null>) | null> {
  const pixels = result.chunks.find((chunk) => chunk.id === "pixels");
  if (!pixels || asset.header.chunks.find((chunk) => chunk.id === "pixels")?.sha256 === await sha256Hex(pixels.data)) return null;
  return async () => {
    const written = await rewriteAsset(host, asset.header.guid, ({ payload, chunks }) => {
      for (const [id, { kind }] of chunks) if (kind === "ktx2" || id.startsWith("ktx2:") || kind === AREA_EMISSION_CHUNK_KIND) chunks.delete(id);
      chunks.set(pixels.id, pixels);
      const next: Record<string, unknown> = { ...payload, width: result.payload.width, height: result.payload.height };
      for (const field of ENCODE_FIELDS) delete next[field];
      if (shouldCompressTexture(String(next.usage ?? "albedo"))) next.compressionState = "pending";
      return { payload: next };
    });
    if (!written) return null;
    await maybeWriteThumbnail(host, written, result);
    await maybeEnqueueTextureEncode(host, written);
    return written;
  };
}

/** The newer version's shape with what people set on the Model: its scale, its LODs, the Materials on its slots and edited collision. */
function updatedModelPayload(stored: ModelPayload, fresh: ModelPayload, keepsCollision: boolean): ModelPayload {
  const assigned = new Map<string, ModelMaterialSlot[]>();
  for (const slot of stored.materialSlots) assigned.set(slot.name, [...assigned.get(slot.name) ?? [], slot]);
  const { simpleColliders, fileCollision } = keepsCollision ? stored : fresh;
  const { fileCollision: _own, ...rest } = fresh;
  void _own;
  return {
    ...rest,
    materialSlots: fresh.materialSlots.map((slot) => {
      const before = assigned.get(slot.name)?.shift();
      return before ? { ...slot, materialGuid: before.materialGuid } : slot;
    }),
    importScale: stored.importScale,
    autoLod: stored.autoLod,
    simpleColliders,
    ...(fileCollision ? { fileCollision } : {}),
  };
}

/** An asset's payload as stored: its document chunk, or the header for a type that keeps it there. */
async function storedDocument(host: RegistryHost, asset: IndexedAsset): Promise<Record<string, unknown>> {
  if (!documentDigest(asset.header)) return asset.header.payload;
  return JSON.parse(textDecoder.decode(await host.readChunk(asset.header.guid, DOCUMENT_CHUNK_ID))) as Record<string, unknown>;
}

interface AssetRewrite {
  payload: Record<string, unknown>;
  /** What it refers to beyond what its payload tells; left out, the header's dependencies stay as they are. */
  dependencies?: readonly string[];
  /** A Model's link to its file. */
  source?: ModelSourceFile;
}

/** Read-modify-write of an asset's file: chunks that `change` does not touch are carried over unread. Null, and nothing written, where it returns null. */
function rewriteAsset(
  host: RegistryHost,
  guid: string,
  change: (stored: { header: HassetHeader; payload: Record<string, unknown>; chunks: Map<string, EncodableChunk> }) => AssetRewrite | null | Promise<AssetRewrite | null>,
): Promise<IndexedAsset | null> {
  return host.withAssetWrite(guid, async () => {
    const asset = host.byGuid.get(guid);
    if (!asset || asset.placeholder) throw new Error("An asset that came from this file is no longer in the project.");
    host.assertAssetWritable(asset);
    const storage = host.storageForAsset(asset), blobs = host.blobsForAsset(asset);
    const previousMtime = await host.statMtime(storage, asset.path);
    const { header, chunks } = await readForRewrite(storage, blobs, asset.path, (entry) => entry.id === DOCUMENT_CHUNK_ID);
    const { chunks: _table, ...rest } = header;
    void _table;
    const document = chunks.get(DOCUMENT_CHUNK_ID);
    const payload = document && !isCarriedChunk(document) ? JSON.parse(textDecoder.decode(document.data)) as Record<string, unknown> : header.payload;
    const next = await change({ header, payload, chunks });
    if (!next) return null;
    const split = importedHeaderSplit(header.type, next.payload);
    // Types that keep their payload in the header have a document chunk only once their editor has saved them.
    if (split) chunks.set(DOCUMENT_CHUNK_ID, split.document);
    else if (document) chunks.set(DOCUMENT_CHUNK_ID, { id: document.id, kind: document.kind, mime: document.mime, data: new TextEncoder().encode(stableStringify(next.payload)) });
    const source = next.source ?? storedModelSource(header);
    const bytes = await encodeHasset({
      header: {
        ...rest,
        engineVersion: ENGINE_VERSION,
        ...(next.dependencies ? collectAssetDependencyMetadata(header.type, next.payload, { dependencies: [...next.dependencies], parentClass: header.parentClass, classes: dependencyClasses(host) }) : {}),
        payload: { ...(split ? split.header : next.payload), ...(source ? { [MODEL_SOURCE_META]: source } : {}) },
      },
      chunks: [...chunks.values()],
      writeBlob: (sha256, data) => blobs.writeBlob(sha256, data),
    });
    await storage.writeBinary(asset.path, bytes);
    const mtime = await host.statMtime(storage, asset.path);
    const written = host.indexHeader(asset.rootId, asset.path, readHassetHeader(bytes), false, mtime);
    host.reportOwnWrite({ path: asset.path, previousMtime, mtime });
    return written;
  });
}
