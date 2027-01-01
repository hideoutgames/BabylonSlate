/**
 * Class graph validation, and the stable import path for the editor's graph
 * services: hydration and materialization (`graph-hydration.ts`), per-node pin
 * refresh (`graph-node-refresh.ts`), default Class graphs
 * (`class-graph-defaults.ts`), the script palette (`script-palette.ts`,
 * `script-palette-members.ts`) and Class symbols (`graph-class-symbols.ts`).
 * Those modules never import this one, and none of them reads a binding
 * imported from a sibling module at load time: they sit on an import cycle
 * through `script-compiler.ts`, where such a read can meet an uninitialized
 * binding.
 */
import {
  findColorPalette,
  findPaletteSwatch,
  isEditorGraphClass,
  isFunctionLibraryClass,
  isPaletteColorSet,
  normalizePaletteColorValue,
  overlayNamedSlotName,
  overlayNamedSlots,
  parseMapDefaultEntries,
  type ColorPalette,
  type SaveGameDefinition,
  type ScriptBodyTransform,
  type SerializedGraph,
  humanizePropertyLabel,
  customCompositeError,
} from "@haptic/core";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import {
  validateGraphs,
  hasBlockingErrors,
  collapseReroutes,
  isLogicGraphPayload,
  knownGuidsFromSchemas,
  validateDataEntry,
  type ClassHierarchy,
  type ClassMemberSymbol,
  type Diagnostic,
  type InterfaceMethodContext,
  type ParentFunctionSignature,
  type LogicGraph,
  type TypeSchemas,
  diagnostic,
  typedValueSlotOfPinType,
  isLatentFunctionKey,
  isLatentInterfaceMethod,
  CALL_INTERFACE,
  calledInterfaceMethod,
  graphNodeTitle,
  missingDataEntryIn,
  missingEnumMemberIn,
  structValueProblemsIn,
  type TypedValueSlot,
  pinDefaultPropertyKey,
  readPinDefault,
} from "@haptic/scripting";
import { danglingEnumValueDiagnosticMessage, danglingStructFieldMessage, missingDataEntryMessage, structFieldTypeMismatchMessage } from "../lib/enum-member-messages";
import {
  TICKABLE_OBJECT_INTERFACE_GUID,
  engineEventTypeClassIds,
  isCreatableObjectChain,
  isLockedEngineClassId,
  receivesEngineTick,
  subsystemBaseClassIdOf,
  subsystemClassIdsForGet,
  type SubsystemClassHierarchy,
} from "@haptic/object-model";
import { mergedPrefabViewsForGraph } from "../lib/component-graph-members";
import { collectImplementedInterfaceContexts, collectParentEventIds, collectParentFunctionSignatures } from "../lib/overridable-functions";
import { libraryCallOf, libraryFunctionNeedsGame, nodeWorksInEditorTool } from "../lib/editor-tool-nodes";
import { classHierarchyFromParentOf, classMemberSymbolsFromGraphs } from "./graph-class-symbols";
import { withEngineClassGraphs } from "../lib/logic-graph-document";
import { stampMemberReferences } from "./member-reference-stamp";
import { missingSaveFieldMessage, missingSaveFieldName } from "../lib/save-game-field-nodes";
import {
  CALL_PARENT_FUNCTION_NODE_ID,
  CREATE_OBJECT_NODE_ID,
  DATA_DEFINITION_PIN_ID,
  isGlobalEventNodeType,
  SUBSYSTEM_GET_NODE_ID,
  subsystemGetClassId,
  subsystemGetTitle,
} from "@haptic/scripting-nodes";
import { warnDebugTierConsoleCommands, warnReservedConsoleCommandNames } from "@haptic/debugger";
import {
  isEditorUtilityChain,
  isLineageNativeEventAllowed,
  lineageNativeEventBases,
  nativeEventTitle,
} from "../lib/class-members";
import { classLabel } from "../lib/code-members";
import type { SubsystemClassEntry } from "../lib/logic-graph-document";
import type { GlobalEventCatalogEntry } from "../lib/global-event-catalog";
import { missingAssetLocation, type AssetLocations } from "../lib/asset-locations";
import { dataEntryPathsOf, dataGraphDefinitionGuid, dataGraphMetadata, inheritedDataGraphDefinition, isDataGraphNode, type DataGraphAssetEntry } from "../lib/data-graph";
import { editorLatentFunctions, parentLookup } from "./graph-class-symbols";
import { animVariableLookup } from "./anim-variable-nodes";
import type { AnimGraphCatalogEntry } from "../lib/anim-graph-catalog";
import { spawnVariableLookup } from "./spawn-variables";
import { defaultNodeRegistry, materializeLogicGraph } from "./graph-hydration";
import {
  dataLiteralEntry,
  type HydrateGraphOptions,
  type InputPaletteAsset,
} from "./graph-node-refresh";

export {
  classHierarchyFromParentOf,
  classMemberSymbolsFromGraphs,
  editorLatentFunctions,
  knownClassIdSet,
  scriptClassesRelated,
  scriptPinCompatibility,
  uniqueMemberSymbols,
} from "./graph-class-symbols";
export type { HydrateGraphOptions } from "./graph-node-refresh";
export {
  bindUnboundComponentEvents,
  hydrateSerializedGraphForEditor,
  materializeLogicGraph,
} from "./graph-hydration";
export {
  createDefaultLogicGraphSerialized,
  requireClassGraphPayload,
} from "./class-graph-defaults";
export {
  NEW_CUSTOM_EVENT_PALETTE_TITLE,
  newCustomEventPaletteNode,
  ScriptPaletteCache,
  scriptCatalogPaletteNode,
  scriptPaletteInjectorKey,
  scriptPaletteNodes,
  scriptReroutePaletteNode,
} from "./script-palette";

