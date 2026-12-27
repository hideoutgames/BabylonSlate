import {
  animGraphMembersFromVariables,
  type AnimGraphDocument,
  type AnimGraphVariable,
  type AnimVariableTypeId,
  defaultAnimVariableValue,
} from "@haptic/anim-graph";
import { memberNameError } from "@haptic/assets";
import type { SerializedGraph } from "@haptic/core";
import { firstEnumMember, type Diagnostic, type TypeSchemas } from "@haptic/scripting";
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

/** An Enum variable whose Enum is not chosen yet has no members to pick a value from. */
export function lacksEnum(variable: AnimGraphVariable): boolean {
  return variable.typeId === "enum" && !variable.typeClassId;
}

/** A new variable's default: its type's empty value, and an Enum's first member (none until the Enum is chosen). */
export function animVariableDefault(typeId: AnimVariableTypeId, typeClassId: string | undefined, schemas: Pick<TypeSchemas, "enums">): unknown {
  return typeId === "enum" ? firstEnumMember(typeClassId, schemas.enums) : defaultAnimVariableValue(typeId, typeClassId);
}

/**
 * A graph script (the Animation Object, a rule or a state graph) for its checks: its variables without their defaults,
 * which `validateAnimGraph` checks once for the whole graph.
 */
export function withoutVariableDefaults(graph: SerializedGraph): SerializedGraph {
  return { ...graph, members: graph.members?.map(({ defaultValue: _defaultValue, ...member }) => { void _defaultValue; return member; }) };
}

/**
 * The rows of a graph script's checks that are its own: a variable's declaration (its row names no node) is
 * `validateAnimGraph`'s to report, once, and a node that uses the variable keeps its row.
 */
export function animScriptRows(rows: readonly Diagnostic[]): Diagnostic[] {
  return rows.filter((row) => !row.memberId || row.nodeId);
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
  const names = new Set(doc.variables.map((variable) => variable.name.trim().toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  let index = 2;
  while (names.has(`${base} ${index}`.toLowerCase())) index += 1;
  return `${base} ${index}`;
}

/** Why `name` cannot name variable `variableId`, or null. Names differ in more than capitals, as validation reads them. */
export function animGraphVariableNameError(doc: AnimGraphDocument, variableId: string, name: string): string | null {
  return memberNameError(name, doc.variables.filter((row) => row.id !== variableId).map((row) => row.name), {
    noun: "variable", caseInsensitive: true,
  });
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
