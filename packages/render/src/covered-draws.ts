import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import type { RenderingGroup } from "@babylonjs/core/Rendering/renderingGroup";
import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { endSortedPass, forgetWholePass, isPresortedPass, isRetiredQueueEntry, noteWholePass, renderOpaque, sceneDrawBatcher } from "./draw-batching";
import { isSorted2DVisual, planeDepth, sceneCoverPlan, SpriteCoverPlan } from "./sprite-cover-order";
import { isWaterSurfaceMesh } from "./water-mesh-surface";

/**
 * Draws the see-through Sprites and Tilemaps an opaque one covers (`sprite-cover-order.ts`) among the cut-out visuals:
 * the alpha-tested queue of a rendering group first draws what keeps its place, then, in the plan's order, the covered
 * ones blended and each opaque one over them. So an opaque visual keeps its place before the particles, decals, the
 * water's scene copy and everything that blends, and only the covered ones come before those. A particle system (and the
 * editor's grid) that lies behind one of them goes before it, or it would show over it.
 *
 * Nothing moves on a frame without a covered visual, in a view at an angle, or in a group that draws water, whose
 * surface needs the finished scene behind it.
 */

/** Babylon 9.40's queues of one rendering group, filled before its manager draws. */
interface GroupQueues {
  _empty: boolean;
  _alphaTestSubMeshes: SmartArray<SubMesh>;
  _transparentSubMeshes: SmartArray<SubMesh>;
  _particleSystems: SmartArray<IParticleSystem>;
  _alphaTestSortCompareFn: ((a: SubMesh, b: SubMesh) => number) | null;
}
type RendererInternals = { _renderingManager: { _renderingGroups: (RenderingGroup | undefined)[]; maintainStateBetweenFrames: boolean } };

/** How an objects pass draws blended submeshes: its `TransparentDepthPrePass`. */
export interface BlendedDraws {
  /** Names the group whose blended submeshes `drawOne` draws next. */
  setGroup(group: RenderingGroup | undefined): void;
  drawOne(subMesh: SubMesh): void;
  /** Sorts `list`'s live entries as the group draws them, in place. */
  sort(list: SmartArray<SubMesh>, group: RenderingGroup | undefined): void;
}

/** One draw of the group's ending: a submesh, blended or not, or a particle system behind one. */
interface EndingDraw {
  subMesh: SubMesh | null;
  system: IParticleSystem | null;
  blended: boolean;
  rank: number;
  /** How far a blended draw is (`planeDepth`); what lies behind it goes before it. Infinite for an opaque one. */
  depth: number;
}

/**
 * What the last objects pass of a Scene whose blended visuals draw in a pass of their own (projected decals, the water's
 * scene copy) drew of them already: that pass, the view's next one, leaves them out.
 */
const drawnEarly = new WeakMap<Scene, { by: ObjectRenderer; camera: Camera | null; frame: number; draws: Set<SubMesh> }>();

/** An unsorted visual's `alphaIndex` below this (the editor's grid) has it draw before every sorted one. */
const UNSORTED_LIMIT = 2 ** 35;

class CoveredDraws {
  private readonly own = new SpriteCoverPlan();
  private readonly scene: Scene;
  private readonly renderer: ObjectRenderer;
  private readonly blended: BlendedDraws;

  constructor(scene: Scene, renderer: ObjectRenderer, blended: BlendedDraws) {
    this.scene = scene;
    this.renderer = renderer;
    this.blended = blended;
  }

  readonly arrange = (): void => {
    const { scene, renderer } = this;
    const groups = (renderer as unknown as RendererInternals)._renderingManager;
    const camera = scene.activeCamera, early = drawnEarly.get(scene);
    if (early) {
      drawnEarly.delete(scene);
      if (early.by !== renderer && early.camera === camera && early.frame === scene.getEngine().frameId) {
        for (const group of groups._renderingGroups) if (group) drop((group as unknown as GroupQueues)._transparentSubMeshes, early.draws);
      }
    }
    const hooks = renderer as unknown as { customRenderFunction?: unknown };
    if (!renderer.renderAlphaTestMeshes || hooks.customRenderFunction || groups.maintainStateBetweenFrames || scene._activeMeshesFrozen ||
      scene.useOrderIndependentTransparency) return;
    for (const group of groups._renderingGroups) {
      if (!group) continue;
      const queues = group as unknown as GroupQueues;
      forgetWholePass(queues._alphaTestSubMeshes);
      forgetWholePass(queues._transparentSubMeshes);
      endSortedPass(queues._alphaTestSubMeshes, null);
      if (!queues._empty && queues._alphaTestSubMeshes.length > 0 && queues._transparentSubMeshes.length > 0) this.arrangeGroup(group, queues, camera);
    }
  };

