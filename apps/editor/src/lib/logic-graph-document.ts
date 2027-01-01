import {
  classGraphComponentFromHeaderRow,
  classHeaderComponentRow,
  classHeaderSwitcherDefaults,
  normalizeRootScale,
  declaredValueUnit,
  isFunctionLibraryClass,
  normalizeClassMemberCategory,
  normalizeDataDefinitionAsset,
  normalizeScene,
  type DataDefinitionField,
  type DelegateSignatureType,
  type GraphClassMember,
  type GraphClassMemberCall,
  type GraphClassMemberPin,
  type SerializedActor,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
  isAnimGraphDocumentKind,
  isClassAssetType,
  type DataEntryPaths,
} from "@haptic/core";
import { diffGraphCommands, graphEditMergeKey } from "@haptic/edit";
import { pruneEventMembersToNodes } from "./class-members";
import { clearAutoDisabledOnWiredNodes } from "./graph-node-states";
import type { ClassAssetRef } from "./class-asset-lookup";
import { openCodeHeaderMeta } from "./code-header";
import {
  animGraphMembersFromVariables,
  parseAnimGraphDocument,
} from "@haptic/anim-graph";
import {
  ENGINE_ENUMS,
  enumAcceptsCustomEasingCurves,
  ENGINE_STRUCTS,
  mergeEngineTypeSchemas,
  type EnumMember,
  type StructField,
  type TypeSchemas,
} from "@haptic/scripting";
import { collectDataGraphAssets, dataEntryPathsOf } from "./data-graph";
import { asEnumAsset, asStructureAsset } from "./type-asset-payload";
import { projectCustomEasingCurves } from "./custom-easing-curves";
import { walkAncestry } from "@haptic/editor-kit";
import {
  compareClassIds,
  engineOverridableFunctionApis,
  isLockedEngineClassId,
  subsystemBaseClassIdOf,
  type SubsystemBaseClassId,
} from "@haptic/object-model";
import { normalizeMakeContainerTypesInDocument } from "./make-container-types";
import { withoutStructFieldNodeCopies } from "./struct-field-node-data";
import { storeInputEventTitles } from "./input-event-title";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSerializedGraph(value: unknown): value is SerializedGraph {
  if (!isRecord(value)) return false;
  return Array.isArray(value.nodes) && Array.isArray(value.edges);
}

/** Logic graph stored on a Class document, Animation Object, or Scene / Scene Layer script. */
export function serializedGraphFromDocument(
  kind: string,
  content: unknown,
): SerializedGraph | null {
  if (kind === "graph") {
    return isSerializedGraph(content) ? content : null;
  }
  if (kind === "scene" || kind === "scene-layer") {
    const script = isRecord(content) ? content.script : undefined;
    return isSerializedGraph(script) ? script : null;
  }
  if (isAnimGraphDocumentKind(kind)) {
    const parsed = parseAnimGraphDocument(content);
    if (!parsed) return null;
    return {
      ...parsed.animationObject,
      members: animGraphMembersFromVariables(parsed.variables),
    };
  }
  return null;
}

/** Write a logic graph back onto a Class body or Animation Object. */
export function replaceSerializedGraphInDocument(
  kind: string,
  content: unknown,
  next: SerializedGraph,
): unknown {
  if (kind === "graph") return next;
  if (isAnimGraphDocumentKind(kind) && isRecord(content)) {
    return {
      ...content,
      animationObject: { nodes: next.nodes, edges: next.edges },
    };
  }
  return next;
}

type FunctionLibraryPaletteEntry = {
  classId: string;
  parentClass?: string | null;
  functions: Array<{ id?: string; name: string; pins?: GraphClassMemberPin[]; pure?: boolean }>;
};

function functionsFromMembers(
  members: SerializedGraph["members"],
): FunctionLibraryPaletteEntry["functions"] {
  return (members ?? [])
    .filter((member) => member.kind === "function" && member.name)
    .map((member) => ({
      id: member.id,
      name: member.name,
      pins: member.pins ?? [],
      ...(member.pure === true ? { pure: true } : {}),
    }));
}

function functionsFromHeaderPayload(
  payload: Record<string, unknown> | undefined,
): FunctionLibraryPaletteEntry["functions"] {
  const raw = payload?.functions;
  if (!Array.isArray(raw)) return [];
  const functions: FunctionLibraryPaletteEntry["functions"] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const name = (entry as { name?: unknown }).name;
    if (typeof name !== "string" || !name) continue;
    const id = (entry as { id?: unknown }).id;
    functions.push({
      ...(typeof id === "string" && id ? { id } : {}),
      name,
      pins: normalizeHeaderPins((entry as { pins?: unknown }).pins),
      ...((entry as { pure?: unknown }).pure === true ? { pure: true } : {}),
    });
  }
  return functions;
}

function normalizeHeaderPins(value: unknown): GraphClassMemberPin[] {
  if (!Array.isArray(value)) return [];
  const pins: GraphClassMemberPin[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const name = (row as { name?: unknown }).name;
    if (typeof name !== "string" || !name) continue;
    const typeClassId = (row as { typeClassId?: unknown }).typeClassId;
    const id = (row as { id?: unknown }).id;
    const pin: GraphClassMemberPin = {
      ...(typeof id === "string" && id ? { id } : {}),
      name,
      typeId:
        typeof (row as { typeId?: unknown }).typeId === "string"
          ? (row as { typeId: string }).typeId
          : "float",
      direction:
        (row as { direction?: unknown }).direction === "out" ? "out" : "in",
    };
    if (typeof typeClassId === "string" && typeClassId.trim()) {
      pin.typeClassId = typeClassId.trim();
    }
    // A closed Class's Array and Map pins stay containers on its Calls and Binds.
    const container = (row as { container?: unknown }).container;
    if (container === "array" || container === "map") pin.container = container;
    const unit = declaredValueUnit(pin.typeId, (row as { unit?: unknown }).unit);
    if (unit) pin.unit = unit;
    if (pin.typeId === "delegate") pin.signature = normalizeHeaderSignature((row as { signature?: unknown }).signature);
    if ((row as { byReference?: unknown }).byReference === true && pin.direction === "in") pin.byReference = true;
    pins.push(pin);
  }
  return pins;
}

