/**
 * Compiling Code assets for Play, Simulate, Compile on Save, Preview Build and packaging: each
 * Code document becomes the `ScriptBundleEntry` a graph Class compiles to (`compileCodeAsset`), and
 * each problem in its source a Compiler Results diagnostic at its line, which blocks Play like a
 * graph error. Sucrase and acorn load only when there is a Code document to read.
 */
import type { ScriptBundleEntry } from "@haptic/bridge";
import { codeHeaderMembersToStore } from "@haptic/assets";
import { codeSourceFileName, customCompositeError, documentId, normalizeCodeAsset } from "@haptic/core";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import type { DefaultSchemas, Diagnostic } from "@haptic/scripting";
import { codeEngineClassName, ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";
import { classIdFromClassAsset, type ClassAssetRef } from "../lib/class-asset-lookup";
import { applyCodeApi, type CodeApiCompileOptions } from "../lib/code-api-compile";
import { applyCodeClassValues, codeClassValues } from "../lib/code-class-values";
import { codeApiMembersOf } from "../lib/code-api-members";
import { codeComponentUse } from "../lib/code-object-refs";
import {
  CODE_SOURCE_NODE_ID,
  compileCodeAsset,
  type CodeAncestor,
} from "../lib/code-compile";
import { codeHeaderWith, codeParentName, isEngineClassName, resolveCodeParent, type CodeHeader, type CodeParentCatalog } from "../lib/code-header";
import type { CodeSourceAnalysis, CodeSourceDiagnostic } from "../lib/code-source";
import { codeEngineBaseOf, codeEngineMembersFor, engineClassDisplayName } from "../lib/code-members";
import { codeUnreachableMemberDiagnostics } from "../lib/code-validation";
import { codeDroppedAsyncDiagnostics } from "../lib/code-async-calls";
import { codeInterfaceDiagnostics, resolveCodeInterface, type CodeInterfaceAsset } from "../lib/code-interfaces";
import { loadCodeTools, type CodeTools } from "../lib/code-tools";
import { classDisplayNameForGraphPath, classIdForGraphPath, type CodeGraphCompileClass } from "./script-compiler";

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
   * among the compiled documents: a Code tab checks its `super` calls and the `async` methods it starts against them.
   */
  headerMethods?: (classId: string) => ReadonlyArray<{ name: string; sealed?: boolean; isAsync?: boolean }> | undefined;
  /** A Code class's Event Dispatchers from its saved header (their names as graphs show them), as `headerMethods`. */
  headerDispatchers?: (classId: string) => readonly string[] | undefined;
  /**
   * The classes `extends` may name (`codeParentCatalog`); without it a Code parent is named by its class id. The
   * compiled documents' own class names (from their sources) replace their saved ones.
   */
  parentCatalog?: CodeParentCatalog;
  /** The project's Enums and Structures: what an interface call's outputs read when nothing answers. */
  typeSchemas?: DefaultSchemas;
}

/** The 1-based line and column of `offset` in `source`. */
function lineColumnOf(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, Math.max(0, offset));
  const line = before.split("\n").length;
  return { line, column: offset - (before.lastIndexOf("\n") + 1) + 1 };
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

/**
 * Why the compiled module of `entry` does not parse, at the authored line, or null: a name the source declares that the
 * module binds itself (its Parent's). Every script of a game loads together, so one such module would stop them all.
 * The engine functions above `__define` are not read: they are the node registry's code, and may be long.
 */
