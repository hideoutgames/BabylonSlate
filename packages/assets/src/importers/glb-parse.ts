/**
 * Browse-quality GLB/glTF parse for Content Browser dependents (P2).
 * Extracts materials, embedded images/textures, animation names, and rig
 * classification (`skin` joints, parented-mesh `hierarchy`, or `none`) from the
 * glTF JSON + BIN chunk. Play/preview load the stored GLB with both skeleton
 * kinds; this parse only names Catalog dependents.
 */

import type { SkeletonBone, SkeletonRestChannel } from "../skeleton-payload";
import { accessorValues, GltfGeometryUnreadableError } from "../glb-geometry";
import { decomposeMatrix, multiplyMatrices, trsMatrix, type Matrix4 } from "../skeleton-match";
import {
  formatImportBytes,
  formatImportCount,
  GLTF_MAX_DATA_URI_BYTES,
  GLTF_MAX_MATERIAL_DEPTH,
  GLTF_MAX_PRIMITIVE_INDICES,
  GLTF_MAX_PRIMITIVE_VERTICES,
  ImportLimitError,
  importLimitError,
} from "../import-limits";

export const MISSING_GLTF_BIN =
  "glTF import needs the matching .bin buffer. Select the .gltf file together with its .bin sidecar.";

export interface GlbBrowseImage {
  name: string;
  mime: string;
  bytes: Uint8Array;
  /** Every texture that reads it magnifies with NEAREST filtering, as pixel-art models ask. */
  nearest?: boolean;
}

export interface GlbBrowseMaterial {
  source?: Record<string, unknown>;
  textureImages?: Array<number | null>;
  /** Per glTF texture: its sampler magnifies with NEAREST filtering. */
  nearestTextures?: boolean[];
  name: string;
  /** Index into `images` when a baseColor / metallicRoughness texture is present. */
  albedoImageIndex: number | null;
  /** True when the glTF material uses `KHR_materials_unlit`. */
  unlit: boolean;
  /** Per glTF texture: how its sampler continues it outside 0 to 1, along U and V. */
  textureWraps?: Array<readonly [GltfWrap, GltfWrap]>;
  /** The UV sets whose coordinates stay within 0 to 1 on every mesh that draws with it, where a texture's wrap never shows. */
  unwrappedUvSets?: ReadonlySet<number>;
  /** A mesh that draws with it has vertex colors (`COLOR_0`), with an alpha or without. */
  vertexColors?: GltfVertexColors;
}

/** glTF sampler `wrapS` and `wrapT`. */
export type GltfWrap = "repeat" | "clamp" | "mirror";

export type GltfVertexColors = "rgb" | "rgba";

export interface GlbBrowseAnimation {
  name: string;
  startTimeMs?: number;
  durationMs?: number;
}

export type GlbRigKind = "skin" | "hierarchy" | "none";

export interface GlbBrowseParse {
  materials: GlbBrowseMaterial[];
  images: GlbBrowseImage[];
  /** Per glTF texture: the image it shows, or null for one whose images are all in formats no import reads. */
  textureImages: Array<number | null>;
  animations: GlbBrowseAnimation[];
  rigKind: GlbRigKind;
  /** The rig's bones with their parents and rest pose; empty when `rigKind` is "none". */
  bones: SkeletonBone[];
  /** The vertex colors of the meshes that name no material. */
  bareVertexColors?: GltfVertexColors;
  /** The file draws something: it has at least one glTF mesh (an animation library has none). */
  hasMeshes: boolean;
  /** A clip moves a mesh, or a node above one, or changes its blend shapes. Material animations do not count. */
  animatesMeshes: boolean;
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function decodeJsonChunk(bytes: Uint8Array): Record<string, unknown> {
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as Record<string, unknown>;
}

function pad4(length: number): number {
  return (4 - (length % 4)) % 4;
}

/** Split a GLB into JSON + BIN, or null when the container is invalid. */
export function splitGlbJsonBin(
  bytes: Uint8Array,
): { json: Record<string, unknown>; bin: Uint8Array } | null {
  if (bytes.byteLength < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readU32(view, 0) !== GLB_MAGIC) return null;
  const version = readU32(view, 4);
  if (version !== 2) return null;

  let offset = 12;
  let json: Record<string, unknown> | null = null;
  let bin: Uint8Array = new Uint8Array(0);

  while (offset + 8 <= bytes.byteLength) {
    const chunkLength = readU32(view, offset);
    const chunkType = readU32(view, offset + 4);
    offset += 8;
    if (offset + chunkLength > bytes.byteLength) break;
    const chunk = bytes.subarray(offset, offset + chunkLength);
    offset += chunkLength;
    if (chunkType === CHUNK_JSON) {
      try {
        json = decodeJsonChunk(chunk);
      } catch {
        return null;
      }
    } else if (chunkType === CHUNK_BIN) {
      bin = chunk;
    }
  }

  if (!json) return null;
  return { json, bin };
}

/** Encode glTF JSON + BIN as a GLB. */
export function encodeGlbJsonBin(
  json: Record<string, unknown>,
  bin: Uint8Array,
): Uint8Array<ArrayBuffer> {
  // Pad by UTF-8 byte length; non-ASCII names make it differ from the UTF-16 length.
  const encoded = new TextEncoder().encode(JSON.stringify(json));
  const jsonBytes = new Uint8Array(encoded.byteLength + pad4(encoded.byteLength));
  jsonBytes.set(encoded);
  jsonBytes.fill(0x20, encoded.byteLength);
  const binPad = pad4(bin.byteLength);
  const binBytes = new Uint8Array(bin.byteLength + binPad);
  binBytes.set(bin, 0);
  const total = 12 + 8 + jsonBytes.byteLength + 8 + binBytes.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  let o = 12;
  view.setUint32(o, jsonBytes.byteLength, true);
  view.setUint32(o + 4, CHUNK_JSON, true);
  out.set(jsonBytes, o + 8);
  o += 8 + jsonBytes.byteLength;
  view.setUint32(o, binBytes.byteLength, true);
  view.setUint32(o + 4, CHUNK_BIN, true);
  out.set(binBytes, o + 8);
  return out;
}

function toSidecarMap(
  sidecars: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>,
): Map<string, Uint8Array> {
  return sidecars instanceof Map
    ? sidecars
    : new Map(Object.entries(sidecars));
}

function isRelativeResourceUri(uri: string): boolean {
  return uri.length > 0 && !uri.startsWith("data:") && !/^[a-z][a-z0-9+.-]*:/i.test(uri);
}

/** Look up sidecar bytes by glTF URI, decoded URI, or basename. */
export function sidecarBytesForUri(
  uri: string,
  sidecars: ReadonlyMap<string, Uint8Array>,
): Uint8Array | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    decoded = uri;
  }
  const keys = [
    uri,
    decoded,
    uri.replace(/\\/g, "/"),
    decoded.replace(/\\/g, "/"),
  ];
  for (const key of keys) {
    const exact = sidecars.get(key);
    if (exact && exact.byteLength > 0) return exact;
    const base = key.split("/").pop();
    if (!base) continue;
    const byBase = sidecars.get(base);
    if (byBase && byBase.byteLength > 0) return byBase;
  }
  return null;
}

