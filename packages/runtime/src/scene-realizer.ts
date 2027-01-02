import type { CommandMessage } from "@haptic/bridge";
import { assertUniqueSceneActorIds, type SerializedActor, type SerializedScene } from "@haptic/core";
import { Actor, ActorComponent, hydrateScenePropertyReferences, type EngineObject, type LifecycleHooks, type Scene, type SceneLayer, type World } from "@haptic/object-model";
import { isInfiniteLoopError } from "@haptic/debugger";
import type { OwnerAdmission } from "./owner-admission";
import { callerSceneLayerId } from "./runtime-host-physics";
import type { RuntimeNavigation } from "./runtime-navigation";
import type { RuntimePhysicsWorlds } from "./runtime-physics-worlds";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { SceneLayers } from "./scene-layers";
import { SCENE_ACTORS_PROGRESS, SCENE_FILES_PROGRESS, sceneActorsProgress, sceneFilesProgress, sceneResourcesProgress } from "./scene-load-progress";
import { runSceneRealizationWork, sceneRealizationCancelled, waitForSceneWork, type CooperativeSceneLoadingOptions } from "./scene-realization-work";
import type { AcquireRuntimeScene, RuntimeSceneSource } from "./scene-source";
import type { ScriptHost } from "./script-host";

interface SceneDeparture {
  guid: string;
  sceneInstance: Scene | null;
  actors: Actor[];
  layers: SceneLayer[];
  sources?: RuntimeSceneSource[];
  /** Its objects are listed and being removed: nothing they spawn now would be. */
  retiring?: boolean;
}

interface SceneRealization {
  controller: AbortController;
  scene: SerializedScene | undefined;
  guid: string;
  loadId: number;
  actors: Actor[];
  layers: SceneLayer[];
  sceneInstance: Scene | null;
  promise: Promise<void> | null;
  finished: boolean;
  /** Its steps threw: the Scene never loads, and another request for it starts over. */
  failed: boolean;
  departure: SceneDeparture | null;
  painted: (() => void) | null;
  refreshNavigation: boolean;
}

interface SceneRealizerHost {
  world(): World;
  stopped(): boolean;
  frameId(): number;
  /** The main Scene document and guid the next realization loads. */
  playScene(): SerializedScene | undefined;
  playSceneGuid(): string;
  /** Change Scene commits: adopt the next Scene document, its scalability settings and guid, and drop camera possession. */
  enterScene(scene: SerializedScene, guid: string): void;
  /** The Scene begins: what its loading frames left of a physics step is no time of its own. */
  startPhysicsClock(): void;
  /** The Play scene library's Scene documents, by key. */
  sceneLibrary(): ReadonlyMap<string, SerializedScene>;
  sceneGuid(key: string): string;
  /** The session has a Scene under this guid or display name. */
  knowsScene(key: string): boolean;
  acquireScene(): AcquireRuntimeScene | undefined;
  cooperativeLoading(): CooperativeSceneLoadingOptions | null;
  /** Play boot loading holds a realized Scene's completion until it finishes. */
  bootLoading(): boolean;
  /** The host acknowledges model readiness itself (`notifyModelsReady`). */
  deferModelsReady(): boolean;
  /** The host acknowledges the loading paint itself (`notifyLoadingPainted`). */
  deferLoadingPaint(): boolean;
  /** Calls `expire` when the host's page has not answered in time (`LoadingDeadlines.start`); the result ends it. */
  loadingDeadline(expire: () => void): () => void;
  physics(): Pick<RuntimePhysicsWorlds, "kind" | "gravity" | "main" | "syncLayers" | "replacesNative" | "acquireNative" | "installScene" | "prepareScene">;
  navigation(): Pick<RuntimeNavigation, "needsInitialization" | "initialize" | "prepareScene" | "startGround" | "registerAgents" | "registerObstacles">;
  layers(): Pick<SceneLayers, "createSteps" | "ownedReady" | "leave">;
  scripts(): Pick<ScriptHost, "bindInterfaceHandlers">;
  /** Lifecycle of the Scene object's SceneScript (`Scene:<guid>`). */
  embeddedScriptHooks(): LifecycleHooks;
  /** Restart tile animation time and the infinite-loop guard, then start the World. */
  startWorld(): void;
  setWorldGravity(gravity: { x: number; y: number; z: number }): void;
  /** A Simulation records the first realized Scene as its starting scene. */
  recordSimulationStart(start: { sceneAssetGuid: string; sceneInstanceId: string; sceneLoadId: number }): void;
  /** Simulation Keep cannot retain a scene transition. */
  markSceneTransition(): void;
  createActor(serialized: SerializedActor): Actor | null;
  realizeActor(actor: Actor, checkpoint: () => void): void;
  breakParentCycles(actors: Iterable<Actor>): void;
  /** The authored opt-in camera possession, after every actor has spawned. */
  possessStartCamera(): void;
  publishSnapshot(): void;
  /** Paused until someone resumes the game. */
  heldByUser(): boolean;
  /** Tells the renderer where the Scene's Portals lead, before it prepares and shows its first frame. */
  announcePortals(): void;
  /** Streams in the Scenes whose Auto Load wants them from the start, while `active`; null when there are none. */
  loadNearScenes(active: () => boolean): Promise<void> | null;
  /** Remove an actor instance the way the driver removes any owned actor. */
  removeActor(actor: Actor): void;
  removeSceneLayer(layerGuid: string): void;
  releaseAssets(ownerGuid: string): void;
  /** Run every registered subsystem's `resetForSceneLoad`. */
  resetForSceneLoad(): void;
  /** Run teardown with the main Scene's SceneSubsystem notifications muted. */
  duringSceneTeardown(teardown: () => void): void;
  retireStreams(): void;
  /** A committed scene change refreshes the navigation and behaviour-tree debug views. */
  emitSceneDebug(): void;
  reportError(error: unknown): void;
  emit(command: CommandMessage): void;
}

