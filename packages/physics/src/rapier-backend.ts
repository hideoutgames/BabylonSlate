import type {
  InteractionGroups,
  ImpulseJoint,
  JointData,
  RevoluteImpulseJoint,
  QueryFilterFlags,
  PhysicsHooks,
  Shape,
  ShapeContact,
  TempContactManifold,
} from "@dimforge/rapier2d-deterministic-compat";
import type { PhysicsBackend } from "./backend";
import type {
  CharacterControllerDesc,
  CharacterRide,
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
import { sameAxisLocks } from "./types";
import { listDebugCollidersFromRecords } from "./debug-colliders";
import { quatToPlanarAngle } from "./collider-bake";
import { ownIgnoredActors, queryAdmitsEveryShape, queryAdmitsShape, queryIgnoresActor } from "./query-filter";
import { copyColliderDesc, linearSweepPoses, normalizedPhysicsPose, normalizePhysicsPoseInto } from "./collider-validation";
import { colliderPairResponse } from "./collision-response";
import { KeptRotation, KeptVector, UNITS_PER_METRE, type CollisionResponse } from "@haptic/core";
import { copyConstraintDesc } from "./constraint-validation";
import { characterLimits, CharacterSolver, keptFooting, TELEPORT_EPS, type CharacterFooting, type CharacterLimits } from "./character-solver";
import { bodiesCarriedBy } from "./carried-bodies";
import { RapierCharacterQueries, shapeReach } from "./rapier-characters";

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
  ShapeContact: new (
    distance: number, point1: { x: number; y: number }, point2: { x: number; y: number },
    normal1: { x: number; y: number }, normal2: { x: number; y: number },
  ) => ShapeContact;
  World: new (gravity: { x: number; y: number }) => {
    gravity: { x: number; y: number };
    /** World units per metre, which scales Rapier's length tolerances and sleep thresholds. */
    lengthUnit: number;
    timestep: number;
    step(eventQueue?: RapierEventQueue, hooks?: PhysicsHooks): void;
    /** Ends every step; replaced, see the constructor. */
    mapNewSoftBodies(): void;
    propagateModifiedBodyPositionsToColliders(): void;
    free(): void;
    createRigidBody(desc: unknown): RapierRigidBody;
    removeRigidBody(body: RapierRigidBody): void;
    createImpulseJoint(desc: JointData, bodyA: RapierRigidBody, bodyB: RapierRigidBody, wakeUp: boolean): ImpulseJoint;
    removeImpulseJoint(joint: ImpulseJoint, wakeUp: boolean): void;
    createCollider(desc: unknown, body: RapierRigidBody): RapierCollider;
    removeCollider(collider: RapierCollider, wakeUp: boolean): void;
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
    /** The nearest point of the nearest collider; not `solid`, a point inside one is carried to its boundary. */
    projectPoint(
      point: { x: number; y: number },
      solid: boolean,
      filterFlags?: QueryFilterFlags,
      filterGroups?: InteractionGroups,
      filterExcludeCollider?: RapierCollider,
      filterExcludeRigidBody?: RapierRigidBody,
      filterPredicate?: (collider: RapierCollider) => boolean,
    ): { point: { x: number; y: number } } | null;
    /** `flipped`: the manifold's first shape is `collider2`'s, so its normal points at `collider1`. */
    contactPair(
      collider1: RapierCollider,
      collider2: RapierCollider,
      callback: (manifold: TempContactManifold, flipped: boolean) => void,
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
    new (shape: unknown): RapierColliderDesc;
    cuboid(hx: number, hy: number): RapierColliderDesc;
    ball(radius: number): RapierColliderDesc;
    capsule(halfHeight: number, radius: number): RapierColliderDesc;
    polyline(points: Float32Array, indices?: Uint32Array): RapierColliderDesc;
    trimesh(points: Float32Array, indices: Uint32Array): RapierColliderDesc;
  };
  Ray: new (
    origin: { x: number; y: number },
    dir: { x: number; y: number },
  ) => { pointAt(toi: number): { x: number; y: number } };
  // Query shapes are plain descriptors; each query allocates and frees its native shape.
  Ball: new (radius: number) => Shape;
  Cuboid: new (hx: number, hy: number) => unknown;
  Capsule: new (halfHeight: number, radius: number) => Shape;
  /** `intoRaw` allocates its native shape: none for a polygon Rapier can make none of. */
  ConvexPolygon: new (vertices: Float32Array, skipConvexHullComputation: boolean) => { intoRaw(): { free(): void } | undefined };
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
  isKinematic(): boolean;
  isDynamic(): boolean;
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
  wakeUp(): void;
  setLinearDamping(damping: number): void;
  setAngularDamping(damping: number): void;
  setAdditionalMass(mass: number, wakeUp: boolean): void;
  setAdditionalMassProperties(mass: number, centerOfMass: { x: number; y: number }, principalAngularInertia: number, wakeUp: boolean): void;
  lockRotations(locked: boolean, wakeUp: boolean): void;
  setEnabledTranslations(x: boolean, y: boolean, wakeUp: boolean): void;
  recomputeMassPropertiesFromColliders(): void;
  isSleeping(): boolean;
};

type RapierCollider = {
  handle: number;
  readonly shape: Shape;
  rotation(): number;
  contactShape(
    shape: Shape, position: { x: number; y: number }, rotation: number, prediction: number, target?: ShapeContact,
  ): ShapeContact | null;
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

type BodyRecord = {
  desc: RigidBodyDesc;
  body: RapierRigidBody;
  /** Its own colliders by id, in the order they were added, so nothing walks the World's colliders to find them. */
  colliders: Map<string, ColliderRecord>;
  wasSleeping: boolean;
  movedLastStep: boolean;
  /** What `bodyReach` answers; null until asked, and again when its colliders change. */
  reach: number | null;
};

type ColliderRecord = {
  desc: ColliderDesc;
  collider: RapierCollider;
};

type CharacterRecord = {
  supportBody: string | null;
  supportHandle: number | null;
  desc: CharacterControllerDesc;
  limits: CharacterLimits;
  footing: CharacterFooting;
  /** Where its last move ended, or a teleport put it. */
  position: { x: number; y: number };
};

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
/** How near to a point the tree is asked for insides; each one found is then tested exactly. */
const INSIDE_LOOKUP = 0.01;
const NO_INSIDES: readonly ColliderRecord[] = [];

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
  private readonly characterQueries: RapierCharacterQueries;
  private readonly characterSolver = new CharacterSolver();
  /** What hangs on the character being moved (`bodiesCarriedBy`). */
  private readonly carried = new Set<string>();
  private readonly isDynamicId = (bodyId: string): boolean => this.bodies.get(bodyId)?.desc.motionType === "dynamic";
  private readonly constraints = new Map<string, { desc: ConstraintDesc; joint: ImpulseJoint }>();
  private readonly bodyIdByHandle = new Map<number, string>();
  private readonly colliderIdByHandle = new Map<number, string>();
  private readonly eventQueue: RapierEventQueue;
  private readonly collisionHooks: PhysicsHooks;
  private readonly pendingContacts: PhysicsContactEvent[] = [];
  /** Open blocking pairs and trigger overlaps by contact key; the pair is parsed once, when it opens (null if an id is empty). */
  private readonly blockingPairs = new Map<string, ContactPair | null>();
  /** The overlaps Rapier holds now, in the pass before a query too. */
  private readonly triggerPairs = new Map<string, ContactPair | null>();
  /** The overlaps told to `pollContacts`: a step tells what changed since the last one, whatever a query saw between. */
  private readonly toldOverlaps = new Map<string, ContactPair | null>();
  private readonly changedOverlaps = new Set<string>();
  /** Open overlaps of replaced colliders, which the next step must re-confirm. */
  private readonly refreshingTriggerKeys = new Set<string>();
  /** Per-actor contact reporting flag (`setContactReporting`); absent defaults to true. */
  private readonly reportingByActor = new Map<string, boolean>();
  /** How many bodies each actor has, so its last one can drop its reporting. */
  private readonly bodyCountByActor = new Map<string, number>();
  /** Live colliders requiring JS narrowphase hooks (layers using bits 16..31 or non-zero `overlapMask`). */
  private customHookColliders = 0;
  /** Live insides of solid tiles. While there are none, no query asks for one or filters one out. */
  private insides = 0;
  private disposed = false;
  /** A pose a command applies at once. */
  private readonly poseScratch: PhysicsTransform = { position: new KeptVector(), rotation: new KeptRotation() };
  private queriesDirty = false;
  /** Whether the last step simulated time: while none passes (time dilation 0) touching pairs do not hit again. */
  private timePassed = true;

  private constructor(RAPIER: RapierApi, gravity: Vec3) {
    this.RAPIER = RAPIER;
    this.world = new RAPIER.World({ x: gravity.x, y: gravity.y });
    // Rapier fills each vector in place, so none may be shared.
    const point = () => ({ x: 0, y: 0 });
    this.characterQueries = new RapierCharacterQueries(this.world, RAPIER, new RAPIER.ShapeContact(0, point(), point(), point(), point()));
    // Rapier 0.21 ends every step with a walk over all bodies, colliders and joints, to wrap those its soft bodies
    // made and to drop those they lost. Haptic makes no soft body, and the calls below wrap and drop their own.
    this.world.mapNewSoftBodies = () => {};
    // Rapier's tolerances assume metres; every Haptic world measures in centimetres (a Scene Layer's in design pixels).
    this.world.lengthUnit = UNITS_PER_METRE;
    // Rapier 0.21 panics, and the world is lost, when a body leaves between a zero-length step (`flushSceneQueries`)
    // and the world's first step that simulates time, so an empty world takes that step here.
    this.world.step();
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
    this.bodyCountByActor.clear();
    this.dynamicBodies.clear();
    this.colliderIdByHandle.clear();
    this.blockingPairs.clear();
    this.triggerPairs.clear();
    this.toldOverlaps.clear();
    this.changedOverlaps.clear();
    this.refreshingTriggerKeys.clear();
    this.pendingContacts.length = 0;
    this.eventQueue.free();
    this.world.free();
  }

  setGravity(gravity: Vec3): void {
    const { x, y } = this.world.gravity;
    if (gravity.x === x && gravity.y === y) return;
    this.world.gravity = { x: gravity.x, y: gravity.y };
    for (const record of this.dynamicBodies) {
      if (record.desc.gravityScale === 0) continue;
      record.body.wakeUp();
      this.markBodyAwake(record);
    }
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
      colliders: new Map(),
      wasSleeping: false,
      movedLastStep: desc.motionType !== "static",
      reach: null,
    };
    this.bodies.set(desc.id, record);
    this.bodyCountByActor.set(desc.actorId, (this.bodyCountByActor.get(desc.actorId) ?? 0) + 1);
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
    const hadCustomHooks = this.customHookColliders > 0;
    for (const id of [...record.colliders.keys()]) this.removeCollider(id, false);
    if (hadCustomHooks && this.customHookColliders === 0) this.syncColliderHooks();
    for (const [id, character] of [...this.characters]) {
      if (character.desc.bodyId === bodyId) this.destroyCharacterController(id);
    }
    this.bodyIdByHandle.delete(record.body.handle);
    this.world.removeRigidBody(record.body);
    this.bodies.delete(bodyId);
    this.dynamicBodies.delete(record);
    this.forgetReporting(record.desc.actorId);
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
    const { position, rotation } = normalizePhysicsPoseInto(transform, this.poseScratch);
    for (const { desc, position: at, footing } of this.characters.values()) {
      if (desc.bodyId !== bodyId) continue;
      if (Math.hypot(position.x - at.x, position.y - at.y) > TELEPORT_EPS) footing.grounded = false;
      at.x = position.x;
      at.y = position.y;
    }
    record.body.setTranslation(position, true);
    const { position: p, rotation: r } = record.desc.transform;
    p.x = position.x; p.y = position.y; p.z = 0;
    r.x = rotation.x; r.y = rotation.y; r.z = rotation.z; r.w = rotation.w;
    record.body.setRotation(quatToPlanarAngle(rotation), true);
    this.queriesDirty = true;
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
    const { position, rotation } = normalizePhysicsPoseInto(transform, this.poseScratch);
    record.body.setNextKinematicTranslation(position);
    record.body.setNextKinematicRotation(quatToPlanarAngle(rotation));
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

  bodyReach(bodyId: string): number {
    const record = this.bodies.get(bodyId);
    if (!record) return 0;
    if (record.reach === null) {
      record.reach = 0;
      for (const { desc: { shape, translation: at } } of record.colliders.values()) record.reach = Math.max(record.reach, (at ? Math.hypot(at.x, at.y) : 0) + shapeReach(shape));
    }
    return record.reach;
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
    this.stopLockedAxes(record);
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
    this.stopLockedAxes(record);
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
      this.stopLockedAxes(record);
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
      // Rapier 0.21 leaves a sleeping body asleep whatever that says.
      record.body.wakeUp();
    }
    this.markBodyAwake(record);
  }

  /** Rapier takes no impulse along a locked axis but keeps, and moves by, the velocity a body has there. */
  private stopLockedAxes({ body, desc }: BodyRecord): void {
    const { axisLocks: locks } = desc;
    if (locks?.positionX || locks?.positionY) {
      const { x, y } = body.linvel();
      body.setLinvel({ x: locks.positionX ? 0 : x, y: locks.positionY ? 0 : y }, true);
    }
    if (desc.lockRotation || locks?.rotationZ) body.setAngvel(0, true);
  }

  setContactReporting(actorId: string, enabled: boolean): void {
    this.reportingByActor.set(actorId, enabled);
  }

  /** Drops an actor's reporting once it has no body, as Havok does with the body: spawned actors never reuse their ids. */
  private forgetReporting(actorId: string): void {
    const left = (this.bodyCountByActor.get(actorId) ?? 1) - 1;
    if (left > 0) {
      this.bodyCountByActor.set(actorId, left);
      return;
    }
    this.bodyCountByActor.delete(actorId);
    this.reportingByActor.delete(actorId);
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
        // An inside blocks nothing. What overlaps it is `pairResponse`'s to say.
        .setSensor(desc.isTrigger || desc.shape.kind === "inside")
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
      // `distributeMass` gives the solid ones their share of the authored mass.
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
      body.colliders.set(record.desc.id, record);
      body.reach = null;
      this.colliderIdByHandle.set(record.collider.handle, record.desc.id);
      if (this.needsCustomHooks(record.desc)) this.customHookColliders++;
      if (record.desc.shape.kind === "inside") this.insides++;
    }
    if (hadCustomHooks !== (this.customHookColliders > 0)) this.syncColliderHooks();
    this.distributeMass(body);
    this.markBodyAwake(body);
    this.queriesDirty = true;
  }

  /**
   * The authored mass replaces the colliders' default density: the body's own
   * solid colliders share it in proportion to their areas, so their geometry
   * still gives the center of mass and inertia. Hosted child shapes are
   * massless beside them and carry it only when the body has none of its own;
   * triggers never do. A body with no solid area (no colliders, or only
   * triggers and chains) has its mass at its origin.
   */
  private distributeMass(record: BodyRecord): void {
    const mass = Math.max(record.desc.mass, 1e-6);
    const own: RapierCollider[] = [];
    const hosted: RapierCollider[] = [];
    for (const { desc, collider } of record.colliders.values()) {
      if (desc.isTrigger || desc.shape.kind === "inside") continue;
      ((desc.actorId ?? record.desc.actorId) === record.desc.actorId ? own : hosted).push(collider);
    }
    const areaOf = (colliders: RapierCollider[]) => colliders.reduce((sum, collider) => sum + collider.volume(), 0);
    const [carrying, massless] = areaOf(own) > 0 ? [own, hosted] : [hosted, own];
    const area = areaOf(carrying);
    for (const collider of carrying)
      collider.setMass(area > 0 ? (mass * collider.volume()) / area : 0);
    for (const collider of massless) collider.setMass(0);
    // Rapier spreads a plain additional mass over massless colliders, triggers included; explicit properties stay put.
    if (area > 0) record.body.setAdditionalMass(0, true);
    else record.body.setAdditionalMassProperties(mass, { x: 0, y: 0 }, 0, true);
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
    if (record.desc.shape.kind === "inside") this.insides--;
    this.colliderIdByHandle.delete(record.collider.handle);
    this.world.removeCollider(record.collider, true);
    this.colliders.delete(colliderId);
    const body = this.bodies.get(record.desc.bodyId);
    if (body) { body.colliders.delete(colliderId); body.reach = null; }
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
    if (!this.timePassed) return events;
    for (const pair of this.blockingPairs.values()) {
      if (!pair) continue;
      if (!this.isActorReporting(pair.actorAId) && !this.isActorReporting(pair.actorBId)) continue;
      const contact = this.deepestContact(pair);
      if (contact) events.push({ kind: "hit", ...pair, ...contact });
    }
    return events;
  }

  /** Where a touching pair touches deepest and the normal there from A to B; null once the pair has no contact point. */
  private deepestContact(pair: ContactPair): { location: Vec3; normal: Vec3 } | null {
    const a = this.colliders.get(pair.colliderAId)?.collider;
    const b = this.colliders.get(pair.colliderBId)?.collider;
    let contact: { location: Vec3; normal: Vec3 } | null = null;
    if (!a || !b) return contact;
    let distance = Infinity;
    // A chain has a manifold per segment, and a flat side two contact points.
    this.world.contactPair(a, b, (manifold, flipped) => {
      for (let i = 0; i < manifold.numSolverContacts(); i++) {
        const gap = manifold.solverContactDist(i);
        const point = gap < distance ? manifold.solverContactPoint(i) : null;
        if (!point) continue;
        distance = gap;
        const normal = manifold.normal();
        const sign = flipped ? -1 : 1;
        contact = { location: { x: point.x, y: point.y, z: 0 }, normal: { x: sign * normal.x, y: sign * normal.y, z: 0 } };
      }
    });
    return contact;
  }

  get idle(): boolean {
    return this.bodies.size === 0 && !this.bodiesChanged;
  }

  step(dt: number): void {
    this.world.timestep = dt;
    if (this.customHookColliders > 0) this.world.step(this.eventQueue, this.collisionHooks);
    else this.world.step(this.eventQueue);
    this.timePassed = dt > 0;
    // A step of no length can leave the query tree detached, which only `flushSceneQueries` mends.
    this.queriesDirty = !this.timePassed;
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
    for (const key of this.refreshingTriggerKeys) if (this.triggerPairs.delete(key)) this.changedOverlaps.add(key);
    this.refreshingTriggerKeys.clear();
    this.tellOverlaps();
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
    if (this.insides > 0 && !(hit && offset + hit.timeOfImpact <= 0)) {
      const inside = this.insidesAt(start, options)[0];
      if (inside) return this.startsInside(inside, { x: start.x, y: start.y, z: 0 }, { x: -ux, y: -uy, z: 0 });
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
      return report(collider);
    };
    const report = (collider: RapierCollider) => {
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
    // A ball that reaches past the inside meets the outline, and was found by it.
    for (const inside of this.insidesAt(point, options)) report(inside.collider);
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
    if (this.insides > 0 && !(hit && hit.time_of_impact <= 0)) {
      // A shape that meets no outline where it starts lies inside it with every one of its points, or with none.
      const at = pointOfShape(shape, from, quatToPlanarAngle(sweep.start.rotation));
      const inside = this.insidesAt(at, options)[0];
      if (inside) return this.wayOut(inside, at);
    }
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
   * The solid tiles whose inside holds `point` and that the query may find: what every query kind asks for a start that
   * no outline answers, so they agree. The outline around an inside is met first from outside, and by any shape across
   * it, so nothing else needs the insides. Tested in double precision on rectangles that share their edges, where
   * Rapier's own test leaves hairline gaps between two shapes.
   */
  private insidesAt(point: { x: number; y: number }, options?: LineTraceOptions): readonly ColliderRecord[] {
    if (this.insides === 0 || options?.outlinesOnly || !queryAdmitsShape(false, options)) return NO_INSIDES;
    const near: ColliderRecord[] = [];
    this.world.collidersWithAabbIntersectingAabb({ x: point.x, y: point.y }, { x: INSIDE_LOOKUP, y: INSIDE_LOOKUP }, (collider) => {
      const record = this.colliders.get(this.colliderIdByHandle.get(collider.handle) ?? "");
      if (record?.desc.shape.kind === "inside") near.push(record);
      return true;
    });
    const ignored = ownIgnoredActors(options);
    return near.filter((record) => {
      const actorId = this.colliderActorId(record.collider);
      return (actorId === null || !queryIgnoresActor(ignored, options, actorId)) && insideHolds(record, point);
    });
  }

  /** The hit of a query that starts inside solid tiles. */
  private startsInside({ collider, desc }: ColliderRecord, location: Vec3, normal: Vec3): HitResult {
    return { hit: true, location, normal, distance: 0, actorId: this.colliderActorId(collider), bodyId: desc.bodyId };
  }

  /** A sweep that starts inside reports the nearest way out, as Rapier does inside a solid shape: to the outline. */
  private wayOut(inside: ColliderRecord, at: { x: number; y: number }): HitResult {
    const { bodyId } = inside.desc;
    const edge = this.world.projectPoint({ x: at.x, y: at.y }, false, undefined, undefined, undefined, undefined, (collider) => {
      const desc = this.colliders.get(this.colliderIdByHandle.get(collider.handle) ?? "")?.desc;
      return desc?.bodyId === bodyId && desc.shape.kind === "chain";
    })?.point ?? at;
    const dx = edge.x - at.x, dy = edge.y - at.y, length = Math.hypot(dx, dy);
    return this.startsInside(inside, { x: edge.x, y: edge.y, z: 0 }, length > 0 ? { x: dx / length, y: dy / length, z: 0 } : { x: 0, y: 1, z: 0 });
  }

  /**
   * Collider predicate for `ignoreActorIds`, `ignoreActorSet`, `includeTriggers: false` and `onlyTriggers`, and against
   * the insides of solid tiles, which only `insidesAt` answers; undefined when none applies.
   */
  private queryFilter(options?: LineTraceOptions): ((collider: RapierCollider) => boolean) | undefined {
    const ignored = ownIgnoredActors(options);
    if (!ignored && !options?.ignoreActorSet?.size && queryAdmitsEveryShape(options) && this.insides === 0) return undefined;
    return (collider) => {
      const actorId = this.colliderActorId(collider);
      const desc = this.colliders.get(this.colliderIdByHandle.get(collider.handle) ?? "")?.desc;
      if (desc?.shape.kind === "inside") return false;
      return (actorId === null || !queryIgnoresActor(ignored, options, actorId)) && queryAdmitsShape(desc?.isTrigger === true, options);
    };
  }

  createCharacterController(desc: CharacterControllerDesc): void {
    const at = this.bodies.get(desc.bodyId)?.body.translation();
    if (!at) return;
    this.characters.set(desc.id, {
      desc: { ...desc },
      // A top-down character held against a wall stands still, where one that ends inside the skin is pushed back out.
      limits: characterLimits(desc, 2),
      footing: keptFooting(this.characters.get(desc.id), desc),
      position: { x: at.x, y: at.y },
      supportBody: null,
      supportHandle: null,
    });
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
    for (const c of bodyRecord.colliders.values()) {
      if (!c.desc.isTrigger && c.desc.shape.kind !== "inside" && (c.desc.actorId ?? bodyRecord.desc.actorId) === bodyRecord.desc.actorId) {
        collider = c;
        break;
      }
    }
    if (!collider) return null;
    const { body } = bodyRecord;
    const self = collider.desc;
    const start = startPose ? normalizedPhysicsPose(startPose) : undefined;
    const position = start?.position ?? { ...body.translation(), z: 0 };
    const rotation = start ? quatToPlanarAngle(start.rotation) : body.rotation();
    const { carried } = this;
    bodiesCarriedBy(bodyRecord.desc.id, this.constraints, this.isDynamicId, carried);
    this.characterQueries.begin(collider.collider, self.shape, body, rotation, dt, ride === undefined, (candidate) => {
      const other = this.colliders.get(this.colliderIdByHandle.get(candidate.handle) ?? "")?.desc;
      return other && other.bodyId !== bodyRecord.desc.id && !other.isTrigger && !carried.has(other.bodyId) && other.shape.kind !== "inside" &&
        (other.layer & self.mask) !== 0 && (self.layer & other.mask) !== 0 ? other : null;
    });
    const solver = this.characterSolver, at = { x: position.x, y: position.y, z: 0 };
    if (ride) solver.ride(this.characterQueries, character.limits, at, { x: ride.x, y: ride.y, z: 0 }, ride.bodyId);
    solver.move(this.characterQueries, character.limits, character.footing, at, { x: translation.x, y: translation.y, z: 0 });
    if (ride?.ahead) solver.goAhead(this.characterQueries, character.limits, ride.ahead, ride.bodyId);
    character.position.x = solver.x;
    character.position.y = solver.y;
    character.supportBody = solver.grounded ? solver.supportBody as string | null : null;
    character.supportHandle = solver.grounded ? solver.supportShape as number | null : null;
    // The solve keeps the start pose's rotation (including any tilt out of the plane).
    const pose: PhysicsTransform = {
      position: { x: solver.x, y: solver.y, z: 0 },
      rotation: start?.rotation ?? { x: 0, y: 0, z: Math.sin(rotation / 2), w: Math.cos(rotation / 2) },
    };
    // A kinematic body moves to the solved pose as its native target; other
    // bodies take no target, so they are placed there, as Havok does.
    if (bodyRecord.desc.motionType === "kinematic") {
      body.setNextKinematicTranslation(pose.position);
      body.setNextKinematicRotation(rotation);
      this.markBodyAwake(bodyRecord);
    } else this.teleportBody(character.desc.bodyId, pose);
    return {
      ...pose,
      velocity: { x: solver.own.x * inverseDt, y: solver.own.y * inverseDt, z: 0 },
      grounded: solver.grounded,
      climb: solver.climb * inverseDt,
      lift: (ride && solver.grounded ? Math.max(solver.lift, at.y - position.y + (ride.ahead?.y ?? 0)) : solver.lift) * inverseDt,
      supportBody: character.supportBody,
      rideHeld: ride ? solver.rideHeld : false,
    };
  }

  leaveGround(id: string): void {
    const character = this.characters.get(id);
    if (character) character.footing.grounded = false;
  }

  characterSupport(id: string): { bodyId: string; colliderId: string | null } | null {
    const { supportBody: bodyId = null, supportHandle = null } = this.characters.get(id) ?? {};
    if (bodyId === null || !this.bodies.has(bodyId)) return null;
    return { bodyId, colliderId: supportHandle === null ? null : this.colliderIdByHandle.get(supportHandle) ?? null };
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
        return new R.ColliderDesc(this.convexPolygon(shape.points));
      case "chain": {
        const chain = chainGeometry(shape.points, shape.loop === true);
        return R.ColliderDesc.polyline(chain.vertices, chain.indices);
      }
      case "inside": {
        const mesh = insideTriangles(shape.rects);
        return R.ColliderDesc.trimesh(mesh.vertices, mesh.indices);
      }
      default:
        return null;
    }
  }

  /**
   * The convex hull of `points`. Rapier takes a corner that turns by less than 1.5° for straight and has no shape for a
   * hull left with two, such as a polygon squeezed thin while its actor turns over: that one is the box around it.
   */
  private convexPolygon(points: readonly { x: number; y: number }[]) {
    const hull = new this.RAPIER.ConvexPolygon(flatPoints(points), false);
    const raw = hull.intoRaw();
    raw?.free();
    return raw ? hull : new this.RAPIER.ConvexPolygon(flatPoints(boxAround(points)), false);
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
        return this.convexPolygon(shape.points);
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
   * poses, so they are recorded now and not repeated; an overlap is told by the
   * step alone, which may start from other poses (`toldOverlaps`).
   */
  private flushSceneQueries(): void {
    if (!this.queriesDirty) return;
    const hooks = this.customHookColliders > 0 ? this.collisionHooks : undefined;
    this.world.timestep = 0;
    if (hooks) this.world.step(this.eventQueue, hooks);
    else this.world.step(this.eventQueue);
    // Rapier 0.21 returns from a zero-length step without re-attaching a tree
    // optimization it deferred, which hides every collider from queries. The
    // next step re-attaches it and, with nothing changed, defers nothing. A
    // step clears the events of the one before, so they are drained first.
    this.drainCollisionEvents();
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

  private tellOverlaps(): void {
    if (this.changedOverlaps.size === 0) return;
    for (const key of this.changedOverlaps) {
      const open = this.triggerPairs.get(key), told = this.toldOverlaps.get(key);
      if (open && !told) {
        this.toldOverlaps.set(key, open);
        this.pendingContacts.push({ kind: "overlapBegin", ...open });
      } else if (!open && told) {
        this.toldOverlaps.delete(key);
        this.pendingContacts.push({ kind: "overlapEnd", ...told });
      }
    }
    this.changedOverlaps.clear();
  }

  private drainCollisionEvents(): void {
    this.eventQueue.drainCollisionEvents((handleA, handleB, started) => {
      this.recordCollisionEvent(handleA, handleB, started);
    });
  }

  /** Native exits cannot resolve an old handle after its collider is removed. */
  private retireColliderContacts(colliderId: string): void {
    /** Overlaps whose Begin was never polled: they end unheard too. */
    const unheard = new Set<string>();
    for (let i = this.pendingContacts.length - 1; i >= 0; i--) {
      const event = this.pendingContacts[i]!;
      if (event.kind === "overlapEnd" || (event.colliderAId !== colliderId && event.colliderBId !== colliderId)) continue;
      if (event.kind === "overlapBegin")
        unheard.add(contactKey(event.actorAId, event.colliderAId ?? "", event.actorBId, event.colliderBId ?? ""));
      this.pendingContacts.splice(i, 1);
    }
    for (const [key, pair] of this.blockingPairs) {
      if (pair && (pair.colliderAId === colliderId || pair.colliderBId === colliderId))
        this.blockingPairs.delete(key);
    }
    for (const [key, pair] of this.triggerPairs) {
      if (!pair || (pair.colliderAId !== colliderId && pair.colliderBId !== colliderId)) continue;
      this.triggerPairs.delete(key);
      this.refreshingTriggerKeys.delete(key);
    }
    for (const [key, pair] of this.toldOverlaps) {
      if (!pair || (pair.colliderAId !== colliderId && pair.colliderBId !== colliderId)) continue;
      this.toldOverlaps.delete(key);
      if (!unheard.has(key)) this.pendingContacts.push({ kind: "overlapEnd", ...pair });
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
    return a && b ? nativePairResponse(a, b) : "ignore";
  }

  /** Whether a character controller alone moves the body: a Dynamic one still simulates between its moves. */
  private isCharacterBody(body: BodyRecord): boolean {
    if (body.desc.motionType === "dynamic") return false;
    for (const character of this.characters.values()) if (character.desc.bodyId === body.desc.id) return true;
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
    const response = nativePairResponse(colliderA.desc, colliderB.desc);
    if (response === "ignore" && (colliderA.desc.shape.kind === "inside" || colliderB.desc.shape.kind === "inside")) return;
    // A character controller stops its capsule a skin short of every surface, so it never touches a Static or
    // Kinematic body; Rapier's contact margin would still report one once it arrives fast. As on Havok, no hit.
    if (response !== "overlap" && started &&
      ((this.isCharacterBody(bodyA) && bodyB.desc.motionType !== "dynamic") ||
        (this.isCharacterBody(bodyB) && bodyA.desc.motionType !== "dynamic"))) return;
    if (response === "overlap") {
      if (started) {
        if (this.triggerPairs.has(key)) {
          // A replaced collider's overlap continues without a second begin.
          this.refreshingTriggerKeys.delete(key);
          return;
        }
        this.triggerPairs.set(key, contactPair(actorAId, idA, actorBId, idB));
        this.changedOverlaps.add(key);
      } else if (this.triggerPairs.delete(key)) this.changedOverlaps.add(key);
      return;
    }
    if (started) this.blockingPairs.set(key, contactPair(actorAId, idA, actorBId, idB));
    else this.blockingPairs.delete(key);
  }
}

function flatPoints(points: readonly { x: number; y: number }[]): Float32Array {
  const flat = new Float32Array(points.length * 2);
  points.forEach((p, i) => {
    flat[i * 2] = p.x;
    flat[i * 2 + 1] = p.y;
  });
  return flat;
}

/** The corners of the box around `points` along the line between two of them that are furthest apart. */
function boxAround(points: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  type Point = { x: number; y: number };
  const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
  const furthest = (from: Point) => points.reduce((far, p) => (distance(p, from) > distance(far, from) ? p : far));
  const a = furthest(points[0]!), b = furthest(a);
  const length = distance(a, b) || 1;
  const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const across = points.map((p) => (p.y - a.y) * along.x - (p.x - a.x) * along.y);
  const low = Math.min(...across), high = Math.max(...across);
  const corner = (end: Point, offset: number) => ({ x: end.x - along.y * offset, y: end.y + along.x * offset });
  return [corner(a, low), corner(b, low), corner(b, high), corner(a, high)];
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

/** What a pair does in this world: the inside of solid tiles is there for overlaps, and blocks nothing. */
function nativePairResponse(a: ColliderDesc, b: ColliderDesc): CollisionResponse {
  const response = colliderPairResponse(a, b);
  return response === "block" && (a.shape.kind === "inside" || b.shape.kind === "inside") ? "ignore" : response;
}

/** Whether a point of the world lies in one of the rectangles of an inside, edges included. */
function insideHolds({ desc: { shape }, collider }: ColliderRecord, point: { x: number; y: number }): boolean {
  if (shape.kind !== "inside") return false;
  const at = collider.translation(), turn = collider.rotation();
  const c = Math.cos(turn), s = Math.sin(turn), dx = point.x - at.x, dy = point.y - at.y;
  const x = c * dx + s * dy, y = c * dy - s * dx, { rects } = shape;
  for (let i = 0; i < rects.length; i += 4)
    if (x >= rects[i]! && y >= rects[i + 1]! && x <= rects[i + 2]! && y <= rects[i + 3]!) return true;
  return false;
}

/** The rectangles of an inside as one mesh: in 2D, Rapier's triangles are solid. */
function insideTriangles(rects: Float64Array): { vertices: Float32Array; indices: Uint32Array } {
  const vertices = new Float32Array(rects.length * 2), indices = new Uint32Array((rects.length / 4) * 6);
  for (let rect = 0; rect < rects.length / 4; rect++) {
    const [left, bottom, right, top] = rects.subarray(rect * 4, rect * 4 + 4) as unknown as [number, number, number, number];
    vertices.set([left, bottom, right, bottom, right, top, left, top], rect * 8);
    const first = rect * 4;
    indices.set([first, first + 1, first + 2, first, first + 2, first + 3], rect * 6);
  }
  return { vertices, indices };
}

/** A point that belongs to a shape at a pose: its middle, or the first corner of a polygon or chain, whose middle may lie outside. */
function pointOfShape(shape: ColliderDesc["shape"], at: { x: number; y: number }, angle: number): { x: number; y: number } {
  const corner = shape.kind === "polygon" || shape.kind === "chain" ? shape.points[0] : undefined;
  if (!corner) return at;
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: at.x + c * corner.x - s * corner.y, y: at.y + s * corner.x + c * corner.y };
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
