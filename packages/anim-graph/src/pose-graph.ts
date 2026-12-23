import type { SerializedGraph } from "@haptic/core";
import { normalizeAnimBranchFilters, type AnimAdditiveBase, type AnimBranchFilter } from "@haptic/core";
import { parseAnimClipEvents, type AnimClipEvent } from "./events";
import { parseAnimClipRootMotion, type AnimClipRootMotion } from "./root-motion";

type SerializedGraphNode = SerializedGraph["nodes"][number];

/**
 * Pose graphs: each state's graph, ending in its Output Pose (3D) or Output Frame (2D). Pose and frame wires are read
 * here as structure; data inputs (Play Rate, Alpha, Active) come from a compiled pose-data module, or from the value
 * stored on the node when the input is unwired.
 */

export const ANIM_POSE_OUTPUT_TYPE = "anim.pose.output";
export const ANIM_POSE_SEQUENCE_PLAYER_TYPE = "anim.pose.sequencePlayer";
export const ANIM_POSE_SEQUENCE_EVALUATOR_TYPE = "anim.pose.sequenceEvaluator";
export const ANIM_POSE_BLEND_TYPE = "anim.pose.blend";
export const ANIM_POSE_BLEND_BY_BOOL_TYPE = "anim.pose.blendByBool";
export const ANIM_POSE_BLEND_BY_INT_TYPE = "anim.pose.blendByInt";
export const ANIM_POSE_BLEND_SPACE_PLAYER_TYPE = "anim.pose.blendSpacePlayer";
export const ANIM_POSE_LAYERED_BLEND_TYPE = "anim.pose.layeredBlendPerBone";
export const ANIM_POSE_APPLY_ADDITIVE_TYPE = "anim.pose.applyAdditive";
/** Slots: where Play Slot Animation shows a one-shot over the Source pose (3D) or frame (2D). */
export const ANIM_POSE_SLOT_TYPE = "anim.pose.slot";
export const ANIM_FRAME_SLOT_TYPE = "anim.frame.slot";
export const ANIM_POSE_SAVE_CACHED_TYPE = "anim.pose.saveCachedPose";
export const ANIM_POSE_USE_CACHED_TYPE = "anim.pose.useCachedPose";
/** Skeletal controls change bones of the pose they take; they draw in the amber control colour. */
export const ANIM_CONTROL_TRANSFORM_BONE_TYPE = "anim.control.transformBone";
export const ANIM_CONTROL_LOOK_AT_TYPE = "anim.control.lookAt";
export const ANIM_CONTROL_TWO_BONE_IK_TYPE = "anim.control.twoBoneIk";
export const ANIM_CONTROL_SPRING_BONES_TYPE = "anim.control.springBones";
export const ANIM_CONTROL_FOOT_PLACEMENT_TYPE = "anim.control.footPlacement";
export const ANIM_FRAME_OUTPUT_TYPE = "anim.frame.output";
export const ANIM_FRAME_PLAYER_TYPE = "anim.frame.spritePlayer";
export const ANIM_FRAME_SELECT_BY_BOOL_TYPE = "anim.frame.selectByBool";
export const ANIM_FRAME_SELECT_BY_INT_TYPE = "anim.frame.selectByInt";
export const ANIM_FRAME_FLIP_TYPE = "anim.frame.flip";
export const ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE = "anim.frame.spriteBlendSpacePlayer";

/** The protected output node every pose graph has, under this id. */
export const ANIM_POSE_OUTPUT_NODE_ID = "output";

export type AnimPoseDimension = "3d" | "2d";

export function poseOutputType(dimension: AnimPoseDimension): string {
  return dimension === "3d" ? ANIM_POSE_OUTPUT_TYPE : ANIM_FRAME_OUTPUT_TYPE;
}

export function posePlayerType(dimension: AnimPoseDimension): string {
  return dimension === "3d" ? ANIM_POSE_SEQUENCE_PLAYER_TYPE : ANIM_FRAME_PLAYER_TYPE;
}

export function isPoseOutputType(type: string): boolean {
  return type === ANIM_POSE_OUTPUT_TYPE || type === ANIM_FRAME_OUTPUT_TYPE;
}

/** Nodes that play a clip and keep their own time. */
export function isPosePlayerType(type: string): boolean {
  return type === ANIM_POSE_SEQUENCE_PLAYER_TYPE || type === ANIM_FRAME_PLAYER_TYPE;
}

