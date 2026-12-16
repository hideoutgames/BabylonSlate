import { collision2DBlocksLight, collision2DBlocksPhysics, parseCollision2DBlocks, resolvePixelsPerUnit, type Collision2DBlocks } from "@haptic/core";

/**
 * 2D collision shared by Tileset tiles, Sprites and Sprite Animation frames: a list of shapes, each with what it
 * blocks. Coordinates are normalized over the host rect (the tile cell, the Sprite image or the frame), 0 to 1, with
 * Y down from the top edge as image pixels are; a circle's radius is a share of the host's width. Conversion to the
 * Y-up world happens only at the physics and light boundary (`collision2DPhysicsGeometry`, `collision2DLightOutlines`).
 */
export interface Collision2DPoint {
  x: number;
  y: number;
}

export type Collision2DBox = { kind: "box"; x: number; y: number; width: number; height: number; blocks: Collision2DBlocks };
export type Collision2DCircle = { kind: "circle"; x: number; y: number; radius: number; blocks: Collision2DBlocks };
/** Closed, convex or concave; physics splits a concave one into triangles. */
export type Collision2DPolygon = { kind: "polygon"; points: Collision2DPoint[]; blocks: Collision2DBlocks };
/** A polyline, one-sided for light unless `loop` closes it. */
export type Collision2DChain = { kind: "chain"; points: Collision2DPoint[]; loop: boolean; blocks: Collision2DBlocks };

export type Collision2DShape = Collision2DBox | Collision2DCircle | Collision2DPolygon | Collision2DChain;
export type Collision2DShapeKind = Collision2DShape["kind"];

/** Every shape of one host; empty is no collision. */
export type Collision2D = Collision2DShape[];

export const COLLISION_2D_SHAPE_KINDS: readonly Collision2DShapeKind[] = ["box", "circle", "polygon", "chain"];
/** Most shapes one host keeps; parsing drops the rest. */
export const COLLISION_2D_SHAPE_LIMIT = 32;
/** Most points one polygon or chain keeps. */
export const COLLISION_2D_POINT_LIMIT = 64;
/** Smallest box side or circle radius, in host units. */
export const COLLISION_2D_MIN_SIZE = 0.001;
const FULL_EPSILON = 1e-6;
/** Segments a circle's light outline is drawn with, as the physics package draws its circles. */
const CIRCLE_SEGMENTS = 16;

/** One box over the whole host. */
export function fullCollision2DBox(blocks: Collision2DBlocks = "physicsAndLight"): Collision2DBox {
  return { kind: "box", x: 0, y: 0, width: 1, height: 1, blocks };
}

/** A Sprite's or Sprite Animation frame's collision before it is edited: one box over the whole image. */
export function defaultSpriteCollision2D(): Collision2D {
  return [fullCollision2DBox()];
}

/** The shape the editor adds for `kind`: centred, half the host's size. */
export function createCollision2DShape(kind: Collision2DShapeKind, blocks: Collision2DBlocks = "physicsAndLight"): Collision2DShape {
  switch (kind) {
    case "box":
      return { kind, x: 0.25, y: 0.25, width: 0.5, height: 0.5, blocks };
    case "circle":
      return { kind, x: 0.5, y: 0.5, radius: 0.25, blocks };
    case "polygon":
      return { kind, points: [{ x: 0.5, y: 0.25 }, { x: 0.75, y: 0.75 }, { x: 0.25, y: 0.75 }], blocks };
    case "chain":
      return { kind, points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }], loop: false, blocks };
  }
}

/**
 * `shapes` with a deep copy of the shape at `index` right after it, in the same place. Null when there is no such
 * shape or the list already holds `COLLISION_2D_SHAPE_LIMIT`.
 */
export function duplicateCollision2DShape(shapes: Collision2D, index: number): Collision2D | null {
  const original = shapes[index];
  if (!original || shapes.length >= COLLISION_2D_SHAPE_LIMIT) return null;
  const next = [...shapes];
  next.splice(index + 1, 0, structuredClone(original));
  return next;
}

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function parsePoints(value: unknown): Collision2DPoint[] | null {
  if (!Array.isArray(value)) return null;
  const points: Collision2DPoint[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const { x, y } = entry as { x?: unknown; y?: unknown };
    if (!finite(x) || !finite(y)) return null;
    const point = { x: clampUnit(x), y: clampUnit(y) };
    const last = points[points.length - 1];
    if (last && last.x === point.x && last.y === point.y) continue;
    points.push(point);
    if (points.length === COLLISION_2D_POINT_LIMIT) break;
  }
  return points;
}

