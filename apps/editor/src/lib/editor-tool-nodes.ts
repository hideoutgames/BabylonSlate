import { isFunctionLibraryClass, type SerializedGraph } from "@haptic/core";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import { EDITOR_UTILITY_EVENTS, ENGINE_CLASS_SCRIPT_APIS, isLockedEngineClassId } from "@haptic/object-model";
import type { ScriptContext } from "@haptic/runtime";
import {
  EXTENSION_NODE_TYPE_PREFIX,
  contextMembersIn,
  graphNodeTitle,
  isEventEntryNodeType,
  isUserDisabledNode,
  nodeContextMembers,
  readPinDefault,
  type NodeApiFunction,
  type NodeDefinition,
  type NodeRegistry,
} from "@haptic/scripting";
import { SUBSYSTEM_GET_NODE_ID, isGlobalEventNodeType } from "@haptic/scripting-nodes";
import { isAnimCatalogNode, isOwnedGetNode } from "./class-event-catalog";

/**
 * What an editor tool's graph (an Editor Utility Object's or an Editor Function Library's) can use. Its script host
 * (`EditorUtilityRuntime`) has the log, Print, a real-time Delay, the project's data, assets and settings, the device,
 * and one plain object per tool. It has no world, so no actor, component or Scene exists there; no tick, so nothing
 * that counts frames or game time moves on; and no physics, audio, input or view.
 *
 * Each script context member is in one of the two lists below; `EveryMemberDecided` fails to compile for one in
 * neither, so a new member needs its decision here. Give the host a service, and move the members it answers.
 */
const EDITOR_TOOL_HAS = [
  // Values, variables, calls and the log.
  "self", "args", "commandArgs", "deltaSeconds", "tickIndex", "formatValue", "print", "log", "assertFailed", "assertEqual",
  "getVariable", "setVariable", "variableReference", "getVariableFrom", "setVariableOn",
  "$getVariable", "$runs", "$chainFailed", "$chainEndsAlone", "$keepVariable", "$setVariable", "$variableReference", "$getVariableFrom", "$setVariableOn", "flowState", "holdFrame", "delay",
  "invokeFunction", "invokeParentFunction", "invokeEvent", "invokeCustomEvent", "codeInvoke", "codeTick",
  "eventDelegate", "bindDispatcher", "unbindDispatcher", "unbindAllDispatcher", "callDispatcher",
  "isA", "getObjectClass", "classIsChildOf", "getDisplayName", "nullAccess", "destroyedAccess",
  "debugTrace", "breakpoints", "checkInfiniteLoop", "loopGuard",
  // Math.
  "eulerScratch", "rotatorToQuat", "rotatorToQuatScalar", "quatToRotator", "quatToRotatorScalar", "combineRotators", "combineRotatorsScalar",
  "inverseRotator", "inverseRotatorScalar", "deltaRotator", "deltaRotatorScalar", "lerpRotator", "lerpRotatorScalar", "rotatorForward",
  "rotatorRight", "rotatorUp", "rotatorAxisScalar", "lookAtRotator", "lookAtRotatorScalar", "multiplyQuats", "multiplyQuatsScalar",
  "inverseQuat", "inverseQuatScalar", "slerpQuats", "slerpQuatsScalar", "quatRotateVector", "quatRotateVecScalar", "normalizeQuat",
  "normalizeQuatScalar", "easeAlpha", "clampToRange", "isInRange", "lerpFloatRange", "mapFloatRange", "evaluateCurve", "curveTimeRange",
  "floatCurveValueRange", "random", "randomInRange", "randomDraw", "seededRandomDraw", "getGlobalRandomSeed", "setGlobalRandomSeed", "randomSeedStep",
  // The project: its data, assets and settings.
  "data", "readDataEntryAsync", "editorData", "assetRegistry", "convertTextureToSprite", "getProjectName", "getProjectVersion", "getBuildNumber",
  // The device and its clock.
  "getTimeNow", "getDateNow", "getLocalTimeNow", "getLocalDateNow", "getTimeMs", "formatTime", "addDaysToDate", "daysBetweenDates",
  "getPlatform", "isTouchDevice", "isInEditor", "isDevelopmentBuild", "getLocale", "copyToClipboard", "openUrl", "newGuid",
] as const satisfies ReadonlyArray<keyof ScriptContext>;

