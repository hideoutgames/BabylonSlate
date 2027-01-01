/**
 * Script palette options and the class-member injector rows: Call Custom Event,
 * Call Function, Call Interface, variable access, Cast and Get <Subsystem>.
 */
import {
  isDefaultActorClassId,
  isEditorFunctionLibraryClass,
  isEditorGraphClass,
  isEditorGraphHost,
  isFunctionLibraryClass,
  type GraphClassMemberPin,
  type SerializedGraph,
  type SaveGameDefinition,
} from "@haptic/core";
import { engineParentOf, formatEventMemberName, walkAncestry } from "@haptic/editor-kit";
import { isPureAnimGraphHost } from "../lib/class-event-catalog";
import { classMembersWorkInEditorTool } from "../lib/editor-tool-nodes";
import { CALL_INTERFACE, calledInterfaceMethod, isLatentFunctionKey, isLatentInterfaceMethod, variableAccessTitle, type NodeDefinition, type NodeRegistry } from "@haptic/scripting";
import {
  ENGINE_CLASS_SCRIPT_APIS,
  isHiddenEngineBaseClassId,
  isLockedEngineClassId,
  isSceneLayerAssetClassId,
  sceneAssetClassId,
  type EngineScriptPin,
} from "@haptic/object-model";
import { componentGraphMembersForClass, uniquifyLabels } from "../lib/component-graph-members";
import {
  timelineClipNodeData,
  timelineCreateClipNodeData,
  timelineProxyNodeData,
  timelineRefiredDispatchers,
  type TimelineScriptAsset,
  type TimelineScriptClipAsset,
} from "../lib/timeline-script-catalog";
import { componentScriptName } from "../panels/add-component-catalog";
import {
  callInterfaceTitle,
  SUBSYSTEM_GET_NODE_ID,
  OWNED_ACTOR_GET_NODE_ID,
  OWNED_COMPONENT_GET_NODE_ID,
  OWNED_TIMELINE_CLIP_GET_NODE_ID,
  TIMELINE_CREATE_CLIP_NODE_ID,
  TIMELINE_GET_CLIP_NODE_ID,
  TIMELINE_PROXY_BIND_ACTOR_NODE_ID,
  TIMELINE_PROXY_BIND_COMPONENT_NODE_ID,
  TIMELINE_PROXY_GET_NODE_ID,
  TIMELINE_PROXY_UNBIND_NODE_ID,
  timelineClipNodeTitle,
  timelineCreateClipNodeTitle,
  timelineProxyNodeTitle,
  ownedActorGetTitle,
  ownedComponentGetTitle,
  ownedGetNodeProperties,
  ownedTimelineClipGetTitle,
  subsystemGetPaletteCategory,
  subsystemGetProperties,
  subsystemGetTitle,
  CALL_PARENT_FUNCTION_NODE_ID,
} from "@haptic/scripting-nodes";
import { overrideOf, parentFunctionCallData } from "../lib/parent-function-call";
import type { PaletteNode } from "@haptic/graph-ui";
import {
  createEventNodeData,
  dispatcherEventNodeData,
  dispatcherNodeData,
  freeDispatcherEventName,
  isObjectInstanceVariableType,
  type ClassEventOptions,
} from "../lib/class-members";
import {
  CREATE_EVENT_NODE_TYPE_ID,
  DISPATCHER_NODE_TYPE_IDS,
  OUTPUT_DELEGATE_PIN_ID,
  type DispatcherNodeAction,
} from "@haptic/scripting-nodes";
import type {
  GraphEnumEntry,
  GraphStructureEntry,
  SubsystemClassEntry,
} from "../lib/logic-graph-document";
import {
  customEventRows,
  editorLatentFunctions,
  knownClassIdSet,
  parentLookup,
  type CustomEventRow,
} from "./graph-class-symbols";
import type { InputPaletteAsset } from "./graph-node-refresh";
import type { GlobalEventCatalogEntry } from "../lib/global-event-catalog";

export type ScriptPaletteOptions = ClassEventOptions & {
  saveGameDefinition?: SaveGameDefinition;
  inputAssets?: readonly InputPaletteAsset[];
  classId?: string;
  graph?: SerializedGraph;
  otherClassGraphs?: Record<string, SerializedGraph>;
  activeFunctionId?: string | null;
  functionLibraries?: Array<{
    classId: string;
    parentClass?: string | null;
    functions: Array<{ id?: string; name: string; pins?: GraphClassMemberPin[]; pure?: boolean }>;
  }>;
  scriptInterfaces?: Array<{
    guid: string;
    name: string;
    methods: Array<{ id: string; name: string; pins?: GraphClassMemberPin[]; requireImplementation?: false }>;
  }>;
  /** The project's Global Events: each gets a Call Global <Name> row, and an Add Global <Name> row where events go. */
  globalEvents?: readonly GlobalEventCatalogEntry[];
  structures?: readonly GraphStructureEntry[];
  dataDefinitions?: readonly GraphStructureEntry[];
  enums?: readonly GraphEnumEntry[];
  sceneDocuments?: readonly PaletteSceneDocument[];
  /** Project subsystem classes; each gets a Get <ClassId> row. */
  subsystemClasses?: readonly SubsystemClassEntry[];
  /**
   * A SceneScript's or SceneLayerScript's own actors: each gets a Get <Actor>
   * row and each of its components a Get <Component> (<Actor>) row.
   */
  ownedActors?: readonly PaletteOwnedActor[];
  /** The same owner's Timeline Clips: each gets a Get <Name> Timeline Clip row. */
  ownedTimelineClips?: readonly PaletteOwnedTimelineClip[];
  /**
   * The project's Timeline Assets: Cast to <Asset>, a Get <Name> Timeline Clip
   * row per scene clip on the asset's Timeline, and Bind rows for the
   * Timeline's re-fired events and the clips' own.
   */
  timelineAssets?: readonly TimelineScriptAsset[];
  /**
   * An Animation Object's Animation Events: the names on the clips its graph can play and its states' own events.
   * Each gets an Event <Name> row; a window's has Begin and End.
   */
  animEvents?: readonly AnimEventPaletteEntry[];
};