function mimeFromImageUri(uri: string): string {
  const lower = uri.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/png";
}

/**
 * Rewrite external image `uri`s into BIN bufferViews so the stored Model is a
 * self-contained GLB. Unmatched URIs are left for `stripUnmatchedGltfImageUris`.
 */
export function embedGlbExternalImages(
  bytes: Uint8Array,
  sidecars: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>,
): Uint8Array {
  const map = toSidecarMap(sidecars);
  const split = splitGlbJsonBin(bytes);
  if (!split) return bytes;
  const images = Array.isArray(split.json.images)
    ? (split.json.images as Record<string, unknown>[])
    : [];
  const bufferViews = Array.isArray(split.json.bufferViews)
    ? [...(split.json.bufferViews as Record<string, unknown>[])]
    : [];
  // Lay every matched image out after the BIN first, then copy each byte once.
  const placed: Array<{ bytes: Uint8Array; byteOffset: number }> = [];
  let length = split.bin.byteLength;
  for (const image of images) {
    const uri = typeof image.uri === "string" ? image.uri : "";
    if (!uri || uri.startsWith("data:")) continue;
    const sidecar = sidecarBytesForUri(uri, map);
    if (!sidecar) continue;
    const byteOffset = length;
    length += sidecar.byteLength + pad4(sidecar.byteLength);
    placed.push({ bytes: sidecar, byteOffset });
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: sidecar.byteLength,
    });
    image.bufferView = bufferViews.length - 1;
    image.mimeType =
      typeof image.mimeType === "string" && image.mimeType.length > 0
        ? image.mimeType
        : mimeFromImageUri(uri);
    delete image.uri;
  }
  if (placed.length === 0) return bytes;
  const bin = new Uint8Array(length);
  bin.set(split.bin, 0);
  for (const { bytes: image, byteOffset } of placed) bin.set(image, byteOffset);
  split.json.bufferViews = bufferViews;
  split.json.images = images;
  const buffers = Array.isArray(split.json.buffers)
    ? [...(split.json.buffers as Record<string, unknown>[])]
    : [{}];
  buffers[0] = { ...buffers[0], byteLength: bin.byteLength };
  split.json.buffers = buffers;
  return encodeGlbJsonBin(split.json, bin);
}

function collectJsonExternalUris(json: Record<string, unknown>): string[] {
  const uris: string[] = [];
  const images = Array.isArray(json.images) ? json.images : [];
  for (const entry of images) {
    const uri = (entry as Record<string, unknown>).uri;
    if (typeof uri === "string" && isRelativeResourceUri(uri)) uris.push(uri);
  }
  const buffers = Array.isArray(json.buffers) ? json.buffers : [];
  for (const entry of buffers) {
    const uri = (entry as Record<string, unknown>).uri;
    if (typeof uri === "string" && isRelativeResourceUri(uri)) uris.push(uri);
  }
  return uris;
}

/** External image / BIN URIs in a GLB or glTF JSON document. */
export function collectGltfExternalUris(
  fileName: string,
  bytes: Uint8Array,
): string[] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".glb")) {
    const split = splitGlbJsonBin(bytes);
    return split ? collectJsonExternalUris(split.json) : [];
  }
  if (lower.endsWith(".gltf")) {
    try {
      return collectJsonExternalUris(
        JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>,
      );
    } catch {
      return [];
    }
  }
  return [];
}

/** The objects that can name a texture's image: the texture itself and its extensions (`EXT_texture_webp`, `KHR_texture_basisu`). */
export function textureSourceHolders(texture: unknown): Array<Record<string, unknown>> {
  if (!texture || typeof texture !== "object") return [];
  const holders = [texture as Record<string, unknown>];
  const extensions = holders[0]!.extensions;
  if (extensions && typeof extensions === "object") {
    for (const extension of Object.values(extensions)) {
      if (extension && typeof extension === "object") {
        holders.push(extension as Record<string, unknown>);
      }
    }
  }
  return holders;
}

/**
 * Repoint material texture references through `indexMap`; a reference to a texture it lacks is removed. Parsed
 * JSON holds no cycles, but its nesting is the file's to choose, so a material nested deeper than
 * {@link GLTF_MAX_MATERIAL_DEPTH} fails by name rather than with a stack overflow.
 */
