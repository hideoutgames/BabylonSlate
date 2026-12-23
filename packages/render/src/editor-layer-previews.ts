import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  layerComponentCanvasDesign,
  layerComponentCanvasRect,
  layerComponentPreviewKey,
  layerComponentTargetSize,
  parseLayerComponentProperties,
  type LayerComponentPreview,
  type SceneLayerRect,
} from "@haptic/core";
import { onContextRestored } from "./context-restore";
import { createDepthTextureTarget } from "./depth-texture-target";
import { EditorSceneSync, type EditorSceneSyncOptions } from "./editor-scene-sync";
import type { MeshAssetContext } from "./mesh-assets";
import { configureOverlayPaintOrder, OverlayPaintOrder } from "./overlay-paint-order";
import { pinFullRenderQuality } from "./render-settings";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { RENDERING_GROUP } from "./sorting";
import { bitmapGlyphRasterScale } from "./text2d-bitmap";

/** One source the editor previews (`LayerComponentPreview`). */
export type EditorLayerPreviewEntry = LayerComponentPreview;

/** What makes components share one preview (`layerComponentPreviewKey`). */
export const layerPreviewKey = layerComponentPreviewKey;

type Preview = {
  key: string;
  scene: Scene;
  camera: UniversalCamera;
  sync: EditorSceneSync;
  renderer: SceneRenderCoordinator;
  target: RenderTargetTexture;
  /** The entry whose content the Scene holds, or is being applied. */
  applied: EditorLayerPreviewEntry | null;
  /** The target holds the applied content. */
  drawn: boolean;
  applying: Promise<void> | null;
  controller: AbortController | null;
};

/** The viewport's Material resolution, which each preview asks for its own Scene. */
export type EditorLayerPreviewMaterials = Pick<EditorSceneSyncOptions, "resolveMaterial" | "releaseMaterialInstance" | "validateMaterialParameter">;

/**
 * The Scene and Prefab editors' Layer Component previews: per source and Draw Size, an offscreen 2D Scene on the
 * project Engine holding the content as the Scene Layer or Prefab editor shows it, drawn once into a target whenever
 * its content changes. Components' meshes sample that target (`texture`), so an edit reaches every component showing
 * the source without rebuilding them. Previews never draw on the viewport's canvas, and run no scripts.
 */
export class EditorLayerPreviews {
  private readonly previews = new Map<string, Preview>();
  private readonly engine: AbstractEngine;
  private readonly assets: () => MeshAssetContext | undefined;
  private readonly onDrawn: () => void;
  private entries = new Map<string, EditorLayerPreviewEntry>();
  private disposed = false;
  private readonly materials: EditorLayerPreviewMaterials;

  constructor(engine: AbstractEngine, assets: () => MeshAssetContext | undefined, onDrawn: () => void, materials: EditorLayerPreviewMaterials = {}) {
    this.materials = materials;
    this.engine = engine;
    this.assets = assets;
    this.onDrawn = onDrawn;
  }

  /**
   * The sources the open document shows: new content is applied and drawn. A preview whose source is not listed (yet:
   * a closed Scene Layer still loading, or no longer) keeps its target, which components' meshes hold, until the view
   * is disposed.
   */
  set(entries: readonly EditorLayerPreviewEntry[]): void {
    this.entries = new Map(entries.map((entry) => [entry.key, entry]));
    for (const entry of this.entries.values()) {
      const preview = this.previews.get(entry.key);
      if (preview && preview.applied !== entry) this.apply(preview, entry);
    }
  }

  /**
   * Applies the source of every preview shown again, for what was installed since: a Texture, Sprite, Model or Material
   * it draws. One whose source is no longer listed takes it when it is listed again.
   */
  refresh(): void {
    for (const preview of this.previews.values()) {
      if (preview.applied && this.entries.has(preview.key)) this.apply(preview, preview.applied);
      else preview.applied = null;
    }
  }

  /** The Material `guid` finished compiling for `scene`: the preview that draws in it shows it. */
  refreshMaterial(scene: Scene, guid: string): void {
    for (const preview of this.previews.values()) if (preview.scene === scene) preview.sync.refreshMaterialsCoalesced(guid);
  }

  /** A component's texture for its source at its Draw Size (`layerPreviewKey`); its content appears once drawn. */
  texture(properties: Record<string, unknown>): RenderTargetTexture | null {
    if (this.disposed) return null;
    const key = layerPreviewKey(properties);
    if (!key) return null;
    let preview = this.previews.get(key);
    if (!preview) {
      preview = this.create(key, parseLayerComponentProperties(properties).drawSize);
      this.previews.set(key, preview);
      const entry = this.entries.get(key);
      if (entry) this.apply(preview, entry);
    }
    return preview.target;
  }