/** Nodes that name a clip asset: players and the Sequence Evaluator. */
export function isPoseClipNodeType(type: string): boolean {
  return isPosePlayerType(type) || type === ANIM_POSE_SEQUENCE_EVALUATOR_TYPE;
}

/** Blend Space Players: the 3D one, which blends its samples, and the 2D one, which plays the nearest. */
export function isBlendSpacePlayerType(type: string): boolean {
  return type === ANIM_POSE_BLEND_SPACE_PLAYER_TYPE || type === ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE;
}

/** Nodes that keep their own time, which a state's facts can follow: players and Blend Space Players. */
export function isPoseTimeSourceType(type: string): boolean {
  return isPosePlayerType(type) || isBlendSpacePlayerType(type);
}

/** Nodes that name an asset (a clip or a Blend Space), which load with the graph. */
export function isPoseAssetNodeType(type: string): boolean {
  return isPoseClipNodeType(type) || isBlendSpacePlayerType(type);
}

const PINS_EMPTY: readonly string[] = Object.freeze([]);
const PINS_POSE: readonly string[] = Object.freeze(["pose"]);
const PINS_FRAME: readonly string[] = Object.freeze(["frame"]);
const PINS_SOURCE: readonly string[] = Object.freeze(["source"]);
const PINS_SOURCE_POSE: readonly string[] = Object.freeze(["sourcePose"]);
const PINS_AB: readonly string[] = Object.freeze(["a", "b"]);
const PINS_BASE_ADDITIVE: readonly string[] = Object.freeze(["base", "additive"]);
const PINS_TRUE_FALSE_POSE: readonly string[] = Object.freeze(["truePose", "falsePose"]);
const PINS_TRUE_FALSE_FRAME: readonly string[] = Object.freeze(["trueFrame", "falseFrame"]);
const PINS_LAYERED_BY_COUNT: Array<readonly string[] | undefined> = [];
const PINS_POSE_INT_BY_COUNT: Array<readonly string[] | undefined> = [];
const PINS_FRAME_INT_BY_COUNT: Array<readonly string[] | undefined> = [];

/** The pose (or frame) inputs of a node type, in order; `count` is a Blend Poses by Int / Select by Int's or a Layered Blend per Bone's. */
export function poseInputPins(type: string, count?: unknown): readonly string[] {
  switch (type) {
    case ANIM_POSE_LAYERED_BLEND_TYPE: {
      const n = layeredBlendInputCount(count);
      let pins = PINS_LAYERED_BY_COUNT[n];
      if (!pins) {
        const list = ["basePose"];
        for (let i = 0; i < n; i++) list.push(`blendPose${i}`);
        pins = PINS_LAYERED_BY_COUNT[n] = Object.freeze(list);
      }
      return pins;
    }
    case ANIM_POSE_SAVE_CACHED_TYPE:
    case ANIM_POSE_OUTPUT_TYPE:
      return PINS_POSE;
    case ANIM_POSE_APPLY_ADDITIVE_TYPE:
      return PINS_BASE_ADDITIVE;
    case ANIM_POSE_SLOT_TYPE:
    case ANIM_FRAME_SLOT_TYPE:
      return PINS_SOURCE;
    case ANIM_CONTROL_TRANSFORM_BONE_TYPE:
    case ANIM_CONTROL_LOOK_AT_TYPE:
    case ANIM_CONTROL_TWO_BONE_IK_TYPE:
    case ANIM_CONTROL_SPRING_BONES_TYPE:
    case ANIM_CONTROL_FOOT_PLACEMENT_TYPE:
      return PINS_SOURCE_POSE;
    case ANIM_FRAME_OUTPUT_TYPE:
    case ANIM_FRAME_FLIP_TYPE:
      return PINS_FRAME;
    case ANIM_POSE_BLEND_TYPE:
      return PINS_AB;
    case ANIM_POSE_BLEND_BY_BOOL_TYPE:
      return PINS_TRUE_FALSE_POSE;
    case ANIM_FRAME_SELECT_BY_BOOL_TYPE:
      return PINS_TRUE_FALSE_FRAME;
    case ANIM_POSE_BLEND_BY_INT_TYPE: {
      const n = inputCount(count);
      let pins = PINS_POSE_INT_BY_COUNT[n];
      if (!pins) {
        const list: string[] = [];
        for (let i = 0; i < n; i++) list.push(`pose${i}`);
        pins = PINS_POSE_INT_BY_COUNT[n] = Object.freeze(list);
      }
      return pins;
    }
    case ANIM_FRAME_SELECT_BY_INT_TYPE: {
      const n = inputCount(count);
      let pins = PINS_FRAME_INT_BY_COUNT[n];
      if (!pins) {
        const list: string[] = [];
        for (let i = 0; i < n; i++) list.push(`frame${i}`);
        pins = PINS_FRAME_INT_BY_COUNT[n] = Object.freeze(list);
      }
      return pins;
    }
    default:
      return PINS_EMPTY;
  }
}

function inputCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) ? Math.max(2, Math.min(16, Math.round(count))) : 2;
}

/** A Layered Blend per Bone's blend inputs (its `count`): 1 to 16. */
export function layeredBlendInputCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) ? Math.max(1, Math.min(16, Math.round(count))) : 1;
}

const layeredBlendFilterCache = new WeakMap<
  SerializedGraphNode,
  { count: number; layers: unknown; filters: AnimBranchFilter[][] }
>();

/** Each blend input's branch filters, as stored on a Layered Blend per Bone (`layers[i].branches`). */
export function layeredBlendFilters(node: SerializedGraphNode): AnimBranchFilter[][] {
  const count = layeredBlendInputCount(node.data.count);
  const layersRaw = node.data.layers;
  const cached = layeredBlendFilterCache.get(node);
  if (cached && cached.count === count && cached.layers === layersRaw) return cached.filters;
  const layers = Array.isArray(layersRaw) ? layersRaw : [];
  const filters = Array.from({ length: count }, (_, index) => {
    const layer = layers[index] as { branches?: unknown } | undefined;
    return normalizeAnimBranchFilters(layer?.branches);
  });
  layeredBlendFilterCache.set(node, { count, layers: layersRaw, filters });
  return filters;
}

/** Skeletal controls: nodes that change bones of the pose they take, each naming the bone it changes. */
export function isSkeletalControlType(type: string): boolean {
  return type === ANIM_CONTROL_TRANSFORM_BONE_TYPE || type === ANIM_CONTROL_LOOK_AT_TYPE ||
    type === ANIM_CONTROL_TWO_BONE_IK_TYPE || type === ANIM_CONTROL_SPRING_BONES_TYPE || type === ANIM_CONTROL_FOOT_PLACEMENT_TYPE;
}

export function isSlotNodeType(type: string): boolean {
  return type === ANIM_POSE_SLOT_TYPE || type === ANIM_FRAME_SLOT_TYPE;
}

/** The slot a Slot node shows, trimmed; `DefaultSlot` when it names none. */
export function slotNodeName(node: SerializedGraphNode): string {
  const name = typeof node.data.slotName === "string" ? node.data.slotName.trim() : "";
  return name || "DefaultSlot";
}

/** The name a Save Cached Pose stores under, or a Use Cached Pose reads, trimmed. */
export function cachedPoseName(node: SerializedGraphNode): string {
  return typeof node.data.name === "string" ? node.data.name.trim() : "";
}

/** A Save or Use Cached Pose node's title, with the name it saves or reads: `Use Cached Pose Locomotion`. */
export function cachedPoseNodeTitle(type: string, name: string): string {
  const base = type === ANIM_POSE_SAVE_CACHED_TYPE ? "Save Cached Pose" : "Use Cached Pose";
  return name ? `${base} ${name}` : base;
}

export interface PoseGraphIndex {
  nodes: Map<string, SerializedGraphNode>;
  /** Incoming pose wires per target node: `targetNodeId -> (pinId -> sourceNode)`. */
  inputsByNode: Map<string, Map<string, SerializedGraphNode>>;
  /** The output node, or undefined in a graph that lost it. */
  output: SerializedGraphNode | undefined;
}

const poseIndexes = new WeakMap<SerializedGraph, PoseGraphIndex>();

