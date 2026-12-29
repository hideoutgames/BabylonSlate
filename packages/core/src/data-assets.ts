import { softLoadingProperty } from "./asset-loading-policy";
import { newGuid } from "./guid-result";

/** Persisted data assets. Identity and display names live in the .hasset header. */
export interface DataFieldSnapshot {
  /** Stable field identity, retained across renames. */
  id: string;
  name: string;
  typeId: string;
  typeClassId?: string;
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  /** Nested record schema at the time this value was authored. */
  fields?: DataFieldSnapshot[];
  /** Record schema for typed Map keys. Values use `fields` above. */
  keyFields?: DataFieldSnapshot[];
  /** Asset and Class fields only: `"soft"` loads the reference on demand. Missing is Hard (loads with the asset that owns the value). */
  loading?: "soft";
}

/**
 * A field's key in a stored Structure or Data value (a record): its id, so a rename changes no stored value. An engine
 * Structure's fields (ids `engine:<Structure>.<name>`) and a field without an id keep their name, the id-less rule Enum
 * members follow; the running game's schemas give every field its name as its id, so there records are keyed by name.
 */
export function structFieldKey(field: { id?: string; name: string }): string {
  return typeof field.id === "string" && field.id && !field.id.startsWith("engine:") ? field.id : field.name;
}

/** Independent authoring schema; no Structure asset is required. */
export interface DataDefinitionField extends DataFieldSnapshot {
  id: string;
  defaultValue?: unknown;
  category?: string;
  description?: string;
  required?: boolean;
  min?: number;
  max?: number;
}

export interface DataDefinitionAsset {
  kind: "dataDefinition";
  fields: DataDefinitionField[];
}

/** A tree owns entries, their hierarchy, and stable internal identities. */
export interface DataTreeEntry {
  id: string;
  parentId: string | null;
  name: string;
  /** Omitted inherits; null makes this entry alone untyped: its children inherit past it (`inheritedDataDefinition`). */
  definitionGuid?: string | null;
  values: Record<string, unknown>;
  /** Authoring snapshot for non-destructive schema reconciliation. */
  schema?: DataFieldSnapshot[];
}

export interface DataTreeAsset {
  kind: "dataTree";
  defaultDefinitionGuid: string | null;
  entries: DataTreeEntry[];
}

