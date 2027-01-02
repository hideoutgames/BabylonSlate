import type { TilemapPayload, TilesetPayload } from "@haptic/assets";
import { releaseChildren } from "./parent-release";
import { defaultGravity, multiplyQuats, rotatorToQuat, resolveWaterStyling, ScalabilitySession, setCustomEasingCurves } from "@haptic/core";
import type { AnimRootMotionDelta } from "@haptic/anim-graph";
import { unreadableNavMeshMessage } from "@haptic/navigation";
import { Actor, sceneActorProvenance, World, writeObservedPose, writeObservedPosition, writeObservedRotation, type ClassRegistry, type EngineObject, type WorldInputProvider } from "@haptic/object-model";
import { AnimGraphRuntime } from "./anim-graph-runtime";
import { rotateVector } from "./actor-world-transform";
import { AudioParticleEmitter } from "./audio-particle-emitter";
import { BehaviourTreeRuntime } from "./behaviour-tree-runtime";
import { CableWorldSync } from "./cable-sync";
import { particleSystemGuidOf } from "./component-assets";
import { SpringArmProbeSync } from "./spring-arm-probe";
import type { RuntimeDriverOptions } from "./driver-types";
import { DynamicRuntimeMeshSync } from "./dynamic-runtime-mesh";
import { MovementWorldSync } from "./movement";
import { createParticleParameterBindings } from "./particle-parameter-bindings";
import { RagdollWorldSync } from "./ragdoll-sync";
import type { PhysicsWorldSync } from "./physics-sync";
import { carriedVelocity, PortalTravel } from "./portal-travel";
import { RenderCommandEmitter } from "./render-command-emitter";
import { RenderSlots } from "./render-slots";
import { RuntimeCamera } from "./runtime-camera";
import type { RuntimeComposition } from "./runtime-composition";
import { RuntimeConsole } from "./runtime-console";
import { recordDiagnostic } from "./runtime-error-reporting";
import { createWorldInputProvider } from "./runtime-host-input";
import { RuntimeInspectorService } from "./runtime-inspector-service";
import { RuntimeNavigation } from "./runtime-navigation";
import { dynamicNavMeshOf } from "./runtime-navigation-scene";
import { RuntimePhysicsWorlds } from "./runtime-physics-worlds";
import { RuntimeParticleEffects } from "./runtime-particle-effects";
import { RuntimePropertyWrites } from "./runtime-property-writes";
import { requestDeviceMotion, runTick } from "./runtime-tick-phases";
import { ScriptDebugObserver } from "./script-debug";
import { ScriptRuntime } from "./script-runtime";
import { SnapshotPublisher } from "./snapshot-publisher";
import { TickPipeline } from "./tick-pipeline";
import { UIControls2DRuntime } from "./ui-controls2d-runtime";

export function createRenderSlots(rt: RuntimeComposition): RenderSlots {
  return new RenderSlots(rt.subsystems, {
    ensureCapacity: (required) => rt.snapshots.ensureCapacity(required),
    findActor: (guid) => rt.world.findActor(guid),
  });
}

export function createRenderEmitter(rt: RuntimeComposition): RenderCommandEmitter {
  return new RenderCommandEmitter({
    world: () => rt.world,
    physicsKind: () => rt.physics.kind,
    isStreamActor: (actor) => rt.streams.isStreamActor(actor),
    playScene: () => rt.playScene,
    slot: (actor) => rt.actorSlot(actor),
    cables: () => rt.cables,
    springArmProbes: () => rt.springArmProbes,
    dynamicMeshes: () => rt.dynamicMeshes,
    uiControls: () => rt.uiControls,
    painters: () => rt.painters,
    textAppear: () => rt.textAppear,
    materialParameters: () => rt.materialParameters,
    emit: (command) => rt.emit(command),
    occluders2D: (actor) => rt.physics.occluders2D(actor),
  });
}

export function createAudioParticles(rt: RuntimeComposition): AudioParticleEmitter {
  return new AudioParticleEmitter(rt.admission, {
    slot: (actor) => rt.actorSlot(actor),
    frameId: () => rt.frameId,
    emit: (command) => rt.emit(command),
    isParticlePlaying: (actor, component) => rt.particles.isPlaying(actor.guid, component.guid),
    arrivesStopped: (actor) => rt.particleEffects.takeStopped(actor),
  });
}

