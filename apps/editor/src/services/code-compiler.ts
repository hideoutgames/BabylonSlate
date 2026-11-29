/**
 * Compiling Code assets for Play, Simulate, Compile on Save, Preview Build and packaging: each
 * Code document becomes the `ScriptBundleEntry` a graph Class compiles to (`compileCodeAsset`), and
 * each problem in its source a Compiler Results diagnostic at its line, which blocks Play like a
 * graph error. Sucrase and acorn load only when there is a Code document to read.
 */
import type { ScriptBundleEntry } from "@haptic/bridge";
import { codeSourceFileName, documentId, normalizeCodeAsset, type ConsoleCommandMetadata } from "@haptic/core";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import type { Diagnostic } from "@haptic/scripting";
import { ENGINE_BASE_CLASSES, classParentLookup, type ClassAssetRef } from "../lib/class-asset-lookup";
import { applyCodeApi, type CodeApiCompileOptions } from "../lib/code-api-compile";
import {
  CODE_SOURCE_NODE_ID,
  codeConsoleCommand,
  codeHeaderMeta,
  compileCodeAsset,
  type CodeAncestor,
  type CodeHeaderMeta,
} from "../lib/code-compile";
import type { CodeSourceAnalysis, CodeSourceDiagnostic } from "../lib/code-source";
import { codeEngineBaseOf, codeEngineMembersFor, engineClassDisplayName } from "../lib/code-members";
import { loadCodeTools, type CodeTools } from "../lib/code-tools";
import { classDisplayNameForGraphPath, classIdForGraphPath } from "./script-compiler";

export interface CodeCompileDocument {
  path: string;
  /** The Code payload: source, Tick settings and defaults. */
  content: unknown;
  /** The header parent class: an engine base or another Code asset's class id. */
  parentClassId?: string | null;
  /** The asset's name; the file name without its suffix when absent. */
  className?: string;
}

export interface CodeCompileOptions extends CodeApiCompileOptions {
  /** The project's class parents (graph Classes and Code assets alike). */
  parentOf: (classId: string) => string | null | undefined;
  /** Class ids of every Code asset in the project, so a graph Class parent is refused. */
  codeClassIds: ReadonlySet<string>;
  /**
   * A Code class's public methods from its saved header (`CodeHeaderMeta.codeMethods`), for an ancestor that is not
   * among the compiled documents: a Code tab checks its `super` calls against them.
   */
  headerMethods?: (classId: string) => readonly string[] | undefined;
}

/** The Document id a Code asset's diagnostics and anchors name. */
export function codeGraphId(path: string): string {
  return documentId({ kind: "code", path });
}

function diagnosticOf(path: string, entry: CodeSourceDiagnostic): Diagnostic {
  return {
    severity: entry.severity ?? "error",
    code: entry.code,
    message: `Line ${entry.line}: ${entry.message}`,
    assetGuid: path,
    graphId: codeGraphId(path),
    nodeId: CODE_SOURCE_NODE_ID,
    bodyLine: entry.line,
    bodyColumn: entry.column,
    ...(entry.length !== undefined ? { bodyLength: entry.length } : {}),
  };
}

/** Why `parentClassId` cannot be a Code asset's parent, or null. */
export function codeParentError(parentClassId: string, options: CodeCompileOptions): string | null {
  if (options.codeClassIds.has(parentClassId) || (ENGINE_BASE_CLASSES as readonly string[]).includes(parentClassId)) return null;
  if (engineParentOf(parentClassId) !== undefined) {
    return `A Code class cannot extend ${parentClassId}; choose an engine base a Class can extend, or another Code asset.`;
  }
  // A Parent that is no class of the project was deleted (or never existed): choose another.
  if (options.parentOf(parentClassId) == null) return `The Parent ${parentClassId} does not exist; choose another Parent in the Inspector.`;
  return `A Code class extends an engine base or another Code asset, not the Class ${parentClassId}.`;
}

/**
 * Compiles `documents` with `tools`: one entry per document whose source has no errors, and the
 * diagnostics of the rest. Code parents are read from `documents` (a Play closure holds every
 * ancestor of the Code classes in it).
 */
