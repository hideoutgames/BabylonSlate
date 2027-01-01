import {
  clearWaterSample, createDefaultWaterDefinition, DEFAULT_WATER_BLEND_DISTANCE, emptyWaterSample, normalizeWaterBlendDistance, normalizeWaterBody,
  normalizeWaterBuoyancy, normalizeWaterDefinition, normalizeWaterRemoval, resolveWaterStyling, sameWaterStyling, styledWaterDefinition, parseLandscapeProperties, quatRotateVectorInto,
  sampleWaterBlend, sampleWaterSurface, WaterBlendIndex, waterBankFadeLength, waterBankGain, waterCutAt, waterKindForClass, waterSpectrum,
  waterSpectrumDrift, UNITS_PER_METRE,
  waterSurfaceFrame, WaterStyleEase,
  type LandscapeProperties, type Transform, type Vec3, type WaterBodyProperties, type WaterCutters,
  type WaterDefinition, type WaterSample, type WaterStyling, type WaterSurfaceFrame,
} from "@haptic/core";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import type { PhysicsBackend } from "@haptic/physics";
import { actorParentGuid, actorWorldTransforms, composeActorWorldTransformsInto, composeParentChildTransform } from "./actor-world-transform";
import { componentActorTransform, componentChain } from "./component-actor-transform";
import { worldComponentIndex, type WorldComponentIndex } from "./world-component-index";

/**
 * `frame` is derived from `transform` on the first sample. A body lives for one evaluation and its transform is a
 * snapshot taken then, so every sample of that evaluation shares it however the actors move in between.
 */
type WaterBody = { actorId: string; definition: WaterDefinition; body: WaterBodyProperties; transform: Transform; frame?: WaterSurfaceFrame };
/** Seconds over which a support's peak submersion settles before it weights horizontal drag (several wave periods). */
const WATER_DRAG_WETNESS_SECONDS = 8;
const M = UNITS_PER_METRE;
export type WaterWorldSample = WaterSample & { actorId: string | null; density: number; waterDepth: number };
const createWaterWorldSample = (): WaterWorldSample => ({ ...emptyWaterSample(), actorId: null, density: 0, waterDepth: 0 });
type ImpulseResponse = { linear: Vec3; angular: Vec3 };
/**
 * One corner of a buoyancy box while `WaterWorld.applyBuoyancy` runs, kept and written again for every floating actor and
 * step. `own` answers for a backend without inertia queries.
 */
type BuoyancySupport = {
  index: number; point: Vec3; r: Vec3; sample: WaterWorldSample; water: WaterBody | null; submerged: number;
  drag: number; stiffness: number; maximumLift: number; response: ImpulseResponse; own: ImpulseResponse;
};
const vec = (): Vec3 => ({ x: 0, y: 0, z: 0 });
function createBuoyancySupport(): BuoyancySupport {
  const own = { linear: vec(), angular: vec() };
  return { index: 0, point: vec(), r: vec(), sample: createWaterWorldSample(), water: null, submerged: 0, drag: 0, stiffness: 0, maximumLift: 0, response: own, own };
}
type Normalized<T> = { kind: string; values: unknown[]; value: T };

/**
 * A component's normalized properties, reused while its variables hold the same values (compared by identity).
 * Scripts and the editor replace variable values, so long-lived objects such as a river's body keep their
 * caches (for example the sampled centreline) across ticks instead of being rebuilt per tick or per query.
 */
function normalized<T>(cache: WeakMap<ActorComponent, Normalized<T>>, component: ActorComponent, kind: string, normalize: () => T): T {
  const entry = cache.get(component), variables = component.variables;
  if (entry && entry.kind === kind && entry.values.length === variables.size * 2) {
    let i = 0, same = true;
    for (const key of variables.keys()) if (entry.values[i++] !== key || entry.values[i++] !== variables.get(key)) { same = false; break; }
    if (same) return entry.value;
  }
  const values: unknown[] = [];
  for (const [key, value] of variables) values.push(key, value);
  const value = normalize();
  cache.set(component, { kind, values, value });
  return value;
}

