import type { SessionBoundaryRequest, SessionBoundaryResult, SessionPauseReason } from "@haptic/bridge";
import { saveFieldSlot, typedValuesFromSaved, typedValuesToSaved, type SavedValueSchemas } from "./save-game-typed-values";
import { SaveGameError, SaveGameService, type SaveGameServiceOptions, type SaveGameValue, type SerializedScene } from "@haptic/core";
import {
  Actor,
  type ActorComponent,
  attachSerializedComponents,
  createActorFromSerialized,
  type EngineObject,
  type SceneActorHooks,
  type World,
} from "@haptic/object-model";
import type { MovementWorldSync } from "./movement";
import type { OwnerAdmission } from "./owner-admission";
import type { PhysicsInterpolation } from "./physics-interpolation";
import type { RuntimeNavigation } from "./runtime-navigation";
import type { RuntimePhysicsWorlds } from "./runtime-physics-worlds";
import type { GameLoading } from "./game-loading";
import { SaveGameWorld } from "./save-game-world";
import type { SceneRealizer } from "./scene-realizer";
import type { SceneStreamInstance, SceneStreams } from "./scene-streams";
import type { SavedStreamedScene } from "./streamed-scene-save";
import type { ScriptHost } from "./script-host";
import type { SimulationBlocks } from "./simulation-blocks";
import type { LayerComponents } from "./layer-components";

export type RuntimeSaveGameOptions = Omit<SaveGameServiceOptions,
  "atBoundary" | "captureState" | "stageState" | "applyState" | "resetState" | "onGameLoaded">;

interface SessionBoundariesHost {
  world(): World;
  sessionGeneration(): number;
  stopped(): boolean;
  /** The main Scene document and guid; Save Game falls back to the library for the current Scene. */
  playScene(): SerializedScene | undefined;
  playSceneGuid(): string;
  sceneLibrary(): ReadonlyMap<string, SerializedScene>;
  /** Class id → asset guid: names a Class that has no script of its own (nothing in its graph, functions or components). */
  classAssetGuids(): ReadonlyMap<string, string>;
  /** Whether the game has the Class asset, as its catalog lists it: in Play too, that is what a package would hold. */
  hasClassAsset(guid: string): boolean;
  /** Loads Class assets for `ownerId` where the host loads them on demand; the error of each that could not, by guid. */
  loadClasses(guids: readonly string[], ownerId: string): Promise<ReadonlyMap<string, string>>;
  /** Whether the game has the Scene, as `hasClassAsset`. */
  hasScene(guid: string): boolean;
  /** Gets the files of a Scene where the host loads them on demand, and keeps them until `release`. */
  acquireScene(guid: string, consumer: string): Promise<{ release(): void }> | null;
  /** Keeps a restored actor's Class loaded while it lives, as Spawn Actor does. */
  holdClass(actor: Actor): void;
  releaseClasses(ownerId: string): void;
  gameLoading(): GameLoading;
  /** Project Enums and Structures with their member and field ids, which saved values are keyed by (`RuntimeDataCatalog.savedValueSchemas`). */
  savedValueSchemas(): SavedValueSchemas;
  scripts(): Pick<ScriptHost, "scriptsFor" | "classIds" | "hooksFor" | "bindInterfaceHandlers" | "invokeEvent" | "setSaveGameService">;
  streams(): Pick<SceneStreams, "isStreamActor" | "clearStates" | "replacedByLoad" | "savedScenes" | "scenesToRestore" | "replaceWithSaved" | "loadSaved" | "beginSaved">;
  blocks(): Pick<SimulationBlocks, "active" | "hold">;
  /** Resolves once no blocking load holds the simulation, or the session stopped (`SimulationWaits`). */
  blockingLoadsSettled(): Promise<void>;
  sceneRealizer(): Pick<SceneRealizer, "blocked" | "realizing" | "loadId">;
  physics(): Pick<RuntimePhysicsWorlds, "main">;
  /** An actor a loaded save places starts at rest. */
  movement(): Pick<MovementWorldSync, "rest">;
  /** A loaded save places its actors as a script does, a Nav Agent's crowd agent included. */
  navigation(): Pick<RuntimeNavigation, "placeAgent" | "gameLoaded">;
  /** Layer Components re-host what a loaded save changed (their writes bypass the runtime's property writes). */
  layerComponents(): Pick<LayerComponents, "attach">;
  /** Lets go of the bone the renderer holds an actor on (Attach to Bone), as another parent does. */
  releaseBone(actor: Actor): void;
  /** Apply a component property a loaded save changed to what draws and simulates it, as a script write does. */
  refreshComponent(component: ActorComponent, propertyName: string): void;
  /** Display interpolation: Save Game stores a blended actor's true pose. */
  physicsInterpolation(): Pick<PhysicsInterpolation, "copyTruePose">;
  actorHooks(): SceneActorHooks;
  canSpawnActorClass(classId: string): boolean;
  realizeActor(actor: Actor): void;
  /** Remove an actor instance the way the driver removes any owned actor. */
  removeActor(actor: Actor): void;
  publishSnapshot(): void;
  /** The overlay layout deferred during the Save Game boundary, if any. */
  takeDeferredOverlayLayout(): boolean;
  pauseReasons(): ReadonlySet<SessionPauseReason>;
  setPauseReason(reason: SessionPauseReason, paused: boolean): void;
  /** One tick of a session paused only by the user, paused again after it. */
  stepPausedTick(): void;
  resetInputState(): void;
  commandRevision(): number;
  reportError(error: unknown): void;
  /** A Session Report warning (not an error) under the current Scene. */
  reportWarning(code: string, message: string): void;
}