/** A Delegate's signature as a header stores it: type picker rows, possibly nested. */
function normalizeHeaderSignature(value: unknown): DelegateSignatureType[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): DelegateSignatureType[] => {
    if (!entry || typeof entry !== "object") return [];
    const { typeId, typeClassId, container, keyTypeId, keyTypeClassId, signature } = entry as Record<string, unknown>;
    if (typeof typeId !== "string" || !typeId) return [];
    const input: DelegateSignatureType = { typeId };
    if (typeof typeClassId === "string" && typeClassId.trim()) input.typeClassId = typeClassId.trim();
    if (container === "array" || container === "map") input.container = container;
    if (typeof keyTypeId === "string" && keyTypeId) input.keyTypeId = keyTypeId;
    if (typeof keyTypeClassId === "string" && keyTypeClassId.trim()) input.keyTypeClassId = keyTypeClassId.trim();
    if (typeId === "delegate") input.signature = normalizeHeaderSignature(signature);
    return [input];
  });
}

type LibraryAsset = {
  path: string;
  header: {
    type: string;
    name: string;
    parentClass?: string | null;
    payload?: Record<string, unknown>;
  };
};

type GraphDocument = {
  ref: { kind: string; path: string };
  content: unknown;
};

/**
 * An open Code document's members as its saved header would list them, so a graph child sees
 * unsaved edits as it does an open Class parent's: the same header a save writes (`codeHeaderWith`), against the same
 * asset headers, so its project names, interfaces and Code parent's engine root resolve as they will once saved. Null
 * until the Code tools load (an open Code tab loads them) or while the source does not parse, when the saved header
 * stands.
 */
function openCodeHeaderGraph(content: unknown, assets: ReadonlyArray<ClassAssetRef>, classId: string): SerializedGraph | null {
  const meta = openCodeHeaderMeta(content, assets, classId);
  return meta && classGraphFromHeaderPayload(meta as unknown as Record<string, unknown>);
}

/** Open Class and Code documents' graphs by class id, in tab order. */
function openClassGraphs(
  openDocuments: ReadonlyArray<GraphDocument>,
  classIdForPath: (path: string) => string,
  assets: ReadonlyArray<ClassAssetRef>,
): Map<string, SerializedGraph> {
  const byClassId = new Map<string, SerializedGraph>();
  for (const doc of openDocuments) {
    if (doc.ref.kind === "code") {
      const classId = classIdForPath(doc.ref.path);
      const graph = openCodeHeaderGraph(doc.content, assets, classId);
      if (graph) byClassId.set(classId, graph);
      continue;
    }
    if (doc.ref.kind !== "graph") continue;
    const graph = serializedGraphFromDocument(doc.ref.kind, doc.content);
    if (!graph) continue;
    byClassId.set(classIdForPath(doc.ref.path), graph);
  }
  return byClassId;
}

function isFunctionLibraryEntry(
  classId: string,
  parentClass: string | null | undefined,
  parentOf: (id: string) => string | null | undefined,
): boolean {
  return isFunctionLibraryClass(classId, parentOf) || isFunctionLibraryClass(parentClass, parentOf);
}

/** Function Libraries from closed Class headers (header.payload.functions); they depend on the registry alone. */
export function collectFunctionLibraryHeaders(options: {
  assets: ReadonlyArray<LibraryAsset>;
  parentOf: (id: string) => string | null | undefined;
  classIdForPath: (path: string) => string;
}): FunctionLibraryPaletteEntry[] {
  const libraries: FunctionLibraryPaletteEntry[] = [];
  const seen = new Set<string>();
  for (const asset of options.assets) {
    // Graph and Code Function Libraries alike: a Code asset's header lists its functions in a Class header's shape.
    if (!isClassAssetType(asset.header.type)) continue;
    const classId = options.classIdForPath(asset.path);
    if (seen.has(classId) || !isFunctionLibraryEntry(classId, asset.header.parentClass, options.parentOf)) continue;
    seen.add(classId);
    libraries.push({
      classId,
      parentClass: asset.header.parentClass,
      functions: functionsFromHeaderPayload(asset.header.payload),
    });
  }
  return libraries;
}

/**
 * Header Function Libraries with the open Class documents laid over them: an
 * open tab's members replace its header functions, and an open library with
 * no header entry joins at the end.
 */
