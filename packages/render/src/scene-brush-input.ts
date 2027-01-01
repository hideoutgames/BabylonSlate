import { UNITS_PER_METRE } from "@haptic/core";
import { watchPointerRelease } from "@haptic/core/pointer-release";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { appendFoliageInstances, chooseFoliageModel, createActor, FOLIAGE_FLOATS_PER_INSTANCE, identitySerializedTransform, LandscapeSculptSession, MAX_FOLIAGE_INSTANCES, parseFoliageProperties, serializeFoliageProperties, type FoliageGroup, type FoliageModel, type FoliageProperties, type LandscapeBrush, type SerializedActor, type SerializedComponent, type SerializedScene, type SerializedTransform } from "@haptic/core";
import type { EngineHandle } from "./create-engine";
import { FoliageEraseSession } from "./foliage-erase";
import { isEditorHelperMesh } from "./helper-mesh";
import { updateLandscapeMesh } from "./landscape-mesh";
import { RENDERING_GROUP } from "./sorting";

export interface SceneBrushState {
  scene: SerializedScene | null;
  mode: "design" | "landscape" | "foliage";
  enabled: boolean;
  landscapeSelection: string | null;
  landscapeTool: LandscapeBrush["tool"] | "navigate";
  landscapeBrush: LandscapeBrush;
  foliageTool: "navigate" | "paint" | "erase";
  foliageBrush: { radius: number; density: number; spacing: number; maxSlope: number; alignToNormal: boolean; randomYaw: boolean };
  group: FoliageGroup | undefined;
}

const RING_SEGMENTS = 48;
const RING_LIFT = 0.03 * UNITS_PER_METRE;
/** Shortest distance between interpolated dabs (5 cm); a dab otherwise falls every fifth of the brush radius. */
const MIN_DAB_STEP = 0.05 * UNITS_PER_METRE;
/** Places a paint dab tries before it leaves an instance out that Minimum Spacing keeps from every one of them. */
const SPACING_TRIES = 24;
/**
 * A dab counts its ground as full, and ends, when as many rays in a row as instances fit there find one within Minimum
 * Spacing: this many for a small one, whose last gaps a few rays miss.
 */
const MIN_FULL_RAYS = 384;
/**
 * Rays a paint stroke casts at most, and places it considers, in one pointer event or frame of a drag: what its dabs are
 * still owed beyond that is planted in the frames that follow (`fill`), so a wide brush neither stalls nor plants thinly.
 */
const TURN_RAYS = 512;
const TURN_PLACES = 16_384;
/** How long the release of a stroke plants at most, in milliseconds: nearly every stroke is whole with it. */
const RELEASE_MS = 40;
/** The same for an input that ends a stroke still planting, which waits for it: what it is owed beyond that stays out. */
const SETTLE_MS = 10;
/** Rays and places between two looks at the clock. */
const STEP_RAYS = 128;
const STEP_PLACES = 4_096;
/** Instances expected around a place on ground at the brush's Density, which tell how much stands there already. */
const STANDING_SAMPLE = 16;
const RING_COLOR = new Color4(0.95, 0.65, 0.2, 1);
const RING_INNER_COLOR = new Color4(0.95, 0.65, 0.2, 0.5);

