import type { CommandMessage } from "@haptic/bridge";
import { isSceneLayerDeniedComponent, type Transform } from "@haptic/core";
import {
  isLockedEngineClassId,
  isSceneLayerExclusiveComponent,
  type Actor,
  type ActorComponent,
  type EngineObject,
  type World,
} from "@haptic/object-model";
import { actorDisplayName } from "./actor-world-transform";
import type { AudioParticleEmitter } from "./audio-particle-emitter";
import { assetLoadError, type RuntimeAssetPreloads } from "./asset-preloads";
import type { ScriptHost, ScriptHostServices, SpawnActorOptions } from "./script-host";
import type { SimulationBlocks } from "./simulation-blocks";
import type { TweenRuntime } from "./tween-runtime";
import { componentVoiceId } from "./runtime-voices";

interface ActorHostDeps {
  world(): World;
  stopped(): boolean;
  scripts(): Pick<ScriptHost, "bindInterfaceHandlers">;
  audioParticles: Pick<AudioParticleEmitter, "stopAudio" | "stopParticles">;
  tweens: Pick<TweenRuntime, "cancelInvalid">;
  /** Class id to its asset guid, for classes the host prepares on demand. */
  classAssetGuids: ReadonlyMap<string, string>;
  /** The host prepares class assets on demand, so spawns must wait for them. */
  demandAssetCatalog: boolean;
  assetPreloads: Pick<RuntimeAssetPreloads, "acquire" | "release" | "releaseOwner" | "transferOwner" | "getState">;
  /** A spawn holds the simulation while its Class prepares. */
  blocks: Pick<SimulationBlocks, "hold">;
  spawn(options: SpawnOptions): Actor | null;
  /** `spawn` in two steps for Spawn Actor Deferred: the actor outside the World, then its realization. */
  prepareSpawn(options: SpawnOptions): Actor | null;
  finishSpawn(actor: Actor): Actor | null;
  /** Pending while a session boundary holds the owner's continuation. */
  continueSimulation(owner: EngineObject | null): Promise<void> | undefined;
  slot(actor: Actor): number | undefined;
  emit(command: CommandMessage): void;
  /** Add Component: re-sends what the owner draws, now with the added component. */
  componentAdded(owner: Actor, component: ActorComponent): void;
  /** Remove Component: re-sends what the owner draws, now without the removed component. */
  componentRemoved(owner: Actor, component: ActorComponent): void;
}

type SpawnOptions = { classId: string; transform?: Transform; streamOwner?: EngineObject | null; variables?: Record<string, unknown> };
type Prepared = { actor: Actor | null; preloadId: string | null };

/** `next` of a value now, or of a Promise once it settles: a prepared spawn stays synchronous. */
function then<T, R>(value: T | Promise<T>, next: (value: T) => R): R | Promise<R> {
  return value instanceof Promise ? value.then(next) : next(value);
}

