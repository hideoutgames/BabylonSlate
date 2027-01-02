import { isInfiniteLoopError } from "@haptic/debugger";
import type { RawInputEvent } from "@haptic/input";
import type { Actor, EngineObject } from "@haptic/object-model";
import { ticksWhilePaused } from "./runtime-game-pause";
import type { RuntimeComposition } from "./runtime-composition";

/**
 * One frame; `TickPipeline` owns the gate, the frame clamp, timing, stats and
 * trace around it. The frame's game delta (its clamped real delta × time
 * dilation) and the physics step length (fixed step × dilation) are captured
 * once here and passed to every phase (the delta also advances the frame water
 * clock with the World clock), so a dilation change made during the frame
 * applies from the next frame. What follows real time (Get Real Time in Seconds,
 * Get Frames per Second, touch gestures and voices) takes the frame's whole
 * length instead: the clamp cuts only game time. Phases, in order:
 * 1. Input: drain and resolve queued input, log gamepad changes.
 * 2. World (timed): tweens, text reveal, painters, 2D Joystick vectors, Scene Layer focus, the
 *    World tick (actors, then the frame's fixed physics steps through `onPhysics`), deferred owner
 *    work and streamed Scenes. The tick ends here when it stopped the session.
 * 3. Scene systems (timed): tween cleanup, Delays, animation graphs, tile
 *    animation time, behaviour trees, the crowd and Auto Load of streamed Scenes. The tick also ends here
 *    when one of them stopped the session.
 * 4. Garbage collection (timed): `RuntimeObjectLifetime.afterTick`, when a pass is due.
 * 5. Component commands changed during the tick: painters, text reveal, deformers, component transforms, tiles.
 * 6. Publish: advance the frame id, then the pose snapshot and debug views;
 *    `TickPipeline` records stats and the trace frame last.
 */
export function runTick(rt: RuntimeComposition): void {
  // Before this frame's time: everything that waited in the last one has run too.
  rt.movement.noteFrameEnd(rt.world.clock.dt);
  rt.breakpointReported = false;
  rt.sceneRealizer.noteTick();
  rt.streams.noteTick();
  // A Set Game Paused made during the previous tick applies from this one.
  const wasPaused = rt.world.gamePaused;
  rt.gamePauseVoices.sync(rt);
  rt.world.pauseBegins = rt.world.gamePaused && !wasPaused;
  // A Set Input Mode made during the previous tick applies from this one; the host's Scene Layer input follows it.
  const inputMode = rt.inputMode.sync();
  if (inputMode) rt.emit({ type: "setInputMode", mode: inputMode, frameId: rt.frameId });
  rt.inputMode.syncPause(rt.world.gamePaused, rt.resolvedInput);
  const gamePaused = rt.world.gamePaused;
  const timeDilation = rt.timeDilation;
  const realDt = rt.ticks.frameRealSeconds;
  const simDt = rt.ticks.frameDeltaSeconds * timeDilation;
  rt.world.clock.dt = simDt;
  rt.physicsStepSeconds = rt.dt * timeDilation;
  // Game and real time include the frame that is starting, so the first frame reads its own delta.
  // Game time and the frame water clock hold while the game is paused; real time does not.
  if (!gamePaused) rt.gameTimeSeconds += simDt;
  rt.realTimeSeconds += realDt;
  rt.frameRate.record(realDt);
  if (!gamePaused) rt.waterClock.advance(simDt);
  // Voices play in real time, so their age follows the frame's real length. The frame since a fade began holds the work
  // of the tick that began it, which the host heard nothing of yet: a hitch there must not use the fade up.
  for (const command of rt.voices.advance(realDt, rt.ticks.frameDeltaSeconds, (voiceId) => rt.gamePauseVoices.holds(voiceId))) rt.emit(command);
  const pending = resolveTickInput(rt, simDt, realDt);
  rt.ticks.beginPhaseTiming();
  tickWorld(rt, simDt, realDt);
  if (rt.stopped) return;
  tickSceneSystems(rt, simDt);
  if (rt.stopped) return;
  // Every script of the tick has returned; waiting latent frames registered their locals.
  rt.ticks.markPhase("garbageCollection");
  rt.objectLifetime.afterTick(rt.world.clock.tickIndex, rt.ticks.frameDeltaSeconds);
  rt.ticks.closePhaseTiming();
  rt.scriptDebug.flush(rt.world.clock.tickIndex);
  flushComponentCommands(rt);
  const completedFrameId = rt.frameId;
  rt.frameId += 1;
  publishTick(rt);
  rt.ticks.finishTick(completedFrameId, pending, timeDilation);
}

