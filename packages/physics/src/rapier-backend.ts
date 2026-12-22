import type {
  CharacterCollision,
  InteractionGroups,
  ImpulseJoint,
  JointData,
  RevoluteImpulseJoint,
  QueryFilterFlags,
  PhysicsHooks,
} from "@dimforge/rapier2d-deterministic-compat";
import type { PhysicsBackend } from "./backend";
import type {
  CharacterControllerDesc,
  CharacterMovementResult,
  BodyVelocity,
  ConstraintDesc,
  ColliderDesc,
  ColliderChanges,
  HitResult,
  LineTraceOptions,
  OverlapResult,
  PhysicsBackendOptions,
  PhysicsTransform,
  TeleportOptions,
  RigidBodyDesc,
  RigidBodyTuning,
  Vec3,
  PhysicsContactEvent,
} from "./types";
import { DEFAULT_CHARACTER_GROUND_SNAP, sameAxisLocks } from "./types";
import { listDebugCollidersFromRecords } from "./debug-colliders";
import { quatToPlanarAngle } from "./collider-bake";
import { ownIgnoredActors, queryAdmitsEveryShape, queryAdmitsShape, queryIgnoresActor } from "./query-filter";
import { copyColliderDesc, linearSweepPoses, normalizedPhysicsPose } from "./collider-validation";
import { colliderPairResponse } from "./collision-response";
import { UNITS_PER_METRE, type CollisionResponse } from "@haptic/core";
import { copyConstraintDesc } from "./constraint-validation";

type RapierEventQueue = {
  drainCollisionEvents(
    f: (handle1: number, handle2: number, started: boolean) => void,
  ): void;
  free(): void;
};

type RapierApi = {
  init(): Promise<void>;
  EventQueue: new (autoDrain: boolean) => RapierEventQueue;
  ActiveEvents: { COLLISION_EVENTS: number };
  ActiveCollisionTypes: { ALL: number };
  ActiveHooks: { FILTER_CONTACT_PAIRS: number; FILTER_INTERSECTION_PAIRS: number };
  SolverFlags: { EMPTY: number; COMPUTE_IMPULSE: number };
  CoefficientCombineRule: { Min: number; Max: number };
  CharacterCollision: new () => CharacterCollision;
  World: new (gravity: { x: number; y: number }) => {
    gravity: { x: number; y: number };
    /** World units per metre, which scales Rapier's length tolerances and sleep thresholds. */
    lengthUnit: number;
    timestep: number;
    step(eventQueue?: RapierEventQueue, hooks?: PhysicsHooks): void;
    propagateModifiedBodyPositionsToColliders(): void;
    free(): void;
    createRigidBody(desc: unknown): RapierRigidBody;
    removeRigidBody(body: RapierRigidBody): void;
    createImpulseJoint(desc: JointData, bodyA: RapierRigidBody, bodyB: RapierRigidBody, wakeUp: boolean): ImpulseJoint;
    removeImpulseJoint(joint: ImpulseJoint, wakeUp: boolean): void;
    createCollider(desc: unknown, body: RapierRigidBody): RapierCollider;
    removeCollider(collider: RapierCollider, wakeUp: boolean): void;
    createCharacterController(offset: number): RapierCharacterController;
    removeCharacterController(controller: RapierCharacterController): void;
    castRayAndGetNormal(
      ray: unknown,
      maxToi: number,
      solid: boolean,
      filterFlags?: QueryFilterFlags,
      filterGroups?: InteractionGroups,
      filterExcludeCollider?: RapierCollider,
      filterExcludeRigidBody?: RapierRigidBody,
      filterPredicate?: (collider: RapierCollider) => boolean,
    ): { timeOfImpact: number; collider: RapierCollider; normal: { x: number; y: number } } | null;
    intersectionsWithPoint(
      point: { x: number; y: number },
      callback: (collider: RapierCollider) => boolean,
    ): void;
    intersectionsWithShape(
      position: { x: number; y: number },
      rotation: number,
      shape: unknown,
      callback: (collider: RapierCollider) => boolean,
    ): void;
    castShape(
      position: { x: number; y: number },
      rotation: number,
      velocity: { x: number; y: number },
      shape: unknown,
      targetDistance: number,
      maxToi: number,
      stopAtPenetration: boolean,
      filterFlags?: QueryFilterFlags,
      filterGroups?: InteractionGroups,
      filterExcludeCollider?: RapierCollider,
      filterExcludeRigidBody?: RapierRigidBody,
      filterPredicate?: (collider: RapierCollider) => boolean,
    ): {
      collider: RapierCollider;
      time_of_impact: number;
      witness1: { x: number; y: number };
      normal1: { x: number; y: number };
    } | null;
    collidersWithAabbIntersectingAabb(
      center: { x: number; y: number },
      halfExtents: { x: number; y: number },
      callback: (collider: RapierCollider) => boolean,
    ): void;
  };
  RigidBodyDesc: {
    fixed(): RapierBodyDesc;
    kinematicPositionBased(): RapierBodyDesc;
    dynamic(): RapierBodyDesc;
  };
  JointData: typeof JointData;
  RigidBodyType: {
    Fixed: number;
    KinematicPositionBased: number;
    Dynamic: number;
  };
  ColliderDesc: {
    cuboid(hx: number, hy: number): RapierColliderDesc;
    ball(radius: number): RapierColliderDesc;
    capsule(halfHeight: number, radius: number): RapierColliderDesc;
    convexHull(points: Float32Array): RapierColliderDesc | null;
    polyline(points: Float32Array, indices?: Uint32Array): RapierColliderDesc;
  };
  Ray: new (
    origin: { x: number; y: number },
    dir: { x: number; y: number },
  ) => { pointAt(toi: number): { x: number; y: number } };
  // Query shapes are plain descriptors; each query allocates and frees its native shape.
  Ball: new (radius: number) => unknown;
  Cuboid: new (hx: number, hy: number) => unknown;
  Capsule: new (halfHeight: number, radius: number) => unknown;
  ConvexPolygon: new (vertices: Float32Array, skipConvexHullComputation: boolean) => unknown;
  Polyline: new (vertices: Float32Array, indices?: Uint32Array) => unknown;
};

let rapierInitialization: Promise<RapierApi> | null = null;

/** Rapier initializes once per realm; concurrent callers share the one in flight, and a failure is retried by the next. */
function initializedRapier(): Promise<RapierApi> {
  rapierInitialization ??= (async () => {
    const mod = await import("@dimforge/rapier2d-deterministic-compat");
    const RAPIER = (mod.default ?? mod) as unknown as RapierApi;
    await RAPIER.init();
    return RAPIER;
  })().catch((error: unknown) => {
    rapierInitialization = null;
    throw error;
  });
  return rapierInitialization;
}

type RapierBodyDesc = {
  setTranslation(x: number, y: number): RapierBodyDesc;
  setRotation(angle: number): RapierBodyDesc;
  setLinearDamping(v: number): RapierBodyDesc;
  setAngularDamping(v: number): RapierBodyDesc;
  setGravityScale(v: number): RapierBodyDesc;
  setAdditionalMass(v: number): RapierBodyDesc;
  lockRotations(): RapierBodyDesc;
  enabledTranslations(x: boolean, y: boolean): RapierBodyDesc;
};

type RapierColliderDesc = {
  setFriction(v: number): RapierColliderDesc;
  setRestitution(v: number): RapierColliderDesc;
  setFrictionCombineRule(rule: number): RapierColliderDesc;
  setRestitutionCombineRule(rule: number): RapierColliderDesc;
  setSensor(v: boolean): RapierColliderDesc;
  setTranslation(x: number, y: number): RapierColliderDesc;
  setRotation(angle: number): RapierColliderDesc;
  setActiveEvents(events: number): RapierColliderDesc;
  setActiveCollisionTypes(types: number): RapierColliderDesc;
  setActiveHooks(hooks: number): RapierColliderDesc;
  setCollisionGroups(groups: number): RapierColliderDesc;
  setDensity(density: number): RapierColliderDesc;
};

