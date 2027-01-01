import type { HavokPhysicsWithBindings, HP_WorldId } from "@babylonjs/havok";
import type { ColliderDesc, PhysicsContactEvent, Vec3 } from "./types";
import {
  CONTACT_SHAPE_TIE_TOLERANCE,
  colliderSignedDistance,
  inverseTransformPoint,
  localShapeBounds,
} from "./contact-shape";
import { shapeCollider, type BodyRecord, type ColliderRecord } from "./havok-records";
import { checked, checkedValue, embindEnumValue, fromHavokLength } from "./havok-wasm-memory";

function contactDistance(collider: ColliderRecord, x: number, y: number, z: number): number {
  if (collider.bounds === undefined && (collider.desc.shape.kind === "convex" || collider.desc.shape.kind === "mesh"))
    collider.bounds = localShapeBounds(collider.desc.shape);
  return colliderSignedDistance(collider.desc, collider.bounds ?? null, x, y, z);
}

type HitEvent = Extract<PhysicsContactEvent, { kind: "hit" }>;

/** An open overlap of two colliders, `a` ordered before `b` by actor, then collider. */
interface OpenOverlap {
  readonly a: OverlapSide;
  readonly b: OverlapSide;
  contacts: number;
  /** A teleport dropped the native pair; the next step must re-report it. */
  refreshing: boolean;
}

/** One collider of an overlap, the actor it belongs to (a hosted one's own) and the body it is on. */
interface OverlapSide {
  readonly body: BodyRecord;
  readonly actorId: string;
  readonly colliderId: string;
}

/** The colliders' key in ordered overlap maps. */
function overlapKey(a: string, b: string): string {
  return a < b ? `${a.length}:${a}${b}` : `${b.length}:${b}${a}`;
}

function copyHit(hit: HitEvent): HitEvent {
  return { ...hit, location: { ...hit.location }, normal: { ...hit.normal } };
}

/** What the contact pipeline reads from the backend that owns the world; it never calls back. */
export interface HavokContactHost {
  readonly havok: HavokPhysicsWithBindings;
  readonly worldId: HP_WorldId;
  readonly bodies: ReadonlyMap<string, BodyRecord>;
  readonly bodyIdByHpId: ReadonlyMap<number, string>;
  readonly collidersByOwner: ReadonlyMap<string, ReadonlySet<ColliderRecord>>;
}

/**
 * The Havok backend's direct contact pipeline: reads Havok 1.3.14's native collision and trigger event lists after
 * each step, turns them into contact events queued until `poll`, keeps trigger pairs open across shape and
 * teleport changes, and defers reporting changes while a body has open overlaps.
 */
export class HavokContacts {
  private readonly host: HavokContactHost;
  private readonly collideEventMask: number;
  private readonly collisionStarted: number;
  private readonly collisionContinued: number;
  private readonly collisionFinished: number;
  private readonly triggerEntered: number;
  private readonly triggerExited: number;
  /** Contact reporting changes waiting for the body's open trigger overlaps to end (`requestReporting`). */
  private readonly pendingReporting = new Map<BodyRecord, boolean>();
  /** The reporting bodies that are not dynamic: with none of them solid, no touch of a silent kinematic body is wanted. */
  private readonly fixedReporters = new Set<BodyRecord>();
  /** Bodies refreshed or retired since the last native step, whose overlap exits it reports are of pairs long handled. */
  private readonly resetTriggerBodies = new Set<BodyRecord>();
  /** The bodies one `refreshTriggerPairs` is about. */
  private readonly refreshedBodies = new Set<BodyRecord>();
  private pendingContacts: PhysicsContactEvent[] = [];
  /** The actor pairs (`actorAId` → `actorBId`, ordered) with a hit pending: within one poll window the first of a pair wins. */
  private readonly pendingHits = new Map<string, Set<string>>();
  /** The native body handles each pending event came from; events may name hosted actors. */
  private readonly eventBodies = new WeakMap<PhysicsContactEvent, readonly [number, number]>();
  private readonly tmpContactPoint = { x: 0, y: 0, z: 0 };
  private readonly tmpEventPoint: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly tmpEventNormal: Vec3 = { x: 0, y: 0, z: 0 };
  /** WASM heap views, recreated only when `havok.HEAPU8.buffer` is replaced by memory growth (`refreshHeapViews`). */
  private heapInt32: Int32Array<ArrayBufferLike> = new Int32Array(0);
  private heapFloat32: Float32Array<ArrayBufferLike> = new Float32Array(0);
  /** The open overlaps of solid and trigger colliders, by pair (`overlapKey`). */
  private readonly activeTriggerPairs = new Map<string, OpenOverlap>();
  /**
   * Each touching actor pair's latest hit (a copy: scripts get an event's own vectors), its bodies and the step that
   * last saw it, by ordered actor pair.
   */
  private readonly touching = new Map<string, Map<string, { hit: HitEvent; bodies: readonly [number, number]; step: number }>>();
  /** Counts native steps, to tell the pairs of `touching` this one saw. */
  private step = 0;
  /** Keys of the open overlaps Havok reported no entry for (`holdOverlap`): each is one contact of its pair. */
  private readonly heldOverlaps = new Set<string>();

