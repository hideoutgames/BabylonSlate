import { remapSceneStreamingReferences, type SaveGameValue, type SerializedActor, type SerializedComponent, type SerializedScene, type Transform } from "@haptic/core";
import { ActorComponent, EngineObject, Scene, classVariableValuesByKey, engineScriptApiFor, hydrateClassVariableValue, runtimeTransformFromSerialized, variableKey, type Actor, type VariableDef, type World } from "@haptic/object-model";
import { ActorState, ENGINE_ENTRY, componentId, findComponent, reportName, type ActorStateHost, type SavedActor, type StagedActor, type StagedValues } from "./actor-state";
import type { SavedStreamedScene } from "./streamed-scene-save";
import { actorDisplayName, composeActorWorldTransforms, composeParentChildTransform, copyTransform, relativeTransform } from "./actor-world-transform";

/** Settings of an actor beside its variables. */
export type ActorFlags = Pick<Actor, "tickEnabled" | "tickInterval" | "tickOnPause" | "generateHitEvents" | "generateOverlapEvents">;
const FLAGS = ["tickEnabled", "tickInterval", "tickOnPause", "generateHitEvents", "generateOverlapEvents"] as const satisfies ReadonlyArray<keyof ActorFlags>;
interface Place { transform: Transform; parent: string | null }

/**
 * One actor of a kept Scene: what a save would hold of it, and what only a whole Scene keeps. Each part is there only
 * where it is not what a fresh load gives, and an actor with none of them has no row at all.
 */
interface KeptActor extends SavedActor {
  flags?: Partial<ActorFlags>;
  /** Components that stand elsewhere on the actor, or are attached to another one. */
  places?: Record<string, Place>;
  /** Components of its document or Class that were removed. */
  removed?: string[];
  /** Where it stood from the Scene Streaming actor, for one whose parent is not of this Scene or that has none. */
  outside?: Transform;
}
/** What is kept of a Scene beside its actors. */
interface KeptHead {
  /** Placed actors that were gone, by their ids in the Scene document. */
  destroyed: string[];
  script: Record<string, SaveGameValue>;
  /** The Class assets of its spawned actors. */
  classes: string[];
}
/** A streamed Scene as it was when it unloaded: text, one piece for each actor, which is all the memory it takes. */
interface KeptScene {
  /** The Scene Streaming actor that holds this one's, when that is in a kept Scene too. */
  outer: string | null;
  head: string;
  rows: string[];
  /** It comes from a save, so the game may have changed since. */
  saved?: boolean;
}

/** A loaded streamed Scene, as the capture and the restore see it. */
export interface StreamedSceneActors {
  actor: Actor;
  scene: Scene;
  sceneGuid: string;
  document: SerializedScene;
  /** Where the component that streams it stood at the load: its root actors' transforms hold it. */
  origin: Transform;
  /** From the document's ids to the live ones, actors and components. */
  idMap: ReadonlyMap<string, string>;
  /** The document's id of each placed actor. */
  documentIds: ReadonlyMap<Actor, string>;
  actors: ReadonlySet<Actor>;
}

export interface SceneStreamStatesHost extends Pick<ActorStateHost, "copyTruePose" | "savedValueSchemas"> {
  world(): World;
  classAssetGuid(classId: string): string | undefined;
  /** The components that the Class gives its spawned actors. */
  classComponents(classId: string): readonly SerializedComponent[];
  /** What the Class Defaults give a new actor of it. */
  classFlags(classId: string): ActorFlags;
  /** An actor that the engine spawned for its own use, such as a particle effect. */
  isEngineSpawned(actor: Actor): boolean;
  /** The Class the game has for a saved one, null when it has none (`SaveGameWorldHost.resolveClass`). */
  resolveClass(classId: string, assetGuid: string | undefined): string | null;
  /** An actor of `classId` with this id, outside the World. */
  createSpawned(classId: string, guid: string): Actor | null;
  /** Brings physics, drawing and navigation up to date (`SessionBoundaries.synchronizeRestored`). */
  synchronize(actors: readonly Actor[], changed: ReadonlyArray<readonly [ActorComponent, string]>, placed: ReadonlySet<Actor>, reparented: ReadonlySet<Actor>): void;
  removeActor(actor: Actor): void;
  reportWarning(code: string, message: string): void;
}