/** Twice the signed area in host units (Y down, so a clockwise-on-screen ring is negative). */
function signedArea2(points: readonly Collision2DPoint[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index]!, b = points[(index + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum;
}

/** A stored shape, clamped into the host; null for an invalid or degenerate one. */
export function parseCollision2DShape(value: unknown): Collision2DShape | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const blocks = parseCollision2DBlocks(source.blocks);
  switch (source.kind) {
    case "box": {
      if (!finite(source.x) || !finite(source.y) || !finite(source.width) || !finite(source.height)) return null;
      const x = clampUnit(source.x), y = clampUnit(source.y);
      const width = Math.min(1 - x, source.width), height = Math.min(1 - y, source.height);
      if (width < COLLISION_2D_MIN_SIZE || height < COLLISION_2D_MIN_SIZE) return null;
      return { kind: "box", x, y, width, height, blocks };
    }
    case "circle": {
      if (!finite(source.x) || !finite(source.y) || !finite(source.radius)) return null;
      const radius = Math.min(1, source.radius);
      if (radius < COLLISION_2D_MIN_SIZE) return null;
      return { kind: "circle", x: clampUnit(source.x), y: clampUnit(source.y), radius, blocks };
    }
    case "polygon": {
      const points = parsePoints(source.points);
      if (!points) return null;
      const first = points[0], last = points[points.length - 1];
      if (points.length > 1 && first!.x === last!.x && first!.y === last!.y) points.pop();
      if (points.length < 3 || Math.abs(signedArea2(points)) < COLLISION_2D_MIN_SIZE * COLLISION_2D_MIN_SIZE) return null;
      return { kind: "polygon", points, blocks };
    }
    case "chain": {
      const points = parsePoints(source.points);
      if (!points || points.length < 2) return null;
      return { kind: "chain", points, loop: source.loop === true && points.length >= 3, blocks };
    }
    default:
      return null;
  }
}

/** A stored shape list: valid shapes in order, at most `COLLISION_2D_SHAPE_LIMIT`; anything else is no collision. */
export function parseCollision2D(value: unknown): Collision2D {
  if (!Array.isArray(value)) return [];
  const shapes: Collision2D = [];
  for (const entry of value) {
    const shape = parseCollision2DShape(entry);
    if (shape) shapes.push(shape);
    if (shapes.length === COLLISION_2D_SHAPE_LIMIT) break;
  }
  return shapes;
}

/** A box covering the whole host: tiles merge these with their neighbours. */
export function isFullCollision2DBox(shape: Collision2DShape): shape is Collision2DBox {
  return shape.kind === "box" && shape.x <= FULL_EPSILON && shape.y <= FULL_EPSILON &&
    shape.x + shape.width >= 1 - FULL_EPSILON && shape.y + shape.height >= 1 - FULL_EPSILON;
}

/** The list a host has when it holds only one full box with `blocks`, else null. */
export function fullCollision2DBlocks(shapes: Collision2D): Collision2DBlocks | null {
  return shapes.length === 1 && isFullCollision2DBox(shapes[0]!) ? shapes[0]!.blocks : null;
}

/** Shapes mirrored across the host, as Flip Frame mirrors the art. Unflipped lists return as they are. */
export function flipCollision2D(shapes: Collision2D, flipX: boolean | undefined, flipY: boolean | undefined): Collision2D {
  if (!flipX && !flipY) return shapes;
  const point = (p: Collision2DPoint) => ({ x: flipX ? 1 - p.x : p.x, y: flipY ? 1 - p.y : p.y });
  return shapes.map((shape): Collision2DShape => {
    switch (shape.kind) {
      case "box":
        return { ...shape, x: flipX ? 1 - shape.x - shape.width : shape.x, y: flipY ? 1 - shape.y - shape.height : shape.y };
      case "circle":
        return { ...shape, ...point(shape) };
      case "polygon":
        return { ...shape, points: shape.points.map(point) };
      case "chain":
        return { ...shape, points: shape.points.map(point) };
    }
  });
}

/**
 * Where a host rect sits in a Y-up local space: host point (u, v) lands at (`x + u width`, `y - v height`), so
 * (`x`, `y`) is the host's top-left corner. Sizes are world units.
 */
export interface Collision2DFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A Sprite or frame image's rect with its pivot on the origin, as its quad is drawn. */
export function spriteCollision2DFrame(options: {
  pivot: { x: number; y: number };
  pixelWidth: number;
  pixelHeight: number;
  pixelsPerUnit: number;
}): Collision2DFrame {
  const ppu = resolvePixelsPerUnit(options.pixelsPerUnit);
  const width = Math.max(0, options.pixelWidth) / ppu;
  const height = Math.max(0, options.pixelHeight) / ppu;
  return { x: -options.pivot.x * width, y: options.pivot.y * height, width, height };
}

/**
 * A shape placed in a Y-up local space, as physics builds it: `polygon` is convex and counter-clockwise, `circle`
 * has its centre, `chain` is a polyline.
 */
export type Collision2DGeometry =
  | { kind: "polygon"; points: Collision2DPoint[] }
  | { kind: "circle"; center: Collision2DPoint; radius: number }
  | { kind: "chain"; points: Collision2DPoint[]; loop: boolean };

/** A light outline in a Y-up local space: flat XY pairs, `closed` for a solid shape. */
export type Collision2DOutline = { closed: boolean; points: number[] };

const place = (frame: Collision2DFrame, p: Collision2DPoint): Collision2DPoint =>
  ({ x: frame.x + p.x * frame.width, y: frame.y - p.y * frame.height });

/** A box's corners counter-clockwise in Y-up space. */
function boxCorners(shape: Collision2DBox): Collision2DPoint[] {
  const { x, y, width, height } = shape;
  return [{ x, y: y + height }, { x: x + width, y: y + height }, { x: x + width, y }, { x, y }];
}

/** A placed (Y-up) ring, counter-clockwise. */
function counterClockwise(points: Collision2DPoint[]): Collision2DPoint[] {
  return signedArea2(points) < 0 ? points.reverse() : points;
}

/**
 * The shapes of `shapes` that block physics, placed through `frame`: a box is a convex polygon, a circle keeps its
 * centre, a concave polygon is split into triangles (a self-crossing one keeps its points, which physics hulls).
 */
export function collision2DPhysicsGeometry(shapes: Collision2D, frame: Collision2DFrame): Collision2DGeometry[] {
  const out: Collision2DGeometry[] = [];
  for (const shape of shapes) {
    if (!collision2DBlocksPhysics(shape.blocks)) continue;
    switch (shape.kind) {
      case "box":
        out.push({ kind: "polygon", points: counterClockwise(boxCorners(shape).map((p) => place(frame, p))) });
        break;
      case "circle":
        out.push({ kind: "circle", center: place(frame, shape), radius: shape.radius * frame.width });
        break;
      case "polygon": {
        const ring = counterClockwise(shape.points.map((p) => place(frame, p)));
        for (const points of isConvex(ring) ? [ring] : triangulate(ring) ?? [ring]) out.push({ kind: "polygon", points });
        break;
      }
      case "chain":
        out.push({ kind: "chain", points: shape.points.map((p) => place(frame, p)), loop: shape.loop });
        break;
    }
  }
  return out;
}

/** The outlines of `shapes` that block light, placed through `frame`. */
export function collision2DLightOutlines(shapes: Collision2D, frame: Collision2DFrame): Collision2DOutline[] {
  const out: Collision2DOutline[] = [];
  const flat = (points: readonly Collision2DPoint[]) => points.flatMap((p) => { const q = place(frame, p); return [q.x, q.y]; });
  for (const shape of shapes) {
    if (!collision2DBlocksLight(shape.blocks)) continue;
    switch (shape.kind) {
      case "box":
        out.push({ closed: true, points: flat(boxCorners(shape)) });
        break;
      case "circle": {
        const center = place(frame, shape), radius = shape.radius * frame.width;
        const points: number[] = [];
        for (let index = 0; index < CIRCLE_SEGMENTS; index++) {
          const angle = (index / CIRCLE_SEGMENTS) * Math.PI * 2;
          points.push(center.x + Math.cos(angle) * radius, center.y + Math.sin(angle) * radius);
        }
        out.push({ closed: true, points });
        break;
      }
      case "polygon":
        out.push({ closed: true, points: flat(shape.points) });
        break;
      case "chain":
        out.push({ closed: shape.loop, points: flat(shape.points) });
        break;
    }
  }
  return out;
}

/** A placed shape's outline as a polyline (nav bake walls): a polygon or circle is a loop. */
export function collision2DGeometryOutline(geometry: Collision2DGeometry): { points: Collision2DPoint[]; loop: boolean } {
  if (geometry.kind === "chain") return { points: geometry.points, loop: geometry.loop };
  if (geometry.kind === "polygon") return { points: geometry.points, loop: true };
  const points: Collision2DPoint[] = [];
  for (let index = 0; index < CIRCLE_SEGMENTS; index++) {
    const angle = (index / CIRCLE_SEGMENTS) * Math.PI * 2;
    points.push({ x: geometry.center.x + Math.cos(angle) * geometry.radius, y: geometry.center.y + Math.sin(angle) * geometry.radius });
  }
  return { points, loop: true };
}

function cross(o: Collision2DPoint, a: Collision2DPoint, b: Collision2DPoint): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Whether a counter-clockwise ring turns left at every corner. */
function isConvex(ring: readonly Collision2DPoint[]): boolean {
  for (let index = 0; index < ring.length; index++) {
    if (cross(ring[index]!, ring[(index + 1) % ring.length]!, ring[(index + 2) % ring.length]!) < -1e-12) return false;
  }
  return true;
}

function insideTriangle(p: Collision2DPoint, a: Collision2DPoint, b: Collision2DPoint, c: Collision2DPoint): boolean {
  return cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
}

/** Ear clipping of a simple counter-clockwise ring; null when it is not simple (no ear is left). */
function triangulate(ring: readonly Collision2DPoint[]): Collision2DPoint[][] | null {
  const remaining = [...ring];
  const triangles: Collision2DPoint[][] = [];
  let guard = remaining.length * remaining.length;
  while (remaining.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let index = 0; index < remaining.length; index++) {
      const a = remaining[(index + remaining.length - 1) % remaining.length]!;
      const b = remaining[index]!;
      const c = remaining[(index + 1) % remaining.length]!;
      const turn = cross(a, b, c);
      if (turn <= 1e-12) {
        // A straight corner adds nothing; drop it without a triangle.
        if (Math.abs(turn) <= 1e-12) { remaining.splice(index, 1); clipped = true; break; }
        continue;
      }
      if (remaining.some((p) => p !== a && p !== b && p !== c && insideTriangle(p, a, b, c))) continue;
      triangles.push([a, b, c]);
      remaining.splice(index, 1);
      clipped = true;
      break;
    }
    if (!clipped) return null;
  }
  if (remaining.length === 3 && cross(remaining[0]!, remaining[1]!, remaining[2]!) > 1e-12) triangles.push(remaining);
  return triangles.length ? triangles : null;
}