/**
 * Main Scene realization and Change Scene: the in-flight realization (its
 * abort controller, acquired actors and layers, and the departing Scene's
 * objects and sources), immediate or cooperative steps (loading paint,
 * retirement, native physics and navigation preparation, then actors and
 * owned layers), failure and cancellation cleanup, the readiness latch until
 * the host presents the Scene, prepared Scene source ownership and the load id.
 * Registered last so Stop cancels the realization after every other subsystem.
 */
export class SceneRealizer implements RuntimeSubsystem {
  private activeSceneSource?: RuntimeSceneSource;
  /** The Scene source a Change Scene is waiting for: its Scene asset guid, its cancellation, the change it settles and how much of its files is here. */
  private pendingSceneSource?: { guid: string; controller: AbortController; change: Promise<void>; progress: number };
  private playWorldRealized = false;
  private sceneLoadingProgress = 1;
  private sceneLoadId = 0;
  private realization: SceneRealization | null = null;
  private sceneWorkBlocked = false;
  /** The loaded Scene whose world the host does not show yet; `ticked` once a tick has run it. */
  private beginning: { guid: string; sceneLoadId: number; ticked: boolean } | null = null;
  private completing = false;
  /** Play boot loading is releasing its Scene Layers; the main Scene completes after them. */
  private bootLayersReleasing = false;
  private sceneChangeId = 0;
  private pendingSceneFinish: {
    name: string;
    guid: string;
    sceneLoadId: number;
    presented: boolean;
    /** Scenes near the start camera are streamed in before the game begins: under way, or done. */
    nearScenes?: "loading" | "loaded";
  } | null = null;
  /** The realization Stop cancelled; its departing sources release with the session's. */
  private retiring: SceneRealization | null = null;
  private readonly admission: OwnerAdmission;
  private readonly host: SceneRealizerHost;

  constructor(admission: OwnerAdmission, host: SceneRealizerHost) {
    this.admission = admission;
    this.host = host;
  }

  /** Advances with every realization and on Stop. */
  get loadId(): number { return this.sceneLoadId; }
  /** Main Scene work holds the Scene's owners until the host presents it. */
  get blocked(): boolean { return this.sceneWorkBlocked; }
  /** From a Scene's load until its game has begun: the host shows neither its world nor the layers it owns. */
  get hidden(): boolean { return this.sceneWorkBlocked || this.beginning !== null; }
  /** The main Scene's load, or while a Change Scene waits for the next one's files, that load (`scene-load-progress.ts`). */
  get loadingProgress(): number {
    return this.pendingSceneSource ? sceneFilesProgress(this.pendingSceneSource.progress) : this.sceneLoadingProgress;
  }
  /** The current main Scene began realizing. */
  get realized(): boolean { return this.playWorldRealized; }
  /** A realization is in flight and has not finished its steps. */
  get realizing(): boolean { return this.realization !== null && !this.realization.finished; }
  /** The current realization finished its steps. */
  get realizationFinished(): boolean { return this.realization?.finished === true; }

