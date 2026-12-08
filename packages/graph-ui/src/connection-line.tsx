import {
  getBezierPath,
  useStore,
  type ConnectionLineComponentProps,
  type Position,
} from "@xyflow/react";
import { useLayoutEffect, useMemo, useState, type CSSProperties } from "react";
import { Badge } from "@haptic/ui/components/badge";
import {
  collectDisplayConnectPins,
  connectEndAction,
  containerPointerToClient,
  graphNodeIdAtClientPoint,
  isClientPointOverGraphNode,
  screenPinsForSafeRefs,
  type ConnectEndMode,
  type PinCompatibilityRule,
} from "./graph-connect";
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
  /** The canvas zoom; the hint's distances scale with it as the release's do. */
  zoom: number;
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

function hintOffset(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): { x: number; y: number } {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const len = Math.hypot(dx, dy) || 1;
  return {
    x: toX + (dx / len) * 14 + (-dy / len) * 10,
    y: toY + (dy / len) * 14 + (dx / len) * 10,
  };
}

function connectEndHintAction(
  pointer: { x: number; y: number },
  fromNodeId: string,
  pins: ReturnType<typeof screenPinsForSafeRefs>,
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
  zoom,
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
      ? graphNodeIdAtClientPoint(pointer, root)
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
      (!isClientPointOverGraphNode(pointer, root) &&
        connectEndHintAction(pointer, fromNode.id, screenPinsForSafeRefs(root, safeRefs), connectEndMode, zoom) === "add-node");
  const badge = hintOffset(fromX, fromY, toX, toY);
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
  const badgeBox = (shown: boolean) => ({
    x: badge.x,
    y: badge.y - 10,
    width: 260,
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
          className="pointer-events-none whitespace-nowrap shadow-md"
        >
          {conversion ?? addNodeLabel}
        </Badge>
      </foreignObject>
      <foreignObject {...badgeBox(shownAddPin)}>
        <Badge
          variant="default"
          data-testid={shownAddPin ? "add-pin-hint" : undefined}
          aria-hidden="true"
          className="pointer-events-none flex items-center gap-1 whitespace-nowrap shadow-md"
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
          className="pointer-events-none whitespace-nowrap bg-popover shadow-md"
        >
          {shownRefusal ?? refusalText}
        </Badge>
      </foreignObject>
    </>
  );
}

/** The pin cell (else the handle) of a node's pin, under the canvas root. */
function refusedPinElement(root: ParentNode, nodeId: string, pinId: string): Element | null {
  for (const handle of root.querySelectorAll(".react-flow__handle")) {
    if (handle.getAttribute("data-nodeid") === nodeId && handle.getAttribute("data-handleid") === pinId) {
      return handle.closest("[data-pin-cell]") ?? handle;
    }
  }
  return null;
}

export function GraphConnectionLine(props: ConnectionLineComponentProps) {
  const nodes = useStore((state) => state.nodes);
  const flow = useStore((state) => state.domNode);
  const zoom = useStore((state) => state.transform[2]);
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
  useLayoutEffect(() => {
    if (!flow || !refusedNodeId || !toPinId) return;
    const marked = refusedPinElement(flow, refusedNodeId, toPinId);
    marked?.setAttribute("data-wire-refused", "");
    return () => marked?.removeAttribute("data-wire-refused");
  }, [flow, refusedNodeId, toPinId]);
  const pointer = flow
    ? containerPointerToClient(props.pointer, flow)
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
      zoom={zoom}
      connectEndMode={connectEndMode}
      pinCompatibility={pinCompatibility}
      connectionLineKind={connectionLineKind}
      refusal={refusal}
      conversion={conversion}
      acceptsPinDrop={acceptsPinDrop}
    />
  );
}
