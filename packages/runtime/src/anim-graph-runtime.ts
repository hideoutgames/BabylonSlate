import { ANIM_STATE_MACHINE_DEBUG_GRAPH_ID, type CommandMessage } from "@haptic/bridge";
import type { TraceAnimGraphState } from "@haptic/debugger";
import { Actor, ActorComponent, type EngineObject, type World } from "@haptic/object-model";
import {
  animEvalWithJump,
  animGraphDimension,
  animGraphScriptClassId,
  animPoseGraphKey,
  animPoseScriptClassId,
  animRuleScriptClassId,
  animTransitionEdgeId,
  animTransitionLabel,
  defaultAnimVariableValue,
  evaluateAnimGraph,
  resolvedClipAdditive,
  ANIM_DEFAULT_SLOT,
  type AnimClipCatalogEntry,
  type AnimSlotClip,
  type AnimSlotEvent,
  type AnimSlotRequest,
  type AnimEvalState,
  type AnimFiredEvent,
  type AnimGraphDocument,
  type AnimGraphInputs,
  type AnimRootMotionDelta,
  type AnimTransition,
} from "@haptic/anim-graph";
import { ANIM_NOTIFY_EVENT, isCustomEasingCurveEnumValue } from "@haptic/scripting";
import { FrameMap, namePlaces, ANIMATION_TICK_MODE_PROPERTY, parseAnimationTickMode, classVariableKey } from "@haptic/core";
import { animGraphGuidOf } from "./component-assets";
import { ticksWhilePaused } from "./runtime-game-pause";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { ScriptBreakpoints } from "./script-breakpoints";
import type { ScriptDebugTrace, ScriptGraphRecorder } from "./script-debug";
import type { SpriteClipState } from "./sprite-clip-trace";
import type { AnimGraphControl, ScriptHost, SlotClipLoader } from "./script-host";
import { walkComponentOwners } from "./world-component-index";
import { TickWait } from "./tick-wait";

type SpriteClip = SpriteClipState;
/** Stops on the State Machine's state or transition when it has a breakpoint. */
type StateMachineHit = (id: string, event: "entered" | "taken") => void;
type EvaluationCallbacks = Pick<AnimGraphInputs, "decideTransition" | "poseData"> & { guid: string; actor: Actor };

interface AnimGraphRuntimeHost {
  world(): World;
  stopped(): boolean;
  canTick(actor: Actor): boolean;
  /** The render slot this actor's own commands target. */
  slot(actor: Actor): number | undefined;
  /** Whether the actor holds a render slot when a script asks for control. */
  hasRenderSlot(actor: Actor): boolean;
  /** A Behaviour Tree Play Animation task owns this slot's animation state. */
  playAnimationOwns(slotId: number): boolean;
  scripts(): Pick<ScriptHost, "invokeAnimEvent" | "invokeAnimRule" | "invokeAnimPose"> &
    Partial<Pick<ScriptHost, "hasAnimEvent" | "hasClass" | "registerGlobalEventReceiver" | "forgetGlobalEventReceiver">>;
  setSpriteClip(actor: Actor, clip: SpriteClip | null): void;
  /** The session's node breakpoints, the State Machine's included. */
  breakpoints(): ScriptBreakpoints;
  /** Where a component the debugger does not follow records, while breakpoints are set, should one stop it. */
  frameTrace(object: EngineObject): ScriptDebugTrace | null;
  emit(command: CommandMessage): void;
  /** An Animation Event's Play Sound: the sound from the actor. */
  playEventSound(actor: Actor, assetGuid: string, volume: number): void;
  /** An Animation Event's Spawn Particle System: on the actor, at `bone` when it names one. */
  spawnEventParticles(actor: Actor, assetGuid: string, bone: string): void;
  /** Moves the actor by a tick's root motion: travel along its own X and Z (in its units) and a turn about Y. */
  applyRootMotion(actor: Actor, motion: AnimRootMotionDelta, dtSeconds: number): void;
  /** An Enum's member names, for the values scripts set graph variables to; undefined for an unknown Enum. */
  enumMembers?(guid: string): readonly string[] | undefined;
  /** A Session Report warning about the actor. */
  warnActor?(actor: Actor, code: string, message: string): void;
}

/** An ended play's handle stays this many ticks for a script still to ask how it ended (On Completed). */
const ENDED_SLOT_PLAY_TICKS = 600;

/** A Play Slot Animation's handle while scripts may wait on it. */
interface SlotPlay {
  component: string;
  /** The component's actor. */
  actor: Actor;
  /** Its clip is still loading: it has not started, so ending it now does not blend it out. */
  loading?: boolean;
  blendedOut: boolean;
  /** Something stopped or replaced it: it will not complete. */
  stopped?: true;
  ended?: "completed" | "interrupted";
  /** Ticks since it ended: a handle nothing waited on goes after `ENDED_SLOT_PLAY_TICKS`. */
  endedTicks?: number;
  waits: Array<{ phase: "blendOut" | "completed"; resolve: (value: boolean) => void; waiter: EngineObject | null }>;
}

/** What a transition rule that is missing or throws decides: its transition stays shut, as in the editor's Preview. */
const SHUT_RULE = Object.freeze({ enter: false, exit: false });

/** Cached per document: true only when the graph has no state/clip events or root motion, so its clocks serve only the drawn pose. */
const poseOnlyGraphCache = new WeakMap<AnimGraphDocument, boolean>();

function graphIsPoseOnly(document: AnimGraphDocument): boolean {
  const cached = poseOnlyGraphCache.get(document);
  if (cached !== undefined) return cached;
  let poseOnly = true;
  for (const state of document.stateMachine.states) {
    if (state.events?.enter || state.events?.exit || state.events?.fullyBlended) {
      poseOnly = false;
      break;
    }
    for (const node of state.stateGraph.nodes) {
      const data = node.data as Record<string, unknown> | undefined;
      if (!data) continue;
      if (data.rootMotion) {
        poseOnly = false;
        break;
      }
      if (Array.isArray(data.events) && data.events.length > 0) {
        poseOnly = false;
        break;
      }
      const blendSpace = data.blendSpace as { samples?: unknown } | undefined;
      if (Array.isArray(blendSpace?.samples)) {
        for (const sample of blendSpace.samples as Array<Record<string, unknown>>) {
          if (sample?.rootMotion || (Array.isArray(sample?.events) && sample.events.length > 0)) {
            poseOnly = false;
            break;
          }
        }
        if (!poseOnly) break;
      }
    }
    if (!poseOnly) break;
  }
  poseOnlyGraphCache.set(document, poseOnly);
  return poseOnly;
}

interface RegisteredGraph {
  readonly document: AnimGraphDocument;
  readonly objectClassId: string;
  readonly ruleClassIds: Map<string, string>;
  readonly poseClassIds: Map<string, string>;
}

interface CompactAnimRecord {
  readonly slotId: number;
  readonly whenVisible: boolean;
  readonly state: AnimEvalState;
}