/** Maps a world-space point into a landscape's local X/Z, and a world radius into local units. */
type LandscapeFrame = { inverse: Matrix; scale: number };
/** A landscape component the stroke sculpts, located by position in the scene. */
type Sculpt = {
  actorIndex: number; componentIndex: number; actorId: string; componentId: string; properties: unknown;
  /** Created at the first dab that reaches the component. */
  session: LandscapeSculptSession | null;
  /** Resolved at an event's first dab; `null` when the component has no visual. */
  frame: LandscapeFrame | null | undefined;
};
type Stroke = { pointerId: number; before: SerializedScene; next: SerializedScene; state: SceneBrushState; last: Vector3 | null;
  /** Painted and existing instances by spacing cell; built when the first dab places foliage, since erasing never reads it. */
  occupied: Map<string, Vector3[]> | null;
  /** Where the stroke's paint dabs fell: ground one of them covered is that dab's to plant. */
  dabs: Vector3[];
  /**
   * The dabs not planted to the end, oldest first, by their place in `dabs`, the places each has still to try, and the
   * rays in a row that Minimum Spacing turned away, with how many of them tell that its ground is full.
   */
  owed: Array<{ dab: number; places: number; refusals: number; fullAfter: number }>;
  /** The instances planted so far, by the group's Model; the stroke's component takes them when it ends. */
  planted: Map<FoliageModel, SerializedTransform[]>;
  plantedCount: number;
  /** The pointer is up, and the frames plant what the stroke is still owed; it ends then, or at the next input (`settle`). */
  released: boolean;
  /** The group's instances that stood before the stroke, by a cell of `reach`; built with `occupied`. */
  standing: { reach: number; cells: Map<string, Vector3[]> } | null;
  sculpts: Sculpt[] | null;
  /** Erase sessions by the component object they were created from; `null` for a component without a visual, which is left as is. */
  erasing: Map<SerializedComponent, FoliageEraseSession | null> | null;
  /** A landscape dab changed the sculpts since `next` was last published and shown in the viewport. */
  unshown: boolean };

function alignment(normal: Vector3): Quaternion {
  const axis = Vector3.Cross(Vector3.Up(), normal);
  return axis.lengthSquared() < 1e-10 ? Quaternion.Identity() : Quaternion.RotationAxis(axis.normalize(), Math.acos(Math.max(-1, Math.min(1, normal.y))));
}

/** Where a component stands that the viewport does not show yet, as the stroke painted just before: a root actor's own. */
function placedAlone(actor: SerializedActor, component: SerializedComponent): Matrix | null {
  if (actor.parentId || component.parentId) return null;
  const [own, root] = [component.transform ?? identitySerializedTransform(), actor.transform].map(({ position, rotation, scale }) =>
    Matrix.Compose(Vector3.FromArray(scale), Quaternion.FromArray(rotation), Vector3.FromArray(position)));
  return own!.multiply(root!);
}

const paints = (state: SceneBrushState) => state.mode === "foliage" && state.foliageTool === "paint";

