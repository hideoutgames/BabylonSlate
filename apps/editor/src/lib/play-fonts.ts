import {
  FONT_FACETYPE_CHUNK_ID,
  FONT_MSDF_CHUNK_ID,
  FONT_MSDF_PNG_CHUNK_ID,
  compileText2DFontStacks,
  normalizeFontPayload,
} from "@haptic/assets";
import type { FontAssetEntry } from "@haptic/render";
import { mapBounded } from "@haptic/assets";
import { COLLECTOR_READS } from "./play-content";
import { parseText2DProperties, text2DEffectiveFontGuid, type SerializedScene } from "@haptic/core";

export interface FontAssetSource {
  guid: string;
  path: string;
  type: string;
  payload?: unknown;
}

/**
 * Select the consumer's representation before any source/atlas/glyph bytes load. A 2D Text without a Font asks for the
 * project's Default Font (`text2DEffectiveFontGuid`). MSDF text asks for its Font's source as well as its atlas: a glyph
 * the atlas lacks draws as Bitmap in the Font's own face, never in the next family of the stack.
 */
export function fontGuidsForSceneRepresentation(
  scenes: readonly (SerializedScene | null | undefined)[],
  assets: readonly FontAssetSource[],
  representation: "source" | "facetype" | "msdf",
  defaultFontGuid?: string | null,
): string[] {
  const wanted = new Set<string>();
  for (const scene of scenes) for (const actor of scene?.actors ?? []) for (const component of actor.components) {
    if (component.classId === "Text3DComponent" && representation === "facetype") {
      const guid = component.properties.fontAssetGuid;
      if (typeof guid === "string" && guid) wanted.add(guid);
    } else if (component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent") {
      const text = parseText2DProperties(component.properties);
      if (representation === "facetype" || (representation === "msdf" && text.renderer !== "msdf")) continue;
      const guid = text2DEffectiveFontGuid(text.fontAssetGuid, defaultFontGuid);
      if (guid) wanted.add(guid);
    }
  }
  const byGuid = new Map(assets.filter((asset) => asset.type === "Font").map((asset) => [asset.guid, asset]));
  for (const guid of wanted) {
    const asset = byGuid.get(guid);
    if (asset) for (const fallback of normalizeFontPayload(asset.payload, "").fallbackGuids) wanted.add(fallback);
  }
  return [...wanted];
}

/** Load Font `source` chunks for Play FontFace registration. */
export async function collectFontAssetEntries(
  assets: readonly FontAssetSource[],
  readChunk: (path: string, chunkId: string) => Promise<Uint8Array | null>,
): Promise<FontAssetEntry[]> {
  const fonts = assets.filter((asset) => asset.type === "Font");
  const sources = await mapBounded(fonts, COLLECTOR_READS, (asset) => readChunk(asset.path, "source"));
  const entries: FontAssetEntry[] = [];
  for (const [index, asset] of fonts.entries()) {
    const bytes = sources[index];
    if (!bytes || bytes.byteLength === 0) continue;
    const payload = normalizeFontPayload(asset.payload, "Custom Font");
    const copy = new Uint8Array(bytes);
    entries.push({
      guid: asset.guid,
      family: payload.family,
      bytes: copy.buffer,
      weight: payload.weight,
      style: payload.style,
    });
  }
  return entries;
}

export function collectFontCssStacks(
  assets: readonly FontAssetSource[],
  settings?: { defaultFontGuid?: string | null; globalFallback?: string },
): { fontDefaultGuid: string | null; fontCssStack: string; fontCssStackByGuid: Map<string, string>; fontPixelSize: number; fontPixelSizeByGuid: Map<string, number> } {
  const compiled = compileText2DFontStacks({
    fonts: assets
      .filter((asset) => asset.type === "Font")
      .map((asset) => {
        const payload = normalizeFontPayload(asset.payload, "Custom Font");
        return {
          guid: asset.guid,
          family: payload.family,
          fallbackGuids: payload.fallbackGuids,
          pixelSize: payload.pixelSize,
        };
      }),
    defaultFontGuid: settings?.defaultFontGuid,
    globalFallback: settings?.globalFallback,
  });
  return {
    fontDefaultGuid: settings?.defaultFontGuid ?? null,
    fontCssStack: compiled.defaultStack,
    fontCssStackByGuid: compiled.byGuid,
    fontPixelSize: compiled.defaultPixelSize,
    fontPixelSizeByGuid: compiled.pixelSizeByGuid,
  };
}

