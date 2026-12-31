import { BT_DEBUG_GRAPH_ID, type CommandMessage, type DebugBehaviourTree } from "@haptic/bridge";
import { multiplyQuatsRaw, eulerDegreesToQuaternion } from "@haptic/core";
import type { TraceBtState } from "@haptic/debugger";
import { writeObservedRotation, type Actor, type ActorComponent, type EngineObject, type World } from "@haptic/object-model";
import type { PhysicsWorldKind } from "@haptic/physics";
import type { AnimClipCatalogEntry } from "@haptic/anim-graph";
import {
  btEdgeId,
  initialBehaviourTreeState,
  isBetweenLoopRuns,
  stepBehaviourTree,
  builtinClassId,
  type BehaviourTreeDocument,
  type BlackboardDocument,
  type BlackboardValues,
  type BtEvalBreakpoints,
  type BtEvalState,
  type BtEvalTrace,
  type BtResult,
  type EvaluateBehaviourTreeOptions,
} from "@haptic/behaviour-tree";
import {
  actorChainWorldTransform,
  actorParentGuid,
  inverseQuaternion,
} from "./actor-world-transform";
import {
  blackboardInspectTypes,
  blackboardTargetPosition,
  blackboardValueFits,
  blackboardValueTypeName,
  copyBlackboard,
  sameBlackboard,
  snapshotBlackboard,
} from "./bt-blackboard";
import { pinTypeDisplayName } from "@haptic/scripting";
import { behaviourTreeGuidOf, evaluatedBehaviourTreeComponent } from "./component-assets";
import type { RuntimeDiagnostic } from "./diagnostics";
import { copyPlainData, samePlainData } from "./plain-data";
import { navPointFromUnknown, type RuntimeNavigation } from "./runtime-navigation";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { ScriptBreakpoints } from "./script-breakpoints";
import type { ScriptDebugTrace, ScriptGraphRecorder } from "./script-debug";
import type { ScriptHost } from "./script-host";
import type { BtScriptExtras } from "./script-context-types";
import type { SpriteClipState } from "./sprite-clip-trace";
import { componentOwners, walkComponentOwners } from "./world-component-index";

type SpriteClip = SpriteClipState;

const NOOP = () => undefined;

// Shallow BT memory copies retain this live activation, while trace JSON omits
// it. A resumed task writes to its current board and cannot finish a later run.
const BT_TASK_ACTIVATION = Symbol("btTaskActivation");
type BtTaskActivation = {
  active: boolean;
  blackboard: BlackboardValues;
  result?: "success" | "failure";
  extras: BtScriptExtras;
};
/** The fields of a published `btState`, kept to skip unchanged ticks. */
type BtStatePayload = Pick<BtEvalState, "status" | "btNodeId" | "lastResults" | "blackboard" | "stack">;

/**
 * What a slot's evaluation belongs to (component, tree and Blackboard), with the evaluator
 * options its ticks reuse. The options' hosts call back for the actor and step `tickActor`
 * writes before each evaluation; the evaluator keeps neither past the call.
 */
type SlotSource = {
  componentGuid: string;
  treeGuid: string;
  blackboardGuid: string;
  actor: Actor;
  dtSeconds: number;
  options: EvaluateBehaviourTreeOptions;
  serviceExtrasBoard?: BlackboardValues;
  serviceExtras?: BtScriptExtras;
};

interface DecoratorEvalFrame {
  board: BlackboardValues | null;
  result: boolean;
  extras: BtScriptExtras;
}

const debugTreeNodesCache = new WeakMap<BehaviourTreeDocument, DebugBehaviourTree["nodes"]>();
const debugBlackboardTypesCache = new WeakMap<BlackboardDocument, Record<string, string> | undefined>();

function debugNodesFor(document: BehaviourTreeDocument): DebugBehaviourTree["nodes"] {
  let cached = debugTreeNodesCache.get(document);
  if (!cached) {
    cached = document.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      classId: node.classId,
      children: [...node.children],
      decorators: node.decorators.map(({ id, classId }) => ({ id, classId })),
      services: node.services.map(({ id, classId }) => ({ id, classId })),
    }));
    debugTreeNodesCache.set(document, cached);
  }
  return cached;
}

function cachedBlackboardInspectTypes(document: BlackboardDocument | undefined): Record<string, string> | undefined {
  if (!document) return undefined;
  if (debugBlackboardTypesCache.has(document)) return debugBlackboardTypesCache.get(document);
  const types = blackboardInspectTypes(document);
  debugBlackboardTypesCache.set(document, types);
  return types;
}

interface BehaviourTreeRuntimeHost {
  world(): World;
  stopped(): boolean;
  canTick(actor: Actor): boolean;
  /** The render slot this actor's own commands target. */
  slot(actor: Actor): number | undefined;
  /** MoveTo tasks steer the actor's crowd agent; Rotate to Face turns it. */
  navigation(): RuntimeNavigation;
  /** The main Scene's physics world kind; 2D faces in XY. */
  worldKind(): PhysicsWorldKind;
  seed(): number;
  frameId(): number;
  tickIndex(): number;
  scripts(): Pick<ScriptHost, "hasClass" | "hasBtEvent" | "invokeBtEvent" | "teleportActor"> &
    Partial<Pick<ScriptHost, "registerGlobalEventReceiver" | "forgetGlobalEventReceiver">>;
  setSpriteClip(actor: Actor, clip: SpriteClip | null): void;
  actorName(actor: Actor): string;
  /**
   * The asset a diagnostic about this actor is grouped under and opens: the Scene, Scene Layer or streamed Scene
   * that placed it, else the Class it was spawned from; undefined when neither is known.
   */
  actorSourceAsset(actor: Actor): string | undefined;
  /** Whether the actor's own Class load has not settled, so a tree the runtime lacks may still arrive with it. */
  loadingAssets(actor: Actor): boolean;
  recordDiagnostic(diagnostic: RuntimeDiagnostic): void;
  /** The session's node breakpoints, trees' included. */
  breakpoints(): ScriptBreakpoints;
  /** Where a component the debugger does not follow records, while breakpoints are set, should one stop it. */
  frameTrace(object: EngineObject): ScriptDebugTrace | null;
  emit(command: CommandMessage): void;
}

