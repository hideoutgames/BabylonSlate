import { collision2DGeometryOutline, type Collision2DGeometry } from "@haptic/assets";
import {
  composeAffineTransform,
  invertAffineTransform,
  multiplyAffineTransforms,
  parseLandscapeProperties,
  PRIMITIVE_MESH_DIMENSIONS,
  type AffineTransform,
  type CollisionTriangleMesh,
  type SerializedScene,
  type Transform,
} from "@haptic/core";
import type { Actor, ActorComponent, World, WorldChangeObserver } from "@haptic/object-model";
import {
  bakeColliderLocal,
  colliderAffectsNavigation,
  meshAffectsNavigation,
  navActorStaysPut,
  parseColliderProperties,
  quatToPlanarAngle,
} from "@haptic/physics";
import { NAV_2D_WALL_HEIGHT, parseNavMeshBlockerProperties, type NavigationBackend, type NavObstacleKind, type NavPoint } from "@haptic/navigation";
import {
  blockerSolid,
  coarseTriangles,
  colliderLocalSolid,
  DYNAMIC_NAVMESH,
  DynamicNavMesh,
  largestScale,
  mirrors,
  MODEL_CHUNK,
  NavHeightSource,
  NavMeshSource,
  NavTriangleIndex,
  NavTriangleSource,
  NavVolumeSource,
  recastMeshesFromCollider2d,
  recastWalkableQuadFromXy,
  recastWallsFromXyChains,
  sameValues,
  solidBlockerMesh,
  xyBoundsFromActors,
  type NavColliderShape,
  type NavTileSource,
  type NavTriangles,
} from "@haptic/navigation/dynamic";
import { STEP_EPSILON } from "./ground-walks";
import { actorChainWorldTransform, actorParentGuid } from "./actor-world-transform";
import { meshKindOf } from "./component-assets";
import { componentActorTransform } from "./component-actor-transform";
import { meshAssetGuid } from "./physics-mesh-colliders";
import { componentOwners } from "./world-component-index";

export { GroundWalks } from "./ground-walks";

export interface NavigationGroundHost {
  world(): World;
  /** The actor is not streamed, or its streamed Scene is there. */
  ready(actor: Actor): boolean;
  /** The streamed Scene instance an actor belongs to; null for the main Scene. */
  streamOf(actor: Actor): object | null;
  /** Game time that has passed, this tick's included. */
  gameTimeSeconds(): number;
  /** A Session Report warning for the Scene, said once. */
  warn(code: GroundFailure, message: string): void;
  /** Whether `actor`'s blocker sits on a Nav Agent, which it would drive away; says so once. */
  carriedByAgent(actor: Actor): boolean;
  /** What a Tilemap or Sprite Collision Collider blocks, in the component's own frame. */
  solidShapes2D(actor: Actor, component: ActorComponent): Collision2DGeometry[];
}

/** Why a part of a Dynamic NavMesh has no ground; each is a Session Report warning code. */
export type GroundFailure = "nav.too_many_tiles" | "nav.tile_too_detailed" | "nav.tile_failed" | "nav.model_unavailable" | "nav.obstacle_size";

const GROUND_FAILURES: Record<"tiles" | "polygons" | "failed", { code: GroundFailure; message: (near: string, reason: string) => string }> = {
  tiles: {
    code: "nav.too_many_tiles",
    message: () => "The Dynamic NavMesh is larger than it can be, so only the ground around the agents and nearest to the player is there. Turn on its Bounds, or use a larger Cell Size.",
  },
  polygons: {
    code: "nav.tile_too_detailed",
    message: (near) => `The Dynamic NavMesh has too much detail near ${near}, so agents have no ground there. Use a larger Cell Size or Min Region Area.`,
  },
  failed: {
    code: "nav.tile_failed",
    message: (near, reason) => `The Dynamic NavMesh could not be built near ${near}, so agents have no ground there. ${reason}`,
  },
};

/** What an actor can have that agents walk on or around. */
const GROUND_CLASSES = ["ColliderComponent", "MeshComponent", "LandscapeComponent", "TilemapComponent", "NavMeshBlockerComponent"] as const;
const isGroundClass = (classId: string): boolean => (GROUND_CLASSES as readonly string[]).includes(classId);
/** Components that decide whether an actor moves, and so whether what it has counts. */
const isMotionClass = (classId: string): boolean => classId === "RigidBodyComponent" || classId === "MovementComponent" || classId === "NavAgentComponent";

/** An actor as the rules about Affects Navigation read one (`navigation-colliders.ts` in `@haptic/physics`). */
type NavActorView = Parameters<typeof navActorStaysPut>[0] & { id: string };

/** A Model as the actors of one scale use it. */
interface GroundCopy {
  /** Null while it is made, or when the Model has no triangles. */
  index: NavTriangleIndex | null;
  readonly users: Set<Actor>;
  readonly use: ModelUse;
}

/** A Model whose triangles are, or will be, ground. */
interface GroundModel {
  /** The page has not answered yet. */
  asked: boolean;
  /** The page has none it can read. */
  none: boolean;
  /** What the page sent, until every copy is made of it. */
  mesh: NavTriangles | null;
  /** All its triangles, where a copy saves too few. */
  full: NavTriangleIndex | null;
  /** By the step of scale they serve (`ModelUse.scale`). */
  readonly copies: Map<string, GroundCopy>;
}

/** Which copy of which Model an actor uses. */
interface ModelUse {
  readonly assetGuid: string;
  readonly scale: string;
  /** How far the copy may lie from the Model along each of its axes. */
  readonly reach: readonly [number, number, number];
}

/**
 * The triangles of the Models that are ground. The page has them: it is asked once for each and gives its copy away. Of a
 * dense Model the worker keeps only a coarser copy that lies within one cell of it (`coarseTriangles`), made once for all
 * actors of a scale, a few steps a tick; with the last actor that shows a Model everything of it goes.
 */