/** An Animation Event name the Animation Object can run; `window` when it has a begin and an end. */
export type AnimEventPaletteEntry = { name: string; window: boolean };

/** A clip of the owner, its `TimelineClip:<document>:<clip>` class and the dispatchers its Custom Event Tracks declare. */
export type PaletteOwnedTimelineClip = {
  id: string;
  name: string;
  classId?: string;
  dispatchers?: ReadonlyArray<{ name: string; pins: GraphClassMemberPin[] }>;
};

export type PaletteOwnedActor = {
  id: string;
  name: string;
  classId: string;
  components: ReadonlyArray<{ id: string; classId: string; name?: string }>;
};

export type PaletteSceneDocument = {
  guid: string;
  name: string;
  actors: ReadonlyArray<{
    name: string;
    components: ReadonlyArray<{
      id: string;
      classId: string;
      properties?: Record<string, unknown>;
    }>;
  }>;
};

/**
 * Whether the host's graph lists the members of `classId`. A game graph has no editor tool to reach; an editor tool's
 * graph has only its own lineage and the Function Libraries (`classMembersWorkInEditorTool`).
 */
export function otherClassAllowedOnHost(
  classId: string,
  options?: ScriptPaletteOptions,
): boolean {
  if (isEditorGraphHost(options ?? {})) return classMembersWorkInEditorTool(classId, options);
  const parentOf =
    options?.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  return !isEditorGraphClass(classId, parentOf);
}

export function callImplicitSelf(
  eventClassId: string,
  options?: ScriptPaletteOptions,
): boolean {
  const localId = options?.classId;
  if (!localId) return false;
  if (localId === eventClassId) return true;
  const parentOf =
    options?.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  return walkAncestry(localId, parentOf).includes(eventClassId);
}

/**
 * Call <Function> Parent: only in an override's function graph, for the function it overrides (`overrideOf`), as
 * Call <Event> Parent is only for an overridden event.
 */
export function callParentFunctionPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const def = nodeRegistry.get(CALL_PARENT_FUNCTION_NODE_ID);
  const member = options?.graph ? overrideOf(options.graph, options.activeFunctionId) : undefined;
  if (!def || !member) return [];
  const defaultData = parentFunctionCallData(member);
  return [{
    id: `${CALL_PARENT_FUNCTION_NODE_ID}:${member.id}`,
    nodeType: CALL_PARENT_FUNCTION_NODE_ID,
    title: String(defaultData.title),
    searchAliases: ["Parent", "Super", "Call Parent Function"],
    category: def.category,
    pins: def.pins(defaultData),
    pure: member.pure === true,
    defaultData,
  }];
}

export function callCustomEventPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const def = nodeRegistry.get("flow.event.call");
  if (!def) return [];
  const localClassId = options?.classId ?? "Object";
  const localEvents = customEventRows(options?.graph);
  const localNames = new Set(localEvents.map((event) => event.name));
  const rows: Array<{
    classId: string;
    event: CustomEventRow;
    implicitSelf: boolean;
  }> = localEvents.map((event) => ({
    classId: localClassId,
    event,
    implicitSelf: true,
  }));
  for (const [classId, graph] of Object.entries(options?.otherClassGraphs ?? {})) {
    if (classId === localClassId) continue;
    if (!otherClassAllowedOnHost(classId, options)) continue;
    const implicitSelf = callImplicitSelf(classId, options);
    for (const event of customEventRows(graph)) {
      if (implicitSelf && localNames.has(event.name)) continue;
      rows.push({ classId, event, implicitSelf });
    }
  }
  return rows.map(({ classId, event, implicitSelf }) => {
    const defaultData: Record<string, unknown> = {
      memberId: event.id,
      name: event.name,
      classId,
      implicitSelf,
      pins: event.pins,
    };
    return {
      id: `flow.event.call:${classId}:${event.name}`,
      nodeType: "flow.event.call",
      title: `Call ${formatEventMemberName(event.name)}`,
      category: def.category,
      pins: def.pins(defaultData),
      pure: def.pure,
      latent: def.latent,
      defaultData,
    };
  });
}

type FunctionRow = {
  /** A Class's function: its member id, which its Calls store. Engine functions (`runtime`) have none. */
  id?: string;
  name: string;
  description?: string;
  searchAliases?: readonly string[];
  pins: GraphClassMemberPin[];
  /** A Pure function: its Call has no exec pins. */
  pure?: boolean;
  runtime?: string;
  /** A default actor class's wrapper: the component class it forwards to (copied onto the node). */
  forwardComponentClassId?: string;
  /** Stored literal defaults by input pin name for a newly placed node. */
  defaults?: Record<string, unknown>;
};

/**
 * Engine API scalar inputs start at their type default, like catalog nodes:
 * an unwired Yaw on Convert Input means 0 (and 2D ignores it), not a
 * missing-input warning.
 */
function engineScalarInputDefaults(
  pins: readonly EngineScriptPin[],
): Record<string, unknown> | undefined {
  const defaults: Record<string, unknown> = {};
  for (const pin of pins) {
    if (pin.direction !== "in" || (pin.container && pin.container !== "single")) continue;
    if (pin.defaultValue !== undefined) defaults[pin.name] = pin.defaultValue;
    else if (pin.typeId === "float" || pin.typeId === "int") defaults[pin.name] = 0;
    else if (pin.typeId === "bool") defaults[pin.name] = false;
  }
  return Object.keys(defaults).length > 0 ? defaults : undefined;
}

export function functionRows(graph?: SerializedGraph): FunctionRow[] {
  const byName = new Map<string, FunctionRow>();
  for (const member of graph?.members ?? []) {
    if (member.kind !== "function" || !member.name) continue;
    byName.set(member.name, {
      id: member.id,
      name: member.name,
      pins: member.pins ?? [],
      ...(member.pure === true ? { pure: true } : {}),
    });
  }
  return [...byName.values()];
}

function paletteParentOf(
  options?: ScriptPaletteOptions,
): (id: string) => string | null | undefined {
  return parentLookup(options?.parentOf);
}