/** Script actor calls: spawning, destruction, added components and bone attachment. */
export function createActorHostBindings(deps: ActorHostDeps): Pick<ScriptHostServices,
  "destroyActor" | "addComponent" | "removeComponent" | "spawnActor" | "spawnActorAsync" | "beginDeferredSpawnAsync" | "finishDeferredSpawn" |
  "getActors" | "getWorld" | "attachToBone" | "findActor"> {
  // Spawn Actor Deferred results awaiting Finish Deferred Spawn Actor, with the Class preload each one owns.
  const deferred = new WeakMap<Actor, string | null>();
  /** Components whose On Destroyed runs for Remove Component now: removing one again there does nothing. */
  const removing = new WeakSet<ActorComponent>();
  const release = (preloadId: string | null) => {
    if (preloadId) deps.assetPreloads.release(preloadId);
  };
  // The Spawn Actor nodes: a Class that is already prepared spawns at once, in the caller's stack, and the actor takes
  // its own hold on the Class: a worker-side reference that asks the host for nothing while another reference already
  // holds the Class's asset set (`RuntimeAssetPreloads`). Otherwise the Class prepares at High priority while the simulation is held, like Load
  // Class (Blocking), so no game time passes before the actor exists. The preload is the caller's to hand on or release.
  const createPrepared = (
    classId: string,
    transform: unknown,
    owner: EngineObject | null | undefined,
    create: (options: SpawnOptions) => Actor | null,
    options: SpawnActorOptions | undefined,
  ): Prepared | null | Promise<Prepared | null> => {
    const id = String(classId ?? "").trim();
    if (!id || deps.stopped() || owner?.destroyed) return null;
    const guid = deps.classAssetGuids.get(id);
    if (deps.demandAssetCatalog && !guid && !isLockedEngineClassId(id)) throw new Error(`Class ${id} is missing from the asset catalog`);
    const spawn: SpawnOptions = {
      classId: id,
      transform: coerceTransform(transform),
      streamOwner: owner,
      ...(options?.values ? { variables: { ...options.values } } : {}),
    };
    const loads = deps.demandAssetCatalog && guid ? guid : null;
    if ((!loads || deps.assetPreloads.getState(loads) === "ready") && !deps.continueSimulation(owner ?? null)) {
      const actor = create(spawn);
      if (actor && loads) void deps.assetPreloads.acquire([loads], actor.guid, { priority: "High" });
      return { actor, preloadId: null };
    }
    return (async () => {
      const preload = loads
        ? await deps.blocks.hold(deps.assetPreloads.acquire([loads], owner?.guid ?? deps.world().currentScene?.guid ?? "session", { priority: "High" }))
        : null;
      try {
        // Ends quietly, like any continuation, when the session stopped or the owner was destroyed meanwhile,
        // including by another continuation that resumed in the same flush.
        for (let pending = deps.continueSimulation(owner ?? null); pending; pending = deps.continueSimulation(owner ?? null)) await pending;
        if (preload && !preload.success) throw assetLoadError(preload, "spawned", `Class ${id}`);
        return { actor: create(spawn), preloadId: preload?.preloadId ?? null };
      } catch (error) {
        release(preload?.preloadId ?? null);
        throw error;
      }
    })();
  };
  // A live actor owns its Class preload, so the preload outlives the spawner; otherwise it is released.
  const handOver = (preloadId: string | null, actor: Actor | null): void => {
    if (!preloadId) return;
    if (actor && !actor.destroyed) deps.assetPreloads.transferOwner(preloadId, actor.guid);
    else release(preloadId);
  };
  return {
    destroyActor: (actor) => {
      if (!actor) return;
      if (deferred.has(actor)) {
        // An unfinished Spawn Actor Deferred result never entered play: its preparation, or its own hold on a
        // Class that was already prepared, is cancelled.
        release(deferred.get(actor) ?? null);
        deps.assetPreloads.releaseOwner(actor.guid);
        deferred.delete(actor);
        deps.world().destroyActorInstance(actor);
      } else {
        const world = deps.world();
        // By identity: a stale reference never reaches a successor that reuses
        // the guid. One spawned earlier in this phase commits first, then goes.
        const queued = world.isSpawnQueued(actor);
        if (actor.destroyed || (actor.world !== world && !queued)) return;
        deps.audioParticles.stopAudio(actor);
        deps.audioParticles.stopParticles(actor);
        if (queued) world.destroyActor(actor.guid);
        else world.destroyActorInstance(actor);
      }
      deps.tweens.cancelInvalid();
    },
    addComponent: (actor, classId, transform) => {
      const target = actor;
      if (deps.stopped() || !target || target.destroyed) return null;
      const id = String(classId ?? "").trim();
      if (!id) return null;
      const overlay = Boolean(target.sceneLayerId);
      if (overlay && isSceneLayerDeniedComponent(id)) return null;
      if (!overlay && isSceneLayerExclusiveComponent(id)) return null;
      const pose = coerceTransform(transform);
      const component = deps.world().createComponent({
        classId: id,
        ...(pose ? { transform: pose } : {}),
      });
      deps.scripts().bindInterfaceHandlers(component);
      target.attachComponent(component);
      // After its On Creation, so what that wrote is sent with it.
      deps.componentAdded(target, component);
      return component;
    },
    removeComponent: (component) => {
      const owner = component.owner;
      // Its actor's own destruction ends every component, once.
      if (deps.stopped() || component.destroyed || removing.has(component) || !owner || owner.destroyed || owner.destroying) return;
      removing.add(component);
      try {
        // As its actor's destruction does (`World.commitDestroy`), its On Destroyed runs with the component still valid
        // and in place, so cleanup reads it as usual.
        component.callOnDestroyed();
      } finally {
        // What it plays stops with it, also what its On Destroyed started.
        if (component.classId === "AudioComponent") deps.emit({ type: "stopSound", voiceId: componentVoiceId(component) });
        const slotId = deps.slot(owner);
        if (component.classId === "ParticleComponent" && slotId !== undefined) {
          deps.emit({ type: "assignParticle", slotId, actorGuid: owner.guid, componentId: component.guid, particleSystemGuid: null });
        }
        // Its child components stay on the actor, attached to its parent.
        for (const child of owner.components) if (child.parentId === component.guid) child.parentId = component.parentId;
        // Destroyed while still attached, so the physics and snapshot observers see its owner.
        component.destroyed = true;
        const index = owner.components.indexOf(component);
        if (index >= 0) owner.components.splice(index, 1);
        component.owner = null;
        deps.world().markStructureChanged(owner);
        deps.componentRemoved(owner, component);
        deps.tweens.cancelInvalid();
        component.releaseState();
      }
    },
    spawnActor: (classId, transform, owner) => {
      const id = String(classId ?? "").trim();
      if (!id) return null;
      const guid = deps.classAssetGuids.get(id);
      if (deps.demandAssetCatalog && guid && deps.assetPreloads.getState(guid) !== "ready") {
        throw new Error(`Class ${id} (${guid}) is not prepared; use Spawn Actor, or load the Class first with Load Class (Async) or Load Class (Blocking)`);
      }
      return deps.spawn({
        classId: id,
        transform: coerceTransform(transform),
        streamOwner: owner,
      });
    },
    spawnActorAsync: (classId, transform, owner, options) => then(createPrepared(classId, transform, owner, deps.spawn, options), (prepared) => {
      if (!prepared) return null;
      handOver(prepared.preloadId, prepared.actor);
      return prepared.actor;
    }),
    beginDeferredSpawnAsync: (classId, transform, owner, options) => then(createPrepared(classId, transform, owner, deps.prepareSpawn, options), (prepared) => {
      if (!prepared) return null;
      handOver(prepared.preloadId, prepared.actor);
      if (prepared.actor) deferred.set(prepared.actor, prepared.preloadId);
      return prepared.actor;
    }),
    finishDeferredSpawn: (actor) => {
      if (!deferred.has(actor)) {
        if (actor.destroyed) return null;
        throw new Error(`${actorDisplayName(actor)} is not waiting to finish spawning; pass the result of Spawn Actor Deferred to Finish Deferred Spawn Actor once`);
      }
      const preloadId = deferred.get(actor) ?? null;
      deferred.delete(actor);
      let spawned: Actor | null = null;
      try {
        spawned = deps.finishSpawn(actor);
      } finally {
        if (!spawned) release(preloadId);
      }
      return spawned;
    },
    getActors: () => deps.world().getActors(),
    getWorld: () => deps.world(),
    attachToBone: (actor, target, boneName) => {
      const slotId = deps.slot(actor);
      const targetSlotId = target ? deps.slot(target) : null;
      if (slotId === undefined || targetSlotId === undefined) return false;
      deps.emit({ type: "attachToBone", slotId, targetSlotId, boneName });
      return true;
    },
    findActor: (actorId) => {
      const actor = deps.world().findActor(actorId);
      if (!actor || actor.destroyed) return undefined;
      return actor;
    },
  };
}

