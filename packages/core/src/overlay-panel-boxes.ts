/**
 * The Scene Layer layout boxes modelled on Unreal's Size Box, Scale Box, Wrap Box, Uniform Grid Panel and Grid Panel:
 * their properties and the pure track and line math `resolveOverlayLayout` arranges them with. Their lengths are stored
 * in pixels; parsed with the layer's Pixels Per Unit they come back in layer units (`overlayLayoutUnits`), the unit the
 * math takes.
 */
import { overlayLayoutUnits } from "./overlay-units";
export const OVERLAY_SIZE_BOX_CLASS_ID = "2DSizeBoxComponent";
export const OVERLAY_SCALE_BOX_CLASS_ID = "2DScaleBoxComponent";
export const OVERLAY_WRAP_BOX_CLASS_ID = "2DWrapBoxComponent";
export const OVERLAY_UNIFORM_GRID_CLASS_ID = "2DUniformGridComponent";
export const OVERLAY_GRID_PANEL_CLASS_ID = "2DGridPanelComponent";
export const OVERLAY_PANEL_BOX_CLASSES = [OVERLAY_SIZE_BOX_CLASS_ID, OVERLAY_SCALE_BOX_CLASS_ID, OVERLAY_WRAP_BOX_CLASS_ID,
  OVERLAY_UNIFORM_GRID_CLASS_ID, OVERLAY_GRID_PANEL_CLASS_ID] as const;

/** How a Scale Box scales its content to its area (Unreal's Stretch). */
export const OVERLAY_SCALE_BOX_STRETCHES = ["none", "fill", "scaleToFit", "scaleToFitX", "scaleToFitY", "scaleToFill", "userSpecified"] as const;
/** Which way a Scale Box may scale its content: both, only smaller, or only larger. */
export const OVERLAY_SCALE_BOX_STRETCH_DIRECTIONS = ["both", "downOnly", "upOnly"] as const;
/** A Wrap Box's lines: rows wrapping downwards, or columns wrapping to the right. */
export const OVERLAY_WRAP_BOX_ORIENTATIONS = ["horizontal", "vertical"] as const;
export type OverlayScaleBoxStretch = (typeof OVERLAY_SCALE_BOX_STRETCHES)[number];
export type OverlayScaleBoxStretchDirection = (typeof OVERLAY_SCALE_BOX_STRETCH_DIRECTIONS)[number];
export type OverlayWrapBoxOrientation = (typeof OVERLAY_WRAP_BOX_ORIENTATIONS)[number];

/** A Size Box's optional sizes, by property key; a key left out (or negative, as scripts clear one) is unset. */
export const OVERLAY_SIZE_BOX_KEYS = ["widthOverride", "heightOverride", "minDesiredWidth", "minDesiredHeight", "maxDesiredWidth", "maxDesiredHeight"] as const;
/** A Size Box's optional aspect ratio bounds (width ÷ height, UMG's SBox): a key left out, or not above 0, is unset. */
export const OVERLAY_SIZE_BOX_RATIO_KEYS = ["minAspectRatio", "maxAspectRatio"] as const;
export type OverlaySizeBoxProperties = Partial<Record<(typeof OVERLAY_SIZE_BOX_KEYS)[number] | (typeof OVERLAY_SIZE_BOX_RATIO_KEYS)[number], number>>;
export type OverlayScaleBoxProperties = { stretch: OverlayScaleBoxStretch; stretchDirection: OverlayScaleBoxStretchDirection; userSpecifiedScale: number };
export type OverlayWrapBoxProperties = { orientation: OverlayWrapBoxOrientation; lineGap: number; wrapSize?: number };
/** Insets inside every Uniform Grid cell, Left, Top, Right, Bottom. */
export const OVERLAY_UNIFORM_GRID_SLOT_PADDING_KEYS = ["slotPaddingLeft", "slotPaddingTop", "slotPaddingRight", "slotPaddingBottom"] as const;
export type OverlayUniformGridProperties = {
  minDesiredSlotWidth: number; minDesiredSlotHeight: number;
  slotPaddingLeft: number; slotPaddingTop: number; slotPaddingRight: number; slotPaddingBottom: number;
};
export type OverlayGridPanelProperties = { columnFill: number[]; rowFill: number[] };
/** The most tracks a Grid Panel or Uniform Grid lays out on one axis; a larger row, column or span is clamped. */
export const OVERLAY_GRID_TRACK_LIMIT = 256;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const length = (value: unknown, fallback: number) => finite(value) ? Math.max(0, value) : fallback;
/** A set optional size: a finite number of at least 0. */
const optional = (value: unknown): number | undefined => finite(value) && value >= 0 ? value : undefined;
const member = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => (options as readonly unknown[]).includes(value) ? value as T : fallback;

