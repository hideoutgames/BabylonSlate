import {
  identitySerializedTransform,
  type SerializedComponent,
  type SerializedScene,
} from "./scene";
import {
  parseSceneLayerHitTest,
  type SceneLayerHitTest,
} from "./scene-layer";
import {
  DEFAULT_RICH_TEXT_EXAMPLE,
  richTextImageGuids,
  type Rgb,
} from "./rich-text";
import { parseText2DAppearProperties, type Text2DAppearProperties } from "./text2d-appear";

export { DEFAULT_RICH_TEXT_EXAMPLE };

const DEFAULT_TEXT2D_TEXT = "Text";
const DEFAULT_TEXT2D_SIZE = 32;
const DEFAULT_TEXT2D_COLOR: Rgb = [1, 1, 1];
const DEFAULT_TEXT2D_OUTLINE_COLOR: Rgb = [0, 0, 0];

export const TEXT2D_RENDERERS = ["bitmap", "msdf"] as const;
export type Text2DRenderer = (typeof TEXT2D_RENDERERS)[number];

export const TEXT2D_ALIGNMENTS = ["left", "center", "right"] as const;
export type Text2DAlignment = (typeof TEXT2D_ALIGNMENTS)[number];

export const TEXT2D_VERTICAL_ALIGNMENTS = ["top", "center", "bottom"] as const;
export type Text2DVerticalAlignment = (typeof TEXT2D_VERTICAL_ALIGNMENTS)[number];

/** UMG's Text Block Overflow Policy: what a text does with lines its box cannot hold. */
export const TEXT2D_OVERFLOW_POLICIES = ["overflow", "clip", "ellipsis"] as const;
export type Text2DOverflowPolicy = (typeof TEXT2D_OVERFLOW_POLICIES)[number];
export const TEXT2D_OVERFLOW_POLICY_LABELS: Record<Text2DOverflowPolicy, string> = {
  overflow: "Overflow",
  clip: "Clip",
  ellipsis: "Ellipsis",
};

/**
 * Internal layout property (pixels): where a text's lines break when that is not its box width (`wrapWidth`). Layout
 * writes it on a slotted text with Auto Wrap Text off that its Overflow Policy gives its cell's box; 0 never breaks.
 */
export const TEXT2D_LINE_WRAP_KEY = "layoutLineWrap";

export const TEXT2D_COMPONENT_CLASS_IDS = [
  "2DTextComponent",
  "2DRichTextComponent",
] as const;

/** The largest Scale a pixel-font 2D Text takes. */
export const MAX_TEXT2D_PIXEL_SCALE = 64;

export type Text2DProperties = Text2DAppearProperties & {
  text: string;
  /** Only Materials with the Text domain are accepted. */
  materialGuid: string | null;
  materialUv: "text" | "glyph";
  fontAssetGuid: string | null;
  size: number;
  /** With a pixel font (a Font with a Pixel Size): the whole-number multiple of that size the text draws at; Size is unused. */
  pixelScale: number;
  color: Rgb;
  renderer: Text2DRenderer;
  outline: number;
  outlineColor: Rgb;
  alignment: Text2DAlignment;
  verticalAlignment: Text2DVerticalAlignment;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  hitTest: SceneLayerHitTest;
  /** The widest a line runs before it wraps, pixels; 0 for none (a text is as wide as its lines). */
  wrapWidth: number;
  /** A free text's box height, pixels; 0 for its lines' height. A text its slot lays out ignores it. */
  wrapHeight: number;
  /** Auto Wrap Text: a text its slot lays out wraps its lines at the width the slot gives it; off, layout never resizes it. */
  autoWrap: boolean;
  /** What the text does with lines its box cannot hold: drawn past it (default), cut at it, or ended with "…". */
  overflowPolicy: Text2DOverflowPolicy;
  /** The least width, pixels, a text its slot lays out asks for; 0 for none. A free text ignores it. */
  minDesiredWidth: number;
  /** Where lines break when not at `wrapWidth` (pixels, 0 never; `TEXT2D_LINE_WRAP_KEY`), null to break at `wrapWidth`. Written by layout only. */
  lineWrap: number | null;
};

function parseRgb(value: unknown, fallback: Rgb): Rgb {
  if (!Array.isArray(value) || value.length < 3) return [...fallback] as Rgb;
  const r = value[0];
  const g = value[1];
  const b = value[2];
  if (
    typeof r !== "number" ||
    !Number.isFinite(r) ||
    typeof g !== "number" ||
    !Number.isFinite(g) ||
    typeof b !== "number" ||
    !Number.isFinite(b)
  ) {
    return [...fallback] as Rgb;
  }
  return [r, g, b];
}

export const TEXT2D_RENDERER_LABELS: Record<Text2DRenderer, string> = {
  bitmap: "Bitmap",
  msdf: "MSDF",
};

export const TEXT2D_ALIGNMENT_LABELS: Record<Text2DAlignment, string> = {
  left: "Left",
  center: "Center",
  right: "Right",
};

