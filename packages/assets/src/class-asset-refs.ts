import { holdsBlackboardValue } from "@haptic/behaviour-tree/catalog";
import { namesCodeClass, renameCodeClassName } from "@haptic/core";
import {
  isDataAssetPayload, isDataGraphNodePayload, mapClassRefText, mapDataAssetReferences, mapDataGraphLiteralReferences,
  mapDataGraphReferences, mapFieldValue, type DataDefinitionFieldsResolver, type ReferenceMapper,
} from "./data-asset-refs";

export interface ClassAssetReference {
  guid: string;
  classId: string;
}

export interface ClassAssetReplacement extends ClassAssetReference {
  replacement: ClassAssetReference | null;
}

type Row = Record<string, unknown>;

/** What types the values a document stores apart from their declaration. A value whose type is not known here is left as it is. */
export interface StoredValueTypes {
  /** A Structure's or Data Definition's fields, by guid. */
  definitionFields?: DataDefinitionFieldsResolver;
  /** The variables a Class has, its own and inherited, by class id: instances hold values of them by member id. */
  classVariables?: (classId: string) => readonly unknown[];
  /** The parent of the Class the document is, whose variables its Class Defaults hold values of. */
  parentClass?: string | null;
  /** A node's pins, from the host's node catalog. */
  graphPins?: (type: string, properties: Row) => ReadonlyArray<{ id: string; type?: unknown }> | undefined;
  /** A Blackboard's keys, by guid: a Behaviour Tree's nodes hold values of them. */
  blackboardKeys?: (guid: string) => ReadonlyArray<{ name: string; type?: unknown }> | undefined;
  /**
   * For a Code asset, whether code names the Class of a guid by its class id, as it names a graph Class; a Code class
   * is named as its own source declares it, which a rename of its asset leaves alone.
   */
  codeNamesClass?: (guid: string) => boolean;
}

/** Fields that hold a Class id in every document, whatever holds them. */
const CLASS_FIELDS = new Set([
  "class", "classId", "classRef", "actorClass", "componentClass", "componentClassId", "parentClassId",
  "sceneActorClassId", "sceneComponentClassId", "timelineProxyClassId",
  "typeClassId", "keyTypeClassId", "valueTypeClassId", "parentClass",
  "gameInstanceClass", "editorUtilityObjects", "layerActorClassId", "itemClassId", "sceneLayerActors",
]);

type PinTypes = ReadonlyMap<string, Row>;
const NO_PINS: PinTypes = new Map();