const STREAM = "stream";
/** What the engine writes itself while the game runs, beside the properties that scripts only read. */
const TRANSIENT: Readonly<Record<string, readonly string[]>> = { MovementComponent: ["velocity"], RagdollComponent: ["status"] };

/** Equal data. Engine objects are equal when they are the same one. */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || a instanceof EngineObject || b instanceof EngineObject) return false;
  if (a instanceof Map || b instanceof Map) {
    return a instanceof Map && b instanceof Map && a.size === b.size && [...a].every(([key, value]) => b.has(key) && sameData(value, b.get(key)));
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
function sameTransform(a: Transform, b: Transform): boolean {
  const { position: p, rotation: q, scale: s } = a, { position: u, rotation: v, scale: w } = b;
  return p.x === u.x && p.y === u.y && p.z === u.z && q.x === v.x && q.y === v.y && q.z === v.z && q.w === v.w && s.x === w.x && s.y === w.y && s.z === w.z;
}
/** A copy of an Array, a Map or a record that a script may change in place; everything else as it is. */
function copyData(value: unknown): unknown {
  if (typeof value !== "object" || !value || value instanceof EngineObject) return value;
  if (Array.isArray(value)) return value.map(copyData);
  if (value instanceof Map) return new Map([...value].map(([key, entry]) => [key, copyData(entry)]));
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copyData(entry)]));
}
/** `copyData`, with every destroyed object as empty. */
function liveData(value: unknown): unknown {
  if (value instanceof EngineObject) return value.destroyed ? null : value;
  if (typeof value !== "object" || !value) return value;
  if (Array.isArray(value)) return value.map(liveData);
  if (value instanceof Map) return new Map([...value].map(([key, entry]) => [key, liveData(entry)]));
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, liveData(entry)]));
}

/** A variable's Array, Map or record as it was read: a script can change it without a trace. */
interface InPlace { object: EngineObject; key: string; was: unknown }
interface WrittenActor {
  /** Null for an actor that is as its document says. */
  row: string | null;
  revision: string;
  inPlace: readonly InPlace[];
}

/** What a class gives each of its objects, looked up once for all objects of a capture or a restore. */
interface ClassFacts {
  defs: readonly VariableDef[];
  /** Each Class variable by the key its objects keep it under: its entry, and the value a new object has. */
  variables: ReadonlyMap<string, { def: VariableDef; entry: string; fresh: unknown }>;
  /** Engine properties that a script cannot set, so that no state is in them. */
  readOnly: ReadonlySet<string>;
}
class Classes {
  private readonly known = new Map<string, ClassFacts>();
  private readonly world: World;
  constructor(world: World) { this.world = world; }
  of(classId: string): ClassFacts {
    let facts = this.known.get(classId);
    if (!facts) {
      const { classRegistry } = this.world, defs = classRegistry.inheritedVariables(classId);
      facts = { defs, variables: new Map(defs.map((def) => [variableKey(def), { def, entry: def.id ?? def.name, fresh: hydrateClassVariableValue(def) }])),
        readOnly: new Set(["parentId", ...classRegistry.ancestry(classId).flatMap((id) => [...TRANSIENT[id] ?? [], ...(engineScriptApiFor(id)?.variables ?? []).flatMap((entry) => entry.getOnly && entry.propertyKey ? [entry.propertyKey] : [])])]) };
      this.known.set(classId, facts);
    }
    return facts;
  }
}

/** The actors that kept data names: this Scene's by their kept ids, every other one by `world:<id>`. */
class SceneTargets extends Map<string, Actor> {
  private readonly world: World;
  constructor(world: World) { super(); this.world = world; }
  override get(id: string): Actor | undefined {
    return super.get(id) ?? (id.startsWith("world:") ? this.world.findActor(id.slice("world:".length)) : undefined);
  }
  override has(id: string): boolean { return this.get(id) !== undefined; }
}

