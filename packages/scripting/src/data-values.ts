import {
  createDataTreeEntry,
  buildDataTreeIndex,
  softLoadingProperty,
  type DataFieldSnapshot,
  type DataTreeEntry,
  type DataTreeAsset,
  type DataDefinitionAsset,
  type DataDefinitionField,
} from "@haptic/core";
import type { StructField } from "./type-assets";
import { defaultValueForMember, mergeEngineTypeSchemas, structInstanceDefaultWithSchema, type StructSchema, type TypeSchemas } from "./type-defaults";
import { ENGINE_STRUCTS, isCustomEasingCurveEnumValue } from "./engine-types";
import { enumMemberId, isEngineEnumGuid, structFieldKey } from "./type-member-values";
import { projectStoredDataDefault } from "./data-default-projection";

/**
 * Data values are records keyed by `structFieldKey`: a Data Definition field's id (an engine Structure's field by name),
 * so a renamed field keeps its value; issue paths name fields by name.
 */
export interface DataValidationIssue {
  code: string;
  entryId?: string;
  severity: "error" | "warning";
  /** Dot-separated field names, or an empty string for the whole asset. */
  path: string;
  message: string;
}

export interface DataValidationOptions {
  /** Supply a project registry lookup to also validate asset existence and kind. */
  assetTypeForGuid?: (guid: string) => string | null | undefined;
}
type ValidationContext = DataValidationOptions & { allowEmptyRequired?: boolean };
type FieldRules = Pick<DataDefinitionField, "required" | "min" | "max">;

function validateFieldRules(field: StructField, issues: DataValidationIssue[], path: string): void {
  const rules = field as StructField & FieldRules;
  if (rules.required !== undefined && typeof rules.required !== "boolean") issue(issues, "invalid-rule", path, "Required must be a boolean.");
  if ((rules.min !== undefined && (typeof rules.min !== "number" || !Number.isFinite(rules.min))) ||
    (rules.max !== undefined && (typeof rules.max !== "number" || !Number.isFinite(rules.max))) ||
    (rules.min !== undefined && rules.max !== undefined && rules.min > rules.max)) {
    issue(issues, "invalid-range", path, "Field limits must be finite and Minimum cannot exceed Maximum.");
  }
  if ((rules.min !== undefined || rules.max !== undefined) && field.typeId !== "int" && field.typeId !== "float") {
    issue(issues, "invalid-range", path, "Numeric limits apply only to Int and Float fields. Remove the limits, or change the field to Int or Float.");
  }
}

export interface DataSchemaChange {
  kind: "added" | "renamed" | "removed" | "typeChanged";
  path: string;
  previousPath?: string;
}

export interface DataReconcileOptions {
  /** False applies safe renames without adopting defaults for missing fields. */
  initializeMissingFields?: boolean;
  /**
   * Drop retained values (fields no longer in the Definition) at every depth, with their field metadata, instead of
   * keeping them for recovery. A new field may then take a name a retained value held, which otherwise conflicts.
   */
  discardRetained?: boolean;
}

/** `DataReconcileOptions` as the recursive reconciliation reads them. */
type ReconcileMode = { initializeMissingFields: boolean; discardRetained: boolean };

const own = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const fieldPath = (parent: string, name: string): string => parent ? `${parent}.${name}` : name;
function schemaEntry<T>(entries: Readonly<Record<string, T>> | undefined, guid: string | undefined | null): T | undefined {
  return entries && guid && own(entries, guid) ? entries[guid] : undefined;
}
const engineStructures = new Map(ENGINE_STRUCTS.map((entry) => [entry.id, entry]));
function structureSchema(schemas: TypeSchemas | undefined, guid: string | null | undefined): StructSchema | undefined {
  return guid ? engineStructures.get(guid) ?? schemaEntry(schemas?.dataDefinitions, guid) : undefined;
}

function mapKeyField(field: StructField): StructField {
  return { id: `${field.id}.key`, name: "key", typeId: field.keyTypeId || "string", typeClassId: field.keyTypeClassId };
}

/** JSON with sorted keys: equal vector/struct keys share one text. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (record(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function scalarField(field: StructField): StructField {
  return { ...field, container: "single" };
}

/** Snapshot only nested records which own values, never all paths through a schema DAG. */
export function snapshotDataFields(
  fields: readonly StructField[],
  values: Record<string, unknown>,
  schemas?: TypeSchemas,
  visiting: ReadonlySet<string> = new Set(),
): DataFieldSnapshot[] {
  return snapshotFieldRecords(fields, [values], schemas, visiting);
}