export function createNavigation(rt: RuntimeComposition): RuntimeNavigation {
  return new RuntimeNavigation({
    world: () => rt.world,
    worldKind: () => rt.physics.kind,
    physics: () => rt.physics.main,
    streamActorReady: (actor) => rt.streams.actorReady(actor),
    isStreamActor: (actor) => rt.streams.isStreamActor(actor),
    actorName: (actor) => debugActorName(actor),
    emit: (command) => rt.emit(command),
    warnActor: (actor, code, message) => warnActor(rt, actor, code, message),
    warnScene: (code, message) => warnAsset(rt, rt.world.currentScene?.assetGuid || undefined, code, message),
    navMeshUnreadable: (sceneGuid, cause) => {
      const scene = rt.playScene;
      const message = unreadableNavMeshMessage(scene?.name ?? sceneGuid, scene?.actors);
      warnAsset(rt, sceneGuid, "nav.unreadable_navmesh", message, cause instanceof Error ? cause.stack : undefined);
    },
    tickIndex: () => rt.world.clock.tickIndex,
    gameTimeSeconds: () => rt.gameTimeSeconds,
    seed: () => rt.seed,
    dynamicNavMesh: (sceneGuid) => sceneGuid === rt.playSceneGuid ? dynamicNavMeshOf(rt.playScene) : null,
    viewActor: () => rt.camera.cameraActor(),
    startViewActor: () => rt.camera.startViewActor(),
    streamOf: (actor) => rt.streams.actorInstance(actor) ?? null,
    navigationFinished: () => {
      for (const owner of [rt.world.gameInstance, ...rt.world.getGameSubsystems(), ...rt.world.getSceneSubsystems(), ...rt.world.getActors()]) {
        if (owner && !owner.destroyed) rt.admission.run(owner, () => { rt.scriptHost.invokeEvent(owner.classId, "onNavigationGenerationFinished", owner); });
      }
    },
    solidShapes2D: (actor, component) => rt.physics.main.solidShapes2D(actor, component),
  }, nowMs);
}

export function createAnimGraphs(rt: RuntimeComposition): AnimGraphRuntime {
  return new AnimGraphRuntime({
    world: () => rt.world,
    stopped: () => rt.stopped,
    canTick: (actor) => rt.admission.canTickActor(actor),
    slot: (actor) => rt.actorSlot(actor),
    hasRenderSlot: (actor) => rt.renderSlots.recordedSlot(actor) !== undefined,
    playAnimationOwns: (slotId) => rt.behaviourTrees.playAnimationOwns(slotId),
    scripts: () => rt.scriptHost,
    setSpriteClip: (actor, clip) => rt.setActorSpriteClip(actor, clip),
    breakpoints: () => rt.breakpoints,
    frameTrace: (object) => rt.scriptDebug.frameTrace(object),
    emit: (command) => rt.emit(command),
    playEventSound: (actor, assetGuid, volume) =>
      rt.emit({
        type: "playSound",
        assetGuid,
        volume,
        frameId: rt.frameId,
        emitterActorGuid: actor.guid,
        voiceId: rt.voices.scriptVoiceId(),
      }),
    spawnEventParticles: (actor, assetGuid, bone) => {
      rt.particleEffects.spawn({ systemGuid: assetGuid, attachTo: actor, ...(bone ? { bone } : {}), autoDestroy: true }, actor);
    },
    applyRootMotion: (actor, motion, dtSeconds) => applyAnimRootMotion(rt, actor, motion, dtSeconds),
    enumMembers: (guid) => rt.dataCatalog.enumMembers(guid),
    warnActor: (actor, code, message) => warnActor(rt, actor, code, message),
  });
}

/**
 * Moves an actor by a tick's root motion: its travel turns with the actor and scales with it into the world. A
 * Movement motor carries it as its horizontal velocity for the next step (so it still collides and falls); any other
 * actor moves there at once. The turn about Y applies to the actor either way. An active ragdoll takes neither.
 */
function applyAnimRootMotion(rt: RuntimeComposition, actor: Actor, motion: AnimRootMotionDelta, dtSeconds: number): void {
  // An active ragdoll moves its actor; the clip that still plays under it does not.
  if (rt.ragdolls.drives(actor)) return;
  const transform = actor.transform;
  const local = { x: motion.x * transform.scale.x, y: 0, z: motion.z * transform.scale.z };
  const world = rotateVector(transform.rotation, local);
  const moved = dtSeconds > 0 && rt.movement.applyRootMotion(actor, { x: world.x / dtSeconds, z: world.z / dtSeconds });
  const nextRot = motion.yaw ? multiplyQuats(rotatorToQuat({ pitch: 0, yaw: motion.yaw, roll: 0 }), transform.rotation) : null;
  if (!moved && nextRot) {
    writeObservedPose(transform, { x: transform.position.x + world.x, y: transform.position.y, z: transform.position.z + world.z }, nextRot);
  } else if (!moved) {
    writeObservedPosition(transform, transform.position.x + world.x, transform.position.y, transform.position.z + world.z);
  } else if (nextRot) {
    writeObservedRotation(transform, nextRot.x, nextRot.y, nextRot.z, nextRot.w);
  }
  if (!moved || motion.yaw) rt.physics.forActor(actor)?.teleportActor(actor, rt.world);
}

