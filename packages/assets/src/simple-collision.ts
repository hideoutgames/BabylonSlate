import { collisionIndexArray, UNITS_PER_METRE, type CollisionTriangleMesh } from "@haptic/core";
import { newAssetGuid } from "./guid";
import { convexHull3d, type HullVec3 } from "./convex-hull";
import { readGltfPositionBounds, readGltfTriangles, type GltfBounds, type GltfTriangles } from "./glb-geometry";
import { normalizeModelImportScale } from "./model-payload";

export type ModelSimpleColliderKind =
  | "box"
  | "sphere"
  | "capsule"
  | "cylinder"
  | "cone"
  | "generated"
  /** The triangles of a collision mesh in the imported file; the Model editor adds none. */
  | "mesh";

export type ModelSimpleCollider = {
  id: string;
  name: string;
  kind: ModelSimpleColliderKind;
  position: [number, number, number];
  rotation: [number, number, number, number];
  scale: [number, number, number];
  halfExtents?: { x: number; y: number; z: number };
  radius?: number;
  halfHeight?: number;
  height?: number;
  points?: HullVec3[];
  /** A `mesh`'s vertices as xyz triples, and its triangles' corners. */
  positions?: number[];
  indices?: number[];
};

export const IDENTITY_SIMPLE_COLLIDER_TRANSFORM = {
  position: [0, 0, 0] as [number, number, number],
  rotation: [0, 0, 0, 1] as [number, number, number, number],
  scale: [1, 1, 1] as [number, number, number],
};

export const SIMPLE_COLLIDER_KIND_LABELS: Record<ModelSimpleColliderKind, string> =
  {
    box: "Box",
    sphere: "Sphere",
    capsule: "Capsule",
    cylinder: "Cylinder",
    cone: "Cone",
    generated: "Generated Collision",
    mesh: "Triangle Mesh",
  };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function tuple3(
  value: unknown,
  fallback: [number, number, number],
): [number, number, number] {
  if (!Array.isArray(value) || value.length < 3) return [...fallback];
  return [
    numberOr(value[0], fallback[0]),
    numberOr(value[1], fallback[1]),
    numberOr(value[2], fallback[2]),
  ];
}

function quat(
  value: unknown,
): [number, number, number, number] {
  if (!Array.isArray(value) || value.length < 4) {
    return [...IDENTITY_SIMPLE_COLLIDER_TRANSFORM.rotation];
  }
  return [
    numberOr(value[0], 0),
    numberOr(value[1], 0),
    numberOr(value[2], 0),
    typeof value[3] === "number" && Number.isFinite(value[3]) ? value[3] : 1,
  ];
}

function parsePoints(value: unknown): HullVec3[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    const point = asRecord(entry);
    return {
      x: numberOr(point.x, 0),
      y: numberOr(point.y, 0),
      z: numberOr(point.z, 0),
    };
  });
}

function parseNumbers(value: unknown): number[] {
  return Array.isArray(value) ? value.map((entry) => numberOr(entry, 0)) : [];
}

function parseKind(value: unknown): ModelSimpleColliderKind {
  if (
    value === "box" ||
    value === "sphere" ||
    value === "capsule" ||
    value === "cylinder" ||
    value === "cone" ||
    value === "generated" ||
    value === "mesh"
  ) {
    return value;
  }
  return "box";
}

/** Center and half extents of the box around a point cloud. */
function boundsBoxFromPoints(points: readonly HullVec3[]): {
  center: [number, number, number];
  halfExtents: { x: number; y: number; z: number };
} {
  if (points.length === 0) return { center: [0, 0, 0], halfExtents: { x: 0.5 * UNITS_PER_METRE, y: 0.5 * UNITS_PER_METRE, z: 0.5 * UNITS_PER_METRE } };
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    minZ = Math.min(minZ, point.z);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
    maxZ = Math.max(maxZ, point.z);
  }
  return {
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    halfExtents: {
      x: Math.max(0.01, (maxX - minX) / 2),
      y: Math.max(0.01, (maxY - minY) / 2),
      z: Math.max(0.01, (maxZ - minZ) / 2),
    },
  };
}

export function createDefaultSimpleCollider(
  kind: ModelSimpleColliderKind,
  options?: { id?: string; name?: string },
): ModelSimpleCollider {
  const id = options?.id ?? newAssetGuid();
  const name = options?.name ?? SIMPLE_COLLIDER_KIND_LABELS[kind];
  const base = {
    id,
    name,
    kind,
    position: [...IDENTITY_SIMPLE_COLLIDER_TRANSFORM.position] as [number, number, number],
    rotation: [...IDENTITY_SIMPLE_COLLIDER_TRANSFORM.rotation] as [number, number, number, number],
    scale: [...IDENTITY_SIMPLE_COLLIDER_TRANSFORM.scale] as [number, number, number],
  };
  // A new collider is a metre across, in world units like the Model's imported size.
  const m = UNITS_PER_METRE;
  switch (kind) {
    case "sphere":
      return { ...base, kind, radius: 0.5 * m };
    case "capsule":
      return { ...base, kind, radius: 0.25 * m, halfHeight: 0.5 * m };
    case "cylinder":
      return { ...base, kind, radius: 0.5 * m, height: m };
    case "cone":
      return { ...base, kind, radius: 0.5 * m, height: m };
    case "generated":
      return { ...base, kind, points: [] };
    case "mesh":
      return { ...base, kind, positions: [], indices: [] };
    case "box":
    default:
      return { ...base, kind: "box", halfExtents: { x: 0.5 * m, y: 0.5 * m, z: 0.5 * m } };
  }
}