export function remapMaterialTextureRefs(
  node: unknown,
  indexMap: ReadonlyMap<number, number>,
  depth = 1,
): void {
  if (!node || typeof node !== "object") return;
  if (depth > GLTF_MAX_MATERIAL_DEPTH) {
    throw new ImportLimitError(
      `A material in the model is nested more than ${GLTF_MAX_MATERIAL_DEPTH} levels deep; the import limit is ${GLTF_MAX_MATERIAL_DEPTH}. Re-export the model from its authoring tool.`,
    );
  }
  const record = node as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key === "extras") continue;
    const value = record[key];
    if (!value || typeof value !== "object") continue;
    // glTF names every texture reference `*Texture` (`baseColorTexture`, `clearcoatTexture`, ...).
    const index = (value as { index?: unknown }).index;
    if (key.endsWith("Texture") && typeof index === "number") {
      const next = indexMap.get(index);
      if (next === undefined) delete record[key];
      else (value as { index: number }).index = next;
    } else {
      remapMaterialTextureRefs(value, indexMap, depth + 1);
    }
  }
}

/**
 * Remove glTF textures that no image backs, and every material reference to
 * them, so the loader never throws `/textures/N/source: Failed to find index`.
 * The materials fall back to their factors. Edits `json` in place and returns
 * whether anything changed.
 */
function dropSourcelessGltfTextures(
  json: Record<string, unknown>,
): boolean {
  if (!Array.isArray(json.textures)) return false;
  const textures = json.textures as unknown[];
  const imageCount = Array.isArray(json.images) ? json.images.length : 0;
  const kept: unknown[] = [];
  const indexMap = new Map<number, number>();
  for (const [index, texture] of textures.entries()) {
    const backed = textureSourceHolders(texture).some(
      ({ source }) =>
        typeof source === "number" &&
        Number.isInteger(source) &&
        source >= 0 &&
        source < imageCount,
    );
    if (!backed) continue;
    indexMap.set(index, kept.length);
    kept.push(texture);
  }
  if (kept.length === textures.length) return false;
  if (kept.length > 0) json.textures = kept;
  else delete json.textures;
  if (Array.isArray(json.materials)) {
    for (const material of json.materials) {
      remapMaterialTextureRefs(material, indexMap);
    }
  }
  return true;
}

function stripUnmatchedImages(bytes: Uint8Array): {
  bytes: Uint8Array;
  missingUris: string[];
} {
  const split = splitGlbJsonBin(bytes);
  if (!split) return { bytes, missingUris: [] };
  const images = Array.isArray(split.json.images)
    ? [...(split.json.images as Record<string, unknown>[])]
    : [];

  const kept: Record<string, unknown>[] = [];
  const indexMap = new Map<number, number>();
  const missingUris = new Set<string>();
  let changed = false;
  for (let i = 0; i < images.length; i++) {
    const image = { ...images[i] };
    const uri = typeof image.uri === "string" ? image.uri : "";
    if (uri && isRelativeResourceUri(uri)) {
      delete image.uri;
      changed = true;
    }
    const hasView = typeof image.bufferView === "number";
    const remainingUri = typeof image.uri === "string" ? image.uri : "";
    const hasData = remainingUri.startsWith("data:");
    if (!hasView && !hasData) {
      if (uri) missingUris.add(uri);
      changed = true;
      continue;
    }
    indexMap.set(i, kept.length);
    kept.push(image);
  }
  if (changed) {
    if (kept.length > 0) split.json.images = kept;
    else delete split.json.images;
    // Textures follow their images to the new indices; one whose image was
    // dropped loses its source and is removed below.
    if (Array.isArray(split.json.textures)) {
      const lost = new Set<number>(), covered = new Set<number>();
      for (const texture of split.json.textures) {
        const sources = textureSourceHolders(texture).flatMap(({ source }) => typeof source === "number" ? [source] : []);
        const without = sources.some((source) => indexMap.has(source)) ? covered : lost;
        for (const source of sources) if (!indexMap.has(source)) without.add(source);
        for (const holder of textureSourceHolders(texture)) {
          if (typeof holder.source !== "number") continue;
          const next = indexMap.get(holder.source);
          if (next === undefined) delete holder.source;
          else holder.source = next;
        }
      }
      // A texture that has another of its images draws as the file means it to.
      for (const source of covered) if (!lost.has(source)) missingUris.delete(String(images[source]?.uri));
    }
  }
  const repaired = dropSourcelessGltfTextures(split.json);
  if (!changed && !repaired) return { bytes, missingUris: [] };
  return {
    bytes: encodeGlbJsonBin(split.json, split.bin),
    missingUris: [...missingUris],
  };
}

/**
 * Drop relative image URIs that were not embedded so Play/preview never fetch
 * pack-relative paths like `Textures/colormap.png`. The textures and material
 * references that used those images go with them, so every texture that stays
 * has a valid image and the Material renders from its factors.
 */
export function stripUnmatchedGltfImageUris(bytes: Uint8Array): Uint8Array {
  return stripUnmatchedImages(bytes).bytes;
}

/**
 * Brings the bytes of every buffer into one, a GLB's binary chunk, and points the buffer views at it: `json` is edited
 * in place and the chunk returned. `chunk` is the binary chunk of a file that is a GLB already, its buffer 0. The Model
 * keeps one file, so a buffer it names elsewhere, a sidecar or a `data:` URI, has to come along. A buffer that says it
 * holds nothing (the `fallback` of a meshopt file) stays one of its own.
 */
