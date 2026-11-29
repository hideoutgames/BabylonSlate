/**
 * Compiling Code assets for Play, Simulate, Compile on Save, Preview Build and packaging: each
 * Code document becomes the `ScriptBundleEntry` a graph Class compiles to (`compileCodeAsset`), and
 * each problem in its source a Compiler Results diagnostic at its line, which blocks Play like a
 * graph error. Sucrase and acorn load only when there is a Code document to read.
 */
import type { ScriptBundleEntry } from "@haptic/bridge";
import {
  classHeaderMeta,
  codeLifecycleMethod,
  documentId,
  humanizePropertyLabel,
  normalizeCodeAsset,
  type ClassHeaderMeta,
} from "@haptic/core";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import type { Diagnostic } from "@haptic/scripting";
import { CODE_ENGINE_BASE_CLASSES, classParentLookup, type ClassAssetRef } from "../lib/class-asset-lookup";
import {
  CODE_RETURN_VALUE,
  CODE_SOURCE_NODE_ID,
  codeAnnotationType,
  codeFieldType,
  codeMethodReturns,
  compileCodeAsset,
  type CodeAncestor,
} from "../lib/code-compile";
import type { CodeSourceAnalysis, CodeSourceDiagnostic } from "../lib/code-source";
import { codeLifecycleFor } from "../lib/code-template";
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

export interface CodeCompileOptions {
  /** The project's class parents (graph Classes and Code assets alike). */
  parentOf: (classId: string) => string | null | undefined;
  /** Class ids of every Code asset in the project, so a graph Class parent is refused. */
  codeClassIds: ReadonlySet<string>;
}

/** The Document id a Code asset's diagnostics and anchors name. */
export function codeGraphId(path: string): string {
  return documentId({ kind: "code", path });
}

function diagnosticOf(path: string, entry: CodeSourceDiagnostic): Diagnostic {
  return {
    severity: "error",
    code: entry.code,
    message: `Line ${entry.line}: ${entry.message}`,
    assetGuid: path,
    graphId: codeGraphId(path),
    nodeId: CODE_SOURCE_NODE_ID,
    bodyLine: entry.line,
    bodyColumn: entry.column,
  };
}

/** Why `parentClassId` cannot be a Code asset's parent, or null. */
export function codeParentError(parentClassId: string, options: Pick<CodeCompileOptions, "codeClassIds">): string | null {
  if (options.codeClassIds.has(parentClassId) || CODE_ENGINE_BASE_CLASSES.includes(parentClassId)) return null;
  return engineParentOf(parentClassId) !== undefined || parentClassId === "Object"
    ? `A Code class cannot extend ${parentClassId}; choose an Actor, component, Object, Game Instance or subsystem base, or another Code asset.`
    : `A Code class extends an engine base or another Code asset, not the Class ${parentClassId}.`;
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
    const parentError = codeParentError(parentClassId, options);
    if (parentError) {
      diagnostics.push(diagnosticOf(doc.path, { code: "code.parent", message: parentError, line: 1, column: 1 }));
      continue;
    }
    const ancestors: CodeAncestor[] = [];
    for (const id of walkAncestry(parentClassId, (ancestor) => options.parentOf(ancestor) ?? engineParentOf(ancestor) ?? null)) {
      if (!options.codeClassIds.has(id)) break;
      const analysis = analysisOf(id);
      if (analysis) ancestors.push({ classId: id, analysis, payload: normalizeCodeAsset(byClassId.get(id)!.content) });
    }
    const ancestry = walkAncestry(parentClassId, (ancestor) => options.parentOf(ancestor) ?? engineParentOf(ancestor) ?? null);
    const result = compileCodeAsset({
      analysis: analysisOf(classId)!,
      path: doc.path,
      classId,
      className: doc.className?.trim() || classDisplayNameForGraphPath(doc.path),
      parentClassId,
      payload: doc.content,
      lifecycle: codeLifecycleFor(parentClassId, options.parentOf),
      isActor: ancestry.includes("Actor"),
      ancestors,
      graphId: codeGraphId(doc.path),
    });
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

/** A saved Code asset's header payload: its class members, its fields' values and its root engine base. */
export type CodeHeaderMeta = ClassHeaderMeta & {
  /** Each field's value as the class starts with it (the asset's default, else a literal initialiser), by variable name. */
  variableDefaults: Record<string, unknown>;
  /** The engine base at the root of its parents (`Actor`, `ActorComponent`, …). */
  rootClass: string;
};

/**
 * The class members a saved Code asset's header lists, in a Class header's shape (`classHeaderMeta`),
 * so a graph Class extending it reads its functions and variables as it reads a closed Class's:
 * one function per public method (inputs per parameter, a Return Value when it returns one) and
 * one variable per field with an initialiser. A Code Component reads the defaults and root base.
 */
export function codeHeaderMeta(
  analysis: Pick<CodeSourceAnalysis, "methods" | "fields">,
  payload?: unknown,
  rootClass = "Object",
): CodeHeaderMeta {
  const defaults = normalizeCodeAsset(payload).defaults;
  const variableDefaults: Record<string, unknown> = {};
  for (const field of analysis.fields) {
    if (Object.hasOwn(defaults, field.name)) variableDefaults[field.variable] = defaults[field.name];
    else if (!field.computed) variableDefaults[field.variable] = field.literal;
  }
  return {
    ...classHeaderMeta({
      members: [
        ...analysis.fields.map((field) => ({
          id: `code:${field.name}`,
          kind: "variable",
          name: field.variable,
          typeId: codeFieldType(field),
        })),
        ...analysis.methods.filter((method) => !codeLifecycleMethod(method.name) && !method.isGenerator).map((method) => ({
          id: `code:${method.name}`,
          kind: "function",
          name: humanizePropertyLabel(method.name),
          pins: [
            ...method.params.map((param) => ({
              name: humanizePropertyLabel(param.name),
              typeId: codeAnnotationType(param.annotation),
              direction: "in" as const,
            })),
            ...(codeMethodReturns(method)
              ? [{ name: CODE_RETURN_VALUE, typeId: codeAnnotationType(method.returnAnnotation), direction: "out" as const }]
              : []),
          ],
        })),
      ],
    }),
    variableDefaults,
    rootClass,
  };
}

/** The engine base at the root of `parentClassId`'s ancestry. */
export function codeRootClass(parentClassId: string, parentOf?: (classId: string) => string | null | undefined): string {
  const ancestry = walkAncestry(parentClassId, (id) => parentOf?.(id) ?? engineParentOf(id) ?? null);
  return ancestry.find((id) => CODE_ENGINE_BASE_CLASSES.includes(id) || engineParentOf(id) !== undefined || id === "Object") ?? "Object";
}

/** `codeHeaderMeta` of a Code payload, reading its source with the tools (loaded on first use). */
export async function codeHeaderMetaForSave(
  payload: unknown,
  parentClassId: string | null | undefined,
  assets: readonly ClassAssetRef[] = [],
): Promise<CodeHeaderMeta> {
  const tools = await loadCodeTools();
  const parent = parentClassId?.trim() || "Object";
  return codeHeaderMeta(tools.analyze(normalizeCodeAsset(payload).source, parent), payload, codeRootClass(parent, classParentLookup(assets)));
}
