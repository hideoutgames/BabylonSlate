import { activeRenderFrameCapture } from "./render-frame-report";
import type { AttachedPostProcessStack, AttachPostProcessStackOptions } from "./post-process-material";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Scene } from "@babylonjs/core/scene";
import { ForwardSceneFrameGraph, type ForwardSceneGraphReadiness, type ForwardSceneGraphResult } from "./framegraph-forward-scene";
import { onSceneReadinessDirty } from "./scene-perf";
import type { SharedOutlineView } from "./shared-outline";
import { flushSceneCables } from "./cable-mesh";
import { onContextLost, onContextRestored } from "./context-restore";
import { cullSceneByWhatShows } from "./cull-accuracy";
import { DriverCompileWatch, pendingDriverEffects } from "./driver-compile";
import { whenPresentationFenceClear } from "./presented-frame";
import { findSceneReflectionProbes } from "./reflection-probes";
import { flushDynamicRuntimeMeshes } from "./dynamic-runtime-mesh";
import type { SeamlessView } from "./seamless-view";
import { flushSceneLatticeDeformers } from "./lattice-deformer";
import { retainWaterPlanarReflections } from "./water-planar-reflection";
import { sceneOutputScale } from "./scene-output-scale";
import { enterVariantSwaps, leaveVariantSwaps, probeVariantSwaps, sceneBindsPreviousEffects, variantSwapsTolerated } from "./variant-swaps";
import { admitSteadyFirstDraws } from "./variant-first-draws";
import { withDrawPass } from "./draw-passes";
import {
  heldThreadMs, SCENE_DRIVER_COMPILE_TIMEOUT_MS, SCENE_PREPARATION_CEILING_MS, SCENE_THREAD_HELD_BUDGET_MS,
} from "./stall-deadline";

class PreparationChanged extends Error {}

/** A preparation ran out of its bound or ceiling; a one-shot capture reports it as expired, not failed. */
export class PreparationTimedOut extends Error {}

/** Bound on one preparation generation without readiness or compile progress. */
const PREPARATION_TIMEOUT_MS = 10_000;
/**
 * Bound on one owner's preparation across every invalidation restart without
 * compile progress. Progress renews both; `SCENE_PREPARATION_CEILING_MS` bounds
 * the whole preparation.
 */
const PREPARATION_TOTAL_TIMEOUT_MS = 60_000;
/** An auxiliary view's wait before retrying a failed preparation. */
const AUXILIARY_RETRY_MS = 1_000;
/**
 * A compile hold ends this long after none of the view's own effects was pending and no preparation was
 * running: what it waited for failed or went away, and nothing is left to wait for. It also ends
 * `SCENE_DRIVER_COMPILE_TIMEOUT_MS` after it began, for a link that hangs. The image stays held either way; only the
 * owner's game stops waiting.
 */
export const COMPILE_HOLD_STALL_MS = 10_000;

/** A run of unrendered frames the view's game waits through, for effects its own probes requested. */
type CompileHold = {
  since: number;
  /** The last frame that saw one of the view's own effects pending, or a preparation running. */
  activeAt: number;
  /** Every Effect of the view found pending during the run, kept to see one fail. */
  effects: Set<Effect>;
};

function outputSnapshot(scene: Scene, camera: Camera) {
  const target = camera.outputRenderTarget;
  const size = target?.getSize();
  const engine = scene.getEngine();
  return [camera, target, target?.getInternalTexture(), target?.depthStencilTexture,
    size?.width ?? engine.getRenderWidth(true), size?.height ?? engine.getRenderHeight(true), target ? 1 : sceneOutputScale(scene)] as const;
}

