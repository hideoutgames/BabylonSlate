import { SaveGameError, newGuid, type SaveGameDefinition, type SaveGameStateReport, type SaveGameValue, type SerializedActor } from "@haptic/core";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import { ActorState, findComponent, placedName, record, reportName, reserved, validSavedActor, type SavedActor, type StagedActor } from "./actor-state";
import { composeActorWorldTransforms, composeParentChildTransform } from "./actor-world-transform";
import type { PhysicsPose } from "./physics-interpolation";
import type { SavedValueSchemas } from "./save-game-typed-values";
import { renameActors, restoreNames, validStreamedScenes, type SavedStreamedScene } from "./streamed-scene-save";

interface WorldSave {
  version: 1;
  sceneId: string;
  actors: SavedActor[];
  /** The streamed Scenes with Persistent State, loaded or not. */
  streamedScenes: SavedStreamedScene[];
  /** The actors of this save that `streamedScenes` names (`renameActors`). */
  names: string[];
}
/** A Save Game Component's selection: entries are member ids (`resolveEntry`). */
interface Selection {
  transform: boolean;
  destruction: boolean;
  variables: string[];
  components: Record<string, string[]>;
}
interface TrackedActor {
  actor: Actor;
  id: string;
  spawned: boolean;
  selection: Selection;
  /** What New Game puts back: a placed actor's state when it was realized; null for a spawned actor, which New Game removes. */
  initial: SavedActor | null;
  captured: boolean;
}
interface StagedWorldSave {
  snapshot: WorldSave;
  /** False for a save made in another Scene: its actors do not exist here, so the load leaves them and the world alone. */
  restores: boolean;
  prepared: Map<string, Actor>;
  targets: Map<string, Actor>;
  /** By saved actor id: the values a load writes, resolved from their member ids. */
  plans: Map<string, StagedActor>;
  /** What the level or the game no longer has a place for (a gone actor or variable), reported once the load is applied. */
  problems: string[];
  /** Saved actors the load leaves alone: gone from the Scene, or without a Save Game Component. */
  skipped: Set<string>;
  dataReferences?: string[];
}
export interface SaveGameWorldHost {
  world: World;
  sceneId(): string;
  eligible(actor: Actor): boolean;
  /** The actor belongs to a streamed Scene that the load makes again, so nothing of the save may hold on to it. */
  replaced(actor: Actor, nameable: (actor: Actor) => boolean): boolean;
  /** The streamed Scenes with Persistent State as they are, by Scene Streaming actors that a save can name (`nameable`). */
  streamedScenes(nameable: (actor: Actor) => boolean): SavedStreamedScene[];
  isSpawned(actor: Actor): boolean;
  classAssetGuid(classId: string): string | undefined;
  /** The Class the game has for a saved one, null when it has none: one that a package would not hold counts as none. */
  resolveClass(classId: string, assetGuid: string | undefined): string | null;
  /** Why no actor of a Class that the game has can be made, as the end of a sentence. */
  classProblem(classId: string, assetGuid: string | undefined): string;
  /** The actor the current Scene places under this id, whether or not it is in the game. */
  placed(id: string): Pick<SerializedActor, "name" | "classId"> | undefined;
  prepare(id: string, classId: string, spawned: boolean): Actor | null;
  realize(actor: Actor): void;
  remove(actor: Actor): void;
  /**
   * Bring the world's subsystems up to date after a load or its rollback; `changed` lists each component property it set
   * to a new value, `placed` the actors a committed load put somewhere, which start there at rest, and `reparented`
   * those it gave another parent or none.
   */
  synchronize(actors: readonly Actor[], changed: ReadonlyArray<readonly [ActorComponent, string]>, placed?: ReadonlySet<Actor>, reparented?: ReadonlySet<Actor>): void;
  /**
   * Fill `out` with the actor's true physics pose when display interpolation shows it at a blend
   * (`PhysicsInterpolation.copyTruePose`); false when its transform is its true pose.
   */
  copyTruePose?(actor: Actor, out: PhysicsPose): boolean;
  reportError(error: unknown): void;
  /** A Session Report warning: a load that succeeded but did not restore every saved value as saved. */
  reportWarning(code: string, message: string): void;
  /** Project Enums and Structures with their member and field ids, which saved values are keyed by (`RuntimeDataCatalog.savedValueSchemas`). */
  savedValueSchemas?(): SavedValueSchemas;
}