export function withOpenFunctionLibraries(
  headers: readonly FunctionLibraryPaletteEntry[],
  options: {
    openDocuments: ReadonlyArray<GraphDocument>;
    parentOf: (id: string) => string | null | undefined;
    classIdForPath: (path: string) => string;
    /** The registry's asset headers an open Code document's header resolves against (`codeHeaderWith`). */
    assets: ReadonlyArray<ClassAssetRef>;
  },
): FunctionLibraryPaletteEntry[] {
  const open = openClassGraphs(options.openDocuments, options.classIdForPath, options.assets);
  const seen = new Set<string>();
  const libraries = headers.map((entry) => {
    seen.add(entry.classId);
    const graph = open.get(entry.classId);
    return graph ? { ...entry, functions: functionsFromMembers(graph.members) } : entry;
  });
  for (const [classId, graph] of open) {
    const parentClass = options.parentOf(classId) ?? null;
    if (seen.has(classId) || !isFunctionLibraryEntry(classId, parentClass, options.parentOf)) continue;
    seen.add(classId);
    libraries.push({ classId, parentClass, functions: functionsFromMembers(graph.members) });
  }
  return libraries;
}

/** Closed FunctionLibrary assets use header.payload.functions; open docs prefer members. */
export function collectFunctionLibrariesForPalette(options: {
  assets: ReadonlyArray<LibraryAsset>;
  openDocuments: ReadonlyArray<GraphDocument>;
  parentOf: (id: string) => string | null | undefined;
  classIdForPath: (path: string) => string;
}): FunctionLibraryPaletteEntry[] {
  return withOpenFunctionLibraries(collectFunctionLibraryHeaders(options), options);
}

export type SubsystemClassEntry = {
  classId: string;
  base: SubsystemBaseClassId;
};

/**
 * Project and plugin Classes of GameSubsystem / SceneSubsystem lineage,
 * including non-leaf bases, by compile class id in class-id order. Closed
 * assets use their header parent; open documents join like Function Libraries.
 */
export function collectSubsystemClassesForPalette(options: {
  assets: ReadonlyArray<{
    path: string;
    header: { type: string; parentClass?: string | null };
  }>;
  openDocuments: ReadonlyArray<{ ref: { kind: string; path: string } }>;
  parentOf: (id: string) => string | null | undefined;
  classIdForPath: (path: string) => string;
}): SubsystemClassEntry[] {
  const hierarchy = {
    ancestry: (id: string) => walkAncestry(id, options.parentOf),
  };
  const bases = new Map<string, SubsystemBaseClassId>();
  const consider = (classId: string, parentClass: string | null | undefined) => {
    if (bases.has(classId) || isLockedEngineClassId(classId)) return;
    const base =
      subsystemBaseClassIdOf(hierarchy, classId) ??
      (parentClass ? subsystemBaseClassIdOf(hierarchy, parentClass) : null);
    if (base) bases.set(classId, base);
  };
  for (const asset of options.assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    consider(options.classIdForPath(asset.path), asset.header.parentClass);
  }
  for (const doc of options.openDocuments) {
    if (doc.ref.kind !== "graph") continue;
    const classId = options.classIdForPath(doc.ref.path);
    consider(classId, options.parentOf(classId));
  }
  return [...bases]
    .map(([classId, base]) => ({ classId, base }))
    .sort((a, b) => compareClassIds(a.classId, b.classId));
}

/** Header members always carry the member id (`classHeaderMeta`). */
function headerMemberId(entry: object): string | undefined {
  const id = (entry as { id?: unknown }).id;
  return typeof id === "string" && id.trim() ? id.trim() : undefined;
}

/** Rebuild a lightweight SerializedGraph from closed Class header metadata. */
function normalizeHeaderCalls(value: unknown): GraphClassMemberCall[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const call = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    if (typeof call.name !== "string" || !call.name) return [];
    const text = (key: "classId" | "memberId" | "interfaceGuid" | "methodId") => typeof call[key] === "string" && call[key] ? { [key]: call[key] as string } : {};
    return [{ name: call.name, ...text("classId"), ...text("memberId"), ...text("interfaceGuid"), ...text("methodId"), ...(call.parent === true ? { parent: true as const } : {}) }];
  });
}

