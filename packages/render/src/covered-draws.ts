import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Observable } from "@babylonjs/core/Misc/observable";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import type { RenderingGroup } from "@babylonjs/core/Rendering/renderingGroup";
import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { CoverInputs } from "./cover-inputs";
import { drawAreaOf, intersectArea, setDrawArea, type TargetArea } from "./draw-area";
import { endSortedPass, forgetWholePass, isPresortedPass, isRetiredQueueEntry, noteWholePass, renderOpaque, sceneDrawBatcher, type PassEnding } from "./draw-batching";
import { FrameMap } from "@haptic/core";
import { isSorted2DVisual, planeDepth, sceneCoverPlanner, SpriteCoverPlan, type DrawnCoverPlan } from "./sprite-cover-order";
import { isWaterSurfaceMesh } from "./water-mesh-surface";
import { worldDebugOff } from "./world-debug";

/**
 * Draws the see-through Sprites and Tilemaps an opaque one covers (`sprite-cover-order.ts`) right after the cut-out
 * visuals: a rendering group's alpha-tested queue draws as it is, then, in the plan's order, the covered ones blended and
 * each opaque one over them once more, clipped to their cut. So an opaque visual keeps its place before the particles and
 * everything that blends, and only the see-through ones the plan moves come before those. A particle system that lies
 * farther away than one of them goes before it, or it would show over it, and so does the editor's grid; one at its
 * Z-Order or nearer shows over it.
 *
 * Every visual keeps its place:
 * - on a frame without a covered one, and in a view at an angle;
 * - in a view whose blended visuals draw in a pass of their own (decals, a Material that reads the scene's depth, the
 *   water's scene copy), which reads what the objects pass left: a covered visual has to blend after that;
 * - in a group that draws water, whose surface needs the finished scene behind it;
 * - in a view of batched sprites that is not the one their plan is made for (a capture, a mirror).
 */

/** Babylon 9.40's queues of one rendering group, filled before its manager draws. */
interface GroupQueues {
  _empty: boolean;
  _alphaTestSubMeshes: SmartArray<SubMesh>;
  _transparentSubMeshes: SmartArray<SubMesh>;
  _particleSystems: SmartArray<IParticleSystem>;
}
type RendererInternals = { _renderingManager: { _renderingGroups: (RenderingGroup | undefined)[]; maintainStateBetweenFrames: boolean }; customRenderFunction?: unknown };
type EngineInternals = { _recordedDrawReferencesEpoch: number };

/** How an objects pass draws blended submeshes: its `TransparentDepthPrePass`. */
export interface BlendedDraws {
  /** Names the group whose blended submeshes `drawOne` draws next. */
  setGroup(group: RenderingGroup | undefined): void;
  drawOne(subMesh: SubMesh): void;
  /** Sorts `list`'s live entries as the group draws them, in place. */
  sort(list: SmartArray<SubMesh>, group: RenderingGroup | undefined): void;
}

/** An unsorted visual's `alphaIndex` below this (the editor's grid) has it draw before every sorted one. */
const UNSORTED_LIMIT = 2 ** 35;

const isSeeThroughSorted = (list: SmartArray<SubMesh>): boolean => {
  for (let index = 0; index < list.length; index += 1) if (isSorted2DVisual(list.data[index]!.getMesh())) return true;
  return false;
};

const scratchViewport = new Viewport(0, 0, 1, 1);

/** What one rendering group draws last in its alpha-tested queue. Kept between frames, so that a frame allocates nothing. */
class GroupEnding implements PassEnding {
  armed = false;
  readonly group: RenderingGroup;
  /** The draws in order: each a submesh, blended or not, or a particle system. */
  private readonly subMeshes: (SubMesh | null)[] = [];
  private readonly systems: (IParticleSystem | null)[] = [];
  private readonly blends: boolean[] = [];
  /** The cut each is clipped to, -1 for none. */
  private readonly cuts: number[] = [];
  private count = 0;
  /** What the next call of a batcher draws; holds no submesh between them. */
  private readonly run: (SubMesh | null)[] = [];
  private readonly area: TargetArea = { x: 0, y: 0, width: 0, height: 0 };
  private readonly owner: CoveredDraws;
  /** The plan these are of: its cuts, and which of the queue's entries draw here instead. */
  private plan: DrawnCoverPlan | null = null;

