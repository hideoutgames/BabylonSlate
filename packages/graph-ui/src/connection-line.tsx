import {
  getBezierPath,
  useStore,
  type ConnectionLineComponentProps,
  type Position,
} from "@xyflow/react";
import { useLayoutEffect, useMemo, useState, type CSSProperties } from "react";
import { Badge } from "@haptic/ui/components/badge";
import { cn } from "@haptic/ui/lib/utils";
import {
  collectDisplayConnectPins,
  connectEndAction,
  type ConnectEndMode,
  type PinCompatibilityRule,
  type SnapConnectPin,
} from "./graph-connect";
import { measureConnectGeometry, type ConnectGeometry } from "./graph-connect-geometry";
import { connectEndCancelPx, connectEndSnapPx } from "./graph-distance-scale";
import { useGraphEditorContext } from "./graph-editor-context";
import { hasSerializedPins, type GraphPinDragSource } from "./graph-types";
import { edgeStyleForPin, type PinTypeRef } from "./node-theme";
import { animTransitionPath } from "./anim-transition-path";

export type GraphConnectionLineViewProps = {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  fromPosition: Position;
  toPosition: Position;
  connectionLineStyle?: CSSProperties;
  fromNode: { id: string; data: Record<string, unknown> };
  fromHandle: { id?: string | null };
  toHandle: { id?: string | null } | null;
  pointer: { x: number; y: number };
  nodes: Array<{ id: string; data?: Record<string, unknown> }>;
  /** Resolved wildcard types, so the hint matches what a release connects. */
  pinDisplayType?: (nodeId: string, pinId: string) => PinTypeRef | undefined;
  root?: ParentNode;
  /** Where `root` sits on screen now (client px); pins and nodes measured earlier follow it. */
  origin?: { x: number; y: number };
  /** The canvas width on screen; past its middle a hint opens to the left of the pointer, so the edge cuts none off. */
  width?: number;
  /** The canvas zoom; the hint's distances scale with it as the release's do. */
  zoom: number;
  /** The canvas pan and zoom; pins and nodes are measured again when it changes, as when `nodes` does. */
  transform?: readonly [number, number, number];
  connectEndMode?: ConnectEndMode;
  pinCompatibility?: PinCompatibilityRule;
  connectionLineKind?: "default" | "animTransition";
  /** Why the pin under the wire refuses it; shown next to the pointer. */
  refusal?: string | null;
  /** The node a release on the pin under the wire inserts (`Convert to Vector3`); it replaces the other hints. */
  conversion?: string | null;
  /** Whether the node under the pointer takes the wire as a new pin (shows **+ Add Pin**). */
  acceptsPinDrop?: (targetNodeId: string, source: GraphPinDragSource) => boolean;
};

function pinOnDraggedNode(
  node: { data: Record<string, unknown> },
  pinId: string | null | undefined,
) {
  if (!pinId || !hasSerializedPins(node.data)) return undefined;
  return node.data.__pins.find((pin) => pin.id === pinId);
}

const declaredType = () => undefined;
const NO_ORIGIN = { x: 0, y: 0 };
/** A hint's box: as wide as the longest text, which one opening to the left ends at its right side. */
const HINT_WIDTH_PX = 480;

/** The hint's place beside the pointer, the same distance away on screen at every zoom. */
function hintOffset(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  zoom: number,
): { x: number; y: number } {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const len = Math.hypot(dx, dy) || 1;
  return {
    x: toX + ((dx / len) * 14 + (-dy / len) * 10) / zoom,
    y: toY + ((dy / len) * 14 + (dx / len) * 10 - 10) / zoom,
  };
}

function connectEndHintAction(
  pointer: { x: number; y: number },
  fromNodeId: string,
  pins: readonly SnapConnectPin[],
  mode: ConnectEndMode,
  zoom: number,
) {
  const safePins: Array<{ x: number; y: number }> = [];
  const snapPins: Array<{ x: number; y: number }> = [];
  for (const pin of pins) {
    safePins.push({ x: pin.x, y: pin.y });
    if (pin.nodeId !== fromNodeId) snapPins.push({ x: pin.x, y: pin.y });
  }
  return connectEndAction({
    hasTargetHandle: false,
    pointerOverNode: false,
    pointerOverSourceHandle: false,
    pointer,
    safePins,
    snapPins,
    zoom,
  }, mode);
}

