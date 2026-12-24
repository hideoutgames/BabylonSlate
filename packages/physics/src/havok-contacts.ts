import type { HavokPhysicsWithBindings, HP_WorldId } from "@babylonjs/havok";
import type { ColliderDesc, PhysicsContactEvent, Vec3 } from "./types";
import {
  CONTACT_SHAPE_TIE_TOLERANCE,
  colliderSignedDistance,
  inverseTransformPoint,
  localShapeBounds,
} from "./contact-shape";
import type { BodyRecord, ColliderRecord } from "./havok-records";
import { checked, checkedValue, embindEnumValue, fromHavokLength } from "./havok-wasm-memory";

/** Bit of each contact kind in `HavokContacts.pendingKinds`. */
const KIND_BIT: Readonly<Record<PhysicsContactEvent["kind"], number>> = { hit: 1, overlapBegin: 2, overlapEnd: 4 };

function contactDistance(collider: ColliderRecord, x: number, y: number, z: number): number {
  if (collider.bounds === undefined && (collider.desc.shape.kind === "convex" || collider.desc.shape.kind === "mesh"))
    collider.bounds = localShapeBounds(collider.desc.shape);
  return colliderSignedDistance(collider.desc, collider.bounds ?? null, x, y, z);
}

type HitEvent = Extract<PhysicsContactEvent, { kind: "hit" }>;

