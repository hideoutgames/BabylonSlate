import type { HavokPhysicsWithBindings, HP_WorldId } from "@babylonjs/havok";
import type { PhysicsContactEvent, Vec3 } from "./types";
import { shapeCollider, type BodyRecord, type ColliderRecord } from "./havok-records";
import { checked, checkedValue, embindEnumValue, fromHavokLength } from "./havok-wasm-memory";

/** How many paths into its compound a body remembers: a mesh among its shapes has one for each triangle. */
const MAX_HIT_PATHS = 4096;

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
  /** The collider pairs (ordered by actor) with a hit pending: within one poll window the first of a pair wins. */
  private readonly pendingHits = new Map<string, Set<string>>();
  /** The native body handles each pending event came from; events may name hosted actors. */
  private readonly eventBodies = new WeakMap<PhysicsContactEvent, readonly [number, number]>();
  private readonly tmpEventPoint: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly tmpEventNormal: Vec3 = { x: 0, y: 0, z: 0 };
  /** WASM heap views, recreated only when `havok.HEAPU8.buffer` is replaced by memory growth (`refreshHeapViews`). */
  private heapInt32: Int32Array<ArrayBufferLike> = new Int32Array(0);
  private heapFloat32: Float32Array<ArrayBufferLike> = new Float32Array(0);
  /** The open overlaps of solid and trigger colliders, by pair (`overlapKey`). */
  private readonly activeTriggerPairs = new Map<string, OpenOverlap>();
  /**
   * Each touching collider pair's latest hit (a copy: scripts get an event's own vectors), its bodies and the step that
   * last saw it, by pair, ordered by actor.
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
          // Points in Havok metres (`HAVOK_METRES_PER_UNIT`), back to world units.
          point.x = fromHavokLength(ax); point.y = fromHavokLength(ay); point.z = fromHavokLength(az);
          normal.x = nx; normal.y = ny; normal.z = nz;
          const a = this.bodyForHp(bodyA), b = this.bodyForHp(bodyB);
          const colliderA = a && this.hitCollider(a, int32[offA + 4]! >>> 0, int32[offA + 6]!, int32[offA + 7]!);
          const colliderB = b && this.hitCollider(b, int32[offB + 4]! >>> 0, int32[offB + 6]!, int32[offB + 7]!);
          if (colliderA && colliderB) this.recordHit(a, colliderA, b, colliderB, point, normal);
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

  /** A touch Havok raised no event for (`HavokQueries.kinematicTouches`): a hit between the two colliders this step. */
  recordTouch(other: BodyRecord, touched: ColliderRecord, kinematic: BodyRecord, own: ColliderRecord, point: Vec3, normal: Vec3): void {
    this.recordHit(other, touched, kinematic, own, point, normal);
  }

  /**
   * Havok raises no event for a pair asleep in contact, though it still touches: its hit repeats every step, as it
   * does awake, until one of them wakes. Whatever parts them wakes them first.
   */
  repeatRestingHits(): void {
    this.touching.forEach((others, colliderAId) => {
      others.forEach((touch, colliderBId) => {
        if (touch.step === this.step) return;
        if (!this.asleepTogether(touch.bodies)) {
          others.delete(colliderBId);
          if (!others.size) this.touching.delete(colliderAId);
          return;
        }
        touch.step = this.step;
        if (this.isHitPending(colliderAId, colliderBId)) return;
        const hit = copyHit(touch.hit);
        this.enqueueContact(hit);
        this.eventBodies.set(hit, touch.bodies);
      });
    });
  }

  /** Whether the pair still exists and reports, and each dynamic body of it (at least one) sleeps. */
  private asleepTogether(bodies: readonly [number, number]): boolean {
    let dynamic = false, reporting = false;
    for (let index = 0; index < bodies.length; index += 1) {
      const record = this.host.bodies.get(this.host.bodyIdByHpId.get(bodies[index]!) ?? "");
      if (!record) return false;
      reporting ||= record.reporting;
      if (record.desc.motionType !== "dynamic") continue;
      dynamic = true;
      if (!this.sleeps(record)) return false;
    }
    return dynamic && reporting;
  }

  /** Whether the body sleeps, asked once a step however many of its colliders rest on something. */
  private sleeps(record: BodyRecord): boolean {
    if (record.sleepStep !== this.step) {
      const { havok } = this.host;
      record.sleepStep = this.step;
      record.sleeping = checkedValue(havok, havok.HP_Body_GetActivationState(record.hpBodyId), "body activation") === havok.ActivationState.INACTIVE;
    }
    return record.sleeping;
  }

  private noteTouch(hit: HitEvent, colliderAId: string, colliderBId: string, bodies: readonly [number, number]): void {
    let others = this.touching.get(colliderAId);
    if (!others) this.touching.set(colliderAId, (others = new Map()));
    const touch = others.get(colliderBId);
    if (!touch) {
      others.set(colliderBId, { hit: copyHit(hit), bodies, step: this.step });
      return;
    }
    Object.assign(touch.hit.location, hit.location);
    Object.assign(touch.hit.normal, hit.normal);
    touch.bodies = bodies;
    touch.step = this.step;
  }

  /** Whether the two colliders overlap, confirmed since a teleport or a new shape of either body. */
  overlapOpen(a: ColliderRecord, b: ColliderRecord): boolean {
    return this.activeTriggerPairs.get(overlapKey(a.desc.id, b.desc.id))?.refreshing === false;
  }

  /** Whether every collider of the one body is known to overlap every one of the other: no query could find more. */
  allOverlapsOpen(a: BodyRecord, b: BodyRecord): boolean {
    for (const own of a.colliders.values()) for (const met of b.colliders.values()) if (!this.overlapOpen(own, met)) return false;
    return true;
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

  /**
   * The collider a native contact names on this body. Of a compound it names the container and a path into it, which a
   * mesh's triangles each have their own of; each path is resolved once (`BodyRecord.hitPaths`).
   */
  private hitCollider(record: BodyRecord, shapeHpId: number, path: number, pathHigh: number): ColliderRecord | undefined {
    if (!record.container || record.colliders.size === 1) return shapeCollider(record, BigInt(shapeHpId));
    const key = (pathHigh >>> 0) * 0x1_0000_0000 + (path >>> 0);
    let collider = record.hitPaths.get(key);
    if (!collider) {
      const { havok } = this.host;
      const whole = BigInt(path >>> 0) | (BigInt(pathHigh >>> 0) << 32n);
      // Typed as two numbers, the iterator takes and gives a shape handle and a path.
      const [result, next] = havok.HP_Shape_PathIterator_GetNext([[BigInt(shapeHpId)], whole] as never);
      const [[child]] = checkedValue(havok, [result, next as unknown as [[bigint], bigint]], "contact shape path");
      collider = shapeCollider(record, child);
      // Past 2^53 two paths could share a key.
      if (!collider || !Number.isSafeInteger(key)) return collider;
      if (record.hitPaths.size >= MAX_HIT_PATHS) record.hitPaths.clear();
      record.hitPaths.set(key, collider);
    }
    return collider;
  }

  private recordHit(bodyA: BodyRecord, colliderA: ColliderRecord, bodyB: BodyRecord, colliderB: ColliderRecord, point: Vec3, normal: Vec3): void {
    let a = colliderA.desc.actorId ?? bodyA.desc.actorId, b = colliderB.desc.actorId ?? bodyB.desc.actorId;
    if (a === b) return;
    let colliderAId = colliderA.desc.id, colliderBId = colliderB.desc.id;
    const swapped = a > b;
    if (swapped) {
      [a, b] = [b, a];
      [colliderAId, colliderBId] = [colliderBId, colliderAId];
    }
    if (this.isHitPending(colliderAId, colliderBId)) {
      const touch = this.touching.get(colliderAId)?.get(colliderBId);
      if (touch) touch.step = this.step;
      return;
    }
    const sign = swapped ? -1 : 1;
    const hit: HitEvent = {
      kind: "hit",
      actorAId: a,
      actorBId: b,
      colliderAId,
      colliderBId,
      location: { x: point.x, y: point.y, z: point.z },
      normal: { x: sign * normal.x, y: sign * normal.y, z: sign * normal.z },
    };
    this.enqueueContact(hit);
    const bodies = [Number(bodyA.hpBodyId[0]), Number(bodyB.hpBodyId[0])] as const;
    this.eventBodies.set(hit, bodies);
    this.noteTouch(hit, colliderAId, colliderBId, bodies);
  }

  private pushOverlap(kind: "overlapBegin" | "overlapEnd", { a, b }: OpenOverlap): void {
    const event: PhysicsContactEvent = { kind, actorAId: a.actorId, actorBId: b.actorId, colliderAId: a.colliderId, colliderBId: b.colliderId };
    this.enqueueContact(event);
    this.eventBodies.set(event, [Number(a.body.hpBodyId[0]), Number(b.body.hpBodyId[0])]);
  }

  private pushOverlapEnd(pair: OpenOverlap): void {
    this.pushOverlap("overlapEnd", pair);
  }

  /** Whether a hit of the ordered collider pair is already pending. */
  private isHitPending(colliderAId: string, colliderBId: string): boolean {
    return this.pendingHits.get(colliderAId)?.has(colliderBId) ?? false;
  }

  private markPending(event: PhysicsContactEvent): void {
    if (event.kind !== "hit") return;
    let others = this.pendingHits.get(event.colliderAId!);
    if (!others) this.pendingHits.set(event.colliderAId!, (others = new Set()));
    others.add(event.colliderBId!);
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

  /**
   * Ends the overlaps of `colliders`, or of every collider of the body, and drops what is pending of them. Its other
   * overlaps stay open until the next native step, as after a teleport: the body enters the world anew.
   */
  retireTriggerPairs(record: BodyRecord, colliders?: ReadonlySet<string>): void {
    const retired = (side: OverlapSide) => side.body === record && (!colliders || colliders.has(side.colliderId));
    this.retainPendingContacts((event) => {
      if (event.kind === "overlapEnd" || !this.pendingInvolves(event, record)) return true;
      return event.kind === "overlapBegin" && colliders !== undefined && !colliders.has(event.colliderAId!) && !colliders.has(event.colliderBId!);
    });
    for (const [key, pair] of this.activeTriggerPairs) {
      if (pair.a.body !== record && pair.b.body !== record) continue;
      this.heldOverlaps.delete(key);
      if (retired(pair.a) || retired(pair.b)) {
        this.activeTriggerPairs.delete(key);
        this.pushOverlapEnd(pair);
      } else {
        pair.contacts = 0;
        pair.refreshing = true;
      }
    }
    this.resetTriggerBodies.add(record);
  }
}
