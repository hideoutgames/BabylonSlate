import type { NavBakeMeshPart } from "./geometry";
import { recastToWorld, worldToRecast } from "./remap";
import { DEFAULT_NAV_MESH_SETTINGS, NAV_UNITS_PER_METRE, type NavMeshPlane, type NavObstacleKind, type NavPoint } from "./types";

export type SolidBlockerInput = {
  kind: NavObstacleKind;
  pose: NavPoint;
  size: NavPoint;
  /** World quaternion. Missing is identity (axis-aligned). */
  rotation?: { x: number; y: number; z: number; w: number };
};

export type XyBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export type XyChain = {
  points: Array<{ x: number; y: number }>;
  loop: boolean;
};

const BOX_FACE_QUADS: Array<[number, number, number, number]> = [
  [0, 1, 2, 3],
  [5, 4, 7, 6],
  [4, 0, 3, 7],
  [1, 5, 6, 2],
  [3, 2, 6, 7],
  [4, 5, 1, 0],
];

function pushQuad(
  positions: number[],
  indices: number[],
  corners: NavPoint[],
): void {
  const base = positions.length / 3;
  for (const corner of corners) {
    positions.push(corner.x, corner.y, corner.z);
  }
  indices.push(
    base + 0,
    base + 3,
    base + 2,
    base + 0,
    base + 2,
    base + 1,
  );
}

const IDENTITY_ROTATION = { x: 0, y: 0, z: 0, w: 1 };

/** Width of the wall a zero-thickness 2D chain edge bakes to. */
const WALL_THICKNESS = 0.8 * NAV_UNITS_PER_METRE;
/** How tall walls and solids stand over the walk plane (Recast Y) when an X/Y NavMesh bakes (2 m). */
export const NAV_2D_WALL_HEIGHT = 2 * NAV_UNITS_PER_METRE;
/** How far over the walk plane they start: two of an X/Y bake's cells, so no wall shares a cell with the floor. */
const NAV_2D_WALL_BASE = 2 * DEFAULT_NAV_MESH_SETTINGS.cellHeight;
/** A Nav Mesh Blocker's volume at scale 1: a 1 m box, or a 1 m cylinder 1 m tall, as the editor draws it. */
export const NAV_BLOCKER_UNIT_SIZE = NAV_UNITS_PER_METRE;
/** The thinnest a blocker bakes on any axis (5 cm). */
const MIN_BLOCKER_EXTENT = 0.05 * NAV_UNITS_PER_METRE;

function rotatePoint(
  rotation: { x: number; y: number; z: number; w: number },
  point: NavPoint,
): NavPoint {
  const { x: qx, y: qy, z: qz, w: qw } = rotation;
  const tx = 2 * (qy * point.z - qz * point.y);
  const ty = 2 * (qz * point.x - qx * point.z);
  const tz = 2 * (qx * point.y - qy * point.x);
  return {
    x: point.x + qw * tx + (qy * tz - qz * ty),
    y: point.y + qw * ty + (qz * tx - qx * tz),
    z: point.z + qw * tz + (qx * ty - qy * tx),
  };
}