/** What tells that a script wrote to an actor or one of its components, or added or removed one. */
function revisionOf(actor: Actor): string {
  let variables = actor.variablesRevision, transforms = actor.transformRevision;
  for (const component of actor.components) { variables += component.variablesRevision; transforms += component.transformRevision; }
  return `${variables} ${transforms} ${actor.components.length} ${FLAGS.map((flag) => Number(actor[flag])).join(" ")}`;
}

/**
 * Persistent State: the streamed Scenes that are unloaded, as they were (`persistentState` of the Scene Streaming
 * component), for as long as the game runs. A Scene is kept by its Scene Streaming actor and its Scene asset.
 * `SceneStreams` decides when; `ActorState` is how an actor becomes data and back, as in a save.
 */
export class SceneStreamStates {
  private readonly kept = new Map<string, Map<string, KeptScene>>();
  private readonly reported = new Set<string>();
  private readonly host: SceneStreamStatesHost;

  constructor(host: SceneStreamStatesHost) { this.host = host; }

  /** How much memory the kept Scenes take: their text, a byte a character. */
  get bytes(): number {
    let bytes = 0;
    for (const scenes of this.kept.values()) for (const { head, rows } of scenes.values()) bytes += rows.reduce((sum, row) => sum + row.length, head.length);
    return bytes;
  }

  get empty(): boolean { return this.kept.size === 0; }

  /** The Scene Streaming actors that a Scene is kept for. */
  owners(): IterableIterator<string> { return this.kept.keys(); }

  clear(): void { this.kept.clear(); }

  /** Forgets what is kept for this Scene Streaming actor, and for those in its Scenes. */
  drop(actorGuid: string): void {
    if (!this.kept.delete(actorGuid)) return;
    for (const [guid, scenes] of [...this.kept]) if ([...scenes.values()].some((scene) => scene.outer === actorGuid)) this.drop(guid);
  }

  /**
   * Shows every actor where the last physics step left it, before the Scene leaves physics: a body drawn between two
   * steps would otherwise be kept at its blend.
   */
  settlePoses(actors: Iterable<Actor>): void {
    for (const actor of actors) {
      const pose = { position: { ...actor.transform.position }, rotation: { ...actor.transform.rotation } };
      if (this.host.copyTruePose?.(actor, pose)) actor.writeTransformPoseFromPhysics(pose.position, pose.rotation);
    }
  }

  /**
   * Writes the Scene down, one actor a step, before any of it is removed. It stands still meanwhile, but the rest of the
   * game goes on and may still write to its actors, so the last step writes again those that changed since their turn.
   */
  *capture(live: StreamedSceneActors, outer: string | null): Generator<void, void, unknown> {
    const scene = yield* this.write(live), scenes = this.kept.get(live.actor.guid) ?? new Map<string, KeptScene>();
    this.kept.set(live.actor.guid, scenes.set(live.sceneGuid, { ...scene, outer }));
  }