function sameCompactStructure(
  prev: CompactAnimRecord,
  slotId: number,
  whenVisible: boolean,
  next: AnimEvalState,
): boolean {
  if (prev.slotId !== slotId || prev.whenVisible !== whenVisible || prev.state.stateId !== next.stateId) return false;
  const a = prev.state.layers;
  const b = next.layers;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const la = a[i]!;
    const lb = b[i]!;
    if (
      la.stateId !== lb.stateId ||
      la.clipAssetGuid !== lb.clipAssetGuid ||
      la.clipName !== lb.clipName ||
      la.clipKind !== lb.clipKind ||
      Boolean(la.flipX) !== Boolean(lb.flipX) ||
      Boolean(la.flipY) !== Boolean(lb.flipY) ||
      Boolean(la.additive) !== Boolean(lb.additive) ||
      (la.rootMotionBone ?? "") !== (lb.rootMotionBone ?? "")
    ) {
      return false;
    }
  }
  return true;
}

/** AnimationGraph documents and per-component evaluation state for Play. */
export class AnimGraphRuntime implements RuntimeSubsystem {
  private readonly documents = new Map<string, RegisteredGraph>();
  /** The game time ticked so far, one for every graph. */
  private timeSeconds = 0;
  /** How long the game was paused, which the graphs of what ticks on pause ran on for. */
  private pausedSeconds = 0;
  /** In a tick of a paused game: which actors' graphs run. */
  private ticksOnPause: ((actor: Actor) => boolean) | undefined;
  private readonly evalByComponent = new Map<string, AnimEvalState>();
  /** The graph guid each component last ran `onInitializeAnimation` for. */
  private readonly initializedGraphByComponent = new Map<string, string>();
  /** The graph guid of each component the current tick visited. */
  private readonly liveGraphByComponent = new FrameMap<string, string>(namePlaces());
  /** Each initialized Animation Object's Global Event registration key, by component guid. */
  private readonly globalEventKeys = new Map<string, object>();
  private readonly pendingJumpByComponent = new Map<string, string>();
  /** Last emitted structural `animState` descriptor per component so steady-state ticks emit binary `animClocks`. */
  private readonly lastCompactByComponent = new Map<string, CompactAnimRecord>();
  /** The graph component each actor last showed. */
  private readonly shownByActor = new WeakMap<Actor, ActorComponent>();
  /** Components whose last emitted frame set a sprite clip, so 3D graphs never call `setSpriteClip(actor, null)` each tick. */
  private readonly hadSpriteClip = new Set<string>();
  /** Reusable per-tick buffer collecting steady-state `[slotId, stateNormTime, layerCount, t0, w0, ...]`. */
  private readonly pendingClocks: number[] = [];
  /** Main-thread visibility bitset for `whenVisible` actors (bit `slotId` = 1 when visible): it decides what is sent to render, never what is evaluated. */
  private visibilityMask: Uint32Array | null = null;
  private visibilityMaxSlotId = -1;
  /** Play and Stop Slot Animation requests since a component's last evaluation, in order. */
  private readonly slotRequestsByComponent = new Map<string, AnimSlotRequest[]>();
  /** Each Play Slot Animation's handle: its component, whether it began blending out, how it ended, and its waits. */
  private readonly slotPlays = new Map<number, SlotPlay>();
  /** The play waiting for its clip to load, by component and slot: only the slot's latest request waits. */
  private readonly loadingSlotPlays = new Map<string, Map<string, number>>();
  /**
   * `completed` waits of plays that never started or whose component left, with the world tick that ended them: they
   * answer false in a later one, so a graph that plays again at once goes on tick by tick. While the game is paused
   * they hold as a Delay does, unless the object that waits (`waiter`) ticks on pause.
   */
  private overSlotWaits: Array<{ tick: number; resolve: (value: boolean) => void; waiter: EngineObject | null }> = [];
  private nextSlotPlayId = 1;
  /** Animations and Sprite Animations by guid, which Play Slot Animation plays. */
  private readonly clipCatalog = new Map<string, AnimClipCatalogEntry>();
  /** The graph each component's Skeleton was last checked against its actor's Model for. */
  private readonly visualChecked = new WeakMap<ActorComponent, string>();
  /** The graph guid a component's evaluation and queued jump belong to. */
  private readonly graphByComponent = new Map<string, string>();
  /** Per-component maps pruned against `liveGraphByComponent` after a completed tick. */
  private readonly pruneMaps: readonly Map<string, unknown>[];
  /** Each document's Enum variables, name to Enum guid. */
  private readonly namedVariables = new WeakMap<AnimGraphDocument, { graph: string; names: readonly string[] }>();
  private readonly enumVariables = new WeakMap<AnimGraphDocument, ReadonlyMap<string, string>>();
  /** The document and variables revision each component's graph variables were last filled at. */
  private readonly seededVariables = new WeakMap<ActorComponent, { document: AnimGraphDocument; revision: number }>();
  /** The transitions whose missing or failed rule was reported, by graph guid and transition id. */
  private readonly shutRules = new Set<string>();
  private readonly callbacksByComponent = new WeakMap<ActorComponent, EvaluationCallbacks>();
  /** The AnimationGraphComponent the editor's graph debugger follows, and where its State Machine reports. */
  private debugComponent: EngineObject | null = null;
  private debugSink: ScriptDebugTrace | null = null;
  private readonly host: AnimGraphRuntimeHost;

  constructor(host: AnimGraphRuntimeHost) {
    this.host = host;
    this.pruneMaps = [
      this.graphByComponent,
      this.evalByComponent,
      this.pendingJumpByComponent,
      this.lastCompactByComponent,
    ];
  }

  register(guid: string, document: AnimGraphDocument): void {
    const ruleClassIds = new Map<string, string>();
    for (const transition of document.stateMachine.transitions) {
      ruleClassIds.set(transition.id, animRuleScriptClassId(guid, transition.id));
    }
    const poseClassIds = new Map<string, string>();
    for (const state of document.stateMachine.states) {
      const key = animPoseGraphKey(state.id);
      poseClassIds.set(key, animPoseScriptClassId(guid, key));
    }
    this.documents.set(guid, {
      document,
      objectClassId: animGraphScriptClassId(guid),
      ruleClassIds,
      poseClassIds,
    });
  }

  replaceAnimClipCatalog(entries: Iterable<AnimClipCatalogEntry>): void {
    this.clipCatalog.clear();
    for (const entry of entries) if (entry.guid) this.clipCatalog.set(entry.guid, entry);
  }

  /** The clip a slot plays for `guid`: an Animation in a 3D graph, a Sprite Animation in a 2D one. */
  private slotClip(guid: string, document: AnimGraphDocument): AnimSlotClip | null {
    const entry = this.clipCatalog.get(guid);
    const sprite = animGraphDimension(document) === "2d";
    if (!entry || entry.type !== (sprite ? "SpriteAnimation" : "Animation")) return null;
    const durationMs = typeof entry.durationMs === "number" && entry.durationMs > 0 ? entry.durationMs : 1000;
    const additive = sprite ? undefined : resolvedClipAdditive(entry, this.clipCatalog);
    return {
      assetGuid: guid,
      clipName: sprite ? "" : entry.clipName ?? "",
      clipKind: sprite ? "sprite" : "animation",
      durationMs,
      ...(entry.events && entry.events.length > 0 ? { events: [...entry.events] } : {}),
      ...(additive ? { additive } : {}),
      ...(!sprite && entry.rootMotion ? { rootMotion: entry.rootMotion } : {}),
    };
  }

