import { classIdForAssetPath, consoleCommandMetadataFromGraph, findExecuteScriptNodes, fnv1a, type ScriptBodyTransform, type TrustGatedNode } from "@haptic/core";
import { classVariableValuesForRuntime, documentValuesForRuntime, runtimeValueContext, type RuntimeValueContext } from "../lib/runtime-document-values";
import { stripAssetFileSuffix } from "@haptic/assets";
import {
  displayNodeTitle,
  type GraphClassMember,
  type SerializedGraph,
  type TagRegistry,
} from "@haptic/core";
import {
  ANIM_OBJECT_DEBUG_GRAPH_ID,
  type ScriptBundleEntry,
  type ScriptConsoleCommand,
} from "@haptic/bridge";
import {
  animGraphScriptClassId,
  animPoseGraphs,
  animPoseScriptClassId,
  animRuleScriptClassId,
  animTransitionLabel,
  decorateTransitionRuleGraph,
  findReverseTransition,
  parseAnimGraphDocument,
  type AnimGraphDocument,
} from "@haptic/anim-graph";
import {
  compileGraph,
  compilePoseDataGraph,
  compileTransitionRuleGraph,
  CALL_INTERFACE,
  calledInterfaceMethod,
  collectLatentFunctions,
  defaultValueForMember,
  enumValueOrFirstMember,
  slotValueForRuntime,
  type TypeSchemas,
  isLatentFunctionKey,
  isLatentInterfaceMethod,
  isLogicGraphPayload,
  jsIdent,
  latentSourcesFromSerializedGraph,
  type CompiledEntryPoint,
  type InterfaceMethodRef,
  type LatentFunctionSource,
  type LogicGraph,
} from "@haptic/scripting";
import { CALL_PARENT_FUNCTION_NODE_ID, localVariablePreamble } from "@haptic/scripting-nodes";
import { embeddedScriptParentOf } from "@haptic/object-model";
import {
  bindUnboundComponentEvents,
  defaultNodeRegistry,
  materializeLogicGraph,
  type HydrateGraphOptions,
} from "./graph-validation";
import { codeComponentMembers } from "../lib/component-graph-members";
import { mergedPrefabComponentsForClass } from "../lib/prefab-instance-sync";
import type { ScriptInterfaceCatalogEntry } from "../lib/logic-graph-document";
import { dataEntryPathsDigest, dataEntryPathsOf } from "../lib/data-graph";
import { parentLookup } from "./graph-class-symbols";
import { stampMemberReferences } from "./member-reference-stamp";
import { animVariableLookup, animVariablesFingerprint, type AnimVariableLookup } from "./anim-variable-nodes";
import { spawnVariableLookup, spawnVariablesFingerprint, type SpawnVariableLookup } from "./spawn-variables";
import { extensionNodesFingerprint } from "./extension-nodes";


type ClassPrefabContext = {
  parentClassId?: string | null;
  parentOf?: (classId: string) => string | null | undefined;
  otherClassGraphs?: Record<string, SerializedGraph>;
  /** See `compileGraphDocument`: the Classes a spawn node may pick, beyond the ones compiled together. */
  spawnClassGraphs?: Record<string, SerializedGraph>;
  /** The project's Script Interfaces (`GraphCompileCacheOptions.scriptInterfaces`). */
  scriptInterfaces?: readonly ScriptInterfaceCatalogEntry[];
};

function prefabComponentsForCompile(
  content: SerializedGraph | LogicGraph,
  classId: string,
  options: ClassPrefabContext,
) {
  if (isLogicGraphPayload(content)) return null;
  return mergedPrefabComponentsForClass({
    classId,
    parentOf:
      options.parentOf ??
      ((id) => (id === classId ? options.parentClassId : null)),
    graphs: { ...options.otherClassGraphs, [classId]: content },
  });
}

/**
 * Class a graph's compiled script binds to. Class (and legacy Graph) files
 * use the file stem as the stable key.
 */
export function classIdForGraphPath(path: string): string {
  return classIdForAssetPath(path);
}

/**
 * Name of a Class for a message when its display name (header name) is not at hand: its file name
 * without the container suffix (`assets/My_Hero.class.hasset` is "My_Hero"). Callers pass the display
 * name when they have one.
 */
export function classDisplayNameForGraphPath(path: string): string {
  return stripAssetFileSuffix(path.split("/").pop() ?? path) || classIdForGraphPath(path);
}

function consoleCommandFromGraph(
  graph: LogicGraph,
  classId: string,
): ScriptConsoleCommand | undefined {
  return consoleCommandMetadataFromGraph(graph, classId);
}

/**
 * The id a Class's function graph compiles and reports under (script diagnostics,
 * the graph debugger's execution trace): its export name, not the member id.
 */
export function functionGraphExportName(member: { id: string; name?: string }): string {
  return jsIdent(member.name ?? member.id);
}