export function createBehaviourTrees(rt: RuntimeComposition): BehaviourTreeRuntime {
  return new BehaviourTreeRuntime({
    world: () => rt.world,
    stopped: () => rt.stopped,
    canTick: (actor) => rt.admission.canTickActor(actor),
    slot: (actor) => rt.actorSlot(actor),
    navigation: () => rt.navigation,
    worldKind: () => rt.physics.kind,
    seed: () => rt.seed,
    frameId: () => rt.frameId,
    tickIndex: () => rt.world.clock.tickIndex,
    scripts: () => rt.scriptHost,
    setSpriteClip: (actor, clip) => rt.setActorSpriteClip(actor, clip),
    actorName: (actor) => debugActorName(actor),
    actorSourceAsset: (actor) => actorSourceAsset(rt, actor),
    loadingAssets: (actor) => rt.assetPreloads.loading(actor.guid),
    recordDiagnostic: (diagnostic) => recordDiagnostic(rt, diagnostic),
    breakpoints: () => rt.breakpoints,
    frameTrace: (object) => rt.scriptDebug.frameTrace(object),
    emit: (command) => rt.emit(command),
  }, nowMs);
}

export function createCamera(rt: RuntimeComposition, options: RuntimeDriverOptions): RuntimeCamera {
  return new RuntimeCamera({
    traceDebugDraw: options.traceDebugDraw,
    pixelMatchedCameras: options.pixelMatchedCameras === true,
    world: () => rt.world,
    playScene: () => rt.playScene,
    frameId: () => rt.frameId,
    slot: (actor) => rt.actorSlot(actor),
    slotOwner: (slotId) => rt.renderSlots.owner(slotId),
    guidSlot: (guid) => rt.guidSlot(guid),
    cursor: () => rt.resolvedInput.cursor,
    touches: () => rt.resolvedInput.touches,
    sceneCursor: () => rt.inputMode.sceneCursor(),
    sceneTouches: () => rt.inputMode.sceneTouches(),
    overlay: () => rt.overlay,
    physics: () => rt.physics,
    warn: (message) => rt.reportLog(message, "warning", "Camera"),
    emit: (command) => rt.emit(command),
  });
}

export function createScriptRuntime(rt: RuntimeComposition, options: RuntimeDriverOptions): ScriptRuntime {
  return new ScriptRuntime(rt.admission, {
    gameInstanceClass: options.gameInstanceClass ?? "GameInstance",
    classAssetGuids: options.classAssetGuids ?? {},
  }, {
    world: () => rt.world,
    stopped: () => rt.stopped,
    scriptHost: () => rt.scriptHost,
    streams: () => rt.streams,
    registerAnchors: (label, anchors) => rt.registerAnchors(label, anchors),
    deleteAnchors: (label) => { rt.anchors.delete(label); },
    bindUserCommand: (def) => rt.bindUserCommand(def),
    reportLog: (message, severity, category) => rt.reportLog(message, severity, category),
    customEasingCurvesBaked: (curves) => {
      // This realm samples them (tweens, Ease, letter scripts); the renderer's realm gets its own copy.
      setCustomEasingCurves(curves);
      rt.emit({ type: "setCustomEasingCurves", curves });
    },
    // A text whose drawn text changed sends again, as a Set Text would.
    richTextDecoratorsLoaded: (decorators) => {
      for (const component of rt.textAppear.loadDecorators(rt.world, decorators)) rt.propertyWrites.refreshComponent(component, "text");
    },
  });
}

export function createInspector(rt: RuntimeComposition, options: RuntimeDriverOptions): RuntimeInspectorService {
  return new RuntimeInspectorService({
    deferMaterialEdits: options.deferMaterialEdits === true,
    demandAssetCatalog: rt.demandAssetCatalog,
  }, {
    world: () => rt.world,
    sessionGeneration: () => rt.sessionGeneration,
    sessionMode: () => rt.sessionMode,
    stopped: () => rt.stopped,
    frameId: () => rt.frameId,
    advanceFrameId: () => ++rt.frameId,
    commandRevision: () => rt.commandRevision,
    playSceneGuid: () => rt.playSceneGuid,
    simulation: () => rt.simulation,
    materialParameters: () => rt.materialParameters,
    renderSlots: () => rt.renderSlots,
    renderEmitter: () => rt.renderEmitter,
    streams: () => rt.streams,
    layers: () => rt.layers,
    sceneRealizer: () => rt.sceneRealizer,
    physics: () => rt.physics,
    ragdolls: () => rt.ragdolls,
    navigation: () => rt.navigation,
    assetPreloads: () => rt.assetPreloads,
    refreshComponent: (component, propertyName) => rt.propertyWrites.refreshComponent(component, propertyName),
    setMaterialParameter: (material, name, value) => rt.propertyWrites.setMaterialParameter(material, name, value, true),
    particleParameters: () => {
      const bindings = createParticleParameterBindings({ particles: rt.particles, findActor: (actorGuid) => rt.world.findActor(actorGuid),
        emit: (command) => rt.emit(command), warn: (message) => rt.reportLog(message, "warning", "Particles") });
      return {
        declared: (component) => {
          const systemGuid = particleSystemGuidOf(component);
          return systemGuid ? rt.particles.parameters(systemGuid) : [];
        },
        get: (component, name) => {
          const result = component.owner ? bindings.getParticleParameter(component.owner.guid, name, component.guid) : null;
          return result?.found ? result.value : null;
        },
        set: (component, name, value) => !!component.owner && bindings.setParticleParameter(component.owner.guid, name, value, component.guid),
      };
    },
    publishSnapshot: () => rt.snapshots.publish(),
    emit: (command) => rt.emit(command),
  });
}

