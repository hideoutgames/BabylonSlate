import type { SerializedGraph } from "@haptic/core";
import {
  animBoneAxisVector,
  animBranchFilterKey,
  parseAnimBoneModifyMode,
  parseAnimBoneSpace,
  normalizeAnimFootPlacement,
  normalizeAnimSpringBoneSettings,
  parseAnimTargetSpace,
  rotatorToQuat,
  type AnimSpringBoneSettings,
  type AnimBoneChannel,
  type AnimBoneModifier,
  type AnimLayerBlend,
  type AnimLayerMaskRef,
} from "@haptic/core";
import {
  ANIM_MAX_MIXED_BLENDS,
  ANIM_MAX_MIXED_STATES,
  animAliasStates,
  animPoseGraphKey,
  type AnimClipLayer,
  type AnimEvalState,
  type AnimGraphDocument,
  type AnimGraphInputs,
  type AnimLeavingState,
  type AnimMachineEvalState,
  type AnimPlayerClock,
  type AnimPoseData,
  type AnimState,
  type AnimStateFacts,
  type AnimStateMachine,
  type AnimSyncGroupClock,
  type AnimTransition,
} from "./graph";
import {
  blendSpaceAxisDelta,
  blendSpaceAxisValue,
  blendSpaceWeightsPrepared,
  nearestBlendSpaceSample,
  prepareBlendSpace,
  type BlendSpaceLayout,
  type PreparedBlendSpace,
} from "./blend-space";
import {
  ANIM_FRAME_FLIP_TYPE,
  ANIM_FRAME_SELECT_BY_BOOL_TYPE,
  ANIM_FRAME_SELECT_BY_INT_TYPE,
  ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE,
  ANIM_POSE_BLEND_BY_BOOL_TYPE,
  ANIM_POSE_BLEND_BY_INT_TYPE,
  ANIM_POSE_BLEND_TYPE,
  ANIM_POSE_APPLY_ADDITIVE_TYPE,
  ANIM_CONTROL_TRANSFORM_BONE_TYPE,
  ANIM_CONTROL_LOOK_AT_TYPE,
  ANIM_CONTROL_TWO_BONE_IK_TYPE,
  ANIM_CONTROL_SPRING_BONES_TYPE,
  ANIM_CONTROL_FOOT_PLACEMENT_TYPE,
  ANIM_POSE_LAYERED_BLEND_TYPE,
  ANIM_POSE_SAVE_CACHED_TYPE,
  ANIM_POSE_SEQUENCE_EVALUATOR_TYPE,
  ANIM_POSE_USE_CACHED_TYPE,
  ANIM_FRAME_SLOT_TYPE,
  isSlotNodeType,
  slotNodeName,
  blendSpaceNodeData,
  cachedPoseName,
  isBlendSpacePlayerType,
  isPoseOutputType,
  isPosePlayerType,
  layeredBlendFilters,
  parseResolvedClipAdditive,
  type ResolvedClipAdditive,
  poseClipData,
  poseGraphIndex,
  poseInputPins,
  poseInputSource,
  poseNodeDefault,
  poseSyncGroup,
  primaryPosePlayer,
  poseClipEvents,
  poseClipRootMotion,
  type BlendSpaceNodeAxis,
  type BlendSpaceNodeSample,
  type PoseGraphIndex,
} from "./pose-graph";
import {
  animRootMotionDelta,
  sumAnimRootMotion,
  type AnimClipRootMotion,
  type AnimRootMotionDelta,
} from "./root-motion";
import { advanceAnimSlots, slotClock, type AnimSlotEvent, type AnimSlotPlayback, type AnimSlotState } from "./slots";
import {
  animClipEventSpan,
  animClipSweep,
  animSweepCrossingsInto,
  type AnimClipEvent,
  type AnimClipSweep,
  type AnimEventAction,
  type AnimFiredEvent,
  type AnimFiredEventPhase,
  type AnimOpenWindow,
} from "./events";

type GraphNode = SerializedGraph["nodes"][number];

/** A state with no player keeps a one-second looping clock for its facts. */
const STATE_CLOCK_MS = 1000;
/** Cached poses used inside cached poses are followed this deep when summing their weights. */
const MAX_CACHED_POSE_DEPTH = 16;
/** A Blend Space sample below this weight adds no layer. */
const BLEND_SPACE_MIN_WEIGHT = 1e-4;
const NO_TRANSITIONS: readonly AnimTransition[] = [];

/** A clip event a visit crossed, at the source's weight in its graph; the State Machine scales it with its state. */
interface PendingEvent {
  name: string;
  phase: AnimFiredEventPhase;
  clipAssetGuid: string;
  stateId: string;
  action: AnimEventAction | null;
  weight: number;
  triggerWeight: number;
  /** The player or Blend Space sample it plays on. */
  source: string;
  /** A window's key, shared by its begin and end. */
  window?: string;
}

/** A source started over this tick: any window still open on it ends first. */
interface PendingRestart {
  restart: string;
}

/**
 * A Use Cached Pose, at its weight: the cached pose's events fire once a tick, at the first use, at the uses' summed
 * weight (`resolveCachedPoseEvents`).
 */
interface PendingCachedUse {
  cached: string;
  weight: number;
}

type Pending = PendingEvent | PendingRestart | PendingCachedUse;

/**
 * What one visit of a pose graph produced: its layers, the events it crossed, the sources it played and the bone
 * changes it made, each weighted.
 */
interface PoseVisit {
  layers: AnimClipLayer[];
  pending: Pending[];
  sources: Array<{ key: string; weight: number }>;
  modifiers: AnimBoneModifier[];
  /** The root motion its clips made this tick, each by its weight. */
  motion: RootMotionPart[];
}

type RootMotionPart = AnimRootMotionDelta & { weight: number };

const EMPTY_VISIT: PoseVisit = { layers: [], pending: [], sources: [], modifiers: [], motion: [] };
const EMPTY_RECORD: Readonly<Record<string, never>> = Object.freeze({});
const scratchCrossings: number[] = [];

function hasOwnKeys(record: Record<string, unknown>): boolean {
  for (const _ in record) return true;
  return false;
}

function scaleVisit(visit: PoseVisit, weight: number): PoseVisit {
  if (weight === 1 || visit === EMPTY_VISIT) return visit;
  if (weight <= 0 && visit.pending.length === 0) return EMPTY_VISIT;
  return {
    layers: scaleLayers(visit.layers, weight),
    pending: visit.pending.length === 0
      ? EMPTY_VISIT.pending
      : visit.pending.map((item) => ("restart" in item ? item : { ...item, weight: item.weight * weight })),
    sources: visit.sources.length === 0
      ? EMPTY_VISIT.sources
      : visit.sources.map((source) => ({ ...source, weight: source.weight * weight })),
    modifiers: weight > 0 && visit.modifiers.length > 0
      ? visit.modifiers.map((modifier) => scaleChange(modifier, weight))
      : EMPTY_VISIT.modifiers,
    motion: visit.motion.length === 0 || weight <= 0
      ? EMPTY_VISIT.motion
      : visit.motion.map((part) => ({ ...part, weight: part.weight * weight })),
  };
}

/** The State Machine's crossfade among an evaluation's blends of bone changes; `ctx.changeBlends` numbers the others. */
const CROSSFADE_BLEND = 0;

/** A bone change at `weight` of itself: by its Alpha, or by the weight of the outermost blend side it is on. */
function scaleChange(change: AnimBoneModifier, weight: number): AnimBoneModifier {
  if (weight === 1) return change;
  if (!change.sides) return { ...change, alpha: change.alpha * weight };
  const [outer, ...inner] = change.sides;
  return { ...change, sides: [{ ...outer!, weight: outer!.weight * weight }, ...inner] };
}

/** Bone changes as one side of a blend whose other sides change bones too. */
function onSide(changes: readonly AnimBoneModifier[], blend: number, side: number, weight: number): AnimBoneModifier[] {
  return changes.map((change) => ({ ...change, sides: [{ blend, side, weight }, ...(change.sides ?? [])] }));
}

/** A bone change a pose graph reached, before `weight` (that of the pose it is part of) applies to it. */
interface WeighedChange {
  change: AnimBoneModifier;
  weight: number;
}

/** The changes one input of a blend made: `changes[start]` up to the next input's, at the input's weight. */
interface ChangeSideRange {
  start: number;
  weight: number;
  /** The input's place in a Layered Blend per Bone, which weighs it per bone. */
  mask?: AnimLayerMaskRef;
}

/**
 * Marks the changes a blend's inputs made as its sides when more than one input changes bones, so that render mixes
 * the inputs' results. A single input's changes only weigh as much as it does.
 */
function markSides(ctx: EvalContext, changes: WeighedChange[], ranges: readonly ChangeSideRange[]): void {
  const endOf = (side: number) => ranges[side + 1]?.start ?? changes.length;
  if (ranges.filter(({ start }, side) => endOf(side) > start).length < 2) return;
  const blend = ++ctx.changeBlends;
  ranges.forEach(({ start, weight, mask }, side) => {
    for (let at = start; at < endOf(side); at++) {
      const { change, weight: own } = changes[at]!;
      const { masks, ...inside } = scaleChange(change, own / weight);
      const rest = mask ? masks?.filter((ref) => ref.blend !== mask.blend) : masks;
      changes[at] = {
        change: {
          ...inside,
          ...(rest?.length ? { masks: rest } : {}),
          sides: [{ blend, side, weight: 1, ...(mask ? { masks: [mask] } : {}) }, ...(inside.sides ?? [])],
        },
        weight,
      };
    }
  });
}

/** A state's own event (Enter, Exit, Fully Blended), which always fires. */
function pushStateEvent(pending: Pending[], name: string | undefined, stateId: string): void {
  if (!name) return;
  pending.push({ name, phase: "event", clipAssetGuid: "", stateId, action: null, weight: 1, triggerWeight: 0, source: "" });
}

/**
 * The events a source crossed in `sweep`, in the order it crossed them: single events and each window's begin and
 * end. `durationMs` is one pass of the clip the events are on.
 */
function sweepEvents(
  pending: Pending[],
  events: readonly AnimClipEvent[],
  sweep: AnimClipSweep,
  durationMs: number,
  clipAssetGuid: string,
  stateId: string,
  weight: number,
  source: string,
): void {
  if (events.length === 0) return;
  let crossed: Array<{ position: number; order: number; event: PendingEvent }> | null = null;
  for (let index = 0; index < events.length; index++) {
    const event = events[index]!;
    const span = animClipEventSpan(event, durationMs);
    // Played backwards, a window begins where it ends and ends where it begins.
    const begin = sweep.backwards && span.end !== null ? span.end : span.begin;
    const beginCount = animSweepCrossingsInto(sweep, begin, scratchCrossings);
    if (span.end === null) {
      if (beginCount === 0) continue;
      crossed ??= [];
      for (let i = 0; i < beginCount; i++) {
        crossed.push({
          position: scratchCrossings[i]!,
          order: index * 2,
          event: {
            name: event.name,
            phase: "event",
            clipAssetGuid,
            stateId,
            action: event.action,
            weight,
            triggerWeight: event.triggerWeight,
            source,
          },
        });
      }
      continue;
    }
    let windowKey: string | undefined;
    if (beginCount > 0) {
      crossed ??= [];
      windowKey = `${source}#${index}`;
      for (let i = 0; i < beginCount; i++) {
        crossed.push({
          position: scratchCrossings[i]!,
          order: index * 2,
          event: {
            name: event.name,
            phase: "begin",
            clipAssetGuid,
            stateId,
            action: event.action,
            weight,
            triggerWeight: event.triggerWeight,
            source,
            window: windowKey,
          },
        });
      }
    }
    const endCount = animSweepCrossingsInto(sweep, sweep.backwards ? span.begin : span.end, scratchCrossings);
    if (endCount > 0) {
      crossed ??= [];
      windowKey ??= `${source}#${index}`;
      // An end at the begin's own position: a window as long as the pass ends the one the last pass opened, before the
      // next begins; one clamped to the clip's end closes right after it opens.
      const order = span.end - span.begin >= 1 ? index * 2 - 1 : index * 2 + 1;
      for (let i = 0; i < endCount; i++) {
        crossed.push({
          position: scratchCrossings[i]!,
          order,
          event: {
            name: event.name,
            phase: "end",
            clipAssetGuid,
            stateId,
            action: null,
            weight,
            triggerWeight: event.triggerWeight,
            source,
            window: windowKey,
          },
        });
      }
    }
  }
  if (!crossed) return;
  if (crossed.length > 1) crossed.sort((a, b) => (sweep.backwards ? b.position - a.position : a.position - b.position) || a.order - b.order);
  for (let i = 0; i < crossed.length; i++) pending.push(crossed[i]!.event);
}