  /** What `capture` keeps, for a save: written at once, and not kept. */
  textOf(live: StreamedSceneActors): Pick<KeptScene, "head" | "rows"> {
    const steps = this.write(live);
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
    }
  }

  /** Every Scene that is kept. */
  *all(): Iterable<{ actor: string; scene: string; outer: string | null; head: string; rows: string[] }> {
    for (const [actor, scenes] of this.kept) for (const [scene, { outer, head, rows }] of scenes) yield { actor, scene, outer, head, rows };
  }

  /** A save takes the place of everything that is kept. */
  replace(scenes: readonly SavedStreamedScene[]): void {
    this.kept.clear();
    for (const { actor, scene, outer, head, rows } of scenes) {
      if (head === null) continue;
      const kept = this.kept.get(actor) ?? new Map<string, KeptScene>();
      this.kept.set(actor, kept.set(scene, { outer, head, rows, saved: true }));
    }
  }

  private *write(live: StreamedSceneActors): Generator<void, Pick<KeptScene, "head" | "rows">, unknown> {
    const writer = new SceneWriter(this, this.host, live), rows = new Map<Actor, WrittenActor>();
    for (const actor of live.actors) {
      rows.set(actor, writer.actor(actor));
      yield;
    }
    for (const [actor, { revision, inPlace }] of rows) {
      if (!writer.present(actor)) rows.delete(actor);
      else if (revision !== revisionOf(actor) || inPlace.some(({ object, key, was }) => !sameData(object.variables.get(key), was))) rows.set(actor, writer.actor(actor));
    }
    const present = new Set([...rows.keys()].map((actor) => live.documentIds.get(actor)));
    const spawned = [...rows.keys()].filter((actor) => !live.documentIds.has(actor));
    const head: KeptHead = { destroyed: live.document.actors.flatMap(({ id }) => present.has(id) ? [] : [id]), script: writer.script(),
      classes: [...new Set(spawned.flatMap(({ classId }) => this.host.classAssetGuid(classId) ?? []))] };
    this.report(live, writer.leftOut);
    return { head: JSON.stringify(head), rows: [...rows.values()].flatMap(({ row }) => row === null ? [] : [row]) };
  }

  /** What is kept of this Scene for this Scene Streaming actor, ready to restore one load with; null when nothing is. */
  restore(actorGuid: string, sceneGuid: string): SceneRestore | null {
    const kept = this.kept.get(actorGuid)?.get(sceneGuid);
    return kept ? new SceneRestore(this, this.host, kept.head, kept.rows, kept.saved === true) : null;
  }

  state(live: StreamedSceneActors): ActorState {
    return new ActorState({
      world: this.host.world(), identify: (actor) => this.identify(live, actor), leavesOut: () => false, presentParent: () => null,
      copyTruePose: this.host.copyTruePose, savedValueSchemas: this.host.savedValueSchemas,
    });
  }

  worldTransform(actor: Actor): Transform | undefined {
    const world = this.host.world();
    return composeActorWorldTransforms((guid) => world.findActor(guid), [actor]).get(actor.guid);
  }

  identify(live: StreamedSceneActors, actor: Actor): string {
    if (actor === live.actor) return STREAM;
    if (!live.actors.has(actor)) return `world:${actor.guid}`;
    const placed = live.documentIds.get(actor);
    return placed === undefined ? `spawned:${actor.guid}` : `placed:${placed}`;
  }

  /** One warning a Scene Streaming actor and Scene, for as long as the game runs. */
  private report(live: StreamedSceneActors, leftOut: ReadonlySet<string>): void {
    const key = `${live.actor.guid}\0${live.sceneGuid}`;
    if (!leftOut.size || this.reported.has(key)) return;
    this.reported.add(key);
    this.host.reportWarning("scene_streaming.state_left_out", `Persistent State of ${live.document.name} (${actorDisplayName(live.actor)}) does not keep: ${[...leftOut].join("; ")}.`);
  }
}

/** Writes the actors of one Scene down: what of each is not as a fresh load gives it. */
class SceneWriter {
  readonly leftOut = new Set<string>();
  private readonly states: SceneStreamStates;
  private readonly host: SceneStreamStatesHost;
  private readonly live: StreamedSceneActors;
  private readonly state: ActorState;
  private readonly classes: Classes;
  private readonly toDocument: ReadonlyMap<string, string>;
  private readonly placed: ReadonlyMap<string, SerializedActor>;
  private readonly flags = new Map<string, ActorFlags>();

  constructor(states: SceneStreamStates, host: SceneStreamStatesHost, live: StreamedSceneActors) {
    this.states = states;
    this.host = host;
    this.live = live;
    this.state = states.state(live);
    this.classes = new Classes(host.world());
    this.toDocument = new Map([...live.idMap].map(([from, to]) => [to, from]));
    this.placed = new Map(live.document.actors.map((actor) => [actor.id, actor]));
  }

  present(actor: Actor): boolean {
    return this.live.actors.has(actor) && !actor.destroyed && !actor.destroyQueued && actor.world === this.host.world() && !this.host.isEngineSpawned(actor);
  }

  script(): Record<string, SaveGameValue> {
    return this.values(this.live.scene, [], () => "The Scene Script");
  }

