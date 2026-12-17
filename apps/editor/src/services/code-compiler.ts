/**
 * Compiling Code assets for Play, Simulate, Compile on Save, Preview Build and packaging: each
 * Code document becomes the `ScriptBundleEntry` a graph Class compiles to (`compileCodeAsset`), and
 * each problem in its source a Compiler Results diagnostic at its line, which blocks Play like a
 * graph error. Sucrase and acorn load only when there is a Code document to read.
 */
import type { ScriptBundleEntry } from "@haptic/bridge";
import { codeSourceFileName, documentId, normalizeCodeAsset, type ConsoleCommandMetadata } from "@haptic/core";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import { camelCaseName, type Diagnostic } from "@haptic/scripting";
import { ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";
import { classIdFromClassAsset, classParentLookup, type ClassAssetRef } from "../lib/class-asset-lookup";
import { applyCodeApi, type CodeApiCompileOptions } from "../lib/code-api-compile";
import { applyCodeClassValues, codeClassValues } from "../lib/code-class-values";
import { codeApiMembersOf } from "../lib/code-api-members";
import {
  CODE_SOURCE_NODE_ID,
  codeConsoleCommand,
  codeHeaderMeta,
  compileCodeAsset,
  type CodeAncestor,
  type CodeHeaderMeta,
} from "../lib/code-compile";
import type { CodeSourceAnalysis, CodeSourceDiagnostic } from "../lib/code-source";
import type { CodeTypeNames } from "../lib/code-types";
import { codeEngineBaseOf, codeEngineMembersFor, engineClassDisplayName } from "../lib/code-members";
import { codeUnreachableMemberDiagnostics } from "../lib/code-validation";
import { codeInterfaceCatalog, codeInterfaceDiagnostics, resolveCodeInterface, type CodeInterfaceAsset } from "../lib/code-interfaces";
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
   * among the compiled documents: a Code tab checks its `super` calls against them.
   */
  headerMethods?: (classId: string) => readonly string[] | undefined;
  /** A Code class's Event Dispatchers from its saved header (their names as graphs show them), as `headerMethods`. */
  headerDispatchers?: (classId: string) => readonly string[] | undefined;
  /**
   * The classes `extends` may name (`codeParentCatalog`); without it a Code parent is named by its class id. The
   * compiled documents' own class names (from their sources) replace their saved ones.
   */
  parentCatalog?: CodeParentCatalog;
}

/**
 * What an `extends` name can resolve to: the project's Code classes by class name, and its graph Classes; and with
 * its Enums and Structures, what a field or parameter annotation can name (`CodeTypeNames`).
 */
export interface CodeParentCatalog extends CodeTypeNames {
  /** Code classes by the name their source declares (their saved `codeClassName`), each asset's class id and path. */
  codeClasses: ReadonlyMap<string, ReadonlyArray<{ classId: string; path: string }>>;
  /** Class ids of graph Classes, which a Code class cannot extend. */
  graphClasses: ReadonlySet<string>;
  /** The Script Interfaces `implements` may name, with their functions (`codeInterfaceCatalog`). */
  interfaces?: readonly CodeInterfaceAsset[];
  /** Each class's own functions by the names Code calls them (camelCase; a Code class's method names), from its header. */
  classFunctions?: ReadonlyMap<string, readonly string[]>;
}

/** The catalog of `assets` (the project's and its enabled plugins'), from their headers alone. */
export function codeParentCatalog(assets: ReadonlyArray<ClassAssetRef>): CodeParentCatalog {
  const codeClasses = new Map<string, Array<{ classId: string; path: string }>>();
  const graphClasses = new Set<string>();
  const enums = new Map<string, string[]>();
  const structures = new Map<string, string[]>();
  for (const asset of assets) {
    if (asset.header.type === "Class") graphClasses.add(classIdFromClassAsset(asset));
    const named = asset.header.type === "Enum" ? enums : asset.header.type === "Structure" ? structures : null;
    if (named && asset.header.guid) named.set(asset.header.name, [...named.get(asset.header.name) ?? [], asset.header.guid]);
    if (asset.header.type !== "Code") continue;
    const classId = classIdFromClassAsset(asset);
    const saved = asset.header.payload?.codeClassName;
    const name = typeof saved === "string" && saved ? saved : classId;
    const list = codeClasses.get(name) ?? [];
    list.push({ classId, path: asset.path ?? classId });
    codeClasses.set(name, list);
  }
  const classFunctions = new Map<string, string[]>();
  for (const asset of assets) {
    const payload = asset.header.payload;
    if (asset.header.type === "Class" && Array.isArray(payload?.functions)) {
      classFunctions.set(classIdFromClassAsset(asset), payload.functions.flatMap((fn) => typeof (fn as { name?: unknown }).name === "string" ? [camelCaseName((fn as { name: string }).name)] : []));
    } else if (asset.header.type === "Code" && Array.isArray(payload?.codeMethods)) {
      classFunctions.set(classIdFromClassAsset(asset), payload.codeMethods.flatMap((fn) => typeof (fn as { name?: unknown }).name === "string" ? [(fn as { name: string }).name] : []));
    }
  }
  return { codeClasses, graphClasses, enums, structures, interfaces: codeInterfaceCatalog(assets), classFunctions };
}