const EMPTY_FIRED: AnimFiredEvent[] = [];
const EMPTY_OPEN = new Map<string, AnimOpenWindow>();

interface AnimEvalScratch {
  cachedPoses: Map<string, PoseVisit | null>;
  stateFacts: Map<string, AnimStateFacts>;
  blendSpaces: Map<string, BlendSpaceTick>;
  syncGroups: Map<string, { phase: number; leaderWeight: number; leaderCycleMs: number }>;
  playing: Map<string, number>;
  open: Map<string, AnimOpenWindow>;
  totals: Map<string, number>;
  placed: Set<string>;
}

const evalScratchPool: AnimEvalScratch[] = [];

function acquireEvalScratch(): AnimEvalScratch {
  return evalScratchPool.pop() ?? {
    cachedPoses: new Map(),
    stateFacts: new Map(),
    blendSpaces: new Map(),
    syncGroups: new Map(),
    playing: new Map(),
    open: new Map(),
    totals: new Map(),
    placed: new Set(),
  };
}

/** Emptying a Map or Set makes it a new table even when it is empty already, as most of these are for most actors. */
function emptied(kept: Map<unknown, unknown> | Set<unknown>): void {
  if (kept.size > 0) kept.clear();
}

function releaseEvalScratch(scratch: AnimEvalScratch): void {
  emptied(scratch.cachedPoses);
  emptied(scratch.stateFacts);
  emptied(scratch.blendSpaces);
  emptied(scratch.syncGroups);
  emptied(scratch.playing);
  emptied(scratch.open);
  emptied(scratch.totals);
  emptied(scratch.placed);
  if (evalScratchPool.length < 4) evalScratchPool.push(scratch);
}

/**
 * Fires a tick's events in order: a single event or a window's begin at or above its Trigger Weight, a window's end
 * once it began; then the end of every open window whose source no longer plays.
 */
function fireEvents(
  pending: readonly Pending[],
  sources: ReadonlyMap<string, number>,
  previousOpen: Readonly<Record<string, AnimOpenWindow>> | undefined,
  openScratch: Map<string, AnimOpenWindow>,
): { fired: AnimFiredEvent[]; open: Map<string, AnimOpenWindow> } {
  if (pending.length === 0 && !previousOpen) {
    return { fired: EMPTY_FIRED, open: EMPTY_OPEN };
  }
  const open = openScratch;
  open.clear();
  if (previousOpen) {
    for (const key in previousOpen) open.set(key, previousOpen[key]!);
  }
  const fired: AnimFiredEvent[] = [];
  const end = (key: string, window: AnimOpenWindow) => {
    open.delete(key);
    fired.push({ name: window.name, phase: "end", clipAssetGuid: window.clipAssetGuid, stateId: window.stateId, action: null });
  };
  for (const item of pending) {
    // Use markers are resolved before firing.
    if ("cached" in item) continue;
    if ("restart" in item) {
      // A Blend Space's samples play under its key.
      if (open.size > 0) {
        const prefix = `${item.restart}@`;
        for (const [key, window] of open) {
          if (window.source === item.restart || window.source.startsWith(prefix)) end(key, window);
        }
      }
      continue;
    }
    const playing = item.weight > 0 && item.weight + 1e-9 >= item.triggerWeight;
    if (item.phase === "event") {
      if (playing) fired.push({ name: item.name, phase: "event", clipAssetGuid: item.clipAssetGuid, stateId: item.stateId, action: item.action });
    } else if (item.phase === "begin") {
      if (playing && item.window && !open.has(item.window)) {
        open.set(item.window, { name: item.name, clipAssetGuid: item.clipAssetGuid, stateId: item.stateId, source: item.source });
        fired.push({ name: item.name, phase: "begin", clipAssetGuid: item.clipAssetGuid, stateId: item.stateId, action: item.action });
      }
    } else if (item.window) {
      const window = open.get(item.window);
      if (window) end(item.window, window);
    }
  }
  if (open.size > 0) {
    for (const [key, window] of open) {
      if (!((sources.get(window.source) ?? 0) > 0)) end(key, window);
    }
  }
  return { fired, open };
}

interface MachineIndex {
  states: Map<string, AnimState>;
  /** Outgoing transitions per source state in priority order, then document order. */
  outgoing: Map<string, readonly AnimTransition[]>;
  /** Each Save Cached Pose by name, the first in state order where names repeat (`anim.duplicateCachedPose`). */
  cachedPoses: Map<string, { stateId: string; graph: SerializedGraph; node: GraphNode }>;
}

const machineIndexes = new WeakMap<AnimStateMachine, MachineIndex>();

function machineIndex(machine: AnimStateMachine): MachineIndex {
  let index = machineIndexes.get(machine);
  if (!index) {
    const grouped = new Map<string, Array<{ row: AnimTransition; index: number }>>();
    const add = (stateId: string, row: AnimTransition, position: number) => {
      const group = grouped.get(stateId);
      if (group) group.push({ row, index: position });
      else grouped.set(stateId, [{ row, index: position }]);
    };
    const aliases = new Map((machine.aliases ?? []).map((alias) => [alias.id, alias]));
    machine.transitions.forEach((row, position) => {
      const alias = aliases.get(row.fromStateId);
      if (!alias) {
        add(row.fromStateId, row, position);
        return;
      }
      // A State Alias's transition leaves from each state it covers, but never re-enters the one playing.
      for (const stateId of animAliasStates(machine, alias)) {
        if (stateId !== row.toStateId) add(stateId, row, position);
      }
    });
    const outgoing = new Map<string, readonly AnimTransition[]>();
    for (const [stateId, entries] of grouped) {
      entries.sort((a, b) => a.row.priority - b.row.priority || a.index - b.index);
      outgoing.set(stateId, entries.map((entry) => entry.row));
    }
    const cachedPoses: MachineIndex["cachedPoses"] = new Map();
    for (const state of machine.states) {
      for (const node of state.stateGraph.nodes) {
        const name = node.type === ANIM_POSE_SAVE_CACHED_TYPE ? cachedPoseName(node) : "";
        if (name && !cachedPoses.has(name)) cachedPoses.set(name, { stateId: state.id, graph: state.stateGraph, node });
      }
    }
    index = { states: new Map(machine.states.map((state) => [state.id, state])), outgoing, cachedPoses };
    machineIndexes.set(machine, index);
  }
  return index;
}

/** Per-evaluation scratch: the previous clocks, the ones this tick writes, and each graph's data. */
interface EvalContext {
  inputs: AnimGraphInputs;
  machine: AnimStateMachine;
  /** The tick's time step, which cached poses advance by whichever state first uses them. */
  dtSeconds: number;
  /** The Layered Blend per Bone nodes reached this tick, which layers' and bone changes' masks index. */
  layerBlends: AnimLayerBlend[];
  /** How many blends had bone changes on more than one side this tick, which numbers them (`AnimChangeSide.blend`). */
  changeBlends: number;
  /** Each cached pose evaluated this tick by name; a null visit is one still being evaluated (a cycle reads nothing). */
  cachedPoses: Map<string, PoseVisit | null>;
  /** The facts of each state in play from before this tick's advance: the active one's and that of the one blending out. */
  stateFacts: Map<string, AnimStateFacts>;
  /** The slot animations playing this tick, advanced once before the State Machine runs. */
  slots: Readonly<Record<string, AnimSlotState>>;
  previousPlayers: Readonly<Record<string, AnimPlayerClock>>;
  players: Record<string, AnimPlayerClock>;
  previousSelectors: Readonly<Record<string, number[]>>;
  selectors: Record<string, number[]>;
  /** Each Blend Space Player's weights this tick, worked out once for its state clock and its layers. */
  blendSpaces: Map<string, BlendSpaceTick>;
  dtMs: number;
  previousLookAtTargets: Readonly<Record<string, number[]>>;
  lookAtTargets: Record<string, number[]>;
  previousSyncGroups: Readonly<Record<string, AnimSyncGroupClock>>;
  /** The event windows open since last tick, by source. */
  previousOpenWindows: AnimEvalState["openWindows"];
  /** This tick's Sync Groups: the shared phase and the heaviest member, which sets next tick's pace. */
  syncGroups: Map<string, { phase: number; leaderWeight: number; leaderCycleMs: number }>;
}

/**
 * A Sync Group member's cycle position this tick: the group's, advanced once from last tick by its leader's cycle.
 * The heaviest member (the first at a tie, which is the state being blended into) leads next tick. Null for a group
 * that had no members last tick: its first member keeps its own time and starts the group.
 */
function syncGroupPhase(ctx: EvalContext, group: string, cycleMs: number, weight: number): number | null {
  let entry = ctx.syncGroups.get(group);
  if (!entry) {
    const previous = ctx.previousSyncGroups[group];
    if (!previous) return null;
    const cycle = previous.cycleMs < 0 ? Math.min(-1, previous.cycleMs) : Math.max(1, previous.cycleMs);
    const phase = (((previous.phase + ctx.dtMs / cycle) % 1) + 1) % 1;
    entry = { phase, leaderWeight: -1, leaderCycleMs: previous.cycleMs };
    ctx.syncGroups.set(group, entry);
  }
  if (weight > entry.leaderWeight) {
    entry.leaderWeight = weight;
    entry.leaderCycleMs = cycleMs;
  }
  return entry.phase;
}

/** Whether a running Sync Group went backwards this tick: as last tick's leader plays. */
function groupRunsBackwards(ctx: EvalContext, group: string): boolean {
  return (ctx.previousSyncGroups[group]?.cycleMs ?? 1) < 0;
}

/** Whether a shared phase passed the clip's end, or its start going backwards, since `from`. */
function cameRound(from: number, phase: number, backwards: boolean): boolean {
  // A backwards pass begins at 1, which is the phase 0.
  // So one that lands on the start has gone through already, and does not again as it goes on.
  return backwards ? from > 1e-9 && (phase <= 1e-9 || phase > from + 1e-9) : phase + 1e-9 < from;
}

/** One cycle's length at a Play Rate, in ms: below 0 for one that runs backwards (`runsBackwards`), and next to endless at 0. */
function cycleAt(durationMs: number, playRate: number, backwards: boolean): number {
  return durationMs / (backwards ? Math.min(-0.001, playRate) : Math.max(0.001, playRate));
}

/**
 * A member's clock moved to its Sync Group's phase, or kept (and starting the group) when the group is new. The phase
 * also decides when the member came round since `previous` (undefined for one that just joined): its own clock runs at
 * another rate, over its own `durationMs`.
 */
function syncedClock(
  ctx: EvalContext,
  node: GraphNode,
  previous: AnimPlayerClock | undefined,
  clock: Clock,
  durationMs: number,
  cycleMs: number,
  weight: number,
): Clock {
  const group = poseSyncGroup(node);
  if (!group) return clock;
  const phase = syncGroupPhase(ctx, group, cycleMs, weight);
  if (phase === null) {
    ctx.syncGroups.set(group, { phase: clock.normalised, leaderWeight: weight, leaderCycleMs: cycleMs });
    return clock;
  }
  const backwards = groupRunsBackwards(ctx, group);
  const justLooped = previous !== undefined && cameRound(previous.normalised, phase, backwards);
  return { ...clock, backwards, normalised: phase, timeMs: phase * durationMs, loopCount: (previous?.loopCount ?? 0) + (justLooped ? 1 : 0), justLooped };
}

/**
 * Where a clock's sweep ends. A Sync Group's phase that lands on the clip's start going backwards has counted its pass
 * there (`cameRound`), so the next one begins at the end, as `advanceClock` leaves a clock of its own.
 */
function sweepEnd(clock: Clock): { normalised: number; loopCount: number } {
  return clock.backwards && clock.justLooped && clock.normalised <= 1e-9 ? { normalised: 1, loopCount: clock.loopCount } : clock;
}

