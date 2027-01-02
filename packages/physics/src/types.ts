/** Shared physics descriptors. Interface is shaped primarily around Havok. */
import { UNITS_PER_METRE } from "@haptic/core";

export type PhysicsWorldKind = "3d" | "2d";

export type MotionType = "static" | "kinematic" | "dynamic";

export type Vec3 = { x: number; y: number; z: number };

export type Quat = { x: number; y: number; z: number; w: number };

export type PhysicsTransform = {
  position: Vec3;
  rotation: Quat;
};

/** Teleports preserve both velocities unless the caller explicitly resets them. */
export type TeleportOptions = { velocity?: "preserve" | "reset" };

/** Where `PhysicsBackend.placeBodies` puts one kinematic or static body. */
export type BodyPlacement = { bodyId: string; transform: PhysicsTransform };

/** Constraint anchors and frames are local to their respective rigid bodies. */
export type ConstraintBase = {
  id: string;
  bodyAId: string;
  bodyBId: string;
  anchorA: Vec3;
  anchorB: Vec3;
  /** Connected bodies do not collide unless explicitly requested. */
  collideConnected?: boolean;
};

/** World-space velocity at the body's center of mass, with angular velocity in radians/second. */
/** A rectangle in its local X-Y plane, its front toward local -Z; open to every character, or to the controllers in `only`. */
export type CharacterOpening = { position: Vec3; rotation: Quat; halfWidth: number; halfHeight: number; only?: ReadonlySet<string> };

export type BodyVelocity = { linear: Vec3; angular: Vec3; centerOfMass: Vec3 };

export type ConstraintDesc = ConstraintBase & (
  | { kind: "fixed"; frameA?: Quat; frameB?: Quat }
  | {
      kind: "ballSocket";
      frameA?: Quat;
      frameB?: Quat;
      /** Optional 3D angular limits in the joint frames, in radians. */
      angularLimits?: { min: Vec3; max: Vec3 };
    }
  | {
      kind: "hinge";
      axisA: Vec3;
      axisB: Vec3;
      /** Perpendicular directions defining the zero relative angle. */
      referenceAxisA?: Vec3;
      referenceAxisB?: Vec3;
      /** Signed angles in radians about the hinge axis. */
      limits?: { min: number; max: number };
    }
  | { kind: "distance"; /** Exact anchor separation in world units; 3D only. */ distance: number }
);

export type HeightFieldColliderShape = {
  kind: "heightfield";
  numXSamples: number;
  numZSamples: number;
  width: number;
  depth: number;
  /** Z-major heights (`heights[iz * numXSamples + ix]`). */
  heights: Float32Array;
};

export type ColliderShape3D =
  | { kind: "box"; halfExtents: Vec3 }
  | { kind: "sphere"; radius: number }
  | { kind: "capsule"; radius: number; halfHeight: number }
  | { kind: "cylinder"; radius: number; height: number }
  | { kind: "convex"; points: readonly Vec3[] }
  /** Flat xyz `positions` plus triangle-list `indices` (see `CollisionTriangleMesh`). */
  | { kind: "mesh"; positions: Float32Array; indices: Uint16Array | Uint32Array }
  | HeightFieldColliderShape;

export type ColliderShape2D =
  | { kind: "box2d"; halfExtents: { x: number; y: number } }
  | { kind: "circle"; radius: number }
  | { kind: "capsule2d"; radius: number; halfHeight: number }
  | { kind: "polygon"; points: readonly { x: number; y: number }[] }
  | { kind: "chain"; points: readonly { x: number; y: number }[]; loop?: boolean };

/**
 * The inside of solid tiles whose outline is a chain of its own, in 2D: rectangles in the collider's frame, `left, bottom,
 * right, top` each. Traces and overlaps find it, and triggers overlap it; it blocks nothing, has no mass and is not drawn.
 */
export type InsideColliderShape = { kind: "inside"; rects: Float64Array };

export type ColliderShape = ColliderShape3D | ColliderShape2D;

/** What a body's collider can be: a shape, or the inside that the runtime puts beside an outline of solid tiles. */
export type BodyColliderShape = ColliderShape | InsideColliderShape;