/** Who holds the Classes a load of a save waits for, until the actors made of them do. */
const SAVED_CLASSES = "save-game";

/**
 * Save Game and session boundaries: the Save Game service and world state
 * (`configureSaveGame`, its boundary, capture, stage, apply and reset
 * callbacks, and the deferred On Game Loaded notifications), Save Game actor
 * registration with the spawned-actor set, and the host's session boundary
 * requests (validation, the microtask-flushed queue, pause and input reset,
 * and the result identity). The driver keeps pause state; Simulation
 * quiesce (`SimulationSession`) reads the boundary result through this module.
 */
export class SessionBoundaries {
  private service?: SaveGameService;
  private saveGameWorld?: SaveGameWorld;
  private boundaryActive = false;
  private readonly savedActors = new WeakSet<Actor>();
  private pendingGameLoaded: (() => void) | null = null;
  /** The streamed Scenes that the load under way is to load. */
  private pendingScenes: readonly SavedStreamedScene[] = [];
  /** Their files, until they have loaded. */
  private sceneFiles: Array<{ release(): void }> = [];
  /** The second writing that waits (`beginLoadedActors`), of the newest load; null once a newer load or New Game took its place. */
  private waitingSettle: (() => void) | null = null;
  /** On Game Loaded of each load whose second writing waits, in order. */
  private readonly waitingLoaded: Array<() => void> = [];
  private lastBoundaryRequestId = 0;
  private readonly boundaryRequests: Array<{ request: SessionBoundaryRequest; resolve(result: SessionBoundaryResult): void }> = [];
  private boundaryScheduled = false;
  private readonly admission: OwnerAdmission;
  private readonly host: SessionBoundariesHost;

  constructor(admission: OwnerAdmission, host: SessionBoundariesHost) {
    this.admission = admission;
    this.host = host;
  }

  /** A Save Game boundary is capturing or applying a checkpoint. */
  get saveBoundaryActive(): boolean { return this.boundaryActive; }
  get saveGameService(): SaveGameService | undefined { return this.service; }
  /** A queued session boundary request will pause the session. */
  get pausePending(): boolean {
    return this.boundaryRequests.some(({ request }) => request.action.kind === "pause" && request.action.paused);
  }

  /** The main Scene is being replaced (or loaded again): the actors Save Game tracked went with it. */
  resetForSceneLoad(): void {
    this.saveGameWorld?.forgetTracked();
  }

