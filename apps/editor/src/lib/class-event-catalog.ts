import type { SerializedGraph } from "@haptic/core";
import {
  engineParentOf,
  formatEventTitle,
  walkAncestry,
} from "@haptic/editor-kit";
import {
  ENGINE_CLASS_SCRIPT_APIS,
  GAME_SUBSYSTEM_CLASS_ID,
  RICH_TEXT_2D_DECORATOR_CLASS_ID,
  RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  TICKABLE_OBJECT_INTERFACE_GUID,
  isCreatableObjectChain,
  SCENE_SUBSYSTEM_CLASS_ID,
  engineNativeEventsFor,
} from "@haptic/object-model";
import { OWNED_ACTOR_GET_NODE_ID, OWNED_COMPONENT_GET_NODE_ID, OWNED_TIMELINE_CLIP_GET_NODE_ID, SUBSYSTEM_GET_NODE_ID, TIMELINE_CREATE_CLIP_NODE_ID, TIMELINE_GET_CLIP_NODE_ID, isTimelineProxyPickerNode, isDispatcherNodeType } from "@haptic/scripting-nodes";

export const NATIVE_CLASS_EVENT_TYPES = [
  "flow.event.beginPlay",
  "flow.event.tick",
  "flow.event.physicsTick",
  "flow.event.destroyed",
] as const;

/**
 * Event Physics Tick: opt-in (never seeded), on Actors, Actor Components and Scene and Scene Layer scripts, the owners
 * of the physics bodies a fixed step simulates. The Game Instance, subsystems and Tickable Objects do not get it.
 */
const PHYSICS_TICK_EVENT_TYPE = "flow.event.physicsTick";

/** Default new graphs seed these Actor natives; Destroyed stays in Events +. */
const SEEDED_NATIVE_EVENT_TYPES = [
  "flow.event.beginPlay",
  "flow.event.tick",
  "flow.event.init",
] as const;

/** Subsystem classes seed On Init only; Tick and the rest stay in Events +. */
const SEEDED_SUBSYSTEM_EVENT_TYPES = ["flow.event.init"] as const;

/**
 * Self lifecycle events the engine catalog declares per lineage (Game
 * Instance, GameSubsystem, SceneSubsystem, Scene Layer, Scene Layer Actor),
 * On Game Loaded and Scalability Changed among them. Tick is also an Actor,
 * component and Scene script native, so only the rest are lineage-gated.
 */
export const LINEAGE_NATIVE_EVENT_TYPES: ReadonlySet<string> = new Set(
  ENGINE_CLASS_SCRIPT_APIS.flatMap((api) =>
    (api.nativeEvents ?? []).map((event) => event.eventType),
  ).filter((eventType) => eventType !== "flow.event.tick"),
);

/** Get Game Instance: every runtime host, never editor utilities. */
export const GET_GAME_INSTANCE_NODE_ID = "gameInstance.get";

/**
 * Catalog getters and the lineages whose graphs may use them: the Game Instance getters (their implicit Self is the
 * Game Instance or a subsystem) and Get Tag Value (Self is the Letter Effect updating letters or the Decorator
 * decorating a tag). Add Node and paste both follow this.
 */
const LINEAGE_FUNCTION_NODE_BASES: Readonly<Record<string, readonly string[]>> = {
  "richText.getTagValue": [RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID, RICH_TEXT_2D_DECORATOR_CLASS_ID],
  "gameInstance.getSceneLoadingProgress": ["GameInstance", GAME_SUBSYSTEM_CLASS_ID],
  "gameInstance.getSceneReference": [
    "GameInstance",
    GAME_SUBSYSTEM_CLASS_ID,
    SCENE_SUBSYSTEM_CLASS_ID,
  ],
};

export const COLLISION_EVENT_TYPE_IDS = [
  "flow.event.hit",
  "flow.event.beginOverlap",
  "flow.event.endOverlap",
] as const;

