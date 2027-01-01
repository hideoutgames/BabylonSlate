import { renderActorEffectToRef, renderLayoutWorldMatrix } from "./render-transform";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { TargetCamera } from "@babylonjs/core/Cameras/targetCamera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";
import type { Scene } from "@babylonjs/core/scene";
import type { DeepImmutable } from "@babylonjs/core/types";
import type { SceneLayerPostProcessPanelPayload } from "@haptic/bridge";
import { OVERLAY_SURFACE_SIZE, type MaterialParameterValue, type ScenePostProcessEntry } from "@haptic/core";
import { registerSceneAuxiliaryViews } from "./scene-auxiliary-views";
import { setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";

/**
 * The layer mask of a Post-Processing Panel's content while its panel draws it: no layer camera sees it, so it draws
 * only through the panel's own view (which lists it), then reaches the layer as the panel's result.
 */
export const POST_PROCESS_PANEL_CONTENT_MASK = 0x10000000;
/** The layer mask of content a panel clips away whole (its rectangle is off screen): no camera draws it. */
export const POST_PROCESS_PANEL_HIDDEN_MASK = 0x20000000;
/** The id of a panel's single pass in the stack its view attaches. */
export const POST_PROCESS_PANEL_ENTRY_ID = "panel";

/**
 * The panel's result drawn at its place in the layer: premultiplied colour over what is beneath, which shows through by
 * one minus its coverage, as the shared stack's result is over the world. A role of its own, so that nothing else in the
 * layer's Scene draws with an instance that blends so.
 */
const PANEL_RESULT: UnlitMaterialKey = { textured: true, backFaceCulling: false, fog: false, role: "panel" };

/** A panel's view: draws its content through its Material into its output (`createView`). */
export interface PostProcessPanelView {
  /** Draws this frame (inside the layer's own frame); false when it is not ready yet or failed. */
  render(): boolean;
  setParameter(name: string, value: MaterialParameterValue): void;
  /** Stops it; its output is released once the returned promise settles. */
  retire(): Promise<void>;
}

export interface PostProcessPanelsOptions {
  /** A slot's actor root in this Scene (`binding.meshes`), with every visual of the actor beneath it. */
  slotRoot(slotId: number): AbstractMesh | null | undefined;
  /** A view of `scene` that draws `objects` through `camera` into its output through the one-pass `stack`. */
  createView(camera: TargetCamera, objects: FrameGraphObjectList, stack: ScenePostProcessEntry[]): PostProcessPanelView;
}

/** A pixel rectangle of the layer's output, bottom-up, in whole pixels. */
export interface PostProcessPanelRect { x: number; y: number; width: number; height: number }

type PanelState = {
  spec: SceneLayerPostProcessPanelPayload;
  /** Parameter values: the payload's, then live writes; a new view starts from them. */
  values: Map<string, MaterialParameterValue>;
  view: PanelGpuView | null;
  /** The view of the size the panel needs now, until it has drawn once and takes `view`'s place. */
  replacement: PanelGpuView | null;
  /** This frame's rectangle; null while it is off screen. */
  rect: PostProcessPanelRect | null;
  /** What its view draws this frame. */
  objects: AbstractMesh[];
  /**
   * This frame's world-space affine of the panel's turn (`postProcessPanelTurnToRef`) and the render transforms the
   * panel actor draws with (its own actor transform, the boxes it follows and its ancestors'; drawn = upright laid-out ·
   * effect), or null when they change nothing. The view takes it out of its content and the result quad puts it back, so
   * the processed picture is transformed once.
   */
  effect: Matrix | null;
  effectStorage: Matrix;
  /** Output pixels (bottom-up) back to where they lie on the upright panel, or null for a panel that is upright. */
  unturn: Matrix | null;
  unturnStorage: Matrix;
};

type PanelGpuView = {
  width: number;
  height: number;
  camera: TargetCamera;
  output: RenderTargetTexture;
  quad: Mesh;
  objectList: FrameGraphObjectList;
  renderer: PostProcessPanelView;
  /** Its output holds a drawn result: the layer shows it in place of the content. */
  presented: boolean;
  /** The view threw: its panel draws as a plain container until the panel list changes. */
  failed: boolean;
  /** Its camera's projection holds a panel effect's inverse (frozen until the next frame frames it). */
  skewed: boolean;
};

/** The views a panel holds: the one it shows, then its replacement. */
function panelViews(panel: PanelState): PanelGpuView[] {
  return [panel.view, panel.replacement].filter((view) => view !== null);
}

/** The corners of a panel's rectangle in its actor's space: the centred `OVERLAY_SURFACE_SIZE` square. */
const HALF = OVERLAY_SURFACE_SIZE / 2;
const corners = [[-HALF, -HALF], [HALF, -HALF], [HALF, HALF], [-HALF, HALF]] as const;
const scratchCorner = new Vector3();
const scratchProjected = new Vector3();
const scratchViewProjection = new Matrix();
const scratchInverseView = new Matrix();
const scratchCentre = new Vector3();
const scratchScale = new Vector3();
const scratchRotation = new Quaternion();
const scratchPosition = new Vector3();

/** Quads drawing panel results; a Desired layer's content bounds leave them out. */
const resultQuads = new WeakSet<AbstractMesh>();
const scratchPanelWorld = new Matrix();
const scratchTurn = new Matrix();
const scratchTurned = new Matrix();
const scratchPick = new Vector3();
const scratchToPixels = new Matrix();
const scratchDrawnWorld = new Matrix();
const scratchFromPixels = new Matrix();
const scratchEffectInverse = new Matrix();
const scratchPreimage = new Matrix();
const scratchSkew = new Matrix();
const scratchQuadTrs = new Matrix();
const scratchQuadPivot = new Matrix();

/** Whether `mesh` draws a Post-Processing Panel's result rather than layer content. */
/** The mesh name of a slot's Post-Processing Panel result: it draws in the panel actor's place in the paint order. */
export function postProcessPanelResultName(slotId: number): string {
  return `postProcessPanelResult:${slotId}`;
}

export function isPostProcessPanelResult(mesh: AbstractMesh): boolean {
  return resultQuads.has(mesh);
}

type PixelBounds = { minX: number; minY: number; maxX: number; maxY: number };

/** The output-pixel bounds (bottom-up) of `points` (world space, z 0 in the panel's frame) mapped by `world` then `toPixels`. */
function pixelBounds(world: DeepImmutable<Matrix>, toPixels: Matrix,points: readonly (readonly [number, number])[]): PixelBounds {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const [x, y] of points) {
    Vector3.TransformCoordinatesToRef(scratchCorner.set(x, y, 0), world, scratchCorner);
    Vector3.TransformCoordinatesToRef(scratchCorner, toPixels, scratchProjected);
    bounds.minX = Math.min(bounds.minX, scratchProjected.x); bounds.maxX = Math.max(bounds.maxX, scratchProjected.x);
    bounds.minY = Math.min(bounds.minY, scratchProjected.y); bounds.maxY = Math.max(bounds.maxY, scratchProjected.y);
  }
  return bounds;
}