function strings(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item || reserved.has(item))) {
    throw new SaveGameError("incompatible", "Save Game variable selections must contain variable member ids.");
  }
  return [...new Set(value as string[])];
}
const isSaveGameComponent = (item: ActorComponent): boolean => !item.destroyed && item.classId === "SaveGameComponent";
const hasSaveGameComponent = (actor: Actor): boolean => actor.components.some(isSaveGameComponent);
function selection(actor: Actor): Selection | null {
  const component = actor.components.find(isSaveGameComponent);
  if (!component) return null;
  const components: Record<string, string[]> = Object.create(null);
  const selectedComponents = component.getVariable("componentVariables");
  if (selectedComponents !== undefined && !record(selectedComponents)) {
    throw new SaveGameError("incompatible", "Save Game component variable selections are invalid.");
  }
  for (const [id, names] of Object.entries(selectedComponents ?? {})) {
    if (reserved.has(id)) throw new SaveGameError("incompatible", "Invalid component identity.");
    components[id] = strings(names);
  }
  return {
    transform: component.getVariable("saveTransform") !== false,
    destruction: component.getVariable("persistDestruction") !== false,
    variables: strings(component.getVariable("actorVariables")), components,
  };
}
/** Selected gameplay state only. Runtime identities and renderer internals never enter a save. */
export class SaveGameWorld {
  private readonly host: SaveGameWorldHost;
  private readonly tracked = new Map<string, TrackedActor>();
  private readonly identity = new WeakMap<Actor, string>();
  private scene = "";
  /** The spawned actor `encode` last left out of a value because the save does not hold it. */
  private leftOut: Actor | null = null;
  /** What the last capture left out, by actor and variable, and what saves have reported of it. */
  private readonly omissions = new Map<string, string>();
  private readonly reportedOmissions = new Set<string>();
  /** What the save under way leaves out, reported once it is written (`reportLeftOut`): a failed save says nothing. */
  private unreported = new Map<string, string>();
  /** The world as Play left it, once `keepFinalState` ran: what a capture answers with, and the actors a field may name. */
  private final: { capture(): SaveGameValue; actors: ReadonlyMap<string, string | null> } | null = null;

  private readonly state: ActorState;
  /** The load that made actors which begin play after it, until `settle`. */
  private unsettled: StagedWorldSave | null = null;
  /** Actors that loads made and whose second writing has yet to come: those of a load before the newest as well. */
  private unbegun: readonly Actor[] = [];

  constructor(host: SaveGameWorldHost) {
    this.host = host;
    this.state = new ActorState({
      world: host.world,
      identify: (actor) => this.identity.get(actor) ?? actor.guid,
      leavesOut: (actor) => this.leavesOut(actor),
      presentParent: (actor) => this.presentParent(actor),
      copyTruePose: host.copyTruePose && ((actor, out) => host.copyTruePose!(actor, out)),
      savedValueSchemas: host.savedValueSchemas && (() => host.savedValueSchemas!()),
    });
  }

  persistentId(actor: Actor): string {
    // Add Component may have made it one that saves hold since it came; a deferred spawn is not in the World yet.
    if (this.host.isSpawned(actor) && this.host.world.findActor(actor.guid) === actor) this.track(actor, true);
    if (!this.nameable(actor)) throw new SaveGameError("incompatible", this.unnamedMessage(actor));
    return this.identity.get(actor) ?? actor.guid;
  }

  /** Why a save does not hold a spawned actor (`nameable`). */
  private unnamedMessage(actor: Actor): string {
    const reason = !this.host.eligible(actor) ? `it was spawned in a ${actor.sceneLayerId ? "Scene Layer" : "streamed Scene"}, whose actors are not saved`
      : !hasSaveGameComponent(actor) ? "it was spawned during play and has no Save Game component"
      : "its spawn is not finished (Finish Deferred Spawn Actor)";
    return `A save cannot name this ${actor.classId}, so no load finds it again: ${reason}.`;
  }

  /**
   * Whether an actor a save names is there again when it loads: one the save restores, or one placed in the Scene. A
   * spawned one is restored while it has its Save Game component, which Remove Component may have taken.
   */
  private nameable(actor: Actor): boolean {
    if (!this.host.isSpawned(actor)) return true;
    const id = this.identity.get(actor);
    return id !== undefined && this.tracked.get(id)?.actor === actor && hasSaveGameComponent(actor);
  }

  /** `nameable`, for those who ask by a function. */
  readonly finds = (actor: Actor): boolean => this.nameable(actor);

  get hasFinalState(): boolean { return this.final !== null; }

  /**
   * Play stops: the World ends before the boundary of a save requested in Event On End, or still queued, comes, so those
   * saves store what it holds now. A state no save can hold fails them as it would have failed at their boundary.
   */
  keepFinalState(): void {
    let capture: () => SaveGameValue, actors: ReadonlyMap<string, string | null> = new Map();
    try {
      const state = this.captureWorld(), omissions = new Map(this.omissions);
      actors = this.liveIdentities();
      capture = () => {
        this.keepForReport(omissions);
        return state;
      };
    } catch (error) {
      capture = () => { throw error; };
    }
    this.final = { capture, actors };
  }

