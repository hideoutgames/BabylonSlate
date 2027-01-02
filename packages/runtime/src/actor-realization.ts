import type { ViewportMode } from "@haptic/core";
import type { LayerComponents } from "./layer-components";
import type { CommandMessage, VoiceOffset } from "@haptic/bridge";
import {
  CODE_COMPONENT_CLASS_ID, CODE_COMPONENT_CLASS_PROPERTY, CODE_COMPONENT_CODE_PROPERTY,
  createDefaultRenderTargetCaptureProperties, LAYER_COMPONENT_CLASS_ID, resolveActorDefaults, type SerializedComponent, type Transform,
} from "@haptic/core";
import { isInfiniteLoopError } from "@haptic/debugger";
import {
  attachSerializedComponents,
  hydrateClassVariableValue,
  variableKey,
  isLockedEngineClassId,
  type Actor,
  type ActorComponent,
  type EngineObject,
  type LifecycleHooks,
  type SceneActorHooks,
  type World,
} from "@haptic/object-model";
import { otherWorldShape, parseColliderProperties, type PhysicsWorldKind } from "@haptic/physics";
import { actorDisplayName, actorLabel, breakParentCycles } from "./actor-world-transform";
import type { AudioParticleEmitter } from "./audio-particle-emitter";
import type { DynamicRuntimeMeshSync } from "./dynamic-runtime-mesh";
import type { LogSeverity } from "./log-ring";
import type { MovementWorldSync } from "./movement";
import type { OwnerAdmission } from "./owner-admission";
import type { RenderCommandEmitter } from "./render-command-emitter";
import type { RenderSlots } from "./render-slots";
import { componentLabel } from "./component-label";
import { captureComponent } from "./render-targets";
import { defaultComponentAuthoringProperties } from "./component-authoring";
import { defaultActorRowOf, forwardedComponentOf } from "./default-actor-forwarding";
import { callerSceneLayerId } from "./runtime-host-physics";
import type { RuntimeSubsystems } from "./runtime-subsystems";
import type { SceneLayerOverlay } from "./scene-layer-overlay";
import type { SceneRealizer } from "./scene-realizer";
import type { SceneStreams } from "./scene-streams";
import type { ScriptHost } from "./script-host";
import type { ScriptRuntime } from "./script-runtime";
import type { SessionBoundaries } from "./session-boundaries";
import type { Text2DAppearRuntime } from "./text2d-appear-runtime";

interface ActorRealizationHost {
  world(): World;
  stopped(): boolean;
  scripts(): ScriptHost;
  scriptRuntime(): Pick<ScriptRuntime, "canSpawnActorClass">;
  streams(): Pick<SceneStreams, "canSpawnFor" | "adoptSpawned" | "actorInstance">;
  sceneRealizer(): Pick<SceneRealizer, "departing">;
  boundaries(): Pick<SessionBoundaries, "markSpawned" | "trackRealized">;
  /** The main Scene's physics world kind; Scene Layer actors always validate as 2D. */
  physicsKind(): PhysicsWorldKind;
  viewportMode(): ViewportMode | undefined;
  renderSlots(): RenderSlots;
  /** `SnapshotPublisher.serial`. */
  snapshotSerial(): number;
  /** Where the actor leaves the sounds attached to it that go on (`RuntimeAttachedSounds.placeLeft`). */
  soundPlaceLeft(actor: Actor): VoiceOffset | undefined;
  renderEmitter(): Pick<RenderCommandEmitter, "emitMeshAssignment">;
  audioParticles(): Pick<AudioParticleEmitter, "emitAudio" | "emitParticles" | "stopAudio" | "stopParticles">;
  overlay(): Pick<SceneLayerOverlay, "retireActor" | "initializeSpawned">;
  movement(): Pick<MovementWorldSync, "initialize">;
  dynamicMeshes(): Pick<DynamicRuntimeMeshSync, "remove">;
  textAppear(): Pick<Text2DAppearRuntime, "remove">;
  subsystems(): Pick<RuntimeSubsystems, "retireActor">;
  layerComponents(): Pick<LayerComponents, "attach" | "detach" | "sync" | "release">;
  cancelInvalidTweens(): void;
  /** Decodes the actor's Landscape terrain once, before anything reads it. */
  hydrateComponentChunks(actor: Actor): void;
  reportLog(message: string, severity: LogSeverity, category: string): void;
  emit(command: CommandMessage): void;
}