function isPaletteLibraryClass(
  classId: string,
  options?: ScriptPaletteOptions,
): boolean {
  const parentOf = paletteParentOf(options);
  if (isFunctionLibraryClass(classId, parentOf)) return true;
  if (
    classId === options?.classId &&
    isFunctionLibraryClass(options.parentClass, parentOf)
  ) {
    return true;
  }
  return (options?.functionLibraries ?? []).some((lib) => lib.classId === classId);
}

function skipEditorOnlyLibrary(
  classId: string,
  parentClass: string | null | undefined,
  options?: ScriptPaletteOptions,
): boolean {
  if (isEditorGraphHost(options ?? {})) return false;
  const parentOf = paletteParentOf(options);
  return (
    isEditorFunctionLibraryClass(classId, parentOf) ||
    isEditorFunctionLibraryClass(parentClass, parentOf)
  );
}

/**
 * A default actor class's generated wrapper (function, variable or forwarded event) reached on another actor: it acts
 * only through a Target typed as that actor class, so like the members of another object it is listed from a pin
 * dragged into that Target (or with Context Sensitive off), never in a plain Add Node list. On Self, in a Class
 * extending the actor class, it is in context.
 */
function defaultActorMemberOutOfContext(forwardComponentClassId: string | undefined, implicitSelf: boolean): boolean {
  return forwardComponentClassId !== undefined && !implicitSelf;
}

/** The functions and interface methods that wait, for the clock on the rows that call them. */
function paletteLatentFunctions(nodeRegistry: NodeRegistry, options?: ScriptPaletteOptions): ReturnType<typeof editorLatentFunctions> {
  return editorLatentFunctions(nodeRegistry, {
    classId: options?.classId ?? "Object",
    graph: options?.graph,
    otherClassGraphs: options?.otherClassGraphs,
    parentOf: paletteParentOf(options),
  });
}

export function callFunctionPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const def = nodeRegistry.get("functions.call");
  if (!def) return [];
  const localClassId = options?.classId ?? "Object";
  const parentOf = paletteParentOf(options);
  const latentFunctions = paletteLatentFunctions(nodeRegistry, options);
  const localFunctions = functionRows(options?.graph);
  const localNames = new Set(localFunctions.map((entry) => entry.name));
  const rows: Array<{
    classId: string;
    fn: FunctionRow;
    implicitSelf: boolean;
    staticCall: boolean;
  }> = [];
  const seen = new Set<string>();
  const pushRow = (
    classId: string,
    fn: FunctionRow,
    implicitSelf: boolean,
    staticCall: boolean,
  ) => {
    const key = `${classId}:${fn.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ classId, fn, implicitSelf, staticCall });
  };
  const localIsLibrary = isPaletteLibraryClass(localClassId, options);
  if (!skipEditorOnlyLibrary(localClassId, options?.parentClass, options)) {
    for (const fn of localFunctions) {
      pushRow(localClassId, fn, true, localIsLibrary);
    }
  }
  for (const [classId, graph] of Object.entries(options?.otherClassGraphs ?? {})) {
    if (classId === localClassId) continue;
    if (!otherClassAllowedOnHost(classId, options)) continue;
    if (skipEditorOnlyLibrary(classId, undefined, options)) continue;
    const library = isPaletteLibraryClass(classId, options);
    const implicitSelf = library || callImplicitSelf(classId, options);
    // An engine base's overridable functions (its synthetic parent graph) are Called only by its own Classes.
    if (!implicitSelf && isLockedEngineClassId(classId)) continue;
    for (const fn of functionRows(graph)) {
      if (implicitSelf && !library && localNames.has(fn.name)) continue;
      pushRow(classId, fn, implicitSelf, library);
    }
  }
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    if (api.classId === localClassId) continue;
    if (api.classId === "GameInstance") continue;
    if (!otherClassAllowedOnHost(api.classId, options)) continue;
    for (const fn of api.functions ?? []) {
      pushRow(
        api.classId,
        {
          name: fn.name,
          description: fn.description,
          searchAliases: fn.searchAliases,
          pins: fn.pins.map((pin) => ({
            ...(pin.container ? { container: pin.container } : {}),
            name: pin.name,
            typeId: pin.typeId,
            direction: pin.direction,
            ...(pin.typeClassId ? { typeClassId: pin.typeClassId } : {}),
            ...(pin.container ? { container: pin.container } : {}),
            ...(pin.emptyIsValue ? { emptyIsValue: true } : {}),
          })),
          runtime: fn.runtime,
          defaults: engineScalarInputDefaults(fn.pins),
          ...(api.forwardComponentClassId ? { forwardComponentClassId: api.forwardComponentClassId } : {}),
        },
        // A Class extending a default actor calls its wrappers on Self.
        api.forwardComponentClassId !== undefined && callImplicitSelf(api.classId, options),
        false,
      );
    }
  }
  for (const library of options?.functionLibraries ?? []) {
    if (skipEditorOnlyLibrary(library.classId, library.parentClass, options)) {
      continue;
    }
    if (
      !isPaletteLibraryClass(library.classId, options) &&
      !otherClassAllowedOnHost(library.classId, options)
    ) {
      continue;
    }
    for (const fn of library.functions) {
      pushRow(
        library.classId,
        { ...(fn.id ? { id: fn.id } : {}), name: fn.name, pins: fn.pins ?? [], ...(fn.pure === true ? { pure: true } : {}) },
        true,
        true,
      );
    }
  }
  return rows.map(({ classId, fn, implicitSelf, staticCall }) => {
    const defaultData: Record<string, unknown> = {
      ...(fn.id && !fn.runtime ? { memberId: fn.id } : {}),
      functionName: fn.name,
      classId,
      implicitSelf,
      pins: fn.pins,
    };
    if (staticCall) defaultData.static = true;
    if (fn.pure) defaultData.pure = true;
    if (fn.runtime) defaultData.runtime = fn.runtime;
    if (fn.forwardComponentClassId) defaultData.forwardComponentClassId = fn.forwardComponentClassId;
    for (const [pinName, value] of Object.entries(fn.defaults ?? {})) {
      defaultData[`default:${pinName}`] = value;
    }
    return {
      id: `functions.call:${classId}:${fn.name}`,
      nodeType: "functions.call",
      memberOfClassId: classId,
      // Named as the function is; `Call <Name>` stays a search term.
      title: fn.name,
      description: fn.description,
      searchAliases: [...(fn.searchAliases ?? []), `Call ${fn.name}`],
      ...(defaultActorMemberOutOfContext(fn.forwardComponentClassId, implicitSelf) ? { outOfContext: true } : {}),
      category: def.category,
      pins: def.pins(defaultData),
      pure: fn.pure === true,
      latent:
        !fn.pure && (def.latent === true ||
          isLatentFunctionKey(classId, fn.name, latentFunctions, parentOf)),
      defaultData,
    };
  });
}

export function callInterfacePaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const def = nodeRegistry.get(CALL_INTERFACE);
  if (!def || !options?.scriptInterfaces?.length) return [];
  const latentFunctions = paletteLatentFunctions(nodeRegistry, options);
  const rows: PaletteNode[] = [];
  const seen = new Set<string>();
  for (const iface of options?.scriptInterfaces ?? []) {
    for (const method of iface.methods) {
      if (!method.name) continue;
      const key = `${iface.guid}:${method.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const pins = method.pins ?? [];
      const defaultData: Record<string, unknown> = {
        interfaceGuid: iface.guid,
        methodId: method.id,
        method: method.name,
        implicitSelf: true,
        pins,
        title: callInterfaceTitle(method.name),
      };
      rows.push({
        id: `interface.call:${iface.guid}:${method.name}`,
        nodeType: "interface.call",
        title: callInterfaceTitle(method.name),
        category: def.category,
        pins: def.pins(defaultData),
        pure: def.pure,
        latent: isLatentInterfaceMethod(calledInterfaceMethod(defaultData), latentFunctions),
        defaultData,
      });
    }
  }
  return rows;
}

