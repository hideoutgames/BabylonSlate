import { useCallback, useMemo, useRef } from "react";
import type { SerializedGraph } from "@haptic/core";
import { useEditorReadOnly } from "@haptic/editor-kit";
import type { GraphEditorProps } from "@haptic/graph-ui";
import type { ClassHierarchy } from "@haptic/scripting";
import { scriptCatalogPaletteNode } from "../services/graph-validation";
import { enumToStringPaletteNode } from "../services/script-palette";
import type { ScriptPaletteOptions } from "../services/script-palette-members";
import { scriptPinConversion } from "../services/script-pin-conversion";
import { addPinToNode, scriptPinMenuItems } from "./graph-pin-menu";

export type ScriptGraphPinActions = Pick<
  GraphEditorProps,
  "onAddPin" | "pinConversion" | "contextMenuItemsForPin" | "onRefreshNodes"
>;

/**
 * The pin actions every editable Script graph canvas passes to its `GraphEditor`: the Add Pin
 * control, Convert to <Type> wires, the pin menu's Convert Pin, Add Pin and Remove Pin, and the node
 * menu's Refresh Node (when the host passes `refreshNodes`, its hydration with the nodes forced to
 * rebuild: `refreshScriptGraphNodes`). `graph` is the hydrated graph the canvas shows and `commit` the
 * host's canvas `onChange` path, so each action is one graph change, and a refresh that changes nothing
 * commits nothing. `graph` leaves out the document's wires to pins that are gone (`storedEdges` has them), so a refresh
 * of a node with one commits `graph` without it. The callbacks are stable and read the latest graph only when used. Under a
 * read-only `EditorReadOnlyContext` the canvas gets none.
 */
export function useScriptGraphPinActions({
  graph,
  storedEdges,
  commit,
  hierarchy,
  enums,
  refreshNodes,
}: {
  graph: SerializedGraph | null;
  /** The wires the document holds for `graph`. */
  storedEdges?: SerializedGraph["edges"];
  commit: (next: SerializedGraph) => void;
  hierarchy: ClassHierarchy;
  /** The Enums the graph's palette lists, for a wire from one of them to a String input. */
  enums: ScriptPaletteOptions["enums"];
  /** `graph` with these nodes rebuilt from their definitions, or null when nothing changes. */
  refreshNodes?: (graph: SerializedGraph, nodeIds: readonly string[]) => SerializedGraph | null;
}): ScriptGraphPinActions {
  const editable = !useEditorReadOnly();
  const latest = useRef({ graph, storedEdges, commit, refreshNodes });
  latest.current = { graph, storedEdges, commit, refreshNodes };
  const pinConversion = useMemo(
    () => scriptPinConversion({
      hierarchy,
      paletteNodeFor: (nodeType) => scriptCatalogPaletteNode(nodeType),
      enumToStringFor: (enumGuid) => {
        const entry = enums?.find((candidate) => candidate.guid === enumGuid);
        return entry && enumToStringPaletteNode(entry);
      },
    }),
    [enums, hierarchy],
  );
  const onAddPin = useCallback((nodeId: string) => {
    const { graph: current, commit: apply } = latest.current;
    const next = current ? addPinToNode(current, nodeId) : null;
    if (next) apply(next);
  }, []);
  const contextMenuItemsForPin = useCallback((nodeId: string, pinId: string) => {
    const { graph: current, commit: apply } = latest.current;
    return current ? scriptPinMenuItems(current, nodeId, pinId, apply) : [];
  }, []);
  const onRefreshNodes = useCallback((nodeIds: string[]) => {
    const { graph: current, storedEdges: stored = [], commit: apply, refreshNodes: refresh } = latest.current;
    if (!current || !refresh) return;
    const next = refresh(current, nodeIds);
    if (next) {
      apply(next);
      return;
    }
    const shown = new Set(current.edges.map((edge) => edge.id));
    if (stored.some((edge) => !shown.has(edge.id) && (nodeIds.includes(edge.source) || nodeIds.includes(edge.target)))) apply(current);
  }, []);
  const refreshes = refreshNodes !== undefined;
  return useMemo(
    () => (editable
      ? { onAddPin, pinConversion, contextMenuItemsForPin, ...(refreshes ? { onRefreshNodes } : {}) }
      : {}),
    [contextMenuItemsForPin, editable, onAddPin, onRefreshNodes, pinConversion, refreshes],
  );
}