/** Whether a node just started playing in a Sync Group that was already running: it played nothing before its phase. */
function joinsSyncGroup(ctx: EvalContext, node: GraphNode, kept: AnimPlayerClock | undefined): boolean {
  const group = poseSyncGroup(node);
  return kept === undefined && (ctx.previousSyncGroups[group] !== undefined || ctx.syncGroups.has(group));
}

interface BlendSpaceTick {
  samples: readonly BlendSpaceNodeSample[];
  weights: readonly number[];
  /** Sprite Blend Space only: the active sample index (-1 when none), avoiding a full weights array. */
  activeIndex?: number;
  /** One cycle of the blend: the samples' lengths (over their rate scales) averaged by weight. */
  cycleMs: number;
  /** A Sprite Blend Space whose sample changed this tick and does not keep time: its cycle starts over. */
  restart: boolean;
}

const EMPTY_WEIGHTS: readonly number[] = Object.freeze([]);
const EMPTY_BLEND_SPACE: BlendSpaceTick = { samples: [], weights: EMPTY_WEIGHTS, activeIndex: -1, cycleMs: STATE_CLOCK_MS, restart: false };

/** A Sprite Blend Space's playing sample, kept beside its eased inputs. */
const SAMPLE_KEY = "#sample";

/** A resolved Blend Space's layout and precomputed geometry, kept per stored object so sorting and triangulation run once. */
const blendSpaceLayouts = new WeakMap<
  object,
  {
    layout: BlendSpaceLayout;
    prepared: PreparedBlendSpace;
    axes: BlendSpaceNodeAxis[];
    samples: BlendSpaceNodeSample[];
    hysteresis: number;
    keepTime: boolean;
  } | null
>();

function blendSpaceLayout(node: GraphNode) {
  const raw = node.data.blendSpace;
  if (!raw || typeof raw !== "object") return null;
  if (blendSpaceLayouts.has(raw)) return blendSpaceLayouts.get(raw)!;
  const space = blendSpaceNodeData(node);
  const [first, second] = space.axes;
  const entry = first && space.samples.length > 0
    ? (() => {
        const axes: BlendSpaceLayout["axes"] = second ? [first, second] : [first];
        const layout: BlendSpaceLayout = { axes, samples: space.samples };
        return {
          layout,
          prepared: prepareBlendSpace(layout),
          axes: space.axes,
          samples: space.samples,
          hysteresis: space.hysteresis ?? 0,
          keepTime: space.keepTime !== false,
        };
      })()
    : null;
  blendSpaceLayouts.set(raw, entry);
  return entry;
}

/** An input eased toward `target` over about the axis's Smoothing Time, the short way round a wrapping axis. */
function smoothAxis(axis: BlendSpaceNodeAxis, previous: number | undefined, target: number, dtSeconds: number): number {
  const value = blendSpaceAxisValue(axis, target);
  if (previous === undefined || !(axis.smoothingSeconds > 0)) return value;
  const step = 1 - Math.exp((-3 * Math.max(0, dtSeconds)) / axis.smoothingSeconds);
  return blendSpaceAxisValue(axis, previous + blendSpaceAxisDelta(axis, previous, value) * step);
}

const scratchBlendPoint = { x: 0, y: 0 };

/**
 * A Blend Space Player's tick: its X and Y eased by their Smoothing Times, the samples' weights there and the length
 * of one shared cycle. A Sprite Blend Space plays only the nearest sample (held by its hysteresis) for that sample's
 * length. Computed once per tick for each key (a fresh visit apart).
 */
function blendSpaceTick(
  ctx: EvalContext,
  key: string,
  node: GraphNode,
  data: AnimPoseData | undefined,
  dtSeconds: number,
  fresh: boolean,
): BlendSpaceTick {
  const cacheKey = fresh ? `${key}\0fresh` : key;
  const cached = ctx.blendSpaces.get(cacheKey);
  if (cached) return cached;
  const resolved = blendSpaceLayout(node);
  if (!resolved) {
    ctx.blendSpaces.set(cacheKey, EMPTY_BLEND_SPACE);
    return EMPTY_BLEND_SPACE;
  }
  const axes = resolved.axes;
  const previous = fresh ? undefined : ctx.previousSelectors[key];
  const x = smoothAxis(axes[0]!, previous?.[0], dataValue(data, node, "x", 0), dtSeconds);
  let smoothed: number[];
  let y = 0;
  if (axes.length > 1) {
    y = smoothAxis(axes[1]!, previous?.[1], dataValue(data, node, "y", 0), dtSeconds);
    smoothed = [x, y];
  } else {
    smoothed = [x];
  }
  ctx.selectors[key] = smoothed;
  scratchBlendPoint.x = x;
  scratchBlendPoint.y = y;
  if (node.type === ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE) {
    const sampleKey = key + SAMPLE_KEY;
    const held = fresh ? undefined : ctx.previousSelectors[sampleKey]?.[0];
    const index = nearestBlendSpaceSample(resolved.layout, scratchBlendPoint, held ?? null, resolved.hysteresis);
    ctx.selectors[sampleKey] = [index];
    const sample = resolved.samples[index];
    const tick: BlendSpaceTick = {
      samples: resolved.samples,
      weights: EMPTY_WEIGHTS,
      activeIndex: index,
      cycleMs: sample ? sample.durationMs / sample.rateScale : STATE_CLOCK_MS,
      restart: held !== undefined && held !== index && !resolved.keepTime,
    };
    ctx.blendSpaces.set(cacheKey, tick);
    return tick;
  }
  const weights = blendSpaceWeightsPrepared(resolved.prepared, scratchBlendPoint);
  let cycleMs = 0;
  const samples = resolved.samples;
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index]!;
    cycleMs += (weights[index] ?? 0) * (sample.durationMs / sample.rateScale);
  }
  const tick: BlendSpaceTick = { samples, weights, cycleMs: cycleMs > 0 ? cycleMs : STATE_CLOCK_MS, restart: false };
  ctx.blendSpaces.set(cacheKey, tick);
  return tick;
}

interface Clock extends AnimPlayerClock {
  /** It plays backwards: from its end to its start. */
  backwards: boolean;
  justLooped: boolean;
  justFinished: boolean;
}

/** At a Play Rate of 0 a clip keeps the direction it last played in. */
function runsBackwards(playRate: number, previous: AnimPlayerClock): boolean {
  return playRate < 0 || (playRate === 0 && previous.backwards === true);
}

/**
 * Moves a clock on by `dtMs` at its Play Rate: below 0 it runs from the clip's end to its start, and a loop starts over
 * at the end; at 0 it holds.
 */
function advanceClock(previous: AnimPlayerClock, dtMs: number, { playRate, durationMs, loop }: { playRate: number; durationMs: number; loop: boolean }): Clock {
  const moved = Number.isFinite(dtMs * playRate) ? Math.abs(dtMs * playRate) : 0, backwards = runsBackwards(playRate, previous);
  if (moved === 0) {
    const timeMs = loop && previous.timeMs > durationMs ? previous.timeMs % durationMs : Math.min(durationMs, previous.timeMs);
    return { timeMs, normalised: timeMs / durationMs, loopCount: previous.loopCount, justLooped: false, justFinished: false, backwards };
  }
  // How far into its pass it is, the way it plays. A looping clip's end and its start are one place.
  let played = backwards ? durationMs - previous.timeMs : previous.timeMs;
  if (loop && played >= durationMs) played = 0;
  played += moved;
  let loops = 0;
  if (loop) {
    while (played >= durationMs) {
      played -= durationMs;
      loops += 1;
      if (loops > 100_000) {
        played %= durationMs;
        break;
      }
    }
  } else played = Math.min(durationMs, played);
  const timeMs = backwards ? durationMs - played : played, normalised = timeMs / durationMs;
  return {
    timeMs,
    normalised,
    loopCount: previous.loopCount + loops,
    justLooped: loops > 0,
    justFinished: !loop && (backwards ? normalised <= 0 && previous.normalised > 0 : normalised >= 1 && previous.normalised < 1),
    backwards,
  };
}

/** How far through a pass a position is, the way the clip plays. */
function progressOf(normalised: number, backwards: boolean, loop: boolean): number {
  if (!backwards) return normalised;
  return loop && normalised <= 0 ? 0 : 1 - normalised;
}

function totalNormalisedTime(loop: boolean, loopCount: number, normalised: number): number {
  return loop ? loopCount + normalised : normalised;
}

/** A clock's facts, `from` one of its passes and position before this tick. All but the position count the way it plays. */
function factsFor(clock: Clock, cycleMs: number, loop: boolean, from: { loopCount: number; normalised: number }): AnimStateFacts {
  const durationSeconds = Math.abs(cycleMs) / 1000;
  const progress = progressOf(clock.normalised, clock.backwards, loop);
  const remainingRatio = Math.max(0, 1 - progress);
  return {
    elapsedSeconds: progress * durationSeconds,
    durationSeconds,
    normalisedTime: clock.normalised,
    remainingSeconds: remainingRatio * durationSeconds,
    remainingRatio,
    looping: loop,
    loopCount: clock.loopCount,
    justLooped: clock.justLooped,
    justFinished: clock.justFinished,
    backwards: clock.backwards,
    totalNormalisedTime: totalNormalisedTime(loop, clock.loopCount, progress),
    previousTotalNormalisedTime: totalNormalisedTime(loop, from.loopCount, progressOf(from.normalised, clock.backwards, loop)),
  };
}

const ZERO_CLOCK: AnimPlayerClock = { timeMs: 0, loopCount: 0, normalised: 0 };
const END_CLOCK: AnimPlayerClock = { timeMs: 1, loopCount: 0, normalised: 1 };
/** Where a Blend Space's cycle starts: at its end when it plays backwards. */
const cycleStart = (playRate: number): AnimPlayerClock => (playRate < 0 ? END_CLOCK : ZERO_CLOCK);

/** A node's data input this tick: the compiled value when the input is wired, else the value stored on the node. */
function dataValue<T>(data: AnimPoseData | undefined, node: GraphNode, pin: string, fallback: T): T {
  const computed = data?.[node.id]?.[pin];
  if (computed !== undefined) {
    if (typeof fallback === "number") return (typeof computed === "number" && Number.isFinite(computed) ? computed : fallback) as T;
    if (typeof fallback === "boolean") return Boolean(computed) as T;
    return computed as T;
  }
  return poseNodeDefault(node, pin, fallback);
}

/** A player's length in ms at its play rate, its play rate and loop flag. */
function playerTiming(node: GraphNode, data: AnimPoseData | undefined): { durationMs: number; playRate: number; loop: boolean } {
  const clip = poseClipData(node);
  const playRate = dataValue(data, node, "playRate", 1);
  return { durationMs: Math.max(1, clip.durationMs), playRate, loop: clip.loop };
}

/**
 * Where a player starts: its Start Position (3D, 0 to 1), or where its Start Frame (2D) begins. One that plays backwards
 * starts at the clip's end instead of its start, as Unreal's Sequence Player does.
 */
function playerStart(node: GraphNode, data: AnimPoseData | undefined, { durationMs, playRate }: { durationMs: number; playRate: number }): AnimPlayerClock {
  let start: number;
  if (node.type.startsWith("anim.frame.")) {
    const starts = Array.isArray(node.data.frameStarts) ? node.data.frameStarts as unknown[] : [];
    const frame = Math.min(starts.length - 1, Math.max(0, Math.trunc(dataValue(data, node, "startFrame", 0))));
    start = Number(starts[frame] ?? 0);
  } else {
    start = dataValue(data, node, "startPosition", 0);
  }
  const authored = Math.min(1, Math.max(0, Number.isFinite(start) ? start : 0));
  const normalised = playRate < 0 && authored === 0 ? 1 : authored;
  return { timeMs: normalised * durationMs, loopCount: 0, normalised };
}

/** Which of a Blend Space's samples fire their events. */
function blendSpaceEventMode(node: GraphNode): "highestWeight" | "all" | "none" {
  const raw = node.data.blendSpace;
  const mode = raw && typeof raw === "object" ? (raw as Record<string, unknown>).eventMode : undefined;
  return mode === "all" || mode === "none" ? mode : "highestWeight";
}

/** A mask list with one more Layered Blend per Bone input inside it. */
function withMask(masks: readonly AnimLayerMaskRef[] | undefined, blend: number, input: number): AnimLayerMaskRef[] {
  return masks ? [...masks, { blend, input }] : [{ blend, input }];
}