  /** `owner` leaves with the Scene being retired: what it spawns as it dies would end up in the next one. */
  departing(owner: EngineObject | null | undefined): boolean {
    const departure = this.realization?.departure;
    if (!departure?.retiring) return false;
    const layerId = callerSceneLayerId(owner);
    return layerId ? departure.layers.some((layer) => layer.guid === layerId) : owner instanceof Actor || owner instanceof ActorComponent;
  }

  /** Stop begins: later scene changes are stale and a pending Scene source acquisition is aborted. */
  cancelSceneChange(): void {
    this.sceneChangeId++;
    this.pendingSceneSource?.controller.abort(sceneRealizationCancelled());
    this.pendingSceneSource = undefined;
  }

  /** Stop, phase 1: cancel the realization and clean up what it acquired. */
  cancelPending(): void {
    this.retiring = this.cancelRealization();
    this.sceneLoadId++;
    this.pendingSceneFinish = null;
    this.beginning = null;
  }

  /** Stop, after the World and scripts end: release the cancelled departure's and the active Scene's sources. */
  releaseSceneSources(): void {
    for (const source of this.retiring?.departure?.sources ?? []) source.release();
    this.retiring = null;
    this.activeSceneSource?.release();
    this.activeSceneSource = undefined;
  }

  /**
   * Play boot loading finished (native physics is installed). A realized main
   * Scene was announced (`sceneRealized`) when its steps ended, so the host's
   * readiness work overlapped the native boot; it completes now if the host has
   * presented it. `readyLayers` admits the Scene Layers the host presented
   * meanwhile, before the main Scene completes, as when boot held the Scene.
   */
  finishBootLoading(readyLayers: () => void): void {
    this.bootLayersReleasing = true;
    try { readyLayers(); } finally { this.bootLayersReleasing = false; }
    const work = this.realization;
    if (!work?.finished) return;
    this.checkRealization(work);
    // Game Instance may have changed poses or created actors during native boot.
    this.host.publishSnapshot();
    this.checkRealization(work);
    this.tryCompleteSceneLoad();
  }

  private *spawnOwnedSceneLayers(work: SceneRealization): Generator<void, void, unknown> {
    const owned = { check: () => this.checkRealization(work), layers: work.layers, actors: work.actors };
    for (const entry of work.scene?.settings.sceneLayers ?? []) {
      this.checkRealization(work);
      if (entry.enabled) {
        yield* this.host.layers().createSteps(entry.assetGuid, entry.zOrder, work.guid, owned);
      }
      yield;
    }
  }

  private checkRealization(work: SceneRealization): void {
    work.controller.signal.throwIfAborted();
    if (this.host.stopped() || this.realization !== work) throw sceneRealizationCancelled();
  }

  /** Clean up only objects acquired by this preparation, including unspawned actors. */
  private cancelRealization(cleanup = true): SceneRealization | null {
    const work = this.realization;
    if (!work) return null;
    this.realization = null;
    work.controller.abort(sceneRealizationCancelled());
    if (work.finished || !cleanup) return work;
    const world = this.host.world();
    for (const actor of work.departure?.actors ?? []) this.host.removeActor(actor);
    for (const layer of work.departure?.layers ?? []) {
      if (world.findSceneLayer(layer.guid) === layer) this.host.removeSceneLayer(layer.guid);
    }
    for (const actor of work.actors) this.host.removeActor(actor);
    for (const layer of work.layers) {
      if (world.findSceneLayer(layer.guid) === layer) this.host.removeSceneLayer(layer.guid);
    }
    world.flushPending();
    return work;
  }

  realizePlayWorld(): void | Promise<void> {
    if (this.host.stopped()) {
      if (this.host.cooperativeLoading()) return Promise.reject(sceneRealizationCancelled());
      return;
    }
    if (!this.playWorldRealized) this.beginSceneRealization();
    if (this.host.cooperativeLoading() || this.realization?.promise) return this.waitForSceneRealization();
  }

  /** Follow a replacement begun by Game Instance while the boot caller awaits. */
  private async waitForSceneRealization(): Promise<void> {
    while (true) {
      const work = this.realization;
      if (!work || this.host.stopped()) throw sceneRealizationCancelled();
      try {
        await work.promise;
      } catch (error) {
        if (this.realization === work || this.host.stopped()) throw error;
        continue;
      }
      if (this.realization === work) return;
    }
  }

