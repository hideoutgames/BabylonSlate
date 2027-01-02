/**
 * Saved games store Enum values by member id and Structure values keyed by field id, as documents do, so a save made
 * before a member or field rename loads after it. The running game keeps names: a save translates names to ids, a load
 * ids to names. A loaded value whose Enum member is gone is not restored: the caller uses the default and reports it. A
 * loaded Structure value keeps loading when its Structure changed: a field that is gone is left out (and reported), a
 * field added since the save takes its default, and a field whose retyped type no longer takes the saved value
 * (`valueFitsSlot`, the Class variable fit rule) takes its default (and is reported).
 *
 * `schemas` are `RuntimeDataCatalog.savedValueSchemas()`: project Enum members and Structure fields with their ids, plus
 * the game's own (`game`, keyed by name) for the defaults of added fields. Values are walked as `mapTypedValuesInSlot`
 * walks them, plus a saved actor variable's encoded Map (`{ $saveReference: "map", entries }`).
 */
import type { SaveGameField } from "@haptic/core";
import {
  DOCUMENT_FROM_RUNTIME_FIELD_KEYS,
  enumMemberById,
  enumMemberId,
  isEngineEnumGuid,
  mapTypedValuesInSlot,
  schemaFieldsOf,
  slotHoldsTypedValues,
  structInstanceDefault,
  type EnumValueVisitor,
  type FieldKeys,
  type TypedValueSlot,
  type TypeSchemas,
} from "@haptic/scripting";

/** A Save Game field's value type as a typed slot. */
export function saveFieldSlot(field: SaveGameField): TypedValueSlot {
  return {
    typeId: field.type, typeClassId: field.enumId ?? field.structId, container: field.container,
    keyTypeId: field.keyType, keyTypeClassId: field.keyEnumId ?? field.keyStructId,
  };
}

/** The schemas saves translate with: ids (`enums`, `structs`) and the game's names (`game`). */
export type SavedValueSchemas = Pick<TypeSchemas, "enums" | "structs"> & { game?: TypeSchemas };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function walk(slot: TypedValueSlot, value: unknown, schemas: SavedValueSchemas, visit: EnumValueVisitor, keys: FieldKeys): unknown {
  const fieldsOf = schemaFieldsOf(schemas);
  // A saved actor variable's Map: `[key, value]` pairs.
  if (slot.container === "map" && isRecord(value) && value.$saveReference === "map" && Array.isArray(value.entries)) {
    const pairs: unknown[] = value.entries;
    const mapKeys = pairs.map((pair) => Array.isArray(pair) ? pair[0] : undefined);
    const entries = pairs.map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2) return pair;
      const key = slot.keyTypeId === "enum" && slot.keyTypeClassId ? visit(pair[0], slot.keyTypeClassId, mapKeys)
        : mapTypedValuesInSlot({ typeId: slot.keyTypeId, typeClassId: slot.keyTypeClassId }, pair[0], fieldsOf, visit, keys);
      const entry = mapTypedValuesInSlot({ typeId: slot.typeId, typeClassId: slot.typeClassId }, pair[1], fieldsOf, visit, keys);
      return key === pair[0] && entry === pair[1] ? pair : [key, entry];
    });
    return entries.every((pair, index) => pair === pairs[index]) ? value : { ...value, entries };
  }
  return mapTypedValuesInSlot(slot, value, fieldsOf, visit, keys);
}

/** A saved value of `slot` with each Enum value (a member name in the game) as its member id and records keyed by field id. */
export function typedValuesToSaved(slot: TypedValueSlot, value: unknown, schemas: SavedValueSchemas): unknown {
  if (!slotHoldsTypedValues(slot)) return value;
  return walk(slot, value, schemas, (entry, guid) => {
    if (typeof entry !== "string" || isEngineEnumGuid(guid)) return entry;
    const member = schemas.enums[guid]?.members.find((candidate) => candidate.name === entry);
    return member ? enumMemberId(member) : entry;
  }, DOCUMENT_FROM_RUNTIME_FIELD_KEYS);
}

/** The game's default for a Structure field the saved value lacks, by the field's name. */
function addedFieldDefault(game: TypeSchemas | undefined, structGuid: string, name: string): unknown {
  const field = game?.structs[structGuid]?.fields.find((candidate) => candidate.name === name);
  return field ? structInstanceDefault([field], game, new Set([structGuid]))[name] : null;
}

/**
 * A saved value of `slot` as the game reads it, each Enum value (a member id) as its member's name and each record keyed
 * by field name; `missing` is the first value whose member is gone, so the caller restores the default instead;
 * `droppedFields` names each saved Structure field the Structure no longer has (its value is left out), `misfitFields`
 * each whose retyped field no longer takes the saved value (it takes the field's default).
 */
