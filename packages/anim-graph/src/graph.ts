import type {
  AnimAdditiveBase,
  AnimBoneModifier,
  AnimLayerBlend,
  AnimLayerMaskRef,
  GraphClassMember,
  SerializedGraph,
} from "@haptic/core";
import { normalizeAnimFootPlacement, normalizeTag, normalizeTagContainer } from "@haptic/core";
import {
  type BlendSpaceNodeData,
  type ResolvedClipAdditive,
  ANIM_CONTROL_LOOK_AT_TYPE,
  ANIM_CONTROL_TWO_BONE_IK_TYPE,
  ANIM_CONTROL_SPRING_BONES_TYPE,
  ANIM_CONTROL_FOOT_PLACEMENT_TYPE,
  ANIM_POSE_APPLY_ADDITIVE_TYPE,
  ANIM_POSE_LAYERED_BLEND_TYPE,
  isSkeletalControlType,
  layeredBlendFilters,
  ANIM_FRAME_OUTPUT_TYPE,
  ANIM_POSE_SAVE_CACHED_TYPE,
  ANIM_POSE_USE_CACHED_TYPE,
  cachedPoseName,
  createStateGraph,
  poseGraphIndex,
  poseInputPins,
  poseInputSource,
  ANIM_POSE_BLEND_SPACE_PLAYER_TYPE,
  isBlendSpacePlayerType,
  isPoseClipNodeType,
  isPoseOutputType,
  type AnimPoseDimension,
} from "./pose-graph";
import type { AnimSlotEvent, AnimSlotRequest, AnimSlotState } from "./slots";
import type { AnimClipRootMotion, AnimRootMotionDelta } from "./root-motion";
import {
  parseAnimStateEvents,
  type AnimClipEvent,
  type AnimFiredEvent,
  type AnimOpenWindow,
  type AnimStateEvents,
} from "./events";

export const ANIM_EVENT_INITIALIZE_TYPE = "anim.event.initialize";
export const ANIM_EVENT_UPDATE_TYPE = "anim.event.update";
export const ANIM_RULE_ENTER_TYPE = "anim.rule.enterState";
export const ANIM_RULE_EXIT_TYPE = "anim.rule.exitState";
export const ANIM_RULE_ENTER_NODE_ID = "enter-state";
const ANIM_RULE_EXIT_NODE_ID = "exit-state";
/** Rule-graph query that fires when the clip crosses an exit time. */
export const ANIM_EXIT_TIME_REACHED_TYPE = "anim.state.exitTimeReached";

export type AnimClipKind = "animation" | "sprite";
export type AnimVariableTypeId = "bool" | "int" | "float" | "string" | "tag" | "vec3" | "rotator" | "enum" | "struct";

/** A 3D graph plays Animations on its Skeleton and passes poses; a 2D graph plays Sprite Animations and passes frames. */
export type AnimGraphDimension = AnimPoseDimension;

export interface AnimState {
  id: string;
  name: string;
  /** Canvas layout. Parse fills a fallback when a document omits it. */
  position: { x: number; y: number };
  /** The state's pose (or frame) graph, ending in its protected Output Pose node. */
  stateGraph: SerializedGraph;
  /** Animation Events the state fires itself: as it starts, as it is left, and once it plays alone. */
  events?: AnimStateEvents;
  /**
   * Always Reset on Entry: entered while it still blends out, the state starts over beside the one that leaves.
   * Absent: it carries on from where it is.
   */
  alwaysResetOnEntry?: boolean;
}

export interface AnimGraphVariable {
  id: string;
  name: string;
  typeId: AnimVariableTypeId;
  /** An Enum variable's Enum (none until one is chosen), or `engine:TagContainer`. */
  typeClassId?: string;
  /** An Enum variable's is a member id in documents and a member name in the game (`documentValuesForRuntime`). */
  defaultValue?: unknown;
}

/** What validation reads of an Enum: its name and its members' ids (an engine Enum's members have only names). */
export type AnimEnumSchema = { name: string; members: readonly { id?: string; name: string }[] };

export interface AnimTransition {
  /** Unique in the document: rule scripts are named by it. */
  id: string;
  fromStateId: string;
  toStateId: string;
  /** Crossfade in seconds. */
  blendSeconds: number;
  /** Lower numbers win when several transitions pass. */
  priority: number;
  ruleGraph: SerializedGraph;
  /** Canvas handle ids (`right-out` / `left-in`); missing ids draw on those default sides. */
  sourceHandle?: string;
  targetHandle?: string;
}

/** The graph's root: its states, the one it enters first, and the transitions between them. */
export interface AnimStateMachine {
  entryStateId: string;
  states: AnimState[];
  transitions: AnimTransition[];
  /** State Aliases: their transitions leave from every state they cover. Parse fills an empty list. */
  aliases?: AnimStateAlias[];
}

/**
 * A State Alias on the State Machine: transitions from it leave from every state it covers (every state with
 * `anyState`, else `stateIds`), never into the state that is already playing. It plays nothing itself.
 */
export interface AnimStateAlias {
  id: string;
  name: string;
  position: { x: number; y: number };
  anyState: boolean;
  stateIds: string[];
}

/** The states a State Alias covers, in State Machine order. */
export function animAliasStates(machine: AnimStateMachine, alias: AnimStateAlias): string[] {
  if (alias.anyState) return machine.states.map((state) => state.id);
  const covered = new Set(alias.stateIds);
  return machine.states.filter((state) => covered.has(state.id)).map((state) => state.id);
}

export interface AnimGraphDocument {
  name: string;
  /**
   * 3D only: the Skeleton every Animation the graph plays must be on. Null plays Animations that have no Skeleton
   * (a rigid node animation such as a door). A 2D graph keeps it null.
   */
  skeletonGuid: string | null;
  /** 3D only, editor only: the Model the Preview window plays the graph on, one on the graph's Skeleton. */
  previewModelGuid: string | null;
  variables: AnimGraphVariable[];
  stateMachine: AnimStateMachine;
  animationObject: SerializedGraph;
}

/** Where a graph sits in a document: the State Machine, a state's graph or a transition's rule. */
export type AnimGraphLocation =
  | { kind: "machine" }
  | { kind: "state"; stateId: string }
  | { kind: "rule"; transitionId: string };

/** The key a state graph's compiled data module and player clocks are filed under: the state's id. */
export function animPoseGraphKey(stateId: string): string {
  return stateId;
}

export interface AnimTransitionDecision {
  enter: boolean;
  exit: boolean;
}

/** A pose graph's computed data inputs: node id → pin name → value. */
export type AnimPoseData = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

export interface AnimGraphInputs {
  transitionRules?: Record<string, AnimTransitionDecision>;
  decideTransition?: (
    transition: AnimTransition,
    facts: AnimStateFacts,
  ) => AnimTransitionDecision | undefined;
  /** The State Machine took `transition`, a self-transition included: at most one per evaluation. */
  transitionTaken?: (transition: AnimTransition) => void;
  /**
   * The wired data inputs of a state graph this tick (`animPoseGraphKey`), from its compiled module, given the facts
   * of its state (null when it is entered). Unlisted inputs use the values stored on their nodes.
   */
  poseData?: (graphKey: string, facts: AnimStateFacts | null) => AnimPoseData | undefined;
  /** Play and Stop Slot Animation requests since the last evaluation, in order. */
  slotRequests?: readonly AnimSlotRequest[];
  /** The game's time as this tick ends, for the wind of Spring Bones. */
  timeSeconds?: number;
}

export interface AnimStateFacts {
  elapsedSeconds: number;
  durationSeconds: number;
  normalisedTime: number;
  remainingSeconds: number;
  remainingRatio: number;
  looping: boolean;
  loopCount: number;
  justLooped: boolean;
  justFinished: boolean;
  /** It plays backwards, or last did and rests at a Play Rate of 0: all but `normalisedTime` counts that way. */
  backwards?: boolean;
  /**
   * How far the state has played: completed loops plus how far through this
   * pass, which is `normalisedTime`, or 1 less it for a clip that plays
   * backwards. Non-looping states count no loops.
   */
  totalNormalisedTime: number;
  /** `totalNormalisedTime` before this tick advanced the clip (the start position on entering a state). */
  previousTotalNormalisedTime: number;
}

