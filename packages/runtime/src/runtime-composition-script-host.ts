import { componentVariableDefault } from "./component-authoring";
import { timelineClipControl, timelineProxyControl } from "./timeline-runtime";
import type { CommandMessage } from "@haptic/bridge";
import { createDefaultSceneSettings, DEFAULT_GAME_ENVIRONMENT, resolvePixelsPerUnit } from "@haptic/core";
import { ActorComponent, type Actor, type ClassRegistry, type EngineObject } from "@haptic/object-model";
import { RuntimeAssetCatalog, unpackagedAssetQueryMessage } from "./asset-catalog";
import { createAudioHostBindings } from "./audio-particle-emitter";
import type { RuntimeDriverOptions } from "./driver-types";
import { setWorldGravity, type RuntimeComposition } from "./runtime-composition";
import { createParticleParameterBindings } from "./particle-parameter-bindings";
import { recordDiagnostic } from "./runtime-error-reporting";
import { createActorHostBindings } from "./runtime-host-actors";
import { createAssetHostBindings } from "./runtime-host-assets";
import { createComponentHostBindings } from "./runtime-host-components";
import { createNavigationHostBindings } from "./runtime-host-navigation";
import { createOutputHostBindings } from "./runtime-host-output";
import { createPhysicsHostBindings } from "./runtime-host-physics";
import { debugActorName, warnActor } from "./runtime-composition-systems";
import { createCameraShakeHostBindings } from "./runtime-camera-shakes";
import {
  createIlluminationHostBindings,
  createMaterialHostBindings,
  createRenderTargetHostBindings,
  createScalabilityHostBindings,
} from "./runtime-host-render";
import { createTimingHostBindings } from "./runtime-host-timing";
import { flushPainters, flushTextAppear, syncMouseLock, timelineOwners } from "./runtime-tick-phases";
import { createSceneLayerOverlayHostBindings } from "./scene-layer-overlay";
import { createSceneLayerHostBindings } from "./scene-layers";
import { createCameraHostBindings } from "./runtime-host-camera";
import { createScenePostProcessHostBindings } from "./scene-post-process";
import { createSceneStreamHostBindings } from "./scene-streams";
import { ScriptHost } from "./script-host";
import { RuntimeContinuationCancelled } from "./simulation-waits";
import { ticksWhilePaused } from "./runtime-game-pause";
import { componentAssetGuid } from "./physics-preparation";
import { componentTilemap, writeTilemapCell } from "./runtime-tilemap-cells";