  private arrangeGroup(group: RenderingGroup, queues: GroupQueues, camera: Camera | null): void {
    const { _alphaTestSubMeshes: cutouts, _transparentSubMeshes: blended } = queues;
    const { ranks } = sceneCoverPlan(this.scene) ?? this.plan(cutouts, blended, camera);
    if (ranks.size === 0) return;
    const draws: EndingDraw[] = [];
    const covering = new Set<SubMesh>();
    let last = -1;
    for (let index = 0; index < cutouts.length; index += 1) {
      const subMesh = cutouts.data[index]!, rank = ranks.get(subMesh.getMesh());
      if (rank === undefined) continue;
      draws.push({ subMesh, system: null, blended: false, rank, depth: Number.POSITIVE_INFINITY });
      covering.add(subMesh);
      last = Math.max(last, rank);
    }
    const covered = new Set<SubMesh>();
    for (let index = 0; index < blended.length; index += 1) {
      const subMesh = blended.data[index]!, mesh = subMesh.getMesh(), rank = ranks.get(mesh);
      if (isWaterSurfaceMesh(mesh)) return;
      // One that nothing draws over in this view keeps its place among the blended visuals.
      if (rank === undefined || rank > last) continue;
      const depth = planeDepth(mesh.getBoundingInfo().boundingBox.maximumWorld.z, camera);
      if (depth === undefined) return;
      draws.push({ subMesh, system: null, blended: true, rank, depth });
      covered.add(subMesh);
    }
    if (covered.size === 0) return;
    draws.sort((a, b) => a.rank - b.rank);
    if (sceneDrawBatcher(this.scene)) this.noteWhole(group, queues);
    this.putBehind(draws, queues, camera, covered);
    drop(blended, covered);
    if (!this.renderer.renderTransparentMeshes) {
      const early = drawnEarly.get(this.scene) ?? { by: this.renderer, camera, frame: this.scene.getEngine().frameId, draws: new Set<SubMesh>() };
      for (const subMesh of covered) early.draws.add(subMesh);
      drawnEarly.set(this.scene, early);
    }
    endSortedPass(cutouts, (drawRest) => this.draw(group, cutouts, draws, covering, drawRest));
  }

  /** The plan of a Scene that makes none before its cull (an editor viewport, a Scene Layer): of what the pass draws. */
  private plan(cutouts: SmartArray<SubMesh>, blended: SmartArray<SubMesh>, camera: Camera | null): SpriteCoverPlan {
    const plan = this.own;
    plan.clear();
    let sorted = false;
    for (let index = 0; !sorted && index < blended.length; index += 1) sorted = isSorted2DVisual(blended.data[index]!.getMesh());
    if (!sorted || !plan.begin(camera)) return plan;
    for (let index = 0; index < blended.length; index += 1) {
      const mesh = blended.data[index]!.getMesh();
      if (isSorted2DVisual(mesh)) plan.addMesh(mesh, true);
    }
    for (let index = 0; index < cutouts.length; index += 1) {
      const mesh = cutouts.data[index]!.getMesh();
      if (isSorted2DVisual(mesh)) plan.addMesh(mesh, false);
    }
    if (plan.findCovered()) plan.rank();
    return plan;
  }

  /** Moves what would otherwise draw over a covered visual from behind to just before the first one nearer than it. */
  private putBehind(draws: EndingDraw[], queues: GroupQueues, camera: Camera | null, covered: Set<SubMesh>): void {
    const put = (subMesh: SubMesh | null, system: IParticleSystem | null, z: number): boolean => {
      const depth = planeDepth(z, camera) ?? Number.NEGATIVE_INFINITY;
      const at = draws.findIndex((draw) => draw.depth < depth);
      if (at >= 0) draws.splice(at, 0, { subMesh, system, blended: true, rank: draws[at]!.rank, depth });
      return at >= 0;
    };
    const { _transparentSubMeshes: blended, _particleSystems: systems } = queues;
    for (let index = 0; index < blended.length; index += 1) {
      const subMesh = blended.data[index]!, mesh = subMesh.getMesh();
      if (isSorted2DVisual(mesh) || !(mesh.alphaIndex < UNSORTED_LIMIT)) continue;
      if (put(subMesh, null, mesh.getWorldMatrix().m[14]!)) covered.add(subMesh);
    }
    let kept = 0;
    for (let index = 0; index < systems.length; index += 1) {
      const system = systems.data[index]!, emitter = system.emitter;
      if (!emitter || !put(null, system, "position" in emitter ? emitter.getAbsolutePosition().z : emitter.z)) systems.data[kept++] = system;
    }
    systems.length = kept;
  }

