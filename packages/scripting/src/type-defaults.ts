import { defaultJsValue } from "./pin-defaults";
import type { PinType } from "./types";
import { pinTypeForMember, pinTypeForVariable } from "./member-pin-type";
import { ENGINE_ENUMS, ENGINE_STRUCTS, rangeKindForStruct } from "./engine-types";
import { ENGINE_DATA_TREE_ENTRY_STRUCT_ID, currentDataTreeEntryRef, normalizeRange, setOwnValue, type DataEntryPaths } from "@haptic/core";
import type { EnumMember, StructField } from "./type-assets";
import { enumMemberId, structFieldKey } from "./type-member-values";
import type { DataFieldSnapshot } from "@haptic/core";
import { defaultFieldSnapshot, projectStoredDataDefault } from "./data-default-projection";

export type EnumSchema = {
  name: string;
  members: EnumMember[];
};

export type StructSchema = {
  name: string;
  fields: StructField[];
};

export type TypeSchemas = {
  enums: Readonly<Record<string, EnumSchema>>;
  structs: Readonly<Record<string, StructSchema>>;
  /** Authoritative Data Definition identities, also projected into structs for pins. */
  dataDefinitions?: Readonly<Record<string, StructSchema>>;
  /** Where the project's Data Trees have their entries now: a Data Tree Entry value is read by its entry's id through it. */
  dataEntryPaths?: DataEntryPaths;
};

export function mergeEngineTypeSchemas(
  project?: Partial<TypeSchemas>,
): TypeSchemas {
  const enums: Record<string, EnumSchema> = { ...(project?.enums ?? {}) };
  const structs: Record<string, StructSchema> = { ...(project?.structs ?? {}), ...(project?.dataDefinitions ?? {}) };
  for (const entry of ENGINE_ENUMS) {
    enums[entry.id] = { name: entry.name, members: entry.members };
  }
  for (const entry of ENGINE_STRUCTS) {
    structs[entry.id] = { name: entry.name, fields: entry.fields };
  }
  return { enums, structs, ...(project?.dataDefinitions ? { dataDefinitions: project.dataDefinitions } : {}),
    ...(project?.dataEntryPaths ? { dataEntryPaths: project.dataEntryPaths } : {}) };
}

export function knownGuidsFromSchemas(schemas: TypeSchemas): Set<string> {
  return new Set([...Object.keys(schemas.enums), ...Object.keys(schemas.structs)]);
}

/**
 * The first member of an enum, project or engine, as a value: its id (`enumMemberId`; the name for an engine enum
 * and in the runtime's id-less schemas). An enum value is never empty: an unset or empty value stands for this
 * member. "" only when the enum is unknown or has no members.
 */
export function firstEnumMember(
  guid: string | undefined,
  enums?: TypeSchemas["enums"],
): string {
  if (!guid) return "";
  const schema = enums?.[guid] ?? ENGINE_ENUMS.find((entry) => entry.id === guid);
  const first = schema?.members.find((member) => member.name.trim());
  return first ? enumMemberId(first) : "";
}

/** An enum value, or the enum's first member when it is unset or empty. */
export function enumValueOrFirstMember(
  value: unknown,
  guid: string | undefined,
  enums?: TypeSchemas["enums"],
): unknown {
  if (value !== undefined && value !== null && value !== "") return value;
  return firstEnumMember(guid, enums) || value;
}

export function defaultValueForPinType(
  type: PinType,
  schemas?: TypeSchemas,
): unknown {
  if (type.kind === "enumRef") {
    return firstEnumMember(type.guid, schemas?.enums) || defaultJsValue(type);
  }
  if (type.kind === "structRef") {
    if (type.guid === "engine:TagContainer") return { Tags: [] };
    const schema = type.guid ? schemas?.structs[type.guid] : undefined;
    if (!schema) return defaultJsValue(type);
    return structInstanceDefault(schema.fields, schemas, new Set([type.guid]));
  }
  return defaultJsValue(type);
}

export function defaultValueForMember(
  typeId: string | undefined,
  typeClassId?: string,
  schemas?: TypeSchemas,
): unknown {
  return defaultValueForPinType(pinTypeForMember(typeId, typeClassId), schemas);
}

