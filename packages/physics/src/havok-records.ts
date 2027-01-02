import type { HavokPhysicsWithBindings, HP_BodyId, HP_ConstraintId, HP_ShapeId, MassProperties } from "@babylonjs/havok";
import type { ColliderDesc, BodyColliderShape, HeightFieldColliderShape, PhysicsTransform, RigidBodyDesc } from "./types";
import { validateColliderShape } from "./collider-validation";
import {
  checked,
  checkedValue,
  IDENTITY_HAVOK_QUAT,
  toHavokLength,
  withFloat32Heap,
  withInt32Heap,
  ZERO_HAVOK_VEC3,
} from "./havok-wasm-memory";

// The direct Havok WASM backend's body and collider records and native shape helpers.

export type BodyRecord = {
  /** Position in the backend's `bodies` map order, assigned at creation: results that list bodies sort by it. */
  order: number;
  desc: RigidBodyDesc;
  hpBodyId: HP_BodyId;
  /** Current world pose, synced on creation, teleport, and post-step body-buffer readback. */
  pose: PhysicsTransform;
  /** Where the running step turns it, kept from the first time on (`HavokPhysicsBackend.turningBodies`). */
  turn: PhysicsTransform | null;
  /** A static body of the same shape that queries meet in its place while it stands ahead (`standAhead`), once it has. */
  standIn: HP_BodyId | null;
  standsAhead: boolean;
  /** Byte offset inside `HP_World_GetBodyBuffer(worldId)`; refreshed whenever added to the world. */
  worldTransformOffset: number;
  /** Whether `hpBodyId` is currently added to the Havok world. */
  inWorld: boolean;
  /** Currently attached native shape (compound container or single collider shape), or null. */
  attachedShape: HP_ShapeId | null;
  /** How far the attached shape reaches from the body's origin (world units); null until asked (`HavokQueries.reach`). */
  reach: number | null;
  /** User mass override properties applied after native shape mass recomputation. */
  massProps: { mass: number; lockRotation: boolean };
  /** The mass properties of the body's mass and shapes, as last set; a body that locks one turn alone has others in between. */
  shapeMass: MassProperties;
  /** Whether the native body is asked for contact events (`RigidBodyDesc.reportContacts`, `setContactReporting`). */
  reporting: boolean;
  colliders: Map<string, ColliderRecord>;
  container: HP_ShapeId | null;
  /** The step that last asked whether the body sleeps, and the answer (`HavokContacts.sleeps`). */
  sleepStep: number;
  sleeping: boolean;
  /** The colliders that native contacts named by a path into the compound (`HavokContacts.hitCollider`), by path. */
  hitPaths: Map<number, ColliderRecord>;
  /** Last stepped 12 matrix floats (cols 0..3 xyz) read from the Havok body buffer, or null before first step/after mutation. */
  lastBufferMatrix: Float32Array | null;
  /** True when the last step observed a pose change (or before the first step / after an explicit mutation). */
  movedLastStep: boolean;
  /** Failed rollback keeps possibly attached native shapes alive until body teardown. */
  uncertainShapes: Set<HP_ShapeId>;
  mutationFailure?: Error;
  /** The constraint holding a dynamic body's axis locks to the world (`createHavokAxisLock`), while any is on. */
  axisLock?: HP_ConstraintId | null;
};

export type ColliderRecord = {
  desc: ColliderDesc;
  shape: HP_ShapeId;
  /** Cached native filter masks written by `applyColliderTuning` so query masking avoids `HP_Shape_GetFilterInfo`. */
  membershipMask: number;
  collideMask: number;
  proxyCollideMask: number;
  /**
   * Overlap proxy: a massless trigger copy of `shape` whose collide mask is the layers this collider overlaps. Havok
   * has no per-pair response, so solids keep `[layer, mask]` (blocking) and the proxy raises the trigger events of
   * Overlap pairs: exactly one shape pair passes the filter for each Overlap pair, and none for a Block pair.
   */
  proxy?: HP_ShapeId;
  /**
   * Position in the backend's `colliders` map order: assigned each time a transaction re-inserts the collider, so the
   * lowest sequence among an owner's colliders is the one a `colliders` scan would reach first.
   */
  seq: number;
};

export function colliderShapes(collider: ColliderRecord): HP_ShapeId[] {
  return collider.proxy ? [collider.shape, collider.proxy] : [collider.shape];
}

/** The collider a native hit or trigger event named on this body; undefined when it names none and the body has several. */
export function shapeCollider(record: BodyRecord, shapeHpId: bigint): ColliderRecord | undefined {
  if (shapeHpId !== 0n) {
    for (const collider of record.colliders.values()) {
      if (collider.shape[0] === shapeHpId || collider.proxy?.[0] === shapeHpId) return collider;
    }
  }
  // Havok reports no child shape for a body with a single collider.
  return record.colliders.size === 1 ? record.colliders.values().next().value : undefined;
}

/** Whether one of the body's colliders overlaps instead of blocking: a trigger, or a solid with an overlap proxy. */
export function canOverlap(record: BodyRecord): boolean {
  for (const collider of record.colliders.values()) if (collider.desc.isTrigger || collider.proxy) return true;
  return false;
}