/** Options for `ActorRealization.spawnScripted` (the driver's `spawnScriptedActor`). */
export interface ScriptedActorSpawn {
  classId: string;
  variables?: Record<string, unknown>;
  implementedInterfaces?: string[];
  transform?: Transform;
  /** The object that spawns it: a streamed Scene's actor adopts it, and a Scene Layer Actor joins its Scene Layer instance. */
  streamOwner?: EngineObject | null;
  /** Makes an actor of a kept streamed Scene again, with its id; the Scene takes it in itself. */
  restores?: { guid: string };
}

/**
 * Actor realization and removal for the runtime driver: the script lifecycle
 * hooks of scene, spawned and component objects (every hook dispatches through
 * `OwnerAdmission`), Class actor defaults, loaded parent-cycle repair, render
 * slot assignment with its `spawn` command, the realization sequence (render,
 * audio and particle commands, World spawn, deferred owner work, the tick's
 * frame index), script spawns, and actor
 * removal (`despawn`, slot release and the subsystems' `retireActor` hooks).
 * It reads the driver's subsystems through lazy host callbacks and is not a
 * registered subsystem.
 */
export class ActorRealization {
  private readonly admission: OwnerAdmission;
  /** The object that spawned each prepared actor, until it is realized. */
  private readonly engineSpawned = new WeakSet<Actor>();
  private readonly spawners = new WeakMap<Actor, EngineObject>();
  private readonly host: ActorRealizationHost;
  private readonly removingActors = new WeakSet<Actor>();

  constructor(admission: OwnerAdmission, host: ActorRealizationHost) {
    this.admission = admission;
    this.host = host;
  }

  /** Script hooks for actors instantiated from Scene, stream, Scene Layer and Save Game data. */
  readonly sceneActorHooks: SceneActorHooks = (classId) => {
    const hooks = this.host.scripts().hooksFor(classId);
    return {
      onCreation: (self) => this.admission.runCreation(self, () => hooks?.onCreation?.(self)),
      // Logic-free actors (Prefabs, scriptless classes) add no per-frame call.
      onTick: hooks?.onTick
        ? (self, ctx) => this.admission.guardTick(hooks, self, ctx)
        : undefined,
      // Asked on every tick, so a reload that adds or removes Event Tick, or input Code binds, reaches a live actor.
      ticks: (self) => this.host.scripts().objectTicks(self, classId),
      onDestroyed: (self) => {
        this.host.overlay().retireActor(self);
        this.admission.runDestroyed(self, () => hooks?.onDestroyed?.(self));
      },
    };
  };

  /** World `componentHooksFor`: script hooks plus the component runtimes' creation and teardown. */
  componentHooks(classId: string): LifecycleHooks<ActorComponent> | undefined {
    if (!this.host.world().classRegistry.isA(classId, "ActorComponent")) return undefined;
    if (classId === CODE_COMPONENT_CLASS_ID) return this.codeComponentHooks();
    return {
      onCreation: (self) => {
        this.host.movement().initialize(self);
        // A Layer Component added to a realized actor hosts its content at once.
        if (classId === LAYER_COMPONENT_CLASS_ID) this.host.layerComponents().sync(self);
        this.host.scripts().bindInterfaceHandlers(self);
        this.admission.runCreation(self, () => this.host.scripts().hooksFor(classId)?.onCreation?.(self));
      },
      // Engine component classes never carry scripts, so they skip the
      // per-frame script lookup; project components keep it for reloads.
      onTick: isLockedEngineClassId(classId)
        ? undefined
        : (self, ctx) => this.admission.guardTick(this.host.scripts().hooksFor(classId), self, ctx),
      ticks: (self) => this.host.scripts().objectTicks(self, classId),
      onDestroyed: (self) => {
        this.admission.runDestroyed(self, () => this.host.scripts().hooksFor(classId)?.onDestroyed?.(self));
        this.host.dynamicMeshes().remove(self);
        this.host.textAppear().remove(self);
        if (classId === LAYER_COMPONENT_CLASS_ID) this.host.layerComponents().release(self);
      },
    };
  }

