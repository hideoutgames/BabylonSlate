/**
 * Counts what a delete would break: the graph nodes (and a few member rows)
 * in a set of documents that name a Class member, a component, a type field,
 * an Interface method, a blackboard key, a Save Game field or a Timeline
 * Custom Event Track. Pure: the documents come in as parsed JSON, open
 * documents in their unsaved state.
 *
 * A reference is a node that the delete drops from its own asset or that is
 * left naming something that no longer exists, mirroring `removeClassMember`
 * and the member checks in `@haptic/scripting`'s validator.
 */
import { walkAncestry } from "@haptic/editor-kit";
import { isTimelineClipClassId } from "@haptic/object-model";
import { enumSwitchCasePinId, globalEventFieldPinId, memberArgPinId, selectOptionPinId, SPAWN_VARIABLE_CLASS_PINS, spawnVariablePinId } from "@haptic/scripting-nodes";
import { DOCUMENT_FIELD_KEYS, pinDefaultPropertyKey, STRUCT_FIELD_NODE_IDS, structFieldKey, type PinType } from "@haptic/scripting";
import { mapDocumentTypedValues, type StoredValueWalkContext } from "./runtime-document-values";

export type MemberReferenceTarget =
  /** A Class variable; `functionId` marks a function's Local Variable, used only inside that function. */
  | { kind: "variable"; classId: string; variableId: string; functionId?: string }
  | { kind: "function"; classId: string; functionId: string; name: string }
  | { kind: "event"; classId: string; eventId: string; name: string }
  | { kind: "dispatcher"; classId: string; dispatcherId: string; name: string }
  /** A Script Interface the Class implements: Calls of it on Self. */
  | { kind: "interface"; classId: string; interfaceGuid: string }
  | { kind: "component"; classId: string; componentId: string }
  /**
   * Get Component Ref, Get Component and Get First Component of Type on Self
   * that look a component up by class: broken when the delete removes the
   * Class's last component of the class they ask for.
   */
  | { kind: "componentLookup"; classId: string; deletedClassIds: readonly string[]; remainingClassIds: readonly string[] }
  /**
   * A Structure or Data Definition field, by its key in stored values (`structFieldKey`: its id): stored values and
   * Make / Break / Set Members pins name it so.
   */
  | { kind: "structField"; structGuid: string; fieldId: string }
  /** An Enum member, by id (`enumMemberId`): stored values, Make Enum and Switch and Select pins name it so. */
  | { kind: "enumMember"; enumGuid: string; memberId: string }
  | { kind: "interfaceMethod"; interfaceGuid: string; methodId: string }
  /** A Global Event field: its pin on the asset's nodes, wired or (on a Call) holding a value. */
  | { kind: "globalEventField"; globalEventGuid: string; fieldId: string }
  /** An Animation Graph variable, read only inside its own graph. */
  | { kind: "animVariable"; variableId: string }
  | { kind: "blackboardKey"; blackboardGuid: string; keyName: string }
  | { kind: "saveField"; fieldId: string }
  | { kind: "timelineTrack"; clipId: string; name: string };

export type MemberReferenceDocument = {
  assetGuid: string;
  assetName: string;
  /** The asset whose member is being deleted. */
  isThisAsset: boolean;
  /** The class a node with no class, or Self, belongs to: a Class asset's id, a Scene script's host. */
  selfClassId?: string;
  content: unknown;
};

export type MemberReferenceAsset = {
  assetGuid: string;
  assetName: string;
  count: number;
  isThisAsset: boolean;
};

export type MemberReferenceResult = {
  total: number;
  byAsset: MemberReferenceAsset[];
  /** Candidate assets that could not be read, so their references are unknown. */
  unchecked: number;
};

/** A typed value slot: a variable, field, pin or key declaration. */
export type MemberReferenceSlot = {
  /** The variable's member id, which placed and component values (`variables`) are keyed by. */
  id?: string;
  name: string;
  propertyKey?: string;
  typeId?: string;
  typeClassId?: string;
  container?: string;
  keyTypeId?: string;
  keyTypeClassId?: string;
};

export type MemberReferencePin = { id: string; direction?: string; type?: unknown };

export type MemberReferenceOptions = {
  /** Parent of a class id; used to tell a subclass reference from an unrelated one. */
  parentOf?: (classId: string) => string | null | undefined;
  /** Function graphs of this asset deleted in the same action: what they hold is not counted. */
  deletedFunctionIds?: ReadonlySet<string>;
  /** A node's pins from the node catalog, for nodes whose document stores no `__pins`. */
  graphPins?: (nodeType: string, data: Record<string, unknown>) => readonly MemberReferencePin[] | undefined;
  /**
   * A class's own declared variables, for values set on placed actors and
   * components. Classes among the scanned documents use their content instead.
   */
  classVariables?: (classId: string) => readonly MemberReferenceSlot[] | undefined;
  /**
   * A Structure's or Data Definition's fields, by guid, to look inside the values
   * typed by it. Structures among the scanned documents use their content instead.
   */
  structFields?: (structGuid: string) => readonly MemberReferenceSlot[] | undefined;
  /** A Blackboard's keys, for Behaviour Tree values typed by them. Blackboards among the scanned documents use their content. */
  blackboardKeys?: (blackboardGuid: string) => ReadonlyArray<{ name: string; type?: PinType }> | undefined;
};

