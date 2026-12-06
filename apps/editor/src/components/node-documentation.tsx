import { useMemo, type ReactNode } from "react";
import {
  DocumentationOwnerContext,
  type DocumentationNodeGraph,
  type DocumentationNodeSection,
  type DocumentationOwner,
} from "@haptic/editor-kit";

/**
 * Makes the Inspector rows below document the selected graph nodes: their node's reference page at its **Settings**,
 * or at `section` (a pin Defaults grid is the page's **Inputs**). Several nodes document a page only when they are all
 * the same node; otherwise, and for a node without an id (a Behaviour Tree card with no class), rows offer nothing.
 */
export function NodeDocumentation({ graph, nodeIds, section, children }: {
  graph: DocumentationNodeGraph;
  nodeIds: readonly (string | null | undefined)[];
  section?: DocumentationNodeSection;
  children: ReactNode;
}) {
  const first = nodeIds[0];
  const nodeId = first && nodeIds.every((entry) => entry === first) ? first : null;
  const owner = useMemo<DocumentationOwner | null>(
    () => (nodeId === null ? null : { kind: "node", graph, nodeId, ...(section ? { section } : {}) }),
    [graph, nodeId, section],
  );
  return <DocumentationOwnerContext.Provider value={owner}>{children}</DocumentationOwnerContext.Provider>;
}