/**
 * A 2D Collider's authored Sprite Collision shape: it takes every physics shape of the actor's current Sprite or
 * Sprite Animation frame. Only authored data holds it; physics resolves it into `ColliderShape2D`s and never sees it.
 */
export type SpriteColliderShape = { kind: "sprite" };

/** What a Collider component authors: a physics shape or, in 2D, Sprite Collision. */
export type AuthoredColliderShape = ColliderShape | SpriteColliderShape;

/**
 * A dynamic Rigid Body's axis locks, in world axes: a locked position axis never moves and a locked rotation axis never
 * turns under gravity, forces, impulses or contacts (scripts may still set the pose). 2D uses X, Y and rotation Z.
 */
export type AxisLocks = {
  positionX: boolean;
  positionY: boolean;
  positionZ: boolean;
  rotationX: boolean;
  rotationY: boolean;
  rotationZ: boolean;
};

export const NO_AXIS_LOCKS: Readonly<AxisLocks> = Object.freeze({
  positionX: false, positionY: false, positionZ: false, rotationX: false, rotationY: false, rotationZ: false,
});

/** Whether two sets of axis locks lock the same axes; a missing set locks none. */
export function sameAxisLocks(a: Readonly<AxisLocks> | undefined, b: Readonly<AxisLocks> | undefined): boolean {
  const left = a ?? NO_AXIS_LOCKS, right = b ?? NO_AXIS_LOCKS;
  return left.positionX === right.positionX && left.positionY === right.positionY && left.positionZ === right.positionZ &&
    left.rotationX === right.rotationX && left.rotationY === right.rotationY && left.rotationZ === right.rotationZ;
}

export type RigidBodyDesc = {
  id: string;
  actorId: string;
  motionType: MotionType;
  mass: number;
  linearDamping: number;
  angularDamping: number;
  gravityScale: number;
  /** Dynamic bodies only: collisions and impulses never turn the body, so it stays upright. Default false. */
  lockRotation?: boolean;
  /** Dynamic bodies only: the Rigid Body's Lock Position and Lock Rotation axes. Missing locks none. */
  axisLocks?: Readonly<AxisLocks>;
  transform: PhysicsTransform;
  /**
   * False when no hit or overlap event involving this body's actor can be observed, so a backend that must ask
   * the native engine for contact events may skip them for this body. Default true; see `setContactReporting`.
   */
  reportContacts?: boolean;
};

/** Mid-Play rigid-body knobs (mass, damping, gravity, motion type). */
export type RigidBodyTuning = {
  motionType?: MotionType;
  mass?: number;
  linearDamping?: number;
  angularDamping?: number;
  gravityScale?: number;
  lockRotation?: boolean;
  axisLocks?: Readonly<AxisLocks>;
};

export type ColliderDesc = {
  id: string;
  bodyId: string;
  shape: BodyColliderShape;
  friction: number;
  restitution: number;
  isTrigger: boolean;
  layer: number;
  /** Layers this collider blocks. */
  mask: number;
  /**
   * Layers this collider overlaps without blocking (overlap events only).
   * Kept apart from `mask`; missing is none. A pair takes the weaker of its
   * two responses (`colliderPairResponse`).
   */
  overlapMask?: number;
  /** Local offset from the rigid body origin (component transform position). */
  translation?: Vec3;
  /** Local rotation relative to the rigid body (component transform rotation). */
  rotation?: Quat;
  /**
   * Actor that owns this shape when it is not the body's actor: a collidable
   * static descendant hosted as a child shape of a simulated ancestor's body.
   * Backends that resolve contacts and queries per shape name this actor.
   */
  actorId?: string;
};

/** A body's collider mutation is prepared and published as one transaction. */
export type ColliderChanges = {
  upsert: readonly ColliderDesc[];
  remove: readonly string[];
};