/**
 * BehaviourTree and Blackboard documents, per-slot evaluation state, the
 * built-in and script task/decorator/service hosts, and the BT debug stream.
 */
export class BehaviourTreeRuntime implements RuntimeSubsystem {
  private readonly documents = new Map<string, BehaviourTreeDocument>();
  private readonly blackboards = new Map<string, BlackboardDocument>();
  private readonly evalBySlot = new Map<number, BtEvalState>();
  /** The missing-tree reasons reported for each actor (`emitMissing`), forgotten when its slot is released. */
  private readonly missingWarned = new Map<string, Set<string>>();
  /** The Set Blackboard Value warnings reported for each actor, by key and reason, forgotten when its slot is released. */
  private readonly blackboardWarned = new Map<string, Set<string>>();
  private nodeId: string | null = null;
  private assetGuid: string | null = null;
  /** Audio asset guids known to this Play session (PlaySound fail-on-missing). */
  private readonly audioAssetGuids = new Set<string>();
  /** Animation / Sprite Animation clip metadata for Play Animation. */
  private readonly animClipCatalog = new Map<string, AnimClipCatalogEntry>();
  private readonly playAnimOwnedSlots = new Set<number>();
  /** Every Play Sound voice each actor's tree started, oldest first. */
  private readonly voiceByActor = new Map<string, Set<string>>();
  /** The component, tree and Blackboard each slot's evaluation belongs to. */
  private readonly sourceBySlot = new Map<number, SlotSource>();
  private readonly lastState = new Map<number, BtStatePayload>();
  /**
   * Per slot, a raw copy of the Blackboard whose sanitized form equals `lastState`'s, so an
   * unchanged tick is recognised without sanitizing (a JSON round trip) the live values.
   */
  private readonly blackboardBaseline = new Map<number, BlackboardValues>();
  /**
   * The BehaviourTreeComponent the editor's graph debugger follows, and where its ticks are reported.
   * Only that component's tree reports what it ran and publishes `btState`.
   */
  private debugComponent: ActorComponent | null = null;
  private debugSink: ScriptDebugTrace | null = null;
  /** The evaluation hooks bound to the recorder of the followed tree, so a followed tick allocates none. */
  private debugTrace: { recorder: ScriptGraphRecorder; trace: BtEvalTrace } | null = null;
  private debug = false;
  private lastDebugMs = -Infinity;
  /** Reusable synchronous decorator evaluation frame; detached when a decorator goes latent. */
  private decoratorFrame: DecoratorEvalFrame | null = null;
  private readonly host: BehaviourTreeRuntimeHost;
  private readonly now: () => number;

  constructor(host: BehaviourTreeRuntimeHost, now: () => number) {
    this.host = host;
    this.now = now;
  }

  /** Any tree is loaded, so ticks build the shared frame index. */
  get hasTrees(): boolean {
    return this.documents.size > 0;
  }

  /** The task node being ticked, for diagnostics raised from its script. */
  get currentNodeId(): string | null {
    return this.nodeId;
  }

  /** The tree being ticked, for diagnostics raised from its scripts. */
  get currentAssetGuid(): string | null {
    return this.assetGuid;
  }

  register(guid: string, document: BehaviourTreeDocument): void {
    this.documents.set(guid, document);
  }

  registerBlackboard(guid: string, document: BlackboardDocument): void {
    this.blackboards.set(guid, document);
  }

  /** Hands every running tree's blackboard values to `visit`: they keep the objects they hold alive. */
  forEachBlackboardValue(visit: (value: unknown) => void): void {
    for (const state of this.evalBySlot.values()) visit(state.blackboard);
  }

  /** Drop trees and blackboards a replaced source catalog no longer retains. */
  retain(retained: ReadonlySet<string>): void {
    for (const map of [this.documents, this.blackboards]) for (const guid of map.keys()) if (!retained.has(guid)) map.delete(guid);
  }

  replaceAudioAssets(guids: Iterable<string>): void {
    this.audioAssetGuids.clear();
    for (const guid of guids) this.audioAssetGuids.add(guid);
  }

  replaceAnimClipCatalog(entries: Iterable<AnimClipCatalogEntry>): void {
    this.animClipCatalog.clear();
    for (const entry of entries) this.animClipCatalog.set(entry.guid, entry);
  }

  /** A Play Animation task owns this slot's animation state. */
  playAnimationOwns(slotId: number): boolean {
    return this.playAnimOwnedSlots.has(slotId);
  }

  /**
   * The slot's actor left: its evaluation, last published state and Play
   * Animation ownership go with it, so a later actor's Animation Graph runs.
   * Its Play Sound voice stops, as its AudioComponent voices do. Only slot
   * owners tick trees, and Destroy Actor releases the slot without retiring
   * the actor, so this hook covers every removal.
   */
  releaseSlot(slotId: number, owner: Actor | undefined): void {
    for (const memory of Object.values(this.evalBySlot.get(slotId)?.nodeMemory ?? {})) this.endTaskActivation(memory);
    this.evalBySlot.delete(slotId);
    this.sourceBySlot.delete(slotId);
    this.lastState.delete(slotId);
    this.blackboardBaseline.delete(slotId);
    this.playAnimOwnedSlots.delete(slotId);
    if (owner) {
      this.stopPlaySound(owner.guid);
      this.missingWarned.delete(owner.guid);
      this.blackboardWarned.delete(owner.guid);
    }
  }

