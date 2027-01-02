import {
  createSeededRng,
  type Guid,
  type GuidFactory,
  type Rng,
  type ScenePostProcessEntry,
} from "@haptic/core";
import { ClassRegistry, hydrateClassVariableValue, variableKey } from "./class-registry";
import { InterfaceRegistry } from "./interfaces";
import {
  Actor,
  ActorComponent,
  EngineObject,
  GameInstance,
  GameSubsystem,
  Scene,
  SceneLayer,
  SceneCameraManager,
  SceneLayerPostProcessing,
  SceneStreamingActor,
  SceneLayerActorSwitcher,
  SceneSubsystem,
  type ComponentChangeKind,
  type GameInstanceHooks,
  type GameSubsystemHooks,
  type LifecycleHooks,
  type SceneSubsystemHooks,
  type Subsystem,
  type TickContext,
  type TransformChangeSource,
} from "./objects";
import {
  compareClassIds,
  gameSubsystemGuid,
  sceneSubsystemGuid,
} from "./subsystems";
import { TICK_PHASES, TickClock, type PhaseHook, type TickPhase } from "./tick";

/**
 * Passive observer notified of live-world actor mutations so multiple runtime
 * consumers (each PhysicsWorldSync, SnapshotPublisher, etc.) can maintain
 * independent dirty sets without mutating shared flags on World.
 */
export interface WorldChangeObserver {
  /**
   * Optional subset of actor variable keys `onActorVariableChanged` cares about.
   * When omitted, the observer receives all actor variable writes; `name === null`
   * (variable map clear) is always delivered to every observer with a callback.
   */
  readonly variableKeys?: ReadonlySet<string>;
  onActorSpawned?(actor: Actor): void;
  onActorDestroyed?(actor: Actor): void;
  onActorParentChanged?(actor: Actor, previousParentGuid: Guid | null, nextParentGuid: Guid | null): void;
  onActorTransformChanged?(actor: Actor, source: TransformChangeSource): void;
  onActorVariableChanged?(actor: Actor, name: string | null): void;
  onActorComponentChanged?(actor: Actor, component: ActorComponent, kind: ComponentChangeKind): void;
  onActorLayerChanged?(actor: Actor, previousLayerId: Guid | null, nextLayerId: Guid | null): void;
}

export type WorldInputProvider = Pick<
  TickContext,
  | "isActionHeld"
  | "wasActionPressed"
  | "wasActionReleased"
  | "getPressedKeys"
  | "isKeyDown"
  | "getAxis"
  | "getAxis2D"
  | "getCursorPosition"
  | "getTouches"
  | "getTouchEvents"
  | "getDeviceMotion"
  | "calibrateTilt"
  | "setCursorVisible"
  | "setGamepadRumble"
  | "vibrateDevice"
  | "gamepadConnections"
>;

export interface WorldOptions {
  seed: number;
  dt: number;
  classRegistry: ClassRegistry;
  interfaceRegistry?: InterfaceRegistry;
  guidFactory?: GuidFactory;
  onPhase?: PhaseHook;
  /** Optional physics step (P7). Called during the named `physics` phase. */
  onPhysics?: (ctx: TickContext) => void;
  /** Resolved input for this world; filled by the runtime driver each tick. */
  input?: WorldInputProvider;
  /** Rechecked after Game Instance and between scene objects during loading. */
  canTickScene?: () => boolean;
  /** Owner readiness, independent for world actors and each SceneLayer. */
  canTickActor?: (actor: Actor) => boolean;
  /** Script lifecycle binding shared by authored and dynamically added components. */
  componentHooksFor?: (classId: string) => LifecycleHooks<ActorComponent> | undefined;
  /**
   * Hooks for each SceneSubsystem the World creates in `createScene`. The
   * World calls `onCreation` (On Init) synchronously; a host that must wait
   * for scene readiness defers its script dispatch inside the hook.
   */
  sceneSubsystemHooksFor?: (classId: string) => SceneSubsystemHooks | undefined;
  /** Owner gate for the `sceneSubsystems` tick phase, after `canTickScene`. */
  canTickSceneSubsystem?: (subsystem: SceneSubsystem) => boolean;
  /**
   * Called as an actor leaves the world, still in place among its children; what it returns runs once the actor is
   * destroyed, and lets them go.
   */
  releaseChildren?: (parent: Actor) => (() => void) | undefined;
}

/** Spawning an actor whose guid a live (or queued) actor already holds. */
export class DuplicateActorGuidError extends Error {
  readonly guid: Guid;

  constructor(actor: Actor, existing: Actor | null) {
    const holder = existing
      ? `live ${existing.classId} actor${existing.sceneLayerId ? ` in SceneLayer ${existing.sceneLayerId}` : ""}`
      : "queued actor";
    super(`Cannot spawn ${actor.classId} actor "${actor.guid}": a ${holder} already uses this guid. ` +
      "Actor guids must be unique; destroy the previous actor before spawning its replacement.");
    this.name = "DuplicateActorGuidError";
    this.guid = actor.guid;
  }
}

/** An in-progress actor/component phase's view of the actor list. */
type ActorIteration = { list: readonly Actor[]; length: number };

/** Replaces `out`'s contents with the subsystems that have not ended, in order. */
function liveInto<T extends Subsystem>(subsystems: readonly T[], out: T[]): T[] {
  out.length = 0;
  for (let index = 0; index < subsystems.length; index += 1) if (!subsystems[index]!.ended) out.push(subsystems[index]!);
  return out;
}

/** A component whose `callOnTick` would run a hook now. */
function ticksNow(component: ActorComponent): boolean {
  return component.ticks && !component.destroyed;
}

export class World {
  /** Identity/hierarchy revision; no properties or world snapshots are collected. */
  structuralRevision = 0;
  /**
   * `structuralRevision` for Scene Layers alone: it advances with the changes a layer's actors can see, those of an
   * actor in a layer or of one that has children. What spawns and ends in the world leaves it as it was, so what is
   * derived from the layers' actors stays valid through a game's bullets and enemies.
   */
  layerStructureRevision = 0;
  /**
   * The world structure changed: `actor` spawned or was destroyed, or its components, parent or layer changed. Without
   * one, anything may have (code that edits `actor.components` in place): every reader starts over.
   */
  markStructureChanged(actor: Actor | null = null): void {
    this.structuralRevision++;
    if (actor === null || actor.sceneLayerId !== null || this.childrenByParentGuid.has(actor.guid)) this.layerStructureRevision++;
    const observers = this.structureObservers;
    for (let i = 0; i < observers.length; i++) observers[i]!(actor);
  }
  /**
   * Advances when a live actor's `name` variable changes (written, deleted or
   * cleared). Names are not structure: caches of what the World holds stay valid.
   */
  actorNameRevision = 0;
  /** Advances with the structure and with actor names: what an identity listing (guid, class, name, parent) shows. */
  get identityRevision(): number {
    return this.structuralRevision + this.actorNameRevision;
  }
  /**
   * Advances each time an actor or Scene Layer is destroyed. A collection pass
   * runs when it moved, to clear stored references to the destroyed objects.
   */
  destroyCount = 0;