  /**
   * Waits for a Play Slot Animation to reach `phase`: true once it begins blending out, or (for `completed`) once
   * it has played through. False for a `blendOut` that never comes, and for `completed` as soon as something stops or
   * replaces the play, or in the next tick when it never started (handle 0: nothing could play). `waiter`: whose graph it is.
   */
  waitSlot(handle: number, phase: "blendOut" | "completed", waiter: EngineObject | null = null): PromiseLike<boolean> | boolean {
    const play = this.slotPlays.get(handle);
    if (!play) return handle === 0 && phase === "completed" && !this.host.stopped() ? this.slotOver(waiter) : false;
    if (phase === "blendOut" && (play.blendedOut || play.ended)) return play.blendedOut;
    if (phase === "completed" && (play.ended || play.stopped)) {
      if (play.ended) this.slotPlays.delete(handle);
      return play.ended === "completed" || this.slotOver(waiter);
    }
    return TickWait.start<boolean>((resolve) => {
      play.waits.push({ phase, resolve, waiter });
    });
  }

  /** A `completed` wait that answers false in the next tick. */
  private slotOver(waiter: EngineObject | null): PromiseLike<boolean> {
    return TickWait.start<boolean>((resolve) => { this.overSlotWaits.push({ tick: this.host.world().clock.tickIndex, resolve, waiter }); });
  }

  /** Whether the game is paused and `waiter` waits for it to go on; what a destroyed one waits for ends at once. */
  private heldByPause(waiter: EngineObject | null): boolean {
    const world = this.host.world();
    return world.gamePaused && waiter?.destroyed !== true && !ticksWhilePaused(world, waiter);
  }

  /** Answers the waits that ended in an earlier tick, but those a pause holds; or `all`. */
  private settleOverSlotWaits(all = false): void {
    if (this.overSlotWaits.length === 0) return;
    const tick = this.host.world().clock.tickIndex, waits = this.overSlotWaits;
    const stays = (wait: (typeof waits)[number]) => !all && (wait.tick >= tick || this.heldByPause(wait.waiter));
    const over = waits.filter((wait) => !stays(wait));
    this.overSlotWaits = waits.filter(stays);
    for (const wait of over) wait.resolve(false);
  }

  /**
   * A play's blend out, stop or end: resolves its waits; an ended play's handle is dropped once nothing waits on it.
   * `later`: outside the play's own evaluation, in whatever step ended it, so what waits for its completion answers in
   * the next tick. So does one that a pause holds, whose play went on as its own actor ticks on pause.
   */
  private settleSlotEvent(event: AnimSlotEvent, later = false): void {
    const play = this.slotPlays.get(event.id);
    if (!play) return;
    if (event.phase === "blendOut") play.blendedOut = true;
    else if (event.phase === "stopped") play.stopped = true;
    else play.ended = event.phase;
    const waits = play.waits.splice(0);
    for (const wait of waits) {
      if (wait.phase === "blendOut" && play.blendedOut) wait.resolve(true);
      else if (wait.phase === "completed" && (play.ended === "interrupted" || play.stopped) && (later || this.heldByPause(wait.waiter))) {
        this.overSlotWaits.push({ tick: this.host.world().clock.tickIndex, resolve: wait.resolve, waiter: wait.waiter });
      }
      else if (wait.phase === "completed" && (play.ended || play.stopped)) wait.resolve(play.ended === "completed");
      else if (wait.phase === "blendOut" && play.ended) wait.resolve(false);
      else play.waits.push(wait);
    }
  }

  /** Ends every play of a component that will not run again: what waits for their completion hears it in the next tick. */
  private dropSlotPlays(componentGuid: string): void {
    this.slotRequestsByComponent.delete(componentGuid);
    this.loadingSlotPlays.delete(componentGuid);
    for (const [handle, play] of this.slotPlays) {
      if (play.component !== componentGuid) continue;
      if (!play.ended) {
        // A play still loading its clip never started: it does not blend out.
        if (!play.blendedOut && !play.loading) this.settleSlotEvent({ id: handle, phase: "blendOut" });
        this.settleSlotEvent({ id: handle, phase: "interrupted" }, true);
      }
      this.slotPlays.delete(handle);
    }
  }

  /**
   * Ends the play waiting on the slot for its clip, superseded by a later Play or Stop Slot Animation there (or its
   * load failed): it never started, so its waits answer false, for its completion in the next tick, and its late load
   * plays nothing.
   */
  private endLoadingSlotPlay(componentGuid: string, slot: string): void {
    const loading = this.loadingSlotPlays.get(componentGuid);
    const handle = loading?.get(slot);
    if (!loading || handle === undefined) return;
    loading.delete(slot);
    if (loading.size === 0) this.loadingSlotPlays.delete(componentGuid);
    const play = this.slotPlays.get(handle);
    if (play && !play.ended) this.settleSlotEvent({ id: handle, phase: "interrupted" }, true);
  }

  /**
   * The editor's graph debugger follows `object` (an AnimationGraphComponent; anything else follows
   * nothing here). Only that component reports the states it samples and the transitions it takes.
   * Its Animation Object graph reports through `ctx.debugTrace`, which `ScriptHost` routes.
   */
  setDebugTrace(object: EngineObject | null, sink: ScriptDebugTrace | null): void {
    const followed = sink && object?.classId === "AnimationGraphComponent";
    this.debugComponent = followed ? object : null;
    this.debugSink = followed ? sink : null;
  }

  /** Drop documents a replaced source catalog no longer retains. */
  retain(retained: ReadonlySet<string>): void {
    for (const guid of this.documents.keys()) if (!retained.has(guid)) this.documents.delete(guid);
  }

  /** Stop, phase 1: every Play Slot Animation ends, so its waits answer false and their continuations go. */
  cancelPending(): void {
    for (const componentGuid of new Set([...this.slotPlays.values()].map((play) => play.component))) this.dropSlotPlays(componentGuid);
    this.settleOverSlotWaits(true);
    this.slotRequestsByComponent.clear();
    this.loadingSlotPlays.clear();
  }

  /** Update the main-thread visibility bitset for `whenVisible` Animation Graph actors. */
  setVisibility(visible: Uint32Array, maxSlotId: number): void {
    this.visibilityMask = visible;
    this.visibilityMaxSlotId = maxSlotId;
  }

  private isSlotVisible(slotId: number): boolean {
    const mask = this.visibilityMask;
    if (!mask || slotId < 0 || slotId > this.visibilityMaxSlotId) return true;
    const word = slotId >>> 5;
    if (word >= mask.length) return true;
    return ((mask[word]! >>> (slotId & 31)) & 1) !== 0;
  }