/** What a refresh read from an actor or component: lifetime, attachment, local transform and (components) variables. */
function readInputs(object: Actor | ActorComponent, out: unknown[]): void {
  const t = object.transform;
  out.push(object.destroyed, t.position.x, t.position.y, t.position.z, t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w, t.scale.x, t.scale.y, t.scale.z);
  if ("components" in object) { out.push(actorParentGuid(object)); return; }
  out.push(object.owner, object.parentId, object.variables.size);
  for (const [key, value] of object.variables) out.push(key, value);
}

/**
 * The actors and components one refresh depended on (water, removal and landscape components, their parent
 * components and their actors' ancestor chains) and what it read from them, so a later query in the same tick can
 * confirm cheaply that nothing changed instead of rescanning every actor.
 */
class RefreshInputs {
  private readonly objects: Array<Actor | ActorComponent> = [];
  private readonly seen = new Set<Actor | ActorComponent>();
  private readonly values: unknown[] = [];
  private readonly scratch: unknown[] = [];
  private count = 0;

  clear(count: number): void {
    this.objects.length = 0; this.values.length = 0; this.seen.clear(); this.count = count;
  }

  has(object: Actor | ActorComponent): boolean { return this.seen.has(object); }

  record(object: Actor | ActorComponent): void {
    if (this.seen.has(object)) return;
    this.seen.add(object); this.objects.push(object);
    readInputs(object, this.values);
  }

  unchanged(count: number): boolean {
    if (count !== this.count) return false;
    const now = this.scratch;
    now.length = 0;
    for (const object of this.objects) readInputs(object, now);
    if (now.length !== this.values.length) return false;
    for (let i = 0; i < now.length; i++) if (now[i] !== this.values[i]) return false;
    return true;
  }
}

/** One evaluation of the water: enabled surfaces, cutters, their composed poses and clock. */
class WaterState {
  readonly bodies: WaterBody[] = [];
  readonly removals: Array<WaterCutters["removals"][number]> = [];
  readonly landscapes: Array<WaterCutters["landscapes"][number]> = [];
  readonly cutters: WaterCutters = { removals: this.removals, landscapes: this.landscapes };
  transforms = new Map<string, Transform>();
  time = 0;
  /**
   * Which bodies blend with which (`WaterBlendIndex`): `evaluate` hands it this state's bodies every time, and it
   * rebuilds only when a body, its pose or the Water Blend Distance changed.
   */
  readonly blend = new WaterBlendIndex();
  /** The body that produced the last `sample` result (null when nothing was found). */
  sampled: WaterBody | null = null;
  private readonly surfacePoint: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly candidate = emptyWaterSample();

  /**
   * The highest surface over `position`. Blending bodies answer with the blended surface, and only the body owning the
   * point does, so a seam has one surface; a query filtered to one water actor reads that actor's blended surface.
   * The answer is `result`, written whole.
   */
  sample(position: Vec3, actorId: string | null, result: WaterWorldSample = createWaterWorldSample()): WaterWorldSample {
    clearWaterSample(result);
    result.actorId = null; result.density = 0; result.waterDepth = 0;
    this.sampled = null;
    for (let index = 0; index < this.bodies.length; index++) {
      const water = this.bodies[index]!;
      if (actorId && water.actorId !== actorId) continue;
      const sample = this.blend.neighbours(index).length
        ? sampleWaterBlend(this.blend, index, position, this.time, !actorId, this.candidate)
        : sampleWaterSurface(water.definition, water.body, position, this.time, water.transform, water.frame ??= waterSurfaceFrame(water.transform), this.candidate);
      // Removal volumes round the position and terrain above the surface take the water away, for queries and buoyancy alike.
      if (sample.found) {
        const surface = this.surfacePoint;
        surface.x = position.x; surface.y = sample.height; surface.z = position.z;
        if (waterCutAt(this.cutters, surface, position)) continue;
      }
      if (sample.found && (!result.found || sample.height > result.height)) {
        const { normal, velocity } = sample;
        result.found = true; result.height = sample.height; result.depth = sample.depth; result.edgeDistance = sample.edgeDistance;
        result.normal.x = normal.x; result.normal.y = normal.y; result.normal.z = normal.z;
        result.velocity.x = velocity.x; result.velocity.y = velocity.y; result.velocity.z = velocity.z;
        result.actorId = water.actorId; result.density = water.definition.density; result.waterDepth = water.body.depth * Math.abs(water.transform.scale.y);
        this.sampled = water;
      }
    }
    return result;
  }
}

