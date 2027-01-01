import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  getBezierPath,
  getViewportForBounds,
  useReactFlow,
  useStore,
  useStoreApi,
  useUpdateNodeInternals,
  type Connection,
  type DefaultEdgeOptions,
  type Edge,
  type EdgeChange,
  type EdgeTypes,
  type FinalConnectionState,
  type InternalNode,
  type NodeChange,
  type NodeTypes,
  type OnConnectStartParams,
  type OnNodeDrag,
  type ReactFlowState,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./graph-editor.css";
import { GraphViewportControls } from "./graph-viewport-controls";
import { initialGraphDetail, nextGraphDetail, type GraphDetail } from "./graph-detail";
import { GraphInteractionSettingsContext, NodeShakeTracker, snapPositionToGrid } from "./graph-interaction-settings";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { editMathExpressionFormula, pinDefaultPropertyKey } from "@haptic/scripting";
import { PinDefaultEditorContext } from "./pin-default-editor-context";
import { inlinePinDefaultStorageValue } from "./pin-default-value";
import { ClipboardPasteIcon, CopyIcon, CopyPlusIcon, Trash2Icon, UnlinkIcon, WaypointsIcon } from "lucide-react";
import { Alert, AlertDescription } from "@haptic/ui/components/alert";
import { GRAPH_ISLAND_INSET, GRAPH_TOOL_COLUMN_EDGE, GraphActionsIsland, GraphToolColumn, type GraphToolbarActionButton } from "./graph-toolbar";
import { graphToolbarOverflow } from "./graph-toolbar-layout";
import { leaveGraphCutLinks, setGraphToolMode, toggleGraphCutLinks, useGraphToolMode } from "./graph-tool-mode";
import {
  isApplePlatform,
  KEY_SEQUENCE_TIMEOUT_MS,
  AssetOpenProvider,
  documentationMenuItem,
  doubleTapWindowMs,
  useDocumentation,
  useDocumentationGesture,
  useEditorReadOnly,
  type DocumentationNodeGraph,
  type DocumentationTarget,
  type KeyChord,
  type NestedMenuItem,
  useDensityScale,
} from "@haptic/editor-kit";
import { docsPinLabel } from "./docs-pin-label";
import {
  addPinOf,
  hasSerializedPins,
  isRerouteNodeData,
  type GraphDiagnostic,
  type GraphConnectionRequest,
  type GraphDocument,
  type GraphPinDrop,
  type NavigateRequest,
  type PaletteNode,
  type PinConversion,
  type SerializedPin,
} from "./graph-types";
import type { PinTypeNames } from "./pin-default-preview";
import { describePin } from "./pin-type-description";
import { PIN_MENU_OPEN_ATTRIBUTE } from "./use-node-menu";
import { GraphEditorProvider, type GraphPreviewedNode } from "./graph-editor-context";
import { createNameSourcesSelector, nameCanvasEdges, nameCanvasNodes } from "./graph-names";
import { GraphNodeBodyContext, GraphNodeStateStore, stablePinDisplayTypes } from "./graph-node-state";
import { buildReferencePins, buildWiredPins } from "./pin-connections";
import { createGraphClipboard, type GraphClip, type GraphClipboard } from "./graph-clipboard";
import {
  canonicalGraphSignature,
  createEdgeId,
  deletableNodeIds,
  graphChangeKindFromNodeChanges,
  isProtectedNode,
  isDisabledNode,
  allocateGraphDragTransaction,
  nodeChangesMutateGraph,
  replaceChangesAsSelection,
  reconcileCanvasGraph,
  shouldEmitNodeChanges,
  toSerializedGraph,
  type GraphChangeMeta,
} from "./graph-model";
import {
  type CanvasNode,
  canvasNodeBox,
  canvasNodeTitle,
  graphNodeTypes,
  pinLabel,
  resolveNodeType,
  zipPinRows,
} from "./graph-nodes";
import { GraphLinkMenu, type GraphLinkMenuRequest } from "./graph-link-menu";
import { nodeNames, onlyFreePin, pinChoices, readingOrder, type LinkNode } from "./graph-keyboard-links";
import { attachGraphTabOrder, focusGraphNode, graphNodeElement } from "./graph-tab-order";
import { dimReplacedEdges, styleFlowEdges } from "./edge-style";
import { edgeStyleForPin } from "./node-theme";
import { NodePalette } from "./node-palette";
import {
  addNodeHistoryContexts,
  getAddNodeHistory,
  type AddNodeHistoryContexts,
  type AddNodeHistoryScope,
} from "./add-node-history";
import { GraphConnectionLine } from "./connection-line";
import { PendingConnectionWire } from "./pending-connection-wire";
import { GraphRunOverlay } from "./graph-run-overlay";
import { GraphPinHint, type PinHintContent } from "./graph-pin-hint";
import type { GraphRunTrace } from "./run-trace";
import {
  collectDisplayConnectPins,
  connectEndAction,
  connectEndDecisionAt,
  connectEventPointerId,
  containerPointerToClient,
  edgesAfterConnect,
  edgesTouchingNodes,
  edgeTouchesPin,
  graphNodeIdAtClientPoint,
  nearestSnapConnectPin,
  finalizeOrientedConnection,
  paletteConnectPin,
  pinRefusalReason,
  pinWithDisplayType,
  pinsAreCompatible,
  replacesExecOutputWire,
  screenPinsForSafeRefs,
  type ClassRelationRule,
  type ConnectEndMode,
  type PinCompatibilityRule,
  type OrientedConnection,
  shouldCancelConnectOnSecondaryPointer,
  shouldCancelConnectionOnSecondaryPointer,
} from "./graph-connect";
import {
  createPinDisplayNodesSelector,
  displayPinTypesForGraph,
  pinTypeKey,
  type PinDisplayLookup,
} from "./wildcard-display";
import {
  GRAPH_DEFAULT_ZOOM,
  resolveGraphMountViewport,
  resolveGraphViewport,
  type GraphViewport,
} from "./graph-viewport";
import { formatGraphNodes, formatPinOffsetKey } from "./graph-format";
import { GRAPH_WHOLE_NODE_PIN_SNAP, graphConnectionRadius, graphDistanceScale } from "./graph-distance-scale";
import type { GraphFormatLayout } from "./format-layout";
import { freeColumnPosition, freeNodePosition } from "./graph-placement";
import {
  clampPointToRect,
  nonOverlappingOffset,
  pasteCascadeStep,
  pasteTranslation,
} from "./graph-paste-placement";
import {
  VALUE_DRAG_NODE_ID,
  createValueDropPreviewStore,
  nearestValueDropTarget,
  type GraphValueDropTarget,
} from "./graph-value-drop";
import { ValueDropPreviewWire } from "./graph-value-drop-preview";
import { placeConversion } from "./graph-conversion-placement";
import { findProximityConnections, pinBox, pinBoxWithinReach, type PinBox, type ProximityPin } from "./graph-proximity";
import { findWireInsertion, type InsertionWire, type WireInsertion } from "./graph-wire-insert";
import { connectReplacesEnds } from "./graph-connect";
import {
  GRAPH_VIRTUALIZE_GESTURE_KEEP_PX,
  GRAPH_VIRTUALIZE_GESTURE_MAX_MARGIN_FLOW,
  GRAPH_VIRTUALIZE_KEEP_OVERSCAN_PX,
  GRAPH_VIRTUALIZE_MAX_MARGIN_FLOW,
  GRAPH_VIRTUALIZE_OVERSCAN_PX,
  estimateGraphNodeSize,
  graphNodeSize,
  graphNodesBounds,
  graphPinRowCenterY,
  selectVisibleGraphElements,
  cullStillHolds,
  type GraphCullHold,
} from "./graph-virtualize";
import {
  attachGraphPaneMarquee,
  type PaneMarqueeArming,
  flowRectFromPoints,
  nodesIntersectingMarquee,
} from "./graph-marquee";
import { attachGraphDragClickRelease } from "./graph-drag-click";
import { attachNodeTouchSlop, NODE_DRAG_THRESHOLD_PX } from "./graph-node-press";
import { attachGraphPanDrag } from "./graph-pan-drag";
import { startConnectAutoPan, type ConnectAutoPanHandle } from "./graph-connect-auto-pan";
import { panForSmallerView } from "./graph-selection-view";
import { GraphViewportPortal } from "./graph-viewport-portal";
import { attachGraphTouchPinch } from "./graph-touch-pinch";
import {
  createGraphCanvasDropApi,
  canvasViewInFlow,
  freeCanvasViewPosition,
  type GraphCanvasDropApi,
} from "./graph-canvas-api";

/** Set on the input a value dragged in from outside would be wired to; graph-editor.css draws the pin highlight. */
const VALUE_DROP_TARGET_ATTRIBUTE = "data-pin-drop-target";
/** Between a value drop's placed node's output and the input it feeds, in flow units. */
const VALUE_DROP_GAP = 120;
/** Frames a placed value drop waits for its node to be measured before it is committed where it is. */
const VALUE_DROP_MEASURE_FRAMES = 6;
/** On a placed value drop's node until it is committed: laid out and measured but not drawn (`hidden` is not measured). */
const UNSETTLED_NODE_STYLE = { visibility: "hidden" } as const;
import {
  LAST_USED_GRAPH_COMMANDS,
  lastUsedGraph,
  READ_ONLY_GRAPH_COMMANDS,
  GraphKeybindsContext,
  graphKeyPress,
  type GraphCommand,
} from "./graph-keybinds";
import {
  breakpointMenuItems,
  nodeCanBreak,
  toggleBreakpoints,
  toggleBreakpointsEnabled,
  type GraphBreakpoints,
} from "./graph-breakpoints";

export type { GraphDocument, GraphDiagnostic, NavigateRequest, PaletteNode };
export type { SerializedPin } from "./graph-types";
export type { PinTypeNames } from "./pin-default-preview";
export {
  GRAPH_DEFAULT_ZOOM,
  GRAPH_MAX_ZOOM,
  GRAPH_MIN_ZOOM,
  GRAPH_ZOOM_ON_DOUBLE_CLICK,
  resolveGraphMountViewport,
} from "./graph-viewport";
export { selectVisibleGraphElements } from "./graph-virtualize";

/** A node's box in flow coordinates. */
export interface GraphNodeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A wire dragged from one node's handle and released on another node (`GraphEditorProps.connectDraggedToNode`). */
export interface GraphNodeDrag {
  fromNodeId: string;
  fromHandleId: string;
  toNodeId: string;
  /** The handle it was released on, or null for the node's body. */
  toHandleId: string | null;
  /** Where it was released, in flow coordinates. */
  point: { x: number; y: number } | null;
  fromRect: GraphNodeRect | null;
  toRect: GraphNodeRect | null;
}

/** Which node reference a graph's nodes belong to, for their descriptions and Open Documentation. */
export interface GraphDocumentation {
  graph: DocumentationNodeGraph;
  /**
   * The node id its page is filed under, or null for a node with no page. Defaults to the node's type
   * (`data.__nodeType`); Behaviour Trees pass the node's class id.
   */
  nodeId?: (nodeType: string, data: Record<string, unknown>) => string | null;
}

export interface GraphEditorProps {
  renderNodeBody?: (nodeId: string, data: Record<string, unknown>) => React.ReactNode;
  initialGraph: GraphDocument;
  onChange?: (graph: GraphDocument, meta?: GraphChangeMeta) => void;
  /**
   * Keep node positions local while a drag is in flight and emit once on
   * pointer up. Material graphs use this so layout does not dirty every frame.
   */
  commitPositionsOnDragEnd?: boolean;
  /** Selected canvas node ids, reported when they change and on every node click; not part of the serialized graph. */
  onSelectionChange?: (nodeIds: string[]) => void;
  /** A click or tap on the empty canvas, after it clears the selection. */
  onEmptyCanvasClick?: () => void;
  /** Pin click in read-only previews (does not mutate). */
  onPinSelect?: (nodeId: string, pinId: string) => void;
  /** Highlight a node without fit-view (host list selection). */
  selectedNodeId?: string;
  /** Highlight a wire without fit-view (a host Inspector selection); it replaces the node selection. */
  selectedEdgeId?: string;
  /** Selects and frames this node whenever it changes. */
  focusedNodeId?: string;
  /**
   * Changes to select and frame `focusedNodeId` again when the id has not
   * changed (a Compiler Results row chosen again after the view moved).
   */
  focusRequest?: number;
  diagnostics?: GraphDiagnostic[];
  onNavigateRequest?: (request: NavigateRequest) => void;
  /** Double-tap / double-click a node (task class navigation). */
  onNodeDoubleClick?: (nodeId: string) => void;
  /** Double-click an edge (Animation Graph transition rules), with where it was double-clicked in flow coordinates. */
  onEdgeDoubleClick?: (edgeId: string, point: { x: number; y: number }) => void;
  /** Selected canvas edge ids; not part of the serialized graph. */
  onEdgeSelectionChange?: (edgeIds: string[]) => void;
  paletteNodes?: PaletteNode[];
  /** Host can defer heavy injector generation until Add Node is open. */
  onPaletteOpenChange?: (open: boolean) => void;
  colorMode?: "light" | "dark";
  defaultZoom?: number;
  /** Restore pan/zoom after workspace remount; skips the mount `fitView`. */
  sessionViewport?: { x: number; y: number; zoom: number } | null;
  onSessionViewportChange?: (viewport: {
    x: number;
    y: number;
    zoom: number;
  }) => void;
  /**
   * What ran in this graph while its owner runs (a Simulation's followed instance). The canvas
   * flashes the nodes, pins and wires that ran and shows a pin's last value, or a node's status
   * where the graph has one, in a tip, all without rendering a node per run: it never edits the
   * graph. Memoize it: a new identity re-renders every node.
   */
  runTrace?: GraphRunTrace;
  /**
   * The graph's breakpoints, which the host owns. Nodes with an exec pin show theirs in the title bar,
   * and the Toggle Breakpoint key toggles them on the selected nodes, read-only canvases included.
   */
  breakpoints?: GraphBreakpoints;
  /**
   * Which node reference the graph's nodes belong to. A node's page (`DocumentationContext`) gives its title's
   * tooltip, its pins' tooltips and Add Node's row descriptions, and its menu and the Open Documentation gesture
   * open it. Without it the graph shows no descriptions and offers no documentation.
   */
  documentation?: GraphDocumentation;
  /**
   * A node's description from the host, for graphs whose nodes have no documentation page: its title's tooltip.
   * The `documentation` page's summary wins when both give one.
   */
  describeNode?: (nodeType: string, data: Record<string, unknown>) => string | undefined;
  /**
   * The icon left of a node's title and in its Add Node row chip, in place of its kind icon; undefined keeps the
   * kind icon. Add Node rows pass the row's `nodeType ?? id` and `defaultData`.
   */
  nodeIcon?: (nodeType: string, data: Record<string, unknown>) => ReactNode | undefined;
  /** Pan/zoom only: no connect, node drag, palette, or Cut/Paste/Delete/Format. */
  readOnly?: boolean;
  /** Override or extend the default pin/log node components. */
  nodeTypes?: NodeTypes;
  edgeTypes?: EdgeTypes;
  defaultEdgeOptions?: DefaultEdgeOptions;
  /** Defaults to `!readOnly`. Behaviour trees pass false during Play. */
  nodesDraggable?: boolean;
  toolbarExtra?: ReactNode;
  selectedAttachmentId?: string | null;
  onAttachmentSelect?: (id: string | null) => void;
  /** Hides toolbar actions, with their menu items and keys. Duplicate is hidden with Copy or Paste too. */
  hiddenToolbarActions?: Array<"copy" | "paste" | "duplicate" | "delete" | "breakLinks" | "format">;
  /**
   * The host's own Format layout, in place of the Script graph formatter: Format passes it every node (measured size,
   * else the estimate, and its data), every wire and the selected ids (empty with nothing selected, which the layout
   * decides on), then moves the nodes it returns as one graph change (one undo step). Unknown ids and unchanged
   * positions are skipped; nothing moved emits nothing. It never adds or removes nodes or wires, never changes the
   * selection, and does nothing read-only or while nodes cannot be dragged. Keep its identity stable.
   */
  formatLayout?: GraphFormatLayout;
  /**
   * Double-click or double-tap a wire to split it with a Reroute knot built from this Add Node row
   * (its `nodeType`, `pins` and `defaultData`, which stamps `__reroute: true`), centred where it was
   * pressed. A wire that got a knot does not reach `onEdgeDoubleClick`.
   */
  reroute?: { paletteNode: PaletteNode };
  /** The node whose header title is an inline rename field (a new Named Reroute). */
  renamingNodeId?: string | null;
  /** The renamed node's new name: Enter or a click away with a changed, non-empty name. */
  onNodeRenameCommit?: (nodeId: string, name: string) => void;
  /** The rename ended without a new name: Escape, or the name unchanged or empty. */
  onNodeRenameCancel?: () => void;
  /** The rename field's starting text when it differs from the shown title (a Custom Event `Event Foo` edits `Foo`). */
  renamingNodeValue?: string;
  /**
   * A double-click, or two taps within the double-tap time, on a node's title bar (not its pins or
   * body): hosts start the inline rename. Not called read-only, in Cut Links, or for the
   * node already renaming; such a double-click never reaches `onNodeDoubleClick`.
   */
  onNodeTitleDoubleClick?: (nodeId: string) => void;
  /**
   * CSS selector stamped onto each XYFlow node as `dragHandle`.
   * XYFlow 12 has no canvas-level `nodeDragHandle` prop. Attachments can use
   * `nodrag`.
   */
  nodeDragHandle?: string;
  /**
   * Connect-end policy. Default opens Add Node on an empty-canvas drop at
   * least 40px (`CONNECT_END_CANCEL_PX`) from the source pin and every
   * compatible pin, and breaks the pin's wires on a release closer than that.
   * Behaviour trees use `add-node` so a short drag off a handle opens Add Node
   * and never breaks structural edges. Animation Graph State Machine uses
   * `zone-add-node` (a release within 96px, `CONNECT_END_SNAP_PX`, of a
   * state's pin snap-connects, otherwise it behaves as the default mode).
   * Both distances are at the default zoom and scale with it (`graphDistanceScale`).
   */
  connectEndMode?: ConnectEndMode;
  /**
   * The links a break from a dragged pin removes, when more than the wires on that exact pin (Animation Graph
   * states: every transition on the dragged side, in or out). Default: the wires on the pin.
   */
  edgeBreaksAtPin?: (edge: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }, nodeId: string, pinId: string) => boolean;
  /** Node bodies that take a dragged wire as a new pin (function Input and Output nodes). */
  pinDrop?: GraphPinDrop;
  /**
   * A node's **+ Add Pin** control was pressed: the host adds one pin to that node's growable list.
   * The control shows on nodes whose data carries `__addPin` (`addPinOf`), never read-only.
   */
  onAddPin?: (nodeId: string) => void;
  /** Replace existing edges into the same target handle (tree parent pin). */
  replaceIncomingOnConnect?: boolean;
  /** One visual edge per source→target pair (Animation Graph transitions). */
  uniqueDirectedPairOnConnect?: boolean;
  /**
   * Scripting graphs: each exec output drives exactly one wire (exec inputs
   * still accept many), so a new wire from a linked exec output replaces it.
   */
  singleExecOutputOnConnect?: boolean;
  /** Extra host connection veto after pin compatibility. */
  canConnect?: (connection: {
    source: string;
    target: string;
    sourceHandle: string;
    targetHandle: string;
  }) => boolean;
  /** Rewrite handle ids before validation / connect (Animation Graph sides). */
  normalizeConnection?: (connection: Connection) => Connection | null;
  /**
   * The host builds the wire a drag makes onto another node, released on one of its handles or its body, instead of
   * orienting it by pin direction (Animation Graph states: the dragged state is always the source). Null makes none.
   */
  connectDraggedToNode?: (drag: GraphNodeDrag) => Connection | null;
  /** React Flow connection mode. Animation Graph uses Loose for side handles. */
  connectionMode?: "strict" | "loose";
  /**
   * The host's own Duplicate and Delete keys, tried first with the selected nodes (maybe none). Returns whether it handled the
   * command; the graph runs its own for one it did not (Duplicate only where Copy and Paste are not hidden).
   */
  onSelectionCommand?: (command: "duplicate" | "delete", nodeIds: string[]) => boolean;
  /** Forwarded to React Flow. Default true; BT passes false to avoid focus traps. */
  nodesFocusable?: boolean;
  /**
   * Host actions for a node's menu (Rename Event). Script-style nodes list them
   * above the graph's own Copy, Paste, Duplicate, Delete and Break Links.
   */
  contextMenuItemsForNode?: (nodeId: string) => NestedMenuItem[];
  /**
   * Host actions for a pin's menu (a right-click or touch hold on a script-style pin), read once each time it
   * opens. The menu always opens, read-only too: a header naming the pin's shown type (`describePin`), then
   * the graph's own Break Links (when the pin has wires and the graph is editable), then these.
   */
  contextMenuItemsForPin?: (nodeId: string, pinId: string) => NestedMenuItem[];
  /**
   * The node menu's **Refresh Node** (editable canvases only) for these nodes (the menu's node, or the
   * selection it opened on): the host re-derives them from their definitions and commits the result as
   * one change, if anything changed. The canvas then rebuilds its own view of them from the host's graph
   * either way, so without this it still re-measures and re-renders them.
   */
  onRefreshNodes?: (nodeIds: string[]) => void;
  /** The node whose output the host previews, tagged and ringed in the warning colour (Material **Preview Node**). */
  previewedNode?: GraphPreviewedNode | null;
  contextMenuItemsForAttachment?: (
    nodeId: string,
    attachmentId: string,
  ) => NestedMenuItem[];
  onAttachmentDoubleClick?: (nodeId: string, attachmentId: string) => void;
  /** Host connection rule (material numeric conversion). Defaults to exact kinds. */
  pinCompatibility?: PinCompatibilityRule;
  /**
   * Host class hierarchy for Add Node (Script graphs): under Context Sensitive a
   * dragged object or class reference lists Cast to rows of related classes only.
   */
  classesRelated?: ClassRelationRule;
  /**
   * A node to insert between a data output and a data input that `pinCompatibility` refuses (Script graphs: an
   * Actor reference into a Vector3 input inserts Get Actor Location). The wire is then accepted, its live end shows
   * the conversion's `label`, and connecting adds the node wired on both sides as one change. `source` is the output
   * and `target` the input, with wildcard-resolved types. Called while a wire hovers a pin, so return quickly and
   * keep each `paletteNode` the same object between calls. Node Connection Assistant and Add Node never convert.
   */
  pinConversion?: (source: SerializedPin, target: SerializedPin) => PinConversion | null;
  /**
   * A data wire `pinCompatibility` refuses that the host can still make by changing a node (Script graphs:
   * retyping a Make Array or Make Map that holds values). True accepts the wire while it hovers, so it shows no
   * refusal; a host conversion (`pinConversion`) is tried first. Called while a wire hovers a pin: return quickly.
   * Takes effect only with `onResolveConnection`.
   */
  canResolveConnection?: (request: GraphConnectionRequest) => boolean;
  /**
   * Makes a connection `canResolveConnection` accepted, in place of the canvas adding the wire: the host may ask
   * first, and applies its change (the wire included) through its own graph update, or nothing.
   */
  onResolveConnection?: (request: GraphConnectionRequest) => void;
  /**
   * Learn Add Node picks (from a dragged pin or not) and list them first next
   * time: promoted pin suggestions, the **Suggested** category, search ties
   * (Engine Settings **Add Node History**). Unset keeps the default order.
   */
  addNodeHistoryScope?: AddNodeHistoryScope;
  /** Struct/enum guid → display name for on-node type fields. */
  pinTypeNames?: PinTypeNames;
  /** Registers client hit-test / flow conversion for Class-member drops. */
  onCanvasApi?: (api: GraphCanvasDropApi | null) => void;
  /**
   * Where Copy keeps its nodes for Paste: shared by canvases that take each
   * other's, with `preparePaste` leaving out what this graph cannot hold.
   * Unset keeps a clipboard of this canvas's own.
   */
  clipboard?: GraphClipboard;
  /**
   * Host rewrite of the copies a Paste or Duplicate is about to add: they
   * already carry new ids and offset positions, with the wires between them.
   * Change their data or drop some; ids stay, and wires to a dropped node go
   * with it. `edges` are the wires when a copy's pins took other ids. A `notice`
   * appears on the canvas like the wire hints.
   */
  preparePaste?: (
    pasted: GraphPasteElements,
    current: GraphPasteElements,
    /** Each copied node's id → its copy's id. */
    idMap: ReadonlyMap<string, string>,
  ) => GraphPasteResult;
  /**
   * Host rewrite of an Add Node row just before it is placed, read against the
   * live graph (a new custom event's free name). Bundled nodes are not passed.
   */
  preparePaletteNode?: (node: PaletteNode) => PaletteNode;
  /**
   * An Add Node row this graph already holds its only copy of (an engine event): the host brings that node into view
   * and returns its id, and nothing is added. A wire being dragged goes on it, unless its execution output has one.
   */
  revealPlacedNode?: (node: PaletteNode, current: GraphPasteElements) => string | undefined;
  /** After Add Node placed `node` as `nodeId` (a new custom event opens its rename). */
  onPaletteNodeAdded?: (node: PaletteNode, nodeId: string) => void;
}

export type GraphPasteElements = { nodes: CanvasNode[]; edges: Edge[] };
export type GraphPasteResult = { nodes: CanvasNode[]; edges?: Edge[]; notice?: string };

/** Long enough to read; the hint never blocks editing meanwhile. */
const NOTICE_MS = 4000;
/** Between a node and one added from Connect to's list, in flow units: room for the wire. */
const LISTED_NODE_GAP = 120;
/** How long Tab waits for a node far from the view to be mounted and measured before it gives up. */
const TAB_REVEAL_FRAMES = 120;
/** A stable default, so the menu and key handlers do not rebuild every render. */
const NO_HIDDEN_TOOLBAR_ACTIONS: NonNullable<GraphEditorProps["hiddenToolbarActions"]> = [];
/** Held, they add a tapped node or wire to the selection, or take it out: Mod, and Shift as in the Outliner and the viewport. */
const MULTI_SELECT_KEYS = [isApplePlatform() ? "Meta" : "Control", "Shift"];
/** One object: XYFlow renders every wire when this changes. */
const DEFAULT_EDGE_OPTIONS: DefaultEdgeOptions = { type: "default" };
const REPLACED_WIRE_NOTICE = "Replaced the existing wire. Use a Sequence to run several.";
/**
 * A pin to connect and the empty canvas (the pane element itself, which also holds the nodes) handle their own
 * taps; anything else tapped drops a chosen pin.
 */
function handlesOwnTap(target: Element): boolean {
  return target.classList.contains("react-flow__pane") || target.closest(".react-flow__handle") !== null;
}
/** How far a press may move and still be a tap rather than a pan or a drag. */
const CHOSEN_PIN_TAP_SLOP_PX = 8;
/** Keys typed into these keep their meaning (text editing, menu navigation). */
const KEY_EXEMPT_TARGETS =
  'input, textarea, select, [contenteditable="true"], .nokey, [role="menu"], [role="listbox"], [role="combobox"]';

/** `base`, or `base-2`, `base-3`, … when a node already uses it. */
function uniqueNodeId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix++) {
    const id = `${base}-${suffix}`;
    if (!taken.has(id)) return id;
  }
}

/** The canvas node an Add Node row adds (also the knot a wire's double-click inserts). */
function paletteCanvasNode(
  entry: PaletteNode,
  nodeId: string,
  at: { x: number; y: number },
  selected: boolean,
  knownTypes: NodeTypes,
  dragHandle: string | undefined,
): CanvasNode {
  const data: Record<string, unknown> = {
    ...(entry.defaultData ?? {}),
    title: entry.nodeTitle ?? entry.title,
    __nodeType: entry.nodeType ?? entry.id,
    __category: entry.category,
    __pure: entry.pure ?? false,
    __latent: entry.latent ?? false,
  };
  if (entry.editorOnly === true) {
    data.__editorOnly = true;
  }
  if (entry.pins && entry.pins.length > 0) {
    data.__pins = entry.pins;
  }
  return withDragHandle(
    {
      id: nodeId,
      type: resolveNodeType(entry.nodeType ?? entry.id, data, knownTypes),
      position: at,
      selected,
      data,
    },
    dragHandle,
  );
}

type RerouteKnotSetup = {
  paletteNode: PaletteNode;
  nodes: CanvasNode[];
  displayTypes: PinDisplayLookup;
  pinCompatibility: PinCompatibilityRule | undefined;
  knownTypes: NodeTypes;
  dragHandle: string | undefined;
  edgeType: string | undefined;
  /** Node ids in use; the knot's id is added. */
  taken: Set<string>;
};

/**
 * A Reroute knot with its top-left corner at `position` and the two wires that replace `edge`
 * through it, or null for a wire the knot cannot carry.
 */
function rerouteKnotOnEdge(
  edge: Edge,
  position: { x: number; y: number },
  selected: boolean,
  setup: RerouteKnotSetup,
): { knot: CanvasNode; wires: [Edge, Edge] } | null {
  const { paletteNode, nodes, displayTypes, pinCompatibility } = setup;
  if (!edge.sourceHandle || !edge.targetHandle) return null;
  const inPin = paletteNode.pins?.find((pin) => pin.direction === "in");
  const outPin = paletteNode.pins?.find((pin) => pin.direction === "out");
  const sourcePin = pinOnNode(nodes, edge.source, edge.sourceHandle);
  const targetPin = pinOnNode(nodes, edge.target, edge.targetHandle);
  if (!inPin || !outPin || !sourcePin || !targetPin) return null;
  if (
    !pinsAreCompatible(overlayPin(sourcePin, edge.source, displayTypes), inPin, pinCompatibility) ||
    !pinsAreCompatible(outPin, overlayPin(targetPin, edge.target, displayTypes), pinCompatibility)
  ) {
    return null;
  }
  const id = uniqueNodeId(`${paletteNode.id}-${Date.now()}`, setup.taken);
  setup.taken.add(id);
  const knot = paletteCanvasNode(paletteNode, id, position, selected, setup.knownTypes, setup.dragHandle);
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge => ({
    id: createEdgeId(source, sourceHandle, target, targetHandle),
    source,
    sourceHandle,
    target,
    targetHandle,
    ...(setup.edgeType ? { type: setup.edgeType } : {}),
  });
  return {
    knot,
    wires: [
      wire(edge.source, edge.sourceHandle, knot.id, inPin.id),
      wire(knot.id, outPin.id, edge.target, edge.targetHandle),
    ],
  };
}

/** Measured handle centres of a mounted node, as `FormatNode.pinOffsets`. */
function measuredPinOffsets(
  bounds: InternalNode["internals"]["handleBounds"] | undefined,
): Record<string, number> | undefined {
  if (!bounds) return undefined;
  const offsets: Record<string, number> = {};
  for (const [direction, handles] of [
    ["out", bounds.source],
    ["in", bounds.target],
  ] as const) {
    for (const handle of handles ?? []) {
      if (handle.id) offsets[formatPinOffsetKey(direction, handle.id)] = handle.y + handle.height / 2;
    }
  }
  return offsets;
}

/** Client px between the points a Cut Links drag tests along its path: under a wire's hit width. */
const CUT_SWIPE_STEP_PX = 4;

/** What a Cut Links click lands on: a wire, a pin, or a node (only a Reroute knot is cut). */
type CutTarget =
  | { kind: "edge"; edgeId: string }
  | { kind: "pin"; nodeId: string; pinId: string }
  | { kind: "node"; nodeId: string };

function cutTargetOf(target: EventTarget | null): CutTarget | null {
  if (!(target instanceof Element)) return null;
  const handle = target.closest(".react-flow__handle");
  if (handle) {
    const nodeId = handle.getAttribute("data-nodeid");
    const pinId = handle.getAttribute("data-handleid");
    return nodeId && pinId ? { kind: "pin", nodeId, pinId } : null;
  }
  const edge = target.closest("[data-cut-edge-id], .react-flow__edge");
  if (edge) {
    const edgeId = edge.getAttribute("data-cut-edge-id") ?? edge.getAttribute("data-id");
    return edgeId ? { kind: "edge", edgeId } : null;
  }
  const nodeId = target.closest(".react-flow__node")?.getAttribute("data-id");
  return nodeId ? { kind: "node", nodeId } : null;
}

