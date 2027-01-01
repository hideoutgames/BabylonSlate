import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import { defaultGravity, normalizeGameEnvironment, normalizeMaxPhysicsStepsPerFrame, normalizePhysicsRate, type SerializedScene, type SerializedSceneLayer } from "@haptic/core";
import { isSceneAssetClassId, isSceneLayerAssetClassId } from "@haptic/object-model";
import {
  createInProcessRuntime,
  type RuntimeDriver,
  type RuntimeDriverOptions,
} from "./driver";
import type { AcquireRuntimeScene } from "./scene-source";

export type PlayLoadControl = Extract<ControlMessage, { type: "load" }>;

/**
 * Map a worker `load` control message onto `createInProcessRuntime` physics
 * options so Play's scene settings actually reach the backend factory.
 */
export function runtimeOptionsFromLoadControl(
  msg: PlayLoadControl,
): Pick<
  RuntimeDriverOptions,
  | "seed"
  | "sessionGeneration"
  | "sessionMode"
  | "frameCap"
  | "frameCapAutomatic"
  | "garbageCollectionIntervalSeconds"
  | "dt"
  | "maxPhysicsStepsPerFrame"
  | "traceByteBudget"
  | "renderSettings"
  | "focusNavigation"
  | "sceneLayerPostProcessStack"
  | "pixelsPerUnit"
  | "pixelMatchedCameras"
  | "texturePixelSizes"
  | "text2dLayoutFonts"
  | "text2dLayoutFontsPending"
  | "project"
  | "environment"
  | "inputAssets"
  | "dataAssets"
  | "curveAssets"
  | "cameraShakeAssets"
  | "timelineClipAssets"
  | "assetCatalog"
  | "unpackagedAssetCatalog"
  | "extensionLibraries"
  | "physicsWorld"
  | "gravity"
  | "collisionPresets"
  | "colorPalettes"
  | "audioMixer"
  | "havokWasmUrl"
  | "playScene"
  | "playSceneGuid"
  | "classAssetGuids"
  | "consoleCommands"
  | "gameInstanceClass"
  | "sceneLibrary"
  | "sceneNavmeshBytes"
  | "sceneComponentChunks"
  | "sceneGuidByKey"
  | "sceneLayerLibrary"
  | "includeDebugCommands"
  | "verifySnapshotPublishes"
  | "traceDebugDraw"
  | "infiniteLoopDetection"
  | "loopCount"
  | "pauseOnErrors"
  | "breakpoints"
  | "materialParameterCatalog"
  | "particleParameterCatalog"
  | "globalParameterCatalog"
  | "materialTextureAssetGuids"
  | "materialCubeTextureAssetGuids"
  | "renderTargets"
  | "renderTargetTextures"
  | "audioAssetGuids"
  | "animClipCatalog"
  | "deferSceneModelsReady"
  | "deferMaterialEdits"
  | "simulationAssetGuids"
  | "deferSceneLoadingPaint"
  | "cooperativeSceneLoading"
