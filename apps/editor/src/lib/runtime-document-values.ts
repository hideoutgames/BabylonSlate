/**
 * Raw documents as the game reads them: every stored Enum value (a member id) becomes its member's name, and every
 * stored Structure value (a record keyed by field id) is keyed by field name and every Data Tree Entry holds its entry's
 * current path, before Play or Export hands the document
 * to the runtime, which only ever sees names. One translation for both paths
 * (`play-asset-sources.ts`, `export-game.ts`) so the two cannot drift; compiled graphs translate at codegen instead
 * (`materializeLogicGraph`, `script-compiler.ts`, both through `slotValueForRuntime`).
 *
 * Covered: placed actor and component values (`variables`, by member id), Actor Switcher entry values (`variables`, by
 * member id), declared defaults (Structure, Data Definition and Save Game fields, Blackboard keys, Timeline event
 * inputs), Data Tree entry values (by the entry's schema, else its Definition), Behaviour Tree Set Blackboard and
 * Compare Blackboard Value values (by the key's type), Animation Graph variables' defaults, Timeline Enum keys on
 * Class-variable tracks and event-track key values. Data Tree entries lose their field-id `schema` snapshot on the way to the game, which keys them by name.
 *
 * Class variables are named by member id too, and the game gets the keys its objects keep them under
 * (`classVariableKey`): an Actor Switcher entry's `variables` join its spawn `defaults`, and a Class-variable Timeline
 * track's `target.property` (a member id) becomes the variable's. A value or track whose variable is gone, a value the
 * variable's type no longer takes and a track whose value type no longer matches its variable never reach the game;
 * documents keep them (they are reported).
 */
import { holdsBlackboardValue } from "@haptic/behaviour-tree/catalog";
import { walkAncestry } from "@haptic/editor-kit";
import { CODE_ASSET_TYPE, ENGINE_DATA_TREE_ENTRY_STRUCT_ID, classIdForAssetPath, classVariableKey, inheritedDataDefinition, setOwnValue, timelineValueTypeFor, type DataAssetCatalogEntry, type GraphClassMember } from "@haptic/core";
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
  documentFromRuntimeFieldKeys,
  missingDataEntryOf,
  type MissingDataEntry,
  runtimeFieldKeys,
  isEngineStructGuid,
  valueFitsSlot,
  structValueProblemsIn,
  type StructValueProblem,
  slotValueForDocument,
  slotValueForRuntime,
  structFieldKey,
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
  schemas: Pick<TypeSchemas, "enums" | "structs" | "dataDefinitions" | "dataEntryPaths">;
  /** The variables a Class has, its own and its ancestors'. */
  classVariables: (classId: string) => readonly RuntimeVariableSlot[];
  /** Whether the Class is a project Class (graph or Code) the context reads: only then is a member id it lacks dangling. */
  knowsClass: (classId: string) => boolean;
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
    knowsClass: (classId) => Boolean(input.classGraph(classId)),
    blackboardKeys: (guid) => {
      const document = input.blackboard?.(guid);
      const keys = isRecord(document) && Array.isArray(document.keys) ? document.keys : undefined;
      return keys?.filter((key): key is { name: string; type?: PinType } => isRecord(key) && typeof key.name === "string");
    },
  };
}

/** The asset types a translation context reads (`runtimeValueContextFromAssets`). */
export const RUNTIME_VALUE_CONTEXT_TYPES: ReadonlySet<string> = new Set(["Enum", "Structure", "DataDefinition", "DataTree", "Class", CODE_ASSET_TYPE, "Blackboard"]);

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
 * Definition, Data Tree, Class and Blackboard the project has, as stored or as their open tabs hold them.
 */
