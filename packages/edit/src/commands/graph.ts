import type { SerializedGraph } from "@haptic/core";
import type { EditCommand } from "../command";
import { retainedFieldBytes, snapshotBytes } from "../snapshot-bytes";

export class MoveNodeCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.moveNode";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly mergeKey: string;
  readonly nodeId: string;
  readonly from: { x: number; y: number };
  readonly to: { x: number; y: number };

  constructor(
    nodeId: string,
    from: { x: number; y: number },
    to: { x: number; y: number },
  ) {
    this.nodeId = nodeId;
    this.from = from;
    this.to = to;
    this.mergeKey = `move:${nodeId}`;
  }

  apply(doc: SerializedGraph): SerializedGraph {
    return {
      ...doc,
      nodes: doc.nodes.map((node) =>
        node.id === this.nodeId ? { ...node, position: { ...this.to } } : node,
      ),
    };
  }

  invert(): MoveNodeCommand {
    return new MoveNodeCommand(this.nodeId, this.to, this.from);
  }

  coalesce(next: EditCommand<SerializedGraph>): MoveNodeCommand | undefined {
    if (!(next instanceof MoveNodeCommand) || next.nodeId !== this.nodeId) return undefined;
    return new MoveNodeCommand(this.nodeId, this.from, next.to);
  }
}

export class AddEdgeCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.addEdge";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly edge: SerializedGraph["edges"][number];
  readonly index?: number;

  constructor(
    edge: SerializedGraph["edges"][number],
    index?: number,
  ) {
    this.edge = edge;
    this.index = index;
  }

  apply(doc: SerializedGraph): SerializedGraph {
    if (doc.edges.some((entry) => entry.id === this.edge.id)) {
      return doc;
    }
    return {
      ...doc,
      edges: [
        ...doc.edges.slice(0, this.index ?? doc.edges.length),
        this.edge,
        ...doc.edges.slice(this.index ?? doc.edges.length),
      ],
    };
  }

  invert(): RemoveEdgeCommand {
    return new RemoveEdgeCommand(this.edge, this.index);
  }
}

export class RemoveEdgeCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.removeEdge";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly edge: SerializedGraph["edges"][number];
  readonly index?: number;

  constructor(
    edge: SerializedGraph["edges"][number],
    index?: number,
  ) {
    this.edge = edge;
    this.index = index;
  }

  apply(doc: SerializedGraph): SerializedGraph {
    return {
      ...doc,
      edges: doc.edges.filter((entry) => entry.id !== this.edge.id),
    };
  }

  invert(): AddEdgeCommand {
    return new AddEdgeCommand(this.edge, this.index);
  }
}

export class SetNodeDataCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.setNodeData";
  readonly mergeKey: string;
  readonly nodeId: string;
  readonly from: Record<string, unknown>;
  readonly to: Record<string, unknown>;
  #fromBytes?: number;
  #toBytes?: number;
  /**
   * Captured payload size so snapshot-style data edits count toward the byte
   * budget. Each side is measured on first read and memoised, and inverting
   * or coalescing carries the measured sides, so each sample of a scrub
   * measures only its new `to`.
   */
  get byteSize(): number {
    this.#fromBytes ??= snapshotBytes(this.from);
    this.#toBytes ??= snapshotBytes(this.to);
    return this.#fromBytes + this.#toBytes;
  }

  constructor(
    nodeId: string,
    from: Record<string, unknown>,
    to: Record<string, unknown>,
    mergeKey?: string,
  ) {
    this.nodeId = nodeId;
    this.from = from;
    this.to = to;
    this.mergeKey = mergeKey ?? `data:${nodeId}`;
  }

  apply(doc: SerializedGraph): SerializedGraph {
    return {
      ...doc,
      nodes: doc.nodes.map((node) =>
        node.id === this.nodeId ? { ...node, data: { ...this.to } } : node,
      ),
    };
  }

  invert(): SetNodeDataCommand {
    const inverse = new SetNodeDataCommand(
      this.nodeId,
      this.to,
      this.from,
      this.mergeKey,
    );
    inverse.#fromBytes = this.#toBytes;
    inverse.#toBytes = this.#fromBytes;
    return inverse;
  }

  /** A gesture keeps only its first `from` and its latest `to`. */
  coalesce(next: EditCommand<SerializedGraph>): SetNodeDataCommand | undefined {
    if (
      !(next instanceof SetNodeDataCommand) ||
      next.nodeId !== this.nodeId ||
      next.mergeKey !== this.mergeKey
    ) {
      return undefined;
    }
    const merged = new SetNodeDataCommand(this.nodeId, this.from, next.to, this.mergeKey);
    merged.#fromBytes = this.#fromBytes;
    merged.#toBytes = next.#toBytes;
    return merged;
  }
}