/** Whether a target is only ever referenced from its own asset. */
export function isDocumentLocalTarget(target: MemberReferenceTarget): boolean {
  return (target.kind === "variable" && Boolean(target.functionId)) || target.kind === "animVariable";
}

/** The class id a target belongs to, for targets other assets reach through a class. */
export function referenceTargetClassId(target: MemberReferenceTarget): string | undefined {
  switch (target.kind) {
    case "variable":
    case "function":
    case "event":
    case "dispatcher":
    case "interface":
    case "component":
    case "componentLookup":
      return target.classId || undefined;
    default:
      return undefined;
  }
}

type GraphNode = { id: string; type: string; data: Record<string, unknown> };
type GraphEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };
type GraphSlice = { nodes: GraphNode[]; edges: GraphEdge[]; members?: unknown[] };

const VARIABLE_ACCESS_TYPES = new Set(["variables.get", "variables.set", "variables.getValidated"]);
const SAVE_FIELD_TYPES = new Set([
  "saveGame.getField",
  "saveGame.setField",
  "saveGame.migrationGetField",
  "saveGame.migrationSetField",
]);
const DISPATCHER_PREFIX = "flow.dispatcher.";
const CREATE_EVENT_TYPE = "flow.delegate.create";
/** Fixed pin ids that a Make / Break Structure field named the same moves aside (see `struct.ts`). */
const MAKE_FIXED_PINS: ReadonlySet<string> = new Set(["out"]);
const BREAK_FIXED_PINS: ReadonlySet<string> = new Set(["in"]);
const SET_MEMBERS_FIXED_PINS: ReadonlySet<string> = new Set(["in", "out"]);
const MAX_DEPTH = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGraphNode(value: unknown): value is GraphNode {
  return isRecord(value) && typeof value.id === "string" && typeof value.type === "string" && isRecord(value.data);
}

function isGraphSlice(value: Record<string, unknown>): value is GraphSlice & Record<string, unknown> {
  return Array.isArray(value.nodes) && Array.isArray(value.edges) && value.nodes.every(isGraphNode);
}

/**
 * Every graph a document holds, wherever it sits (Event Graph, function
 * graphs, Scene scripts, Animation Graph state and rule graphs), with the
 * function id of the function graph it is.
 */
function forEachGraphSlice(
  content: unknown,
  visit: (slice: GraphSlice, functionId: string | undefined) => void,
): void {
  const walk = (value: unknown, functionId: string | undefined, depth: number) => {
    if (depth > MAX_DEPTH || typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === "object" && entry !== null) walk(entry, functionId, depth + 1);
      }
      return;
    }
    const record = value as Record<string, unknown>;
    if (isGraphSlice(record)) visit(record, functionId);
    for (const [key, child] of Object.entries(record)) {
      if (typeof child !== "object" || child === null) continue;
      if (key === "functionGraphs" && isRecord(child)) {
        for (const [id, slice] of Object.entries(child)) walk(slice, id, depth + 1);
        continue;
      }
      walk(child, functionId, depth + 1);
    }
  };
  walk(content, undefined, 0);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

type MatchContext = {
  doc: MemberReferenceDocument;
  slice: GraphSlice;
  functionId: string | undefined;
  /** Whether `classId` is the target's class or one of its subclasses. */
  inHierarchy: (classId: string | undefined, targetClassId: string) => boolean;
  /** Functions this document's own class declares, by name. */
  /** The node's pins: stored, else from the catalog. */
  pinsOf: (node: GraphNode) => readonly MemberReferencePin[];
  /** Whether class `classId` is `ancestorId` or derives from it. */
  isA: (classId: string, ancestorId: string) => boolean;
  /** Component classes this document's own class adds (a subclass adding its own answers a lookup). */
  ownComponentClassIds: readonly string[];
  fieldsOf: FieldsOf;
};

/** The class a node acts on: its bound class, else the document's own (Self). */
function nodeClassId(node: GraphNode, doc: MemberReferenceDocument): string | undefined {
  if (node.data.implicitSelf === true) return doc.selfClassId;
  return text(node.data.classId) || doc.selfClassId;
}

function edgeTouches(slice: GraphSlice, nodeId: string, pinId: string, side: "source" | "target"): boolean {
  return slice.edges.some((edge) =>
    side === "source"
      ? edge.source === nodeId && edge.sourceHandle === pinId
      : edge.target === nodeId && edge.targetHandle === pinId,
  );
}

