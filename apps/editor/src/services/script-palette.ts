/**
 * The script palette's entry point: catalog rows filtered for the host, the
 * injector cache and the rows built from project type schemas.
 * `graph-validation.ts` re-exports the public names.
 */
import { isEditorGraphHost, type SerializedGraph } from "@haptic/core";
import { engineParentOf, formatEventTitle, walkAncestry } from "@haptic/editor-kit";
import { isInjectedScriptNode, isOwnedGetNode, isPureAnimGraphHost, offersActorNodesFromActorsOnly } from "../lib/class-event-catalog";
import {
  ANIM_NOTIFY_EVENT_TYPE,
  EXTENSION_NODE_TYPE_PREFIX,
  INPUT_EVENT,
  REROUTE_NODE_TYPE,
  drawsAsLatent,
  eventNameForEntry,
  isEventEntryNodeType,
  type NodeDefinition,
  type NodeRegistry,
  enumTypedNodeTitle,
  enumMemberId,
  structTypedNodeTitle,
} from "@haptic/scripting";
import { animEventNodeTitle } from "../lib/anim-graph-events";
import { globalEventNodePins } from "../lib/global-event-catalog";
import { ANIM_POSE_USE_CACHED_TYPE, cachedPoseNodeTitle } from "@haptic/anim-graph";
import {
  CUSTOM_EASING_CURVE_CLASS_ID,
  RICH_TEXT_2D_APPEAR_MODE_CLASS_ID,
  RICH_TEXT_2D_DECORATOR_CLASS_ID,
  RICH_TEXT_2D_LETTER_CLASS_ID,
  RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  sceneAssetClassId,
} from "@haptic/object-model";
import { GLOBAL_EVENT_NODE_TYPE_IDS, globalEventNodeTitle, isGlobalEventNodeType } from "@haptic/scripting-nodes";
import type { PaletteNode, SerializedPin } from "@haptic/graph-ui";
import { classLineageIncludesAny, isScriptCatalogNodeAllowed, nativeEventStubs } from "../lib/class-members";
import { newCustomEventName } from "../lib/custom-event-names";
import { extensionNodesFingerprint } from "./extension-nodes";
import { DATA_GRAPH_NODES, dataGraphMetadata, dataGraphNodeTitle } from "../lib/data-graph";
import { inputAssetLabels } from "../lib/input-asset-catalog";
import { saveFieldNodeProperties, saveFieldNodeTitle } from "../lib/save-game-field-nodes";
import { customEventRows, knownClassIdSet } from "./graph-class-symbols";
import { defaultNodeRegistry } from "./graph-hydration";
import { withSelfClassPins } from "./graph-node-refresh";
import {
  callCustomEventPaletteNodes,
  callFunctionPaletteNodes,
  callImplicitSelf,
  callInterfacePaletteNodes,
  callParentFunctionPaletteNodes,
  castPaletteNodes,
  defaultActorDispatcherPaletteNodes,
  dispatcherPaletteNodes,
  functionRows,
  otherClassAllowedOnHost,
  subsystemGetPaletteNodes,
  ownedGetPaletteNodes,
  timelineClipPaletteNodes,
  variableAccessPaletteNodes,
  type ScriptPaletteOptions,
} from "./script-palette-members";

function structPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const makeDef = nodeRegistry.get("struct.make");
  const breakDef = nodeRegistry.get("struct.break");
  const setDef = nodeRegistry.get("struct.setMembers");
  if (!makeDef || !breakDef || !setDef) return [];
  const rows: PaletteNode[] = [];
  for (const structure of [...(options?.structures ?? []), ...(options?.dataDefinitions ?? [])]) {
    const isDefinition = options?.dataDefinitions?.some((entry) => entry.guid === structure.guid);
    const name = `${structure.name}${isDefinition ? " Data" : ""}`;
    const defaultData: Record<string, unknown> = {
      structGuid: structure.guid,
      fields: structure.fields,
      ...(isDefinition ? { dataDefinition: true } : {}),
    };
    rows.push({
      id: `struct.make:${structure.guid}`,
      nodeType: "struct.make",
      title: `Make ${name}`,
      category: isDefinition ? "data" : makeDef.category,
      pins: makeDef.pins(defaultData),
      pure: makeDef.pure,
      latent: makeDef.latent,
      defaultData: { ...defaultData, title: `Make ${name}` },
    });
    rows.push({
      id: `struct.break:${structure.guid}`,
      nodeType: "struct.break",
      title: `Break ${name}`,
      category: isDefinition ? "data" : breakDef.category,
      pins: breakDef.pins(defaultData),
      pure: breakDef.pure,
      latent: breakDef.latent,
      defaultData: { ...defaultData, title: `Break ${name}` },
    });
    const setTitle = structTypedNodeTitle("struct.setMembers", name);
    rows.push({
      id: `struct.setMembers:${structure.guid}`,
      nodeType: "struct.setMembers",
      title: setTitle,
      category: isDefinition ? "data" : setDef.category,
      pins: setDef.pins(defaultData),
      pure: setDef.pure,
      latent: setDef.latent,
      defaultData: { ...defaultData, title: setTitle },
    });
  }
  return rows;
}