export function compileGraphDocument(
  content: SerializedGraph | LogicGraph,
  options: {
    path: string;
    graphId?: string;
    classId?: string;
    /** The Class's display name; its file name on `path` when omitted (a packed export keys by guid and passes it). */
    className?: string;
    parentClassId?: string | null;
    stripDevelopmentOnly?: boolean;
    instrumentInfiniteLoops?: boolean;
    /** Simulation compiles report what runs for the instance the graph debugger follows. */
    instrumentExecutionTrace?: boolean;
    inputAssets?: HydrateGraphOptions["inputAssets"];
    /** The project's Global Events: their nodes compile with the asset's current fields. */
    globalEvents?: HydrateGraphOptions["globalEvents"];
    /** The project's Animation Graphs: Anim Graph Variable nodes compile with the Enum of the variable they name. */
    animGraphs?: HydrateGraphOptions["animGraphs"];
    /** The default Save Game, resolved: Get and Set Save nodes compile with their field's current type. */
    saveGameDefinition?: HydrateGraphOptions["saveGameDefinition"];
    dataAssets?: HydrateGraphOptions["dataAssets"];
    enums?: HydrateGraphOptions["enums"];
    structs?: HydrateGraphOptions["structs"];
    dataDefinitions?: HydrateGraphOptions["dataDefinitions"];
    tagRegistry?: TagRegistry;
    latentFunctions?: ReadonlySet<string>;
    /** The project has Code classes (`CompileOptions.changedByCode`). */
    changedByCode?: boolean;
    parentOf?: (classId: string) => string | null | undefined;
    otherClassGraphs?: Record<string, SerializedGraph>;
    /** Every project Class's graph or header, for the Expose on Spawn inputs of spawn nodes and the signatures Calls take; `otherClassGraphs` when absent. */
    spawnClassGraphs?: Record<string, SerializedGraph>;
    /** Strips Execute Script bodies' types (`typeScriptStripperFor`); without it they compile as JavaScript. */
    transformScriptBody?: ScriptBodyTransform;
    /** The project's Script Interfaces (`GraphCompileCacheOptions.scriptInterfaces`). */
    scriptInterfaces?: readonly ScriptInterfaceCatalogEntry[];
  },
): ScriptBundleEntry | null {
  const graphId = options.graphId ?? "event-graph";
  const classIdForStamp = options.classId?.trim() || classIdForGraphPath(options.path);
  content = withMemberReferences({ content, parentClassId: options.parentClassId }, classIdForStamp, options).content;
  const serialized = isLogicGraphPayload(content) ? null : content;
  const typeOptions: HydrateGraphOptions = {
    inputAssets: options.inputAssets,
    globalEvents: options.globalEvents,
    saveGameDefinition: options.saveGameDefinition,
    dataAssets: options.dataAssets,
    enums: options.enums,
    structs: options.structs,
    dataDefinitions: options.dataDefinitions,
    ...(options.scriptInterfaces ? { scriptInterfaces: options.scriptInterfaces } : {}),
  };
  const classId = options.classId?.trim() || classIdForGraphPath(options.path);
  const className = options.className?.trim() || classDisplayNameForGraphPath(options.path);
  const parentOf =
    options.parentOf ??
    ((id: string) =>
      id === classId ? (options.parentClassId ?? null) : null);
  // Spawn nodes take the picked Class's Expose on Spawn inputs, in function graphs too (which carry no members).
  typeOptions.spawnVariables = serialized ? spawnVariableLookupForCompile(classId, serialized, options) : undefined;
  typeOptions.animVariables = serialized ? animVariableLookupForCompile(classId, serialized, options) : undefined;
  // Calls compile with the signatures of the functions and Custom Events they name, as the canvas shows them.
  Object.assign(typeOptions, callSignatureOptions(classId, options));
  const bound = serialized
    ? bindUnboundComponentEvents(serialized, {
        classId,
        parentOf,
        otherClassGraphs: options.otherClassGraphs,
      })
    : null;
  const registry = defaultNodeRegistry();
  const latentFunctions =
    options.latentFunctions ??
    collectLatentFunctions(
      serialized
        ? latentSourcesFromSerializedGraph(classId, serialized)
        : [],
      registry,
      parentOf,
    );
  const isLatentFunction = (targetClassId: string, functionName: string) =>
    isLatentFunctionKey(
      targetClassId,
      functionName,
      latentFunctions,
      parentOf,
    );
  const isLatentInterfaceCall = (properties: Record<string, unknown>) => isLatentInterfaceMethod(calledInterfaceMethod(properties), latentFunctions);
  const logic = materializeLogicGraph(
    bound ?? content,
    graphId,
    "event",
    typeOptions,
  );
  const instrumentInfiniteLoops =
    options.instrumentInfiniteLoops ?? options.stripDevelopmentOnly !== true;
  const runtimeValues = runtimeValueContext({
    schemas: { enums: options.enums ?? {}, structs: options.structs ?? {}, dataDefinitions: options.dataDefinitions, dataEntryPaths: dataEntryPathsOf(options.dataAssets) },
    classGraph: (id) => id === classId ? serialized : options.otherClassGraphs?.[id] ?? options.spawnClassGraphs?.[id],
    parentOf,
  });
  const typeSchemas = runtimeValues.schemas;
  const prefabComponents = prefabComponentsForCompile(content, classId, options);
  // The game reads Enum values in component values by member name.
  const components = prefabComponents
    ? (documentValuesForRuntime("Prefab", { components: prefabComponents }, runtimeValues) as { components: typeof prefabComponents }).components
    : prefabComponents;
  const compiledPieces = [];
  // Functions are called by their export's name, events by their own: an event named as a function gives way.
  const reservedExportNames = Object.keys(serialized?.functionGraphs ?? {}).map((id) =>
    functionGraphExportName({ id, name: serialized?.members?.find((entry) => entry.id === id)?.name }));
  const compileEvents = () => compileGraph(logic, {
    assetGuid: options.path,
    className,
    registry,
    reservedExportNames,
    tagRegistry: options.tagRegistry,
    typeSchemas,
    stripDevelopmentOnly: options.stripDevelopmentOnly,
    instrumentInfiniteLoops,
    instrumentExecutionTrace: options.instrumentExecutionTrace,
    changedByCode: options.changedByCode,
    isLatentFunction,
    isLatentInterfaceCall,
    transformScriptBody: options.transformScriptBody,
  });
  if (logic.nodes.length > 0) compiledPieces.push(compileEvents());
  if (serialized?.functionGraphs) {
    for (const [memberId, slice] of Object.entries(serialized.functionGraphs)) {
      const member = serialized.members?.find((entry) => entry.id === memberId);
      const exportName = functionGraphExportName({ id: memberId, name: member?.name });
      const fnLogic = materializeLogicGraph(
        { nodes: slice.nodes, edges: slice.edges },
        exportName,
        "function",
        typeOptions,
      );
      if (fnLogic.nodes.length === 0) continue;
      const locals = (serialized.members ?? []).filter(
        (entry) => entry.kind === "variable" && entry.functionId === memberId,
      );
      compiledPieces.push(
        compileGraph(fnLogic, {
          assetGuid: options.path,
          className,
          registry,
          tagRegistry: options.tagRegistry,
          typeSchemas,
          exportName,
          stripDevelopmentOnly: options.stripDevelopmentOnly,
          instrumentInfiniteLoops,
          instrumentExecutionTrace: options.instrumentExecutionTrace,
          changedByCode: options.changedByCode,
          localPreamble: localVariablePreamble(locals.map((local) => withVariableRuntimeDefault(local, runtimeValues.schemas))),
          isLatentFunction,
          isLatentInterfaceCall,
          transformScriptBody: options.transformScriptBody,
        }),
      );
    }
  }
  if (compiledPieces.length === 0) {
    // A Scene's or Scene Layer's script and an animation object run nothing when empty. A Class that runs nothing of its
    // own still ships: the game learns it, its parent, variables, defaults and components from its script alone.
    if (embeddedScriptParentOf(classId) || graphId === ANIM_OBJECT_DEBUG_GRAPH_ID) return null;
    compiledPieces.push(compileEvents());
  }
  const firstSource = compiledPieces[0]!.source;
  const anchors = [...compiledPieces[0]!.anchors];
  const entryPoints = [...compiledPieces[0]!.entryPoints];
  let source = firstSource;
  if (compiledPieces.length > 1) {
    const parts: string[] = [firstSource.endsWith("\n") ? firstSource.slice(0, -1) : firstSource];
    let lineOffset = countLines(parts[0]!);
    for (let i = 1; i < compiledPieces.length; i++) {
      const extra = compiledPieces[i]!;
      const extraLines = extra.source.split("\n");
      const filtered: string[] = [];
      for (let j = 0; j < extraLines.length; j++) {
        const line = extraLines[j]!;
        if (!line.startsWith("//# sourceURL")) filtered.push(line);
      }
      // Trim trailing empty element from trailing newline so chunks join cleanly with "\n".
      const hasTrailingNewline = filtered.length > 0 && filtered[filtered.length - 1] === "";
      if (hasTrailingNewline) filtered.pop();
      const chunk = filtered.join("\n");
      parts.push(chunk);
      for (let k = 0; k < extra.anchors.length; k++) {
        const anchor = extra.anchors[k]!;
        anchors.push({ ...anchor, line: anchor.line + lineOffset });
      }
      entryPoints.push(...extra.entryPoints);
      lineOffset += filtered.length;
    }
    source = `${parts.join("\n")}\n`;
  }
  const metadata = classMetadataFromGraph(content, options.parentClassId, runtimeValues);
  const titled = bound ?? serialized;
  return {
    assetGuid: options.path,
    classId,
    className,
    source,
    anchors,
    entryPoints: titled ? entryPoints.map((point) => withEntryTitle(point, graphId, titled)) : entryPoints,
    command: consoleCommandFromGraph(logic, classId),
    ...metadata,
    ...(components ? { components } : {}),
    // Code reads each component on the Class's objects by its Get node's name (`hero.movement`).
    ...(components?.length && options.changedByCode ? { componentMembers: codeComponentMembers(components).map(({ name, component }) => ({ name, componentId: component.id })) } : {}),
    ...trustGatedField(compiledPieces.flatMap((piece) => piece.trustGatedNodes)),
  };
}