export function createPropertyWrites(rt: RuntimeComposition, options: RuntimeDriverOptions): RuntimePropertyWrites {
  return new RuntimePropertyWrites(rt.admission, {
    validateLegacyMeshParameters: options.materialParameterCatalog !== undefined,
  }, {
    world: () => rt.world,
    simulation: () => rt.simulation,
    materialParameters: () => rt.materialParameters,
    renderSlots: () => rt.renderSlots,
    renderEmitter: () => rt.renderEmitter,
    uiControls: () => rt.uiControls,
    layerComponents: () => rt.layerComponents,
    streamedPortals: () => rt.streamedPortals,
    overlay: () => rt.overlay,
    textAppear: () => rt.textAppear,
    ticks: () => rt.ticks,
    audioParticles: () => rt.audioParticles,
    navigation: () => rt.navigation,
    physics: () => rt.physics,
    ragdolls: () => rt.ragdolls,
    sceneRealizer: () => rt.sceneRealizer,
    emit: (command) => rt.emit(command),
  });
}

export function createScalability(rt: RuntimeComposition, options: RuntimeDriverOptions): ScalabilitySession {
  return new ScalabilitySession(options.renderSettings, options.frameCap, options.playScene?.settings,
    (transaction) => rt.emit({ type: "setScalability", transaction }), options.frameCapAutomatic);
}

export function createPhysics(
  rt: RuntimeComposition,
  options: RuntimeDriverOptions,
  tilemaps: Map<string, TilemapPayload>,
  tilesets: Map<string, TilesetPayload>,
): RuntimePhysicsWorlds {
  return new RuntimePhysicsWorlds({
    world: () => rt.world,
    stopped: () => rt.stopped,
    lifecycleId: () => rt.lifecycleId,
    mainActorReady: (actor) => rt.streams.actorReady(actor),
    mainEligibilityRevision: () => rt.streams.readinessRevision,
    overlayActorReady: (actor) => rt.admission.canTickActor(actor, true),
    overlayEligibilityRevision: () =>
      (rt.streams.readinessRevision + rt.layers.readinessRevision + rt.blocks.revision) * 2 + (rt.stopped ? 1 : 0),
    hasPhysicsSceneLayers: () => [...rt.sceneLayerLibrary.values()].some((layer) => layer.settings?.physicsEnabled === true),
    canTickActor: (actor) => rt.admission.canTickActor(actor),
    scripts: () => rt.scriptHost,
    frameId: () => rt.frameId,
    recordDiagnostic: (diagnostic) => recordDiagnostic(rt, diagnostic),
    emit: (command) => rt.emit(command),
    warnActor: (actor, code, message) => warnActor(rt, actor, code, message),
    actorName: debugActorName,
    occludersChanged: (actor) => {
      const slotId = rt.renderSlots.recordedSlot(actor);
      if (slotId !== undefined) rt.renderEmitter.emitActorOccluders2D(actor, slotId);
    },
  }, {
    kind: options.physicsWorld ?? options.playScene?.settings.physicsWorld ?? "3d",
    gravity: options.gravity ?? defaultGravity(),
    havokWasmUrl: options.havokWasmUrl,
    fixedStepSeconds: rt.dt,
    preferSoftware: options.preferSoftwarePhysics ?? false,
    pixelsPerUnit: options.pixelsPerUnit,
    tilemaps,
    tilesets,
    waterBlendDistance: options.renderSettings?.water?.blendDistance,
    waterStyling: resolveWaterStyling(rt.scalability.requested.render.water),
    collisionPresets: options.collisionPresets,
    interpolation: rt.physicsInterpolation,
  });
}

