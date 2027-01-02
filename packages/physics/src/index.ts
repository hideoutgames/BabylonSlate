export type {
  PhysicsBackend,
  SphereSweepQuery,
} from "./backend";
export type {
  PhysicsWorldKind,
  MotionType,
  Vec3,
  Quat,
  PhysicsTransform,
  BodyVelocity,
  TeleportOptions,
  BodyPlacement,
  ConstraintBase,
  ConstraintDesc,
  ColliderShape,
  BodyColliderShape,
  ColliderShape3D,
  ColliderShape2D,
  SpriteColliderShape,
  AuthoredColliderShape,
  HeightFieldColliderShape,
  RigidBodyDesc,
  ColliderDesc,
  ColliderChanges,
  HitResult,
  LineTraceOptions,
  OverlapResult,
  CharacterControllerDesc,
  CharacterRide,
  CharacterOpening,
  CharacterMovementResult,
  PhysicsContactEvent,
  PhysicsBackendOptions,
  RigidBodyTuning,
  AxisLocks,
} from "./types";
export { NO_AXIS_LOCKS, sameAxisLocks } from "./types";
export { ConstraintValueError } from "./constraint-validation";
export type {
  DebugColliderPrimitive,
  DebugColliderShape,
} from "./debug-colliders";
export { SoftwarePhysicsBackend, aabbForShape } from "./software-backend";
export {
  createPhysicsBackend,
  createSoftwarePhysicsBackend,
  loadedBackendModules,
  loadRapier2DBackendFactory,
  preloadPhysicsEngine,
  type CreatePhysicsBackendOptions,
} from "./create-backend";
// Types only, so the engines stay in the chunks `createPhysicsBackend` loads lazily; tests that need the classes
// import the `./havok-backend` and `./rapier-backend` subpaths.
export type { HavokPhysicsBackend } from "./havok-backend";
export type { Rapier2DPhysicsBackend } from "./rapier-backend";
export {
  parseRigidBodyProperties,
  parseAxisLocks,
  parseColliderProperties,
  otherWorldShape,
  parseConstraintProperties,
  type ConstraintProperties,
  type RigidBodyProperties,
  type ColliderProperties,
} from "./component-props";
export {
  bakeColliderLocal,
  ColliderShearError,
  colliderHasVolume,
  isFlatScale,
  assertColliderLocalPose,
  colliderLocalPose,
  foldHeightFieldMirror,
  scaleColliderShape,
  rotateQuatVec,
  quatToPlanarAngle,
  type ColliderLocalTransform,
} from "./collider-bake";
export { colliderCapsule, movementCapsule, type MovementCapsule } from "./movement-capsule";
export {
  physicsActorDiagnostics,
  physicsActorsDiagnostics,
  type PhysicsActorLike,
  type PhysicsDiagnosticsContext,
  type PhysicsPairingWarning,
} from "./pairing";

export { normalizePhysicsPoseInto, prepareColliderShape } from "./collider-validation";
export {
  COLLIDER_AFFECTS_NAVIGATION,
  colliderAffectsNavigation,
  meshAffectsNavigation,
  navActorStaysPut,
  navBodyMotion,
  parseColliderAffectsNavigation,
  type ColliderAffectsNavigation,
} from "./navigation-colliders";
export { RagdollPhysics } from "./ragdoll";
export {
  colliderShapeOutline2D,
  placedShape2DCollider,
  transformOutlines2D,
  type Occluder2DShape,
  type PlacedShape2D,
} from "./occluder-2d";
export { TELEPORT_EPS } from "./character-solver";