  /** Empties the Actor Reference fields of a load for actors the Scene no longer has, and keeps the others for `apply` to check. */
  resolveDataReferences(data: object, definition: SaveGameDefinition, staged: unknown): void {
    const { targets, problems } = staged as StagedWorldSave, references: string[] = [], gone = new Set<string>();
    this.clearDataReferences(data, definition, (id, field) => {
      if (id === null) return true;
      if (typeof id === "string" && targets.get(id)?.destroyed === false) {
        references.push(id);
        return true;
      }
      gone.add(field);
      return false;
    });
    for (const field of gone) problems.push(`The field ${field} named an actor the Scene no longer has; it is empty.`);
    (staged as StagedWorldSave).dataReferences = references;
  }

  /**
   * Field values to be saved: an Actor Reference field whose actor is gone (destroyed, or left behind in another Scene),
   * or that the save does not hold (any more), is saved as empty, as a saved variable is. Nothing the player does could
   * make it a save again otherwise. The second is reported once for each field.
   */
  clearGoneReferences(data: object, definition: SaveGameDefinition): void {
    const live = this.final ? this.final.actors : this.liveIdentities(), omissions = new Map<string, string>();
    // A save begins; one before it that failed has nothing to report.
    this.unreported = new Map();
    this.clearDataReferences(data, definition, (id, field) => {
      const unnamed = typeof id === "string" ? live.get(id) : undefined;
      if (unnamed) omissions.set(`\0${field}`, `The save holds the field ${field} as empty. ${unnamed}`);
      return unnamed === null;
    });
    this.keepForReport(omissions);
  }

  /** The identities of the live actors, each with why a save cannot name it, or null. */
  private liveIdentities(): Map<string, string | null> {
    this.trackWorld();
    return new Map([...this.liveTargets()].map(([id, actor]) => [id, this.nameable(actor) ? null : this.unnamedMessage(actor)]));
  }

  /**
   * Empties the Actor Reference fields of `data` but for the references `keep` takes. None by default, for values loaded
   * from a save of another Scene, whose fields name that Scene's actors.
   */
  clearDataReferences(data: object, definition: SaveGameDefinition, keep: (id: SaveGameValue, field: string) => boolean = () => false): void {
    const values = data as Record<string, SaveGameValue>;
    for (const { name, type, container } of definition.fields) {
      if (type !== "actor") continue;
      const value = values[name], kept = (id: SaveGameValue | undefined) => id !== undefined && keep(id, name) ? id : null;
      values[name] = !Array.isArray(value) ? kept(value) : value.map((entry) => container === "map"
        ? { ...(entry as Record<string, SaveGameValue>), value: kept((entry as Record<string, SaveGameValue>).value) } : kept(entry));
    }
  }

  findActor(id: string): Actor | undefined {
    const actor = this.tracked.get(id)?.actor ?? this.host.world.findActor(id);
    return actor && !actor.destroyed ? actor : undefined;
  }

  private updateScene(): void {
    const scene = this.host.sceneId();
    if (scene !== this.scene) { this.tracked.clear(); this.scene = scene; }
  }

  /**
   * The tracked actors' Scene was unloaded, the same Scene loading again (a level restart, whose id does not change)
   * included, or Play stopped: the entries would hold departed actors until the next Save Game call.
   */
  forgetTracked(): void {
    this.unbegun = [];
    this.tracked.clear();
    this.reportedOmissions.clear();
  }

  /** Follow an actor of the World as it comes: one in a streamed Scene or a Scene Layer is not saved, and never fails a load or a save. */
  track(actor: Actor, spawned: boolean): void {
    if (this.host.eligible(actor)) this.register(actor, spawned);
  }