export function createConsole(rt: RuntimeComposition, options: RuntimeDriverOptions): RuntimeConsole {
  return new RuntimeConsole({
    includeDebug: options.includeDebugCommands ?? true,
    demandAssetCatalog: rt.demandAssetCatalog,
  }, {
    world: () => rt.world,
    stopped: () => rt.stopped,
    sessionMode: () => rt.sessionMode,
    classAssetGuid: (classId) => rt.scriptRuntime.classAssetGuid(classId),
    scriptHost: () => rt.scriptHost,
    assetPreloads: () => rt.assetPreloads,
    sceneRealizer: () => rt.sceneRealizer,
    scalability: () => rt.scalability,
    requestScalability: (request) => { rt.requestScalability(request); },
    physics: () => rt.physics,
    navigation: () => rt.navigation,
    behaviourTrees: () => rt.behaviourTrees,
    audioParticles: () => rt.audioParticles,
    ticks: () => rt.ticks,
    snapshots: () => rt.snapshots,
    logs: () => rt.logs,
    inspectWorld: () => rt.inspectWorld(),
    globalVolume: () => rt.voices.globalVolume(),
    actorSlot: (actor) => rt.actorSlot(actor),
    possessCamera: (actor) => rt.camera.possess(actor),
    stop: () => rt.stop(),
    pause: () => rt.pause(),
    holdScripts: () => rt.waits.holdScripts(),
    resume: () => rt.resume(),
    tick: () => rt.tick(),
    userPaused: () => rt.pendingPauseChanges.get("user") ?? rt.pauseReasons.has("user"),
    timeDilation: () => rt.timeDilation,
    setTimeDilation: (rate) => rt.setTimeDilation(rate),
    objectLifetime: () => rt.objectLifetime,
    emit: (command) => rt.emit(command),
  });
}

/**
 * World physics phase, once per frame: dynamic mesh updates and the Movement input latch, then the frame's fixed
 * physics steps (`TickPipeline.takePhysicsSteps`), each running Event Physics Tick, ragdolls, the main and Scene
 * Layer steps with Movement before the solver, and Hit / Overlap events; then cables, spring arm probes and the frame's water time.
 */
export function createWorld(rt: RuntimeComposition, options: RuntimeDriverOptions, registry: ClassRegistry): World {
  let guidSeq = 0;
  // Built once: the physics phase runs every frame and must not allocate.
  const movementStep = (sync: PhysicsWorldSync) => rt.movement.step(rt.physicsStepSeconds, sync);
  // Event Physics Tick runs for an owner its Event Tick would run for: an actor with Event Tick enabled, and the
  // components, Scenes and Scene Layers admission lets run now (the main Scene ticking, a Scene Layer ready).
  const admitPhysicsTick = (owner: EngineObject) =>
    (!(owner instanceof Actor) || owner.tickEnabled) && rt.admission.canRun(owner);
  return new World({
    seed: options.seed,
    dt: rt.dt,
    classRegistry: registry,
    guidFactory: () => `rt-${++guidSeq}`,
    onPhase: (phase) => {
      rt.admission.flushSpawnCalls();
      rt.ticks.markPhase(phase);
    },
    canTickScene: () => !rt.stopped && !rt.blocks.active,
    canTickActor: (actor) => rt.admission.canTickActor(actor),
    componentHooksFor: (classId) => rt.actors.componentHooks(classId),
    sceneSubsystemHooksFor: (classId) => rt.scriptRuntime.sceneSubsystemHooks(classId),
    // Strict gate: Tick only after On Init, while the main Scene may run.
    canTickSceneSubsystem: (subsystem) =>
      rt.admission.isCreated(subsystem) && rt.admission.canRunSceneSubsystem(subsystem),
    releaseChildren: (parent) => releaseChildren(rt.world, parent, rt.physicsInterpolation, (child) => rt.particleEffects.isEffect(child)),
    onPhysics: (ctx) => {
      rt.dynamicMeshes.flush();
      // This frame's Movement input steers every step it runs.
      rt.movement.latchFrameInput();
      const steps = rt.ticks.takePhysicsSteps();
      const stepSeconds = rt.physicsStepSeconds;
      const interpolation = rt.physicsInterpolation;
      // The steps, their syncs and their contact scripts see true poses, never the last frame's blend.
      if (steps > 0) {
        interpolation.beginSteps();
        rt.physics.beginSteps(steps, stepSeconds);
      }
      for (let step = 0; step < steps && !rt.stopped; step++) {
        // Before the step reads the World: the event's forces, impulses and velocity writes act in this step, its
        // transform writes are synced into it, and Movement steers after it.
        rt.scriptHost.dispatchPhysicsTicks(stepSeconds, rt.world.clock.tickIndex, admitPhysicsTick);
        if (rt.stopped) break;
        rt.ragdolls.sync();
        rt.physicsWaterClock.advance(stepSeconds);
        const waterTime = rt.physicsWaterClock.stepTime;
        if (rt.admission.canTickScene()) rt.physics.stepMain(stepSeconds, waterTime, movementStep);
        if (rt.admission.hasReadyLayers()) {
          rt.overlay.settlePoses();
          rt.physics.stepLayers(stepSeconds, waterTime, movementStep);
        }
        rt.ragdolls.afterStep();
        interpolation.afterStep();
        rt.physics.dispatchCollisionEvents();
      }
      if (rt.stopped) return;
      // Every frame, stepped or not: physics bodies show the blend at the accumulator's share of a step. Cables,
      // spring arms, attached children and the frame's later scripts then follow the displayed pose.
      const alpha = rt.ticks.physicsAlpha;
      interpolation.present(alpha);
      // Ragdoll bones at their root's blend, sent once per frame while it changes.
      rt.ragdolls.present(alpha);
      if (!rt.admission.canTickScene()) return;
      // Before what follows the displayed poses: an actor that went through a portal is on the other side for all of it.
      rt.portalTravel.step(ctx.dt, rt.frameId + 1);
      rt.cables.step(ctx.dt, rt.physics.gravity, rt.frameId + 1);
      rt.springArmProbes.step(ctx.dt, rt.frameId + 1);
      // Every frame, whether or not it stepped, so Play water keeps moving at any frame rate.
      rt.physics.emitWaterTime(rt.waterClock.stepTime);
    },
  });
}