export interface AnimClipLayer {
  /** The state whose graph plays it. */
  stateId: string;
  clipAssetGuid: string;
  clipName: string;
  clipKind: AnimClipKind;
  normalisedTime: number;
  weight: number;
  /** 2D: Flip Frame mirrors the frame. */
  flipX?: boolean;
  flipY?: boolean;
  /** The Layered Blend per Bone inputs it plays under (`AnimEvalState.layerBlends`), outermost first. */
  masks?: AnimLayerMaskRef[];
  /** Played under an Apply Additive's Additive input: render adds the clip's change from its base to the pose beneath. */
  additive?: boolean;
  /** An additive Animation's base pose when it is not the rest pose (`AnimClipAdditive`, resolved). */
  additiveBase?: AnimAdditiveBase;
  /** The clip's root motion bone: render holds it in place across the ground, as the actor moves instead. */
  rootMotionBone?: string;
}

/** An Animation's additive settings as the clip catalog carries them. */
export interface AnimClipAdditive {
  base: "restPose" | "firstFrame" | "animation";
  animationGuid?: string;
  timeMs?: number;
}

/** The most states a State Machine plays at once; when another comes, the oldest leaves the mix. */
export const ANIM_MAX_MIXED_STATES = 4;
/** The most transitions still blending at once: going back and forth between two states adds one each time. */
export const ANIM_MAX_MIXED_BLENDS = 8;

/** A state a transition left, which plays on while the transition blends into the state that came after it. */
export interface AnimLeavingState {
  stateId: string;
  /**
   * What its players' clocks are filed under: its `animPoseGraphKey`, or a key of its own once the state was entered
   * again and started over beside it. Rows of one key, and the active state of that key, are one state playing once.
   */
  key: string;
  /** Its facts, which keep counting. */
  facts: AnimStateFacts;
  /** How far the transition that left it has blended, and its Blend Time. */
  elapsedMs: number;
  blendSeconds: number;
}

/** The State Machine's evaluation: its active state, the state's clock and the blends in progress. */
export interface AnimMachineEvalState {
  stateId: string;
  normalisedTime: number;
  blendWeights: Record<string, number>;
  timeMs: number;
  facts: AnimStateFacts;
  /** The states still blending out, oldest first: each blends into the next one, the last into the active state. */
  leaving: readonly AnimLeavingState[];
  loopCount: number;
  /** Set only by a jump: the state it left, whose Exit event the next evaluation fires. */
  exitingStateId?: string;
}

/** A player's own clock. */
export interface AnimPlayerClock {
  timeMs: number;
  loopCount: number;
  normalised: number;
  /** Which way it last played, which a Play Rate of 0 keeps. */
  backwards?: boolean;
}

/** The whole graph's evaluation: the State Machine's, with its players, selectors and clip layers. */
export interface AnimEvalState extends AnimMachineEvalState {
  /** Player clocks by `graphKey#nodeId`. */
  players: Record<string, AnimPlayerClock>;
  /** Blend Poses by Bool / Int input weights by `graphKey#nodeId`. */
  selectors: Record<string, number[]>;
  /** Each Sync Group's shared cycle position and its leader's cycle length, by group name. */
  syncGroups?: Record<string, AnimSyncGroupClock>;
  layers: AnimClipLayer[];
  /** The Layered Blend per Bone nodes this tick reached, which layers' `masks` index; absent when none. */
  layerBlends?: AnimLayerBlend[];
  /** Skeletal control changes, in the order render applies them after the layers blend; absent when none. */
  boneModifiers?: AnimBoneModifier[];
  /** Each Look at's target as it eases toward the one it is given (its Interpolation Time), by `graphKey#nodeId`. */
  lookAtTargets?: Record<string, number[]>;
  /** The root motion the clips made this tick, in the actor's axes; absent when they moved nothing. */
  rootMotion?: AnimRootMotionDelta;
  /** Slot animations playing, by slot name; absent when none. */
  slots?: Record<string, AnimSlotState>;
  /** What happened to slot plays this tick (blend out, completed, interrupted), in order; absent when nothing. */
  slotEvents?: AnimSlotEvent[];
  /** The Animation Events this tick fired, in order; absent when none did. */
  events?: AnimFiredEvent[];
  /** Windows that began and have not ended, by window key; absent when none are open. */
  openWindows?: Record<string, AnimOpenWindow>;
}

/** A Sync Group's shared clock: where its members are in their cycles, and how long its leader's cycle is. */
export interface AnimSyncGroupClock {
  phase: number;
  cycleMs: number;
}

export interface AnimDiagnostic {
  code: string;
  message: string;
  nodeId?: string;
  /** The graph the node is in; absent means the State Machine. */
  location?: AnimGraphLocation;
  severity: "error" | "warning";
}

export function animGraphScriptClassId(guid: string): string {
  return `AnimGraph:${guid}`;
}

export function animRuleScriptClassId(
  guid: string,
  transitionId: string,
): string {
  return `AnimRule:${guid}:${transitionId}`;
}

/** A pose graph's compiled data module (`animPoseGraphKey`). */
export function animPoseScriptClassId(guid: string, graphKey: string): string {
  return `AnimPose:${guid}:${graphKey}`;
}

const ANIM_STATE_LAYOUT_ORIGIN = { x: 80, y: 80 };
/** Between the left edges of neighbouring states: the widest state card (280, `.anim-state-node`) and room for the wire. */
export const ANIM_STATE_LAYOUT_GAP_X = 360;

export function defaultAnimStatePosition(index: number): { x: number; y: number } {
  return {
    x: ANIM_STATE_LAYOUT_ORIGIN.x + index * ANIM_STATE_LAYOUT_GAP_X,
    y: ANIM_STATE_LAYOUT_ORIGIN.y,
  };
}

export function defaultAnimVariableValue(
  typeId: AnimVariableTypeId,
  typeClassId = "engine:TagContainer",
): unknown {
  switch (typeId) {
    case "bool":
      return false;
    case "int":
    case "tag":
      return 0;
    case "float":
      return 0;
    case "string":
      return "";
    case "vec3":
      return { x: 0, y: 0, z: 0 };
    case "rotator":
      return { pitch: 0, yaw: 0, roll: 0 };
    // Which member is first is for whoever knows the Enum: the editor stores it when the Enum is chosen.
    case "enum":
      return "";
    case "struct":
      return typeClassId === "engine:TagContainer" ? { Tags: [] } : {};
  }
}

export function animGraphMembersFromVariables(
  variables: readonly AnimGraphVariable[],
): GraphClassMember[] {
  return variables.map((variable) => ({
    id: variable.id,
    kind: "variable",
    name: variable.name,
    typeId: variable.typeId,
    ...(variable.typeClassId ? { typeClassId: variable.typeClassId } : {}),
    defaultValue: variable.defaultValue,
  }));
}

export function createDefaultAnimationObjectGraph(): SerializedGraph {
  return {
    nodes: [
      {
        id: "event-initialize",
        type: ANIM_EVENT_INITIALIZE_TYPE,
        position: { x: 80, y: 80 },
        data: {
          title: "Event Initialize Animation",
          __protected: true,
        },
      },
      {
        id: "event-update",
        type: ANIM_EVENT_UPDATE_TYPE,
        position: { x: 80, y: 240 },
        data: {
          title: "Event Update Animation",
          __protected: true,
        },
      },
    ],
    edges: [],
  };
}

export function createDefaultTransitionRuleGraph(): SerializedGraph {
  return {
    nodes: [
      {
        id: ANIM_RULE_ENTER_NODE_ID,
        type: ANIM_RULE_ENTER_TYPE,
        position: { x: 360, y: 40 },
        data: {
          title: "Enter State",
          __protected: true,
        },
      },
      {
        id: ANIM_RULE_EXIT_NODE_ID,
        type: ANIM_RULE_EXIT_TYPE,
        position: { x: 360, y: 180 },
        data: {
          title: "Exit State",
          __protected: true,
        },
      },
    ],
    edges: [],
  };
}