  /**
   * Stop begins, with the World still whole: saves requested from now on, or still queued, store it as it is. A game that
   * stops inside a blocking or Scene load is at no checkpoint, so it keeps none and those saves fail.
   */
  keepFinalState(): void {
    const realizer = this.host.sceneRealizer();
    if (!this.host.blocks().active && !realizer.blocked && !realizer.realizing) this.saveGameWorld?.keepFinalState();
  }

  /** Every save requested so far has been written, or has failed and was reported. */
  savesSettled(): Promise<void> {
    return this.service?.whenIdle() ?? Promise.resolve();
  }

  /** Play stops: Save Game tracks nothing more. */
  dispose(): void {
    this.saveGameWorld?.forgetTracked();
  }

  /** A script or console spawn: Save Game removes it on reset and recreates it on load. */
  markSpawned(actor: Actor): void { this.savedActors.add(actor); }

  /** Actor realization tracks the actor for Save Game, outside a Save Game boundary. */
  trackRealized(actor: Actor): void {
    if (!this.boundaryActive) this.saveGameWorld?.track(actor, this.savedActors.has(actor));
  }

  /**
   * Brings the world's subsystems up to date with actors that a restore wrote (`SaveGameWorldHost.synchronize`): a load
   * of a save, or a streamed Scene that gets its kept state back.
   */
  synchronizeRestored(actors: readonly Actor[], changed: ReadonlyArray<readonly [ActorComponent, string]>, placed?: ReadonlySet<Actor>, reparented?: ReadonlySet<Actor>): void {
    const world = this.host.world();
    reparented?.forEach((actor) => { if (!actor.destroyed) this.host.releaseBone(actor); });
    for (const [component, name] of changed) if (!component.destroyed) this.host.refreshComponent(component, name);
    this.host.physics().main.syncFromWorld(world);
    for (const actor of actors) {
      const atRest = placed?.has(actor) === true;
      this.host.physics().main.teleportActor(actor, world, { velocity: atRest ? "reset" : "preserve" });
      if (atRest) this.host.movement().rest(actor);
      this.host.navigation().placeAgent(actor);
    }
    // A Layer Component whose selected variables the save changed (Source, Space, Draw Size) follows them.
    // Only once the load is committed (`placed`): what goes runs its Event On Actor Destroyed, and nothing undoes that.
    if (placed) for (const actor of actors) if (!actor.destroyed && actor.world === world) this.host.layerComponents().attach(actor);
    this.host.publishSnapshot();
  }

  /** The Class the game has for a saved one, null when it has none. */
  resolveClass(classId: string, assetGuid: string | undefined): string | null {
    const scripts = this.host.scripts();
    if (assetGuid && !this.host.hasClassAsset(assetGuid)) return null;
    // Neither had the Class a script nor did the host name its asset: its id is all there is, and what holds it must still be of it.
    if (!assetGuid) return scripts.scriptsFor(classId).length === 0 ? classId : null;
    const scripted = scripts.classIds().filter((id) => scripts.scriptsFor(id).some((script) => script.assetGuid === assetGuid));
    const candidates = scripted.length > 0 ? scripted : [...this.host.classAssetGuids()].flatMap(([id, guid]) => guid === assetGuid ? [id] : []);
    return candidates.length === 1 ? candidates[0]! : null;
  }

  saveActorId(actor: Actor): string { return this.saveGameWorld?.persistentId(actor) ?? actor.guid; }

  findSaveActor(id: string): Actor | undefined { return this.saveGameWorld?.findActor(id); }

