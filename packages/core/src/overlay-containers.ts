import { overlayLayoutUnits } from "./overlay-units";

/**
 * Container dimensions (virtualized item sizes, manual safe insets, the box Gap) are stored in pixels; parsed with the
 * layer's Pixels Per Unit they come back in layer units. Scroll offsets are layer units.
 */
export const OVERLAY_CONTAINER_CLASSES = ["2DVirtualizedListComponent", "2DVirtualizedGridComponent", "2DMaskPanelComponent", "2DMaskComponent", "2DSafeAreaComponent"] as const;
/** Resource ceiling per virtual container, including overscan. */
const OVERLAY_VIRTUAL_ITEM_LIMIT = 2048;
export type OverlaySafeAreaInsets = { left: number; right: number; top: number; bottom: number };
export type VirtualizedItem = { containerId: string; index: number };
/** How many virtualized items may hold one another (a list's item holding a list, …); deeper containers realize nothing. */
export const OVERLAY_VIRTUALIZED_NESTING_LIMIT = 16;
/** The most realized virtualized items one Scene Layer holds at once. */
export const OVERLAY_VIRTUALIZED_LAYER_ITEM_LIMIT = 8192;
/**
 * Whether a virtualized container realizes items of `itemClassId` under an owner whose ancestry (the owner included)
 * holds `virtualizedDepth` virtualized items and the Classes `ancestorClassIds`: an item Class never realizes inside
 * itself, so a Class whose list shows that Class draws nothing at the repeating level.
 */
export function overlayVirtualizedItemsRealize(itemClassId: string, virtualizedDepth: number, ancestorClassIds: ReadonlySet<string>): boolean {
  return virtualizedDepth < OVERLAY_VIRTUALIZED_NESTING_LIMIT && !!itemClassId && !ancestorClassIds.has(itemClassId);
}
/**
 * The virtualized item an editor document's actor stands for, from its `itemIndex` and `virtualizedContainerId`
 * properties (the variables Play's items carry): the editor's generated preview items.
 */
export function serializedVirtualizedItem(properties: Readonly<Record<string, unknown>> | undefined): VirtualizedItem | undefined {
  const index = properties?.itemIndex, containerId = properties?.virtualizedContainerId;
  return typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && typeof containerId === "string"
    ? { containerId, index } : undefined;
}
export function isVirtualizedOverlayClass(classId: string): boolean {
  return classId === "2DVirtualizedListComponent" || classId === "2DVirtualizedGridComponent";
}
export function isOverlayScrollClass(classId: string): boolean {
  return classId === "2DScrollBoxComponent" || isVirtualizedOverlayClass(classId);
}
const positive = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : fallback;
/** A virtualized item's smallest Width or Height, pixels. */
const MIN_ITEM_PIXELS = 0.1;
/** Stored pixels as parsed: unchanged, or in layer units given the layer's Pixels Per Unit. */
const lengthIn = (pixels: number, pixelsPerUnit: number | undefined) => pixelsPerUnit === undefined ? pixels : overlayLayoutUnits(pixels, pixelsPerUnit);
export function parseOverlayContainerProperties(value: Record<string, unknown> = {}, pixelsPerUnit?: number) {
  return {
    itemClassId: typeof value.itemClassId === "string" ? value.itemClassId : "",
    itemCount: Math.min(10_000_000, Math.floor(positive(value.itemCount, 0))),
    itemWidth: lengthIn(Math.min(100_000_000, Math.max(MIN_ITEM_PIXELS, positive(value.itemWidth, 100))), pixelsPerUnit),
    itemHeight: lengthIn(Math.min(100_000_000, Math.max(MIN_ITEM_PIXELS, positive(value.itemHeight, 100))), pixelsPerUnit),
    columns: Math.min(OVERLAY_VIRTUAL_ITEM_LIMIT, Math.floor(positive(value.columns, 0))), overscan: Math.min(64, Math.floor(positive(value.overscan, 1))),
    useSafeArea: value.useSafeArea !== false,
    safeLeft: value.safeLeft !== false, safeRight: value.safeRight !== false, safeTop: value.safeTop !== false, safeBottom: value.safeBottom !== false,
    insetLeft: lengthIn(positive(value.insetLeft, 0), pixelsPerUnit), insetRight: lengthIn(positive(value.insetRight, 0), pixelsPerUnit),
    insetTop: lengthIn(positive(value.insetTop, 0), pixelsPerUnit), insetBottom: lengthIn(positive(value.insetBottom, 0), pixelsPerUnit),
  };
}
export type VirtualizedOverlayWindow = {
  /** The realized half-open range: the visible items plus the overscan. */
  first: number; end: number;
  /** The items the viewport shows, without the overscan. */
  visibleFirst: number; visibleEnd: number;
  count: number; columns: number;
  contentWidth: number; contentHeight: number; scrollX: number; scrollY: number;
};
/**
 * Half-open range; touching a viewport edge does not allocate another item. `width`, `height`, the content size and
 * the returned scroll offsets are layer units; the stored item size, Gap and Scroll X / Y (pixels) convert at
 * `pixelsPerUnit`.
 */