export function classGraphFromHeaderPayload(
  payload?: Record<string, unknown>,
): SerializedGraph {
  const members: GraphClassMember[] = [];
  const functions = payload?.functions;
  if (Array.isArray(functions)) {
    for (const entry of functions) {
      if (!entry || typeof entry !== "object") continue;
      const name = (entry as { name?: unknown }).name;
      const id = headerMemberId(entry);
      if (typeof name !== "string" || !name || !id) continue;
      const fn: GraphClassMember = {
        id,
        kind: "function",
        name,
        pins: normalizeHeaderPins((entry as { pins?: unknown }).pins),
      };
      if ((entry as { overridable?: unknown }).overridable === true) {
        fn.overridable = true;
      }
      if ((entry as { sealed?: unknown }).sealed === true) fn.sealed = true;
      if ((entry as { pure?: unknown }).pure === true) fn.pure = true;
      // A Code class's `async` method, or a graph Class's function that waits: its Calls wait for it.
      if ((entry as { async?: unknown }).async === true) fn.async = true;
      const calls = normalizeHeaderCalls((entry as { calls?: unknown }).calls);
      if (calls.length > 0) fn.calls = calls;
      const needsGame = (entry as { needsGame?: unknown }).needsGame;
      if (typeof needsGame === "string" && needsGame) fn.needsGame = needsGame;
      const implementsInterface = (entry as { implementsInterface?: unknown })
        .implementsInterface;
      if (
        implementsInterface &&
        typeof implementsInterface === "object" &&
        typeof (implementsInterface as { assetGuid?: unknown }).assetGuid ===
          "string" &&
        typeof (implementsInterface as { methodId?: unknown }).methodId ===
          "string"
      ) {
        fn.implementsInterface = {
          assetGuid: (implementsInterface as { assetGuid: string }).assetGuid,
          methodId: (implementsInterface as { methodId: string }).methodId,
        };
      }
      const overrides = (entry as { overrides?: unknown }).overrides;
      if (
        overrides &&
        typeof overrides === "object" &&
        typeof (overrides as { classId?: unknown }).classId === "string" &&
        typeof (overrides as { memberId?: unknown }).memberId === "string"
      ) {
        fn.overrides = {
          classId: (overrides as { classId: string }).classId,
          memberId: (overrides as { memberId: string }).memberId,
        };
      }
      const fnCategory = normalizeClassMemberCategory(
        (entry as { category?: unknown }).category,
      );
      if (fnCategory) fn.category = fnCategory;
      members.push(fn);
    }
  }
  const variables = payload?.variables;
  if (Array.isArray(variables)) {
    for (const entry of variables) {
      if (!entry || typeof entry !== "object") continue;
      const name = (entry as { name?: unknown }).name;
      const id = headerMemberId(entry);
      if (typeof name !== "string" || !name || !id) continue;
      const { typeId, typeClassId, container, keyTypeId, keyTypeClassId, loading, unit, exposeOnSpawn, required, defaultValue } =
        entry as Record<string, unknown>;
      const member: GraphClassMember = {
        id,
        kind: "variable",
        name,
        typeId: typeof typeId === "string" && typeId ? typeId : "float",
      };
      if (typeof typeClassId === "string" && typeClassId.trim()) {
        member.typeClassId = typeClassId.trim();
      }
      // Array and Map variables keep their container, so a closed parent's
      // inherited variable is not read back as a scalar.
      if (container === "array" || container === "map") member.container = container;
      if (typeof keyTypeId === "string" && keyTypeId) member.keyTypeId = keyTypeId;
      if (typeof keyTypeClassId === "string" && keyTypeClassId.trim()) {
        member.keyTypeClassId = keyTypeClassId.trim();
      }
      if (loading === "soft") member.loading = "soft";
      // A closed Class's spawn nodes show its Expose on Spawn inputs.
      if (exposeOnSpawn === true) {
        member.exposeOnSpawn = true;
        if (required === true) member.required = true;
      }
      // Its objects' and children's values start from the default (`lineageVariables`).
      if (defaultValue !== undefined) member.defaultValue = defaultValue;
      const variableUnit = declaredValueUnit(member.typeId, unit);
      if (variableUnit) member.unit = variableUnit;
      if (member.typeId === "delegate") {
        member.signature = normalizeHeaderSignature((entry as { signature?: unknown }).signature);
      }
      const variableCategory = normalizeClassMemberCategory(
        (entry as { category?: unknown }).category,
      );
      if (variableCategory) member.category = variableCategory;
      members.push(member);
    }
  }
  const events = payload?.events;
  if (Array.isArray(events)) {
    for (const entry of events) {
      if (!entry || typeof entry !== "object") continue;
      const name = (entry as { name?: unknown }).name;
      const id = headerMemberId(entry);
      if (typeof name !== "string" || !name || !id) continue;
      members.push({
        id,
        kind: "event",
        name,
        pins: normalizeHeaderPins((entry as { pins?: unknown }).pins),
      });
    }
  }
  const dispatchers = payload?.dispatchers;
  if (Array.isArray(dispatchers)) {
    for (const entry of dispatchers) {
      if (!entry || typeof entry !== "object") continue;
      const name = (entry as { name?: unknown }).name;
      const id = headerMemberId(entry);
      if (typeof name !== "string" || !name || !id) continue;
      const dispatcher: GraphClassMember = {
        id,
        kind: "dispatcher",
        name,
        pins: normalizeHeaderPins((entry as { pins?: unknown }).pins),
      };
      const dispatcherCategory = normalizeClassMemberCategory(
        (entry as { category?: unknown }).category,
      );
      if (dispatcherCategory) dispatcher.category = dispatcherCategory;
      // Game code fires it, so a closed Class's graphs still Bind but never Call.
      if ((entry as { external?: unknown }).external === true) dispatcher.external = true;
      members.push(dispatcher);
    }
  }
  const interfaces = payload?.interfaces;
  if (Array.isArray(interfaces)) {
    for (const entry of interfaces) {
      if (!entry || typeof entry !== "object") continue;
      const name = (entry as { name?: unknown }).name;
      const id = headerMemberId(entry);
      if (typeof name !== "string" || !name || !id) continue;
      const assetGuid = (entry as { assetGuid?: unknown }).assetGuid;
      members.push({
        id,
        kind: "interface",
        name,
        assetGuid: typeof assetGuid === "string" ? assetGuid : "",
      });
    }
  }
  const components: SerializedGraph["components"] = [];
  const rawComponents = payload?.components;
  if (Array.isArray(rawComponents)) {
    for (const entry of rawComponents) {
      const row = classHeaderComponentRow(entry);
      if (row) components.push(classGraphComponentFromHeaderRow(row));
    }
  }
  // A closed Switcher Class's own entries, so its instances preview the entry it starts with.
  const switcherDefaults = payload?.switcherDefaults && typeof payload.switcherDefaults === "object"
    ? classHeaderSwitcherDefaults(payload.switcherDefaults as Record<string, unknown>) : undefined;
  // A closed Class's own Root Scale, so its copies sync to its scaled template.
  const rootScale = normalizeRootScale(payload?.rootScale);
  const actorDefaults = { ...(switcherDefaults ? { properties: switcherDefaults } : {}), ...(rootScale ? { rootScale } : {}) };
  return {
    nodes: [],
    edges: [],
    members,
    // A Class that authored components keeps its list, even an empty one: it is an empty template, not a new Class.
    ...(components.length > 0 || payload?.componentsAuthored === true ? { components } : {}),
    ...(Object.keys(actorDefaults).length > 0 ? { actorDefaults } : {}),
    // A closed Class's own defaults for inherited variables, by member id.
    ...(payload?.classDefaults && typeof payload.classDefaults === "object" && !Array.isArray(payload.classDefaults)
      ? { classDefaults: structuredClone(payload.classDefaults as Record<string, unknown>) } : {}),
  };
}