type NeedsGame =
  // Save Games, the game's own objects, its clock, and work the simulation or its tick finishes.
  | "getSaveData" | "getSaveField" | "setSaveField" | "saveGameFieldNamed" | "newGame" | "saveGame" | "loadGame" | "isLoading" | "listSaves" | "deleteSave"
  | "registerSaveActor" | "registerSaveMigration" | "getSaveMigrationField" | "setSaveMigrationField"
  | "createObject" | "$createObject" | "collectGarbage" | "getSubsystem" | "getGameInstance" | "callInterface" | "callGlobalEvent"
  | "getDeltaSeconds" | "getFrameCount" | "getGameTimeSeconds" | "getRealTimeSeconds" | "getFramesPerSecond" | "getTimeDilation" | "setTimeDilation"
  | "setGamePaused" | "isGamePaused" | "quitGame" | "getScalability" | "requestScalability" | "getThirdPartyNotices"
  | "delayOneTick" | "retriggerableDelay" | "setTimer" | "clearTimer" | "setTimerPaused" | "timerExists" | "isTimerActive" | "isTimerPaused"
  | "timerRemaining" | "timerElapsed" | "tweenValue" | "tweenProperty" | "executeConsoleCommand" | "executeConsoleCommandAsync" | "reportCommand"
  // Catalogs only a game session gets: color palettes and curve assets.
  | "paletteColor" | "isPaletteColorValid" | "makePaletteColor" | "paletteColorNames" | "paletteNames"
  | "getCurveObject" | "curveObjectValue" | "curveObjectTimeRange" | "curveObjectValueRange" | "curveObjectKeyCount" | "curveObjectCurve"
  // Actors and components.
  | "spawnActor" | "spawnActorAsync" | "beginDeferredSpawnActorAsync" | "$spawnActorAsync" | "$beginDeferredSpawnActorAsync" | "finishDeferredSpawnActor" | "destroyActor" | "getAllActorsOfClass"
  | "getActorOfClass" | "findNearestActor" | "actorDistance" | "directionToActor" | "attachActor" | "detachActor" | "attachToBone" | "getParent"
  | "getActorName" | "setOwner" | "getOwner" | "setActorHidden" | "isActorHidden" | "getActorTags" | "setActorTags" | "getComponent" | "getComponentById"
  | "getFirstComponentOfType" | "getAllComponentsOfType" | "getOwnedActor" | "getOwnedComponent" | "getOwnedTimelineClip" | "callComponentFunction"
  | "addComponent" | "removeComponent" | "setComponentVisible" | "isComponentVisible" | "eventComponent"
  | "setActorLocation" | "setActorLocationXYZ" | "addActorWorldOffset" | "addActorWorldOffsetXYZ" | "setActorRotation" | "setActorRotationPYR"
  | "setActorScale" | "setActorScaleXYZ" | "setActorTransform" | "addActorLocalOffset" | "addActorLocalOffsetXYZ" | "addActorLocalRotation"
  | "addActorLocalRotationPYR" | "addActorWorldRotation" | "addActorWorldRotationPYR" | "getActorWorldLocation" | "setActorWorldLocation"
  | "getActorWorldRotation" | "setActorWorldRotation" | "getActorWorldScale" | "setActorWorldScale" | "teleportActor" | "componentTransform" | "setComponentTransform"
  // Animation, Timelines and Behaviour Trees.
  | "animFacts" | "animExitTimeReached" | "getAnimGraphVariable" | "setAnimGraphVariable" | "getAnimGraphCurrentState" | "jumpAnimGraphState"
  | "playSlotAnimation" | "stopSlotAnimation" | "isSlotActive" | "waitSlotAnimation" | "getAnimGraphTickMode" | "setAnimGraphTickMode"
  | "timelineClipControl" | "timelineClipState" | "getTimeline" | "getTimelineClip" | "getLoadedTimelineClips" | "createTimelineClip" | "timelineProxy" | "timelineProxyGet"
  | "btFinish" | "btEvaluate" | "getBlackboard" | "setBlackboard" | "getBlackboardValue" | "hasBlackboardKey" | "setBlackboardValue"
  // Physics, navigation and audio.
  | "sampleWater" | "lineTrace" | "sphereOverlap" | "shapeSweep" | "multiTrace" | "shapeOverlap" | "addImpulse" | "moveCharacter" | "physicsVelocity"
  | "setPhysicsVelocity" | "addForce" | "addTorque" | "setMotionType" | "getMotionType" | "setAxisLocks" | "getAxisLocks" | "setActorCollisionEnabled"
  | "isActorCollisionEnabled" | "setColliderShape" | "findPathTo" | "moveTo" | "waitMoveTo" | "stopMovement" | "isPathValid" | "isNavigationBeingBuilt" | "getClosestNavigablePoint"
  | "getRandomPointInRadius" | "addObstacle" | "removeObstacle"
  | "playSoundAttached" | "playSound2D" | "playSoundAtLocation" | "stopSoundHandle" | "setSoundVolume" | "setSoundPitch" | "fadeInSound" | "fadeOutSound" | "isSoundPlaying"
  | "getSoundVolume" | "getSoundPitch" | "pauseSound" | "resumeSound" | "isSoundPaused" | "getChannelVolume" | "setChannelVolume" | "getGlobalVolume" | "setGlobalVolume"
  // Input.
  | "inputBindings" | "getInputState" | "isInputActionHeld" | "getInputAxisValue" | "getPressedKeys" | "isKeyDown" | "getCursorPosition" | "getTouches"
  | "getTouchEvents" | "getDeviceMotion" | "calibrateTilt" | "setCursorVisible" | "setGamepadRumble" | "vibrateDevice" | "gamepadConnections"
  | "setInputMode" | "getInputMode" | "setMouseLock" | "isMouseLocked" | "projectCursorToScene" | "projectTouchToScene"
  // Scenes, Scene Layers and loaded assets.
  | "getSceneReference" | "getSceneLoadingProgress" | "changeScene" | "getTargetSceneName" | "loadSceneAsync" | "unloadSceneAsync" | "clearPersistentState" | "loadSceneBlocking"
  | "unloadSceneBlocking" | "isSceneLoaded" | "getSceneLoadProgress" | "getSceneState" | "requestAssetLoad" | "requestClassLoad" | "waitForAssetLoad"
  | "releaseAssetLoad" | "unloadAsset" | "getAssetLoadHandleState" | "getAssetLoadHandleProgress" | "getAssetLoadState"
  | "createSceneLayer" | "createSceneLayerAsync" | "removeSceneLayer" | "clearSceneLayers" | "getOwningSceneLayer" | "getSceneLayerZOrder"
  | "setSceneLayerZOrder" | "getActorZOrder" | "setActorZOrder" | "getLayoutBlock" | "setLayoutBlock" | "getCanvasPosition" | "canvasToDrawnLocation" | "drawnToCanvasLocation" | "getElementVisibility"
  | "setElementVisibility" | "getRenderTransform" | "setRenderTransform" | "setRenderTransformValue" | "getRichTextTagValue"
  // What is drawn.
  | "drawDebug" | "spawnParticlesAtLocation" | "spawnParticlesAttached" | "spawnDecal" | "getViewportSize" | "projectWorldToScreen" | "deprojectScreenToWorld"
  | "possessCamera" | "possessCameraWithBlend" | "getSceneCameraManager" | "getCameraFieldOfView" | "setCameraFieldOfView" | "getCameraOrthographicSize"
  | "setCameraOrthographicSize" | "playCameraShake" | "playCameraShakeOnSceneLayer" | "playWorldCameraShake" | "stopCameraShake" | "stopAllCameraShakes"
  | "setCameraShakePaused" | "setCameraShakeScale" | "isCameraShakePlaying" | "isCameraShakePaused"
  | "setLightEnabled" | "setLightColor" | "setLightIntensity" | "isLightEnabled" | "getLightColor" | "getLightIntensity"
  | "setSpriteTint" | "setSpriteFlip" | "getSpriteTint" | "getSpriteFlip" | "worldToTile" | "tileToWorld" | "getTile" | "setTile"
  | "setMeshMaterial" | "setMeshMaterialAsync" | "getMaterialAsset" | "getPostProcessEntry" | "registerScenePostProcess" | "unregisterScenePostProcess"
  | "registerSceneLayerPostProcess" | "unregisterSceneLayerPostProcess"
  | "setMaterialFloatParameter" | "setMaterialVector2Parameter" | "setMaterialVector3Parameter" | "setMaterialVector4Parameter"
  | "setMaterialColorParameter" | "setMaterialTextureParameter" | "setMaterialTextureParameterAsync"
  | "getMaterialFloatParameter" | "getMaterialVector2Parameter" | "getMaterialVector3Parameter" | "getMaterialVector4Parameter"
  | "getMaterialColorParameter" | "getMaterialTextureParameter"
  | "resetMaterialFloatParameter" | "resetMaterialVector2Parameter" | "resetMaterialVector3Parameter" | "resetMaterialVector4Parameter"
  | "resetMaterialColorParameter" | "resetMaterialTextureParameter"
  | "setGlobalFloatParameter" | "setGlobalVector2Parameter" | "setGlobalVector3Parameter" | "setGlobalVector4Parameter" | "setGlobalColorParameter"
  | "getGlobalFloatParameter" | "getGlobalVector2Parameter" | "getGlobalVector3Parameter" | "getGlobalVector4Parameter" | "getGlobalColorParameter"
  | "getRenderTargetMode" | "getRenderTargetTextureTarget" | "captureRenderTarget" | "recaptureReflectionProbes"
  | "getRenderTargetCaptureProperty" | "setRenderTargetCaptureProperty";