/** Which part of a box a drag moves: an edge, a corner or the whole box. */
export type Collision2DBoxHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw" | "move";

/** A box resized or moved by a drag from `origin` to `pointer`, in host units; it stays inside the host. */
export function resizeCollision2DBox(start: Collision2DBox, handle: Collision2DBoxHandle, pointer: Collision2DPoint, origin: Collision2DPoint): Collision2DBox {
  const min = COLLISION_2D_MIN_SIZE;
  if (handle === "move") {
    return {
      ...start,
      x: Math.min(Math.max(0, start.x + pointer.x - origin.x), Math.max(0, 1 - start.width)),
      y: Math.min(Math.max(0, start.y + pointer.y - origin.y), Math.max(0, 1 - start.height)),
    };
  }
  const right = start.x + start.width, bottom = start.y + start.height;
  let { x, y, width, height } = start;
  const px = clampUnit(pointer.x), py = clampUnit(pointer.y);
  if (handle.includes("e")) width = Math.max(min, px - start.x);
  if (handle.includes("w")) { x = Math.min(px, right - min); width = right - x; }
  if (handle.includes("s")) height = Math.max(min, py - start.y);
  if (handle.includes("n")) { y = Math.min(py, bottom - min); height = bottom - y; }
  return { ...start, x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) };
}

