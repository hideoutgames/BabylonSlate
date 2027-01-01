/**
 * Arrays, Maps, vectors and Structures where graphs and Code meet. Graphs copy them by value: variables share one until
 * a node changes it (`cow-helpers.ts` in packages/scripting), and a literal is a frozen constant. Code changes what it
 * holds in place, whenever it runs. So a value handed over is a copy, and the value of a variable that Code read or set
 * is only that variable's and Code's: graphs read copies of it, and their nodes that change an array or Map change it
 * where it is, so what Code took from its field stays the field.
 */

import type { EngineObject } from "@haptic/object-model";

const globals = globalThis as Record<symbol, unknown>;
/** The compiled graphs' ownership set: arrays and Maps that no other variable holds. */
const unique = (globals[Symbol.for("haptic.cow.unique")] ??= new WeakSet()) as WeakSet<object>;
/** The values of variables that Code holds too. */
const held = new WeakSet<object>();
/** Values something else may hold as well: another variable Code put one in, a graph, the engine. A graph's node changes a copy of one. */
const shared = new WeakSet<object>();
/** Whether Code holds any value yet, so a game without Code looks nothing up. */
let codeHolds = false;

/** Whether graphs copy `value`: not an object of the game, an instance of any other class or a function. */
function isCopied(value: unknown): value is object {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value) || value instanceof Map) return true;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/** `value` for the other side of a call: a copy all the way down, or `value` itself when graphs do not copy it. */
export function copyValue(value: unknown): unknown {
  return isCopied(value) ? copyOf(value, null) : value;
}

/** `copyValue` of a value in which nothing else is copied: a vector or color, or an array of objects, numbers or text. */
function copyFlat(value: unknown): unknown {
  if (Array.isArray(value)) return value.slice();
  return isCopied(value) ? { ...value } : value;
}

/** A value being copied, with the one around it. */
interface Copying { value: object; copy: object; around: Copying | null }

/** Each place in `value` gets a copy of its own, also where two hold one vector; a value that contains itself ends at its copy. */
function copyOf(value: object, around: Copying | null): object {
  for (let outer = around; outer !== null; outer = outer.around) if (outer.value === value) return outer.copy;
  if (value instanceof Map) {
    const copy = new Map<unknown, unknown>();
    const here = { value, copy, around };
    for (const [key, entry] of value) copy.set(isCopied(key) ? copyOf(key, here) : key, isCopied(entry) ? copyOf(entry, here) : entry);
    return copy;
  }
  let here: Copying | null = null;
  if (Array.isArray(value)) {
    const copy: unknown[] = value.slice();
    for (let index = 0; index < copy.length; index++) {
      const entry = copy[index];
      if (isCopied(entry)) copy[index] = copyOf(entry, here ??= { value, copy, around });
    }
    return copy;
  }
  const copy = { ...value } as Record<string, unknown>;
  for (const key in copy) {
    const entry = copy[key];
    if (isCopied(entry)) copy[key] = copyOf(entry, here ??= { value, copy, around });
  }
  return copy;
}

/** What scripts have received, with no shared default in it (`scriptValue`). */
const received = new WeakSet<object>();

/**
 * `value` for a body of Execute Script, which may change what it receives: each default that every use of an unconnected
 * input shares (`poolFrozenConstant` in packages/scripting freezes those), the value itself or one in it, gives way to a
 * copy of its own. Everything else is the value the graph holds. `stored`, asked only then, is the variable `value` comes
 * from: it holds the copy from now on, so what the script changes in it is the variable's, as in any other value of it.
 *
 * A value is looked through once and known by identity from then on: the script holds it too now, so a graph's node that
 * changes the variable puts a changed copy there. What Code holds has no such default in it, since nodes put copies there.
 */
export function scriptValue(value: unknown, stored?: () => { set(value: unknown): void } | null): unknown {
  if (!isCopied(value)) return value;
  unique.delete(value);
  if (codeHolds && held.has(value)) return value;
  const own = withoutDefaults(value);
  if (own !== value) stored?.()?.set(own);
  return own;
}

function withoutDefaults(value: unknown): unknown {
  if (!isCopied(value) || received.has(value)) return value;
  if (Object.isFrozen(value)) {
    const own = copyOf(value, null);
    received.add(own);
    return own;
  }
  // Before its entries, so a value a script made contain itself ends here.
  received.add(value);
  if (value instanceof Map) {
    for (const [key, entry] of value) {
      const own = withoutDefaults(entry);
      if (own !== entry) value.set(key, own);
    }
  } else if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const entry: unknown = value[index], own = withoutDefaults(entry);
      if (own !== entry) value[index] = own;
    }
  } else {
    const record = value as Record<string, unknown>;
    for (const key in record) {
      const entry = record[key], own = withoutDefaults(entry);
      if (own !== entry) record[key] = own;
    }
  }
  return value;
}

function hold(object: EngineObject, value: object): void {
  held.add(value);
  object.heldByCode = true;
  codeHolds = true;
}

/** Whether `value` is a variable's that Code holds too, so what a graph puts in it must be a copy. */
function isHeld(value: unknown): boolean {
  return codeHolds && value !== null && typeof value === "object" && held.has(value);
}

/**
 * `value` read out of a variable or handed on by a graph (`__cowShare`): a copy of one Code holds, else the value itself,
 * which from now on several may hold. `toCode`: Code receives it, and may put it in a variable while others hold it,
 * unless a node just made it.
 */
export function shareValue(value: unknown, toCode = false): unknown {
  if (value === null || typeof value !== "object") return value;
  if (codeHolds && held.has(value)) return copyValue(value);
  const justMade = unique.delete(value);
  if (toCode && !justMade) shared.add(value);
  return value;
}

/**
 * The value a variable of `object` holds, for Code to change in place: the same one on every read. The first read replaces
 * one that graphs may hold too, down to a vector in an array, with a copy, which `store` writes to the variable.
 */
export function ownValue(object: EngineObject, value: unknown, store: (own: unknown) => void): unknown {
  if (value === null || typeof value !== "object") return value;
  if (!held.has(value)) {
    if (!isCopied(value)) return value;
    const own = copyOf(value, null);
    hold(object, own);
    unique.add(own);
    store(own);
    return own;
  }
  // One Code put there itself: what it read is the field from now on, so a graph's node changes this one.
  if (!unique.has(value) && !shared.has(value)) unique.add(value);
  return value;
}

/**
 * Notes a value Code puts in a variable of `object`: it stays the one Code holds, and a graph's node changes a copy until
 * Code reads it from there.
 */
export function noteStored(object: EngineObject, value: unknown): void {
  if (!isCopied(value) || Object.isFrozen(value)) return;
  if (held.has(value)) shared.add(value);
  unique.delete(value);
  hold(object, value);
}

/** What compiled modules reach through the symbol (`COW_HELPERS`), whichever loads first. */
Object.assign((globals[Symbol.for("haptic.cow.code")] ??= {}) as object, { share: shareValue, script: scriptValue, holds: isHeld, copy: copyValue, copyFlat });