function isRow(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Rewrites Class identifiers once: in the fields that hold one, in values typed as one and in a Code asset's source
 * (`renameCodeClassName`), without matching display names or other strings, and preserves unrelated values and
 * serialized instances.
 */
export function replaceClassAssetReferences<T>(
  value: T,
  replacements: readonly ClassAssetReplacement[],
  types: StoredValueTypes = {},
): { value: T; changed: boolean } {
  const next = withCodeClassNames(transform(value, replacements, types), replacements, types);
  return { value: next, changed: next !== value };
}

/** A Code asset's content with the graph Classes its source names under their new class ids. */
function withCodeClassNames<T>(value: T, replacements: readonly ClassAssetReplacement[], types: StoredValueTypes): T {
  const { codeNamesClass } = types;
  if (!codeNamesClass || !isRow(value) || typeof value.source !== "string") return value;
  const source = replacements.reduce((text, { guid, classId, replacement }) =>
    replacement && codeNamesClass(guid) && codeNamesClass(replacement.guid) ? renameCodeClassName(text, classId, replacement.classId) : text, value.source);
  return source === value.source ? value : { ...value, source };
}

/**
 * The first replacement a Code asset's source names but cannot follow: its code already writes the new class id as a
 * name of its own, or the id is not a name code can write (`renameCodeClassName` leaves the source as it is). The
 * caller refuses the operation rather than leave code that names a Class that is gone.
 */
export function unfollowedCodeClassName(
  value: unknown,
  replacements: readonly ClassAssetReplacement[],
  types: StoredValueTypes = {},
): ClassAssetReplacement | undefined {
  const { codeNamesClass } = types;
  if (!codeNamesClass || !isRow(value) || typeof value.source !== "string") return undefined;
  const source = value.source;
  return replacements.find(({ guid, classId, replacement }) =>
    replacement && replacement.classId !== classId && codeNamesClass(guid) && codeNamesClass(replacement.guid) &&
    namesCodeClass(source, classId) && renameCodeClassName(source, classId, replacement.classId) === source);
}

/** A pin type as the row a variable of that type has. */
function pinField(type: unknown): Row | undefined {
  if (!isRow(type)) return undefined;
  switch (type.kind) {
    case "array": return { ...pinField(type.element), container: "array" };
    case "map": {
      const key = pinField(type.key);
      return { ...pinField(type.value), container: "map", keyTypeId: key?.typeId, keyTypeClassId: key?.typeClassId };
    }
    case "classRef": return { typeId: "class" };
    case "assetRef": return { typeId: "asset" };
    case "enumRef": return { typeId: "enum" };
    case "structRef": return { typeId: "struct", typeClassId: type.guid };
    default: return undefined;
  }
}

/** `inherited` and the types of the pin values (`default:<pin id>`) of the graph node `record` is, from the node catalog or its stored pins. */
function pinTypes(record: Row, inherited: PinTypes, types: StoredValueTypes): PinTypes {
  const catalog = isRow(record.data) && typeof record.type === "string" ? types.graphPins?.(record.type, record.data) : undefined;
  const pins: readonly unknown[] = catalog ?? (Array.isArray(record.pins) ? record.pins : []);
  const found = pins.flatMap((pin) => {
    if (!isRow(pin) || typeof pin.id !== "string") return [];
    const field = typeof pin.typeId === "string" ? pin : pinField(pin.type);
    return field ? [[`default:${pin.id}`, field] as const] : [];
  });
  return found.length > 0 ? new Map([...inherited, ...found]) : inherited;
}

const recordOf = (fields: readonly unknown[] | undefined): Row | undefined => fields && { typeId: "struct", fields };
/** The curve Enums and the Appear Modes, whose value can be a Class (`class:<id>`). */
const CLASS_OR_MEMBER: Row = { typeId: "enum" };

/**
 * The type a document format gives what `record` holds at `key`, for `mapFieldValue`; undefined where it declares none.
 * `document` is the whole document, which says what some of its records do not.
 */
function declaredType(record: Row, key: string, types: StoredValueTypes, document: unknown): Row | undefined {
  switch (key) {
    case "defaultValue":
      if (typeof record.typeId === "string") return record;
      if (typeof record.type !== "string") return pinField(record.type);
      // A Save Game field, whose empty reference is None.
      return {
        typeId: record.type, typeClassId: record.structId, container: record.container,
        keyTypeId: record.keyType, keyTypeClassId: record.keyStructId, none: null,
      };
    // On a placed actor, a component or an Actor Switcher entry.
    case "variables": return typeof record.classId === "string" ? recordOf(types.classVariables?.(record.classId)) : undefined;
    case "classDefaults": return types.parentClass ? recordOf(types.classVariables?.(types.parentClass)) : undefined;
    // A Behaviour Tree node's value for a key of the tree's Blackboard.
    case "properties": {
      const { properties } = record;
      if (typeof record.classId !== "string" || !holdsBlackboardValue(record.classId) || !isRow(properties)) return undefined;
      const keys = isRow(document) && typeof document.blackboardGuid === "string" ? types.blackboardKeys?.(document.blackboardGuid) : undefined;
      return recordOf(keys?.filter((entry) => entry.name === properties.key).map((entry) => ({ name: "value", ...pinField(entry.type) })));
    }
    // A Save Game's values for the fields of its Data Definition.
    case "defaults":
      return typeof record.dataDefinitionId === "string"
        ? recordOf(types.definitionFields?.(record.dataDefinitionId)?.map((field) => isRow(field) ? { ...field, none: null } : field)) : undefined;
    // A Timeline event track's: each key holds values by input name.
    case "keys":
      return Array.isArray(record.inputs)
        ? { ...recordOf([{ name: "values", ...recordOf(record.inputs.map((input) => isRow(input) ? { ...input, id: undefined } : input)) }]), container: "array" }
        : undefined;
    case "appearModes": return { ...CLASS_OR_MEMBER, container: "array" };
    case "appearTransition":
    case "Interpolation": return CLASS_OR_MEMBER;
    // An Enum node's member, and the members it copied.
    case "default:value": return typeof record.enumGuid === "string" || typeof record.variableEnumGuid === "string" ? CLASS_OR_MEMBER : undefined;
    case "members": return typeof record.enumGuid === "string" ? { ...recordOf([{ name: "name", ...CLASS_OR_MEMBER }]), container: "array" } : undefined;
    default: return undefined;
  }
}

function transform<T>(
  value: T,
  classes: readonly ClassAssetReplacement[],
  types: StoredValueTypes,
): T {
  const guids = new Map(classes.map((entry) => [entry.guid, entry]));
  const names = new Map(classes.map((entry) => [entry.classId, entry]));
  const map: ReferenceMapper = (reference, kind) => {
    const byGuid = guids.get(reference);
    const match = byGuid ?? (kind === "class" ? names.get(reference) : undefined);
    if (!match) return reference;
    return match.replacement ? (byGuid ? match.replacement.guid : match.replacement.classId) : null;
  };
  const mapClassId = (classId: string) => map(classId, "class");
  const walk = (current: unknown, key?: string, owner?: Row, inherited: PinTypes = NO_PINS): unknown => {
    if (isDataGraphNodePayload(current)) return mapDataGraphReferences(current, map, types.definitionFields);
    if (isDataAssetPayload(current)) return mapDataAssetReferences(current, map, types.definitionFields);
    if (typeof current === "string") {
      if (key === "sourceHandle" || key === "targetHandle") return mapClassRefText(current, mapClassId);
      const next = map(current, key !== undefined && CLASS_FIELDS.has(key.replace(/^default:/, "")) ? "class" : "asset");
      if (next !== null) return next;
      // A Switcher goes by its entries' positions: one that names no Class any more shows none.
      if (key === "sceneLayerActors") return "";
      if (key === "parentClass") return "Object";
      if (key === "classId" && owner) {
        if (Array.isArray(owner.components)) return "Actor";
        if (owner.properties && typeof owner.properties === "object") return "ActorComponent";
        if (owner.kind === "componentRef") return "ActorComponent";
        if (owner.kind === "classRef" || owner.kind === "objectRef") return "Object";
      }
      return null;
    }
    if (Array.isArray(current)) {
      let changed = false;
      const next: unknown[] = [];
      for (const entry of current) {
        const result = walk(entry, key, owner, inherited);
        changed ||= result !== entry;
        if (typeof entry !== "string" || result !== null) next.push(result);
      }
      return changed ? next : current;
    }
    if (isRow(current)) {
      const literals = mapDataGraphLiteralReferences(current, map, types.definitionFields);
      const pins = pinTypes(current, inherited, types);
      let changed = literals !== current;
      const next: Row = {};
      for (const [childKey, entry] of Object.entries(current)) {
        let result: unknown;
        if (Array.isArray(current.dataSchema) && (childKey === "dataSchema" || childKey === "default:values")) {
          result = literals[childKey];
        } else {
          const type = pins.get(childKey) ?? declaredType(current, childKey, types, value);
          result = type ? mapFieldValue(entry, type, map, types.definitionFields) : entry;
          // What its type does not reach (a record inside it, an unknown Structure) still holds named fields and guids.
          if (result === entry) result = walk(entry, childKey, current, pins);
        }
        const nextKey = childKey.startsWith("default:") ? mapClassRefText(childKey, mapClassId) : childKey;
        changed ||= result !== entry || nextKey !== childKey;
        next[nextKey] = result;
      }
      return changed ? next : current;
    }
    return current;
  };
  return walk(value) as T;
}
