import { LayerComponents } from "./layer-components";
import { recordDiagnostic } from "./runtime-error-reporting";
import { resolveWaterStyling, sceneLayerDesignResolution } from "@haptic/core";
import { createActorFromSerialized } from "@haptic/object-model";
import { ActorRealization } from "./actor-realization";
import type { RuntimeDriverOptions } from "./driver-types";
import { OwnerAdmission } from "./owner-admission";
import { setWorldGravity, type RuntimeComposition } from "./runtime-composition";
import { SceneLayerOverlay } from "./scene-layer-overlay";
import { SceneLayers } from "./scene-layers";
import { SceneRealizer } from "./scene-realizer";
import type { AcquireRuntimeScene } from "./scene-source";
import { actorChainWorldTransform, actorDisplayName } from "./actor-world-transform";
import { SceneAutoStreams } from "./scene-auto-streams";
import { SceneStreamStates } from "./scene-stream-state";
import { SceneStreams } from "./scene-streams";
import { StreamedPortals } from "./streamed-portals";
import { SessionBoundaries } from "./session-boundaries";
import { SimulationSession } from "./simulation-session";
import { SimulationWaits } from "./simulation-waits";
import { voiceOwner } from "./runtime-game-pause";

export function createAdmission(rt: RuntimeComposition): OwnerAdmission {
  return new OwnerAdmission({
    world: () => rt.world,
    stopped: () => rt.stopped,
    paused: () => rt.scriptsPaused,
    saveBoundaryActive: () => rt.boundaries.saveBoundaryActive,
    sceneLoading: () => rt.sceneRealizer.blocked || rt.bootLoading,
    streams: () => rt.streams,
    blocks: () => rt.blocks,
    layers: () => rt.layers,
    releaseAssets: (ownerGuid) => rt.assetPreloads.releaseOwner(ownerGuid),
    releaseScriptState: (owner) => rt.scriptHost.releaseObject(owner),
    activateScriptState: (owner) => rt.scriptHost.activateGlobalEvents(owner),
    constructScript: (actor) => rt.scriptHost.construct(actor),
    gameLoading: () => rt.gameLoading,
    ownerCreated: (owner) => rt.scriptHost.notePhysicsTickOwner(owner),
    prepareActorCreation: (actor) => rt.physics.forActor(actor)?.prepareForCreation(actor, rt.world),
    reportError: (error) => { rt.reportError(error); },
  });
}

/** The host's Scene loader; a Scene it gives releases its sources once no actor's load relies on them any more. */
function sceneAcquisition(rt: RuntimeComposition): AcquireRuntimeScene | undefined {
  const acquire = rt.acquireScene;
  return acquire && ((guid, options) => acquire(guid, options).then((source) => ({
    scene: source.scene, release: () => rt.assetPreloads.releaseAfterReliant(() => source.release()),
  })));
}

export function createStreams(rt: RuntimeComposition, options: Pick<RuntimeDriverOptions, "assetCatalog">): SceneStreams {
  return new SceneStreams(rt.admission, {
    world: () => rt.world,
    stopped: () => rt.stopped,
    physicsWorldKind: () => rt.physics.kind,
    sceneDocument: (key) => rt.sceneLibrary.get(key),
    mainScene: () => rt.playScene ?? rt.sceneLibrary.get(rt.world.currentScene?.assetGuid ?? rt.playSceneGuid),
    assetName: (guid) => options.assetCatalog?.find((entry) => entry.guid === guid)?.name,
    sceneGuid: (key) => rt.sceneGuidByKey.get(key) ?? key,
    acquireScene: () => sceneAcquisition(rt),
    cooperativeLoading: () => rt.cooperativeSceneLoading ?? {},
    deferModelsReady: () => rt.deferSceneModelsReady,
    scripts: () => rt.scriptHost,
    embeddedScriptHooks: () => rt.scriptRuntime.embeddedScriptHooks(),
    createActor: (serialized) => createActorFromSerialized(rt.world, serialized, rt.actors.sceneActorHooks),
    realizeActor: (actor, checkpoint) => rt.actors.realize(actor, checkpoint),
    breakParentCycles: (actors, detach) => rt.actors.breakLoadedParentCycles(actors, detach),
    publishSnapshot: () => rt.snapshots.publish(),
    heldByUser: () => rt.heldByUser,
    slot: (actor) => rt.actorSlot(actor),
    syncPhysics: () => rt.physics.main.syncFromWorld(rt.world),
    arrived: (streaming) => rt.streamedPortals.arrived(streaming),
    forgetLinks: (streamings) => rt.streamedPortals.forget(streamings),
    navigation: () => rt.navigation,
    removeActor: (actor) => rt.actors.remove(actor),
    cancelInvalidTweens: () => rt.tweens.cancelInvalid(),
    releaseAssets: (ownerGuid) => rt.assetPreloads.releaseOwner(ownerGuid),
    markUnsupportedInstance: (sceneGuid) => rt.simulation.markUnsupportedInstance("stream", sceneGuid),
    gameLoading: () => rt.gameLoading,
    states: () => rt.streamStates,
    loadClasses: (guids, ownerId) => loadClasses(rt, guids, ownerId),
    stateRestored: (owner) => { rt.scriptHost.invokeEvent(owner.classId, "onStateRestored", owner); },
    blocks: () => rt.blocks,
    emit: (command) => rt.emit(command),
  });
}