  constructor(owner: CoveredDraws, group: RenderingGroup) {
    this.owner = owner;
    this.group = group;
  }

  begin(plan: DrawnCoverPlan): void {
    this.end();
    this.plan = plan;
  }

  add(subMesh: SubMesh | null, system: IParticleSystem | null, blends: boolean, cut: number): void {
    const at = this.count++;
    this.cuts[at] = cut;
    this.subMeshes[at] = subMesh;
    this.systems[at] = system;
    this.blends[at] = blends;
  }

  take(list: SmartArray<SubMesh>): void {
    const plan = this.plan!, { index: groupId } = this.group;
    let kept = 0;
    for (let index = 0; index < list.length; index += 1) {
      const rank = plan.rankOf(list.data[index]!.getMesh(), groupId);
      // A batch that covers with all it has draws once, after what it covers.
      if (rank < 0 || plan.drawCuts[rank]! >= 0) list.data[kept++] = list.data[index]!;
    }
    list.length = kept;
  }

  draw(): void {
    const { scene, blended } = this.owner, engine = scene.getEngine(), batcher = sceneDrawBatcher(scene), { run } = this;
    blended.setGroup(this.group);
    for (let from = 0; from < this.count;) {
      const system = this.systems[from], blends = this.blends[from]!, cut = this.cuts[from]!;
      let to = from + 1;
      if (system) this.owner.drawSystem(system);
      else {
        while (to < this.count && !this.systems[to] && this.blends[to] === blends && this.cuts[to] === cut) to += 1;
        const drawOne = blends ? blended.drawOne : renderOpaque;
        // A blended draw leaves its blending on, and with it no depth written.
        if (!blends) engine.setAlphaMode(Constants.ALPHA_DISABLE);
        let runs = 0;
        const outer = drawAreaOf(engine), shown = cut < 0 || this.pixelsOf(cut, outer);
        if (cut >= 0 && shown) setDrawArea(engine, this.area);
        for (let index = from; shown && index < to; index += 1) {
          const subMesh = this.subMeshes[index]!;
          if (isRetiredQueueEntry(subMesh)) continue;
          if (batcher) run[runs++] = subMesh;
          else drawOne(subMesh);
        }
        if (runs > 0) batcher!.draw(run as SubMesh[], runs, blends, drawOne);
        for (let index = 0; index < runs; index += 1) run[index] = null;
        if (cut >= 0 && shown) setDrawArea(engine, outer);
      }
      from = to;
    }
    engine.setAlphaMode(Constants.ALPHA_DISABLE);
    this.end();
  }

  /** Writes a cut, rounded out to whole pixels, into `area`; false when `outer`, what the pass shades, leaves none of it. */
  private pixelsOf(cut: number, outer: TargetArea | null): boolean {
    const { scene } = this.owner, engine = scene.getEngine(), camera = scene.activeCamera, { cuts } = this.plan!;
    if (!camera) return false;
    camera.viewport.toGlobalToRef(engine.getRenderWidth(), engine.getRenderHeight(), scratchViewport);
    const { x, y, width, height } = scratchViewport;
    return intersectArea(outer, Math.floor(x + cuts[cut * 4]! * width), Math.floor(y + cuts[cut * 4 + 1]! * height),
      Math.ceil(x + cuts[cut * 4 + 2]! * width), Math.ceil(y + cuts[cut * 4 + 3]! * height), this.area);
  }

  /** Holds no submesh and no system between frames. */
  end(): void {
    for (let index = 0; index < this.count; index += 1) this.subMeshes[index] = this.systems[index] = null;
    this.count = 0;
    this.plan = null;
  }
}