export function createSnapshots(rt: RuntimeComposition, options: RuntimeDriverOptions): SnapshotPublisher {
  return new SnapshotPublisher(options.maxActors ?? 256, rt.world, rt.renderSlots, {
    stopped: () => rt.stopped,
    frameId: () => rt.frameId,
    lastScriptMs: () => rt.ticks.lastScriptMs,
    lastPhysicsMs: () => rt.ticks.lastPhysicsMs,
    canPublish: () => rt.admission.canTickScene() || rt.admission.hasReadyLayers(),
    applyOverlayLayouts: () => rt.overlay.applyLayouts(),
    retireDetachedStreams: () => rt.streams.retireDetached(),
    soundPlaceLeft: (actor) => rt.attachedSounds.placeLeft(actor),
    removedActors: () => rt.behaviourTrees.emitSnapshot(true),
    recorder: () => rt.ticks.recorder,
    profilePublish: (milliseconds) => rt.ticks.profilePublish(milliseconds),
    reportLog: (message, severity, category) => rt.reportLog(message, severity, category),
    reportError: (error) => { rt.reportError(error); },
    emit: (command) => rt.emit(command),
  }, nowMs, { verify: options.verifySnapshotPublishes });
}

export function createTickPipeline(rt: RuntimeComposition, options: RuntimeDriverOptions): TickPipeline {
  return new TickPipeline(rt.world, rt.snapshots, rt.logs, {
    canTick: () => rt.running && !rt.paused && !rt.boundaries.saveBoundaryActive && !rt.blocks.active,
    canAdvance: () => rt.running && !rt.paused && !rt.blocks.active,
    paused: () => rt.paused,
    stopped: () => rt.stopped,
    runTick: () => runTick(rt),
    tickAborted: () => rt.announceHeld(),
    settlePauseChanges: () => rt.settlePauseChanges(),
    frameId: () => rt.frameId,
    liveActors: () => rt.renderSlots.size,
    liveCounts: () => {
      const actors = rt.world.getActors();
      let components = 0;
      for (const actor of actors) components += actor.components.length;
      const { bodies, moved } = rt.physics.bodyCounts();
      return {
        actors: actors.length, components, bodies, movedBodies: moved, timers: rt.timers.size, delays: rt.delays.size,
        tweens: rt.tweens.size, latentFrames: rt.scriptHost.latentFrames.size, voices: rt.voices.size,
      };
    },
    keptSceneBytes: () => rt.streamStates.bytes,
    objectLifetime: () => ({ collectable: rt.objectLifetime.collector.size, lastPassMs: rt.objectLifetime.lastPass?.ms ?? null }),
    traceState: () => ({
      bt: rt.behaviourTrees.traceStates(),
      audio: rt.voices.traceState(),
      sprites: rt.spriteClips.traceStates(rt.world.getActors()),
      animGraphs: rt.animGraphs.traceStates(),
    }),
    reportLog: (message, severity, category) => rt.reportLog(message, severity, category),
    emit: (command) => rt.emit(command),
    meterScripts: (meter) => rt.scriptHost.setCostMeter(meter),
  }, {
    dt: rt.dt,
    maxPhysicsStepsPerFrame: rt.maxPhysicsStepsPerFrame,
    seed: rt.seed,
    generation: rt.sessionGeneration,
    mode: rt.sessionMode,
    diagnosticsEnabled: options.includeDebugCommands ?? true,
    traceByteBudget: options.traceByteBudget,
  }, nowMs);
}

export function createDynamicMeshes(rt: RuntimeComposition): DynamicRuntimeMeshSync {
  return new DynamicRuntimeMeshSync({
    eligible: (actor) => !actor.sceneLayerId && rt.admission.canRun(actor),
    slot: (actor) => rt.actorSlot(actor),
    emit: (command) => rt.emit(command),
  });
}

export function createMovement(rt: RuntimeComposition): MovementWorldSync {
  return new MovementWorldSync({
    world: rt.world,
    physics: (actor) => rt.physics.forActor(actor),
    eligible: (actor) => rt.admission.canTickActor(actor),
    gravity: (actor) => -rt.physics.gravityFor(actor)[1],
    warn: (component) => rt.emit({ type: "log", severity: "warning", category: "Movement",
      message: `Movement on ${component.owner?.guid ?? "actor"} could not create its motor. Use one Movement component without Nav Agent or Water Buoyancy components, and with a Rigid Body only if its Motion Type is Dynamic or Kinematic.`, frameId: rt.frameId }),
    event: (component, event, args) => {
      const actor = component.owner;
      if (actor) rt.admission.guard(() => rt.scriptHost.invokeEvent(actor.classId, event, actor, args, component.guid));
    },
    hears: (component, event) => rt.scriptHost.handlesComponentEvent(component, event),
  });
}

