import { SCENE_LAYER_ANCHOR_ORIGIN, type SceneLayerAnchor, type SceneLayerRect } from "./scene-layer-canvas";

/**
 * A top-level Scene Layer element's Canvas slot, in the manner of Unreal's Canvas Panel slot: the layer is the canvas.
 * The element's stored pose stays its pose on the design canvas (the canvas rectangle at its authored size); the slot
 * says how that pose follows the view when the laid-out view differs from the design canvas (another aspect ratio,
 * Fullscreen, True Pixel Size):
 *
 * - Anchors are fractions of the canvas, 0–1, X from its left edge and Y from its top edge. On an axis where Min equals
 *   Max (a point anchor) the element keeps its distance from that point. On an axis where Min is below Max (a stretch)
 *   it keeps the distances from its two edges to the two anchor lines, so its size changes with the anchored span; an
 *   element whose size layout cannot set (`isOverlayCanvasSizedActor` false) takes the middle of Min and Max as a point.
 * - Alignment is the point of a sized element (0–1 of its own rectangle, X from its left, Y from its top) its stored
 *   Position names: the point that stays put when its size changes. 0.5, 0.5 (its centre) is the default.
 *
 * Stored on the actor as `canvasSlot`, with only the fields set: anchors all four or none (none: the canvas's Root
 * Anchor point), each alignment omitted at 0.5.
 */
export interface OverlayCanvasSlot {
  anchorMinX?: number;
  anchorMinY?: number;
  anchorMaxX?: number;
  anchorMaxY?: number;
  alignmentX?: number;
  alignmentY?: number;
}

/** A Canvas slot with every field: its anchors (the Root Anchor point when unset) and its Alignment. */
export interface ResolvedOverlayCanvasSlot {
  anchorMin: readonly [number, number];
  anchorMax: readonly [number, number];
  alignment: readonly [number, number];
}

export const OVERLAY_CANVAS_ANCHOR_KEYS = ["anchorMinX", "anchorMinY", "anchorMaxX", "anchorMaxY"] as const;

/** The design canvas and the view the layout lays a layer out for, in layer units (`resolveOverlayLayout`'s `canvas`). */
export interface OverlayLayoutCanvas {
  design: SceneLayerRect;
  view: SceneLayerRect;
  /** The canvas's Root Anchor: where an element without anchors is anchored. Center when unset. */
  rootAnchor?: SceneLayerAnchor;
}

const unit = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : undefined;

/** A stored Canvas slot, normalized (clamped to 0–1, Max at least Min), or undefined when it sets nothing. */
export function normalizeOverlayCanvasSlot(value: unknown): OverlayCanvasSlot | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const slot: OverlayCanvasSlot = {};
  const [minX, minY, maxX, maxY] = OVERLAY_CANVAS_ANCHOR_KEYS.map((key) => unit(source[key]));
  if (minX !== undefined && minY !== undefined && maxX !== undefined && maxY !== undefined) {
    slot.anchorMinX = minX; slot.anchorMinY = minY;
    slot.anchorMaxX = Math.max(minX, maxX); slot.anchorMaxY = Math.max(minY, maxY);
  }
  const alignmentX = unit(source.alignmentX), alignmentY = unit(source.alignmentY);
  if (alignmentX !== undefined && alignmentX !== 0.5) slot.alignmentX = alignmentX;
  if (alignmentY !== undefined && alignmentY !== 0.5) slot.alignmentY = alignmentY;
  return Object.keys(slot).length > 0 ? slot : undefined;
}

/** A Root Anchor's point as canvas fractions (X from the left, Y from the top). */
export function sceneLayerRootAnchorFractions(anchor: SceneLayerAnchor | undefined): [number, number] {
  const [x, y] = SCENE_LAYER_ANCHOR_ORIGIN[anchor ?? "center"] ?? SCENE_LAYER_ANCHOR_ORIGIN.center;
  return [(x + 1) / 2, (1 - y) / 2];
}

/** A stored Canvas slot with every field: anchors at the Root Anchor point and Alignment at the centre unless set. */
export function resolveOverlayCanvasSlot(value: unknown, rootAnchor?: SceneLayerAnchor): ResolvedOverlayCanvasSlot {
  const slot = normalizeOverlayCanvasSlot(value);
  const root = sceneLayerRootAnchorFractions(rootAnchor);
  const anchored = slot?.anchorMinX !== undefined;
  return {
    anchorMin: anchored ? [slot!.anchorMinX!, slot!.anchorMinY!] : root,
    anchorMax: anchored ? [slot!.anchorMaxX!, slot!.anchorMaxY!] : root,
    alignment: [slot?.alignmentX ?? 0.5, slot?.alignmentY ?? 0.5],
  };
}

