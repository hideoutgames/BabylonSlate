import {
  measureText2DFontMetricsTable, packText2DMsdfAtlas, parseText2DMsdfAtlas, resolveText2DFontFace, SCENE_LAYER_PIXELS_PER_UNIT, text2DGlyphRequests,
  type OverlayLayoutOptions, type OverlayLayoutText, type Text2DFontCatalog, type Text2DGlyphRequest, type Text2DLayoutFonts, type Text2DMsdfAtlas,
  type Text2DFontMetricsTable,
} from "@haptic/core";
import { resolveSpritePayload, spriteWorldSize, type SpritePayload } from "@haptic/assets";
import { FontRegistry, type FontAssetEntry } from "./font-registry";
import { canvasText2DFontSource } from "./text2d-bitmap";

/** The font settings a host's 2D Text draws with: CSS stacks, Pixel Sizes and MSDF parts, by Font guid. */
export type Text2DLayoutFontAssets = {
  /** The project's Default Font: a text without a Font draws its stack and, as MSDF, its atlas. */
  fontDefaultGuid?: string | null;
  fontCssStack?: string;
  fontCssStackByGuid?: ReadonlyMap<string, string>;
  fontPixelSize?: number;
  fontPixelSizeByGuid?: ReadonlyMap<string, number>;
  fontMsdfJson?: ReadonlyMap<string, Uint8Array>;
  fontMsdfPng?: ReadonlyMap<string, Uint8Array | Blob>;
};

const parsedAtlases = new WeakMap<Uint8Array, Text2DMsdfAtlas | null>();
/** The JSON of a Font's MSDF pair, only when both its parts exist with bytes (what the renderer draws MSDF from). */
export function text2DMsdfPairJson(assets: Pick<Text2DLayoutFontAssets, "fontMsdfJson" | "fontMsdfPng"> | undefined, guid: string | null): Uint8Array | null {
  if (!guid) return null;
  const json = assets?.fontMsdfJson?.get(guid), png = assets?.fontMsdfPng?.get(guid);
  if (!json || json.byteLength === 0 || !png || (png instanceof Blob ? png.size : png.byteLength) === 0) return null;
  return json;
}

/** A parsed atlas, once per installed JSON: a text reads it at every build, and a script may rewrite a text every tick. */
export function parsedText2DMsdfAtlas(json: Uint8Array): Text2DMsdfAtlas | null {
  let atlas = parsedAtlases.get(json);
  if (atlas === undefined) { atlas = parseText2DMsdfAtlas(json); parsedAtlases.set(json, atlas); }
  return atlas;
}

/** A Font's parsed MSDF atlas, only when both its parts exist (as the renderer draws MSDF). */
function msdfAtlasFor(assets: Text2DLayoutFontAssets, guid: string): Text2DMsdfAtlas | null {
  const json = text2DMsdfPairJson(assets, guid);
  return json ? parsedText2DMsdfAtlas(json) : null;
}

/** The catalog the renderer resolves 2D Text faces from, for layout to resolve them the same way. */
export function text2DFontCatalogOf(assets: Text2DLayoutFontAssets | undefined): Text2DFontCatalog {
  return {
    defaultFontGuid: assets?.fontDefaultGuid,
    fontCssStack: assets?.fontCssStack, fontCssStackByGuid: assets?.fontCssStackByGuid,
    fontPixelSize: assets?.fontPixelSize, fontPixelSizeByGuid: assets?.fontPixelSizeByGuid,
    msdfAtlas: (guid) => assets ? msdfAtlasFor(assets, guid) : null,
  };
}

/** How the editor lays Scene Layer text out: this document's fonts, measured as the renderer measures the glyphs it draws. */
export function overlayLayoutTextOf(assets: Text2DLayoutFontAssets | undefined): OverlayLayoutText {
  return { fonts: text2DFontCatalogOf(assets), source: canvasText2DFontSource };
}

/** The asset inputs an editor view lays a Scene Layer out with: its fonts, Texture pixel sizes and Sprites. */
export type EditorOverlayLayoutAssets = Text2DLayoutFontAssets & {
  texturePixelSizes?: ReadonlyMap<string, { width: number; height: number }>;
  spritePayloads?: ReadonlyMap<string, SpritePayload>;
};

/** The default Sprite quad in a Scene Layer: what a Sprite component draws without a loaded Sprite (`createSpriteQuad`'s defaults). */
const DEFAULT_SPRITE_QUAD = spriteWorldSize({ pixelsPerUnit: SCENE_LAYER_PIXELS_PER_UNIT });

