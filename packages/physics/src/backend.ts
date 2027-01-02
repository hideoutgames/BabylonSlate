import type {
  CharacterControllerDesc,
  CharacterRide,
  CharacterOpening,
  CharacterMovementResult,
  BodyVelocity,
  ConstraintDesc,
  ColliderDesc,
  ColliderChanges,
  HitResult,
  LineTraceOptions,
  OverlapResult,
  PhysicsContactEvent,
  PhysicsTransform,
  TeleportOptions,
  BodyPlacement,
  PhysicsWorldKind,
  RigidBodyDesc,
  RigidBodyTuning,
  Vec3,
} from "./types";
import type { DebugColliderPrimitive } from "./debug-colliders";

/** Reusable radius-specific query. Results/vectors are borrowed until the next sweep. */
export interface SphereSweepQuery {
  /** Distance is sphere-center travel; location is the hit collider's surface. Initial overlaps have distance zero. */
  sweep(sx: number, sy: number, sz: number, ex: number, ey: number, ez: number): HitResult;
  /** Idempotent. Queries return a miss after disposal, including backend shutdown. */
  dispose(): void;
}

/**
 * Transport-agnostic physics port hosted inside the game worker.
 * Sync queries must return on the calling execution pin (same tick).
 */
export interface PhysicsBackend {
  readonly kind: PhysicsWorldKind;
  readonly supportsConstraints: boolean;

  dispose(): void;

  /** A gravity other than the current one wakes every dynamic body it pulls (Gravity Scale not 0); the same one wakes none. */
  setGravity(gravity: Vec3): void;

  createBody(desc: RigidBodyDesc): void;
  destroyBody(bodyId: string): void;
  teleportBody(bodyId: string, transform: PhysicsTransform, options?: TeleportOptions): void;
  /**
   * Puts kinematic and static bodies at a pose, in order, at rest there: what `teleportBody`, then for a kinematic body
   * `setBodyTargetTransform` to the same pose, leaves each at. One that cannot be placed throws once the others are. A
   * backend implements it where doing them together costs less; without it, callers make those two calls.
   */
  placeBodies?(placements: readonly BodyPlacement[]): void;
  /**
   * Optional, for a backend whose bodies lose their contacts, and what stands on them its grip, when `placeBodies` puts
   * them elsewhere. Kinematic bodies stand at a pose for queries and reads only, until `standBack` puts them at the one
   * the step starts from. Anything else that places such a body ends that.
   */
  standAhead?(placements: readonly BodyPlacement[]): void;
  /** Before the step: each body at its pose, those that stood ahead with the contacts they had. */
  standBack?(placements: readonly BodyPlacement[]): void;
  /** Copies `transform`, so per-step callers reuse one pose for every kinematic body. */
  setBodyTargetTransform(bodyId: string, transform: PhysicsTransform): void;
  getBodyTransform(bodyId: string): PhysicsTransform | null;
  /**
   * `getBodyTransform` into a caller-owned `out` for per-step readback: writes all seven pose fields and returns
   * true, or returns false and leaves `out` untouched when there is no such body. No pose object is allocated
   * (Rapier's native translation read still allocates its own vector).
   */
  readBodyTransform(bodyId: string, out: PhysicsTransform): boolean;
  /**
   * Optional. Returns false when the most recent `step()` observed no pose change for this body
   * (e.g. a sleeping or resting dynamic body), allowing `PhysicsReadback` to skip pose readback
   * when no ancestor moved. Backends that omit it are treated as always moved.
   */
  didBodyMoveLastStep?(bodyId: string): boolean;
  /**
   * Optional. How far the body's shapes reach from its origin, however it is turned (0 without any). Kept until they
   * change, so a step may ask for every body it moves. Without it a body counts as near everything.
   */
  bodyReach?(bodyId: string): number;
  getBodyVelocity(bodyId: string): BodyVelocity | null;
  /** Optional zero-allocation linear velocity read (avoids angular/COM WASM reads when only linear velocity is needed). */
  readBodyLinearVelocity?(bodyId: string, out: Vec3): boolean;
  /** Set only the supplied world velocity axes of a dynamic body. */
  setBodyLinearVelocity(bodyId: string, velocity: Partial<Vec3>): void;
  /** Set a dynamic body's world angular velocity in radians/second. 2D uses only Z. */
  setBodyAngularVelocity(bodyId: string, velocity: Vec3): void;
  addImpulse(bodyId: string, impulse: Vec3, strength?: number): void;
  /** World-space impulse at a point, preserving collision-driven linear and angular motion. */
  addImpulseAtPoint(bodyId: string, impulse: Vec3, point: Vec3): void;
  /** Read-only velocity change from a world impulse, including collider inertia. */
  getBodyImpulseResponse?(bodyId: string, impulse: Vec3, point: Vec3): {
    linear: Vec3; angular: Vec3; centerOfMass: Vec3;
  } | null;
  updateBody(bodyId: string, tuning: RigidBodyTuning): void;
  /**
   * Optional. Whether contacts involving this actor's bodies need reporting (every body starts reporting unless its
   * `RigidBodyDesc.reportContacts` is false). A contact between two bodies is reported while either side
   * reports, so muting an actor only silences the pairs whose other side is muted too. Overlap
   * begin/end pairs are unaffected, and a body in an open overlap changes only after it ends. Backends
   * whose contact detection does not depend on native events ignore it.
   */
  setContactReporting?(actorId: string, enabled: boolean): void;