function addPoint(a: NavPoint, b: NavPoint): NavPoint {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function asRotation(
  value: { x: number; y: number; z: number; w: number } | undefined,
): { x: number; y: number; z: number; w: number } {
  if (!value) return IDENTITY_ROTATION;
  const { x, y, z, w } = value;
  if (![x, y, z, w].every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
    return IDENTITY_ROTATION;
  }
  const length = Math.hypot(x, y, z, w);
  if (length < 1e-8) return IDENTITY_ROTATION;
  return { x: x / length, y: y / length, z: z / length, w: w / length };
}

/** World AABB of a box whose local size is `scale` and whose center is `position`. */
export function rotatedBoxWorldAabb(
  position: [number, number, number],
  rotation: [number, number, number, number],
  scale: [number, number, number],
): { center: NavPoint; size: NavPoint; min: NavPoint; max: NavPoint } {
  const hx = Math.abs(scale[0] ?? 1) * NAV_BLOCKER_UNIT_SIZE / 2;
  const hy = Math.abs(scale[1] ?? 1) * NAV_BLOCKER_UNIT_SIZE / 2;
  const hz = Math.abs(scale[2] ?? 1) * NAV_BLOCKER_UNIT_SIZE / 2;
  const quat = asRotation({
    x: rotation[0] ?? 0,
    y: rotation[1] ?? 0,
    z: rotation[2] ?? 0,
    w: rotation[3] ?? 1,
  });
  const origin = { x: position[0], y: position[1], z: position[2] };
  const signs: Array<[number, number, number]> = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const [sx, sy, sz] of signs) {
    const world = addPoint(
      origin,
      rotatePoint(quat, { x: sx * hx, y: sy * hy, z: sz * hz }),
    );
    minX = Math.min(minX, world.x);
    minY = Math.min(minY, world.y);
    minZ = Math.min(minZ, world.z);
    maxX = Math.max(maxX, world.x);
    maxY = Math.max(maxY, world.y);
    maxZ = Math.max(maxZ, world.z);
  }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    center: {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      z: (minZ + maxZ) / 2,
    },
    size: {
      x: Math.max(MIN_BLOCKER_EXTENT, maxX - minX),
      y: Math.max(MIN_BLOCKER_EXTENT, maxY - minY),
      z: Math.max(MIN_BLOCKER_EXTENT, maxZ - minZ),
    },
  };
}

function transformLocalPoint(
  pose: NavPoint,
  rotation: { x: number; y: number; z: number; w: number } | undefined,
  local: NavPoint,
): NavPoint {
  return addPoint(pose, rotatePoint(asRotation(rotation), local));
}

function boxMesh(
  pose: NavPoint,
  size: NavPoint,
  rotation?: { x: number; y: number; z: number; w: number },
): {
  positions: number[];
  indices: number[];
} {
  const hx = Math.max(size.x, MIN_BLOCKER_EXTENT) / 2;
  const hy = Math.max(size.y, MIN_BLOCKER_EXTENT) / 2;
  const hz = Math.max(size.z, MIN_BLOCKER_EXTENT) / 2;
  const local: NavPoint[] = [
    { x: -hx, y: -hy, z: -hz },
    { x: hx, y: -hy, z: -hz },
    { x: hx, y: hy, z: -hz },
    { x: -hx, y: hy, z: -hz },
    { x: -hx, y: -hy, z: hz },
    { x: hx, y: -hy, z: hz },
    { x: hx, y: hy, z: hz },
    { x: -hx, y: hy, z: hz },
  ];
  const verts = local.map((point) => transformLocalPoint(pose, rotation, point));
  const positions: number[] = [];
  const indices: number[] = [];
  for (const face of BOX_FACE_QUADS) {
    pushQuad(positions, indices, [
      verts[face[0]]!,
      verts[face[1]]!,
      verts[face[2]]!,
      verts[face[3]]!,
    ]);
  }
  return { positions, indices };
}