  /** Stop, phase 2: forget every graph, clip, component state and debug follower the session held. */
  dispose(): void {
    this.cancelPending();
    this.documents.clear();
    this.clipCatalog.clear();
    this.evalByComponent.clear();
    this.initializedGraphByComponent.clear();
    for (const evalKey of [...this.globalEventKeys.keys()]) this.forgetGlobalEvents(evalKey);
    this.liveGraphByComponent.clear();
    this.pendingJumpByComponent.clear();
    this.lastCompactByComponent.clear();
    this.hadSpriteClip.clear();
    this.pendingClocks.length = 0;
    this.visibilityMask = null;
    this.visibilityMaxSlotId = -1;
    this.graphByComponent.clear();
    this.shutRules.clear();
    this.debugComponent = null;
    this.debugSink = null;
  }

  /** Forget a removed actor's component evaluations, pending jumps and initialization. */
  retireActor(actor: Actor): void {
    for (const component of actor.components) {
      this.dropSlotPlays(component.guid);
      this.evalByComponent.delete(component.guid);
      this.pendingJumpByComponent.delete(component.guid);
      this.lastCompactByComponent.delete(component.guid);
      this.hadSpriteClip.delete(component.guid);
      this.graphByComponent.delete(component.guid);
      this.initializedGraphByComponent.delete(component.guid);
      this.forgetGlobalEvents(component.guid);
    }
  }

  /**
   * From its initialization until its component goes or runs another graph, a graph's Animation Object receives the
   * Global Events its graph has event nodes for, with the actor as Self and the component's variables, like its
   * Update Animation.
   */
  private registerGlobalEvents(evalKey: string, component: ActorComponent, actor: Actor, guid: string, objectClassId: string): void {
    const scripts = this.host.scripts();
    if (!scripts.registerGlobalEventReceiver) return;
    this.forgetGlobalEvents(evalKey);
    const key = {};
    this.globalEventKeys.set(evalKey, key);
    scripts.registerGlobalEventReceiver({
      key,
      classId: objectClassId,
      self: actor,
      exact: true,
      extras: () => ({ variableStore: component, animFacts: this.evalByComponent.get(evalKey)?.facts }),
      alive: () => !component.destroyed && this.initializedGraphByComponent.get(evalKey) === guid,
    });
  }

  private forgetGlobalEvents(evalKey: string): void {
    const key = this.globalEventKeys.get(evalKey);
    if (!key) return;
    this.globalEventKeys.delete(evalKey);
    this.host.scripts().forgetGlobalEventReceiver?.(key);
  }

  /** Per-component evaluation, initialization and pending jumps recorded with each trace frame. */
  traceStates(): TraceAnimGraphState[] {
    const rows = new Map<string, TraceAnimGraphState>();
    for (const [componentGuid, state] of this.evalByComponent) {
      const graphGuid = this.initializedGraphByComponent.get(componentGuid);
      if (graphGuid === undefined) continue;
      rows.set(componentGuid, {
        componentGuid,
        graphGuid,
        state: structuredClone(state) as unknown as Record<string, unknown>,
      });
    }
    for (const [componentGuid, stateId] of this.pendingJumpByComponent) {
      const row = rows.get(componentGuid) ?? { componentGuid };
      row.pendingJumpStateId = stateId;
      rows.set(componentGuid, row);
    }
    return [...rows.values()];
  }

  /**
   * Bind a component's evaluation and queued jump to `graphGuid`. When the
   * component switches to another graph, the old graph's state and jump are
   * dropped so the new graph starts at its entry state. A first binding keeps
   * a jump queued before the graph was evaluated.
   */
  private bindGraph(componentGuid: string, graphGuid: string): void {
    const bound = this.graphByComponent.get(componentGuid);
    if (bound === graphGuid) return;
    this.graphByComponent.set(componentGuid, graphGuid);
    if (bound === undefined) return;
    this.evalByComponent.delete(componentGuid);
    this.pendingJumpByComponent.delete(componentGuid);
    this.dropSlotPlays(componentGuid);
  }

  private resolveControlTarget(target: unknown): {
    component: ActorComponent;
    owner: Actor;
    guid: string | null;
    document: AnimGraphDocument | undefined;
  } | null {
    if (
      !(target instanceof ActorComponent) ||
      target.classId !== "AnimationGraphComponent" ||
      target.destroyed
    ) {
      return null;
    }
    const owner = target.owner;
    if (!(owner instanceof Actor) || owner.destroyed) return null;
    const guid = animGraphGuidOf(target);
    const document = guid ? this.documents.get(guid)?.document : undefined;
    return { component: target, owner, guid, document };
  }

  variableNames(target: unknown): { graph: string; names: readonly string[] } | undefined {
    const document = this.resolveControlTarget(target)?.document;
    if (!document) return undefined;
    let named = this.namedVariables.get(document);
    if (!named) this.namedVariables.set(document, named = { graph: document.name, names: document.variables.map((variable) => variable.name) });
    return named;
  }

  /** The variables of the graph `target` runs, with their types. */
  declaredVariables(target: unknown): ReadonlyArray<{ name: string; type: string; typeClassId?: string }> {
    return (this.resolveControlTarget(target)?.document?.variables ?? []).map(({ name, typeId, typeClassId }) => ({ name, type: typeId, typeClassId }));
  }

  refusedEnumValue(target: unknown, name: string, value: unknown): { graph: string; members: readonly string[] } | undefined {
    const document = this.resolveControlTarget(target)?.document;
    if (!document) return undefined;
    let enums = this.enumVariables.get(document);
    if (!enums) {
      enums = new Map(document.variables.flatMap((variable) =>
        variable.typeId === "enum" && variable.typeClassId ? [[variable.name, variable.typeClassId] as const] : []));
      this.enumVariables.set(document, enums);
    }
    const guid = enums.get(name);
    if (guid === undefined || isCustomEasingCurveEnumValue(guid, value)) return undefined;
    const members = this.host.enumMembers?.(guid);
    // An Enum the game does not know (its asset is gone) has no members to check against.
    if (!members || members.includes(value as string)) return undefined;
    return { graph: document.name, members };
  }

  getCurrentState(target: unknown): { id: string; name: string } | null {
    const resolved = this.resolveControlTarget(target);
    if (!resolved) return null;
    const { component, guid, document } = resolved;
    const evalKey = component.guid;
    const evalState = guid && this.graphByComponent.get(evalKey) === guid
      ? this.evalByComponent.get(evalKey)
      : undefined;
    const machine = document?.stateMachine;
    const stateId = evalState?.stateId ?? machine?.entryStateId;
    if (!stateId || !machine) return null;
    const state = machine.states.find((row) => row.id === stateId);
    return { id: stateId, name: state?.name ?? stateId };
  }