/** Each blend input's branch filters as keys, kept per node object (graphs are replaced, never mutated). */
const layeredBlendKeys = new WeakMap<GraphNode, string[]>();

function layeredBlendFilterKeys(node: GraphNode): string[] {
  let keys = layeredBlendKeys.get(node);
  if (!keys) {
    keys = layeredBlendFilters(node).map(animBranchFilterKey);
    layeredBlendKeys.set(node, keys);
  }
  return keys;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** A vector pin's value as `[x, y, z]`, missing components taking `fallback`'s. */
function vectorOf(value: unknown, fallback: number): number[] {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return [finiteOr(row.x, fallback), finiteOr(row.y, fallback), finiteOr(row.z, fallback)];
}

interface StaticTransformBoneConfig {
  bone: string;
  translationMode: ReturnType<typeof parseAnimBoneModifyMode>;
  translationSpace: ReturnType<typeof parseAnimBoneSpace>;
  rotationMode: ReturnType<typeof parseAnimBoneModifyMode>;
  rotationSpace: ReturnType<typeof parseAnimBoneSpace>;
  scaleMode: ReturnType<typeof parseAnimBoneModifyMode>;
  scaleSpace: ReturnType<typeof parseAnimBoneSpace>;
}
const transformBoneConfigs = new WeakMap<GraphNode, StaticTransformBoneConfig>();

function transformBoneConfigOf(node: GraphNode): StaticTransformBoneConfig {
  let config = transformBoneConfigs.get(node);
  if (!config) {
    config = {
      bone: boneOf(node),
      translationMode: parseAnimBoneModifyMode(node.data.translationMode),
      translationSpace: parseAnimBoneSpace(node.data.translationSpace),
      rotationMode: parseAnimBoneModifyMode(node.data.rotationMode),
      rotationSpace: parseAnimBoneSpace(node.data.rotationSpace),
      scaleMode: parseAnimBoneModifyMode(node.data.scaleMode),
      scaleSpace: parseAnimBoneSpace(node.data.scaleSpace),
    };
    transformBoneConfigs.set(node, config);
  }
  return config;
}

/**
 * A Transform Bone's change at `alpha`: its Translation, Rotation (a rotator, sent as a quaternion) and Scale
 * channels whose mode is not Ignore. Null when it names no bone or changes nothing.
 */
function transformBoneModifier(node: GraphNode, data: AnimPoseData | undefined, alpha: number): AnimBoneModifier | null {
  const cfg = transformBoneConfigOf(node);
  if (!cfg.bone || !(alpha > 0)) return null;
  let translation: AnimBoneChannel | undefined;
  if (cfg.translationMode !== "ignore") {
    translation = {
      value: vectorOf(dataValue<unknown>(data, node, "translation", null), 0),
      mode: cfg.translationMode,
      space: cfg.translationSpace,
    };
  }
  let rotation: AnimBoneChannel | undefined;
  if (cfg.rotationMode !== "ignore") {
    const rotator = dataValue<unknown>(data, node, "rotation", null) as Record<string, unknown> | null;
    const q = rotatorToQuat({
      pitch: finiteOr(rotator?.pitch, 0),
      yaw: finiteOr(rotator?.yaw, 0),
      roll: finiteOr(rotator?.roll, 0),
    });
    rotation = { value: [q.x, q.y, q.z, q.w], mode: cfg.rotationMode, space: cfg.rotationSpace };
  }
  let scale: AnimBoneChannel | undefined;
  if (cfg.scaleMode !== "ignore") {
    scale = {
      value: vectorOf(dataValue<unknown>(data, node, "scale", null), 1),
      mode: cfg.scaleMode,
      space: cfg.scaleSpace,
    };
  }
  if (!translation && !rotation && !scale) return null;
  return {
    kind: "transform",
    bone: cfg.bone,
    alpha: Math.min(1, alpha),
    ...(translation ? { translation } : {}),
    ...(rotation ? { rotation } : {}),
    ...(scale ? { scale } : {}),
  };
}

function boneOf(node: GraphNode): string {
  return typeof node.data.bone === "string" ? node.data.bone.trim() : "";
}

interface StaticLookAtConfig {
  bone: string;
  targetSpace: ReturnType<typeof parseAnimTargetSpace>;
  aimAxis: number[];
  upAxis?: number[];
  limitDegrees: number;
  interpSeconds: number;
}
const lookAtConfigs = new WeakMap<GraphNode, StaticLookAtConfig>();

function lookAtConfigOf(node: GraphNode): StaticLookAtConfig {
  let config = lookAtConfigs.get(node);
  if (!config) {
    const up = node.data.upAxis;
    config = {
      bone: boneOf(node),
      targetSpace: parseAnimTargetSpace(node.data.targetSpace),
      aimAxis: animBoneAxisVector(node.data.aimAxis, "z"),
      ...(typeof up === "string" && up !== "none" ? { upAxis: animBoneAxisVector(up, "y") } : {}),
      limitDegrees: Math.min(180, Math.max(0, finiteOr(node.data.limitDegrees, 180))),
      interpSeconds: finiteOr(node.data.interpSeconds, 0),
    };
    lookAtConfigs.set(node, config);
  }
  return config;
}

/**
 * A Look at's target this tick: the one its Target pin gives, or, with an Interpolation Time, last tick's eased toward
 * it (a fresh visit starts at it). Kept in `ctx.lookAtTargets` for next tick.
 */
function easedLookAtTarget(ctx: EvalContext, key: string, node: GraphNode, target: number[], dtSeconds: number, fresh: boolean): number[] {
  const seconds = lookAtConfigOf(node).interpSeconds;
  const previous = fresh ? undefined : ctx.previousLookAtTargets[key];
  let eased = target;
  if (seconds > 0 && previous && previous.length === 3) {
    // Exponential ease: about 95% of the way there after Interpolation Time.
    const t = 1 - Math.exp((-3 * Math.max(0, dtSeconds)) / seconds);
    eased = [
      previous[0]! + (target[0]! - previous[0]!) * t,
      previous[1]! + (target[1]! - previous[1]!) * t,
      previous[2]! + (target[2]! - previous[2]!) * t,
    ];
  }
  ctx.lookAtTargets[key] = eased;
  return eased;
}

/** A Look at's change at `alpha`: its bone aimed at Target. Null when it names no bone. */
function lookAtModifier(node: GraphNode, target: number[], alpha: number): AnimBoneModifier | null {
  const cfg = lookAtConfigOf(node);
  if (!cfg.bone || !(alpha > 0)) return null;
  return {
    kind: "lookAt",
    bone: cfg.bone,
    alpha: Math.min(1, alpha),
    target,
    targetSpace: cfg.targetSpace,
    aimAxis: cfg.aimAxis,
    ...(cfg.upAxis ? { upAxis: cfg.upAxis } : {}),
    limitDegrees: cfg.limitDegrees,
  };
}

interface StaticTwoBoneIkConfig {
  bone: string;
  effectorSpace: ReturnType<typeof parseAnimTargetSpace>;
  useJointTarget: boolean;
  jointTargetSpace: ReturnType<typeof parseAnimTargetSpace>;
  maxStretch: number;
  keepEffectorRotation: boolean;
}
const twoBoneIkConfigs = new WeakMap<GraphNode, StaticTwoBoneIkConfig>();

function twoBoneIkConfigOf(node: GraphNode): StaticTwoBoneIkConfig {
  let config = twoBoneIkConfigs.get(node);
  if (!config) {
    config = {
      bone: boneOf(node),
      effectorSpace: parseAnimTargetSpace(node.data.effectorSpace),
      useJointTarget: node.data.useJointTarget === true,
      jointTargetSpace: parseAnimTargetSpace(node.data.jointTargetSpace),
      maxStretch: Math.max(1, finiteOr(node.data.maxStretch, 1)),
      keepEffectorRotation: node.data.keepEffectorRotation === true,
    };
    twoBoneIkConfigs.set(node, config);
  }
  return config;
}

/** A Two Bone IK's change at `alpha`: its bone reaching Effector. Null when it names no bone. */
function twoBoneIkModifier(node: GraphNode, data: AnimPoseData | undefined, alpha: number): AnimBoneModifier | null {
  const cfg = twoBoneIkConfigOf(node);
  if (!cfg.bone || !(alpha > 0)) return null;
  return {
    kind: "twoBoneIk",
    bone: cfg.bone,
    alpha: Math.min(1, alpha),
    effector: vectorOf(dataValue<unknown>(data, node, "effector", null), 0),
    effectorSpace: cfg.effectorSpace,
    ...(cfg.useJointTarget ? { jointTarget: vectorOf(dataValue<unknown>(data, node, "jointTarget", null), 0) } : {}),
    jointTargetSpace: cfg.jointTargetSpace,
    maxStretch: cfg.maxStretch,
    keepEffectorRotation: cfg.keepEffectorRotation,
  };
}

/** A clip's root motion bone, as a layer names it for render to hold in place across the ground. */
function rootMotionBoneOf(value: unknown): { rootMotionBone?: string } {
  const bone = value && typeof value === "object" ? (value as { bone?: unknown }).bone : undefined;
  return typeof bone === "string" && bone ? { rootMotionBone: bone } : {};
}

/** The base clip an additive clip's layer names; none for the rest pose. */
function additiveBaseOf(additive: ResolvedClipAdditive | undefined): Pick<AnimClipLayer, "additiveBase"> {
  if (additive?.base !== "clip") return {};
  const { clipAssetGuid, clipName, normalisedTime } = additive;
  return { additiveBase: { clipAssetGuid, clipName, normalisedTime } };
}

/** A Foot Placement's change at `alpha`. Null when it names no foot. */
const footPlacementSettings = new WeakMap<GraphNode, ReturnType<typeof normalizeAnimFootPlacement>>();

function footPlacementModifier(node: GraphNode, alpha: number): AnimBoneModifier | null {
  let settings = footPlacementSettings.get(node);
  if (!settings) {
    settings = normalizeAnimFootPlacement(node.data);
    footPlacementSettings.set(node, settings);
  }
  const first = settings.feet[0];
  if (!first || !(alpha > 0)) return null;
  return { kind: "footPlacement", bone: first, alpha: Math.min(1, alpha), ...settings };
}

/** Whether layers under `masks` play on a Layered Blend per Bone's branch only, which root motion leaves out. */
function maskedToBranch(masks: readonly AnimLayerMaskRef[] | undefined): boolean {
  return !!masks && masks.some((mask) => mask.input >= 0);
}

/** A clip's root motion over its sweep, by `weight`: none in an additive context or on a branch alone. */
function addRootMotion(
  motion: RootMotionPart[],
  rootMotion: AnimClipRootMotion | undefined,
  sweep: AnimClipSweep,
  weight: number,
  masks: readonly AnimLayerMaskRef[] | undefined,
  additive: boolean,
): void {
  // A clip with only its bone (a header catalog's) holds the bone and moves nothing.
  const track = rootMotion?.track;
  if (!track || additive || !(weight > 0) || maskedToBranch(masks)) return;
  motion.push({ ...animRootMotionDelta(track, sweep), weight });
}

/** Each Spring Bones node's settings, kept per node object (graphs are replaced, never mutated). */
const springSettings = new WeakMap<GraphNode, AnimSpringBoneSettings>();

/** A Spring Bones change at `alpha`, stepped by this tick's `dtSeconds`. Null when it names no Root Bone. */
function springBonesModifier(node: GraphNode, alpha: number, dtSeconds: number, timeSeconds: number | undefined): AnimBoneModifier | null {
  const bone = boneOf(node);
  if (!bone || !(alpha > 0)) return null;
  let settings = springSettings.get(node);
  if (!settings) {
    settings = normalizeAnimSpringBoneSettings(node.data);
    springSettings.set(node, settings);
  }
  return { kind: "springBones", bone, alpha: Math.min(1, alpha), dtSeconds: Math.max(0, dtSeconds), timeSeconds, settings };
}

/**
 * A cached pose's visit this tick: evaluated in the graph its Save Cached Pose is in, once a tick, at the tick's time
 * step, whichever state uses it first. Its players keep their time across the states that use it. An unknown name,
 * and a cached pose that uses itself, add nothing.
 */
function cachedPoseVisit(ctx: EvalContext, name: string, stateId: string): PoseVisit {
  if (ctx.cachedPoses.has(name)) return ctx.cachedPoses.get(name) ?? EMPTY_VISIT;
  const saved = machineIndex(ctx.machine).cachedPoses.get(name);
  if (!saved) {
    ctx.cachedPoses.set(name, EMPTY_VISIT);
    return EMPTY_VISIT;
  }
  ctx.cachedPoses.set(name, null);
  const graphKey = animPoseGraphKey(saved.stateId);
  const source = poseInputSource(poseGraphIndex(saved.graph), saved.node.id, "pose");
  const visit = source
    ? visitPoseGraph(ctx, graphKey, saved.graph, ctx.inputs.poseData?.(graphKey, ctx.stateFacts.get(saved.stateId) ?? null), ctx.dtSeconds, false, stateId, source)
    : EMPTY_VISIT;
  ctx.cachedPoses.set(name, visit);
  return visit;
}

/**
 * Walks a pose graph from its output (or `start`): advances every player and selector it reaches by `dtSeconds` (a
 * fresh visit starts them over) and returns its clip layers, the clip events its players crossed, the sources that
 * played and its bone changes, at weight 1. `stateId` tags them.
 */
function visitPoseGraph(
  ctx: EvalContext,
  graphKey: string,
  graph: SerializedGraph,
  data: AnimPoseData | undefined,
  dtSeconds: number,
  fresh: boolean,
  stateId: string,
  start?: GraphNode,
): PoseVisit {
  const index = poseGraphIndex(graph);
  if (!index.output && !start) return EMPTY_VISIT;
  const layers: AnimClipLayer[] = [];
  const pending: Pending[] = [];
  const sources: PoseVisit["sources"] = [];
  const changes: WeighedChange[] = [];
  const motion: RootMotionPart[] = [];
  const visited = new Set<string>();
  /** The inputs of a blend of whole poses, at their weights. */
  const visitSides = (
    node: GraphNode, pins: readonly string[], weights: readonly number[],
    weight: number, flipX: boolean, flipY: boolean, masks: AnimLayerMaskRef[] | undefined, additive: boolean,
  ): void => {
    markSides(ctx, changes, pins.map((pin, position) => {
      const side = { start: changes.length, weight: weight * weights[position]! };
      visit(poseInputSource(index, node.id, pin), side.weight, flipX, flipY, masks, additive);
      return side;
    }));
  };
  const visit = (
    node: GraphNode | undefined,
    weight: number,
    flipX: boolean,
    flipY: boolean,
    masks?: AnimLayerMaskRef[],
    additive = false,
  ): void => {
    // A pose output feeds one input, so each node is reached once; a cycle stops here.
    if (!node || visited.has(node.id)) return;
    visited.add(node.id);
    const key = `${graphKey}#${node.id}`;
    const emit = (layer: Omit<AnimClipLayer, "weight" | "stateId">, additiveData: unknown = node.data.additive) => {
      if (weight <= 0) return;
      layers.push({
        ...layer,
        stateId,
        weight,
        ...(flipX ? { flipX: true } : {}),
        ...(flipY ? { flipY: true } : {}),
        ...(masks ? { masks } : {}),
        ...(additive ? { additive: true } : {}),
        ...additiveBaseOf(parseResolvedClipAdditive(additiveData)),
        ...(layer.rootMotionBone ? {} : rootMotionBoneOf(node.data.rootMotion)),
      });
    };
    if (isPoseOutputType(node.type)) {
      visit(firstPoseInput(index, node), weight, flipX, flipY, masks, additive);
      return;
    }
    if (isPosePlayerType(node.type)) {
      const timing = playerTiming(node, data);
      const kept = fresh ? undefined : ctx.previousPlayers[key];
      const previous = kept ?? playerStart(node, data, timing);
      const advanced = advanceClock(previous, dtSeconds * 1000, timing);
      // A looping player in a Sync Group runs at the group's phase.
      const joins = joinsSyncGroup(ctx, node, kept);
      const clock = timing.loop
        ? syncedClock(ctx, node, kept, advanced, timing.durationMs, cycleAt(timing.durationMs, timing.playRate, advanced.backwards), weight)
        : advanced;
      ctx.players[key] = { timeMs: clock.timeMs, loopCount: clock.loopCount, normalised: clock.normalised, backwards: clock.backwards };
      const clip = poseClipData(node);
      if (clip.assetGuid) {
        emit({ clipAssetGuid: clip.assetGuid, clipName: clip.clipName, clipKind: node.type.startsWith("anim.frame.") ? "sprite" : "animation", normalisedTime: clock.normalised });
        // A player starting over counts an event exactly at its start.
        if (!kept) pending.push({ restart: key });
        sources.push({ key, weight });
        const sweep = animClipSweep(timing.loop && joins ? clock : previous, sweepEnd(clock), timing.loop, !kept, clock.backwards);
        sweepEvents(pending, poseClipEvents(node), sweep, timing.durationMs, clip.assetGuid, stateId, weight, key);
        addRootMotion(motion, poseClipRootMotion(node), sweep, weight, masks, additive);
      }
      return;
    }
    if (isBlendSpacePlayerType(node.type)) {
      const tick = blendSpaceTick(ctx, key, node, data, dtSeconds, fresh);
      const playRate = dataValue(data, node, "playRate", 1);
      // Every sample shares one phase; the cycle's length follows the weights, so the phase carries over, not the time.
      const kept = fresh || tick.restart ? undefined : ctx.previousPlayers[key];
      const prior = kept ?? cycleStart(playRate);
      const joins = joinsSyncGroup(ctx, node, kept);
      const clock = syncedClock(
        ctx,
        node,
        kept,
        advanceClock(
          { ...prior, timeMs: prior.normalised * tick.cycleMs },
          dtSeconds * 1000,
          { playRate, durationMs: tick.cycleMs, loop: true },
        ),
        tick.cycleMs,
        cycleAt(tick.cycleMs, playRate, runsBackwards(playRate, prior)),
        weight,
      );
      ctx.players[key] = { timeMs: clock.timeMs, loopCount: clock.loopCount, normalised: clock.normalised, backwards: clock.backwards };
      if (!kept) pending.push({ restart: key });
      const sweep = animClipSweep(joins ? clock : prior, sweepEnd(clock), true, !kept, clock.backwards);
      // A sample's events, at their positions in its own pass, which the shared phase runs through.
      const sampleEvents = (position: number, sampleWeight: number) => {
        const sample = tick.samples[position];
        if (!sample) return;
        const source = `${key}@${position}`;
        sources.push({ key: source, weight: sampleWeight });
        if (sample.events && sample.events.length > 0) {
          sweepEvents(pending, sample.events, sweep, sample.durationMs, sample.animationGuid, stateId, sampleWeight, source);
        }
      };
      if (node.type === ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE) {
        // Frames cannot blend: the playing sample shows alone, flipped as the graph flips it.
        const position = tick.activeIndex ?? -1;
        const playing = position >= 0 ? tick.samples[position] : undefined;
        if (playing) {
          emit({ clipAssetGuid: playing.animationGuid, clipName: "", clipKind: "sprite", normalisedTime: clock.normalised });
          sampleEvents(position, weight);
        }
        return;
      }
      const mode = blendSpaceEventMode(node);
      if (mode === "highestWeight") {
        // One footstep however the blend falls: the heaviest sample's events, at the Blend Space's own weight.
        let heaviest = -1;
        tick.weights.forEach((sampleWeight, position) => {
          if (sampleWeight > BLEND_SPACE_MIN_WEIGHT && (heaviest < 0 || sampleWeight > tick.weights[heaviest]!)) heaviest = position;
        });
        if (heaviest >= 0) sampleEvents(heaviest, weight);
      } else if (mode === "all") {
        tick.weights.forEach((sampleWeight, position) => {
          if (sampleWeight > BLEND_SPACE_MIN_WEIGHT) sampleEvents(position, weight * sampleWeight);
        });
      }
      tick.samples.forEach((sample, position) => {
        const sampleWeight = tick.weights[position] ?? 0;
        if (sampleWeight <= BLEND_SPACE_MIN_WEIGHT || weight <= 0) return;
        addRootMotion(motion, sample.rootMotion, sweep, weight * sampleWeight, masks, additive);
        const rootBone = rootMotionBoneOf(sample.rootMotion);
        layers.push({
          stateId,
          clipAssetGuid: sample.animationGuid,
          clipName: sample.clipName,
          clipKind: "animation",
          normalisedTime: clock.normalised,
          weight: weight * sampleWeight,
          ...(masks ? { masks } : {}),
          ...(additive ? { additive: true } : {}),
          ...additiveBaseOf(sample.additive),
          ...rootBone,
        });
      });
      return;
    }
    if (node.type === ANIM_POSE_SEQUENCE_EVALUATOR_TYPE) {
      const clip = poseClipData(node);
      const time = dataValue(data, node, "normalizedTime", 0);
      if (clip.assetGuid) {
        emit({ clipAssetGuid: clip.assetGuid, clipName: clip.clipName, clipKind: "animation", normalisedTime: Math.min(1, Math.max(0, time)) });
      }
      return;
    }
    if (node.type === ANIM_POSE_BLEND_TYPE) {
      const alpha = Math.min(1, Math.max(0, dataValue(data, node, "alpha", 0.5)));
      visitSides(node, ["a", "b"], [1 - alpha, alpha], weight, flipX, flipY, masks, additive);
      return;
    }
    if (isSlotNodeType(node.type)) {
      // A slot animation shows over the Source, which keeps playing underneath.
      const slot = ctx.slots[slotNodeName(node)];
      const source = poseInputSource(index, node.id, "source");
      const active = slot?.active && slot.active.weight > 0 ? slot.active : undefined;
      const outgoing = slot?.outgoing && slot.outgoing.weight > 0 ? slot.outgoing : undefined;
      const layer = (playback: AnimSlotPlayback) => ({
        clipAssetGuid: playback.clip.assetGuid,
        clipName: playback.clip.clipName,
        clipKind: playback.clip.clipKind,
        normalisedTime: slotClock(playback).normalised,
        ...rootMotionBoneOf(playback.clip.rootMotion),
      });
      if (node.type === ANIM_FRAME_SLOT_TYPE) {
        // Frames cannot blend: the slot's newest play shows alone while it has any weight.
        const shown = active ?? outgoing;
        visit(source, shown ? 0 : weight, flipX, flipY, masks, additive);
        if (shown) emit(layer(shown), undefined);
        return;
      }
      const a = active?.weight ?? 0;
      const b = outgoing?.weight ?? 0;
      const share = a + b > 1 ? 1 / (a + b) : 1;
      visit(source, weight * (1 - Math.min(1, a + b)), flipX, flipY, masks, additive);
      const scaled = (playback: AnimSlotPlayback, slotWeight: number) => {
        if (weight * slotWeight <= 0) return;
        layers.push({
          ...layer(playback),
          stateId,
          weight: weight * slotWeight,
          ...(masks ? { masks } : {}),
          ...(additive ? { additive: true, ...additiveBaseOf(playback.clip.additive) } : {}),
        });
      };
      // A replay of the clip it replaces restarts at once: it shows alone, at both plays' weight.
      const replay = active !== undefined && outgoing?.clip.assetGuid === active.clip.assetGuid;
      if (active) scaled(active, (replay ? a + b : a) * share);
      if (outgoing && !replay) scaled(outgoing, b * share);
      return;
    }
    if (node.type === ANIM_POSE_APPLY_ADDITIVE_TYPE) {
      // The Additive input's clips add their change from their base pose, at Alpha, to the Base input's pose.
      const alpha = Math.min(1, Math.max(0, dataValue(data, node, "alpha", 1)));
      visit(poseInputSource(index, node.id, "base"), weight, flipX, flipY, masks, additive);
      visit(poseInputSource(index, node.id, "additive"), weight * alpha, flipX, flipY, masks, true);
      return;
    }
    if (node.type === ANIM_POSE_LAYERED_BLEND_TYPE) {
      // Each blend input plays at its Blend Weight on its branches' bones; render works out the per-bone weights.
      const filters = layeredBlendFilterKeys(node);
      const weights = filters.map((_, position) =>
        Math.min(1, Math.max(0, dataValue(data, node, `blendWeight${position}`, 1))));
      const blend = weights.some((value) => value > 0) && weight > 0 ? ctx.layerBlends.push({ filters, weights }) - 1 : -1;
      const sides: ChangeSideRange[] = [{ start: changes.length, weight, mask: { blend, input: -1 } }];
      visit(poseInputSource(index, node.id, "basePose"), weight, flipX, flipY, blend < 0 ? masks : withMask(masks, blend, -1), additive);
      filters.forEach((_, position) => {
        const source = poseInputSource(index, node.id, `blendPose${position}`);
        sides.push({ start: changes.length, weight: weight * weights[position]!, mask: { blend, input: position } });
        visit(source, weight * weights[position]!, flipX, flipY, blend < 0 ? masks : withMask(masks, blend, position), additive);
      });
      if (blend >= 0) markSides(ctx, changes, sides);
      return;
    }
    if (node.type === ANIM_POSE_USE_CACHED_TYPE) {
      const name = cachedPoseName(node);
      const cached = cachedPoseVisit(ctx, name, stateId);
      pending.push({ cached: name, weight });
      if (weight <= 0) return;
      for (const layer of cached.layers) {
        const nested = masks && layer.masks ? [...masks, ...layer.masks] : masks ?? layer.masks;
        layers.push({
          ...layer,
          stateId,
          weight: layer.weight * weight,
          ...(nested ? { masks: nested } : {}),
          ...(additive ? { additive: true } : {}),
        });
      }
      for (const source of cached.sources) sources.push({ key: source.key, weight: source.weight * weight });
      // Bone changes and root motion belong to the whole pose: an additive input has none.
      if (additive) return;
      if (!maskedToBranch(masks)) for (const part of cached.motion) motion.push({ ...part, weight: part.weight * weight });
      for (const modifier of cached.modifiers) {
        const nested = masks && modifier.masks ? [...masks, ...modifier.masks] : masks ?? modifier.masks;
        changes.push({ change: nested ? { ...modifier, masks: nested } : modifier, weight });
      }
      return;
    }
    if (
      node.type === ANIM_CONTROL_TRANSFORM_BONE_TYPE || node.type === ANIM_CONTROL_LOOK_AT_TYPE ||
      node.type === ANIM_CONTROL_TWO_BONE_IK_TYPE || node.type === ANIM_CONTROL_SPRING_BONES_TYPE ||
      node.type === ANIM_CONTROL_FOOT_PLACEMENT_TYPE
    ) {
      // The bone changes after the pose it takes, so a change deeper in the graph applies first.
      visit(poseInputSource(index, node.id, "sourcePose"), weight, flipX, flipY, masks, additive);
      if (additive) return;
      const alpha = weight > 0 ? Math.min(1, Math.max(0, dataValue(data, node, "alpha", 1))) : 0;
      const modifier = node.type === ANIM_CONTROL_TRANSFORM_BONE_TYPE
        ? transformBoneModifier(node, data, alpha)
        : node.type === ANIM_CONTROL_TWO_BONE_IK_TYPE
          ? twoBoneIkModifier(node, data, alpha)
          : node.type === ANIM_CONTROL_SPRING_BONES_TYPE
            ? springBonesModifier(node, alpha, dtSeconds, ctx.inputs.timeSeconds)
            : node.type === ANIM_CONTROL_FOOT_PLACEMENT_TYPE
              ? footPlacementModifier(node, alpha)
              : lookAtModifier(node, easedLookAtTarget(ctx, key, node, vectorOf(dataValue<unknown>(data, node, "target", null), 0), dtSeconds, fresh), alpha);
      if (modifier) changes.push({ change: masks ? { ...modifier, masks } : modifier, weight });
      return;
    }
    if (node.type === ANIM_POSE_BLEND_BY_BOOL_TYPE || node.type === ANIM_POSE_BLEND_BY_INT_TYPE) {
      const pins = poseInputPins(node.type, node.data.count);
      const target = node.type === ANIM_POSE_BLEND_BY_BOOL_TYPE
        ? (dataValue(data, node, "active", true) ? 0 : 1)
        : clampIndex(dataValue(data, node, "activeIndex", 0), pins.length);
      const weights = blendSelector(ctx, key, node, pins.length, target, dtSeconds, fresh);
      visitSides(node, pins, weights, weight, flipX, flipY, masks, additive);
      return;
    }
    if (node.type === ANIM_FRAME_SELECT_BY_BOOL_TYPE || node.type === ANIM_FRAME_SELECT_BY_INT_TYPE) {
      // Frames cannot blend: the chosen input shows alone, and the others keep their time.
      const pins = poseInputPins(node.type, node.data.count);
      const target = node.type === ANIM_FRAME_SELECT_BY_BOOL_TYPE
        ? (dataValue(data, node, "active", true) ? 0 : 1)
        : clampIndex(dataValue(data, node, "activeIndex", 0), pins.length);
      pins.forEach((pin, position) => visit(poseInputSource(index, node.id, pin), position === target ? weight : 0, flipX, flipY));
      return;
    }
    if (node.type === ANIM_FRAME_FLIP_TYPE) {
      visit(
        poseInputSource(index, node.id, "frame"),
        weight,
        flipX !== dataValue(data, node, "flipX", false),
        flipY !== dataValue(data, node, "flipY", false),
      );
      return;
    }
    // Rest Pose, Save Cached Pose (read only through its uses) and unknown nodes add no clip: the bones keep their
    // rest pose.
  };
  visit(start ?? index.output, 1, false, false);
  return { layers, pending, sources, modifiers: changes.map(({ change, weight }) => scaleChange(change, weight)), motion };
}

function firstPoseInput(index: PoseGraphIndex, node: GraphNode): GraphNode | undefined {
  for (const pin of poseInputPins(node.type, node.data.count)) {
    const source = poseInputSource(index, node.id, pin);
    if (source) return source;
  }
  return undefined;
}

function clampIndex(value: number, count: number): number {
  const index = Math.round(Number.isFinite(value) ? value : 0);
  return Math.min(count - 1, Math.max(0, index));
}

/**
 * Weights of a Blend Poses by Bool / Int's inputs, easing toward `target` over its blend time (`trueBlendSeconds`
 * and `falseBlendSeconds`, or `blendSeconds`). A fresh visit starts on the target.
 */
function blendSelector(
  ctx: EvalContext,
  key: string,
  node: GraphNode,
  count: number,
  target: number,
  dtSeconds: number,
  fresh: boolean,
): number[] {
  const previous = fresh ? undefined : ctx.previousSelectors[key];
  let weights: number[];
  if (previous && previous.length === count) {
    weights = previous.slice();
  } else {
    weights = new Array<number>(count).fill(0);
    if (target >= 0 && target < count) weights[target] = 1;
  }
  const blendSeconds = node.type === ANIM_POSE_BLEND_BY_BOOL_TYPE
    ? Number(target === 0 ? node.data.trueBlendSeconds ?? 0.2 : node.data.falseBlendSeconds ?? 0.2)
    : Number(node.data.blendSeconds ?? 0.2);
  const step = blendSeconds > 0 && Number.isFinite(blendSeconds) ? Math.max(0, dtSeconds) / blendSeconds : 1;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const w = i === target ? Math.min(1, weights[i]! + step) : Math.max(0, weights[i]! - step);
    weights[i] = w;
    total += w;
  }
  if (total > 0) {
    const invTotal = 1 / total;
    for (let i = 0; i < count; i++) weights[i] = weights[i]! * invTotal;
  } else {
    for (let i = 0; i < count; i++) weights[i] = i === target ? 1 : 0;
  }
  ctx.selectors[key] = weights;
  return weights;
}

