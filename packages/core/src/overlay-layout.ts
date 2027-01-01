import {
  clampOverlaySize, isOverlayContentSizedClass, isOverlayScaleSizedClass, overlayActorContentSized, OVERLAY_SURFACE_SIZE, overlayActorRootVisual, overlayClassAlwaysClips, resolveOverlayClipping, type OverlayEffectiveClipping, isOverlayElementActor, isOverlaySlotParent, isOverlaySlotParentClass, overlayActorSizesToContent, overlayButtons, type OverlayButtons, overlayContainerPadding, overlaySlotParent,
  overlaySlotParentComponent, overlaySlotSchema, overlaySlotSchemaForComponent, normalizeOverlayLayoutContainer, normalizeOverlayLayoutSlot, overlayComponentOff, overlayHolderOff, overlayNamedSlotComponent, OVERLAY_NAMED_SLOT_CLASS_ID,
  normalizeOverlayLayoutSize, resolveOverlaySlot, type OverlayLayoutContainer, type OverlayLayoutInsets, type OverlayLayoutSize, type OverlaySlotSchema,
  type ResolvedOverlaySlot,
} from "./overlay-slot";
import { identitySerializedTransform, type SerializedActor, type SerializedComponent, type SerializedTransform } from "./scene";
import {
  normalizeOverlayCanvasSlot, overlayCanvasAlignmentOffset, overlayCanvasPlace, overlayCanvasShift, overlayRotationAngle, resolveOverlayCanvasSlot, sameSceneLayerRect, type OverlayCanvasPlacement, type OverlayLayoutCanvas,
} from "./overlay-canvas-slot";
import {
  isOverlayVisibilityComponentClass, overlayActorVisibility, overlayComponentVisibility, overlayVisibilityChildrenHitTestable, overlayVisibilityDrawn,
  overlayVisibilityLaidOut, overlayVisibilitySelfHitTestable, type OverlayVisibility,
} from "./overlay-visibility";
import { parseJoystick2DProperties } from "./joystick2d";
import { parsePainter2DProperties } from "./painter2d";
import { parseText2DProperties, TEXT2D_LINE_WRAP_KEY, type Text2DProperties } from "./text2d";
import { layoutText2DComponent, resolveText2DFontFace, text2DRevealedExtent, type Text2DFontCatalog, type Text2DFontSource, type Text2DLayout } from "./text2d-layout";
import { isUIControl2DClass, parseUIControl2DProperties, UI_CONTROL_2D_CLASS_IDS } from "./ui-controls2d";
import { OVERLAY_CONTAINER_CLASSES, isVirtualizedOverlayClass, isOverlayScrollClass, parseOverlayContainerProperties, serializedVirtualizedItem, virtualizedOverlayWindow, type OverlaySafeAreaInsets, type VirtualizedItem, type VirtualizedOverlayWindow } from "./overlay-containers";
import {
  OVERLAY_GRID_TRACK_LIMIT, OVERLAY_PANEL_BOX_CLASSES, OVERLAY_SCALE_BOX_CLASS_ID, OVERLAY_SIZE_BOX_CLASS_ID,
  OVERLAY_WRAP_BOX_CLASS_ID, overlayGridTracks, overlayPanelBoxDefaults, overlayScaleBoxFactor, overlaySizeBoxAspectArea, overlaySizeBoxExtent, overlayWrapLines, parseOverlayGridPanelProperties,
  parseOverlayScaleBoxProperties, parseOverlaySizeBoxProperties, parseOverlayUniformGridProperties, parseOverlayWrapBoxProperties,
} from "./overlay-panel-boxes";
import type { ValueRange } from "./value-range";

export const OVERLAY_LAYOUT_CLASSES = ["2DScrollBoxComponent", "2DVerticalBoxComponent", "2DHorizontalBoxComponent", "2DOverlayBoxComponent", "2DSpacerComponent", OVERLAY_NAMED_SLOT_CLASS_ID, ...OVERLAY_CONTAINER_CLASSES,
  ...OVERLAY_PANEL_BOX_CLASSES] as const;
export type OverlayLayoutClassId = (typeof OVERLAY_LAYOUT_CLASSES)[number];
export function isOverlayLayoutClass(classId: string): classId is OverlayLayoutClassId { return (OVERLAY_LAYOUT_CLASSES as readonly string[]).includes(classId); }
export type OverlayLayoutRect = { x: number; y: number; width: number; height: number;
  /** Of a clip whose container stands turned: the box itself, turned by `angle` (radians) about its own centre, where the rectangle is the upright one around it. */
  turned?: { x: number; y: number; width: number; height: number; angle: number } };
/** A box's own size on one axis: its Width or Height, or its children's desired size. Fill is a slot's, never a box's. */
export type OverlayLayoutMode = "fixed" | "content";
/** A layout box's (or Spacer's) own properties, in layer units (design pixels). */
export type OverlayLayoutProperties = {
  width: number; height: number; widthMode: OverlayLayoutMode; heightMode: OverlayLayoutMode;
  gap: number; paddingLeft: number; paddingRight: number; paddingTop: number; paddingBottom: number;
  scrollX: number; scrollY: number; scrollAxis: "vertical" | "horizontal" | "both";
};
const finite = (v: unknown, fallback = 0) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
const positive = (v: unknown, fallback = 0) => Math.max(0, finite(v, fallback));
const mode = (v: unknown, fallback: OverlayLayoutMode): OverlayLayoutMode => v === "fixed" || v === "content" ? v : fallback;
/** What the lengths of a box (or Spacer) are held to by the Inspector and by a write while the game runs. */
export const OVERLAY_LAYOUT_RANGES = {
  width: { min: 0 }, height: { min: 0 }, gap: { min: 0 },
  paddingLeft: { min: 0 }, paddingRight: { min: 0 }, paddingTop: { min: 0 }, paddingBottom: { min: 0 },
  scrollX: { min: 0 }, scrollY: { min: 0 },
} as const satisfies Record<string, ValueRange>;
/** A box's (or Spacer's) properties: lengths in layer units, which are design pixels (defaults 400 × 400 for a box, 100 × 100 for a Spacer). */
export function parseOverlayLayoutProperties(value: Record<string, unknown> = {}, classId = "2DOverlayBoxComponent"): OverlayLayoutProperties {
  const spacer = classId === "2DSpacerComponent";
  const box = isOverlayLayoutClass(classId) && !spacer;
  // A Size Box has no Width or Height of its own: it is always its overrides or its content, clamped. A Named Slot is
  // always its content.
  const sizeBox = classId === OVERLAY_SIZE_BOX_CLASS_ID || classId === OVERLAY_NAMED_SLOT_CLASS_ID;
  const fixed = overlayBoxFixedAxes(classId, value.scrollAxis);
  return {
    width: positive(value.width, box ? 400 : 100), height: positive(value.height, box ? 400 : 100),
    widthMode: spacer || fixed.width ? "fixed" : sizeBox ? "content" : mode(value.widthMode, box ? "fixed" : "content"),
    heightMode: spacer || fixed.height ? "fixed" : sizeBox ? "content" : mode(value.heightMode, box ? "fixed" : "content"),
    gap: positive(value.gap),
    paddingLeft: positive(value.paddingLeft), paddingRight: positive(value.paddingRight), paddingTop: positive(value.paddingTop), paddingBottom: positive(value.paddingBottom),
    scrollX: positive(value.scrollX), scrollY: positive(value.scrollY), scrollAxis: value.scrollAxis === "horizontal" || value.scrollAxis === "both" ? value.scrollAxis : "vertical",
  };
}
/**
 * The properties a new Size Box, Scale Box, Wrap Box, Uniform Grid or Grid Panel is authored with: the box fields it
 * has (a Size Box only Padding; only a Wrap Box a Gap) and its own; undefined for any other class.
 */
export function overlayPanelBoxAuthoringProperties(classId: string): Record<string, unknown> | undefined {
  const own = overlayPanelBoxDefaults(classId);
  if (!own) return undefined;
  const { width, height, widthMode, heightMode, gap, paddingLeft, paddingRight, paddingTop, paddingBottom } = parseOverlayLayoutProperties({}, classId);
  const padding = { paddingLeft, paddingRight, paddingTop, paddingBottom };
  if (classId === OVERLAY_SIZE_BOX_CLASS_ID) return { ...padding, ...own };
  return { width, height, widthMode, heightMode, ...(classId === OVERLAY_WRAP_BOX_CLASS_ID ? { gap } : {}), ...padding, ...own };
}
/**
 * The axes on which a box is its Width or Height, its mode reading Fixed whatever is stored: its content never sizes a
 * Scroll Box along its scroll axis (it would have nothing to scroll), nor a virtualized list or grid at all.
 */
export function overlayBoxFixedAxes(classId: string, scrollAxis: unknown): { width: boolean; height: boolean } {
  if (isVirtualizedOverlayClass(classId)) return { width: true, height: true };
  if (classId !== "2DScrollBoxComponent") return { width: false, height: false };
  return { width: scrollAxis === "horizontal" || scrollAxis === "both", height: scrollAxis !== "horizontal" };
}
export type OverlayLayoutEntry = {
  actorId: string; componentId?: string; rect: OverlayLayoutRect; clip: OverlayLayoutRect | null;
  /** False when this element or an actor/component ancestor is Hidden, Collapsed or disabled, a 2D Button that is off holds it, or it is not realized. */
  interactive?: boolean;
  /**
   * False when this element or an actor/component ancestor is Hidden or Collapsed (its Visibility): it draws nothing.
   * Absent when it draws. The laid-out actors carry it as `visible: false` (actor) and `properties.visible: false` (component).
   */
  drawn?: false;
  /**
   * False when this element takes no pointer input or focus: not interactive, Not Hit-Testable itself (either kind, or
   * a component of an actor that is), or held by a Not Hit-Testable (Self and All Children) element. Absent when it does.
   */
  hitTestable?: false;
  /** Virtual items outside the viewport and overscan are neither drawn nor picked. */
  realized?: boolean;
  virtual?: VirtualizedOverlayWindow;
  /** A slot container's effective Clipping (`resolveOverlayClipping`); absent on elements that hold no slots. */
  clipping?: OverlayEffectiveClipping;
  /** A scrolling box's clamped offset and its limits, in layer units (design pixels, the unit Scroll X / Y are stored in). */
  scrollAncestors: string[]; scroll?: { x: number; y: number; maxX: number; maxY: number; axis: OverlayLayoutProperties["scrollAxis"]; viewport: OverlayLayoutRect; scaleX: number; scaleY: number };
};
export type OverlayLayoutResult = {
  actors: SerializedActor[]; entries: Map<string, OverlayLayoutEntry>;
  /**
   * Each laid-out element's drawn width and height in layer units, before rotation, by `overlayLayoutKey`; inside a
   * Scale Box, before its scale (the size its own layout gave it).
   */
  sizes: Map<string, readonly [number, number]>;
  /**
   * What each element's own X and Y scale size: its rectangle at its own scale 1 in layer units, before the scale it
   * inherits and before rotation, by `overlayLayoutKey`. 0 on an axis its own scale does not size: a free box's Content
   * axis, a Size to Content element, a slotted element layout resizes through its properties (text, controls, boxes).
   * A free actor counts only its own components, never its child actors. Its drawn size there is this times its own
   * scale times `inheritedScales`.
   */
  naturalSizes: Map<string, readonly [number, number]>;
  /** The absolute X and Y world scale each element's own scale multiplies: its spatial parent's; 1, 1 at the root and when slotted. */
  inheritedScales: Map<string, readonly [number, number]>;
  /** How each top-level actor's Canvas slot placed it, by actor id; an actor laid out where its transform has it is not here. */
  canvasPlacements: ReadonlyMap<string, OverlayCanvasPlacement>;
  /**
   * The elements Size to Content sizes, by `overlayLayoutKey`: those that ask for it and hold content. An element that
   * asks with nothing to hold keeps its own size and is not here. An actor and its root visual are one element, keyed by the actor.
   */
  contentSized: ReadonlySet<string>;
  /** The wraps each text was measured at, by `overlayLayoutKey` (`overlayTextMeasuresAlike`); one more than it compares stands for more. */
  textWraps: ReadonlyMap<string, OverlayTextWraps>;
};
/**
 * The wrap widths (0: none) a layout measured a text at, NaN for the revealed part of one. A text's words reach the
 * layout through these sizes alone.
 */
export type OverlayTextWraps = ReadonlySet<number>;
/** How texts measure their glyphs: the fonts' faces and the host's raw glyph measurements. Without a source, glyphs take the bundled face's cells, as a host without a 2D canvas draws them. */
export type OverlayLayoutText = { fonts?: Text2DFontCatalog; source?: Text2DFontSource | null };
export type OverlayLayoutOptions = {
  safeAreaInsets?: Partial<OverlaySafeAreaInsets>;
  /**
   * The virtualized item each generated actor stands for, by actor id (Play's realized items). Without it, the actors'
   * `itemIndex` and `virtualizedContainerId` properties say it (`serializedVirtualizedItem`: the editor's preview items).
   */
  virtualItems?: Readonly<Record<string, VirtualizedItem>>;
  /** A Texture's pixel size by guid: a 2D Texture's rectangle at scale 1, in layer units (design pixels). */
  textureSize?: (guid: string) => { width: number; height: number } | undefined;
  /**
   * A Sprite asset's drawn width and height at scale 1, layer units (its frame's pixels: one design pixel per texel),
   * by Sprite guid (`""` for none): what `naturalSizes` reads for an actor's Sprites. Slot layout does not read it.
   * Without it, a Sprite adds nothing to its actor's natural size.
   */
  spriteSize?: (guid: string) => { width: number; height: number };
  text?: OverlayLayoutText;
  /** Measure authored bounds even without layout components. */
  includeUnmanagedBounds?: boolean;
  /**
   * The layer's design canvas and the view it is laid out for (layer units): top-level elements follow the view by
   * their Canvas slots (`overlay-canvas-slot.ts`). Without it, or with equal rectangles, nothing moves for the view.
   */
  canvas?: OverlayLayoutCanvas;
  /**
   * What the whole document's elements decide for all of them (`overlayLayoutTraits`), when `source` is only some of its
   * trees. A top-level actor and what is under it never read or move another's, so the trees laid out apart with the
   * document's traits are laid out as in it.
   */
  traits?: OverlayLayoutTraits;
};
/** What any element of a document switches on for the whole of it. */
export type OverlayLayoutTraits = {
  /** Something is slotted, sizes to its content or is a layout box. */
  readonly layout: boolean;
  /** A Visibility other than Visible, which is laid out too, so what draws follows from it (`drawn`). */
  readonly visibility: boolean;
  /** A text that clips itself (Overflow Policy Clip) and so bounds its own drawing: its layout entry carries the clip. */
  readonly textClips: boolean;
  /** Top-level elements follow the view by their Canvas slots, and a sized one is placed by its Alignment point. */
  readonly canvas: boolean;
};
/**
 * A Rich Text's revealed portion while a Size to Revealed reveal plays: the count of its started reveal characters. The
 * runtime sets it on the component's layout properties; absent, the text is measured whole (the editor shows full reveals).
 */