export type LineTraceOptions = {
  /** Exclude every collider owned by these actors before selecting a hit. */
  ignoreActorIds?: readonly string[];
  /**
   * More actors to exclude, as a set a caller keeps across queries (a collision channel's ignore list), so a query
   * neither copies nor re-hashes it. Ignored like `ignoreActorIds` and after them.
   */
  ignoreActorSet?: ReadonlySet<string>;
  /** False excludes sensor/trigger geometry; omitted, every backend hits triggers. */
  includeTriggers?: boolean;
  /** True hits only sensor/trigger geometry, and wins over `includeTriggers: false`. */
  onlyTriggers?: boolean;
  /**
   * A Line Trace that starts inside a collider hits it at once (distance 0, its normal facing back along the trace).
   * True passes through such colliders instead, for the camera's own rays (a camera inside a trigger volume still
   * finds what the cursor points at). 3D backends only; the 2D camera rays do not trace.
   */
  passStartInside?: boolean;
  /**
   * True leaves out the inside of solid tiles, for a query that stands in for a body or a camera: both pass there and
   * meet the outline alone. 2D only.
   */
  outlinesOnly?: boolean;
};

export type HitResult = {
  hit: boolean;
  location: Vec3 | null;
  normal: Vec3 | null;
  distance: number;
  actorId: string | null;
  bodyId: string | null;
};

export type OverlapResult = {
  actorIds: string[];
  bodyIds: string[];
};

export type CharacterControllerDesc = {
  id: string;
  bodyId: string;
  offset: number;
  /** Upright capsule dimensions in world units; height includes both rounded ends. */
  radius?: number;
  height?: number;
  /**
   * The capsule's centre in the body's frame, turned by the body's rotation; the body's origin when left out. A
   * backend that moves the body's own solid collider (Rapier, the software backend) reads that collider's offset.
   */
  center?: Vec3;
  /**
   * The body's collider whose layer and mask a capsule of the controller's own takes (Havok); the actor's first solid one
   * when left out.
   */
  filterColliderId?: string;
  maxSlopeAngle?: number;
  groundSnapDistance?: number;
  /**
   * Free movement (no gravity, such as top-down 2D or flying): every surface slides, whatever Max Slope Angle says,
   * nothing snaps the capsule to ground, and moves never report it grounded.
   */
  free?: boolean;
};

/** A character capsule's defaults when its desc leaves them out: the Movement component's, in world units (cm). */
export const DEFAULT_CHARACTER_RADIUS = 0.4 * UNITS_PER_METRE;
export const DEFAULT_CHARACTER_HEIGHT = 1.8 * UNITS_PER_METRE;
export const DEFAULT_CHARACTER_GROUND_SNAP = 0.1 * UNITS_PER_METRE;

/** Resolved world motion, including support after the collision solve. */
export type CharacterMovementResult = PhysicsTransform & {
  velocity: Vec3;
  grounded: boolean;
  /** How fast the character's own way takes it up a slope. Zero going down and in the air. */
  climb: number;
  /** How fast ground that rises, such as a lift, raises the character. Zero for ground that sinks and in the air. */
  lift: number;
  /** The body it stands on; null in the air, and between steep surfaces that hold it. */
  supportBody: string | null;
  /** Something in its way kept it from going all of `ride` with what carries it. */
  rideHeld: boolean;
};

/** How far the body that a character stands on carries it in this step, before its own move (`PhysicsBackend.moveCharacter`). */
export type CharacterRide = Vec3 & {
  bodyId: string;
  /** How far the step itself takes that body, from where it is now: the character goes as far after its own move. */
  ahead?: Vec3 | null;
};

type PhysicsContactPair = {
  actorAId: string;
  actorBId: string;
  colliderAId?: string;
  colliderBId?: string;
};

/** Blocking hits carry a contact point and the normal from A toward B; overlaps name only the pair, the same at both ends. */
export type PhysicsContactEvent =
  | (PhysicsContactPair & { kind: "hit"; location: Vec3; normal: Vec3 })
  | (PhysicsContactPair & { kind: "overlapBegin" | "overlapEnd" });

export type PhysicsBackendOptions = {
  kind: PhysicsWorldKind;
  gravity: Vec3;
  /** Absolute or worker-resolvable URL for Havok wasm (3d only). */
  havokWasmUrl?: string;
  /**
   * The project's fixed physics step (1 / Physics Rate), default 1/60: Havok's ideal step time until a step of
   * another length (time dilation) announces its own, and the step a discrete character move (dt 0) pushes bodies as.
   */
  fixedStepSeconds?: number;
};