type VariableRow = {
  id: string;
  name: string;
  typeId: string;
  typeClassId?: string;
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  scope: "member" | "local";
  functionId?: string;
  componentId?: string;
  propertyKey?: string;
  /** A default actor class's wrapper: the component class it forwards to (copied onto the node). */
  forwardComponentClassId?: string;
};

function classVariableRows(graph?: SerializedGraph): VariableRow[] {
  const byName = new Map<string, VariableRow>();
  for (const member of graph?.members ?? []) {
    if (member.kind !== "variable" || !member.name || member.functionId) {
      continue;
    }
    byName.set(member.name, {
      id: member.id,
      name: member.name,
      typeId: member.typeId ?? "float",
      ...(member.typeClassId ? { typeClassId: member.typeClassId } : {}),
      ...(member.container === "array" || member.container === "map"
        ? { container: member.container }
        : {}),
      ...(member.keyTypeId ? { keyTypeId: member.keyTypeId } : {}),
      ...(member.keyTypeClassId ? { keyTypeClassId: member.keyTypeClassId } : {}),
      scope: "member",
    });
  }
  return [...byName.values()];
}

function localVariableRows(
  graph: SerializedGraph | undefined,
  functionId: string | null | undefined,
): VariableRow[] {
  if (!functionId) return [];
  const byName = new Map<string, VariableRow>();
  for (const member of graph?.members ?? []) {
    if (
      member.kind !== "variable" ||
      !member.name ||
      member.functionId !== functionId
    ) {
      continue;
    }
    byName.set(member.name, {
      id: member.id,
      name: member.name,
      typeId: member.typeId ?? "float",
      ...(member.typeClassId ? { typeClassId: member.typeClassId } : {}),
      ...(member.container === "array" || member.container === "map"
        ? { container: member.container }
        : {}),
      ...(member.keyTypeId ? { keyTypeId: member.keyTypeId } : {}),
      ...(member.keyTypeClassId ? { keyTypeClassId: member.keyTypeClassId } : {}),
      scope: "local",
      functionId,
    });
  }
  return [...byName.values()];
}

