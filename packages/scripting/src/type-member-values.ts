/**
 * Enum values by member id and Structure values keyed by field id in documents; by member and field name in compiled
 * code and the running game.
 *
 * A stored Enum value (a variable default, a placed value, a pin default, a Data or Blackboard value, a Timeline key,
 * a saved game) is the member's id (`enumMemberId`); a stored Structure value is a record keyed by field id
 * (`structFieldKey`). The editor translates both before data leaves it: codegen for compiled graphs,
 * `documentValuesForRuntime` for the raw documents Play and Export hand the runtime. The runtime keeps only names; its
 * schemas carry no member ids and give each field its name as its id, so there both rules give the name.
 *
 * A stored Data Tree Entry (`DataTreeEntryRef`) names its entry by id and by path; the game gets the entry's current path
 * alone, from `TypeSchemas.dataEntryPaths`.
 */
import {
  ENGINE_DATA_TREE_ENTRY_STRUCT_ID, currentDataTreeEntryRef, dataTreeEntryRefByPath, normalizeDataTreeEntryRef, resolveDataTreeEntryRef, structFieldKey,
} from "@haptic/core";
import { ENGINE_ENUMS } from "./engine-types";
import { structInstanceDefault } from "./type-defaults";
import type { EnumMember, StructField } from "./type-assets";
import type { PinType } from "./types";
import type { TypeSchemas } from "./type-defaults";

/**
 * A member's id: its stored `id`, else its name. Engine Enum members, the custom easing curves the engine Enums
 * accept, an Enum saved without member ids and the runtime's id-less schemas all take their name as their id.
 */
export function enumMemberId(member: Pick<EnumMember, "name"> & { id?: string }): string {
  return typeof member.id === "string" && member.id ? member.id : member.name;
}

/** Whether an Enum is the engine's: its members have no ids and keep name identity, so no value of it is translated. */
export function isEngineEnumGuid(guid: string | undefined): boolean {
  return typeof guid === "string" && (guid.startsWith("engine:") || ENGINE_ENUMS.some((entry) => entry.id === guid));
}

/** Whether a Structure is the engine's: its fields keep name identity, so no value of it is rekeyed. */
export function isEngineStructGuid(guid: string | undefined): boolean {
  return typeof guid === "string" && guid.startsWith("engine:");
}

/** The member a stored value names, by id. */
export function enumMemberById<T extends Pick<EnumMember, "name"> & { id?: string }>(
  members: readonly T[] | undefined,
  id: unknown,
): T | undefined {
  if (typeof id !== "string" || !members) return undefined;
  return members.find((member) => enumMemberId(member) === id);
}

/** A typed value slot: a variable, field, key, pin or track declaration. */
export type TypedValueSlot = {
  typeId?: string;
  typeClassId?: string;
  container?: string;
  keyTypeId?: string;
  keyTypeClassId?: string;
};

/** A Structure's fields, by guid, to look inside values typed by it. */
export type StructFieldsOf = (structGuid: string) => readonly (Pick<StructField, "name"> & { id?: string } & TypedValueSlot)[] | undefined;

/**
 * Called for each Enum value found: `enumGuid` its Enum, `mapKeys` set when it is a Map key (the keys of that Map).
 * Returns the value to store there: the same value to leave it.
 */
export type EnumValueVisitor = (value: unknown, enumGuid: string, mapKeys?: readonly unknown[]) => unknown;

export { structFieldKey } from "@haptic/core";

/**
 * How Structure values' fields are keyed as a walk reads and writes them: `"id"` (`structFieldKey`, documents and save
 * files) or `"name"` (compiled code and the running game). A walk from one to the other rewrites the keys; a key no field
 * has is dropped (`onUnknownKey` hears of it) and, with `missingField`, a field the value lacks is added.
 */
