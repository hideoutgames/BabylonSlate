import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { COMPILE_AHEAD_LIMIT, compileAheadBudget } from "./driver-compile";
import { effectDrawnOn } from "./first-draw-stats";
import { rehearsePick, releasePick } from "./gpu-object-id-picker";
import { hasMeshLatticeDeformer } from "./lattice-deformer-binding";
import { OutlineMaskRehearsal } from "./outline-mask-rehearsal";
import { isMirrorSurfaceMesh } from "./mirror-surface-state";
import { openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import type { SharedOutlineView } from "./shared-outline";
import { isWaterSurfaceMesh } from "./water-mesh-surface";

/**
 * One step of having a mesh draw in a selection pass before a selection asks for it: `waiting` for a program that
 * compiles (or a pass that is busy), `drew` a program for its first time, or `ready`, when there was nothing new to draw.
 */
export type Rehearsal = "waiting" | "drew" | "ready";

/** The most of a frame the warm-up spends on programs that are ready already. */
const STEP_BUDGET_MS = 2;
/** Steps a mesh may wait for its program: one that fails to link never gets ready, and its first tap says why. */
const MOST_WAITING_STEPS = 1200;

export interface SelectionWarmUpDiagnostics { settled: boolean; waiting: number; prepared: number }

export interface SelectionWarmUpContext {
  scene: Scene;
  /** The view's outlines, whose graph keeps the selection's targets while it outlines silhouettes. */
  outlines: SharedOutlineView;
  /** The meshes a selection can outline by their silhouette; none while the view outlines nothing. */
  outlined: () => ReadonlySet<AbstractMesh>;
  /** Has the gizmos' programs draw once in the view's next frames, at no size. */
  rehearseGizmos: () => void;
}

/**
 * What a selection draws for the first time, prepared while an editor viewport is left alone, so the first selection
 * costs what any other does: the pick pass and the programs it reads each Material through, the outline mask's program
 * for each, the outline's composition and the gizmos'. Compiles are asked for without waiting, as many at once as a
 * readiness probe asks (`COMPILE_AHEAD_LIMIT`), and at most one program is drawn for its first time per step, since that
 * draw can hold the thread (`FIRST_DRAWS_PER_FRAME`).
 *
 * One mesh stands for all that draw with the same Material and vertex layout: the others find its programs in the
 * Engine's cache. It keeps them until it goes or its Material changes, and another then takes its place.
 *
 * The view calls `step` after a frame it drew while nothing asks for it: never while it loads, a pointer is down, the
 * camera moves or a game plays. With nothing left to prepare a step reads two flags.
 */
export class SelectionWarmUp {
  private readonly context: SelectionWarmUpContext;
  private readonly changes: RenderChangeReader;
  /** Meshes to look at: new ones, and ones whose Material, geometry or visibility changed. */
  private readonly unseen = new Set<AbstractMesh>();
  private readonly standIns = new Map<string, AbstractMesh>();
  private readonly keys = new Map<AbstractMesh, string>();
  private readonly waiting: Array<{ mesh: AbstractMesh; pass: "pick" | "outline"; steps: number }> = [];
  private mask: OutlineMaskRehearsal | undefined;
  private outlined: ReadonlySet<AbstractMesh> | undefined;
  private started = false;
  /** Every mesh is to be looked at again: a stand-in went, or changes were lost. */
  private again = false;
  private disposed = false;
  /** Programs drawn since the graphics context was restored, which lost every program the Engine had drawn before. */
  private redrawn: WeakSet<Effect> | undefined;
  private readonly detach: () => void;

  constructor(context: SelectionWarmUpContext) {
    this.context = context;
    const { scene } = context;
    this.changes = openRenderChangeReader(scene, RenderChange.Material | RenderChange.Geometry | RenderChange.Visibility | RenderChange.Enabled);
    const added = scene.onNewMeshAddedObservable.add((mesh) => { this.unseen.add(mesh); });
    const removed = scene.onMeshRemovedObservable.add((mesh) => this.forget(mesh));
    this.detach = () => {
      scene.onNewMeshAddedObservable.remove(added);
      scene.onMeshRemovedObservable.remove(removed);
    };
  }

  /** Whether it has taken its first step since it was made or released. */
  get begun(): boolean { return this.started; }

  /** Whether nothing is left to prepare. */
  get settled(): boolean {
    return this.started && !this.again && this.unseen.size === 0 && this.waiting.length === 0 && !this.changes.pending() && !this.context.outlines.rehearsalAsked;
  }

  /** How far it is: `settled`, the programs still waited for, and the Material and vertex layout pairs prepared. */
  diagnostics(): SelectionWarmUpDiagnostics {
    return { settled: this.settled, waiting: this.waiting.length, prepared: this.standIns.size };
  }

  step(): void {
    const { scene } = this.context;
    const camera = scene.activeCamera;
    if (this.disposed || this.settled || !camera || scene.isDisposed) return;
    if (!this.started) this.start();
    if (!this.changes.drain((node) => { if (node instanceof AbstractMesh) this.unseen.add(node); })) this.again = true;
    if (this.again) this.lookAgain();
    const engine = scene.getEngine(), until = performance.now() + STEP_BUDGET_MS;
    this.look(until);
    this.rehearse(engine, camera, until);
  }

  /** Lets go of everything prepared, for a view whose resources go (a game takes the Engine); later steps prepare it again. */
  release(): void {
    this.mask?.dispose();
    this.mask = undefined;
    releasePick(this.context.scene);
    this.context.outlines.rehearsePasses(false);
    this.standIns.clear();
    this.keys.clear();
    this.unseen.clear();
    this.waiting.length = 0;
    this.outlined = undefined;
    this.started = false;
  }

  /** The graphics context came back without its programs: each compiles again and has its first draw to do again. */
  contextRestored(): void {
    this.release();
    this.redrawn = new WeakSet();
  }

  dispose(): void {
    if (this.disposed) return;
    this.release();
    this.disposed = true;
    this.detach();
    this.changes.dispose();
  }

  private start(): void {
    this.started = true;
    this.context.outlines.rehearsePasses(true);
    this.context.rehearseGizmos();
    this.again = true;
  }

  /** Looks at every mesh, those in view first: what is tapped next is among them. */
  private lookAgain(): void {
    this.again = false;
    const { scene } = this.context, active = scene.getActiveMeshes();
    for (let index = 0; index < active.length; index += 1) this.unseen.add(active.data[index]!);
    for (const mesh of scene.meshes) this.unseen.add(mesh);
  }

  /** Queues a stand-in for each Material and vertex layout not prepared yet. */
  private look(until: number): void {
    if (this.unseen.size === 0) return;
    this.mask?.prune();
    this.outlined = undefined;
    for (const mesh of this.unseen) {
      if (performance.now() > until) return;
      this.unseen.delete(mesh);
      const drawn = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
      if (!(drawn instanceof Mesh) || mesh.isDisposed() || !mesh.isEnabled() || !mesh.isVisible || mesh.getTotalVertices() === 0) continue;
      const key = programKey(drawn, mesh !== drawn), kept = this.keys.get(mesh);
      if (kept !== undefined && kept !== key) this.forget(mesh);
      const picked = mesh.isPickable, outlined = (this.outlined ??= this.context.outlined()).has(mesh);
      // Its source takes the identity stream now, with every other: each that takes it stales the whole Scene's readiness.
      if (outlined && mesh !== drawn) this.context.outlines.owner.prepareRenderSource(drawn);
      if (this.standIns.has(key)) continue;
      if (!picked && !outlined) continue;
      this.standIns.set(key, mesh);
      this.keys.set(mesh, key);
      if (picked) this.waiting.push({ mesh, pass: "pick", steps: 0 });
      if (outlined) this.waiting.push({ mesh, pass: "outline", steps: 0 });
    }
  }

  /** Another mesh with `mesh`'s programs has to hold them now. */
  private forget(mesh: AbstractMesh): void {
    this.unseen.delete(mesh);
    const key = this.keys.get(mesh);
    if (key === undefined) return;
    this.keys.delete(mesh);
    this.standIns.delete(key);
    for (let index = this.waiting.length - 1; index >= 0; index -= 1) if (this.waiting[index]!.mesh === mesh) this.waiting.splice(index, 1);
    this.again = true;
  }

  private rehearse(engine: AbstractEngine, camera: Camera, until: number): void {
    const isNew = (effect: Effect) => this.redrawn ? !this.redrawn.has(effect) && !!this.redrawn.add(effect) : !effectDrawnOn(engine, effect);
    let index = 0;
    while (index < this.waiting.length) {
      const entry = this.waiting[index]!;
      const outcome = entry.pass === "pick" ? rehearsePick(this.context.scene, entry.mesh, isNew) : this.rehearseOutline(entry.mesh, camera, isNew);
      if (outcome !== "waiting" || (entry.steps += 1) > MOST_WAITING_STEPS) this.waiting.splice(index, 1);
      else index += 1;
      if (outcome === "drew" || performance.now() > until) return;
      // What waits is built or compiles meanwhile, so a few go at once: no more than the driver takes compiles ahead.
      if (index >= COMPILE_AHEAD_LIMIT || (engine.getCaps().parallelShaderCompile && compileAheadBudget(engine) === 0)) return;
    }
  }

  private rehearseOutline(mesh: AbstractMesh, camera: Camera, isNew: (effect: Effect) => boolean): Rehearsal {
    // Show Outlines was turned off meanwhile: nothing is outlined.
    if (!this.context.outlines.plansGroup("selection")) return "ready";
    this.mask ??= new OutlineMaskRehearsal(this.context.scene, camera, this.context.outlines);
    return this.mask.rehearse(mesh, camera, isNew);
  }
}

/**
 * What decides which programs a mesh draws a selection pass with: its Material and what of its geometry shaders read.
 * An instance draws in `mesh`'s batch, with programs of its own. A mirror's and a body of water's also follow what they
 * reflect, so each stands for itself.
 */
function programKey(mesh: Mesh, instance: boolean): string {
  const morphs = mesh.morphTargetManager;
  if (isMirrorSurfaceMesh(mesh) || isWaterSurfaceMesh(mesh)) return `surface ${mesh.uniqueId}/${mesh.material?.uniqueId}/${instance}`;
  return [
    mesh.material?.uniqueId ?? "default", mesh.getVerticesDataKinds().join(), mesh.hasThinInstances, instance,
    mesh.useBones && mesh.skeleton ? `${mesh.numBoneInfluencers}/${mesh.skeleton.isUsingTextureForMatrices}/${mesh.skeleton.bones.length}` : "",
    morphs ? `${morphs.uniqueId}/${morphs.numInfluencers}` : "", mesh.useVertexColors, mesh.hasVertexAlpha, mesh.visibility < 1, hasMeshLatticeDeformer(mesh),
  ].join("|");
}
