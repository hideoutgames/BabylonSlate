import { isAnimGraphDocumentKind, type ProjectDocument } from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { loadedModule } from "../lib/loaded-module";
import type { DocumentService, OpenDocument } from "./document-service";
import { extensionNodesFingerprint } from "./extension-nodes";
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

/** The checks themselves, loaded with the first compile; Play's Animation Graph checks share them. */
export const graphDiagnosticsModule = loadedModule(() => import("./open-graph-diagnostics"));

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
  /**
   * What a check of the documents named by `ids` reads, compared by identity. A closed document's file is covered by the
   * registry's generation, on storage where that is enough (`followsFile`).
   */
  const inputs = (ids: readonly string[] | undefined): unknown[] => {
    const open = documents.getOpenDocumentsOrdered();
    const settings = projectDocument()?.settings;
    return [
      project.registry, project.registry?.generation, JSON.stringify(ids), extensionNodesFingerprint(),
      settings?.saveGame?.definitionGuid, JSON.stringify(settings?.colorPalettes),
      open.some((doc) => doc.ref.kind === "extension-graph") ? project.extensions.getSnapshot().assetTypes : null,
      ...open.flatMap((doc) => [doc.id, doc.content]),
    ];
  };
  /**
   * Whether the registry stands for a stored file: only on a content root with strong source revisions, as for the other
   * contents Play keeps. On other storage the file is read at every check.
   */
  const followsFile = (path: string): boolean => {
    const { registry } = project;
    const asset = registry?.getByPath(path);
    return asset !== undefined && registry?.storageFor(asset.rootId).hasStrongSourceRevisions === true;
  };
  const same = (left: readonly unknown[], right: readonly unknown[]) =>
    left.length === right.length && left.every((value, index) => value === right[index]);
  /** The last finished check with what it read: the same inputs give its result again. */
  let kept: { inputs: readonly unknown[]; checks: readonly GraphCheck[] } | null = null;
  /** How often the kept result was dropped by `forget`: a check that began before keeps nothing. */
  let forgotten = 0;

  /**
   * The problems of the open graph documents, all or those named, in their content as it is now. With nothing changed
   * since the last check, the callers get the same rows again, so none may change them in place.
   */
  const check = async (ids?: readonly string[]): Promise<readonly GraphCheck[]> => {
    if (read(ids).length === 0) {
      kept = null;
      return [];
    }
    if (kept && same(kept.inputs, inputs(ids))) return kept.checks;
    kept = null;
    const began = forgotten;
    const { openGraphDiagnostics } = await graphDiagnosticsModule();
    let checks: GraphCheck[] = [];
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const before = inputs(ids);
      const open = documents.getOpenDocumentsOrdered().map((doc) => ({ ...doc }));
      let keep = true;
      checks = await openGraphDiagnostics(read(ids), {
        open, projectDocument: projectDocument(),
        project: {
          registry: project.registry,
          extensions: project.extensions,
          loadDocument: (kind, path, ...options) => {
            keep &&= followsFile(path);
            return project.loadDocument(kind, path, ...options).catch((error: unknown) => {
              // Left out of the rows: the next check tries the file again.
              keep = false;
              throw error;
            });
          },
        },
      });
      if (!same(before, inputs(ids))) continue;
      if (keep && began === forgotten) kept = { inputs: before, checks };
      break;
    }
    return checks.filter((entry) => documents.getDocument(entry.documentId));
  };

  return {
    check,
    /** Drops the kept result, which holds its project's registry and documents (project open and close). */
    forget: (): void => {
      kept = null;
      forgotten += 1;
    },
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
