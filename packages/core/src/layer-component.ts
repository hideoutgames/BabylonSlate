/**
 * Layer Component: shows a Scene Layer Actor Class or a Scene Layer asset from an actor in a world Scene, either on a
 * quad in the world (World) or on screen where the component projects (Screen). Its content runs as a hosted Scene
 * Layer instance the component owns ([scene-layers.md](../../../.agents/reference/architecture/scene-layers.md)).
 * Everything here is Babylon-free: the editor, the game worker and the renderer share it.
 */
import type { CameraView, CursorRay } from "./cursor-ray";
import { quatRotateVector } from "./euler";
import type { Quat, Vec3 } from "./math-rng";
import {
  sceneLayerCanvasRect,
  type SceneLayerAnchor,
  type SceneLayerCanvasDesign,
  type SceneLayerRect,
} from "./scene-layer-canvas";
import { normalizeUpdateRate, type UpdateRate } from "./update-rate";
import { COLOR_RANGE, holdToRange, numberInRange, type ValueRange } from "./value-range";
import { DEFAULT_PIXELS_PER_UNIT, resolvePixelsPerUnit } from "./world-units";

export const LAYER_COMPONENT_CLASS_ID = "LayerComponent";

export const LAYER_COMPONENT_SPACES = ["world", "screen"] as const;
export type LayerComponentSpace = (typeof LAYER_COMPONENT_SPACES)[number];
export const LAYER_COMPONENT_SPACE_LABELS: Record<LayerComponentSpace, string> = { world: "World", screen: "Screen" };

export const LAYER_COMPONENT_BLEND_MODES = ["translucent", "masked", "opaque"] as const;
export type LayerComponentBlendMode = (typeof LAYER_COMPONENT_BLEND_MODES)[number];
export const LAYER_COMPONENT_BLEND_MODE_LABELS: Record<LayerComponentBlendMode, string> = {
  translucent: "Translucent",
  masked: "Masked",
  opaque: "Opaque",
};

/** Live hosted instances a session draws at once; a component past it shows nothing and logs a warning. */
export const LAYER_COMPONENT_MAX_LIVE = 32;
/** Largest side of a World component's target, in pixels: a larger Draw Size is drawn at a lower resolution. */
export const LAYER_COMPONENT_MAX_TARGET_SIDE = 4096;
/** Largest area of a World component's target, in pixels. */
export const LAYER_COMPONENT_MAX_TARGET_PIXELS = 4096 * 2048;
/** Masked quads keep a texel whose coverage reaches this. */
export const LAYER_COMPONENT_MASK_CUTOFF = 0.5;

export const LAYER_COMPONENT_DEFAULT_DRAW_SIZE: readonly [number, number] = [500, 500];

/** Where a component's content comes from: a Scene Layer Actor Class (spawned as its one root actor) or a whole Scene Layer asset. */
export type LayerComponentSource =
  | { kind: "class"; classId: string }
  | { kind: "asset"; assetGuid: string };