export const NATIVE_EVENT_TITLES: Record<string, string> = {
  "flow.event.scalabilityChanged": "Event On Scalability Changed",
  "flow.event.gameLoaded": "Event On Game Loaded",
  "flow.event.beginPlay": "Event Begin Play",
  "flow.event.tick": "Event Tick",
  "flow.event.physicsTick": "Event Physics Tick",
  "flow.event.destroyed": "Event On Actor Destroyed",
  "flow.event.init": "Event On Init",
  "flow.event.end": "Event On End",
  "flow.event.firstSceneLoaded": "Event On First Scene Loaded",
  "flow.event.sceneStartLoading": "Event On Scene Start Loading",
  "flow.event.sceneFinishLoading": "Event On Scene Finish Loading",
  "flow.event.sceneExit": "Event On Scene Exit",
  "flow.event.sceneLoaded": "Event On Scene Loaded",
  "flow.event.streamedSceneLoaded": "Event On Streamed Scene Loaded",
  "flow.event.streamedSceneUnloaded": "Event On Streamed Scene Unloaded",
  "flow.event.sceneLayerAdded": "Event On Scene Layer Added",
  "flow.event.sceneLayerRemoved": "Event On Scene Layer Removed",
  "flow.event.sceneLayerActorSwitching": "Event On Scene Layer Actor Switching",
  "flow.event.sceneLayerActorSwitched": "Event On Scene Layer Actor Switched",
  "flow.event.sceneLayerActorSwitchedTo": "Event On Scene Layer Actor Switched To",
  "flow.event.sceneLayerActorSwitchedFrom": "Event On Scene Layer Actor Switched From",
  "flow.event.sceneActorSpawned": "Event On Scene Actor Spawned",
  "flow.event.sceneActorDestroyed": "Event On Scene Actor Destroyed",
  "flow.event.hit": "Event On Hit",
  "flow.event.beginOverlap": "Event On Begin Overlap",
  "flow.event.endOverlap": "Event On End Overlap",
  "flow.event.onMouseEnter": "Event On Mouse Enter",
  "flow.event.onMouseLeave": "Event On Mouse Leave",
  "flow.event.onClick": "Event On Click",
  "flow.event.onPressStart": "Event On Press Start",
  "flow.event.onPressEnd": "Event On Press End",
  "flow.event.textChanged": "Event On Text Changed",
  "flow.event.richTextLetterShown": "Event On Letter Shown",
  "flow.event.richTextAppearFinished": "Event On Appear Finished",
  "flow.event.richTextDisappearFinished": "Event On Disappear Finished",
  "flow.event.audioFinished": "Event On Audio Finished",
  "flow.event.particlesFinished": "Event On Particles Finished",
  "flow.event.uiValueChanged": "Event On Value Changed",
  "flow.event.uiRangeChanged": "Event On Range Changed",
  "flow.event.uiCheckedChanged": "Event On Checked Changed",
  "flow.event.uiTextChanged": "Event On UI Text Changed",
  "flow.event.uiTextSubmitted": "Event On Text Submitted",
  "flow.event.uiSelectionChanged": "Event On Selection Changed",
  "flow.event.focusEnter": "Event On Focus Enter",
  "flow.event.focusLeave": "Event On Focus Leave",
  "flow.event.focusActivate": "Event On Focus Activate",
  "flow.event.movementStarted": "Event On Movement Started",
  "flow.event.movementStopped": "Event On Movement Stopped",
  "flow.event.movementJumped": "Event On Movement Jumped",
  "flow.event.movementLeftGround": "Event On Movement Left Ground",
  "flow.event.movementLanded": "Event On Movement Landed",
  "flow.event.commandRun": "Event On Command Run",
  "flow.event.editorBeginPlay": "Event On Editor Begin Play",
  "flow.event.editorStartup": "Event On Editor Startup",
  "flow.event.sceneOpen": "Event On Scene Open",
  "flow.event.sceneSaved": "Event On Scene Saved",
  "flow.event.editorShutdown": "Event On Editor Shutdown",
  "flow.event.richTextLetterAppear": "Event On Letter Appear",
  "flow.event.richTextUpdateLetters": "Event On Update Letters",
  "bt.event.activate": "Event On Activate",
  "bt.event.tick": "Event On Tick",
  "bt.event.abort": "Event On Abort",
  "bt.event.evaluate": "Event On Evaluate",
};

const EDITOR_UTILITY_EVENT_TYPES = [
  "flow.event.editorStartup",
  "flow.event.sceneOpen",
  "flow.event.sceneSaved",
  "flow.event.editorShutdown",
] as const;

const EDITOR_BEGIN_PLAY_EVENT = "flow.event.editorBeginPlay";

const OVERLAY_MOUSE_EVENT_TYPE_IDS = [
  "flow.event.onMouseEnter",
  "flow.event.onMouseLeave",
  "flow.event.onClick",
  "flow.event.onPressStart",
  "flow.event.onPressEnd",
] as const;