export function createCables(rt: RuntimeComposition): CableWorldSync {
  return new CableWorldSync({
    world: rt.world,
    physics: () => rt.physics.main.getBackend(),
    eligible: (actor) => rt.admission.canTickActor(actor),
    slot: (actor) => rt.actorSlot(actor),
    emit: (command) => rt.emit(command),
  });
}

export function createSpringArmProbes(rt: RuntimeComposition): SpringArmProbeSync {
  return new SpringArmProbeSync({
    world: rt.world,
    portalLegs: (start, end, actor, clear) => rt.portalTravel.legsTo(start, end, actor, clear),
    physics: () => rt.physics.main,
    eligible: (actor) => rt.admission.canTickActor(actor),
    slot: (actor) => rt.actorSlot(actor),
    emit: (command) => rt.emit(command),
  });
}

export function createPortalTravel(rt: RuntimeComposition): PortalTravel {
  return new PortalTravel({
    world: rt.world,
    frame: () => rt.frameId,
    eligible: (actor) => rt.admission.canTickActor(actor),
    slot: (actor) => rt.actorSlot(actor),
    present: (actor) => rt.streams.actorReady(actor),
    rooms: () => rt.streamedPortals.rooms(),
    streamedBy: (actor) => rt.streams.actorInstance(actor)?.actor,
    carry: (actor, map, parent, turnsVelocity) => {
      const physics = rt.physics.forActor(actor);
      const velocity = turnsVelocity && physics?.bodyMotionType(actor.guid) === "dynamic" ? physics.actorBodyVelocity(actor.guid) : null;
      rt.physicsInterpolation.carry(actor, map, parent);
      // Its true pose, not the blend: what the next step starts from (`PhysicsWorldSync.liveTransforms`).
      physics?.teleportActor(actor, rt.world, { velocity: "preserve" });
      if (!velocity || !physics) return;
      const { linear, angular } = carriedVelocity(map, velocity);
      physics.setActorLinearVelocity(actor.guid, linear);
      physics.setActorAngularVelocity(actor.guid, angular);
    },
    open: (openings) => rt.physics.main.getBackend().setCharacterOpenings?.(openings),
    heldElsewhere: (actor) => rt.ragdolls.isActive(actor),
    middle: (actor, scale) => rt.physics.forActor(actor)?.actorMiddle(actor, scale) ?? { x: 0, y: 0, z: 0 },
    steer: (actor, map, parent, yaw) => {
      rt.movement.carry(actor, map, yaw);
      rt.navigation.placeAgent(actor);
      rt.tweens.carry(actor, map, parent);
    },
    viewActor: () => rt.camera.cameraActor(),
    traveled: (actor, into, out, yaw) => {
      const exit = { exitPortal: out, yawChange: yaw };
      rt.admission.guard(() => rt.scriptHost.fireComponentEvent(into, "onPortalActorTraveled", { actor, ...exit }));
      if (!actor.destroyed) rt.admission.guard(() => rt.scriptHost.invokeEvent(actor.classId, "onPortalTraveled", actor, { portal: into, ...exit }));
    },
    emit: (command) => rt.emit(command),
  });
}

export function createRagdolls(rt: RuntimeComposition): RagdollWorldSync {
  return new RagdollWorldSync({
    world: rt.world,
    physics: () => rt.physics.main,
    interpolation: rt.physicsInterpolation,
    slot: (actor) => rt.actorSlot(actor),
    eligible: (actor) => rt.admission.canTickActor(actor),
    deferNative: !rt.physics.preferSoftware,
    emit: (command) => rt.emit(command),
    error: (error) => { rt.reportError(error); },
  });
}

export function createUIControls(rt: RuntimeComposition): UIControls2DRuntime {
  const controls: UIControls2DRuntime = new UIControls2DRuntime({
    actors: () => rt.world.getActors(),
    canRun: (actor) => !rt.stopped && rt.admission.canTickActor(actor),
    update: (component, properties) => {
      const slotId = component.owner ? rt.actorSlot(component.owner) : undefined;
      if (slotId !== undefined) rt.emit({ type: "setUIControl2D", slotId, componentId: component.guid,
        uiControl: { classId: component.classId, properties } });
    },
    expand: (component, expanded) => {
      const slotId = component.owner ? rt.actorSlot(component.owner) : undefined;
      if (slotId !== undefined) rt.emit({ type: "setUIControl2D", slotId, componentId: component.guid,
        uiControl: { classId: component.classId, properties: controls.payload(component) }, expanded });
    },
    edit: (component) => rt.overlay.toggleEditing(component),
    event: (component, event, args) => {
      const actor = component.owner;
      if (actor && !actor.destroyed && !component.destroyed && rt.admission.canTickActor(actor)) {
        rt.scriptHost.invokeEvent(actor.classId, event, actor, args, component.guid);
      }
    },
  });
  return controls;
}