type HasMember = (typeof EDITOR_TOOL_HAS)[number];
/** Fails to compile naming the script context members in neither list or in both, and names in a list that are none. */
export type EveryMemberDecided = MustBeNever<Exclude<keyof ScriptContext, HasMember | NeedsGame> | Extract<HasMember, NeedsGame> | Exclude<NeedsGame, keyof ScriptContext>>;
type MustBeNever<T extends never> = T;

const HAS_MEMBERS: ReadonlySet<string> = new Set(EDITOR_TOOL_HAS);
const EDITOR_EVENTS: ReadonlySet<string> = new Set([...EDITOR_UTILITY_EVENTS.map((event) => event.eventType), "flow.event.custom"]);
/** The engine classes with members of their own: objects of a running game, all of them. */
const ENGINE_MEMBER_CLASS_IDS: ReadonlySet<string> = new Set(ENGINE_CLASS_SCRIPT_APIS.map((api) => api.classId));

/** The class whose graph a node is in, for what its editor tool can hold. */
export interface EditorToolHost {
  classId?: string;
  parentClass?: string | null;
  parentOf?: (id: string) => string | null | undefined;
}

/** `classId` and its parents, by the project's lookup and then the engine's. */
function ancestryOf(classId: string, host: EditorToolHost): string[] {
  return walkAncestry(classId, (id) => host.parentOf?.(id) ?? engineParentOf(id) ?? null);
}