  readonly classRegistry: ClassRegistry;
  readonly interfaceRegistry: InterfaceRegistry;
  readonly clock: TickClock;
  /**
   * A script paused the game (Set Game Paused). A tick then runs only what ticks on pause: the
   * Game Instance with Tick on Pause, and actors (with their components) for which
   * `ticksWhilePaused` holds. Game and Scene Subsystems, Tickable Objects and physics wait.
   * The runtime sets it before each tick.
   */
  gamePaused = false;
  /**
   * This is the first tick of the pause: whatever it stops is visited once more with `TickContext.inputOnly`, so an
   * input it holds ends for it. The runtime sets it before each tick.
   */
  pauseBegins = false;
  /** This tick's context for what the pause stops: null once it has stopped. */
  private stoppedCtx: TickContext | null = null;
  readonly rng: Rng;
  private readonly guidFactory?: GuidFactory;
  private readonly onPhase?: PhaseHook;
  private readonly onPhysics?: (ctx: TickContext) => void;
  private inputProvider: WorldInputProvider | null;
  private readonly canTickScene: () => boolean;
  private readonly canTickActor: (actor: Actor) => boolean;
  private readonly componentHooksFor?: WorldOptions["componentHooksFor"];
  private readonly sceneSubsystemHooksFor?: WorldOptions["sceneSubsystemHooksFor"];
  private readonly releaseChildren: WorldOptions["releaseChildren"];
  private readonly canTickSceneSubsystem: (subsystem: SceneSubsystem) => boolean;

  gameInstance: GameInstance | null = null;
  currentScene: Scene | null = null;
  /** The session's Scene Camera Manager (fixed guid, never from `guidFactory`). */
  readonly sceneCameraManager = new SceneCameraManager();
  /** The session's Scene Layer post-processing, shared by every Scene Layer (fixed guid, never from `guidFactory`). */
  readonly sceneLayerPostProcessing = new SceneLayerPostProcessing();
  /** Session GameSubsystems in class-id order. */
  private gameSubsystems: GameSubsystem[] = [];
  /** Current main Scene's SceneSubsystems in class-id order. */
  private sceneSubsystems: SceneSubsystem[] = [];
  /**
   * Live snapshots `runPhase` iterates. Only that method fills them and `tick`
   * does not nest, so no callback can overwrite one mid-iteration; the notify
   * paths run inside callbacks and take their own copies.
   */
  private readonly tickGameSubsystems: GameSubsystem[] = [];
  private readonly tickSceneSubsystems: SceneSubsystem[] = [];
  private sceneSubsystemClassIds: string[] = [];
  /** Main Scene creations this session; numbers SceneSubsystem guids. */
  private mainSceneCreations = 0;
  /** Per world actor or SceneLayer, the current SceneSubsystems that heard its Spawned / Added. */
  private sceneSubsystemAudiences = new WeakMap<Actor | SceneLayer, SceneSubsystem[]>();
  /** True while `createScene` retires the current main Scene. */
  private replacingScene = false;
  /** Actors in spawn order — never iterate a Map for tick/snapshot. */
  private readonly actors: Actor[] = [];
  /** Live actors by guid, including ones queued for destruction. Guids are unique. */
  private readonly actorsByGuid = new Map<Guid, Actor>();
  /** Live actors indexed by their current `parentId` variable for O(descendants) invalidation. */
  private readonly childrenByParentGuid = new Map<Guid, Set<Actor>>();
  /** Multi-consumer change observers (each PhysicsWorldSync, SnapshotPublisher, etc.). */
  private readonly changeObservers: WorldChangeObserver[] = [];
  /** Told of every `markStructureChanged`, with its actor. */
  private readonly structureObservers: Array<(actor: Actor | null) => void> = [];
  /** Observers that receive all actor variable writes (those omitting `variableKeys`). */
  private readonly wildcardVariableObservers: WorldChangeObserver[] = [];
  /** Observers filtered by specific actor variable keys (`variableKeys`). */
  private readonly keyedVariableObservers = new Map<string, WorldChangeObserver[]>();
  /** Guids reserved by queued spawns until each commits or is cancelled. */
  private readonly pendingSpawnGuids = new Set<Guid>();
  private readonly sceneLayers: SceneLayer[] = [];
  /**
   * Destroyed actors still holding their `actors` slot. Removal leaves the slot
   * in place so spawn indices stay valid, and the next reader of the list drops
   * them all in one pass: tearing down N actors costs O(N), not O(N^2).
   */
  private readonly removedActors = new Set<Actor>();
  /** Actors spawned this session; numbers `Actor.spawnOrder`. */
  private spawnCount = 0;
  /** Scene Layers created this session; numbers `SceneLayer.createdOrder`. */
  private sceneLayerCount = 0;
  /** Earliest `actors` position a removed actor still holds. */
  private firstRemovedIndex = Number.POSITIVE_INFINITY;
  private readonly componentScratch: Array<Array<ActorComponent | undefined>> = [];
  /** Deferred queues; entries before each cursor are already consumed by the running flush. */
  private readonly pendingSpawn: Actor[] = [];
  private spawnCursor = 0;
  private readonly pendingDestroy: Array<Guid | Actor> = [];
  private destroyCursor = 0;
  /** Tickable Object objects in creation order; not roots, and destroyed ones are dropped as the phase runs. */
  private readonly tickingObjects: EngineObject[] = [];
  /** Subset of live actors whose `hasTickHook` is true, in ascending `spawnOrder`. */
  private readonly tickHookActors: Actor[] = [];
  private tickHookActorsDirty = false;
  private readonly tickActorIterations: ActorIteration[] = [];
  private tickActorIterationDepth = 0;
  /** Subset of live actors that have at least one component with `hasTickHook === true`, in ascending `spawnOrder`. */
  private readonly tickHookComponentActors: Actor[] = [];
  private readonly tickHookComponentActorSet = new Set<Actor>();
  private tickHookComponentActorsDirty = false;
  private readonly tickComponentCursors: number[] = [];
  private tickComponentIterationDepth = 0;
  private started = false;
  /** Set once `start()` reaches the Game Instance's On Init; replacements then end and init. */
  private gameInstanceStarted = false;
  /** Set by `end()`: the session is over and the World never ticks again. */
  private ended = false;
  /** True for the whole of `tick()`, which is not re-entrant. */
  private tickInProgress = false;
  /** True while a tick phase is executing (before deferred flush). */
  private ticking = false;
  private firstSceneLoaded = false;
  /** Bumped by every scene load step; a re-entrant load supersedes the outer one. */
  private sceneLoadGeneration = 0;
  private activeSceneName: string | null = null;
  private loadingSceneName: string | null = null;

