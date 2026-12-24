import type { Diagnostic } from "@haptic/scripting";

/** The graph id of a problem in Project Settings (a setting that names a deleted asset), which no document holds. */
export const PROJECT_SETTINGS_GRAPH_ID = "Project Settings";

export function shouldPublishGraphDiagnostics(options: {
  documentId: string;
  activeDocumentId: string | null | undefined;
  documentKind: string;
  /** A Scene or Scene Layer publishes graph diagnostics only in Script mode. */
  sceneMode?: string;
}): boolean {
  if (options.documentId !== options.activeDocumentId) return false;
  if (
    (options.documentKind === "scene" || options.documentKind === "scene-layer") &&
    options.sceneMode !== "script"
  ) {
    return false;
  }
  return true;
}

/**
 * Whether a row is about this document: its own graph, functions, script or
 * Actors, rather than another asset Play or Compile reported here.
 */
export function belongsToDocument(d: Diagnostic, documentId: string | undefined, path: string | undefined): boolean {
  return d.graphId === documentId || (!!path && d.assetGuid === path) || d.assetGuid === documentId;
}