function moduleSyntaxProblem(entry: ScriptBundleEntry, parse: CodeTools["parse"]): CodeSourceDiagnostic | null {
  const define = entry.source.search(/^export function __define\(/m);
  const above = entry.source.slice(0, define).split("\n").length - 1;
  try {
    parse(entry.source.slice(define));
    return null;
  } catch (error) {
    const { message, loc } = error as Error & { loc?: { line: number; column: number } };
    const anchor = loc && entry.anchors.find((candidate) => candidate.line === loc.line + above);
    return {
      code: "code.syntax",
      message: `The compiled class does not parse: ${message.replace(/ \(\d+:\d+\)$/, "")}.`,
      line: anchor?.bodyLine ?? 1,
      column: loc && anchor ? anchor.bodyColumnMap?.[loc.column] ?? loc.column + 1 : 1,
    };
  }
}

/** Why `parentClassId` cannot be a Code asset's parent, or null. */
export function codeParentError(parentClassId: string, options: CodeCompileOptions): string | null {
  if (options.codeClassIds.has(parentClassId) || ENGINE_CODE_BASE_CLASSES.includes(parentClassId)) return null;
  if (engineParentOf(parentClassId) !== undefined) {
    return `A Code class cannot extend ${codeEngineClassName(parentClassId)}; choose an engine base a Class can extend, or another Code asset.`;
  }
  // A Parent that is no class of the project was deleted (or never existed): choose another.
  if (options.parentOf(parentClassId) == null) return customCompositeError(parentClassId) ?? `Unknown parent ${parentClassId}.`;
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
  const baseCatalog = options.parentCatalog ?? { codeClasses: new Map([...options.codeClassIds].map((id) => [id, [{ classId: id, path: id }]])), graphClasses: new Set<string>() };
  const analyses = new Map<string, CodeSourceAnalysis>();
  const analysisOf = (classId: string): CodeSourceAnalysis | null => {
    const doc = byClassId.get(classId);
    if (!doc) return null;
    let analysis = analyses.get(classId);
    if (!analysis) {
      analysis = tools.analyze(normalizeCodeAsset(doc.content).source, codeParentName(doc.parentClassId?.trim() || "Object", baseCatalog));
      analyses.set(classId, analysis);
    }
    return analysis;
  };
  const bundles: ScriptBundleEntry[] = [];
  const diagnostics: Diagnostic[] = [];
  // Each class's parent is what its `extends` names, resolved against the catalog with the compiled sources' own names.
  const ownNames = new Map<string, string>();
  for (const doc of documents) {
    if (normalizeCodeAsset(doc.content).sourceMissing) continue;
    const name = analysisOf(classIdForGraphPath(doc.path))?.className;
    if (name) ownNames.set(classIdForGraphPath(doc.path), name);
  }
  const codeClasses = new Map<string, Array<{ classId: string; path: string }>>();
  for (const [name, entries] of baseCatalog.codeClasses) {
    for (const entry of entries) {
      if (ownNames.has(entry.classId)) continue;
      codeClasses.set(name, [...codeClasses.get(name) ?? [], entry]);
    }
  }
  for (const doc of documents) {
    const classId = classIdForGraphPath(doc.path);
    const name = ownNames.get(classId);
    if (name) codeClasses.set(name, [...codeClasses.get(name) ?? [], { classId, path: doc.path }]);
  }
  const interfaceCatalog = baseCatalog.interfaces ?? [];
  const catalog: CodeParentCatalog = { ...baseCatalog, codeClasses, interfaces: interfaceCatalog };
  const resolved = new Map<string, { parentClassId: string } | { error: string }>();
  for (const doc of documents) {
    const classId = classIdForGraphPath(doc.path);
    const analysis = normalizeCodeAsset(doc.content).sourceMissing ? null : analysisOf(classId);
    if (analysis?.extendsName) resolved.set(classId, resolveCodeParent(analysis.extendsName, catalog, classId));
  }
  const savedParentOf = options.parentOf;
  const parentOf = (id: string) => {
    const own = resolved.get(id);
    return own && "parentClassId" in own ? own.parentClassId : savedParentOf(id);
  };
  options = { ...options, parentOf, codeClassIds: new Set([...options.codeClassIds, ...ownNames.keys()]) };
  // A project class's name as a value (`Engine.Actor.spawnActor(Minion)`): its class id; a Function Library's, the
  // library; an Interface's, what `Engine.Interfaces` takes.
  const ancestryOf = (id: string) => walkAncestry(id, (ancestor) => parentOf(ancestor) ?? engineParentOf(ancestor) ?? null);
  // A library's functions: a compiled source's methods, else its saved header's, its parents' included.
  const ownFunctions = (id: string): readonly string[] | undefined => {
    const analysis = byClassId.has(id) ? analysisOf(id) : null;
    return analysis ? analysis.methods.map((method) => method.name) : baseCatalog.classFunctions?.get(id);
  };
  const classValues = codeClassValues(codeClasses, baseCatalog.graphClasses, {
    interfaces: interfaceCatalog,
    typeSchemas: options.typeSchemas,
    libraryFunctions: (id) => {
      const lineage = ancestryOf(id).filter((ancestor) => engineParentOf(ancestor) === undefined);
      const lists = lineage.map(ownFunctions);
      return lists.every((list) => list !== undefined) ? lists.flat() as string[] : undefined;
    },
    libraryOf: (id) => {
      const ancestry = ancestryOf(id);
      return ancestry.includes("EditorFunctionLibrary") ? "editor" : ancestry.includes("FunctionLibrary") ? "game" : null;
    },
  });
  const nameOfClass = new Map([...classValues].flatMap(([name, value]) => value.kind === "interface" ? [] : [[value.classId, name] as const]));
  // The interfaces each compiled class's `implements` names, resolved (unknown names are reported with the class).
  const declaredInterfaces = (id: string): CodeInterfaceAsset[] => (analysisOf(id)?.implementsNames ?? []).flatMap((written) => {
    const resolved = resolveCodeInterface(written.name, interfaceCatalog);
    return "iface" in resolved ? [resolved.iface] : [];
  });
  for (const doc of documents) {
    const classId = classIdForGraphPath(doc.path);
    // A Code asset whose `.ts` file is missing is broken: it compiles to nothing and says why.
    if (normalizeCodeAsset(doc.content).sourceMissing) {
      diagnostics.push({
        severity: "error", code: "code.source_missing", message: `The source file ${codeSourceFileName(doc.path)} is missing. Restore the .ts file, or delete the Code asset.`,
        assetGuid: doc.path, graphId: codeGraphId(doc.path), nodeId: CODE_SOURCE_NODE_ID,
      });
      continue;
    }
    const analysis = analysisOf(classId)!;
    const source = normalizeCodeAsset(doc.content).source;
    // A class named like an engine class would make `extends` ambiguous.
    if (analysis.className && isEngineClassName(analysis.className) && analysis.classNameRange) {
      diagnostics.push(diagnosticOf(doc.path, {
        code: "code.engine_class_name", message: `${analysis.className} is an engine class; give the class another name.`,
        ...lineColumnOf(source, analysis.classNameRange.start), length: analysis.className.length,
      }));
      continue;
    }
    const parent = resolved.get(classId);
    if (parent && "error" in parent) {
      const at = analysis.extendsRange ? lineColumnOf(source, analysis.extendsRange.start) : { line: 1, column: 1 };
      diagnostics.push(diagnosticOf(doc.path, { code: "code.parent", message: parent.error, ...at, length: analysis.extendsName.length }));
      continue;
    }
    // Without a usable `extends` the source's own diagnostics say why; the saved parent stands in meanwhile.
    const parentClassId = parent?.parentClassId ?? (doc.parentClassId?.trim() || "Object");
    const parentError = codeParentError(parentClassId, options);
    if (parentError) {
      diagnostics.push(diagnosticOf(doc.path, { code: "code.parent", message: parentError, line: 1, column: 1 }));
      continue;
    }
    const ancestors: CodeAncestor[] = [];
    const ancestorMethods: string[] = [];
    const sealedAncestorMethods = new Map<string, string>();
    const sealAll = (id: string, methods: ReadonlyArray<{ name: string; sealed?: boolean }>) => {
      for (const method of methods) if (method.sealed && !sealedAncestorMethods.has(method.name)) sealedAncestorMethods.set(method.name, id);
    };
    // Whether each inherited method is `async`; the nearest class's is the one that runs.
    const ancestorAsync = new Map<string, boolean>();
    const noteAsync = (methods: ReadonlyArray<{ name: string; isAsync?: boolean; isGenerator?: boolean }>) => {
      for (const method of methods) if (!ancestorAsync.has(method.name)) ancestorAsync.set(method.name, method.isAsync === true && method.isGenerator !== true);
    };
    const ancestorDispatchers: string[] = [];
    const inheritedInterfaces: CodeInterfaceAsset[] = [];
    for (const id of walkAncestry(parentClassId, (ancestor) => options.parentOf(ancestor) ?? engineParentOf(ancestor) ?? null)) {
      if (!options.codeClassIds.has(id)) break;
      const analysis = analysisOf(id);
      if (analysis) {
        ancestors.push({ classId: id, analysis });
        ancestorMethods.push(...analysis.methods.map((method) => method.name));
        sealAll(id, analysis.methods);
        noteAsync(analysis.methods);
        ancestorDispatchers.push(...analysis.dispatchers.map((dispatcher) => dispatcher.dispatcherName));
        inheritedInterfaces.push(...declaredInterfaces(id));
      } else {
        const methods = options.headerMethods?.(id) ?? [];
        ancestorMethods.push(...methods.map((method) => method.name));
        sealAll(id, methods);
        noteAsync(methods);
        ancestorDispatchers.push(...options.headerDispatchers?.(id) ?? []);
      }
    }
    const interfaces = codeInterfaceDiagnostics(analysis, source, interfaceCatalog, ancestorMethods, {
      members: codeEngineMembersFor(parentClassId, options.parentOf),
      baseName: engineClassDisplayName(codeEngineBaseOf(parentClassId, options.parentOf)),
    });
    if (interfaces.diagnostics.some((entry) => entry.severity !== "warning")) {
      diagnostics.push(...interfaces.diagnostics.map((entry) => diagnosticOf(doc.path, entry)));
      continue;
    }
    const ancestry = walkAncestry(parentClassId, (ancestor) => options.parentOf(ancestor) ?? engineParentOf(ancestor) ?? null);
    const editorCode = ancestry.includes("EditorUtilityObject") || ancestry.includes("EditorFunctionLibrary");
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
      sealedAncestorMethods,
      inheritedMembers: new Set(codeApiMembersOf(codeEngineBaseOf(parentClassId, options.parentOf)).map((member) => member.name)),
      graphId: codeGraphId(doc.path),
      interfaces: interfaces.interfaces,
      inheritedInterfaces,
      types: catalog,
      engineBase: codeEngineBaseOf(parentClassId, options.parentOf),
      ancestorDispatchers,
    }), analysisOf(classId)!, tools.parse, { ...options, source: normalizeCodeAsset(doc.content).source, engineBase: codeEngineBaseOf(parentClassId, options.parentOf), editorTool: editorCode });
    const valued = applyCodeClassValues(result, analysis.stripped, analysis.extendsName, tools.parse, classValues, editorCode);
    const engineBase = codeEngineBaseOf(parentClassId, options.parentOf);
    // Only a source the other checks accept parses for certain.
    const components = valued.entry ? codeComponentUse(analysis.stripped, source, tools.parse, (id) => nameOfClass.get(id)) : null;
    if (components && components.assigned.length > 0 && valued.entry?.code) {
      valued.entry = { ...valued.entry, code: { ...valued.entry.code, assigned: components.assigned } };
    }
    diagnostics.push(...[...interfaces.diagnostics, ...valued.diagnostics, ...components?.diagnostics ?? [], ...codeUnreachableMemberDiagnostics(analysis, engineBase), ...codeDroppedAsyncDiagnostics(analysis.stripped, source, tools.parse, ancestorAsync)].map((entry) => diagnosticOf(doc.path, entry)));
    if (components?.diagnostics.some((entry) => entry.severity !== "warning")) continue;
    const broken = valued.entry && moduleSyntaxProblem(valued.entry, tools.parse);
    if (broken) diagnostics.push(diagnosticOf(doc.path, broken));
    else if (valued.entry) bundles.push(valued.entry);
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