/** Unreal's sixteen anchor presets in its 4 × 4 picker order: nine points, three each of horizontal and vertical stretches, and Fill. */
export const OVERLAY_CANVAS_ANCHOR_PRESETS: ReadonlyArray<{ id: string; label: string; min: readonly [number, number]; max: readonly [number, number] }> = [
  { id: "topLeft", label: "Top Left", min: [0, 0], max: [0, 0] },
  { id: "topCenter", label: "Top Center", min: [0.5, 0], max: [0.5, 0] },
  { id: "topRight", label: "Top Right", min: [1, 0], max: [1, 0] },
  { id: "topStretch", label: "Top Stretch", min: [0, 0], max: [1, 0] },
  { id: "centerLeft", label: "Center Left", min: [0, 0.5], max: [0, 0.5] },
  { id: "center", label: "Center", min: [0.5, 0.5], max: [0.5, 0.5] },
  { id: "centerRight", label: "Center Right", min: [1, 0.5], max: [1, 0.5] },
  { id: "centerStretch", label: "Center Stretch", min: [0, 0.5], max: [1, 0.5] },
  { id: "bottomLeft", label: "Bottom Left", min: [0, 1], max: [0, 1] },
  { id: "bottomCenter", label: "Bottom Center", min: [0.5, 1], max: [0.5, 1] },
  { id: "bottomRight", label: "Bottom Right", min: [1, 1], max: [1, 1] },
  { id: "bottomStretch", label: "Bottom Stretch", min: [0, 1], max: [1, 1] },
  { id: "leftStretch", label: "Left Stretch", min: [0, 0], max: [0, 1] },
  { id: "verticalStretch", label: "Vertical Stretch", min: [0.5, 0], max: [0.5, 1] },
  { id: "rightStretch", label: "Right Stretch", min: [1, 0], max: [1, 1] },
  { id: "fill", label: "Fill", min: [0, 0], max: [1, 1] },
];

/** The preset `slot`'s anchors are, or undefined for custom anchors. */
export function overlayCanvasAnchorPreset(slot: Pick<ResolvedOverlayCanvasSlot, "anchorMin" | "anchorMax">): string | undefined {
  return OVERLAY_CANVAS_ANCHOR_PRESETS.find((preset) =>
    preset.min[0] === slot.anchorMin[0] && preset.min[1] === slot.anchorMin[1] &&
    preset.max[0] === slot.anchorMax[0] && preset.max[1] === slot.anchorMax[1])?.id;
}

/** Whether an anchor stretches on `axis` (0 X, 1 Y): its Min is below its Max. */
export function overlayCanvasStretches(slot: Pick<ResolvedOverlayCanvasSlot, "anchorMin" | "anchorMax">, axis: 0 | 1): boolean {
  return slot.anchorMax[axis] > slot.anchorMin[axis];
}

/** An element's box in layer units: its centre and its width and height in its own frame. */
export interface OverlayCanvasBox {
  center: readonly [number, number];
  size: readonly [number, number];
}

/** The layer coordinate of the canvas line at fraction `f` along `axis` (X from the left edge, Y down from the top edge). */
export function overlayCanvasLine(rect: SceneLayerRect, axis: 0 | 1, f: number): number {
  return axis === 0 ? rect.center[0] - rect.width / 2 + f * rect.width : rect.center[1] + rect.height / 2 - f * rect.height;
}

/** How far a coordinate grows toward larger fractions on `axis`: right on X, down (negative layer Y) on Y. */
const dir = (axis: 0 | 1) => axis === 0 ? 1 : -1;

/**
 * `box` laid out on `frames.view` from its pose on `frames.design` (`to`), or back (`from`, its inverse): per axis a point
 * anchor moves it by how far its point moved; a stretch (when `stretchable`) keeps both edges' distances from their
 * anchor lines, its size never below 0; an element that cannot stretch takes the middle of Min and Max as a point.
 */