  /** A batching Scene's observer hears both queues as they would have drawn, in order, whatever moves between them. */
  private noteWhole(group: RenderingGroup, queues: GroupQueues): void {
    const { scene } = this;
    const { _alphaTestSubMeshes: cutouts, _transparentSubMeshes: blended } = queues;
    if (!isPresortedPass(blended)) this.blended.sort(blended, group);
    if (!isPresortedPass(cutouts) && queues._alphaTestSortCompareFn) {
      const sorted = cutouts.data.slice(0, cutouts.length).sort(queues._alphaTestSortCompareFn);
      for (let index = 0; index < sorted.length; index += 1) cutouts.data[index] = sorted[index]!;
    }
    noteWholePass(scene, cutouts, cutouts.data, cutouts.length);
    noteWholePass(scene, blended, blended.data, blended.length);
  }

  private draw(group: RenderingGroup, cutouts: SmartArray<SubMesh>, draws: readonly EndingDraw[], covering: ReadonlySet<SubMesh>, drawRest: () => void): void {
    const engine = this.scene.getEngine();
    // Whatever else took a part out of the queue meanwhile (`material-scene-depth.ts`) draws it itself.
    const present = new Set<SubMesh>();
    for (let index = 0; index < cutouts.length; index += 1) if (covering.has(cutouts.data[index]!)) present.add(cutouts.data[index]!);
    drop(cutouts, present);
    drawRest();
    const blended = this.blended, batcher = sceneDrawBatcher(this.scene);
    blended.setGroup(group);
    const live = draws.filter(({ subMesh, blended }) => !subMesh || ((blended || present.has(subMesh)) && !isRetiredQueueEntry(subMesh)));
    for (let from = 0; from < live.length;) {
      const first = live[from]!;
      let to = from + 1;
      if (first.system) this.drawSystem(first.system);
      else {
        while (to < live.length && !live[to]!.system && live[to]!.blended === first.blended) to += 1;
        const run = live.slice(from, to).map(({ subMesh }) => subMesh!);
        const drawOne = first.blended ? blended.drawOne : renderOpaque;
        // A blended draw leaves its blending on, and with it no depth written.
        if (!first.blended) engine.setAlphaMode(Constants.ALPHA_DISABLE);
        if (batcher) batcher.draw(run, run.length, first.blended, drawOne);
        else for (const subMesh of run) drawOne(subMesh);
      }
      from = to;
    }
    engine.setAlphaMode(Constants.ALPHA_DISABLE);
  }

  /** Babylon 9.40's `RenderingGroup._renderParticles` for one system. */
  private drawSystem(system: IParticleSystem): void {
    const { scene } = this, camera = scene.activeCamera, emitter = system.emitter, list = this.renderer.renderList;
    if (camera && (camera.layerMask & system.layerMask) === 0) return;
    if (emitter && "position" in emitter && list && !list.includes(emitter)) return;
    scene.onBeforeParticlesRenderingObservable.notifyObservers(scene);
    scene._activeParticles.addCount(system.render(), false);
    scene.onAfterParticlesRenderingObservable.notifyObservers(scene);
  }
}

/** Takes `draws` out of `list`, whose others keep their order. */
function drop(list: SmartArray<SubMesh>, draws: ReadonlySet<SubMesh>): void {
  if (draws.size === 0) return;
  let kept = 0;
  for (let index = 0; index < list.length; index += 1) if (!draws.has(list.data[index]!)) list.data[kept++] = list.data[index]!;
  list.length = kept;
}

/** Draws `renderer`'s covered see-through visuals under what covers them, its blended submeshes as `blended` draws them. */
export function drawCoveredInOrder(scene: Scene, renderer: ObjectRenderer, blended: BlendedDraws): void {
  const covered = new CoveredDraws(scene, renderer, blended);
  renderer.onBeforeRenderingManagerRenderObservable.add(covered.arrange);
}