export function variableAccessPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const getDef = nodeRegistry.get("variables.get");
  const setDef = nodeRegistry.get("variables.set");
  const validatedDef = nodeRegistry.get("variables.getValidated");
  if (!getDef || !setDef) return [];
  const localClassId = options?.classId ?? "Object";
  const classVars = classVariableRows(options?.graph);
  const classNames = new Set(classVars.map((entry) => entry.name));
  const rows: Array<{
    classId: string;
    variable: VariableRow;
    implicitSelf: boolean;
    getOnly?: boolean;
  }> = classVars.map((variable) => ({
    classId: localClassId,
    variable,
    implicitSelf: true,
  }));
  // Inherited prefab components come from the parent Class graphs, which the
  // graph panel passes as `otherClassGraphs` (as hydrate and validate read them).
  for (const member of componentGraphMembersForClass({
    graph: options?.graph,
    classId: options?.classId,
    parentClass: options?.parentClass,
    parentOf: options?.parentOf,
    parentGraphs: options?.parentGraphs ?? options?.otherClassGraphs,
  })) {
    rows.push({
      classId: localClassId,
      variable: {
        id: member.id,
        name: member.name,
        typeId: member.typeId ?? "object",
        typeClassId: member.typeClassId,
        scope: "member",
        componentId: member.componentId,
      },
      implicitSelf: true,
      getOnly: true,
    });
  }
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    if (api.classId === localClassId) continue;
    if (!otherClassAllowedOnHost(api.classId, options)) continue;
    for (const variable of api.variables ?? []) {
      rows.push({
        classId: api.classId,
        variable: {
          id: `engine:${api.classId}:var:${variable.propertyKey}`,
          name: variable.name,
          typeId: variable.typeId,
          typeClassId: variable.typeClassId,
          container: variable.container,
          scope: "member",
          propertyKey: variable.propertyKey,
          ...(api.forwardComponentClassId ? { forwardComponentClassId: api.forwardComponentClassId } : {}),
        },
        // A Class reads and writes the engine variables it inherits on Self, a default actor's wrappers included.
        implicitSelf: callImplicitSelf(api.classId, options),
        getOnly: variable.getOnly === true,
      });
    }
  }
  for (const row of scenePlacedComponentRows(options)) {
    rows.push(row);
  }
  for (const [classId, graph] of Object.entries(options?.otherClassGraphs ?? {})) {
    if (classId === localClassId) continue;
    if (!otherClassAllowedOnHost(classId, options)) continue;
    const implicitSelf = callImplicitSelf(classId, options);
    for (const variable of classVariableRows(graph)) {
      if (implicitSelf && classNames.has(variable.name)) continue;
      rows.push({ classId, variable, implicitSelf });
    }
  }
  for (const variable of localVariableRows(
    options?.graph,
    options?.activeFunctionId,
  )) {
    rows.push({
      classId: localClassId,
      variable,
      implicitSelf: true,
    });
  }
  const injected: PaletteNode[] = [];
  const accessKinds: Array<["get" | "set" | "validatedGet", typeof getDef]> =
    isPureAnimGraphHost(options?.animationGraphHost)
      ? [["get", getDef]]
      : [
          ["get", getDef],
          ["set", setDef],
        ];
  // A reference to the host's own or a parent Class (Cast to, Get Owner)
  // reaches its variables and components too, through a Target. These rows
  // never show without a dragged pin under Context Sensitive.
  const targetVariants = options?.classId && !options.animationGraphHost
    ? rows.filter((row) => row.implicitSelf && row.variable.scope === "member")
      .map((row) => ({ ...row, implicitSelf: false, targetVariant: true }))
    : [];
  for (const { classId, variable, implicitSelf, getOnly, targetVariant } of [
    ...rows.map((row) => ({ ...row, targetVariant: false })),
    ...targetVariants,
  ]) {
    const kinds = [...accessKinds].filter(
      ([access]) => !(getOnly && access === "set"),
    );
    if (
      validatedDef &&
      !isPureAnimGraphHost(options?.animationGraphHost) &&
      isObjectInstanceVariableType(variable.typeId, variable.container)
    ) {
      kinds.push(["validatedGet", validatedDef]);
    }
    for (const [access, def] of kinds) {
      const nodeType =
        access === "set"
          ? "variables.set"
          : access === "validatedGet"
            ? "variables.getValidated"
            : "variables.get";
      const title = variableAccessTitle(nodeType, variable.name)!;
      const defaultData: Record<string, unknown> = {
        variableName: variable.name,
        variableId: variable.id,
        typeId: variable.typeId,
        classId,
        implicitSelf,
        scope: variable.scope,
        title,
        ...(getOnly ? { getOnly: true } : {}),
      };
      if (variable.functionId) defaultData.functionId = variable.functionId;
      if (variable.typeClassId) defaultData.typeClassId = variable.typeClassId;
      if (variable.componentId) defaultData.componentId = variable.componentId;
      if (variable.propertyKey) defaultData.propertyKey = variable.propertyKey;
      if (variable.forwardComponentClassId) defaultData.forwardComponentClassId = variable.forwardComponentClassId;
      if (variable.container === "array" || variable.container === "map") {
        defaultData.container = variable.container;
      }
      if (variable.container === "map") {
        defaultData.keyTypeId = variable.keyTypeId ?? "string";
        if (variable.keyTypeClassId) {
          defaultData.keyTypeClassId = variable.keyTypeClassId;
        }
      }
      injected.push({
        id: targetVariant
          ? `${nodeType}:target:${classId}:${variable.name}`
          : `${nodeType}:${classId}:${variable.name}`,
        nodeType,
        title,
        category: def.category,
        pins: def.pins(defaultData),
        pure: def.pure,
        latent: def.latent,
        defaultData,
        memberOfClassId: classId,
        ...(targetVariant || defaultActorMemberOutOfContext(variable.forwardComponentClassId, implicitSelf) ? { outOfContext: true } : {}),
      });
    }
  }
  return injected;
}

function scenePlacedComponentRows(
  options?: ScriptPaletteOptions,
): Array<{
  classId: string;
  variable: VariableRow;
  implicitSelf: boolean;
  getOnly?: boolean;
}> {
  const rows: Array<{
    classId: string;
    variable: VariableRow;
    implicitSelf: boolean;
    getOnly?: boolean;
  }> = [];
  for (const scene of options?.sceneDocuments ?? []) {
    const classId = sceneAssetClassId(scene.guid);
    // In its own SceneScript, Get <Component> (<Actor>) rows name these components.
    if (options?.ownedActors && classId === options.classId) continue;
    const entries = scene.actors.flatMap((actor) =>
      actor.components.map((component) => ({ actor, component })),
    );
    const classCounts = new Map<string, number>();
    for (const entry of entries) {
      classCounts.set(
        entry.component.classId,
        (classCounts.get(entry.component.classId) ?? 0) + 1,
      );
    }
    const labels = uniquifyLabels(
      entries.map(({ actor, component }) => {
        const typeLabel = componentScriptName(component);
        return (classCounts.get(component.classId) ?? 0) > 1
          ? `${actor.name} ${typeLabel}`
          : typeLabel;
      }),
    );
    entries.forEach((entry, index) => {
      rows.push({
        classId,
        variable: {
          id: `scene:${scene.guid}:component:${entry.component.id}`,
          name: labels[index] ?? componentScriptName(entry.component),
          typeId: "object",
          typeClassId: entry.component.classId,
          scope: "member",
          componentId: entry.component.id,
        },
        implicitSelf: false,
        getOnly: true,
      });
    });
  }
  return rows;
}