function scaleLayers(layers: readonly AnimClipLayer[], weight: number): AnimClipLayer[] {
  return weight <= 0 ? [] : layers.map((layer) => ({ ...layer, weight: layer.weight * weight }));
}

/**
 * A state's clock and facts (`key`: what its players are filed under): its primary player's, else a one-second looping state clock. A Blend Space Player's
 * cycle changes with its weights, so its state carries its phase over (`synced`), not its time.
 */
function stateTiming(
  ctx: EvalContext,
  key: string,
  state: AnimState,
  data: AnimPoseData | undefined,
  dtSeconds: number,
  fresh: boolean,
): { durationMs: number; playRate: number; loop: boolean; synced: boolean; restart: boolean } {
  const player = primaryPosePlayer(state.stateGraph);
  if (!player) return { durationMs: STATE_CLOCK_MS, playRate: 1, loop: true, synced: false, restart: false };
  if (isBlendSpacePlayerType(player.type)) {
    const tick = blendSpaceTick(ctx, `${key}#${player.id}`, player, data, dtSeconds, fresh);
    return { durationMs: tick.cycleMs, playRate: dataValue(data, player, "playRate", 1), loop: true, synced: true, restart: tick.restart };
  }
  return { ...playerTiming(player, data), synced: false, restart: false };
}

