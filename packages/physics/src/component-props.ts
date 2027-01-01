import { humanizePropertyLabel, packCollisionTriangleMesh, parseCollision2DBlocks, UNITS_PER_METRE, type Collision2DBlocks } from "@haptic/core";
import { validateColliderShape } from "./collider-validation";
import { ConstraintValueError } from "./constraint-validation";
import { parseColliderAffectsNavigation, type ColliderAffectsNavigation } from "./navigation-colliders";
import { NO_AXIS_LOCKS, sameAxisLocks, type AuthoredColliderShape, type AxisLocks, type ConstraintDesc, type MotionType, type Quat, type Vec3 } from "./types";

export type ConstraintProperties = {
  kind: ConstraintDesc["kind"];
  targetActorId: string;
  enabled: boolean;
  collideConnected: boolean;
  anchorA: Vec3;
  anchorB: Vec3;
  axisA: Vec3;
  axisB: Vec3;
  referenceAxisA: Vec3;
  referenceAxisB: Vec3;
  frameA: Quat;
  frameB: Quat;
  limitsEnabled: boolean;
  /** Authoring uses degrees; the runtime converts to backend radians. */
  minAngle: number;
  maxAngle: number;
  distance: number;
};

export function parseConstraintProperties(
  properties: Record<string, unknown> | undefined,
  worldKind: "3d" | "2d",
): ConstraintProperties {
  const source = properties ?? {};
  const kind = source.kind ?? "ballSocket";
  if (kind !== "fixed" && kind !== "ballSocket" && kind !== "hinge" && kind !== "distance")
    throw new Error("Unsupported constraint kind");
  const vector = (value: unknown, fallback: Vec3): Vec3 => {
    if (value !== undefined && (value === null || typeof value !== "object" || Array.isArray(value)))
      throw new ConstraintValueError("its values must be finite numbers.");
    const v = (value ?? {}) as Partial<Vec3>;
    return { x: constraintNumber(v.x, fallback.x), y: constraintNumber(v.y, fallback.y), z: constraintNumber(v.z, fallback.z) };
  };
  const frame = (value: unknown): Quat => {
    if (value !== undefined && (value === null || typeof value !== "object" || Array.isArray(value)))
      throw new ConstraintValueError("its values must be finite numbers.");
    const q = (value ?? {}) as Partial<Quat>;
    return { ...vector(q, { x: 0, y: 0, z: 0 }), w: constraintNumber(q.w, 1) };
  };
  const axis = worldKind === "2d" ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
  return {
    kind, targetActorId: typeof source.targetActorId === "string" ? source.targetActorId : "",
    enabled: source.enabled !== false, collideConnected: source.collideConnected === true,
    anchorA: vector(source.anchorA, { x: 0, y: 0, z: 0 }), anchorB: vector(source.anchorB, { x: 0, y: 0, z: 0 }),
    axisA: vector(source.axisA, axis), axisB: vector(source.axisB, axis),
    referenceAxisA: vector(source.referenceAxisA, { x: 1, y: 0, z: 0 }),
    referenceAxisB: vector(source.referenceAxisB, { x: 1, y: 0, z: 0 }),
    frameA: frame(source.frameA), frameB: frame(source.frameB),
    limitsEnabled: source.limitsEnabled === true,
    minAngle: constraintNumber(source.minAngle, -45), maxAngle: constraintNumber(source.maxAngle, 45),
    distance: constraintNumber(source.distance, UNITS_PER_METRE),
  };
}

function constraintNumber(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new ConstraintValueError("its values must be finite numbers.");
  return value;
}

export type RigidBodyProperties = {
  motionType: MotionType;
  mass: number;
  linearDamping: number;
  angularDamping: number;
  gravityScale: number;
  /** Lock Position X/Y/Z and Lock Rotation X/Y/Z (2D: Lock Position X/Y and Lock Rotation, stored as rotation Z). */
  axisLocks: Readonly<AxisLocks>;
};

export type ColliderProperties = {
  shape: AuthoredColliderShape;
  /**
   * 2D only: what the Collider blocks. Light Only makes no physics collider and is never hit by a query; Physics
   * Only casts no 2D light shadow. A `sprite` shape's own shapes decide instead: it always reads Physics and Light here.
   */
  blocks: Collision2DBlocks;
  /** Whether the Collider carves the nav bake, and in 2D takes editor Drop (`colliderAffectsNavigation`). */
  affectsNavigation: ColliderAffectsNavigation;
  friction: number;
  restitution: number;
  isTrigger: boolean;
  layer: number;
  /** Layers it blocks. */
  mask: number;
  /** Layers it overlaps without blocking. */
  overlapMask: number;
  /** Play/export world dashes; editor always draws them. Default false. */
  renderInGame: boolean;
};

