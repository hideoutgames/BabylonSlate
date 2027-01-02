import { multiplyQuatsRaw } from "@haptic/core";
import type {
  ContactPoint,
  HavokPhysicsWithBindings,
  HP_CollectorId,
  HP_ShapeId,
  HP_WorldId,
  PointProximityInput,
  ShapeProximityInput,
} from "@babylonjs/havok";
import type { SphereSweepQuery } from "./backend";
import type {
  ColliderDesc,
  BodyColliderShape,
  HitResult,
  LineTraceOptions,
  OverlapResult,
  PhysicsTransform,
  Quat,
  Vec3,
} from "./types";
import { rotateQuatVec } from "./collider-bake";
import { linearSweepPoses, validateColliderShape } from "./collider-validation";
import { ownIgnoredActors, queryHitsTriggers } from "./query-filter";
import {
  createHavokShape,
  isShape3D,
  releaseHavokShape,
  setShapeFilterMasks,
  type BodyRecord,
  type ColliderRecord,
  shapeCollider,
} from "./havok-records";
import {
  checked,
  checkedValue,
  conjugateQuat,
  IDENTITY_HAVOK_QUAT,
  NULL_BODY_ID,
  fromHavokLength,
  toHavokLength,
  toHavokPoint,
  toHavokPointInto,
  toHavokQuat,
  ZERO_HAVOK_VEC3,
} from "./havok-wasm-memory";

/** Native shapes `shapeSweep` keeps for reuse; a script sweeping ever-changing sizes churns within this bound. */
const QUERY_SHAPE_LIMIT = 16;
/** Ignored shapes a query masks up front; past this, each ignored owner is masked only once the query reaches it. */
const EAGER_IGNORED_SHAPES = 16;
const ALL_FILTER: [number, number] = [0xffffffff, 0xffffffff];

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

type NativeHit = {
  hasHit: boolean;
  bodyHpId: bigint;
  shapeHpId: bigint;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  fraction: number;
  distance: number;
};

function clearNativeHit(hit: NativeHit): NativeHit {
  hit.hasHit = false;
  hit.bodyHpId = 0n;
  hit.shapeHpId = 0n;
  hit.px = 0; hit.py = 0; hit.pz = 0;
  hit.nx = 0; hit.ny = 0; hit.nz = 0;
  hit.fraction = 0;
  hit.distance = 0;
  return hit;
}

function fillContactPoint(hit: NativeHit, cp: ContactPoint, fraction: number, distance: number): NativeHit {
  hit.hasHit = true;
  hit.bodyHpId = cp[0][0];
  hit.shapeHpId = cp[1][0];
  // Havok reports metres (`HAVOK_METRES_PER_UNIT`).
  hit.px = fromHavokLength(cp[3][0]);
  hit.py = fromHavokLength(cp[3][1]);
  hit.pz = fromHavokLength(cp[3][2]);
  hit.nx = cp[4][0];
  hit.ny = cp[4][1];
  hit.nz = cp[4][2];
  hit.fraction = fraction;
  hit.distance = distance;
  return hit;
}

function shapeOwner(record: BodyRecord, shapeHpId: bigint): string {
  return shapeCollider(record, shapeHpId)?.desc.actorId ?? record.desc.actorId;
}

/**
 * Havok builds a cylinder from flat side faces, so a hit on its side reports that face's normal, up to 11° off the
 * round surface. A side hit gets the radial normal at the hit point instead; the flat ends keep theirs.
 */
function cylinderSideNormal(record: BodyRecord, collider: ColliderRecord, location: Vec3, normal: Vec3): Vec3 {
  const rotation = collider.desc.rotation ? multiplyQuatsRaw(record.pose.rotation, collider.desc.rotation) : record.pose.rotation;
  const offset = collider.desc.translation ? rotateQuatVec(record.pose.rotation, collider.desc.translation) : { x: 0, y: 0, z: 0 };
  const inverse = conjugateQuat(rotation);
  const localNormal = rotateQuatVec(inverse, normal);
  if (Math.abs(localNormal.y) > 0.9) return normal;
  const local = rotateQuatVec(inverse, {
    x: location.x - record.pose.position.x - offset.x,
    y: location.y - record.pose.position.y - offset.y,
    z: location.z - record.pose.position.z - offset.z,
  });
  const radial = Math.hypot(local.x, local.z);
  if (!(radial > 0)) return normal;
  return rotateQuatVec(rotation, { x: local.x / radial, y: 0, z: local.z / radial });
}