export function compileCodeDocumentsWith(
  tools: CodeTools,
  documents: readonly CodeCompileDocument[],
  options: CodeCompileOptions,
): { bundles: ScriptBundleEntry[]; diagnostics: Diagnostic[] } {
  const byClassId = new Map(documents.map((doc) => [classIdForGraphPath(doc.path), doc]));
  const analyses = new Map<string, CodeSourceAnalysis>();
  const analysisOf = (classId: string): CodeSourceAnalysis | null => {
    const doc = byClassId.get(classId);
    if (!doc) return null;
    let analysis = analyses.get(classId);
    if (!analysis) {
      analysis = tools.analyze(normalizeCodeAsset(doc.content).source, doc.parentClassId?.trim() || "Object");
      analyses.set(classId, analysis);
    }
    return analysis;
  };
  const bundles: ScriptBundleEntry[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const doc of documents) {
    const classId = classIdForGraphPath(doc.path);
    const parentClassId = doc.parentClassId?.trim() || "Object";
    // A Code asset whose `.ts` file is missing is broken: it compiles to nothing and says why.
    if (normalizeCodeAsset(doc.content).sourceMissing) {
      diagnostics.push({
        severity: "error", code: "code.source_missing", message: `The source file ${codeSourceFileName(doc.path)} is missing.`,
        assetGuid: doc.path, graphId: codeGraphId(doc.path), nodeId: CODE_SOURCE_NODE_ID,
      });
      continue;
    }
    const parentError = codeParentError(parentClassId, options);
    if (parentError) {
      diagnostics.push(diagnosticOf(doc.path, { code: "code.parent", message: parentError, line: 1, column: 1 }));
      continue;
    }
    const ancestors: CodeAncestor[] = [];
    const ancestorMethods: string[] = [];
    for (const id of walkAncestry(parentClassId, (ancestor) => options.parentOf(ancestor) ?? engineParentOf(ancestor) ?? null)) {
      if (!options.codeClassIds.has(id)) break;
      const analysis = analysisOf(id);
      if (analysis) {
        ancestors.push({ classId: id, analysis, payload: normalizeCodeAsset(byClassId.get(id)!.content) });
        ancestorMethods.push(...analysis.methods.map((method) => method.name));
      } else ancestorMethods.push(...options.headerMethods?.(id) ?? []);
    }
    const ancestry = walkAncestry(parentClassId, (ancestor) => options.parentOf(ancestor) ?? engineParentOf(ancestor) ?? null);
    const result = applyCodeApi(compileCodeAsset({
      analysis: analysisOf(classId)!,
      path: doc.path,
      classId,
      className: doc.className?.trim() || classDisplayNameForGraphPath(doc.path),
      parentClassId,
      payload: doc.content,
      members: codeEngineMembersFor(parentClassId, options.parentOf),
      baseName: engineClassDisplayName(codeEngineBaseOf(parentClassId, options.parentOf)),
      parentName: options.codeClassIds.has(parentClassId) ? parentClassId : engineClassDisplayName(parentClassId),
      isActor: ancestry.includes("Actor"),
      ancestors,
      ancestorMethods,
      graphId: codeGraphId(doc.path),
    }), analysisOf(classId)!, tools.parse, { ...options, source: normalizeCodeAsset(doc.content).source, engineBase: codeEngineBaseOf(parentClassId, options.parentOf) });
    diagnostics.push(...result.diagnostics.map((entry) => diagnosticOf(doc.path, entry)));
    if (result.entry) bundles.push(result.entry);
  }
  return { bundles, diagnostics };
}

/** `compileCodeDocumentsWith`, loading the tools only when there is a document. */
export async function compileCodeDocuments(
  documents: readonly CodeCompileDocument[],
  options: CodeCompileOptions,
): Promise<{ bundles: ScriptBundleEntry[]; diagnostics: Diagnostic[] }> {
  if (documents.length === 0) return { bundles: [], diagnostics: [] };
  return compileCodeDocumentsWith(await loadCodeTools(), documents, options);
}

/** The engine base at the root of `parentClassId`'s ancestry. */
export function codeRootClass(parentClassId: string, parentOf?: (classId: string) => string | null | undefined): string {
  const ancestry = walkAncestry(parentClassId, (id) => parentOf?.(id) ?? engineParentOf(id) ?? null);
  return ancestry.find((id) => engineParentOf(id) !== undefined) ?? "Object";
}

/**
 * What a saved Code asset's header holds, reading its source with the tools (loaded on first use): its
 * `codeHeaderMeta`, and for a Debug Command class the console command it registers (`codeConsoleCommand`).
 */
export async function codeHeaderForSave(
  payload: unknown,
  parentClassId: string | null | undefined,
  assets: readonly ClassAssetRef[] = [],
  classId = "",
): Promise<{ meta: CodeHeaderMeta; consoleCommand?: ConsoleCommandMetadata }> {
  const tools = await loadCodeTools();
  const parent = parentClassId?.trim() || "Object";
  const parentOf = classParentLookup(assets);
  const analysis = tools.analyze(normalizeCodeAsset(payload).source, parent);
  const meta = codeHeaderMeta(analysis, payload, codeRootClass(parent, parentOf));
  const isCommand = walkAncestry(parent, (id) => parentOf(id) ?? engineParentOf(id) ?? null).includes("DebugCommand");
  if (!isCommand || !classId) return { meta };
  return { meta, consoleCommand: codeConsoleCommand(classId, analysis.methods.find((method) => method.name === "run")) };
}