  /**
   * A Code Component runs the class of its Code asset as if it were the component's own class: on
   * creation it resolves the asset to that class (`CODE_COMPONENT_CLASS_PROPERTY`), takes the class's
   * variable defaults where its own authored values leave them unset, and from then on the class's
   * script hooks run with the component as `self`. With no asset, or one that did not compile, it does nothing.
   */
  private codeComponentHooks(): LifecycleHooks<ActorComponent> {
    const scripts = () => this.host.scripts();
    const bound = (self: ActorComponent): string | null => {
      const classId = self.getVariable(CODE_COMPONENT_CLASS_PROPERTY);
      return typeof classId === "string" && classId ? classId : null;
    };
    return {
      onCreation: (self) => {
        const classId = scripts().codeClassIdForAsset(String(self.getVariable(CODE_COMPONENT_CODE_PROPERTY) ?? ""));
        if (!classId) return;
        self.setVariable(CODE_COMPONENT_CLASS_PROPERTY, classId);
        // The component's own values, which the Scene keys by the Code class's member ids, then the class's defaults.
        const stored = self.storedClassValues;
        for (const variable of this.host.world().classRegistry.inheritedVariables(classId)) {
          const key = variableKey(variable);
          if (stored && variable.id && Object.hasOwn(stored, variable.id)) {
            self.setVariable(key, hydrateClassVariableValue({ ...variable, defaultValue: stored[variable.id] }));
            continue;
          }
          if (self.variables.has(key)) continue;
          const value = hydrateClassVariableValue(variable);
          if (value !== undefined) self.setVariable(key, value);
        }
        this.admission.runCreation(self, () => scripts().hooksFor(classId)?.onCreation?.(self));
      },
      onTick: (self, ctx) => {
        const classId = bound(self);
        if (classId) this.admission.guardTick(scripts().hooksFor(classId), self, ctx);
      },
      ticks: (self) => {
        const classId = bound(self);
        return classId !== null && scripts().objectTicks(self, classId);
      },
      onDestroyed: (self) => {
        const classId = bound(self);
        if (classId) this.admission.runDestroyed(self, () => scripts().hooksFor(classId)?.onDestroyed?.(self));
      },
    };
  }

  /** True while `remove` runs for this actor instance. */
  removing(actor: Actor): boolean {
    return this.removingActors.has(actor);
  }

  /** Spawned by the engine for its own use, such as a particle effect. */
  isEngineSpawned(actor: Actor): boolean { return this.engineSpawned.has(actor); }

  /** A spawn is refused, quietly, for an owner whose streamed Scene is not ready or that leaves with the main Scene. */
  private canSpawnFor(owner: EngineObject | null | undefined): boolean {
    return this.host.streams().canSpawnFor(owner) && !this.host.sceneRealizer().departing(owner);
  }