/**
 * A state clock whose primary player is in a Sync Group follows the group's phase, as its player does; a wrap past
 * the end counts a loop.
 */
function syncedStateClock(
  ctx: EvalContext,
  state: AnimState,
  clock: Clock,
  start: AnimPlayerClock,
  timing: { durationMs: number; playRate: number; loop: boolean },
): Clock {
  const player = primaryPosePlayer(state.stateGraph);
  if (!player || !timing.loop) return clock;
  const group = poseSyncGroup(player);
  if (!group) return clock;
  const phase = syncGroupPhase(ctx, group, cycleAt(timing.durationMs, timing.playRate, clock.backwards), 1);
  if (phase === null) return clock;
  const backwards = groupRunsBackwards(ctx, group), wrapped = cameRound(start.normalised, phase, backwards);
  return {
    ...clock,
    backwards,
    normalised: phase,
    timeMs: phase * timing.durationMs,
    justLooped: wrapped,
    loopCount: start.loopCount + (wrapped ? 1 : 0),
  };
}

/** Where a state's clock starts on entry: at its primary player's start, else at the start of its cycle. */
function stateStart(state: AnimState, data: AnimPoseData | undefined, timing: { durationMs: number; playRate: number }): AnimPlayerClock {
  const player = primaryPosePlayer(state.stateGraph);
  if (!player || isBlendSpacePlayerType(player.type)) {
    const { loopCount, normalised } = cycleStart(timing.playRate);
    return { timeMs: normalised * timing.durationMs, loopCount, normalised };
  }
  return playerStart(player, data, timing);
}

/** The clock and facts of a state that blends out, one tick on from `facts`: its clock runs on as its players do. */
function leavingClock(
  ctx: EvalContext, key: string, state: AnimState, data: AnimPoseData | undefined, facts: AnimStateFacts, dtSeconds: number,
): { clock: Clock; facts: AnimStateFacts } {
  const timing = stateTiming(ctx, key, state, data, dtSeconds, false);
  const start = timing.restart
    ? { ...stateStart(state, data, timing), loopCount: facts.loopCount }
    : { timeMs: facts.normalisedTime * timing.durationMs, loopCount: facts.loopCount, normalised: facts.normalisedTime, backwards: facts.backwards };
  const clock = syncedStateClock(ctx, state,
    advanceClock(start, dtSeconds * 1000, timing), start, timing);
  return {
    clock,
    facts: factsFor(clock, cycleAt(timing.durationMs, timing.playRate, clock.backwards), timing.loop,
      { loopCount: facts.loopCount, normalised: facts.normalisedTime }),
  };
}

const NO_LEAVING: readonly AnimLeavingState[] = Object.freeze([]);

/** `record` with what it files under `from#...` moved to `to#...`. */
function moveKeys<T>(record: Readonly<Record<string, T>>, from: string, to: string): Readonly<Record<string, T>> {
  const prefix = `${from}#`;
  return Object.fromEntries(Object.entries(record).map(([key, value]) =>
    [key.startsWith(prefix) ? `${to}${key.slice(from.length)}` : key, value]));
}

/**
 * A state with Always Reset on Entry that is entered while it still blends out starts over beside itself: the leaving
 * one takes its players, eased inputs and open event windows along under a key of its own.
 */
