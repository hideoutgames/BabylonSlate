import { isInfiniteLoopError } from "@haptic/debugger";
import {
  Actor,
  ActorComponent,
  GameInstance,
  GameSubsystem,
  MaterialObject,
  PostProcessMaterialObject,
  Scene,
  SceneLayer,
  SceneLayerPostProcessing,
  SceneSubsystem,
  type EngineObject,
  type LifecycleHooks,
  type TickContext,
  type World,
} from "@haptic/object-model";
import type { GameLoading } from "./game-loading";
import { CODE_COMPONENT_CLASS_ID } from "@haptic/core";
import type { SceneLayers } from "./scene-layers";
import type { SceneStreams } from "./scene-streams";
import type { SimulationBlocks } from "./simulation-blocks";

interface OwnerAdmissionHost {
  world(): World;
  stopped(): boolean;
  paused(): boolean;
  /** A Save Game boundary is capturing or applying a checkpoint. */
  saveBoundaryActive(): boolean;
  /** The main Scene is still preparing (its load or Play boot loading). */
  sceneLoading(): boolean;
  streams(): Pick<SceneStreams, "actorReady" | "sceneReady" | "loading" | "actorLoading" | "actorInstance">;
  blocks(): Pick<SimulationBlocks, "active">;
  layers(): Pick<SceneLayers, "get" | "running" | "anyReady">;
  releaseAssets(ownerGuid: string): void;
  /** A destroyed owner's script state goes: its dispatcher bindings and flow state (`ScriptHost.releaseObject`). */
  releaseScriptState(owner: EngineObject): void;
  /**
   * An owner entered the world (its creation hook fired) and its scripts are active: it receives Global Events from
   * now on (`ScriptHost.activateGlobalEvents`), also before its own Begin Play or On Init has run.
   */
  activateScriptState(owner: EngineObject): void;
  /** Before `beginPlayOnLoad` of an actor is read: a Code class sets it in its constructor (`ScriptHost.construct`). */
  constructScript?(actor: Actor): void;
  /** Whether a save is being restored, and by it this owner (`GameLoading`). Absent for a host without saves. */
  gameLoading?(): GameLoading;
  /** The owner's creation has run (or a checkpoint restored it): it may now join per-step script work (Event Physics Tick). */
  ownerCreated?(owner: EngineObject): void;
  /** Right before the Begin Play of an actor's components and its own: its physics body is created if no physics pass has made it yet. */
  prepareActorCreation?(actor: Actor): void;
  reportError(error: unknown): void;
}

/** An owner's waiting work. `order` ascends as owners join the queue, across every group. */
interface WaitingOwner {
  owner: EngineObject;
  actions: Array<() => void>;
  /** An actor's work that comes before its components and itself begin play (`runBeforeCreation`). */
  ahead: Array<() => void>;
  order: number;
  group: WaitingGroup;
}

/**
 * The waiting owners one gate holds: the actors (with their components and materials) of one Scene Layer, of one
 * streamed Scene or of the main Scene; those not in the World yet while it holds no others back; or every other owner
 * (`actor` null), which has no gate in common.
 */
interface WaitingGroup {
  key: unknown;
  /** For actors not in the World: how many had spawned when they joined. None of them enters before that moves. */
  spawned: number | null;
  /** One actor of the group: the gate reads the same for all of them. */
  actor: Actor | null;
  waiting: Map<EngineObject, WaitingOwner>;
  /** The newest owner's `order`. */
  newest: number;
}

/** Keys of the groups that have neither a Scene Layer nor a streamed Scene. */
const MAIN_SCENE = "main scene", UNGATED = "ungated";

const inSceneLayer = (owner: EngineObject): boolean => owner instanceof SceneLayer || !!actorOf(owner)?.sceneLayerId;

/** The actor `owner` is, belongs to as a component, or is a material of; null for any other object. */
function actorOf(owner: EngineObject): Actor | null {
  return owner instanceof Actor ? owner : owner instanceof ActorComponent ? owner.owner
    : owner instanceof MaterialObject ? owner.component.owner : null;
}

/**
 * Owner-action admission: the tick and run gates for the main Scene, actors,
 * Scene Layers and subsystems, the per-owner queues of script work that waits
 * for its owner (creation, notifications, deferred playback), their flushes,
 * creation/destruction bookkeeping and the script error guard.
 */