  configureSaveGame(options: RuntimeSaveGameOptions): SaveGameService {
    if (this.service) throw new SaveGameError("invalid", "Save Game is already configured for this session.");
    const world = this.host.world();
    let classErrors: ReadonlyMap<string, string> = new Map();
    const placed = (id: string) => (this.host.playScene() ?? this.host.sceneLibrary().get(world.currentScene?.assetGuid ?? this.host.playSceneGuid()))
      ?.actors.find((actor) => actor.id === id);
    const state = new SaveGameWorld({
      world,
      sceneId: () => world.currentScene?.assetGuid ?? this.host.playSceneGuid(),
      eligible: (actor) => !actor.sceneLayerId && !this.host.streams().isStreamActor(actor),
      isSpawned: (actor) => this.savedActors.has(actor),
      classAssetGuid: (classId) => this.host.scripts().scriptsFor(classId)[0]?.assetGuid ?? this.host.classAssetGuids().get(classId),
      replaced: (actor, nameable) => this.host.streams().replacedByLoad(actor, nameable),
      streamedScenes: (nameable) => this.host.streams().savedScenes(nameable),
      resolveClass: (classId, assetGuid) => this.resolveClass(classId, assetGuid),
      classProblem: (_classId, assetGuid) => {
        const error = assetGuid && classErrors.get(assetGuid);
        return error ? `could not load: ${error}` : "can no longer be spawned in a Scene.";
      },
      placed,
      prepare: (id, classId, spawned) => {
        const scripts = this.host.scripts();
        if (!spawned) {
          const row = placed(id);
          const actor = row?.classId === classId ? createActorFromSerialized(world, row, this.host.actorHooks()) : null;
          if (actor) scripts.bindInterfaceHandlers(actor);
          return actor;
        }
        if (!this.host.canSpawnActorClass(classId) || !scripts.hooksFor(classId)) return null;
        const actor = world.createActor({ guid: id, classId, hooks: this.host.actorHooks()(classId) });
        scripts.bindInterfaceHandlers(actor);
        const components = scripts.scriptsFor(classId).find((script) => script.components !== undefined)?.components;
        if (components) attachSerializedComponents(world, actor, components, { freshIds: true });
        this.savedActors.add(actor);
        return actor;
      },
      realize: (actor) => {
        this.host.realizeActor(actor);
        if (this.savedActors.has(actor)) this.host.holdClass(actor);
      },
      remove: (actor) => this.host.removeActor(actor),
      synchronize: (actors, changed, placed, reparented) => this.synchronizeRestored(actors, changed, placed, reparented),
      copyTruePose: (actor, out) => this.host.physicsInterpolation().copyTruePose(actor, out),
      reportError: (error) => { this.host.reportError(error); },
      reportWarning: (code, message) => { this.host.reportWarning(code, message); },
      savedValueSchemas: () => this.host.savedValueSchemas(),
    });
    this.saveGameWorld = state;
    for (const actor of world.getActors()) state.track(actor, this.savedActors.has(actor));
    const assertRunning = () => {
      if (this.host.stopped()) throw new SaveGameError("unavailable", "The game session has stopped.");
    };
    // What a script spawned or destroyed after an await, between two ticks, waits for the next tick's end: a save would
    // hold an actor that is gone, and a load restore one that then goes. Not amid a tick that a blocking load holds.
    const settleMembership = () => { if (!this.host.stopped() && !this.host.blocks().active) world.flushPending(); };
    const service = new SaveGameService({
      ...options,
      // Save Data's Enum values are member ids in the file and records are keyed by field id; the game has names.
      fieldValues: {
        save: (field, value) => typedValuesToSaved(saveFieldSlot(field), value, this.host.savedValueSchemas()) as SaveGameValue,
        load: (field, value, report) => {
          const loaded = typedValuesFromSaved(saveFieldSlot(field), value, this.host.savedValueSchemas());
          if (loaded.missing === null && loaded.droppedFields.length) {
            report(`Saved field “${field.name}” has fields its Structure no longer has (${loaded.droppedFields.join(", ")}); they are ignored.`);
          }
          if (loaded.missing === null && loaded.misfitFields.length) {
            report(`Saved field “${field.name}” has fields that no longer take their saved values (${loaded.misfitFields.join(", ")}); they use their defaults.`);
          }
          return loaded.missing === null ? loaded.value as SaveGameValue : undefined;
        },
      },
      onValuesNotRestored: (message) => this.host.reportWarning("save.values_not_restored", `The loaded save has values the game no longer takes. ${message}`),
      onSaved: () => state.reportLeftOut(),
      // No graph is left to run Failed once the session has stopped.
      onSaveFailed: (error) => {
        if (this.host.stopped()) this.host.reportWarning("save.not_saved", `The game ended without saving. ${error.message}`);
      },
      atBoundary: async (operation) => {
        // Promise scheduling enters after the entire synchronous tick, including
        // World's deferred spawn/destroy flush, even when called by a Tick graph.
        await Promise.resolve();
        // A blocking load (a Spawn Actor whose Class is loading, Load Asset or Load Scene (Blocking)) that holds the
        // simulation, also one another owner started later in the requesting tick, passes no game time: the
        // checkpoint waits for it, as a latent continuation does, and never captures inside it.
        for (;;) {
          // The World has ended: only a save goes on, with the final state (`keepFinalState`).
          if (this.host.stopped()) return operation();
          if (this.host.sceneRealizer().blocked || this.host.sceneRealizer().realizing) {
            throw new SaveGameError("unavailable", "Wait for scene loading to finish before saving or loading.");
          }
          if (!this.host.blocks().active) break;
          await this.host.blockingLoadsSettled();
        }
        settleMembership();
        this.boundaryActive = true;
        try { return await operation(); }
        finally {
          this.boundaryActive = false;
          const loaded = this.pendingGameLoaded;
          this.pendingGameLoaded = null;
          const publishOverlays = this.host.takeDeferredOverlayLayout();
          const streamed = this.pendingScenes.length || this.sceneFiles.length ? await this.loadStreamedScenes() : [];
          if (!this.host.stopped()) {
            // User callbacks run after commit. They cannot turn an applied
            // checkpoint into an apparent load failure.
            // What a load puts off, such as the items of a virtualized list, is of the load as well.
            const run = loaded ? (notify: () => void) => this.host.gameLoading().restore(notify) : (notify: () => void) => notify();
            // The actors that the load made begin play before On Game Loaded, which finds the game as it was saved.
            const begin = loaded && state.settles ? () => this.beginLoadedActors(state, service, streamed, loaded) : null;
            for (const notify of [publishOverlays ? () => this.host.publishSnapshot() : null, begin ?? loaded, () => this.admission.flush()]) {
              try { if (notify) run(notify); }
              catch (error) {
                try { this.host.reportError(error); } catch { /* The host may be disconnected. */ }
              }
            }
          }
        }
      },
      captureState: (data) => {
        if (!state.hasFinalState) assertRunning();
        state.clearGoneReferences(data, options.definition);
        return state.capture();
      },
      // The game goes on while the Classes load: Load Game waits, as it does for the save itself.
      stageState: async (saved, data) => {
        this.host.releaseClasses(SAVED_CLASSES);
        settleMembership();
        const needed = state.classesToMake(saved);
        classErrors = needed.length ? await this.host.loadClasses(needed, SAVED_CLASSES) : new Map();
        const scenes = await this.acquireSceneFiles(state.streamedScenes(saved), state.finds);
        assertRunning();
        settleMembership();
        const staged = state.stage(saved);
        if (scenes.length) state.leaveOutScenes(staged, scenes);
        if (staged.restores) state.resolveDataReferences(data, options.definition, staged);
        else state.clearDataReferences(data, options.definition);
        return staged;
      },
      applyState: (staged) => {
        assertRunning();
        // Each actor it made holds its own Class from here on.
        try {
          const report = this.host.gameLoading().restore(() => state.apply(staged));
          this.waitingSettle = null;
          if (report.actorsRestored) {
            this.pendingScenes = this.host.streams().replaceWithSaved(state.appliedStreamedScenes(staged), state.finds);
            if (this.pendingScenes.length) state.settleLater(staged);
          }
          return report;
        } finally { this.host.releaseClasses(SAVED_CLASSES); }
      },
      resetState: () => { assertRunning(); state.reset(); this.waitingSettle = null; this.host.streams().clearStates(); },
      onGameLoaded: (info) => {
        this.pendingGameLoaded = () => {
          this.host.navigation().gameLoaded();
          // Only the Game Instance and GameSubsystems handle On Game Loaded.
          const owners: Array<EngineObject | null> = [world.gameInstance, ...world.getGameSubsystems()];
          for (const owner of owners) {
            if (owner && !owner.destroyed) this.admission.run(owner, () => this.admission.guard(() => this.host.gameLoading().event(true, () =>
              this.host.scripts().invokeEvent(owner.classId, "onGameLoaded", owner, { ...info }))));
          }
        };
      },
    });
    this.service = service;
    this.host.scripts().setSaveGameService(service);
    return service;
  }

