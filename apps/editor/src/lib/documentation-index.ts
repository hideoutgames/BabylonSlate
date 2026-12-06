import type { DocumentationHost } from "@haptic/editor-kit";
import { docsNodeKey, docsPinKey, type DocsIndex } from "@haptic/build-config/docs-index-format";

let loading: Promise<DocsIndex> | null = null;

/** The documentation index, loaded once on first use: a chunk of its own, never part of the editor's boot. */
export function loadDocumentationIndex(): Promise<DocsIndex> {
  loading ??= import("virtual:haptic-docs-index").then((module) => module.default);
  return loading;
}

/** The host over a loaded index (or none yet: no descriptions, nothing to open). */
export function documentationHost(index: DocsIndex | null): DocumentationHost {
  return {
    canOpen: () => false,
    open: () => {},
    gesture: () => null,
    nodeSummary: (graph, nodeId) => index?.nodes[docsNodeKey(graph, nodeId)]?.summary || undefined,
    pinDescription: (graph, nodeId, direction, label) =>
      index?.nodes[docsNodeKey(graph, nodeId)]?.pins[docsPinKey(direction, label)],
  };
}
