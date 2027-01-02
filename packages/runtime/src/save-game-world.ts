import { classVariableNameOf, SaveGameError, newGuid, setOwnValue, type SaveGameDefinition, type SaveGameStateReport, type SaveGameValue, type SerializedActor, type Transform } from "@haptic/core";
import {
  Actor, ActorComponent, EngineObject, classVariableValuesByKey, hydrateClassVariableValue, isLockedEngineClassId, variableKey,
  type VariableDef, type World,
} from "@haptic/object-model";
import { actorDisplayName, composeActorWorldTransforms, composeParentChildTransform } from "./actor-world-transform";
import type { PhysicsPose } from "./physics-interpolation";
import { typedValuesFromSaved, typedValuesToSaved, withoutOtherClasses, type SavedValueSchemas } from "./save-game-typed-values";

interface SavedActor {
  id: string;
  classId: string;
  classAssetGuid?: string;
  spawned: boolean;
  destroyed: boolean;
  transform?: Transform;
  parent?: string | null;
  /** Saved values by selection entry: a Class variable's member id, an engine-owned variable's name. */
  variables: Record<string, SaveGameValue>;
  /** Per component (source id, else guid), its saved values keyed as `variables` is. */
  components: Record<string, Record<string, SaveGameValue>>;
}
interface WorldSave {
  version: 1;
  sceneId: string;
  actors: SavedActor[];
}
/** A Save Game Component's selection: entries are member ids (`resolveEntry`). */
interface Selection {
  transform: boolean;
  destruction: boolean;
  variables: string[];
  components: Record<string, string[]>;
}
/** What a load writes to one object: saved values by the variable names they resolve to, and retyped variables' defaults. */
interface StagedValues {
  values: Array<[name: string, value: SaveGameValue, def?: VariableDef]>;
  defaults: Array<[name: string, def: VariableDef]>;
}
interface StagedActor extends StagedValues {
  components: Array<[id: string, values: StagedValues]>;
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

/** An actor as a report names it: its name, and its Class unless that says the same. */
function reportName(actor: Actor): string {
  return placedName({ name: actorDisplayName(actor), classId: actor.classId });
}

function placedName({ name, classId }: Pick<SerializedActor, "name" | "classId">): string {
  return name === classId ? name : `${name} (${classId})`;
}

const reserved = new Set(["__proto__", "prototype", "constructor"]);
/** What a saved reference names in `targets`; undefined when that is gone. */
function referenced(reference: Record<string, unknown>, targets: ReadonlyMap<string, Actor>): Actor | ActorComponent | undefined {
  const actor = typeof reference.actor === "string" ? targets.get(reference.actor) : undefined;
  if (!actor || actor.destroyed) return undefined;
  return reference.$saveReference === "component" && typeof reference.component === "string" ? findComponent(actor, reference.component) : actor;
}
/** `value` with each reference to an actor or component that is not in `targets` as null; the same object when it has none. */
function withoutGone(value: SaveGameValue, targets: ReadonlyMap<string, Actor>): SaveGameValue {
  if (Array.isArray(value)) {
    const kept = value.map((item) => withoutGone(item, targets));
    return kept.some((item, index) => item !== value[index]) ? kept : value;
  }
  if (!record(value)) return value;
  if ((value.$saveReference === "actor" || value.$saveReference === "component") && typeof value.actor === "string") {
    return referenced(value, targets) ? value : null;
  }
  let kept: Record<string, SaveGameValue> | null = null;
  for (const [key, child] of Object.entries(value)) {
    const next = withoutGone(child as SaveGameValue, targets);
    if (next !== child) (kept ??= { ...value } as Record<string, SaveGameValue>)[key] = next;
  }
  return kept ?? value;
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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
/**
 * The variable a selection entry or saved key names on an object of `classId`: the Class variable whose member id it is
 * (a Code field's is `code:<field>`), so a save made before a rename loads after it; else an engine-owned variable, which
 * has no member id, or an engine class's property (a Layer Component's Space), by its name. `key` is where the object
 * keeps it. Null when the Class has no such variable any more.
 */
function resolveEntry(world: World, classId: string, entry: string): { name: string; key: string; def?: VariableDef } | null {
  const defs = world.classRegistry.inheritedVariables(classId);
  const def = defs.find((candidate) => candidate.id === entry) ?? defs.find((candidate) => !candidate.id && candidate.name === entry);
  if (def) return { name: def.name, key: variableKey(def), def };
  return isLockedEngineClassId(classId) ? { name: entry, key: entry } : null;
}
/** Whether a saved value is one its variable still takes; `null` (an unset variable) always is. */
function variableSlot(def: VariableDef) {
  return { typeId: def.type, typeClassId: def.typeClassId, container: def.container, keyTypeId: def.keyTypeId, keyTypeClassId: def.keyTypeClassId };
}

function savedValueFits(def: VariableDef | undefined, value: SaveGameValue): boolean {
  if (!def?.id || value === null) return true;
  return Object.hasOwn(classVariableValuesByKey([def], { [def.id]: value }), variableKey(def));
}
const TYPE_LABELS: Record<string, string> = { float: "a Float", int: "an Int", bool: "a Bool", string: "a String" };
function typeLabel(def: VariableDef): string {
  return def.container === "array" ? "an Array" : def.container === "map" ? "a Map" : TYPE_LABELS[def.type] ?? `a ${def.type}`;
}
function componentId(component: ActorComponent): string { return component.sourceId ?? component.guid; }
function findComponent(actor: Actor, id: string): ActorComponent | undefined {
  return actor.components.find((component) => !component.destroyed && componentId(component) === id);
}
function sameTransform(a: Transform, b: Transform): boolean {
  const same = <T extends object>(one: T, other: T) => (Object.keys(one) as Array<keyof T>).every((axis) => Object.is(one[axis], other[axis]));
  return same(a.position, b.position) && same(a.rotation, b.rotation) && same(a.scale, b.scale);
}
function validTransform(value: unknown): value is Transform {
  if (!record(value)) return false;
  return (["position", "rotation", "scale"] as const).every((key) => {
    const vector = value[key];
    return record(vector) && (key === "rotation" ? ["x", "y", "z", "w"] : ["x", "y", "z"])
      .every((axis) => typeof vector[axis] === "number" && Number.isFinite(vector[axis]));
  });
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

  /** The load that made actors which begin play after it, until `settle`. */
  private unsettled: StagedWorldSave | null = null;
  /** Actors that loads made and whose second writing has yet to come: those of a load before the newest as well. */
  private unbegun: readonly Actor[] = [];

  constructor(host: SaveGameWorldHost) { this.host = host; }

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

  private encode(value: unknown, seen = new Set<object>()): SaveGameValue {
    // A destroyed object counts as empty everywhere, before the collector has cleared the variable that holds it; so
    // does a spawned actor the save does not hold, which no load finds again.
    if (value instanceof ActorComponent) {
      if (value.destroyed || !value.owner || value.owner.destroyed || this.leavesOut(value.owner)) return null;
      return { $saveReference: "component", actor: this.identity.get(value.owner) ?? value.owner.guid, component: componentId(value) };
    }
    if (value instanceof Actor) {
      if (value.destroyed || this.leavesOut(value)) return null;
      return { $saveReference: "actor", actor: this.identity.get(value) ?? value.guid };
    }
    if (value instanceof EngineObject) throw new SaveGameError("incompatible", "Only actor and actor-component object references can be saved.");
    if (value === undefined || value === null) return null;
    if (typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value !== "object" || seen.has(value)) throw new SaveGameError("incompatible", "Saved variables must contain finite data without cycles.");
    if (!Array.isArray(value) && !(value instanceof Map) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      throw new SaveGameError("incompatible", "Saved variables must be plain data, arrays, Maps, or actor references.");
    }
    seen.add(value);
    try {
      if (Array.isArray(value)) return value.map((item) => this.encode(item, seen));
      if (value instanceof Map) {
        const entries: SaveGameValue[] = [];
        for (const [key, child] of value as Map<unknown, unknown>) {
          if (typeof key !== "string" && (typeof key !== "number" || !Number.isFinite(key))) {
            throw new SaveGameError("incompatible", "Saved Map keys must be strings or finite numbers.");
          }
          entries.push([key, this.encode(child, seen)]);
        }
        return { $saveReference: "map", entries };
      }
      const out: Record<string, SaveGameValue> = Object.create(null);
      for (const [key, child] of Object.entries(value)) {
        if (key === "$saveReference") throw new SaveGameError("incompatible", "Saved variable contains a reserved key.");
        out[key] = this.encode(child, seen);
      }
      return out;
    } finally { seen.delete(value); }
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
      saved.transform = structuredClone(actor.transform);
      // A physics body shown between two steps saves where the latest step left it, not its blended display pose.
      this.host.copyTruePose?.(actor, saved.transform);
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
    const world = this.host.world;
    for (const entry of selected.variables) {
      const resolved = resolveEntry(world, actor.classId, entry);
      if (!resolved) continue;
      saved.variables[entry] = this.saved(resolved.def, this.encode(actor.getVariable(resolved.key)));
      this.noteOmission(actor, resolved.key, `the ${resolved.name} of ${actor.classId} as empty`);
    }
    for (const [id, entries] of Object.entries(selected.components)) {
      const component = findComponent(actor, id);
      if (!component) continue;
      const values: Record<string, SaveGameValue> = {};
      for (const entry of entries) {
        const resolved = resolveEntry(world, component.classId, entry);
        if (!resolved) continue;
        values[entry] = this.saved(resolved.def, this.encode(component.getVariable(resolved.key)));
        this.noteOmission(actor, `${id}\0${resolved.key}`, `the ${resolved.name} of ${actor.classId}'s ${component.classId} as empty`);
      }
      saved.components[id] = values;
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
    const snapshot = { version: 1, sceneId: this.scene, actors } satisfies WorldSave;
    this.validateReferences(snapshot, this.liveTargets());
    for (const entry of this.tracked.values()) entry.captured = true;
    return snapshot as unknown as SaveGameValue;
  }

  private liveTargets(): Map<string, Actor> {
    const targets = new Map<string, Actor>();
    for (const actor of this.host.world.getActors()) if (!actor.destroyed) targets.set(this.identity.get(actor) ?? actor.guid, actor);
    return targets;
  }

  private decode(value: SaveGameValue, targets: Map<string, Actor>): unknown {
    if (Array.isArray(value)) return value.map((item) => this.decode(item, targets));
    if (!record(value)) return value;
    if ("$saveReference" in value) {
      if (value.$saveReference === "map") {
        if (Object.keys(value).length !== 2 || !Array.isArray(value.entries)) throw new SaveGameError("corrupt", "Invalid saved Map.");
        const result = new Map<string | number, unknown>();
        for (const pair of value.entries) {
          if (!Array.isArray(pair) || pair.length !== 2 ||
            (typeof pair[0] !== "string" && (typeof pair[0] !== "number" || !Number.isFinite(pair[0]))) || result.has(pair[0])) {
            throw new SaveGameError("corrupt", "Invalid or duplicate saved Map entry.");
          }
          result.set(pair[0], this.decode(pair[1]!, targets));
        }
        return result;
      }
      if (typeof value.actor !== "string") throw new SaveGameError("corrupt", "Invalid actor reference.");
      const actor = targets.get(value.actor);
      if (!actor || actor.destroyed) throw new SaveGameError("incompatible", `Saved actor reference is unavailable: ${value.actor}`);
      if (value.$saveReference === "actor") return actor;
      if (value.$saveReference !== "component" || typeof value.component !== "string") throw new SaveGameError("corrupt", "Invalid component reference.");
      const component = findComponent(actor, value.component);
      if (!component) throw new SaveGameError("incompatible", `Saved component reference is unavailable: ${value.component}`);
      return component;
    }
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      setOwnValue(out, key, this.decode(child as SaveGameValue, targets));
    }
    return out;
  }

  private validateReferences(snapshot: WorldSave, targets: Map<string, Actor>): void {
    for (const saved of snapshot.actors) {
      if (saved.destroyed) targets.delete(saved.id);
    }
    for (const saved of snapshot.actors) {
      this.decode(saved.variables, targets);
      this.decode(saved.components, targets);
      if (saved.parent && (!targets.has(saved.parent) || targets.get(saved.parent)!.destroyed)) throw new SaveGameError("incompatible", `Saved parent is unavailable: ${saved.parent}`);
    }
    const byId = new Map(snapshot.actors.map((saved) => [saved.id, saved]));
    for (const saved of snapshot.actors) {
      const visited = new Set<string>();
      let id: string | null | undefined = saved.id;
      while (id) {
        if (visited.has(id)) throw new SaveGameError("corrupt", "Saved actor parenting contains a cycle.");
        visited.add(id);
        const row = byId.get(id);
        if (row?.parent !== undefined) id = row.parent;
        else id = this.presentParent(targets.get(id));
      }
    }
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
    if (!record(value) || value.version !== 1 || typeof value.sceneId !== "string" || !Array.isArray(value.actors)) {
      throw new SaveGameError("corrupt", "Invalid saved world state.");
    }
    const snapshot = structuredClone(value) as unknown as WorldSave;
    const prepared = new Map<string, Actor>();
    if (snapshot.sceneId !== this.scene) return { snapshot, restores: false, prepared, targets: new Map(), plans: new Map(), problems: [], skipped: new Set() };
    const targets = this.liveTargets();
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
      if (!record(saved) || typeof saved.id !== "string" || !saved.id || reserved.has(saved.id) || ids.has(saved.id) ||
        typeof saved.classId !== "string" || (saved.classAssetGuid !== undefined && typeof saved.classAssetGuid !== "string") || typeof saved.spawned !== "boolean" || typeof saved.destroyed !== "boolean" ||
        !record(saved.variables) || !record(saved.components) || (saved.transform !== undefined && !validTransform(saved.transform)) ||
        (saved.parent !== undefined && saved.parent !== null && typeof saved.parent !== "string")) {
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
      const plan: StagedActor = { ...this.stageValues(actor.classId, actor.classId, saved.variables, selected.variables, problems), components: [] };
      for (const [id, variables] of Object.entries(saved.components)) {
        if (!record(variables)) throw new SaveGameError("corrupt", "Invalid component variables.");
        const component = findComponent(actor, id);
        if (!component) {
          // Deleted from the actor since the save, or taken off it in this session: ignored, as a deleted variable's value is.
          delete saved.components[id];
          problems.push(`${actor.classId} no longer has the component (${id}) that saved values were for; they are ignored.`);
          continue;
        }
        plan.components.push([id, this.stageValues(component.classId, `${component.classId} (${id})`, variables, selected.components[id] ?? [], problems)]);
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
    for (const saved of snapshot.actors) if (!saved.destroyed) this.releaseGone(saved, plans.get(saved.id)!, targets, rows, problems);
    this.keepPresentParents(snapshot, targets, skipped, problems);
    this.validateReferences(snapshot, targets);
    return { snapshot, restores: true, prepared, targets, plans, problems, skipped };
  }

  /**
   * Lets a saved actor go of what the level no longer has: its references to actors and components that are gone become
   * empty, and without its parent it stands where it stood, as far as the save knows where that parent was.
   */
  private releaseGone(saved: SavedActor, plan: StagedActor, targets: ReadonlyMap<string, Actor>, rows: ReadonlyMap<string, SavedActor>, problems: string[]): void {
    const { classRegistry } = this.host.world;
    const release = (label: string, staged: StagedValues, values: Record<string, SaveGameValue>) => {
      for (const entry of staged.values) {
        let kept = withoutGone(entry[1], targets);
        // An actor may be of another Class now than the variable, or a field of its Structure, names.
        if (entry[2]) kept = withoutOtherClasses(variableSlot(entry[2]), kept, this.savedValueSchemas().game?.structs ?? {}, (reference, classId) => {
          const object = reference.$saveReference === "map" ? undefined : referenced(reference, targets);
          return !object || classRegistry.isA(object.classId, classId);
        });
        if (kept === entry[1]) continue;
        entry[1] = kept;
        problems.push(`${label}'s ${classVariableNameOf(entry[0]) ?? entry[0]} named an actor or component the Scene no longer has; it is empty there.`);
      }
      for (const key of Object.keys(values)) values[key] = withoutGone(values[key]!, targets);
    };
    const actor = targets.get(saved.id)!, { classId } = actor;
    release(classId, plan, saved.variables);
    for (const [id, staged] of plan.components) release(`${classId} (${id})`, staged, saved.components[id]!);
    if (!saved.parent || targets.has(saved.parent)) return;
    const place = this.placeWithoutParent(saved, targets, rows);
    problems.push(`${reportName(actor)} was attached to an actor the Scene no longer has; it has no parent${place ? "" : " and stays where the Scene has it"}.`);
    if (place) {
      saved.transform = place;
      saved.parent = null;
    } else if (saved.spawned) saved.parent = null;
    else {
      delete saved.transform;
      delete saved.parent;
    }
  }

  /**
   * An actor that is skipped stays attached where it is now. Where that leads back to an actor the save attached to it,
   * the saved parent cannot come back: that actor keeps the parent and the place it has.
   */
  private keepPresentParents(snapshot: WorldSave, targets: ReadonlyMap<string, Actor>, skipped: ReadonlySet<string>, problems: string[]): void {
    if (!skipped.size) return;
    const rows = new Map(snapshot.actors.map((saved) => [saved.id, saved]));
    for (const saved of snapshot.actors) {
      if (!saved.parent || !skipped.has(saved.parent)) continue;
      const seen = new Set<string>();
      let id: string | null | undefined = saved.parent;
      while (id && id !== saved.id && !seen.has(id)) {
        seen.add(id);
        const row = rows.get(id);
        id = row?.parent !== undefined ? row.parent : this.presentParent(targets.get(id));
      }
      if (id !== saved.id) continue;
      delete saved.parent;
      delete saved.transform;
      problems.push(`${reportName(targets.get(saved.id)!)} was attached to an actor that is attached to it now; it keeps its present parent and place.`);
    }
  }

  /** The identity of the actor that `actor` is attached to now. */
  private presentParent(actor: Actor | undefined): string | null {
    const guid: unknown = actor?.getVariable("parentId");
    const parent = typeof guid === "string" ? this.host.world.findActor(guid) : undefined;
    return parent && this.nameable(parent) ? this.persistentId(parent) : null;
  }

  /** Where an actor stood in the world when it was saved, through the saved places of its parents; null when one is not in the save. */
  private placeWithoutParent(saved: SavedActor, targets: ReadonlyMap<string, Actor>, rows: ReadonlyMap<string, SavedActor>): Transform | null {
    let place = saved.transform!, id: string | null | undefined = saved.parent;
    for (const seen = new Set<string>(); id && !seen.has(id);) {
      seen.add(id);
      const row = rows.get(id), live = targets.get(id);
      if (row?.transform) {
        place = composeParentChildTransform(row.transform, place);
        id = row.parent;
        continue;
      }
      const world = live && composeActorWorldTransforms((guid) => this.host.world.findActor(guid), [live]).get(live.guid);
      return world ? composeParentChildTransform(world, place) : null;
    }
    return place;
  }

  /**
   * Resolve one object's saved values (`values`, keyed by member id) to the keys the object keeps them under now. A value whose
   * variable is gone is dropped and reported, one its retyped variable no longer takes is replaced by the variable's
   * default and reported; a value of a variable the selection no longer has (unticked since the save) is dropped and
   * reported. All leave `values`, so none is checked for references nor kept as a reset point.
   */
  private stageValues(classId: string, label: string, values: Record<string, SaveGameValue>, selected: readonly string[], problems: string[]): StagedValues {
    const staged: StagedValues = { values: [], defaults: [] };
    for (const [key, value] of Object.entries(values)) {
      const resolved = resolveEntry(this.host.world, classId, key);
      if (!resolved) {
        delete values[key];
        problems.push(`${label} no longer has the variable a saved value was for (${key}); the value is ignored.`);
        continue;
      }
      if (!selected.includes(key)) {
        // Unticked in the Save Game Component since the save: ignored, as a deleted variable's value is.
        delete values[key];
        problems.push(`${label} no longer saves ${resolved.name}; its saved value is ignored.`);
        continue;
      }
      if (!savedValueFits(resolved.def, value)) {
        delete values[key];
        staged.defaults.push([resolved.key, resolved.def!]);
        problems.push(`${label}'s ${resolved.name} saved value ${JSON.stringify(value)} is not ${typeLabel(resolved.def!)} any more; it uses the default.`);
        continue;
      }
      const loaded = resolved.def ? typedValuesFromSaved(variableSlot(resolved.def), value, this.savedValueSchemas()) : { value, missing: null, droppedFields: [], misfitFields: [] };
      if (loaded.missing !== null) {
        delete values[key];
        staged.defaults.push([resolved.key, resolved.def!]);
        problems.push(`${label}'s ${resolved.name} saved value names an Enum member that no longer exists (${loaded.missing}); it uses the default.`);
        continue;
      }
      if (loaded.droppedFields.length) {
        problems.push(`${label}'s ${resolved.name} saved value has fields its Structure no longer has (${loaded.droppedFields.join(", ")}); they are ignored.`);
      }
      if (loaded.misfitFields.length) {
        problems.push(`${label}'s ${resolved.name} saved value has fields that no longer take their saved values (${loaded.misfitFields.join(", ")}); they use their defaults.`);
      }
      staged.values.push([resolved.key, loaded.value as SaveGameValue, resolved.def]);
    }
    return staged;
  }

  private savedValueSchemas(): SavedValueSchemas {
    return this.host.savedValueSchemas?.() ?? { enums: {}, structs: {} };
  }

  /** A saved variable value with its Enum values by member id (`typedValuesToSaved`). */
  private saved(def: VariableDef | undefined, value: SaveGameValue): SaveGameValue {
    return def ? typedValuesToSaved(variableSlot(def), value, this.savedValueSchemas()) as SaveGameValue : value;
  }

  apply(staged: unknown, outcome = "The loaded save has values the game no longer takes."): SaveGameStateReport {
    const { snapshot, restores, prepared, targets, plans, problems, skipped, dataReferences = [] } = staged as StagedWorldSave;
    if (restores !== (snapshot.sceneId === this.host.sceneId())) throw new SaveGameError("incompatible", "The scene changed while the save was loading.");
    this.unsettled = null;
    const report = { actorsRestored: restores, savedScene: snapshot.sceneId };
    if (!restores) return report;
    this.validateReferences(snapshot, new Map(targets));
    for (const id of dataReferences) {
      const target = targets.get(id);
      if (!target || target.destroyed || (!prepared.has(id) && target.world !== this.host.world)) {
        throw new SaveGameError("incompatible", "An actor field target became unavailable while loading.");
      }
    }
    const rollback: Array<{ actor: Actor; transform: Transform; variables: Map<string, unknown>; components: Array<[ActorComponent, Map<string, unknown>]> }> = [];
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
        rollback.push({ actor, transform: structuredClone(actor.transform), variables: new Map(actor.variables), components: actor.components.map((component) => [component, new Map(component.variables)]) });
        this.write(saved, plans.get(saved.id)!, actor, targets, changed, reparented);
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
      for (const entry of rollback) {
        entry.actor.transform = entry.transform;
        entry.actor.variables.clear();
        for (const [key, value] of entry.variables) entry.actor.setVariable(key, value);
        for (const [component, variables] of entry.components) {
          component.variables.clear();
          for (const [key, value] of variables) component.setVariable(key, value);
        }
      }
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

  /** Writes one saved actor into `actor`. `changed` and `reparented` as `SaveGameWorldHost.synchronize` takes them. */
  private write(saved: SavedActor, plan: StagedActor, actor: Actor, targets: Map<string, Actor>, changed: Array<readonly [ActorComponent, string]>, reparented: Set<Actor>): void {
    if (saved.transform) actor.transform = structuredClone(saved.transform);
    if (saved.parent !== undefined) {
      const parent = saved.parent ? targets.get(saved.parent)!.guid : null;
      if ((actor.getVariable("parentId") ?? null) !== parent) reparented.add(actor);
      actor.setVariable("parentId", parent);
    }
    for (const [name, value] of plan.values) actor.setVariable(name, this.decode(value, targets));
    for (const [name, def] of plan.defaults) actor.setVariable(name, hydrateClassVariableValue(def));
    for (const [id, values] of plan.components) {
      const component = findComponent(actor, id);
      if (!component) continue;
      const writes = [...values.values.map(([name, value]) => [name, this.decode(value, targets)] as const),
        ...values.defaults.map(([name, def]) => [name, hydrateClassVariableValue(def)] as const)];
      for (const [name, decoded] of writes) {
        if (!Object.is(component.getVariable(name), decoded)) changed.push([component, name]);
        component.setVariable(name, decoded);
      }
    }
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
      const plan = plans.get(saved.id)!, before = actor.transform;
      const kept = ({ values, defaults }: StagedValues): StagedValues => ({ values: values.map(([name, value, def]) => [name, withoutGone(value, targets), def]), defaults });
      const held = !saved.parent || targets.get(saved.parent)?.destroyed === false;
      this.write(held ? saved : { ...saved, transform: undefined, parent: undefined }, { ...kept(plan), components: plan.components.map(([id, values]) => [id, kept(values)]) }, actor, targets, changed, reparented);
      if (!sameTransform(before, actor.transform)) placed.add(actor);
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
    const snapshot = { version: 1, sceneId: this.scene, actors: [...this.tracked.values()].flatMap((entry) => entry.spawned || !entry.initial ? [] : [entry.initial]) };
    this.apply(this.stage(snapshot as unknown as SaveGameValue), "New Game could not put back everything as the Scene began.");
    // What New Game makes again does not begin play.
    this.unsettled = null;
    this.unbegun = [];
  }
}
