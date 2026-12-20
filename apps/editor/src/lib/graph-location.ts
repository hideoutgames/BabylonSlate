import type { SerializedGraph } from "@haptic/core";
import {
  animGraphMembersFromVariables,
  decorateTransitionRuleGraph,
  findReverseTransition,
  parseAnimGraphDocument,
  patchStateGraph,
  patchTransition,
  persistTransitionRuleGraph,
} from "@haptic/anim-graph";
import {
  commitLogicGraph,
  logicGraphEditMergeKey,
  serializedGraphFromDocument,
  type LogicGraphCommit,
} from "./logic-graph-document";
import { normalizeMakeContainerTypes } from "./make-container-types";
import { withoutStructFieldNodeCopies } from "./struct-field-node-data";

/**
 * Which graph of a document the Inspector edits: the document's logic graph
 * (a Class body, a Scene or Scene Layer script, an Animation Graph's Animation
 * Object), or an Animation Graph state's graph or transition rule.
 */
export type GraphLocation =
  | { graph: "logic" }
  | { graph: "anim-state"; stateId: string }
  | { graph: "anim-rule"; transitionId: string };

export const LOGIC_GRAPH_LOCATION: GraphLocation = Object.freeze({ graph: "logic" });

/** The graph at `location` as the Inspector shows it; null when the document has none there. */
export function graphAtLocation(kind: string, content: unknown, location: GraphLocation): SerializedGraph | null {
  if (location.graph === "logic") return serializedGraphFromDocument(kind, content);
  const parsed = parseAnimGraphDocument(content);
  if (!parsed) return null;
  const members = animGraphMembersFromVariables(parsed.variables);
  if (location.graph === "anim-state") {
    const state = parsed.stateMachine.states.find((row) => row.id === location.stateId);
    return state?.stateGraph ? { ...state.stateGraph, members } : null;
  }
  const transition = parsed.stateMachine.transitions.find((row) => row.id === location.transitionId);
  if (!transition) return null;
  const oneWay = !findReverseTransition(parsed.stateMachine.transitions, transition.fromStateId, transition.toStateId);
  return { ...decorateTransitionRuleGraph(transition.ruleGraph, oneWay), members };
}

/**
 * The document change that stores `next` at `location`, where `previous` is
 * what {@link graphAtLocation} returned. Null when the location no longer exists.
 */
export function commitGraphAtLocation(
  kind: string,
  content: unknown,
  location: GraphLocation,
  previous: SerializedGraph | null,
  next: SerializedGraph,
): LogicGraphCommit | null {
  if (location.graph === "logic") return commitLogicGraph(kind, content, next);
  // Make Array and Make Map store the type of the values they hold in the same change, as in `commitLogicGraph`.
  next = normalizeMakeContainerTypes(withoutStructFieldNodeCopies(next));
  const parsed = parseAnimGraphDocument(content);
  if (!parsed) return null;
  if (location.graph === "anim-state") {
    if (!parsed.stateMachine.states.some((row) => row.id === location.stateId)) return null;
    return {
      kind: "asset-payload",
      payload: patchStateGraph(parsed, location.stateId, { nodes: next.nodes, edges: next.edges }) as unknown as Record<string, unknown>,
    };
  }
  if (!parsed.stateMachine.transitions.some((row) => row.id === location.transitionId)) return null;
  const ruleKey = logicGraphEditMergeKey(previous, next);
  return {
    kind: "asset-payload",
    payload: patchTransition(parsed, location.transitionId, {
      ruleGraph: persistTransitionRuleGraph(next),
    }) as unknown as Record<string, unknown>,
    mergeKey: ruleKey ? `anim-rule:${location.transitionId}:${ruleKey}` : undefined,
  };
}