const ACTOR_EVENT_TYPE_IDS = [
  "flow.event.beginPlay",
  "flow.event.tick",
  PHYSICS_TICK_EVENT_TYPE,
  "flow.event.destroyed",
  "flow.event.commandRun",
  "flow.event.hit",
  "flow.event.beginOverlap",
  "flow.event.endOverlap",
  "flow.event.textChanged",
  "flow.event.richTextLetterShown",
  "flow.event.richTextAppearFinished",
  "flow.event.richTextDisappearFinished",
  "flow.event.audioFinished",
  "flow.event.particlesFinished",
  "flow.event.movementStarted",
  "flow.event.movementStopped",
  "flow.event.movementJumped",
  "flow.event.movementLeftGround",
  "flow.event.movementLanded",
  ...OVERLAY_MOUSE_EVENT_TYPE_IDS,
] as const;

const BT_LEAF_EVENT_TYPE_IDS = [
  "bt.event.activate",
  "bt.event.tick",
  "bt.event.abort",
  "bt.event.evaluate",
] as const;

const BT_TASK_EVENT_TYPE_IDS = [
  "bt.event.activate",
  "bt.event.tick",
  "bt.event.abort",
] as const;

const BT_DECORATOR_EVENT_TYPE_IDS = ["bt.event.evaluate"] as const;
const BT_SERVICE_EVENT_TYPE_IDS = ["bt.event.tick"] as const;

const BT_TASK_ONLY_NODE_IDS = ["bt.finish"] as const;
const BT_DECORATOR_ONLY_NODE_IDS = ["bt.returnCondition"] as const;
const BT_BLACKBOARD_NODE_IDS = ["bt.blackboard.get", "bt.blackboard.set"] as const;

export type ClassEventOptions = {
  parentClass?: string | null;
  parentOf?: (id: string) => string | null | undefined;
  /** Parent Class graphs keyed by class id (for inherited custom events). */
  parentGraphs?: Record<string, SerializedGraph>;
  assetType?: string | null;
  editorGraph?: boolean;
  /**
   * Animation Object event graph, a transition-rule graph, or a state's pose graph. Rule and pose graphs are pure.
   */
  animationGraphHost?: "object" | "rule" | "pose";
  /** A state graph's dimension (3D poses or 2D frames). */
  /** A state graph's dimension, and (3D) the cached poses saved in its Animation Graph. */
  animPose?: { dimension: "3d" | "2d"; cachedPoses?: readonly string[] };
  /** The class's own graph: its interface members (Tickable Object) add events. */
  graph?: SerializedGraph;
};

/** Rule and pose graphs evaluate pure nodes only and read variables without setting them. */
export function isPureAnimGraphHost(host: ClassEventOptions["animationGraphHost"] | null | undefined): boolean {
  return host === "rule" || host === "pose";
}

function ancestryChain(options?: ClassEventOptions): string[] {
  const parentOf =
    options?.parentOf ?? ((id: string) => engineParentOf(id) ?? null);
  return walkAncestry(options?.parentClass ?? "Actor", parentOf);
}

/**
 * SceneScript (`Scene:<guid>`) and SceneLayerScript (`SceneLayer:<guid>`)
 * chains: the script runs as the Scene or layer object, with Begin Play, Tick,
 * Physics Tick and Destroyed like an Actor.
 */
function isEmbeddedScriptChain(chain: readonly string[]): boolean {
  return chain.includes("Scene") || chain.includes("SceneLayer");
}

function isSubsystemChain(chain: readonly string[]): boolean {
  return (
    chain.includes(GAME_SUBSYSTEM_CLASS_ID) ||
    chain.includes(SCENE_SUBSYSTEM_CLASS_ID)
  );
}

/** Lineage lifecycle events (Game Instance / subsystem) a class chain handles. */
function lineageNativeEventTypes(
  chain: readonly string[],
): ReadonlySet<string> {
  const types = new Set(engineNativeEventsFor(chain).map((event) => event.eventType));
  // Create Object runs a plain Object class's On Init.
  if (isCreatableObjectChain(chain)) types.add("flow.event.init");
  return types;
}

/**
 * Whether a plain Object class (or a parent) lists the Tickable Object
 * interface, which gives it Event Tick. `chain` is its parent ancestry.
 */
