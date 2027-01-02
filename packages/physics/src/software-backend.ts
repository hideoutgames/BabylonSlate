import type { PhysicsBackend } from "./backend";
import { copyColliderDesc, linearSweepPoses, normalizedPhysicsPose } from "./collider-validation";
import { colliderWorldPosition, listDebugCollidersFromRecords } from "./debug-colliders";
import { ownIgnoredActors, queryAdmitsShape, queryIgnoresActor } from "./query-filter";
import { colliderPairResponse } from "./collision-response";
import { isIdentityQuat, rotateQuatVec } from "./collider-bake";
import { inverseTransformPoint } from "./contact-shape";
import type {
  CharacterControllerDesc,
  CharacterRide,
  CharacterMovementResult,
  BodyVelocity,
  ConstraintDesc,
  ColliderDesc,
  ColliderChanges,
  BodyColliderShape,
  HeightFieldColliderShape,
  HitResult,
  LineTraceOptions,
  OverlapResult,
  PhysicsContactEvent,
  PhysicsTransform,
  TeleportOptions,
  PhysicsWorldKind,
  RigidBodyDesc,
  RigidBodyTuning,
  Vec3,
} from "./types";
import { DEFAULT_CHARACTER_GROUND_SNAP, NO_AXIS_LOCKS, sameAxisLocks, type AxisLocks } from "./types";
import { multiplyQuatsRaw, UNITS_PER_METRE } from "@haptic/core";

/** The software backend's diagonal inertia: its mass at a metre (kg·cm²), so off-centre impulses turn bodies alike at any scale. */
const unitInertia = (mass: number) => Math.max(mass, 1e-6) * UNITS_PER_METRE * UNITS_PER_METRE;

type BodyState = {
  desc: RigidBodyDesc;
  transform: PhysicsTransform;
  linearVelocity: Vec3;
  angularVelocity: Vec3;
};

type ColliderState = {
  desc: ColliderDesc;
};

type CharacterState = {
  desc: CharacterControllerDesc;
  grounded: boolean;
  support: { bodyId: string; colliderId: string } | null;
};

function vec(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

function cloneTransform(t: PhysicsTransform): PhysicsTransform {
  return {
    position: { ...t.position },
    rotation: { ...t.rotation },
  };
}

function aabbForCollider(
  desc: ColliderDesc,
  body: PhysicsTransform,
): { min: Vec3; max: Vec3 } {
  return aabbForShape(
    desc.shape,
    colliderWorldPosition(desc, body),
    desc.rotation ? multiplyQuatsRaw(body.rotation, desc.rotation) : body.rotation,
  );
}

/** World-axis bounds of a shape at a pose. */
export function aabbForShape(
  shape: BodyColliderShape,
  position: Vec3,
  rotation?: { x: number; y: number; z: number; w: number },
): { min: Vec3; max: Vec3 } {
  const oriented = rotation && !isIdentityQuat(rotation);
  switch (shape.kind) {
    case "box": {
      const h = shape.halfExtents;
      if (!oriented) {
        return {
          min: vec(position.x - h.x, position.y - h.y, position.z - h.z),
          max: vec(position.x + h.x, position.y + h.y, position.z + h.z),
        };
      }
      return aabbFromLocalPoints(position, rotation, boxCorners(h.x, h.y, h.z));
    }
    case "box2d": {
      const h = shape.halfExtents;
      if (!oriented) {
        return planar(position, {
          min: vec(position.x - h.x, position.y - h.y),
          max: vec(position.x + h.x, position.y + h.y),
        });
      }
      return planar(position, aabbFromLocalPoints(
        position,
        rotation,
        boxCorners(h.x, h.y, 0),
      ));
    }
    case "sphere":
    case "circle": {
      const r = shape.radius;
      const box = {
        min: vec(position.x - r, position.y - r, position.z - r),
        max: vec(position.x + r, position.y + r, position.z + r),
      };
      return shape.kind === "circle" ? planar(position, box) : box;
    }
    case "capsule":
    case "capsule2d": {
      const r = shape.radius;
      const hh = shape.halfHeight;
      const segment = oriented
        ? aabbFromLocalPoints(position, rotation, [
            { x: 0, y: -hh, z: 0 },
            { x: 0, y: hh, z: 0 },
          ])
        : {
            min: vec(position.x, position.y - hh, position.z),
            max: vec(position.x, position.y + hh, position.z),
          };
      const box = {
        min: vec(segment.min.x - r, segment.min.y - r, segment.min.z - r),
        max: vec(segment.max.x + r, segment.max.y + r, segment.max.z + r),
      };
      return shape.kind === "capsule2d" ? planar(position, box) : box;
    }
    case "cylinder": {
      const r = shape.radius;
      const hh = shape.height / 2;
      const axis = oriented
        ? rotateQuatVec(rotation, { x: 0, y: 1, z: 0 })
        : { x: 0, y: 1, z: 0 };
      // The axis segment plus the end discs, whose radius spans r·√(1 − a²) on each world axis.
      const extent = (a: number) =>
        hh * Math.abs(a) + r * Math.sqrt(Math.max(0, 1 - a * a));
      const ex = extent(axis.x);
      const ey = extent(axis.y);
      const ez = extent(axis.z);
      return {
        min: vec(position.x - ex, position.y - ey, position.z - ez),
        max: vec(position.x + ex, position.y + ey, position.z + ez),
      };
    }
    case "convex":
    case "mesh": {
      const pts =
        shape.kind === "convex"
          ? shape.points
          : Array.from({ length: shape.positions.length / 3 }, (_, i) => ({
              x: shape.positions[i * 3]!,
              y: shape.positions[i * 3 + 1]!,
              z: shape.positions[i * 3 + 2]!,
            }));
      return aabbFromLocalPoints(
        position,
        oriented ? rotation : undefined,
        pts,
      );
    }
    case "heightfield": {
      let minY = Infinity;
      let maxY = -Infinity;
      const heights = shape.heights;
      for (let i = 0; i < heights.length; i++) {
        const y = heights[i]!;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (!Number.isFinite(minY)) {
        return { min: { ...position }, max: { ...position } };
      }
      const hx = shape.width * 0.5;
      const hz = shape.depth * 0.5;
      if (!oriented) {
        return {
          min: vec(position.x - hx, position.y + minY, position.z - hz),
          max: vec(position.x + hx, position.y + maxY, position.z + hz),
        };
      }
      const corners: Vec3[] = [
        { x: -hx, y: minY, z: -hz },
        { x: -hx, y: minY, z: hz },
        { x: -hx, y: maxY, z: -hz },
        { x: -hx, y: maxY, z: hz },
        { x: hx, y: minY, z: -hz },
        { x: hx, y: minY, z: hz },
        { x: hx, y: maxY, z: -hz },
        { x: hx, y: maxY, z: hz },
      ];
      return aabbFromLocalPoints(position, rotation, corners);
    }
    case "polygon":
    case "chain": {
      const pts = shape.points.map((p) => ({ x: p.x, y: p.y, z: 0 }));
      return planar(position, aabbFromLocalPoints(
        position,
        oriented ? rotation : undefined,
        pts,
      ));
    }
    case "inside": {
      const corners: Vec3[] = [];
      for (let at = 0; at < shape.rects.length; at += 4)
        for (const x of [shape.rects[at]!, shape.rects[at + 2]!])
          for (const y of [shape.rects[at + 1]!, shape.rects[at + 3]!]) corners.push({ x, y, z: 0 });
      return planar(position, aabbFromLocalPoints(position, oriented ? rotation : undefined, corners));
    }
  }
}

/** Every 2D shape is the same thin slab around its body's Z, whatever its planar size. */
const PLANAR_HALF_DEPTH = 0.01 * UNITS_PER_METRE;

function planar(position: Vec3, box: { min: Vec3; max: Vec3 }): { min: Vec3; max: Vec3 } {
  return {
    min: vec(box.min.x, box.min.y, position.z - PLANAR_HALF_DEPTH),
    max: vec(box.max.x, box.max.y, position.z + PLANAR_HALF_DEPTH),
  };
}

function boxCorners(hx: number, hy: number, hz: number): Vec3[] {
  const points: Vec3[] = [];
  for (const x of [-hx, hx]) {
    for (const y of [-hy, hy]) {
      for (const z of [-hz, hz]) {
        points.push({ x, y, z });
      }
    }
  }
  return points;
}

function aabbFromLocalPoints(
  position: Vec3,
  rotation: { x: number; y: number; z: number; w: number } | undefined,
  points: readonly Vec3[],
): { min: Vec3; max: Vec3 } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    const rotated = rotation ? rotateQuatVec(rotation, p) : p;
    const x = position.x + rotated.x;
    const y = position.y + rotated.y;
    const z = position.z + rotated.z;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) {
    return { min: { ...position }, max: { ...position } };
  }
  return { min: vec(minX, minY, minZ), max: vec(maxX, maxY, maxZ) };
}