export type FieldKeys = {
  from: "id" | "name";
  to: "id" | "name";
  onUnknownKey?: (key: string, structGuid: string) => void;
  missingField?: (field: Pick<StructField, "name"> & { id?: string } & TypedValueSlot, structGuid: string) => unknown;
  /**
   * Called with each Structure record (as read, before its fields are walked); returns the record to walk and store
   * instead (a copy without a deleted field's key, say), or the same record to leave it.
   */
  visitRecord?: (record: Record<string, unknown>, structGuid: string) => Record<string, unknown>;
  /** With rekeying: a field whose stored value it no longer takes (`valueFitsSlot`, after a retype) holds this instead. */
  misfitField?: (field: Pick<StructField, "name"> & { id?: string } & TypedValueSlot, structGuid: string) => unknown;
};

/**
 * Whether a stored value can be the value of a slot of its type: the fit rule for Class variable values and Structure
 * fields alike (single values by kind; a container only by shape). `null` always fits.
 */
export function valueFitsSlot(slot: Pick<TypedValueSlot, "typeId" | "container">, value: unknown): boolean {
  if (value === null) return true;
  if (slot.container === "array") return Array.isArray(value);
  if (slot.container === "map") return Array.isArray(value) || (typeof value === "object" && value !== null);
  switch (slot.typeId) {
    case "float": return typeof value === "number" && Number.isFinite(value);
    case "int": return typeof value === "number" && Number.isInteger(value);
    case "bool": return typeof value === "boolean";
    case "string": case "text": case "name": case "enum": return typeof value === "string";
    case "vec2": case "vec3": case "vec4": case "color": case "rotator": case "struct":
      return Array.isArray(value) || (typeof value === "object" && value !== null);
    default: return true;
  }
}

/** Documents: Structure values keyed by field id, read and written as they are. */
export const DOCUMENT_FIELD_KEYS: FieldKeys = { from: "id", to: "id" };

function fieldKey(field: Pick<StructField, "name"> & { id?: string }, keying: "id" | "name"): string {
  return keying === "id" ? structFieldKey(field) : field.name;
}

const MAX_DEPTH = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/** The value slot of a pin type, or null for a type that holds no Enum or Structure. */
export function typedValueSlotOfPinType(type: PinType | undefined): TypedValueSlot | null {
  if (!type) return null;
  const single = (spec: PinType): { typeId: string; typeClassId: string } | null =>
    spec.kind === "enumRef" ? { typeId: "enum", typeClassId: spec.guid }
      : spec.kind === "structRef" ? { typeId: "struct", typeClassId: spec.guid } : null;
  if (type.kind === "array") {
    const element = single(type.element);
    return element ? { ...element, container: "array" } : null;
  }
  if (type.kind === "map") {
    const value = single(type.value);
    const key = single(type.key);
    if (!value && !key) return null;
    return { ...(value ?? { typeId: type.value.kind }), container: "map", ...(key ? { keyTypeId: key.typeId, keyTypeClassId: key.typeClassId } : {}) };
  }
  return single(type);
}

/** Whether a value of `slot` can hold an Enum value or a Structure record at any depth. */
export function slotHoldsTypedValues(slot: TypedValueSlot): boolean {
  return slot.typeId === "enum" || slot.typeId === "struct" || slot.keyTypeId === "enum" || slot.keyTypeId === "struct";
}

