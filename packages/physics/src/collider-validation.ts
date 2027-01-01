import type {
  ColliderDesc,
  BodyColliderShape,
  ColliderShape,
  PhysicsTransform,
  Vec3,
} from "./types";

function finiteVector(value: Vec3): boolean {
  return (
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    Number.isFinite(value.z)
  );
}

/** The quaternion's length, or a throw unless the position is finite and the quaternion nonzero. */
function validPoseRotationLength(pose: PhysicsTransform): number {
  const q = pose.rotation;
  // Not `Math.hypot`, which allocates: a step asks this of every body it moves.
  const length = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  if (
    !finiteVector(pose.position) ||
    !Number.isFinite(length) ||
    length < 1e-12
  ) {
    throw new Error(
      "Physics pose must contain a finite position and a nonzero quaternion",
    );
  }
  return length;
}

/** Copies and normalizes at the command boundary; caller mutations cannot change pending work. */
export function normalizedPhysicsPose(
  pose: PhysicsTransform,
): PhysicsTransform {
  const q = pose.rotation;
  const length = validPoseRotationLength(pose);
  return {
    position: { ...pose.position },
    rotation: {
      x: q.x / length,
      y: q.y / length,
      z: q.z / length,
      w: q.w / length,
    },
  };
}

/**
 * `normalizedPhysicsPose` written into `out`, for a command applied at once
 * every step; it validates the same way. Returns `out`.
 */
export function normalizePhysicsPoseInto(
  pose: PhysicsTransform,
  out: PhysicsTransform,
): PhysicsTransform {
  const length = validPoseRotationLength(pose);
  const { position, rotation: q } = pose;
  out.position.x = position.x;
  out.position.y = position.y;
  out.position.z = position.z;
  out.rotation.x = q.x / length;
  out.rotation.y = q.y / length;
  out.rotation.z = q.z / length;
  out.rotation.w = q.w / length;
  return out;
}

/**
 * Shape sweeps are linear on every backend: the shape holds its start rotation
 * along the whole path, so a different end rotation is rejected, not ignored.
 * Non-finite poses return null, which sweeps report as a miss.
 */
export function linearSweepPoses(
  start: PhysicsTransform,
  end: PhysicsTransform,
): { start: PhysicsTransform; end: Vec3 } | null {
  let from: PhysicsTransform;
  let to: PhysicsTransform;
  try {
    from = normalizedPhysicsPose(start);
    to = normalizedPhysicsPose(end);
  } catch {
    return null;
  }
  const a = from.rotation;
  const b = to.rotation;
  // q and -q describe the same rotation.
  if (Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w) < 1 - 1e-6)
    throw new Error("A shape sweep keeps its start rotation; the end rotation must match it");
  return { start: from, end: to.position };
}

const preparedShapes = new WeakSet<object>();

/** Own immutable canonical geometry once; pose/tuning mutations may reuse it. */
export function prepareColliderShape(shape: ColliderShape): ColliderShape;
export function prepareColliderShape(shape: BodyColliderShape): BodyColliderShape;
export function prepareColliderShape(shape: BodyColliderShape): BodyColliderShape {
  if (preparedShapes.has(shape)) return shape;
  validateColliderShape(shape);
  const owned = structuredClone(shape);
  const freeze = (value: unknown): void => {
    // Typed geometry cannot be frozen. The clone above is still owned here, so
    // caller mutations of the input cannot reach it; consumers treat it as read-only.
    if (!value || typeof value !== "object" || ArrayBuffer.isView(value)) return;
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  };
  freeze(owned);
  preparedShapes.add(owned);
  return owned;
}

export function copyColliderDesc(desc: ColliderDesc): ColliderDesc {
  const pose = normalizedPhysicsPose({
    position: desc.translation ?? { x: 0, y: 0, z: 0 },
    rotation: desc.rotation ?? { x: 0, y: 0, z: 0, w: 1 },
  });
  if (
    ![desc.friction, desc.restitution, desc.layer, desc.mask, desc.overlapMask ?? 0].every(
      Number.isFinite,
    )
  ) {
    throw new Error("Collider tuning must be finite");
  }
  const overlapMask = ((desc.overlapMask ?? 0) & ~desc.mask) >>> 0;
  return {
    ...desc,
    overlapMask,
    shape: prepareColliderShape(desc.shape),
    translation: pose.position,
    rotation: pose.rotation,
  };
}