/**
 * Whether an editor tool can have an object of `classId`, to use its members or cast to it: no actor, component or
 * other object of a game exists there, and a tool cannot reach another one. So a tool has the classes of its own
 * lineage; a Function Library, whose callers may pass it any tool, has every Editor Utility Object. A class the lookup
 * does not know is left to the checks for a missing one.
 */
function toolCanHold(classId: string, host: EditorToolHost): boolean {
  const chain = ancestryOf(classId, host);
  if (classId === "Object" || (chain.length === 1 && !isLockedEngineClassId(classId))) return true;
  if (!chain.includes("EditorUtilityObject")) return false;
  const own = [...(host.classId ? ancestryOf(host.classId, host) : []), ...(host.parentClass ? ancestryOf(host.parentClass, host) : [])];
  return own.includes(classId) || own.includes("FunctionLibrary") || (host.classId !== undefined && chain.includes(host.classId));
}

/** Whether an editor tool's graph can use the members of `classId`: those of a class it can hold, and any Function Library's functions. */
export function classMembersWorkInEditorTool(classId: string, host: EditorToolHost = {}): boolean {
  if (ENGINE_MEMBER_CLASS_IDS.has(classId)) return false;
  return isFunctionLibraryClass(classId, (id) => host.parentOf?.(id) ?? engineParentOf(id) ?? null) || toolCanHold(classId, host);
}

const memo = new WeakMap<NodeDefinition, boolean>();

/**
 * Whether a node can work in an editor tool's graph, which runs without a game: what Add Node lists there, what a paste
 * takes and what Compiler Results accepts. It cannot when its code uses a script context member the tool's host lacks
 * (`NeedsGame`), when it takes an engine object no tool can have (an Actor, a Timeline), when it is an event only a
 * game sends, or when it is a member of, or a Cast to, a class the tool cannot hold. `data` is the placed node's, or the
 * Add Node row's.
 */
export function nodeWorksInEditorTool(def: NodeDefinition, data: Readonly<Record<string, unknown>> = {}, host: EditorToolHost = {}): boolean {
  let works = memo.get(def);
  if (works === undefined) memo.set(def, works = definitionWorks(def));
  if (!works) return false;
  if (def.id === "casting.cast") {
    const target = readPinDefault(data, "class");
    return typeof target !== "string" || !target || toolCanHold(target, host);
  }
  return typeof data.classId !== "string" || !data.classId || classMembersWorkInEditorTool(data.classId, host);
}