export class OwnerAdmission {
  private readonly pending = new Map<EngineObject, WaitingOwner>();
  /**
   * `pending` by gate. A load realizes its actors one by one and each spawn flushes: a group whose gate is closed is
   * passed over whole, so realizing N actors does not visit N waiting owners N times.
   */
  private readonly groups = new Map<unknown, WaitingGroup>();
  private nextOrder = 1;
  /** What scripts told actors that enter the world as the running tick phase ends, in call order. */
  private spawnCalls: Array<{ actor: Actor; object: EngineObject; call: () => void }> = [];
  /** What goes now leaves without On Destroyed (`quietly`). */
  private quiet = false;
  /** Nonzero while `flush` runs queued owner work. */
  private flushing = 0;
  private readonly created = new WeakSet<EngineObject>();
  /** Actors whose scripts are active, with those of the components they came with. */
  private readonly activated = new WeakSet<Actor>();
  /** Actors that entered play, and whether each was being destroyed by then. */
  private readonly entered = new WeakMap<Actor, boolean>();
  private readonly host: OwnerAdmissionHost;
  /** `loadingActors`, bound once: queries run every tick. */
  private readonly isLoading = (actor: Actor): boolean =>
    (!actor.sceneLayerId && this.host.sceneLoading()) || this.host.streams().actorLoading(actor);

  constructor(host: OwnerAdmissionHost) { this.host = host; }

  canTickScene(): boolean {
    return !this.host.paused() && !this.host.saveBoundaryActive() && !this.host.sceneLoading() && !this.host.stopped() &&
      !this.host.blocks().active;
  }

  hasReadyLayers(): boolean {
    if (this.host.stopped() || this.host.blocks().active) return false;
    return this.host.layers().anyReady();
  }

  canTickActor(actor: Actor, ignorePause = false): boolean {
    const streams = this.host.streams();
    if ((!ignorePause && this.host.paused()) || this.host.stopped() || actor.destroyed || this.host.blocks().active || !streams.actorReady(actor)) return false;
    if (!actor.sceneLayerId) return this.canTickScene();
    return this.host.layers().running(actor.sceneLayerId);
  }

  /**
   * Tells which actors a world query for scripts leaves out: those of a Scene that is still loading, which enter the
   * game as their Begin Play runs. Null while no Scene loads.
   */
  loadingActors(): ((actor: Actor) => boolean) | null {
    return this.host.sceneLoading() || this.host.streams().loading ? this.isLoading : null;
  }

  canRun(owner: EngineObject): boolean {
    const stopped = this.host.stopped();
    if (this.host.paused() && !stopped) return false;
    if (this.host.saveBoundaryActive()) return false;
    if (owner instanceof GameSubsystem) return this.canRunGameSubsystem(owner);
    const world = this.host.world();
    const streams = this.host.streams();
    const blocked = this.host.blocks().active;
    // Callable from creation until its On End returns, even while its Scene
    // prepares or Play stops (a sibling's On End may still call it); its own
    // lifecycle waits for the Scene (canRunSceneSubsystem).
    if (owner instanceof SceneSubsystem) {
      return !owner.destroyed && owner.scene === world.currentScene &&
        (stopped || !blocked);
    }
    if (stopped || owner.destroyed || blocked) return false;
    if (owner instanceof PostProcessMaterialObject)
      return owner.isCurrent() && this.canRun(owner.owner);
    if (owner === world.gameInstance) return true;
    // The Scene Layer post-processing belongs to the session, as the Game Instance does.
    if (owner instanceof SceneLayerPostProcessing) return owner === world.sceneLayerPostProcessing;
    const actor = actorOf(owner);
    if (actor) return actor.world === world && this.canTickActor(actor);
    if (owner instanceof SceneLayer) {
      const layers = this.host.layers();
      return layers.get(owner.guid)?.layer === owner && layers.running(owner.guid);
    }
    if (owner instanceof Scene) {
      return (owner === world.currentScene || (!this.host.paused() && streams.sceneReady(owner))) && this.canTickScene();
    }
    // Detached components and superseded GameInstances have no active owner.
    return !(owner instanceof ActorComponent || owner instanceof MaterialObject || owner instanceof GameInstance);
  }

  /** A SceneSubsystem's On Init, Tick and notifications: its Scene may run. */
  canRunSceneSubsystem(subsystem: SceneSubsystem): boolean {
    return !subsystem.ended && subsystem.scene === this.host.world().currentScene && this.canTickScene();
  }

  /**
   * Deferred owner work waits for the owner (a SceneSubsystem's for its
   * Scene). World actors and their components also wait while a current
   * SceneSubsystem has queued work (On Init first), so every subsystem hears
   * Spawned right before the actor's Begin Play.
   */
  canRunActions(owner: EngineObject): boolean {
    if (owner instanceof SceneSubsystem) return this.canRunSceneSubsystem(owner);
    if (!this.canRun(owner)) return false;
    const actor = owner instanceof Actor ? owner : owner instanceof ActorComponent ? owner.owner : null;
    return !actor || !!actor.sceneLayerId || this.host.world().getSceneSubsystems().every(
      (subsystem) => subsystem.ended || !this.pending.get(subsystem)?.actions.length);
  }