  /**
   * An engine-internal actor holding `components` (Spawn Particles effects), realized at once so
   * its handle is valid in the same frame: of the base Actor class, or of the base Scene Layer
   * Actor class in the Scene Layer instance `sceneLayerId`. No script runs on it.
   */
  spawnEngine(options: { transform: Transform; components: readonly SerializedComponent[]; streamOwner?: EngineObject | null; sceneLayerId?: string | null }): Actor | null {
    if (this.host.stopped()) return null;
    const streams = this.host.streams();
    if (!this.canSpawnFor(options.streamOwner)) return null;
    const world = this.host.world();
    const sceneLayerId = options.sceneLayerId ?? null;
    if (sceneLayerId && !world.findSceneLayer(sceneLayerId)) return null;
    const actor = world.createActor({
      classId: sceneLayerId ? "SceneLayerActor" : "Actor", transform: options.transform, sceneLayerId, hooks: {},
    });
    this.engineSpawned.add(actor);
    streams.adoptSpawned(options.streamOwner, actor);
    attachSerializedComponents(world, actor, options.components, { freshIds: true });
    // No Scene places it, so no load of a save finds it again.
    this.host.boundaries().markSpawned(actor);
    return this.finishScripted(actor);
  }

  spawnScripted(options: ScriptedActorSpawn): Actor | null {
    const actor = this.prepareScripted(options);
    return actor && this.finishScripted(actor);
  }

  /**
   * A script-spawned actor with its class defaults, components and stream
   * adoption, outside the World: no render slot and no Begin Play until
   * `finishScripted` realizes it (Deferred Spawn Actor). A Scene Layer Actor
   * class spawns into the Scene Layer instance of the object that spawns it
   * (a SceneLayerScript, or an actor or component in that layer); spawned from
   * anywhere else it has no layer to draw in, so it is refused with a warning.
   */
  prepareScripted(options: ScriptedActorSpawn): Actor | null {
    if (this.host.stopped()) return null;
    const streams = this.host.streams();
    if (!options.restores && !this.canSpawnFor(options.streamOwner)) return null;
    const scripts = this.host.scripts();
    const world = this.host.world();
    let sceneLayerId: string | null = null;
    if (world.classRegistry.isA(options.classId, "SceneLayerActor")) {
      sceneLayerId = callerSceneLayerId(options.streamOwner);
      if (!sceneLayerId || !world.findSceneLayer(sceneLayerId)) {
        this.host.reportLog(
          `Spawn Actor: ${options.classId} is a Scene Layer Actor, which spawns only into a Scene Layer. Spawn it from the layer's script or from an actor in the layer.`,
          "warning",
          "actor",
        );
        return null;
      }
    }
    if (!this.host.scriptRuntime().canSpawnActorClass(options.classId, sceneLayerId !== null)) return null;
    // A default actor class (2D Text Actor, Light Actor, …) spawns with no script of its own.
    const defaultRow = defaultActorRowOf(world.classRegistry, options.classId);
    // So does an engine actor class that brings nothing of its own, as an empty actor. A project Class without its script
    // is one that did not load.
    const engineActor = isLockedEngineClassId(options.classId) && world.classRegistry.isA(options.classId, "Actor");
    const hooks = scripts.hooksFor(options.classId) ?? (defaultRow || engineActor ? {} : undefined);
    if (!hooks) return null;
    const actor = world.createActor({
      guid: options.restores?.guid,
      classId: options.classId,
      variables: options.variables,
      implementedInterfaces: options.implementedInterfaces,
      transform: options.transform,
      sceneLayerId,
      hooks: {
        onCreation: (self) => this.admission.runCreation(self, () => hooks.onCreation?.(self)),
        // Like scene actors, a class without a tick hook adds no per-frame call.
        onTick: hooks.onTick
          ? (self, ctx) => this.admission.guardTick(hooks, self, ctx)
          : undefined,
        ticks: (self) => scripts.objectTicks(self, options.classId),
        onDestroyed: (self) =>
          this.admission.runDestroyed(self, () => hooks.onDestroyed?.(self)),
      },
    });
    if (!options.restores) streams.adoptSpawned(options.streamOwner, actor);
    scripts.bindInterfaceHandlers(actor);
    const components = scripts.scriptsFor(options.classId)
      .find((script) => script.components !== undefined)?.components;
    if (components) attachSerializedComponents(world, actor, components, { freshIds: true });
    // A default actor class spawns with its component, unless its Class already gave it one (the same defaults a
    // new component gets in the editor).
    if (defaultRow && !forwardedComponentOf(world.classRegistry, actor, defaultRow)) {
      const overlay = defaultRow.parent === "SceneLayerActor";
      const kind = overlay ? "2d" : this.host.physicsKind();
      attachSerializedComponents(world, actor, [{
        id: `${actor.guid}:${defaultRow.componentClassId}`,
        classId: defaultRow.componentClassId,
        properties: defaultComponentAuthoringProperties(defaultRow.componentClassId, kind, overlay ? "2d" : this.host.viewportMode()),
      }]);
    }
    this.host.boundaries().markSpawned(actor);
    if (options.streamOwner) this.spawners.set(actor, options.streamOwner);
    return actor;
  }