/** The thinnest a collider dimension gets in physics (1 mm). */
const MIN_COLLIDER_EXTENT = 0.001 * UNITS_PER_METRE;

/**
 * A stored dimension. One thinner than physics takes stays as it is ({@link simpleColliderToPhysicsShape} thickens it
 * there), so a Model set to another Import Scale and back has the shapes it had.
 */
function extentOr(value: unknown, fallback: number): number {
  const extent = numberOr(value, fallback);
  return extent > 0 ? extent : MIN_COLLIDER_EXTENT;
}

function normalizeModelSimpleCollider(value: unknown): ModelSimpleCollider {
  const record = asRecord(value);
  const kind = parseKind(record.kind);
  const id =
    typeof record.id === "string" && record.id.trim().length > 0
      ? record.id.trim()
      : newAssetGuid();
  const name =
    typeof record.name === "string" && record.name.trim().length > 0
      ? record.name.trim()
      : SIMPLE_COLLIDER_KIND_LABELS[kind];
  const base = {
    id,
    name,
    position: tuple3(record.position, IDENTITY_SIMPLE_COLLIDER_TRANSFORM.position),
    rotation: quat(record.rotation),
    scale: tuple3(record.scale, IDENTITY_SIMPLE_COLLIDER_TRANSFORM.scale),
  };
  switch (kind) {
    case "sphere":
      return { ...base, kind, radius: extentOr(record.radius, 0.5 * UNITS_PER_METRE) };
    case "capsule":
      return {
        ...base,
        kind,
        radius: extentOr(record.radius, 0.25 * UNITS_PER_METRE),
        halfHeight: extentOr(record.halfHeight, 0.5 * UNITS_PER_METRE),
      };
    case "cylinder":
    case "cone":
      return {
        ...base,
        kind,
        radius: extentOr(record.radius, 0.5 * UNITS_PER_METRE),
        height: extentOr(record.height, 1 * UNITS_PER_METRE),
      };
    case "generated":
      return { ...base, kind, points: parsePoints(record.points) };
    case "mesh":
      return { ...base, kind, positions: parseNumbers(record.positions), indices: parseNumbers(record.indices) };
    case "box":
    default: {
      const extents = asRecord(record.halfExtents);
      return {
        ...base,
        kind: "box",
        halfExtents: {
          x: extentOr(extents.x, 0.5 * UNITS_PER_METRE),
          y: extentOr(extents.y, 0.5 * UNITS_PER_METRE),
          z: extentOr(extents.z, 0.5 * UNITS_PER_METRE),
        },
      };
    }
  }
}

/** `collider` in a Model of `factor` times the size: where it is and its lengths, and not its own Scale, which has no unit. */
export function scaledSimpleCollider(collider: ModelSimpleCollider, factor: number): ModelSimpleCollider {
  const { halfExtents, radius, halfHeight, height, points, positions } = collider;
  const place = (point: HullVec3): HullVec3 => ({ x: point.x * factor, y: point.y * factor, z: point.z * factor });
  return {
    ...collider,
    position: [collider.position[0] * factor, collider.position[1] * factor, collider.position[2] * factor],
    ...(halfExtents ? { halfExtents: place(halfExtents) } : {}),
    ...(radius !== undefined ? { radius: radius * factor } : {}),
    ...(halfHeight !== undefined ? { halfHeight: halfHeight * factor } : {}),
    ...(height !== undefined ? { height: height * factor } : {}),
    ...(points ? { points: points.map(place) } : {}),
    ...(positions ? { positions: positions.map((value) => value * factor) } : {}),
  };
}

export function normalizeModelSimpleColliders(value: unknown): ModelSimpleCollider[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => normalizeModelSimpleCollider(entry));
}

export function generateSimpleCollisionFromPoints(
  points: readonly HullVec3[],
  options?: { id?: string; name?: string },
): ModelSimpleCollider {
  const hull = convexHull3d(points);
  if (hull.length >= 4) {
    return {
      ...createDefaultSimpleCollider("generated", options),
      points: hull,
    };
  }
  // A flat or linear cloud has no hull volume: box it where the cloud is.
  const bounds = boundsBoxFromPoints(points);
  return {
    ...createDefaultSimpleCollider("box", {
      id: options?.id,
      name: options?.name ?? SIMPLE_COLLIDER_KIND_LABELS.generated,
    }),
    position: bounds.center,
    halfExtents: bounds.halfExtents,
  };
}