  jumpToState(target: unknown, state: string): void {
    const resolved = this.resolveControlTarget(target);
    if (!resolved || !resolved.document || !resolved.guid || !this.host.hasRenderSlot(resolved.owner)) return;
    const match = resolved.document.stateMachine.states.find(
      (row) => row.id === state || row.name === state,
    );
    if (!match) return;
    this.bindGraph(resolved.component.guid, resolved.guid);
    this.pendingJumpByComponent.set(resolved.component.guid, match.id);
  }

  playSlotAnimation(
    target: unknown,
    request: Parameters<AnimGraphControl["playSlotAnimation"]>[0],
    clips?: SlotClipLoader,
  ): number {
    const resolved = this.resolveControlTarget(target);
    if (!resolved || !resolved.document || !resolved.guid || !this.host.hasRenderSlot(resolved.owner)) return 0;
    const { component, guid, document } = resolved;
    const evalKey = component.guid;
    const slot = request.slot.trim() || ANIM_DEFAULT_SLOT;
    const queue = (id: number, clip: AnimSlotClip) => this.queueSlotRequest(evalKey, {
      kind: "play", id, slot, clip,
      blendInSeconds: request.blendInSeconds, blendOutSeconds: request.blendOutSeconds,
      playRate: request.playRate, loopCount: request.loopCount, startSeconds: request.startSeconds,
    });
    const asset = request.animation.trim();
    if (asset && clips?.needsLoad(asset)) return this.loadSlotPlay(resolved.owner, component, guid, slot, asset, clips, queue);
    const clip = this.slotClip(asset, document);
    if (!clip) return 0;
    this.bindGraph(evalKey, guid);
    // The latest request on a slot wins: one still waiting for its clip never starts.
    this.endLoadingSlotPlay(evalKey, slot);
    const id = this.nextSlotPlayId++;
    this.slotPlays.set(id, { component: evalKey, actor: resolved.owner, blendedOut: false, waits: [] });
    queue(id, clip);
    return id;
  }

  stopSlotAnimation(target: unknown, slot: string, blendOutSeconds: number): void {
    const resolved = this.resolveControlTarget(target);
    if (!resolved || !resolved.guid || !resolved.document) return;
    const evalKey = resolved.component.guid;
    const name = slot.trim() || ANIM_DEFAULT_SLOT;
    this.endLoadingSlotPlay(evalKey, name);
    this.queueSlotRequest(evalKey, { kind: "stop", slot: name, blendOutSeconds });
  }

  isSlotActive(target: unknown, slot: string): boolean {
    const resolved = this.resolveControlTarget(target);
    if (!resolved) return false;
    const evalKey = resolved.component.guid;
    const name = slot.trim() || ANIM_DEFAULT_SLOT;
    // A play waiting for its clip, or queued since the last evaluation, already counts.
    if (this.loadingSlotPlays.get(evalKey)?.has(name)) return true;
    const requests = this.slotRequestsByComponent.get(evalKey);
    if (requests) {
      for (let i = requests.length - 1; i >= 0; i--) {
        const request = requests[i]!;
        if (request.slot !== name) continue;
        if (request.kind === "play") return true;
        // A stop with a blend out leaves what it stops playing until that has run.
        if (!(request.blendOutSeconds > 0)) return false;
      }
    }
    const evalState = resolved.guid && this.graphByComponent.get(evalKey) === resolved.guid
      ? this.evalByComponent.get(evalKey)
      : undefined;
    return evalState?.slots?.[name]?.active !== undefined;
  }

  /** Script-facing control of one AnimationGraphComponent. */
  control(target: unknown): AnimGraphControl | null {
    const resolved = this.resolveControlTarget(target);
    if (!resolved) return null;
    const { component } = resolved;
    return {
      getVariable: (name) => component.getVariable(classVariableKey(name)),
      setVariable: (name, value) => {
        component.setVariable(classVariableKey(name), value);
      },
      getCurrentState: () => this.getCurrentState(component),
      jumpToState: (state) => this.jumpToState(component, state),
      playSlotAnimation: (request, clips) => this.playSlotAnimation(component, request, clips),
      stopSlotAnimation: (slot, blendOutSeconds) => this.stopSlotAnimation(component, slot, blendOutSeconds),
      isSlotActive: (slot) => this.isSlotActive(component, slot),
    };
  }

  /**
   * A Play Slot Animation whose clip its owner did not load: its handle at once, and the play queued once the clip
   * has loaded, while it is still the slot's latest request and its component still runs `graphGuid`; the slot shows
   * what it showed meanwhile. A later Play or Stop Slot Animation on the slot, the graph's switch or end, or a failed
   * load ends it unstarted, so its waits answer false.
   */
  private loadSlotPlay(
    actor: Actor, component: ActorComponent, graphGuid: string, slot: string, asset: string, clips: SlotClipLoader,
    queue: (id: number, clip: AnimSlotClip) => void,
  ): number {
    const evalKey = component.guid;
    this.bindGraph(evalKey, graphGuid);
    this.endLoadingSlotPlay(evalKey, slot);
    const id = this.nextSlotPlayId++;
    this.slotPlays.set(id, { component: evalKey, actor, loading: true, blendedOut: false, waits: [] });
    let loading = this.loadingSlotPlays.get(evalKey);
    if (!loading) this.loadingSlotPlays.set(evalKey, loading = new Map());
    loading.set(slot, id);
    const current = () => this.loadingSlotPlays.get(evalKey)?.get(slot) === id;
    clips.loadSlotClip(component, asset, {
      current,
      ready: () => {
        if (!current()) return;
        const document = this.graphByComponent.get(evalKey) === graphGuid ? this.documents.get(graphGuid)?.document : undefined;
        const clip = document ? this.slotClip(asset, document) : null;
        const play = this.slotPlays.get(id);
        // An asset that is no clip for this graph (another type, or a Sprite Animation in a 3D graph) plays nothing.
        if (!clip || !play) { this.endLoadingSlotPlay(evalKey, slot); return; }
        const waiting = this.loadingSlotPlays.get(evalKey)!;
        waiting.delete(slot);
        if (waiting.size === 0) this.loadingSlotPlays.delete(evalKey);
        delete play.loading;
        queue(id, clip);
      },
      failed: () => { if (current()) this.endLoadingSlotPlay(evalKey, slot); },
    });
    return id;
  }

  private queueSlotRequest(componentGuid: string, request: AnimSlotRequest): void {
    const requests = this.slotRequestsByComponent.get(componentGuid);
    if (requests) requests.push(request);
    else this.slotRequestsByComponent.set(componentGuid, [request]);
  }

  /** A graph variable as a script reads it: its default until something sets it, also before the graph first runs. */
  readVariable(component: ActorComponent, name: string): unknown {
    const guid = animGraphGuidOf(component);
    const document = guid ? this.documents.get(guid)?.document : undefined;
    const key = classVariableKey(name);
    if (document && component.getVariable(key) === undefined) this.seedVariables(component, document);
    return component.getVariable(key);
  }

