import { Actor, ActorComponent, Scene, SceneLayer, type EngineObject } from "@haptic/object-model";

/** Where an owner's Event Physics Tick runs among the others; see `PhysicsTickOwners`. */
type Entry = {
  owner: EngineObject;
  /** 0: actors and their components; 1: Scenes; 2: Scene Layers. */
  bucket: number;
  /** The actor's `spawnOrder` (its own, or its owner's for a component); 0 for Scenes and Scene Layers. */
  order: number;
  /** Registration count: an actor before its components, components and Scenes in the order they registered. */
  sequence: number;
  /** Released (destroyed, or its script state went): skipped, and compacted after the dispatch. */
  removed: boolean;
};

function compare(a: Entry, b: Entry): number {
  return a.bucket - b.bucket || a.order - b.order || a.sequence - b.sequence;
}

/** Whether an object of this kind can have Event Physics Tick: Actors, Actor Components, Scene and Scene Layer scripts. */
export function canOwnPhysicsTick(owner: EngineObject): boolean {
  return owner instanceof Actor || owner instanceof ActorComponent || owner instanceof Scene || owner instanceof SceneLayer;
}

/**
 * The objects whose Class implements Event Physics Tick, in dispatch order: actors and their components by the actor's
 * spawn order (the actor first, then its components as they registered), then Scene scripts, then Scene Layer
 * scripts, so a step's events run in the order Event Tick runs them. Only these are visited per physics step, so a
 * Class without the event costs nothing there. Owners registered while a dispatch runs (an actor spawned by one of
 * the events) wait for the next step; removed ones are skipped and dropped once the dispatch ends. Nothing allocates
 * per step.
 */
export class PhysicsTickOwners {
  private readonly entries: Entry[] = [];
  private readonly byOwner = new Map<EngineObject, Entry>();
  private readonly pending: Entry[] = [];
  private sequence = 0;
  private dispatching = false;
  private removedCount = 0;

  /** Registered owners that have not been removed. */
  get size(): number {
    return this.byOwner.size;
  }

  has(owner: EngineObject): boolean {
    return this.byOwner.has(owner);
  }

  /** Registers `owner` (a kind `canOwnPhysicsTick` accepts); a second registration does nothing. */
  add(owner: EngineObject): void {
    if (this.byOwner.has(owner) || !canOwnPhysicsTick(owner)) return;
    const entry: Entry = { owner, bucket: 0, order: 0, sequence: this.sequence++, removed: false };
    if (owner instanceof Actor) entry.order = owner.spawnOrder;
    else if (owner instanceof ActorComponent) entry.order = owner.owner?.spawnOrder ?? Number.MAX_SAFE_INTEGER;
    else entry.bucket = owner instanceof Scene ? 1 : 2;
    this.byOwner.set(owner, entry);
    if (this.dispatching) this.pending.push(entry);
    else this.insert(entry);
  }

  remove(owner: EngineObject): void {
    const entry = this.byOwner.get(owner);
    if (!entry) return;
    this.byOwner.delete(owner);
    entry.removed = true;
    this.removedCount++;
    if (!this.dispatching) this.compact();
  }

  clear(): void {
    this.entries.length = 0;
    this.pending.length = 0;
    this.byOwner.clear();
    this.removedCount = 0;
  }

  /**
   * Runs `run` for each registered owner in dispatch order, skipping destroyed and removed ones. Not re-entrant: a
   * nested call (none exists: physics steps never nest) visits nothing.
   */
  forEach(run: (owner: EngineObject) => void): void {
    if (this.dispatching) return;
    this.dispatching = true;
    const entries = this.entries;
    const count = entries.length;
    try {
      for (let index = 0; index < count; index++) {
        const entry = entries[index]!;
        if (entry.removed) continue;
        const owner = entry.owner;
        if (owner.destroyed) { this.remove(owner); continue; }
        run(owner);
      }
    } finally {
      this.dispatching = false;
      if (this.removedCount > 0) this.compact();
      if (this.pending.length > 0) {
        for (let index = 0; index < this.pending.length; index++) {
          const entry = this.pending[index]!;
          if (!entry.removed) this.insert(entry);
        }
        this.pending.length = 0;
      }
    }
  }

  private insert(entry: Entry): void {
    const entries = this.entries;
    if (entries.length === 0 || compare(entries[entries.length - 1]!, entry) < 0) {
      entries.push(entry);
      return;
    }
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compare(entries[mid]!, entry) < 0) lo = mid + 1;
      else hi = mid;
    }
    entries.splice(lo, 0, entry);
  }

  private compact(): void {
    const entries = this.entries;
    let kept = 0;
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]!;
      if (!entry.removed) entries[kept++] = entry;
    }
    entries.length = kept;
    this.removedCount = 0;
  }
}