/** Upright (elliptic) cylinder whose X/Z size are diameters, like the editor's unit cylinder scaled by the actor. */
function cylinderMesh(
  pose: NavPoint,
  size: NavPoint,
  rotation?: { x: number; y: number; z: number; w: number },
): {
  positions: number[];
  indices: number[];
} {
  const radiusX = Math.max(size.x, MIN_BLOCKER_EXTENT) / 2;
  const radiusZ = Math.max(size.z, MIN_BLOCKER_EXTENT) / 2;
  const height = Math.max(size.y, MIN_BLOCKER_EXTENT);
  const segments = 12;
  const y0 = -height / 2;
  const y1 = height / 2;
  const positions: number[] = [];
  const indices: number[] = [];
  const ring: NavPoint[] = [];
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    ring.push({
      x: Math.cos(angle) * radiusX,
      y: 0,
      z: Math.sin(angle) * radiusZ,
    });
  }
  const world = (local: NavPoint) => transformLocalPoint(pose, rotation, local);
  for (let i = 0; i < segments; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % segments]!;
    pushQuad(positions, indices, [
      world({ x: a.x, y: y0, z: a.z }),
      world({ x: b.x, y: y0, z: b.z }),
      world({ x: b.x, y: y1, z: b.z }),
      world({ x: a.x, y: y1, z: a.z }),
    ]);
  }
  const bottom: NavPoint[] = [];
  const top: NavPoint[] = [];
  for (const point of ring) {
    bottom.push(world({ x: point.x, y: y0, z: point.z }));
    top.push(world({ x: point.x, y: y1, z: point.z }));
  }
  for (let i = 1; i < segments - 1; i += 1) {
    const base = positions.length / 3;
    positions.push(
      bottom[0]!.x,
      bottom[0]!.y,
      bottom[0]!.z,
      bottom[i]!.x,
      bottom[i]!.y,
      bottom[i]!.z,
      bottom[i + 1]!.x,
      bottom[i + 1]!.y,
      bottom[i + 1]!.z,
    );
    indices.push(base, base + 2, base + 1);
    const topBase = positions.length / 3;
    positions.push(
      top[0]!.x,
      top[0]!.y,
      top[0]!.z,
      top[i]!.x,
      top[i]!.y,
      top[i]!.z,
      top[i + 1]!.x,
      top[i + 1]!.y,
      top[i + 1]!.z,
    );
    indices.push(topBase, topBase + 1, topBase + 2);
  }
  return { positions, indices };
}

/**
 * Closed solid Recast can voxelise as a carve (static unwalkable blocker).
 * `pose` is the center and `size` the full extent; a cylinder stands on Y and
 * its X/Z sizes are diameters.
 */
export function solidBlockerMesh(input: SolidBlockerInput): {
  positions: number[];
  indices: number[];
} {
  if (input.kind === "cylinder") {
    return cylinderMesh(input.pose, input.size, input.rotation);
  }
  return boxMesh(input.pose, input.size, input.rotation);
}

type SolidMesh = { positions: number[]; indices: number[] };

/**
 * An upright solid standing on the walk plane as a wall of an X/Y bake, which has no top to walk on: every face that
 * looks up is turned over, so Recast sees only a low ceiling over the floor inside the wall, where no agent has room to
 * stand. The solid starts `NAV_2D_WALL_BASE` over the floor, since Recast makes a cell that both share walkable at the
 * wall's height when it reads the wall first (Tiled and Dynamic bakes sort their triangles).
 */
function flatWall({ positions: upright, indices }: SolidMesh): SolidMesh {
  const positions = upright.map((value, index) => index % 3 === 1 ? Math.max(value, NAV_2D_WALL_BASE) : value);
  const turned = [...indices];
  for (let i = 0; i + 2 < turned.length; i += 3) {
    const [a, b, c] = [turned[i]! * 3, turned[i + 1]! * 3, turned[i + 2]! * 3];
    // The Y of the triangle's normal, as Recast computes it.
    const up = (positions[b + 2]! - positions[a + 2]!) * (positions[c]! - positions[a]!) -
      (positions[b]! - positions[a]!) * (positions[c + 2]! - positions[a + 2]!);
    if (up > 0) [turned[i + 1], turned[i + 2]] = [turned[i + 2]!, turned[i + 1]!];
  }
  return { positions, indices: turned };
}

/** Recast XZ walkable quad from X/Y bounds. Recast Y is up. */
export function recastWalkableQuadFromXy(bounds: XyBounds): {
  positions: number[];
  indices: number[];
} {
  const min = worldToRecast({ x: bounds.minX, y: bounds.minY, z: 0 });
  const max = worldToRecast({ x: bounds.maxX, y: bounds.maxY, z: 0 });
  return {
    positions: [
      min.x, 0, min.z,
      max.x, 0, min.z,
      max.x, 0, max.z,
      min.x, 0, max.z,
    ],
    indices: [0, 3, 2, 0, 2, 1],
  };
}

