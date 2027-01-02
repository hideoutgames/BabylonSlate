import type {
  ContactPoint,
  HavokPhysicsWithBindings,
  HP_BodyId,
  HP_CollectorId,
  HP_ShapeId,
  HP_WorldId,
} from "@babylonjs/havok";
import { UNITS_PER_METRE } from "@haptic/core";
import {
  DEFAULT_CHARACTER_HEIGHT, DEFAULT_CHARACTER_RADIUS,
  type CharacterControllerDesc, type CharacterMovementResult, type CharacterRide, type CharacterOpening, type ConstraintDesc, type PhysicsTransform, type Vec3,
} from "./types";
import { normalizedPhysicsPose } from "./collider-validation";
import { rotateQuatVec } from "./collider-bake";
import { bodiesCarriedBy } from "./carried-bodies";
import {
  characterLimits,
  CharacterSolver,
  keptFooting,
  newCapsule,
  type CharacterFooting,
  type CharacterKnows,
  type CharacterLimits,
  type CharacterQueries,
  type CharacterSurface,
  TELEPORT_EPS,
} from "./character-solver";
import {
  releaseHavokShape,
  setShapeFilterMasks,
  type BodyRecord,
} from "./havok-records";
import {
  checked,
  checkedValue,
  conjugateQuat,
  fromHavokLength,
  fromHavokPoint,
  IDENTITY_HAVOK_QUAT,
  toHavokLength,
  toHavokPoint,
  vec3Cross,
} from "./havok-wasm-memory";

type CharacterRecord = {
  desc: CharacterControllerDesc;
  shape: HP_ShapeId;
  radius: number;
  halfSegment: number;
  limits: CharacterLimits;
  footing: CharacterFooting;
  /** The body its last move ended on, and the shape of it. */
  supportBody: string | null;
  supportShape: HP_ShapeId | null;
  /** Where its last move ended, or a teleport put it. */
  position: Vec3;
  filterLayer: number;
  filterMask: number;
};

/** Hits one character query asks for. */
const MAX_HITS = 16;
/** Two contact points closer than this are one (0.1 mm). */
const SAME_POINT = 1e-4 * UNITS_PER_METRE;
/** The capsule's centre when the controller names none: the body's origin. */
const NO_CENTER: Readonly<Vec3> = { x: 0, y: 0, z: 0 };
/** Character solves shorter than this push bodies as if they took the fixed physics step (a discrete move with dt 0). */
const MIN_CHARACTER_SOLVE_DT = 1e-3;
/** Share of the relative approach speed a push removes, and the penetration recovery rate (Babylon's controller). */
const PUSH_DAMP_FACTOR = 0.9;
const PUSH_RECOVERY_TAU = 0.4;

/** A dynamic body the character touched during one solve, pushed once the solve ends. */
type CharacterContact = {
  bodyId: HP_BodyId;
  position: Vec3;
  /** Unit surface normal of the touched body, pointing at the character. */
  normal: Vec3;
  /** Separation along the normal; negative while penetrating. */
  distance: number;
};

/** What character movement reads from and calls on the backend that owns the world. */
export interface HavokCharacterHost {
  readonly havok: HavokPhysicsWithBindings;
  readonly worldId: HP_WorldId;
  readonly bodies: ReadonlyMap<string, BodyRecord>;
  readonly bodyIdByHpId: ReadonlyMap<number, string>;
  readonly constraints: ReadonlyMap<string, { readonly desc: ConstraintDesc }>;
  assertUsable(): void;
  failMutation(record: BodyRecord, failure: Error): Error;
  setBodyPoseBeforeStep(record: BodyRecord): void;
  getBodyTransform(bodyId: string): PhysicsTransform | null;
  setBodyTargetTransform(bodyId: string, transform: PhysicsTransform): void;
  teleportBody(bodyId: string, transform: PhysicsTransform): void;
  /** The project's fixed physics step, which a discrete move pushes bodies as. */
  readonly fixedStepSeconds: number;
}

/** How far before an opening's plane, and in from its edges, what it is set in still counts as behind it (1 cm). */
const OPENING_SKIN = 1;