function saveGamePaletteNodes(nodeRegistry: NodeRegistry, options?: ScriptPaletteOptions): PaletteNode[] {
  if (isEditorGraphHost(options ?? {}) || isPureAnimGraphHost(options?.animationGraphHost)) return [];
  return (options?.saveGameDefinition?.fields ?? []).flatMap((field) =>
    ["getField", "setField", "migrationGetField", "migrationSetField"].map((operation): PaletteNode => {
      const def = nodeRegistry.get(`saveGame.${operation}`)!;
      const write = operation === "setField" || operation === "migrationSetField";
      const title = saveFieldNodeTitle(def.id, field.name);
      const defaultData = { ...saveFieldNodeProperties(field), title,
        ...(write ? { "default:value": field.defaultValue } : {}) };
      return { id: `${def.id}:${field.id}`, nodeType: def.id, title, category: "save-game", description: def.description,
        pins: def.pins(defaultData), pure: def.pure, latent: def.latent, defaultData };
    }));
}

function dataPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const rows: PaletteNode[] = [];
  for (const typeId of Object.keys(DATA_GRAPH_NODES) as Array<keyof typeof DATA_GRAPH_NODES>) {
    const def = nodeRegistry.get(typeId);
    const metadata = dataGraphMetadata(typeId);
    // Unknown reads take their Definition on a pin, so Add Node lists each once, untyped.
    if (!def || metadata?.schema === false || metadata?.definitionPin || (def.editorOnly && !isEditorGraphHost(options ?? {}))) continue;
    for (const structure of options?.dataDefinitions ?? []) {
      const title = dataGraphNodeTitle(typeId, structure.name);
      const defaultData = { definitionGuid: structure.guid, title };
      rows.push({
        id: `${typeId}:${structure.guid}`,
        nodeType: typeId,
        title,
        description: def.description,
        category: def.category,
        searchAliases: def.searchAliases,
        pins: def.pins(defaultData),
        pure: def.pure,
        latent: def.latent,
        editorOnly: def.editorOnly,
        defaultData,
      });
    }
  }
  return rows;
}

function enumPaletteNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const makeDef = nodeRegistry.get("enum.make");
  const equalDef = nodeRegistry.get("enum.equals");
  const notEqualDef = nodeRegistry.get("enum.notEquals");
  const toStringDef = nodeRegistry.get("enum.toString");
  const switchDef = nodeRegistry.get("enum.switch");
  const selectDef = nodeRegistry.get("enum.select");
  if (
    !makeDef ||
    !equalDef ||
    !notEqualDef ||
    !toStringDef ||
    !switchDef ||
    !selectDef
  ) {
    return [];
  }
  const rows: PaletteNode[] = [];
  for (const entry of options?.enums ?? []) {
    const defaultData: Record<string, unknown> = {
      enumGuid: entry.guid,
      members: entry.members,
    };
    const makeData = { ...defaultData, "default:value": entry.members[0] ? enumMemberId(entry.members[0]) : "" };
    rows.push({
      id: `enum.make:${entry.guid}`,
      nodeType: "enum.make",
      title: `Make ${entry.name}`,
      category: makeDef.category,
      pins: makeDef.pins(makeData),
      pure: makeDef.pure,
      latent: makeDef.latent,
      defaultData: { ...makeData, title: `Make ${entry.name}` },
    });
    rows.push({
      id: `enum.equals:${entry.guid}`,
      nodeType: "enum.equals",
      title: `Equal ${entry.name}`,
      category: equalDef.category,
      searchAliases: equalDef.searchAliases,
      pins: equalDef.pins(defaultData),
      pure: equalDef.pure,
      latent: equalDef.latent,
      defaultData: { ...defaultData, title: `Equal ${entry.name}` },
    });
    rows.push({
      id: `enum.notEquals:${entry.guid}`,
      nodeType: "enum.notEquals",
      title: `Not Equal ${entry.name}`,
      category: notEqualDef.category,
      searchAliases: notEqualDef.searchAliases,
      pins: notEqualDef.pins(defaultData),
      pure: notEqualDef.pure,
      latent: notEqualDef.latent,
      defaultData: { ...defaultData, title: `Not Equal ${entry.name}` },
    });
    rows.push({
      id: `enum.toString:${entry.guid}`,
      nodeType: "enum.toString",
      title: `${entry.name} to String`,
      category: toStringDef.category,
      pins: toStringDef.pins(defaultData),
      pure: toStringDef.pure,
      latent: toStringDef.latent,
      defaultData: { ...defaultData, title: `${entry.name} to String` },
    });
    rows.push({
      id: `enum.switch:${entry.guid}`,
      nodeType: "enum.switch",
      title: `Switch on ${entry.name}`,
      category: switchDef.category,
      pins: switchDef.pins(defaultData),
      pure: switchDef.pure,
      latent: switchDef.latent,
      defaultData: { ...defaultData, title: `Switch on ${entry.name}` },
    });
    const selectData: Record<string, unknown> = {
      enumGuid: entry.guid,
      members: entry.members,
      "default:index": entry.members[0] ? enumMemberId(entry.members[0]) : "",
    };
    rows.push({
      id: `enum.select:${entry.guid}`,
      nodeType: "enum.select",
      title: `Select ${entry.name}`,
      category: selectDef.category,
      pins: selectDef.pins(selectData),
      pure: selectDef.pure,
      latent: selectDef.latent,
      defaultData: { ...selectData, title: `Select ${entry.name}` },
    });
    for (const typeId of ENUM_CONVERSION_NODE_IDS) {
      const def = nodeRegistry.get(typeId);
      if (!def) continue;
      const title = enumTypedNodeTitle(typeId, entry.name);
      const data = { enumGuid: entry.guid, members: entry.members };
      rows.push({
        id: `${typeId}:${entry.guid}`,
        nodeType: typeId,
        title,
        category: def.category,
        pins: def.pins(data),
        pure: def.pure,
        latent: def.latent,
        defaultData: { ...data, title },
      });
    }
  }
  return rows;
}

/** Enum-typed nodes whose only setting is the Enum: To Int, Int to, String to, Get Count and For Each. */
const ENUM_CONVERSION_NODE_IDS = ["enum.toInt", "enum.fromInt", "enum.fromString", "enum.count", "enum.forEach"] as const;

export type ScriptPaletteBuildOptions = {
  /** Default true. False returns host-legal catalog rows only (no injectors). */
  injectors?: boolean;
  cache?: ScriptPaletteCache;
};

/** Session-lifetime injector cache keyed by class-set / FL / member identity. */
export class ScriptPaletteCache {
  injectors = 0;
  private key: string | null = null;
  private rows: PaletteNode[] | null = null;

  getOrBuild(key: string, build: () => PaletteNode[]): PaletteNode[] {
    if (this.key === key && this.rows) return this.rows;
    this.injectors += 1;
    this.rows = build();
    this.key = key;
    return this.rows;
  }

  clear(): void {
    this.key = null;
    this.rows = null;
    this.injectors = 0;
  }
}

function graphPaletteMemberFingerprint(graph?: SerializedGraph): unknown {
  return {
    members: graph?.members ?? [],
    components: graph?.components ?? [],
    events: customEventRows(graph),
    functions: functionRows(graph),
    functionGraphs: Object.fromEntries(
      Object.entries(graph?.functionGraphs ?? {}).map(([id, slice]) => [
        id,
        slice.nodes.map((node) => ({
          type:
            typeof node.data.__nodeType === "string"
              ? node.data.__nodeType
              : node.type,
          async: node.data.async === true,
          functionName: node.data.functionName,
          classId: node.data.classId,
        })),
      ]),
    ),
  };
}