/** Recast rotation about +Y that turns local +X onto the angle `radians` on the X/Y plane (CCW). */
function recastYawFromXyAngle(radians: number): { x: number; y: number; z: number; w: number } {
  // World XY maps to Recast XZ, so a CCW turn in XY is a negative Recast yaw.
  return { x: 0, y: Math.sin(-radians / 2), z: 0, w: Math.cos(-radians / 2) };
}

/**
 * Extrude XY polylines into Recast XZ walls of `height` (Recast Y). Each edge
 * becomes a box along that edge, `WALL_THICKNESS` across it.
 */
export function recastWallsFromXyChains(
  chains: readonly XyChain[],
  height: number,
): { positions: number[]; indices: number[] } {
  const wallHeight = Math.max(height, MIN_BLOCKER_EXTENT);
  const parts: Array<{ positions: number[]; indices: number[] }> = [];
  for (const chain of chains) {
    if (chain.points.length < 2) continue;
    const count = chain.loop ? chain.points.length : chain.points.length - 1;
    for (let i = 0; i < count; i += 1) {
      const a = chain.points[i]!;
      const b = chain.points[(i + 1) % chain.points.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (length < 1e-6) continue;
      const center = worldToRecast({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: 0 });
      parts.push(
        solidBlockerMesh({
          kind: "box",
          pose: { x: center.x, y: wallHeight / 2, z: center.z },
          size: { x: length, y: wallHeight, z: WALL_THICKNESS },
          rotation: recastYawFromXyAngle(Math.atan2(dy, dx)),
        }),
      );
    }
  }
  const positions: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    positions.push(...part.positions);
    for (const index of part.indices) indices.push(index + offset);
    offset += part.positions.length / 3;
  }
  return flatWall({ positions, indices });
}

export type BlockerActorBakeInput = {
  /** With `parentId`, places a child under its parent's world transform. */
  id?: string;
  parentId?: string | null;
  transform: {
    position: [number, number, number];
    rotation?: [number, number, number, number];
    scale?: [number, number, number];
  };
  components: Array<{ classId: string; properties: Record<string, unknown> }>;
};

export type NavBakeBounds = {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
};

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Row-major 3x4 affine transform: rotation-scale columns plus translation. */
type Affine = readonly number[];

function trsAffine(
  position: readonly number[],
  rotation: readonly number[] | undefined,
  scale: readonly number[] | undefined,
): Affine {
  const { x, y, z, w } = asRotation(
    rotation ? { x: rotation[0]!, y: rotation[1]!, z: rotation[2]!, w: rotation[3]! } : undefined,
  );
  const sx = scale?.[0] ?? 1;
  const sy = scale?.[1] ?? 1;
  const sz = scale?.[2] ?? 1;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y - z * w) * sy, 2 * (x * z + y * w) * sz, position[0] ?? 0,
    2 * (x * y + z * w) * sx, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z - x * w) * sz, position[1] ?? 0,
    2 * (x * z - y * w) * sx, 2 * (y * z + x * w) * sy, (1 - 2 * (x * x + y * y)) * sz, position[2] ?? 0,
  ];
}

/** `outer` applied after `inner`. */
function multiplyAffine(outer: Affine, inner: Affine): Affine {
  const out: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      let value = column === 3 ? outer[row * 4 + 3]! : 0;
      for (let k = 0; k < 3; k += 1) value += outer[row * 4 + k]! * inner[k * 4 + column]!;
      out.push(value);
    }
  }
  return out;
}

function applyAffine(m: Affine, x: number, y: number, z: number): NavPoint {
  return {
    x: m[0]! * x + m[1]! * y + m[2]! * z + m[3]!,
    y: m[4]! * x + m[5]! * y + m[6]! * z + m[7]!,
    z: m[8]! * x + m[9]! * y + m[10]! * z + m[11]!,
  };
}