function countLines(text: string): number {
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

/** The bundle's `trustGatedNodes`, one per node id, left out when the module carries none. */
function trustGatedField(nodes: readonly TrustGatedNode[]): Pick<ScriptBundleEntry, "trustGatedNodes"> {
  return nodes.length > 0 ? { trustGatedNodes: [...new Map(nodes.map((node) => [node.nodeId, node])).values()] } : {};
}

/**
 * Names an entry point as the graph does: its entry node's canvas title (`Event Tick`), or a function's
 * name. The Profiler's Scripts view lists entries by it. A function's also lists its input and output pins.
 */
function withEntryTitle(
  point: CompiledEntryPoint,
  eventGraphId: string,
  graph: SerializedGraph,
): CompiledEntryPoint & { title?: string; inputs?: string[]; outputs?: string[]; customEvent?: string } {
  if (point.graphId === eventGraphId) {
    const node = graph.nodes.find((candidate) => candidate.id === point.nodeId);
    if (!node) return point;
    const text = (key: string) => typeof node.data[key] === "string" ? node.data[key] : undefined;
    const title = displayNodeTitle(text("__nodeType") ?? node.type, text("title"), text("eventQualifier"));
    const name = (text("__nodeType") ?? node.type) === "flow.event.custom" ? text("name") : undefined;
    if (!name) return { ...point, title };
    // A custom event's name and inputs in order, so Code calls it with positional arguments.
    const inputs = (Array.isArray(node.data.pins) ? node.data.pins as Array<{ name?: unknown; typeId?: unknown }> : [])
      .flatMap((pin) => typeof pin?.name === "string" && pin.name && pin.typeId !== "exec" ? [pin.name] : []);
    return { ...point, title, customEvent: name, inputs };
  }
  // A function graph runs under its export name.
  const memberId = Object.keys(graph.functionGraphs ?? {}).find((id) =>
    functionGraphExportName({ id, name: graph.members?.find((member) => member.id === id)?.name }) === point.graphId);
  if (memberId === undefined) return point;
  const member = graph.members?.find((candidate) => candidate.id === memberId);
  // Its pins in order, so Code calls it with positional arguments and reads its outputs by name.
  const pins = (direction: "in" | "out") => (member?.pins ?? []).filter((pin) => pin.direction === direction && pin.typeId !== "exec").map((pin) => pin.name);
  return { ...point, title: member?.name ?? memberId, inputs: pins("in"), outputs: pins("out") };
}

/**
 * A variable's default as the game reads it: a single variable whose document stores none, as an Object one's does not,
 * starts at its type's default, so an object never set is the same null a node without one returns. A single Enum
 * variable is never empty (unset or empty, it starts as its enum's first member), and every Enum value in it is a
 * member name, not the member id the document stores.
 */
function withVariableRuntimeDefault<T extends Pick<GraphClassMember, "typeId" | "typeClassId" | "container" | "keyTypeId" | "keyTypeClassId" | "defaultValue">>(
  member: T,
  schemas: RuntimeValueContext["schemas"],
): T {
  const single = member.container !== "array" && member.container !== "map";
  const stored = !single ? member.defaultValue
    : member.typeId === "enum" ? enumValueOrFirstMember(member.defaultValue, member.typeClassId, schemas.enums)
      : member.defaultValue === undefined ? defaultValueForMember(member.typeId, member.typeClassId, schemas) : member.defaultValue;
  const defaultValue = slotValueForRuntime(member, stored, schemas);
  return defaultValue === member.defaultValue ? member : { ...member, defaultValue };
}

function classMetadataFromGraph(
  content: SerializedGraph | LogicGraph,
  parentClassId: string | null | undefined,
  values: RuntimeValueContext,
): Pick<
  ScriptBundleEntry,
  | "parentClassId"
  | "implementedInterfaces"
  | "variables"
  | "interfaceImplementations"
  | "dispatchers"
  | "actorDefaults"
  | "classDefaults"
  | "gameInstanceDefaults"
> {
  const members: GraphClassMember[] = isLogicGraphPayload(content)
    ? []
    : (content.members ?? []);
  const implementedInterfaces = members.flatMap((member) =>
    member.kind === "interface" && member.assetGuid
      ? [member.assetGuid]
      : [],
  );
  const interfaceImplementations = members.flatMap((member) => {
    if (member.kind !== "function" || !member.implementsInterface) return [];
    return [
      {
        interfaceGuid: member.implementsInterface.assetGuid,
        // The interface function's current name, which the compile's member stamp wrote onto the implementation.
        method: member.name,
        exportName: jsIdent(member.name),
      },
    ];
  });
  const variables = members.flatMap((entry) => {
    if (entry.kind !== "variable" || entry.functionId) return [];
    const member = withVariableRuntimeDefault(entry, values.schemas);
    return [
      {
        id: member.id,
        name: member.name,
        ...(member.typeClassId ? { typeClassId: member.typeClassId } : {}),
        type: member.typeId === "struct" && member.typeClassId === "engine:TagContainer"
          ? "struct:engine:TagContainer"
          : member.typeId ?? "float",
        ...(member.container === "array" || member.container === "map"
          ? { container: member.container }
          : {}),
        ...(member.container === "map"
          ? { keyTypeId: member.keyTypeId ?? "string" }
          : {}),
        ...(member.keyTypeClassId && member.container === "map"
          ? { keyTypeClassId: member.keyTypeClassId }
          : {}),
        ...(member.defaultValue !== undefined
          ? { defaultValue: member.defaultValue }
          : {}),
      },
    ];
  });
  // Its own Event Dispatchers with their inputs' types, which Code reaches on its objects (`other.died`).
  const dispatchers = members.flatMap((member) => member.kind !== "dispatcher" ? [] : [{
    name: member.name,
    pins: (member.pins ?? []).filter((pin) => pin.direction !== "out" && pin.typeId !== "exec").map((pin) => ({
      name: pin.name,
      typeId: pin.typeId ?? "wildcard",
      ...(pin.typeClassId ? { typeClassId: pin.typeClassId } : {}),
      ...(pin.container === "array" || pin.container === "map" ? { container: pin.container } : {}),
    })),
  }]);
  const parent = parentClassId?.trim();
  // Actor Switcher entries' spawn defaults among its properties hold Enum values by member id, as documents do.
  const actorDefaults =
    !isLogicGraphPayload(content) && content.actorDefaults
      ? documentValuesForRuntime("ActorDefaults", content.actorDefaults, values) as typeof content.actorDefaults
      : undefined;
  // By member id: the runtime resolves each to the inherited variable when it registers the Class.
  const classDefaults =
    !isLogicGraphPayload(content) && content.classDefaults && Object.keys(content.classDefaults).length > 0 && parent
      ? classVariableValuesForRuntime(parent, content.classDefaults, values)
      : !isLogicGraphPayload(content) && content.classDefaults && Object.keys(content.classDefaults).length > 0
        ? content.classDefaults
        : undefined;
  const gameInstanceDefaults =
    !isLogicGraphPayload(content) && content.gameInstanceDefaults
      ? content.gameInstanceDefaults
      : undefined;
  return {
    ...(parent ? { parentClassId: parent } : {}),
    ...(implementedInterfaces.length > 0 ? { implementedInterfaces } : {}),
    ...(interfaceImplementations.length > 0
      ? { interfaceImplementations }
      : {}),
    ...(variables.length > 0 ? { variables } : {}),
    ...(dispatchers.length > 0 ? { dispatchers } : {}),
    ...(actorDefaults ? { actorDefaults } : {}),
    ...(classDefaults ? { classDefaults } : {}),
    ...(gameInstanceDefaults ? { gameInstanceDefaults } : {}),
  };
}

export type GraphCompileDocument = {
  path: string;
  content: SerializedGraph;
  /** The Class's saved parent, which the compile inherits from. */
  parentClassId?: string | null;
};

function compileNodeFingerprint(
  nodes: SerializedGraph["nodes"],
): Array<{ id: string; type: string; data: Record<string, unknown> }> {
  return nodes
    .map((node) => ({
      id: node.id,
      type: node.type,
      data: node.data,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function compileEdgeFingerprint(
  edges: SerializedGraph["edges"],
): SerializedGraph["edges"] {
  return [...edges].sort((a, b) => a.id.localeCompare(b.id));
}

const functionSliceFingerprints = new WeakMap<
  NonNullable<SerializedGraph["functionGraphs"]>[string],
  {
    nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>;
    edges: SerializedGraph["edges"];
  }
>();

function compileFunctionGraphFingerprint(
  functionGraphs: SerializedGraph["functionGraphs"],
): Record<
  string,
  {
    nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>;
    edges: SerializedGraph["edges"];
  }
> {
  const entries = Object.entries(functionGraphs ?? {}).map(([id, slice]) => {
    let cached = functionSliceFingerprints.get(slice);
    if (!cached) {
      cached = {
        nodes: compileNodeFingerprint(slice.nodes),
        edges: compileEdgeFingerprint(slice.edges),
      };
      functionSliceFingerprints.set(slice, cached);
    }
    return [id, cached] as const;
  });
  entries.sort(([a], [b]) => String(a).localeCompare(String(b)));
  return Object.fromEntries(entries);
}

const documentFingerprints = new WeakMap<SerializedGraph, string>();

function documentCompileFingerprint(content: SerializedGraph): string {
  const cached = documentFingerprints.get(content);
  if (cached !== undefined) return cached;
  const fingerprint = JSON.stringify({
    nodes: compileNodeFingerprint(content.nodes),
    edges: compileEdgeFingerprint(content.edges),
    members: content.members ?? [],
    components: content.components ?? [],
    functionGraphs: compileFunctionGraphFingerprint(content.functionGraphs),
    // Copied onto the compiled bundle (`classMetadataFromGraph`).
    actorDefaults: content.actorDefaults ?? null,
    ...(content.classDefaults ? { classDefaults: content.classDefaults } : {}),
    // Only Game Instance classes set it; omitting it keeps every other key as short as before.
    ...(content.gameInstanceDefaults ? { gameInstanceDefaults: content.gameInstanceDefaults } : {}),
  });
  documentFingerprints.set(content, fingerprint);
  return fingerprint;
}

/**
 * Stable fingerprint of graph *compile* inputs. Node positions are omitted so
 * Format / canvas nudges do not re-enable Compile (event graph and function graphs).
 */
export function graphCompileSignature(
  documents: ReadonlyArray<GraphCompileDocument>,
  inputAssets?: HydrateGraphOptions["inputAssets"],
  tagRegistry?: TagRegistry,
  dataAssets?: HydrateGraphOptions["dataAssets"],
  typeSchemas?: Partial<TypeSchemas>,
  /** The project's Global Events: a graph using one compiles differently once its fields change. */
  globalEvents?: HydrateGraphOptions["globalEvents"],
  /** The default Save Game: a Get or Set Save node compiles differently once its field's type changes. */
  saveGameDefinition?: HydrateGraphOptions["saveGameDefinition"],
  /** The project's Animation Graphs: an Anim Graph Variable node compiles differently once its variable is another Enum. */
  animGraphs?: HydrateGraphOptions["animGraphs"],
): string {
  const payload = [...documents]
    .map((doc) => ({
      path: doc.path,
      fingerprint: documentCompileFingerprint(doc.content),
      ...(doc.parentClassId ? { parentClassId: doc.parentClassId } : {}),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
  // Extension nodes change what the same graphs compile to; a short hash keeps keys compact.
  const nodes = extensionNodesFingerprint();
  const extensionNodes = nodes === "[]" ? {} : { extensionNodes: fnv1a(nodes) };
  return JSON.stringify(
    inputAssets === undefined && tagRegistry === undefined && dataAssets === undefined && typeSchemas === undefined && globalEvents === undefined && saveGameDefinition === undefined
      ? (nodes === "[]" ? payload : { graphs: payload, ...extensionNodes })
      : { graphs: payload, inputAssets, tags: tagRegistryCompileFingerprint(tagRegistry), dataAssets, typeSchemas: typeSchemas && { ...typeSchemas, dataEntryPaths: dataEntryPathsDigest(typeSchemas.dataEntryPaths) }, globalEvents, saveGame: saveGameFingerprint(saveGameDefinition), ...(animGraphs?.some((entry) => Object.keys(entry.enums).length > 0) ? { animGraphs: fnv1a(JSON.stringify(animGraphs)) } : {}), ...extensionNodes },
  );
}

/** Allocation state and registry ordering do not change compiled tag behavior. */
function tagRegistryCompileFingerprint(tagRegistry?: TagRegistry) {
  return tagRegistry?.tags
    .map(({ id, path, parentId }) => ({ id, path, parentId }))
    .sort((a, b) => a.id - b.id) ?? [];
}

export function graphsNeedCompile(
  currentSignature: string,
  lastCompiledSignature: string | null,
): boolean {
  return lastCompiledSignature !== currentSignature;
}

export type GraphCompileCacheOptions = {
  stripDevelopmentOnly?: boolean;
  /** Editor Simulation only; release compiles ignore it. Part of the cache key. */
  instrumentExecutionTrace?: boolean;
  inputAssets?: HydrateGraphOptions["inputAssets"];
  globalEvents?: HydrateGraphOptions["globalEvents"];
  /** The project's Animation Graphs; part of a Class's cache key by the Enums its nodes take (`animVariablesFingerprint`). */
  animGraphs?: HydrateGraphOptions["animGraphs"];
  /** The default Save Game, resolved; part of the cache key by its fields' shapes (`saveGameFingerprint`). */
  saveGameDefinition?: HydrateGraphOptions["saveGameDefinition"];
  dataAssets?: HydrateGraphOptions["dataAssets"];
  enums?: HydrateGraphOptions["enums"];
  structs?: HydrateGraphOptions["structs"];
  dataDefinitions?: HydrateGraphOptions["dataDefinitions"];
  tagRegistry?: TagRegistry;
  /**
   * Strips Execute Script bodies' types (`typeScriptStripperFor`). Every editor compile of graphs
   * holding a body passes it; without it a body compiles as JavaScript. Part of the cache key.
   */
  transformScriptBody?: ScriptBodyTransform;
  /**
   * The Code classes the graphs run with (`codeGraphCompileClasses`): each one's parent and `async` methods, which a
   * Call waits for as for a latent graph function. Only the answer per Call enters a cache key (`latentCallFingerprint`).
   */
  codeClasses?: readonly CodeGraphCompileClass[];
  /**
   * The project's Script Interfaces: implementations take their interface functions' names and pins, and Call
   * Interface nodes theirs, by id. A Class's cache key is its stamped document, so only an Animation Graph's needs one
   * of its own (`namedInterfacesFingerprint`).
   */
  scriptInterfaces?: readonly ScriptInterfaceCatalogEntry[];
  /**
   * The parent of every project Class, also of one that is not compiled here: whether an override in a Class Play loads on
   * demand waits decides what its callers compile to. Only the answer per call enters a cache key (`latentCallFingerprint`).
   */
  classParentOf?: (classId: string) => string | null | undefined;
};

/** A Code class as graphs compile against it: its parent and the Title Case names of its `async` methods. */
export type CodeGraphCompileClass = {
  classId: string; parentClassId: string; asyncFunctions: readonly string[];
  /** The interface methods its methods implement, by the names of both. */
  interfaceMethods?: readonly InterfaceMethodRef[];
};

function typeSchemasFingerprint(
  enums: GraphCompileCacheOptions["enums"],
  structs: GraphCompileCacheOptions["structs"],
  dataDefinitions: GraphCompileCacheOptions["dataDefinitions"],
): string {
  if (!enums && !structs && !dataDefinitions) return "0";
  return fnv1a(
    JSON.stringify({ enums: enums ?? null, structs: structs ?? null, dataDefinitions: dataDefinitions ?? null }),
  );
}

/** A project without Global Events adds nothing to a cache key; otherwise their catalog as a fingerprint, never embedded. */
function globalEventsFingerprint(globalEvents: GraphCompileCacheOptions["globalEvents"]): string | undefined {
  return globalEvents && globalEvents.length > 0 ? fnv1a(JSON.stringify(globalEvents)) : undefined;
}

/** The functions of the Script Interfaces an Animation Graph names: another interface's edit keeps its compile. */
function namedInterfacesFingerprint(document: unknown, scriptInterfaces: GraphCompileCacheOptions["scriptInterfaces"]): string | undefined {
  if (!scriptInterfaces?.length) return undefined;
  const text = JSON.stringify(document) ?? "";
  const named = scriptInterfaces.filter(({ guid }) => text.includes(guid)).map(({ guid, methods }) => ({ guid, methods }));
  return named.length > 0 ? fnv1a(JSON.stringify(named)) : undefined;
}

/**
 * What Save field nodes compile from: each field's id, name and type, never its default value, so editing a default
 * keeps every compiled graph. Undefined without a definition.
 */
function saveGameFingerprint(definition: HydrateGraphOptions["saveGameDefinition"]): string | undefined {
  if (!definition) return undefined;
  return fnv1a(JSON.stringify(definition.fields, (key, value) => key === "defaultValue" ? undefined : value));
}

/** The Expose on Spawn lookup a Class's compile uses: its own members, the other Classes' graphs, the hierarchy. */
function spawnVariableLookupForCompile(
  classId: string,
  content: SerializedGraph,
  options: ClassPrefabContext,
): SpawnVariableLookup | undefined {
  return spawnVariableLookup({
    classId,
    members: content.members,
    otherClassGraphs: options.spawnClassGraphs ?? options.otherClassGraphs,
    parentOf: parentLookup(options.parentOf ?? ((id) => (id === classId ? (options.parentClassId ?? null) : null))),
  });
}

/** The Enums a Class's Anim Graph Variable nodes take: its own components, the other Classes' graphs, the hierarchy. */
function animVariableLookupForCompile(
  classId: string,
  content: SerializedGraph,
  options: ClassPrefabContext & Pick<GraphCompileCacheOptions, "animGraphs">,
): AnimVariableLookup | undefined {
  return animVariableLookup({
    animGraphs: options.animGraphs,
    classId,
    components: content.components,
    otherClassGraphs: options.spawnClassGraphs ?? options.otherClassGraphs,
    parentOf: parentLookup(options.parentOf ?? ((id) => (id === classId ? (options.parentClassId ?? null) : null))),
  });
}

/**
 * What a Class's compile resolves its member references from (`stampMemberReferences`): every project Class it
 * knows (`spawnClassGraphs`, else the Classes compiled with it) and the hierarchy. A Class it does not know
 * (one Play neither compiles nor lists, an Animation Graph's Animation Object) keeps the names saved on its nodes.
 */
function callSignatureOptions(
  classId: string,
  options: ClassPrefabContext,
): Pick<HydrateGraphOptions, "classId" | "otherClassGraphs" | "parentOf"> & { scriptInterfaces?: readonly ScriptInterfaceCatalogEntry[] } {
  return {
    classId,
    otherClassGraphs: options.spawnClassGraphs ?? options.otherClassGraphs,
    parentOf: options.parentOf ?? ((id) => (id === classId ? (options.parentClassId ?? null) : null)),
    ...(options.scriptInterfaces ? { scriptInterfaces: options.scriptInterfaces } : {}),
  };
}

/**
 * The document with the current name, pins and type of every member its nodes reference, written in from their ids:
 * what both the compile and its cache key read, so a member renamed or edited in any Class compiles its referrers
 * again although their documents did not change.
 */
function withMemberReferences<T extends { content: SerializedGraph | LogicGraph; parentClassId?: string | null }>(
  doc: T,
  classId: string,
  options: ClassPrefabContext,
): T {
  if (isLogicGraphPayload(doc.content)) return doc;
  const content = stampMemberReferences(doc.content, callSignatureOptions(classId, { ...options, parentClassId: doc.parentClassId }));
  return content === doc.content ? doc : { ...doc, content };
}

function graphDocumentCompileCacheKey(
  doc: {
    path: string;
    content: SerializedGraph | LogicGraph;
    classId?: string;
    className?: string;
    parentClassId?: string | null;
  },
  options: GraphCompileCacheOptions &
    ClassPrefabContext & {
      typesFingerprint?: string;
      dataFingerprint?: string;
      latentFunctions?: ReadonlySet<string>;
      changedByCode?: boolean;
    },
): string {
  const content = isLogicGraphPayload(doc.content)
    ? { nodes: doc.content.nodes, edges: doc.content.edges }
    : doc.content;
  const classId = documentClassId(doc);
  return JSON.stringify({
    signature: graphCompileSignature([
      { path: doc.path, content: content as SerializedGraph },
    ]),
    classId: doc.classId ?? null,
    className: doc.className ?? null,
    parentClassId: doc.parentClassId ?? null,
    prefab: prefabComponentsForCompile(doc.content, classId, {
      ...options,
      parentClassId: doc.parentClassId,
    }),
    stripDevelopmentOnly: options.stripDevelopmentOnly === true,
    // The compiler ignores the trace for a release compile, so it cannot split that key.
    instrumentExecutionTrace: options.instrumentExecutionTrace === true && options.stripDevelopmentOnly !== true,
    types:
      options.typesFingerprint ??
      typeSchemasFingerprint(options.enums, options.structs, options.dataDefinitions),
    latent: latentCallFingerprint(doc.content, options.latentFunctions, options.parentOf, doc.parentClassId),
    changedByCode: options.changedByCode || undefined,
    inputAssets: options.inputAssets ?? [],
    globalEvents: globalEventsFingerprint(options.globalEvents),
    saveGame: saveGameFingerprint(options.saveGameDefinition),
    dataAssets: options.dataFingerprint ?? fnv1a(JSON.stringify(options.dataAssets ?? [])),
    tags: tagRegistryCompileFingerprint(options.tagRegistry),
    stripsTypeScript: options.transformScriptBody !== undefined,
    // A spawned Class's Expose on Spawn variables are this Class's spawn node inputs.
    spawnVariables: isLogicGraphPayload(doc.content)
      ? undefined
      : spawnVariablesFingerprint(doc.content, spawnVariableLookupForCompile(classId, doc.content, {
          ...options,
          parentClassId: doc.parentClassId,
        })),
    animVariables: isLogicGraphPayload(doc.content)
      ? undefined
      : animVariablesFingerprint(doc.content, animVariableLookupForCompile(classId, doc.content, {
          ...options,
          parentClassId: doc.parentClassId,
        })),
  });
}

/** O(N) UTF-16 char estimate for a cached compile result without `JSON.stringify` over compiled JS. */
function compiledValueChars(value: ScriptBundleEntry | ScriptBundleEntry[] | null): number {
  if (value === null) return 4;
  if (Array.isArray(value)) {
    let total = 2;
    for (const entry of value) total += compiledBundleChars(entry);
    return total;
  }
  return compiledBundleChars(value);
}

function compiledBundleChars(entry: ScriptBundleEntry): number {
  return entry.source.length + entry.assetGuid.length + entry.classId.length + entry.entryPoints.length * 64 + entry.anchors.length * 48 + 128;
}

/** Unowned editor compiles use bounded retention; scoped Play uses AssetLoadingService. */
export class GraphScriptCompileCache {
  private readonly graphEntries = new Map<string, ScriptBundleEntry | null>();
  private readonly animGraphEntries = new Map<string, ScriptBundleEntry[]>();
  readonly graphs: ReadonlyMap<string, ScriptBundleEntry | null> = this.graphEntries;
  readonly animGraphs: ReadonlyMap<string, ScriptBundleEntry[]> = this.animGraphEntries;
  private readonly recent = new Map<string, { kind: "graph" | "animation"; key: string; bytes: number }>();
  private bytes = 0;
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  compiles = 0;

  constructor(options: { maxBytes?: number; maxEntries?: number } = {}) {
    this.maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
    this.maxEntries = options.maxEntries ?? 256;
    for (const limit of [this.maxBytes, this.maxEntries]) {
      if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Compile cache limits must be nonnegative safe integers");
    }
  }

  get retainedBytes(): number { return this.bytes; }

  getGraph(key: string): ScriptBundleEntry | null | undefined {
    this.touch(`graph:${key}`);
    return this.graphEntries.get(key);
  }

  getAnimation(key: string): ScriptBundleEntry[] | undefined {
    this.touch(`animation:${key}`);
    return this.animGraphEntries.get(key);
  }

  retainGraph(key: string, value: ScriptBundleEntry | null): void {
    if (this.retain("graph", key, value)) this.graphEntries.set(key, value);
  }

  retainAnimation(key: string, value: ScriptBundleEntry[]): void {
    if (this.retain("animation", key, value)) this.animGraphEntries.set(key, value);
  }

  private touch(token: string): void {
    const entry = this.recent.get(token);
    if (!entry) return;
    this.recent.delete(token);
    this.recent.set(token, entry);
  }

  private retain(kind: "graph" | "animation", key: string, value: ScriptBundleEntry | ScriptBundleEntry[] | null): boolean {
    const token = `${kind}:${key}`;
    this.forget(token);
    // Include both retained key strings, UTF-16 serialized result, and entry overhead.
    const bytes = (key.length + token.length + compiledValueChars(value)) * 2 + 128;
    if (!this.maxEntries || bytes > this.maxBytes) return false;
    while (this.recent.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) {
      this.forget(this.recent.keys().next().value!);
    }
    this.recent.set(token, { kind, key, bytes });
    this.bytes += bytes;
    return true;
  }

  private forget(token: string): void {
    const entry = this.recent.get(token);
    if (!entry) return;
    this.recent.delete(token);
    this.bytes -= entry.bytes;
    if (entry.kind === "graph") this.graphEntries.delete(entry.key);
    else this.animGraphEntries.delete(entry.key);
  }

  clear(): void {
    this.graphEntries.clear();
    this.animGraphEntries.clear();
    this.recent.clear();
    this.bytes = 0;
    this.compiles = 0;
  }
}

/**
 * The transform for one document: only one holding Execute Script uses it, so the others keep the
 * cache entries a compile without it made (Compile on Save, a closure with no TypeScript).
 */
function transformFor(document: unknown, transform: ScriptBodyTransform | undefined): ScriptBodyTransform | undefined {
  return transform && findExecuteScriptNodes(document).length > 0 ? transform : undefined;
}

function compileGraphDocumentCached(
  doc: {
    path: string;
    content: SerializedGraph | LogicGraph;
    classId?: string;
    className?: string;
    parentClassId?: string | null;
  },
  options: GraphCompileCacheOptions & {
    cache?: GraphScriptCompileCache;
    typesFingerprint?: string;
    dataFingerprint?: string;
    latentFunctions?: ReadonlySet<string>;
    changedByCode?: boolean;
    parentOf?: (classId: string) => string | null | undefined;
    otherClassGraphs?: Record<string, SerializedGraph>;
    spawnClassGraphs?: Record<string, SerializedGraph>;
    throwOnError?: boolean;
    onCodegenError?: GraphDocumentsCompileOptions["onCodegenError"];
  },
): ScriptBundleEntry | null {
  options = { ...options, transformScriptBody: transformFor(doc.content, options.transformScriptBody) };
  // The key reads the member names the compile will: a rename in another Class changes it.
  doc = withMemberReferences(doc, documentClassId(doc), options);
  const cache = options.cache;
  const key = cache ? graphDocumentCompileCacheKey(doc, options) : null;
  if (cache && key && cache.graphs.has(key)) {
    return cache.getGraph(key) ?? null;
  }
  if (cache) cache.compiles += 1;
  try {
    const script = compileGraphDocument(doc.content, {
      path: doc.path,
      classId: doc.classId,
      className: doc.className,
      parentClassId: doc.parentClassId,
      stripDevelopmentOnly: options.stripDevelopmentOnly,
      instrumentExecutionTrace: options.instrumentExecutionTrace,
      inputAssets: options.inputAssets,
      globalEvents: options.globalEvents,
      animGraphs: options.animGraphs,
      saveGameDefinition: options.saveGameDefinition,
      dataAssets: options.dataAssets,
      enums: options.enums,
      structs: options.structs,
      dataDefinitions: options.dataDefinitions,
      tagRegistry: options.tagRegistry,
      latentFunctions: options.latentFunctions,
      changedByCode: options.changedByCode,
      parentOf: options.parentOf,
      otherClassGraphs: options.otherClassGraphs,
      spawnClassGraphs: options.spawnClassGraphs,
      transformScriptBody: options.transformScriptBody,
      scriptInterfaces: options.scriptInterfaces,
    });
    if (cache && key) cache.retainGraph(key, script);
    return script;
  } catch (error) {
    if (options.throwOnError) {
      throw new Error(`Class ${documentClassId(doc)} could not be compiled: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    // Validation did not foresee it: the caller reports it (Play as a compile error); without a reporter, the log.
    if (options.onCodegenError) options.onCodegenError(doc, error);
    else console.error(`[play] failed to compile ${doc.path}`, error);
    return null;
  }
}

function serializedGraphsByClassId(
  documents: ReadonlyArray<{
    path: string;
    content: SerializedGraph | LogicGraph;
    classId?: string;
    parentClassId?: string | null;
  }>,
): Record<string, SerializedGraph> {
  const graphs: Record<string, SerializedGraph> = {};
  for (const doc of documents) {
    if (isLogicGraphPayload(doc.content)) continue;
    graphs[documentClassId(doc)] = doc.content;
  }
  return graphs;
}

function documentClassId(doc: {
  path: string;
  classId?: string;
}): string {
  return doc.classId?.trim() || classIdForGraphPath(doc.path);
}

function projectLatentFunctions(
  documents: ReadonlyArray<{
    path: string;
    content: SerializedGraph | LogicGraph;
    classId?: string;
    parentClassId?: string | null;
  }>,
  codeClasses: readonly CodeGraphCompileClass[] = [],
  /** Every project Class's graph, a closed one's from its header: any of them can be what a call of the documents runs. */
  projectGraphs: Readonly<Record<string, SerializedGraph>> = {},
  classParentOf?: GraphCompileCacheOptions["classParentOf"],
): {
  latentFunctions: Set<string>;
  parentOf: (classId: string) => string | null;
} {
  const parentByClass = new Map<string, string | null>();
  const sources: LatentFunctionSource[] = [];
  // A Code class's `async` methods wait as a latent function does; its lineage decides which Calls reach them.
  for (const code of codeClasses) {
    parentByClass.set(code.classId, code.parentClassId);
    for (const functionName of code.asyncFunctions) sources.push({ classId: code.classId, functionName, latent: true, nodes: [] });
    for (const method of code.interfaceMethods ?? []) {
      const functionName = method.method ?? "";
      sources.push({ classId: code.classId, functionName, implements: method, latent: code.asyncFunctions.includes(functionName), nodes: [] });
    }
  }
  const compiled = new Set<string>();
  for (const doc of documents) {
    const classId = documentClassId(doc);
    compiled.add(classId);
    parentByClass.set(classId, doc.parentClassId ?? null);
    if (!isLogicGraphPayload(doc.content)) {
      sources.push(...latentSourcesFromSerializedGraph(classId, doc.content));
    }
  }
  // A Class that is not compiled here can implement an interface, or override a function, that a document calls.
  for (const [classId, graph] of Object.entries(projectGraphs)) {
    if (compiled.has(classId)) continue;
    sources.push(...latentSourcesFromSerializedGraph(classId, graph));
    if (!parentByClass.has(classId)) parentByClass.set(classId, classParentOf?.(classId) ?? null);
  }
  const parentOf = (classId: string) => parentByClass.get(classId) ?? null;
  const latentFunctions = collectLatentFunctions(
    sources,
    defaultNodeRegistry(),
    parentOf,
  );
  return {
    latentFunctions,
    parentOf,
  };
}

const CALL_FUNCTION_NODE = "functions.call";

/**
 * Every Call Function, Call Parent Function and Call Interface in the document with whether this compile awaits it. Latent
 * analysis changes a document's code only through these answers, so the key holds them rather than the compiled
 * set's whole latent set and lineage: the same document compiles to the same key in a closure, in the project and
 * on Compile on Save, while a latent change anywhere it calls (a callee's Delay, a reparented class) still
 * changes it.
 */
function latentCallFingerprint(
  content: SerializedGraph | LogicGraph,
  latentFunctions: ReadonlySet<string> | undefined,
  parentOf: ((classId: string) => string | null | undefined) | undefined,
  /** The document's parent Class, whose function its Call <Function> Parent nodes run. */
  parentClassId: string | null | undefined,
): string {
  const latent = latentFunctions ?? new Set<string>();
  const nodes: Array<{ typeId: string; properties: Record<string, unknown> }> = isLogicGraphPayload(content)
    ? content.nodes
    : [content.nodes, ...Object.values(content.functionGraphs ?? {}).map((slice) => slice.nodes)].flatMap((list) =>
        (list ?? []).map((node) => ({
          typeId: typeof node.data?.__nodeType === "string" ? node.data.__nodeType : node.type,
          properties: node.data ?? {},
        })));
  const calls = new Set<string>();
  for (const node of nodes) {
    if (node.typeId === CALL_INTERFACE) {
      const method = calledInterfaceMethod(node.properties);
      calls.add(JSON.stringify(["interface", method, isLatentInterfaceMethod(method, latent)]));
      continue;
    }
    if (node.typeId !== CALL_FUNCTION_NODE && node.typeId !== CALL_PARENT_FUNCTION_NODE_ID) continue;
    const { functionName, runtime } = node.properties;
    const classId = node.typeId === CALL_FUNCTION_NODE ? node.properties.classId : parentClassId;
    // Component functions run through the runtime and are never awaited as latent calls.
    if (typeof runtime === "string" && runtime.trim()) continue;
    const target = typeof classId === "string" && classId.trim() ? classId.trim() : "Object";
    const name = typeof functionName === "string" ? functionName : "fn";
    calls.add(JSON.stringify([target, name, isLatentFunctionKey(target, name, latent, parentOf)]));
  }
  return [...calls].sort().join("\n");
}

/**
 * `throwOnError`: a codegen failure throws instead of omitting that script, as export requires. Otherwise the script
 * is left out and `onCodegenError` hears of it.
 */
export type GraphDocumentsCompileOptions = GraphCompileCacheOptions & {
  cache?: GraphScriptCompileCache;
  throwOnError?: boolean;
  onCodegenError?: (document: { path: string; classId?: string; className?: string }, error: unknown) => void;
  /**
   * Every project Class's graph (a closed one's from its header), for the Expose on Spawn inputs of spawn nodes
   * whose Class is not among `documents`, as when Play loads a spawned Class on demand, and for the signatures of
   * the functions and Custom Events their Calls name.
   */
  spawnClassGraphs?: Record<string, SerializedGraph>;
};

type ClassCompileDocument = {
  path: string;
  content: SerializedGraph | LogicGraph;
  classId?: string;
  className?: string;
  parentClassId?: string | null;
};

/** The documents with their member references written in, and which of their functions wait. */
function stampedProject(documents: ReadonlyArray<ClassCompileDocument>, options: GraphDocumentsCompileOptions) {
  const authoredGraphs = serializedGraphsByClassId(documents);
  // A spawned Class Play loads on demand is not compiled with its spawner, yet its exposed variables are inputs.
  // Merged once: each document's lookup reads only the Classes its spawn nodes pick.
  const authoredSpawnGraphs = options.spawnClassGraphs ? { ...options.spawnClassGraphs, ...authoredGraphs } : authoredGraphs;
  // Every document with its members' current names written in, before anything reads a name: a function body's
  // Call of a renamed latent function still makes that function wait.
  const parentByClass = new Map(documents.map((doc) => [documentClassId(doc), doc.parentClassId ?? null] as const));
  const stampContext = { parentOf: (classId: string) => parentByClass.get(classId) ?? null, otherClassGraphs: authoredGraphs, spawnClassGraphs: authoredSpawnGraphs, scriptInterfaces: options.scriptInterfaces };
  const stamped = documents.map((doc) => withMemberReferences(doc, documentClassId(doc), stampContext));
  return { stamped, project: projectLatentFunctions(stamped, options.codeClasses, authoredSpawnGraphs, options.classParentOf) };
}

export function compileGraphDocuments(
  documents: ReadonlyArray<ClassCompileDocument>,
  options: GraphDocumentsCompileOptions = {},
): ScriptBundleEntry[] {
  const typesFingerprint = typeSchemasFingerprint(
    options.enums,
    options.structs,
    options.dataDefinitions,
  );
  const dataFingerprint = fnv1a(JSON.stringify(options.dataAssets ?? []));
  const { stamped, project } = stampedProject(documents, options);
  const otherClassGraphs = serializedGraphsByClassId(stamped);
  const spawnClassGraphs = options.spawnClassGraphs ? { ...options.spawnClassGraphs, ...otherClassGraphs } : otherClassGraphs;
  const scripts: ScriptBundleEntry[] = [];
  for (const doc of stamped) {
    const script = compileGraphDocumentCached(doc, {
      ...options,
      typesFingerprint,
      dataFingerprint,
      latentFunctions: project.latentFunctions,
      changedByCode: (options.codeClasses?.length ?? 0) > 0,
      parentOf: project.parentOf,
      otherClassGraphs,
      spawnClassGraphs,
    });
    if (script) scripts.push(script);
  }
  return scripts;
}

export type AnimGraphCompileDocument = {
  guid: string;
  path: string;
  /** The asset name a `throwOnError` failure reports; the guid when absent. */
  name?: string;
  document: AnimGraphDocument | unknown;
};

function serializedGraphCompileSlice(
  path: string,
  content: SerializedGraph | undefined,
): string {
  if (
    !content ||
    !Array.isArray(content.nodes) ||
    !Array.isArray(content.edges)
  ) {
    return "";
  }
  return graphCompileSignature([{ path, content }]);
}

/** Which functions an Animation Object's Calls wait for, and the lineage that finds them. */
type AnimObjectLatency = { latentFunctions: ReadonlySet<string>; parentOf: (classId: string) => string | null };

function animGraphCompileCacheKey(
  entry: AnimGraphCompileDocument,
  options: GraphCompileCacheOptions & { typesFingerprint: string; dataFingerprint: string } & AnimObjectLatency,
): string {
  const parsed = parseAnimGraphDocument(entry.document);
  const document = parsed
    ? {
        animationObject: serializedGraphCompileSlice(
          `${entry.path}#animation-object`,
          parsed.animationObject,
        ),
        // The names the scripts' entry points are titled with.
        states: parsed.stateMachine.states.map((state) => [state.id, state.name]),
        poseGraphs: animPoseGraphs(parsed).map(({ key, graph }) => ({
          key,
          graph: serializedGraphCompileSlice(`${entry.path}#pose-${key}`, graph),
        })),
        transitions: parsed.stateMachine.transitions.map((transition) => ({
          id: transition.id,
          fromStateId: transition.fromStateId,
          toStateId: transition.toStateId,
          label: animTransitionLabel(parsed.stateMachine, transition),
          rule: serializedGraphCompileSlice(
            `${entry.path}#rule-${transition.id}`,
            transition.ruleGraph,
          ),
        })),
      }
    : entry.document;
  return JSON.stringify({
    guid: entry.guid,
    path: entry.path,
    // The compiled scripts carry it as their class name.
    name: entry.name ?? null,
    stripDevelopmentOnly: options.stripDevelopmentOnly === true,
    // Only the Animation Object graph carries probes; as for Class graphs, a release compile ignores them.
    instrumentExecutionTrace: options.instrumentExecutionTrace === true && options.stripDevelopmentOnly !== true,
    tags: tagRegistryCompileFingerprint(options.tagRegistry),
    types: options.typesFingerprint,
    dataAssets: options.dataFingerprint,
    latent: parsed ? latentCallFingerprint(parsed.animationObject, options.latentFunctions, options.parentOf, "Object") : "",
    inputAssets: options.inputAssets,
    globalEvents: globalEventsFingerprint(options.globalEvents),
    interfaces: namedInterfacesFingerprint(entry.document, options.scriptInterfaces),
    saveGame: saveGameFingerprint(options.saveGameDefinition),
    stripsTypeScript: options.transformScriptBody !== undefined,
    document,
  });
}

function compileAnimGraphDocument(
  entry: AnimGraphCompileDocument,
  { latentFunctions, parentOf, ...options }: GraphCompileCacheOptions & AnimObjectLatency,
): ScriptBundleEntry[] {
  const scripts: ScriptBundleEntry[] = [];
  const doc = parseAnimGraphDocument(entry.document);
  if (!doc) return scripts;
  const typeSchemas = { enums: options.enums ?? {}, structs: options.structs ?? {}, dataDefinitions: options.dataDefinitions, dataEntryPaths: dataEntryPathsOf(options.dataAssets) };
  const objectScript = compileGraphDocument(doc.animationObject, {
    ...options,
    path: entry.path,
    className: entry.name,
    graphId: ANIM_OBJECT_DEBUG_GRAPH_ID,
    parentClassId: "Object",
    stripDevelopmentOnly: options.stripDevelopmentOnly,
    tagRegistry: options.tagRegistry,
    latentFunctions,
    parentOf,
  });
  if (objectScript) {
    scripts.push({
      ...objectScript,
      classId: animGraphScriptClassId(entry.guid),
      parentClassId: "Object",
    });
  }
  for (const transition of doc.stateMachine.transitions) {
    const oneWay = !findReverseTransition(
      doc.stateMachine.transitions,
      transition.fromStateId,
      transition.toStateId,
    );
    const ruleGraph = decorateTransitionRuleGraph(
      transition.ruleGraph ?? {
        nodes: [],
        edges: [],
      },
      oneWay,
    );
    const logic = materializeLogicGraph(ruleGraph, `rule-${transition.id}`, "event", options);
    const compiled = compileTransitionRuleGraph(logic, {
      assetGuid: entry.path,
      className: entry.name?.trim() || classDisplayNameForGraphPath(entry.path),
      registry: defaultNodeRegistry(),
      stripDevelopmentOnly: options.stripDevelopmentOnly,
      tagRegistry: options.tagRegistry,
      typeSchemas,
      transformScriptBody: options.transformScriptBody,
    });
    scripts.push({
      assetGuid: entry.path,
      classId: animRuleScriptClassId(entry.guid, transition.id),
      source: compiled.source,
      anchors: compiled.anchors,
      className: entry.name?.trim() || classDisplayNameForGraphPath(entry.path),
      entryPoints: compiled.entryPoints.map((point) => ({
        name: point.name,
        isAsync: point.isAsync,
        ...(point.event ? { event: point.event } : {}),
        title: `Transition Rule (${animTransitionLabel(doc.stateMachine, transition)})`,
      })),
      parentClassId: "Object",
      ...trustGatedField(compiled.trustGatedNodes),
    });
  }
  // Each pose graph's wired data inputs (Play Rate, Alpha, Active) compile into one module; its pose wires do not,
  // and a graph with no wired data input needs none.
  for (const { key, graph, location } of animPoseGraphs(doc)) {
    const stateName = doc.stateMachine.states.find((state) => state.id === location.stateId)?.name;
    const logic = materializeLogicGraph(graph, `pose-${key}`, "event", options);
    const compiled = compilePoseDataGraph(logic, {
      assetGuid: entry.path,
      className: entry.name?.trim() || classDisplayNameForGraphPath(entry.path),
      registry: defaultNodeRegistry(),
      stripDevelopmentOnly: options.stripDevelopmentOnly,
      tagRegistry: options.tagRegistry,
      typeSchemas,
      transformScriptBody: options.transformScriptBody,
    });
    if (!compiled) continue;
    scripts.push({
      assetGuid: entry.path,
      classId: animPoseScriptClassId(entry.guid, key),
      source: compiled.source,
      anchors: compiled.anchors,
      className: entry.name?.trim() || classDisplayNameForGraphPath(entry.path),
      entryPoints: compiled.entryPoints.map((point) => ({
        name: point.name,
        isAsync: point.isAsync,
        ...(point.event ? { event: point.event } : {}),
        title: stateName ? `Pose Data (${stateName})` : "Pose Data",
      })),
      parentClassId: "Object",
      ...trustGatedField(compiled.trustGatedNodes),
    });
  }
  return scripts;
}

/**
 * Compile Animation Object lifecycle graphs and each transition-rule evaluate().
 * Class ids are `AnimGraph:{guid}` / `AnimRule:{guid}:{transitionId}` so Play
 * does not spawn extra actors.
 */
export function compileAnimGraphScripts(
  documents: ReadonlyArray<AnimGraphCompileDocument>,
  /**
   * `classDocuments`: the Classes compiled with them, whose latent functions an Animation Object's Calls wait for, as
   * those of the Classes that are not (`spawnClassGraphs`, which nothing else of its code reads).
   */
  { classDocuments = [], spawnClassGraphs, ...options }: GraphDocumentsCompileOptions & { classDocuments?: ReadonlyArray<ClassCompileDocument> } = {},
): ScriptBundleEntry[] {
  const scripts: ScriptBundleEntry[] = [];
  if (documents.length === 0) return scripts;
  const { latentFunctions, parentOf } = stampedProject(classDocuments, { ...options, spawnClassGraphs }).project;
  const cacheOptions = {
    ...options,
    latentFunctions,
    parentOf,
    typesFingerprint: typeSchemasFingerprint(options.enums, options.structs, options.dataDefinitions),
    dataFingerprint: fnv1a(JSON.stringify(options.dataAssets ?? [])),
  };
  for (const entry of documents) {
    const transformScriptBody = transformFor(entry.document, options.transformScriptBody);
    const cache = options.cache;
    const key = cache ? animGraphCompileCacheKey(entry, { ...cacheOptions, transformScriptBody }) : null;
    if (cache && key && cache.animGraphs.has(key)) {
      scripts.push(...(cache.getAnimation(key) ?? []));
      continue;
    }
    try {
      if (cache) cache.compiles += 1;
      const compiled = compileAnimGraphDocument(entry, { ...options, latentFunctions, parentOf, transformScriptBody });
      if (cache && key) cache.retainAnimation(key, compiled);
      scripts.push(...compiled);
    } catch (error) {
      if (options.throwOnError) {
        throw new Error(`Animation Graph ${entry.name ?? entry.guid} could not be compiled: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      if (options.onCodegenError) options.onCodegenError(entry, error);
      else console.error(`[play] failed to compile AnimationGraph ${entry.path}`, error);
    }
  }
  return scripts;
}
