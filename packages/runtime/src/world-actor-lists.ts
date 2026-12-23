import type { Actor, World } from "@haptic/object-model";

const NO_ACTORS: readonly Actor[] = Object.freeze([]);
const NO_KEYS: readonly string[] = Object.freeze([]);
/** Changes a list no one reads may gather, beyond its length, before it is dropped and built anew at its next read. */
const UNREAD_CHANGES = 256;

const bySpawnOrder = (a: Actor, b: Actor): number => a.spawnOrder - b.spawnOrder;

interface ActorList {
  /** The actors as last read, in world order; null until the first read, and after too many changes no one read. */
  actors: readonly Actor[] | null;
  /** Actors that joined or left since. */
  changed: Actor[];
  /** The live actors with the key now. */
  size: number;
}

/**
 * The live actors that have a key, per key, in `world.getActors()` order: the actors owning each component class, the
 * actors of each Scene Layer. Which keys an actor has follows the world structure (its class, components and layer), so
 * the World's structure changes keep the lists: a spawn, destroy or attach touches the lists of that actor's keys, and
 * a read copies its list once however many of its actors changed. A game that spawns and ends actors every tick
 * therefore never walks the whole World again for them.
 *
 * A returned list is never mutated: a walk over it is unaffected by later spawns or destroys, and the same array
 * answers until one of its actors joins or leaves. Code that edits `actor.components` in place must call
 * `world.markStructureChanged()`, with the actor where it is one actor's.
 */
export class WorldActorLists {
  private readonly lists = new Map<string, ActorList>();
  /** Each listed actor's keys, as the lists count them. */
  private readonly keys = new Map<Actor, readonly string[]>();
  /** Actors whose keys may have changed since the last read. */
  private readonly touched = new Set<Actor>();
  /** Every actor is read again: at first, and after a change that names no actor. */
  private everything = true;
  private _keysRevision = 0;
  private readonly world: World;
  private readonly keysOf: (actor: Actor) => readonly string[];
  private readonly keyless: ((actor: Actor) => boolean) | undefined;

  /**
   * `keysOf` returns an actor's keys, each once, from what only a structure change alters; `keyless`, where given, says
   * at the moment of a change that the actor has none, so that one never listed is not noted at all.
   */
  constructor(world: World, keysOf: (actor: Actor) => readonly string[], keyless?: (actor: Actor) => boolean) {
    this.world = world;
    this.keysOf = keysOf;
    this.keyless = keyless;
    world.addStructureObserver(this.note);
  }

  /** The live actors with `key`, in world order. */
  read(key: string): readonly Actor[] {
    this.settle();
    const list = this.lists.get(key);
    if (!list) return NO_ACTORS;
    if (list.actors === null) list.actors = this.world.getActors().filter((actor) => this.has(actor, key));
    else if (list.changed.length > 0) list.actors = this.updated(list.actors, list.changed, key);
    if (list.changed.length > 0) list.changed = [];
    return list.actors;
  }

  /** The keys at least one live actor has, in no order. */
  allKeys(): IterableIterator<string> {
    this.settle();
    return this.lists.keys();
  }

  /** Advances when a key gains its first actor or loses its last. */
  get keysRevision(): number {
    this.settle();
    return this._keysRevision;
  }

  private readonly note = (actor: Actor | null): void => {
    if (this.everything) return;
    if (actor !== null && this.keyless?.(actor) && !this.keys.has(actor)) return;
    if (actor !== null) this.touched.add(actor);
    // Unread for so long that reading everything costs no more, and the departed actors are let go.
    if (actor !== null && this.touched.size <= this.keys.size + UNREAD_CHANGES) return;
    this.everything = true;
    this.touched.clear();
    this.keys.clear();
    this.lists.clear();
  };

  private has(actor: Actor, key: string): boolean {
    return this.keys.get(actor)?.includes(key) === true;
  }

  private settle(): void {
    if (this.everything) {
      this.everything = false;
      for (const actor of this.world.getActors()) this.settleActor(actor, true);
      this._keysRevision++;
      return;
    }
    if (this.touched.size === 0) return;
    for (const actor of this.touched) this.settleActor(actor, this.world.findActor(actor.guid) === actor);
    this.touched.clear();
  }

  private settleActor(actor: Actor, live: boolean): void {
    const before = this.keys.get(actor) ?? NO_KEYS;
    const now = live ? this.keysOf(actor) : NO_KEYS;
    for (const key of before) if (!now.includes(key)) this.change(key, actor, -1);
    for (const key of now) if (!before.includes(key)) this.change(key, actor, 1);
    if (now.length > 0) this.keys.set(actor, now);
    else this.keys.delete(actor);
  }

  private change(key: string, actor: Actor, by: 1 | -1): void {
    let list = this.lists.get(key);
    if (!list) {
      this.lists.set(key, list = { actors: null, changed: [], size: 0 });
      this._keysRevision++;
    }
    list.size += by;
    if (list.size === 0) {
      this.lists.delete(key);
      this._keysRevision++;
      return;
    }
    if (list.actors === null) return;
    list.changed.push(actor);
    if (list.changed.length <= list.actors.length + UNREAD_CHANGES) return;
    list.actors = null;
    list.changed = [];
  }

  /** `actors` without those of `changed` that lost `key` and with those that gained it; the same array when none did. */
  private updated(actors: readonly Actor[], changed: readonly Actor[], key: string): readonly Actor[] {
    let left: Set<Actor> | undefined, joined: Set<Actor> | undefined;
    for (const actor of changed) {
      const listed = isListed(actors, actor), has = this.has(actor, key);
      if (listed && !has) (left ??= new Set()).add(actor);
      else if (!listed && has) (joined ??= new Set()).add(actor);
    }
    if (!left && !joined) return actors;
    const next = left ? actors.filter((actor) => !left.has(actor)) : actors.slice();
    if (!joined) return next;
    const last = next[next.length - 1];
    let ordered = true, previous = last ? last.spawnOrder : -1;
    for (const actor of joined) {
      if (actor.spawnOrder < previous) ordered = false;
      previous = actor.spawnOrder;
      next.push(actor);
    }
    return ordered ? next : next.sort(bySpawnOrder);
  }
}

/** Whether `actors`, ascending in spawn order, holds `actor`. */
function isListed(actors: readonly Actor[], actor: Actor): boolean {
  let low = 0, high = actors.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (actors[middle]!.spawnOrder < actor.spawnOrder) low = middle + 1;
    else high = middle;
  }
  return actors[low] === actor;
}
