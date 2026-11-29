import type { DelegateSignatureType } from "./project";

/** Asset header type of a Global Event. */
export const GLOBAL_EVENT_ASSET_TYPE = "GlobalEvent";

/**
 * One value a Global Event carries: an output pin of its event node and an input pin of its call
 * node, in field order. Typed like a Class signature row (`GraphClassMemberPin` without direction).
 */
export interface GlobalEventField {
  /**
   * Stable identity, as a Structure field's: the field's pin id on both nodes and its value's key, so a rename or a
   * move keeps every wire and stored default.
   */
  id: string;
  /** Unique in the event after trimming, never empty: the pin's name and the value's key. */
  name: string;
  typeId: string;
  /** Object or Class constraint, or a Structure or Enum asset guid. */
  typeClassId?: string;
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  /** Delegate fields: the delegate's input types. */
  signature?: DelegateSignatureType[];
}

/** A Global Event's document: the event's name (node titles) and its ordered fields. */
export interface GlobalEventPayload {
  name: string;
  fields: GlobalEventField[];
}

/** The field name a new field starts from, and an unnamed stored field falls back to. */
export const GLOBAL_EVENT_FIELD_NAME = "NewField";

/** A new Global Event: named after its asset, with no fields. */
export function createDefaultGlobalEventPayload(name: string): GlobalEventPayload {
  return { name: name.trim() || "Global Event", fields: [] };
}

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** `name`, else its stem (a trailing `_N` removed) with the first free `_1`, `_2`… */
function freeFieldName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  const stem = name.replace(/_\d+$/, "") || name;
  if (!taken.includes(stem)) return stem;
  let index = 1;
  while (taken.includes(`${stem}_${index}`)) index += 1;
  return `${stem}_${index}`;
}

/**
 * Field names after trimming: an empty name becomes `NewField`, and a name an earlier field holds
 * takes the first free `_1`, `_2`…, so every field keeps a distinct pin and key.
 */
export function uniqueGlobalEventFieldNames(names: readonly string[]): string[] {
  const taken: string[] = [];
  return names.map((raw) => {
    const name = raw.trim() || GLOBAL_EVENT_FIELD_NAME;
    const unique = freeFieldName(name, taken);
    taken.push(unique);
    return unique;
  });
}

function normalizeField(raw: unknown): GlobalEventField | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  // A field without its stable identity is malformed and not read, as a Structure field's.
  const id = trimmedString(row.id);
  if (!id) return null;
  const typeId = trimmedString(row.typeId);
  // An exec row is not a value a field can carry.
  if (!typeId || typeId === "exec") return null;
  const typeClassId = trimmedString(row.typeClassId);
  const keyTypeId = trimmedString(row.keyTypeId);
  const keyTypeClassId = trimmedString(row.keyTypeClassId);
  const container = row.container === "array" || row.container === "map" ? row.container : undefined;
  return {
    id,
    name: typeof row.name === "string" ? row.name : "",
    typeId,
    ...(typeClassId ? { typeClassId } : {}),
    ...(container ? { container } : {}),
    ...(container === "map" && keyTypeId ? { keyTypeId } : {}),
    ...(container === "map" && keyTypeClassId ? { keyTypeClassId } : {}),
    ...(typeId === "delegate"
      ? { signature: Array.isArray(row.signature) ? (row.signature as DelegateSignatureType[]).map((entry) => ({ ...entry })) : [] }
      : {}),
  };
}

/**
 * A stored or edited Global Event. The name falls back to `fallbackName` (the asset's), a field
 * without an id or a type (or of type exec), or repeating an earlier field's id, is dropped, and field names are made
 * unique in order.
 */
export function normalizeGlobalEventPayload(raw: unknown, fallbackName = "Global Event"): GlobalEventPayload {
  const record = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const ids = new Set<string>();
  const fields = (Array.isArray(record.fields) ? record.fields : [])
    .map(normalizeField)
    .filter((field): field is GlobalEventField => field !== null && !ids.has(field.id) && Boolean(ids.add(field.id)));
  const names = uniqueGlobalEventFieldNames(fields.map((field) => field.name));
  return {
    name: trimmedString(record.name) || fallbackName.trim() || "Global Event",
    fields: fields.map((field, index) => ({ ...field, name: names[index]! })),
  };
}