type RapierRigidBody = {
  handle: number;
  translation(): { x: number; y: number };
  linvel(): { x: number; y: number };
  angvel(): number;
  worldCom(): { x: number; y: number };
  setLinvel(velocity: { x: number; y: number }, wakeUp: boolean): void;
  setTranslation(t: { x: number; y: number }, wakeUp: boolean): void;
  rotation(): number;
  setRotation(angle: number, wakeUp: boolean): void;
  setAngvel(velocity: number, wakeUp: boolean): void;
  setBodyType(type: number, wakeUp: boolean): void;
  applyImpulse(impulse: { x: number; y: number }, wakeUp: boolean): void;
  applyImpulseAtPoint(impulse: { x: number; y: number }, point: { x: number; y: number }, wakeUp: boolean): void;
  setNextKinematicTranslation(t: { x: number; y: number }): void;
  setNextKinematicRotation(angle: number): void;
  setGravityScale(scale: number, wakeUp: boolean): void;
  setLinearDamping(damping: number): void;
  setAngularDamping(damping: number): void;
  setAdditionalMass(mass: number, wakeUp: boolean): void;
  lockRotations(locked: boolean, wakeUp: boolean): void;
  setEnabledTranslations(x: boolean, y: boolean, wakeUp: boolean): void;
  recomputeMassPropertiesFromColliders(): void;
  isSleeping(): boolean;
};

type RapierCollider = {
  handle: number;
  parent(): RapierRigidBody | null;
  translation(): { x: number; y: number };
  setSensor(isSensor: boolean): void;
  setFriction(friction: number): void;
  setRestitution(restitution: number): void;
  setActiveHooks(hooks: number): void;
  setCollisionGroups(groups: number): void;
  volume(): number;
  setMass(mass: number): void;
};

type RapierCharacterController = {
  computeColliderMovement(
    collider: RapierCollider,
    desired: { x: number; y: number },
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroups,
    filterPredicate?: (collider: RapierCollider) => boolean,
  ): void;
  computedMovement(): { x: number; y: number };
  computedGrounded(): boolean;
  numComputedCollisions(): number;
  computedCollision(index: number, out?: CharacterCollision): CharacterCollision | null;
  setMaxSlopeClimbAngle(angle: number): void;
  setMinSlopeSlideAngle(angle: number): void;
  enableSnapToGround(distance: number): void;
};

type BodyRecord = {
  desc: RigidBodyDesc;
  body: RapierRigidBody;
  wasSleeping: boolean;
  movedLastStep: boolean;
};

type ColliderRecord = {
  desc: ColliderDesc;
  collider: RapierCollider;
};

type CharacterRecord = {
  desc: CharacterControllerDesc;
  controller: RapierCharacterController;
  /** The least upward normal of ground no steeper than Max Slope Angle. */
  maxSlopeCosine: number;
  /** Whether the last move ended grounded, which lets the next one follow the ground and snap down to it. */
  grounded: boolean;
  /** Height the ground the last move ended on gains per unit of +X; read only while `grounded`. */
  slope: number;
};

/** What a character solve moved the character by, and how much of that the ground's own motion did. */
type CharacterMotion = { x: number; y: number; carriedX: number; carriedY: number; grounded: boolean };

/** Times one move along the ground may meet ground that climbs more and turn up it. */
const MAX_CLIMBS = 4;
/** Extra height over a whole move below which ground does not climb more than the slope already followed. */
const MIN_CLIMB = 1e-4 * UNITS_PER_METRE;
/** Surface normals with less Y than this belong to upright walls. */
const UPRIGHT_NORMAL_Y = 1e-3;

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
 * Rapier 2D backend. Loaded only for scenes that declare `physicsWorld: "2d"`.
 */
/** Rays longer than this (100 m) are cast again from this far before their first hit, for single-precision accuracy. */
const LONG_RAY_LENGTH = 100 * UNITS_PER_METRE;

export class Rapier2DPhysicsBackend implements PhysicsBackend {
  readonly kind = "2d" as const;
  readonly supportsConstraints = true;
  private readonly RAPIER: RapierApi;
  private readonly world: InstanceType<RapierApi["World"]>;
  private readonly bodies = new Map<string, BodyRecord>();
  /** A body was created or destroyed since the last step: removal events and refreshed overlaps settle in a step. */
  private bodiesChanged = false;
  /** Dynamic bodies tracked for sleep transitions so static bodies cost O(0) on step(). */
  private readonly dynamicBodies = new Set<BodyRecord>();
  private readonly colliders = new Map<string, ColliderRecord>();
  private readonly characters = new Map<string, CharacterRecord>();
  /** Reused for every character collision read back from Rapier. */
  private readonly collision: CharacterCollision;
  private readonly constraints = new Map<string, { desc: ConstraintDesc; joint: ImpulseJoint }>();
  private readonly bodyIdByHandle = new Map<number, string>();
  private readonly colliderIdByHandle = new Map<number, string>();
  private readonly eventQueue: RapierEventQueue;
  private readonly collisionHooks: PhysicsHooks;
  private readonly pendingContacts: PhysicsContactEvent[] = [];
  /** Open blocking pairs and trigger overlaps by contact key; the pair is parsed once, when it opens (null if an id is empty). */
  private readonly blockingPairs = new Map<string, ContactPair | null>();
  private readonly triggerPairs = new Map<string, ContactPair | null>();
  /** Open overlaps of replaced colliders, which the next step must re-confirm. */
  private readonly refreshingTriggerKeys = new Set<string>();
  /** Per-actor contact reporting flag (`setContactReporting`); absent defaults to true. */
  private readonly reportingByActor = new Map<string, boolean>();
  /** Live colliders requiring JS narrowphase hooks (layers using bits 16..31 or non-zero `overlapMask`). */
  private customHookColliders = 0;
  private disposed = false;
  private queriesDirty = false;

  private constructor(RAPIER: RapierApi, gravity: Vec3) {
    this.RAPIER = RAPIER;
    this.collision = new RAPIER.CharacterCollision();
    this.world = new RAPIER.World({ x: gravity.x, y: gravity.y });
    // Rapier's tolerances assume metres; every Haptic world measures in centimetres (a Scene Layer's in design pixels).
    this.world.lengthUnit = UNITS_PER_METRE;
    this.eventQueue = new RAPIER.EventQueue(true);
    // Rapier interaction groups only contain 16 membership bits; authored
    // Haptic masks have 32. Hooks retain all bits for contacts and sensors.
    // An Overlap pair keeps its contact (and its events) with the solver off.
    this.collisionHooks = {
      filterContactPair: (a, b) => {
        const response = this.pairResponse(a, b);
        return response === "block" ? RAPIER.SolverFlags.COMPUTE_IMPULSE
          : response === "overlap" ? RAPIER.SolverFlags.EMPTY : null;
      },
      filterIntersectionPair: (a, b) => this.pairResponse(a, b) !== "ignore",
    };
  }

  static async create(
    options: PhysicsBackendOptions,
  ): Promise<Rapier2DPhysicsBackend> {
    return (await Rapier2DPhysicsBackend.createFactory())(options.gravity);
  }

  /** Load and initialize Rapier, which `createFactory` reuses once initialized. */
  static async preload(): Promise<void> {
    await initializedRapier();
  }

  /** Initialize Rapier once; the factory then creates independent worlds synchronously. */
  static async createFactory(): Promise<(gravity: Vec3) => Rapier2DPhysicsBackend> {
    const RAPIER = await initializedRapier();
    return (gravity) => new Rapier2DPhysicsBackend(RAPIER, gravity);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.characters.clear();
    this.constraints.clear();
    this.colliders.clear();
    this.bodies.clear();
    this.dynamicBodies.clear();
    this.colliderIdByHandle.clear();
    this.blockingPairs.clear();
    this.triggerPairs.clear();
    this.refreshingTriggerKeys.clear();
    this.pendingContacts.length = 0;
    this.eventQueue.free();
    this.world.free();
  }

  setGravity(gravity: Vec3): void {
    this.world.gravity = { x: gravity.x, y: gravity.y };
  }