export function createScriptHost(rt: RuntimeComposition, options: RuntimeDriverOptions, registry: ClassRegistry): ScriptHost {
  const projectName = options.project?.name ?? "";
  const projectVersion = options.project?.version ?? "";
  const buildNumber = options.project?.buildNumber ?? 1;
  const noticesUrl = options.thirdPartyNoticesUrl;
  let notices: Promise<string> | null = null;
  const getThirdPartyNotices = noticesUrl
    ? (): Promise<string> => {
        // One read per session; a failed read is retried on the next call.
        notices ??= fetch(noticesUrl).then(async (response) => {
          if (!response.ok) throw new Error(`Third-party notices could not be read (HTTP ${response.status}).`);
          return response.text();
        });
        return notices.catch((error: unknown) => {
          notices = null;
          throw error;
        });
      }
    : undefined;
  const emit = (command: CommandMessage): void => rt.emit(command);
  const frameId = (): number => rt.frameId;
  const slot = (actor: Actor): number | undefined => rt.actorSlot(actor);
  const canRun = (owner: EngineObject): boolean => rt.admission.canRun(owner);
  const continueSimulation = (owner: EngineObject | null): Promise<void> | undefined => rt.waits.continueSimulation(owner);
  const runOnceSpawned = (object: EngineObject, call: () => void): boolean => rt.admission.runOnceSpawned(object, call);
  // Editor Play sends the unpackaged assets (perhaps none); exported games send nothing and never warn.
  const warnedFolders = new Set<string>();
  const assetCatalog = new RuntimeAssetCatalog(options.assetCatalog, options.unpackagedAssetCatalog ? {
    unpackaged: options.unpackagedAssetCatalog,
    onQueryMiss: (folder, reason) => {
      if (warnedFolders.has(folder)) return;
      warnedFolders.add(folder);
      rt.reportLog(unpackagedAssetQueryMessage(folder, reason), "warning", "Assets");
    },
  } : {});
  const audio = createAudioHostBindings({ frameId, scriptVoiceId: () => rt.voices.scriptVoiceId(), emit, voices: rt.voices, attachedSounds: rt.attachedSounds,
    heldByGamePause: (voiceId) => rt.gamePauseVoices.holds(voiceId) });
  return new ScriptHost({
    data: rt.dataCatalog,
    curves: rt.curveCatalog,
    colorPalettes: options.colorPalettes ?? [],
    getAssetCatalog: () => assetCatalog,
    seed: options.seed,
    canRunOwner: (owner) => rt.admission.canRun(owner),
    loadingActors: () => rt.admission.loadingActors(),
    runOnceSpawned,
    inputBindings: rt.resolver.bindings,
    // The input mode decides which side of the game reads the device: the other reads idle input.
    getInputState: (input, owner) => rt.inputMode.inputState(owner, input),
    deviceInput: rt.inputMode,
    // Input events reach an object only when it ticks: while the game is paused, only what ticks on pause.
    receivesInput: (owner) => rt.inputMode.receives(owner) && (!rt.world.gamePaused || ticksWhilePaused(rt.world, owner)),
    input: rt.worldInput,
    interfaceRegistry: rt.world.interfaceRegistry,
    classRegistry: registry,
    checkInfiniteLoop: () => rt.loopGuard.check(),
    loopGuard: rt.loopGuard.state,
    traceDebugDraw: options.traceDebugDraw,
    cameraViewHalfHeight: (orthographicSize) => rt.camera.designHalfHeight(orthographicSize),
    ...createOutputHostBindings({
      frameId,
      tickIndex: () => rt.world.clock.tickIndex,
      anchors: rt.anchors,
      recordDiagnostic: (diagnostic) => recordDiagnostic(rt, diagnostic),
      recordPrint: (print) => rt.ticks.recordPrint(print),
      emit,
      stopped: () => rt.stopped,
    }),
    createObject: (classId, values) => rt.createScriptedObject(classId, values),
    collectGarbage: () => rt.objectLifetime.request(),
    notePoseJump: (actor) => {
      rt.snapshots.notePoseJump(actor);
      rt.portalTravel.placed(actor);
    },
    tilemapCells: {
      read: (component) => {
        const map = componentTilemap(component, componentAssetGuid(component), rt.physics.installedTilemaps);
        if (!map) return null;
        // A Scene Layer's world draws one design pixel per unit, as its tiles and colliders do.
        const unit = component.owner?.sceneLayerId ? 1 : resolvePixelsPerUnit(rt.physics.pixelsPerUnit);
        return { map, tileWidth: map.tileWidth / unit, tileHeight: map.tileHeight / unit, tilesets: rt.physics.installedTilesets };
      },
      write: (component, layerId, x, y, gid) => {
        const owner = component.owner;
        const assetGuid = componentAssetGuid(component);
        const base = componentTilemap(component, assetGuid, rt.physics.installedTilemaps);
        if (!owner || !assetGuid || !base) return;
        if (!writeTilemapCell(component, assetGuid, base, layerId, { x, y, gid })) return;
        const first = rt.renderEmitter.queueTilemapCell(component, assetGuid, { layerId, x, y, gid });
        // Outside a tick (after a latent node) the cells go once the script that writes them returns.
        if (first && !rt.ticks.processing) queueMicrotask(() => { if (!rt.stopped) rt.renderEmitter.flushTilemapCells(); });
        // The next physics step rebuilds its collision once, however many cells were written.
        rt.physics.forActor(owner)?.markActorsDirty([owner]);
        rt.navigation.groundChanged(owner);
      },
    },
    physicsWorldKindOf: (actor) => (actor.sceneLayerId ? "2d" : rt.physics.kind),
    ...createActorHostBindings({
      world: () => rt.world,
      stopped: () => rt.stopped,
      scripts: () => rt.scriptHost,
      audioParticles: rt.audioParticles,
      tweens: rt.tweens,
      classAssetGuids: rt.scriptRuntime.classAssetGuids,
      demandAssetCatalog: rt.demandAssetCatalog,
      assetPreloads: rt.assetPreloads,
      blocks: rt.blocks,
      spawn: (spawn) => rt.spawnScriptedActor(spawn),
      prepareSpawn: (spawn) => rt.prepareScriptedActor(spawn),
      finishSpawn: (actor) => rt.finishScriptedActor(actor),
      continueSimulation,
      slot,
      emit,
      componentAdded: (owner, component) => rt.propertyWrites.componentAdded(owner, component),
      componentRemoved: (owner, component) => {
        rt.textAppear.remove(component);
        rt.propertyWrites.componentRemoved(owner);
      },
    }),
    ...createAssetHostBindings({
      world: () => rt.world,
      demandAssetCatalog: rt.demandAssetCatalog,
      classAssetGuids: rt.scriptRuntime.classAssetGuids,
      assetPreloads: rt.assetPreloads,
      blocks: rt.blocks,
      continueSimulation,
    }),
    ...createTimingHostBindings({
      tweens: rt.tweens,
      delays: rt.delays,
      timers: rt.timers,
      stopped: () => rt.stopped,
      continueSimulation,
    }),
    ...createPhysicsHostBindings({
      world: () => rt.world,
      physics: () => rt.physics.main,
      layerPhysics: (layerGuid) => { rt.overlay.settlePoses(); return rt.physics.layer(layerGuid); },
      physicsFor: (actor) => { if (actor.sceneLayerId !== null) rt.overlay.settlePoses(); return rt.physics.forActor(actor); },
      placedIn: (actor) => rt.physics.forActor(actor),
      ragdolls: rt.ragdolls,
      movement: rt.movement,
      navigation: () => rt.navigation,
      waterTime: () => rt.waterClock.time,
      actorName: debugActorName,
      warnActor: (actor, code, message) => warnActor(rt, actor, code, message),
      projectCursorToScene: (channel, options, sceneLayerId) => sceneLayerId
        ? rt.camera.projectCursorToSceneLayer(sceneLayerId, channel)
        : rt.camera.projectCursorToScene(channel, options),
      projectTouchToScene: (finger, channel, options, sceneLayerId) => sceneLayerId
        ? rt.camera.projectTouchToSceneLayer(sceneLayerId, finger, channel)
        : rt.camera.projectTouchToScene(finger, channel, options),
    }),
    ...createScalabilityHostBindings({
      getScalability: () => rt.getScalability(),
      requestScalability: (request) => rt.requestScalability(request),
    }),
    ...createMaterialHostBindings({
      canRun,
      materialParameters: rt.materialParameters,
      setMaterialParameter: (material, name, parameter) => rt.propertyWrites.setMaterialParameter(material, name, parameter),
    }),
    ...createIlluminationHostBindings({
      slot,
      emitMeshAssignment: (actor, slotId) => rt.renderEmitter.emitMeshAssignment(actor, slotId),
      possessCamera: (target, blend) => rt.camera.possess(target, blend),
    }),
    ...createRenderTargetHostBindings({
      renderTargets: rt.sourceRenderTargets,
      renderTargetTextures: rt.sourceRenderTargetTextures,
      canRun,
      emit,
    }),
    ...createComponentHostBindings({
      painters: rt.painters,
      uiControls: rt.uiControls,
      dynamicMeshes: rt.dynamicMeshes,
      movement: rt.movement,
      textAppear: rt.textAppear,
      processingTick: () => rt.ticks.processing,
      flushPainters: () => flushPainters(rt),
      flushTextAppear: () => flushTextAppear(rt),
      refreshComponent: (component, propertyName) => rt.propertyWrites.refreshComponent(component, propertyName),
    }),
    noteRenderTransform: (object) => rt.overlay.noteRenderTransform(object),
    timelineClip: (owner, clipId) => rt.timelines.clip(owner, clipId),
    timelineClipControl: (clip, action, args) => timelineClipControl(rt.timelines, clip, action, args),
    timeline: (asset) => rt.timelines.timeline(asset),
    timelineClips: (timeline, only) => rt.timelines.timelineClips(timeline, timelineOwners(rt), only),
    createTimelineClip: (timeline, assetGuid, inputs, creator) => rt.timelines.createInstance(timeline, assetGuid, inputs, creator),
    timelineProxy: (instance, action, proxyId, args) => timelineProxyControl(rt.timelines, instance, action, proxyId, args),
    timelineProxyGet: (instance, proxyId) => rt.timelines.bound(instance, proxyId),
    ...audio,
    setParticlePlaying: (actorGuid, playing, componentId, restart) => {
      if (!rt.particleEffects.playWhileLoading(actorGuid, componentId, playing)) audio.setParticlePlaying?.(actorGuid, playing, componentId, restart);
    },
    ...createCameraShakeHostBindings({
      shakes: rt.cameraShakes,
      catalog: rt.cameraShakeCatalog,
      curves: rt.curveCatalog,
      warn: (message) => rt.reportLog(message, "warning", "Camera"),
    }),
    isParticlesPlaying: (actorGuid, componentId) => rt.particles.isPlaying(actorGuid, componentId),
    spawnParticleEffect: (request, owner) => rt.particleEffects.spawn(request, owner),
    spawnDecal: (decal) => emit({ type: "spawnDecal", decal }),
    ...createParticleParameterBindings({
      particles: rt.particles,
      findActor: (actorGuid) => rt.world.findActor(actorGuid),
      emit,
      warn: (message) => rt.reportLog(message, "warning", "Particles"),
    }),
    setGlobalParameter: (collection, name, value, types) => rt.globalParameters.set(collection, name, value, types) !== null,
    getGlobalParameter: (collection, name, types) => rt.globalParameters.get(collection, name, types),
    ...createNavigationHostBindings({ navigation: () => rt.navigation, runOnceSpawned }),
    // A move's end resumes its On Finished in the tick it is reported, through the session boundary.
    waitMoveTo: (handle, owner) => {
      const ended = rt.navigation.waitMove(handle, (owner instanceof ActorComponent ? owner.owner : owner)?.guid);
      if (typeof ended === "string") return ended;
      return ended.then((result) => {
        const pending = continueSimulation(owner ?? null);
        return pending ? pending.then(() => result) : result;
      });
    },
    ...createSceneStreamHostBindings({ streams: rt.streams, autoStreams: rt.autoStreams, world: () => rt.world }),
    animGraphs: rt.animGraphs,
    behaviourTrees: rt.behaviourTrees,
    // A slot play's wait resumes in the tick its play blends out or ends, through the session boundary.
    waitSlotAnimation: (handle, phase, owner) => {
      const reached = rt.animGraphs.waitSlot(handle, phase, owner ?? null);
      const resume = (value: boolean): boolean | PromiseLike<boolean> => {
        const pending = continueSimulation(owner ?? null);
        return pending ? pending.then(() => value) : value;
      };
      return typeof reached === "boolean" ? reached : reached.then(resume);
    },
    registerSaveActor: (actor, persistentId) => rt.registerSaveActor(actor, persistentId),
    savedValueSchemas: () => rt.dataCatalog.savedValueSchemas(),
    getSaveActorId: (actor) => rt.boundaries.saveActorId(actor),
    resolveSaveActor: (id) => rt.boundaries.findSaveActor(id) ?? rt.world.findActor(id),
    getSubsystem: (classId) => rt.scriptRuntime.findSubsystem(classId),
    getGameInstance: () => rt.world.gameInstance,
    getSceneLoadingProgress: () => {
      const value = rt.sceneRealizer.loadingProgress;
      if (!Number.isFinite(value)) return 0;
      return Math.min(1, Math.max(0, value));
    },
    waitForSimulation: (owner) => rt.waits.continueSimulation(owner) ?? Promise.resolve(),
    getProjectName: () => projectName,
    getProjectVersion: () => projectVersion,
    getBuildNumber: () => buildNumber,
    // The clock starts with the fixed step, which no frame has run yet.
    getDeltaSeconds: () => rt.world.clock.tickIndex > 0 || rt.ticks.processing ? rt.world.clock.dt : 0,
    frameRunning: () => rt.ticks.processing,
    getFrameCount: frameId,
    getTimeDilation: () => rt.timeDilation,
    setTimeDilation: (rate) => rt.setTimeDilation(rate),
    getGameTimeSeconds: () => rt.gameTimeSeconds,
    getRealTimeSeconds: () => rt.realTimeSeconds,
    getFramesPerSecond: () => rt.frameRate.framesPerSecond(),
    setGamePaused: (paused) => rt.setGamePaused(paused),
    isGamePaused: () => rt.gamePaused,
    isLoading: () => rt.gameLoading.active,
    setInputMode: (mode) => rt.inputMode.request(mode),
    getInputMode: () => rt.inputMode.label(),
    setMouseLock: (enabled) => {
      rt.mouseLockChoice = enabled;
      syncMouseLock(rt, enabled);
    },
    isMouseLocked: () => rt.resolvedInput.mouseLocked,
    // As the `quit` console command, but after the current step returns, so no script runs on a stopped session.
    quitGame: () => queueMicrotask(() => {
      if (rt.stopped) return;
      rt.stop();
      rt.emit({ type: "sessionEnded" });
    }),
    environment: options.environment ?? DEFAULT_GAME_ENVIRONMENT,
    ...(options.extensionLibraries?.length ? { extensionLibraries: options.extensionLibraries } : {}),
    getViewportSize: () => rt.overlay.reportedCanvasSize(),
    insideFrustum: (component) => rt.insideFrustum.read(component),
    componentVariableDefault: (component, name) => component.owner?.sceneLayerId
      ? componentVariableDefault(component.classId, name, "2d")
      : componentVariableDefault(component.classId, name, rt.physics.kind, rt.playScene?.viewportMode),
    collisionPresetOf: (component) => rt.physics.collisionPreset(component.getVariable("collisionPreset")),
    copyToClipboard: (text) => emit({ type: "copyToClipboard", text, frameId: rt.frameId }),
    openUrl: (url) => emit({ type: "openUrl", url, frameId: rt.frameId }),
    ...(getThirdPartyNotices ? { getThirdPartyNotices } : {}),
    setWorldGravity: (gravity) => {
      setWorldGravity(rt, gravity);
    },
    executeConsoleCommand: (command) => rt.console.execute(command),
    // Stop settles a command that still loads its Class or runs, as failed: a debug console shows that, while the graph
    // that waits for the command ends here, as it does after any other wait.
    executeConsoleCommandAsync: (command) => rt.console.executeAsync(command).then((result) => {
      if (rt.stopped) throw new RuntimeContinuationCancelled("sessionStopped");
      return result;
    }),
    reportError: (error) => {
      rt.reportError(error);
    },
    changeScene: (scene) => {
      rt.sceneRealizer.change(scene);
    },
    ...createSceneLayerHostBindings({ layers: rt.layers }),
    getLayerActor: (component) => rt.layerComponents.layerActor(component),
    getLayerComponentSceneLayer: (component) => rt.layerComponents.sceneLayer(component),
    requestLayerRedraw: (component) => { rt.layerComponents.requestRedraw(component); },
    projectCursorToLayerComponent: (component) => rt.camera.projectCursorToLayerComponent(component, rt.layerComponents.sceneLayer(component)),
    projectTouchToLayerComponent: (component, finger) => rt.camera.projectTouchToLayerComponent(component, rt.layerComponents.sceneLayer(component), finger),
    ...createCameraHostBindings({
      world: () => rt.world,
      layers: rt.layers,
      camera: rt.camera,
      sceneCameraBounds: () => rt.playScene?.settings.cameraBounds2D ?? createDefaultSceneSettings().cameraBounds2D,
      framePoseTimeMs: () => rt.ticks.framePoseTimeMs,
      emit,
    }),
    ...createScenePostProcessHostBindings({ world: () => rt.world, emit, frameId }),
    ...createSceneLayerOverlayHostBindings({ overlay: rt.overlay }),
  });
}