class CoveredDraws {
  readonly scene: Scene;
  readonly blended: BlendedDraws;
  private readonly renderer: ObjectRenderer;
  private own: SpriteCoverPlan | null = null;
  /** What `own` was made of, and whether it has anything to draw. */
  private readonly inputs = new CoverInputs();
  private covers = false;
  private readonly endings: (GroupEnding | undefined)[] = [];
  /** The queue entries of each mesh of the plan, in queue order: where its first is, the last, and the next of each entry. */
  private readonly first = new FrameMap<AbstractMesh, number>();
  private last = new Int32Array(32);
  private next = new Int32Array(32);
  private readonly entries: (SubMesh | null)[] = [];
  private entryCount = 0;

  constructor(scene: Scene, renderer: ObjectRenderer, blended: BlendedDraws) {
    this.scene = scene;
    this.renderer = renderer;
    this.blended = blended;
  }

  readonly arrange = (): void => {
    const { scene, renderer } = this;
    const { _renderingManager: manager, customRenderFunction } = renderer as unknown as RendererInternals, groups = manager._renderingGroups;
    for (let index = 0; index < groups.length; index += 1) {
      const queues = groups[index] as unknown as GroupQueues | undefined;
      if (!queues) continue;
      forgetWholePass(queues._transparentSubMeshes);
      const ending = this.endings[index];
      if (ending) ending.armed = false;
    }
    if (!renderer.renderAlphaTestMeshes || !renderer.renderTransparentMeshes || customRenderFunction || manager.maintainStateBetweenFrames ||
      scene._activeMeshesFrozen || scene.useOrderIndependentTransparency || worldDebugOff(scene, "spriteorder")) return;
    const camera = scene.activeCamera, planner = sceneCoverPlanner(scene), plan = camera && planner ? planner(camera) : this.plan(groups, camera);
    if (!plan || plan.drawCount === 0) return;
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index];
      if (group && !(group as unknown as GroupQueues)._empty) this.arrangeGroup(group, plan);
    }
  };

  /** The plan of a Scene without a planner (an editor viewport, a Scene Layer): of what the pass draws. */
  private plan(groups: readonly (RenderingGroup | undefined)[], camera: Camera | null): SpriteCoverPlan | null {
    let sorted = false;
    for (let index = 0; !sorted && index < groups.length; index += 1) {
      const queues = groups[index] as unknown as GroupQueues | undefined;
      sorted = !!queues && !queues._empty && isSeeThroughSorted(queues._transparentSubMeshes);
    }
    if (!sorted || !camera) {
      this.own?.clear();
      this.inputs.forget();
      return null;
    }
    const plan = this.own ??= new SpriteCoverPlan(), { inputs } = this;
    inputs.begin(camera);
    for (let index = 0; index < groups.length; index += 1) {
      const queues = groups[index] as unknown as GroupQueues | undefined;
      if (!queues || queues._empty) continue;
      watchSorted(inputs, queues._transparentSubMeshes, BLENDS);
      watchSorted(inputs, queues._alphaTestSubMeshes, COVERS);
    }
    if (!inputs.end()) this.covers = this.make(plan, groups, camera);
    return this.covers ? plan : null;
  }

  /** Makes `plan` afresh; false when nothing is covered. */
  private make(plan: SpriteCoverPlan, groups: readonly (RenderingGroup | undefined)[], camera: Camera): boolean {
    if (!plan.begin(camera)) return false;
    for (let index = 0; index < groups.length; index += 1) {
      const queues = groups[index] as unknown as GroupQueues | undefined;
      if (queues && !queues._empty) addSorted(plan, queues._transparentSubMeshes, true);
    }
    if (!plan.seal()) return false;
    for (let index = 0; index < groups.length; index += 1) {
      const queues = groups[index] as unknown as GroupQueues | undefined;
      if (!queues || queues._empty) continue;
      addSorted(plan, queues._alphaTestSubMeshes, false);
    }
    if (!plan.solve()) return false;
    for (let index = 0; index < plan.orderCount; index += 1) plan.draw(plan.order[index]!.mesh!, plan.order[index]!);
    return true;
  }

  private arrangeGroup(group: RenderingGroup, plan: DrawnCoverPlan): void {
    const queues = group as unknown as GroupQueues, { _alphaTestSubMeshes: cutouts, _transparentSubMeshes: blended } = queues;
    const id = group.index;
    let moves = false;
    for (let index = 0; index < blended.length; index += 1) {
      const mesh = blended.data[index]!.getMesh();
      if (isWaterSurfaceMesh(mesh)) return;
      moves ||= plan.rankOf(mesh, id) >= 0;
    }
    if (!moves || cutouts.length === 0) return;
    if (sceneDrawBatcher(this.scene)) this.noteWhole(group, blended);
    this.first.clear();
    this.entryCount = 0;
    this.enter(cutouts, plan, id);
    this.enter(blended, plan, id);
    // Where this view draws nothing over them (the covers are hidden from it), they keep their places among the blended visuals.
    let covers = false;
    for (let rank = 0; !covers && rank < plan.drawCount; rank += 1) {
      covers = plan.drawGroups[rank] === id && !plan.drawBlends[rank] && (plan.drawCopies[rank]! || this.first.has(plan.drawMeshes[rank]!));
    }
    const ending = this.endingOf(group);
    ending.begin(plan);
    let depth = Number.POSITIVE_INFINITY;
    for (let rank = 0; covers && rank < plan.drawCount; rank += 1) {
      if (plan.drawGroups[rank] !== id) continue;
      const mesh = plan.drawMeshes[rank]!, blends = plan.drawBlends[rank]!, cut = plan.drawCuts[rank]!;
      if (plan.drawCopies[rank]) {
        ending.add(mesh.subMeshes[0]!, null, false, cut);
        continue;
      }
      const first = this.first.get(mesh) ?? -1;
      if (blends && first >= 0 && plan.drawDepths[rank]! < depth) this.putBehind(ending, queues, (depth = plan.drawDepths[rank]!));
      for (let entry = first; entry >= 0; entry = this.next[entry]!) ending.add(this.entries[entry]!, null, blends, cut);
    }
    for (let entry = 0; entry < this.entryCount; entry += 1) this.entries[entry] = null;
    if (!covers) return;
    let kept = 0;
    for (let index = 0; index < blended.length; index += 1) {
      const subMesh = blended.data[index] as SubMesh | null;
      if (subMesh && plan.rankOf(subMesh.getMesh(), id) < 0) blended.data[kept++] = subMesh;
    }
    blended.length = kept;
    ending.armed = true;
    endSortedPass(cutouts, ending);
  }

  /** Draws next what lies farther away than a visual at `depth`, which would otherwise show over it. */
  private putBehind(ending: GroupEnding, queues: GroupQueues, depth: number): void {
    const camera = this.scene.activeCamera, { _transparentSubMeshes: blended, _particleSystems: systems } = queues;
    for (let index = 0; index < blended.length; index += 1) {
      const subMesh = blended.data[index] as SubMesh | null, mesh = subMesh?.getMesh();
      if (!mesh || !(mesh.alphaIndex < UNSORTED_LIMIT) || isSorted2DVisual(mesh)) continue;
      if (!((planeDepth(mesh.getWorldMatrix().m[14]!, camera) ?? Number.NEGATIVE_INFINITY) > depth)) continue;
      ending.add(subMesh, null, true, -1);
      (blended.data as (SubMesh | null)[])[index] = null;
    }
    if (!this.renderer.renderParticles) return;
    let kept = 0;
    for (let index = 0; index < systems.length; index += 1) {
      const system = systems.data[index]!, { emitter } = system;
      const z = !emitter ? Number.NaN : "position" in emitter ? emitter.getAbsolutePosition().z : emitter.z;
      if ((planeDepth(z, camera) ?? Number.NEGATIVE_INFINITY) > depth) ending.add(null, system, true, -1);
      else systems.data[kept++] = system;
    }
    systems.length = kept;
  }

  private endingOf(group: RenderingGroup): GroupEnding {
    const ending = this.endings[group.index];
    return ending?.group === group ? ending : (this.endings[group.index] = new GroupEnding(this, group));
  }

  /** Keeps the entries of `list` whose mesh is one of the plan's draws of group `id`. */
  private enter(list: SmartArray<SubMesh>, plan: DrawnCoverPlan, id: number): void {
    for (let index = 0; index < list.length; index += 1) {
      const subMesh = list.data[index]!, mesh = subMesh.getMesh();
      if (plan.rankOf(mesh, id) < 0) continue;
      const entry = this.entryCount++, first = this.first.get(mesh);
      if (entry === this.next.length) {
        const next = new Int32Array(entry * 2), last = new Int32Array(entry * 2);
        next.set(this.next);
        last.set(this.last);
        this.next = next;
        this.last = last;
      }
      this.entries[entry] = subMesh;
      this.next[entry] = -1;
      if (first === undefined) this.first.set(mesh, entry);
      else this.next[this.last[first]!] = entry;
      this.last[first ?? entry] = entry;
    }
  }

  /** A batching Scene's observer hears the blended queue as it would have drawn, whatever leaves it. */
  private noteWhole(group: RenderingGroup, blended: SmartArray<SubMesh>): void {
    if (!isPresortedPass(blended)) this.blended.sort(blended, group);
    noteWholePass(this.scene, blended, blended.data, blended.length);
  }

  /** Babylon 9.40's `RenderingGroup._renderParticles` for one system. */
  drawSystem(system: IParticleSystem): void {
    const { scene } = this, camera = scene.activeCamera, { emitter } = system, list = this.renderer.renderList;
    if (camera && (camera.layerMask & system.layerMask) === 0) return;
    this.notify(scene.onBeforeParticlesRenderingObservable);
    if (!emitter || !("position" in emitter) || !list || list.includes(emitter as AbstractMesh)) {
      scene._activeParticles.addCount(system.render(), false);
      // Its observers may have changed any Material in place: no reference to a draw before it holds for those after it.
      (scene.getEngine() as unknown as EngineInternals)._recordedDrawReferencesEpoch += 1;
    }
    this.notify(scene.onAfterParticlesRenderingObservable);
  }

  /** As `RenderingGroup._notifySceneObservers`. */
  private notify(observable: Observable<Scene>): void {
    if (!observable.hasObservers()) return;
    observable.notifyObservers(this.scene);
    (this.scene.getEngine() as unknown as EngineInternals)._recordedDrawReferencesEpoch += 1;
  }
}