export function fontAssetHasFacetype(payload: unknown): boolean {
  return normalizeFontPayload(payload, "").representations.facetype === true;
}

export function fontAssetHasMsdfJson(payload: unknown): boolean {
  return normalizeFontPayload(payload, "").representations.msdfJson === true;
}

export function fontAssetHasMsdfPng(payload: unknown): boolean {
  return normalizeFontPayload(payload, "").representations.msdfPng === true;
}

/**
 * The Pixel Size 2D Text draws with for a Font guid, or for the project default Font when `guid` is empty;
 * 0 when that Font is not a pixel font.
 */
export function textFontPixelSize(
  guid: string | null | undefined,
  defaultFontGuid: string | null | undefined,
  payloadOf: (guid: string) => unknown,
): number {
  const target = guid || defaultFontGuid;
  return target ? normalizeFontPayload(payloadOf(target), "").pixelSize : 0;
}

/** Load facetype JSON for 3D Text, keyed by Font asset guid. */
export async function collectFontFacetypeBytes(
  assets: readonly FontAssetSource[],
  fontGuids: readonly string[],
  readChunk: (path: string, chunkId: string) => Promise<Uint8Array | null>,
): Promise<Map<string, Uint8Array>> {
  const wanted = new Set(fontGuids.filter((guid) => guid.trim()));
  const bytes = new Map<string, Uint8Array>();
  if (wanted.size === 0) return bytes;
  const fonts = assets.filter((asset) => asset.type === "Font" && wanted.has(asset.guid));
  const chunks = await mapBounded(fonts, COLLECTOR_READS, (asset) => readChunk(asset.path, FONT_FACETYPE_CHUNK_ID));
  for (const [index, asset] of fonts.entries()) {
    const chunk = chunks[index];
    if (!chunk || chunk.byteLength === 0) continue;
    bytes.set(asset.guid, chunk);
  }
  return bytes;
}

export type FontMsdfPair = {
  json: Uint8Array;
  png: Uint8Array;
};

/** Load MSDF JSON + atlas PNG only when both chunks exist. */
export async function collectFontMsdfPair(
  assets: readonly FontAssetSource[],
  fontGuids: readonly string[],
  readChunk: (path: string, chunkId: string) => Promise<Uint8Array | null>,
): Promise<Map<string, FontMsdfPair>> {
  const wanted = new Set(fontGuids.filter((guid) => guid.trim()));
  const pairs = new Map<string, FontMsdfPair>();
  if (wanted.size === 0) return pairs;
  const fonts = assets.filter((asset) => asset.type === "Font" && wanted.has(asset.guid));
  const read = await mapBounded(fonts, COLLECTOR_READS, async (asset) => {
    const json = await readChunk(asset.path, FONT_MSDF_CHUNK_ID);
    const png = await readChunk(asset.path, FONT_MSDF_PNG_CHUNK_ID);
    return { json, png };
  });
  for (const [index, asset] of fonts.entries()) {
    const { json, png } = read[index]!;
    if (!json || json.byteLength === 0 || !png || png.byteLength === 0) continue;
    pairs.set(asset.guid, { json, png });
  }
  return pairs;
}

export function fontMsdfMapsFromPairs(
  pairs: ReadonlyMap<string, FontMsdfPair>,
): { json: Map<string, Uint8Array>; png: Map<string, Uint8Array> } {
  const json = new Map<string, Uint8Array>();
  const png = new Map<string, Uint8Array>();
  for (const [guid, pair] of pairs) {
    json.set(guid, pair.json);
    png.set(guid, pair.png);
  }
  return { json, png };
}