/** Room for this many shapes that one body meets. Havok 1.3.14 makes more as needed: a collector of more than one place returns every hit. */
const TOUCH_HITS = 16;
/** Shapes one query of `sphereOverlap` finds; one with more around it asks again for the rest. */
const OVERLAP_HITS = 32;

/** Whether two solid colliders block each other (each layer in the other's Block mask). */
function blocks(a: ColliderRecord, b: ColliderRecord): boolean {
  return !a.desc.isTrigger && !b.desc.isTrigger && (a.desc.layer & b.desc.mask) !== 0 && (b.desc.layer & a.desc.mask) !== 0;
}

/** What the queries read from the backend that owns the world. */
export interface HavokQueryHost {
  readonly havok: HavokPhysicsWithBindings;
  readonly worldId: HP_WorldId;
  readonly bodies: ReadonlyMap<string, BodyRecord>;
  readonly bodyIdByHpId: ReadonlyMap<number, string>;
  readonly collidersByOwner: ReadonlyMap<string, ReadonlySet<ColliderRecord>>;
  readonly triggerColliders: ReadonlySet<ColliderRecord>;
  /** Colliders whose Block responses are all off (collide mask 0), which Havok's filter would hide from every query. */
  readonly queryHiddenColliders: ReadonlySet<ColliderRecord>;
  isDisposed(): boolean;
  assertUsable(): void;
}

/**
 * The Havok backend's direct script queries (`lineTrace`, `sphereOverlap`, `shapeSweep`, sphere sweeps) over
 * `HP_QueryCollector_*` and `HP_World_*WithCollector`, with per-query filtering that masks excluded shapes and
 * restores them before returning.
 */
export class HavokQueries {
  private readonly host: HavokQueryHost;
  private readonly collector: HP_CollectorId;
  /** Collects every shape a kinematic body touches (`kinematicTouches`), or a collider overlaps (`shapeOverlaps`). */
  private readonly touchCollector: HP_CollectorId;
  /** Collects the shapes a `sphereOverlap` query finds, up to `OVERLAP_HITS` at a time. */
  private readonly overlapCollector: HP_CollectorId;
  /** What `kinematicTouches` asks, written over for each body. */
  private readonly touchQuery: ShapeProximityInput = [[0n], [0, 0, 0], [0, 0, 0, 1], 0, false, [0n]];
  private readonly touchPoint: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly touchNormal: Vec3 = { x: 0, y: 0, z: 0 };
  /** Shapes a running query filter masked and their cached `[membership, collide]` masks; empty between queries. */
  private readonly queryMemberships = new Map<HP_ShapeId, { membership: number; collide: number }>();
  /** Shapes the running query filter masked out (a subset of `queryMemberships`, which also holds revealed shapes). */
  private readonly maskedShapes = new Set<HP_ShapeId>();
  private peelingIgnores = false;
  private queryIgnoredOwn: ReadonlySet<string> | null = null;
  private queryIgnoredSet: ReadonlySet<string> | null = null;
  private readonly sphereSweeps = new Set<SphereSweepQuery>();
  /** Native shapes for primitive `shapeSweep` casts by kind and dimensions, least recently used first. */
  private readonly queryShapes = new Map<string, HP_ShapeId>();
  private readonly hitScratch: NativeHit = {
    hasHit: false,
    bodyHpId: 0n,
    shapeHpId: 0n,
    px: 0, py: 0, pz: 0,
    nx: 0, ny: 0, nz: 0,
    fraction: 0,
    distance: 0,
  };

  constructor(host: HavokQueryHost) {
    this.host = host;
    this.collector = checkedValue(
      host.havok,
      host.havok.HP_QueryCollector_Create(1),
      "query collector creation",
    );
    this.touchCollector = checkedValue(
      host.havok,
      host.havok.HP_QueryCollector_Create(TOUCH_HITS),
      "touch collector creation",
    );
    this.overlapCollector = checkedValue(
      host.havok,
      host.havok.HP_QueryCollector_Create(OVERLAP_HITS),
      "overlap collector creation",
    );
  }

  /** Releases the collector, sphere sweeps, and cached query shapes. */
  dispose(): void {
    for (const query of this.sphereSweeps) query.dispose();
    for (const shape of this.queryShapes.values()) releaseHavokShape(this.host.havok, shape);
    this.queryShapes.clear();
    if (this.collector[0] !== 0n) {
      this.host.havok.HP_QueryCollector_Release(this.collector);
    }
    if (this.touchCollector[0] !== 0n) {
      this.host.havok.HP_QueryCollector_Release(this.touchCollector);
    }
    if (this.overlapCollector[0] !== 0n) {
      this.host.havok.HP_QueryCollector_Release(this.overlapCollector);
    }
  }

