/**
 * Refresh Node on a Script graph canvas (Class, Scene, Scene Layer, Timeline and Animation Object scripts,
 * and Animation Graph rule and pose graphs): the graph with each chosen node rebuilt from its catalog
 * definition and the graph around it, exactly as hydration rebuilds a node whose type always regenerates
 * its pins (`shouldRegeneratePins`), then the same follow-ups (operand retyping, pruning wires to pins
 * that are gone and Variable or Data wires that no longer type-check).
 *
 * What a refresh keeps: every Script node keeps its user state in its data, never only in its saved pins:
 * signatures in `pins` rows, Add Pin / Remove Pin in `count`, Convert Pin in the operand type properties,
 * pin values in `default:<pin>`, a Math Expression in its formula. Those all stay, and the pins are
 * rebuilt from them, so nothing a user authored is lost. A node whose type has no definition (its
 * plugin is gone) keeps its saved pins, as every hydration leaves it.
 */
import type { SerializedGraph } from "@haptic/core";
import { canonicalGraphSignature } from "@haptic/graph-ui";
import type { NodeRegistry } from "@haptic/scripting";
import { hydrateSerializedGraphForEditor } from "./graph-hydration";
import type { HydrateGraphOptions } from "./graph-node-refresh";

/**
 * `graph` (as the canvas shows it, hydrated) with `nodeIds` rebuilt, or null when that changes nothing,
 * so a healthy node's refresh makes no change and no Undo step. `prepare` is the host's own pass before
 * its hydration (a Scene script's owned Get nodes and Timeline Clip nodes), run here as there.
 */
export function refreshScriptGraphNodes(
  graph: SerializedGraph,
  nodeIds: readonly string[],
  nodeRegistry: NodeRegistry,
  options?: HydrateGraphOptions,
  prepare: (graph: SerializedGraph) => SerializedGraph = (input) => input,
): SerializedGraph | null {
  if (nodeIds.length === 0) return null;
  const next = hydrateSerializedGraphForEditor(prepare(graph), nodeRegistry, {
    ...options,
    regenerateNodeIds: new Set(nodeIds),
  });
  return canonicalGraphSignature(next) === canonicalGraphSignature(graph) ? null : next;
}