/** Tick phase 1: returns the raw events this tick consumed. */
function resolveTickInput(rt: RuntimeComposition, simDt: number, realDt: number): RawInputEvent[] {
  // Consume every event queued since the last tick. Gating on event.tick
  // dropped Play worker input: the host stamped with a wall-clock index
  // (performance.now()/16.67) while World.clock.tickIndex stayed small,
  // and drain() discarded the "future" events instead of deferring them.
  // Replay still works because it feeds one tick of events at a time.
  if (rt.bindingsUseDeviceMotion) requestDeviceMotion(rt);
  const pending = rt.input.drain();
  // Gestures and touch velocity follow real time: the frame's real length.
  rt.resolvedInput = rt.resolver.resolve(pending, simDt, realDt);
  // The Scene's side hears the same events through the input mode's gate.
  rt.inputMode.resolve(pending, simDt, realDt, rt.admission.canTickScene());
  syncMouseLock(rt);
  rt.connectionBox.current = rt.resolvedInput.gamepadConnections;
  for (const connection of rt.resolvedInput.gamepadConnections) {
    rt.emit({
      type: "log",
      severity: "log",
      category: "input",
      message: connection.connected
        ? `gamepad ${connection.gamepadIndex} connected`
        : `gamepad ${connection.gamepadIndex} disconnected`,
      frameId: rt.frameId,
    });
  }
  return pending;
}

/** Sensors stay off until a game reads them; iOS also asks the player first. */
export function requestDeviceMotion(rt: RuntimeComposition): void {
  if (rt.deviceMotionRequested) return;
  rt.deviceMotionRequested = true;
  rt.emit({ type: "requestDeviceMotion", frameId: rt.frameId });
}

/**
 * Tells the host, on a change, whether the game wants the mouse locked to its view: as Set Mouse Lock last said, or else
 * whether an Input Axis reads the mouse's movement (as rebound now). `ask` (Set Mouse Lock turned on) has it lock without
 * waiting for a press where the browser lets it. The host decides the rest: the cursor, the input mode and pauses.
 */
export function syncMouseLock(rt: RuntimeComposition, ask = false): void {
  const allowed = rt.mouseLockChoice ?? rt.resolver.usesMouseAxis;
  if (allowed === rt.mouseLockAllowed && !ask) return;
  rt.mouseLockAllowed = allowed;
  rt.emit({ type: "setMouseLock", allowed, ...(ask ? { ask } : {}), frameId: rt.frameId });
}

/** Tick phase 2. An infinite-loop abort ends the phase early. */
function tickWorld(rt: RuntimeComposition, simDt: number, realDt: number): void {
  rt.loopGuard.reset();
  const gamePaused = rt.world.gamePaused;
  // While the game is paused only what ticks on pause advances: its tweens, Timeline Clips, text reveals and painters.
  const pausedOwner = gamePaused ? (owner: EngineObject | null | undefined) => ticksWhilePaused(rt.world, owner) : undefined;
  const canTickActor = (actor: Actor) => rt.admission.canTickActor(actor) && (!gamePaused || rt.world.ticksWhilePaused(actor));
  // Before anything can run a script, so what a Tween, Timeline or Rich Text event draws shows this frame.
  rt.painters.beginFrame(rt.world, canTickActor);
  rt.tweens.advance(simDt, pausedOwner);
  // Timeline Clips after tweens, before actors tick and physics syncs, so both see the animated values.
  rt.timelines.advance(simDt, timelineOwners(rt), (owner) => rt.admission.canRun(owner), pausedOwner);
  rt.textAppear.advance(rt.world, simDt, canTickActor);
  try {
    // Before any script ticks: Event Tick reads this tick's stick, as its Input Axis values do.
    rt.overlay.tickJoysticks(rt.resolver);
    // Focus navigation hears the device through the input mode's gate for Scene Layer controls. A held direction repeats
    // in the player's time: a menu over a slowed game moves as fast as any other.
    rt.overlay.tickFocus(rt.inputMode.controlEvents(), rt.resolver, realDt);
    // Layer Components refused at the cap while places freed since the last tick show from this one.
    rt.layerComponents.admitRefused();
    rt.world.tick();
    // World committed actors queued by this tick; deliver their deferred
    // notifications after actor and component creation hooks have completed.
    rt.admission.flush();
    rt.admission.flushSpawnCalls();
    if (!gamePaused && rt.admission.canTickScene()) rt.streams.tickScenes(simDt, () => rt.admission.canTickScene());
    // The main Scene's SceneScript and each ready Scene Layer's SceneLayerScript; while the game is
    // paused, only the scripts of Scene Layers with Tick on Pause.
    rt.scriptRuntime.tickEmbeddedScripts(simDt);
  } catch (error) {
    if (!isInfiniteLoopError(error)) throw error;
  }
}