/** Derived once per graph object; graphs are replaced, never mutated. */
export function poseGraphIndex(graph: SerializedGraph): PoseGraphIndex {
  let index = poseIndexes.get(graph);
  if (!index) {
    const nodes = new Map<string, SerializedGraphNode>();
    let output: SerializedGraphNode | undefined;
    for (let i = 0; i < graph.nodes.length; i++) {
      const node = graph.nodes[i]!;
      nodes.set(node.id, node);
      if (!output && isPoseOutputType(node.type)) output = node;
    }
    const inputsByNode = new Map<string, Map<string, SerializedGraphNode>>();
    for (let i = 0; i < graph.edges.length; i++) {
      const edge = graph.edges[i]!;
      const target = nodes.get(edge.target);
      const source = nodes.get(edge.source);
      if (!target || !source || !edge.targetHandle) continue;
      if (!poseInputPins(target.type, target.data.count).includes(edge.targetHandle)) continue;
      let byPin = inputsByNode.get(edge.target);
      if (!byPin) inputsByNode.set(edge.target, (byPin = new Map()));
      byPin.set(edge.targetHandle, source);
    }
    index = { nodes, inputsByNode, output };
    poseIndexes.set(graph, index);
  }
  return index;
}

export function poseInputSource(index: PoseGraphIndex, nodeId: string, pin: string): SerializedGraphNode | undefined {
  return index.inputsByNode.get(nodeId)?.get(pin);
}

/** A node's stored value for a data input (`default:<pin>`), else `fallback`. */
export function poseNodeDefault<T>(node: SerializedGraphNode, pin: string, fallback: T): T {
  const value = node.data[`default:${pin}`];
  if (typeof fallback === "number") return (typeof value === "number" && Number.isFinite(value) ? value : fallback) as T;
  if (typeof fallback === "boolean") return (typeof value === "boolean" ? value : fallback) as T;
  return (value ?? fallback) as T;
}

/** The clip a player or Sequence Evaluator names, as stored on the node. */
export interface PoseClipData {
  assetGuid: string;
  /** Filled from the Animation asset at load (`resolveAnimGraphClips`); empty for a Sprite Animation. */
  clipName: string;
  durationMs: number;
  loop: boolean;
}

const clipEvents = new WeakMap<SerializedGraphNode, readonly AnimClipEvent[]>();

/** A player's clip events, as resolution copied them onto the node; parsed once per node object (never mutated). */
export function poseClipEvents(node: SerializedGraphNode): readonly AnimClipEvent[] {
  let events = clipEvents.get(node);
  if (!events) {
    events = parseAnimClipEvents(node.data.events);
    clipEvents.set(node, events);
  }
  return events;
}

const clipRootMotion = new WeakMap<SerializedGraphNode, AnimClipRootMotion | null>();

/** A player's clip root motion, as resolution copied it onto the node; parsed once per node object. */
export function poseClipRootMotion(node: SerializedGraphNode): AnimClipRootMotion | undefined {
  let motion = clipRootMotion.get(node);
  if (motion === undefined) {
    motion = parseAnimClipRootMotion(node.data.rootMotion) ?? null;
    clipRootMotion.set(node, motion);
  }
  return motion ?? undefined;
}

const clipDataCache = new WeakMap<SerializedGraphNode, PoseClipData>();

export function poseClipData(node: SerializedGraphNode): PoseClipData {
  let cached = clipDataCache.get(node);
  if (!cached) {
    const data = node.data;
    const durationMs = typeof data.durationMs === "number" && Number.isFinite(data.durationMs) && data.durationMs > 0
      ? data.durationMs
      : 1000;
    cached = {
      assetGuid: typeof data.assetGuid === "string" ? data.assetGuid : "",
      clipName: typeof data.clipName === "string" ? data.clipName : "",
      durationMs,
      loop: data.loop !== false,
    };
    clipDataCache.set(node, cached);
  }
  return cached;
}

/**
 * The player a state's facts follow (its time, length and loop): reached from the output through the first pose
 * input of each node on the way. Null when that path ends without one.
 */
const primaryPlayers = new WeakMap<SerializedGraph, SerializedGraphNode | null>();

export function primaryPosePlayer(graph: SerializedGraph): SerializedGraphNode | null {
  let player = primaryPlayers.get(graph);
  if (player === undefined) {
    player = findPrimaryPosePlayer(graph);
    primaryPlayers.set(graph, player);
  }
  return player;
}

function findPrimaryPosePlayer(graph: SerializedGraph): SerializedGraphNode | null {
  const index = poseGraphIndex(graph);
  let node = index.output;
  const seen = new Set<string>();
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    if (isPoseTimeSourceType(node.type)) return node;
    let next: SerializedGraphNode | undefined;
    for (const pin of poseInputPins(node.type, node.data.count)) {
      next = poseInputSource(index, node.id, pin);
      if (next) break;
    }
    node = next;
  }
  return null;
}

/**
 * A state graph that is a single player wired to the output, which the state Inspector edits directly (Animation,
 * Speed, Loop). Null for any other graph.
 */