function snapshotFieldRecords(
  fields: readonly StructField[],
  records: readonly Record<string, unknown>[],
  schemas: TypeSchemas | undefined,
  visiting: ReadonlySet<string>,
): DataFieldSnapshot[] {
  if (visiting.size > 64) return [];
  return fields.map((field) => {
    const values: Record<string, unknown>[] = [];
    const keys: Record<string, unknown>[] = [];
    if (field.typeId === "struct" || (field.container === "map" && field.keyTypeId === "struct")) {
      for (const owner of records) {
        const value = own(owner, structFieldKey(field)) ? owner[structFieldKey(field)] : undefined;
        if (field.container === "array") {
          if (Array.isArray(value)) for (const item of value) if (record(item)) values.push(item);
        } else if (field.container === "map") {
          if (Array.isArray(value)) for (const item of value) {
            if (!record(item)) continue;
            if (record(item.value)) values.push(item.value);
            if (record(item.key)) keys.push(item.key);
          }
        } else if (record(value)) values.push(value);
      }
    }
    const nested = values.length > 0 && field.typeId === "struct" && field.typeClassId &&
      !visiting.has(field.typeClassId) ? structureSchema(schemas, field.typeClassId) : undefined;
    const keyNested = keys.length > 0 && field.container === "map" && field.keyTypeId === "struct" && field.keyTypeClassId &&
      !visiting.has(field.keyTypeClassId) ? structureSchema(schemas, field.keyTypeClassId) : undefined;
    return {
      id: field.id,
      name: field.name,
      typeId: field.typeId,
      ...(field.typeClassId ? { typeClassId: field.typeClassId } : {}),
      ...(field.container ? { container: field.container } : {}),
      ...(field.keyTypeId ? { keyTypeId: field.keyTypeId } : {}),
      ...(field.keyTypeClassId ? { keyTypeClassId: field.keyTypeClassId } : {}),
      ...softLoadingProperty(field),
      ...(nested ? {
        fields: snapshotFieldRecords(nested.fields, values, schemas, new Set([...visiting, field.typeClassId!])),
      } : {}),
      ...(keyNested ? {
        keyFields: snapshotFieldRecords(keyNested.fields, keys, schemas, new Set([...visiting, field.keyTypeClassId!])),
      } : {}),
    };
  });
}

/** Defaults are copied once; later schema default edits never change this record. */
export function createDataEntryForDefinition(
  definitionGuid: string,
  fields: readonly StructField[],
  schemas?: TypeSchemas,
  name = "New Entry",
  id?: string,
  parentId: string | null = null,
): DataTreeEntry {
  const defaults = structInstanceDefaultWithSchema(fields, schemas, new Set([definitionGuid]));
  return createDataTreeEntry({
    name, id, parentId, definitionGuid,
    values: serializeDataEntryValues(defaults.values, fields, schemas),
    schema: defaults.schema,
  });
}

/** Project a stored default without adopting new defaults or dropping retained data. */
export function reconcileDataDefinitionDefault(field: DataDefinitionField, schemas?: TypeSchemas): DataDefinitionField {
  if (field.defaultValue === undefined) return field;
  const result = projectStoredDataDefault(field, field.defaultValue, schemas);
  if (result.conflict) return field;
  const base = { ...field };
  delete base.fields;
  delete base.keyFields;
  return {
    ...base, defaultValue: structuredClone(result.value),
    ...(result.snapshot.fields ? { fields: structuredClone(result.snapshot.fields) } : {}),
    ...(result.snapshot.keyFields ? { keyFields: structuredClone(result.snapshot.keyFields) } : {}),
  };
}

function issue(
  issues: DataValidationIssue[], code: string, path: string, message: string,
  severity: DataValidationIssue["severity"] = "error",
): void {
  issues.push({ code, path, message, severity });
}

/** Reject values that JSON persistence would discard, coerce, or fail to write. */
function validateSerializable(
  value: unknown, issues: DataValidationIssue[], path: string,
  visiting = new Set<object>(), depth = 0,
): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object" || depth > 64 || visiting.has(value)) {
    issue(issues, "invalid-value", path, "Value must be finite, acyclic JSON data (at most 64 levels deep).");
    return;
  }
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    issue(issues, "invalid-value", path, "Value must be plain JSON data.");
    return;
  }
  let sparseArray = false;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (!own(value, String(index))) { sparseArray = true; break; }
    }
  }
  if (Object.getOwnPropertySymbols(value).length > 0 || sparseArray) {
    issue(issues, "invalid-value", path, "Value contains entries that JSON cannot preserve.");
  }
  visiting.add(value);
  for (const [key, entry] of Object.entries(value)) validateSerializable(entry, issues, fieldPath(path, key), visiting, depth + 1);
  visiting.delete(value);
}

type FieldSource = { field: StructField; previous?: DataFieldSnapshot; source?: string };

