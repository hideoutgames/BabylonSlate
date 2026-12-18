/**
 * Raw documents as the game reads them: every stored Enum value (a member id) becomes its member's name before Play
 * or Export hands the document to the runtime, which only ever sees names. One translation for both paths
 * (`play-asset-sources.ts`, `export-game.ts`) so the two cannot drift; compiled graphs translate at codegen instead
 * (`materializeLogicGraph`, `script-compiler.ts`, both through `slotValueForRuntime`).
 *
 * Covered: placed actor and component values (`variables`, by member id), Actor Switcher entry spawn `defaults` (by
 * variable name), declared defaults (Structure, Data Definition and Save Game fields, Blackboard keys, Timeline event
 * inputs), Data Tree entry values (by the entry's schema, else its Definition), Behaviour Tree Set Blackboard and
 * Compare Blackboard Value values (by the key's type), Timeline Enum keys on Class-variable tracks and event-track key
 * values. Structure values are keyed by field name here; (f2) changes the field lookup in `mapEnumValuesInSlot`
 * and adds the record-key translation beside these Enum visits.
 */
import { walkAncestry } from "@haptic/editor-kit";
import { CODE_ASSET_TYPE, classIdForAssetPath, type DataAssetCatalogEntry, type GraphClassMember } from "@haptic/core";
import {
  dataTypeSchemas,
  enumValueSlotOfPinType,
  isEngineEnumGuid,
  slotMayHoldEnum,
  enumMemberId,
  enumValueForDocument,
  enumValueForRuntime,
  mapEnumValuesInSlot,
  slotValueForDocument,
  slotValueForRuntime,
  type EnumValueSlot,
  type EnumValueVisitor,
  type StructFieldsOf,
  type PinType,
  type TypeSchemas,
} from "@haptic/scripting";

/** A Class variable as a typed slot: its member id and name with its type. */
export type RuntimeVariableSlot = EnumValueSlot & { id: string; name: string };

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

/** Whether any project Enum is known: without one there is no member id to translate. */
function hasProjectEnums(context: RuntimeValueContext): boolean {
  return Object.keys(context.schemas.enums).some((guid) => !isEngineEnumGuid(guid));
}

function schemaSlots(rows: unknown): Array<EnumValueSlot & { name: string }> {
  return Array.isArray(rows) ? rows.filter((row): row is EnumValueSlot & { name: string } => isRecord(row) && typeof row.name === "string") : [];
}

type Direction = "runtime" | "document";

function slotValue(direction: Direction, slot: EnumValueSlot, value: unknown, schemas: RuntimeValueContext["schemas"]): unknown {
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

/** Document types that can hold stored Enum values the runtime reads raw (`ActorDefaults` and `Prefab` are a compiled Class's). */
export const RUNTIME_VALUE_DOCUMENT_TYPES: ReadonlySet<string> = new Set([
  "Scene", "SceneLayer", "DataTree", "DataDefinition", "Structure", "Blackboard", "BehaviourTree",
  "TimelineClip2D", "TimelineClip3D", "ActorDefaults", "Prefab",
]);

const BLACKBOARD_VALUE_NODES: ReadonlySet<string> = new Set([
  "bt.task.setBlackboard", "bt.service.setBlackboard", "bt.decorator.compareBlackboardValue",
]);

/**
 * `payload` (an asset document of `type`) with every stored Enum value as the game reads it: the member's name. The
 * input is never changed; a document without any is returned as it is.
 */
export function documentValuesForRuntime(type: string, payload: unknown, context: RuntimeValueContext): unknown {
  return translateDocumentValues(type, payload, context, "runtime");
}

/**
 * The inverse, for a document the running game wrote (Keep Simulation Changes): every Enum value (a member name)
 * becomes the member's id. A name no member has stays as it is.
 */
export function documentValuesForDocument(type: string, payload: unknown, context: RuntimeValueContext): unknown {
  return translateDocumentValues(type, payload, context, "document");
}

/**
 * A document the running game wrote (Keep Simulation Changes), as the document stores it: `captured`'s member names
 * become member ids (`documentValuesForDocument`), except where the game left a value as Play handed it: there the
 * stored value stays, so a dangling id the game read as the Enum's first member is not turned into that member.
 * Arrays of records with an `id` (actors, components) are matched by id, others by index.
 */
export function capturedDocumentValues(type: string, captured: unknown, stored: unknown, context: RuntimeValueContext): unknown {
  const translated = documentValuesForDocument(type, captured, context);
  if (translated === captured) return captured;
  const handed = documentValuesForRuntime(type, stored, context);
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const keyOf = (entry: unknown) => isRecord(entry) && typeof entry.id === "string" ? entry.id : undefined;
  const merge = (game: unknown, next: unknown, original: unknown, before: unknown, depth: number): unknown => {
    if (same(game, original)) return before;
    if (depth > 64) return next;
    if (Array.isArray(game) && Array.isArray(next) && Array.isArray(original) && Array.isArray(before)) {
      const byId = game.every((entry) => keyOf(entry) !== undefined);
      return game.map((entry, index) => {
        const at = byId ? original.findIndex((candidate) => keyOf(candidate) === keyOf(entry)) : index;
        return at < 0 || at >= original.length ? next[index] : merge(entry, next[index], original[at], before[at], depth + 1);
      });
    }
    if (isRecord(game) && isRecord(next) && isRecord(original) && isRecord(before)) {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(next)) {
        out[key] = Object.hasOwn(original, key) && Object.hasOwn(before, key)
          ? merge(game[key], next[key], original[key], before[key], depth + 1) : next[key];
      }
      return out;
    }
    return next;
  };
  return merge(captured, translated, handed, stored, 0);
}

