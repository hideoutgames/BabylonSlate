import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { asTree } from "../lib/behaviour-tree-graph-commit";
import { useNodeSelection } from "../lib/node-selection";
import { useNodeFocus } from "../lib/use-node-focus";
import { useDocumentActions } from "./document-context";
import { useDocumentWorkspace } from "./document-workspace-context";

export type BehaviourTreeAttachmentCatalog = "decorator" | "service";

export interface BehaviourTreeEditingActionsValue {
  setSelectedIds: (ids: readonly string[]) => void;
  setSelectedId: (id: string | null) => void;
  setAttachmentId: Dispatch<SetStateAction<string | null>>;
  setAttachmentCatalog: Dispatch<
    SetStateAction<BehaviourTreeAttachmentCatalog | null>
  >;
  focusNode: (nodeId: string) => void;
}

export interface BehaviourTreeSelectionValue {
  selectedIds: readonly string[];
  selectedId: string | null;
  attachmentId: string | null;
}

export interface BehaviourTreeFocusValue {
  focusedNodeId: string | null;
  focusRequest: number;
}

export interface BehaviourTreeAttachmentCatalogValue {
  attachmentCatalog: BehaviourTreeAttachmentCatalog | null;
  setAttachmentCatalog: Dispatch<
    SetStateAction<BehaviourTreeAttachmentCatalog | null>
  >;
}

export interface BehaviourTreeEditingContextValue
  extends BehaviourTreeEditingActionsValue,
    BehaviourTreeSelectionValue,
    BehaviourTreeFocusValue {
  /** Every selected node; Details shows the properties they share. */
  selectedIds: readonly string[];
  /** The first selected node: the parent for added nodes, and the owner of the selected attachment. */
  selectedId: string | null;
  attachmentId: string | null;
  attachmentCatalog: BehaviourTreeAttachmentCatalog | null;
  focusedNodeId: string | null;
  /** Changes on every `focusNode`, so the canvas frames the node again. */
  focusRequest: number;
}

const BehaviourTreeEditingContext =
  createContext<BehaviourTreeEditingContextValue | null>(null);
const BehaviourTreeEditingActionsContext =
  createContext<BehaviourTreeEditingActionsValue | null>(null);
const BehaviourTreeSelectionContext =
  createContext<BehaviourTreeSelectionValue | null>(null);
const BehaviourTreeFocusContext =
  createContext<BehaviourTreeFocusValue | null>(null);
const BehaviourTreeAttachmentCatalogContext =
  createContext<BehaviourTreeAttachmentCatalogValue | null>(null);

export function BehaviourTreeEditingProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { documentId } = useDocumentWorkspace();
  const { getOpenDocuments } = useDocumentActions();
  // Only the first selection reads the tree, so read it once instead of
  // subscribing to every edit of the document.
  const {
    selectedNodeIds: selectedIds,
    selectedNodeId: selectedId,
    setSelectedNodeIds: setSelectedIds,
    setSelectedNodeId: setSelectedId,
  } = useNodeSelection(() => {
    const content = getOpenDocuments().find((doc) => doc.id === documentId)?.content;
    const rootId = asTree(
      content && typeof content === "object"
        ? (content as Record<string, unknown>)
        : {},
    ).rootId;
    return rootId ? [rootId] : [];
  });
  const [attachmentId, setAttachmentId] = useState<string | null>(null);
  const [attachmentCatalog, setAttachmentCatalog] =
    useState<BehaviourTreeAttachmentCatalog | null>(null);
  const { focusedNodeId, focusRequest, requestFocus } = useNodeFocus();

  const focusNode = useCallback(
    (nodeId: string) => {
      setSelectedId(nodeId);
      setAttachmentId(null);
      requestFocus(nodeId);
    },
    [requestFocus, setSelectedId],
  );

  const actions = useMemo<BehaviourTreeEditingActionsValue>(
    () => ({
      setSelectedIds,
      setSelectedId,
      setAttachmentId,
      setAttachmentCatalog,
      focusNode,
    }),
    [focusNode, setSelectedId, setSelectedIds],
  );

  const selection = useMemo<BehaviourTreeSelectionValue>(
    () => ({ selectedIds, selectedId, attachmentId }),
    [attachmentId, selectedId, selectedIds],
  );

  const focus = useMemo<BehaviourTreeFocusValue>(
    () => ({ focusedNodeId, focusRequest }),
    [focusRequest, focusedNodeId],
  );

  const catalog = useMemo<BehaviourTreeAttachmentCatalogValue>(
    () => ({ attachmentCatalog, setAttachmentCatalog }),
    [attachmentCatalog],
  );

  const value = useMemo<BehaviourTreeEditingContextValue>(
    () => ({
      selectedIds,
      selectedId,
      attachmentId,
      attachmentCatalog,
      focusedNodeId,
      focusRequest,
      setSelectedIds,
      setSelectedId,
      setAttachmentId,
      setAttachmentCatalog,
      focusNode,
    }),
    [attachmentCatalog, attachmentId, focusNode, focusRequest, focusedNodeId, selectedId, selectedIds, setSelectedId, setSelectedIds],
  );

  return (
    <BehaviourTreeEditingActionsContext.Provider value={actions}>
      <BehaviourTreeSelectionContext.Provider value={selection}>
        <BehaviourTreeFocusContext.Provider value={focus}>
          <BehaviourTreeAttachmentCatalogContext.Provider value={catalog}>
            <BehaviourTreeEditingContext.Provider value={value}>
              {children}
            </BehaviourTreeEditingContext.Provider>
          </BehaviourTreeAttachmentCatalogContext.Provider>
        </BehaviourTreeFocusContext.Provider>
      </BehaviourTreeSelectionContext.Provider>
    </BehaviourTreeEditingActionsContext.Provider>
  );
}

/* eslint-disable react-refresh/only-export-components -- context module */
export function useBehaviourTreeEditing(): BehaviourTreeEditingContextValue {
  const context = useContext(BehaviourTreeEditingContext);
  if (!context) {
    throw new Error(
      "useBehaviourTreeEditing must be used within BehaviourTreeEditingProvider",
    );
  }
  return context;
}

export function useBehaviourTreeEditingActions(): BehaviourTreeEditingActionsValue {
  const context = useContext(BehaviourTreeEditingActionsContext);
  if (!context) {
    throw new Error(
      "useBehaviourTreeEditingActions must be used within BehaviourTreeEditingProvider",
    );
  }
  return context;
}

export function useBehaviourTreeSelection(): BehaviourTreeSelectionValue {
  const context = useContext(BehaviourTreeSelectionContext);
  if (!context) {
    throw new Error(
      "useBehaviourTreeSelection must be used within BehaviourTreeEditingProvider",
    );
  }
  return context;
}

export function useBehaviourTreeFocus(): BehaviourTreeFocusValue {
  const context = useContext(BehaviourTreeFocusContext);
  if (!context) {
    throw new Error(
      "useBehaviourTreeFocus must be used within BehaviourTreeEditingProvider",
    );
  }
  return context;
}

export function useBehaviourTreeAttachmentCatalog(): BehaviourTreeAttachmentCatalogValue {
  const context = useContext(BehaviourTreeAttachmentCatalogContext);
  if (!context) {
    throw new Error(
      "useBehaviourTreeAttachmentCatalog must be used within BehaviourTreeEditingProvider",
    );
  }
  return context;
}
/* eslint-enable react-refresh/only-export-components */