export class AddNodeCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.addNode";
  readonly node: SerializedGraph["nodes"][number];
  readonly index?: number;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes(this.node));
  }

  constructor(
    node: SerializedGraph["nodes"][number],
    index?: number,
  ) {
    this.node = node;
    this.index = index;
  }

  apply(doc: SerializedGraph): SerializedGraph {
    if (doc.nodes.some((entry) => entry.id === this.node.id)) {
      return doc;
    }
    return {
      ...doc,
      nodes: [
        ...doc.nodes.slice(0, this.index ?? doc.nodes.length),
        this.node,
        ...doc.nodes.slice(this.index ?? doc.nodes.length),
      ],
    };
  }

  invert(): RemoveNodeCommand {
    return new RemoveNodeCommand(this.node, this.index);
  }
}

export class RemoveNodeCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.removeNode";
  readonly node: SerializedGraph["nodes"][number];
  readonly index?: number;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes(this.node));
  }

  constructor(
    node: SerializedGraph["nodes"][number],
    index?: number,
  ) {
    this.node = node;
    this.index = index;
  }

  /**
   * Removes only the node, so `invert` restores exactly what was removed.
   * Callers remove the node's edges with their own RemoveEdgeCommands first,
   * as diffGraphCommands does.
   */
  apply(doc: SerializedGraph): SerializedGraph {
    return {
      ...doc,
      nodes: doc.nodes.filter((entry) => entry.id !== this.node.id),
    };
  }

  invert(): AddNodeCommand {
    return new AddNodeCommand(this.node, this.index);
  }
}

export class SetGraphMembersCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.setMembers";
  readonly from: SerializedGraph["members"];
  readonly to: SerializedGraph["members"];
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }

  constructor(
    from: SerializedGraph["members"],
    to: SerializedGraph["members"],
  ) {
    this.from = from;
    this.to = to;
  }

  apply(doc: SerializedGraph): SerializedGraph {
    if (this.to === undefined) {
      const next = { ...doc };
      delete next.members;
      return next;
    }
    return { ...doc, members: this.to };
  }

  invert(): SetGraphMembersCommand {
    return new SetGraphMembersCommand(this.to, this.from);
  }
}

export class SetGraphComponentsCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.setComponents";
  readonly from: SerializedGraph["components"];
  readonly to: SerializedGraph["components"];
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }

  constructor(
    from: SerializedGraph["components"],
    to: SerializedGraph["components"],
  ) {
    this.from = from;
    this.to = to;
  }

  apply(doc: SerializedGraph): SerializedGraph {
    if (this.to === undefined) {
      const next = { ...doc };
      delete next.components;
      return next;
    }
    return { ...doc, components: this.to };
  }

  invert(): SetGraphComponentsCommand {
    return new SetGraphComponentsCommand(this.to, this.from);
  }
}

export class SetGraphFunctionGraphsCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.setFunctionGraphs";
  readonly from: SerializedGraph["functionGraphs"];
  readonly to: SerializedGraph["functionGraphs"];
  /** Set when the edit stays inside one function graph, so a scrub coalesces. */
  readonly mergeKey?: string;
  #fromBytes?: number;
  #toBytes?: number;
  /**
   * Retained snapshot cost. Each side is measured on first read and memoised,
   * and inverting or coalescing carries the measured sides, so each sample of
   * a scrub measures only its new `to`.
   */
  get byteSize(): number {
    this.#fromBytes ??= snapshotBytes(this.from);
    this.#toBytes ??= snapshotBytes(this.to);
    return this.#fromBytes + this.#toBytes;
  }

  constructor(
    from: SerializedGraph["functionGraphs"],
    to: SerializedGraph["functionGraphs"],
    mergeKey?: string,
  ) {
    this.from = from;
    this.to = to;
    if (mergeKey) this.mergeKey = mergeKey;
  }

  apply(doc: SerializedGraph): SerializedGraph {
    if (this.to === undefined) {
      const next = { ...doc };
      delete next.functionGraphs;
      return next;
    }
    return { ...doc, functionGraphs: this.to };
  }

  invert(): SetGraphFunctionGraphsCommand {
    const inverse = new SetGraphFunctionGraphsCommand(this.to, this.from, this.mergeKey);
    inverse.#fromBytes = this.#toBytes;
    inverse.#toBytes = this.#fromBytes;
    return inverse;
  }

  /** A gesture keeps only its first `from` and its latest `to`. */
  coalesce(
    next: EditCommand<SerializedGraph>,
  ): SetGraphFunctionGraphsCommand | undefined {
    if (
      !(next instanceof SetGraphFunctionGraphsCommand) ||
      this.mergeKey === undefined ||
      next.mergeKey !== this.mergeKey
    ) {
      return undefined;
    }
    const merged = new SetGraphFunctionGraphsCommand(this.from, next.to, this.mergeKey);
    merged.#fromBytes = this.#fromBytes;
    merged.#toBytes = next.#toBytes;
    return merged;
  }
}

export class SetGraphActorDefaultsCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.setActorDefaults";
  readonly from: SerializedGraph["actorDefaults"];
  readonly to: SerializedGraph["actorDefaults"];
  readonly byteSize: number;

  constructor(
    from: SerializedGraph["actorDefaults"],
    to: SerializedGraph["actorDefaults"],
  ) {
    this.from = from;
    this.to = to;
    this.byteSize = snapshotBytes({ from, to });
  }

  apply(doc: SerializedGraph): SerializedGraph {
    if (this.to === undefined) {
      const next = { ...doc };
      delete next.actorDefaults;
      return next;
    }
    return { ...doc, actorDefaults: this.to };
  }

  invert(): SetGraphActorDefaultsCommand {
    return new SetGraphActorDefaultsCommand(this.to, this.from);
  }
}

export class SetGraphGameInstanceDefaultsCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.setGameInstanceDefaults";
  readonly from: SerializedGraph["gameInstanceDefaults"];
  readonly to: SerializedGraph["gameInstanceDefaults"];
  readonly byteSize: number;

  constructor(
    from: SerializedGraph["gameInstanceDefaults"],
    to: SerializedGraph["gameInstanceDefaults"],
  ) {
    this.from = from;
    this.to = to;
    this.byteSize = snapshotBytes({ from, to });
  }

  apply(doc: SerializedGraph): SerializedGraph {
    if (this.to === undefined) {
      const next = { ...doc };
      delete next.gameInstanceDefaults;
      return next;
    }
    return { ...doc, gameInstanceDefaults: this.to };
  }

  invert(): SetGraphGameInstanceDefaultsCommand {
    return new SetGraphGameInstanceDefaultsCommand(this.to, this.from);
  }
}

export class SetGraphOverlayDesignCommand implements EditCommand<SerializedGraph> {
  readonly type = "graph.setOverlayDesign";
  readonly from: SerializedGraph["overlayDesign"];
  readonly to: SerializedGraph["overlayDesign"];
  readonly byteSize: number;

