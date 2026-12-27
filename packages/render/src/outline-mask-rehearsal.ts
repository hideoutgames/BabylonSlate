// Its FrameGraph work needs Babylon's engine extensions on any Engine, including one a caller made without createEngine.
import "./babylon-registrations";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Scene } from "@babylonjs/core/scene";
import { LightNeutralObjectRendererTask } from "./light-neutral-tasks";
import { ownSceneFrameGraph, releaseSceneFrameGraph } from "./scene-frame-graphs";
import { withSceneReadinessState } from "./scene-readiness-signal";
import { makingSelectionVariants } from "./selection-variants";
import type { Rehearsal } from "./selection-warm-up";
import type { SharedOutlineView } from "./shared-outline";
import { SharedOutlineMaskRenderer } from "./shared-outline-mask";
import { registerSharedOutlineShaders } from "./shared-outline-shaders";

/**
 * The selection group's mask pass on 1×1 targets of the formats the view's own mask has, for the programs a selection
 * draws its meshes with: compiled and drawn here before anything is selected, they are what the view's mask then finds.
 * It keeps their outline variants, and so the programs, until it is disposed or the mesh or its Material goes. The
 * picture never shows it, and a mesh that is not selected writes nothing in the group's mask.
 */
export class OutlineMaskRehearsal {
  private readonly scene: Scene;
  private readonly view: SharedOutlineView;
  private readonly graph: FrameGraph;
  private readonly objects: LightNeutralObjectRendererTask;
  private readonly renderer: SharedOutlineMaskRenderer;
  private built = false;
  private disposed = false;

  constructor(scene: Scene, camera: Camera, view: SharedOutlineView) {
    this.scene = scene;
    this.view = view;
    registerSharedOutlineShaders();
    this.graph = new FrameGraph(scene);
    ownSceneFrameGraph(scene, this.graph);
    const target = (name: string, format: number, type: number) => this.graph.textureManager.createRenderTargetTexture(`Outline Rehearsal ${name}`, {
      size: { width: 1, height: 1 }, sizeIsPercentage: false,
      options: { createMipMaps: false, samples: 1, formats: [format], types: [type], useSRGBBuffers: [false] },
    });
    const objects = this.objects = new LightNeutralObjectRendererTask("Outline Rehearsal", this.graph, scene, { doNotChangeAspectRatio: true });
    objects.targetTexture = target("Identity", Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_UNSIGNED_BYTE);
    objects.depthTexture = target("Depth", Constants.TEXTUREFORMAT_DEPTH32_FLOAT, Constants.TEXTURETYPE_FLOAT);
    objects.camera = camera;
    objects.objectList = { meshes: [], particleSystems: [] };
    objects.disableImageProcessing = true;
    objects.renderParticles = false; objects.renderSprites = false;
    objects.enableBoundingBoxRendering = false; objects.enableOutlineRendering = false;
    view.owner.registerRenderPass(objects.objectRenderer.renderPassId);
    this.renderer = new SharedOutlineMaskRenderer(objects.objectRenderer, view, "selection");
    this.graph.addTask(objects);
    void this.graph.buildAsync(false).then(() => { this.built = true; }, (error: unknown) => {
      if (!this.disposed) console.warn(`[render] The outline rehearsal could not be built: ${String(error)}`);
    });
  }

  /** One step for `mesh`: compiles the program its selection draws with, then draws it once where `isNew` says none has. */
  rehearse(mesh: AbstractMesh, camera: Camera, isNew: (effect: Effect) => boolean): Rehearsal {
    if (!this.built || this.disposed) return "waiting";
    const { objects } = this;
    objects.camera = camera;
    objects.objectList = { meshes: [mesh], particleSystems: [] };
    try {
      return withSceneReadinessState(this.scene, () => {
        if (!makingSelectionVariants(this.scene, () => objects.isReady())) return "waiting";
        // An instance draws in its source's batch, through the source's sub-meshes.
        const drawn = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
        const effects = [mesh, drawn].flatMap((each) => each.subMeshes ?? []).map((subMesh) => subMesh._getDrawWrapper(objects.objectRenderer.renderPassId)?.effect);
        if (!effects.some((effect) => effect && isNew(effect))) return "ready";
        this.graph.execute();
        return "drew";
      });
    } finally {
      objects.objectList = { meshes: [], particleSystems: [] };
      objects.objectRenderer.renderList = [];
      this.renderer.forgetCompilesAhead();
    }
  }

  /** Lets go of the variants of meshes that went and Materials that were replaced. */
  prune(): void {
    if (!this.disposed) this.renderer.prune(false);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.dispose();
    this.view.owner.retireRenderPass(this.objects.objectRenderer.renderPassId);
    releaseSceneFrameGraph(this.scene, this.graph);
    this.objects.dispose();
    this.graph.dispose();
    this.view.owner.trackRelease(this.renderer.whenReleased());
  }
}
