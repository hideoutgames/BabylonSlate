import { animTransitionLabel, parseAnimGraphDocument } from "@haptic/anim-graph";

/** The graph id an open Animation Graph's own checks go under. */
export function animGraphDiagnosticsId(documentId: string): string {
  return `${documentId}:anim`;
}

/** The graph id a transition rule's validation rows go under. */
export function animRuleGraphDiagnosticsId(documentId: string, transitionId: string): string {
  return `${documentId}:${transitionId}`;
}

/** The graph id a state graph's validation rows go under. */
export function animStateGraphDiagnosticsId(documentId: string, stateId: string): string {
  return `${documentId}:pose-state:${stateId}`;
}

/** The rule or state graph the rows under `graphId` are in, or null for the State Machine's own and the script's. */
export function animDiagnosticsGraph(documentId: string, content: unknown, graphId: string):
  { kind: "rule"; id: string } | { kind: "state"; id: string; name: string } | null {
  const machine = graphId.startsWith(`${documentId}:`) ? parseAnimGraphDocument(content)?.stateMachine : undefined;
  if (!machine) return null;
  const state = machine.states.find((entry) => animStateGraphDiagnosticsId(documentId, entry.id) === graphId);
  if (state) return { kind: "state", id: state.id, name: state.name };
  const rule = machine.transitions.find((entry) => animRuleGraphDiagnosticsId(documentId, entry.id) === graphId);
  return rule ? { kind: "rule", id: rule.id } : null;
}

/** What an Animation Graph's rows under `graphId` are about: `State Machine`, a state's name or `Idle to Run`; null when nothing is. */
export function animGraphDiagnosticsName(documentId: string, content: unknown, graphId: string): string | null {
  if (graphId === animGraphDiagnosticsId(documentId)) return "State Machine";
  const machine = parseAnimGraphDocument(content)?.stateMachine;
  if (!machine) return null;
  const state = machine.states.find((entry) => animStateGraphDiagnosticsId(documentId, entry.id) === graphId);
  if (state) return state.name;
  const transition = machine.transitions.find((entry) => animRuleGraphDiagnosticsId(documentId, entry.id) === graphId);
  return transition ? animTransitionLabel(machine, transition) : null;
}
