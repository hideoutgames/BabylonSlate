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

/**
 * Module helpers for a node that changes the array or Map a variable holds, through a reference input
 * wired to the variable's Get (`CodegenContext.reference`). Hoist {@link COW_HELPERS} with them.
 *
 * - `__refArray(r)` / `__refMap(r)`: the container to change in place, then store back with `r.set`.
 *   A container only this variable holds is changed where it is; one it shares (another variable was set
 *   from it, a call or loop read it, it is the variable's default) or that a Code class stored, whose own
 *   references may hold it too (`code-values.ts` in packages/runtime), is copied first, so whatever else
 *   holds it keeps its items. Reading through `peek` takes no second ownership, so a run of changes copies
 *   at most once.
 */
export const CONTAINER_REFERENCE_HELPERS =
  "var __refPeek=(r)=>(r.peek?r.peek():r.get?r.get():null)," +
  '__cowCode=(globalThis[Symbol.for("haptic.cow.code")]??=new WeakSet()),' +
  "__cowHeld=(c)=>__cowUnique.has(c)&&!__cowCode.has(c)," +
  "__refArray=(r)=>{const c=__refPeek(r);return Array.isArray(c)&&__cowHeld(c)?c:__cowOwn(Array.isArray(c)?c.slice():[]);}," +
  "__refMap=(r)=>{const c=__refPeek(r);return c instanceof Map&&__cowHeld(c)?c:__cowOwn(new Map(c instanceof Map||Array.isArray(c)?c:[]));};";