/**
 * Direct Havok WASM character controllers: owns one native capsule `HP_ShapeId` per controller (zero extra bodies or
 * Babylon `TransformNode`s) and answers `CharacterSolver`'s queries through `HP_World_ShapeProximityWithCollector` and
 * `HP_World_ShapeCastWithCollector`. Dynamic bodies block the move like any surface and are pushed once the solve ends
 * (`pushDynamicBodies`), so the character advances as they give way.
 */
export class HavokCharacters implements CharacterQueries {
  readonly surfaces: CharacterSurface[] = [];
  /** Where a character walks into what stands there (`PhysicsBackend.setCharacterOpenings`). */
  openings: readonly CharacterOpening[] = [];
  private readonly host: HavokCharacterHost;
  private readonly characters = new Map<string, CharacterRecord>();
  private readonly solver = new CharacterSolver();
  private readonly proximityCollector: HP_CollectorId;
  private readonly castCollector: HP_CollectorId;
  private readonly memberships = new Map<HP_ShapeId, { membership: number; collide: number }>();
  /** What hangs on the character being moved (`bodiesCarriedBy`). */
  private readonly carried = new Set<string>();
  private readonly isDynamic = (bodyId: string): boolean => this.host.bodies.get(bodyId)?.desc.motionType === "dynamic";
  private readonly touched: CharacterContact[] = [];
  /** The contact points behind `surfaces`. */
  private readonly points: ContactPoint[] = [];
  private readonly scratchPos: [number, number, number] = [0, 0, 0];
  /** Where the capsule's centre starts a move. */
  private readonly origin: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly scratchEnd: [number, number, number] = [0, 0, 0];
  readonly capsule = newCapsule();
  /** The character being moved. */
  private shape!: HP_ShapeId;
  private body!: HP_BodyId;
  private moving = "";

  constructor(host: HavokCharacterHost) {
    this.host = host;
    this.proximityCollector = checkedValue(
      host.havok,
      host.havok.HP_QueryCollector_Create(MAX_HITS),
      "character proximity collector creation",
    );
    this.castCollector = checkedValue(
      host.havok,
      host.havok.HP_QueryCollector_Create(MAX_HITS),
      "character cast collector creation",
    );
  }

  /** Disposes the controllers driving a body that is being destroyed. */
  destroyForBody(bodyId: string): void {
    for (const [id, character] of this.characters) {
      if (character.desc.bodyId === bodyId) {
        releaseHavokShape(this.host.havok, character.shape);
        this.characters.delete(id);
      }
    }
  }

  /** Moves the controllers driving a teleported body to its new position, where they stand on nothing yet unless it is the old one. */
  bodyTeleported(bodyId: string, position: Vec3): void {
    for (const { desc, position: at, footing } of this.characters.values()) {
      if (desc.bodyId !== bodyId) continue;
      if (Math.hypot(position.x - at.x, position.y - at.y, position.z - at.z) > TELEPORT_EPS) footing.grounded = false;
      at.x = position.x;
      at.y = position.y;
      at.z = position.z;
    }
  }

  /** Disposes every controller, its capsule shape, and shared query collectors. */
  dispose(): void {
    for (const character of this.characters.values()) {
      releaseHavokShape(this.host.havok, character.shape);
    }
    this.characters.clear();
    if (this.proximityCollector[0] !== 0n) {
      this.host.havok.HP_QueryCollector_Release(this.proximityCollector);
    }
    if (this.castCollector[0] !== 0n) {
      this.host.havok.HP_QueryCollector_Release(this.castCollector);
    }
  }

  createCharacterController(desc: CharacterControllerDesc): void {
    const record = this.host.bodies.get(desc.bodyId);
    if (!record) return;
    const footing = keptFooting(this.characters.get(desc.id), desc);
    this.destroyCharacterController(desc.id);
    const radius = desc.radius ?? DEFAULT_CHARACTER_RADIUS;
    const height = Math.max(desc.height ?? DEFAULT_CHARACTER_HEIGHT, radius * 2);
    const halfSegment = height / 2 - radius;
    const shape = checkedValue(
      this.host.havok,
      this.host.havok.HP_Shape_CreateCapsule([0, toHavokLength(halfSegment), 0], [0, -toHavokLength(halfSegment), 0], toHavokLength(radius)),
      "character capsule creation",
    );
    this.characters.set(desc.id, {
      desc: { ...desc },
      shape,
      radius,
      halfSegment,
      limits: characterLimits(desc),
      footing,
      supportBody: null,
      supportShape: null,
      position: { ...record.pose.position },
      filterLayer: -1,
      filterMask: -1,
    });
  }