  /**
   * The Blackboard Get and Set Blackboard Value use for `component`: its running evaluation's, else (before the
   * tree's first tick) a new evaluation that tick then starts from, created only when `create` is set; or why
   * there is none. Only an actor's first Behaviour Tree component runs a tree.
   */
  private componentBoard(component: ActorComponent, create: boolean):
    { values: BlackboardValues | null; document: BlackboardDocument | undefined } | { problem: string } {
    const actor = component.owner;
    if (!actor || evaluatedBehaviourTreeComponent(actor) !== component) {
      return { problem: "only the actor's first Behaviour Tree component runs a tree" };
    }
    const treeGuid = behaviourTreeGuidOf(component);
    if (!treeGuid) return { problem: "its Behaviour Tree component has no Behaviour Tree set" };
    const tree = this.documents.get(treeGuid);
    if (!tree) return { problem: "its Behaviour Tree component uses a Behaviour Tree that is not loaded" };
    const blackboardGuid = this.stringGuid(component.getVariable("blackboardGuid")) ?? tree.blackboardGuid;
    const document = blackboardGuid ? this.blackboards.get(blackboardGuid) : undefined;
    const slotId = this.host.slot(actor);
    if (slotId === undefined) return { values: null, document };
    const source = this.sourceBySlot.get(slotId);
    // A slot whose source is another tree or Blackboard starts over on its next tick, from the defaults.
    const current = !source || (source.componentGuid === component.guid && source.treeGuid === treeGuid &&
      source.blackboardGuid === (blackboardGuid ?? ""));
    let state = current ? this.evalBySlot.get(slotId) : undefined;
    if (!state && current && create) {
      state = initialBehaviourTreeState(this.blackboardDefaults(blackboardGuid));
      this.evalBySlot.set(slotId, state);
    }
    return { values: state?.blackboard ?? null, document };
  }

  /** Get Blackboard Value: the key's value (its default before the tree runs) and whether the Blackboard has the key. */
  blackboardValue(component: ActorComponent, key: string): { found: boolean; value: unknown } {
    const board = this.componentBoard(component, false);
    if ("problem" in board) return { found: false, value: undefined };
    const declared = board.document?.keys.find((entry) => entry.name === key);
    if (!declared) return { found: false, value: undefined };
    if (board.values) return { found: true, value: board.values[key] };
    return { found: true, value: declared.defaultValue === undefined ? undefined : copyPlainData(declared.defaultValue) };
  }

  /**
   * Set Blackboard Value: writes the key in the evaluation the tree's decorators and services read on its next tick,
   * so an observer aborts as for a value its own tasks set. A key the Blackboard lacks, a value of another type or a
   * component with no running tree sets nothing and warns once per actor, key and reason.
   */
  setBlackboardValue(component: ActorComponent, key: string, value: unknown): void {
    const board = this.componentBoard(component, true);
    const problem = ((): string | null => {
      if ("problem" in board) return board.problem;
      if (!board.document) return "its Behaviour Tree has no Blackboard";
      const declared = board.document.keys.find((entry) => entry.name === key);
      if (!declared) return `the Blackboard "${board.document.name}" has no key "${key}"`;
      if (!blackboardValueFits(declared.type, value)) {
        return `the key "${key}" holds ${pinTypeDisplayName(declared.type)} values, so the ${blackboardValueTypeName(value)} value was not set`;
      }
      return null;
    })();
    if (problem === null) {
      if (!("problem" in board) && board.values) board.values[key] = value;
      return;
    }
    const actor = component.owner;
    if (!actor) return;
    let reported = this.blackboardWarned.get(actor.guid);
    if (!reported) this.blackboardWarned.set(actor.guid, (reported = new Set()));
    const reason = `${key}\0${problem}`;
    if (reported.has(reason)) return;
    reported.add(reason);
    const message = `Set Blackboard Value on "${this.host.actorName(actor)}": ${problem}${problem.endsWith("not set") ? "" : ", so nothing was set"}.`;
    const frameId = this.host.frameId();
    const assetGuid = this.host.actorSourceAsset(actor);
    this.host.recordDiagnostic({ code: "bt.blackboard_value", message, severity: "warning", assetGuid, frameId,
      tickIndex: this.host.tickIndex() });
    this.host.emit({ type: "diagnostic", code: "bt.blackboard_value", message, assetGuid, frameId, severity: "warning" });
  }

  /** Stop clears the debug overlay the session was streaming, and forgets everything the session held. */
  dispose(): void {
    if (this.debug) this.host.emit({ type: "behaviourTreeSnapshot", trees: [] });
    this.documents.clear();
    this.blackboards.clear();
    this.evalBySlot.clear();
    this.missingWarned.clear();
    this.blackboardWarned.clear();
    this.audioAssetGuids.clear();
    this.animClipCatalog.clear();
    this.playAnimOwnedSlots.clear();
    this.voiceByActor.clear();
    this.sourceBySlot.clear();
    this.lastState.clear();
    this.blackboardBaseline.clear();
    this.debugComponent = null;
    this.debugSink = null;
    this.debugTrace = null;
  }