  register(actor: Actor, spawned = false, persistentId?: string): void {
    this.updateScene();
    const selected = selection(actor);
    if (!selected) {
      if (persistentId !== undefined) throw new SaveGameError("incompatible", "Add a Save Game Component before registering an actor.");
      // Remove Component took its Save Game Component: it is not saved any more.
      const id = this.identity.get(actor);
      if (id && this.tracked.get(id)?.actor === actor) this.tracked.delete(id);
      return;
    }
    if (!this.host.eligible(actor)) throw new SaveGameError("incompatible", "Save Game actors must belong to the main world scene; overlays and streamed scenes are not supported.");
    const previousId = this.identity.get(actor);
    const tracked = previousId ? this.tracked.get(previousId) : undefined;
    if (tracked?.actor === actor) {
      // Capture writes the component's current selection, the one load validates against.
      tracked.selection = selected;
      if (persistentId && persistentId !== previousId) {
        if (!tracked.spawned || tracked.captured || this.holdsIdentity(persistentId) || reserved.has(persistentId)) {
          throw new SaveGameError("incompatible", "Set a unique spawned actor identity before its first save.");
        }
        this.assertIdentityFree(persistentId, actor);
        this.tracked.delete(previousId!);
        this.identity.set(actor, persistentId);
        tracked.id = persistentId;
        this.tracked.set(persistentId, tracked);
      }
      return;
    }
    const id = persistentId ?? (spawned ? `spawn:${newGuid()}` : actor.guid);
    if (!id || reserved.has(id)) throw new SaveGameError("incompatible", "Invalid persistent actor identity.");
    if (this.tracked.get(id)?.actor !== actor && this.holdsIdentity(id)) throw new SaveGameError("incompatible", `Duplicate persistent actor identity: ${id}`);
    this.assertIdentityFree(id, actor);
    this.identity.set(actor, id);
    const entry: TrackedActor = { actor, id, spawned, selection: selected, initial: null, captured: false };
    if (!spawned) entry.initial = this.captureInitial(entry);
    this.tracked.set(id, entry);
  }

  /**
   * A placed actor's state as New Game puts it back. Loading a level never depends on what a save could store: an actor
   * holding a value no save can hold (reported when the game saves) has none, and New Game leaves it as it is.
   */
  private captureInitial(entry: TrackedActor): SavedActor | null {
    try {
      return this.captureActor(entry, true);
    } catch (error) {
      if (error instanceof SaveGameError) return null;
      throw error;
    }
  }

  /** Whether a tracked actor that stays has the identity `id`: one a script destroyed gives it up at once, though it leaves the World later. */
  private holdsIdentity(id: string): boolean {
    const holder = this.tracked.get(id)?.actor;
    return holder !== undefined && !holder.destroyed && !holder.destroyQueued;
  }

  /** A recreated actor takes its persistent identity as its guid, so no other live actor may hold it. */
  private assertIdentityFree(id: string, actor: Actor | null): void {
    const holder = this.host.world.findActor(id);
    if (holder && holder !== actor && !holder.destroyQueued) {
      throw new SaveGameError("incompatible", `Persistent actor identity ${id} is already the id of another live actor; choose a unique identity.`);
    }
  }

  private leavesOut(actor: Actor): boolean {
    if (this.nameable(actor)) return false;
    this.leftOut ??= actor;
    return true;
  }

  /** `variable` of `owner` was just encoded: keeps what to report when that left an actor out, once for each variable. */
  private noteOmission(owner: Actor, variable: string, what: string): void {
    const actor = this.leftOut;
    this.leftOut = null;
    const key = `${owner.guid}\0${variable}`;
    if (!actor || this.reportedOmissions.has(key)) return;
    this.omissions.set(key, `The save holds ${what}. ${this.unnamedMessage(actor)}`);
  }

  private captureActor(entry: TrackedActor, realizing = false): SavedActor {
    const { actor, id, spawned, selection: selected } = entry;
    // A capture that failed on a later part of a value leaves behind what it had left out of that.
    this.leftOut = null;
    const saved: SavedActor = { id, classId: actor.classId, spawned, destroyed: actor.destroyed, variables: {}, components: {} };
    const assetGuid = this.host.classAssetGuid(actor.classId);
    if (assetGuid) saved.classAssetGuid = assetGuid;
    if (actor.destroyed) return saved;
    if (selected.transform) {
      saved.transform = this.state.captureTransform(actor);
      const parentGuid = actor.getVariable("parentId");
      let parent = typeof parentGuid === "string" ? this.host.world.findActor(parentGuid) : undefined;
      if (parent && !this.nameable(parent)) {
        // A spawned parent the save does not hold is gone when it loads, as a destroyed one: the child stands where it is.
        const world = composeActorWorldTransforms((guid) => this.host.world.findActor(guid), [parent]).get(parent.guid);
        if (world) saved.transform = composeParentChildTransform(world, saved.transform);
        this.leftOut = parent;
        this.noteOmission(actor, "", `${actor.classId} without its parent`);
        parent = undefined;
      }
      // Placed actors are registered as they realize, before all parents have spawned. Later, a guid no live actor has
      // is a destroyed parent's: the child stands where it is without one.
      saved.parent = parent ? this.persistentId(parent) : realizing && typeof parentGuid === "string" ? parentGuid : null;
    }
    // Saved by member id; an entry whose variable or component is gone saves nothing (the Inspector offers to remove it).
    saved.variables = this.state.captureValues(actor, selected.variables, ({ name, key }) => this.noteOmission(actor, key, `the ${name} of ${actor.classId} as empty`));
    for (const [id, entries] of Object.entries(selected.components)) {
      const component = findComponent(actor, id);
      if (component) saved.components[id] = this.state.captureValues(component, entries, ({ name, key }) => this.noteOmission(actor, `${id}\0${key}`, `the ${name} of ${actor.classId}'s ${component.classId} as empty`));
    }
    return saved;
  }

