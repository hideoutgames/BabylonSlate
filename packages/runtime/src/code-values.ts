/**
 * Arrays, Maps, vectors and Structures where graphs and Code meet. Graphs copy them by value: variables share one until
 * a node changes it (`cow-helpers.ts` in packages/scripting), and a literal is a frozen constant. Code changes what it
 * holds in place. So a value handed over is a copy, and a variable that Code reads holds a value of its own.
 */

const globals = globalThis as Record<symbol, WeakSet<object> | undefined>;
/** The compiled graphs' ownership set: values one variable alone holds. A graph that reads one out takes it from the set. */
const unique = globals[Symbol.for("haptic.cow.unique")] ??= new WeakSet<object>();
/** Values Code stored, which it may still hold elsewhere too: a graph changes a copy of one (`CONTAINER_REFERENCE_HELPERS`). */
const storedByCode = globals[Symbol.for("haptic.cow.code")] ??= new WeakSet<object>();

/** Whether graphs copy `value`: not an object of the game, an instance of any other class or a function. */
function isCopied(value: unknown): value is object {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value) || value instanceof Map) return true;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/** `value` for the other side of a call: a copy all the way down, or `value` itself when graphs do not copy it. */
export function copyValue(value: unknown): unknown {
  return isCopied(value) ? copyOf(value, new Map()) : value;
}

/** `copies` holds what is copied already, so a value that contains itself ends. */
function copyOf(value: object, copies: Map<object, object>): object {
  const nested = (entry: unknown) => isCopied(entry) ? copies.get(entry) ?? copyOf(entry, copies) : entry;
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    copies.set(value, copy);
    for (const entry of value) copy.push(nested(entry));
    return copy;
  }
  if (value instanceof Map) {
    const copy = new Map<unknown, unknown>();
    copies.set(value, copy);
    for (const [key, entry] of value) copy.set(nested(key), nested(entry));
    return copy;
  }
  const copy: Record<string, unknown> = {};
  copies.set(value, copy);
  for (const [key, entry] of Object.entries(value)) copy[key] = nested(entry);
  return copy;
}

/**
 * The value a variable holds, for Code to change in place. One that something else may hold too (another variable, the
 * class's default, a literal) is first replaced with a copy, which `store` writes to the variable.
 */
export function ownValue(value: unknown, store: (own: unknown) => void): unknown {
  if (value === null || typeof value !== "object" || unique.has(value) || !isCopied(value)) return value;
  const own = copyOf(value, new Map());
  unique.add(own);
  store(own);
  return own;
}

/** Notes a value Code stores in a variable: until a graph reads it out, it stays the one Code holds. */
export function noteStored(value: unknown): void {
  if (!isCopied(value) || Object.isFrozen(value)) return;
  unique.add(value);
  storedByCode.add(value);
}