function gatherGltfBuffers(
  json: Record<string, unknown>,
  chunk: Uint8Array | null,
  sidecars: ReadonlyMap<string, Uint8Array>,
): Uint8Array {
  const buffers = Array.isArray(json.buffers) ? json.buffers as Record<string, unknown>[] : [];
  if (chunk && !buffers.some((buffer) => typeof buffer?.uri === "string")) return chunk;
  const budget: DataUriBudget = { used: 0 };
  const parts: Array<{ bytes: Uint8Array; byteOffset: number }> = [];
  const empty: Record<string, unknown>[] = [];
  let length = 0;
  /** Where each buffer's bytes went: into the chunk at `byteOffset`, or, without any, the buffer it is now. */
  const moved = buffers.map((buffer, index) => {
    const uri = typeof buffer?.uri === "string" ? buffer.uri : "";
    const bytes = uri ? gltfBufferBytes(uri, index, budget, sidecars) : index === 0 ? chunk : null;
    if (!bytes) {
      empty.push(buffer);
      return { emptyAt: empty.length - 1 };
    }
    const byteOffset = length;
    parts.push({ bytes, byteOffset });
    length += bytes.byteLength + pad4(bytes.byteLength);
    return { byteOffset };
  });
  const kept = parts.length > 0 ? 1 : 0;
  const bin = new Uint8Array(length);
  for (const { bytes, byteOffset } of parts) bin.set(bytes, byteOffset);
  for (const view of Array.isArray(json.bufferViews) ? json.bufferViews as Record<string, unknown>[] : []) {
    // A compressed view names the buffer of its compressed bytes too (`EXT_meshopt_compression`).
    const extensions = view?.extensions && typeof view.extensions === "object" ? Object.values(view.extensions as object) : [];
    for (const holder of [view, ...extensions] as Array<Record<string, unknown> | null>) {
      const to = typeof holder?.buffer === "number" ? moved[holder.buffer] : undefined;
      if (!holder || !to) continue;
      holder.buffer = to.byteOffset === undefined ? kept + to.emptyAt! : 0;
      if (to.byteOffset) holder.byteOffset = Number(holder.byteOffset ?? 0) + to.byteOffset;
    }
  }
  json.buffers = [...(kept ? [{ byteLength: length }] : []), ...empty];
  if (buffers.length === 0) delete json.buffers;
  return bin;
}

/** The bytes buffer `index` names by `uri`; throws when they did not come with the file. */
function gltfBufferBytes(uri: string, index: number, budget: DataUriBudget, sidecars: ReadonlyMap<string, Uint8Array>): Uint8Array {
  if (isRelativeResourceUri(uri)) {
    const bytes = sidecarBytesForUri(uri, sidecars);
    if (!bytes) throw new Error(MISSING_GLTF_BIN);
    return bytes;
  }
  if (!uri.startsWith("data:")) throw new Error(`glTF import needs buffer ${index} as a .bin file or a data URI, not a URL.`);
  const bytes = decodeBudgetedDataUri(uri, budget)?.bytes;
  if (!bytes) throw new Error(`glTF buffer ${index} has an unreadable data URI.`);
  return bytes;
}

function gltfJsonToGlb(
  jsonText: string,
  sidecars: ReadonlyMap<string, Uint8Array>,
): Uint8Array | null {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(jsonText) as Record<string, unknown>;
  } catch {
    return null;
  }
  const bin = gatherGltfBuffers(json, null, sidecars);
  return encodeGlbJsonBin(json, bin);
}

/**
 * Embed sidecars and strip leftover relative image URIs. `.gltf` becomes a GLB
 * when a BIN sidecar or external image URIs are present. `missingImageUris`
 * names the image files no sidecar supplied; the stored GLB goes without them.
 */
export function ingestGltfForImport(
  fileName: string,
  bytes: Uint8Array,
  sidecars: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array> = {},
): { bytes: Uint8Array; mime: string; missingImageUris: string[] } {
  const map = toSidecarMap(sidecars);
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".gltf")) {
    const glb = gltfJsonToGlb(new TextDecoder().decode(bytes), map);
    if (!glb) {
      return { bytes, mime: "model/gltf+json", missingImageUris: [] };
    }
    const stripped = stripUnmatchedImages(embedGlbExternalImages(glb, map));
    return {
      bytes: stripped.bytes,
      mime: "model/gltf-binary",
      missingImageUris: stripped.missingUris,
    };
  }
  const split = splitGlbJsonBin(bytes);
  if (split) {
    const bin = gatherGltfBuffers(split.json, split.bin, map);
    if (bin !== split.bin) bytes = encodeGlbJsonBin(split.json, bin);
  }
  const stripped = stripUnmatchedImages(embedGlbExternalImages(bytes, map));
  return {
    bytes: stripped.bytes,
    mime: "model/gltf-binary",
    missingImageUris: stripped.missingUris,
  };
}

/** Parse a `.glb` container into browse metadata + embedded image bytes. */
export function parseGlbForBrowse(bytes: Uint8Array): GlbBrowseParse | null {
  const split = splitGlbJsonBin(bytes);
  if (!split) return null;
  return browseFromGltfJson(split.json, split.bin);
}