  /**
   * Runs the Begin Play of what a load made, then puts the save's values back, and only then runs On Game Loaded
   * (`loaded`), which finds the game as it was saved and whose own changes stay. While the game is held (a pause of the
   * host, or a Class that one of these Begin Plays waits for) all of it waits in the Game Instance's queue as one piece.
   */
  private beginLoadedActors(state: SaveGameWorld, service: SaveGameService, streamed: readonly SceneStreamInstance[], loaded: () => void): void {
    const world = this.host.world(), fields = structuredClone(service.getSaveData());
    this.waitingLoaded.push(loaded);
    const settle = () => {
      // A newer load brings its own values, and after a New Game there are none to put back.
      if (this.waitingSettle !== settle) {
        if (!this.waitingSettle) this.runWaitingLoaded();
        return;
      }
      this.waitingSettle = null;
      write();
    };
    const write = () => this.host.gameLoading().restore(() => {
      // Those still waiting, and no one else's work: the Game Instance's own would run ahead of the values.
      for (const actor of state.loadedActors()) this.admission.beginActor(actor);
      this.host.streams().beginSaved(streamed);
      // As at the load itself: what goes runs no event, and nothing of the game runs before all is in place.
      this.boundaryActive = true;
      try {
        Object.assign(service.getSaveData(), fields);
        state.settle();
      } finally {
        this.boundaryActive = false;
        this.runWaitingLoaded();
      }
    });
    this.waitingSettle = settle;
    this.admission.flush();
    if (world.gameInstance) this.admission.run(world.gameInstance, settle); else settle();
  }

