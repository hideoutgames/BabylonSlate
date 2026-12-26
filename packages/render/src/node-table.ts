const PAGE_BITS = 10;
const PAGE = 1 << PAGE_BITS;

/** What Babylon numbers from one count per process: nodes, Materials, textures. */
type Numbered = { readonly uniqueId: number };

/**
 * A value per Babylon node, by its `uniqueId`: two array reads, where a Map hashes the node and a field on the node itself
 * gives the meshes that have one another shape than those that do not, which every hot read of any mesh then pays for. An
 * id can be written (`uniqueId` is public), so a value must say whose it is, and the reader asks. Pages without a value
 * left are kept: what they hold is `undefined`.
 */
export class NodeTable<T> {
  private readonly pages: (T | undefined)[][] = [];

  get(node: Numbered): T | undefined {
    const id = node.uniqueId, page = this.pages[id >>> PAGE_BITS];
    return page === undefined ? undefined : page[id & (PAGE - 1)];
  }

  set(node: Numbered, value: T | undefined): void {
    const id = node.uniqueId, at = id >>> PAGE_BITS;
    let page = this.pages[at];
    if (!page) {
      if (value === undefined) return;
      // Filled to `at`, so the list of pages stays a plain array.
      while (this.pages.length < at) this.pages.push(NO_PAGE as (T | undefined)[]);
      page = this.pages[at] = new Array<T | undefined>(PAGE).fill(undefined);
    } else if (page === NO_PAGE) {
      if (value === undefined) return;
      page = this.pages[at] = new Array<T | undefined>(PAGE).fill(undefined);
    }
    page[id & (PAGE - 1)] = value;
  }

  clear(): void {
    this.pages.length = 0;
  }
}

/** Stands for the pages before the first used one: it holds nothing. */
const NO_PAGE: undefined[] = [];

/**
 * A Map keyed by Babylon nodes or Materials for work that fills it, reads it and empties it again at each frame, in the
 * order the keys came. Emptying a Map or Set makes a new table that the old one points to, so in WebKit every table of a
 * session stays until a full collection, which a large page reaches late: here emptying only shortens two arrays.
 */
export class FrameMap<K extends Numbered, V> {
  private readonly keys: K[] = [];
  private readonly values: V[] = [];
  /** Where each key was last put, which holds only while that key is there. */
  private readonly places = new NodeTable<number>();

  get size(): number {
    return this.keys.length;
  }

  has(key: K): boolean {
    return this.place(key) >= 0;
  }

  get(key: K): V | undefined {
    const at = this.place(key);
    return at < 0 ? undefined : this.values[at];
  }

  set(key: K, value: V): void {
    const at = this.place(key);
    if (at >= 0) {
      this.values[at] = value;
      return;
    }
    this.places.set(key, this.keys.length);
    this.keys.push(key);
    this.values.push(value);
  }

  /** Takes a key out; the last one takes its place. Not while `forEach` runs. */
  delete(key: K): boolean {
    const at = this.place(key);
    if (at < 0) return false;
    const last = this.keys.pop()!, value = this.values.pop()!;
    if (last !== key) {
      this.keys[at] = last;
      this.values[at] = value;
      this.places.set(last, at);
    }
    return true;
  }

  /** Visits every entry, also one that a visit adds. */
  forEach(visit: (value: V, key: K) => void): void {
    for (let at = 0; at < this.keys.length; at++) visit(this.values[at]!, this.keys[at]!);
  }

  clear(): void {
    this.keys.length = 0;
    this.values.length = 0;
  }

  private place(key: K): number {
    const at = this.places.get(key);
    return at !== undefined && this.keys[at] === key ? at : -1;
  }
}