  /**
   * Realize a `prepareScripted` actor. Null when it was discarded meanwhile
   * (destroyed, or removed with the streamed Scene that adopted it), already
   * realized, its spawner leaves with the main Scene, or the session stopped.
   */
  finishScripted(actor: Actor): Actor | null {
    if (actor.destroyed || actor.world || this.host.world().isSpawnQueued(actor) || this.host.stopped()) return null;
    const spawner = this.spawners.get(actor);
    this.spawners.delete(actor);
    // A layer removed while its deferred actor waited takes the actor with it, as does its spawner's Scene.
    if ((actor.sceneLayerId && !this.host.world().findSceneLayer(actor.sceneLayerId)) ||
      this.host.sceneRealizer().departing(spawner)) {
      this.remove(actor);
      return null;
    }
    try {
      this.realize(actor);
      if (actor.sceneLayerId) this.host.overlay().initializeSpawned(actor);
    } catch (error) {
      if (!isInfiniteLoopError(error)) throw error;
      // The loop is already reported and ends the session; the half-spawned
      // actor leaves the world instead of being handed to the caller.
      try {
        this.remove(actor);
      } catch (removal) {
        if (!isInfiniteLoopError(removal)) throw removal;
      }
      return null;
    }
    return actor;
  }

  applyDefaults(actor: Actor): void {
    const scripts = this.host.scripts();
    for (const component of actor.components) {
      scripts.bindInterfaceHandlers(component);
    }
    Object.assign(actor, this.classDefaultsOf(actor.classId));
  }

  /** What the Class Defaults of a Class and its parents give a new actor of it. */
  classDefaultsOf(classId: string): Pick<Actor, "generateHitEvents" | "generateOverlapEvents" | "tickEnabled" | "tickInterval" | "tickOnPause" | "beginPlayOnLoad"> {
    const { eventTick, ...resolved } = resolveActorDefaults(
      this.host.world().classRegistry.ancestry(classId).map((id) => this.host.scripts().scriptsFor(id)[0]?.actorDefaults));
    return { ...resolved, tickEnabled: eventTick };
  }

  /**
   * Loaded data can hold parent cycles that script writes would refuse. Once a
   * scene, streamed scene or SceneLayer batch has spawned (before readiness,
   * Begin Play, physics or the crowd see it), clear the link that closes each
   * cycle in spawn order and warn once per cleared link. `detach` gives the
   * actor the parent a root of its batch has (default: none).
   */
  breakLoadedParentCycles(batch: Iterable<Actor>, detach?: (child: Actor) => void): void {
    const world = this.host.world();
    for (const { child, parent } of breakParentCycles(batch, (guid) => world.findActor(guid), detach)) {
      this.host.reportLog(
        `Loaded parent cycle broken: ${actorLabel(child)} is no longer parented to ${actorLabel(parent)}.`,
        "warning",
        "actor",
      );
    }
  }

