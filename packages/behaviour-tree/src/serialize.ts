import { hierarchy, tree } from "d3-hierarchy";
import type { SerializedGraph } from "@haptic/core";
import type {
  BehaviourTreeDocument,
  BtDecorator,
  BtNode,
  BtNodeKind,
  BtService,
} from "./types";
import { createDefaultBehaviourTree, parseBtDecorator, parseBtService } from "./tree";
import { kindForCatalogClassId, titleForBtClassId } from "./catalog";
import type { BtEditorPosition } from "./types";

export const BT_NODE_TYPE = "bt.node";
export const BT_PARENT_HANDLE = "parent";
export const BT_CHILDREN_HANDLE = "children";
/** Card width (224px, `TreeNode`) plus a sibling gap. */
export const BT_LAYOUT_NODE_WIDTH = 248;
export const BT_LAYOUT_NODE_HEIGHT = 180;
/** Each decorator/service row is a 44px touch target on the host node. */
export const BT_LAYOUT_ATTACHMENT_ROW = 44;
export const BT_DUPLICATE_OFFSET: BtEditorPosition = { x: 40, y: 40 };

export type BtPin = {
  id: string;
  name: string;
  kind: "exec";
  direction: "in" | "out";
  type: { kind: "exec" };
};

const BT_PARENT_PIN: BtPin = {
  id: BT_PARENT_HANDLE,
  name: "parent",
  kind: "exec",
  direction: "in",
  type: { kind: "exec" },
};

const BT_CHILDREN_PIN: BtPin = {
  id: BT_CHILDREN_HANDLE,
  name: "children",
  kind: "exec",
  direction: "out",
  type: { kind: "exec" },
};

export function pinsForBtKind(
  kind: BtNodeKind,
  options?: { isRoot?: boolean },
): BtPin[] {
  const includeParent = options?.isRoot !== true;
  if (kind === "task") return includeParent ? [BT_PARENT_PIN] : [];
  return includeParent ? [BT_PARENT_PIN, BT_CHILDREN_PIN] : [BT_CHILDREN_PIN];
}

type HierarchyRow = {
  id: string;
  children: HierarchyRow[];
};