export function isShape3D(shape: BodyColliderShape): boolean {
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

/** Whether `createHavokShape` makes a triangle mesh of it. */
export function isTriangleShape(shape: BodyColliderShape): boolean {
  return shape.kind === "mesh" || shape.kind === "heightfield";
}

/** Release a native Havok shape handle safely. */
export function releaseHavokShape(
  havok: HavokPhysicsWithBindings,
  shape: HP_ShapeId | null | undefined,
): void {
  if (!shape || shape[0] === 0n) return;
  havok.HP_Shape_Release(shape);
}

/** Write a native shape's `[membershipMask, collideMask]` directly in one WASM call when both are known. */
export function setShapeFilterMasks(
  havok: HavokPhysicsWithBindings,
  shape: HP_ShapeId,
  membershipMask: number,
  collideMask: number,
): void {
  filterMasks[0] = membershipMask >>> 0;
  filterMasks[1] = collideMask >>> 0;
  checked(havok, havok.HP_Shape_SetFilterInfo(shape, filterMasks), "shape filter update");
}

/** What the call above hands Havok, which reads it at once: each query masks and restores the shapes it ignores. */
const filterMasks: [number, number] = [0, 0];

/**
 * Create a native Havok `HP_ShapeId` directly via `HP_Shape_Create*` with no Babylon `Mesh` or `VertexData` wrapper.
 * Havok copies convex/mesh buffers synchronously before WASM scratch memory is freed.
 */
export function createHavokShape(
  havok: HavokPhysicsWithBindings,
  shape: BodyColliderShape,
): HP_ShapeId {
  validateColliderShape(shape);
  switch (shape.kind) {
    case "box":
      return checkedValue(
        havok,
        havok.HP_Shape_CreateBox(
          ZERO_HAVOK_VEC3,
          IDENTITY_HAVOK_QUAT,
          [toHavokLength(shape.halfExtents.x * 2), toHavokLength(shape.halfExtents.y * 2), toHavokLength(shape.halfExtents.z * 2)],
        ),
        "box shape creation",
      );
    case "sphere":
      return checkedValue(
        havok,
        havok.HP_Shape_CreateSphere(ZERO_HAVOK_VEC3, toHavokLength(shape.radius)),
        "sphere shape creation",
      );
    case "capsule":
      return checkedValue(
        havok,
        havok.HP_Shape_CreateCapsule(
          [0, -toHavokLength(shape.halfHeight), 0],
          [0, toHavokLength(shape.halfHeight), 0],
          toHavokLength(shape.radius),
        ),
        "capsule shape creation",
      );
    case "cylinder":
      return checkedValue(
        havok,
        havok.HP_Shape_CreateCylinder(
          [0, -toHavokLength(shape.height / 2), 0],
          [0, toHavokLength(shape.height / 2), 0],
          toHavokLength(shape.radius),
        ),
        "cylinder shape creation",
      );
    case "convex": {
      const flat = new Float32Array(shape.points.length * 3);
      for (let i = 0; i < shape.points.length; i++) {
        const p = shape.points[i]!;
        flat[i * 3] = toHavokLength(p.x);
        flat[i * 3 + 1] = toHavokLength(p.y);
        flat[i * 3 + 2] = toHavokLength(p.z);
      }
      return withFloat32Heap(havok, flat, (ptr) =>
        checkedValue(
          havok,
          havok.HP_Shape_CreateConvexHull(ptr, shape.points.length),
          "convex hull shape creation",
        ),
      );
    }
    case "mesh": {
      const positions = new Float32Array(shape.positions.length);
      for (let i = 0; i < positions.length; i++) positions[i] = toHavokLength(shape.positions[i]!);
      return createHavokMesh(havok, positions, shape.indices);
    }
    case "heightfield":
      return createHavokMesh(havok, ...heightFieldTriangles(shape));
    default:
      throw new Error("Unsupported 3D collider shape");
  }
}

/** A native triangle mesh of `positions`, in metres. */
function createHavokMesh(havok: HavokPhysicsWithBindings, positions: Float32Array, indices: ArrayLike<number>): HP_ShapeId {
  const numVertices = Math.floor(positions.length / 3);
  const numTriangles = Math.floor(indices.length / 3);
  return withFloat32Heap(havok, positions, (vPtr) =>
    withInt32Heap(havok, indices, (tPtr) =>
      checkedValue(havok, havok.HP_Shape_CreateMesh(vPtr, numVertices, tPtr, numTriangles), "mesh shape creation"),
    ),
  );
}

/**
 * A heightfield's triangles: positions in metres, centred on X and Z, each cell split along `(1,0)–(0,1)` and facing up.
 * It is never a native height field (`HP_Shape_CreateHeightField`): once a trigger shape meets one, whichever of the
 * two moves, Havok 1.3.14 does not return from `HP_World_Step`. A mesh takes longer to build, not to step or to query.
 */
function heightFieldTriangles(shape: HeightFieldColliderShape): [positions: Float32Array, indices: Int32Array] {
  const { numXSamples, numZSamples, width, depth, heights } = shape;
  const positions = new Float32Array(numXSamples * numZSamples * 3);
  for (let iz = 0, sample = 0; iz < numZSamples; iz++) {
    const z = toHavokLength(depth * (iz / (numZSamples - 1) - 0.5));
    for (let ix = 0; ix < numXSamples; ix++, sample++) {
      positions[sample * 3] = toHavokLength(width * (ix / (numXSamples - 1) - 0.5));
      positions[sample * 3 + 1] = toHavokLength(heights[sample]!);
      positions[sample * 3 + 2] = z;
    }
  }
  const indices = new Int32Array((numXSamples - 1) * (numZSamples - 1) * 6);
  let i = 0;
  for (let iz = 0; iz < numZSamples - 1; iz++) {
    for (let ix = 0; ix < numXSamples - 1; ix++) {
      const corner = iz * numXSamples + ix;
      const next = corner + numXSamples;
      indices[i++] = corner;
      indices[i++] = next;
      indices[i++] = corner + 1;
      indices[i++] = corner + 1;
      indices[i++] = next;
      indices[i++] = next + 1;
    }
  }
  return [positions, indices];
}