export type ValidateSerializedGraphOptions = {
  /**
   * Strips Execute Script bodies' types before their syntax is checked (`typeScriptStripperFor`).
   * `"loading"`: the transform is still loading, so no body is parsed yet rather than one being
   * misread as JavaScript.
   */
  transformScriptBody?: ScriptBodyTransform | "loading";
  dataAssets?: readonly DataGraphAssetEntry[];
  inputAssets?: readonly InputPaletteAsset[];
  assetGuid: string;
  graphId: string;
  hierarchy?: ClassHierarchy;
  classId?: string;
  members?: readonly ClassMemberSymbol[];
  /** The Animation Object, a rule or a state graph of an Animation Graph (`TypeContext.animationGraph`). */
  animationGraph?: boolean;
  knownClassIds?: ReadonlySet<string>;
  implementedInterfaces?: readonly InterfaceMethodContext[];
  parentFunctionSignatures?: readonly ParentFunctionSignature[];
  /** The project's Script Interfaces: implementations and Call Interface nodes are checked as they follow them. */
  scriptInterfaces?: HydrateGraphOptions["scriptInterfaces"];
  knownGuids?: ReadonlySet<string>;
  enums?: TypeSchemas["enums"];
  structs?: TypeSchemas["structs"];
  dataDefinitions?: TypeSchemas["dataDefinitions"];
  materialDomains?: Readonly<Record<string, string>>;
  parentOf?: (id: string) => string | null | undefined;
  otherClassGraphs?: Record<string, SerializedGraph>;
  attachedComponents?: ReadonlyArray<{ id: string; classId: string }>;
  eventTypeClassIds?: Readonly<Record<string, readonly string[]>>;
  parentEventIds?: ReadonlySet<string>;
  /**
   * Every project subsystem class; enables the Get <Subsystem> instance
   * checks (no instantiable class, more than one).
   */
  subsystemClasses?: readonly SubsystemClassEntry[];
  /** The project's Global Events; with it, a node naming one that does not exist is `globalEvent.missing_asset`. */
  globalEvents?: readonly GlobalEventCatalogEntry[];
  /** The project's Animation Graphs; with them, Get and Set Anim Graph Variable of an Enum variable check as that Enum. */
  animGraphs?: readonly AnimGraphCatalogEntry[];
  /** The project's default Save Game, resolved; with it, a Get or Set Save node whose field is gone is `saveGame.missing_field`. */
  saveGameDefinition?: SaveGameDefinition;
  /** The project's color palettes; with them, a Palette Color default naming a deleted swatch is `paletteColor.missing`. */
  colorPalettes?: readonly ColorPalette[];
  /** The registry's folders and asset paths; with them, an Asset Registry literal naming neither is `assetRegistry.missing_path`. */
  assetLocations?: AssetLocations;
  /** Names of Classes whose id is not their name (a Scene's, Scene Layer's or Timeline Asset's Class), for messages. */
  classNames?: Readonly<Record<string, string>>;
};

/** Why a stored Palette Color resolves to nothing, or null when it is unset or resolves. */
function missingPaletteColorReason(palettes: readonly ColorPalette[], stored: unknown): string | null {
  const value = normalizePaletteColorValue(stored);
  if (!isPaletteColorSet(value)) return null;
  if (!findColorPalette(palettes, value.paletteId)) return "names a palette that is no longer in Project Settings";
  // A palette picked before its color is not yet a choice, so nothing is missing.
  if (value.swatchId && !findPaletteSwatch(palettes, value)) return "names a color that is no longer in its palette";
  return null;
}

/**
 * Palette Color defaults that name a deleted palette or color: variable defaults (and their Array and Map values)
 * and unwired pin literals. They still compile (they resolve to white), so each is a warning.
 */
function paletteColorDiagnostics(
  content: SerializedGraph | null,
  graphs: readonly LogicGraph[],
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const palettes = options.colorPalettes;
  if (!palettes) return [];
  const out: Diagnostic[] = [];
  for (const member of content?.members ?? []) {
    if (member.kind !== "variable" || member.typeId !== "paletteColor") continue;
    const values = member.container === "array" && Array.isArray(member.defaultValue) ? member.defaultValue
      : member.container === "map" ? parseMapDefaultEntries(member.defaultValue).map((entry) => entry.value)
        : [member.defaultValue];
    const reason = values.map((value) => missingPaletteColorReason(palettes, value)).find((entry) => entry !== null);
    if (!reason) continue;
    out.push(diagnostic({
      code: "paletteColor.missing",
      message: `The default of '${member.name}' ${reason}. It resolves to white until you pick another color`,
      severity: "warning",
      assetGuid: options.assetGuid,
      graphId: member.functionId ?? options.graphId,
    }));
  }
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      for (const pin of node.pins) {
        if (pin.direction !== "in" || pin.kind !== "data" || pin.type.kind !== "paletteColor") continue;
        if (graph.edges.some((edge) => edge.targetNodeId === node.id && edge.targetPinId === pin.id)) continue;
        const reason = missingPaletteColorReason(palettes, readPinDefault(node.properties, pin.id));
        if (!reason) continue;
        out.push(diagnostic({
          code: "paletteColor.missing",
          message: `'${pin.name}' ${reason}. It resolves to white until you pick another color`,
          severity: "warning",
          assetGuid: options.assetGuid,
          graphId: graph.id,
          nodeId: node.id,
          pinId: pin.id,
        }));
      }
    }
  }
  return out;
}

/** Asset Registry nodes whose pin `folder` is a folder (empty: every folder). */
const ASSET_REGISTRY_FOLDER_NODES: ReadonlySet<string> = new Set([
  "assetRegistry.getAssetsByPath", "assetRegistry.getAssetsByType", "assetRegistry.getAssetsByClass",
  "assetRegistry.getSubFolders", "assetRegistry.folderHasAssets",
]);

/**
 * Literal folders and paths on Asset Registry nodes that name nothing in any mounted root: the query would find
 * nothing, silently. Get Asset by Path's Path, a folder pin, and Find Assets' Folders (its own literal, or a Make
 * Structure's Folders typed there or on a wired Make Array's items). Wired values are built at runtime and Play
 * reports those. Warnings: the graph still runs.
 */