export type SceneRenderCoordinatorOptions = {
  /** Views may draw planar water reflections; previews, thumbnails and auxiliary views pass false. */
  waterPlanarReflections?: boolean;
  /**
   * An auxiliary view (a High or Full Quality Render Target Capture): renders `camera`
   * into its output target from inside the scene view's frame, drawing only
   * `objects` (see ForwardSceneFrameGraphOptions). Its camera is never the
   * scene's active camera.
   */
  auxiliary?: { camera: Camera; objects: FrameGraphObjectList; screenEffects?: boolean; seamless?: SeamlessView };
  /**
   * A view that draws every frame and presents only rendered frames (the world
   * view, never a preview, a thumbnail or an auxiliary view) reports
   * `holdingForCompiles` while its frames wait for effects its own readiness
   * probes requested and the driver still links in the background, once one
   * frame found them pending, until a frame draws. The view keeps its image
   * until then (strict readiness presents only a ready frame), but the report
   * ends when none of those effects is pending any more for
   * `COMPILE_HOLD_STALL_MS`, as soon as one fails, and at
   * `SCENE_DRIVER_COMPILE_TIMEOUT_MS`, so the owner's game never waits for
   * something that will not come.
   *
   * Its steady frames also keep drawing a Material's previous Effect while its
   * changed variant compiles, where the scene binds previous Effects
   * (`sceneBindsPreviousEffects`).
   */
  compileHolds?: boolean;
  /** A world view: culls its camera's list by occlusion while the scene does (`ForwardSceneFrameGraphOptions.occlusion`). */
  occlusion?: boolean;
  /** A game's world view: its strict outline mask and a depth-only geometry pass start from the scene's depth (`ForwardSceneFrameGraphOptions.seedsFromSceneDepth`). */
  seedsFromSceneDepth?: boolean;
  /** A Scene Layer's view: its strict probes ask only the meshes the changes named (`ForwardSceneFrameGraphOptions.scopedStrictProbes`). */
  scopedStrictProbes?: boolean;
  /** A game's world view: its object and geometry passes prepare the lean way (`ForwardSceneFrameGraphOptions.leanPreparation`). */
  leanPreparation?: boolean;
};

/** What a steady frame that drew answers, the same object each time: nobody writes to an answer. */
const STEADY = { path: "frameGraph", rendered: true, readyForPresentation: false } as const;
const STEADY_OUTPUT = { path: "frameGraph", drewOutput: true, rendered: true, readyForPresentation: false } as const;

/** Scene-owned graph lifetime; the host still owns scheduling and presentation. */
export class SceneRenderCoordinator {
  private readonly graph: ForwardSceneFrameGraph;
  private generation = 0;
  private disposed = false;
  private failure: unknown;
  private pending: { generation: number; promise: Promise<ForwardSceneGraphResult> } | undefined;
  private readonly scene: Scene;
  private readonly detachReadinessDirty: () => void;
  private outlineView: SharedOutlineView | undefined;
  private outlineRevision = -1;
  private editorOverlay: ((camera: Camera) => void) | undefined;
  /** Views may draw planar water reflections; previews and thumbnails never retain one. */
  private readonly releaseWaterPlanarReflections: () => void;
  private readonly stopContextWatch: () => void;
  private readonly auxiliaryCamera: Camera | undefined;
  private readonly compileHolds: boolean;
  /** Its picture is part of a world view's, which draws previous Effects while a changed variant compiles: so does it. */
  private readonly seamless: boolean;
  /** Counts `supersedeRequestedPreparation`: a preparation the view asked for itself ends when it has changed. */
  private requestsSuperseded = 0;
  /** The pending preparation the view asked for itself, if it is the one running. */
  private requested: { generation: number } | undefined;
  /** The last frame waited for effects the driver is still compiling and every frame since has not drawn. */
  private compileHold: CompileHold | undefined;
  /** The run ended without a drawn frame (a stall, a failed link, the ceiling): it holds the image but no longer the game. */
  private compileHoldReleased = false;
  private failedAt = 0;
  private warnedFailure: string | undefined;