/** Parse a `.gltf` JSON document (optional external BIN not resolved here). */
export function parseGltfJsonForBrowse(
  jsonText: string,
  bin: Uint8Array | null = null,
): GlbBrowseParse | null {
  let json: unknown;
  try {
    json = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  try {
    return browseFromGltfJson(json as Record<string, unknown>, bin);
  } catch (error) {
    // An import limit fails by name rather than as an unreadable file.
    if (error instanceof ImportLimitError) throw error;
    return null;
  }
}

/**
 * The image a texture shows: its own, else the WebP one its `EXT_texture_webp` names, the only one of a file without a
 * PNG or JPEG copy. An image in a format no import reads (KTX2, AVIF) is none.
 */
function textureImage(texture: unknown): number | null {
  const record = texture as { source?: unknown; extensions?: { EXT_texture_webp?: { source?: unknown } | null } | null } | null | undefined;
  const source = typeof record?.source === "number" ? record.source : record?.extensions?.EXT_texture_webp?.source;
  return typeof source === "number" ? source : null;
}

/** glTF sampler `magFilter` for nearest filtering. */
const GL_NEAREST = 9728;
const GL_CLAMP_TO_EDGE = 33071;
const GL_MIRRORED_REPEAT = 33648;

const wrapOf = (value: unknown): GltfWrap => value === GL_CLAMP_TO_EDGE ? "clamp" : value === GL_MIRRORED_REPEAT ? "mirror" : "repeat";

function browseFromGltfJson(
  json: Record<string, unknown>,
  bin: Uint8Array | null,
): GlbBrowseParse {
  const imagesJson = Array.isArray(json.images) ? json.images : [];
  const materialsJson = Array.isArray(json.materials) ? json.materials : [];
  const animationsJson = Array.isArray(json.animations) ? json.animations : [];
  const texturesJson = Array.isArray(json.textures) ? json.textures : [];
  const bufferViews = Array.isArray(json.bufferViews) ? json.bufferViews : [];
  assertGltfPrimitiveLimits(json);

  const dataUris: DataUriBudget = { used: 0 };
  const images: GlbBrowseImage[] = [];
  for (let i = 0; i < imagesJson.length; i++) {
    const image = (imagesJson[i] && typeof imagesJson[i] === "object" ? imagesJson[i] : {}) as Record<string, unknown>;
    const name =
      typeof image.name === "string" && image.name.length > 0
        ? image.name
        : `Image_${i}`;
    const mime =
      typeof image.mimeType === "string" ? image.mimeType : "image/png";

    // A malformed data URI keeps the named placeholder below, as an unmatched file does.
    if (typeof image.uri === "string" && image.uri.startsWith("data:")) {
      const parsed = decodeBudgetedDataUri(image.uri, dataUris);
      if (parsed) {
        images.push({ name, mime: parsed.mime || mime, bytes: parsed.bytes });
        continue;
      }
    }

    if (typeof image.bufferView === "number" && bin) {
      const view = bufferViews[image.bufferView] as
        | Record<string, unknown>
        | undefined;
      const byteLength =
        typeof view?.byteLength === "number" && Number.isSafeInteger(view.byteLength) ? (view.byteLength as number) : 0;
      const byteOffset = Number(view?.byteOffset ?? 0);
      if (
        view &&
        byteLength > 0 &&
        Number.isSafeInteger(byteOffset) &&
        byteOffset >= 0 &&
        byteOffset + byteLength <= bin.byteLength
      ) {
        images.push({
          name,
          mime,
          // A view: the Model's `source` chunk holds the same bytes, and storage copies what it writes.
          bytes: bin.subarray(byteOffset, byteOffset + byteLength),
        });
        continue;
      }
    }

    // External URI or missing BIN — keep a named placeholder with empty bytes
    // so the CB still lists a Texture dependent.
    images.push({ name, mime, bytes: new Uint8Array(0) });
  }

  const samplersJson = Array.isArray(json.samplers) ? json.samplers : [];
  const nearestTextures = texturesJson.map((texture) => {
    const sampler = (texture as Record<string, unknown> | undefined)?.sampler;
    return typeof sampler === "number" && (samplersJson[sampler] as Record<string, unknown> | undefined)?.magFilter === GL_NEAREST;
  });
  const textureWraps = texturesJson.map((texture) => {
    const sampler = (texture as Record<string, unknown> | undefined)?.sampler;
    const entry = typeof sampler === "number" ? samplersJson[sampler] as Record<string, unknown> | undefined : undefined;
    return [wrapOf(entry?.wrapS), wrapOf(entry?.wrapT)] as const;
  });
  // Only a file that wraps otherwise than Haptic does has its coordinates read.
  const wrappedUvSets = textureWraps.flat().some((wrap) => wrap !== "repeat") ? wrappingUvSets(json, bin ?? new Uint8Array(0)) : null;
  const textureImages = texturesJson.map(textureImage);
  for (const [index, image] of images.entries()) {
    const readers = textureImages.flatMap((source, at) => source === index ? [nearestTextures[at]] : []);
    if (readers.length > 0 && readers.every(Boolean)) image.nearest = true;
  }

  const images_out = images;
  const vertexColors = gltfVertexColors(json);
  const materials: GlbBrowseMaterial[] = materialsJson.map((entry, i) => {
    const material = entry as Record<string, unknown>;
    const name =
      typeof material.name === "string" && material.name.length > 0
        ? material.name
        : `Material_${i}`;
    let albedoImageIndex: number | null = null;
    const pbr = material.pbrMetallicRoughness as
      | Record<string, unknown>
      | undefined;
    const baseColor = pbr?.baseColorTexture as Record<string, unknown> | undefined;
    if (baseColor && typeof baseColor.index === "number") {
      albedoImageIndex = textureImages[baseColor.index] ?? null;
    }
    return {
      name,
      albedoImageIndex,
      source: material,
      textureImages,
      nearestTextures,
      unlit: Boolean(
        (material.extensions as Record<string, unknown> | undefined)
          ?.KHR_materials_unlit,
      ),
      ...(wrappedUvSets ? { textureWraps, unwrappedUvSets: new Set([0, 1].filter((set) => !wrappedUvSets.has(`${i} ${set}`))) } : {}),
      ...(vertexColors.has(i) ? { vertexColors: vertexColors.get(i)! } : {}),
    };
  });
  const bareVertexColors = vertexColors.get(null);

  const nodesJson = Array.isArray(json.nodes) ? json.nodes : [];
  const skinsJson = Array.isArray(json.skins) ? json.skins : [];

  const animations = gltfAnimationClips(json);

  const { rigKind, bones, animatesMeshes } = classifyGltfRig(
    nodesJson,
    skinsJson,
    animationsJson,
  );

  const hasMeshes = Array.isArray(json.meshes) && json.meshes.length > 0;
  return { materials, images: images_out, textureImages, animations, rigKind, bones, hasMeshes, animatesMeshes, ...(bareVertexColors ? { bareVertexColors } : {}) };
}

/** Coordinates this far outside 0 to 1 are rounding, not a texture that goes on. */
const UV_ROUNDING = 1e-3;

/** Each `material set` whose meshes have texture coordinates outside 0 to 1, or coordinates that cannot be read. */
function wrappingUvSets(json: Record<string, unknown>, bin: Uint8Array): Set<string> {
  const wrapping = new Set<string>();
  const outside = new Map<number, boolean>();
  const goesOutside = (accessor: number): boolean => {
    try {
      return accessorValues(json, bin, accessor, 2).some((value) => !(value >= -UV_ROUNDING && value <= 1 + UV_ROUNDING));
    } catch (error) {
      if (error instanceof GltfGeometryUnreadableError) return true;
      throw error;
    }
  };
  for (const { attributes, material } of gltfPrimitives(json)) {
    if (typeof material !== "number") continue;
    for (const set of [0, 1]) {
      const accessor = attributes[`TEXCOORD_${set}`];
      if (typeof accessor !== "number" || wrapping.has(`${material} ${set}`)) continue;
      if (!outside.has(accessor)) outside.set(accessor, goesOutside(accessor));
      if (outside.get(accessor)) wrapping.add(`${material} ${set}`);
    }
  }
  return wrapping;
}

/** Every mesh primitive of the file, with its attributes' accessors. */
function gltfPrimitives(json: Record<string, unknown>): Array<{ attributes: Record<string, unknown>; material?: unknown; mode?: unknown }> {
  const meshes = Array.isArray(json.meshes) ? json.meshes as Array<{ primitives?: unknown } | null> : [];
  return meshes.flatMap((mesh) => Array.isArray(mesh?.primitives) ? mesh.primitives as Array<Record<string, unknown> | null> : [])
    .map((primitive) => ({ ...primitive, attributes: (primitive?.attributes ?? {}) as Record<string, unknown> }));
}

/** The vertex colors (`COLOR_0`) of the meshes that draw with each material, by its index; null for those that name none. */
function gltfVertexColors(json: Record<string, unknown>): Map<number | null, GltfVertexColors> {
  const colors = new Map<number | null, GltfVertexColors>();
  const accessors = Array.isArray(json.accessors) ? json.accessors as Array<{ type?: unknown } | null> : [];
  for (const { attributes, material } of gltfPrimitives(json)) {
    const color = attributes.COLOR_0;
    if (typeof color !== "number") continue;
    const index = typeof material === "number" ? material : null;
    if (colors.get(index) !== "rgba") colors.set(index, accessors[color]?.type === "VEC4" ? "rgba" : "rgb");
  }
  return colors;
}

/**
 * Every mesh primitive's vertex and index counts against the import caps, read
 * from the accessors' declared counts before any geometry is read, so a model
 * too large to import fails at once whether or not it is skinned.
 */
export function assertGltfPrimitiveLimits(json: Record<string, unknown>): void {
  const meshes = Array.isArray(json.meshes) ? json.meshes : [];
  const accessors = Array.isArray(json.accessors) ? json.accessors : [];
  const countOf = (index: unknown): number => {
    if (typeof index !== "number") return 0;
    const count = (accessors[index] as Record<string, unknown> | undefined)?.count;
    return typeof count === "number" ? count : 0;
  };
  for (const [meshIndex, mesh] of meshes.entries()) {
    const primitives = Array.isArray((mesh as Record<string, unknown> | undefined)?.primitives)
      ? ((mesh as Record<string, unknown>).primitives as unknown[])
      : [];
    for (const primitive of primitives) {
      const record = (primitive ?? {}) as Record<string, unknown>;
      const attributes = (record.attributes ?? {}) as Record<string, unknown>;
      const vertices = countOf(attributes.POSITION);
      if (vertices > GLTF_MAX_PRIMITIVE_VERTICES) {
        throw importLimitError(
          `The vertex count of one part of mesh ${meshIndex}`,
          formatImportCount(vertices),
          formatImportCount(GLTF_MAX_PRIMITIVE_VERTICES),
          "Split the mesh into smaller parts or decimate it before importing.",
        );
      }
      const indices = countOf(record.indices);
      if (indices > GLTF_MAX_PRIMITIVE_INDICES) {
        throw importLimitError(
          `The index count of one part of mesh ${meshIndex}`,
          formatImportCount(indices),
          formatImportCount(GLTF_MAX_PRIMITIVE_INDICES),
          "Split the mesh into smaller parts or decimate it before importing.",
        );
      }
    }
  }
}

/** Clip ranges in source seconds; names agree between import and Babylon loading. */
export function gltfAnimationClips(json: Record<string, unknown>): GlbBrowseAnimation[] {
  const accessors = Array.isArray(json.accessors) ? json.accessors : [];
  const animations = Array.isArray(json.animations) ? json.animations : [];
  const used = new Set<string>();
  return animations.map((entry, i) => {
    const animation = entry as Record<string, unknown>;
    const base =
      typeof animation.name === "string" && animation.name.trim().length > 0
        ? animation.name.trim()
        : `Animation_${i}`;
    let name = base;
    for (let suffix = 1; used.has(name); suffix++) name = `${base}_${suffix}`;
    used.add(name);
    return { name, ...clipTimeRange(animation, accessors) };
  });
}

/** Roots the glTF loader and the FBX converter add for axis conversion; never bones. */
const LOADER_ROOT_NAMES: ReadonlySet<string> = new Set(["__root__", "__fbx_root__"]);

function isCatalogBoneName(name: string): boolean {
  return !LOADER_ROOT_NAMES.has(name);
}

/** What node `index` is called, as a bone too: its own name, or one from its place in the file. */
export function gltfNodeName(node: unknown, index: number): string {
  const name = (node as { name?: unknown } | null | undefined)?.name;
  return typeof name === "string" && name.length > 0 ? name : `Node_${index}`;
}

const nodeName = (nodes: unknown[], index: number): string => gltfNodeName(nodes[index], index);

function clipTimeRange(
  animation: Record<string, unknown>,
  accessors: unknown[],
): Pick<GlbBrowseAnimation, "startTimeMs" | "durationMs"> {
  const samplers = Array.isArray(animation.samplers) ? animation.samplers : [];
  let maxSeconds = 0;
  let minSeconds = Infinity;
  let found = false;
  for (const sampler of samplers) {
    const row = sampler as Record<string, unknown>;
    if (typeof row.input !== "number") continue;
    const accessor = accessors[row.input] as Record<string, unknown> | undefined;
    const max = Array.isArray(accessor?.max) ? accessor.max : [];
    const seconds = typeof max[0] === "number" ? max[0] : NaN;
    // A channel keyed only at t = 0 still starts the take there.
    if (!Number.isFinite(seconds) || seconds < 0) continue;
    found = true;
    const min = Array.isArray(accessor?.min) ? accessor.min : [];
    const start = typeof min[0] === "number" && Number.isFinite(min[0]) ? min[0] : 0;
    minSeconds = Math.min(minSeconds, start);
    if (seconds > maxSeconds) maxSeconds = seconds;
  }
  if (!found || maxSeconds <= minSeconds) return {};
  return {
    ...(minSeconds > 0 ? { startTimeMs: minSeconds * 1000 } : {}),
    durationMs: (maxSeconds - minSeconds) * 1000,
  };
}

function classifyGltfRig(
  nodes: unknown[],
  skins: unknown[],
  animations: unknown[],
): Pick<GlbBrowseParse, "rigKind" | "bones" | "animatesMeshes"> {
  const parent = buildParentIndex(nodes);
  const targeted = new Set<number>();
  for (const animation of animations) {
    const channels = Array.isArray((animation as Record<string, unknown>).channels)
      ? ((animation as Record<string, unknown>).channels as unknown[])
      : [];
    for (const channel of channels) {
      const target = (channel as Record<string, unknown>).target as
        | Record<string, unknown>
        | undefined;
      if (typeof target?.node === "number") targeted.add(target.node);
    }
  }
  const meshParts = new Set<number>();
  for (const index of targeted) collectMeshParts(nodes, index, meshParts);
  const animatesMeshes = meshParts.size > 0;
  if (skins.length > 0) {
    const joints: number[] = [];
    for (const skin of skins) {
      const list = Array.isArray((skin as Record<string, unknown>).joints)
        ? ((skin as Record<string, unknown>).joints as unknown[])
        : [];
      for (const joint of list) {
        if (typeof joint === "number" && joint >= 0 && joint < nodes.length) joints.push(joint);
      }
    }
    return { rigKind: "skin", bones: rigBones(nodes, joints, parent), animatesMeshes };
  }

  if (targeted.size === 0) return { rigKind: "none", bones: [], animatesMeshes };

  // A file with animations and no mesh at all (an animation library) is its animated node tree. It records no rest
  // pose: what its nodes hold in the channels its clips key is a frame of a clip.
  if (!nodes.some((node) => typeof (node as Record<string, unknown> | undefined)?.mesh === "number")) {
    const keyed = keyedRestChannels(animations);
    const bones = rigBones(nodes, hierarchyTreeNodes(nodes.length, targeted, parent), parent, keyed);
    return { rigKind: "hierarchy", bones, animatesMeshes };
  }
  if (!parentedMeshesShareAncestor([...meshParts], parent)) {
    return { rigKind: "none", bones: [], animatesMeshes };
  }
  return {
    rigKind: "hierarchy",
    bones: rigBones(nodes, hierarchyTreeNodes(nodes.length, meshParts, parent), parent),
    animatesMeshes,
  };
}

const KEYED_REST_CHANNEL: Readonly<Record<string, SkeletonRestChannel>> = {
  translation: "position",
  rotation: "rotation",
  scale: "scale",
};

/** The rest channels each node's clips key, by node index. */
function keyedRestChannels(animations: unknown[]): Map<number, Set<SkeletonRestChannel>> {
  const keyed = new Map<number, Set<SkeletonRestChannel>>();
  for (const animation of animations) {
    const channels = Array.isArray((animation as Record<string, unknown>).channels)
      ? ((animation as Record<string, unknown>).channels as unknown[])
      : [];
    for (const channel of channels) {
      const target = (channel as Record<string, unknown>).target as Record<string, unknown> | undefined;
      const rest = typeof target?.path === "string" ? KEYED_REST_CHANNEL[target.path] : undefined;
      if (typeof target?.node !== "number" || !rest) continue;
      const set = keyed.get(target.node) ?? new Set<SkeletonRestChannel>();
      set.add(rest);
      keyed.set(target.node, set);
    }
  }
  return keyed;
}

/** A glTF node's local matrix, from `matrix` or its translation, rotation and scale. */
function nodeLocalMatrix(node: Record<string, unknown> | undefined): Matrix4 {
  const matrix = node?.matrix;
  if (Array.isArray(matrix) && matrix.length === 16 && matrix.every((value) => typeof value === "number")) {
    return [...(matrix as number[])];
  }
  const rest = nodeRestTrs(node);
  return trsMatrix(rest.position, rest.rotation, rest.scale);
}

function nodeRestTrs(node: Record<string, unknown> | undefined): Pick<SkeletonBone, "position" | "rotation" | "scale"> {
  const matrix = node?.matrix;
  if (Array.isArray(matrix) && matrix.length === 16 && matrix.every((value) => typeof value === "number")) {
    return decomposeMatrix(matrix as number[]);
  }
  const tuple = <T extends number[]>(value: unknown, fallback: T): T =>
    Array.isArray(value) && value.length === fallback.length && value.every((entry) => typeof entry === "number")
      ? ([...value] as T)
      : fallback;
  return {
    position: tuple<SkeletonBone["position"]>(node?.translation, [0, 0, 0]),
    rotation: tuple<SkeletonBone["rotation"]>(node?.rotation, [0, 0, 0, 1]),
    scale: tuple<SkeletonBone["scale"]>(node?.scale, [1, 1, 1]),
  };
}

/**
 * The rig's bones in the given node order, one per name. A bone's parent is its nearest ancestor that is also a bone,
 * and its rest pose is relative to that bone; a root bone's takes in every node above it.
 */
function rigBones(
  nodes: unknown[],
  indices: readonly number[],
  parent: Array<number | undefined>,
  posed?: ReadonlyMap<number, ReadonlySet<SkeletonRestChannel>>,
): SkeletonBone[] {
  const included = new Map<number, string>();
  const names = new Set<string>();
  for (const index of indices) {
    const name = nodeName(nodes, index);
    if (included.has(index) || !isCatalogBoneName(name) || names.has(name)) continue;
    names.add(name);
    included.set(index, name);
  }
  const bones: SkeletonBone[] = [];
  for (const [index, name] of included) {
    const node = nodes[index] as Record<string, unknown> | undefined;
    let above: Matrix4 | null = null;
    let current = parent[index];
    const seen = new Set<number>([index]);
    while (current !== undefined && !included.has(current) && !seen.has(current)) {
      seen.add(current);
      const local = nodeLocalMatrix(nodes[current] as Record<string, unknown> | undefined);
      above = above ? multiplyMatrices(local, above) : local;
      current = parent[current];
    }
    const parentName = current !== undefined && included.has(current) ? included.get(current)! : null;
    const rest = above ? decomposeMatrix(multiplyMatrices(above, nodeLocalMatrix(node))) : nodeRestTrs(node);
    const channels = posed?.get(index);
    // A composed rest (a root under other nodes) is only known when none of it is a pose.
    const posedChannels = channels && channels.size > 0
      ? (above ? (["position", "rotation", "scale"] as const) : (["position", "rotation", "scale"] as const).filter((channel) => channels.has(channel)))
      : [];
    bones.push({ name, parent: parentName, ...rest, ...(posedChannels.length > 0 ? { posed: [...posedChannels] } : {}) });
  }
  return bones;
}

function nodeChildren(node: Record<string, unknown> | undefined): number[] {
  if (!Array.isArray(node?.children)) return [];
  return node.children.filter((child): child is number => typeof child === "number");
}

function buildParentIndex(nodes: unknown[]): Array<number | undefined> {
  const parent: Array<number | undefined> = Array.from({ length: nodes.length });
  for (let i = 0; i < nodes.length; i++) {
    for (const child of nodeChildren(nodes[i] as Record<string, unknown> | undefined)) {
      if (child >= 0 && child < nodes.length) parent[child] = i;
    }
  }
  return parent;
}

function collectMeshParts(
  nodes: unknown[],
  start: number,
  out: Set<number>,
): void {
  const stack = [start];
  const seen = new Set<number>();
  while (stack.length > 0) {
    const index = stack.pop()!;
    if (seen.has(index)) continue;
    seen.add(index);
    const node = nodes[index] as Record<string, unknown> | undefined;
    if (typeof node?.mesh === "number") out.add(index);
    for (const child of nodeChildren(node)) stack.push(child);
  }
}

function ancestorChain(
  index: number,
  parent: Array<number | undefined>,
): number[] {
  const chain: number[] = [];
  const seen = new Set<number>();
  let current = parent[index];
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = parent[current];
  }
  return chain;
}

