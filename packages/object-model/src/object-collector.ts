import { EngineObject } from "./objects";

/** Hands one value that may hold object references to the collector. */
export type RootVisitor = (value: unknown) => void;
/** Reports values that keep objects alive: latent frames, blackboards, playing clips. */
export type RootSource = (visit: RootVisitor) => void;
/** Variable names of a class that can never hold an object, from its declared types. */
export type ScalarVariables = (classId: string) => ReadonlySet<string> | undefined;

export type CollectionResult = {
  /** Live objects reached from the roots. */
  marked: number;
  /** Collectable objects destroyed because nothing reached them. */
  collected: number;
  /** Stored references to destroyed objects set to None, or map entries removed. */
  cleared: number;
};

/** Declared variable types that can hold an object reference, directly or inside a value. */
const REFERENCE_TYPES: ReadonlySet<string> = new Set(["object", "struct", "wildcard"]);

/** Whether a declared variable (type, and key type for a Map) can ever hold an object. */
export function canHoldReference(variable: { type: string; keyTypeId?: string; container?: string }): boolean {
  if (REFERENCE_TYPES.has(variable.type)) return true;
  return variable.container === "map" && REFERENCE_TYPES.has(variable.keyTypeId ?? "");
}

/** Cycle numbers handed out to every collector, so one cycle's marks never match another's. */
let lastCycle = 0;

