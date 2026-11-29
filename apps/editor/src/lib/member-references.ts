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
import { formatEventMemberName } from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import { isTimelineClipClassId } from "@haptic/object-model";
import { enumSwitchCasePinId, memberArgPinId, selectOptionPinId } from "@haptic/scripting-nodes";

export type MemberReferenceTarget =
  /** A Class variable; `functionId` marks a function's Local Variable, used only inside that function. */
  | { kind: "variable"; classId: string; variableId: string; functionId?: string }
  | { kind: "function"; classId: string; functionId: string; name: string }
  | { kind: "event"; classId: string; name: string }
  | { kind: "dispatcher"; classId: string; name: string }
  /** A Script Interface the Class implements: Calls of it on Self. */
  | { kind: "interface"; classId: string; interfaceGuid: string }
  | { kind: "component"; classId: string; componentId: string }
  | { kind: "structField"; structGuid: string; fieldName: string }
  | { kind: "enumMember"; enumGuid: string; memberName: string }
  | { kind: "interfaceMethod"; interfaceGuid: string; methodName: string }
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

export type MemberReferenceOptions = {
  /** Parent of a class id; used to tell a subclass reference from an unrelated one. */
  parentOf?: (classId: string) => string | null | undefined;
  /** Function graphs of this asset deleted in the same action: what they hold is not counted. */
  deletedFunctionIds?: ReadonlySet<string>;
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
/** Fixed pin ids that a Make / Break Structure field named the same moves aside (see `struct.ts`). */
const MAKE_FIXED_PINS: ReadonlySet<string> = new Set(["out"]);
const BREAK_FIXED_PINS: ReadonlySet<string> = new Set(["in"]);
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
  declaredFunctions: ReadonlySet<string>;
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

/** Enum-typed input pins whose stored default is `memberName`. */
function holdsEnumDefault(node: GraphNode, enumGuid: string, memberName: string): boolean {
  const pins = Array.isArray(node.data.__pins) ? node.data.__pins : [];
  return pins.some((pin) => {
    if (!isRecord(pin) || !isRecord(pin.type)) return false;
    if (pin.type.kind !== "enumRef" || pin.type.guid !== enumGuid) return false;
    return node.data[`default:${String(pin.id)}`] === memberName;
  });
}

function nodeMatches(target: MemberReferenceTarget, node: GraphNode, ctx: MatchContext): boolean {
  const { doc } = ctx;
  switch (target.kind) {
    case "variable":
      if (!VARIABLE_ACCESS_TYPES.has(node.type) || text(node.data.componentId)) return false;
      if (node.data.variableId !== target.variableId) return false;
      return Boolean(target.functionId) || ctx.inHierarchy(nodeClassId(node, doc), target.classId);
    case "function": {
      if (node.type !== "functions.call" || node.data.functionName !== target.name) return false;
      const classId = nodeClassId(node, doc);
      if (!ctx.inHierarchy(classId, target.classId)) return false;
      // A subclass's own function of that name answers its Calls.
      return doc.isThisAsset || classId !== doc.selfClassId || !ctx.declaredFunctions.has(target.name);
    }
    case "event": {
      const name = formatEventMemberName(target.name);
      if (node.type === "flow.event.call") {
        return formatEventMemberName(text(node.data.name)) === name &&
          ctx.inHierarchy(nodeClassId(node, doc), target.classId);
      }
      // This Class's own Call Parent sits in the event it overrides; a subclass's calls up to it.
      if (node.type === "flow.event.callParent" && !doc.isThisAsset) {
        return node.data.eventType === "flow.event.custom" &&
          formatEventMemberName(text(node.data.eventName)) === name &&
          ctx.inHierarchy(doc.selfClassId, target.classId);
      }
      return false;
    }
    case "dispatcher":
      return node.type.startsWith(DISPATCHER_PREFIX) && node.data.name === target.name &&
        ctx.inHierarchy(nodeClassId(node, doc), target.classId);
    case "interface":
      return node.type === "interface.call" && node.data.interfaceGuid === target.interfaceGuid &&
        node.data.implicitSelf === true && ctx.inHierarchy(doc.selfClassId, target.classId);
    case "component":
      if (node.data.componentId !== target.componentId) return false;
      return ctx.inHierarchy(nodeClassId(node, doc), target.classId);
    case "structField": {
      if (node.data.structGuid !== target.structGuid) return false;
      if (node.type === "struct.make") {
        const pinId = memberArgPinId(target.fieldName, MAKE_FIXED_PINS);
        return edgeTouches(ctx.slice, node.id, pinId, "target") || hasPinDefault(node, pinId);
      }
      if (node.type === "struct.break") {
        return edgeTouches(ctx.slice, node.id, memberArgPinId(target.fieldName, BREAK_FIXED_PINS), "source");
      }
      return false;
    }
    case "enumMember": {
      if (holdsEnumDefault(node, target.enumGuid, target.memberName)) return true;
      if (node.data.enumGuid !== target.enumGuid) return false;
      if (node.type === "enum.make") return node.data.value === target.memberName;
      if (node.type === "enum.switch") {
        return edgeTouches(ctx.slice, node.id, enumSwitchCasePinId(target.memberName), "source");
      }
      if (node.type === "enum.select") {
        const pinId = selectOptionPinId(target.memberName);
        return edgeTouches(ctx.slice, node.id, pinId, "target") || hasPinDefault(node, pinId);
      }
      return false;
    }
    case "interfaceMethod":
      return node.type === "interface.call" && node.data.interfaceGuid === target.interfaceGuid &&
        node.data.method === target.methodName;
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

/** Member rows (not nodes) a delete leaves broken: Interface implementations and Enum variable defaults. */
function memberMatches(target: MemberReferenceTarget, member: Record<string, unknown>): boolean {
  if (target.kind === "interfaceMethod") {
    const implemented = member.implementsInterface;
    return member.kind === "function" && isRecord(implemented) &&
      implemented.assetGuid === target.interfaceGuid && implemented.methodName === target.methodName;
  }
  if (target.kind === "enumMember") {
    return member.kind === "variable" && member.typeId === "enum" &&
      member.typeClassId === target.enumGuid && member.defaultValue === target.memberName;
  }
  return false;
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

function declaredFunctionNames(content: unknown): Set<string> {
  const names = new Set<string>();
  const graph = isRecord(content) && isRecord(content.script) ? content.script : content;
  if (!isRecord(graph) || !Array.isArray(graph.members)) return names;
  for (const member of graph.members) {
    if (isRecord(member) && member.kind === "function" && typeof member.name === "string") names.add(member.name);
  }
  return names;
}

/** How many references to `targets` one document holds. */
export function countDocumentReferences(
  targets: readonly MemberReferenceTarget[],
  doc: MemberReferenceDocument,
  options: MemberReferenceOptions = {},
): number {
  const parentOf = options.parentOf ?? (() => null);
  const inHierarchy = (classId: string | undefined, targetClassId: string) =>
    Boolean(classId) && walkAncestry(classId, parentOf).includes(targetClassId);
  const declaredFunctions = declaredFunctionNames(doc.content);
  // Function graphs this delete removes, including each deleted function's own body.
  const skipped = new Set(doc.isThisAsset ? options.deletedFunctionIds ?? [] : []);
  if (doc.isThisAsset) {
    for (const target of targets) if (target.kind === "function") skipped.add(target.functionId);
  }
  const scoped = targets.filter((target) => doc.isThisAsset || !isDocumentLocalTarget(target));
  if (scoped.length === 0) return 0;
  const found = new Set<object>();
  forEachGraphSlice(doc.content, (slice, functionId) => {
    if (functionId && skipped.has(functionId)) return;
    const ctx: MatchContext = { doc, slice, functionId, inHierarchy, declaredFunctions };
    for (const node of slice.nodes) {
      if (scoped.some((target) => nodeMatches(target, node, ctx))) found.add(node);
    }
    for (const member of slice.members ?? []) {
      if (!isRecord(member)) continue;
      if (doc.isThisAsset && skipped.has(String(member.id))) continue;
      if (scoped.some((target) => memberMatches(target, member))) found.add(member);
    }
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
  for (const doc of documents) {
    const count = countDocumentReferences(targets, doc, options);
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