  /**
   * Fills the graph's variables the component lacks. Only a variable write can remove one, so while the component's
   * variables revision and document are what the last seeding saw, there is nothing to fill.
   */
  private seedVariables(
    component: ActorComponent,
    document: AnimGraphDocument,
  ): void {
    const seeded = this.seededVariables.get(component);
    if (seeded?.document === document && seeded.revision === component.variablesRevision) return;
    for (const variable of document.variables) {
      const key = classVariableKey(variable.name);
      if (component.getVariable(key) !== undefined) continue;
      // Each component owns its copy: an object default must not be shared with the document or other components.
      component.setVariable(
        key,
        variable.defaultValue !== undefined
          ? structuredClone(variable.defaultValue)
          : defaultAnimVariableValue(variable.typeId, variable.typeClassId),
      );
    }
    this.seededVariables.set(component, { document, revision: component.variablesRevision });
  }

  /** The script callbacks a component's evaluation calls, made once per component and graph. */
  private evaluationCallbacks(component: ActorComponent, actor: Actor, guid: string, registered: RegisteredGraph): EvaluationCallbacks {
    const cached = this.callbacksByComponent.get(component);
    if (cached?.guid === guid && cached.actor === actor) return cached;
    const ruleExtras: { variableStore: ActorComponent; animFacts?: AnimEvalState["facts"] } = {
      variableStore: component,
      animFacts: undefined,
    };
    const poseExtras: { variableStore: ActorComponent; animFacts?: AnimEvalState["facts"] } = {
      variableStore: component,
      animFacts: undefined,
    };
    const callbacks: EvaluationCallbacks = {
      guid,
      actor,
      decideTransition: (transition, facts) => {
        const classId = registered.ruleClassIds.get(transition.id) ?? animRuleScriptClassId(guid, transition.id);
        const scripts = this.host.scripts();
        ruleExtras.animFacts = facts;
        try {
          const decided = scripts.hasClass && !scripts.hasClass(classId) ? undefined : scripts.invokeAnimRule(classId, actor, ruleExtras);
          if (!decided) this.warnShutRule(actor, guid, registered.document, transition);
          return decided ?? SHUT_RULE;
        } finally {
          ruleExtras.animFacts = undefined;
        }
      },
      // Each state graph's wired data inputs, with its state's facts.
      poseData: (graphKey, facts) => {
        const classId = registered.poseClassIds.get(graphKey) ?? animPoseScriptClassId(guid, graphKey);
        const scripts = this.host.scripts();
        if (scripts.hasClass && !scripts.hasClass(classId)) return undefined;
        poseExtras.animFacts = facts ?? undefined;
        try {
          return scripts.invokeAnimPose(classId, actor, poseExtras);
        } finally {
          poseExtras.animFacts = undefined;
        }
      },
    };
    this.callbacksByComponent.set(component, callbacks);
    return callbacks;
  }

  /** Says once per graph and transition that its rule is missing or failed, so the transition stays shut. */
  private warnShutRule(actor: Actor, guid: string, document: AnimGraphDocument, transition: AnimTransition): void {
    const key = `${guid}\0${transition.id}`;
    if (this.shutRules.has(key)) return;
    this.shutRules.add(key);
    this.host.warnActor?.(actor, "anim.rule_failed",
      `Animation Graph "${document.name}": the rule of the transition ${animTransitionLabel(document.stateMachine, transition)} is missing or failed, so the transition stays shut. Open the rule and fix its errors.`);
  }

  /**
   * One tick; `dtSeconds` is the tick's captured step, fixed for the whole tick. While the game is paused only the
   * graphs of the actors that `ticksOnPause` run; the others keep their state, as an actor that may not tick does.
   */
  tick(dtSeconds: number, ticksOnPause?: (actor: Actor) => boolean): void {
    this.ticksOnPause = ticksOnPause;
    if (ticksOnPause) this.pausedSeconds += dtSeconds;
    else this.timeSeconds += dtSeconds;
    this.settleOverSlotWaits();
    if (this.documents.size === 0) return;
    const live = this.liveGraphByComponent;
    live.clear();
    this.pendingClocks.length = 0;
    // Only an actor that owns an AnimationGraphComponent has a graph to run.
    const completed = walkComponentOwners(this.host.world(), "AnimationGraphComponent", () => this.host.stopped(),
      (actor) => this.tickActor(actor, dtSeconds));
    if (this.pendingClocks.length > 0 && !this.host.stopped()) {
      this.host.emit({ type: "animClocks", data: new Float32Array(this.pendingClocks) });
    }
    this.pendingClocks.length = 0;
    if (!completed) return;
    // Deleting the visited entry keeps Map iteration valid, so prune in place.
    // A component the walk missed, or reached with another graph, initializes again when it next runs.
    for (const [evalKey, graphGuid] of this.initializedGraphByComponent) {
      if (live.get(evalKey) !== graphGuid) {
        this.initializedGraphByComponent.delete(evalKey);
        this.forgetGlobalEvents(evalKey);
      }
    }
    if (this.slotRequestsByComponent.size > 0) {
      for (const evalKey of this.slotRequestsByComponent.keys()) {
        if (!live.has(evalKey)) this.dropSlotPlays(evalKey);
      }
    }
    if (this.slotPlays.size > 0) {
      for (const [handle, play] of this.slotPlays) {
        if (!live.has(play.component)) this.dropSlotPlays(play.component);
        // A pause holds the script of an actor it stops, which still asks once the game goes on.
        else if ((!ticksOnPause || ticksOnPause(play.actor)) && play.ended && play.waits.length === 0 && (play.endedTicks = (play.endedTicks ?? 0) + 1) > ENDED_SLOT_PLAY_TICKS) {
          this.slotPlays.delete(handle);
        }
      }
    }
    if (this.hadSpriteClip.size > 0) {
      for (const evalKey of this.hadSpriteClip) {
        if (!live.has(evalKey)) this.hadSpriteClip.delete(evalKey);
      }
    }
    for (let i = 0; i < this.pruneMaps.length; i++) {
      const byComponent = this.pruneMaps[i]!;
      if (byComponent.size === 0) continue;
      for (const evalKey of byComponent.keys()) {
        if (!live.has(evalKey)) byComponent.delete(evalKey);
      }
    }
    live.clear();
  }

  /**
   * What the followed component's State Machine did this tick, under its debug graph: every state it sampled (the
   * active one, and the one a blend is leaving, whether or not they play a clip) and, when the active state changed,
   * the transition taken. A Jump to State replaces the previous evaluation, so it is no transition.
   */
  private reportStateMachine(
    recorder: ScriptGraphRecorder | null | undefined,
    document: AnimGraphDocument,
    previous: AnimEvalState | null,
    next: AnimEvalState,
  ): void {
    if (!recorder) return;
    recorder.exec(next.stateId);
    for (const stateId in next.blendWeights) {
      if (stateId !== next.stateId && next.blendWeights[stateId]! > 0) recorder.exec(stateId);
    }
    if (previous && previous.stateId !== next.stateId) {
      const edge = animTransitionEdgeId(document.stateMachine.transitions, previous.stateId, next.stateId);
      if (edge !== undefined) recorder.edge(edge);
    }
  }