function mapValue(
  typeId: string | undefined,
  typeClassId: string | undefined,
  stored: unknown,
  fieldsOf: StructFieldsOf,
  visit: EnumValueVisitor,
  keys: FieldKeys,
  seen: ReadonlySet<string>,
): unknown {
  if (stored === undefined || stored === null) return stored;
  if (typeId === "enum") return typeClassId ? visit(stored, typeClassId) : stored;
  if (typeId !== "struct" || !typeClassId || !isRecord(stored) || seen.has(typeClassId) || seen.size > MAX_DEPTH) return stored;
  // `visitRecord` may replace the record before its fields are walked.
  const value = keys.visitRecord?.(stored, typeClassId) ?? stored;
  const fields = fieldsOf(typeClassId);
  if (!fields) return value;
  const inner = new Set(seen).add(typeClassId);
  // Engine Structures keep name keys in every form: never rekeyed, completed or trimmed.
  if ((keys.from === keys.to && !keys.missingField) || isEngineStructGuid(typeClassId)) {
    let next = value;
    for (const field of fields) {
      const key = fieldKey(field, keys.from);
      if (!key || !Object.hasOwn(value, key)) continue;
      const child = mapTypedValuesInSlot(field, value[key], fieldsOf, visit, keys, inner);
      if (child !== value[key]) {
        if (next === value) next = { ...value };
        setOwn(next, key, child);
      }
    }
    return next;
  }
  // Rekeying: the record holds the Structure's fields under the keys `keys.to` gives them, in field order.
  const next: Record<string, unknown> = {};
  let same = value === stored;
  const read = new Set<string>();
  for (const field of fields) {
    const from = fieldKey(field, keys.from);
    const to = fieldKey(field, keys.to);
    if (!from || !to) continue;
    if (!Object.hasOwn(value, from)) {
      if (keys.missingField) {
        setOwn(next, to, keys.missingField(field, typeClassId));
        same = false;
      }
      continue;
    }
    read.add(from);
    if (keys.misfitField && !valueFitsSlot(field, value[from])) {
      setOwn(next, to, keys.misfitField(field, typeClassId));
      same = false;
      continue;
    }
    const child = mapTypedValuesInSlot(field, value[from], fieldsOf, visit, keys, inner);
    if (child !== value[from] || from !== to) same = false;
    setOwn(next, to, child);
  }
  for (const key of Object.keys(value)) {
    if (read.has(key)) continue;
    same = false;
    keys.onUnknownKey?.(key, typeClassId);
  }
  return same ? stored : next;
}

/**
 * Every Enum value a value stored in `slot` holds (single, Array or Map, through Structures at any depth), replaced
 * by what `visit` returns, with each Structure record's fields keyed as `keys` says (documents: by field id, as they
 * are). Copy on write: the result is `value` itself unless something inside it was replaced. Map values are
 * `{ key, value }` entries.
 */
export function mapTypedValuesInSlot(
  slot: TypedValueSlot,
  value: unknown,
  fieldsOf: StructFieldsOf,
  visit: EnumValueVisitor,
  keys: FieldKeys = DOCUMENT_FIELD_KEYS,
  seen: ReadonlySet<string> = new Set(),
): unknown {
  if (value === undefined || value === null) return value;
  if (slot.container !== "map" && slot.container !== "array") {
    return mapValue(slot.typeId, slot.typeClassId, value, fieldsOf, visit, keys, seen);
  }
  if (!Array.isArray(value)) return value;
  const mapKeys = slot.container === "map" ? value.map((entry) => isRecord(entry) ? entry.key : undefined) : [];
  let next: unknown[] = value;
  value.forEach((entry, index) => {
    let child: unknown;
    if (slot.container === "array") {
      child = mapValue(slot.typeId, slot.typeClassId, entry, fieldsOf, visit, keys, seen);
    } else {
      if (!isRecord(entry)) return;
      const entryValue = mapValue(slot.typeId, slot.typeClassId, entry.value, fieldsOf, visit, keys, seen);
      const key = slot.keyTypeId === "enum" && slot.keyTypeClassId && entry.key !== undefined && entry.key !== null
        ? visit(entry.key, slot.keyTypeClassId, mapKeys)
        : mapValue(slot.keyTypeId, slot.keyTypeClassId, entry.key, fieldsOf, visit, keys, seen);
      child = entryValue === entry.value && key === entry.key ? entry : { ...entry, key, value: entryValue };
    }
    if (child === entry) return;
    if (next === value) next = [...value];
    next[index] = child;
  });
  return next;
}

/**
 * `schemas` as the game has them: every field's id is its name and Enum members have no ids (`dataTypeSchemas(…,
 * { runtime })`), so helpers keyed by `structFieldKey` and `enumMemberId` read and build values by name.
 */
