import { buildDataTreeIndex, isDataDefinitionAsset, isDataTreeEntry, type DataAssetCatalogEntry, type DataTreeAsset } from "@haptic/core";
import type { SavedValueSchemas } from "./save-game-typed-values";
import { dataTypeSchemas, resolveDataEntryValues, structInstanceDefaultWithSchema, validateDataDefinition, type TypeSchemas } from "@haptic/scripting";

export { dataTypeSchemas } from "@haptic/scripting";

/** Read-only tree data. All paths match exact names, with no leading slash. */
export interface RuntimeDataApi {
  readEntry(tree: unknown, path: unknown, definitionGuid?: string): Record<string, unknown> | null;
  canReadEntry(tree: unknown, path: unknown, definitionGuid?: string): boolean;
  /** A new value of the Data Definition: every field at its default. What a read that finds no entry returns. */
  defaultEntry(definitionGuid: string): Record<string, unknown>;
  /** Structural presence includes untyped grouping entries, but not the root. */
  hasEntry(tree: unknown, path: unknown): boolean;
  hasTree(tree: unknown): boolean;
  getChildren(tree: unknown, parentPath?: unknown): string[];
  getDescendants(tree: unknown, parentPath?: unknown): string[];
  /** Top-level entries return ''; unknown entries and the virtual root return null. */
  getParent(tree: unknown, path: unknown): string | null;
}

type RuntimeEntry = {
  definitionGuid: string | null;
  values: Record<string, unknown> | null;
  parentPath: string;
  children: string[];
  start: number;
  end: number;
};

