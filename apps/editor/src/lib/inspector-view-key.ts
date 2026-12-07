import { sessionScrollMemory, type ScrollMemoryBinding } from "@haptic/editor-kit";
import type { GraphLocation } from "./graph-location";

/**
 * Inspector scroll memory: one session store per document and Inspector window, so each document tab's Inspector
 * keeps its own offsets. `inspectorView` binds a view key (what the Inspector shows) to that store.
 */
export function inspectorScrollMemory(documentId: string, inspector: string) {
  const memory = sessionScrollMemory(`${documentId}#${inspector}`);
  return (key: string | null): ScrollMemoryBinding => ({ memory, key });
}

/** A selection's ids in a stable order, so the same set is one view whatever order it was picked in. */
export function sortedIdsKey(ids: readonly string[]): string {
  return [...ids].sort().join(",");
}

/** The graph an Inspector view belongs to: the logic graph, an Animation Graph state's graph or a transition rule. */
export function graphLocationKey(location: GraphLocation): string {
  switch (location.graph) {
    case "logic":
      return "logic";
    case "anim-state":
      return `anim-state:${location.stateId}`;
    case "anim-rule":
      return `anim-rule:${location.transitionId}`;
  }
}
