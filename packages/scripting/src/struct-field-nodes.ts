/**
 * Array nodes that work on one field of the Structure their Array holds (Sort Array by Field, Find Array Item by
 * Field). The node keeps the picked field by id (`fieldId`, `structFieldKey`: an engine Structure's field by name),
 * and, while the Array wired in holds a Structure, that Structure (`structGuid`), a copy of its current `fields` and,
 * for an Enum field, its member names in order (`enumMembers`), which the editor derives from the wire on every
 * hydrate and before every compile and never stores. A renamed field keeps its id; a deleted one leaves an id no field has, which validation reports.
 */
import { structFieldKey } from "@haptic/core";
import { pinTypeForVariable } from "./member-pin-type";
import type { StructField } from "./type-assets";
import type { PinType } from "./types";

export const SORT_ARRAY_BY_FIELD_NODE_ID = "array.sortByField";
export const FIND_ARRAY_ITEM_BY_FIELD_NODE_ID = "array.findByField";

/** The nodes that pick a field of the Structure their Array holds. */
export const STRUCT_FIELD_NODE_IDS: ReadonlySet<string> = new Set([SORT_ARRAY_BY_FIELD_NODE_ID, FIND_ARRAY_ITEM_BY_FIELD_NODE_ID]);

/** The pin that takes the Array: Sort changes the variable wired to its Target Array; Find reads its Array. */
export function structFieldNodeArrayPinId(typeId: string): string {
  return typeId === SORT_ARRAY_BY_FIELD_NODE_ID ? "target" : "array";
}

/** A field as the node keeps it: its key (`structFieldKey`), its name and its type. */
export type StructFieldNodeField = Pick<StructField, "name" | "typeId" | "typeClassId" | "container" | "keyTypeId" | "keyTypeClassId"> & { key: string };

/** The fields of the Structure the node's Array holds, as it last read them. */
export function structFieldNodeFields(properties: Record<string, unknown>): StructFieldNodeField[] {
  if (!Array.isArray(properties.fields)) return [];
  return properties.fields.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const field = row as Partial<StructField>;
    if (typeof field.name !== "string" || !field.name) return [];
    return [{
      key: structFieldKey({ id: field.id, name: field.name }),
      name: field.name,
      typeId: typeof field.typeId === "string" ? field.typeId : "float",
      ...(typeof field.typeClassId === "string" && field.typeClassId.trim() ? { typeClassId: field.typeClassId.trim() } : {}),
      ...(field.container ? { container: field.container } : {}),
      ...(field.keyTypeId ? { keyTypeId: field.keyTypeId } : {}),
      ...(field.keyTypeClassId ? { keyTypeClassId: field.keyTypeClassId } : {}),
    }];
  });
}

/** The picked field's stored id, or "" when none is picked. */
export function structFieldNodeFieldId(properties: Record<string, unknown>): string {
  return typeof properties.fieldId === "string" ? properties.fieldId.trim() : "";
}

/** The Structure the node's Array holds, or "" while it holds none (or nothing is wired). */
export function structFieldNodeStructGuid(properties: Record<string, unknown>): string {
  return typeof properties.structGuid === "string" ? properties.structGuid.trim() : "";
}

/** The picked field, when the node's Structure still has it. */
export function structFieldNodePickedField(properties: Record<string, unknown>): StructFieldNodeField | undefined {
  const id = structFieldNodeFieldId(properties);
  return id ? structFieldNodeFields(properties).find((field) => field.key === id) : undefined;
}

/** The picked field's pin type (Find's Value), or undefined while no field of the node's Structure is picked. */
export function structFieldNodeValueType(properties: Record<string, unknown>): PinType | undefined {
  const field = structFieldNodePickedField(properties);
  return field ? pinTypeForVariable(field) : undefined;
}

/** An Enum field's member names in member order, which Sort orders its values by. */
export function structFieldNodeEnumMembers(properties: Record<string, unknown>): string[] {
  return Array.isArray(properties.enumMembers)
    ? properties.enumMembers.filter((name): name is string => typeof name === "string")
    : [];
}

/**
 * Field types Sort Array by Field orders, as Sort Array orders items: numbers, text, Booleans (false first), Tags (by
 * id) and Enums, which go by member order.
 */
const SORTABLE_FIELD_KINDS: ReadonlySet<PinType["kind"]> = new Set(["int", "float", "string", "bool", "enumRef", "tag"]);

export function isSortableFieldType(type: PinType): boolean {
  return SORTABLE_FIELD_KINDS.has(type.kind);
}

/**
 * Field types Find Array Item by Field compares, as Find Array Item and the Equal nodes do: every single value (vectors,
 * Rotators, Colors, Transforms and Structures by value, object, Class and asset references by identity). An Array or
 * a Map field is no single value to equal.
 */
export function isComparableFieldType(type: PinType): boolean {
  return type.kind !== "array" && type.kind !== "map" && type.kind !== "delegate" && type.kind !== "exec";
}
