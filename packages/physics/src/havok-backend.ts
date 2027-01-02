import type {
  HavokPhysicsWithBindings,
  HP_BodyId,
  HP_ConstraintId,
  HP_ShapeId,
  HP_WorldId,
  MassProperties,
  MotionType as HavokMotionType,
  Quaternion as HavokQuat,
  Vector3 as HavokVec3,
} from "@babylonjs/havok";
import { FrameSet, KeptRotation, KeptVector, multiplyQuats, UNITS_PER_METRE } from "@haptic/core";
import type { PhysicsBackend, SphereSweepQuery } from "./backend";
import type {
  BodyVelocity,
  CharacterControllerDesc,
  CharacterRide,
  CharacterOpening,
  CharacterMovementResult,
  ColliderChanges,
  ColliderDesc,
  ConstraintDesc,
  HitResult,
  LineTraceOptions,
  MotionType,
  OverlapResult,
  PhysicsBackendOptions,
  PhysicsContactEvent,
  PhysicsTransform,
  Quat,
  RigidBodyDesc,
  RigidBodyTuning,
  TeleportOptions,
  BodyPlacement,
  Vec3,
} from "./types";
import { NO_AXIS_LOCKS, sameAxisLocks } from "./types";
import {
  copyColliderDesc,
  identityColliderPose,
  normalizePhysicsPoseInto,
  normalizedPhysicsPose,
  sameColliderGeometry,
  sameColliderPose,
} from "./collider-validation";
import { listDebugCollidersFromRecords } from "./debug-colliders";
import { PlacedBodies } from "./placed-bodies";
import { inertiaWithoutTurn, soleLockedTurn, type TurnAxis } from "./turn-lock";
import { loadHavokModule } from "./havok-loader";
import { rotateQuatVec } from "./collider-bake";
import { copyConstraintDesc } from "./constraint-validation";
import { createHavokAxisLock, createHavokConstraint, disposeHavokConstraint } from "./havok-constraints";
import {
  canOverlap,
  colliderShapes,
  createHavokShape,
  isShape3D,
  isTriangleShape,
  releaseHavokShape,
  setShapeFilterMasks,
  type BodyRecord,
  type ColliderRecord,
} from "./havok-records";
import { HavokQueries } from "./havok-queries";
import { HavokContacts } from "./havok-contacts";
import { HavokCharacters } from "./havok-characters";
import {
  checked,
  checkedValue,
  conjugateQuat,
  NULL_SHAPE_ID,
  readBodyBufferTransform,
  fromHavokLength,
  fromHavokPoint,
  HAVOK_METRES_PER_UNIT,
  toHavokLength,
  toHavokPoint,
  toHavokPointInto,
  toHavokQuat,
  toHavokVec3,
  ZERO_HAVOK_VEC3,
} from "./havok-wasm-memory";

/** A non-trigger collider that overlaps some layer gets a trigger proxy (`ColliderRecord.proxy`). */
function needsOverlapProxy(desc: ColliderDesc): boolean {
  return !desc.isTrigger && (desc.overlapMask ?? 0) !== 0;
}

/** The longest native step: a longer `dt` (a hitch, or a large time dilation) simulates only this much, as Babylon's physics engine did. */
const MAX_STEP_SECONDS = 0.1;
/** Where a body waits while its stand-in is in the world (`standAhead`), in metres: out of reach of every query. */
const AWAY: [HavokVec3, HavokQuat] = [[0, -1e6, 0], [0, 0, 0, 1]];
/** The cosine of half a turn of 0.05 rad (2.9°), below which Havok falls short by less than 0.0003° (`turningBodies`). */
const SMALL_TURN = Math.cos(0.025);
/** The ideal step time a new world starts with. */
/** The fixed step a world starts with when its options name none (the 60 Hz default Physics Rate). */
const DEFAULT_FIXED_STEP_SECONDS = 1 / 60;
/**
 * Havok's world speed limit, which it applies to every body. Its built-in 200 units/s linear limit assumes metres; in
 * centimetres it would cap bodies at 2 m/s, so the world takes the same 200 m/s. The angular limit (rad/s) is unitless.
 */
export const HAVOK_MAX_LINEAR_SPEED = 200 * UNITS_PER_METRE;
export const HAVOK_MAX_ANGULAR_SPEED = 100;
/** Slower than this (radians per second) about its locked axis, a body is left alone. */
const TURN_LOCK_SPIN = 1e-3;
/** Cosine of half the turn (a quarter of a degree) that a body's inertia may be behind it with a turn locked. */
const TURN_LOCK_COSINE = Math.cos((0.25 * Math.PI) / 360);
/** Havok's own density for a new shape. */
const SOLID_DENSITY = 1000;
/**
 * Density of a shape that must not weigh on its body, a sensor of 100 m around a small crate included: Havok 1.3.14
 * rejects 0 (`E_INVALIDARG`).
 */
const NEGLIGIBLE_DENSITY = 1e-12;
/** How deep (world units) an overlap Havok missed must be to open: faces that touch do not overlap, and what is barely inside is leaving. */
const MISSED_OVERLAP_DEPTH = 1;

function havokMotionType(havok: HavokPhysicsWithBindings, motion: MotionType): HavokMotionType {
  switch (motion) {
    case "static":
      return havok.MotionType.STATIC;
    case "kinematic":
      return havok.MotionType.KINEMATIC;
    default:
      return havok.MotionType.DYNAMIC;
  }
}

/**
 * Direct 3D physics backend talking straight to `@babylonjs/havok` WASM (`HP_World_*`, `HP_Body_*`, `HP_Shape_*`,
 * `HP_Constraint_*`, `HP_QueryCollector_*`) with zero `@babylonjs/core` `NullEngine`, `Scene`, or `TransformNode`
 * overhead inside the game worker.
 */