  /** Run now when the owner's actions may run, else queue it behind the owner's earlier work. */
  run(owner: EngineObject, action: () => void): void {
    if (this.canRunActions(owner)) { action(); return; }
    if (this.host.stopped() || owner.destroyed) return;
    this.waitingFor(owner).actions.push(action);
  }

  /**
   * As `run`, for what comes before an actor and its components begin play: Event On Scene Actor Spawned, and its
   * sounds and effects that play on start. Other work that waits for an actor (an event it hears) keeps its place.
   */
  runBeforeCreation(actor: Actor, action: () => void): void {
    if (this.canRunActions(actor)) { action(); return; }
    if (this.host.stopped() || actor.destroyed) return;
    this.waitingFor(actor).ahead.push(action);
  }

  private waitingFor(owner: EngineObject): WaitingOwner {
    const waiting = this.pending.get(owner);
    if (waiting) return waiting;
    const group = this.groupFor(owner);
    const entry: WaitingOwner = { owner, actions: [], ahead: [], order: this.nextOrder++, group };
    this.pending.set(owner, entry);
    this.groups.set(group.key, group);
    group.waiting.set(owner, entry);
    group.newest = entry.order;
    return entry;
  }

  /** As `run`, but behind work already queued for the owner even while that queue drains. */
  runAfterQueued(owner: EngineObject, action: () => void): void {
    // An empty queue is one being drained (its On Init may be running).
    const queued = this.pending.get(owner)?.actions;
    if (queued && queued.length > 0) queued.push(action);
    else this.run(owner, action);
  }

  /**
   * Whether `object` belongs to an actor this tick phase spawned, which enters the world as the phase ends. `call` then
   * runs behind that actor's Begin Play and the playback its components start with, after every earlier call made this
   * way; an actor or object destroyed first drops it.
   */
  runOnceSpawned(object: EngineObject, call: () => void): boolean {
    const actor = actorOf(object);
    if (!actor || !this.host.world().isSpawnQueued(actor)) return false;
    this.spawnCalls.push({ actor, object, call });
    return true;
  }

  /**
   * Runs the calls of `runOnceSpawned`: a tick phase has ended and its spawns have entered the world. Never part of
   * `flush`, which a Begin Play that spawns an actor reaches while it still runs.
   */
  flushSpawnCalls(): void {
    const calls = this.spawnCalls;
    if (calls.length === 0) return;
    this.spawnCalls = [];
    for (const { actor } of calls) this.drainActor(actor);
    for (const { actor, object, call } of calls) this.run(actor, () => { if (!object.destroyed) this.guard(call); });
  }

  /**
   * An owner's authored creation (Begin Play, On Init), once it may run. The owner's scripts are active from this
   * call, which the world makes as the owner enters it: it receives Global Events at once, so every owner a load
   * realizes together (a Scene, a streamed Scene, a Scene Layer, an actor with its components) registers before the
   * first Begin Play of that load, which waits for the load in `run`. An actor's components are created before it, so
   * the first of them brings the actor and the others along.
   */
  runCreation(owner: EngineObject, create: () => void): void {
    const actor = owner instanceof Actor ? owner : owner instanceof ActorComponent ? owner.owner : null;
    if (actor && !this.activated.has(actor)) {
      this.activated.add(actor);
      if (!actor.destroyed) this.host.activateScriptState(actor);
      // A Code Component takes its class as it is created.
      for (const component of actor.components) if (!component.destroyed && component.classId !== CODE_COMPONENT_CLASS_ID) this.host.activateScriptState(component);
    }
    if (!owner.destroyed && owner !== actor) this.host.activateScriptState(owner);
    const loading = this.host.gameLoading?.(), ofRestore = loading?.makes === true;
    if (ofRestore && actor && !actor.destroyed && !inSceneLayer(owner)) this.host.constructScript?.(actor);
    // An actor that a load makes has its saved values by now: it begins play once the load is done, which then puts
    // them back (`SaveGameWorld.settle`), unless its Class turned Begin Play on Load off. So does one in a Scene Layer
    // (a Layer Component's content), which no save holds. What New Game makes again does not begin play. The actors of a
    // streamed Scene that comes back from its kept state (`SceneStreams.realize`) are of a restore as well.
    const begins = this.host.saveBoundaryActive() ? ofRestore && actor?.beginPlayOnLoad === true : !ofRestore || actor?.beginPlayOnLoad !== false;
    if (!begins && !inSceneLayer(owner)) {
      this.created.add(owner);
      this.join(owner, actor);
      return;
    }
    this.run(owner, () => {
      // The first of an actor and its components. Spawned before a SceneSubsystem existed: it hears about it now.
      if (actor && !this.entered.has(actor)) {
        this.entered.set(actor, actor.destroyQueued);
        this.host.world().notifyActorEnteringPlay(actor);
        if (!actor.destroyed) this.host.prepareActorCreation?.(actor);
        this.drainAhead(actor);
      }
      // One of its components has destroyed the actor: neither the others nor the actor begin play any more.
      if (actor && actor.destroyQueued && !this.entered.get(actor)) return;
      this.created.add(owner);
      if (loading) loading.event(ofRestore, () => this.guard(create)); else this.guard(create);
      // After Begin Play: the first Event Physics Tick never runs ahead of it.
      this.join(owner, actor);
    });
  }