function rayAabb(start: Vec3, dir: Vec3, min: Vec3, max: Vec3): { time: number; normal: Vec3 } | null {
  let tMin = 0;
  let tMax = 1;
  let normal = vec();
  const axes: Array<"x" | "y" | "z"> = ["x", "y", "z"];
  for (const axis of axes) {
    const origin = start[axis];
    const d = dir[axis];
    const mn = min[axis];
    const mx = max[axis];
    if (Math.abs(d) < 1e-12) {
      if (origin < mn || origin > mx) return null;
      continue;
    }
    let t1 = (mn - origin) / d;
    let t2 = (mx - origin) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 >= tMin) {
      tMin = t1;
      normal = vec();
      normal[axis] = d > 0 ? -1 : 1;
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  return { time: tMin, normal };
}

function rayTriangle(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  maxT: number,
): { time: number; normal: Vec3 } | null {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return null;
  const invDet = 1 / det;
  const tx = ox - ax, ty = oy - ay, tz = oz - az;
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -1e-6 || u > 1 + 1e-6) return null;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < -1e-6 || u + v > 1 + 1e-6) return null;
  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  if (t < 0 || t > maxT) return null;
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-12) return null;
  nx /= len; ny /= len; nz /= len;
  // Ensure the normal faces toward the incoming ray.
  if (nx * dx + ny * dy + nz * dz > 0) {
    nx = -nx; ny = -ny; nz = -nz;
  }
  return { time: t, normal: { x: nx, y: ny, z: nz } };
}

