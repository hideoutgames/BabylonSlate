import type { OrientedConnection } from "./graph-connect";

export type ProximityPin = {
  nodeId: string;
  pinId: string;
  direction: "in" | "out";
  /** Measured handle center in graph coordinates. */
  x: number;
  y: number;
};

export type ProximityEdge = Pick<OrientedConnection, "source" | "target"> & {
  id?: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

/** A suggested wire, how far apart its pins are, and the existing wires connecting it would replace. */
export type ProximitySuggestion<E extends ProximityEdge = ProximityEdge> = {
  connection: OrientedConnection;
  distance: number;
  replaces: readonly E[];
};

type ProximityOptions<E extends ProximityEdge> = {
  pins: readonly ProximityPin[];
  edges: readonly E[];
  movingNodeIds: ReadonlySet<string>;
  /** Graph-coordinate radius; callers divide screen pixels by viewport zoom. */
  maxDistance: number;
  resolveConnection?: (
    connection: OrientedConnection,
  ) => OrientedConnection | null;
  isValidConnection: (connection: OrientedConnection) => boolean;
  /**
   * Which ends of a connection drop their other wires when it connects (exclusive pins); the
   * host's manual wiring rule. Ends it leaves out keep their wires and gain another.
   */
  replacesEnds?: (connection: OrientedConnection) => { source: boolean; target: boolean };
};

function pinKey(nodeId: string, pinId: string): string {
  return `${nodeId}\u0000${pinId}`;
}

type EdgeIndex<E> = { outgoing: Map<string, E[]>; incoming: Map<string, E[]> };

/** Edges stay the same array for a whole node drag, so each tick reuses its pin index. */
const indexByEdges = new WeakMap<readonly ProximityEdge[], EdgeIndex<ProximityEdge>>();

function edgeIndex<E extends ProximityEdge>(edges: readonly E[]): EdgeIndex<E> {
  const cached = indexByEdges.get(edges) as EdgeIndex<E> | undefined;
  if (cached) return cached;
  const index: EdgeIndex<E> = { outgoing: new Map(), incoming: new Map() };
  const add = (map: Map<string, E[]>, key: string, edge: E) => {
    const list = map.get(key);
    if (list) list.push(edge);
    else map.set(key, [edge]);
  };
  for (const edge of edges) {
    if (edge.sourceHandle != null) add(index.outgoing, pinKey(edge.source, edge.sourceHandle), edge);
    if (edge.targetHandle != null) add(index.incoming, pinKey(edge.target, edge.targetHandle), edge);
  }
  indexByEdges.set(edges, index as EdgeIndex<ProximityEdge>);
  return index;
}

function compareConnections(
  left: OrientedConnection,
  right: OrientedConnection,
): number {
  for (const field of [
    "source",
    "sourceHandle",
    "target",
    "targetHandle",
  ] as const) {
    if (left[field] < right[field]) return -1;
    if (left[field] > right[field]) return 1;
  }
  return 0;
}

/** The box around a set of pin centres (non-finite ones left out); null for none. */
export type PinBox = { minX: number; minY: number; maxX: number; maxY: number };

export function pinBox(pins: readonly ProximityPin[]): PinBox | null {
  let box: PinBox | null = null;
  for (const { x, y } of pins) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (!box) box = { minX: x, minY: y, maxX: x, maxY: y };
    else {
      box.minX = Math.min(box.minX, x);
      box.minY = Math.min(box.minY, y);
      box.maxX = Math.max(box.maxX, x);
      box.maxY = Math.max(box.maxY, y);
    }
  }
  return box;
}

/**
 * Whether pins inside `box` can be within `maxDistance` of a pin inside
 * `reach` (the moving pins' box). Pins it rules out can join no suggestion:
 * `findProximityConnections` pairs, and after resolving re-checks, only a
 * moving and a stationary pin at most `maxDistance` apart, so leaving them
 * out of its `pins` changes nothing it returns.
 */
export function pinBoxWithinReach(box: PinBox | null, reach: PinBox, maxDistance: number): boolean {
  if (!box) return false;
  return !(box.maxX < reach.minX - maxDistance || box.minX > reach.maxX + maxDistance ||
    box.maxY < reach.minY - maxDistance || box.minY > reach.maxY + maxDistance);
}

/**
 * Suggest wires between nearby facing pins of the moving and the stationary nodes, as a manual
 * wire would connect them: a pin that takes several wires gains one, an exclusive pin's wire is
 * replaced. Nearest first, each pin joins at most one suggestion, and an existing wire whose pins
 * are in range holds its pins against any farther suggestion, so nudging a linked node never
 * flips its wires. Never suggests a pair that is already linked, or one that would replace a wire
 * inside the moving selection.
 */