export class HavokPhysicsBackend implements PhysicsBackend {
  readonly kind = "3d" as const;
  readonly supportsConstraints = true;
  readonly havok: HavokPhysicsWithBindings;
  readonly worldId: HP_WorldId;
  /** An impulse and its point as Havok reads them: it copies both during the call. */
  private readonly impulse: [number, number, number] = [0, 0, 0];
  private readonly impulsePoint: [number, number, number] = [0, 0, 0];
  private readonly bodies = new Map<string, BodyRecord>();
  /** Non-static bodies so `syncSteppedBodyTransforms` skips static level geometry in O(0). */
  private readonly activeMotionBodies = new Set<BodyRecord>();
  /** Each actor's live bodies, so `setContactReporting` reaches them without scanning every body. */
  private readonly bodiesByActor = new Map<string, Set<BodyRecord>>();
  private bodySeq = 0;
  private gravity: Readonly<Vec3>;
  /** A body was created or destroyed since the last step that ran: its trigger bookkeeping ends with a step. */
  private bodiesChanged = false;
  /** Bodies with a `mutationFailure`, so `assertUsable` scans `bodies` only when one exists. */
  private readonly failedBodies = new Set<BodyRecord>();
  private readonly colliders = new Map<string, ColliderRecord>();
  private readonly collidersByOwner = new Map<string, Set<ColliderRecord>>();
  private readonly triggerColliders = new Set<ColliderRecord>();
  /** Bodies with a collider that overlaps (`canOverlap`): one of every overlapping pair. */
  private readonly overlapBodies = new Set<BodyRecord>();
  /** Bodies that entered the world, or left and re-entered it, since the last step (`holdMissedOverlaps`). */
  private readonly enteredBodies = new Set<BodyRecord>();
  /**
   * Kinematic bodies that the coming step turns by more than a little, and where to. Havok turns a body by 2 sin(θ/2)
   * for an angle θ of up to about 40° a step: 0.8° short of 40°, and for good, as readback takes its pose for the actor's.
   */
  private readonly turningBodies = new FrameSet<BodyRecord>();
  /** Kinematic bodies whose `standIn` is in the world instead of them. */
  private readonly aheadBodies = new FrameSet<BodyRecord>();
  /** Colliders that block nothing (collide mask 0), opened to every query by `HavokQueries`. */
  private readonly queryHiddenColliders = new Set<ColliderRecord>();
  private readonly constraints = new Map<string, { desc: ConstraintDesc; jointId: HP_ConstraintId }>();
  private readonly bodyIdByHpId = new Map<number, string>();
  /** A kinematic target normalized in place before writing to Havok. */
  private readonly targetPose: PhysicsTransform = {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
  /** The pose last written to a native body (`setBodyPoseBeforeStep`): the call reads it and keeps nothing. */
  private readonly nativePose: [HavokVec3, HavokQuat] = [[0, 0, 0], [0, 0, 0, 1]];
  private readonly targetQTransform: [HavokVec3, HavokQuat] = [
    [0, 0, 0],
    [0, 0, 0, 1],
  ];
  /** Cached Float32Array view over `havok.HEAPU8.buffer` (recreated only if WASM memory grows). */
  private heapFloat32: Float32Array | null = null;
  private disposed = false;
  private colliderSeq = 0;
  /** The ideal step time last given to Havok; every step's length becomes the ideal before the step runs. */
  private idealStepTime: number;
  private readonly queries: HavokQueries;
  private readonly contacts: HavokContacts;
  private readonly characterControllers: HavokCharacters;

  private constructor(havok: HavokPhysicsWithBindings, worldId: HP_WorldId, fixedStepSeconds: number, gravity: Vec3) {
    this.havok = havok;
    this.gravity = { ...gravity };
    this.worldId = worldId;
    this.idealStepTime = fixedStepSeconds;
    this.queries = new HavokQueries({
      havok,
      worldId,
      bodies: this.bodies,
      bodyIdByHpId: this.bodyIdByHpId,
      collidersByOwner: this.collidersByOwner,
      triggerColliders: this.triggerColliders,
      queryHiddenColliders: this.queryHiddenColliders,
      isDisposed: () => this.disposed,
      assertUsable: () => this.assertUsable(),
    });
    this.characterControllers = new HavokCharacters({
      havok,
      worldId,
      bodies: this.bodies,
      bodyIdByHpId: this.bodyIdByHpId,
      constraints: this.constraints,
      assertUsable: () => this.assertUsable(),
      failMutation: (record, failure) => this.failMutation(record, failure),
      setBodyPoseBeforeStep: (record) => this.setBodyPoseBeforeStep(record),
      getBodyTransform: (bodyId) => this.getBodyTransform(bodyId),
      setBodyTargetTransform: (bodyId, transform) => this.setBodyTargetTransform(bodyId, transform),
      teleportBody: (bodyId, transform) => this.teleportBody(bodyId, transform),
      fixedStepSeconds,
    });
    this.contacts = new HavokContacts({
      havok,
      worldId,
      bodies: this.bodies,
      bodyIdByHpId: this.bodyIdByHpId,
    });
  }

  /** Load and compile the Havok module `create` uses, without creating a world. */
  static async preload(havokWasmUrl?: string): Promise<void> {
    await loadHavokModule(havokWasmUrl);
  }

  static async create(options: PhysicsBackendOptions): Promise<HavokPhysicsBackend> {
    const havok = await loadHavokModule(options.havokWasmUrl);
    const worldId = checkedValue(havok, havok.HP_World_Create(), "world creation");
    try {
      checked(havok, havok.HP_World_SetGravity(worldId, toHavokPoint(options.gravity)), "world gravity");
      const fixedStep = options.fixedStepSeconds !== undefined && options.fixedStepSeconds > 0
        ? Math.min(options.fixedStepSeconds, MAX_STEP_SECONDS) : DEFAULT_FIXED_STEP_SECONDS;
      checked(havok, havok.HP_World_SetIdealStepTime(worldId, fixedStep), "world ideal step time");
      checked(havok, havok.HP_World_SetSpeedLimit(worldId, toHavokLength(HAVOK_MAX_LINEAR_SPEED), HAVOK_MAX_ANGULAR_SPEED), "world speed limit");
      return new HavokPhysicsBackend(havok, worldId, fixedStep, options.gravity);
    } catch (error) {
      havok.HP_World_Release(worldId);
      throw error;
    }
  }

  /** Whether this backend has been disposed. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Number of native bodies currently registered in the Havok world. */
  get numBodies(): number {
    if (this.disposed) return 0;
    return checkedValue(this.havok, this.havok.HP_World_GetNumBodies(this.worldId), "world body count");
  }

  /** Native Havok body handle for `bodyId`, if live (for diagnostics and white-box tests). */
  getNativeBodyId(bodyId: string): [bigint] | null {
    return this.bodies.get(bodyId)?.hpBodyId ?? null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.queries.dispose();
    this.characterControllers.dispose();
    for (const record of this.bodies.values()) this.releaseAxisLock(record);
    this.turnLocks.clear();
    for (const record of this.constraints.values()) {
      disposeHavokConstraint(this.havok, record.jointId);
    }
    this.constraints.clear();
    this.colliders.clear();
    for (const record of this.bodies.values()) {
      this.disposeBodyRecord(record);
    }
    this.bodies.clear();
    this.activeMotionBodies.clear();
    this.bodiesByActor.clear();
    this.collidersByOwner.clear();
    this.triggerColliders.clear();
    this.overlapBodies.clear();
    this.enteredBodies.clear();
    this.turningBodies.clear();
    this.aheadBodies.clear();
    this.queryHiddenColliders.clear();
    this.failedBodies.clear();
    this.bodyIdByHpId.clear();
    this.contacts.clear();
    releaseHavokShape(this.havok, this.companion);
    this.companion = null;
    this.havok.HP_World_Release(this.worldId);
  }

  setGravity(gravity: Vec3): void {
    if (this.disposed) return;
    const { x, y, z } = this.gravity;
    if (gravity.x === x && gravity.y === y && gravity.z === z) return;
    checked(this.havok, this.havok.HP_World_SetGravity(this.worldId, toHavokPoint(gravity)), "world gravity");
    this.gravity = { ...gravity };
    for (const record of this.activeMotionBodies) {
      if (record.desc.motionType !== "dynamic" || record.desc.gravityScale === 0 || !record.inWorld) continue;
      checked(this.havok, this.havok.HP_Body_SetActivationState(record.hpBodyId, this.havok.ActivationState.ACTIVE), "gravity wake");
      this.markBodyAwake(record);
    }
  }

  createBody(desc: RigidBodyDesc): void {
    this.assertLive();
    if (this.bodies.has(desc.id))
      throw new Error(`Physics body already exists: ${desc.id}`);
    const transform = normalizedPhysicsPose(desc.transform);
    this.bodiesChanged = true;
    const hpBodyId = checkedValue(this.havok, this.havok.HP_Body_Create(), "body creation");
    let addedToWorld = false;
    try {
      checked(
        this.havok,
        this.havok.HP_Body_SetMotionType(hpBodyId, havokMotionType(this.havok, desc.motionType)),
        "body motion type",
      );
      checked(
        this.havok,
        this.havok.HP_Body_SetQTransform(hpBodyId, [
          toHavokPoint(transform.position),
          toHavokQuat(transform.rotation),
        ]),
        "body initial transform",
      );
      checked(this.havok, this.havok.HP_World_AddBody(this.worldId, hpBodyId, false), "world add body");
      addedToWorld = true;
      const worldTransformOffset = checkedValue(
        this.havok,
        this.havok.HP_Body_GetWorldTransformOffset(hpBodyId),
        "body transform offset",
      );
      const record: BodyRecord = {
        order: ++this.bodySeq,
        desc: { ...desc, transform },
        hpBodyId,
        pose: {
          position: new KeptVector(transform.position.x, transform.position.y, transform.position.z),
          rotation: new KeptRotation(transform.rotation.x, transform.rotation.y, transform.rotation.z, transform.rotation.w),
        },
        worldTransformOffset,
        inWorld: true,
        attachedShape: null,
        reach: null,
        turn: null,
        standIn: null,
        standsAhead: false,
        massProps: {
          mass: desc.motionType === "static" ? 0 : Math.max(desc.mass, 1e-6),
          lockRotation: desc.lockRotation === true && desc.motionType === "dynamic",
        },
        shapeMass: [[0, 0, 0], 1, [1, 1, 1], [0, 0, 0, 1]],
        reporting: desc.reportContacts !== false,
        colliders: new Map(),
        container: null,
        sleepStep: -1,
        sleeping: false,
        hitPaths: new Map(),
        lastBufferMatrix: null,
        movedLastStep: desc.motionType !== "static",
        uncertainShapes: new Set(),
      };
      this.applyBodyTuning(record);
      this.contacts.applyEventMask(record);
      this.bodies.set(desc.id, record);
      if (desc.motionType !== "static") this.activeMotionBodies.add(record);
      this.bodyIdByHpId.set(Number(hpBodyId[0]), desc.id);
      let owned = this.bodiesByActor.get(desc.actorId);
      if (!owned) this.bodiesByActor.set(desc.actorId, (owned = new Set()));
      owned.add(record);
      this.applyAxisLocks(record);
    } catch (error) {
      if (addedToWorld) this.havok.HP_World_RemoveBody(this.worldId, hpBodyId);
      this.havok.HP_Body_Release(hpBodyId);
      throw error;
    }
  }

  destroyBody(bodyId: string): void {
    const record = this.bodies.get(bodyId);
    if (!record) return;
    this.bodiesChanged = true;
    for (const [id, constraint] of this.constraints) {
      if (constraint.desc.bodyAId === bodyId || constraint.desc.bodyBId === bodyId) {
        this.destroyConstraint(id);
      }
    }
    this.contacts.retireTriggerPairs(record);
    for (const id of record.colliders.keys()) this.colliders.delete(id);
    this.characterControllers.destroyForBody(bodyId);
    this.turnLocks.delete(record);
    this.releaseAxisLock(record);
    this.disposeBodyRecord(record);
    this.bodies.delete(bodyId);
    this.enteredBodies.delete(record);
    this.turningBodies.delete(record);
    this.overlapBodies.delete(record);
    this.activeMotionBodies.delete(record);
    const owned = this.bodiesByActor.get(record.desc.actorId);
    if (owned?.delete(record) && !owned.size) this.bodiesByActor.delete(record.desc.actorId);
    this.contacts.forgetBody(record);
    this.failedBodies.delete(record);
  }

  setContactReporting(actorId: string, enabled: boolean): void {
    for (const record of this.bodiesByActor.get(actorId) ?? []) {
      this.contacts.requestReporting(record, enabled);
    }
  }

  createConstraint(input: ConstraintDesc): void {
    this.assertLive();
    const desc = copyConstraintDesc(input, this.kind);
    const a = this.bodies.get(desc.bodyAId);
    const b = this.bodies.get(desc.bodyBId);
    if (!a || !b) throw new Error("Constraint bodies must exist in the same physics world");
    this.assertHealthy(a);
    this.assertHealthy(b);
    const jointId = createHavokConstraint(this.havok, desc, a.hpBodyId, b.hpBodyId);
    const previous = this.constraints.get(desc.id);
    if (previous) disposeHavokConstraint(this.havok, previous.jointId);
    this.constraints.set(desc.id, { desc, jointId });
    this.markBodyAwake(a);
    this.markBodyAwake(b);
  }

  destroyConstraint(id: string): void {
    const record = this.constraints.get(id);
    if (!record) return;
    disposeHavokConstraint(this.havok, record.jointId);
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
    const pose = normalizedPhysicsPose(transform);
    const velocity = options.velocity;
    const record = this.bodies.get(bodyId);
    if (!record) return;
    this.assertHealthy(record);
    // A static body has no velocity to keep and nothing to wake.
    if (record.desc.motionType === "static" && !record.axisLock) {
      this.placeRecord(record, transform);
      this.contacts.refreshTriggerPairs([record]);
      return;
    }
    const previousPose: PhysicsTransform = {
      position: { ...record.pose.position },
      rotation: { ...record.pose.rotation },
    };
    const previousLinear = checkedValue(
      this.havok,
      this.havok.HP_Body_GetLinearVelocity(record.hpBodyId),
      "read linear velocity",
    );
    const previousAngular = checkedValue(
      this.havok,
      this.havok.HP_Body_GetAngularVelocity(record.hpBodyId),
      "read angular velocity",
    );
    const linear: HavokVec3 = velocity === "reset" ? ZERO_HAVOK_VEC3 : previousLinear;
    const angular: HavokVec3 = velocity === "reset" ? ZERO_HAVOK_VEC3 : previousAngular;
    record.pose.position.x = pose.position.x;
    record.pose.position.y = pose.position.y;
    record.pose.position.z = pose.position.z;
    record.pose.rotation.x = pose.rotation.x;
    record.pose.rotation.y = pose.rotation.y;
    record.pose.rotation.z = pose.rotation.z;
    record.pose.rotation.w = pose.rotation.w;
    try {
      this.teleportNativeBody(record);
      checked(this.havok, this.havok.HP_Body_SetLinearVelocity(record.hpBodyId, linear), "teleport linear velocity");
      checked(this.havok, this.havok.HP_Body_SetAngularVelocity(record.hpBodyId, angular), "teleport angular velocity");
      // Explicit teleports wake sleeping bodies, then restore ordinary simulation control.
      checked(
        this.havok,
        this.havok.HP_Body_SetActivationControl(record.hpBodyId, this.havok.ActivationControl.ALWAYS_ACTIVE),
        "teleport wake",
      );
      checked(
        this.havok,
        this.havok.HP_Body_SetActivationControl(record.hpBodyId, this.havok.ActivationControl.SIMULATION_CONTROLLED),
        "teleport restore activation",
      );
    } catch (error) {
      record.pose.position.x = previousPose.position.x;
      record.pose.position.y = previousPose.position.y;
      record.pose.position.z = previousPose.position.z;
      record.pose.rotation.x = previousPose.rotation.x;
      record.pose.rotation.y = previousPose.rotation.y;
      record.pose.rotation.z = previousPose.rotation.z;
      record.pose.rotation.w = previousPose.rotation.w;
      try {
        this.teleportNativeBody(record);
        checked(this.havok, this.havok.HP_Body_SetLinearVelocity(record.hpBodyId, previousLinear), "rollback linear velocity");
        checked(this.havok, this.havok.HP_Body_SetAngularVelocity(record.hpBodyId, previousAngular), "rollback angular velocity");
      } catch (rollbackError) {
        throw this.failMutation(
          record,
          new AggregateError([error, rollbackError], `Havok teleport rollback failed for ${bodyId}`),
        );
      }
      this.contacts.retireTriggerPairs(record);
      throw error;
    }
    record.desc.transform = pose;
    // A locked axis holds the teleported pose from now on.
    if (record.axisLock) this.applyAxisLocks(record);
    this.markBodyAwake(record);
    // World membership refresh drops native pairs without emitting exits.
    this.contacts.refreshTriggerPairs([record]);
    this.characterControllers.bodyTeleported(bodyId, pose.position);
  }

  setBodyTargetTransform(bodyId: string, transform: PhysicsTransform): void {
    const { position, rotation } = normalizePhysicsPoseInto(transform, this.targetPose);
    const record = this.bodies.get(bodyId);
    if (!record) return;
    this.assertHealthy(record);
    if (record.desc.motionType !== "kinematic") {
      throw new Error("Only kinematic bodies accept motion targets");
    }
    if (this.outrunsStep(record.pose, this.targetPose)) this.teleportBody(bodyId, transform, { velocity: "reset" });
    const targetPos = this.targetQTransform[0];
    const targetRot = this.targetQTransform[1];
    targetPos[0] = toHavokLength(position.x);
    targetPos[1] = toHavokLength(position.y);
    targetPos[2] = toHavokLength(position.z);
    targetRot[0] = rotation.x;
    targetRot[1] = rotation.y;
    targetRot[2] = rotation.z;
    targetRot[3] = rotation.w;
    checked(
      this.havok,
      this.havok.HP_Body_SetTargetQTransform(record.hpBodyId, this.targetQTransform),
      "kinematic target transform",
    );
    if (record.standsAhead) this.comeBack(record);
    const from = record.pose.rotation;
    if (Math.abs(rotation.x * from.x + rotation.y * from.y + rotation.z * from.z + rotation.w * from.w) < SMALL_TURN) {
      normalizePhysicsPoseInto(this.targetPose, (record.turn ??= { position: new KeptVector(), rotation: new KeptRotation() }));
      this.turningBodies.add(record);
    } else this.turningBodies.delete(record);
    this.markBodyAwake(record);
  }

  /** After the step: what `turningBodies` names stands where it was sent, not a little short of it. */
  private finishTurns(): void {
    if (this.turningBodies.size === 0) return;
    for (const record of this.turningBodies) {
      const { pose: { position: p, rotation: r } } = record, { position, rotation } = record.turn!;
      p.x = position.x; p.y = position.y; p.z = position.z;
      r.x = rotation.x; r.y = rotation.y; r.z = rotation.z; r.w = rotation.w;
      this.setBodyPoseBeforeStep(record);
    }
    this.turningBodies.clear();
  }

  /**
   * Whether a body would pass the world's speed limits on its way in one step. Havok stops it short, and what follows
   * its body (a child of an actor placed or turned at once) would stay behind for good.
   */
  private outrunsStep({ position: p, rotation: r }: PhysicsTransform, { position, rotation }: PhysicsTransform): boolean {
    // Not `Math.hypot`, which allocates: this runs for every moved body in every step.
    if ((position.x - p.x) ** 2 + (position.y - p.y) ** 2 + (position.z - p.z) ** 2 > (HAVOK_MAX_LINEAR_SPEED * this.idealStepTime) ** 2) return true;
    const halfTurn = Math.min(HAVOK_MAX_ANGULAR_SPEED * this.idealStepTime, Math.PI) / 2;
    return Math.abs(rotation.x * r.x + rotation.y * r.y + rotation.z * r.z + rotation.w * r.w) < Math.cos(halfTurn);
  }

  getBodyTransform(bodyId: string): PhysicsTransform | null {
    const out = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
    return this.readBodyTransform(bodyId, out) ? out : null;
  }

  readBodyTransform(bodyId: string, out: PhysicsTransform): boolean {
    const record = this.bodies.get(bodyId);
    if (!record) return false;
    out.position.x = record.pose.position.x;
    out.position.y = record.pose.position.y;
    out.position.z = record.pose.position.z;
    out.rotation.x = record.pose.rotation.x;
    out.rotation.y = record.pose.rotation.y;
    out.rotation.z = record.pose.rotation.z;
    out.rotation.w = record.pose.rotation.w;
    return true;
  }

  bodyReach(bodyId: string): number {
    const record = this.bodies.get(bodyId);
    return record ? this.queries.reach(record) : 0;
  }

  didBodyMoveLastStep(bodyId: string): boolean {
    const record = this.bodies.get(bodyId);
    return record !== undefined && record.desc.motionType !== "static" && record.movedLastStep;
  }

  readBodyLinearVelocity(bodyId: string, out: Vec3): boolean {
    const record = this.bodies.get(bodyId);
    if (!record) return false;
    const linear = checkedValue(this.havok, this.havok.HP_Body_GetLinearVelocity(record.hpBodyId), "read linear velocity");
    out.x = fromHavokLength(linear[0]);
    out.y = fromHavokLength(linear[1]);
    out.z = fromHavokLength(linear[2]);
    return true;
  }

  getBodyVelocity(bodyId: string): BodyVelocity | null {
    const record = this.bodies.get(bodyId);
    const transform = this.getBodyTransform(bodyId);
    if (!record || !transform) return null;
    const linear = checkedValue(this.havok, this.havok.HP_Body_GetLinearVelocity(record.hpBodyId), "read linear velocity");
    const angular = checkedValue(this.havok, this.havok.HP_Body_GetAngularVelocity(record.hpBodyId), "read angular velocity");
    const massProps = checkedValue(this.havok, this.havok.HP_Body_GetMassProperties(record.hpBodyId), "read mass properties");
    const com = fromHavokPoint(massProps[0]);
    const offset = rotateQuatVec(transform.rotation, com);
    return {
      linear: fromHavokPoint(linear),
      angular: { x: angular[0], y: angular[1], z: angular[2] },
      centerOfMass: {
        x: transform.position.x + offset.x,
        y: transform.position.y + offset.y,
        z: transform.position.z + offset.z,
      },
    };
  }

  setBodyAngularVelocity(bodyId: string, velocity: Vec3): void {
    if (![velocity.x, velocity.y, velocity.z].every(Number.isFinite)) {
      throw new Error("Angular velocity must be finite");
    }
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return;
    this.assertHealthy(record);
    checked(
      this.havok,
      this.havok.HP_Body_SetAngularVelocity(record.hpBodyId, toHavokVec3(velocity)),
      "set angular velocity",
    );
    this.markBodyAwake(record);
  }

  setBodyLinearVelocity(bodyId: string, velocity: Partial<Vec3>): void {
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return;
    const current = checkedValue(this.havok, this.havok.HP_Body_GetLinearVelocity(record.hpBodyId), "read linear velocity");
    const next: HavokVec3 = [current[0], current[1], current[2]];
    if (typeof velocity.x === "number" && Number.isFinite(velocity.x)) next[0] = toHavokLength(velocity.x);
    if (typeof velocity.y === "number" && Number.isFinite(velocity.y)) next[1] = toHavokLength(velocity.y);
    if (typeof velocity.z === "number" && Number.isFinite(velocity.z)) next[2] = toHavokLength(velocity.z);
    checked(this.havok, this.havok.HP_Body_SetLinearVelocity(record.hpBodyId, next), "set linear velocity");
    this.markBodyAwake(record);
  }

  addImpulse(bodyId: string, impulse: Vec3, strength = 1): void {
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return;
    const massProps = checkedValue(this.havok, this.havok.HP_Body_GetMassProperties(record.hpBodyId), "read mass properties");
    const offset = rotateQuatVec(record.pose.rotation, fromHavokPoint(massProps[0]));
    const location: HavokVec3 = toHavokPoint({
      x: record.pose.position.x + offset.x,
      y: record.pose.position.y + offset.y,
      z: record.pose.position.z + offset.z,
    });
    checked(
      this.havok,
      this.havok.HP_Body_ApplyImpulse(record.hpBodyId, location, toHavokPoint({
        x: impulse.x * strength,
        y: impulse.y * strength,
        z: impulse.z * strength,
      })),
      "apply impulse",
    );
    this.markBodyAwake(record);
  }

  addImpulseAtPoint(bodyId: string, impulse: Vec3, point: Vec3): void {
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return;
    if (!Number.isFinite(impulse.x) || !Number.isFinite(impulse.y) || !Number.isFinite(impulse.z) ||
      !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) return;
    checked(
      this.havok,
      this.havok.HP_Body_ApplyImpulse(record.hpBodyId, toHavokPointInto(point, this.impulsePoint), toHavokPointInto(impulse, this.impulse)),
      "apply impulse at point",
    );
    this.markBodyAwake(record);
  }

  getBodyImpulseResponse(bodyId: string, impulse: Vec3, point: Vec3) {
    const record = this.bodies.get(bodyId);
    if (!record || record.desc.motionType !== "dynamic") return null;
    const [com, rawMass, inertia, inertiaOri] = checkedValue(
      this.havok,
      this.havok.HP_Body_GetMassProperties(record.hpBodyId),
      "read mass properties",
    );
    const mass = rawMass ?? record.desc.mass;
    if (mass <= 0) return null;
    // Worked out in plain numbers, by the arithmetic of `rotateQuatVec`, `multiplyQuatsRaw` and `vec3Cross`: buoyancy asks for
    // every wetted support of every floating body each step, and only the answer is allocated.
    const { x: qx, y: qy, z: qz, w: qw } = record.pose.rotation, { position } = record.pose;
    const ox = com[0] / HAVOK_METRES_PER_UNIT, oy = com[1] / HAVOK_METRES_PER_UNIT, oz = com[2] / HAVOK_METRES_PER_UNIT;
    let tx = 2 * (qy * oz - qz * oy), ty = 2 * (qz * ox - qx * oz), tz = 2 * (qx * oy - qy * ox);
    const centerOfMass: Vec3 = {
      x: position.x + (ox + qw * tx + (qy * tz - qz * ty)),
      y: position.y + (oy + qw * ty + (qz * tx - qx * tz)),
      z: position.z + (oz + qw * tz + (qx * ty - qy * tx)),
    };
    // The principal axes in the world.
    const ix = inertiaOri[0], iy = inertiaOri[1], iz = inertiaOri[2], iw = inertiaOri[3];
    const ax = qw * ix + qx * iw + qy * iz - qz * iy, ay = qw * iy - qx * iz + qy * iw + qz * ix;
    const az = qw * iz + qx * iy - qy * ix + qz * iw, aw = qw * iw - qx * ix - qy * iy - qz * iz;
    const armX = point.x - centerOfMass.x, armY = point.y - centerOfMass.y, armZ = point.z - centerOfMass.z;
    const torqueX = armY * impulse.z - armZ * impulse.y, torqueY = armZ * impulse.x - armX * impulse.z, torqueZ = armX * impulse.y - armY * impulse.x;
    // Into those axes, by the inverse rotation.
    const cx = -ax, cy = -ay, cz = -az;
    tx = 2 * (cy * torqueZ - cz * torqueY); ty = 2 * (cz * torqueX - cx * torqueZ); tz = 2 * (cx * torqueY - cy * torqueX);
    const localX = torqueX + aw * tx + (cy * tz - cz * ty), localY = torqueY + aw * ty + (cz * tx - cx * tz), localZ = torqueZ + aw * tz + (cx * ty - cy * tx);
    // Havok reports principal inertia per unit mass, in square metres; zero means a locked axis.
    const spinX = inertia[0] > 0 ? localX / (mass * (inertia[0] / HAVOK_METRES_PER_UNIT / HAVOK_METRES_PER_UNIT)) : 0;
    const spinY = inertia[1] > 0 ? localY / (mass * (inertia[1] / HAVOK_METRES_PER_UNIT / HAVOK_METRES_PER_UNIT)) : 0;
    const spinZ = inertia[2] > 0 ? localZ / (mass * (inertia[2] / HAVOK_METRES_PER_UNIT / HAVOK_METRES_PER_UNIT)) : 0;
    tx = 2 * (ay * spinZ - az * spinY); ty = 2 * (az * spinX - ax * spinZ); tz = 2 * (ax * spinY - ay * spinX);
    return {
      linear: { x: impulse.x / mass, y: impulse.y / mass, z: impulse.z / mass },
      angular: {
        x: spinX + aw * tx + (ay * tz - az * ty),
        y: spinY + aw * ty + (az * tx - ax * tz),
        z: spinZ + aw * tz + (ax * ty - ay * tx),
      },
      centerOfMass,
    };
  }

  updateBody(bodyId: string, tuning: RigidBodyTuning): void {
    const record = this.bodies.get(bodyId);
    if (!record) return;
    const motionTypeChanged = tuning.motionType !== undefined && tuning.motionType !== record.desc.motionType;
    if (tuning.motionType) {
      record.desc.motionType = tuning.motionType;
      if (tuning.motionType === "static") this.activeMotionBodies.delete(record);
      else this.activeMotionBodies.add(record);
      this.contacts.noteReporter(record);
    }
    if (typeof tuning.mass === "number" && Number.isFinite(tuning.mass)) {
      record.desc.mass = tuning.mass;
    }
    if (typeof tuning.linearDamping === "number" && Number.isFinite(tuning.linearDamping)) {
      record.desc.linearDamping = tuning.linearDamping;
    }
    if (typeof tuning.angularDamping === "number" && Number.isFinite(tuning.angularDamping)) {
      record.desc.angularDamping = tuning.angularDamping;
    }
    if (typeof tuning.gravityScale === "number" && Number.isFinite(tuning.gravityScale)) {
      record.desc.gravityScale = tuning.gravityScale;
    }
    if (typeof tuning.lockRotation === "boolean") {
      record.desc.lockRotation = tuning.lockRotation;
    }
    const locksChanged = tuning.axisLocks !== undefined && !sameAxisLocks(tuning.axisLocks, record.desc.axisLocks);
    if (tuning.axisLocks) record.desc.axisLocks = tuning.axisLocks;
    if (motionTypeChanged) this.turningBodies.delete(record);
    // Havok drops the overlaps of a body whose type changes in the world, so it leaves for that and enters again.
    if (motionTypeChanged) this.removeWorldMembership(record);
    if (tuning.motionType) this.applyMotionType(record);
    if (motionTypeChanged) {
      this.restoreWorldMembership(record);
      this.contacts.refreshTriggerPairs([record]);
    }
    this.applyBodyTuning(record);
    if (locksChanged || tuning.motionType) this.applyAxisLocks(record);
    this.markBodyAwake(record);
  }

  /** A static body at the origin with no shape: the world end of every axis lock, while any body has one. */
  private lockAnchor: HP_BodyId | null = null;
  private lockedBodies = 0;

  /** Rebuild the body's axis lock at its current pose: none unless it is dynamic and locks an axis. */
  private applyAxisLocks(record: BodyRecord): void {
    this.releaseAxisLock(record);
    if (this.turnLocks.delete(record)) this.updateMassProperties(record);
    const locks = record.desc.axisLocks;
    if (record.desc.motionType !== "dynamic" || !locks || sameAxisLocks(locks, NO_AXIS_LOCKS)) return;
    // A joint holds two turns or three, but one alone it only holds while the body hardly turns about the others.
    const turn = soleLockedTurn(locks);
    if (turn) this.turnLocks.set(record, { axis: turn, heldAt: null });
    const joined = turn ? { ...locks, rotationX: false, rotationY: false, rotationZ: false } : locks;
    if (sameAxisLocks(joined, NO_AXIS_LOCKS)) return;
    const anchor = this.lockAnchor ?? this.createLockAnchor();
    record.axisLock = createHavokAxisLock(this.havok, anchor, record.hpBodyId, record.pose, joined);
    this.lockedBodies++;
  }

  /** Bodies that lock one turn alone, and the rotation at which their inertia last left that turn out. */
  private readonly turnLocks = new Map<BodyRecord, { axis: TurnAxis; heldAt: Quat | null }>();

  /**
   * Before a step: leaves the locked world axis out of what can turn each such body, so neither its spin nor a contact
   * turns it about that axis. The inertia is fixed to the body and the axis to the world, so it is set anew as the body
   * turns, and the spin with it: Havok lets a body that only gets new mass properties sleep as it spins. One that hardly
   * turns gets neither, as both would keep it from coming to rest.
   */
  private holdLockedTurns(): void {
    for (const [record, lock] of this.turnLocks) {
      const { rotation } = record.pose, { axis, heldAt } = lock;
      const spin = checkedValue(this.havok, this.havok.HP_Body_GetAngularVelocity(record.hpBodyId), "read angular velocity");
      const index = axis === "x" ? 0 : axis === "y" ? 1 : 2;
      const turned = !heldAt || Math.abs(heldAt.x * rotation.x + heldAt.y * rotation.y + heldAt.z * rotation.z + heldAt.w * rotation.w) < TURN_LOCK_COSINE;
      if (!turned && Math.abs(spin[index]!) < TURN_LOCK_SPIN) continue;
      if (turned) {
        const [center, mass, inertia, orientation] = record.shapeMass;
        const held = inertiaWithoutTurn(inertia, multiplyQuats(rotation, { x: orientation[0], y: orientation[1], z: orientation[2], w: orientation[3] }), axis);
        const local = multiplyQuats(conjugateQuat(rotation), held.frame);
        checked(this.havok, this.havok.HP_Body_SetMassProperties(record.hpBodyId,
          [center, mass, held.inertia, [local.x, local.y, local.z, local.w]]), "locked turn mass properties");
        lock.heldAt = { ...rotation };
      }
      spin[index] = 0;
      checked(this.havok, this.havok.HP_Body_SetAngularVelocity(record.hpBodyId, spin), "locked turn");
      if (turned) checked(this.havok, this.havok.HP_Body_SetActivationState(record.hpBodyId, this.havok.ActivationState.ACTIVE), "locked turn activation");
    }
  }

  private releaseAxisLock(record: BodyRecord): void {
    if (!record.axisLock) return;
    disposeHavokConstraint(this.havok, record.axisLock);
    record.axisLock = null;
    if (--this.lockedBodies > 0 || !this.lockAnchor) return;
    this.havok.HP_World_RemoveBody(this.worldId, this.lockAnchor);
    this.havok.HP_Body_Release(this.lockAnchor);
    this.lockAnchor = null;
  }

  private createLockAnchor(): HP_BodyId {
    const anchor = checkedValue(this.havok, this.havok.HP_Body_Create(), "axis lock anchor creation");
    try {
      checked(this.havok, this.havok.HP_Body_SetMotionType(anchor, havokMotionType(this.havok, "static")), "axis lock anchor motion type");
      checked(this.havok, this.havok.HP_Body_SetQTransform(anchor, [[0, 0, 0], [0, 0, 0, 1]]), "axis lock anchor transform");
      checked(this.havok, this.havok.HP_World_AddBody(this.worldId, anchor, false), "axis lock anchor world add");
    } catch (error) {
      this.havok.HP_Body_Release(anchor);
      throw error;
    }
    this.lockAnchor = anchor;
    return anchor;
  }

  createCollider(desc: ColliderDesc): void {
    this.applyColliderChanges(desc.bodyId, { upsert: [desc], remove: [] });
  }

  destroyCollider(colliderId: string): void {
    const collider = this.colliders.get(colliderId);
    if (collider) {
      this.applyColliderChanges(collider.desc.bodyId, { upsert: [], remove: [colliderId] });
    }
  }

  applyColliderChanges(bodyId: string, changes: ColliderChanges): void {
    this.assertLive();
    const upsert = changes.upsert.map(copyColliderDesc);
    if (new Set(upsert.map((desc) => desc.id)).size !== upsert.length) {
      throw new Error("Duplicate collider ID in transaction");
    }
    const remove = [...changes.remove];
    const record = this.bodies.get(bodyId);
    if (!record) return;
    this.assertHealthy(record);
    const next = new Map(record.colliders);
    for (const id of remove) next.delete(id);
    const provisional = new Set<HP_ShapeId>();
    let container: HP_ShapeId | null = null;
    let topologyChanged = remove.some((id) => record.colliders.has(id));
    try {
      for (const desc of upsert) {
        if (desc.bodyId !== bodyId) throw new Error("Collider transaction crosses body ownership");
        if (!isShape3D(desc.shape)) throw new Error("A 3D body cannot own a planar collider");
        const previous = this.colliders.get(desc.id);
        if (previous && previous.desc.bodyId !== bodyId) {
          throw new Error(`Collider belongs to another body: ${desc.id}`);
        }
        const sameGeometry = previous && sameColliderGeometry(previous.desc.shape, desc.shape);
        const shape = sameGeometry ? previous.shape : createHavokShape(this.havok, desc.shape);
        if (!sameGeometry) provisional.add(shape);
        let proxy: HP_ShapeId | undefined;
        if (needsOverlapProxy(desc)) {
          proxy = sameGeometry && previous.proxy ? previous.proxy : createHavokShape(this.havok, desc.shape);
          if (proxy !== previous?.proxy) provisional.add(proxy);
        }
        topologyChanged ||=
          !previous || !sameGeometry || !sameColliderPose(previous.desc, desc) || proxy !== previous.proxy;
        const membershipMask = desc.layer >>> 0;
        const collideMask = desc.isTrigger ? (desc.mask | (desc.overlapMask ?? 0)) >>> 0 : desc.mask >>> 0;
        const proxyCollideMask = (desc.overlapMask ?? 0) >>> 0;
        next.set(desc.id, { desc, shape, membershipMask, collideMask, proxyCollideMask, ...(proxy ? { proxy } : {}), seq: 0 });
      }
      if (
        topologyChanged &&
        next.size &&
        !(
          next.size === 1 &&
          !next.values().next().value!.proxy &&
          identityColliderPose(next.values().next().value!.desc)
        )
      ) {
        container = checkedValue(this.havok, this.havok.HP_Shape_CreateContainer(), "container creation");
        provisional.add(container);
        const children = [...next.values()].flatMap((child) => colliderShapes(child).map((shape) => ({ shape, desc: child.desc })));
        const { desc: first } = children[0]!;
        if (children.length === 1 && isTriangleShape(first.shape)) children.push({ shape: this.meshCompanion(), desc: first });
        for (const { shape, desc } of children) {
          checked(
            this.havok,
            this.havok.HP_Shape_AddChild(container, shape, [
              toHavokPoint(desc.translation!),
              toHavokQuat(desc.rotation!),
              [1, 1, 1],
            ]),
            "container add child",
          );
        }
      }
    } catch (error) {
      if (container) releaseHavokShape(this.havok, container);
      for (const shape of provisional) if (shape !== container) releaseHavokShape(this.havok, shape);
      throw error;
    }

    const oldAttachment = record.attachedShape;
    const linear = checkedValue(this.havok, this.havok.HP_Body_GetLinearVelocity(record.hpBodyId), "read linear velocity");
    const angular = checkedValue(this.havok, this.havok.HP_Body_GetAngularVelocity(record.hpBodyId), "read angular velocity");
    const attachment = container ?? next.values().next().value?.shape ?? null;
    /** The colliders whose overlaps end: those taken off, and those that answer other colliders differently now. */
    const retired = new Set(remove.filter((id) => record.colliders.has(id)));
    let changedContactPolicy = false;
    for (const desc of upsert) {
      const previous = record.colliders.get(desc.id)?.desc;
      if (!previous || (previous.isTrigger === desc.isTrigger && previous.layer === desc.layer && previous.mask === desc.mask &&
        (previous.overlapMask ?? 0) === (desc.overlapMask ?? 0) && previous.actorId === desc.actorId)) continue;
      changedContactPolicy = true;
      retired.add(desc.id);
    }

    // A body asleep on a slope must feel its new grip.
    const changedFriction = upsert.some((desc) => {
      const friction = record.colliders.get(desc.id)?.desc.friction;
      return friction !== undefined && friction !== desc.friction;
    });
    const reenters = changedContactPolicy || (changedFriction && record.desc.motionType !== "dynamic");

    try {
      // Havok never filters a pair it already holds again, so the body leaves the world under the old policy, which
      // also wakes what rests on it, and enters it under the new one.
      if (reenters) this.removeWorldMembership(record);
      if (topologyChanged) this.attachShape(record, attachment);
      for (const child of next.values()) this.applyColliderTuning(child);
      this.restoreWorldMembership(record);
      if (topologyChanged || upsert.some((desc) => record.colliders.get(desc.id)?.desc.isTrigger !== desc.isTrigger))
        this.applyBodyTuning(record, next);
      checked(this.havok, this.havok.HP_Body_SetLinearVelocity(record.hpBodyId, linear), "restore linear velocity");
      checked(this.havok, this.havok.HP_Body_SetAngularVelocity(record.hpBodyId, angular), "restore angular velocity");
      if (changedFriction && !reenters) checked(this.havok, this.havok.HP_Body_SetActivationState(record.hpBodyId, this.havok.ActivationState.ACTIVE), "friction wake");
    } catch (error) {
      try {
        if (topologyChanged) this.attachShape(record, oldAttachment);
        for (const child of record.colliders.values()) this.applyColliderTuning(child);
        this.restoreWorldMembership(record);
        this.applyBodyTuning(record);
        checked(this.havok, this.havok.HP_Body_SetLinearVelocity(record.hpBodyId, linear), "rollback linear velocity");
        checked(this.havok, this.havok.HP_Body_SetAngularVelocity(record.hpBodyId, angular), "rollback angular velocity");
      } catch (rollbackError) {
        for (const shape of provisional) record.uncertainShapes.add(shape);
        throw this.failMutation(
          record,
          new AggregateError([error, rollbackError], `Havok collider rollback failed for ${bodyId}`),
        );
      }
      if (topologyChanged || changedContactPolicy) this.contacts.retireTriggerPairs(record);
      else if (reenters) this.contacts.refreshTriggerPairs([record]);
      if (container) releaseHavokShape(this.havok, container);
      for (const shape of provisional) if (shape !== container) releaseHavokShape(this.havok, shape);
      throw error;
    }

    const oldColliders = record.colliders;
    const oldContainer = record.container;
    record.colliders = next;
    for (const [id, collider] of oldColliders) if (next.get(id) !== collider) this.unindexCollider(record, collider);
    for (const [id, collider] of next) if (oldColliders.get(id) !== collider) this.indexCollider(record, collider);
    record.hitPaths.clear();
    if (topologyChanged) record.container = container;
    if (canOverlap(record)) this.overlapBodies.add(record);
    else this.overlapBodies.delete(record);
    for (const id of oldColliders.keys()) this.colliders.delete(id);
    for (const [id, collider] of next) {
      collider.seq = ++this.colliderSeq;
      this.colliders.set(id, collider);
    }

    if (retired.size > 0) this.contacts.retireTriggerPairs(record, retired);
    else if (topologyChanged || reenters) this.contacts.refreshTriggerPairs([record]);
    if (topologyChanged && oldContainer) {
      releaseHavokShape(this.havok, oldContainer);
    }
    const liveShapes = new Set([...next.values()].flatMap((child) => colliderShapes(child)));
    for (const child of oldColliders.values()) {
      for (const shape of colliderShapes(child)) {
        if (!liveShapes.has(shape)) releaseHavokShape(this.havok, shape);
      }
    }
    this.markBodyAwake(record);
  }

  private companion: HP_ShapeId | null = null;

  /**
   * An inert shape, shared by every container that would hold a mesh alone: once a trigger meets such a mesh, Havok
   * 1.3.14 does not return from `HP_World_Step`. It meets nothing, weighs nothing and no query finds it.
   */
  private meshCompanion(): HP_ShapeId {
    if (this.companion) return this.companion;
    const shape = createHavokShape(this.havok, { kind: "sphere", radius: 0.1 });
    setShapeFilterMasks(this.havok, shape, 0, 0);
    checked(this.havok, this.havok.HP_Shape_SetDensity(shape, NEGLIGIBLE_DENSITY), "mesh companion density");
    return this.companion = shape;
  }

  private applyColliderTuning(collider: ColliderRecord): void {
    const havok = this.havok;
    const { desc, shape, proxy } = collider;
    checked(havok, havok.HP_Shape_SetTrigger(shape, desc.isTrigger), "shape trigger flag");
    checked(havok, havok.HP_Shape_SetDensity(shape, desc.isTrigger ? NEGLIGIBLE_DENSITY : SOLID_DENSITY), "shape density");
    checked(
      havok,
      havok.HP_Shape_SetMaterial(shape, [
        desc.friction,
        desc.friction,
        desc.restitution,
        havok.MaterialCombine.MINIMUM,
        havok.MaterialCombine.MAXIMUM,
      ]),
      "shape material",
    );
    const membershipMask = desc.layer >>> 0;
    const collideMask = desc.isTrigger ? (desc.mask | (desc.overlapMask ?? 0)) >>> 0 : desc.mask >>> 0;
    const proxyCollideMask = (desc.overlapMask ?? 0) >>> 0;
    collider.membershipMask = membershipMask;
    collider.collideMask = collideMask;
    collider.proxyCollideMask = proxyCollideMask;
    if (collideMask === 0) this.queryHiddenColliders.add(collider);
    else this.queryHiddenColliders.delete(collider);
    checked(havok, havok.HP_Shape_SetFilterInfo(shape, [membershipMask, collideMask]), "shape filter");
    if (!proxy) return;
    checked(havok, havok.HP_Shape_SetTrigger(proxy, true), "proxy trigger flag");
    checked(havok, havok.HP_Shape_SetDensity(proxy, NEGLIGIBLE_DENSITY), "proxy density");
    checked(
      havok,
      havok.HP_Shape_SetFilterInfo(proxy, [membershipMask, proxyCollideMask]),
      "proxy filter",
    );
  }

  listDebugColliders() {
    return listDebugCollidersFromRecords(this.colliders.values(), (bodyId) => this.getBodyTransform(bodyId));
  }

  pollContacts(): PhysicsContactEvent[] {
    return this.contacts.poll();
  }

  get idle(): boolean {
    return this.bodies.size === 0 && !this.bodiesChanged;
  }

  step(dt: number): void {
    this.assertUsable();
    if (dt <= 0) return;
    const stepTime = Math.min(dt, MAX_STEP_SECONDS);
    // Havok tunes its solver to the ideal step time, so a step of another length (time dilation) must announce it.
    if (stepTime !== this.idealStepTime) {
      checked(this.havok, this.havok.HP_World_SetIdealStepTime(this.worldId, stepTime), "world ideal step time");
      this.idealStepTime = stepTime;
    }
    for (const record of this.aheadBodies) this.comeBack(record);
    // No caller code runs until `step` returns, so no mutation interleaves with the native step.
    try {
      if (this.turnLocks.size > 0) this.holdLockedTurns();
      checked(this.havok, this.havok.HP_World_Step(this.worldId, stepTime), "world step");
      this.syncSteppedBodyTransforms();
      this.finishTurns();
      this.contacts.drainNativeEvents();
      const heard = this.contacts.touchesHeard();
      for (const record of this.activeMotionBodies) {
        if (record.desc.motionType !== "kinematic" || !(heard || record.reporting)) continue;
        this.touchingBody = record;
        this.queries.kinematicTouches(record, this.recordTouch);
      }
      this.contacts.repeatRestingHits();
      this.contacts.releaseHeldOverlaps(this.stillOverlap);
      if (this.enteredBodies.size > 0) this.holdMissedOverlaps();
    } finally {
      this.contacts.nativeStepEnded();
    }
    this.contacts.endUnconfirmedTriggerPairs();
    this.contacts.applyPendingReporting();
    this.bodiesChanged = false;
  }

  lineTrace(start: Vec3, end: Vec3, options?: LineTraceOptions): HitResult {
    return this.queries.lineTrace(start, end, options);
  }

  sphereOverlap(center: Vec3, radius: number, options?: LineTraceOptions): OverlapResult {
    return this.queries.sphereOverlap(center, radius, options);
  }

  shapeSweep(
    shape: ColliderDesc["shape"],
    start: PhysicsTransform,
    end: PhysicsTransform,
    options?: LineTraceOptions,
  ): HitResult {
    return this.queries.shapeSweep(shape, start, end, options);
  }

  createSphereSweep(radius: number): SphereSweepQuery {
    return this.queries.createSphereSweep(radius);
  }

  setCharacterOpenings(openings: readonly CharacterOpening[]): void {
    this.characterControllers.openings = openings;
  }

  createCharacterController(desc: CharacterControllerDesc): void {
    this.characterControllers.createCharacterController(desc);
  }

  destroyCharacterController(id: string): void {
    this.characterControllers.destroyCharacterController(id);
  }

  moveCharacter(
    id: string,
    translation: Vec3,
    dt: number,
    startPose?: PhysicsTransform,
    ride?: CharacterRide | null,
  ): CharacterMovementResult | null {
    return this.characterControllers.moveCharacter(id, translation, dt, startPose, ride);
  }

  leaveGround(id: string): void { this.characterControllers.leaveGround(id); }

  characterSupport(id: string): { bodyId: string; colliderId: string | null } | null {
    return this.characterControllers.characterSupport(id);
  }

  /** The kinematic body `kinematicTouches` is reporting for, and its callback (one per backend, no allocation). */
  private touchingBody!: BodyRecord;
  private readonly recordTouch = (other: BodyRecord, touched: ColliderRecord, own: ColliderRecord, point: Vec3, normal: Vec3): void =>
    this.contacts.recordTouch(other, touched, this.touchingBody, own, point, normal);

  /** A held pair that did not move still overlaps: a body that re-enters the world is held anew. */
  private readonly stillOverlap = (a: BodyRecord, colliderA: ColliderRecord, b: BodyRecord, colliderB: ColliderRecord): boolean =>
    (!a.movedLastStep && !b.movedLastStep) || this.queries.overlap(a, colliderA, b, colliderB, 0);

  /**
   * Havok raises no trigger event for bodies that overlap from the moment one of them enters the world while the other
   * sleeps in contact with something, or while they move apart (from about 1 m/s deep inside, 10 cm/s near the edge):
   * a blast around crates at rest on the ground or someone running away, or the range of a chaser, whose static body
   * re-enters every step to follow it. It does once they wake, stop or turn, and for every later crossing; until then
   * the contacts hold the overlap. Runs only after a step that a body entered.
   */
  private holdMissedOverlaps(): void {
    const entered = this.enteredBodies;
    if (this.overlapBodies.size > 0) {
      // Of an overlapping pair one body is a trigger and one is not static. A trigger that entered finds its pairs
      // itself, so another body looks only among those that did not.
      const triggers = [...this.overlapBodies].filter((record) => !entered.has(record));
      let near: PlacedBodies<BodyRecord> | undefined, looseNear: typeof near, loose: typeof near;
      for (const record of entered) {
        const fixed = record.desc.motionType === "static";
        if (!this.overlapBodies.has(record)) {
          this.holdMissedNear(record, fixed
            ? looseNear ??= this.placed(triggers.filter(({ desc }) => desc.motionType !== "static"))
            : near ??= this.placed(triggers));
        } else if (fixed) this.holdMissedNear(record, loose ??= this.placed([...this.activeMotionBodies]));
        else this.holdMissed(record);
      }
    }
    entered.clear();
  }

  /** `records` as they stand now, for up to every body that entered to look among. */
  private placed(records: BodyRecord[]): PlacedBodies<BodyRecord> {
    return new PlacedBodies(
      records.map((record) => ({ record, position: record.pose.position, reach: this.queries.reach(record) })),
      this.enteredBodies.size,
    );
  }

  private holdMissedNear(record: BodyRecord, others: PlacedBodies<BodyRecord>): void {
    others.forEachNear(record.pose.position, this.queries.reach(record), (other) => {
      // The one with fewer shapes asks fewer times, and the smaller one meets fewer others.
      const ownFirst = (record.colliders.size - other.colliders.size || this.queries.reach(record) - this.queries.reach(other)) <= 0;
      this.holdMissed(ownFirst ? record : other, ownFirst ? other : record);
    });
  }

  /** Holds the overlaps of `record`, with `other` alone when given, that no native entry opened. */
  private holdMissed(record: BodyRecord, other?: BodyRecord): void {
    if (other && this.contacts.allOverlapsOpen(record, other)) return;
    this.queries.overlapping(record, MISSED_OVERLAP_DEPTH, (own, found, met) => {
      if ((!other || found === other) && !this.contacts.overlapOpen(own, met)) this.contacts.holdOverlap(record, own, found, met);
    });
  }

  private markBodyAwake(record: BodyRecord): void {
    // Equal to nothing, so the next step reads the pose again into the same array.
    if (record.lastBufferMatrix) record.lastBufferMatrix[0] = NaN;
    record.movedLastStep = record.desc.motionType !== "static";
  }

  placeBodies(placements: readonly BodyPlacement[]): void {
    const placed: BodyRecord[] = [], failures: unknown[] = [];
    for (const { bodyId, transform } of placements) {
      const record = this.bodies.get(bodyId);
      if (!record) continue;
      // One that cannot be placed does not keep the others where they were.
      try {
        if (record.desc.motionType === "dynamic" || record.axisLock) {
          this.teleportBody(bodyId, transform);
          if (record.desc.motionType === "kinematic") this.setBodyTargetTransform(bodyId, transform);
          continue;
        }
        this.assertHealthy(record);
        this.placeRecord(record, transform);
        placed.push(record);
      } catch (error) {
        failures.push(error);
      }
    }
    this.contacts.refreshTriggerPairs(placed);
    if (failures.length > 0) throw failures.length === 1 ? failures[0] : new AggregateError(failures, `Havok could not place ${failures.length} bodies`);
  }

  /**
   * Havok keeps where bodies are for its queries only as they enter the world or are stepped, and one that leaves it loses
   * its contacts: what it carries slides off. So the body stays in the world, natively far away, and its stand-in enters
   * at the new pose.
   */
  standAhead(placements: readonly BodyPlacement[]): void {
    for (const placement of placements) {
      const record = this.bodies.get(placement.bodyId);
      if (!record) continue;
      this.assertHealthy(record);
      if (record.desc.motionType !== "kinematic" || !record.attachedShape || !record.inWorld) { this.placeBodies([placement]); continue; }
      const standIn = (record.standIn ??= this.createStandIn(record.desc.id, record.attachedShape));
      normalizePhysicsPoseInto(placement.transform, record.pose);
      if (record.standsAhead) checked(this.havok, this.havok.HP_World_RemoveBody(this.worldId, standIn), "stand-in removal");
      checked(this.havok, this.havok.HP_Body_SetQTransform(standIn, this.toNativePose(record.pose)), "stand-in pose");
      checked(this.havok, this.havok.HP_World_AddBody(this.worldId, standIn, false), "stand-in insertion");
      if (record.standsAhead) continue;
      checked(this.havok, this.havok.HP_Body_SetQTransform(record.hpBodyId, AWAY), "stand-in exchange");
      record.standsAhead = true;
      this.aheadBodies.add(record);
    }
  }

  standBack(placements: readonly BodyPlacement[]): void {
    for (const placement of placements) {
      const record = this.bodies.get(placement.bodyId);
      if (!record?.standsAhead) { this.placeBodies([placement]); continue; }
      normalizePhysicsPoseInto(placement.transform, record.pose);
      this.comeBack(record);
    }
  }

  /** The body itself is at its pose again, and its stand-in gone. */
  private comeBack(record: BodyRecord): void {
    record.standsAhead = false;
    this.aheadBodies.delete(record);
    checked(this.havok, this.havok.HP_World_RemoveBody(this.worldId, record.standIn!), "stand-in removal");
    this.setBodyPoseBeforeStep(record);
  }

  private createStandIn(bodyId: string, shape: HP_ShapeId): HP_BodyId {
    const standIn = checkedValue(this.havok, this.havok.HP_Body_Create(), "stand-in creation");
    checked(this.havok, this.havok.HP_Body_SetMotionType(standIn, havokMotionType(this.havok, "static")), "stand-in motion type");
    checked(this.havok, this.havok.HP_Body_SetShape(standIn, shape), "stand-in shape");
    this.bodyIdByHpId.set(Number(standIn[0]), bodyId);
    return standIn;
  }

  private releaseStandIn(record: BodyRecord): void {
    if (!record.standIn) return;
    if (record.standsAhead) this.comeBack(record);
    this.bodyIdByHpId.delete(Number(record.standIn[0]));
    this.havok.HP_Body_Release(record.standIn);
    record.standIn = null;
  }

  /**
   * A kinematic or static body at `transform`, at rest: a target at the pose it stands at replaces whatever velocity a
   * kinematic one had, and its return to the world wakes it, so neither is read, restored or asked for. The caller
   * refreshes its trigger pairs.
   */
  private placeRecord(record: BodyRecord, transform: PhysicsTransform): void {
    const { pose } = record, { position: p, rotation: r } = pose;
    const px = p.x, py = p.y, pz = p.z, rx = r.x, ry = r.y, rz = r.z, rw = r.w;
    normalizePhysicsPoseInto(transform, pose);
    try {
      this.teleportNativeBody(record);
      if (record.desc.motionType === "kinematic") {
        checked(this.havok, this.havok.HP_Body_SetTargetQTransform(record.hpBodyId, this.nativePose), "kinematic target transform");
      }
    } catch (error) {
      p.x = px; p.y = py; p.z = pz;
      r.x = rx; r.y = ry; r.z = rz; r.w = rw;
      try {
        this.teleportNativeBody(record);
      } catch (rollbackError) {
        throw this.failMutation(record, new AggregateError([error, rollbackError], `Havok placement rollback failed for ${record.desc.id}`));
      }
      this.contacts.retireTriggerPairs(record);
      throw error;
    }
    const at = record.desc.transform;
    at.position.x = p.x; at.position.y = p.y; at.position.z = p.z;
    at.rotation.x = r.x; at.rotation.y = r.y; at.rotation.z = r.z; at.rotation.w = r.w;
    this.characterControllers.bodyTeleported(record.desc.id, p);
  }

  /**
   * Read every non-static stepped body's pose directly from Havok's world body buffer (`HP_World_GetBodyBuffer` +
   * `HP_Body_GetWorldTransformOffset`) with zero per-body WASM calls and zero allocations.
   * When a body's 12 raw matrix floats are bit-identical to the previous step, skips quaternion extraction
   * and marks `movedLastStep = false` so `PhysicsReadback` can skip resting/sleeping bodies too.
   */
  private syncSteppedBodyTransforms(): void {
    if (this.activeMotionBodies.size === 0) return;
    const [res, bufferAddress] = this.havok.HP_World_GetBodyBuffer(this.worldId);
    const canReadBuffer = res === this.havok.Result.RESULT_OK && bufferAddress !== 0;
    if (canReadBuffer && this.heapFloat32?.buffer !== this.havok.HEAPU8.buffer) {
      this.heapFloat32 = new Float32Array(this.havok.HEAPU8.buffer);
    }
    const heap = this.heapFloat32;
    for (const record of this.activeMotionBodies) {
      if (!record.inWorld) {
        record.movedLastStep = false;
        continue;
      }
      const start = bufferAddress + record.worldTransformOffset;
      if (canReadBuffer && heap && start % 4 === 0) {
        const m = start >> 2;
        const m0 = heap[m]!, m1 = heap[m + 1]!, m2 = heap[m + 2]!;
        const m4 = heap[m + 4]!, m5 = heap[m + 5]!, m6 = heap[m + 6]!;
        const m8 = heap[m + 8]!, m9 = heap[m + 9]!, m10 = heap[m + 10]!;
        const m12 = heap[m + 12]!, m13 = heap[m + 13]!, m14 = heap[m + 14]!;
        let prev = record.lastBufferMatrix;
        if (
          prev !== null &&
          prev[0] === m0 && prev[1] === m1 && prev[2] === m2 &&
          prev[3] === m4 && prev[4] === m5 && prev[5] === m6 &&
          prev[6] === m8 && prev[7] === m9 && prev[8] === m10 &&
          prev[9] === m12 && prev[10] === m13 && prev[11] === m14
        ) {
          record.movedLastStep = false;
          continue;
        }
        if (prev === null) {
          prev = new Float32Array(12);
          record.lastBufferMatrix = prev;
        }
        prev[0] = m0; prev[1] = m1; prev[2] = m2;
        prev[3] = m4; prev[4] = m5; prev[5] = m6;
        prev[6] = m8; prev[7] = m9; prev[8] = m10;
        prev[9] = m12; prev[10] = m13; prev[11] = m14;
        readBodyBufferTransform(heap, m, record.pose);
        record.movedLastStep = true;
      } else {
        record.lastBufferMatrix = null;
        const [qRes, [pos, rot]] = this.havok.HP_Body_GetQTransform(record.hpBodyId);
        if (qRes === this.havok.Result.RESULT_OK) {
          const p = record.pose.position;
          const r = record.pose.rotation;
          const x = fromHavokLength(pos[0]), y = fromHavokLength(pos[1]), z = fromHavokLength(pos[2]);
          const changed =
            p.x !== x || p.y !== y || p.z !== z ||
            r.x !== rot[0] || r.y !== rot[1] || r.z !== rot[2] || r.w !== rot[3];
          p.x = x; p.y = y; p.z = z;
          r.x = rot[0]; r.y = rot[1]; r.z = rot[2]; r.w = rot[3];
          record.movedLastStep = changed || record.movedLastStep;
        }
      }
    }
  }

  private removeWorldMembership(record: BodyRecord): void {
    if (record.standsAhead) this.comeBack(record);
    if (!record.inWorld) return;
    checked(this.havok, this.havok.HP_World_RemoveBody(this.worldId, record.hpBodyId), "query membership removal");
    record.inWorld = false;
  }

  private restoreWorldMembership(record: BodyRecord): void {
    if (record.inWorld) return;
    checked(this.havok, this.havok.HP_World_AddBody(this.worldId, record.hpBodyId, false), "query membership insertion");
    record.inWorld = true;
    this.enteredBodies.add(record);
    record.worldTransformOffset = checkedValue(
      this.havok,
      this.havok.HP_Body_GetWorldTransformOffset(record.hpBodyId),
      "body transform offset",
    );
  }

  /**
   * Retire native contact pairs while the original shape is still attached (prevents Havok 1.3.14 hangs when
   * replacing an overlapping compound in-world), attach `shape`, and re-add the body.
   */
  private attachShape(record: BodyRecord, shape: HP_ShapeId | null): void {
    this.removeWorldMembership(record);
    checked(
      this.havok,
      this.havok.HP_Body_SetShape(record.hpBodyId, shape ?? NULL_SHAPE_ID),
      "native shape attachment",
    );
    record.attachedShape = shape;
    record.reach = null;
    this.releaseStandIn(record);
    this.updateMassProperties(record);
    this.restoreWorldMembership(record);
  }

  /** Write `record.pose` into Havok without removing world membership (preserves active contacts). */
  private setBodyPoseBeforeStep(record: BodyRecord): void {
    checked(this.havok, this.havok.HP_Body_SetQTransform(record.hpBodyId, this.toNativePose(record.pose)), "native body teleport");
    this.markBodyAwake(record);
  }

  /** `nativePose`, written over. */
  private toNativePose({ position, rotation }: PhysicsTransform): [HavokVec3, HavokQuat] {
    const [at, turn] = this.nativePose;
    at[0] = toHavokLength(position.x);
    at[1] = toHavokLength(position.y);
    at[2] = toHavokLength(position.z);
    turn[0] = rotation.x;
    turn[1] = rotation.y;
    turn[2] = rotation.z;
    turn[3] = rotation.w;
    return this.nativePose;
  }

  /** Update `record.pose` and refresh Havok's query broadphase immediately via remove/re-add. */
  private teleportNativeBody(record: BodyRecord): void {
    this.turningBodies.delete(record);
    this.setBodyPoseBeforeStep(record);
    this.removeWorldMembership(record);
    this.restoreWorldMembership(record);
  }

  private indexCollider(record: BodyRecord, collider: ColliderRecord): void {
    const owner = collider.desc.actorId ?? record.desc.actorId;
    let owned = this.collidersByOwner.get(owner);
    if (!owned) this.collidersByOwner.set(owner, (owned = new Set()));
    owned.add(collider);
    if (collider.desc.isTrigger) this.triggerColliders.add(collider);
  }

  private unindexCollider(record: BodyRecord, collider: ColliderRecord): void {
    const owner = collider.desc.actorId ?? record.desc.actorId;
    const owned = this.collidersByOwner.get(owner);
    if (owned?.delete(collider) && !owned.size) this.collidersByOwner.delete(owner);
    this.triggerColliders.delete(collider);
    this.queryHiddenColliders.delete(collider);
  }

  private applyMotionType(record: BodyRecord): void {
    checked(
      this.havok,
      this.havok.HP_Body_SetMotionType(record.hpBodyId, havokMotionType(this.havok, record.desc.motionType)),
      "body motion type",
    );
  }

  /** `colliders`: the set the body is getting, while `applyColliderChanges` has not recorded it yet. */
  private applyBodyTuning(record: BodyRecord, colliders: ReadonlyMap<string, ColliderRecord> = record.colliders): void {
    checked(this.havok, this.havok.HP_Body_SetLinearDamping(record.hpBodyId, record.desc.linearDamping), "linear damping");
    checked(this.havok, this.havok.HP_Body_SetAngularDamping(record.hpBodyId, record.desc.angularDamping), "angular damping");
    checked(this.havok, this.havok.HP_Body_SetGravityFactor(record.hpBodyId, record.desc.gravityScale), "gravity factor");
    record.massProps.mass = record.desc.motionType === "static" ? 0 : Math.max(record.desc.mass, 1e-6);
    record.massProps.lockRotation = record.desc.lockRotation === true && record.desc.motionType === "dynamic";
    this.updateMassProperties(record, colliders);
  }

  /** The authored mass, spread as the body's solid shapes are; triggers weigh nothing. */
  private updateMassProperties(record: BodyRecord, colliders: ReadonlyMap<string, ColliderRecord> = record.colliders): void {
    let computed: MassProperties = [[0, 0, 0], 1, [1, 1, 1], [0, 0, 0, 1]];
    const shapeRes = this.havok.HP_Body_GetShape(record.hpBodyId);
    let solid = false;
    for (const collider of colliders.values()) solid ||= !collider.desc.isTrigger;
    if (solid && shapeRes[0] === this.havok.Result.RESULT_OK && shapeRes[1][0] !== 0n) {
      const shapeMass = this.havok.HP_Shape_BuildMassProperties(shapeRes[1]);
      if (shapeMass[0] === this.havok.Result.RESULT_OK) {
        computed = shapeMass[1];
      }
    }
    const next: MassProperties = [
      computed[0],
      record.massProps.mass,
      record.massProps.lockRotation ? [0, 0, 0] : computed[2],
      computed[3],
    ];
    checked(this.havok, this.havok.HP_Body_SetMassProperties(record.hpBodyId, next), "mass properties");
    record.shapeMass = next;
    const lock = this.turnLocks.get(record);
    if (lock) lock.heldAt = null;
  }

  private disposeBodyRecord(record: BodyRecord): void {
    this.releaseStandIn(record);
    this.bodyIdByHpId.delete(Number(record.hpBodyId[0]));
    if (record.inWorld) {
      this.havok.HP_World_RemoveBody(this.worldId, record.hpBodyId);
      record.inWorld = false;
    }
    this.havok.HP_Body_Release(record.hpBodyId);
    if (record.container) releaseHavokShape(this.havok, record.container);
    // Partition uncertain containers vs child shapes before releasing either so containers release first without double-freeing.
    const uncertainContainers: HP_ShapeId[] = [];
    const uncertainChildren: HP_ShapeId[] = [];
    for (const shape of record.uncertainShapes) {
      const typeRes = this.havok.HP_Shape_GetType(shape);
      if (typeRes[0] === this.havok.Result.RESULT_OK && typeRes[1] === this.havok.ShapeType.CONTAINER) {
        uncertainContainers.push(shape);
      } else {
        uncertainChildren.push(shape);
      }
    }
    for (const shape of uncertainContainers) releaseHavokShape(this.havok, shape);
    for (const collider of record.colliders.values()) {
      for (const shape of colliderShapes(collider)) releaseHavokShape(this.havok, shape);
    }
    for (const shape of uncertainChildren) releaseHavokShape(this.havok, shape);
    record.uncertainShapes.clear();
    for (const collider of record.colliders.values()) this.unindexCollider(record, collider);
    record.colliders.clear();
  }

  private assertHealthy(record: BodyRecord): void {
    if (record.mutationFailure) throw record.mutationFailure;
  }

  private failMutation(record: BodyRecord, failure: Error): Error {
    record.mutationFailure = failure;
    this.failedBodies.add(record);
    return failure;
  }

  /** Throws when the backend is disposed or a failed rollback left a body unusable. */
  private assertUsable(): void {
    this.assertLive();
    if (this.failedBodies.size > 0) {
      for (const record of this.bodies.values()) this.assertHealthy(record);
    }
  }

  private assertLive(): void {
    if (this.disposed) throw new Error("HavokPhysicsBackend is disposed");
  }
}