/** A new graph: a State Machine whose Idle state plays one (unset) clip. */
export function createDefaultAnimGraph(
  name = "Locomotion",
  options: { dimension?: AnimGraphDimension; skeletonGuid?: string | null } = {},
): AnimGraphDocument {
  const dimension = options.dimension ?? "3d";
  return {
    name,
    skeletonGuid: dimension === "3d" ? options.skeletonGuid ?? null : null,
    previewModelGuid: null,
    variables: [],
    stateMachine: {
      entryStateId: "idle",
      states: [{ id: "idle", name: "Idle", position: defaultAnimStatePosition(0), stateGraph: createStateGraph(dimension) }],
      transitions: [],
      aliases: [],
    },
    animationObject: createDefaultAnimationObjectGraph(),
  };
}

/** A graph's dimension, read from its state graphs' outputs (3D unless one says frame). */
export function animGraphDimension(doc: Pick<AnimGraphDocument, "stateMachine">): AnimGraphDimension {
  return doc.stateMachine.states.some((state) => state.stateGraph.nodes.some((node) => node.type === ANIM_FRAME_OUTPUT_TYPE))
    ? "2d"
    : "3d";
}

export function decorateTransitionRuleGraph(
  graph: SerializedGraph,
  oneWay: boolean,
): SerializedGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.type !== ANIM_RULE_EXIT_TYPE) {
        if (node.data.__disabled !== true) return node;
        const data = { ...node.data };
        delete data.__disabled;
        return { ...node, data };
      }
      if (oneWay) {
        return {
          ...node,
          data: { ...node.data, __disabled: true },
        };
      }
      if (node.data.__disabled !== true) return node;
      const data = { ...node.data };
      delete data.__disabled;
      return { ...node, data };
    }),
  };
}

/** Drop canvas-only `__disabled` so rule documents stay undecorated. */
export function persistTransitionRuleGraph(
  graph: SerializedGraph,
): SerializedGraph {
  const stripped = decorateTransitionRuleGraph(graph, false);
  return { nodes: stripped.nodes, edges: stripped.edges };
}

/** Every state graph in the document with its key and location. */
export function animPoseGraphs(doc: AnimGraphDocument): Array<{
  key: string;
  graph: SerializedGraph;
  location: { kind: "state"; stateId: string };
}> {
  return doc.stateMachine.states.map((state) => ({
    key: animPoseGraphKey(state.id),
    graph: state.stateGraph,
    location: { kind: "state", stateId: state.id },
  }));
}

/** A transition as the editor names it, by the states it joins: `Idle to Run`. */
export function animTransitionLabel(machine: AnimStateMachine, transition: Pick<AnimTransition, "fromStateId" | "toStateId">): string {
  const nameOf = (id: string, places: ReadonlyArray<{ id: string; name: string }>) => places.find((place) => place.id === id)?.name ?? id;
  return `${nameOf(transition.fromStateId, [...machine.states, ...(machine.aliases ?? [])])} to ${nameOf(transition.toStateId, machine.states)}`;
}

