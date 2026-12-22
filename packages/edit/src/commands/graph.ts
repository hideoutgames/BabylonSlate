import type { SerializedGraph } from "@haptic/core";
import type { EditCommand } from "../command";
import { sameSnapshot } from "../changed-paths";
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

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to);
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

/** A Class field each `SetGraphFieldCommand` replaces whole. */
type GraphSnapshotField = "members" | "components" | "actorDefaults" | "classDefaults" | "gameInstanceDefaults" | "overlayDesign";

/**
 * Replaces one Class field whole. `mergeKey` (from `changedPathsMergeKey`: the
 * leaves an edit changes) lets a slider drag or scrub on one Inspector field
 * coalesce into one Undo step running from the first `from` to the last `to`.
 */
abstract class SetGraphFieldCommand<K extends GraphSnapshotField> implements EditCommand<SerializedGraph> {
  abstract readonly type: string;
  readonly from: SerializedGraph[K];
  readonly to: SerializedGraph[K];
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

  constructor(from: SerializedGraph[K], to: SerializedGraph[K], mergeKey?: string) {
    this.from = from;
    this.to = to;
    // Own fields are what the journal records: no key, no field.
    if (mergeKey) this.mergeKey = mergeKey;
  }

  /** The field this command replaces (a getter, so it is not an own field). */
  protected abstract get field(): K;

  protected abstract create(from: SerializedGraph[K], to: SerializedGraph[K], mergeKey?: string): this;

  apply(doc: SerializedGraph): SerializedGraph {
    if (this.to === undefined) {
      const next = { ...doc };
      delete next[this.field];
      return next;
    }
    return { ...doc, [this.field]: this.to };
  }

  invert(): this {
    const inverse = this.create(this.to, this.from, this.mergeKey);
    inverse.#fromBytes = this.#toBytes;
    inverse.#toBytes = this.#fromBytes;
    return inverse;
  }

  /** A gesture keeps only its first `from` and its latest `to`. */
  coalesce(next: EditCommand<SerializedGraph>): this | undefined {
    if (
      this.mergeKey === undefined ||
      next.mergeKey !== this.mergeKey ||
      next.constructor !== this.constructor
    ) {
      return undefined;
    }
    const later = next as this;
    const merged = this.create(this.from, later.to, this.mergeKey);
    merged.#fromBytes = this.#fromBytes;
    merged.#toBytes = later.#toBytes;
    return merged;
  }

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to);
  }
}

export class SetGraphMembersCommand extends SetGraphFieldCommand<"members"> {
  readonly type = "graph.setMembers";
  protected get field() { return "members" as const; }
  protected create(from: SerializedGraph["members"], to: SerializedGraph["members"], mergeKey?: string): this {
    return new SetGraphMembersCommand(from, to, mergeKey) as this;
  }
}

export class SetGraphComponentsCommand extends SetGraphFieldCommand<"components"> {
  readonly type = "graph.setComponents";
  protected get field() { return "components" as const; }
  protected create(from: SerializedGraph["components"], to: SerializedGraph["components"], mergeKey?: string): this {
    return new SetGraphComponentsCommand(from, to, mergeKey) as this;
  }
}

export class SetGraphActorDefaultsCommand extends SetGraphFieldCommand<"actorDefaults"> {
  readonly type = "graph.setActorDefaults";
  protected get field() { return "actorDefaults" as const; }
  protected create(from: SerializedGraph["actorDefaults"], to: SerializedGraph["actorDefaults"], mergeKey?: string): this {
    return new SetGraphActorDefaultsCommand(from, to, mergeKey) as this;
  }
}

export class SetGraphClassDefaultsCommand extends SetGraphFieldCommand<"classDefaults"> {
  readonly type = "graph.setClassDefaults";
  protected get field() { return "classDefaults" as const; }
  protected create(from: SerializedGraph["classDefaults"], to: SerializedGraph["classDefaults"], mergeKey?: string): this {
    return new SetGraphClassDefaultsCommand(from, to, mergeKey) as this;
  }
}

export class SetGraphGameInstanceDefaultsCommand extends SetGraphFieldCommand<"gameInstanceDefaults"> {
  readonly type = "graph.setGameInstanceDefaults";
  protected get field() { return "gameInstanceDefaults" as const; }
  protected create(
    from: SerializedGraph["gameInstanceDefaults"],
    to: SerializedGraph["gameInstanceDefaults"],
    mergeKey?: string,
  ): this {
    return new SetGraphGameInstanceDefaultsCommand(from, to, mergeKey) as this;
  }
}

export class SetGraphOverlayDesignCommand extends SetGraphFieldCommand<"overlayDesign"> {
  readonly type = "graph.setOverlayDesign";
  protected get field() { return "overlayDesign" as const; }
  protected create(from: SerializedGraph["overlayDesign"], to: SerializedGraph["overlayDesign"], mergeKey?: string): this {
    return new SetGraphOverlayDesignCommand(from, to, mergeKey) as this;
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
    payload.mergeKey ? String(payload.mergeKey) : undefined,
  );
}

export function createSetGraphComponentsCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphComponentsCommand {
  return new SetGraphComponentsCommand(
    payload.from as SerializedGraph["components"],
    payload.to as SerializedGraph["components"],
    payload.mergeKey ? String(payload.mergeKey) : undefined,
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
    payload.mergeKey ? String(payload.mergeKey) : undefined,
  );
}

export function createSetGraphClassDefaultsCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphClassDefaultsCommand {
  return new SetGraphClassDefaultsCommand(
    payload.from as SerializedGraph["classDefaults"],
    payload.to as SerializedGraph["classDefaults"],
    payload.mergeKey ? String(payload.mergeKey) : undefined,
  );
}

export function createSetGraphGameInstanceDefaultsCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphGameInstanceDefaultsCommand {
  return new SetGraphGameInstanceDefaultsCommand(
    payload.from as SerializedGraph["gameInstanceDefaults"],
    payload.to as SerializedGraph["gameInstanceDefaults"],
    payload.mergeKey ? String(payload.mergeKey) : undefined,
  );
}

export function createSetGraphOverlayDesignCommandFromJson(
  payload: Record<string, unknown>,
): SetGraphOverlayDesignCommand {
  return new SetGraphOverlayDesignCommand(
    payload.from as SerializedGraph["overlayDesign"],
    payload.to as SerializedGraph["overlayDesign"],
    payload.mergeKey ? String(payload.mergeKey) : undefined,
  );
}