export class GroundModels {
  private readonly models = new Map<string, GroundModel>();
  private readonly making: Array<{ model: GroundModel; copy: GroundCopy; steps: Generator<void, NavTriangleIndex, unknown> | null }> = [];
  /** `making` got new ones since it was put in order. */
  private unordered = false;
  private asked = 0;
  /** A Scene loads: what comes is kept although no actor uses it yet. */
  private loading = false;
  private settled: (() => void)[] = [];
  private readonly request: (assetGuid: string) => void;
  private readonly unavailable: (assetGuid: string) => void;
  /** Hears whose ground is known now. */
  arrived: (users: ReadonlySet<Actor>) => void = () => {};

  constructor(request: (assetGuid: string) => void, unavailable: (assetGuid: string) => void) {
    this.request = request;
    this.unavailable = unavailable;
  }

  /** Models still on their way: nobody knows yet where they lie. */
  get waiting(): boolean { return this.asked > 0 || this.working; }
  /** `step` has something to do. */
  get working(): boolean { return this.making.length > 0; }
  /** Bytes of triangles kept. */
  get bytes(): number {
    let bytes = 0;
    for (const { mesh, full, copies } of this.models.values()) {
      if (mesh) bytes += mesh.positions.byteLength + mesh.indices.byteLength;
      if (full) bytes += full.bytes;
      for (const { index } of copies.values()) if (index && index !== full) bytes += index.bytes;
    }
    return bytes;
  }

  /** Asks for the Models a Scene's ground needs before any of its actors exist, and resolves once all have come. */
  async load(scene: SerializedScene): Promise<void> {
    this.loading = true;
    for (const actor of scene.actors) for (const { classId, properties } of actor.components) {
      const guid = typeof properties.assetGuid === "string" ? properties.assetGuid.trim() : "";
      if (classId !== "MeshComponent" || !guid || properties.affectsNavigation === "never") continue;
      const model = this.modelOf(guid);
      if (!model.asked && !model.none && !model.mesh && !model.full) this.ask(guid, model);
    }
    if (this.asked > 0) await new Promise<void>((resolve) => { this.settled.push(resolve); });
  }

  private modelOf(assetGuid: string): GroundModel {
    let model = this.models.get(assetGuid);
    if (!model) this.models.set(assetGuid, model = { asked: false, none: false, mesh: null, full: null, copies: new Map() });
    return model;
  }

  private ask(assetGuid: string, model: GroundModel): void {
    model.asked = true;
    this.asked++;
    this.request(assetGuid);
  }

  /**
   * The Model's triangles for `user`, null while they are on their way or when it has none. `own` has them for a mesh
   * that is no Model's, for which the page need not be asked.
   */
  use(use: ModelUse, user: Actor, own?: () => NavTriangles): NavTriangleIndex | null {
    const { assetGuid, scale } = use, model = this.modelOf(assetGuid);
    let copy = model.copies.get(scale);
    if (!copy) {
      model.copies.set(scale, copy = { index: null, users: new Set(), use });
      if (own && !model.mesh && !model.full) model.mesh = own();
      if (model.mesh || model.full) this.make(model, copy);
      // Only copies were kept, and this actor needs a finer one.
      else if (!model.asked && !model.none) this.ask(assetGuid, model);
    }
    copy.users.add(user);
    return copy.index;
  }

  release({ assetGuid, scale }: ModelUse, user: Actor): void {
    const model = this.models.get(assetGuid), copy = model?.copies.get(scale);
    if (!model || !copy?.users.delete(user) || copy.users.size > 0) return;
    model.copies.delete(scale);
    this.tidy(assetGuid, model);
  }

  /** Lets go of what no actor uses; an answer on its way is waited for, and then let go of. */
  private tidy(assetGuid: string, model: GroundModel): void {
    if (this.loading || model.asked) return;
    if (model.copies.size === 0) {
      this.models.delete(assetGuid);
      return;
    }
    if (this.making.some((job) => job.model === model)) return;
    model.mesh = null;
    if (![...model.copies.values()].some(({ index }) => index === model.full)) model.full = null;
  }

  /** The Scene's actors are counted: lets go of Models that were loaded for it and that none of them uses. */
  releaseUnused(): void {
    this.loading = false;
    for (const [assetGuid, model] of [...this.models]) this.tidy(assetGuid, model);
  }

  /** The page's answer; null when the Model has no triangles it can read. */
  receive(assetGuid: string, mesh: CollisionTriangleMesh | null): void {
    const model = this.models.get(assetGuid);
    if (!model?.asked) return;
    model.asked = false;
    this.asked--;
    if (mesh) {
      model.mesh = { positions: mesh.positions, indices: mesh.indices, normals: null };
      for (const copy of model.copies.values()) this.make(model, copy);
    } else {
      model.none = true;
      this.unavailable(assetGuid);
      for (const { users } of model.copies.values()) this.arrived(users);
    }
    this.tidy(assetGuid, model);
    if (this.asked === 0) for (const resolve of this.settled.splice(0)) resolve();
  }

  private make(model: GroundModel, copy: GroundCopy): void {
    this.making.push({ model, copy, steps: null });
    this.unordered = true;
  }

  /**
   * Goes through up to `items` vertices and triangles for the copies that are to be made: of the Model whose actors are
   * nearest (`distance`) first, and of the next ones as long as there is some left.
   */
  step(items: number, distance?: (users: ReadonlySet<Actor>) => number): void {
    if (distance && this.unordered && this.making.length > 1) {
      // Once for all that came together: nobody gets far while they are made. One that is begun stays first.
      const away = new Map(this.making.map((job) => [job, job.steps ? -1 : distance(job.copy.users)]));
      this.making.sort((a, b) => away.get(a)! - away.get(b)!);
    }
    this.unordered = false;
    for (let left = items; left > 0 && this.making.length > 0;) {
      const job = this.making[0]!, { model, copy } = job, { assetGuid, scale, reach } = copy.use;
      if (model.copies.get(scale) === copy) {
        // A small Model is done in one step, and costs what it has: each triangle is looked at some ten times in all.
        left -= Math.min(MODEL_CHUNK, (model.mesh ?? model.full)!.indices.length * 3);
        const step = (job.steps ??= groundIndex(model, reach)).next();
        if (!step.done) continue;
        copy.index = step.value;
      }
      this.making.shift();
      this.tidy(assetGuid, model);
      if (copy.index) this.arrived(copy.users);
    }
  }
}