/** Capture painting before camera input. Navigate restores the ordinary desktop/touch gestures. */
export function attachSceneBrushInput(handle: EngineHandle, canvas: HTMLCanvasElement, options: {
  /** As it is now: `scene` is what the document holds, also right after a `commit`, before the host renders. */
  getState(): SceneBrushState;
  commit(next: SerializedScene, before: SerializedScene): Promise<boolean>;
  onError?(error: unknown): void;
  random?: () => number;
}): () => void {
  let stroke: Stroke | null = null;
  let ring: LinesMesh | null = null;
  let pending = false;
  /** The next frame's turn of planting (`fill`). */
  let frame: number | null = null;
  /** The fingers and buttons down, each with what stops watching for a release the canvas never hears. */
  const pointers = new Map<number, () => void>();
  const random = options.random ?? Math.random;
  const enabled = (state: SceneBrushState) => state.enabled && state.mode !== "design" &&
    (state.mode === "landscape" ? state.landscapeTool !== "navigate" : state.foliageTool !== "navigate");
  const radiusOf = (state: SceneBrushState) => state.mode === "landscape" ? state.landscapeBrush.radius : state.foliageBrush.radius;
  const actorFor = (mesh: AbstractMesh) => {
    for (let node: AbstractMesh | null = mesh; node; node = node.parent as AbstractMesh | null) {
      const id = handle.editor?.sync.actorForMesh(node.name);
      if (id) return id;
    }
    return null;
  };
  const predicate = (state: SceneBrushState) => {
    // Every ray tests each mesh: index the actors once, on first use. The first
    // actor of an id wins, as `find` would.
    let actorsById: Map<string, SerializedActor> | undefined;
    // A footprint ring casts ~100 rays and planting up to `TURN_RAYS`, each asking about every mesh in the
    // scene; nothing a verdict reads changes while one gesture event runs, so each mesh is judged once.
    const verdicts = new Map<AbstractMesh, boolean>();
    const judge = (mesh: AbstractMesh) => {
      if (!mesh.isVisible || !mesh.isEnabled() || !mesh.isPickable || !mesh.getTotalVertices() || mesh.metadata?.foliageRoot || isEditorHelperMesh(mesh)) return false;
      const actorId = actorFor(mesh);
      if (actorId === null) return false;
      if (!actorsById) {
        actorsById = new Map();
        for (const entry of state.scene?.actors ?? []) if (!actorsById.has(entry.id)) actorsById.set(entry.id, entry);
      }
      const actor = actorsById.get(actorId);
      if (!actor || !actor.visible || actor.locked) return false;
      if (state.mode === "foliage") return true;
      const root = mesh.metadata?.landscapeRoot as Mesh | undefined;
      return Boolean(root && actor.components.some((component) => component.classId === "LandscapeComponent" &&
        `${actor.id}/${component.id}` === state.landscapeSelection && handle.editor?.sync.meshForComponent(actor.id, component.id) === root));
    };
    return (mesh: AbstractMesh) => {
      let verdict = verdicts.get(mesh);
      if (verdict === undefined) verdicts.set(mesh, verdict = judge(mesh));
      return verdict;
    };
  };
  const pick = (event: PointerEvent, state: SceneBrushState, surface = predicate(state)) => {
    const rect = canvas.getBoundingClientRect();
    return handle.scene.pick(event.clientX - rect.left, event.clientY - rect.top, surface);
  };
  const hideRing = () => {
    if (!ring) return;
    ring.dispose(); ring = null;
    handle.scheduler.invalidate("manual");
  };
  const showRing = (point: Vector3, normal: Vector3, state: SceneBrushState, surface: (mesh: AbstractMesh) => boolean) => {
    const radius = radiusOf(state);
    const rotation = Matrix.Identity();
    alignment(normal).toRotationMatrix(rotation);
    const lift = Math.max(1, radius);
    // The foreground group keeps world depth, so a flat circle would sink into sculpted relief.
    const circle = (circleRadius: number) => Array.from({ length: RING_SEGMENTS + 1 }, (_, i) => {
      const angle = i / RING_SEGMENTS * Math.PI * 2;
      const planar = Vector3.TransformCoordinates(new Vector3(Math.cos(angle) * circleRadius, 0, Math.sin(angle) * circleRadius), rotation).add(point);
      const hit = handle.scene.pickWithRay(new Ray(planar.add(normal.scale(lift)), normal.negate(), lift * 2), surface);
      return (hit?.pickedPoint ?? planar).add(normal.scale(RING_LIFT));
    });
    const inner = state.mode === "landscape" ? radius * (1 - state.landscapeBrush.falloff) : 0;
    const lines = [circle(radius), inner > radius * 0.05 ? circle(inner) : Array.from({ length: RING_SEGMENTS + 1 }, () => point.add(normal.scale(RING_LIFT)))];
    const colors = [lines[0]!.map(() => RING_COLOR), lines[1]!.map(() => RING_INNER_COLOR)];
    ring = CreateLineSystem("sceneBrushPreview", { lines, colors, useVertexAlpha: true, instance: ring ?? undefined, updatable: true }, handle.scene);
    ring.isPickable = false;
    ring.renderingGroupId = RENDERING_GROUP.foreground;
    handle.scheduler.invalidate("manual");
  };
  const cellKey = (p: Vector3, spacing: number) => `${Math.floor(p.x / spacing)}:${Math.floor(p.y / spacing)}:${Math.floor(p.z / spacing)}`;
  const occupy = (occupied: Map<string, Vector3[]>, spacing: number, point: Vector3) => {
    const key = cellKey(point, spacing);
    const cell = occupied.get(key) ?? []; cell.push(point); occupied.set(key, cell);
  };
  /** The scene's existing foliage, indexed on first use: only painting needs it, and the scene is fixed for the stroke. */
  const occupancy = (current: Stroke) => {
    if (current.occupied) return current.occupied;
    const { state } = current, occupied = current.occupied = new Map<string, Vector3[]>();
    const standing = current.standing = { reach: Math.sqrt(STANDING_SAMPLE / (Math.PI * state.foliageBrush.density)), cells: new Map<string, Vector3[]>() };
    for (const actor of current.before.actors) for (const component of actor.components) {
      if (component.classId !== "FoliageComponent") continue;
      const world = handle.editor?.sync.meshForComponent(actor.id, component.id)?.computeWorldMatrix(true) ?? placedAlone(actor, component);
      if (!world) continue;
      const { groupId, batches } = parseFoliageProperties(component.properties);
      for (const { transforms } of batches) {
        for (let at = 0; at < transforms.length; at += FOLIAGE_FLOATS_PER_INSTANCE) {
          const place = Vector3.TransformCoordinates(new Vector3(transforms[at]!, transforms[at + 1]!, transforms[at + 2]!), world);
          occupy(occupied, state.foliageBrush.spacing, place);
          if (groupId === state.group?.id) occupy(standing.cells, standing.reach, place);
        }
      }
    }
    return occupied;
  };
  /** How many of `cells` (keyed by `size`) lie within `size` of `point`, counted up to `enough`. */
  const within = (cells: Map<string, Vector3[]>, size: number, point: Vector3, enough: number) => {
    const x = Math.floor(point.x / size); const y = Math.floor(point.y / size); const z = Math.floor(point.z / size);
    let count = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const other of cells.get(`${x + dx}:${y + dy}:${z + dz}`) ?? []) {
        if (Vector3.DistanceSquared(other, point) < size * size && ++count >= enough) return count;
      }
    }
    return count;
  };
  const hasNeighbour = (current: Stroke, point: Vector3) => within(occupancy(current), current.state.foliageBrush.spacing, point, 1) > 0;
  /**
   * Plants the brush's Density under a paint dab, as a number of instances the ground under it is to hold: the ground an
   * earlier dab of the stroke covered has its share, and where the group stood before the stroke only what is missing
   * comes. So a drag, a click and a second stroke over the same ground all end at Density. An instance Minimum Spacing
   * keeps from one place takes another; one on ground too steep, or on none, is left out. Ground that Minimum Spacing
   * fills before its Density is asked for no more places than circles of that width fit in it.
   */
  const owe = (current: Stroke, point: Vector3) => {
    const { foliageBrush: brush } = current.state;
    // As many as circles of Minimum Spacing fit side by side.
    const room = 2 * Math.PI / Math.sqrt(3) * ((brush.radius + brush.spacing / 2) / brush.spacing) ** 2;
    // A slope has more ground than the circle under it.
    const share = Math.min(Math.PI * brush.radius ** 2 * brush.density, room / Math.max(0, Math.cos(brush.maxSlope * Math.PI / 180)));
    // A click plants one at least; the dabs of a drag round to their share in the mean.
    current.owed.push({ dab: current.dabs.length, places: current.dabs.length ? Math.floor(share + random()) : Math.max(1, Math.round(share)), refusals: 0, fullAfter: Math.max(MIN_FULL_RAYS, room) });
    current.dabs.push(point.clone());
  };
  /** Plants what the stroke's dabs are owed, as far as `rays` and `places` go and until the clock passes `until`. */
  const fill = (current: Stroke, { rays = Infinity, places = Infinity, until = Infinity } = {}) => {
    const surface = predicate(current.state);
    while (current.owed.length && rays > 0 && places > 0 && performance.now() < until) {
      const next = current.owed[0]!, step = { rays: Math.min(rays, STEP_RAYS), places: Math.min(places, STEP_PLACES) };
      rays -= step.rays; places -= step.places;
      plant(current, current.state.group!, next, surface, step);
      rays += step.rays; places += step.places;
      if (current.plantedCount >= MAX_FOLIAGE_INSTANCES) current.owed.length = 0;
      else if (next.places <= 0) current.owed.shift();
    }
  };
  /** One event's or frame's turn of planting, and a frame for the rest. */
  const takeTurn = (current: Stroke) => {
    fill(current, { rays: TURN_RAYS, places: TURN_PLACES });
    if (current.owed.length) frame ??= requestAnimationFrame(nextTurn);
    else if (current.released) finish(false);
  };
  /** An event's turn, unless a frame has one coming. */
  const plantOwed = (current: Stroke) => { if (frame === null) takeTurn(current); };
  const nextTurn = () => {
    frame = null;
    if (stroke?.owed.length) takeTurn(stroke);
  };
  /**
   * Ends a released stroke at once, as far as a moment more plants it: before the next input does anything, so that an
   * Undo, another edit, Play or closing the Scene finds it in the document.
   */
  const settle = () => {
    if (!stroke?.released) return;
    fill(stroke, { until: performance.now() + SETTLE_MS });
    finish(false);
  };
  const plant = (current: Stroke, group: FoliageGroup, owed: Stroke["owed"][number], surface: (mesh: AbstractMesh) => boolean, turn: { rays: number; places: number }) => {
    const { foliageBrush: brush } = current.state, point = current.dabs[owed.dab]!;
    const place = () => {
      const angle = random() * Math.PI * 2, radius = Math.sqrt(random()) * brush.radius;
      return new Vector3(point.x + Math.cos(angle) * radius, point.y, point.z + Math.sin(angle) * radius);
    };
    const covered = ({ x, y, z }: Vector3) => {
      for (let i = 0; i < owed.dab; i++) {
        const dab = current.dabs[i]!;
        if ((dab.x - x) ** 2 + (dab.z - z) ** 2 < brush.radius ** 2 && Math.abs(dab.y - y) < brush.radius * 2) return true;
      }
      return false;
    };
    // Cast from at least 100 m above the dab, so terrain rising within the brush is still found from above.
    const height = Math.max(100 * UNITS_PER_METRE, brush.radius * 2);
    while (owed.places > 0 && turn.rays > 0 && turn.places > 0 && current.plantedCount < MAX_FOLIAGE_INSTANCES) {
      owed.places--; turn.places--;
      let at = place();
      if (covered(at)) continue;
      for (let attempt = 0; attempt < SPACING_TRIES; attempt++) {
        if (attempt) {
          at = place();
          if (covered(at)) continue;
        }
        turn.rays--;
        const hit = handle.scene.pickWithRay(new Ray(new Vector3(at.x, point.y + height, at.z), Vector3.Down(), height * 2), surface);
        const normal = hit?.getNormal(true, true)?.normalize(); const position = hit?.pickedPoint;
        if (!position || !normal || normal.y < Math.cos(brush.maxSlope * Math.PI / 180)) break;
        if (hasNeighbour(current, position)) {
          if (++owed.refusals < owed.fullAfter) continue;
          owed.places = 0;
          break;
        }
        const { cells, reach } = current.standing!;
        if (cells.size && random() * STANDING_SAMPLE < within(cells, reach, position, STANDING_SAMPLE)) break;
        const model = chooseFoliageModel(group, random()); if (!model) break;
        const scale = model.minScale + random() * (model.maxScale - model.minScale);
        const yaw = Quaternion.RotationAxis(Vector3.Up(), brush.randomYaw ? random() * Math.PI * 2 : 0);
        const rotation = brush.alignToNormal ? alignment(normal).multiply(yaw) : yaw;
        let of = current.planted.get(model);
        if (!of) current.planted.set(model, of = []);
        current.plantedCount++; owed.refusals = 0;
        of.push({ position: [position.x, position.y, position.z], rotation: [rotation.x, rotation.y, rotation.z, rotation.w], scale: [scale, scale, scale] });
        occupy(occupancy(current), brush.spacing, position);
        break;
      }
    }
  };
  const dab = (current: Stroke, point: Vector3) => {
    const state = current.state;
    if (state.mode === "landscape") {
      // Each dab sculpts a working heightfield; `show` publishes it into the scene once per pointer event.
      current.sculpts ??= current.next.actors.flatMap((actor, actorIndex): Sculpt[] => actor.locked ? [] : actor.components.flatMap((component, componentIndex): Sculpt[] =>
        `${actor.id}/${component.id}` === state.landscapeSelection && component.classId === "LandscapeComponent"
          ? [{ actorIndex, componentIndex, actorId: actor.id, componentId: component.id, properties: component.properties, session: null, frame: undefined }] : []));
      for (const sculpt of current.sculpts) {
        // The scene document is fixed for the stroke and `apply` re-poses the actor from it, so the transform is constant within an event.
        if (sculpt.frame === undefined) sculpt.frame = landscapeFrame(sculpt.actorId, sculpt.componentId);
        if (!sculpt.frame) continue;
        const local = Vector3.TransformCoordinates(point, sculpt.frame.inverse);
        sculpt.session ??= new LandscapeSculptSession(sculpt.properties);
        sculpt.session.dab(local.x, local.z, {
          ...state.landscapeBrush, tool: state.landscapeTool as LandscapeBrush["tool"], radius: state.landscapeBrush.radius / sculpt.frame.scale,
        });
      }
    } else if (state.foliageTool === "erase") {
      // `next` tracks which components remain; their surviving instances live in the sessions until `settle`.
      const erasing = current.erasing ??= new Map();
      current.next = { ...current.next, actors: current.next.actors.flatMap((actor) => {
        if (actor.locked || !actor.visible) return [actor];
        const components = actor.components.flatMap((component) => {
          if (component.classId !== "FoliageComponent") return [component];
          let session = erasing.get(component);
          if (session === undefined) {
            const root = handle.editor?.sync.meshForComponent(actor.id, component.id);
            // A component whose stored instances could not be read is never rewritten from its empty result.
            session = root && !parseFoliageProperties(component.properties).unreadable
              ? new FoliageEraseSession(component.properties, root.computeWorldMatrix(true)) : null;
            erasing.set(component, session);
          }
          if (!session) return [component];
          session.erase(point, state.foliageBrush.radius);
          return session.empty ? [] : [component];
        });
        return components.length || current.next.actors.some((child) => child.parentId === actor.id)
          ? [{ ...actor, components }] : actor.components.length ? [] : [actor];
      }) };
    } else owe(current, point);
    // Foliage is published once on release; the footprint previews placement without repeatedly decoding models.
    if (state.mode === "landscape") current.unshown = true;
  };
  const landscapeFrame = (actorId: string, componentId: string): LandscapeFrame | null => {
    const root = handle.editor?.sync.meshForComponent(actorId, componentId);
    if (!root) return null;
    const world = root.computeWorldMatrix(true);
    const scale = new Vector3(); world.decompose(scale);
    return { inverse: Matrix.Invert(world), scale: Math.max(0.001, Math.abs(scale.x), Math.abs(scale.z)) };
  };
  /** Uploads the sculpted typed arrays straight into the viewport chunks once per pointer event (zero base64 or full scene sync during a drag). */
  const show = (current: Stroke) => {
    if (!current.unshown) return;
    current.unshown = false;
    const sculpts = current.sculpts ?? [];
    for (const sculpt of sculpts) {
      sculpt.frame = undefined;
      if (!sculpt.session) continue;
      const root = handle.editor?.sync.meshForComponent(sculpt.actorId, sculpt.componentId);
      if (root) updateLandscapeMesh(root, sculpt.session.liveProperties(), undefined, { dirtyRegion: sculpt.session.takeDirtyRegion() });
    }
    handle.scheduler.invalidate("manual");
  };
  /** Encodes each sculpted landscape into compact HPLD serialized properties once on pointer-up. */
  const settleSculpt = (current: Stroke) => {
    const sculpts = current.sculpts;
    if (!sculpts || !sculpts.some((sculpt) => sculpt.session?.hasChanges)) return;
    current.next = {
      ...current.next,
      actors: current.next.actors.map((actor, actorIndex) => ({
        ...actor,
        components: actor.components.map((component, componentIndex) => {
          const session = sculpts.find((sculpt) => sculpt.actorIndex === actorIndex && sculpt.componentIndex === componentIndex)?.session;
          return session?.hasChanges ? { ...component, properties: { ...session.toSerializedProperties() } } : component;
        }),
      })),
    };
  };
  /** Gives the components that survived an erase stroke their remaining instances: nothing reads them while the stroke runs. */
  const settleErase = (current: Stroke) => {
    const erasing = current.erasing;
    if (!erasing) return;
    current.next = { ...current.next, actors: current.next.actors.map((actor) => ({ ...actor, components: actor.components.map((component) => {
      const session = erasing.get(component);
      return session ? { ...component, properties: { ...serializeFoliageProperties(session.snapshot()) } } : component;
    }) })) };
  };
  /** Gives the painted stroke an actor of its own, with its instances encoded once into the component's `HPFG` data. */
  const settlePaint = (current: Stroke, scene: SerializedScene) => {
    const { group } = current.state;
    if (!group || !current.plantedCount) return;
    let foliage: FoliageProperties = { groupId: group.id, batches: [] };
    for (const [model, transforms] of current.planted) foliage = appendFoliageInstances(foliage, model, transforms);
    current.next = { ...scene, actors: [...scene.actors, createActor(crypto.randomUUID(), `${group.name} Stroke`, {
      components: [{ id: crypto.randomUUID(), classId: "FoliageComponent", transform: identitySerializedTransform(), properties: { ...serializeFoliageProperties(foliage) } }],
    })] };
  };
  const finish = (cancel: boolean) => {
    const current = stroke; stroke = null;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    if (!current) return;
    if (canvas.hasPointerCapture(current.pointerId)) canvas.releasePointerCapture(current.pointerId);
    const latest = options.getState();
    // A painted stroke only adds an actor of its own, so it goes into the Scene as that stands now.
    const scene = paints(current.state) ? latest.scene : current.before;
    if (cancel || !scene || latest.scene !== scene || (!enabled(latest) && !current.released)) {
      if (latest.scene) handle.editor?.sync.apply(latest.scene);
      return;
    }
    settleSculpt(current);
    settlePaint(current, scene);
    if (current.next === current.before) return;
    settleErase(current);
    pending = true;
    void options.commit(current.next, scene).then((ok) => {
      if (!ok && options.getState().scene) handle.editor?.sync.apply(options.getState().scene!);
    }).catch((error: unknown) => {
      if (options.getState().scene) handle.editor?.sync.apply(options.getState().scene!);
      options.onError?.(error);
    }).finally(() => { pending = false; });
  };
  const consume = (event: PointerEvent) => { event.preventDefault(); event.stopImmediatePropagation(); };
  const down = (event: PointerEvent) => {
    settle();
    const state = options.getState();
    if (!enabled(state) || (event.pointerType === "mouse" && event.button !== 0)) return;
    consume(event); pointers.get(event.pointerId)?.();
    pointers.set(event.pointerId, watchPointerRelease(event, () => release(event.pointerId, true), canvas));
    if (pointers.size > 1) { finish(true); return; }
    // Painting starts from the document, which holds the last stroke; the other tools from what the viewport shows of it.
    if ((pending && !paints(state)) || !state.scene || (state.mode === "foliage" && state.foliageTool === "paint" && !state.group?.models.length)) return;
    const hit = pick(event, state); if (!hit?.pickedPoint) return;
    stroke = { pointerId: event.pointerId, before: state.scene, next: state.scene, state, last: hit.pickedPoint.clone(), occupied: null, sculpts: null, erasing: null, unshown: false, dabs: [], owed: [], planted: new Map(), plantedCount: 0, released: false, standing: null };
    canvas.setPointerCapture(event.pointerId);
    dab(stroke, hit.pickedPoint);
    plantOwed(stroke);
    show(stroke);
  };
  const move = (event: PointerEvent) => {
    const state = options.getState();
    if (!enabled(state)) { hideRing(); if (!stroke?.released) finish(true); return; }
    // The pick and the ring's rays see the same scene, so they share one set of verdicts.
    const surface = predicate(state);
    const hit = pick(event, state, surface);
    if (hit?.pickedPoint) showRing(hit.pickedPoint, hit.getNormal(true, true)?.normalize() ?? Vector3.Up(), state, surface);
    else hideRing();
    if (!stroke || stroke.released || stroke.pointerId !== event.pointerId) return;
    consume(event);
    if (state.scene !== stroke.before) { finish(true); return; }
    if (!hit?.pickedPoint) { stroke.last = null; return; }
    const step = Math.max(MIN_DAB_STEP, radiusOf(state) * 0.2);
    const start = stroke.last ?? hit.pickedPoint;
    const distance = Vector3.Distance(start, hit.pickedPoint);
    const count = Math.min(128, Math.floor(distance / step));
    if (!stroke.last) dab(stroke, hit.pickedPoint);
    for (let i = 1; i <= count; i++) dab(stroke, Vector3.Lerp(start, hit.pickedPoint, Math.min(1, i * step / distance)));
    plantOwed(stroke);
    show(stroke);
    if (count || !stroke.last) stroke.last = hit.pickedPoint.clone();
  };
  const up = (event: PointerEvent) => {
    if (release(event.pointerId, event.type !== "pointerup")) consume(event);
  };
  const release = (pointerId: number, cancel: boolean) => {
    const stop = pointers.get(pointerId);
    if (!stop) return false;
    stop(); pointers.delete(pointerId);
    if (stroke?.pointerId === pointerId && !stroke.released) {
      if (!cancel && enabled(options.getState())) fill(stroke, { until: performance.now() + RELEASE_MS });
      // What only the widest strokes are still owed then comes in the next frames, or with the next input (`settle`).
      if (cancel || !stroke.owed.length) finish(cancel);
      else { stroke.released = true; frame ??= requestAnimationFrame(nextTurn); }
    }
    return true;
  };
  const key = (event: KeyboardEvent) => {
    // In the document before a shortcut acts on it: Undo takes the stroke back, Play draws it.
    if (stroke?.released) settle();
    else if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z")) finish(true);
  };
  const hidden = () => { if (document.hidden) settle(); };
  const leave = () => { if (!stroke) hideRing(); };
  canvas.addEventListener("pointerdown", down, true); canvas.addEventListener("pointermove", move, true);
  canvas.addEventListener("pointerup", up, true); canvas.addEventListener("pointercancel", up, true);
  canvas.addEventListener("lostpointercapture", up, true); canvas.addEventListener("pointerleave", leave);
  window.addEventListener("keydown", key, true);
  // A press anywhere else, such as on Undo, Play or a tab's Close, and a window no frame comes to.
  window.addEventListener("pointerdown", settle, true);
  window.addEventListener("blur", settle);
  document.addEventListener("visibilitychange", hidden);
  return () => {
    settle();
    finish(true); hideRing();
    for (const stop of pointers.values()) stop();
    pointers.clear();
    canvas.removeEventListener("pointerdown", down, true); canvas.removeEventListener("pointermove", move, true);
    canvas.removeEventListener("pointerup", up, true); canvas.removeEventListener("pointercancel", up, true);
    canvas.removeEventListener("lostpointercapture", up, true); canvas.removeEventListener("pointerleave", leave);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("pointerdown", settle, true);
    window.removeEventListener("blur", settle);
    document.removeEventListener("visibilitychange", hidden);
  };
}