  constructor(
    from: SerializedGraph["overlayDesign"],
    to: SerializedGraph["overlayDesign"],
  ) {
    this.from = from;
    this.to = to;
    this.byteSize = snapshotBytes({ from, to });
  }

  apply(doc: SerializedGraph): SerializedGraph {
    if (this.to === undefined) {
      const next = { ...doc };
      delete next.overlayDesign;
      return next;
    }
    return { ...doc, overlayDesign: this.to };
  }

  invert(): SetGraphOverlayDesignCommand {
    return new SetGraphOverlayDesignCommand(this.to, this.from);
  }
}

export function createMoveNodeCommandFromJson(
  payload: Record<string, unknown>,
): MoveNodeCommand {
  const from = payload.from as { x: number; y: number };
  const to = payload.to as { x: number; y: number };
  return new MoveNodeCommand(String(payload.nodeId), from, to);
}

export function createAddEdgeCommandFromJson(
  payload: Record<string, unknown>,
): AddEdgeCommand {
  return new AddEdgeCommand(
    payload.edge as SerializedGraph["edges"][number],
    typeof payload.index === "number" ? payload.index : undefined,
  );
}

export function createRemoveEdgeCommandFromJson(
  payload: Record<string, unknown>,
): RemoveEdgeCommand {
  return new RemoveEdgeCommand(
    payload.edge as SerializedGraph["edges"][number],
    typeof payload.index === "number" ? payload.index : undefined,
  );
}

export function createSetNodeDataCommandFromJson(
  payload: Record<string, unknown>,
): SetNodeDataCommand {
  return new SetNodeDataCommand(
    String(payload.nodeId),
    payload.from as Record<string, unknown>,
    payload.to as Record<string, unknown>,
    payload.mergeKey ? String(payload.mergeKey) : undefined,
  );
}

export function createAddNodeCommandFromJson(
  payload: Record<string, unknown>,
): AddNodeCommand {
  return new AddNodeCommand(
    payload.node as SerializedGraph["nodes"][number],
    typeof payload.index === "number" ? payload.index : undefined,
  );
}

export function createRemoveNodeCommandFromJson(
  payload: Record<string, unknown>,
): RemoveNodeCommand {
  return new RemoveNodeCommand(
    payload.node as SerializedGraph["nodes"][number],
    typeof payload.index === "number" ? payload.index : undefined,
  );
}

export function createSetGraphMembersCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphMembersCommand {
  return new SetGraphMembersCommand(
    payload.from as SerializedGraph["members"],
    payload.to as SerializedGraph["members"],
  );
}

export function createSetGraphComponentsCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphComponentsCommand {
  return new SetGraphComponentsCommand(
    payload.from as SerializedGraph["components"],
    payload.to as SerializedGraph["components"],
  );
}

export function createSetGraphFunctionGraphsCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphFunctionGraphsCommand {
  return new SetGraphFunctionGraphsCommand(
    payload.from as SerializedGraph["functionGraphs"],
    payload.to as SerializedGraph["functionGraphs"],
    payload.mergeKey ? String(payload.mergeKey) : undefined,
  );
}

export function createSetGraphActorDefaultsCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphActorDefaultsCommand {
  return new SetGraphActorDefaultsCommand(
    payload.from as SerializedGraph["actorDefaults"],
    payload.to as SerializedGraph["actorDefaults"],
  );
}

export function createSetGraphGameInstanceDefaultsCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphGameInstanceDefaultsCommand {
  return new SetGraphGameInstanceDefaultsCommand(
    payload.from as SerializedGraph["gameInstanceDefaults"],
    payload.to as SerializedGraph["gameInstanceDefaults"],
  );
}

export function createSetGraphOverlayDesignCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphOverlayDesignCommand {
  return new SetGraphOverlayDesignCommand(
    payload.from as SerializedGraph["overlayDesign"],
    payload.to as SerializedGraph["overlayDesign"],
  );
}