/** Loads Classes that a restore makes actors of, for `ownerId`; answers why one could not load. */
async function loadClasses(rt: RuntimeComposition, guids: readonly string[], ownerId: string): Promise<ReadonlyMap<string, string>> {
  const errors = new Map<string, string>();
  if (!rt.demandAssetCatalog) return errors;
  await Promise.all(guids.map(async (guid) => {
    const result = await rt.assetPreloads.acquire([guid], ownerId, { priority: "High" });
    if (!result.success) errors.set(guid, result.errorMessage ?? "the host gave no reason.");
  }));
  return errors;
}

function reportRestoreWarning(rt: RuntimeComposition, code: string, message: string): void {
  const assetGuid = rt.world.currentScene?.assetGuid ?? rt.playSceneGuid;
  const frameId = rt.frameId;
  recordDiagnostic(rt, { code, message, severity: "warning", assetGuid, frameId, tickIndex: rt.world.clock.tickIndex });
  rt.emit({ type: "diagnostic", code, message, assetGuid, frameId, severity: "warning" });
}

/** Persistent State of streamed Scenes. */
export function createStreamStates(rt: RuntimeComposition): SceneStreamStates {
  return new SceneStreamStates({
    world: () => rt.world,
    classAssetGuid: (classId) => rt.scriptHost.scriptsFor(classId)[0]?.assetGuid ?? rt.scriptRuntime.classAssetGuids.get(classId),
    classComponents: (classId) => rt.scriptHost.scriptsFor(classId).find((script) => script.components !== undefined)?.components ?? [],
    classFlags: (classId) => rt.actors.classDefaultsOf(classId),
    isEngineSpawned: (actor) => rt.actors.isEngineSpawned(actor),
    resolveClass: (classId, assetGuid) => rt.boundaries.resolveClass(classId, assetGuid),
    createSpawned: (classId, guid) => {
      const actor = rt.actors.prepareScripted({ classId, restores: { guid } });
      const asset = actor && rt.demandAssetCatalog ? rt.scriptRuntime.classAssetGuids.get(classId) : undefined;
      if (actor && asset) void rt.assetPreloads.acquire([asset], actor.guid, { priority: "High" });
      return actor;
    },
    synchronize: (actors, changed, placed, reparented) => rt.boundaries.synchronizeRestored(actors, changed, placed, reparented),
    removeActor: (actor) => rt.actors.remove(actor),
    copyTruePose: (actor, out) => rt.physicsInterpolation.copyTruePose(actor, out),
    savedValueSchemas: () => rt.dataCatalog.savedValueSchemas(),
    reportWarning: (code, message) => reportRestoreWarning(rt, code, message),
  });
}

export function createAutoStreams(rt: RuntimeComposition): SceneAutoStreams {
  return new SceneAutoStreams({
    world: () => rt.world,
    stopped: () => rt.stopped,
    streams: () => rt.streams,
    playerActors: () => {
      const camera = rt.camera.cameraActor(), root = camera && rt.portalTravel.rootOf(camera);
      return camera ? (root === camera ? [camera] : [camera, root!]) : [];
    },
    worldPosition: (actor) => actorChainWorldTransform(actor, (guid) => rt.world.findActor(guid))?.position ?? null,
    portals: (fresh) => rt.portalTravel.placedPortals(fresh),
    viewPoint: () => {
      // A 2D Scene is seen through its Layer Camera until a camera actor is possessed.
      const camera = rt.physics.kind === "2d" ? rt.world.currentScene?.camera.state : undefined;
      return camera ? { x: camera.x, y: camera.y, z: 0 } : null;
    },
    flat: () => rt.physics.kind === "2d",
    hold: (operation) => rt.blocks.hold(operation),
    reportError: (error) => { rt.reportError(error); },
  });
}