  /** Atomically creates/replaces one constraint, retaining the old one on failure. */
  createConstraint(desc: ConstraintDesc): void;
  destroyConstraint(id: string): void;

  createCollider(desc: ColliderDesc): void;
  applyColliderChanges(bodyId: string, changes: ColliderChanges): void;
  destroyCollider(colliderId: string): void;

  /** Debug draw primitives for `showcollision` (boxes/spheres/circles/polylines). */
  listDebugColliders(): readonly DebugColliderPrimitive[];

  /** Fixed-step simulation. */
  step(dt: number): void;
  /**
   * The world holds no body and no body was created or destroyed since the last step that ran, so a `step`
   * would change nothing and callers skip it. Bodies carry every collider, constraint and character, so none
   * exist either. Queries and `pollContacts` answer the same whether or not the empty steps ran.
   */
  readonly idle: boolean;

  /**
   * Contacts detected since the previous poll (software: current overlap
   * vs the previous poll). Blocking pairs emit `hit` every poll while
   * overlapping; a trigger on either collider emits begin/end overlap only.
   */
  pollContacts(): PhysicsContactEvent[];

  lineTrace(start: Vec3, end: Vec3, options?: LineTraceOptions): HitResult;
  /** Colliders within `radius` of `center`; each body lists each shape owner once. */
  sphereOverlap(center: Vec3, radius: number, options?: LineTraceOptions): OverlapResult;
  /**
   * Linear sweep: the shape keeps `start.rotation` along the path, and a
   * different `end.rotation` throws. Distance is shape travel; a shape that
   * already overlaps a collider at `start` hits with distance zero.
   */
  shapeSweep(
    shape: ColliderDesc["shape"],
    start: PhysicsTransform,
    end: PhysicsTransform,
    options?: LineTraceOptions,
  ): HitResult;
  /** Optional optimized query for repeated sphere casts, excluding triggers. Own until disposed. */
  createSphereSweep?(radius: number): SphereSweepQuery;

  /** A character controller on an existing body: one collide-and-slide solve (`CharacterSolver`) on Havok and Rapier, an AABB slide in software. */
  createCharacterController(desc: CharacterControllerDesc): void;
  destroyCharacterController(id: string): void;
  /**
   * Openings characters walk into (Portals): what stands behind one, seen from its front, blocks no character in front
   * of it, so a Portal on a solid wall is a way through. Replaces the last list. Native 3D only; elsewhere, and for
   * every other body, a wall behind a Portal needs a hole of its own.
   */
  setCharacterOpenings?(openings: readonly CharacterOpening[]): void;
  /**
   * Optional authored start pose repositions the solve without adding motor
   * velocity; the result keeps its rotation. A kinematic body moves to the
   * result through its native target (replacing an earlier target this frame),
   * other bodies by teleport. `dt = 0` still applies the displacement and
   * reports zero velocity.
   *
   * Ground: a move that is not free and has `translation.y <= 0` keeps its
   * whole horizontal displacement over walkable ground (no steeper than
   * `maxSlopeAngle`), up, down and across it. Height follows the surface, and
   * a character that was grounded stays on it over crests and kinks and down
   * drops within `groundSnapDistance`. Walls and steeper slopes block it. It
   * slides down those it falls on, and stands where they hold it: a fall that
   * is blocked is grounded. A positive `translation.y` leaves the ground,
   * unless the ground climbs faster; the edge of a step is no such ground.
   * `climb` is how fast a grounded character's own way takes it up a slope,
   * and `lift` how fast ground that rises raises it; neither is ever negative.
   * A passage exactly as high or as wide as the character lets it through.
   * On the native backends a teleport takes a character off its ground, unless
   * it keeps the position and only turns it.
   *
   * Velocity is the character's own motion over `dt`: a push out of an
   * overlap, or a moving ground's carry, moves it without being speed, and
   * leaving the ground turns no slope into a launch or a drop. Free
   * controllers report their whole motion.
   *
   * `ride` first takes the character along with the body it stands on, as far as nothing else is in the way; that is
   * its lift, and never its velocity. With null the caller looks after what carries it, and nothing does in this move.
   * Left out, a 2D kinematic ground carries it sideways by its own speed.
   */
  moveCharacter(
    id: string,
    translation: Vec3,
    dt: number,
    startPose?: PhysicsTransform,
    ride?: CharacterRide | null,
  ): CharacterMovementResult | null;
  /** The body a character stood on as its last move ended, and the collider of it; null in the air. */
  characterSupport(id: string): { bodyId: string; colliderId: string | null } | null;
  /** The character leaves its ground: its next move does not stay on it, though it goes down, as a jump from a fast sinking lift does. */
  leaveGround(id: string): void;
}