/** The session's device input, read by the World's tick contexts and by every script call. */
export function createRuntimeInput(rt: RuntimeComposition): WorldInputProvider {
  return createWorldInputProvider({
    resolved: () => rt.resolvedInput,
    connections: rt.connectionBox,
    frameId: () => rt.frameId,
    emit: (command) => rt.emit(command),
    requestDeviceMotion: () => requestDeviceMotion(rt),
    calibrateTilt: () => rt.resolver.calibrateTilt(),
    isKeyDown: (key) => rt.resolver.isKeyDown(key),
  });
}

export function createScriptDebug(rt: RuntimeComposition): ScriptDebugObserver {
  return new ScriptDebugObserver({
    world: () => rt.world,
    streamedScenes: () => rt.streams.liveScenes(),
    emit: (command) => rt.emit(command),
    setDebugTrace: (object, sink) => {
      rt.scriptHost.setDebugTrace(object, sink);
      rt.behaviourTrees.setDebugTrace(object, sink);
      rt.animGraphs.setDebugTrace(object, sink);
    },
    animGraphVariables: (component) => rt.animGraphs.declaredVariables(component),
    breakpoints: () => rt.breakpoints,
  });
}

/** The asset that holds an actor: its Scene Layer, streamed Scene or Scene when one placed it, else its Class. */
function actorSourceAsset(rt: RuntimeComposition, actor: Actor): string | undefined {
  if (actor.sceneLayerId) return rt.world.findSceneLayer(actor.sceneLayerId)?.assetGuid || undefined;
  const streamed = rt.streams.actorSceneAsset(actor);
  if (streamed) return streamed;
  if (sceneActorProvenance(actor) !== undefined) return rt.world.currentScene?.assetGuid || undefined;
  return rt.scriptRuntime.classAssetGuid(actor.classId);
}

/** A Session Report warning about `actor` (Move to's `nav.*`, `physics.static_body`, `physics.kinematic_body`), grouped under the asset that holds it. */
export function warnActor(rt: RuntimeComposition, actor: Actor, code: string, message: string): void {
  warnAsset(rt, actorSourceAsset(rt, actor), code, message);
}

/** A Session Report warning, which never pauses Play, grouped under `assetGuid`. */
function warnAsset(rt: RuntimeComposition, assetGuid: string | undefined, code: string, message: string, stack?: string): void {
  const diagnostic = { code, message, severity: "warning" as const, assetGuid, frameId: rt.frameId, ...(stack ? { stack } : {}) };
  recordDiagnostic(rt, { ...diagnostic, tickIndex: rt.world.clock.tickIndex });
  rt.emit({ type: "diagnostic", ...diagnostic });
}

export function debugActorName(actor: Actor): string {
  const name = actor.getVariable("name");
  return typeof name === "string" && name.trim() ? name : actor.classId;
}

function nowMs(): number {
  return typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();
}

/** Spawn Particles effects; a non-empty asset catalog rejects guids that are not Particle Systems. */
export function createParticleEffects(rt: RuntimeComposition, options: RuntimeDriverOptions): RuntimeParticleEffects {
  const catalog = options.assetCatalog ?? [];
  const systems = new Set(catalog.filter((entry) => entry.type === "ParticleSystem").map((entry) => entry.guid));
  return new RuntimeParticleEffects({
    findActor: (guid) => rt.world.findActor(guid),
    knowsParticleSystem: (guid) => catalog.length === 0 || systems.has(guid),
    spawnEngineActor: (spawn) => rt.actors.spawnEngine(spawn),
    hasEnded: (actorGuid, componentGuid) => rt.particles.hasEnded(actorGuid, componentGuid),
    destroyActor: (actor) => {
      const world = rt.world;
      const queued = world.isSpawnQueued(actor);
      if (actor.destroyed || (actor.world !== world && !queued)) return;
      rt.audioParticles.stopAudio(actor);
      rt.audioParticles.stopParticles(actor);
      if (queued) world.destroyActor(actor.guid);
      else world.destroyActorInstance(actor);
      rt.tweens.cancelInvalid();
    },
    attachToBone: (actor, target, bone) => {
      const slotId = rt.renderSlots.actorSlot(actor);
      const targetSlotId = target ? rt.renderSlots.actorSlot(target) : null;
      if (slotId === undefined || targetSlotId === undefined) return;
      rt.emit({ type: "attachToBone", slotId, targetSlotId, boneName: bone, ...(target ? {} : { keepPlace: true }) });
    },
    emit: (command) => rt.emit(command),
    reportLog: (message, severity, category) => rt.reportLog(message, severity, category),
  });
}

