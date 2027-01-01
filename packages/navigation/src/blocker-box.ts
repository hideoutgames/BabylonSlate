import { NAV_UNITS_PER_METRE, type NavPoint } from "./types";

/*
 * What a running game reads of a blocker's volume. Every game with a navmesh loads this file, so what only a bake or a
 * Dynamic NavMesh needs is in `blockers.ts`.
 */

const IDENTITY_ROTATION = { x: 0, y: 0, z: 0, w: 1 };

/** How tall walls and solids stand over the walk plane (Recast Y) when an X/Y NavMesh bakes (2 m). */
export const NAV_2D_WALL_HEIGHT = 2 * NAV_UNITS_PER_METRE;
/** A Nav Mesh Blocker's volume at scale 1: a 1 m box, or a 1 m cylinder 1 m tall, as the editor draws it. */
export const NAV_BLOCKER_UNIT_SIZE = NAV_UNITS_PER_METRE;
/** The thinnest a blocker bakes on any axis (5 cm). */
export const MIN_BLOCKER_EXTENT = 0.05 * NAV_UNITS_PER_METRE;

export function rotatePoint(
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

export function addPoint(a: NavPoint, b: NavPoint): NavPoint {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function asRotation(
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