  /**
   * Havok raises no collision event between two bodies that are not dynamic, so a kinematic body's touches of static
   * and other kinematic bodies are found here, after the step: every solid shape its own solid shapes touch or
   * penetrate, whose layers block each other both ways, when either body reports contacts. `touch` gets the other
   * body and the two colliders, a point on the touched surface (world units) and its normal. Dynamic bodies are left
   * to the native events.
   */
  kinematicTouches(record: BodyRecord, touch: (other: BodyRecord, touched: ColliderRecord, own: ColliderRecord, point: Vec3, normal: Vec3) => void): void {
    const shape = record.attachedShape;
    if (!shape || !record.inWorld) return;
    const { havok } = this.host, { touchQuery } = this, { position, rotation } = record.pose, turn = touchQuery[2];
    touchQuery[0] = shape;
    toHavokPointInto(position, touchQuery[1]);
    turn[0] = rotation.x; turn[1] = rotation.y; turn[2] = rotation.z; turn[3] = rotation.w;
    touchQuery[5] = record.hpBodyId;
    checked(
      havok,
      havok.HP_World_ShapeProximityWithCollector(this.host.worldId, this.touchCollector, touchQuery),
      "kinematic touch proximity",
    );
    const hits = checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.touchCollector), "kinematic touch count");
    for (let i = 0; i < hits; i++) {
      const [, hitOwn, hitWorld] = checkedValue(
        havok,
        havok.HP_QueryCollector_GetShapeProximityResult(this.touchCollector, i),
        "kinematic touch result",
      );
      const otherId = this.host.bodyIdByHpId.get(Number(hitWorld[0][0]));
      const other = otherId === undefined ? undefined : this.host.bodies.get(otherId);
      if (!other || other === record || other.desc.motionType === "dynamic" || !(record.reporting || other.reporting)) continue;
      const touched = shapeCollider(other, hitWorld[1][0]);
      const own = shapeCollider(record, hitOwn[1][0]);
      if (!touched || touched.desc.isTrigger || !own || !blocks(own, touched)) continue;
      this.touchPoint.x = fromHavokLength(hitWorld[3][0]);
      this.touchPoint.y = fromHavokLength(hitWorld[3][1]);
      this.touchPoint.z = fromHavokLength(hitWorld[3][2]);
      this.touchNormal.x = hitWorld[4][0];
      this.touchNormal.y = hitWorld[4][1];
      this.touchNormal.z = hitWorld[4][2];
      touch(other, touched, own, this.touchPoint, this.touchNormal);
    }
  }

  /** How far the body's shapes reach from its origin, however it is turned. */
  reach(record: BodyRecord): number {
    if (record.reach !== null) return record.reach;
    if (!record.attachedShape) return 0;
    const havok = this.host.havok;
    const [min, max] = checkedValue(havok, havok.HP_Shape_GetBoundingBox(record.attachedShape, [ZERO_HAVOK_VEC3, IDENTITY_HAVOK_QUAT]), "shape bounds");
    return record.reach = fromHavokLength(Math.hypot(
      Math.max(-min[0], max[0]), Math.max(-min[1], max[1]), Math.max(-min[2], max[2]),
    ));
  }

  /** Whether the two colliders overlap by at least `depth`, as native trigger events pair them. */
  overlap(a: BodyRecord, colliderA: ColliderRecord, b: BodyRecord, colliderB: ColliderRecord, depth: number): boolean {
    // The smaller one meets fewer others.
    const [own, asks, other, asked] = this.reach(a) <= this.reach(b) ? [a, colliderA, b, colliderB] : [b, colliderB, a, colliderA];
    let found = false;
    this.colliderOverlaps(own, asks, depth, (body, met) => { found ||= body === other && met === asked; });
    return found;
  }

  /**
   * Calls `visit`, once or more, with each collider that one of `record`'s overlaps by at least `depth`, as native
   * trigger events pair them: shapes whose filters admit each other, a trigger or an overlap proxy on either side.
   */
  overlapping(record: BodyRecord, depth: number, visit: (own: ColliderRecord, other: BodyRecord, met: ColliderRecord) => void): void {
    // A compound's own query meets no triggers, so each of its shapes asks by itself.
    for (const own of record.colliders.values()) this.colliderOverlaps(record, own, depth, (other, met) => visit(own, other, met));
  }

  private colliderOverlaps(record: BodyRecord, { desc, shape, proxy }: ColliderRecord, depth: number, visit: (other: BodyRecord, met: ColliderRecord) => void): void {
    if (!record.inWorld) return;
    const { position, rotation } = record.pose;
    const offset = rotateQuatVec(rotation, desc.translation!);
    const at = { x: position.x + offset.x, y: position.y + offset.y, z: position.z + offset.z };
    const turned = multiplyQuatsRaw(rotation, desc.rotation!);
    this.shapeOverlaps(record, shape, at, turned, desc.isTrigger, depth, visit);
    if (proxy) this.shapeOverlaps(record, proxy, at, turned, true, depth, visit);
  }

  private shapeOverlaps(
    record: BodyRecord,
    shape: HP_ShapeId,
    position: Vec3,
    rotation: Quat,
    isTrigger: boolean,
    depth: number,
    visit: (other: BodyRecord, met: ColliderRecord) => void,
  ): void {
    const havok = this.host.havok;
    checked(
      havok,
      havok.HP_World_ShapeProximityWithCollector(this.host.worldId, this.touchCollector, [
        shape, toHavokPoint(position), toHavokQuat(rotation), 0, true, record.hpBodyId,
      ]),
      "overlap proximity",
    );
    const hits = checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.touchCollector), "overlap count");
    for (let i = 0; i < hits; i++) {
      const [distance, , hit] = checkedValue(
        havok,
        havok.HP_QueryCollector_GetShapeProximityResult(this.touchCollector, i),
        "overlap result",
      );
      if (distance > -toHavokLength(depth)) continue;
      const otherId = this.host.bodyIdByHpId.get(Number(hit[0][0]));
      const other = otherId === undefined ? undefined : this.host.bodies.get(otherId);
      if (!other) continue;
      const hitShape = hit[1][0];
      const met = shapeCollider(other, hitShape);
      if (met && (isTrigger || met.desc.isTrigger || met.proxy?.[0] === hitShape)) visit(other, met);
    }
  }

  lineTrace(start: Vec3, end: Vec3, options?: LineTraceOptions): HitResult {
    this.host.assertUsable();
    if (this.host.isDisposed()) return miss();
    const havok = this.host.havok;
    const worldId = this.host.worldId;
    const from = toHavokPoint(start);
    const to = toHavokPoint(end);
    const length = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
    return this.withQueryFilter(options, () => {
      const shouldHitTriggers = queryHitsTriggers(options);
      const hit = this.untilAdmitted(options, () => {
        clearNativeHit(this.hitScratch);
        // Havok's ray passes out of a shape it starts inside; a trace that starts inside a collider hits it at its
        // start, facing back along the trace, as on the other backends.
        if (length > 0 && options?.passStartInside !== true) {
          checked(
            havok,
            havok.HP_World_PointProximityWithCollector(worldId, this.collector, [from, 0, ALL_FILTER, shouldHitTriggers, NULL_BODY_ID]),
            "trace start proximity",
          );
          if (checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.collector), "trace start count") > 0) {
            const [inside, cp] = checkedValue(
              havok,
              havok.HP_QueryCollector_GetPointProximityResult(this.collector, 0),
              "trace start result",
            );
            if (inside <= 0) {
              fillContactPoint(this.hitScratch, cp, 0, 0);
              const scratch = this.hitScratch;
              scratch.px = start.x; scratch.py = start.y; scratch.pz = start.z;
              scratch.nx = -(end.x - start.x) / length;
              scratch.ny = -(end.y - start.y) / length;
              scratch.nz = -(end.z - start.z) / length;
              return scratch;
            }
          }
        }
        checked(
          havok,
          havok.HP_World_CastRayWithCollector(worldId, this.collector, [
            from,
            to,
            ALL_FILTER,
            shouldHitTriggers,
            NULL_BODY_ID,
          ]),
          "raycast",
        );
        const numHits = checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.collector), "raycast hit count");
        if (numHits <= 0) return this.hitScratch;
        const [fraction, cp] = checkedValue(
          havok,
          havok.HP_QueryCollector_GetCastRayResult(this.collector, 0),
          "raycast result",
        );
        const dist = Math.hypot(fromHavokLength(cp[3][0]) - start.x, fromHavokLength(cp[3][1]) - start.y, fromHavokLength(cp[3][2]) - start.z);
        return fillContactPoint(this.hitScratch, cp, fraction, dist);
      });
      if (!hit?.hasHit) return miss();
      return this.hitFromNative(hit, hit.distance);
    });
  }

  /**
   * Runs `find`, one native query, and returns its hit, peeling ignored actors, excluded triggers, or non-trigger shapes on demand.
   */
  private untilAdmitted(options: LineTraceOptions | undefined, find: () => NativeHit): NativeHit | null {
    const excludeTriggers = !queryHitsTriggers(options) && this.host.triggerColliders.size > 0;
    for (;;) {
      const result = find();
      if ((!options?.onlyTriggers && !this.peelingIgnores && !excludeTriggers) || !result.hasHit) return result;
      const bodyId = this.host.bodyIdByHpId.get(Number(result.bodyHpId));
      const peeled = this.peelHit(options, bodyId ? this.host.bodies.get(bodyId) : undefined, result.shapeHpId);
      if (peeled === "keep") return result;
      if (peeled === "stop") return null;
    }
  }

  private peelHit(
    options: LineTraceOptions | undefined,
    record: BodyRecord | undefined,
    shapeHpId: bigint,
  ): "keep" | "peeled" | "stop" {
    const ignoring = this.peelingIgnores;
    const excludeTriggers = !queryHitsTriggers(options);
    if (!options?.onlyTriggers && !ignoring && !excludeTriggers) return "keep";
    if (!record) return options?.onlyTriggers ? "stop" : "keep";
    const collider = shapeCollider(record, shapeHpId);
    const owner = collider?.desc.actorId ?? record.desc.actorId;
    if (ignoring && (this.queryIgnoredOwn?.has(owner) === true || this.queryIgnoredSet?.has(owner) === true)) {
      const before = this.maskedShapes.size;
      for (const owned of this.host.collidersByOwner.get(owner) ?? []) {
        this.maskColliderShapes(owned);
      }
      return this.maskedShapes.size > before ? "peeled" : "stop";
    }
    // Safety net if any Havok collector returns a trigger or overlap proxy despite `shouldHitTriggers = false`.
    if (excludeTriggers && collider && (collider.desc.isTrigger || (collider.proxy !== undefined && collider.proxy[0] === shapeHpId))) {
      const before = this.maskedShapes.size;
      this.maskColliderShapes(collider);
      return this.maskedShapes.size > before ? "peeled" : "stop";
    }
    if (!options?.onlyTriggers) return "keep";
    if (!collider) return "stop";
    if (collider.desc.isTrigger) return "keep";
    const alreadyMasked =
      (shapeHpId !== 0n && [...this.maskedShapes].some((s) => s[0] === shapeHpId)) ||
      this.maskedShapes.has(collider.shape);
    if (alreadyMasked) return "stop";
    this.maskColliderShapes(collider);
    return "peeled";
  }

  private withQueryFilter<T>(options: LineTraceOptions | undefined, query: () => T): T {
    const memberships = this.queryMemberships;
    try {
      // A query finds a collider whatever it blocks: Havok's filter checks the shape's collide mask against the query,
      // so a collider that blocks nothing is opened to queries for this one, and closed again after it.
      this.host.queryHiddenColliders.forEach(this.revealCollider);
      const own = options?.ignoreActorIds, kept = options?.ignoreActorSet;
      if ((own?.length || kept?.size) && this.ignoredShapeCount(own, kept) > EAGER_IGNORED_SHAPES) {
        this.peelingIgnores = true;
        this.queryIgnoredOwn = ownIgnoredActors(options);
        this.queryIgnoredSet = kept ?? null;
      } else {
        if (own) for (let index = 0; index < own.length; index += 1) this.maskOwnerShapes(own[index]!);
        kept?.forEach(this.maskOwnerShapes);
      }
      return query();
    } finally {
      this.peelingIgnores = false;
      this.queryIgnoredOwn = null;
      this.queryIgnoredSet = null;
      try {
        memberships.forEach(this.restoreShape);
      } finally {
        memberships.clear();
        this.maskedShapes.clear();
      }
    }
  }

  /** Whether a running query's filter lets the shape it met count: `peelHit`'s answer, without masking anything. */
  private admits(options: LineTraceOptions | undefined, owner: string, collider: ColliderRecord | undefined, shapeHpId: bigint): boolean {
    if (this.peelingIgnores && (this.queryIgnoredOwn?.has(owner) === true || this.queryIgnoredSet?.has(owner) === true)) return false;
    if (options?.onlyTriggers) return collider?.desc.isTrigger === true;
    return queryHitsTriggers(options) || !collider || !(collider.desc.isTrigger || collider.proxy?.[0] === shapeHpId);
  }

  private ignoredShapeCount(own: readonly string[] | undefined, kept: ReadonlySet<string> | undefined): number {
    this.counted = 0;
    if (own) for (let index = 0; index < own.length; index += 1) this.countOwnerShapes(own[index]!);
    kept?.forEach(this.countOwnerShapes);
    return this.counted;
  }

  // Kept functions, since a query runs them over its Sets at every asking: an iterator makes an object at each step.
  /** The shapes counted so far, up to a few more than `EAGER_IGNORED_SHAPES`. */
  private counted = 0;
  private readonly countOwnerShapes = (actorId: string): void => {
    if (this.counted <= EAGER_IGNORED_SHAPES) this.host.collidersByOwner.get(actorId)?.forEach(this.countShapes);
  };
  private readonly countShapes = (collider: ColliderRecord): void => { this.counted += collider.proxy ? 2 : 1; };

  private readonly maskOwnerShapes = (actorId: string): void => { this.host.collidersByOwner.get(actorId)?.forEach(this.maskColliderShapes); };

  private readonly maskColliderShapes = (collider: ColliderRecord): void => {
    this.maskQueryShape(collider.shape, collider.membershipMask, collider.collideMask);
    if (collider.proxy) this.maskQueryShape(collider.proxy, collider.membershipMask, collider.proxyCollideMask);
  };

  private readonly revealCollider = (collider: ColliderRecord): void => { this.revealQueryShape(collider.shape, collider.membershipMask, collider.collideMask); };

  private readonly restoreShape = (saved: { membership: number; collide: number }, shape: HP_ShapeId): void => {
    setShapeFilterMasks(this.host.havok, shape, saved.membership, saved.collide);
  };

  private maskQueryShape(shape: HP_ShapeId, membership: number, collide: number): void {
    if (this.maskedShapes.has(shape)) return;
    this.maskedShapes.add(shape);
    setShapeFilterMasks(this.host.havok, shape, 0, collide);
    if (!this.queryMemberships.has(shape)) this.queryMemberships.set(shape, { membership, collide });
  }

  private revealQueryShape(shape: HP_ShapeId, membership: number, collide: number): void {
    if (this.queryMemberships.has(shape)) return;
    setShapeFilterMasks(this.host.havok, shape, membership, ALL_FILTER[1]);
    this.queryMemberships.set(shape, { membership, collide });
  }

  sphereOverlap(center: Vec3, radius: number, options?: LineTraceOptions): OverlapResult {
    this.host.assertUsable();
    const found = new Map<BodyRecord, Set<string>>();
    if (!this.host.isDisposed() && [center.x, center.y, center.z, radius].every(Number.isFinite) && radius >= 0) {
      const havok = this.host.havok;
      const query: PointProximityInput = [toHavokPoint(center), toHavokLength(radius), ALL_FILTER, queryHitsTriggers(options), NULL_BODY_ID];
      this.withQueryFilter(options, () => {
        // One query finds every shape near enough. Only when the collector is full may more be left: the shapes it
        // holds are then masked, and the next query finds others.
        for (;;) {
          checked(havok, havok.HP_World_PointProximityWithCollector(this.host.worldId, this.overlapCollector, query), "point proximity");
          const hits = checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.overlapCollector), "proximity hit count");
          const full = hits >= OVERLAP_HITS, masked = this.maskedShapes.size;
          for (let i = 0; i < hits; i++) {
            const [, cp] = checkedValue(havok, havok.HP_QueryCollector_GetPointProximityResult(this.overlapCollector, i), "point proximity result");
            const bodyId = this.host.bodyIdByHpId.get(Number(cp[0][0]));
            const record = bodyId ? this.host.bodies.get(bodyId) : undefined;
            if (!record) continue;
            const collider = shapeCollider(record, cp[1][0]);
            const owner = collider?.desc.actorId ?? record.desc.actorId;
            const admitted = this.admits(options, owner, collider, cp[1][0]);
            if (admitted) {
              const owners = found.get(record);
              if (owners) owners.add(owner);
              else found.set(record, new Set([owner]));
            }
            if (!full) continue;
            // An owner found needs no other shape of its own found; of one that is not, another shape still may be.
            if (collider && !admitted) this.maskColliderShapes(collider);
            else for (const other of record.colliders.values()) if ((other.desc.actorId ?? record.desc.actorId) === owner) this.maskColliderShapes(other);
          }
          if (!full || this.maskedShapes.size === masked) break;
        }
      });
    }
    const actorIds: string[] = [];
    const bodyIds: string[] = [];
    const records = [...found.keys()].sort((a, b) => a.order - b.order);
    for (const record of records) {
      const owners = found.get(record)!;
      for (const collider of record.colliders.values()) {
        const owner = collider.desc.actorId ?? record.desc.actorId;
        if (!owners.delete(owner)) continue;
        actorIds.push(owner);
        bodyIds.push(record.desc.id);
      }
    }
    return { actorIds, bodyIds };
  }

  shapeSweep(
    shape: ColliderDesc["shape"],
    start: PhysicsTransform,
    end: PhysicsTransform,
    options?: LineTraceOptions,
  ): HitResult {
    this.host.assertUsable();
    if (this.host.isDisposed()) return miss();
    const sweep = linearSweepPoses(start, end);
    if (!sweep || !isShape3D(shape)) return miss();
    const havok = this.host.havok;
    const worldId = this.host.worldId;
    const reused = this.reusableQueryShape(shape);
    const queryShape = reused ?? createHavokShape(havok, shape);
    try {
      const rotation = toHavokQuat(sweep.start.rotation);
      const from = toHavokPoint(sweep.start.position);
      const to = toHavokPoint(sweep.end);
      const castLength = Math.hypot(
        sweep.end.x - sweep.start.position.x,
        sweep.end.y - sweep.start.position.y,
        sweep.end.z - sweep.start.position.z,
      );
      const shouldHitTriggers = queryHitsTriggers(options);
      return this.withQueryFilter(options, () => {
        let distance = 0;
        let mayPenetrate = true;
        const found = this.untilAdmitted(options, () => {
          clearNativeHit(this.hitScratch);
          // A cast alone misses shapes the swept shape already penetrates at its start.
          if (mayPenetrate) {
            checked(
              havok,
              havok.HP_World_ShapeProximityWithCollector(worldId, this.collector, [
                queryShape,
                from,
                rotation,
                0,
                shouldHitTriggers,
                NULL_BODY_ID,
              ]),
              "shape proximity",
            );
            const proxHits = checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.collector), "shape proximity count");
            if (proxHits > 0) {
              const [proxDist, , hitWorld] = checkedValue(
                havok,
                havok.HP_QueryCollector_GetShapeProximityResult(this.collector, 0),
                "shape proximity result",
              );
              if (proxDist < -1e-6) {
                distance = 0;
                return fillContactPoint(this.hitScratch, hitWorld, 0, proxDist);
              }
            }
            mayPenetrate = false;
          }
          checked(
            havok,
            havok.HP_World_ShapeCastWithCollector(worldId, this.collector, [
              queryShape,
              rotation,
              from,
              to,
              shouldHitTriggers,
              NULL_BODY_ID,
            ]),
            "shape cast",
          );
          const castHits = checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.collector), "shape cast count");
          if (castHits <= 0) {
            distance = 0;
            return this.hitScratch;
          }
          const [fraction, , hitWorld] = checkedValue(
            havok,
            havok.HP_QueryCollector_GetShapeCastResult(this.collector, 0),
            "shape cast result",
          );
          distance = castLength * fraction;
          return fillContactPoint(this.hitScratch, hitWorld, fraction, distance);
        });
        return found?.hasHit ? this.hitFromNative(found, distance) : miss();
      });
    } finally {
      if (!reused) releaseHavokShape(havok, queryShape);
    }
  }

  private reusableQueryShape(shape: BodyColliderShape): HP_ShapeId | null {
    let key: string;
    switch (shape.kind) {
      case "box":
        key = `box:${shape.halfExtents.x}:${shape.halfExtents.y}:${shape.halfExtents.z}`;
        break;
      case "sphere":
        key = `sphere:${shape.radius}`;
        break;
      case "capsule":
        key = `capsule:${shape.radius}:${shape.halfHeight}`;
        break;
      case "cylinder":
        key = `cylinder:${shape.radius}:${shape.height}`;
        break;
      default:
        return null;
    }
    if (this.host.isDisposed()) return null;
    validateColliderShape(shape);
    const cached = this.queryShapes.get(key);
    if (cached) {
      this.queryShapes.delete(key);
      this.queryShapes.set(key, cached);
      return cached;
    }
    const created = createHavokShape(this.host.havok, shape);
    if (this.queryShapes.size >= QUERY_SHAPE_LIMIT) {
      const [oldest, evicted] = this.queryShapes.entries().next().value!;
      this.queryShapes.delete(oldest);
      releaseHavokShape(this.host.havok, evicted);
    }
    this.queryShapes.set(key, created);
    return created;
  }

  createSphereSweep(radius: number): SphereSweepQuery {
    this.host.assertUsable();
    if (this.host.isDisposed()) throw new Error("Cannot create a sphere sweep on a disposed physics backend");
    if (!Number.isFinite(radius) || radius <= 0) throw new Error("Sphere sweep radius must be finite and positive");
    const havok = this.host.havok;
    const worldId = this.host.worldId;
    const shape = checkedValue(
      havok,
      havok.HP_Shape_CreateSphere(ZERO_HAVOK_VEC3, toHavokLength(radius)),
      "sphere sweep shape creation",
    );
    const result = miss();
    const location = { x: 0, y: 0, z: 0 };
    const normal = { x: 0, y: 0, z: 0 };
    const startVec: [number, number, number] = [0, 0, 0];
    const endVec: [number, number, number] = [0, 0, 0];
    let disposed = false;

    const clear = (): HitResult => {
      result.hit = false;
      result.location = null;
      result.normal = null;
      result.distance = 0;
      result.actorId = null;
      result.bodyId = null;
      return result;
    };

    const copyHit = (cp: ContactPoint, distance: number): HitResult => {
      location.x = fromHavokLength(cp[3][0]); location.y = fromHavokLength(cp[3][1]); location.z = fromHavokLength(cp[3][2]);
      normal.x = cp[4][0]; normal.y = cp[4][1]; normal.z = cp[4][2];
      result.hit = true;
      result.location = location;
      result.normal = normal;
      result.distance = distance;
      const owner = this.castHitOwner(cp[0][0], cp[1][0]);
      result.bodyId = owner.bodyId;
      result.actorId = owner.actorId;
      return result;
    };

    const query: SphereSweepQuery = {
      sweep: (sx, sy, sz, ex, ey, ez) => {
        if (disposed || this.host.isDisposed()) return clear();
        this.host.assertUsable();
        if (
          disposed ||
          this.host.isDisposed() ||
          !Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz) ||
          !Number.isFinite(ex) || !Number.isFinite(ey) || !Number.isFinite(ez)
        ) {
          return clear();
        }
        startVec[0] = toHavokLength(sx); startVec[1] = toHavokLength(sy); startVec[2] = toHavokLength(sz);
        endVec[0] = toHavokLength(ex); endVec[1] = toHavokLength(ey); endVec[2] = toHavokLength(ez);
        checked(
          havok,
          havok.HP_World_ShapeProximityWithCollector(worldId, this.collector, [
            shape,
            startVec,
            IDENTITY_HAVOK_QUAT,
            0,
            false,
            NULL_BODY_ID,
          ]),
          "sphere sweep proximity",
        );
        if (checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.collector), "sphere sweep proximity count") > 0) {
          const [proxDist, , hitWorld] = checkedValue(
            havok,
            havok.HP_QueryCollector_GetShapeProximityResult(this.collector, 0),
            "sphere sweep proximity result",
          );
          if (proxDist < -1e-6) return copyHit(hitWorld, 0);
        }
        checked(
          havok,
          havok.HP_World_ShapeCastWithCollector(worldId, this.collector, [
            shape,
            IDENTITY_HAVOK_QUAT,
            startVec,
            endVec,
            false,
            NULL_BODY_ID,
          ]),
          "sphere sweep cast",
        );
        if (checkedValue(havok, havok.HP_QueryCollector_GetNumHits(this.collector), "sphere sweep cast count") <= 0) {
          return clear();
        }
        const [fraction, , hitWorld] = checkedValue(
          havok,
          havok.HP_QueryCollector_GetShapeCastResult(this.collector, 0),
          "sphere sweep cast result",
        );
        return copyHit(hitWorld, Math.hypot(ex - sx, ey - sy, ez - sz) * fraction);
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        releaseHavokShape(havok, shape);
        this.sphereSweeps.delete(query);
        clear();
      },
    };
    this.sphereSweeps.add(query);
    return query;
  }

  private hitFromNative(hit: NativeHit, distance: number): HitResult {
    if (!hit.hasHit) return miss();
    const { bodyId, actorId } = this.castHitOwner(hit.bodyHpId, hit.shapeHpId);
    const location = { x: hit.px, y: hit.py, z: hit.pz };
    const record = bodyId ? this.host.bodies.get(bodyId) : undefined;
    const collider = record ? shapeCollider(record, hit.shapeHpId) : undefined;
    return {
      hit: true,
      location,
      normal: record && collider?.desc.shape.kind === "cylinder"
        ? cylinderSideNormal(record, collider, location, { x: hit.nx, y: hit.ny, z: hit.nz })
        : { x: hit.nx, y: hit.ny, z: hit.nz },
      distance,
      actorId,
      bodyId,
    };
  }

  private castHitOwner(bodyHpId: bigint, shapeHpId: bigint): { bodyId: string | null; actorId: string | null } {
    const bodyId = this.host.bodyIdByHpId.get(Number(bodyHpId)) ?? null;
    const record = bodyId ? this.host.bodies.get(bodyId) : undefined;
    if (!bodyId || !record) return { bodyId, actorId: null };
    return { bodyId, actorId: shapeOwner(record, shapeHpId) };
  }
}
