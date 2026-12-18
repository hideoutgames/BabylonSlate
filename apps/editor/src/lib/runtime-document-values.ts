/**
 * Raw documents as the game reads them: every stored Enum value (a member id) becomes its member's name, and every
 * stored Structure value (a record keyed by field id) is keyed by field name, before Play or Export hands the document
 * to the runtime, which only ever sees names. One translation for both paths
 * (`play-asset-sources.ts`, `export-game.ts`) so the two cannot drift; compiled graphs translate at codegen instead
 * (`materializeLogicGraph`, `script-compiler.ts`, both through `slotValueForRuntime`).
 *
 * Covered: placed actor and component values (`variables`, by member id), Actor Switcher entry spawn `defaults` (by
 * variable name), declared defaults (Structure, Data Definition and Save Game fields, Blackboard keys, Timeline event
 * inputs), Data Tree entry values (by the entry's schema, else its Definition), Behaviour Tree Set Blackboard and
 * Compare Blackboard Value values (by the key's type), Timeline Enum keys on Class-variable tracks and event-track key
 * values. Data Tree entries lose their field-id `schema` snapshot on the way to the game, which keys them by name.
 */
import { walkAncestry } from "@haptic/editor-kit";
import { CODE_ASSET_TYPE, classIdForAssetPath, type DataAssetCatalogEntry, type GraphClassMember } from "@haptic/core";
import {
  dataTypeSchemas,
  typedValueSlotOfPinType,
  isEngineEnumGuid,
  slotHoldsTypedValues,
  enumMemberId,
  enumValueForDocument,
  enumValueForRuntime,
  mapTypedValuesInSlot,
  DOCUMENT_FIELD_KEYS,
  DOCUMENT_FROM_RUNTIME_FIELD_KEYS,
  runtimeFieldKeys,
  isEngineStructGuid,
  structValueProblemsIn,
  type StructValueProblem,
  slotValueForDocument,
  slotValueForRuntime,
  type TypedValueSlot,
  type EnumValueVisitor,
  type FieldKeys,
  type StructFieldsOf,
  type PinType,
  type TypeSchemas,
} from "@haptic/scripting";

/** A Class variable as a typed slot: its member id and name with its type. */
export type RuntimeVariableSlot = TypedValueSlot & { id: string; name: string };

export type RuntimeValueContext = {
  schemas: Pick<TypeSchemas, "enums" | "structs" | "dataDefinitions">;
  /** The variables a Class has, its own and its ancestors'. */
  classVariables: (classId: string) => readonly RuntimeVariableSlot[];
  /** A Blackboard's keys, by guid. */
  blackboardKeys: (blackboardGuid: string) => ReadonlyArray<{ name: string; type?: PinType }> | undefined;
};

type ClassMembers = { members?: readonly Pick<GraphClassMember, "id" | "kind" | "name" | "functionId" | "propertyKey" | "typeId" | "typeClassId" | "container" | "keyTypeId" | "keyTypeClassId">[] };

/** A context over Class graphs or headers by class id, their parents, and Blackboard documents by guid. */
export function runtimeValueContext(input: {
  schemas: RuntimeValueContext["schemas"];
  classGraph: (classId: string) => ClassMembers | null | undefined;
  parentOf: (classId: string) => string | null | undefined;
  blackboard?: (guid: string) => unknown;
}): RuntimeValueContext {
  const cache = new Map<string, RuntimeVariableSlot[]>();
  return {
    schemas: input.schemas,
    classVariables: (classId) => {
      let slots = cache.get(classId);
      if (!slots) {
        slots = walkAncestry(classId, input.parentOf).flatMap((id) => (input.classGraph(id)?.members ?? [])
          .filter((member) => member.kind === "variable" && !member.functionId && !member.propertyKey)
          .map((member) => ({
            id: member.id, name: member.name, typeId: member.typeId, typeClassId: member.typeClassId,
            container: member.container, keyTypeId: member.keyTypeId, keyTypeClassId: member.keyTypeClassId,
          })));
        cache.set(classId, slots);
      }
      return slots;
    },
    blackboardKeys: (guid) => {
      const document = input.blackboard?.(guid);
      const keys = isRecord(document) && Array.isArray(document.keys) ? document.keys : undefined;
      return keys?.filter((key): key is { name: string; type?: PinType } => isRecord(key) && typeof key.name === "string");
    },
  };
}

