import { createContext, useContext, type ReactNode } from "react";
import type { GraphNodeStateStore } from "./graph-node-state";
import type { GraphPinDragSource, NavigateRequest, SerializedPin } from "./graph-types";
import type { PinTypeRef } from "./node-theme";
import type { NestedMenuItem } from "@haptic/editor-kit";
import type { PinDefaultEditorRenderer } from "./pin-default-editor-context";
import type { PinTypeNames } from "./pin-default-preview";
import type { ConnectEndMode, PinCompatibilityRule } from "./graph-connect";
import type { GraphRunTrace } from "./run-trace";
import type { GraphBreakpoints } from "./graph-breakpoints";

/** The node whose output the host previews: an eye-icon warning tag above its top-left corner and a warning ring. */
export interface GraphPreviewedNode {
  nodeId: string;
  label: string;
}

export type GraphEditorContextValue = {
  renderPinDefaultEditor?: PinDefaultEditorRenderer;
  /**
   * The pin chosen to connect, error diagnostics, the renamed and the previewed node: each node
   * reads its own part through the `graph-node-state` hooks. Unset outside a canvas.
   */
  nodeState?: GraphNodeStateStore;
  onPinDefaultChange?: (nodeId: string, pinId: string, value: unknown) => void;
  /** A Math Expression node's formula typed on the canvas; unset when the graph is read-only. */
  onFormulaCommit?: (nodeId: string, formula: string) => void;
  onPinTap: (nodeId: string, pinId: string, direction: "in" | "out") => void;
  pinDisplayType: (nodeId: string, pinId: string) => PinTypeRef | undefined;
  pinTypeNames?: PinTypeNames;
  connectEndMode: ConnectEndMode;
  pinCompatibility?: PinCompatibilityRule;
  onNavigateRequest?: (request: NavigateRequest) => void;
  selectedAttachmentId?: string | null;
  onAttachmentSelect?: (id: string | null) => void;
  onAttachmentDoubleClick?: (nodeId: string, attachmentId: string) => void;
  contextMenuItemsForNode?: (nodeId: string) => NestedMenuItem[];
  /**
   * The canvas's own **Refresh Node** for a node menu that is not `nodeMenu` (a Behaviour Tree
   * node's): it acts on the selection when the menu opens on a selected node. Unset read-only.
   */
  refreshNodeMenuItems?: (nodeId: string) => NestedMenuItem[];
  contextMenuItemsForAttachment?: (
    nodeId: string,
    attachmentId: string,
  ) => NestedMenuItem[];
  onEdgeDoubleClick?: (edgeId: string, point: { x: number; y: number }) => void;
  connectionLineKind?: "default" | "animTransition";
  /** What the running owner of the graph reports; nodes with a live status read theirs from it. */
  runTrace?: GraphRunTrace;
  /** The graph's breakpoints; each node reads its own through `useNodeBreakpoint`. */
  breakpoints?: GraphBreakpoints;
  /** What a node does (its page's summary), shown as its title's tooltip; undefined shows none. */
  describeNode?: (nodeType: string, data: Record<string, unknown>) => string | undefined;
  /** The host's icon left of a node's title in place of its kind icon (`GraphEditor.nodeIcon`). */
  nodeIcon?: (nodeType: string, data: Record<string, unknown>) => ReactNode | undefined;
  /** What a pin does (its row in the node's page), shown as its name's tooltip; undefined shows none. */
  describePinDocs?: (nodeType: string, data: Record<string, unknown>, pin: SerializedPin) => string | undefined;
  /**
   * Context menu of script-style nodes: Copy, Paste, Duplicate, Delete, Break
   * Links and Refresh Node plus the host's items. `resolve` is given the element the gesture
   * began on: on a pin's glyph or name it returns that pin's menu (its type header,
   * then any actions) and the pin's cell to highlight, leaving the selection alone; otherwise it applies the
   * selection rule (a menu on an unselected node replaces the selection) and
   * returns the items for the resulting selection.
   */
  nodeMenu?: {
    enabled: boolean;
    resolve: (nodeId: string, target: EventTarget | null) => { items: NestedMenuItem[]; pinCell?: Element };
  };
  /**
   * Why a wire dragged from one pin cannot land on another, or null when it
   * can (or the reason is unknown). Read only while the wire hovers a pin.
   */
  connectionRefusal?: (
    from: { nodeId: string; pinId: string },
    to: { nodeId: string; pinId: string },
  ) => string | null;
  /** A node's **+ Add Pin** control (`GraphEditor.onAddPin`); unset read-only or when the host has none. */
  onAddPin?: (nodeId: string) => void;
  /**
   * The label of the converter node a wire dragged from one pin inserts on another (`Convert to Vector3`), or
   * null when it connects directly or not at all. Present only when the host converts (`GraphEditor.pinConversion`).
   */
  pinConversionLabel?: (
    from: { nodeId: string; pinId: string },
    to: { nodeId: string; pinId: string },
  ) => string | null;
  /** Whether a node's body takes the dragged wire as a new pin (`GraphPinDrop.accepts`). */
  acceptsPinDrop?: (targetNodeId: string, source: GraphPinDragSource) => boolean;
  /** Enter or a click away with a changed name. */
  onNodeRenameCommit?: (nodeId: string, name: string) => void;
  /** Escape, or Enter or a click away with the name unchanged or empty. */
  onNodeRenameCancel?: () => void;
  /**
   * A double-click (`dblclick`) or second tap (`tap`) on a node's title, present only when the host
   * renames titles (`GraphEditor.onNodeTitleDoubleClick`). True when the canvas took it.
   */
  titleDoubleClick?: (nodeId: string, via: "dblclick" | "tap") => boolean;
};

const GraphEditorContext = createContext<GraphEditorContextValue | null>(null);

export function GraphEditorProvider({
  value,
  children,
}: {
  value: GraphEditorContextValue;
  children: React.ReactNode;
}) {
  return (
    <GraphEditorContext.Provider value={value}>
      {children}
    </GraphEditorContext.Provider>
  );
}

export function useGraphEditorContext(): GraphEditorContextValue {
  const ctx = useContext(GraphEditorContext);
  if (!ctx) {
    throw new Error("useGraphEditorContext must be used within GraphEditorProvider");
  }
  return ctx;
}