function coerceTransform(value: unknown): Transform | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as {
    position?: { x?: unknown; y?: unknown; z?: unknown };
    rotation?: { x?: unknown; y?: unknown; z?: unknown; w?: unknown };
    scale?: { x?: unknown; y?: unknown; z?: unknown };
  };
  if (!row.position && !row.rotation && !row.scale) return undefined;
  const position = row.position ?? {};
  const rotation = row.rotation ?? {};
  const scale = row.scale ?? {};
  return {
    position: {
      x: typeof position.x === "number" && Number.isFinite(position.x) ? position.x : 0,
      y: typeof position.y === "number" && Number.isFinite(position.y) ? position.y : 0,
      z: typeof position.z === "number" && Number.isFinite(position.z) ? position.z : 0,
    },
    rotation: {
      x: typeof rotation.x === "number" && Number.isFinite(rotation.x) ? rotation.x : 0,
      y: typeof rotation.y === "number" && Number.isFinite(rotation.y) ? rotation.y : 0,
      z: typeof rotation.z === "number" && Number.isFinite(rotation.z) ? rotation.z : 0,
      w: typeof rotation.w === "number" && Number.isFinite(rotation.w) ? rotation.w : 1,
    },
    scale: {
      x: typeof scale.x === "number" && Number.isFinite(scale.x) ? scale.x : 1,
      y: typeof scale.y === "number" && Number.isFinite(scale.y) ? scale.y : 1,
      z: typeof scale.z === "number" && Number.isFinite(scale.z) ? scale.z : 1,
    },
  };
}