  constructor(scene: Scene, options: SceneRenderCoordinatorOptions = {}) {
    this.scene = scene;
    cullSceneByWhatShows(scene);
    this.auxiliaryCamera = options.auxiliary?.camera;
    this.seamless = options.auxiliary?.seamless !== undefined;
    this.compileHolds = options.compileHolds === true;
    this.graph = new ForwardSceneFrameGraph(scene, options.auxiliary
      ? { auxiliary: { objects: options.auxiliary.objects, screenEffects: options.auxiliary.screenEffects, seamless: options.auxiliary.seamless } }
      : { occlusion: options.occlusion === true, seedsFromSceneDepth: options.seedsFromSceneDepth === true, scopedStrictProbes: options.scopedStrictProbes === true,
        leanPreparation: options.leanPreparation === true });
    this.detachReadinessDirty = onSceneReadinessDirty(scene, (reason, scope) =>
      this.graph.markReadinessDirty(reason, scope),
    );
    this.releaseWaterPlanarReflections = options.waterPlanarReflections === false
      ? () => {}
      : retainWaterPlanarReflections(scene);
    // Babylon builds each render target wrapper of a restored context by itself, with textures of its own, so the
    // graph's passes would no longer share the ones they hand on. The graph goes with the context instead, before
    // Babylon builds anything, and the view prepares another; what a preparation latched meanwhile starts over.
    const stopLosses = onContextLost(scene, () => this.graph.rebuildGraph());
    const stopRestores = onContextRestored(scene, () => this.rebuildGraph());
    this.stopContextWatch = () => { stopLosses(); stopRestores(); };
  }

  attachPostProcess(options: AttachPostProcessStackOptions): AttachedPostProcessStack {
    return this.graph.attachPostProcess(options, () => this.invalidate());
  }

  /** The view owns its overlay across graph rebuilds. Draw after final output,
   * before the host copies the view/RTT. */
  attachEditorOverlay(draw: (camera: Camera) => void): () => void {
    if (this.disposed || this.editorOverlay)
      throw new Error("Editor overlay requires a live, unattached view.");
    this.editorOverlay = draw;
    return () => {
      if (this.editorOverlay === draw) this.editorOverlay = undefined;
    };
  }

  /** Explicit candidate opt-in for this view. Contributions remain owned by
   * the caller; editor selection is never inferred from the Scene. */
  attachSharedOutline(view: SharedOutlineView): () => void {
    const detach = this.graph.attachSharedOutline(view, () => this.invalidate());
    this.outlineView = view;
    this.outlineRevision = view.revision;
    return () => {
      detach();
      if (this.outlineView === view) {
        this.outlineView = undefined;
        this.outlineRevision = -1;
      }
    };
  }

  postProcessPassCount(): number { return this.graph.postProcessPassCount(); }

  /** The last frame's occlusion culling; null for a view that does not cull by occlusion. */
  occlusionDiagnostics(): ReturnType<ForwardSceneFrameGraph["occlusionDiagnostics"]> { return this.graph.occlusionDiagnostics(); }

  /** Prepared graph task names in record order; [] before preparation. */
  taskNames(): string[] { return this.graph.taskNames(); }

  /** `ForwardSceneFrameGraph.selectionTargetBytes` for the Scene's camera; 0 without one. */
  selectionTargetBytes(): number {
    const camera = this.scene.activeCamera;
    return camera ? this.graph.selectionTargetBytes(camera) : 0;
  }

  sharedOutlineDiagnostics(): ReturnType<ForwardSceneFrameGraph["sharedOutlineDiagnostics"]> {
    return this.graph.sharedOutlineDiagnostics();
  }

  /** The prepared graph's water scene copy plan and work; null when it plans none. */
  waterSceneCopyDiagnostics(): ReturnType<ForwardSceneFrameGraph["waterSceneCopyDiagnostics"]> {
    return this.graph.waterSceneCopyDiagnostics();
  }

  /** How this view's Materials read the scene's depth; null when it draws none late. */
  lateSurfacesDiagnostics(): ReturnType<ForwardSceneFrameGraph["lateSurfacesDiagnostics"]> {
    return this.graph.lateSurfacesDiagnostics();
  }

  retainResources(): () => void { return this.graph.retainResources(); }