function mapCanvasBox(box: OverlayCanvasBox, slot: Pick<ResolvedOverlayCanvasSlot, "anchorMin" | "anchorMax">, from: SceneLayerRect, to: SceneLayerRect,
  stretchable: boolean): OverlayCanvasBox {
  const center: [number, number] = [box.center[0], box.center[1]], size: [number, number] = [box.size[0], box.size[1]];
  for (const axis of [0, 1] as const) {
    const min = slot.anchorMin[axis], max = slot.anchorMax[axis];
    if (max > min && stretchable) {
      const d = dir(axis), half = box.size[axis] / 2;
      const near = box.center[axis] - d * half + overlayCanvasLine(to, axis, min) - overlayCanvasLine(from, axis, min);
      const far = box.center[axis] + d * half + overlayCanvasLine(to, axis, max) - overlayCanvasLine(from, axis, max);
      size[axis] = Math.max(0, d * (far - near));
      center[axis] = (near + far) / 2;
    } else {
      const point = (min + max) / 2;
      center[axis] = box.center[axis] + overlayCanvasLine(to, axis, point) - overlayCanvasLine(from, axis, point);
    }
  }
  return { center, size };
}

/** `box` (its pose on the design canvas) as the view lays it out. */
export function overlayCanvasPlace(box: OverlayCanvasBox, slot: Pick<ResolvedOverlayCanvasSlot, "anchorMin" | "anchorMax">, canvas: Pick<OverlayLayoutCanvas, "design" | "view">,
  stretchable: boolean): OverlayCanvasBox {
  return mapCanvasBox(box, slot, canvas.design, canvas.view, stretchable);
}

/** `box` (where the view lays it out) back on the design canvas: `overlayCanvasPlace` reversed. */
export function overlayCanvasUnplace(box: OverlayCanvasBox, slot: Pick<ResolvedOverlayCanvasSlot, "anchorMin" | "anchorMax">, canvas: Pick<OverlayLayoutCanvas, "design" | "view">,
  stretchable: boolean): OverlayCanvasBox {
  return mapCanvasBox(box, slot, canvas.view, canvas.design, stretchable);
}

/**
 * How a layout placed a top-level element from its design pose, apart from that pose: `offset`, from its Position to its
 * centre in its own frame (turned with it, `overlayCanvasAlignmentOffset`), and `shift`, how far its anchors moved that
 * centre for the view. Neither is derived from the element's position, so the two are the same numbers, bit for bit, in
 * every layout that differs only in where the element is: another placement means the layout moved it, whatever else did.
 */
export interface OverlayCanvasPlacement {
  offset: readonly [number, number];
  shift: readonly [number, number];
}

const UNPLACED: OverlayCanvasPlacement = { offset: [0, 0], shift: [0, 0] };

/** How far `slot`'s anchors move an element's centre from the design canvas to the view (`overlayCanvasPlace`). */
export function overlayCanvasShift(slot: Pick<ResolvedOverlayCanvasSlot, "anchorMin" | "anchorMax">, canvas: Pick<OverlayLayoutCanvas, "design" | "view">,
  stretchable: boolean): [number, number] {
  return ([0, 1] as const).map((axis) => {
    const min = slot.anchorMin[axis], max = slot.anchorMax[axis];
    const line = (f: number) => overlayCanvasLine(canvas.view, axis, f) - overlayCanvasLine(canvas.design, axis, f);
    return max > min && stretchable ? (line(min) + line(max)) / 2 : line((min + max) / 2);
  }) as [number, number];
}

/** Whether two layouts placed an element alike (`OverlayCanvasPlacement`): exact, as neither reads its position. */
export function sameOverlayCanvasPlacement(a: OverlayCanvasPlacement = UNPLACED, b: OverlayCanvasPlacement = UNPLACED): boolean {
  return a.offset[0] === b.offset[0] && a.offset[1] === b.offset[1] && a.shift[0] === b.shift[0] && a.shift[1] === b.shift[1];
}

/** The turn about Z of a rotation (x, y, z, w), radians: all of it a layout reads. */
export function overlayRotationAngle([x, y, z, w]: readonly [number, number, number, number]): number {
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

/** The design Position of an element drawn at `drawn`, turned by `angle`, as `placement` places it. */
export function overlayCanvasDesignPosition(drawn: readonly [number, number], angle: number, placement: OverlayCanvasPlacement = UNPLACED): [number, number] {
  const { offset, shift } = placement, c = Math.cos(angle), s = Math.sin(angle);
  return [drawn[0] - shift[0] - (c * offset[0] - s * offset[1]), drawn[1] - shift[1] - (s * offset[0] + c * offset[1])];
}

/** Whether two rectangles are the same (the layout then moves nothing). */
export function sameSceneLayerRect(a: SceneLayerRect, b: SceneLayerRect): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= 1e-9;
  return near(a.width, b.width) && near(a.height, b.height) && near(a.center[0], b.center[0]) && near(a.center[1], b.center[1]);
}