/** Tick phase 3, timed as `sceneSystems` apart from the World's post-physics phase. */
function tickSceneSystems(rt: RuntimeComposition, simDt: number): void {
  rt.ticks.markPhase("sceneSystems");
  rt.tweens.cancelInvalid();
  const gamePaused = rt.world.gamePaused;
  const pausedOwner = gamePaused ? (owner: EngineObject | null | undefined) => ticksWhilePaused(rt.world, owner) : undefined;
  rt.delays.advance(simDt, pausedOwner);
  rt.timers.advance(simDt, pausedOwner);
  // Shakes hold while the game is paused, keeping the view where the pause found it.
  rt.cameraShakes.advance(simDt, gamePaused);
  if (rt.admission.canTickScene() || rt.admission.hasReadyLayers()) rt.animGraphs.tick(simDt, gamePaused ? (actor) => rt.world.ticksWhilePaused(actor) : undefined);
  // Tile animation, behaviour trees and the crowd hold while the game is paused.
  if (gamePaused) return;
  if (rt.admission.canTickScene() || rt.admission.hasReadyLayers()) {
    rt.tilemapAnimationTimeMs += simDt * 1000;
    // The tick's snapshot carries the frame id after this tick's increment.
    if (rt.hasAnimatedTiles) rt.emit({ type: "tilemapAnimationTime", elapsedMs: rt.tilemapAnimationTimeMs, frameId: rt.frameId + 1 });
    rt.behaviourTrees.tick(simDt);
    if (rt.navigation.active && rt.admission.canTickScene()) {
      rt.navigation.tickCrowd(rt.world.liveActorsByGuid(), simDt);
    }
    // Move to's On Finished, with or without a navmesh (a move that could not start fails too).
    if (rt.admission.canTickScene()) rt.navigation.settleMoves();
    // With every actor where this tick leaves it, Portals included.
    if (rt.admission.canTickScene()) rt.autoStreams.step(simDt);
  }
}

/** Tick phase 4. */
function flushComponentCommands(rt: RuntimeComposition): void {
  flushPainters(rt);
  flushTextAppear(rt);
  rt.renderEmitter.flushDeformers();
  rt.renderEmitter.flushLights();
  rt.renderEmitter.flushComponentTransforms();
  rt.renderEmitter.flushTilemapCells();
  rt.attachedSounds.sync();
}

/** Tick phase 5, after the frame id advanced. */
function publishTick(rt: RuntimeComposition): void {
  if (rt.admission.canTickScene() || rt.admission.hasReadyLayers()) {
    rt.portalTravel.announce();
    rt.snapshots.publish();
    rt.sceneRealizer.announceBegan();
    rt.streams.announceBegan();
    rt.physics.emitDebugColliders();
    rt.navigation.emitDebug();
    rt.behaviourTrees.emitSnapshot();
  }
}

export function flushPainters(rt: RuntimeComposition): void {
  rt.painters.flush((component, painter) => {
    const slotId = component.owner ? rt.actorSlot(component.owner) : undefined;
    if (slotId !== undefined) rt.emit({ type: "setPainter2D", slotId, componentId: component.guid, painter });
  });
}

export function flushTextAppear(rt: RuntimeComposition): void {
  rt.textAppear.flush((component, progress) => {
    const slotId = component.owner ? rt.actorSlot(component.owner) : undefined;
    if (slotId !== undefined) rt.emit({ type: "setText2DAppear", slotId, componentId: component.guid, progress });
  }, (sound) => {
    if (sound.type === "stop") rt.emit({ type: "stopSound", voiceId: sound.voiceId });
    else rt.emit({
      type: "playSound",
      assetGuid: sound.assetGuid,
      volume: 1,
      frameId: rt.frameId,
      emitterActorGuid: sound.component.owner?.guid ?? null,
      voiceId: sound.voiceId ?? rt.voices.scriptVoiceId(),
      ...(sound.loop ? { loop: true } : {}),
    });
  }, (component, poses) => {
    const slotId = component.owner ? rt.actorSlot(component.owner) : undefined;
    if (slotId !== undefined) rt.emit({ type: "setText2DLetterPoses", slotId, componentId: component.guid, poses });
  });
  rt.textAppear.syncHeldEffects(rt.world, rt.world.gamePaused, (actor) => !rt.world.ticksWhilePaused(actor), (actor, paused) => {
    const slotId = rt.actorSlot(actor);
    if (slotId !== undefined) rt.emit({ type: "setText2DEffectsPaused", slotId, paused });
    return slotId !== undefined;
  });
}

/** The main Scene and each loaded Scene Layer copy: the owners of Timeline Clips. */
export function* timelineOwners(rt: RuntimeComposition): Iterable<EngineObject> {
  if (rt.world.currentScene) yield rt.world.currentScene;
  yield* rt.world.getSceneLayers();
}