/** A Script Interface as graphs read it: its functions by id, with their pins and whether a Class must implement them. */
export type ScriptInterfaceCatalogEntry = {
  guid: string;
  name: string;
  methods: Array<{
    id: string;
    name: string;
    pins?: GraphClassMemberPin[];
    requireImplementation?: false;
  }>;
};
type ScriptInterfacePaletteEntry = ScriptInterfaceCatalogEntry;

function methodsFromPayload(payload?: Record<string, unknown>): ScriptInterfacePaletteEntry["methods"] {
  const raw = payload?.methods;
  if (!Array.isArray(raw)) return [];
  const methods: ScriptInterfacePaletteEntry["methods"] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const name = (entry as { name?: unknown }).name;
    if (typeof name !== "string" || !name) continue;
    const id = (entry as { id?: unknown }).id;
    methods.push({
      id: typeof id === "string" && id ? id : name,
      name,
      pins: normalizeHeaderPins((entry as { pins?: unknown }).pins),
      ...((entry as { requireImplementation?: unknown }).requireImplementation === false ? { requireImplementation: false as const } : {}),
    });
  }
  return methods;
}

/** Closed ScriptInterface headers plus open documents. */
export function collectScriptInterfacesForPalette(options: {
  assets: ReadonlyArray<{
    header: {
      type: string;
      guid?: string;
      name: string;
      payload?: Record<string, unknown>;
    };
  }>;
  openDocuments: ReadonlyArray<{
    ref: { kind: string };
    content: unknown;
  }>;
}): ScriptInterfacePaletteEntry[] {
  const byGuid = new Map<string, ScriptInterfacePaletteEntry>();
  for (const asset of options.assets) {
    if (asset.header.type !== "ScriptInterface") continue;
    const guid =
      (typeof asset.header.payload?.guid === "string" &&
        asset.header.payload.guid) ||
      asset.header.guid ||
      "";
    if (!guid) continue;
    byGuid.set(guid, {
      guid,
      name:
        (typeof asset.header.payload?.name === "string" &&
          asset.header.payload.name) ||
        asset.header.name,
      methods: methodsFromPayload(asset.header.payload),
    });
  }
  for (const doc of options.openDocuments) {
    if (doc.ref.kind !== "script-interface") continue;
    if (!isRecord(doc.content)) continue;
    const guid = typeof doc.content.guid === "string" ? doc.content.guid : "";
    if (!guid) continue;
    const name =
      typeof doc.content.name === "string" && doc.content.name
        ? doc.content.name
        : "Interface";
    byGuid.set(guid, {
      guid,
      name,
      methods: methodsFromPayload(doc.content),
    });
  }
  return [...byGuid.values()];
}

/**
 * One members-only graph per engine base that declares functions for its Classes to override (Get Keys on Rich Text
 * 2D Letter Effect, Get Tag and Decorate on Rich Text 2D Decorator, Evaluate on Custom Easing Curve), keyed by the engine class id, as a parent Class's graph would be. Never a project asset:
 * only the views that resolve parent functions (My Class, and the graph editor's palette, symbols and validation)
 * add them, through `withEngineClassGraphs`.
 */
const ENGINE_CLASS_GRAPHS: Readonly<Record<string, SerializedGraph>> = Object.fromEntries(
  engineOverridableFunctionApis().map((api): [string, SerializedGraph] => [api.classId, {
    nodes: [],
    edges: [],
    members: (api.overridableFunctions ?? []).map((fn): GraphClassMember => ({
      id: `engine:${api.classId}:function:${fn.name}`,
      kind: "function",
      name: fn.name,
      overridable: true,
      pins: fn.pins.map((pin) => ({ ...pin })),
    })),
  }]),
);

/** The members-only graph of an engine base that declares functions for its Classes to override, if it declares any. */
export function engineClassGraph(classId: string): SerializedGraph | undefined {
  return ENGINE_CLASS_GRAPHS[classId];
}

/** `graphs` with the engine bases' overridable functions as parent graphs, as a fresh record. */
export function withEngineClassGraphs(
  graphs: Readonly<Record<string, SerializedGraph>>,
): Record<string, SerializedGraph> {
  return { ...graphs, ...ENGINE_CLASS_GRAPHS };
}

/**
 * Closed Class header graphs keyed by class id; they depend on the registry alone. A Code asset's
 * header lists its methods and fields in the same shape, so a graph Class extending it reads them.
 */
export function collectClassHeaderGraphs(options: {
  assets: ReadonlyArray<LibraryAsset>;
  classIdForPath: (path: string) => string;
}): Record<string, SerializedGraph> {
  const graphs: Record<string, SerializedGraph> = {};
  for (const asset of options.assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    graphs[options.classIdForPath(asset.path)] = classGraphFromHeaderPayload(asset.header.payload);
  }
  return graphs;
}

/**
 * Header graphs with the open Class documents' graphs over them, as a fresh
 * record the caller may extend; the header record is never changed. `assets` are
 * the registry's headers an open Code document's header resolves against.
 */
