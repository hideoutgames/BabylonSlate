import {
  buildDataTreeIndex, isDataTreeAsset, softLoadingProperty, type DataAssetCatalogEntry, type DataEntryPaths, type DataFieldSnapshot,
} from "@haptic/core";
import { mergeEngineTypeSchemas, type EnumSchema, type StructSchema, type TypeSchemas } from "./type-defaults";
import { clampEnumValue } from "./type-assets";

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

// A Data Tree's payload is replaced when its tree changes, never changed in place.
const pathsOfPayload = new WeakMap<object, Readonly<Record<string, string>> | null>();

/** Each entry's path by its id, or null for a tree whose hierarchy cannot be read. */
function dataTreePaths(payload: Record<string, unknown>): Readonly<Record<string, string>> | null {
  let paths = pathsOfPayload.get(payload);
  if (paths === undefined) {
    const index = isDataTreeAsset(payload) ? buildDataTreeIndex(payload).index : null;
    paths = index ? Object.fromEntries(index.pathById) : null;
    pathsOfPayload.set(payload, paths);
  }
  return paths;
}

/**
 * Collect schema snapshots once, before any graph reads. Enum members and Structure fields keep their ids (the
 * editor's document form); `runtime` leaves member ids out and gives each field its name as its id (without the stored
 * defaults' id snapshots), so in the running game a member's id and a field's key are their names (`enumMemberId`,
 * `structFieldKey`) and every default derived there is by name. The running game looks entries up by path, so it gets
 * no `dataEntryPaths` either.
 */
export function dataTypeSchemas(entries: readonly DataAssetCatalogEntry[], { runtime = false }: { runtime?: boolean } = {}): TypeSchemas {
  const structs: Record<string, StructSchema> = Object.create(null);
  const dataDefinitions: Record<string, StructSchema> = Object.create(null);
  const enums: Record<string, EnumSchema> = Object.create(null);
  const dataEntryPaths: Record<string, DataEntryPaths[string]> = Object.create(null);
  for (const entry of entries) {
    const payload = record(entry.payload);
    if (!payload) continue;
    if (entry.type === "DataTree" && !runtime) {
      const paths = dataTreePaths(payload);
      if (paths) dataEntryPaths[entry.guid] = { name: entry.name, paths };
    }
    if ((entry.type === "Structure" || entry.type === "DataDefinition") && Array.isArray(payload.fields)) {
      const fields = payload.fields.flatMap((raw) => {
        const field = record(raw);
        if (!field || typeof field.name !== "string" || !field.name || typeof field.typeId !== "string") return [];
        if (field.container !== undefined && field.container !== "single" && field.container !== "array" && field.container !== "map") return [];
        if (typeof field.id !== "string" || !field.id) return [];
        if ((field.required !== undefined && typeof field.required !== "boolean") ||
          (field.min !== undefined && typeof field.min !== "number") || (field.max !== undefined && typeof field.max !== "number")) return [];
        return [{
          id: runtime ? field.name : field.id, name: field.name, typeId: field.typeId,
          ...(typeof field.typeClassId === "string" ? { typeClassId: field.typeClassId } : {}),
          ...(field.container ? { container: field.container as "single" | "array" | "map" } : {}),
          ...(typeof field.keyTypeId === "string" ? { keyTypeId: field.keyTypeId } : {}),
          ...(typeof field.keyTypeClassId === "string" ? { keyTypeClassId: field.keyTypeClassId } : {}),
          ...softLoadingProperty(field),
          ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
          ...(!runtime && Array.isArray(field.fields) ? { fields: structuredClone(field.fields) as DataFieldSnapshot[] } : {}),
          ...(!runtime && Array.isArray(field.keyFields) ? { keyFields: structuredClone(field.keyFields) as DataFieldSnapshot[] } : {}),
          ...(typeof field.category === "string" ? { category: field.category } : {}),
          ...(typeof field.description === "string" ? { description: field.description } : {}),
          ...(typeof field.required === "boolean" ? { required: field.required } : {}),
          ...(typeof field.min === "number" ? { min: field.min } : {}),
          ...(typeof field.max === "number" ? { max: field.max } : {}),
        }];
      });
      // A malformed field must not silently disappear from the runtime type.
      if (fields.length === payload.fields.length) {
        const schema = { name: entry.name, fields };
        structs[entry.guid] = schema;
        if (entry.type === "DataDefinition") dataDefinitions[entry.guid] = schema;
      }
    }
    if (entry.type === "Enum" && Array.isArray(payload.members)) {
      const members = payload.members.flatMap((raw) => {
        const member = record(raw);
        return member && typeof member.name === "string" && typeof member.value === "number" && Number.isFinite(member.value)
          ? [{ ...(!runtime && typeof member.id === "string" && member.id ? { id: member.id } : {}), name: member.name, value: clampEnumValue(member.value) }] : [];
      });
      if (members.length === payload.members.length) enums[entry.guid] = { name: entry.name, members };
    }
  }
  return mergeEngineTypeSchemas({
    structs, enums, dataDefinitions,
    ...(Object.keys(dataEntryPaths).length > 0 ? { dataEntryPaths } : {}),
  });
}