/**
 * The script-style pin (`PinHandle`) a menu gesture began on: anywhere in its hit area, or its
 * name in a pin row. `cell` is what its highlight is drawn behind: the row's half for the pin
 * (`data-pin-cell`), else the hit area. The inline default editor is not a pin target.
 */
function pinMenuTargetOf(target: EventTarget | null): { nodeId: string; pinId: string; cell: Element } | null {
  if (!(target instanceof Element)) return null;
  let handle = target.closest(".react-flow__handle[data-graph-pin]");
  if (!handle) {
    const cell = target.closest("[data-pin-label]")?.closest("[data-pin-cell]");
    const pinId = cell?.getAttribute("data-pin-id");
    handle = pinId
      ? [...cell!.querySelectorAll(".react-flow__handle[data-graph-pin]")].find((entry) => entry.getAttribute("data-handleid") === pinId) ?? null
      : null;
  }
  const nodeId = handle?.getAttribute("data-nodeid");
  const pinId = handle?.getAttribute("data-handleid");
  if (!handle || !nodeId || !pinId) return null;
  return { nodeId, pinId, cell: handle.closest("[data-pin-cell]") ?? handle };
}

/** Menu groups in order, empty ones left out, with a separator between each. */
function joinMenuGroups(groups: NestedMenuItem[][]): NestedMenuItem[] {
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) => index === 0 ? group : [{ type: "separator" as const, id: `menu-group-${index}` }, ...group]);
}

function asConnection(connection: Connection | Edge): Connection {
  return {
    source: connection.source,
    target: connection.target,
    sourceHandle: connection.sourceHandle ?? null,
    targetHandle: connection.targetHandle ?? null,
  };
}

function orientThenNormalize(
  connection: Connection,
  nodes: CanvasNode[],
  normalizeConnection?: (connection: Connection) => Connection | null,
): Connection | null {
  const pinFor = (nodeId: string, pinId: string) =>
    pinOnNode(nodes, nodeId, pinId);
  const finalized = finalizeOrientedConnection(
    connection,
    pinFor,
    normalizeConnection
      ? (oriented) => {
          const next = normalizeConnection({
            ...connection,
            source: oriented.source,
            target: oriented.target,
            sourceHandle: oriented.sourceHandle,
            targetHandle: oriented.targetHandle,
          });
          if (
            !next?.source ||
            !next.target ||
            !next.sourceHandle ||
            !next.targetHandle
          ) {
            return null;
          }
          return {
            source: next.source,
            target: next.target,
            sourceHandle: next.sourceHandle,
            targetHandle: next.targetHandle,
          };
        }
      : undefined,
  );
  if (!finalized) return null;
  return {
    ...connection,
    source: finalized.source,
    target: finalized.target,
    sourceHandle: finalized.sourceHandle,
    targetHandle: finalized.targetHandle,
  };
}

/** The graph the canvas hands its host for these nodes and wires. */
function serializeCanvasGraph(
  nodes: CanvasNode[],
  edges: Edge[],
  members: GraphDocument["members"],
  components: GraphDocument["components"],
): GraphDocument {
  return toSerializedGraph(
    nodes,
    edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? undefined,
      targetHandle: edge.targetHandle ?? undefined,
      ...(typeof edge.type === "string" ? { type: edge.type } : {}),
    })),
    { members, components },
  );
}

/**
 * One `setNodes` / `setEdges` call's host notification: filled by its updater (each run
 * overwrites it), queued once, and published at most once.
 */
interface PendingEmission {
  graph: GraphDocument | null;
  meta: GraphChangeMeta;
  queued: boolean;
  published: boolean;
}

function emissionSlot(): PendingEmission {
  return { graph: null, meta: { kind: "graph" }, queued: false, published: false };
}

function toFlowEdges(edges: GraphDocument["edges"]): Edge[] {
  return edges.map((edge) => {
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      ...(edge.type ? { type: edge.type } : {}),
    };
  });
}

function withDragHandle(node: CanvasNode, handle?: string): CanvasNode {
  if (!handle) {
    if (node.dragHandle === undefined) return node;
    const rest = { ...node };
    delete rest.dragHandle;
    return rest;
  }
  if (node.dragHandle === handle) return node;
  return { ...node, dragHandle: handle };
}

/** The node or wire as it is drawn: without the style or flag that keeps a value drop's hidden until it is settled. */
function revealed<T extends CanvasNode | Edge>(item: T): T {
  if (item.style === undefined && item.hidden === undefined) return item;
  const rest = { ...item };
  delete rest.style;
  delete rest.hidden;
  return rest;
}

function toCanvasNodes(
  nodes: GraphDocument["nodes"],
  knownTypes: NodeTypes,
  dragHandle?: string,
): CanvasNode[] {
  return nodes.map((node) =>
    withDragHandle(
      {
        id: node.id,
        type: resolveNodeType(node.type, node.data, knownTypes),
        position: node.position,
        data: { ...node.data, __nodeType: node.type },
      },
      dragHandle,
    ),
  );
}

/**
 * Refresh Node on the canvas's side: each of `ids` rebuilt from the host's node as a host refresh
 * builds it (new data and pin objects, its node component re-resolved), keeping where it sits, its
 * selection and its measured size. New objects render the node again and miss every cache keyed by
 * them (shown pin types, pin indexes, Node Connection Assistant pins). A node the host graph lacks
 * gets new objects from its own data. Never a graph change: the content is the host's.
 */
function refreshCanvasNodes(
  current: CanvasNode[],
  ids: readonly string[],
  hostNodes: GraphDocument["nodes"],
  knownTypes: NodeTypes,
  dragHandle?: string,
): CanvasNode[] {
  const targets = new Set(ids);
  const host = new Map(hostNodes.map((node) => [node.id, node]));
  return current.map((node) => {
    if (!targets.has(node.id)) return node;
    const source = host.get(node.id);
    const data: Record<string, unknown> = { ...((source?.data ?? node.data) as Record<string, unknown>) };
    if (hasSerializedPins(data)) data.__pins = data.__pins.map((pin) => ({ ...pin }));
    if (!source) return { ...node, data };
    if (typeof data.__nodeType !== "string") data.__nodeType = source.type;
    return withDragHandle(
      { ...node, type: resolveNodeType(data.__nodeType as string, data, knownTypes), data },
      dragHandle,
    );
  });
}

// Node arrays and pin lists are React state: replaced on change, never edited in
// place. A lookup builds its index once per array instead of scanning for each pin.
const nodeIndexes = new WeakMap<CanvasNode[], Map<string, CanvasNode>>();
const pinIndexes = new WeakMap<readonly SerializedPin[], Map<string, SerializedPin>>();

/** The first entry with each id, as `find` would answer. */
function indexById<T extends { id: string }>(entries: readonly T[]): Map<string, T> {
  const index = new Map<string, T>();
  for (const entry of entries) if (!index.has(entry.id)) index.set(entry.id, entry);
  return index;
}

/** An unmounted palette node's output pin centre below its top, from the pin rows it will render (`zipPinRows`). */
function estimatedOutPinCenterY(paletteNode: PaletteNode, outPinId: string): number {
  const rows = zipPinRows((paletteNode.pins ?? []).filter((pin) => pin.placement !== "header"), {
    declaredOrder: paletteNode.defaultData?.__declaredPinOrder === true,
  });
  const row = Math.max(0, rows.findIndex((entry) => entry.out?.id === outPinId));
  return graphPinRowCenterY(row);
}

/**
 * The graph as the keyboard's link lists read it: each node's title, place and height, and its pins as they connect
 * (a resolved wildcard's type, a Reroute pin's bound kind) with the name and the type in words the canvas shows.
 */
function linkNodesOf(nodes: readonly CanvasNode[], displayTypes: PinDisplayLookup, names: PinTypeNames | undefined): LinkNode[] {
  return nodes.map((node) => ({
    id: node.id,
    title: canvasNodeTitle(node.data, node.type),
    position: node.position,
    height: graphNodeSize(node).height,
    pins: hasSerializedPins(node.data)
      ? node.data.__pins.map((pin) => {
          const displayType = displayTypes.get(pinTypeKey(node.id, pin.id));
          return { pin: pinWithDisplayType(pin, displayType), name: pinLabel(pin), type: describePin(pin, displayType, names) };
        })
      : [],
  }));
}

const NO_LINK_NODES: LinkNode[] = [];

/**
 * A pin's shown type in words: the header of its menu and the first line of its tooltip, read from the
 * same nodes and display types (a resolved wildcard's) so the two never disagree.
 */
function pinTypeText(
  nodes: CanvasNode[],
  displayTypes: PinDisplayLookup,
  nodeId: string,
  pinId: string,
  names: PinTypeNames | undefined,
): string | undefined {
  const pin = pinOnNode(nodes, nodeId, pinId);
  return pin ? describePin(pin, displayTypes.get(pinTypeKey(nodeId, pinId)), names) : undefined;
}

function pinOnNode(
  nodes: CanvasNode[],
  nodeId: string,
  pinId: string,
): SerializedPin | undefined {
  let nodeIndex = nodeIndexes.get(nodes);
  if (!nodeIndex) nodeIndexes.set(nodes, (nodeIndex = indexById(nodes)));
  const node = nodeIndex.get(nodeId);
  if (!hasSerializedPins(node?.data)) return undefined;
  const pins = node.data.__pins;
  let pinIndex = pinIndexes.get(pins);
  if (!pinIndex) pinIndexes.set(pins, (pinIndex = indexById(pins)));
  return pinIndex.get(pinId);
}

/** A stored pin as it connects: a Reroute's any-kind pin in the kind and type its wires bound it to. */
function connectPinOnNode(
  nodes: CanvasNode[],
  displayTypes: PinDisplayLookup,
  nodeId: string,
  pinId: string,
): SerializedPin | undefined {
  const pin = pinOnNode(nodes, nodeId, pinId);
  return pin?.anyKind ? overlayPin(pin, nodeId, displayTypes) : pin;
}

/** The pins of one node a dragged node can link to, at the node's `position`. */
function proximityPinsOf(
  node: CanvasNode,
  bounds: InternalNode["internals"]["handleBounds"],
  position: { x: number; y: number },
): ProximityPin[] {
  const pins: ProximityPin[] = [];
  const nodePins = hasSerializedPins(node.data) ? node.data.__pins : [];
  let pinIndex = pinIndexes.get(nodePins);
  if (!pinIndex) pinIndexes.set(nodePins, (pinIndex = indexById(nodePins)));
  for (const [direction, handles] of [
    ["out", bounds?.source],
    ["in", bounds?.target],
  ] as const) {
    for (const handle of handles ?? []) {
      if (!handle.id) continue;
      const pin = pinIndex.get(handle.id);
      if (!pin || pin.direction !== direction) continue;
      // Node assistance joins facing pins; custom top-down tree handles
      // and overlapping state-transition plates retain their own gestures.
      if (handle.position !== (direction === "out" ? Position.Right : Position.Left)) continue;
      const opposite = direction === "out" ? bounds?.target : bounds?.source;
      if (opposite?.some((other) => other.position === handle.position)) continue;
      pins.push({
        nodeId: node.id,
        pinId: handle.id,
        direction,
        x: position.x + handle.x + handle.width / 2,
        y: position.y + handle.y + handle.height / 2,
      });
    }
  }
  return pins;
}

// A node that is not being dragged keeps its object and measured handles for the whole
// drag, so its pins are worked out once instead of on every drag tick.
const stationaryPins = new WeakMap<
  CanvasNode,
  { bounds: InternalNode["internals"]["handleBounds"]; pins: ProximityPin[]; box: PinBox | null }
>();

function stationaryProximityPins(
  node: CanvasNode,
  bounds: InternalNode["internals"]["handleBounds"],
): { pins: ProximityPin[]; box: PinBox | null } {
  const cached = stationaryPins.get(node);
  if (cached && cached.bounds === bounds) return cached;
  const pins = proximityPinsOf(node, bounds, node.position);
  const entry = { bounds, pins, box: pinBox(pins) };
  stationaryPins.set(node, entry);
  return entry;
}

// The drawn bezier wires between two execution pins, worked out once per edges array (one per drag).
const execWiresByEdges = new WeakMap<Edge[], Edge[]>();

function execWiresOf(
  edges: Edge[],
  nodes: CanvasNode[],
  displayTypes: PinDisplayLookup,
  defaultType: string | undefined,
): Edge[] {
  let wires = execWiresByEdges.get(edges);
  if (!wires) {
    wires = edges.filter(
      (edge) =>
        (edge.type ?? defaultType ?? "default") === "default" &&
        !!edge.sourceHandle &&
        !!edge.targetHandle &&
        connectPinOnNode(nodes, displayTypes, edge.source, edge.sourceHandle)?.kind === "exec" &&
        connectPinOnNode(nodes, displayTypes, edge.target, edge.targetHandle)?.kind === "exec",
    );
    execWiresByEdges.set(edges, wires);
  }
  return wires;
}

/** A Node Connection Assistant preview: ghost wires, the wires they replace, and a wire insertion. */
type ProximityPlan = {
  paths: Array<{ connection: OrientedConnection; path: string }>;
  /** Ids of the existing wires the plan replaces, sorted. */
  replaced: string[];
  insertion: WireInsertion | null;
  /** The pin-to-pin suggestions, in the order they connect. */
  connections: OrientedConnection[];
};

const NO_PROXIMITY: ProximityPlan = { paths: [], replaced: [], insertion: null, connections: [] };

function ghostWirePath(source: { x: number; y: number }, target: { x: number; y: number }): string {
  return getBezierPath({
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: Position.Right,
    targetX: target.x,
    targetY: target.y,
    targetPosition: Position.Left,
  })[0];
}

/** A pointer's client point and `pointerType`. */
type GraphPointer = { x: number; y: number; type: string };

type VisibleGraph = { nodes: CanvasNode[]; edges: Edge[] };
type VisibleGraphInputs = {
  nodes: CanvasNode[];
  edges: Edge[];
  keepIds: string[];
  width: number;
  height: number;
  x: number;
  y: number;
  zoom: number;
  /** How far the transform may pan from `x`, `y` before the culled set can change. */
  hold: GraphCullHold | undefined;
  /** The nodes mounted for being near the view, which the next cull keeps until they are farther out. */
  near: ReadonlySet<string> | undefined;
  /** Whether the user was panning or zooming, which keeps mounted nodes farther out. */
  gesture: boolean;
  result: VisibleGraph;
};

/**
 * A host callback that only gestures and menus call: the latest one the host passed, through a
 * function whose identity changes only when the host starts or stops passing one.
 */
function useStableHostCallback<A extends unknown[], R>(callback: ((...args: A) => R) | undefined): ((...args: A) => R) | undefined {
  const ref = useRef(callback);
  useLayoutEffect(() => {
    ref.current = callback;
  });
  const present = callback !== undefined;
  return useMemo(() => (present ? (...args: A) => ref.current!(...args) : undefined), [present]);
}

/** The same mounted nodes and edges, element for element. */
function sameList<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

/** `next`, reusing `previous`'s node and wire arrays (or `previous` itself) where their entries are the same. */
function stableVisibleGraph(previous: VisibleGraph, next: VisibleGraph): VisibleGraph {
  const nodes = sameList(previous.nodes, next.nodes) ? previous.nodes : next.nodes;
  const edges = sameList(previous.edges, next.edges) ? previous.edges : next.edges;
  return nodes === previous.nodes && edges === previous.edges ? previous : { nodes, edges };
}

function sameVisibleGraph(left: VisibleGraph, right: VisibleGraph): boolean {
  return (
    left === right ||
    (left.nodes.length === right.nodes.length &&
      left.edges.length === right.edges.length &&
      left.nodes.every((node, index) => node === right.nodes[index]) &&
      left.edges.every((edge, index) => edge === right.edges[index]))
  );
}

function sameProximityPaths(
  left: ReadonlyArray<{ connection: OrientedConnection; path: string }>,
  right: ReadonlyArray<{ connection: OrientedConnection; path: string }>,
): boolean {
  return (
    left.length === right.length &&
    left.every((entry, index) => {
      const other = right[index]!;
      return (
        entry.path === other.path &&
        entry.connection.source === other.connection.source &&
        entry.connection.sourceHandle === other.connection.sourceHandle &&
        entry.connection.target === other.connection.target &&
        entry.connection.targetHandle === other.connection.targetHandle
      );
    })
  );
}

function overlayPin(
  pin: SerializedPin,
  nodeId: string,
  displayTypes: PinDisplayLookup,
): SerializedPin {
  return pinWithDisplayType(pin, displayTypes.get(pinTypeKey(nodeId, pin.id)));
}

function displayTypeLookup(displayTypes: PinDisplayLookup) {
  return (nodeId: string, pinId: string) =>
    displayTypes.get(pinTypeKey(nodeId, pinId));
}

function connectDragClientPoint(
  session: { pointer: { x: number; y: number } },
  connection: {
    inProgress: boolean;
    pointer?: { x: number; y: number } | null;
  },
  root: ParentNode = document,
): { x: number; y: number } {
  if (connection.inProgress && connection.pointer) {
    const flow = root.querySelector(".react-flow");
    return flow
      ? containerPointerToClient(connection.pointer, flow)
      : connection.pointer;
  }
  return session.pointer;
}

function clientPoint(
  event: MouseEvent | TouchEvent,
): { x: number; y: number } | null {
  if ("changedTouches" in event && event.changedTouches[0]) {
    return {
      x: event.changedTouches[0].clientX,
      y: event.changedTouches[0].clientY,
    };
  }
  if ("clientX" in event) {
    return { x: event.clientX, y: event.clientY };
  }
  return null;
}

/** The same edges with no wire selected; unchanged when none was. */
function withoutEdgeSelection(edges: Edge[]): Edge[] {
  return edges.some((edge) => edge.selected)
    ? edges.map((edge) => (edge.selected ? { ...edge, selected: false } : edge))
    : edges;
}

/**
 * Keeps XYFlow's `connectionRadius` (graph units, read when a wire drag starts) at the scaled on-screen pin snap
 * (`graphConnectionRadius`). Written to the store from here rather than passed as a prop, so a zoom that changes it
 * renders only this component; between zoom 0.25 and the ceiling it does not change at all. `wholeNodes`: a wire goes
 * onto a whole node, so pins snap only from close by.
 */
function ConnectionRadiusSync({ wholeNodes }: { wholeNodes: boolean }) {
  const storeApi = useStoreApi();
  const radius = useStore((state) => wholeNodes ? GRAPH_WHOLE_NODE_PIN_SNAP : graphConnectionRadius(state.transform[2]));
  useEffect(() => {
    storeApi.setState({ connectionRadius: radius });
  }, [radius, storeApi]);
  return null;
}

/**
 * `data-graph-gesture` on the editor root: while the user pans or zooms a compact canvas, nodes are drawn as plain
 * boxes in their title colour (graph-editor.css), which the browser can draw for a thousand nodes within a frame.
 * Full detail, small graphs (never compact), wire drags and node drags (no viewport gesture) never set it.
 */
function applyGraphGesture(root: HTMLElement, gesture: boolean, detail: GraphDetail, boxes: GestureBoxesFlag): void {
  boxes.setCompact(detail === "compact");
  const on = gesture && detail === "compact";
  if (on) root.dataset.graphGesture = "";
  else delete root.dataset.graphGesture;
  boxes.set(on);
}

/**
 * Whether the canvas is compact, so `GestureBoxes` keeps its boxes built (undrawn) for a gesture to show at once, and
 * whether they are shown; shared by `GraphDetailSync` and the boxes without rendering the canvas.
 */
type GestureBoxesFlag = {
  compact: boolean;
  on: boolean;
  set: (on: boolean) => void;
  setCompact: (compact: boolean) => void;
  subscribe: (listener: () => void) => () => void;
};

function createGestureBoxesFlag(): GestureBoxesFlag {
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  const flag: GestureBoxesFlag = {
    compact: false,
    on: false,
    set(on) {
      if (flag.on === on) return;
      flag.on = on;
    },
    setCompact(compact) {
      if (flag.compact === compact) return;
      flag.compact = compact;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return flag;
}

/** A node's box, kept per node object, so building the boxes again after an edit rebuilds only the nodes it changed. */
const gestureBoxElements = new WeakMap<CanvasNode, ReactNode>();

function gestureBox(node: CanvasNode): ReactNode {
  let element = gestureBoxElements.get(node);
  if (!element) {
    const { width, height } = graphNodeSize(node);
    const { role, color } = canvasNodeBox(node.type, node.data);
    element = (
      <rect
        key={node.id}
        x={node.position.x}
        y={node.position.y}
        width={width}
        height={height}
        data-role={role}
        data-selected={node.selected ? "" : undefined}
        style={color ? { fill: color } : undefined}
      />
    );
    gestureBoxElements.set(node, element);
  }
  return element;
}

/**
 * Every node of the graph as one rectangle in its title-bar colour, at its place and size. Built whenever the canvas
 * is compact and kept undrawn (`display: none`), so a gesture's `data-graph-gesture` only has to show it while the
 * node layer is skipped.
 */
// Memoized: the canvas renders for every cull change of a pan, and the boxes change only with the nodes.
const GestureBoxes = memo(function GestureBoxes({ flag, nodes }: { flag: GestureBoxesFlag; nodes: CanvasNode[] }) {
  const compact = useSyncExternalStore(flag.subscribe, () => flag.compact, () => false);
  if (!compact) return null;
  return (
    <svg className="graph-gesture-boxes" aria-hidden="true" width="1" height="1" data-testid="graph-gesture-boxes">
      {nodes.map(gestureBox)}
    </svg>
  );
});

/** A read-only canvas's connection check: a module constant, so it never changes between renders. */
const refuseConnection = () => false;

/**
 * Writes the canvas's level of detail (`graph-detail.ts`) to the editor root as `data-graph-detail`, from the
 * zoom with hysteresis. It sets the attribute directly, so a zoom renders neither the canvas nor its nodes.
 */
function GraphDetailSync({ rootRef, nodeCount, gesture, gestureStartZoom, boxes }: {
  rootRef: RefObject<HTMLDivElement | null>;
  nodeCount: number;
  /** A pan or zoom the user is making (`viewportGesture`). */
  gesture: boolean;
  /** The zoom when that gesture began; the boxes show only once it zooms, so a plain pan keeps drawing the nodes. */
  gestureStartZoom: RefObject<number | null>;
  boxes: GestureBoxesFlag;
}) {
  const storeApi = useStoreApi();
  const nodeCountRef = useRef(nodeCount);
  const detailRef = useRef<GraphDetail>("full");
  // The gesture has zoomed: wheel and pinch do, a pan never does.
  const gestureRef = useRef(false);
  const gestureActiveRef = useRef(gesture);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    detailRef.current = initialGraphDetail(storeApi.getState().transform[2], nodeCountRef.current);
    root.dataset.graphDetail = detailRef.current;
    applyGraphGesture(root, gestureRef.current, detailRef.current, boxes);
    const unsubscribe = storeApi.subscribe((state) => {
      const zoom = state.transform[2];
      const startZoom = gestureStartZoom.current;
      const zoomed = !gestureRef.current && gestureActiveRef.current && startZoom !== null && zoom !== startZoom;
      if (zoomed) gestureRef.current = true;
      const detail = detailRef.current;
      const next = nextGraphDetail(detail, zoom, nodeCountRef.current);
      if (next === detail && !zoomed) return;
      detailRef.current = next;
      root.dataset.graphDetail = next;
      applyGraphGesture(root, gestureRef.current, next, boxes);
    });
    return () => {
      unsubscribe();
      delete root.dataset.graphDetail;
      delete root.dataset.graphGesture;
      boxes.set(false);
    };
  }, [boxes, gestureStartZoom, rootRef, storeApi]);
  useLayoutEffect(() => {
    gestureActiveRef.current = gesture;
    const startZoom = gestureStartZoom.current;
    // A zoom that already moved before this commit (the wheel event that started the gesture) counts.
    gestureRef.current = gesture && startZoom !== null && storeApi.getState().transform[2] !== startZoom;
    const root = rootRef.current;
    if (root) applyGraphGesture(root, gestureRef.current, detailRef.current, boxes);
  }, [boxes, gesture, gestureStartZoom, rootRef, storeApi]);
  // The node count changes with an edit, not with the view, so it is applied here and read by the zoom subscription.
  useLayoutEffect(() => {
    nodeCountRef.current = nodeCount;
    const root = rootRef.current;
    if (!root) return;
    const next = nextGraphDetail(detailRef.current, storeApi.getState().transform[2], nodeCount);
    if (next === detailRef.current) return;
    detailRef.current = next;
    root.dataset.graphDetail = next;
    applyGraphGesture(root, gestureRef.current, next, boxes);
  }, [boxes, nodeCount, rootRef, storeApi]);
  return null;
}

function SelectedNodeSync({ selectedNodeId }: { selectedNodeId?: string }) {
  const { getNode, setNodes, setEdges } = useReactFlow();
  const nodeExists = useStore((state) => !!selectedNodeId && state.nodeLookup.has(selectedNodeId));

  useEffect(() => {
    if (!selectedNodeId || !nodeExists) return;
    // A host that echoes one node of the canvas's own selection back keeps the
    // group, so Copy, Paste and Duplicate still act on all of it.
    if (getNode(selectedNodeId)?.selected) return;
    setNodes((current) =>
      current.map((entry) => ({
        ...entry,
        selected: entry.id === selectedNodeId,
      })),
    );
    setEdges(withoutEdgeSelection);
  }, [getNode, nodeExists, selectedNodeId, setEdges, setNodes]);

  return null;
}

function SelectedEdgeSync({ selectedEdgeId }: { selectedEdgeId?: string }) {
  const { getEdge, setNodes, setEdges } = useReactFlow();
  const edgeExists = useStore((state) => !!selectedEdgeId && state.edgeLookup.has(selectedEdgeId));

  // Runs when the host's choice changes or its wire appears, so a canvas click that clears it is not undone.
  useEffect(() => {
    if (!selectedEdgeId || !edgeExists) return;
    if (getEdge(selectedEdgeId)?.selected) return;
    setEdges((current) =>
      current.map((entry) =>
        (entry.id === selectedEdgeId) === (entry.selected === true)
          ? entry
          : { ...entry, selected: entry.id === selectedEdgeId },
      ),
    );
    setNodes((current) =>
      current.some((entry) => entry.selected)
        ? current.map((entry) => (entry.selected ? { ...entry, selected: false } : entry))
        : current,
    );
  }, [edgeExists, getEdge, selectedEdgeId, setEdges, setNodes]);

  return null;
}

/** What React Flow stores for a side of its pane that measures 0. */
const UNMEASURED_PANE_SIDE = 500;

/**
 * Whether the pane has a size of its own. A dock group lays its tab out before it has a size, and React Flow then
 * stores a stand-in: framing for that puts the view elsewhere once the real size comes, and an animated move divides
 * by the pane's width, which draws NaN on every frame of it. Only a side that reads as the stand-in is measured.
 */
function paneHasSize({ width, height, domNode }: Pick<ReactFlowState, "width" | "height" | "domNode">): boolean {
  if (width <= 0 || height <= 0) return false;
  if (width !== UNMEASURED_PANE_SIDE && height !== UNMEASURED_PANE_SIDE) return true;
  return !!domNode && domNode.offsetWidth > 0 && domNode.offsetHeight > 0;
}

/**
 * Fits a graph that opened behind another tab, or in a window not laid out yet, once it first shows. React Flow spends its one mount fit when the
 * nodes are measured, which there is before the pane has a size, and so fits the graph to nothing.
 */
function HiddenMountFit({ enabled, focusedNodeId, fit }: { enabled: boolean; focusedNodeId?: string; fit: () => void }) {
  const storeApi = useStoreApi();
  const pending = useRef(false);
  const ready = useStore((state) => state.nodesInitialized && paneHasSize(state));

  useEffect(() => {
    // React Flow's own mount effect has already measured a pane that shows.
    pending.current = enabled && !paneHasSize(storeApi.getState());
    // Only the mount decides: the view saved from then on is this canvas's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!ready || !pending.current) return;
    pending.current = false;
    // A focused node is framed instead.
    if (!focusedNodeId || !storeApi.getState().nodeLookup.has(focusedNodeId)) fit();
  }, [fit, focusedNodeId, ready, storeApi]);

  return null;
}

/** Pans what is selected back into view when the graph gets smaller, as when Compiler Results opens under it. */
function SelectionInViewSync() {
  const { setViewport } = useReactFlow();
  const storeApi = useStoreApi();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const shown = useRef({ width: 0, height: 0 });

  useLayoutEffect(() => {
    // Hidden behind another tab: it compares with the size it last showed at.
    if (width <= 0 || height <= 0) return;
    const before = shown.current;
    shown.current = { width, height };
    if (width >= before.width && height >= before.height) return;
    const { nodeLookup, transform: [x, y, zoom] } = storeApi.getState();
    const boxes = [...nodeLookup.values()]
      .filter((node) => node.selected && node.measured.width && node.measured.height)
      .map((node) => ({ ...node.internals.positionAbsolute, width: node.measured.width!, height: node.measured.height! }));
    const pan = panForSmallerView(boxes, { x, y, zoom }, before, { width, height });
    if (pan.x !== 0 || pan.y !== 0) void setViewport({ x: x - pan.x, y: y - pan.y, zoom });
  }, [height, setViewport, storeApi, width]);

  return null;
}