export function withOpenClassGraphs(
  headerGraphs: Readonly<Record<string, SerializedGraph>>,
  openDocuments: ReadonlyArray<GraphDocument>,
  classIdForPath: (path: string) => string,
  assets: ReadonlyArray<ClassAssetRef>,
): Record<string, SerializedGraph> {
  const graphs = { ...headerGraphs };
  for (const [classId, graph] of openClassGraphs(openDocuments, classIdForPath, assets)) graphs[classId] = graph;
  return graphs;
}

/** Closed Class headers plus open documents, keyed by class id. */
export function collectClassGraphsForPalette(options: {
  assets: ReadonlyArray<LibraryAsset>;
  openDocuments: ReadonlyArray<GraphDocument>;
  classIdForPath: (path: string) => string;
}): Record<string, SerializedGraph> {
  return withOpenClassGraphs(collectClassHeaderGraphs(options), options.openDocuments, options.classIdForPath, options.assets);
}

export type PaletteSceneDocument = {
  guid: string;
  name: string;
  actors: Array<{
    name: string;
    components: Array<{
      id: string;
      classId: string;
      properties?: Record<string, unknown>;
    }>;
  }>;
};

function paletteSceneFromContent(
  guid: string,
  content: unknown,
  fallbackName: string,
): PaletteSceneDocument {
  const scene = normalizeScene(content);
  return {
    guid,
    name: scene.name || fallbackName,
    actors: paletteActors(scene.actors),
  };
}

type PaletteActors = PaletteSceneDocument["actors"];
type PaletteComponents = PaletteActors[number]["components"];

// Projections by the list they came from: an edit replaces only the lists it
// touches, so a Scene edit projects again only the actors it changed.
const paletteActorsByList = new WeakMap<readonly SerializedActor[], PaletteActors>();
const paletteComponentsByList = new WeakMap<readonly SerializedComponent[], PaletteComponents>();

function paletteComponents(components: readonly SerializedComponent[]): PaletteComponents {
  let projected = paletteComponentsByList.get(components);
  if (!projected) {
    projected = components.map((component) => ({
      id: component.id,
      classId: component.classId,
      properties: component.properties,
    }));
    paletteComponentsByList.set(components, projected);
  }
  return projected;
}

function paletteActors(actors: readonly SerializedActor[]): PaletteActors {
  let projected = paletteActorsByList.get(actors);
  if (!projected) {
    projected = actors.map((actor) => ({
      name: actor.name,
      components: paletteComponents(actor.components),
    }));
    paletteActorsByList.set(actors, projected);
  }
  return projected;
}

/** Closed Scenes in registry order, named by their asset; they depend on the registry alone. */
export function collectSceneHeadersForPalette(
  assets: ReadonlyArray<{
    header: {
      guid?: string;
      type: string;
      name: string;
      payload?: Record<string, unknown>;
    };
  }>,
): PaletteSceneDocument[] {
  const byGuid = new Map<string, PaletteSceneDocument>();
  for (const asset of assets) {
    if (asset.header.type !== "Scene") continue;
    const guid = asset.header.guid?.trim();
    if (!guid) continue;
    // The header has no Scene name of its own: a Scene without one normalises to "Untitled".
    byGuid.set(guid, { ...paletteSceneFromContent(guid, asset.header.payload ?? {}, asset.header.name), name: asset.header.name });
  }
  return [...byGuid.values()];
}

/**
 * Header Scenes with the open Scene documents in their place. A loaded
 * document's content is already a normalised `SerializedScene`, so it is
 * projected as it is, reusing the projection of every actor list it kept; a
 * restored tab not loaded yet (null content) keeps its header's.
 */
export function withOpenScenesForPalette(
  headers: readonly PaletteSceneDocument[],
  openDocuments: ReadonlyArray<{
    ref: { kind: string; path: string };
    content: unknown;
  }>,
  guidForPath: (path: string) => string | undefined,
): PaletteSceneDocument[] {
  const byGuid = new Map(headers.map((scene) => [scene.guid, scene]));
  for (const doc of openDocuments) {
    if (doc.ref.kind !== "scene" || !doc.content) continue;
    const guid = guidForPath(doc.ref.path);
    if (!guid) continue;
    const scene = doc.content as SerializedScene;
    byGuid.set(guid, { guid, name: byGuid.get(guid)?.name ?? (scene.name || guid), actors: paletteActors(scene.actors) });
  }
  return [...byGuid.values()];
}

export function collectSceneDocumentsForPalette(options: {
  assets: ReadonlyArray<{
    path: string;
    header: {
      guid?: string;
      type: string;
      name: string;
      payload?: Record<string, unknown>;
    };
  }>;
  openDocuments: ReadonlyArray<{
    ref: { kind: string; path: string };
    content: unknown;
  }>;
}): PaletteSceneDocument[] {
  return withOpenScenesForPalette(
    collectSceneHeadersForPalette(options.assets),
    options.openDocuments,
    (path) => options.assets.find((asset) => asset.path === path)?.header.guid,
  );
}

export type LogicGraphCommit =
  | { kind: "graph"; graph: SerializedGraph }
  /** The whole Scene (or Scene Layer tab) with its new script, for `applySceneChange`. */
  | { kind: "scene"; scene: SerializedScene }
  /** An Animation Graph with its new Animation Object, for `applyAssetDocumentChange`. */
  | {
      kind: "asset-payload";
      payload: Record<string, unknown>;
      /** Set when the edit is one graph command that coalesces (a pin default scrub). */
      mergeKey?: string;
    };