function separateEnteredState(ctx: EvalContext, leaving: AnimLeavingState[], enteredKey: string, currentKey: string): void {
  if (!leaving.some((row) => row.key === enteredKey)) return;
  let copy = 1;
  while (`${enteredKey}@${copy}` === currentKey || leaving.some((row) => row.key === `${enteredKey}@${copy}`)) copy++;
  const key = `${enteredKey}@${copy}`;
  leaving.forEach((row, i) => { if (row.key === enteredKey) leaving[i] = { ...row, key }; });
  ctx.previousPlayers = moveKeys(ctx.previousPlayers, enteredKey, key);
  ctx.previousSelectors = moveKeys(ctx.previousSelectors, enteredKey, key);
  ctx.previousLookAtTargets = moveKeys(ctx.previousLookAtTargets, enteredKey, key);
  if (ctx.previousOpenWindows) {
    // A window also names the source it plays on.
    ctx.previousOpenWindows = Object.fromEntries(Object.entries(moveKeys(ctx.previousOpenWindows, enteredKey, key)).map(([id, window]) =>
      [id, window.source.startsWith(`${enteredKey}#`) ? { ...window, source: `${key}${window.source.slice(enteredKey.length)}` } : window]));
  }
}

const NO_VISITS: readonly PoseVisit[] = Object.freeze([]);

/** What a State Machine's states in a mix give together. */
interface StateMix {
  /** The states still blending out after this tick, oldest first. */
  leaving: readonly AnimLeavingState[];
  blendWeights: Record<string, number>;
  /** The visits of the states blending out, oldest first, and the active state's, each at its share. */
  from: readonly PoseVisit[];
  to: PoseVisit;
  layers: AnimClipLayer[];
  sources: PoseVisit["sources"];
  modifiers: AnimBoneModifier[];
  motion: RootMotionPart[];
}

/** A state this tick, played once whichever rows of the mix are of it. */
interface PlayedState {
  key: string;
  stateId: string;
  facts: AnimStateFacts;
  visit: PoseVisit;
}

/** How far through its blend a row of the mix is, from 0 to 1. */
const throughOf = (row: AnimLeavingState): number => Math.min(1, row.elapsedMs / (row.blendSeconds * 1000));

/**
 * Takes the row with the smallest share out of the mix; the state after it takes that share, and every other share
 * stays. Not the oldest: where transitions follow each other at once, that one still holds about half of the mix.
 */
function dropSmallest(leaving: AnimLeavingState[]): void {
  let smallest = 0;
  let share = Infinity;
  let rest = 1;
  for (let i = leaving.length - 1; i >= 0; i--) {
    rest *= 1 - throughOf(leaving[i]!);
    const own = i === 0 ? rest : rest * throughOf(leaving[i - 1]!);
    if (own < share) [smallest, share] = [i, own];
  }
  if (smallest > 0) {
    // The row before now blends into the state after, as far through as the two blends were together.
    const before = leaving[smallest - 1]!;
    const through = 1 - (1 - throughOf(before)) * (1 - throughOf(leaving[smallest]!));
    leaving[smallest - 1] = { ...before, elapsedMs: through * before.blendSeconds * 1000 };
  }
  leaving.splice(smallest, 1);
}

/** The rows of `carried` that go on: a state that is gone, or that a transition to itself restarted, ends its blend and those before it. */
function rowsGoingOn(states: ReadonlyMap<string, AnimState>, carried: readonly AnimLeavingState[], currentKey: string): readonly AnimLeavingState[] {
  let first = 0;
  carried.forEach((row, i) => { if (!states.has(row.stateId) || row.key === restartedKey(currentKey)) first = i + 1; });
  return first === 0 ? carried : carried.slice(first);
}

/** What the state a transition to itself left is filed under, for the one tick its blend lasts. */
const restartedKey = (key: string) => `${key}@restarted`;

/**
 * Blends the states still blending out (`carried`, oldest first) and, with `startedBlend`, the state `left` this tick
 * into the active one. They play on under a new blend, as their own transitions go on: each blends into the next one
 * and the last into the active state. A state that is several of them, or the active one too, plays once, at the sum
 * of its shares.
 */
function mixStates(
  ctx: EvalContext,
  states: ReadonlyMap<string, AnimState>,
  carried: readonly AnimLeavingState[],
  left: PlayedState,
  startedBlend: AnimTransition | null,
  active: PlayedState,
  dtSeconds: number,
): StateMix {
  const dtMs = Math.max(0, dtSeconds) * 1000;
  let leaving = carried.slice();
  if (startedBlend) {
    leaving.push({ stateId: left.stateId, key: left.key, facts: left.facts, elapsedMs: 0, blendSeconds: startedBlend.blendSeconds });
    while (new Set([...leaving.map((row) => row.key), active.key]).size > ANIM_MAX_MIXED_STATES) leaving.shift();
    if (leaving.length > ANIM_MAX_MIXED_BLENDS) dropSmallest(leaving);
  }
  const played = new Map<string, PlayedState>([[left.key, left], [active.key, active]]);
  // The newest first, as the state blended into is visited before the one it blends from.
  for (let i = leaving.length - 1; i >= 0; i--) {
    const row = leaving[i]!;
    if (!played.has(row.key)) {
      const state = states.get(row.stateId)!;
      const data = ctx.inputs.poseData?.(animPoseGraphKey(row.stateId), row.facts);
      const { facts } = leavingClock(ctx, row.key, state, data, row.facts, dtSeconds);
      played.set(row.key, { key: row.key, stateId: row.stateId, facts, visit: visitPoseGraph(ctx, row.key, state.stateGraph, data, dtSeconds, false, row.stateId) });
    }
    leaving[i] = { ...row, facts: played.get(row.key)!.facts, elapsedMs: row.elapsedMs + dtMs };
  }

  // Each row's share: blend(blend(oldest, next, t), ..., t), from the active state back. A blend that is through
  // leaves the states before it no share.
  const shares = new Array<number>(leaving.length).fill(0);
  let toWeight = 1;
  let rest = 1;
  let ended = 0;
  for (let i = leaving.length - 1; i >= 0; i--) {
    const { elapsedMs, blendSeconds } = leaving[i]!;
    const t = Math.min(1, elapsedMs / (blendSeconds * 1000));
    if (t >= 1) {
      ended = i + 1;
      break;
    }
    if (i === leaving.length - 1) toWeight = t;
    else shares[i + 1] = rest * t;
    rest *= 1 - t;
    shares[i] = rest;
  }
  // The states blending out, oldest first, each once with the sum of its rows' shares; the active one takes its own.
  const parts: { state: PlayedState; share: number; side: number }[] = [];
  leaving.forEach((row, i) => {
    if (row.key === active.key) {
      toWeight += shares[i]!;
      return;
    }
    const known = parts.find((part) => part.state.key === row.key);
    if (known) known.share += shares[i]!;
    else parts.push({ state: played.get(row.key)!, share: shares[i]!, side: i });
  });
  const blendWeights: Record<string, number> = {};
  for (const { state, share } of parts) if (share > 0) blendWeights[state.stateId] = (blendWeights[state.stateId] ?? 0) + share;
  blendWeights[active.stateId] = (blendWeights[active.stateId] ?? 0) + toWeight;

  const from: PoseVisit[] = [];
  const changing: { visit: PoseVisit; side: number; share: number }[] = [];
  for (const { state, share, side } of parts) {
    const scaled = scaleVisit(state.visit, share);
    if (scaled === EMPTY_VISIT) continue;
    from.push(scaled);
    if (scaled.modifiers.length > 0) changing.push({ visit: state.visit, side, share });
  }
  const to = scaleVisit(active.visit, toWeight);
  if (to.modifiers.length > 0) changing.push({ visit: active.visit, side: leaving.length, share: toWeight });
  leaving = ended === 0 ? leaving : leaving.slice(ended);
  const mixed = { leaving, blendWeights, from, to };
  if (from.length === 0) return { ...mixed, layers: to.layers, sources: to.sources, modifiers: to.modifiers, motion: to.motion };
  const all = [...from, to];
  return {
    ...mixed,
    layers: all.flatMap((part) => part.layers),
    sources: all.flatMap((part) => part.sources),
    // Several states change bones: each state's changes keep their own alpha, and render mixes the results by share.
    modifiers: changing.length > 1
      ? changing.flatMap(({ visit, side, share }) => onSide(visit.modifiers, CROSSFADE_BLEND, side, share))
      : all.flatMap((part) => part.modifiers),
    motion: all.flatMap((part) => part.motion),
  };
}

/** The State Machine's tick: run its active state's graph and transitions, and blend. */
function evaluateMachine(
  ctx: EvalContext,
  machine: AnimStateMachine,
  previous: AnimMachineEvalState | null,
  dtSeconds: number,
): { state: AnimMachineEvalState; layers: AnimClipLayer[]; pending: Pending[]; sources: PoseVisit["sources"]; modifiers: AnimBoneModifier[]; motion: RootMotionPart[] } {
  const { states, outgoing: outgoingByState } = machineIndex(machine);
  const entryStateId = states.has(machine.entryStateId) ? machine.entryStateId : machine.states[0]?.id;
  let stateId = previous?.stateId ?? entryStateId;
  if (stateId === undefined || !states.has(stateId)) stateId = entryStateId;
  if (stateId === undefined) return { state: idleMachineState(machine.entryStateId), layers: [], pending: [], sources: [], modifiers: [], motion: [] };
  const current = states.get(stateId)!;
  // A jump leaves the target with a negative time, which enters it fresh.
  const sameState = previous !== null && previous.stateId === stateId && previous.timeMs >= 0;
  const entered = !sameState;
  const currentKey = animPoseGraphKey(stateId);
  // Data inputs see the state's facts from before this tick's advance.
  if (previous && previous.leaving.length > 0) for (const row of previous.leaving) ctx.stateFacts.set(row.stateId, row.facts);
  if (previous && sameState) ctx.stateFacts.set(stateId, previous.facts);
  const currentData = ctx.inputs.poseData?.(currentKey, previous && sameState ? previous.facts : null);
  const timing = stateTiming(ctx, currentKey, current, currentData, dtSeconds, entered);
  const start = sameState
    ? timing.restart
      ? { ...stateStart(current, currentData, timing), loopCount: previous.loopCount }
      : {
          timeMs: timing.synced ? previous.normalisedTime * timing.durationMs : previous.timeMs,
          loopCount: previous.loopCount,
          normalised: previous.normalisedTime,
          backwards: previous.facts.backwards,
        }
    : stateStart(current, currentData, timing);
  const clock = syncedStateClock(
    ctx,
    current,
    advanceClock(start, dtSeconds * 1000, timing),
    start,
    timing,
  );
  // A Blend Space that starts over counts from where it was.
  const currentFacts = factsFor(clock, cycleAt(timing.durationMs, timing.playRate, clock.backwards), timing.loop,
    sameState ? { loopCount: previous.loopCount, normalised: previous.normalisedTime } : start);
  const currentVisit = visitPoseGraph(ctx, currentKey, current.stateGraph, currentData, dtSeconds, entered, stateId);

  let nextId = stateId;
  let nextClock: Clock = clock;
  let nextFacts = currentFacts;
  let nextVisit = currentVisit;
  let startedBlend: AnimTransition | null = null;
  let carried: readonly AnimLeavingState[] = previous && previous.leaving.length > 0 ? rowsGoingOn(states, previous.leaving, currentKey) : NO_LEAVING;
  let leftKey = currentKey;
  for (const row of outgoingByState.get(stateId) ?? NO_TRANSITIONS) {
    // A transition to a missing state (`anim.badTransition`) never fires.
    if (!states.has(row.toStateId)) continue;
    const decided = ctx.inputs.decideTransition?.(row, currentFacts) ?? ctx.inputs.transitionRules?.[row.id];
    if (decided && !(decided.enter === true && decided.exit === true)) continue;
    nextId = row.toStateId;
    startedBlend = row.blendSeconds > 0 ? row : null;
    ctx.inputs.transitionTaken?.(row);
    const next = states.get(nextId)!;
    const nextKey = animPoseGraphKey(nextId);
    const playing = nextId === stateId || next.alwaysResetOnEntry ? undefined : carried.find((state) => state.key === nextKey);
    if (playing) {
      // Entered while it still blends out: it carries on from where it is, its two shares one state.
      const nextData = ctx.inputs.poseData?.(nextKey, playing.facts);
      ({ clock: nextClock, facts: nextFacts } = leavingClock(ctx, nextKey, next, nextData, playing.facts, dtSeconds));
      nextVisit = visitPoseGraph(ctx, nextKey, next.stateGraph, nextData, dtSeconds, false, nextId);
      break;
    }
    if (nextId === stateId) {
      // The state left goes by a key of its own, whichever rows are of it.
      leftKey = restartedKey(currentKey);
      carried = carried.map((state) => (state.key === currentKey ? { ...state, key: leftKey } : state));
    } else if (carried.length > 0) {
      const separated = carried.slice();
      separateEnteredState(ctx, separated, nextKey, currentKey);
      carried = separated;
    }
    const nextData = ctx.inputs.poseData?.(nextKey, null);
    const nextTiming = stateTiming(ctx, nextKey, next, nextData, 0, true);
    const nextStart = stateStart(next, nextData, nextTiming);
    // Entering a state whose player shares a Sync Group picks up the group's phase, so a stride carries on.
    nextClock = syncedStateClock(ctx, next, { ...nextStart, justLooped: false, justFinished: false, backwards: nextTiming.playRate < 0 }, nextStart, nextTiming);
    nextClock = { ...nextClock, justLooped: false };
    nextFacts = factsFor(nextClock, cycleAt(nextTiming.durationMs, nextTiming.playRate, nextClock.backwards), nextTiming.loop, nextStart);
    // A self-transition restarts the state, and its blend crossfades from the frame it left.
    nextVisit = visitPoseGraph(ctx, nextKey, next.stateGraph, nextData, 0, true, nextId);
    break;
  }
  const transitioned = nextVisit !== currentVisit;

  const wasBlending = previous !== null && previous.leaving.length > 0;
  const mix = startedBlend || (wasBlending && nextId === stateId)
    ? mixStates(ctx, states, carried, { key: leftKey, stateId, facts: currentFacts, visit: currentVisit }, startedBlend,
        { key: animPoseGraphKey(nextId), stateId: nextId, facts: nextFacts, visit: nextVisit }, dtSeconds)
    : null;
  // Most ticks blend nothing: the state's visit is the machine's as it is, with nothing copied.
  const { layers, sources, modifiers, motion } = mix ?? nextVisit;
  const leaving = mix?.leaving ?? NO_LEAVING;
  const from = mix?.from ?? NO_VISITS;
  const to = mix?.to ?? nextVisit;
  const blendWeights = mix?.blendWeights ?? { [nextId]: 1 };

  // Events in the order they happened: the crossings of the states blending out, oldest first, the state left (its own
  // crossings, then Exit), the state entered (Enter, then its crossings), and Fully Blended once it plays alone.
  const enteredFresh = previous === null || previous.timeMs < 0;
  const fullyBlended = leaving.length === 0 && (transitioned || enteredFresh || (wasBlending && previous?.stateId === nextId));
  let pending: Pending[];
  if (!enteredFresh && !transitioned && !fullyBlended && from.length === 0) {
    pending = to.pending;
  } else {
    pending = [];
    // A jump left a state: its Exit fires before the target's Enter.
    if (enteredFresh && previous?.exitingStateId) {
      pushStateEvent(pending, states.get(previous.exitingStateId)?.events?.exit, previous.exitingStateId);
    }
    if (enteredFresh) pushStateEvent(pending, current.events?.enter, stateId);
    if (transitioned) {
      // A crossfade keeps the left state playing in `from`; an instant transition stops it at once.
      for (const part of from) for (const item of part.pending) pending.push(item);
      if (!startedBlend) for (const item of scaleVisit(currentVisit, 0).pending) pending.push(item);
      pushStateEvent(pending, current.events?.exit, stateId);
      pushStateEvent(pending, states.get(nextId)?.events?.enter, nextId);
      for (let i = 0; i < to.pending.length; i++) pending.push(to.pending[i]!);
    } else {
      for (const part of from) for (const item of part.pending) pending.push(item);
      for (let i = 0; i < to.pending.length; i++) pending.push(to.pending[i]!);
    }
    // Fully Blended: on entry with no crossfade, or the tick a crossfade into this state completes.
    if (fullyBlended) pushStateEvent(pending, states.get(nextId)?.events?.fullyBlended, nextId);
  }

  const state: AnimMachineEvalState = {
    stateId: nextId,
    normalisedTime: nextClock.normalised,
    blendWeights,
    timeMs: nextClock.timeMs,
    facts: nextFacts,
    leaving,
    loopCount: nextClock.loopCount,
  };
  return { state, layers, pending, sources, modifiers, motion };
}