function rayHeightField(
  shape: HeightFieldColliderShape,
  start: Vec3,
  end: Vec3,
  position: Vec3,
  rotation?: { x: number; y: number; z: number; w: number },
): { time: number; normal: Vec3 } | null {
  const localStart = inverseTransformPoint({ x: 0, y: 0, z: 0 }, start.x, start.y, start.z, position, rotation);
  const localEnd = inverseTransformPoint({ x: 0, y: 0, z: 0 }, end.x, end.y, end.z, position, rotation);
  const rdx = localEnd.x - localStart.x;
  const rdy = localEnd.y - localStart.y;
  const rdz = localEnd.z - localStart.z;

  const { numXSamples, numZSamples, width, depth, heights } = shape;
  const cellsX = numXSamples - 1;
  const cellsZ = numZSamples - 1;
  const hx = width * 0.5;
  const hz = depth * 0.5;
  const stepX = width / cellsX;
  const stepZ = depth / cellsZ;

  // Clip ray segment [0, 1] against X/Z footprint [-hx, hx] x [-hz, hz].
  let tMin = 0;
  let tMax = 1;
  if (Math.abs(rdx) < 1e-12) {
    if (localStart.x < -hx || localStart.x > hx) return null;
  } else {
    let t1 = (-hx - localStart.x) / rdx;
    let t2 = (hx - localStart.x) / rdx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (Math.abs(rdz) < 1e-12) {
    if (localStart.z < -hz || localStart.z > hz) return null;
  } else {
    let t1 = (-hz - localStart.z) / rdz;
    let t2 = (hz - localStart.z) / rdz;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  // 2D Amanatides-Woo DDA across grid cells along the clipped X/Z segment.
  const entryX = localStart.x + rdx * tMin;
  const entryZ = localStart.z + rdz * tMin;
  let ix = Math.min(cellsX - 1, Math.max(0, Math.floor((entryX + hx) / stepX)));
  let iz = Math.min(cellsZ - 1, Math.max(0, Math.floor((entryZ + hz) / stepZ)));

  const exitX = localStart.x + rdx * tMax;
  const exitZ = localStart.z + rdz * tMax;
  const endIx = Math.min(cellsX - 1, Math.max(0, Math.floor((exitX + hx) / stepX)));
  const endIz = Math.min(cellsZ - 1, Math.max(0, Math.floor((exitZ + hz) / stepZ)));

  const dirIx = rdx > 0 ? 1 : rdx < 0 ? -1 : 0;
  const dirIz = rdz > 0 ? 1 : rdz < 0 ? -1 : 0;
  const tDeltaX = dirIx !== 0 ? Math.abs(stepX / rdx) : Infinity;
  const tDeltaZ = dirIz !== 0 ? Math.abs(stepZ / rdz) : Infinity;
  let tNextX = dirIx > 0
    ? (-hx + (ix + 1) * stepX - localStart.x) / rdx
    : dirIx < 0
      ? (-hx + ix * stepX - localStart.x) / rdx
      : Infinity;
  let tNextZ = dirIz > 0
    ? (-hz + (iz + 1) * stepZ - localStart.z) / rdz
    : dirIz < 0
      ? (-hz + iz * stepZ - localStart.z) / rdz
      : Infinity;

  let best: { time: number; normal: Vec3 } | null = null;
  const maxSteps = cellsX + cellsZ + 4;
  for (let step = 0; step < maxSteps; step++) {
    const x0 = -hx + ix * stepX;
    const x1 = x0 + stepX;
    const z0 = -hz + iz * stepZ;
    const z1 = z0 + stepZ;
    const a = iz * numXSamples + ix;
    const b = a + numXSamples;
    const h00 = heights[a]!;
    const h10 = heights[a + 1]!;
    const h01 = heights[b]!;
    const h11 = heights[b + 1]!;
    const limitT = best ? best.time : 1;

    // Matches landscape-mesh.ts & Havok (1,0)-(0,1) diagonal split: (a, a+1, b) & (a+1, b+1, b).
    const hit1 = rayTriangle(
      localStart.x, localStart.y, localStart.z, rdx, rdy, rdz,
      x0, h00, z0, x1, h10, z0, x0, h01, z1, limitT,
    );
    if (hit1) best = hit1;
    const hit2 = rayTriangle(
      localStart.x, localStart.y, localStart.z, rdx, rdy, rdz,
      x1, h10, z0, x1, h11, z1, x0, h01, z1, best ? best.time : 1,
    );
    if (hit2) best = hit2;

    if (ix === endIx && iz === endIz) break;
    const nextT = Math.min(tNextX, tNextZ);
    if (best && best.time <= nextT + 1e-9) break;
    if (tNextX < tNextZ) {
      ix += dirIx;
      tNextX += tDeltaX;
    } else {
      iz += dirIz;
      tNextZ += tDeltaZ;
    }
    if (ix < 0 || ix >= cellsX || iz < 0 || iz >= cellsZ) break;
  }

  if (!best) return null;
  const worldNormal = rotation && !isIdentityQuat(rotation)
    ? rotateQuatVec(rotation, best.normal)
    : best.normal;
  return { time: best.time, normal: worldNormal };
}

function miss(): HitResult {
  return {
    hit: false,
    location: null,
    normal: null,
    distance: 0,
    actorId: null,
    bodyId: null,
  };
}

/**
 * Deterministic AABB physics used for harness goldens and as a wasm-free backend.
 * Supports both 3d and 2d worlds (2d zeros Z velocity / gravity Z).
 */
/** Zeroes the velocity along each locked world axis. */
function applyAxisLocksToVelocity(body: { linearVelocity: Vec3; angularVelocity: Vec3 }, locks: Readonly<AxisLocks>): void {
  if (locks.positionX) body.linearVelocity.x = 0;
  if (locks.positionY) body.linearVelocity.y = 0;
  if (locks.positionZ) body.linearVelocity.z = 0;
  if (locks.rotationX) body.angularVelocity.x = 0;
  if (locks.rotationY) body.angularVelocity.y = 0;
  if (locks.rotationZ) body.angularVelocity.z = 0;
}

export class SoftwarePhysicsBackend implements PhysicsBackend {
  readonly supportsConstraints = false;
  readonly kind: PhysicsWorldKind;
  private gravity: Vec3;
  private readonly bodies = new Map<string, BodyState>();
  private readonly colliders = new Map<string, ColliderState>();
  private readonly characters = new Map<string, CharacterState>();
  private previousOverlapKeys = new Set<string>();
  private disposed = false;

  constructor(kind: PhysicsWorldKind, gravity: Vec3) {
    this.kind = kind;
    this.gravity =
      kind === "2d" ? { x: gravity.x, y: gravity.y, z: 0 } : { ...gravity };
  }

  dispose(): void {
    this.disposed = true;
    this.bodies.clear();
    this.colliders.clear();
    this.characters.clear();
  }

  setGravity(gravity: Vec3): void {
    this.gravity =
      this.kind === "2d"
        ? { x: gravity.x, y: gravity.y, z: 0 }
        : { ...gravity };
  }

  createConstraint(desc: ConstraintDesc): never {
    void desc;
    throw new Error("Constraints require a native physics backend");
  }

  destroyConstraint(id: string): void { void id; }

  createBody(desc: RigidBodyDesc): void {
    this.assertLive();
    this.bodies.set(desc.id, {
      desc: { ...desc, transform: cloneTransform(desc.transform) },
      transform: cloneTransform(desc.transform),
      linearVelocity: vec(),
      angularVelocity: vec(),
    });
  }

  destroyBody(bodyId: string): void {
    this.bodies.delete(bodyId);
    for (const [id, collider] of [...this.colliders]) {
      if (collider.desc.bodyId === bodyId) this.colliders.delete(id);
    }
    for (const [id, character] of [...this.characters]) {
      if (character.desc.bodyId === bodyId) this.characters.delete(id);
    }
  }

  teleportBody(
    bodyId: string,
    transform: PhysicsTransform,
    options: TeleportOptions = {},
  ): void {
    const body = this.bodies.get(bodyId);
    if (!body) return;
    body.transform = normalizedPhysicsPose(transform);
    if (options.velocity === "reset") {
      body.linearVelocity = vec();
      body.angularVelocity = vec();
    }
  }

  setBodyTargetTransform(bodyId: string, transform: PhysicsTransform): void {
    const body = this.bodies.get(bodyId);
    if (!body) return;
    if (body.desc.motionType !== "kinematic")
      throw new Error("Only kinematic bodies accept motion targets");
    body.transform = normalizedPhysicsPose(transform);
  }

  getBodyTransform(bodyId: string): PhysicsTransform | null {
    const body = this.bodies.get(bodyId);
    return body ? cloneTransform(body.transform) : null;
  }

  readBodyTransform(bodyId: string, out: PhysicsTransform): boolean {
    const body = this.bodies.get(bodyId);
    if (!body) return false;
    const { position, rotation } = body.transform;
    out.position.x = position.x;
    out.position.y = position.y;
    out.position.z = position.z;
    out.rotation.x = rotation.x;
    out.rotation.y = rotation.y;
    out.rotation.z = rotation.z;
    out.rotation.w = rotation.w;
    return true;
  }

  getBodyVelocity(bodyId: string): BodyVelocity | null {
    const body = this.bodies.get(bodyId);
    // The approximate software solver treats its body origin as its mass center.
    return body ? { linear: { ...body.linearVelocity }, angular: { ...body.angularVelocity }, centerOfMass: { ...body.transform.position } } : null;
  }

  setBodyAngularVelocity(bodyId: string, velocity: Vec3): void {
    if (![velocity.x, velocity.y, velocity.z].every(Number.isFinite))
      throw new Error("Angular velocity must be finite");
    const body = this.bodies.get(bodyId);
    if (!body || body.desc.motionType !== "dynamic" || body.desc.lockRotation) return;
    body.angularVelocity = this.kind === "2d" ? { x: 0, y: 0, z: velocity.z } : { ...velocity };
  }

  setBodyLinearVelocity(bodyId: string, velocity: Partial<Vec3>): void {
    const body = this.bodies.get(bodyId);
    if (!body || body.desc.motionType !== "dynamic") return;
    for (const axis of ["x", "y", "z"] as const) {
      const value = velocity[axis];
      if (typeof value === "number" && Number.isFinite(value)) {
        body.linearVelocity[axis] =
          axis === "z" && this.kind === "2d" ? 0 : value;
      }
    }
  }

  addImpulse(bodyId: string, impulse: Vec3, strength = 1): void {
    const body = this.bodies.get(bodyId);
    if (!body || body.desc.motionType !== "dynamic") return;
    const mass = Math.max(body.desc.mass, 1e-6);
    const s = strength / mass;
    body.linearVelocity.x += impulse.x * s;
    body.linearVelocity.y += impulse.y * s;
    body.linearVelocity.z += this.kind === "2d" ? 0 : impulse.z * s;
  }

  addImpulseAtPoint(bodyId: string, impulse: Vec3, point: Vec3): void {
    const body = this.bodies.get(bodyId);
    if (!body || body.desc.motionType !== "dynamic") return;
    if (![impulse.x, impulse.y, impulse.z, point.x, point.y, point.z].every(Number.isFinite)) return;
    this.addImpulse(bodyId, impulse);
    if (body.desc.lockRotation) return;
    // The software backend uses the diagonal inertia of its mass at a metre (`unitInertia`); native backends use
    // collider inertia.
    const r = { x: point.x - body.transform.position.x, y: point.y - body.transform.position.y, z: point.z - body.transform.position.z };
    const mass = unitInertia(body.desc.mass);
    if (this.kind === "3d") {
      body.angularVelocity.x += (r.y * impulse.z - r.z * impulse.y) / mass;
      body.angularVelocity.y += (r.z * impulse.x - r.x * impulse.z) / mass;
    }
    body.angularVelocity.z += (r.x * impulse.y - r.y * impulse.x) / mass;
  }

  getBodyImpulseResponse(bodyId: string, impulse: Vec3, point: Vec3) {
    const body = this.bodies.get(bodyId);
    if (!body || body.desc.motionType !== "dynamic") return null;
    const mass = Math.max(body.desc.mass, 1e-6), inertia = unitInertia(body.desc.mass);
    const r = { x: point.x - body.transform.position.x, y: point.y - body.transform.position.y, z: point.z - body.transform.position.z };
    return {
      linear: { x: impulse.x / mass, y: impulse.y / mass, z: this.kind === "3d" ? impulse.z / mass : 0 },
      angular: body.desc.lockRotation ? vec() : {
        x: this.kind === "3d" ? (r.y * impulse.z - r.z * impulse.y) / inertia : 0,
        y: this.kind === "3d" ? (r.z * impulse.x - r.x * impulse.z) / inertia : 0,
        z: (r.x * impulse.y - r.y * impulse.x) / inertia,
      },
      centerOfMass: { ...body.transform.position },
    };
  }

  updateBody(bodyId: string, tuning: RigidBodyTuning): void {
    const body = this.bodies.get(bodyId);
    if (!body) return;
    if (tuning.motionType) body.desc.motionType = tuning.motionType;
    if (typeof tuning.lockRotation === "boolean") {
      body.desc.lockRotation = tuning.lockRotation;
      if (tuning.lockRotation) body.angularVelocity = vec();
    }
    if (tuning.axisLocks) body.desc.axisLocks = tuning.axisLocks;
    if (typeof tuning.mass === "number" && Number.isFinite(tuning.mass)) {
      body.desc.mass = tuning.mass;
    }
    if (
      typeof tuning.linearDamping === "number" &&
      Number.isFinite(tuning.linearDamping)
    ) {
      body.desc.linearDamping = tuning.linearDamping;
    }
    if (
      typeof tuning.angularDamping === "number" &&
      Number.isFinite(tuning.angularDamping)
    ) {
      body.desc.angularDamping = tuning.angularDamping;
    }
    if (
      typeof tuning.gravityScale === "number" &&
      Number.isFinite(tuning.gravityScale)
    ) {
      body.desc.gravityScale = tuning.gravityScale;
    }
  }

  createCollider(desc: ColliderDesc): void {
    this.assertLive();
    if (this.kind === "2d" && isShape3D(desc.shape)) return;
    if (this.kind === "3d" && isShape2D(desc.shape)) return;
    this.applyColliderChanges(desc.bodyId, { upsert: [desc], remove: [] });
  }

  applyColliderChanges(bodyId: string, changes: ColliderChanges): void {
    this.assertLive();
    const prepared = changes.upsert.map(copyColliderDesc);
    if (new Set(prepared.map((desc) => desc.id)).size !== prepared.length)
      throw new Error("Duplicate collider upsert identity");
    for (const desc of prepared) {
      if (
        desc.bodyId !== bodyId ||
        (this.colliders.has(desc.id) &&
          this.colliders.get(desc.id)!.desc.bodyId !== bodyId)
      )
        throw new Error("Collider transaction crosses body ownership");
    }
    for (const id of changes.remove) {
      if (this.colliders.get(id)?.desc.bodyId === bodyId)
        this.colliders.delete(id);
    }
    // Every shape here is its solid box, a chain of tiles too.
    for (const desc of prepared) if (desc.shape.kind !== "inside") this.colliders.set(desc.id, { desc });
  }

  destroyCollider(colliderId: string): void {
    this.colliders.delete(colliderId);
  }

  listDebugColliders() {
    return listDebugCollidersFromRecords(this.colliders.values(), (bodyId) =>
      this.bodies.get(bodyId)
        ? cloneTransform(this.bodies.get(bodyId)!.transform)
        : null,
    );
  }

  pollContacts(): PhysicsContactEvent[] {
    this.assertLive();
    const events: PhysicsContactEvent[] = [];
    const currentOverlap = new Set<string>();
    const hitKeys = new Set<string>();
    const list = [...this.colliders.values()];
    // Bodies do not move during a poll: a collider's box is built when its first pair needs it and shared by the rest.
    const boxes: Array<{ min: Vec3; max: Vec3 } | undefined> = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const colliderA = list[i]!;
        const colliderB = list[j]!;
        const response = colliderPairResponse(colliderA.desc, colliderB.desc);
        if (response === "ignore") continue;
        const bodyA = this.bodies.get(colliderA.desc.bodyId);
        const bodyB = this.bodies.get(colliderB.desc.bodyId);
        if (!bodyA || !bodyB || bodyA === bodyB) continue;
        // Contacts name each shape's owner, including hosted child shapes.
        let actorAId = colliderA.desc.actorId ?? bodyA.desc.actorId;
        let actorBId = colliderB.desc.actorId ?? bodyB.desc.actorId;
        if (actorAId === actorBId) continue;
        const boxA = (boxes[i] ??= aabbForCollider(colliderA.desc, bodyA.transform));
        const boxB = (boxes[j] ??= aabbForCollider(colliderB.desc, bodyB.transform));
        if (!aabbOverlap(boxA, boxB)) continue;
        let colliderAId = colliderA.desc.id;
        let colliderBId = colliderB.desc.id;
        const swapped = actorAId > actorBId;
        if (swapped) {
          const swapId = actorAId;
          actorAId = actorBId;
          actorBId = swapId;
          const swapCollider = colliderAId;
          colliderAId = colliderBId;
          colliderBId = swapCollider;
        }
        const key = `${actorAId}\t${colliderAId}\t${actorBId}\t${colliderBId}`;
        if (response === "overlap") {
          currentOverlap.add(key);
          if (!this.previousOverlapKeys.has(key))
            events.push({ kind: "overlapBegin", actorAId, actorBId, colliderAId, colliderBId });
        } else if (!hitKeys.has(key)) {
          hitKeys.add(key);
          const centerA = aabbCenter(swapped ? boxB : boxA);
          const centerB = aabbCenter(swapped ? boxA : boxB);
          const dx = centerB.x - centerA.x;
          const dy = centerB.y - centerA.y;
          const dz = centerB.z - centerA.z;
          const length = Math.hypot(dx, dy, dz);
          events.push({
            kind: "hit",
            actorAId,
            actorBId,
            colliderAId,
            colliderBId,
            location: {
              x: (centerA.x + centerB.x) * 0.5,
              y: (centerA.y + centerB.y) * 0.5,
              z: (centerA.z + centerB.z) * 0.5,
            },
            normal: length < 1e-8 ? { x: 0, y: 1, z: 0 } : { x: dx / length, y: dy / length, z: dz / length },
          });
        }
      }
    }
    for (const key of this.previousOverlapKeys) {
      if (currentOverlap.has(key)) continue;
      const [actorAId, colliderAId, actorBId, colliderBId] = key.split("\t");
      if (!actorAId || !actorBId) continue;
      events.push({ kind: "overlapEnd", actorAId, actorBId, colliderAId, colliderBId });
    }
    this.previousOverlapKeys = currentOverlap;
    return events;
  }

  /** Contacts come from the overlaps at each poll, so an empty world has nothing a step would settle. */
  get idle(): boolean {
    return this.bodies.size === 0;
  }

  step(dt: number): void {
    this.assertLive();
    if (dt <= 0) return;
    const locked: Array<{ body: BodyState; at: Vec3 }> = [];
    for (const body of this.bodies.values()) {
      if (body.desc.motionType !== "dynamic") continue;
      const locks = body.desc.axisLocks;
      if (locks && !sameAxisLocks(locks, NO_AXIS_LOCKS)) locked.push({ body, at: { ...body.transform.position } });
      const gScale = body.desc.gravityScale;
      body.linearVelocity.x += this.gravity.x * gScale * dt;
      body.linearVelocity.y += this.gravity.y * gScale * dt;
      if (this.kind === "3d") {
        body.linearVelocity.z += this.gravity.z * gScale * dt;
      } else {
        body.linearVelocity.z = 0;
      }
      const damp = Math.max(0, 1 - body.desc.linearDamping * dt);
      body.linearVelocity.x *= damp;
      body.linearVelocity.y *= damp;
      body.linearVelocity.z *= damp;

      const angularDamp = Math.max(0, 1 - body.desc.angularDamping * dt);
      body.angularVelocity.x *= angularDamp;
      body.angularVelocity.y *= angularDamp;
      body.angularVelocity.z *= angularDamp;
      if (locks) applyAxisLocksToVelocity(body, locks);
      const speed = Math.hypot(body.angularVelocity.x, body.angularVelocity.y, body.angularVelocity.z);
      if (speed > 0) {
        const sine = Math.sin(speed * dt / 2) / speed;
        body.transform.rotation = multiplyQuatsRaw({ x: body.angularVelocity.x * sine, y: body.angularVelocity.y * sine,
          z: body.angularVelocity.z * sine, w: Math.cos(speed * dt / 2) }, body.transform.rotation);
      }

      body.transform.position.x += body.linearVelocity.x * dt;
      body.transform.position.y += body.linearVelocity.y * dt;
      if (this.kind === "3d") {
        body.transform.position.z += body.linearVelocity.z * dt;
      }
    }

    this.separateOverlaps();
    // A locked position axis stays where the step started, also after contacts pushed the body.
    for (const { body, at } of locked) {
      const locks = body.desc.axisLocks!;
      if (locks.positionX) body.transform.position.x = at.x;
      if (locks.positionY) body.transform.position.y = at.y;
      if (locks.positionZ) body.transform.position.z = at.z;
      applyAxisLocksToVelocity(body, locks);
    }
  }

  /**
   * Pushes overlapping solid shapes apart along their least-penetrating axis,
   * for the same pairs that report contacts (layer/mask both ways, distinct
   * owners). Dynamic pairs share the correction by inverse mass; any approaching
   * velocity along that axis is removed. A box is rebuilt only after a
   * correction moves its body, so each correction sees the earlier ones.
   */
  private separateOverlaps(): void {
    const axes = this.kind === "3d" ? AXES_3D : AXES_2D;
    type Solid = {
      desc: ColliderDesc;
      body: BodyState;
      actorId: string;
      inverseMass: number;
      box: { min: Vec3; max: Vec3 } | null;
      boxMoves: number;
    };
    const solids: Solid[] = [];
    for (const collider of this.colliders.values()) {
      const body = this.bodies.get(collider.desc.bodyId);
      if (!body || collider.desc.isTrigger) continue;
      solids.push({
        desc: collider.desc,
        body,
        actorId: collider.desc.actorId ?? body.desc.actorId,
        inverseMass: body.desc.motionType === "dynamic" ? 1 / Math.max(body.desc.mass, 1e-6) : 0,
        box: null,
        boxMoves: 0,
      });
    }
    // Corrections applied to each body so far; a cached box from fewer is stale.
    const moves = new Map<BodyState, number>();
    const boxOf = (solid: Solid) => {
      const bodyMoves = moves.get(solid.body) ?? 0;
      if (!solid.box || solid.boxMoves !== bodyMoves) {
        solid.box = aabbForCollider(solid.desc, solid.body.transform);
        solid.boxMoves = bodyMoves;
      }
      return solid.box;
    };
    for (let i = 0; i < solids.length; i++) {
      const a = solids[i]!;
      if (a.inverseMass === 0) continue;
      for (let j = 0; j < solids.length; j++) {
        const b = solids[j]!;
        // A dynamic pair is visited once, from its earlier collider.
        if (j === i || (b.inverseMass > 0 && j < i)) continue;
        if (a.body === b.body || a.actorId === b.actorId) continue;
        if (!(a.desc.layer & b.desc.mask) || !(b.desc.layer & a.desc.mask)) continue;
        const separation = separationAxis(boxOf(a), boxOf(b), axes);
        if (!separation) continue;
        const { axis, sign, depth } = separation;
        const total = a.inverseMass + b.inverseMass;
        a.body.transform.position[axis] += (sign * depth * a.inverseMass) / total;
        b.body.transform.position[axis] -= (sign * depth * b.inverseMass) / total;
        moves.set(a.body, (moves.get(a.body) ?? 0) + 1);
        if (b.inverseMass > 0) moves.set(b.body, (moves.get(b.body) ?? 0) + 1);
        // Bodies that are not dynamic do not integrate a velocity here.
        const approach =
          sign * (a.body.linearVelocity[axis] - (b.inverseMass > 0 ? b.body.linearVelocity[axis] : 0));
        if (approach < 0) {
          const impulse = -approach / total;
          a.body.linearVelocity[axis] += sign * impulse * a.inverseMass;
          b.body.linearVelocity[axis] -= sign * impulse * b.inverseMass;
        }
      }
    }
  }

  lineTrace(start: Vec3, end: Vec3, options?: LineTraceOptions): HitResult {
    const dir = vec(end.x - start.x, end.y - start.y, end.z - start.z);
    const ignored = ownIgnoredActors(options);
    let bestT = Infinity;
    let best: HitResult = miss();
    for (const collider of this.colliders.values()) {
      const body = this.bodies.get(collider.desc.bodyId);
      if (!body) continue;
      const actorId = collider.desc.actorId ?? body.desc.actorId;
      if (queryIgnoresActor(ignored, options, actorId) || !queryAdmitsShape(collider.desc.isTrigger, options)) continue;
      const box = aabbForCollider(collider.desc, body.transform);
      let intersection = rayAabb(start, dir, box.min, box.max);
      if (!intersection) continue;
      if (collider.desc.shape.kind === "heightfield") {
        const position = colliderWorldPosition(collider.desc, body.transform);
        const rotation = collider.desc.rotation
          ? multiplyQuatsRaw(body.transform.rotation, collider.desc.rotation)
          : body.transform.rotation;
        intersection = rayHeightField(collider.desc.shape, start, end, position, rotation);
        if (!intersection) continue;
      }
      const t = intersection.time;
      if (t < 0 || t > 1 || t >= bestT || (t <= 0 && options?.passStartInside === true)) continue;
      bestT = t;
      const location = vec(
        start.x + dir.x * t,
        start.y + dir.y * t,
        start.z + dir.z * t,
      );
      const length = Math.hypot(dir.x, dir.y, dir.z);
      best = {
        hit: true,
        location,
        // A trace that starts inside the collider hits it at once, facing back along the trace (`startInsideNormal`).
        normal: t <= 0 && length > 0 ? vec(-dir.x / length, -dir.y / length, -dir.z / length) : intersection.normal,
        distance: length * t,
        actorId,
        bodyId: body.desc.id,
      };
    }
    return best;
  }

  sphereOverlap(center: Vec3, radius: number, options?: LineTraceOptions): OverlapResult {
    const ignored = ownIgnoredActors(options);
    const actorIds: string[] = [];
    const bodyIds: string[] = [];
    // A body reports each shape owner once, however many of its shapes overlap.
    const reported = new Set<string>();
    for (const collider of this.colliders.values()) {
      const body = this.bodies.get(collider.desc.bodyId);
      if (!body) continue;
      const actorId = collider.desc.actorId ?? body.desc.actorId;
      if (queryIgnoresActor(ignored, options, actorId) || !queryAdmitsShape(collider.desc.isTrigger, options)) continue;
      const box = aabbForCollider(collider.desc, body.transform);
      const cx = Math.max(box.min.x, Math.min(center.x, box.max.x));
      const cy = Math.max(box.min.y, Math.min(center.y, box.max.y));
      const cz = Math.max(box.min.z, Math.min(center.z, box.max.z));
      const dx = center.x - cx;
      const dy = center.y - cy;
      // A 2D world has no depth, as in Rapier: only X/Y decide an overlap.
      const dz = this.kind === "2d" ? 0 : center.z - cz;
      if (!(dx * dx + dy * dy + dz * dz <= radius * radius)) continue;
      const key = `${body.desc.id}\t${actorId}`;
      if (!reported.has(key)) {
        reported.add(key);
        actorIds.push(actorId);
        bodyIds.push(body.desc.id);
      }
    }
    return { actorIds, bodyIds };
  }

  /**
   * Sweeps the shape's box (at its start rotation) against each collider's box:
   * the center traces the collider box grown by the shape's extents. An initial
   * overlap reports distance zero with the least-penetrating face's normal.
   */
  shapeSweep(
    shape: ColliderDesc["shape"],
    start: PhysicsTransform,
    end: PhysicsTransform,
    options?: LineTraceOptions,
  ): HitResult {
    const sweep = linearSweepPoses(start, end);
    if (!sweep) return miss();
    const from = sweep.start.position;
    const extents = aabbForShape(shape, vec(), sweep.start.rotation);
    const dir = vec(sweep.end.x - from.x, sweep.end.y - from.y, sweep.end.z - from.z);
    const ignored = ownIgnoredActors(options);
    const axes = this.kind === "3d" ? AXES_3D : AXES_2D;
    let bestT = Infinity;
    let best: HitResult = miss();
    for (const collider of this.colliders.values()) {
      const body = this.bodies.get(collider.desc.bodyId);
      if (!body) continue;
      const actorId = collider.desc.actorId ?? body.desc.actorId;
      if (queryIgnoresActor(ignored, options, actorId) || !queryAdmitsShape(collider.desc.isTrigger, options)) continue;
      const box = aabbForCollider(collider.desc, body.transform);
      const grown = {
        min: vec(box.min.x - extents.max.x, box.min.y - extents.max.y, box.min.z - extents.max.z),
        max: vec(box.max.x - extents.min.x, box.max.y - extents.min.y, box.max.z - extents.min.z),
      };
      const intersection = rayAabb(from, dir, grown.min, grown.max);
      if (!intersection || intersection.time >= bestT) continue;
      const t = intersection.time;
      const center = vec(from.x + dir.x * t, from.y + dir.y * t, from.z + dir.z * t);
      const location = vec(
        Math.max(box.min.x, Math.min(center.x, box.max.x)),
        Math.max(box.min.y, Math.min(center.y, box.max.y)),
        Math.max(box.min.z, Math.min(center.z, box.max.z)),
      );
      let normal = intersection.normal;
      if (t === 0) {
        const separation = separationAxis(
          { min: vec(from.x + extents.min.x, from.y + extents.min.y, from.z + extents.min.z),
            max: vec(from.x + extents.max.x, from.y + extents.max.y, from.z + extents.max.z) },
          box,
          axes,
        );
        if (separation) {
          normal = vec();
          normal[separation.axis] = separation.sign;
          location[separation.axis] = separation.sign > 0 ? box.max[separation.axis] : box.min[separation.axis];
        }
      }
      bestT = t;
      best = {
        hit: true,
        location,
        normal,
        distance: Math.hypot(dir.x, dir.y, dir.z) * t,
        actorId,
        bodyId: body.desc.id,
      };
    }
    return best;
  }

  createCharacterController(desc: CharacterControllerDesc): void {
    this.characters.set(desc.id, { desc: { ...desc }, grounded: false, support: null });
  }

  destroyCharacterController(id: string): void {
    this.characters.delete(id);
  }

  moveCharacter(
    id: string,
    translation: Vec3,
    dt: number,
    startPose?: PhysicsTransform,
    ride?: CharacterRide | null,
  ): CharacterMovementResult | null {
    const character = this.characters.get(id);
    if (!character) return null;
    const body = this.bodies.get(character.desc.bodyId);
    if (!body || !Number.isFinite(dt) || dt < 0) return null;
    if (startPose) body.transform = normalizedPhysicsPose(startPose);
    // Discrete graph events can request a displacement before the first tick.
    const inverseDt = dt > 0 ? 1 / dt : 0;
    // The controller's own shape, never a child shape that the body hosts.
    const self = [...this.colliders.values()].find((c) => c.desc.bodyId === body.desc.id && !c.desc.isTrigger &&
      (c.desc.actorId ?? body.desc.actorId) === body.desc.actorId);
    const obstacles = [...this.colliders.values()].flatMap((c) => {
      const other = this.bodies.get(c.desc.bodyId);
      if (!self || !other || c.desc.bodyId === body.desc.id || c.desc.isTrigger ||
        !(self.desc.layer & c.desc.mask) || !(c.desc.layer & self.desc.mask)) return [];
      return [{ ...aabbForCollider(c.desc, other.transform), bodyId: c.desc.bodyId, colliderId: c.desc.id }];
    });
    const axes = this.kind === "3d" ? ["x", "z", "y"] as const : ["x", "y"] as const;
    const { x: startX, y: startY, z: startZ } = body.transform.position;
    // Swept AABB fallback: resolve each axis without tunnelling through thin walls.
    // Native backends retain capsule, slope and corner accuracy.
    const slide = (way: Vec3, past?: string): void => {
      for (const axis of axes) {
        let delta = way[axis];
        const a = self && aabbForCollider(self.desc, body.transform);
        if (a) for (const b of obstacles) {
          if (b.bodyId === past) continue;
          const crossAxes = axes.filter((candidate) => candidate !== axis);
          if (!crossAxes.every((cross) => a.min[cross] < b.max[cross] - 1e-7 && a.max[cross] > b.min[cross] + 1e-7)) continue;
          if (delta > 0 && a.max[axis] <= b.min[axis] + 1e-7)
            delta = Math.min(delta, Math.max(0, b.min[axis] - a.max[axis] - character.desc.offset));
          else if (delta < 0 && a.min[axis] >= b.max[axis] - 1e-7)
            delta = Math.max(delta, Math.min(0, b.max[axis] - a.min[axis] + character.desc.offset));
        }
        body.transform.position[axis] += delta;
      }
    };
    // What it rides on brings it to where its own move starts.
    if (ride) slide(ride, ride.bodyId);
    const { x, y, z } = body.transform.position, rideHeld = !!ride && Math.hypot(x - startX - ride.x, y - startY - ride.y, z - startZ - (this.kind === "2d" ? 0 : ride.z)) > 1e-4;
    if (self) for (const b of obstacles) {
      const a = aabbForCollider(self.desc, body.transform);
      if (!axes.every((axis) => a.min[axis] < b.max[axis] && a.max[axis] > b.min[axis])) continue;
      let recoveryAxis: "x" | "y" | "z" = "y";
      let recovery = Infinity;
      for (const axis of axes) {
        const negative = b.min[axis] - a.max[axis], positive = b.max[axis] - a.min[axis];
        const candidate = Math.abs(negative) < Math.abs(positive) ? negative : positive;
        if (Math.abs(candidate) < Math.abs(recovery)) { recovery = candidate; recoveryAxis = axis; }
      }
      body.transform.position[recoveryAxis] += recovery + Math.sign(recovery) * character.desc.offset;
    }
    // The push out of an overlap moves the character without being speed.
    const before = { ...body.transform.position };
    slide(translation);
    const a = self && aabbForCollider(self.desc, body.transform);
    const snap = character.desc.groundSnapDistance ?? DEFAULT_CHARACTER_GROUND_SNAP;
    let grounded = false;
    let support: CharacterState["support"] = null;
    if (translation.y <= 0 && a && !character.desc.free) {
      let closest = Infinity;
      for (const b of obstacles) {
        const gap = a.min.y - b.max.y;
        if (gap >= -1e-6 && a.min.x < b.max.x && a.max.x > b.min.x &&
          (this.kind === "2d" || (a.min.z < b.max.z && a.max.z > b.min.z)) && gap < closest) {
          closest = gap;
          support = { bodyId: b.bodyId, colliderId: b.colliderId };
        }
      }
      grounded = closest <= character.desc.offset + 1e-6;
      if (!grounded && character.grounded && closest <= snap + character.desc.offset) {
        body.transform.position.y -= Math.max(0, closest - character.desc.offset);
        grounded = true;
      }
    }
    character.grounded = grounded;
    character.support = grounded ? support : null;
    const own = { x: body.transform.position.x - before.x, y: body.transform.position.y - before.y, z: body.transform.position.z - before.z };
    if (ride?.ahead && grounded) slide(ride.ahead, ride.bodyId);
    return {
      ...cloneTransform(body.transform), grounded,
      climb: 0,
      supportBody: character.support?.bodyId ?? null,
      rideHeld,
      lift: grounded ? Math.max(0, before.y - startY + (ride?.ahead?.y ?? 0)) * inverseDt : 0,
      velocity: {
        x: own.x * inverseDt,
        y: own.y * inverseDt,
        z: own.z * inverseDt,
      },
    };
  }

  leaveGround(id: string): void {
    const character = this.characters.get(id);
    if (character) character.grounded = false;
  }

  characterSupport(id: string): { bodyId: string; colliderId: string | null } | null {
    return this.characters.get(id)?.support ?? null;
  }

  private assertLive(): void {
    if (this.disposed) throw new Error("SoftwarePhysicsBackend is disposed");
  }
}