function implementsTickableObject(options: ClassEventOptions | undefined, chain: readonly string[]): boolean {
  if (!isCreatableObjectChain(chain)) return false;
  return [options?.graph, ...chain.map((classId) => options?.parentGraphs?.[classId])].some((graph) =>
    graph?.members?.some((member) => member.kind === "interface" && member.assetGuid === TICKABLE_OBJECT_INTERFACE_GUID));
}

/**
 * Whether a lineage-gated lifecycle event (On Init, On Game Loaded,
 * Scalability Changed, the Game Instance scene events, the SceneSubsystem
 * events) is legal on this class chain. Other events are not lineage-gated
 * and always pass.
 */
export function isLineageNativeEventAllowed(
  eventType: string,
  chain: readonly string[],
): boolean {
  if (!LINEAGE_NATIVE_EVENT_TYPES.has(eventType)) return true;
  return lineageNativeEventTypes(chain).has(eventType);
}

/** Engine bases whose catalog declares a lineage lifecycle event, root order. */
export function lineageNativeEventBases(eventType: string): string[] {
  const bases = ENGINE_CLASS_SCRIPT_APIS.filter((api) =>
    (api.nativeEvents ?? []).some((event) => event.eventType === eventType),
  ).map((api) => api.classId);
  return eventType === "flow.event.init" ? [...bases, "Object"] : bases;
}

/** Title Case node title for a native event type (`Event On Scene Loaded`). */
export function nativeEventTitle(eventType: string): string {
  return NATIVE_EVENT_TITLES[eventType] ?? formatEventTitle(eventType);
}

/** Get Game Instance and Get <Subsystem> are runtime-only (no editor utilities). */
export function isEditorUtilityChain(chain: readonly string[]): boolean {
  return (
    chain.includes("EditorUtilityObject") ||
    chain.includes("EditorFunctionLibrary")
  );
}

/** Native events a new graph for this parent seeds (subsystems: On Init only). */
export function seededNativeEventTypes(
  options?: ClassEventOptions,
): readonly string[] {
  const chain = ancestryChain(options);
  // A new Object class starts empty; On Init is in Events +.
  if (isCreatableObjectChain(chain)) return [];
  return isSubsystemChain(chain)
    ? SEEDED_SUBSYSTEM_EVENT_TYPES
    : SEEDED_NATIVE_EVENT_TYPES;
}

function eventStubsForTypes(types: readonly string[]): Array<{
  eventType: string;
  name: string;
}> {
  return types.map((eventType) => ({
    eventType,
    name: nativeEventTitle(eventType),
  }));
}

export function nativeEventStubs(
  options?: ClassEventOptions,
): Array<{ eventType: string; name: string }> {
  const chain = ancestryChain(options);
  if (chain.includes("EditorUtilityObject")) {
    return eventStubsForTypes([
      EDITOR_BEGIN_PLAY_EVENT,
      ...EDITOR_UTILITY_EVENT_TYPES,
    ]);
  }
  if (chain.includes("BTTask")) return eventStubsForTypes(BT_TASK_EVENT_TYPE_IDS);
  if (chain.includes("BTDecorator")) {
    return eventStubsForTypes(BT_DECORATOR_EVENT_TYPE_IDS);
  }
  if (chain.includes("BTService")) {
    return eventStubsForTypes(BT_SERVICE_EVENT_TYPE_IDS);
  }
  if (chain.includes("BTComposite")) return [];
  if (
    chain.includes("FunctionLibrary") ||
    chain.includes("EditorFunctionLibrary")
  ) {
    return [];
  }
  // Only a Class asset is an object Create Object makes.
  if (options?.assetType && options.assetType !== "Class" && isCreatableObjectChain(chain)) return [];
  const types: string[] = [];
  if (chain.includes("Actor") || chain.includes("ActorComponent")) {
    types.push(...NATIVE_CLASS_EVENT_TYPES);
  } else if (isEmbeddedScriptChain(chain)) {
    types.push("flow.event.beginPlay", "flow.event.tick", PHYSICS_TICK_EVENT_TYPE, "flow.event.destroyed");
  }
  // Game Instance, subsystem and Scene Layer lifecycles (On Game Loaded and
  // Scalability Changed included) come from the engine catalog, whose hosts
  // the runtime dispatches them to.
  types.push(...lineageNativeEventTypes(chain));
  if (implementsTickableObject(options, chain)) types.push("flow.event.tick");
  if (chain.includes("DebugCommand")) {
    types.push("flow.event.commandRun");
  }
  const destroyedTitle = chain.includes("ActorComponent") || (!chain.includes("Actor") && isEmbeddedScriptChain(chain));
  return eventStubsForTypes(types).map((stub) => destroyedTitle && stub.eventType === "flow.event.destroyed" ? { ...stub, name: "Event Destroyed" } : stub);
}