function computeBehaviourTreeLayout(
  doc: BehaviourTreeDocument,
): Map<string, BtEditorPosition> {
  const byId = new Map(doc.nodes.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  const toRow = (id: string): HierarchyRow => {
    seen.add(id);
    const node = byId.get(id);
    const children = (node?.children ?? []).filter(
      (childId) => byId.has(childId) && !seen.has(childId),
    );
    return { id, children: children.map(toRow) };
  };
  const rootId = byId.has(doc.rootId) ? doc.rootId : doc.nodes[0]?.id;
  const positions = new Map<string, { x: number; y: number }>();
  if (!rootId) return positions;
  let maxAttachments = 0;
  for (const node of doc.nodes) {
    maxAttachments = Math.max(
      maxAttachments,
      node.decorators.length + node.services.length,
    );
  }
  const nodeHeight =
    BT_LAYOUT_NODE_HEIGHT + maxAttachments * BT_LAYOUT_ATTACHMENT_ROW;
  const root = hierarchy(toRow(rootId), (row) => row.children);
  tree<HierarchyRow>().nodeSize([BT_LAYOUT_NODE_WIDTH, nodeHeight])(root);
  root.each((entry) => {
    positions.set(entry.data.id, { x: entry.x ?? 0, y: entry.y ?? 0 });
  });
  for (const node of doc.nodes) {
    if (!positions.has(node.id)) {
      positions.set(node.id, { x: 0, y: 0 });
    }
  }
  let minX = 0;
  for (const pos of positions.values()) {
    if (pos.x < minX) minX = pos.x;
  }
  const shiftX = minX < 40 ? 40 - minX : 0;
  for (const pos of positions.values()) {
    pos.x += shiftX;
    pos.y += 40;
  }
  return positions;
}

export function layoutBehaviourTree(
  doc: BehaviourTreeDocument,
): Map<string, BtEditorPosition> {
  const saved = doc.editorPositions;
  if (saved) {
    let allSaved = true;
    for (let i = 0; i < doc.nodes.length; i += 1) {
      const id = doc.nodes[i]!.id;
      if (!Object.prototype.hasOwnProperty.call(saved, id)) {
        allSaved = false;
        break;
      }
    }
    if (allSaved) {
      const positions = new Map<string, BtEditorPosition>();
      for (let i = 0; i < doc.nodes.length; i += 1) {
        const id = doc.nodes[i]!.id;
        const pos = saved[id]!;
        positions.set(id, { x: pos.x, y: pos.y });
      }
      return positions;
    }
  }
  const positions = computeBehaviourTreeLayout(doc);
  if (!saved) return positions;
  for (const [id, pos] of Object.entries(saved)) {
    if (!positions.has(id)) continue;
    positions.set(id, { x: pos.x, y: pos.y });
  }
  return positions;
}

function cloneEditorPositions(
  positions: Readonly<Record<string, BtEditorPosition>> | undefined,
): Record<string, BtEditorPosition> | undefined {
  if (!positions) return undefined;
  const out: Record<string, BtEditorPosition> = {};
  for (const [id, pos] of Object.entries(positions)) {
    out[id] = { x: pos.x, y: pos.y };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function withEditorPositions(
  doc: BehaviourTreeDocument,
  positions: Record<string, BtEditorPosition> | undefined,
): BehaviourTreeDocument {
  if (!positions || Object.keys(positions).length === 0) {
    if (!doc.editorPositions) return doc;
    const rest = { ...doc };
    delete rest.editorPositions;
    return rest;
  }
  return { ...doc, editorPositions: positions };
}

export function keepEditorPositionsFor(
  doc: BehaviourTreeDocument,
  ids: ReadonlySet<string>,
): Record<string, BtEditorPosition> | undefined {
  if (!doc.editorPositions) return undefined;
  const next: Record<string, BtEditorPosition> = {};
  for (const [id, pos] of Object.entries(doc.editorPositions)) {
    if (!ids.has(id)) continue;
    next[id] = { x: pos.x, y: pos.y };
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

export function applyNodePositions(
  doc: BehaviourTreeDocument,
  positions: Readonly<Record<string, { x: number; y?: number }>>,
): BehaviourTreeDocument {
  const known = new Set(doc.nodes.map((node) => node.id));
  const editorPositions = cloneEditorPositions(doc.editorPositions) ?? {};
  for (const [id, pos] of Object.entries(positions)) {
    if (!known.has(id)) continue;
    if (typeof pos.x !== "number" || !Number.isFinite(pos.x)) continue;
    const y =
      typeof pos.y === "number" && Number.isFinite(pos.y)
        ? pos.y
        : (editorPositions[id]?.y ?? 0);
    editorPositions[id] = { x: pos.x, y };
  }
  const next = withEditorPositions(doc, editorPositions);
  return reorderSiblingsByPosition(next, editorPositions);
}

export function reorderSiblingsByPosition(
  doc: BehaviourTreeDocument,
  positions: Readonly<Record<string, { x: number; y?: number }>>,
): BehaviourTreeDocument {
  let changed = false;
  const nodes = doc.nodes.map((node) => {
    if (node.children.length < 2) return node;
    const prevIndex = new Map<string, number>();
    for (let i = 0; i < node.children.length; i += 1) {
      const id = node.children[i]!;
      if (!prevIndex.has(id)) prevIndex.set(id, i);
    }
    const children = [...node.children].sort((left, right) => {
      const dx = (positions[left]?.x ?? 0) - (positions[right]?.x ?? 0);
      if (dx !== 0) return dx;
      return (prevIndex.get(left) ?? -1) - (prevIndex.get(right) ?? -1);
    });
    let same = true;
    for (let i = 0; i < children.length; i += 1) {
      if (children[i] !== node.children[i]) {
        same = false;
        break;
      }
    }
    if (same) return node;
    changed = true;
    return { ...node, children };
  });
  return changed ? { ...doc, nodes } : doc;
}

/**
 * The id of the canvas wire from a parent to one of its children. The runtime's debug trace names
 * the links an evaluation took by it.
 */
export function btEdgeId(parentId: string, childId: string): string {
  return `bt-${parentId}-${childId}`;
}

function buildSortIndexById(doc: BehaviourTreeDocument): Map<string, number> {
  const sortIndexById = new Map<string, number>();
  for (const node of doc.nodes) {
    for (let index = 0; index < node.children.length; index += 1) {
      const childId = node.children[index]!;
      if (!sortIndexById.has(childId)) sortIndexById.set(childId, index);
    }
  }
  return sortIndexById;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseDecorators(value: unknown[]): BtDecorator[] {
  return value
    .map((entry, index) => parseBtDecorator(entry, index))
    .filter((entry): entry is BtDecorator => entry !== null);
}

function parseServices(value: unknown[]): BtService[] {
  return value
    .map((entry, index) => parseBtService(entry, index))
    .filter((entry): entry is BtService => entry !== null);
}

function parseKind(value: unknown, classId: string): BtNodeKind {
  if (value === "selector" || value === "sequence" || value === "parallel" || value === "task") {
    return value;
  }
  return kindForCatalogClassId(classId);
}

/** `titleOf` names a node's Class: the editor knows the name of a project's Class, a stored tree only its id. */
export function behaviourTreeToSerialized(
  doc: BehaviourTreeDocument,
  titleOf: (classId: string) => string = titleForBtClassId,
): SerializedGraph {
  const positions = layoutBehaviourTree(doc);
  const sortIndexById = buildSortIndexById(doc);
  return {
    nodes: doc.nodes.map((node) => ({
      id: node.id,
      type: BT_NODE_TYPE,
      position: positions.get(node.id) ?? { x: 0, y: 0 },
      data: {
        title: titleOf(node.classId),
        kind: node.kind,
        classId: node.classId,
        sortIndex: sortIndexById.get(node.id) ?? 0,
        decorators: node.decorators.map((row) => ({
          ...row,
          title: titleOf(row.classId),
        })),
        services: node.services.map((row) => ({
          ...row,
          title: titleOf(row.classId),
        })),
        properties: node.properties,
        __pins: pinsForBtKind(node.kind, { isRoot: node.id === doc.rootId }),
        __protected: node.id === doc.rootId,
      },
    })),
    edges: doc.nodes.flatMap((node) =>
      node.children.map((childId) => ({
        id: btEdgeId(node.id, childId),
        source: node.id,
        target: childId,
        sourceHandle: BT_CHILDREN_HANDLE,
        targetHandle: BT_PARENT_HANDLE,
      })),
    ),
  };
}

export function serializedToBehaviourTree(
  graph: SerializedGraph,
  previous: BehaviourTreeDocument = createDefaultBehaviourTree(),
): BehaviourTreeDocument {
  const previousById = new Map(previous.nodes.map((node) => [node.id, node]));
  const posXById = new Map<string, number>();
  for (const entry of graph.nodes) {
    posXById.set(entry.id, entry.position.x);
  }
  const childrenByParent = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.sourceHandle && edge.sourceHandle !== BT_CHILDREN_HANDLE) continue;
    const list = childrenByParent.get(edge.source) ?? [];
    list.push(edge.target);
    childrenByParent.set(edge.source, list);
  }
  for (const [parentId, childIds] of childrenByParent) {
    if (childIds.length < 2) continue;
    const previousChildren = previousById.get(parentId)?.children ?? [];
    const prevChildIndex = new Map<string, number>();
    for (let i = 0; i < previousChildren.length; i += 1) {
      const id = previousChildren[i]!;
      if (!prevChildIndex.has(id)) prevChildIndex.set(id, i);
    }
    const ordered = [...childIds].sort((left, right) => {
      const dx = (posXById.get(left) ?? 0) - (posXById.get(right) ?? 0);
      if (dx !== 0) return dx;
      return (prevChildIndex.get(left) ?? -1) - (prevChildIndex.get(right) ?? -1);
    });
    childrenByParent.set(parentId, ordered);
  }
  const nodes: BtNode[] = graph.nodes.map((entry) => {
    const data = asRecord(entry.data);
    const prev = previousById.get(entry.id);
    const classId =
      typeof data.classId === "string" && data.classId !== ""
        ? data.classId
        : prev?.classId ??
          (typeof data.title === "string" ? data.title : "bt.task.succeed");
    const kind = parseKind(data.kind, classId);
    return {
      id: entry.id,
      kind,
      classId,
      children: childrenByParent.get(entry.id) ?? [],
      decorators: Array.isArray(data.decorators)
        ? parseDecorators(data.decorators)
        : (prev?.decorators ?? []),
      services: Array.isArray(data.services)
        ? parseServices(data.services)
        : (prev?.services ?? []),
      properties: {
        ...(prev?.properties ?? {}),
        ...asRecord(data.properties),
      },
    };
  });
  const targeted = new Set(graph.edges.map((edge) => edge.target));
  const rootId =
    nodes.find((node) => node.id === previous.rootId)?.id ??
    nodes.find((node) => !targeted.has(node.id))?.id ??
    nodes[0]?.id ??
    previous.rootId;
  const editorPositions: Record<string, BtEditorPosition> = {};
  for (const entry of graph.nodes) {
    editorPositions[entry.id] = {
      x: entry.position.x,
      y: entry.position.y,
    };
  }
  return {
    name: previous.name,
    rootId,
    blackboardGuid: previous.blackboardGuid,
    nodes,
    ...(Object.keys(editorPositions).length > 0 ? { editorPositions } : {}),
  };
}

export function hydrateBehaviourTreeForEditor(
  graph: SerializedGraph,
): SerializedGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const data = asRecord(node.data);
      if (Array.isArray(data.__pins) && data.__pins.length > 0) {
        return { ...node, data };
      }
      const kind = parseKind(data.kind, String(data.classId ?? ""));
      return {
        ...node,
        data: {
          ...data,
          __pins: pinsForBtKind(kind, { isRoot: data.__protected === true }),
        },
      };
    }),
  };
}