  /** Stops on `graphGuid`'s states and transitions as `component` runs them, or null when the session has no breakpoints. */
  private stateMachineBreakpoints(graphGuid: string, component: ActorComponent, actor: Actor): StateMachineHit | null {
    const breakpoints = this.host.breakpoints();
    if (breakpoints.empty) return null;
    return (id, event) => {
      const graph = breakpoints.graph(graphGuid, ANIM_STATE_MACHINE_DEBUG_GRAPH_ID);
      if (graph?.has(id)) graph.hit(id, "", component, { owner: actor, event });
    };
  }

  /**
   * In order: the state a new evaluation started in, then the transition the State Machine took and the state that
   * entered.
   */
  private reportStateBreakpoints(
    hit: StateMachineHit,
    previous: AnimEvalState | null,
    next: AnimEvalState,
    taken: AnimTransition | null,
  ): void {
    if (!previous) hit(taken?.fromStateId ?? next.stateId, "entered");
    if (!taken) return;
    hit(taken.id, "taken");
    hit(taken.toStateId, "entered");
  }

  /**
   * The Animation Events a tick fired, in order: each one's own action (Play Sound, Spawn Particle System), then its
   * event in the graph's Animation Object, which runs the Animation Event node of that name.
   */
  private fireEvents(
    events: readonly AnimFiredEvent[],
    objectClassId: string,
    actor: Actor,
    dtSeconds: number,
    extras: { variableStore: EngineObject; animFacts: AnimEvalState["facts"] },
  ): void {
    for (const event of events) {
      if (event.action?.kind === "playSound") this.host.playEventSound(actor, event.action.assetGuid, event.action.volume);
      else if (event.action?.kind === "spawnParticles") this.host.spawnEventParticles(actor, event.action.assetGuid, event.action.bone);
      this.host.scripts().invokeAnimEvent(objectClassId, ANIM_NOTIFY_EVENT, actor, dtSeconds, extras, {
        name: event.name,
        phase: event.phase,
        animation: event.clipAssetGuid,
      });
    }
  }

  /**
   * Whether the actor has what the graph plays on, reported once per component and graph. A 2D graph shows its frames on
   * the Sprite, so a Sprite component with no Sprite shows nothing. A 3D graph plays only Animations on its Skeleton, so
   * on an actor whose Model is on another Skeleton it plays nothing. A Model the catalog does not know is not judged.
   */
  private checkVisual(actor: Actor, component: ActorComponent, guid: string, document: AnimGraphDocument): void {
    if (this.visualChecked.get(component) === guid) return;
    this.visualChecked.set(component, guid);
    if (!this.host.warnActor) return;
    const name = actor.getVariable("name");
    const actorName = typeof name === "string" && name.trim() ? name : actor.classId;
    if (animGraphDimension(document) === "2d") {
      const sprites = actor.components.filter((entry) => entry.classId === "SpriteComponent" && !entry.destroyed);
      if (sprites.length === 0 || sprites.some((entry) => entry.getVariable("assetGuid"))) return;
      this.host.warnActor(actor, "anim.sprite_missing",
        `Animation Graph "${document.name}" shows nothing on ${actorName}: its Sprite component has no Sprite. Choose one; the graph's Sprite Animations then draw in its place.`);
      return;
    }
    const model = actor.components
      .filter((entry) => entry.classId === "MeshComponent" && !entry.destroyed)
      .map((entry) => this.clipCatalog.get(String(entry.getVariable("assetGuid") ?? "")))
      .find((entry) => entry?.type === "Model");
    if (!model || (model.skeletonGuid ?? null) === (document.skeletonGuid ?? null)) return;
    this.host.warnActor(actor, "anim.skeleton_mismatch",
      `Animation Graph "${document.name}" on ${actorName} plays nothing: its Skeleton is not the one Model "${model.name}" is on. Choose an Animation Graph made for that Skeleton, or another Model.`);
  }

  /** The Model of `actor` that `document` plays on: the first on its Skeleton. */
  private playingModel(actor: Actor, document: AnimGraphDocument): AnimClipCatalogEntry | undefined {
    for (const component of actor.components) {
      if (component.classId !== "MeshComponent" || component.destroyed) continue;
      const entry = this.clipCatalog.get(String(component.getVariable("assetGuid") ?? ""));
      if (entry?.type === "Model" && (entry.skeletonGuid ?? null) === (document.skeletonGuid ?? null)) return entry;
    }
    return undefined;
  }

  /** The graph `actor` shows: the last of its Animation Graph components that plays. The others run unseen. */
  private shownComponent(actor: Actor): ActorComponent | null {
    for (let i = actor.components.length - 1; i >= 0; i--) {
      const component = actor.components[i]!;
      if (component.classId !== "AnimationGraphComponent" || component.destroyed) continue;
      const guid = animGraphGuidOf(component);
      if (!guid || !this.documents.has(guid)) continue;
      if (parseAnimationTickMode(component.getVariable(ANIMATION_TICK_MODE_PROPERTY)) !== "never") return component;
    }
    return null;
  }

  /** Render holds one state for an actor, so a graph that takes the actor over sends its own in full. */
  private showGraph(actor: Actor, component: ActorComponent): void {
    const previous = this.shownByActor.get(actor);
    if (previous === component) return;
    this.shownByActor.set(actor, component);
    this.lastCompactByComponent.delete(component.guid);
    if (previous && this.hadSpriteClip.delete(previous.guid)) this.host.setSpriteClip(actor, null);
  }