export const OVERLAY_LAYOUT_REVEALED_KEY = "layoutRevealedUnits";
export const overlayLayoutKey = (actorId: string, componentId?: string): string => componentId ? `${actorId}/${componentId}` : actorId;
function intersectOverlayRects(a: OverlayLayoutRect | null, b: OverlayLayoutRect): OverlayLayoutRect {
  if (!a) return { ...b };
  const left = Math.max(a.x - a.width / 2, b.x - b.width / 2), right = Math.min(a.x + a.width / 2, b.x + b.width / 2);
  const bottom = Math.max(a.y - a.height / 2, b.y - b.height / 2), top = Math.min(a.y + a.height / 2, b.y + b.height / 2);
  return { x: (left + right) / 2, y: (bottom + top) / 2, width: Math.max(0, right - left), height: Math.max(0, top - bottom) };
}
/**
 * What two clips leave: their upright rectangles', and what they keep exactly where they stand turned alike. A turned one
 * with one that is not alike keeps only the upright rectangle, which is all a view that shows it turned can cut to.
 */
function intersectOverlayClips(a: OverlayLayoutRect | null, b: OverlayLayoutRect): OverlayLayoutRect {
  if (!a) return { ...b };
  const rect = intersectOverlayRects(a, b);
  if (!a.turned || !b.turned || Math.abs(Math.sin(a.turned.angle - b.turned.angle)) > 1e-9) return rect;
  const { angle } = b.turned, inFrame = (turned: OverlayLayoutRect) => ({ ...turned, ...turnedPoint(turned.x, turned.y, -angle) });
  const kept = intersectOverlayRects(inFrame(a.turned), inFrame(b.turned));
  return { ...rect, turned: { ...kept, ...turnedPoint(kept.x, kept.y, angle), angle } };
}
function turnedPoint(x: number, y: number, angle: number): { x: number; y: number } {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: x * c - y * s, y: x * s + y * c };
}
const sameOverlayRect = (a: OverlayLayoutRect, b: OverlayLayoutRect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
/** Whether two clips cut the same in every view: turned boxes may differ inside the same upright rectangle. */
export function sameOverlayClip(a: OverlayLayoutRect | null | undefined, b: OverlayLayoutRect | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a === b || sameOverlayRect(a, b) && (a.turned && b.turned ? a.turned.angle === b.turned.angle && sameOverlayRect(a.turned, b.turned) : !a.turned && !b.turned);
}
/** Whether a clip keeps a point: `turned`, of the rectangle that its container's own turn gives it, where it has one. */
export function overlayClipContains(clip: OverlayLayoutRect, x: number, y: number, turned: boolean): boolean {
  if (!turned || !clip.turned) return overlayRectContains(clip, x, y);
  const { x: offsetX, y: offsetY } = turnedPoint(x - clip.turned.x, y - clip.turned.y, -clip.turned.angle);
  return overlayRectContains({ ...clip.turned, x: 0, y: 0 }, offsetX, offsetY);
}
export function overlayRectContains(rect: OverlayLayoutRect, x: number, y: number): boolean {
  return rect.width > 0 && rect.height > 0 && Math.abs(x - rect.x) <= rect.width / 2 && Math.abs(y - rect.y) <= rect.height / 2;
}
type Pose = { x: number; y: number; angle: number; sx: number; sy: number };
const origin: Pose = { x: 0, y: 0, angle: 0, sx: 1, sy: 1 };
function pose(t: SerializedTransform): Pose {
  return { x: t.position[0], y: t.position[1], sx: t.scale[0], sy: t.scale[1], angle: overlayRotationAngle(t.rotation) };
}
function compose(a: Pose, b: Pose): Pose {
  const c = Math.cos(a.angle), s = Math.sin(a.angle);
  return { x: a.x + c * b.x * a.sx - s * b.y * a.sy, y: a.y + s * b.x * a.sx + c * b.y * a.sy, angle: a.angle + b.angle, sx: a.sx * b.sx, sy: a.sy * b.sy };
}
function relative(a: Pose, world: Pose): Pose {
  const c = Math.cos(a.angle), s = Math.sin(a.angle), x = world.x - a.x, y = world.y - a.y;
  return { x: (c * x + s * y) / (a.sx || 1), y: (-s * x + c * y) / (a.sy || 1), angle: world.angle - a.angle, sx: world.sx / (a.sx || 1), sy: world.sy / (a.sy || 1) };
}
/** An independent copy of a transform's position, rotation and scale. */
function copyTransform(t: SerializedTransform): SerializedTransform {
  return { position: [...t.position], rotation: [...t.rotation], scale: [...t.scale] };
}
function rectAt(world: Pose, width: number, height: number): OverlayLayoutRect {
  const c = Math.abs(Math.cos(world.angle)), s = Math.abs(Math.sin(world.angle));
  return { x: world.x, y: world.y, width: c * width * Math.abs(world.sx) + s * height * Math.abs(world.sy), height: s * width * Math.abs(world.sx) + c * height * Math.abs(world.sy) };
}
/** `rectAt` as what cuts: with the box itself where it stands neither upright nor on its side. */
function clipAt(world: Pose, width: number, height: number): OverlayLayoutRect {
  const rect = rectAt(world, width, height);
  return Math.abs(Math.sin(2 * world.angle)) < 1e-9 ? rect
    : { ...rect, turned: { x: world.x, y: world.y, width: width * Math.abs(world.sx), height: height * Math.abs(world.sy), angle: world.angle } };
}
type Size = [number, number];
type Node = {
  key: string; actor: SerializedActor; component?: SerializedComponent; classId: string; props: OverlayLayoutProperties;
  local: SerializedTransform; parent: Node | null; actualParent: Node | null; children: Node[]; proxy?: Node;
  /** Placed by its slot parent (`overlaySlotParent`, `overlaySlotParentComponent`): no layout transform of its own. */
  slotted: boolean;
  /** Its slot completed with its layout parent's defaults; set for slotted nodes. */
  slot?: ResolvedOverlaySlot;
  limits?: OverlayLayoutSize; container?: OverlayLayoutContainer;
  world?: Pose;
  /** Its rectangle in its own local units (its world scale gives the drawn size). */
  size: Size;
  /** Whether arrange rewrote its local pose: `all` for slotted nodes, `scale` for free Size to Content ones. */
  managed?: "all" | "scale";
  /** A top-level node its Canvas slot placed away from its stored position: the layout writes its position. */
  moved?: boolean;
  /** An actor's component nodes, in component order. */
  parts?: Node[];
  /** In a kept layout, an actor's: the pass that last arranged it (0: not since its copies were made), and what its parent gave it then. */
  pass: number;
  given?: Float64Array;
  givenAncestors?: readonly string[];
};

const TEXT_CLASSES: ReadonlySet<string> = new Set(["2DTextComponent", "2DRichTextComponent"]);
const SURFACE_CLASSES: ReadonlySet<string> = new Set<string>([...UI_CONTROL_2D_CLASS_IDS, "2DJoystickComponent", "2DTextureComponent", "2DMaterialComponent", "2DPanelComponent", "2DBackgroundBlurComponent", "2DTextComponent", "2DRichTextComponent", "2DPainterComponent", "SpriteComponent", "MeshComponent"]);
/** A float a resize may leave on a size it did not change. */
const SAME = 1e-9;
/** The smallest Width, Height or Radius (pixels) layout writes into a component it resizes. */
const MIN_RESIZED_PIXELS = 0.1;

/**
 * Measured text sizes by source (or none), font face, style and wrap: steady frames measure nothing. A whole layout
 * holds an object per letter, so only those a Size to Revealed reveal reads are kept, and few: a game rewrites long texts
 * (a clock, a log) many times.
 */
const textMeasureCache = new WeakMap<object, { sizes: Map<string, TextExtent>; layouts: Map<string, Text2DLayout> }>();
type TextExtent = Pick<Text2DLayout, "width" | "height">;
const NO_SOURCE = {};
const TEXT_CACHE_LIMIT = 4096;
const TEXT_LAYOUT_CACHE_LIMIT = 64;
const msdfIds = new WeakMap<object, number>();
let nextMsdfId = 0;
/** How far a text's unwrapped lines may run past its Wrap Width before the Wrap Width counts as breaking them. */
const TEXT_CAP_TOLERANCE = 1e-6;

/**
 * The wraps a kept layout notes of a text, and the widths it keeps a child actor's size at, before it starts over: a box
 * whose width animates asks for another on every frame. A whole layout asks for a few.
 */
const KEPT_WIDTHS = 16;

/** A text's properties as laying it out reads them, parsed and named once however often its size is asked. */
class MeasuredText {
  readonly properties: Record<string, unknown>;
  readonly rich: boolean;
  readonly parsed: Text2DProperties;
  private readonly text: OverlayLayoutText | undefined;
  /** Every wrap it is measured at is added here, up to one more than are compared (`overlayTextMeasuresAlike`). */
  private readonly wraps: Set<number> | undefined;
  /** What `textMeasureCache` names it by, before and after the width it wraps at. */
  private name: readonly [before: string, after: string] | null = null;

  constructor(properties: Record<string, unknown>, classId: string, options: { text?: OverlayLayoutText }, wraps?: Set<number>) {
    this.properties = properties;
    this.rich = classId === "2DRichTextComponent";
    this.parsed = parseText2DProperties(properties, { rich: this.rich });
    this.text = options.text;
    this.wraps = wraps;
  }

  /** Its measured size wrapped at `wrapWidth` (its own Wrap Width when undefined), or that of the letters `started` has revealed. */
  extent(wrapWidth: number | undefined, started?: number): TextExtent {
    const { properties, rich, parsed, text } = this, wrap = wrapWidth ?? parsed.wrapWidth;
    if (this.wraps && this.wraps.size <= KEPT_WIDTHS) this.wraps.add(started === undefined ? wrap : NaN);
    const [before, after] = this.name ??= this.names();
    const key = `${before}${wrap}${after}`;
    const owner = text?.source ?? NO_SOURCE;
    let cache = textMeasureCache.get(owner);
    if (!cache) { cache = { sizes: new Map(), layouts: new Map() }; textMeasureCache.set(owner, cache); }
    const hit = started === undefined ? cache.sizes.get(key) : undefined;
    if (hit) return hit;
    const known = cache.layouts.get(key);
    const layout = known ?? layoutText2DComponent(properties, { rich, fonts: text?.fonts, source: text?.source, wrapWidth, measure: true });
    if (started !== undefined) {
      if (!known) remember(cache.layouts, key, layout, TEXT_LAYOUT_CACHE_LIMIT);
      return text2DRevealedExtent(layout, started);
    }
    const extent = { width: layout.width, height: layout.height };
    remember(cache.sizes, key, extent, TEXT_CACHE_LIMIT);
    return extent;
  }

  private names(): [before: string, after: string] {
    const { rich, parsed } = this;
    const face = resolveText2DFontFace(parsed, this.text?.fonts);
    let msdf = 0;
    if (face.msdf) { msdf = msdfIds.get(face.msdf) ?? ++nextMsdfId; msdfIds.set(face.msdf, msdf); }
    const size = face.pixelSize > 0 ? face.pixelSize * parsed.pixelScale : parsed.size;
    return [
      `${[face.stack, face.pixelSize, msdf, rich ? 1 : 0, size, parsed.bold ? 1 : 0, parsed.italic ? 1 : 0, parsed.outline].join("\u0000")}\u0000`,
      `\u0000${parsed.wrapHeight}\u0000${parsed.text}`,
    ];
  }

  /**
   * The Wrap Width (pixels) a text laid out by its slot draws at its own desired size: its Wrap Width when that breaks
   * its lines (the maximum line width), else 0 (its unwrapped lines).
   */
  slottedWrap(): number {
    const { wrapWidth } = this.parsed;
    if (!(wrapWidth > 0)) return 0;
    return this.extent(0).width > wrapWidth + TEXT_CAP_TOLERANCE ? wrapWidth : 0;
  }

  /** `overlayTextSize` without Min Desired Width: the size of the text's lines (or its wrap box, free). */
  linesSize(width?: number, slotted = false): Size {
    const { parsed, rich } = this;
    const wrap = width !== undefined ? width : slotted ? this.slottedWrap() : parsed.wrapWidth;
    const started = this.properties[OVERLAY_LAYOUT_REVEALED_KEY];
    // The runtime sets the key only while a Size to Revealed reveal plays (`Text2DAppearRuntime.revealedUnits`).
    const extent = this.extent(width !== undefined || slotted ? wrap : undefined, rich && typeof started === "number" ? started : undefined);
    return [wrap > 0 ? wrap : extent.width, !slotted && parsed.wrapHeight > 0 ? parsed.wrapHeight : extent.height];
  }

  size(width?: number, slotted = false): Size {
    const lines = this.linesSize(width, slotted);
    if (!slotted || width !== undefined) return lines;
    // Min Desired Width only raises what a text its slot lays out asks for.
    const least = this.parsed.minDesiredWidth;
    return least > lines[0] ? [least, lines[1]] : lines;
  }
}

/** Adds an entry, dropping the oldest one past `limit`. */
function remember<T>(cache: Map<string, T>, key: string, value: T, limit: number): void {
  if (cache.size >= limit) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
}

/**
 * A 2D Text or Rich Text component's size in layer units; `width` is a width its slot gives it, at which its lines wrap.
 * Free, it is its wrap box (Wrap Width and Wrap Height) or its measured lines. `slotted` (its slot lays it out): its
 * lines' size, unwrapped unless its Wrap Width breaks them (then that width), and never its Wrap Height.
 */
export function overlayTextSize(properties: Record<string, unknown>, classId: string, options: { text?: OverlayLayoutText }, width?: number, slotted = false): Size {
  return new MeasuredText(properties, classId, options).size(width, slotted);
}

/**
 * Whether a text whose words changed from `before`'s to `after`'s, and nothing else, lays out as before: it measures the
 * same at every wrap the layout measured it at (`OverlayLayoutResult.textWraps`), as a score or a clock does whose new
 * digits are as wide as the old. The layout asked nothing else of it, so it would ask the same again and get the same.
 * False past `KEPT_WIDTHS` wraps: laying it out again costs less than comparing them all, and notes them afresh.
 */
export function overlayTextMeasuresAlike(before: Record<string, unknown>, after: Record<string, unknown>, classId: string, wraps: OverlayTextWraps | undefined, options: { text?: OverlayLayoutText }): boolean {
  if (!wraps) return true;
  if (wraps.size > KEPT_WIDTHS || wraps.has(NaN)) return false;
  const was = new MeasuredText(before, classId, options), is = new MeasuredText(after, classId, options);
  for (const wrap of wraps) {
    const a = was.extent(wrap), b = is.extent(wrap);
    if (a.width !== b.width || a.height !== b.height) return false;
  }
  return true;
}

/**
 * Measure then arrange the two authored hierarchies without changing source data, as Unreal's panels do: every element
 * reports a desired size bottom-up (`measure`), and every slot parent arranges its slotted children top-down into cells
 * by their slot data, whose fields depend on its type (`overlaySlotSchema`). Every stored length (padding, gaps, box
 * sizes, size limits, control sizes) and the result are layer units, which are design pixels; array order is layout order. A slotted element has no layout transform: its laid-out world
 * pose is its cell's position under its parent's rotation, and its world scale is its own size (a scale-sized visual)
 * or 1 (text, controls and boxes are resized instead), so it never inherits its parent's scale and never shears.
 */
/**
 * The component that lends an actor its rectangle and places its child actors (its proxy): its first root layout box
 * but a Mask. An actor without one places its child actors in one cell of its own rectangle when it is a slot parent
 * (`isOverlaySlotParent`), else leaves them free. A Switcher's entry and a list's items are such child actors.
 */
export function overlayActorLayoutProxy<C extends { id: string; classId: string; parentId?: string | null }>(components: readonly C[]): C | undefined {
  return components.find(c => !c.parentId && isOverlayLayoutClass(c.classId) && c.classId !== "2DMaskComponent");
}
/**
 * Whether a top-level actor is a sized UI element for its Canvas slot: one whose size layout can set, as a Fill slot
 * sizes it (a root layout box, a scale-sized visual, a text, a UI control, a Painter or a Joystick). Only such an
 * element stretches between its anchors, and only its Alignment counts; anything else (a Sprite, a Tilemap, a Particle,
 * a mesh, an empty or group actor) is placed by its transform's origin and follows a stretch's middle as a point.
 */
export function isOverlayCanvasSizedActor(actor: { components: readonly { classId: string; parentId?: string | null }[] }): boolean {
  return actor.components.some((c) => !c.parentId && (isOverlayLayoutClass(c.classId) && c.classId !== "2DMaskComponent" || isOverlayScaleSizedClass(c.classId)
    || TEXT_CLASSES.has(c.classId) || isUIControl2DClass(c.classId) || c.classId === "2DPainterComponent" || c.classId === "2DJoystickComponent"));
}
/** The editor's generated items by actor id (`serializedVirtualizedItem`); undefined when no actor is one. */
function serializedVirtualItems(source: readonly SerializedActor[]): Record<string, VirtualizedItem> | undefined {
  let items: Record<string, VirtualizedItem> | undefined;
  for (const actor of source) {
    const item = actor.properties ? serializedVirtualizedItem(actor.properties) : undefined;
    if (item) (items ??= {})[actor.id] = item;
  }
  return items;
}
/** The first actor of each id. */
function actorsById(source: readonly SerializedActor[]): Map<string, SerializedActor> {
  const byId = new Map<string, SerializedActor>();
  for (const actor of source) if (!byId.has(actor.id)) byId.set(actor.id, actor);
  return byId;
}
/** Slotted actors by id, slotted components by layout key. */
function slottedElements(source: readonly SerializedActor[], sourceById: ReadonlyMap<string, SerializedActor>): Set<string> {
  const slotted = new Set<string>();
  for (const actor of source) {
    if (overlaySlotParent(actor, id => sourceById.get(id))) slotted.add(actor.id);
    if (actor.components.length === 0) continue;
    const componentById = new Map(actor.components.map(c => [c.id, c]));
    for (const component of actor.components) {
      if (overlaySlotParentComponent(component, id => componentById.get(id))) slotted.add(overlayLayoutKey(actor.id, component.id));
    }
  }
  return slotted;
}
/** The canvas when its view differs from its design: only then do Canvas slots move anything for it. */
const movingCanvas = (canvas: OverlayLayoutCanvas | undefined): OverlayLayoutCanvas | undefined =>
  canvas && !sameSceneLayerRect(canvas.design, canvas.view) ? canvas : undefined;
function traitsOf(source: readonly SerializedActor[], sourceById: ReadonlyMap<string, SerializedActor>, slotted: ReadonlySet<string>, canvas: OverlayLayoutCanvas | undefined): OverlayLayoutTraits {
  const sizesToContent = (blocks: { layoutContainer?: unknown }) => normalizeOverlayLayoutContainer(blocks.layoutContainer)?.sizeToContent === true;
  const topLevel = (a: SerializedActor) => !a.parentId || a.parentId === a.id || !sourceById.has(a.parentId);
  const offCentre = (a: SerializedActor) => { const slot = normalizeOverlayCanvasSlot(a.canvasSlot); return (slot?.alignmentX ?? 0.5) !== 0.5 || (slot?.alignmentY ?? 0.5) !== 0.5; };
  return {
    layout: slotted.size > 0 || source.some(a => sizesToContent(a) || a.components.some(c => sizesToContent(c.properties) || isOverlayLayoutClass(c.classId))),
    // A 2D component's stored `visible` is not read: a laid-out copy drops it.
    visibility: source.some(a => overlayActorVisibility(a) !== "visible" || a.components.some(c => overlayComponentVisibility(c) !== "visible"
      || isOverlayVisibilityComponentClass(c.classId) && c.properties.visible === false)),
    textClips: source.some(a => a.components.some(c => TEXT_CLASSES.has(c.classId) && c.properties.overflowPolicy === "clip")),
    canvas: source.some(a => topLevel(a) && (canvas !== undefined || offCentre(a))),
  };
}
/** A copy of an actor whose transforms and component properties the layout may write. */
const layoutCopy = (a: SerializedActor): SerializedActor => ({
  ...a, transform: copyTransform(a.transform),
  components: a.components.map(c => ({ ...c, properties: { ...c.properties }, transform: c.transform ? copyTransform(c.transform) : identitySerializedTransform() })),
});
/**
 * Whether `next` stands in for `before` in a layout made with it: the same elements under the same parents, in the same
 * Named Slots, switching the same on for the document (`traitsOf`, but whether something is hidden, which only a
 * document without any layout asks). What an actor's other values say reaches the rest of the document through its own size
 * and through the slots it gives its children.
 */
function sameLayoutShape(before: SerializedActor, next: SerializedActor): boolean {
  const sizes = (blocks: { layoutContainer?: unknown } | undefined) => normalizeOverlayLayoutContainer(blocks?.layoutContainer)?.sizeToContent === true;
  const slotName = (a: SerializedActor) => normalizeOverlayLayoutSlot(a.layoutSlot)?.slotName;
  const point = (a: SerializedActor) => { const slot = normalizeOverlayCanvasSlot(a.canvasSlot); return (slot?.alignmentX ?? 0.5) !== 0.5 || (slot?.alignmentY ?? 0.5) !== 0.5; };
  return before.id === next.id && before.parentId === next.parentId && before.components.length === next.components.length && slotName(before) === slotName(next) &&
    sizes(before) === sizes(next) && point(before) === point(next) && next.components.every((component, index) => {
      const known = before.components[index]!;
      return known.id === component.id && known.classId === component.classId && (known.parentId ?? null) === (component.parentId ?? null) &&
        known.properties.slotName === component.properties.slotName && sizes(known.properties) === sizes(component.properties);
    });
}
/** Whether `next` switches on for its document what `before`, the same actor, did (`overlayLayoutTraits`), without reading the others. */
export function sameOverlayLayoutTraits(before: SerializedActor, next: SerializedActor): boolean {
  const hides = (a: SerializedActor) => overlayActorVisibility(a) !== "visible" || a.components.some(c => overlayComponentVisibility(c) !== "visible"
    || isOverlayVisibilityComponentClass(c.classId) && c.properties.visible === false);
  const clips = (a: SerializedActor) => a.components.some(c => TEXT_CLASSES.has(c.classId) && c.properties.overflowPolicy === "clip");
  return sameLayoutShape(before, next) && hides(before) === hides(next) && clips(before) === clips(next);
}
/** What an arranged child actor is given: its parent's pose, its place and size in its cell, its clip, and what its holders pass down. */
const GIVEN = 33;
/** What `source`'s elements switch on for a whole document (`OverlayLayoutOptions.traits`): a document's are any of its trees'. */
export function overlayLayoutTraits(source: readonly SerializedActor[], canvas?: OverlayLayoutCanvas): OverlayLayoutTraits {
  const sourceById = actorsById(source);
  return traitsOf(source, sourceById, slottedElements(source, sourceById), movingCanvas(canvas));
}
export function resolveOverlayLayout(source: readonly SerializedActor[], options: OverlayLayoutOptions = {}): OverlayLayoutResult {
  return layOut(source, options, false).result;
}
/** A tree's actors as they are now, in the document's order (the ones that stayed in the order they had), and the virtualized items among them. */
export type OverlayLayoutMembers = { source: readonly SerializedActor[]; virtualItems?: OverlayLayoutOptions["virtualItems"] };
/** One tree of a document as laid out, which can be laid out again in part (`keepOverlayLayout`). */
export interface KeptOverlayLayout {
  readonly result: OverlayLayoutResult;
  /**
   * Lays out again what `changed` (actors as they are now, by id) changes: those actors, all they are under, and what
   * these then place, size or clip otherwise than before. Everything else stays as it lies, to the last bit as laying
   * the whole tree out again would leave it. Returns the actors laid out again, their entries being those of
   * `result.entries` now (`result.actors` stay the ones first laid out); null when only a whole layout can tell, after which this one is of no more use. With `members`,
   * actors came or went: those that are not among them any more leave, and new ones join.
   */
  update(changed: ReadonlyMap<string, SerializedActor>, members?: OverlayLayoutMembers): ReadonlyMap<string, SerializedActor> | null;
  /** Takes `actor` for the one laid out under its id, which lies the same (`overlayTextMeasuresAlike`). */
  replace(actor: SerializedActor): void;
}
/**
 * `resolveOverlayLayout` of one tree (a top-level actor and what is under it), kept to be updated. An update holds for the
 * same options: other Texture sizes, fonts, insets, canvas, items of the actors that stay or document traits need a new layout.
 */
export function keepOverlayLayout(source: readonly SerializedActor[], options: OverlayLayoutOptions = {}): KeptOverlayLayout {
  return layOut(source, options, true);
}
function layOut(source: readonly SerializedActor[], options: OverlayLayoutOptions, keep: boolean): KeptOverlayLayout {
  const sourceById = actorsById(source);
  const slotted = slottedElements(source, sourceById);
  // Top-level elements follow the view by their Canvas slots, and a sized one is placed by its Alignment point.
  const canvas = movingCanvas(options.canvas);
  const { layout: hasLayout, visibility: visibilityStates, textClips, canvas: canvasPlaced } = options.traits ?? traitsOf(source, sourceById, slotted, canvas);
  if (!hasLayout && !visibilityStates && !textClips && !canvasPlaced && !options.includeUnmanagedBounds) return {
    result: { actors: source as SerializedActor[], entries: new Map(), sizes: new Map(), naturalSizes: new Map(), inheritedScales: new Map(), canvasPlacements: new Map(), contentSized: new Set(), textWraps: new Map() },
    update: () => null, replace: () => {},
  };
  const actors = source.map(layoutCopy);
  const nodes = new Map<string, Node>(), actorNodes = new Map<string, Node>();
  /** The nodes of an actor (a copy the layout may write) and its components, not linked yet. */
  const addNodes = (actor: SerializedActor): Node => {
    const node: Node = { key: actor.id, actor, classId: "actor", props: parseOverlayLayoutProperties({}, "actor"), local: actor.transform, parent: null, actualParent: null, children: [], parts: [], pass: 0, size: [1, 1], slotted: slotted.has(actor.id),
      // An actor and its root visual are one element: what the actor does not limit, its Class's visual does.
      limits: normalizeOverlayLayoutSize({ ...normalizeOverlayLayoutSize(overlayActorRootVisual(actor)?.properties.layoutSize), ...normalizeOverlayLayoutSize(actor.layoutSize) }),
      container: normalizeOverlayLayoutContainer(actor.layoutContainer) };
    nodes.set(node.key, node); actorNodes.set(actor.id, node);
    for (const component of actor.components) {
      const key = overlayLayoutKey(actor.id, component.id);
      const part: Node = { key, actor, component, classId: component.classId, props: parseOverlayLayoutProperties(component.properties, component.classId), local: component.transform!, parent: node, actualParent: node, children: [], pass: 0, size: [1, 1], slotted: slotted.has(key),
        limits: normalizeOverlayLayoutSize(component.properties.layoutSize), container: normalizeOverlayLayoutContainer(component.properties.layoutContainer) };
      nodes.set(key, part); node.parts!.push(part);
    }
    return node;
  };
  for (const actor of actors) addNodes(actor);
  const spatialParent = (actor: SerializedActor): Node | null => actor.parentId && actor.parentId !== actor.id ? actorNodes.get(actor.parentId) ?? null : null;
  /** Links a node to what it is under in the document, and an actor to its root box. */
  const link = (node: Node): void => {
    if (node.component) {
      const parent = node.component.parentId ? nodes.get(overlayLayoutKey(node.actor.id, node.component.parentId)) : undefined;
      node.parent = node.actualParent = parent ?? actorNodes.get(node.actor.id)!;
    } else {
      node.parent = node.actualParent = spatialParent(node.actor);
      const proxy = overlayActorLayoutProxy(node.actor.components);
      node.proxy = proxy ? nodes.get(overlayLayoutKey(node.actor.id, proxy.id)) : undefined;
      if (node.proxy) node.props = node.proxy.props;
    }
  };
  for (const node of nodes.values()) link(node);
  let virtualItems = options.virtualItems ?? serializedVirtualItems(source);
  /** Outliner children belong to their parent's root box, just like explicit component children. */
  const seat = (node: Node): void => {
    const virtual = virtualItems?.[node.actor.id];
    const virtualParent = virtual && node.parent ? nodes.get(overlayLayoutKey(node.parent.actor.id, virtual.containerId)) : undefined;
    // A child naming one of its parent actor's Named Slots goes into the first with that name (`overlayNamedSlotComponent`).
    const named = !virtualParent && node.parent
      ? overlayNamedSlotComponent(node.parent.actor.components, normalizeOverlayLayoutSlot(node.actor.layoutSlot)?.slotName) : undefined;
    const namedParent = named ? nodes.get(overlayLayoutKey(node.parent!.actor.id, named.id)) : undefined;
    if (virtualParent) node.parent = virtualParent;
    else if (namedParent) node.parent = namedParent;
    else if (node.parent?.proxy) node.parent = node.parent.proxy;
  };
  for (const node of actorNodes.values()) seat(node);
  for (const node of nodes.values()) {
    const seen = new Set([node.key]); let parent = node.parent;
    while (parent && !seen.has(parent.key)) { seen.add(parent.key); parent = parent.parent; }
    if (parent) node.parent = null; // Malformed cyclic documents remain finite.
    node.parent?.children.push(node);
  }
  // Each slotted node's slot, from the schema of the node that arranges it, its padding in layer units.
  const schemaOf = (parent: Node): OverlaySlotSchema => parent.component ? overlaySlotSchemaForComponent(parent.component, parent.actor.components) : overlaySlotSchema(parent.actor);
  const readSlot = (node: Node): void => {
    if (node.slotted && node.parent) node.slot = resolveOverlaySlot(node.component ? node.component.properties.layoutSlot : node.actor.layoutSlot, schemaOf(node.parent));
  };
  for (const node of nodes.values()) readSlot(node);
  const actorButtons = new Map<string, OverlayButtons>();
  const buttonsOf = (actor: SerializedActor): OverlayButtons => {
    let buttons = actorButtons.get(actor.id);
    if (!buttons) {
      const holdsActors = actorNodes.get(actor.id)!.children.some(c => !c.component && isOverlayElementActor(c.actor));
      actorButtons.set(actor.id, buttons = overlayButtons(actor, { parent: actor.parentId ? sourceById.get(actor.parentId) : undefined, holdsActors }));
    }
    return buttons;
  };
  // A button takes the cell a box gives it; one no box places counts only as an element (`overlayButtons`).
  const interactionOnly = (n: Node) => n.classId === "2DMaskComponent" || n.classId === "2DFocusTargetComponent"
    || n.classId === "2DButtonComponent" && !n.slotted && !buttonsOf(n.actor).elements.has(n.component!.id);
  // Helper actors (only masks, focus targets or a click area) decorate their parent and occupy no slot.
  const helperOnly = (n: Node) => n.classId === "actor" && n.children.length > 0 && n.children.every(interactionOnly);
  /** A node's own stored Visibility (`overlay-visibility.ts`). */
  const stored = (n: Node): OverlayVisibility => n.component ? overlayComponentVisibility(n.component) : overlayActorVisibility(n.actor);
  /**
   * Whether a node takes a cell: all but Collapsed (a Hidden one keeps its cell and desired size). A disabled component
   * keeps it too, as in Unreal: its Enabled only stops its input.
   */
  const visible = (n: Node) => overlayVisibilityLaidOut(stored(n));
  const off = (n: Node) => !!n.component && overlayComponentOff(n.classId, n.component.properties.enabled);
  /** Whether what `n` is seated in is a 2D Button that is off (`overlayHolderOff`): the component, or its parent actor's root visual. */
  const inOffButton = (n: Node): boolean => {
    const holder = n.component ? n.parent?.component : n.parent?.component ?? (n.parent ? visuals.get(n.parent)?.component : undefined);
    return !!holder && overlayHolderOff(holder, n.parent!.actor.components);
  };
  const participation = new Map<Node, boolean>();
  function participates(n: Node): boolean {
    const known = participation.get(n);
    if (known !== undefined) return known;
    participation.set(n, false);
    let result: boolean;
    if (!visible(n) || helperOnly(n) || interactionOnly(n)) result = false;
    else if (n.classId === "actor") result = n.children.some(participates);
    else result = isOverlayLayoutClass(n.classId) || SURFACE_CLASSES.has(n.classId) || n.classId === "2DButtonComponent" || n.classId === "2DPostProcessingPanelComponent";
    participation.set(n, result);
    return result;
  }
  /** The slotted children a node arranges in its cells. */
  const items = (n: Node) => n.children.filter(c => c.slotted && participates(c));
  /** An actor's own components that make its rectangle (an interaction-only button still has one to hold children). */
  const ownParts = (n: Node) => n.children.filter(c => c.component && !c.slotted && (participates(c) || visible(c) && isOverlaySlotParentClass(c.classId)));
  const scaleSizedActor = (n: Node) => !n.proxy && n.actor.components.some(c => isOverlayScaleSizedClass(c.classId));
  /** Each actor's root visual (`overlayActorRootVisual`): the actor's rectangle and it are one element. */
  const visuals = new Map<Node, Node>();
  const readVisual = (node: Node): void => {
    const visual = node.proxy ? undefined : overlayActorRootVisual(node.actor);
    const visualNode = visual ? nodes.get(overlayLayoutKey(node.actor.id, visual.id)) : undefined;
    if (visualNode) visuals.set(node, visualNode);
  };
  for (const node of actorNodes.values()) readVisual(node);
  const isRootVisual = (n: Node) => !!n.component && !!n.parent && n.parent.classId === "actor" && visuals.get(n.parent) === n;
  /**
   * Whether a slotted node has no size of its own (Unreal's Border and Button): a content-sized visual
   * (`isOverlayContentSizedClass`), or an actor whose root visual is one (`overlayActorContentSized`). Its desired size
   * is its content plus its Padding (`hugged`); its scale and Size to Content are not read.
   */
  const hugs = (n: Node) => n.slotted && (n.component ? !isRootVisual(n) && isOverlayContentSizedClass(n.classId) : visuals.has(n) && overlayActorContentSized(n.actor));
  /** Whether a node asks to size itself to its content: a scale-sized visual's own, an actor's on it or on its root visual. */
  const stcAsked = (n: Node) => !hugs(n) && (n.component
    ? !isRootVisual(n) && n.container?.sizeToContent === true && isOverlayScaleSizedClass(n.classId)
    : visuals.has(n) && overlayActorSizesToContent(n.actor) && (n.container?.sizeToContent === true || visuals.get(n)!.container?.sizeToContent === true));
  /** What holds an element's content: an actor's child actors and its root visual's child components, else a node's own children. */
  const contentSources = (n: Node): Node[] => { const visual = visuals.get(n); return visual ? [n, visual] : [n]; };
  const sizedByContent = new Map<Node, boolean>();
  /** Whether the node sizes itself to its slotted children: it asks to and holds some (an empty one keeps its own size). */
  const stc = (n: Node): boolean => {
    let known = sizedByContent.get(n);
    if (known === undefined) { known = stcAsked(n) && contentSources(n).some(source => items(source).length > 0); sizedByContent.set(n, known); }
    return known;
  };
  /** Whether a root component is an element of its own, which draws beside its actor's root visual, not a click area or a helper. */
  const isRootElement = (n: Node) => !!n.component && !n.component.parentId && n.component.properties.editorOnly !== true
    && (n.classId === "2DButtonComponent" ? buttonsOf(n.actor).elements.has(n.component.id) : SURFACE_CLASSES.has(n.classId) || isOverlayScaleSizedClass(n.classId));
  /**
   * Whether layout sizes an actor's root visual to its content and not the actor, which then has scale 1: the visual sits
   * apart from the actor's origin, or other elements sit beside it. Each keeps its own size and place, as the stand-ins
   * of a Prefab preview do; the content's size as the actor's scale would stretch and move them all.
   */
  const sizesVisual = (n: Node): boolean => {
    const visual = visuals.get(n);
    if (!visual || !stc(n) && !hugs(n)) return false;
    const { position: [x, y], rotation: [, , turn] } = visual.local;
    return x !== 0 || y !== 0 || turn !== 0 || n.children.some(c => c !== visual && isRootElement(c));
  };
  const isBox = (n: Node) => !!n.component && isOverlayLayoutClass(n.classId);
  const clamp = (n: Node, axis: 0 | 1, value: number) => clampOverlaySize(value, axis, n.limits);
  /** A text its slot lays out: slotted itself, or a root part of a slotted actor with neither a root box nor a scale-sized visual. */
  const layoutText = (n: Node) => TEXT_CLASSES.has(n.classId) && (n.slotted || !n.component?.parentId && !!n.parent && n.parent.classId === "actor" && n.parent.slotted && !scaleSizedActor(n.parent));
  /** A layout text with Auto Wrap Text off: its lines never wrap at the width its slot gives it, so its height does not follow it. */
  const unwrapped = (n: Node) => layoutText(n) && n.component!.properties.autoWrap === false;
  /** A text whose Overflow Policy cuts what its box cannot hold (Clip, Ellipsis): it takes its cell's box even unwrapped. */
  const overflowBoxed = (n: Node) => { const policy = n.component?.properties.overflowPolicy; return policy === "clip" || policy === "ellipsis"; };
  /**
   * Whether layout never resizes the node: a text its slot lays out with Auto Wrap Text off and Overflow Policy
   * Overflow, or an actor drawn only by such texts. It keeps its desired size in any cell and its alignment places it
   * (Fill centres it). With Clip or Ellipsis such a text takes its cell's box like any other, its lines unwrapped.
   */
  const rigid = (n: Node): boolean => {
    if (n.component) return unwrapped(n) && !overflowBoxed(n);
    if (n.proxy || scaleSizedActor(n) || stc(n)) return false;
    const parts = ownParts(n).filter(participates);
    return parts.length > 0 && parts.every(rigid) && !n.children.some(c => !c.component && !c.slotted && participates(c));
  };
  /**
   * A slotted child's final size on `axis` in a cell `avail` across, its slot padding taken off (undefined where no cell is
   * finite: measuring a content-sized parent): Fill takes the cell; any other alignment its desired size, but never more
   * than the cell (Slate's AlignChild). Size Limits then apply, so a Min may still pass the cell. A rigid node keeps its desired size.
   */
  const fit = (child: Node, axis: 0 | 1, desired: number, avail: number | undefined, fill: boolean): number => {
    if (avail === undefined || rigid(child)) return desired;
    const cell = Math.max(0, avail);
    return clamp(child, axis, fill ? cell : Math.min(desired, cell));
  };
  const textureNative = (n: Node): Size => {
    const size = n.component ? options.textureSize?.(String(n.component.properties.textureGuid ?? "")) : undefined;
    return size ? [size.width, size.height] : [OVERLAY_SURFACE_SIZE, OVERLAY_SURFACE_SIZE];
  };
  /** A scale-sized component's rectangle at scale 1: the `OVERLAY_SURFACE_SIZE` square, or a Texture's pixels. */
  const surfaceNative = (n: Node): Size => n.classId === "2DTextureComponent" ? textureNative(n) : [OVERLAY_SURFACE_SIZE, OVERLAY_SURFACE_SIZE];
  /**
   * What a slot parent insets its cell by (its container padding, layer units): a non-box parent's container Padding
   * (an actor's is its root visual's, one element with it: its own block's is not read), a box's own Padding (plus a
   * Safe Area's insets). Not a child's slot padding, which `slotPadding` and `align` take.
   */
  function containerPadding(n: Node): OverlayLayoutInsets {
    if (!isBox(n)) return overlayContainerPadding((visuals.get(n) ?? n).container);
    const p = { left: n.props.paddingLeft, top: n.props.paddingTop, right: n.props.paddingRight, bottom: n.props.paddingBottom };
    if (n.classId === "2DSafeAreaComponent") {
      const safe = parseOverlayContainerProperties(n.component?.properties);
      for (const side of ["left", "right", "top", "bottom"] as const) {
        const enabled = { left: safe.safeLeft, right: safe.safeRight, top: safe.safeTop, bottom: safe.safeBottom }[side];
        const manual = { left: safe.insetLeft, right: safe.insetRight, top: safe.insetTop, bottom: safe.insetBottom }[side];
        p[side] += manual + (safe.useSafeArea && enabled ? positive(options.safeAreaInsets?.[side]) : 0);
      }
    }
    return p;
  }
  /** A child placed in its cell: its centre and final size, and inside a Scale Box the scale it draws at. */
  type Placement = { child: Node; center: [number, number]; size: Size; scale?: Size };
  type Inner = [number | undefined, number | undefined];
  type Placed = { placements: Placement[]; content: Size };
  /** A child's slot padding along `a` (both sides, layer units): the space kept around it inside its cell. */
  const slotPadding = (s: ResolvedOverlaySlot, a: 0 | 1) => a === 0 ? s.paddingLeft + s.paddingRight : s.paddingTop + s.paddingBottom;
  /** Whether a slot's alignment on `axis` is Fill. */
  const fills = (s: ResolvedOverlaySlot, axis: 0 | 1) => (axis === 0 ? s.horizontalAlignment : s.verticalAlignment) === "fill";
  /**
   * Arrange `n`'s slotted children inside an inner box of `inner` (layout units; undefined on an axis being measured),
   * centred on the origin: each child's cell, final size and centre. `content` is the extent the children take.
   */
  function place(n: Node, inner: Inner): Placed {
    const children = items(n), placements: Placement[] = [];
    if (isVirtualizedOverlayClass(n.classId)) return { placements, content: [0, 0] };
    const schema = n.component ? overlaySlotSchemaForComponent(n.component) : null;
    if (schema?.kind === "wrap") return placeWrap(n, children, inner, schema.axis === "horizontal" ? 0 : 1);
    if (schema?.kind === "uniformGrid") return placeUniformGrid(n, children, inner);
    if (schema?.kind === "grid") return placeGrid(n, children, inner);
    if (n.classId === OVERLAY_SCALE_BOX_CLASS_ID) return placeScaled(n, children, inner);
    const axis = schema?.kind === "stack" ? schema.axis === "horizontal" ? 0 : 1 : null;
    const scroll = n.classId === "2DScrollBoxComponent";
    if (axis === null) {
      // One cell: the inner box, or the part of it a Size Box's aspect ratio bounds leave (`overlaySizeBoxAspectArea`),
      // which the child's alignment still places in the whole inner box.
      let cw = 0, ch = 0;
      const area: Inner = n.classId === OVERLAY_SIZE_BOX_CLASS_ID && inner[0] !== undefined && inner[1] !== undefined
        ? overlaySizeBoxAspectArea([inner[0], inner[1]], parseOverlaySizeBoxProperties(n.component!.properties)) : inner;
      for (const child of children) {
        const s = child.slot!, mh = slotPadding(s, 0), mv = slotPadding(s, 1);
        const natural = measure(child);
        const w = fit(child, 0, natural[0], area[0] !== undefined ? area[0] - mh : undefined, fills(s, 0));
        const h = fit(child, 1, measure(child, w)[1], area[1] !== undefined ? area[1] - mv : undefined, fills(s, 1));
        cw = Math.max(cw, w + mh); ch = Math.max(ch, h + mv);
        placements.push({ child, center: [0, 0], size: [w, h] });
      }
      const W = inner[0] ?? cw, H = inner[1] ?? ch;
      for (const placement of placements) placement.center = align(placement.child.slot!, [0, 0], [W, H], placement.size);
      return { placements, content: [cw, ch] };
    }
    const main = axis, cross = main === 0 ? 1 : 0;
    const gap = n.props.gap * Math.max(0, children.length - 1);
    const crossFill = (s: ResolvedOverlaySlot) => (cross === 0 ? s.horizontalAlignment : s.verticalAlignment) === "fill";
    const mainFill = (s: ResolvedOverlaySlot) => (main === 0 ? s.horizontalAlignment : s.verticalAlignment) === "fill";
    // A box that scrolls on its cross axis lets children pass its inner size there.
    const crossScrolls = scroll && n.props.scrollAxis === "both";
    // Main-axis desired sizes: a horizontal stack's are widths; a vertical stack's are heights at each child's width.
    const widths: number[] = [], mainSizes: number[] = [];
    for (const child of children) {
      const s = child.slot!, natural = measure(child);
      if (main === 1) {
        const avail = inner[0] !== undefined ? Math.max(0, inner[0] - slotPadding(s, 0)) : undefined;
        const w = crossScrolls ? crossFill(s) && avail !== undefined && !rigid(child) ? clamp(child, 0, Math.max(avail, natural[0])) : natural[0]
          : fit(child, 0, natural[0], avail, crossFill(s));
        widths.push(w);
        mainSizes.push(measure(child, w)[1]);
      } else {
        widths.push(natural[0]);
        mainSizes.push(natural[0]);
      }
    }
    let autoTotal = 0, fillMargins = 0, weights = 0, fillDesired = 0;
    children.forEach((child, index) => {
      const s = child.slot!;
      if (s.size === "fill") { fillMargins += slotPadding(s, main); weights += s.fillWeight; fillDesired += mainSizes[index]!; }
      else autoTotal += mainSizes[index]! + slotPadding(s, main);
    });
    const innerMain = inner[main];
    // Measuring, or a content-sized box at its desired size: Fill children take their desired size, and any extra is shared by weight.
    const contentSized = innerMain === undefined || (main === 0 ? n.props.widthMode : n.props.heightMode) === "content";
    const remaining = innerMain === undefined ? fillDesired : Math.max(0, innerMain - autoTotal - fillMargins - gap);
    const cells: number[] = children.map((child, index) => {
      const s = child.slot!;
      if (s.size !== "fill") return mainSizes[index]! + slotPadding(s, main);
      const share = weights > 0 ? s.fillWeight / weights : 0;
      return (contentSized ? mainSizes[index]! + Math.max(0, remaining - fillDesired) * share : remaining * share) + slotPadding(s, main);
    });
    const total = cells.reduce((sum, cell) => sum + cell, 0) + gap;
    let crossExtent = 0;
    const sizes: Size[] = children.map((child, index) => {
      const s = child.slot!, cellMain = cells[index]! - slotPadding(s, main);
      // Main-axis alignment only matters when the cell differs from the child (a Size Fill cell): an Auto cell is the child's desired size.
      const mainSize = fit(child, main, mainSizes[index]!, cellMain, mainFill(s));
      let w: number, h: number;
      if (main === 1) { w = widths[index]!; h = mainSize; }
      else {
        w = mainSize;
        const avail = inner[1] !== undefined ? Math.max(0, inner[1] - slotPadding(s, 1)) : undefined;
        const natural = measure(child, w)[1];
        h = crossScrolls ? crossFill(s) && avail !== undefined && !rigid(child) ? clamp(child, 1, Math.max(avail, natural)) : natural
          : fit(child, 1, natural, avail, crossFill(s));
      }
      crossExtent = Math.max(crossExtent, (main === 1 ? w : h) + slotPadding(s, cross));
      return [w, h];
    });
    const innerCross = inner[cross] ?? crossExtent;
    const crossBox = crossScrolls ? Math.max(innerCross, crossExtent) : innerCross;
    const mainBox = innerMain ?? total;
    let cursor = 0;
    children.forEach((child, index) => {
      const cell = cells[index]!;
      // The cell's centre, from the box's top or left edge.
      const along = -mainBox / 2 + cursor + cell / 2;
      cursor += cell + n.props.gap;
      const cellCenter: [number, number] = main === 0 ? [along, 0] : [0, -along];
      const cellSize: Size = main === 0 ? [cell, crossBox] : [crossBox, cell];
      // A cross-scrolling box lines its children up at its start.
      if (crossScrolls) { if (cross === 0) cellCenter[0] = -innerCross / 2 + crossBox / 2; else cellCenter[1] = innerCross / 2 - crossBox / 2; }
      placements.push({ child, center: align(child.slot!, cellCenter, cellSize, sizes[index]!), size: sizes[index]! });
    });
    return { placements, content: main === 0 ? [total, crossExtent] : [crossExtent, total] };
  }
  /**
   * A Scale Box: each child measured at its desired size, scaled by the box's Stretch to its area (less its slot padding), and
   * aligned there at its scaled size; on a Fill axis its unscaled size is what fills the area once scaled. Its content is
   * its children's unscaled desired size, so a Content axis takes that and scales by 1.
   */
  function placeScaled(n: Node, children: Node[], inner: Inner): Placed {
    const stretch = parseOverlayScaleBoxProperties(n.component!.properties), placements: Placement[] = [];
    let cw = 0, ch = 0;
    for (const child of children) {
      const s = child.slot!, mh = slotPadding(s, 0), mv = slotPadding(s, 1), natural = measure(child);
      cw = Math.max(cw, natural[0] + mh); ch = Math.max(ch, natural[1] + mv);
      const area: Size = [inner[0] !== undefined ? Math.max(0, inner[0] - mh) : natural[0], inner[1] !== undefined ? Math.max(0, inner[1] - mv) : natural[1]];
      const scale = overlayScaleBoxFactor(stretch, area, natural);
      const w = fills(s, 0) && scale[0] > 0 && !rigid(child) ? clamp(child, 0, area[0] / scale[0]) : natural[0];
      const h = fills(s, 1) && scale[1] > 0 && !rigid(child) ? clamp(child, 1, area[1] / scale[1]) : measure(child, w)[1];
      placements.push({ child, center: [0, 0], size: [w, h], scale });
    }
    const W = inner[0] ?? cw, H = inner[1] ?? ch;
    for (const placement of placements) {
      const [w, h] = placement.size, [sx, sy] = placement.scale!;
      placement.center = align(placement.child.slot!, [0, 0], [W, H], [w * sx, h * sy]);
    }
    return { placements, content: [cw, ch] };
  }
  /**
   * A Wrap Box: children in order along lines of its wrap length (its Wrap Size, else its inner size on the line axis,
   * else no wrapping while measuring a Content axis), Gap apart, lines Line Gap apart from its top-left. A line is as
   * thick as its thickest child; Fill across the line stretches a child to it, and Fill Empty Space children share what
   * their line leaves (filling it on a Fill alignment).
   */
  function placeWrap(n: Node, children: Node[], inner: Inner, main: 0 | 1): Placed {
    const cross = main === 0 ? 1 : 0, placements: Placement[] = [];
    const wrap = parseOverlayWrapBoxProperties(n.component!.properties), pad = containerPadding(n), gap = n.props.gap;
    const own = main === 0 ? n.props.widthMode === "fixed" ? n.props.width - pad.left - pad.right : undefined
      : n.props.heightMode === "fixed" ? n.props.height - pad.top - pad.bottom : undefined;
    const wrapLength = wrap.wrapSize ?? inner[main] ?? (own !== undefined ? Math.max(0, own) : Infinity);
    const naturals = children.map((child) => measure(child));
    const mains = children.map((child, index) => naturals[index]![main] + slotPadding(child.slot!, main));
    const starts = overlayWrapLines(mains, wrapLength, gap);
    const cells: number[] = [], sizes: Size[] = [], thicknesses: number[] = [];
    let mainExtent = 0, crossExtent = 0;
    starts.forEach((from, line) => {
      const to = starts[line + 1] ?? children.length;
      let used = gap * (to - from - 1), fillers = 0;
      for (let index = from; index < to; index++) { used += mains[index]!; if (children[index]!.slot!.fillEmptySpace) fillers++; }
      const share = fillers > 0 && Number.isFinite(wrapLength) ? Math.max(0, wrapLength - used) / fillers : 0;
      let thickness = 0;
      for (let index = from; index < to; index++) {
        const child = children[index]!, s = child.slot!;
        cells[index] = mains[index]! + (s.fillEmptySpace ? share : 0);
        const along = s.fillEmptySpace ? fit(child, main, naturals[index]![main], cells[index]! - slotPadding(s, main), fills(s, main)) : naturals[index]![main];
        const across = main === 0 ? measure(child, along)[1] : naturals[index]![0];
        sizes[index] = main === 0 ? [along, across] : [across, along];
        thickness = Math.max(thickness, across + slotPadding(s, cross));
      }
      for (let index = from; index < to; index++) {
        const child = children[index]!, s = child.slot!;
        sizes[index]![cross] = fit(child, cross, sizes[index]![cross], thickness - slotPadding(s, cross), fills(s, cross));
      }
      thicknesses.push(thickness);
      mainExtent = Math.max(mainExtent, used + share * fillers);
      crossExtent += thickness + (line > 0 ? wrap.lineGap : 0);
    });
    const content: Size = main === 0 ? [mainExtent, crossExtent] : [crossExtent, mainExtent];
    const W = inner[0] ?? content[0], H = inner[1] ?? content[1];
    let crossCursor = 0;
    starts.forEach((from, line) => {
      const to = starts[line + 1] ?? children.length, thickness = thicknesses[line]!;
      let cursor = 0;
      for (let index = from; index < to; index++) {
        const child = children[index]!, cell = cells[index]!;
        const center: [number, number] = main === 0 ? [-W / 2 + cursor + cell / 2, H / 2 - crossCursor - thickness / 2] : [-W / 2 + crossCursor + thickness / 2, H / 2 - cursor - cell / 2];
        placements.push({ child, center: align(child.slot!, center, main === 0 ? [cell, thickness] : [thickness, cell], sizes[index]!), size: sizes[index]! });
        cursor += cell + gap;
      }
      crossCursor += thickness + wrap.lineGap;
    });
    return { placements, content };
  }
  /**
   * A Uniform Grid: Row and Column cells of one size, the largest child (its slot padding and the grid's Slot Padding included, at least the
   * Min Desired Slot size); in a given box the cells divide it evenly. Children align inside their cell less Slot Padding.
   */
  function placeUniformGrid(n: Node, children: Node[], inner: Inner): Placed {
    const grid = parseOverlayUniformGridProperties(n.component!.properties), placements: Placement[] = [];
    const padH = grid.slotPaddingLeft + grid.slotPaddingRight, padV = grid.slotPaddingTop + grid.slotPaddingBottom;
    let columns = 0, rows = 0, cw = grid.minDesiredSlotWidth, ch = grid.minDesiredSlotHeight;
    for (const child of children) {
      const s = child.slot!;
      columns = Math.max(columns, s.column + 1); rows = Math.max(rows, s.row + 1);
      cw = Math.max(cw, measure(child)[0] + slotPadding(s, 0) + padH);
    }
    const cellW = inner[0] !== undefined && columns > 0 ? inner[0] / columns : cw;
    const widths = children.map((child) => fit(child, 0, measure(child)[0], cellW - slotPadding(child.slot!, 0) - padH, fills(child.slot!, 0)));
    children.forEach((child, index) => { ch = Math.max(ch, measure(child, widths[index])[1] + slotPadding(child.slot!, 1) + padV); });
    const cellH = inner[1] !== undefined && rows > 0 ? inner[1] / rows : ch;
    const W = inner[0] ?? cw * columns, H = inner[1] ?? ch * rows;
    children.forEach((child, index) => {
      const s = child.slot!, w = widths[index]!;
      const h = fit(child, 1, measure(child, w)[1], cellH - slotPadding(s, 1) - padV, fills(s, 1));
      const center: [number, number] = [-W / 2 + (s.column + 0.5) * cellW + (grid.slotPaddingLeft - grid.slotPaddingRight) / 2,
        H / 2 - (s.row + 0.5) * cellH + (grid.slotPaddingBottom - grid.slotPaddingTop) / 2];
      placements.push({ child, center: align(s, center, [Math.max(0, cellW - padH), Math.max(0, cellH - padV)], [w, h]), size: [w, h] });
    });
    return { placements, content: [cw * columns, ch * rows] };
  }
  /**
   * A Grid Panel: Row, Column and span cells over column and row tracks sized by `overlayGridTracks` (columns first,
   * then rows from each child's height at its width), from its top-left. Its content is every track at its content size.
   */
  function placeGrid(n: Node, children: Node[], inner: Inner): Placed {
    const grid = parseOverlayGridPanelProperties(n.component!.properties), placements: Placement[] = [];
    let columns = grid.columnFill.length, rows = grid.rowFill.length;
    for (const child of children) {
      const s = child.slot!;
      columns = Math.max(columns, Math.min(OVERLAY_GRID_TRACK_LIMIT, s.column + s.columnSpan));
      rows = Math.max(rows, Math.min(OVERLAY_GRID_TRACK_LIMIT, s.row + s.rowSpan));
    }
    const sum = (tracks: readonly number[], from = 0, count = tracks.length) => { let total = 0; for (let index = from; index < Math.min(tracks.length, from + count); index++) total += tracks[index]!; return total; };
    const columnItems = children.map((child) => ({ start: child.slot!.column, span: child.slot!.columnSpan, size: measure(child)[0] + slotPadding(child.slot!, 0) }));
    const contentColumns = overlayGridTracks(columns, grid.columnFill, columnItems);
    const columnSizes = inner[0] === undefined ? contentColumns : overlayGridTracks(columns, grid.columnFill, columnItems, inner[0], n.props.widthMode === "content");
    const widths = children.map((child) => {
      const s = child.slot!;
      return fit(child, 0, measure(child)[0], sum(columnSizes, s.column, s.columnSpan) - slotPadding(s, 0), fills(s, 0));
    });
    const rowItems = children.map((child, index) => ({ start: child.slot!.row, span: child.slot!.rowSpan, size: measure(child, widths[index])[1] + slotPadding(child.slot!, 1) }));
    const contentRows = overlayGridTracks(rows, grid.rowFill, rowItems);
    const rowSizes = inner[1] === undefined ? contentRows : overlayGridTracks(rows, grid.rowFill, rowItems, inner[1], n.props.heightMode === "content");
    const W = inner[0] ?? sum(columnSizes), H = inner[1] ?? sum(rowSizes);
    children.forEach((child, index) => {
      const s = child.slot!, w = widths[index]!;
      const cellW = sum(columnSizes, s.column, s.columnSpan), cellH = sum(rowSizes, s.row, s.rowSpan);
      const h = fit(child, 1, measure(child, w)[1], cellH - slotPadding(s, 1), fills(s, 1));
      const center: [number, number] = [-W / 2 + sum(columnSizes, 0, s.column) + cellW / 2, H / 2 - sum(rowSizes, 0, s.row) - cellH / 2];
      placements.push({ child, center: align(s, center, [cellW, cellH], [w, h]), size: [w, h] });
    });
    return { placements, content: [sum(contentColumns), sum(contentRows)] };
  }
  /** A child of `size` placed in a cell (centre and size, world units) by its alignment and slot padding; Fill clamped smaller stays centred. */
  function align(s: ResolvedOverlaySlot, center: [number, number], cell: Size, size: Size): [number, number] {
    const availW = Math.max(0, cell[0] - slotPadding(s, 0)), availH = Math.max(0, cell[1] - slotPadding(s, 1));
    const x = center[0] + (s.paddingLeft - s.paddingRight) / 2 + (s.horizontalAlignment === "left" ? (size[0] - availW) / 2 : s.horizontalAlignment === "right" ? (availW - size[0]) / 2 : 0);
    const y = center[1] + (s.paddingBottom - s.paddingTop) / 2 + (s.verticalAlignment === "top" ? (availH - size[1]) / 2 : s.verticalAlignment === "bottom" ? (size[1] - availH) / 2 : 0);
    return [x, y];
  }

  const natural = new Map<Node, Size>(), atWidth = new Map<Node, Map<number, Size>>();
  /** Each text as its properties say now (`resizeComponent` writes them). */
  const canvasPlacements = new Map<string, OverlayCanvasPlacement>();
  const texts = new Map<Node, MeasuredText>(), textWraps = new Map<string, Set<number>>();
  const textOf = (n: Node): MeasuredText => {
    let text = texts.get(n);
    if (!text) {
      let wraps = textWraps.get(n.key);
      if (!wraps) textWraps.set(n.key, wraps = new Set());
      texts.set(n, text = new MeasuredText(n.component!.properties, n.classId, options, wraps));
    }
    return text;
  };
  /** A node's desired size in layer units, as a slotted element: no scale of its own. With `width`, its height at that width (height-for-width). */
  function measure(n: Node, width?: number): Size {
    const own = natural.get(n) ?? (() => { const value = desired(asStored(n), undefined); natural.set(n, value); return value; })();
    if (width === undefined || rigid(n) || n.component && unwrapped(n) || Math.abs(width - own[0]) <= SAME) return own;
    let byWidth = atWidth.get(n);
    if (!byWidth) { byWidth = new Map(); atWidth.set(n, byWidth); }
    const known = byWidth.get(width);
    if (known) return known;
    const value = desired(asStored(n), width);
    byWidth.set(width, value);
    return value;
  }
  /** What a cell parent's (or a Size to Content visual's) children ask for, with its container padding. */
  function contentSize(n: Node, width: number | undefined): Size {
    const pad = containerPadding(n);
    const inner = width !== undefined ? Math.max(0, width - pad.left - pad.right) : undefined;
    const { content } = place(n, [inner, undefined]);
    return [content[0] + pad.left + pad.right, content[1] + pad.top + pad.bottom];
  }
  /** What a Size to Content element's content asks for: the largest of its content sources that hold any (`contentSources`). */
  function elementContent(n: Node, width: number | undefined): Size {
    let w = 0, h = 0;
    for (const source of contentSources(n)) {
      if (items(source).length === 0) continue;
      const size = contentSize(source, width);
      w = Math.max(w, size[0]); h = Math.max(h, size[1]);
    }
    return [w, h];
  }
  /**
   * A content-sized element's desired size (`hugs`): its content as Size to Content measures it (`elementContent`), or,
   * holding nothing, its Padding alone, so an empty one is 0 × 0.
   */
  function hugged(n: Node, width: number | undefined): Size {
    if (contentSources(n).some(source => items(source).length > 0)) return elementContent(n, width);
    const pad = containerPadding(n);
    return [pad.left + pad.right, pad.top + pad.bottom];
  }
  function desired(n: Node, width: number | undefined): Size {
    const result = ((): Size => {
      if (hugs(n)) return hugged(n, width);
      if (n.classId === "actor") {
        if (n.proxy) return measure(n.proxy, width);
        if (stc(n)) return elementContent(n, width);
        const parts = ownParts(n);
        if (scaleSizedActor(n)) {
          const nat = actorNative(n);
          return [Math.abs(n.local.scale[0]) * nat[0], Math.abs(n.local.scale[1]) * nat[1]];
        }
        let w = 0, h = 0;
        for (const part of [...parts, ...n.children.filter(c => !c.component && !c.slotted && participates(c))]) {
          // A child actor's stored scale: its copy may hold the one an earlier pass of a kept layout wrote.
          const { scale } = part.component ? part.local : sourceById.get(part.actor.id)!.transform;
          const sx = Math.abs(scale[0]) || 1, sy = Math.abs(scale[1]) || 1;
          const size = part.component ? measure(part, width !== undefined && resizable(part) ? width / sx : undefined) : measure(part);
          w = Math.max(w, size[0] * sx); h = Math.max(h, size[1] * sy);
        }
        return [width ?? w, h];
      }
      const p = n.component!.properties;
      if (n.classId === "2DSpacerComponent") return [n.props.width, n.props.height];
      if (n.classId === OVERLAY_SIZE_BOX_CLASS_ID) {
        // Its overrides, else its content (at the width it takes) clamped by its Min and Max Desired sizes.
        const box = parseOverlaySizeBoxProperties(p);
        const w = width ?? box.widthOverride ?? overlaySizeBoxExtent(contentSize(n, undefined)[0], undefined, box.minDesiredWidth, box.maxDesiredWidth);
        return [w, box.heightOverride ?? overlaySizeBoxExtent(contentSize(n, w)[1], undefined, box.minDesiredHeight, box.maxDesiredHeight)];
      }
      if (isBox(n)) {
        const fixedW = n.props.widthMode === "fixed", fixedH = n.props.heightMode === "fixed";
        const w = width ?? (fixedW ? n.props.width : undefined);
        if (fixedH && w !== undefined) return [w, n.props.height];
        const content = contentSize(n, w);
        return [w ?? content[0], fixedH ? n.props.height : content[1]];
      }
      if (TEXT_CLASSES.has(n.classId)) return textOf(n).size(width, layoutText(n));
      if (isUIControl2DClass(n.classId)) { const control = parseUIControl2DProperties(n.classId, p); return [width ?? control.width, control.height]; }
      if (n.classId === "2DJoystickComponent") { const diameter = parseJoystick2DProperties(p).radius * 2; return [width ?? diameter, diameter]; }
      if (n.classId === "2DPainterComponent") { const painter = parsePainter2DProperties(p); return [width ?? painter.width, painter.height]; }
      if (stc(n)) return elementContent(n, width);
      // A lone Focus Target is a 2D Button's 100 px square; a 3D mesh's unit is one layer pixel.
      const nat = isOverlayScaleSizedClass(n.classId) ? surfaceNative(n)
        : n.classId === "2DFocusTargetComponent" ? [OVERLAY_SURFACE_SIZE, OVERLAY_SURFACE_SIZE] : [1, 1];
      return [width ?? nat[0] * Math.abs(n.local.scale[0]), nat[1] * Math.abs(n.local.scale[1])];
    })();
    return [width ?? clamp(n, 0, result[0]), clamp(n, 1, result[1])];
  }
  /** A scale-sized actor's rectangle at scale 1: what its own components draw, or its root visual alone where its content sizes that. */
  function actorNative(n: Node): Size {
    let w = 0, h = 0;
    for (const part of stc(n) || hugs(n) ? [visuals.get(n)!] : ownParts(n)) {
      const nat = isOverlayScaleSizedClass(part.classId) ? surfaceNative(part) : part.classId === "2DButtonComponent" ? [OVERLAY_SURFACE_SIZE, OVERLAY_SURFACE_SIZE] : measure(part);
      w = Math.max(w, nat[0] * Math.abs(part.local.scale[0])); h = Math.max(h, nat[1] * Math.abs(part.local.scale[1]));
    }
    return [w || 1, h || 1];
  }
  /** Components that take a size by their own properties (text boxes, controls, Painters, Joysticks). */
  const resizable = (n: Node) => TEXT_CLASSES.has(n.classId) || isUIControl2DClass(n.classId) || n.classId === "2DPainterComponent" || n.classId === "2DJoystickComponent";
  /**
   * Give a sized component `size` (its local units) through its own properties, which store pixels (a text's wraps, a
   * control's or Painter's Width and Height, a Joystick's Radius); returns what it then is.
   */
  function resizeComponent(n: Node, size: Size): Size {
    const p = n.component!.properties, current = measure(n);
    if (TEXT_CLASSES.has(n.classId)) {
      // A text its slot lays out draws its lines at the width it is given (unwrapped, or at its Wrap Width, at its own
      // desired width), in a box as high as its lines unless a Fill gives it more: its authored Wrap Height is not read.
      // With Auto Wrap Text off its box is that width but its lines break where they would at its desired size
      // (`TEXT2D_LINE_WRAP_KEY` when the two differ), so Clip and Ellipsis cut them at its box.
      const text = textOf(n), { parsed } = text;
      const own = text.slottedWrap();
      const linesWidth = text.linesSize(undefined, true)[0];
      const wrap = Math.abs(size[0] - linesWidth) > SAME ? Math.max(0, size[0]) : own;
      if (parsed.autoWrap === false && Math.abs(wrap - own) > SAME) p[TEXT2D_LINE_WRAP_KEY] = own;
      else delete p[TEXT2D_LINE_WRAP_KEY];
      const lines = measure(n, size[0])[1];
      const height = Math.abs(size[1] - lines) > SAME ? Math.max(0, size[1]) : 0;
      if (Math.abs(wrap - parsed.wrapWidth) > SAME) p.wrapWidth = wrap;
      if (Math.abs(height - parsed.wrapHeight) > SAME) p.wrapHeight = height;
      // Its properties are the laid-out ones now: asked again, it is read again.
      texts.delete(n);
      return size;
    }
    if (n.classId === "2DJoystickComponent") {
      const radius = Math.min(size[0], size[1]) / 2;
      if (Math.abs(radius * 2 - current[0]) > SAME) p.radius = Math.max(MIN_RESIZED_PIXELS, radius);
      return [radius * 2, radius * 2];
    }
    if (Math.abs(size[0] - current[0]) > SAME) p.width = Math.max(MIN_RESIZED_PIXELS, size[0]);
    if (Math.abs(size[1] - current[1]) > SAME) p.height = Math.max(MIN_RESIZED_PIXELS, size[1]);
    return size;
  }

  /**
   * Each 2D Mask at work with the actor it decorates (a mask-only helper actor decorates its spatial parent): one that
   * is Hidden or Collapsed, by itself or by what holds it short of that actor, does nothing.
   */
  const masks: Array<[Node, Node]> = [];
  for (const mask of nodes.values()) {
    if (mask.classId !== "2DMaskComponent" || !visible(mask)) continue;
    let owner = actorNodes.get(mask.actor.id);
    if (owner && helperOnly(owner) && owner.actualParent) owner = owner.actualParent;
    let shown = true;
    for (let at: Node | null = mask; at && at !== owner; at = at.actualParent) shown &&= overlayVisibilityDrawn(stored(at));
    if (owner && shown) masks.push([mask, owner]);
  }
  /**
   * The actors a Mask decorates and their components: what they hold counts as inside a Clip container, so an Inherit
   * container there clips, as inside a Scroll Box or Mask Panel. Their own Clipping resolves from outside the Mask.
   */
  const maskOwners = new Set<Node>();
  for (const [, owner] of masks) for (const node of nodes.values()) if (node.actor === owner.actor) maskOwners.add(node);
  const entries = new Map<string, OverlayLayoutEntry>();
  /** Whether what each arranged node holds may take pointer input (`overlayVisibilityChildrenHitTestable` down its chain). */
  const holdsHitTestable = new Map<Node, boolean>();
  const drawnSizes = new Map<string, readonly [number, number]>();
  const naturalSizes = new Map<string, readonly [number, number]>();
  const inheritedScales = new Map<string, readonly [number, number]>();
  const arranged = new Set<string>();
  /** A free actor's own components' extent at its scale 1: what its own scale sizes, its child actors aside. */
  const ownExtent = (n: Node): Size => {
    let w = 0, h = 0;
    for (const part of ownParts(n)) {
      if (!participates(part)) continue;
      let size: Size;
      if (part.classId === "SpriteComponent") {
        // A Sprite draws its asset's quad, which slot layout does not measure.
        const sprite = options.spriteSize?.(typeof part.component?.properties.assetGuid === "string" ? part.component.properties.assetGuid : "");
        if (!sprite) continue;
        size = [sprite.width, sprite.height];
      } else size = measure(part);
      w = Math.max(w, size[0] * Math.abs(part.local.scale[0])); h = Math.max(h, size[1] * Math.abs(part.local.scale[1]));
    }
    return [w, h];
  };
  /**
   * Lay a slotted node out at `world` (centre and rotation from its cell, `center` an offset in world units) with `size`
   * (layout units). `scale` is the layout scale of the space it is laid out in: 1 at the top, a Scale Box's (times its
   * own) inside one, so the node and everything it holds draws at that scale while laying out in its unscaled units.
   * `mirror` (1 or -1 per axis) flips it in place: a top-level element its anchors stretch keeps the sign of its scale.
   */
  function arrangeSlotted(n: Node, parentWorld: Pose, center: [number, number], size: Size, clip: OverlayLayoutRect | null, scrollAncestors: string[], realized: boolean, mode: OverlayEffectiveClipping, layoutScale: Size, mirror: Size = [1, 1]) {
    if (lies(n, parentWorld, center, size, clip, scrollAncestors, realized, mode, layoutScale)) return;
    const sx = parentWorld.sx || 1, sy = parentWorld.sy || 1;
    const at = compose(parentWorld, { ...origin, x: center[0] / sx, y: center[1] / sy });
    let local: Size = size, scale: Size = [1, 1];
    if (n.component) {
      if (isOverlayScaleSizedClass(n.classId)) { const nat = surfaceNative(n); local = nat; scale = [size[0] / nat[0], size[1] / nat[1]]; }
      else if (resizable(n)) local = resizeComponent(n, size);
    } else if (!n.proxy && !sizesVisual(n)) {
      if (scaleSizedActor(n)) { const nat = actorNative(n); local = nat; scale = [size[0] / nat[0], size[1] / nat[1]]; }
      else {
        // Resize what the actor draws to the size it is given, through each part's own properties.
        const nat = measure(n);
        for (const part of ownParts(n)) {
          if (!resizable(part) || !participates(part)) continue;
          const px = Math.abs(part.local.scale[0]) || 1, py = Math.abs(part.local.scale[1]) || 1, have = measure(part);
          const want: Size = rigid(part) ? have : [Math.abs(size[0] - nat[0]) > SAME ? size[0] / px : have[0], Math.abs(size[1] - nat[1]) > SAME ? size[1] / py : have[1]];
          // A text is always laid out (`resizeComponent`): its slot decides its wrap, never its authored Wrap Height.
          if (layoutText(part) || Math.abs(want[0] - have[0]) > SAME || Math.abs(want[1] - have[1]) > SAME) {
            const after = resizeComponent(part, want);
            natural.set(part, after); atWidth.delete(part);
          }
        }
      }
    }
    n.managed = "all";
    // Only an image-like visual's own scale sizes it in a slot (its stored scale is its size); it inherits none.
    const scaleSized = !hugs(n) && (n.component ? isOverlayScaleSizedClass(n.classId) : !n.proxy && !sizesVisual(n) && scaleSizedActor(n));
    naturalSizes.set(n.key, scaleSized ? local : [0, 0]);
    inheritedScales.set(n.key, [1, 1]);
    arrange(n, { x: at.x, y: at.y, angle: parentWorld.angle, sx: mirror[0] * scale[0] * layoutScale[0], sy: mirror[1] * scale[1] * layoutScale[1] }, local, clip, scrollAncestors, realized, mode, layoutScale);
  }
  /**
   * `clip` bounds what `n` draws (its clipping ancestors' rectangles intersected); `mode` is the effective Clipping of the
   * nearest slot container holding it, which an Inherit container takes. `layoutScale` is the layout scale of its space
   * (`arrangeSlotted`): its world units over its layout units, in which container and slot padding and its children's sizes count.
   */
  function arrange(n: Node, world: Pose, localSize: Size, clip: OverlayLayoutRect | null, scrollAncestors: string[], realized: boolean, mode: OverlayEffectiveClipping, layoutScale: Size) {
    if (arranged.has(n.key)) return;
    arranged.add(n.key);
    n.pass = pass;
    n.world = world;
    n.size = localSize;
    const rect = rectAt(world, localSize[0], localSize[1]);
    const parentEntry = n.parent ? entries.get(n.parent.key) : undefined, state = stored(n);
    // Hidden and Collapsed reach everything a node holds; Not Hit-Testable (Self and All Children) everything it holds
    // too, Self Only its own visuals (an actor's: its components) alone. A disabled component still draws, but takes no input.
    const drawn = overlayVisibilityDrawn(state) && parentEntry?.drawn !== false;
    const interactive = realized && drawn && !off(n) && !inOffButton(n) && parentEntry?.interactive !== false;
    const parentHolds = !n.parent || holdsHitTestable.get(n.parent) !== false;
    const ownerSelf = !n.component || stored(actorNodes.get(n.actor.id)!) !== "selfHitTestInvisible";
    const hitTestable = interactive && parentHolds && overlayVisibilitySelfHitTestable(state) && ownerSelf;
    holdsHitTestable.set(n, interactive && parentHolds && overlayVisibilityChildrenHitTestable(state));
    const entry: OverlayLayoutEntry = { actorId: n.actor.id, ...(n.component ? { componentId: n.component.id } : {}), rect, clip, scrollAncestors, realized,
      interactive, ...(drawn ? {} : { drawn: false as const }), ...(hitTestable ? {} : { hitTestable: false as const }) };
    entries.set(n.key, entry);
    const [lsx, lsy] = layoutScale;
    // A Scale Box with no room draws at scale 0, where a world size of 0 is 0 layout units rather than 0 / 0.
    const perX = lsx || 1, perY = lsy || 1;
    drawnSizes.set(n.key, [localSize[0] * Math.abs(world.sx) / perX, localSize[1] * Math.abs(world.sy) / perY]);
    if (isBox(n)) { n.component!.properties.layoutResolvedWidth = localSize[0]; n.component!.properties.layoutResolvedHeight = localSize[1]; }
    if (n.classId === "2DPanelComponent") {
      // Every panel slices for the size it draws: its own world scale, whichever actor or component holds it. Inside a
      // Scale Box it slices for its unscaled size, so its borders scale with the rest of what the box holds.
      n.component!.properties.layoutDestWidth = Math.abs(world.sx) / perX;
      n.component!.properties.layoutDestHeight = Math.abs(world.sy) / perY;
    }
    let childClip = clip, ancestors = scrollAncestors, childMode = mode;
    // The node's rectangle in world units, its padded inner box (padding counts in layout units), and that box's centre.
    const absX = Math.abs(world.sx) || 1, absY = Math.abs(world.sy) || 1;
    // A zero scale (an empty content-sized element) is a zero box: its children get no room.
    const W = localSize[0] * Math.abs(world.sx), H = localSize[1] * Math.abs(world.sy), pad = containerPadding(n);
    const innerW = Math.max(0, W - (pad.left + pad.right) * lsx), innerH = Math.max(0, H - (pad.top + pad.bottom) * lsy);
    const innerCenter: [number, number] = [(pad.left - pad.right) * lsx / 2, (pad.bottom - pad.top) * lsy / 2];
    const proxied = !!n.proxy;
    if (proxied) {
      // A root box lends the actor its rectangle; the actor's children belong to it.
      const proxy = n.proxy!;
      arrange(proxy, compose(world, pose(proxy.local)), localSize, childClip, ancestors, realized, childMode, layoutScale);
    }
    const slotParent = !proxied && (n.component ? isOverlaySlotParentClass(n.classId) : isOverlaySlotParent(n.actor));
    if (maskOwners.has(n)) childMode = "clip";
    if (slotParent && hasLayout) {
      const virtual = isVirtualizedOverlayClass(n.classId);
      const scroll = isOverlayScrollClass(n.classId);
      const children = items(n);
      let scrollX = 0, scrollY = 0;
      const placed = virtual ? { placements: [] as Placement[], content: [0, 0] as Size } : place(n, [innerW / perX, innerH / perY]);
      const placements = placed.placements;
      // Clipping: one that always clips does so below (its padded box); a Clip container bounds what it holds by its
      // full laid-out rectangle, padding aside, and its own visual (the actor's own parts) keeps its incoming clip.
      const effective = overlayClassAlwaysClips(n.classId) ? "clip" : resolveOverlayClipping(n.container?.clipping, mode);
      entry.clipping = effective;
      if (effective === "clip" && !overlayClassAlwaysClips(n.classId)) childClip = intersectOverlayClips(clip, clipAt(world, localSize[0], localSize[1]));
      childMode = maskOwners.has(n) ? "clip" : effective;
      const virtualWindow = virtual ? virtualizedOverlayWindow(n.classId, n.component?.properties ?? {}, innerW / absX, innerH / absY, children.length) : undefined;
      if (virtualWindow) entry.virtual = virtualWindow;
      if (scroll) {
        // A Scroll Box stacks from its start, so its content may run past its inner box on its scroll axis.
        const contentW = virtualWindow ? virtualWindow.contentWidth * absX : Math.max(innerW, placed.content[0] * lsx);
        const contentH = virtualWindow ? virtualWindow.contentHeight * absY : Math.max(innerH, placed.content[1] * lsy);
        const axis = n.classId === "2DVirtualizedGridComponent" ? "vertical" : n.props.scrollAxis;
        const maxX = axis === "vertical" ? 0 : Math.max(0, contentW - innerW) / absX, maxY = axis === "horizontal" ? 0 : Math.max(0, contentH - innerH) / absY;
        scrollX = Math.min(n.props.scrollX, maxX); scrollY = Math.min(n.props.scrollY, maxY);
        const inner = compose(world, { ...origin, x: innerCenter[0] / (world.sx || 1), y: innerCenter[1] / (world.sy || 1) });
        const viewport = rectAt(inner, innerW / absX, innerH / absY);
        entry.scroll = { x: scrollX, y: scrollY, maxX, maxY, axis, viewport, scaleX: absX, scaleY: absY };
        childClip = intersectOverlayClips(clip, clipAt(inner, innerW / absX, innerH / absY));
        ancestors = [...ancestors, n.key];
      }
      if (n.classId === "2DMaskPanelComponent") {
        childClip = intersectOverlayClips(clip, clipAt(compose(world, { ...origin, x: innerCenter[0] / (world.sx || 1), y: innerCenter[1] / (world.sy || 1) }), innerW / absX, innerH / absY));
      }
      const offsetX = innerCenter[0] - scrollX * absX, offsetY = innerCenter[1] + scrollY * absY;
      const done = new Set<Node>();
      for (const placement of placements) {
        done.add(placement.child);
        const scale: Size = placement.scale ? [lsx * placement.scale[0], lsy * placement.scale[1]] : layoutScale;
        arrangeSlotted(placement.child, world, [placement.center[0] * lsx + offsetX, placement.center[1] * lsy + offsetY], placement.size, childClip, ancestors, realized, childMode, scale);
      }
      if (virtualWindow) {
        const p = parseOverlayContainerProperties(n.component?.properties);
        const gap = Math.min(1_000_000, n.props.gap) * absX;
        const itemW = p.itemWidth * absX, itemH = p.itemHeight * absY, gapY = Math.min(1_000_000, n.props.gap) * absY;
        children.forEach((child, position) => {
          const index = virtualItems?.[child.actor.id]?.index ?? position;
          const column = index % virtualWindow.columns, row = Math.floor(index / virtualWindow.columns);
          const x = -innerW / 2 + column * (itemW + gap) + itemW / 2, y = innerH / 2 - row * (itemH + gapY) - itemH / 2;
          const itemRealized = realized && index >= virtualWindow.first && index < virtualWindow.end;
          done.add(child);
          // Generated items keep their own size, centred in their item cell.
          arrangeSlotted(child, world, [x + offsetX, y + offsetY], measure(child), childClip, ancestors, itemRealized, childMode, layoutScale);
        });
      }
      // Slotted children that take no cell (hidden, or drawing nothing) keep their size at the inner box's centre.
      for (const child of n.children) if (child.slotted && !done.has(child)) arrangeSlotted(child, world, [offsetX, offsetY], measure(child), childClip, ancestors, realized, childMode, layoutScale);
    }
    for (const child of n.children) {
      if (child.slotted || child === n.proxy) continue;
      // An actor's own components draw its own visual: its own Clipping never clips them.
      free(child, world, n.classId === "actor" && child.component ? clip : childClip, ancestors, realized, childMode, layoutScale);
    }
  }
  /** A free node: placed by its own transform under its parent (which carries the layout scale), sized by what it draws. */
  function free(n: Node, parentWorld: Pose, clip: OverlayLayoutRect | null, scrollAncestors: string[], realized: boolean, mode: OverlayEffectiveClipping, layoutScale: Size) {
    if (lies(n, parentWorld, null, null, clip, scrollAncestors, realized, mode, layoutScale) || arranged.has(n.key)) return;
    let world = compose(parentWorld, pose(n.local));
    const absX = Math.abs(world.sx) || 1, absY = Math.abs(world.sy) || 1;
    let local: Size;
    const owner = n.component && n.parent && sizesVisual(n.parent) ? n.parent : undefined;
    if (owner && (isRootVisual(n) || n.classId === "2DButtonComponent" && interactionOnly(n))) {
      // At its own place, the visual draws at the size layout gave its actor, and a click area beside it grows with it.
      const nat = actorNative(owner);
      world = { ...world, sx: world.sx * owner.size[0] / nat[0], sy: world.sy * owner.size[1] / nat[1] };
      n.managed = "scale";
      local = surfaceNative(n);
    } else if (stc(n) && hasLayout) {
      // Size to Content: its drawn size is its children's, about its centre; its stored scale is not read.
      const size = measure(n);
      const nat = n.component ? surfaceNative(n) : sizesVisual(n) ? size : actorNative(n);
      world = { ...world, sx: (Math.sign(world.sx) || 1) * size[0] / nat[0] * layoutScale[0], sy: (Math.sign(world.sy) || 1) * size[1] / nat[1] * layoutScale[1] };
      n.managed = "scale";
      local = nat;
    } else if (n.classId === "actor") {
      if (n.proxy) local = freeBoxSize(n.proxy, absX / layoutScale[0], absY / layoutScale[1]);
      else if (scaleSizedActor(n)) local = actorNative(n);
      else { const size = measure(n); local = [size[0], size[1]]; }
    } else if (isBox(n)) local = freeBoxSize(n, absX / layoutScale[0], absY / layoutScale[1]);
    else if (isOverlayScaleSizedClass(n.classId)) local = surfaceNative(n);
    else if (n.classId === "2DButtonComponent" || n.classId === "2DFocusTargetComponent") local = [OVERLAY_SURFACE_SIZE, OVERLAY_SURFACE_SIZE];
    else if (!resizable(n) && !TEXT_CLASSES.has(n.classId)) local = [1, 1];
    else local = measure(n);
    if (!n.parent && n.classId === "actor" && canvasPlaced) {
      const placed = placeOnCanvas(n, world, local, clip, scrollAncestors, realized, mode, layoutScale);
      if (!placed) return;
      world = placed;
    }
    // A Content axis of a box is its content whatever its scale; Size to Content ignores its scale.
    const box = n.classId === "actor" ? n.proxy : isBox(n) ? n : undefined;
    const natural: Size = n.managed === "scale" ? [0, 0]
      : box ? [box.props.widthMode === "fixed" ? local[0] : 0, box.props.heightMode === "fixed" ? local[1] : 0]
      : n.classId === "actor" && !scaleSizedActor(n) ? ownExtent(n) : local;
    naturalSizes.set(n.key, natural);
    inheritedScales.set(n.key, [Math.abs(parentWorld.sx), Math.abs(parentWorld.sy)]);
    arrange(n, world, local, clip, scrollAncestors, realized, mode, layoutScale);
  }
  /**
   * A top-level actor on the canvas (`overlay-canvas-slot.ts`): a sized element's stored position is its Alignment
   * point, the rest its origin; on the design canvas that pose is where it sits, and its Canvas slot moves it (or, for
   * a sized element on a stretched axis, resizes it as a Fill slot would) for the view. Returns the world pose to
   * arrange it at, or undefined when it was laid out here (stretched).
   */
  function placeOnCanvas(n: Node, world: Pose, local: Size, clip: OverlayLayoutRect | null, scrollAncestors: string[], realized: boolean, mode: OverlayEffectiveClipping, layoutScale: Size): Pose | undefined {
    const slot = resolveOverlayCanvasSlot(n.actor.canvasSlot, options.canvas?.rootAnchor);
    const sized = isOverlayCanvasSizedActor(n.actor);
    const size: Size = [local[0] * Math.abs(world.sx), local[1] * Math.abs(world.sy)];
    const offset = sized ? overlayCanvasAlignmentOffset(size, slot.alignment, world.angle) : [0, 0];
    const design: [number, number] = [world.x + offset[0], world.y + offset[1]];
    canvasPlacements.set(n.key, { offset: sized ? overlayCanvasAlignmentOffset(size, slot.alignment) : [0, 0], shift: canvas ? overlayCanvasShift(slot, canvas, sized) : [0, 0] });
    const placed = canvas ? overlayCanvasPlace({ center: design, size }, slot, canvas, sized) : { center: design, size };
    if (Math.abs(placed.size[0] - size[0]) > SAME || Math.abs(placed.size[1] - size[1]) > SAME) {
      // A stretch sizes it as its anchors give it, about its new centre, as a slot would.
      n.moved = true;
      naturalSizes.set(n.key, [0, 0]);
      arrangeSlotted(n, { ...origin, x: placed.center[0], y: placed.center[1], angle: world.angle }, [0, 0], [placed.size[0], placed.size[1]], clip, scrollAncestors, realized, mode, layoutScale,
        [Math.sign(world.sx) || 1, Math.sign(world.sy) || 1]);
      return undefined;
    }
    if (Math.abs(placed.center[0] - world.x) <= SAME && Math.abs(placed.center[1] - world.y) <= SAME) return world;
    n.moved = true;
    return { ...world, x: placed.center[0], y: placed.center[1] };
  }
  /** A free box's local size: its Width and Height, or its content (layout units) over its own scale (`absX`, `absY`: its world scale less the layout scale). */
  function freeBoxSize(n: Node, absX: number, absY: number): Size {
    const size = measure(n);
    return [n.props.widthMode === "fixed" ? n.props.width : size[0] / absX, n.props.heightMode === "fixed" ? n.props.height : size[1] / absY];
  }
  /** The pass under way: 1 lays the whole source out, each update is one more. */
  let pass = 1;
  /** The actors an update has made new copies of. */
  const renewed = new Set<Node>();
  /** An actor's nodes as its stored values have them, before anything measured or arranged it: with new copies to write. */
  function renew(n: Node): void {
    const actor = layoutCopy(sourceById.get(n.actor.id)!);
    const reset = (node: Node, local: SerializedTransform) => {
      node.actor = actor; node.local = local; node.pass = 0;
      node.world = node.managed = node.moved = undefined;
      arranged.delete(node.key);
    };
    reset(n, actor.transform);
    // Its sizes at other widths still hold, as many as it is likely to be asked for again.
    if ((atWidth.get(n)?.size ?? 0) > KEPT_WIDTHS) atWidth.delete(n);
    n.parts!.forEach((part, index) => {
      part.component = actor.components[index]!;
      reset(part, part.component.transform!);
      natural.delete(part); atWidth.delete(part); texts.delete(part);
    });
    renewed.add(n);
  }
  /** `n` to be measured by what it stores: an update asks an actor for a size it has not said yet, after it was arranged. */
  function asStored(n: Node): Node {
    if (n.pass > 0 && n.pass < pass && !n.component) renew(n);
    return n;
  }
  const given = new Float64Array(GIVEN);
  /**
   * In a kept layout, whether child actor `n` lies as it did with all under it: nothing of them changed, and it is given
   * what it was when it was last arranged. Otherwise it takes what it is given now and is to be arranged.
   */
  function lies(n: Node, parentWorld: Pose, center: Size | null, size: Size | null, clip: OverlayLayoutRect | null, ancestors: readonly string[], realized: boolean, mode: OverlayEffectiveClipping, layoutScale: Size): boolean {
    if (!keep || n.component || !n.parent || n.pass === pass) return false;
    const holder = entries.get(n.parent.key), above = n.actualParent?.world ?? origin;
    given[0] = parentWorld.x; given[1] = parentWorld.y; given[2] = parentWorld.angle; given[3] = parentWorld.sx; given[4] = parentWorld.sy;
    given[5] = above.x; given[6] = above.y; given[7] = above.angle; given[8] = above.sx; given[9] = above.sy;
    given[10] = center ? 1 : 0; given[11] = center?.[0] ?? 0; given[12] = center?.[1] ?? 0; given[13] = size?.[0] ?? 0; given[14] = size?.[1] ?? 0;
    given[15] = clip ? 1 : 0; given[16] = clip?.x ?? 0; given[17] = clip?.y ?? 0; given[18] = clip?.width ?? 0; given[19] = clip?.height ?? 0;
    given[20] = realized ? 1 : 0; given[21] = mode === "clip" ? 1 : 0; given[22] = layoutScale[0]; given[23] = layoutScale[1];
    given[24] = holder ? 1 : 0; given[25] = holder?.drawn === false ? 1 : 0; given[26] = holder?.interactive === false || inOffButton(n) ? 1 : 0;
    given[27] = holdsHitTestable.get(n.parent) === false ? 1 : 0;
    given[28] = clip?.turned?.angle ?? 0; given[29] = clip?.turned?.width ?? 0; given[30] = clip?.turned?.height ?? 0; given[31] = clip?.turned?.x ?? 0; given[32] = clip?.turned?.y ?? 0;
    if (n.pass > 0) {
      const before = n.givenAncestors!;
      let same = before.length === ancestors.length;
      for (let index = 0; same && index < GIVEN; index++) same = Object.is(given[index], n.given![index]);
      for (let index = 0; same && index < before.length; index++) same = before[index] === ancestors[index];
      if (same) return true;
      renew(n);
    }
    (n.given ??= new Float64Array(GIVEN)).set(given);
    n.givenAncestors = ancestors;
    return false;
  }
  // A top-level container set to Inherit allows overflow.
  for (const node of nodes.values()) if (!node.parent) free(node, origin, null, [], true, "overflow", [1, 1]);
  // A Mask is an actor decorator: its authored rect clips the owning actor,
  // sibling components and actor descendants without changing their layout.
  for (const [mask, owner] of masks) {
    if (!entries.has(mask.key)) continue;
    const bounds = clipAt(mask.world!, mask.size[0], mask.size[1]);
    for (const node of nodes.values()) {
      let ancestor: Node | null = node;
      const seen = new Set<string>();
      while (ancestor && ancestor !== owner && !seen.has(ancestor.key)) { seen.add(ancestor.key); ancestor = ancestor.actualParent; }
      if (ancestor !== owner) continue;
      const entry = entries.get(node.key);
      if (entry) entry.clip = intersectOverlayClips(entry.clip, bounds);
    }
  }
  /**
   * Overflow Policy Clip: a text cuts what it draws at its own box (a free one only with a wrap: an axis without one is
   * its lines and has nothing to overflow), within what clips it already. A text that is its actor's only visual clips
   * the actor's own entry too, since a host may draw it as the actor's visual.
   */
  function clipText(node: Node): void {
    if (!TEXT_CLASSES.has(node.classId) || node.component?.properties.overflowPolicy !== "clip") return;
    const entry = entries.get(node.key);
    if (!entry) return;
    const parsed = parseText2DProperties(node.component.properties, { rich: node.classId === "2DRichTextComponent" });
    if (!layoutText(node) && !(parsed.wrapWidth > 0) && !(parsed.wrapHeight > 0)) return;
    const own = clipAt(node.world!, node.size[0], node.size[1]);
    entry.clip = intersectOverlayClips(entry.clip, own);
    const owner = node.parent;
    if (!node.component.parentId && owner?.classId === "actor" && ownParts(owner).filter(participates).length === 1) {
      const actorEntry = entries.get(owner.key);
      if (actorEntry) actorEntry.clip = intersectOverlayClips(actorEntry.clip, own);
    }
  }
  const contentSized = new Set<string>();
  /** Writes where an arranged node lies, what it draws and what sizes it to its copies. */
  function write(node: Node): void {
    if (node.world && hasLayout && stc(node)) contentSized.add(node.key);
    // What draws: a Hidden or Collapsed element and everything it holds do not. A stored `visible` of a 2D component is not read.
    const drawn = entries.get(node.key)?.drawn !== false;
    if (node.component) {
      if (!drawn) node.component.properties.visible = false;
      else if (isOverlayVisibilityComponentClass(node.classId)) delete node.component.properties.visible;
    } else if (!drawn) node.actor.visible = false;
    if (node.moved && node.world && node.managed !== "all") { node.local.position[0] = node.world.x; node.local.position[1] = node.world.y; }
    if (!node.world || !node.managed) return;
    const parentWorld = node.actualParent?.world ?? origin;
    if (node.managed === "scale") {
      node.local.scale[0] = node.world.sx / (parentWorld.sx || 1);
      node.local.scale[1] = node.world.sy / (parentWorld.sy || 1);
      return;
    }
    // A slotted node has no layout transform: its laid-out pose is its cell's, its rotation its parent's.
    const local = relative(parentWorld, node.world);
    node.local.position[0] = local.x; node.local.position[1] = local.y;
    node.local.scale[0] = local.sx; node.local.scale[1] = local.sy;
    node.local.rotation = [0, 0, Math.sin(local.angle / 2), Math.cos(local.angle / 2)];
  }
  for (const node of nodes.values()) clipText(node);
  for (const node of nodes.values()) write(node);
  const placed = hasLayout || visibilityStates || canvasPlaced;
  const result: OverlayLayoutResult = { actors: placed ? actors : source as SerializedActor[], entries, sizes: drawnSizes, naturalSizes, inheritedScales, canvasPlacements, contentSized, textWraps };

  // An update holds in a tree of one top-level actor whose elements each have their own id. A Mask clips across the tree, whatever it is in.
  const tops = keep ? [...nodes.values()].filter(node => !node.parent) : [];
  const updates = keep && hasLayout && tops.length === 1 && sourceById.size === source.length && nodes.size === source.reduce((sum, { components }) => sum + 1 + components.length, 0) &&
    ![...nodes.values()].some(node => node.classId === "2DMaskComponent");
  /** Reads what `n`'s stored values say of it and of the slots it gives, after they changed. */
  function reread(n: Node): void {
    const { actor } = n;
    actorButtons.delete(actor.id);
    for (const part of n.parts!) {
      const { properties } = part.component!;
      part.props = parseOverlayLayoutProperties(properties, part.classId);
      part.limits = normalizeOverlayLayoutSize(properties.layoutSize);
      part.container = normalizeOverlayLayoutContainer(properties.layoutContainer);
    }
    if (n.proxy) n.props = n.proxy.props;
    n.limits = normalizeOverlayLayoutSize({ ...normalizeOverlayLayoutSize(overlayActorRootVisual(actor)?.properties.layoutSize), ...normalizeOverlayLayoutSize(actor.layoutSize) });
    n.container = normalizeOverlayLayoutContainer(actor.layoutContainer);
    for (const node of [n, ...n.parts!, ...n.children, ...n.parts!.flatMap(part => part.children)]) readSlot(node);
  }
  /**
   * The tree's scrolling boxes in the order they are arranged in (`arrange`: a root box first, then what takes a cell,
   * what is slotted and takes none, and what is free), which tells those that overlap apart.
   */
  function scrollsInOrder(): string[] {
    const keys: string[] = [];
    const visit = (n: Node): void => {
      if (entries.get(n.key)?.scroll) keys.push(n.key);
      if (n.proxy) visit(n.proxy);
      const slotted = n.children.filter(child => child.slotted);
      for (const child of slotted) if (participates(child)) visit(child);
      for (const child of slotted) if (!participates(child)) visit(child);
      for (const child of n.children) if (!child.slotted && child !== n.proxy) visit(child);
    };
    visit(tops[0]!);
    return keys;
  }
  let scrolls = updates ? scrollsInOrder() : [];
  /** Forgets an actor that left the tree. */
  function drop(n: Node): void {
    for (const node of [n, ...n.parts!]) {
      nodes.delete(node.key); entries.delete(node.key); arranged.delete(node.key); drawnSizes.delete(node.key); naturalSizes.delete(node.key);
      inheritedScales.delete(node.key); contentSized.delete(node.key); textWraps.delete(node.key); slotted.delete(node.key);
      natural.delete(node); atWidth.delete(node); texts.delete(node); participation.delete(node); sizedByContent.delete(node); holdsHitTestable.delete(node);
    }
    visuals.delete(n); actorNodes.delete(n.actor.id); sourceById.delete(n.actor.id); actorButtons.delete(n.actor.id);
  }
  /**
   * Takes the tree's actors as they are now: those that left go, with all under them, and new ones are linked in, each
   * among its parent's children where the document's order puts it. Returns the actors whose children changed and the new
   * ones, or null when the tree is no longer one this layout can follow.
   */
  function restructure({ source: now, virtualItems: items }: OverlayLayoutMembers): Node[] | null {
    const index = new Map(now.map((actor, at) => [actor.id, at]));
    if (index.size !== now.length || !index.has(tops[0]!.actor.id)) return null;
    const touched = new Set<Node>();
    for (const n of [...actorNodes.values()]) {
      if (index.has(n.actor.id)) continue;
      const holder = n.actualParent;
      if (holder && index.has(holder.actor.id)) touched.add(holder);
      if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1);
      drop(n);
    }
    // What was under one that left went too.
    for (const n of actorNodes.values()) if (n.actualParent && actorNodes.get(n.actualParent.actor.id) !== n.actualParent) return null;
    virtualItems = items ?? serializedVirtualItems(now);
    const added: Node[] = [];
    for (const actor of now) {
      if (sourceById.has(actor.id)) continue;
      if (actor.components.some(({ classId }) => classId === "2DMaskComponent")) return null;
      sourceById.set(actor.id, actor);
      added.push(addNodes(layoutCopy(actor)));
    }
    for (const key of slottedElements(added.map(({ actor }) => actor), sourceById)) nodes.get(key)!.slotted = true;
    for (const n of added) for (const node of [n, ...n.parts!]) link(node);
    for (const n of added) {
      if (!n.parent || nodes.get(n.key) !== n || n.parts!.some(part => nodes.get(part.key) !== part)) return null;
      seat(n);
    }
    /** A node's place in the document: its actor's, then its own among the components. */
    const place = (node: Node) => node.component ? 1 + node.actor.components.indexOf(node.component) : 0;
    const before = (a: Node, b: Node) => a.actor.id === b.actor.id ? place(a) - place(b) : index.get(a.actor.id)! - index.get(b.actor.id)!;
    for (const n of added) for (const node of [n, ...n.parts!]) {
      const { children } = node.parent!, at = children.findIndex(child => before(node, child) < 0);
      children.splice(at < 0 ? children.length : at, 0, node);
    }
    for (const n of added) {
      // Under itself: a cycle, which has no top.
      for (let at: Node | null = n, steps = 0; at !== tops[0]; at = at.parent, steps++) if (!at || steps > nodes.size) return null;
      for (const node of [n, ...n.parts!]) readSlot(node);
      readVisual(n);
      const holder = actorNodes.get(n.actualParent!.actor.id)!;
      touched.add(holder);
    }
    for (const n of touched) actorButtons.delete(n.actor.id);
    return [...touched, ...added];
  }
  function update(changed: ReadonlyMap<string, SerializedActor>, members?: OverlayLayoutMembers): ReadonlyMap<string, SerializedActor> | null {
    if (!updates) return null;
    for (const [id, next] of changed) {
      const before = sourceById.get(id);
      if (!actorNodes.has(id) || !before || !sameLayoutShape(before, next)) return null;
    }
    const touched = members ? restructure(members) : [];
    if (!touched || [...changed.keys()].some(id => !actorNodes.has(id))) return null;
    /** The changed actors and all they are under. */
    const path = new Set<Node>();
    for (const node of [...touched, ...[...changed.keys()].map(id => actorNodes.get(id)!)])
      for (let at: Node | null = node ?? null; at && !path.has(at); at = at.actualParent && actorNodes.get(at.actualParent.actor.id)!) path.add(at);
    pass++;
    renewed.clear();
    for (const [id, next] of changed) sourceById.set(id, next);
    let seats = touched.length > 0;
    /** Whether each of their elements took a cell. */
    const took = new Map<Node, boolean | undefined>();
    for (const n of path) {
      renew(n);
      for (const node of [n, ...n.parts!]) {
        took.set(node, participation.get(node));
        participation.delete(node); sizedByContent.delete(node); natural.delete(node); atWidth.delete(node);
        contentSized.delete(node.key); textWraps.delete(node.key);
      }
    }
    for (const id of changed.keys()) reread(actorNodes.get(id)!);
    free(tops[0]!, origin, null, [], true, "overflow", [1, 1]);
    const laid = new Map<string, SerializedActor>();
    for (const n of renewed) for (const node of [n, ...n.parts!]) clipText(node);
    for (const n of renewed) {
      for (const node of [n, ...n.parts!]) write(node);
      laid.set(n.actor.id, n.actor);
    }
    // An element that takes a cell now, or none, is arranged at another turn: scrolling boxes that changed places are laid out anew.
    for (const [node, before] of took) seats ||= before !== undefined && participates(node) !== before;
    if (seats) {
      const now = scrollsInOrder();
      if (now.length !== scrolls.length || now.some((key, at) => key !== scrolls[at])) return null;
      scrolls = now;
    }
    return laid;
  }
  return { result, update, replace: (actor) => { sourceById.set(actor.id, actor); } };
}