/** Mannequin-style: two or more parented mesh parts share a transform ancestor. */
function parentedMeshesShareAncestor(
  meshParts: number[],
  parent: Array<number | undefined>,
): boolean {
  const parented = meshParts.filter((index) => parent[index] !== undefined);
  if (parented.length < 2) return false;
  for (let i = 0; i < parented.length; i++) {
    const a = parented[i]!;
    const related = new Set(ancestorChain(a, parent));
    related.add(a);
    for (let j = i + 1; j < parented.length; j++) {
      const b = parented[j]!;
      if (related.has(b)) return true;
      for (const ancestor of ancestorChain(b, parent)) {
        if (related.has(ancestor)) return true;
      }
    }
  }
  return false;
}

/** The animated mesh parts and every node above them, in node order. */
function hierarchyTreeNodes(
  nodeCount: number,
  meshParts: Iterable<number>,
  parent: Array<number | undefined>,
): number[] {
  const include = new Set<number>();
  for (const mesh of meshParts) {
    include.add(mesh);
    for (const ancestor of ancestorChain(mesh, parent)) include.add(ancestor);
  }
  const indices: number[] = [];
  for (let i = 0; i < nodeCount; i++) if (include.has(i)) indices.push(i);
  return indices;
}

/** Bytes the `data:` URIs of one glTF file decode to so far, against {@link GLTF_MAX_DATA_URI_BYTES}. */
interface DataUriBudget {
  used: number;
}

