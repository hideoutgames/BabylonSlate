import type { CommandMessage } from "@haptic/bridge";
import {
  cloneSceneStreamingActorsSteps,
  type SceneStreamingState,
  type SerializedActor,
  type SerializedScene,
  type Transform,
} from "@haptic/core";
import {
  Actor,
  ActorComponent,
  Scene,
  SceneStreamingActor,
  hydrateScenePropertyReferences,
  type EngineObject,
  type LifecycleHooks,
  type World,
} from "@haptic/object-model";
import type { PhysicsWorldKind } from "@haptic/physics";
import { actorDisplayName, composeParentChildTransform, copyTransform } from "./actor-world-transform";
import { componentActorTransform } from "./component-actor-transform";
import type { OwnerAdmission } from "./owner-admission";
import type { RuntimeNavigation } from "./runtime-navigation";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { SceneAutoStreams } from "./scene-auto-streams";
import { SCENE_ACTORS_PROGRESS, sceneActorsProgress, sceneFilesProgress, sceneResourcesProgress } from "./scene-load-progress";
import { runSceneRealizationWork, sceneRealizationCancelled, waitForSceneWork, type CooperativeSceneLoadingOptions } from "./scene-realization-work";
import type { AcquireRuntimeScene, RuntimeSceneSource } from "./scene-source";
import type { SavedStreamedScene } from "./streamed-scene-save";
import type { ScriptHost, ScriptHostServices } from "./script-host";
import type { GameLoading } from "./game-loading";
import type { SceneRestore, SceneStreamStates, SceneWriter, StreamedSceneActors } from "./scene-stream-state";
import type { SimulationBlocks } from "./simulation-blocks";

interface SceneStream {
  actor: Actor;
  loadId: number;
  assetGuid: string;
  state: Exclude<SceneStreamingState, "Unloaded">;
  progress: number;
  actors: Set<Actor>;
  idMap: ReadonlyMap<string, string>;
  scene: Scene;
  controller: AbortController;
  realized: boolean;
  notified: boolean;
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
  unloadPromise?: Promise<void>;
  source?: RuntimeSceneSource;
  /** What its actors came from, once it is realized, and the document's id of each placed one. */
  document?: SerializedScene;
  documentIds: ReadonlyMap<Actor, string>;
  /** What of it and of the Scenes inside it is being written down. */
  writing?: KeptStream[];
  /** Where its component stood as it loaded. */
  origin?: Transform;
  /** The kept state it is being built from, until `settle`. */
  restore: SceneRestore | null;
  /** Its actors have begun play, and the kept state is back: what it is now can be kept. */
  settled: boolean;
}

/** A Scene that is being written down as it unloads, or as the one around it does. */
interface KeptStream {
  stream: SceneStream;
  outer: string | null;
  writer: SceneWriter;
  /** Clear Persistent State or New Game came meanwhile. */
  forgotten: boolean;
}

/** A streamed Scene instance: its streaming actor, load id, Scene asset and Scene. */
export type SceneStreamInstance = Readonly<Pick<SceneStream, "actor" | "loadId" | "assetGuid" | "scene">>;

interface SceneStreamsHost {
  world(): World;
  stopped(): boolean;
  physicsWorldKind(): PhysicsWorldKind;
  /** The Scene document a streaming component's `sceneGuid` key names, when loaded. */
  sceneDocument(key: string): SerializedScene | undefined;
  /** The document of the main Scene. */
  mainScene(): SerializedScene | undefined;
  /** The name of the asset with this guid, whether or not it is loaded. */
  assetName(guid: string): string | undefined;
  /** The Scene asset guid a `sceneGuid` key resolves to. */
  sceneGuid(key: string): string;
  acquireScene(): AcquireRuntimeScene | undefined;
  cooperativeLoading(): CooperativeSceneLoadingOptions;
  /** The host acknowledges model readiness itself (`notifyReady`). */
  deferModelsReady(): boolean;
  scripts(): Pick<ScriptHost, "hooksFor" | "bindInterfaceHandlers">;
  /** Lifecycle of a streamed Scene's SceneScript (`Scene:<guid>`). */
  embeddedScriptHooks(): LifecycleHooks;
  createActor(serialized: SerializedActor): Actor | null;
  realizeActor(actor: Actor, checkpoint: () => void): void;
  /** Break parent cycles in a loaded batch; `detach` reparents a broken child. */
  breakParentCycles(actors: Iterable<Actor>, detach: (child: Actor) => void): void;
  publishSnapshot(): void;
  /** Paused until someone resumes the game. */
  heldByUser(): boolean;
  slot(actor: Actor): number | undefined;
  syncPhysics(): void;
  /** The Scene of this streaming actor is there; its Begin Plays follow. */
  arrived(streaming: Actor): void;
  /** What scripts linked the Portals of these actors' Scenes to is not remembered any more. */
  forgetLinks(streamings: Iterable<Actor>): void;
  navigation(): Pick<RuntimeNavigation, "registerAgents" | "registerObstacles" | "removeActor">;
  /** Remove an actor instance the way the driver removes any owned actor. */
  removeActor(actor: Actor): void;
  cancelInvalidTweens(): void;
  releaseAssets(ownerGuid: string): void;
  /** Simulation Keep cannot retain this independent streamed Scene instance. */
  markUnsupportedInstance(sceneGuid: string): void;
  gameLoading(): GameLoading;
  /** The kept state of unloaded Scenes (Persistent State). */
  states(): SceneStreamStates;
  /** Loads the Classes of a kept Scene's spawned actors before it is built, held by `ownerId`. */
  loadClasses(assetGuids: readonly string[], ownerId: string): Promise<ReadonlyMap<string, string>>;
  /** Event On State Restored of an actor or a Scene Script. */
  stateRestored(owner: Actor | Scene): void;
  /** Blocking loads and unloads hold the simulation here. */
  blocks(): Pick<SimulationBlocks, "hold">;
  emit(command: CommandMessage): void;
}