/**
 * From an element's Alignment point to its centre, layer units, for a `size` (its own frame) turned by `angle`: 0 for
 * the default centre Alignment.
 */
export function overlayCanvasAlignmentOffset(size: readonly [number, number], alignment: readonly [number, number], angle = 0): [number, number] {
  const x = (0.5 - alignment[0]) * size[0], y = (alignment[1] - 0.5) * size[1];
  const c = Math.cos(angle), s = Math.sin(angle);
  return [c * x - s * y + 0, s * x + c * y + 0];
}

/**
 * The Unreal numbers the Inspector shows for a sized element, in pixels, derived from its design pose: per axis either a
 * point anchor's Offset (from the anchor point to its Alignment point; Y positive downward) and its Size, or a
 * stretch's two insets (Left and Right, Top and Bottom: from each anchor line in to the element's edge).
 */
export type OverlayCanvasAxisOffsets = { kind: "point"; offset: number; size: number } | { kind: "stretch"; start: number; end: number };

/** The design pose the derived offsets are computed from: its Position (Alignment point) and drawn size, layer units. */
export interface OverlayCanvasPose {
  position: readonly [number, number];
  size: readonly [number, number];
}

/** An element's derived Canvas offsets on each axis (`OverlayCanvasAxisOffsets`), in layer units (design pixels). Rotation is not read. */
export function overlayCanvasOffsets(pose: OverlayCanvasPose, slot: ResolvedOverlayCanvasSlot, design: SceneLayerRect):
  [OverlayCanvasAxisOffsets, OverlayCanvasAxisOffsets] {
  const offset = overlayCanvasAlignmentOffset(pose.size, slot.alignment);
  return ([0, 1] as const).map((axis): OverlayCanvasAxisOffsets => {
    const d = dir(axis);
    if (!overlayCanvasStretches(slot, axis)) {
      return { kind: "point", offset: d * (pose.position[axis] - overlayCanvasLine(design, axis, slot.anchorMin[axis])) + 0, size: pose.size[axis] };
    }
    const center = pose.position[axis] + offset[axis], half = pose.size[axis] / 2;
    return {
      kind: "stretch",
      start: d * (center - d * half - overlayCanvasLine(design, axis, slot.anchorMin[axis])) + 0,
      end: d * (overlayCanvasLine(design, axis, slot.anchorMax[axis]) - (center + d * half)) + 0,
    };
  }) as [OverlayCanvasAxisOffsets, OverlayCanvasAxisOffsets];
}

/**
 * The design pose (Position and size, layer units: design pixels) that derived offsets describe: `overlayCanvasOffsets` reversed. On a
 * point axis the Offset places the Alignment point and Size sizes it; on a stretched axis the two insets place both edges.
 */
export function overlayCanvasPoseFromOffsets(offsets: readonly [OverlayCanvasAxisOffsets, OverlayCanvasAxisOffsets], slot: ResolvedOverlayCanvasSlot,
  design: SceneLayerRect): OverlayCanvasPose {
  const position: [number, number] = [0, 0], size: [number, number] = [0, 0];
  const centers: [number, number] = [0, 0];
  const stretched: [boolean, boolean] = [false, false];
  for (const axis of [0, 1] as const) {
    const d = dir(axis), entry = offsets[axis];
    if (entry.kind === "point") {
      position[axis] = overlayCanvasLine(design, axis, slot.anchorMin[axis]) + d * entry.offset;
      size[axis] = Math.max(0, entry.size);
    } else {
      const near = overlayCanvasLine(design, axis, slot.anchorMin[axis]) + d * entry.start;
      const far = overlayCanvasLine(design, axis, slot.anchorMax[axis]) - d * entry.end;
      size[axis] = Math.max(0, d * (far - near));
      centers[axis] = (near + far) / 2;
      stretched[axis] = true;
    }
  }
  const offset = overlayCanvasAlignmentOffset(size, slot.alignment);
  for (const axis of [0, 1] as const) if (stretched[axis]) position[axis] = centers[axis] - offset[axis];
  return { position, size };
}
