import { setOwnValue } from "@haptic/core";

/**
 * Structural equality of plain data (primitives, arrays and plain objects),
 * so a per-tick change check allocates no comparison string. NaN equals NaN.
 */
export function samePlainData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return a !== a && b !== b;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    if (a.length !== other.length) return false;
    for (let i = 0; i < a.length; i++) if (!samePlainData(a[i], other[i])) return false;
    return true;
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  let leftCount = 0;
  for (const key in left) {
    if (!Object.hasOwn(left, key)) continue;
    leftCount++;
    if (!Object.hasOwn(right, key) || !samePlainData(left[key], right[key])) return false;
  }
  let rightCount = 0;
  for (const key in right) {
    if (Object.hasOwn(right, key)) rightCount++;
  }
  return leftCount === rightCount;
}

/**
 * Copy of the arrays, typed arrays and plain objects inside `value`. Any other object, such as
 * a live actor or component, stays the same reference.
 */
export function copyPlainData<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copyPlainData) as T;
  if (!value || typeof value !== "object") return value;
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return (value as unknown as Float32Array).slice() as T;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copyPlainData(entry)])) as T;
}

/**
 * `structuredClone` for what a queued command holds of a script's values, which are nearly always a few numbers and
 * vectors: those are copied here, for a fraction of its cost, and anything else (a typed array, a Map) by it. The
 * vectors of a live transform are plain objects whose accessors read as values. Not for cyclic data.
 */
export function cloneCommandValue<T>(value: T): T {
  if (typeof value !== "object" && typeof value !== "function" || value === null) return value;
  if (Array.isArray(value)) return value.map(cloneCommandValue) as T;
  if (typeof value === "function" || Object.getPrototypeOf(value) !== Object.prototype) return structuredClone(value);
  const copy: Record<string, unknown> = {};
  for (const key in value) setOwnValue(copy, key, cloneCommandValue((value as Record<string, unknown>)[key]));
  return copy as T;
}