export function runtimeValueContextFromAssets(
  assets: readonly RuntimeValueAsset[],
  classGraph: (payload: Record<string, unknown>) => ClassMembers,
): RuntimeValueContext {
  const catalog: DataAssetCatalogEntry[] = assets.flatMap((asset) =>
    asset.type === "Enum" || asset.type === "Structure" || asset.type === "DataDefinition" || asset.type === "DataTree"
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

/** Whether any project Enum, Structure or Data Tree is known: without one there is no member, field or entry id to translate. */
function hasProjectTypes(context: RuntimeValueContext): boolean {
  return context.schemas.dataEntryPaths !== undefined
    || Object.keys(context.schemas.enums).some((guid) => !isEngineEnumGuid(guid))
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
  "TimelineClip2D", "TimelineClip3D", "AnimationGraph3D", "AnimationGraph2D", "ActorDefaults", "Prefab",
]);

/**
 * `payload` (an asset document of `type`) with every stored Enum value as the game reads it, the member's name, and
 * every Structure value keyed by field name (a key no field has is left out). The input is never changed; a document
 * without any is returned as it is. `onDataTreeEntry` hears the path of each Data Tree Entry the game is handed: all that
 * the result takes from the project's Data Trees, for a cache of it beside `runtimeValueContextKey`.
 */
export function documentValuesForRuntime(type: string, payload: unknown, context: RuntimeValueContext, onDataTreeEntry?: (path: string) => void): unknown {
  return translateDocumentValues(type, payload, context, "runtime", onDataTreeEntry);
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
  const played = documentValuesForRuntime(type, stored, context);
  // Neither translation had anything to change, so the game saw the document as it is stored.
  if (translated === captured && played === stored) return captured;
  const handed = documentValuesForDocument(type, played, context);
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
      // A Data Tree Entry is one value: the stored entry's id does not belong to the entry the game chose.
      if (typeof before.Tree === "string" && typeof before.Entry === "string" && Object.hasOwn(before, "EntryId")) return next;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(next)) {
        setOwnValue(out, key, Object.hasOwn(original, key) && Object.hasOwn(before, key) ? merge(next[key], original[key], before[key], depth + 1) : next[key]);
      }
      // Keys the game never saw: translation for Play left them out.
      for (const key of Object.keys(before)) {
        if (!Object.hasOwn(out, key) && !Object.hasOwn(original, key)) setOwnValue(out, key, before[key]);
      }
      return out;
    }
    return next;
  };
  return merge(translated, handed, stored, 0);
}

function translateDocumentValues(type: string, payload: unknown, context: RuntimeValueContext, direction: Direction, onDataTreeEntry?: (path: string) => void): unknown {
  if (!isRecord(payload) || !RUNTIME_VALUE_DOCUMENT_TYPES.has(type) || (!hasProjectTypes(context) && !holdsClassVariableReferences(payload))) return payload;
  const enums = context.schemas.enums;
  return mapDocumentTypedValues(payload, walkContext(context), direction === "runtime"
    ? (value, guid) => enumValueForRuntime(value, guid, enums)
    : (value, guid) => enumValueForDocument(value, guid, enums), undefined,
  direction === "runtime" ? runtimeFieldKeys(context.schemas, onDataTreeEntry) : documentFromRuntimeFieldKeys(context.schemas));
}

/**
 * Whether a document names Class variables by member id outside `variables` records the runtime resolves itself: an
 * Actor Switcher entry's values or a Class-variable Timeline track. Such a document is translated even in a project
 * without Enums or Structures.
 */
function holdsClassVariableReferences(value: unknown, depth = 0): boolean {
  if (depth > 64 || typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return value.some((entry) => holdsClassVariableReferences(entry, depth + 1));
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.sceneLayerActors) && record.sceneLayerActors.some((entry) => isRecord(entry) && isRecord(entry.variables))) return true;
  if (isRecord(record.target) && record.target.kind === "variable" && Array.isArray(record.keys)) return true;
  return Object.values(record).some((child) => holdsClassVariableReferences(child, depth + 1));
}