  constructor(options: WorldOptions) {
    this.classRegistry = options.classRegistry;
    this.interfaceRegistry = options.interfaceRegistry ?? new InterfaceRegistry();
    this.clock = new TickClock(options.dt);
    this.rng = createSeededRng(options.seed);
    this.guidFactory = options.guidFactory;
    this.onPhase = options.onPhase;
    this.onPhysics = options.onPhysics;
    this.inputProvider = options.input ?? null;
    this.canTickScene = options.canTickScene ?? (() => true);
    this.canTickActor = options.canTickActor ?? (() => true);
    this.componentHooksFor = options.componentHooksFor;
    this.sceneSubsystemHooksFor = options.sceneSubsystemHooksFor;
    this.canTickSceneSubsystem = options.canTickSceneSubsystem ?? (() => true);
    this.releaseChildren = options.releaseChildren;
  }

  setInputProvider(provider: WorldInputProvider | null): void {
    this.inputProvider = provider;
  }

  rngNextFloat(): number {
    return this.rng.nextFloat();
  }

  /**
   * Install the session Game Instance. Once `start()` has reached the Game
   * Instance's On Init, and until `end()`, a replacement ends the previous
   * instance (On End, after it is unlinked) and then runs the new one's On
   * Init, so every instance that inits also ends, once. Earlier (including
   * from a GameSubsystem's On Init) it only takes the place `start()` inits.
   */
  setGameInstance(instance: GameInstance): void {
    const previous = this.gameInstance;
    if (previous === instance) return;
    this.gameInstance = instance;
    if (!this.gameInstanceStarted || this.ended) return;
    previous?.callOnGameEnd();
    if (this.gameInstance === instance && !this.ended) instance.callOnCreation();
  }

  /**
   * Install the session's GameSubsystems, kept in class-id order. Must run
   * before `start()`: their On Init precedes the Game Instance's, which a late
   * install could no longer honour.
   */
  setGameSubsystems(subsystems: readonly GameSubsystem[]): void {
    if (this.started) {
      throw new Error("GameSubsystems must be installed before World.start()");
    }
    this.gameSubsystems = [...subsystems].sort((a, b) =>
      compareClassIds(a.classId, b.classId),
    );
  }

  getGameSubsystems(): readonly GameSubsystem[] {
    return this.gameSubsystems;
  }

  /**
   * SceneSubsystem classes every later main `createScene` instantiates, kept in
   * class-id order. Streamed sub-scenes and SceneLayers never create them.
   */
  setSceneSubsystemClasses(classIds: readonly string[]): void {
    this.sceneSubsystemClassIds = [...new Set(classIds)].sort(compareClassIds);
  }

  /** The current main Scene's SceneSubsystems (empty between scenes). */
  getSceneSubsystems(): readonly SceneSubsystem[] {
    return this.sceneSubsystems;
  }

  /**
   * Live (not ended) subsystems whose class isA `classId`: GameSubsystems, then
   * the current main Scene's SceneSubsystems, each in class-id order. The
   * first entry is the deterministic `Get` result; more than one is ambiguous.
   */
  findSubsystems(classId: string): Subsystem[] {
    return [...this.gameSubsystems, ...this.sceneSubsystems].filter(
      (subsystem) =>
        !subsystem.ended && this.classRegistry.isA(subsystem.classId, classId),
    );
  }

  /** Host notification: a streamed sub-scene became ready in the main scene. */
  notifyStreamedSceneLoaded(streamingActor: SceneStreamingActor, scene: Scene): void {
    for (const subsystem of this.liveSceneSubsystems()) {
      subsystem.callOnStreamedSceneLoaded(streamingActor, scene);
    }
  }

  /** Host notification: a streamed sub-scene was retired. */
  notifyStreamedSceneUnloaded(streamingActor: SceneStreamingActor, scene: Scene): void {
    for (const subsystem of this.liveSceneSubsystems()) {
      subsystem.callOnStreamedSceneUnloaded(streamingActor, scene);
    }
  }

  /**
   * Host notification: a world actor whose `onCreation` the host held back
   * enters play. SceneSubsystems created after its spawn commit hear Spawned
   * now; an actor they already heard about is not reported again.
   */
  notifyActorEnteringPlay(actor: Actor): void {
    if (actor.world === this && !actor.destroyed) this.announceSceneActor(actor);
  }

  /**
   * GameSubsystems' On Init (class-id order), then the Game Instance's. Never
   * after `end()`, including an `end()` from a GameSubsystem's On Init.
   */
  start(): void {
    if (this.started || this.ended) return;
    this.started = true;
    for (const subsystem of this.liveGameSubsystems()) subsystem.callOnCreation();
    if (this.ended) return;
    this.gameInstanceStarted = true;
    this.gameInstance?.callOnCreation();
  }

