import {
  pin,
  type NodeDefinition,
  INT,
  BOOL,
  RESOLVING_WILDCARD,
  arrayOf,
} from "@haptic/scripting";
import { hoistCowHelpers, outputPinType, shareIfContainerType } from "./cow-helpers";
import { hoistedCall } from "./hoisted-helper";
import { missingValue } from "./type-default";
import { hasValueTypePin, hoistPlainValueTest, MAKE_CONTAINER_MAX_COUNT, valueIndexOf } from "./map";
import { MAKE_ARRAY_ITEM_TYPE, readContainerItemType } from "./container-item-type";
import { containerMutator, type ContainerMutatorSpec } from "./container-mutator";

const T = RESOLVING_WILDCARD;
const ARR_MISS_SENTINEL = "var __ARR_MISS={};";

type Ctx = Parameters<NodeDefinition["codegen"]>[0];

/** Module helper: `a.indexOf(v)` that also finds NaN, as `includes` does, so every node that looks for an item agrees. */
const INDEX_OF = "var __arr_indexOf = (a, v) => v === v ? a.indexOf(v) : a.findIndex((e) => e !== e);";

/**
 * Index of `item` in `array`. Vector, rotator, color, transform and struct
 * reads are new objects each time, so those items match by value.
 */
export function itemIndexExpr(ctx: Ctx, array: string, item: string): string {
  if (hasValueTypePin(ctx, "item")) return `${valueIndexOf(ctx)}(${array},${item})`;
  ctx.hoist(INDEX_OF);
  return hoistPlainValueTest(ctx, "item")
    ? hoistedCall(ctx, "__arr_find_any", "a, v", "(a == null ? -1 : __plainValue(v) ? __valueIndexOf(a, v) : __arr_indexOf(a, v))", [array, item])
    : hoistedCall(ctx, "__arr_find", "a, v", "(a != null ? __arr_indexOf(a, v) : -1)", [array, item]);
}

function outFallback(ctx: Ctx, pinId = "out"): string {
  const outPin = ctx.node.pins.find((entry) => entry.id === pinId);
  return missingValue(ctx, outPin?.type ?? RESOLVING_WILDCARD);
}

function lazyOrFallback(ctx: Ctx, lookupExpr: string, fallback: string): string {
  ctx.hoist(ARR_MISS_SENTINEL);
  if (ctx.allocTemp) {
    const t = ctx.allocTemp();
    return `(${t} = (${lookupExpr}), ${t} !== __ARR_MISS ? ${t} : ${fallback})`;
  }
  return hoistedCall(ctx, "__arr_or", "v, d", "(v !== __ARR_MISS ? v : d)", [lookupExpr, fallback]);
}

/** The Target Array input's type: an Array of the node's item type. */
const TARGET_ARRAY = arrayOf(T);

/** A node that changes the array held by the variable wired to its Target Array (`containerMutator`). */
export function arrayMutator(spec: Omit<ContainerMutatorSpec, "container" | "targetName" | "targetType" | "category"> & { category?: string }): NodeDefinition {
  return containerMutator({ category: "array", ...spec, container: "array", targetName: "Target Array", targetType: TARGET_ARRAY });
}

/** True when `__i` is a whole index inside `__c`, or up to its length when `allowEnd` is set. */
const indexInside = (index: string, allowEnd = false) =>
  `Number.isInteger(${index}) && ${index} >= 0 && ${index} ${allowEnd ? "<=" : "<"} __c.length`;

/** Item inputs of a new Make Array node, and of one whose `count` is missing. */
export const MAKE_ARRAY_DEFAULT_ITEMS = 1;

/** Make Array items: a whole `count` from 0 to {@link MAKE_CONTAINER_MAX_COUNT}; {@link MAKE_ARRAY_DEFAULT_ITEMS} when it is missing, none when it is not a number. */
export function makeArrayItemCount(properties: Record<string, unknown>): number {
  const raw = Number(properties.count ?? MAKE_ARRAY_DEFAULT_ITEMS);
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(MAKE_CONTAINER_MAX_COUNT, Math.floor(raw)));
}