export function schemasKeyedByName<T extends Pick<TypeSchemas, "structs"> & { enums?: TypeSchemas["enums"]; dataDefinitions?: TypeSchemas["dataDefinitions"] }>(schemas: T): T {
  const byName = (entries: TypeSchemas["structs"]) => Object.fromEntries(Object.entries(entries).map(([guid, schema]) =>
    [guid, { ...schema, fields: schema.fields.map((field) => ({ ...field, id: field.name })) }]));
  return {
    ...schemas,
    structs: byName(schemas.structs),
    ...(schemas.dataDefinitions ? { dataDefinitions: byName(schemas.dataDefinitions) } : {}),
    ...(schemas.enums ? { enums: Object.fromEntries(Object.entries(schemas.enums).map(([guid, schema]) =>
      [guid, { ...schema, members: schema.members.map(({ name, value }) => ({ name, value })) }])) } : {}),
  };
}

/** `fieldsOf` over a set of schemas. */
export function schemaFieldsOf(schemas: Pick<TypeSchemas, "structs"> | undefined): StructFieldsOf {
  return (guid) => schemas?.structs[guid]?.fields;
}

/** The game's form of a value: Structure records keyed by field name. Fields the record lacks stay absent. */
export const RUNTIME_FIELD_KEYS: FieldKeys = { from: "id", to: "name" };
/**
 * A value the game wrote, as saved games store it: Structure records keyed by field id. Documents take
 * `documentFromRuntimeFieldKeys`.
 */
export const DOCUMENT_FROM_RUNTIME_FIELD_KEYS: FieldKeys = { from: "name", to: "id" };

/**
 * A stored Enum value as the game reads it: the name of the member whose id it is. An engine Enum's value is its name
 * already. A value naming no member of a known project Enum (its member was deleted) is the Enum's first member, the
 * default; a value of an Enum the schemas lack, or that is no string, is left as it is.
 */
export function enumValueForRuntime(value: unknown, enumGuid: string, enums: TypeSchemas["enums"]): unknown {
  if (typeof value !== "string" || isEngineEnumGuid(enumGuid)) return value;
  const members = enums[enumGuid]?.members;
  if (!members) return value;
  const member = enumMemberById(members, value);
  if (member) return member.name;
  return members.find((entry) => entry.name.trim())?.name ?? value;
}

/**
 * A runtime Enum value (a member name) as documents store it: the member's id. A name no member has is left as it
 * is, so it reads as a dangling value.
 */
export function enumValueForDocument(value: unknown, enumGuid: string, enums: TypeSchemas["enums"]): unknown {
  if (typeof value !== "string" || isEngineEnumGuid(enumGuid)) return value;
  const member = enums[enumGuid]?.members.find((entry) => entry.name === value);
  return member ? enumMemberId(member) : value;
}

/**
 * A value stored in `slot` as the game reads it: every Enum value a member name (`enumValueForRuntime`), every
 * Structure record keyed by field name. A key no field has (a deleted field's) is left out: the game ignores it.
 */
export function slotValueForRuntime(slot: TypedValueSlot, value: unknown, schemas: ValueSchemas): unknown {
  if (!slotHoldsTypedValues(slot)) return value;
  return mapTypedValuesInSlot(slot, value, schemaFieldsOf(schemas), (entry, guid) => enumValueForRuntime(entry, guid, schemas.enums), runtimeFieldKeys(schemas));
}

/** Per set of Structures, whether each one's values can hold a Data Tree Entry. */
const entryHolders = new WeakMap<object, Map<string, boolean>>();

/** Whether a value of `slot` can hold a Data Tree Entry at any depth, by its type alone: most values need no look inside. */
function slotHoldsDataTreeEntries(slot: TypedValueSlot, structs: TypeSchemas["structs"]): boolean {
  let known = entryHolders.get(structs);
  if (!known) entryHolders.set(structs, known = new Map());
  const reached = new Set<string>();
  const holds = (typed: TypedValueSlot): boolean => [[typed.typeId, typed.typeClassId], [typed.keyTypeId, typed.keyTypeClassId]].some(([type, guid]) => {
    if (type !== "struct" || !guid) return false;
    if (guid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) return true;
    const verdict = known.get(guid);
    if (verdict !== undefined) return verdict;
    if (reached.has(guid)) return false;
    reached.add(guid);
    const found = structs[guid]?.fields.some(holds) ?? false;
    if (found) known.set(guid, true);
    return found;
  });
  const found = holds(slot);
  // Only a whole search that found nothing rules out every Structure it reached.
  if (!found) for (const guid of reached) known.set(guid, false);
  return found;
}