/**
 * A simulated water time: it advances by each interval it is given (dilated), so waves, drift, buoyancy and script
 * queries slow down with time dilation and stop while paused. The runtime keeps two: the frame clock, advanced by
 * each frame's game delta (script queries, Play water rendering), and the physics clock, advanced by each fixed
 * physics step (water and buoyancy in the step). A run of intervals of the same length is computed as
 * `start + count × step`, so fixed steps reproduce a `stepIndex × step` clock exactly.
 */
export class WaterClock {
  /** Water time at the start of the current interval: a physics step (and buoyancy) evaluates the water here. */
  stepTime = 0;
  /** Water time including the current interval (after it, between frames): script queries sample here. */
  time = 0;
  private start = 0;
  private ticks = 0;
  private step = NaN;

  advance(step: number): void {
    this.stepTime = this.time;
    if (step !== this.step) { this.start = this.time; this.ticks = 0; this.step = step; }
    this.time = this.start + ++this.ticks * step;
  }
}

/** The component classes an evaluation reacts to: water surfaces, removal volumes, landscapes and buoyancy. */
function reactsToClass(classId: string): boolean {
  return waterKindForClass(classId) !== null || classId === "WaterRemovalVolumeComponent" ||
    classId === "LandscapeComponent" || classId === "WaterBuoyancyComponent";
}

const NO_ACTORS: readonly Actor[] = [];
/** A buoyancy box's support corners on each horizontal axis, as fractions of its width and length. */
const SUPPORT_CORNERS = [-0.5, 0.5] as const;
const UPWARD: Vec3 = { x: 0, y: 1, z: 0 };

/** Where a component is in the world, attached as its actor's colliders are (`componentActorTransform`). */
function componentWorldTransform(component: ActorComponent, world: Transform): Transform {
  return composeParentChildTransform(world, componentActorTransform(component));
}

export class WaterWorld {
  /** Water assets as authored, and as the Water Style has them: the waves Play draws are the ones objects float on. */
  private assets = new Map<string, WaterDefinition>();
  private definitions = new Map<string, WaterDefinition>();
  private readonly ease = new WaterStyleEase(resolveWaterStyling(undefined));
  private readonly styled = (asset: WaterDefinition) => styledWaterDefinition(asset, this.ease.waves);
  /** Parsed terrain per authored heights array; sculpting replaces the array. */
  private readonly terrain = new WeakMap<object, { size: string; data: LandscapeProperties }>();
  private readonly normalizedBodies = new WeakMap<ActorComponent, Normalized<WaterBodyProperties>>();
  private readonly normalizedRemovals = new WeakMap<ActorComponent, Normalized<ReturnType<typeof normalizeWaterRemoval>>>();
  private readonly normalizedBuoyancy = new WeakMap<ActorComponent, Normalized<ReturnType<typeof normalizeWaterBuoyancy>>>();
  /** Buoyancy's spring solve over at most four supports: row-major coupling terms, free velocities and impulses. */
  private readonly solveLinear = new Float64Array(16);
  private readonly solveAngular = new Float64Array(16);
  private readonly freeLinear = new Float64Array(4);
  private readonly freeAngular = new Float64Array(4);
  private readonly impulses = new Float64Array(4);
  private readonly supports = [createBuoyancySupport(), createBuoyancySupport(), createBuoyancySupport(), createBuoyancySupport()];
  /**
   * The physics step's evaluation: water sources, cutters and buoyant actors
   * (with ancestors) at the step clock. Buoyancy reads it during the step.
   */
  private readonly stepState = new WaterState();
  /**
   * Script queries evaluate into their own state, so a query between steps
   * never replaces the poses, surfaces or clock the step evaluated.
   */
  private readonly queryState = new WaterState();
  /**
   * The query state's simulation time, actor list and water actor filter, and what its evaluation read: later
   * queries in the same tick reuse it while nothing it read changed (`query`).
   */
  private queriedTime = NaN;
  private queriedActors: readonly Actor[] | null = null;
  private queriedActorId: string | null = null;
  private readonly queryInputs = new RefreshInputs();
  // Per-evaluation scratch: surfaces and cutters awaiting a pose, the actors to compose, and the guid index.
  private readonly sourceActors: Actor[] = [];
  private readonly sourceComponents: ActorComponent[] = [];
  private readonly sourceBodies: Array<WaterBodyProperties | null> = [];
  private readonly composed: Actor[] = [];
  private readonly byGuid = new Map<string, Actor>();
  /** The world whose own registry answers the current evaluation's guid lookups; null: `byGuid` indexes its actors. */
  private lookupWorld: World | null = null;
  private readonly actorByGuid = (guid: string): Actor | undefined =>
    this.lookupWorld ? this.lookupWorld.findActor(guid) : this.byGuid.get(guid);
  private defaultWater = this.styled(createDefaultWaterDefinition());
  private readonly worldOf: (actors: readonly Actor[]) => World | null;
  /** Per buoyancy component: each support's recent peak submersion, which weights its horizontal drag. */
  private readonly wetness = new WeakMap<ActorComponent, Float64Array>();
  private readonly drift = { x: 0, z: 0 };
  private readonly bankGain = new Float64Array(2);
  /** Water Blend Distance (project setting): bodies this close blend, for the step and script queries alike. */
  private blendDistance = DEFAULT_WATER_BLEND_DISTANCE;
  get hasBodies(): boolean { return this.stepState.bodies.length > 0; }
  /** The component classes last looked through for those water reacts to, those found, and whether one is a surface. */
  private classIndex: WorldComponentIndex | null = null;
  private classRevision = -1;
  private reactiveClasses: readonly string[] = [];
  private surfacesPresent = false;