> {
  // Guid keys first. A display name never replaces a guid key, and when two
  // assets share a name the first one keeps it, as the driver's own index does.
  const sceneLibrary = new Map<string, SerializedScene>();
  const sceneGuidByKey = new Map<string, string>();
  const sceneLayerLibrary = new Map<string, SerializedSceneLayer>();
  for (const entry of msg.sceneCatalog ?? []) sceneGuidByKey.set(entry.guid, entry.guid);
  for (const entry of msg.scenes ?? []) {
    sceneLibrary.set(entry.guid, entry.scene);
    sceneGuidByKey.set(entry.guid, entry.guid);
  }
  const nameScene = (name: string | undefined, guid: string) => {
    if (name && !sceneGuidByKey.has(name)) sceneGuidByKey.set(name, guid);
  };
  for (const entry of msg.sceneCatalog ?? []) nameScene(entry.name, entry.guid);
  for (const entry of msg.scenes ?? []) {
    const name = entry.scene.name;
    nameScene(name, entry.guid);
    if (name && sceneGuidByKey.get(name) === entry.guid && !sceneLibrary.has(name)) sceneLibrary.set(name, entry.scene);
  }
  for (const entry of msg.sceneLayers ?? []) sceneLayerLibrary.set(entry.guid, entry.layer);
  for (const entry of msg.sceneLayers ?? []) {
    if (entry.layer.name && !sceneLayerLibrary.has(entry.layer.name)) sceneLayerLibrary.set(entry.layer.name, entry.layer);
  }
  const record = <T>(map: ReadonlyMap<string, T>) => map.size > 0 ? Object.fromEntries(map) : undefined;
  return {
    seed: msg.seed ?? 1,
    sessionGeneration: msg.sessionGeneration,
    sessionMode: msg.sessionMode,
    simulationAssetGuids: msg.simulationAssetGuids,
    // The worker's loading contract: every host paints its Loading UI before a
    // Scene departs and acknowledges `sceneModelsReady` before On Scene Finish Loading.
    cooperativeSceneLoading: true,
    deferSceneLoadingPaint: true,
    deferSceneModelsReady: true,
    ...(msg.frameCap !== undefined ? { frameCap: msg.frameCap } : {}),
    ...(msg.frameCapAutomatic ? { frameCapAutomatic: true } : {}),
    ...(msg.garbageCollectionIntervalSeconds !== undefined ? { garbageCollectionIntervalSeconds: msg.garbageCollectionIntervalSeconds } : {}),
    // The fixed physics step is the Physics Rate's reciprocal; the step budget clamps each frame's delta.
    dt: 1 / normalizePhysicsRate(msg.physicsRate),
    maxPhysicsStepsPerFrame: normalizeMaxPhysicsStepsPerFrame(msg.maxPhysicsStepsPerFrame),
    ...(msg.traceByteBudget !== undefined ? { traceByteBudget: msg.traceByteBudget } : {}),
    renderSettings: msg.renderSettings,
    dataAssets: msg.dataAssets,
    ...(msg.curveAssets ? { curveAssets: msg.curveAssets } : {}),
    ...(msg.cameraShakeAssets ? { cameraShakeAssets: msg.cameraShakeAssets } : {}),
    ...(msg.timelineClipAssets ? { timelineClipAssets: msg.timelineClipAssets } : {}),
    ...(msg.assetCatalog ? { assetCatalog: msg.assetCatalog } : {}),
    ...(msg.unpackagedAssetCatalog ? { unpackagedAssetCatalog: msg.unpackagedAssetCatalog } : {}),
    ...(msg.extensionLibraries?.length ? { extensionLibraries: msg.extensionLibraries } : {}),
    focusNavigation: msg.focusNavigation,
    ...(msg.sceneLayerPostProcessStack ? { sceneLayerPostProcessStack: msg.sceneLayerPostProcessStack } : {}),
    pixelsPerUnit: msg.pixelsPerUnit,
    ...(msg.pixelMatchedCameras ? { pixelMatchedCameras: true } : {}),
    texturePixelSizes: msg.texturePixelSizes,
    ...(msg.text2dLayoutFonts ? { text2dLayoutFonts: msg.text2dLayoutFonts } : {}),
    ...(msg.text2dLayoutFontsPending ? { text2dLayoutFontsPending: true } : {}),
    ...(msg.materialParameterCatalog !== undefined ? { materialParameterCatalog: msg.materialParameterCatalog } : {}),
    ...(msg.particleParameterCatalog !== undefined ? { particleParameterCatalog: msg.particleParameterCatalog } : {}),
    ...(msg.globalParameterCatalog !== undefined ? { globalParameterCatalog: msg.globalParameterCatalog } : {}),
    ...(msg.materialTextureAssetGuids !== undefined ? { materialTextureAssetGuids: msg.materialTextureAssetGuids } : {}),
    ...(msg.materialCubeTextureAssetGuids !== undefined ? { materialCubeTextureAssetGuids: msg.materialCubeTextureAssetGuids } : {}),
    renderTargets: msg.renderTargets,
    renderTargetTextures: msg.renderTargetTextures,
    ...(msg.project ? { project: msg.project } : {}),
    ...(msg.environment ? { environment: normalizeGameEnvironment(msg.environment) } : {}),
    ...(msg.thirdPartyNoticesUrl ? { thirdPartyNoticesUrl: msg.thirdPartyNoticesUrl } : {}),
    ...(msg.inputAssets !== undefined ? { inputAssets: msg.inputAssets } : {}),
    physicsWorld: msg.physicsWorld === "2d" ? "2d" : "3d",
    gravity: msg.gravity ?? defaultGravity(),
    ...(msg.collisionPresets ? { collisionPresets: msg.collisionPresets } : {}),
    ...(msg.colorPalettes ? { colorPalettes: msg.colorPalettes } : {}),
    ...(msg.audioMixer ? { audioMixer: msg.audioMixer } : {}),
    havokWasmUrl: msg.havokWasmUrl,
    playScene: msg.scene,
    playSceneGuid: msg.sceneAssetGuid,
    classAssetGuids: msg.classAssetGuids,
    consoleCommands: msg.consoleCommands,
    gameInstanceClass: msg.gameInstanceClass,
    sceneLibrary: record(sceneLibrary),
    ...(msg.sceneNavmeshBytes ? { sceneNavmeshBytes: msg.sceneNavmeshBytes } : {}),
    ...(msg.sceneComponentChunks ? { sceneComponentChunks: msg.sceneComponentChunks } : {}),
    sceneGuidByKey: record(sceneGuidByKey),
    sceneLayerLibrary: record(sceneLayerLibrary),
    includeDebugCommands: msg.includeDebugCommands,
    ...(msg.verifySnapshotPublishes ? { verifySnapshotPublishes: true } : {}),
    ...(msg.traceDebugDraw !== undefined ? { traceDebugDraw: msg.traceDebugDraw } : {}),
    infiniteLoopDetection: msg.infiniteLoopDetection,
    loopCount: msg.loopCount,
    ...(msg.pauseOnErrors ? { pauseOnErrors: true } : {}),
    ...(msg.breakpoints && msg.breakpoints.length > 0 ? { breakpoints: msg.breakpoints } : {}),
    ...(msg.audioAssetGuids && msg.audioAssetGuids.length > 0
      ? { audioAssetGuids: msg.audioAssetGuids }
      : {}),
    ...(msg.animClipCatalog && msg.animClipCatalog.length > 0
      ? { animClipCatalog: msg.animClipCatalog }
      : {}),
    ...(msg.deferMaterialEdits ? { deferMaterialEdits: true } : {}),
  };
}

