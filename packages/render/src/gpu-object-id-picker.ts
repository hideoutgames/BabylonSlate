// Its FrameGraph work needs Babylon's engine extensions on any Engine, including one a caller made without createEngine.
import "./babylon-registrations";
import { ownSceneFrameGraph, releaseSceneFrameGraph } from "./scene-frame-graphs";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Observable } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphClearTextureTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/clearTextureTask";
import { LogicalGeometryTask } from "./framegraph-logical-buffers";
import { pickCandidates } from "./gpu-pick-candidates";
import { PickPassMaterials } from "./gpu-pick-materials";
import { isRevealPending } from "./reveal-pending";
import { onSceneReadinessDirty, pinFloatingOrigin } from "./scene-readiness-signal";
import type { Rehearsal } from "./selection-warm-up";

/** Mesh hit by a GPU pick; `null` is background, `undefined` means use CPU picking. */
type GpuPickResult = AbstractMesh | null | undefined;
/** Which meshes a pick may hit: the pickable ones, as `scene.pick`'s own predicate, unless a caller widens it. */
type PickEligibility = (mesh: AbstractMesh) => boolean;
const pickable: PickEligibility = (mesh) => mesh.isPickable;

const READY_TIMEOUT_MS = 1000;
const READY_POLL_MS = 16;
const PICK_TARGET_SIZE = { width: 1, height: 1 } as const;

/** The meshes a pick may hit: `eligible` ones that are drawn, without a mesh a world view does not draw yet. */
function gpuPickableMeshes(scene: Scene, eligible: PickEligibility): AbstractMesh[] {
  return scene.meshes.filter(
    (mesh) => eligible(mesh) && mesh.isVisible && mesh.isEnabled() && mesh.getTotalVertices() > 0 && !isRevealPending(mesh),
  );
}

/** Decode the RGB 24-bit id written by Babylon's `encodeObjectId`. */
function decodeObjectId(pixel: ArrayLike<number>): number {
  return ((pixel[0] ?? 0) << 16) | ((pixel[1] ?? 0) << 8) | (pixel[2] ?? 0);
}

/**
 * Narrow `projection` to pixel (`px`, `py`) of a top-down `width` × `height`
 * view: clip x/y are scaled and shifted in proportion to w, so that pixel's
 * centre lands on the centre of a 1×1 target. Depth and the sample position
 * are unchanged, so the single texel matches that pixel of a full-view pass.
 */
export function pickPixelProjection(
  projection: Matrix, px: number, py: number, width: number, height: number, result = new Matrix(),
): Matrix {
  const centreX = (2 * (px + 0.5)) / width - 1;
  const centreY = 1 - (2 * (py + 0.5)) / height;
  // Babylon multiplies row vectors: clip' = clip × region.
  const region = Matrix.FromValues(
    width, 0, 0, 0,
    0, height, 0, 0,
    0, 0, 1, 0,
    -centreX * width, -centreY * height, 0, 1,
  );
  return projection.multiplyToRef(region, result);
}

/**
 * The clip volume of pixel (`px`, `py`): the planes of `view` times the pick projection of
 * `projection`. Anything the pick pass rasterises into its one texel meets this volume.
 */