export function typedValuesFromSaved(slot: TypedValueSlot, value: unknown, schemas: SavedValueSchemas): { value: unknown; missing: string | null; droppedFields: string[]; misfitFields: string[] } {
  if (!slotHoldsTypedValues(slot)) return { value, missing: null, droppedFields: [], misfitFields: [] };
  let missing: string | null = null;
  const droppedFields: string[] = [];
  const misfitFields: string[] = [];
  const next = walk(slot, value, schemas, (entry, guid) => {
    if (typeof entry !== "string" || isEngineEnumGuid(guid)) return entry;
    const members = schemas.enums[guid]?.members;
    if (!members) return entry;
    const member = enumMemberById(members, entry);
    if (member) return member.name;
    missing ??= entry;
    return entry;
  }, {
    from: "id", to: "name",
    onUnknownKey: (key, structGuid) => droppedFields.push(`${schemas.structs[structGuid]?.name ?? structGuid}.${key}`),
    missingField: (field, structGuid) => addedFieldDefault(schemas.game, structGuid, field.name),
    misfitField: (field, structGuid) => {
      misfitFields.push(`${schemas.structs[structGuid]?.name ?? structGuid}.${field.name}`);
      return addedFieldDefault(schemas.game, structGuid, field.name);
    },
  });
  return { value: next, missing, droppedFields, misfitFields };
}

type StructSchemas = TypeSchemas["structs"];

/** Whether a Structure has a Map field at any depth. */
function structureHoldsMap(guid: string | undefined, structs: StructSchemas, visited = new Set<string>()): boolean {
  if (!guid || visited.has(guid)) return false;
  visited.add(guid);
  return (structs[guid]?.fields ?? []).some((field) => field.container === "map" ||
    (field.typeId === "struct" && structureHoldsMap(field.typeClassId, structs, visited)));
}

function structureForGame(typeId: string | undefined, guid: string | undefined, value: unknown, structs: StructSchemas): unknown {
  if (typeId !== "struct" || !isRecord(value) || !structureHoldsMap(guid, structs)) return value;
  const next = { ...value };
  for (const field of structs[guid!]!.fields) {
    if (!Object.hasOwn(value, field.name)) continue;
    const inner = structureMapsForGame(field, value[field.name], structs);
    next[field.name] = field.container === "map" && Array.isArray(inner)
      ? new Map(inner.map((entry: { key: unknown; value: unknown }) => [entry.key, entry.value])) : inner;
  }
  return next;
}

/**
 * A Save Data value of `slot` with every Map field of the Structures in it, at any depth, as the Map graphs and Code
 * read; Save Data holds those as `{ key, value }` entries. The slot's own container keeps its stored form. `structs` are
 * the game's Structures (`SavedValueSchemas.game`).
 */
export function structureMapsForGame(slot: TypedValueSlot, value: unknown, structs: StructSchemas): unknown {
  if (slot.container !== "array" && slot.container !== "map") return structureForGame(slot.typeId, slot.typeClassId, value, structs);
  if (!Array.isArray(value)) return value;
  if (slot.container === "array") return value.map((entry) => structureForGame(slot.typeId, slot.typeClassId, entry, structs));
  return value.map((entry) => isRecord(entry) ? {
    ...entry, key: structureForGame(slot.keyTypeId, slot.keyTypeClassId, entry.key, structs),
    value: structureForGame(slot.typeId, slot.typeClassId, entry.value, structs),
  } : entry);
}

/**
 * A loaded variable value of `slot`, its Structures keyed by field name, with each reference as null that is not of the
 * Class its place names: in an array, in the values of a Map and in the fields of Structures, at any depth. `is` tells
 * whether a saved reference is of a Class. The same object when none is. (A Map's keys are text or numbers in a save.)
 */
export function withoutOtherClasses<T>(slot: TypedValueSlot, value: T, structs: StructSchemas, is: (reference: Record<string, unknown>, classId: string) => boolean): T {
  const one = (type: Pick<TypedValueSlot, "typeId" | "typeClassId">, entry: unknown): unknown => {
    if (!isRecord(entry) || !type.typeClassId) return entry;
    if (type.typeId === "object") return !("$saveReference" in entry) || is(entry, type.typeClassId) ? entry : null;
    if (type.typeId !== "struct") return entry;
    let next: Record<string, unknown> | null = null;
    for (const field of structs[type.typeClassId]?.fields ?? []) {
      if (!Object.hasOwn(entry, field.name)) continue;
      const kept = withoutOtherClasses(field, entry[field.name], structs, is);
      if (kept !== entry[field.name]) (next ??= { ...entry })[field.name] = kept;
    }
    return next ?? entry;
  };
  const many = (entries: readonly unknown[], of: (entry: unknown) => unknown): readonly unknown[] => {
    const next = entries.map(of);
    return next.some((entry, index) => entry !== entries[index]) ? next : entries;
  };
  if (slot.container === "array") return (Array.isArray(value) ? many(value, (entry) => one(slot, entry)) : value) as T;
  if (slot.container !== "map") return one(slot, value) as T;
  if (!isRecord(value) || !Array.isArray(value.entries)) return value;
  const entries = many(value.entries, (pair) => {
    if (!Array.isArray(pair)) return pair;
    const kept = one(slot, pair[1]);
    return kept === pair[1] ? pair : [pair[0], kept];
  });
  return entries === value.entries ? value : { ...value, entries };
}