function hasPinDefault(node: GraphNode, pinId: string): boolean {
  return node.data[`default:${pinId}`] !== undefined;
}

/**
 * The pin a Switch or Select node has for an Enum member, or a Make, Break or Set Members node for a Structure field, and
 * the end its wires have there; undefined for any other node.
 */
function memberPin(node: GraphNode, target: ValueTarget): { pinId: string; side: "source" | "target" } | undefined {
  if (target.kind === "enumMember") {
    if (node.data.enumGuid !== target.enumGuid) return undefined;
    if (node.type === "enum.switch") return { pinId: enumSwitchCasePinId(target.memberId), side: "source" };
    if (node.type === "enum.select") return { pinId: selectOptionPinId(target.memberId), side: "target" };
    return undefined;
  }
  if (node.data.structGuid !== target.structGuid) return undefined;
  if (node.type === "struct.make") return { pinId: memberArgPinId(target.fieldId, MAKE_FIXED_PINS), side: "target" };
  if (node.type === "struct.break") return { pinId: memberArgPinId(target.fieldId, BREAK_FIXED_PINS), side: "source" };
  if (node.type === "struct.setMembers") return { pinId: memberArgPinId(target.fieldId, SET_MEMBERS_FIXED_PINS), side: "target" };
  return undefined;
}

/** Whether a node wires the pin it has for the member or field, or holds a typed value for it. */
function usesMemberPin(node: GraphNode, target: ValueTarget, slice: GraphSlice): boolean {
  const pin = memberPin(node, target);
  return pin !== undefined && (edgeTouches(slice, node.id, pin.pinId, pin.side) || (pin.side === "target" && hasPinDefault(node, pin.pinId)));
}

/** Input pins whose stored default holds the Enum member or sets the Structure field, at any depth. */
function holdsTypedDefault(node: GraphNode, pins: readonly MemberReferencePin[], target: ValueTarget, fieldsOf: FieldsOf): boolean {
  return pins.some((pin) => {
    if (pin.direction === "out") return false;
    const slot = slotOfPinType(pin.id, pin.type);
    return slot !== null && slotHolds(slot, node.data[`default:${pin.id}`], target, fieldsOf);
  });
}

function nodeMatches(target: MemberReferenceTarget, node: GraphNode, ctx: MatchContext): boolean {
  const { doc } = ctx;
  switch (target.kind) {
    case "variable":
      if (!target.functionId && setsSpawnVariable(node, target.variableId, ctx.slice)) {
        return ctx.inHierarchy(text(node.data[pinDefaultPropertyKey(SPAWN_VARIABLE_CLASS_PINS.get(node.type)!)]), target.classId);
      }
      if (!VARIABLE_ACCESS_TYPES.has(node.type) || text(node.data.componentId)) return false;
      if (node.data.variableId !== target.variableId) return false;
      return Boolean(target.functionId) || ctx.inHierarchy(nodeClassId(node, doc), target.classId);
    // Calls, Call Custom Event, dispatcher nodes, Create Event, inherited overrides and Call Parent Event name the
    // member by id, wherever they are.
    case "function":
      return (node.type === "functions.call" || node.type === CREATE_EVENT_TYPE) && node.data.memberId === target.functionId &&
        !(node.type === CREATE_EVENT_TYPE && node.data.memberKind !== "function");
    case "event":
      if (node.type === "flow.event.call" || (node.type === CREATE_EVENT_TYPE && node.data.memberKind !== "function")) {
        return node.data.memberId === target.eventId;
      }
      // This Class's own Call Parent sits in the event it overrides; a subclass's overrides and calls up to it.
      if ((node.type === "flow.event.callParent" || node.type === "flow.event.custom") && !doc.isThisAsset) {
        return node.data.eventId === target.eventId;
      }
      return false;
    case "dispatcher":
      return node.type.startsWith(DISPATCHER_PREFIX) && node.data.memberId === target.dispatcherId;
    case "interface":
      return node.type === "interface.call" && node.data.interfaceGuid === target.interfaceGuid &&
        node.data.implicitSelf === true && ctx.inHierarchy(doc.selfClassId, target.classId);
    case "component":
      if (node.data.componentId !== target.componentId) return false;
      return ctx.inHierarchy(nodeClassId(node, doc), target.classId);
    case "componentLookup": {
      const lookup = selfComponentLookupClass(node, ctx.slice);
      if (!lookup || !ctx.inHierarchy(doc.selfClassId, target.classId)) return false;
      const answers = (classId: string) => ctx.isA(classId, lookup);
      // Broken only when the last component that answers it goes, and a subclass adds none of its own.
      return target.deletedClassIds.some(answers) && !target.remainingClassIds.some(answers) &&
        (doc.isThisAsset || !ctx.ownComponentClassIds.some(answers));
    }
    case "structField": {
      if (holdsTypedDefault(node, ctx.pinsOf(node), target, ctx.fieldsOf)) return true;
      // Sort Array by Field and Find Array Item by Field store only the field they work on, by its id (unique to its
      // Structure): the Structure is their wire's, which documents do not store.
      if (STRUCT_FIELD_NODE_IDS.has(node.type)) return node.data.fieldId === target.fieldId;
      return usesMemberPin(node, target, ctx.slice);
    }
    case "enumMember": {
      if (holdsTypedDefault(node, ctx.pinsOf(node), target, ctx.fieldsOf)) return true;
      if (node.type === "enum.make") return node.data.enumGuid === target.enumGuid && node.data.value === target.memberId;
      return usesMemberPin(node, target, ctx.slice);
    }
    case "interfaceMethod":
      return node.type === "interface.call" && node.data.interfaceGuid === target.interfaceGuid &&
        node.data.methodId === target.methodId;
    case "globalEventField": {
      if (node.data.globalEventGuid !== target.globalEventGuid) return false;
      const pinId = globalEventFieldPinId(target.fieldId);
      if (node.type === "globalEvent.event") return edgeTouches(ctx.slice, node.id, pinId, "source");
      if (node.type === "globalEvent.call") return edgeTouches(ctx.slice, node.id, pinId, "target") || hasPinDefault(node, pinId);
      return false;
    }
    case "animVariable":
      return VARIABLE_ACCESS_TYPES.has(node.type) && node.data.variableId === target.variableId;
    case "blackboardKey":
      return false;
    case "saveField":
      return SAVE_FIELD_TYPES.has(node.type) && node.data.fieldId === target.fieldId;
    case "timelineTrack": {
      if (!node.type.startsWith(DISPATCHER_PREFIX) || node.data.name !== target.name) return false;
      const classId = text(node.data.classId);
      return isTimelineClipClassId(classId) && classId.endsWith(`:${target.clipId}`);
    }
  }
}