  createBody(desc: RigidBodyDesc): void {
    desc = { ...desc, transform: normalizedPhysicsPose(desc.transform) };
    this.bodiesChanged = true;
    if (desc.reportContacts !== undefined) this.reportingByActor.set(desc.actorId, desc.reportContacts);
    const R = this.RAPIER;
    let bodyDesc;
    switch (desc.motionType) {
      case "static":
        bodyDesc = R.RigidBodyDesc.fixed();
        break;
      case "kinematic":
        bodyDesc = R.RigidBodyDesc.kinematicPositionBased();
        break;
      default:
        // Same floor as distributeMass (and Havok): a zero or negative mass makes
        // Rapier integrate NaN and the body disappears. Colliders take it over.
        bodyDesc = R.RigidBodyDesc.dynamic().setAdditionalMass(
          Math.max(desc.mass, 1e-6),
        );
        break;
    }
    bodyDesc
      .setTranslation(desc.transform.position.x, desc.transform.position.y)
      .setRotation(quatToPlanarAngle(desc.transform.rotation))
      .setLinearDamping(desc.linearDamping)
      .setAngularDamping(desc.angularDamping)
      .setGravityScale(desc.gravityScale);
    if (desc.lockRotation || desc.axisLocks?.rotationZ) bodyDesc.lockRotations();
    // A plane's own axes: Lock Position X and Y, and Lock Rotation (Z).
    if (desc.axisLocks?.positionX || desc.axisLocks?.positionY)
      bodyDesc.enabledTranslations(!desc.axisLocks.positionX, !desc.axisLocks.positionY);
    const body = this.world.createRigidBody(bodyDesc);
    const record: BodyRecord = {
      desc: { ...desc },
      body,
      wasSleeping: false,
      movedLastStep: desc.motionType !== "static",
    };
    this.bodies.set(desc.id, record);
    if (desc.motionType === "dynamic") this.dynamicBodies.add(record);
    this.bodyIdByHandle.set(body.handle, desc.id);
    this.queriesDirty = true;
  }

  destroyBody(bodyId: string): void {
    const record = this.bodies.get(bodyId);
    if (!record) return;
    this.bodiesChanged = true;
    for (const [id, constraint] of this.constraints) {
      if (constraint.desc.bodyAId === bodyId || constraint.desc.bodyBId === bodyId) this.destroyConstraint(id);
    }
    for (const [id, collider] of [...this.colliders]) {
      if (collider.desc.bodyId === bodyId) this.removeCollider(id, false);
    }
    for (const [id, character] of [...this.characters]) {
      if (character.desc.bodyId === bodyId) this.destroyCharacterController(id);
    }
    this.bodyIdByHandle.delete(record.body.handle);
    this.world.removeRigidBody(record.body);
    this.bodies.delete(bodyId);
    this.dynamicBodies.delete(record);
    this.queriesDirty = true;
  }

  createConstraint(input: ConstraintDesc): void {
    if (this.disposed) throw new Error("Physics backend is disposed");
    const desc = copyConstraintDesc(input, this.kind);
    const a = this.bodies.get(desc.bodyAId);
    const b = this.bodies.get(desc.bodyBId);
    if (!a || !b) throw new Error("Constraint bodies must exist in the same physics world");
    const joints = this.RAPIER.JointData;
    const params = desc.kind === "fixed"
      ? joints.fixed(desc.anchorA, quatToPlanarAngle(desc.frameA!), desc.anchorB, quatToPlanarAngle(desc.frameB!))
      : joints.revolute(desc.anchorA, desc.anchorB);
    let limits: [number, number] | undefined;
    if (desc.kind === "hinge" && desc.limits) {
      const refA = desc.referenceAxisA!;
      const refB = desc.referenceAxisB!;
      const offset = Math.atan2(refB.y, refB.x) - Math.atan2(refA.y, refA.x);
      limits = desc.axisA.z > 0
        ? [desc.limits.min - offset, desc.limits.max - offset]
        : [-desc.limits.max - offset, -desc.limits.min - offset];
    }
    let joint: ImpulseJoint | undefined;
    try {
      joint = this.world.createImpulseJoint(params, a.body, b.body, true);
      // Rapier's revolute descriptor ignores limits; set them on the native joint.
      if (limits) (joint as RevoluteImpulseJoint).setLimits(limits[0], limits[1]);
      joint.setContactsEnabled(desc.collideConnected ?? false);
      const previous = this.constraints.get(desc.id);
      if (previous) this.world.removeImpulseJoint(previous.joint, true);
      this.constraints.set(desc.id, { desc, joint });
      this.markBodyAwake(a);
      this.markBodyAwake(b);
    } catch (error) {
      if (joint?.isValid()) this.world.removeImpulseJoint(joint, true);
      throw error;
    }
  }

  destroyConstraint(id: string): void {
    const record = this.constraints.get(id);
    if (!record) return;
    this.world.removeImpulseJoint(record.joint, true);
    this.constraints.delete(id);
    const a = this.bodies.get(record.desc.bodyAId);
    const b = this.bodies.get(record.desc.bodyBId);
    if (a) this.markBodyAwake(a);
    if (b) this.markBodyAwake(b);
  }

  teleportBody(
    bodyId: string,
    transform: PhysicsTransform,
    options: TeleportOptions = {},
  ): void {
    const record = this.bodies.get(bodyId);
    if (!record) return;
    transform = normalizedPhysicsPose(transform);
    record.body.setTranslation(
      { x: transform.position.x, y: transform.position.y },
      true,
    );
    record.desc.transform = {
      position: { ...transform.position, z: 0 },
      rotation: { ...transform.rotation },
    };
    record.body.setRotation(quatToPlanarAngle(transform.rotation), true);
    this.queriesDirty = true;
    for (const character of this.characters.values()) if (character.desc.bodyId === bodyId) character.grounded = false;
    if (options.velocity === "reset") {
      record.body.setLinvel({ x: 0, y: 0 }, true);
      record.body.setAngvel(0, true);
    }
    this.markBodyAwake(record);
  }

  setBodyTargetTransform(bodyId: string, transform: PhysicsTransform): void {
    const record = this.bodies.get(bodyId);
    if (!record) return;
    if (record.desc.motionType !== "kinematic")
      throw new Error("Only kinematic bodies accept motion targets");
    const pose = normalizedPhysicsPose(transform);
    record.body.setNextKinematicTranslation(pose.position);
    record.body.setNextKinematicRotation(quatToPlanarAngle(pose.rotation));
    this.markBodyAwake(record);
  }

  getBodyTransform(bodyId: string): PhysicsTransform | null {
    const out = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
    return this.readBodyTransform(bodyId, out) ? out : null;
  }

  readBodyTransform(bodyId: string, out: PhysicsTransform): boolean {
    const record = this.bodies.get(bodyId);
    if (!record) return false;
    const t = record.body.translation();
    const angle = record.body.rotation();
    out.position.x = t.x;
    out.position.y = t.y;
    out.position.z = 0;
    out.rotation.x = 0;
    out.rotation.y = 0;
    out.rotation.z = Math.sin(angle / 2);
    out.rotation.w = Math.cos(angle / 2);
    return true;
  }

  didBodyMoveLastStep(bodyId: string): boolean {
    const record = this.bodies.get(bodyId);
    return record !== undefined && record.desc.motionType !== "static" && record.movedLastStep;
  }

  private markBodyAwake(record: BodyRecord): void {
    record.wasSleeping = false;
    record.movedLastStep = record.desc.motionType !== "static";
  }

  private setBodyMotionType(
    bodyId: string,
    motionType: RigidBodyDesc["motionType"],
  ): void {
    const record = this.bodies.get(bodyId);
    if (!record) return;
    record.desc.motionType = motionType;
    const R = this.RAPIER;
    switch (motionType) {
      case "static":
        this.dynamicBodies.delete(record);
        record.body.setBodyType(R.RigidBodyType.Fixed, true);
        break;
      case "kinematic":
        this.dynamicBodies.delete(record);
        record.body.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
        break;
      default:
        this.dynamicBodies.add(record);
        record.body.setBodyType(R.RigidBodyType.Dynamic, true);
        break;
    }
    this.markBodyAwake(record);
  }

