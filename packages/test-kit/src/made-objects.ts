/** What `countMade` counted. */
export interface MadeObjects {
  /** How many of each, by what was asked for and the function that asked (`for of Map @ render (file.ts)`). */
  sites: Map<string, number>;
  total: number;
}

type Any = Record<PropertyKey, (...args: unknown[]) => unknown>;

const LISTS = ["map", "filter", "slice", "concat", "flat", "flatMap", "splice", "toSorted", "toReversed", "toSpliced", "with"] as const;

/**
 * What `run` makes anew that the language makes for it: an iterator for each `for of`, spread or destructured list, a list
 * for each copy, a function for each `bind`, and a table for each Map or Set made or emptied (`tableDrops` says why). Each is an
 * object to collect in every engine until it has optimised the code, and in some of them after, so it is counted rather
 * than measured. Object literals and closures are not seen: hold those by identity, or measure them
 * (`allocatedBytesPerCall`).
 *
 * The prototypes are patched by hand while `run` runs, as a spy of the test runner walks by iterator itself.
 */
export function countMade(run: () => void): MadeObjects {
  const sites = new Map<string, number>(), undo: Array<() => void> = [];
  let counting = false;
  const note = (what: string) => {
    counting = false;
    const site = `${what} @ ${caller()}`;
    sites.set(site, (sites.get(site) ?? 0) + 1);
    counting = true;
  };
  const patch = (owner: object, key: PropertyKey, what: string) => {
    const target = owner as Any, method = target[key];
    if (typeof method !== "function") return;
    const replaced = function (this: unknown, ...args: unknown[]) { if (counting) note(what); return method.apply(this, args); };
    Object.defineProperty(target, key, { configurable: true, writable: true, enumerable: false, value: replaced });
    undo[undo.length] = () => Object.defineProperty(target, key, { configurable: true, writable: true, enumerable: false, value: method });
  };
  patch(Array.prototype, Symbol.iterator, "for of Array");
  patch(Array.prototype, "values", "Array values"); patch(Array.prototype, "entries", "Array entries"); patch(Array.prototype, "keys", "Array keys");
  patch(Map.prototype, Symbol.iterator, "for of Map"); patch(Map.prototype, "values", "Map values"); patch(Map.prototype, "entries", "Map entries"); patch(Map.prototype, "keys", "Map keys");
  patch(Set.prototype, Symbol.iterator, "for of Set"); patch(Set.prototype, "values", "Set values"); patch(Set.prototype, "entries", "Set entries"); patch(Set.prototype, "keys", "Set keys");
  for (let index = 0; index < LISTS.length; index += 1) patch(Array.prototype, LISTS[index]!, `Array ${LISTS[index]!}`);
  patch(Array, "from", "Array.from"); patch(Object, "keys", "Object.keys"); patch(Object, "values", "Object.values"); patch(Object, "entries", "Object.entries");
  patch(Function.prototype, "bind", "bind");
  patch(Map.prototype, "clear", "emptied Map"); patch(Set.prototype, "clear", "emptied Set");
  for (const name of ["Map", "Set"] as const) {
    const made = globalThis[name] as unknown as new (...args: unknown[]) => object;
    const counted: typeof made = new Proxy(made, {
      construct(target, args, newTarget) {
        if (counting) note(`new ${name}`);
        return Reflect.construct(target, args, newTarget === counted ? target : newTarget) as object;
      },
    });
    (globalThis as Record<string, unknown>)[name] = counted;
    undo[undo.length] = () => { (globalThis as Record<string, unknown>)[name] = made; };
  }
  const views = Object.getPrototypeOf(Float32Array.prototype) as object;
  patch(views, "subarray", "subarray"); patch(views, "slice", "typed slice"); patch(views, Symbol.iterator, "for of typed array");
  counting = true;
  try { run(); } finally {
    counting = false;
    for (let index = undo.length - 1; index >= 0; index -= 1) undo[index]!();
  }
  let total = 0;
  for (const count of sites.values()) total += count;
  return { sites, total };
}

/** The function outside this file that asked, as `render (file.ts)`. */
function caller(): string {
  const lines = (new Error().stack ?? "").split("\n");
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.includes("made-objects.ts") || !/:\d+:\d+\)?$/.test(line)) continue;
    const name = /^\s*at (?:async )?(.+) \(/.exec(line)?.[1] ?? "a function", file = /([^/\\(]+?)(?:\?[^:]*)?:\d+:\d+\)?$/.exec(line)?.[1] ?? line.trim();
    return `${name} (${file})`;
  }
  return "?";
}
