import {
  pin,
  pinTypeForVariable,
  arrayOf,
  isComparableFieldType,
  isSortableFieldType,
  structFieldNodeEnumMembers,
  structFieldNodePickedField,
  structFieldNodeValueType,
  BOOL,
  INT,
  RESOLVING_WILDCARD,
  FIND_ARRAY_ITEM_BY_FIELD_NODE_ID,
  SORT_ARRAY_BY_FIELD_NODE_ID,
  type CodegenContext,
  type NodeDefinition,
  type PinType,
} from "@haptic/scripting";
import { arrayMutator } from "./array-map";
import { outputPinType, shareIfContainerType } from "./cow-helpers";
import { MUTATOR_TARGET_PIN } from "./container-mutator";
import { hoistedCall, ownMember } from "./hoisted-helper";
import { missingValue } from "./type-default";
import { VALUE_HELPERS, VALUE_KEY_KINDS } from "./map";

const T = RESOLVING_WILDCARD;
/** Find's Value while no field is picked: a wildcard of its own, so it never types the Array's items. */
const UNPICKED_VALUE: PinType = { kind: "resolvingWildcard", group: "F" };

/** A constant the module holds once (a vector default, the Enum's member names). */
function constant(ctx: Pick<CodegenContext, "poolConstant">, literal: string): string {
  return ctx.poolConstant?.(literal) ?? literal;
}

type FieldContext = Pick<CodegenContext, "hoist" | "poolConstant" | "defaultLiteral" | "fieldDefaultLiteral">;

/** What an item of type `itemType` that lacks the field reads for it, as Break Structure does: the field's default. */
function fieldDefault(ctx: FieldContext, itemType: PinType | undefined, name: string, type: PinType): string {
  return (itemType?.kind === "structRef" ? ctx.fieldDefaultLiteral?.(itemType.guid, name) : undefined) ?? missingValue(ctx, type);
}

/** The picked field's value in item `item`, as Break Structure reads it. */
function fieldRead(ctx: FieldContext, item: string, itemType: PinType | undefined, name: string, type: PinType): string {
  const fallback = fieldDefault(ctx, itemType, name, type);
  const read = ownMember(ctx, item, name);
  return `(${read} ?? ${fallback.startsWith("{") ? constant(ctx, fallback) : fallback})`;
}

/**
 * Sort Array by Field: Sort Array's order (`<`, stable, Descending reversing it) over each item's picked field. Enum
 * values go by their member order; a value no member has sorts first. With no field it can order, it leaves the
 * array as it is.
 */
function sortByFieldBody(ctx: CodegenContext, input: (pinId: string) => string): string {
  const field = structFieldNodePickedField(ctx.node.properties);
  const type = field ? pinTypeForVariable(field) : undefined;
  if (!field || !type || !isSortableFieldType(type)) return "";
  const target = ctx.node.pins.find((entry) => entry.id === MUTATOR_TARGET_PIN)?.type;
  const read = fieldRead(ctx, "__v", target?.kind === "array" ? target.element : undefined, field.name, type);
  const key = type.kind === "enumRef"
    ? `${constant(ctx, JSON.stringify(structFieldNodeEnumMembers(ctx.node.properties)))}.indexOf(${read})`
    : read;
  // Descending is read once, before the sort; each item's key is read once, not once per comparison.
  return `{ const __dir = ${input("descending")} === true ? -1 : 1; const __keys = new Map(); `
    + `for (const __v of __c) __keys.set(__v, ${key}); `
    + "__c.sort((x, y) => { const a = __keys.get(x), b = __keys.get(y); return (a < b ? -1 : a > b ? 1 : 0) * __dir; }); }";
}

/**
 * Find Array Item by Field: the first item whose picked field equals Value, as Find Array Item compares (vectors,
 * Rotators, Colors, Transforms and Structures by value, everything else by `===`), with its Index; -1, the item
 * type's default and false when none does, or when no field it can compare is picked.
 */
function findByFieldCodegen(ctx: CodegenContext): Record<string, string> {
  const field = structFieldNodePickedField(ctx.node.properties);
  const type = field ? pinTypeForVariable(field) : undefined;
  const itemType = outputPinType(ctx, "item");
  const missing = missingValue(ctx, itemType ?? T);
  if (!field || !type || !isComparableFieldType(type)) return { item: missing, index: "-1", found: "false" };
  const byValue = VALUE_KEY_KINDS.has(type.kind);
  if (byValue) ctx.hoist(VALUE_HELPERS);
  const fallback = fieldDefault(ctx, itemType, field.name, type);
  // A name every object inherits is read only where the item holds it itself (`ownMember`).
  const inherited = field.name in Object.prototype;
  const scan = hoistedCall(
    ctx,
    `${byValue ? "__arr_findByFieldValue" : "__arr_findByField"}${inherited ? "Own" : ""}`,
    "a, k, d, v",
    `{ if (a != null) for (let i = 0; i < a.length; i++) { const f = ${inherited ? "a[i] != null && Object.hasOwn(a[i], k) ? a[i][k] : undefined" : "a[i]?.[k]"}; if (${byValue ? "__valueEquals(f ?? d, v)" : "(f ?? d) === v || (v !== v && f !== f)"}) return [i, a[i]]; } return [-1]; }`,
    [ctx.input("array"), JSON.stringify(field.name), fallback.startsWith("{") ? constant(ctx, fallback) : fallback, ctx.input("value")],
  );
  // Item, Index and Found read by one statement share a single scan.
  const call = ctx.shared?.(scan) ?? scan;
  return {
    item: shareIfContainerType(ctx, itemType, `(${call}[0] >= 0 ? ${call}[1] : ${missing})`),
    index: `${call}[0]`,
    found: `(${call}[0] >= 0)`,
  };
}

/** Sort Array by Field and Find Array Item by Field: an Array of a Structure, by one field picked on the node. */
export const arrayByFieldNodes: NodeDefinition[] = [
  arrayMutator({
    id: SORT_ARRAY_BY_FIELD_NODE_ID,
    title: "Sort Array by Field",
    searchAliases: ["sort by", "order by", "sort structure"],
    inputs: [pin("descending", "Descending", "in", BOOL, "data", true, false)],
    body: sortByFieldBody,
  }),
  {
    id: FIND_ARRAY_ITEM_BY_FIELD_NODE_ID,
    title: "Find Array Item by Field",
    searchAliases: ["find by", "find where", "lookup by field"],
    category: "array",
    pure: true,
    pins: (properties) => [
      { ...pin("array", "Array", "in", arrayOf(T)), whenEmpty: "finds nothing" },
      pin("value", "Value", "in", structFieldNodeValueType(properties) ?? UNPICKED_VALUE, "data", true),
      pin("item", "Item", "out", T),
      pin("index", "Index", "out", INT),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: findByFieldCodegen,
  },
];