/**
 * Undo merge key for a logic graph stored inside an asset payload. A Class
 * graph gets its keys from `applyGraphChange`; here the command layer's own
 * key is reused when the edit is a single graph command, so scrubbing a pin
 * default is one undo step there too.
 */
export function logicGraphEditMergeKey(
  previous: SerializedGraph | null,
  next: SerializedGraph,
): string | undefined {
  if (!previous) return undefined;
  const key = graphEditMergeKey(diffGraphCommands(previous, next));
  return key ? `logic-graph:${key}` : undefined;
}

/** Route a `commitLogicGraph` result to the document action its owner takes. */
export function applyLogicGraphCommit(
  actions: {
    applyGraphChange: (id: string, graph: SerializedGraph) => Promise<boolean>;
    applyAssetDocumentChange: (id: string, payload: Record<string, unknown>, mergeKey?: string) => Promise<boolean>;
    applySceneChange: (id: string, scene: SerializedScene) => Promise<boolean>;
  },
  documentId: string,
  commit: LogicGraphCommit,
): void {
  if (commit.kind === "graph") void actions.applyGraphChange(documentId, commit.graph);
  else if (commit.kind === "scene") void actions.applySceneChange(documentId, commit.scene);
  else void actions.applyAssetDocumentChange(documentId, commit.payload, commit.mergeKey);
}

/**
 * Persist a logic graph as a Class body, Animation Object or Scene / Scene Layer script. Every logic graph edit passes
 * here, so a default event that got its first wire loses its auto-disabled mark in the same change, and Undo puts it
 * back with the wire.
 */
export function commitLogicGraph(
  kind: string,
  content: unknown,
  next: SerializedGraph,
): LogicGraphCommit {
  // Make Array and Make Map store the type of the values they hold in the same change.
  // Event Input nodes store the title their binding gives them in the same change.
  // Sort and Find Array Item by Field store only their picked field; what hydration derives from their wire is dropped.
  next = withoutStructFieldNodeCopies(next);
  next = storeInputEventTitles(normalizeMakeContainerTypesInDocument(clearAutoDisabledOnWiredNodes(pruneEventMembersToNodes(next))));
  if ((kind === "scene" || kind === "scene-layer") && isRecord(content)) {
    // A script has no prefab: never store components or Actor Defaults on it.
    const { components: _components, actorDefaults: _actorDefaults, gameInstanceDefaults: _gameInstanceDefaults, overlayDesign: _overlayDesign, ...script } = next;
    void _components;
    void _actorDefaults;
    void _gameInstanceDefaults;
    void _overlayDesign;
    return { kind: "scene", scene: { ...(content as unknown as SerializedScene), script } };
  }
  if (isAnimGraphDocumentKind(kind)) {
    const payload = replaceSerializedGraphInDocument(
      kind,
      content,
      next,
    );
    if (isRecord(payload)) {
      return {
        kind: "asset-payload",
        payload,
        mergeKey: logicGraphEditMergeKey(
          serializedGraphFromDocument(kind, content),
          next,
        ),
      };
    }
  }
  return { kind: "graph", graph: next };
}

export type GraphStructureEntry = {
  guid: string;
  name: string;
  fields: StructField[];
};

export type GraphEnumEntry = {
  guid: string;
  name: string;
  members: EnumMember[];
};

/** A Data Definition's fields always carry their persisted id. */
type GraphDataDefinitionEntry = {
  guid: string;
  name: string;
  fields: DataDefinitionField[];
};

type GraphTypeAssetCatalog = {
  structures: GraphStructureEntry[];
  dataDefinitions: GraphDataDefinitionEntry[];
  enums: GraphEnumEntry[];
  /** Where the Data Trees have their entries, for Data Tree Entry values; absent without a readable tree. */
  dataEntryPaths?: DataEntryPaths;
};

function structureEntryFromPayload(
  payload: Record<string, unknown>,
  fallbackGuid: string,
  fallbackName: string,
): GraphStructureEntry | null {
  const parsed = asStructureAsset({
    ...payload,
    guid:
      typeof payload.guid === "string" && payload.guid.trim()
        ? payload.guid
        : fallbackGuid,
    name:
      typeof payload.name === "string" && payload.name.trim()
        ? payload.name
        : fallbackName,
  });
  if (!parsed.guid) return null;
  return { guid: parsed.guid, name: parsed.name, fields: parsed.fields };
}

function enumEntryFromPayload(
  payload: Record<string, unknown>,
  fallbackGuid: string,
  fallbackName: string,
): GraphEnumEntry | null {
  const parsed = asEnumAsset({
    ...payload,
    guid:
      typeof payload.guid === "string" && payload.guid.trim()
        ? payload.guid
        : fallbackGuid,
    name:
      typeof payload.name === "string" && payload.name.trim()
        ? payload.name
        : fallbackName,
  });
  if (!parsed.guid) return null;
  return { guid: parsed.guid, name: parsed.name, members: parsed.members };
}

/**
 * Closed Data Definition/Structure/Enum headers, open documents, and the engine registry, with the project's custom
 * easing curves (Class assets) after the members of the engine enums that accept them.
 */