  destroyCharacterController(id: string): void {
    const character = this.characters.get(id);
    if (!character) return;
    releaseHavokShape(this.host.havok, character.shape);
    this.characters.delete(id);
  }

  moveCharacter(
    id: string,
    translation: Vec3,
    dt: number,
    startPose?: PhysicsTransform,
    ride?: CharacterRide | null,
  ): CharacterMovementResult | null {
    this.host.assertUsable();
    const character = this.characters.get(id);
    if (!character) return null;
    const body = this.host.bodies.get(character.desc.bodyId);
    if (!body || !Number.isFinite(dt) || dt < 0) return null;

    const start = startPose ? normalizedPhysicsPose(startPose) : undefined;
    if (start) {
      const p = start.position;
      if (
        body.pose.position.x !== p.x ||
        body.pose.position.y !== p.y ||
        body.pose.position.z !== p.z
      ) {
        const previousPosition = { ...body.pose.position };
        body.pose.position.x = p.x;
        body.pose.position.y = p.y;
        body.pose.position.z = p.z;
        try {
          this.host.setBodyPoseBeforeStep(body);
        } catch (error) {
          body.pose.position.x = previousPosition.x;
          body.pose.position.y = previousPosition.y;
          body.pose.position.z = previousPosition.z;
          try {
            this.host.setBodyPoseBeforeStep(body);
          } catch (rollbackError) {
            throw this.host.failMutation(
              body,
              new AggregateError(
                [error, rollbackError],
                `Havok Movement pose rollback failed for ${character.desc.bodyId}`,
              ),
            );
          }
          throw error;
        }
      }
      character.position.x = p.x;
      character.position.y = p.y;
      character.position.z = p.z;
    }

    const havok = this.host.havok;
    // The solver works on the capsule's centre, which the body's rotation carries around the body's origin.
    const center = character.desc.center
      ? rotateQuatVec(start?.rotation ?? body.pose.rotation, character.desc.center)
      : NO_CENTER;
    const origin = this.origin;
    origin.x = character.position.x + center.x;
    origin.y = character.position.y + center.y;
    origin.z = character.position.z + center.z;
    const startY = origin.y;

    // Filter the controller's capsule using the actor's own solid collider layer & mask (cached to skip redundant WASM calls).
    let layer = 0xffffffff;
    let mask = 0xffffffff;
    const { filterColliderId } = character.desc;
    const named = filterColliderId === undefined ? undefined : body.colliders.get(filterColliderId);
    for (const c of named ? [named] : body.colliders.values()) {
      if (!c.desc.isTrigger && (c.desc.actorId ?? body.desc.actorId) === body.desc.actorId) {
        layer = c.desc.layer >>> 0;
        mask = c.desc.mask >>> 0;
        break;
      }
    }
    if (character.filterLayer !== layer || character.filterMask !== mask) {
      checked(havok, havok.HP_Shape_SetFilterInfo(character.shape, [layer, mask]), "character capsule filter");
      character.filterLayer = layer;
      character.filterMask = mask;
    }

    // Mask the actor's own shapes, hosted ones included, and those of what joints hang on it: it would be pushed out of
    // what it drags along.
    const memberships = this.memberships;
    memberships.clear();
    const touched = this.touched;
    touched.length = 0;
    const { solver } = this;
    const { capsule } = this;
    capsule.x = center.x;
    capsule.y = center.y;
    capsule.z = center.z;
    capsule.ay = character.halfSegment;
    capsule.radius = character.radius;
    this.shape = character.shape;
    this.body = body.hpBodyId;
    this.moving = character.desc.id;

    try {
      this.hideShapes(body);
      bodiesCarriedBy(character.desc.bodyId, this.host.constraints, this.isDynamic, this.carried);
      for (const id of this.carried) this.hideShapes(this.host.bodies.get(id)!);

      // What it rides on brings it to where its own move starts.
      if (ride) solver.ride(this, character.limits, origin, ride, ride.bodyId);

      solver.move(this, character.limits, character.footing, origin, translation);
      if (ride?.ahead) solver.goAhead(this, character.limits, ride.ahead, ride.bodyId);

      if (touched.length) {
        // The requested velocity; a discrete move (dt 0) pushes as if it took one fixed physics step.
        const solveDt = dt >= MIN_CHARACTER_SOLVE_DT ? dt : this.host.fixedStepSeconds;
        this.pushDynamicBodies(touched, translation.x / solveDt, translation.y / solveDt, translation.z / solveDt, solveDt);
      }
    } finally {
      try {
        for (const [shape, saved] of memberships) {
          setShapeFilterMasks(havok, shape, saved.membership, saved.collide);
        }
      } finally {
        memberships.clear();
        touched.length = 0;
      }
    }

    const { own, climb, grounded } = solver;
    const lift = ride && grounded ? Math.max(solver.lift, origin.y - startY + (ride.ahead?.y ?? 0)) : solver.lift;
    character.supportBody = grounded ? solver.supportBody as string | null : null;
    character.supportShape = grounded ? solver.supportShape as HP_ShapeId | null : null;
    const x = solver.x - center.x, y = solver.y - center.y, z = solver.z - center.z;
    character.position.x = x;
    character.position.y = y;
    character.position.z = z;
    const pose: PhysicsTransform = {
      position: { x, y, z },
      rotation: start?.rotation ?? this.host.getBodyTransform(character.desc.bodyId)!.rotation,
    };

    if (body.desc.motionType === "kinematic") this.host.setBodyTargetTransform(character.desc.bodyId, pose);
    else this.host.teleportBody(character.desc.bodyId, pose);

    return {
      ...pose,
      velocity: dt > 0 ? { x: own.x / dt, y: own.y / dt, z: own.z / dt } : { x: 0, y: 0, z: 0 },
      grounded,
      climb: dt > 0 ? climb / dt : 0,
      lift: dt > 0 ? lift / dt : 0,
      supportBody: character.supportBody,
      rideHeld: ride ? solver.rideHeld : false,
    };
  }