/** The names the graph's Save Cached Pose nodes save under, once each, sorted. */
export function animCachedPoseNames(machine: AnimStateMachine): string[] {
  const names = new Set<string>();
  for (const state of machine.states) {
    for (const node of state.stateGraph.nodes) {
      const name = node.type === ANIM_POSE_SAVE_CACHED_TYPE ? cachedPoseName(node) : "";
      if (name) names.add(name);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** Replace the State Machine. */
export function patchStateMachine(
  doc: AnimGraphDocument,
  patch: (machine: AnimStateMachine) => AnimStateMachine,
): AnimGraphDocument {
  return { ...doc, stateMachine: patch(doc.stateMachine) };
}

/** Replace one state's graph. */
export function patchStateGraph(
  doc: AnimGraphDocument,
  stateId: string,
  graph: SerializedGraph,
): AnimGraphDocument {
  return patchStateMachine(doc, (machine) => ({
    ...machine,
    states: machine.states.map((state) => (state.id === stateId ? { ...state, stateGraph: graph } : state)),
  }));
}

/** Asset index used to bind animation clips to Play. */
export interface AnimClipCatalogEntry {
  guid: string;
  type: string;
  name: string;
  clipName?: string;
  dependencyGuids?: string[];
  /** Sprite Animation or Animation clip duration. */
  durationMs?: number;
  /** Where each Sprite Animation frame starts, 0 to 1 over the clip, for a player's Start Frame. */
  frameStarts?: readonly number[];
  skeletonGuid?: string | null;
  modelGuid?: string;
  /** The Animation's events, or a Sprite Animation's frame events at their frames' start times. */
  events?: readonly AnimClipEvent[];
  /** An additive Animation's settings; absent for one that is not additive. */
  additive?: AnimClipAdditive;
  /**
   * An Animation's root motion, in its file's units as its poses are: the Model that plays it scales both (`importScale`).
   * Absent when it plays in place. A catalog built from asset headers has only its bone; one built from documents (Play,
   * export) has its track too.
   */
  rootMotion?: AnimClipRootMotion;
  /** A Model's Import Scale: by how much it draws its poses, and travels by root motion, larger than they are in the file. */
  importScale?: number;
  /** A Blend Space's or Sprite Blend Space's axes and samples, which a Blend Space Player plays. */
  blendSpace?: {
    axes: ReadonlyArray<{ min: number; max: number; wrap: boolean; smoothingSeconds: number }>;
    samples: ReadonlyArray<{ animationGuid: string; x: number; y: number; rateScale: number }>;
    /** Sprite Blend Space only. */
    hysteresis?: number;
    /** Sprite Blend Space only. */
    keepTime?: boolean;
    /** Blend Space only: which samples' events fire. */
    eventMode?: "highestWeight" | "all" | "none";
  };
}

function locationName(doc: AnimGraphDocument, location: AnimGraphLocation): string {
  if (location.kind === "machine") return "The State Machine";
  if (location.kind === "rule") return "A transition rule";
  const state = doc.stateMachine.states.find((entry) => entry.id === location.stateId);
  return `State "${state?.name ?? location.stateId}"`;
}

export function validateAnimGraph(
  doc: AnimGraphDocument,
  catalog: readonly AnimClipCatalogEntry[] = [],
  options: { dimension?: AnimGraphDimension; enums?: Readonly<Record<string, AnimEnumSchema>> } = {},
): AnimDiagnostic[] {
  const diagnostics: AnimDiagnostic[] = [];
  const seenVariables = new Map<string, string>();
  for (const variable of doc.variables) {
    const key = variable.name.trim().toLowerCase();
    const previous = seenVariables.get(key);
    if (previous) {
      diagnostics.push({
        code: "anim.duplicateVariable",
        message: `Variable "${variable.name}" duplicates "${previous}". Rename one of them.`,
        nodeId: variable.id,
        severity: "error",
      });
    } else {
      seenVariables.set(key, variable.name);
    }
    if (variable.typeId === "enum" && options.enums) diagnostics.push(...enumVariableDiagnostics(variable, options.enums));
  }

  diagnostics.push(...validateStateMachine(doc.stateMachine));

  // Pose graphs: their output, and the clips their players name.
  const byGuid = new Map(catalog.map((entry) => [entry.guid, entry]));
  for (const { graph, location } of animPoseGraphs(doc)) {
    const outputs = graph.nodes.filter((node) => isPoseOutputType(node.type));
    if (outputs.length !== 1) {
      diagnostics.push({
        code: "anim.missingOutput",
        message: `${locationName(doc, location)} needs exactly one ${animGraphDimension(doc) === "2d" ? "Output Frame" : "Output Pose"} node. ${outputs.length === 0 ? "Add one" : "Delete the others"}.`,
        nodeId: location.stateId,
        location: { kind: "machine" },
        severity: "error",
      });
    }
    for (const node of graph.nodes) {
      const assetGuid = typeof node.data.assetGuid === "string" ? node.data.assetGuid : "";
      if (!assetGuid) {
        const missing = UNSET_PLAYERS[node.type];
        if (missing) diagnostics.push({ code: "anim.missingClip", message: `${missing[0]} plays nothing until it names ${missing[1]}. Choose one in the Inspector.`, nodeId: node.id, location, severity: "warning" });
        continue;
      }
      if (isBlendSpacePlayerType(node.type)) {
        diagnostics.push(...blendSpaceDiagnostics(doc, byGuid, node.id, node.type, assetGuid, location, options.dimension));
        continue;
      }
      if (!isPoseClipNodeType(node.type)) continue;
      diagnostics.push(...clipDiagnostics(doc, byGuid, node.id, node.type, assetGuid, location, options.dimension));
    }
    for (const node of graph.nodes) {
      if (node.type === ANIM_CONTROL_FOOT_PLACEMENT_TYPE) {
        if (normalizeAnimFootPlacement(node.data).feet.length === 0) {
          diagnostics.push({ code: "anim.missingBone", message: "Foot Placement places no foot until it names one. Add a foot under Feet in the Inspector.", nodeId: node.id, location, severity: "warning" });
        }
        continue;
      }
      if (node.type === ANIM_POSE_LAYERED_BLEND_TYPE) {
        const index = poseGraphIndex(graph);
        const idle = layeredBlendFilters(node).flatMap((branches, input) =>
          poseInputSource(index, node.id, `blendPose${input}`) && !branches.some(({ bone }) => bone.trim()) ? [input] : []);
        if (idle.length > 0) {
          diagnostics.push({
            code: "anim.missingBranch",
            message: `Layered Blend per Bone plays Blend Pose ${idle.join(", ")} on no bone until it has a branch. Add Branch in the Inspector.`,
            nodeId: node.id,
            location,
            severity: "warning",
          });
        }
        continue;
      }
      if (isSkeletalControlType(node.type) && !(typeof node.data.bone === "string" && node.data.bone.trim())) {
        const title = SKELETAL_CONTROL_TITLES[node.type] ?? "Transform Bone";
        diagnostics.push({ code: "anim.missingBone", message: `${title} changes no bone until it names one. Choose a bone in the Inspector.`, nodeId: node.id, location, severity: "warning" });
      }
    }
  }
  diagnostics.push(...cachedPoseDiagnostics(doc));
  diagnostics.push(...additiveDiagnostics(doc, byGuid));
  return diagnostics;
}

/** An Enum variable names an Enum of the project, and its default one of that Enum's members. */
function enumVariableDiagnostics(variable: AnimGraphVariable, enums: Readonly<Record<string, AnimEnumSchema>>): AnimDiagnostic[] {
  const at = { nodeId: variable.id };
  const guid = variable.typeClassId;
  if (!guid) return [{ code: "type.unbound_enum", message: `Variable "${variable.name}" has no Enum. Choose one under Enum Type in Variables.`, ...at, severity: "error" }];
  const schema = Object.hasOwn(enums, guid) ? enums[guid] : undefined;
  if (!schema) return [{ code: "ref.unknown_guid", message: `The Enum of variable "${variable.name}" is no longer in the project. Choose another Enum in Variables.`, ...at, severity: "error" }];
  const value = variable.defaultValue;
  // An empty default is the first member, and an engine Enum may take values beside its members (a custom easing curve).
  if (typeof value !== "string" || value === "" || guid.startsWith("engine:") || schema.members.some((member) => (member.id || member.name) === value)) return [];
  const first = schema.members.find((member) => member.name.trim())?.name;
  return [{
    code: "enum.missing_member",
    message: `Variable "${variable.name}": ${schema.name} no longer has the member its default was for${first ? `, so the game uses its first member, ${first}` : ""}. Choose another member.`,
    ...at,
    severity: "warning",
  }];
}

/** The nodes that play an asset: their titles and what each plays. */
const UNSET_PLAYERS: Readonly<Record<string, readonly [title: string, asset: string]>> = {
  "anim.pose.sequencePlayer": ["Sequence Player", "an Animation"],
  "anim.pose.sequenceEvaluator": ["Sequence Evaluator", "an Animation"],
  "anim.pose.blendSpacePlayer": ["Blend Space Player", "a Blend Space"],
  "anim.frame.spritePlayer": ["Sprite Animation Player", "a Sprite Animation"],
  "anim.frame.spriteBlendSpacePlayer": ["Sprite Blend Space Player", "a Sprite Blend Space"],
};

const SKELETAL_CONTROL_TITLES: Record<string, string> = {
  [ANIM_CONTROL_LOOK_AT_TYPE]: "Look at",
  [ANIM_CONTROL_TWO_BONE_IK_TYPE]: "Two Bone IK",
  [ANIM_CONTROL_SPRING_BONES_TYPE]: "Spring Bones",
};

/**
 * Additive Animations play only under an Apply Additive's Additive input, and only additive ones play there. Walks
 * each state graph from its output, into the cached poses it uses, knowing whether it is under an Additive input.
 */
function additiveDiagnostics(doc: AnimGraphDocument, byGuid: ReadonlyMap<string, AnimClipCatalogEntry>): AnimDiagnostic[] {
  const diagnostics: AnimDiagnostic[] = [];
  const reported = new Set<string>();
  const report = (code: "anim.additiveAsPose" | "anim.notAdditive", nodeId: string, location: AnimGraphLocation, name: string) => {
    const key = `${location.kind === "state" ? location.stateId : ""}\0${nodeId}\0${code}`;
    if (reported.has(key)) return;
    reported.add(key);
    diagnostics.push(code === "anim.additiveAsPose"
      ? { code, message: `Animation "${name}" is additive. Play it through an Apply Additive's Additive input.`, nodeId, location, severity: "error" }
      : { code, message: `Animation "${name}" is not additive, so it cannot play under an Apply Additive's Additive input. Choose an additive Animation.`, nodeId, location, severity: "error" });
  };
  const check = (guid: string, additive: boolean, nodeId: string, location: AnimGraphLocation) => {
    const entry = byGuid.get(guid);
    if (!entry || entry.type !== "Animation") return;
    if (entry.additive && !additive) report("anim.additiveAsPose", nodeId, location, entry.name);
    if (!entry.additive && additive) report("anim.notAdditive", nodeId, location, entry.name);
  };
  const saves = new Map<string, { stateId: string; graph: SerializedGraph; node: SerializedGraph["nodes"][number] }>();
  for (const state of doc.stateMachine.states) {
    for (const node of state.stateGraph.nodes) {
      const name = node.type === ANIM_POSE_SAVE_CACHED_TYPE ? cachedPoseName(node) : "";
      if (name && !saves.has(name)) saves.set(name, { stateId: state.id, graph: state.stateGraph, node });
    }
  }
  const visited = new Set<string>();
  const walk = (stateId: string, graph: SerializedGraph, start: SerializedGraph["nodes"][number] | undefined, additive: boolean) => {
    const index = poseGraphIndex(graph);
    const location: AnimGraphLocation = { kind: "state", stateId };
    const visit = (node: SerializedGraph["nodes"][number] | undefined, under: boolean) => {
      if (!node) return;
      const key = `${stateId}\0${node.id}\0${under}`;
      if (visited.has(key)) return;
      visited.add(key);
      if (node.type.startsWith("anim.pose.") && isPoseClipNodeType(node.type) && typeof node.data.assetGuid === "string") {
        check(node.data.assetGuid, under, node.id, location);
      }
      if (node.type === ANIM_POSE_BLEND_SPACE_PLAYER_TYPE && typeof node.data.assetGuid === "string") {
        for (const sample of byGuid.get(node.data.assetGuid)?.blendSpace?.samples ?? []) check(sample.animationGuid, under, node.id, location);
      }
      if (node.type === ANIM_POSE_USE_CACHED_TYPE) {
        const save = saves.get(cachedPoseName(node));
        if (save) walk(save.stateId, save.graph, poseInputSource(poseGraphIndex(save.graph), save.node.id, "pose"), under);
        return;
      }
      for (const pin of poseInputPins(node.type, node.data.count)) {
        visit(poseInputSource(index, node.id, pin), under || (node.type === ANIM_POSE_APPLY_ADDITIVE_TYPE && pin === "additive"));
      }
    };
    visit(start, additive);
  };
  for (const state of doc.stateMachine.states) {
    walk(state.id, state.stateGraph, poseGraphIndex(state.stateGraph).output, false);
  }
  return diagnostics;
}

/** The cached poses used on the way into `start` (inclusive), in its graph. */
function cachedPosesUsedFrom(graph: SerializedGraph, start: SerializedGraph["nodes"][number]): string[] {
  const index = poseGraphIndex(graph);
  const used: string[] = [];
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    if (node.type === ANIM_POSE_USE_CACHED_TYPE) used.push(cachedPoseName(node));
    for (const pin of poseInputPins(node.type, node.data.count)) {
      const source = poseInputSource(index, node.id, pin);
      if (source) stack.push(source);
    }
  }
  return used;
}

/**
 * Cached poses: each Save Cached Pose has a name no other has, each Use Cached Pose names one, and no cached pose
 * uses itself, directly or through another.
 */
function cachedPoseDiagnostics(doc: AnimGraphDocument): AnimDiagnostic[] {
  const diagnostics: AnimDiagnostic[] = [];
  const saves = new Map<string, { graph: SerializedGraph; node: SerializedGraph["nodes"][number]; location: AnimGraphLocation }>();
  const uses: Array<{ name: string; nodeId: string; location: AnimGraphLocation }> = [];
  for (const { graph, location } of animPoseGraphs(doc)) {
    for (const node of graph.nodes) {
      const name = cachedPoseName(node);
      if (node.type === ANIM_POSE_USE_CACHED_TYPE) uses.push({ name, nodeId: node.id, location });
      if (node.type !== ANIM_POSE_SAVE_CACHED_TYPE) continue;
      if (!name) {
        diagnostics.push({ code: "anim.emptyCachedPoseName", message: "Save Cached Pose has no name. Name it in the Inspector.", nodeId: node.id, location, severity: "error" });
      } else if (saves.has(name)) {
        diagnostics.push({ code: "anim.duplicateCachedPose", message: `Cached pose "${name}" is saved twice. Choose a unique name.`, nodeId: node.id, location, severity: "error" });
      } else {
        saves.set(name, { graph, node, location });
      }
    }
  }
  for (const use of uses) {
    if (saves.has(use.name)) continue;
    const message = use.name
      ? `No Save Cached Pose saves "${use.name}". Choose a saved pose, or add a Save Cached Pose named "${use.name}".`
      : "Use Cached Pose names no cached pose. Choose one in the Inspector.";
    diagnostics.push({ code: "anim.missingCachedPose", message, nodeId: use.nodeId, location: use.location, severity: "error" });
  }
  // Each cached pose's uses, then a walk that reports each cached pose that leads back to itself.
  const graphOf = new Map([...saves].map(([name, save]) => [name, cachedPosesUsedFrom(save.graph, save.node).filter((used) => saves.has(used))]));
  for (const [name, save] of saves) {
    const seen = new Set<string>();
    const stack = [...(graphOf.get(name) ?? [])];
    let cycle = false;
    while (stack.length > 0 && !cycle) {
      const next = stack.pop()!;
      if (next === name) cycle = true;
      else if (!seen.has(next)) {
        seen.add(next);
        stack.push(...(graphOf.get(next) ?? []));
      }
    }
    if (cycle) {
      diagnostics.push({ code: "anim.cachedPoseCycle", message: `Cached pose "${name}" uses itself. Remove the Use Cached Pose that leads back to it.`, nodeId: save.node.id, location: save.location, severity: "error" });
    }
  }
  return diagnostics;
}

function validateStateMachine(machine: AnimStateMachine): AnimDiagnostic[] {
  const diagnostics: AnimDiagnostic[] = [];
  const location: AnimGraphLocation = { kind: "machine" };
  const transitionIds = new Set<string>();
  const stateIds = new Set(machine.states.map((state) => state.id));
  const aliases = machine.aliases ?? [];
  const aliasIds = new Set(aliases.map((alias) => alias.id));
  if (!stateIds.has(machine.entryStateId)) {
    diagnostics.push({
      code: "anim.missingEntry",
      message: "The State Machine has no entry state. Select a state and turn on Entry State.",
      nodeId: machine.entryStateId,
      location,
      severity: "error",
    });
  }
  const stateNames = new Map<string, string>();
  for (const state of machine.states) {
    const name = state.name.trim();
    const key = name.toLowerCase();
    if (!name) {
      diagnostics.push({ code: "anim.emptyStateName", message: "A state has no name. Name it.", nodeId: state.id, location, severity: "error" });
    } else if (stateNames.has(key)) {
      diagnostics.push({ code: "anim.duplicateStateName", message: `State "${state.name}" duplicates "${stateNames.get(key)}". Choose a unique name.`, nodeId: state.id, location, severity: "error" });
    } else {
      stateNames.set(key, name);
    }
  }
  for (const alias of aliases) {
    const name = alias.name.trim();
    const key = name.toLowerCase();
    if (!name) {
      diagnostics.push({ code: "anim.emptyStateName", message: "A State Alias has no name. Name it.", nodeId: alias.id, location, severity: "error" });
    } else if (stateNames.has(key)) {
      diagnostics.push({ code: "anim.duplicateStateName", message: `State Alias "${alias.name}" duplicates "${stateNames.get(key)}". Choose a unique name.`, nodeId: alias.id, location, severity: "error" });
    } else {
      stateNames.set(key, name);
    }
    if (animAliasStates(machine, alias).length === 0) {
      diagnostics.push({ code: "anim.emptyAlias", message: `State Alias "${alias.name}" covers no state, so its transitions never leave. Choose the states it covers in the Inspector.`, nodeId: alias.id, location, severity: "warning" });
    }
  }
  const stateNameById = new Map([...machine.states, ...aliases].map((state) => [state.id, state.name.trim()]));
  // A transition is named by the states it joins, never by its id.
  const transitionLabel = (transition: AnimStateMachine["transitions"][number]): string => {
    const from = stateNameById.get(transition.fromStateId);
    const to = stateNameById.get(transition.toStateId);
    if (from !== undefined && to !== undefined) return `The transition from "${from}" to "${to}"`;
    if (from !== undefined) return `A transition from "${from}"`;
    return to !== undefined ? `A transition to "${to}"` : "A transition";
  };
  const firstByPair = new Map<string, string>();
  for (const transition of machine.transitions) {
    if (transitionIds.has(transition.id)) {
      diagnostics.push({ code: "anim.duplicateTransitionId", message: `${transitionLabel(transition)} has the same id as another transition. Delete it and add it again.`, nodeId: transition.fromStateId, location, severity: "error" });
    }
    transitionIds.add(transition.id);
    const pair = `${transition.fromStateId}\u0000${transition.toStateId}`;
    const first = firstByPair.get(pair);
    if (first === undefined) {
      firstByPair.set(pair, transition.id);
    } else {
      const from = stateNameById.get(transition.fromStateId) ?? transition.fromStateId;
      const to = stateNameById.get(transition.toStateId) ?? transition.toStateId;
      // The hidden duplicate has no canvas edge, so point at its source state.
      diagnostics.push({
        code: "anim.duplicateTransition",
        message: `There are two transitions from "${from}" to "${to}"; the canvas shows one, and Priority decides which runs. Delete one under Transitions in "${from}"'s Inspector.`,
        nodeId: transition.fromStateId,
        location,
        severity: "warning",
      });
    }
    if (aliasIds.has(transition.toStateId)) {
      diagnostics.push({ code: "anim.badTransition", message: `${transitionLabel(transition)} enters a State Alias, but a transition can only enter a state. Delete it and draw it to a state.`, nodeId: transition.id, location, severity: "error" });
    } else if (!(stateIds.has(transition.fromStateId) || aliasIds.has(transition.fromStateId)) || !stateIds.has(transition.toStateId)) {
      diagnostics.push({ code: "anim.badTransition", message: `${transitionLabel(transition)} joins a state that no longer exists. Delete the transition.`, nodeId: transition.id, location, severity: "error" });
    }
    const enter = transition.ruleGraph.nodes.filter((node) => node.type === ANIM_RULE_ENTER_TYPE);
    const exit = transition.ruleGraph.nodes.filter((node) => node.type === ANIM_RULE_EXIT_TYPE);
    if (enter.length === 0 || exit.length === 0) {
      diagnostics.push({ code: "anim.missingRuleNode", message: `${transitionLabel(transition)} has no Enter State or Exit State node in its rule. Open the rule and add the missing node.`, nodeId: transition.id, location, severity: "error" });
    }
    if (enter.length > 1 || exit.length > 1) {
      diagnostics.push({ code: "anim.duplicateRuleNode", message: `${transitionLabel(transition)} has more than one Enter State or Exit State node in its rule. Delete the extra node.`, nodeId: transition.id, location, severity: "error" });
    }
    // A one-way transition's rule is compiled with Exit State disabled (`decorateTransitionRuleGraph`): it counts as
    // true, so a condition wired into it is silently ignored.
    const oneWay = !machine.transitions.some((row) => row.fromStateId === transition.toStateId && row.toStateId === transition.fromStateId);
    const ignoredExit = oneWay ? exit.find((node) => transition.ruleGraph.edges.some((edge) => edge.target === node.id)) : undefined;
    if (ignoredExit) {
      const from = stateNameById.get(transition.fromStateId) ?? transition.fromStateId;
      const to = stateNameById.get(transition.toStateId) ?? transition.toStateId;
      diagnostics.push({
        code: "anim.ignoredExitState",
        message: `The transition from "${from}" to "${to}" has no transition back, so its Exit State is not used and the condition wired into it is ignored. Wire it into Enter State.`,
        nodeId: ignoredExit.id,
        location: { kind: "rule", transitionId: transition.id },
        severity: "warning",
      });
    }
  }
  return diagnostics;
}

/** A Blend Space Player names a Blend Space on the graph's Skeleton; a Sprite Blend Space Player a Sprite Blend Space. */
function blendSpaceDiagnostics(
  doc: AnimGraphDocument,
  byGuid: ReadonlyMap<string, AnimClipCatalogEntry>,
  nodeId: string,
  nodeType: string,
  assetGuid: string,
  location: AnimGraphLocation,
  dimension: AnimGraphDimension | undefined,
): AnimDiagnostic[] {
  const entry = byGuid.get(assetGuid);
  if (!entry) return [];
  const expected = blendSpaceAssetType(nodeType);
  if (entry.type !== expected) {
    const label = expected === "BlendSpace" ? "a Blend Space" : "a Sprite Blend Space";
    return [{ code: "anim.clipKind", message: `"${entry.name}" is not ${label}. Choose ${label} on the node.`, nodeId, location, severity: "error" }];
  }
  if (expected === "SpriteBlendSpace") return [];
  if (dimension === "3d" && (entry.skeletonGuid ?? null) !== doc.skeletonGuid) {
    return [{ code: "anim.clipSkeleton", message: `Blend Space "${entry.name}" is not on the graph's Skeleton. Choose a Blend Space for that Skeleton.`, nodeId, location, severity: "error" }];
  }
  return [];
}

/**
 * A 3D graph plays Animations on its own Skeleton (null matches Animations with no Skeleton) and a 2D graph Sprite
 * Animations; an Animation must also be on its Model's Skeleton.
 */
function clipDiagnostics(
  doc: AnimGraphDocument,
  byGuid: ReadonlyMap<string, AnimClipCatalogEntry>,
  nodeId: string,
  nodeType: string,
  assetGuid: string,
  location: AnimGraphLocation,
  dimension: AnimGraphDimension | undefined,
): AnimDiagnostic[] {
  const diagnostics: AnimDiagnostic[] = [];
  const entry = byGuid.get(assetGuid);
  const name = entry?.name ?? assetGuid;
  const sprite = nodeType.startsWith("anim.frame.");
  if (entry && (sprite ? entry.type !== "SpriteAnimation" : entry.type !== "Animation")) {
    diagnostics.push({
      code: "anim.clipKind",
      message: sprite
        ? `"${name}" is not a Sprite Animation; a 2D Animation Graph plays Sprite Animations only. Choose a Sprite Animation.`
        : `"${name}" is not an Animation; a 3D Animation Graph plays Animations only. Choose an Animation.`,
      nodeId,
      location,
      severity: "error",
    });
    return diagnostics;
  }
  if (!entry || entry.type !== "Animation") return diagnostics;
  if (dimension === "3d" && (entry.skeletonGuid ?? null) !== doc.skeletonGuid) {
    diagnostics.push({ code: "anim.clipSkeleton", message: `Animation "${name}" is not on the graph's Skeleton. Choose an Animation for that Skeleton.`, nodeId, location, severity: "error" });
  }
  const model = entry.modelGuid ? byGuid.get(entry.modelGuid) : undefined;
  if (entry.skeletonGuid && model?.type === "Model" && model.skeletonGuid && model.skeletonGuid !== entry.skeletonGuid) {
    diagnostics.push({
      code: "anim.skeletonMismatch",
      message: `The Skeleton of Animation "${entry.name}" does not match Model "${model.name}". Choose an Animation for that Skeleton.`,
      nodeId,
      location,
      severity: "error",
    });
  }
  return diagnostics;
}

/**
 * Unity-style exit time: true on the tick the clip crosses `exitTime`.
 *
 * - Looping, `exitTime <= 1`: fires each loop as the clip passes
 *   `exitTime`, `exitTime + 1`, …; `1` fires at every loop completion and `0`
 *   on entering the state and at every wrap.
 * - Looping, `exitTime > 1`: fires once, when the unwrapped time passes it.
 * - Non-looping: how far it has played (at most 1) `>= exitTime`, so it stays
 *   true once reached.
 *
 * A clip that plays backwards counts from its end.
 */
export function animExitTimeReached(
  facts: AnimStateFacts,
  exitTime: number,
): boolean {
  const threshold = Number.isFinite(exitTime) ? Math.max(0, exitTime) : 0;
  if (!facts.looping) return facts.totalNormalisedTime >= threshold;
  const from = facts.previousTotalNormalisedTime;
  const to = facts.totalNormalisedTime;
  if (threshold === 0 && from === 0) return true;
  if (threshold > 1) return from < threshold && threshold <= to;
  return Math.floor(to - threshold) > Math.floor(from - threshold);
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parsePosition(value: unknown): { x: number; y: number } | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const x = asFiniteNumber(row.x, Number.NaN);
  const y = asFiniteNumber(row.y, Number.NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function isSerializedGraph(value: unknown): value is SerializedGraph {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return Array.isArray(row.nodes) && Array.isArray(row.edges);
}

function copyGraph(graph: SerializedGraph): SerializedGraph {
  return {
    nodes: graph.nodes.map((node) => ({ ...node, data: { ...node.data } })),
    edges: graph.edges.map((edge) => ({ ...edge })),
  };
}

function parseVariableType(value: unknown, typeClassId?: unknown): AnimVariableTypeId {
  if (value === "struct" && typeClassId === "engine:TagContainer") return "struct";
  if (value === "int" || value === "float" || value === "string" || value === "bool" || value === "tag" || value === "vec3" || value === "rotator" || value === "enum") {
    return value;
  }
  return "bool";
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** A Vector or Rotator variable's default as stored, with every component a number. */
function normalizeStructDefault(typeId: "vec3" | "rotator", value: unknown): Record<string, number> {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return typeId === "vec3"
    ? { x: finiteOr(row.x, 0), y: finiteOr(row.y, 0), z: finiteOr(row.z, 0) }
    : { pitch: finiteOr(row.pitch, 0), yaw: finiteOr(row.yaw, 0), roll: finiteOr(row.roll, 0) };
}

function parseVariables(
  source: Record<string, unknown>,
): AnimGraphVariable[] {
  const variables: AnimGraphVariable[] = [];
  if (Array.isArray(source.variables)) {
    for (const row of source.variables) {
      if (!row || typeof row !== "object") continue;
      const variable = row as Record<string, unknown>;
      const name =
        typeof variable.name === "string" && variable.name.trim() !== ""
          ? variable.name.trim()
          : "";
      if (name === "") continue;
      const id =
        typeof variable.id === "string" && variable.id !== ""
          ? variable.id
          : `var-${name}`;
      const typeId = parseVariableType(variable.typeId, variable.typeClassId);
      variables.push({
        id,
        name,
        typeId,
        ...(typeId === "struct" ? { typeClassId: "engine:TagContainer" } : {}),
        ...(typeId === "enum" && typeof variable.typeClassId === "string" && variable.typeClassId ? { typeClassId: variable.typeClassId } : {}),
        defaultValue:
          typeId === "tag" ? normalizeTag(variable.defaultValue) :
          typeId === "struct" ? normalizeTagContainer(variable.defaultValue) :
          typeId === "enum" ? (typeof variable.defaultValue === "string" ? variable.defaultValue : "") :
          typeId === "vec3" || typeId === "rotator" ? normalizeStructDefault(typeId, variable.defaultValue) :
          variable.defaultValue !== undefined
            ? variable.defaultValue
            : defaultAnimVariableValue(typeId),
      });
    }
  }
  return variables;
}

function parseRuleGraph(value: unknown): SerializedGraph {
  return isSerializedGraph(value) && value.nodes.length > 0 ? copyGraph(value) : createDefaultTransitionRuleGraph();
}

function parseAnimationObject(value: unknown): SerializedGraph {
  return isSerializedGraph(value) && value.nodes.length > 0 ? copyGraph(value) : createDefaultAnimationObjectGraph();
}

/** A pose graph as stored, or a new one with its output when the document lost it. */
function parsePoseGraph(value: unknown, fallback: () => SerializedGraph): SerializedGraph {
  return isSerializedGraph(value) && value.nodes.length > 0 ? copyGraph(value) : fallback();
}

/** A State Machine card's nominal size, for the sides two states face each other on. */
const ANIM_STATE_CARD = { width: 200, height: 90 };

/**
 * The sides a transition stored without them uses: where its two states face each other, so a pair stored both
 * ways without sides mirrors and shares one wire.
 */
export function facingTransitionSides(
  from: Pick<AnimState, "position"> | undefined,
  to: Pick<AnimState, "position"> | undefined,
): { sourceHandle: string; targetHandle: string } {
  const dx = (to?.position.x ?? 1) - (from?.position.x ?? 0);
  const dy = (to?.position.y ?? 0) - (from?.position.y ?? 0);
  if (Math.abs(dx) / ANIM_STATE_CARD.width >= Math.abs(dy) / ANIM_STATE_CARD.height) {
    return dx >= 0 ? { sourceHandle: "right-out", targetHandle: "left-in" } : { sourceHandle: "left-out", targetHandle: "right-in" };
  }
  return dy >= 0 ? { sourceHandle: "bottom-out", targetHandle: "top-in" } : { sourceHandle: "top-out", targetHandle: "bottom-in" };
}

function parseTransitions(value: unknown, states: ReadonlyArray<Pick<AnimState, "id" | "position">>): AnimTransition[] {
  const transitions: AnimTransition[] = [];
  if (!Array.isArray(value)) return transitions;
  const byId = new Map(states.map((state) => [state.id, state]));
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const transition = row as Record<string, unknown>;
    if (typeof transition.id !== "string") continue;
    if (typeof transition.fromStateId !== "string") continue;
    if (typeof transition.toStateId !== "string") continue;
    const facing = facingTransitionSides(byId.get(transition.fromStateId), byId.get(transition.toStateId));
    transitions.push({
      id: transition.id,
      fromStateId: transition.fromStateId,
      toStateId: transition.toStateId,
      blendSeconds: asFiniteNumber(transition.blendSeconds, 0.1),
      priority: asFiniteNumber(transition.priority, 0),
      ruleGraph: parseRuleGraph(transition.ruleGraph),
      sourceHandle: typeof transition.sourceHandle === "string" ? transition.sourceHandle : facing.sourceHandle,
      targetHandle: typeof transition.targetHandle === "string" ? transition.targetHandle : facing.targetHandle,
    });
  }
  return transitions;
}

/** The dimension stored state graphs say: 2D when any ends in Output Frame. */
function storedDimension(states: unknown): AnimGraphDimension {
  if (!Array.isArray(states)) return "3d";
  return states.some((row) => {
    const graph = row && typeof row === "object" ? (row as Record<string, unknown>).stateGraph : undefined;
    return isSerializedGraph(graph) && graph.nodes.some((node) => node?.type === ANIM_FRAME_OUTPUT_TYPE);
  }) ? "2d" : "3d";
}

function parseStateMachine(value: unknown, dimension: AnimGraphDimension): AnimStateMachine {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const states: AnimState[] = [];
  if (Array.isArray(source.states)) {
    for (const row of source.states) {
      if (!row || typeof row !== "object") continue;
      const state = row as Record<string, unknown>;
      if (typeof state.id !== "string" || state.id === "") continue;
      states.push({
        id: state.id,
        name: typeof state.name === "string" && state.name !== "" ? state.name : state.id,
        position: parsePosition(state.position) ?? defaultAnimStatePosition(states.length),
        stateGraph: parsePoseGraph(state.stateGraph, () => createStateGraph(dimension)),
        ...((events) => (events ? { events } : {}))(parseAnimStateEvents(state.events)),
        ...(state.alwaysResetOnEntry === true ? { alwaysResetOnEntry: true } : {}),
      });
    }
  }
  const entryStateId =
    typeof source.entryStateId === "string" && states.some((state) => state.id === source.entryStateId)
      ? source.entryStateId
      : states[0]?.id ?? "";
  const stateIds = new Set(states.map((state) => state.id));
  const aliases: AnimStateAlias[] = [];
  if (Array.isArray(source.aliases)) {
    for (const row of source.aliases) {
      if (!row || typeof row !== "object") continue;
      const alias = row as Record<string, unknown>;
      if (typeof alias.id !== "string" || alias.id === "" || stateIds.has(alias.id)) continue;
      aliases.push({
        id: alias.id,
        name: typeof alias.name === "string" && alias.name !== "" ? alias.name : alias.id,
        position: parsePosition(alias.position) ?? defaultAnimStatePosition(states.length + aliases.length),
        anyState: alias.anyState === true,
        stateIds: Array.isArray(alias.stateIds)
          ? [...new Set(alias.stateIds.filter((id): id is string => typeof id === "string" && stateIds.has(id)))]
          : [],
      });
    }
  }
  return {
    entryStateId,
    states,
    transitions: parseTransitions(source.transitions, [...states, ...aliases]),
    aliases,
  };
}

/**
 * A stored Animation Graph, or null when `value` has no State Machine. `dimension` (the asset type's) fills a state
 * graph a state lost; without it, the stored state graphs say.
 */
export function parseAnimGraphDocument(
  value: unknown,
  dimension?: AnimGraphDimension,
): AnimGraphDocument | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const machine = source.stateMachine;
  if (!machine || typeof machine !== "object") return null;
  return {
    name: typeof source.name === "string" && source.name !== "" ? source.name : "Locomotion",
    skeletonGuid: typeof source.skeletonGuid === "string" && source.skeletonGuid.trim() !== "" ? source.skeletonGuid.trim() : null,
    previewModelGuid: typeof source.previewModelGuid === "string" && source.previewModelGuid.trim() !== "" ? source.previewModelGuid.trim() : null,
    variables: parseVariables(source),
    stateMachine: parseStateMachine(machine, dimension ?? storedDimension((machine as Record<string, unknown>).states)),
    animationObject: parseAnimationObject(source.animationObject),
  };
}

/** Structural equality for JSON-like clip metadata (events, additive, rootMotion, blendSpace). */
function sameJsonValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!sameJsonValue(a[i], b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  let countA = 0;
  for (const key in recA) {
    if (!Object.prototype.hasOwnProperty.call(recA, key)) continue;
    const valA = recA[key];
    if (valA === undefined) continue;
    countA += 1;
    if (!Object.prototype.hasOwnProperty.call(recB, key) || !sameJsonValue(valA, recB[key])) {
      return false;
    }
  }
  let countB = 0;
  for (const key in recB) {
    if (!Object.prototype.hasOwnProperty.call(recB, key)) continue;
    if (recB[key] !== undefined) countB += 1;
  }
  return countA === countB;
}

function resolvePoseGraphClips(
  graph: SerializedGraph,
  byGuid: ReadonlyMap<string, AnimClipCatalogEntry>,
): SerializedGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (isBlendSpacePlayerType(node.type)) {
      const entry = typeof node.data.assetGuid === "string" ? byGuid.get(node.data.assetGuid) : undefined;
      const blendSpace = entry?.type === blendSpaceAssetType(node.type) ? resolvedBlendSpace(entry, byGuid) : null;
      if (sameJsonValue(node.data.blendSpace ?? null, blendSpace)) return node;
      changed = true;
      const data: Record<string, unknown> = { ...node.data };
      if (blendSpace) data.blendSpace = blendSpace; else delete data.blendSpace;
      return { ...node, data };
    }
    if (!isPoseClipNodeType(node.type)) return node;
    const entry = typeof node.data.assetGuid === "string" ? byGuid.get(node.data.assetGuid) : undefined;
    if (!entry) return node;
    const sprite = node.type.startsWith("anim.frame.");
    // Clips are Animation or Sprite Animation assets; any other guid resolves to nothing and plays nothing.
    if (sprite ? entry.type !== "SpriteAnimation" : entry.type !== "Animation") return node;
    const clipName = sprite ? "" : entry.clipName ?? "";
    const durationMs = typeof entry.durationMs === "number" && Number.isFinite(entry.durationMs) && entry.durationMs > 0
      ? entry.durationMs
      : undefined;
    const frameStarts = sprite && entry.frameStarts && entry.frameStarts.length > 0 ? entry.frameStarts : undefined;
    const events = entry.events && entry.events.length > 0 ? entry.events : undefined;
    const additive = sprite ? undefined : resolvedClipAdditive(entry, byGuid);
    const rootMotion = sprite ? undefined : entry.rootMotion;
    if (
      node.data.clipName === clipName &&
      node.data.durationMs === durationMs &&
      sameJsonValue(node.data.frameStarts ?? null, frameStarts ?? null) &&
      sameJsonValue(node.data.events ?? null, events ?? null) &&
      sameJsonValue(node.data.additive ?? null, additive ?? null) &&
      sameJsonValue(node.data.rootMotion ?? null, rootMotion ?? null)
    ) return node;
    changed = true;
    const data: Record<string, unknown> = { ...node.data, clipName };
    if (durationMs !== undefined) data.durationMs = durationMs; else delete data.durationMs;
    if (frameStarts) data.frameStarts = frameStarts; else delete data.frameStarts;
    if (events) data.events = events; else delete data.events;
    if (additive) data.additive = additive; else delete data.additive;
    if (rootMotion) data.rootMotion = rootMotion; else delete data.rootMotion;
    return { ...node, data };
  });
  return changed ? { ...graph, nodes } : graph;
}

