import { useMemo, type ReactNode } from "react";
import {
  DocumentationOwnerContext,
  type DocumentationNodeGraph,
  type DocumentationNodeSection,
  type DocumentationOwner,
} from "@haptic/editor-kit";

/**
 * What the Inspector rows of the selected graph nodes document: their node's reference page at its **Settings**, or at
 * `section` (a pin Defaults grid is the page's **Inputs**). Several nodes document a page only when they are all the
 * same node; otherwise, and for a node without an id (a Behaviour Tree card with no class), rows offer nothing.
 */
export function useNodeDocumentation(
  graph: DocumentationNodeGraph,
  nodeIds: readonly (string | null | undefined)[],
  section?: DocumentationNodeSection,
): DocumentationOwner | null {
  const first = nodeIds[0];
  const nodeId = first && nodeIds.every((entry) => entry === first) ? first : null;
  return useMemo(
    () => (nodeId === null ? null : { kind: "node", graph, nodeId, ...(section ? { section } : {}) }),
    [graph, nodeId, section],
  );
}

/** Gives the rows below {@link useNodeDocumentation}'s owner. */
export function NodeDocumentation({ graph, nodeIds, section, children }: {
  graph: DocumentationNodeGraph;
  nodeIds: readonly (string | null | undefined)[];
  section?: DocumentationNodeSection;
  children: ReactNode;
}) {
  const owner = useNodeDocumentation(graph, nodeIds, section);
  return <DocumentationOwnerContext.Provider value={owner}>{children}</DocumentationOwnerContext.Provider>;
}