/** The index actors of one scale use: of a coarser copy where that saves enough, else of all triangles. */
function* groundIndex(model: GroundModel, reach: ModelUse["reach"]): Generator<void, NavTriangleIndex, unknown> {
  const from = (model.mesh ?? model.full)!;
  if (from.indices.length > DYNAMIC_NAVMESH.coarseTriangles * 3) {
    const coarse = yield* coarseTriangles(from, reach);
    if (coarse) return yield* NavTriangleIndex.make(coarse);
  }
  return model.full ??= yield* NavTriangleIndex.make(from);
}

/** An actor whose changes matter to the ground: it is some, or carries actors that are. */
interface WatchedActor {
  readonly actor: Actor;
  sources: readonly NavTileSource[];
  models: readonly ModelUse[];
  /** The actors above it, which carry it along. */
  ancestors: readonly Actor[];
  /** Watched actors below it. */
  carries: number;
  /** The tick it last moved or changed in. */
  changed: number;
  /** It changed and has not rested since. */
  restless: boolean;
  /** When that began, or when it was last looked at since. */
  since: number;
  /** It was spawned and has not moved since, nor been counted. */
  fresh: boolean;
  /** Where it was when it was counted (Recast's space). */
  at: readonly [number, number, number];
  /** It moves, or what carries it does, so it was taken out of the ground. */
  out: boolean;
}

/** The walls of a Tilemap or Sprite as they were counted last, so that an edit costs what it touched and not the whole map. */
interface WallCache {
  readonly place: AffineTransform;
  /** The pieces of each shape, by the square they lie in. */
  readonly shapes: Map<Collision2DGeometry, ReadonlyMap<string, readonly WallPiece[]>>;
  readonly squares: Map<string, { readonly shapes: Set<Collision2DGeometry>; source: NavTriangleSource | null }>;
}

/** The floor of a 2D Scene, and how many of the streamed actors it was made around are left. */
interface StreamFloor { source: NavTileSource; left: number }

const NO_SOURCES: readonly NavTileSource[] = [];
const NO_MODELS: readonly ModelUse[] = [];
const NOWHERE = [0, 0, 0] as const;
const NO_ANCESTORS: readonly Actor[] = [];

/**
 * The ground of a Scene whose NavMesh is Dynamic: which actors count, by the rules the editor's bake has, and the
 * triangles they give the tiles. Only a Scene with such a NavMesh loads this file, with the code that builds tiles.
 *
 * It follows the World as it changes. An actor that goes changes the ground at once, one that comes once it has stood
 * still for a moment (`arriveSteps`). One that moves, or whose settings a script writes, counts anew once it has rested
 * (`restSteps`), since each step would build its tiles again; one that goes on moving is taken out once and is no ground
 * until it rests. A change costs by what changed, and however much comes at once, `actorsPerStep` are looked at in a step.
 */
export class NavigationGround {
  readonly mesh: DynamicNavMesh;
  private readonly host: NavigationGroundHost;
  private readonly models: GroundModels;
  private readonly watched = new Map<Actor, WatchedActor>();
  /** Actors to count: they came or rested, or their Model came. */
  private readonly arrivals = new Set<Actor>();
  /** Actors on the move, which may have to be taken out. They bring nothing, so nobody waits for them. */
  private readonly leavers = new Set<Actor>();
  /** Spawned actors that have not stood still long enough yet. */
  private settling = 0;
  private readonly restless: WatchedActor[] = [];
  /** Actors that may be looked at in this tick; what is under a whole one is kept for the next. */
  private looks = 0;
  /** The first game time at which something restless may have rested. */
  private nextRest = Infinity;
  private readonly floors = new Map<Actor, StreamFloor>();
  private readonly obstacles = new Map<string, NavVolumeSource>();
  private nextObstacle = 1;
  /** Numbers the shapes of Colliders with many triangles: one that a script writes is another. */
  private readonly shapes = new WeakMap<object, number>();
  private nextShape = 1;
  private readonly walls = new WeakMap<ActorComponent, WallCache>();
  private readonly stopObserving: () => void;

  constructor(backend: NavigationBackend, properties: Record<string, unknown>, models: GroundModels, host: NavigationGroundHost) {
    this.host = host;
    this.models = models;
    this.mesh = new DynamicNavMesh(backend, properties, (fault, place, reason) => {
      const { code, message } = GROUND_FAILURES[fault];
      // On either plane the second number is the one that is not up.
      host.warn(code, message(place ? `${this.flat ? "X, Y" : "X, Z"} ${Math.round(place.x)}, ${Math.round(place.z)}` : "", reason ?? ""));
    });
    models.arrived = (users) => { for (const actor of users) this.arrivals.add(actor); };
    // Each of these runs while a change is being made, for every actor of the World: one look, and nothing made.
    const observer: WorldChangeObserver = {
      onActorSpawned: (actor) => {
        if (!this.mayCount(actor) || !this.host.ready(actor)) return;
        const watch = this.watch(actor);
        if (!watch.fresh) this.settling++;
        watch.fresh = true;
        this.note(watch);
      },
      onActorDestroyed: (actor) => { this.forget(actor); },
      onActorParentChanged: (actor) => { this.touch(actor); },
      onActorTransformChanged: (actor) => {
        const watch = this.watched.get(actor);
        if (watch) this.note(watch);
      },
      onActorComponentChanged: (actor, component) => {
        if (isGroundClass(component.classId) || isMotionClass(component.classId)) this.touch(actor);
        // A component may sit under another one that moves.
        else if (this.watched.has(actor)) this.touch(actor);
      },
    };
    this.stopObserving = host.world().addChangeObserver(observer);
  }

  /** Game time in steps (`DYNAMIC_NAVMESH.stepsPerSecond`). */
  private get now(): number { return this.host.gameTimeSeconds() * DYNAMIC_NAVMESH.stepsPerSecond; }

  private get flat(): boolean { return this.mesh.settings.plane === "xy"; }

  /** Some of the level is not counted in yet, so that ground may still appear anywhere. */
  get gathering(): boolean { return this.arrivals.size > 0 || this.settling > 0 || this.models.waiting; }
  /** Actors wait for the triangles of a Model. */
  get expectsModels(): boolean { return this.models.waiting; }