export function virtualizedOverlayWindow(classId: string, properties: Record<string, unknown>, width: number, height: number, fallbackCount = 0, pixelsPerUnit = 100): VirtualizedOverlayWindow {
  const p = parseOverlayContainerProperties(properties, pixelsPerUnit), gap = overlayLayoutUnits(Math.min(100_000_000, positive(properties.gap, 0)), pixelsPerUnit);
  const horizontal = classId !== "2DVirtualizedGridComponent" && properties.scrollAxis === "horizontal";
  const count = p.itemClassId ? p.itemCount : fallbackCount;
  const columns = classId === "2DVirtualizedGridComponent" ? Math.min(OVERLAY_VIRTUAL_ITEM_LIMIT, Math.max(1, p.columns || Math.floor((width + gap) / (p.itemWidth + gap)))) : horizontal ? Math.max(1, count) : 1;
  const rows = Math.ceil(count / columns);
  const contentWidth = count ? Math.min(columns, count) * (p.itemWidth + gap) - gap : 0;
  const contentHeight = rows ? rows * (p.itemHeight + gap) - gap : 0;
  const scrollX = horizontal ? Math.min(overlayLayoutUnits(positive(properties.scrollX, 0), pixelsPerUnit), Math.max(0, contentWidth - width)) : 0;
  const scrollY = horizontal ? 0 : Math.min(overlayLayoutUnits(positive(properties.scrollY, 0), pixelsPerUnit), Math.max(0, contentHeight - height));
  const step = horizontal ? p.itemWidth + gap : p.itemHeight + gap;
  const offset = horizontal ? scrollX : scrollY, extent = horizontal ? width : height;
  const startRow = Math.max(0, Math.floor(offset / step) - p.overscan);
  const endRow = Math.max(startRow, Math.ceil((offset + extent) / step) + p.overscan);
  const stride = horizontal ? 1 : columns;
  const visibleFirst = Math.floor(offset / step) * stride;
  const visibleCount = Math.ceil((offset + extent) / step) * stride - visibleFirst;
  const spare = Math.max(0, OVERLAY_VIRTUAL_ITEM_LIMIT - visibleCount);
  const first = Math.min(count, Math.max(startRow * stride, visibleFirst - Math.floor(spare / 2)));
  const empty = width <= 0 || height <= 0;
  const shownFirst = Math.min(count, Math.max(0, visibleFirst));
  return {
    first, end: empty ? first : Math.min(count, endRow * stride, first + OVERLAY_VIRTUAL_ITEM_LIMIT),
    visibleFirst: shownFirst, visibleEnd: empty ? shownFirst : Math.max(shownFirst, Math.min(count, visibleFirst + visibleCount)),
    count, columns, contentWidth, contentHeight, scrollX, scrollY,
  };
}