  constructor(host: HavokContactHost) {
    this.host = host;
    const et = host.havok.EventType;
    this.collisionStarted = embindEnumValue(et.COLLISION_STARTED);
    this.collisionContinued = embindEnumValue(et.COLLISION_CONTINUED);
    this.collisionFinished = embindEnumValue(et.COLLISION_FINISHED);
    // Havok 1.3.14 WASM emits 8 (TRIGGER_ENTERED) / 16 (TRIGGER_EXITED) without exposing them on runtime `EventType`.
    this.triggerEntered = 8;
    this.triggerExited = 16;
    this.collideEventMask = this.collisionStarted | this.collisionContinued | this.collisionFinished;
  }

  /** Apply the body's current `reporting` flag to Havok's native event mask. */
  applyEventMask(record: BodyRecord): void {
    checked(
      this.host.havok,
      this.host.havok.HP_Body_SetEventMask(
        record.hpBodyId,
        record.reporting ? this.collideEventMask : 0,
      ),
      "body event mask",
    );
    this.noteReporter(record);
  }

  /** Call when the body's motion type changed; a changed `reporting` flag comes through `applyEventMask`. */
  noteReporter(record: BodyRecord): void {
    if (record.reporting && record.desc.motionType !== "dynamic") this.fixedReporters.add(record);
    else this.fixedReporters.delete(record);
  }

  /** Whether a solid body that is not dynamic reports, so that a silent kinematic body's touch of it must be found. */
  touchesHeard(): boolean {
    for (const record of this.fixedReporters)
      for (const collider of record.colliders.values()) if (!collider.desc.isTrigger) return true;
    return false;
  }

  private refreshHeapViews(): void {
    const buffer = this.host.havok.HEAPU8.buffer;
    if (this.heapInt32.buffer === buffer) return;
    this.heapInt32 = new Int32Array(buffer);
    this.heapFloat32 = new Float32Array(buffer);
  }

  /**
   * Drain Havok's native collision and trigger event buffers generated by the latest `HP_World_Step`: collisions
   * first, then triggers, the order Babylon's `HavokPlugin` reported them in.
   */
  drainNativeEvents(): void {
    this.step++;
    const havok = this.host.havok;
    const worldId = this.host.worldId;
    const worldAddr = Number(worldId[0]);

    // 1. Collision events (memory layout matches Havok 1.3.14 CollisionEvent).
    let collisionAddr = havok.HP_World_GetCollisionEvents(worldId)[1];
    if (collisionAddr) {
      this.refreshHeapViews();
      const int32 = this.heapInt32;
      const float32 = this.heapFloat32;
      const point = this.tmpEventPoint;
      const normal = this.tmpEventNormal;
      while (collisionAddr) {
        const base = collisionAddr >> 2;
        const eventType = int32[base]!;
        const offA = base + 2;
        const offB = base + 18;
        const bodyA = int32[offA]! >>> 0;
        const bodyB = int32[offB]! >>> 0;
        if (eventType !== this.collisionFinished) {
          const ax = float32[offA + 8]!, ay = float32[offA + 9]!, az = float32[offA + 10]!;
          const nx = float32[offA + 11]!, ny = float32[offA + 12]!, nz = float32[offA + 13]!;
          const bx = float32[offB + 8]!, by = float32[offB + 9]!, bz = float32[offB + 10]!;
          // Points and distances in Havok metres (`HAVOK_METRES_PER_UNIT`), back to world units.
          const distance = fromHavokLength((bx - ax) * nx + (by - ay) * ny + (bz - az) * nz);
          point.x = fromHavokLength(ax); point.y = fromHavokLength(ay); point.z = fromHavokLength(az);
          normal.x = nx; normal.y = ny; normal.z = nz;
          this.recordNativeContact(
            bodyA,
            bodyB,
            point,
            normal,
            distance,
          );
        }
        collisionAddr = havok.HP_World_GetNextCollisionEvent(worldAddr, collisionAddr);
      }
    }

    // 2. Trigger events (memory layout matches Havok 1.3.14 TriggerEvent).
    let triggerAddr = havok.HP_World_GetTriggerEvents(worldId)[1];
    if (triggerAddr) {
      this.refreshHeapViews();
      const int32 = this.heapInt32;
      while (triggerAddr) {
        const base = triggerAddr >> 2;
        const eventType = int32[base]!;
        const bodyA = int32[base + 2]! >>> 0;
        const bodyB = int32[base + 6]! >>> 0;
        this.recordNativeOverlap(bodyA, int32[base + 4]! >>> 0, bodyB, int32[base + 8]! >>> 0, eventType === this.triggerExited);
        triggerAddr = havok.HP_World_GetNextTriggerEvent(worldId, triggerAddr);
      }
    }
  }