  /** Nothing waits, and a tick has nothing to look at. */
  get idle(): boolean { return this.restless.length === 0 && this.arrivals.size === 0 && this.leavers.size === 0 && !this.models.working && this.mesh.settled; }

  /** Counts in every actor of the Scene that is ground, before its first tick. */
  *collect(): Generator<void, void, unknown> {
    const world = this.host.world();
    this.forgetArrivals();
    for (const actor of this.owners()) {
      this.refresh(actor);
      yield;
    }
    // What came from the page is made ready, and the actors that waited for it are counted.
    for (; this.models.working; this.models.step(MODEL_CHUNK)) yield;
    for (const actor of this.arrivals) {
      this.refresh(actor);
      yield;
    }
    this.arrivals.clear();
    this.models.releaseUnused();
    if (this.flat) this.addFloor(world.getActors().filter((actor) => !actor.sceneLayerId && !this.host.streamOf(actor)), null);
  }

  /** Every actor with something that can be ground, once, in world order within each kind. */
  private owners(): Set<Actor> {
    const owners = new Set<Actor>();
    for (const classId of GROUND_CLASSES) for (const actor of componentOwners(this.host.world(), classId)) owners.add(actor);
    return owners;
  }

  /** A streamed Scene is ready: its actors, which waited with it, are counted in over the next ticks. */
  streamReady(): void {
    const instances = new Set<object>();
    for (const actor of this.owners()) {
      const instance = this.host.streamOf(actor);
      if (!instance || this.watched.has(actor) || !this.host.ready(actor) || !this.mayCount(actor)) continue;
      this.arrivals.add(actor);
      if (!this.floors.has(actor)) instances.add(instance);
    }
    if (this.flat) for (const instance of instances) this.addFloor(this.host.world().getActors().filter((actor) => this.host.streamOf(actor) === instance), instance);
  }

  /** The actors there are at the start are all counted, whatever brought them. */
  private forgetArrivals(): void {
    this.arrivals.clear();
    this.leavers.clear();
    for (const watch of this.restless) watch.restless = watch.fresh = false;
    this.restless.length = this.settling = 0;
    this.nextRest = Infinity;
  }

  /** What changed is where it will stay (a save was loaded): it counts without resting first. */
  settle(): void {
    for (const watch of this.restless) watch.changed = -Infinity;
    if (this.restless.length > 0) this.nextRest = this.now;
  }

  /** How far the nearest of some actors is from an agent or the player, squared: of the first few, which is near enough. */
  private readonly distanceOf = (users: ReadonlySet<Actor>): number => {
    const { near, playerX, playerZ } = this.mesh.demand;
    let least = Infinity, looked = 0;
    for (const actor of users) {
      if (looked++ === 16) break;
      const [x, y, height] = this.placeOf(actor), z = this.flat ? -y : height;
      least = Math.min(least, (x - playerX) ** 2 + (z - playerZ) ** 2);
      for (let place = 0; place < near.length; place += 2) least = Math.min(least, (x - near[place]!) ** 2 + (z - near[place + 1]!) ** 2);
    }
    return least;
  };

  /** Follows what changed since the last tick, as far as `steps` of game time allow. */
  update(steps: number): void {
    if (this.models.working) this.models.step(Math.ceil(DYNAMIC_NAVMESH.modelItemsPerStep * steps), this.distanceOf);
    // A frame that is no whole number of steps leaves the rest of an actor to the next one.
    const looks = (this.looks % 1) + DYNAMIC_NAVMESH.actorsPerStep * steps;
    this.looks = looks;
    let looked = 0;
    for (const list of [this.arrivals, this.leavers]) for (const actor of list) {
      if (looked + 1 > looks + STEP_EPSILON) break;
      looked++;
      list.delete(actor);
      if (list === this.arrivals) this.refresh(actor);
      else this.takeOut(actor);
    }
    const now = this.now;
    if (now + STEP_EPSILON < this.nextRest) return;
    let kept = 0;
    this.nextRest = Infinity;
    for (const watch of this.restless) {
      const { actor } = watch, rests = watch.changed + (watch.fresh ? DYNAMIC_NAVMESH.arriveSteps : DYNAMIC_NAVMESH.restSteps);
      if (rests > now + STEP_EPSILON) {
        this.restless[kept++] = watch;
        this.nextRest = Math.min(this.nextRest, rests);
        if (watch.out || watch.fresh || now - watch.since < DYNAMIC_NAVMESH.restSteps - STEP_EPSILON) continue;
        // It has been on the move for as long as it would have had to rest.
        watch.since = now;
        this.queue(actor, true);
        continue;
      }
      watch.restless = false;
      this.arrived(watch);
      if (!actor.destroyed) this.queue(actor, false);
    }
    this.restless.length = kept;
  }

  /** A spawned actor has moved on, stood still or is gone. */
  private arrived(watch: WatchedActor): void {
    if (watch.fresh) this.settling--;
    watch.fresh = false;
  }

  /** Has `actor` and what it carries looked at: counted where they are now, or taken out of the ground. */
  private queue(actor: Actor, leaving: boolean, seen = new Set<Actor>()): void {
    if (seen.has(actor)) return;
    seen.add(actor);
    const watch = this.watched.get(actor);
    if (leaving) {
      if (watch && watch.sources.length > 0) this.leavers.add(actor);
    } else {
      if (watch) watch.out = false;
      this.leavers.delete(actor);
      if (watch || this.mayCount(actor)) this.arrivals.add(actor);
    }
    if (!watch || watch.carries === 0) return;
    for (const child of this.host.world().getChildren(actor.guid) ?? []) this.queue(child, leaving, seen);
  }

  /** The actor changed in a way that may matter: it is looked at once it rests. */
  touch(actor: Actor): void {
    let watch = this.watched.get(actor);
    if (!watch) {
      if (!this.mayCount(actor)) return;
      watch = this.watch(actor);
    }
    this.note(watch);
  }

  private watch(actor: Actor): WatchedActor {
    let watch = this.watched.get(actor);
    if (!watch) this.watched.set(actor, watch = { actor, sources: NO_SOURCES, models: NO_MODELS, ancestors: NO_ANCESTORS, carries: 0, changed: 0, restless: false, since: 0, fresh: false, at: NOWHERE, out: false });
    return watch;
  }