  private beginSceneRealization(departure: SceneDeparture | null = null): void {
    const changeId = this.sceneChangeId;
    const previous = this.cancelRealization(false);
    if (this.host.stopped() || this.sceneChangeId !== changeId) return;
    if (previous && !previous.finished) {
      departure ??= { guid: previous.guid, sceneInstance: previous.sceneInstance, actors: [], layers: [] };
      departure.actors = [...new Set([...departure.actors, ...previous.actors, ...(previous.departure?.actors ?? [])])];
      departure.layers = [...new Set([...departure.layers, ...previous.layers, ...(previous.departure?.layers ?? [])])];
      departure.sources = [...new Set([...(departure.sources ?? []), ...(previous.departure?.sources ?? [])])];
    }
    this.playWorldRealized = true;
    this.sceneWorkBlocked = true;
    this.pendingSceneFinish = null;
    const work: SceneRealization = {
      controller: new AbortController(), scene: this.host.playScene(), guid: this.host.playSceneGuid(),
      loadId: ++this.sceneLoadId, actors: [], layers: [], sceneInstance: null,
      promise: null, finished: false, failed: false, departure, painted: null,
      refreshNavigation: departure !== null,
    };
    this.realization = work;
    // The files of a Scene acquired for this load took the first part.
    this.sceneLoadingProgress = this.activeSceneSource ? SCENE_FILES_PROGRESS : 0;
    const steps = this.realizeSceneSteps(work);
    const retirement = this.retireSceneSteps(work);
    const nextKind = work.scene?.settings.physicsWorld ?? this.host.physics().kind;
    const replaceNative = this.host.physics().replacesNative(nextKind);
    const initializeNavigation = this.host.navigation().needsInitialization(work.guid);
    if (this.host.cooperativeLoading() || replaceNative || initializeNavigation) {
      work.promise = Promise.resolve().then(async () => {
        await this.prepareSceneLoading(work);
        await runSceneRealizationWork(retirement, work.controller.signal, this.host.cooperativeLoading() ?? {});
        if (this.host.physics().replacesNative(nextKind)) {
          const gravity = work.scene?.settings.gravity ?? this.host.physics().gravity;
          const acquisition = this.host.physics().acquireNative(nextKind, gravity).then((backend) => {
            try { this.checkRealization(work); } catch (error) { backend.dispose(); throw error; }
            return backend;
          });
          const backend = await waitForSceneWork(acquisition, work.controller.signal);
          this.host.physics().installScene(backend, () => this.checkRealization(work));
        }
        if (initializeNavigation) {
          await waitForSceneWork(this.host.navigation().initialize(work.guid, work.scene, (expire) => this.host.loadingDeadline(expire)), work.controller.signal);
        }
        this.prepareSceneBackends(work);
        await runSceneRealizationWork(steps, work.controller.signal, this.host.cooperativeLoading() ?? {});
      }).catch((error: unknown) => {
        this.failRealization(work);
        throw error;
      });
      // Scene changes from scripts have no awaiting caller. Keep the failure
      // observable to boot waiters and report it once when it is still current.
      void work.promise.catch((error: unknown) => {
        if (this.realization === work && !work.controller.signal.aborted) {
          this.host.emit({ type: "sceneLoadFailed", sceneAssetGuid: work.guid, sceneLoadId: work.loadId,
            message: error instanceof Error ? error.message : String(error) });
          this.host.reportError(error);
        }
      });
      return;
    }
    try {
      while (!retirement.next().done) { /* Retire before replacing native ownership. */ }
      this.prepareSceneBackends(work);
      while (!steps.next().done) { /* Immediate consumers retain synchronous ordering. */ }
    } catch (error) {
      this.failRealization(work);
      if (!isInfiniteLoopError(error) && !work.controller.signal.aborted) throw error;
    } finally {
      retirement.return();
      steps.return();
    }
  }

  private prepareSceneBackends(work: SceneRealization): void {
    this.checkRealization(work);
    this.host.physics().prepareScene(work.scene?.settings, () => this.checkRealization(work));
    this.host.navigation().prepareScene(work.guid, work.refreshNavigation);
  }

  private async prepareSceneLoading(work: SceneRealization): Promise<void> {
    this.checkRealization(work);
    // The first Scene of a session departs from nothing: no Scene, layer or
    // authored loading screen is shown yet, so there is nothing to hide before
    // realizing. The host begins its loading transaction at `activeScene`.
    if (!work.departure) return;
    let endDeadline = () => {};
    const painted = this.host.deferLoadingPaint() ? new Promise<void>((resolve, reject) => {
      work.painted = resolve;
      endDeadline = this.host.loadingDeadline(() => reject(new Error("Scene Loading did not paint before the loading deadline.")));
    }) : Promise.resolve();
    try {
      // Install the latch before emitting: the in-process host can acknowledge immediately.
      this.host.emit({ type: "sceneLoading", sceneAssetGuid: work.guid, sceneLoadId: work.loadId });
      await waitForSceneWork(painted, work.controller.signal);
      this.checkRealization(work);
    } finally {
      endDeadline();
      work.painted = null;
    }
  }