function assetRegistryPathDiagnostics(
  graphs: readonly LogicGraph[],
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const locations = options.assetLocations;
  if (!locations) return [];
  const out: Diagnostic[] = [];
  for (const graph of graphs) {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const source = (nodeId: string, pinId: string) => {
      const edge = graph.edges.find((entry) => entry.targetNodeId === nodeId && entry.targetPinId === pinId);
      return edge ? byId.get(edge.sourceNodeId) ?? null : undefined;
    };
    /** Checks a string pin's typed text: its own literal, or a wired Make String's typed In. */
    const checkText = (nodeId: string, pinId: string, asset = false): void => {
      const from = source(nodeId, pinId);
      if (from === undefined) check(nodeId, pinId, readPinDefault(byId.get(nodeId)!.properties, pinId), asset);
      else if (from?.typeId === "literal.makeString") checkText(from.id, "in", asset);
    };
    const check = (nodeId: string, pinId: string, value: unknown, asset = false) => {
      if (typeof value !== "string") return;
      const message = missingAssetLocation(locations, value, asset);
      if (message) out.push(diagnostic({
        code: "assetRegistry.missing_path", message, severity: "warning",
        assetGuid: options.assetGuid, graphId: graph.id, nodeId, pinId,
      }));
    };
    /** The literal strings feeding `pinId` of `nodeId` as an array: its own literal or a Make Array's unwired items. */
    const checkFolderList = (nodeId: string, pinId: string, literal: unknown) => {
      const from = source(nodeId, pinId);
      if (from === undefined) {
        for (const folder of Array.isArray(literal) ? literal : []) check(nodeId, pinId, folder);
        return;
      }
      if (from?.typeId !== "array.make") return;
      for (const pin of from.pins) if (pin.direction === "in" && pin.kind === "data") checkText(from.id, pin.id);
    };
    for (const node of graph.nodes) {
      if (ASSET_REGISTRY_FOLDER_NODES.has(node.typeId)) checkText(node.id, "folder");
      else if (node.typeId === "assetRegistry.getAssetByPath") checkText(node.id, "path", true); else if (node.typeId === "assetRegistry.findAssets") {
        const filter = source(node.id, "filter");
        if (filter === undefined) {
          const literal = readPinDefault(node.properties, "filter");
          checkFolderList(node.id, "filter", literal && typeof literal === "object" ? (literal as { Folders?: unknown }).Folders : undefined);
        } else if (filter?.typeId === "struct.make" && filter.properties.structGuid === "engine:AssetFilter") {
          checkFolderList(filter.id, "Folders", readPinDefault(filter.properties, "Folders"));
        }
      }
    }
  }
  return out;
}

/** A Global Event node whose asset is gone (deleted, or never picked): it would call or receive nothing. */
function globalEventDiagnostics(
  graphs: readonly LogicGraph[],
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const known = options.globalEvents && new Map(options.globalEvents.map((entry) => [entry.guid, entry]));
  if (!known) return [];
  const out: Diagnostic[] = [];
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      if (!isGlobalEventNodeType(node.typeId)) continue;
      const guid = typeof node.properties.globalEventGuid === "string" ? node.properties.globalEventGuid.trim() : "";
      if (known.has(guid)) continue;
      const name = typeof node.properties.globalEventName === "string" && node.properties.globalEventName.trim()
        ? node.properties.globalEventName.trim()
        : guid;
      out.push(diagnostic({
        code: "globalEvent.missing_asset",
        message: `The Global Event '${name}' no longer exists. Delete the node or replace it with another Global Event's`,
        assetGuid: options.assetGuid,
        graphId: graph.id,
        nodeId: node.id,
      }));
    }
  }
  return out;
}

/**
 * Stored Enum values (member ids) naming a member their Enum no longer has: a Make Enum value, an input's default, a
 * variable's or a function input's default. The value is kept and the game reads the Enum's first member; a warning
 * names the Enum by its display name (`enum.missing_member`). Stored Structure values in the same places holding a
 * deleted field's key (`struct.missing_field`, ignored by the game) or a value a retyped field no longer takes
 * (`struct.value_type_mismatch`, the field's default in the game) are reported too, and a Data Tree Entry there whose
 * tree has no such entry (`data.missing_entry`).
 */