  private note(watch: WatchedActor): void {
    const now = this.now;
    // What moves on after it was spawned has to rest like all others.
    if (watch.fresh && watch.restless && watch.changed !== now) this.arrived(watch);
    watch.changed = now;
    if (!watch.restless) {
      watch.restless = true;
      watch.since = now;
      this.restless.push(watch);
    }
    const rests = now + (watch.fresh ? DYNAMIC_NAVMESH.arriveSteps : DYNAMIC_NAVMESH.restSteps);
    if (rests < this.nextRest) this.nextRest = rests;
  }

  /**
   * Whether an actor can be ground at all, asked of every actor that spawns: most have nothing that is, or move by
   * themselves. Makes nothing; `sourcesOf` decides.
   */
  private mayCount(actor: Actor): boolean {
    if (actor.destroyed || actor.sceneLayerId) return false;
    let found = false, always = false, moves = false;
    for (let index = 0; index < actor.components.length; index++) {
      const component = actor.components[index]!, { classId } = component;
      if (component.destroyed) continue;
      if (isGroundClass(classId)) {
        found = true;
        always ||= classId === "NavMeshBlockerComponent" || component.getVariable("affectsNavigation") === "always";
      } else if (classId === "RigidBodyComponent") moves ||= component.getVariable("motionType") !== "static";
      else if (classId === "MovementComponent" || classId === "NavAgentComponent") moves = true;
    }
    return found && (always || !moves);
  }

  private forget(actor: Actor): void {
    const watch = this.watched.get(actor);
    if (watch) {
      this.watched.delete(actor);
      this.arrivals.delete(actor);
      this.leavers.delete(actor);
      this.arrived(watch);
      for (const source of watch.sources) this.mesh.remove(source);
      for (const use of watch.models) this.models.release(use, actor);
      for (const ancestor of watch.ancestors) this.uncarry(ancestor);
    }
    const floor = this.floors.get(actor);
    if (!floor) return;
    this.floors.delete(actor);
    if (--floor.left === 0) this.mesh.remove(floor.source);
  }

  private uncarry(ancestor: Actor): void {
    const watch = this.watched.get(ancestor);
    if (!watch) return;
    watch.carries--;
    if (watch.carries === 0 && watch.sources.length === 0 && !watch.restless) this.watched.delete(ancestor);
  }

  /**
   * Counts `actor` in as it is now, in place of how it was counted before. What is the same stays, and only the tiles
   * the rest reached or reaches into are built again.
   */
  refresh(actor: Actor): void {
    if (actor.destroyed || !this.host.ready(actor)) return;
    const before = this.watched.get(actor);
    // While it moves there is no place to count it at: it rests first.
    if (before?.out) return;
    const models: ModelUse[] = [], after = this.sourcesOf(actor, models);
    if (!before && after.length === 0 && models.length === 0) return;
    const watch = before ?? this.watch(actor);
    watch.sources = this.replace(watch.sources, after);
    for (const use of watch.models) if (!models.some(({ assetGuid, scale }) => assetGuid === use.assetGuid && scale === use.scale)) this.models.release(use, actor);
    watch.models = models.length > 0 ? models : NO_MODELS;
    watch.at = this.placeOf(actor);
    const ancestors = after.length > 0 || models.length > 0 ? this.ancestorsOf(actor) : NO_ANCESTORS;
    for (const ancestor of ancestors) this.watch(ancestor).carries++;
    for (const ancestor of watch.ancestors) this.uncarry(ancestor);
    watch.ancestors = ancestors;
    if (after.length === 0 && models.length === 0 && watch.carries === 0 && !watch.restless) this.watched.delete(actor);
  }

  /** Something that keeps moving is no ground, once it has left its place by more than a cell; what turns or sways stays. */
  private takeOut(actor: Actor): void {
    const watch = this.watched.get(actor);
    if (!watch || watch.sources.length === 0) return;
    const [x, y, z] = this.placeOf(actor), [fromX, fromY, fromZ] = watch.at;
    if (Math.hypot(x - fromX, y - fromY, z - fromZ) <= this.mesh.config.cs) return;
    for (const source of watch.sources) this.mesh.remove(source);
    watch.sources = NO_SOURCES;
    watch.out = true;
  }

  private placeOf(actor: Actor): readonly [number, number, number] {
    const m = this.placement(actor, null);
    return [m[9]!, m[10]!, m[11]!];
  }

  /** Takes `after` for `before`: a source that gives the same as one before is that one still. */
  private replace(before: readonly NavTileSource[], after: readonly NavTileSource[]): readonly NavTileSource[] {
    if (before.length === 0) {
      for (const source of after) this.mesh.add(source);
      return after;
    }
    const kept = new Set(before), stays = new Set(after);
    const placeOf = ({ minX, minY, minZ, maxX, maxY, maxZ }: NavTileSource) => `${minX},${minY},${minZ},${maxX},${maxY},${maxZ}`;
    const left = new Map<string, NavTileSource[]>();
    for (const source of before) {
      if (stays.has(source)) continue;
      const place = placeOf(source), list = left.get(place);
      if (list) list.push(source);
      else left.set(place, [source]);
    }
    const now = after.map((source) => {
      if (kept.has(source)) return source;
      const list = left.get(placeOf(source)), index = list ? list.findIndex((old) => old.same(source)) : -1;
      return index < 0 ? source : list!.splice(index, 1)[0]!;
    });
    for (const list of left.values()) for (const source of list) this.mesh.remove(source);
    for (const source of now) if (!kept.has(source)) this.mesh.add(source);
    return now;
  }

  private ancestorsOf(actor: Actor): Actor[] {
    const world = this.host.world(), ancestors: Actor[] = [];
    for (let guid = actorParentGuid(actor); guid;) {
      const parent = world.findActor(guid);
      if (!parent || parent === actor || ancestors.includes(parent)) break;
      ancestors.push(parent);
      guid = actorParentGuid(parent);
    }
    return ancestors;
  }