/** Identity for Cast/FL injectors — not graph pin or position data. */
export function scriptPaletteInjectorKey(
  options?: ScriptPaletteOptions,
): string {
  const parentOf =
    options?.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  const seed = [
    options?.classId,
    typeof options?.parentClass === "string" ? options.parentClass : null,
    ...Object.keys(options?.otherClassGraphs ?? {}),
    ...(options?.functionLibraries ?? []).map((lib) => lib.classId),
    ...(options?.sceneDocuments ?? []).map((scene) => sceneAssetClassId(scene.guid)),
  ].filter((id): id is string => Boolean(id));
  const classIds = [...knownClassIdSet(parentOf, seed)].sort((a, b) =>
    a.localeCompare(b),
  );
  const other = Object.entries(options?.otherClassGraphs ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, graph]) => [id, graphPaletteMemberFingerprint(graph)]);
  return JSON.stringify({
    extensionNodes: extensionNodesFingerprint(),
    parentClass: options?.parentClass ?? null,
    classId: options?.classId ?? null,
    assetType: options?.assetType ?? null,
    animationGraphHost: options?.animationGraphHost ?? null,
    animPose: options?.animPose ?? null,
    animEvents: options?.animEvents ?? [],
    activeFunctionId: options?.activeFunctionId ?? null,
    classes: classIds.map((id) => [id, parentOf(id) ?? null]),
    graph: graphPaletteMemberFingerprint(options?.graph),
    other,
    functionLibraries: options?.functionLibraries ?? [],
    scriptInterfaces: options?.scriptInterfaces ?? [],
    globalEvents: options?.globalEvents ?? [],
    subsystemClasses: options?.subsystemClasses ?? [],
    ownedActors: options?.ownedActors ?? [],
    ownedTimelineClips: options?.ownedTimelineClips ?? [],
    timelineAssets: options?.timelineAssets ?? [],
    structures: options?.structures ?? [],
    dataDefinitions: options?.dataDefinitions ?? [],
    saveGameDefinition: options?.saveGameDefinition,
    enums: options?.enums ?? [],
    inputAssets: options?.inputAssets ?? [],
    scenes: (options?.sceneDocuments ?? []).map((scene) => [
      scene.guid,
      scene.name,
      scene.actors.map((actor) => [
        actor.name,
        actor.components.map((component) => [component.id, component.classId]),
      ]),
    ]),
  });
}

/** Add Node's row for `flow.event.custom`, which names the action instead of the node. */
export const NEW_CUSTOM_EVENT_PALETTE_TITLE = "Create New Custom Event…";

/**
 * The Create New Custom Event… row with a free `NewEvent` name for `graph`.
 * The Class graph host renames the row again against the live graph as it is
 * placed, since the palette is not rebuilt for every node added.
 */
export function newCustomEventPaletteNode(
  row: PaletteNode,
  graph: SerializedGraph | null | undefined,
): PaletteNode {
  const name = newCustomEventName(graph);
  return {
    ...row,
    title: NEW_CUSTOM_EVENT_PALETTE_TITLE,
    nodeTitle: formatEventTitle(name),
    defaultData: { ...row.defaultData, name },
  };
}

const reroutePaletteRows = new WeakMap<NodeDefinition, PaletteNode>();

function reroutePaletteRow(def: NodeDefinition): PaletteNode {
  let row = reroutePaletteRows.get(def);
  if (!row) {
    row = {
      id: def.id,
      title: def.title,
      description: def.description,
      category: def.category,
      searchAliases: def.searchAliases,
      pins: def.pins({}),
      pure: def.pure,
      defaultData: { __reroute: true },
    };
    reroutePaletteRows.set(def, row);
  }
  return row;
}

/**
 * The Reroute knot's Add Node row, the one `GraphEditor.reroute` inserts on a double-clicked wire.
 * One object per catalog definition, so hosts can pass it without memoizing.
 */
export function scriptReroutePaletteNode(nodeRegistry: NodeRegistry = defaultNodeRegistry()): PaletteNode | undefined {
  const def = nodeRegistry.get(REROUTE_NODE_TYPE);
  return def ? reroutePaletteRow(def) : undefined;
}

/** The Add Node row of an ordinary catalog node, the node the palette adds for it. */
function catalogPaletteRow(def: NodeDefinition): PaletteNode {
  if (def.id === REROUTE_NODE_TYPE) return reroutePaletteRow(def);
  const defaultData: Record<string, unknown> = {};
  if (def.id === "debug.log") {
    defaultData.message = "";
    defaultData.severity = "log";
    defaultData.category = "Script";
  }
  if (def.id === "string.format") {
    defaultData["default:format"] = "{input}";
  }
  const pins = def.pins(defaultData);
  if (def.editorOnly) defaultData.__editorOnly = true;
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    category: def.category,
    searchAliases: def.searchAliases,
    pins,
    pure: def.pure,
    latent: drawsAsLatent(def),
    editorOnly: def.editorOnly,
    defaultData:
      Object.keys(defaultData).length > 0 ? defaultData : undefined,
  };
}