function definitionWorks(def: NodeDefinition): boolean {
  // Their code depends on what the node names, or an Animation Graph makes it, so it says nothing here.
  if (def.id === SUBSYSTEM_GET_NODE_ID || isGlobalEventNodeType(def.id) || isOwnedGetNode(def.id) || isAnimCatalogNode(def.id)) return false;
  // They call a game library, which no editor tool loads.
  if (def.id.startsWith(EXTENSION_NODE_TYPE_PREFIX)) return false;
  if (isEventEntryNodeType(def.id)) return EDITOR_EVENTS.has(def.id);
  if (def.pins({}).some((pin) => pin.direction === "in" && pin.type.kind === "objectRef" && pin.type.classId !== "Object" && pin.type.classId !== "")) return false;
  return hostHasAll(nodeContextMembers(def));
}

function hostHasAll(members: ReadonlySet<string>): boolean {
  return [...members].every((member) => HAS_MEMBERS.has(member));
}

/** Whether an engine function of Code works in an editor tool: its node does, or, written by hand, its own code. */
export function codeFunctionWorksInEditorTool(fn: Pick<NodeApiFunction, "id" | "source" | "graphNodes">, registry: Pick<NodeRegistry, "get">): boolean {
  const defs = [fn.id, ...(fn.graphNodes ?? [])].flatMap((id) => registry.get(id) ?? []);
  return defs.length > 0 ? defs.every((def) => nodeWorksInEditorTool(def)) : hostHasAll(contextMembersIn(fn.source));
}

type ClassGraphs = Readonly<Record<string, SerializedGraph | undefined>>;

/**
 * The title of the first node a Function Library's function runs that needs a game, through the library functions it
 * calls, or undefined when it has none. Read from the function's graph, or from its closed Class's saved header
 * (`GraphClassMember.needsGame`). A Code library's functions say nothing.
 */
export function libraryFunctionNeedsGame(
  classId: string, functionName: string, graphs: ClassGraphs,
  parentOf: EditorToolHost["parentOf"], registry: Pick<NodeRegistry, "get">, visiting: ReadonlySet<string> = new Set(),
): string | undefined {
  const owner = ancestryOf(classId, { parentOf }).find((id) => graphs[id]?.members?.some((member) => member.kind === "function" && member.name === functionName));
  const key = `${owner ?? ""}\0${functionName}`;
  if (!owner || visiting.has(key)) return undefined;
  const graph = graphs[owner]!;
  const member = graph.members!.find((entry) => entry.kind === "function" && entry.name === functionName)!;
  const body = graph.functionGraphs?.[member.id];
  if (!body) return member.needsGame;
  const inside = new Set([...visiting, key]);
  for (const placed of wiredNodes(body)) {
    const typeId = nodeTypeOf(placed);
    const node = { id: placed.id, typeId, position: placed.position, pins: [], properties: placed.data };
    const def = registry.get(typeId);
    if (!def || isUserDisabledNode(node)) continue;
    if (!nodeWorksInEditorTool(def, placed.data, { classId: owner, parentOf })) return graphNodeTitle(node, registry);
    const called = libraryCallOf(typeId, placed.data);
    const nested = called && libraryFunctionNeedsGame(called.classId, called.functionName, graphs, parentOf, registry, inside);
    if (nested) return nested;
  }
  return undefined;
}

const nodeTypeOf = (node: { type: string; data: Record<string, unknown> }): string => typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type;

/** The nodes wires join to a function graph's Input or Output, nearest first: any other never runs. */
function wiredNodes(graph: Pick<SerializedGraph, "nodes" | "edges">): SerializedGraph["nodes"] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const reached = new Set(graph.nodes.filter((node) => nodeTypeOf(node).startsWith("flow.function.")).map((node) => node.id));
  for (const id of reached) {
    for (const { source, target } of graph.edges) {
      if (source === id) reached.add(target);
      if (target === id) reached.add(source);
    }
  }
  return [...reached].flatMap((id) => byId.get(id) ?? []);
}

/** The class and function a Call Function node names. */
export function libraryCallOf(typeId: string, data: Readonly<Record<string, unknown>>): { classId: string; functionName: string } | undefined {
  return typeId === "functions.call" && typeof data.classId === "string" && data.classId && typeof data.functionName === "string"
    ? { classId: data.classId, functionName: data.functionName } : undefined;
}