export const arrayMapNodes: NodeDefinition[] = [
  {
    id: "array.make",
    title: "Make Array",
    category: "array",
    pure: true,
    pins: (properties) => {
      const count = makeArrayItemCount(properties);
      // A stored item type (the node holds values of it) types the pins; without one they follow their wires.
      const item = readContainerItemType(properties[MAKE_ARRAY_ITEM_TYPE]) ?? T;
      const pins = [];
      for (let i = 0; i < count; i++) {
        pins.push(pin(`item${i}`, `Item ${i}`, "in", item));
      }
      pins.push(pin("out", "Out", "out", arrayOf(item)));
      return pins;
    },
    codegen: (ctx) => {
      hoistCowHelpers(ctx);
      const count = makeArrayItemCount(ctx.node.properties);
      const items: string[] = [];
      for (let i = 0; i < count; i++) {
        items.push(ctx.input(`item${i}`));
      }
      return { out: `__cowOwn([${items.join(", ")}])` };
    },
  },
  {
    id: "array.get",
    title: "Get Array Item",
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("index", "Index", "in", INT),
      pin("out", "Out", "out", T),
      pin("success", "Success", "out", BOOL),
    ],
    codegen: (ctx) => {
      const array = ctx.input("array");
      const index = ctx.input("index");
      const fallback = outFallback(ctx);
      ctx.hoist(ARR_MISS_SENTINEL);
      const lookup = hoistedCall(
        ctx,
        "__arr_at",
        "a, i",
        "(a != null && Number.isInteger(i) && i >= 0 && i < a.length ? a[i] : __ARR_MISS)",
        [array, index],
      );
      const result = ctx.shared?.(lookup) ?? lookup;
      return {
        success: `((${result}) !== __ARR_MISS)`,
        out: shareIfContainerType(ctx, outputPinType(ctx, "out"), lazyOrFallback(ctx, result, fallback)),
      };
    },
  },
  {
    id: "array.length",
    title: "Get Array Length",
    searchAliases: ["size", "count"],
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("out", "Out", "out", INT),
    ],
    codegen: (ctx) => ({ out: `((${ctx.input("array")})?.length ?? 0)` }),
  },
  {
    id: "array.isEmpty",
    title: "Is Array Empty",
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `(((${ctx.input("array")})?.length ?? 0) === 0)`,
    }),
  },
  {
    id: "array.lastIndex",
    title: "Get Last Array Index",
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("out", "Out", "out", INT),
    ],
    codegen: (ctx) => ({
      out: `(((${ctx.input("array")})?.length ?? 0) - 1)`,
    }),
  },
  {
    id: "array.isValidIndex",
    title: "Is Valid Array Index",
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("index", "Index", "in", INT),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: hoistedCall(
        ctx,
        "__arr_valid",
        "a, i",
        "(a != null && Number.isInteger(i) && i >= 0 && i < a.length)",
        [ctx.input("array"), ctx.input("index")],
      ),
    }),
  },
  {
    id: "array.contains",
    title: "Has Array Item",
    searchAliases: ["contains"],
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("item", "Item", "in", T),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => {
      const array = ctx.input("array");
      const item = ctx.input("item");
      return {
        out: hasValueTypePin(ctx, "item")
          ? `(${itemIndexExpr(ctx, array, item)} >= 0)`
          : hoistPlainValueTest(ctx, "item")
          ? hoistedCall(ctx, "__arr_has_any", "a, v", "(a != null && (__plainValue(v) ? __valueIndexOf(a, v) >= 0 : a.includes(v)))", [array, item])
          : hoistedCall(ctx, "__arr_has", "a, v", "(a != null && a.includes(v))", [array, item]),
      };
    },
  },
  {
    id: "array.find",
    title: "Find Array Item",
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("item", "Item", "in", T),
      pin("out", "Out", "out", INT),
    ],
    codegen: (ctx) => ({
      out: itemIndexExpr(ctx, ctx.input("array"), ctx.input("item")),
    }),
  },
  arrayMutator({
    id: "array.append",
    title: "Append Array Item",
    inputs: [pin("item", "Item", "in", T)],
    outputs: [{ pin: pin("index", "Index", "out", INT), unchanged: "-1" }],
    body: (ctx, input) => `${ctx.output("index")} = __c.push(${input("item")}) - 1;`,
  }),
  arrayMutator({
    id: "array.appendArray",
    title: "Append Array",
    inputs: [pin("other", "Other", "in", arrayOf(T))],
    // Other is read whole before the change, so appending an array to itself doubles it once.
    body: (_ctx, input) => `{ const __o = ${input("other")}; if (Array.isArray(__o)) { const __n = __o.length; for (let __k = 0; __k < __n; __k++) __c.push(__o[__k]); } }`,
  }),
  arrayMutator({
    id: "array.set",
    title: "Set Array Item",
    inputs: [pin("index", "Index", "in", INT), pin("item", "Item", "in", T)],
    outputs: [{ pin: pin("success", "Success", "out", BOOL), unchanged: "false" }],
    body: (ctx, input) => {
      const success = ctx.output("success");
      return `${success} = ${indexInside(input("index"))}; if (${success}) { __c[${input("index")}] = ${input("item")}; }`;
    },
  }),
  arrayMutator({
    id: "array.insert",
    title: "Insert Array Item",
    inputs: [pin("index", "Index", "in", INT), pin("item", "Item", "in", T)],
    outputs: [{ pin: pin("success", "Success", "out", BOOL), unchanged: "false" }],
    // Index may be the length, which appends; anything else outside the array inserts nothing.
    body: (ctx, input) => {
      const success = ctx.output("success");
      return `${success} = ${indexInside(input("index"), true)}; if (${success}) { __c.splice(${input("index")}, 0, ${input("item")}); }`;
    },
  }),
  arrayMutator({
    id: "array.removeIndex",
    title: "Remove Array Item at",
    inputs: [pin("index", "Index", "in", INT)],
    outputs: [{ pin: pin("success", "Success", "out", BOOL), unchanged: "false" }],
    body: (ctx, input) => {
      const success = ctx.output("success");
      return `${success} = ${indexInside(input("index"))}; if (${success}) { __c.splice(${input("index")}, 1); }`;
    },
  }),
  arrayMutator({
    id: "array.removeItem",
    title: "Remove Array Item",
    inputs: [pin("item", "Item", "in", T)],
    outputs: [{ pin: pin("success", "Success", "out", BOOL), unchanged: "false" }],
    // The first equal item only.
    body: (ctx, input) => {
      const success = ctx.output("success");
      return `{ const __i = ${itemIndexExpr(ctx, "__c", input("item"))}; ${success} = __i >= 0; if (${success}) { __c.splice(__i, 1); } }`;
    },
  }),
  arrayMutator({
    id: "array.clear",
    title: "Clear Array",
    body: () => "__c.length = 0;",
  }),
  arrayMutator({
    id: "array.reverse",
    title: "Reverse Array",
    body: () => "__c.reverse();",
  }),
  {
    id: "array.slice",
    title: "Slice Array",
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("start", "Start", "in", INT),
      pin("end", "End", "in", INT),
      pin("out", "Out", "out", arrayOf(T)),
    ],
    codegen: (ctx) => {
      hoistCowHelpers(ctx);
      return {
        out: hoistedCall(ctx, "__arr_slice", "a, s, e", "__cowOwn(a != null ? a.slice(s, e) : [])", [ctx.input("array"), ctx.input("start"), ctx.input("end")]),
      };
    },
  },
  {
    id: "array.first",
    title: "Get First Array Item",
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("out", "Out", "out", T),
    ],
    codegen: (ctx) => {
      const fallback = outFallback(ctx);
      ctx.hoist(ARR_MISS_SENTINEL);
      const lookup = hoistedCall(ctx, "__arr_first", "a", "(a != null && a.length > 0 ? a[0] : __ARR_MISS)", [ctx.input("array")]);
      return { out: shareIfContainerType(ctx, outputPinType(ctx, "out"), lazyOrFallback(ctx, lookup, fallback)) };
    },
  },
  {
    id: "array.last",
    title: "Get Last Array Item",
    category: "array",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(T)),
      pin("out", "Out", "out", T),
    ],
    codegen: (ctx) => {
      const fallback = outFallback(ctx);
      ctx.hoist(ARR_MISS_SENTINEL);
      const lookup = hoistedCall(ctx, "__arr_last", "a", "(a != null && a.length > 0 ? a[a.length - 1] : __ARR_MISS)", [ctx.input("array")]);
      return { out: shareIfContainerType(ctx, outputPinType(ctx, "out"), lazyOrFallback(ctx, lookup, fallback)) };
    },
  },
];