/**
 * Whether a spawn or create node wires or sets the input of the Expose on Spawn variable `variableId` on the Class
 * picked on it. With its Class wired it has no such inputs, whatever values it still holds.
 */
function setsSpawnVariable(node: GraphNode, variableId: string, slice: GraphSlice): boolean {
  const classPin = SPAWN_VARIABLE_CLASS_PINS.get(node.type);
  if (!classPin || edgeTouches(slice, node.id, classPin, "target")) return false;
  const pinId = spawnVariablePinId(variableId);
  return edgeTouches(slice, node.id, pinId, "target") || hasPinDefault(node, pinId);
}

/** The class a lookup node asks Self for, when it looks a component up by a class literal on Self. */
function selfComponentLookupClass(node: GraphNode, slice: GraphSlice): string | undefined {
  if (node.type === "component.getNamed") {
    return node.data.implicitSelf === true ? text(node.data.componentClassId) || "ActorComponent" : undefined;
  }
  if (node.type !== "component.get" && node.type !== "component.getFirstOfType") return undefined;
  // A wired Class or Target is not known here.
  if (edgeTouches(slice, node.id, "classId", "target")) return undefined;
  if (node.type === "component.get" && edgeTouches(slice, node.id, "actor", "target")) return undefined;
  return text(node.data["default:classId"]) || undefined;
}

/** Member rows (not nodes) a delete leaves broken: Interface implementations. */
function memberMatches(target: MemberReferenceTarget, member: Record<string, unknown>): boolean {
  // A child's override of the function: deleting it leaves the override overriding nothing.
  if (target.kind === "function") {
    return member.kind === "function" && isRecord(member.overrides) && member.overrides.memberId === target.functionId;
  }
  if (target.kind === "interfaceMethod") {
    const implemented = member.implementsInterface;
    return member.kind === "function" && isRecord(implemented) &&
      implemented.assetGuid === target.interfaceGuid && implemented.methodId === target.methodId;
  }
  return false;
}

type ValueTarget = Extract<MemberReferenceTarget, { kind: "enumMember" | "structField" }>;

type FieldsOf = (structGuid: string) => readonly MemberReferenceSlot[] | undefined;

/**
 * Called for each place a value holds the target: an Enum value that is the
 * member (`mapKeys` set when it is a Map key: the keys of that Map), or a
 * Structure value that sets the field. Returns the value to store there: the
 * same value to leave it.
 */
type ValueVisitor = (value: unknown, mapKeys?: readonly unknown[]) => unknown;

/**
 * One value of type `typeId` / `typeClassId`, walked for the target: itself,
 * then every Structure or Data Definition field present in it, however deep
 * (Structures in Structures, and their Arrays and Maps). Copy on write: the
 * result is `value` itself unless `visit` replaced something inside it.
 */