  /**
   * Frees the view's prepared graph and its render targets while nothing draws the view (an editor view under Play):
   * its next drawn frame prepares them again, as after an invalidation. A view still preparing keeps them.
   */
  /** Whether it released them: a preparation in flight keeps them. */
  releaseResources(): boolean {
    if (this.disposed || this.pending) return false;
    this.invalidate();
    this.graph.releaseResources();
    return true;
  }

  async retire(): Promise<void> {
    this.dispose();
    await this.graph.retire();
  }

  /** Actual CPU/native release; never waits for an Engine presentation frame. */
  async whenReleased(): Promise<void> {
    this.dispose();
    await this.graph.whenReleased();
  }

  invalidate(): void {
    this.generation += 1;
    this.failure = undefined;
    // A rebuilt graph or switched scene starts a new run of frames.
    this.compileHold = undefined;
    this.compileHoldReleased = false;
    // A new run (a switched scene loading) asks strictly again until it draws steady frames.
    this.graph.warmsVariants = false;
    this.graph.invalidate();
  }

  /**
   * No drawing: a resize, camera change or invalidation restarts preparation
   * with a fresh deadline while the owner stays current. Asset arrival during a
   * load (for example an Area Light's emission texture) invalidates the graph;
   * only the owner's own cancellation or disposal ends the preparation.
   * `tolerateVariantSwaps`: probe as the view's steady frames do. A caller joins a preparation already running for the
   * same generation whatever its tolerance: a strict owner that joins a tolerant one still sees a swap in its strict
   * `isReady()` and presentation checks, and steady frames that join an owner's strict one wait for it, as for the new
   * resources (casters, targets) such a preparation also waits for.
   */
  prepare(
    assertCurrent: () => void = () => {},
    options: { tolerateVariantSwaps?: boolean } = {},
  ): Promise<ForwardSceneGraphResult> {
    assertCurrent();
    const tolerate = options.tolerateVariantSwaps === true;
    this.refreshOutline();
    if (this.pending?.generation === this.generation)
      return this.pending.promise.then((result) => { assertCurrent(); return result; });
    const previous = this.pending;
    const pending = { generation: this.generation, promise: undefined as unknown as Promise<ForwardSceneGraphResult> };
    let deadline = 0;
    let finalDeadline = Infinity;
    let checkpoint = 0;
    let creditLeft = 0;
    const restartDeadline = () => { deadline = Math.min(performance.now() + PREPARATION_TIMEOUT_MS, finalDeadline); };
    /**
     * A long gap between checkpoints is a synchronous call that held the thread,
     * or a host that did not run this loop: time the preparation could neither
     * spend nor observe. It extends both bounds, up to a budget per preparation,
     * so a scene that never becomes ready still fails.
     */
    const creditHeldThread = () => {
      const now = performance.now();
      const grant = Math.min(heldThreadMs(now - checkpoint), creditLeft);
      checkpoint = now;
      if (grant > 0) { creditLeft -= grant; deadline += grant; finalDeadline += grant; }
    };
    /**
     * Created after the first presentation-fence wait (it asks every Engine
     * effect for readiness, a synchronous GL query for one still linking), its
     * ceiling counted from `started`, once a previous owner's preparation
     * settled: it bounds this preparation alone.
     */
    let compiles!: DriverCompileWatch;
    let started = 0;
    /**
     * Shaders that finished compiling since the last renewal, or a driver still
     * compiling, renew both bounds: synchronous links each shorter than
     * SCENE_THREAD_HELD_MS are progress the held-thread credit never sees. Only
     * the ceiling ends a preparation that keeps progressing.
     */
    const expired = () => {
      const now = performance.now();
      if (now >= compiles.ceiling) return true;
      if (now < deadline) return false;
      if (!compiles.renew(now)) return true;
      finalDeadline = now + PREPARATION_TOTAL_TIMEOUT_MS;
      restartDeadline();
      return false;
    };
    const timedOut = () => {
      const limit = performance.now() >= compiles.ceiling
        ? `its ${SCENE_PREPARATION_CEILING_MS / 1000} s limit` : `${PREPARATION_TIMEOUT_MS / 1000} s without progress`;
      return new PreparationTimedOut(`Scene rendering preparation timed out after ${limit}. ${compiles.describe()}`);
    };
    /** `credit: false` for a wait whose whole duration the caller already credits. */
    const check = (credit = true) => {
      assertCurrent();
      if (this.disposed || this.scene.isDisposed)
        throw new PreparationChanged("Scene rendering preparation was superseded or disposed.");
      if (credit) creditHeldThread();
      else checkpoint = performance.now();
      if (this.generation !== pending.generation) {
        pending.generation = this.generation;
        restartDeadline();
      }
    };
    const promise = (async () => {
      if (previous) {
        // A previous owner's cancellation cannot reject its replacement.
        try { await previous.promise; }
        catch { /* previous owner's outcome */ }
      }
      checkpoint = started = performance.now();
      creditLeft = SCENE_THREAD_HELD_BUDGET_MS;
      finalDeadline = checkpoint + PREPARATION_TOTAL_TIMEOUT_MS;
      restartDeadline();
      check();
      for (;;) {
        check();
        // Preparing creates and finalises effects, and each synchronous GL query
        // waits behind the presented draw's driver compile. The wait is not
        // preparation time, so it extends both bounds.
        const waited = await whenPresentationFenceClear(this.scene.getEngine(), () => check(false));
        if (waited > 0) { finalDeadline += waited; restartDeadline(); }
        compiles ??= new DriverCompileWatch(this.scene.getEngine(), started);
        flushSceneLatticeDeformers(this.scene);
        if (expired()) throw timedOut();
        const camera = this.camera();
        if (!camera) throw new Error("Scene rendering requires an active camera.");
        const snapshot = outputSnapshot(this.scene, camera);
        const iteration = pending.generation;
        const checkOutput = () => {
          check();
          // An invalidated build is stale: abort it and rebuild for the new generation.
          if (pending.generation !== iteration)
            throw new PreparationChanged("Scene rendering was invalidated during preparation.");
          if (expired()) throw timedOut();
          const current = outputSnapshot(this.scene, camera);
          if (this.camera() !== camera || snapshot.some((value, index) => value !== current[index]))
            throw new PreparationChanged("Scene camera or output changed during rendering preparation.");
        };
        try {
          await this.graph.prepare(camera, checkOutput, tolerate);
          checkOutput();
          const status = probeVariantSwaps(tolerate, () => this.graph.readiness(camera));
          if (status.ready) {
            this.failure = undefined;
            return { path: "frameGraph" as const };
          }
        } catch (error) {
          check();
          if (!(error instanceof PreparationChanged) && pending.generation === iteration) throw error;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
    })();
    pending.promise = promise;
    this.pending = pending;
    const settled = () => { if (this.pending === pending) this.pending = undefined; };
    void promise.then(settled, settled);
    return promise;
  }

  /** An explicit change may retry what failed before: a latched failure outlives the settings it came from. */
  clearFailure(): void {
    this.failure = undefined;
    this.graph.clearFailure();
  }

  /** A preparation is running (a latched failure is not one: it retries only when the view draws again). */
  get preparing(): boolean {
    return this.pending !== undefined;
  }

  /** No preparation is running and none has failed. Only then can an edit that
   * leaves every readiness input alone skip `invalidate()`: nothing is waiting
   * for a restart, and no latched failure needs the retry an invalidation grants. */
  get settled(): boolean {
    return !this.pending && this.failure === undefined;
  }

  /**
   * The view is holding its last image for effects the driver is still compiling
   * that its last frame waited for (`compileHolds` views only). The owner's game
   * waits too.
   */
  get holdingForCompiles(): boolean {
    return this.compileHold !== undefined;
  }

  /** True while strict readiness must be re-probed after an invalidation. */
  get readinessDirty(): boolean {
    this.refreshOutline();
    return this.graph.readinessDirty;
  }

  /** Strict readiness probes the graph ran; unchanged frames add none. */
  get strictReadinessChecks(): number {
    return this.graph.strictReadinessChecks;
  }

  diagnostics() { return this.graph.diagnostics(); }

  /** Builds the view's graph again with nothing changed, as a new run of frames: in a restored graphics context, and for `renderreset graph`. */
  rebuildGraph(): void {
    this.graph.rebuildGraph();
    this.invalidate();
  }

  /**
   * Loading owners require the prepared selected path, including after resize, drawing every requested variant: a
   * Material still drawing its previous Effect while a changed variant compiles is not ready here.
   */
  isReady(): boolean {
    return probeVariantSwaps(false, () => this.probeReady());
  }

  private probeReady(): boolean {
    this.refreshOutline();
    if (this.failure) throw this.failure;
    if (this.pending) return false;
    const camera = this.camera();
    if (this.disposed || this.scene.isDisposed || !camera) return false;
    flushSceneLatticeDeformers(this.scene);
    if (!this.graph.sceneStrictlyReady(camera)) {
      this.advanceReadiness(camera);
      return false;
    }
    // The strict scene probe is cached behind the graph's dirty flag; its own
    // readiness() re-probes only after an invalidation.
    const status = this.graph.readiness(camera);
    if (!status.ready) this.requestPreparation();
    return status.ready;
  }

  /** A frame the graph cannot draw yet (preparing, rebuilding, not ready) is
   * skipped and reported as not rendered.
   * Without presentation validation a drawn frame skips the post-draw probe and
   * is never readyForPresentation; the next frame's readiness admits again. */
  render(validatePresentation = true): ForwardSceneGraphResult & { rendered: boolean; readyForPresentation: boolean; reason?: string } {
    // Steady frames of a world view keep drawing a Material's previous Effect while its changed variant compiles
    // (a light switched off, a shadow lost, a grown light capacity) instead of holding the image; a frame that
    // validates a presentation waits for every requested variant.
    const tolerate = !validatePresentation && this.toleratesVariantSwaps();
    if (tolerate) {
      this.graph.recheckVariantSwaps();
      // Its cold variants are admitted whether or not a readiness round runs in this frame (`admitSteadyFirstDraws`).
      if (this.graph.warmsVariants) {
        const engine = this.scene.getEngine();
        withDrawPass(engine, "readiness", () => admitSteadyFirstDraws(engine), false);
      }
    }
    const outer = enterVariantSwaps(tolerate);
    try {
      return this.renderFrame(validatePresentation);
    } finally {
      leaveVariantSwaps(outer);
    }
  }

  private renderFrame(
    validatePresentation: boolean,
  ): ForwardSceneGraphResult & { rendered: boolean; readyForPresentation: boolean; reason?: string } {
    this.refreshOutline();
    // Re-derived every frame: a frame that draws, throws, or cannot draw for any
    // other reason (no camera, a failure, a paused redraw) ends the compile hold.
    const holding = this.compileHold;
    this.compileHold = undefined;
    const camera = this.camera();
    if (this.disposed || this.scene.isDisposed || !camera)
      return { path: "frameGraph", reason: "Scene is not ready to render.", rendered: false, readyForPresentation: false };
    flushSceneLatticeDeformers(this.scene);
    findSceneReflectionProbes(this.scene)?.group();
    // A validated frame of a view that draws steady frames (a frame report's) refuses a pending swap, yet only a
    // tolerant round admits the new variant, and such frames repeat until one draws. It first probes as a steady frame
    // does, so the swap completes and the strict probe below sees the new variant.
    if (validatePresentation && this.graph.warmsVariants && this.toleratesVariantSwaps()) {
      this.graph.recheckVariantSwaps();
      this.probeTolerantly(camera);
    }
    if (!this.graph.sceneStrictlyReady(camera)) {
      this.compileHold = this.holdsForCompiles(holding, this.advanceReadiness(camera));
      return { path: "frameGraph", reason: "Scene is not ready to render.", rendered: false, readyForPresentation: false };
    }
    // Dynamic cable bounds must reach shadow admission before its cached caster
    // decision. The scene observer covers direct/native Scene.render callers.
    flushSceneCables(this.scene);
    flushDynamicRuntimeMeshes(this.scene);
    const status = this.graph.readiness(camera);
    if (!status.ready) this.requestPreparation();
    // Draw on readiness's admission; graph preparation or invalidation re-admits.
    const result = this.graph.render(camera, true, true);
    // A graph that is still preparing or probing its passes' variants holds the
    // image as an unready scene does; a skipped draw for any other reason does not.
    if (result.rendered === false && !status.ready) this.compileHold = this.holdsForCompiles(holding, status);
    if (result.rendered !== false) this.compileHoldReleased = false;
    // From its first steady frame, the view's readiness rounds make the Effects they request first cold.
    if (result.rendered !== false && variantSwapsTolerated()) this.graph.warmsVariants = true;
    if (result.rendered !== false && this.editorOverlay) {
      const capture = activeRenderFrameCapture(this.scene.getEngine());
      if (capture) this.captureOverlay(capture, camera);
      else this.editorOverlay(camera);
    }
    if (!validatePresentation && result.rendered !== false) return result.drewOutput ? STEADY_OUTPUT : STEADY;
    const after = this.graph.readiness(camera);
    return { ...result, rendered: result.rendered !== false,
      readyForPresentation: result.rendered !== false && !this.pending && status.ready && after.ready };
  }

  // What a frame rarely does stands on its own: a closure's variables are made at every call of the one that holds it.
  private probeTolerantly(camera: Camera): void {
    probeVariantSwaps(true, () => this.graph.sceneStrictlyReady(camera));
  }

  private captureOverlay(capture: NonNullable<ReturnType<typeof activeRenderFrameCapture>>, camera: Camera): void {
    capture.stage(this.scene, { name: "Viewport editor overlay", kind: "overlay" }, () => this.editorOverlay?.(camera));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.editorOverlay = undefined;
    this.outlineView = undefined;
    this.invalidate();
    this.detachReadinessDirty();
    this.stopContextWatch();
    this.releaseWaterPlanarReflections();
    this.graph.dispose();
  }

  /** Whether the view's steady frames draw a Material's previous Effect while its changed variant compiles. */
  private toleratesVariantSwaps(): boolean {
    return (this.seamless || (this.compileHolds && !this.auxiliaryCamera)) && sceneBindsPreviousEffects(this.scene);
  }

  /** The view's camera: an auxiliary view's own, otherwise the scene's active camera. */
  private camera(): Camera | null {
    return this.auxiliaryCamera ?? this.scene.activeCamera;
  }

  /**
   * Ends a preparation the view asked for itself (a frame or a readiness question found it unprepared); an owner's
   * goes on. For an owner about to replace what the view draws and prepare it itself (a game's Scene load): left
   * running, that preparation restarts for every invalidation of the load and builds a graph for each.
   */
  supersedeRequestedPreparation(): void {
    this.requestsSuperseded += 1;
    // The owner's `prepare()` must not join the one that is ending: it starts its own once that has settled.
    if (this.requested && this.pending === this.requested) this.requested.generation = Number.NaN;
    this.requested = undefined;
  }

  private requestPreparation(): void {
    if (this.pending?.generation === this.generation) return;
    // An auxiliary view retries a failed preparation (a refused budget, an
    // unsupported scene) at most once per AUXILIARY_RETRY_MS instead of every
    // frame, warning once per distinct failure. Its owner keeps the last image.
    if (this.auxiliaryCamera && this.failure !== undefined) {
      if (performance.now() - this.failedAt < AUXILIARY_RETRY_MS) return;
      this.failure = undefined;
      this.graph.clearFailure();
    }
    const generation = this.generation;
    // Nothing awaits this preparation; the view's steady frames draw once it is done. It probes as they do, whoever
    // asked (Play's end-of-frame readiness question is strict): a strict one would hold them until every swapped
    // variant compiled. A strict question asks again once it is done. Until the view draws steady frames (loading,
    // its starting-state draw and first presentation), what draws next is a strict frame, so it probes strictly.
    const tolerate = this.toleratesVariantSwaps() && this.graph.warmsVariants;
    const request = this.requestsSuperseded;
    const current = () => {
      if (request !== this.requestsSuperseded) throw new PreparationChanged("Scene rendering preparation was superseded by its owner's.");
    };
    const preparation = this.prepare(current, { tolerateVariantSwaps: tolerate });
    this.requested = this.pending;
    void preparation.catch((error: unknown) => {
      if (this.disposed || generation !== this.generation || request !== this.requestsSuperseded) return;
      this.failure = error;
      this.failedAt = performance.now();
      const message = String(error);
      if (this.auxiliaryCamera && message !== this.warnedFailure) {
        this.warnedFailure = message;
        console.warn(`[render] A Render Target Capture's own view is not drawn while its preparation fails: ${message}`);
      }
    });
  }

  private advanceReadiness(camera: Camera): ForwardSceneGraphReadiness {
    // A shader probe can still refer to the previous shadow layout. Admit the
    // requested lights/maps and prepare their graph even while that probe is
    // false, or neither the old shaders nor the new resources can progress.
    // A temporary check on current resources must recover on the next ready
    // frame without starting an unnecessary asynchronous preparation wait.
    // Dynamic geometry uploads remain behind successful scene admission.
    // The scene probe that brought the frame here failed: the next frame's probes again, this one's would repeat it.
    const status = this.graph.readiness(camera, false);
    if (status.preparationRequired) this.requestPreparation();
    return status;
  }

  /**
   * The compile hold after a frame that was not drawn because its scene or graph
   * is not ready: it starts when the driver reports one of the view's own effects
   * (those its readiness probes requested, never a preview's or thumbnail's on
   * the shared Engine) still compiling, and lasts until a frame draws, so the
   * game never resumes under a picture that is still frozen. Waits that compile
   * nothing (a graph rebuilt for a resize or a resolution step, a texture still
   * decoding) hold the image only, as do errors (a latched failure, an
   * unsupported scene). A run also ends without a drawn frame when one of its
   * effects failed to link, when none was pending and no preparation ran for
   * `COMPILE_HOLD_STALL_MS`, and at `SCENE_DRIVER_COMPILE_TIMEOUT_MS`; the image
   * stays held and the same wait starts no second hold. Links that complete
   * inside the call never leave a pending effect to wait for.
   */
  private holdsForCompiles(holding: CompileHold | undefined, status: ForwardSceneGraphReadiness): CompileHold | undefined {
    if (!this.compileHolds || this.auxiliaryCamera || this.compileHoldReleased || this.failure !== undefined ||
      status.reason !== undefined) return undefined;
    const now = performance.now();
    const own = this.graph.requestedEffects;
    const pending = own.size ? pendingDriverEffects(this.scene.getEngine()).filter(([, effect]) => own.has(effect)) : [];
    if (!holding) return pending.length ? { since: now, activeAt: now, effects: new Set(pending.map(([, effect]) => effect)) } : undefined;
    for (const [, effect] of pending) holding.effects.add(effect);
    if (pending.length || this.pending) holding.activeAt = now;
    const failed = [...holding.effects].some((effect) => effect.getCompilationError());
    if (!failed && now - holding.activeAt < COMPILE_HOLD_STALL_MS && now - holding.since < SCENE_DRIVER_COMPILE_TIMEOUT_MS) return holding;
    this.compileHoldReleased = true;
    return undefined;
  }

  /** A corrected contribution may retry a failed preparation. Membership and
   * style changes neither cancel nor rebuild a graph; the graph notices the
   * revision itself and re-probes only the outline task. */
  private refreshOutline(): void {
    const revision = this.outlineView?.revision ?? -1;
    if (revision === this.outlineRevision) return;
    this.outlineRevision = revision;
    this.clearFailure();
  }
}