/**
 * The Add Node row of one catalog node, as the palette builds it, or undefined for an unknown type. A new row
 * each call: hosts that need a stable object keep their own.
 */
export function scriptCatalogPaletteNode(
  typeId: string,
  nodeRegistry: NodeRegistry = defaultNodeRegistry(),
): PaletteNode | undefined {
  const def = nodeRegistry.get(typeId);
  return def ? catalogPaletteRow(def) : undefined;
}

/**
 * Node families that act on a running game: its input, view, Scenes, Scene Layers, materials and loaded assets. An
 * editor tool's script host has none of these, so there they would read defaults and change nothing.
 */
const GAME_NODE_PREFIXES = [
  "assets.", "camera.", "globalParameters.", "input.", "light.", "material.", "render-target.", "render.recapture",
  "scene-layer.", "scene.", "sceneStreaming.", "sprite.", "tilemap.",
] as const;

/** Whether the palette of the host's graph lists a catalog node. */
function catalogNodeListed(def: NodeDefinition, options?: ScriptPaletteOptions): boolean {
  if (def.internal) return false;
  if ((def.id.startsWith("saveGame.") || def.id === "flow.event.gameLoaded" || def.id === "flow.event.saveMigration") && isEditorGraphHost(options ?? {})) return false;
  // Events, custom ones included, belong in the Event Graph; a function runs from its own entry node.
  if (options?.activeFunctionId && isEventEntryNodeType(def.id)) return false;
  if (isEditorGraphHost(options ?? {}) && GAME_NODE_PREFIXES.some((prefix) => def.id.startsWith(prefix))) return false;
  // Input events run in the tick that has the input, so only in graphs whose object ticks.
  if (eventNameForEntry({ typeId: def.id, properties: {} }) === INPUT_EVENT &&
    (options?.animationGraphHost || !nativeEventStubs(options).some((node) => node.eventType === "flow.event.tick"))) return false;
  if (def.editorOnly && !isEditorGraphHost(options ?? {})) {
    return false;
  }
  // Extension nodes call a game library, which editor graphs and Animation Graphs never load.
  if (def.id.startsWith(EXTENSION_NODE_TYPE_PREFIX) && (isEditorGraphHost(options ?? {}) || options?.animationGraphHost)) {
    return false;
  }
  if (def.hosts?.length && !classLineageIncludesAny(def.hosts, options)) {
    return false;
  }
  if (isPureAnimGraphHost(options?.animationGraphHost) && def.pure !== true) {
    return false;
  }
  return isScriptCatalogNodeAllowed(def.id, options);
}

/**
 * Whether the host's graph takes a node copied in another one: a type its palette lists, also by member (a Get of a
 * variable, a Call). Whether this Class has that member, or the component of an event, is for Compiler Results to say.
 */
export function scriptGraphTakesNode(
  typeId: string,
  data: Record<string, unknown>,
  options: ScriptPaletteOptions,
  nodeRegistry: NodeRegistry = defaultNodeRegistry(),
): boolean {
  const def = nodeRegistry.get(typeId);
  if (!def || def.internal) return true;
  if (typeId === ANIM_NOTIFY_EVENT_TYPE) return options.animationGraphHost === "object";
  if (typeId === ANIM_POSE_USE_CACHED_TYPE) return options.animationGraphHost === "pose";
  if (!isInjectedScriptNode(typeId)) return catalogNodeListed(def, options);
  if (isOwnedGetNode(typeId)) return options.ownedActors !== undefined;
  if (isGlobalEventNodeType(typeId)) return !isEditorGraphHost(options);
  return typeof data.classId !== "string" || otherClassAllowedOnHost(data.classId, options);
}

function scriptPaletteCatalogNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const rows = nodeRegistry
    .list()
    .filter((def) => catalogNodeListed(def, options))
    .map(catalogPaletteRow)
    .map((row) => row.id === "actor.getSelf" ? { ...row, pins: withSelfClassPins(row.id, row.pins ?? [], options) } : row);
  // Wherever custom events can go, Create New Custom Event… leads the rows it
  // ties with: first in its category, in a search tier and among pin suggestions.
  const index = rows.findIndex((row) => row.id === "flow.event.custom");
  if (index < 0) return rows;
  const created = newCustomEventPaletteNode(rows[index]!, options?.graph);
  return [created, ...rows.slice(0, index), ...rows.slice(index + 1)];
}