/**
 * Scene streaming: the table of streamed Scene instances keyed by their
 * SceneStreamingActor, load and unload (blocking or not), cooperative
 * realization, host readiness, retirement and the stream-ownership queries
 * the driver gates ticks and scripts on.
 */
export class SceneStreams implements RuntimeSubsystem {
  private loadId = 0;
  private _readinessRevision = 0;
  private readonly streams = new Map<string, SceneStream>();
  private readonly actorStream = new WeakMap<Actor, SceneStream>();
  private readonly streamScenes = new WeakMap<Scene, SceneStream>();
  /** Streams announced as Streamed Scene Loaded; only these report Unloaded. */
  private readonly announced = new WeakSet<SceneStream>();
  /** Loaded streams whose actors the host does not show yet, and whether a tick has run them. */
  private readonly beginning = new Map<SceneStream, boolean>();
  /** Actors that leave with a Scene that is kept: what is kept for the Scenes they stream stays. */
  private readonly leaving = new WeakSet<Actor>();
  private readonly admission: OwnerAdmission;
  private readonly host: SceneStreamsHost;

  constructor(admission: OwnerAdmission, host: SceneStreamsHost) {
    this.admission = admission;
    this.host = host;
  }

  /** Monotonic revision advancing whenever any stream's actor readiness can change. */
  get readinessRevision(): number {
    return this._readinessRevision;
  }

  /** Stop, phase 1: every stream is retired. */
  cancelPending(): void {
    this.retireAll();
    this.host.states().clear();
  }

  /** Removing a streaming actor retires the stream it owns, with its actors. */
  retireActor(actor: Actor): void {
    const stream = this.streams.get(actor.guid);
    if (stream) this.retire(stream);
    this.forget(actor);
  }

  /** A Scene Streaming actor is gone: what is kept for it goes too, unless it left with a Scene that is kept. */
  private forget(actor: Actor): void {
    if (!this.leaving.has(actor)) this.host.states().drop(actor.guid);
  }

  /** Clear Persistent State: what is kept for this Scene Streaming actor goes. A loaded Scene stays as it is. */
  clearPersistentState(target: unknown): void {
    const actor = this.streamingActor(target);
    if (!actor) return;
    this.host.states().drop(actor.guid);
    this.forgetWriting((stream) => {
      for (let each: SceneStream | undefined = stream; each; each = this.actorStream.get(each.actor)) if (each.actor === actor) return true;
      return false;
    });
  }

  /** Nothing is kept any more: the main Scene changes, or New Game. */
  clearStates(): void {
    this.host.states().clear();
    this.forgetWriting(() => true);
  }

  /** What is being written down of these Scenes, which unload, is not kept either. */
  private forgetWriting(which: (stream: SceneStream) => boolean): void {
    for (const unloading of this.streams.values()) for (const kept of unloading.writing ?? []) if (which(kept.stream)) kept.forgotten = true;
  }

  private persistent(actor: Actor): boolean {
    return this.streamingComponent(actor)?.getVariable("persistentState") === true;
  }

  /**
   * The Scenes to write down as this one unloads: itself and those it streams, as far as their Persistent State is on.
   * One that is not built yet, or has not begun play, leaves what is kept of it as it is.
   */
  private toKeep(stream: SceneStream, outer: string | null = null): KeptStream[] {
    const states = this.host.states();
    if (!this.persistent(stream.actor)) { states.drop(stream.actor.guid); return []; }
    // Its own unload noted it, with the Scenes inside it. What of that is not stored yet, this one stores as well.
    if (stream.state === "Unloading") return stream.writing ?? [];
    const nested: KeptStream[] = [];
    for (const actor of stream.actors) {
      this.leaving.add(actor);
      const inner = this.streams.get(actor.guid);
      if (inner) nested.push(...this.toKeep(inner, stream.actor.guid));
    }
    if (!stream.settled || stream.state !== "Loaded") return nested;
    states.settlePoses(stream.actors);
    return [...nested, { stream, outer, writer: states.note(this.live(stream)), forgotten: false }];
  }

  /** All of it is written down before the first of it is removed. Ends early once the Scene is gone for another reason. */
  private *keepThenRemove(stream: SceneStream, kept: readonly KeptStream[]): Generator<void, void, unknown> {
    const gone = (each: SceneStream) => this.streams.get(each.actor.guid) !== each;
    // The setting can have been turned off meanwhile, also for a Scene around this one.
    const persists = (each: SceneStream | undefined): boolean => each !== undefined && this.persistent(each.actor) && (each === stream || persists(this.actorStream.get(each.actor)));
    for (const { writer } of kept) while (writer.step()) {
      yield;
      if (gone(stream)) return;
    }
    for (const { stream: each, outer, writer, forgotten } of kept)
      if (!forgotten && !gone(each) && persists(each)) this.host.states().store(writer, outer);
    stream.writing = undefined;
    yield* this.removeActors(stream);
  }

  private live(stream: SceneStream): StreamedSceneActors {
    return { actor: stream.actor, scene: stream.scene, sceneGuid: stream.assetGuid, document: stream.document!, origin: stream.origin!, idMap: stream.idMap, documentIds: stream.documentIds, actors: stream.actors };
  }