/** The blocker's world transform through its parent chain, as the editor and Play compose it. */
function blockerWorldAffine(
  actor: BlockerActorBakeInput,
  actorsById: ReadonlyMap<string, BlockerActorBakeInput>,
): Affine {
  // A blocker never collapses below the bake's minimum extent on any axis.
  const scale = (actor.transform.scale ?? [1, 1, 1]).map((value) =>
    Math.sign(value || 1) * Math.max(Math.abs(value), MIN_BLOCKER_EXTENT / NAV_BLOCKER_UNIT_SIZE));
  return actorChainAffine(actor, actorsById, scale);
}

/** An actor's world transform through its parent chain, with `scale` standing for its own. */
function actorChainAffine(
  actor: BlockerActorBakeInput,
  actorsById: ReadonlyMap<string, BlockerActorBakeInput>,
  scale: readonly number[] | undefined,
): Affine {
  let world = trsAffine(actor.transform.position, actor.transform.rotation, scale);
  const visited = new Set<string>(actor.id ? [actor.id] : []);
  for (let parentId = actor.parentId; parentId && !visited.has(parentId);) {
    visited.add(parentId);
    const parent = actorsById.get(parentId);
    if (!parent) break;
    world = multiplyAffine(trsAffine(parent.transform.position, parent.transform.rotation, parent.transform.scale), world);
    parentId = parent.parentId;
  }
  return world;
}

/**
 * A blocker actor's world transform exactly as the bake carves it (through its
 * parent chain, no axis below the minimum extent), as the 16 entries Babylon's
 * `Matrix.FromArray` reads: row-vector layout with the translation at 12–14.
 */
export function blockerWorldMatrix(
  actor: BlockerActorBakeInput,
  actorsById: ReadonlyMap<string, BlockerActorBakeInput>,
): number[] {
  const m = blockerWorldAffine(actor, actorsById);
  return [
    m[0]!, m[4]!, m[8]!, 0,
    m[1]!, m[5]!, m[9]!, 0,
    m[2]!, m[6]!, m[10]!, 0,
    m[3]!, m[7]!, m[11]!, 1,
  ];
}

/**
 * The volume the editor draws for a blocker (`NAV_BLOCKER_UNIT_SIZE`: a box, or a
 * cylinder that wide and tall along local Y) placed by its world transform. On X/Y
 * the actor's local XY plane is the walk plane and the volume becomes a wall
 * on Recast Y from 0 to `NAV_2D_WALL_HEIGHT` (`flatWall`).
 */
function blockerSolid(
  kind: NavObstacleKind,
  world: Affine,
  plane: NavMeshPlane,
): SolidMesh {
  const unit = solidBlockerMesh({ kind, pose: { x: 0, y: 0, z: 0 }, size: { x: NAV_BLOCKER_UNIT_SIZE, y: NAV_BLOCKER_UNIT_SIZE, z: NAV_BLOCKER_UNIT_SIZE } });
  const positions: number[] = [];
  for (let i = 0; i < unit.positions.length; i += 3) {
    const lx = unit.positions[i]!;
    const ly = unit.positions[i + 1]!;
    const lz = unit.positions[i + 2]!;
    if (plane === "xy") {
      const planar = applyAffine(world, lx, lz, 0);
      const recast = worldToRecast(planar);
      positions.push(recast.x, NAV_2D_WALL_HEIGHT / 2 + (ly / NAV_BLOCKER_UNIT_SIZE) * NAV_2D_WALL_HEIGHT, recast.z);
    } else {
      const point = applyAffine(world, lx, ly, lz);
      positions.push(point.x, point.y, point.z);
    }
  }
  if (plane === "xy") return flatWall({ positions, indices: unit.indices });
  const determinant = world[0]! * (world[5]! * world[10]! - world[6]! * world[9]!) -
    world[1]! * (world[4]! * world[10]! - world[6]! * world[8]!) +
    world[2]! * (world[4]! * world[9]! - world[5]! * world[8]!);
  // A mirrored transform flips the winding; keep the solid's faces outward.
  const indices = [...unit.indices];
  if (determinant < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      [indices[i + 1], indices[i + 2]] = [indices[i + 2]!, indices[i + 1]!];
    }
  }
  return { positions, indices };
}