/** What the stored-value walk reads: Structure and Data Definition fields, Class variables and Blackboard keys. */
export type StoredValueWalkContext = {
  fieldsOf: StructFieldsOf;
  /** A Class's variables, its own and inherited, by `id` (the id-less rule: an engine variable without one by `name`). */
  classVariables: (classId: string) => ReadonlyArray<TypedValueSlot & { id?: string; name: string }>;
  /** Whether a member id the Class lacks is dangling (a project Class); otherwise its references are left alone. */
  knowsClass?: (classId: string) => boolean;
  blackboardKeys: RuntimeValueContext["blackboardKeys"];
  /**
   * When the document is a Class graph: its parent Class, whose variables its Class Defaults (`classDefaults`, by member
   * id) hold values of. Without it a Class's Class Defaults are not walked.
   */
  classDefaultsClassId?: string | null;
  /** Data entries are read field by field, so each value's place names its field, though records are visited too. */
  entryFieldPlaces?: boolean;
  /** Hears where each stored value is, just before the walk visits the Enum values in it. */
  onSlot?: (location: StoredValueLocation) => void;
};

/**
 * Where a stored value is, by display names (`parts`, outermost first: a clip, an actor or track, then the variable,
 * field, key or input). `variable`: a placed actor's, component's or Actor Switcher entry's Class variable value;
 * `classDefault`: a Class Default; `default`: a declared default (a Structure, Data Definition or Save Game field, a
 * Blackboard key, a Class variable, a Timeline event input); `blackboardValue`: a Behaviour Tree node's value for a key;
 * `dataEntry`: a Data entry's values; `eventKey`: a Timeline event-track key's value for an input; `timelineKey`: a
 * Timeline key of a Class-variable track.
 */
export type StoredValueLocation = {
  kind: "variable" | "classDefault" | "default" | "blackboardValue" | "dataEntry" | "eventKey" | "timelineKey";
  parts: string[];
};

function named(...parts: unknown[]): string[] {
  return parts.filter((part): part is string => typeof part === "string" && part.trim() !== "");
}

/** A Class variable's identity in documents: its member id, else (an engine variable) its name. */
function variableKey(slot: { id?: string; name: string }): string {
  return slot.id ?? slot.name;
}

/** The key the running game keeps the variable's value under. */
const runtimeKey = (slot: { name: string }): string => classVariableKey(slot.name);