/** An actor pair's key in ordered (`a` before `b`) overlap maps. */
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
 * each step, turns them into actor contact events queued until `poll`, keeps trigger pairs open across shape and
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
  private readonly resetTriggerActors = new Set<string>();
  /** The actors one `refreshTriggerPairs` is about. */
  private readonly refreshedActors = new Set<string>();
  private pendingContacts: PhysicsContactEvent[] = [];
  /**
   * `KIND_BIT`s of the kinds pending per ordered actor pair (`actorAId` → `actorBId`): within one poll window the
   * first event of each kind per pair wins, and a repeated one is dropped with two lookups and no allocation.
   */
  private readonly pendingKinds = new Map<string, Map<string, number>>();
  /** The native body handles each pending hit came from; hits may name hosted actors. */
  private readonly hitBodies = new WeakMap<PhysicsContactEvent, readonly [number, number]>();
  private readonly tmpContactPoint = { x: 0, y: 0, z: 0 };
  private readonly tmpEventPoint: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly tmpEventNormal: Vec3 = { x: 0, y: 0, z: 0 };
  /** WASM heap views, recreated only when `havok.HEAPU8.buffer` is replaced by memory growth (`refreshHeapViews`). */
  private heapInt32: Int32Array<ArrayBufferLike> = new Int32Array(0);
  private heapFloat32: Float32Array<ArrayBufferLike> = new Float32Array(0);
  private readonly activeTriggerPairs = new Map<
    string,
    {
      actorAId: string;
      actorBId: string;
      /** The begin event's colliders, so every end routes to the same components. */
      colliderAId?: string;
      colliderBId?: string;
      contacts: number;
      /** A teleport dropped the native pair; the next step must re-report it. */
      refreshing: boolean;
    }
  >();
  /**
   * Each touching actor pair's latest hit (a copy: scripts get an event's own vectors), its bodies and the step that
   * last saw it, by ordered actor pair.
   */
  private readonly touching = new Map<string, Map<string, { hit: HitEvent; bodies: readonly [number, number]; step: number }>>();
  /** Counts native steps, to tell the pairs of `touching` this one saw. */
  private step = 0;
  /**
   * Open overlaps Havok reported no entry for (`holdOverlap`), by pair key: each is one contact of its pair. `ending`:
   * Havok reported the exit of a compound's last shape, and another it missed may still be inside.
   */
  private readonly heldOverlaps = new Map<string, { a: BodyRecord; b: BodyRecord; ending: boolean }>();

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
            eventType,
            false,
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
        this.recordNativeContact(
          bodyA,
          bodyB,
          eventType,
          true,
          null,
          null,
          0,
        );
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
    this.recordNativeContact(otherHpBodyId, kinematicHpBodyId, this.collisionStarted, false, point, normal, 0);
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
        if (this.isPending("hit", actorAId, actorBId)) return;
        const hit = copyHit(touch.hit);
        this.enqueueContact(hit);
        this.hitBodies.set(hit, touch.bodies);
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

  /** Whether the bodies' actors overlap, confirmed since a teleport or a new shape of either. */
  overlapOpen(a: BodyRecord, b: BodyRecord): boolean {
    return this.activeTriggerPairs.get(overlapKey(a.desc.actorId, b.desc.actorId))?.refreshing === false;
  }

  /** Opens, or confirms, an overlap that Havok raises no entry event for; `releaseHeldOverlaps` gives it up. */
  holdOverlap(a: BodyRecord, b: BodyRecord): void {
    this.recordNativeContact(Number(a.hpBodyId[0]), Number(b.hpBodyId[0]), this.triggerEntered, true, null, null, 0);
    // Not opened between a host and the trigger of an actor it hosts.
    if (this.overlapOpen(a, b)) this.heldOverlaps.set(overlapKey(a.desc.actorId, b.desc.actorId), { a, b, ending: false });
  }

  /**
   * Gives up each held overlap that Havok has entered by now, and ends each whose bodies no longer `overlap`; `entry`
   * asks for one deep enough to open, not only to stay open.
   */
  releaseHeldOverlaps(overlap: (a: BodyRecord, b: BodyRecord, entry: boolean) => boolean): void {
    for (const [key, held] of this.heldOverlaps) {
      const pair = this.activeTriggerPairs.get(key);
      if (pair?.contacts === 1 && overlap(held.a, held.b, held.ending)) {
        held.ending = false;
        continue;
      }
      this.heldOverlaps.delete(key);
      if (!pair || --pair.contacts > 0) continue;
      this.activeTriggerPairs.delete(key);
      this.pushOverlapEnd(pair);
    }
  }

  /** After the native step: overlap exits naming actors refreshed or retired before it are no longer ignored. */
  nativeStepEnded(): void {
    this.resetTriggerActors.clear();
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
    this.resetTriggerActors.clear();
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
    if (this.inOpenOverlap(record.desc.actorId)) {
      this.pendingReporting.set(record, enabled);
      return;
    }
    this.pendingReporting.delete(record);
    record.reporting = enabled;
    this.applyEventMask(record);
  }

  private inOpenOverlap(actorId: string): boolean {
    for (const pair of this.activeTriggerPairs.values()) if (pair.actorAId === actorId || pair.actorBId === actorId) return true;
    return false;
  }

  private recordNativeContact(
    bodyAHpId: number,
    bodyBHpId: number,
    eventType: number,
    isTriggerEvent: boolean,
    point: Vec3 | null,
    normal: Vec3 | null,
    distance: number,
  ): void {
    const actorAId = this.actorIdForHpBody(bodyAHpId);
    const actorBId = this.actorIdForHpBody(bodyBHpId);
    if (!actorAId || !actorBId || actorAId === actorBId) return;
    let kind: PhysicsContactEvent["kind"] | null = null;
    if (isTriggerEvent) {
      // A hosted actor's trigger body would overlap its own shapes on the
      // host, and per-body events cannot tell those from the host's shapes.
      if (
        this.hostsShapesOf(bodyBHpId, actorAId) ||
        this.hostsShapesOf(bodyAHpId, actorBId)
      )
        return;
      kind = eventType === this.triggerExited ? "overlapEnd" : "overlapBegin";
    } else if (
      eventType === this.collisionStarted ||
      eventType === this.collisionContinued
    ) {
      kind = "hit";
    }
    if (!kind) return;
    let a = actorAId;
    let b = actorBId;
    let colliderAId: string | undefined;
    let colliderBId: string | undefined;
    if (kind === "hit" && point) {
      // Havok reports bodies rather than child shapes. On a compound hosting
      // other actors' shapes, each side's contact point picks the shape it touched.
      const touchedA = this.touchedCollider(bodyAHpId, point.x, point.y, point.z);
      const touchedB = this.touchedCollider(
        bodyBHpId,
        point.x + (normal?.x ?? 0) * distance,
        point.y + (normal?.y ?? 0) * distance,
        point.z + (normal?.z ?? 0) * distance,
      );
      if (touchedA) {
        a = touchedA.actorId ?? actorAId;
        colliderAId = touchedA.id;
      }
      if (touchedB) {
        b = touchedB.actorId ?? actorBId;
        colliderBId = touchedB.id;
      }
      if (a === b) return;
    }
    // Other bodies name their actor's first collider. On a trigger actor route
    // overlap events to its trigger component, even after a blocking collider.
    const swapped = a > b;
    if (kind === "hit" && (swapped ? this.isPending(kind, b, a) : this.isPending(kind, a, b))) {
      const touch = swapped ? this.touching.get(b)?.get(a) : this.touching.get(a)?.get(b);
      if (touch) touch.step = this.step;
      return;
    }
    colliderAId ??= this.firstColliderIdForActor(a, isTriggerEvent);
    colliderBId ??= this.firstColliderIdForActor(b, isTriggerEvent);
    if (swapped) {
      const swap = a;
      a = b;
      b = swap;
      const swapCollider = colliderAId;
      colliderAId = colliderBId;
      colliderBId = swapCollider;
    }
    if (kind === "overlapBegin" || kind === "overlapEnd") {
      // Havok reports each overlapping child-shape pair. Keep the actor overlap
      // alive until its final shape leaves, including events on later ticks.
      const pairKey = overlapKey(a, b);
      const pair = this.activeTriggerPairs.get(pairKey);
      if (kind === "overlapBegin") {
        if (pair) {
          // Includes a teleported pair re-entering: its overlap never ended.
          pair.contacts += 1;
          pair.refreshing = false;
          return;
        }
        this.activeTriggerPairs.set(pairKey, {
          actorAId: a,
          actorBId: b,
          ...(colliderAId ? { colliderAId } : {}),
          ...(colliderBId ? { colliderBId } : {}),
          contacts: 1,
          refreshing: false,
        });
      } else {
        if (this.resetTriggerActors.has(a) || this.resetTriggerActors.has(b))
          return;
        if (!pair) return;
        pair.contacts -= 1;
        if (pair.contacts > 0) return;
        const bodyA = this.host.bodies.get(this.host.bodyIdByHpId.get(bodyAHpId)!)!;
        const bodyB = this.host.bodies.get(this.host.bodyIdByHpId.get(bodyBHpId)!)!;
        if (bodyA.colliders.size > 1 || bodyB.colliders.size > 1) {
          pair.contacts = 1;
          this.heldOverlaps.set(pairKey, { a: bodyA, b: bodyB, ending: true });
          return;
        }
        this.activeTriggerPairs.delete(pairKey);
        // End on the colliders the begin event named.
        colliderAId = pair.colliderAId;
        colliderBId = pair.colliderBId;
      }
    }
    if (kind !== "hit" && this.isPending(kind, a, b)) return;
    const pair = {
      actorAId: a,
      actorBId: b,
      ...(colliderAId ? { colliderAId } : {}),
      ...(colliderBId ? { colliderBId } : {}),
    };
    if (kind !== "hit") {
      this.enqueueContact({ kind, ...pair });
      return;
    }
    const sign = swapped ? -1 : 1;
    const hit: HitEvent = {
      kind,
      ...pair,
      location: {
        x: point?.x ?? 0,
        y: point?.y ?? 0,
        z: point?.z ?? 0,
      },
      normal: {
        x: sign * (normal?.x ?? 0),
        y: sign * (normal?.y ?? 1),
        z: sign * (normal?.z ?? 0),
      },
    };
    this.enqueueContact(hit);
    const bodies = [bodyAHpId, bodyBHpId] as const;
    this.hitBodies.set(hit, bodies);
    this.noteTouch(hit, bodies);
  }

  /** Ends an actor overlap with the colliders its begin event named. */
  private pushOverlapEnd(pair: { actorAId: string; actorBId: string; colliderAId?: string; colliderBId?: string }): void {
    this.enqueueContact({
      kind: "overlapEnd",
      actorAId: pair.actorAId,
      actorBId: pair.actorBId,
      ...(pair.colliderAId ? { colliderAId: pair.colliderAId } : {}),
      ...(pair.colliderBId ? { colliderBId: pair.colliderBId } : {}),
    });
  }

  /** Whether an event of `kind` for the ordered pair `actorAId`, `actorBId` is already pending. */
  private isPending(kind: PhysicsContactEvent["kind"], actorAId: string, actorBId: string): boolean {
    return ((this.pendingKinds.get(actorAId)?.get(actorBId) ?? 0) & KIND_BIT[kind]) !== 0;
  }

  private markPending(event: PhysicsContactEvent): void {
    let kinds = this.pendingKinds.get(event.actorAId);
    if (!kinds) this.pendingKinds.set(event.actorAId, (kinds = new Map()));
    kinds.set(event.actorBId, (kinds.get(event.actorBId) ?? 0) | KIND_BIT[event.kind]);
  }

  private enqueueContact(event: PhysicsContactEvent): void {
    this.pendingContacts.push(event);
    this.markPending(event);
  }

  private clearPendingContacts(): void {
    this.pendingContacts = [];
    this.pendingKinds.clear();
  }

  /** Keeps the pending events `keep` accepts, in order, and the pending kinds of exactly those events. */
  private retainPendingContacts(keep: (event: PhysicsContactEvent) => boolean): void {
    const events: PhysicsContactEvent[] = [];
    this.pendingKinds.clear();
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

  private firstColliderIdForActor(
    actorId: string,
    preferTrigger = false,
  ): string | undefined {
    const owned = this.host.collidersByOwner.get(actorId);
    if (!owned) return undefined;
    let first: ColliderRecord | undefined;
    let firstTrigger: ColliderRecord | undefined;
    for (const collider of owned) {
      if (!first || collider.seq < first.seq) first = collider;
      if (preferTrigger && collider.desc.isTrigger && (!firstTrigger || collider.seq < firstTrigger.seq))
        firstTrigger = collider;
    }
    return (firstTrigger ?? first)?.desc.id;
  }

  /** Whether `bodyHpId`'s compound includes a child shape hosted for `actorId`. */
  private hostsShapesOf(bodyHpId: number, actorId: string): boolean {
    const bodyId = this.host.bodyIdByHpId.get(bodyHpId);
    const record = bodyId ? this.host.bodies.get(bodyId) : undefined;
    if (!record) return false;
    for (const collider of record.colliders.values())
      if (collider.desc.actorId === actorId) return true;
    return false;
  }

  private actorIdForHpBody(bodyHpId: number): string | null {
    const bodyId = this.host.bodyIdByHpId.get(bodyHpId);
    if (!bodyId) return null;
    return this.host.bodies.get(bodyId)?.desc.actorId ?? null;
  }

  /**
   * A successful teleport refreshes native world membership, which drops each
   * actor's native pairs without exit callbacks. Its actor-pair overlaps stay
   * open until the next native step: a pair still overlapping re-enters there
   * without a repeated Begin Overlap, and any other pair ends after that step.
   */
  refreshTriggerPairs(records: readonly BodyRecord[]): void {
    if (records.length === 0) return;
    if (this.pendingContacts.length > 0) {
      this.retainPendingContacts((event) => event.kind !== "hit" || !records.some((record) => this.pendingHitInvolves(event, record)));
    }
    const moved = this.refreshedActors;
    moved.clear();
    for (const { desc } of records) {
      moved.add(desc.actorId);
      this.resetTriggerActors.add(desc.actorId);
    }
    for (const [key, pair] of this.activeTriggerPairs) {
      if (!moved.has(pair.actorAId) && !moved.has(pair.actorBId)) continue;
      pair.contacts = 0;
      pair.refreshing = true;
      this.heldOverlaps.delete(key);
    }
  }

  /** Whether a pending hit came from `record`'s body, including hits naming actors it hosts. */
  private pendingHitInvolves(event: PhysicsContactEvent, record: BodyRecord): boolean {
    const bodies = this.hitBodies.get(event);
    if (bodies) return bodies[0] === Number(record.hpBodyId[0]) || bodies[1] === Number(record.hpBodyId[0]);
    return event.actorAId === record.desc.actorId || event.actorBId === record.desc.actorId;
  }

  endUnconfirmedTriggerPairs(): void {
    for (const [key, pair] of this.activeTriggerPairs) {
      if (!pair.refreshing) continue;
      this.activeTriggerPairs.delete(key);
      this.pushOverlapEnd(pair);
    }
  }

  retireTriggerPairs(record: BodyRecord): void {
    const actorId = record.desc.actorId;
    this.retainPendingContacts(
      (event) =>
        event.kind === "overlapEnd" ||
        (event.kind === "hit"
          ? !this.pendingHitInvolves(event, record)
          : event.actorAId !== actorId && event.actorBId !== actorId),
    );
    for (const [key, pair] of this.activeTriggerPairs) {
      if (pair.actorAId !== actorId && pair.actorBId !== actorId) continue;
      this.activeTriggerPairs.delete(key);
      this.heldOverlaps.delete(key);
      this.pushOverlapEnd(pair);
    }
    this.resetTriggerActors.add(actorId);
  }
}