/** The Animation Object's Event <Name> rows, one per Animation Event its graph can fire. */
function animEventPaletteNodes(nodeRegistry: NodeRegistry, options?: ScriptPaletteOptions): PaletteNode[] {
  if (options?.animationGraphHost !== "object" || options.activeFunctionId) return [];
  const def = nodeRegistry.get(ANIM_NOTIFY_EVENT_TYPE);
  if (!def) return [];
  return (options.animEvents ?? []).map((event) => {
    const title = animEventNodeTitle(event.name);
    const defaultData = { eventName: event.name, window: event.window, title };
    return { id: `${ANIM_NOTIFY_EVENT_TYPE}:${event.name}`, nodeType: ANIM_NOTIFY_EVENT_TYPE, title, category: def.category, pins: def.pins(defaultData), defaultData };
  });
}

/** A state graph's Use Cached Pose <Name> rows, one per cached pose its Animation Graph saves. */
function cachedPoseUsePaletteNodes(nodeRegistry: NodeRegistry, options?: ScriptPaletteOptions): PaletteNode[] {
  if (options?.animationGraphHost !== "pose" || options.animPose?.dimension !== "3d") return [];
  const def = nodeRegistry.get(ANIM_POSE_USE_CACHED_TYPE);
  if (!def) return [];
  return (options.animPose.cachedPoses ?? []).map((name) => {
    const title = cachedPoseNodeTitle(ANIM_POSE_USE_CACHED_TYPE, name);
    const defaultData = { name, title };
    return { id: `${ANIM_POSE_USE_CACHED_TYPE}:${name}`, nodeType: ANIM_POSE_USE_CACHED_TYPE, title, category: def.category, pins: def.pins(defaultData), defaultData, pure: true };
  });
}

/**
 * Classes whose graphs never run as a live receiver: they have no instance between calls (Function Library, Debug
 * Command, Rich Text and easing bases, which run on bare instances), or run only while the tree evaluates them
 * (Behaviour Tree Decorators, Services and Composites). They may call a Global Event but not receive one.
 */
const GLOBAL_EVENT_NON_RECEIVER_BASES = [
  "FunctionLibrary",
  "DebugCommand",
  "BTDecorator",
  "BTService",
  "BTComposite",
  RICH_TEXT_2D_LETTER_CLASS_ID,
  RICH_TEXT_2D_APPEAR_MODE_CLASS_ID,
  RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  RICH_TEXT_2D_DECORATOR_CLASS_ID,
  CUSTOM_EASING_CURVE_CLASS_ID,
] as const;

/** Whether this graph may hold a Global Event's event node: an event graph whose object lives while the game runs. */
export function graphReceivesGlobalEvents(options?: ScriptPaletteOptions): boolean {
  if (options?.activeFunctionId) return false;
  if (options?.animationGraphHost && options.animationGraphHost !== "object") return false;
  return !classLineageIncludesAny(GLOBAL_EVENT_NON_RECEIVER_BASES, options);
}

/**
 * Call Global <Name> and Add Global <Name> per Global Event. The call goes wherever exec nodes do; the event only
 * where `graphReceivesGlobalEvents`. Editor-only graphs (Editor Utility Objects, Editor Function Libraries) get
 * neither: no game runs there to deliver one.
 */
function globalEventPaletteNodes(nodeRegistry: NodeRegistry, options?: ScriptPaletteOptions): PaletteNode[] {
  if (isEditorGraphHost(options ?? {}) || isPureAnimGraphHost(options?.animationGraphHost)) return [];
  const callDef = nodeRegistry.get(GLOBAL_EVENT_NODE_TYPE_IDS.call);
  const eventDef = nodeRegistry.get(GLOBAL_EVENT_NODE_TYPE_IDS.event);
  if (!callDef || !eventDef) return [];
  const receives = graphReceivesGlobalEvents(options);
  return (options?.globalEvents ?? []).flatMap((entry) => {
    const pins = globalEventNodePins(entry.fields);
    const callTitle = globalEventNodeTitle("call", entry.name);
    const eventTitle = globalEventNodeTitle("event", entry.name);
    const base = { globalEventGuid: entry.guid, globalEventName: entry.name, pins };
    const rows: PaletteNode[] = [{
      id: `${callDef.id}:${entry.guid}`,
      nodeType: callDef.id,
      title: callTitle,
      description: callDef.description,
      category: callDef.category,
      searchAliases: ["global event", entry.name],
      pins: callDef.pins(base),
      defaultData: { ...base, title: callTitle },
    }];
    if (receives) {
      rows.push({
        id: `${eventDef.id}:${entry.guid}`,
        nodeType: eventDef.id,
        title: `Add Global ${entry.name}`,
        nodeTitle: eventTitle,
        description: eventDef.description,
        category: eventDef.category,
        searchAliases: ["global event", entry.name],
        pins: eventDef.pins(base),
        defaultData: { ...base, title: eventTitle },
      });
    }
    return rows;
  });
}

