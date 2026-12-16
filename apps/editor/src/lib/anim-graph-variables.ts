import {
  animGraphMembersFromVariables,
  type AnimGraphDocument,
  type AnimGraphVariable,
} from "@haptic/anim-graph";
import type { SerializedGraph } from "@haptic/core";
import { syncVariableAccessNodes } from "./class-members";

function syncGraph(
  graph: SerializedGraph,
  declared: ReturnType<typeof animGraphMembersFromVariables>[number],
): SerializedGraph {
  const next = syncVariableAccessNodes(graph, declared);
  return { nodes: next.nodes, edges: next.edges };
}

/** Rewrite Get/Set nodes on the Animation Object, every transition rule and every state graph. */
export function commitAnimGraphVariables(
  doc: AnimGraphDocument,
  variables: AnimGraphVariable[],
): AnimGraphDocument {
  let animationObject = doc.animationObject;
  let stateMachine = doc.stateMachine;
  for (const variable of variables) {
    const previous = doc.variables.find((row) => row.id === variable.id);
    if (
      !previous ||
      (previous.name === variable.name && previous.typeId === variable.typeId &&
        previous.typeClassId === variable.typeClassId)
    ) {
      continue;
    }
    const declared = animGraphMembersFromVariables([variable])[0];
    if (!declared) continue;
    animationObject = syncGraph(animationObject, declared);
    stateMachine = {
      ...stateMachine,
      states: stateMachine.states.map((state) => ({ ...state, stateGraph: syncGraph(state.stateGraph, declared) })),
      transitions: stateMachine.transitions.map((transition) => ({
        ...transition,
        ruleGraph: syncGraph(transition.ruleGraph, declared),
      })),
    };
  }
  return { ...doc, animationObject, stateMachine, variables };
}

/** `var-<n>` with the smallest n no variable of the graph uses. */
export function uniqueAnimGraphVariableId(doc: AnimGraphDocument): string {
  const ids = new Set(doc.variables.map((variable) => variable.id));
  let index = 1;
  while (ids.has(`var-${index}`)) index += 1;
  return `var-${index}`;
}

/** `base`, or `base <n>` with the smallest n from 2 that no variable of the graph is named. */
export function uniqueAnimGraphVariableName(doc: AnimGraphDocument, base = "Variable"): string {
  const names = new Set(doc.variables.map((variable) => variable.name));
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

/**
 * The graph with a copy of variable `variableId` right after it: a fresh id, the next free name after the original's,
 * and its type and default value deep-copied. Null when no variable has that id.
 */
export function duplicateAnimGraphVariable(
  doc: AnimGraphDocument,
  variableId: string,
): { doc: AnimGraphDocument; id: string } | null {
  const index = doc.variables.findIndex((variable) => variable.id === variableId);
  const original = doc.variables[index];
  if (!original) return null;
  const copy: AnimGraphVariable = {
    ...structuredClone(original),
    id: uniqueAnimGraphVariableId(doc),
    name: uniqueAnimGraphVariableName(doc, original.name),
  };
  const variables = [...doc.variables];
  variables.splice(index + 1, 0, copy);
  return { doc: commitAnimGraphVariables(doc, variables), id: copy.id };
}