  leaveGround(id: string): void {
    const character = this.characters.get(id);
    if (character) character.footing.grounded = false;
  }

  characterSupport(id: string): { bodyId: string; colliderId: string | null } | null {
    const character = this.characters.get(id), { supportBody: bodyId = null, supportShape = null } = character ?? {};
    const body = bodyId === null ? undefined : this.host.bodies.get(bodyId);
    if (!body || bodyId === null) return null;
    for (const [colliderId, { shape, proxy }] of body.colliders) {
      if (supportShape && (shape[0] === supportShape[0] || proxy?.[0] === supportShape[0])) return { bodyId, colliderId };
    }
    return { bodyId, colliderId: body.colliders.size === 1 ? [...body.colliders.keys()][0]! : null };
  }

  /** Takes a body's shapes out of this move's queries. The container that holds several, or a tilted one, has no filter of its own. */
  private hideShapes(body: BodyRecord): void {
    const { havok } = this.host, { memberships } = this;
    for (const collider of body.colliders.values()) {
      if (!memberships.has(collider.shape)) {
        setShapeFilterMasks(havok, collider.shape, 0, collider.collideMask);
        memberships.set(collider.shape, { membership: collider.membershipMask, collide: collider.collideMask });
      }
      if (collider.proxy && !memberships.has(collider.proxy)) {
        setShapeFilterMasks(havok, collider.proxy, 0, collider.proxyCollideMask);
        memberships.set(collider.proxy, { membership: collider.membershipMask, collide: collider.proxyCollideMask });
      }
    }
  }