  /**
   * Whether saves hold this Scene: Persistent State is on for it and for each Scene around it, and a load finds the
   * outermost Scene Streaming actor again (`nameable`).
   */
  private inSaves(stream: SceneStream, nameable: (actor: Actor) => boolean): boolean {
    const around = this.actorStream.get(stream.actor);
    return this.persistent(stream.actor) && (around ? this.inSaves(around, nameable) : !stream.actor.destroyed && nameable(stream.actor));
  }

  /** The actor belongs to a Scene that saves hold, or to one inside it: a load of a save makes that again. */
  replacedByLoad(actor: Actor, nameable: (actor: Actor) => boolean): boolean {
    for (let stream = this.actorStream.get(actor); stream; stream = this.actorStream.get(stream.actor)) if (this.inSaves(stream, nameable)) return true;
    return false;
  }

  /**
   * Every Scene with Persistent State for a save: a loaded one as it is now, one that is still loading as the state that
   * it is built from, and one that is gone or going as it was kept. `nameable` tells which Scene Streaming actors of the
   * main Scene a load finds again.
   */
  savedScenes(nameable: (actor: Actor) => boolean): SavedStreamedScene[] {
    const states = this.host.states(), world = this.host.world(), found = new Map<string, SavedStreamedScene>(), containers = new Map<string, string | null>();
    for (const scene of states.all()) {
      found.set(`${scene.actor}\0${scene.scene}`, { ...scene, rows: [...scene.rows], loaded: false, ...this.scripted(scene.actor, scene.scene) });
      containers.set(scene.actor, scene.outer);
    }
    for (const stream of this.streams.values()) {
      if (!this.persistent(stream.actor)) continue;
      const { guid } = stream.actor, key = `${guid}\0${stream.assetGuid}`, outer = this.actorStream.get(stream.actor)?.actor.guid ?? null;
      let going = false, writing: KeptStream | undefined;
      for (let each: SceneStream | undefined = stream; each; each = this.actorStream.get(each.actor)) {
        going ||= each.state === "Unloading";
        writing ??= each.writing?.find((kept) => kept.stream === stream);
      }
      if (writing?.forgotten) continue;
      // One that is going is kept as it was when its unload began.
      const text = writing ? writing.writer.finish() : stream.settled && !going ? states.textOf(this.live(stream)) : found.get(key) ?? { head: null, rows: [] };
      if (going && text.head === null) continue;
      found.set(key, { actor: guid, scene: stream.assetGuid, outer, loaded: !going, ...this.scripted(guid, stream.assetGuid), head: text.head, rows: [...text.rows] });
      containers.set(guid, outer);
    }
    const reachable = (guid: string): boolean => {
      const outer = containers.get(guid);
      if (outer !== null) return outer !== undefined && reachable(outer);
      const actor = world.findActor(guid);
      return actor !== undefined && !actor.destroyed && nameable(actor);
    };
    return [...found.values()].filter(({ actor }) => reachable(actor));
  }

  /** What a script set on a Scene Streaming actor that is there, so that this Scene is kept for it: a save holds no other setting of it. */
  private scripted(guid: string, scene: string): Pick<SavedStreamedScene, "chosen" | "turnedOn"> {
    const actor = this.host.world().findActor(guid), component = actor && !actor.destroyed ? this.streamingComponent(actor) : undefined;
    if (!actor || !component) return { chosen: false, turnedOn: false };
    const around = this.actorStream.get(actor), document = around ? around.document : this.host.mainScene(), id = around ? around.documentIds.get(actor) : actor.guid;
    const placed = document?.actors.find((row) => row.id === id)?.components.find(({ classId }) => classId === "SceneStreamingComponent")?.properties;
    const target = (key: unknown) => typeof key === "string" ? this.host.sceneGuid(key) : undefined;
    return { chosen: target(component.getVariable("sceneGuid")) === scene && target(placed?.sceneGuid) !== scene, turnedOn: placed?.persistentState !== true && this.persistent(actor) };
  }

  /** The loaded Scenes that a load of a save takes away: those that saves hold, and those inside them. */
  private replacedScenes(nameable: (actor: Actor) => boolean): SceneStream[] {
    return [...this.streams.values()].filter((stream) => this.inSaves(stream, nameable) || this.replacedByLoad(stream.actor, nameable));
  }

  /** The Scenes that `replaceWithSaved` loads, by their guids: those that were loaded as the save was made, and those loaded now. */
  scenesToRestore(saved: readonly SavedStreamedScene[], nameable: (actor: Actor) => boolean): string[] {
    return [...new Set([...saved.flatMap(({ loaded, scene }) => loaded ? [scene] : []), ...this.replacedScenes(nameable).map(({ assetGuid }) => assetGuid)])];
  }

