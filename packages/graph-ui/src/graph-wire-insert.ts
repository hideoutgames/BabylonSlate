import type { OrientedConnection } from "./graph-connect";
import type { ProximityPin } from "./graph-proximity";
import { wireBounds, wirePathDistance } from "./graph-wire-path";

/** An existing execution wire and its drawn ends. */
export type InsertionWire = { id: string; source: ProximityPin; target: ProximityPin };

/** Dropping a node onto a wire: the wire it replaces and the two wires through the node. */
export type WireInsertion = {
  edgeId: string;
  incoming: OrientedConnection;
  outgoing: OrientedConnection;
  /** The farther of the node's two pins from the wire. */
  distance: number;
};

type WireInsertionOptions = {
  /** The dragged node's execution input and output. */
  input: ProximityPin;
  output: ProximityPin;
  wires: Iterable<InsertionWire>;
  /** Graph-coordinate radius; callers divide screen pixels by viewport zoom. */
  maxDistance: number;
  /** Whether both halves connect; an insertion it refuses is never suggested. */
  isValidInsertion?: (incoming: OrientedConnection, outgoing: OrientedConnection) => boolean;
};

/**
 * The wire a dragged node with an execution input and output would be inserted into: the nearest
 * wire (by the farther of the two pins) that both pins are within `maxDistance` of, with the input
 * no farther along the wire than the output, so the node fits the wire and faces its flow. Wires
 * touching the node are left alone. Ties go to the lower edge id.
 */
export function findWireInsertion({
  input,
  output,
  wires,
  maxDistance,
  isValidInsertion,
}: WireInsertionOptions): WireInsertion | null {
  if (
    input.nodeId !== output.nodeId ||
    input.direction !== "in" ||
    output.direction !== "out" ||
    !Number.isFinite(maxDistance) ||
    maxDistance < 0
  ) {
    return null;
  }
  const nodeId = input.nodeId;
  let best: WireInsertion | null = null;
  for (const wire of wires) {
    const { source, target } = wire;
    if (source.nodeId === nodeId || target.nodeId === nodeId) continue;
    const bounds = wireBounds(source, target);
    if (
      [input, output].some(
        (pin) =>
          !(pin.x >= bounds.minX - maxDistance && pin.x <= bounds.maxX + maxDistance &&
            pin.y >= bounds.minY - maxDistance && pin.y <= bounds.maxY + maxDistance),
      )
    ) {
      continue;
    }
    const near = wirePathDistance(input, source, target);
    if (near.distance > maxDistance) continue;
    const far = wirePathDistance(output, source, target);
    if (far.distance > maxDistance || near.t > far.t) continue;
    const distance = Math.max(near.distance, far.distance);
    if (best && (distance > best.distance || (distance === best.distance && wire.id >= best.edgeId))) continue;
    const incoming = { source: source.nodeId, sourceHandle: source.pinId, target: nodeId, targetHandle: input.pinId };
    const outgoing = { source: nodeId, sourceHandle: output.pinId, target: target.nodeId, targetHandle: target.pinId };
    if (isValidInsertion && !isValidInsertion(incoming, outgoing)) continue;
    best = { edgeId: wire.id, incoming, outgoing, distance };
  }
  return best;
}