export function singlePlayerOf(graph: SerializedGraph): SerializedGraphNode | null {
  const posed = graph.nodes.filter((node) =>
    node.type.startsWith("anim.pose.") || node.type.startsWith("anim.frame.") || node.type.startsWith("anim.control."));
  if (posed.length !== 2) return null;
  const player = primaryPosePlayer(graph);
  return player && isPosePlayerType(player.type) && posed.includes(player) ? player : null;
}

/** A Blend Space axis as a Blend Space Player plays it. */
export interface BlendSpaceNodeAxis {
  min: number;
  max: number;
  wrap: boolean;
  smoothingSeconds: number;
}

/** A Blend Space sample with its Animation's clip, filled at load (`resolveAnimGraphClips`). */
export interface BlendSpaceNodeSample {
  animationGuid: string;
  clipName: string;
  durationMs: number;
  x: number;
  y: number;
  rateScale: number;
  /** Its Animation's (or Sprite Animation's) events; absent when it has none. */
  events?: readonly AnimClipEvent[];
  /** Its Animation's additive base, when the Animation is additive (`resolvedClipAdditive`). */
  additive?: ResolvedClipAdditive;
  /** Its Animation's root motion, when it has any. */
  rootMotion?: AnimClipRootMotion;
}

/**
 * An additive Animation's base pose as resolution stores it on a clip node (`data.additive`) or a Blend Space sample:
 * the rest pose, or a clip at a normalised time (the Animation's own first frame, or its base Animation's frame).
 */
export type ResolvedClipAdditive = { base: "restPose" } | ({ base: "clip" } & AnimAdditiveBase);

const REST_POSE_ADDITIVE: ResolvedClipAdditive = Object.freeze({ base: "restPose" });
const resolvedAdditiveCache = new WeakMap<object, ResolvedClipAdditive | null>();

/** A resolved additive base, as stored; undefined for a clip that is not additive. */
export function parseResolvedClipAdditive(value: unknown): ResolvedClipAdditive | undefined {
  if (!value || typeof value !== "object") return undefined;
  let cached = resolvedAdditiveCache.get(value);
  if (cached !== undefined) return cached ?? undefined;
  const record = value as Record<string, unknown>;
  if (record.base === "restPose") {
    cached = REST_POSE_ADDITIVE;
  } else if (record.base !== "clip" || typeof record.clipAssetGuid !== "string" || !record.clipAssetGuid) {
    cached = null;
  } else {
    const time = typeof record.normalisedTime === "number" && Number.isFinite(record.normalisedTime) ? record.normalisedTime : 0;
    cached = {
      base: "clip",
      clipAssetGuid: record.clipAssetGuid,
      clipName: typeof record.clipName === "string" ? record.clipName : "",
      normalisedTime: Math.min(1, Math.max(0, time)),
    };
  }
  resolvedAdditiveCache.set(value, cached);
  return cached ?? undefined;
}

