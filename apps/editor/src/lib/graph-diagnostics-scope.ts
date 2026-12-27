import type { Diagnostic } from "@haptic/scripting";
import { PROJECT_FILES_GRAPH_ID } from "./project-path-diagnostics";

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

/**
 * Whether a row is one of the graph problems an open document's own checks find: a Class's, script's or Animation
 * Graph's (its rules and state graphs have ids under the document's), an asset graph's, or its preview build's. Content
 * rows, what only Play finds and the Project Files rows are not.
 */
export function ownsGraphRow(d: Diagnostic, documentId: string, path: string): boolean {
  if ((d.source && d.source !== "preview") || d.graphId === PROJECT_FILES_GRAPH_ID) return false;
  return belongsToDocument(d, documentId, path) || d.graphId.startsWith(`${documentId}:`);
}