function fieldSources(
  fields: readonly StructField[], snapshot: readonly DataFieldSnapshot[],
  values: Record<string, unknown>, issues: DataValidationIssue[], path: string,
): FieldSource[] {
  const names = new Set<string>();
  const ids = new Set<string>();
  const previousById = new Map(snapshot.map((field) => [field.id, field]));
  // Values are keyed by `structFieldKey`: two snapshot fields with one key are ambiguous; a retained field may share a
  // current field's name.
  const seenSnapshotIds = new Set<string>();
  const seenSnapshotKeys = new Set<string>();
  for (const field of snapshot) {
    const id = field.id;
    if (seenSnapshotIds.has(id) || seenSnapshotKeys.has(structFieldKey(field))) {
      issue(issues, "ambiguous-schema", path, "Stored field identities are ambiguous; repair the schema before reconciling.");
    }
    seenSnapshotIds.add(id);
    seenSnapshotKeys.add(structFieldKey(field));
  }
  return fields.map((field) => {
    const id = field.id;
    const at = fieldPath(path, field.name);
    if (!field.name.trim() || names.has(field.name) || ids.has(id)) {
      issue(issues, "invalid-schema", at, "Definition fields need unique, non-empty names and identities.");
    }
    names.add(field.name);
    ids.add(id);
    const previous = previousById.get(id);
    const key = structFieldKey(field);
    const source = previous && own(values, structFieldKey(previous)) ? structFieldKey(previous) : own(values, key) ? key : undefined;
    return { field, previous, source };
  });
}

/** The name a stored key had when its entry was saved (its snapshot field's), else the key itself. */
function snapshotName(snapshot: readonly DataFieldSnapshot[], key: string): string {
  return snapshot.find((field) => structFieldKey(field) === key)?.name ?? key;
}

function sameFieldType(a: StructField, b: DataFieldSnapshot): boolean {
  return a.typeId === b.typeId && (a.typeClassId || "") === (b.typeClassId || "") &&
    (a.container || "single") === (b.container || "single") &&
    (a.container !== "map" || ((a.keyTypeId || "string") === (b.keyTypeId || "string") &&
      (a.keyTypeClassId || "") === (b.keyTypeClassId || "")));
}

function validateFieldValue(
  field: StructField, value: unknown, schemas: TypeSchemas,
  issues: DataValidationIssue[], path: string, options: ValidationContext,
): void {
  const rules = field as StructField & FieldRules;
  validateFieldRules(field, issues, path);
  if (!options.allowEmptyRequired && rules.required && (value === null || value === undefined || (typeof value === "string" && !value.trim()))) {
    issue(issues, "required", path, "A value is required.");
  }
  if (typeof value === "number" && ((rules.min !== undefined && value < rules.min) || (rules.max !== undefined && value > rules.max))) {
    issue(issues, "out-of-range", path, "Value is outside the field's allowed range.");
  }
  const numeric = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v);
  const components = (v: unknown, keys: readonly string[]): boolean => record(v) && keys.every((key) => own(v, key) && numeric(v[key]));
  let valid = true;
  switch (field.typeId) {
    case "float": valid = numeric(value); break;
    case "int": valid = typeof value === "number" && Number.isSafeInteger(value); break;
    case "tag": valid = typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff; break;
    case "bool": valid = typeof value === "boolean"; break;
    case "string": valid = typeof value === "string"; break;
    case "vec2": valid = components(value, ["x", "y"]); break;
    case "vec3": valid = components(value, ["x", "y", "z"]); break;
    case "vec4":
    case "color": valid = components(value, ["x", "y", "z", "w"]); break;
    case "paletteColor": valid = record(value) && typeof value.paletteId === "string" && typeof value.swatchId === "string"; break;
    case "quat": valid = components(value, ["x", "y", "z", "w"]) && record(value) &&
      [value.x, value.y, value.z, value.w].some((component) => component !== 0); break;
    case "rotator": valid = components(value, ["pitch", "yaw", "roll"]); break;
    case "transform": valid = record(value) && components(value.position, ["x", "y", "z"]) &&
      components(value.rotation, ["x", "y", "z", "w"]) && components(value.scale, ["x", "y", "z"]); break;
    case "enum": {
      const schema = schemaEntry(schemas.enums, field.typeClassId);
      if (!schema) issue(issues, "missing-enum", path, "Choose an existing Enum for this field.");
      else {
        valid = typeof value === "string";
        // A value naming a member the Enum no longer has (by id) is kept and fixable: the game reads the first member.
        if (valid && !schema.members.some((member) => enumMemberId(member) === value) && !isCustomEasingCurveEnumValue(field.typeClassId, value)) {
          if (isEngineEnumGuid(field.typeClassId)) valid = false;
          else issue(issues, "missing-enum-member", path, `${schema.name} no longer has the member this value was for. Choose another member.`, "warning");
        }
      }
      break;
    }
    case "class": valid = typeof value === "string"; break;
    case "asset": {
      valid = typeof value === "string";
      if (valid && value && options.assetTypeForGuid) {
        const actual = options.assetTypeForGuid(value as string);
        if (!actual) issue(issues, "missing-asset", path, "Referenced asset no longer exists.");
        else if (field.typeClassId && actual !== field.typeClassId &&
          !(field.typeClassId === "Texture" && actual === "RenderTargetTexture") &&
          !(field.typeClassId === "Material" && actual === "MaterialInstance")) {
          issue(issues, "asset-type", path, `Expected a ${field.typeClassId} asset; found ${actual}.`);
        }
      }
      break;
    }
    case "struct": valid = record(value); break;
    // Data assets cannot retain references to live scene/runtime instances.
    case "object": valid = value === null; break;
    case "wildcard": break;
    default: issue(issues, "unsupported-type", path, `Unsupported data field type: ${field.typeId}.`); return;
  }
  if (!valid) issue(issues, "type-mismatch", path, `Value does not match ${field.typeId}${field.typeClassId ? ` (${field.typeClassId})` : ""}.`);
}

