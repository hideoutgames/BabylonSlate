import { classVariableNameOf, SaveGameError, setOwnValue, type SaveGameValue, type SerializedActor, type Transform } from "@haptic/core";
import {
  Actor, ActorComponent, EngineObject, classVariableValuesByKey, hydrateClassVariableValue, isLockedEngineClassId, variableKey,
  type VariableDef, type World,
} from "@haptic/object-model";
import { actorDisplayName, composeActorWorldTransforms, composeParentChildTransform } from "./actor-world-transform";
import type { PhysicsPose } from "./physics-interpolation";
import { typedValuesFromSaved, typedValuesToSaved, withoutOtherClasses, type SavedValueSchemas } from "./save-game-typed-values";

export interface SavedActor {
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
/** What a load writes to one object: saved values by the variable names they resolve to, and retyped variables' defaults. */
export interface StagedValues {
  values: Array<[name: string, value: SaveGameValue, def?: VariableDef]>;
  defaults: Array<[name: string, def: VariableDef]>;
}
export interface StagedActor extends StagedValues {
  components: Array<[id: string, values: StagedValues]>;
}
export interface ActorStateHost {
  world: World;
  /** The id that saved data names a live actor by. */
  identify(actor: Actor): string;
  /** How the data names an object as it was at an earlier moment, whatever has become of it; undefined for one it did not note. */
  reference?(object: EngineObject): SaveGameValue | undefined;
  /** Whether the data does not hold this actor, so that what names it is saved as empty. */
  leavesOut(actor: Actor): boolean;
  /** The id of the actor that `actor` is attached to now; null without a parent, or with one the data does not hold. */
  presentParent(actor: Actor | undefined): string | null;
  /**
   * Fill `out` with the actor's true physics pose when display interpolation shows it at a blend
   * (`PhysicsInterpolation.copyTruePose`); false when its transform is its true pose.
   */
  copyTruePose?(actor: Actor, out: PhysicsPose): boolean;
  /** Project Enums and Structures with their member and field ids, which saved values are keyed by (`RuntimeDataCatalog.savedValueSchemas`). */
  savedValueSchemas?(): SavedValueSchemas;
}

/** An actor as a report names it: its name, and its Class unless that says the same. */
export function reportName(actor: Actor): string {
  return placedName({ name: actorDisplayName(actor), classId: actor.classId });
}

export function placedName({ name, classId }: Pick<SerializedActor, "name" | "classId">): string {
  return name === classId ? name : `${name} (${classId})`;
}

/** Before an engine-owned variable's name in an entry of a whole object's state; a selection never has it. */
export const ENGINE_ENTRY = "engine:";
export const reserved = new Set(["__proto__", "prototype", "constructor"]);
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
export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
/**
 * The variable a selection entry or saved key names on an object of `classId`: the Class variable whose member id it is
 * (a Code field's is `code:<field>`), so a save made before a rename loads after it; else an engine-owned variable, which
 * has no member id, or an engine class's property (a Layer Component's Space), by its name. `key` is where the object
 * keeps it. Null when the Class has no such variable any more.
 */
function resolveEntry(world: World, classId: string, entry: string): { name: string; key: string; def?: VariableDef } | null {
  if (entry.startsWith(ENGINE_ENTRY)) return { name: entry.slice(ENGINE_ENTRY.length), key: entry.slice(ENGINE_ENTRY.length) };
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
export function componentId(component: ActorComponent): string { return component.sourceId ?? component.guid; }
export function findComponent(actor: Actor, id: string): ActorComponent | undefined {
  return actor.components.find((component) => !component.destroyed && componentId(component) === id);
}
function sameTransform(a: Transform, b: Transform): boolean {
  const same = <T extends object>(one: T, other: T) => (Object.keys(one) as Array<keyof T>).every((axis) => Object.is(one[axis], other[axis]));
  return same(a.position, b.position) && same(a.rotation, b.rotation) && same(a.scale, b.scale);
}
/** Whether `value` has the form of an actor that `ActorState` wrote; what its values are is for `stageValues` to check. */
export function validSavedActor(value: unknown): value is SavedActor {
  return record(value) && typeof value.id === "string" && !!value.id && !reserved.has(value.id) &&
    typeof value.classId === "string" && (value.classAssetGuid === undefined || typeof value.classAssetGuid === "string") && typeof value.spawned === "boolean" && typeof value.destroyed === "boolean" &&
    record(value.variables) && record(value.components) && (value.transform === undefined || validTransform(value.transform)) &&
    (value.parent === undefined || value.parent === null || typeof value.parent === "string");
}
export function validTransform(value: unknown): value is Transform {
  if (!record(value)) return false;
  return (["position", "rotation", "scale"] as const).every((key) => {
    const vector = value[key];
    return record(vector) && (key === "rotation" ? ["x", "y", "z", "w"] : ["x", "y", "z"])
      .every((axis) => typeof vector[axis] === "number" && Number.isFinite(vector[axis]));
  });
}

/**
 * What an actor and its components hold, as plain data and back: the values of their variables by member id, references
 * by id, where the actor stands and what it is attached to. Staging tolerates what the game no longer has and says so in
 * `problems`. Which actors and which values are kept, and when, is the caller's: a save game (`SaveGameWorld`), or any
 * other state that outlives the actors.
 */
export class ActorState {
  private readonly host: ActorStateHost;

  constructor(host: ActorStateHost) { this.host = host; }

  encode(value: unknown, seen = new Set<object>()): SaveGameValue {
    const noted = value instanceof EngineObject ? this.host.reference?.(value) : undefined;
    if (noted !== undefined) return noted;
    // A destroyed object counts as empty everywhere, before the collector has cleared the variable that holds it; so
    // does a spawned actor the save does not hold, which no load finds again.
    if (value instanceof ActorComponent) {
      if (value.destroyed || !value.owner || value.owner.destroyed || this.host.leavesOut(value.owner)) return null;
      return { $saveReference: "component", actor: this.host.identify(value.owner), component: componentId(value) };
    }
    if (value instanceof Actor) {
      if (value.destroyed || this.host.leavesOut(value)) return null;
      return { $saveReference: "actor", actor: this.host.identify(value) };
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

  /** The actor's own transform. A physics body shown between two steps is where the latest step left it, not at its blended display pose. */
  captureTransform(actor: Actor): Transform {
    const transform = structuredClone(actor.transform);
    this.host.copyTruePose?.(actor, transform);
    return transform;
  }

  /**
   * The values of `entries` on an actor or a component, by entry. One whose variable is gone saves nothing. `captured`
   * hears of each value right after it was encoded.
   */
  captureValues(object: Pick<EngineObject, "classId" | "getVariable">, entries: readonly string[], captured?: (variable: { name: string; key: string }) => void): Record<string, SaveGameValue> {
    const values: Record<string, SaveGameValue> = {};
    for (const entry of entries) {
      const resolved = resolveEntry(this.host.world, object.classId, entry);
      if (!resolved) continue;
      values[entry] = this.saved(resolved.def, this.encode(object.getVariable(resolved.key)));
      captured?.(resolved);
    }
    return values;
  }

  decode(value: SaveGameValue, targets: Map<string, Actor>): unknown {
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

  validateReferences(actors: readonly SavedActor[], targets: Map<string, Actor>): void {
    for (const saved of actors) {
      if (saved.destroyed) targets.delete(saved.id);
    }
    for (const saved of actors) {
      this.decode(saved.variables, targets);
      this.decode(saved.components, targets);
      if (saved.parent && (!targets.has(saved.parent) || targets.get(saved.parent)!.destroyed)) throw new SaveGameError("incompatible", `Saved parent is unavailable: ${saved.parent}`);
    }
    const byId = new Map(actors.map((saved) => [saved.id, saved]));
    for (const saved of actors) {
      const visited = new Set<string>();
      let id: string | null | undefined = saved.id;
      while (id) {
        if (visited.has(id)) throw new SaveGameError("corrupt", "Saved actor parenting contains a cycle.");
        visited.add(id);
        const row = byId.get(id);
        if (row?.parent !== undefined) id = row.parent;
        else id = this.host.presentParent(targets.get(id));
      }
    }
  }

  /**
   * Lets a saved actor go of what the level no longer has: its references to actors and components that are gone become
   * empty, and without its parent it stands where it stood, as far as the save knows where that parent was.
   */
  releaseGone(saved: SavedActor, plan: StagedActor, targets: ReadonlyMap<string, Actor>, rows: ReadonlyMap<string, SavedActor>, problems: string[]): void {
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
  keepPresentParents(actors: readonly SavedActor[], targets: ReadonlyMap<string, Actor>, skipped: ReadonlySet<string>, problems: string[]): void {
    if (!skipped.size) return;
    const rows = new Map(actors.map((saved) => [saved.id, saved]));
    for (const saved of actors) {
      if (!saved.parent || !skipped.has(saved.parent)) continue;
      const seen = new Set<string>();
      let id: string | null | undefined = saved.parent;
      while (id && id !== saved.id && !seen.has(id)) {
        seen.add(id);
        const row = rows.get(id);
        id = row?.parent !== undefined ? row.parent : this.host.presentParent(targets.get(id));
      }
      if (id !== saved.id) continue;
      delete saved.parent;
      delete saved.transform;
      problems.push(`${reportName(targets.get(saved.id)!)} was attached to an actor that is attached to it now; it keeps its present parent and place.`);
    }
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
  stageValues(classId: string, label: string, values: Record<string, SaveGameValue>, selected: readonly string[], problems: string[]): StagedValues {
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

  /**
   * Writes one staged actor into `actor`. `changed` gets each component property that has a new value now, and
   * `reparented` the actor when its parent is another one.
   */
  write(saved: SavedActor, plan: StagedActor, actor: Actor, targets: Map<string, Actor>, changed: Array<readonly [ActorComponent, string]>, reparented: Set<Actor>): void {
    if (saved.transform) actor.transform = structuredClone(saved.transform);
    if (saved.parent !== undefined) {
      const parent = saved.parent ? targets.get(saved.parent)!.guid : null;
      if ((actor.getVariable("parentId") ?? null) !== parent) reparented.add(actor);
      actor.setVariable("parentId", parent);
    }
    this.writeValues(actor, plan, targets);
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

  writeValues(object: EngineObject, { values, defaults }: StagedValues, targets: Map<string, Actor>): void {
    for (const [name, value] of values) object.setVariable(name, this.decode(value, targets));
    for (const [name, def] of defaults) object.setVariable(name, hydrateClassVariableValue(def));
  }

  /**
   * `write` once more, after scripts ran: a reference to what they destroyed is empty, and without its parent the actor
   * stays where it is. Returns whether the actor moved by it.
   */
  writeAgain(saved: SavedActor, plan: StagedActor, actor: Actor, targets: Map<string, Actor>, changed: Array<readonly [ActorComponent, string]>, reparented: Set<Actor>): boolean {
    const before = actor.transform, held = !saved.parent || targets.get(saved.parent)?.destroyed === false;
    const kept = ({ values, defaults }: StagedValues): StagedValues => ({ values: values.map(([name, value, def]) => [name, withoutGone(value, targets), def]), defaults });
    this.write(held ? saved : { ...saved, transform: undefined, parent: undefined }, { ...kept(plan), components: plan.components.map(([id, values]) => [id, kept(values)]) }, actor, targets, changed, reparented);
    return !sameTransform(before, actor.transform);
  }

  /** What `actor` holds now; the function puts it back. */
  remember(actor: Actor): () => void {
    const transform = structuredClone(actor.transform), variables = new Map(actor.variables);
    const components = actor.components.map((component) => [component, new Map(component.variables)] as const);
    return () => {
      actor.transform = transform;
      actor.variables.clear();
      for (const [key, value] of variables) actor.setVariable(key, value);
      for (const [component, values] of components) {
        component.variables.clear();
        for (const [key, value] of values) component.setVariable(key, value);
      }
    };
  }
}