/** The Rigid Body's lock properties; the shared no-locks object when none is on. */
export function parseAxisLocks(source: Record<string, unknown>): Readonly<AxisLocks> {
  const locks: AxisLocks = {
    positionX: source.lockPositionX === true,
    positionY: source.lockPositionY === true,
    positionZ: source.lockPositionZ === true,
    rotationX: source.lockRotationX === true,
    rotationY: source.lockRotationY === true,
    rotationZ: source.lockRotationZ === true,
  };
  return sameAxisLocks(locks, NO_AXIS_LOCKS) ? NO_AXIS_LOCKS : locks;
}

export function parseRigidBodyProperties(
  properties: Record<string, unknown> | undefined,
): RigidBodyProperties {
  const source = properties ?? {};
  const motionType =
    source.motionType === "static" ||
    source.motionType === "kinematic" ||
    source.motionType === "dynamic"
      ? source.motionType
      : "dynamic";
  return {
    motionType,
    mass: numberOr(source.mass, 1),
    linearDamping: numberOr(source.linearDamping, 0),
    angularDamping: numberOr(source.angularDamping, 0),
    gravityScale: numberOr(source.gravityScale, 1),
    axisLocks: parseAxisLocks(source),
  };
}

export function parseColliderProperties(
  properties: Record<string, unknown> | undefined,
  worldKind: "3d" | "2d",
  options: { validation?: "native" | "authoring" } = {},
): ColliderProperties {
  const source = properties ?? {};
  const shape = parseShape(source.shape, worldKind);
  // The inspector must display unfinished point clouds and zero-sized draft
  // primitives. Simulation callers retain strict geometry validation.
  if (options.validation !== "authoring" && shape.kind !== "sprite") validateColliderShape(shape);
  return {
    shape,
    blocks: worldKind === "2d" && shape.kind !== "sprite" ? parseCollision2DBlocks(source.blocks) : "physicsAndLight",
    affectsNavigation: parseColliderAffectsNavigation(source.affectsNavigation),
    friction: numberOr(source.friction, 0.5),
    restitution: numberOr(source.restitution, 0),
    isTrigger: source.isTrigger === true,
    layer: numberOr(source.layer, 1),
    mask: numberOr(source.mask, 0xffffffff),
    overlapMask: numberOr(source.overlapMask, 0),
    renderInGame: source.renderInGame === true,
  };
}

/** The shapes a Collider can have in each Physics World; a 2D world also takes a 3D Box's size. */
const SHAPE_KINDS: Readonly<Record<"3d" | "2d", readonly string[]>> = {
  "3d": ["box", "sphere", "capsule", "cylinder", "convex", "mesh"],
  "2d": ["box", "box2d", "circle", "capsule2d", "polygon", "chain", "sprite"],
};

/**
 * Why a Collider of this authored shape does nothing in a `worldKind` world, as a sentence: only the other world has the
 * shape. Null for a shape this world has, and for one that none has. Play leaves such a Collider out and goes on.
 */
export function otherWorldShape(shape: unknown, worldKind: "3d" | "2d"): string | null {
  const kind = String((shape as { kind?: unknown } | null | undefined)?.kind), other = worldKind === "2d" ? "3d" : "2d";
  if (SHAPE_KINDS[worldKind].includes(kind) || !SHAPE_KINDS[other].includes(kind)) return null;
  const name = kind === "sprite" ? "Sprite Collision" : humanizePropertyLabel(kind);
  return `${name} is a ${other.toUpperCase()} shape, but physics is ${worldKind.toUpperCase()} here. Choose another Shape Kind.`;
}