/**
 * The header a save writes for a Code asset (`codeHeaderWith`, without the names its ids give: `codeHeaderMembersToStore`),
 * loading the Code tools on first use. The registry fills the names in when it indexes the header.
 */
export async function codeHeaderForSave(
  payload: unknown,
  previousParent: string | null | undefined,
  assets: readonly ClassAssetRef[] = [],
  classId = "",
): Promise<CodeHeader> {
  const header = codeHeaderWith(await loadCodeTools(), payload, previousParent, assets, classId);
  return { ...header, meta: codeHeaderMembersToStore(header.meta) };
}

const withInterfaceMethods = (interfaceMethods: NonNullable<CodeGraphCompileClass["interfaceMethods"]>) => interfaceMethods.length > 0 ? { interfaceMethods } : {};

/**
 * The Code classes graphs compile against (`GraphCompileCacheOptions.codeClasses`): each one's parent and the Title
 * Case names of its `async` methods, which a graph's Call waits for. Compiled `entries` win; a Code asset among
 * `headers` that is not compiled here gives its saved header's (`CodeHeaderMeta` functions marked `async`).
 */
export function codeGraphCompileClasses(
  entries: readonly ScriptBundleEntry[],
  headers: ReadonlyArray<ClassAssetRef> = [],
): CodeGraphCompileClass[] {
  const byClass = new Map<string, CodeGraphCompileClass>();
  for (const asset of headers) {
    if (asset.header.type !== "Code") continue;
    const functions = Array.isArray(asset.header.payload?.functions) ? asset.header.payload.functions as Array<{ name?: unknown; async?: unknown; implementsInterface?: { assetGuid: string; methodId: string } }> : [];
    const classId = classIdFromClassAsset(asset);
    byClass.set(classId, {
      classId,
      parentClassId: asset.header.parentClass ?? "Object",
      asyncFunctions: functions.flatMap((fn) => fn.async === true && typeof fn.name === "string" ? [fn.name] : []),
      ...withInterfaceMethods(functions.flatMap((fn) => fn.implementsInterface && typeof fn.name === "string"
        ? [{ interfaceGuid: fn.implementsInterface.assetGuid, methodId: fn.implementsInterface.methodId, method: fn.name }] : [])),
    });
  }
  for (const entry of entries) {
    if (!entry.code) continue;
    byClass.set(entry.classId, {
      classId: entry.classId,
      parentClassId: entry.parentClassId ?? "Object",
      asyncFunctions: entry.entryPoints.flatMap((point) => !point.event && point.isAsync && point.title ? [point.title] : []),
      ...withInterfaceMethods((entry.interfaceImplementations ?? []).map(({ interfaceGuid, method }) => ({ interfaceGuid, method }))),
    });
  }
  return [...byClass.values()];
}