function inputEventPaletteNodes(nodeRegistry: NodeRegistry, options?: ScriptPaletteOptions): PaletteNode[] {
  if (options?.activeFunctionId || options?.animationGraphHost || !nativeEventStubs(options).some((node) => node.eventType === "flow.event.tick")) return [];
  const assets = options?.inputAssets ?? [];
  // Same-named Inputs' rows show their folder; each adds the plain `Event <Name>` node.
  const rowTitles = inputAssetLabels(assets.map((asset) => ({ label: `Event ${asset.name}`, path: asset.path })));
  return assets.flatMap((asset, index) => {
    const nodeType = asset.type === "InputAction" ? "input.actionEvent" : "input.axisEvent";
    const def = nodeRegistry.get(nodeType);
    if (!def) return [];
    const title = `Event ${asset.name}`;
    const rowTitle = rowTitles[index]!;
    const defaultData = { "default:binding": { Input: { Name: asset.name, Asset: asset.guid } }, valueType: asset.valueType, title };
    return [{
      id: `${nodeType}:${asset.guid}`, nodeType, title: rowTitle, ...(rowTitle === title ? {} : { nodeTitle: title }),
      category: def.category, pins: def.pins(defaultData), defaultData,
    }];
  });
}

/**
 * Rows that need a Target on another object (other-class Get/Set/Call, engine
 * component APIs, scene-placed components) are not reachable from the host
 * graph on their own, so Add Node hides them while Context Sensitive is on
 * and no pin is being dragged. Rows owned by the host's own ancestry stay in
 * context: `self` is such an object even when the row keeps a Target pin.
 */
function markOutOfContext(
  nodes: PaletteNode[],
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  const components = hostComponentAncestry(options);
  return nodes.map((node) => {
    if (node.defaultData?.implicitSelf !== false) return node;
    const owner = node.defaultData.classId;
    if (typeof owner === "string" && callImplicitSelf(owner, options)) {
      return node;
    }
    // A component the host actor owns (Movement on a character) is reachable
    // from its graph, so its API stays listed, still with a Target pin.
    if (typeof owner === "string" && components.has(owner)) return node;
    return { ...node, outOfContext: true };
  });
}

/** Classes (and their ancestors) of components on the host's own and inherited prefab. */
function hostComponentAncestry(options?: ScriptPaletteOptions): Set<string> {
  const result = new Set<string>();
  const localId = options?.classId;
  if (!localId) return result;
  const parentOf =
    options?.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  for (const classId of walkAncestry(localId, parentOf)) {
    const graph =
      classId === localId ? options?.graph : options?.otherClassGraphs?.[classId];
    for (const component of graph?.components ?? []) {
      for (const ancestor of walkAncestry(component.classId, parentOf)) {
        result.add(ancestor);
      }
    }
  }
  return result;
}

function scriptPaletteInjectorNodes(
  nodeRegistry: NodeRegistry,
  options?: ScriptPaletteOptions,
): PaletteNode[] {
  if (isPureAnimGraphHost(options?.animationGraphHost)) {
    return markOutOfContext(
      [
        ...cachedPoseUsePaletteNodes(nodeRegistry, options),
        ...variableAccessPaletteNodes(nodeRegistry, options),
        ...structPaletteNodes(nodeRegistry, options),
        ...dataPaletteNodes(nodeRegistry, options),
        ...enumPaletteNodes(nodeRegistry, options),
      ].filter((node) => node.pure === true),
      options,
    );
  }
  return markOutOfContext(
    [
      ...animEventPaletteNodes(nodeRegistry, options),
      ...inputEventPaletteNodes(nodeRegistry, options),
      ...callCustomEventPaletteNodes(nodeRegistry, options),
      ...dispatcherPaletteNodes(nodeRegistry, options),
      ...defaultActorDispatcherPaletteNodes(nodeRegistry, options),
      ...callFunctionPaletteNodes(nodeRegistry, options),
      ...callParentFunctionPaletteNodes(nodeRegistry, options),
      ...callInterfacePaletteNodes(nodeRegistry, options),
      ...globalEventPaletteNodes(nodeRegistry, options),
      ...variableAccessPaletteNodes(nodeRegistry, options),
      ...castPaletteNodes(nodeRegistry, options),
      ...subsystemGetPaletteNodes(nodeRegistry, options),
      ...ownedGetPaletteNodes(nodeRegistry, options),
      ...timelineClipPaletteNodes(nodeRegistry, options),
      ...structPaletteNodes(nodeRegistry, options),
      ...saveGamePaletteNodes(nodeRegistry, options),
      ...dataPaletteNodes(nodeRegistry, options),
      ...enumPaletteNodes(nodeRegistry, options),
    ],
    options,
  );
}