  capture(): SaveGameValue {
    if (this.final) return this.final.capture();
    const state = this.captureWorld();
    this.keepForReport(this.omissions);
    return state;
  }

  private keepForReport(omissions: ReadonlyMap<string, string>): void {
    for (const [key, message] of omissions) this.unreported.set(key, message);
  }

  /** The save is written: what it left out is reported, once for each. */
  reportLeftOut(): void {
    const omissions = this.unreported;
    this.unreported = new Map();
    for (const [key, message] of omissions) {
      if (this.reportedOmissions.has(key)) continue;
      this.reportedOmissions.add(key);
      this.host.reportWarning("save.reference_not_saved", message);
    }
  }

  /** Follows every actor there is now: one may have got its Save Game component, or lost it, since it came. */
  private trackWorld(): void {
    this.updateScene();
    for (const actor of this.host.world.getActors()) this.track(actor, this.host.isSpawned(actor));
  }

  private captureWorld(): SaveGameValue {
    this.trackWorld();
    // Not what a placed actor's start (`captureInitial`) or an earlier capture left out.
    this.omissions.clear();
    const actors = [...this.tracked.values()].filter((entry) => !entry.actor.destroyed || entry.selection.destruction)
      .map((entry) => this.captureActor(entry));
    // Validate references before persisting.
    const names = new Map([...this.tracked.values()].flatMap(({ actor, id }) => id === actor.guid || !this.nameable(actor) ? [] : [[actor.guid, id] as const]));
    const snapshot = { version: 1, sceneId: this.scene, actors, ...renameActors(this.host.streamedScenes(this.finds), names) } satisfies WorldSave;
    this.state.validateReferences(snapshot.actors, this.liveTargets());
    for (const entry of this.tracked.values()) entry.captured = true;
    return snapshot as unknown as SaveGameValue;
  }

  private liveTargets(): Map<string, Actor> {
    const targets = new Map<string, Actor>();
    for (const actor of this.host.world.getActors()) if (!actor.destroyed) targets.set(this.identity.get(actor) ?? actor.guid, actor);
    return targets;
  }

  /** The Class assets whose actors `stage` has to make, in the order they come. */
  classesToMake(value: SaveGameValue): string[] {
    if (!record(value) || value.sceneId !== this.host.sceneId() || !Array.isArray(value.actors)) return [];
    const guids = new Set<string>(), live = this.liveTargets();
    for (const saved of value.actors as unknown[]) {
      if (!record(saved) || saved.spawned !== true || saved.destroyed !== false || typeof saved.id !== "string" || live.has(saved.id)) continue;
      if (typeof saved.classId !== "string" || typeof saved.classAssetGuid !== "string") continue;
      if (this.host.resolveClass(saved.classId, saved.classAssetGuid)) guids.add(saved.classAssetGuid);
    }
    return [...guids];
  }

