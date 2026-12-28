import { EDITOR_UTILITY_EVENTS, ENGINE_CLASS_SCRIPT_APIS } from "@haptic/object-model";
import type { ScriptContext } from "@haptic/runtime";
import { isEventEntryNodeType, nodeContextMembers, type NodeDefinition } from "@haptic/scripting";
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
  "getVariable", "keepVariable", "setVariable", "variableReference", "getVariableFrom", "setVariableOn", "flowState", "holdFrame", "delay",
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
  | "getSaveData" | "getSaveField" | "setSaveField" | "saveGameFieldNamed" | "newGame" | "saveGame" | "loadGame" | "listSaves" | "deleteSave"
  | "registerSaveActor" | "registerSaveMigration" | "getSaveMigrationField" | "setSaveMigrationField"
  | "createObject" | "collectGarbage" | "getSubsystem" | "getGameInstance" | "callInterface" | "callGlobalEvent"
  | "getDeltaSeconds" | "getFrameCount" | "getGameTimeSeconds" | "getRealTimeSeconds" | "getFramesPerSecond" | "getTimeDilation" | "setTimeDilation"
  | "setGamePaused" | "isGamePaused" | "quitGame" | "getScalability" | "requestScalability" | "getThirdPartyNotices"
  | "delayOneTick" | "retriggerableDelay" | "setTimer" | "clearTimer" | "setTimerPaused" | "timerExists" | "isTimerActive" | "isTimerPaused"
  | "timerRemaining" | "timerElapsed" | "tweenValue" | "tweenProperty" | "executeConsoleCommand" | "executeConsoleCommandAsync" | "reportCommand"
  // Catalogs only a game session gets: color palettes and curve assets.
  | "paletteColor" | "isPaletteColorValid" | "makePaletteColor" | "paletteColorNames" | "paletteNames"
  | "getCurveObject" | "curveObjectValue" | "curveObjectTimeRange" | "curveObjectValueRange" | "curveObjectKeyCount" | "curveObjectCurve"
  // Actors and components.
  | "spawnActor" | "spawnActorAsync" | "beginDeferredSpawnActorAsync" | "finishDeferredSpawnActor" | "destroyActor" | "getAllActorsOfClass"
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
  | "isActorCollisionEnabled" | "setColliderShape" | "findPathTo" | "moveTo" | "waitMoveTo" | "stopMovement" | "isPathValid" | "getClosestNavigablePoint"
  | "getRandomPointInRadius" | "addObstacle" | "removeObstacle"
  | "playSound" | "playSoundAtLocation" | "stopSoundHandle" | "setSoundVolume" | "setSoundPitch" | "fadeInSound" | "fadeOutSound" | "isSoundPlaying"
  | "getSoundVolume" | "getSoundPitch" | "pauseSound" | "resumeSound" | "isSoundPaused" | "getChannelVolume" | "setChannelVolume" | "getGlobalVolume" | "setGlobalVolume"
  // Input.
  | "inputBindings" | "getInputState" | "isInputActionHeld" | "getInputAxisValue" | "getPressedKeys" | "isKeyDown" | "getCursorPosition" | "getTouches"
  | "getTouchEvents" | "getDeviceMotion" | "calibrateTilt" | "setCursorVisible" | "setGamepadRumble" | "vibrateDevice" | "gamepadConnections"
  | "setInputMode" | "getInputMode" | "setMouseLock" | "isMouseLocked" | "projectCursorToScene" | "projectTouchToScene"
  // Scenes, Scene Layers and loaded assets.
  | "getSceneReference" | "getSceneLoadingProgress" | "changeScene" | "getTargetSceneName" | "loadSceneAsync" | "unloadSceneAsync" | "loadSceneBlocking"
  | "unloadSceneBlocking" | "isSceneLoaded" | "getSceneLoadProgress" | "getSceneState" | "requestAssetLoad" | "requestClassLoad" | "waitForAssetLoad"
  | "releaseAssetLoad" | "unloadAsset" | "getAssetLoadHandleState" | "getAssetLoadHandleProgress" | "getAssetLoadState"
  | "createSceneLayer" | "createSceneLayerAsync" | "removeSceneLayer" | "clearSceneLayers" | "getOwningSceneLayer" | "getSceneLayerZOrder"
  | "setSceneLayerZOrder" | "getActorZOrder" | "setActorZOrder" | "getLayoutBlock" | "setLayoutBlock" | "getCanvasPosition" | "getElementVisibility"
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

/** Whether the variables, functions and events of `classId` are those of an engine object only a running game has. */
export function engineMembersNeedGame(classId: string): boolean {
  return ENGINE_MEMBER_CLASS_IDS.has(classId);
}

const memo = new WeakMap<NodeDefinition, boolean>();

/**
 * Whether a node can work in an editor tool's graph, which runs without a game: what Add Node lists there, what a paste
 * takes and what Compiler Results accepts. It cannot when its code uses a script context member the tool's host lacks
 * (`NeedsGame`), when it takes an engine object no tool can have (an Actor, a Timeline), when it is an event only a
 * game sends, or when it is a member of an engine class. `data` is the placed node's, or the Add Node row's.
 */
export function nodeWorksInEditorTool(def: NodeDefinition, data: Readonly<Record<string, unknown>> = {}): boolean {
  let works = memo.get(def);
  if (works === undefined) memo.set(def, works = definitionWorks(def));
  return works && !(typeof data.classId === "string" && engineMembersNeedGame(data.classId));
}

function definitionWorks(def: NodeDefinition): boolean {
  // Their code depends on what the node names, or an Animation Graph makes it, so it says nothing here.
  if (def.id === SUBSYSTEM_GET_NODE_ID || isGlobalEventNodeType(def.id) || isOwnedGetNode(def.id) || isAnimCatalogNode(def.id)) return false;
  if (isEventEntryNodeType(def.id)) return EDITOR_EVENTS.has(def.id);
  if (def.pins({}).some((pin) => pin.direction === "in" && pin.type.kind === "objectRef" && pin.type.classId !== "Object" && pin.type.classId !== "")) return false;
  return [...nodeContextMembers(def)].every((member) => HAS_MEMBERS.has(member));
}
