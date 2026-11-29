import { useCallback, useMemo, useRef } from "react";
import type { SerializedGraph } from "@haptic/core";
import { useEditorReadOnly } from "@haptic/editor-kit";
import type { GraphEditorProps } from "@haptic/graph-ui";
import type { ClassHierarchy } from "@haptic/scripting";
import { scriptCatalogPaletteNode } from "../services/graph-validation";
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
 * commits nothing. The callbacks are stable and read the latest graph only when used. Under a
 * read-only `EditorReadOnlyContext` the canvas gets none.
 */
export function useScriptGraphPinActions({
  graph,
  commit,
  hierarchy,
  refreshNodes,
}: {
  graph: SerializedGraph | null;
  commit: (next: SerializedGraph) => void;
  hierarchy: ClassHierarchy;
  /** `graph` with these nodes rebuilt from their definitions, or null when nothing changes. */
  refreshNodes?: (graph: SerializedGraph, nodeIds: readonly string[]) => SerializedGraph | null;
}): ScriptGraphPinActions {
  const editable = !useEditorReadOnly();
  const latest = useRef({ graph, commit, refreshNodes });
  latest.current = { graph, commit, refreshNodes };
  const pinConversion = useMemo(
    () => scriptPinConversion({ hierarchy, paletteNodeFor: (nodeType) => scriptCatalogPaletteNode(nodeType) }),
    [hierarchy],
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
    const { graph: current, commit: apply, refreshNodes: refresh } = latest.current;
    const next = current && refresh ? refresh(current, nodeIds) : null;
    if (next) apply(next);
  }, []);
  const refreshes = refreshNodes !== undefined;
  return useMemo(
    () => (editable
      ? { onAddPin, pinConversion, contextMenuItemsForPin, ...(refreshes ? { onRefreshNodes } : {}) }
      : {}),
    [contextMenuItemsForPin, editable, onAddPin, onRefreshNodes, pinConversion, refreshes],
  );
}