export const isOverlayPanelBoxClass = (classId: string): boolean => (OVERLAY_PANEL_BOX_CLASSES as readonly string[]).includes(classId);

/** A stored length (pixels) as parsed: unchanged, or in layer units given the layer's Pixels Per Unit. */
const lengthIn = (pixels: number, pixelsPerUnit: number | undefined) => pixelsPerUnit === undefined ? pixels : overlayLayoutUnits(pixels, pixelsPerUnit);

export function parseOverlaySizeBoxProperties(value: Readonly<Record<string, unknown>> = {}, pixelsPerUnit?: number): OverlaySizeBoxProperties {
  const result: OverlaySizeBoxProperties = {};
  for (const key of OVERLAY_SIZE_BOX_KEYS) {
    const size = optional(value[key]);
    if (size !== undefined) result[key] = lengthIn(size, pixelsPerUnit);
  }
  for (const key of OVERLAY_SIZE_BOX_RATIO_KEYS) {
    const ratio = value[key];
    if (finite(ratio) && ratio > 0) result[key] = ratio;
  }
  return result;
}

export function parseOverlayScaleBoxProperties(value: Readonly<Record<string, unknown>> = {}): OverlayScaleBoxProperties {
  return {
    stretch: member(OVERLAY_SCALE_BOX_STRETCHES, value.stretch, "scaleToFit"),
    stretchDirection: member(OVERLAY_SCALE_BOX_STRETCH_DIRECTIONS, value.stretchDirection, "both"),
    userSpecifiedScale: length(value.userSpecifiedScale, 1),
  };
}

export function parseOverlayWrapBoxProperties(value: Readonly<Record<string, unknown>> = {}, pixelsPerUnit?: number): OverlayWrapBoxProperties {
  const wrapSize = optional(value.wrapSize);
  return {
    orientation: member(OVERLAY_WRAP_BOX_ORIENTATIONS, value.orientation, "horizontal"), lineGap: lengthIn(length(value.lineGap, 0), pixelsPerUnit),
    ...(wrapSize !== undefined ? { wrapSize: lengthIn(wrapSize, pixelsPerUnit) } : {}),
  };
}

export function parseOverlayUniformGridProperties(value: Readonly<Record<string, unknown>> = {}, pixelsPerUnit?: number): OverlayUniformGridProperties {
  const side = (key: string) => lengthIn(length(value[key], 0), pixelsPerUnit);
  return {
    minDesiredSlotWidth: side("minDesiredSlotWidth"), minDesiredSlotHeight: side("minDesiredSlotHeight"),
    slotPaddingLeft: side("slotPaddingLeft"), slotPaddingTop: side("slotPaddingTop"),
    slotPaddingRight: side("slotPaddingRight"), slotPaddingBottom: side("slotPaddingBottom"),
  };
}

/** A Column Fill or Row Fill list: one non-negative weight per track (anything else counts as 0), at most the track limit. */
export function parseOverlayGridFill(value: unknown): number[] {
  return Array.isArray(value) ? value.slice(0, OVERLAY_GRID_TRACK_LIMIT).map((entry) => length(entry, 0)) : [];
}

export function parseOverlayGridPanelProperties(value: Readonly<Record<string, unknown>> = {}): OverlayGridPanelProperties {
  return { columnFill: parseOverlayGridFill(value.columnFill), rowFill: parseOverlayGridFill(value.rowFill) };
}