function FocusedNodeSync({
  focusedNodeId,
  focusRequest,
  fitViewOptions,
}: {
  focusedNodeId?: string;
  focusRequest?: number;
  fitViewOptions: GraphViewport["focusedFitViewOptions"];
}) {
  const { fitView, setEdges, setNodes } = useReactFlow();
  const pane = useStore((state) => state.domNode);
  const nodeExists = useStore((state) => !!focusedNodeId && state.nodeLookup.has(focusedNodeId));
  const canFrame = useStore((state) => {
    const node = focusedNodeId ? state.nodeLookup.get(focusedNodeId) : undefined;
    return !!(node?.measured.width && node.measured.height && state.panZoom) && paneHasSize(state);
  });

  // React Flow animates across the size its own observer last saw. For a tab that only just shows that is still the
  // hidden pane's nothing, and every step of the way would be NaN: the node is framed at once then.
  const laidOut = useRef(false);
  useEffect(() => {
    if (!pane) return;
    const observer = new ResizeObserver(([entry]) => {
      laidOut.current = !!entry && entry.contentRect.width > 0 && entry.contentRect.height > 0;
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [pane]);

  useEffect(() => {
    if (!focusedNodeId || !nodeExists) return;
    void focusRequest;

    setNodes((current) =>
      current.map((entry) => ({
        ...entry,
        selected: entry.id === focusedNodeId,
      })),
    );
    // Like a canvas click: Break Links must not act on an earlier wire.
    setEdges(withoutEdgeSelection);
  }, [focusRequest, focusedNodeId, nodeExists, setEdges, setNodes]);

  useEffect(() => {
    if (!focusedNodeId || !canFrame) return;
    void focusRequest;
    void fitView({
      nodes: [{ id: focusedNodeId }],
      ...fitViewOptions,
      ...(laidOut.current ? {} : { duration: 0 }),
    });
  }, [canFrame, fitView, fitViewOptions, focusRequest, focusedNodeId]);

  return null;
}

function GraphEditorCanvas({
  initialGraph,
  onChange: hostOnChange,
  commitPositionsOnDragEnd = false,
  onSelectionChange,
  onEmptyCanvasClick,
  selectedNodeId,
  selectedEdgeId,
  focusedNodeId,
  focusRequest,
  diagnostics,
  onNavigateRequest: hostOnNavigateRequest,
  onNodeDoubleClick: hostOnNodeDoubleClick,
  onEdgeDoubleClick: hostOnEdgeDoubleClick,
  renderNodeBody,
  onEdgeSelectionChange,
  paletteNodes,
  onPaletteOpenChange,
  colorMode = "dark",
  defaultZoom = GRAPH_DEFAULT_ZOOM,
  sessionViewport = null,
  onSessionViewportChange,
  readOnly: readOnlyProp = false,
  runTrace,
  breakpoints,
  documentation,
  describeNode: hostDescribeNode,
  nodeIcon,
  onPinSelect,
  nodeTypes: nodeTypesProp,
  edgeTypes,
  defaultEdgeOptions = DEFAULT_EDGE_OPTIONS,
  nodesDraggable: nodesDraggableProp,
  toolbarExtra,
  selectedAttachmentId = null,
  onAttachmentSelect: hostOnAttachmentSelect,
  hiddenToolbarActions = NO_HIDDEN_TOOLBAR_ACTIONS,
  formatLayout,
  nodeDragHandle,
  connectEndMode = "default",
  edgeBreaksAtPin,
  pinDrop,
  onAddPin,
  replaceIncomingOnConnect = false,
  uniqueDirectedPairOnConnect = false,
  singleExecOutputOnConnect = false,
  canConnect,
  normalizeConnection,
  connectDraggedToNode,
  connectionMode,
  onSelectionCommand,
  nodesFocusable = true,
  contextMenuItemsForNode: hostContextMenuItemsForNode,
  contextMenuItemsForPin: hostContextMenuItemsForPin,
  onRefreshNodes: hostOnRefreshNodes,
  previewedNode = null,
  contextMenuItemsForAttachment: hostContextMenuItemsForAttachment,
  onAttachmentDoubleClick: hostOnAttachmentDoubleClick,
  pinCompatibility,
  classesRelated,
  pinConversion,
  canResolveConnection,
  onResolveConnection,
  addNodeHistoryScope,
  pinTypeNames,
  onCanvasApi,
  clipboard: hostClipboard,
  preparePaste,
  preparePaletteNode,
  revealPlacedNode,
  onPaletteNodeAdded,
  reroute,
  renamingNodeId = null,
  onNodeRenameCommit: hostOnNodeRenameCommit,
  onNodeRenameCancel: hostOnNodeRenameCancel,
  renamingNodeValue,
  onNodeTitleDoubleClick,
}: GraphEditorProps) {
  // Called when a gesture or menu runs, never while rendering: kept current through refs, so a host
  // that passes new callbacks with every edit does not hand every node and pin a new context.
  const onNavigateRequest = useStableHostCallback(hostOnNavigateRequest);
  // Every edit calls it, and the canvas's own edit callbacks (a pin default, a formula) reach it
  // through `emitChange`: a host that rebuilds it per edit must not rebuild them.
  const onChange = useStableHostCallback(hostOnChange);
  const onAttachmentSelect = useStableHostCallback(hostOnAttachmentSelect);
  const contextMenuItemsForNode = useStableHostCallback(hostContextMenuItemsForNode);
  const contextMenuItemsForPin = useStableHostCallback(hostContextMenuItemsForPin);
  const onRefreshNodes = useStableHostCallback(hostOnRefreshNodes);
  const contextMenuItemsForAttachment = useStableHostCallback(hostContextMenuItemsForAttachment);
  const onAttachmentDoubleClick = useStableHostCallback(hostOnAttachmentDoubleClick);
  const onNodeRenameCommit = useStableHostCallback(hostOnNodeRenameCommit);
  const onNodeRenameCancel = useStableHostCallback(hostOnNodeRenameCancel);
  const onEdgeDoubleClick = useStableHostCallback(hostOnEdgeDoubleClick);
  const onNodeDoubleClick = useStableHostCallback(hostOnNodeDoubleClick);
  const inheritedReadOnly = useEditorReadOnly();
  const readOnly = readOnlyProp || inheritedReadOnly;
  const knownTypes = useMemo(
    () => ({ ...graphNodeTypes, ...nodeTypesProp }),
    [nodeTypesProp],
  );
  const nodesDraggable = !readOnly && (nodesDraggableProp ?? true);
  const interactions = useContext(GraphInteractionSettingsContext);
  const tapToConnect = interactions.tapToConnectEnabled === true;
  const pinScale = interactions.pinScale ?? 1;
  const nodeSnapGrid = readOnly ? 0 : (interactions.nodeSnapGrid ?? 0);
  const keybinds = useContext(GraphKeybindsContext);
  const renderPinDefaultEditor = useContext(PinDefaultEditorContext);
  const pinDefaultsDisabled = readOnly || (interactions.readOnlyPinDefaults ?? false);
  const pinDefaultsDisabledRef = useRef(pinDefaultsDisabled);
  useLayoutEffect(() => {
    pinDefaultsDisabledRef.current = pinDefaultsDisabled;
  });
  const shakeTracker = useRef(new NodeShakeTracker());
  const graphViewport = useMemo(
    () => resolveGraphViewport(defaultZoom),
    [defaultZoom],
  );
  const mountViewport = useMemo(
    () => resolveGraphMountViewport(sessionViewport, graphViewport),
    [graphViewport, sessionViewport],
  );
  const [nodes, setNodes] = useState<CanvasNode[]>(() =>
    toCanvasNodes(initialGraph.nodes, knownTypes, nodeDragHandle),
  );
  const [edges, setEdges] = useState<Edge[]>(() =>
    toFlowEdges(initialGraph.edges),
  );
  const { connectedInputs, wiredPins } = useMemo(() => {
    const inputs = new Map<string, string[]>();
    for (const edge of edges) {
      if (!edge.targetHandle) continue;
      const ids = inputs.get(edge.target) ?? [];
      ids.push(edge.targetHandle);
      inputs.set(edge.target, ids);
    }
    return { connectedInputs: inputs, wiredPins: buildWiredPins(edges) };
  }, [edges]);
  const [pendingPin, setPendingPin] = useState<{
    nodeId: string;
    pinId: string;
    direction: "in" | "out";
  } | null>(null);
  const pendingPinRef = useRef(pendingPin);
  useLayoutEffect(() => {
    pendingPinRef.current = pendingPin;
  });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const onPaletteOpenChangeRef = useRef(onPaletteOpenChange);
  useLayoutEffect(() => {
    onPaletteOpenChangeRef.current = onPaletteOpenChange;
  });
  const preparePasteRef = useRef(preparePaste);
  const preparePaletteNodeRef = useRef(preparePaletteNode);
  const revealPlacedNodeRef = useRef(revealPlacedNode);
  const onPaletteNodeAddedRef = useRef(onPaletteNodeAdded);
  useLayoutEffect(() => {
    preparePasteRef.current = preparePaste;
    preparePaletteNodeRef.current = preparePaletteNode;
    revealPlacedNodeRef.current = revealPlacedNode;
    onPaletteNodeAddedRef.current = onPaletteNodeAdded;
  });
  const setPaletteOpenState = useCallback((next: boolean) => {
    setPaletteOpen(next);
    onPaletteOpenChangeRef.current?.(next);
  }, []);
  const [pendingConnect, setPendingConnect] = useState<{
    pin?: SerializedPin;
    nodeId?: string;
    position: { x: number; y: number };
    /**
     * Opened from Connect to's list for this pin, not by a dropped wire: Escape goes back there, the added node stands
     * on the pin's side of its node at `position`, clear of others, and it takes the focus.
     */
    listed?: Extract<GraphLinkMenuRequest, { command: "connect" }>;
  } | null>(null);
  // The keyboard's list for a node (`GraphLinkMenu`), and the node the focus goes to once it is mounted.
  const [linkMenu, setLinkMenu] = useState<GraphLinkMenuRequest | null>(null);
  const [tabTarget, setTabTarget] = useState<{ id: string; end: "first" | "last" } | null>(null);
  const [paletteAnchor, setPaletteAnchor] = useState<{ x: number; y: number } | null>(null);
  const [paletteFull, setPaletteFull] = useState(false);
  // True from opening a pin's menu until the next press (`claimPinMenuGesture`).
  const pinMenuGestureRef = useRef(false);
  const connectDragRef = useRef<{
    pointerId: number;
    pointer: { x: number; y: number };
    nodeId: string;
    pinId: string;
    connectEndHandled: boolean;
    connectCommitted: boolean;
  } | null>(null);
  // Pans the canvas while the dragged wire's pointer is at its edge (`startConnectAutoPan`), for one wire drag.
  const connectAutoPanRef = useRef<ConnectAutoPanHandle | null>(null);
  // The last pointer, mouse or touch move on the document, in client px.
  const lastMovePointRef = useRef<{ x: number; y: number } | null>(null);
  const stopConnectAutoPan = useCallback(() => {
    connectAutoPanRef.current?.stop();
    connectAutoPanRef.current = null;
  }, []);
  // A node drag from its start to its stop: where the dragged nodes began, and whether a pinch
  // (`attachGraphTouchPinch`) cancelled it, with the auto-pan setting it turned off meanwhile.
  const nodeDragRef = useRef<{
    origin: Map<string, { x: number; y: number }>;
    cancelled: boolean;
    autoPan: boolean;
  } | null>(null);
  // True while two fingers pinch the canvas.
  const touchPinchRef = useRef(false);
  const [marqueeScreen, setMarqueeScreen] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [marqueeArmed, setMarqueeArmed] = useState(false);
  const [ownClipboard] = useState(createGraphClipboard);
  const clipboard = hostClipboard ?? ownClipboard;
  const copied = useSyncExternalStore(clipboard.subscribe, clipboard.read, clipboard.read);
  // A fresh object per hint, so a second one restarts the timer.
  const [notice, setNotice] = useState<{ message: string } | null>(null);
  const showNotice = useCallback((message: string) => setNotice({ message }), []);
  const noteReplacedWire = useCallback(() => showNotice(REPLACED_WIRE_NOTICE), [showNotice]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const lastPaneTapRef = useRef(-Infinity);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  // The last pointer the page saw (client point and type), for Paste: a mouse
  // pastes where it is, touch and pen at the centre of the view. Document-wide,
  // so a mouse that left the canvas still pastes at the closest point inside it.
  const lastPointerRef = useRef<GraphPointer | null>(null);
  useEffect(() => {
    const record = (event: PointerEvent) => {
      // jsdom's synthetic pointer events carry no type or point.
      if (typeof event.pointerType !== "string" || event.pointerType === "") return;
      if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
      lastPointerRef.current = { x: event.clientX, y: event.clientY, type: event.pointerType };
    };
    document.addEventListener("pointerdown", record, true);
    document.addEventListener("pointermove", record, true);
    return () => {
      document.removeEventListener("pointerdown", record, true);
      document.removeEventListener("pointermove", record, true);
    };
  }, []);
  // The click that ends a marquee, or a wire a second finger cancels, is no tap on the empty canvas. It may never come
  // (a release outside the canvas, a touch whose moves were cancelled), so the next press stops waiting for it.
  const skipPaneClickRef = useRef(false);
  useEffect(() => {
    const onPress = () => {
      skipPaneClickRef.current = false;
    };
    document.addEventListener("pointerdown", onPress, true);
    return () => document.removeEventListener("pointerdown", onPress, true);
  }, []);
  const membersRef = useRef(initialGraph.members);
  const componentsRef = useRef(initialGraph.components);
  useLayoutEffect(() => {
    membersRef.current = initialGraph.members;
    componentsRef.current = initialGraph.components;
  });
  const { flowToScreenPosition, screenToFlowPosition, setCenter, setViewport, zoomTo } = useReactFlow();
  const storeApi = useStoreApi();
  const graphStateRef = useRef({ nodes, edges });
  useLayoutEffect(() => {
    graphStateRef.current = { nodes, edges };
  });
  const runGraph = useCallback(() => graphStateRef.current, []);
  // Node and pin descriptions and Open Documentation, all from the node pages.
  const docsHost = useDocumentation();
  const docsGraph = documentation?.graph;
  const docsNodeIdOf = documentation?.nodeId;
  const docsNodeId = useCallback(
    (nodeType: string, data: Record<string, unknown>): string | null =>
      docsNodeIdOf ? docsNodeIdOf(nodeType, data) : nodeType || null,
    [docsNodeIdOf],
  );
  const describeNode = useMemo(() => {
    if (!docsHost || !docsGraph) return hostDescribeNode;
    return (nodeType: string, data: Record<string, unknown>) => {
      const id = docsNodeId(nodeType, data);
      return (id ? docsHost.nodeSummary(docsGraph, id) : undefined) ?? hostDescribeNode?.(nodeType, data);
    };
  }, [docsGraph, docsHost, docsNodeId, hostDescribeNode]);
  const describePinDocs = useMemo(() => {
    if (!docsHost || !docsGraph) return undefined;
    return (nodeType: string, data: Record<string, unknown>, pin: SerializedPin) => {
      const id = docsNodeId(nodeType, data);
      return id ? docsHost.pinDescription(docsGraph, id, pin.direction, docsPinLabel(docsGraph, pin)) : undefined;
    };
  }, [docsGraph, docsHost, docsNodeId]);
  const docsTargetOfNode = useCallback((nodeId: string): DocumentationTarget | null => {
    if (!docsGraph) return null;
    const node = graphStateRef.current.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) return null;
    const data = node.data as Record<string, unknown>;
    const id = docsNodeId(typeof data.__nodeType === "string" ? data.__nodeType : (node.type ?? ""), data);
    return id ? { kind: "node", graph: docsGraph, nodeId: id } : null;
  }, [docsGraph, docsNodeId]);
  // Alt+Click (the bound gesture) on a node opens its page, without selecting or dragging it.
  useDocumentationGesture(wrapperRef, (element) => {
    const nodeId = element.closest(".react-flow__node")?.getAttribute("data-id");
    return nodeId ? docsTargetOfNode(nodeId) : null;
  }, Boolean(docsGraph));
  const proximityDragRef = useRef(false);
  const [proximityPaths, setProximityPaths] = useState<Array<{
    connection: OrientedConnection;
    path: string;
  }>>([]);
  const proximityPathsRef = useRef(proximityPaths);
  useLayoutEffect(() => {
    proximityPathsRef.current = proximityPaths;
  });
  // The ids of the wires the previewed suggestions replace, drawn dimmed; never saved.
  const [proximityReplaced, setProximityReplaced] = useState<readonly string[]>(NO_PROXIMITY.replaced);
  const proximityInsertionRef = useRef<WireInsertion | null>(null);
  // The wires as they were before this drag's first shake, whose break the release saves with the move.
  const edgesBeforeShakeRef = useRef<Edge[] | null>(null);
  // Pin pairs a shake just disconnected: not suggested again until seen out of range during the drag.
  const shakenPairsRef = useRef(new Map<string, OrientedConnection>());
  const [selectPinDisplayNodes] = useState(createPinDisplayNodesSelector);
  const pinNodes = selectPinDisplayNodes(nodes);
  const pinDisplayTypes = useMemo(
    () => displayPinTypesForGraph(pinNodes, edges),
    [edges, pinNodes],
  );
  const referencePins = useMemo(
    () => buildReferencePins(edges, pinNodes),
    [edges, pinNodes],
  );
  const pinDisplayTypesRef = useRef(pinDisplayTypes);
  // The graph the memo above resolved; commitGraph can advance graphStateRef
  // before the next commit, so reuse requires both to match by identity.
  const pinDisplaySourceRef = useRef({ nodes, edges, types: pinDisplayTypes });
  // The Node Connection Assistant's resolved proposals, by the proposed wire ids, for one set of pins and wires.
  const proposalTypesRef = useRef<{ pinNodes: unknown; edges: Edge[]; types: Map<string, ReturnType<typeof displayPinTypesForGraph>> }>(
    { pinNodes: null, edges: [], types: new Map() },
  );
  useLayoutEffect(() => {
    pinDisplayTypesRef.current = pinDisplayTypes;
    pinDisplaySourceRef.current = { nodes, edges, types: pinDisplayTypes };
  });
  // A pin's tooltip: its menu header's type text from the nodes and display types this render draws,
  // then its documentation page's description, if any.
  const describePinHint = useCallback((nodeId: string, pinId: string): PinHintContent | null => {
    const type = pinTypeText(nodes, pinDisplayTypes, nodeId, pinId, pinTypeNames);
    if (type === undefined) return null;
    const pin = pinOnNode(nodes, nodeId, pinId);
    const data = nodes.find((candidate) => candidate.id === nodeId)?.data as Record<string, unknown> | undefined;
    const description = pin && data ? describePinDocs?.(String(data.__nodeType ?? ""), data, pin) : undefined;
    return {
      type,
      ...(pin?.soft === true ? { loading: "Soft (Load on Demand)" } : {}),
      ...(description ? { description } : {}),
    };
  }, [describePinDocs, nodes, pinDisplayTypes, pinTypeNames]);

  const errorDiagnostics = useMemo(
    () =>
      (diagnostics ?? []).filter(
        (entry) => entry.severity === "error" || entry.severity === "Error",
      ),
    [diagnostics],
  );

  const nodeErrors = useMemo(() => {
    const messages = new Map<string, string[]>();
    for (const entry of errorDiagnostics) {
      if (!entry.nodeId) continue;
      const known = messages.get(entry.nodeId);
      if (known) known.push(entry.message);
      else messages.set(entry.nodeId, [entry.message]);
    }
    return messages;
  }, [errorDiagnostics]);
  const pinErrorKeys = useMemo(
    () =>
      new Set(
        errorDiagnostics.flatMap((entry) =>
          entry.nodeId && entry.pinId
            ? [`${entry.nodeId}\u0000${entry.pinId}`]
            : [],
        ),
      ),
    [errorDiagnostics],
  );
  const lastEmittedRef = useRef<GraphDocument | null>(null);
  // Signatures by graph object: an emitted graph and the host graph that replaced it are each
  // hashed once, by the emit that compares against them and by the refresh that reconciles them.
  // Both are handed over and never changed in place.
  const [signatures] = useState(() => new WeakMap<GraphDocument, string>());
  const signatureOf = useCallback((graph: GraphDocument) => {
    let signature = signatures.get(graph);
    if (signature === undefined) signatures.set(graph, (signature = canonicalGraphSignature(graph)));
    return signature;
  }, [signatures]);
  const dragTransactionRef = useRef<string | null>(null);

  const publishGraph = useCallback(
    (graph: GraphDocument, meta: GraphChangeMeta) => {
      const last = lastEmittedRef.current;
      if (last && signatureOf(graph) === signatureOf(last)) return;
      lastEmittedRef.current = graph;
      onChange?.(graph, meta);
    },
    [onChange, signatureOf],
  );

  const emitChange = useCallback(
    (
      nextNodes: CanvasNode[],
      nextEdges: Edge[],
      meta: GraphChangeMeta = { kind: "graph" },
    ) => {
      publishGraph(serializeCanvasGraph(nextNodes, nextEdges, membersRef.current, componentsRef.current), meta);
    },
    [publishGraph],
  );

  // A `setNodes` / `setEdges` updater never notifies the host: React may run it while rendering
  // this component (when an earlier update in the same event is pending) and twice under Strict
  // Mode, and the host's `onChange` sets the host's state. The updater serializes the graph it
  // would emit into its call's slot instead (`queueEmission`), and `flushEmissions` publishes the
  // queued graphs in the order the updaters first ran: right after the set call when React ran
  // the updater at once, else in the layout effect below, after the commit and before the
  // `reconcileCanvasGraph` effect reads `lastEmittedRef`.
  const pendingEmissionsRef = useRef<PendingEmission[]>([]);
  const queueEmission = useCallback(
    (slot: PendingEmission, nextNodes: CanvasNode[], nextEdges: Edge[], meta: GraphChangeMeta = { kind: "graph" }) => {
      if (slot.published) return;
      slot.graph = serializeCanvasGraph(nextNodes, nextEdges, membersRef.current, componentsRef.current);
      slot.meta = meta;
      if (slot.queued) return;
      slot.queued = true;
      pendingEmissionsRef.current.push(slot);
    },
    [],
  );
  const flushEmissions = useCallback(() => {
    const queue = pendingEmissionsRef.current;
    while (queue.length > 0) {
      const slot = queue.shift()!;
      slot.published = true;
      if (slot.graph) publishGraph(slot.graph, slot.meta);
    }
  }, [publishGraph]);
  useLayoutEffect(() => {
    flushEmissions();
  });

  useEffect(() => {
    const next = reconcileCanvasGraph({
      localNodes: graphStateRef.current.nodes,
      localEdges: graphStateRef.current.edges,
      incoming: initialGraph,
      lastEmitted: lastEmittedRef.current,
      signatureOf,
    });
    if (!next) return;
    // The document's own wires replace what a shake broke meanwhile.
    edgesBeforeShakeRef.current = null;
    // Host refreshes can arrive during a drag. Discard the old suggestions,
    // but let the next movement discover pins against the refreshed graph.
    proximityPathsRef.current = [];
    setProximityPaths([]);
    proximityInsertionRef.current = null;
    setProximityReplaced(NO_PROXIMITY.replaced);
    lastEmittedRef.current = initialGraph;
    // Nodes and wires the document leaves alone keep their objects, so only real changes render.
    const localItems = new Set<unknown>([...graphStateRef.current.nodes, ...graphStateRef.current.edges]);
    setNodes(
      next.nodes.map((node) => {
        const data = {
          ...((node.data ?? {}) as Record<string, unknown>),
        };
        if (typeof data.__nodeType !== "string" && node.type) {
          data.__nodeType = node.type;
        }
        const typeId =
          typeof data.__nodeType === "string" ? data.__nodeType : (node.type ?? "");
        const type = resolveNodeType(typeId, data, knownTypes);
        return withDragHandle(
          localItems.has(node) && node.type === type
            ? revealed(node as CanvasNode)
            : {
                id: node.id,
                type,
                position: node.position,
                data,
                selected: node.selected,
                measured: node.measured,
                width: node.width,
                height: node.height,
              },
          nodeDragHandle,
        );
      }),
    );
    setEdges(
      next.edges.map((edge) =>
        localItems.has(edge)
          ? revealed(edge as Edge)
          : { ...toFlowEdges([edge as GraphDocument["edges"][number]])[0]!, ...(edge.selected ? { selected: true } : {}) },
      ),
    );
  }, [initialGraph, knownTypes, nodeDragHandle, signatureOf]);

  // Re-apply a changed drag handle selector while rendering.
  const [appliedDragHandle, setAppliedDragHandle] = useState(nodeDragHandle);
  if (appliedDragHandle !== nodeDragHandle) {
    setAppliedDragHandle(nodeDragHandle);
    setNodes((current) => {
      const next = current.map((node) => withDragHandle(node, nodeDragHandle));
      return next.every((node, index) => node === current[index])
        ? current
        : next;
    });
  }

  const hiddenToolbar = useMemo(
    () => new Set(hiddenToolbarActions),
    [hiddenToolbarActions],
  );
  // Duplicate is a copy and a paste in one step, so a host that hides either hides it too.
  const duplicateHidden =
    hiddenToolbar.has("duplicate") || hiddenToolbar.has("copy") || hiddenToolbar.has("paste");

  // Pointer, Drag Select, Pan or Cut Links: one choice for the whole editor session
  // (`graph-tool-mode.ts`), read at each press. A read-only canvas shows no tool rail, so it keeps
  // the Pointer gestures.
  const sessionToolMode = useGraphToolMode();
  const toolMode = readOnly ? "pointer" : sessionToolMode;

  // Cut Links: a click on a wire, a pin or a Reroute knot removes it (`cutTargetOf`), and a plain
  // drag on empty canvas is its blade.
  const cutTool = toolMode === "cutLinks";
  const cutToolRef = useRef(cutTool);
  const cutTrailRef = useRef<SVGPolylineElement | null>(null);
  const cutOneShotRef = useRef(interactions.cutToolOneShot === true);
  const edgeBreaksAtPinRef = useRef(edgeBreaksAtPin);
  const rerouteRef = useRef(reroute);
  const onEdgeDoubleClickRef = useRef(onEdgeDoubleClick);
  useLayoutEffect(() => {
    cutToolRef.current = cutTool;
    cutOneShotRef.current = interactions.cutToolOneShot === true;
    edgeBreaksAtPinRef.current = edgeBreaksAtPin;
    rerouteRef.current = reroute;
    onEdgeDoubleClickRef.current = onEdgeDoubleClick;
  });

  // Drag Select's selection box and Cut Links' blade both start at the press.
  const marqueeArming: PaneMarqueeArming =
    toolMode === "dragSelect" || toolMode === "cutLinks" ? "immediate" : toolMode === "pan" ? "off" : "hold";
  const marqueeArmingRef = useRef(marqueeArming);
  const panDragActiveRef = useRef(toolMode === "pan");
  useLayoutEffect(() => {
    marqueeArmingRef.current = marqueeArming;
    panDragActiveRef.current = toolMode === "pan";
  });

  // The canvas width and the host's toolbar extras, so a narrow graph moves actions into More.
  // Zero until measured (no ResizeObserver), which collapses nothing.
  const [toolbarRoom, setToolbarRoom] = useState({ width: 0, extra: 0 });
  const toolbarButtonScale = useDensityScale();
  const toolbarExtraRef = useRef<HTMLDivElement | null>(null);
  const paletteHostRef = useRef<HTMLDivElement | null>(null);
  const hasToolbarExtra = Boolean(toolbarExtra);
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root || readOnly || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const next = { width: root.clientWidth, extra: toolbarExtraRef.current?.offsetWidth ?? 0 };
      setToolbarRoom((current) => current.width === next.width && current.extra === next.extra ? current : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (toolbarExtraRef.current) observer.observe(toolbarExtraRef.current);
    measure();
    return () => observer.disconnect();
  }, [readOnly, hasToolbarExtra]);

  // Title double-click / double-tap → host rename. A mouse's two clicks fire it, so the native
  // double-click that follows is taken (no `onNodeDoubleClick`) without firing again.
  const titleHostRef = useRef({ onNodeTitleDoubleClick, readOnly, renamingNodeId });
  useLayoutEffect(() => {
    titleHostRef.current = { onNodeTitleDoubleClick, readOnly, renamingNodeId };
  });
  const lastTitleFireRef = useRef<{ nodeId: string; time: number } | null>(null);
  const titleDoubleClick = useCallback((nodeId: string, via: "dblclick" | "tap"): boolean => {
    const host = titleHostRef.current;
    if (!host.onNodeTitleDoubleClick || host.readOnly || cutToolRef.current) return false;
    const now = Date.now();
    const last = lastTitleFireRef.current;
    if (via === "dblclick" && last?.nodeId === nodeId && now - last.time < doubleTapWindowMs()) return true;
    if (host.renamingNodeId === nodeId) return false;
    lastTitleFireRef.current = { nodeId, time: now };
    host.onNodeTitleDoubleClick(nodeId);
    return true;
  }, []);
  const hasTitleRename = Boolean(onNodeTitleDoubleClick);
  // Add Pin reads the host's latest callback, so a new callback each render hands nodes no new context.
  const onAddPinRef = useRef(onAddPin);
  useLayoutEffect(() => {
    onAddPinRef.current = onAddPin;
  });
  const addPin = useCallback((nodeId: string) => onAddPinRef.current?.(nodeId), []);
  const addPinEnabled = Boolean(onAddPin) && !readOnly;

  const handleNodesChange = useCallback(
    (reported: NodeChange<CanvasNode>[]) => {
      // A drag a pinch cancelled moves nothing more: its nodes are back where they began.
      const cancelledDrag = nodeDragRef.current?.cancelled ? nodeDragRef.current.origin : null;
      const changes = cancelledDrag
        ? reported.filter((change) => change.type !== "position" || !cancelledDrag.has(change.id))
        : reported;
      if (changes.length === 0) return;
      // Snapped Nodes: a drag moves freely; its release lands on the grid.
      const released = nodeSnapGrid > 0
        ? changes.map((change) =>
            change.type === "position" && change.dragging === false && change.position
              ? { ...change, position: snapPositionToGrid(change.position, nodeSnapGrid) }
              : change)
        : changes;
      const constrained = replaceChangesAsSelection(released);
      const applied = readOnly
        ? constrained.filter(
            (change) => change.type === "select" || change.type === "dimensions",
          )
        : constrained;
      const allocated = allocateGraphDragTransaction(
        dragTransactionRef.current,
        constrained,
        () => globalThis.crypto.randomUUID(),
      );
      dragTransactionRef.current = allocated.next;
      const kind = graphChangeKindFromNodeChanges(constrained);
      const meta: GraphChangeMeta | null =
        !readOnly && shouldEmitNodeChanges(constrained, { commitPositionsOnDragEnd })
          ? {
              kind,
              ...(kind === "position" && allocated.id
                ? { transactionId: allocated.id }
                : {}),
            }
          : null;
      const slot = emissionSlot();
      setNodes((current) => {
        const next = applyNodeChanges(applied, current);
        if (meta) queueEmission(slot, next, graphStateRef.current.edges, meta);
        return next;
      });
      flushEmissions();
    },
    [commitPositionsOnDragEnd, flushEmissions, nodeSnapGrid, queueEmission, readOnly],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const effective = replaceChangesAsSelection(changes);
      // Read-only canvases still select wires, as they select nodes.
      const applied = readOnly
        ? effective.filter((change) => change.type === "select")
        : effective;
      if (applied.length === 0) return;
      const emits = !readOnly && nodeChangesMutateGraph(applied);
      const slot = emissionSlot();
      setEdges((current) => {
        const next = applyEdgeChanges(applied, current);
        if (emits) queueEmission(slot, graphStateRef.current.nodes, next);
        return next;
      });
      flushEmissions();
    },
    [flushEmissions, queueEmission, readOnly],
  );

  // Writes both sides at once, so a handler running before the next commit
  // sees this edit rather than the last rendered graph.
  const showGraph = useCallback((nextNodes: CanvasNode[], nextEdges: Edge[]) => {
    graphStateRef.current = { nodes: nextNodes, edges: nextEdges };
    setNodes(nextNodes);
    setEdges(nextEdges);
  }, []);
  const commitGraph = useCallback(
    (nextNodes: CanvasNode[], nextEdges: Edge[]) => {
      showGraph(nextNodes, nextEdges);
      emitChange(nextNodes, nextEdges);
    },
    [emitChange, showGraph],
  );

  // A data output and input `pinCompatibility` refuses but the host bridges with a converter node: the oriented
  // ends, their pins as they connect, and the host's conversion. Null for anything else, before the host is asked.
  const conversionFor = useCallback(
    (connection: Connection | Edge) => {
      if (!pinConversion || readOnly) return null;
      const current = graphStateRef.current.nodes;
      const next = orientThenNormalize(asConnection(connection), current, normalizeConnection);
      if (!next?.source || !next.target || !next.sourceHandle || !next.targetHandle) return null;
      const storedSource = pinOnNode(current, next.source, next.sourceHandle);
      const storedTarget = pinOnNode(current, next.target, next.targetHandle);
      if (!storedSource || !storedTarget) return null;
      const displayTypes = pinDisplayTypesRef.current;
      const sourcePin = overlayPin(storedSource, next.source, displayTypes);
      const targetPin = overlayPin(storedTarget, next.target, displayTypes);
      if (
        sourcePin.kind !== "data" ||
        targetPin.kind !== "data" ||
        sourcePin.direction !== "out" ||
        targetPin.direction !== "in" ||
        pinsAreCompatible(sourcePin, targetPin, pinCompatibility)
      ) {
        return null;
      }
      const disabled = (nodeId: string) => {
        const node = current.find((entry) => entry.id === nodeId);
        return node !== undefined && isDisabledNode(node);
      };
      if (disabled(next.source) || disabled(next.target)) return null;
      const ends = {
        source: next.source,
        sourceHandle: next.sourceHandle,
        target: next.target,
        targetHandle: next.targetHandle,
      };
      if (canConnect && !canConnect(ends)) return null;
      const conversion = pinConversion(sourcePin, targetPin);
      return conversion ? { ...ends, sourcePin, targetPin, conversion } : null;
    },
    [canConnect, normalizeConnection, pinCompatibility, pinConversion, readOnly],
  );

  // A data output and input `pinCompatibility` refuses that the host makes by changing a node, with no conversion
  // between them: the request the host gets. Null for anything else.
  const resolvableFor = useCallback(
    (connection: Connection | Edge): GraphConnectionRequest | null => {
      if (!canResolveConnection || !onResolveConnection || readOnly) return null;
      const current = graphStateRef.current.nodes;
      const next = orientThenNormalize(asConnection(connection), current, normalizeConnection);
      if (!next?.source || !next.target || !next.sourceHandle || !next.targetHandle) return null;
      const storedSource = pinOnNode(current, next.source, next.sourceHandle);
      const storedTarget = pinOnNode(current, next.target, next.targetHandle);
      if (!storedSource || !storedTarget) return null;
      const displayTypes = pinDisplayTypesRef.current;
      const sourcePin = overlayPin(storedSource, next.source, displayTypes);
      const targetPin = overlayPin(storedTarget, next.target, displayTypes);
      if (
        sourcePin.kind !== "data" ||
        targetPin.kind !== "data" ||
        sourcePin.direction !== "out" ||
        targetPin.direction !== "in" ||
        pinsAreCompatible(sourcePin, targetPin, pinCompatibility)
      ) {
        return null;
      }
      const disabled = (nodeId: string) => {
        const node = current.find((entry) => entry.id === nodeId);
        return node !== undefined && isDisabledNode(node);
      };
      if (disabled(next.source) || disabled(next.target)) return null;
      const ends = {
        source: next.source,
        sourceHandle: next.sourceHandle,
        target: next.target,
        targetHandle: next.targetHandle,
      };
      if (canConnect && !canConnect(ends)) return null;
      if (pinConversion?.(sourcePin, targetPin)) return null;
      const request: GraphConnectionRequest = {
        ...ends,
        sourcePin,
        targetPin,
        edge: {
          id: createEdgeId(ends.source, ends.sourceHandle, ends.target, ends.targetHandle),
          ...ends,
          ...(defaultEdgeOptions.type ? { type: defaultEdgeOptions.type } : {}),
        },
      };
      return canResolveConnection(request) ? request : null;
    },
    [
      canConnect,
      canResolveConnection,
      defaultEdgeOptions.type,
      normalizeConnection,
      onResolveConnection,
      pinCompatibility,
      pinConversion,
      readOnly,
    ],
  );

  // A pin's centre in flow coordinates: its measured handle, else the middle of its node's side.
  const pinFlowPoint = useCallback(
    (nodeId: string, pinId: string, direction: "in" | "out") => {
      const internal = storeApi.getState().nodeLookup.get(nodeId);
      const handles = direction === "out"
        ? internal?.internals.handleBounds?.source
        : internal?.internals.handleBounds?.target;
      const handle = handles?.find((entry) => entry.id === pinId);
      if (internal && handle) {
        const origin = internal.internals.positionAbsolute;
        return { x: origin.x + handle.x + handle.width / 2, y: origin.y + handle.y + handle.height / 2 };
      }
      const node = graphStateRef.current.nodes.find((entry) => entry.id === nodeId);
      if (!node) return null;
      const size = graphNodeSize(node);
      return {
        x: node.position.x + (direction === "out" ? size.width : 0),
        y: node.position.y + size.height / 2,
      };
    },
    [storeApi],
  );

  // The wiring rule every new wire follows, manual or suggested: `edges` with `edge` connected, an
  // exclusive pin's old wire replaced. Pins connect as they stand in `nodes` and the current display types.
  const connectOptions = useMemo(
    () => ({
      replaceIncoming: replaceIncomingOnConnect,
      uniqueDirectedPair: uniqueDirectedPairOnConnect,
      singleExecOutput: singleExecOutputOnConnect,
    }),
    [replaceIncomingOnConnect, singleExecOutputOnConnect, uniqueDirectedPairOnConnect],
  );
  const connectEdge = useCallback(
    (edges: Edge[], nodes: CanvasNode[], edge: Edge) =>
      edgesAfterConnect(
        edges,
        edge,
        (nodeId, pinId) => connectPinOnNode(nodes, pinDisplayTypesRef.current, nodeId, pinId),
        connectOptions,
      ),
    [connectOptions],
  );

  // Connects two pins through the host's converter node, placed by `placeConversion` (which may move the source
  // and its private feeders left to make room): one graph change, the selection unchanged. Nothing changes when either half would not connect.
  const insertConversion = useCallback(
    (found: NonNullable<ReturnType<typeof conversionFor>>) => {
      const { paletteNode, inPinId, outPinId } = found.conversion;
      const inPin = paletteNode.pins?.find((pin) => pin.id === inPinId && pin.direction === "in");
      const outPin = paletteNode.pins?.find((pin) => pin.id === outPinId && pin.direction === "out");
      if (
        !inPin ||
        !outPin ||
        !pinsAreCompatible(found.sourcePin, inPin, pinCompatibility) ||
        !pinsAreCompatible(outPin, found.targetPin, pinCompatibility)
      ) {
        return;
      }
      const from = pinFlowPoint(found.source, found.sourceHandle, "out");
      const to = pinFlowPoint(found.target, found.targetHandle, "in");
      if (!from || !to) return;
      const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
      const { position, moves } = placeConversion({
        nodes: currentNodes.map((node) => ({
          id: node.id,
          ...node.position,
          ...graphNodeSize(node),
          exec: !hasSerializedPins(node.data) || node.data.__pins.some((pin) => pin.kind === "exec"),
        })),
        edges: currentEdges,
        source: found.source,
        sourcePoint: from,
        target: found.target,
        targetPoint: to,
        converter: {
          ...estimateGraphNodeSize(paletteNode.pins, paletteNode.defaultData),
          outY: estimatedOutPinCenterY(paletteNode, outPinId),
        },
        snapGrid: nodeSnapGrid,
        view: canvasViewInFlow(wrapperRef.current, screenToFlowPosition) ?? undefined,
      });
      const converter = paletteCanvasNode(
        paletteNode,
        uniqueNodeId(`${paletteNode.id}-${Date.now()}`, new Set(currentNodes.map((node) => node.id))),
        position,
        false,
        knownTypes,
        nodeDragHandle,
      );
      const movedTo = new Map(moves.map((move) => [move.id, move.position]));
      const nextNodes = [
        ...currentNodes.map((node) => {
          const moved = movedTo.get(node.id);
          return moved ? { ...node, position: moved } : node;
        }),
        converter,
      ];
      const edgeType = defaultEdgeOptions.type ? { type: defaultEdgeOptions.type } : {};
      const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge => ({
        id: createEdgeId(source, sourceHandle, target, targetHandle),
        source,
        sourceHandle,
        target,
        targetHandle,
        ...edgeType,
      });
      const nextEdges = connectEdge(
        connectEdge(currentEdges, nextNodes, wire(found.source, found.sourceHandle, converter.id, inPinId)),
        nextNodes,
        wire(converter.id, outPinId, found.target, found.targetHandle),
      );
      commitGraph(nextNodes, nextEdges);
    },
    [
      commitGraph,
      connectEdge,
      defaultEdgeOptions.type,
      knownTypes,
      nodeDragHandle,
      nodeSnapGrid,
      pinCompatibility,
      pinFlowPoint,
      screenToFlowPosition,
    ],
  );

  // Connects an output to an input. Returns whether the new wire took the place of another on an exec output,
  // which the canvas then says in a notice.
  const addEdge = useCallback(
    (
      source: string,
      sourceHandle: string,
      target: string,
      targetHandle: string,
    ): boolean => {
      const converted = conversionFor({ source, sourceHandle, target, targetHandle });
      if (converted) {
        insertConversion(converted);
        return false;
      }
      // The host makes the wire itself, after asking if it needs to.
      const resolvable = resolvableFor({ source, sourceHandle, target, targetHandle });
      if (resolvable) {
        onResolveConnection?.(resolvable);
        return false;
      }
      const sourceNode = graphStateRef.current.nodes.find(
        (node) => node.id === source,
      );
      const targetNode = graphStateRef.current.nodes.find(
        (node) => node.id === target,
      );
      if (
        (sourceNode && isDisabledNode(sourceNode)) ||
        (targetNode && isDisabledNode(targetNode))
      ) {
        return false;
      }
      const id = createEdgeId(source, sourceHandle, target, targetHandle);
      const replacedWire =
        singleExecOutputOnConnect &&
        replacesExecOutputWire(
          graphStateRef.current.edges,
          { source, sourceHandle, target, targetHandle },
          (nodeId, pinId) =>
            connectPinOnNode(graphStateRef.current.nodes, pinDisplayTypesRef.current, nodeId, pinId),
        );
      if (replacedWire) noteReplacedWire();
      const slot = emissionSlot();
      setEdges((current) => {
        const next = connectEdge(current, graphStateRef.current.nodes, {
          id,
          source,
          target,
          sourceHandle,
          targetHandle,
          ...(defaultEdgeOptions.type
            ? { type: defaultEdgeOptions.type }
            : {}),
        });
        const unchanged =
          next.length === current.length &&
          next.every((edge, index) => {
            const prev = current[index];
            return (
              prev !== undefined &&
              edge.id === prev.id &&
              edge.source === prev.source &&
              edge.target === prev.target &&
              (edge.sourceHandle ?? "") === (prev.sourceHandle ?? "") &&
              (edge.targetHandle ?? "") === (prev.targetHandle ?? "")
            );
          });
        if (unchanged) return current;
        queueEmission(slot, graphStateRef.current.nodes, next);
        return next;
      });
      flushEmissions();
      return replacedWire;
    },
    [
      connectEdge,
      conversionFor,
      defaultEdgeOptions.type,
      flushEmissions,
      insertConversion,
      noteReplacedWire,
      onResolveConnection,
      resolvableFor,
      queueEmission,
      singleExecOutputOnConnect,
    ],
  );

  // One wire between two pins, whichever of them was named first: what a released wire and the keyboard's Connect
  // to both do. Null when the pins make no wire; else whether the wire replaced another on an exec output.
  const connectPins = useCallback(
    (connection: Connection): { replacedWire: boolean } | null => {
      const next = orientThenNormalize(connection, graphStateRef.current.nodes, normalizeConnection);
      if (!next?.source || !next.target || !next.sourceHandle || !next.targetHandle) return null;
      return { replacedWire: addEdge(next.source, next.sourceHandle, next.target, next.targetHandle) };
    },
    [addEdge, normalizeConnection],
  );

  // Whether two pins of `nodes` connect with a plain wire: the canvas's nodes, or those plus a node a value drag would place.
  const directConnectionAmong = useCallback(
    (nodes: CanvasNode[], connection: Connection | Edge) => {
      const incoming = asConnection(connection);
      const next = orientThenNormalize(
        incoming,
        nodes,
        normalizeConnection,
      );
      if (
        !next?.source ||
        !next.target ||
        !next.sourceHandle ||
        !next.targetHandle
      ) {
        return false;
      }
      const sourcePin = pinOnNode(
        nodes,
        next.source,
        next.sourceHandle,
      );
      const targetPin = pinOnNode(
        nodes,
        next.target,
        next.targetHandle,
      );
      if (!sourcePin || !targetPin) return true;
      const sourceNode = nodes.find(
        (node) => node.id === next.source,
      );
      const targetNode = nodes.find(
        (node) => node.id === next.target,
      );
      if (
        (sourceNode && isDisabledNode(sourceNode)) ||
        (targetNode && isDisabledNode(targetNode))
      ) {
        return false;
      }
      const displayTypes = pinDisplayTypesRef.current;
      if (
        !pinsAreCompatible(
          overlayPin(sourcePin, next.source, displayTypes),
          overlayPin(targetPin, next.target, displayTypes),
          pinCompatibility,
        )
      ) {
        return false;
      }
      if (!canConnect) return true;
      return canConnect({
        source: next.source,
        target: next.target,
        sourceHandle: next.sourceHandle,
        targetHandle: next.targetHandle,
      });
    },
    [canConnect, normalizeConnection, pinCompatibility],
  );
  // Whether two pins connect with a plain wire. Node Connection Assistant uses only this: it never converts.
  const isDirectConnection = useCallback(
    (connection: Connection | Edge) => directConnectionAmong(graphStateRef.current.nodes, connection),
    [directConnectionAmong],
  );

  // A value dragged in from outside the canvas (a Class variable's Get): the input a release would wire it to, its
  // preview wire and the highlighted input, then the placed node. The pins and the snap radius are a dragged wire's.
  const valueDropPreview = useMemo(() => createValueDropPreviewStore(), []);
  const valueDropHighlightRef = useRef<Element | null>(null);
  const pendingValueDropRef = useRef<{
    nodeId: string;
    pinId: string;
    to: { x: number; y: number };
    frames: number;
    handle: number;
  } | null>(null);
  const clearValueDropPreview = useCallback(() => {
    valueDropPreview.set(null);
    valueDropHighlightRef.current?.removeAttribute(VALUE_DROP_TARGET_ATTRIBUTE);
    valueDropHighlightRef.current = null;
  }, [valueDropPreview]);
  const valueDropTargetAt = useCallback(
    (clientX: number, clientY: number, pin: SerializedPin): GraphValueDropTarget | null => {
      const root = wrapperRef.current;
      if (!root || readOnly) return null;
      const bounds = root.getBoundingClientRect();
      if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return null;
      const nodes = graphStateRef.current.nodes;
      const withDragged: CanvasNode[] = [
        ...nodes,
        { id: VALUE_DRAG_NODE_ID, position: { x: 0, y: 0 }, data: { __pins: [pin] } },
      ];
      return nearestValueDropTarget({
        pointer: { x: clientX, y: clientY },
        zoom: storeApi.getState().transform[2],
        source: pin,
        nodes,
        displayType: displayTypeLookup(pinDisplayTypesRef.current),
        rule: pinCompatibility,
        accepts: (target) =>
          directConnectionAmong(withDragged, {
            source: VALUE_DRAG_NODE_ID,
            sourceHandle: pin.id,
            target: target.nodeId,
            targetHandle: target.pinId,
          }),
        locate: (refs) => screenPinsForSafeRefs(root, refs),
        readOnly,
      });
    },
    [directConnectionAmong, pinCompatibility, readOnly, storeApi],
  );
  const moveValueDrag = useCallback(
    (clientX: number, clientY: number, pin: SerializedPin): GraphValueDropTarget | null => {
      const target = valueDropTargetAt(clientX, clientY, pin);
      const to = target ? pinFlowPoint(target.nodeId, target.pinId, "in") : null;
      if (!target || !to) {
        clearValueDropPreview();
        return null;
      }
      valueDropPreview.set({
        from: screenToFlowPosition({ x: clientX, y: clientY }),
        to,
        style: edgeStyleForPin(pin.type),
      });
      // The input shows the highlight a pin under the pointer shows: its row, else its handle.
      const handle = [...(wrapperRef.current?.querySelectorAll(".react-flow__handle") ?? [])].find(
        (entry) => entry.getAttribute("data-nodeid") === target.nodeId && entry.getAttribute("data-handleid") === target.pinId,
      );
      const cell = handle?.closest("[data-pin-cell]") ?? handle ?? null;
      if (cell !== valueDropHighlightRef.current) {
        valueDropHighlightRef.current?.removeAttribute(VALUE_DROP_TARGET_ATTRIBUTE);
        cell?.setAttribute(VALUE_DROP_TARGET_ATTRIBUTE, "");
        valueDropHighlightRef.current = cell;
      }
      return target;
    },
    [clearValueDropPreview, pinFlowPoint, screenToFlowPosition, valueDropPreview, valueDropTargetAt],
  );
  /** Nodes whose size and pins React Flow measures again once the commit that asks for it has rendered. */
  const [measureRequest, setMeasureRequest] = useState<{ ids: readonly string[] } | null>(null);
  // The placed node is committed once it has been measured, its output then level with the input it feeds and a
  // gap left of it, nudged up or down clear of other nodes: one graph change with its wire. Both are first drawn by
  // that commit, so no frame shows them where the node was only estimated to go.
  const settleValueDrop = useCallback(() => {
    const pending = pendingValueDropRef.current;
    if (!pending) return;
    const internal = storeApi.getState().nodeLookup.get(pending.nodeId);
    const measured = internal?.internals.handleBounds?.source?.some((handle) => handle.id === pending.pinId);
    if (!measured && pending.frames < VALUE_DROP_MEASURE_FRAMES) {
      pending.frames += 1;
      pending.handle = requestAnimationFrame(settleValueDrop);
      return;
    }
    pendingValueDropRef.current = null;
    const { nodes: current, edges: currentEdges } = graphStateRef.current;
    const placed = current.find((node) => node.id === pending.nodeId);
    const out = placed ? pinFlowPoint(pending.nodeId, pending.pinId, "out") : null;
    if (!placed || !out) return;
    const position = freeColumnPosition(
      {
        x: placed.position.x + pending.to.x - VALUE_DROP_GAP - out.x,
        y: placed.position.y + pending.to.y - out.y,
      },
      // Its own measured size: the canvas's copy of the node may not hold it yet.
      internal?.measured?.width && internal.measured.height
        ? { width: internal.measured.width, height: internal.measured.height }
        : graphNodeSize(placed),
      current.filter((node) => node.id !== pending.nodeId),
    );
    commitGraph(
      current.map((node) => (node.id === pending.nodeId ? { ...revealed(node), position } : node)),
      currentEdges.map(revealed),
    );
    // The committed copy may not hold a measurement made meanwhile. React Flow then forgets where the node's pins are,
    // and draws the node without its wire until it measures the node again.
    setMeasureRequest({ ids: [pending.nodeId] });
  }, [commitGraph, pinFlowPoint, storeApi]);
  useEffect(() => () => {
    const pending = pendingValueDropRef.current;
    if (pending) cancelAnimationFrame(pending.handle);
  }, []);
  const dropValueNode = useCallback(
    (clientX: number, clientY: number, dropped: GraphDocument["nodes"][number], pinId: string): boolean => {
      clearValueDropPreview();
      const pins = hasSerializedPins(dropped.data) ? dropped.data.__pins : [];
      const pin = pins.find((entry) => entry.id === pinId && entry.direction === "out");
      const target = pin ? valueDropTargetAt(clientX, clientY, pin) : null;
      const to = target ? pinFlowPoint(target.nodeId, target.pinId, "in") : null;
      if (!pin || !target || !to || pendingValueDropRef.current) return false;
      const { nodes: current, edges: currentEdges } = graphStateRef.current;
      const nodeId = uniqueNodeId(dropped.id, new Set(current.map((node) => node.id)));
      const [canvasNode] = toCanvasNodes([{ ...dropped, id: nodeId }], knownTypes, nodeDragHandle);
      if (!canvasNode) return false;
      // Where it goes before it is measured: an unmeasured node's right edge and middle hold its output.
      const size = estimateGraphNodeSize(pins, dropped.data);
      const placed: CanvasNode = {
        ...canvasNode,
        position: { x: to.x - VALUE_DROP_GAP - size.width, y: to.y - size.height / 2 },
        selected: true,
        style: UNSETTLED_NODE_STYLE,
      };
      const nextNodes = [
        ...current.map((node) => (node.selected ? { ...node, selected: false } : node)),
        placed,
      ];
      const nextEdges = connectEdge(withoutEdgeSelection(currentEdges), nextNodes, {
        id: createEdgeId(nodeId, pinId, target.nodeId, target.pinId),
        source: nodeId,
        sourceHandle: pinId,
        target: target.nodeId,
        targetHandle: target.pinId,
        ...(defaultEdgeOptions.type ? { type: defaultEdgeOptions.type } : {}),
        hidden: true,
      });
      graphStateRef.current = { nodes: nextNodes, edges: nextEdges };
      setNodes(nextNodes);
      setEdges(nextEdges);
      pendingValueDropRef.current = {
        nodeId,
        pinId,
        to,
        frames: 0,
        handle: requestAnimationFrame(settleValueDrop),
      };
      return true;
    },
    [
      clearValueDropPreview,
      connectEdge,
      defaultEdgeOptions.type,
      knownTypes,
      nodeDragHandle,
      pinFlowPoint,
      settleValueDrop,
      valueDropTargetAt,
    ],
  );
  const valueDragRef = useRef({ move: moveValueDrag, drop: dropValueNode, end: clearValueDropPreview });
  useLayoutEffect(() => {
    valueDragRef.current = { move: moveValueDrag, drop: dropValueNode, end: clearValueDropPreview };
  });

  // A dragged or tapped connection: a plain wire, one the host bridges with a converter node, or one it makes by
  // changing a node.
  const isValidConnection = useCallback(
    (connection: Connection | Edge) =>
      isDirectConnection(connection) || conversionFor(connection) !== null || resolvableFor(connection) !== null,
    [conversionFor, isDirectConnection, resolvableFor],
  );

  // The conversion label for a wire dragged from one pin over another (either may be the output), or null.
  const pinConversionLabel = useCallback(
    (
      from: { nodeId: string; pinId: string },
      to: { nodeId: string; pinId: string },
    ): string | null =>
      conversionFor({
        source: from.nodeId,
        sourceHandle: from.pinId,
        target: to.nodeId,
        targetHandle: to.pinId,
      })?.conversion.label ?? null,
    [conversionFor],
  );

  // Read while a dragged wire hovers a pin XYFlow reports as invalid; it names
  // the reason `isValidConnection` refused. Null when the wire is acceptable.
  const connectionRefusal = useCallback(
    (
      from: { nodeId: string; pinId: string },
      to: { nodeId: string; pinId: string },
    ): string | null => {
      const { nodes: current } = graphStateRef.current;
      const fromPin = pinOnNode(current, from.nodeId, from.pinId);
      const toPin = pinOnNode(current, to.nodeId, to.pinId);
      if (!fromPin || !toPin) return null;
      if (
        isValidConnection({
          source: from.nodeId,
          sourceHandle: from.pinId,
          target: to.nodeId,
          targetHandle: to.pinId,
        })
      ) {
        return null;
      }
      const disabled = (nodeId: string) => {
        const node = current.find((entry) => entry.id === nodeId);
        return node !== undefined && isDisabledNode(node);
      };
      if (disabled(from.nodeId) || disabled(to.nodeId)) {
        return "Disabled nodes don't connect";
      }
      const displayTypes = pinDisplayTypesRef.current;
      return (
        pinRefusalReason(
          overlayPin(fromPin, from.nodeId, displayTypes),
          overlayPin(toPin, to.nodeId, displayTypes),
          pinCompatibility,
          pinTypeNames,
        ) ?? "These pins can't connect"
      );
    },
    [isValidConnection, pinCompatibility, pinTypeNames],
  );

  const collectProximityConnections = useCallback(
    (dragged: CanvasNode[]): ProximityPlan => {
      if (readOnly || !nodesDraggable || !proximityDragRef.current || !interactions.assistantEnabled) return NO_PROXIMITY;
      const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
      const moving = new Map(dragged.map((node) => [node.id, node]));
      const pins: ProximityPin[] = [];
      const store = storeApi.getState();
      // The setting is the on-screen distance at the default zoom; it scales with zoom like the other connection distances.
      const zoom = store.transform[2];
      const maxDistance = (interactions.assistantDistance * graphDistanceScale(zoom)) / zoom;
      const enabledNodes = currentNodes.filter((node) => !isDisabledNode(node));
      const pinFor = (nodeId: string, pinId: string) =>
        connectPinOnNode(currentNodes, pinDisplayTypesRef.current, nodeId, pinId);
      let insertInput: ProximityPin | undefined;
      let insertOutput: ProximityPin | undefined;
      for (const node of enabledNodes) {
        const draggedNode = moving.get(node.id);
        const internal = draggedNode && store.nodeLookup.get(node.id);
        if (!internal) continue;
        const nodePins = proximityPinsOf(node, internal.internals.handleBounds, draggedNode.position);
        for (const pin of nodePins) pins.push(pin);
        // One dragged node can drop onto an execution wire through its first exec input and output.
        if (moving.size === 1 && hasSerializedPins(node.data)) {
          for (const pin of node.data.__pins) {
            if ((pin.direction === "in" ? insertInput : insertOutput) || pinFor(node.id, pin.id)?.kind !== "exec") continue;
            const found = nodePins.find((entry) => entry.pinId === pin.id && entry.direction === pin.direction);
            if (pin.direction === "in") insertInput = found;
            else insertOutput = found;
          }
        }
      }
      const reach = pinBox(pins);
      const insertable = insertInput !== undefined && insertOutput !== undefined;
      const stationaryById = new Map<string, ProximityPin[]>();
      for (const node of enabledNodes) {
        if (moving.has(node.id)) continue;
        const internal = store.nodeLookup.get(node.id);
        if (!internal || !reach) continue;
        const stationary = stationaryProximityPins(node, internal.internals.handleBounds);
        if (insertable) stationaryById.set(node.id, stationary.pins);
        if (!pinBoxWithinReach(stationary.box, reach, maxDistance)) continue;
        for (const pin of stationary.pins) pins.push(pin);
      }
      const pinKeyOf = (nodeId: string, pinId: string) => `${nodeId}\0${pinId}`;
      const pinAt = new Map<string, ProximityPin>();
      for (const pin of pins) pinAt.set(`${pinKeyOf(pin.nodeId, pin.pinId)}\0${pin.direction}`, pin);
      const pinPosition = (nodeId: string, pinId: string, direction: "in" | "out") =>
        pinAt.get(`${pinKeyOf(nodeId, pinId)}\0${direction}`);
      // A pair a shake broke is offered again once its pins have been out of range.
      const shakenPairs = shakenPairsRef.current;
      for (const [id, pair] of shakenPairs) {
        const source = pinPosition(pair.source, pair.sourceHandle, "out");
        const target = pinPosition(pair.target, pair.targetHandle, "in");
        if (!source || !target || Math.hypot(target.x - source.x, target.y - source.y) > maxDistance) {
          shakenPairs.delete(id);
        }
      }
      // A state machine moves its one wire per node pair instead of adding another.
      const pairLinked = (connection: OrientedConnection) =>
        uniqueDirectedPairOnConnect &&
        currentEdges.some((edge) => edge.source === connection.source && edge.target === connection.target);
      const suggestOptions = {
        edges: currentEdges,
        movingNodeIds: new Set(moving.keys()),
        maxDistance,
        resolveConnection: (connection: OrientedConnection) =>
          finalizeOrientedConnection(
            connection,
            (nodeId, pinId) =>
              pinOnNode(graphStateRef.current.nodes, nodeId, pinId),
            normalizeConnection
              ? (oriented) => {
                  const normalized = normalizeConnection(oriented);
                  return normalized?.sourceHandle && normalized.targetHandle
                    ? {
                        ...normalized,
                        sourceHandle: normalized.sourceHandle,
                        targetHandle: normalized.targetHandle,
                      }
                    : null;
                }
              : undefined,
          ),
        isValidConnection: (connection: OrientedConnection) =>
          !shakenPairs.has(createEdgeId(connection.source, connection.sourceHandle, connection.target, connection.targetHandle)) &&
          !pairLinked(connection) &&
          isDirectConnection(connection),
        // The manual wiring rule: a pin that takes one wire swaps it.
        replacesEnds: (connection: OrientedConnection) => connectReplacesEnds(connection, pinFor, connectOptions),
      };
      let suggestions = findProximityConnections({ ...suggestOptions, pins });

      let insertion: WireInsertion | null = null;
      const wires = new Map<string, InsertionWire>();
      if (insertInput && insertOutput) {
        for (const edge of execWiresOf(currentEdges, currentNodes, pinDisplayTypesRef.current, defaultEdgeOptions.type)) {
          if (moving.has(edge.source) || moving.has(edge.target)) continue;
          const source = stationaryById.get(edge.source)?.find((pin) => pin.pinId === edge.sourceHandle && pin.direction === "out");
          const target = stationaryById.get(edge.target)?.find((pin) => pin.pinId === edge.targetHandle && pin.direction === "in");
          if (source && target) wires.set(edge.id, { id: edge.id, source, target });
        }
        insertion = findWireInsertion({
          input: insertInput,
          output: insertOutput,
          wires: wires.values(),
          maxDistance,
          isValidInsertion: (incoming, outgoing) =>
            [incoming, outgoing].every((half) => !pairLinked(half) && isDirectConnection(half)),
        });
      }
      if (insertion) {
        // The insertion holds the node's exec pins and the wire's ends; a nearer suggestion on one of them wins.
        const held = new Set([
          pinKeyOf(insertion.incoming.source, insertion.incoming.sourceHandle),
          pinKeyOf(insertion.incoming.target, insertion.incoming.targetHandle),
          pinKeyOf(insertion.outgoing.source, insertion.outgoing.sourceHandle),
          pinKeyOf(insertion.outgoing.target, insertion.outgoing.targetHandle),
        ]);
        const touchesHeld = ({ connection }: { connection: OrientedConnection }) =>
          held.has(pinKeyOf(connection.source, connection.sourceHandle)) ||
          held.has(pinKeyOf(connection.target, connection.targetHandle));
        const conflicting = suggestions.filter(touchesHeld);
        if (conflicting.some((suggestion) => suggestion.distance < insertion!.distance)) insertion = null;
        else if (conflicting.length > 0) {
          suggestions = findProximityConnections({
            ...suggestOptions,
            pins: pins.filter((pin) => !held.has(pinKeyOf(pin.nodeId, pin.pinId))),
          });
        }
      }

      // Resolve the whole proposed batch on the edges as they will be, replaced wires removed, so
      // two pins in one wildcard group cannot preview mutually incompatible types.
      const edgeOf = (connection: OrientedConnection): Edge => ({
        ...connection,
        id: createEdgeId(connection.source, connection.sourceHandle, connection.target, connection.targetHandle),
        ...(defaultEdgeOptions.type ? { type: defaultEdgeOptions.type } : {}),
      });
      const savedDisplayTypes = pinDisplayTypesRef.current;
      let proposedEdges = currentEdges;
      // Wildcards are resolved again only after the proposed edges change.
      let resolvedEdges: Edge[] | null = null;
      // A drag proposes the same wires frame after frame: their resolution is kept while the pins and the graph's
      // own wires stay the same (positions do not matter), instead of resolving the whole graph on every move.
      const pinNodesNow = selectPinDisplayNodes(currentNodes);
      let proposals = proposalTypesRef.current;
      if (proposals.pinNodes !== pinNodesNow || proposals.edges !== currentEdges) {
        proposals = { pinNodes: pinNodesNow, edges: currentEdges, types: new Map() };
        proposalTypesRef.current = proposals;
      }
      const resolveProposed = () => {
        if (resolvedEdges === proposedEdges) return;
        const rendered = pinDisplaySourceRef.current;
        if (rendered.nodes === currentNodes && rendered.edges === proposedEdges) {
          pinDisplayTypesRef.current = rendered.types;
        } else {
          const key = proposedEdges.map((edge) => edge.id).join("\n");
          let types = proposals.types.get(key);
          if (!types) {
            types = displayPinTypesForGraph(currentNodes, proposedEdges);
            if (proposals.types.size >= 16) proposals.types.clear();
            proposals.types.set(key, types);
          }
          pinDisplayTypesRef.current = types;
        }
        resolvedEdges = proposedEdges;
      };
      const accepted: OrientedConnection[] = [];
      try {
        if (insertion) {
          const { edgeId, incoming, outgoing } = insertion;
          proposedEdges = currentEdges.filter((edge) => edge.id !== edgeId);
          resolveProposed();
          if (isDirectConnection(incoming) && isDirectConnection(outgoing)) {
            proposedEdges = connectEdge(connectEdge(proposedEdges, currentNodes, edgeOf(incoming)), currentNodes, edgeOf(outgoing));
          } else {
            insertion = null;
            proposedEdges = currentEdges;
          }
        }
        for (const { connection } of suggestions) {
          resolveProposed();
          if (!isDirectConnection(connection)) continue;
          proposedEdges = connectEdge(proposedEdges, currentNodes, edgeOf(connection));
          accepted.push(connection);
        }
      } finally {
        pinDisplayTypesRef.current = savedDisplayTypes;
      }
      if (!insertion && accepted.length === 0) return NO_PROXIMITY;
      const kept = new Set(proposedEdges.map((edge) => edge.id));
      const replaced = currentEdges.filter((edge) => !kept.has(edge.id)).map((edge) => edge.id).sort();
      const paths = accepted.map((connection) => ({
        connection,
        path: ghostWirePath(
          pinPosition(connection.source, connection.sourceHandle, "out")!,
          pinPosition(connection.target, connection.targetHandle, "in")!,
        ),
      }));
      if (insertion) {
        const wire = wires.get(insertion.edgeId)!;
        paths.push(
          { connection: insertion.incoming, path: ghostWirePath(wire.source, insertInput!) },
          { connection: insertion.outgoing, path: ghostWirePath(insertOutput!, wire.target) },
        );
      }
      return { paths, replaced, insertion, connections: accepted };
    },
    [
      connectEdge,
      connectOptions,
      defaultEdgeOptions.type,
      isDirectConnection,
      interactions,
      nodesDraggable,
      normalizeConnection,
      readOnly,
      selectPinDisplayNodes,
      storeApi,
      uniqueDirectedPairOnConnect,
    ],
  );

  const proximityReplacedRef = useRef<readonly string[]>(NO_PROXIMITY.replaced);
  // Shows a plan's ghost wires and dims the wires it replaces; a tick with the same plan renders nothing.
  const showProximity = useCallback((plan: ProximityPlan) => {
    proximityInsertionRef.current = plan.insertion;
    if (!sameProximityPaths(proximityPathsRef.current, plan.paths)) {
      proximityPathsRef.current = plan.paths;
      setProximityPaths(plan.paths);
    }
    const current = proximityReplacedRef.current;
    if (current.length !== plan.replaced.length || current.some((id, index) => id !== plan.replaced[index])) {
      proximityReplacedRef.current = plan.replaced;
      setProximityReplaced(plan.replaced);
    }
  }, []);

  const cancelProximityConnections = useCallback(() => {
    proximityDragRef.current = false;
    shakenPairsRef.current.clear();
    showProximity(NO_PROXIMITY);
  }, [showProximity]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelProximityConnections();
    };
    const onVisibilityChange = () => {
      if (document.hidden) cancelProximityConnections();
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length > 1) cancelProximityConnections();
    };
    window.addEventListener("blur", cancelProximityConnections);
    document.addEventListener(
      "pointercancel",
      cancelProximityConnections,
      true,
    );
    document.addEventListener("touchcancel", cancelProximityConnections, true);
    document.addEventListener("touchstart", onTouchStart, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", cancelProximityConnections);
      document.removeEventListener(
        "pointercancel",
        cancelProximityConnections,
        true,
      );
      document.removeEventListener(
        "touchcancel",
        cancelProximityConnections,
        true,
      );
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [cancelProximityConnections]);

  /** Puts back the wires a shake broke in a drag that ends without saving. */
  const restoreShakenWires = useCallback(() => {
    const before = edgesBeforeShakeRef.current;
    if (!before) return;
    edgesBeforeShakeRef.current = null;
    graphStateRef.current = { ...graphStateRef.current, edges: before };
    setEdges(before);
  }, []);

  // Locking the canvas drops proximity suggestions: state while rendering,
  // drag bookkeeping once committed.
  const proximityLocked = readOnly || !nodesDraggable;
  if (proximityLocked && proximityPaths.length > 0) setProximityPaths([]);
  if (proximityLocked && proximityReplaced.length > 0) setProximityReplaced(NO_PROXIMITY.replaced);
  useEffect(() => {
    if (!proximityLocked) return;
    proximityDragRef.current = false;
    shakenPairsRef.current.clear();
    proximityPathsRef.current = [];
    proximityReplacedRef.current = NO_PROXIMITY.replaced;
    proximityInsertionRef.current = null;
    restoreShakenWires();
  }, [proximityLocked, restoreShakenWires]);

  const handleNodeDrag: OnNodeDrag<CanvasNode> = useCallback(
    (_event, node, dragged) => {
      const moving = dragged.length ? dragged : [node];
      const zoom = storeApi.getState().transform[2];
      const now = performance.now();
      if (
        interactions.shakeEnabled && !readOnly && nodesDraggable &&
        proximityDragRef.current &&
        shakeTracker.current.move(node.position.x * zoom, node.position.y * zoom, now)
      ) {
        // Disconnect as soon as the gesture crosses the threshold. Assistance carries on, but not
        // for the pairs just broken until they have been apart, and the next shake counts afresh.
        shakeTracker.current.reset(node.position.x * zoom, node.position.y * zoom, now);
        const ids = new Set(moving.map((entry) => entry.id));
        const nextEdges = graphStateRef.current.edges.filter(
          (edge) => !ids.has(edge.source) && !ids.has(edge.target),
        );
        if (nextEdges.length !== graphStateRef.current.edges.length) {
          for (const edge of graphStateRef.current.edges) {
            if (!ids.has(edge.source) && !ids.has(edge.target)) continue;
            const pair = { source: edge.source, sourceHandle: edge.sourceHandle ?? "", target: edge.target, targetHandle: edge.targetHandle ?? "" };
            shakenPairsRef.current.set(createEdgeId(pair.source, pair.sourceHandle, pair.target, pair.targetHandle), pair);
          }
          const positions = new Map(moving.map((entry) => [entry.id, entry.position]));
          const nextNodes = graphStateRef.current.nodes.map((entry) =>
            positions.has(entry.id) ? { ...entry, position: positions.get(entry.id)! } : entry,
          );
          // Shown now and saved once by the release, so one Undo takes back the whole gesture.
          edgesBeforeShakeRef.current ??= graphStateRef.current.edges;
          showGraph(nextNodes, nextEdges);
        }
      }
      showProximity(collectProximityConnections(moving));
    },
    [collectProximityConnections, interactions.shakeEnabled, nodesDraggable, readOnly, showGraph, showProximity, storeApi],
  );

  const handleNodeDragStop: OnNodeDrag<CanvasNode> = useCallback(
    (_event, node, dragged) => {
      const drag = nodeDragRef.current;
      nodeDragRef.current = null;
      const broke = edgesBeforeShakeRef.current !== null;
      edgesBeforeShakeRef.current = null;
      if (drag?.cancelled) {
        storeApi.setState({ autoPanOnNodeDrag: drag.autoPan });
        return;
      }
      // XYFlow reports where the drag left the nodes; with Snapped Nodes they land on the grid.
      const moving = (dragged.length ? dragged : [node]).map((entry) =>
        nodeSnapGrid > 0 ? { ...entry, position: snapPositionToGrid(entry.position, nodeSnapGrid) } : entry,
      );
      // The release saves the wires a shake broke, also one after which a key press ended the suggestions.
      const shook = broke && !readOnly;
      const idOf = (connection: OrientedConnection) =>
        createEdgeId(connection.source, connection.sourceHandle, connection.target, connection.targetHandle);
      const previewed = new Set(proximityPathsRef.current.map(({ connection }) => idOf(connection)));
      const previewedInsertion = proximityInsertionRef.current;
      const plan = collectProximityConnections(moving);
      cancelProximityConnections();
      // Only what the last preview showed connects.
      const insertion =
        plan.insertion &&
        previewedInsertion?.edgeId === plan.insertion.edgeId &&
        previewed.has(idOf(plan.insertion.incoming)) &&
        previewed.has(idOf(plan.insertion.outgoing))
          ? plan.insertion
          : null;
      const candidates = plan.connections.filter((connection) => previewed.has(idOf(connection)));
      const positions = new Map(moving.map((entry) => [entry.id, entry.position]));
      const nextNodes = graphStateRef.current.nodes.map((entry) =>
        positions.has(entry.id) ? { ...entry, position: positions.get(entry.id)! } : entry,
      );
      if (!candidates.length && !insertion) {
        if (shook) commitGraph(nextNodes, graphStateRef.current.edges);
        return;
      }
      const previousEdges = graphStateRef.current.edges;
      let nextEdges = previousEdges;
      let resolvedEdges: Edge[] | null = null;
      // Each wire connects by the manual rule on the edges before it, in suggestion order.
      const connect = (connection: OrientedConnection): { replacedExecWire: boolean } | null => {
        // Earlier wires may resolve wildcard groups for later suggestions.
        if (resolvedEdges !== nextEdges) {
          pinDisplayTypesRef.current = displayPinTypesForGraph(nextNodes, nextEdges);
          resolvedEdges = nextEdges;
        }
        if (!isDirectConnection(connection)) return null;
        if (
          uniqueDirectedPairOnConnect &&
          nextEdges.some((edge) => edge.source === connection.source && edge.target === connection.target)
        ) {
          return null;
        }
        const replacedExecWire =
          singleExecOutputOnConnect === true &&
          replacesExecOutputWire(nextEdges, connection, (nodeId, pinId) =>
            connectPinOnNode(nextNodes, pinDisplayTypesRef.current, nodeId, pinId),
          );
        nextEdges = connectEdge(nextEdges, nextNodes, {
          ...connection,
          id: idOf(connection),
          ...(defaultEdgeOptions.type ? { type: defaultEdgeOptions.type } : {}),
        });
        return { replacedExecWire };
      };
      let replacedExecWire = false;
      if (insertion) {
        nextEdges = previousEdges.filter((edge) => edge.id !== insertion.edgeId);
        const incoming = nextEdges.length < previousEdges.length ? connect(insertion.incoming) : null;
        const outgoing = incoming && connect(insertion.outgoing);
        if (incoming && outgoing) replacedExecWire = outgoing.replacedExecWire;
        else nextEdges = previousEdges;
      }
      for (const connection of candidates) {
        if (connect(connection)?.replacedExecWire) replacedExecWire = true;
      }
      if (nextEdges === previousEdges && !shook) return;
      if (replacedExecWire) noteReplacedWire();
      commitGraph(nextNodes, nextEdges);
    },
    [
      cancelProximityConnections,
      collectProximityConnections,
      commitGraph,
      connectEdge,
      defaultEdgeOptions.type,
      interactions.shakeEnabled,
      nodeSnapGrid,
      nodesDraggable,
      noteReplacedWire,
      readOnly,
      isDirectConnection,
      singleExecOutputOnConnect,
      storeApi,
      uniqueDirectedPairOnConnect,
    ],
  );

  /** The wire `connectDraggedToNode` builds from one node's handle onto another node, or null for none. */
  const hostConnection = useCallback(
    (fromNodeId: string, fromHandleId: string, toNodeId: string, toHandleId: string | null, released: { x: number; y: number } | null) => {
      const lookup = storeApi.getState().nodeLookup;
      const rectOf = (nodeId: string): GraphNodeRect | null => {
        const internal = lookup.get(nodeId);
        const width = internal?.measured.width;
        const height = internal?.measured.height;
        if (!internal || width === undefined || height === undefined) return null;
        return { ...internal.internals.positionAbsolute, width, height };
      };
      const next = connectDraggedToNode?.({
        fromNodeId,
        fromHandleId,
        toNodeId,
        toHandleId,
        point: released ? screenToFlowPosition(released) : null,
        fromRect: rectOf(fromNodeId),
        toRect: rectOf(toNodeId),
      });
      const { source, target, sourceHandle, targetHandle } = next ?? {};
      if (!source || !target || !sourceHandle || !targetHandle) return null;
      const built = { source, target, sourceHandle, targetHandle };
      return isValidConnection(built) ? built : null;
    },
    [connectDraggedToNode, isValidConnection, screenToFlowPosition, storeApi],
  );

  const onPinTap = useCallback(
    (nodeId: string, pinId: string, direction: "in" | "out") => {
      if (readOnly) {
        onPinSelect?.(nodeId, pinId);
        return;
      }
      if (!tapToConnect) return;
      const tapped = graphStateRef.current.nodes.find((node) => node.id === nodeId);
      if (tapped && isDisabledNode(tapped)) return;
      const choose = (next: typeof pendingPinRef.current) => {
        pendingPinRef.current = next;
        setPendingPin(next);
      };
      const activePin = pendingPinRef.current;
      // Either side starts a connection. Tapping the chosen pin again cancels
      // it; another pin on the same side (of the same node, where the host builds the wire) replaces it.
      const sameSide = connectDraggedToNode ? activePin?.nodeId === nodeId : activePin?.direction === direction;
      if (!activePin || sameSide) {
        choose(
          activePin?.nodeId === nodeId && activePin.pinId === pinId
            ? null
            : { nodeId, pinId, direction },
        );
        return;
      }

      // The host builds the wire from the node chosen first, as it does for a drag.
      if (connectDraggedToNode) {
        const built = hostConnection(activePin.nodeId, activePin.pinId, nodeId, pinId, null);
        if (!built) return;
        addEdge(built.source, built.sourceHandle, built.target, built.targetHandle);
        choose(null);
        return;
      }

      const tappedPin = { nodeId, pinId };
      const from = direction === "out" ? tappedPin : activePin;
      const to = direction === "out" ? activePin : tappedPin;
      const sourcePin = pinOnNode(graphStateRef.current.nodes, from.nodeId, from.pinId);
      const targetPin = pinOnNode(graphStateRef.current.nodes, to.nodeId, to.pinId);
      if (from.nodeId === to.nodeId && (sourcePin?.kind !== "exec" || targetPin?.kind !== "exec")) {
        choose(null);
        return;
      }

      const incoming = {
        source: from.nodeId,
        target: to.nodeId,
        sourceHandle: from.pinId,
        targetHandle: to.pinId,
      };
      if (!isValidConnection(incoming)) return;

      addEdge(from.nodeId, from.pinId, to.nodeId, to.pinId);
      choose(null);
    },
    [addEdge, connectDraggedToNode, hostConnection, isValidConnection, onPinSelect, readOnly, tapToConnect],
  );

  // Turning the setting off drops a pin chosen while it was on.
  useEffect(() => {
    if (tapToConnect || !pendingPinRef.current) return;
    pendingPinRef.current = null;
    setPendingPin(null);
  }, [tapToConnect]);

  const dropChosenPin = useCallback(() => {
    if (!pendingPinRef.current) return;
    pendingPinRef.current = null;
    setPendingPin(null);
  }, []);

  // ReactFlow copies each handler prop into its store when it changes, and every store update runs the selectors of
  // every mounted node, pin and wire: handlers that stay the same across renders spare that on each canvas render.
  const handleNodeDragStart: OnNodeDrag<CanvasNode> = useCallback((_event, node, dragged) => {
    nodeDragRef.current = {
      origin: new Map((dragged.length ? dragged : [node]).map((entry) => [entry.id, { ...entry.position }])),
      cancelled: false,
      autoPan: true,
    };
    dropChosenPin();
    proximityDragRef.current = !readOnly && nodesDraggable;
    edgesBeforeShakeRef.current = null;
    shakenPairsRef.current.clear();
    const zoom = storeApi.getState().transform[2];
    shakeTracker.current.reset(node.position.x * zoom, node.position.y * zoom, performance.now());
  }, [dropChosenPin, nodesDraggable, readOnly, storeApi]);
  const onSessionViewportChangeRef = useRef(onSessionViewportChange);
  useLayoutEffect(() => {
    onSessionViewportChangeRef.current = onSessionViewportChange;
  });
  // True from the start of a pan or zoom the user makes (drag, wheel, pinch) to its end: meanwhile the cull keeps the
  // nodes it mounted much farther out (`GRAPH_VIRTUALIZE_GESTURE_KEEP_PX`), so moving back and forth mounts nothing
  // again, and unmounts the rest once, when the gesture ends. A programmatic move (fit, frame a node) has no event.
  const [viewportGesture, setViewportGesture] = useState(false);
  const [gestureBoxes] = useState(createGestureBoxesFlag);
  const gestureStartZoomRef = useRef<number | null>(null);
  const handleMoveStart = useCallback((event: unknown, viewport: { x: number; y: number; zoom: number }) => {
    if (!event) return;
    gestureStartZoomRef.current = viewport.zoom;
    setViewportGesture(true);
  }, []);
  const handleMoveEnd = useCallback((event: unknown, viewport: { x: number; y: number; zoom: number }) => {
    // A programmatic move inside a gesture also ends (without an event); only the gesture's own end settles.
    if (event) {
      gestureStartZoomRef.current = null;
      setViewportGesture(false);
    }
    onSessionViewportChangeRef.current?.(viewport);
  }, []);

  // Doing anything else drops the chosen pin: a tap on a node, a wire, a control or the toolbar (the empty
  // canvas is `handlePaneClick`'s), a context menu or Escape. Panning and zooming keep it, so a far pin can
  // still be reached, as does a tap on another pin, which `onPinTap` handles.
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root) return;
    let press: { pointerId: number; x: number; y: number } | null = null;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      press = event.isPrimary !== false && pendingPinRef.current && target && !handlesOwnTap(target)
        ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
        : null;
    };
    const onPointerUp = (event: PointerEvent) => {
      const start = press;
      press = null;
      // A pinch keeps the chosen pin, even when one finger stayed still.
      if (!start || start.pointerId !== event.pointerId || touchPinchRef.current) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= CHOSEN_PIN_TAP_SLOP_PX) dropChosenPin();
    };
    const onPointerCancel = () => { press = null; };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dropChosenPin();
    };
    root.addEventListener("pointerdown", onPointerDown, true);
    root.addEventListener("pointerup", onPointerUp, true);
    root.addEventListener("pointercancel", onPointerCancel, true);
    root.addEventListener("contextmenu", dropChosenPin, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      root.removeEventListener("pointerdown", onPointerDown, true);
      root.removeEventListener("pointerup", onPointerUp, true);
      root.removeEventListener("pointercancel", onPointerCancel, true);
      root.removeEventListener("contextmenu", dropChosenPin, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [dropChosenPin]);

  // A chosen pin whose node is gone (deleted, undone) is dropped.
  useEffect(() => {
    const chosen = pendingPinRef.current;
    if (chosen && !nodes.some((node) => node.id === chosen.nodeId)) dropChosenPin();
  }, [dropChosenPin, nodes]);

  const handleConnect = useCallback(
    (connection: Connection) => {
      // A cancelled drag ends without a wire, even when XYFlow later reports
      // the handle it last hovered. A host that builds dragged wires itself
      // does so at the connect end, which knows the dragged handle.
      if (readOnly || connectDragRef.current?.connectEndHandled || connectDraggedToNode) return;
      if (!connectPins(connection)) return;
      if (connectDragRef.current) {
        connectDragRef.current.connectCommitted = true;
      }
      setPendingPin(null);
      pendingPinRef.current = null;
    },
    [connectDraggedToNode, connectPins, readOnly],
  );

  // The gesture ends with no action: a later release only lets XYFlow tidy
  // up, and the next move ends its drag because the connection is gone.
  const endConnectSession = useCallback(
    (session: NonNullable<typeof connectDragRef.current>) => {
      session.connectEndHandled = true;
      stopConnectAutoPan();
      pendingPinRef.current = null;
      setPendingPin(null);
      storeApi.getState().cancelConnection();
    },
    [stopConnectAutoPan, storeApi],
  );

  const handleConnectStart = useCallback(
    (event: MouseEvent | TouchEvent, params: OnConnectStartParams) => {
      if (readOnly) return;
      if (!params.nodeId || !params.handleId) return;
      const point = clientPoint(event);
      const session = {
        pointerId: connectEventPointerId(event),
        pointer: point ?? { x: 0, y: 0 },
        nodeId: params.nodeId,
        pinId: params.handleId,
        connectEndHandled: false,
        connectCommitted: false,
      };
      connectDragRef.current = session;
      // The press already opened this pin's menu (`claimPinMenuGesture`): no wire.
      if (pinMenuGestureRef.current) {
        endConnectSession(session);
        return;
      }
      stopConnectAutoPan();
      const touch = "changedTouches" in event ? event.changedTouches[0] : undefined;
      connectAutoPanRef.current = startConnectAutoPan({
        input: touch ? { kind: "touch", identifier: touch.identifier } : { kind: "mouse" },
        // The move that started the wire (XYFlow passes the press), which these listeners will not see.
        pointer: lastMovePointRef.current ?? session.pointer,
        bounds: () => storeApi.getState().domNode?.getBoundingClientRect() ?? null,
        panBy: (delta) => void storeApi.getState().panBy(delta),
        target: ((event.target as Node | null)?.ownerDocument?.defaultView as (Window & typeof globalThis) | null) ?? window,
      });
    },
    [endConnectSession, readOnly, stopConnectAutoPan, storeApi],
  );

  // Add Node for a pin: a wire dropped on the empty canvas, or the row that ends Connect to's list.
  const openAddNodeForPin = useCallback(
    (connect: NonNullable<typeof pendingConnect>, anchor: { x: number; y: number }) => {
      setPendingConnect(connect);
      setPaletteAnchor(anchor);
      setPaletteFull(false);
      setPaletteOpenState(true);
    },
    [setPaletteOpenState],
  );

  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      const connectEndHandled =
        connectDragRef.current?.connectEndHandled === true;
      const connectCommitted =
        connectDragRef.current?.connectCommitted === true;
      connectDragRef.current = null;
      stopConnectAutoPan();
      const finishGesture = () => {
        storeApi.getState().cancelConnection();
        pendingPinRef.current = null;
        setPendingPin(null);
      };
      if (readOnly || connectEndHandled) {
        if (!connectEndHandled) finishGesture();
        return;
      }
      const fromHandle = state.fromHandle;
      const fromNode = state.fromNode;
      if (!fromHandle?.id || !fromNode) {
        finishGesture();
        return;
      }
      const pinId = fromHandle.id;
      const commitConnection = (
        source: string,
        sourceHandle: string,
        target: string,
        targetHandle: string,
      ) => {
        const incoming = {
          source,
          target,
          sourceHandle,
          targetHandle,
        };
        const next = orientThenNormalize(
          incoming,
          graphStateRef.current.nodes,
          normalizeConnection,
        );
        if (
          !next?.source ||
          !next.target ||
          !next.sourceHandle ||
          !next.targetHandle
        ) {
          return false;
        }
        if (!isValidConnection(next)) return false;
        addEdge(
          next.source,
          next.sourceHandle,
          next.target,
          next.targetHandle,
        );
        return true;
      };
      const root = wrapperRef.current ?? document;
      // The host builds the wire onto another node: from the dragged handle, onto the handle or body released on.
      const commitDraggedToNode = (toNodeId: string, toHandleId: string | null) => {
        if (!connectDraggedToNode || toNodeId === fromNode.id) return false;
        const built = hostConnection(fromNode.id, pinId, toNodeId, toHandleId, clientPoint(event));
        if (built) addEdge(built.source, built.sourceHandle, built.target, built.targetHandle);
        return true;
      };
      if (connectDraggedToNode && !connectCommitted) {
        const released = clientPoint(event);
        const toHandleNodeId = state.toHandle?.id ? state.toHandle.nodeId : null;
        const toNodeId = toHandleNodeId ?? (released ? graphNodeIdAtClientPoint(released, root) : null);
        if (toNodeId && toNodeId !== fromNode.id) {
          commitDraggedToNode(toNodeId, toHandleNodeId === toNodeId ? state.toHandle?.id ?? null : null);
          finishGesture();
          return;
        }
      }
      const toNodeId = state.toNode?.id ?? state.toHandle?.nodeId;
      if (state.toHandle?.id && toNodeId && !connectCommitted && !connectDraggedToNode) {
        commitConnection(
          fromNode.id,
          pinId,
          toNodeId,
          state.toHandle.id,
        );
      }
      const point = clientPoint(event);
      if (!point) {
        finishGesture();
        return;
      }
      const pin = pinOnNode(
        graphStateRef.current.nodes,
        fromNode.id,
        pinId,
      );
      if (!pin) {
        finishGesture();
        return;
      }
      // Released over the body of a node that takes the wire as a new pin.
      const pinDropNodeId =
        pinDrop && !state.toHandle ? graphNodeIdAtClientPoint(point, root) : null;
      if (pinDrop && pinDropNodeId && pinDropNodeId !== fromNode.id) {
        const source = {
          nodeId: fromNode.id,
          pin,
          type: displayTypeLookup(pinDisplayTypesRef.current)(fromNode.id, pinId) ?? pin.type,
        };
        if (pinDrop.accepts(pinDropNodeId, source)) {
          pinDrop.drop(pinDropNodeId, source);
          finishGesture();
          return;
        }
      }
      const located = screenPinsForSafeRefs(
        root,
        collectDisplayConnectPins(
          graphStateRef.current.nodes,
          fromNode.id,
          pin,
          displayTypeLookup(pinDisplayTypesRef.current),
          pinCompatibility,
        ),
      );
      const zoom = storeApi.getState().transform[2];
      const snap = nearestSnapConnectPin(point, {
        nodeId: fromNode.id,
        pinId,
      }, located, zoom);
      const decision = connectEndDecisionAt(
        root,
        point,
        { nodeId: fromNode.id, pinId },
        Boolean(state.toHandle),
        located,
        zoom,
      );
      const action = connectEndAction(decision, connectEndMode);
      if (action === "connect" && snap) {
        if (commitDraggedToNode(snap.nodeId, snap.pinId)) {
          finishGesture();
          return;
        }
        const sourceIsDragged = pin.direction === "out";
        commitConnection(
          sourceIsDragged ? fromNode.id : snap.nodeId,
          sourceIsDragged ? pinId : snap.pinId,
          sourceIsDragged ? snap.nodeId : fromNode.id,
          sourceIsDragged ? snap.pinId : pinId,
        );
        finishGesture();
        return;
      }
      if (action === "add-node") {
        openAddNodeForPin({ pin, nodeId: fromNode.id, position: screenToFlowPosition(point) }, point);
        finishGesture();
        return;
      }
      if (action === "break") {
        const breaks = edgeBreaksAtPin ?? edgeTouchesPin;
        const slot = emissionSlot();
        setEdges((current) => {
          const next = current.filter(
            (edge) => !breaks(edge, fromNode.id, pinId),
          );
          if (next.length === current.length) return current;
          queueEmission(slot, graphStateRef.current.nodes, next);
          return next;
        });
        flushEmissions();
      }
      finishGesture();
    },
    [
      addEdge,
      connectDraggedToNode,
      connectEndMode,
      edgeBreaksAtPin,
      flushEmissions,
      hostConnection,
      isValidConnection,
      normalizeConnection,
      openAddNodeForPin,
      pinCompatibility,
      pinDrop,
      queueEmission,
      readOnly,
      screenToFlowPosition,
      stopConnectAutoPan,
      storeApi,
    ],
  );
  // A canvas that unmounts mid-drag leaves no pan loop behind.
  useEffect(() => stopConnectAutoPan, [stopConnectAutoPan]);

  const historyEnabled = Boolean(
    addNodeHistoryScope && interactions.addNodeHistoryEnabled,
  );
  useEffect(() => {
    if (historyEnabled) getAddNodeHistory();
  }, [historyEnabled]);
  /**
   * Add Node history contexts of the open palette: the scope alone without a
   * dragged pin, else also the pin's type and (with a known source node) the pin itself.
   */
  const historyContexts = useMemo((): AddNodeHistoryContexts | null => {
    if (!historyEnabled) return null;
    const pin = pendingConnect?.pin;
    if (!pin) return addNodeHistoryContexts(addNodeHistoryScope!);
    const nodeId = pendingConnect.nodeId;
    if (!nodeId) return addNodeHistoryContexts(addNodeHistoryScope!, pin);
    const source = nodes.find((node) => node.id === nodeId);
    const sourceType =
      typeof source?.data.__nodeType === "string"
        ? source.data.__nodeType
        : source?.type;
    return addNodeHistoryContexts(
      addNodeHistoryScope!,
      overlayPin(pin, nodeId, pinDisplayTypes),
      sourceType,
    );
  }, [addNodeHistoryScope, historyEnabled, nodes, pendingConnect, pinDisplayTypes]);
  const rankPinSuggestions = useMemo(
    () =>
      historyContexts
        ? (suggested: PaletteNode[]) =>
            getAddNodeHistory().rank(historyContexts, suggested)
        : undefined,
    [historyContexts],
  );
  // Read when the palette opens: a pick closes it, so the next opening sees that pick.
  const learnedScores = useMemo(
    () => (historyContexts && paletteOpen ? getAddNodeHistory().scores(historyContexts) : undefined),
    [historyContexts, paletteOpen],
  );

  /** `edges` with the wire from a dragged pin to the pin of `node`, placed as `id`, it connects to; undefined with none. */
  const withDraggedWire = useCallback(
    (pin: SerializedPin, nodeId: string, node: PaletteNode, id: string, nodes: CanvasNode[], edges: Edge[]) => {
      const match = paletteConnectPin(node, overlayPin(pin, nodeId, pinDisplayTypesRef.current), pinCompatibility);
      if (!match) return undefined;
      const sourceIsDragged = pin.direction === "out";
      const source = sourceIsDragged ? nodeId : id;
      const sourceHandle = sourceIsDragged ? pin.id : match.id;
      const target = sourceIsDragged ? id : nodeId;
      const targetHandle = sourceIsDragged ? match.id : pin.id;
      const pinFor = (ownerId: string, pinId: string) => connectPinOnNode(nodes, pinDisplayTypesRef.current, ownerId, pinId);
      const replaced = singleExecOutputOnConnect &&
        replacesExecOutputWire(edges, { source, sourceHandle, target, targetHandle }, pinFor);
      return {
        replaced,
        edges: edgesAfterConnect(
          edges,
          {
            id: createEdgeId(source, sourceHandle, target, targetHandle),
            source,
            target,
            sourceHandle,
            targetHandle,
            ...(defaultEdgeOptions.type ? { type: defaultEdgeOptions.type } : {}),
          },
          pinFor,
          { replaceIncoming: replaceIncomingOnConnect, uniqueDirectedPair: uniqueDirectedPairOnConnect, singleExecOutput: singleExecOutputOnConnect },
        ),
      };
    },
    [defaultEdgeOptions.type, pinCompatibility, replaceIncomingOnConnect, singleExecOutputOnConnect, uniqueDirectedPairOnConnect],
  );

  /** Says what a node added from Connect to's list was wired to, and moves the focus to it. */
  const finishListedAdd = useCallback(
    (nodeId: string, connect: NonNullable<typeof pendingConnect>, nodes: CanvasNode[], edges: Edge[], replacedWire: boolean) => {
      const listed = linkNodesOf(nodes, pinDisplayTypesRef.current, pinTypeNames);
      const names = nodeNames(readingOrder(listed));
      const nameOf = (ownerId: string, pinId: string, direction: "in" | "out") => {
        const pin = listed.find((node) => node.id === ownerId)?.pins.find((entry) => entry.pin.id === pinId && entry.pin.direction === direction);
        return `${names.get(ownerId)} › ${pin?.name}`;
      };
      const pin = connect.pin!;
      const wire = edges.find((edge) => pin.direction === "out"
        ? edge.source === connect.nodeId && edge.sourceHandle === pin.id && edge.target === nodeId
        : edge.target === connect.nodeId && edge.targetHandle === pin.id && edge.source === nodeId);
      const far = pin.direction === "out" ? "in" : "out";
      const farPin = pin.direction === "out" ? wire?.targetHandle : wire?.sourceHandle;
      showNotice([
        `Added ${names.get(nodeId)}.`,
        farPin ? `Connected ${nameOf(connect.nodeId!, pin.id, pin.direction)} to ${nameOf(nodeId, farPin, far)}.` : "It is not connected.",
        ...(replacedWire ? [REPLACED_WIRE_NOTICE] : []),
      ].join(" "));
      setTabTarget({ id: nodeId, end: "first" });
    },
    [pinTypeNames, showNotice],
  );

  const handleAddPaletteNode = useCallback(
    (picked: PaletteNode) => {
      const paletteNode = preparePaletteNodeRef.current?.(picked) ?? picked;
      const placedId = revealPlacedNodeRef.current?.(paletteNode, graphStateRef.current);
      if (placedId !== undefined) {
        const { nodes: placed, edges: wires } = graphStateRef.current;
        const wired = pendingConnect?.pin && pendingConnect.nodeId
          ? withDraggedWire(pendingConnect.pin, pendingConnect.nodeId, paletteNode, placedId, placed, wires)
          : undefined;
        // Only the event's execution output keeps the wire it has; an input takes the new one in place of its old, as ever.
        if (wired && !wired.replaced && wired.edges.some((edge) => !wires.includes(edge))) commitGraph(placed, wired.edges);
        if (pendingConnect?.listed) finishListedAdd(placedId, pendingConnect, placed, graphStateRef.current.edges, false);
        setPendingConnect(null);
        return;
      }
      // Toolbar additions have no chosen point: centre them on the canvas and
      // step by node footprint to a free slot.
      let position = pendingConnect?.position;
      if (!position) {
        const size = estimateGraphNodeSize(paletteNode.pins, paletteNode.defaultData);
        // An unmeasured canvas (tests, a hidden tab) centres on the flow point under the screen origin.
        position = freeCanvasViewPosition(wrapperRef.current, screenToFlowPosition, size, graphStateRef.current.nodes) ??
          freeNodePosition(screenToFlowPosition({ x: 0, y: 0 }), size, graphStateRef.current.nodes);
      } else if (pendingConnect?.listed) {
        // No pointer chose the spot: level with the pin, on its side of the node, and never over another node.
        const size = estimateGraphNodeSize(paletteNode.pins, paletteNode.defaultData);
        position = freeColumnPosition(
          {
            x: pendingConnect.pin?.direction === "in" ? position.x - size.width : position.x,
            y: position.y - graphPinRowCenterY(0),
          },
          size,
          graphStateRef.current.nodes,
        );
      }
      const takenIds = new Set(graphStateRef.current.nodes.map((node) => node.id));
      const canvasNode = (entry: PaletteNode, at: { x: number; y: number }, selected: boolean): CanvasNode => {
        const nodeId = uniqueNodeId(`${entry.id}-${Date.now()}`, takenIds);
        takenIds.add(nodeId);
        return paletteCanvasNode(entry, nodeId, at, selected, knownTypes, nodeDragHandle);
      };
      const nextNode = canvasNode(paletteNode, position, true);
      const id = nextNode.id;
      const bundleIds = new Map<string, string>([["main", id]]);
      const bundleNodes = (paletteNode.bundle?.nodes ?? []).map((entry) => {
        const added = canvasNode(
          entry.node,
          { x: position.x + entry.offset.x, y: position.y + entry.offset.y },
          false,
        );
        bundleIds.set(entry.key, added.id);
        return added;
      });

      const next = [
        ...graphStateRef.current.nodes.map((node) =>
          node.selected ? { ...node, selected: false } : node,
        ),
        nextNode,
        ...bundleNodes,
      ];
      const connect = pendingConnect;
      let nextEdges = withoutEdgeSelection(graphStateRef.current.edges);
      let replacedWire = false;
      // A pick wired to the dragged pin teaches all its contexts; any other pick the scope only.
      let learnedFrom: AddNodeHistoryContexts | null =
        historyContexts && paletteNode.noHistory !== true ? { scope: historyContexts.scope } : null;
      if (connect?.pin && connect.nodeId) {
        const wired = withDraggedWire(connect.pin, connect.nodeId, paletteNode, id, next, nextEdges);
        if (wired) {
          if (learnedFrom) learnedFrom = historyContexts;
          nextEdges = wired.edges;
          replacedWire = wired.replaced;
        }
      }
      for (const wire of paletteNode.bundle?.edges ?? []) {
        const source = bundleIds.get(wire.source);
        const target = bundleIds.get(wire.target);
        if (!source || !target) continue;
        nextEdges = [
          ...nextEdges,
          {
            id: createEdgeId(source, wire.sourceHandle, target, wire.targetHandle),
            source,
            target,
            sourceHandle: wire.sourceHandle,
            targetHandle: wire.targetHandle,
            ...(defaultEdgeOptions.type ? { type: defaultEdgeOptions.type } : {}),
          },
        ];
      }
      commitGraph(next, nextEdges);
      if (learnedFrom) getAddNodeHistory().record(learnedFrom, paletteNode.id);
      if (connect?.listed) finishListedAdd(id, connect, next, nextEdges, replacedWire);
      else if (replacedWire) noteReplacedWire();
      setPendingConnect(null);
      onPaletteNodeAddedRef.current?.(paletteNode, id);
    },
    [
      commitGraph,
      defaultEdgeOptions.type,
      finishListedAdd,
      historyContexts,
      knownTypes,
      nodeDragHandle,
      noteReplacedWire,
      pendingConnect,
      screenToFlowPosition,
      withDraggedWire,
    ],
  );

  // Splits a wire with a Reroute knot centred on a client point: one graph change, the knot
  // the only selection. Returns false, changing nothing, for a wire the knot cannot carry.
  const insertRerouteOnEdge = useCallback(
    (edgeId: string, client: { x: number; y: number }): boolean => {
      const paletteNode = rerouteRef.current?.paletteNode;
      if (!paletteNode || readOnly || cutToolRef.current) return false;
      const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
      const edge = currentEdges.find((entry) => entry.id === edgeId);
      if (!edge) return false;
      const size = estimateGraphNodeSize(paletteNode.pins, { __reroute: true });
      const point = screenToFlowPosition(client);
      const position = snapPositionToGrid(
        { x: point.x - size.width / 2, y: point.y - size.height / 2 },
        nodeSnapGrid,
      );
      const built = rerouteKnotOnEdge(edge, position, true, {
        paletteNode,
        nodes: currentNodes,
        displayTypes: pinDisplayTypesRef.current,
        pinCompatibility,
        knownTypes,
        dragHandle: nodeDragHandle,
        edgeType: defaultEdgeOptions.type,
        taken: new Set(currentNodes.map((node) => node.id)),
      });
      if (!built) return false;
      commitGraph(
        [
          ...currentNodes.map((node) => (node.selected ? { ...node, selected: false } : node)),
          built.knot,
        ],
        [
          ...withoutEdgeSelection(currentEdges.filter((entry) => entry.id !== edgeId)),
          ...built.wires,
        ],
      );
      return true;
    },
    [
      commitGraph,
      defaultEdgeOptions.type,
      knownTypes,
      nodeDragHandle,
      nodeSnapGrid,
      pinCompatibility,
      readOnly,
      screenToFlowPosition,
    ],
  );

  // A second tap on the same wire within the double-tap time inserts a knot, like a mouse
  // double-click; the first tap selects the wire as usual. The knot replaces the wire, so the
  // native double-click that follows a mouse's second click finds no wire to split again.
  const lastEdgeTapRef = useRef<{ edgeId: string; time: number } | null>(null);
  const handleEdgeClick = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      const last = lastEdgeTapRef.current;
      const now = event.timeStamp;
      if (!rerouteRef.current || readOnly || cutToolRef.current) {
        lastEdgeTapRef.current = null;
        return;
      }
      if (last && last.edgeId === edge.id && now - last.time < doubleTapWindowMs()) {
        lastEdgeTapRef.current = null;
        insertRerouteOnEdge(edge.id, { x: event.clientX, y: event.clientY });
        return;
      }
      lastEdgeTapRef.current = { edgeId: edge.id, time: now };
    },
    [insertRerouteOnEdge, readOnly],
  );
  const handleEdgeDoubleClick = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      const client = { x: event.clientX, y: event.clientY };
      if (rerouteRef.current) {
        lastEdgeTapRef.current = null;
        // A wire a click of this double-click already split is gone.
        if (!graphStateRef.current.edges.some((entry) => entry.id === edge.id)) return;
        if (insertRerouteOnEdge(edge.id, client)) return;
      }
      onEdgeDoubleClickRef.current?.(edge.id, screenToFlowPosition(client));
    },
    [insertRerouteOnEdge, screenToFlowPosition],
  );

  const selectedNodes = useMemo(
    () => nodes.filter((node) => node.selected),
    [nodes],
  );
  const selectedEdges = useMemo(
    () => edges.filter((edge) => edge.selected),
    [edges],
  );
  const selectionIsOnlyProtected =
    selectedNodes.length > 0 &&
    selectedNodes.every((node) => isProtectedNode(node));
  const selectionKey = selectedNodes.map((node) => node.id).join("\0");
  const edgeSelectionKey = selectedEdges.map((edge) => edge.id).join("\0");
  const hasBreakableLinks = useMemo(() => {
    if (edgeSelectionKey !== "") return true;
    if (selectionKey === "") return false;
    const selected = new Set(selectionKey.split("\0"));
    return edgesTouchingNodes(edges, selected).length > 0;
  }, [edges, edgeSelectionKey, selectionKey]);

  const onSelectionChangeRef = useRef(onSelectionChange);
  const onEmptyCanvasClickRef = useRef(onEmptyCanvasClick);
  useLayoutEffect(() => {
    onSelectionChangeRef.current = onSelectionChange;
    onEmptyCanvasClickRef.current = onEmptyCanvasClick;
  });
  // A click on a node reports the selection even when it stays the same: the host may have moved its own
  // selection on (a Class member) while the node stayed selected here.
  const [nodeClicks, setNodeClicks] = useState(0);
  const handleNodeClick = useCallback((event: React.MouseEvent) => {
    // A choice in the node's menu bubbles here through React from outside the node; it may select something else.
    if (event.currentTarget.contains(event.target as Node)) setNodeClicks((count) => count + 1);
  }, []);
  useEffect(() => {
    void nodeClicks;
    onSelectionChangeRef.current?.(
      selectionKey === "" ? [] : selectionKey.split("\0"),
    );
  }, [nodeClicks, selectionKey]);

  const onEdgeSelectionChangeRef = useRef(onEdgeSelectionChange);
  useLayoutEffect(() => {
    onEdgeSelectionChangeRef.current = onEdgeSelectionChange;
  });
  useEffect(() => {
    onEdgeSelectionChangeRef.current?.(
      edgeSelectionKey === "" ? [] : edgeSelectionKey.split("\0"),
    );
  }, [edgeSelectionKey]);

  // The selected, copyable nodes with the wires between them. Reads the graph
  // ref, so a menu built before the next render still sees its own selection.
  const clipFromSelection = useCallback((): GraphClip | null => {
    const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
    const selected = currentNodes.filter(
      (node) => node.selected && !isProtectedNode(node),
    );
    if (selected.length === 0) return null;
    const ids = new Set(selected.map((node) => node.id));
    return {
      // A value drop still being settled is copied as it will be drawn.
      nodes: selected.map((node) => ({
        ...revealed(node),
        data: { ...node.data },
      })),
      edges: currentEdges
        .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
        .map(revealed),
    };
  }, []);

  const copySelection = useCallback((): boolean => {
    const clip = clipFromSelection();
    if (!clip) return false;
    clipboard.write(clip);
    return true;
  }, [clipFromSelection, clipboard]);

  // The flow point a paste lands on: a mouse's point, moved inside the canvas when the
  // mouse is outside it; for touch, pen, no pointer or no pointer given, the centre of the
  // view. Null for a canvas with no size yet (a hidden tab), which pastes beside the originals.
  const pasteTargetFor = useCallback(
    (pointer: GraphPointer | null): { x: number; y: number } | null => {
      const bounds = wrapperRef.current?.getBoundingClientRect();
      if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
      const client = pointer?.type === "mouse"
        ? clampPointToRect(pointer, bounds)
        : { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
      return screenToFlowPosition(client);
    },
    [screenToFlowPosition],
  );

  // One graph change, so one undo entry however many nodes arrive. With a
  // `target` the group's box is centred on it; without one (Duplicate) each copy
  // lands beside its original.
  const pasteClip = useCallback(
    (clip: GraphClip | null, target: { x: number; y: number } | null): boolean => {
      if (!clip) return false;
      const pasteable = clip.nodes.filter((node) => !isProtectedNode(node));
      if (pasteable.length === 0) return false;
      const current = graphStateRef.current.nodes;
      const shift = target
        ? pasteTranslation(
          pasteable.map((node) => ({ ...node.position, ...graphNodeSize(node) })),
          target,
          nodeSnapGrid,
        )
        : { x: 0, y: 0 };
      // Each paste lands one step past the copies already on the canvas; one aimed at a
      // free spot lands right there.
      const offset = nonOverlappingOffset(
        pasteable.map((node) => ({ x: node.position.x + shift.x, y: node.position.y + shift.y })),
        current,
        target ? { start: 0, step: pasteCascadeStep(nodeSnapGrid) } : undefined,
      );
      const taken = new Set(current.map((node) => node.id));
      const idMap = new Map<string, string>();
      const stamp = Date.now();
      const nextNodes = pasteable.map((node, index) => {
        const id = uniqueNodeId(`${node.id}-copy-${stamp}-${index}`, taken);
        taken.add(id);
        idMap.set(node.id, id);
        return withDragHandle(
          {
            ...node,
            id,
            selected: true,
            position: {
              x: node.position.x + shift.x + offset,
              y: node.position.y + shift.y + offset,
            },
            // Pin defaults and `__pins` nest, so each copy owns its own.
            data: structuredClone(node.data),
          },
          nodeDragHandle,
        );
      });
      const nextEdges = clip.edges.flatMap((edge) => {
        const source = idMap.get(edge.source);
        const target = idMap.get(edge.target);
        if (!source || !target) return [];
        const sourceHandle = edge.sourceHandle ?? "";
        const targetHandle = edge.targetHandle ?? "";
        return [
          {
            ...edge,
            id: createEdgeId(source, sourceHandle, target, targetHandle),
            source,
            target,
            selected: false,
          },
        ];
      });
      const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
      const prepared = preparePasteRef.current?.(
        { nodes: nextNodes, edges: nextEdges },
        { nodes: currentNodes, edges: currentEdges },
        idMap,
      );
      if (prepared?.notice) showNotice(prepared.notice);
      const keptNodes = prepared?.nodes ?? nextNodes;
      // A wire goes with the copy it ends at.
      const keptIds = new Set(keptNodes.map((node) => node.id));
      const keptEdges = (prepared?.edges ?? nextEdges).filter(
        (edge) => keptIds.has(edge.source) && keptIds.has(edge.target),
      );
      // The host may leave every copy out; the command was still handled.
      if (keptNodes.length === 0) return true;
      // The pasted nodes become the whole selection, wires included.
      commitGraph(
        [
          ...currentNodes.map((node) =>
            node.selected ? { ...node, selected: false } : node,
          ),
          ...keptNodes,
        ],
        [...withoutEdgeSelection(currentEdges), ...keptEdges],
      );
      return true;
    },
    [commitGraph, nodeDragHandle, nodeSnapGrid, showNotice],
  );

  // Pastes at `pointer` when it is a mouse, else at the centre of the view.
  const pasteClipboard = useCallback(
    (pointer: GraphPointer | null): boolean => pasteClip(clipboard.read(), pasteTargetFor(pointer)),
    [clipboard, pasteClip, pasteTargetFor],
  );

  // Copy and paste in one step; the clipboard keeps what it held.
  const duplicateSelection = useCallback(
    (): boolean => pasteClip(clipFromSelection(), null),
    [clipFromSelection, pasteClip],
  );

  // Removes the nodes, their wires and the listed wires as one graph change.
  // Returns whether anything was removed.
  const removeGraphElements = useCallback(
    (nodeIds: ReadonlySet<string>, edgeIds: ReadonlySet<string>): boolean => {
      const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
      const nextNodes = currentNodes.filter((node) => !nodeIds.has(node.id));
      const nextEdges = currentEdges.filter(
        (edge) =>
          !edgeIds.has(edge.id) &&
          !nodeIds.has(edge.source) &&
          !nodeIds.has(edge.target),
      );
      if (
        nextNodes.length === currentNodes.length &&
        nextEdges.length === currentEdges.length
      ) {
        return false;
      }
      commitGraph(nextNodes, nextEdges);
      return true;
    },
    [commitGraph],
  );

  const deleteSelection = useCallback(() => {
    const selected = new Set(
      deletableNodeIds(graphStateRef.current.nodes),
    );
    if (selected.size === 0) return;
    removeGraphElements(selected, new Set());
  }, [removeGraphElements]);

  // The wires a break at a pin removes: the same links a wire released on empty canvas breaks.
  const pinLinkIds = useCallback((nodeId: string, pinId: string): Set<string> => {
    const breaks = edgeBreaksAtPinRef.current ?? edgeTouchesPin;
    return new Set(
      graphStateRef.current.edges
        .filter((edge) => breaks(edge, nodeId, pinId))
        .map((edge) => edge.id),
    );
  }, []);

  // Cut Links: wires, every wire on a pin, and Reroute knots with their wires, as one graph
  // change. One Use leaves Cut Links for the previous mode after a cut that removed something.
  const cutTargets = useCallback(
    (targets: readonly CutTarget[]): boolean => {
      const { nodes: currentNodes } = graphStateRef.current;
      const nodeIds = new Set<string>();
      const edgeIds = new Set<string>();
      for (const target of targets) {
        if (target.kind === "edge") {
          edgeIds.add(target.edgeId);
        } else if (target.kind === "pin") {
          for (const id of pinLinkIds(target.nodeId, target.pinId)) edgeIds.add(id);
        } else if (isRerouteNodeData(currentNodes.find((node) => node.id === target.nodeId)?.data)) {
          nodeIds.add(target.nodeId);
        }
      }
      const removed = removeGraphElements(nodeIds, edgeIds);
      if (removed && cutOneShotRef.current) leaveGraphCutLinks();
      return removed;
    },
    [pinLinkIds, removeGraphElements],
  );
  const cutAt = useCallback((target: CutTarget): boolean => cutTargets([target]), [cutTargets]);
  const cutTargetsRef = useRef(cutTargets);
  const cutAtRef = useRef(cutAt);
  useLayoutEffect(() => {
    cutAtRef.current = cutAt;
    cutTargetsRef.current = cutTargets;
  });

  // In Cut Links, a click on a wire, a pin or a knot cuts instead of selecting, and a
  // press on a pin starts no wire; other nodes and the canvas keep their gestures. Everything is
  // read through refs, so pans and drags render nothing extra.
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root) return;
    let press: { x: number; y: number } | null = null;
    const resolve = (event: Event): CutTarget | null => {
      if (!cutToolRef.current) return null;
      const target = cutTargetOf(event.target);
      if (target?.kind !== "node") return target;
      const node = graphStateRef.current.nodes.find((entry) => entry.id === target.nodeId);
      return isRerouteNodeData(node?.data) ? target : null;
    };
    const onPointerDown = (event: PointerEvent) => {
      press = cutToolRef.current && event.isPrimary !== false ? { x: event.clientX, y: event.clientY } : null;
    };
    const onPressStart = (event: Event) => {
      if (cutToolRef.current && cutTargetOf(event.target)?.kind === "pin") event.stopPropagation();
    };
    const onClick = (event: MouseEvent) => {
      const target = resolve(event);
      if (!target) return;
      event.stopPropagation();
      event.preventDefault();
      const start = press;
      press = null;
      // A press that panned the canvas or dragged a knot is not a cut.
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > CHOSEN_PIN_TAP_SLOP_PX) return;
      cutAtRef.current(target);
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (!resolve(event)) return;
      event.stopPropagation();
      event.preventDefault();
    };
    root.addEventListener("pointerdown", onPointerDown, true);
    root.addEventListener("mousedown", onPressStart, true);
    root.addEventListener("touchstart", onPressStart, true);
    root.addEventListener("click", onClick, true);
    root.addEventListener("dblclick", onDoubleClick, true);
    return () => {
      root.removeEventListener("pointerdown", onPointerDown, true);
      root.removeEventListener("mousedown", onPressStart, true);
      root.removeEventListener("touchstart", onPressStart, true);
      root.removeEventListener("click", onClick, true);
      root.removeEventListener("dblclick", onDoubleClick, true);
    };
  }, []);

  // The tool's cursor is its toolbar icon as drawn (Tabler Blade Filled), in the canvas text colour.
  useLayoutEffect(() => {
    const root = wrapperRef.current;
    if (!root) return;
    if (!cutTool) {
      root.style.removeProperty("--graph-cut-cursor");
      return;
    }
    const icon = root.querySelector('[data-testid="graph-cut-links"] svg');
    if (!icon) return;
    const glyph = icon.cloneNode(true) as Element;
    glyph.removeAttribute("class");
    glyph.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    glyph.setAttribute("width", "20");
    glyph.setAttribute("height", "20");
    glyph.setAttribute("color", getComputedStyle(root).color);
    const markup = new XMLSerializer().serializeToString(glyph);
    root.style.setProperty("--graph-cut-cursor", `url("data:image/svg+xml,${encodeURIComponent(markup)}")`);
  }, [cutTool]);

  // XYFlow `fitView` only sees mounted nodes; virtualisation unmounts the rest.
  const fitGraph = useCallback(() => {
    const bounds = graphNodesBounds(graphStateRef.current.nodes);
    const { width, height, minZoom } = storeApi.getState();
    if (!bounds || width <= 0 || height <= 0) return;
    const { maxZoom, padding } = graphViewport.fitViewOptions;
    void setViewport(
      getViewportForBounds(bounds, width, height, minZoom, maxZoom, padding),
    );
  }, [graphViewport.fitViewOptions, setViewport, storeApi]);

  // Breaks the selected wires, or else every wire of the selected nodes. Returns whether any broke.
  const breakSelectionLinks = useCallback((): boolean => {
    const selectedEdgeIds = new Set(
      graphStateRef.current.edges
        .filter((edge) => edge.selected)
        .map((edge) => edge.id),
    );
    if (selectedEdgeIds.size > 0) {
      const slot = emissionSlot();
      setEdges((current) => {
        const next = current.filter((edge) => !selectedEdgeIds.has(edge.id));
        if (next.length === current.length) return current;
        queueEmission(slot, graphStateRef.current.nodes, next);
        return next;
      });
      flushEmissions();
      return true;
    }
    const selected = new Set(
      graphStateRef.current.nodes
        .filter((node) => node.selected)
        .map((node) => node.id),
    );
    if (edgesTouchingNodes(graphStateRef.current.edges, selected).length === 0) return false;
    const slot = emissionSlot();
    setEdges((current) => {
      const touching = edgesTouchingNodes(current, selected);
      if (touching.length === 0) return current;
      const drop = new Set(touching.map((edge) => edge.id));
      const next = current.filter((edge) => !drop.has(edge.id));
      queueEmission(slot, graphStateRef.current.nodes, next);
      return next;
    });
    flushEmissions();
    return true;
  }, [flushEmissions, queueEmission]);

  /** The selected nodes that can have a breakpoint, which the breakpoint keys and menu items act on. */
  const selectedBreakableIds = useCallback(
    (): string[] =>
      breakpoints
        ? graphStateRef.current.nodes
          .filter((node) => node.selected && nodeCanBreak(breakpoints, node.id, node.data))
          .map((node) => node.id)
        : [],
    [breakpoints],
  );

  // The Script graph formatter: lays out the chains of `selectedIds` (every chain when empty), moving the nodes,
  // deleting the Reroutes it removed with their wires, restoring the direct wires those stood for and adding the
  // knots it asks for as one graph change (one undo step); the selection stays as it was, less the removed knots. A
  // Format that changes nothing emits nothing.
  const formatScriptGraph = useCallback((selectedIds: readonly string[]) => {
    const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
    if (currentNodes.length === 0) return;
    const paletteNode = readOnly ? undefined : rerouteRef.current?.paletteNode;
    const displayTypes = pinDisplayTypesRef.current;
    const lookup = storeApi.getState().nodeLookup;
    const formatted = formatGraphNodes(
      currentNodes.map((node) => ({
        id: node.id,
        position: node.position,
        width: node.measured?.width ?? node.width,
        height: node.measured?.height ?? node.height,
        pins: hasSerializedPins(node.data) ? node.data.__pins : undefined,
        reroute: isRerouteNodeData(node.data),
        addPin: addPinEnabled ? addPinOf(node.data) : undefined,
        pinOffsets: measuredPinOffsets(lookup.get(node.id)?.internals.handleBounds),
      })),
      currentEdges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? undefined,
        targetHandle: edge.targetHandle ?? undefined,
      })),
      selectedIds,
      {
        displayType: displayTypeLookup(displayTypes),
        insertKnots: Boolean(paletteNode),
        ...(paletteNode ? { knotSize: estimateGraphNodeSize(paletteNode.pins, { __reroute: true }) } : {}),
      },
    );
    const positions = new Map(
      formatted.nodes.map((node) => [node.id, node.position]),
    );
    const removed = new Set(formatted.removed);
    let changed = removed.size > 0 || formatted.wires.length > 0;
    // The direct wires that replace the knots Format removed come back before new knots split them.
    const restored = new Map(
      formatted.wires.map((edge) => {
        const wire: Edge = {
          id: createEdgeId(edge.source, edge.sourceHandle ?? "", edge.target, edge.targetHandle ?? ""),
          source: edge.source,
          target: edge.target,
          sourceHandle: edge.sourceHandle ?? null,
          targetHandle: edge.targetHandle ?? null,
          ...(defaultEdgeOptions.type ? { type: defaultEdgeOptions.type } : {}),
        };
        return [edge, wire] as const;
      }),
    );
    const liveEdges = [
      ...(removed.size > 0 ? currentEdges.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target)) : currentEdges),
      ...restored.values(),
    ];
    const nextNodes = currentNodes.filter((node) => !removed.has(node.id)).map((node) => {
      const position = positions.get(node.id);
      if (
        !position ||
        (position.x === node.position.x && position.y === node.position.y)
      ) {
        return node;
      }
      changed = true;
      return { ...node, position };
    });
    const knots: CanvasNode[] = [];
    const wires: Edge[] = [];
    const replaced = new Set<string>();
    if (paletteNode && formatted.knots.length > 0) {
      const edgesById = new Map(liveEdges.map((edge) => [edge.id, edge]));
      const setup: RerouteKnotSetup = {
        paletteNode,
        nodes: nextNodes,
        displayTypes,
        pinCompatibility,
        knownTypes,
        dragHandle: nodeDragHandle,
        edgeType: defaultEdgeOptions.type,
        taken: new Set(currentNodes.map((node) => node.id)),
      };
      // The knots each entry built, so a later entry's wire can leave one of them (a shared trunk).
      const built: string[][] = [];
      const outPin = paletteNode.pins?.find((pin) => pin.direction === "out")?.id;
      for (const { edge, positions, from } of formatted.knots) {
        const own: string[] = [];
        built.push(own);
        const wire = restored.get(edge) ?? (edge.id === undefined ? undefined : edgesById.get(edge.id));
        if (!wire || replaced.has(wire.id)) continue;
        // Chain the knots source to target: each splits the wire left from the knot before it.
        let rest: Edge = wire;
        const trunk = from ? built[from.knot]?.[from.index] : undefined;
        if (from) {
          if (!trunk || !outPin || !wire.targetHandle) continue;
          rest = { ...wire, id: createEdgeId(trunk, outPin, wire.target, wire.targetHandle), source: trunk, sourceHandle: outPin };
          replaced.add(wire.id);
        }
        for (const position of positions) {
          const next = rerouteKnotOnEdge(rest, position, false, setup);
          if (!next) break;
          replaced.add(wire.id);
          own.push(next.knot.id);
          knots.push(next.knot);
          setup.nodes = [...setup.nodes, next.knot];
          wires.push(next.wires[0]);
          rest = next.wires[1];
        }
        if (rest !== wire) wires.push(rest);
      }
    }
    if (!changed && knots.length === 0) return;
    commitGraph(
      [...nextNodes, ...knots],
      replaced.size > 0
        ? [...liveEdges.filter((edge) => !replaced.has(edge.id)), ...wires]
        : liveEdges,
    );
  }, [addPinEnabled, commitGraph, defaultEdgeOptions.type, knownTypes, nodeDragHandle, pinCompatibility, readOnly, storeApi]);

  // A host's Format layout: the nodes it returns move as one graph change; nothing else changes.
  const formatWithLayout = useCallback((selectedIds: readonly string[]) => {
    if (!formatLayout || !nodesDraggable) return;
    const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
    const placed = formatLayout({
      nodes: currentNodes.map((node) => {
        const { width, height } = graphNodeSize(node);
        return { id: node.id, position: node.position, width, height, data: node.data };
      }),
      edges: currentEdges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        ...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
        ...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
      })),
      selectedIds: [...selectedIds],
    });
    const positions = new Map(placed.map((row) => [row.id, row.position]));
    let changed = false;
    const nextNodes = currentNodes.map((node) => {
      const position = positions.get(node.id);
      if (!position || (position.x === node.position.x && position.y === node.position.y)) return node;
      changed = true;
      return { ...node, position: { x: position.x, y: position.y } };
    });
    if (changed) commitGraph(nextNodes, currentEdges);
  }, [commitGraph, formatLayout, nodesDraggable]);

  // Format lays out `selectedIds`, or the whole graph when empty, with the host's layout or else the Script graph
  // formatter. The toolbar button passes the selection; the Format Graph key passes none, so it always formats the
  // whole graph. A host that hides Format, or a graph Format cannot move, takes neither.
  const formatUnavailable =
    hiddenToolbar.has("format") || (formatLayout ? !nodesDraggable : nodes.length === 0);
  const formatNodes = useCallback(
    (selectedIds: readonly string[]) => {
      if (formatLayout) formatWithLayout(selectedIds);
      else formatScriptGraph(selectedIds);
    },
    [formatLayout, formatScriptGraph, formatWithLayout],
  );
  const formatSelection = useCallback(() => {
    formatNodes(graphStateRef.current.nodes.filter((node) => node.selected).map((node) => node.id));
  }, [formatNodes]);
  // The Format Graph key and the Format button's Format Whole Graph: the whole graph, whatever is selected; the
  // selection stays.
  const formatWholeGraph = useCallback(() => {
    formatNodes([]);
  }, [formatNodes]);

  // Refresh Node: the host re-derives the nodes from their definitions (`onRefreshNodes`), then, once that
  // has rendered, the canvas rebuilds its own copies of them from the host's graph, as a host refresh
  // does (`refreshCanvasNodes`), so a node that stopped following its data renders again from it.
  const [refreshRequest, setRefreshRequest] = useState<{ ids: readonly string[] } | null>(null);
  const updateNodeInternals = useUpdateNodeInternals();
  const refreshNodes = useCallback((nodeIds: string[]) => {
    if (nodeIds.length === 0) return;
    onRefreshNodes?.(nodeIds);
    setRefreshRequest({ ids: nodeIds });
  }, [onRefreshNodes]);
  useEffect(() => {
    if (!refreshRequest) return;
    setNodes((current) => refreshCanvasNodes(current, refreshRequest.ids, initialGraph.nodes, knownTypes, nodeDragHandle));
    setMeasureRequest({ ids: refreshRequest.ids });
    // Only a new request refreshes; the host graph it reads is the one rendered with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshRequest]);
  // After the nodes render: their handles are measured again and a stale pin highlight goes.
  useEffect(() => {
    if (!measureRequest) return;
    updateNodeInternals([...measureRequest.ids]);
    const ids = new Set(measureRequest.ids);
    for (const cell of wrapperRef.current?.querySelectorAll(`[${PIN_MENU_OPEN_ATTRIBUTE}]`) ?? []) {
      const nodeId = cell.closest(".react-flow__node")?.getAttribute("data-id");
      if (nodeId && ids.has(nodeId)) cell.removeAttribute(PIN_MENU_OPEN_ATTRIBUTE);
    }
  }, [measureRequest, updateNodeInternals]);
  const refreshMenuItem = useCallback(
    (nodeIds: string[]): NestedMenuItem => ({
      id: "refresh-node",
      label: "Refresh Node",
      shortcut: keybinds.refreshNodes[0],
      onSelect: () => { refreshNodes(nodeIds); },
    }),
    [keybinds, refreshNodes],
  );
  // A Behaviour Tree node's own menu (`tree-node.tsx`): the selection when it opened on a selected node.
  const refreshNodeMenuItems = useCallback((nodeId: string): NestedMenuItem[] => {
    const selected = graphStateRef.current.nodes.filter((node) => node.selected).map((node) => node.id);
    return [refreshMenuItem(selected.includes(nodeId) ? selected : [nodeId])];
  }, [refreshMenuItem]);

  // Wiring without a pointer: a node's Connect to and Disconnect lists (`GraphLinkMenu`). Only where a wire joins
  // two pins of nodes the keyboard can focus: a host that builds a dragged wire itself (a transition between
  // states) has no pin to list, and one whose nodes take no focus (a Behaviour Tree) has no node to start from.
  const keyboardLinks = !readOnly && !connectDraggedToNode && nodesFocusable;
  const [linkMenuAnchor, setLinkMenuAnchor] = useState<{ x: number; y: number } | null>(null);
  // The node the command started from: the focus goes back to it as the list closes.
  const linkMenuOriginRef = useRef<HTMLElement | null>(null);
  const openLinkMenu = useCallback(
    (command: GraphLinkMenuRequest["command"], nodeId: string): boolean => {
      const root = wrapperRef.current;
      const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
      const node = currentNodes.find((entry) => entry.id === nodeId);
      if (!root || !node || !hasSerializedPins(node.data) || node.data.__pins.length === 0) return false;
      const origin = graphNodeElement(root, nodeId);
      linkMenuOriginRef.current = origin;
      const box = origin?.getBoundingClientRect();
      // Beside the node, which stays in view next to its list.
      setLinkMenuAnchor(box ? { x: box.right + 8, y: box.top } : null);
      if (command === "disconnect") {
        setLinkMenu({ command, nodeId });
        return true;
      }
      // A disabled node takes no wire, by mouse or by key.
      if (isDisabledNode(node)) return false;
      const [listed] = linkNodesOf([node], pinDisplayTypesRef.current, pinTypeNames);
      const free = onlyFreePin(pinChoices(listed!, currentEdges));
      setLinkMenu({ command, nodeId, pin: free ? { id: free.pinId, direction: free.direction } : null });
      return true;
    },
    [pinTypeNames],
  );
  const connectFromLinkMenu = useCallback(
    (from: { nodeId: string; pinId: string }, to: { nodeId: string; pinId: string }, message: string) => {
      const connection = { source: from.nodeId, sourceHandle: from.pinId, target: to.nodeId, targetHandle: to.pinId };
      // The list was built from this rule; it is asked once more, as a wire's release asks it.
      if (!keyboardLinks || !isValidConnection(connection)) return;
      // A wire the host makes itself, after asking if it needs to, is the host's to report.
      const hostMade = conversionFor(connection) === null && resolvableFor(connection) !== null;
      const connected = connectPins(connection);
      if (connected && !hostMade) showNotice(connected.replacedWire ? `${message} ${REPLACED_WIRE_NOTICE}` : message);
    },
    [connectPins, conversionFor, isValidConnection, keyboardLinks, resolvableFor, showNotice],
  );
  const addNodeFromLinkMenu = useCallback(
    (from: { nodeId: string; pinId: string }) => {
      const pin = pinOnNode(graphStateRef.current.nodes, from.nodeId, from.pinId);
      const direction = linkMenu?.command === "connect" ? linkMenu.pin?.direction : undefined;
      const node = graphStateRef.current.nodes.find((entry) => entry.id === from.nodeId);
      const point = direction && pinFlowPoint(from.nodeId, from.pinId, direction);
      if (!keyboardLinks || !pin || !direction || !node || !point) return;
      const position = {
        x: direction === "out" ? node.position.x + graphNodeSize(node).width + LISTED_NODE_GAP : node.position.x - LISTED_NODE_GAP,
        y: point.y,
      };
      const box = linkMenuOriginRef.current?.getBoundingClientRect();
      setLinkMenu(null);
      openAddNodeForPin(
        { pin, nodeId: from.nodeId, position, listed: { command: "connect", nodeId: from.nodeId, pin: { id: from.pinId, direction } } },
        // Where the list was, or on the other side of the node for an input, whose menu opens leftwards.
        box ? { x: direction === "out" ? box.right + 8 : box.left - 8, y: box.top } : flowToScreenPosition(position),
      );
    },
    [flowToScreenPosition, keyboardLinks, linkMenu, openAddNodeForPin, pinFlowPoint],
  );
  const linkMenuNodeId = linkMenu?.nodeId;
  const disconnectFromLinkMenu = useCallback(
    ({ edgeIds, pinId }: { edgeIds: readonly string[]; pinId: string | null }, message: string) => {
      if (!keyboardLinks || linkMenuNodeId === undefined) return;
      // Every link of a pin is what that pin's own Break Links removes.
      const ids = pinId === null ? new Set(edgeIds) : pinLinkIds(linkMenuNodeId, pinId);
      if (removeGraphElements(new Set(), ids)) showNotice(message);
    },
    [keyboardLinks, linkMenuNodeId, pinLinkIds, removeGraphElements, showNotice],
  );
  const linkMenuNodes = useMemo(
    () => (linkMenu ? linkNodesOf(nodes, pinDisplayTypes, pinTypeNames) : NO_LINK_NODES),
    [linkMenu, nodes, pinDisplayTypes, pinTypeNames],
  );

  // A toolbar action a host hides has no key either (Duplicate needs both
  // halves), unless the host runs it. Returns whether the command was handled.
  const runGraphCommand = useCallback(
    (command: GraphCommand): boolean => {
      if (command === "duplicate" || command === "delete") {
        const selected = graphStateRef.current.nodes.filter((node) => node.selected).map((node) => node.id);
        if (onSelectionCommand?.(command, selected)) return true;
      }
      switch (command) {
        case "copy":
          return !hiddenToolbar.has("copy") && copySelection();
        case "paste":
          // A key chord pastes where the last pointer is (a mouse), or at the view centre.
          return !hiddenToolbar.has("paste") && pasteClipboard(lastPointerRef.current);
        case "duplicate":
          if (duplicateHidden) return false;
          // The graph owns this chord while it is engaged, even with nothing
          // selected: the browser's bookmark dialog is never wanted here.
          duplicateSelection();
          return true;
        case "delete": {
          const { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
          return removeGraphElements(
            new Set(deletableNodeIds(currentNodes)),
            new Set(currentEdges.filter((edge) => edge.selected).map((edge) => edge.id)),
          );
        }
        case "selectAll":
          setNodes((current) => current.map((node) => node.selected ? node : { ...node, selected: true }));
          setEdges(withoutEdgeSelection);
          // Also with nothing to select: the browser would select the page's text.
          return true;
        case "breakLinks":
          return !hiddenToolbar.has("breakLinks") && breakSelectionLinks();
        case "connectTo": {
          // For the node that has the keyboard's focus, else the one selected node.
          const root = wrapperRef.current;
          const focused = document.activeElement?.closest<HTMLElement>(".react-flow__node");
          const selected = graphStateRef.current.nodes.filter((node) => node.selected);
          const nodeId = focused && root?.contains(focused) ? focused.dataset.id : selected.length === 1 ? selected[0]!.id : undefined;
          if (!keyboardLinks || nodeId === undefined || !openLinkMenu("connect", nodeId)) return false;
          // The node the list is for is the selection, as when its menu opens on it: it stays marked under the list.
          if (!selected.some((node) => node.id === nodeId)) {
            setNodes((current) =>
              current.map((node) => (Boolean(node.selected) === (node.id === nodeId) ? node : { ...node, selected: node.id === nodeId })));
            setEdges(withoutEdgeSelection);
          }
          return true;
        }
        case "refreshNodes": {
          const selected = graphStateRef.current.nodes.filter((node) => node.selected).map((node) => node.id);
          if (selected.length === 0) return false;
          refreshNodes(selected);
          return true;
        }
        case "toggleCutLinks":
          toggleGraphCutLinks();
          return true;
        case "toggleBreakpoint":
          return breakpoints ? toggleBreakpoints(breakpoints, selectedBreakableIds()) : false;
        case "toggleBreakpointEnabled":
          return breakpoints ? toggleBreakpointsEnabled(breakpoints, selectedBreakableIds()) : false;
        case "editBreakpoint": {
          // The settings dialog edits one breakpoint, so the key needs exactly one selected node with one.
          const set = breakpoints ? selectedBreakableIds().filter((id) => breakpoints.state(id) !== null) : [];
          if (!breakpoints?.edit || set.length !== 1) return false;
          breakpoints.edit(set[0]!);
          return true;
        }
        case "format":
          if (formatUnavailable) return false;
          formatWholeGraph();
          return true;
        case "resetZoom":
          // 100% about the view's centre; the zoom island has no button for it.
          void zoomTo(1);
          return true;
      }
    },
    [breakSelectionLinks, breakpoints, copySelection, duplicateHidden, duplicateSelection, formatUnavailable, formatWholeGraph, hiddenToolbar, keyboardLinks, onSelectionCommand, openLinkMenu, pasteClipboard, refreshNodes, removeGraphElements, selectedBreakableIds, zoomTo],
  );
  /**
   * Open Documentation for Selection (F1 by default): the first selected node's page. Returns null when the key is
   * not that command, else whether a page opened.
   */
  const openSelectionDocumentation = useCallback((event: KeyboardEvent): boolean | null => {
    const options = docsHost?.selectionKey(event);
    if (!docsHost || !options) return null;
    if (event.repeat) return false;
    const first = graphStateRef.current.nodes.find((node) => node.selected);
    const target = first ? docsTargetOfNode(first.id) : null;
    if (!target || !docsHost.canOpen(target)) return false;
    docsHost.open(target, options);
    return true;
  }, [docsHost, docsTargetOfNode]);
  const commandRef = useRef({ readOnly, bindings: keybinds, run: runGraphCommand, docs: openSelectionDocumentation });
  useLayoutEffect(() => {
    commandRef.current = { readOnly, bindings: keybinds, run: runGraphCommand, docs: openSelectionDocumentation };
  });

  // React Flow's own delete key listens on the whole document, so hidden tabs
  // and other panels' keys deleted this graph's selection. Only the graph last
  // pressed or focused reacts to Copy, Paste, Duplicate and Delete; keys typed
  // into a text field, menu or foreign dialog keep their meaning, and protected
  // nodes stay. Deleting takes the selected nodes, their wires and the selected
  // wires in one graph change. The listener reads everything through refs, so
  // a host re-render never un-engages the graph. The commands for a whole graph
  // (`LAST_USED_GRAPH_COMMANDS`) also reach it from a panel used since.
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root) return;
    let engaged = false;
    const inside = (target: EventTarget | null) => target instanceof Node && root.contains(target);
    const engage = () => {
      engaged = true;
      lastUsedGraph.canvas = root;
    };
    const onPointerDown = (event: PointerEvent) => {
      if (inside(event.target)) engage();
      else engaged = false;
    };
    const onFocusIn = (event: FocusEvent) => { if (inside(event.target)) engage(); };
    // The steps so far of a shortcut that has more.
    let pending: KeyChord | null = null;
    let pendingTimer: ReturnType<typeof setTimeout> | undefined;
    const waitForStep = (steps: KeyChord | null) => {
      clearTimeout(pendingTimer);
      pending = steps;
      if (steps) pendingTimer = setTimeout(() => { pending = null; }, KEY_SEQUENCE_TIMEOUT_MS);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const { readOnly: locked, bindings, run, docs } = commandRef.current;
      if (event.defaultPrevented || event.isComposing) return;
      // Breakpoints, the view and documentation are not graph data, so a read-only canvas still takes their keys.
      const press = graphKeyPress(event, bindings, pending, (command) =>
        (engaged || LAST_USED_GRAPH_COMMANDS.has(command)) && (!locked || READ_ONLY_GRAPH_COMMANDS.has(command)));
      if (!press) return;
      if (!engaged && (lastUsedGraph.canvas !== root || (!press.command && !press.pending))) return;
      if (event.key === "Escape" && cutToolRef.current) {
        if (event.target instanceof Element && event.target.closest(KEY_EXEMPT_TARGETS)) return;
        if (!root.isConnected || !(root.checkVisibility?.() ?? true)) return;
        // Claimed, so the editor's Escape that stops Play waits for the next press.
        event.preventDefault();
        leaveGraphCutLinks();
        return;
      }
      if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
        // The menu a right-click on the focused node opens, under its top left corner.
        const node = event.target instanceof Element && event.target.matches(".react-flow__node") && inside(event.target) ? event.target : null;
        if (!node) return;
        event.preventDefault();
        const { left, top } = node.getBoundingClientRect();
        node.firstElementChild?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: left + 8, clientY: top + 8 }));
        return;
      }
      if (event.target instanceof Element) {
        if (event.target.closest(KEY_EXEMPT_TARGETS)) return;
        const dialog = event.target.closest('[role="dialog"], [role="alertdialog"]');
        if (dialog && !dialog.contains(root)) return;
      }
      if (!root.isConnected || !(root.checkVisibility?.() ?? true)) return;
      // A held key runs its command once, and neither goes on in a shortcut nor abandons it.
      if (event.repeat && (pending || press.pending || press.command)) {
        event.preventDefault();
        return;
      }
      waitForStep(press.pending);
      if (press.pending) {
        event.preventDefault();
        return;
      }
      // The documentation key is the graph's even with nothing to open: the browser's own Help is never wanted here.
      if (press.command ? run(press.command) : docs(event) !== null) event.preventDefault();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("keydown", onKeyDown);
    const onBlur = () => waitForStep(null);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      waitForStep(null);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("keydown", onKeyDown);
      if (lastUsedGraph.canvas === root) lastUsedGraph.canvas = null;
    };
  }, []);


  // Copy, Paste, Duplicate, Delete, Connect to, Disconnect, Break Links and Refresh Node, with their keys. All act
  // on the selection but the two lists, which are for the node the menu opened on.
  const graphItems = useCallback(
    (currentNodes: CanvasNode[], currentEdges: Edge[], nodeId: string): NestedMenuItem[] => {
      const selectedIds = new Set(
        currentNodes.filter((node) => node.selected).map((node) => node.id),
      );
      const editable = currentNodes.some(
        (node) => node.selected && !isProtectedNode(node),
      );
      // The menu resolves when it opens, so this is the pointer that opened it.
      const openedBy = lastPointerRef.current;
      const canPaste = (clipboard.read()?.nodes ?? []).some(
        (node) => !isProtectedNode(node),
      );
      const hasLinks =
        currentEdges.some((edge) => edge.selected) ||
        edgesTouchingNodes(currentEdges, selectedIds).length > 0;
      const items: NestedMenuItem[] = [];
      if (!hiddenToolbar.has("copy")) {
        items.push({
          id: "copy",
          label: "Copy",
          shortcut: keybinds.copy[0],
          disabled: !editable,
          onSelect: () => { copySelection(); },
        });
      }
      if (!hiddenToolbar.has("paste")) {
        items.push({
          id: "paste",
          label: "Paste",
          shortcut: keybinds.paste[0],
          disabled: !canPaste,
          // Where a mouse opened the menu; a touch or pen hold pastes at the view centre.
          onSelect: () => { pasteClipboard(openedBy); },
        });
      }
      if (!duplicateHidden) {
        items.push({
          id: "duplicate",
          label: "Duplicate",
          shortcut: keybinds.duplicate[0],
          disabled: !editable,
          onSelect: () => { duplicateSelection(); },
        });
      }
      if (!hiddenToolbar.has("delete")) {
        items.push({
          id: "delete",
          label: "Delete",
          shortcut: keybinds.delete[0],
          variant: "destructive",
          disabled: !editable,
          onSelect: deleteSelection,
        });
      }
      const linkItems: NestedMenuItem[] = [];
      const opened = keyboardLinks ? currentNodes.find((node) => node.id === nodeId) : undefined;
      if (opened && hasSerializedPins(opened.data) && opened.data.__pins.length > 0) {
        linkItems.push(
          {
            id: "connect-to",
            label: "Connect to…",
            shortcut: keybinds.connectTo[0],
            disabled: isDisabledNode(opened),
            onSelect: () => { openLinkMenu("connect", nodeId); },
          },
          {
            id: "disconnect",
            label: "Disconnect…",
            disabled: edgesTouchingNodes(currentEdges, new Set([nodeId])).length === 0,
            onSelect: () => { openLinkMenu("disconnect", nodeId); },
          },
        );
      }
      if (!hiddenToolbar.has("breakLinks")) {
        linkItems.push({
          id: "break-links",
          label: "Break Links",
          shortcut: keybinds.breakLinks[0],
          disabled: !hasLinks,
          onSelect: () => { breakSelectionLinks(); },
        });
      }
      if (items.length > 0) {
        items.push({ type: "separator", id: hiddenToolbar.has("breakLinks") ? "refresh-node-separator" : "break-links-separator" });
      }
      items.push(...linkItems, refreshMenuItem([...selectedIds]));
      return items;
    },
    [
      breakSelectionLinks,
      clipboard,
      keybinds,
      copySelection,
      deleteSelection,
      duplicateHidden,
      duplicateSelection,
      hiddenToolbar,
      keyboardLinks,
      openLinkMenu,
      pasteClipboard,
      refreshMenuItem,
    ],
  );

  // The menu of a script-style node. A press on an unselected node replaces the
  // selection first, like a tap; on a selected node the group stays. Everything
  // reads the graph ref, because the items are built before the next render.
  const resolveNodeMenu = useCallback(
    (nodeId: string): NestedMenuItem[] => {
      let { nodes: currentNodes, edges: currentEdges } = graphStateRef.current;
      const target = currentNodes.find((node) => node.id === nodeId);
      if (!target) return [];
      if (!target.selected) {
        currentNodes = currentNodes.map((node) =>
          Boolean(node.selected) === (node.id === nodeId)
            ? node
            : { ...node, selected: node.id === nodeId },
        );
        currentEdges = withoutEdgeSelection(currentEdges);
        graphStateRef.current = { nodes: currentNodes, edges: currentEdges };
        setNodes(currentNodes);
        setEdges(currentEdges);
      }
      const hostItems = contextMenuItemsForNode?.(nodeId) ?? [];
      // Breakpoint items act on the selection's nodes that can have one; breakpoints are not graph
      // data, so a read-only canvas keeps them.
      const breakpointItems = breakpoints && nodeCanBreak(breakpoints, nodeId, target.data)
        ? breakpointMenuItems(
          breakpoints,
          currentNodes.filter((node) => node.selected && nodeCanBreak(breakpoints, node.id, node.data)).map((node) => node.id),
          nodeId,
          keybinds,
        )
        : [];
      const docsItem = documentationMenuItem(docsHost, docsTargetOfNode(nodeId));
      const groups = [hostItems, breakpointItems, docsItem ? [docsItem] : []];
      if (!readOnly) groups.push(graphItems(currentNodes, currentEdges, nodeId));
      return joinMenuGroups(groups);
    },
    [
      breakpoints,
      keybinds,
      contextMenuItemsForNode,
      docsHost,
      docsTargetOfNode,
      graphItems,
      readOnly,
    ],
  );
  // The menu of a script-style pin: a header naming its shown type (a resolved wildcard's), then Break
  // Links (when it has wires and the graph is editable), then the host's items. It leaves the selection alone.
  const resolvePinMenu = useCallback(
    (nodeId: string, pinId: string): NestedMenuItem[] => {
      const type = pinTypeText(graphStateRef.current.nodes, pinDisplayTypesRef.current, nodeId, pinId, pinTypeNames);
      const header: NestedMenuItem[] = type !== undefined ? [{ type: "label", id: "pin-type", label: type }] : [];
      const builtIn: NestedMenuItem[] = [];
      if (!readOnly && !hiddenToolbar.has("breakLinks") && pinLinkIds(nodeId, pinId).size > 0) {
        builtIn.push({
          id: "break-pin-links",
          label: "Break Links",
          onSelect: () => { removeGraphElements(new Set(), pinLinkIds(nodeId, pinId)); },
        });
      }
      const actions = joinMenuGroups([builtIn, contextMenuItemsForPin?.(nodeId, pinId) ?? []]);
      return actions.length > 0 && header.length > 0
        ? [...header, { type: "separator", id: "pin-type-separator" }, ...actions]
        : [...header, ...actions];
    },
    [contextMenuItemsForPin, hiddenToolbar, pinLinkIds, pinTypeNames, readOnly, removeGraphElements],
  );

  // A pin's menu, opened by a right-click or a touch hold on its glyph or name, claims the gesture
  // that opened it: a wire XYFlow began for that press ends with no action, one it has yet to begin
  // never starts, and the release click neither picks a tap-to-connect pin nor selects the node.
  // The claim lasts until the next press (`pinMenuGestureRef`).
  const claimPinMenuGesture = useCallback(() => {
    pinMenuGestureRef.current = true;
    const session = connectDragRef.current;
    if (session && !session.connectEndHandled) endConnectSession(session);
  }, [endConnectSession]);
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root) return;
    const onPointerDown = () => { pinMenuGestureRef.current = false; };
    const onClick = (event: MouseEvent) => {
      if (!pinMenuGestureRef.current) return;
      pinMenuGestureRef.current = false;
      event.stopPropagation();
      event.preventDefault();
    };
    root.addEventListener("pointerdown", onPointerDown, true);
    root.addEventListener("click", onClick, true);
    return () => {
      root.removeEventListener("pointerdown", onPointerDown, true);
      root.removeEventListener("click", onClick, true);
    };
  }, []);

  const resolveMenuAt = useCallback(
    (nodeId: string, target: EventTarget | null): { items: NestedMenuItem[]; pinCell?: Element } => {
      const pin = pinMenuTargetOf(target);
      if (pin && pin.nodeId === nodeId) {
        // Every pin has a menu: at least its type header.
        const items = resolvePinMenu(nodeId, pin.pinId);
        if (items.length > 0) {
          claimPinMenuGesture();
          return { items, pinCell: pin.cell };
        }
      }
      // A read-only canvas with nothing for nodes neither opens a node menu nor moves the selection.
      if (readOnly && !contextMenuItemsForNode && !breakpoints && !docsGraph) return { items: [] };
      return { items: resolveNodeMenu(nodeId) };
    },
    [breakpoints, claimPinMenuGesture, contextMenuItemsForNode, docsGraph, readOnly, resolveNodeMenu, resolvePinMenu],
  );
  const nodeMenu = useMemo(
    () => ({
      // Always: a pin's menu names its type even on a read-only canvas.
      enabled: true,
      resolve: resolveMenuAt,
    }),
    [resolveMenuAt],
  );


  const clearSelection = useCallback(() => {
    setNodes((current) =>
      current.map((node) => ({ ...node, selected: false })),
    );
    setEdges(withoutEdgeSelection);
  }, []);

  const handlePaneClick = useCallback(
    (event: React.MouseEvent) => {
      if (skipPaneClickRef.current) {
        skipPaneClickRef.current = false;
        return;
      }
      // With a pin chosen to connect, a tap on the empty canvas only drops it.
      if (!readOnly && pendingPinRef.current) {
        dropChosenPin();
        return;
      }
      clearSelection();
      onEmptyCanvasClickRef.current?.();
      const now = event.timeStamp;
      if (now - lastPaneTapRef.current < doubleTapWindowMs() && !readOnly && !cutToolRef.current) {
        const point = { x: event.clientX, y: event.clientY };
        setPendingConnect({ position: screenToFlowPosition(point) });
        setPaletteAnchor(point);
        setPaletteFull(false);
        setPaletteOpenState(true);
        // A tap soon after starts a double-tap of its own: it must not open the menu before its second press comes.
        lastPaneTapRef.current = -Infinity;
        return;
      }
      lastPaneTapRef.current = now;
    },
    [
      clearSelection,
      dropChosenPin,
      readOnly,
      screenToFlowPosition,
    ],
  );

  const handlePaneContextMenu = useCallback(
    (event: {
      preventDefault: () => void;
      clientX: number;
      clientY: number;
      target?: EventTarget | null;
    }) => {
      event.preventDefault();
      if (readOnly) return;
      if (
        event.target instanceof Element &&
        event.target.closest(".react-flow__node")
      ) {
        return;
      }
      // Empty canvas always offers Add Node, whatever is selected; node actions live on the node's own menu.
      if (paletteNodes && paletteNodes.length > 0) {
        const point = { x: event.clientX, y: event.clientY };
        setPendingConnect({ position: screenToFlowPosition(point) });
        setPaletteAnchor(point);
        setPaletteFull(false);
        setPaletteOpenState(true);
      }
    },
    [
      paletteNodes,
      readOnly,
      screenToFlowPosition,
    ],
  );

  const screenToFlowPositionRef = useRef(screenToFlowPosition);
  const pinCompatibilityRef = useRef(pinCompatibility);
  const readOnlyRef = useRef(readOnly);
  const connectEndModeRef = useRef(connectEndMode);
  useLayoutEffect(() => {
    screenToFlowPositionRef.current = screenToFlowPosition;
    pinCompatibilityRef.current = pinCompatibility;
    readOnlyRef.current = readOnly;
    connectEndModeRef.current = connectEndMode;
  });

  useEffect(() => {
    if (!onCanvasApi) return;
    onCanvasApi(
      createGraphCanvasDropApi(
        wrapperRef.current,
        (point) => screenToFlowPositionRef.current(point),
        () => graphStateRef.current.nodes,
        {
          move: (clientX, clientY, pin) => valueDragRef.current.move(clientX, clientY, pin),
          drop: (clientX, clientY, node, pinId) => valueDragRef.current.drop(clientX, clientY, node, pinId),
          end: () => valueDragRef.current.end(),
        },
      ),
    );
    return () => onCanvasApi(null);
  }, [onCanvasApi]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    // In Cut Links, the pane drag is a blade: what its path crosses is marked and cut as
    // one graph change on release. Everything is imperative, so the drag renders nothing.
    let swipe: {
      last: { x: number; y: number };
      trail: string[];
      targets: Map<string, CutTarget>;
      marked: Element[];
    } | null = null;
    const endSwipe = () => {
      if (!swipe) return;
      for (const element of swipe.marked) element.removeAttribute("data-cut-pending");
      swipe = null;
      const trail = cutTrailRef.current;
      trail?.setAttribute("points", "");
      trail?.closest("div")?.setAttribute("hidden", "");
    };
    const swipeHit = (x: number, y: number) => {
      if (!swipe || typeof document.elementFromPoint !== "function") return;
      const element = document.elementFromPoint(x, y);
      if (!element || !wrapper.contains(element)) return;
      const target = cutTargetOf(element);
      if (!target) return;
      if (target.kind === "node") {
        const node = graphStateRef.current.nodes.find((entry) => entry.id === target.nodeId);
        if (!isRerouteNodeData(node?.data)) return;
      }
      const key =
        target.kind === "edge"
          ? `edge:${target.edgeId}`
          : target.kind === "pin"
            ? `pin:${target.nodeId}:${target.pinId}`
            : `node:${target.nodeId}`;
      if (swipe.targets.has(key)) return;
      swipe.targets.set(key, target);
      const marked =
        target.kind === "edge"
          ? element.closest("[data-cut-edge-id], .react-flow__edge")
          : target.kind === "pin"
            ? element.closest(".react-flow__handle")
            : element.closest(".react-flow__node");
      if (marked) {
        marked.setAttribute("data-cut-pending", "");
        swipe.marked.push(marked);
      }
    };
    const swipeTo = (point: { x: number; y: number }) => {
      if (!swipe) return;
      const from = swipe.last;
      const steps = Math.max(1, Math.ceil(Math.hypot(point.x - from.x, point.y - from.y) / CUT_SWIPE_STEP_PX));
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        swipeHit(from.x + (point.x - from.x) * t, from.y + (point.y - from.y) * t);
      }
      swipe.last = point;
      const origin = wrapper.getBoundingClientRect();
      swipe.trail.push(`${point.x - origin.left},${point.y - origin.top}`);
      const trail = cutTrailRef.current;
      trail?.setAttribute("points", swipe.trail.join(" "));
      trail?.closest("div")?.removeAttribute("hidden");
    };
    const handle = attachGraphPaneMarquee(wrapper, {
      // Shift, which adds a tapped node to the selection, draws the box without the hold.
      arming: (press) => marqueeArmingRef.current === "hold" && (press as PointerEvent).shiftKey ? "immediate" : marqueeArmingRef.current,
      onArmedChange: setMarqueeArmed,
      onMarqueePoint: (point, startClient) => {
        if (!swipe) {
          if (!cutToolRef.current) return;
          const origin = wrapper.getBoundingClientRect();
          swipe = {
            last: startClient,
            trail: [`${startClient.x - origin.left},${startClient.y - origin.top}`],
            targets: new Map(),
            marked: [],
          };
        }
        swipeTo(point);
      },
      onMarqueeRect: (rect) => {
        if (rect && swipe) return;
        // A drag that ends without a release (a second finger) cuts nothing.
        if (!rect) endSwipe();
        setMarqueeScreen(rect);
      },
      onMarqueeEnd: (startClient, endClient) => {
        skipPaneClickRef.current = true;
        if (swipe) {
          swipeTo(endClient);
          const targets = [...swipe.targets.values()];
          endSwipe();
          cutTargetsRef.current(targets);
          return;
        }
        const from = screenToFlowPositionRef.current(startClient);
        const to = screenToFlowPositionRef.current(endClient);
        const ids = new Set(
          nodesIntersectingMarquee(
            graphStateRef.current.nodes,
            flowRectFromPoints(from, to),
          ),
        );
        setNodes((current) =>
          current.map((node) => ({
            ...node,
            selected: ids.has(node.id),
          })),
        );
        setEdges(withoutEdgeSelection);
      },
    });
    return () => handle.dispose();
  }, []);

  useEffect(attachGraphDragClickRelease, []);
  useEffect(() => (wrapperRef.current ? attachNodeTouchSlop(wrapperRef.current) : undefined), []);

  // Pan: a drag that starts on a node, a pin, a wire or a knot pans too (empty pane pans in every mode).
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const handle = attachGraphPanDrag(wrapper, {
      active: () => panDragActiveRef.current,
      panBy: (delta) => void storeApi.getState().panBy(delta),
    });
    return () => handle.dispose();
  }, [storeApi]);

  // Two fingers pinch and pan wherever they land, nodes, pins and wires included. The second
  // finger cancels what the first began: a wire ends with no action, and a node drag puts its
  // nodes back where they began and saves nothing.
  const startTouchPinch = useCallback(() => {
    touchPinchRef.current = true;
    const session = connectDragRef.current;
    if (session && !session.connectEndHandled) endConnectSession(session);
    cancelProximityConnections();
    const drag = nodeDragRef.current;
    if (!drag || drag.cancelled) return;
    drag.cancelled = true;
    // XYFlow's drag would keep auto-panning toward the edge its finger was near.
    drag.autoPan = storeApi.getState().autoPanOnNodeDrag;
    storeApi.setState({ autoPanOnNodeDrag: false });
    setNodes((current) =>
      current.map((node) => {
        const origin = drag.origin.get(node.id);
        return origin ? { ...node, position: origin, dragging: false } : node;
      }),
    );
    restoreShakenWires();
  }, [cancelProximityConnections, endConnectSession, restoreShakenWires, storeApi]);
  const endTouchPinch = useCallback(() => {
    touchPinchRef.current = false;
    // XYFlow ends the drag on the release this pinch let through; one it never ends is dropped here.
    const drag = nodeDragRef.current;
    if (!drag?.cancelled) return;
    setTimeout(() => {
      if (nodeDragRef.current !== drag) return;
      nodeDragRef.current = null;
      storeApi.setState({ autoPanOnNodeDrag: drag.autoPan });
    }, 0);
  }, [storeApi]);
  const touchPinchCallbacksRef = useRef({ start: startTouchPinch, end: endTouchPinch });
  useLayoutEffect(() => {
    touchPinchCallbacksRef.current = { start: startTouchPinch, end: endTouchPinch };
  });
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const handle = attachGraphTouchPinch(wrapper, {
      getViewport: () => {
        const [x, y, zoom] = storeApi.getState().transform;
        return { x, y, zoom };
      },
      setViewport: (viewport) => void setViewport(viewport),
      limits: () => {
        const { minZoom, maxZoom } = storeApi.getState();
        return { minZoom, maxZoom };
      },
      onStart: () => touchPinchCallbacksRef.current.start(),
      onEnd: () => touchPinchCallbacksRef.current.end(),
    });
    return () => handle.dispose();
  }, [setViewport, storeApi]);

  useEffect(() => {
    const onMove = (event: Event) => {
      // XYFlow starts a wire from inside a move this capture listener has already seen.
      const moved = clientPoint(event as MouseEvent | TouchEvent);
      if (moved) lastMovePointRef.current = moved;
      const session = connectDragRef.current;
      if (!session) return;
      if (
        connectEventPointerId(event as MouseEvent | TouchEvent) !==
        session.pointerId
      ) {
        return;
      }
      const point = clientPoint(event as MouseEvent | TouchEvent);
      if (point) session.pointer = point;
    };

    // XYFlow drags pins with touch events and never sees `touchcancel`: from the press on, moved or not, it would hold
    // the drag until some later release, and draw it again beside a wire started before one. Once the system has taken
    // every touch, a release of its own ends it here; the session has ended, so nothing connects.
    let pinTouched = false;
    const onPinTouchStart = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".react-flow__handle") && wrapperRef.current?.contains(event.target)) pinTouched = true;
    };
    const onTouchEnd = (event: Event) => {
      if ((event as TouchEvent).touches.length === 0) pinTouched = false;
    };
    const onTouchCancel = (event: Event) => {
      const { changedTouches, touches } = event as TouchEvent;
      const session = connectDragRef.current;
      const taken = touches.length === 0 || Array.from(changedTouches).some((touch) => touch.identifier === session?.pointerId);
      if (session && !session.connectEndHandled && taken) endConnectSession(session);
      if (!pinTouched || touches.length > 0) return;
      pinTouched = false;
      document.dispatchEvent(new MouseEvent("mouseup"));
    };

    const onSecondaryPointerDown = (event: Event) => {
      const session = connectDragRef.current;
      if (!session || session.connectEndHandled || readOnlyRef.current) return;
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(".react-flow")) {
        return;
      }
      const eventPointerId = connectEventPointerId(
        event as MouseEvent | TouchEvent,
      );
      if (eventPointerId === session.pointerId) return;
      event.preventDefault();
      const cancelRubberBand = () => {
        skipPaneClickRef.current = true;
        endConnectSession(session);
      };
      if (
        shouldCancelConnectionOnSecondaryPointer({
          connectionActive: true,
          dragPointerId: session.pointerId,
          eventPointerId,
          mode: connectEndModeRef.current,
        })
      ) {
        cancelRubberBand();
        return;
      }
      const pin = pinOnNode(
        graphStateRef.current.nodes,
        session.nodeId,
        session.pinId,
      );
      if (!pin) return;
      const connection = storeApi.getState().connection;
      const pointer = connectDragClientPoint(session, {
        inProgress: connection.inProgress,
        pointer: connection.inProgress ? connection.pointer : null,
      }, wrapperRef.current ?? document);
      // The release's own decision, snap pins included: a second pointer cancels exactly where a
      // release would open Add Node, and a release that would snap-connect keeps the wire.
      const root = wrapperRef.current ?? document;
      const located = screenPinsForSafeRefs(
        root,
        collectDisplayConnectPins(
          graphStateRef.current.nodes,
          session.nodeId,
          pin,
          displayTypeLookup(pinDisplayTypesRef.current),
          pinCompatibilityRef.current,
        ),
      );
      const inAddNodeZone = connectEndAction(
        connectEndDecisionAt(
          root,
          pointer,
          { nodeId: session.nodeId, pinId: session.pinId },
          Boolean(connection.inProgress && connection.toHandle),
          located,
          storeApi.getState().transform[2],
        ),
        connectEndModeRef.current,
      ) === "add-node";
      if (
        !shouldCancelConnectOnSecondaryPointer({
          connectionActive: true,
          dragPointerId: session.pointerId,
          eventPointerId,
          inAddNodeZone,
        })
      ) {
        return;
      }
      cancelRubberBand();
    };

    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("mousemove", onMove, true);
    document.addEventListener("touchmove", onMove, { capture: true, passive: true });
    document.addEventListener("pointerdown", onSecondaryPointerDown, true);
    document.addEventListener("touchstart", onSecondaryPointerDown, {
      capture: true,
      passive: false,
    });
    document.addEventListener("touchstart", onPinTouchStart, { capture: true, passive: true });
    document.addEventListener("touchend", onTouchEnd, true);
    document.addEventListener("touchcancel", onTouchCancel, true);
    return () => {
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("touchmove", onMove, true);
      document.removeEventListener("pointerdown", onSecondaryPointerDown, true);
      document.removeEventListener("touchstart", onSecondaryPointerDown, true);
      document.removeEventListener("touchstart", onPinTouchStart, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("touchcancel", onTouchCancel, true);
    };
  }, [endConnectSession, storeApi]);

  // Stable: what a render shows reads `usePinDisplayType` (one pin's type); the wire being drawn
  // reads the latest types here.
  const pinDisplayType = useCallback(
    (nodeId: string, pinId: string) =>
      pinDisplayTypesRef.current.get(pinTypeKey(nodeId, pinId)),
    [],
  );

  const styledEdges = useMemo(
    () => dimReplacedEdges(styleFlowEdges(edges, pinNodes, pinDisplayTypes), proximityReplaced),
    [edges, pinNodes, pinDisplayTypes, proximityReplaced],
  );
  // A preview wire is as thick as the wire it would become (exec or data width).
  const proximityPreviews = useMemo(
    () =>
      styleFlowEdges(
        proximityPaths.map(({ connection }) => ({
          ...connection,
          id: createEdgeId(connection.source, connection.sourceHandle, connection.target, connection.targetHandle),
        })),
        pinNodes,
        pinDisplayTypes,
      ).map((edge, index) => ({
        id: edge.id,
        path: proximityPaths[index]!.path,
        strokeWidth: edge.style?.strokeWidth,
      })),
    [proximityPaths, pinNodes, pinDisplayTypes],
  );
  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = wrapperRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const read = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      setHostSize((prev) => {
        if (width <= 0 || height <= 0) return prev;
        if (prev.width === width && prev.height === height) return prev;
        return { width, height };
      });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Tab walks the nodes in reading order, and never a wire: a node's Disconnect list removes its links. A node that
  // is next but far from the view is mounted first (`keepIds`) and takes the focus once it is measured.
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root || !nodesFocusable) return;
    return attachGraphTabOrder(root, {
      order: () =>
        readingOrder(
          graphStateRef.current.nodes
            .filter((node) => node.hidden !== true)
            .map((node) => ({ id: node.id, position: node.position, height: graphNodeSize(node).height })),
        ).map((node) => node.id),
      reveal: (id, end) => setTabTarget({ id, end }),
    });
  }, [nodesFocusable]);
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root || !tabTarget) return;
    // React Flow centres a node that takes the focus outside the view, but takes one it has just mounted for visible
    // until its handles are measured, and the canvas would unmount it again.
    const node = graphStateRef.current.nodes.find((entry) => entry.id === tabTarget.id);
    const view = canvasViewInFlow(root, screenToFlowPosition)?.rect;
    const { width, height } = node ? graphNodeSize(node) : { width: 0, height: 0 };
    const inView = node && view && node.position.x >= view.x && node.position.y >= view.y &&
      node.position.x + width <= view.x + view.width && node.position.y + height <= view.y + view.height;
    if (node && !inView) {
      void setCenter(node.position.x + width / 2, node.position.y + height / 2, { zoom: storeApi.getState().transform[2] });
    }
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      // A field inside it that took the focus itself, such as the new node's name, keeps it.
      const own = graphNodeElement(root, tabTarget.id);
      const inside = own !== null && own !== document.activeElement && own.contains(document.activeElement);
      if (inside || focusGraphNode(root, tabTarget.id, tabTarget.end) || ++tries > TAB_REVEAL_FRAMES) setTabTarget(null);
      else frame = requestAnimationFrame(attempt);
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [screenToFlowPosition, setCenter, storeApi, tabTarget]);
  // The node a wire is dragged from stays mounted while the wire pans it out of view: a touch's moves and
  // release go to the pin it started on, and never reach XYFlow's document listeners once that pin is unmounted.
  const connectingNodeId = useStore((state) =>
    state.connection.inProgress ? state.connection.fromNode.id : null,
  );
  const keepIds = useMemo(() => {
    const ids = new Set<string>();
    if (connectingNodeId) ids.add(connectingNodeId);
    if (focusedNodeId) ids.add(focusedNodeId);
    if (selectedNodeId) ids.add(selectedNodeId);
    // The node being renamed keeps its field, and its focus, while it is scrolled away.
    if (renamingNodeId) ids.add(renamingNodeId);
    // The node Tab goes to next is mounted wherever it is, so it can take the focus.
    if (tabTarget) ids.add(tabTarget.id);
    if (selectionKey !== "") {
      for (const id of selectionKey.split("\0")) ids.add(id);
    }
    return [...ids];
  }, [connectingNodeId, focusedNodeId, renamingNodeId, selectedNodeId, selectionKey, tabTarget]);
  // The mounted nodes and edges follow the pan/zoom transform, but the editor renders
  // again only when that set changes, not on every pan or zoom frame.
  const visibleInputs = useRef<VisibleGraphInputs | null>(null);
  const visibleGraph = useStore((state) => {
    const [x, y, zoom] = state.transform;
    const last = visibleInputs.current;
    if (
      last &&
      last.nodes === nodes &&
      last.edges === styledEdges &&
      last.keepIds === keepIds &&
      last.gesture === viewportGesture &&
      cullStillHolds(last, { x, y, zoom, width: hostSize.width, height: hostSize.height }, last.hold)
    ) {
      // No node can have crossed the culling box's edge since the last cull: the same set.
      return last.result;
    }
    const { hold, near, ...culled } = selectVisibleGraphElements(
      nodes,
      styledEdges,
      { x, y, zoom, width: hostSize.width, height: hostSize.height },
      GRAPH_VIRTUALIZE_OVERSCAN_PX,
      keepIds,
      last?.near ?? new Set(),
      viewportGesture ? GRAPH_VIRTUALIZE_GESTURE_KEEP_PX : GRAPH_VIRTUALIZE_KEEP_OVERSCAN_PX,
      GRAPH_VIRTUALIZE_MAX_MARGIN_FLOW,
      viewportGesture ? GRAPH_VIRTUALIZE_GESTURE_MAX_MARGIN_FLOW : undefined,
    );
    // A list whose entries did not change keeps its array: ReactFlow rebuilds its wire lookup and runs every
    // mounted element's selector for each new `edges` (or `nodes`) array, as on every frame of a node drag.
    const previous = last?.result;
    const result = previous ? stableVisibleGraph(previous, culled) : culled;
    visibleInputs.current = {
      nodes,
      edges: styledEdges,
      keepIds,
      width: hostSize.width,
      height: hostSize.height,
      x,
      y,
      zoom,
      hold,
      near,
      gesture: viewportGesture,
      result,
    };
    return result;
  }, sameVisibleGraph);
  const virtualize = hostSize.width > 0 && hostSize.height > 0;
  const canvasNodes = virtualize ? visibleGraph.nodes : nodes;
  const canvasEdges = virtualize ? visibleGraph.edges : styledEdges;
  const [selectNameSources] = useState(createNameSourcesSelector);
  const nameSources = selectNameSources(nodes);
  const namedNodes = useMemo(() => nameCanvasNodes(canvasNodes), [canvasNodes]);
  const namedEdges = useMemo(
    () => nameCanvasEdges(canvasEdges, nameSources),
    [canvasEdges, nameSources],
  );

  const paletteSourcePins = useMemo(() => {
    if (!pendingConnect?.pin) return undefined;
    const nodeId = pendingConnect.nodeId;
    if (!nodeId) return [pendingConnect.pin];
    const node = nodes.find((entry) => entry.id === nodeId);
    const pins = hasSerializedPins(node?.data) ? node.data.__pins : undefined;
    if (!pins?.length) {
      return [overlayPin(pendingConnect.pin, nodeId, pinDisplayTypes)];
    }
    return pins.map((pin) => overlayPin(pin, nodeId, pinDisplayTypes));
  }, [nodes, pendingConnect, pinDisplayTypes]);

  const connectionLineStyle = useMemo(() => {
    if (pendingPin) {
      const source = nodes.find((node) => node.id === pendingPin.nodeId);
      const pins = hasSerializedPins(source?.data) ? source.data.__pins : [];
      const pin = pins.find((entry) => entry.id === pendingPin.pinId);
      const display =
        pinDisplayTypes.get(pinTypeKey(pendingPin.nodeId, pendingPin.pinId)) ??
        pin?.type;
      return edgeStyleForPin(display);
    }
    if (pendingConnect?.pin) {
      const display =
        (pendingConnect.nodeId
          ? pinDisplayTypes.get(
              pinTypeKey(pendingConnect.nodeId, pendingConnect.pin.id),
            )
          : undefined) ?? pendingConnect.pin.type;
      return edgeStyleForPin(display);
    }
    return edgeStyleForPin({ kind: "exec" });
  }, [nodes, pendingConnect, pendingPin, pinDisplayTypes]);

  const onPinDefaultChange = useCallback((nodeId: string, pinId: string, value: unknown) => {
    if (pinDefaultsDisabledRef.current) return;
    const current = graphStateRef.current;
    const node = current.nodes.find((entry) => entry.id === nodeId);
    if (!node || isDisabledNode(node) || !hasSerializedPins(node.data)) return;
    const pin = node.data.__pins.find((entry) => entry.id === pinId);
    if (!pin || pin.direction !== "in" || pin.kind !== "data" || pin.reference === "required") return;
    if (current.edges.some((edge) => edge.target === nodeId && edge.targetHandle === pinId)) return;
    const type = pinDisplayTypesRef.current.get(pinTypeKey(nodeId, pinId)) ?? pin.type;
    const normalized = inlinePinDefaultStorageValue({ ...pin, type }, node.data, value);
    if (normalized === undefined) return;
    const next = current.nodes.map((entry) => entry.id === nodeId
      ? { ...entry, data: { ...entry.data, [pinDefaultPropertyKey(pinId)]: normalized } } : entry);
    graphStateRef.current = { ...current, nodes: next };
    setNodes(next);
    emitChange(next, current.edges);
  }, [emitChange]);

  // Seeded with the first render's state, then kept current after each commit (below).
  const [nodeState] = useState(() => new GraphNodeStateStore({
    pendingPin, nodeErrors, pinErrorKeys, renamingNodeId, renamingNodeValue, previewedNode,
    pinDisplayTypes, connectedInputs, wiredPins, referencePins,
  }));
  const lastRawPinDisplayTypesRef = useRef(pinDisplayTypes);
  useLayoutEffect(() => {
    const current = nodeState.get();
    const nextPinDisplayTypes =
      lastRawPinDisplayTypesRef.current === pinDisplayTypes
        ? current.pinDisplayTypes
        : stablePinDisplayTypes(current.pinDisplayTypes, pinDisplayTypes);
    lastRawPinDisplayTypesRef.current = pinDisplayTypes;
    nodeState.set({
      pendingPin, nodeErrors, pinErrorKeys, renamingNodeId, renamingNodeValue, previewedNode,
      pinDisplayTypes: nextPinDisplayTypes,
      connectedInputs,
      wiredPins,
      referencePins,
    });
  });

  // React Flow hands its node handlers to every node's wrapper: a new one each render would render every node again.
  const handleNodeDoubleClick = useCallback((_event: unknown, node: CanvasNode) => {
    // A double-click that just split a wire lands on the new knot, which opens nothing.
    if (!isRerouteNodeData(node.data)) onNodeDoubleClick?.(node.id);
  }, [onNodeDoubleClick]);

  // A Math Expression formula typed on the node: the formula, its pins and the wires that follow a
  // renamed variable (or go with a removed one) are one change, so one undo step.
  const onFormulaCommit = useCallback((nodeId: string, formula: string) => {
    if (readOnlyRef.current) return;
    const current = graphStateRef.current;
    const next = editMathExpressionFormula(current.nodes, current.edges, nodeId, formula,
      (node) => typeof node.data.__nodeType === "string" ? node.data.__nodeType : (node.type ?? ""));
    if (!next) return;
    commitGraph(next.nodes, next.edges);
  }, [commitGraph]);

  const contextValue = useMemo(
    () => ({
      nodeState,
      onPinTap,
      tapToConnect: tapToConnect && !readOnly,
      onPinDefaultChange: pinDefaultsDisabled ? undefined : onPinDefaultChange,
      onFormulaCommit: readOnly ? undefined : onFormulaCommit,
      renderPinDefaultEditor,
      pinDisplayType,
      pinTypeNames,
      connectEndMode,
      pinCompatibility,
      onNavigateRequest,
      selectedAttachmentId,
      onAttachmentSelect,
      onAttachmentDoubleClick,
      contextMenuItemsForNode,
      refreshNodeMenuItems: readOnly ? undefined : refreshNodeMenuItems,
      contextMenuItemsForAttachment,
      onEdgeDoubleClick,
      nodeMenu,
      connectionRefusal,
      pinConversionLabel: pinConversion ? pinConversionLabel : undefined,
      acceptsPinDrop: pinDrop?.accepts,
      onAddPin: addPinEnabled ? addPin : undefined,
      runTrace,
      breakpoints,
      describeNode,
      nodeIcon,
      onNodeRenameCommit,
      onNodeRenameCancel,
      titleDoubleClick: hasTitleRename ? titleDoubleClick : undefined,
      connectionLineKind:
        defaultEdgeOptions.type === "animTransition" ||
        defaultEdgeOptions.type === "animTransitionBoth"
          ? ("animTransition" as const)
          : ("default" as const),
    }),
    [
      nodeState,
      onNavigateRequest,
      onPinTap,
      onPinDefaultChange,
      onFormulaCommit,
      readOnly,
      tapToConnect,
      pinDefaultsDisabled,
      renderPinDefaultEditor,
      pinDisplayType,
      pinTypeNames,
      connectEndMode,
      pinCompatibility,
      selectedAttachmentId,
      onAttachmentSelect,
      onAttachmentDoubleClick,
      contextMenuItemsForNode,
      refreshNodeMenuItems,
      contextMenuItemsForAttachment,
      onEdgeDoubleClick,
      nodeMenu,
      connectionRefusal,
      pinConversion,
      pinConversionLabel,
      pinDrop,
      addPinEnabled,
      addPin,
      runTrace,
      breakpoints,
      describeNode,
      nodeIcon,
      onNodeRenameCommit,
      onNodeRenameCancel,
      hasTitleRename,
      titleDoubleClick,
      defaultEdgeOptions.type,
    ],
  );

  const fullMenuOpen = paletteOpen && paletteFull && !readOnly;
  const toggleFullMenu = () => {
    if (fullMenuOpen) {
      setPaletteOpenState(false);
      setPendingConnect(null);
      return;
    }
    setPendingConnect(null);
    setPaletteAnchor(null);
    setPaletteFull(true);
    setPaletteOpenState(true);
  };
  const toolbarActions: GraphToolbarActionButton[] = [
    {
      id: "copy" as const,
      label: "Copy",
      shortcut: keybinds.copy[0],
      icon: <CopyIcon />,
      disabled: selectedNodes.length === 0 || selectionIsOnlyProtected,
      onClick: copySelection,
      testId: "graph-copy",
    },
    {
      id: "paste" as const,
      label: "Paste",
      shortcut: keybinds.paste[0],
      icon: <ClipboardPasteIcon />,
      disabled: !copied,
      // The pointer is on the button, not on a place in the graph.
      onClick: () => pasteClipboard(null),
      testId: "graph-paste",
    },
    {
      id: "duplicate" as const,
      label: "Duplicate",
      shortcut: keybinds.duplicate[0],
      icon: <CopyPlusIcon />,
      disabled: selectedNodes.length === 0 || selectionIsOnlyProtected,
      onClick: () => { duplicateSelection(); },
      testId: "graph-duplicate",
    },
    {
      id: "delete" as const,
      label: "Delete",
      shortcut: keybinds.delete[0],
      icon: <Trash2Icon />,
      disabled: selectedNodes.length === 0 || selectionIsOnlyProtected,
      onClick: deleteSelection,
      testId: "graph-delete",
    },
    {
      id: "breakLinks" as const,
      label: "Break Links",
      hint: "Break Links On the Selected Nodes or Blend Rule",
      shortcut: keybinds.breakLinks[0],
      icon: <UnlinkIcon />,
      disabled: !hasBreakableLinks,
      onClick: breakSelectionLinks,
      testId: "graph-break-links",
    },
    {
      id: "format" as const,
      label: "Format",
      hint: formatLayout
        ? "Format: Lays Out the Selection, Or the Whole Graph When Nothing Is Selected"
        : "Format Selection or Whole Graph: Exec Runs Left to Right, Inputs Flow In From the Left",
      icon: <WaypointsIcon />,
      disabled: formatUnavailable,
      onClick: formatSelection,
      testId: "graph-format",
      menu: [
        {
          id: "format-whole",
          label: "Format Whole Graph",
          icon: <WaypointsIcon />,
          shortcut: keybinds.format[0],
          onSelect: formatWholeGraph,
          testId: "graph-format-whole",
        },
      ],
    },
  ].filter((action) => (action.id === "duplicate" ? !duplicateHidden : !hiddenToolbar.has(action.id)));
  const toolbarOverflow = graphToolbarOverflow(
    toolbarActions.map((action) => action.id),
    toolbarRoom.width - GRAPH_TOOL_COLUMN_EDGE - GRAPH_ISLAND_INSET,
    toolbarExtra ? toolbarRoom.extra : 0,
    toolbarButtonScale,
  );

  return (
    <GraphEditorProvider value={contextValue}>
    <GraphNodeBodyContext.Provider value={renderNodeBody}>
      <div
        ref={wrapperRef}
        // Holds the focus after a press on the canvas and once Add Node closes, so the graph keeps its keys.
        tabIndex={-1}
        className="relative h-full w-full touch-manipulation outline-none"
        style={{ "--graph-pin-scale": pinScale } as CSSProperties}
        data-testid="graph-editor"
        data-connect-end-mode={connectEndMode}
        data-focused-node-id={focusedNodeId || undefined}
        data-selected-edge-id={selectedEdgeId || undefined}
        data-restore-viewport={sessionViewport ? "true" : undefined}
        data-virtualize={virtualize ? "true" : "false"}
        data-visible-node-count={String(visibleGraph.nodes.length)}
        data-readonly={readOnly ? "true" : undefined}
        data-nodes-draggable={nodesDraggable ? "true" : "false"}
        data-graph-tool={cutTool ? "cut" : undefined}
        data-graph-mode={readOnly ? undefined : toolMode}
        data-wire-drag={connectingNodeId ? "" : undefined}
      >
        {readOnly ? null : (
          <GraphToolColumn
            addNode={Boolean(paletteNodes && paletteNodes.length > 0)}
            menuOpen={fullMenuOpen}
            onToggleMenu={toggleFullMenu}
            mode={toolMode}
            onModeChange={setGraphToolMode}
            cutLinksShortcut={keybinds.toggleCutLinks[0]}
          />
        )}
        {readOnly ? null : (
          <GraphActionsIsland
            actions={toolbarActions}
            overflow={toolbarOverflow}
            extra={toolbarExtra}
            extraRef={toolbarExtraRef}
          />
        )}
        <ReactFlow
          className="graph-editor-canvas isolate z-0"
          colorMode={colorMode}
          nodes={namedNodes}
          edges={namedEdges}
          nodeTypes={knownTypes}
          edgeTypes={edgeTypes}
          // Pan never moves a node: `attachGraphPanDrag` pans from it instead.
          nodesDraggable={nodesDraggable && toolMode !== "pan"}
          nodeDragThreshold={NODE_DRAG_THRESHOLD_PX}
          nodeClickDistance={NODE_DRAG_THRESHOLD_PX}
          nodesConnectable={!readOnly}
          // Every handle routes its taps through onPinTap.
          connectOnClick={false}
          elementsSelectable
          edgesReconnectable={false}
          onlyRenderVisibleElements={false}
          onNodesChange={handleNodesChange}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onEdgesChange={handleEdgesChange}
          onConnect={handleConnect}
          onConnectStart={handleConnectStart}
          onConnectEnd={handleConnectEnd}
          // `startConnectAutoPan` pans for a dragged wire instead: XYFlow's loop outlived the pointer moves it read.
          autoPanOnConnect={false}
          onNodeClick={handleNodeClick}
          onNodeDoubleClick={handleNodeDoubleClick}
          onEdgeClick={handleEdgeClick}
          onEdgeDoubleClick={handleEdgeDoubleClick}
          isValidConnection={readOnly ? refuseConnection : isValidConnection}
          onPaneClick={handlePaneClick}
          onPaneContextMenu={handlePaneContextMenu}
          panOnDrag={!marqueeArmed}
          connectionLineStyle={connectionLineStyle}
          connectionLineComponent={GraphConnectionLine}
          defaultEdgeOptions={defaultEdgeOptions}
          connectionMode={
            connectionMode === "loose"
              ? ConnectionMode.Loose
              : connectionMode === "strict"
                ? ConnectionMode.Strict
                : undefined
          }
          deleteKeyCode={null}
          multiSelectionKeyCode={MULTI_SELECT_KEYS}
          // Unset, a held Shift would take every press for XYFlow's own selection box, a tap on a node included.
          selectionKeyCode={null}
          nodesFocusable={nodesFocusable}
          // Tab stops at nodes only: a node's Disconnect list is the keyboard's way to remove a link. A host that
          // builds its wires itself (transitions between states) has no such list, so its wires stay stops.
          edgesFocusable={nodesFocusable && connectDraggedToNode !== undefined}
          fitView={mountViewport.fitView}
          fitViewOptions={graphViewport.fitViewOptions}
          defaultViewport={mountViewport.defaultViewport}
          onMoveStart={handleMoveStart}
          onMoveEnd={handleMoveEnd}
          minZoom={graphViewport.minZoom}
          maxZoom={graphViewport.maxZoom}
          zoomOnDoubleClick={graphViewport.zoomOnDoubleClick}
          proOptions={{ hideAttribution: true }}
        >
          <GraphViewportPortal>
            <svg aria-hidden="true" width="1" height="1" style={{ position: "absolute", overflow: "visible", pointerEvents: "none" }}>
              {proximityPreviews.map(({ id, path, strokeWidth }) => (
                <path
                  key={id}
                  className="graph-proximity-preview"
                  d={path}
                  fill="none"
                  style={{ stroke: "var(--muted-foreground)", strokeWidth, opacity: 0.5, pointerEvents: "none" }}
                />
              ))}
            </svg>
          </GraphViewportPortal>
          <GraphViewportPortal>
            <GestureBoxes flag={gestureBoxes} nodes={nodes} />
          </GraphViewportPortal>
          <GraphViewportPortal>
            <ValueDropPreviewWire store={valueDropPreview} connectionLineStyle={connectionLineStyle} />
          </GraphViewportPortal>
          {paletteOpen && pendingConnect?.pin && pendingConnect.nodeId ? (
            <PendingConnectionWire
              nodeId={pendingConnect.nodeId}
              pinId={pendingConnect.pin.id}
              direction={pendingConnect.pin.direction}
              to={pendingConnect.position}
              style={connectionLineStyle}
            />
          ) : null}
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1}
            color="var(--input)"
            bgColor="var(--graph-canvas)"
          />
          <ConnectionRadiusSync wholeNodes={connectDraggedToNode !== undefined} />
          <SelectedNodeSync selectedNodeId={selectedNodeId} />
          <SelectedEdgeSync selectedEdgeId={selectedEdgeId} />
          <SelectionInViewSync />
          <HiddenMountFit enabled={mountViewport.fitView} focusedNodeId={focusedNodeId} fit={fitGraph} />
          <FocusedNodeSync
            focusedNodeId={focusedNodeId}
            focusRequest={focusRequest}
            fitViewOptions={graphViewport.focusedFitViewOptions}
          />
        </ReactFlow>
        <GraphViewportControls onFitGraph={fitGraph} inactive={fullMenuOpen} />
        {runTrace ? <GraphRunOverlay root={wrapperRef} trace={runTrace} graph={runGraph} /> : null}
        <GraphPinHint root={wrapperRef} describe={describePinHint} side={runTrace ? "bottom" : "top"} />
        {notice === null ? null : (
          // Clear of the zoom island in the bottom-left corner, and centred.
          <div className="pointer-events-none absolute inset-x-14 bottom-2.5 z-20 flex justify-center">
            <Alert
              role="status"
              className="w-auto max-w-sm shadow-md"
              data-testid="graph-notice"
            >
              <AlertDescription>{notice.message}</AlertDescription>
            </Alert>
          </div>
        )}
        {readOnly ? null : (
          <div
            data-testid="graph-cut-trail"
            className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
            aria-hidden
            hidden
          >
            <svg className="size-full">
              <polyline
                ref={cutTrailRef}
                fill="none"
                stroke="var(--destructive)"
                strokeWidth={2}
                strokeDasharray="6 4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        )}
        {marqueeScreen ? (
          <div
            data-testid="graph-marquee"
            className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
          >
            <div
              className="absolute border-2 border-dashed border-primary bg-primary/25"
              style={{
                left: `${marqueeScreen.x}px`,
                top: `${marqueeScreen.y}px`,
                width: `${marqueeScreen.width}px`,
                height: `${marqueeScreen.height}px`,
              }}
            />
          </div>
        ) : null}
        {readOnly ? null : (
          // The full Add Node menu fills the graph beside the tool column, never the window.
          <div
            ref={paletteHostRef}
            className="pointer-events-none absolute z-40"
            style={{ top: GRAPH_ISLAND_INSET, right: GRAPH_ISLAND_INSET, bottom: GRAPH_ISLAND_INSET, left: GRAPH_TOOL_COLUMN_EDGE }}
            data-testid="graph-add-node-menu-area"
          />
        )}
        {readOnly ? null : (
        <NodePalette
          open={paletteOpen}
          onOpenChange={(next) => {
            setPaletteOpenState(next);
            if (!next) setPendingConnect(null);
          }}
          onBack={pendingConnect?.listed && (() => {
            const { listed } = pendingConnect;
            setPaletteOpenState(false);
            setPendingConnect(null);
            setLinkMenu(listed!);
          })}
          paletteNodes={paletteNodes}
          documentationGraph={docsGraph}
          nodeIcon={nodeIcon}
          filterPin={
            pendingConnect?.pin
              ? pendingConnect.nodeId
                ? overlayPin(
                    pendingConnect.pin,
                    pendingConnect.nodeId,
                    pinDisplayTypes,
                  )
                : pendingConnect.pin
              : null
          }
          pinCompatibility={pinCompatibility}
          classesRelated={classesRelated}
          sourcePins={paletteSourcePins}
          rankPinSuggestions={rankPinSuggestions}
          learnedScores={learnedScores}
          onAddNode={handleAddPaletteNode}
          anchor={paletteAnchor}
          presentation={paletteFull ? "panel" : "popup"}
          container={paletteHostRef}
          focusHost={wrapperRef}
        />
        )}
        {keyboardLinks ? (
          <GraphLinkMenu
            request={linkMenu}
            onRequestChange={setLinkMenu}
            nodes={linkMenuNodes}
            edges={edges}
            accepts={isValidConnection}
            conversionLabel={pinConversion ? pinConversionLabel : undefined}
            groups={!hiddenToolbar.has("breakLinks")}
            onConnect={connectFromLinkMenu}
            onAddNode={paletteNodes?.length ? addNodeFromLinkMenu : undefined}
            onDisconnect={disconnectFromLinkMenu}
            anchor={linkMenuAnchor}
            focusHost={linkMenuOriginRef}
          />
        ) : null}
      </div>
      {/* After the root, whose ref is attached only once its own subtree's layout effects have run. */}
      <GraphDetailSync rootRef={wrapperRef} nodeCount={nodes.length} gesture={viewportGesture} gestureStartZoom={gestureStartZoomRef} boxes={gestureBoxes} />
    </GraphNodeBodyContext.Provider>
    </GraphEditorProvider>
  );
}

export function GraphEditor(props: GraphEditorProps) {
  return (
    <AssetOpenProvider value={null}>
      <ReactFlowProvider>
        <GraphEditorCanvas {...props} />
      </ReactFlowProvider>
    </AssetOpenProvider>
  );
}
