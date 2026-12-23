import type { Actor, ActorComponent, World } from "@haptic/object-model";
import { WorldActorLists } from "./world-actor-lists";

const NO_ACTORS: readonly Actor[] = Object.freeze([]);
const NO_CLASSES: readonly string[] = Object.freeze([]);

/** An actor's component classes, each once, in attachment order. */
function componentClassIds(actor: Actor): readonly string[] {
  const { components } = actor;
  if (components.length === 0) return NO_CLASSES;
  const classIds = [components[0]!.classId];
  for (let index = 1; index < components.length; index++) {
    const { classId } = components[index]!;
    if (!classIds.includes(classId)) classIds.push(classId);
  }
  return classIds;
}

/** Several lists as one, in world order, with the lists it was made from. */
interface MergedOwners {
  parts: ReadonlyArray<readonly Actor[]>;
  actors: readonly Actor[];
}

/**
 * Actors owning at least one component of each class, and actors of each class themselves, in world order. The lists
 * follow the World's structure changes (`WorldActorLists`), so what is asked every tick is walked anew only for the
 * actors that spawned, ended or gained a component.
 */
export class WorldComponentIndex {
  private readonly owned: WorldActorLists;
  private readonly classed: WorldActorLists;
  /** The last answer to each query that named itself (`merge`): one each, so what it held goes with the next. */
  private readonly merged = { owned: new Map<string, MergedOwners>(), classed: new Map<string, MergedOwners>() };
  /** The structure the two id lookups below were built for. */
  private idRevision = -1;
  private byComponentId: Map<string, ActorComponent> | null = null;
  private byComponentGuid: Map<string, ActorComponent> | null = null;
  private readonly world: World;

  constructor(world: World) {
    this.world = world;
    this.owned = new WorldActorLists(world, componentClassIds);
    this.classed = new WorldActorLists(world, (actor) => actor.classId ? [actor.classId] : NO_CLASSES);
  }

  /** Never mutated once built: a walk over it is unaffected by later spawns or destroys. */
  owners(classId: string): readonly Actor[] {
    return this.owned.read(classId);
  }

  /**
   * The actors owning a component of any of `classIds`, each once, in world order; the same array while none joins or
   * leaves. `query` names who asks: its last answer is kept, and `classIds` may change from one call to the next.
   */
  ownersOfAny(query: string, classIds: readonly string[]): readonly Actor[] {
    return this.merge("owned", query, classIds);
  }

  /** The component classes some actor owns, in no order. */
  classIds(): IterableIterator<string> {
    return this.owned.allKeys();
  }

  /** Advances when a component class gains its first owner or loses its last. */
  get classIdsRevision(): number {
    return this.owned.keysRevision;
  }

  /** Actors whose own class is exactly `classId` (an actor without a class is in no list). Never mutated once built. */
  actors(classId: string): readonly Actor[] {
    return this.classed.read(classId);
  }

  /** The actors of any of `classIds`, in world order; the same array while none spawns or ends. `query` as in `ownersOfAny`. */
  actorsOfAny(query: string, classIds: readonly string[]): readonly Actor[] {
    return this.merge("classed", query, classIds);
  }

  /** The classes some actor is of, in no order. */
  actorClassIds(): IterableIterator<string> {
    return this.classed.allKeys();
  }

  /** Advances when a class gains its first actor or loses its last. */
  get actorClassIdsRevision(): number {
    return this.classed.keysRevision;
  }

  private merge(kind: "owned" | "classed", query: string, classIds: readonly string[]): readonly Actor[] {
    const lists = this[kind], merged = this.merged[kind], last = merged.get(query);
    if (classIds.length <= 1) {
      if (last) merged.delete(query);
      return classIds.length === 0 ? NO_ACTORS : lists.read(classIds[0]!);
    }
    const parts: Array<readonly Actor[]> = [];
    let same = last !== undefined && last.parts.length === classIds.length;
    for (let index = 0; index < classIds.length; index++) {
      const part = lists.read(classIds[index]!);
      if (same && last!.parts[index] !== part) same = false;
      parts.push(part);
    }
    if (same) return last!.actors;
    const members = new Set<Actor>();
    for (const part of parts) for (const actor of part) members.add(actor);
    const actors = members.size === 0 ? NO_ACTORS : [...members].sort((a, b) => a.spawnOrder - b.spawnOrder);
    merged.set(query, { parts, actors });
    return actors;
  }