/**
 * Names each row's Target (`targetPinId`): the object input marked as the
 * node's subject, which a member of another object, or an engine node acting
 * on one, must have wired. Under Context Sensitive, a dragged pin lists such a
 * row only when it connects to that Target (a Target reading Self while
 * unwired lists it from any pin), and the dragged object's members rank first.
 * A required subject wins over one reading Self (Attach to Bone's `target`
 * over its `actor`). A Target reading Self in a graph whose class is not of
 * the Target's class (an Actor node in an Object, Game Instance or Function
 * Library graph) must be wired there, so the row lists it as such; the graphs
 * of `offersActorNodesFromActorsOnly` also hide the row until one is dragged.
 */
function withTargetPins(nodes: PaletteNode[], options?: ScriptPaletteOptions): PaletteNode[] {
  const selfFits = new Map<string, boolean>();
  // A class whose ancestry does not reach Object is not judged.
  const known = classLineageIncludesAny(["Object"], options);
  const fromActorsOnly = offersActorNodesFromActorsOnly(options);
  const fits = (pin: SerializedPin): boolean => {
    if (!known) return true;
    const classIds = [pin.type, ...((pin as SerializedPin & { accepts?: SerializedPin["type"][] }).accepts ?? [])]
      .flatMap((type) => type.kind === "objectRef" && typeof type.classId === "string" ? [type.classId] : []);
    const key = classIds.join("\0");
    let fit = selfFits.get(key);
    if (fit === undefined) selfFits.set(key, fit = classIds.includes("Object") ||
      (options?.classId !== undefined && classIds.includes(options.classId)) || classLineageIncludesAny(classIds, options));
    return fit;
  };
  return nodes.map((node) => {
    const subjects = (node.pins ?? []).filter(
      (pin) =>
        pin.direction === "in" &&
        pin.type.kind === "objectRef" &&
        (pin as SerializedPin & { subject?: boolean }).subject === true,
    );
    const target = subjects.find((pin) => pin.selfWhenUnwired !== true) ?? subjects[0];
    // Any pin that would read Self, not only the subject: Possess Camera's Target is none, and Attach to Bone reads
    // Self beside a Target of its own.
    const actorPin = fromActorsOnly
      ? node.pins?.find((pin) => pin.direction === "in" && pin.selfWhenUnwired === true && !fits(pin))
      : undefined;
    const context = actorPin ? { outOfContext: true } : {};
    const unfit = target ? (target.selfWhenUnwired === true && !fits(target) ? target : undefined) : actorPin;
    if (unfit) {
      const required: SerializedPin = { ...unfit };
      delete required.selfWhenUnwired;
      return { ...node, ...context, targetPinId: unfit.id, pins: node.pins!.map((pin) => (pin === unfit ? required : pin)) };
    }
    if (!target) return node;
    return { ...node, ...context, targetPinId: target.id };
  });
}

/** Palette rows for Class graphs (pins from the registry). */
export function scriptPaletteNodes(
  nodeRegistry: NodeRegistry = defaultNodeRegistry(),
  options?: ScriptPaletteOptions,
  build: ScriptPaletteBuildOptions = {},
): PaletteNode[] {
  if (build.injectors === false) {
    return withTargetPins(scriptPaletteCatalogNodes(nodeRegistry, options), options);
  }
  const assemble = () => withTargetPins([
    ...scriptPaletteCatalogNodes(nodeRegistry, options),
    ...scriptPaletteInjectorNodes(nodeRegistry, options),
  ], options);
  if (build.cache) {
    return build.cache.getOrBuild(scriptPaletteInjectorKey(options), assemble);
  }
  return assemble();
}