  private sourcesOf(actor: Actor, models: ModelUse[]): NavTileSource[] {
    if (actor.destroyed || actor.sceneLayerId) return [];
    const { flat } = this, sources: NavTileSource[] = [];
    let view: NavActorView | undefined, above: Map<string, NavActorView> | undefined;
    for (const component of actor.components) {
      const { classId } = component;
      if (component.destroyed || !isGroundClass(classId)) continue;
      if (classId === "NavMeshBlockerComponent") {
        const source = this.blocker(actor, component);
        if (source) sources.push(source);
        continue;
      }
      if (classId === "TilemapComponent") {
        if (flat) this.addWalls(sources, actor, component);
        continue;
      }
      if (flat && classId !== "ColliderComponent") continue;
      view ??= navActorView(actor);
      above ??= new Map(this.ancestorsOf(actor).map((ancestor) => [ancestor.guid, navActorView(ancestor)]));
      const properties = { classId, properties: Object.fromEntries(component.variables) };
      if (classId === "ColliderComponent") {
        if (!colliderAffectsNavigation(view, properties, above, flat ? "2d" : "3d")) continue;
        if (!flat) this.addCollider(sources, actor, component, models);
        else if ((component.getVariable("shape") as { kind?: unknown } | null | undefined)?.kind === "sprite") this.addWalls(sources, actor, component);
        else sources.push(...this.wallsOfCollider(actor, component));
      } else if (classId === "MeshComponent") {
        if (!meshAffectsNavigation(view, properties, above)) continue;
        const model = meshAssetGuid(component);
        if (!model) this.addSolid(sources, actor, component, shapeSolid(meshKindOf(component)));
        else {
          const world = this.placement(actor, component), use = { assetGuid: model, ...this.scaleOf(world) };
          models.push(use);
          const index = this.models.use(use, actor), source = index && this.placedMesh(index, world);
          if (source) sources.push(source);
        }
      } else if (navActorStaysPut(view, above)) {
        const source = this.landscape(actor, component);
        if (source) sources.push(source);
      }
    }
    return sources;
  }

  /** Where a component lies in the world, exact under parents that skew it. */
  private placement(actor: Actor, component: ActorComponent | null): AffineTransform {
    const matrix = component ? composeAffineTransform(componentActorTransform(component)) : composeAffineTransform(actor.transform);
    if (component) multiplyAffineTransforms(matrix, composeAffineTransform(actor.transform), matrix);
    for (const ancestor of this.ancestorsOf(actor)) multiplyAffineTransforms(matrix, composeAffineTransform(ancestor.transform), matrix);
    return matrix;
  }

  /**
   * How far a copy of a mesh may lie from it along each of its axes to be within one cell where it is placed. Scales share
   * one in steps of two from a scale of 1 on, so that few copies serve all. Axes that a parent has skewed are no measure
   * each for itself: the largest scale there is then serves for all three.
   */
  private scaleOf(m: AffineTransform): Pick<ModelUse, "scale" | "reach"> {
    const { cs, ch } = this.mesh.config, cell = Math.min(cs, ch);
    let lengths = [0, 3, 6].map((row) => Math.hypot(m[row]!, m[row + 1]!, m[row + 2]!));
    const skewed = [[0, 3], [3, 6], [6, 0]].some(([a, b]) =>
      Math.abs(m[a!]! * m[b!]! + m[a! + 1]! * m[b! + 1]! + m[a! + 2]! * m[b! + 2]!) > 1e-3 * lengths[a! / 3]! * lengths[b! / 3]!);
    if (skewed) lengths = lengths.fill(largestScale(m));
    const steps = lengths.map((length) => Math.ceil(Math.log2(Math.max(length, 1e-6)) - 1e-6));
    return { scale: steps.join(), reach: steps.map((step) => cell / 2 ** step) as unknown as ModelUse["reach"] };
  }

  private placedMesh(index: NavTriangleIndex, world: AffineTransform): NavMeshSource | null {
    const local = new Float64Array(12);
    return invertAffineTransform(world, local) ? new NavMeshSource(index, world, local) : null;
  }