/** A shape moved by (`dx`, `dy`) host units, kept inside the host. */
export function moveCollision2DShape<T extends Collision2DShape>(shape: T, dx: number, dy: number): T {
  switch (shape.kind) {
    case "box":
      return resizeCollision2DBox(shape, "move", { x: dx, y: dy }, { x: 0, y: 0 }) as T;
    case "circle":
      return { ...shape, x: clampUnit(shape.x + dx), y: clampUnit(shape.y + dy) };
    case "polygon":
    case "chain": {
      const xs = shape.points.map((p) => p.x), ys = shape.points.map((p) => p.y);
      const mx = Math.min(Math.max(dx, -Math.min(...xs)), 1 - Math.max(...xs));
      const my = Math.min(Math.max(dy, -Math.min(...ys)), 1 - Math.max(...ys));
      return { ...shape, points: shape.points.map((p) => ({ x: p.x + mx, y: p.y + my })) };
    }
  }
}

/** A polygon or chain with point `index` moved to `point` (clamped into the host). */
export function setCollision2DPoint<T extends Collision2DPolygon | Collision2DChain>(shape: T, index: number, point: Collision2DPoint): T {
  if (index < 0 || index >= shape.points.length) return shape;
  const points = shape.points.slice();
  points[index] = { x: clampUnit(point.x), y: clampUnit(point.y) };
  return { ...shape, points };
}