  notifyLoadingPainted(sceneAssetGuid: string, sceneLoadId: number): void {
    const work = this.realization;
    if (this.host.stopped() || !work || work.controller.signal.aborted || work.guid !== sceneAssetGuid || work.loadId !== sceneLoadId) return;
    work.painted?.();
  }

  private *retireSceneSteps(work: SceneRealization): Generator<void, void, unknown> {
    const departure = work.departure;
    if (!departure) return;
    if (departure.sceneInstance) this.host.releaseAssets(departure.sceneInstance.guid);
    const checkpoint = () => this.checkRealization(work);
    checkpoint();
    const world = this.host.world();
    if (world.currentScene === departure.sceneInstance) world.exitActiveScene();
    checkpoint();
    // Exit hooks can add objects to the departing Scene. Retain exact identities
    // so cancellation and a reentrant same-guid replacement cannot erase each other.
    departure.layers = [...new Set([...departure.layers, ...world.getSceneLayers().filter((layer) => layer.ownerSceneGuid === departure.guid)])];
    const departingLayers = new Set(departure.layers.map((layer) => layer.guid));
    departure.actors = [...new Set([...departure.actors, ...world.getActors().filter((actor) => !actor.sceneLayerId || departingLayers.has(actor.sceneLayerId))])];
    departure.retiring = true;
    // Ticks fall between the removals below: a layer that still ran would find its own actors gone.
    for (const layer of departure.layers) this.host.layers().leave(layer);
    for (const actor of departure.actors) {
      checkpoint();
      this.host.removeActor(actor);
      world.flushPending();
      checkpoint();
      yield;
    }
    for (const layer of departure.layers) {
      checkpoint();
      if (world.findSceneLayer(layer.guid) === layer) this.host.removeSceneLayer(layer.guid);
      checkpoint();
      yield;
    }
    // Prune native bodies before new objects can reuse a departing guid. Global
    // SceneLayers remain in the World, retaining their bodies and motion.
    this.host.physics().main.syncFromWorld(world);
    checkpoint();
    this.host.physics().syncLayers();
    checkpoint();
    // Actor removal releases only departing animation/BT state. Retained layers
    // continue from their existing graph state while the world is replaced.
    this.host.resetForSceneLoad();
    for (const source of departure.sources ?? []) source.release();
    departure.sources = undefined;
    work.departure = null;
  }

  private failRealization(work: SceneRealization): void {
    if (this.realization !== work) return;
    work.failed = true;
    // Keep the failed promise/gate attached: a later ready acknowledgement must
    // never turn a partial scene into a successful load.
    this.pendingSceneFinish = null;
    const world = this.host.world();
    // Objects leave before the Scene exits (its SceneSubsystems' On End), silently.
    this.host.duringSceneTeardown(() => {
      for (const actor of work.departure?.actors ?? []) this.host.removeActor(actor);
      for (const layer of work.departure?.layers ?? []) {
        if (world.findSceneLayer(layer.guid) === layer) this.host.removeSceneLayer(layer.guid);
      }
      for (const actor of work.actors) this.host.removeActor(actor);
      for (const layer of work.layers) {
        if (world.findSceneLayer(layer.guid) === layer) this.host.removeSceneLayer(layer.guid);
      }
      world.flushPending();
    });
    if (world.currentScene === work.sceneInstance) world.exitActiveScene();
    for (const source of work.departure?.sources ?? []) source.release();
    if (work.departure) work.departure.sources = undefined;
    this.activeSceneSource?.release();
    this.activeSceneSource = undefined;
  }