function walkValue(
  typeId: string | undefined,
  typeClassId: string | undefined,
  value: unknown,
  target: ValueTarget,
  fieldsOf: FieldsOf,
  visit: ValueVisitor,
  seen: ReadonlySet<string>,
): unknown {
  if (value === undefined || value === null) return value;
  if (typeId === "enum") {
    return target.kind === "enumMember" && typeClassId === target.enumGuid && value === target.memberId ? visit(value) : value;
  }
  if (typeId !== "struct" || !typeClassId || !isRecord(value)) return value;
  const record = target.kind === "structField" && typeClassId === target.structGuid && Object.hasOwn(value, target.fieldId) ? visit(value) : value;
  if (seen.has(typeClassId) || !isRecord(record)) return record;
  const inner = new Set(seen).add(typeClassId);
  let next = record;
  for (const field of fieldsOf(typeClassId) ?? []) {
    const key = structFieldKey(field);
    if (!Object.hasOwn(record, key)) continue;
    const child = walkSlot(field, record[key], target, fieldsOf, visit, inner);
    if (child !== record[key]) {
      if (next === record) next = { ...record };
      next[key] = child;
    }
  }
  return next;
}

/** A value stored in `slot` (single, Array or Map), walked as `walkValue` does. */
function walkSlot(
  slot: MemberReferenceSlot,
  value: unknown,
  target: ValueTarget,
  fieldsOf: FieldsOf,
  visit: ValueVisitor,
  seen: ReadonlySet<string> = new Set(),
): unknown {
  if (value === undefined || value === null) return value;
  if (slot.container !== "map" && slot.container !== "array") {
    return walkValue(slot.typeId, slot.typeClassId, value, target, fieldsOf, visit, seen);
  }
  if (!Array.isArray(value)) return value;
  const keys = slot.container === "map" ? value.map((entry) => isRecord(entry) ? entry.key : undefined) : [];
  let next: unknown[] = value;
  value.forEach((entry, index) => {
    let child: unknown;
    if (slot.container === "array") {
      child = walkValue(slot.typeId, slot.typeClassId, entry, target, fieldsOf, visit, seen);
    } else {
      // Map defaults are `{ key, value }` entries.
      if (!isRecord(entry)) return;
      const entryValue = walkValue(slot.typeId, slot.typeClassId, entry.value, target, fieldsOf, visit, seen);
      const keyIsMember = slot.keyTypeId === "enum" && target.kind === "enumMember" &&
        slot.keyTypeClassId === target.enumGuid && entry.key === target.memberId;
      const key = keyIsMember
        ? visit(entry.key, keys)
        : walkValue(slot.keyTypeId, slot.keyTypeClassId, entry.key, target, fieldsOf, visit, seen);
      child = entryValue === entry.value && key === entry.key ? entry : { ...entry, key, value: entryValue };
    }
    if (child === entry) return;
    if (next === value) next = [...value];
    next[index] = child;
  });
  return next;
}

/** Whether a value stored in `slot` holds the Enum member or sets the Structure field, at any depth. */
function slotHolds(slot: MemberReferenceSlot, value: unknown, target: ValueTarget, fieldsOf: FieldsOf): boolean {
  let hit = false;
  walkSlot(slot, value, target, fieldsOf, (found) => {
    hit = true;
    return found;
  });
  return hit;
}

function slotOfPinType(name: string, type: unknown): MemberReferenceSlot | null {
  if (!isRecord(type)) return null;
  const single = (spec: Record<string, unknown>) =>
    spec.kind === "enumRef" ? { typeId: "enum", typeClassId: String(spec.guid) }
      : spec.kind === "structRef" ? { typeId: "struct", typeClassId: String(spec.guid) } : null;
  if (type.kind === "array" && isRecord(type.element)) {
    const element = single(type.element);
    return element ? { name, ...element, container: "array" } : null;
  }
  const slot = single(type);
  return slot ? { name, ...slot } : null;
}

function slotsOf(rows: unknown): MemberReferenceSlot[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => isRecord(row) && typeof row.name === "string" ? [row as unknown as MemberReferenceSlot] : []);
}

/**
 * Each record holding a value of a Class variable by member id: `variables` (actors, components, Actor Switcher
 * entries) or `classDefaults`.
 */
