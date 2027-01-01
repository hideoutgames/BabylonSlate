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
  colliderLocalSolid,
  DYNAMIC_NAVMESH,
  DynamicNavMesh,
  mirrors,
  NavHeightSource,
  NavMeshSource,
  NavTriangleIndex,
  NavTriangleSource,
  NavVolumeSource,
  recastMeshesFromCollider2d,
  recastWalkableQuadFromXy,
  recastWallsFromXyChains,
  solidBlockerMesh,
  xyBoundsFromActors,
  type DynamicNavMeshFaultListener,
  type NavColliderShape,
  type NavTileSource,
} from "@haptic/navigation/dynamic";
import { actorChainWorldTransform, actorParentGuid } from "./actor-world-transform";
import { meshKindOf } from "./component-assets";
import { componentActorTransform } from "./component-actor-transform";
import { meshAssetGuid } from "./physics-mesh-colliders";
import { componentOwners } from "./world-component-index";

export { DYNAMIC_NAVMESH };

export interface NavigationGroundHost {
  world(): World;
  /** The actor is not streamed, or its streamed Scene is there. */
  ready(actor: Actor): boolean;
  /** The streamed Scene instance an actor belongs to; null for the main Scene. */
  streamOf(actor: Actor): object | null;
  tickIndex(): number;
  fault: DynamicNavMeshFaultListener;
  /** Whether `actor`'s blocker sits on a Nav Agent, which it would drive away; says so once. */
  carriedByAgent(actor: Actor): boolean;
  /** What a Tilemap or Sprite Collision Collider blocks, in the component's own frame. */
  solidShapes2D(actor: Actor, component: ActorComponent): Collision2DGeometry[];
}

/** What an actor can have that agents walk on or around. */
const GROUND_CLASSES = ["ColliderComponent", "MeshComponent", "LandscapeComponent", "TilemapComponent", "NavMeshBlockerComponent"] as const;
const isGroundClass = (classId: string): boolean => (GROUND_CLASSES as readonly string[]).includes(classId);
/** Components that decide whether an actor moves, and so whether what it has counts. */
const isMotionClass = (classId: string): boolean => classId === "RigidBodyComponent" || classId === "MovementComponent" || classId === "NavAgentComponent";

/** An actor as the rules about Affects Navigation read one (`navigation-colliders.ts` in `@haptic/physics`). */
type NavActorView = Parameters<typeof navActorStaysPut>[0] & { id: string };

/** A Model's triangles: asked for, here, or known not to come. */
interface GroundModel {
  index: NavTriangleIndex | null;
  asked: boolean;
  readonly users: Set<Actor>;
}

/**
 * The triangles of the Models that are ground. The page has them: it is asked once for each, gives its copy away, and
 * with the last actor that shows a Model its triangles go.
 */
export class GroundModels {
  private readonly models = new Map<string, GroundModel>();
  private asked = 0;
  private settled: (() => void)[] = [];
  private readonly request: (assetGuid: string) => void;
  private readonly unavailable: (assetGuid: string) => void;
  /** Hears that a Model's triangles came. */
  arrived: (users: ReadonlySet<Actor>) => void = () => {};

  constructor(request: (assetGuid: string) => void, unavailable: (assetGuid: string) => void) {
    this.request = request;
    this.unavailable = unavailable;
  }

  /** Models still on their way: nobody knows yet where they lie. */
  get waiting(): boolean { return this.asked > 0; }
  /** Bytes of triangles kept. */
  get bytes(): number {
    let bytes = 0;
    for (const { index } of this.models.values()) bytes += index?.bytes ?? 0;
    return bytes;
  }