  actor(actor: Actor): WrittenActor {
    const revision = revisionOf(actor), inPlace: InPlace[] = [];
    if (!this.present(actor)) return { row: null, revision, inPlace };
    const { live, host, state } = this, world = host.world();
    const documentId = live.documentIds.get(actor), source = documentId === undefined ? undefined : this.placed.get(documentId);
    const own = source ? source.components : host.classComponents(actor.classId), keyOf = (component: SerializedComponent) => source ? component.sourceId ?? component.id : component.id;
    const label = () => reportName(actor);
    const variables = this.values(actor, inPlace, label, source?.properties, source?.variables, source ? { name: source.name, visible: source.visible, locked: source.locked } : undefined);
    const components: KeptActor["components"] = {}, places: Record<string, Place> = {}, present = new Set<string>();
    let differs = !source || !isEmpty(variables);
    for (const component of actor.components) {
      if (component.destroyed) continue;
      const id = componentId(component), authored = own.find((entry) => keyOf(entry) === id);
      // A default actor Class brings its component itself (`<actor>:<Class>`).
      if (!authored && !id.startsWith(`${actor.guid}:`)) { this.leftOut.add(`${component.classId} of ${label()}, which was added in play`); continue; }
      present.add(id);
      const held = this.values(component, inPlace, () => `${label()}'s ${component.classId}`, authored?.properties, authored?.variables);
      if (!isEmpty(held)) components[id] = held;
      const parent = component.parentId ? actor.components.find((entry) => entry.guid === component.parentId) : undefined;
      const place: Place = { transform: component.transform, parent: parent ? componentId(parent) : null };
      const above = authored?.parentId ? own.find((entry) => entry.id === authored.parentId) : undefined;
      if (!authored || place.parent !== (above ? keyOf(above) : null) || !sameTransform(place.transform, freshTransform(authored))) places[id] = { ...place, transform: copyTransform(component.transform) };
    }
    const removed = own.flatMap((entry) => present.has(keyOf(entry)) ? [] : [keyOf(entry)]);
    const defaults = this.flagsOf(actor.classId), flags = Object.fromEntries(FLAGS.flatMap((flag) => Object.is(actor[flag], defaults[flag]) ? [] : [[flag, actor[flag]]])) as Partial<ActorFlags>;
    const parentGuid = actor.getVariable("parentId"), parent = typeof parentGuid === "string" ? world.findActor(parentGuid) : undefined;
    const parentId = parent ? this.states.identify(live, parent) : null;
    const root = source && !(source.parentId && this.placed.has(source.parentId));
    const fresh = source && (root ? composeParentChildTransform(live.origin, runtimeTransformFromSerialized(source.transform)) : runtimeTransformFromSerialized(source.transform));
    const moved = !source || parentId !== (root ? STREAM : `placed:${source.parentId}`) || !sameTransform(actor.transform, fresh!);
    differs ||= moved || removed.length > 0 || !isEmpty(components) || !isEmpty(places) || !isEmpty(flags);
    if (!differs) return { row: null, revision, inPlace };
    const assetGuid = host.classAssetGuid(actor.classId);
    const outside = moved && !(parent && (parent === live.actor || live.actors.has(parent))) ? this.states.worldTransform(actor) : undefined, stream = outside && this.states.worldTransform(live.actor);
    const row: KeptActor = {
      id: this.states.identify(live, actor), classId: actor.classId, ...(assetGuid ? { classAssetGuid: assetGuid } : {}), spawned: !source, destroyed: false,
      ...(moved ? { transform: state.captureTransform(actor), parent: parentId } : {}), variables, components,
      ...(isEmpty(places) ? {} : { places }), ...(removed.length ? { removed } : {}), ...(isEmpty(flags) ? {} : { flags }),
      ...(outside && stream ? { outside: relativeTransform(stream, outside, actor.transform) ?? undefined } : {}),
    };
    return { row: JSON.stringify(row), revision, inPlace };
  }

  private flagsOf(classId: string): ActorFlags {
    let flags = this.flags.get(classId);
    if (!flags) this.flags.set(classId, flags = this.host.classFlags(classId));
    return flags;
  }