  /** Contacts recorded since the previous poll. */
  poll(): PhysicsContactEvent[] {
    const events = this.pendingContacts;
    this.clearPendingContacts();
    return events;
  }

  /** A touch Havok raised no event for (`HavokQueries.kinematicTouches`): a hit between the two bodies this step. */
  recordTouch(otherHpBodyId: number, kinematicHpBodyId: number, point: Vec3, normal: Vec3): void {
    this.recordNativeContact(otherHpBodyId, kinematicHpBodyId, point, normal, 0);
  }

  /**
   * Havok raises no event for a pair asleep in contact, though it still touches: its hit repeats every step, as it
   * does awake, until one of them wakes. Whatever parts them wakes them first.
   */
  repeatRestingHits(): void {
    this.touching.forEach((others, actorAId) => {
      others.forEach((touch, actorBId) => {
        if (touch.step === this.step) return;
        if (!this.asleepTogether(touch.bodies)) {
          others.delete(actorBId);
          if (!others.size) this.touching.delete(actorAId);
          return;
        }
        touch.step = this.step;
        if (this.isHitPending(actorAId, actorBId)) return;
        const hit = copyHit(touch.hit);
        this.enqueueContact(hit);
        this.eventBodies.set(hit, touch.bodies);
      });
    });
  }

  /** Whether the pair still exists and reports, and each dynamic body of it (at least one) sleeps. */
  private asleepTogether(bodies: readonly [number, number]): boolean {
    let dynamic = false, reporting = false;
    for (const hpBodyId of bodies) {
      const record = this.host.bodies.get(this.host.bodyIdByHpId.get(hpBodyId) ?? "");
      if (!record) return false;
      reporting ||= record.reporting;
      if (record.desc.motionType !== "dynamic") continue;
      dynamic = true;
      const state = checkedValue(this.host.havok, this.host.havok.HP_Body_GetActivationState(record.hpBodyId), "body activation");
      if (state !== this.host.havok.ActivationState.INACTIVE) return false;
    }
    return dynamic && reporting;
  }

  private noteTouch(hit: HitEvent, bodies: readonly [number, number]): void {
    let others = this.touching.get(hit.actorAId);
    if (!others) this.touching.set(hit.actorAId, (others = new Map()));
    const touch = others.get(hit.actorBId);
    if (!touch) {
      others.set(hit.actorBId, { hit: copyHit(hit), bodies, step: this.step });
      return;
    }
    Object.assign(touch.hit.location, hit.location);
    Object.assign(touch.hit.normal, hit.normal);
    touch.hit.colliderAId = hit.colliderAId;
    touch.hit.colliderBId = hit.colliderBId;
    touch.bodies = bodies;
    touch.step = this.step;
  }

  /** Whether the two colliders overlap, confirmed since a teleport or a new shape of either body. */
  overlapOpen(a: ColliderRecord, b: ColliderRecord): boolean {
    return this.activeTriggerPairs.get(overlapKey(a.desc.id, b.desc.id))?.refreshing === false;
  }