  /** The two id lookups hold for one structure revision. */
  private freshIds(): void {
    if (this.idRevision === this.world.structuralRevision) return;
    this.idRevision = this.world.structuralRevision;
    this.byComponentId = null;
    this.byComponentGuid = null;
  }

  /**
   * The component a world-wide search by id reaches first: the first live actor in world order with a live
   * component whose guid or prefab `sourceId` is `componentId`, and that actor's first such component. Built on
   * first use; ids are only unique per actor (instances of one prefab share a `sourceId`), so the earliest wins.
   */
  componentById(componentId: string): ActorComponent | undefined {
    this.freshIds();
    let byId = this.byComponentId;
    if (!byId) {
      byId = this.byComponentId = new Map();
      for (const actor of this.world.getActors()) {
        if (actor.destroyed) continue;
        for (const component of actor.components) {
          if (component.destroyed) continue;
          if (!byId.has(component.guid)) byId.set(component.guid, component);
          if (component.sourceId && !byId.has(component.sourceId)) byId.set(component.sourceId, component);
        }
      }
    }
    return byId.get(componentId);
  }

  /**
   * The live component whose own `guid` equals `guid` (never matching prefab `sourceId`), built lazily on first use.
   */
  componentByGuid(guid: string): ActorComponent | undefined {
    this.freshIds();
    let byGuid = this.byComponentGuid;
    if (!byGuid) {
      byGuid = this.byComponentGuid = new Map();
      for (const actor of this.world.getActors()) {
        if (actor.destroyed) continue;
        for (const component of actor.components) {
          if (component.destroyed) continue;
          if (!byGuid.has(component.guid)) byGuid.set(component.guid, component);
        }
      }
    }
    return byGuid.get(guid);
  }
}

const indexes = new WeakMap<World, WorldComponentIndex>();

/**
 * Which actors own which component classes, and which actors are of which
 * class, changes only with the world
 * structure (spawn, destroy, attach), whose changes keep one index per World.
 * Membership only: enabled flags, `destroyed` and properties are read live by
 * each consumer, and a destroyed component keeps its owner listed. Code that
 * edits `actor.components` in place must call `world.markStructureChanged()`.
 */
export function worldComponentIndex(world: World): WorldComponentIndex {
  let index = indexes.get(world);
  if (!index) indexes.set(world, index = new WorldComponentIndex(world));
  return index;
}

/** Actors owning a `classId` component, in `world.getActors()` order. */
export function componentOwners(world: World, classId: string): readonly Actor[] {
  return worldComponentIndex(world).owners(classId);
}

/**
 * `visit` for each actor owning a `classId` component, in world order, as
 * `for (const actor of world.getActors())` would reach them. For a visit that
 * can change the world (scripts spawn, destroy or attach), the first change
 * hands the rest of the walk to the live actor list from the next position, so
 * what that loop reaches is still reached: actors spawned meanwhile, and
 * actors that gain the component. `visit` then also receives actors without
 * the class and must do nothing for them. Returns false when `stopped` ended
 * the walk early, true when it ran to the end.
 */
export function walkComponentOwners(
  world: World,
  classId: string,
  stopped: () => boolean,
  visit: (actor: Actor) => void,
): boolean {
  const revision = world.structuralRevision;
  for (const actor of componentOwners(world, classId)) {
    if (stopped()) return false;
    visit(actor);
    if (world.structuralRevision === revision && !stopped()) continue;
    return walkLiveActorsAfter(world, actor, stopped, visit);
  }
  return true;
}

/**
 * Visits each live actor after `last` in world order, including ones spawned
 * meanwhile. A synchronous removal can shift the live list left, so the walk
 * resumes after the last visited actor by spawn order, not by position.
 */
function walkLiveActorsAfter(
  world: World,
  last: Actor,
  stopped: () => boolean,
  visit: (actor: Actor) => void,
): boolean {
  let destroys = Number.NaN;
  let index = 0;
  for (;;) {
    const actors = world.getActors();
    if (world.destroyCount !== destroys) {
      destroys = world.destroyCount;
      index = firstAfterSpawnOrder(actors, last.spawnOrder);
    }
    if (index >= actors.length) return true;
    if (stopped()) return false;
    last = actors[index++]!;
    visit(last);
  }
}

/** The first position whose actor spawned after `spawnOrder`; the list is ascending in spawn order. */
function firstAfterSpawnOrder(actors: readonly Actor[], spawnOrder: number): number {
  let low = 0;
  let high = actors.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (actors[middle]!.spawnOrder <= spawnOrder) low = middle + 1;
    else high = middle;
  }
  return low;
}
