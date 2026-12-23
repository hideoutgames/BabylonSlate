import type { GraphDocument, GraphEdge } from "./graph-types";

interface CanvasNode {
  id: string;
  type?: string;
  position: { x: number; y: number };
  data: unknown;
}

const NODE_TYPE_KEY = "__nodeType";

function serializedNodeType(node: CanvasNode): string {
  const data = (node.data ?? {}) as Record<string, unknown>;
  if (typeof data[NODE_TYPE_KEY] === "string") {
    return data[NODE_TYPE_KEY];
  }
  return node.type ?? "";
}

function serializedNodeData(data: unknown): Record<string, unknown> {
  const raw = (data ?? {}) as Record<string, unknown>;
  if (!(NODE_TYPE_KEY in raw)) {
    return raw;
  }
  const rest = { ...raw };
  delete rest[NODE_TYPE_KEY];
  return rest;
}

const PROTECTED_NODE_TYPES = new Set([
  "flow.function.input",
  "flow.function.output",
  "anim.event.initialize",
  "anim.event.update",
  "anim.rule.enterState",
  "anim.rule.exitState",
]);

export function isProtectedNode(node: {
  type?: string;
  data?: unknown;
}): boolean {
  const data = (node.data ?? {}) as Record<string, unknown>;
  if (data.__protected === true) return true;
  const type =
    typeof data.__nodeType === "string" ? data.__nodeType : node.type;
  return typeof type === "string" && PROTECTED_NODE_TYPES.has(type);
}

export function isDisabledNode(node: {
  type?: string;
  data?: unknown;
}): boolean {
  const data = (node.data ?? {}) as Record<string, unknown>;
  return data.__disabled === true;
}

export function deletableNodeIds(
  nodes: ReadonlyArray<{ id: string; selected?: boolean; data?: unknown; type?: string }>,
): string[] {
  return nodes
    .filter((node) => node.selected && !isProtectedNode(node))
    .map((node) => node.id);
}

/**
 * Projects React Flow's canvas nodes back onto the serialized graph shape.
 * Kept pure so it is testable without mounting a canvas.
 */
export function toSerializedGraph(
  nodes: CanvasNode[],
  edges: GraphEdge[],
  extras?: Pick<GraphDocument, "members" | "components">,
): GraphDocument {
  return {
    nodes: nodes.map((node) => ({
      id: node.id,
      type: serializedNodeType(node),
      position: node.position,
      data: serializedNodeData(node.data),
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
      ...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
      ...(edge.type ? { type: edge.type } : {}),
    })),
    ...(extras?.members && extras.members.length > 0
      ? { members: extras.members }
      : {}),
    ...(Array.isArray(extras?.components)
      ? { components: extras.components }
      : {}),
  };
}

export type ReconcileCanvasNode = {
  id: string;
  type?: string;
  position: { x: number; y: number };
  data: unknown;
  selected?: boolean;
  measured?: { width?: number; height?: number };
  width?: number;
  height?: number;
};

export type ReconcileCanvasEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string;
  selected?: boolean;
};

function stableJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableJsonValue);
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => key !== NODE_TYPE_KEY)
      .sort();
    const next: Record<string, unknown> = {};
    for (const key of keys) {
      next[key] = stableJsonValue(record[key]);
    }
    return next;
  }
  return value;
}

/**
 * Structural fingerprint of nodes and edges. Ignores React Flow chrome and
 * `__nodeType` (moved onto `type` by serialization).
 */
export function canonicalGraphSignature(graph: GraphDocument): string {
  const nodes = graph.nodes
    .map((node) => ({
      id: node.id,
      type: node.type,
      position: { x: node.position.x, y: node.position.y },
      data: stableJsonValue(node.data),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  const edges = graph.edges
    .map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
      type: edge.type ?? null,
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return JSON.stringify({ nodes, edges });
}

function graphFromCanvas(
  localNodes: readonly ReconcileCanvasNode[],
  localEdges: readonly ReconcileCanvasEdge[],
): GraphDocument {
  return toSerializedGraph(
    localNodes.map((node) => ({
      id: node.id,
      type: node.type,
      position: node.position,
      data: node.data,
    })),
    localEdges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
      ...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
      ...(edge.type ? { type: edge.type } : {}),
    })),
  );
}

/** Whether two node data values serialize alike, with `stableJsonValue`'s rules (no `__nodeType`, key order free). */
function sameData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameData(value, right[index]))
    );
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(
    (key) => key === NODE_TYPE_KEY || sameData(a[key], b[key]),
  );
}

/**
 * Apply an external document graph (undo/redo, inspector) onto the canvas.
 * Returns null when `incoming` is the local graph or an echo of the last emit,
 * so in-progress drags are not snapped back. A node or edge the document leaves alone
 * comes back as the local object, so only real changes render again.
 */
