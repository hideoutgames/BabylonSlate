/**
 * A Code class's header as the project's asset headers decide it: what its `extends` resolves to, its engine root, and
 * the members graphs see (`codeHeaderMeta` with the project's names and interfaces). The saved header
 * (`codeHeaderForSave`) and an open Code tab's unsaved one (`logic-graph-document.ts`) are both `codeHeaderWith`, so
 * they cannot drift. Pure and synchronous given the loaded Code tools; no I/O.
 */
import type { ConsoleCommandMetadata } from "@haptic/core";
import { customCompositeError, normalizeCodeAsset } from "@haptic/core";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import { camelCaseName } from "@haptic/scripting";
import { CODE_ENGINE_CLASSES, ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";
import { classIdFromClassAsset, classParentLookup, codeClassNameFromAsset, type ClassAssetRef } from "./class-asset-lookup";
import { codeConsoleCommand, codeHeaderMeta, type CodeHeaderMeta } from "./code-compile";
import { codeInterfaceCatalog, resolveCodeInterface, type CodeInterfaceAsset } from "./code-interfaces";
import { loadedCodeTools, type CodeTools } from "./code-tools";
import type { CodeTypeNames } from "./code-types";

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

/** The project's Enums and Structures by the names a Code field's type writes, with every asset's guid of that name. */
export function codeTypeAssetNames(assets: ReadonlyArray<ClassAssetRef>): Required<Pick<CodeTypeNames, "enums" | "structures">> {
  const enums = new Map<string, string[]>();
  const structures = new Map<string, string[]>();
  for (const { header } of assets) {
    const named = header.type === "Enum" ? enums : header.type === "Structure" ? structures : null;
    if (named && header.guid) named.set(header.name, [...named.get(header.name) ?? [], header.guid]);
  }
  return { enums, structures };
}

/** The catalog of `assets` (the project's and its enabled plugins'), from their headers alone. */
export function codeParentCatalog(assets: ReadonlyArray<ClassAssetRef>): CodeParentCatalog {
  const codeClasses = new Map<string, Array<{ classId: string; path: string }>>();
  const graphClasses = new Set<string>();
  for (const asset of assets) {
    if (asset.header.type === "Class") graphClasses.add(classIdFromClassAsset(asset));
    if (asset.header.type !== "Code") continue;
    const classId = classIdFromClassAsset(asset);
    const name = codeClassNameFromAsset(asset);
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
  return { codeClasses, graphClasses, ...codeTypeAssetNames(assets), interfaces: codeInterfaceCatalog(assets), classFunctions };
}

/** Whether `name` is an engine class: a base a class can extend, any other the engine defines, by its id or its name in Code. */
export function isEngineClassName(name: string): boolean {
  return CODE_ENGINE_CLASSES.has(name) || ENGINE_CODE_BASE_CLASSES.includes(name) || engineParentOf(name) !== undefined || name === "Object";
}

/**
 * The parent class id `extends <name>` resolves to for the Code class `self`: an engine base by its id, or the one
 * Code class whose source declares `name`. An unknown, ambiguous or graph Class name is an error.
 */
export function resolveCodeParent(name: string, catalog: CodeParentCatalog, self: string): { parentClassId: string } | { error: string } {
  if (isEngineClassName(name)) return { parentClassId: CODE_ENGINE_CLASSES.get(name) ?? name };
  const matches = (catalog.codeClasses.get(name) ?? []).filter((entry) => entry.classId !== self);
  if (matches.length === 1) return { parentClassId: matches[0]!.classId };
  if (matches.length > 1) {
    return { error: `${name} is ambiguous: ${matches.map((entry) => entry.path).sort().join(" and ")} both declare it. Rename one of the classes.` };
  }
  if (catalog.graphClasses.has(name)) return { error: `A Code class cannot extend the graph Class ${name}.` };
  return { error: customCompositeError(name) ?? `Unknown parent ${name}.` };
}

/** What `extends` writes for the parent class `parentClassId`: the name a Code class's source declares, any other's id. */
export function codeParentName(parentClassId: string, catalog: Pick<CodeParentCatalog, "codeClasses">): string {
  for (const [name, entries] of catalog.codeClasses) if (entries.some((entry) => entry.classId === parentClassId)) return name;
  return parentClassId;
}

/** The engine base at the root of `parentClassId`'s ancestry. */
export function codeRootClass(parentClassId: string, parentOf?: (classId: string) => string | null | undefined): string {
  const ancestry = walkAncestry(parentClassId, (id) => parentOf?.(id) ?? engineParentOf(id) ?? null);
  return ancestry.find((id) => engineParentOf(id) !== undefined) ?? "Object";
}

/** What a header reads from the project's asset headers, derived once per asset list. */
interface CodeHeaderContext {
  catalog: CodeParentCatalog;
  parentOf: (id: string) => string | null;
  interfaces: readonly CodeInterfaceAsset[];
  /** Each Code asset's saved header payload by class id. */
  codeHeaders: ReadonlyMap<string, Record<string, unknown> | undefined>;
}

// The registry's `list()` keeps its array while the catalog is unchanged, so an open tab's header reads this once per
// registry change, not per keystroke.
const contexts = new WeakMap<ReadonlyArray<ClassAssetRef>, CodeHeaderContext>();

function codeHeaderContext(assets: ReadonlyArray<ClassAssetRef>): CodeHeaderContext {
  let context = contexts.get(assets);
  if (!context) {
    const catalog = codeParentCatalog(assets);
    context = {
      catalog,
      parentOf: classParentLookup(assets),
      interfaces: catalog.interfaces ?? [],
      codeHeaders: new Map(assets.filter((asset) => asset.header.type === "Code").map((asset) => [classIdFromClassAsset(asset), asset.header.payload])),
    };
    contexts.set(assets, context);
  }
  return context;
}

export interface CodeHeader {
  parentClass: string;
  meta: CodeHeaderMeta & { codeClassName?: string };
  consoleCommand?: ConsoleCommandMetadata;
}

/**
 * The header of the Code class `classId` with source `payload`, against `assets`: its parent (`extends` resolved: the
 * engine base or Code class it names; the name itself when it resolves to nothing, `previousParent` without one), its
 * `codeHeaderMeta` at its engine root with the project's names and the interfaces it and its Code parents' saved
 * headers implement, the class name its source declares (`codeClassName`, by which other Code classes extend it), and
 * for a Debug Command that defines `run` the console command it registers (`codeConsoleCommand`).
 */
export function codeHeaderWith(
  tools: CodeTools,
  payload: unknown,
  previousParent: string | null | undefined,
  assets: ReadonlyArray<ClassAssetRef>,
  classId: string,
): CodeHeader {
  const { catalog, parentOf, interfaces, codeHeaders } = codeHeaderContext(assets);
  const fallback = previousParent?.trim() || "Object";
  const analysis = tools.analyze(normalizeCodeAsset(payload).source, fallback);
  const named = analysis.extendsName ? resolveCodeParent(analysis.extendsName, catalog, classId) : null;
  const parent = !named ? fallback : "parentClassId" in named ? named.parentClassId : analysis.extendsName;
  // Its interfaces, and those its Code parents' saved headers list, whose functions its methods implement.
  const declared = analysis.implementsNames.flatMap((written) => {
    const resolved = resolveCodeInterface(written.name, interfaces);
    return "iface" in resolved ? [resolved.iface] : [];
  });
  const ancestry = walkAncestry(parent, (id) => parentOf(id) ?? engineParentOf(id) ?? null);
  const inherited = ancestry.flatMap((id) => {
    const listed = codeHeaders.get(id)?.interfaces;
    return Array.isArray(listed) ? listed.flatMap((entry) => interfaces.filter((iface) => iface.guid === (entry as { assetGuid?: unknown }).assetGuid)) : [];
  });
  const meta = {
    ...codeHeaderMeta(analysis, payload, codeRootClass(parent, parentOf), catalog, { declared, inherited }),
    ...(analysis.className ? { codeClassName: analysis.className } : {}),
  };
  const consoleCommand = ancestry.includes("DebugCommand") && classId ? codeConsoleCommand(classId, analysis) : undefined;
  return consoleCommand ? { parentClass: parent, meta, consoleCommand } : { parentClass: parent, meta };
}

/** `codeHeaderWith` for an open Code document of the class `classId`, whose saved header parent stands in for `extends`. */
export function codeHeaderOfOpenDocument(
  tools: CodeTools,
  payload: unknown,
  assets: ReadonlyArray<ClassAssetRef>,
  classId: string,
): CodeHeader {
  return codeHeaderWith(tools, payload, codeHeaderContext(assets).parentOf(classId), assets, classId);
}

/**
 * An open Code document's header payload as a save would write it, unsaved edits included. Null until the Code tools
 * load (an open Code tab loads them) or while the source does not parse, when the saved header stands.
 */
export function openCodeHeaderMeta(
  content: unknown,
  assets: ReadonlyArray<ClassAssetRef>,
  classId: string,
): CodeHeader["meta"] | null {
  const tools = loadedCodeTools();
  if (!tools) return null;
  const { meta } = codeHeaderOfOpenDocument(tools, content, assets, classId);
  return meta.codeClassName ? meta : null;
}

/** An open Code document's methods as `openCodeHeaderMeta` lists them. */
export function openCodeMethods(
  content: unknown,
  assets: ReadonlyArray<ClassAssetRef>,
  path: string,
): Pick<CodeHeaderMeta, "codeMethods"> | null {
  const asset = assets.find((entry) => entry.path === path);
  const meta = asset ? openCodeHeaderMeta(content, assets, classIdFromClassAsset(asset)) : null;
  return meta && { codeMethods: meta.codeMethods };
}