  /** Draws every preview whose content changed and is ready, before the viewport draws; called once a frame. */
  renderPending(): void {
    let drew = false;
    for (const preview of this.previews.values()) {
      if (preview.drawn || preview.applying || !preview.applied) continue;
      const frame = preview.renderer.render(true);
      if (frame.rendered && frame.readyForPresentation) {
        preview.drawn = true;
        drew = true;
      }
    }
    if (drew) this.onDrawn();
  }

  /** Whether any preview still has content to draw. */
  get pending(): boolean {
    for (const preview of this.previews.values()) if (!preview.drawn && preview.applied) return true;
    return false;
  }

  /** Resolves once every preview's renderer is released, and its Scene and target with it. */
  dispose(): Promise<void> {
    this.disposed = true;
    const released = [...this.previews.values()].map((preview) => this.release(preview));
    this.previews.clear();
    return Promise.all(released).then(() => {});
  }

  private create(key: string, drawSize: readonly [number, number]): Preview {
    const scene = new Scene(this.engine);
    scene.lightsEnabled = false;
    scene.skipPointerMovePicking = true;
    scene.autoClear = true;
    scene.autoClearDepthAndStencil = true;
    scene.clearColor = new Color4(0, 0, 0, 0);
    pinFullRenderQuality(scene);
    const camera = new UniversalCamera("layerPreviewCamera", new Vector3(0, 0, -10), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    // At the texels per design pixel Play's World panels draw at (`createLayerHostTarget`).
    const size = layerComponentTargetSize(drawSize, this.engine.getCaps().maxTextureSize, bitmapGlyphRasterScale());
    // As Play and the Scene Layer tab draw a layer: in hierarchy order, its text with smooth edges.
    configureOverlayPaintOrder(scene, new OverlayPaintOrder(), RENDERING_GROUP.background);
    const target = createDepthTextureTarget(`layerPreview:${key}`, size, scene);
    target.hasAlpha = true;
    camera.outputRenderTarget = target;
    const { resolveMaterial, releaseMaterialInstance, validateMaterialParameter } = this.materials;
    // Materials compile for the preview's own Scene, as the Scene Layer tab's do for its. What loads after its content
    // was applied (a Texture, a Model, a Material) invalidates the sync, and the preview draws once more.
    const sync = new EditorSceneSync(scene, { invalidate: () => this.redraw(key) }, {
      preparationPriority: "background", releaseMaterialInstance, validateMaterialParameter,
      ...(resolveMaterial ? { resolveMaterial: (guid: string, options?: Parameters<typeof resolveMaterial>[1]) => resolveMaterial(guid, { ...options, scene }) } : {}),
    });
    // The restored context's target is empty.
    onContextRestored(scene, () => this.redraw(key));
    return { key, scene, camera, sync, renderer: new SceneRenderCoordinator(scene), target, applied: null, drawn: false, applying: null, controller: null };
  }

  private redraw(key: string): void {
    const preview = this.previews.get(key);
    if (!preview) return;
    preview.drawn = false;
    this.onDrawn();
  }

  private apply(preview: Preview, entry: EditorLayerPreviewEntry): void {
    preview.applied = entry;
    preview.drawn = false;
    const assets = this.assets();
    // The content's layer units are design pixels, as Play lays the hosted layer out.
    const canvas = layerComponentCanvasRect(layerComponentCanvasDesign(entry.drawSize, entry.rootAnchor));
    frameCanvas(preview.camera, canvas);
    preview.controller?.abort();
    const controller = new AbortController();
    preview.controller = controller;
    const applying = preview.sync.applyAsync(entry.scene, { signal: controller.signal, assets: { ...assets, layerSpace: true } })
      .catch(() => {})
      .then(() => {
        if (preview.applying !== applying) return;
        preview.applying = null;
        // The authored background stays out: the preview is transparent where nothing draws.
        preview.scene.clearColor = new Color4(0, 0, 0, 0);
        this.onDrawn();
      });
    preview.applying = applying;
  }

  private release(preview: Preview): Promise<void> {
    preview.applying = null;
    preview.controller?.abort();
    preview.camera.outputRenderTarget = null;
    preview.sync.dispose();
    void preview.renderer.retire().catch(() => {});
    const dispose = () => {
      preview.target.dispose();
      preview.scene.dispose();
    };
    return preview.renderer.whenReleased().then(dispose, dispose);
  }
}

/** An orthographic window of exactly the canvas. */
function frameCanvas(camera: UniversalCamera, canvas: SceneLayerRect): void {
  camera.position.set(canvas.center[0], canvas.center[1], -10);
  camera.setTarget(new Vector3(canvas.center[0], canvas.center[1], 0));
  camera.orthoLeft = -canvas.width / 2;
  camera.orthoRight = canvas.width / 2;
  camera.orthoTop = canvas.height / 2;
  camera.orthoBottom = -canvas.height / 2;
}
