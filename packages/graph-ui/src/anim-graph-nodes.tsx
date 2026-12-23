import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  useReactFlow,
  useStore,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { useCallback, useId, type CSSProperties } from "react";
import { Repeat2Icon } from "lucide-react";
import { cn } from "@haptic/ui/lib/utils";
import { displayNodeTitle } from "./graph-connect";
import { animTransitionPath } from "./anim-transition-path";
import { useNodeBreakpoint } from "./graph-breakpoints";
import { NodeKindIcon } from "./node-icons";
import { NodeBreakpointTab } from "./graph-nodes";
import { useNodeMenu } from "./use-node-menu";
import { useGraphEditorContext } from "./graph-editor-context";
import { NodeRenameField, useNodeTitleGestures, useRenameValue } from "./node-title";
import { useNodeRename, usePendingPinId } from "./graph-node-state";

/**
 * A state or alias card's title, or its inline rename field while the host renames it. Only a State Alias leads with
 * its kind icon, which tells it from a state; a state shows its name alone.
 */
function AnimCardTitle({ nodeId, alias = false, title }: { nodeId: string; alias?: boolean; title: string }) {
  const { onNodeRenameCommit, onNodeRenameCancel } = useGraphEditorContext();
  const gestures = useNodeTitleGestures(nodeId);
  const value = useRenameValue(nodeId, title);
  const renaming = useNodeRename(nodeId).renaming;
  return (
    <div className="anim-state-node-title" data-node-title="" {...(renaming ? undefined : gestures)}>
      {alias ? <NodeKindIcon kind="state-alias" className="size-4" /> : null}
      {renaming ? (
        <NodeRenameField
          title={value}
          className="h-6 min-h-6 text-sm md:text-sm"
          onDone={(name) => {
            if (name === null) onNodeRenameCancel?.();
            else onNodeRenameCommit?.(nodeId, name);
          }}
        />
      ) : (
        <span>{title}</span>
      )}
    </div>
  );
}

type AnimStateSide = "top" | "right" | "bottom" | "left";

const ANIM_STATE_SIDES: readonly AnimStateSide[] = [
  "top",
  "right",
  "bottom",
  "left",
];

type AnimStateData = {
  title?: string;
  entry?: boolean;
  loop?: boolean;
  /** Host-supplied clip summary shown under the title. */
  clipLabel?: string;
  __nodeType?: string;
  /** A State Alias's: whether it covers every state, else how many it covers. */
  anyState?: boolean;
  stateCount?: number;
};

const SIDE_POSITION: Record<AnimStateSide, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};

/** Sides of a state that a transition starts or ends on, as a stable key. */
function useConnectedSides(id: string): string {
  return useStore(
    useCallback(
      (state: { edges: ReadonlyArray<{ source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }> }) => {
        const sides = new Set<string>();
        for (const edge of state.edges) {
          if (edge.source === id) sides.add((edge.sourceHandle ?? "right-out").split("-")[0]!);
          if (edge.target === id) sides.add((edge.targetHandle ?? "left-in").split("-")[0]!);
        }
        return [...sides].sort().join(" ");
      },
      [id],
    ),
  );
}

/** A state card's four sides, each with an incoming and an outgoing plate. */
function AnimStateHandles({ id }: { id: string }) {
  const connectedSides = useConnectedSides(id).split(" ");
  const { onPinTap, tapToConnect } = useGraphEditorContext();
  const chosenPin = usePendingPinId(id);
  return (
    <>
      {ANIM_STATE_SIDES.map((side) => (
        // A side's two plates overlap, so a tap on either chooses the side; while taps do not connect, it selects the state.
        <span
          key={side}
          className="contents"
          onClick={tapToConnect ? (event) => {
            event.stopPropagation();
            onPinTap(id, `${side}-out`, "out");
          } : undefined}
        >
          <Handle
            type="target"
            position={SIDE_POSITION[side]}
            id={`${side}-in`}
            className={cn(
              "anim-state-handle anim-state-handle-target",
              `anim-state-handle-${side}`,
            )}
          />
          <Handle
            type="source"
            position={SIDE_POSITION[side]}
            id={`${side}-out`}
            data-connected={connectedSides.includes(side) ? "true" : undefined}
            data-chosen={chosenPin === `${side}-out` ? "true" : undefined}
            className={cn(
              "anim-state-handle anim-state-handle-source",
              `anim-state-handle-${side}`,
            )}
          />
        </span>
      ))}
    </>
  );
}

/**
 * A State Alias card: dashed, naming the states it covers. Its transitions leave from each of them; nothing enters
 * it, so the canvas refuses wires into it.
 */
function AnimAliasNode({ id, data, selected }: NodeProps<Node<AnimStateData>>) {
  const nodeMenu = useNodeMenu(id);
  const count = typeof data.stateCount === "number" ? data.stateCount : 0;
  const covers = data.anyState === true ? "Any State" : count === 1 ? "1 State" : `${count} States`;
  return (
    <div
      className={cn("anim-state-node anim-alias-node group/title", selected && "anim-state-node-selected")}
      data-testid={`anim-alias-node-${id}`}
      data-node-role="anim-alias"
      {...nodeMenu.bind}
    >
      <AnimStateHandles id={id} />
      <AnimCardTitle nodeId={id} alias title={typeof data.title === "string" ? data.title : "State Alias"} />
      <div className="anim-state-node-clip" data-testid={`anim-alias-node-covers-${id}`}>
        <span className="truncate">{covers}</span>
      </div>
    </div>
  );
}