  /** Opens, or confirms, an overlap that Havok raises no entry event for; `releaseHeldOverlaps` gives it up. */
  holdOverlap(a: BodyRecord, colliderA: ColliderRecord, b: BodyRecord, colliderB: ColliderRecord): void {
    this.recordOverlap(a, colliderA, b, colliderB, false);
    // Not opened between the colliders of one actor.
    if (this.overlapOpen(colliderA, colliderB)) this.heldOverlaps.add(overlapKey(colliderA.desc.id, colliderB.desc.id));
  }

  /** Gives up each held overlap that Havok has entered by now, and ends each whose colliders no longer `overlap`. */
  releaseHeldOverlaps(overlap: (a: BodyRecord, colliderA: ColliderRecord, b: BodyRecord, colliderB: ColliderRecord) => boolean): void {
    for (const key of this.heldOverlaps) {
      const pair = this.activeTriggerPairs.get(key);
      if (pair?.contacts === 1) {
        const { a, b } = pair, colliderA = a.body.colliders.get(a.colliderId), colliderB = b.body.colliders.get(b.colliderId);
        if (colliderA && colliderB && overlap(a.body, colliderA, b.body, colliderB)) continue;
      }
      this.heldOverlaps.delete(key);
      if (!pair || --pair.contacts > 0) continue;
      this.activeTriggerPairs.delete(key);
      this.pushOverlapEnd(pair);
    }
  }

  /** After the native step: overlap exits of bodies refreshed or retired before it are no longer ignored. */
  nativeStepEnded(): void {
    this.resetTriggerBodies.clear();
  }

  /** Retries the reporting changes that waited for open overlaps; a body still in one keeps waiting. */
  applyPendingReporting(): void {
    if (this.pendingReporting.size)
      for (const [record, enabled] of [...this.pendingReporting]) this.requestReporting(record, enabled);
  }

  /** Drops a destroyed body's reporting, and its pending change. */
  forgetBody(record: BodyRecord): void {
    this.fixedReporters.delete(record);
    this.pendingReporting.delete(record);
  }

  /** Drops every pending contact, open overlap and reporting change; the backend calls it on disposal. */
  clear(): void {
    this.fixedReporters.clear();
    this.pendingReporting.clear();
    this.activeTriggerPairs.clear();
    this.heldOverlaps.clear();
    this.touching.clear();
    this.clearPendingContacts();
    this.resetTriggerBodies.clear();
  }

  /**
   * Changing a native body's event mask while it overlaps a trigger ends that overlap with an exit event the real
   * exit never follows, so a body in an open overlap keeps its mask and changes it once the overlap ends.
   * Hit events carry no state and follow the mask at once.
   */
  requestReporting(record: BodyRecord, enabled: boolean): void {
    if (record.reporting === enabled) {
      this.pendingReporting.delete(record);
      return;
    }
    if (this.inOpenOverlap(record)) {
      this.pendingReporting.set(record, enabled);
      return;
    }
    this.pendingReporting.delete(record);
    record.reporting = enabled;
    this.applyEventMask(record);
  }

  private inOpenOverlap(record: BodyRecord): boolean {
    for (const pair of this.activeTriggerPairs.values()) if (pair.a.body === record || pair.b.body === record) return true;
    return false;
  }

  private bodyForHp(bodyHpId: number): BodyRecord | undefined {
    const bodyId = this.host.bodyIdByHpId.get(bodyHpId);
    return bodyId ? this.host.bodies.get(bodyId) : undefined;
  }

  /** A native trigger event names both bodies and, of a compound, the child shapes that met. */
  private recordNativeOverlap(bodyAHpId: number, shapeAHpId: number, bodyBHpId: number, shapeBHpId: number, exited: boolean): void {
    const a = this.bodyForHp(bodyAHpId), b = this.bodyForHp(bodyBHpId);
    if (!a || !b) return;
    if (exited && (this.resetTriggerBodies.has(a) || this.resetTriggerBodies.has(b))) return;
    const colliderA = shapeCollider(a, BigInt(shapeAHpId)), colliderB = shapeCollider(b, BigInt(shapeBHpId));
    if (colliderA && colliderB) this.recordOverlap(a, colliderA, b, colliderB, exited);
  }