  setBodyLinearVelocity(bodyId: string, velocity: Partial<Vec3>): void {
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return;
    const current = record.body.linvel();
    const next = { x: current.x, y: current.y };
    for (const axis of ["x", "y"] as const) {
      const value = velocity[axis];
      if (typeof value === "number" && Number.isFinite(value))
        next[axis] = value;
    }
    record.body.setLinvel(next, true);
    this.markBodyAwake(record);
  }

  readBodyLinearVelocity(bodyId: string, out: Vec3): boolean {
    const record = this.bodies.get(bodyId);
    if (!record) return false;
    const linear = record.body.linvel();
    out.x = linear.x;
    out.y = linear.y;
    out.z = 0;
    return true;
  }

  getBodyVelocity(bodyId: string): BodyVelocity | null {
    const record = this.bodies.get(bodyId);
    if (!record) return null;
    const linear = record.body.linvel();
    const center = record.body.worldCom();
    return { linear: { x: linear.x, y: linear.y, z: 0 },
      angular: { x: 0, y: 0, z: record.body.angvel() }, centerOfMass: { x: center.x, y: center.y, z: 0 } };
  }

  setBodyAngularVelocity(bodyId: string, velocity: Vec3): void {
    if (![velocity.x, velocity.y, velocity.z].every(Number.isFinite))
      throw new Error("Angular velocity must be finite");
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return;
    record.body.setAngvel(velocity.z, true);
    this.markBodyAwake(record);
  }

  addImpulse(bodyId: string, impulse: Vec3, strength = 1): void {
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return;
    record.body.applyImpulse(
      { x: impulse.x * strength, y: impulse.y * strength },
      true,
    );
    this.markBodyAwake(record);
  }

  addImpulseAtPoint(bodyId: string, impulse: Vec3, point: Vec3): void {
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return;
    if (![impulse.x, impulse.y, point.x, point.y].every(Number.isFinite)) return;
    record.body.applyImpulseAtPoint({ x: impulse.x, y: impulse.y }, { x: point.x, y: point.y }, true);
    this.markBodyAwake(record);
  }

  updateBody(bodyId: string, tuning: RigidBodyTuning): void {
    const record = this.bodies.get(bodyId);
    if (!record) return;
    if (tuning.motionType) {
      record.desc.motionType = tuning.motionType;
      this.setBodyMotionType(bodyId, tuning.motionType);
    }
    if (typeof tuning.lockRotation === "boolean" || (tuning.axisLocks && !sameAxisLocks(tuning.axisLocks, record.desc.axisLocks))) {
      if (typeof tuning.lockRotation === "boolean") record.desc.lockRotation = tuning.lockRotation;
      if (tuning.axisLocks) record.desc.axisLocks = tuning.axisLocks;
      const locks = record.desc.axisLocks;
      record.body.lockRotations(record.desc.lockRotation === true || locks?.rotationZ === true, true);
      record.body.setEnabledTranslations(locks?.positionX !== true, locks?.positionY !== true, true);
    }
    if (typeof tuning.mass === "number" && Number.isFinite(tuning.mass)) {
      record.desc.mass = tuning.mass;
      this.distributeMass(record);
    }
    if (
      typeof tuning.linearDamping === "number" &&
      Number.isFinite(tuning.linearDamping)
    ) {
      record.desc.linearDamping = tuning.linearDamping;
      record.body.setLinearDamping(tuning.linearDamping);
    }
    if (
      typeof tuning.angularDamping === "number" &&
      Number.isFinite(tuning.angularDamping)
    ) {
      record.desc.angularDamping = tuning.angularDamping;
      record.body.setAngularDamping(tuning.angularDamping);
    }
    if (
      typeof tuning.gravityScale === "number" &&
      Number.isFinite(tuning.gravityScale)
    ) {
      record.desc.gravityScale = tuning.gravityScale;
      record.body.setGravityScale(tuning.gravityScale, true);
    }
    this.markBodyAwake(record);
  }

  setContactReporting(actorId: string, enabled: boolean): void {
    this.reportingByActor.set(actorId, enabled);
  }

  private isActorReporting(actorId: string): boolean {
    return this.reportingByActor.get(actorId) ?? true;
  }

  private needsCustomHooks(desc: ColliderDesc): boolean {
    return (desc.layer >>> 16) !== 0 || (desc.overlapMask ?? 0) !== 0;
  }

  private nativeCollisionGroups(desc: ColliderDesc): number {
    const membership = desc.layer & 0xffff;
    const filter = (desc.isTrigger ? (desc.mask | (desc.overlapMask ?? 0)) : desc.mask) & 0xffff;
    return ((membership << 16) | filter) >>> 0;
  }

  private syncColliderHooks(): void {
    const custom = this.customHookColliders > 0;
    const hooks = custom
      ? (this.RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS | this.RAPIER.ActiveHooks.FILTER_INTERSECTION_PAIRS)
      : 0;
    for (const record of this.colliders.values()) {
      record.collider.setCollisionGroups(custom ? 0xffffffff : this.nativeCollisionGroups(record.desc));
      record.collider.setActiveHooks(hooks);
    }
  }

  createCollider(desc: ColliderDesc): void {
    this.applyColliderChanges(desc.bodyId, { upsert: [desc], remove: [] });
  }