export function castPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const def = nodeRegistry.get("casting.cast");
  if (!def) return [];
  const parentOf = parentLookup(options?.parentOf);
  const sceneIds = (options?.sceneDocuments ?? []).map((scene) =>
    sceneAssetClassId(scene.guid),
  );
  const sceneTitles = new Map([
    ...(options?.sceneDocuments ?? []).map((scene) => [sceneAssetClassId(scene.guid), scene.name] as const),
    ...(options?.timelineAssets ?? []).map((asset) => [asset.classId, asset.name] as const),
  ]);
  const classIds = [
    ...knownClassIdSet(
      parentOf,
      [
        options?.classId,
        ...Object.keys(options?.otherClassGraphs ?? {}),
        ...sceneIds,
        ...(options?.timelineAssets ?? []).map((asset) => asset.classId),
      ].filter((id): id is string => Boolean(id)),
    ),
  ]
    // A Scene Layer's script class is the layer itself, never a Cast target of its own script.
    .filter((classId) => !isHiddenEngineBaseClassId(classId) && !isSceneLayerAssetClassId(classId))
    .sort((a, b) => a.localeCompare(b));
  return classIds.map((classId) => {
    const defaultData: Record<string, unknown> = { "default:class": classId };
    const sceneName = sceneTitles.get(classId);
    return {
      id: `casting.cast:${classId}`,
      nodeType: "casting.cast",
      title: sceneName ? `Cast to ${sceneName}` : `Cast to ${classId}`,
      category: def.category,
      pins: def.pins(defaultData),
      pure: def.pure,
      latent: def.latent,
      defaultData,
      // A default actor class (one per Place Actors kind) is a Cast target from a related dragged pin or with
      // Context Sensitive off, not one of sixty rows in every plain list.
      ...(isDefaultActorClassId(classId) ? { outOfContext: true } : {}),
    };
  });
}

/**
 * Get <Actor> and Get <Component> (<Actor>) rows for the actors a SceneScript's
 * Scene or a SceneLayerScript's layer places, in Outliner order, then one Get
 * <Name> Timeline Clip row per Timeline Clip.
 */
export function ownedGetPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const actorDef = nodeRegistry.get(OWNED_ACTOR_GET_NODE_ID);
  const componentDef = nodeRegistry.get(OWNED_COMPONENT_GET_NODE_ID);
  const clipDef = nodeRegistry.get(OWNED_TIMELINE_CLIP_GET_NODE_ID);
  if (!actorDef || !componentDef) return [];
  const clips: PaletteNode[] = clipDef
    ? (options?.ownedTimelineClips ?? []).map((clip) => {
        const data = { sceneTimelineClipId: clip.id, sceneTimelineClipName: clip.name, ...(clip.classId ? { sceneTimelineClipClassId: clip.classId } : {}) };
        return {
          id: `${OWNED_TIMELINE_CLIP_GET_NODE_ID}:${clip.id}`,
          nodeType: OWNED_TIMELINE_CLIP_GET_NODE_ID,
          title: ownedTimelineClipGetTitle(data),
          category: "scene-timeline-clips",
          pins: clipDef.pins(data),
          pure: clipDef.pure,
          latent: clipDef.latent,
          defaultData: data,
        };
      })
    : [];
  return [...ownedActorPaletteNodes(actorDef, componentDef, options), ...clips];
}

function ownedActorPaletteNodes(
  actorDef: NodeDefinition,
  componentDef: NodeDefinition,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  return (options?.ownedActors ?? []).flatMap((actor) => {
    const target = { actorId: actor.id, actorName: actor.name, actorClassId: actor.classId };
    const actorData = ownedGetNodeProperties(target);
    return [
      {
        id: `${OWNED_ACTOR_GET_NODE_ID}:${actor.id}`,
        nodeType: OWNED_ACTOR_GET_NODE_ID,
        title: ownedActorGetTitle(actorData),
        category: "scene-actors",
        pins: actorDef.pins(actorData),
        pure: actorDef.pure,
        latent: actorDef.latent,
        defaultData: { ...actorData },
      },
      ...actor.components.map((component) => {
        const data = ownedGetNodeProperties({
          ...target,
          componentId: component.id,
          componentName: componentScriptName(component),
          componentClassId: component.classId,
        });
        return {
          id: `${OWNED_COMPONENT_GET_NODE_ID}:${actor.id}:${component.id}`,
          nodeType: OWNED_COMPONENT_GET_NODE_ID,
          title: ownedComponentGetTitle(data),
          category: "scene-actors",
          pins: componentDef.pins(data),
          pure: componentDef.pure,
          latent: componentDef.latent,
          defaultData: data,
        };
      }),
    ];
  });
}

/**
 * One pure Get <ClassId> row per project subsystem class (non-leaf bases
 * included). Editor tools' graphs leave them out (`nodeWorksInEditorTool`).
 */
export function subsystemGetPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const def = nodeRegistry.get(SUBSYSTEM_GET_NODE_ID);
  if (!def) return [];
  return (options?.subsystemClasses ?? []).map(({ classId, base }) => {
    const defaultData: Record<string, unknown> = {
      ...subsystemGetProperties(classId),
    };
    return {
      id: `${SUBSYSTEM_GET_NODE_ID}:${classId}`,
      nodeType: SUBSYSTEM_GET_NODE_ID,
      title: subsystemGetTitle(classId),
      category: subsystemGetPaletteCategory(base),
      pins: def.pins(defaultData),
      pure: def.pure,
      latent: def.latent,
      defaultData,
    };
  });
}

/**
 * Get <Name> Timeline Clip rows on each Timeline Asset's Timeline, one per
 * scene clip the asset holds, then Create <Name> Timeline Clip rows, one per
 * clip asset, in project order.
 */
export function timelineClipPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const get = nodeRegistry.get(TIMELINE_GET_CLIP_NODE_ID);
  const create = nodeRegistry.get(TIMELINE_CREATE_CLIP_NODE_ID);
  return (options?.timelineAssets ?? []).flatMap((asset) => [
    ...(get ? asset.clips.map((clip): PaletteNode => {
      const data = timelineClipNodeData(asset, clip);
      return {
        id: `${TIMELINE_GET_CLIP_NODE_ID}:${asset.guid}:${clip.documentGuid}:${clip.id}`,
        nodeType: TIMELINE_GET_CLIP_NODE_ID,
        title: timelineClipNodeTitle(data),
        description: `${clip.name} of ${asset.name}, from ${clip.documentName}. None while ${clip.documentName} is not loaded.`,
        category: get.category,
        pins: get.pins(data),
        pure: get.pure,
        latent: get.latent,
        defaultData: data,
      };
    }) : []),
    ...asset.clipAssets.flatMap((clip) => timelineProxyPaletteNodes(nodeRegistry, clip)),
    ...(create ? asset.clipAssets.map((clip): PaletteNode => {
      const data = timelineCreateClipNodeData(asset, clip);
      return {
        id: `${TIMELINE_CREATE_CLIP_NODE_ID}:${asset.guid}:${clip.documentGuid}`,
        nodeType: TIMELINE_CREATE_CLIP_NODE_ID,
        title: timelineCreateClipNodeTitle(data),
        description: `A new instance of ${clip.name} on ${asset.name}'s Timeline, with each connected proxy bound Relative.`,
        category: create.category,
        pins: create.pins(data),
        pure: create.pure,
        latent: create.latent,
        defaultData: data,
      };
    }) : []),
  ]);
}

