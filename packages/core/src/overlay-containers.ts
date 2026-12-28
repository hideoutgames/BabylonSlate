/** Container dimensions (virtualized item sizes, manual safe insets, the box Gap, scroll offsets) are layer units (design pixels). */
import { numberInRange, type ValueRange } from "./value-range";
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
/** What the numbers of a virtualized List or Grid and a Safe Area are held to by the Inspector and by a write while the game runs. */
export const OVERLAY_CONTAINER_RANGES = {
  itemCount: { min: 0, max: 10_000_000, whole: true },
  itemWidth: { min: 0.1, max: 100_000_000 }, itemHeight: { min: 0.1, max: 100_000_000 },
  columns: { min: 0, max: OVERLAY_VIRTUAL_ITEM_LIMIT, whole: true },
  overscan: { min: 0, max: 64, whole: true },
  insetLeft: { min: 0 }, insetRight: { min: 0 }, insetTop: { min: 0 }, insetBottom: { min: 0 },
} as const satisfies Record<string, ValueRange>;
export function parseOverlayContainerProperties(value: Record<string, unknown> = {}) {
  return {
    itemClassId: typeof value.itemClassId === "string" ? value.itemClassId : "",
    itemCount: numberInRange(value.itemCount, 0, OVERLAY_CONTAINER_RANGES.itemCount),
    itemWidth: numberInRange(value.itemWidth, 100, OVERLAY_CONTAINER_RANGES.itemWidth),
    itemHeight: numberInRange(value.itemHeight, 100, OVERLAY_CONTAINER_RANGES.itemHeight),
    columns: numberInRange(value.columns, 0, OVERLAY_CONTAINER_RANGES.columns), overscan: numberInRange(value.overscan, 1, OVERLAY_CONTAINER_RANGES.overscan),
    useSafeArea: value.useSafeArea !== false,
    safeLeft: value.safeLeft !== false, safeRight: value.safeRight !== false, safeTop: value.safeTop !== false, safeBottom: value.safeBottom !== false,
    insetLeft: positive(value.insetLeft, 0), insetRight: positive(value.insetRight, 0),
    insetTop: positive(value.insetTop, 0), insetBottom: positive(value.insetBottom, 0),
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
/** Half-open range; touching a viewport edge does not allocate another item. Every length is layer units. */
export function virtualizedOverlayWindow(classId: string, properties: Record<string, unknown>, width: number, height: number, fallbackCount = 0): VirtualizedOverlayWindow {
  const p = parseOverlayContainerProperties(properties), gap = Math.min(100_000_000, positive(properties.gap, 0));
  const horizontal = classId !== "2DVirtualizedGridComponent" && properties.scrollAxis === "horizontal";
  const count = p.itemClassId ? p.itemCount : fallbackCount;
  const columns = classId === "2DVirtualizedGridComponent" ? Math.min(OVERLAY_VIRTUAL_ITEM_LIMIT, Math.max(1, p.columns || Math.floor((width + gap) / (p.itemWidth + gap)))) : horizontal ? Math.max(1, count) : 1;
  const rows = Math.ceil(count / columns);
  const contentWidth = count ? Math.min(columns, count) * (p.itemWidth + gap) - gap : 0;
  const contentHeight = rows ? rows * (p.itemHeight + gap) - gap : 0;
  const scrollX = horizontal ? Math.min(positive(properties.scrollX, 0), Math.max(0, contentWidth - width)) : 0;
  const scrollY = horizontal ? 0 : Math.min(positive(properties.scrollY, 0), Math.max(0, contentHeight - height));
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