  /** Per-slot evaluation state recorded with each trace frame. */
  traceStates(): TraceBtState[] {
    const voicesBySlot = new Map<number, string[]>();
    if (this.voiceByActor.size > 0) {
      const world = this.host.world();
      for (const [actorGuid, voices] of this.voiceByActor) {
        if (voices.size === 0) continue;
        const actor = world.findActor(actorGuid);
        const slotId = actor && !actor.destroyed ? this.host.slot(actor) : undefined;
        if (slotId !== undefined) voicesBySlot.set(slotId, [...voices]);
      }
    }
    return [...this.evalBySlot.entries()].map(([slotId, state]) => ({
      slotId,
      status: state.status,
      btNodeId: state.btNodeId,
      lastResults: { ...state.lastResults },
      blackboard: snapshotBlackboard(state.blackboard),
      stack: state.stack.map((frame) => ({ ...frame })),
      nodeMemory: Object.fromEntries(
        Object.entries(state.nodeMemory).map(([id, memory]) => [
          id,
          { ...memory },
        ]),
      ),
      ...(this.playAnimOwnedSlots.has(slotId) ? { playAnimationOwned: true } : {}),
      ...(voicesBySlot.has(slotId) ? { playSoundVoiceIds: voicesBySlot.get(slotId) } : {}),
    }));
  }

  private stringGuid(value: unknown): string | null {
    return typeof value === "string" && value.length > 0 ? value : null;
  }

  private blackboardDefaults(guid: string | null): BlackboardValues {
    if (!guid) return {};
    const document = this.blackboards.get(guid);
    if (!document) return {};
    const values: BlackboardValues = {};
    // Each evaluation owns its data: an object default is never shared with the document or another actor,
    // while a live actor or component default still refers to that object.
    for (const key of document.keys) {
      if (key.defaultValue !== undefined) values[key.name] = copyPlainData(key.defaultValue);
    }
    return values;
  }

  private tickTask(
    actor: Actor,
    node: { id: string; classId: string; properties?: Record<string, unknown> },
    blackboard: BlackboardValues,
    dtSeconds: number,
    memory: Record<string, unknown>,
  ): BtResult {
    this.nodeId = node.id;
    switch (builtinClassId(node.classId)) {
      case "bt.task.moveTo":
        return this.host.navigation().tickMoveTo(actor, node, memory, navPointFromUnknown(node.properties?.destination));
      case "bt.task.moveToBlackboardKey": {
        const key = typeof node.properties?.key === "string" ? node.properties.key : "";
        return this.host.navigation().tickMoveTo(actor, node, memory, blackboardTargetPosition(
          blackboard[key], this.host.world(),
        ));
      }
      case "bt.task.rotateToFace":
        return this.tickRotateToFace(actor, node);
      case "bt.task.playAnimation":
        return this.tickPlayAnimation(actor, node, dtSeconds, memory);
      case "bt.task.playSound":
        return this.tickPlaySound(actor, node, memory);
      default:
        break;
    }
    const scripts = this.host.scripts();
    if (!scripts.hasClass(node.classId)) return "failure";
    const liveMemory = memory as Record<string | symbol, unknown>;
    let activation = liveMemory[BT_TASK_ACTIVATION] as BtTaskActivation | undefined;
    if (!activation) {
      // Nothing could ever finish it, so it fails at once, as Unreal's does without an Execute or a Tick event.
      if (!scripts.hasBtEvent(node.classId, "onActivate") && !scripts.hasBtEvent(node.classId, "onBtTick")) return "failure";
      const created: BtTaskActivation = {
        active: true,
        blackboard,
        extras: {
          btFinish: (result: "success" | "failure") => {
            // The first one ends the task; a later one in the same run changes nothing.
            if (created.active && !actor.destroyed && !this.host.stopped()) created.result ??= result;
          },
          btEvaluate: NOOP,
          getBlackboard: (key: string) => created.blackboard[key],
          setBlackboard: (key: string, value: unknown) => {
            if (created.active && !actor.destroyed && !this.host.stopped()) created.blackboard[key] = value;
          },
        },
      };
      activation = created;
      liveMemory[BT_TASK_ACTIVATION] = activation;
      memory.__activated = false;
    }
    activation.blackboard = blackboard;
    const extras = activation.extras;
    if (memory.__activated !== true) {
      memory.__activated = true;
      // While it runs, the Task receives the Global Events its graph has event nodes for, with its own Finish Execute
      // and Blackboard, before its Activate so a Global Event it calls there reaches it too.
      const current = activation;
      scripts.registerGlobalEventReceiver?.({
        key: current,
        classId: node.classId,
        self: actor,
        extras: () => current.extras,
        alive: () => current.active && !this.host.stopped(),
      });
      scripts.invokeBtEvent(
        node.classId,
        "onActivate",
        actor,
        dtSeconds,
        extras,
      );
    }
    // Finish Execute in On Activate, or by a latent step since the last tick, ends the run: On Tick runs no more.
    if (activation.result === undefined) scripts.invokeBtEvent(node.classId, "onBtTick", actor, dtSeconds, extras);
    const result = activation.result;
    if (result === "success" || result === "failure") {
      activation.active = false;
      scripts.forgetGlobalEventReceiver?.(activation);
      memory.__btResult = result;
      return result;
    }
    return "running";
  }