/** Serializable catalog shared by editor Play, workers, and exported players. */
export interface DataAssetCatalogEntry {
  guid: string;
  type: "DataDefinition" | "DataTree" | "Structure" | "Enum";
  name: string;
  payload: unknown;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The built-in Structure that names a Data Tree and one of its entries. */
export const ENGINE_DATA_TREE_ENTRY_STRUCT_ID = "engine:DataTreeEntry";

/**
 * A Data Tree Entry value. Documents also keep the picked entry's id, which follows a rename or a move; the game holds
 * `Tree` and `Entry` alone, so a value without the id is whole and read by its path.
 */
export type DataTreeEntryRef = { Tree: string; Entry: string; EntryId?: string };

/** Every Data Tree by guid: its name and its entries' current paths by entry id. */
export type DataEntryPaths = Readonly<Record<string, { readonly name: string; readonly paths: Readonly<Record<string, string>> }>>;

export function normalizeDataTreeEntryRef(value: unknown): DataTreeEntryRef {
  const ref = record(value) ? value : {};
  const text = (entry: unknown) => typeof entry === "string" ? entry : "";
  const Tree = text(ref.Tree);
  // An entry says nothing without its tree: clearing a deleted tree's guid alone leaves such a record.
  if (!Tree) return { Tree: "", Entry: "" };
  const EntryId = text(ref.EntryId);
  return { Tree, Entry: text(ref.Entry), ...(EntryId ? { EntryId } : {}) };
}

/**
 * The entry a value names: the one with its id, else the one at its path. `missing`: its tree has neither; `unknown`: the
 * tree is not among `paths` (or cannot be read), so the stored path stands; `none`: no entry is chosen.
 */
export function resolveDataTreeEntryRef(
  value: unknown, paths: DataEntryPaths | undefined,
): { status: "found" | "missing" | "unknown" | "none"; path: string; id?: string } {
  const ref = normalizeDataTreeEntryRef(value);
  if (!ref.Tree || (!ref.Entry && !ref.EntryId)) return { status: "none", path: ref.Entry };
  const tree = paths && Object.hasOwn(paths, ref.Tree) ? paths[ref.Tree] : undefined;
  if (!tree) return { status: "unknown", path: ref.Entry };
  if (ref.EntryId && Object.hasOwn(tree.paths, ref.EntryId)) return { status: "found", path: tree.paths[ref.EntryId]!, id: ref.EntryId };
  const id = ref.Entry ? Object.keys(tree.paths).find((entry) => tree.paths[entry] === ref.Entry) : undefined;
  return id === undefined ? { status: ref.Entry ? "missing" : "none", path: ref.Entry } : { status: "found", path: ref.Entry, id };
}

/** `value` as an editor writes it: its entry's current path with its id; a value whose entry is not found stays as it is. */
export function currentDataTreeEntryRef(value: unknown, paths: DataEntryPaths | undefined): DataTreeEntryRef {
  const ref = normalizeDataTreeEntryRef(value);
  const resolved = resolveDataTreeEntryRef(ref, paths);
  return resolved.status === "found" ? { Tree: ref.Tree, Entry: resolved.path, EntryId: resolved.id! } : ref;
}

/** A value read by its path alone, as documents store it: with the id of the entry at that path, when there is one. */
export function dataTreeEntryRefByPath(tree: string, path: string, paths: DataEntryPaths | undefined): DataTreeEntryRef {
  const { id } = resolveDataTreeEntryRef({ Tree: tree, Entry: path }, paths);
  return { Tree: tree, Entry: path, ...(id !== undefined ? { EntryId: id } : {}) };
}

/**
 * `tree` with an entry chosen for it, or taken from a value of another tree: the entry with that id when it is one of
 * `tree`'s, else the one at that path, else none. The one way an editor sets either half of a value.
 */
export function dataTreeEntryRefWithEntry(
  tree: string, entry: { Entry?: unknown; EntryId?: unknown }, paths: DataEntryPaths | undefined,
): DataTreeEntryRef {
  const resolved = resolveDataTreeEntryRef({ Tree: tree, Entry: entry.Entry, EntryId: entry.EntryId }, paths);
  return resolved.status === "found" ? { Tree: tree, Entry: resolved.path, EntryId: resolved.id! } : { Tree: tree, Entry: "" };
}

/** `value` with another Data Tree: its entry stays when the new tree has one at the same path, else it is cleared. */
export function dataTreeEntryRefWithTree(value: unknown, tree: string, paths: DataEntryPaths | undefined): DataTreeEntryRef {
  const ref = normalizeDataTreeEntryRef(value);
  if (tree === ref.Tree) return currentDataTreeEntryRef(ref, paths);
  return dataTreeEntryRefWithEntry(tree, { Entry: resolveDataTreeEntryRef(ref, paths).path }, paths);
}

export function isDataDefinitionAsset(value: unknown): value is DataDefinitionAsset {
  return record(value) && value.kind === "dataDefinition" && Array.isArray(value.fields) &&
    value.fields.every((field) => record(field) && typeof field.id === "string" && typeof field.name === "string" && typeof field.typeId === "string");
}

export function isDataTreeEntry(value: unknown): value is DataTreeEntry {
  return record(value) && typeof value.id === "string" && typeof value.name === "string" &&
    (value.parentId === null || typeof value.parentId === "string") &&
    (value.definitionGuid === undefined || value.definitionGuid === null || typeof value.definitionGuid === "string") && record(value.values);
}

export function isDataTreeAsset(value: unknown): value is DataTreeAsset {
  return record(value) && value.kind === "dataTree" &&
    (value.defaultDefinitionGuid === null || typeof value.defaultDefinitionGuid === "string") &&
    Array.isArray(value.entries) && value.entries.every(isDataTreeEntry);
}

export function createDataDefinitionAsset(fields: readonly DataDefinitionField[] = []): DataDefinitionAsset {
  return { kind: "dataDefinition", fields: structuredClone([...fields]) };
}

export interface CreateDataTreeEntryOptions {
  name: string;
  parentId?: string | null;
  definitionGuid?: string | null;
  values?: Record<string, unknown>;
  schema?: readonly DataFieldSnapshot[];
  id?: string;
}

export function createDataTreeEntry(options: CreateDataTreeEntryOptions): DataTreeEntry {
  return {
    id: options.id ?? newGuid(), parentId: options.parentId ?? null, name: options.name,
    ...(options.definitionGuid !== undefined ? { definitionGuid: options.definitionGuid } : {}),
    values: structuredClone(options.values ?? {}),
    ...(options.schema ? { schema: structuredClone([...options.schema]) } : {}),
  };
}

export function createDataTreeAsset(
  defaultDefinitionGuid: string | null = null,
  entries: readonly DataTreeEntry[] = [],
): DataTreeAsset {
  return { kind: "dataTree", defaultDefinitionGuid: defaultDefinitionGuid?.trim() || null, entries: structuredClone([...entries]) };
}

export function normalizeDataDefinitionAsset(value: unknown): DataDefinitionAsset {
  if (!record(value) || (value.kind !== undefined && value.kind !== "dataDefinition") ||
    (value.fields !== undefined && !Array.isArray(value.fields))) throw new Error("Invalid Data Definition payload.");
  const fields = ((value.fields ?? []) as unknown[]).map((entry): DataDefinitionField => {
    if (!record(entry) || typeof entry.id !== "string" || !entry.id || typeof entry.name !== "string" || typeof entry.typeId !== "string") {
      throw new Error("Data Definition fields need an id, name and type.");
    }
    if ((entry.required !== undefined && typeof entry.required !== "boolean") ||
      (entry.min !== undefined && typeof entry.min !== "number") || (entry.max !== undefined && typeof entry.max !== "number") ||
      (entry.container !== undefined && !["single", "array", "map"].includes(String(entry.container)))) {
      throw new Error("Invalid Data Definition field rules.");
    }
    const snapshot = normalizeSnapshot([entry])[0]!;
    return {
      ...snapshot, id: entry.id,
      ...(entry.defaultValue !== undefined ? { defaultValue: structuredClone(entry.defaultValue) } : {}),
      ...(typeof entry.category === "string" ? { category: entry.category } : {}),
      ...(typeof entry.description === "string" ? { description: entry.description } : {}),
      ...(typeof entry.required === "boolean" ? { required: entry.required } : {}),
      ...(typeof entry.min === "number" ? { min: entry.min } : {}),
      ...(typeof entry.max === "number" ? { max: entry.max } : {}),
    };
  });
  return createDataDefinitionAsset(fields);
}

/** Opening an entry never adopts defaults or drops unrecognized authored values. */
export function normalizeDataTreeEntry(value: unknown): DataTreeEntry {
  if (!isDataTreeEntry(value)) throw new Error("Data Tree entries need an id, parentId, name, and values object.");
  return createDataTreeEntry({ ...value, schema: Array.isArray(value.schema) ? normalizeSnapshot(value.schema) : undefined });
}

function normalizeSnapshot(fields: unknown[], depth = 0): DataFieldSnapshot[] {
  if (depth > 64) return [];
  return fields.filter(record).filter((field) => typeof field.id === "string" && field.id && typeof field.name === "string" && typeof field.typeId === "string").map((field) => ({
    id: field.id as string,
    name: field.name as string,
    typeId: field.typeId as string,
    ...(typeof field.typeClassId === "string" ? { typeClassId: field.typeClassId } : {}),
    ...(field.container === "single" || field.container === "array" || field.container === "map" ? { container: field.container } : {}),
    ...(typeof field.keyTypeId === "string" ? { keyTypeId: field.keyTypeId } : {}),
    ...(typeof field.keyTypeClassId === "string" ? { keyTypeClassId: field.keyTypeClassId } : {}),
    ...(Array.isArray(field.fields) ? { fields: normalizeSnapshot(field.fields, depth + 1) } : {}),
    ...(Array.isArray(field.keyFields) ? { keyFields: normalizeSnapshot(field.keyFields, depth + 1) } : {}),
    ...softLoadingProperty(field),
  }));
}

export function normalizeDataTreeAsset(value: unknown): DataTreeAsset {
  if (!record(value) || (value.kind !== undefined && value.kind !== "dataTree")) throw new Error("Invalid Data Tree payload.");
  if (value.entries !== undefined && !Array.isArray(value.entries)) throw new Error("Data Tree entries must be an array.");
  if (value.defaultDefinitionGuid !== undefined && value.defaultDefinitionGuid !== null && typeof value.defaultDefinitionGuid !== "string") throw new Error("Invalid Data Tree default Definition.");
  return createDataTreeAsset(
    typeof value.defaultDefinitionGuid === "string" ? value.defaultDefinitionGuid : null,
    ((value.entries ?? []) as unknown[]).map(normalizeDataTreeEntry),
  );
}