export function createStreamedPortals(rt: RuntimeComposition): StreamedPortals {
  return new StreamedPortals({
    world: () => rt.world,
    streams: () => rt.streams,
    bounds: () => rt.autoStreams.bounds(),
    warn: (component) => rt.emit({ type: "log", severity: "warning", category: "Portal", frameId: rt.frameId,
      message: `The Portal "${component.owner ? actorDisplayName(component.owner) : ""}" is linked to a Portal that its streamed Scene no longer has, so it stays closed.` }),
  });
}

export function createSceneRealizer(rt: RuntimeComposition): SceneRealizer {
  return new SceneRealizer(rt.admission, {
    world: () => rt.world,
    stopped: () => rt.stopped,
    frameId: () => rt.frameId,
    playScene: () => rt.playScene,
    playSceneGuid: () => rt.playSceneGuid,
    enterScene: (scene, guid) => {
      rt.playScene = scene;
      rt.scalability.setScene(scene.settings);
      rt.physics.setWaterStyling(resolveWaterStyling(rt.scalability.requested.render.water));
      rt.playSceneGuid = guid;
      rt.camera.resetPossession();
    },
    sceneLibrary: () => rt.sceneLibrary,
    sceneGuid: (key) => rt.sceneGuidByKey.get(key) ?? key,
    knowsScene: (key) => rt.sceneGuidByKey.has(key),
    acquireScene: () => sceneAcquisition(rt),
    cooperativeLoading: () => rt.cooperativeSceneLoading,
    bootLoading: () => rt.bootLoading,
    deferModelsReady: () => rt.deferSceneModelsReady,
    deferLoadingPaint: () => rt.deferSceneLoadingPaint,
    loadingDeadline: (expire) => rt.loadingDeadlines.start(expire),
    physics: () => rt.physics,
    navigation: () => rt.navigation,
    layers: () => rt.layers,
    scripts: () => rt.scriptHost,
    embeddedScriptHooks: () => rt.scriptRuntime.embeddedScriptHooks(),
    startWorld: () => {
      rt.tilemapAnimationTimeMs = 0;
      if (rt.hasAnimatedTiles) rt.emit({ type: "tilemapAnimationTime", elapsedMs: 0, frameId: 0 });
      rt.loopGuard.reset();
      rt.world.start();
    },
    setWorldGravity: (gravity) => setWorldGravity(rt, gravity),
    recordSimulationStart: (start) => rt.simulation.recordStart(start),
    markSceneTransition: () => rt.simulation.markSceneTransition(),
    createActor: (serialized) => createActorFromSerialized(rt.world, serialized, rt.actors.sceneActorHooks),
    realizeActor: (actor, checkpoint) => rt.actors.realize(actor, checkpoint),
    breakParentCycles: (actors) => rt.actors.breakLoadedParentCycles(actors),
    possessStartCamera: () => rt.camera.possessStartCamera(),
    announcePortals: () => rt.portalTravel.announce(),
    loadNearScenes: (active) => rt.autoStreams.loadForStart(active),
    publishSnapshot: () => rt.snapshots.publish(),
    heldByUser: () => rt.heldByUser,
    removeActor: (actor) => rt.actors.remove(actor),
    removeSceneLayer: (layerGuid) => rt.removeSceneLayer(layerGuid),
    releaseAssets: (ownerGuid) => rt.assetPreloads.releaseOwner(ownerGuid),
    resetForSceneLoad: () => {
      rt.subsystems.resetForSceneLoad();
      rt.boundaries.resetForSceneLoad();
      // The last Scene's pause ends with it, before the next one's Begin Play, which may pause the game again. The time dilation stays.
      rt.gamePaused = false;
      // A sound ends with its owner. Those of the Game Instance, a Game Subsystem and a Scene Layer that stays play on.
      const { world, objectLifetime: { collector } } = rt;
      for (const voiceId of rt.voices.leaveScene((guid) => voiceOwner(world, guid) !== null, (guid) => collector.find(guid))) rt.emit({ type: "stopSound", voiceId });
      // The departing Scene's post-process passes went with it.
      rt.scriptHost.releaseRetiredPostProcessPreloads();
    },
    duringSceneTeardown: (teardown) => rt.scriptRuntime.duringSceneTeardown(teardown),
    retireStreams: () => { rt.streams.retireAll(); rt.streamStates.clear(); },
    emitSceneDebug: () => {
      rt.navigation.emitDebug(true);
      rt.behaviourTrees.emitSnapshot(true);
    },
    reportError: (error) => { rt.reportError(error); },
    emit: (command) => rt.emit(command),
  });
}