/** The asset types a translation context reads (`runtimeValueContextFromAssets`). */
export const RUNTIME_VALUE_CONTEXT_TYPES: ReadonlySet<string> = new Set(["Enum", "Structure", "DataDefinition", "Class", CODE_ASSET_TYPE, "Blackboard"]);

/**
 * An asset Play or Export reads: its catalog identity and its payload (a Class's whole graph or its header payload; a
 * Code asset's header payload, which lists its fields as a Class header lists variables, ids `code:<field>`).
 */
export type RuntimeValueAsset = {
  guid: string;
  type: string;
  name?: string;
  path?: string;
  parentClass?: string | null;
  payload: unknown;
};

/**
 * The context Play and Export both translate with, from the same kind of input: every Enum, Structure, Data
 * Definition, Class and Blackboard the project has, as stored or as their open tabs hold them.
 */
export function runtimeValueContextFromAssets(
  assets: readonly RuntimeValueAsset[],
  classGraph: (payload: Record<string, unknown>) => ClassMembers,
): RuntimeValueContext {
  const catalog: DataAssetCatalogEntry[] = assets.flatMap((asset) =>
    asset.type === "Enum" || asset.type === "Structure" || asset.type === "DataDefinition"
      ? [{ guid: asset.guid, name: asset.name ?? asset.guid, type: asset.type, payload: asset.payload }] : []);
  const classes = new Map<string, { parent: string | null; payload: Record<string, unknown> }>();
  const blackboards = new Map<string, unknown>();
  for (const asset of assets) {
    if ((asset.type === "Class" || asset.type === CODE_ASSET_TYPE) && asset.path && isRecord(asset.payload)) {
      classes.set(classIdForAssetPath(asset.path), { parent: asset.parentClass ?? null, payload: asset.payload });
    }
    if (asset.type === "Blackboard") blackboards.set(asset.guid, asset.payload);
  }
  const graphs = new Map<string, ClassMembers>();
  return runtimeValueContext({
    schemas: dataTypeSchemas(catalog),
    classGraph: (classId) => {
      const entry = classes.get(classId);
      if (!entry) return undefined;
      let graph = graphs.get(classId);
      if (!graph) {
        graph = Array.isArray(entry.payload.members) ? entry.payload as ClassMembers : classGraph(entry.payload);
        graphs.set(classId, graph);
      }
      return graph;
    },
    parentOf: (classId) => classes.get(classId)?.parent ?? null,
    blackboard: (guid) => blackboards.get(guid),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether any project Enum or Structure is known: without one there is no member or field id to translate. */
function hasProjectTypes(context: RuntimeValueContext): boolean {
  return Object.keys(context.schemas.enums).some((guid) => !isEngineEnumGuid(guid))
    || Object.keys(context.schemas.structs).some((guid) => !isEngineStructGuid(guid));
}

function schemaSlots(rows: unknown): Array<TypedValueSlot & { id?: string; name: string }> {
  return Array.isArray(rows) ? rows.filter((row): row is TypedValueSlot & { id?: string; name: string } => isRecord(row) && typeof row.name === "string") : [];
}

type Direction = "runtime" | "document";

function slotValue(direction: Direction, slot: TypedValueSlot, value: unknown, schemas: RuntimeValueContext["schemas"]): unknown {
  return direction === "runtime" ? slotValueForRuntime(slot, value, schemas) : slotValueForDocument(slot, value, schemas);
}

/** Values of Class variables keyed by member id (`ClassVariableValues`), as the game reads them. */
export function classVariableValuesForRuntime(
  classId: string,
  values: Readonly<Record<string, unknown>>,
  context: RuntimeValueContext,
  direction: Direction = "runtime",
): Record<string, unknown> {
  let next: Record<string, unknown> | null = null;
  for (const slot of context.classVariables(classId)) {
    if (!Object.hasOwn(values, slot.id)) continue;
    const value = slotValue(direction, slot, values[slot.id], context.schemas);
    if (value !== values[slot.id]) (next ??= { ...values })[slot.id] = value;
  }
  return next ?? { ...values };
}

/** Document types that can hold stored Enum or Structure values the runtime reads raw (`ActorDefaults` and `Prefab` are a compiled Class's). */
export const RUNTIME_VALUE_DOCUMENT_TYPES: ReadonlySet<string> = new Set([
  "Scene", "SceneLayer", "DataTree", "DataDefinition", "Structure", "Blackboard", "BehaviourTree",
  "TimelineClip2D", "TimelineClip3D", "ActorDefaults", "Prefab",
]);

const BLACKBOARD_VALUE_NODES: ReadonlySet<string> = new Set([
  "bt.task.setBlackboard", "bt.service.setBlackboard", "bt.decorator.compareBlackboardValue",
]);

/**
 * `payload` (an asset document of `type`) with every stored Enum value as the game reads it, the member's name, and
 * every Structure value keyed by field name (a key no field has is left out). The input is never changed; a document
 * without any is returned as it is.
 */
export function documentValuesForRuntime(type: string, payload: unknown, context: RuntimeValueContext): unknown {
  return translateDocumentValues(type, payload, context, "runtime");
}

/**
 * The inverse, for a document the running game wrote (Keep Simulation Changes): every Enum value (a member name)
 * becomes the member's id and every Structure value is keyed by field id. A name no member has stays as it is.
 */
export function documentValuesForDocument(type: string, payload: unknown, context: RuntimeValueContext): unknown {
  return translateDocumentValues(type, payload, context, "document");
}

/**
 * A document the running game wrote (Keep Simulation Changes), as the document stores it: `captured`'s member names
 * become member ids and its records are keyed by field id (`documentValuesForDocument`), except where the game left a
 * value as Play handed it: there the stored value stays, so a dangling id the game read as the Enum's first member is
 * not turned into that member. Compared in the document's form: `stored` as Play handed it and back. A stored record key
 * that translation left out (a deleted field's, which the game never saw) is kept in a record the game changed.
 * Arrays of records with an `id` (actors, components) are matched by id, others by index.
 */
export function capturedDocumentValues(type: string, captured: unknown, stored: unknown, context: RuntimeValueContext): unknown {
  const translated = documentValuesForDocument(type, captured, context);
  if (translated === captured) return captured;
  const handed = documentValuesForDocument(type, documentValuesForRuntime(type, stored, context), context);
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const keyOf = (entry: unknown) => isRecord(entry) && typeof entry.id === "string" ? entry.id : undefined;
  const merge = (next: unknown, original: unknown, before: unknown, depth: number): unknown => {
    if (same(next, original)) return before;
    if (depth > 64) return next;
    if (Array.isArray(next) && Array.isArray(original) && Array.isArray(before)) {
      const byId = next.every((entry) => keyOf(entry) !== undefined);
      return next.map((entry, index) => {
        const at = byId ? original.findIndex((candidate) => keyOf(candidate) === keyOf(entry)) : index;
        return at < 0 || at >= original.length ? entry : merge(entry, original[at], before[at], depth + 1);
      });
    }
    if (isRecord(next) && isRecord(original) && isRecord(before)) {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(next)) {
        out[key] = Object.hasOwn(original, key) && Object.hasOwn(before, key) ? merge(next[key], original[key], before[key], depth + 1) : next[key];
      }
      // Keys the game never saw: translation for Play left them out.
      for (const key of Object.keys(before)) {
        if (!Object.hasOwn(out, key) && !Object.hasOwn(original, key)) out[key] = before[key];
      }
      return out;
    }
    return next;
  };
  return merge(translated, handed, stored, 0);
}

function translateDocumentValues(type: string, payload: unknown, context: RuntimeValueContext, direction: Direction): unknown {
  if (!isRecord(payload) || !RUNTIME_VALUE_DOCUMENT_TYPES.has(type) || !hasProjectTypes(context)) return payload;
  const enums = context.schemas.enums;
  return mapDocumentTypedValues(payload, walkContext(context), direction === "runtime"
    ? (value, guid) => enumValueForRuntime(value, guid, enums)
    : (value, guid) => enumValueForDocument(value, guid, enums), undefined,
  direction === "runtime" ? runtimeFieldKeys(context.schemas) : DOCUMENT_FROM_RUNTIME_FIELD_KEYS);
}

/** What the stored-value walk reads: Structure and Data Definition fields, Class variables and Blackboard keys. */
export type StoredValueWalkContext = {
  fieldsOf: StructFieldsOf;
  /** A Class's variables, its own and inherited: placed values are keyed by `id`, spawn defaults by `name`. */
  classVariables: (classId: string) => ReadonlyArray<TypedValueSlot & { id?: string; name: string }>;
  blackboardKeys: RuntimeValueContext["blackboardKeys"];
};

function walkContext(context: RuntimeValueContext): StoredValueWalkContext {
  const { structs, dataDefinitions } = context.schemas;
  return {
    fieldsOf: (guid) => dataDefinitions?.[guid]?.fields ?? structs[guid]?.fields,
    classVariables: context.classVariables,
    blackboardKeys: context.blackboardKeys,
  };
}

/** A Save Game field's value type as a typed slot, when the record is one (`type` with its Enum or Structure). */
function saveFieldSlot(record: Record<string, unknown>): TypedValueSlot | null {
  if (typeof record.type !== "string" || typeof record.typeId === "string") return null;
  const typeClassId = typeof record.enumId === "string" ? record.enumId : typeof record.structId === "string" ? record.structId : undefined;
  const keyTypeClassId = typeof record.keyEnumId === "string" ? record.keyEnumId : typeof record.keyStructId === "string" ? record.keyStructId : undefined;
  if (!typeClassId && !keyTypeClassId) return null;
  return {
    typeId: record.type, typeClassId, container: typeof record.container === "string" ? record.container : undefined,
    keyTypeId: typeof record.keyType === "string" ? record.keyType : undefined, keyTypeClassId,
  };
}

/**
 * Every stored Enum value in a document, wherever the formats keep one (see the module comment), replaced by what
 * `visit` returns, and every Structure value there keyed as `keys` says (documents: by field id, left as they are);
 * `onHolder` hears of each record whose value changed (a node, actor, component, field, key or entry). Copy on write:
 * `payload` itself when nothing changed. Documents are recognised by content: a Data Tree by `kind: "dataTree"`, a
 * Behaviour Tree by its `blackboardGuid`, Timeline clips by their tracks. Keyed for the game (`keys.to` is `"name"`), a
 * Data entry also loses its `schema` snapshot, whose field ids the game's schemas do not have.
 */
export function mapDocumentTypedValues(
  payload: unknown,
  context: StoredValueWalkContext,
  visit: EnumValueVisitor,
  onHolder?: (holder: object) => void,
  keys: FieldKeys = DOCUMENT_FIELD_KEYS,
): unknown {
  if (!isRecord(payload)) return payload;
  const document = structuredClone(payload);
  const fieldsOf = context.fieldsOf;
  let changed = false;
  let holder: object = document;
  const set = <K extends string | number>(target: Record<K, unknown>, key: K, slot: TypedValueSlot, slotFieldsOf: StructFieldsOf = fieldsOf) => {
    if (!slotHoldsTypedValues(slot)) return;
    const value = target[key];
    if (value === undefined) return;
    const next = mapTypedValuesInSlot(slot, value, slotFieldsOf, visit, keys);
    if (next === value) return;
    target[key] = next;
    changed = true;
    onHolder?.(holder);
  };
  const actorClassById = new Map<string, string>();
  if (Array.isArray(document.actors)) {
    for (const actor of document.actors) {
      if (isRecord(actor) && typeof actor.id === "string" && typeof actor.classId === "string") actorClassById.set(actor.id, actor.classId);
    }
  }
  const dataTree = document.kind === "dataTree";
  const dataTreeEntries = dataTree && Array.isArray(document.entries) ? document.entries.filter(isRecord) : [];
  const effectiveDefinition = dataTreeDefinitions(dataTreeEntries, typeof document.defaultDefinitionGuid === "string" ? document.defaultDefinitionGuid : null);
  const blackboardKeys = typeof document.blackboardGuid === "string" && Array.isArray(document.nodes)
    ? context.blackboardKeys(document.blackboardGuid) : undefined;
  const walk = (value: unknown, depth: number) => {
    if (depth > 64 || typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    holder = record;
    // Declared defaults: fields, keys, inputs and Save Game fields carry their own type.
    if (Object.hasOwn(record, "defaultValue")) {
      const slot = typeof record.typeId === "string" ? record as TypedValueSlot
        : saveFieldSlot(record) ?? typedValueSlotOfPinType(isRecord(record.type) ? record.type as PinType : undefined);
      if (slot) set(record, "defaultValue", slot);
    }
    if (typeof record.classId === "string") {
      const slots = context.classVariables(record.classId);
      // Placed actors and Class-typed components by member id.
      if (isRecord(record.variables)) {
        const variables = record.variables;
        for (const slot of slots) if (slot.id && Object.hasOwn(variables, slot.id)) set(variables, slot.id, slot);
      } else if (isRecord(record.properties) && !Array.isArray(record.components)) {
        // A Behaviour Tree node of a Class: its properties by variable name.
        const properties = record.properties;
        for (const slot of slots) if (Object.hasOwn(properties, slot.name)) set(properties, slot.name, slot);
      }
      // Actor Switcher entries' spawn defaults, by variable name.
      if (isRecord(record.defaults)) {
        const defaults = record.defaults;
        for (const slot of slots) if (Object.hasOwn(defaults, slot.name)) set(defaults, slot.name, slot);
      }
      if (blackboardKeys && BLACKBOARD_VALUE_NODES.has(record.classId) && isRecord(record.properties)) {
        const properties = record.properties;
        const key = blackboardKeys.find((entry) => entry.name === properties.key);
        const slot = typedValueSlotOfPinType(key?.type);
        if (slot) set(properties, "value", slot);
      }
    }
    // Data entries: a record of their effective Definition (in a Data Tree), else of their schema snapshot.
    if (isRecord(record.values) && typeof record.id === "string" && (dataTree || Array.isArray(record.schema))) {
      const definition = effectiveDefinition.get(record.id);
      const snapshot = Array.isArray(record.schema) ? schemaSlots(record.schema) : undefined;
      if (definition && fieldsOf(definition)) set(record, "values", { typeId: "struct", typeClassId: definition });
      else if (snapshot) {
        const entryGuid = `entry:${record.id}`;
        set(record, "values", { typeId: "struct", typeClassId: entryGuid }, (guid) => guid === entryGuid ? snapshot : fieldsOf(guid));
      }
      if (keys.to === "name" && Object.hasOwn(record, "schema")) {
        delete record.schema;
        changed = true;
      }
    }
    // Timeline event tracks: each key's values by the track's inputs.
    if (Array.isArray(record.inputs) && Array.isArray(record.keys)) {
      const inputs = schemaSlots(record.inputs);
      for (const key of record.keys) {
        if (!isRecord(key) || !isRecord(key.values)) continue;
        holder = key;
        const values = key.values;
        for (const input of inputs) if (Object.hasOwn(values, input.name)) set(values, input.name, input);
      }
    }
    // Timeline property tracks of an Enum Class variable: a placed actor's (a Scene's clip), or a Timeline Clip asset's
    // proxy's Class.
    const tracksClassId = typeof record.actorId === "string" ? actorClassById.get(record.actorId)
      : typeof record.classId === "string" && typeof record.represents === "string" ? record.classId : undefined;
    if (Array.isArray(record.tracks)) {
      const classId = tracksClassId;
      for (const track of classId ? record.tracks : []) {
        if (!isRecord(track) || track.valueType !== "enum" || !isRecord(track.target) || track.target.kind !== "variable" || !Array.isArray(track.keys)) continue;
        const slot = context.classVariables(classId!).find((variable) => variable.name === (track.target as Record<string, unknown>).property);
        if (!slot) continue;
        for (const key of track.keys) if (isRecord(key)) { holder = key; set(key, "Value", slot); }
      }
    }
    for (const child of Object.values(record)) {
      if (typeof child === "object" && child !== null) walk(child, depth + 1);
    }
  };
  walk(document, 0);
  return changed ? document : payload;
}

/**
 * The stored Enum values in a document that name a member their project Enum no longer has (`enum.missing_member`):
 * the same places `documentValuesForRuntime` translates. Values of Class variables on placed actors and components
 * are also reported per actor by `class-variable-value-diagnostics.ts`.
 */
export function missingEnumMembersInDocument(payload: unknown, context: RuntimeValueContext): Array<{ enumGuid: string; value: string }> {
  const found: Array<{ enumGuid: string; value: string }> = [];
  const enums = context.schemas.enums;
  mapDocumentTypedValues(payload, walkContext(context), (value, enumGuid) => {
    if (typeof value !== "string" || value === "" || isEngineEnumGuid(enumGuid)) return value;
    const members = enums[enumGuid]?.members;
    if (members && !members.some((member) => enumMemberId(member) === value) && !found.some((entry) => entry.enumGuid === enumGuid && entry.value === value)) {
      found.push({ enumGuid, value });
    }
    return value;
  });
  return found;
}

/**
 * The stored Structure values in a document that hold a key no field has (a deleted field's, which the game ignores) or
 * a value a retyped field no longer takes (the game uses the field's default): the same places `documentValuesForRuntime`
 * translates. Data entries are left to the Data editor's own issues (`unknown-field`, `type-mismatch`).
 */
export function structValueProblemsInDocument(payload: unknown, context: RuntimeValueContext): StructValueProblem[] {
  const found: StructValueProblem[] = [];
  const walk = walkContext(context);
  const schemas = { structs: { ...context.schemas.structs, ...context.schemas.dataDefinitions } };
  mapDocumentTypedValues(payload, walk, (value) => value, undefined, {
    ...DOCUMENT_FIELD_KEYS,
    visitRecord: (record, structGuid) => {
      if (context.schemas.dataDefinitions?.[structGuid]) return record;
      for (const problem of structValueProblemsIn({ typeId: "struct", typeClassId: structGuid }, record, schemas)) {
        if (problem.structGuid === structGuid && !found.some((entry) => JSON.stringify(entry) === JSON.stringify(problem))) found.push(problem);
      }
      return record;
    },
  });
  return found;
}

/** Each Data Tree entry's Definition: its own, else its parent's, else the tree's default. */
function dataTreeDefinitions(entries: readonly Record<string, unknown>[], treeDefault: string | null): Map<string, string> {
  const byId = new Map(entries.flatMap((entry) => typeof entry.id === "string" ? [[entry.id, entry] as const] : []));
  const resolved = new Map<string, string | null>();
  const resolve = (id: string, depth = 0): string | null => {
    if (resolved.has(id)) return resolved.get(id)!;
    const entry = byId.get(id);
    if (!entry || depth > 256) return null;
    const own = entry.definitionGuid;
    const value = typeof own === "string" ? own : own === null ? null
      : typeof entry.parentId === "string" ? resolve(entry.parentId, depth + 1) : treeDefault;
    resolved.set(id, value);
    return value;
  };
  const out = new Map<string, string>();
  for (const id of byId.keys()) {
    const definition = resolve(id);
    if (definition) out.set(id, definition);
  }
  return out;
}

/** A fingerprint of what the translation reads of project Enums and Structures, for caches of translated documents. */
export function runtimeValueContextKey(context: RuntimeValueContext): string {
  const byGuid = <T,>(entries: Readonly<Record<string, T>>, engine: (guid: string) => boolean) => Object.entries(entries)
    .filter(([guid]) => !engine(guid))
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([
    byGuid(context.schemas.enums, isEngineEnumGuid).map(([guid, schema]) => [guid, schema.members.map((member) => [member.id ?? null, member.name])]),
    byGuid(context.schemas.structs, isEngineStructGuid).map(([guid, schema]) => [guid, schema.fields.map((field) => [field.id, field.name, field.typeId, field.typeClassId ?? null, field.container ?? null])]),
  ]);
}