  private recordOverlap(bodyA: BodyRecord, colliderA: ColliderRecord, bodyB: BodyRecord, colliderB: ColliderRecord, exited: boolean): void {
    const actorA = colliderA.desc.actorId ?? bodyA.desc.actorId, actorB = colliderB.desc.actorId ?? bodyB.desc.actorId;
    // A hosted actor's trigger body meets its own shapes on the host.
    if (actorA === actorB) return;
    const key = overlapKey(colliderA.desc.id, colliderB.desc.id);
    const open = this.activeTriggerPairs.get(key);
    if (exited) {
      if (!open || --open.contacts > 0) return;
      this.activeTriggerPairs.delete(key);
      this.heldOverlaps.delete(key);
      this.pushOverlapEnd(open);
      return;
    }
    if (open) {
      // Includes a teleported pair re-entering: its overlap never ended.
      open.contacts += 1;
      open.refreshing = false;
      return;
    }
    const sideA = { body: bodyA, actorId: actorA, colliderId: colliderA.desc.id };
    const sideB = { body: bodyB, actorId: actorB, colliderId: colliderB.desc.id };
    const pair: OpenOverlap = { a: actorA < actorB ? sideA : sideB, b: actorA < actorB ? sideB : sideA, contacts: 1, refreshing: false };
    this.activeTriggerPairs.set(key, pair);
    this.pushOverlap("overlapBegin", pair);
  }

  private recordNativeContact(bodyAHpId: number, bodyBHpId: number, point: Vec3, normal: Vec3, distance: number): void {
    const actorAId = this.bodyForHp(bodyAHpId)?.desc.actorId;
    const actorBId = this.bodyForHp(bodyBHpId)?.desc.actorId;
    if (!actorAId || !actorBId || actorAId === actorBId) return;
    // On a compound hosting other actors' shapes, each side's contact point picks the shape it touched.
    const touchedA = this.touchedCollider(bodyAHpId, point.x, point.y, point.z);
    const touchedB = this.touchedCollider(
      bodyBHpId,
      point.x + normal.x * distance,
      point.y + normal.y * distance,
      point.z + normal.z * distance,
    );
    let a = touchedA?.actorId ?? actorAId, b = touchedB?.actorId ?? actorBId;
    if (a === b) return;
    const swapped = a > b;
    if (swapped ? this.isHitPending(b, a) : this.isHitPending(a, b)) {
      const touch = swapped ? this.touching.get(b)?.get(a) : this.touching.get(a)?.get(b);
      if (touch) touch.step = this.step;
      return;
    }
    // Other bodies name their actor's first collider.
    let colliderAId = touchedA?.id ?? this.firstColliderIdForActor(a);
    let colliderBId = touchedB?.id ?? this.firstColliderIdForActor(b);
    if (swapped) {
      [a, b] = [b, a];
      [colliderAId, colliderBId] = [colliderBId, colliderAId];
    }
    const sign = swapped ? -1 : 1;
    const hit: HitEvent = {
      kind: "hit",
      actorAId: a,
      actorBId: b,
      ...(colliderAId ? { colliderAId } : {}),
      ...(colliderBId ? { colliderBId } : {}),
      location: { x: point.x, y: point.y, z: point.z },
      normal: { x: sign * normal.x, y: sign * normal.y, z: sign * normal.z },
    };
    this.enqueueContact(hit);
    const bodies = [bodyAHpId, bodyBHpId] as const;
    this.eventBodies.set(hit, bodies);
    this.noteTouch(hit, bodies);
  }

  private pushOverlap(kind: "overlapBegin" | "overlapEnd", { a, b }: OpenOverlap): void {
    const event: PhysicsContactEvent = { kind, actorAId: a.actorId, actorBId: b.actorId, colliderAId: a.colliderId, colliderBId: b.colliderId };
    this.enqueueContact(event);
    this.eventBodies.set(event, [Number(a.body.hpBodyId[0]), Number(b.body.hpBodyId[0])]);
  }

  private pushOverlapEnd(pair: OpenOverlap): void {
    this.pushOverlap("overlapEnd", pair);
  }

  /** Whether a hit of the ordered pair `actorAId`, `actorBId` is already pending. */
  private isHitPending(actorAId: string, actorBId: string): boolean {
    return this.pendingHits.get(actorAId)?.has(actorBId) ?? false;
  }

  private markPending(event: PhysicsContactEvent): void {
    if (event.kind !== "hit") return;
    let others = this.pendingHits.get(event.actorAId);
    if (!others) this.pendingHits.set(event.actorAId, (others = new Set()));
    others.add(event.actorBId);
  }

  private enqueueContact(event: PhysicsContactEvent): void {
    this.pendingContacts.push(event);
    this.markPending(event);
  }