type RuntimeTree = {
  entries: Map<string, RuntimeEntry>;
  paths: string[];
  roots: string[];
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function withoutDefaults<F extends { defaultValue?: unknown }>(fields: readonly F[]): F[] {
  return fields.map((field) => ({ ...field, defaultValue: undefined }));
}

/**
 * Builds hierarchy, exact-path lookups and contiguous descendant ranges once per
 * prepared source union. Reads only copy requested values or indexed path ranges;
 * no asset I/O, schema validation, or ancestor traversal occurs during reads.
 */
export class RuntimeDataCatalog implements RuntimeDataApi {
  private readonly trees = new Map<string, RuntimeTree>();
  private schemas: TypeSchemas = { enums: {}, structs: {} };
  /** Enum member names by guid, as `enumMembers` was asked for them. */
  private readonly enumNames = new Map<string, readonly string[]>();
  /** Project Enums and Structures with their member and field ids, which saved games store values by. */
  private savedIds: Pick<TypeSchemas, "enums" | "structs"> = { enums: {}, structs: {} };

  constructor(catalog: readonly DataAssetCatalogEntry[] = []) { this.replace(catalog); }

  replace(catalog: readonly DataAssetCatalogEntry[]): void {
    this.trees.clear();
    this.enumNames.clear();
    const schemas = dataTypeSchemas(catalog, { runtime: true });
    this.schemas = schemas;
    const ids = dataTypeSchemas(catalog.filter((asset) => asset.type !== "DataTree"));
    this.savedIds = { enums: ids.enums, structs: ids.structs };
    // Only the schema gates reads. Entries resolve from their own values and never
    // read Definition defaults, so a stale default (for example one missing a field
    // added to a nested Definition) must not hide every entry at any nesting depth.
    const gateSchemas: TypeSchemas = {
      ...schemas,
      dataDefinitions: Object.fromEntries(Object.entries(schemas.dataDefinitions ?? {})
        .map(([guid, schema]) => [guid, { ...schema, fields: withoutDefaults(schema.fields) }])),
    };
    const definitions = new Set<string>();
    for (const asset of catalog) {
      if (asset.type !== "DataDefinition" || !isDataDefinitionAsset(asset.payload)) continue;
      try {
        const schema = { ...asset.payload, fields: withoutDefaults(asset.payload.fields) };
        if (!validateDataDefinition(schema, gateSchemas, asset.guid).some((issue) => issue.severity === "error")) {
          definitions.add(asset.guid);
        }
      } catch {
        // Malformed external schemas must not abort unrelated Definitions.
      }
    }
    for (const asset of catalog) {
      const payload = asset.payload;
      if (asset.type !== "DataTree" || !record(payload) || payload.kind !== "dataTree" || !Array.isArray(payload.entries)) continue;
      // The shared index validates topology independently of entry values, so a
      // malformed values object does not hide navigable, unrelated entries.
      const { index } = buildDataTreeIndex(payload as unknown as DataTreeAsset);
      if (!index) continue;
      const paths = index.orderedEntries.map((entry) => index.pathById.get(entry.id)!);
      const pathsFor = (parentId: string | null) => (index.childrenByParentId.get(parentId) ?? []).map((entry) => index.pathById.get(entry.id)!);
      const entries = new Map<string, RuntimeEntry>();
      for (const [position, entry] of index.orderedEntries.entries()) {
        const effective = index.effectiveDefinitionById.get(entry.id);
        const definitionGuid = typeof effective === "string" ? effective : null;
        let values: Record<string, unknown> | null = null;
        if (definitionGuid && definitions.has(definitionGuid) && isDataTreeEntry(entry)) {
          try {
            values = resolveDataEntryValues(entry, definitionGuid, schemas);
          } catch {
            // Invalid entry data blocks that read, while navigation stays available.
          }
        }
        entries.set(paths[position]!, {
          definitionGuid, values,
          parentPath: entry.parentId === null ? "" : index.pathById.get(entry.parentId)!,
          children: pathsFor(entry.id), start: position, end: position + 1,
        });
      }
      // Preorder descendants form contiguous ranges, requiring O(entries) space.
      for (let position = paths.length - 1; position >= 0; position--) {
        const entry = entries.get(paths[position]!)!;
        const parent = entries.get(entry.parentPath);
        if (parent) parent.end = Math.max(parent.end, entry.end);
      }
      this.trees.set(asset.guid, { entries, paths, roots: pathsFor(null) });
    }
  }

  /** An Enum's member names, a project Enum's or an engine one's; undefined for an Enum the game does not know. */
  enumMembers(guid: string): readonly string[] | undefined {
    let names = this.enumNames.get(guid);
    if (!names && Object.hasOwn(this.schemas.enums, guid)) this.enumNames.set(guid, names = this.schemas.enums[guid]!.members.map((member) => member.name));
    return names;
  }

  /** The schemas a saved game translates its values with: members and fields with their ids, and the game's own. */
  savedValueSchemas(): SavedValueSchemas {
    return { ...this.savedIds, game: this.schemas };
  }

  private getTree(tree: unknown): RuntimeTree | undefined {
    return typeof tree === "string" ? this.trees.get(tree) : undefined;
  }

  private getEntry(tree: unknown, path: unknown): RuntimeEntry | undefined {
    return typeof path === "string" ? this.getTree(tree)?.entries.get(path) : undefined;
  }

  canReadEntry(tree: unknown, path: unknown, definitionGuid?: string): boolean {
    const entry = this.getEntry(tree, path);
    return !!entry && entry.values !== null && (!definitionGuid || entry.definitionGuid === definitionGuid);
  }

  readEntry(tree: unknown, path: unknown, definitionGuid?: string): Record<string, unknown> | null {
    const entry = this.getEntry(tree, path);
    if (!entry || entry.values === null || (definitionGuid && entry.definitionGuid !== definitionGuid)) return null;
    return structuredClone(entry.values);
  }

  defaultEntry(definitionGuid: string): Record<string, unknown> {
    const fields = this.schemas.dataDefinitions?.[definitionGuid]?.fields;
    return fields ? structInstanceDefaultWithSchema(fields, this.schemas, new Set([definitionGuid])).values : {};
  }

  hasEntry(tree: unknown, path: unknown): boolean {
    return this.getEntry(tree, path) !== undefined;
  }

  hasTree(tree: unknown): boolean {
    return this.getTree(tree) !== undefined;
  }

  getChildren(tree: unknown, parentPath: unknown = ""): string[] {
    const indexed = this.getTree(tree);
    if (!indexed) return [];
    return [...(parentPath === "" ? indexed.roots : this.getEntry(tree, parentPath)?.children ?? [])];
  }

  getDescendants(tree: unknown, parentPath: unknown = ""): string[] {
    const indexed = this.getTree(tree);
    if (!indexed) return [];
    if (parentPath === "") return [...indexed.paths];
    const entry = this.getEntry(tree, parentPath);
    return entry ? indexed.paths.slice(entry.start + 1, entry.end) : [];
  }

  getParent(tree: unknown, path: unknown): string | null {
    return this.getEntry(tree, path)?.parentPath ?? null;
  }
}