  private addSolid(sources: NavTileSource[], actor: Actor, component: ActorComponent, solid: Solid | null): void {
    if (!solid) return;
    const m = this.placement(actor, component), { positions, indices } = solid;
    const placed = new Float32Array(positions.length);
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
      placed[i] = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
      placed[i + 1] = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
      placed[i + 2] = x * m[2]! + y * m[5]! + z * m[8]! + m[11]!;
    }
    // A mirrored placement turns every face inside out.
    sources.push(new NavTriangleSource(placed, mirrors(m) ? turnedOver(indices) : indices));
  }

  /** A Collider of many triangles (an imported collision mesh) has an index and a copy of its own, as a Model has. */
  private addCollider(sources: NavTileSource[], actor: Actor, component: ActorComponent, models: ModelUse[]): void {
    const solid = colliderSolid(component), shape = component.getVariable("shape");
    if (!solid || solid.indices.length <= DYNAMIC_NAVMESH.coarseTriangles * 3 || !shape || typeof shape !== "object") {
      this.addSolid(sources, actor, component, solid);
      return;
    }
    let id = this.shapes.get(shape);
    if (id === undefined) this.shapes.set(shape, id = this.nextShape++);
    const world = this.placement(actor, component), use = { assetGuid: `collider ${id}`, ...this.scaleOf(world) };
    models.push(use);
    const index = this.models.use(use, actor, () => ({ positions: new Float32Array(solid.positions), indices: new Uint32Array(solid.indices), normals: null }));
    const source = index && this.placedMesh(index, world);
    if (source) sources.push(source);
  }

  private landscape(actor: Actor, component: ActorComponent): NavHeightSource | null {
    const world = this.placement(actor, component), local = new Float64Array(12);
    if (!invertAffineTransform(world, local)) return null;
    const { width, depth, subdivisions, heights } = parseLandscapeProperties(Object.fromEntries(component.variables));
    const samples = subdivisions + 1;
    return new NavHeightSource({ heights, samplesX: samples, samplesZ: samples, width, depth, world, local });
  }

  /** A NavMesh Blocker's volume, Dynamic or not: this mesh follows both. None when it is scaled to nothing. */
  private blocker(actor: Actor, component: ActorComponent): NavVolumeSource | null {
    const { kind, area, cost } = parseNavMeshBlockerProperties(Object.fromEntries(component.variables)), m = this.placement(actor, null);
    for (let axis = 0; axis < 9; axis += 3) if (!(Math.hypot(m[axis]!, m[axis + 1]!, m[axis + 2]!) > 0)) return null;
    if (area === "unwalkable" && this.host.carriedByAgent(actor)) return null;
    // `blockers.ts` reads a transform by rows, with the translation last in each.
    const rows = [m[0]!, m[3]!, m[6]!, m[9]!, m[1]!, m[4]!, m[7]!, m[10]!, m[2]!, m[5]!, m[8]!, m[11]!];
    return this.volume(blockerSolid(kind, rows, this.mesh.settings.plane).positions, area === "cost" ? cost : null);
  }

  private volume(points: ArrayLike<number>, cost: number | null): NavVolumeSource {
    return new NavVolumeSource(points, this.mesh.config, cost === null ? 0 : this.mesh.costArea(cost), cost ?? 0);
  }

  /** Add Obstacle: a volume (Recast's space) that closes the ground in it until it is removed. Empty when it has none. */
  addObstacle(kind: NavObstacleKind, pose: NavPoint, size: NavPoint): string {
    const extent = { x: Math.abs(size.x), y: Math.abs(size.y), z: Math.abs(size.z) };
    if (![pose.x, pose.y, pose.z, extent.x, extent.y, extent.z].every(Number.isFinite) || !(extent.x > 0 && extent.y > 0 && extent.z > 0)) {
      this.host.warn("nav.obstacle_size", "Add Obstacle blocks nothing: its position and size must be finite numbers, and its size more than 0.");
      return "";
    }
    const source = this.volume(solidBlockerMesh({ kind, pose, size: extent }).positions, null), id = `obstacle-${this.nextObstacle++}`;
    this.obstacles.set(id, source);
    this.mesh.add(source);
    return id;
  }

  removeObstacle(id: string): void {
    const source = this.obstacles.get(id);
    if (!source) return;
    this.obstacles.delete(id);
    this.mesh.remove(source);
  }

  /** A 2D Collider's walls, placed as the 2D physics world places them (`collider2dParts` of the editor's bake). */
  private wallsOfCollider(actor: Actor, component: ActorComponent): NavTriangleSource[] {
    const world = this.host.world(), pose: Transform = actorChainWorldTransform(actor, (guid) => world.findActor(guid)) ?? actor.transform;
    let placed: ReturnType<typeof bakeColliderLocal>;
    try {
      const { shape } = parseColliderProperties({ shape: component.getVariable("shape") }, "2d");
      if (shape.kind === "sprite") return [];
      placed = bakeColliderLocal(shape, componentActorTransform(component), pose.scale);
    } catch {
      // Physics takes no such shape either.
      return [];
    }
    const angle = quatToPlanarAngle(pose.rotation), cos = Math.cos(angle), sin = Math.sin(angle), { translation } = placed;
    return recastMeshesFromCollider2d({
      x: pose.position.x + translation.x * cos - translation.y * sin,
      y: pose.position.y + translation.x * sin + translation.y * cos,
      angle: angle + quatToPlanarAngle(placed.rotation),
    }, placed.shape as unknown as Record<string, unknown>).map(({ positions, indices }) => new NavTriangleSource(positions, indices));
  }

  /**
   * The walls around what a Tilemap or a Sprite blocks, cut along fixed lines a tile apart, each square of them one source:
   * a cell that a script sets builds the tiles at that cell again and not the whole map's.
   */
  private addWalls(sources: NavTileSource[], actor: Actor, component: ActorComponent): void {
    const m = this.placement(actor, component), side = DYNAMIC_NAVMESH.tileCells * this.mesh.config.cs;
    let cache = this.walls.get(component);
    if (!cache || !sameValues(cache.place, m)) this.walls.set(component, cache = { place: m, shapes: new Map(), squares: new Map() });
    const { shapes, squares } = cache, now = new Set(this.host.solidShapes2D(actor, component)), changed = new Set<string>();
    for (const [shape, pieces] of shapes) {
      if (now.has(shape)) continue;
      shapes.delete(shape);
      for (const square of pieces.keys()) {
        squares.get(square)!.shapes.delete(shape);
        changed.add(square);
      }
    }
    for (const shape of now) {
      if (shapes.has(shape)) continue;
      const pieces = new Map<string, WallPiece[]>(), { points, loop } = collision2DGeometryOutline(shape);
      const placed = points.map(({ x, y }) => ({ x: x * m[0]! + y * m[3]! + m[9]!, y: x * m[1]! + y * m[4]! + m[10]! }));
      for (let index = 0; index < placed.length - (loop ? 0 : 1); index++) cutWall(placed[index]!, placed[(index + 1) % placed.length]!, side, pieces);
      shapes.set(shape, pieces);
      for (const square of pieces.keys()) {
        let entry = squares.get(square);
        if (!entry) squares.set(square, entry = { shapes: new Set(), source: null });
        entry.shapes.add(shape);
        changed.add(square);
      }
    }
    for (const square of changed) {
      const entry = squares.get(square)!;
      if (entry.shapes.size === 0) {
        squares.delete(square);
        continue;
      }
      const { positions, indices } = recastWallsFromXyChains([...entry.shapes].flatMap((shape) => shapes.get(shape)!.get(square)!), NAV_2D_WALL_HEIGHT);
      entry.source = indices.length > 0 ? new NavTriangleSource(positions, indices) : null;
    }
    for (const { source } of squares.values()) if (source) sources.push(source);
  }

  /** The X/Y plane is a floor around a Scene's actors and walls, inside the Bounds, as the editor bakes it. */
  private addFloor(actors: readonly Actor[], stream: object | null): void {
    const world = this.host.world(), parts: Array<{ positions: number[]; indices: number[] }> = [];
    const places = actors.map((actor) => {
      const { position } = actorChainWorldTransform(actor, (guid) => world.findActor(guid)) ?? actor.transform;
      for (const { minX, minZ, maxX, maxZ } of this.watched.get(actor)?.sources ?? this.sourcesOf(actor, [])) parts.push({ positions: [minX, 0, minZ, maxX, 0, maxZ], indices: [] });
      return { transform: { position: [position.x, position.y, position.z] as [number, number, number] }, components: [] };
    });
    const around = xyBoundsFromActors(places, parts);
    const { bakeBoundsEnabled, bakeBoundsMin: a, bakeBoundsMax: b } = this.mesh.settings;
    if (bakeBoundsEnabled) {
      around.minX = Math.max(around.minX, Math.min(a.x, b.x));
      around.minY = Math.max(around.minY, Math.min(a.y, b.y));
      around.maxX = Math.min(around.maxX, Math.max(a.x, b.x));
      around.maxY = Math.min(around.maxY, Math.max(a.y, b.y));
      if (around.minX >= around.maxX || around.minY >= around.maxY) return;
    }
    const { positions, indices } = recastWalkableQuadFromXy(around), source = new NavTriangleSource(positions, indices);
    this.mesh.add(source);
    if (!stream) return;
    const floor: StreamFloor = { source, left: actors.length };
    for (const actor of actors) this.floors.set(actor, floor);
  }

  dispose(): void {
    this.stopObserving();
    this.models.arrived = () => {};
    for (const [actor, { models }] of this.watched) for (const use of models) this.models.release(use, actor);
    this.watched.clear();
    this.floors.clear();
    this.obstacles.clear();
    this.mesh.dispose();
  }
}