export const TEXT2D_VERTICAL_ALIGNMENT_LABELS: Record<
  Text2DVerticalAlignment,
  string
> = {
  top: "Top",
  center: "Center",
  bottom: "Bottom",
};

export type Text2DMsdfStatus =
  | "ready"
  | "no-font"
  | "none"
  | "json-only"
  | "png-only";

/**
 * The Font a 2D Text or Rich Text draws with: its own, else the project's Default Font (Project Settings > Fonts);
 * null when neither is set. Every host resolves a text's CSS stack, Pixel Size and MSDF atlas from this one guid.
 */
export function text2DEffectiveFontGuid(
  fontAssetGuid: string | null | undefined,
  defaultFontGuid: string | null | undefined,
): string | null {
  return fontAssetGuid?.trim() || defaultFontGuid?.trim() || null;
}

/** Whether MSDF can draw a text whose effective Font (`text2DEffectiveFontGuid`) is `fontGuid` and has these MSDF parts. */
export function text2dMsdfStatus(
  fontGuid: string | null,
  flags: { json?: boolean; png?: boolean } | undefined,
): Text2DMsdfStatus {
  if (!fontGuid) return "no-font";
  const json = flags?.json === true;
  const png = flags?.png === true;
  if (json && png) return "ready";
  if (json) return "json-only";
  if (png) return "png-only";
  return "none";
}

/** Why MSDF is or is not available; `viaDefault` when the text has no Font of its own and follows the project's Default Font. */
export function text2dMsdfDescription(status: Text2DMsdfStatus, viaDefault = false): string {
  const font = viaDefault ? "The Default Font" : "This Font";
  switch (status) {
    case "ready":
      return viaDefault
        ? "MSDF stays crisp at any scale. It draws with the Default Font's atlas, one weight and style."
        : "MSDF stays crisp at any scale. This atlas is one weight and style.";
    case "no-font":
      return "Pick a Font, or set a Default Font in Project Settings, that has an MSDF atlas (JSON + PNG).";
    case "json-only":
      return `${font} has MSDF JSON but no atlas PNG. Import the matching PNG.`;
    case "png-only":
      return `${font} has an atlas PNG but no MSDF JSON. Import the matching JSON.`;
    default:
      return `${font} has no MSDF atlas. Open it and use Import MSDF Atlas, or Import a JSON + PNG pair.`;
  }
}

function parseText2DRenderer(value: unknown): Text2DRenderer {
  return value === "msdf" ? "msdf" : "bitmap";
}

export function resolveText2DRenderer(
  renderer: unknown,
  hasMsdfPair: boolean,
): Text2DRenderer {
  return parseText2DRenderer(renderer) === "msdf" && hasMsdfPair
    ? "msdf"
    : "bitmap";
}

function parseText2DAlignment(value: unknown): Text2DAlignment {
  return TEXT2D_ALIGNMENTS.includes(value as Text2DAlignment)
    ? (value as Text2DAlignment)
    : "left";
}

function parseText2DVerticalAlignment(
  value: unknown,
): Text2DVerticalAlignment {
  return TEXT2D_VERTICAL_ALIGNMENTS.includes(value as Text2DVerticalAlignment)
    ? (value as Text2DVerticalAlignment)
    : "center";
}

/**
 * A 2D Text's Wrap Width or Wrap Height (pixels) in layer units, at the text's own scale 1: the one conversion that
 * layout, the renderer, the transform box and the Inspector's Size share. `pixelsPerUnit` is the layer's (100 when unset).
 */
export function text2DWrapUnits(wrapPixels: number, pixelsPerUnit: number): number {
  return wrapPixels / (pixelsPerUnit > 0 ? pixelsPerUnit : 100);
}

/** The Wrap Width or Wrap Height (pixels) of a text box `units` layer units across at its own scale 1. */
export function text2DWrapPixels(units: number, pixelsPerUnit: number): number {
  return units * (pixelsPerUnit > 0 ? pixelsPerUnit : 100);
}

/**
 * The Wrap Width or Wrap Height (pixels, at least 1) that draws a 2D Text's box `drawnUnits` layer units across while
 * the text is drawn at `scale` (its own times what it inherits): what the transform box and the Inspector's Size write.
 */
export function text2DWrapForDrawnSize(drawnUnits: number, scale: number, pixelsPerUnit: number): number {
  const across = Math.abs(scale);
  return Math.max(1, across > 0 ? text2DWrapPixels(drawnUnits / across, pixelsPerUnit) : 1);
}