const BLENDS = 2, COVERS = 1;

/** Gives `inputs` the sorted 2D visuals of `list`, as `addSorted` gives them to a plan. */
function watchSorted(inputs: CoverInputs, list: SmartArray<SubMesh>, does: number): void {
  let before: AbstractMesh | null = null;
  for (let index = 0; index < list.length; index += 1) {
    const mesh = list.data[index]!.getMesh();
    if (mesh === before || !isSorted2DVisual(mesh)) continue;
    before = mesh;
    inputs.add(mesh, does);
  }
}

/** Gives `plan` the sorted 2D visuals of `list`, each once: the parts of one follow each other. */
function addSorted(plan: SpriteCoverPlan, list: SmartArray<SubMesh>, seeThrough: boolean): void {
  let before: AbstractMesh | null = null;
  for (let index = 0; index < list.length; index += 1) {
    const mesh = list.data[index]!.getMesh();
    if (mesh === before || !isSorted2DVisual(mesh)) continue;
    before = mesh;
    if (seeThrough) plan.addSeeThroughMesh(mesh);
    else plan.addOpaqueMesh(mesh);
  }
}

/** Draws `renderer`'s covered see-through visuals under what covers them, its blended submeshes as `blended` draws them. */
export function drawCoveredInOrder(scene: Scene, renderer: ObjectRenderer, blended: BlendedDraws): void {
  const covered = new CoveredDraws(scene, renderer, blended);
  renderer.onBeforeRenderingManagerRenderObservable.add(covered.arrange);
}