  private *realizeSceneSteps(work: SceneRealization): Generator<void, void, unknown> {
    const checkpoint = () => this.checkRealization(work);
    checkpoint();
    this.host.startWorld();
    checkpoint();
    const world = this.host.world();
    const { scene, guid, loadId } = work;
    const name = typeof scene?.name === "string" && scene.name.trim() ? scene.name : guid;
    if (scene) {
      // Scene actor ids become live guids; a repeated id is rejected before any object exists.
      assertUniqueSceneActorIds(scene.actors, name);
      world.beginSceneLoad(name);
      checkpoint();
      const authoredGravity = scene.settings?.gravity;
      const gravity = {
        x: Number(authoredGravity?.[0] ?? this.host.physics().gravity[0]),
        y: Number(authoredGravity?.[1] ?? this.host.physics().gravity[1]),
        z: Number(authoredGravity?.[2] ?? this.host.physics().gravity[2]),
      };
      this.host.setWorldGravity(gravity);
      // The Scene object runs its SceneScript: Begin Play once the Scene is ready.
      work.sceneInstance = world.createScene({ assetGuid: guid, sceneName: name,
        postProcessStack: scene.settings.postProcessStack, cameraLocation: scene.settings.cameraLocation2D,
        variables: { gravity }, hooks: this.host.embeddedScriptHooks() });
      this.host.recordSimulationStart({ sceneAssetGuid: guid, sceneInstanceId: work.sceneInstance.guid, sceneLoadId: loadId });
      checkpoint();
      this.host.emit({ type: "activeScene", sceneAssetGuid: guid, sceneLoadId: loadId });
      this.host.emit({ type: "sceneCamera", camera: { ...work.sceneInstance.camera.state }, bounds: { ...scene.settings.cameraBounds2D }, poseTimeMs: 0 });
      checkpoint();
      for (const serialized of scene.actors) {
        checkpoint();
        const actor = this.host.createActor(serialized);
        if (actor) work.actors.push(actor);
        yield;
      }
      hydrateScenePropertyReferences(work.actors);
      let realized = 0;
      for (const actor of work.actors) {
        checkpoint();
        this.host.scripts().bindInterfaceHandlers(actor);
        this.host.realizeActor(actor, checkpoint);
        checkpoint();
        this.sceneLoadingProgress = sceneActorsProgress(++realized, work.actors.length);
        yield;
      }
      this.host.breakParentCycles(work.actors);
      this.sceneLoadingProgress = SCENE_ACTORS_PROGRESS;
    }
    checkpoint();
    for (const ground = this.host.navigation().startGround(); !ground.next().done;) {
      checkpoint();
      yield;
    }
    this.host.navigation().registerAgents();
    this.host.navigation().registerObstacles();
    this.host.possessStartCamera();
    checkpoint();
    yield* this.spawnOwnedSceneLayers(work);
    checkpoint();
    // All actors, anchors, and renderer assignments precede the readiness latch.
    world.flushPending();
    checkpoint();
    this.host.announcePortals();
    this.host.publishSnapshot();
    checkpoint();
    work.finished = true;
    // During Play boot the Scene is announced now, so host readiness (models,
    // textures, shader warm-up, first frame) overlaps the native physics load;
    // `tryCompleteSceneLoad` holds its completion until boot loading finishes.
    if (scene) this.finishOrDeferSceneLoad(name, guid, loadId);
    else this.sceneWorkBlocked = false;
  }

  /**
   * The load of the Scene `guid` already under way, for a request that asks for it again: its files are being fetched,
   * or it is being realized and not presented yet, which the Game Instance ticks through. Restarting it would never
   * finish for a caller that asks again before it is ready, such as a script on Tick. Null when no such load is.
   */
  private joinSceneLoad(guid: string): Promise<void> | null {
    const pending = this.pendingSceneSource;
    if (pending?.guid === guid) return pending.change;
    const work = this.realization;
    if (!work || work.failed || work.guid !== guid || (work.finished && !this.pendingSceneFinish)) return null;
    // The latest request wins over a fetch of another Scene.
    pending?.controller.abort(sceneRealizationCancelled());
    this.pendingSceneSource = undefined;
    const loading = this.waitForSceneRealization();
    void loading.catch(() => { /* The request that began the load reports its failure. */ });
    return loading;
  }

  /** Change Scene (scripts and console): false when no loaded scene matches, so the console can report it. */
  change(sceneKey: string): boolean {
    if (this.host.acquireScene()) {
      const key = String(sceneKey ?? "").trim();
      // A name the session has no Scene for is refused now: fetching it could only fail later.
      if (key && !this.host.knowsScene(key)) {
        this.warnUnknownScene(key);
        return false;
      }
      // The Scene is already on its way: the request that started it reports its failure.
      if (this.joinSceneLoad(this.host.sceneGuid(key))) return true;
      // Prepared transitions resolve asynchronously and report their own failures.
      void this.changeAsync(sceneKey).catch((error: unknown) => {
        if (!this.host.stopped() && (error as { name?: string })?.name !== "AbortError") this.host.reportError(error);
      });
      return true;
    }
    return this.commitSceneChange(sceneKey);
  }