function walkContext(context: RuntimeValueContext): StoredValueWalkContext {
  const { structs, dataDefinitions } = context.schemas;
  return {
    fieldsOf: (guid) => dataDefinitions?.[guid]?.fields ?? structs[guid]?.fields,
    classVariables: context.classVariables,
    knowsClass: context.knowsClass,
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
 * Data entry also loses its `schema` snapshot, whose field ids the game's schemas do not have, Actor Switcher entries'
 * `variables` join their `defaults` by name, and Class-variable tracks name their variable (a track or value the game
 * cannot take is left out). From the game (`keys.from` is `"name"`), both go back to member ids.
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
  return walkDocumentTypedValues(document, context, visit, onHolder, keys) ? document : payload;
}

/**
 * The same walk for a reader: `visit` and `keys.visitRecord` hear every value and the document is left alone, so it is
 * not copied first. The checks of an open Scene run on every edit, where copying it would cost most of their time.
 */
function readDocumentTypedValues(payload: unknown, context: StoredValueWalkContext, visit: (...args: Parameters<EnumValueVisitor>) => void, visitRecord?: FieldKeys["visitRecord"]): void {
  if (!isRecord(payload)) return;
  walkDocumentTypedValues(payload, context, (...args) => { visit(...args); return args[0]; }, undefined, { ...DOCUMENT_FIELD_KEYS, visitRecord }, true);
}

/** `mapDocumentTypedValues` on `document` itself, whose changed values are replaced in place unless `readOnly`; whether any was. */
function walkDocumentTypedValues(
  document: Record<string, unknown>,
  context: StoredValueWalkContext,
  visit: EnumValueVisitor,
  onHolder: ((holder: object) => void) | undefined,
  keys: FieldKeys,
  readOnly = false,
): boolean {
  const fieldsOf = context.fieldsOf;
  let changed = false;
  let holder: object = document;
  const set = <K extends string | number>(target: Record<K, unknown>, key: K, slot: TypedValueSlot, location: StoredValueLocation,
    slotFieldsOf: StructFieldsOf = fieldsOf) => {
    if (!slotHoldsTypedValues(slot)) return;
    const value = target[key];
    if (value === undefined) return;
    context.onSlot?.(location);
    const next = mapTypedValuesInSlot(slot, value, slotFieldsOf, visit, keys);
    if (next === value || readOnly) return;
    target[key] = next;
    changed = true;
    onHolder?.(holder);
  };
  const actorClassById = new Map<string, string>();
  const actorNameById = new Map<string, string>();
  if (Array.isArray(document.actors)) {
    for (const actor of document.actors) {
      if (isRecord(actor) && typeof actor.id === "string" && typeof actor.classId === "string") actorClassById.set(actor.id, actor.classId);
      if (isRecord(actor) && typeof actor.id === "string" && typeof actor.name === "string") actorNameById.set(actor.id, actor.name);
    }
  }
  const dataTree = document.kind === "dataTree";
  const dataTreeEntries = dataTree && Array.isArray(document.entries) ? document.entries.filter(isRecord) : [];
  const effectiveDefinition = dataTreeDefinitions(dataTreeEntries, typeof document.defaultDefinitionGuid === "string" ? document.defaultDefinitionGuid : null);
  const blackboardKeys = typeof document.blackboardGuid === "string" && Array.isArray(document.nodes)
    ? context.blackboardKeys(document.blackboardGuid) : undefined;
  const toGame = keys.to === "name" && keys.from === "id";
  const fromGame = keys.from === "name" && keys.to === "id";
  const switcherEntries = new WeakSet<object>();
  /** The game's spawn values of an Actor Switcher entry: `defaults`, Class variables among them by the key an object keeps them under. */
  const switcherEntryForGame = (entry: Record<string, unknown>, classId: string) => {
    if (!isRecord(entry.variables)) return;
    const variables = entry.variables;
    const defaults: Record<string, unknown> = isRecord(entry.defaults) ? { ...entry.defaults } : {};
    for (const slot of context.classVariables(classId)) {
      const key = variableKey(slot);
      // A value its retyped variable no longer takes leaves the variable's default (`member.value_type_mismatch`).
      if (Object.hasOwn(variables, key) && valueFitsSlot(slot, variables[key])) defaults[runtimeKey(slot)] = variables[key];
    }
    entry.defaults = defaults;
    delete entry.variables;
    changed = true;
    onHolder?.(entry);
  };
  /** An entry the game holds, as documents store it: its Class variables' values move from `defaults` to `variables`. */
  const switcherEntryFromGame = (entry: Record<string, unknown>, classId: string) => {
    if (!isRecord(entry.defaults)) return;
    const defaults: Record<string, unknown> = { ...entry.defaults };
    const variables: Record<string, unknown> = isRecord(entry.variables) ? { ...entry.variables } : {};
    let moved = false;
    for (const slot of context.classVariables(classId)) {
      const key = runtimeKey(slot);
      if (!slot.id || !Object.hasOwn(defaults, key)) continue;
      variables[slot.id] = defaults[key];
      delete defaults[key];
      moved = true;
    }
    if (!moved) return;
    entry.defaults = defaults;
    entry.variables = variables;
    changed = true;
    onHolder?.(entry);
  };
  /** `clip`: the name of the Scene Timeline Clip being walked, for locations. */
  const walk = (value: unknown, depth: number, clip?: string) => {
    if (depth > 64 || typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, depth + 1, clip);
      return;
    }
    const record = value as Record<string, unknown>;
    holder = record;
    if (typeof record.name === "string" && Array.isArray(record.objects) && Array.isArray(record.eventTracks)) clip = record.name;
    // Declared defaults: fields, keys, inputs and Save Game fields carry their own type.
    if (Object.hasOwn(record, "defaultValue")) {
      const slot = typeof record.typeId === "string" ? record as TypedValueSlot
        : saveFieldSlot(record) ?? typedValueSlotOfPinType(isRecord(record.type) ? record.type as PinType : undefined);
      if (slot) set(record, "defaultValue", slot, { kind: "default", parts: named(record.name) });
    }
    // A Class graph's Class Defaults: values of its parent's variables, by member id.
    if (record === document && context.classDefaultsClassId && isRecord(record.classDefaults)) {
      const classDefaults = record.classDefaults;
      holder = classDefaults;
      for (const slot of context.classVariables(context.classDefaultsClassId)) {
        if (slot.id && Object.hasOwn(classDefaults, slot.id)) set(classDefaults, slot.id, slot, { kind: "classDefault", parts: named(slot.name) });
      }
    }
    holder = record;
    // Actor Switcher entries: `{ classId, defaults, variables }` in a Switcher's `sceneLayerActors`.
    if (Array.isArray(record.sceneLayerActors)) for (const entry of record.sceneLayerActors) if (isRecord(entry)) switcherEntries.add(entry);
    const switcherEntry = switcherEntries.has(record) && typeof record.classId === "string";
    if (switcherEntry && fromGame) switcherEntryFromGame(record, record.classId as string);
    if (typeof record.classId === "string") {
      const slots = context.classVariables(record.classId);
      // Placed actors and Class-typed components by member id.
      if (isRecord(record.variables)) {
        const variables = record.variables;
        for (const slot of slots) {
          if (slot.id && Object.hasOwn(variables, slot.id)) set(variables, slot.id, slot, { kind: "variable", parts: named(record.name, slot.name) });
        }
      }
      if (blackboardKeys && holdsBlackboardValue(record.classId) && isRecord(record.properties)) {
        const properties = record.properties;
        const key = blackboardKeys.find((entry) => entry.name === properties.key);
        const slot = typedValueSlotOfPinType(key?.type);
        if (slot) set(properties, "value", slot, { kind: "blackboardValue", parts: named(properties.key) });
      }
      holder = record;
      if (switcherEntry && toGame) switcherEntryForGame(record, record.classId);
    }
    // Data entries: a record of their effective Definition (in a Data Tree), else of their schema snapshot.
    if (isRecord(record.values) && typeof record.id === "string" && (dataTree || Array.isArray(record.schema))) {
      const definition = effectiveDefinition.get(record.id);
      const snapshot = Array.isArray(record.schema) ? schemaSlots(record.schema) : undefined;
      const entryName = typeof record.name === "string" ? record.name : record.id;
      const entry: StoredValueLocation = { kind: "dataEntry", parts: named(entryName) };
      const entryGuid = `entry:${record.id}`;
      const entryFieldsOf: StructFieldsOf = (guid) => guid === entryGuid ? snapshot : fieldsOf(guid);
      const entryFields = definition && fieldsOf(definition) ? fieldsOf(definition) : snapshot;
      if (entryFields && keys.from === "id" && keys.to === "id" && (!keys.visitRecord || context.entryFieldPlaces) && !keys.missingField && isRecord(record.values)) {
        // Read as stored, field by field, so each value's place names its field (`Units › Scout › Team`).
        const values = record.values;
        for (const field of entryFields) {
          const key = structFieldKey(field);
          if (Object.hasOwn(values, key)) set(values, key, field, { kind: "dataEntry", parts: named(entryName, field.name) }, entryFieldsOf);
        }
      } else if (definition && fieldsOf(definition)) set(record, "values", { typeId: "struct", typeClassId: definition }, entry);
      else if (snapshot) set(record, "values", { typeId: "struct", typeClassId: entryGuid }, entry, entryFieldsOf);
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
        for (const input of inputs) {
          if (Object.hasOwn(values, input.name)) set(values, input.name, input, { kind: "eventKey", parts: named(clip, record.name, input.name) });
        }
      }
    }
    // Timeline property tracks of an Enum Class variable: a placed actor's (a Scene's clip), or a Timeline Clip asset's
    // proxy's Class.
    const tracksClassId = typeof record.actorId === "string" ? actorClassById.get(record.actorId)
      : typeof record.classId === "string" && typeof record.represents === "string" ? record.classId : undefined;
    if (Array.isArray(record.tracks) && tracksClassId) {
      const slots = context.classVariables(tracksClassId);
      const dangling = context.knowsClass?.(tracksClassId) === true;
      const kept: unknown[] = [];
      for (const track of record.tracks) {
        if (!isRecord(track) || !isRecord(track.target) || track.target.kind !== "variable") {
          kept.push(track);
          continue;
        }
        const target = track.target;
        const slot = fromGame
          ? slots.find((variable) => runtimeKey(variable) === target.property)
          : slots.find((variable) => variableKey(variable) === target.property);
        // The game never animates a variable that is gone, or one whose type no longer matches the track's.
        const animates = slot && (slot.container ?? "single") === "single" && timelineValueTypeFor(slot.typeId) === track.valueType;
        if (toGame && !animates && (slot || dangling)) {
          changed = true;
          continue;
        }
        kept.push(track);
        if (!slot) continue;
        if (track.valueType === "enum" && Array.isArray(track.keys)) {
          const owner = typeof record.actorId === "string" ? actorNameById.get(record.actorId) : record.name;
          for (const key of track.keys) {
            if (isRecord(key)) { holder = key; set(key, "Value", slot, { kind: "timelineKey", parts: named(clip, owner, slot.name) }); }
          }
        }
        const property = toGame ? runtimeKey(slot) : fromGame ? variableKey(slot) : target.property;
        if (property !== target.property) {
          track.target = { ...target, property };
          changed = true;
          onHolder?.(track);
        }
      }
      if (kept.length !== record.tracks.length) record.tracks = kept;
    }
    for (const child of Object.values(record)) {
      if (typeof child === "object" && child !== null) walk(child, depth + 1, clip);
    }
  };
  walk(document, 0);
  return changed;
}