/**
 * An additive Animation's base pose for render: the rest pose, its own first frame, or its base Animation at the base
 * time (over that Animation's Duration). A base Animation the catalog lacks falls back to the rest pose. Undefined for
 * an Animation that is not additive.
 */
export function resolvedClipAdditive(entry: AnimClipCatalogEntry, byGuid: ReadonlyMap<string, AnimClipCatalogEntry>): ResolvedClipAdditive | undefined {
  const additive = entry.additive;
  if (!additive) return undefined;
  if (additive.base === "firstFrame") {
    return { base: "clip", clipAssetGuid: entry.guid, clipName: entry.clipName ?? "", normalisedTime: 0 };
  }
  const base = additive.base === "animation" && additive.animationGuid ? byGuid.get(additive.animationGuid) : undefined;
  if (!base || base.type !== "Animation") return { base: "restPose" };
  const durationMs = typeof base.durationMs === "number" && base.durationMs > 0 ? base.durationMs : 1000;
  const normalisedTime = Math.min(1, Math.max(0, (additive.timeMs ?? 0) / durationMs));
  return { base: "clip", clipAssetGuid: base.guid, clipName: base.clipName ?? "", normalisedTime };
}

/** The asset type a Blend Space Player node plays. */
function blendSpaceAssetType(nodeType: string): "BlendSpace" | "SpriteBlendSpace" {
  return nodeType === ANIM_POSE_BLEND_SPACE_PLAYER_TYPE ? "BlendSpace" : "SpriteBlendSpace";
}