function translateDocumentValues(type: string, payload: unknown, context: RuntimeValueContext, direction: Direction): unknown {
  if (!isRecord(payload) || !RUNTIME_VALUE_DOCUMENT_TYPES.has(type) || !hasProjectEnums(context)) return payload;
  const enums = context.schemas.enums;
  return mapDocumentEnumValues(payload, walkContext(context), direction === "runtime"
    ? (value, guid) => enumValueForRuntime(value, guid, enums)
    : (value, guid) => enumValueForDocument(value, guid, enums));
}

/** What the stored-value walk reads: Structure and Data Definition fields, Class variables and Blackboard keys. */
export type StoredValueWalkContext = {
  fieldsOf: StructFieldsOf;
  /** A Class's variables, its own and inherited: placed values are keyed by `id`, spawn defaults by `name`. */
  classVariables: (classId: string) => ReadonlyArray<EnumValueSlot & { id?: string; name: string }>;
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
function saveFieldSlot(record: Record<string, unknown>): EnumValueSlot | null {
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
 * `visit` returns; `onHolder` hears of each record whose value changed (a node, actor, component, field, key or
 * entry). Copy on write: `payload` itself when nothing changed. Documents are recognised by content: a Data Tree by
 * `kind: "dataTree"`, a Behaviour Tree by its `blackboardGuid`, Timeline clips by their tracks.
 */
export function mapDocumentEnumValues(
  payload: unknown,
  context: StoredValueWalkContext,
  visit: EnumValueVisitor,
  onHolder?: (holder: object) => void,
): unknown {
  if (!isRecord(payload)) return payload;
  const document = structuredClone(payload);
  const fieldsOf = context.fieldsOf;
  let changed = false;
  let holder: object = document;
  const set = <K extends string | number>(target: Record<K, unknown>, key: K, slot: EnumValueSlot) => {
    if (!slotMayHoldEnum(slot)) return;
    const value = target[key];
    if (value === undefined) return;
    const next = mapEnumValuesInSlot(slot, value, fieldsOf, visit);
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
      const slot = typeof record.typeId === "string" ? record as EnumValueSlot
        : saveFieldSlot(record) ?? enumValueSlotOfPinType(isRecord(record.type) ? record.type as PinType : undefined);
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
        const slot = enumValueSlotOfPinType(key?.type);
        if (slot) set(properties, "value", slot);
      }
    }
    // Data entries: by their schema snapshot, else (in a Data Tree) their effective Definition.
    if (isRecord(record.values) && typeof record.id === "string" && (dataTree || Array.isArray(record.schema))) {
      const values = record.values;
      const definition = effectiveDefinition.get(record.id);
      const slots = Array.isArray(record.schema) ? schemaSlots(record.schema) : definition ? fieldsOf(definition) ?? [] : [];
      for (const slot of slots) if (Object.hasOwn(values, slot.name)) set(values, slot.name, slot);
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
  mapDocumentEnumValues(payload, walkContext(context), (value, enumGuid) => {
    if (typeof value !== "string" || value === "" || isEngineEnumGuid(enumGuid)) return value;
    const members = enums[enumGuid]?.members;
    if (members && !members.some((member) => enumMemberId(member) === value) && !found.some((entry) => entry.enumGuid === enumGuid && entry.value === value)) {
      found.push({ enumGuid, value });
    }
    return value;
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

/** A fingerprint of what the translation reads of project Enums, for caches of translated documents. */
export function runtimeValueContextKey(context: RuntimeValueContext): string {
  return JSON.stringify(Object.entries(context.schemas.enums)
    .filter(([guid]) => !isEngineEnumGuid(guid))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([guid, schema]) => [guid, schema.members.map((member) => [member.id ?? null, member.name])]));
}