/** Whether `name` is an engine class (a base a class can extend, or any other the engine defines). */
function isEngineClassName(name: string): boolean {
  return ENGINE_CODE_BASE_CLASSES.includes(name) || engineParentOf(name) !== undefined || name === "Object";
}

/**
 * The parent class id `extends <name>` resolves to for the Code class `self`: an engine base by its id, or the one
 * Code class whose source declares `name`. An unknown, ambiguous or graph Class name is an error.
 */
export function resolveCodeParent(name: string, catalog: CodeParentCatalog, self: string): { parentClassId: string } | { error: string } {
  if (isEngineClassName(name)) return { parentClassId: name };
  const matches = (catalog.codeClasses.get(name) ?? []).filter((entry) => entry.classId !== self);
  if (matches.length === 1) return { parentClassId: matches[0]!.classId };
  if (matches.length > 1) {
    return { error: `${name} is ambiguous: ${matches.map((entry) => entry.path).sort().join(" and ")} both declare it. Rename one of the classes.` };
  }
  if (catalog.graphClasses.has(name)) return { error: `A Code class cannot extend the graph Class ${name}.` };
  return { error: `Unknown parent ${name}.` };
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

/** Why `parentClassId` cannot be a Code asset's parent, or null. */
export function codeParentError(parentClassId: string, options: CodeCompileOptions): string | null {
  if (options.codeClassIds.has(parentClassId) || ENGINE_CODE_BASE_CLASSES.includes(parentClassId)) return null;
  if (engineParentOf(parentClassId) !== undefined) {
    return `A Code class cannot extend ${parentClassId}; choose an engine base a Class can extend, or another Code asset.`;
  }
  // A Parent that is no class of the project was deleted (or never existed): choose another.
  if (options.parentOf(parentClassId) == null) return `Unknown parent ${parentClassId}.`;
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
  // Each class's parent is what its `extends` names, resolved against the catalog with the compiled sources' own names.
  const baseCatalog = options.parentCatalog ?? { codeClasses: new Map([...options.codeClassIds].map((id) => [id, [{ classId: id, path: id }]])), graphClasses: new Set<string>() };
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
        severity: "error", code: "code.source_missing", message: `The source file ${codeSourceFileName(doc.path)} is missing.`,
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
    const ancestorDispatchers: string[] = [];
    const inheritedInterfaces: CodeInterfaceAsset[] = [];
    for (const id of walkAncestry(parentClassId, (ancestor) => options.parentOf(ancestor) ?? engineParentOf(ancestor) ?? null)) {
      if (!options.codeClassIds.has(id)) break;
      const analysis = analysisOf(id);
      if (analysis) {
        ancestors.push({ classId: id, analysis });
        ancestorMethods.push(...analysis.methods.map((method) => method.name));
        ancestorDispatchers.push(...analysis.dispatchers.map((dispatcher) => dispatcher.dispatcherName));
        inheritedInterfaces.push(...declaredInterfaces(id));
      } else {
        ancestorMethods.push(...options.headerMethods?.(id) ?? []);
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
      inheritedMembers: new Set(codeApiMembersOf(codeEngineBaseOf(parentClassId, options.parentOf)).map((member) => member.name)),
      graphId: codeGraphId(doc.path),
      interfaces: interfaces.interfaces,
      inheritedInterfaces,
      types: catalog,
      engineBase: codeEngineBaseOf(parentClassId, options.parentOf),
      ancestorDispatchers,
    }), analysisOf(classId)!, tools.parse, { ...options, source: normalizeCodeAsset(doc.content).source, engineBase: codeEngineBaseOf(parentClassId, options.parentOf) });
    const editorCode = ancestry.includes("EditorUtilityObject") || ancestry.includes("EditorFunctionLibrary");
    const valued = applyCodeClassValues(result, analysis.stripped, analysis.extendsName, tools.parse, classValues, editorCode);
    const engineBase = codeEngineBaseOf(parentClassId, options.parentOf);
    diagnostics.push(...[...interfaces.diagnostics, ...valued.diagnostics, ...codeUnreachableMemberDiagnostics(analysis, engineBase)].map((entry) => diagnosticOf(doc.path, entry)));
    if (valued.entry) bundles.push(valued.entry);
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
 * What a saved Code asset's header holds, reading its source with the tools (loaded on first use): its parent
 * (`extends` resolved against `assets`: the engine base or Code class it names; the name itself when it resolves
 * to nothing, `previousParent` without one), its `codeHeaderMeta` with the class name its source declares
 * (`codeClassName`, by which other Code classes extend it), and for a Debug Command that defines `run` the console
 * command it registers (`codeConsoleCommand`: its `static debugCommand` and `run`'s parameters).
 */
export async function codeHeaderForSave(
  payload: unknown,
  previousParent: string | null | undefined,
  assets: readonly ClassAssetRef[] = [],
  classId = "",
): Promise<{ parentClass: string; meta: CodeHeaderMeta & { codeClassName?: string }; consoleCommand?: ConsoleCommandMetadata }> {
  const tools = await loadCodeTools();
  const fallback = previousParent?.trim() || "Object";
  const analysis = tools.analyze(normalizeCodeAsset(payload).source, fallback);
  const named = analysis.extendsName ? resolveCodeParent(analysis.extendsName, codeParentCatalog(assets), classId) : null;
  const parent = !named ? fallback : "parentClassId" in named ? named.parentClassId : analysis.extendsName;
  const parentOf = classParentLookup(assets);
  // Its interfaces, and those its Code parents' saved headers list, whose functions its methods implement.
  const interfaceCatalog = codeInterfaceCatalog(assets);
  const declared = analysis.implementsNames.flatMap((written) => {
    const resolved = resolveCodeInterface(written.name, interfaceCatalog);
    return "iface" in resolved ? [resolved.iface] : [];
  });
  const headers = new Map(assets.filter((asset) => asset.header.type === "Code").map((asset) => [classIdFromClassAsset(asset), asset.header.payload]));
  const inherited = walkAncestry(parent, (id) => parentOf(id) ?? engineParentOf(id) ?? null).flatMap((id) => {
    const listed = headers.get(id)?.interfaces;
    return Array.isArray(listed) ? listed.flatMap((entry) => interfaceCatalog.filter((iface) => iface.guid === (entry as { assetGuid?: unknown }).assetGuid)) : [];
  });
  const meta = {
    ...codeHeaderMeta(analysis, payload, codeRootClass(parent, parentOf), codeParentCatalog(assets), { declared, inherited }),
    ...(analysis.className ? { codeClassName: analysis.className } : {}),
  };
  const isCommand = walkAncestry(parent, (id) => parentOf(id) ?? engineParentOf(id) ?? null).includes("DebugCommand");
  const consoleCommand = isCommand && classId ? codeConsoleCommand(classId, analysis) : undefined;
  return consoleCommand ? { parentClass: parent, meta, consoleCommand } : { parentClass: parent, meta };
}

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
    const functions = Array.isArray(asset.header.payload?.functions) ? asset.header.payload.functions as Array<{ name?: unknown; async?: unknown }> : [];
    const classId = classIdFromClassAsset(asset);
    byClass.set(classId, {
      classId,
      parentClassId: asset.header.parentClass ?? "Object",
      asyncFunctions: functions.flatMap((fn) => fn.async === true && typeof fn.name === "string" ? [fn.name] : []),
    });
  }
  for (const entry of entries) {
    if (!entry.code) continue;
    byClass.set(entry.classId, {
      classId: entry.classId,
      parentClassId: entry.parentClassId ?? "Object",
      asyncFunctions: entry.entryPoints.flatMap((point) => !point.event && point.isAsync && point.title ? [point.title] : []),
    });
  }
  return [...byClass.values()];
}