  /** The variables of one object that are not as its document (`properties`, `variables`, `own`) or its Class gives them. */
  private values(object: Actor | ActorComponent | Scene, seen: InPlace[], label: () => string, properties?: Record<string, unknown>, variables?: Record<string, unknown>, own?: Record<string, unknown>): Record<string, SaveGameValue> {
    const facts = this.classes.of(object.classId), out: Record<string, SaveGameValue> = {};
    const authored = variables && Object.keys(variables).length ? classVariableValuesByKey(facts.defs, variables) : undefined;
    for (const [key, value] of object.variables) {
      const known = facts.variables.get(key);
      if (known) {
        const plain = typeof value !== "object" || value === null;
        if (!plain && !(value instanceof EngineObject)) seen.push({ object, key, was: copyData(value) });
        // A document writes an Array or a Map in a form of its own, so a changed default of one is always kept.
        if (authored && Object.hasOwn(authored, key) ? plain && Object.is(value, authored[key]) : sameData(value ?? null, known.fresh ?? null)) continue;
        try { Object.assign(out, this.state.captureValues(object, [known.entry])); } catch { this.leftOut.add(`${label()}'s ${known.def.name}`); }
        continue;
      }
      if (key.startsWith("$") || facts.readOnly.has(key)) continue;
      const written = own && Object.hasOwn(own, key) ? own : properties && Object.hasOwn(properties, key) ? properties : undefined;
      if (written ? sameData(value, written[key]) : value === undefined) continue;
      let kept: SaveGameValue | undefined;
      try { kept = remapSceneStreamingReferences(this.state.captureValues(object, [`${ENGINE_ENTRY}${key}`])[`${ENGINE_ENTRY}${key}`], this.toDocument) as SaveGameValue; } catch { continue; }
      // A value that names actors or components has the document's ids only now.
      if (kept !== undefined && !(written && sameData(kept, written[key]))) out[`${ENGINE_ENTRY}${key}`] = kept;
    }
    return out;
  }
}
const isEmpty = (record: object): boolean => { for (const key in record) if (Object.hasOwn(record, key)) return false; return true; };
const IDENTITY: Transform = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
const freshTransform = (component: SerializedComponent): Transform => component.transform ? runtimeTransformFromSerialized(component.transform) : IDENTITY;

/** An object as it was right before its Scene began play. */
interface Entered {
  variablesRevision: number;
  variables: Map<string, unknown>;
  /** Variables that a script can change in place. */
  inPlace: string[];
}
interface EnteredActor extends Entered {
  transformRevision: number;
  transform: Transform;
  flags: ActorFlags;
  components: Array<Entered & { component: ActorComponent; transformRevision: number; transform: Transform; parentId: string | null }>;
}

/** One load of a kept Scene: its state goes in before the actors begin play, and what they changed of it there goes back. */
export class SceneRestore {
  private readonly states: SceneStreamStates;
  private readonly host: SceneStreamStatesHost;
  private readonly head: KeptHead;
  private readonly rows: readonly string[];
  private readonly actors: KeptActor[] = [];
  private readonly saved: boolean;
  /** What of a save the game has no place for any more. */
  private readonly problems: string[] = [];
  private live: StreamedSceneActors | null = null;
  private targets = new Map<string, Actor>();
  private script: StagedValues = { values: [], defaults: [] };
  private entered: { actors: Map<Actor, EnteredActor>; scene: Entered; classes: Classes } | null = null;

  constructor(states: SceneStreamStates, host: SceneStreamStatesHost, head: string, rows: readonly string[], saved = false) {
    this.saved = saved;
    this.states = states;
    this.host = host;
    this.head = JSON.parse(head) as KeptHead;
    this.rows = rows;
  }

  /** The Classes of its spawned actors, which have to be loaded first. */
  classAssets(): string[] { return this.head.classes; }

  /** Reads what is kept, one actor a step. */
  *read(): Generator<void, void, unknown> {
    for (const row of this.rows) {
      this.actors.push(JSON.parse(row) as KeptActor);
      yield;
    }
  }

  /** The placed actors that were there. */
  placed(actors: readonly SerializedActor[]): readonly SerializedActor[] {
    if (!this.head.destroyed.length) return actors;
    const destroyed = new Set(this.head.destroyed);
    return actors.filter((actor) => !destroyed.has(actor.id));
  }