export function reconcileCanvasGraph(options: {
  localNodes: readonly ReconcileCanvasNode[];
  localEdges: readonly ReconcileCanvasEdge[];
  incoming: GraphDocument;
  lastEmitted?: GraphDocument | null;
  /** Signs `incoming` and `lastEmitted`: a caller that keeps signatures by graph passes its lookup. */
  signatureOf?: (graph: GraphDocument) => string;
}): { nodes: ReconcileCanvasNode[]; edges: ReconcileCanvasEdge[] } | null {
  if (options.lastEmitted && options.incoming === options.lastEmitted) {
    return null;
  }
  const signatureOf = options.signatureOf ?? canonicalGraphSignature;
  const incomingSig = signatureOf(options.incoming);
  if (
    options.lastEmitted &&
    incomingSig === signatureOf(options.lastEmitted)
  ) {
    return null;
  }
  const localDoc = graphFromCanvas(options.localNodes, options.localEdges);
  if (incomingSig === canonicalGraphSignature(localDoc)) {
    return null;
  }

  const localById = new Map(
    options.localNodes.map((node) => [node.id, node]),
  );
  const nodes = options.incoming.nodes.map((node) => {
    const local = localById.get(node.id);
    if (
      local &&
      serializedNodeType(local) === node.type &&
      local.position.x === node.position.x &&
      local.position.y === node.position.y &&
      sameData(local.data, node.data)
    ) {
      return local;
    }
    return {
      id: node.id,
      type: node.type,
      position: { ...node.position },
      data: { ...node.data },
      selected: local?.selected,
      measured: local?.measured,
      width: local?.width,
      height: local?.height,
    };
  });
  const localEdgeById = new Map(options.localEdges.map((edge) => [edge.id, edge]));
  const edges = options.incoming.edges.map((edge) => {
    const local = localEdgeById.get(edge.id);
    if (
      local &&
      local.source === edge.source &&
      local.target === edge.target &&
      (local.sourceHandle ?? undefined) === edge.sourceHandle &&
      (local.targetHandle ?? undefined) === edge.targetHandle &&
      (local.type || undefined) === (edge.type || undefined)
    ) {
      return local;
    }
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      ...(edge.type ? { type: edge.type } : {}),
      // A changed wire stays selected, as a changed node does.
      ...(local?.selected ? { selected: true } : {}),
    };
  });
  return { nodes, edges };
}

export function createEdgeId(
  source: string,
  sourceHandle: string | undefined,
  target: string,
  targetHandle: string | undefined,
): string {
  return `e:${source}:${sourceHandle ?? ""}:${target}:${targetHandle ?? ""}`;
}

/** Selection and measured size are canvas chrome, not graph IR. */
export function nodeChangesMutateGraph(
  changes: ReadonlyArray<{ type: string }>,
): boolean {
  return changes.some(
    (change) => change.type !== "select" && change.type !== "dimensions",
  );
}

/**
 * React Flow `setNodes` / `setEdges` report every item as `replace`, built from
 * its rendered store snapshot. That snapshot carries display decoration and can
 * trail a host refresh by a render, so graph edits never go through it: only
 * the selection of a `replace` is applied.
 */
export function replaceChangesAsSelection<C extends { type: string }>(
  changes: readonly C[],
): C[] {
  return changes.map((change) => {
    if (change.type !== "replace") return change;
    const { id, item } = change as unknown as {
      id: string;
      item: { selected?: boolean };
    };
    return { type: "select", id, selected: item.selected === true } as unknown as C;
  });
}

export type GraphChangeKind = "position" | "graph";

export type GraphChangeMeta = {
  kind: GraphChangeKind;
  /** Stable for one pointer drag; omitted for topology edits. */
  transactionId?: string;
};

type EmitNodeChange = { type: string; dragging?: boolean };

export type GraphDragTransaction = {
  id: string | null;
  next: string | null;
};

/**
 * One id per pointer drag. Starts on `dragging: true`, stays until
 * `dragging: false`, then `next` is null so the following gesture is new.
 */
export function allocateGraphDragTransaction(
  current: string | null,
  changes: ReadonlyArray<EmitNodeChange>,
  createId: () => string,
): GraphDragTransaction {
  const positions = changes.filter((change) => change.type === "position");
  if (positions.length === 0) {
    return { id: null, next: current };
  }
  const ended = positions.some((change) => change.dragging === false);
  if (ended) {
    const id = current ?? createId();
    return { id, next: null };
  }
  const id = current ?? createId();
  return { id, next: id };
}

/**
 * When `commitPositionsOnDragEnd` is set, in-flight XYFlow position frames
 * stay local. Topology (add/remove) still emits immediately.
 */
export function shouldEmitNodeChanges(
  changes: ReadonlyArray<EmitNodeChange>,
  options?: { commitPositionsOnDragEnd?: boolean },
): boolean {
  if (!nodeChangesMutateGraph(changes)) return false;
  if (!options?.commitPositionsOnDragEnd) return true;
  const mutating = changes.filter(
    (change) => change.type !== "select" && change.type !== "dimensions",
  );
  const hasOtherMutation = mutating.some((change) => change.type !== "position");
  if (hasOtherMutation) return true;
  const positions = mutating.filter((change) => change.type === "position");
  if (positions.length === 0) return true;
  return positions.some((change) => change.dragging === false);
}

export function graphChangeKindFromNodeChanges(
  changes: ReadonlyArray<EmitNodeChange>,
): GraphChangeKind {
  const mutating = changes.filter(
    (change) => change.type !== "select" && change.type !== "dimensions",
  );
  if (
    mutating.length > 0 &&
    mutating.every((change) => change.type === "position")
  ) {
    return "position";
  }
  return "graph";
}