function AnimStateNode({
  id,
  data,
  selected,
}: NodeProps<Node<AnimStateData>>) {
  const title = displayNodeTitle(
    typeof data.__nodeType === "string" ? data.__nodeType : "anim.state",
    typeof data.title === "string" ? data.title : undefined,
  );
  const nodeMenu = useNodeMenu(id);
  return (
    <div
      className={cn(
        "anim-state-node group/title",
        selected && "anim-state-node-selected",
        data.entry === true && "anim-state-node-entry",
      )}
      data-testid={`anim-state-node-${id}`}
      data-node-role="anim-state"
      {...nodeMenu.bind}
    >
      <NodeBreakpointTab nodeId={id} data={data} placement="inset" />
      <AnimStateHandles id={id} />
      <AnimCardTitle nodeId={id} title={title} />
      {typeof data.clipLabel === "string" ? (
        <div
          className={cn(
            "anim-state-node-clip",
            data.clipLabel === "No Clip" && "anim-state-node-clip-empty",
          )}
          data-testid={`anim-state-node-clip-${id}`}
        >
          <span className="truncate">{data.clipLabel}</span>
          {data.loop !== false ? (
            <Repeat2Icon aria-label="Loops" className="anim-state-node-loop" />
          ) : null}
        </div>
      ) : null}
      {data.entry === true ? (
        <div className="anim-state-node-entry-mark">Entry</div>
      ) : null}
      {nodeMenu.overlay}
    </div>
  );
}

/** Side plates stick out of the card; pull wire ends back so they meet the border. */
const SOURCE_PLATE_OVERHANG = 10;
const TARGET_PLATE_OVERHANG = 2;

function insetTowardNode(
  x: number,
  y: number,
  position: Position,
  inset: number,
): { x: number; y: number } {
  switch (position) {
    case Position.Left:
      return { x: x + inset, y };
    case Position.Right:
      return { x: x - inset, y };
    case Position.Top:
      return { x, y: y + inset };
    case Position.Bottom:
      return { x, y: y - inset };
    default:
      return { x, y };
  }
}

/** The canvas zoom, so a wire's hit band can stay the same width on screen. */
function selectZoom(state: { transform: [number, number, number] }): number {
  return state.transform[2];
}

function AnimTransitionEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  selected,
  type,
}: EdgeProps) {
  const { setEdges, setNodes } = useReactFlow();
  const zoom = useStore(selectZoom);
  // The wire draws its own arrowheads, so they take the wire's hover and selection colour.
  const arrowId = `anim-transition-arrow-${useId().replace(/[^\w-]/g, "")}`;
  const source = insetTowardNode(sourceX, sourceY, sourcePosition, SOURCE_PLATE_OVERHANG);
  const target = insetTowardNode(targetX, targetY, targetPosition, TARGET_PLATE_OVERHANG);
  const { path: edgePath, labelX, labelY, angle } = animTransitionPath({
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition,
    targetX: target.x,
    targetY: target.y,
    targetPosition,
  });
  const bidirectional = type === "animTransitionBoth";
  // The host's state for a Both Ways pair, drawn as one edge, covers either direction.
  const breakpoint = useNodeBreakpoint(id);
  const arrow = `url(#${arrowId})`;
  return (
    <>
      <defs>
        <marker
          id={arrowId}
          className="anim-transition-arrow"
          viewBox="-10 -10 20 20"
          markerWidth={12.5}
          markerHeight={12.5}
          markerUnits="strokeWidth"
          orient="auto-start-reverse"
          refX={0}
          refY={0}
        >
          <polyline
            points="-5,-4 0,0 -5,4 -5,-4"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1}
          />
        </marker>
      </defs>
      <BaseEdge
        id={id}
        path={edgePath}
        style={style}
        markerEnd={arrow}
        markerStart={bidirectional ? arrow : undefined}
        interactionWidth={0}
      />
      {/* A hit band of the same width on screen at every zoom; React Flow's is fixed in canvas units. */}
      <path
        d={edgePath}
        fill="none"
        strokeOpacity={0}
        className="react-flow__edge-interaction anim-transition-hit"
        style={{ "--anim-transition-zoom": zoom } as CSSProperties}
        data-testid={`anim-transition-hit-${id}`}
      />
      <EdgeLabelRenderer>
        <button
          type="button"
          className={cn(
            "anim-transition-badge nodrag nopan",
            selected && "anim-transition-badge-selected",
            bidirectional && "anim-transition-badge-both",
          )}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) rotate(${angle}deg)`,
          }}
          data-testid={`anim-transition-badge-${id}`}
          data-cut-edge-id={id}
          data-bidirectional={bidirectional ? "true" : undefined}
          data-breakpoint={breakpoint ?? undefined}
          aria-label="Select Transition"
          onClick={(event) => {
            event.stopPropagation();
            setNodes((current) =>
              current.map((node) =>
                node.selected ? { ...node, selected: false } : node,
              ),
            );
            setEdges((current) =>
              current.map((edge) => ({
                ...edge,
                selected: edge.id === id,
              })),
            );
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
          }}
        />
      </EdgeLabelRenderer>
    </>
  );
}

export const animGraphNodeTypes = {
  "anim.state": AnimStateNode,
  "anim.alias": AnimAliasNode,
};

export const animGraphEdgeTypes = {
  animTransition: AnimTransitionEdge,
  animTransitionBoth: AnimTransitionEdge,
};
