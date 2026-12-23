import {
  createContext,
  use,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { SerializedGraph } from "@haptic/core";
import type { GraphCanvasDropApi } from "@haptic/graph-ui";
import { useOptionalPrefabEditing } from "./prefab-editing-context";
import { sameIds } from "./document-subscriptions";

/**
 * The focused graph canvas, as drops from the Class panel reach it: hit-testing, placement and value-drag snapping,
 * plus the canvas's own hydration of a node it would add (its pins and title, as the canvas shows them).
 */
export type EditorGraphCanvasApi = GraphCanvasDropApi & {
  hydrateNode?(node: SerializedGraph["nodes"][number]): SerializedGraph["nodes"][number];
};

/** The selection in a document's graph tabs, which they share. */
export interface GraphSelection {
  selectedNodeIds: string[];
  selectedMemberId: string | null;
}

export interface GraphEditingContextValue {
  setSelectedNodeIds: (nodeIds: string[]) => void;
  setSelectedMemberId: (id: string | null) => void;
  /**
   * The graph tab last focused: a function member id, or null for the Class
   * Event Graph. Class, Inspector, and drops target this graph.
   */
  activeFunctionId: string | null;
  setActiveFunctionId: (id: string | null) => void;
  /** Fall back to the Event Graph when this function's tab goes away. */
  releaseActiveFunctionId: (id: string) => void;
  canvasDropApi: EditorGraphCanvasApi | null;
  setCanvasDropApi: (api: EditorGraphCanvasApi | null) => void;
  /**
   * A custom event node whose header should open its inline rename (Rename Event in the
   * Inspector). The Event Graph takes it once the node is on its canvas and clears it.
   */
  eventRenameRequest: string | null;
  requestEventRename: (nodeId: string) => void;
  clearEventRenameRequest: () => void;
}

const GraphEditingContext = createContext<GraphEditingContextValue | null>(
  null,
);
// Apart from the rest, so a selection renders only the panels that read it.
const GraphSelectionContext = createContext<GraphSelection | null>(null);
const NO_SELECTION: GraphSelection = { selectedNodeIds: [], selectedMemberId: null };

/**
 * Inspector target: canvas selection first, then Compiler Results / Play focus.
 * Does not fall back to an ExecuteScript node.
 */
export function resolveInspectorNodeId(
  selectedNodeIds: readonly string[],
  focusDiagnosticNodeId?: string,
  playFocusedNodeId?: string | null,
): string | undefined {
  return (
    selectedNodeIds[0] ??
    focusDiagnosticNodeId ??
    playFocusedNodeId ??
    undefined
  );
}

export function GraphEditingProvider({
  children,
  initialSelectedMemberId = null,
  initialSelectedNodeIds = [],
  initialActiveFunctionId = null,
}: {
  children: ReactNode;
  initialSelectedMemberId?: string | null;
  initialSelectedNodeIds?: string[];
  initialActiveFunctionId?: string | null;
}) {
  const setPrefabSelectedId = useOptionalPrefabEditing()?.setSelectedId;
  const [selectedNodeIds, setSelectedNodeIdsState] = useState<string[]>(
    initialSelectedNodeIds,
  );
  const [selectedMemberId, setSelectedMemberIdState] = useState<string | null>(
    initialSelectedMemberId,
  );
  const [activeFunctionId, setActiveFunctionIdState] = useState<string | null>(
    initialActiveFunctionId,
  );
  const [canvasDropApi, setCanvasDropApi] = useState<EditorGraphCanvasApi | null>(
    null,
  );
  const [eventRenameRequest, setEventRenameRequest] = useState<string | null>(
    null,
  );
  const clearEventRenameRequest = useCallback(() => setEventRenameRequest(null), []);

  const setSelectedNodeIds = useCallback(
    (nodeIds: string[]) => {
      setSelectedNodeIdsState((current) =>
        sameIds(current, nodeIds) ? current : nodeIds,
      );
      if (nodeIds.length > 0) {
        setSelectedMemberIdState(null);
        setPrefabSelectedId?.(null);
      }
    },
    [setPrefabSelectedId],
  );

  const setSelectedMemberId = useCallback(
    (id: string | null) => {
      setSelectedMemberIdState(id);
      if (id) {
        setSelectedNodeIdsState([]);
        setPrefabSelectedId?.(null);
      }
    },
    [setPrefabSelectedId],
  );

  const setActiveFunctionId = useCallback((id: string | null) => {
    setActiveFunctionIdState(id);
  }, []);

  const releaseActiveFunctionId = useCallback((id: string) => {
    setActiveFunctionIdState((current) => (current === id ? null : current));
  }, []);

  const value = useMemo<GraphEditingContextValue>(
    () => ({
      setSelectedNodeIds,
      setSelectedMemberId,
      activeFunctionId,
      setActiveFunctionId,
      releaseActiveFunctionId,
      canvasDropApi,
      setCanvasDropApi,
      eventRenameRequest,
      requestEventRename: setEventRenameRequest,
      clearEventRenameRequest,
    }),
    [
      activeFunctionId,
      canvasDropApi,
      clearEventRenameRequest,
      eventRenameRequest,
      releaseActiveFunctionId,
      setActiveFunctionId,
      setSelectedMemberId,
      setSelectedNodeIds,
    ],
  );

  const selection = useMemo<GraphSelection>(
    () => ({ selectedNodeIds, selectedMemberId }),
    [selectedMemberId, selectedNodeIds],
  );

  return (
    <GraphEditingContext.Provider value={value}>
      <GraphSelectionContext.Provider value={selection}>
        {children}
      </GraphSelectionContext.Provider>
    </GraphEditingContext.Provider>
  );
}

// Context modules intentionally export the provider plus consumer hooks.
/* eslint-disable react-refresh/only-export-components -- context module */
export function useGraphEditing(): GraphEditingContextValue {
  const context = useContext(GraphEditingContext);
  if (!context) {
    throw new Error("useGraphEditing must be used within GraphEditingProvider");
  }
  return context;
}

/** The selection. With `read` false it is empty, and changing it does not render the caller. */
export function useGraphSelection(read = true): GraphSelection {
  if (!read) return NO_SELECTION;
  const selection = use(GraphSelectionContext);
  if (!selection) {
    throw new Error("useGraphSelection must be used within GraphEditingProvider");
  }
  return selection;
}
/* eslint-enable react-refresh/only-export-components */