export function createBoundaries(rt: RuntimeComposition, options: Pick<RuntimeDriverOptions, "assetCatalog">): SessionBoundaries {
  // A session without a catalog holds whatever its Classes name.
  const packaged = options.assetCatalog?.length ? new Set(options.assetCatalog.map((entry) => entry.guid)) : null;
  return new SessionBoundaries(rt.admission, {
    world: () => rt.world,
    sessionGeneration: () => rt.sessionGeneration,
    stopped: () => rt.stopped,
    playScene: () => rt.playScene,
    playSceneGuid: () => rt.playSceneGuid,
    sceneLibrary: () => rt.sceneLibrary,
    classAssetGuids: () => rt.scriptRuntime.classAssetGuids,
    hasClassAsset: (guid) => !packaged || packaged.has(guid),
    hasScene: (guid) => rt.sceneLibrary.has(guid) || (rt.acquireScene !== undefined && (!packaged || packaged.has(guid))),
    acquireScene: (guid, consumer) => sceneAcquisition(rt)?.(guid, { consumer, signal: new AbortController().signal }) ?? null,
    loadClasses: (guids, ownerId) => loadClasses(rt, guids, ownerId),
    holdClass: (actor) => {
      const guid = rt.demandAssetCatalog ? rt.scriptRuntime.classAssetGuids.get(actor.classId) : undefined;
      if (guid) void rt.assetPreloads.acquire([guid], actor.guid, { priority: "High" });
    },
    releaseClasses: (ownerId) => rt.assetPreloads.releaseOwner(ownerId),
    gameLoading: () => rt.gameLoading,
    savedValueSchemas: () => rt.dataCatalog.savedValueSchemas(),
    scripts: () => rt.scriptHost,
    streams: () => rt.streams,
    blocks: () => rt.blocks,
    blockingLoadsSettled: () => rt.waits.blockingLoadsSettled(),
    sceneRealizer: () => rt.sceneRealizer,
    physics: () => rt.physics,
    movement: () => rt.movement,
    navigation: () => rt.navigation,
    layerComponents: () => rt.layerComponents,
    releaseBone: (actor) => {
      const slotId = rt.actorSlot(actor);
      if (slotId !== undefined) rt.emit({ type: "attachToBone", slotId, targetSlotId: null, boneName: "" });
    },
    refreshComponent: (component, propertyName) => rt.propertyWrites.refreshComponent(component, propertyName),
    physicsInterpolation: () => rt.physicsInterpolation,
    actorHooks: () => rt.actors.sceneActorHooks,
    canSpawnActorClass: (classId) => rt.scriptRuntime.canSpawnActorClass(classId),
    realizeActor: (actor) => rt.actors.realize(actor),
    removeActor: (actor) => rt.actors.remove(actor),
    publishSnapshot: () => rt.snapshots.publish(),
    takeDeferredOverlayLayout: () => rt.overlay.takeDeferredLayout(),
    pauseReasons: () => rt.pauseReasons,
    setPauseReason: (reason, paused) => rt.setPauseReason(reason, paused),
    stepPausedTick: () => {
      rt.resume();
      // A throwing tick still returns to pause; Step never leaves the game running.
      try { rt.tick(); } finally { rt.pause(); }
    },
    resetInputState: () => rt.resetInputState(),
    commandRevision: () => rt.commandRevision,
    reportError: (error) => { rt.reportError(error); },
    reportWarning: (code, message) => reportRestoreWarning(rt, code, message),

  });
}