  /** The actors that scripts had spawned, to be made beside the placed ones of the Scene `name`. `failed` are the Class assets that did not load. */
  *createSpawned(name: string, failed: ReadonlySet<string>, add: (actor: Actor) => void): Generator<void, void, unknown> {
    const lost = new Set<string>();
    for (const kept of this.actors) {
      if (!kept.spawned) continue;
      const classId = this.saved ? this.host.resolveClass(kept.classId, kept.classAssetGuid) : kept.classId;
      const actor = !classId || (kept.classAssetGuid && failed.has(kept.classAssetGuid)) ? null : this.host.createSpawned(classId, kept.id.slice("spawned:".length));
      if (actor) add(actor); else lost.add(kept.classId);
      yield;
    }
    if (this.saved) {
      for (const classId of lost) this.problems.push(`It has no actors of Class ${classId}, which the game no longer has or could not load.`);
      return;
    }
    for (const classId of lost) this.host.reportWarning("scene_streaming.actor_not_restored", `Persistent State of ${name} cannot make an actor of Class ${classId} again: its Class could not load.`);
  }

  /** Gives the actors their state while none is in the game yet, one a step, so that they enter it as they left it. */
  *write(live: StreamedSceneActors): Generator<void, void, unknown> {
    this.live = live;
    const targets = this.targets = new SceneTargets(this.host.world()), state = this.states.state(live);
    targets.set(STREAM, live.actor);
    for (const actor of live.actors) targets.set(this.states.identify(live, actor), actor);
    const streamWorld = this.states.worldTransform(live.actor), rows = new Map(this.actors.map((saved) => [saved.id, saved])), { problems } = this;
    const stage = (classId: string, label: string, values: Record<string, SaveGameValue>) => {
      for (const [entry, value] of Object.entries(values)) if (entry.startsWith(ENGINE_ENTRY)) values[entry] = remapSceneStreamingReferences(value, live.idMap) as SaveGameValue;
      return state.stageValues(classId, label, values, Object.keys(values), problems);
    };
    for (const saved of this.actors) {
      const actor = targets.get(saved.id);
      if (!actor) {
        if (!saved.spawned) problems.push(`It no longer has the actor ${saved.id.slice("placed:".length)} (${saved.classId}).`);
        continue;
      }
      if (this.saved && !saved.spawned && this.host.resolveClass(saved.classId, saved.classAssetGuid) !== actor.classId) {
        problems.push(`${reportName(actor)} is of another Class than in the save (${saved.classId}); its saved state is ignored.`);
        continue;
      }
      for (const id of saved.removed ?? []) this.removeComponent(actor, id);
      const plan: StagedActor = { ...stage(actor.classId, actor.classId, saved.variables), components: [] };
      for (const [id, values] of Object.entries(saved.components)) {
        const component = findComponent(actor, id);
        if (component) plan.components.push([id, stage(component.classId, `${component.classId} (${id})`, values)]);
        else {
          delete saved.components[id];
          problems.push(`${reportName(actor)} no longer has the component (${id}) that saved values were for; they are ignored.`);
        }
      }
      if (saved.outside && (!saved.parent || !targets.has(saved.parent))) {
        saved.transform = streamWorld ? composeParentChildTransform(streamWorld, saved.outside) : saved.outside;
        saved.parent = null;
      }
      state.releaseGone(saved, plan, targets, rows, problems);
      state.write(saved, plan, actor, targets, [], new Set());
      for (const [id, place] of Object.entries(saved.places ?? {})) {
        const component = findComponent(actor, id);
        if (!component) continue;
        component.parentId = place.parent === null ? null : findComponent(actor, place.parent)?.guid ?? null;
        component.transform = place.transform;
      }
      yield;
    }
    this.script = stage(live.scene.classId, "The Scene Script", this.head.script);
    if (this.saved && problems.length)
      this.host.reportWarning("save.values_not_restored", `The loaded save has values the Scene ${live.document.name} no longer takes. ${problems.join(" ")}`);
  }

  /** The Scene Script takes its Class defaults as it is created, so its state goes in right after that. */
  writeScript(): void {
    if (this.live) this.states.state(this.live).writeValues(this.live.scene, this.script, this.targets);
  }