  private tickActor(actor: Actor, dtSeconds: number): void {
    const slotId = this.host.slot(actor);
    // A graph skipped this tick (owner not admitted, no slot, or a Behaviour
    // Tree Play Animation owns the slot) keeps its state and resumes later.
    const runs = slotId !== undefined && (!this.ticksOnPause || this.ticksOnPause(actor)) && this.host.canTick(actor) && !this.host.playAnimationOwns(slotId);
    const shown = this.shownComponent(actor);
    if (shown) this.showGraph(actor, shown);
    for (const component of actor.components) {
      if (
        component.classId !== "AnimationGraphComponent" ||
        component.destroyed
      ) {
        continue;
      }
      const guid = animGraphGuidOf(component);
      if (!guid) continue;
      const registered = this.documents.get(guid);
      if (!registered) continue;
      const document = registered.document;
      const evalKey = component.guid;
      this.liveGraphByComponent.set(evalKey, guid);
      this.bindGraph(evalKey, guid);
      this.checkVisual(actor, component, guid, document);
      if (!runs || slotId === undefined || !this.host.canTick(actor)) {
        // When Behaviour Tree Play Animation takes over the slot, the next AnimGraph tick must send a full descriptor.
        if (slotId !== undefined && this.host.playAnimationOwns(slotId)) {
          this.lastCompactByComponent.delete(evalKey);
        }
        continue;
      }
      const tickMode = parseAnimationTickMode(component.getVariable(ANIMATION_TICK_MODE_PROPERTY));
      // Never: the graph keeps its state and its actor its pose, and nothing fires, until it runs again.
      if (tickMode === "never") continue;
      const objectClassId = registered.objectClassId;
      const scripts = this.host.scripts();
      const hasUpdateEvent = scripts.hasAnimEvent ? scripts.hasAnimEvent(objectClassId, "onUpdateAnimation") : true;
      const hit = this.stateMachineBreakpoints(guid, component, actor);
      this.seedVariables(component, document);
      const jumpTo = this.pendingJumpByComponent.get(evalKey);
      if (jumpTo) {
        this.pendingJumpByComponent.delete(evalKey);
        const jumped = animEvalWithJump(document, this.evalByComponent.get(evalKey) ?? null, jumpTo);
        if (jumped) {
          this.evalByComponent.set(evalKey, jumped);
          hit?.(jumpTo, "entered");
        }
      }
      const needsInit = this.initializedGraphByComponent.get(evalKey) !== guid;
      if (needsInit || hasUpdateEvent) {
        const extras = {
          variableStore: component,
          animFacts: this.evalByComponent.get(evalKey)?.facts,
        };
        if (needsInit) {
          if (!scripts.hasAnimEvent || scripts.hasAnimEvent(objectClassId, "onInitializeAnimation")) {
            scripts.invokeAnimEvent(
              objectClassId,
              "onInitializeAnimation",
              actor,
              0,
              extras,
            );
          }
          this.initializedGraphByComponent.set(evalKey, guid);
          this.registerGlobalEvents(evalKey, component, actor, guid, objectClassId);
        }
        if (hasUpdateEvent) {
          scripts.invokeAnimEvent(
            objectClassId,
            "onUpdateAnimation",
            actor,
            dtSeconds,
            extras,
          );
        }
      }
      const evalPrevious = this.evalByComponent.get(evalKey) ?? null;
      const slotRequests = this.slotRequestsByComponent.get(evalKey);
      if (slotRequests) this.slotRequestsByComponent.delete(evalKey);
      let taken: AnimTransition | null = null;
      const callbacks = this.evaluationCallbacks(component, actor, guid, registered);
      const next = evaluateAnimGraph(
        document,
        evalPrevious,
        dtSeconds,
        {
          decideTransition: callbacks.decideTransition,
          transitionTaken: hit ? (transition) => { taken = transition; } : undefined,
          poseData: callbacks.poseData,
          slotRequests,
          timeSeconds: this.pausedSeconds > 0 && this.host.world().ticksWhilePaused(actor) ? this.timeSeconds + this.pausedSeconds : this.timeSeconds,
        },
      );
      this.evalByComponent.set(evalKey, next);
      if (next.rootMotion && component === shown) {
        // By the Model that plays them, as its bones are: a clip of another file on its Skeleton has no size of its own.
        const { x, z, yaw } = next.rootMotion, scale = this.playingModel(actor, document)?.importScale ?? 1;
        this.host.applyRootMotion(actor, { x: x * scale, z: z * scale, yaw }, dtSeconds);
      }
      // A play's waits resume their scripts here, in the tick it blended out or ended.
      if (next.slotEvents) {
        for (let i = 0; i < next.slotEvents.length; i++) this.settleSlotEvent(next.slotEvents[i]!);
      }
      if (next.events) this.fireEvents(next.events, objectClassId, actor, dtSeconds, { variableStore: component, animFacts: next.facts });
      if (hit) this.reportStateBreakpoints(hit, evalPrevious, next, taken);
      // The followed component reports to the debugger; another, while breakpoints are set, for the frame a stop shows.
      const sink = component === this.debugComponent ? this.debugSink : this.host.frameTrace(component);
      if (sink) this.reportStateMachine(sink.graph(guid, ANIM_STATE_MACHINE_DEBUG_GRAPH_ID), document, evalPrevious, next);
      if (component !== shown) {
        continue;
      }
      // The frame a 2D graph shows most: its heaviest Sprite Animation layer.
      let sprite: (typeof next.layers)[number] | undefined;
      for (let i = 0; i < next.layers.length; i++) {
        const layer = next.layers[i]!;
        if (layer.clipKind === "sprite" && (!sprite || layer.weight > sprite.weight)) sprite = layer;
      }
      if (sprite) {
        this.hadSpriteClip.add(evalKey);
        this.host.setSpriteClip(actor, {
          assetGuid: sprite.clipAssetGuid,
          clipName: sprite.clipName,
          normalisedTime: sprite.normalisedTime,
          stateId: sprite.stateId,
          ...(sprite.flipX ? { flipX: true } : {}),
          ...(sprite.flipY ? { flipY: true } : {}),
        });
      } else if (this.hadSpriteClip.delete(evalKey)) {
        this.host.setSpriteClip(actor, null);
      }
      const whenVisible = tickMode === "whenVisible";
      let canCompact =
        !next.facts.justFinished &&
        !next.facts.justLooped &&
        !next.layerBlends?.length &&
        !next.boneModifiers?.length;
      if (canCompact) {
        for (let i = 0; i < next.layers.length; i++) {
          const layer = next.layers[i]!;
          if (layer.masks?.length || layer.additiveBase) {
            canCompact = false;
            break;
          }
        }
      }
      if (canCompact) {
        const prevCompact = this.lastCompactByComponent.get(evalKey);
        if (prevCompact && sameCompactStructure(prevCompact, slotId, whenVisible, next)) {
          // Unseen, the pose is not drawn: its clocks wait for the first tick after it is seen. A state, clip or loop
          // change is still sent below, and render holds it, so the actor comes back into view in its current state.
          if (
            whenVisible &&
            !this.isSlotVisible(slotId) &&
            !next.slots &&
            !(scripts.hasAnimEvent?.(objectClassId, "onUpdateAnimation") ?? false) &&
            graphIsPoseOnly(document)
          ) {
            continue;
          }
          const clocks = this.pendingClocks;
          clocks.push(slotId, next.normalisedTime, next.layers.length);
          for (let i = 0; i < next.layers.length; i++) {
            const layer = next.layers[i]!;
            clocks.push(layer.normalisedTime, layer.weight);
          }
          continue;
        }
        this.lastCompactByComponent.set(evalKey, { slotId, whenVisible, state: next });
      } else {
        this.lastCompactByComponent.delete(evalKey);
      }
      const currentLayer =
        next.layers.find((layer) => layer.stateId === next.stateId) ??
        next.layers[next.layers.length - 1];
      this.host.emit({
        type: "animState",
        slotId,
        stateId: next.stateId,
        normalisedTime: next.normalisedTime,
        blendWeights: next.blendWeights,
        clipName: currentLayer?.clipName,
        clipKind: currentLayer?.clipKind,
        clipAssetGuid: currentLayer?.clipAssetGuid,
        justFinished: next.facts.justFinished,
        justLooped: next.facts.justLooped,
        layers: next.layers,
        ...(next.layerBlends ? { layerBlends: next.layerBlends } : {}),
        ...(next.boneModifiers ? { boneModifiers: next.boneModifiers } : {}),
        // The graph ran all the same; render poses the actor only while it can be seen.
        ...(whenVisible ? { whenVisible: true } : {}),
      });
    }
  }
}