  private clearPendingContacts(): void {
    this.pendingContacts = [];
    this.pendingHits.clear();
  }

  /** Keeps the pending events `keep` accepts, in order, and the pending hits of exactly those events. */
  private retainPendingContacts(keep: (event: PhysicsContactEvent) => boolean): void {
    const events: PhysicsContactEvent[] = [];
    this.pendingHits.clear();
    for (const event of this.pendingContacts) {
      if (!keep(event)) continue;
      events.push(event);
      this.markPending(event);
    }
    this.pendingContacts = events;
  }

  /**
   * The solid collider of a compound hosting other actors' shapes that a
   * contact at world point (x, y, z) touched: the nearest or most deeply
   * containing shape, with ties within `CONTACT_SHAPE_TIE_TOLERANCE` going to
   * the lowest collider ID. Undefined for bodies without hosted shapes, which
   * keep the per-body attribution.
   */
  private touchedCollider(bodyHpId: number, x: number, y: number, z: number): ColliderDesc | undefined {
    const bodyId = this.host.bodyIdByHpId.get(bodyHpId);
    const record = bodyId ? this.host.bodies.get(bodyId) : undefined;
    if (!record?.hostsShapes) return undefined;
    // Hosts are never static, so `record.pose` holds the post-step pose synced before event draining.
    const local = inverseTransformPoint(this.tmpContactPoint, x, y, z, record.pose.position, record.pose.rotation);
    let nearest = Infinity;
    for (const collider of record.colliders.values())
      if (!collider.desc.isTrigger) nearest = Math.min(nearest, contactDistance(collider, local.x, local.y, local.z));
    if (nearest === Infinity) return undefined;
    let touched: ColliderDesc | undefined;
    for (const collider of record.colliders.values()) {
      if (collider.desc.isTrigger || (touched && collider.desc.id > touched.id)) continue;
      if (contactDistance(collider, local.x, local.y, local.z) <= nearest + CONTACT_SHAPE_TIE_TOLERANCE)
        touched = collider.desc;
    }
    return touched;
  }

  private firstColliderIdForActor(actorId: string): string | undefined {
    const owned = this.host.collidersByOwner.get(actorId);
    if (!owned) return undefined;
    let first: ColliderRecord | undefined;
    for (const collider of owned) if (!first || collider.seq < first.seq) first = collider;
    return first?.desc.id;
  }

  /**
   * A successful teleport refreshes native world membership, which drops each
   * body's native pairs without exit callbacks. Its overlaps stay
   * open until the next native step: a pair still overlapping re-enters there
   * without a repeated Begin Overlap, and any other pair ends after that step.
   */
  refreshTriggerPairs(records: readonly BodyRecord[]): void {
    if (records.length === 0) return;
    if (this.pendingContacts.length > 0) {
      this.retainPendingContacts((event) => event.kind !== "hit" || !records.some((record) => this.pendingInvolves(event, record)));
    }
    const moved = this.refreshedBodies;
    moved.clear();
    for (const record of records) {
      moved.add(record);
      this.resetTriggerBodies.add(record);
    }
    for (const [key, pair] of this.activeTriggerPairs) {
      if (!moved.has(pair.a.body) && !moved.has(pair.b.body)) continue;
      pair.contacts = 0;
      pair.refreshing = true;
      this.heldOverlaps.delete(key);
    }
  }

  /** Whether a pending event came from `record`'s body, including events naming actors it hosts. */
  private pendingInvolves(event: PhysicsContactEvent, record: BodyRecord): boolean {
    const bodies = this.eventBodies.get(event), body = Number(record.hpBodyId[0]);
    return bodies?.[0] === body || bodies?.[1] === body;
  }

  endUnconfirmedTriggerPairs(): void {
    for (const [key, pair] of this.activeTriggerPairs) {
      if (!pair.refreshing) continue;
      this.activeTriggerPairs.delete(key);
      this.pushOverlapEnd(pair);
    }
  }

  retireTriggerPairs(record: BodyRecord): void {
    this.retainPendingContacts((event) => event.kind === "overlapEnd" || !this.pendingInvolves(event, record));
    for (const [key, pair] of this.activeTriggerPairs) {
      if (pair.a.body !== record && pair.b.body !== record) continue;
      this.activeTriggerPairs.delete(key);
      this.heldOverlaps.delete(key);
      this.pushOverlapEnd(pair);
    }
    this.resetTriggerBodies.add(record);
  }
}