/** The Blend Space a Blend Space Player names, as `resolveAnimGraphClips` stores it on the node. */
export interface BlendSpaceNodeData {
  axes: BlendSpaceNodeAxis[];
  samples: BlendSpaceNodeSample[];
  /** A Sprite Blend Space's: how much nearer (in grid widths) another sample must be to take over. */
  hysteresis?: number;
  /** A Sprite Blend Space's: whether the next sample goes on from the cycle's position (else from its start). */
  keepTime?: boolean;
  /** A Blend Space's: which samples' events fire (the heaviest's by default). */
  eventMode?: "highestWeight" | "all" | "none";
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** The node's resolved Blend Space; no axes and no samples before it resolves. */
export function blendSpaceNodeData(node: SerializedGraphNode): BlendSpaceNodeData {
  const raw = node.data.blendSpace;
  if (!raw || typeof raw !== "object") return { axes: [], samples: [] };
  const record = raw as Record<string, unknown>;
  const axes = (Array.isArray(record.axes) ? record.axes : []).slice(0, 2).map((entry): BlendSpaceNodeAxis => {
    const axis = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const min = finiteNumber(axis.min, 0);
    const max = finiteNumber(axis.max, min + 1);
    return { min, max: max > min ? max : min + 1, wrap: axis.wrap === true, smoothingSeconds: Math.max(0, finiteNumber(axis.smoothingSeconds, 0)) };
  });
  const samples = (Array.isArray(record.samples) ? record.samples : []).flatMap((entry): BlendSpaceNodeSample[] => {
    const sample = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    if (typeof sample.animationGuid !== "string" || !sample.animationGuid) return [];
    const durationMs = finiteNumber(sample.durationMs, 1000);
    const rateScale = finiteNumber(sample.rateScale, 1);
    return [{
      animationGuid: sample.animationGuid,
      clipName: typeof sample.clipName === "string" ? sample.clipName : "",
      durationMs: durationMs > 0 ? durationMs : 1000,
      x: finiteNumber(sample.x, 0),
      y: finiteNumber(sample.y, 0),
      rateScale: rateScale > 0 ? rateScale : 1,
      ...((events) => (events.length > 0 ? { events } : {}))(parseAnimClipEvents(sample.events)),
      ...((additive) => (additive ? { additive } : {}))(parseResolvedClipAdditive(sample.additive)),
      ...((rootMotion) => (rootMotion ? { rootMotion } : {}))(parseAnimClipRootMotion(sample.rootMotion)),
    }];
  });
  const sprite: Pick<BlendSpaceNodeData, "hysteresis" | "keepTime" | "eventMode"> = {};
  if (typeof record.hysteresis === "number" && Number.isFinite(record.hysteresis)) sprite.hysteresis = Math.max(0, record.hysteresis);
  if (typeof record.keepTime === "boolean") sprite.keepTime = record.keepTime;
  if (record.eventMode === "highestWeight" || record.eventMode === "all" || record.eventMode === "none") sprite.eventMode = record.eventMode;
  return { axes, samples, ...sprite };
}

/** The Sync Group a looping player or Blend Space Player shares its time with; empty for none. */
export function poseSyncGroup(node: SerializedGraphNode): string {
  const group = node.data.syncGroup;
  return typeof group === "string" ? group.trim() : "";
}

/** A player node's stored data for a clip. */
export interface PosePlayerSettings {
  assetGuid?: string;
  clipName?: string;
  durationMs?: number;
  playRate?: number;
  loop?: boolean;
  /** Shares its time with the group's other looping players; empty for none. */
  syncGroup?: string;
}

function playerData(settings: PosePlayerSettings): Record<string, unknown> {
  return {
    assetGuid: settings.assetGuid ?? "",
    ...(settings.clipName ? { clipName: settings.clipName } : {}),
    ...(settings.durationMs ? { durationMs: settings.durationMs } : {}),
    loop: settings.loop !== false,
    "default:playRate": settings.playRate ?? 1,
    ...(settings.syncGroup?.trim() ? { syncGroup: settings.syncGroup.trim() } : {}),
  };
}

/** A state graph: one player (Sequence Player or Sprite Animation Player) into the output. */
export function createStateGraph(dimension: AnimPoseDimension, settings: PosePlayerSettings = {}): SerializedGraph {
  const playerType = posePlayerType(dimension);
  return {
    nodes: [
      { id: "player", type: playerType, position: { x: 60, y: 80 }, data: playerData(settings) },
      { id: ANIM_POSE_OUTPUT_NODE_ID, type: poseOutputType(dimension), position: { x: 560, y: 80 }, data: { __protected: true } },
    ],
    edges: [{
      id: `player:pose->${ANIM_POSE_OUTPUT_NODE_ID}:${dimension === "3d" ? "pose" : "frame"}`,
      source: "player",
      sourceHandle: "pose",
      target: ANIM_POSE_OUTPUT_NODE_ID,
      targetHandle: dimension === "3d" ? "pose" : "frame",
    }],
  };
}

/** Sets a player's stored settings, keeping the rest of the node. */
export function patchPosePlayer(graph: SerializedGraph, nodeId: string, settings: PosePlayerSettings): SerializedGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.id !== nodeId) return node;
      const data = { ...node.data };
      if (settings.assetGuid !== undefined) {
        data.assetGuid = settings.assetGuid;
        delete data.clipName;
        delete data.durationMs;
      }
      if (settings.clipName !== undefined) data.clipName = settings.clipName;
      if (settings.durationMs !== undefined) data.durationMs = settings.durationMs;
      if (settings.loop !== undefined) data.loop = settings.loop;
      if (settings.playRate !== undefined) data["default:playRate"] = settings.playRate;
      if (settings.syncGroup !== undefined) {
        if (settings.syncGroup.trim()) data.syncGroup = settings.syncGroup.trim();
        else delete data.syncGroup;
      }
      return { ...node, data };
    }),
  };
}