  /** Asks for the Models a Scene's ground needs before any of its actors exist, and resolves once all have come. */
  async load(scene: SerializedScene): Promise<void> {
    for (const actor of scene.actors) for (const { classId, properties } of actor.components) {
      const guid = typeof properties.assetGuid === "string" ? properties.assetGuid.trim() : "";
      if (classId === "MeshComponent" && guid && properties.affectsNavigation !== "never") this.ask(guid);
    }
    if (this.asked > 0) await new Promise<void>((resolve) => { this.settled.push(resolve); });
  }

  private ask(assetGuid: string): GroundModel {
    let model = this.models.get(assetGuid);
    if (!model) {
      this.models.set(assetGuid, model = { index: null, asked: true, users: new Set() });
      this.asked++;
      this.request(assetGuid);
    }
    return model;
  }

  /** The Model's triangles for `user`, null while they are on their way or when it has none. */
  use(assetGuid: string, user: Actor): NavTriangleIndex | null {
    const model = this.ask(assetGuid);
    model.users.add(user);
    return model.index;
  }

  release(assetGuid: string, user: Actor): void {
    const model = this.models.get(assetGuid);
    if (!model?.users.delete(user) || model.users.size > 0 || model.asked) return;
    this.models.delete(assetGuid);
  }

  /** Lets go of Models that were loaded for a Scene and that no actor of it counts. */
  releaseUnused(): void {
    for (const [assetGuid, { users, asked }] of this.models) if (users.size === 0 && !asked) this.models.delete(assetGuid);
  }

  /** The page's answer; null when the Model has no triangles it can read. */
  receive(assetGuid: string, mesh: CollisionTriangleMesh | null): void {
    const model = this.models.get(assetGuid);
    if (!model?.asked) return;
    model.asked = false;
    this.asked--;
    if (mesh) model.index = new NavTriangleIndex(mesh.positions, mesh.indices);
    else this.unavailable(assetGuid);
    this.arrived(model.users);
    if (this.asked === 0) for (const resolve of this.settled.splice(0)) resolve();
  }
}

/** An actor whose changes matter to the ground: it is some, or carries actors that are. */
interface WatchedActor {
  readonly actor: Actor;
  sources: readonly NavTileSource[];
  models: readonly string[];
  /** The actors above it, which carry it along. */
  ancestors: readonly Actor[];
  /** Watched actors below it. */
  carries: number;
  /** The tick it last moved or changed in. */
  changed: number;
  /** It changed and has not rested since. */
  restless: boolean;
}

/** The floor of a 2D Scene, and how many of the streamed actors it was made around are left. */
interface StreamFloor { source: NavTileSource; left: number }

const NO_SOURCES: readonly NavTileSource[] = [];
const NO_MODELS: readonly string[] = [];
const NO_ANCESTORS: readonly Actor[] = [];

/**
 * The ground of a Scene whose NavMesh is Dynamic: which actors count, by the rules the editor's bake has, and the
 * triangles they give the tiles. Only a Scene with such a NavMesh loads this file, with the code that builds tiles.
 *
 * It follows the World as it changes. An actor that comes or goes changes the ground at once; one that moves, or whose
 * settings a script writes, does once it has rested (`restTicks`), since each step would build its tiles again. A change
 * costs by what changed: what did not touch any triangle builds nothing.
 */
export class NavigationGround {
  readonly mesh: DynamicNavMesh;
  private readonly backend: NavigationBackend;
  private readonly host: NavigationGroundHost;
  private readonly models: GroundModels;
  private readonly watched = new Map<Actor, WatchedActor>();
  /** Actors that came and are not counted in yet, from `arrivalsFrom` on. */
  private readonly arrivals: Actor[] = [];
  private arrivalsFrom = 0;
  private readonly restless: WatchedActor[] = [];
  /** The first tick in which something restless may have rested. */
  private nextRest = Infinity;
  private readonly floors = new Map<Actor, StreamFloor>();
  private readonly obstacles = new Map<string, NavVolumeSource>();
  private nextObstacle = 1;
  private readonly stopObserving: () => void;

