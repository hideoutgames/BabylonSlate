import { ANIM_POSE_CLIP_PICK, animPoseClipPatch, animPoseNodePropertyRows } from "../lib/anim-pose-inspector";
import type { SerializedGraph } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { pinDefaultPropertyKey } from "@haptic/scripting";
import {
  assetPickerAllowedTypes,
  connectedEnumGuidFromSerialized,
  containerConstructorPropertyRows,
  dataNodePathOptions,
  dataNodePropertyRows,
  enumNodePropertyRows,
  graphDataLiteralField,
  inputEventPropertyRows,
  inputTypeAssetTypes,
  inspectorLiteralPinDefaults,
  logNodePropertyRows,
  nodePreloadPropertyRows,
  nodeStatePropertyRows,
  numericOperandPropertyRows,
  pinDefaultPropertyRows,
  sequencePropertyRows,
  structNodePropertyRows,
  tagNodePropertyRows,
} from "../lib/graph-inspector";
import { dataGraphAssetPickPatch } from "../lib/data-graph";
import { numericOperands } from "@haptic/scripting-nodes";
import { edgesIntoNodeThroughKnots, isRerouteNode } from "../lib/reroute-wires";
import { timelineProxyPickerRows, type TimelineScriptClipAsset } from "../lib/timeline-script-catalog";
import type { InspectorCatalogs } from "./use-inspector-catalogs";

type GraphNode = SerializedGraph["nodes"][number];

/** The pin whose default the Class picker fills, and the base Class it allows. */
export type ClassPinPick = { pinId: string; constraintClassId: string };
/** The pin whose default the asset picker fills, and the asset types it allows. */
export type AssetPinPick = { pinId: string; assetType: string; allowedTypes: string[] };

/** A node's Inspector PropertyGrid sections, in the order the Inspector shows them. */
export const GRAPH_NODE_ROW_SECTIONS = [
  { section: "inputEvent", testId: "inspector-input-event" },
  { section: "timelineProxy", testId: "inspector-timeline-proxy" },
  { section: "log", testId: "inspector-log-properties" },
  { section: "nodeState", testId: "inspector-node-state" },
  { section: "preload", testId: "inspector-preload" },
  { section: "enum", testId: "inspector-enum-properties" },
  { section: "struct", testId: "inspector-struct-properties" },
  { section: "data", testId: "inspector-data-properties" },
  { section: "containerConstructor", testId: "inspector-container-constructor" },
  { section: "numericOperands", testId: "inspector-numeric-operands" },
  { section: "sequence", testId: "inspector-sequence" },
  { section: "tagCases", testId: "inspector-tag-cases" },
  { section: "animPose", testId: "inspector-anim-pose" },
] as const;

export type GraphNodeRowSection = (typeof GRAPH_NODE_ROW_SECTIONS)[number]["section"];

export interface GraphNodeRowsEnv {
  graph: SerializedGraph;
  inspectGraph: SerializedGraph | null;
  hydratedInspectGraph: SerializedGraph | null;
  catalogs: Pick<
    InspectorCatalogs,
    "dataAssets" | "enumMembers" | "extensionAssetTypes" | "objectClassEntries" | "pickerAssets" | "typeCatalog" | "typeSchemas"
  >;
  tags: ReadonlyArray<{ id: number; path: string }>;
  /** A Timeline Proxy node's clip asset. */
  proxyClip: TimelineScriptClipAsset | undefined;
  /** Merges a patch into this node's data. */
  updateNodeData: (patch: Record<string, unknown>) => void;
  onPickClass: (pick: ClassPinPick) => void;
  onPickAsset: (pick: AssetPinPick) => void;
  /** In an Animation Graph state graph: its Skeleton's bones and its saved cached poses. */
  animPose?: { bones: readonly string[]; cachedPoses: readonly string[] };
}

/**
 * Everything a graph node's details build from the node: its PropertyGrid
 * sections, its pin Defaults (each keyed by pin id, pin type and row, so a
 * multi-selection shares only same-id, same-type pins), the defaults shown by
 * custom fields, and what a Class or asset pick writes for a pin.
 */
/** `graph` with the wires into `nodeId` leaving their real sources, for reading a wired enum's type. */
function enumSourceGraph(graph: SerializedGraph, nodeId: string): SerializedGraph {
  return { ...graph, edges: [...edgesIntoNodeThroughKnots(graph, nodeId)] };
}

/**
 * A numeric operator's shown operand types are derived from its wires, and the saved node may
 * not hold them yet: every edit saves them with the patch, so it never reverts them.
 */
function withNumericOperandTypes(node: GraphNode, update: (patch: Record<string, unknown>) => void) {
  const operands = numericOperands(node.type);
  if (operands.length === 0) return update;
  const shown: Record<string, unknown> = {};
  for (const operand of operands) {
    shown[operand.property] = node.data[operand.property];
    shown[pinDefaultPropertyKey(operand.pinId)] = node.data[pinDefaultPropertyKey(operand.pinId)];
  }
  return (patch: Record<string, unknown>) => update({ ...shown, ...patch });
}