/** A stored Enum value naming a member its project Enum no longer has, and where it is. */
export type MissingEnumMember = { enumGuid: string; value: string; location: StoredValueLocation };

/**
 * The stored Enum values in a document that name a member their project Enum no longer has (`enum.missing_member`),
 * once per place (a value, a Timeline key, a Data entry) and Enum: the same places `documentValuesForRuntime`
 * translates, and a Class graph's Class Defaults with `classDefaultsClassId`. Engine Enums keep names, so their values
 * are never dangling; a Map keyed by an Enum has each key checked as a value of it.
 */
export function missingEnumMembersInDocument(
  payload: unknown,
  context: RuntimeValueContext,
  options: { classDefaultsClassId?: string | null } = {},
): MissingEnumMember[] {
  const found: MissingEnumMember[] = [];
  const enums = context.schemas.enums;
  let location: StoredValueLocation = { kind: "default", parts: [] };
  const where = (entry: StoredValueLocation) => `${entry.kind}\0${entry.parts.join("\0")}`;
  readDocumentTypedValues(payload, { ...walkContext(context), classDefaultsClassId: options.classDefaultsClassId, onSlot: (next) => { location = next; } },
    (value, enumGuid) => {
      if (typeof value !== "string" || value === "" || isEngineEnumGuid(enumGuid)) return;
      const members = enums[enumGuid]?.members;
      if (members && !members.some((member) => enumMemberId(member) === value)
        && !found.some((entry) => entry.enumGuid === enumGuid && where(entry.location) === where(location))) {
        found.push({ enumGuid, value, location });
      }
    });
  return found;
}

