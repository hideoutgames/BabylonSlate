import {
  cloneTweenValue, interpolateTweenValue, parseEasingCurve, sampleEasingCurve,
  type EasingCurveRef, type PortalMap, type Transform, type TweenValue, type TweenValueType,
} from "@haptic/core";
import { Actor, ActorComponent, type EngineObject } from "@haptic/object-model";
import { TickWait } from "./tick-wait";

/** Storage identity is separate from its current value, including for scalar locals. */
export type TweenReference = {
  identity: object;
  property: string;
  /** Current stored value; variable references have it, so reference inputs can read before they write. */
  get?(): unknown;
  /** The stored value without taking a second ownership of an array or Map: for a node that changes it and stores it back. */
  peek?(): unknown;
  set(value: unknown): void | boolean;
  owner?: EngineObject;
  /**
   * Its object went through a Portal: what is written from now on is on the other side. `parent` is the world pose the
   * object's transform is relative to, null without one.
   */
  carry?(map: PortalMap, parent: Transform | null): void;
  /** Compound writes claim the same channels as their individual property writers. */
  channels?: readonly string[];
  /** World writes run after local writes, with live ancestors evaluated first. */
  worldTransformDepth?: () => number;
};

export type TweenRequest = {
  /** What is tweened; null when there is none to tween. */
  reference: TweenReference | null;
  type: TweenValueType;
  a: unknown;
  b: unknown;
  duration: number;
  curve: unknown;
  owner?: EngineObject | null;
};

type ActiveTween = TweenRequest & {
  reference: TweenReference;
  a: TweenValue;
  b: TweenValue;
  curve: EasingCurveRef;
  elapsed: number;
  started: boolean;
  resolve(completed: boolean): void;
  reject(error: unknown): void;
};

export function tweenOwnerAlive(owner?: EngineObject | null): boolean {
  return !owner || (!owner.destroyed && (!(owner instanceof ActorComponent) ||
    (!!owner.owner && !owner.owner.destroyed)));
}

/** An actor, or a component of one, that Destroy Actor has queued: it is gone once the World's step ends. */
function tweenOwnerLeaves(owner?: EngineObject | null): boolean {
  const actor = owner instanceof Actor ? owner : owner instanceof ActorComponent ? owner.owner : null;
  return actor?.destroyQueued === true;
}

/**
 * Simulation-clock latent actions. A wait resolves true once its tween is over, which runs Completed: B is written, or
 * something ended it before, such as another tween of the same value or the end of its target, or it could not start at
 * all. It resolves false when its own graph's object or the session ends. Only a tween that `advance` finishes settles
 * there and then: any other settles as the next `advance` begins. So a loop around a tween, or graphs that start tweens of
 * one value from each other's Completed, go on tick by tick and never run without end within one.
 */
export class TweenRuntime {
  private readonly active = new Set<ActiveTween>();

  /** Tweens running now. */
  get size(): number {
    return this.active.size;
  }
  /** Active tweens by storage identity, so a new tween finds the ones it replaces without a scan. */
  private readonly byIdentity = new Map<object, Set<ActiveTween>>();
  /** `advance`'s copy of the tweens it steps, reused while it is not already stepping. */
  private readonly stepScratch: ActiveTween[] = [];
  /** Tweens that are over and settle as the next `advance` begins, in the order they ended. */
  private over: Pick<ActiveTween, "owner" | "resolve">[] = [];
  private advancing = false;
  private stopped = false;
  private readonly canRun: (owner?: EngineObject | null) => boolean;

  constructor(canRun: (owner?: EngineObject | null) => boolean = () => true) {
    this.canRun = canRun;
  }

  start(request: TweenRequest): TickWait<boolean> {
    const { reference } = request;
    const a = cloneTweenValue(request.type, request.a);
    const b = cloneTweenValue(request.type, request.b);
    if (this.stopped || !tweenOwnerAlive(request.owner)) return TickWait.from(false);
    if (!reference || !reference.identity || typeof reference.set !== "function" ||
      !Number.isFinite(request.duration) || a === null || b === null || !tweenOwnerAlive(reference.owner)) {
      return TickWait.start<boolean>((resolve) => { this.over.push({ owner: request.owner, resolve }); });
    }
    const channels = reference.channels ?? [reference.property];
    const replaced = [...this.byIdentity.get(reference.identity) ?? []].filter((previous) => previous.reference.channels!.some((key) => channels.includes(key)));
    return TickWait.start<boolean>((resolve, reject) => {
      const tween: ActiveTween = { ...request, reference: { ...reference, channels: [...channels] },
        a, b, curve: parseEasingCurve(request.curve), elapsed: 0, started: false, resolve, reject };
      this.add(tween);
      // After it is added: a graph that goes on as its tween ends can start another on this storage, which then replaces this one.
      for (const previous of replaced) this.end(previous);
      if (this.active.has(tween)) this.advanceOne(tween, 0);
    });
  }