function enumMemberDiagnostics(
  content: SerializedGraph,
  graphs: readonly LogicGraph[],
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const enums = options.enums;
  if (!enums) return [];
  const schemas = { enums, structs: options.structs ?? {}, dataEntryPaths: dataEntryPathsOf(options.dataAssets) };
  const out: Diagnostic[] = [];
  const report = (missing: { enumGuid: string } | null, where: string, graphId: string, nodeId?: string) => {
    if (!missing) return;
    out.push(diagnostic({
      severity: "warning",
      code: "enum.missing_member",
      message: danglingEnumValueDiagnosticMessage(where, missing.enumGuid, enums),
      assetGuid: options.assetGuid,
      graphId,
      ...(nodeId ? { nodeId } : {}),
    }));
  };
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      const title = typeof node.properties.title === "string" && node.properties.title ? node.properties.title : node.typeId;
      for (const pin of node.pins) {
        if (pin.direction !== "in" || pin.kind !== "data") continue;
        const slot = typedValueSlotOfPinType(pin.type);
        if (!slot) continue;
        const missing = missingEnumMemberIn(slot, node.properties[pinDefaultPropertyKey(pin.id)], schemas)
          ?? missingEnumMemberIn(slot, pin.defaultValue, schemas);
        if (missing) { report(missing, `${title} ${humanizePropertyLabel(pin.name)}`, graph.id, node.id); break; }
      }
    }
  }
  for (const member of content.members ?? []) {
    if (member.kind === "variable") report(missingEnumMemberIn(member, member.defaultValue, schemas), member.name, member.functionId ?? options.graphId);
  }
  const reportStruct = (slot: TypedValueSlot, value: unknown, where: string, graphId: string, nodeId?: string) => {
    const [problem] = structValueProblemsIn(slot, value, schemas);
    if (!problem) return;
    const structName = schemas.structs[problem.structGuid]?.name;
    out.push(diagnostic({
      severity: "warning",
      ...(problem.kind === "missingField"
        ? { code: "struct.missing_field", message: danglingStructFieldMessage(where, structName) }
        : { code: "struct.value_type_mismatch", message: structFieldTypeMismatchMessage(where, structName, problem.field, problem.value) }),
      assetGuid: options.assetGuid,
      graphId,
      ...(nodeId ? { nodeId } : {}),
    }));
  };
  const reportEntry = (slot: TypedValueSlot, value: unknown, where: string, graphId: string, nodeId?: string, pinId?: string) => {
    const missing = missingDataEntryIn(slot, value, schemas);
    if (missing) out.push(diagnostic({
      severity: "warning", code: "data.missing_entry", message: missingDataEntryMessage(where, missing),
      assetGuid: options.assetGuid, graphId, ...(nodeId ? { nodeId, pinId } : {}),
    }));
  };
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      const title = typeof node.properties.title === "string" && node.properties.title ? node.properties.title : node.typeId;
      for (const pin of node.pins) {
        if (pin.direction !== "in" || pin.kind !== "data") continue;
        const slot = typedValueSlotOfPinType(pin.type);
        if (!slot) continue;
        const stored = node.properties[pinDefaultPropertyKey(pin.id)];
        const where = `${title} ${humanizePropertyLabel(pin.name)}`;
        reportStruct(slot, stored, where, graph.id, node.id);
        reportEntry(slot, stored ?? pin.defaultValue, where, graph.id, node.id, pin.id);
      }
    }
  }
  for (const member of content.members ?? []) {
    if (member.kind !== "variable") continue;
    reportStruct(member, member.defaultValue, member.name, member.functionId ?? options.graphId);
    reportEntry(member, member.defaultValue, member.name, member.functionId ?? options.graphId);
  }
  return out;
}

/** A Get or Set Save node whose field the default Save Game no longer has: it would read or write nothing. */
function saveFieldDiagnostics(
  graphs: readonly LogicGraph[],
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const definition = options.saveGameDefinition;
  if (!definition) return [];
  const out: Diagnostic[] = [];
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      const name = missingSaveFieldName(node.typeId, node.properties, definition);
      if (name === null) continue;
      out.push(diagnostic({
        code: "saveGame.missing_field",
        message: missingSaveFieldMessage(name),
        assetGuid: options.assetGuid,
        graphId: graph.id,
        nodeId: node.id,
      }));
    }
  }
  return out;
}

/**
 * A Class whose parent is neither an engine Class nor a project Class (deleted, renamed away, or failed to load): the
 * runtime would run it as a plain Actor, its Call Parent Event calling nothing. Checked only with the project's Class
 * graphs to look the parent up in.
 */
function missingParentDiagnostics(options: ValidateSerializedGraphOptions, graphId: string): Diagnostic[] {
  const classId = options.classId;
  const classes = options.otherClassGraphs;
  if (!classId || !classes) return [];
  const parent = options.parentOf?.(classId)?.trim();
  if (!parent || parent in classes || isLockedEngineClassId(parent) || engineParentOf(parent) !== undefined) return [];
  return [diagnostic({
    code: "class.missing_parent",
    message: `${customCompositeError(parent) ?? `This Class's parent Class ${parent} is no longer in the project.`} Choose another parent Class.`,
    assetGuid: options.assetGuid,
    graphId,
  })];
}