function isPlainRecord(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Whether scripts cannot change what a container holds; freezing a Map leaves its entries writable. */
function isFixed(value: object): boolean {
  return Object.isFrozen(value) && !(value instanceof Map);
}

/**
 * How many values made on read (by a getter or a Proxy) the collector follows one inside another. Stored data is
 * finite, so it is followed to any depth; data that makes more of itself each time it is read never ends.
 */
const COMPUTED_DEPTH_LIMIT = 64;

/** Whether `container` stores `value` under `key`, rather than making it when read. */
function isStored(container: object, key: PropertyKey, value: object): boolean {
  // An array slot is read again, which allocates nothing; a record needs its descriptor, as a getter may keep what it made.
  if (Array.isArray(container)) return container[key as number] === value;
  return Object.getOwnPropertyDescriptor(container, key)?.value === value;
}

/**
 * What still waits to be read, the last added first. It keeps its places until the cycle ends: an array that `pop`
 * empties gives its room back, and the next `push` makes it anew, which a chain of objects does at each of them.
 */
class Worklist<T extends object> {
  private readonly items: Array<T | undefined> = [];
  count = 0;

  push(item: T): void {
    this.items[this.count++] = item;
  }

  pop(): T | undefined {
    if (this.count === 0) return undefined;
    const item = this.items[--this.count];
    this.items[this.count] = undefined;
    return item;
  }

  addTo(set: { add(item: T): unknown }): void {
    for (let index = 0; index < this.count; index++) set.add(this.items[index]!);
  }

  clear(): void {
    this.items.length = 0;
    this.count = 0;
  }
}

/**
 * Reference-based lifetime. Owned objects (actors, components, scenes, layers,
 * subsystems, the Game Instance) end only through their own routes and are
 * roots while alive. Collectable objects live while a root reaches them
 * through strong references: object variables, arrays, maps and structures,
 * and whatever root sources report. A cycle marks from the roots in a fixed
 * order, sets stored references to destroyed objects to None, and destroys
 * every collectable object it did not reach, without running script events.
 *
 * Class instances other than `EngineObject` (delegates, engine handles) are
 * not scanned, so they never keep an object alive.
 *
 * A cycle is either atomic (`collect`) or incremental: `begin` snapshots the
 * roots, `step` marks from them and from the root sources within a work budget
 * between ticks while scripts keep changing the graph, and `finish` completes it atomically. Every write to a
 * variable map advances its `variablesRevision`, but containers held in
 * variables (arrays, maps, structures) can change in place unseen, for example
 * from Execute Script. So `finish` re-establishes reachability at that
 * moment before it sweeps: it marks the current roots and root sources,
 * rescans every owner scanned by a step whose revision moved, rescans the
 * containers of the others, and drains. Objects created during the cycle get
 * no special treatment: if they are reachable then, that pass reaches them.
 * The sweep stays in `finish`, because weak paths (delegates, the Objects tick
 * list) let a script store an unreached object again between ticks.
 *
 * Marks live on the objects (`EngineObject.collectorMark`), so an object
 * belongs to the graph of one collector.
 */
export class ObjectCollector {
  private readonly collectables: EngineObject[] = [];
  private readonly sources: RootSource[] = [];
  private readonly pending = new Worklist<EngineObject>();
  /** Arrays, maps and records reached but not scanned yet. */
  private readonly pendingContainers = new Worklist<object>();
  /** Containers reached so far, so data that is shared or leads back to itself is scanned once; `finish` starts it anew. */
  private readonly seenContainers = new Set<object>();
  /** Reached containers that a getter or a Proxy made, or that are inside one: how many such values led to each. */
  private readonly computedDepth = new Map<object, number>();
  private readonly releaseHandlers: Array<(object: EngineObject) => void> = [];
  private epoch = 0;
  private result: CollectionResult = { marked: 0, collected: 0, cleared: 0 };
  private readonly visitRoot: RootVisitor = (value) => {
    this.work++;
    this.visitValue(value);
  };
  /** Work units spent since construction: one per root taken and per value inspected. */
  private work = 0;

  // Incremental cycle state; every list is reused by the next cycle.
  private cycleActive = false;
  /** Owned objects alive when the cycle began, marked by `step` in this order. */
  private readonly rootSnapshot: EngineObject[] = [];
  private rootCursor = 0;
  /** Whether a step reported the root sources: the last thing steps take, so marking is complete once all it reached is scanned. */
  private sourcesVisited = false;
  /** Whether `scanOwner` records what it scans, for `finish` to recheck: only inside `step`. */
  private recording = false;
  /** Owners `step` scanned, with their variable revision right after the scan. */
  private readonly scannedOwners: EngineObject[] = [];
  private readonly scannedRevisions: number[] = [];
  /**
   * Containers those owners held in variables, with the index of the owner in
   * `scannedOwners`; -1 for one inside a frozen container, which is not listed itself.
   */
  private readonly scannedContainers: object[] = [];
  private readonly scannedContainerOwners: number[] = [];

  private readonly scalarVariables: ScalarVariables;

  constructor(scalarVariables: ScalarVariables = () => undefined) {
    this.scalarVariables = scalarVariables;
  }

  /** Collectable objects alive now, in creation order. */
  get size(): number {
    return this.collectables.length;
  }

  /** The collectable object of that guid, while it is alive. */
  find(guid: string): EngineObject | undefined {
    return this.collectables.find((object) => object.guid === guid && !object.destroyed);
  }

  /** Whether an incremental cycle has begun and not finished. */
  get collecting(): boolean {
    return this.cycleActive;
  }

  /**
   * Work units spent since construction, never reset: one per root a step
   * takes and one per value inspected (a variable, an array slot, a map key or
   * value, a structure field) or owner rechecked. Callers compare two readings.
   */
  get workDone(): number {
    return this.work;
  }

  /** Puts `object` under reference-based lifetime. */
  register(object: EngineObject): void {
    if (object.destroyed) return;
    this.collectables.push(object);
  }

  /** Adds a root source; the returned function removes it. */
  addRootSource(source: RootSource): () => void {
    this.sources.push(source);
    return () => {
      const index = this.sources.indexOf(source);
      if (index >= 0) this.sources.splice(index, 1);
    };
  }

  /** Engine cleanup for a collected object: cancel its latent work, drop bindings. */
  onRelease(handler: (object: EngineObject) => void): void {
    this.releaseHandlers.push(handler);
  }

  /**
   * One atomic pass. `roots` are the owned objects alive now, in a fixed order;
   * root sources follow. Run it only when no script is mid-call. A cycle in
   * progress is abandoned: this pass marks everything again.
   */
  collect(roots: Iterable<EngineObject | null | undefined>): CollectionResult {
    this.startCycle();
    return this.finish(roots);
  }

  /**
   * Starts an incremental cycle from `roots` (copied, so the caller may reuse
   * the list). A cycle in progress is abandoned. Run it only when no script is
   * mid-call.
   */
  begin(roots: Iterable<EngineObject | null | undefined>): void {
    this.startCycle();
    for (const root of roots) if (root) this.rootSnapshot.push(root);
  }

  /**
   * Marks until `budget` work units are spent, stopping between owners and
   * containers, so a step exceeds the budget by at most the variables of one
   * owner, the entries of one container or the values the root sources report,
   * which it takes last. Returns true when marking has nothing left and only
   * `finish` remains. Run it only when no script is mid-call.
   */
  step(budget: number): boolean {
    if (!this.cycleActive) return true;
    const limit = this.work + budget;
    this.recording = true;
    try {
      while (this.work < limit) {
        if (this.scanNext()) continue;
        if (this.rootCursor < this.rootSnapshot.length) {
          this.work++;
          this.markObject(this.rootSnapshot[this.rootCursor++]!);
        } else if (!this.sourcesVisited) {
          this.sourcesVisited = true;
          this.visitSources();
        } else return true;
      }
      return this.markingComplete;
    } finally {
      this.recording = false;
    }
  }

  /**
   * Completes the cycle atomically from `roots`, the owned objects alive now,
   * and sweeps; without a cycle in progress this is an atomic pass. Run it
   * only when no script is mid-call.
   */
  finish(roots: Iterable<EngineObject | null | undefined>): CollectionResult {
    if (!this.cycleActive) this.startCycle();
    const complete = this.markingComplete;
    // Unprocessed snapshot roots that are still roots come back with `roots`.
    this.rootSnapshot.length = 0;
    this.rootCursor = 0;
    if (!complete || this.hasUnmarkedCollectable()) {
      // A container scanned by a step may hold something else now.
      this.seenContainers.clear();
      this.pendingContainers.addTo(this.seenContainers);
      for (const root of roots) {
        this.work++;
        if (root) this.markObject(root);
      }
      this.visitSources();
      this.recheckScanned();
      this.drain();
    }
    let kept = 0;
    for (let index = 0; index < this.collectables.length; index++) {
      const object = this.collectables[index]!;
      if (!object.destroyed && object.collectorMark === this.epoch) {
        this.collectables[kept++] = object;
        continue;
      }
      if (object.destroyed) continue;
      object.destroyed = true;
      this.result.collected++;
      for (const handler of this.releaseHandlers) handler(object);
      object.releaseState();
    }
    this.collectables.length = kept;
    this.endCycle();
    return this.result;
  }

  /** Abandons a cycle in progress without collecting anything, and lets go of what it held. */
  cancel(): void {
    this.endCycle();
  }

  /** Whether the steps scanned everything they could reach. */
  private get markingComplete(): boolean {
    return this.sourcesVisited && this.pending.count === 0 && this.pendingContainers.count === 0;
  }

  private visitSources(): void {
    for (const source of this.sources) source(this.visitRoot);
  }

  private startCycle(): void {
    this.endCycle();
    this.epoch = ++lastCycle;
    this.result = { marked: 0, collected: 0, cleared: 0 };
    this.cycleActive = true;
  }

  private endCycle(): void {
    this.cycleActive = false;
    this.sourcesVisited = false;
    this.recording = false;
    this.pending.clear();
    this.pendingContainers.clear();
    this.seenContainers.clear();
    this.computedDepth.clear();
    this.rootSnapshot.length = 0;
    this.rootCursor = 0;
    this.scannedOwners.length = 0;
    this.scannedRevisions.length = 0;
    this.scannedContainers.length = 0;
    this.scannedContainerOwners.length = 0;
  }

  /**
   * Whether a live collectable is still unmarked. When none is after the steps
   * marked everything, the sweep can collect nothing, so `finish` skips
   * establishing reachability again; references to objects destroyed since a
   * step scanned them are cleared by a later cycle.
   */
  private hasUnmarkedCollectable(): boolean {
    for (let index = 0; index < this.collectables.length; index++) {
      const object = this.collectables[index]!;
      this.work++;
      if (!object.destroyed && object.collectorMark !== this.epoch) return true;
    }
    return false;
  }

  /**
   * Edges a step saw may have changed since: an owner whose revision moved is
   * scanned again in full; for the others only the containers can differ, so
   * they are scanned again. Owners destroyed since are no longer reached.
   */
  private recheckScanned(): void {
    const owners = this.scannedOwners;
    const revisions = this.scannedRevisions;
    for (let index = 0; index < owners.length; index++) {
      const owner = owners[index]!;
      this.work++;
      if (owner.destroyed) {
        revisions[index] = -1;
      } else if (owner.variablesRevision !== revisions[index]) {
        revisions[index] = -1;
        this.scanOwner(owner);
      }
    }
    const containers = this.scannedContainers;
    const containerOwners = this.scannedContainerOwners;
    for (let index = 0; index < containers.length; index++) {
      // -1: the owner is destroyed, or was rescanned above with the containers it holds now.
      if (revisions[containerOwners[index]!]! < 0) continue;
      this.visitValue(containers[index]);
    }
  }

  private markObject(object: EngineObject): void {
    if (object.destroyed || object.collectorMark === this.epoch) return;
    object.collectorMark = this.epoch;
    this.result.marked++;
    this.pending.push(object);
  }

  /** Scans what was reached; worklists, so long chains and deep data never deepen the stack. */
  private drain(): void {
    while (this.scanNext()) { /* scan */ }
  }

  /** Scans one container or marked object; false when none is waiting. */
  private scanNext(): boolean {
    const container = this.pendingContainers.pop();
    if (container) {
      this.scanContainer(container);
      return true;
    }
    const object = this.pending.pop();
    if (object) this.scanOwner(object);
    return object !== undefined;
  }

  private scanOwner(object: EngineObject): void {
    const recording = this.recording;
    if (!object.hasNonPrimitiveVariables) {
      if (recording) {
        this.scannedOwners.push(object);
        this.scannedRevisions.push(object.variablesRevision);
      }
      return;
    }
    this.scalars = this.scalarVariables(object.classId);
    this.ownerIndex = this.scannedOwners.length;
    object.variables.forEach(this.scanVariable);
    if (recording) {
      this.scannedOwners.push(object);
      // Read after the scan: clearing a destroyed reference above is a write.
      this.scannedRevisions.push(object.variablesRevision);
    }
  }

  /** The scalar variables of the owner under way, and its place among those scanned. */
  private scalars: ReturnType<ScalarVariables>;
  private ownerIndex = 0;
  /** Kept: a cycle reads every variable of every owner it reaches, a few in each tick. */
  private readonly scanVariable = (value: unknown, name: string, variables: Map<string, unknown>): void => {
    this.work++;
    if (value === null || typeof value !== "object" || this.scalars?.has(name)) return;
    if (value instanceof EngineObject) {
      if (value.destroyed) {
        variables.set(name, null);
        this.result.cleared++;
      } else this.markObject(value);
      return;
    }
    if (this.recording && !isFixed(value)) this.recordContainer(value, this.ownerIndex);
    this.visitValue(value);
  };

  private recordContainer(container: object, ownerIndex: number): void {
    this.scannedContainers.push(container);
    this.scannedContainerOwners.push(ownerIndex);
  }

  /** Marks an object, or queues a container that was not reached yet; anything else holds no reference. */
  private visitValue(value: unknown, computedDepth = 0): void {
    if (value === null || typeof value !== "object") return;
    if (value instanceof EngineObject) {
      this.markObject(value);
    } else if (!this.seenContainers.has(value) && (Array.isArray(value) || value instanceof Map || isPlainRecord(value))) {
      this.seenContainers.add(value);
      if (computedDepth > 0) this.computedDepth.set(value, computedDepth);
      this.pendingContainers.push(value);
    }
  }

  /** Marks objects held by `container`, queues the containers in it and clears its references to destroyed objects. */
  private scanContainer(container: object): void {
    const depth = this.computedDepth.size > 0 ? this.computedDepth.get(container) ?? 0 : 0;
    if (container instanceof Map) {
      this.work += container.size * 2;
      for (const [key, entry] of container) {
        if (key instanceof EngineObject && key.destroyed) {
          container.delete(key);
          this.result.cleared++;
          continue;
        }
        this.visitValue(key, depth);
        if (entry instanceof EngineObject && entry.destroyed) {
          container.set(key, null);
          this.result.cleared++;
        } else {
          this.visitValue(entry, depth);
        }
      }
      return;
    }
    // `finish` skips frozen containers, so what can still change inside one is recorded for it here.
    const recording = this.recording && isFixed(container);
    if (Array.isArray(container)) {
      this.work += container.length;
      for (let index = 0; index < container.length; index++) this.scanSlot(container, index, container[index], recording, depth);
      return;
    }
    for (const key in container) {
      this.work++;
      this.scanSlot(container, key, (container as Record<string, unknown>)[key], recording, depth);
    }
  }

  private scanSlot(container: object, key: PropertyKey, value: unknown, recording: boolean, depth: number): void {
    if (value === null || typeof value !== "object") return;
    if (value instanceof EngineObject) {
      if (!value.destroyed) this.markObject(value);
      // A frozen container keeps it: the write is refused, and the reference reads as empty anyway.
      else if (Reflect.set(container, key, null)) this.result.cleared++;
      return;
    }
    // Reading the slot made the value: followed as stored data is, but not without end.
    if (!isStored(container, key, value) && ++depth > COMPUTED_DEPTH_LIMIT) return;
    if (recording && !isFixed(value)) this.recordContainer(value, -1);
    this.visitValue(value, depth);
  }
}
