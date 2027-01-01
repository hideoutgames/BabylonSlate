import { remapSceneStreamingReferences, type SaveGameValue, type SerializedActor, type SerializedScene, type Transform } from "@haptic/core";
import { ActorComponent, Scene, engineScriptApiFor, variableKey, type Actor, type World } from "@haptic/object-model";
import { ActorState, ENGINE_ENTRY, componentId, findComponent, reportName, type ActorStateHost, type SavedActor, type StagedActor, type StagedValues } from "./actor-state";
import { actorDisplayName, composeActorWorldTransforms, composeParentChildTransform, copyTransform, relativeTransform } from "./actor-world-transform";

type Flags = Pick<Actor, "tickEnabled" | "tickInterval" | "tickOnPause" | "generateHitEvents" | "generateOverlapEvents">;
const FLAGS = ["tickEnabled", "tickInterval", "tickOnPause", "generateHitEvents", "generateOverlapEvents"] as const satisfies ReadonlyArray<keyof Flags>;

/** One actor of a kept Scene: what a save would hold of it, and what only a whole Scene keeps. */
interface KeptActor extends SavedActor {
  /** Settings of the actor beside its variables. */
  flags: Flags;
  /** Each component's place on the actor, and the component it is attached to. */
  places: Record<string, { transform: Transform; parent: string | null }>;
  /** Components of its document or Class that were removed. */
  removed: string[];
  /** Where it stood from the Scene Streaming actor, for one whose parent is not of this Scene or that has none. */
  outside?: Transform;
}

/** A streamed Scene as it was when it unloaded, as plain data. */
interface KeptScene {
  /** The Scene Streaming actor that holds this one's, when that is in a kept Scene too. */
  outer: string | null;
  actors: KeptActor[];
  /** Placed actors that were gone, by their ids in the Scene document. */
  destroyed: string[];
  script: Record<string, SaveGameValue>;
  bytes: number;
}

/** A loaded streamed Scene, as the capture and the restore see it. */
export interface StreamedSceneActors {
  actor: Actor;
  scene: Scene;
  sceneGuid: string;
  document: SerializedScene;
  /** From the document's ids to the live ones, actors and components. */
  idMap: ReadonlyMap<string, string>;
  /** The document's id of each placed actor. */
  documentIds: ReadonlyMap<Actor, string>;
  actors: ReadonlySet<Actor>;
}

export interface SceneStreamStatesHost extends Pick<ActorStateHost, "copyTruePose" | "savedValueSchemas"> {
  world(): World;
  classAssetGuid(classId: string): string | undefined;
  /** The components that the Class gives its spawned actors, by id. */
  classComponents(classId: string): ReadonlyArray<{ id: string }>;
  /** An actor that the engine spawned for its own use, such as a particle effect. */
  isEngineSpawned(actor: Actor): boolean;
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
const readOnlyProperties = new Map<string, ReadonlySet<string>>();
/** Properties of an engine class that a script cannot set, so that no state is in them. */
function notKept(world: World, classId: string): ReadonlySet<string> {
  let known = readOnlyProperties.get(classId);
  if (!known) {
    const chain = world.classRegistry.ancestry(classId);
    known = new Set(["parentId", ...chain.flatMap((id) => [...TRANSIENT[id] ?? [], ...(engineScriptApiFor(id)?.variables ?? []).flatMap((entry) => entry.getOnly && entry.propertyKey ? [entry.propertyKey] : [])])]);
    readOnlyProperties.set(classId, known);
  }
  return known;
}

/** Equal plain data: what a document says and what an object holds. */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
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