  near(x: number, y: number, z: number, reach: number): number {
    const { havok, worldId } = this.host;
    const from = this.scratchPos;
    from[0] = toHavokLength(x); from[1] = toHavokLength(y); from[2] = toHavokLength(z);
    checked(
      havok,
      havok.HP_World_ShapeProximityWithCollector(worldId, this.proximityCollector, [
        this.shape,
        from,
        IDENTITY_HAVOK_QUAT,
        toHavokLength(reach),
        false,
        this.body,
      ]),
      "character proximity",
    );
    const hits = checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.proximityCollector), "character proximity count");
    for (let i = 0; i < hits; i++) {
      const [distance, , point] = checkedValue(
        havok,
        havok.HP_QueryCollector_GetShapeProximityResult(this.proximityCollector, i),
        "character proximity result",
      );
      this.keep(i, point, fromHavokLength(distance));
    }
    let count = 0;
    for (let i = 0; i < hits; i++) {
      if (this.surfaces[i]!.distance < 0 && this.reversed(i, hits)) continue;
      if (this.openings.length && this.behindOpening(this.surfaces[i]!, x, y, z)) continue;
      if (i > count) {
        [this.surfaces[count], this.surfaces[i]] = [this.surfaces[i]!, this.surfaces[count]!];
        [this.points[count], this.points[i]] = [this.points[i]!, this.points[count]!];
      }
      count++;
    }
    return count;
  }

  /**
   * Whether the last `near` also met the same body at the same point from the other side, and less deep: Havok can
   * report an edge of a mesh from both sides, and the character is not on this one.
   */
  private reversed(index: number, hits: number): boolean {
    const a = this.surfaces[index]!, body = this.points[index]![0][0];
    for (let i = 0; i < hits; i++) {
      const b = this.surfaces[i]!;
      if (b.distance > a.distance && this.points[i]![0][0] === body && a.nx * b.nx + a.ny * b.ny + a.nz * b.nz < -0.9 &&
        Math.hypot(a.px - b.px, a.py - b.py, a.pz - b.pz) < SAME_POINT) return true;
    }
    return false;
  }

  sweep(x: number, y: number, z: number, dx: number, dy: number, dz: number, _floor?: number, known?: CharacterKnows): number {
    const { havok, worldId } = this.host;
    const from = this.scratchPos, to = this.scratchEnd;
    from[0] = toHavokLength(x); from[1] = toHavokLength(y); from[2] = toHavokLength(z);
    to[0] = toHavokLength(x + dx); to[1] = toHavokLength(y + dy); to[2] = toHavokLength(z + dz);
    checked(
      havok,
      havok.HP_World_ShapeCastWithCollector(worldId, this.castCollector, [
        this.shape,
        IDENTITY_HAVOK_QUAT,
        from,
        to,
        false,
        this.body,
      ]),
      "character cast",
    );
    const hits = checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.castCollector), "character cast count");
    const length = hits > 0 ? Math.hypot(dx, dy, dz) : 0;
    let count = 0;
    for (let i = 0; i < hits; i++) {
      const [fraction, , point] = checkedValue(
        havok,
        havok.HP_QueryCollector_GetShapeCastResult(this.castCollector, i),
        "character cast result",
      );
      this.keep(count, point, fraction * length);
      if (this.openings.length && this.behindOpening(this.surfaces[count]!, x, y, z)) continue;
      if (!known?.(this.surfaces[count]!)) count++;
    }
    return count;
  }

  /** Whether a surface lies in an opening or behind it, for a capsule whose centre (`x`, `y`, `z`) is before it. */
  private behindOpening({ px, py, pz }: CharacterSurface, x: number, y: number, z: number): boolean {
    for (const { position, rotation, halfWidth, halfHeight, only } of this.openings) {
      if (only && !only.has(this.moving)) continue;
      const turned = conjugateQuat(rotation);
      const at = rotateQuatVec(turned, { x: px - position.x, y: py - position.y, z: pz - position.z });
      // The floor a portal stands on ends at its bottom edge.
      if (at.z < -OPENING_SKIN || Math.abs(at.x) > halfWidth || Math.abs(at.y) > halfHeight - OPENING_SKIN) continue;
      const centre = rotateQuatVec(turned, { x: x - position.x, y: y - position.y, z: z - position.z });
      if (centre.z <= OPENING_SKIN && Math.abs(centre.x) <= halfWidth && Math.abs(centre.y) <= halfHeight) return true;
    }
    return false;
  }

  private keep(index: number, point: ContactPoint, distance: number): void {
    // A collector can return more hits than it was created for.
    const surface = (this.surfaces[index] ??= { nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0, distance: 0, dynamic: false, body: null, shape: null });
    surface.nx = point[4][0];
    surface.ny = point[4][1];
    surface.nz = point[4][2];
    surface.px = fromHavokLength(point[3][0]);
    surface.py = fromHavokLength(point[3][1]);
    surface.pz = fromHavokLength(point[3][2]);
    surface.distance = distance;
    const bodyId = this.host.bodyIdByHpId.get(Number(point[0][0]));
    surface.dynamic = bodyId !== undefined && this.host.bodies.get(bodyId)?.desc.motionType === "dynamic";
    surface.body = bodyId ?? null;
    surface.shape = point[1];
    this.points[index] = point;
  }

  /** Keeps the first contact with each dynamic body; the character never moves other bodies. */
  touch(index: number, distance: number): void {
    if (!this.surfaces[index]!.dynamic) return;
    const point = this.points[index]!;
    const hpBodyId = point[0];
    for (const contact of this.touched) if (contact.bodyId[0] === hpBodyId[0]) return;
    this.touched.push({
      bodyId: hpBodyId,
      position: fromHavokPoint(point[3]),
      normal: { x: point[4][0], y: point[4][1], z: point[4][2] },
      distance: Number.isFinite(distance) ? distance : 0,
    });
  }

  /**
   * Pushes each touched dynamic body as Babylon's `PhysicsCharacterController._resolveContacts` does with its defaults
   * (unlimited `characterStrength`, `characterMass` 0): an impulse along the contact normal at the contact point removes
   * 90% of the speed at which the character approaches that point, plus a share of any penetration. The character is
   * infinitely strong, so it pushes a body of any mass to the same speed; mass only scales the impulse. As in Babylon,
   * the angular term weights the contact arm by Havok's unit-mass inertia in the inertia frame, measured in metres.
   */
  private pushDynamicBodies(touched: readonly CharacterContact[], unitVx: number, unitVy: number, unitVz: number, dt: number): void {
    const havok = this.host.havok;
    const vx = toHavokLength(unitVx), vy = toHavokLength(unitVy), vz = toHavokLength(unitVz);
    for (const contact of touched) {
      const bodyId = this.host.bodyIdByHpId.get(Number(contact.bodyId[0]));
      const record = bodyId === undefined ? undefined : this.host.bodies.get(bodyId);
      if (!record?.inWorld) continue;
      const [centerOfMass, mass, inertia, inertiaOrientation] = checkedValue(
        havok,
        havok.HP_Body_GetMassProperties(record.hpBodyId),
        "character push mass properties",
      );
      if (!(mass > 0)) continue;
      // In Havok metres throughout, as Babylon's controller works.
      const com = rotateQuatVec(record.pose.rotation, { x: centerOfMass[0], y: centerOfMass[1], z: centerOfMass[2] });
      const rx = toHavokLength(contact.position.x - record.pose.position.x) - com.x;
      const ry = toHavokLength(contact.position.y - record.pose.position.y) - com.y;
      const rz = toHavokLength(contact.position.z - record.pose.position.z) - com.z;
      const [lx, ly, lz] = checkedValue(havok, havok.HP_Body_GetLinearVelocity(record.hpBodyId), "character push velocity");
      const [ax, ay, az] = checkedValue(havok, havok.HP_Body_GetAngularVelocity(record.hpBodyId), "character push spin");
      const n = contact.normal;
      // The touched point's velocity relative to the character, along the normal (negative while they approach).
      const approach =
        (lx + ay * rz - az * ry - vx) * n.x + (ly + az * rx - ax * rz - vy) * n.y + (lz + ax * ry - ay * rx - vz) * n.z;
      let deltaVelocity = -approach * PUSH_DAMP_FACTOR;
      if (contact.distance < 0) deltaVelocity += (toHavokLength(contact.distance) * PUSH_RECOVERY_TAU) / dt;
      if (deltaVelocity >= 0) continue;
      const arm = rotateQuatVec(
        conjugateQuat({ x: inertiaOrientation[0], y: inertiaOrientation[1], z: inertiaOrientation[2], w: inertiaOrientation[3] }),
        vec3Cross({ x: rx, y: ry, z: rz }, n),
      );
      const inverseMass = 1 / mass +
        (inertia[0] * arm.x * arm.x + inertia[1] * arm.y * arm.y + inertia[2] * arm.z * arm.z);
      const impulse = deltaVelocity / inverseMass;
      checked(
        havok,
        havok.HP_Body_ApplyImpulse(
          record.hpBodyId,
          toHavokPoint(contact.position),
          [n.x * impulse, n.y * impulse, n.z * impulse],
        ),
        "character push impulse",
      );
    }
  }
}