  private tickRotateToFace(
    actor: Actor,
    node: { properties?: Record<string, unknown> },
  ): BtResult {
    const target = navPointFromUnknown(node.properties?.target);
    if (!target) return "failure";
    // The target is a world point: aim from the actor's world position, and
    // store the world heading as a rotation local to its parent.
    const world = this.host.world();
    const findActor = (guid: string) => world.findActor(guid);
    const position = actorChainWorldTransform(actor, findActor)?.position ?? actor.transform.position;
    // A crowd agent turns on its navmesh's plane, which its next crowd tick applies; any other actor on its world's.
    const plane = this.host.navigation().agentPlane(actor.guid);
    const twoD = plane ? plane === "xy" : this.host.worldKind() === "2d";
    // An actor at the target, or right over or under it, faces it whichever way it looks.
    const aheadX = target.x - position.x;
    const aheadY = twoD ? target.y - position.y : target.z - position.z;
    if (Math.hypot(aheadX, aheadY) < 1e-3) return "success";
    const yawRad = twoD ? Math.atan2(aheadY, aheadX) : Math.atan2(aheadX, aheadY);
    const yawDeg = (yawRad * 180) / Math.PI;
    const euler: [number, number, number] = twoD
      ? [0, 0, yawDeg]
      : [0, yawDeg, 0];
    const [x, y, z, w] = eulerDegreesToQuaternion(euler);
    const parentGuid = actorParentGuid(actor);
    const parent = parentGuid ? world.findActor(parentGuid) : undefined;
    const parentWorld = parent ? actorChainWorldTransform(parent, findActor) : null;
    const local = parentWorld
      ? multiplyQuatsRaw(inverseQuaternion(parentWorld.rotation), { x, y, z, w })
      : { x, y, z, w };
    writeObservedRotation(actor.transform, local.x, local.y, local.z, local.w);
    // Trees tick after the physics step: a body must take the new heading too,
    // or its next step writes the old rotation back.
    this.host.scripts().teleportActor(actor);
    this.host.navigation().faceYaw(actor.guid, yawRad);
    return "success";
  }

