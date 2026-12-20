/**
 * Call <Function> Parent (`functions.callParent`) in an override's function graph: what Add Super Node does on its
 * Input node, and the node a new override starts with, as an inherited event starts with Call <Event> Parent.
 */
import type { GraphClassMember, SerializedGraph } from "@haptic/core";
import { estimateGraphNodeSize } from "@haptic/graph-ui";
import {
  CALL_PARENT_FUNCTION_NODE_ID,
  CALL_PIN_IDS,
  callParentFunctionTitle,
  memberRowPinId,
} from "@haptic/scripting-nodes";

type GraphNode = SerializedGraph["nodes"][number];
type GraphEdge = SerializedGraph["edges"][number];

const NODE_GAP_X = 80;

/** The override whose function graph is `functionId`, or undefined when that function overrides nothing. */
export function overrideOf(graph: SerializedGraph, functionId: string | null | undefined): GraphClassMember | undefined {
  if (!functionId) return undefined;
  const member = graph.members?.find((entry) => entry.id === functionId && entry.kind === "function");
  return member?.overrides ? member : undefined;
}

/** A Call <Function> Parent node's data for override `member`: the declaration it overrides, by id. */
export function parentFunctionCallData(member: GraphClassMember): Record<string, unknown> {
  return {
    title: callParentFunctionTitle(member.name),
    memberId: member.overrides!.memberId,
    functionName: member.name,
    pins: member.pins ?? [],
    ...(member.pure === true ? { pure: true } : {}),
    __nodeType: CALL_PARENT_FUNCTION_NODE_ID,
  };
}

function inputNodeOf(slice: Pick<SerializedGraph, "nodes">): GraphNode | undefined {
  return slice.nodes.find((node) => node.type === "flow.function.input");
}

/**
 * Whether Add Super Node is offered on node `nodeId` of function graph `functionId`: null unless it is the Input node
 * of an override, "present" when the graph already has its Call <Function> Parent, else "add".
 */
export function parentFunctionCallAvailability(
  graph: SerializedGraph,
  functionId: string | null | undefined,
  nodeId: string,
): "add" | "present" | null {
  const member = overrideOf(graph, functionId);
  const slice = functionId ? graph.functionGraphs?.[functionId] : undefined;
  if (!member || !slice || inputNodeOf(slice)?.id !== nodeId) return null;
  return slice.nodes.some((node) => node.type === CALL_PARENT_FUNCTION_NODE_ID) ? "present" : "add";
}

/**
 * Adds Call <Function> Parent beside the override's Input node and wires the Input's exec (while it is free) and each
 * input into it, never rewiring the user's edges. With `throughOutput`, as for a new override, it also runs on to the
 * Output node and returns the parent's outputs, so the override starts out doing what the parent does.
 */
export function addParentFunctionCall(
  graph: SerializedGraph,
  functionId: string,
  options: { idFactory?: () => string; throughOutput?: boolean } = {},
): { graph: SerializedGraph; callNodeId: string } | null {
  const member = overrideOf(graph, functionId);
  const slice = graph.functionGraphs?.[functionId];
  const input = slice ? inputNodeOf(slice) : undefined;
  if (!member || !slice || !input) return null;
  if (slice.nodes.some((node) => node.type === CALL_PARENT_FUNCTION_NODE_ID)) return null;
  const callId = options.idFactory?.() ?? crypto.randomUUID();
  const width = estimateGraphNodeSize().width;
  const call: GraphNode = {
    id: callId,
    type: CALL_PARENT_FUNCTION_NODE_ID,
    position: { x: input.position.x + width + NODE_GAP_X, y: input.position.y },
    data: parentFunctionCallData(member),
  };
  const rows = member.pins ?? [];
  const pure = member.pure === true;
  const output = slice.nodes.find((node) => node.type === "flow.function.output");
  // The call goes between Input and Output: an Output it would cover moves one column on, so no node is drawn over it.
  const outputAfterCall = call.position.x + width + NODE_GAP_X;
  const nodes = output && output.position.x < outputAfterCall && Math.abs(output.position.y - call.position.y) < estimateGraphNodeSize(rows).height
    ? slice.nodes.map((node) => node === output ? { ...node, position: { ...node.position, x: outputAfterCall } } : node)
    : slice.nodes;
  let edges: GraphEdge[] = [...slice.edges];
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => {
    edges.push({ id: `e:${source}:${sourceHandle}:${target}:${targetHandle}`, source, sourceHandle, target, targetHandle });
  };
  const execIn = rows.find((row) => row.typeId === "exec" && row.direction === "in");
  const execOut = rows.find((row) => row.typeId === "exec" && row.direction === "out");
  if (!pure && execIn && execOut) {
    const inputExec = edges.find((edge) => edge.source === input.id && edge.sourceHandle === execIn.name);
    if (options.throughOutput && inputExec && output && inputExec.target === output.id) {
      // A new override's Input runs straight to its Output: run the parent between them.
      edges = edges.filter((edge) => edge !== inputExec);
      wire(input.id, execIn.name, callId, memberRowPinId(execIn, CALL_PIN_IDS));
      wire(callId, memberRowPinId(execOut, CALL_PIN_IDS), output.id, execOut.name);
    } else if (!inputExec) {
      wire(input.id, execIn.name, callId, memberRowPinId(execIn, CALL_PIN_IDS));
    }
  }
  for (const row of rows) {
    if (row.typeId === "exec") continue;
    const rowPin = memberRowPinId(row, CALL_PIN_IDS);
    // The Input node's output and the Output node's input take the row's id; the Call's, `memberRowPinId`.
    const endpointPin = row.id ?? row.name;
    if (row.direction === "in") wire(input.id, endpointPin, callId, rowPin);
    else if (options.throughOutput && output && !edges.some((edge) => edge.target === output.id && edge.targetHandle === endpointPin)) {
      wire(callId, rowPin, output.id, endpointPin);
    }
  }
  return {
    graph: { ...graph, functionGraphs: { ...graph.functionGraphs, [functionId]: { ...slice, nodes: [...nodes, call], edges } } },
    callNodeId: callId,
  };
}