  /** `canAdvance`, while the game is paused: whether a tween's owner ticks on pause; the rest hold. */
  advance(deltaSeconds: number, canAdvance?: (owner: EngineObject | null | undefined) => boolean): void {
    if (this.active.size === 0 && this.over.length === 0) return;
    const delta = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? deltaSeconds : 0;
    // A setter, or a graph that goes on here, may synchronously start another action; it begins advancing next tick.
    const nested = this.advancing;
    const current = nested ? [] : this.stepScratch;
    let worldWrites = false;
    for (const tween of this.active) {
      if (tweenOwnerLeaves(tween.owner) || (canAdvance && !canAdvance(tween.owner))) continue;
      current.push(tween);
      if (tween.reference.worldTransformDepth) worldWrites = true;
    }
    this.advancing = true;
    try {
      this.settleOver(canAdvance);
      for (const tween of current) {
        if (!tween.reference.worldTransformDepth && this.active.has(tween)) this.advanceOne(tween, delta);
      }
      // World writes follow, ancestors first; only they need ordering.
      if (!worldWrites) return;
      const world = current.filter((tween) => tween.reference.worldTransformDepth && this.active.has(tween))
        .map((tween) => ({ tween, depth: tween.reference.worldTransformDepth!() }))
        .sort((a, b) => a.depth - b.depth);
      for (const { tween } of world) if (this.active.has(tween)) this.advanceOne(tween, delta);
    } finally {
      if (!nested) {
        this.advancing = false;
        current.length = 0;
      }
    }
  }

  /** `object` went through a Portal: its running tweens go on out of the other one. */
  carry(object: EngineObject, map: PortalMap, parent: Transform | null): void {
    for (const tween of this.byIdentity.get(object) ?? []) tween.reference.carry?.(map, parent);
  }

  cancelInvalid(): void {
    for (const tween of this.active) {
      if (!tweenOwnerAlive(tween.owner)) this.finish(tween, false);
      else if (!tweenOwnerAlive(tween.reference.owner) || tweenOwnerLeaves(tween.reference.owner)) this.end(tween);
    }
  }

  stop(): void {
    this.stopped = true;
    for (const tween of this.active) this.finish(tween, false);
    for (const tween of this.over.splice(0)) tween.resolve(false);
  }

  /** `tween` is over, whether B was written or not: its Completed runs as the next `advance` begins. */
  private end(tween: ActiveTween): void {
    if (!this.active.has(tween)) return;
    this.remove(tween);
    this.over.push(tween);
  }

  private settleOver(canAdvance?: (owner: EngineObject | null | undefined) => boolean): void {
    if (this.over.length === 0) return;
    // What ends from here on waits for the next one.
    const over = this.over;
    this.over = [];
    for (const tween of over) {
      if (!tweenOwnerAlive(tween.owner)) tween.resolve(false);
      else if (tweenOwnerLeaves(tween.owner) || (canAdvance && !canAdvance(tween.owner)) || !this.canRun(tween.owner)) this.over.push(tween);
      else tween.resolve(true);
    }
  }

  private advanceOne(tween: ActiveTween, delta: number): void {
    if (!tweenOwnerAlive(tween.owner)) {
      this.finish(tween, false);
      return;
    }
    if (!tweenOwnerAlive(tween.reference.owner)) {
      this.end(tween);
      return;
    }
    if (!this.canRun(tween.owner) || !this.canRun(tween.reference.owner)) return;
    try {
      if (!tween.started) {
        tween.started = true;
        if (tween.duration > 0 && tween.reference.set(cloneTweenValue(tween.type, tween.a)) === false) {
          this.end(tween);
          return;
        }
      }
      if (!this.active.has(tween)) return;
      tween.elapsed += delta;
      const finished = tween.duration <= 0 || tween.elapsed >= tween.duration - Number.EPSILON * Math.max(1, tween.duration) * 4;
      if (finished) {
        const written = tween.reference.set(cloneTweenValue(tween.type, tween.b)) !== false;
        if (!this.active.has(tween)) return;
        // Not in the step that started it, however short it is: the graph that started it runs on there first.
        if (written && delta > 0) this.finish(tween, true);
        else this.end(tween);
      } else if (delta > 0) {
        const value = interpolateTweenValue(tween.type, tween.a, tween.b,
          sampleEasingCurve(tween.curve, tween.elapsed / tween.duration));
        if (tween.reference.set(value) === false) this.end(tween);
      }
    } catch (error) {
      this.remove(tween);
      tween.reject(error);
    }
  }

  private add(tween: ActiveTween): void {
    this.active.add(tween);
    const identity = tween.reference.identity;
    let sameStorage = this.byIdentity.get(identity);
    if (!sameStorage) this.byIdentity.set(identity, sameStorage = new Set());
    sameStorage.add(tween);
  }

  private remove(tween: ActiveTween): void {
    this.active.delete(tween);
    const identity = tween.reference.identity;
    const sameStorage = this.byIdentity.get(identity);
    if (sameStorage?.delete(tween) && sameStorage.size === 0) this.byIdentity.delete(identity);
  }

  private finish(tween: ActiveTween, completed: boolean): void {
    this.remove(tween);
    tween.resolve(completed);
  }
}