/** Whether a Recast-space solid meets the bake bounds, which an X/Y bake reads as X and Y only. */
function solidIntersectsBakeBounds(
  positions: readonly number[],
  plane: NavMeshPlane,
  bounds: NavBakeBounds,
): boolean {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (let i = 0; i < positions.length; i += 3) {
    const point = plane === "xy"
      ? recastToWorld({ x: positions[i]!, y: positions[i + 1]!, z: positions[i + 2]! })
      : { x: positions[i]!, y: positions[i + 1]!, z: positions[i + 2]! };
    min.x = Math.min(min.x, point.x); max.x = Math.max(max.x, point.x);
    min.y = Math.min(min.y, point.y); max.y = Math.max(max.y, point.y);
    min.z = Math.min(min.z, point.z); max.z = Math.max(max.z, point.z);
  }
  const overlaps = (axis: "x" | "y" | "z") =>
    min[axis] <= Math.max(bounds.min[axis], bounds.max[axis]) &&
    max[axis] >= Math.min(bounds.min[axis], bounds.max[axis]);
  return overlaps("x") && overlaps("y") && (plane === "xy" || overlaps("z"));
}

/**
 * A 3D Collider shape, as `@haptic/physics` parses one: navigation reads it structurally and does not depend on
 * physics.
 */
export type NavColliderShape =
  | { kind: "box"; halfExtents: NavPoint }
  | { kind: "sphere"; radius: number }
  | { kind: "capsule"; radius: number; halfHeight: number }
  | { kind: "cylinder"; radius: number; height: number }
  | { kind: "convex"; points: readonly NavPoint[] }
  | { kind: "mesh"; positions: ArrayLike<number>; indices: ArrayLike<number> };

const ZERO_POINT: NavPoint = { x: 0, y: 0, z: 0 };

/**
 * A closed solid standing for a 3D Collider shape in its own frame: a box is itself, a cylinder is itself (along
 * local Y), a sphere or capsule is its upright bounding cylinder, a convex hull its bounding box, and a triangle mesh
 * its own triangles (wound for Recast as Mesh geometry is). Null for a shape with nothing to bake.
 */
function colliderLocalSolid(shape: NavColliderShape): { positions: number[]; indices: number[] } | null {
  switch (shape.kind) {
    case "box":
      return solidBlockerMesh({ kind: "box", pose: ZERO_POINT, size: { x: shape.halfExtents.x * 2, y: shape.halfExtents.y * 2, z: shape.halfExtents.z * 2 } });
    case "cylinder":
      return solidBlockerMesh({ kind: "cylinder", pose: ZERO_POINT, size: { x: shape.radius * 2, y: shape.height, z: shape.radius * 2 } });
    case "sphere":
      return solidBlockerMesh({ kind: "cylinder", pose: ZERO_POINT, size: { x: shape.radius * 2, y: shape.radius * 2, z: shape.radius * 2 } });
    case "capsule":
      return solidBlockerMesh({
        kind: "cylinder", pose: ZERO_POINT,
        size: { x: shape.radius * 2, y: (shape.halfHeight + shape.radius) * 2, z: shape.radius * 2 },
      });
    case "convex": {
      if (shape.points.length === 0) return null;
      const min = { x: Infinity, y: Infinity, z: Infinity };
      const max = { x: -Infinity, y: -Infinity, z: -Infinity };
      for (const point of shape.points) {
        for (const axis of ["x", "y", "z"] as const) {
          min[axis] = Math.min(min[axis], point[axis]);
          max[axis] = Math.max(max[axis], point[axis]);
        }
      }
      return solidBlockerMesh({
        kind: "box",
        pose: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
        size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
      });
    }
    case "mesh": {
      const count = Math.floor(shape.indices.length / 3) * 3;
      if (count === 0) return null;
      const indices: number[] = [];
      for (let i = 0; i < count; i += 3) indices.push(Number(shape.indices[i]), Number(shape.indices[i + 2]), Number(shape.indices[i + 1]));
      return { positions: Array.from(shape.positions, Number), indices };
    }
  }
}