/**
 * Bind, Unbind and Get rows for each proxy of a clip asset, on its class
 * (`Bind Door Proxy`): Bind Actor to Timeline Proxy for an Actor proxy, Bind
 * Component to Timeline Proxy for a Component proxy.
 */
function timelineProxyPaletteNodes(nodeRegistry: NodeRegistry, clip: TimelineScriptClipAsset): PaletteNode[] {
  return clip.proxies.flatMap((proxy) => {
    const bind = proxy.represents === "actor" ? TIMELINE_PROXY_BIND_ACTOR_NODE_ID : TIMELINE_PROXY_BIND_COMPONENT_NODE_ID;
    return [bind, TIMELINE_PROXY_UNBIND_NODE_ID, TIMELINE_PROXY_GET_NODE_ID].flatMap((nodeType): PaletteNode[] => {
      const def = nodeRegistry.get(nodeType);
      if (!def) return [];
      const data = timelineProxyNodeData(clip, proxy);
      return [{
        id: `${nodeType}:${clip.documentGuid}:${proxy.id}`,
        nodeType,
        title: timelineProxyNodeTitle(nodeType, data),
        description: `${def.description ?? ""} Proxy: ${proxy.name} of ${clip.name}.`.trim(),
        category: def.category,
        pins: def.pins(data),
        pure: def.pure,
        latent: def.latent,
        defaultData: data,
      }];
    });
  });
}

type DispatcherRow = {
  classId: string;
  /** A Class's dispatcher: its member id, which its nodes store. Engine-owned ones have none. */
  memberId?: string;
  name: string;
  pins: GraphClassMemberPin[];
  implicitSelf: boolean;
  /** Engine-declared (a Timeline Clip's) or external (an extension class's): only the engine or game code fires it, so there is no Call row. */
  engine?: boolean;
  /** A default actor's forwarded component event (`forwardComponentClassId`). */
  forwarded?: boolean;
};