  /**
   * Whether `world` owns a water surface component, enabled or not. Play draws water at the time the step publishes,
   * also where the step does not evaluate water (a 2D world has no buoyancy). The answer follows the world structure.
   */
  hasSurfaces(world: World): boolean {
    const index = worldComponentIndex(world), revision = index.classIdsRevision;
    if (index !== this.classIndex || revision !== this.classRevision) {
      this.classIndex = index;
      this.classRevision = revision;
      this.reactiveClasses = [...index.classIds()].filter(reactsToClass).sort();
      this.surfacesPresent = this.reactiveClasses.some((classId) => waterKindForClass(classId) !== null);
    }
    return this.surfacesPresent;
  }

  /** `worldOf` names the world whose actor list `actors` is, so evaluations over it can use the world's component index. */
  constructor(worldOf: (actors: readonly Actor[]) => World | null = () => null) {
    this.worldOf = worldOf;
  }

  /** Sets the Water Blend Distance (world units; 0 turns blending off). The next evaluation rediscovers neighbours. */
  setBlendDistance(distance: number): void {
    const next = normalizeWaterBlendDistance(distance);
    if (next === this.blendDistance) return;
    this.blendDistance = next;
    this.queriedActors = null;
  }

  setContent(content: ReadonlyMap<string, WaterDefinition> | Readonly<Record<string, WaterDefinition>>): void {
    const entries = content instanceof Map ? content.entries() : Object.entries(content);
    this.assets = new Map(Array.from(entries, ([id, value]) => [id, normalizeWaterDefinition(value)]));
    this.restyle();
  }

  /**
   * Sets how water is styled. With `at` (a water time in a running game) another weather's waves take over as drawing
   * shows them (`WaterStyleEase`), lowering and lifting what floats; without it the next evaluation has them.
   */
  setStyling(styling: WaterStyling, at?: number): void {
    const { ease } = this, waves = ease.waves;
    if (sameWaterStyling(styling, ease.styling)) return;
    ease.switchTo(styling, at);
    if (ease.waves !== waves) this.restyle();
  }

  /** The share of the waves at water time `time`, taking over the next styling's where the water lies flat. */
  private waveGain(time: number): number {
    if (this.ease.advance(time)) this.restyle();
    return this.ease.gain;
  }