/** Whether a script catalog node is legal on a Class graph for this parent. */
function isAnimCatalogNode(nodeId: string): boolean {
  return nodeId.startsWith("anim.");
}

function isAnimCatalogNodeAllowed(
  nodeId: string,
  host: ClassEventOptions["animationGraphHost"],
  options?: ClassEventOptions,
): boolean {
  if (host === "object") {
    // Animation Event nodes come one per event name (`animEventPaletteNodes`), never as a bare node.
    return nodeId.startsWith("anim.event.") && nodeId !== "anim.event.notify";
  }
  if (host === "rule") {
    return nodeId.startsWith("anim.state.");
  }
  if (host === "pose") {
    const pose = options?.animPose ?? { dimension: "3d" };
    // A state graph reads its state's facts.
    if (nodeId.startsWith("anim.state.")) return true;
    // Skeletal controls change bones of a 3D pose.
    if (nodeId.startsWith("anim.control.")) return pose.dimension === "3d";
    const prefix = pose.dimension === "3d" ? "anim.pose." : "anim.frame.";
    if (!nodeId.startsWith(prefix)) return false;
    // Use Cached Pose comes one per saved name (`cachedPoseUsePaletteNodes`), never as a bare node.
    if (nodeId === "anim.pose.useCachedPose") return false;
    // Each state graph has its one protected output.
    return nodeId !== `${prefix}output`;
  }
  if (nodeId.startsWith("anim.actor.")) {
    // An Actor's graph, or a Scene's or Scene Layer's script, which reaches its placed actors' graph components.
    const chain = ancestryChain(options);
    return chain.includes("Actor") || isEmbeddedScriptChain(chain);
  }
  return false;
}

/** True when the graph's Class is, or descends from, one of `classIds`. */
export function classLineageIncludesAny(classIds: readonly string[], options?: ClassEventOptions): boolean {
  const chain = ancestryChain(options);
  return classIds.some((classId) => chain.includes(classId));
}