/** Convert typed runtime Maps to portable entries before authoring/validation. */
export function serializeDataEntryValues(
  values: Record<string, unknown>, fields: readonly StructField[], schemas?: TypeSchemas,
): Record<string, unknown> {
  const plain = (value: unknown): value is Record<string, unknown> => record(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
  const visit = (field: StructField, value: unknown, depth: number): unknown => {
    if (depth > 64) throw new Error("Nested data exceeds 64 levels.");
    if (field.container === "array") return Array.isArray(value) ? value.map((item) => visit(scalarField(field), item, depth + 1)) : value;
    if (field.container === "map") {
      const entries: unknown = value instanceof Map ? [...value].map(([key, item]) => ({ key, value: item })) : value;
      return Array.isArray(entries) ? entries.map((entry) => plain(entry) && own(entry, "key") && own(entry, "value") ? {
        ...entry, key: visit(mapKeyField(field), entry.key, depth + 1), value: visit(scalarField(field), entry.value, depth + 1),
      } : entry) : value;
    }
    const nested = field.typeId === "struct" ? structureSchema(schemas, field.typeClassId) : undefined;
    return nested && plain(value) ? visitFields(value, nested.fields, depth + 1) : value;
  };
  const visitFields = (source: Record<string, unknown>, schema: readonly StructField[], depth: number): Record<string, unknown> => {
    const result = { ...source };
    for (const field of schema) if (own(source, structFieldKey(field))) {
      const key = structFieldKey(field);
      Object.defineProperty(result, key, { value: visit(field, source[key], depth), enumerable: true, configurable: true, writable: true });
    }
    return result;
  };
  return structuredClone(visitFields(values, fields, 0));
}

function projectFieldValue(
  field: StructField, previous: DataFieldSnapshot | undefined, value: unknown,
  schemas: TypeSchemas, issues: DataValidationIssue[], options: ValidationContext,
  path: string, depth: number,
): unknown {
  if (depth > 64) {
    issue(issues, "recursive-schema", path, "Nested data exceeds 64 levels.");
    return value;
  }
  if (field.container === "array" || field.container === "map") {
    validateFieldRules(field, issues, path);
    if (!Array.isArray(value)) {
      issue(issues, "type-mismatch", path, `Expected ${field.container === "map" ? "Map entries" : "an array"}.`);
      return value;
    }
    if (!options.allowEmptyRequired && (field as StructField & FieldRules).required && value.length === 0) issue(issues, "required", path, "At least one entry is required.");
    const checkType = (element: StructField, at: string) => {
      if (element.typeId === "struct" && !structureSchema(schemas, element.typeClassId)) {
        issue(issues, "missing-structure", at, "Choose an existing Data Definition or engine type for this collection.");
      }
      if (element.typeId === "enum" && !schemaEntry(schemas.enums, element.typeClassId)) {
        issue(issues, "missing-enum", at, "Choose an existing Enum for this collection.");
      }
    };
    checkType(field, path);
    if (field.container === "map") checkType(mapKeyField(field), fieldPath(path, "key"));
    if (field.container === "array") return value.map((item, index) =>
      projectFieldValue(scalarField(field), previous, item, schemas, issues, options, fieldPath(path, String(index)), depth + 1));
    const entries: [unknown, unknown][] = [];
    const keys = new Set<unknown>();
    // Vector and structure keys match by value, as the runtime Map nodes compare them.
    const objectKeys = new Set<unknown>();
    for (const [index, entry] of value.entries()) {
      const at = fieldPath(path, String(index));
      if (!record(entry) || !own(entry, "key") || !own(entry, "value")) {
        issue(issues, "type-mismatch", at, "Map entries need a key and value.");
        continue;
      }
      const keyField = mapKeyField(field);
      const key = projectFieldValue(keyField, previous ? { ...keyField, fields: previous.keyFields } : undefined,
        entry.key, schemas, issues, options, fieldPath(at, "key"), depth + 1);
      const objectKey = key !== null && typeof key === "object";
      const identity = objectKey ? stableJson(key) : key;
      const seen: Set<unknown> = objectKey ? objectKeys : keys;
      if (seen.has(identity)) issue(issues, "duplicate-key", fieldPath(at, "key"), "Map keys must be unique.");
      seen.add(identity);
      const item = projectFieldValue(scalarField(field), previous, entry.value, schemas, issues, options, fieldPath(at, "value"), depth + 1);
      entries.push([key, item]);
    }
    return new Map(entries);
  }
  validateFieldValue(field, value, schemas, issues, path, options);
  if (field.typeId === "struct") {
    const nested = structureSchema(schemas, field.typeClassId);
    if (!nested) issue(issues, "missing-structure", path, "Choose an existing Data Definition or engine type for this field.");
    if (nested && record(value)) return projectFields(nested.fields, previous?.fields ?? [], value, schemas, issues, options, path, depth + 1);
  }
  return value;
}

function projectFields(
  fields: readonly StructField[], snapshot: readonly DataFieldSnapshot[], values: Record<string, unknown>,
  schemas: TypeSchemas, issues: DataValidationIssue[], options: ValidationContext,
  path = "", depth = 0,
): Record<string, unknown> {
  if (depth > 64) {
    issue(issues, "recursive-schema", path, "Nested data exceeds 64 levels.");
    return {};
  }
  const entries: [string, unknown][] = [];
  const consumed = new Set<string>();
  const sources = fieldSources(fields, snapshot, values, issues, path);
  const sourceNames = new Set(sources.flatMap((entry) => entry.source === undefined ? [] : [entry.source]));
  for (const { field, previous, source } of sources) {
    const at = fieldPath(path, field.name);
    const key = structFieldKey(field);
    if (previous && !sameFieldType(field, previous)) issue(issues, "type-changed", at, "Definition field type changed; review the preserved value.", "warning");
    if (source === undefined) {
      issue(issues, "missing-field", at, "Field has no authored value; apply Definition changes or reset this field.");
      continue;
    }
    consumed.add(source);
    if (source !== key && own(values, key) && !sourceNames.has(key)) {
      issue(issues, "rename-conflict", at, "A retained value already uses the renamed field's name.");
    }
    entries.push([key, projectFieldValue(field, previous, values[source], schemas, issues, options, at, depth)]);
  }
  for (const key of Object.keys(values)) {
    if (!consumed.has(key)) issue(issues, "unknown-field", fieldPath(path, snapshotName(snapshot, key)), "Field is no longer in the Data Definition. Its stored value is preserved.", "warning");
  }
  return Object.fromEntries(entries);
}

function inspectDataEntry(row: DataTreeEntry, definitionGuid: string | null, schemas: TypeSchemas, options: DataValidationOptions): {
  values: Record<string, unknown>; issues: DataValidationIssue[];
} {
  const issues: DataValidationIssue[] = [];
  if (!record(row.values)) {
    issue(issues, "invalid-values", "", "Data entry values must be an object.");
    return { values: {}, issues };
  }
  validateSerializable(row.values, issues, "");
  const definition = schemaEntry(schemas.dataDefinitions, definitionGuid);
  if (!definition) {
    issue(issues, "missing-definition", "", "Choose an existing Data Definition for this entry.");
    return { values: {}, issues };
  }
  return { values: projectFields(definition.fields, row.schema ?? [], row.values, schemas, issues, options), issues };
}

export function validateDataEntry(
  row: DataTreeEntry, definitionGuid: string | null, schemas: TypeSchemas, options: DataValidationOptions = {},
): DataValidationIssue[] {
  if (definitionGuid === null) {
    const issues: DataValidationIssue[] = [];
    if (!record(row.values)) issue(issues, "invalid-values", "", "Data entry values must be an object.");
    else validateSerializable(row.values, issues, "");
    return issues.map((entry) => ({ ...entry, entryId: row.id }));
  }
  return inspectDataEntry(row, definitionGuid, schemas, options).issues.map((entry) => ({ ...entry, entryId: row.id }));
}

/** One of each result: a field's type and its default are checked apart, and both can find the same problem. */
function distinctIssues(issues: readonly DataValidationIssue[]): DataValidationIssue[] {
  const seen = new Set<string>();
  return issues.filter(({ code, path, message, severity }) => {
    const key = JSON.stringify([code, path, message, severity]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Check the independent schema even before it has any tree entries. */
export function validateDataDefinition(
  definition: DataDefinitionAsset, schemas?: TypeSchemas, definitionGuid = "__data_definition__",
): DataValidationIssue[] {
  const available = mergeEngineTypeSchemas({
    ...schemas,
    dataDefinitions: { ...schemas?.dataDefinitions, [definitionGuid]: { name: "Data Definition", fields: definition.fields } },
  });
  const issues: DataValidationIssue[] = [];
  // Reused record schemas form a DAG: validate each clean subtree once at a
  // given depth budget, while deeper uses must still check the nesting limit.
  const validatedAtDepth = new Map<string, number>();
  const visit = (fields: readonly StructField[], path: string, visiting: ReadonlySet<string>, requiresIds: boolean): void => {
    fieldSources(fields, [], {}, issues, path);
    for (const field of fields) {
      const at = fieldPath(path, field.name);
      if (requiresIds && !field.id?.trim()) issue(issues, "invalid-schema", at, "Definition fields need stable identities.");
      if (field.container !== undefined && !["single", "array", "map"].includes(field.container)) issue(issues, "invalid-schema", at, "Unknown field container.");
      validateFieldRules(field, issues, at);
      const checkType = (spec: StructField, typePath: string): void => {
        const unconstrained = { id: spec.id, name: spec.name, typeId: spec.typeId, typeClassId: spec.typeClassId };
        validateFieldValue(unconstrained, spec.typeId === "struct" ? {} : defaultValueForMember(spec.typeId, spec.typeClassId, available), available, issues, typePath, { allowEmptyRequired: true });
        if (spec.typeId !== "struct") return;
        const nested = structureSchema(available, spec.typeClassId);
        if (!nested) { issue(issues, "missing-structure", typePath, "Select an existing nested Data Definition or engine type."); return; }
        if (!spec.typeClassId) return;
        if (visiting.has(spec.typeClassId)) {
          issue(issues, "recursive-schema", typePath, "Data Definitions cannot reference themselves directly or through another Definition.");
          return;
        }
        if (visiting.size >= 64) {
          issue(issues, "recursive-schema", typePath, "Nested Data Definitions cannot exceed 64 levels.");
          return;
        }
        const depth = visiting.size + 1;
        if ((validatedAtDepth.get(spec.typeClassId) ?? 0) >= depth) return;
        const issueCount = issues.length;
        visit(nested.fields, typePath, new Set([...visiting, spec.typeClassId]), !!schemaEntry(available.dataDefinitions, spec.typeClassId));
        if (!issues.slice(issueCount).some(entry => entry.severity === "error")) validatedAtDepth.set(spec.typeClassId, depth);
      };
      checkType(field, at);
      if (field.container === "map") checkType(mapKeyField(field), fieldPath(at, "key"));
      if (field.defaultValue !== undefined) {
        validateSerializable(field.defaultValue, issues, at);
        projectFieldValue(field, field as StructField & DataFieldSnapshot, field.defaultValue, available, issues, { allowEmptyRequired: true }, at, 0);
      }
    }
  };
  visit(definition.fields, "", new Set([definitionGuid]), true);
  return distinctIssues(issues);
}

export function validateDataTree(
  tree: DataTreeAsset, schemas: TypeSchemas, options: DataValidationOptions = {},
): DataValidationIssue[] {
  const hierarchy = buildDataTreeIndex(tree);
  if (!hierarchy.index) return hierarchy.issues;
  const issues: DataValidationIssue[] = [];
  const definitions = new Map<string, DataValidationIssue[]>();
  const checkDefinition = (guid: string): DataValidationIssue[] => {
    const cached = definitions.get(guid);
    if (cached) return cached;
    const schema = schemaEntry(schemas.dataDefinitions, guid);
    const result: DataValidationIssue[] = schema
      ? validateDataDefinition({ kind: "dataDefinition", fields: schema.fields as DataDefinitionField[] }, schemas, guid)
      : [{ code: "missing-definition", severity: "error", path: "", message: "Choose an existing Data Definition." }];
    definitions.set(guid, result);
    return result;
  };
  if (tree.defaultDefinitionGuid) issues.push(...checkDefinition(tree.defaultDefinitionGuid));
  for (const entry of hierarchy.index.orderedEntries) {
    const definitionGuid = hierarchy.index.effectiveDefinitionById.get(entry.id) ?? null;
    if (definitionGuid !== null) issues.push(...checkDefinition(definitionGuid).map((issue) => ({ ...issue, entryId: entry.id })));
    issues.push(...validateDataEntry(entry, definitionGuid, schemas, options));
  }
  return issues;
}

/** Detached, typed runtime value; invalid/missing authored fields fail explicitly. */
export function resolveDataEntryValues(row: DataTreeEntry, definitionGuid: string | null, schemas: TypeSchemas): Record<string, unknown> | null {
  if (definitionGuid === null) return null;
  const result = inspectDataEntry(row, definitionGuid, schemas, {});
  return result.issues.some((entry) => entry.severity === "error") ? null : structuredClone(result.values);
}

/** A collection shares field metadata; retain orphan metadata found in any item. */
function mergeSnapshots(
  left: readonly DataFieldSnapshot[], right: readonly DataFieldSnapshot[], previous: readonly DataFieldSnapshot[],
): DataFieldSnapshot[] {
  const result = new Map(left.map((field) => [field.id, field]));
  const old = new Map(previous.map((field) => [field.id, field]));
  for (const field of right) {
    const id = field.id;
    const existing = result.get(id);
    if (!existing) { result.set(id, field); continue; }
    const retained = !sameFieldType(existing, field) ? old.get(id) ?? existing : existing;
    result.set(id, {
      ...retained,
      name: existing.name,
      ...(existing.id ? { id: existing.id } : {}),
      ...(existing.fields || field.fields ? { fields: mergeSnapshots(existing.fields ?? [], field.fields ?? [], old.get(id)?.fields ?? []) } : {}),
      ...(existing.keyFields || field.keyFields ? { keyFields: mergeSnapshots(existing.keyFields ?? [], field.keyFields ?? [], old.get(id)?.keyFields ?? []) } : {}),
    });
  }
  return [...result.values()];
}

/** `previousPath` is where this value lived before renames, for change reports. */
function reconcileFieldValue(
  field: StructField, previous: DataFieldSnapshot | undefined, value: unknown,
  schemas: TypeSchemas | undefined, changes: DataSchemaChange[], issues: DataValidationIssue[],
  path: string, previousPath: string, visiting: ReadonlySet<string>, depth: number, mode: ReconcileMode,
): { value: unknown; fields?: DataFieldSnapshot[]; keyFields?: DataFieldSnapshot[] } {
  if (depth > 64) {
    issue(issues, "recursive-schema", path, "Nested data exceeds 64 levels.");
    return { value };
  }
  if ((field.container === "array" || field.container === "map") && !Array.isArray(value)) {
    return { value, ...(previous?.fields ? { fields: previous.fields } : {}), ...(previous?.keyFields ? { keyFields: previous.keyFields } : {}) };
  }
  if (field.container === "array" && Array.isArray(value)) {
    let fields: DataFieldSnapshot[] | undefined;
    const result = value.map((entry, index) => {
      const item = reconcileFieldValue(scalarField(field), previous, entry, schemas, changes, issues,
        fieldPath(path, String(index)), fieldPath(previousPath, String(index)), visiting, depth + 1, mode);
      if (item.fields) fields = fields ? mergeSnapshots(fields, item.fields, previous?.fields ?? []) : item.fields;
      return item.value;
    });
    return { value: result, ...(fields ? { fields } : {}) };
  }
  if (field.container === "map" && Array.isArray(value)) {
    let fields: DataFieldSnapshot[] | undefined;
    let keyFields: DataFieldSnapshot[] | undefined;
    const keyField = mapKeyField(field);
    const keyPrevious = previous ? { ...keyField, fields: previous.keyFields } : undefined;
    const result = value.map((entry, index) => {
      if (!record(entry) || !own(entry, "key") || !own(entry, "value")) return entry;
      const at = fieldPath(path, String(index));
      const previousAt = fieldPath(previousPath, String(index));
      const key = reconcileFieldValue(keyField, keyPrevious, entry.key, schemas, changes, issues,
        fieldPath(at, "key"), fieldPath(previousAt, "key"), visiting, depth + 1, mode);
      const item = reconcileFieldValue(scalarField(field), previous, entry.value, schemas, changes, issues,
        fieldPath(at, "value"), fieldPath(previousAt, "value"), visiting, depth + 1, mode);
      if (key.fields) keyFields = keyFields ? mergeSnapshots(keyFields, key.fields, previous?.keyFields ?? []) : key.fields;
      if (item.fields) fields = fields ? mergeSnapshots(fields, item.fields, previous?.fields ?? []) : item.fields;
      return { ...entry, key: key.value, value: item.value };
    });
    return { value: result, ...(fields ? { fields } : {}), ...(keyFields ? { keyFields } : {}) };
  }
  const nested = field.typeId === "struct" ? structureSchema(schemas, field.typeClassId) : undefined;
  if (nested && record(value)) {
    const result = reconcileFields(nested.fields, previous?.fields ?? [], value, schemas, changes, issues, path, previousPath,
      new Set([...visiting, field.typeClassId!]), depth + 1, mode);
    return { value: result.values, fields: result.schema };
  }
  return { value };
}

function reconcileFields(
  fields: readonly StructField[], snapshot: readonly DataFieldSnapshot[], values: Record<string, unknown>,
  schemas: TypeSchemas | undefined, changes: DataSchemaChange[], issues: DataValidationIssue[],
  path: string, previousPath: string, visiting: ReadonlySet<string>, depth: number, mode: ReconcileMode,
): { values: Record<string, unknown>; schema: DataFieldSnapshot[] } {
  if (depth > 64) {
    issue(issues, "recursive-schema", path, "Nested data exceeds 64 levels.");
    return { values, schema: [...snapshot] };
  }
  const sources = fieldSources(fields, snapshot, values, issues, path);
  const consumed = new Set(sources.flatMap((entry) => entry.source === undefined ? [] : [entry.source]));
  const result = { ...values };
  // Nested reconciliation follows each authored value after resolving stable
  // field renames. Keep previous metadata until that value can be reconciled.
  const schema = snapshotDataFields(fields, {}, schemas, visiting).map((field, index) => {
    const previous = sources[index]?.previous;
    return previous && sameFieldType(field, previous) ? {
      ...field,
      ...(previous.fields ? { fields: previous.fields } : {}),
      ...(previous.keyFields ? { keyFields: previous.keyFields } : {}),
    } : field;
  });
  const currentKeys = new Set(fields.map((field) => structFieldKey(field)));
  /** Current fields this pass wrote a value for, by key. */
  const assigned = new Set<string>();
  // Read from the original values throughout: simultaneous rekeys cannot clobber one another.
  for (const { source, field } of sources) {
    if (source !== undefined && source !== structFieldKey(field) && !currentKeys.has(source)) delete result[source];
  }
  for (const [index, { field, previous, source }] of sources.entries()) {
    const at = fieldPath(path, field.name);
    const key = structFieldKey(field);
    if (previous && !sameFieldType(field, previous)) changes.push({ kind: "typeChanged", path: at });
    // A retained value under this key blocks the field, unless the retained values are being discarded.
    if (!mode.discardRetained && source !== key && own(values, key) && !consumed.has(key)) {
      issue(issues, "rename-conflict", at, "An existing retained value already uses this name. Resolve the conflict before applying Definition changes.");
      continue;
    }
    if (source === undefined) changes.push({ kind: "added", path: at });
    else if (source !== key) changes.push({ kind: "renamed", path: at, previousPath: fieldPath(previousPath, previous?.name ?? source) });
    if (source === undefined && !mode.initializeMissingFields) continue;
    const initialized = source === undefined ? structInstanceDefaultWithSchema([field], schemas, visiting) : undefined;
    let value = initialized
      ? serializeDataEntryValues(initialized.values, [field], schemas)[key]
      : values[source!];
    if (initialized?.schema[0]) schema[index] = initialized.schema[0];
    // Only descend into compatible authored objects; never coerce an old field value.
    if (!previous || sameFieldType(field, previous)) {
      const reconciled = reconcileFieldValue(field, previous ?? initialized?.schema[0], value, schemas, changes, issues, at,
        fieldPath(previousPath, previous?.name ?? field.name), visiting, depth, mode);
      value = reconciled.value;
      if (reconciled.fields) schema[index]!.fields = reconciled.fields;
      if (reconciled.keyFields) schema[index]!.keyFields = reconciled.keyFields;
    }
    if (previous && !sameFieldType(field, previous)) {
      const validation: DataValidationIssue[] = [];
      const availableSchemas = schemas ?? { structs: {}, enums: {} };
      projectFieldValue(field, undefined, value, availableSchemas, validation, {}, at, depth);
      if (validation.some((entry) => entry.severity === "error")) {
        // Until repaired, retain the authored type so reference tracking still sees
        // assets inside an incompatible value. Renames still update its storage key.
        schema[index] = { ...previous, name: field.name, id: field.id };
      }
    }
    Object.defineProperty(result, key, { value, enumerable: true, configurable: true, writable: true });
    assigned.add(key);
  }
  const previousByKey = new Map(snapshot.map((field) => [structFieldKey(field), field]));
  const snapshotKeys = new Set(schema.map((field) => structFieldKey(field)));
  const snapshotIds = new Set(schema.map((field) => field.id));
  for (const key of Object.keys(values)) {
    if (consumed.has(key)) continue;
    changes.push({ kind: "removed", path: fieldPath(path, snapshotName(snapshot, key)) });
    if (mode.discardRetained) {
      // A current field that took the retained value's key already holds its own value.
      if (!assigned.has(key)) delete result[key];
      continue;
    }
    const old = previousByKey.get(key);
    if (old && !snapshotKeys.has(key) && !snapshotIds.has(old.id)) {
      schema.push(old);
      snapshotKeys.add(key);
      snapshotIds.add(old.id);
    }
  }
  return { values: result, schema };
}

/**
 * Explicit schema migration preview. The caller chooses whether to save it.
 * Unknown/removed fields survive; type changes are reported without coercion.
 * Conflicts fail atomically, returning the original authored payload.
 */
export function reconcileDataEntry(
  row: DataTreeEntry, definitionGuid: string | null, fields: readonly StructField[], schemas?: TypeSchemas,
  options: DataReconcileOptions = {},
): { entry: DataTreeEntry; changes: DataSchemaChange[]; issues: DataValidationIssue[] } {
  const changes: DataSchemaChange[] = [];
  const issues: DataValidationIssue[] = [];
  const result = reconcileFields(fields, row.schema ?? [], row.values, schemas, changes, issues, "", "",
    new Set(definitionGuid ? [definitionGuid] : []), 0,
    { initializeMissingFields: options.initializeMissingFields !== false, discardRetained: options.discardRetained === true });
  if (issues.some((entry) => entry.severity === "error")) return { entry: row, changes, issues: issues.map((entry) => ({ ...entry, entryId: row.id })) };
  const next = createDataTreeEntry({ ...row, values: result.values, schema: result.schema });
  if (schemas) issues.push(...validateDataEntry(next, definitionGuid, schemas));
  for (const change of changes) {
    if (change.kind === "typeChanged") issue(issues, "type-changed", change.path, "Definition field type changed; the authored value was preserved.", "warning");
  }
  return { entry: next, changes, issues: issues.map((entry) => ({ ...entry, entryId: row.id })) };
}

type DataEntryMigration = ReturnType<typeof reconcileDataEntry>;
const STRUCTURAL_ISSUE_CODES = new Set(["rename-conflict", "ambiguous-schema", "invalid-schema", "recursive-schema"]);

/** The first Definition conflict that blocks applying a migration or editing the entry's values. */
export function dataEntryStructuralIssue(migration: Pick<DataEntryMigration, "issues">): DataValidationIssue | undefined {
  return migration.issues.find((entry) => entry.severity === "error" && STRUCTURAL_ISSUE_CODES.has(entry.code));
}

/** Added or renamed fields must be applied before the entry's values can be edited. */
export function dataEntryNeedsDefinitionApply(migration: Pick<DataEntryMigration, "changes">): boolean {
  return migration.changes.some((change) => change.kind === "added" || change.kind === "renamed");
}