export function createActorRealization(rt: RuntimeComposition): ActorRealization {
  return new ActorRealization(rt.admission, {
    world: () => rt.world,
    stopped: () => rt.stopped,
    scripts: () => rt.scriptHost,
    scriptRuntime: () => rt.scriptRuntime,
    streams: () => rt.streams,
    sceneRealizer: () => rt.sceneRealizer,
    boundaries: () => rt.boundaries,
    physicsKind: () => rt.physics.kind,
    viewportMode: () => rt.playScene?.viewportMode,
    snapshotSerial: () => rt.snapshots.serial,
    soundPlaceLeft: (actor) => rt.attachedSounds.placeLeft(actor),
    renderSlots: () => rt.renderSlots,
    renderEmitter: () => rt.renderEmitter,
    audioParticles: () => rt.audioParticles,
    overlay: () => rt.overlay,
    movement: () => rt.movement,
    dynamicMeshes: () => rt.dynamicMeshes,
    textAppear: () => rt.textAppear,
    subsystems: () => rt.subsystems,
    layerComponents: () => rt.layerComponents,
    cancelInvalidTweens: () => rt.tweens.cancelInvalid(),
    // Every actor is realized once, however it was created (Scene load, stream, spawn, Save Game restore): its terrain
    // decodes from the chunks of the Scene it belongs to, a streamed instance's own Scene before the played one.
    hydrateComponentChunks: (actor) => rt.hydrateActorComponentChunks(actor, rt.streams.sceneFor(actor)?.assetGuid ?? (rt.playSceneGuid || null)),
    reportLog: (message, severity, category) => rt.reportLog(message, severity, category),
    emit: (command) => rt.emit(command),
  });
}

export function createWaits(rt: RuntimeComposition): SimulationWaits {
  return new SimulationWaits({
    stopped: () => rt.stopped,
    paused: () => rt.paused,
    pauseChangePending: () => [...rt.pendingPauseChanges.values()].some(Boolean),
    streams: () => rt.streams,
    blocks: () => rt.blocks,
    boundaries: () => rt.boundaries,
    nextTask: () => rt.nextTask(),
  });
}

export function createSimulation(rt: RuntimeComposition, options: RuntimeDriverOptions): SimulationSession {
  return new SimulationSession({
    baseline: options.sessionMode === "simulate" ? options.playScene ?? null : null,
    assetGuids: options.simulationAssetGuids ?? [...Object.keys(options.materialParameterCatalog ?? {}), ...(options.materialTextureAssetGuids ?? []), ...(options.materialCubeTextureAssetGuids ?? []), ...(options.audioAssetGuids ?? [])],
    dataAssets: options.sessionMode === "simulate" ? options.dataAssets : undefined,
  }, {
    world: () => rt.world,
    sessionGeneration: () => rt.sessionGeneration,
    sessionMode: () => rt.sessionMode,
    stopped: () => rt.stopped,
    playSceneGuid: () => rt.playSceneGuid,
    bootLoading: () => rt.bootLoading,
    commandRevision: () => rt.commandRevision,
    boundaries: () => rt.boundaries,
    sceneRealizer: () => rt.sceneRealizer,
    streams: () => rt.streams,
    blocks: () => rt.blocks,
    layers: () => rt.layers,
    materialEditGate: () => rt.inspector.materialEditGate,
    materialParameters: () => rt.materialParameters,
    physics: () => rt.physics,
    scripts: () => rt.scriptHost,
    setPauseReason: (reason, paused) => rt.setPauseReason(reason, paused),
    resetInputState: () => rt.resetInputState(),
    flushInspectorRequests: () => rt.inspector.flushQueued(),
    emit: (command) => rt.emit(command),
  });
}