  async changeAsync(sceneKey: string): Promise<void> {
    const key = String(sceneKey ?? "").trim();
    if (this.host.stopped()) throw sceneRealizationCancelled();
    if (!key) throw new Error("Select a Scene before changing scenes.");
    if (!this.host.acquireScene()) {
      if (!this.host.sceneLibrary().has(key)) throw new Error(`The target scene is not available: ${key}.`);
      this.commitSceneChange(key);
      await this.waitForSceneRealization();
      return;
    }
    const guid = this.host.sceneGuid(key);
    const joined = this.joinSceneLoad(guid);
    if (joined) return joined;
    this.pendingSceneSource?.controller.abort(sceneRealizationCancelled());
    const controller = new AbortController();
    const change = this.changeToAcquiredScene(key, guid, controller);
    this.pendingSceneSource = { guid, controller, change, progress: 0 };
    return change;
  }

  /** Fetches the target Scene's source, then commits the change unless another request replaced this one. */
  private async changeToAcquiredScene(key: string, guid: string, controller: AbortController): Promise<void> {
    let acquired: RuntimeSceneSource | undefined;
    const acquisition = Promise.resolve().then(() => this.host.acquireScene()!(guid, {
      consumer: `Scene transition from ${this.host.playSceneGuid()}`, signal: controller.signal,
      onProgress: (progress) => {
        const pending = this.pendingSceneSource;
        if (pending?.controller === controller) pending.progress = Math.max(pending.progress, progress);
      },
    })).then((source) => {
      if (this.host.stopped() || controller.signal.aborted || this.pendingSceneSource?.controller !== controller) {
        source.release();
        throw sceneRealizationCancelled();
      }
      acquired = source;
      return source;
    });
    try {
      const source = await waitForSceneWork(acquisition, controller.signal);
      controller.signal.throwIfAborted();
      // Read by a script the departing Scene's teardown runs: the new Scene's files are here, not its load complete.
      this.sceneLoadingProgress = SCENE_FILES_PROGRESS;
      this.pendingSceneSource = undefined;
      this.commitSceneChange(key, source.scene, source);
      acquired = undefined;
      await this.waitForSceneRealization();
    } finally {
      acquired?.release();
      if (this.pendingSceneSource?.controller === controller) this.pendingSceneSource = undefined;
    }
  }

  private warnUnknownScene(key: string): void {
    this.host.emit({
      type: "log",
      severity: "warning",
      category: "scene",
      message: `changeScene: no scene asset loaded for ${key}`,
      frameId: this.host.frameId(),
    });
  }

  private commitSceneChange(sceneKey: string, prepared?: SerializedScene, source?: RuntimeSceneSource): boolean {
    const key = String(sceneKey ?? "").trim();
    const next = prepared ?? this.host.sceneLibrary().get(key);
    if (!next) {
      this.warnUnknownScene(key);
      return false;
    }
    if (this.host.stopped()) { source?.release(); return true; }
    this.host.markSceneTransition();
    // The departing Scene's teardown starts here; its SceneSubsystems End at the exit.
    this.host.duringSceneTeardown(() => {
      this.host.retireStreams();
    });
    const changeId = ++this.sceneChangeId;
    const current = () => !this.host.stopped() && this.sceneChangeId === changeId;
    this.sceneWorkBlocked = true;
    this.pendingSceneFinish = null;
    this.beginning = null;
    const world = this.host.world();
    const departingSceneGuid = this.host.playSceneGuid();
    const departure: SceneDeparture = {
      guid: departingSceneGuid, sceneInstance: world.currentScene,
      actors: world.getActors().filter((actor) => !actor.sceneLayerId),
      layers: world.getSceneLayers().filter((layer) => layer.ownerSceneGuid === departingSceneGuid),
      sources: this.activeSceneSource ? [this.activeSceneSource] : undefined,
    };
    this.activeSceneSource = source;
    this.host.enterScene(next, this.host.sceneGuid(key));
    this.playWorldRealized = false;
    // The realization owns its rejection and diagnostics; script commands remain synchronous.
    this.beginSceneRealization(departure);
    if (!current()) return true;
    if (this.admission.canTickScene()) this.host.emitSceneDebug();
    return true;
  }

  private finishOrDeferSceneLoad(
    name: string,
    guid: string,
    sceneLoadId: number,
  ): void {
    // Install the latch first: an in-process host may acknowledge synchronously
    // from sceneRealized, after the full world and owned-layer assignment batch.
    this.pendingSceneFinish = { name, guid, sceneLoadId, presented: !this.host.deferModelsReady() };
    this.host.emit({ type: "sceneRealized", sceneAssetGuid: guid, sceneLoadId });
    if (
      !this.host.deferModelsReady() &&
      this.pendingSceneFinish?.sceneLoadId === sceneLoadId
    )
      this.tryCompleteSceneLoad();
  }