  private restyle(): void {
    this.definitions = new Map(Array.from(this.assets, ([id, asset]) => [id, this.styled(asset)]));
    this.defaultWater = this.styled(createDefaultWaterDefinition());
    this.queriedActors = null;
  }

  /**
   * The physics step's evaluation. Water, removal volumes, landscapes and
   * buoyant actors compose only their own ancestor chains. Without an enabled
   * water surface nothing can be sampled, so cutters and poses are left empty
   * and no transform is composed. Unchanged components keep their normalized
   * properties.
   */
  update(actors: readonly Actor[], time: number): void {
    this.evaluate(this.stepState, actors, time, true, null, null);
  }

  /**
   * A script query at call time, in its own state: current surfaces, cutters and poses at `time`, without the
   * buoyant actors only the step needs. With `actorId`, only that water actor's surfaces compose. Within one
   * simulation tick, later queries reuse the evaluation unless something it read changed (a water, removal or
   * landscape component's variables or transform, an owning actor's transform or parent, or the number of actors),
   * so repeated queries never rescan or re-normalize; an unfiltered evaluation also serves filtered queries. A water
   * component added to an existing actor mid-tick appears from the next tick. Samples equal the step state's for
   * the same world and time.
   */
  query(actors: readonly Actor[], time: number, position: Vec3, actorId: string | null = null): WaterWorldSample {
    // While bodies blend, a filtered query still needs the actor's neighbours: evaluate every surface and filter when sampling.
    const filter = this.blendDistance > 0 ? null : actorId;
    const reusable = this.queriedActors === actors && this.queriedTime === time
      && (this.queriedActorId === null || this.queriedActorId === filter) && this.queryInputs.unchanged(actors.length);
    if (!reusable) {
      this.evaluate(this.queryState, actors, time, false, filter, this.queryInputs);
      this.queriedActors = actors; this.queriedTime = time; this.queriedActorId = filter;
    }
    return this.queryState.sample(position, actorId);
  }

  private evaluate(
    state: WaterState,
    actors: readonly Actor[],
    time: number,
    buoyancy: boolean,
    waterActorId: string | null,
    inputs: RefreshInputs | null,
  ): void {
    try {
      this.evaluateInto(state, actors, time, buoyancy, waterActorId, inputs);
    } finally {
      // A throwing pass must not leave its actors in the next pass's scratch.
      this.sourceActors.length = this.sourceComponents.length = this.sourceBodies.length = this.composed.length = 0;
      this.byGuid.clear();
      this.lookupWorld = null;
    }
  }