export function graphNodeInspectorRows(node: GraphNode, env: GraphNodeRowsEnv) {
  const { graph, inspectGraph, hydratedInspectGraph, catalogs } = env;
  const updateNodeData = withNumericOperandTypes(node, env.updateNodeData);
  const { dataAssets, enumMembers, objectClassEntries, pickerAssets, typeCatalog, typeSchemas } = catalogs;
  // Wires into this node are read through Reroute knots, as they compile: an input fed only by a
  // knot that nothing feeds reads its literal.
  const edges = edgesIntoNodeThroughKnots(inspectGraph ?? graph, node.id);
  const dataPinWired = (pinId: string) =>
    edges.some((edge) => edge.target === node.id && edge.targetHandle === pinId);
  // A knot has no settings: it carries whatever its wire carries.
  const knot = isRerouteNode(node);
  const literalDefaults = knot
    ? []
    : inspectorLiteralPinDefaults(node, edges, (hydratedInspectGraph ?? inspectGraph)?.nodes);
  const pathDefaults = literalDefaults.flatMap((entry) => {
    const options = dataNodePathOptions(node.type, entry.pinId, node.data, dataAssets, dataPinWired);
    return options ? [{ ...options, pin: entry }] : [];
  });
  const dataLiteralDefaults = literalDefaults.filter((entry) => graphDataLiteralField(entry, typeSchemas));
  const mapping = {
    enumMembers,
    classEntries: objectClassEntries,
    onPickClass: (pinId: string, constraintClassId: string) => env.onPickClass({ pinId, constraintClassId }),
    assetEntries: pickerAssets.map((asset) => ({ id: asset.guid, name: asset.name, type: asset.type, path: asset.path })),
    onPickAsset: (pinId: string, assetType: string) =>
      env.onPickAsset({ pinId, assetType, allowedTypes: assetPickerAllowedTypes(assetType) }),
    schemas: typeSchemas,
    inputAssetTypes: inputTypeAssetTypes(node.type),
    extensionAssetTypes: catalogs.extensionAssetTypes,
  };
  const pinDefaults: PropertyRow[] = [];
  const pinDefaultKeys = new Map<PropertyRow, string>();
  for (const entry of literalDefaults) {
    if (graphDataLiteralField(entry, typeSchemas)) continue;
    if (pathDefaults.some((path) => path.pin.pinId === entry.pinId)) continue;
    if ((node.type === "input.actionEvent" || node.type === "input.axisEvent") && entry.pinId === "binding") continue;
    const type = JSON.stringify(entry.type);
    for (const row of pinDefaultPropertyRows([entry], updateNodeData, mapping)) {
      pinDefaultKeys.set(row, `${entry.pinId}\u0000${type}\u0000${row.id}`);
      pinDefaults.push(row);
    }
  }
  /** A Structure field inside a pin default writes through its own row, not as a pin. */
  const nestedPinDefaultRow = (rowId: string) =>
    literalDefaults.some((entry) => entry.pinId === rowId)
      ? undefined
      : pinDefaults.find((row) => row.id === rowId);

  const sections: Record<GraphNodeRowSection, PropertyRow[]> = {
    inputEvent: inputEventPropertyRows(node.type, node.data, updateNodeData, mapping.assetEntries, dataPinWired(node.type === "input.getAxisValue" ? "input" : "binding")),
    timelineProxy: timelineProxyPickerRows(node.type, node.data, env.proxyClip, updateNodeData),
    log: node.type === "debug.log" ? logNodePropertyRows(node.data, updateNodeData) : [],
    // A knot is compiled away, so it has no state.
    nodeState: knot ? [] : nodeStatePropertyRows(node.type, node.data, updateNodeData),
    preload: nodePreloadPropertyRows(node.type, node.data, updateNodeData),
    enum: node.type.startsWith("enum.")
      ? enumNodePropertyRows(node.type, node.data, updateNodeData, {
          enums: typeCatalog.enums,
          // The wire lives in the graph being inspected (event or function).
          typeSelectDisabled: Boolean(
            connectedEnumGuidFromSerialized(enumSourceGraph(hydratedInspectGraph ?? inspectGraph ?? graph, node.id), node.id),
          ),
        })
      : [],
    struct: structNodePropertyRows(node.type, node.data, updateNodeData, typeCatalog.structures, typeCatalog.dataDefinitions),
    data: dataNodePropertyRows(node.type, node.data, updateNodeData, typeCatalog.dataDefinitions),
    containerConstructor: containerConstructorPropertyRows(node.type, node.data, updateNodeData),
    numericOperands: numericOperandPropertyRows(node.type, node.data, updateNodeData, dataPinWired),
    sequence: sequencePropertyRows(node.type, node.data, updateNodeData),
    tagCases: tagNodePropertyRows(node.type, node.data, updateNodeData, env.tags),
    animPose: animPoseNodePropertyRows(node.type, node.data, updateNodeData, {
      assetEntries: mapping.assetEntries,
      onPickClip: (assetType) => env.onPickAsset({ pinId: ANIM_POSE_CLIP_PICK, assetType, allowedTypes: [assetType] }),
      bones: env.animPose?.bones,
      cachedPoses: env.animPose?.cachedPoses,
    }),
  };

  return {
    sections,
    pinDefaults,
    pinDefaultKeys,
    literalDefaults,
    pathDefaults,
    dataLiteralDefaults,
    /** Write a Class picked for `pinId`'s default. */
    pickClass: (pinId: string, classId: string) => {
      const nested = nestedPinDefaultRow(pinId);
      if (nested?.kind === "asset") nested.onChange(classId);
      else updateNodeData({ [pinDefaultPropertyKey(pinId)]: classId });
    },
    /** Write an asset picked (or None) for `pinId`'s default. */
    pickAsset: (pinId: string, guid: string | null) => {
      // A pose node's clip is its own setting, not a pin default.
      if (pinId === ANIM_POSE_CLIP_PICK) {
        updateNodeData(animPoseClipPatch(guid));
        return;
      }
      const nested = nestedPinDefaultRow(pinId);
      if (nested?.kind === "asset") nested.onChange(guid ?? "");
      else updateNodeData(dataGraphAssetPickPatch(node.type, pinId, guid, dataAssets, node.data, dataPinWired));
    },
  };
}