function joinClassIds(classIds: readonly string[]): string {
  const labels = classIds.map((classId) => classLabel(classId));
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}`;
}

/**
 * Host-lineage rules the palette also enforces, so pasted or stale nodes are
 * reported: lifecycle events outside their lineage, Get <Subsystem> classes
 * and, in an editor tool's graph, every node that needs a running game
 * (`nodeWorksInEditorTool`).
 */
function hostLineageDiagnostics(
  graphs: readonly LogicGraph[],
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const parentOf = parentLookup(options.parentOf);
  const hierarchy: SubsystemClassHierarchy = {
    ancestry: (id) => walkAncestry(id, parentOf),
  };
  // A host the lookup does not know (an Animation Graph object, or a caller
  // without the project's parent lookup) has no lineage to check against.
  const classChain = options.classId
    ? walkAncestry(options.classId, parentOf)
    : [];
  const hostChain = classChain.length > 1 ? classChain : null;
  const editorHost = hostChain ? isEditorUtilityChain(hostChain) : false;
  const subsystemClassIds = options.subsystemClasses?.map(
    (entry) => entry.classId,
  );
  const out: Diagnostic[] = [];
  const engineTickBase = hostChain && receivesEngineTick(hostChain) ? hostChain.find(isLockedEngineClassId) ?? "Scene" : null;
  if (engineTickBase && options.implementedInterfaces?.some((entry) => entry.guid === TICKABLE_OBJECT_INTERFACE_GUID)) {
    out.push(diagnostic({
      code: "interface.tick_already_exists",
      message: `${engineTickBase} classes already receive Event Tick. Remove the Tickable Object interface`,
      assetGuid: options.assetGuid,
      graphId: graphs[0]?.id ?? options.graphId,
    }));
  }
  for (const graph of graphs) {
    const report = (code: string, message: string, nodeId: string) =>
      out.push(
        diagnostic({
          code,
          message,
          assetGuid: options.assetGuid,
          graphId: graph.id,
          nodeId,
        }),
      );
    const wiredClassPins = new Set(graph.edges.filter((edge) => edge.targetPinId === "class").map((edge) => edge.targetNodeId));
    for (const node of graph.nodes) {
      if (node.typeId === CREATE_OBJECT_NODE_ID && !wiredClassPins.has(node.id)) {
        const classId = readPinDefault(node.properties, "class");
        const chain = typeof classId === "string" && classId ? walkAncestry(classId, parentOf) : [];
        // A Class the lookup does not know is left to the missing-class checks.
        if ((chain.length > 1 || isLockedEngineClassId(String(classId))) && !isCreatableObjectChain(chain)) {
          report(
            "object.create_invalid_class",
            `Create Object cannot create ${classLabel(String(classId))}. Choose a Class whose parent is Object`,
            node.id,
          );
        }
      }
      if (hostChain && !isLineageNativeEventAllowed(node.typeId, hostChain)) {
        report(
          "event.wrong_lineage",
          `${nativeEventTitle(node.typeId)} only runs on ${joinClassIds(
            lineageNativeEventBases(node.typeId),
          )} Classes, so it never runs here. Delete the event.`,
          node.id,
        );
        continue;
      }
      const def = editorHost && node.typeId !== SUBSYSTEM_GET_NODE_ID ? defaultNodeRegistry().get(node.typeId) : undefined;
      const called = def && libraryCallOf(node.typeId, node.properties);
      if (def && !nodeWorksInEditorTool(def, node.properties, { classId: options.classId, parentOf })) {
        report(
          "gameInstance.editor_host",
          `${graphNodeTitle(node, defaultNodeRegistry())} is not available in editor utility graphs, which run without a game. Delete the node.`,
          node.id,
        );
        continue;
      }
      // An editor library's own graph has the error; a game's library is right as it is, and still runs.
      if (called && isFunctionLibraryClass(called.classId, parentOf) && !isEditorGraphClass(called.classId, parentOf)) {
        const needs = libraryFunctionNeedsGame(called.classId, called.functionName, options.otherClassGraphs ?? {}, parentOf, defaultNodeRegistry());
        if (needs) {
          out.push(diagnostic({
            code: "function.needs_game",
            severity: "warning",
            message: `${called.functionName} of ${classLabel(called.classId)} uses ${needs}, which does not work in an editor tool: no game is running. Call a function that does without it, or leave it if the rest is enough.`,
            assetGuid: options.assetGuid,
            graphId: graph.id,
            nodeId: node.id,
          }));
        }
      }
      if (node.typeId !== SUBSYSTEM_GET_NODE_ID) continue;
      const classId = subsystemGetClassId(node.properties);
      const title = subsystemGetTitle(classId);
      if (editorHost) {
        report(
          "subsystem.editor_host",
          `${title} is not available in editor utility graphs, which run without a game. Delete the node.`,
          node.id,
        );
        continue;
      }
      if (!classId) {
        report("subsystem.missing_class", "Get Subsystem has no Class chosen. Choose a subsystem Class on it.", node.id);
        continue;
      }
      if (!subsystemBaseClassIdOf(hierarchy, classId)) {
        report(
          "subsystem.not_subsystem",
          `${classLabel(classId)} is not a Game Subsystem or Scene Subsystem Class. Choose a subsystem Class on Get Subsystem.`,
          node.id,
        );
        continue;
      }
      if (!subsystemClassIds) continue;
      const leaves = subsystemClassIdsForGet(
        hierarchy,
        subsystemClassIds,
        classId,
      );
      if (leaves.length === 0) {
        report(
          "subsystem.no_instance",
          `${title} matches no subsystem Class that is created at runtime. Choose a subsystem Class that is not abstract, or add one that inherits from it.`,
          node.id,
        );
      } else if (leaves.length > 1) {
        report(
          "subsystem.ambiguous",
          `${title} is ambiguous because more than one subsystem is created for it (${leaves.map((leaf) => classLabel(leaf)).join(", ")}). Get one of those Classes instead`,
          node.id,
        );
      }
    }
  }
  return out;
}

function dataGraphDiagnostics(
  graphs: readonly LogicGraph[],
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const assets = options.dataAssets && new Map(options.dataAssets.map((entry) => [entry.guid, entry]));
  for (const graph of graphs) {
    for (const node of graph.nodes) {
      if (!isDataGraphNode(node.typeId)) continue;
      const metadata = dataGraphMetadata(node.typeId)!;
      const guid = dataGraphDefinitionGuid(node.typeId, node.properties);
      const report = (code: string, message: string, pinId?: string) => out.push(diagnostic({
        code, message, assetGuid: options.assetGuid, graphId: graph.id, nodeId: node.id, pinId,
      }));
      const wired = (pinId: string) => graph.edges.some((edge) => edge.targetNodeId === node.id && edge.targetPinId === pinId);
      const grouping = node.typeId === "editorData.addEntry" && node.properties.definitionMode === "none";
      const needsDefinition = metadata.required || (node.typeId === "editorData.addEntry" && node.properties.definitionMode === "override");
      if (metadata.definitionPin && wired(DATA_DEFINITION_PIN_ID)) {
        report("data.wired_definition", "Pick the Data Definition on the node. A connected Data Definition cannot set the Value type", DATA_DEFINITION_PIN_ID);
      } else if (!guid && needsDefinition) {
        report("data.missing_definition", metadata.definitionPin ? "Choose a Data Definition on the Data Definition pin" : "Select a Data Definition in the node Inspector",
          metadata.definitionPin ? DATA_DEFINITION_PIN_ID : undefined);
      } else if (!grouping && metadata.schema !== false && guid && options.dataDefinitions && !options.dataDefinitions[guid]) {
        report("data.unknown_definition", "The Data Definition chosen here is no longer in this project. Choose another Data Definition.", metadata.definitionPin ? DATA_DEFINITION_PIN_ID : undefined);
      }
      if ((node.typeId === "editorData.addEntry" || node.typeId === "editorData.updateEntry") &&
        !grouping && guid && options.dataDefinitions?.[guid] && !wired("values") && node.properties["default:values"] !== undefined) {
        const value = dataLiteralEntry(node.id, node.properties);
        if (!value) report("data.invalid-values", "The stored Values are not field values. Set Values again in the Inspector.", "values");
        for (const issue of value ? validateDataEntry(value, guid, { structs: options.structs ?? {}, enums: options.enums ?? {}, dataDefinitions: options.dataDefinitions }) : []) {
          out.push(diagnostic({
            code: `data.${issue.code}`, message: issue.path ? `${issue.path}: ${issue.message}` : issue.message,
            severity: issue.severity, assetGuid: options.assetGuid, graphId: graph.id, nodeId: node.id, pinId: "values",
          }));
        }
      }
      const treeRef = node.properties["default:tree"];
      const tree = typeof treeRef === "string" ? assets?.get(treeRef) : undefined;
      if (node.typeId === "editorData.addEntry" && node.properties.definitionMode === "inherit" && guid) {
        const parentPath = node.properties["default:parentPath"] ?? "";
        const effective = !tree?.invalid && typeof parentPath === "string" ? inheritedDataGraphDefinition(tree, parentPath) : undefined;
        if (wired("tree") || wired("parentPath") || effective === undefined) {
          report("data.dynamic_inherited_values", "Typed inherited values need a known Tree and parent. Use Override for a dynamic Tree or Parent Path", "values");
        } else if (effective !== guid) {
          report("data.definition_mismatch", "The parent does not use the selected Data Definition. Select its Definition or use Override", "parentPath");
        }
      }
      if (!assets) continue;
      if (metadata.assetPin && !wired(metadata.assetPin) && typeof treeRef === "string" && treeRef) {
        if (!tree) report("data.missing_asset", "The Data Tree chosen here is no longer in this project. Choose another Data Tree.", "tree");
        else if (tree.invalid) report("data.invalid_tree", `Data Tree '${tree.name}' cannot be read as a tree. Open it and fix the entries it reports.`, "tree");
      }
      if (!tree || tree.invalid || wired("tree")) continue;
      for (const pathPin of metadata.pathPins ?? []) {
        if (wired(pathPin.pinId)) continue;
        const path = node.properties[`default:${pathPin.pinId}`];
        if (typeof path !== "string" || (!path && pathPin.root)) continue;
        const entry = tree.entries.find((item) => item.path === path);
        if (!entry && path) {
          out.push(diagnostic({
            code: "data.missing_entry", message: `'${tree.name}' has no entry at '${path}'. Choose an existing entry.`, severity: "warning",
            assetGuid: options.assetGuid, graphId: graph.id, nodeId: node.id, pinId: pathPin.pinId,
          }));
        } else if (entry && metadata.definitionPath === pathPin.pinId && guid && entry.effectiveDefinitionGuid !== guid) {
          report("data.definition_mismatch", `'${path}' does not use the selected Data Definition`, pathPin.pinId);
        }
      }
    }
  }
  return out;
}

function attachedComponentsForGraph(
  content: SerializedGraph,
  options: ValidateSerializedGraphOptions,
): ReadonlyArray<{ id: string; classId: string }> {
  if (options.attachedComponents) return options.attachedComponents;
  return mergedPrefabViewsForGraph({
    graph: content,
    classId: options.classId,
    parentOf: options.parentOf,
    parentGraphs: options.otherClassGraphs,
  }).map((component) => ({ id: component.id, classId: component.classId }));
}

/** `content`: the Class whose functions its Calls may wait for; null for a graph that calls none. */
function validateGraphsOptions(options: ValidateSerializedGraphOptions, content: SerializedGraph | null): NonNullable<Parameters<typeof validateGraphs>[2]> {
  const transformScriptBody = typeof options.transformScriptBody === "function" ? options.transformScriptBody : undefined;
  const latentCalls = content && lazyLatentCalls(content, options);
  return {
    registry: defaultNodeRegistry(), ...(transformScriptBody ? { transformScriptBody } : {}),
    ...(latentCalls ? { callWaits: (node) => callWaits(node.typeId, node.properties, options, latentCalls) } : {}),
  };
}

/** Without the transform yet, a TypeScript body's parse result would be wrong, so none is reported. */
function bodyParseDiagnostics(diagnostics: Diagnostic[], options: ValidateSerializedGraphOptions): Diagnostic[] {
  return options.transformScriptBody === "loading" ? diagnostics.filter((entry) => entry.code !== "ts.parse") : diagnostics;
}

/**
 * A Class whose 2D Named Slots share a Slot Name: a placed instance's child asking for that name goes into the first one
 * in component order (`overlayNamedSlotComponent`), so the others never receive content. A warning per repeated name.
 */
function namedSlotDiagnostics(content: SerializedGraph, options: ValidateSerializedGraphOptions): Diagnostic[] {
  const seen = new Set<string>(), reported = new Set<string>();
  const out: Diagnostic[] = [];
  for (const component of overlayNamedSlots(content.components ?? [])) {
    const name = overlayNamedSlotName(component);
    if (!seen.has(name)) { seen.add(name); continue; }
    if (reported.has(name)) continue;
    reported.add(name);
    out.push(diagnostic({
      code: "namedSlot.duplicate",
      message: `Several 2D Named Slots are named '${name}'. Content for it goes into the first one`,
      severity: "warning",
      assetGuid: options.assetGuid,
      graphId: options.graphId,
    }));
  }
  return out;
}

/**
 * The Class's own member symbols as the stamped document has them (an override's or implementation's name and pins
 * are its declaration's), in place of the caller's, which it built from the saved documents.
 */
function withOwnStampedSymbols(
  members: readonly ClassMemberSymbol[] | undefined,
  content: SerializedGraph,
  options: ValidateSerializedGraphOptions,
): readonly ClassMemberSymbol[] | undefined {
  const classId = options.classId;
  if (!members || !classId || !content.members?.some((member) => member.overrides || member.implementsInterface)) return members;
  const own = classMemberSymbolsFromGraphs({ [classId]: content }, { parentOf: options.parentOf })
    .filter((symbol) => symbol.classId === classId && symbol.kind === "function");
  const ownIds = new Set(own.map((symbol) => symbol.id));
  return [...members.filter((symbol) => !(symbol.classId === classId && ownIds.has(symbol.id))), ...own];
}

export function validateSerializedGraph(
  authored: SerializedGraph | LogicGraph,
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  // Every check reads the document as the compiler does: with the current names of the members its nodes reference.
  const content = isLogicGraphPayload(authored)
    ? authored
    : stampMemberReferences(authored, {
      classId: options.classId, otherClassGraphs: options.otherClassGraphs, parentOf: options.parentOf, scriptInterfaces: options.scriptInterfaces,
    });
  const serialized = isLogicGraphPayload(content) ? undefined : content;
  const ctx = {
    assetGuid: options.assetGuid,
    // Without a hierarchy the Class's own lineage still judges Self's wires.
    hierarchy: options.hierarchy ?? (options.parentOf ? classHierarchyFromParentOf(options.parentOf) : undefined),
    classId: options.classId,
    members: serialized ? withOwnStampedSymbols(options.members, serialized, options) : options.members,
    animationGraph: options.animationGraph,
    knownClassIds: options.knownClassIds,
    classDisplayName: (classId: string) => options.classNames?.[classId] ?? classLabel(classId),
    // The graph panel, Play and the project compile check overrides and interface implementations alike: what the
    // caller does not pass is collected from the project's Classes and Script Interfaces.
    implementedInterfaces: options.implementedInterfaces ?? (serialized && options.scriptInterfaces && options.otherClassGraphs
      ? collectImplementedInterfaceContexts({
          graph: serialized, classId: options.classId, parentOf: options.parentOf, parentGraphs: options.otherClassGraphs,
          scriptInterfaces: options.scriptInterfaces,
        })
      : undefined),
    parentFunctionSignatures: options.parentFunctionSignatures ?? (options.classId && options.otherClassGraphs
      ? collectParentFunctionSignatures({ classId: options.classId, parentOf: options.parentOf, parentGraphs: withEngineClassGraphs(options.otherClassGraphs) })
      : undefined),
    knownGuids:
      options.knownGuids ??
      (options.enums || options.structs
        ? knownGuidsFromSchemas({
            enums: options.enums ?? {},
            structs: options.structs ?? {},
            dataDefinitions: options.dataDefinitions,
          })
        : undefined),
    enums: options.enums,
    structs: options.structs,
    dataDefinitions: options.dataDefinitions,
    materialDomains: options.materialDomains,
    attachedComponents: serialized
      ? attachedComponentsForGraph(serialized, options)
      : options.attachedComponents,
    eventTypeClassIds: options.eventTypeClassIds ?? engineEventTypeClassIds(),
    parentEventIds:
      options.parentEventIds ??
      (options.otherClassGraphs
        ? collectParentEventIds({
            classId: options.classId,
            parentOf: options.parentOf,
            parentGraphs: options.otherClassGraphs,
          })
        : undefined),
  };
  if (isLogicGraphPayload(content)) {
    // The editor's own checks, like validateGraphs, read wires through Reroutes as direct wires.
    const collapsed = [collapseReroutes(content)];
    return [
      ...bodyParseDiagnostics(validateGraphs([content], ctx, validateGraphsOptions(options, null)), options),
      ...hostLineageDiagnostics(collapsed, options),
      ...dataGraphDiagnostics(collapsed, options),
      ...globalEventDiagnostics(collapsed, options),
      ...saveFieldDiagnostics(collapsed, options),
      ...assetRegistryPathDiagnostics(collapsed, options),
      ...paletteColorDiagnostics(null, collapsed, options),
      ...warnDebugTierConsoleCommands(collapsed, { assetGuid: options.assetGuid }),
      ...warnReservedConsoleCommandNames(collapsed, { assetGuid: options.assetGuid }),
    ];
  }
  const typeOptions: HydrateGraphOptions = {
    dataAssets: options.dataAssets,
    inputAssets: options.inputAssets,
    enums: options.enums,
    storedEnumValues: true,
    structs: options.structs,
    dataDefinitions: options.dataDefinitions,
    // A Cast's Result kind follows the project Class hierarchy, as on the canvas.
    parentOf: options.parentOf,
    globalEvents: options.globalEvents,
    saveGameDefinition: options.saveGameDefinition,
    // Calls check against the functions and Custom Events they name, as the canvas shows them.
    classId: options.classId,
    otherClassGraphs: options.otherClassGraphs,
    scriptInterfaces: options.scriptInterfaces,
    // Spawn nodes check the inputs of the picked Class's Expose on Spawn variables, function graphs included.
    spawnVariables: spawnVariableLookup({
      classId: options.classId,
      members: content.members,
      otherClassGraphs: options.otherClassGraphs,
      parentOf: parentLookup(options.parentOf),
    }),
    // An Anim Graph Variable node's Value is the Enum of the variable it names, in function graphs too.
    animVariables: animVariableLookup({
      animGraphs: options.animGraphs,
      classId: options.classId,
      components: content.components,
      otherClassGraphs: options.otherClassGraphs,
      parentOf: parentLookup(options.parentOf),
    }),
  };
  const eventGraph = materializeLogicGraph(
    content,
    options.graphId,
    "event",
    typeOptions,
  );
  const graphs = [eventGraph];
  for (const [memberId, slice] of Object.entries(content.functionGraphs ?? {})) {
    graphs.push(
      materializeLogicGraph(
        { nodes: slice.nodes, edges: slice.edges },
        memberId,
        "function",
        typeOptions,
      ),
    );
  }
  const collapsed = graphs.map(collapseReroutes);
  return [
    ...bodyParseDiagnostics(validateGraphs(graphs, ctx, validateGraphsOptions(options, content)), options),
    ...pureLatentDiagnostics(content, options),
    ...codeOverrideLatentDiagnostics(content, options),
    ...missingParentDiagnostics(options, eventGraph.id),
    ...hostLineageDiagnostics(collapsed, options),
    ...dataGraphDiagnostics(collapsed, options),
    ...globalEventDiagnostics(collapsed, options),
    ...saveFieldDiagnostics(collapsed, options),
    ...enumMemberDiagnostics(content, graphs, options),
    ...assetRegistryPathDiagnostics(collapsed, options),
    ...paletteColorDiagnostics(content, collapsed, options),
    ...namedSlotDiagnostics(content, options),
    ...warnDebugTierConsoleCommands(collapsed, { assetGuid: options.assetGuid }),
    ...warnReservedConsoleCommandNames(collapsed, { assetGuid: options.assetGuid }),
  ];
}

type LatentCalls = () => { latent: ReturnType<typeof editorLatentFunctions>; parentOf: (id: string) => string | null | undefined };

/** Whether a node of this type and `data` is a Call, of a function, its parent's version or an interface method, that waits. */
function callWaits(typeId: string, data: Record<string, unknown>, options: ValidateSerializedGraphOptions, latentCalls: LatentCalls): boolean {
  if (typeId === CALL_INTERFACE) return isLatentInterfaceMethod(calledInterfaceMethod(data), latentCalls().latent);
  const parent = typeId === CALL_PARENT_FUNCTION_NODE_ID;
  if ((!parent && typeId !== "functions.call") || data.pure === true) return false;
  const named = parent ? data.parentClassId : data.classId, calledClass = typeof named === "string" && named.trim() ? named.trim() : options.classId ?? "Object";
  const { latent, parentOf } = latentCalls();
  return isLatentFunctionKey(calledClass, String(data.functionName ?? ""), latent, parentOf);
}

/** The nodes of function `fnId` that wait: latent nodes, an `async` Execute Script, and Calls of functions and interface methods that wait. */
function waitingNodesOf(
  content: SerializedGraph,
  fnId: string,
  options: ValidateSerializedGraphOptions,
  latentCalls: LatentCalls,
): Array<SerializedGraph["nodes"][number]> {
  const registry = defaultNodeRegistry();
  return (content.functionGraphs?.[fnId]?.nodes ?? []).filter((node) => {
    const typeId = typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type;
    if (registry.get(typeId)?.latent === true) return true;
    if (typeId === "debug.executeScript" && node.data.async === true) return true;
    return callWaits(typeId, node.data, options, latentCalls);
  });
}

/** The latent function analysis of `content`'s Class, made on first use. */
function lazyLatentCalls(content: SerializedGraph, options: ValidateSerializedGraphOptions) {
  let made: ReturnType<LatentCalls> | null = null;
  return () => {
    if (made) return made;
    const parentOf = parentLookup(options.parentOf);
    const latent = editorLatentFunctions(defaultNodeRegistry(), {
      classId: options.classId ?? "Object",
      graph: content,
      otherClassGraphs: options.otherClassGraphs,
      parentOf,
    });
    return made = { latent, parentOf };
  };
}

/** The member id prefix of a Code class's methods in its header (`code:<method>`). */
const CODE_MEMBER_ID_PREFIX = "code:";

/**
 * `member.override_latent` (warning, at each waiting node): an override of a Code method that is not `async` waits. The
 * Code's own calls of the method then get a Promise instead of its result, as the method's callers in Code do not
 * await it. An `async` method is awaited, and a graph's Call waits for the override either way.
 */
function codeOverrideLatentDiagnostics(
  content: SerializedGraph,
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const latentCalls = lazyLatentCalls(content, options);
  for (const fn of content.members ?? []) {
    const overrides = fn.kind === "function" ? fn.overrides : undefined;
    if (!overrides?.memberId.startsWith(CODE_MEMBER_ID_PREFIX)) continue;
    const declaration = options.otherClassGraphs?.[overrides.classId]?.members
      ?.find((member) => member.kind === "function" && member.id === overrides.memberId);
    if (!declaration || declaration.async === true) continue;
    const method = overrides.memberId.slice(CODE_MEMBER_ID_PREFIX.length);
    for (const node of waitingNodesOf(content, fn.id, options, latentCalls)) {
      out.push(diagnostic({
        code: "member.override_latent",
        severity: "warning",
        message: `${fn.name} overrides ${overrides.classId}'s ${method}, which is not async, but this node waits, so Code calling ${method} gets a Promise instead of its result. Make ${method} async in ${overrides.classId}'s code, or remove the wait`,
        assetGuid: options.assetGuid,
        graphId: fn.id,
        nodeId: node.id,
      }));
    }
  }
  return out;
}

/**
 * A Pure function runs inside the expression that reads its outputs, so it
 * cannot wait: every node in its graph that waits (directly, or as a Call of
 * a function that does) is an error.
 */
function pureLatentDiagnostics(
  content: SerializedGraph,
  options: ValidateSerializedGraphOptions,
): Diagnostic[] {
  const pureFunctions = (content.members ?? []).filter(
    (member) => member.kind === "function" && member.pure === true,
  );
  if (pureFunctions.length === 0) return [];
  const latentCalls = lazyLatentCalls(content, options);
  const out: Diagnostic[] = [];
  for (const fn of pureFunctions) {
    for (const node of waitingNodesOf(content, fn.id, options, latentCalls)) {
      out.push(diagnostic({
        code: "function.pure_latent",
        message: `Pure function "${fn.name}" cannot wait. Remove this latent node or turn off Pure.`,
        assetGuid: options.assetGuid,
        graphId: fn.id,
        nodeId: node.id,
      }));
    }
  }
  return out;
}

export function projectHasBlockingErrors(
  diagnostics: readonly Diagnostic[],
): boolean {
  return hasBlockingErrors(diagnostics);
}

export { defaultNodeRegistry };