/**
 * A Blend Space or Sprite Blend Space as its player plays it: each sample with its clip name, length, Animation Events,
 * additive base and root motion (a Sprite Blend Space's with its hysteresis and Keep Time). Null for any other entry.
 */
export function resolvedBlendSpace(
  entry: AnimClipCatalogEntry,
  byGuid: ReadonlyMap<string, AnimClipCatalogEntry>,
): BlendSpaceNodeData | null {
  if (!entry.blendSpace || (entry.type !== "BlendSpace" && entry.type !== "SpriteBlendSpace")) return null;
  // A sample plays only an Animation (3D) or a Sprite Animation (2D); anything else is dropped.
  const clipType = entry.type === "BlendSpace" ? "Animation" : "SpriteAnimation";
  const resolved = {
    axes: entry.blendSpace.axes.map((axis) => ({ min: axis.min, max: axis.max, wrap: axis.wrap, smoothingSeconds: axis.smoothingSeconds })),
    samples: entry.blendSpace.samples.flatMap((sample) => {
      const clip = byGuid.get(sample.animationGuid);
      if (!clip || clip.type !== clipType) return [];
      const durationMs = typeof clip.durationMs === "number" && Number.isFinite(clip.durationMs) && clip.durationMs > 0 ? clip.durationMs : 1000;
      return [{
        animationGuid: sample.animationGuid,
        clipName: clipType === "Animation" ? clip.clipName ?? "" : "",
        durationMs,
        x: sample.x,
        y: sample.y,
        rateScale: sample.rateScale,
        ...(clip.events && clip.events.length > 0 ? { events: clip.events } : {}),
        ...((additive) => (additive ? { additive } : {}))(clipType === "Animation" ? resolvedClipAdditive(clip, byGuid) : undefined),
        ...(clipType === "Animation" && clip.rootMotion ? { rootMotion: clip.rootMotion } : {}),
      }];
    }),
  };
  return entry.type === "BlendSpace"
    ? { ...resolved, eventMode: entry.blendSpace.eventMode ?? "highestWeight" }
    : { ...resolved, hysteresis: entry.blendSpace.hysteresis ?? 0, keepTime: entry.blendSpace.keepTime !== false };
}

/**
 * Fill each player's clip name, length, frame count and Animation Events, and each Blend Space Player's Blend Space
 * (with its samples' events), from the catalog. Keep Animation guids.
 */
export function resolveAnimGraphClips(
  doc: AnimGraphDocument,
  catalog: readonly AnimClipCatalogEntry[],
): AnimGraphDocument {
  if (catalog.length === 0) return doc;
  const byGuid = new Map(catalog.map((entry) => [entry.guid, entry]));
  let changed = false;
  const states = doc.stateMachine.states.map((state) => {
    const stateGraph = resolvePoseGraphClips(state.stateGraph, byGuid);
    if (stateGraph === state.stateGraph) return state;
    changed = true;
    return { ...state, stateGraph };
  });
  return changed ? { ...doc, stateMachine: { ...doc.stateMachine, states } } : doc;
}