  stage(value: SaveGameValue): StagedWorldSave {
    this.updateScene();
    if (!record(value) || value.version !== 1 || typeof value.sceneId !== "string" || !Array.isArray(value.actors) || !validStreamedScenes(value.streamedScenes) ||
      !Array.isArray(value.names) || value.names.some((name) => typeof name !== "string")) {
      throw new SaveGameError("corrupt", "Invalid saved world state.");
    }
    const snapshot = structuredClone(value) as unknown as WorldSave;
    const prepared = new Map<string, Actor>();
    if (snapshot.sceneId !== this.scene) return { snapshot, restores: false, prepared, targets: new Map(), plans: new Map(), problems: [], skipped: new Set() };
    const targets = this.liveTargets();
    for (const [id, actor] of targets) if (this.host.replaced(actor, this.finds)) targets.delete(id);
    const plans = new Map<string, StagedActor>();
    const problems: string[] = [];
    const ids = new Set<string>(), skipped = new Set<string>();
    /** The level changed since the save: this actor's state has no place in it, and the rest loads. */
    const skip = (saved: SavedActor, why: string | null) => {
      skipped.add(saved.id);
      if (why) problems.push(`${why}; its saved state is ignored.`);
    };
    /** A spawned actor's id says nothing to the player's developer: one sentence for all of a Class. */
    const deleted = new Map<string, number>(), replaced = new Map<string, number>();
    const count = (counts: Map<string, number>, saved: SavedActor) => {
      skip(saved, null);
      if (!saved.destroyed) counts.set(saved.classId, (counts.get(saved.classId) ?? 0) + 1);
    };
    for (const saved of snapshot.actors) {
      if (!validSavedActor(saved) || ids.has(saved.id)) {
        throw new SaveGameError("corrupt", "Invalid or duplicate saved actor.");
      }
      ids.add(saved.id);
      const live = targets.get(saved.id);
      const classId = live && saved.classAssetGuid && this.host.classAssetGuid(live.classId) === saved.classAssetGuid ? live.classId
        : this.host.resolveClass(saved.classId, saved.classAssetGuid);
      const placed = saved.spawned ? undefined : this.host.placed(saved.id);
      const now = live?.classId ?? placed?.classId;
      if (now !== undefined && now !== classId) {
        if (saved.spawned) {
          count(replaced, saved);
          continue;
        }
        // What the game destroyed is destroyed in both.
        const name = live ? reportName(live) : placedName(placed!);
        skip(saved, saved.destroyed && !live ? null : now === saved.classId
          ? `${name} is of another Class than in the save, which had the same name` : `${name} is of another Class than in the save (${saved.classId})`);
        continue;
      }
      if (!classId) {
        // One that was destroyed anyway is as the save has it.
        if (saved.spawned) count(deleted, saved);
        else skip(saved, saved.destroyed ? null : `The Scene no longer has the actor ${saved.id} (${saved.classId})`);
        continue;
      }
      if (saved.destroyed) {
        const candidate = targets.get(saved.id) ?? this.host.prepare(saved.id, classId, saved.spawned);
        if (!candidate && !saved.spawned) {
          skip(saved, null);
          continue;
        }
        if (!candidate || !this.host.eligible(candidate)) {
          throw new SaveGameError("incompatible", `Saved destruction cannot be restored: ${saved.id}`);
        }
        if (!selection(candidate)?.destruction) {
          skip(saved, `${reportName(candidate)} no longer saves that it was destroyed`);
          continue;
        }
        if (saved.transform || saved.parent !== undefined || Object.keys(saved.variables).length || Object.keys(saved.components).length) {
          throw new SaveGameError("corrupt", "Destroyed actor records cannot contain live state.");
        }
        continue;
      }
      let actor = targets.get(saved.id);
      if (actor && !this.host.eligible(actor)) throw new SaveGameError("incompatible", `Actor definition changed: ${saved.id}`);
      if (!actor) {
        // The recreated actor's guid is its saved id; it never joins a live actor holding it.
        this.assertIdentityFree(saved.id, null);
        actor = this.host.prepare(saved.id, classId, saved.spawned) ?? undefined;
        if (!actor && !saved.spawned) {
          skip(saved, `The Scene no longer has the actor ${saved.id} (${saved.classId})`);
          continue;
        }
        if (!actor) throw new SaveGameError("incompatible", `The save needs the Class ${saved.classId}, which ${this.host.classProblem(saved.classId, saved.classAssetGuid)}`);
      }
      const selected = selection(actor);
      if (!selected) {
        skip(saved, `${reportName(actor)} no longer has a Save Game Component`);
        continue;
      }
      if (!targets.has(saved.id)) {
        prepared.set(saved.id, actor);
        targets.set(saved.id, actor);
      }
      if (saved.transform && !selected.transform) {
        // Unticked since the save: ignored, as an unticked variable's value is.
        delete saved.transform;
        delete saved.parent;
        problems.push(`${reportName(actor)} no longer saves its transform; the saved one is ignored.`);
      }
      const plan: StagedActor = { ...this.state.stageValues(actor.classId, actor.classId, saved.variables, selected.variables, problems), components: [] };
      for (const [id, variables] of Object.entries(saved.components)) {
        if (!record(variables)) throw new SaveGameError("corrupt", "Invalid component variables.");
        const component = findComponent(actor, id);
        if (!component) {
          // Deleted from the actor since the save, or taken off it in this session: ignored, as a deleted variable's value is.
          delete saved.components[id];
          problems.push(`${actor.classId} no longer has the component (${id}) that saved values were for; they are ignored.`);
          continue;
        }
        plan.components.push([id, this.state.stageValues(component.classId, `${component.classId} (${id})`, variables, selected.components[id] ?? [], problems)]);
      }
      plans.set(saved.id, plan);
    }
    for (const [classId, n] of deleted) problems.push(`${n} actor${n === 1 ? "" : "s"} of the deleted Class ${classId} ${n === 1 ? "is" : "are"} left out.`);
    for (const [classId, n] of replaced) {
      problems.push(`${n} spawned actor${n === 1 ? "" : "s"} of the Class ${classId} ${n === 1 ? "shares its identity with an actor" : "share their identities with actors"} of another Class now and ${n === 1 ? "is" : "are"} left out.`);
    }
    // Spawned actors absent from this checkpoint must not survive loading it.
    for (const entry of this.tracked.values()) if (entry.spawned && !ids.has(entry.id)) targets.delete(entry.id);
    for (const saved of snapshot.actors) if (saved.destroyed && !skipped.has(saved.id)) targets.delete(saved.id);
    const rows = new Map(snapshot.actors.map((saved) => [saved.id, saved]));
    snapshot.actors = snapshot.actors.filter((saved) => !skipped.has(saved.id));
    for (const saved of snapshot.actors) if (!saved.destroyed) this.state.releaseGone(saved, plans.get(saved.id)!, targets, rows, problems);
    this.state.keepPresentParents(snapshot.actors, targets, skipped, problems);
    this.state.validateReferences(snapshot.actors, targets);
    return { snapshot, restores: true, prepared, targets, plans, problems, skipped };
  }