/** What one walk over a document's Structure records finds (`storedRecordProblemsInDocument`). */
export type StoredRecordProblems = {
  structs: Array<StructValueProblem & { location: StoredValueLocation }>;
  dataEntries: Array<MissingDataEntry & { location: StoredValueLocation }>;
  /** Whether the document holds a Data Tree Entry value: only then do the project's Data Trees decide these problems. */
  holdsDataTreeEntries: boolean;
};

/**
 * The stored Structure values in a document that hold a key no field has (a deleted field's, which the game ignores) or
 * a value a retyped field no longer takes (the game uses the field's default), and its Data Tree Entry values whose tree
 * has the entry neither by id nor by path (`data.missing_entry`, once per place and entry): the same places
 * `documentValuesForRuntime` translates. Data entries' fields are left to the Data editor's own issues (`unknown-field`,
 * `type-mismatch`).
 */
export function storedRecordProblemsInDocument(payload: unknown, context: RuntimeValueContext): StoredRecordProblems {
  const structs: StoredRecordProblems["structs"] = [];
  const dataEntries = new Map<string, StoredRecordProblems["dataEntries"][number]>();
  let holdsDataTreeEntries = false;
  let location: StoredValueLocation = { kind: "default", parts: [] };
  const walk = { ...walkContext(context), entryFieldPlaces: true, onSlot: (next: StoredValueLocation) => { location = next; } };
  const schemas = { structs: { ...context.schemas.structs, ...context.schemas.dataDefinitions } };
  readDocumentTypedValues(payload, walk, () => {}, (record, structGuid) => {
    if (structGuid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) {
      holdsDataTreeEntries = true;
      const missing = missingDataEntryOf(record, context.schemas);
      if (missing) dataEntries.set(JSON.stringify([location, missing.treeGuid, missing.path]), { ...missing, location });
      return record;
    }
    if (context.schemas.dataDefinitions?.[structGuid]) return record;
    // A Data entry's Structure problems are named by the entry, whose field the Data editor shows.
    const at = location.kind === "dataEntry" ? { ...location, parts: location.parts.slice(0, -1) } : location;
    for (const problem of structValueProblemsIn({ typeId: "struct", typeClassId: structGuid }, record, schemas)) {
      if (problem.structGuid === structGuid && !structs.some((entry) => JSON.stringify({ ...entry, location: undefined }) === JSON.stringify(problem))) {
        structs.push({ ...problem, location: at });
      }
    }
    return record;
  });
  return { structs, dataEntries: [...dataEntries.values()], holdsDataTreeEntries };
}

