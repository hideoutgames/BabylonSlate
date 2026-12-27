import { animTransitionLabel, parseAnimGraphDocument } from "@haptic/anim-graph";

/** The graph id an open Animation Graph's own checks go under. */
export function animGraphDiagnosticsId(documentId: string): string {
  return `${documentId}:anim`;
}

/** The graph id a transition rule's validation rows go under. */
export function animRuleGraphDiagnosticsId(documentId: string, transitionId: string): string {
  return `${documentId}:${transitionId}`;
}

/** The graph id a state graph's validation rows go under; the State Machine's own publishing leaves them. */
export function animStateGraphDiagnosticsId(documentId: string, stateId: string): string {
  return `${documentId}:pose-state:${stateId}`;
}

export function isAnimStateGraphDiagnosticsId(documentId: string, graphId: string): boolean {
  return graphId.startsWith(`${documentId}:pose-`);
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