type PlacedGeometry = { geometry: ConnectGeometry; shift: { x: number; y: number } };

function nodeIdAt({ geometry, shift }: PlacedGeometry, pointer: { x: number; y: number }) {
  return geometry.nodeIdAt(pointer, shift);
}

/** The pins near enough to the pointer to decide the hint: the release only asks whether one is within these radii. */
function pinsInReach({ geometry, shift }: PlacedGeometry, pointer: { x: number; y: number }, zoom: number) {
  return geometry.pinsNear(pointer, Math.max(connectEndCancelPx(zoom), connectEndSnapPx(zoom)), shift);
}

export function GraphConnectionLineView({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
  connectionLineStyle,
  fromNode,
  fromHandle,
  toHandle,
  pointer,
  nodes,
  pinDisplayType = declaredType,
  root = document,
  origin = NO_ORIGIN,
  width,
  zoom,
  transform,
  connectEndMode = "default",
  pinCompatibility,
  connectionLineKind = "default",
  refusal = null,
  conversion = null,
  acceptsPinDrop,
}: GraphConnectionLineViewProps) {
  const declaredPin = pinOnDraggedNode(fromNode, fromHandle.id);
  const pinStyle = edgeStyleForPin(
    declaredPin
      ? (pinDisplayType(fromNode.id, declaredPin.id) ?? declaredPin.type)
      : undefined,
  );
  // Pin compatibility only changes with the graph, not with each pointer move.
  const safeRefs = useMemo(
    () =>
      declaredPin
        ? collectDisplayConnectPins(nodes, fromNode.id, declaredPin, pinDisplayType, pinCompatibility)
        : [],
    [declaredPin, fromNode.id, nodes, pinCompatibility, pinDisplayType],
  );
  // The mounted pins and nodes, measured from the DOM on the first move that needs them and again only after the
  // nodes, pan or zoom change: a move then reads a few grid cells instead of every mounted node and handle.
  const geometry = useMemo(() => {
    let measured: { geometry: ConnectGeometry; origin: { x: number; y: number } } | null = null;
    return (now: { x: number; y: number }) => {
      measured ??= { geometry: measureConnectGeometry(root, safeRefs), origin: now };
      return { geometry: measured.geometry, shift: { x: now.x - measured.origin.x, y: now.y - measured.origin.y } };
    };
    // `nodes`, `transform` and `zoom` only invalidate: the measurement reads the DOM they produced.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, safeRefs, nodes, transform, zoom]);
  const path =
    connectionLineKind === "animTransition"
      ? animTransitionPath({
          sourceX: fromX,
          sourceY: fromY,
          sourcePosition: fromPosition,
          targetX: toX,
          targetY: toY,
          targetPosition: toPosition,
        }).path
      : getBezierPath({
          sourceX: fromX,
          sourceY: fromY,
          sourcePosition: fromPosition,
          targetX: toX,
          targetY: toY,
          targetPosition: toPosition,
        })[0];
  // Over a node body that takes the wire as a new pin, a release adds one there.
  const pinDropNodeId =
    declaredPin && !toHandle && acceptsPinDrop
      ? nodeIdAt(geometry(origin), pointer)
      : null;
  const showAddPin =
    !conversion &&
    declaredPin !== undefined &&
    pinDropNodeId !== null &&
    pinDropNodeId !== fromNode.id &&
    acceptsPinDrop!(pinDropNodeId, {
      nodeId: fromNode.id,
      pin: declaredPin,
      type: pinDisplayType(fromNode.id, declaredPin.id) ?? declaredPin.type,
    });
  // Measure the DOM only when the zone decides the hint. The release decision itself picks it, so the hint
  // never promises Add Node where a release would break wires or snap-connect.
  const showHint = !declaredPin || toHandle || showAddPin || conversion
    ? false
    : connectEndMode === "add-node" ||
      (nodeIdAt(geometry(origin), pointer) === null &&
        connectEndHintAction(pointer, fromNode.id, pinsInReach(geometry(origin), pointer, zoom), connectEndMode, zoom) === "add-node");
  const badge = hintOffset(fromX, fromY, toX, toY, zoom);
  const shownRefusal = conversion ? null : refusal;
  // A hidden refusal keeps its last reason, so the next pin refusing for the same reason changes no text.
  const [refusalText, setRefusalText] = useState("");
  if (shownRefusal && shownRefusal !== refusalText) setRefusalText(shownRefusal);
  const shownAddPin = showAddPin && !refusal;
  const shownAddNode = Boolean(showHint) && !conversion && !refusal && !showAddPin;
  const addNodeLabel = connectEndMode === "zone-add-node" ? "Release to Add Node" : "Tap to Cancel";

  // The badges stay mounted for the whole drag and are shown and hidden in place, keeping their text: with the
  // app's non-subject `:has()` rules (`.x:has(...) > *`), any element or text node added or removed anywhere makes
  // the browser restyle the whole document, so a badge mounted or relabelled on every pin or node the wire
  // crossed cost a full restyle each time.
  // The canvas zoom is taken back out, so the text keeps its size on screen.
  const opensLeft = width !== undefined && pointer.x - origin.x > width / 2;
  const badgeX = opensLeft ? Math.min(badge.x, toX - 14 / zoom) - HINT_WIDTH_PX / zoom : badge.x;
  const badgeSide = opensLeft ? "ml-auto" : undefined;
  const badgeBox = (shown: boolean) => ({
    transform: `translate(${badgeX} ${badge.y}) scale(${1 / zoom})`,
    width: HINT_WIDTH_PX,
    height: 24,
    overflow: "visible",
    className: "pointer-events-none",
    display: shown ? undefined : "none",
  });
  return (
    <>
      <path
        d={path}
        fill="none"
        className="react-flow__connection-path"
        style={{ ...connectionLineStyle, ...pinStyle }}
      />
      <foreignObject {...badgeBox(Boolean(conversion) || shownAddNode)}>
        <Badge
          variant="default"
          data-testid={conversion ? "convert-hint" : shownAddNode ? "add-node-hint" : undefined}
          aria-hidden="true"
          className={cn("pointer-events-none flex whitespace-nowrap shadow-md", badgeSide)}
        >
          {conversion ?? addNodeLabel}
        </Badge>
      </foreignObject>
      <foreignObject {...badgeBox(shownAddPin)}>
        <Badge
          variant="default"
          data-testid={shownAddPin ? "add-pin-hint" : undefined}
          aria-hidden="true"
          className={cn("pointer-events-none flex items-center gap-1 whitespace-nowrap shadow-md", badgeSide)}
        >
          <span aria-hidden="true" className="text-sm font-semibold leading-none">+</span>
          Add Pin
        </Badge>
      </foreignObject>
      <foreignObject {...badgeBox(Boolean(shownRefusal))}>
        <Badge
          variant="destructive"
          role="status"
          data-testid={shownRefusal ? "connection-refusal" : undefined}
          className={cn("pointer-events-none flex whitespace-nowrap bg-popover shadow-md", badgeSide)}
        >
          {shownRefusal ?? refusalText}
        </Badge>
      </foreignObject>
    </>
  );
}

/**
 * Finds the pin cell (else the handle) of a node's pin under the canvas root. The handles are indexed on the first
 * lookup and again only after the mounted nodes change, so a wire crossing pins does not scan every handle per pin.
 */
function refusedPinLookup(root: ParentNode): (nodeId: string, pinId: string) => Element | null {
  let handles: Map<string, Element> | null = null;
  const index = () => {
    handles = new Map();
    for (const handle of root.querySelectorAll(".react-flow__handle")) {
      const key = `${handle.getAttribute("data-nodeid")}\u0000${handle.getAttribute("data-handleid")}`;
      if (!handles.has(key)) handles.set(key, handle);
    }
    return handles;
  };
  return (nodeId, pinId) => {
    const key = `${nodeId}\u0000${pinId}`;
    let handle = (handles ?? index()).get(key);
    // A pin remounted since the index was built: index again once.
    if (handle && !handle.isConnected) handle = index().get(key);
    return handle ? (handle.closest("[data-pin-cell]") ?? handle) : null;
  };
}

export function GraphConnectionLine(props: ConnectionLineComponentProps) {
  const nodes = useStore((state) => state.nodes);
  const flow = useStore((state) => state.domNode);
  const transform = useStore((state) => state.transform);
  const width = useStore((state) => state.width);
  const { acceptsPinDrop, connectEndMode, connectionLineKind, connectionRefusal, pinCompatibility, pinConversionLabel, pinDisplayType } = useGraphEditorContext();
  const fromNodeId = props.fromNode.id;
  const fromPinId = props.fromHandle.id;
  const toNodeId = props.toNode?.id;
  const toPinId = props.toHandle?.id;
  // The wire hovers a pin XYFlow rejects. The reason depends only on the two
  // pins, so a moving pointer on the same pin does not look it up again.
  const refusal = useMemo(
    () =>
      props.connectionStatus === "invalid" && fromPinId && toNodeId && toPinId
        ? (connectionRefusal?.(
            { nodeId: fromNodeId, pinId: fromPinId },
            { nodeId: toNodeId, pinId: toPinId },
          ) ?? null)
        : null,
    [connectionRefusal, fromNodeId, fromPinId, props.connectionStatus, toNodeId, toPinId],
  );
  // A release on this pin inserts a converter node; asked once per pin, like the refusal.
  const conversion = useMemo(
    () =>
      props.connectionStatus !== "invalid" && fromPinId && toNodeId && toPinId
        ? (pinConversionLabel?.(
            { nodeId: fromNodeId, pinId: fromPinId },
            { nodeId: toNodeId, pinId: toPinId },
          ) ?? null)
        : null,
    [fromNodeId, fromPinId, pinConversionLabel, props.connectionStatus, toNodeId, toPinId],
  );
  // The pin under the wire that refuses it loses its hover highlight (graph-editor.css), marked once per pin.
  const refusedNodeId = props.connectionStatus === "invalid" ? toNodeId : undefined;
  // `nodes` only invalidates: a mounted or unmounted node changes the handles under the root.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const refusedPinElement = useMemo(() => (flow ? refusedPinLookup(flow) : null), [flow, nodes]);
  useLayoutEffect(() => {
    if (!refusedPinElement || !refusedNodeId || !toPinId) return;
    const marked = refusedPinElement(refusedNodeId, toPinId);
    marked?.setAttribute("data-wire-refused", "");
    return () => marked?.removeAttribute("data-wire-refused");
  }, [refusedPinElement, refusedNodeId, toPinId]);
  // Read once per wire and pan, not per move: a read in render forces the layout the last move's changes dirtied.
  const origin = useMemo(
    () => (flow ? flow.getBoundingClientRect() : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flow, fromNodeId, fromPinId, transform],
  );
  const pointer = origin
    ? { x: origin.left + props.pointer.x, y: origin.top + props.pointer.y }
    : props.pointer;
  return (
    <GraphConnectionLineView
      fromX={props.fromX}
      fromY={props.fromY}
      toX={props.toX}
      toY={props.toY}
      fromPosition={props.fromPosition}
      toPosition={props.toPosition}
      connectionLineStyle={props.connectionLineStyle}
      fromNode={props.fromNode}
      fromHandle={props.fromHandle}
      toHandle={props.toHandle}
      pointer={pointer}
      nodes={nodes}
      pinDisplayType={pinDisplayType}
      root={flow ?? document}
      origin={origin ? { x: origin.left, y: origin.top } : undefined}
      width={width}
      zoom={transform[2]}
      transform={transform}
      connectEndMode={connectEndMode}
      pinCompatibility={pinCompatibility}
      connectionLineKind={connectionLineKind}
      refusal={refusal}
      conversion={conversion}
      acceptsPinDrop={acceptsPinDrop}
    />
  );
}