/** Each Data Tree entry's Definition: its own, else the nearest ancestor's that has one (None is passed), else the tree's default. */
function dataTreeDefinitions(entries: readonly Record<string, unknown>[], treeDefault: string | null): Map<string, string> {
  const byId = new Map(entries.flatMap((entry) => typeof entry.id === "string" ? [[entry.id, entry] as const] : []));
  const parentOf = (entry: Record<string, unknown>) => typeof entry.parentId === "string" ? byId.get(entry.parentId) : undefined;
  const out = new Map<string, string>();
  for (const [id, entry] of byId) {
    const own = entry.definitionGuid;
    const definition = typeof own === "string" ? own : own === null ? null
      : inheritedDataDefinition(parentOf(entry), (ancestor) => ancestor.definitionGuid, parentOf, treeDefault);
    if (definition) out.set(id, definition);
  }
  return out;
}

/**
 * A fingerprint of what the translation reads of project Enums and Structures, for caches of translated documents. Data
 * Trees are left out: a cache adds what its documents took from them (`onDataTreeEntry`, `dataEntryPathsDigest`), so a
 * renamed entry leaves every other document's result in place.
 */
export function runtimeValueContextKey(context: RuntimeValueContext): string {
  const byGuid = <T,>(entries: Readonly<Record<string, T>>, engine: (guid: string) => boolean) => Object.entries(entries)
    .filter(([guid]) => !engine(guid))
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([
    byGuid(context.schemas.enums, isEngineEnumGuid).map(([guid, schema]) => [guid, schema.members.map((member) => [member.id ?? null, member.name])]),
    byGuid(context.schemas.structs, isEngineStructGuid).map(([guid, schema]) => [guid, schema.fields.map((field) => [field.id, field.name, field.typeId, field.typeClassId ?? null, field.container ?? null])]),
  ]);
}