export function validateColliderShape(shape: BodyColliderShape): void {
  const positive = (...values: number[]) => {
    if (!values.every((v) => Number.isFinite(v) && v > 0))
      throw new Error("Collider dimensions must be finite and positive");
  };
  switch (shape.kind) {
    case "box":
      positive(shape.halfExtents.x, shape.halfExtents.y, shape.halfExtents.z);
      break;
    case "box2d":
      positive(shape.halfExtents.x, shape.halfExtents.y);
      break;
    case "sphere":
    case "circle":
      positive(shape.radius);
      break;
    case "capsule":
    case "capsule2d":
      positive(shape.radius);
      if (!Number.isFinite(shape.halfHeight) || shape.halfHeight < 0)
        throw new Error("Invalid capsule half height");
      break;
    case "cylinder":
      positive(shape.radius, shape.height);
      break;
    case "convex": {
      const points = shape.points;
      if (points.length < 4 || !points.every(finiteVector))
        throw new Error("Convex collider requires finite volumetric points");
      const a = points[0]!;
      const distance = (p: Vec3) => Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
      // Flat is measured against the hull's own size: scaled down with its actor, it is as sound as before.
      const size = points.reduce((far, p) => Math.max(far, distance(p)), 0);
      const b = points.find((p) => distance(p) > 1e-10 * size);
      if (!b) throw new Error("Degenerate convex collider");
      const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
      let normal: Vec3 | undefined;
      for (const c of points) {
        const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
        const n = {
          x: u.y * v.z - u.z * v.y,
          y: u.z * v.x - u.x * v.z,
          z: u.x * v.y - u.y * v.x,
        };
        if (Math.hypot(n.x, n.y, n.z) > 1e-10 * size ** 2) {
          normal = n;
          break;
        }
      }
      if (
        !normal ||
        !points.some(
          (p) =>
            Math.abs(
              normal!.x * (p.x - a.x) +
                normal!.y * (p.y - a.y) +
                normal!.z * (p.z - a.z),
            ) > 1e-10 * size ** 3,
        )
      ) {
        throw new Error("Degenerate convex collider");
      }
      break;
    }
    case "mesh": {
      const { positions: p, indices } = shape;
      const vertexCount = p instanceof Float32Array ? p.length / 3 : -1;
      if (
        !(indices instanceof Uint16Array || indices instanceof Uint32Array) ||
        !Number.isInteger(vertexCount) ||
        vertexCount < 3 ||
        !p.every(Number.isFinite) ||
        indices.length < 3 ||
        indices.length % 3 !== 0 ||
        !indices.every((i) => i < vertexCount)
      )
        throw new Error("Invalid triangle mesh collider");
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i]! * 3,
          b = indices[i + 1]! * 3,
          c = indices[i + 2]! * 3;
        const ux = p[b]! - p[a]!,
          uy = p[b + 1]! - p[a + 1]!,
          uz = p[b + 2]! - p[a + 2]!,
          vx = p[c]! - p[a]!,
          vy = p[c + 1]! - p[a + 1]!,
          vz = p[c + 2]! - p[a + 2]!;
        const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        // A small triangle counts by its angle, for the same reason.
        if (area < 1e-12 && area <= 1e-12 * Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz))
          throw new Error("Degenerate collider triangle");
      }
      break;
    }
    case "heightfield": {
      const { numXSamples, numZSamples, width, depth, heights } = shape;
      if (
        !Number.isInteger(numXSamples) ||
        !Number.isInteger(numZSamples) ||
        numXSamples < 2 ||
        numZSamples < 2 ||
        !Number.isFinite(width) ||
        !Number.isFinite(depth) ||
        width <= 0 ||
        depth <= 0 ||
        !(heights instanceof Float32Array) ||
        heights.length !== numXSamples * numZSamples ||
        !heights.every(Number.isFinite)
      ) {
        throw new Error("Invalid heightfield collider");
      }
      break;
    }
    case "polygon":
    case "chain":
      if (
        shape.points.length < (shape.kind === "polygon" ? 3 : 2) ||
        !shape.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
      )
        throw new Error("Invalid planar collider points");
      break;
    case "inside":
      if (shape.rects.length === 0 || shape.rects.length % 4 !== 0 || !shape.rects.every(Number.isFinite))
        throw new Error("Invalid inside collider rectangles");
      break;
  }
}