/** World to output pixels, bottom-up: the view-projection, then NDC to pixels. */
function outputPixelsToRef(camera: Camera, width: number, height: number, out: Matrix): Matrix {
  camera.getViewMatrix().multiplyToRef(camera.getProjectionMatrix(), scratchViewProjection);
  Matrix.FromValuesToRef(width / 2, 0, 0, 0, 0, height / 2, 0, 0, 0, 0, 1, 0, width / 2, height / 2, 0, 1, out);
  return scratchViewProjection.multiplyToRef(out, out);
}

/** The angle of a frame's X axis (`a`, `b`) and Y axis (`c`, `d`); the smaller of the two readings of a mirrored one. */
function turnAngle(a: number, b: number, c: number, d: number): number {
  const byX = Math.atan2(b, a);
  if (a * d - b * c >= 0) return byX;
  const byY = Math.atan2(-c, d);
  return Math.abs(byY) < Math.abs(byX) ? byY : byX;
}

/**
 * How a panel stands turned in `camera`'s view (by its actor's rotation, one above it or the Layer Camera's), as the
 * world-space turn about its centre: laid-out = upright · `out`. False, and identity, for an upright one.
 */
export function postProcessPanelTurnToRef(root: AbstractMesh, camera: Camera, out: Matrix): boolean {
  root.computeWorldMatrix(true);
  const view = camera.getViewMatrix();
  renderLayoutWorldMatrix(root, scratchPanelWorld).multiplyToRef(view, scratchTurned);
  const m = scratchTurned.m, angle = turnAngle(m[0]!, m[1]!, m[4]!, m[5]!);
  if (!(Math.abs(angle) > 1e-5)) { out.copyFrom(Matrix.IdentityReadOnly); return false; }
  const x = m[12]!, y = m[13]!, cos = Math.cos(angle), sin = Math.sin(angle);
  Matrix.RotationZToRef(angle, scratchTurned);
  scratchTurned.setTranslationFromFloats(x - x * cos + y * sin, y - x * sin - y * cos, 0);
  view.invertToRef(scratchInverseView);
  view.multiplyToRef(scratchTurned, out);
  out.multiplyToRef(scratchInverseView, out);
  return true;
}