type WallPiece = { points: Array<{ x: number; y: number }>; loop: false };

/** Cuts the wall from `a` to `b` where it crosses a line of the squares `side` wide, and files each piece under its square. */
function cutWall(a: { x: number; y: number }, b: { x: number; y: number }, side: number, squares: Map<string, WallPiece[]>): void {
  const cuts = [{ at: 0, ...a }, { at: 1, ...b }];
  for (const [along, across] of [["x", "y"], ["y", "x"]] as const) {
    const length = b[along] - a[along], low = Math.min(a[along], b[along]), high = Math.max(a[along], b[along]);
    for (let line = (Math.floor(low / side) + 1) * side; line < high; line += side) {
      const at = (line - a[along]) / length, other = a[across] + (b[across] - a[across]) * at;
      // Exactly on the line, so that a wall that grows or shrinks elsewhere has the same pieces here.
      cuts.push(along === "x" ? { at, x: line, y: other } : { at, x: other, y: line });
    }
  }
  cuts.sort((p, q) => p.at - q.at);
  for (let index = 0; index + 1 < cuts.length; index++) {
    const from = cuts[index]!, to = cuts[index + 1]!, square = `${Math.floor((from.x + to.x) / 2 / side)},${Math.floor((from.y + to.y) / 2 / side)}`;
    const piece: WallPiece = { points: [{ x: from.x, y: from.y }, { x: to.x, y: to.y }], loop: false }, list = squares.get(square);
    if (list) list.push(piece);
    else squares.set(square, [piece]);
  }
}

type Solid = { positions: ArrayLike<number>; indices: ArrayLike<number> };

function navActorView(actor: Actor): NavActorView {
  return {
    id: actor.guid,
    parentId: actorParentGuid(actor),
    components: actor.components.filter((component) => !component.destroyed)
      .map((component) => ({ classId: component.classId, properties: Object.fromEntries(component.variables) })),
  };
}

function colliderSolid(component: ActorComponent): Solid | null {
  try {
    return colliderLocalSolid(parseColliderProperties({ shape: component.getVariable("shape") }, "3d").shape as NavColliderShape);
  } catch {
    // Physics takes no such shape either.
    return null;
  }
}

function turnedOver(indices: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) out.push(indices[i]!, indices[i + 2]!, indices[i + 1]!);
  return out;
}

/** Sides of a round shape: a Cylinder's as it is drawn; a Sphere's error stays under 1 % of its radius. */
const ROUND_SIDES = 24;
const SPHERE_RINGS = 12;
const shapeSolids = new Map<string, Solid>();

/** A built-in Mesh shape's triangles as they are drawn (`buildPrimitiveMesh`), for Recast: a Plane and a Ground have one side. */
function shapeSolid(kind: string): Solid {
  let solid = shapeSolids.get(kind);
  if (!solid) shapeSolids.set(kind, solid = makeShapeSolid(kind));
  return solid;
}

function makeShapeSolid(kind: string): Solid {
  const { size, cylinderDiameter, groundSize } = PRIMITIVE_MESH_DIMENSIONS, half = size / 2;
  switch (kind) {
    case "sphere":
      return revolved(Array.from({ length: SPHERE_RINGS + 1 }, (_, ring) => {
        const angle = (ring / SPHERE_RINGS - 0.5) * Math.PI;
        return [ring === 0 || ring === SPHERE_RINGS ? 0 : Math.cos(angle) * half, Math.sin(angle) * half];
      }));
    case "cylinder":
      return revolved([[0, -half], [cylinderDiameter / 2, -half], [cylinderDiameter / 2, half], [0, half]]);
    case "plane":
    case "quad":
      return { positions: [-half, -half, 0, -half, half, 0, half, half, 0, half, -half, 0], indices: [0, 1, 2, 0, 2, 3] };
    case "ground": {
      const edge = groundSize / 2;
      return { positions: [-edge, 0, -edge, edge, 0, -edge, edge, 0, edge, -edge, 0, edge], indices: [0, 3, 2, 0, 2, 1] };
    }
    default:
      return solidBlockerMesh({ kind: "box", pose: { x: 0, y: 0, z: 0 }, size: { x: size, y: size, z: size } });
  }
}

/** `profile` (radius and height, from the bottom up) turned about Y, faces outward. */
function revolved(profile: ReadonlyArray<readonly number[]>): Solid {
  const positions: number[] = [], indices: number[] = [];
  for (const [radius, y] of profile) for (let side = 0; side < ROUND_SIDES; side++) {
    const angle = side / ROUND_SIDES * Math.PI * 2;
    positions.push(Math.cos(angle) * radius!, y!, Math.sin(angle) * radius!);
  }
  for (let ring = 0; ring + 1 < profile.length; ring++) for (let side = 0; side < ROUND_SIDES; side++) {
    const next = (side + 1) % ROUND_SIDES, low = ring * ROUND_SIDES, high = low + ROUND_SIDES;
    if (profile[ring + 1]![0] !== 0) indices.push(low + side, high + side, high + next);
    if (profile[ring]![0] !== 0) indices.push(low + side, high + next, low + next);
  }
  return { positions, indices };
}