  /** The streamed Scenes of a save that is for this Scene. */
  streamedScenes(value: SaveGameValue): readonly SavedStreamedScene[] {
    return record(value) && value.sceneId === this.host.sceneId() && validStreamedScenes(value.streamedScenes) ? value.streamedScenes : [];
  }

  /** Leaves streamed Scenes that the game no longer has out of a staged load. */
  leaveOutScenes(staged: unknown, gone: readonly string[]): void {
    const { snapshot, problems } = staged as StagedWorldSave;
    const kept = snapshot.streamedScenes.filter(({ scene }) => !gone.includes(scene));
    const left = new Set(snapshot.streamedScenes.flatMap(({ scene }) => gone.includes(scene) ? [scene] : []));
    snapshot.streamedScenes = kept;
    for (const scene of left) problems.push(`The game no longer has the streamed Scene ${scene}; its saved state is ignored.`);
  }

  /** Those of a load that was applied, naming the actors there are now. */
  appliedStreamedScenes(staged: unknown): SavedStreamedScene[] {
    const { snapshot } = staged as StagedWorldSave;
    return restoreNames(snapshot.streamedScenes, snapshot.names.map((id) => this.findActor(id)?.guid ?? id));
  }

  /** The identity of the actor that `actor` is attached to now. */
  private presentParent(actor: Actor | undefined): string | null {
    const guid: unknown = actor?.getVariable("parentId");
    const parent = typeof guid === "string" ? this.host.world.findActor(guid) : undefined;
    return parent && this.nameable(parent) ? this.persistentId(parent) : null;
  }

  apply(staged: unknown, outcome = "The loaded save has values the game no longer takes."): SaveGameStateReport {
    const { snapshot, restores, prepared, targets, plans, problems, skipped, dataReferences = [] } = staged as StagedWorldSave;
    if (restores !== (snapshot.sceneId === this.host.sceneId())) throw new SaveGameError("incompatible", "The scene changed while the save was loading.");
    this.unsettled = null;
    const report = { actorsRestored: restores, savedScene: snapshot.sceneId };
    if (!restores) return report;
    this.state.validateReferences(snapshot.actors, new Map(targets));
    for (const id of dataReferences) {
      const target = targets.get(id);
      if (!target || target.destroyed || (!prepared.has(id) && target.world !== this.host.world)) {
        throw new SaveGameError("incompatible", "An actor field target became unavailable while loading.");
      }
    }
    const rollback: Array<{ actor: Actor; restore(): void }> = [];
    const added: Actor[] = [];
    // Component properties the load sets to a new value: what draws or simulates them is told (Set Sprite, Set Mesh).
    const changed: Array<readonly [ActorComponent, string]> = [];
    const reparented = new Set<Actor>();
    try {
      for (const saved of snapshot.actors) {
        if (saved.destroyed) continue;
        const actor = targets.get(saved.id)!;
        if (actor.destroyed || (!prepared.has(saved.id) && actor.world !== this.host.world) ||
          (prepared.has(saved.id) && this.host.world.findActor(actor.guid))) {
          throw new SaveGameError("incompatible", "Actor membership changed while the save was loading.");
        }
        rollback.push({ actor, restore: this.state.remember(actor) });
        this.state.write(saved, plans.get(saved.id)!, actor, targets, changed, reparented);
      }
      for (const saved of snapshot.actors) {
        const actor = prepared.get(saved.id);
        if (!actor) continue;
        this.identity.set(actor, saved.id);
        added.push(actor);
        this.host.realize(actor);
      }
      this.host.synchronize([...targets.values()], changed);
    } catch (error) {
      for (const actor of added.reverse()) this.host.remove(actor);
      this.host.world.flushPending();
      for (const entry of rollback) entry.restore();
      this.host.synchronize(rollback.map((entry) => entry.actor).filter((actor) => !actor.destroyed), changed);
      throw error;
    }
    // All fallible decoding, preparation, and rendering admission precedes destruction.
    const savedIds = new Set([...snapshot.actors.map((saved) => saved.id), ...skipped]);
    for (const saved of snapshot.actors) {
      const previous = this.tracked.get(saved.id);
      if (saved.destroyed) {
        const actor = previous?.actor ?? this.host.world.findActor(saved.id);
        if (actor && !actor.destroyed) this.finishCommit(() => this.host.remove(actor));
      } else {
        const actor = targets.get(saved.id)!;
        this.identity.set(actor, saved.id);
        this.tracked.set(saved.id, { actor, id: saved.id, spawned: saved.spawned, selection: selection(actor)!, initial: previous?.initial ?? saved, captured: true });
      }
    }
    this.removeUnsaved(savedIds);
    // Only now: a load that failed and rolled back leaves what was moving in motion.
    const placed = new Set(snapshot.actors.flatMap((saved) => saved.transform ? [targets.get(saved.id)!] : []));
    this.finishCommit(() => this.host.synchronize([...targets.values()].filter((actor) => !actor.destroyed), [], placed, reparented));
    // One of an earlier load may still wait for its Begin Play in a held game.
    this.unbegun = [...this.unbegun.filter((actor) => !actor.destroyed), ...prepared.values()];
    this.unsettled = this.unbegun.some((actor) => actor.beginPlayOnLoad) ? staged as StagedWorldSave : null;
    if (!this.unsettled) this.unbegun = [];
    // One report per load: the load succeeded, but these saved values were not restored as saved.
    if (problems.length) {
      this.finishCommit(() => this.host.reportWarning("save.values_not_restored", `${outcome} ${problems.join(" ")}`));
    }
    return report;
  }