export function pickFrustumPlanes(view: Matrix, projection: Matrix, px: number, py: number, width: number, height: number): Plane[] {
  return Frustum.GetPlanes(view.multiply(pickPixelProjection(projection, px, py, width, height)));
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Babylon writes a fragment's object id only where its alpha exceeds 0.4, but writes its depth regardless. A pickable
 * mesh hidden through `visibility` (the editor's actor-origin pick spheres) would then go unpicked while hiding what
 * lies behind it, such as its own billboard; `scene.pick` ignores visibility. The pass draws such meshes just under
 * full visibility: the transparent variant they already draw with, and an alpha that writes their id.
 */
const PICK_VISIBILITY = 0.999;

/** Run `draw` with `meshes` at pick visibility, restoring each mesh's own visibility afterwards. */
function withPickVisibility<T>(meshes: readonly AbstractMesh[], draw: () => T): T {
  const hidden: Array<[AbstractMesh, number]> = [];
  for (const mesh of meshes) {
    if (mesh.visibility >= PICK_VISIBILITY) continue;
    hidden.push([mesh, mesh.visibility]);
    mesh.visibility = PICK_VISIBILITY;
  }
  try {
    return draw();
  } finally {
    for (const [mesh, visibility] of hidden) mesh.visibility = visibility;
  }
}

const WARN_INTERVAL_MS = 5000;
const lastWarned = new Map<string, number>();

/**
 * A GPU pick that hands its tap to the CPU ray returns the bind-pose answer, which can differ from
 * what is drawn, so say why. Each cause is reported at most once per interval: a stuck mesh would
 * otherwise repeat the line on every tap.
 */
function warnFallback(cause: string, detail: string): void {
  const now = performance.now();
  const last = lastWarned.get(cause);
  if (last !== undefined && now >= last && now - last < WARN_INTERVAL_MS) return;
  lastWarned.set(cause, now);
  console.warn(`[render] GPU pick fell back to the CPU ray: ${detail}`);
}

/** Up to three mesh names, for a log line. */
function nameMeshes(meshes: readonly AbstractMesh[]): string {
  const shown = meshes.slice(0, 3).map((mesh) => mesh.name || "(unnamed)").join(", ");
  return meshes.length > 3 ? `${shown} and ${meshes.length - 3} more` : shown;
}

/**
 * The pickable meshes and, after them, the sources of their regular instances: a batch of instances draws in one call
 * under its source's id, whether the source is pickable or not (a hidden source draws only its instances).
 */
function numberedMeshes(meshes: readonly AbstractMesh[]): AbstractMesh[] {
  const numbered = [...meshes];
  const listed = new Set(numbered);
  for (const mesh of meshes) {
    if (!(mesh instanceof InstancedMesh) || listed.has(mesh.sourceMesh)) continue;
    listed.add(mesh.sourceMesh);
    numbered.push(mesh.sourceMesh);
  }
  return numbered;
}

/**
 * The mesh a hit on `hit`'s id stands for. A mesh with instances among `candidates` drew them under its id, so a ray
 * through the tapped pixel's centre, against its geometry where each of them and it (when pickable) stand, finds the
 * one the pixel shows: the batch draws no geometry the ray cannot meet. Undefined (the CPU pick) when the ray meets
 * none of them.
 */
function resolveBatchHit(hit: AbstractMesh, candidates: readonly AbstractMesh[], pickable: ReadonlySet<AbstractMesh>, tap: Tap): AbstractMesh | undefined {
  const batch = candidates.filter((mesh) => mesh instanceof InstancedMesh && mesh.sourceMesh === hit);
  if (batch.length === 0) return pickable.has(hit) ? hit : undefined;
  if (pickable.has(hit) && candidates.includes(hit)) batch.push(hit);
  const ray = Ray.Zero();
  ray.update(tap.px + 0.5, tap.py + 0.5, tap.width, tap.height, Matrix.IdentityReadOnly, tap.view, tap.projection);
  let nearest: AbstractMesh | undefined;
  let distance = Infinity;
  const inverse = new Matrix();
  for (const mesh of batch) {
    // `intersects` takes the ray in the mesh's own space, as `Scene.pickWithRay` passes it, and answers in world units.
    mesh.computeWorldMatrix().invertToRef(inverse);
    const info = mesh.intersects(Ray.Transform(ray, inverse), false);
    if (info.hit && info.distance < distance) {
      distance = info.distance;
      nearest = mesh;
    }
  }
  return nearest;
}

/**
 * What a tap sees, taken when the tap is made. Taps queue, and a camera that keeps moving while an
 * earlier tap waits must not change where a later one points: the user clicked on the frame they
 * were looking at.
 */
interface Tap {
  readonly camera: Camera;
  readonly view: Matrix;
  readonly projection: Matrix;
  readonly width: number;
  readonly height: number;
  readonly px: number;
  readonly py: number;
  readonly eligible: PickEligibility;
}

/**
 * The graph behind `gpuPickMesh`, built once per Scene: 1×1 depth and object-ID
 * targets, a depth clear and one geometry task. A tap only swaps in its camera,
 * object list, id numbering and the view and pick projection it was made with,
 * so the pass keeps one render pass id and its submeshes keep their draw state
 * for it between taps (which is why every tap re-probes what it draws). Nothing
 * here depends on the canvas size.
 */
class PickPass {
  private readonly scene: Scene;
  private graph: FrameGraph | undefined;
  private clear: FrameGraphClearTextureTask | undefined;
  private geometry: LogicalGeometryTask | undefined;
  private materials: PickPassMaterials | undefined;
  private ids: ReadonlyMap<AbstractMesh, number> = new Map();
  /** Refilled from the tap before each probe and draw; the renderer's init hook binds them as the scene matrices. */
  private readonly view = new Matrix();
  private readonly projection = new Matrix();

  constructor(scene: Scene, camera: Camera, objects: AbstractMesh[]) {
    this.scene = scene;
    try {
      const graph = (this.graph = new FrameGraph(scene));
      ownSceneFrameGraph(scene, graph);
      const depth = graph.textureManager.createRenderTargetTexture("GPU Pick Depth", {
        size: PICK_TARGET_SIZE,
        sizeIsPercentage: false,
        options: {
          createMipMaps: false,
          samples: 1,
          types: [Constants.TEXTURETYPE_FLOAT],
          formats: [Constants.TEXTUREFORMAT_DEPTH32_FLOAT],
          useSRGBBuffers: [false],
        },
      });
      const clear = (this.clear = new FrameGraphClearTextureTask("GPU Pick Clear", graph));
      clear.depthTexture = depth;
      clear.clearColor = false;
      clear.clearDepth = true;
      clear.clearStencil = false;
      graph.addTask(clear);
      // The pass supplies its own pick projection: keep the renderer from
      // recomputing the camera projection with the 1×1 target's aspect ratio.
      const geometry = (this.geometry = new LogicalGeometryTask("GPU Pick Object IDs", graph, scene, { doNotChangeAspectRatio: true }));
      geometry.camera = camera;
      geometry.objectList = { meshes: objects, particleSystems: [] };
      geometry.depthTexture = clear.outputDepthTexture;
      geometry.size = { ...PICK_TARGET_SIZE };
      geometry.sizeIsPercentage = false;
      geometry.samples = 1;
      geometry.dontRenderWhenMaterialDepthWriteIsDisabled = false;
      // LOD levels report their master so the hit resolves to the authored mesh.
      geometry.objectIdProvider = (mesh) => this.ids.get(mesh._masterMesh ?? mesh) ?? this.ids.get(mesh) ?? 0;
      geometry.textureDescriptions.push({
        type: Constants.PREPASS_OBJECT_ID_TEXTURE_TYPE,
        textureType: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        textureFormat: Constants.TEXTUREFORMAT_RGBA,
      });
      const renderer = geometry.objectRenderer;
      this.materials = new PickPassMaterials(renderer.renderPassId);
      renderer.dontSetTransformationMatrix = true;
      // initRender runs inside execute() and readiness probes (which restore
      // the scene matrices themselves); `render` fills the projection first.
      renderer.onInitRenderingObservable.add(() => scene.setTransformMatrix(this.view, this.projection));
      graph.addTask(geometry);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private building: Promise<void> | undefined;
  /** Whether `build` has finished. */
  built = false;

  /** Record the tasks and allocate the 1×1 targets, once. */
  build(): Promise<void> {
    return this.building ??= Promise.resolve(this.graph?.buildAsync(false)).then(() => { this.built = true; });
  }

  /** Whether a mesh among `meshes`, all of them ready, draws with a program `isNew` says nothing has drawn with. */
  drawsNew(meshes: readonly AbstractMesh[], isNew: (effect: Effect) => boolean): boolean {
    const passId = this.geometry?.objectRenderer.renderPassId;
    return passId !== undefined && numberedMeshes(meshes).some((mesh) => mesh.subMeshes?.some((subMesh) => {
      const effect = subMesh._getDrawWrapper(passId)?.effect;
      return !!effect && isNew(effect);
    }));
  }

  /**
   * Strictly probe `objects`, the ones the next draw renders, and the levels of detail they may
   * draw through, under this pass's id and `tap`'s view.
   */
  isReady(tap: Tap, objects: AbstractMesh[]): boolean {
    this.aim(tap, objects);
    if (!this.graph) return false;
    const graph = this.graph;
    // Both probes run, so every missing variant is requested in the same poll.
    const levels = this.levelsReady(objects);
    const meshes = withPickVisibility(objects, () => graph.isReady());
    return levels && meshes;
  }

  /** Draw `meshes` through `tap`'s view into the targets for the tapped pixel. */
  render(tap: Tap, meshes: AbstractMesh[], ids: ReadonlyMap<AbstractMesh, number>) {
    const { scene, graph, geometry } = this;
    if (!graph || !geometry) return null;
    this.ids = ids;
    this.aim(tap, meshes);
    // Between frames Babylon's floating-origin context is the last scene to render, in the editor the
    // gizmo's utility layer, whose full-view matrices would replace the pick projection and make every
    // tap sample the viewport centre. Select this scene for the draw, as the readiness probes do.
    const unpin = pinFloatingOrigin(scene);
    try {
      withPickVisibility(meshes, () => graph.execute());
    } finally {
      try {
        // The pass rendered through the tap's matrices, not the scene's camera, so Babylon does not
        // restore the scene matrices; put the camera's current ones back.
        scene.setTransformMatrix(tap.camera.getViewMatrix(), tap.camera.getProjectionMatrix());
      } finally {
        unpin();
      }
    }
    return graph.textureManager.getTextureFromHandle(geometry.geometryObjectIdTexture);
  }

  /**
   * Drop the object list, the id numbering and the meshes probed ahead (a tap that gave up never let the pass report
   * ready, which would forget them) so an idle pass keeps no mesh alive.
   */
  clearObjects(): void {
    this.ids = new Map();
    if (!this.geometry) return;
    this.geometry.objectList = { meshes: [], particleSystems: [] };
    this.geometry.objectRenderer.renderList = [];
    this.geometry.forgetCompilesAhead();
  }

  dispose(): void {
    const { graph, clear, geometry, materials } = this;
    this.graph = this.clear = this.geometry = this.materials = undefined;
    // FrameGraph.dispose resets its tasks without disposing them: the geometry
    // task owns the ObjectRenderer, whose render pass ids are released here.
    if (graph) releaseSceneFrameGraph(this.scene, graph);
    for (const release of [() => materials?.dispose(), () => geometry?.dispose(), () => clear?.dispose(), () => graph?.dispose()]) {
      try { release(); } catch { /* the remaining parts still have to be released */ }
    }
  }

  /**
   * A mesh is drawn through whichever level of detail the camera selects, and a level is blocked:
   * the renderer's readiness check skips it and `Mesh.isReady(true)` only probes it without the
   * complete check. Probe every level strictly here, under this pass's render pass id, so the level
   * that gets drawn has its variant. Probing all of them leaves the choice (and the editor's
   * hysteresis) to the draw.
   */
  private levelsReady(meshes: readonly AbstractMesh[]): boolean {
    const renderer = this.geometry?.objectRenderer;
    if (!renderer) return false;
    const engine = this.scene.getEngine();
    const previous = engine.currentRenderPassId;
    engine.currentRenderPassId = renderer.renderPassId;
    try {
      let ready = true;
      for (const mesh of meshes)
        if (mesh instanceof Mesh)
          for (const level of mesh.getLODLevels()) ready = (level.mesh?.isReady(true) ?? true) && ready;
      return ready;
    } finally {
      engine.currentRenderPassId = previous;
    }
  }

  private aim(tap: Tap, meshes: AbstractMesh[]): void {
    if (!this.geometry) return;
    this.view.copyFrom(tap.view);
    // The projection the canvas was drawn with (full-view aspect ratio), narrowed to the tapped pixel.
    pickPixelProjection(tap.projection, tap.px, tap.py, tap.width, tap.height, this.projection);
    this.geometry.camera = tap.camera;
    this.geometry.objectList = { meshes, particleSystems: [] };
    this.materials?.use(meshes);
  }
}

/**
 * Meshes whose object-ID variant outlasted the readiness wait, so the next tap
 * that needs one probes it once instead of waiting a full second again.
 *
 * Only this is remembered between taps. Readiness itself is never cached: a
 * mesh can go stale in place (a define-changing `material.markDirty()`, a
 * skeleton, morph or vertex-layout change) without any signal this module sees,
 * and a draw skips a mesh whose variant is not ready, which makes the tap select
 * whatever lies behind it. Every tap therefore strictly probes every mesh it draws.
 *
 * A latch is per mesh and ends when the mesh's material (or thin-instance mode)
 * changes. It ends for every mesh when a shared input changes: lights, textures,
 * skeletons, the camera, or the project's own rendering-definition signal
 * (`markSceneReadinessDirty`), the same invalidation the scene renderer's cached
 * strict readiness follows. Babylon defers its add/remove observables, so tap
 * time also compares the collection sizes and light states directly.
 */
class PickLatch {
  private readonly scene: Scene;
  private latched = new WeakMap<AbstractMesh, { material: Material | null; instanced: boolean }>();
  private revision = 0;
  private readonly seen: number[] = [];
  private readonly detach: Array<() => void> = [];

  constructor(scene: Scene) {
    this.scene = scene;
    const invalidate = () => { this.revision += 1; };
    const watch = <T>(observable: Observable<T>) => {
      const observer = observable.add(invalidate);
      this.detach.push(() => observable.remove(observer));
    };
    watch(scene.onNewLightAddedObservable);
    watch(scene.onLightRemovedObservable);
    watch(scene.onNewTextureAddedObservable);
    watch(scene.onTextureRemovedObservable);
    watch(scene.onNewSkeletonAddedObservable);
    watch(scene.onSkeletonRemovedObservable);
    this.detach.push(onSceneReadinessDirty(scene, invalidate));
  }

  /** The meshes among `meshes` that already outlasted the readiness wait and have not changed since. */
  among(meshes: readonly AbstractMesh[], camera: Camera): AbstractMesh[] {
    this.syncSharedInputs(camera);
    return meshes.filter((mesh) => {
      const entry = this.latched.get(mesh);
      return !!entry && entry.material === (mesh.material ?? null) && entry.instanced === mesh.hasThinInstances;
    });
  }

  /** Remember that `mesh` did not become ready within the wait. */
  latch(mesh: AbstractMesh): void {
    this.latched.set(mesh, { material: mesh.material ?? null, instanced: mesh.hasThinInstances });
  }

  release(mesh: AbstractMesh): void {
    this.latched.delete(mesh);
  }

  /** Forget every latch, e.g. when the pass (and its render pass id) is replaced. */
  reset(): void {
    this.latched = new WeakMap();
  }

  dispose(): void {
    for (const release of this.detach.splice(0)) release();
    this.reset();
  }

  private syncSharedInputs(camera: Camera): void {
    const { scene, seen } = this;
    let index = 0;
    let changed = false;
    const note = (value: number): void => {
      if (seen[index] !== value) { seen[index] = value; changed = true; }
      index += 1;
    };
    note(this.revision);
    note(scene.lights.length);
    note(scene.textures.length);
    note(scene.skeletons.length);
    note(camera.uniqueId);
    note(camera.mode);
    for (const light of scene.lights) note(light.isEnabled() ? 1 : 0);
    seen.length = index;
    if (changed) this.reset();
  }
}

/** Per-Scene state of `gpuPickMesh`: the lazily built persistent pass and the queue serialising taps. */
class ScenePicker {
  private readonly scene: Scene;
  private pass: PickPass | undefined;
  private readonly latch: PickLatch;
  private tail: Promise<unknown> = Promise.resolve();
  /** Taps made and not answered yet. */
  private taps = 0;
  private disposed = false;

  constructor(scene: Scene) {
    this.scene = scene;
    this.latch = new PickLatch(scene);
    scene.onDisposeObservable.add(() => this.dispose());
  }

  /**
   * Taps share one 1×1 target, so they run one at a time: a second draw before
   * the first read-back would overwrite its texel. What a tap sees (camera,
   * matrices, render size, scale, pixel) is read here, when it is made, not when
   * its turn comes.
   */
  pick(x: number, y: number, eligible: PickEligibility): Promise<GpuPickResult> {
    const tap = this.snapshot(x, y, eligible);
    this.taps += 1;
    const result = this.tail.then(() => "camera" in tap ? this.run(tap) : tap.answer).finally(() => { this.taps -= 1; });
    this.tail = result.catch(() => undefined);
    return result;
  }

  /**
   * Has `mesh` draw in the pass before a tap asks for it, one step at a time (`Rehearsal`): the pass is built, the
   * mesh's program compiles and, where `isNew` says nothing has drawn with it, draws once. A tap's own work goes first.
   */
  rehearse(mesh: AbstractMesh, isNew: (effect: Effect) => boolean): Rehearsal {
    const { scene } = this;
    if (this.disposed || scene.isDisposed) return "ready";
    if (this.taps > 0) return "waiting";
    const tap = this.snapshot(0, 0, pickable);
    // A view the pass cannot pick in: its taps take the CPU ray.
    if (!("camera" in tap)) return "ready";
    let pass = this.pass;
    try {
      pass ??= this.pass = new PickPass(scene, tap.camera, [mesh]);
      if (!pass.built) {
        const building = pass;
        void pass.build().catch(() => { if (this.pass === building) this.discard(); });
        return "waiting";
      }
      if (!pass.isReady(tap, [mesh])) return "waiting";
      if (!pass.drawsNew([mesh], isNew)) return "ready";
      pass.render(tap, [mesh], new Map(numberedMeshes([mesh]).map((drawn, index) => [drawn, index + 1])));
      return "drew";
    } catch (error) {
      warnFallback("rehearsal", `${nameMeshes([mesh])} could not be drawn ahead of a tap: ${error instanceof Error ? error.message : String(error)}`);
      this.discard();
      return "ready";
    } finally {
      pass?.clearObjects();
    }
  }

  /**
   * Has what a tap at this point draws compile before the tap is made: nothing draws, and nothing waits for it. The tap
   * probes the same meshes itself, whatever moved meanwhile.
   */
  compileAhead(x: number, y: number): void {
    const { scene } = this, tap = this.snapshot(x, y, pickable);
    if (!("camera" in tap)) return;
    this.tail = this.tail.then(async () => {
      if (this.disposed || scene.isDisposed) return;
      const candidates = pickCandidates(scene, gpuPickableMeshes(scene, tap.eligible), pickFrustumPlanes(tap.view, tap.projection, tap.px, tap.py, tap.width, tap.height));
      if (candidates.length === 0) return;
      const pass = this.pass ??= new PickPass(scene, tap.camera, candidates);
      if (!pass.built) await pass.build();
      if (this.disposed || this.pass !== pass) return;
      pass.isReady(tap, candidates);
      pass.clearObjects();
    // The tap finds out what failed, and says so.
    }).catch(() => {});
  }

  /** Lets the pass go, with every program it holds; the next tap or rehearsal builds another. */
  release(): void {
    if (this.taps === 0) this.discard();
  }

  /** Release the pass while the scene and engine are still alive (Babylon notifies before disposing meshes). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.latch.dispose();
    this.discard();
  }

  private discard(): void {
    const pass = this.pass;
    this.pass = undefined;
    this.latch.reset();
    pass?.dispose();
  }

  /** The tap as made, or the answer when the GPU path cannot take it. */
  private snapshot(x: number, y: number, eligible: PickEligibility): Tap | { answer: GpuPickResult } {
    const { scene } = this;
    if (this.disposed || scene.isDisposed) return { answer: undefined };
    const engine = scene.getEngine();
    const camera = scene.activeCamera;
    if (!camera || typeof engine._readTexturePixels !== "function") return { answer: undefined };
    if (camera.cameraRigMode !== Camera.RIG_MODE_NONE) {
      warnFallback("rig", "the camera uses a rig");
      return { answer: undefined };
    }
    const viewport = camera.viewport;
    if (viewport.x !== 0 || viewport.y !== 0 || viewport.width !== 1 || viewport.height !== 1) {
      warnFallback("viewport", "the camera viewport is not full-frame");
      return { answer: undefined };
    }
    // A preview draws into a target of its own, whose pixels a tap chooses from: the Engine's buffer is another view's
    // size, or 8×8 before a Scene was shown, where a tap would round to a point far from it.
    const target = camera.outputRenderTarget?.getSize();
    const width = target?.width ?? engine.getRenderWidth();
    const height = target?.height ?? engine.getRenderHeight();
    const scale = engine.getHardwareScalingLevel() || 1;
    const px = Math.floor((x / scale) * (width / engine.getRenderWidth()));
    const py = Math.floor((y / scale) * (height / engine.getRenderHeight()));
    // A preview's point is stretched to its target's aspect (`mapCanvasPointer`), so one near a side may lie past it.
    if (!target && (px < 0 || py < 0 || px >= width || py >= height)) return { answer: null };
    // Between frames no target is bound, so the camera's projection is the one the canvas was drawn with.
    return { camera, view: camera.getViewMatrix().clone(), projection: camera.getProjectionMatrix().clone(), width, height, px, py, eligible };
  }

  /** The wait ran out: probe each candidate alone and latch the ones that are still not ready. */
  private latchStuck(pass: PickPass, tap: Tap, candidates: readonly AbstractMesh[]): AbstractMesh[] {
    const stuck: AbstractMesh[] = [];
    for (const mesh of candidates) {
      if (pass.isReady(tap, [mesh])) continue;
      this.latch.latch(mesh);
      stuck.push(mesh);
    }
    return stuck;
  }

  private async run(tap: Tap): Promise<GpuPickResult> {
    const { scene } = this;
    let pass: PickPass | undefined;
    try {
      if (this.disposed || scene.isDisposed) return undefined;
      const engine = scene.getEngine();
      const meshes = gpuPickableMeshes(scene, tap.eligible);
      if (meshes.length === 0) return null;
      const numbered = numberedMeshes(meshes);
      if (numbered.length >= 0xffffff) {
        warnFallback("capacity", `${numbered.length} pickable meshes exceed the 24-bit id range`);
        return undefined;
      }
      // Ids number every pickable mesh and instance source, so an id means the same mesh whichever subset is drawn.
      const ids = new Map<AbstractMesh, number>(numbered.map((mesh, index) => [mesh, index + 1]));
      // Only meshes that can reach this pixel are drawn and awaited; the others cannot change its result.
      const candidates = pickCandidates(scene, meshes, pickFrustumPlanes(tap.view, tap.projection, tap.px, tap.py, tap.width, tap.height));
      if (candidates.length === 0) return null;

      pass = this.pass;
      pass ??= this.pass = new PickPass(scene, tap.camera, candidates);
      if (!pass.built) {
        await pass.build();
        if (this.disposed) return undefined;
      }
      const deadline = performance.now() + READY_TIMEOUT_MS;
      for (;;) {
        const stuck = this.latch.among(candidates, tap.camera);
        if (stuck.length > 0) {
          // A candidate that already outlasted a full wait: probe it once, then take the CPU ray
          // rather than wait again. Drawing without it could pick a mesh behind it.
          if (performance.now() > deadline || !pass.isReady(tap, stuck)) {
            warnFallback("latched", `${nameMeshes(stuck)} timed out earlier and lies under the tapped pixel`);
            return undefined;
          }
          for (const mesh of stuck) this.latch.release(mesh);
          continue;
        }
        // Every tap strictly probes every mesh it is about to draw: a draw skips a mesh whose variant is not ready.
        if (pass.isReady(tap, candidates)) break;
        if (performance.now() > deadline) {
          const timedOut = this.latchStuck(pass, tap, candidates);
          warnFallback("timeout", `meshes not ready within ${READY_TIMEOUT_MS} ms: ${nameMeshes(timedOut.length > 0 ? timedOut : candidates)}`);
          return undefined;
        }
        await wait(READY_POLL_MS);
        if (this.disposed) return undefined;
      }
      const texture = pass.render(tap, candidates, ids);
      if (!texture) return undefined;
      // One texel, so the readback's row order does not matter.
      const pixel = new Uint8Array(4);
      await engine._readTexturePixels(texture, 1, 1, -1, 0, pixel, true, true, 0, 0);
      if (this.disposed) return undefined;
      const id = decodeObjectId(pixel);
      const hit = id === 0 ? undefined : numbered[id - 1];
      if (!hit) return null;
      const resolved = resolveBatchHit(hit, candidates, new Set(meshes), tap);
      if (!resolved) warnFallback("instances", `the ray through the tapped pixel meets none of "${hit.name}"'s drawn instances`);
      return resolved;
    } catch (error) {
      // Hand this tap to the CPU ray; the next one starts from a fresh pass.
      warnFallback("exception", `the pick pass failed: ${error instanceof Error ? error.message : String(error)}`);
      if (pass) this.discard();
      return undefined;
    } finally {
      pass?.clearObjects();
    }
  }
}

const pickers = new WeakMap<Scene, ScenePicker>();

/**
 * Pick through each mesh's own material, or its unlit `objectId` variant
 * (`gpu-pick-materials.ts`), in a geometry pass writing Babylon's object-ID texture. Vertex deformation (skinning, morphs, lattice, water,
 * node-material offsets) therefore matches what is drawn, unlike the CPU ray
 * against bind-pose geometry. Only the tapped pixel is rendered: a pick
 * projection fills 1×1 object-ID and depth targets with it, so the pass costs
 * one texel regardless of viewport size. Coordinates are `scene.pick` pixels, and
 * `eligible` widens what a tap may hit beyond the pickable meshes.
 *
 * The graph, its targets and its render pass id persist per Scene: the first
 * tap builds them and Scene disposal releases them. A tap draws, and strictly
 * probes on every tap, only the meshes that can reach its pixel (bounds meet
 * the pixel's clip volume, or the mesh can draw outside its bounds). A mesh
 * that outlasts the one-second wait is latched until its material, thin-instance
 * mode or the scene's readiness inputs change: a tap that needs it probes it
 * once and takes the CPU ray at once instead of waiting again. The camera,
 * matrices, render size, scale and pixel are read when `gpuPickMesh` is called,
 * and taps then run one at a time in call order. `undefined` means use the CPU
 * ray, and the cause is logged (rate limited).
 */
export async function gpuPickMesh(scene: Scene, x: number, y: number, eligible: PickEligibility = pickable): Promise<GpuPickResult> {
  if (scene.isDisposed) return undefined;
  return pickerOf(scene).pick(x, y, eligible);
}

function pickerOf(scene: Scene): ScenePicker {
  let picker = pickers.get(scene);
  if (!picker) pickers.set(scene, picker = new ScenePicker(scene));
  return picker;
}

/** One step of having `mesh` draw in `scene`'s pick pass before a tap asks for it (`SelectionWarmUp`). */
export function rehearsePick(scene: Scene, mesh: AbstractMesh, isNew: (effect: Effect) => boolean): Rehearsal {
  return scene.isDisposed ? "ready" : pickerOf(scene).rehearse(mesh, isNew);
}

/** Has what a tap at the canvas point `x`, `y` draws compile, for a press that may become one. */
export function compilePickAhead(scene: Scene, x: number, y: number): void {
  if (!scene.isDisposed) pickerOf(scene).compileAhead(x, y);
}

/** Lets `scene`'s pick pass go with the programs it holds, unless a tap is using it. */
export function releasePick(scene: Scene): void {
  pickers.get(scene)?.release();
}