/** Create the in-process driver the game worker uses after a `load` message. */
export function createRuntimeFromLoad(
  msg: PlayLoadControl,
  onCommand: (command: CommandMessage) => void,
  saveGameStorage?: import("@haptic/core").SaveGameStorage,
  sourceHost?: { acquireScene?: AcquireRuntimeScene },
): RuntimeDriver {
  const runtime = createInProcessRuntime({
    ...runtimeOptionsFromLoadControl(msg),
    ...(sourceHost?.acquireScene ? { acquireScene: sourceHost.acquireScene } : {}),
    onCommand,
  });
  if (msg.saveGame && saveGameStorage) runtime.configureSaveGame({ ...msg.saveGame, storage: saveGameStorage });
  return runtime;
}

const NON_ACTOR_SCRIPT_CLASS_IDS = new Set([
  "GameInstance",
  "FunctionLibrary",
  "EditorUtilityObject",
  "EditorFunctionLibrary",
  "SceneLayer",
  "Scene",
]);

/** GameInstance, FunctionLibrary, editor, Scene, Scene:{guid} and SceneLayer:{guid} classes are never spawned as Actors. */
export function shouldSpawnScriptedActor(classId: string): boolean {
  if (isSceneAssetClassId(classId) || isSceneLayerAssetClassId(classId)) return false;
  return !NON_ACTOR_SCRIPT_CLASS_IDS.has(classId);
}

/** Skip graph-only spawns whose class already exists as a scene actor. */
export function unmatchedScriptSpawns<T extends { classId: string }>(
  spawn: readonly T[],
  sceneClassIds: ReadonlySet<string>,
): T[] {
  return spawn.filter(
    (entry) =>
      shouldSpawnScriptedActor(entry.classId) &&
      !sceneClassIds.has(entry.classId),
  );
}