  applyColliderChanges(bodyId: string, changes: ColliderChanges): void {
    const body = this.bodies.get(bodyId);
    if (!body) return;
    if (
      new Set(changes.upsert.map((desc) => desc.id)).size !==
      changes.upsert.length
    )
      throw new Error("Duplicate collider upsert identity");
    const removed = new Set(changes.remove);
    // A replacement that keeps its ID and contact policy (a new pose or shape)
    // keeps its overlaps open until the next step re-confirms or ends them.
    const refreshed = new Set<string>();
    const prepared = changes.upsert.map(copyColliderDesc).map((desc) => {
      const existing = this.colliders.get(desc.id);
      if (desc.bodyId !== bodyId || (existing && existing.desc.bodyId !== bodyId))
        throw new Error("Collider transaction crosses body ownership");
      if (existing && !removed.has(desc.id) && sameContactPolicy(existing.desc, desc))
        refreshed.add(desc.id);
      const colliderDesc = this.toColliderDesc(desc);
      if (!colliderDesc) throw new Error("Unsupported planar collider shape");
      const custom = this.customHookColliders > 0 || this.needsCustomHooks(desc);
      colliderDesc
        .setFriction(desc.friction)
        .setRestitution(desc.restitution)
        // Two colliders touch with the smaller Friction and the larger Restitution, as on Havok.
        .setFrictionCombineRule(this.RAPIER.CoefficientCombineRule.Min)
        .setRestitutionCombineRule(this.RAPIER.CoefficientCombineRule.Max)
        .setSensor(desc.isTrigger)
        .setCollisionGroups(custom ? 0xffffffff : this.nativeCollisionGroups(desc))
        .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS)
        .setActiveHooks(
          custom
            ? (this.RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS | this.RAPIER.ActiveHooks.FILTER_INTERSECTION_PAIRS)
            : 0,
        )
        .setActiveCollisionTypes(this.RAPIER.ActiveCollisionTypes.ALL);
      colliderDesc
        .setTranslation(desc.translation!.x, desc.translation!.y)
        .setRotation(quatToPlanarAngle(desc.rotation!));
      // Hosted child shapes are massless: the host keeps the mass and center
      // of mass that its authored mass and its own colliders give it.
      if (desc.actorId !== undefined && desc.actorId !== body.desc.actorId)
        colliderDesc.setDensity(0);
      return { desc, colliderDesc };
    });
    const provisional: ColliderRecord[] = [];
    try {
      for (const { desc, colliderDesc } of prepared) {
        provisional.push({
          desc,
          collider: this.world.createCollider(colliderDesc, body.body),
        });
      }
    } catch (error) {
      for (const record of provisional)
        this.world.removeCollider(record.collider, false);
      throw error;
    }
    const hadCustomHooks = this.customHookColliders > 0;
    for (const id of new Set([
      ...changes.remove,
      ...prepared.map(({ desc }) => desc.id),
    ])) {
      if (this.colliders.get(id)?.desc.bodyId === bodyId)
        this.removeCollider(id, refreshed.has(id));
    }
    for (const record of provisional) {
      this.colliders.set(record.desc.id, record);
      this.colliderIdByHandle.set(record.collider.handle, record.desc.id);
      if (this.needsCustomHooks(record.desc)) this.customHookColliders++;
    }
    if (hadCustomHooks !== (this.customHookColliders > 0)) this.syncColliderHooks();
    this.distributeMass(body);
    this.markBodyAwake(body);
    this.queriesDirty = true;
  }

  /**
   * The authored mass replaces the colliders' default density: the body's own
   * colliders share it in proportion to their areas, so their geometry still
   * gives the center of mass and inertia. Hosted child shapes stay massless. A
   * body without own area (no colliders, or only chains) carries it as
   * additional mass.
   */
  private distributeMass(record: BodyRecord): void {
    const mass = Math.max(record.desc.mass, 1e-6);
    const own: RapierCollider[] = [];
    let area = 0;
    for (const collider of this.colliders.values()) {
      if (collider.desc.bodyId !== record.desc.id ||
        (collider.desc.actorId ?? record.desc.actorId) !== record.desc.actorId) continue;
      own.push(collider.collider);
      area += collider.collider.volume();
    }
    for (const collider of own)
      collider.setMass(area > 0 ? (mass * collider.volume()) / area : 0);
    record.body.setAdditionalMass(area > 0 ? 0 : mass, true);
    // Impulses before the next step already see the new mass.
    record.body.recomputeMassPropertiesFromColliders();
  }

  destroyCollider(colliderId: string): void {
    const body = this.bodies.get(this.colliders.get(colliderId)?.desc.bodyId ?? "");
    const hadCustomHooks = this.customHookColliders > 0;
    this.removeCollider(colliderId, false);
    if (hadCustomHooks && this.customHookColliders === 0) this.syncColliderHooks();
    // The remaining colliders take over the authored mass.
    if (body) {
      this.distributeMass(body);
      this.markBodyAwake(body);
    }
  }

  private removeCollider(colliderId: string, refresh: boolean): void {
    const record = this.colliders.get(colliderId);
    if (!record) return;
    if (refresh) this.refreshColliderContacts(colliderId);
    else this.retireColliderContacts(colliderId);
    if (this.needsCustomHooks(record.desc)) this.customHookColliders--;
    this.colliderIdByHandle.delete(record.collider.handle);
    this.world.removeCollider(record.collider, true);
    this.colliders.delete(colliderId);
    this.queriesDirty = true;
  }

  listDebugColliders() {
    return listDebugCollidersFromRecords(this.colliders.values(), (bodyId) =>
      this.getBodyTransform(bodyId),
    );
  }

  pollContacts(): PhysicsContactEvent[] {
    const events = [...this.pendingContacts];
    this.pendingContacts.length = 0;
    for (const pair of this.blockingPairs.values()) {
      if (!pair) continue;
      if (!this.isActorReporting(pair.actorAId) && !this.isActorReporting(pair.actorBId)) continue;
      const a = this.colliderTranslation(pair.colliderAId);
      const b = this.colliderTranslation(pair.colliderBId);
      events.push({
        kind: "hit",
        ...pair,
        location: contactLocation(a, b),
        normal: contactNormal(a, b),
      });
    }
    return events;
  }

  get idle(): boolean {
    return this.bodies.size === 0 && !this.bodiesChanged;
  }

  step(dt: number): void {
    this.world.timestep = dt;
    if (this.customHookColliders > 0) this.world.step(this.eventQueue, this.collisionHooks);
    else this.world.step(this.eventQueue);
    this.queriesDirty = false;
    for (const record of this.dynamicBodies) {
      const sleeping = record.body.isSleeping();
      if (sleeping && record.wasSleeping) {
        record.movedLastStep = false;
      } else {
        record.movedLastStep = true;
        record.wasSleeping = sleeping;
      }
    }
    this.drainCollisionEvents();
    // A replaced collider's overlap that this step did not start again ended.
    for (const key of this.refreshingTriggerKeys) {
      const pair = this.triggerPairs.get(key);
      if (!pair) continue;
      this.triggerPairs.delete(key);
      this.pendingContacts.push({ kind: "overlapEnd", ...pair });
    }
    this.refreshingTriggerKeys.clear();
    this.bodiesChanged = false;
  }

  lineTrace(start: Vec3, end: Vec3, options?: LineTraceOptions): HitResult {
    this.flushSceneQueries();
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-8) return miss();
    const ux = dx / len, uy = dy / len;
    const filter = this.queryFilter(options);
    const cast = (from: number, length: number) => this.world.castRayAndGetNormal(
      new this.RAPIER.Ray({ x: start.x + ux * from, y: start.y + uy * from }, { x: ux, y: uy }),
      length,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      filter,
    );
    let hit = cast(0, len);
    let offset = 0;
    if (hit && len > LONG_RAY_LENGTH) {
      // Rapier solves in single precision from the ray's origin, so far from a shape it can miss its surface (a hit
      // at its centre, with no normal): cast again from just before the hit it found.
      offset = Math.max(0, hit.timeOfImpact - LONG_RAY_LENGTH);
      const refined = offset > 0 ? cast(offset, Math.min(len - offset, 2 * LONG_RAY_LENGTH)) : null;
      if (refined) hit = refined;
      else offset = 0;
    }
    if (!hit) return miss();
    const bodyId = this.bodyIdByHandle.get(hit.collider.parent()?.handle ?? -1);
    const actorId = this.colliderActorId(hit.collider);
    // A trace that starts inside the collider hits it at its start, facing back along the trace; Rapier's own normal
    // there is undefined (NaN from the shape's centre).
    const distance = offset + hit.timeOfImpact;
    const inside = !(distance > 0);
    const at = inside ? 0 : distance;
    const finite = Number.isFinite(hit.normal.x) && Number.isFinite(hit.normal.y) && (hit.normal.x !== 0 || hit.normal.y !== 0);
    return {
      hit: true,
      location: { x: start.x + ux * at, y: start.y + uy * at, z: 0 },
      normal: inside || !finite ? { x: -ux, y: -uy, z: 0 } : { x: hit.normal.x, y: hit.normal.y, z: 0 },
      distance: at,
      actorId,
      bodyId: bodyId ?? null,
    };
  }

  sphereOverlap(center: Vec3, radius: number, options?: LineTraceOptions): OverlapResult {
    this.flushSceneQueries();
    const allowed = this.queryFilter(options);
    const actorIds: string[] = [];
    const bodyIds: string[] = [];
    const reported = new Set<string>();
    const collect = (collider: RapierCollider) => {
      if (!this.colliderIdByHandle.has(collider.handle) || (allowed && !allowed(collider))) return true;
      const actorId = this.colliderActorId(collider);
      const bodyId = this.bodyIdByHandle.get(collider.parent()?.handle ?? -1);
      if (actorId === null || !bodyId || !this.bodies.has(bodyId)) return true;
      // A host body reports each shape owner once, including hosted children.
      const key = `${bodyId}\t${actorId}`;
      if (!reported.has(key)) {
        reported.add(key);
        bodyIds.push(bodyId);
        actorIds.push(actorId);
      }
      return true;
    };
    const point = { x: center.x, y: center.y };
    // The ball query already includes every collider that contains the center.
    if (radius > 0)
      this.world.intersectionsWithShape(point, 0, new this.RAPIER.Ball(radius), collect);
    else this.world.intersectionsWithPoint(point, collect);
    return { actorIds, bodyIds };
  }

  shapeSweep(
    shape: ColliderDesc["shape"],
    start: PhysicsTransform,
    end: PhysicsTransform,
    options?: LineTraceOptions,
  ): HitResult {
    const sweep = linearSweepPoses(start, end);
    if (!sweep) return miss();
    this.flushSceneQueries();
    const query = this.queryShape(shape);
    if (!query) return miss();
    const from = sweep.start.position;
    const velocity = { x: sweep.end.x - from.x, y: sweep.end.y - from.y };
    // Rapier finds nothing for a cast that does not move, so a sweep in place casts a hair along X: it still
    // reports each shape it starts inside, at distance zero.
    const still = Math.hypot(velocity.x, velocity.y) < 1e-9;
    // Travel is velocity × time of impact; an initial overlap stops at zero.
    const hit = this.world.castShape(
      { x: from.x, y: from.y },
      quatToPlanarAngle(sweep.start.rotation),
      still ? { x: 1e-6, y: 0 } : velocity,
      query,
      0,
      1,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      this.queryFilter(options),
    );
    if (!hit) return miss();
    const bodyId = this.bodyIdByHandle.get(hit.collider.parent()?.handle ?? -1);
    return {
      hit: true,
      location: { x: hit.witness1.x, y: hit.witness1.y, z: 0 },
      normal: { x: hit.normal1.x, y: hit.normal1.y, z: 0 },
      distance: Math.hypot(velocity.x, velocity.y) * hit.time_of_impact,
      actorId: this.colliderActorId(hit.collider),
      bodyId: bodyId ?? null,
    };
  }

  /**
   * Collider predicate for `ignoreActorIds`, `ignoreActorSet`, `includeTriggers: false` and `onlyTriggers`; undefined
   * when none applies.
   */
  private queryFilter(options?: LineTraceOptions): ((collider: RapierCollider) => boolean) | undefined {
    const ignored = ownIgnoredActors(options);
    if (!ignored && !options?.ignoreActorSet?.size && queryAdmitsEveryShape(options)) return undefined;
    return (collider) => {
      const actorId = this.colliderActorId(collider);
      const desc = this.colliders.get(this.colliderIdByHandle.get(collider.handle) ?? "")?.desc;
      return (actorId === null || !queryIgnoresActor(ignored, options, actorId)) && queryAdmitsShape(desc?.isTrigger === true, options);
    };
  }

  createCharacterController(desc: CharacterControllerDesc): void {
    if (this.characters.has(desc.id)) this.destroyCharacterController(desc.id);
    const controller = this.world.createCharacterController(desc.offset);
    const angle = (desc.maxSlopeAngle ?? 50) * Math.PI / 180;
    // Free movement has no floor: no slope is too steep to climb and none is too shallow to slide along, so every
    // surface slides (a top-down character slides along a wall in Y as in X).
    controller.setMaxSlopeClimbAngle(desc.free ? Math.PI : angle);
    controller.setMinSlopeSlideAngle(desc.free ? 0 : angle);
    const snap = desc.free ? 0 : desc.groundSnapDistance ?? DEFAULT_CHARACTER_GROUND_SNAP;
    if (snap > 0) controller.enableSnapToGround(snap);
    this.characters.set(desc.id, { desc: { ...desc }, controller, maxSlopeCosine: Math.cos(angle), grounded: false, slope: 0 });
  }

  destroyCharacterController(id: string): void {
    const record = this.characters.get(id);
    if (!record) return;
    this.world.removeCharacterController(record.controller);
    this.characters.delete(id);
  }

  moveCharacter(
    id: string,
    translation: Vec3,
    dt: number,
    startPose?: PhysicsTransform,
  ): CharacterMovementResult | null {
    if (!Number.isFinite(dt) || dt < 0) return null;
    // Collision resolution takes a displacement, including events outside a tick.
    const inverseDt = dt > 0 ? 1 / dt : 0;
    this.flushSceneQueries();
    const character = this.characters.get(id);
    if (!character) return null;
    const bodyRecord = this.bodies.get(character.desc.bodyId);
    if (!bodyRecord) return null;
    // The controller's own shape, never a child shape that the body hosts.
    let collider: ColliderRecord | undefined;
    for (const c of this.colliders.values()) {
      if (c.desc.bodyId === bodyRecord.desc.id && !c.desc.isTrigger &&
        (c.desc.actorId ?? bodyRecord.desc.actorId) === bodyRecord.desc.actorId) {
        collider = c;
        break;
      }
    }
    if (!collider) return null;
    const current = bodyRecord.body.translation();
    const currentRotation = bodyRecord.body.rotation();
    const start = startPose ? normalizedPhysicsPose(startPose) : undefined;
    const position = start?.position ?? current;
    const rotation = start ? quatToPlanarAngle(start.rotation) : currentRotation;
    const reposition = position.x !== current.x || position.y !== current.y || rotation !== currentRotation;
    const solve = (x: number, y: number) => {
      character.controller.computeColliderMovement(collider.collider, { x, y }, undefined, undefined, (candidate) => {
        const candidateId = this.colliderIdByHandle.get(candidate.handle);
        const other = candidateId ? this.colliders.get(candidateId)?.desc : undefined;
        return !!other && other.bodyId !== bodyRecord.desc.id && !other.isTrigger &&
          (other.layer & collider.desc.mask) !== 0 && (collider.desc.layer & other.mask) !== 0;
      });
      return character.controller.computedMovement();
    };
    let moved = reposition;
    // Only the character's own shape moves; obstacles come from the flushed tree, so no collision detection runs at
    // the poses a solve starts from.
    const place = (x: number, y: number) => {
      moved = true;
      bodyRecord.body.setTranslation({ x, y }, true);
      this.world.propagateModifiedBodyPositionsToColliders();
    };
    const walking = !character.desc.free && translation.y <= 0;
    const motion: CharacterMotion = { x: 0, y: 0, carriedX: 0, carriedY: 0, grounded: false };
    try {
      if (reposition) {
        // Query from the authored pose, including inherited parent motion.
        bodyRecord.body.setRotation(rotation, true);
        place(position.x, position.y);
      }
      if (walking) this.walk(character, translation, motion, solve, (x, y) => place(position.x + x, position.y + y));
      else {
        const solved = solve(translation.x, translation.y);
        motion.x = solved.x;
        motion.y = solved.y;
      }
    } finally {
      if (moved) {
        // Keep native contacts and old-to-target kinematic integration intact.
        bodyRecord.body.setTranslation(current, true);
        bodyRecord.body.setRotation(currentRotation, true);
        this.queriesDirty = true;
      }
    }
    // The solve keeps the start pose's rotation (including any tilt out of the plane).
    const pose: PhysicsTransform = {
      position: { x: position.x + motion.x, y: position.y + motion.y, z: 0 },
      rotation: start?.rotation ?? { x: 0, y: 0, z: Math.sin(rotation / 2), w: Math.cos(rotation / 2) },
    };
    // A kinematic body moves to the solved pose as its native target; other
    // bodies take no target, so they are placed there, as Havok does.
    if (bodyRecord.desc.motionType === "kinematic") {
      bodyRecord.body.setNextKinematicTranslation(pose.position);
      bodyRecord.body.setNextKinematicRotation(rotation);
      this.markBodyAwake(bodyRecord);
    } else this.teleportBody(character.desc.bodyId, pose);
    // After the teleport, which resets the controller's support state.
    character.grounded = motion.grounded;
    // Leaving the ground turns neither the climb nor the fall of the slope it followed into a launch or a drop.
    const rise = walking && !motion.grounded ? Math.min(0, Math.max(translation.y, motion.y)) : motion.y - motion.carriedY;
    return {
      ...pose,
      velocity: { x: (motion.x - motion.carriedX) * inverseDt, y: rise * inverseDt, z: 0 },
      grounded: motion.grounded,
    };
  }

  /**
   * A move that is not free and does not rise: along the ground, then down onto it, as separate solves. One diagonal
   * move meets the ground and slides the rest from exactly the skin distance, where Rapier's shape cast can report the
   * ground ahead as a wall (a near-horizontal normal) and drop the rest of the step, which Movement then reads back as
   * its velocity (a stall, or a landing that loses its speed). So the move along runs one skin higher, clear of the
   * ground it follows, and comes back down. `place` puts the shape at an offset from the start pose for the next solve.
   */
  private walk(
    character: CharacterRecord,
    translation: Vec3,
    motion: CharacterMotion,
    solve: (x: number, y: number) => { x: number; y: number },
    place: (x: number, y: number) => void,
  ): void {
    const { controller, maxSlopeCosine } = character;
    const { offset, groundSnapDistance: snap = DEFAULT_CHARACTER_GROUND_SNAP } = character.desc;
    const wasGrounded = character.grounded;
    let slope = wasGrounded ? character.slope : 0;
    let lifted = 0;
    let left = translation.x;
    if (left !== 0 && wasGrounded) motion.y = lifted = offset;
    for (let climbs = 0; left !== 0; climbs++) {
      if (lifted > 0) place(motion.x, motion.y);
      let along = solve(left, slope * left);
      const met = climbs < MAX_CLIMBS && controller.numComputedCollisions() > 0
        ? controller.computedCollision(0, this.collision) : null;
      left -= met ? met.translationDeltaApplied.x : left;
      if (met) {
        const { normal1: normal, translationDeltaApplied: before } = met;
        const climb = -normal.x / normal.y;
        if (normal.y >= maxSlopeCosine && (climb - slope) * left > MIN_CLIMB) {
          // Walkable ground turns what is left of the move up along itself and takes none of its X.
          motion.x += before.x;
          motion.y += before.y + offset;
          lifted += offset;
          slope = climb;
          continue;
        }
        if (normal.y > UPRIGHT_NORMAL_Y && normal.y < maxSlopeCosine) {
          // Ground too steep to walk on ends the move where it would without the lift, which clears more of it.
          const approach = Math.abs(normal.x + normal.y * slope) || 1;
          const back = Math.min(1, (lifted * normal.y) / approach / Math.abs(before.x || 1));
          along = { x: before.x * (1 - back), y: before.y * (1 - back) };
        } else if (slope * translation.x > 0 && Math.abs(normal.y) < Math.abs(normal.x)) {
          // Rapier slides a rising move up a wall, so a climb ends where it meets one. Only a ceiling turns it.
          along = before;
        }
      }
      motion.x += along.x;
      motion.y += along.y;
      break;
    }

    const climbed = Math.max(0, motion.y - lifted);
    // A cast that starts at the skin distance reports unreliable normals, so a character at rest keeps its slope.
    const resting = translation.x === 0 && wasGrounded;
    if (!resting) character.slope = 0;
    /** Ends the last solve, a move down, at the walkable ground it met; false without any. */
    const land = (down: { x: number; y: number }): boolean => {
      let slid = false;
      for (let i = 0; i < controller.numComputedCollisions(); i++) {
        const { normal1: normal, translationDeltaApplied: before } = controller.computedCollision(i, this.collision)!;
        if (normal.y < maxSlopeCosine) {
          slid ||= normal.y > UPRIGHT_NORMAL_Y;
          continue;
        }
        // What the solve does after it met the ground is the motion of a kinematic body that carries or pushes the
        // character, which is no speed of its own; after sliding down steep ground, it is a shove along the ground.
        motion.x += before.x;
        motion.y += before.y;
        if (!slid) {
          motion.x += motion.carriedX = down.x - before.x;
          motion.y += motion.carriedY = down.y - before.y;
        }
        if (!resting) character.slope = -normal.x / normal.y;
        return true;
      }
      return false;
    };
    if (translation.x !== 0) place(motion.x, motion.y);
    const down = solve(0, translation.y - lifted);
    motion.grounded = land(down);
    if (motion.grounded) return;
    motion.x += down.x;
    motion.y += down.y;
    // Ground too steep to walk on still holds a character up while it slides, as `computedGrounded` has it. That alone
    // misses ground the solve stopped at: a cast can end a few millimetres short of the skin, and Rapier only looks an
    // absolute 0.05 past it.
    motion.grounded = controller.computedGrounded();
    for (let i = 0; !motion.grounded && i < controller.numComputedCollisions(); i++)
      motion.grounded = controller.computedCollision(i, this.collision)!.normal1.y > UPRIGHT_NORMAL_Y;
    if (motion.grounded || !wasGrounded || snap + climbed <= 0) return;
    // From the ground the character also comes down what this move climbed plus its ground snap.
    place(motion.x, motion.y);
    motion.grounded = land(solve(0, -(snap + climbed)));
  }

  private toColliderDesc(desc: ColliderDesc) {
    const R = this.RAPIER;
    const shape = desc.shape;
    switch (shape.kind) {
      case "box2d":
        return R.ColliderDesc.cuboid(shape.halfExtents.x, shape.halfExtents.y);
      case "circle":
        return R.ColliderDesc.ball(shape.radius);
      case "capsule2d":
        return R.ColliderDesc.capsule(shape.halfHeight, shape.radius);
      case "polygon":
        return R.ColliderDesc.convexHull(flatPoints(shape.points));
      case "chain": {
        const chain = chainGeometry(shape.points, shape.loop === true);
        return R.ColliderDesc.polyline(chain.vertices, chain.indices);
      }
      default:
        return null;
    }
  }

  /**
   * A planar query shape for sweeps. Spheres, boxes, capsules and cylinders
   * use their exact XY cross-section through the shape's center; convex hulls
   * and triangle meshes have no planar equivalent.
   */
  private queryShape(shape: ColliderDesc["shape"]): unknown {
    const R = this.RAPIER;
    switch (shape.kind) {
      case "circle":
      case "sphere":
        return new R.Ball(shape.radius);
      case "box2d":
      case "box":
        return new R.Cuboid(shape.halfExtents.x, shape.halfExtents.y);
      case "capsule2d":
      case "capsule":
        return new R.Capsule(shape.halfHeight, shape.radius);
      case "cylinder":
        return new R.Cuboid(shape.radius, shape.height / 2);
      case "polygon":
        return new R.ConvexPolygon(flatPoints(shape.points), false);
      case "chain": {
        const chain = chainGeometry(shape.points, shape.loop === true);
        return new R.Polyline(chain.vertices, chain.indices);
      }
      default:
        return null;
    }
  }

  /**
   * Scene queries and the character controller read the broad-phase tree,
   * which Rapier only refreshes while stepping (0.18 removed
   * `updateSceneQueries`). A zero-length step applies pending user changes and
   * collision detection without simulating time; kinematic targets stay
   * pending. Its contacts are those the next step would detect from the same
   * poses, so they are recorded now and not repeated.
   */
  private flushSceneQueries(): void {
    if (!this.queriesDirty) return;
    const hooks = this.customHookColliders > 0 ? this.collisionHooks : undefined;
    this.world.timestep = 0;
    if (hooks) this.world.step(this.eventQueue, hooks);
    else this.world.step(this.eventQueue);
    // Rapier 0.21 returns from a zero-length step without re-attaching a tree
    // optimization it deferred, which hides every collider from queries. The
    // next step re-attaches it and, with nothing changed, defers nothing.
    if (this.colliders.size > 0 && !this.queryTreeHasLeaves()) {
      if (hooks) this.world.step(this.eventQueue, hooks);
      else this.world.step(this.eventQueue);
    }
    this.queriesDirty = false;
    this.drainCollisionEvents();
  }

  private queryTreeHasLeaves(): boolean {
    let found = false;
    this.world.collidersWithAabbIntersectingAabb(
      { x: 0, y: 0 },
      { x: 1e30, y: 1e30 },
      () => {
        found = true;
        return false;
      },
    );
    return found;
  }

  private drainCollisionEvents(): void {
    this.eventQueue.drainCollisionEvents((handleA, handleB, started) => {
      this.recordCollisionEvent(handleA, handleB, started);
    });
  }

  /** Native exits cannot resolve an old handle after its collider is removed. */
  private retireColliderContacts(colliderId: string): void {
    for (let i = this.pendingContacts.length - 1; i >= 0; i--) {
      const event = this.pendingContacts[i]!;
      if (
        event.kind !== "overlapEnd" &&
        (event.colliderAId === colliderId || event.colliderBId === colliderId)
      )
        this.pendingContacts.splice(i, 1);
    }
    for (const [key, pair] of this.blockingPairs) {
      if (pair && (pair.colliderAId === colliderId || pair.colliderBId === colliderId))
        this.blockingPairs.delete(key);
    }
    for (const [key, pair] of this.triggerPairs) {
      if (!pair || (pair.colliderAId !== colliderId && pair.colliderBId !== colliderId)) continue;
      this.triggerPairs.delete(key);
      this.pendingContacts.push({ kind: "overlapEnd", ...pair });
    }
  }

  /**
   * A collider replaced under the same ID and contact policy keeps its open
   * overlaps, as a teleport does: the next step's intersection events confirm
   * them, and the step ends the rest. Blocking pairs restart with that step.
   */
  private refreshColliderContacts(colliderId: string): void {
    for (const [key, pair] of this.blockingPairs) {
      if (pair && (pair.colliderAId === colliderId || pair.colliderBId === colliderId))
        this.blockingPairs.delete(key);
    }
    for (const [key, pair] of this.triggerPairs) {
      if (pair && (pair.colliderAId === colliderId || pair.colliderBId === colliderId))
        this.refreshingTriggerKeys.add(key);
    }
  }

  /** The shape's owner: a hosted child shape's actor, otherwise its body's actor. */
  private colliderActorId(collider: RapierCollider): string | null {
    const desc = this.colliders.get(this.colliderIdByHandle.get(collider.handle) ?? "")?.desc;
    if (desc?.actorId) return desc.actorId;
    const bodyId = this.bodyIdByHandle.get(collider.parent()?.handle ?? -1);
    return bodyId ? (this.bodies.get(bodyId)?.desc.actorId ?? null) : null;
  }

  private pairResponse(handleA: number, handleB: number): CollisionResponse {
    const a = this.colliders.get(this.colliderIdByHandle.get(handleA) ?? "")?.desc;
    const b = this.colliders.get(this.colliderIdByHandle.get(handleB) ?? "")?.desc;
    return a && b ? colliderPairResponse(a, b) : "ignore";
  }

  private isCharacterBody(bodyId: string): boolean {
    for (const character of this.characters.values()) if (character.desc.bodyId === bodyId) return true;
    return false;
  }

  private recordCollisionEvent(
    handleA: number,
    handleB: number,
    started: boolean,
  ): void {
    const colliderAId = this.colliderIdByHandle.get(handleA);
    const colliderBId = this.colliderIdByHandle.get(handleB);
    if (!colliderAId || !colliderBId || colliderAId === colliderBId) return;
    const colliderA = this.colliders.get(colliderAId);
    const colliderB = this.colliders.get(colliderBId);
    if (!colliderA || !colliderB) return;
    const bodyA = this.bodies.get(colliderA.desc.bodyId);
    const bodyB = this.bodies.get(colliderB.desc.bodyId);
    if (!bodyA || !bodyB || bodyA === bodyB) return;
    // Contacts name each shape's owner, including hosted child shapes.
    let actorAId = colliderA.desc.actorId ?? bodyA.desc.actorId;
    let actorBId = colliderB.desc.actorId ?? bodyB.desc.actorId;
    if (actorAId === actorBId) return;
    let idA = colliderAId;
    let idB = colliderBId;
    if (actorAId > actorBId) {
      const swapActor = actorAId;
      actorAId = actorBId;
      actorBId = swapActor;
      const swapCollider = idA;
      idA = idB;
      idB = swapCollider;
    }
    const key = contactKey(actorAId, idA, actorBId, idB);
    const response = colliderPairResponse(colliderA.desc, colliderB.desc);
    // A character controller stops its capsule a skin short of every surface, so it never touches a Static or
    // Kinematic body; Rapier's contact margin would still report one once it arrives fast. As on Havok, no hit.
    if (response !== "overlap" && started &&
      ((this.isCharacterBody(bodyA.desc.id) && bodyB.desc.motionType !== "dynamic") ||
        (this.isCharacterBody(bodyB.desc.id) && bodyA.desc.motionType !== "dynamic"))) return;
    if (response === "overlap") {
      if (started) {
        if (this.triggerPairs.has(key)) {
          // A replaced collider's overlap continues without a second begin.
          this.refreshingTriggerKeys.delete(key);
          return;
        }
        this.triggerPairs.set(key, contactPair(actorAId, idA, actorBId, idB));
        this.pendingContacts.push({
          kind: "overlapBegin",
          actorAId,
          actorBId,
          colliderAId: idA,
          colliderBId: idB,
        });
      } else if (this.triggerPairs.delete(key)) {
        this.pendingContacts.push({
          kind: "overlapEnd",
          actorAId,
          actorBId,
          colliderAId: idA,
          colliderBId: idB,
        });
      }
      return;
    }
    if (started) this.blockingPairs.set(key, contactPair(actorAId, idA, actorBId, idB));
    else this.blockingPairs.delete(key);
  }

  private colliderTranslation(colliderId: string): { x: number; y: number } {
    const record = this.colliders.get(colliderId);
    if (!record) return { x: 0, y: 0 };
    return record.collider.translation();
  }
}