export function uniqueSimpleColliderName(
  existing: readonly ModelSimpleCollider[],
  base: string,
): string {
  const names = new Set(existing.map((entry) => entry.name));
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

/**
 * The Generated Collision of a glTF or GLB file: the convex hull of its rest-pose triangles (Import Scale baked), or,
 * when its geometry cannot be read (Draco, malformed), the box its declared POSITION bounds give
 * ({@link cookGeneratedCollisionFromTriangles}).
 */
export function cookGeneratedCollisionFromGltf(
  bytes: Uint8Array,
  options?: { importScale?: number; id?: string; name?: string },
): ModelSimpleCollider {
  const importScale = normalizeModelImportScale(options?.importScale);
  const { triangles, problem } = readGltfTriangles(bytes, importScale);
  return cookGeneratedCollisionFromTriangles(triangles, {
    id: options?.id,
    name: options?.name,
    placeholderBounds: problem ? readGltfPositionBounds(bytes, importScale) : null,
  });
}

/**
 * {@link cookGeneratedCollisionFromGltf} from rest-pose triangles already read with `readGltfTriangles` (Import Scale
 * baked), so an importer that also bakes an occluder reads the model's geometry once. Without triangles the collider
 * is a placeholder box: over `placeholderBounds` (`readGltfPositionBounds`, which a caller passes only when the
 * geometry read reported a problem), else 1 m at the origin.
 */
export function cookGeneratedCollisionFromTriangles(
  triangles: GltfTriangles | null,
  options?: { id?: string; name?: string; placeholderBounds?: GltfBounds | null },
): ModelSimpleCollider {
  const positions = triangles?.positions ?? [];
  const name = options?.name ?? SIMPLE_COLLIDER_KIND_LABELS.generated;
  const bounds = options?.placeholderBounds;
  if (positions.length === 0 && bounds) {
    const { min, max } = bounds;
    return {
      ...createDefaultSimpleCollider("box", { id: options?.id, name }),
      position: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
      halfExtents: {
        x: Math.max(0.01, (max[0] - min[0]) / 2),
        y: Math.max(0.01, (max[1] - min[1]) / 2),
        z: Math.max(0.01, (max[2] - min[2]) / 2),
      },
    };
  }
  const points: HullVec3[] = [];
  for (let index = 0; index + 2 < positions.length; index += 3) {
    points.push({ x: positions[index]!, y: positions[index + 1]!, z: positions[index + 2]! });
  }
  return generateSimpleCollisionFromPoints(points, { id: options?.id, name });
}

function coneConvexPoints(
  radius: number,
  height: number,
  segments = 12,
): HullVec3[] {
  const hy = height / 2;
  const points: HullVec3[] = [{ x: 0, y: hy, z: 0 }];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    points.push({
      x: Math.cos(theta) * radius,
      y: -hy,
      z: Math.sin(theta) * radius,
    });
  }
  return points;
}

export type SimpleColliderPhysicsShape =
  | { kind: "box"; halfExtents: { x: number; y: number; z: number } }
  | { kind: "sphere"; radius: number }
  | { kind: "capsule"; radius: number; halfHeight: number }
  | { kind: "cylinder"; radius: number; height: number }
  | { kind: "convex"; points: HullVec3[] }
  | ({ kind: "mesh" } & CollisionTriangleMesh);

const thick = (extent: number) => Math.max(MIN_COLLIDER_EXTENT, extent);

export function simpleColliderToPhysicsShape(
  collider: ModelSimpleCollider,
): SimpleColliderPhysicsShape {
  switch (collider.kind) {
    case "sphere":
      return { kind: "sphere", radius: thick(collider.radius ?? 0.5) };
    case "capsule":
      return {
        kind: "capsule",
        radius: thick(collider.radius ?? 0.25),
        halfHeight: thick(collider.halfHeight ?? 0.5),
      };
    case "cylinder":
      return {
        kind: "cylinder",
        radius: thick(collider.radius ?? 0.5),
        height: thick(collider.height ?? 1),
      };
    case "cone":
      return {
        kind: "convex",
        points: coneConvexPoints(thick(collider.radius ?? 0.5), thick(collider.height ?? 1)),
      };
    case "generated":
      return { kind: "convex", points: collider.points ?? [] };
    case "mesh": {
      const positions = Float32Array.from(collider.positions ?? []);
      return { kind: "mesh", positions, indices: collisionIndexArray(collider.indices ?? [], positions.length / 3) };
    }
    case "box":
    default: {
      const { x, y, z } = collider.halfExtents ?? { x: 0.5, y: 0.5, z: 0.5 };
      return { kind: "box", halfExtents: { x: thick(x), y: thick(y), z: thick(z) } };
    }
  }
}
