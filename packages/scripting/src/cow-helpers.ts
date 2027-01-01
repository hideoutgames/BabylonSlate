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
 *   future linear self-updates clone once before mutating. One a Code class holds
 *   too, which it changes in place at any time, gives a copy instead (`shareValue`
 *   in packages/runtime, which `__cowCode` reaches); `toCode` when Code receives it.
 * - `__cowScript(c, stored)`: `c` for a body of Execute Script, a copy where it is or holds a default that every use shares
 *   (`scriptValue` there); `stored` gives the reference of the variable `c` comes from, which then holds that copy.
 * - `__cowHeld(c)`: whether Code holds `c` too, so what a node puts in it must be a copy (`__cowCode.copy`).
 *
 * A container in the set is reachable from at most one variable or consumer.
 */
export const COW_HELPERS =
  'var __cowUnique=(globalThis[Symbol.for("haptic.cow.unique")]??=new WeakSet()),' +
  '__cowCode=(globalThis[Symbol.for("haptic.cow.code")]??={}),' +
  '__cowOwn=(c)=>{if(c!==null&&typeof c==="object")__cowUnique.add(c);return c;},' +
  '__cowShare=(c,toCode)=>{if(c===null||typeof c!=="object")return c;if(__cowCode.share)return __cowCode.share(c,toCode);__cowUnique.delete(c);return c;},' +
  "__cowScript=(c,stored)=>__cowCode.script?__cowCode.script(c,stored):c," +
  "__cowHeld=(c)=>__cowCode.holds?.(c)===true;";

/**
 * Whether a value of `type` can be an array or Map the ownership set holds: a container, a
 * wildcard, or an unknown type. A node that reads a value out of another value or a store emits
 * such a value shared, so it never reaches a second owner while marked unique.
 */
export function mayBeCowContainer(type: PinType | undefined): boolean {
  return type === undefined || type.kind === "array" || type.kind === "map" ||
    type.kind === "resolvingWildcard" || type.kind === "boxedWildcard";
}

const RECORD_KINDS: ReadonlySet<PinType["kind"]> = new Set<PinType["kind"]>([
  "vec2", "vec3", "vec4", "rotator", "quat", "transform", "color", "paletteColor", "structRef", "boxedWildcard",
]);

/** Whether a value of `type` is or holds a vector or Structure, which no node changes in place but Code does. */
export function holdsRecord(type: PinType): boolean {
  if (type.kind === "array") return holdsRecord(type.element);
  return type.kind === "map" ? holdsRecord(type.key) || holdsRecord(type.value) : RECORD_KINDS.has(type.kind);
}

/** Whether a value of `type` can be, or hold, what graphs copy by value: an array, a Map, a vector or a Structure. */
export function isCopiedByValue(type: PinType | undefined): boolean {
  return mayBeCowContainer(type) || holdsRecord(type!);
}

const FLAT_KINDS: ReadonlySet<PinType["kind"]> = new Set<PinType["kind"]>(["vec2", "vec3", "vec4", "rotator", "quat", "color", "paletteColor"]);

/**
 * A copy of `expression`, a value of `type`, all the way down (hoist {@link COW_HELPERS}): of the value alone where the type
 * says that nothing in it is copied by value, a vector or an array of objects.
 */
export function copyExpression(type: PinType | undefined, expression: string): string {
  const flat = type?.kind === "array" ? !isCopiedByValue(type.element) : type !== undefined && FLAT_KINDS.has(type.kind);
  return `__cowCode.${flat ? "copyFlat" : "copy"}(${expression})`;
}

/**
 * Module helpers for a node that changes the array or Map a variable holds, through a reference input
 * wired to the variable's Get (`CodegenContext.reference`). Hoist {@link COW_HELPERS} with them.
 *
 * - `__refArray(r)` / `__refMap(r)`: the container to change in place, then store back with `r.set`.
 *   A container only this variable holds is changed where it is, so a Code class that took it from the
 *   variable sees the change; one it shares (another variable was set from it, a call or loop read it,
 *   it is the variable's default, Code put it there and may use it elsewhere) is copied first, down to its
 *   vectors when Code holds it, so whatever else holds it keeps its items. Reading through `peek` takes no
 *   second ownership, so a run of changes copies at most once.
 */
export const CONTAINER_REFERENCE_HELPERS =
  "var __refPeek=(r)=>(r.peek?r.peek():r.get?r.get():null)," +
  "__refArray=(r)=>{const c=__refPeek(r);return !Array.isArray(c)?__cowOwn([]):__cowUnique.has(c)?c:__cowOwn(__cowHeld(c)?__cowCode.copy(c):c.slice());}," +
  "__refMap=(r)=>{const c=__refPeek(r);return !(c instanceof Map)?__cowOwn(new Map(Array.isArray(c)?c:[])):__cowUnique.has(c)?c:__cowOwn(__cowHeld(c)?__cowCode.copy(c):new Map(c));};";