  /**
   * Gets the files of every streamed Scene that the load is going to load, while nothing has changed yet. A Scene whose
   * files do not come fails the load; one that the game no longer has is left out of it, and named in the answer.
   */
  private async acquireSceneFiles(saved: readonly SavedStreamedScene[], nameable: (actor: Actor) => boolean): Promise<string[]> {
    const guids = this.host.streams().scenesToRestore(saved, nameable), gone = guids.filter((guid) => !this.host.hasScene(guid));
    const files = await Promise.allSettled(guids.flatMap((guid) => gone.includes(guid) ? [] : this.host.acquireScene(guid, "a saved game") ?? []));
    for (const result of files) if (result.status === "fulfilled") this.sceneFiles.push(result.value);
    const failed = files.find((result) => result.status === "rejected");
    if (failed) throw new SaveGameError("unavailable", `The files of a streamed Scene of the save could not load: ${failed.reason instanceof Error ? failed.reason.message : String(failed.reason)}`);
    return gone;
  }

  /** The streamed Scenes of a load that was applied, loaded while the game waits. */
  private async loadStreamedScenes(): Promise<SceneStreamInstance[]> {
    const scenes = this.pendingScenes;
    this.pendingScenes = [];
    try {
      if (!scenes.length || this.host.stopped()) return [];
      const problems: string[] = [];
      const loaded = await this.host.blocks().hold(this.host.streams().loadSaved(scenes, (message) => problems.push(message)));
      if (problems.length) this.host.reportWarning("save.scenes_not_restored", `The loaded save has streamed Scenes that did not come back. ${problems.join(" ")}`);
      return loaded;
    } finally {
      for (const file of this.sceneFiles.splice(0)) file.release();
    }
  }