function forEachVariableValueHolder(content: unknown, visit: (holder: object, memberId: string) => void): void {
  const walk = (value: unknown, depth: number) => {
    if (depth > MAX_DEPTH || typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    for (const store of [record.variables, record.classDefaults]) {
      if (isRecord(store)) for (const memberId of Object.keys(store)) visit(store === record.variables ? record : store, memberId);
    }
    for (const child of Object.values(record)) {
      if (typeof child === "object" && child !== null) walk(child, depth + 1);
    }
  };
  walk(content, 0);
}

/** Each Timeline track that animates a Class variable, with the variable's member id (`target.property`). */
function forEachVariableTrack(content: unknown, visit: (track: object, memberId: string) => void): void {
  const walk = (value: unknown, depth: number) => {
    if (depth > MAX_DEPTH || typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (isRecord(record.target) && record.target.kind === "variable" && typeof record.target.property === "string" && Array.isArray(record.keys)) {
      visit(record, record.target.property);
      return;
    }
    for (const child of Object.values(record)) {
      if (typeof child === "object" && child !== null) walk(child, depth + 1);
    }
  };
  walk(content, 0);
}

/** A Structure's or Data Definition's own fields, when the document is one. */
function documentFields(content: unknown): MemberReferenceSlot[] | undefined {
  if (!isRecord(content) || (content.kind !== "structure" && content.kind !== "dataDefinition")) return undefined;
  return slotsOf(content.fields);
}

/** A document's own declared variables: a Class graph's, or a Scene script's. */
function documentVariables(content: unknown): MemberReferenceSlot[] {
  const graph = isRecord(content) && isRecord(content.script) ? content.script : content;
  if (!isRecord(graph) || !Array.isArray(graph.members)) return [];
  return slotsOf(graph.members.filter((member) => isRecord(member) && member.kind === "variable" && !member.functionId));
}

function componentClassIds(content: unknown): string[] {
  if (!isRecord(content) || !Array.isArray(content.components)) return [];
  return content.components.flatMap((component) => isRecord(component) && typeof component.classId === "string" ? [component.classId] : []);
}

/** Behaviour Tree nodes, decorators and services whose key fields name the key. */
function countBlackboardKeyUses(content: unknown, target: Extract<MemberReferenceTarget, { kind: "blackboardKey" }>): number {
  if (!isRecord(content) || content.blackboardGuid !== target.blackboardGuid || !Array.isArray(content.nodes)) return 0;
  let count = 0;
  const names = (row: unknown): boolean => {
    if (!isRecord(row)) return false;
    if (isRecord(row.properties) && row.properties.key === target.keyName) return true;
    return Array.isArray(row.observedKeys) && row.observedKeys.includes(target.keyName);
  };
  for (const node of content.nodes) {
    if (!isRecord(node)) continue;
    if (names(node)) count += 1;
    for (const row of Array.isArray(node.decorators) ? node.decorators : []) if (names(row)) count += 1;
    for (const row of Array.isArray(node.services) ? node.services : []) if (names(row)) count += 1;
  }
  return count;
}

/** A node's pins: stored, else from the node catalog. */
function pinsOfNode(node: GraphNode, options: MemberReferenceOptions): readonly MemberReferencePin[] {
  if (Array.isArray(node.data.__pins)) {
    return node.data.__pins.flatMap((pin) => isRecord(pin) && typeof pin.id === "string" ? [pin as MemberReferencePin] : []);
  }
  const type = typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type;
  try {
    return options.graphPins?.(type, node.data) ?? [];
  } catch {
    return [];
  }
}

/** How many references to `targets` one document holds. */
export function countDocumentReferences(
  targets: readonly MemberReferenceTarget[],
  doc: MemberReferenceDocument,
  options: MemberReferenceOptions = {},
): number {
  const parentOf = options.parentOf ?? (() => null);
  const isA = (classId: string, ancestorId: string) => walkAncestry(classId, parentOf).includes(ancestorId);
  const inHierarchy = (classId: string | undefined, targetClassId: string) => Boolean(classId) && isA(classId!, targetClassId);
  const ownComponentClassIds = componentClassIds(doc.content);
  const pinsOf = (node: GraphNode) => pinsOfNode(node, options);
  // Function graphs this delete removes, including each deleted function's own body.
  const skipped = new Set(doc.isThisAsset ? options.deletedFunctionIds ?? [] : []);
  if (doc.isThisAsset) {
    for (const target of targets) if (target.kind === "function") skipped.add(target.functionId);
  }
  const scoped = targets.filter((target) => doc.isThisAsset || !isDocumentLocalTarget(target));
  if (scoped.length === 0) return 0;
  const found = new Set<object>();
  const fieldsOf: FieldsOf = (guid) => options.structFields?.(guid);
  forEachGraphSlice(doc.content, (slice, functionId) => {
    if (functionId && skipped.has(functionId)) return;
    const ctx: MatchContext = { doc, slice, functionId, inHierarchy, pinsOf, isA, ownComponentClassIds, fieldsOf };
    for (const node of slice.nodes) {
      if (scoped.some((target) => nodeMatches(target, node, ctx))) found.add(node);
    }
    for (const member of slice.members ?? []) {
      if (!isRecord(member)) continue;
      if (doc.isThisAsset && skipped.has(String(member.id))) continue;
      if (scoped.some((target) => memberMatches(target, member))) found.add(member);
    }
  });
  // Stored Enum values and Structure records, wherever a document keeps one (the walk Play and Export translate with).
  const memberTargets = scoped.filter((target): target is Extract<ValueTarget, { kind: "enumMember" }> => target.kind === "enumMember");
  const fieldTargets = scoped.filter((target): target is Extract<ValueTarget, { kind: "structField" }> => target.kind === "structField");
  if (memberTargets.length > 0 || fieldTargets.length > 0) {
    mapDocumentTypedValues(doc.content, storedValueContext(options, doc), (value, enumGuid) =>
      memberTargets.some((target) => target.enumGuid === enumGuid && target.memberId === value) ? MATCHED : value,
    (holder) => found.add(holder), {
      ...DOCUMENT_FIELD_KEYS,
      visitRecord: (record, structGuid) =>
        fieldTargets.some((target) => target.structGuid === structGuid && Object.hasOwn(record, target.fieldId)) ? { ...record } : record,
    });
  }
  // Values stored for a Class variable by its member id: placed actors', components' and child Classes' (Class
  // Defaults). Member ids are unique, so no lineage check is needed.
  const storedVariableIds = new Set(scoped.flatMap((target) => target.kind === "variable" && !target.functionId ? [target.variableId] : []));
  if (storedVariableIds.size > 0) forEachVariableValueHolder(doc.content, (holder, memberId) => {
    if (storedVariableIds.has(memberId)) found.add(holder);
  });
  // Timeline tracks that animate the variable, which name it by member id too (Scene clips and Timeline Clip assets).
  if (storedVariableIds.size > 0) forEachVariableTrack(doc.content, (track, memberId) => {
    if (storedVariableIds.has(memberId)) found.add(track);
  });
  let count = found.size;
  for (const target of scoped) {
    if (target.kind === "blackboardKey") count += countBlackboardKeyUses(doc.content, target);
  }
  return count;
}

/** References to `targets` across `documents`: this asset first, then by name. */
export function countMemberReferences(
  targets: readonly MemberReferenceTarget[],
  documents: readonly MemberReferenceDocument[],
  options: MemberReferenceOptions & { unchecked?: number } = {},
): MemberReferenceResult {
  const byAsset: MemberReferenceAsset[] = [];
  const scanOptions = documentsScanOptions(documents, options);
  for (const doc of documents) {
    const count = countDocumentReferences(targets, doc, scanOptions);
    if (count > 0) {
      byAsset.push({ assetGuid: doc.assetGuid, assetName: doc.assetName, count, isThisAsset: doc.isThisAsset });
    }
  }
  byAsset.sort((a, b) =>
    Number(b.isThisAsset) - Number(a.isThisAsset) ||
    a.assetName.localeCompare(b.assetName) ||
    a.assetGuid.localeCompare(b.assetGuid),
  );
  return {
    total: byAsset.reduce((sum, entry) => sum + entry.count, 0),
    byAsset,
    unchecked: options.unchecked ?? 0,
  };
}

/** Options for scanning `documents`: their own Class variables and Structure fields as they are now. */
export function documentsScanOptions(documents: readonly MemberReferenceDocument[], options: MemberReferenceOptions): MemberReferenceOptions {
  // Classes among the documents declare their variables as they are now, unsaved edits included.
  const declared = new Map(documents.flatMap((doc) => doc.selfClassId ? [[doc.selfClassId, documentVariables(doc.content)] as const] : []));
  // Likewise Structures and Data Definitions declare their fields as they are now.
  const structures = new Map(documents.flatMap((doc) => {
    const fields = documentFields(doc.content);
    return fields ? [[doc.assetGuid, fields] as const] : [];
  }));
  // And Blackboards their keys.
  const blackboards = new Map(documents.flatMap((doc) => isRecord(doc.content) && Array.isArray(doc.content.keys) && !Array.isArray(doc.content.nodes)
    ? [[doc.assetGuid, doc.content.keys.filter((key): key is { name: string; type?: PinType } => isRecord(key) && typeof key.name === "string")] as const] : []));
  const scanOptions: MemberReferenceOptions = {
    ...options,
    classVariables: (classId) => declared.get(classId) ?? options.classVariables?.(classId),
    structFields: (guid) => structures.get(guid) ?? options.structFields?.(guid),
    blackboardKeys: (guid) => blackboards.get(guid) ?? options.blackboardKeys?.(guid),
  };
  return scanOptions;
}

export type TypeMemberRewrite = {
  assetGuid: string;
  assetName: string;
  /** The document with every value that held the member rewritten; the input is left as it was. */
  content: unknown;
  /** Places rewritten, counted as `countMemberReferences` counts them. */
  count: number;
  /** Map entries keyed by the member that keep it, because the Map already has the replacement as a key. */
  keptMapKeys: number;
};

/** What a delete does to stored values: an Enum member's values take `replacement`; a Structure field's values lose it. */
export type TypeMemberRemoval =
  | { target: Extract<MemberReferenceTarget, { kind: "enumMember" }>; replacement: string }
  | { target: Extract<MemberReferenceTarget, { kind: "structField" }> };

/**
 * Rewrites every stored value that holds a deleted Enum member (by id) or Structure field (by `structFieldKey`), in the
 * places `countMemberReferences` counts as values: declared defaults (Class variables, Structure, Data Definition and
 * Save Game fields, Blackboard keys, function and Timeline event inputs), placed actor and component values, Class
 * Defaults, Actor Switcher entry values, Behaviour Tree Set / Compare Blackboard values, Data Tree entries, Timeline Enum keys
 * and event-track values, node pin defaults and Make Enum, at any depth inside Arrays, Maps and Structures. An Enum
 * member's values take `replacement` (the id of the member values fall back to); a Map key is kept when the Map already
 * has `replacement` as a key, so no entry is lost. A Structure field's key is removed from every record of its
 * Structure. The pin a node has for the member or field (`memberPin`) loses its wires and typed value. A rename rewrites
 * nothing, since values hold ids. Returns the documents that changed (or kept a key, with `includeUnchanged`).
 */
export function rewriteTypeMemberValues(
  removal: TypeMemberRemoval,
  documents: readonly MemberReferenceDocument[],
  options: MemberReferenceOptions = {},
  { includeUnchanged = false }: { includeUnchanged?: boolean } = {},
): TypeMemberRewrite[] {
  const scanOptions = documentsScanOptions(documents, options);
  const fieldsOf: FieldsOf = (guid) => scanOptions.structFields?.(guid);
  const { target } = removal;
  const replacement = "replacement" in removal ? removal.replacement : undefined;
  const results: TypeMemberRewrite[] = [];
  const withoutField = (record: Record<string, unknown>): Record<string, unknown> => {
    if (target.kind !== "structField" || !Object.hasOwn(record, target.fieldId)) return record;
    const next = { ...record };
    delete next[target.fieldId];
    return next;
  };
  for (const doc of documents) {
    const changed = new Set<object>();
    let keptMapKeys = 0;
    const visit: ValueVisitor = (value, mapKeys) => {
      if (target.kind === "structField") return isRecord(value) ? withoutField(value) : value;
      if (mapKeys?.includes(replacement)) {
        keptMapKeys += 1;
        return value;
      }
      return replacement;
    };
    const content = structuredClone(mapDocumentTypedValues(doc.content, storedValueContext(scanOptions, doc), (value, enumGuid, mapKeys) =>
      target.kind === "enumMember" && enumGuid === target.enumGuid && value === target.memberId ? visit(value, mapKeys) : value,
    (holder) => changed.add(holder), {
      ...DOCUMENT_FIELD_KEYS,
      visitRecord: (record, structGuid) => target.kind === "structField" && structGuid === target.structGuid ? withoutField(record) : record,
    }));
    forEachGraphSlice(content, (slice) => {
      for (const node of slice.nodes) {
        const pins = pinsOfNode(node, scanOptions);
        for (const pin of pins) {
          if (pin.direction === "out") continue;
          const slot = slotOfPinType(pin.id, pin.type);
          const key = `default:${pin.id}`;
          if (!slot) continue;
          const next = walkSlot(slot, node.data[key], target, fieldsOf, visit);
          if (next === node.data[key]) continue;
          node.data[key] = next;
          changed.add(node);
        }
        if (target.kind === "enumMember" && node.type === "enum.make" && node.data.enumGuid === target.enumGuid && node.data.value === target.memberId) {
          node.data.value = replacement;
          changed.add(node);
        }
        // The pin goes with its member: hydration drops it, and a wire left on it would show nowhere.
        const pin = memberPin(node, target);
        if (pin && usesMemberPin(node, target, slice)) {
          slice.edges = slice.edges.filter((edge) => pin.side === "source"
            ? edge.source !== node.id || edge.sourceHandle !== pin.pinId
            : edge.target !== node.id || edge.targetHandle !== pin.pinId);
          delete node.data[`default:${pin.pinId}`];
          changed.add(node);
        }
      }
    });
    if (changed.size > 0 || (includeUnchanged && keptMapKeys > 0)) {
      results.push({ assetGuid: doc.assetGuid, assetName: doc.assetName, content: changed.size > 0 ? content : doc.content, count: changed.size, keptMapKeys });
    }
  }
  return results;
}

const MATCHED = Symbol("enum member");

/**
 * The stored-value walk's context (`mapDocumentTypedValues`) over scan options, for `doc`: a Class's Class Defaults
 * hold values of its parent's variables.
 */
function storedValueContext(options: MemberReferenceOptions, doc: Pick<MemberReferenceDocument, "selfClassId">): StoredValueWalkContext {
  const parentOf = options.parentOf ?? (() => null);
  return {
    fieldsOf: (guid) => options.structFields?.(guid),
    classVariables: (classId) => walkAncestry(classId, parentOf).flatMap((id) => options.classVariables?.(id) ?? []),
    blackboardKeys: (guid) => options.blackboardKeys?.(guid),
    classDefaultsClassId: doc.selfClassId ? parentOf(doc.selfClassId) : undefined,
  };
}