/** Only used at a mutation boundary, never for unchanged simulation ticks. */
export function sameColliderGeometry(
  a: BodyColliderShape,
  b: BodyColliderShape,
): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  const samePoints = (p: readonly Vec3[], q: readonly Vec3[]) =>
    p.length === q.length &&
    p.every((v, i) => v.x === q[i]!.x && v.y === q[i]!.y && v.z === q[i]!.z);
  switch (a.kind) {
    case "box": {
      const other = b as typeof a;
      return (
        a.halfExtents.x === other.halfExtents.x &&
        a.halfExtents.y === other.halfExtents.y &&
        a.halfExtents.z === other.halfExtents.z
      );
    }
    case "box2d": {
      const other = b as typeof a;
      return (
        a.halfExtents.x === other.halfExtents.x &&
        a.halfExtents.y === other.halfExtents.y
      );
    }
    case "sphere":
    case "circle":
      return a.radius === (b as typeof a).radius;
    case "capsule":
    case "capsule2d": {
      const other = b as typeof a;
      return a.radius === other.radius && a.halfHeight === other.halfHeight;
    }
    case "cylinder": {
      const other = b as typeof a;
      return a.radius === other.radius && a.height === other.height;
    }
    case "convex":
      return samePoints(a.points, (b as typeof a).points);
    case "mesh": {
      const other = b as typeof a;
      return (
        a.positions.length === other.positions.length &&
        a.indices.length === other.indices.length &&
        a.positions.every((v, i) => v === other.positions[i]) &&
        a.indices.every((v, i) => v === other.indices[i])
      );
    }
    case "heightfield": {
      const other = b as typeof a;
      if (
        a.numXSamples !== other.numXSamples ||
        a.numZSamples !== other.numZSamples ||
        a.width !== other.width ||
        a.depth !== other.depth ||
        a.heights.length !== other.heights.length
      ) {
        return false;
      }
      if (a.heights === other.heights) return true;
      for (let i = 0; i < a.heights.length; i++) {
        if (a.heights[i] !== other.heights[i]) return false;
      }
      return true;
    }
    case "polygon":
    case "chain": {
      const other = b as typeof a;
      return (
        (a.kind !== "chain" || a.loop === (other as typeof a).loop) &&
        a.points.length === other.points.length &&
        a.points.every(
          (p, i) => p.x === other.points[i]!.x && p.y === other.points[i]!.y,
        )
      );
    }
    case "inside": {
      const { rects } = b as typeof a;
      return a.rects.length === rects.length && a.rects.every((value, i) => value === rects[i]);
    }
  }
}

export function sameColliderPose(a: ColliderDesc, b: ColliderDesc): boolean {
  const p = a.translation!,
    q = b.translation!,
    r = a.rotation!,
    s = b.rotation!;
  return (
    p.x === q.x &&
    p.y === q.y &&
    p.z === q.z &&
    r.x === s.x &&
    r.y === s.y &&
    r.z === s.z &&
    r.w === s.w
  );
}

export function identityColliderPose(desc: ColliderDesc): boolean {
  const p = desc.translation!,
    q = desc.rotation!;
  return (
    p.x === 0 &&
    p.y === 0 &&
    p.z === 0 &&
    q.x === 0 &&
    q.y === 0 &&
    q.z === 0 &&
    Math.abs(q.w) === 1
  );
}