export type LayerComponentProperties = {
  /** A Scene Layer Actor Class; wins over `layerAssetGuid` when both are set. */
  layerActorClassId: string | null;
  /** A Scene Layer asset. */
  layerAssetGuid: string | null;
  space: LayerComponentSpace;
  /** The canvas in design pixels: width, height. */
  drawSize: [number, number];
  /** The canvas point placed at the component, 0, 0 the top left and 1, 1 the bottom right. */
  pivot: [number, number];
  /** World: design pixels per world unit (world size = Draw Size / this, then the component's scale). */
  pixelsPerUnit: number;
  blendMode: LayerComponentBlendMode;
  /** The canvas's clear colour, linear RGBA; transparent by default. */
  backgroundColor: [number, number, number, number];
  twoSided: boolean;
  updateRate: UpdateRate;
  manualRedraw: boolean;
  receiveInput: boolean;
  /** Hidden beyond this distance from the camera (`layerComponentViewDistance`); 0 is no limit. */
  maxDrawDistance: number;
  /** Screen: order among screen components (all draw below every Scene Layer); ties draw far to near. */
  zOrder: number;
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function reference(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** `[x, y]` from an array or a script's `{ x, y }`. */
function pair(value: unknown): [unknown, unknown] {
  if (Array.isArray(value)) return [value[0], value[1]];
  const source = record(value);
  return [source.x, source.y];
}

/** What a Layer Component's numbers are held to by the Inspector and by a write while the game runs. */
export const LAYER_COMPONENT_RANGES = {
  backgroundColor: COLOR_RANGE,
  drawSize: { min: 1, max: 16384, whole: true },
  pixelsPerUnit: { min: 0.01 },
  maxDrawDistance: { min: 0 },
  zOrder: { whole: true },
} as const satisfies Record<string, ValueRange>;

function parseDrawSize(value: unknown): [number, number] {
  const [x, y] = pair(value);
  const side = (entry: unknown, fallback: number) => finite(entry) && entry >= 1 ? holdToRange(entry, LAYER_COMPONENT_RANGES.drawSize) : fallback;
  return [side(x, LAYER_COMPONENT_DEFAULT_DRAW_SIZE[0]), side(y, LAYER_COMPONENT_DEFAULT_DRAW_SIZE[1])];
}

function parsePivot(value: unknown): [number, number] {
  const [x, y] = pair(value);
  return [finite(x) ? x : 0.5, finite(y) ? y : 0.5];
}

function parseColor(value: unknown): [number, number, number, number] {
  const source = Array.isArray(value) ? value : (() => { const v = record(value); return [v.x ?? v.r, v.y ?? v.g, v.z ?? v.b, v.w ?? v.a]; })();
  const channel = (entry: unknown, fallback: number) => finite(entry) ? Math.min(1, Math.max(0, entry)) : fallback;
  return [channel(source[0], 0), channel(source[1], 0), channel(source[2], 0), channel(source[3], source.length >= 4 ? 0 : 1)];
}

export function parseLayerComponentProperties(value: unknown): LayerComponentProperties {
  const v = record(value);
  return {
    layerActorClassId: reference(v.layerActorClassId),
    layerAssetGuid: reference(v.layerAssetGuid),
    space: (LAYER_COMPONENT_SPACES as readonly unknown[]).includes(v.space) ? v.space as LayerComponentSpace : "world",
    drawSize: parseDrawSize(v.drawSize),
    pivot: parsePivot(v.pivot),
    pixelsPerUnit: resolvePixelsPerUnit(v.pixelsPerUnit),
    blendMode: (LAYER_COMPONENT_BLEND_MODES as readonly unknown[]).includes(v.blendMode) ? v.blendMode as LayerComponentBlendMode : "translucent",
    backgroundColor: v.backgroundColor === undefined ? [0, 0, 0, 0] : parseColor(v.backgroundColor),
    twoSided: v.twoSided === true,
    updateRate: normalizeUpdateRate(v.updateRate),
    manualRedraw: v.manualRedraw === true,
    receiveInput: v.receiveInput !== false,
    maxDrawDistance: numberInRange(v.maxDrawDistance, 0, LAYER_COMPONENT_RANGES.maxDrawDistance),
    zOrder: numberInRange(v.zOrder, 0, LAYER_COMPONENT_RANGES.zOrder),
  };
}

/**
 * What the renderer needs to show a hosted layer for its Layer Component (`sceneLayerCreate.host`, `sceneLayerHost`):
 * the component's display properties, which component it is and the render slot of its owner, whose visual carries the
 * component's pose.
 */
export type LayerComponentHost = Omit<LayerComponentProperties, "layerActorClassId" | "layerAssetGuid"> & {
  componentId: string;
  ownerActorGuid: string;
  ownerSlotId: number | null;
  /** The component is visible; the renderer hides a hidden owner's (`SceneLayerCompositor`'s `hostNode`). */
  visible: boolean;
};

/** Authored defaults a new component starts with. */
export function createDefaultLayerComponentProperties(): Record<string, unknown> {
  return { space: "world", drawSize: [...LAYER_COMPONENT_DEFAULT_DRAW_SIZE], pivot: [0.5, 0.5], pixelsPerUnit: DEFAULT_PIXELS_PER_UNIT };
}

/** What the component shows: its Class, else its Scene Layer asset, else nothing. */
export function layerComponentSource(properties: Pick<LayerComponentProperties, "layerActorClassId" | "layerAssetGuid">): LayerComponentSource | null {
  if (properties.layerActorClassId) return { kind: "class", classId: properties.layerActorClassId };
  if (properties.layerAssetGuid) return { kind: "asset", assetGuid: properties.layerAssetGuid };
  return null;
}

/**
 * The hosted layer's canvas design: Draw Size as a Custom canvas at its pixel size, its view is the canvas itself, so Canvas slots
 * move nothing and one design pixel is one pixel of the target (World) or of the layer output (Screen). A Scene Layer asset keeps its
 * Root (where its origin sits on the canvas); a Class's root actor sits at the canvas centre, as its Prefab frame's
 * default Root does.
 */
export function layerComponentCanvasDesign(drawSize: readonly [number, number], rootAnchor: SceneLayerAnchor = "center"): SceneLayerCanvasDesign {
  return { sizeMode: "custom", customSizePx: { width: drawSize[0], height: drawSize[1] }, rootAnchor, scaling: "truePixelSize" };
}

/** The hosted canvas in layer units: Draw Size, in design pixels. */
export function layerComponentCanvasRect(design: SceneLayerCanvasDesign): SceneLayerRect {
  return sceneLayerCanvasRect(design, { resolution: { width: 1, height: 1 } }, null)!;
}

/** A World component's quad in its own space: size in world units and the centre's offset from the component (Y up). */
export function layerComponentQuad(properties: Pick<LayerComponentProperties, "drawSize" | "pivot" | "pixelsPerUnit">): {
  width: number; height: number; offsetX: number; offsetY: number;
} {
  const width = properties.drawSize[0] / properties.pixelsPerUnit;
  const height = properties.drawSize[1] / properties.pixelsPerUnit;
  return { width, height, offsetX: (0.5 - properties.pivot[0]) * width, offsetY: (properties.pivot[1] - 0.5) * height };
}

/** A World component's world pose: its position, rotation and scale. */
export type LayerComponentPose = { position: Vec3; rotation: Quat; scale: Vec3 };

export type LayerComponentQuadHit = {
  /** Along the ray from its origin, in world units. */
  distance: number;
  /** Across the canvas, 0 at the left and 1 at the right. */
  u: number;
  /** Down the canvas, 0 at the top and 1 at the bottom. */
  v: number;
  /** The ray met the side the quad faces (local -Z). */
  front: boolean;
  location: Vec3;
};

/**
 * Where `ray` meets a World component's quad: its distance and the canvas point (`u`, `v`). The quad lies in the
 * component's local XY plane and faces local -Z, as a Plane mesh does; the back shows the canvas mirrored, so its
 * point is mirrored too. Null on a miss, behind the ray's origin or past its end, or on the back of a one-sided quad.
 */
export function layerComponentRayHit(
  ray: CursorRay,
  pose: LayerComponentPose,
  properties: Pick<LayerComponentProperties, "drawSize" | "pivot" | "pixelsPerUnit" | "twoSided">,
  /** False keeps a point outside the quad (on its plane), for a drag that left it. */
  bounded = true,
): LayerComponentQuadHit | null {
  const inverse = { x: -pose.rotation.x, y: -pose.rotation.y, z: -pose.rotation.z, w: pose.rotation.w };
  const sx = pose.scale.x || 1e-9, sy = pose.scale.y || 1e-9, sz = pose.scale.z || 1e-9;
  const relative = { x: ray.origin.x - pose.position.x, y: ray.origin.y - pose.position.y, z: ray.origin.z - pose.position.z };
  const local = quatRotateVector(inverse, relative);
  const origin = { x: local.x / sx, y: local.y / sy, z: local.z / sz };
  const turned = quatRotateVector(inverse, ray.direction);
  const direction = { x: turned.x / sx, y: turned.y / sy, z: turned.z / sz };
  if (Math.abs(direction.z) < 1e-12) return null;
  const t = -origin.z / direction.z;
  if (!(t >= 0)) return null;
  const point = { x: origin.x + direction.x * t, y: origin.y + direction.y * t };
  const quad = layerComponentQuad(properties);
  const left = quad.offsetX - quad.width / 2;
  const top = quad.offsetY + quad.height / 2;
  const u = (point.x - left) / quad.width;
  const v = (top - point.y) / quad.height;
  if (bounded && !(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null;
  // Local -Z faces the viewer when the ray travels along +Z locally.
  const front = direction.z > 0;
  if (!front && !properties.twoSided) return null;
  // The world hit point: the local one scaled and turned back into the world.
  const hitWorld = quatRotateVector(pose.rotation, { x: point.x * sx, y: point.y * sy, z: 0 });
  const location = { x: hitWorld.x + pose.position.x, y: hitWorld.y + pose.position.y, z: hitWorld.z + pose.position.z };
  const distance = Math.hypot(location.x - ray.origin.x, location.y - ray.origin.y, location.z - ray.origin.z);
  const end = Math.hypot(ray.end.x - ray.origin.x, ray.end.y - ray.origin.y, ray.end.z - ray.origin.z);
  if (end > 0 && distance > end) return null;
  return { distance, u: front ? u : 1 - u, v, front, location };
}

/** A canvas point (`u`, `v` across and down) in the hosted layer's units. */
export function layerComponentCanvasToLayer(canvas: SceneLayerRect, u: number, v: number): { x: number; y: number } {
  return { x: canvas.center[0] + (u - 0.5) * canvas.width, y: canvas.center[1] + (0.5 - v) * canvas.height };
}

/** Where a world point shows on a view: canvas pixels (Y down) for `canvas`, and its view depth (`w > 0` in front). */
export function projectViewPoint(
  point: Vec3,
  canvas: { width: number; height: number },
  view: CameraView,
): { x: number; y: number; depth: number; inFront: boolean } {
  const inverse = { x: -view.rotation.x, y: -view.rotation.y, z: -view.rotation.z, w: view.rotation.w };
  const local = quatRotateVector(inverse, { x: point.x - view.position.x, y: point.y - view.position.y, z: point.z - view.position.z });
  const w = view.projection === "perspective" ? local.z : 1;
  const inFront = local.z > 0;
  const safeW = Math.abs(w) > 1e-9 ? w : 1e-9;
  const ndcX = (local.x * view.scaleX) / safeW + view.offsetX;
  const ndcY = (local.y * view.scaleY) / safeW + view.offsetY;
  return {
    x: ((ndcX + 1) / 2) * canvas.width,
    y: ((1 - ndcY) / 2) * canvas.height,
    depth: local.z,
    inFront,
  };
}

/**
 * How far `position` is from `view` as Max Draw Distance counts it: from the camera, or in a 2D view across the plane
 * from the view's centre, since such a camera's depth in front of the plane means nothing.
 */
export function layerComponentViewDistance(position: Vec3, view: CameraView): number {
  const x = position.x - view.position.x, y = position.y - view.position.y, z = position.z - view.position.z;
  if (!view.twoD) return Math.hypot(x, y, z);
  const { rotation } = view;
  const local = quatRotateVector({ x: -rotation.x, y: -rotation.y, z: -rotation.z, w: rotation.w }, { x, y, z });
  return Math.hypot(local.x, local.y);
}

/** The world point at the centre of a World component's quad, which Max Draw Distance measures to. */
export function layerComponentQuadCentre(pose: LayerComponentPose, properties: Pick<LayerComponentProperties, "drawSize" | "pivot" | "pixelsPerUnit">): Vec3 {
  const { offsetX, offsetY } = layerComponentQuad(properties);
  const offset = quatRotateVector(pose.rotation, { x: offsetX * pose.scale.x, y: offsetY * pose.scale.y, z: 0 });
  return { x: pose.position.x + offset.x, y: pose.position.y + offset.y, z: pose.position.z + offset.z };
}

/**
 * A Screen component's placement: the canvas pixel where its pivot shows, or null when it is behind the camera (nothing
 * is behind a 2D view) or past its Max Draw Distance. `depth` is along the view's axis, `distance` from its position.
 */
export function layerComponentScreenPoint(
  position: Vec3,
  canvas: { width: number; height: number },
  view: CameraView,
  maxDrawDistance: number,
): { x: number; y: number; depth: number; distance: number } | null {
  const projected = projectViewPoint(position, canvas, view);
  if (!projected.inFront && !view.twoD) return null;
  const distance = Math.hypot(position.x - view.position.x, position.y - view.position.y, position.z - view.position.z);
  if (maxDrawDistance > 0 && layerComponentViewDistance(position, view) > maxDrawDistance) return null;
  if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) return null;
  return { x: projected.x, y: projected.y, depth: projected.depth, distance };
}

/**
 * A Screen component's canvas point (`u`, `v`) under a canvas pixel, given where its pivot shows (`anchor`, the same
 * pixels) and how many canvas pixels one design pixel spans (`pixelsPerDesignPixel`). Inside is `0 <= u, v <= 1`.
 */
export function layerComponentScreenCanvasPoint(
  point: { x: number; y: number },
  anchor: { x: number; y: number },
  properties: Pick<LayerComponentProperties, "drawSize" | "pivot">,
  pixelsPerDesignPixel: number,
): { u: number; v: number } {
  const scale = pixelsPerDesignPixel > 0 ? pixelsPerDesignPixel : 1;
  const width = properties.drawSize[0] * scale;
  const height = properties.drawSize[1] * scale;
  return {
    u: (point.x - anchor.x) / width + properties.pivot[0],
    v: (point.y - anchor.y) / height + properties.pivot[1],
  };
}

/**
 * A World component's target size: Draw Size at `rasterScale` texels per design pixel (the texels per pixel Scene Layers
 * draw at on screen, so the panel's content is as sharp as the same content on screen), scaled down uniformly to the
 * side and area limits (never cropped).
 */
export function layerComponentTargetSize(
  drawSize: readonly [number, number],
  maxTextureSize = LAYER_COMPONENT_MAX_TARGET_SIDE,
  rasterScale = 1,
): { width: number; height: number } {
  const scale = Number.isFinite(rasterScale) && rasterScale > 0 ? rasterScale : 1;
  const wanted = [drawSize[0] * scale, drawSize[1] * scale] as const;
  const side = Math.min(maxTextureSize, LAYER_COMPONENT_MAX_TARGET_SIDE);
  let factor = Math.min(1, side / wanted[0], side / wanted[1]);
  const area = wanted[0] * wanted[1] * factor * factor;
  if (area > LAYER_COMPONENT_MAX_TARGET_PIXELS) factor *= Math.sqrt(LAYER_COMPONENT_MAX_TARGET_PIXELS / area);
  return { width: Math.max(1, Math.floor(wanted[0] * factor)), height: Math.max(1, Math.floor(wanted[1] * factor)) };
}

/** What makes Layer Components share one editor preview: the same source drawn at the same Draw Size. */
export function layerComponentPreviewKey(properties: unknown): string | null {
  const parsed = parseLayerComponentProperties(properties);
  const source = layerComponentSource(parsed);
  if (!source) return null;
  return `${source.kind === "class" ? `class:${source.classId}` : `asset:${source.assetGuid}`}@${parsed.drawSize[0]}x${parsed.drawSize[1]}`;
}

/** One source the editor previews for its Layer Components: its content as a 2D Scene, at a Draw Size. */
export type LayerComponentPreview = {
  /** `layerComponentPreviewKey` of the components that show it. */
  key: string;
  /** The content laid out as the Scene Layer or Prefab editor shows it (a Class's Prefab stand-ins, a layer's actors). */
  scene: import("./scene").SerializedScene;
  drawSize: readonly [number, number];
  /** The source's canvas Root: a Scene Layer asset's own; a Class's is the centre. */
  rootAnchor?: SceneLayerAnchor;
};