export function parseText2DProperties(
  value: unknown,
  options: { rich?: boolean } = {},
): Text2DProperties {
  const source =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const defaultText = options.rich ? DEFAULT_RICH_TEXT_EXAMPLE : DEFAULT_TEXT2D_TEXT;
  const size =
    typeof source.size === "number" && Number.isFinite(source.size) && source.size > 0
      ? source.size
      : DEFAULT_TEXT2D_SIZE;
  const outline =
    typeof source.outline === "number" &&
    Number.isFinite(source.outline) &&
    source.outline >= 0
      ? source.outline
      : 0;
  const wrapWidth =
    typeof source.wrapWidth === "number" &&
    Number.isFinite(source.wrapWidth) &&
    source.wrapWidth >= 0
      ? source.wrapWidth
      : 0;
  const wrapHeight =
    typeof source.wrapHeight === "number" &&
    Number.isFinite(source.wrapHeight) &&
    source.wrapHeight >= 0
      ? source.wrapHeight
      : 0;
  return {
    ...parseText2DAppearProperties(source),
    text: typeof source.text === "string" ? source.text : defaultText,
    materialGuid: typeof source.materialGuid === "string" && source.materialGuid.trim() ? source.materialGuid.trim() : null,
    materialUv: source.materialUv === "glyph" ? "glyph" : "text",
    fontAssetGuid:
      typeof source.fontAssetGuid === "string" && source.fontAssetGuid.trim()
        ? source.fontAssetGuid.trim()
        : null,
    size,
    pixelScale: typeof source.pixelScale === "number" && Number.isFinite(source.pixelScale)
      ? Math.min(MAX_TEXT2D_PIXEL_SCALE, Math.max(1, Math.round(source.pixelScale)))
      : 1,
    color: parseRgb(source.color, DEFAULT_TEXT2D_COLOR),
    renderer: parseText2DRenderer(source.renderer),
    outline,
    outlineColor: parseRgb(source.outlineColor, DEFAULT_TEXT2D_OUTLINE_COLOR),
    alignment: parseText2DAlignment(source.alignment),
    verticalAlignment: parseText2DVerticalAlignment(source.verticalAlignment),
    bold: source.bold === true,
    italic: source.italic === true,
    underline: source.underline === true,
    hitTest: parseSceneLayerHitTest(source.hitTest, "ignore"),
    wrapWidth,
    wrapHeight,
    autoWrap: source.autoWrap !== false,
    overflowPolicy: TEXT2D_OVERFLOW_POLICIES.includes(source.overflowPolicy as Text2DOverflowPolicy)
      ? (source.overflowPolicy as Text2DOverflowPolicy)
      : "overflow",
    minDesiredWidth: nonNegative(source.minDesiredWidth),
    lineWrap: typeof source[TEXT2D_LINE_WRAP_KEY] === "number" && Number.isFinite(source[TEXT2D_LINE_WRAP_KEY]) && (source[TEXT2D_LINE_WRAP_KEY] as number) >= 0
      ? source[TEXT2D_LINE_WRAP_KEY] as number
      : null,
  };
}

function nonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function componentProperties(rich: boolean): Record<string, unknown> {
  const parsed = parseText2DProperties({}, { rich });
  return {
    ...(rich ? parseText2DAppearProperties(parsed) : {}),
    text: parsed.text,
    materialGuid: parsed.materialGuid,
    materialUv: parsed.materialUv,
    fontAssetGuid: parsed.fontAssetGuid,
    size: parsed.size,
    pixelScale: parsed.pixelScale,
    color: [...parsed.color],
    renderer: parsed.renderer,
    outline: parsed.outline,
    outlineColor: [...parsed.outlineColor],
    alignment: parsed.alignment,
    verticalAlignment: parsed.verticalAlignment,
    bold: parsed.bold,
    italic: parsed.italic,
    underline: parsed.underline,
    hitTest: parsed.hitTest,
    wrapWidth: parsed.wrapWidth,
    wrapHeight: parsed.wrapHeight,
    autoWrap: parsed.autoWrap,
    overflowPolicy: parsed.overflowPolicy,
    minDesiredWidth: parsed.minDesiredWidth,
  };
}

export function createText2DComponent(id: string): SerializedComponent {
  return {
    id,
    classId: "2DTextComponent",
    properties: componentProperties(false),
    parentId: null,
    transform: identitySerializedTransform(),
  };
}

export function createRichText2DComponent(id: string): SerializedComponent {
  return {
    id,
    classId: "2DRichTextComponent",
    properties: componentProperties(true),
    parentId: null,
    transform: identitySerializedTransform(),
  };
}

function isText2DClass(classId: string): boolean {
  return (TEXT2D_COMPONENT_CLASS_IDS as readonly string[]).includes(classId);
}

export function text2dFontGuidsFromScene(
  scene: SerializedScene | null | undefined,
): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const actor of scene?.actors ?? []) {
    for (const component of actor.components) {
      if (!isText2DClass(component.classId)) continue;
      const guid = parseText2DProperties(component.properties).fontAssetGuid;
      if (!guid || seen.has(guid)) continue;
      seen.add(guid);
      found.push(guid);
    }
  }
  return found;
}

export function text2dImageGuidsFromScene(
  scene: SerializedScene | null | undefined,
): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const actor of scene?.actors ?? []) {
    for (const component of actor.components) {
      if (component.classId !== "2DRichTextComponent") continue;
      const text = parseText2DProperties(component.properties, { rich: true }).text;
      for (const guid of richTextImageGuids(text)) {
        if (seen.has(guid)) continue;
        seen.add(guid);
        found.push(guid);
      }
    }
  }
  return found;
}