export function isScriptCatalogNodeAllowed(
  nodeId: string,
  options?: ClassEventOptions,
): boolean {
  if (nodeId === "flow.function.input" || nodeId === "flow.function.output") {
    return false;
  }
  if (nodeId === "flow.event.call" || nodeId === "functions.call") {
    return false;
  }
  // One row per Event Dispatcher and action is injected instead.
  if (isDispatcherNodeType(nodeId)) {
    return false;
  }
  if (nodeId === "flow.event.callParent") {
    return false;
  }
  if (nodeId === "interface.call") {
    return false;
  }
  if (
    nodeId === "variables.get" ||
    nodeId === "variables.set" ||
    nodeId === "variables.getValidated"
  ) {
    return false;
  }
  if (nodeId === "component.getNamed") {
    return false;
  }
  if (nodeId === "casting.cast") {
    return false;
  }
  // One Get <Subsystem> row per project subsystem class is injected instead.
  if (nodeId === SUBSYSTEM_GET_NODE_ID) {
    return false;
  }
  // A SceneScript / SceneLayerScript gets one injected row per placed actor, component and Timeline Clip.
  if (nodeId === OWNED_ACTOR_GET_NODE_ID || nodeId === OWNED_COMPONENT_GET_NODE_ID || nodeId === OWNED_TIMELINE_CLIP_GET_NODE_ID) {
    return false;
  }
  // One Get <Name> Timeline Clip row per scene clip, and one Create <Name> Timeline Clip row per
  // clip asset, of each Timeline Asset is injected instead.
  if (nodeId === TIMELINE_GET_CLIP_NODE_ID || nodeId === TIMELINE_CREATE_CLIP_NODE_ID) {
    return false;
  }
  // One Bind, Unbind and Get row per proxy of each clip asset is injected instead.
  if (isTimelineProxyPickerNode(nodeId)) {
    return false;
  }
  if (nodeId === "struct.break") {
    return false;
  }
  if (isAnimCatalogNode(nodeId)) {
    return isAnimCatalogNodeAllowed(
      nodeId,
      options?.animationGraphHost,
      options,
    );
  }
  const isEditorEvent = (EDITOR_UTILITY_EVENT_TYPES as readonly string[]).includes(
    nodeId,
  );
  const isEditorBeginPlay = nodeId === EDITOR_BEGIN_PLAY_EVENT;
  if (isEditorBeginPlay) {
    return ancestryChain(options).includes("EditorUtilityObject");
  }
  if (
    isEditorEvent &&
    !ancestryChain(options).includes("EditorUtilityObject")
  ) {
    return false;
  }
  const chain = ancestryChain(options);
  const lineageEvents = lineageNativeEventTypes(chain);
  if (nodeId === GET_GAME_INSTANCE_NODE_ID) return !isEditorUtilityChain(chain);
  const isActorEvent = (ACTOR_EVENT_TYPE_IDS as readonly string[]).includes(nodeId);
  if (LINEAGE_NATIVE_EVENT_TYPES.has(nodeId)) {
    return lineageEvents.has(nodeId);
  }
  const functionBases = LINEAGE_FUNCTION_NODE_BASES[nodeId];
  if (functionBases) {
    return functionBases.some((base) => chain.includes(base));
  }
  const isBtLeafEvent = (BT_LEAF_EVENT_TYPE_IDS as readonly string[]).includes(
    nodeId,
  );
  const isFinish = (BT_TASK_ONLY_NODE_IDS as readonly string[]).includes(nodeId);
  const isReturn = (BT_DECORATOR_ONLY_NODE_IDS as readonly string[]).includes(
    nodeId,
  );
  const isBlackboard = (BT_BLACKBOARD_NODE_IDS as readonly string[]).includes(
    nodeId,
  );
  if (options?.animationGraphHost) {
    return (
      !isActorEvent &&
      !isEditorEvent &&
      !isBtLeafEvent &&
      !isFinish &&
      !isReturn &&
      !isBlackboard
    );
  }
  if (
    chain.includes("FunctionLibrary") ||
    chain.includes("EditorFunctionLibrary")
  ) {
    return (
      !isActorEvent &&
      !isEditorEvent &&
      !isBtLeafEvent &&
      !isFinish &&
      !isReturn &&
      !isBlackboard
    );
  }
  if (chain.includes("EditorUtilityObject")) {
    return !isActorEvent && !isBtLeafEvent && !isFinish && !isReturn && !isBlackboard;
  }
  if (chain.includes("BTTask")) {
    return (
      !isActorEvent &&
      !isEditorEvent &&
      nodeId !== "bt.event.evaluate" &&
      !isReturn
    );
  }
  if (chain.includes("BTDecorator")) {
    return (
      !isActorEvent &&
      !isEditorEvent &&
      !isFinish &&
      nodeId !== "bt.event.activate" &&
      nodeId !== "bt.event.tick" &&
      nodeId !== "bt.event.abort"
    );
  }
  if (chain.includes("BTService")) {
    return (
      !isActorEvent &&
      !isEditorEvent &&
      !isFinish &&
      !isReturn &&
      nodeId !== "bt.event.activate" &&
      nodeId !== "bt.event.abort" &&
      nodeId !== "bt.event.evaluate"
    );
  }
  if (chain.includes("BTComposite")) {
    return (
      !isActorEvent &&
      !isEditorEvent &&
      !isBtLeafEvent &&
      !isFinish &&
      !isReturn &&
      !isBlackboard
    );
  }
  if ((COLLISION_EVENT_TYPE_IDS as readonly string[]).includes(nodeId)) {
    return chain.includes("Actor");
  }
  if ((OVERLAY_MOUSE_EVENT_TYPE_IDS as readonly string[]).includes(nodeId)) {
    return chain.includes("SceneLayerActor");
  }
  if (
    nodeId === "flow.event.beginPlay" ||
    nodeId === PHYSICS_TICK_EVENT_TYPE ||
    nodeId === "flow.event.destroyed"
  ) {
    return chain.includes("Actor") || chain.includes("ActorComponent") || isEmbeddedScriptChain(chain);
  }
  if (nodeId === "flow.event.tick") {
    return chain.includes("Actor") || chain.includes("ActorComponent") || isEmbeddedScriptChain(chain) || lineageEvents.has(nodeId) ||
      implementsTickableObject(options, chain);
  }
  if (nodeId === "flow.event.commandRun") {
    return chain.includes("Actor") || chain.includes("DebugCommand");
  }
  return !isBtLeafEvent && !isFinish && !isReturn && !isBlackboard;
}

export function nativeStubId(eventType: string): string {
  return `native:${eventType}`;
}