  realize(actor: Actor, checkpoint: () => void = () => {}): void {
    checkpoint();
    this.host.hydrateComponentChunks(actor);
    this.host.boundaries().trackRealized(actor);
    const world = this.host.world();
    if (world.classRegistry.isA(actor.classId, "RenderTargetCapture") && !captureComponent(actor) && !actor.sceneLayerId) {
      attachSerializedComponents(world, actor, [{
        id: `${actor.guid}:capture`, classId: "RenderTargetCaptureComponent", properties: createDefaultRenderTargetCaptureProperties(),
      }]);
    }
    this.applyDefaults(actor);
    // Reject invalid draft primitives while the host still owns the Scene load.
    // Deferring this until native physics boot left the host at Realizing Scene.
    for (const component of actor.components) {
      if (component.classId !== "ColliderComponent" || component.destroyed) continue;
      const shape = component.getVariable("shape");
      const kind = shape && typeof shape === "object" ? (shape as { kind?: unknown }).kind : undefined;
      if (kind === "convex" || kind === "mesh" || kind === "polygon" || kind === "chain") continue;
      const world = actor.sceneLayerId ? "2d" : this.host.physicsKind();
      // Physics leaves one of the other world out and says so (`PhysicsColliderSets`).
      if (otherWorldShape(shape, world)) continue;
      try {
        parseColliderProperties({ shape }, world);
      } catch (error) {
        throw new Error(`${componentLabel(component)}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
    }
    const slotId = this.assignSlot(actor);
    checkpoint();
    this.host.renderEmitter().emitMeshAssignment(actor, slotId);
    checkpoint();
    this.host.audioParticles().emitAudio(actor);
    checkpoint();
    this.host.audioParticles().emitParticles(actor);
    checkpoint();
    world.spawnActorNow(actor);
    checkpoint();
    // Its Layer Components host their Scene Layer content once it is in the World with its slot, before its Begin Play
    // (`flushSpawned`), so Get Layer Actor answers there.
    this.host.layerComponents().attach(actor);
    checkpoint();
    this.admission.flushSpawned(actor);
    checkpoint();
  }

  /** Allocate the actor's render slot and announce it (`spawn`). */
  assignSlot(actor: Actor): number {
    const slotId = this.host.renderSlots().allocate(actor);
    const stream = this.host.streams().actorInstance(actor);
    this.host.emit({
      type: "spawn",
      slotId,
      actorGuid: actor.guid,
      classId: actor.classId,
      actorName: actorDisplayName(actor),
      ...(actor.sceneLayerId ? { sceneLayerId: actor.sceneLayerId } : {}),
      ...(stream ? { sceneStreamActorGuid: stream.actor.guid, streamLoadId: stream.loadId } : {}),
    });
    return slotId;
  }

  remove(actor: Actor): void {
    if (this.removingActors.has(actor)) return;
    this.removingActors.add(actor);
    this.host.layerComponents().detach(actor);
    this.host.overlay().retireActor(actor);
    this.host.subsystems().retireActor(actor);
    this.admission.dropActor(actor);
    const slots = this.host.renderSlots();
    const slotId = slots.actorSlot(actor);
    const ownsSlot = () => slotId !== undefined && slots.owner(slotId) === actor;
    try {
      if (ownsSlot()) this.host.audioParticles().stopAudio(actor);
      if (ownsSlot()) this.host.audioParticles().stopParticles(actor);
      if (ownsSlot()) {
        const place = this.host.soundPlaceLeft(actor);
        this.host.emit({ type: "despawn", slotId: slotId!, actorGuid: actor.guid, serial: this.host.snapshotSerial(), ...(place ? { place } : {}) });
      }
    } finally {
      if (ownsSlot()) slots.release(slotId!);
      this.host.world().destroyActorInstance(actor);
      this.host.cancelInvalidTweens();
      this.removingActors.delete(actor);
    }
  }
}