  /**
   * A save was applied to the main Scene: what it holds takes the place of all that is kept, and each loaded Scene that
   * saves hold goes, without Destroyed, with those inside it. Answers which Scenes to load now (`loadSaved`): one inside
   * with Persistent State off goes only because the one around it does, so it loads again as well.
   */
  replaceWithSaved(saved: readonly SavedStreamedScene[], nameable: (actor: Actor) => boolean): SavedStreamedScene[] {
    const states = this.host.states(), world = this.host.world();
    // What scripts had set comes first: it decides which of the Scenes that are loaded now go.
    for (const scene of saved) this.setScripted(scene);
    const wanted = new Map(saved.flatMap((scene) => scene.loaded ? [[scene.actor, scene] as const] : []));
    const loaded = this.replacedScenes(nameable);
    for (const { actor, assetGuid, state } of loaded)
      if (state !== "Unloading" && !wanted.has(actor.guid)) wanted.set(actor.guid, { actor: actor.guid, scene: assetGuid, outer: null, loaded: false, chosen: false, turnedOn: false, head: null, rows: [] });
    this.host.forgetLinks([...saved.map(({ actor }) => actor), ...states.owners()].flatMap((guid) => world.findActor(guid) ?? []));
    this.host.forgetLinks(loaded.map(({ actor }) => actor));
    this.admission.quietly(() => { for (const stream of loaded) this.retire(stream); });
    states.replace(saved);
    return [...wanted.values()];
  }

  private setScripted({ actor: guid, scene, chosen, turnedOn }: SavedStreamedScene): void {
    const actor = this.streamingActor(this.host.world().findActor(guid)), component = actor && this.streamingComponent(actor);
    if (turnedOn) component?.setVariable("persistentState", true);
    if (chosen) component?.setVariable("sceneGuid", scene);
  }