  /** About how much memory the kept Scenes take. */
  get bytes(): number {
    let bytes = 0;
    for (const scenes of this.kept.values()) for (const scene of scenes.values()) bytes += scene.bytes;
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

  /** Writes the Scene down, before any of it is removed. */
  capture(live: StreamedSceneActors, outer: string | null): void {
    const world = this.host.world(), leftOut: string[] = [];
    const state = this.state(live), toDocument = new Map([...live.idMap].map(([from, to]) => [to, from]));
    const placed = new Map(live.document.actors.map((actor) => [actor.id, actor]));
    const streamWorld = this.worldTransform(live.actor);
    const values = (object: Actor | ActorComponent | Scene, label: string, document?: Record<string, unknown>): Record<string, SaveGameValue> => {
      const out: Record<string, SaveGameValue> = {}, skipped = notKept(world, object.classId);
      const defs = new Map(world.classRegistry.inheritedVariables(object.classId).map((def) => [variableKey(def), def]));
      for (const key of object.variables.keys()) {
        const def = defs.get(key);
        if (!def && (key.startsWith("$") || skipped.has(key))) continue;
        const entry = def ? def.id ?? def.name : `${ENGINE_ENTRY}${key}`;
        let value: SaveGameValue | undefined;
        try { value = state.captureValues(object, [entry])[entry]; } catch { if (def) leftOut.push(`${label}'s ${def.name}`); }
        if (value === undefined) continue;
        if (!def) value = remapSceneStreamingReferences(value, toDocument) as SaveGameValue;
        // What the document says too is read from there again: a Landscape's heights are large.
        if (!def && document && Object.hasOwn(document, key) && sameData(document[key], value)) continue;
        out[entry] = value;
      }
      return out;
    };
    const actors: KeptActor[] = [];
    for (const actor of live.actors) {
      if (actor.destroyed || actor.destroyQueued || actor.world !== world || this.host.isEngineSpawned(actor)) continue;
      const documentId = live.documentIds.get(actor), source = documentId === undefined ? undefined : placed.get(documentId);
      const label = reportName(actor), own = source ? source.components.map((component) => ({ id: component.sourceId ?? component.id, properties: component.properties as Record<string, unknown> | undefined }))
        : this.host.classComponents(actor.classId).map(({ id }) => ({ id, properties: undefined }));
      const components: KeptActor["components"] = {}, places: KeptActor["places"] = {};
      for (const component of actor.components) {
        if (component.destroyed) continue;
        const id = componentId(component), authored = own.find((entry) => entry.id === id);
        // A default actor Class brings its component itself (`<actor>:<Class>`).
        if (!authored && !id.startsWith(`${actor.guid}:`)) { leftOut.push(`${component.classId} of ${label}, which was added in play`); continue; }
        components[id] = values(component, `${label}'s ${component.classId}`, authored?.properties);
        const parent = component.parentId ? actor.components.find((entry) => entry.guid === component.parentId) : undefined;
        places[id] = { transform: copyTransform(component.transform), parent: parent ? componentId(parent) : null };
      }
      const parentGuid = actor.getVariable("parentId"), parent = typeof parentGuid === "string" ? world.findActor(parentGuid) : undefined;
      const inside = parent && (parent === live.actor || live.actors.has(parent));
      const outside = inside ? null : this.worldTransform(actor);
      const assetGuid = this.host.classAssetGuid(actor.classId);
      actors.push({
        id: this.identify(live, actor), classId: actor.classId, ...(assetGuid ? { classAssetGuid: assetGuid } : {}), spawned: !source, destroyed: false,
        transform: state.captureTransform(actor), parent: parent ? this.identify(live, parent) : null,
        variables: values(actor, label, source?.properties), components, places,
        removed: own.flatMap(({ id }) => components[id] ? [] : [id]),
        flags: Object.fromEntries(FLAGS.map((flag) => [flag, actor[flag]])) as unknown as Flags,
        ...(outside && streamWorld ? { outside: relativeTransform(streamWorld, outside, actor.transform) ?? undefined } : {}),
      });
    }
    const present = new Set(actors.map((actor) => actor.id));
    const scene: KeptScene = { outer, actors, destroyed: live.document.actors.flatMap(({ id }) => present.has(`placed:${id}`) ? [] : [id]), script: values(live.scene, "The Scene Script"), bytes: 0 };
    scene.bytes = JSON.stringify(scene).length;
    const scenes = this.kept.get(live.actor.guid) ?? new Map<string, KeptScene>();
    this.kept.set(live.actor.guid, scenes.set(live.sceneGuid, scene));
    this.report(live, leftOut);
  }

  /** What is kept of this Scene for this Scene Streaming actor, ready to restore one load with; null when nothing is. */
  restore(actorGuid: string, sceneGuid: string): SceneRestore | null {
    const kept = this.kept.get(actorGuid)?.get(sceneGuid);
    return kept ? new SceneRestore(this, this.host, structuredClone(kept)) : null;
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

  private identify(live: StreamedSceneActors, actor: Actor): string {
    if (actor === live.actor) return STREAM;
    if (!live.actors.has(actor)) return `world:${actor.guid}`;
    const placed = live.documentIds.get(actor);
    return placed === undefined ? `spawned:${actor.guid}` : `placed:${placed}`;
  }

  /** One warning a Scene Streaming actor and Scene, for as long as the game runs. */
  private report(live: StreamedSceneActors, leftOut: readonly string[]): void {
    const key = `${live.actor.guid}\0${live.sceneGuid}`;
    if (!leftOut.length || this.reported.has(key)) return;
    this.reported.add(key);
    this.host.reportWarning("scene_streaming.state_left_out", `Persistent State of ${live.document.name} (${actorDisplayName(live.actor)}) does not keep: ${[...new Set(leftOut)].join("; ")}.`);
  }
}

/** One load of a kept Scene: its state goes in before the actors begin play, and once more after it. */
export class SceneRestore {
  private readonly states: SceneStreamStates;
  private readonly host: SceneStreamStatesHost;
  private readonly kept: KeptScene;
  private live: StreamedSceneActors | null = null;
  private targets = new Map<string, Actor>();
  private readonly plans = new Map<string, StagedActor>();
  private script: StagedValues = { values: [], defaults: [] };

  constructor(states: SceneStreamStates, host: SceneStreamStatesHost, kept: KeptScene) {
    this.states = states;
    this.host = host;
    this.kept = kept;
  }

  /** The Classes of its spawned actors, which have to be loaded first. */
  classAssets(): string[] {
    return [...new Set(this.kept.actors.flatMap((actor) => actor.spawned && actor.classAssetGuid ? [actor.classAssetGuid] : []))];
  }

  /** The placed actors that were there. */
  placed(actors: readonly SerializedActor[]): SerializedActor[] {
    const destroyed = new Set(this.kept.destroyed);
    return actors.filter((actor) => !destroyed.has(actor.id));
  }

  /** The actors that scripts had spawned, to be made beside the placed ones of the Scene `name`. `failed` are the Class assets that did not load. */
  createSpawned(name: string, failed: ReadonlySet<string>): Actor[] {
    const lost = new Set<string>();
    const actors = this.kept.actors.flatMap((kept) => {
      if (!kept.spawned) return [];
      const actor = kept.classAssetGuid && failed.has(kept.classAssetGuid) ? null : this.host.createSpawned(kept.classId, kept.id.slice("spawned:".length));
      if (!actor) lost.add(kept.classId);
      return actor ? [actor] : [];
    });
    for (const classId of lost) this.host.reportWarning("scene_streaming.actor_not_restored", `Persistent State of ${name} cannot make an actor of Class ${classId} again: its Class could not load.`);
    return actors;
  }

  /** Gives every actor its state while none is in the game yet, so that they enter it as they left it. */
  write(live: StreamedSceneActors): void {
    this.live = live;
    const targets = this.targets = new SceneTargets(this.host.world()), state = this.states.state(live);
    targets.set(STREAM, live.actor);
    for (const actor of live.actors) {
      const id = live.documentIds.get(actor);
      targets.set(id === undefined ? `spawned:${actor.guid}` : `placed:${id}`, actor);
    }
    const streamWorld = this.states.worldTransform(live.actor), rows = new Map(this.kept.actors.map((saved) => [saved.id, saved])), problems: string[] = [];
    const stage = (classId: string, label: string, values: Record<string, SaveGameValue>) => {
      for (const [entry, value] of Object.entries(values)) if (entry.startsWith(ENGINE_ENTRY)) values[entry] = remapSceneStreamingReferences(value, live.idMap) as SaveGameValue;
      return state.stageValues(classId, label, values, Object.keys(values), problems);
    };
    for (const saved of this.kept.actors) {
      const actor = targets.get(saved.id);
      if (!actor) continue;
      for (const id of saved.removed) this.removeComponent(actor, id);
      const plan: StagedActor = { ...stage(actor.classId, actor.classId, saved.variables), components: [] };
      for (const [id, values] of Object.entries(saved.components)) {
        const component = findComponent(actor, id);
        if (component) plan.components.push([id, stage(component.classId, `${component.classId} (${id})`, values)]);
        else delete saved.components[id];
      }
      if (saved.outside && (!saved.parent || !targets.has(saved.parent))) {
        saved.transform = streamWorld ? composeParentChildTransform(streamWorld, saved.outside) : saved.outside;
        saved.parent = null;
      }
      state.releaseGone(saved, plan, targets, rows, problems);
      this.plans.set(saved.id, plan);
      state.write(saved, plan, actor, targets, [], new Set());
      this.writeParts(saved, actor);
    }
    this.script = stage(live.scene.classId, "The Scene Script", this.kept.script);
  }

  /**
   * All of the Scene has begun play: every actor gets its state back, which a Begin Play may have changed, and an actor
   * that one spawned goes, as the state holds those of before.
   */
  settle(): void {
    const live = this.live;
    if (!live) return;
    const world = this.host.world(), state = this.states.state(live);
    world.flushPending();
    const changed: Array<readonly [ActorComponent, string]> = [], placed = new Set<Actor>(), reparented = new Set<Actor>(), actors: Actor[] = [];
    for (const saved of this.kept.actors) {
      const actor = this.targets.get(saved.id), plan = this.plans.get(saved.id);
      if (!actor || !plan || actor.destroyed) continue;
      actors.push(actor);
      if (state.writeAgain(saved, plan, actor, this.targets, changed, reparented)) placed.add(actor);
      for (const component of this.writeParts(saved, actor)) changed.push([component, "transform"]);
    }
    this.writeScript();
    const ours = new Set(this.targets.values());
    for (const actor of [...live.actors]) if (!ours.has(actor) && !actor.destroyed) this.host.removeActor(actor);
    world.flushPending();
    this.host.synchronize(actors, changed, placed, reparented);
  }

  /** The Scene Script takes its Class defaults as it is created, so its state goes in right after that. */
  writeScript(): void {
    const { live, targets } = this, state = live && this.states.state(live);
    if (state) state.writeValues(live.scene, this.script, targets);
  }

  /** Writes what is not a variable. Returns the components that it put somewhere else. */
  private writeParts(saved: KeptActor, actor: Actor): ActorComponent[] {
    Object.assign(actor, saved.flags);
    const moved: ActorComponent[] = [];
    for (const [id, place] of Object.entries(saved.places)) {
      const component = findComponent(actor, id);
      if (!component) continue;
      const parent = place.parent === null ? null : findComponent(actor, place.parent)?.guid ?? null;
      if (component.parentId === parent && sameData(component.transform, place.transform)) continue;
      component.parentId = parent;
      component.transform = structuredClone(place.transform);
      moved.push(component);
    }
    return moved;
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