function parseShape(value: unknown, worldKind: "3d" | "2d"): AuthoredColliderShape {
  const source = (value ?? {}) as Record<string, unknown>;
  const kind = typeof source.kind === "string" ? source.kind : null;
  if (source.kind != null && !SHAPE_KINDS[worldKind].includes(String(source.kind)))
    throw new Error(otherWorldShape(source, worldKind) ?? "Unsupported collider shape");
  if (worldKind === "2d") {
    switch (kind) {
      case "sprite":
        return { kind: "sprite" };
      case "circle":
        return { kind: "circle", radius: shapeExtent(source.radius, 0.5 * UNITS_PER_METRE) };
      case "capsule2d":
        return {
          kind: "capsule2d",
          radius: shapeExtent(source.radius, 0.25 * UNITS_PER_METRE),
          halfHeight: shapeExtent(source.halfHeight, 0.5 * UNITS_PER_METRE),
        };
      case "polygon":
        return {
          kind: "polygon",
          points: parsePoints2(source.points),
        };
      case "chain":
        return {
          kind: "chain",
          points: parsePoints2(source.points),
          loop: source.loop === true,
        };
      // SceneLayer colliders also accept the shared authored box dimensions.
      case "box":
      case "box2d":
      default:
        return {
          kind: "box2d",
          halfExtents: {
            x: shapeExtent(
              (source.halfExtents as { x?: number } | undefined)?.x,
              0.5 * UNITS_PER_METRE,
            ),
            y: shapeExtent(
              (source.halfExtents as { y?: number } | undefined)?.y,
              0.5 * UNITS_PER_METRE,
            ),
          },
        };
    }
  }

  switch (kind) {
    case "sphere":
      return { kind: "sphere", radius: shapeExtent(source.radius, 0.5 * UNITS_PER_METRE) };
    case "capsule":
      return {
        kind: "capsule",
        radius: shapeExtent(source.radius, 0.25 * UNITS_PER_METRE),
        halfHeight: shapeExtent(source.halfHeight, 0.5 * UNITS_PER_METRE),
      };
    case "cylinder":
      return {
        kind: "cylinder",
        radius: shapeExtent(source.radius, 0.5 * UNITS_PER_METRE),
        height: shapeExtent(source.height, 1 * UNITS_PER_METRE),
      };
    case "convex":
      return { kind: "convex", points: parsePoints3(source.points) };
    case "mesh": {
      // Authored rows stay object-per-vertex; physics consumes packed arrays.
      const vertices = parsePoints3(source.vertices);
      const indices = Array.isArray(source.indices)
        ? source.indices.map((n) => shapeNumber(n, 0))
        : [];
      const inRange = (i: number) => Number.isInteger(i) && i >= 0 && i < vertices.length;
      if (indices.every(inRange)) return { kind: "mesh", ...packCollisionTriangleMesh(vertices, indices) };
      // Authoring may show unfinished rows; simulation validation rejects the sentinel.
      return {
        kind: "mesh",
        positions: packCollisionTriangleMesh(vertices, []).positions,
        indices: Uint32Array.from(indices, (i) => (inRange(i) ? i : 0xffffffff)),
      };
    }
    case "box":
    default:
      return {
        kind: "box",
        halfExtents: {
          x: shapeExtent(
            (source.halfExtents as { x?: number } | undefined)?.x,
            0.5 * UNITS_PER_METRE,
          ),
          y: shapeExtent(
            (source.halfExtents as { y?: number } | undefined)?.y,
            0.5 * UNITS_PER_METRE,
          ),
          z: shapeExtent(
            (source.halfExtents as { z?: number } | undefined)?.z,
            0.5 * UNITS_PER_METRE,
          ),
        },
      };
  }
}

function parsePoints2(value: unknown): Array<{ x: number; y: number }> {
  if (!Array.isArray(value)) return [];
  return value.map((p) => {
    if (!p || typeof p !== "object") throw new Error("Invalid collider point");
    const pt = p as { x?: number; y?: number };
    return { x: shapeNumber(pt.x, 0), y: shapeNumber(pt.y, 0) };
  });
}

function parsePoints3(
  value: unknown,
): Array<{ x: number; y: number; z: number }> {
  if (!Array.isArray(value)) return [];
  return value.map((p) => {
    if (!p || typeof p !== "object") throw new Error("Invalid collider point");
    const pt = p as { x?: number; y?: number; z?: number };
    return {
      x: shapeNumber(pt.x, 0),
      y: shapeNumber(pt.y, 0),
      z: shapeNumber(pt.z, 0),
    };
  });
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * A primitive size. Its sign carries no meaning (as with a negative scale), so
 * an authored -1 half extent is a 1 half extent rather than a broken scene.
 */
function shapeExtent(value: unknown, fallback: number): number {
  return Math.abs(shapeNumber(value, fallback));
}

function shapeNumber(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error("Collider geometry values must be finite numbers");
  return value;
}