/** What translating stored values reads: Enums, Structures and where Data Tree entries are now. */
type ValueSchemas = Pick<TypeSchemas, "enums" | "structs" | "dataEntryPaths">;

/** A `visitRecord` that replaces each Data Tree Entry record. */
function dataTreeEntryRecords(next: (record: Record<string, unknown>) => Record<string, unknown>): NonNullable<FieldKeys["visitRecord"]> {
  return (record, structGuid) => {
    if (structGuid !== ENGINE_DATA_TREE_ENTRY_STRUCT_ID) return record;
    const mapped = next(record);
    const keys = Object.keys(mapped);
    return keys.length === Object.keys(record).length && keys.every((key) => record[key] === mapped[key]) ? record : mapped;
  };
}

/**
 * `RUNTIME_FIELD_KEYS`, a Data Tree Entry holds its entry's current path and no id, and a field whose stored value its
 * retyped field no longer takes holds the field's default as the game reads it. `onDataTreeEntry` hears the path of each
 * Data Tree Entry met: all that the result takes from `dataEntryPaths`.
 */
export function runtimeFieldKeys(schemas: ValueSchemas, onDataTreeEntry?: (path: string) => void): FieldKeys {
  return {
    ...RUNTIME_FIELD_KEYS,
    visitRecord: dataTreeEntryRecords((record) => {
      const { path } = resolveDataTreeEntryRef(record, schemas.dataEntryPaths);
      onDataTreeEntry?.(path);
      return { Tree: normalizeDataTreeEntryRef(record).Tree, Entry: path };
    }),
    misfitField: (field, structGuid) => {
      const declared = schemas.structs[structGuid]?.fields.find((entry) => structFieldKey(entry) === structFieldKey(field));
      if (!declared) return null;
      const stored = structInstanceDefault([declared], schemas as TypeSchemas, new Set([structGuid]))[structFieldKey(declared)];
      return mapTypedValuesInSlot(declared, stored, schemaFieldsOf(schemas), (entry, guid) => enumValueForRuntime(entry, guid, schemas.enums), runtimeFieldKeys(schemas, onDataTreeEntry));
    },
  };
}

/**
 * `DOCUMENT_FROM_RUNTIME_FIELD_KEYS`, and a Data Tree Entry takes the id of the entry its path names now, or none: an id
 * from anywhere else could name another entry.
 */
export function documentFromRuntimeFieldKeys(schemas: Pick<TypeSchemas, "dataEntryPaths">): FieldKeys {
  return {
    ...DOCUMENT_FROM_RUNTIME_FIELD_KEYS,
    visitRecord: dataTreeEntryRecords((record) => {
      const { Tree, Entry } = normalizeDataTreeEntryRef(record);
      return dataTreeEntryRefByPath(Tree, Entry, schemas.dataEntryPaths);
    }),
  };
}

/**
 * A stored value of `slot` with every Data Tree Entry in it as an edit writes it now (`currentDataTreeEntryRef`): two
 * values naming one entry by its old and its new path are the same value in this form. Otherwise `value` itself.
 */
export function currentDataEntriesIn(slot: TypedValueSlot, value: unknown, schemas: Pick<TypeSchemas, "structs" | "dataEntryPaths">): unknown {
  if (!schemas.dataEntryPaths || !slotHoldsDataTreeEntries(slot, schemas.structs)) return value;
  return mapTypedValuesInSlot(slot, value, schemaFieldsOf(schemas), (entry) => entry, {
    ...DOCUMENT_FIELD_KEYS, visitRecord: dataTreeEntryRecords((record) => currentDataTreeEntryRef(record, schemas.dataEntryPaths)),
  });
}

/** A problem with a stored Structure value: a key no field has (a deleted field's), or a value its retyped field no longer takes. */
export type StructValueProblem =
  | { kind: "missingField"; structGuid: string; key: string }
  | { kind: "typeMismatch"; structGuid: string; field: string; value: unknown };