function aabbCenter(box: { min: Vec3; max: Vec3 }): Vec3 {
  return {
    x: (box.min.x + box.max.x) * 0.5,
    y: (box.min.y + box.max.y) * 0.5,
    z: (box.min.z + box.max.z) * 0.5,
  };
}

function aabbOverlap(
  a: { min: Vec3; max: Vec3 },
  b: { min: Vec3; max: Vec3 },
): boolean {
  return (
    a.min.x <= b.max.x &&
    a.max.x >= b.min.x &&
    a.min.y <= b.max.y &&
    a.max.y >= b.min.y &&
    a.min.z <= b.max.z &&
    a.max.z >= b.min.z
  );
}

const AXES_3D = ["x", "y", "z"] as const;
const AXES_2D = ["x", "y"] as const;

/**
 * The least-penetrating axis of two overlapping boxes, and the direction
 * (`sign`) that moves `a` out of `b` by `depth`. Null when they do not overlap.
 */
function separationAxis(
  a: { min: Vec3; max: Vec3 },
  b: { min: Vec3; max: Vec3 },
  axes: readonly ("x" | "y" | "z")[],
): { axis: "x" | "y" | "z"; sign: 1 | -1; depth: number } | null {
  if (!aabbOverlap(a, b)) return null;
  let best: { axis: "x" | "y" | "z"; sign: 1 | -1; depth: number } | null = null;
  for (const axis of axes) {
    const up = b.max[axis] - a.min[axis];
    const down = a.max[axis] - b.min[axis];
    const candidate = up <= down
      ? { axis, sign: 1 as const, depth: up }
      : { axis, sign: -1 as const, depth: down };
    if (!best || candidate.depth < best.depth) best = candidate;
  }
  return best && best.depth > 0 ? best : null;
}

function isShape3D(shape: BodyColliderShape): boolean {
  return (
    shape.kind === "box" ||
    shape.kind === "sphere" ||
    shape.kind === "capsule" ||
    shape.kind === "cylinder" ||
    shape.kind === "convex" ||
    shape.kind === "mesh" ||
    shape.kind === "heightfield"
  );
}

function isShape2D(shape: BodyColliderShape): boolean {
  return (
    shape.kind === "box2d" ||
    shape.kind === "circle" ||
    shape.kind === "capsule2d" ||
    shape.kind === "polygon" ||
    shape.kind === "chain"
  );
}