  /** Per-step script work runs an actor before its components, as Event Tick does, though they begin play before it. */
  private join(owner: EngineObject, actor: Actor | null): void {
    if (owner !== actor && actor && !this.created.has(actor)) return;
    this.host.ownerCreated?.(owner);
    if (owner === actor) for (const component of actor.components) if (this.created.has(component)) this.host.ownerCreated?.(component);
  }

  /**
   * An owner's authored destruction: dropped queued work, and On Destroyed only after its creation ran. Its script
   * state goes either way, after On Destroyed (which may still Call its dispatchers): an owner destroyed before Begin
   * Play, during a save boundary or without a script still had dispatcher bindings others made to it. A load removes
   * actors without a word, as it makes them, but for what is in a Scene Layer, which no save holds.
   */
  runDestroyed(owner: EngineObject, destroy: () => void): void {
    this.host.releaseAssets(owner.guid);
    this.drop(owner);
    try {
      if ((this.quiet || this.host.saveBoundaryActive()) && !inSceneLayer(owner)) return;
      if (!this.created.has(owner)) return;
      const loading = this.host.gameLoading?.();
      if (loading?.makes) loading.event(true, () => this.guard(destroy)); else this.guard(destroy);
      // The owner still counts as valid in its hook, so it may have asked for more.
      this.host.releaseAssets(owner.guid);
    } finally {
      this.host.releaseScriptState(owner);
    }
  }

  /** Runs `work`, whose removals no script hears of: actors that a restore takes back out. */
  quietly(work: () => void): void {
    const before = this.quiet;
    this.quiet = true;
    try { work(); } finally { this.quiet = before; }
  }

  /** The owner's authored creation has run (or a checkpoint restored it). */
  isCreated(owner: EngineObject): boolean {
    return this.created.has(owner);
  }

  flush(): void {
    this.flushing++;
    try {
      // SceneSubsystems first: their On Init precedes the Begin Play it releases.
      for (const owner of this.groups.get(UNGATED)?.waiting.keys() ?? []) {
        if (owner instanceof SceneSubsystem) this.drain(owner);
      }
      this.drainInOrder();
    } finally {
      this.flushing--;
    }
  }

  /**
   * A newly spawned actor's queued work. Spawned from queued work (an On Init
   * or Begin Play): only this actor's work runs now; other owners wait until
   * that handler returns.
   */
  flushSpawned(actor: Actor): void {
    if (this.flushing > 0) {
      this.drainActor(actor);
    } else this.flush();
  }

  /** Runs what waits for an actor and its components, its Begin Play included, as far as it may run. */
  beginActor(actor: Actor): void { this.drainActor(actor); }

  drop(owner: EngineObject): void {
    const waiting = this.pending.get(owner);
    if (!waiting) return;
    this.pending.delete(owner);
    waiting.group.waiting.delete(owner);
    if (waiting.group.waiting.size === 0) this.groups.delete(waiting.group.key);
  }

  /** Drop the queued work of an actor and its components. */
  dropActor(actor: Actor): void {
    this.drop(actor);
    for (const component of actor.components) this.drop(component);
  }

  clear(): void {
    this.pending.clear();
    this.groups.clear();
    this.spawnCalls = [];
  }

  /** Run script code, reporting its error; an infinite loop propagates unless Play has stopped. */
  guard(run: () => void): void {
    try {
      run();
    } catch (error) {
      this.guardFailed(error);
    }
  }

  /** `guard` for a Tick hook, which runs per object per tick, without a closure per call. */
  guardTick<T extends EngineObject>(hooks: LifecycleHooks<T> | undefined, self: T, ctx: TickContext): void {
    try {
      hooks?.onTick?.(self, ctx);
    } catch (error) {
      this.guardFailed(error);
    }
  }