/** Event Dispatchers the host can reach: its own and inherited ones on Self, other Classes' on a Target. */
function dispatcherRows(options?: ScriptPaletteOptions): DispatcherRow[] {
  const localClassId = options?.classId ?? "Object";
  const rows: DispatcherRow[] = [];
  const seen = new Set<string>();
  const push = (classId: string, graph: SerializedGraph | undefined, implicitSelf: boolean) => {
    for (const member of graph?.members ?? []) {
      if (member.kind !== "dispatcher") continue;
      // A child cannot redeclare a dispatcher, so the nearest one names it.
      const key = implicitSelf ? `self:${member.name}` : `${classId}:${member.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Game code fires an extension class's events, so graphs Bind to them but never Call them.
      rows.push({ classId, memberId: member.id, name: member.name, pins: member.pins ?? [], implicitSelf, ...(member.external ? { engine: true } : {}) });
    }
  };
  push(localClassId, options?.graph, true);
  for (const [classId, graph] of Object.entries(options?.otherClassGraphs ?? {})) {
    if (classId === localClassId) continue;
    if (!otherClassAllowedOnHost(classId, options)) continue;
    push(classId, graph, callImplicitSelf(classId, options));
  }
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    if (!engineDispatchersReachable(api.classId, options)) continue;
    for (const dispatcher of api.dispatchers ?? []) {
      // A Class extending a default actor binds its forwarded component events on Self.
      const implicitSelf = api.forwardComponentClassId !== undefined && callImplicitSelf(api.classId, options);
      rows.push({ classId: api.classId, name: dispatcher.name, pins: dispatcher.pins.map((pin) => ({ ...pin })), implicitSelf, engine: true,
        ...(api.forwardComponentClassId ? { forwarded: true } : {}) });
    }
  }
  // Clips a script reaches: one dispatcher per Custom Event Track, on the clip's own class. The
  // owner's clips come first; a Timeline Asset's clips are reached through its Timeline.
  const clipClasses = new Set<string>();
  const clips = [...(options?.ownedTimelineClips ?? []), ...(options?.timelineAssets ?? []).flatMap((asset) => [...asset.clips, ...asset.clipAssets])];
  for (const clip of clips) {
    if (!clip.classId || clipClasses.has(clip.classId)) continue;
    clipClasses.add(clip.classId);
    for (const dispatcher of clip.dispatchers ?? []) {
      rows.push({ classId: clip.classId, name: dispatcher.name, pins: dispatcher.pins.map((pin) => ({ ...pin })), implicitSelf: false, engine: true });
    }
  }
  // Each Timeline re-fires its clips' events as `<Event> (<Clip>)`.
  for (const asset of options?.timelineAssets ?? []) {
    for (const dispatcher of timelineRefiredDispatchers(asset)) {
      rows.push({ classId: asset.classId, name: dispatcher.name, pins: dispatcher.pins, implicitSelf: false, engine: true });
    }
  }
  return rows;
}

/**
 * Whether the host can hold an object of an engine class that declares
 * dispatchers, so its Bind rows belong in Add Node. A Timeline Clip comes from
 * a SceneScript's or SceneLayerScript's Get <Name> Timeline Clip, or from a
 * Timeline Asset that holds one.
 */
function engineDispatchersReachable(classId: string, options?: ScriptPaletteOptions): boolean {
  if (!otherClassAllowedOnHost(classId, options)) return false;
  if (classId === "TimelineClip") {
    return (options?.ownedTimelineClips?.length ?? 0) > 0 || (options?.timelineAssets ?? []).some((asset) => asset.clips.length > 0);
  }
  return true;
}

const DISPATCHER_ACTIONS: readonly DispatcherNodeAction[] = ["call", "bind", "unbind", "unbindAll"];

/**
 * One Call, Bind, Unbind and Unbind All row per Event Dispatcher, plus
 * Unreal's Assign (a Bind node with a matching custom event wired to it). In
 * the Event Graph, rows that only make sense from a dragged delegate pin offer
 * a matching custom event or Create Event for it.
 */
export function dispatcherPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  // A default actor's forwarded events on another actor come from `defaultActorDispatcherPaletteNodes`.
  return dispatcherRowPaletteNodes(nodeRegistry, dispatcherRows(options).filter((row) => !row.forwarded || row.implicitSelf), options);
}

/**
 * Bind, Unbind, Unbind All and Assign for each default actor class's forwarded component events on another actor
 * (a 2D Button Actor's On Click): out of context, so they list only from a pin dragged into their Target, typed as
 * that actor class, and with Context Sensitive off; never in a plain Add Node list. A Class extending the actor
 * class gets them on Self from `dispatcherPaletteNodes`.
 */
export function defaultActorDispatcherPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  return dispatcherRowPaletteNodes(nodeRegistry, dispatcherRows(options).filter((row) => row.forwarded && !row.implicitSelf), options);
}

function dispatcherRowPaletteNodes(
  nodeRegistry: NodeRegistry,
  rows: readonly DispatcherRow[],
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const bindDef = nodeRegistry.get(DISPATCHER_NODE_TYPE_IDS.bind);
  const eventDef = nodeRegistry.get("flow.event.custom");
  const createDef = nodeRegistry.get(CREATE_EVENT_NODE_TYPE_ID);
  if (!bindDef || !eventDef || !createDef) return [];
  const inEventGraph = !options?.activeFunctionId;
  const graph = options?.graph ?? { nodes: [], edges: [] };
  const nodes: PaletteNode[] = [];
  for (const row of rows) {
    const member = { ...(row.memberId ? { id: row.memberId } : {}), name: row.name, pins: row.pins };
    const spawn = { classId: row.classId, implicitSelf: row.implicitSelf };
    // A default actor's forwarded event on another actor: listed from a pin dragged into its Target, or on Self in a
    // Class extending that actor, never in the plain list, as its wrapper functions and variables (`defaultActorMemberOutOfContext`).
    const forwardedElsewhere = row.forwarded === true && !row.implicitSelf;
    for (const action of DISPATCHER_ACTIONS) {
      if (row.engine && action === "call") continue;
      const type = DISPATCHER_NODE_TYPE_IDS[action];
      const def = nodeRegistry.get(type);
      if (!def) continue;
      const defaultData = dispatcherNodeData(member, action, spawn);
      nodes.push({
        id: `${type}:${row.classId}:${row.name}`,
        nodeType: type,
        title: String(defaultData.title),
        description: def.description,
        category: def.category,
        pins: def.pins(defaultData),
        defaultData,
        memberOfClassId: row.classId,
        ...(forwardedElsewhere ? { outOfContext: true } : {}),
      });
    }
    // A custom event, so Assign too, belongs to the event graph; a function binds with Create Event.
    let eventNode: PaletteNode | null = null;
    if (inEventGraph) {
      const eventName = freeDispatcherEventName(graph, row.name);
      const eventData = dispatcherEventNodeData(member, eventName);
      eventNode = {
        id: "flow.event.custom",
        title: String(eventData.title),
        category: eventDef.category,
        pins: eventDef.pins(eventData),
        pure: eventDef.pure,
        defaultData: eventData,
      };
      const bindData = dispatcherNodeData(member, "bind", spawn);
      nodes.push({
        id: `${DISPATCHER_NODE_TYPE_IDS.bind}:assign:${row.classId}:${row.name}`,
        nodeType: DISPATCHER_NODE_TYPE_IDS.bind,
        title: `Assign ${row.name}`,
        description: `Adds Bind Event to ${row.name} and a custom event with its inputs, wired together.`,
        category: bindDef.category,
        pins: bindDef.pins(bindData),
        defaultData: bindData,
        memberOfClassId: row.classId,
        ...(forwardedElsewhere ? { outOfContext: true } : {}),
        bundle: {
          nodes: [{ key: "event", node: eventNode, offset: { x: -40, y: 200 } }],
          edges: [{ source: "event", sourceHandle: OUTPUT_DELEGATE_PIN_ID, target: "main", targetHandle: "event" }],
        },
      });
    }
    // From a dragged delegate pin only: a matching custom event, or Create Event for one.
    // The row names the action; the event it adds is named after the dispatcher. A default actor's forwarded event
    // gets none on another actor, nor on Self when it passes nothing: these rows (one per default actor class and
    // event) would fill every delegate drag of a matching signature, and a custom event without outputs fits every
    // delegate input; Assign and the plain custom event cover them.
    if (forwardedElsewhere || (row.forwarded && row.pins.length === 0)) continue;
    if (eventNode) nodes.push({
      ...eventNode,
      id: `flow.event.custom:for:${row.classId}:${row.name}`,
      nodeType: "flow.event.custom",
      title: `Add Custom Event for ${row.name}`,
      nodeTitle: eventNode.title,
      outOfContext: true,
      dragConnectPinIds: [OUTPUT_DELEGATE_PIN_ID],
    });
    const createData = { ...createEventNodeData(row.pins), implicitSelf: true };
    nodes.push({
      id: `${CREATE_EVENT_NODE_TYPE_ID}:for:${row.classId}:${row.name}`,
      nodeType: CREATE_EVENT_NODE_TYPE_ID,
      title: `Create Event for ${row.name}`,
      category: createDef.category,
      pins: createDef.pins(createData),
      pure: true,
      defaultData: createData,
      outOfContext: true,
      dragConnectPinIds: ["event"],
    });
  }
  return nodes;
}