/**
 * A `data:` URI's bytes, or null when it is malformed. Its decoded size is
 * estimated from its length (base64 holds three bytes per four characters)
 * and charged to `budget` before anything is decoded.
 */
function decodeBudgetedDataUri(
  uri: string,
  budget: DataUriBudget,
): { mime: string; bytes: Uint8Array } | null {
  const comma = uri.indexOf(",");
  const dataLength = comma < 0 ? 0 : uri.length - comma - 1;
  const base64 = comma >= 0 && uri.slice(0, comma).endsWith(";base64");
  budget.used += base64 ? Math.floor((dataLength * 3) / 4) : dataLength;
  if (budget.used > GLTF_MAX_DATA_URI_BYTES) {
    throw importLimitError(
      "The data embedded in the model's data: URIs",
      `at least ${formatImportBytes(budget.used)}`,
      formatImportBytes(GLTF_MAX_DATA_URI_BYTES),
      "Export the model as GLB, or with its images and buffers as separate files.",
    );
  }
  try {
    return decodeDataUri(uri);
  } catch {
    return null;
  }
}

function decodeDataUri(
  uri: string,
): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(uri);
  if (!match) return null;
  const mime = match[1] || "application/octet-stream";
  const isBase64 = Boolean(match[2]);
  const data = match[3] ?? "";
  if (isBase64) {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { mime, bytes };
  }
  return { mime, bytes: new TextEncoder().encode(decodeURIComponent(data)) };
}