  /**
   * Finish the main Scene's load once the host presented it, its owned layers
   * are ready and Play boot loading (native physics) has finished.
   */
  tryCompleteSceneLoad(): void {
    const pending = this.pendingSceneFinish;
    if (this.host.stopped() || this.host.bootLoading() || this.bootLayersReleasing ||
      !pending?.presented || !this.host.layers().ownedReady(pending.guid) || this.awaitsNearScenes(pending)) return;
    this.sceneLoadingProgress = 1;
    this.sceneWorkBlocked = false;
    this.pendingSceneFinish = null;
    this.beginning = { guid: pending.guid, sceneLoadId: pending.sceneLoadId, ticked: false };
    this.completing = true;
    try { this.completeSceneLoad(pending); } finally { this.completing = false; }
    if (this.host.heldByUser()) this.announceHeld();
  }

  /** Whether the Scene waits, behind its loading screen, for the Scenes its Auto Load streams in from the start. */
  private awaitsNearScenes(pending: NonNullable<SceneRealizer["pendingSceneFinish"]>): boolean {
    if (pending.nearScenes) return pending.nearScenes === "loading";
    const loading = this.host.loadNearScenes(() => this.pendingSceneFinish === pending);
    pending.nearScenes = loading ? "loading" : "loaded";
    const hold = (held: boolean) => this.host.emit({ type: "sceneBeginHeld", sceneLoadId: pending.sceneLoadId, held });
    if (loading) hold(true);
    void loading?.then(() => {
      pending.nearScenes = "loaded";
      if (this.pendingSceneFinish !== pending) return;
      hold(false);
      this.tryCompleteSceneLoad();
    }).catch((error: unknown) => this.host.reportError(error));
    return loading !== null;
  }

  private completeSceneLoad(pending: { name: string; sceneLoadId: number }): void {
    const world = this.host.world();
    this.host.startPhysicsClock();
    // Begin Play may drive and query placed bodies, so every body of the Scene exists before the first one runs,
    // as a streamed Scene's does.
    this.host.physics().main.syncFromWorld(world);
    this.host.physics().syncLayers();
    this.admission.flush();
    // Authored creation may immediately replace this Scene or stop Play.
    const owner = world.currentScene;
    if (!this.host.stopped() && owner && this.sceneLoadId === pending.sceneLoadId) this.admission.run(owner, () => {
      if (world.currentScene === owner && this.sceneLoadId === pending.sceneLoadId) world.finishSceneLoad(pending.name);
    });
  }

  /** A tick starts: one that runs the Scene, whose Begin Play has run, is the one the world shows from. */
  noteTick(): void {
    if (this.beginning && this.admission.canTickScene()) this.beginning.ticked = true;
  }

  /** After a tick's pose and commands went out: the first after Begin Play lets the host show the world. */
  announceBegan(): void {
    if (this.beginning?.ticked) this.emitBegan();
  }

  /** The game is paused before a first tick: the world shows as Begin Play left it (or before it, when that waits too). */
  announceHeld(): void {
    if (!this.beginning || this.completing) return;
    this.host.publishSnapshot();
    this.emitBegan();
  }

  private emitBegan(): void {
    const { guid, sceneLoadId } = this.beginning!;
    this.beginning = null;
    if (this.sceneLoadId === sceneLoadId && !this.host.stopped()) this.host.emit({ type: "sceneBegan", sceneAssetGuid: guid, sceneLoadId });
  }

  /** The host's progress through the realized Scene's models, textures, shaders and first frame. */
  notifyProgress(sceneAssetGuid: string, sceneLoadId: number, progress: number): void {
    const pending = this.pendingSceneFinish;
    if (!pending || pending.guid !== sceneAssetGuid || pending.sceneLoadId !== sceneLoadId || !Number.isFinite(progress)) return;
    this.sceneLoadingProgress = Math.max(this.sceneLoadingProgress, sceneResourcesProgress(progress));
  }

  notifyModelsReady(sceneAssetGuid: string, sceneLoadId: number): void {
    const pending = this.pendingSceneFinish;
    if (!pending) return;
    if (sceneAssetGuid !== pending.guid || sceneLoadId !== pending.sceneLoadId)
      return;
    pending.presented = true;
    this.tryCompleteSceneLoad();
  }
}