/**
 * The tick's events with each cached pose's own events in place of its uses: once, where it was first used, at its
 * uses' summed weight (at most 1), a cached pose used inside another counting that one's weight.
 */
function resolveCachedPoseEvents(
  ctx: EvalContext,
  pending: readonly Pending[],
  totals: Map<string, number>,
  placed: Set<string>,
): readonly Pending[] {
  if (ctx.cachedPoses.size === 0) return pending;
  emptied(totals);
  const total = (items: readonly Pending[], scale: number, depth: number) => {
    for (const item of items) {
      if (!("cached" in item)) continue;
      const weight = item.weight * scale;
      totals.set(item.cached, (totals.get(item.cached) ?? 0) + weight);
      const visit = ctx.cachedPoses.get(item.cached);
      if (visit && depth < MAX_CACHED_POSE_DEPTH) total(visit.pending, weight, depth + 1);
    }
  };
  total(pending, 1, 0);
  const resolved: Pending[] = [];
  emptied(placed);
  const place = (items: readonly Pending[], scale: number) => {
    for (const item of items) {
      if (!("cached" in item)) {
        resolved.push(scale === 1 || "restart" in item ? item : { ...item, weight: item.weight * scale });
        continue;
      }
      if (placed.has(item.cached)) continue;
      placed.add(item.cached);
      const visit = ctx.cachedPoses.get(item.cached);
      if (visit) place(visit.pending, Math.min(1, totals.get(item.cached) ?? 0));
    }
  };
  place(pending, 1);
  return resolved;
}

function idleFacts(): AnimStateFacts {
  return {
    elapsedSeconds: 0,
    durationSeconds: 0,
    normalisedTime: 0,
    remainingSeconds: 0,
    remainingRatio: 0,
    looping: false,
    loopCount: 0,
    justLooped: false,
    justFinished: false,
    totalNormalisedTime: 0,
    previousTotalNormalisedTime: 0,
  };
}

function idleMachineState(stateId: string): AnimMachineEvalState {
  return {
    stateId,
    normalisedTime: 0,
    blendWeights: {},
    timeMs: 0,
    facts: idleFacts(),
    leaving: NO_LEAVING,
    loopCount: 0,
  };
}

/**
 * Pure `(graph, previous, dt, inputs) → AnimEvalState`: runs the State Machine with its active state's graph and
 * returns the weighted clip layers render blends.
 */
export function evaluateAnimGraph(
  doc: AnimGraphDocument,
  previous: AnimEvalState | null,
  dtSeconds: number,
  inputs: AnimGraphInputs,
): AnimEvalState {
  const dtMs = Math.max(0, Number.isFinite(dtSeconds) ? dtSeconds : 0) * 1000;
  // Slots run for the whole graph, before the State Machine, whichever state shows them.
  const slotTick = advanceAnimSlots(previous?.slots, inputs.slotRequests, dtMs);
  const scratch = acquireEvalScratch();
  try {
    const ctx: EvalContext = {
      inputs,
      slots: slotTick.slots,
      machine: doc.stateMachine,
      dtSeconds,
      layerBlends: [],
      changeBlends: 0,
      cachedPoses: scratch.cachedPoses,
      stateFacts: scratch.stateFacts,
      previousPlayers: previous?.players ?? EMPTY_RECORD,
      players: {},
      previousSelectors: previous?.selectors ?? EMPTY_RECORD,
      selectors: {},
      blendSpaces: scratch.blendSpaces,
      dtMs,
      previousLookAtTargets: previous?.lookAtTargets ?? EMPTY_RECORD,
      lookAtTargets: {},
      previousSyncGroups: previous?.syncGroups ?? EMPTY_RECORD,
      previousOpenWindows: previous?.openWindows,
      syncGroups: scratch.syncGroups,
    };
    const { state, layers, pending, sources, modifiers, motion } = evaluateMachine(ctx, doc.stateMachine, previous, dtSeconds);
    // A slot animation's clip events fire at its weight, under the state playing.
    const slotSweeps = slotTick.sweeps;
    const effectivePending = slotSweeps.length > 0 && pending === EMPTY_VISIT.pending ? [] : pending;
    const effectiveSources = slotSweeps.length > 0 && sources === EMPTY_VISIT.sources ? [] : sources;
    const effectiveMotion = slotSweeps.length > 0 && motion === EMPTY_VISIT.motion ? [] : motion;
    for (let i = 0; i < slotSweeps.length; i++) {
      const sweep = slotSweeps[i]!;
      const { playback } = sweep;
      const source = `slot:${sweep.slot}#${playback.id}`;
      if (sweep.fresh) effectivePending.push({ restart: source });
      // An ended play closes its open windows now.
      if (!sweep.ended) effectiveSources.push({ key: source, weight: playback.weight });
      const clipSweep = animClipSweep(sweep.previous, sweep.next, playback.loopCount !== 1, sweep.fresh, playback.playRate < 0);
      // The end of a looping play's last pass starts no other pass (past `animSweepCrossingsInto`'s tolerance).
      if (playback.loopCount > 1 && sweep.next.loopCount === playback.loopCount - 1) {
        if (clipSweep.backwards) clipSweep.to += Math.max(0, 2e-9 - sweep.next.normalised);
        else clipSweep.to -= Math.max(0, sweep.next.normalised - (1 - 2e-9));
      }
      if (playback.clip.events && playback.clip.events.length > 0) {
        sweepEvents(
          effectivePending,
          playback.clip.events,
          clipSweep,
          playback.clip.durationMs,
          playback.clip.assetGuid,
          state.stateId,
          playback.weight,
          source,
        );
      }
      // A slot's root motion moves the actor at its weight, as the pose under it gives way.
      addRootMotion(effectiveMotion, playback.clip.rootMotion, clipSweep, playback.weight, undefined, false);
    }
    const result: AnimEvalState = { ...state, players: ctx.players, selectors: ctx.selectors, layers };
    if (hasOwnKeys(slotTick.slots)) result.slots = slotTick.slots;
    // A non-empty list is the tick's own; only the shared empty one is frozen.
    if (slotTick.events.length > 0) result.slotEvents = slotTick.events as AnimSlotEvent[];
    if (ctx.layerBlends.length > 0) result.layerBlends = ctx.layerBlends;
    if (modifiers.length > 0) result.boneModifiers = modifiers;
    if (hasOwnKeys(ctx.lookAtTargets)) result.lookAtTargets = ctx.lookAtTargets;
    const rootMotion = effectiveMotion.length > 0 ? sumAnimRootMotion(effectiveMotion) : undefined;
    if (rootMotion) result.rootMotion = rootMotion;
    const playing = scratch.playing;
    if (effectivePending.length > 0 || ctx.previousOpenWindows) {
      for (const source of effectiveSources) playing.set(source.key, Math.max(playing.get(source.key) ?? 0, source.weight));
    }
    const { fired, open } = fireEvents(
      resolveCachedPoseEvents(ctx, effectivePending, scratch.totals, scratch.placed),
      playing,
      ctx.previousOpenWindows,
      scratch.open,
    );
    if (fired.length > 0) result.events = fired;
    if (open.size > 0) result.openWindows = Object.fromEntries(open);
    if (ctx.syncGroups.size > 0) {
      const syncGroups: Record<string, AnimSyncGroupClock> = {};
      for (const [group, entry] of ctx.syncGroups) {
        syncGroups[group] = { phase: entry.phase, cycleMs: entry.leaderCycleMs };
      }
      result.syncGroups = syncGroups;
    }
    return result;
  } finally {
    releaseEvalScratch(scratch);
  }
}

/** An evaluation that starts the State Machine over in `stateId`. */
export function animEvalWithJump(
  doc: AnimGraphDocument,
  previous: AnimEvalState | null,
  stateId: string,
): AnimEvalState | null {
  if (!doc.stateMachine.states.some((state) => state.id === stateId)) return previous;
  // A negative time is unknown to the next evaluation, so it enters the state fresh with no blend.
  const base = previous ?? { ...idleMachineState(stateId), players: {}, selectors: {}, layers: [] };
  const { events: _fired, slotEvents: _slotEvents, ...kept } = base;
  void _fired;
  void _slotEvents;
  return {
    ...kept,
    ...idleMachineState(stateId),
    timeMs: -1,
    // The state left fires its Exit event on the next evaluation, which enters the target.
    ...(previous ? { exitingStateId: previous.stateId } : {}),
  };
}
