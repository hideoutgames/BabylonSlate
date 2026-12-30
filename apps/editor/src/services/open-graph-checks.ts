import { isAnimGraphDocumentKind, type ProjectDocument } from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { loadedModule } from "../lib/loaded-module";
import type { DocumentService, OpenDocument } from "./document-service";
import type { ProjectService } from "./project-service";

/** One open document as a compile checked it: the content it read and every problem of its own graphs. */
export type GraphCheck = { documentId: string; path: string; content: unknown; rows: Diagnostic[] };

export type GraphChecksListener = (checks: readonly GraphCheck[]) => void;

const ASSET_GRAPH_KINDS: ReadonlySet<string> = new Set([
  "behaviour-tree", "material", "material-function", "particle-graph", "extension-graph",
]);

/** Document kinds whose Compile runs the script compile: Classes, Function Libraries, scripts and Animation Graphs. */
export function isScriptGraphDocumentKind(kind: string): boolean {
  return kind === "graph" || kind === "scene" || kind === "scene-layer" || isAnimGraphDocumentKind(kind);
}

/** Document kinds with a graph a compile checks. A Material Instance has none, and Code is a text editor. */
export function isGraphDocumentKind(kind: string): boolean {
  return isScriptGraphDocumentKind(kind) || ASSET_GRAPH_KINDS.has(kind);
}

export interface OpenGraphChecksOptions {
  documents: Pick<DocumentService, "getOpenDocumentsOrdered" | "getDocument">;
  project: ProjectService;
  projectDocument: () => ProjectDocument | null;
}

/** The checks themselves, loaded with the first compile. */
const graphDiagnosticsModule = loadedModule(() => import("./open-graph-diagnostics"));

/** Edits made while a check loads what it reads start it again, this many times at most. */
const MAX_ROUNDS = 3;

/**
 * What a compile shows on graphs. It checks the open documents itself, by the functions their editors' live checks call,
 * since an editor is unmounted behind other tabs and a Scene in Design mode has none.
 */
export function createOpenGraphChecks({ documents, project, projectDocument }: OpenGraphChecksOptions) {
  const listeners = new Set<GraphChecksListener>();
  const read = (ids: readonly string[] | undefined): OpenDocument[] => documents.getOpenDocumentsOrdered()
    // A restored tab has no content until it is first shown.
    .filter((doc) => doc.content && isGraphDocumentKind(doc.ref.kind) && (!ids || ids.includes(doc.id)))
    // An edit replaces the entry's content in place: a copy keeps the content this check reads.
    .map((doc) => ({ ...doc }));
  /** What the checks read besides the files: every open document's content and the registry. */
  const inputs = () => [project.registry?.generation, ...documents.getOpenDocumentsOrdered().map((doc) => doc.content)];

  /** The problems of the open graph documents, all or those named, in their content as it is now. */
  const check = async (ids?: readonly string[]): Promise<readonly GraphCheck[]> => {
    if (read(ids).length === 0) return [];
    const { openGraphDiagnostics } = await graphDiagnosticsModule();
    let checks: GraphCheck[] = [];
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const before = inputs();
      const open = documents.getOpenDocumentsOrdered().map((doc) => ({ ...doc }));
      checks = await openGraphDiagnostics(read(ids), { open, project, projectDocument: projectDocument() });
      const after = inputs();
      if (before.length === after.length && before.every((value, index) => value === after[index])) break;
    }
    return checks.filter((entry) => documents.getDocument(entry.documentId));
  };

  return {
    check,
    /**
     * Checks every open graph document and hands the result to the subscribers, which list it: for a save or an export,
     * which know nothing of Compiler Results and go on when a check fails.
     */
    show: async (): Promise<void> => {
      try {
        const checks = await check();
        for (const listener of [...listeners]) listener(checks);
      } catch (error) {
        console.error("[compile] could not check the open graphs", error);
      }
    },
    subscribe: (listener: GraphChecksListener): (() => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export type OpenGraphChecks = ReturnType<typeof createOpenGraphChecks>;
