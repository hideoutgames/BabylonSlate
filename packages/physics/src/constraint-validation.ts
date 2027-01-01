import type { ConstraintDesc, PhysicsWorldKind, Quat, Vec3 } from "./types";

const identity: Quat = { x: 0, y: 0, z: 0, w: 1 };
const tolerance = 1e-7;

/**
 * The values of a joint make none, such as limits in the wrong order. The message completes "The Physics Constraint on
 * X joins nothing: ...". A script that writes one value after another passes such states on its way.
 */
export class ConstraintValueError extends Error {}

function vector(value: Vec3): Vec3 {
  // The engines take single precision: what it cannot hold is endless to them.
  if (!value || ![value.x, value.y, value.z].every((part) => Number.isFinite(Math.fround(part))))
    throw new ConstraintValueError("its values must be finite numbers.");
  return { x: value.x, y: value.y, z: value.z };
}

function direction(value: Vec3, problem: string): Vec3 {
  const copy = vector(value);
  const length = Math.hypot(copy.x, copy.y, copy.z);
  if (length < tolerance) throw new ConstraintValueError(problem);
  return { x: copy.x / length, y: copy.y / length, z: copy.z / length };
}

function perpendicular(axis: Vec3, reference?: Vec3): Vec3 {
  const ref = vector(reference ?? (Math.abs(axis.x) < 0.9
    ? { x: 1, y: 0, z: 0 }
    : { x: 0, y: 1, z: 0 }));
  const dot = axis.x * ref.x + axis.y * ref.y + axis.z * ref.z;
  return direction({ x: ref.x - dot * axis.x, y: ref.y - dot * axis.y, z: ref.z - dot * axis.z },
    "a reference axis must not be zero or point along its hinge axis.");
}

function frame(value: Quat | undefined, kind: PhysicsWorldKind): Quat {
  const { x, y, z, w } = value ?? identity, length = Math.hypot(x, y, z, w);
  if (!Number.isFinite(length)) throw new ConstraintValueError("its values must be finite numbers.");
  if (length < tolerance) throw new ConstraintValueError("a frame rotation must not be all zeros.");
  const result = { x: x / length, y: y / length, z: z / length, w: w / length };
  if (kind === "2d" && (Math.abs(result.x) > tolerance || Math.abs(result.y) > tolerance))
    throw new ConstraintValueError("in 2D its frames can turn only around Z.");
  return result;
}

/** Validation and owned copies precede any mutation of native constraint state. */
export function copyConstraintDesc(desc: ConstraintDesc, kind: PhysicsWorldKind): ConstraintDesc {
  if (![desc.id, desc.bodyAId, desc.bodyBId].every((id) => typeof id === "string" && id.length > 0))
    throw new Error("Constraint and body identities must be nonempty");
  if (desc.bodyAId === desc.bodyBId) throw new Error("A constraint needs two different bodies");
  if (desc.collideConnected !== undefined && typeof desc.collideConnected !== "boolean")
    throw new Error("Constraint collision policy must be a boolean");
  const base = {
    id: desc.id, bodyAId: desc.bodyAId, bodyBId: desc.bodyBId,
    anchorA: vector(desc.anchorA), anchorB: vector(desc.anchorB),
    collideConnected: desc.collideConnected ?? false,
  };
  if (kind === "2d" && (Math.abs(base.anchorA.z) > tolerance || Math.abs(base.anchorB.z) > tolerance))
    throw new ConstraintValueError("in 2D its anchors need a Z of 0.");
  switch (desc.kind) {
    case "fixed": return { ...base, kind: desc.kind, frameA: frame(desc.frameA, kind), frameB: frame(desc.frameB, kind) };
    case "ballSocket": {
      if (kind === "2d" && desc.angularLimits)
        throw new Error("Ball/socket angular limits are supported only in 3D; use a 2D hinge");
      const angularLimits = desc.angularLimits
        ? { min: vector(desc.angularLimits.min), max: vector(desc.angularLimits.max) } : undefined;
      if (angularLimits && (["x", "y", "z"] as const).some((axis) =>
        angularLimits.min[axis] > angularLimits.max[axis] ||
        angularLimits.min[axis] < -Math.PI || angularLimits.max[axis] > Math.PI))
        throw new Error("Ball/socket limits must be ordered angles between -PI and PI");
      return { ...base, kind: desc.kind, frameA: frame(desc.frameA, kind), frameB: frame(desc.frameB, kind),
        ...(angularLimits ? { angularLimits } : {}) };
    }
    case "distance":
      if (kind === "2d") throw new ConstraintValueError("a Distance joint works only in 3D.");
      if (!(Math.fround(desc.distance) >= 0 && Number.isFinite(Math.fround(desc.distance))))
        throw new ConstraintValueError("its Distance must be 0 or more.");
      return { ...base, kind: desc.kind, distance: desc.distance };
    case "hinge": {
      const axisA = direction(desc.axisA, "a hinge axis must not be zero.");
      const axisB = direction(desc.axisB, "a hinge axis must not be zero.");
      if (kind === "2d" && (
        Math.abs(axisA.x) > tolerance || Math.abs(axisA.y) > tolerance ||
        Math.abs(axisB.x) > tolerance || Math.abs(axisB.y) > tolerance || axisA.z * axisB.z < 0
      )) throw new ConstraintValueError("in 2D a hinge turns around Z, so both hinge axes must point along Z, the same way.");
      const referenceAxisA = perpendicular(axisA, desc.referenceAxisA);
      const referenceAxisB = perpendicular(axisB, desc.referenceAxisB);
      if (desc.limits && desc.limits.min > desc.limits.max)
        throw new ConstraintValueError("its Minimum Angle is above its Maximum Angle.");
      if (desc.limits && !(desc.limits.min >= -Math.PI && desc.limits.max <= Math.PI))
        throw new ConstraintValueError("its angles must be between -180 and 180 degrees.");
      return { ...base, kind: desc.kind, axisA, axisB, referenceAxisA, referenceAxisB,
        ...(desc.limits ? { limits: { ...desc.limits } } : {}) };
    }
    default: throw new Error("Unsupported constraint kind");
  }
}