/** A Structure's default value: a record keyed by `structFieldKey` (field ids in the editor, names in the game). */
export function structInstanceDefault(
  fields: readonly StructField[],
  schemas?: TypeSchemas,
  visiting: ReadonlySet<string> = new Set(),
): Record<string, unknown> {
  return structInstanceDefaultWithSchema(fields, schemas, visiting).values;
}

/** Copy defaults together with the identities needed to preserve retained values. */
export function structInstanceDefaultWithSchema(
  fields: readonly StructField[], schemas?: TypeSchemas, visiting: ReadonlySet<string> = new Set(),
): { values: Record<string, unknown>; schema: DataFieldSnapshot[] } {
  if (visiting.size > 64) return { values: {}, schema: [] };
  const result: Record<string, unknown> = {};
  const schema: DataFieldSnapshot[] = [];
  for (const field of fields) {
    if (!field.name) continue;
    const entry = defaultValueForStructField(field, schemas, visiting);
    schema.push(entry.snapshot);
    Object.defineProperty(result, structFieldKey(field), {
      value: entry.value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { values: result, schema };
}

function defaultValueForStructField(
  field: StructField,
  schemas: TypeSchemas | undefined,
  visiting: ReadonlySet<string>,
): { value: unknown; snapshot: DataFieldSnapshot } {
  const snapshot = defaultFieldSnapshot(field);
  if (field.defaultValue !== undefined) {
    const result = projectStoredDataDefault(field, field.defaultValue, schemas);
    return { value: structuredClone(result.value), snapshot: structuredClone(result.snapshot) };
  }
  const type = pinTypeForVariable(field);
  // Structure defaults are persisted JSON, matching Class Map default entries.
  if (type.kind === "map") return { value: [], snapshot };
  if (type.kind === "structRef" && type.guid) {
    if (type.guid === "engine:TagContainer") return { value: { Tags: [] }, snapshot: { ...snapshot, fields: [{ id: "engine:TagContainer.Tags", name: "Tags", typeId: "tag", container: "array" }] } };
    if (visiting.has(type.guid)) return { value: {}, snapshot };
    const nested = schemas?.structs[type.guid];
    if (!nested) return { value: {}, snapshot };
    const next = new Set(visiting);
    next.add(type.guid);
    const result = structInstanceDefaultWithSchema(nested.fields, schemas, next);
    return { value: result.values, snapshot: { ...snapshot, fields: result.schema } };
  }
  return { value: defaultValueForPinType(type, schemas), snapshot };
}

export function hydrateStructInstance(
  fields: readonly StructField[],
  value: unknown,
  schemas?: TypeSchemas,
): Record<string, unknown> {
  const authored =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const defaults = structInstanceDefault(fields, schemas);
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (!field.name) continue;
    const key = structFieldKey(field);
    setOwnValue(result, key, Object.hasOwn(authored, key)
      ? hydrateValue(pinTypeForVariable(field), authored[key], schemas)
      : defaults[key]);
  }
  return result;
}

/** Structures nested in arrays and map entries hydrate like a single field. */
function hydrateValue(type: PinType, value: unknown, schemas?: TypeSchemas): unknown {
  if (type.kind === "structRef") {
    // A loaded range whose ends cross reads as swapped, as every range node treats it.
    const range = rangeKindForStruct(type.guid);
    if (range) return normalizeRange(range, value);
    // Its id is no declared field, so rebuilding the record from its fields would lose it.
    if (type.guid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) return currentDataTreeEntryRef(value, schemas?.dataEntryPaths);
    const nested = type.guid ? schemas?.structs[type.guid] : undefined;
    return nested ? hydrateStructInstance(nested.fields, value, schemas) : value;
  }
  if (type.kind === "array") {
    return Array.isArray(value)
      ? value.map((item) => hydrateValue(type.element, item, schemas))
      : value;
  }
  if (type.kind === "map" && Array.isArray(value)) {
    return value.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
      const pair = entry as Record<string, unknown>;
      return {
        ...pair,
        key: hydrateValue(type.key, pair.key, schemas),
        value: hydrateValue(type.value, pair.value, schemas),
      };
    });
  }
  return value;
}