  private resolvePlayAnimationClip(
    properties: Record<string, unknown> | undefined,
  ): {
    guid: string;
    clipName: string;
    clipKind: "animation" | "sprite";
    durationMs: number;
  } | null {
    const guid =
      typeof properties?.clipAssetGuid === "string"
        ? properties.clipAssetGuid.trim()
        : "";
    if (!guid) return null;
    const entry = this.animClipCatalog.get(guid);
    if (!entry) return null;
    const requested =
      properties?.clipKind === "sprite"
        ? "sprite"
        : properties?.clipKind === "animation"
          ? "animation"
          : entry.type === "SpriteAnimation"
            ? "sprite"
            : "animation";
    if (requested === "sprite" && entry.type !== "SpriteAnimation") return null;
    if (requested === "animation" && entry.type !== "Animation") return null;
    const durationMs = entry.durationMs;
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
      return null;
    }
    const clipName =
      requested === "animation" && typeof entry.clipName === "string"
        ? entry.clipName
        : "";
    return { guid, clipName, clipKind: requested, durationMs };
  }

  private tickPlayAnimation(
    actor: Actor,
    node: { properties?: Record<string, unknown> },
    dtSeconds: number,
    memory: Record<string, unknown>,
  ): BtResult {
    const clip = this.resolvePlayAnimationClip(node.properties);
    const slotId = this.host.slot(actor);
    if (!clip || slotId === undefined) {
      if (slotId !== undefined) this.playAnimOwnedSlots.delete(slotId);
      return "failure";
    }
    const elapsed =
      (typeof memory.elapsedMs === "number" ? memory.elapsedMs : 0) +
      dtSeconds * 1000;
    memory.elapsedMs = elapsed;
    const normalisedTime = Math.min(1, elapsed / clip.durationMs);
    const justFinished = normalisedTime >= 1;
    this.playAnimOwnedSlots.add(slotId);
    if (clip.clipKind === "sprite") {
      this.host.setSpriteClip(actor, {
        assetGuid: clip.guid,
        clipName: clip.clipName,
        normalisedTime,
        stateId: "bt.playAnimation",
      });
    } else {
      this.host.setSpriteClip(actor, null);
    }
    this.host.emit({
      type: "animState",
      slotId,
      stateId: "bt.playAnimation",
      normalisedTime,
      blendWeights: { "bt.playAnimation": 1 },
      clipName: clip.clipName,
      clipKind: clip.clipKind,
      clipAssetGuid: clip.guid,
      justFinished,
      justLooped: false,
      layers: [
        {
          stateId: "bt.playAnimation",
          clipAssetGuid: clip.guid,
          clipName: clip.clipName,
          clipKind: clip.clipKind,
          normalisedTime,
          weight: 1,
        },
      ],
    });
    if (!justFinished) return "running";
    this.playAnimOwnedSlots.delete(slotId);
    return "success";
  }

  private tickPlaySound(
    actor: Actor,
    node: { id: string; properties?: Record<string, unknown> },
    memory: Record<string, unknown>,
  ): BtResult {
    const guid =
      typeof node.properties?.audioAssetGuid === "string"
        ? node.properties.audioAssetGuid.trim()
        : "";
    if (!guid || !this.audioAssetGuids.has(guid)) return "failure";
    const volumeRaw = Number(node.properties?.volume ?? 1);
    const volume = Number.isFinite(volumeRaw)
      ? Math.min(1, Math.max(0, volumeRaw))
      : 1;
    const voiceId = `bt:${actor.guid}:${node.id}`;
    if (memory.__soundPlayed !== true) {
      memory.__soundPlayed = true;
      const voices = this.voiceByActor.get(actor.guid) ?? new Set<string>();
      // Re-adding moves a replayed voice to the end, keeping the set oldest first.
      voices.delete(voiceId);
      voices.add(voiceId);
      this.voiceByActor.set(actor.guid, voices);
      this.host.emit({
        type: "playSound",
        assetGuid: guid,
        volume,
        frameId: this.host.frameId(),
        emitterActorGuid: actor.guid,
        voiceId,
      });
    }
    return "success";
  }

  /** Stop one Play Sound task's voice, or every voice the actor's tree started. */
  private stopPlaySound(actorGuid: string, nodeId?: string): void {
    const voices = this.voiceByActor.get(actorGuid);
    if (nodeId !== undefined) {
      const voiceId = `bt:${actorGuid}:${nodeId}`;
      this.host.emit({ type: "stopSound", voiceId });
      voices?.delete(voiceId);
      if (voices?.size === 0) this.voiceByActor.delete(actorGuid);
      return;
    }
    if (!voices) return;
    for (const voiceId of voices) this.host.emit({ type: "stopSound", voiceId });
    this.voiceByActor.delete(actorGuid);
  }

  private abortPlayAnimation(actor: Actor, memory: Record<string, unknown>): void {
    delete memory.elapsedMs;
    const slotId = this.host.slot(actor);
    if (slotId !== undefined) this.playAnimOwnedSlots.delete(slotId);
    this.host.setSpriteClip(actor, null);
  }

  /** Ends a custom Task's run, if one is active: it can finish nothing any more and receives no Global Event. */
  private endTaskActivation(memory: Record<string, unknown>): void {
    const liveMemory = memory as Record<string | symbol, unknown>;
    const activation = liveMemory[BT_TASK_ACTIVATION] as BtTaskActivation | undefined;
    if (!activation) return;
    activation.active = false;
    this.host.scripts().forgetGlobalEventReceiver?.(activation);
    delete liveMemory[BT_TASK_ACTIVATION];
  }

  private abortTask(
    actor: Actor,
    node: { id: string; classId: string },
    blackboard: BlackboardValues,
    memory: Record<string, unknown>,
    dtSeconds: number,
  ): void {
    this.endTaskActivation(memory);
    memory.__activated = false;
    delete memory.__btResult;
    delete memory.__soundPlayed;
    const classId = builtinClassId(node.classId);
    if (classId === "bt.task.moveTo" || classId === "bt.task.moveToBlackboardKey") {
      this.host.navigation().stopTask(actor.guid, memory);
    }
    if (classId === "bt.task.playAnimation") {
      this.abortPlayAnimation(actor, memory);
    }
    if (classId === "bt.task.playSound") {
      this.stopPlaySound(actor.guid, node.id);
    } else if (this.voiceByActor.has(actor.guid)) {
      this.stopPlaySound(actor.guid);
    }
    const scripts = this.host.scripts();
    if (!scripts.hasClass(node.classId)) return;
    scripts.invokeBtEvent(node.classId, "onAbort", actor, dtSeconds, {
      btFinish: NOOP,
      btEvaluate: NOOP,
      getBlackboard: (key) => blackboard[key],
      setBlackboard: (key, value) => {
        blackboard[key] = value;
      },
    });
  }

  private createDecoratorFrame(): DecoratorEvalFrame {
    const frame: DecoratorEvalFrame = {
      board: null,
      result: true,
      extras: {
        btFinish: NOOP,
        btEvaluate: (value) => {
          frame.result = Boolean(value);
        },
        getBlackboard: (key) => frame.board?.[key],
        setBlackboard: (key, value) => {
          if (frame.board) frame.board[key] = value;
        },
      },
    };
    return frame;
  }

  private evaluateDecorator(
    actor: Actor,
    classId: string,
    blackboard: BlackboardValues,
    dtSeconds: number,
  ): boolean {
    const scripts = this.host.scripts();
    if (!scripts.hasClass(classId)) return true;
    const frame = this.decoratorFrame ?? this.createDecoratorFrame();
    this.decoratorFrame = null;
    frame.board = blackboard;
    frame.result = true;
    let wasLatent = false;
    try {
      wasLatent = scripts.invokeBtEvent(classId, "onEvaluate", actor, dtSeconds, frame.extras);
      return frame.result;
    } finally {
      if (!wasLatent) {
        frame.board = null;
        this.decoratorFrame = frame;
      }
    }
  }

  /**
   * Report once per actor and reason, so a tree that goes missing differently later is still reported. The entry
   * names the actor and is grouped under the asset that holds it (`actorSourceAsset`).
   */
  private emitMissing(actor: Actor, treeGuid: string | null): void {
    // The reason is the tree it names: none, or one that is not loaded.
    const reason = treeGuid ?? "";
    let reported = this.missingWarned.get(actor.guid);
    if (!reported) this.missingWarned.set(actor.guid, (reported = new Set()));
    if (reported.has(reason)) return;
    reported.add(reason);
    const name = this.host.actorName(actor);
    const message = treeGuid
      ? `Behaviour Tree component on "${name}" uses a Behaviour Tree that is no longer in the project, so the actor has no AI. Choose another Behaviour Tree on the component.`
      : `Behaviour Tree component on "${name}" has no Behaviour Tree set, so the actor has no AI. Choose one on the component.`;
    const frameId = this.host.frameId();
    const assetGuid = this.host.actorSourceAsset(actor);
    const diag: RuntimeDiagnostic = {
      code: "bt.missing_tree",
      message,
      severity: "error",
      assetGuid,
      frameId,
      tickIndex: this.host.tickIndex(),
    };
    this.host.recordDiagnostic(diag);
    this.host.emit({
      type: "diagnostic",
      code: diag.code,
      message: diag.message,
      assetGuid,
      frameId,
      severity: "error",
    });
  }

  /** One tick; `dtSeconds` is the tick's captured step, fixed for the whole tick. */
  tick(dtSeconds: number): void {
    // Only an actor that owns a BehaviourTreeComponent has an evaluation to run or reset: a slot
    // evaluation is created for, and released with, the actor that owns the component.
    walkComponentOwners(this.host.world(), "BehaviourTreeComponent", () => this.host.stopped(),
      (actor) => this.tickActor(actor, dtSeconds));
  }

  private tickActor(actor: Actor, dtSeconds: number): void {
    if (!this.host.canTick(actor)) return;
    const slotId = this.host.slot(actor);
    if (slotId === undefined) return;
    const component = evaluatedBehaviourTreeComponent(actor);
    const guid = component ? behaviourTreeGuidOf(component) : null;
    const document = guid ? this.documents.get(guid) : undefined;
    if (!component || !guid || !document) {
      // A removed BehaviourTreeComponent, or one switched to no tree or to one that is not
      // loaded, takes its old tree's running work with it.
      if (this.sourceBySlot.has(slotId)) this.resetEvaluation(actor, slotId, dtSeconds);
      if (component && !(guid && this.host.loadingAssets(actor))) this.emitMissing(actor, guid);
      return;
    }
    const blackboardGuid = this.stringGuid(component.getVariable("blackboardGuid")) ?? document.blackboardGuid;
    let source = this.sourceBySlot.get(slotId);
    if (!source || source.componentGuid !== component.guid || source.treeGuid !== guid ||
      source.blackboardGuid !== (blackboardGuid ?? "")) {
      if (source) this.resetEvaluation(actor, slotId, dtSeconds);
      source = this.slotSource(component.guid, guid, blackboardGuid ?? "", actor, dtSeconds);
      this.sourceBySlot.set(slotId, source);
    }
    source.actor = actor;
    source.dtSeconds = dtSeconds;
    this.assetGuid = guid;
    // The slot's state steps in place each tick; a new one starts from a copy of the Blackboard defaults.
    let next = this.evalBySlot.get(slotId);
    if (!next) {
      next = initialBehaviourTreeState(this.blackboardDefaults(blackboardGuid));
      this.evalBySlot.set(slotId, next);
    }
    const followed = component === this.debugComponent;
    const options = source.options;
    options.seed = this.host.seed();
    options.trace = followed ? this.followedTrace(guid) : this.frameTrace(component, guid);
    options.breakpoints = this.treeBreakpoints(guid, component, actor);
    try {
      stepBehaviourTree(document, next, dtSeconds, options);
    } finally {
      // Between ticks the options hold no debugger.
      options.trace = undefined;
      options.breakpoints = undefined;
    }
    this.nodeId = null;
    this.assetGuid = null;
    if (followed) this.publishState(slotId, next);
  }

  /** A new source for a slot, with evaluator hosts that read the actor and step its ticks write. */
  private slotSource(componentGuid: string, treeGuid: string, blackboardGuid: string, actor: Actor, dtSeconds: number): SlotSource {
    const source: SlotSource = { componentGuid, treeGuid, blackboardGuid, actor, dtSeconds, options: {} };
    source.options = {
      host: {
        tick: (node, board, nodeDtSeconds, memory) =>
          this.tickTask(source.actor, node, board, nodeDtSeconds, memory),
        abort: (node, board, memory) =>
          this.abortTask(source.actor, node, board, memory, source.dtSeconds),
      },
      decoratorHost: {
        evaluate: (decorator, _node, board) =>
          this.evaluateDecorator(source.actor, decorator.classId, board, source.dtSeconds),
      },
      serviceHost: {
        tick: (service, _node, board, serviceDtSeconds) => {
          const scripts = this.host.scripts();
          if (!scripts.hasClass(service.classId)) return;
          // Reuse accessors bound to this evaluation's Blackboard instance: a latent service keeps the same board
          // across ticks, while a tree reset creates a fresh board and fresh accessors.
          if (source.serviceExtrasBoard !== board || !source.serviceExtras) {
            source.serviceExtrasBoard = board;
            source.serviceExtras = {
              btFinish: NOOP,
              btEvaluate: NOOP,
              getBlackboard: (key) => board[key],
              setBlackboard: (key, value) => {
                board[key] = value;
              },
            };
          }
          scripts.invokeBtEvent(
            service.classId,
            "onBtTick",
            source.actor,
            serviceDtSeconds,
            source.serviceExtras,
          );
        },
      },
    };
    return source;
  }

  /** The tree's breakpoints as `component` evaluates it, or undefined when it has none. */
  private treeBreakpoints(treeGuid: string, component: ActorComponent, actor: Actor): BtEvalBreakpoints | undefined {
    const breakpoints = this.host.breakpoints().graph(treeGuid, BT_DEBUG_GRAPH_ID);
    if (!breakpoints) return undefined;
    return {
      has: (nodeId) => breakpoints.has(nodeId),
      hit: (nodeId, event) => breakpoints.hit(nodeId, "", component, { owner: actor, event }),
    };
  }

  /**
   * The editor's graph debugger follows `object` (a BehaviourTreeComponent; anything else follows
   * nothing here) and reports into `sink`. Only that component's tree reports the nodes and links
   * each evaluation touched and publishes `btState`, which feeds the Behaviour Tree editor's node
   * status and Blackboard watch; every other tree, and an unobserved session, sanitizes, compares
   * and sends nothing. Following publishes the tree's current state at once, so the editor is not
   * blank until the next change; what was published for an earlier follow is forgotten, so a new
   * one is sent fresh state.
   */
  setDebugTrace(object: EngineObject | null, sink: ScriptDebugTrace | null): void {
    const component = object?.classId === "BehaviourTreeComponent" ? object as ActorComponent : null;
    this.debugComponent = sink ? component : null;
    this.debugSink = this.debugComponent ? sink : null;
    this.debugTrace = null;
    this.lastState.clear();
    this.blackboardBaseline.clear();
    const owner = this.debugComponent?.owner;
    const slotId = owner && !owner.destroyed ? this.host.slot(owner) : undefined;
    const state = slotId === undefined ? undefined : this.evalBySlot.get(slotId);
    if (slotId !== undefined && state) this.publishState(slotId, state);
  }

  /** The hooks that report an evaluation of the followed tree into its recorder, or none once the follow has ended. */
  private followedTrace(treeGuid: string): BtEvalTrace | undefined {
    const recorder = this.debugSink?.graph(treeGuid, BT_DEBUG_GRAPH_ID) ?? null;
    if (!recorder) return undefined;
    if (this.debugTrace?.recorder !== recorder) {
      this.debugTrace = {
        recorder,
        trace: {
          visit: (nodeId) => recorder.exec(nodeId),
          link: (parentId, childId) => recorder.edge(btEdgeId(parentId, childId)),
        },
      };
    }
    return this.debugTrace.trace;
  }

  /** The hooks that record an unfollowed evaluation of a tree with a breakpoint, for the frame a stop shows. */
  private frameTrace(component: ActorComponent, treeGuid: string): BtEvalTrace | undefined {
    const recorder = this.host.frameTrace(component)?.graph(treeGuid, BT_DEBUG_GRAPH_ID) ?? null;
    if (!recorder) return undefined;
    return {
      visit: (nodeId) => recorder.exec(nodeId),
      link: (parentId, childId) => recorder.edge(btEdgeId(parentId, childId)),
    };
  }

  /** Emit the slot's `btState` unless it equals the one last published. */
  private publishState(slotId: number, next: BtEvalState): void {
    const followed = this.debugComponent;
    if (!followed) return;
    const last = this.lastState.get(slotId);
    const baseline = this.blackboardBaseline.get(slotId);
    // The sanitized Blackboard last published equals the sanitized baseline copy (below), so
    // a live Blackboard that still equals that copy needs no sanitizing to know it is unchanged.
    if (last && baseline && last.status === next.status && last.btNodeId === next.btNodeId &&
      samePlainData(last.lastResults, next.lastResults) && samePlainData(last.stack, next.stack) &&
      sameBlackboard(baseline, next.blackboard)) return;
    // The evaluation steps in place, so what is published (and compared next time) is a copy.
    const state: BtStatePayload = {
      status: next.status,
      btNodeId: next.btNodeId,
      lastResults: { ...next.lastResults },
      blackboard: snapshotBlackboard(next.blackboard),
      stack: next.stack.map((frame) => ({ ...frame })),
    };
    this.blackboardBaseline.set(slotId, copyBlackboard(next.blackboard));
    if (samePlainData(last, state)) return;
    this.lastState.set(slotId, state);
    this.host.emit({ type: "btState", instanceId: followed.guid, slotId, ...state });
  }

  /**
   * The slot's BehaviourTreeComponent, tree or Blackboard changed, or it has
   * no loaded tree any more: abort the old tree's running tasks and drop its
   * evaluation and Play Animation ownership, so a new source starts at its
   * root with fresh Blackboard defaults. A tree the source catalog already
   * dropped has no nodes left to abort, so its navigation agent and `onAbort`
   * handlers are not reached; its Play Sound voices still stop, as on slot
   * release, and its slot state still clears.
   */
  private resetEvaluation(actor: Actor, slotId: number, dtSeconds: number): void {
    const previous = this.evalBySlot.get(slotId);
    const treeGuid = this.sourceBySlot.get(slotId)?.treeGuid;
    const document = treeGuid ? this.documents.get(treeGuid) : undefined;
    if (previous && document) {
      this.assetGuid = treeGuid!;
      for (const node of document.nodes) {
        if (node.kind === "task" && previous.lastResults[node.id] === "running" && !isBetweenLoopRuns(previous.nodeMemory[node.id])) {
          this.abortTask(actor, node, previous.blackboard, previous.nodeMemory[node.id] ?? {}, dtSeconds);
        }
      }
      this.assetGuid = null;
    } else if (previous) {
      this.stopPlaySound(actor.guid);
    }
    this.evalBySlot.delete(slotId);
    this.sourceBySlot.delete(slotId);
    this.lastState.delete(slotId);
    this.blackboardBaseline.delete(slotId);
    this.playAnimOwnedSlots.delete(slotId);
  }

  /** `bt.debug` console toggle. */
  setDebug(enabled: boolean): void {
    this.debug = enabled;
    this.host.emit({ type: "setBehaviourTreeDebug", enabled });
    if (enabled) this.emitSnapshot(true);
    else this.host.emit({ type: "behaviourTreeSnapshot", trees: [] });
  }

  /** Stream tree state while the debug view is on, at most every 200 ms unless forced. */
  emitSnapshot(force = false): void {
    if (!this.debug) return;
    const now = this.now();
    if (!force && now - this.lastDebugMs < 200) return;
    this.lastDebugMs = now;
    const trees: DebugBehaviourTree[] = [];
    for (const actor of componentOwners(this.host.world(), "BehaviourTreeComponent")) {
      if (actor.destroyed) continue;
      const slotId = this.host.slot(actor);
      if (slotId === undefined) continue;
      const component = evaluatedBehaviourTreeComponent(actor);
      if (!component) continue;
      const treeGuid = behaviourTreeGuidOf(component);
      const document = treeGuid ? this.documents.get(treeGuid) : null;
      if (!treeGuid || !document) continue;
      const state = this.evalBySlot.get(slotId);
      const blackboardGuid = this.stringGuid(component.getVariable("blackboardGuid")) ?? document.blackboardGuid;
      const blackboardTypes = cachedBlackboardInspectTypes(blackboardGuid ? this.blackboards.get(blackboardGuid) : undefined);
      trees.push({
        actorGuid: actor.guid,
        actorName: this.host.actorName(actor),
        treeGuid,
        treeName: document.name || treeGuid,
        slotId,
        status: state?.status ?? "idle",
        btNodeId: state?.btNodeId ?? null,
        lastResults: { ...state?.lastResults },
        blackboard: snapshotBlackboard(state?.blackboard ?? this.blackboardDefaults(blackboardGuid)),
        ...(blackboardTypes ? { blackboardTypes } : {}),
        stack: state?.stack.map((frame) => ({ ...frame })) ?? [],
        nodes: debugNodesFor(document),
      });
    }
    this.host.emit({ type: "behaviourTreeSnapshot", trees });
  }
}