  /**
   * Loads the Scenes of `replaceWithSaved`, one after the other and those inside another after that one. One that cannot
   * load is reported, and the rest goes on. Answers those that loaded (`beginSaved`).
   */
  async loadSaved(scenes: readonly SavedStreamedScene[], warn: (message: string) => void): Promise<SceneStreamInstance[]> {
    const world = this.host.world(), main = world.currentScene, left = [...scenes], done: SceneStream[] = [];
    const over = () => this.host.stopped() || world.currentScene !== main;
    for (;;) {
      const index = left.findIndex(({ actor }) => this.streamingActor(world.findActor(actor)));
      if (index < 0 || over()) break;
      const scene = left.splice(index, 1)[0]!, actor = world.findActor(scene.actor)!;
      this.setScripted(scene);
      if (scene.loaded && !this.persistent(actor)) {
        warn(`${actorDisplayName(actor)} no longer has Persistent State on, so its Scene was not loaded.`);
        continue;
      }
      try {
        await this.load(actor);
        const stream = this.streams.get(scene.actor);
        if (stream) done.push(stream);
      } catch (error) {
        if (!over()) warn(`The Scene of ${actorDisplayName(actor)} could not load: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!over()) for (const scene of left) if (scene.loaded) warn(`The game no longer has the Scene Streaming actor ${scene.actor}, so its Scene was not loaded.`);
    return done;
  }

  /** What begins play in these Scenes has done so once this returns, in a game that is not held. */
  beginSaved(streams: readonly SceneStreamInstance[]): void {
    for (const instance of streams) {
      const stream = this.streams.get(instance.actor.guid);
      if (stream !== instance || stream.state !== "Loaded") continue;
      for (const actor of [...stream.actors]) this.admission.beginActor(actor);
      this.began(stream);
    }
  }

  /** An actor that left the World on its own leaves its stream, which would otherwise hold everything its Scene ever spawned. */
  releaseSlot(_slotId: number, owner: Actor | undefined): void {
    if (!owner) return;
    this.actorStream.get(owner)?.actors.delete(owner);
    this.forget(owner);
  }

  isStreamActor(actor: Actor): boolean {
    return this.actorStream.has(actor);
  }

  /** The streamed Scenes, in the order their streaming actors loaded them. */
  *liveScenes(): Iterable<Scene> {
    for (const stream of this.streams.values()) if (!stream.scene.destroyed) yield stream.scene;
  }

  /** The Scene asset of the streamed Scene this actor belongs to. */
  actorSceneAsset(actor: Actor): string | undefined {
    return this.actorStream.get(actor)?.assetGuid;
  }

  /** The streamed Scene instance this actor belongs to. */
  actorInstance(actor: Actor): SceneStreamInstance | undefined {
    return this.actorStream.get(actor);
  }

  /** The streamed Scene instance this streaming actor holds, loaded or on its way. */
  copyOf(streaming: Actor): SceneStreamInstance | undefined {
    return this.streams.get(streaming.guid);
  }

  /** The Scene asset this streaming actor would load now. */
  targetGuid(streaming: Actor): string {
    return this.host.sceneGuid(String(this.streamingComponent(streaming)?.getVariable("sceneGuid") ?? ""));
  }

  /** The actor is not streamed, or every stream containing it is Loaded. */
  actorReady(actor: Actor): boolean {
    return this.ready(this.actorStream.get(actor));
  }

  /** Whether any streamed Scene is still loading. */
  get loading(): boolean {
    for (const stream of this.streams.values()) if (stream.state === "Loading") return true;
    return false;
  }

  /** The actor belongs to a streamed Scene that is still loading, or to one inside such a Scene. */
  actorLoading(actor: Actor): boolean {
    for (let owner = this.actorStream.get(actor); owner; owner = this.actorStream.get(owner.actor)) {
      if (owner.state === "Loading") return true;
    }
    return false;
  }

  /** As `actorReady`, for the stream owning a Scene, actor or component. */
  ownerReady(owner?: EngineObject | null): boolean {
    return this.ready(this.streamFor(owner));
  }

  /** The Scene is a streamed instance and it is ready. */
  sceneReady(scene: Scene): boolean {
    const stream = this.streamFor(scene);
    return stream !== undefined && this.ready(stream);
  }

  /** The streamed Scene a Scene, actor or component belongs to. */
  sceneFor(owner?: EngineObject | null): Scene | undefined {
    return this.streamFor(owner)?.scene;
  }

  resolveInstanceId(owner: EngineObject | null | undefined, id: string): string {
    return this.streamFor(owner)?.idMap.get(id) ?? id;
  }

  /** Scenes of all live streams, in load order. */
  scenes(): Scene[] {
    return [...this.streams.values()].map((stream) => stream.scene);
  }

  /** A script spawn on behalf of `owner` is refused while its stream is not ready. */
  canSpawnFor(owner?: EngineObject | null): boolean {
    const stream = this.streamFor(owner);
    return !(stream && (owner?.destroyed || !this.ready(stream)));
  }

  /**
   * A script-spawned actor joins the stream of the owner that spawned it. Adoption happens before the actor enters
   * the World and only into a ready stream, so no actor's readiness changes: physics meets the actor as a spawn.
   * Its transform is relative to the streaming actor, the space a streamed root actor's transform is in (which
   * already holds the stream component's Transform), so it is kept as given.
   */
  adoptSpawned(owner: EngineObject | null | undefined, actor: Actor): void {
    const stream = this.streamFor(owner);
    if (!stream) return;
    stream.actors.add(actor);
    this.actorStream.set(actor, stream);
    actor.setVariable("parentId", stream.actor.guid);
  }

  /** Each ready streamed Scene's Tick, while the main Scene may still tick. */
  tickScenes(dt: number, canTick: () => boolean): void {
    for (const stream of this.streams.values()) {
      if (!canTick()) break;
      // Its SceneScript ticks once its Begin Play has run.
      if (stream.scene.ticks && this.ready(stream) && this.admission.isCreated(stream.scene)) {
        const world = this.host.world();
        stream.scene.callOnTick({ dt, tickIndex: world.clock.tickIndex, world });
      }
    }
  }

  targetSceneName(target: unknown): string {
    const actor = this.streamingActor(target);
    const component = actor && this.streamingComponent(actor);
    if (!component) return "";
    const guid = String(component.getVariable("sceneGuid") ?? "");
    if (!guid) return "";
    // `sceneName` is the authored target's: a script sets only the target.
    return this.host.sceneDocument(guid)?.name ?? this.host.assetName(this.host.sceneGuid(guid)) ?? String(component.getVariable("sceneName") ?? "");
  }

  state(target: unknown): SceneStreamingState {
    const actor = this.streamingActor(target);
    return actor ? this.streams.get(actor.guid)?.state ?? "Unloaded" : "Unloaded";
  }

  progress(target: unknown): number {
    const actor = this.streamingActor(target);
    return actor ? this.streams.get(actor.guid)?.progress ?? 0 : 0;
  }

  /** The running load of this streaming actor's Scene: another number after each Unload. */
  loadIdOf(actor: Actor): number | undefined {
    return this.streams.get(actor.guid)?.loadId;
  }

  load(target: unknown, blocking = false): Promise<void> {
    const actor = this.streamingActor(target);
    if (this.host.stopped() || !actor) return Promise.reject(new Error("Scene streaming requires a live SceneStreamingActor Target."));
    const existing = this.streams.get(actor.guid);
    if (existing) {
      if (existing.state === "Unloading") return Promise.reject(new Error("The target scene is unloading."));
      if (existing.state === "Loaded") return Promise.resolve();
      return this.withBlock(existing.promise, blocking);
    }
    const component = this.streamingComponent(actor);
    const key = String(component?.getVariable("sceneGuid") ?? "");
    const document = this.host.sceneDocument(key);
    if (!document && (!key || !this.host.acquireScene())) return Promise.reject(new Error(`The target scene is not available: ${key || "No Scene Selected"}.`));
    if (document && document.settings.physicsWorld !== this.host.physicsWorldKind())
      return Promise.reject(new Error("Streamed scenes must use the parent scene's Physics World."));
    const guid = this.host.sceneGuid(key);
    for (let ancestor = this.actorStream.get(actor); ancestor; ancestor = this.actorStream.get(ancestor.actor)) {
      if (ancestor.state === "Unloading" || this.streams.get(ancestor.actor.guid) !== ancestor)
        return Promise.reject(new Error("The containing scene is unloading."));
      if (ancestor.assetGuid === guid) return Promise.reject(new Error("Recursive scene streaming is not supported."));
    }
    // The played scene contains every stream, so it is above them all.
    if (this.host.world().currentScene?.assetGuid === guid) return Promise.reject(new Error("Recursive scene streaming is not supported."));
    const loadId = ++this.loadId;
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
    // Cancellation may happen before a graph attaches its awaited continuation.
    void promise.catch(() => {});
    // With Persistent State its actors have the same ids after every load, as the messages for them carry the load's.
    const persistent = this.persistent(actor), states = this.host.states();
    if (!persistent) states.drop(actor.guid);
    const restore = persistent ? states.restore(actor.guid, guid) : null;
    const scene = new Scene({ guid: persistent ? `stream:${actor.guid}` : `stream:${actor.guid}:${loadId}`, assetGuid: guid, sceneName: document?.name ?? String(component?.getVariable("sceneName") ?? guid),
      hooks: this.host.embeddedScriptHooks() });
    const stream: SceneStream = { actor, loadId, assetGuid: guid, state: "Loading", progress: 0,
      actors: new Set(), idMap: new Map(), scene, controller: new AbortController(), realized: false, notified: false,
      documentIds: new Map(), restore, settled: false,
      promise, resolve, reject };
    this.streams.set(actor.guid, stream);
    this.host.markUnsupportedInstance(scene.guid);
    this.streamScenes.set(scene, stream);
    const operation = this.withBlock(promise, blocking);
    this.host.emit({ type: "sceneStreamLoading", actorGuid: actor.guid, streamLoadId: loadId });
    void Promise.resolve().then(async () => {
      let prepared = document;
      const acquireScene = this.host.acquireScene();
      if (acquireScene) {
        const acquisition = acquireScene(guid, { consumer: `actor "${actorDisplayName(actor)}"`, signal: stream.controller.signal,
          stream: { actorGuid: actor.guid, streamLoadId: loadId },
          onProgress: (progress) => { if (stream.state === "Loading") stream.progress = Math.max(stream.progress, sceneFilesProgress(progress)); } }).then((source) => {
          if (stream.controller.signal.aborted || this.streams.get(actor.guid) !== stream) {
            source.release();
            throw sceneRealizationCancelled();
          }
          stream.source = source;
          return source.scene;
        });
        prepared = await waitForSceneWork(acquisition, stream.controller.signal);
      }
      stream.controller.signal.throwIfAborted();
      if (!prepared) throw new Error(`The target scene is not available: ${guid}.`);
      if (prepared.settings.physicsWorld !== this.host.physicsWorldKind())
        throw new Error("Streamed scenes must use the parent scene's Physics World.");
      stream.scene.setVariable("sceneName", prepared.name);
      const classes = restore?.classAssets();
      const failed = classes?.length ? await waitForSceneWork(this.host.loadClasses(classes, scene.guid), stream.controller.signal) : undefined;
      await runSceneRealizationWork(this.realize(stream, prepared, component!, new Set(failed?.keys())), stream.controller.signal,
        this.host.cooperativeLoading());
    }).catch((error: unknown) => {
      if (this.streams.get(actor.guid) !== stream || stream.state === "Unloading") return;
      this.retire(stream, error);
    });
    return operation;
  }

  notifyProgress(actorGuid: string, streamLoadId: number, progress: number): void {
    const stream = this.streams.get(actorGuid);
    if (!stream || stream.loadId !== streamLoadId || stream.state !== "Loading" || !Number.isFinite(progress)) return;
    stream.progress = Math.max(stream.progress, sceneResourcesProgress(progress));
  }

  notifyReady(actorGuid: string, streamLoadId: number): void {
    const stream = this.streams.get(actorGuid);
    if (this.host.stopped() || !stream || stream.loadId !== streamLoadId || stream.state !== "Loading" || !stream.notified || !this.actorReady(stream.actor)) return;
    try {
      stream.state = "Loaded";
      this._readinessRevision++;
      this.host.syncPhysics();
      this.host.navigation().registerAgents();
      this.host.navigation().registerObstacles();
      stream.progress = 1;
      this.beginning.set(stream, false);
      this.host.arrived(stream.actor);
      for (const pending of [...this.streams.values()]) this.publishRealized(pending);
      stream.restore?.enter();
      this.admission.flush();
      // After the streamed actors' Begin Play, as Scene Loaded follows the main
      // scene's: the stream's Scene is admitted with its actors (not while paused).
      this.admission.run(stream.scene, () => {
        this.began(stream);
      });
      // Only a completed admission loads the stream; a throw above rejects the load instead.
      stream.resolve();
      if (this.host.heldByUser()) this.announceHeld();
    } catch (error) {
      this.retire(stream, error);
    }
  }

  /** All of the Scene has begun play, once for each load. */
  private began(stream: SceneStream): void {
    const current = () => this.streams.get(stream.actor.guid) === stream;
    if (!current() || stream.state !== "Loaded" || stream.settled) return;
    this.settle(stream);
    if (!current() || !(stream.actor instanceof SceneStreamingActor)) return;
    this.announced.add(stream);
    this.host.world().notifyStreamedSceneLoaded(stream.actor, stream.scene);
  }

  /** The Scene has begun play: its kept state goes back in, and Event On State Restored runs on all of it. */
  private settle(stream: SceneStream): void {
    const { restore } = stream;
    if (restore) {
      const loading = this.host.gameLoading();
      this.admission.quietly(() => loading.restore(() => restore.settle()));
      stream.restore = null;
      for (const owner of [...stream.actors, stream.scene])
        if (!owner.destroyed) this.admission.guard(() => loading.event(true, () => this.host.stateRestored(owner)));
    }
    stream.settled = true;
  }

  /** As the main Scene's (`SceneRealizer.noteTick`): each loaded stream shows from the first tick that runs its actors. */
  noteTick(): void {
    this.forgetTurnedOff();
    if (this.beginning.size > 0 && this.admission.canTickScene())
      for (const stream of this.beginning.keys()) if (this.actorReady(stream.actor)) this.beginning.set(stream, true);
  }

  /** Turning Persistent State off forgets what it kept, for a Scene that is unloaded too. */
  private forgetTurnedOff(): void {
    const states = this.host.states();
    if (states.empty) return;
    for (const guid of states.owners()) {
      const actor = this.host.world().findActor(guid);
      if (actor && !this.persistent(actor)) { states.drop(guid); break; }
    }
  }

  announceBegan(): void {
    for (const [stream, ticked] of this.beginning) if (ticked) this.emitBegan(stream);
  }

  announceHeld(): void {
    if (this.beginning.size === 0) return;
    this.host.publishSnapshot();
    for (const stream of this.beginning.keys()) this.emitBegan(stream);
  }

  private emitBegan(stream: SceneStream): void {
    this.beginning.delete(stream);
    if (this.streams.get(stream.actor.guid) === stream)
      this.host.emit({ type: "sceneStreamBegan", actorGuid: stream.actor.guid, streamLoadId: stream.loadId });
  }

  notifyFailed(actorGuid: string, streamLoadId: number, message: string): void {
    const stream = this.streams.get(actorGuid);
    if (stream?.loadId === streamLoadId) this.retire(stream, new Error(message));
  }

  unload(target: unknown, blocking = false): Promise<void> {
    const actor = this.streamingActor(target);
    if (!actor) return Promise.reject(new Error("Scene streaming requires a live SceneStreamingActor Target."));
    const stream = this.streams.get(actor.guid);
    if (!stream) return Promise.resolve();
    if (stream.unloadPromise) return this.withBlock(stream.unloadPromise, blocking);
    const kept = stream.writing = this.toKeep(stream, this.actorStream.get(actor)?.actor.guid ?? null);
    stream.state = "Unloading";
    this._readinessRevision++;
    stream.progress = 0;
    stream.controller.abort(sceneRealizationCancelled());
    const controller = new AbortController();
    const operation = Promise.resolve().then(async () => {
      try {
        await runSceneRealizationWork(this.keepThenRemove(stream, kept), controller.signal, this.host.cooperativeLoading());
      } catch (error) {
        // A failed despawn still retires the stream, so its actor can load again.
        this.retire(stream, error);
        throw error;
      }
      this.retire(stream);
      if (!this.host.stopped()) this.host.publishSnapshot();
    });
    stream.unloadPromise = operation;
    return this.withBlock(operation, blocking);
  }

  /** Retire every stream (Stop, or the main Scene's replacement). */
  retireAll(): void {
    for (const stream of [...this.streams.values()]) this.retire(stream);
  }

  /** Retire streams whose streaming actor has left the World. */
  retireDetached(): void {
    for (const stream of this.streams.values()) {
      if (!this.detached(stream)) continue;
      // Retirement can reenter and change the table; retire from a stable copy.
      for (const candidate of [...this.streams.values()]) {
        if (this.detached(candidate)) this.retire(candidate);
      }
      break;
    }
  }

  private streamFor(owner?: EngineObject | null): SceneStream | undefined {
    if (owner instanceof Scene) return this.streamScenes.get(owner);
    const actor = owner instanceof Actor ? owner : owner instanceof ActorComponent ? owner.owner : null;
    return actor ? this.actorStream.get(actor) : undefined;
  }

  private ready(stream: SceneStream | undefined): boolean {
    for (let owner = stream; owner; owner = this.actorStream.get(owner.actor)) {
      if (owner.state !== "Loaded" || this.streams.get(owner.actor.guid) !== owner) return false;
    }
    return true;
  }

  private detached(stream: SceneStream): boolean {
    return stream.actor.destroyed || stream.actor.world !== this.host.world();
  }

  private streamingActor(target: unknown): Actor | null {
    const world = this.host.world();
    return target instanceof Actor && !target.destroyed && target.world === world &&
      world.classRegistry.isA(target.classId, "SceneStreamingActor") ? target : null;
  }

  /** The component whose Scene this actor streams: its first. */
  streamingComponent(actor: Actor): ActorComponent | undefined {
    return actor.components.find((component) => !component.destroyed && component.classId === "SceneStreamingComponent");
  }

  private withBlock(operation: Promise<void>, blocking: boolean): Promise<void> {
    return blocking ? this.host.blocks().hold(operation) : operation;
  }

  private *realize(stream: SceneStream, document: SerializedScene, component: ActorComponent, failedClasses: ReadonlySet<string>): Generator<void, void, unknown> {
    const world = this.host.world();
    const checkpoint = () => {
      stream.controller.signal.throwIfAborted();
      if (this.host.stopped() || stream.actor.destroyed || stream.actor.world !== world) throw sceneRealizationCancelled();
    };
    checkpoint();
    const { restore } = stream, loading = this.host.gameLoading();
    /** The Scene's own objects enter as those of a restore when they are built from kept state (`GameLoading`). */
    const enter = (create: () => void) => { if (restore) loading.restore(create); else create(); };
    if (restore) yield* restore.read();
    const placed = restore ? restore.placed(document.actors) : document.actors, documentIds = new Map<Actor, string>();
    stream.document = document;
    stream.documentIds = documentIds;
    const cloned = yield* cloneSceneStreamingActorsSteps(placed, { instanceId: stream.scene.guid, parentActorId: stream.actor.guid });
    stream.idMap = cloned.idMap;
    // The load-time pose: a copy, since the component's live transform changes in place.
    const origin = stream.origin = copyTransform(componentActorTransform(component));
    for (const [index, serialized] of cloned.actors.entries()) {
      checkpoint();
      const actor = this.host.createActor(serialized);
      if (actor) {
        if (serialized.parentId === stream.actor.guid) actor.transform = composeParentChildTransform(origin, actor.transform);
        stream.actors.add(actor);
        this.actorStream.set(actor, stream);
        documentIds.set(actor, placed[index]!.id);
      }
      yield;
    }
    hydrateScenePropertyReferences([...stream.actors]);
    if (restore) {
      yield* restore.createSpawned(document.name, failedClasses, (actor) => {
        stream.actors.add(actor);
        this.actorStream.set(actor, stream);
      });
      yield* restore.write(this.live(stream));
    }
    let realized = 0;
    for (const actor of stream.actors) {
      checkpoint();
      this.host.scripts().bindInterfaceHandlers(actor);
      enter(() => this.host.realizeActor(actor, checkpoint));
      stream.progress = sceneActorsProgress(++realized, stream.actors.size);
      yield;
    }
    checkpoint();
    // A streamed actor without a scene parent is a root of its instance.
    this.host.breakParentCycles(stream.actors, (actor) => {
      actor.setVariable("parentId", stream.actor.guid);
      actor.transform = composeParentChildTransform(origin, actor.transform);
    });
    this.host.scripts().bindInterfaceHandlers(stream.scene);
    enter(() => stream.scene.callOnCreation());
    restore?.writeScript();
    world.flushPending();
    stream.realized = true;
    stream.progress = SCENE_ACTORS_PROGRESS;
    this.publishRealized(stream);
  }

  private publishRealized(stream: SceneStream): void {
    if (!stream.realized || stream.notified || stream.state !== "Loading" || !this.actorReady(stream.actor)) return;
    stream.notified = true;
    this.host.publishSnapshot();
    if (this.streams.get(stream.actor.guid) !== stream) return;
    this.host.emit({ type: "sceneStreamRealized", actorGuid: stream.actor.guid, streamLoadId: stream.loadId,
      slotIds: [...stream.actors].flatMap((actor) => { const slot = this.host.slot(actor); return slot === undefined ? [] : [slot]; }) });
    if (!this.host.deferModelsReady()) this.notifyReady(stream.actor.guid, stream.loadId);
  }

  private *removeActors(stream: SceneStream): Generator<void, void, unknown> {
    for (const child of stream.actors) {
      if (this.streams.get(stream.actor.guid) !== stream) return;
      const nested = this.streams.get(child.guid);
      if (nested) {
        nested.state = "Unloading";
        this._readinessRevision++;
        nested.progress = 0;
        nested.controller.abort(sceneRealizationCancelled());
        yield* this.removeActors(nested);
        this.retire(nested);
      }
      // Another unload or Stop can drain this same subtree while we yield.
      if (this.streams.get(stream.actor.guid) !== stream) return;
      if (!stream.actors.has(child)) continue;
      this.removeActor(stream, child);
      yield;
    }
  }

  private removeActor(stream: SceneStream, actor: Actor): void {
    this.host.removeActor(actor);
    this.host.navigation().removeActor(actor.guid);
    stream.actors.delete(actor);
    // Destruction hooks belong to this actor's budget, not a final subtree batch.
    // flushPending drains queues; it does not rescan the remaining world itself.
    this.host.world().flushPending();
  }

  private retire(stream: SceneStream, failure?: unknown): void {
    if (this.streams.get(stream.actor.guid) !== stream) return;
    this.host.releaseAssets(stream.scene.guid);
    const wasLoaded = stream.state === "Loaded";
    stream.state = "Unloading";
    this._readinessRevision++;
    stream.progress = 0;
    stream.controller.abort(sceneRealizationCancelled());
    this.streams.delete(stream.actor.guid);
    this.beginning.delete(stream);
    this.host.emit({ type: "sceneStreamRemoved", actorGuid: stream.actor.guid, streamLoadId: stream.loadId });
    for (const actor of stream.actors) this.removeActor(stream, actor);
    this.host.world().flushPending();
    stream.scene.callOnDestroyed();
    stream.scene.destroyed = true;
    this.host.cancelInvalidTweens();
    this.admission.drop(stream.scene);
    // Paired with Streamed Scene Loaded; a stream that never became ready is silent.
    if (this.announced.delete(stream) && stream.actor instanceof SceneStreamingActor) {
      this.host.world().notifyStreamedSceneUnloaded(stream.actor, stream.scene);
    }
    // A graph may retain a destroyed actor reference. Its WeakMap ownership
    // must not retain the rest of the unloaded instance through this set.
    stream.actors.clear();
    stream.idMap = new Map();
    stream.documentIds = new Map();
    stream.document = undefined;
    stream.restore = null;
    stream.writing = undefined;
    this.host.syncPhysics();
    stream.source?.release();
    stream.source = undefined;
    if (failure || !wasLoaded) stream.reject(failure ?? sceneRealizationCancelled());
    else stream.resolve();
  }
}

interface SceneStreamHostDeps {
  streams: SceneStreams;
  /** Scripts load and unload through it, so that Auto Load leaves their Scenes alone. */
  autoStreams: Pick<SceneAutoStreams, "load" | "unload">;
  world(): World;
}

/** Script Scene reference and streaming calls: load, unload, state, progress and instance ids. */
export function createSceneStreamHostBindings(deps: SceneStreamHostDeps): Pick<ScriptHostServices,
  "getSceneReference" | "getTargetSceneName" | "loadScene" | "unloadScene" | "isSceneLoaded" |
  "getSceneLoadProgress" | "getSceneState" | "resolveInstanceId" | "clearPersistentState"> {
  const { streams, autoStreams } = deps;
  return {
    getSceneReference: (owner) => {
      // Subsystems have no stream, so they read the main Scene.
      const scene = streams.sceneFor(owner) ?? deps.world().currentScene;
      return scene && !scene.destroyed ? scene : null;
    },
    getTargetSceneName: (target) => streams.targetSceneName(target),
    loadScene: (target, blocking) => autoStreams.load(target, blocking),
    unloadScene: (target, blocking) => autoStreams.unload(target, blocking),
    clearPersistentState: (target) => streams.clearPersistentState(target),
    isSceneLoaded: (target) => streams.state(target) === "Loaded",
    getSceneLoadProgress: (target) => streams.progress(target),
    getSceneState: (target) => streams.state(target),
    resolveInstanceId: (owner, id) => streams.resolveInstanceId(owner, id),
  };
}