  constructor(backend: NavigationBackend, properties: Record<string, unknown>, models: GroundModels, host: NavigationGroundHost) {
    this.backend = backend;
    this.host = host;
    this.models = models;
    this.mesh = new DynamicNavMesh(backend, properties, host.fault);
    models.arrived = (users) => { for (const actor of [...users]) this.refresh(actor); };
    // Each of these runs while a change is being made, for every actor of the World: one look, and nothing made.
    const observer: WorldChangeObserver = {
      onActorSpawned: (actor) => { if (this.mayCount(actor) && this.host.ready(actor)) this.arrivals.push(actor); },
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

  private get flat(): boolean { return this.mesh.settings.plane === "xy"; }

  /** Some of the level is not counted in yet, so that ground may still appear anywhere. */
  get gathering(): boolean { return this.arrivalsFrom < this.arrivals.length || this.models.waiting; }

  /** Nothing waits, and a tick has nothing to look at. */
  get idle(): boolean { return this.restless.length === 0 && this.arrivalsFrom >= this.arrivals.length && this.mesh.settled; }

  /** Counts in every actor of the Scene that is ground, before its first tick. */
  *collect(): Generator<void, void, unknown> {
    const world = this.host.world();
    this.arrivals.length = this.arrivalsFrom = 0;
    for (const actor of this.owners()) {
      this.refresh(actor);
      yield;
    }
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
      this.arrivals.push(actor);
      if (!this.floors.has(actor)) instances.add(instance);
    }
    if (this.flat) for (const instance of instances) this.addFloor(this.host.world().getActors().filter((actor) => this.host.streamOf(actor) === instance), instance);
  }

  /** Follows what changed since the last tick. */
  update(): void {
    if (this.arrivalsFrom < this.arrivals.length) {
      const last = Math.min(this.arrivals.length, this.arrivalsFrom + DYNAMIC_NAVMESH.actorsPerTick);
      while (this.arrivalsFrom < last) this.refresh(this.arrivals[this.arrivalsFrom++]!);
      if (this.arrivalsFrom === this.arrivals.length) this.arrivals.length = this.arrivalsFrom = 0;
    }
    const tick = this.host.tickIndex();
    if (tick < this.nextRest) return;
    const rested: WatchedActor[] = [];
    let kept = 0;
    this.nextRest = Infinity;
    for (const watch of this.restless) {
      const rests = watch.changed + DYNAMIC_NAVMESH.restTicks;
      if (rests > tick) {
        this.restless[kept++] = watch;
        this.nextRest = Math.min(this.nextRest, rests);
        continue;
      }
      watch.restless = false;
      rested.push(watch);
    }
    this.restless.length = kept;
    for (const { actor, carries } of rested) {
      if (actor.destroyed) continue;
      this.refresh(actor);
      if (carries > 0) this.refreshBelow(actor, new Set([actor]));
    }
  }

  private refreshBelow(actor: Actor, seen: Set<Actor>): void {
    for (const child of [...this.host.world().getChildren(actor.guid) ?? []]) {
      if (seen.has(child)) continue;
      seen.add(child);
      if (this.watched.has(child) || this.mayCount(child)) this.refresh(child);
      this.refreshBelow(child, seen);
    }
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
    if (!watch) this.watched.set(actor, watch = { actor, sources: NO_SOURCES, models: NO_MODELS, ancestors: NO_ANCESTORS, carries: 0, changed: 0, restless: false });
    return watch;
  }

  private note(watch: WatchedActor): void {
    watch.changed = this.host.tickIndex();
    if (watch.restless) return;
    watch.restless = true;
    this.restless.push(watch);
    const rests = watch.changed + DYNAMIC_NAVMESH.restTicks;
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
      for (const source of watch.sources) this.mesh.remove(source);
      for (const guid of watch.models) this.models.release(guid, actor);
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
    const models: string[] = [], after = this.sourcesOf(actor, models);
    const before = this.watched.get(actor);
    if (!before && after.length === 0 && models.length === 0) return;
    const watch = before ?? this.watch(actor);
    watch.sources = this.replace(watch.sources, after);
    for (const guid of watch.models) if (!models.includes(guid)) this.models.release(guid, actor);
    watch.models = models.length > 0 ? models : NO_MODELS;
    const ancestors = after.length > 0 || models.length > 0 ? this.ancestorsOf(actor) : NO_ANCESTORS;
    for (const ancestor of ancestors) this.watch(ancestor).carries++;
    for (const ancestor of watch.ancestors) this.uncarry(ancestor);
    watch.ancestors = ancestors;
    if (after.length === 0 && models.length === 0 && watch.carries === 0 && !watch.restless) this.watched.delete(actor);
  }

  /** Takes `after` for `before`: a source that gives the same as one before is that one still. */
  private replace(before: readonly NavTileSource[], after: readonly NavTileSource[]): readonly NavTileSource[] {
    if (before.length === 0) {
      for (const source of after) this.mesh.add(source);
      return after;
    }
    const placeOf = ({ minX, minY, minZ, maxX, maxY, maxZ }: NavTileSource) => `${minX},${minY},${minZ},${maxX},${maxY},${maxZ}`;
    const left = new Map<string, NavTileSource[]>();
    for (const source of before) {
      const place = placeOf(source), list = left.get(place);
      if (list) list.push(source);
      else left.set(place, [source]);
    }
    const now = after.map((source) => {
      const list = left.get(placeOf(source)), index = list ? list.findIndex((old) => old.same(source)) : -1;
      return index < 0 ? source : list!.splice(index, 1)[0]!;
    });
    for (const list of left.values()) for (const source of list) this.mesh.remove(source);
    const kept = new Set(before);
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

  private sourcesOf(actor: Actor, models: string[]): NavTileSource[] {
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
        if (!flat) this.addSolid(sources, actor, component, colliderSolid(component));
        else if ((component.getVariable("shape") as { kind?: unknown } | null | undefined)?.kind === "sprite") this.addWalls(sources, actor, component);
        else sources.push(...this.wallsOfCollider(actor, component));
      } else if (classId === "MeshComponent") {
        if (!meshAffectsNavigation(view, properties, above)) continue;
        const model = meshAssetGuid(component);
        if (!model) this.addSolid(sources, actor, component, shapeSolid(meshKindOf(component)));
        else {
          models.push(model);
          const index = this.models.use(model, actor), source = index && this.placedMesh(index, this.placement(actor, component));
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
    return new NavVolumeSource(points, this.mesh.config, cost === null ? 0 : this.backend.tileCostArea(cost), cost ?? 0);
  }

  /** Add Obstacle: a volume (Recast's space) that closes the ground in it until it is removed. Empty when it has none. */
  addObstacle(kind: NavObstacleKind, pose: NavPoint, size: NavPoint): string {
    const source = this.volume(solidBlockerMesh({ kind, pose, size }).positions, null), id = `obstacle-${this.nextObstacle++}`;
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
    const squares = new Map<string, WallPiece[]>();
    for (const shape of this.host.solidShapes2D(actor, component)) {
      const { points, loop } = collision2DGeometryOutline(shape);
      const placed = points.map(({ x, y }) => ({ x: x * m[0]! + y * m[3]! + m[9]!, y: x * m[1]! + y * m[4]! + m[10]! }));
      for (let index = 0; index < placed.length - (loop ? 0 : 1); index++) cutWall(placed[index]!, placed[(index + 1) % placed.length]!, side, squares);
    }
    for (const pieces of squares.values()) {
      const { positions, indices } = recastWallsFromXyChains(pieces, NAV_2D_WALL_HEIGHT);
      if (indices.length > 0) sources.push(new NavTriangleSource(positions, indices));
    }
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
    for (const [actor, { models }] of this.watched) for (const guid of models) this.models.release(guid, actor);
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