export function createOverlay(rt: RuntimeComposition, options: RuntimeDriverOptions): SceneLayerOverlay {
  const overlay = new SceneLayerOverlay({
    world: rt.world,
    focusNavigation: options.focusNavigation,
    layersTakeInput: () => rt.inputMode.layersTakeInput(),
    layerHidden: (layer) => rt.sceneRealizer.hidden && layer.ownerSceneGuid !== null && layer.ownerSceneGuid === rt.playSceneGuid,
    admission: rt.admission,
    uiControls: rt.uiControls,
    render: rt.renderEmitter,
    audioParticles: rt.audioParticles,
    texturePixelSizes: options.texturePixelSizes ?? {},
    text2dLayoutFonts: options.text2dLayoutFonts,
    text2dLayoutFontsPending: options.text2dLayoutFontsPending,
    textReveals: () => rt.textAppear,
    designResolution: sceneLayerDesignResolution(options.renderSettings),
    materialParameters: () => rt.materialParameters,
  }, {
    stopped: () => rt.stopped,
    saveBoundaryActive: () => rt.boundaries.saveBoundaryActive,
    removing: (actor) => rt.actors.removing(actor),
    pixelsPerUnit: () => rt.physics.pixelsPerUnit,
    scripts: () => rt.scriptHost,
    slot: (actor) => rt.actorSlot(actor),
    guidSlot: (guid) => rt.guidSlot(guid),
    actorHooks: (classId) => rt.actors.sceneActorHooks(classId),
    prepareActor: (actor) => {
      rt.scriptHost.bindInterfaceHandlers(actor);
      rt.actors.applyDefaults(actor);
      rt.actors.assignSlot(actor);
    },
    breakParentCycles: (actors) => rt.actors.breakLoadedParentCycles(actors),
    realizeActor: (actor) => rt.actors.realize(actor),
    removeActor: (actor) => rt.actors.remove(actor),
    publishSnapshot: () => rt.snapshots.publish(),
    syncOverlayPhysics: () => rt.physics.syncLayers(),
    actorMoving: (actor, to) => rt.physicsInterpolation.shift(actor, to.position),
    actorsMoved: (actors) => rt.physics.followLayout(actors),
    emit: (command) => rt.emit(command),
  });
  rt.renderSlots.addObserver({
    onSlotAllocated: (_slotId, actor) => { if (actor.sceneLayerId !== null) overlay.noteSlot(actor); },
    onSlotReleased: () => {},
  });
  return overlay;
}

export function createLayerComponents(rt: RuntimeComposition): LayerComponents {
  return new LayerComponents({
    world: () => rt.world,
    stopped: () => rt.stopped,
    layers: () => rt.layers,
    slot: (actor) => rt.actorSlot(actor),
    playSceneGuid: () => rt.playSceneGuid || null,
    frameId: () => rt.frameId,
    emit: (command) => rt.emit(command),
  });
}

export function createLayers(rt: RuntimeComposition, options: RuntimeDriverOptions): SceneLayers {
  return new SceneLayers(rt.admission, rt.overlay, {
    world: () => rt.world,
    projectPostProcessStack: () => options.sceneLayerPostProcessStack ?? [],
    stopped: () => rt.stopped,
    frameId: () => rt.frameId,
    bootLoading: () => rt.bootLoading,
    textFontsPending: () => rt.overlay.textFontsPending,
    cooperativeLoading: () => rt.cooperativeSceneLoading,
    deferModelsReady: () => rt.deferSceneModelsReady,
    deferLoadingPaint: () => rt.deferSceneLoadingPaint,
    loadingDeadline: (expire) => rt.loadingDeadlines.start(expire),
    document: (assetGuid) => rt.sceneLayerLibrary.get(assetGuid),
    embeddedScriptHooks: () => rt.scriptRuntime.embeddedScriptHooks(),
    demandAssets: () => rt.demandAssetCatalog,
    assetPreloads: () => rt.assetPreloads,
    continueSimulation: (owner) => rt.waits.continueSimulation(owner),
    addLayerPhysics: (layerGuid, assetGuid, settings, actors) => rt.physics.addLayer(layerGuid, assetGuid, settings, actors),
    removeLayerPhysics: (layerGuid) => rt.physics.removeLayer(layerGuid),
    markUnsupportedInstance: (layerGuid) => rt.simulation.markUnsupportedInstance("layer", layerGuid),
    createActor: (serialized, layerGuid) => createActorFromSerialized(rt.world, serialized, rt.actors.sceneActorHooks, layerGuid),
    publishSnapshot: () => rt.snapshots.publish(),
    syncOverlayPhysics: () => rt.physics.syncLayers(),
    tryCompleteSceneLoad: () => rt.sceneRealizer.tryCompleteSceneLoad(),
    removeActor: (actor) => rt.actors.remove(actor),
    cancelInvalidTweens: () => rt.tweens.cancelInvalid(),
    reportError: (error) => { rt.reportError(error); },
    emit: (command) => rt.emit(command),
  });
}
