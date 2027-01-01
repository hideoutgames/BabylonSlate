/** What every `ObjectTable` holds of one object, each in the place of its own. */
const rows = new WeakMap<object, unknown[]>();
let tables = 0;

/**
 * A module's table over engine objects (meshes, nodes), used as a WeakMap is: an object that goes takes its values
 * along, and nothing of it shows on the object. All of them share one WeakMap, so an object is one entry however many
 * tables know it. WebKit walks every entry of every WeakMap and WeakSet at each of its collections, the small ones it
 * fits between two frames too, and judges by the bytes made since the last one whether the next fits: a fact kept for
 * each mesh in a WeakMap of its own makes every such collection longer, and that frame late.
 *
 * For tables made once, at module level: what a table held stays until its objects go, also when nobody has the table.
 */
export class ObjectTable<K extends object, V extends NonNullable<unknown> | null> {
  private readonly place = tables++;

  get(key: K): V | undefined {
    return rows.get(key)?.[this.place] as V | undefined;
  }

  has(key: K): boolean {
    return rows.get(key)?.[this.place] !== undefined;
  }

  set(key: K, value: V): this {
    let row = rows.get(key);
    if (!row) rows.set(key, (row = []));
    // Filled up to the place, never left with holes: a read of a hole asks the prototypes.
    while (row.length < this.place) row.push(undefined);
    row[this.place] = value;
    return this;
  }

  delete(key: K): boolean {
    const row = rows.get(key);
    if (row?.[this.place] === undefined) return false;
    row[this.place] = undefined;
    return true;
  }
}

/** The same for a mark an object has or has not, used as a WeakSet is. */
export class ObjectMarks<K extends object> {
  private readonly table = new ObjectTable<K, true>();

  has(key: K): boolean {
    return this.table.has(key);
  }

  add(key: K): this {
    this.table.set(key, true);
    return this;
  }

  delete(key: K): boolean {
    return this.table.delete(key);
  }
}