/** The class-specific properties a new box of one of these classes is authored with (its optional sizes left unset). */
export function overlayPanelBoxDefaults(classId: string): Record<string, unknown> | undefined {
  switch (classId) {
    case OVERLAY_SIZE_BOX_CLASS_ID: return {};
    case OVERLAY_SCALE_BOX_CLASS_ID: return { ...parseOverlayScaleBoxProperties() };
    case OVERLAY_WRAP_BOX_CLASS_ID: return { orientation: "horizontal", lineGap: 0 };
    case OVERLAY_UNIFORM_GRID_CLASS_ID: return { ...parseOverlayUniformGridProperties() };
    case OVERLAY_GRID_PANEL_CLASS_ID: return { columnFill: [], rowFill: [] };
    default: return undefined;
  }
}

/** The property keys of these boxes that layout reads beyond the common box keys (Width, Height, modes, Gap, Padding). */
export const OVERLAY_PANEL_BOX_LAYOUT_KEYS = [...OVERLAY_SIZE_BOX_KEYS, ...OVERLAY_SIZE_BOX_RATIO_KEYS, "stretch", "stretchDirection", "userSpecifiedScale", "orientation", "lineGap", "wrapSize",
  "minDesiredSlotWidth", "minDesiredSlotHeight", ...OVERLAY_UNIFORM_GRID_SLOT_PADDING_KEYS] as const;
/** The list properties layout reads (Grid Panel Column Fill and Row Fill). */
export const OVERLAY_PANEL_BOX_LAYOUT_LIST_KEYS = ["columnFill", "rowFill"] as const;

/**
 * The area a Size Box gives its content inside its inner rectangle `[width, height]`, by its aspect ratio bounds (UMG's
 * SBox): wider than Max Aspect Ratio × height, it is narrowed to that; narrower than Min Aspect Ratio × height, it is
 * shortened to width ÷ Min. Unset bounds, or an empty rectangle, leave it whole. The box's desired size never reads them.
 */
export function overlaySizeBoxAspectArea(inner: readonly [number, number], box: Pick<OverlaySizeBoxProperties, "minAspectRatio" | "maxAspectRatio">): [number, number] {
  const [width, height] = inner;
  if (!(width > 0) || !(height > 0)) return [width, height];
  const ratio = width / height;
  if (box.maxAspectRatio !== undefined && ratio > box.maxAspectRatio) return [box.maxAspectRatio * height, height];
  if (box.minAspectRatio !== undefined && ratio < box.minAspectRatio) return [width, width / box.minAspectRatio];
  return [width, height];
}

/**
 * A Size Box's size on one axis: its override when set, else what its content asks for clamped to its Min and Max
 * Desired sizes (an unset bound is none; Min wins when Min is above Max, as in Unreal).
 */
export function overlaySizeBoxExtent(content: number, override: number | undefined, min: number | undefined, max: number | undefined): number {
  if (override !== undefined) return override;
  let value = content;
  if (max !== undefined) value = Math.min(value, max);
  if (min !== undefined) value = Math.max(value, min);
  return value;
}

/**
 * The scale a Scale Box gives content of `desired` size inside `area` (both layer units): per axis, a ratio of area to
 * desired size by `stretch`, limited by `direction`. An axis whose content has no size keeps scale 1 on it.
 */
export function overlayScaleBoxFactor(properties: OverlayScaleBoxProperties, area: readonly [number, number], desired: readonly [number, number]): [number, number] {
  const ratio = (axis: 0 | 1) => desired[axis] > 0 ? area[axis] / desired[axis] : 1;
  const x = ratio(0), y = ratio(1);
  // A ratio from an axis without content never limits the other.
  const fitX = desired[0] > 0, fitY = desired[1] > 0;
  let scale: [number, number];
  switch (properties.stretch) {
    case "none": scale = [1, 1]; break;
    case "fill": scale = [x, y]; break;
    case "scaleToFitX": scale = [x, x]; break;
    case "scaleToFitY": scale = [y, y]; break;
    case "scaleToFill": { const k = fitX && fitY ? Math.max(x, y) : fitX ? x : y; scale = [k, k]; break; }
    case "userSpecified": scale = [properties.userSpecifiedScale, properties.userSpecifiedScale]; break;
    default: { const k = fitX && fitY ? Math.min(x, y) : fitX ? x : y; scale = [k, k]; }
  }
  const limit = (k: number) => properties.stretchDirection === "downOnly" ? Math.min(1, k) : properties.stretchDirection === "upOnly" ? Math.max(1, k) : k;
  return [Math.max(0, limit(scale[0])), Math.max(0, limit(scale[1]))];
}

