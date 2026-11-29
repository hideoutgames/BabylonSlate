import type { PinType } from "./types";

/**
 * Shared runtime ownership set for Copy-On-Write (COW) Array and Map mutators.
 *
 * Stored on `globalThis` via `Symbol.for` so every compiled module in a session
 * (and standalone unit tests) observes the exact same ownership table, without
 * attaching any enumerable or non-enumerable properties to Arrays or Maps.
 *
 * - `__cowOwn(c)`: marks a freshly constructed container as uniquely owned.
 * - `__cowShare(c)`: marks a container whose reference escaped as shared so
 *   future linear self-updates clone once before mutating.
 *
 * A container in the set is reachable from at most one variable or consumer.
 */
export const COW_HELPERS =
  'var __cowUnique=(globalThis[Symbol.for("haptic.cow.unique")]??=new WeakSet()),' +
  '__cowOwn=(c)=>{if(c!==null&&typeof c==="object")__cowUnique.add(c);return c;},' +
  '__cowShare=(c)=>{if(c!==null&&typeof c==="object")__cowUnique.delete(c);return c;};';

/**
 * Whether a value of `type` can be an array or Map the ownership set holds: a container, a
 * wildcard, or an unknown type. A node that reads a value out of another value or a store emits
 * such a value shared, so it never reaches a second owner while marked unique.
 */
export function mayBeCowContainer(type: PinType | undefined): boolean {
  return type === undefined || type.kind === "array" || type.kind === "map" ||
    type.kind === "resolvingWildcard" || type.kind === "boxedWildcard";
}