function contactLocation(
  a: { x: number; y: number },
  b: { x: number; y: number },
): { x: number; y: number; z: number } {
  return {
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,
    z: 0,
  };
}

function contactNormal(
  a: { x: number; y: number },
  b: { x: number; y: number },
): { x: number; y: number; z: number } {
  const x = b.x - a.x;
  const y = b.y - a.y;
  const length = Math.hypot(x, y);
  if (length < 1e-8) return { x: 0, y: 1, z: 0 };
  return { x: x / length, y: y / length, z: 0 };
}

function flatPoints(points: readonly { x: number; y: number }[]): Float32Array {
  const flat = new Float32Array(points.length * 2);
  points.forEach((p, i) => {
    flat[i * 2] = p.x;
    flat[i * 2 + 1] = p.y;
  });
  return flat;
}

/**
 * One polyline per chain, so its contacts have one collider handle. A loop
 * lists its closing edge as an indexed segment: Rapier line strips have no
 * closing edge, and repeating the first point makes raycasts miss the strip.
 */
function chainGeometry(
  points: readonly { x: number; y: number }[],
  loop: boolean,
): { vertices: Float32Array; indices?: Uint32Array } {
  const first = points[0];
  const last = points[points.length - 1];
  const open = loop && first && last && first.x === last.x && first.y === last.y
    ? points.slice(0, -1)
    : points;
  if (!loop || open.length < 3) return { vertices: flatPoints(points) };
  const indices = new Uint32Array(open.length * 2);
  for (let i = 0; i < open.length; i++) {
    indices[i * 2] = i;
    indices[i * 2 + 1] = (i + 1) % open.length;
  }
  return { vertices: flatPoints(open), indices };
}

/** Whether a replacement reports the same pairs: same trigger, filter and owner. */
function sameContactPolicy(a: ColliderDesc, b: ColliderDesc): boolean {
  return (
    a.isTrigger === b.isTrigger &&
    a.layer === b.layer &&
    a.mask === b.mask &&
    (a.overlapMask ?? 0) === (b.overlapMask ?? 0) &&
    a.actorId === b.actorId
  );
}

function contactKey(
  actorAId: string,
  colliderAId: string,
  actorBId: string,
  colliderBId: string,
): string {
  return `${actorAId}\t${colliderAId}\t${actorBId}\t${colliderBId}`;
}

type ContactPair = {
  actorAId: string;
  actorBId: string;
  colliderAId: string;
  colliderBId: string;
};

/** The pair a contact key names; null when an id is empty, which no event is reported for. */
function contactPair(actorAId: string, colliderAId: string, actorBId: string, colliderBId: string): ContactPair | null {
  if (!actorAId || !colliderAId || !actorBId || !colliderBId) return null;
  return { actorAId, colliderAId, actorBId, colliderBId };
}