/** A float a line may overrun its wrap length by and still hold an item (arranging noise). */
const WRAP_TOLERANCE = 1e-6;

/**
 * Break items of `sizes` (each its main-axis size with margins) into lines no longer than `wrapLength` with `gap`
 * between neighbours, in order: the index of the first item of each line. An item longer than the wrap length sits
 * alone on its line; an infinite wrap length makes one line.
 */
export function overlayWrapLines(sizes: readonly number[], wrapLength: number, gap: number): number[] {
  const starts: number[] = [];
  let used = 0;
  for (let index = 0; index < sizes.length; index++) {
    const size = sizes[index]!;
    if (starts.length === 0 || used + gap + size > wrapLength + WRAP_TOLERANCE) { starts.push(index); used = size; }
    else used += gap + size;
  }
  return starts;
}

/** One child's place on a Grid Panel axis: its first track, how many tracks it spans, and the size it asks for (margins included). */
export type OverlayGridTrackItem = { start: number; span: number; size: number };

/**
 * A Grid Panel's track sizes on one axis (Unreal's Column Fill / Row Fill). Every track first takes the largest
 * single-span item in it; a spanning item that does not fit shares what it misses over its Auto tracks (Fill 0), or all
 * its tracks when it spans none. Measuring (`available` undefined), those content sizes are the tracks. Arranged in
 * `available`, Fill tracks share what Auto tracks leave by weight; `contentSized` (the box sizes to its content on this
 * axis) gives them their content size plus a weighted share of any extra instead, so at the desired size each track is
 * its content size.
 */
export function overlayGridTracks(count: number, fills: readonly number[], items: readonly OverlayGridTrackItem[], available?: number, contentSized = false): number[] {
  const sizes = new Array<number>(count).fill(0);
  const fill = (track: number) => fills[track] ?? 0;
  const spanning: OverlayGridTrackItem[] = [];
  for (const item of items) {
    if (item.start >= count) continue;
    if (item.span <= 1) sizes[item.start] = Math.max(sizes[item.start]!, item.size);
    else spanning.push(item);
  }
  // Narrow spans first, so a wide one sees what the narrow ones already gave its tracks.
  spanning.sort((a, b) => a.span - b.span);
  for (const item of spanning) {
    const end = Math.min(count, item.start + item.span);
    let have = 0, autos = 0;
    for (let track = item.start; track < end; track++) { have += sizes[track]!; if (fill(track) === 0) autos++; }
    const missing = item.size - have;
    if (missing <= 0) continue;
    const share = missing / (autos || end - item.start);
    for (let track = item.start; track < end; track++) if (autos === 0 || fill(track) === 0) sizes[track]! += share;
  }
  if (available === undefined) return sizes;
  let autoTotal = 0, weights = 0, fillContent = 0;
  for (let track = 0; track < count; track++) {
    if (fill(track) > 0) { weights += fill(track); fillContent += sizes[track]!; }
    else autoTotal += sizes[track]!;
  }
  if (weights === 0) return sizes;
  const remaining = Math.max(0, available - autoTotal);
  const extra = Math.max(0, remaining - fillContent);
  for (let track = 0; track < count; track++) {
    const weight = fill(track);
    if (weight > 0) sizes[track] = contentSized ? sizes[track]! + extra * weight / weights : remaining * weight / weights;
  }
  return sizes;
}

/**
 * The next free cell of a grid whose children take `taken` cells, in row-major order inside the cells already used
 * (at least `columns` wide); when that block is full, the grid grows by a column while it is no wider than tall, else by
 * a row, so repeated drops fill a square.
 */
export function overlayNextGridCell(taken: ReadonlyArray<{ row: number; column: number }>, columns = 0): { row: number; column: number } {
  if (taken.length === 0) return { row: 0, column: 0 };
  const used = new Set(taken.map((cell) => `${cell.row}:${cell.column}`));
  const width = Math.max(columns, ...taken.map((cell) => cell.column + 1));
  const height = Math.max(...taken.map((cell) => cell.row + 1));
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) if (!used.has(`${row}:${column}`)) return { row, column };
  return width <= height ? { row: 0, column: width } : { row: height, column: 0 };
}