export function findProximityConnections<E extends ProximityEdge>({
  pins,
  edges,
  movingNodeIds,
  maxDistance,
  resolveConnection,
  isValidConnection,
  replacesEnds,
}: ProximityOptions<E>): ProximitySuggestion<E>[] {
  if (
    movingNodeIds.size === 0 ||
    !Number.isFinite(maxDistance) ||
    maxDistance < 0
  ) {
    return [];
  }

  const { outgoing, incoming } = edgeIndex(edges);
  const available = new Map<string, ProximityPin>();
  const movingOutputs: ProximityPin[] = [];
  const movingInputs: ProximityPin[] = [];
  const stationaryOutputs: ProximityPin[] = [];
  const stationaryInputs: ProximityPin[] = [];
  for (const pin of pins) {
    if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y)) continue;
    available.set(pinKey(pin.nodeId, pin.pinId), pin);
    const moving = movingNodeIds.has(pin.nodeId);
    const group =
      pin.direction === "out"
        ? moving
          ? movingOutputs
          : stationaryOutputs
        : moving
          ? movingInputs
          : stationaryInputs;
    group.push(pin);
  }

  const maxDistanceSquared = maxDistance * maxDistance;
  function distanceSquared(
    source: ProximityPin,
    target: ProximityPin,
  ): number | null {
    if (
      source.nodeId === target.nodeId ||
      source.direction !== "out" ||
      target.direction !== "in" ||
      movingNodeIds.has(source.nodeId) === movingNodeIds.has(target.nodeId)
    ) {
      return null;
    }
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const distance = dx * dx + dy * dy;
    return dx >= 0 && distance <= maxDistanceSquared ? distance : null;
  }

  type Entry = {
    source: string;
    target: string;
    distance: number;
    /** An existing wire: it holds its pins but suggests nothing. */
    suggestion: ProximitySuggestion<E> | null;
  };
  const entries: Entry[] = [];
  function consider(source: ProximityPin, target: ProximityPin): void {
    if (distanceSquared(source, target) === null) return;
    const raw: OrientedConnection = {
      source: source.nodeId,
      sourceHandle: source.pinId,
      target: target.nodeId,
      targetHandle: target.pinId,
    };
    const connection = resolveConnection ? resolveConnection(raw) : raw;
    if (!connection) return;
    const sourceKey = pinKey(connection.source, connection.sourceHandle);
    const targetKey = pinKey(connection.target, connection.targetHandle);
    const resolvedSource = available.get(sourceKey);
    const resolvedTarget = available.get(targetKey);
    if (!resolvedSource || !resolvedTarget) return;
    const distance = distanceSquared(resolvedSource, resolvedTarget);
    if (distance === null) return;
    const fromSource = outgoing.get(sourceKey) ?? [];
    if (fromSource.some((edge) => edge.target === connection.target && edge.targetHandle === connection.targetHandle)) return;
    if (!isValidConnection(connection)) return;
    const ends = replacesEnds?.(connection);
    const replaces: E[] = ends?.source ? [...fromSource] : [];
    if (ends?.target) {
      for (const edge of incoming.get(targetKey) ?? []) if (!replaces.includes(edge)) replaces.push(edge);
    }
    if (replaces.some((edge) => movingNodeIds.has(edge.source) && movingNodeIds.has(edge.target))) return;
    entries.push({
      source: sourceKey,
      target: targetKey,
      distance,
      suggestion: { connection, distance: Math.sqrt(distance), replaces },
    });
  }

  // An existing wire between a moving and a stationary pin in range.
  function holdExisting(source: ProximityPin, targetNode: string, targetHandle: string | null | undefined): void {
    if (targetHandle == null) return;
    const targetKey = pinKey(targetNode, targetHandle);
    const target = available.get(targetKey);
    const distance = target && distanceSquared(source, target);
    if (distance == null) return;
    entries.push({ source: pinKey(source.nodeId, source.pinId), target: targetKey, distance, suggestion: null });
  }

  for (const source of movingOutputs) {
    for (const target of stationaryInputs) consider(source, target);
    for (const edge of outgoing.get(pinKey(source.nodeId, source.pinId)) ?? []) {
      holdExisting(source, edge.target, edge.targetHandle);
    }
  }
  for (const target of movingInputs) {
    for (const edge of incoming.get(pinKey(target.nodeId, target.pinId)) ?? []) {
      const source = edge.sourceHandle == null ? undefined : available.get(pinKey(edge.source, edge.sourceHandle));
      if (source) holdExisting(source, target.nodeId, target.pinId);
    }
  }
  for (const source of stationaryOutputs) {
    for (const target of movingInputs) consider(source, target);
  }
  entries.sort(
    (left, right) =>
      left.distance - right.distance ||
      // At the same distance an existing wire keeps its pins.
      (left.suggestion ? 1 : 0) - (right.suggestion ? 1 : 0) ||
      (left.suggestion && right.suggestion
        ? compareConnections(left.suggestion.connection, right.suggestion.connection)
        : 0),
  );

  const claimed = new Set<string>();
  const suggestions: ProximitySuggestion<E>[] = [];
  for (const { source, target, suggestion } of entries) {
    if (!suggestion) {
      claimed.add(source);
      claimed.add(target);
      continue;
    }
    if (claimed.has(source) || claimed.has(target)) continue;
    claimed.add(source);
    claimed.add(target);
    suggestions.push(suggestion);
  }
  return suggestions;
}