/**
 * A 3D Collider's bake solid in world space: its shape (`colliderLocalSolid`) placed by the component's local
 * transform under its actor's world transform through the parent chain, or null when the shape bakes nothing or the
 * solid misses `bakeBounds`.
 */
export function colliderBakePart(
  actor: BlockerActorBakeInput,
  local: { position: readonly number[]; rotation?: readonly number[]; scale?: readonly number[] } | undefined,
  shape: NavColliderShape,
  actorsById: ReadonlyMap<string, BlockerActorBakeInput>,
  bakeBounds?: NavBakeBounds,
): NavBakeMeshPart | null {
  const solid = colliderLocalSolid(shape);
  if (!solid) return null;
  const world = multiplyAffine(
    actorChainAffine(actor, actorsById, actor.transform.scale),
    trsAffine(local?.position ?? [0, 0, 0], local?.rotation, local?.scale),
  );
  const positions: number[] = [];
  for (let i = 0; i + 2 < solid.positions.length; i += 3) {
    const point = applyAffine(world, solid.positions[i]!, solid.positions[i + 1]!, solid.positions[i + 2]!);
    positions.push(point.x, point.y, point.z);
  }
  const determinant =
    world[0]! * (world[5]! * world[10]! - world[6]! * world[9]!) -
    world[1]! * (world[4]! * world[10]! - world[6]! * world[8]!) +
    world[2]! * (world[4]! * world[9]! - world[5]! * world[8]!);
  // A mirrored transform flips the winding; keep the solid's faces outward.
  const indices = solid.indices;
  if (determinant < 0) {
    for (let i = 0; i + 2 < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2]!, indices[i + 1]!];
  }
  if (bakeBounds && !solidIntersectsBakeBounds(positions, "xz", bakeBounds)) return null;
  return { positions, indices };
}

/** Static unwalkable blockers become bake solids on the NavMesh's `plane`. Dynamic / cost are skipped. */
export function staticBlockerBakeParts(
  actors: readonly BlockerActorBakeInput[],
  plane: NavMeshPlane,
  bakeBounds?: NavBakeBounds,
): NavBakeMeshPart[] {
  const parts: NavBakeMeshPart[] = [];
  let actorsById: Map<string, BlockerActorBakeInput> | null = null;
  for (const actor of actors) {
    for (const component of actor.components) {
      if (component.classId !== "NavMeshBlockerComponent") continue;
      if (asBoolean(component.properties.dynamic, false)) continue;
      if (component.properties.area === "cost") continue;
      const kind: NavObstacleKind =
        component.properties.kind === "cylinder" ? "cylinder" : "box";
      actorsById ??= new Map(actors.flatMap((entry) => (entry.id ? [[entry.id, entry] as const] : [])));
      const solid = blockerSolid(kind, blockerWorldAffine(actor, actorsById), plane);
      if (bakeBounds && !solidIntersectsBakeBounds(solid.positions, plane, bakeBounds)) continue;
      parts.push(solid);
    }
  }
  return parts;
}

/** Scene units an X/Y floor reaches past its outermost actor origin or wall. */
const XY_BOUNDS_PAD = 8 * NAV_UNITS_PER_METRE;

/**
 * X/Y floor bounds: actor origins plus the Recast XZ walls and solids baked on
 * it (collider and tilemap geometry), padded so walls never sit off the floor.
 */