/**
 * The quad a Sprite component draws at scale 1 in a Scene Layer, layer units, by Sprite value (`resolveSpritePayload`): its frame's pixels, one
 * design pixel per texel (`spritePixelsPerUnit` in layer space, as `createSpriteComponentMesh` sizes it there), or the
 * default quad without one.
 */
export function spriteQuadSize(assets: Pick<EditorOverlayLayoutAssets, "spritePayloads" | "texturePixelSizes"> | undefined, guid: string): { width: number; height: number } {
  const payload = resolveSpritePayload(guid, { spritePayloads: assets?.spritePayloads, textureSize: (texture) => assets?.texturePixelSizes?.get(texture) });
  return payload ? spriteWorldSize({ ...payload, pixelsPerUnit: SCENE_LAYER_PIXELS_PER_UNIT }) : DEFAULT_SPRITE_QUAD;
}

/**
 * The options an editor view lays a Scene Layer out with (`resolveOverlayLayout`). The viewport's sync and the
 * Inspector's laid-out sizes both read them, so the two lay a document out identically.
 */
export function editorOverlayLayoutOptions(assets: EditorOverlayLayoutAssets | undefined): OverlayLayoutOptions {
  return {
    textureSize: (guid) => assets?.texturePixelSizes?.get(guid),
    spriteSize: (guid) => spriteQuadSize(assets, guid), text: overlayLayoutTextOf(assets),
  };
}

/**
 * The faces the Fonts in `loaded` resolve to (the default included). A Font still to load has none: its stack would
 * measure as the face it falls back to, and a session keeps the first measure of a glyph.
 */
function facesOf(assets: Text2DLayoutFontAssets, loaded: ReadonlySet<string>): Array<{ stack: string; pixelSize: number }> {
  const catalog = text2DFontCatalogOf(assets);
  const guids = [null, ...(assets.fontCssStackByGuid?.keys() ?? [])].filter((guid) => {
    const font = guid ?? assets.fontDefaultGuid;
    return !font || loaded.has(font);
  });
  return guids.map((guid) => resolveText2DFontFace({ fontAssetGuid: guid, renderer: "bitmap" }, catalog));
}

/**
 * Measure `requests` in this document as its renderer draws them: what a game worker that asked for glyphs it lacked
 * (`requestText2DGlyphs`) is sent. Null when it measures none (a document without a 2D canvas).
 */
export function measureText2DGlyphs(requests: Iterable<Text2DGlyphRequest>): Text2DFontMetricsTable | null {
  const table = measureText2DFontMetricsTable(canvasText2DFontSource, requests);
  return Object.keys(table.glyphs).length === 0 && Object.keys(table.pixel).length === 0 ? null : table;
}

/**
 * The layout fonts of a load, measured in this document once `faces`, its Fonts, have loaded: their base characters and
 * the characters of `texts`, every Font's stack and Pixel Size, and the MSDF glyph metrics. Play sends it to the game
 * worker before any Scene Layer lays out, so the worker measures text exactly as this document's renderer draws it.
 */
export async function measureText2DLayoutFonts(assets: Text2DLayoutFontAssets, faces: readonly FontAssetEntry[], texts: Iterable<string>, registry?: FontRegistry): Promise<Text2DLayoutFonts | null> {
  // Parked, since what is measured is drawn next: the view that registers these Fonts takes the same faces.
  const owned = registry ? null : new FontRegistry(undefined, { parkOnDispose: true });
  try {
    if (faces.length) await (registry ?? owned!).registerAll(faces);
    const msdf: Text2DLayoutFonts["msdf"] = {};
    for (const guid of assets.fontCssStackByGuid?.keys() ?? []) {
      const atlas = msdfAtlasFor(assets, guid);
      if (atlas) msdf[guid] = packText2DMsdfAtlas(atlas);
    }
    // A Font made from an atlas alone has no face to load.
    const requests = text2DGlyphRequests(facesOf(assets, new Set([...faces.map((face) => face.guid), ...(assets.fontMsdfJson?.keys() ?? [])])), texts);
    const table = requests.length ? measureText2DGlyphs(requests) : { glyphs: {}, pixel: {} };
    // A document without a 2D canvas measures nothing: its renderer draws the bundled face, as layout then does.
    if (!table) return null;
    return {
      fontDefaultGuid: assets.fontDefaultGuid ?? null,
      fontCssStack: assets.fontCssStack ?? "",
      fontCssStackByGuid: Object.fromEntries(assets.fontCssStackByGuid ?? []),
      fontPixelSize: assets.fontPixelSize ?? 0,
      fontPixelSizeByGuid: Object.fromEntries(assets.fontPixelSizeByGuid ?? []),
      msdf,
      table,
    };
  } finally {
    owned?.dispose();
  }
}