  private evaluateInto(
    state: WaterState,
    actors: readonly Actor[],
    time: number,
    buoyancy: boolean,
    waterActorId: string | null,
    inputs: RefreshInputs | null,
  ): void {
    state.time = time;
    inputs?.clear(actors.length);
    const { bodies, removals, landscapes } = state;
    const { sourceActors, sourceComponents, sourceBodies, composed } = this;
    bodies.length = removals.length = landscapes.length = 0;
    let water = false;
    for (const actor of this.reactiveActors(actors)) {
      const surfaces = !actor.destroyed && !actor.sceneLayerId;
      for (const component of actor.components) {
        if (component.destroyed) continue;
        // Buoyancy reads its actor's pose from the step state during the physics step.
        if (buoyancy && component.classId === "WaterBuoyancyComponent") composed.push(actor);
        if (!surfaces) continue;
        let body: WaterBodyProperties | null = null;
        if (component.classId !== "WaterRemovalVolumeComponent" && component.classId !== "LandscapeComponent") {
          const kind = waterKindForClass(component.classId);
          if (!kind || (waterActorId && actor.guid !== waterActorId)) continue;
          // A disabled surface is read too: enabling it must reach the next query.
          inputs?.record(component);
          body = normalized(this.normalizedBodies, component, kind, () => normalizeWaterBody(Object.fromEntries(component.variables), kind));
          if (!body.enabled) continue;
          water = true;
        }
        sourceActors.push(actor);
        sourceComponents.push(component);
        sourceBodies.push(body);
        composed.push(actor);
      }
    }
    if (water) {
      const gain = this.waveGain(time);
      const transforms = this.composeSources(state, actors);
      for (let index = 0; index < sourceActors.length; index++) {
        const actor = sourceActors[index]!, component = sourceComponents[index]!, body = sourceBodies[index];
        if (inputs) this.recordChain(inputs, component, actor);
        const transform = componentWorldTransform(component, transforms.get(actor.guid)!);
        if (body) {
          const definition = body.assetGuid ? (this.definitions.get(body.assetGuid) ?? this.defaultWater) : this.defaultWater;
          bodies.push({ actorId: actor.guid, definition, body: gain === 1 ? body : { ...body, waveScale: body.waveScale * gain }, transform });
        } else if (component.classId === "LandscapeComponent") {
          const heights = component.getVariable("heights");
          const key = heights instanceof Float32Array ? heights : component;
          const size = ["width", "depth", "subdivisions"].map((name) => String(component.getVariable(name))).join(":");
          let entry = this.terrain.get(key);
          if (entry?.size !== size) {
            entry = { size, data: parseLandscapeProperties(Object.fromEntries(component.variables)) };
            this.terrain.set(key, entry);
          }
          landscapes.push({ data: entry.data, transform });
        } else {
          const volume = normalized(this.normalizedRemovals, component, "removal", () => normalizeWaterRemoval(Object.fromEntries(component.variables)));
          if (volume.enabled) removals.push({ volume, transform });
        }
      }
    } else {
      state.transforms.clear();
    }
    // A comparison per evaluation; neighbours are rediscovered only when a body, its pose or the distance changed.
    state.blend.update(bodies, this.blendDistance);
  }

  /**
   * The actors the walk can collect from, in `actors` order. For a world's own actor list these are the actors owning
   * a class the walk reacts to, and none while the world has no water surface, since nothing can then be sampled:
   * every other actor adds nothing, so the walk's result is unchanged. The list follows the world structure. Any
   * other list is walked whole.
   */
  private reactiveActors(actors: readonly Actor[]): readonly Actor[] {
    const world = this.worldOf(actors);
    if (!world) return actors;
    return this.hasSurfaces(world) ? worldComponentIndex(world).ownersOfAny("water", this.reactiveClasses) : NO_ACTORS;
  }

  /**
   * Records what a source's pose read: the component, its parent components and its actor's ancestor chain (looked
   * up in the guid index `composeSources` filled), so `query` can confirm cheaply that none of them changed.
   */
  private recordChain(inputs: RefreshInputs, component: ActorComponent, actor: Actor): void {
    for (const link of componentChain(component)) if (!inputs.has(link)) inputs.record(link);
    for (let owner: Actor | undefined = actor; owner && !inputs.has(owner);) {
      inputs.record(owner);
      const parentId = actorParentGuid(owner);
      owner = parentId ? this.actorByGuid(parentId) : undefined;
    }
  }

  /** Compose the selected sources; a parent cycle falls back to the whole-world pass. */
  private composeSources(state: WaterState, actors: readonly Actor[]): Map<string, Transform> {
    // A world's own actor list is exactly what its guid registry holds (guids are fixed and unique), so the registry
    // answers lookups and no index over every actor is built; any other list is indexed.
    const world = this.lookupWorld = this.worldOf(actors);
    if (!world) {
      this.byGuid.clear();
      for (const actor of actors) this.byGuid.set(actor.guid, actor);
    }
    const transforms = state.transforms;
    transforms.clear();
    // A parent cycle makes poses depend on world order.
    if (!composeActorWorldTransformsInto(this.actorByGuid, this.composed, transforms)) return transforms;
    state.transforms = actorWorldTransforms(actors);
    return state.transforms;
  }

  /** Sample the physics step's evaluation (the last `update`). */
  sample(position: Vec3, actorId: string | null = null): WaterWorldSample {
    return this.stepState.sample(position, actorId);
  }