  private guardFailed(error: unknown): void {
    if (isInfiniteLoopError(error)) {
      // Stop must finish tearing down every owner even if On End loops.
      if (!this.host.stopped()) throw error;
      return;
    }
    this.host.reportError(error);
  }

  private canRunGameSubsystem(subsystem: GameSubsystem): boolean {
    // GameSubsystems wrap the Game Instance: admitted like it while Play runs,
    // and through the whole Stop lifecycle until their own On End has run, so
    // the Game Instance's On End (which runs first) can still call them.
    if (subsystem.destroyed || !this.host.world().getGameSubsystems().includes(subsystem)) return false;
    return this.host.stopped() || !this.host.blocks().active;
  }

  private groupFor(owner: EngineObject): WaitingGroup {
    const actor = actorOf(owner);
    if (!actor) return this.group(UNGATED, null, null);
    const held = this.group(actor.sceneLayerId ?? this.host.streams().actorInstance(actor) ?? MAIN_SCENE, actor, null);
    if (actor.world || !this.groupMayRun(held)) return held;
    const { spawnedActors } = this.host.world();
    return this.group(spawnedActors, actor, spawnedActors);
  }

  private group(key: unknown, actor: Actor | null, spawned: number | null): WaitingGroup {
    return this.groups.get(key) ?? { key, actor, spawned, waiting: new Map(), newest: 0 };
  }

  /** False when `canRunActions` is false for every owner of the group (`canTickActor`). */
  private groupMayRun({ actor, spawned }: WaitingGroup): boolean {
    if (!actor) return true;
    if (spawned !== null) return this.host.world().spawnedActors !== spawned;
    if (actor.sceneLayerId) return this.host.layers().running(actor.sceneLayerId);
    return this.canTickScene() && this.host.streams().actorReady(actor);
  }

  /**
   * Drains every waiting owner in the order they joined the queue, those that join meanwhile included. Gates are read
   * again before each owner: one that opens meanwhile lets the owners behind the last visited one run, no earlier ones.
   */
  private drainInOrder(): void {
    // Per group: its owners from the next one on, or once all were passed, the order any later one is above.
    const cursors = new Map<WaitingGroup, { rest: Iterator<WaitingOwner>; next: WaitingOwner | null; passed: number }>();
    for (let visited = 0;;) {
      let first: WaitingOwner | null = null;
      for (const group of this.groups.values()) {
        if (!this.groupMayRun(group)) continue;
        let cursor = cursors.get(group);
        if (!cursor || (!cursor.next && group.newest > cursor.passed)) {
          cursors.set(group, cursor = { rest: group.waiting.values(), next: null, passed: 0 });
          this.advance(cursor, visited);
        } else if (cursor.next && (cursor.next.order <= visited || this.pending.get(cursor.next.owner) !== cursor.next)) {
          this.advance(cursor, visited);
        }
        if (cursor.next && (!first || cursor.next.order < first.order)) first = cursor.next;
      }
      if (!first) return;
      visited = first.order;
      // An actor that waited from before it entered the world, as in a Scene loaded during a tick, is ahead of its
      // components, which join as it enters: they still begin right before it.
      if (first.owner instanceof Actor) this.drainActor(first.owner); else this.drain(first.owner);
    }
  }

  private advance(cursor: { rest: Iterator<WaitingOwner>; next: WaitingOwner | null; passed: number }, visited: number): void {
    for (;;) {
      const step = cursor.rest.next();
      if (step.done) { cursor.next = null; cursor.passed = this.nextOrder - 1; return; }
      if (step.value.order > visited) { cursor.next = step.value; return; }
    }
  }

  /** An actor's components first, then the actor; the first Begin Play of them brings what comes ahead (`drainAhead`). */
  private drainActor(actor: Actor): void {
    for (const component of [...actor.components]) this.drain(component);
    this.drain(actor);
  }

  private drainAhead(owner: EngineObject): void {
    const ahead = this.pending.get(owner)?.ahead;
    while (ahead?.length && this.canRunActions(owner)) ahead.shift()!();
  }

  private drain(owner: EngineObject): void {
    const waiting = this.pending.get(owner);
    if (!waiting) return;
    if (owner.destroyed) { this.drop(owner); return; }
    this.drainAhead(owner);
    while (waiting.actions.length && !waiting.ahead.length && this.canRunActions(owner)) waiting.actions.shift()!();
    if (waiting.actions.length === 0 && waiting.ahead.length === 0 && this.pending.get(owner) === waiting) this.drop(owner);
  }
}