/** A polygon or chain with `point` inserted after point `index`; unchanged at the point limit. */
export function insertCollision2DPoint<T extends Collision2DPolygon | Collision2DChain>(shape: T, index: number, point: Collision2DPoint): T {
  if (shape.points.length >= COLLISION_2D_POINT_LIMIT || index < 0 || index >= shape.points.length) return shape;
  const points = shape.points.slice();
  points.splice(index + 1, 0, { x: clampUnit(point.x), y: clampUnit(point.y) });
  return { ...shape, points };
}

/** A polygon or chain without point `index`; unchanged when that would leave a polygon under 3 or a chain under 2. */
export function removeCollision2DPoint<T extends Collision2DPolygon | Collision2DChain>(shape: T, index: number): T {
  const minimum = shape.kind === "polygon" ? 3 : 2;
  if (shape.points.length <= minimum || index < 0 || index >= shape.points.length) return shape;
  const points = shape.points.filter((_, at) => at !== index);
  return shape.kind === "chain" && points.length < 3 ? { ...shape, points, loop: false } : { ...shape, points };
}

/**
 * The edge of a polygon or chain nearest `pointer` (host units, measured in `aspect`-scaled space so a wide host
 * is measured as it is shown): its first point's index, where the point there projects, and the distance.
 */
export function nearestCollision2DEdge(
  shape: Collision2DPolygon | Collision2DChain,
  pointer: Collision2DPoint,
  aspect = 1,
): { index: number; point: Collision2DPoint; distance: number } | null {
  const closed = shape.kind === "polygon" || shape.loop;
  const count = closed ? shape.points.length : shape.points.length - 1;
  let best: { index: number; point: Collision2DPoint; distance: number } | null = null;
  for (let index = 0; index < count; index++) {
    const a = shape.points[index]!, b = shape.points[(index + 1) % shape.points.length]!;
    const ex = (b.x - a.x) * aspect, ey = b.y - a.y;
    const length2 = ex * ex + ey * ey;
    const t = length2 > 0 ? Math.min(1, Math.max(0, (((pointer.x - a.x) * aspect) * ex + (pointer.y - a.y) * ey) / length2)) : 0;
    const point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    const distance = Math.hypot((pointer.x - point.x) * aspect, pointer.y - point.y);
    if (!best || distance < best.distance) best = { index, point, distance };
  }
  return best;
}

/** Whether a host point lies on or inside a solid shape, or within `tolerance` of a chain. */
export function collision2DShapeContains(shape: Collision2DShape, point: Collision2DPoint, tolerance = 0.02, aspect = 1): boolean {
  switch (shape.kind) {
    case "box":
      return point.x >= shape.x && point.x <= shape.x + shape.width && point.y >= shape.y && point.y <= shape.y + shape.height;
    case "circle":
      return Math.hypot((point.x - shape.x) * aspect, point.y - shape.y) <= shape.radius * aspect;
    case "polygon": {
      let inside = false;
      for (let i = 0, j = shape.points.length - 1; i < shape.points.length; j = i++) {
        const a = shape.points[i]!, b = shape.points[j]!;
        if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      }
      return inside;
    }
    case "chain":
      return (nearestCollision2DEdge(shape, point, aspect)?.distance ?? Infinity) <= tolerance;
  }
}