export function collectGraphTypeAssets(options: {
  assets: ReadonlyArray<{
    path?: string;
    header: {
      type: string;
      guid?: string;
      name: string;
      parentClass?: string | null;
      payload?: Record<string, unknown>;
    };
  }>;
  openDocuments: ReadonlyArray<{
    ref: { kind: string; path?: string };
    content: unknown;
  }>;
}): GraphTypeAssetCatalog {
  const dataDefinitions = new Map<string, GraphDataDefinitionEntry>();
  const structures = new Map<string, GraphStructureEntry>();
  const enums = new Map<string, GraphEnumEntry>();
  for (const entry of ENGINE_STRUCTS) {
    structures.set(entry.id, {
      guid: entry.id,
      name: entry.name,
      fields: [...entry.fields],
    });
  }
  // The project's custom easing curves follow the members of the enums that accept them (Make, Switch and Select).
  const customCurves = projectCustomEasingCurves(options.assets);
  for (const entry of ENGINE_ENUMS) {
    const custom = enumAcceptsCustomEasingCurves(entry.id)
      ? customCurves.map((name, index) => ({ name, value: entry.members.length + index }))
      : [];
    enums.set(entry.id, {
      guid: entry.id,
      name: entry.name,
      members: [...entry.members, ...custom],
    });
  }
  const open = new Map(options.openDocuments.filter((doc) => doc.ref.kind === "data-definition" && doc.ref.path && doc.content != null)
    .map((doc) => [doc.ref.path, doc.content]));
  for (const asset of options.assets) {
    if (asset.header.type === "DataDefinition" && asset.header.guid) {
      const authored = asset.path && open.has(asset.path) ? open.get(asset.path) : asset.header.payload ?? {};
      try {
        const payload = normalizeDataDefinitionAsset(authored);
        dataDefinitions.set(asset.header.guid, { guid: asset.header.guid, name: asset.header.name, fields: payload.fields });
      } catch {
        // A malformed schema cannot provide typed graph values. Leave it out
        // so affected nodes report a missing Definition instead of crashing.
      }
    }
    if (asset.header.type === "Structure") {
      const payload = asset.header.payload ?? {};
      const entry = structureEntryFromPayload(
        payload,
        asset.header.guid ?? "",
        asset.header.name,
      );
      if (entry) structures.set(entry.guid, entry);
    }
    if (asset.header.type === "Enum") {
      const payload = asset.header.payload ?? {};
      const entry = enumEntryFromPayload(
        payload,
        asset.header.guid ?? "",
        asset.header.name,
      );
      if (entry) enums.set(entry.guid, entry);
    }
  }
  for (const doc of options.openDocuments) {
    if (!isRecord(doc.content)) continue;
    if (doc.ref.kind === "structure") {
      const entry = structureEntryFromPayload(
        doc.content,
        typeof doc.content.guid === "string" ? doc.content.guid : "",
        typeof doc.content.name === "string" ? doc.content.name : "Structure",
      );
      if (entry) structures.set(entry.guid, entry);
    }
    if (doc.ref.kind === "enum") {
      const entry = enumEntryFromPayload(
        doc.content,
        typeof doc.content.guid === "string" ? doc.content.guid : "",
        typeof doc.content.name === "string" ? doc.content.name : "Enum",
      );
      if (entry) enums.set(entry.guid, entry);
    }
  }
  const dataEntryPaths = dataEntryPathsOf(collectDataGraphAssets(
    options.assets.flatMap(({ path = "", header }) => header.type === "DataTree" && header.guid
      ? [{ path, header: { guid: header.guid, name: header.name, type: header.type, payload: header.payload } }] : []),
    options.openDocuments.flatMap(({ ref, content }) => ref.kind === "data-tree" && ref.path ? [{ ref: { path: ref.path }, content }] : []),
  ));
  return {
    structures: engineTypesLast([...structures.values()]),
    dataDefinitions: [...dataDefinitions.values()],
    enums: engineTypesLast([...enums.values()]),
    ...(dataEntryPaths ? { dataEntryPaths } : {}),
  };
}

/** Structures or Enums as type lists show them: the project's own (and its plugins'), then the engine's, each in the given order. */
export function engineTypesLast<T extends { guid: string }>(entries: readonly T[]): T[] {
  const isEngine = (entry: T) => entry.guid.startsWith("engine:");
  return [...entries.filter((entry) => !isEngine(entry)), ...entries.filter(isEngine)];
}

/**
 * `dataEntryPaths` replaces the catalog's: a panel whose open documents leave Data Trees out passes the live ones
 * (`useDataEntryPaths`).
 */
export function typeSchemasFromGraphAssets(
  catalog: GraphTypeAssetCatalog,
  dataEntryPaths: DataEntryPaths | undefined = catalog.dataEntryPaths,
): TypeSchemas {
  return mergeEngineTypeSchemas({
    ...(dataEntryPaths ? { dataEntryPaths } : {}),
    structs: Object.fromEntries(
      catalog.structures.map((entry) => [
        entry.guid,
        { name: entry.name, fields: entry.fields },
      ]),
    ),
    dataDefinitions: Object.fromEntries(
      catalog.dataDefinitions.map((entry) => [entry.guid, { name: entry.name, fields: entry.fields }]),
    ),
    enums: Object.fromEntries(
      catalog.enums.map((entry) => [
        entry.guid,
        { name: entry.name, members: entry.members },
      ]),
    ),
  });
}

export function typeAssetPickerEntries(
  catalog: GraphTypeAssetCatalog,
): Array<{ guid: string; name: string; type: string }> {
  return [
    ...catalog.structures.map((entry) => ({
      guid: entry.guid,
      name: entry.name,
      type: "Structure",
    })),
    ...catalog.dataDefinitions.map((entry) => ({ guid: entry.guid, name: entry.name, type: "DataDefinition" })),
    ...catalog.enums.map((entry) => ({
      guid: entry.guid,
      name: entry.name,
      type: "Enum",
    })),
  ];
}