  private runWaitingLoaded(): void {
    for (const loaded of this.waitingLoaded.splice(0)) loaded();
  }

  registerSaveActor(actor: EngineObject, persistentId?: string): void {
    if (!this.saveGameWorld) throw new SaveGameError("unavailable", "Select a default Save Game definition in Project Settings.");
    // An actor spawned in the running tick phase enters the World as the phase ends, but is the script's already.
    const world = this.host.world();
    if (!(actor instanceof Actor) || actor.destroyed || (actor.world !== world && !world.isSpawnQueued(actor))) {
      throw new SaveGameError("invalid", "Register a live actor from this game session.");
    }
    this.saveGameWorld.register(actor, this.savedActors.has(actor), persistentId);
  }

  requestSessionBoundary(request: SessionBoundaryRequest): Promise<SessionBoundaryResult> {
    const invalid = request.sessionGeneration !== this.host.sessionGeneration() ? "Stale session generation." :
      !Number.isSafeInteger(request.requestId) || request.requestId <= this.lastBoundaryRequestId ? "Invalid or superseded request ID." :
      request.action?.kind !== "resetInput" && request.action?.kind !== "step" && (request.action?.kind !== "pause" ||
        !["user", "lifecycle", "loading", "rendering"].includes(request.action.reason) || typeof request.action.paused !== "boolean") ? "Unsupported session boundary operation." :
      this.host.stopped() ? "The game session has stopped." :
      this.boundaryRequests.length >= 64 ? "Session boundary queue is full." : null;
    if (invalid) return Promise.resolve(this.result(request, invalid));
    this.lastBoundaryRequestId = request.requestId;
    // A microtask runs after the complete synchronous tick and its deferred
    // snapshot publication, including reentrant host requests from onCommand.
    const result = new Promise<SessionBoundaryResult>(resolve => {
      this.boundaryRequests.push({ request: { ...request, action: { ...request.action } }, resolve });
    });
    if (!this.boundaryScheduled) {
      this.boundaryScheduled = true;
      queueMicrotask(() => this.flush());
    }
    return result;
  }

  /** The boundary result: pause reasons (a blocking load adds `loading`) and the session's identity now. */
  result(request: SessionBoundaryRequest, reason?: string): SessionBoundaryResult {
    const pauseReasons = new Set(this.host.pauseReasons());
    if (this.host.blocks().active) pauseReasons.add("loading");
    return { sessionGeneration: request.sessionGeneration, requestId: request.requestId, success: !reason,
      ...(reason ? { reason } : {}), paused: pauseReasons.size > 0, pauseReasons: [...pauseReasons],
      tickIndex: this.host.world().clock.tickIndex, sceneAssetGuid: this.host.playSceneGuid(),
      sceneLoadId: this.host.sceneRealizer().loadId, commandRevision: this.host.commandRevision() };
  }

  /** Step only from a user pause: another hold (a load, a lifecycle or render wait) keeps the session where it is. */
  private step(request: SessionBoundaryRequest): SessionBoundaryResult {
    const reasons = this.host.pauseReasons();
    if (!reasons.has("user")) return this.result(request, "Pause the game before stepping.");
    if (reasons.size > 1 || this.host.blocks().active) return this.result(request, "The game is waiting to load or render, so it cannot step yet.");
    this.host.stepPausedTick();
    return this.result(request);
  }

  /** Apply queued requests in order; after Stop each resolves as stopped. */
  flush(): void {
    this.boundaryScheduled = false;
    for (const { request, resolve } of this.boundaryRequests.splice(0)) {
      if (this.host.stopped()) { resolve(this.result(request, "The game session has stopped.")); continue; }
      try {
        if (request.action.kind === "step") { resolve(this.step(request)); continue; }
        if (request.action.kind === "pause") this.host.setPauseReason(request.action.reason, request.action.paused);
        else this.host.resetInputState();
        resolve(this.result(request));
      } catch (error) {
        resolve(this.result(request, error instanceof Error ? error.message : "Session boundary operation failed."));
      }
    }
  }
}