/**
 * Where a panel (its actor's centred `OVERLAY_SURFACE_SIZE` square, sized by the actor's scale as a 2D Panel is) lands in the layer's
 * output, clamped to the output: per axis, its laid-out extent rounded up, from the first pixel whose centre it covers.
 * So it holds every pixel the panel covers, and its size does not depend on where the panel lies: one that only moves
 * keeps its target. Null when nothing of it is on screen.
 *
 * With `effect`, the world-space affine of the render transforms the panel and its content draw with (drawn =
 * laid-out · `effect`), the rectangle is still the laid-out one (its result quad is drawn with `effect`), but what
 * is on screen is the transformed quad: null when that misses the output, and the rectangle is clamped to the part
 * whose transformed image can reach the output (the output's preimage under `effect`) rather than to the output.
 *
 * With `turn` (`postProcessPanelTurnToRef`), which `effect` then holds as well, it is the panel's upright rectangle.
 */
export function postProcessPanelRect(root: AbstractMesh, camera: Camera, width: number, height: number, effect?: Matrix | null, turn?: Matrix | null): PostProcessPanelRect | null {
  // Moved since the last frame drew it: a pose read before the frame recomputes it.
  root.computeWorldMatrix(true);
  // The laid-out square: a render transform moves what the panel draws as one picture, never the panel's rectangle.
  const world = renderLayoutWorldMatrix(root, scratchPanelWorld);
  if (turn) world.multiplyToRef(turn.invertToRef(scratchTurned), world);
  outputPixelsToRef(camera, width, height, scratchToPixels);
  const laidOut = pixelBounds(world, scratchToPixels, corners);
  if (!Number.isFinite(laidOut.minX + laidOut.minY + laidOut.maxX + laidOut.maxY)) return null;
  let clamp: PixelBounds = { minX: 0, minY: 0, maxX: width, maxY: height };
  if (effect) {
    // A transform that collapses the panel draws nothing of it.
    const m = effect.m;
    if (!(Math.abs(m[0]! * m[5]! - m[1]! * m[4]!) > 1e-12)) return null;
    world.multiplyToRef(effect, scratchDrawnWorld);
    const drawn = pixelBounds(scratchDrawnWorld, scratchToPixels, corners);
    if (!(drawn.maxX > 0 && drawn.minX < width && drawn.maxY > 0 && drawn.minY < height)) return null;
    // Output pixels back to laid-out pixels: toPixels⁻¹ · effect⁻¹ · toPixels.
    scratchToPixels.invertToRef(scratchFromPixels);
    effect.invertToRef(scratchEffectInverse);
    scratchFromPixels.multiplyToRef(scratchEffectInverse, scratchPreimage);
    scratchPreimage.multiplyToRef(scratchToPixels, scratchPreimage);
    clamp = pixelBounds(Matrix.IdentityReadOnly, scratchPreimage, [[0, 0], [width, 0], [width, height], [0, height]]);
  }
  // A hair of float error at an exact pixel edge must not grow the target by a pixel.
  const first = (min: number) => Math.ceil(min - 0.5 - 1e-4);
  const size = (min: number, max: number) => Math.max(1, Math.ceil(max - min - 1e-4));
  const left = first(laidOut.minX), bottom = first(laidOut.minY);
  const x0 = Math.max(Math.floor(clamp.minX), left), y0 = Math.max(Math.floor(clamp.minY), bottom);
  const x1 = Math.min(Math.ceil(clamp.maxX), left + size(laidOut.minX, laidOut.maxX));
  const y1 = Math.min(Math.ceil(clamp.maxY), bottom + size(laidOut.minY, laidOut.maxY));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/** A panel's target holds at most this many times the output's pixels. */
export const POST_PROCESS_PANEL_MAX_OUTPUT_PIXELS = 4;

/**
 * The size of a panel's target for its rectangle: the rectangle's own pixels, unless that passes the engine's largest
 * texture on a side or `POST_PROCESS_PANEL_MAX_OUTPUT_PIXELS` times the output's pixel count (a large rectangle a
 * render transform scales down onto the screen can): then the same aspect at the largest scale that fits. The view
 * still frames the whole rectangle and the result quad still covers it, at the lower resolution.
 */
export function postProcessPanelTargetSize(rect: PostProcessPanelRect, outputWidth: number, outputHeight: number, maxTextureSize: number): { width: number; height: number } {
  const budget = POST_PROCESS_PANEL_MAX_OUTPUT_PIXELS * Math.max(1, outputWidth * outputHeight);
  const scale = Math.min(1, maxTextureSize / rect.width, maxTextureSize / rect.height, Math.sqrt(budget / (rect.width * rect.height)));
  if (!(scale < 1)) return { width: rect.width, height: rect.height };
  const side = (pixels: number) => Math.max(1, Math.min(maxTextureSize, Math.floor(pixels * scale)));
  return { width: side(rect.width), height: side(rect.height) };
}

/**
 * A Scene Layer's Post-Processing Panels. Each enabled panel with a Material draws its content (the meshes of its
 * content slots) through its own camera, which frames exactly the panel's on-screen rectangle of the layer camera's
 * view, into a target of that rectangle's size in pixels, runs its Material over it, and puts the result in the layer
 * as a quad covering the same pixels at the panel's depth, so it takes the panel's place in the layer's draw order.
 * The content then draws nowhere else (its layer mask hides it from the layer camera), and is cut to the rectangle.
 * Inner panels draw first: an outer panel's content draws an inner panel's quad. Until a panel's view has drawn once,
 * and while it cannot, its content draws as under a plain parent. A panel whose target needs another size keeps showing
 * its view, over the current rectangle, until the replacement has drawn once.
 *
 * With no panel (none sent, or post-processing off) nothing here exists: no camera, target, view, quad or Scene hook.
 */
export class ScenePostProcessPanels {
  private readonly scene: Scene;
  private readonly options: PostProcessPanelsOptions;
  private readonly panels = new Map<number, PanelState>();
  /** In draw order: inner panels first. */
  private order: PanelState[] = [];
  /** Original layer masks of the meshes this frame or an earlier one masked. */
  private readonly masked = new Map<AbstractMesh, number>();
  private releaseDrawer: (() => void) | null = null;

  constructor(scene: Scene, options: PostProcessPanelsOptions) {
    this.scene = scene;
    this.options = options;
  }

  /** Whether any panel is sent for this layer. */
  get active(): boolean {
    return this.panels.size > 0;
  }

  /** Targets the panels hold now, for diagnostics and tests: a panel's view, then its unfinished replacement. */
  views(): Array<{ slotId: number; width: number; height: number; presented: boolean; rect: PostProcessPanelRect | null }> {
    return this.order.flatMap((panel) => panelViews(panel)
      .map((view) => ({ slotId: panel.spec.slotId, width: view.width, height: view.height, presented: view.presented, rect: panel.rect })));
  }

  /**
   * The layer's panels as the runtime sent them (`sceneLayerPostProcessPanels`). A panel whose Material or content
   * changed keeps its view when only content moved; a new Material starts a new view. Parameter values become the
   * payload's.
   */
  set(panels: readonly SceneLayerPostProcessPanelPayload[]): void {
    const next = new Map<number, PanelState>();
    for (const spec of panels) {
      if (next.has(spec.slotId)) continue;
      const previous = this.panels.get(spec.slotId);
      const values = new Map(Object.entries(spec.parameters ?? {}));
      if (previous && previous.spec.componentId === spec.componentId && previous.spec.materialGuid === spec.materialGuid) {
        const removed = [...previous.values.keys()].some((name) => !values.has(name));
        previous.spec = spec;
        previous.values = values;
        // A value going back to its default needs the pass rebuilt from the defaults.
        if (removed) this.dropViews(previous);
        else for (const view of panelViews(previous)) for (const [name, value] of values) view.renderer.setParameter(name, value);
        next.set(spec.slotId, previous);
        continue;
      }
      if (previous) this.dropViews(previous);
      next.set(spec.slotId, { spec, values, view: null, replacement: null, rect: null, objects: [], effect: null, effectStorage: new Matrix(), unturn: null, unturnStorage: new Matrix() });
    }
    for (const [slotId, panel] of this.panels) if (!next.has(slotId)) this.dropViews(panel);
    this.panels.clear();
    for (const [slotId, panel] of next) this.panels.set(slotId, panel);
    this.order = panels.flatMap((spec) => this.panels.get(spec.slotId)?.spec === spec ? [this.panels.get(spec.slotId)!] : []);
    if (this.panels.size === 0) this.release();
  }

  /** Whether the slot holds this layer's panel with that component and Material now. */
  holds(slotId: number, componentId: string | undefined, materialGuid: string): boolean {
    const panel = this.panels.get(slotId);
    return !!panel && (componentId === undefined || panel.spec.componentId === componentId) && panel.spec.materialGuid === materialGuid;
  }

  /** A live parameter write on a panel's Material Object; false for a panel or Material that is not this layer's now. */
  setParameter(slotId: number, componentId: string | undefined, materialGuid: string, name: string, value: MaterialParameterValue): boolean {
    const panel = this.panels.get(slotId);
    if (!panel || !this.holds(slotId, componentId, materialGuid)) return false;
    panel.values.set(name, value);
    for (const view of panelViews(panel)) view.renderer.setParameter(name, value);
    return true;
  }

  /**
   * Before the layer draws: frames each panel with the layer camera, builds the views it needs, and
   * decides what draws where this frame. `enabled` false (post-processing off) releases everything: the content
   * draws as under plain parents.
   */
  beforeRender(layerCamera: TargetCamera, outputWidth: number, outputHeight: number, enabled: boolean): void {
    if (!enabled || this.panels.size === 0) {
      this.releaseViews();
      return;
    }
    for (const panel of this.order) {
      const root = this.options.slotRoot(panel.spec.slotId);
      const live = !!root && !root.isDisposed();
      panel.effect = live && renderActorEffectToRef(root, panel.effectStorage) ? panel.effectStorage : null;
      const turn = live && postProcessPanelTurnToRef(root, layerCamera, scratchTurn) ? scratchTurn : null;
      panel.unturn = null;
      // Turned: the content draws upright, and the result turns with the panel before its render transforms move it.
      if (turn) {
        turn.multiplyToRef(panel.effect ?? Matrix.IdentityReadOnly, panel.effectStorage);
        panel.effect = panel.effectStorage;
        const toPixels = outputPixelsToRef(layerCamera, outputWidth, outputHeight, scratchToPixels);
        panel.unturn = panel.unturnStorage;
        toPixels.invertToRef(panel.unturn);
        panel.unturn.multiplyToRef(turn.invertToRef(scratchTurned), panel.unturn);
        panel.unturn.multiplyToRef(toPixels, panel.unturn);
      }
      panel.rect = live ? postProcessPanelRect(root, layerCamera, outputWidth, outputHeight, panel.effect, turn) : null;
      panel.objects = [];
      if (!panel.rect || !root) {
        // Off screen: its view keeps its target for when it returns.
        this.dropReplacement(panel);
        if (panel.view) panel.view.quad.setEnabled(false);
        continue;
      }
      const target = postProcessPanelTargetSize(panel.rect, outputWidth, outputHeight, this.scene.getEngine().getCaps().maxTextureSize);
      const { replacement } = panel;
      if (replacement && (replacement.presented || replacement.failed)) {
        if (panel.view) this.dropView(panel.view);
        panel.view = replacement;
        panel.replacement = null;
      }
      panel.view ??= this.createView(panel, target);
      if (panel.view.width === target.width && panel.view.height === target.height) this.dropReplacement(panel);
      // One at a time: a panel that changes size every frame would otherwise never finish one. A view that has not
      // drawn yet finishes at its own size first.
      else if (panel.view.presented && !panel.view.failed) panel.replacement ??= this.createView(panel, target);
      for (const view of panelViews(panel)) if (!view.failed) this.frame(view, panel.rect, root, layerCamera, outputWidth, outputHeight, panel.effect);
    }
    const presented = (panel: PanelState) => !!panel.rect && !!panel.view?.presented && !panel.view.failed;
    /** The panel whose result draws `panel`'s quad: the nearest presented panel holding it. */
    const holderAbove = (panel: PanelState): PanelState | null => {
      const seen = new Set<PanelState>([panel]);
      for (let slot = panel.spec.parentSlotId; slot !== null;) {
        const outer = this.panels.get(slot);
        if (!outer || seen.has(outer)) return null;
        if (presented(outer)) return outer;
        seen.add(outer);
        slot = outer.spec.parentSlotId;
      }
      return null;
    };
    const masks = new Map<AbstractMesh, number>();
    for (const panel of this.order) {
      const meshes = this.contentMeshes(panel);
      if (!panel.rect) {
        // Clipped away whole: nothing of it shows.
        for (const mesh of meshes) masks.set(mesh, POST_PROCESS_PANEL_HIDDEN_MASK);
        continue;
      }
      if (panel.view && !panel.view.failed) panel.objects.push(...meshes);
      const holder = presented(panel) ? panel : holderAbove(panel);
      if (holder) {
        if (holder !== panel) holder.objects.push(...meshes);
        for (const mesh of meshes) masks.set(mesh, POST_PROCESS_PANEL_CONTENT_MASK);
      }
      const quad = panel.view?.quad;
      if (!quad) continue;
      quad.setEnabled(presented(panel));
      if (!presented(panel)) continue;
      const outer = holderAbove(panel);
      if (outer) {
        outer.objects.push(quad);
        masks.set(quad, POST_PROCESS_PANEL_CONTENT_MASK);
      }
    }
    this.applyMasks(masks);
    for (const panel of this.order) {
      for (const view of panelViews(panel)) view.objectList.meshes = panel.objects;
    }
    this.releaseDrawer ??= registerSceneAuxiliaryViews(this.scene, () => this.draw());
  }

  /** Inside the layer's frame, before its objects: each panel's view, inner first. */
  private draw(): void {
    const scene = this.scene;
    const autoClear = scene.autoClear, autoClearDepthAndStencil = scene.autoClearDepthAndStencil;
    // A panel's view clears its own targets to transparent whatever the layer's own clears are.
    scene.autoClear = true;
    scene.autoClearDepthAndStencil = true;
    try {
      for (const panel of this.order) {
        if (!panel.rect) continue;
        for (const view of panelViews(panel)) {
          if (view.failed) continue;
          try {
            if (view.renderer.render()) view.presented = true;
          } catch (error) {
            view.failed = true;
            view.presented = false;
            view.quad.setEnabled(false);
            console.warn(`[render] Post-Processing Panel ${panel.spec.slotId} draws its content plainly: ${String(error)}`);
          }
        }
      }
    } finally {
      scene.autoClear = autoClear;
      scene.autoClearDepthAndStencil = autoClearDepthAndStencil;
    }
  }

  /** The actor roots of its content slots and every mesh beneath them. */
  private contentMeshes(panel: PanelState): AbstractMesh[] {
    const meshes: AbstractMesh[] = [];
    const seen = new Set<AbstractMesh>();
    for (const slotId of panel.spec.contentSlotIds) {
      const root = this.options.slotRoot(slotId);
      if (!root || root.isDisposed() || seen.has(root)) continue;
      seen.add(root);
      meshes.push(root);
      for (const mesh of root.getChildMeshes(false)) {
        if (seen.has(mesh) || resultQuads.has(mesh)) continue;
        seen.add(mesh);
        meshes.push(mesh);
      }
    }
    return meshes;
  }

  /** Masks this frame's meshes and gives every other mesh masked before its own mask back. */
  private applyMasks(masks: ReadonlyMap<AbstractMesh, number>): void {
    for (const [mesh, original] of this.masked) {
      if (masks.has(mesh)) continue;
      this.masked.delete(mesh);
      if (!mesh.isDisposed()) mesh.layerMask = original;
    }
    for (const [mesh, mask] of masks) {
      if (!this.masked.has(mesh)) {
        // Hidden from the camera already (a 0 mask): it stays so.
        if (mesh.layerMask === 0) continue;
        this.masked.set(mesh, mesh.layerMask);
      }
      if (mesh.layerMask !== mask) mesh.layerMask = mask;
    }
  }

  private createView(panel: PanelState, { width, height }: { width: number; height: number }): PanelGpuView {
    const scene = this.scene;
    const previous = scene.activeCamera;
    const camera = new TargetCamera(`postProcessPanelCamera:${panel.spec.slotId}`, Vector3.Zero(), scene, false);
    scene.activeCamera = previous;
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    // Its objects are listed: none is left out by its mask.
    camera.layerMask = 0xffffffff;
    const output = new RenderTargetTexture(`postProcessPanelOutput:${panel.spec.slotId}`, { width, height }, scene, {
      generateMipMaps: false, generateDepthBuffer: false, samplingMode: Texture.NEAREST_SAMPLINGMODE,
    });
    output.hasAlpha = true;
    // Only the view's graph writes it.
    output.renderList = [];
    camera.outputRenderTarget = output;
    const quad = CreatePlane(postProcessPanelResultName(panel.spec.slotId), { size: 1 }, scene);
    quad.isPickable = false;
    quad.rotationQuaternion = Quaternion.Identity();
    quad.setEnabled(false);
    resultQuads.add(quad);
    setUnlitMaterial(quad, PANEL_RESULT, {
      texture: output, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: true, textureAlpha: true,
      // Over what the layer's target holds already: its alpha covers as its colour does (`ALPHA_PREMULTIPLIED` would add it).
    }).alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
    const objectList: FrameGraphObjectList = { meshes: [], particleSystems: null };
    const stack: ScenePostProcessEntry[] = [{
      id: POST_PROCESS_PANEL_ENTRY_ID, materialGuid: panel.spec.materialGuid, enabled: true,
      parameters: Object.fromEntries(panel.values),
    }];
    let renderer: PostProcessPanelView;
    let failed = false;
    try {
      renderer = this.options.createView(camera, objectList, stack);
    } catch (error) {
      failed = true;
      console.warn(`[render] Post-Processing Panel ${panel.spec.slotId} draws its content plainly: ${String(error)}`);
      renderer = { render: () => false, setParameter: () => {}, retire: () => Promise.resolve() };
    }
    return { width, height, camera, output, quad, objectList, renderer, presented: false, failed, skewed: false };
  }

  /**
   * Points the view's camera at the panel's pixels of the layer camera's view (same pose, an orthographic window of
   * those pixels) and puts the quad over the same pixels at the panel's depth.
   *
   * With an `effect` (the render transforms the panel actor draws with), the view's projection is
   * `V⁻¹ · effect⁻¹ · V · P`: its content, drawn with the effect, lands where it is laid out, on the panel's untransformed
   * pixels (its own transforms inside the panel still apply), and the quad's pivot `TRS · effect · TRS⁻¹` draws the
   * processed picture with the effect, exactly, once. Without one both are as they would be without render transforms.
   */
  private frame(view: PanelGpuView, rect: PostProcessPanelRect, root: AbstractMesh, layer: TargetCamera, width: number, height: number, effect: Matrix | null): void {
    const camera = view.camera;
    // The layer camera's pose exactly, so both cameras share one view matrix.
    camera.position.copyFrom(layer.position);
    camera.rotation.copyFrom(layer.rotation);
    if (layer.rotationQuaternion) (camera.rotationQuaternion ??= Quaternion.Identity()).copyFrom(layer.rotationQuaternion);
    else if (camera.rotationQuaternion) camera.rotationQuaternion = null as unknown as Quaternion;
    camera.upVector.copyFrom(layer.upVector);
    camera.updateUpVectorFromRotation = layer.updateUpVectorFromRotation;
    camera.minZ = layer.minZ;
    camera.maxZ = layer.maxZ;
    const left = layer.orthoLeft ?? -width / 2, right = layer.orthoRight ?? width / 2;
    const bottom = layer.orthoBottom ?? -height / 2, top = layer.orthoTop ?? height / 2;
    const spanX = (right - left) / width, spanY = (top - bottom) / height;
    camera.orthoLeft = left + rect.x * spanX;
    camera.orthoRight = left + (rect.x + rect.width) * spanX;
    camera.orthoBottom = bottom + rect.y * spanY;
    camera.orthoTop = bottom + (rect.y + rect.height) * spanY;
    const viewMatrix = layer.getViewMatrix();
    viewMatrix.invertToRef(scratchInverseView);
    Vector3.TransformCoordinatesToRef(root.getAbsolutePosition(), viewMatrix, scratchCentre);
    scratchCentre.set(left + (rect.x + rect.width / 2) * spanX, bottom + (rect.y + rect.height / 2) * spanY, scratchCentre.z);
    Vector3.TransformCoordinatesToRef(scratchCentre, scratchInverseView, scratchPosition);
    scratchInverseView.decompose(scratchScale, scratchRotation);
    const quad = view.quad;
    if (!quad.position.equals(scratchPosition)) quad.position.copyFrom(scratchPosition);
    if (!quad.rotationQuaternion!.equals(scratchRotation)) quad.rotationQuaternion!.copyFrom(scratchRotation);
    scratchScale.set(rect.width * spanX, rect.height * spanY, 1);
    if (!quad.scaling.equals(scratchScale)) quad.scaling.copyFrom(scratchScale);
    if (effect) {
      camera.unfreezeProjectionMatrix();
      const projection = camera.getProjectionMatrix(true);
      viewMatrix.invertToRef(scratchSkew);
      effect.invertToRef(scratchEffectInverse);
      scratchSkew.multiplyToRef(scratchEffectInverse, scratchSkew);
      scratchSkew.multiplyToRef(viewMatrix, scratchSkew);
      scratchSkew.multiplyToRef(projection, projection);
      camera.freezeProjectionMatrix();
      view.skewed = true;
      Matrix.ComposeToRef(quad.scaling, quad.rotationQuaternion!, quad.position, scratchQuadTrs);
      scratchQuadTrs.invertToRef(scratchQuadPivot);
      scratchQuadTrs.multiplyToRef(effect, scratchQuadTrs);
      scratchQuadTrs.multiplyToRef(scratchQuadPivot, scratchQuadPivot);
    } else {
      if (view.skewed) {
        camera.unfreezeProjectionMatrix();
        camera.getProjectionMatrix(true);
        view.skewed = false;
      }
      scratchQuadPivot.copyFrom(Matrix.IdentityReadOnly);
    }
    if (!quad.getPivotMatrix().equalsWithEpsilon(scratchQuadPivot, 1e-9)) quad.setPivotMatrix(scratchQuadPivot, false);
  }

  private dropViews(panel: PanelState): void {
    this.dropReplacement(panel);
    if (panel.view) this.dropView(panel.view);
    panel.view = null;
  }

  private dropReplacement(panel: PanelState): void {
    if (panel.replacement) this.dropView(panel.replacement);
    panel.replacement = null;
  }

  private dropView(view: PanelGpuView): void {
    resultQuads.delete(view.quad);
    this.masked.delete(view.quad);
    view.quad.dispose();
    const camera = view.camera;
    camera.outputRenderTarget = null;
    void view.renderer.retire().catch(() => {}).then(() => {
      view.output.dispose();
      camera.dispose();
    });
  }

  private releaseViews(): void {
    for (const panel of this.panels.values()) {
      this.dropViews(panel);
      panel.rect = null;
      panel.objects = [];
    }
    this.applyMasks(new Map());
    this.releaseDrawer?.();
    this.releaseDrawer = null;
  }

  /** Every view, mask and hook goes: the layer's content draws as it would without panels. */
  release(): void {
    this.releaseViews();
  }

  /** A restored graphics context: the views are built again with the next frame. */
  invalidate(): void {
    this.releaseViews();
  }

  /** Whether a turned panel draws `mesh`: upright, and then turned with it, so what cuts the mesh cuts along its own turn. */
  drawsTurned(mesh: AbstractMesh): boolean {
    return this.masked.has(mesh) && this.order.some((panel) => panel.unturn && panel.view?.presented && panel.objects.includes(mesh));
  }

  /**
   * Whether a pick at output pixel (`x`, `y` from the top) may hit `mesh`: content a panel draws is hit only inside
   * that panel's rectangle and those of the panels holding it, as it shows; content clipped away whole is never hit.
   */
  allowsPick(mesh: AbstractMesh, x: number, y: number, outputHeight: number): boolean {
    if (this.masked.size === 0 || !this.masked.has(mesh)) return true;
    if (mesh.layerMask === POST_PROCESS_PANEL_HIDDEN_MASK) return false;
    if (mesh.layerMask !== POST_PROCESS_PANEL_CONTENT_MASK) return true;
    const bottomUp = outputHeight - y;
    const inside = (rect: PostProcessPanelRect, unturn: Matrix | null) => {
      const at = scratchPick.set(x, bottomUp, 0);
      if (unturn) Vector3.TransformCoordinatesToRef(at, unturn, at);
      return at.x >= rect.x && at.x < rect.x + rect.width && at.y >= rect.y && at.y < rect.y + rect.height;
    };
    for (const panel of this.order) {
      if (!panel.rect || !panel.view?.presented || !panel.objects.includes(mesh)) continue;
      const seen = new Set<PanelState>();
      for (let current: PanelState | undefined = panel; current && !seen.has(current);) {
        seen.add(current);
        if (current.rect && current.view?.presented && !inside(current.rect, current.unturn)) return false;
        current = current.spec.parentSlotId === null ? undefined : this.panels.get(current.spec.parentSlotId);
      }
      return true;
    }
    return true;
  }
}