  /**
   * Scene exit, Game Instance On End, then GameSubsystems' On End in reverse.
   * Runs once: the World never ticks again, a tick in progress stops before
   * its next actor, component or phase, and later spawns are cancelled.
   */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.exitActiveScene();
    this.gameInstance?.callOnGameEnd();
    for (const subsystem of this.liveGameSubsystems().reverse()) {
      subsystem.callOnGameEnd();
    }
  }

  loadScene(sceneName: string): void {
    this.exitActiveScene();
    this.beginSceneLoad(sceneName);
    this.finishSceneLoad(sceneName);
  }

  beginSceneLoad(sceneName: string): void {
    this.sceneLoadGeneration++;
    this.loadingSceneName = sceneName;
    this.gameInstance?.callOnSceneStartLoading(sceneName);
    for (const subsystem of this.liveGameSubsystems()) {
      subsystem.callOnSceneStartLoading(sceneName);
    }
  }

  /**
   * Game Instance then GameSubsystems hear Finish Loading (and First Scene
   * Loaded once); the main Scene's SceneSubsystems hear Scene Loaded last.
   * A handler that loads another scene re-entrantly ends this announcement:
   * the replacement announces itself.
   */
  finishSceneLoad(sceneName: string): void {
    this.activeSceneName = sceneName;
    this.loadingSceneName = null;
    const scene = this.currentScene;
    const generation = ++this.sceneLoadGeneration;
    const current = () =>
      this.sceneLoadGeneration === generation && this.currentScene === scene;
    this.gameInstance?.callOnSceneFinishLoading(sceneName);
    for (const subsystem of this.liveGameSubsystems()) {
      if (!current()) return;
      subsystem.callOnSceneFinishLoading(sceneName);
    }
    if (!this.firstSceneLoaded && current()) {
      this.firstSceneLoaded = true;
      // Once per session, so every GameSubsystem hears it even after the Game
      // Instance's handler moved on to another scene.
      this.gameInstance?.callOnFirstSceneLoaded(sceneName);
      for (const subsystem of this.liveGameSubsystems()) {
        subsystem.callOnFirstSceneLoaded(sceneName);
      }
    }
    for (const subsystem of this.liveSceneSubsystems()) {
      if (!current()) return;
      subsystem.callOnSceneLoaded(sceneName);
    }
  }

  /**
   * Tear down the main Scene (SceneSubsystems' On End, then the Scene), then
   * the Game Instance and GameSubsystems hear Scene Exit.
   */
  exitActiveScene(): void {
    this.sceneLoadGeneration++;
    const name = this.activeSceneName ?? this.loadingSceneName;
    this.activeSceneName = null;
    this.loadingSceneName = null;
    this.clearCurrentScene();
    if (!name) return;
    this.gameInstance?.callOnSceneExit(name);
    for (const subsystem of this.liveGameSubsystems()) {
      subsystem.callOnSceneExit(name);
    }
  }

  private liveGameSubsystems(): GameSubsystem[] {
    return this.gameSubsystems.filter((subsystem) => !subsystem.ended);
  }

  private liveSceneSubsystems(): SceneSubsystem[] {
    return this.sceneSubsystems.filter((subsystem) => !subsystem.ended);
  }

  /** World (not SceneLayer overlay) actors are announced to SceneSubsystems. */
  private isWorldSceneActor(actor: Actor): boolean {
    return (
      actor.sceneLayerId == null &&
      !this.classRegistry.isA(actor.classId, "SceneLayerActor")
    );
  }

  /**
   * Scene Actor Spawned for the current SceneSubsystem generation, until the
   * actor is destroyed. A Spawned hook that installs a new main Scene leaves
   * the actor to that generation, which also hears it before its On Init.
   * That re-announcement happens once: a Scene its own hooks install treats
   * the actor as already present, so a hook that always replaces the Scene
   * still terminates.
   */
  private announceSceneActor(actor: Actor): void {
    if (!this.isWorldSceneActor(actor)) return;
    for (let round = 0; round < 2; round++) {
      if (
        actor.destroyed ||
        this.sceneSubsystems.length === 0 ||
        this.sceneSubsystemAudiences.has(actor)
      ) {
        return;
      }
      this.announceToSceneSubsystems(actor, (subsystem) =>
        subsystem.callOnSceneActorSpawned(actor),
      );
    }
  }

  /**
   * Deliver Spawned / Added to the live SceneSubsystems in order, recording
   * each one before its hook. Delivery stops once the object is destroyed or
   * the generation changes, so Destroyed / Removed reach exactly the
   * subsystems that heard the arrival.
   */
  private announceToSceneSubsystems(
    object: Actor | SceneLayer,
    announce: (subsystem: SceneSubsystem) => void,
  ): void {
    const audiences = this.sceneSubsystemAudiences;
    const audience: SceneSubsystem[] = [];
    audiences.set(object, audience);
    for (const subsystem of this.liveSceneSubsystems()) {
      if (object.destroyed || audiences !== this.sceneSubsystemAudiences) return;
      audience.push(subsystem);
      announce(subsystem);
    }
  }

  /** Remove and return the subsystems that heard this object arrive. */
  private takeSceneSubsystemAudience(object: Actor | SceneLayer): readonly SceneSubsystem[] {
    const audience = this.sceneSubsystemAudiences.get(object);
    if (!audience) return [];
    this.sceneSubsystemAudiences.delete(object);
    return audience;
  }

  /**
   * Queue actor for spawn; applied after the current phase / at end of tick.
   * Throws `DuplicateActorGuidError` when its guid is live or already queued.
   */
  spawnActor(actor: Actor): Actor {
    this.queueSpawn(actor);
    return actor;
  }

  /** Immediately spawn if not mid-tick; otherwise queues like `spawnActor`. */
  spawnActorNow(actor: Actor): Actor {
    if (this.ticking) {
      this.queueSpawn(actor);
      return actor;
    }
    this.assertGuidAvailable(actor);
    this.commitSpawn(actor);
    return actor;
  }

  /**
   * Two live actors never share a guid. An actor queued for destruction stays
   * live until that destruction commits and a queued spawn reserves its guid,
   * so a replacement spawns only after its predecessor's destruction commits.
   */
  private assertGuidAvailable(actor: Actor): void {
    const live = this.actorsByGuid.get(actor.guid);
    if (live) throw new DuplicateActorGuidError(actor, live);
    if (this.pendingSpawnGuids.has(actor.guid)) throw new DuplicateActorGuidError(actor, null);
  }

  private queueSpawn(actor: Actor): void {
    this.assertGuidAvailable(actor);
    this.pendingSpawnGuids.add(actor.guid);
    this.pendingSpawn.push(actor);
  }

  destroyActor(guid: Guid): void {
    const actor = this.actorsByGuid.get(guid);
    if (actor) actor.destroyQueued = true;
    this.pendingDestroy.push(guid);
  }

  /**
   * Destroy this actor object, or cancel its unspawned preparation. Unlike
   * `destroyActor(guid)`, a stale cleanup never reaches a successor that
   * reuses the guid after this actor left.
   */
  destroyActorInstance(actor: Actor): void {
    if (actor.world === this) {
      actor.destroyQueued = true;
      this.pendingDestroy.push(actor);
      return;
    }
    if (actor.world || actor.destroyed) return;
    const pending = this.pendingSpawn.indexOf(actor, this.spawnCursor);
    if (pending >= 0) {
      this.pendingSpawn.splice(pending, 1);
      this.pendingSpawnGuids.delete(actor.guid);
    }
    this.discardUnspawned(actor);
  }

  /** How many actors have entered this World so far: unchanged, no queued spawn has been committed. */
  get spawnedActors(): number {
    return this.spawnCount;
  }

  /** Whether `actor` waits in the spawn queue: spawned during a tick phase and not committed yet. */
  isSpawnQueued(actor: Actor): boolean {
    return !actor.destroyed && actor.world === null && this.pendingSpawnGuids.has(actor.guid) &&
      this.pendingSpawn.indexOf(actor, this.spawnCursor) >= 0;
  }

  /** An unspawned actor never received creation hooks and has no live world. */
  private discardUnspawned(actor: Actor): void {
    for (const component of actor.components) {
      component.destroyed = true;
      component.owner = null;
    }
    actor.components.length = 0;
    actor.destroyed = true;
  }

  getActors(): readonly Actor[] {
    return this.liveActors();
  }

  /** The actor list without removed actors; reassigns dense spawn indices after a removal. */
  private liveActors(): Actor[] {
    if (this.removedActors.size > 0) this.compactActors();
    return this.actors;
  }

  private compactActors(): void {
    const actors = this.actors;
    const removed = this.removedActors;
    let kept = this.firstRemovedIndex;
    for (let i = kept; i < actors.length; i++) {
      const actor = actors[i]!;
      if (removed.has(actor)) continue;
      actor.spawnIndex = kept;
      actors[kept++] = actor;
    }
    actors.length = kept;
    removed.clear();
    this.firstRemovedIndex = Number.POSITIVE_INFINITY;
  }

  getSceneLayers(): readonly SceneLayer[] {
    return this.sceneLayers;
  }

  findSceneLayer(guid: Guid): SceneLayer | undefined {
    return this.sceneLayers.find((layer) => layer.guid === guid);
  }

  createSceneLayer(options: {
    classId?: string;
    guid?: Guid;
    assetGuid: string;
    assetName?: string;
    zOrder: number;
    ownerSceneGuid?: string | null;
    canvas?: import("@haptic/core").SceneLayerCanvasDesign;
    cameraLocation?: readonly [number, number] | null;
    tickOnPause?: boolean;
    ownerComponent?: import("./objects").ActorComponent | null;
    variables?: Record<string, unknown>;
    hooks?: LifecycleHooks;
  }): SceneLayer {
    const layer = new SceneLayer({
      ...options,
      guidFactory: this.guidFactory,
    });
    layer.createdOrder = this.sceneLayerCount++;
    // Destruction and actor ownership go by guid, so two live layers never share one.
    if (this.findSceneLayer(layer.guid)) {
      throw new Error(`Cannot create SceneLayer "${layer.guid}": a live SceneLayer already uses this guid.`);
    }
    this.sceneLayers.push(layer);
    layer.callOnCreation();
    // A Layer Component's hosted layer is the component's, never announced as a Scene's layer.
    if (!layer.destroyed && !layer.ownerComponent && this.sceneSubsystems.length > 0) {
      this.announceToSceneSubsystems(layer, (subsystem) =>
        subsystem.callOnSceneLayerAdded(layer),
      );
    }
    return layer;
  }

  destroySceneLayer(guid: Guid): void {
    const index = this.sceneLayers.findIndex((layer) => layer.guid === guid);
    if (index < 0) return;
    const layer = this.sceneLayers[index]!;
    this.sceneLayers.splice(index, 1);
    // Spawns still queued for this layer are cancelled, never committed into it.
    for (const actor of this.pendingSpawn.slice(this.spawnCursor)) {
      if (actor.sceneLayerId === guid) this.destroyActorInstance(actor);
    }
    // Unlinked but intact: re-entrant destruction of this layer is a no-op.
    for (const subsystem of this.takeSceneSubsystemAudience(layer)) {
      subsystem.callOnSceneLayerRemoved(layer);
    }
    for (const actor of [...this.liveActors()]) {
      if (actor.sceneLayerId === guid) {
        this.commitDestroy(actor);
      }
    }
    this.destroyCount++;
    // As an actor's: flagged once its hook returned, so cleanup reads the layer as valid.
    layer.callOnDestroyed();
    layer.destroyed = true;
  }

  createScene(options: {
    classId?: string;
    guid?: Guid;
    assetGuid: string;
    sceneName: string;
    postProcessStack?: ScenePostProcessEntry[];
    cameraLocation?: readonly [number, number] | null;
    variables?: Record<string, unknown>;
    hooks?: LifecycleHooks;
  }): Scene {
    if (this.replacingScene || this.ended) {
      // Requested by a hook while this World retires the current Scene for
      // another createScene (that outer request wins), or once the session
      // ended: this Scene never becomes current, creates no SceneSubsystems
      // and runs no hooks, so replacement terminates and nothing outlives End.
      const superseded = new Scene({ ...options, guidFactory: this.guidFactory });
      superseded.destroyed = true;
      return superseded;
    }
    this.replacingScene = true;
    try {
      this.clearCurrentScene();
    } finally {
      this.replacingScene = false;
    }
    const scene = new Scene({
      ...options,
      guidFactory: this.guidFactory,
    });
    this.currentScene = scene;
    this.markStructureChanged();
    scene.callOnCreation();
    if (this.currentScene === scene) this.createSceneSubsystems(scene);
    return scene;
  }

  /**
   * Every SceneSubsystem is constructed (and findable) before the first On
   * Init runs; On Init then runs in class-id order before any actor spawns.
   */
  private createSceneSubsystems(scene: Scene): void {
    const creation = ++this.mainSceneCreations;
    this.sceneSubsystemAudiences = new WeakMap();
    if (this.sceneSubsystemClassIds.length === 0) return;
    const subsystems = this.sceneSubsystemClassIds.map((classId) => {
      const defaults = this.classDefaults(classId, {});
      return new SceneSubsystem({
        classId,
        guid: sceneSubsystemGuid(classId, creation),
        scene,
        variables: defaults.variables,
        implementedInterfaces: defaults.implementedInterfaces,
        hooks: this.sceneSubsystemHooksFor?.(classId),
      });
    });
    this.sceneSubsystems = subsystems;
    for (const subsystem of subsystems) {
      if (!subsystem.ended) subsystem.callOnCreation();
    }
  }

  /**
   * The one place every main-Scene exit passes through (scene change, failed
   * realization, `end()`, direct `createScene` replacement): SceneSubsystems'
   * On End in reverse order while the Scene is still current, then the Scene.
   */
  private clearCurrentScene(): void {
    const scene = this.currentScene;
    const subsystems = this.sceneSubsystems;
    for (let index = subsystems.length - 1; index >= 0; index--) {
      subsystems[index]!.callOnEnd();
    }
    // An On End hook may have changed scene re-entrantly: only clear the slots
    // this call still owns, never the replacement scene or its subsystems.
    if (this.sceneSubsystems === subsystems) this.sceneSubsystems = [];
    if (!scene) return;
    if (this.currentScene === scene) this.currentScene = null;
    if (scene.destroyed) return;
    // No longer current, so a scene change its hook asks for never ends it twice; flagged once the hook returned.
    scene.callOnDestroyed();
    scene.destroyed = true;
  }

  /** The live actor with this guid, including one queued for destruction. */
  findActor(guid: Guid): Actor | undefined {
    return this.actorsByGuid.get(guid);
  }

  /**
   * Every live actor by guid, as `findActor` answers, kept current by spawn and
   * destroy commits and iterating in spawn order. A live view: never copy it per call.
   */
  liveActorsByGuid(): ReadonlyMap<Guid, Actor> {
    return this.actorsByGuid;
  }

  /** Live direct children whose `parentId` variable points to `parentGuid`. */
  getChildren(parentGuid: Guid): ReadonlySet<Actor> | undefined {
    return this.childrenByParentGuid.get(parentGuid);
  }

  /** Register a passive change observer; returns an unsubscribe callback. */
  addChangeObserver(observer: WorldChangeObserver): () => void {
    if (!this.changeObservers.includes(observer)) {
      this.changeObservers.push(observer);
      if (observer.onActorVariableChanged) {
        if (observer.variableKeys === undefined) {
          this.wildcardVariableObservers.push(observer);
        } else {
          for (const key of observer.variableKeys) {
            let list = this.keyedVariableObservers.get(key);
            if (!list) {
              list = [];
              this.keyedVariableObservers.set(key, list);
            }
            list.push(observer);
          }
        }
      }
    }
    return () => {
      const index = this.changeObservers.indexOf(observer);
      if (index >= 0) {
        this.changeObservers.splice(index, 1);
        if (observer.onActorVariableChanged) {
          if (observer.variableKeys === undefined) {
            const wi = this.wildcardVariableObservers.indexOf(observer);
            if (wi >= 0) this.wildcardVariableObservers.splice(wi, 1);
          } else {
            for (const key of observer.variableKeys) {
              const list = this.keyedVariableObservers.get(key);
              if (!list) continue;
              const ki = list.indexOf(observer);
              if (ki >= 0) list.splice(ki, 1);
              if (list.length === 0) this.keyedVariableObservers.delete(key);
            }
          }
        }
      }
    };
  }

  /**
   * Register a callback told of every structure change with the actor it is about (null: anything may have changed).
   * It runs while the change is being made, so it only notes the actor and reads the World later. Returns an
   * unsubscribe callback.
   */
  addStructureObserver(observer: (actor: Actor | null) => void): () => void {
    this.structureObservers.push(observer);
    return () => {
      const index = this.structureObservers.indexOf(observer);
      if (index >= 0) this.structureObservers.splice(index, 1);
    };
  }

  private parentGuidOf(actor: Actor): Guid | null {
    const raw = actor.variables.get("parentId");
    return typeof raw === "string" && raw.length > 0 ? raw : null;
  }

  private linkChild(parentGuid: Guid, child: Actor): void {
    let children = this.childrenByParentGuid.get(parentGuid);
    if (!children) {
      children = new Set();
      this.childrenByParentGuid.set(parentGuid, children);
    }
    children.add(child);
  }

  private unlinkChild(parentGuid: Guid, child: Actor): void {
    const children = this.childrenByParentGuid.get(parentGuid);
    if (!children) return;
    children.delete(child);
    if (children.size === 0) this.childrenByParentGuid.delete(parentGuid);
  }

  noteActorParentChanged(
    actor: Actor,
    previousParentGuid: Guid | null,
    nextParentGuid: Guid | null,
  ): void {
    if (previousParentGuid !== null) this.unlinkChild(previousParentGuid, actor);
    if (nextParentGuid !== null) this.linkChild(nextParentGuid, actor);
    this.markStructureChanged(actor);
    for (let i = 0; i < this.changeObservers.length; i++) {
      this.changeObservers[i]!.onActorParentChanged?.(actor, previousParentGuid, nextParentGuid);
    }
  }

  noteActorTransformChanged(actor: Actor, source: TransformChangeSource): void {
    for (let i = 0; i < this.changeObservers.length; i++) {
      this.changeObservers[i]!.onActorTransformChanged?.(actor, source);
    }
  }

  noteActorVariableChanged(actor: Actor, name: string | null): void {
    if (name === null) {
      this.actorNameRevision++;
      for (let i = 0; i < this.changeObservers.length; i++) {
        this.changeObservers[i]!.onActorVariableChanged?.(actor, null);
      }
      return;
    }
    if (name === "name") this.actorNameRevision++;
    const wildcards = this.wildcardVariableObservers;
    for (let i = 0; i < wildcards.length; i++) {
      wildcards[i]!.onActorVariableChanged!(actor, name);
    }
    const keyed = this.keyedVariableObservers.get(name);
    if (keyed !== undefined) {
      for (let i = 0; i < keyed.length; i++) {
        keyed[i]!.onActorVariableChanged!(actor, name);
      }
    }
  }

  noteActorComponentChanged(
    actor: Actor,
    component: ActorComponent,
    kind: ComponentChangeKind,
  ): void {
    if (kind === "attached" && component.hasTickHook && this.findActor(actor.guid) === actor) {
      this.registerTickHookComponentActor(actor);
    }
    for (let i = 0; i < this.changeObservers.length; i++) {
      this.changeObservers[i]!.onActorComponentChanged?.(actor, component, kind);
    }
  }

  noteActorLayerChanged(
    actor: Actor,
    previousLayerId: Guid | null,
    nextLayerId: Guid | null,
  ): void {
    // Also when it left its layer, which its own `sceneLayerId` no longer shows.
    this.layerStructureRevision++;
    this.markStructureChanged(actor);
    for (let i = 0; i < this.changeObservers.length; i++) {
      this.changeObservers[i]!.onActorLayerChanged?.(actor, previousLayerId, nextLayerId);
    }
  }

  private commitSpawn(actor: Actor): void {
    if (actor.destroyed) return;
    // Nothing begins play once the session ended: the spawn is cancelled.
    if (this.ended) {
      this.discardUnspawned(actor);
      return;
    }
    actor.world = this;
    const actors = this.liveActors();
    actor.spawnIndex = actors.length;
    actor.spawnOrder = this.spawnCount++;
    actors.push(actor);
    if (actor.hasTickHook) this.tickHookActors.push(actor);
    for (let i = 0; i < actor.components.length; i++) {
      if (actor.components[i]!.hasTickHook) {
        this.tickHookComponentActorSet.add(actor);
        this.tickHookComponentActors.push(actor);
        break;
      }
    }
    this.markStructureChanged(actor);
    this.actorsByGuid.set(actor.guid, actor);
    const parentGuid = this.parentGuidOf(actor);
    if (parentGuid !== null) this.linkChild(parentGuid, actor);
    for (let i = 0; i < this.changeObservers.length; i++) {
      this.changeObservers[i]!.onActorSpawned?.(actor);
    }
    this.announceSceneActor(actor);
    // A Spawned hook may have destroyed it already; it then never begins play.
    if (actor.destroyed) return;
    // Its components begin play before it does, as in Unreal Engine. A copy: a Begin Play may remove a component. One
    // added there began play as it was attached.
    for (const component of [...actor.components]) if (!component.destroyed) component.callOnCreation();
    if (!actor.destroyed) actor.callOnCreation();
  }

  /**
   * Drains both queues, including entries hooks enqueue meanwhile. Cursors live
   * on the World so a re-entrant flush consumes the same entries a nested
   * `shift()` would; a drained queue is truncated in place.
   */
  private flushDeferred(): void {
    while (
      this.spawnCursor < this.pendingSpawn.length ||
      this.destroyCursor < this.pendingDestroy.length
    ) {
      while (this.spawnCursor < this.pendingSpawn.length) {
        const actor = this.pendingSpawn[this.spawnCursor++]!;
        this.pendingSpawnGuids.delete(actor.guid);
        this.commitSpawn(actor);
      }
      this.pendingSpawn.length = 0;
      this.spawnCursor = 0;
      while (this.destroyCursor < this.pendingDestroy.length) {
        this.commitDestroy(this.pendingDestroy[this.destroyCursor++]!);
      }
      this.pendingDestroy.length = 0;
      this.destroyCursor = 0;
    }
  }

  /** O(1): removals keep positions until the next compaction reassigns every spawn index. */
  private actorIndex(actor: Actor): number {
    if (this.removedActors.has(actor)) return -1;
    const index = actor.spawnIndex;
    return this.actors[index] === actor ? index : this.actors.indexOf(actor);
  }

  private commitDestroy(target: Guid | Actor): void {
    const actor = typeof target === "string" ? this.findActor(target) : target;
    if (!actor) return;
    const index = this.actorIndex(actor);
    if (index < 0) return;
    const letGo = this.releaseChildren?.(actor);
    this.removedActors.add(actor);
    if (index < this.firstRemovedIndex) this.firstRemovedIndex = index;
    if (actor.hasTickHook) this.tickHookActorsDirty = true;
    if (this.tickHookComponentActorSet.delete(actor)) this.tickHookComponentActorsDirty = true;
    this.markStructureChanged(actor);
    this.actorsByGuid.delete(actor.guid);
    const parentGuid = this.parentGuidOf(actor);
    if (parentGuid !== null) this.unlinkChild(parentGuid, actor);
    // Unlinked but intact, before its own teardown; only to subsystems that heard it spawn.
    for (const subsystem of this.takeSceneSubsystemAudience(actor)) {
      subsystem.callOnSceneActorDestroyed(actor);
    }
    // Each component's hook, newest first, then the actor's, as before; none is flagged destroyed until every one
    // of them returned, so cleanup reads the actor and its components as valid. A Destroy Actor there finds the
    // actor already removed and does nothing.
    actor.destroying = true;
    const components = [...actor.components].reverse();
    const ending = components.filter((component) => !component.destroyed);
    for (const component of ending) component.callOnDestroyed();
    this.destroyCount++;
    actor.callOnDestroyed();
    // From here every reader sees the actor and its components destroyed.
    for (const component of ending) component.destroyed = true;
    actor.destroyed = true;
    actor.destroying = false;
    for (const component of components) component.owner = null;
    actor.components.length = 0;
    actor.world = null;
    for (let i = 0; i < this.changeObservers.length; i++) {
      this.changeObservers[i]!.onActorDestroyed?.(actor);
    }
    letGo?.();
    // Every hook and observer has run: a stale reference now keeps none of their state alive.
    for (const component of components) component.releaseState();
    actor.releaseState();
  }

  /**
   * One context per tick, shared by every phase: `dt` and the input provider
   * are fixed for the tick.
   */
  private tickContext(tickIndex: number): TickContext {
    return {
      dt: this.clock.dt,
      tickIndex,
      world: this,
      ...(this.inputProvider ?? {}),
    };
  }

  /** An actor ticks while the game is paused when it, or the Scene Layer it belongs to, has Tick on Pause. */
  ticksWhilePaused(actor: Actor): boolean {
    if (actor.tickOnPause) return true;
    return actor.sceneLayerId !== null && this.findSceneLayer(actor.sceneLayerId)?.tickOnPause === true;
  }

  /** What `actor` ticks with: null where the game's pause has stopped it. */
  private contextOf(actor: Actor, ctx: TickContext): TickContext | null {
    return !this.gamePaused || this.ticksWhilePaused(actor) ? ctx : this.stoppedCtx;
  }

  /** Scene work continues only while the session lives and the scene may tick. */
  private sceneTickable(): boolean {
    return !this.ended && this.canTickScene();
  }

  private runPhase(phase: TickPhase, ctx: TickContext): void {
    if (phase !== "gameInstance" && !this.canTickScene()) return;
    this.onPhase?.(phase, this.clock.dt, ctx.tickIndex);

    /** What does not tick on pause gets this. */
    const rest = this.gamePaused ? this.stoppedCtx : ctx;
    this.ticking = true;
    try {
      switch (phase) {
        case "gameInstance":
          if (this.gameInstance?.tickOnPause) this.gameInstance.callOnTick(ctx);
          else if (rest) this.gameInstance?.callOnTick(rest);
          if (!rest) break;
          liveInto(this.gameSubsystems, this.tickGameSubsystems);
          for (let index = 0; index < this.tickGameSubsystems.length; index += 1) {
            if (this.ended) break;
            this.tickGameSubsystems[index]!.callOnTick(rest);
          }
          break;
        case "sceneSubsystems":
          if (!rest) break;
          liveInto(this.sceneSubsystems, this.tickSceneSubsystems);
          for (let index = 0; index < this.tickSceneSubsystems.length; index += 1) {
            const subsystem = this.tickSceneSubsystems[index]!;
            if (!this.sceneTickable()) break;
            if (!subsystem.ended && this.canTickSceneSubsystem(subsystem)) {
              subsystem.callOnTick(rest);
            }
          }
          break;
        case "actors":
          this.tickActors(ctx);
          break;
        case "components":
          this.tickComponents(ctx);
          break;
        case "objects":
          if (rest) this.tickObjects(rest);
          break;
        case "physics":
          if (!this.gamePaused) this.onPhysics?.(ctx);
          break;
        // postPhysics has no built-in work; onPhase marks its boundary.
      }
    } finally {
      this.ticking = false;
      this.tickGameSubsystems.length = 0;
      this.tickSceneSubsystems.length = 0;
    }

    this.flushDeferred();
  }

  private registerTickHookComponentActor(actor: Actor): void {
    if (this.tickHookComponentActorSet.has(actor)) return;
    this.tickHookComponentActorSet.add(actor);
    const list = this.tickHookComponentActors;
    if (list.length === 0 || list[list.length - 1]!.spawnOrder < actor.spawnOrder) {
      list.push(actor);
      return;
    }
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid]!.spawnOrder < actor.spawnOrder) lo = mid + 1;
      else hi = mid;
    }
    list.splice(lo, 0, actor);
    // Keep active phase cursors pointing at the same actor when inserting at or before them.
    for (let depth = 0; depth < this.tickComponentIterationDepth; depth++) {
      if (lo <= this.tickComponentCursors[depth]!) this.tickComponentCursors[depth]!++;
    }
  }

  private compactTickList(list: Actor[]): void {
    let kept = 0;
    for (let i = 0; i < list.length; i++) {
      const actor = list[i]!;
      if (!actor.destroyed && !this.removedActors.has(actor)) list[kept++] = actor;
    }
    list.length = kept;
  }

  /**
   * Admission is checked right before each tick hook runs. Only actors with a
   * bound `onTick` hook are visited (`tickHookActors`, ascending `spawnOrder`).
   */
  private tickActors(ctx: TickContext): void {
    const list = this.tickHookActors;
    if (this.tickHookActorsDirty && this.tickActorIterationDepth === 0) {
      this.compactTickList(list);
      this.tickHookActorsDirty = false;
    }
    const depth = this.tickActorIterationDepth++;
    const iteration = (this.tickActorIterations[depth] ??= { list, length: 0 });
    iteration.list = list;
    iteration.length = list.length;
    try {
      for (let i = 0; i < iteration.length; i++) {
        const actor = iteration.list[i]!;
        if (!actor.ticks || !actor.tickEnabled || actor.destroyed) continue;
        const own = this.contextOf(actor, ctx);
        if (!own) continue;
        if (!this.sceneTickable()) break;
        if (this.canTickActor(actor)) actor.callOnTick(own);
      }
    } finally {
      iteration.list = list;
      this.tickActorIterationDepth--;
    }
  }

  /**
   * As `tickActors`, only actors with at least one component carrying a bound
   * `onTick` hook are visited (`tickHookComponentActors`, ascending `spawnOrder`).
   * Actors present when the phase started (`spawnOrder < phaseSpawnCutoff`) that
   * receive a ticking component before the loop reaches them still tick in order.
   */
  private tickComponents(ctx: TickContext): void {
    const list = this.tickHookComponentActors;
    if (this.tickHookComponentActorsDirty && this.tickComponentIterationDepth === 0) {
      this.compactTickList(list);
      this.tickHookComponentActorsDirty = false;
    }
    const phaseSpawnCutoff = this.spawnCount;
    const depth = this.tickComponentIterationDepth++;
    this.tickComponentCursors[depth] = 0;
    const scratch = (this.componentScratch[depth] ??= []);
    try {
      let tickable = true;
      for (; tickable && this.tickComponentCursors[depth]! < list.length; this.tickComponentCursors[depth]!++) {
        const actor = list[this.tickComponentCursors[depth]!]!;
        if (actor.spawnOrder >= phaseSpawnCutoff) break;
        if (actor.destroyed) continue;
        const own = this.contextOf(actor, ctx);
        if (!own) continue;
        const components = actor.components;
        const count = components.length;
        // No hook runs before the first ticking component, so the list is still as the actor started.
        let first = 0;
        while (first < count && !ticksNow(components[first]!)) first++;
        if (first === count) continue;
        for (let c = first; c < count; c++) scratch[c] = components[c];
        for (let c = first; c < count; c++) {
          const component = scratch[c]!;
          if (!ticksNow(component)) continue;
          if (!this.sceneTickable()) { tickable = false; break; }
          if (!this.canTickActor(actor)) break;
          component.callOnTick(own);
        }
      }
    } finally {
      scratch.fill(undefined);
      this.tickComponentIterationDepth--;
    }
  }

  /** Objects added while the phase runs tick from the next tick. */
  private tickObjects(ctx: TickContext): void {
    const list = this.tickingObjects;
    const count = list.length;
    let kept = 0;
    for (let i = 0; i < count; i++) {
      const object = list[i]!;
      if (object.destroyed) continue;
      list[kept++] = object;
      if (this.sceneTickable()) object.callOnTick(ctx);
    }
    // Entries appended by a Tick move down over the dropped ones.
    for (let i = count; i < list.length; i++) list[kept++] = list[i]!;
    list.length = kept;
  }

  /**
   * Run one tick and return its index, or -1 once `end()` has run (an ended
   * World never ticks). Throws when called from inside a tick: a nested tick
   * would advance the clock twice and commit spawns mid-phase.
   */
  tick(): number {
    if (this.tickInProgress) throw new Error("World.tick() is not re-entrant");
    if (!this.started) this.start();
    if (this.ended) return -1;
    this.tickInProgress = true;
    try {
      this.flushDeferred();
      const tickIndex = this.clock.advance();
      const ctx = this.tickContext(tickIndex);
      this.stoppedCtx = this.gamePaused && this.pauseBegins ? { ...ctx, inputOnly: true } : null;
      for (let phase = 0; phase < TICK_PHASES.length; phase += 1) {
        if (this.ended) break;
        this.runPhase(TICK_PHASES[phase]!, ctx);
      }
      return tickIndex;
    } finally {
      this.tickInProgress = false;
    }
  }

  /** Apply queued spawn/destroy immediately (scene swaps outside a tick). */
  flushPending(): void {
    this.flushDeferred();
  }

  createActor(options: {
    classId: string;
    guid?: Guid;
    variables?: Record<string, unknown>;
    hooks?: LifecycleHooks<Actor>;
    implementedInterfaces?: string[];
    transform?: ConstructorParameters<typeof Actor>[0]["transform"];
    sceneLayerId?: Guid | null;
    suppressedComponentSourceIds?: readonly string[];
  }): Actor {
    const defaults = this.classDefaults(options.classId, options);
    const ActorClass = this.classRegistry.isA(options.classId, "SceneStreamingActor")
      ? SceneStreamingActor
      : this.classRegistry.isA(options.classId, "SceneLayerActorSwitcher")
        ? SceneLayerActorSwitcher
        : Actor;
    return new ActorClass({
      ...options,
      variables: defaults.variables,
      implementedInterfaces: defaults.implementedInterfaces,
      guidFactory: this.guidFactory,
    });
  }

  createComponent(options: {
    classId: string;
    guid?: Guid;
    variables?: Record<string, unknown>;
    hooks?: LifecycleHooks<ActorComponent>;
    implementedInterfaces?: string[];
    assetGuid?: Guid | null;
    sourceId?: string | null;
    transform?: ConstructorParameters<typeof ActorComponent>[0]["transform"];
    parentId?: string | null;
    materialInstance?: ConstructorParameters<typeof ActorComponent>[0]["materialInstance"];
  }): ActorComponent {
    const defaults = this.classDefaults(options.classId, options);
    return new ActorComponent({
      ...options,
      hooks: options.hooks ?? this.componentHooksFor?.(options.classId),
      variables: defaults.variables,
      implementedInterfaces: defaults.implementedInterfaces,
      guidFactory: this.guidFactory,
    });
  }

  /**
   * Build a plain object with class defaults applied (Create Object). The
   * World does not keep it; `addTickingObject` ticks it in the Objects phase.
   */
  createObject(options: {
    classId: string;
    guid?: Guid;
    variables?: Record<string, unknown>;
    hooks?: LifecycleHooks;
    implementedInterfaces?: string[];
  }): EngineObject {
    const defaults = this.classDefaults(options.classId, options);
    return new EngineObject({
      ...options,
      variables: defaults.variables,
      implementedInterfaces: defaults.implementedInterfaces,
      guidFactory: this.guidFactory,
    });
  }

  /** Ticks `object` in the Objects phase, after components, until it is destroyed. */
  addTickingObject(object: EngineObject): void {
    if (!object.destroyed && !this.tickingObjects.includes(object)) this.tickingObjects.push(object);
  }

  createGameInstance(options: {
    classId: string;
    guid?: Guid;
    variables?: Record<string, unknown>;
    hooks?: GameInstanceHooks;
    implementedInterfaces?: string[];
  }): GameInstance {
    const defaults = this.classDefaults(options.classId, options);
    return new GameInstance({
      ...options,
      variables: defaults.variables,
      implementedInterfaces: defaults.implementedInterfaces,
      guidFactory: this.guidFactory,
    });
  }

  /**
   * Build (not install) a GameSubsystem with class defaults applied. The guid
   * defaults to `subsystem:<classId>` and never comes from the guid factory.
   */
  createGameSubsystem(options: {
    classId: string;
    guid?: Guid;
    variables?: Record<string, unknown>;
    hooks?: GameSubsystemHooks;
    implementedInterfaces?: string[];
  }): GameSubsystem {
    const defaults = this.classDefaults(options.classId, options);
    return new GameSubsystem({
      ...options,
      guid: options.guid ?? gameSubsystemGuid(options.classId),
      variables: defaults.variables,
      implementedInterfaces: defaults.implementedInterfaces,
    });
  }

  private classDefaults(
    classId: string,
    options: {
      variables?: Record<string, unknown>;
      implementedInterfaces?: string[];
    },
  ): {
    variables: Record<string, unknown>;
    implementedInterfaces: string[];
  } {
    const variables: Record<string, unknown> = {};
    for (const variable of this.classRegistry.inheritedVariables(classId)) {
      const value = hydrateClassVariableValue(variable);
      if (value !== undefined) {
        variables[variableKey(variable)] = value;
      }
    }
    Object.assign(variables, options.variables ?? {});
    const implementedInterfaces =
      options.implementedInterfaces ??
      this.classRegistry.inheritedInterfaces(classId);
    return { variables, implementedInterfaces };
  }
}