  /**
   * Lift and point drag add to native collision impulses; authored poses are never overwritten. Drag pulls each
   * support toward the water's horizontal velocity (current plus the waves' orbital motion, so hulls sway with the
   * swell); the vertical spring follows the surface's height rate at the support's X/Z. The body falls by `gravity` times
   * its `gravityScale`, which automatic Volume carries; displaced water weighs by `gravity` alone.
   */
  applyBuoyancy(actor: Actor, bodyId: string, backend: PhysicsBackend, mass: number, gravity: number, gravityScale: number, dt: number): void {
    if (backend.kind !== "3d" || dt <= 0 || mass <= 0) return;
    const component = actor.components.find((c) => c.classId === "WaterBuoyancyComponent" && !c.destroyed && c.getVariable("enabled") !== false);
    if (!component) return;
    const props = normalized(this.normalizedBuoyancy, component, "buoyancy", () => normalizeWaterBuoyancy(Object.fromEntries(component.variables)));
    const actorTransform = this.stepState.transforms.get(actor.guid);
    const pose = backend.getBodyTransform(bodyId), velocity = backend.getBodyVelocity(bodyId);
    if (!actorTransform || !pose || !velocity) return;
    const transform = componentWorldTransform(component, { ...actorTransform, ...pose });
    const height = props.height * Math.abs(transform.scale.y);
    if (height < 1e-6) return;
    // The wetted supports are the first `count`, in corner order; the slot after them takes the corner being sampled.
    const { supports } = this;
    let count = 0;
    let wetness = this.wetness.get(component);
    const fresh = !wetness;
    wetness ??= new Float64Array(4);
    this.wetness.set(component, wetness);
    let index = -1;
    for (const x of SUPPORT_CORNERS) for (const z of SUPPORT_CORNERS) {
      index++;
      const support = supports[count]!, { point } = support;
      quatRotateVectorInto(
        transform.rotation, (props.offset[0] + x * props.width) * transform.scale.x, props.offset[1] * transform.scale.y,
        (props.offset[2] + z * props.length) * transform.scale.z, point,
      );
      point.x = transform.position.x + point.x; point.y = transform.position.y + point.y; point.z = transform.position.z + point.z;
      const sample = this.stepState.sample(point, props.waterActorId, support.sample);
      const found = sample.found && this.stepState.sampled !== null && sample.depth <= sample.waterDepth + height / 2;
      const submerged = found ? Math.max(0, Math.min(sample.waterDepth, sample.depth + height / 2) - Math.max(0, sample.depth - height / 2)) / height : 0;
      // Horizontal drag follows each support's recent peak submersion, which rises at once and settles over a few
      // wave periods: the instantaneous value would correlate with the orbital velocity and push hulls along the waves.
      const previous = wetness[index]!;
      wetness[index] = fresh ? submerged : Math.max(submerged, previous + (submerged - previous) * Math.min(1, dt / WATER_DRAG_WETNESS_SECONDS));
      if (submerged > 0) { support.water = this.stepState.sampled!; support.submerged = submerged; support.index = index; count++; }
    }
    // The hull relaxes toward the water's horizontal velocity at this rate (1/s): each wetted support pulls with
    // min(1, drag·dt)·wetness / 4 of the body's momentum per step. The waves' mean drift at that coupling
    // (`waterSpectrumDrift`) is added back, so hulls with any drag rock in place and only the current carries them; it
    // fades with the horizontal offset toward a finite body's banks.
    let wet = 0;
    for (let i = 0; i < count; i++) wet += wetness[supports[i]!.index]!;
    const coupling = wet * Math.min(1, props.drag * dt) / (4 * dt);
    for (let i = 0; i < count; i++) {
      const support = supports[i]!, { point, sample, submerged, index, r, own } = support, water = support.water!;
      const drift = waterSpectrumDrift(waterSpectrum(water.definition), water.body.waveScale, coupling, this.drift);
      let fade = 1;
      if (water.body.kind !== "global") {
        waterBankGain(sample.edgeDistance, waterBankFadeLength(water.definition, water.body.waveScale), this.bankGain);
        fade = this.bankGain[0]! * this.bankGain[0]!;
      }
      sample.velocity.x += drift.x * fade; sample.velocity.z += drift.z * fade;
      const volume = props.volume > 0 ? props.volume * Math.abs(transform.scale.x * transform.scale.y * transform.scale.z) : 2 * mass * gravityScale / sample.density;
      const response = backend.getBodyImpulseResponse?.(bodyId, UPWARD, point);
      const center = response?.centerOfMass ?? pose.position;
      r.x = point.x - center.x; r.y = point.y - center.y; r.z = point.z - center.z;
      const a = velocity.angular, v = velocity.linear;
      const drag = mass * Math.min(1, props.drag * dt) * submerged / 4;
      const spin = props.angularDrag;
      const lift = sample.density * volume * Math.max(0, gravity) / 4;
      support.drag = drag; support.stiffness = lift / height;
      support.maximumLift = lift * Math.min(1, sample.waterDepth / height, (sample.waterDepth - sample.depth + height / 2) / height) * dt;
      // Custom backends without inertia queries retain unit-inertia behavior (the mass at a metre).
      own.linear.y = 1 / mass; own.angular.x = -r.z / (mass * M * M); own.angular.z = r.x / (mass * M * M);
      support.response = response ?? own;
      const sideways = mass * Math.min(1, props.drag * dt) * wetness[index]! / 4;
      backend.addImpulseAtPoint(bodyId, {
        x: (sample.velocity.x - v.x - spin * (a.y * r.z - a.z * r.y)) * sideways,
        y: 0,
        z: (sample.velocity.z - v.z - spin * (a.x * r.y - a.y * r.x)) * sideways,
      }, point);
    }
    if (!count) return;
    const afterDrag = backend.getBodyVelocity(bodyId)!;
    // All four springs share the same body's translation and rotation. Solve them
    // together using collider inertia; independent springs can flip a light hull.
    // Row i, column j: support j's response seen at support i, at [i * 4 + j].
    const { solveLinear, solveAngular, freeLinear, freeAngular, impulses } = this;
    for (let i = 0; i < count; i++) {
      const { r, sample } = supports[i]!;
      for (let j = 0; j < count; j++) {
        const { response } = supports[j]!;
        solveLinear[i * 4 + j] = response.linear.y;
        solveAngular[i * 4 + j] = response.angular.z * r.x - response.angular.x * r.z;
      }
      freeLinear[i] = afterDrag.linear.y - sample.velocity.y - Math.max(0, gravity) * gravityScale * dt;
      freeAngular[i] = afterDrag.angular.z * r.x - afterDrag.angular.x * r.z;
      impulses[i] = 0;
    }
    // Projected Gauss-Seidel for the dry, surface and fully immersed branches.
    // The implicit solve bounds high-stiffness response without capping capacity.
    for (let iteration = 0; iteration < 32; iteration++) {
      let change = 0;
      for (let n = 0; n < count; n++) {
        const i = iteration % 2 ? count - n - 1 : n;
        const support = supports[i]!, row = i * 4;
        let relative = freeLinear[i]! + freeAngular[i]!;
        let dragVelocity = freeLinear[i]! + props.angularDrag * freeAngular[i]!;
        for (let j = 0; j < count; j++) if (j !== i) {
          relative += (solveLinear[row + j]! + solveAngular[row + j]!) * impulses[j]!;
          dragVelocity += (solveLinear[row + j]! + props.angularDrag * solveAngular[row + j]!) * impulses[j]!;
        }
        const dragFactor = 1 + support.drag * (solveLinear[row + i]! + props.angularDrag * solveAngular[row + i]!);
        const dragImpulse = -support.drag * dragVelocity;
        const next = Math.max(dragImpulse / dragFactor, Math.min(
          (support.maximumLift + dragImpulse) / dragFactor,
          (support.stiffness * dt * (support.sample.depth + height / 2 - relative * dt) + dragImpulse)
            / (dragFactor + support.stiffness * dt * dt * (solveLinear[row + i]! + solveAngular[row + i]!)),
        ));
        change = Math.max(change, Math.abs(next - impulses[i]!));
        impulses[i] = next;
      }
      if (change < mass * 1e-7 * UNITS_PER_METRE) break;
    }
    for (let i = 0; i < count; i++) backend.addImpulseAtPoint(bodyId, { x: 0, y: impulses[i]!, z: 0 }, supports[i]!.point);
  }
}