  /** Spawned actors that saves hold and this save does not are of the game it replaces. */
  private removeUnsaved(savedIds: ReadonlySet<string>): void {
    for (const [id, entry] of this.tracked) {
      if (!entry.spawned || savedIds.has(id)) continue;
      if (!entry.actor.destroyed) this.finishCommit(() => this.host.remove(entry.actor));
      this.tracked.delete(id);
    }
    this.finishCommit(() => this.host.world.flushPending());
  }

  /** The actors that loads made, until `settle`. */
  loadedActors(): readonly Actor[] { return this.unbegun; }

  /** What begins play after the load is applied, such as a streamed Scene, can change what it restored: `settle` has to follow. */
  settleLater(staged: unknown): void {
    this.unsettled = staged as StagedWorldSave;
  }

  /** Whether the actors of the last load begin play now, so that `settle` has to follow. */
  get settles(): boolean { return this.unsettled !== null; }

  /**
   * The actors that a load made have begun play: every actor of the save gets its saved values and place again, which a
   * Begin Play may have changed on any of them, and a spawned actor with a Save Game Component that came meanwhile
   * goes, as the save holds the one it stands for. One that a Begin Play destroyed stays gone.
   */
  settle(): void {
    const staged = this.unsettled;
    this.unsettled = null;
    this.unbegun = [];
    if (!staged || staged.snapshot.sceneId !== this.host.sceneId()) return;
    const { snapshot, targets, plans, skipped } = staged;
    this.host.world.flushPending();
    this.trackWorld();
    const changed: Array<readonly [ActorComponent, string]> = [], placed = new Set<Actor>(), reparented = new Set<Actor>();
    for (const saved of snapshot.actors) {
      const actor = targets.get(saved.id);
      if (saved.destroyed || !actor || actor.destroyed) continue;
      if (this.state.writeAgain(saved, plans.get(saved.id)!, actor, targets, changed, reparented)) placed.add(actor);
    }
    this.removeUnsaved(new Set([...snapshot.actors.map((saved) => saved.id), ...skipped]));
    this.finishCommit(() => this.host.synchronize([...targets.values()].filter((actor) => !actor.destroyed), changed, placed, reparented));
  }

  /** After committing destruction, host notification faults are diagnostics,
   * never a false load failure that implies the old game still exists. */
  private finishCommit(operation: () => void): void {
    try { operation(); }
    catch (error) {
      try { this.host.reportError(error); } catch { /* A disconnected renderer may also reject its diagnostic. */ }
    }
  }

  reset(): void {
    this.updateScene();
    const snapshot = { version: 1, sceneId: this.scene, streamedScenes: [], names: [], actors: [...this.tracked.values()].flatMap((entry) => entry.spawned || !entry.initial ? [] : [entry.initial]) };
    this.apply(this.stage(snapshot as unknown as SaveGameValue), "New Game could not put back everything as the Scene began.");
    // What New Game makes again does not begin play.
    this.unsettled = null;
    this.unbegun = [];
  }
}