  /** The Scene begins play now: what it is at this moment is what `settle` keeps. */
  enter(): void {
    const { live } = this;
    if (!live) return;
    // An actor takes its Class Defaults as it enters the game.
    for (const { id, flags } of this.actors) if (flags) Object.assign(this.targets.get(id) ?? {}, flags);
    const classes = new Classes(this.host.world()), remember = (object: Actor | ActorComponent | Scene): Entered => {
      const { readOnly } = classes.of(object.classId), variables = new Map<string, unknown>(), inPlace: string[] = [];
      for (const [key, value] of object.variables) {
        if (key !== "parentId" && readOnly.has(key)) continue;
        const copied = key.startsWith("$") && typeof value === "object" && value !== null && !(value instanceof EngineObject);
        if (copied) inPlace.push(key);
        variables.set(key, copied ? copyData(value) : value);
      }
      return { variablesRevision: object.variablesRevision, variables, inPlace };
    };
    this.entered = { classes, scene: remember(live.scene), actors: new Map([...live.actors].map((actor) => [actor, {
      ...remember(actor), transformRevision: actor.transformRevision, transform: copyTransform(actor.transform), flags: Object.fromEntries(FLAGS.map((flag) => [flag, actor[flag]])) as unknown as ActorFlags,
      components: actor.components.map((component) => ({ ...remember(component), component, transformRevision: component.transformRevision, transform: copyTransform(component.transform), parentId: component.parentId })),
    }])) };
  }

  /**
   * All of the Scene has begun play: what a Begin Play changed of the state goes back to what it was, and an actor that
   * one spawned goes, as the state holds those of before. What nothing changed is not touched.
   */
  settle(): void {
    const { live, entered } = this;
    if (!live || !entered) return;
    const world = this.host.world();
    world.flushPending();
    const changed: Array<readonly [ActorComponent, string]> = [], placed = new Set<Actor>(), reparented = new Set<Actor>(), touched = new Set<Actor>();
    const putBack = (object: Actor | ActorComponent | Scene, was: Entered): string[] => {
      const { readOnly } = entered.classes.of(object.classId), written: string[] = [];
      const keys = object.variablesRevision === was.variablesRevision ? was.inPlace : new Set([...was.variables.keys(), ...object.variables.keys()]);
      for (const key of keys) {
        const before = was.variables.get(key);
        if ((key !== "parentId" && readOnly.has(key)) || (was.variables.has(key) && sameData(object.variables.get(key), before))) continue;
        object.setVariable(key, key === "parentId" ? before : liveData(before));
        written.push(key);
      }
      return written;
    };
    for (const [actor, was] of entered.actors) {
      if (actor.destroyed) continue;
      const names = putBack(actor, was);
      if (names.length) touched.add(actor);
      if (names.includes("parentId")) { reparented.add(actor); placed.add(actor); }
      if (actor.transformRevision !== was.transformRevision && !sameTransform(actor.transform, was.transform)) {
        actor.transform = was.transform;
        placed.add(actor);
        touched.add(actor);
      }
      Object.assign(actor, was.flags);
      for (const { component, ...then } of was.components) {
        if (component.destroyed) continue;
        for (const name of putBack(component, then)) { changed.push([component, name]); touched.add(actor); }
        if (component.parentId === then.parentId && (component.transformRevision === then.transformRevision || sameTransform(component.transform, then.transform))) continue;
        component.parentId = then.parentId;
        component.transform = then.transform;
        changed.push([component, "transform"]);
        touched.add(actor);
      }
    }
    putBack(live.scene, entered.scene);
    for (const actor of [...live.actors]) if (!entered.actors.has(actor) && !actor.destroyed) this.host.removeActor(actor);
    world.flushPending();
    if (touched.size) this.host.synchronize([...touched], changed, placed, reparented);
  }

  /** The actor is not in the game yet, so the component leaves it without an event. */
  private removeComponent(actor: Actor, id: string): void {
    const component = findComponent(actor, id);
    if (!component) return;
    for (const child of actor.components) if (child.parentId === component.guid) child.parentId = component.parentId;
    actor.components.splice(actor.components.indexOf(component), 1);
    component.destroyed = true;
    component.owner = null;
  }
}