/** Every problem in the Structure records a value of `slot` holds, at any depth (engine Structures are never checked). */
export function structValueProblemsIn(slot: TypedValueSlot, value: unknown, schemas: Pick<TypeSchemas, "structs">): StructValueProblem[] {
  if (!slotHoldsTypedValues(slot)) return [];
  const problems: StructValueProblem[] = [];
  const fieldsOf = schemaFieldsOf(schemas);
  mapTypedValuesInSlot(slot, value, fieldsOf, (entry) => entry, {
    ...DOCUMENT_FIELD_KEYS,
    visitRecord: (record, structGuid) => {
      const fields = fieldsOf(structGuid);
      if (!fields || isEngineStructGuid(structGuid)) return record;
      for (const key of Object.keys(record)) {
        const field = fields.find((entry) => structFieldKey(entry) === key);
        if (!field) problems.push({ kind: "missingField", structGuid, key });
        else if (!valueFitsSlot(field, record[key])) problems.push({ kind: "typeMismatch", structGuid, field: field.name, value: record[key] });
      }
      return record;
    },
  });
  return problems;
}

/** A runtime value of `slot` as documents store it: Enum values by member id (`enumValueForDocument`), records by field id. */
export function slotValueForDocument(slot: TypedValueSlot, value: unknown, schemas: ValueSchemas): unknown {
  if (!slotHoldsTypedValues(slot)) return value;
  return mapTypedValuesInSlot(slot, value, schemaFieldsOf(schemas), (entry, guid) => enumValueForDocument(entry, guid, schemas.enums), documentFromRuntimeFieldKeys(schemas));
}

/** The first stored Enum value in a value of `slot` that names a member its project Enum no longer has, at any depth. */
export function missingEnumMemberIn(
  slot: TypedValueSlot,
  value: unknown,
  schemas: Pick<TypeSchemas, "enums" | "structs">,
): { enumGuid: string; value: string } | null {
  if (!slotHoldsTypedValues(slot)) return null;
  let missing: { enumGuid: string; value: string } | null = null;
  mapTypedValuesInSlot(slot, value, schemaFieldsOf(schemas), (entry, guid) => {
    if (!missing && typeof entry === "string" && entry !== "" && !isEngineEnumGuid(guid)) {
      const members = schemas.enums[guid]?.members;
      if (members && !enumMemberById(members, entry)) missing = { enumGuid: guid, value: entry };
    }
    return entry;
  });
  return missing;
}

/** A Data Tree Entry whose tree has it neither by id nor by path: the tree's name and the stored path. */
export type MissingDataEntry = { treeGuid: string; treeName: string; path: string };

/** The missing entry a Data Tree Entry record names, or null: none is chosen, it is found, or its tree is not known. */
export function missingDataEntryOf(record: unknown, schemas: Pick<TypeSchemas, "dataEntryPaths">): MissingDataEntry | null {
  const resolved = resolveDataTreeEntryRef(record, schemas.dataEntryPaths);
  if (resolved.status !== "missing") return null;
  const treeGuid = normalizeDataTreeEntryRef(record).Tree;
  return { treeGuid, treeName: schemas.dataEntryPaths![treeGuid]!.name, path: resolved.path };
}

/** The first Data Tree Entry in a value of `slot` whose entry is missing (`missingDataEntryOf`), at any depth. */
export function missingDataEntryIn(
  slot: TypedValueSlot,
  value: unknown,
  schemas: Pick<TypeSchemas, "structs" | "dataEntryPaths">,
): MissingDataEntry | null {
  if (!schemas.dataEntryPaths || !slotHoldsDataTreeEntries(slot, schemas.structs)) return null;
  let missing: MissingDataEntry | null = null;
  mapTypedValuesInSlot(slot, value, schemaFieldsOf(schemas), (entry) => entry, {
    ...DOCUMENT_FIELD_KEYS,
    visitRecord: (record, structGuid) => {
      if (!missing && structGuid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) missing = missingDataEntryOf(record, schemas);
      return record;
    },
  });
  return missing;
}