export function xyBoundsFromActors(
  actors: readonly BlockerActorBakeInput[],
  geometry: readonly NavBakeMeshPart[] = [],
): XyBounds {
  const pad = XY_BOUNDS_PAD;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const actor of actors) {
    include(actor.transform.position[0], actor.transform.position[1]);
  }
  for (const part of geometry) {
    for (let i = 0; i + 2 < part.positions.length; i += 3) {
      const x = Number(part.positions[i]);
      const y = Number(part.positions[i + 1]);
      const z = Number(part.positions[i + 2]);
      const recast = part.transform ? part.transform(x, y, z) : { x, y, z };
      const point = recastToWorld(recast);
      include(point.x, point.y);
    }
  }
  if (!Number.isFinite(minX)) {
    return { minX: -pad, minY: -pad, maxX: pad, maxY: pad };
  }
  return {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad,
  };
}

/** World placement of a 2D collider: its center and CCW angle in the XY plane. */
export type Collider2dPose = { x: number; y: number; angle?: number };

/**
 * 2D ColliderComponent shapes as Recast walls / solids. `shape` is already
 * world-sized (actor and component scale baked in, as physics bakes it) and
 * `pose` is the collider's world placement, so turned shapes bake turned.
 */
export function recastMeshesFromCollider2d(
  pose: Collider2dPose,
  shape: Record<string, unknown> | undefined,
  height = NAV_2D_WALL_HEIGHT,
): NavBakeMeshPart[] {
  if (!shape) return [];
  const angle = pose.angle ?? 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const place = (x: number, y: number) => ({
    x: pose.x + x * cos - y * sin,
    y: pose.y + x * sin + y * cos,
  });
  const yaw = recastYawFromXyAngle(angle);
  const kind = typeof shape.kind === "string" ? shape.kind : "box2d";
  if (kind === "chain" || kind === "polygon") {
    const points = Array.isArray(shape.points)
      ? shape.points
          .map((point) => {
            if (!point || typeof point !== "object") return null;
            const row = point as { x?: unknown; y?: unknown };
            if (typeof row.x !== "number" || typeof row.y !== "number") return null;
            return place(row.x, row.y);
          })
          .filter((point): point is { x: number; y: number } => point !== null)
      : [];
    if (points.length < 2) return [];
    return [
      recastWallsFromXyChains(
        [{ points, loop: kind === "polygon" || shape.loop === true }],
        height,
      ),
    ];
  }
  const positive = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
  // Solids stand on the walk plane (Recast Y = 0), like the walls.
  const disc = (center: { x: number; y: number }, radius: number) => {
    const recast = worldToRecast({ x: center.x, y: center.y, z: 0 });
    return flatWall(solidBlockerMesh({
      kind: "cylinder",
      pose: { x: recast.x, y: height / 2, z: recast.z },
      size: { x: radius * 2, y: height, z: radius * 2 },
    }));
  };
  const center = worldToRecast({ x: pose.x, y: pose.y, z: 0 });
  if (kind === "circle") {
    return [disc(pose, positive(shape.radius, 0.5 * NAV_UNITS_PER_METRE))];
  }
  if (kind === "capsule2d") {
    // A stadium along the collider's local Y: a box between the two end discs.
    const radius = positive(shape.radius, 0.25 * NAV_UNITS_PER_METRE);
    const halfHeight = positive(shape.halfHeight, 0.5 * NAV_UNITS_PER_METRE);
    return [
      flatWall(solidBlockerMesh({
        kind: "box",
        pose: { x: center.x, y: height / 2, z: center.z },
        size: { x: radius * 2, y: height, z: halfHeight * 2 },
        rotation: yaw,
      })),
      disc(place(0, -halfHeight), radius),
      disc(place(0, halfHeight), radius),
    ];
  }
  const half = (shape.halfExtents ?? {}) as { x?: unknown; y?: unknown };
  const hx = typeof half.x === "number" ? half.x : 0.5 * NAV_UNITS_PER_METRE;
  const hy = typeof half.y === "number" ? half.y : 0.5 * NAV_UNITS_PER_METRE;
  return [
    flatWall(solidBlockerMesh({
      kind: "box",
      pose: { x: center.x, y: height / 2, z: center.z },
      size: { x: hx * 2, y: height, z: hy * 2 },
      rotation: yaw,
    })),
  ];
}
