/** Where each key of a `FrameSet` or `FrameMap` was last put. It may answer for a key that has left: the reader checks. */
export interface FramePlaces<K> {
  get(key: K): number | undefined;
  set(key: K, place: number): void;
  /** Lets go of keys no longer used, told as the owner empties with how many it held. */
  trim?(held: number): void;
}

/** Places of strings: a Map that is never emptied, but made anew once most of its keys are of the past. */
export function namePlaces(): FramePlaces<string> {
  let places = new Map<string, number>();
  return {
    get: (key) => places.get(key),
    set: (key, place) => { places.set(key, place); },
    trim: (held) => { if (places.size > 256 + held * 4) places = new Map(); },
  };
}

/** Places of small whole numbers (slots), in an array. */
export function slotPlaces(): FramePlaces<number> {
  const places: number[] = [];
  return {
    get: (key) => places[key],
    set: (key, place) => {
      while (places.length < key) places.push(-1);
      places[key] = place;
    },
  };
}

/** What a `KeyVisit` reads and writes of the `FrameKeys` it visits. */
interface Visited<K> {
  readonly keys: readonly (K | undefined)[];
  readonly used: number;
  visits: number;
}

/**
 * A visit to the keys by `for of` or a spread, which read each answer before they ask for the next: it is its own
 * answer, so a visit is one object however many keys it meets. It counts from its first key to its end or `return`.
 */
class KeyVisit<K> implements IterableIterator<K> {
  done = false;
  value: K = undefined as K;
  private at = 0;
  private visiting = false;
  private readonly visited: Visited<K>;

  constructor(visited: Visited<K>) {
    this.visited = visited;
  }

  [Symbol.iterator](): this {
    return this;
  }

  next(): IteratorResult<K> {
    if (this.done) return this;
    if (!this.visiting) {
      this.visiting = true;
      this.visited.visits += 1;
    }
    while (this.at < this.visited.used) {
      const key = this.visited.keys[this.at++];
      if (key === undefined) continue;
      this.value = key;
      return this;
    }
    return this.return();
  }

  return(): IteratorResult<K> {
    if (this.visiting) this.visited.visits -= 1;
    this.visiting = false;
    this.done = true;
    this.value = undefined as K;
    return this;
  }
}

/**
 * The keys of a `FrameSet` or `FrameMap`: for work that fills it, reads it and empties it again at each frame or tick,
 * with a Set's order and rules. A key deleted and added again comes last, and a visit sees what is added while it runs
 * and not what is deleted.
 *
 * Emptying a Map or Set, or outgrowing its table after deletions, makes a new table that the old one points to, so in
 * WebKit every table of a session stays until a full collection. Here emptying only takes the keys out of an array
 * that keeps its room, so filling it again allocates nothing. Objects have their places in a WeakMap by default, so one
 * that left is not kept alive.
 */
abstract class FrameKeys<K> {
  /** The keys in the order they came, in the first `used` places; undefined where one was deleted and past those. */
  protected readonly keys: (K | undefined)[] = [];
  protected used = 0;
  private held = 0;
  protected visits = 0;
  private readonly places: FramePlaces<K>;

  constructor(places: FramePlaces<K> = new WeakMap<K & object, number>() as unknown as FramePlaces<K>) {
    this.places = places;
  }

  get size(): number {
    return this.held;
  }

  has(key: K): boolean {
    return this.place(key) >= 0;
  }

  delete(key: K): boolean {
    const at = this.place(key);
    if (at < 0) return false;
    this.keys[at] = undefined;
    this.vacate?.(at);
    this.held -= 1;
    if (this.held === 0 && this.visits === 0) this.shorten(0);
    return true;
  }

  clear(): void {
    if (this.used === 0) return;
    this.places.trim?.(this.held);
    this.held = 0;
    this.shorten(0);
  }

  [Symbol.iterator](): IterableIterator<K> {
    return new KeyVisit<K>(this as unknown as Visited<K>);
  }

  protected visit(each: (key: K, at: number) => void): void {
    this.visits += 1;
    try {
      for (let at = 0; at < this.used; at++) {
        const key = this.keys[at];
        if (key !== undefined) each(key, at);
      }
    } finally {
      this.visits -= 1;
    }
  }

  protected place(key: K): number {
    const at = this.places.get(key);
    return at !== undefined && at >= 0 && at < this.used && this.keys[at] === key ? at : -1;
  }

  /** Puts a key that is not there at the end and returns its place. */
  protected append(key: K): number {
    // Keys that come and go without the whole being emptied leave holes: closed once they outnumber the keys.
    if (this.visits === 0 && this.used > 32 + this.held * 2) this.close();
    const at = this.used++;
    this.places.set(key, at);
    this.keys[at] = key;
    this.held += 1;
    return at;
  }

  /** The value at a place, if it has one, goes, or moves to a lower place; places from `length` on end. */
  protected vacate?(at: number): void;
  protected move?(from: number, to: number): void;
  protected shorten(length: number): void {
    for (let at = length; at < this.used; at++) this.keys[at] = undefined;
    this.used = length;
  }

  private close(): void {
    let to = 0;
    for (let from = 0; from < this.used; from++) {
      const key = this.keys[from];
      if (key === undefined) continue;
      if (to !== from) {
        this.keys[to] = key;
        this.places.set(key, to);
        this.move?.(from, to);
      }
      to += 1;
    }
    this.shorten(to);
  }
}

/** A Set that leaves nothing behind when it is emptied at each frame or tick (`FrameKeys`). */
export class FrameSet<K> extends FrameKeys<K> {
  add(key: K): void {
    if (this.place(key) < 0) this.append(key);
  }

  forEach(each: (key: K) => void): void {
    this.visit(each);
  }
}

/** A Map in the same way; setting a key that is there keeps its place in the order. Iterating it gives its keys. */
export class FrameMap<K, V> extends FrameKeys<K> {
  private readonly values: (V | undefined)[] = [];

  get(key: K): V | undefined {
    const at = this.place(key);
    return at < 0 ? undefined : this.values[at];
  }

  set(key: K, value: V): void {
    const at = this.place(key);
    this.values[at < 0 ? this.append(key) : at] = value;
  }

  forEach(each: (value: V, key: K) => void): void {
    // As `visit`, written out: a function around `each` would be made at every walk.
    this.visits += 1;
    try {
      for (let at = 0; at < this.used; at++) {
        const key = this.keys[at];
        if (key !== undefined) each(this.values[at]!, key);
      }
    } finally {
      this.visits -= 1;
    }
  }

  protected override vacate(at: number): void {
    this.values[at] = undefined;
  }

  protected override move(from: number, to: number): void {
    this.values[to] = this.values[from];
  }

  protected override shorten(length: number): void {
    for (let at = length; at < this.used; at++) this.values[at] = undefined;
    super.shorten(length);
  }
}
