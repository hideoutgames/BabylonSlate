import { hasRenderTransform, renderLayoutWorldBounds, renderLayoutWorldCorners, renderLayoutWorldMatrix } from "./render-transform";
import { activeRenderFrameCapture } from "./render-frame-report";
import { fitsOrthographicDepth, OrthographicDepthFit } from "./ortho-depth-fit";
import { CameraShakeView, type CameraShakeViewOffset } from "./camera-shake-view";
import { PostProcessParameterState } from "./post-process-parameter-state";
import { overlayClipAllowsPoint } from "./overlay-layout-render";
import { isColliderVisualMesh } from "./collider-visual";
import { openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { pickBufferSize } from "./pick-coords";
import type { AttachedPostProcessStack } from "./post-process-material";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { Scene } from "@babylonjs/core/scene";
import type { CommandMessage, SceneLayerPostProcessPanelPayload } from "@haptic/bridge";
import {
  parseSceneLayerHitTest,
  type CameraView,
  normalizeSceneLayerCanvasDesign,
  sceneLayerCanvasToLayer,
  sceneLayerFitToAspect,
  sceneLayerView,
  DEFAULT_LAYER_CAMERA_STATE,
  type SceneLayerCanvasDesign,
  type SceneLayerContentBounds,
  type SceneLayerRect,
  type OverlayPointerHit,
  type LayerCameraState,
  type SceneLayerHitTest,
  type ScenePostProcessEntry,
  type MaterialParameterValue,
} from "@haptic/core";
import { installEngineDefaultMaterial, syncEngineDefaultMaterialEmission } from "./default-material";
import { flushSceneImagePages, sceneDrawBatchWork, setSceneDrawBatching, setSceneTextureMixing, warmSceneDrawBatches, type OverlayBatchWork } from "./overlay-draw-batcher";
import { uploadSceneGlyphPages } from "./text2d-glyph-atlas";
import { setSceneGlyphRasterScale } from "./text2d-bitmap";
import { countLayerPhase, emptyLayerFrameStats, installLayerFrameCounters, type LayerFrameStats } from "./layer-frame-stats";
import { backbufferDepthTracker, setBackbufferDepthStencilFold, type BackbufferDepthTracker } from "./backbuffer-depth-tracker";
import { keepLayerDrawableMeshes, layerDrawableMeshWork, type LayerDrawableMeshWork } from "./layer-drawable-meshes";
import { keepLayerDrawList, layerDrawListWork, type LayerDrawListWork } from "./layer-draw-list";
import { isSceneFrameReady } from "./scene-perf";
import { PreparationTimedOut, SceneRenderCoordinator } from "./scene-render-coordinator";
import { SCENE_PREPARATION_CEILING_MS } from "./stall-deadline";
import { PostProcessRetirement } from "./post-process-retirement";
import { configureCutoutSorting, RENDERING_GROUP } from "./sorting";
import {
  configureOverlayPaintOrder, OverlayPaintOrder, overlayPaintKey, overlaySortKey, quantizeOverlayDepth, setOverlayHardCutouts,
} from "./overlay-paint-order";
import { deleteOverlayInheritedOpacityPrefix, setOverlayInheritedOpacity } from "./overlay-visual-style";
import { setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";
import { beginPremultipliedLayerContent, drawIntoLayerTarget, endPremultipliedLayerContent, setTargetedLayerScene } from "./layer-composite";
import { createDepthTextureTarget } from "./depth-texture-target";
import { isPostProcessPanelResult, POST_PROCESS_PANEL_ENTRY_ID, postProcessPanelResultName, ScenePostProcessPanels, type PostProcessPanelView } from "./post-process-panels";
import type { TargetCamera } from "@babylonjs/core/Cameras/targetCamera";
import { normalizeUpdateRate, updateRateInterval, type LayerComponentHost } from "@haptic/core";
import { emptyDrawnCameraView, readDrawnCameraView } from "./drawn-camera-view";
import {
  createLayerHostTarget, cursorRayOf, generateLayerHostMips, LayerComponentQuad, LayerComponentScreenBackground, layerHostScreenView, layerQuadHit, nodeWorldPose,
  releaseLayerHostTarget, type LayerHostTarget,
} from "./layer-component-hosts";
import { compareSceneLayerStacking, layerComponentRayHit } from "@haptic/core";
import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";

/**
 * A full-screen texture without fog: the layers' shared target drawn into the passes' Scene, and the passes' output
 * blended by its alpha over the world.
 */
const SCENE_LAYER_BLIT: UnlitMaterialKey = { textured: true, backFaceCulling: false, fog: false, role: "world" };
import {
  overlayMinTargetWorldSize,
  pointInInflatedWorldAabb,
} from "./overlay-touch-target";

export type SceneLayerCreateCommand = Extract<
  CommandMessage,
  { type: "sceneLayerCreate" }
>;

export type SceneLayerPostProcessEntry = ScenePostProcessEntry;

export interface SceneLayerView {
  layerId: string;
  assetGuid: string;
  zOrder: number;
  scene: Scene;
  camera: UniversalCamera;
  /** What the camera frames at zoom 1 and Camera Location (0, 0): the canvas's view (`sceneLayerView`), its size and centre. */
  viewBounds: SceneLayerRect;
  /** The camera location (from `viewBounds`' centre), roll and zoom scripts set; with `viewBounds` it maps the canvas into the layer (`sceneLayerCanvasToLayer`). */
  cameraState: LayerCameraState;
  /**
   * A World Layer Component's layer: the layer point under a pointer (canvas CSS pixels of a `width` × `height`
   * canvas), through the world view and the component's quad, wherever on the quad's plane (a drag may leave it); null
   * when the pointer's ray misses the plane. Absent for layers drawn on the output, which `sceneLayerCanvasToLayer` maps.
   */
  canvasToLayer?: (x: number, y: number, width: number, height: number) => { x: number; y: number } | null;
}

/** The Scene the Scene Layer post-processing passes run in, and the camera that views its full-screen input. */
export interface SceneLayerPostProcessView {
  scene: Scene;
  camera: Camera;
}

type AttachedLayerPostProcess = Pick<AttachedPostProcessStack, "dispose"> & Partial<Pick<AttachedPostProcessStack, "setParameter">>;

export interface SceneLayerCompositorOptions {
  engine: AbstractEngine;
  postProcessingEnabled?: () => boolean;
  isLayerReady?: (layerId: string) => boolean;
  /** A layer of a world that does not show: it draws in `renderHidden`, before the frame is cleared, and not in `render`. */
  isLayerHidden?: (layerId: string) => boolean;
  /** Whether a layer is hit by pointers; `isLayerReady` when missing. */
  takesInput?: (layerId: string) => boolean;
  /** Attaches the shared stack's enabled passes to the renderer of the Scene they run in. */
  attachLayerPostProcess?: (
    view: SceneLayerPostProcessView,
    stack: SceneLayerPostProcessEntry[],
    renderer: SceneRenderCoordinator,
  ) => AttachedLayerPostProcess | null;
  /** The passes' Scene, as it is built: it follows the world's settings and keeps full quality, as layer Scenes do. */
  preparePostProcessScene?: (scene: Scene) => void;
  /**
   * The output in design pixels, which are layer units (`sceneLayerOutputDesignSize`): what Fullscreen
   * and True Pixel Size frame. Without it a layer frames its canvas widened to the output's aspect.
   */
  screen?: () => { width: number; height: number } | null;
  /** A Desired layer's view changed after its content was measured. */
  onLayerView?: (layerId: string, view: SceneLayerRect) => void;
  /** An actor slot's root in its layer's Scene, with the actor's visuals beneath it: Post-Processing Panels draw them. */
  slotRoot?: (slotId: number) => AbstractMesh | null | undefined;
  /** The world Scene Play draws: World Layer Components' quads live there. */
  worldScene?: Scene;
  /** The camera the world view draws through this frame (blends and shakes included); Layer Components place and pick through it. */
  worldCamera?: () => Camera | null;
  /** A Layer Component's node in the world Scene: its owner slot's visual for that component, which carries its pose. */
  hostNode?: (slotId: number, componentId: string) => AbstractMesh | null | undefined;
  /**
   * Output pixels per world pixel (Native Resolution Scene Layers: the world enlarged by a whole multiple): Screen Layer
   * Components snap to that grid, so they stay on the world's pixel grid. 1 when missing.
   */
  worldPixelGrid?: () => number;
  /**
   * Output pixels per layer pixel bitmap 2D Text in a Scene Layer rasterises at (Native Resolution Scene Layers: the
   * locked whole multiple, which holds from the first layer's first text build). World Layer Component hosts keep the
   * device scale. 1 when missing.
   */
  layerGlyphRasterScale?: () => number;
  /**
   * Whether what a Scene Layer draws is shown enlarged as square pixels (Upscaling Pixelated without device pixels for
   * the layers), or, for a World Layer Component's target (`worldHost`), drawn into a world that is. False when missing.
   */
  enlargedPixels?: (worldHost: boolean) => boolean;
}

/** Draws a layer with `render`, or shows `fallback` while it cannot present: what `beforeWorld` and `render` hand each layer to. */
type DrawLayer = (layerId: string, render: () => boolean, fallback: () => void) => void;
const drawLayerNow: DrawLayer = (_layerId, render) => { render(); };
const NO_LAYERS: ReadonlySet<string> = new Set();

const scratchTarget = new Vector3();
const scratchLayoutPick = new Matrix();
const scratchPickRay = new Ray(Vector3.Zero(), Vector3.Forward());
const scratchLayoutInverse = new Matrix();
const scratchHostView = new Matrix();
const scratchHostPlanes = Array.from({ length: 6 }, () => new Plane(0, 0, 0, 0));
/** The world matrix picking rays are cast with (Babylon reads it, never writes it). */
const scratchIdentity = Matrix.Identity();

/** The pose bindHudCamera leaves; any other reading means another owner moved the camera. */
interface HudCameraPose {
  position: readonly [number, number, number];
  rotation: readonly [number, number, number];
  quaternion: readonly [number, number, number, number] | null;
}

type LayerRecord = SceneLayerView & {
  /**
   * When the runtime created the layer, as this compositor's count of creations (commands arrive in creation order):
   * at an equal Z-Order the later one draws, and picks, on top (`compareSceneLayerStacking`).
   */
  createdOrder: number;
  /** How the asset sizes and scales its canvas. */
  design: SceneLayerCanvasDesign;
  /** The canvas in layer units: the command's, or for Desired the drawn content's bounds once measured. */
  canvas: SceneLayerRect;
  /** The command's canvas: a Desired layer's while it draws nothing. */
  commandCanvas: SceneLayerRect;
  /** Desired only: hears the layer Scene's changes since its content was last measured. */
  contentChanges: ContentWatch | null;
  /** Null until the first bind. */
  hudPose: HudCameraPose | null;
  renderer: SceneRenderCoordinator;
  /**
   * While the Scene Layer post-processing has passes: this layer's Scene's view of the shared target (its colour and
   * depth textures), the camera's output. Null while layers draw straight over the world.
   */
  view: RenderTargetTexture | null;
  retirements: PostProcessRetirement;
  /** Cached strict layer readiness; invalidated by renderer dirtiness/rebuild. */
  probedReady: boolean;
  /** Play Camera Shake on Scene Layer: created with the layer's first shake. */
  shake: CameraShakeView | null;
  /** Keeps the camera's near and far planes around the content, so Z-Order orders draws and never clips them. */
  depth: OrthographicDepthFit;
  /** Its Post-Processing Panels: created with the first list the runtime sends for it; null costs nothing. */
  panels: ScenePostProcessPanels | null;
  /** A Layer Component's hosted layer; null for a HUD layer drawn over the world. */
  host: LayerHost | null;
  /** Draws it straight over the world: kept, since the pass hands it on in every frame. */
  readonly overWorld: () => boolean;
};

/**
 * A Layer Component's hosted layer. World: it draws into its own target (`target`) before the world, which its quad in
 * the world Scene shows. Screen: it draws with the HUD layers, below them, its view moved each frame so its canvas
 * shows where its component projects.
 */
type LayerHost = {
  props: LayerComponentHost;
  target: LayerHostTarget | null;
  quad: LayerComponentQuad | null;
  /** Screen: its Background Color fill, while its Background Opacity is above 0. */
  background: LayerComponentScreenBackground | null;
  /** World: the target holds a drawn frame. */
  drawn: boolean;
  /** World: Request Redraw (or a property change) asked for a draw. */
  redraw: boolean;
  /** World: frames since its last draw, for Update Rate. */
  frames: number;
  /** Screen: placed on the output this frame. */
  shown: boolean;
  /** Screen: its distance from the camera, which orders the band far to near. */
  distance: number;
};

/**
 * The Scene Layer post-processing while it has enabled passes: one transparent target at the output's size that every
 * layer draws into, in draw order, and a Scene that draws it full screen through the passes into `output`, which a blit
 * blends over the world. One target and one pass chain whatever the number of layers.
 */
type LayerStack = {
  width: number;
  height: number;
  /** Owns the shared target, its full-screen plane, the passes' camera and their output. */
  scene: Scene;
  camera: UniversalCamera;
  /** Colour (alpha kept) and a depth texture; each layer's `view` wraps the same two textures. */
  target: RenderTargetTexture;
  /** Colour only: the passes' chain draws through its own scene targets and copies its result here. */
  output: RenderTargetTexture;
  renderer: SceneRenderCoordinator;
  attached: AttachedLayerPostProcess | null;
  /** Blends `output` over the world. */
  blitScene: Scene;
  blitReady: boolean;
  /** Cached strict readiness of the passes' renderer; invalidated by its dirtiness or replacement. */
  probedReady: boolean;
  /** `output` holds a composite drawn over the world: a frame that cannot draw a new one shows it again. */
  presented: boolean;
  /** Renderers this stack replaced (a pass list change), released before its Scene. */
  retirements: PostProcessRetirement;
};

/**
 * Play-only overlay stack: extra unlit orthographic Scenes on the shared
 * Engine, drawn after the world camera (and its post-process). The Scene
 * Layer post-processing (`setPostProcess`) applies to all layers combined.
 */
export class SceneLayerCompositor {
  private readonly engine: AbstractEngine;
  private readonly isLayerReady: (layerId: string) => boolean;
  private readonly isLayerHidden: (layerId: string) => boolean;
  private readonly takesInput: (layerId: string) => boolean;
  private readonly postProcessingEnabled: () => boolean;
  private readonly attachLayerPostProcess?: SceneLayerCompositorOptions["attachLayerPostProcess"];
  private readonly preparePostProcessScene?: SceneLayerCompositorOptions["preparePostProcessScene"];
  private readonly screen: () => { width: number; height: number } | null;
  private readonly worldPixelGrid: () => number;
  private readonly layerGlyphRasterScale: () => number;
  private readonly enlargedPixels: (worldHost: boolean) => boolean;
  private readonly onLayerView?: SceneLayerCompositorOptions["onLayerView"];
  private readonly slotRoot: (slotId: number) => AbstractMesh | null | undefined;
  private readonly worldScene: Scene | null;
  private readonly worldCamera: () => Camera | null;
  private readonly hostNode: (slotId: number, componentId: string) => AbstractMesh | null | undefined;
  /** Screen Layer Components placed this frame, in draw order: drawn before the HUD layers (`drawOrder`). */
  private screenBand: LayerRecord[] = [];
  /** World Layer Components drawn into their targets in the last `beforeWorld`. */
  private worldHostDraws = 0;
  private readonly byId = new Map<string, LayerRecord>();
  /** The same layers, and those of Layer Components, to walk in every frame: made anew when one comes or goes. */
  private all: readonly LayerRecord[] = [];
  private hosted: readonly LayerRecord[] = [];
  /** The layers presenting in the phase under way, and how its caller draws one (`draw` of `beforeWorld` and `render`). */
  private presenting: ReadonlySet<string> = NO_LAYERS;
  private drawOne: DrawLayer = drawLayerNow;
  /** How many layers of the pass drew straight over the world ready to present. */
  private presentable = 0;
  private readonly slotLayer = new Map<number, string>();
  private readonly slotActor = new Map<number, string>();
  /** Per slot, its visual components' inherited Opacity (`setOverlayInheritedOpacity`), applied in its layer's Scene. */
  private readonly slotInheritedOpacity = new Map<number, Record<string, number>>();
  /** Every layer Scene's 2D paint keys (`overlay-paint-order.ts`), by Play mesh name; slot names are unique to the session. */
  private readonly paintOrder = new OverlayPaintOrder();
  private readonly retiredLayers = new PostProcessRetirement();
  /** Every Scene this compositor built and has not yet disposed: layers, the passes' and blit Scenes, and retired generations still releasing. */
  private readonly ownedSceneSet = new Set<Scene>();
  /** Draw order, rebuilt only when layers are created or removed. */
  private sortedCache: LayerRecord[] | null = null;
  /** Layers created so far: the next layer's `createdOrder`. */
  private createdCount = 0;
  private outputWidth = 0;
  private outputHeight = 0;
  /** The Scene Layer post-processing every layer shares, as the runtime last sent it. */
  private postProcessStack: SceneLayerPostProcessEntry[] = [];
  /** Live Material parameter writes on its passes, replayed when the passes are attached again. */
  private readonly parameters = new PostProcessParameterState();
  /** Null while the stack has no enabled pass (or post-processing is off): layers then draw straight over the world. */
  private stack: LayerStack | null = null;
  /**
   * The last composite of a stack that was replaced (a resize) or ended, shown in place of the layers while their new
   * renderers prepare, until a frame presents without it.
   */
  private held: { scene: Scene; release(): void } | null = null;
  private heldDrawn = false;
  /**
   * The current frame's layer work (`LayerFrameStats`): `beforeWorld` rewrites its `beforeWorld` part and `render` the
   * rest, so after both it describes the frame they drew.
   */
  readonly frameStats: LayerFrameStats = emptyLayerFrameStats();

  constructor(options: SceneLayerCompositorOptions) {
    this.engine = options.engine;
    this.isLayerReady = options.isLayerReady ?? (() => true);
    this.isLayerHidden = options.isLayerHidden ?? (() => false);
    this.takesInput = options.takesInput ?? this.isLayerReady;
    this.postProcessingEnabled = options.postProcessingEnabled ?? (() => true);
    this.attachLayerPostProcess = options.attachLayerPostProcess;
    this.preparePostProcessScene = options.preparePostProcessScene;
    this.screen = options.screen ?? (() => null);
    this.worldPixelGrid = options.worldPixelGrid ?? (() => 1);
    this.layerGlyphRasterScale = options.layerGlyphRasterScale ?? (() => 1);
    this.enlargedPixels = options.enlargedPixels ?? (() => false);
    this.onLayerView = options.onLayerView;
    this.slotRoot = options.slotRoot ?? (() => null);
    this.worldScene = options.worldScene ?? null;
    this.worldCamera = options.worldCamera ?? (() => null);
    this.hostNode = options.hostNode ?? (() => null);
    // First: the layer counters, wrapped around it, count the clears Babylon asks for.
    this.backbuffer = backbufferDepthTracker(this.engine);
    installLayerFrameCounters(this.engine);
  }

  create(command: SceneLayerCreateCommand): SceneLayerView {
    // A create for a live id replaces the same runtime layer, which keeps its place among equal Z-Orders.
    const createdOrder = this.byId.get(command.layerId)?.createdOrder ?? this.createdCount++;
    this.remove(command.layerId);
    const scene = this.ownScene(new Scene(this.engine));
    configureCutoutSorting(scene);
    // 2D components draw in group 0, in Z-Order then hierarchy order; 3D visuals in the world group keep depth.
    configureOverlayPaintOrder(scene, this.paintOrder, RENDERING_GROUP.background);
    installEngineDefaultMaterial(scene);
    // Layers are unlit (no lights draw in them), so the default checker emits as it does in a 2D viewport: a
    // material-less mesh shows the checker the layer's Unlit viewport tab shows, not black.
    syncEngineDefaultMaterialEmission(scene, true);
    // HUD content is many small unlit draws: batched where the output cannot change (`overlay-draw-batcher.ts`).
    setSceneDrawBatching(scene, true);
    setSceneTextureMixing(scene, this.texturesMix);
    // Most of a HUD's meshes are hidden actor roots and disabled control parts: the mesh loop and the cull read only
    // those that can draw (`layer-drawable-meshes.ts`).
    keepLayerDrawableMeshes(scene);
    // Babylon's per-frame mesh loop, cull, list preparation and sorts see only what the batcher draws; the objects pass
    // draws a retained list kept from what changed (`layer-draw-list.ts`).
    keepLayerDrawList(scene);
    scene.lightsEnabled = false;
    scene.skipPointerMovePicking = false;
    scene.autoClear = false;
    scene.autoClearDepthAndStencil = true;
    scene.clearColor = new Color4(0, 0, 0, 0);
    const camera = new UniversalCamera(
      "sceneLayerCamera",
      new Vector3(0, 0, -10),
      scene,
    );
    camera.setTarget(Vector3.Zero());
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    scene.activeCamera = camera;
    const layer: LayerRecord = {
      layerId: command.layerId,
      assetGuid: command.assetGuid,
      zOrder: command.zOrder,
      createdOrder,
      scene,
      camera,
      renderer: layerRenderer(scene),
      design: normalizeSceneLayerCanvasDesign(command.canvas.design),
      canvas: commandCanvas(command),
      commandCanvas: commandCanvas(command),
      contentChanges: null,
      viewBounds: { width: 1, height: 1, center: [0, 0] },
      cameraState: { ...(command.camera ?? DEFAULT_LAYER_CAMERA_STATE) },
      hudPose: null,
      view: null,
      shake: null,
      depth: new OrthographicDepthFit(scene),
      panels: null,
      retirements: new PostProcessRetirement(),
      probedReady: false,
      overWorld: () => this.drawOverWorld(layer),
      host: command.host ? {
        props: { ...command.host }, target: null, quad: null, background: null, drawn: false, redraw: true, frames: 0, shown: false, distance: 0,
      } : null,
    };
    // Bitmap 2D Text built in this Scene rasterises at the layer's scale; a World Layer Component's target is sized by
    // the device scale (`layer-component-hosts.ts`), so its text keeps that.
    setSceneGlyphRasterScale(scene, () => isWorldHost(layer) ? 1 : this.layerGlyphRasterScale());
    this.syncCutoutEdges(layer);
    layer.viewBounds = this.layerView(layer);
    if (layer.design.sizeMode === "desired") layer.contentChanges = watchContent(scene);
    this.bindHudCamera(layer);
    this.syncScreenBackground(layer);
    this.byId.set(command.layerId, layer);
    this.layersChanged();
    if (isWorldHost(layer)) this.bindWorldHost(layer);
    else if (this.stack) this.bindStackView(layer, this.stack);
    if (layer.host) {
      layer.canvasToLayer = (x, y, width, height) => isWorldHost(layer)
        ? this.worldHostCanvasToLayer(layer, x, y, width, height)
        : sceneLayerCanvasToLayer(x, y, width, height, layer.viewBounds, layer.cameraState);
    }
    return layer;
  }

  /**
   * A Layer Component's hosted layer changed (`sceneLayerHost`): its target follows Draw Size, a change of Space moves
   * it between its own target and the HUD stack, and a World one draws again.
   */
  setHost(layerId: string, props: LayerComponentHost): void {
    const layer = this.byId.get(layerId);
    const host = layer?.host;
    if (!layer || !host) return;
    const previous = host.props;
    host.props = { ...props };
    const sized = previous.drawSize[0] !== props.drawSize[0] || previous.drawSize[1] !== props.drawSize[1];
    const design = { ...layer.design, customSizePx: { width: props.drawSize[0], height: props.drawSize[1] } };
    if (sized) {
      layer.design = normalizeSceneLayerCanvasDesign(design);
      const unit = layer.commandCanvas.width / Math.max(1, previous.drawSize[0]);
      const rect = { width: props.drawSize[0] * unit, height: props.drawSize[1] * unit,
        center: [layer.commandCanvas.center[0] * props.drawSize[0] / Math.max(1, previous.drawSize[0]),
          layer.commandCanvas.center[1] * props.drawSize[1] / Math.max(1, previous.drawSize[1])] as [number, number] };
      layer.canvas = rect;
      layer.commandCanvas = rect;
    }
    if (previous.space !== props.space) {
      // Its output changes: a fresh renderer draws into its own target (World) or with the HUD layers (Screen).
      this.releaseWorldHost(layer);
      this.replaceLayerRenderer(layer, isWorldHost(layer) ? null : this.stack);
      if (isWorldHost(layer)) this.bindWorldHost(layer);
      this.sortedCache = null;
    } else if (isWorldHost(layer) && sized) {
      this.releaseWorldHost(layer);
      this.retireLayerRenderer(layer);
      layer.renderer = layerRenderer(layer.scene);
      this.bindWorldHost(layer);
    }
    layer.viewBounds = this.layerView(layer);
    this.bindHudCamera(layer, true);
    this.syncScreenBackground(layer);
    host.redraw = true;
  }

  /** A Screen host's Background Color fill under its canvas as it shows now; none for a World host or at opacity 0. */
  private syncScreenBackground(layer: LayerRecord): void {
    const host = layer.host;
    if (!host) return;
    if (isWorldHost(layer) || !(host.props.backgroundColor[3] > 0)) {
      if (!host.background) return;
      layer.depth.ignore(null);
      host.background.dispose();
      host.background = null;
      return;
    }
    if (!host.background) {
      host.background = new LayerComponentScreenBackground(layer.scene, `layerComponentBackground:${layer.layerId}`);
      layer.depth.ignore(host.background.mesh);
      host.background.placeBehind(layer.depth.range.hi);
    }
    host.background.sync(host.props.backgroundColor, layer.canvas, layer.viewBounds, layer.cameraState);
  }

  /** Request Redraw: a World Layer Component's target draws again on the next frame. */
  requestRedraw(layerId: string): void {
    const host = this.byId.get(layerId)?.host;
    if (host) host.redraw = true;
  }

  /** A World host draws into its own target with depth, holding premultiplied colour over its Background Color. */
  private bindWorldHost(layer: LayerRecord): void {
    const host = layer.host!;
    host.drawn = false;
    host.redraw = true;
    const target = createLayerHostTarget(layer.scene, `layerComponentTarget:${layer.layerId}`, host.props.drawSize);
    host.target = target;
    layer.view = null;
    layer.camera.outputRenderTarget = target?.texture ?? null;
    // Its Multiply visuals darken the target, as in the HUD stack's.
    setTargetedLayerScene(layer.scene, true);
    if (this.worldScene && !host.quad) host.quad = new LayerComponentQuad(this.worldScene, `layerComponentQuad:${layer.layerId}`);
  }

  private releaseWorldHost(layer: LayerRecord): void {
    const host = layer.host;
    if (!host) return;
    layer.camera.outputRenderTarget = null;
    if (host.target) {
      const target = host.target;
      host.target = null;
      // Released with the renderer that drew into it.
      void layer.renderer.whenReleased().then(() => releaseLayerHostTarget(target), () => releaseLayerHostTarget(target));
    }
    if (!isWorldHost(layer) && host.quad) {
      host.quad.dispose();
      host.quad = null;
    }
    host.drawn = false;
  }

  /** Scenes this compositor built that are still alive, retired layer and blit generations included. */
  ownedScenes(): Scene[] {
    return [...this.ownedSceneSet];
  }

  private ownScene(scene: Scene): Scene {
    this.ownedSceneSet.add(scene);
    scene.onDisposeObservable.addOnce(() => this.ownedSceneSet.delete(scene));
    return scene;
  }

  remove(layerId: string): void {
    const layer = this.byId.get(layerId);
    if (!layer) return;
    for (const [slotId, id] of [...this.slotLayer]) {
      if (id === layerId) this.slotLayer.delete(slotId);
    }
    this.byId.delete(layerId);
    this.layersChanged();
    layer.shake?.dispose();
    layer.shake = null;
    layer.panels?.release();
    layer.panels = null;
    layer.contentChanges?.release();
    layer.contentChanges = null;
    layer.depth.dispose();
    const host = layer.host;
    const hostTarget = host?.target ?? null;
    host?.quad?.dispose();
    if (host) { host.quad = null; host.target = null; }
    this.retireLayerRenderer(layer);
    if (hostTarget) void layer.retirements.whenReleased().then(() => releaseLayerHostTarget(hostTarget), () => releaseLayerHostTarget(hostTarget));
    // Bounded cleanup reports stay separate from actual release: the Scene is
    // disposed only after every retired generation confirmed native release.
    const reported = layer.retirements.whenDisposed();
    const released = layer.retirements.whenReleased().then(() => { layer.scene.dispose(); });
    this.retiredLayers.add({ whenDisposed: () => reported, whenReleased: () => released });
    void reported.catch((error: unknown) => {
      console.warn(`[render] SceneLayer ${layer.layerId} cleanup report is uncertain: ${String(error)}`);
    });
    void released.catch((error: unknown) => {
      console.warn(`[render] SceneLayer ${layer.layerId} is quarantined until actual release: ${String(error)}`);
    });
  }

  /**
   * Debug (`layerdebug clears off`): a layer composited straight over the world no longer clears depth and stencil
   * before it draws. A layer whose meshes test or write depth then draws against what the frame left there, so its
   * picture may differ: a measurement switch, never a default.
   */
  depthClears = true;

  /**
   * Debug (`layerdebug skipclears`): while on, a frame whose layers draw straight over the world clears the backbuffer's
   * depth and stencil in the world output pass's own clear, and a layer's depth-stencil clear is left out while the
   * backbuffer still holds cleared depth and stencil everywhere (`backbuffer-depth-tracker.ts`): the picture is the
   * same, with fewer clears. Off, every layer clears as `depthClears` says.
   */
  skipClears = true;
  private texturesMix = false;
  /**
   * Debug (`layerdebug mixtextures on`): a batch of a layer's draws may sample up to four textures, to measure what that
   * saves and costs. Off, the default, draws share a batch only where they sample one texture, or images of the shared
   * page. The picture is the same.
   */
  get mixTextures(): boolean { return this.texturesMix; }
  set mixTextures(enabled: boolean) {
    this.texturesMix = enabled;
    for (const layer of this.byId.values()) setSceneTextureMixing(layer.scene, enabled);
  }
  /** `engine`'s backbuffer depth tracker. */
  private readonly backbuffer: BackbufferDepthTracker;
  /** The backbuffer's clear counts as this frame's layer work started (`LayerFrameStats.backbuffer`). */
  private readonly backbufferStart = { clears: 0, depthClears: 0, elided: 0 };
  private backbufferCounting = false;

  /** Removes every layer; `keepHosted` keeps the Layer Components' (Clear Scene Layers leaves them to their components). */
  clear(keepHosted = false): void {
    for (const [layerId, layer] of [...this.byId]) {
      if (!keepHosted || !layer.host) this.remove(layerId);
    }
  }

  /** Whether a layer is a Layer Component's hosted layer. */
  isHosted(layerId: string): boolean {
    return !!this.byId.get(layerId)?.host;
  }

  /**
   * The Scene Layer post-processing every layer shares (`sceneLayerPostProcess`). With enabled passes all layers draw
   * into one transparent target that the passes run over before it is blended over the world; without any, layers
   * draw straight over the world. Kept across layer creation and removal.
   */
  setPostProcess(stack: readonly SceneLayerPostProcessEntry[]): void {
    this.postProcessStack = stack.map((entry) => ({ ...entry }));
    this.rebuildStack();
  }

  /**
   * Shake a layer's view (`setCameraShake`); picks keep the unshaken camera. A shake's location is world units, which
   * are design pixels on a layer.
   */
  setShake(layerId: string, offset: CameraShakeViewOffset | null): void {
    const layer = this.byId.get(layerId);
    if (!layer || (!offset && !layer.shake)) return;
    layer.shake ??= new CameraShakeView(layer.scene, () => layer.camera);
    layer.shake.set(offset);
  }

  /** Reorder a layer (`sceneLayerZOrder`): the next draw, pick and pointer walk take the layers in their new order. */
  setZOrder(layerId: string, zOrder: number): void {
    const layer = this.byId.get(layerId);
    if (!layer || layer.zOrder === zOrder) return;
    layer.zOrder = zOrder;
    this.sortedCache = null;
  }

  /** Move, turn or zoom a layer's camera (`sceneLayerCamera`); the next pick and draw use it. */
  setCamera(layerId: string, camera: Readonly<LayerCameraState>): void {
    const layer = this.byId.get(layerId);
    if (!layer) return;
    layer.cameraState = { ...camera };
    this.bindHudCamera(layer, true);
  }

  /**
   * A live Material parameter write on one of the shared stack's passes: kept for that pass whether or not it is
   * enabled now, and applied to the attached passes without rebuilding them.
   */
  setPostProcessParameter(entryId: string, materialGuid: string, name: string, value: MaterialParameterValue, validate: () => boolean): boolean {
    if (!this.postProcessStack.some((entry) => entry.id === entryId && entry.materialGuid === materialGuid) || !validate() ||
      !this.parameters.set(this.postProcessStack, entryId, materialGuid, name, value)) return false;
    this.stack?.attached?.setParameter?.(entryId, name, value);
    return true;
  }

  /** Post-processing was switched on or off (`postprocessing`): the stack runs again, or layers draw straight over the world. */
  refreshPostProcess(): void {
    this.rebuildStack();
  }

  /**
   * A layer's Post-Processing Panels (`sceneLayerPostProcessPanels`): each enabled panel with a Material draws its
   * content through its Material at its place in the layer (`ScenePostProcessPanels`). An empty list ends them all.
   */
  setPostProcessPanels(layerId: string, panels: readonly SceneLayerPostProcessPanelPayload[]): void {
    const layer = this.byId.get(layerId);
    if (!layer) return;
    if (!layer.panels && panels.length === 0) return;
    layer.panels ??= new ScenePostProcessPanels(layer.scene, {
      slotRoot: (slotId) => this.slotLayer.get(slotId) === layerId ? this.slotRoot(slotId) : null,
      createView: (camera, objects, stack) => this.panelView(layer, camera, objects, stack),
    });
    layer.panels.set(panels);
  }

  /**
   * A live parameter write on a Post-Processing Panel's Material Object (`setMaterialParameter` for its slot and
   * component): false when the slot holds no such panel with that Material, so the write is a surface's.
   */
  setPostProcessPanelParameter(slotId: number, componentId: string | undefined, materialGuid: string, name: string, value: MaterialParameterValue, validate: () => boolean): boolean {
    const layerId = this.slotLayer.get(slotId);
    const panels = layerId ? this.byId.get(layerId)?.panels : null;
    if (!panels?.holds(slotId, componentId, materialGuid)) return false;
    // A write the Material does not accept is dropped, never handed to a surface.
    return !validate() || panels.setParameter(slotId, componentId, materialGuid, name, value);
  }

  /**
   * A panel's view: an auxiliary view of the layer's Scene that draws the panel's content with its camera, inside the
   * layer's own frame, through the panel's one pass into its output. Its renderer is retired with the layer's.
   */
  private panelView(layer: LayerRecord, camera: TargetCamera, objects: FrameGraphObjectList, stack: SceneLayerPostProcessEntry[]): PostProcessPanelView {
    const renderer = new SceneRenderCoordinator(layer.scene, { waterPlanarReflections: false, auxiliary: { camera, objects, screenEffects: true } });
    let attached: AttachedLayerPostProcess | null = null;
    try {
      attached = this.attachLayerPostProcess?.({ scene: layer.scene, camera }, stack, renderer) ?? null;
    } catch (error) {
      renderer.dispose();
      throw error;
    }
    if (!attached) {
      renderer.dispose();
      throw new Error("its Material cannot run as a pass here");
    }
    return {
      // Its output holds premultiplied colour and coverage, which its result quad composites as such.
      render: () => drawIntoLayerTarget(layer.scene, () => renderer.render(false).rendered),
      setParameter: (name, value) => { attached?.setParameter?.(POST_PROCESS_PANEL_ENTRY_ID, name, value); },
      retire: () => {
        const retired = new PostProcessRetirement();
        this.retireRenderer(renderer, attached, retired, `Post-Processing Panel of SceneLayer ${layer.layerId}`);
        layer.retirements.add({ whenDisposed: () => retired.whenDisposed(), whenReleased: () => retired.whenReleased() });
        return retired.whenReleased();
      },
    };
  }

  noteSpawn(
    slotId: number,
    sceneLayerId: string | null | undefined,
    actorGuid?: string | null,
  ): void {
    if (!sceneLayerId) {
      this.slotLayer.delete(slotId);
      this.slotActor.delete(slotId);
      return;
    }
    this.slotLayer.set(slotId, sceneLayerId);
    if (actorGuid) this.slotActor.set(slotId, actorGuid);
    const inherited = this.slotInheritedOpacity.get(slotId);
    if (inherited) this.applyInheritedOpacity(slotId, inherited);
  }

  noteDespawn(slotId: number): void {
    const scene = this.sceneForSlot(slotId);
    if (scene && this.slotInheritedOpacity.has(slotId)) {
      deleteOverlayInheritedOpacityPrefix(scene, `actor-${slotId}|`);
      setOverlayInheritedOpacity(scene, `actor-${slotId}`, undefined);
    }
    this.slotInheritedOpacity.delete(slotId);
    this.slotLayer.delete(slotId);
    this.slotActor.delete(slotId);
    this.paintOrder.deletePrefix(`actor-${slotId}|`);
    this.paintOrder.set(`actor-${slotId}`, undefined);
    this.paintOrder.set(postProcessPanelResultName(slotId), undefined);
  }

  /**
   * A slot's place in its layer's 2D paint order (`setOverlayPaintOrder`): keys for its root, its component visuals
   * and its Post-Processing Panel's result, which draws in its actor's place.
   */
  setPaintOrder(command: { slotId: number; rank: number; components: readonly string[] }): void {
    const { slotId, rank, components } = command;
    const prefix = `actor-${slotId}|`;
    const keep = new Set(components.map((componentId) => `${prefix}${componentId}`));
    this.paintOrder.deletePrefix(prefix, keep);
    this.paintOrder.set(`actor-${slotId}`, overlayPaintKey(rank));
    this.paintOrder.set(postProcessPanelResultName(slotId), overlayPaintKey(rank));
    components.forEach((componentId, index) => this.paintOrder.set(`${prefix}${componentId}`, overlayPaintKey(rank, index)));
  }

  /**
   * A slot's inherited Opacity (`setOverlayInheritedOpacity`): each visual component's value under its mesh name, and
   * its actor root's, which draws when the actor has one visual (`playComponentMeshName`'s single-component fast path).
   * Held until the slot's layer is known.
   */
  setInheritedOpacity(command: { slotId: number; components: Readonly<Record<string, number>> }): void {
    this.slotInheritedOpacity.set(command.slotId, { ...command.components });
    this.applyInheritedOpacity(command.slotId, command.components);
  }

  private applyInheritedOpacity(slotId: number, components: Readonly<Record<string, number>>): void {
    const scene = this.sceneForSlot(slotId);
    if (!scene) return;
    const entries = Object.entries(components);
    for (const [componentId, value] of entries) setOverlayInheritedOpacity(scene, `actor-${slotId}|${componentId}`, value);
    setOverlayInheritedOpacity(scene, `actor-${slotId}`, entries.length > 0 ? entries[0]![1] : undefined);
  }

  sceneForSlot(slotId: number): Scene | null {
    const layerId = this.slotLayer.get(slotId);
    if (!layerId) return null;
    return this.byId.get(layerId)?.scene ?? null;
  }

  layerIdForSlot(slotId: number): string | null {
    return this.slotLayer.get(slotId) ?? null;
  }

  slotIdsForLayer(layerId: string): number[] {
    const slotIds: number[] = [];
    for (const [slotId, id] of this.slotLayer) {
      if (id === layerId) slotIds.push(slotId);
    }
    return slotIds;
  }

  layers(): SceneLayerView[] {
    return [...this.byId.values()];
  }

  /**
   * Each layer's renderer work in draw order (`ForwardSceneFrameGraph.diagnostics`: its graph builds, strict readiness
   * checks with their reasons and time, and what the last failed one waited for) with its mesh count, how its draw
   * batcher kept its work (`sceneDrawBatchWork`), how its drawable mesh list was kept (`layerDrawableMeshWork`) and how
   * its retained draw list was kept and checked (`layerDrawListWork`). Reading starts the measuring, as a view's own does.
   */
  diagnostics(): Array<{
    layerId: string; meshes: number; work: ReturnType<SceneRenderCoordinator["diagnostics"]>; batching: OverlayBatchWork | null;
    drawable: LayerDrawableMeshWork | null; drawList: LayerDrawListWork | null;
  }> {
    return [...this.drawOrder(), ...[...this.byId.values()].filter(isWorldHost)].map((layer) => ({
      layerId: layer.layerId, meshes: layer.scene.meshes.length, work: layer.renderer.diagnostics(), batching: sceneDrawBatchWork(layer.scene),
      drawable: layerDrawableMeshWork(layer.scene), drawList: layerDrawListWork(layer.scene),
    }));
  }

  /** Every layer that shows, bottom first: World Layer Components' (in the world), the Screen band, then the HUD layers. */
  sortedLayers(): SceneLayerView[] {
    return [...[...this.byId.values()].filter((layer) => isWorldHost(layer) && layer.host!.drawn), ...this.drawOrder()];
  }

  /** Cached draw order for per-frame and per-pointer walks; never mutated in place. */
  private orderedLayers(): readonly LayerRecord[] {
    this.sortedCache ??= [...this.byId.values()].filter((layer) => !layer.host).sort(compareSceneLayerStacking);
    return this.sortedCache;
  }

  /**
   * What the layer pass draws and picks, bottom first: the Screen Layer Components placed this frame (by Z-Order, then
   * far to near), then the HUD layers.
   */
  private drawOrder(): readonly LayerRecord[] {
    return this.screenBand.length ? [...this.screenBand, ...this.orderedLayers()] : this.orderedLayers();
  }

  /** Reframes every layer after the output's size changed; `force` after its design-pixel size alone changed. */
  resize(force = false): void {
    const width = Math.max(1, this.engine.getRenderWidth(true));
    const height = Math.max(1, this.engine.getRenderHeight(true));
    if (!force && width === this.outputWidth && height === this.outputHeight) return;
    this.outputWidth = width;
    this.outputHeight = height;
    for (const layer of this.byId.values()) {
      const previous = layer.viewBounds;
      layer.viewBounds = this.layerView(layer);
      this.bindHudCamera(layer, true);
      // The runtime frames a Desired layer by its reported view, which a new screen can change.
      if (layer.contentChanges && !sameRect(previous, layer.viewBounds)) this.onLayerView?.(layer.layerId, layer.viewBounds);
    }
    // The shared target keeps the output's device pixels.
    if (this.stack && (this.stack.width !== width || this.stack.height !== height)) this.rebuildStack();
  }

  /** The screen in layer units: the host's design-pixel output, else the canvas widened to the output's aspect. */
  private layerScreen(layer: LayerRecord): { width: number; height: number } {
    // A World host's screen is its target: the view is its canvas.
    if (isWorldHost(layer)) return { width: layer.canvas.width, height: layer.canvas.height };
    const screen = this.screen();
    if (screen && screen.width > 0 && screen.height > 0) return screen;
    const aspect = Math.max(1, this.engine.getRenderWidth(true)) / Math.max(1, this.engine.getRenderHeight(true));
    return sceneLayerFitToAspect(layer.canvas, aspect);
  }

  private layerView(layer: LayerRecord): SceneLayerRect {
    return sceneLayerView(layer.canvas, layer.design, this.layerScreen(layer));
  }

  /**
   * A Desired layer's canvas is its drawn content's bounds: measured again only after its Scene noted a change of a
   * mesh's transform, visibility, enabled state or geometry, or added or removed a mesh, and never for another mode.
   * `force` (preparation) measures whatever changed and recomputes every world matrix.
   */
  private measureContent(layer: LayerRecord, force = false): void {
    const changes = layer.contentChanges;
    if (!changes) return;
    if (!changes.reader.drain(changes.note)) changes.dirty = true;
    if (!changes.dirty && !force) return;
    changes.dirty = false;
    const bounds = sceneLayerContentBounds(layer.scene, force);
    // Its own matrix computations are not content changes.
    changes.reader.drain(() => {});
    // Without anything drawn it is the command's (Fullscreen) canvas.
    const canvas: SceneLayerRect = bounds ? {
      width: Math.max(bounds.maxX - bounds.minX, 1e-3),
      height: Math.max(bounds.maxY - bounds.minY, 1e-3),
      center: [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2],
    } : layer.commandCanvas;
    if (sameRect(canvas, layer.canvas)) return;
    layer.canvas = canvas;
    layer.viewBounds = this.layerView(layer);
    this.bindHudCamera(layer, true);
    this.onLayerView?.(layer.layerId, layer.viewBounds);
  }

  /** Restarts every layer's preparation, and the passes', and clears what they latched (a restored graphics context). */
  invalidate(): void {
    for (const layer of this.byId.values()) {
      layer.renderer.invalidate();
      layer.probedReady = false;
      // Their views are built again with the next frame.
      layer.panels?.invalidate();
      // A World component's target is empty again, however rarely it redraws.
      if (layer.host) layer.host.drawn = false;
    }
    if (this.stack) {
      this.stack.renderer.invalidate();
      this.stack.probedReady = false;
    }
  }

  retainResources(): () => void {
    const releases = [...this.byId.values()].map((layer) => layer.renderer.retainResources());
    if (this.stack) releases.push(this.stack.renderer.retainResources());
    return () => { for (const release of releases) release(); };
  }

  /**
   * Prepares the layer's current renderer, then the shared post-processing passes' while there are any. A
   * post-process rebuild, resize or re-create during the wait replaces either, and preparation follows the
   * replacement; a removed layer has nothing left to prepare. The caller's `assertCurrent` cancels, and an error of a
   * renderer that is still current (a timeout, a missing camera) rejects. Each replacement brings fresh bounds, so
   * following one more starts no later than `SCENE_PREPARATION_CEILING_MS` after the first pass began.
   */
  async prepare(layerId: string, assertCurrent: () => void): Promise<void> {
    this.resize();
    const ceiling = performance.now() + SCENE_PREPARATION_CEILING_MS;
    for (let following = false; ; following = true) {
      const layer = this.byId.get(layerId);
      if (!layer) { assertCurrent(); return; }
      if (following && performance.now() >= ceiling)
        throw new PreparationTimedOut(`SceneLayer rendering preparation timed out after its ${SCENE_PREPARATION_CEILING_MS / 1000} s limit: its renderer kept being replaced.`);
      this.measureContent(layer, true);
      this.bindHudCamera(layer, true);
      this.fitDepth(layer);
      const renderer = layer.renderer;
      const stack = this.stack;
      const passes = stack?.renderer;
      const current = () => this.byId.get(layerId) === layer && layer.renderer === renderer &&
        this.stack === stack && stack?.renderer === passes;
      try {
        await renderer.prepare(assertCurrent);
        assertCurrent();
        if (current()) warmSceneDrawBatches(layer.scene);
        if (passes && current()) await passes.prepare(assertCurrent);
      } catch (error) {
        assertCurrent();
        if (!current()) continue;
        throw error;
      }
      assertCurrent();
      if (current()) return;
    }
  }

  /** An explicit settings change may retry a preparation that failed before (`SceneRenderCoordinator.clearFailure`). */
  clearFailures(): void {
    for (const layer of this.byId.values()) layer.renderer.clearFailure();
    this.stack?.renderer?.clearFailure();
  }

  /**
   * The layers' work that changes the bound framebuffer or uploads textures, done before the world draws so none of it
   * falls inside the backbuffer's pass after the world's output: each layer that may draw this frame (ready, or
   * presenting) copies the images its shared page was asked for into their cells and uploads its written glyph pages.
   * Both are what the layer Scene's before-render work does first, which then finds nothing left; what a layer draws
   * does not change, since only its own draws sample its pages. Post-Processing Panel views and the shared stack's
   * target stay in the layer pass: they draw the layer Scene's content, which its own frame steps first.
   */
  beforeWorld(presentingLayers: ReadonlySet<string> = NO_LAYERS, draw: DrawLayer = drawLayerNow): void {
    const counts = this.frameStats.beforeWorld;
    const start = performance.now();
    counts.uploads = 0;
    counts.targetSwitches = 0;
    this.presenting = presentingLayers;
    countLayerPhase(this.engine, counts, this.uploadLayers);
    this.drawWorldHosts(presentingLayers, draw);
    counts.ms = performance.now() - start;
    this.startBackbufferCount();
    // Layers straight over the world: its output pass clears the backbuffer's depth and stencil with its colour, so
    // the first layer's own clear finds them cleared (`foldsBackbufferDepthStencil`).
    setBackbufferDepthStencilFold(this.engine, this.skipsClears() && this.byId.size > 0);
  }

  /** The phases are kept functions: a closure made for one would be made in every frame. */
  private readonly uploadLayers = (): void => {
    for (let index = 0; index < this.all.length; index += 1) {
      const record = this.all[index]!;
      this.syncCutoutEdges(record);
      if (!this.isLayerReady(record.layerId) && !this.presenting.has(record.layerId)) continue;
      flushSceneImagePages(record.scene);
      uploadSceneGlyphPages(record.scene);
    }
  };

  /**
   * Bitmap 2D Text in the layer keeps hard edges where its pixels are shown enlarged as squares, and where a Masked World
   * Layer Component shows whole pixels of its target or none.
   */
  private syncCutoutEdges(layer: LayerRecord): void {
    const world = isWorldHost(layer);
    const hard = this.enlargedPixels(world) || (world && layer.host!.props.blendMode === "masked");
    if (setOverlayHardCutouts(layer.scene, hard) && layer.host) layer.host.redraw = true;
  }

  /**
   * World Layer Components draw into their targets before the world samples them: once created, then when Request
   * Redraw or a change asks, and otherwise at their Update Rate while their quad is in view (never with Manual Redraw).
   * A hidden quad (the component's or its owner's visibility, no node yet, past Max Draw Distance) draws nothing.
   */
  private drawWorldHosts(presentingLayers: ReadonlySet<string>, draw: DrawLayer): void {
    this.worldHostDraws = 0;
    if (this.hosted.length > 0) this.drawHostsInWorld(presentingLayers, draw);
  }

  /** Its own function: what its closures capture is made at every call. */
  private drawHostsInWorld(presentingLayers: ReadonlySet<string>, draw: DrawLayer): void {
    const camera = this.worldCamera();
    // The world camera's view this frame, which an Update Rate redraw needs its quad in.
    const planes = camera ? scratchHostPlanes : null;
    if (camera) Frustum.GetPlanesToRef(camera.getViewMatrix().multiplyToRef(camera.getProjectionMatrix(), scratchHostView), scratchHostPlanes);
    const view = camera ? worldView(camera) : null;
    for (const record of this.hosted) {
      const host = record.host;
      // One that left while an earlier one drew.
      if (!host || !isWorldHost(record) || this.byId.get(record.layerId) !== record) continue;
      const props = host.props;
      const node = props.ownerSlotId === null ? null : this.hostNode(props.ownerSlotId, props.componentId) ?? null;
      if (host.quad?.mesh.isDisposed()) { host.quad.dispose(); host.quad = null; }
      if (!host.quad && this.worldScene) host.quad = new LayerComponentQuad(this.worldScene, `layerComponentQuad:${record.layerId}`);
      const target = host.target;
      host.quad?.sync(node, props, target?.texture ?? null, host.drawn, view);
      const presenting = presentingLayers.has(record.layerId);
      if (!target || (!this.isLayerReady(record.layerId) && !presenting)) continue;
      host.frames += 1;
      const shown = !!node && node.isEnabled() && props.visible;
      const due = presenting || !host.drawn || host.redraw || (shown && !props.manualRedraw &&
        host.frames >= updateRateInterval(normalizeUpdateRate(props.updateRate)) && (host.quad?.seenBy(planes) ?? false));
      if (!due) continue;
      this.bindHudCamera(record);
      this.fitDepth(record);
      draw(record.layerId, () => {
        record.scene.autoClear = true;
        record.scene.autoClearDepthAndStencil = true;
        const [r, g, b, opacity] = props.backgroundColor;
        // An Opaque panel is solid everywhere, so its Background Color shows whatever its opacity.
        const a = props.blendMode === "opaque" ? 1 : opacity;
        // The target holds premultiplied colour: the Background Color clears it as such.
        record.scene.clearColor.set(r * a, g * a, b * a, a);
        beginPremultipliedLayerContent(this.engine);
        let result: ReturnType<SceneRenderCoordinator["render"]>;
        try { result = this.renderLayer(record, this.validates(presentingLayers, record.layerId)); } finally { endPremultipliedLayerContent(this.engine); }
        if (!result.rendered) return false;
        generateLayerHostMips(target);
        this.worldHostDraws += 1;
        host.drawn = true;
        host.redraw = false;
        host.frames = 0;
        host.quad?.sync(node, props, target.texture, true, view);
        return result.readyForPresentation;
      }, () => {});
    }
  }

  /** World Layer Components drawn into their targets in the last frame, for diagnostics. */
  get worldHostDrawCount(): number {
    return this.worldHostDraws;
  }

  /**
   * Places the Screen Layer Components for this frame: each one's view moves so its canvas shows where its node
   * projects through the world camera, at one design pixel per output design pixel; one behind the camera (never in a 2D
   * view), past its Max Draw Distance, off the output or hidden draws nothing. The band orders them by Z-Order, then far to near. One that
   * is loading but not shown still draws once, looking away from its canvas, so its loading presentation completes and
   * its shaders are ready when it shows.
   */
  private placeScreenHosts(presentingLayers: ReadonlySet<string>): void {
    if (this.hosted.length === 0) {
      if (this.screenBand.length > 0) this.screenBand = [];
      return;
    }
    const band: LayerRecord[] = [];
    const parked: LayerRecord[] = [];
    const camera = this.worldCamera();
    const view = camera ? worldView(camera) : null;
    const output = { width: this.outputWidth, height: this.outputHeight };
    for (const record of this.hosted) {
      const host = record.host;
      if (!host || isWorldHost(record)) continue;
      host.shown = false;
      const props = host.props;
      const node = props.ownerSlotId === null ? null : this.hostNode(props.ownerSlotId, props.componentId) ?? null;
      const placed = !view || !node || node.isDisposed() || !node.isEnabled() || !props.visible
        ? null
        : layerHostScreenView(this.layerView(record), record.canvas, props, nodeWorldPose(node).position, view, output, this.worldPixelGrid());
      if (!placed) {
        if (!presentingLayers.has(record.layerId)) continue;
        const home = this.layerView(record);
        record.viewBounds = { ...home, center: [home.center[0] + home.width * 4, home.center[1]] };
        this.bindHudCamera(record, true);
        this.syncScreenBackground(record);
        parked.push(record);
        continue;
      }
      host.shown = true;
      host.distance = placed.distance;
      const moved = !sameRect(placed.view, record.viewBounds);
      record.viewBounds = placed.view;
      if (moved) this.bindHudCamera(record, true);
      this.syncScreenBackground(record);
      band.push(record);
    }
    band.sort((a, b) => a.host!.props.zOrder - b.host!.props.zOrder || b.host!.distance - a.host!.distance ||
      a.createdOrder - b.createdOrder);
    this.screenBand = [...parked, ...band];
  }

  /**
   * Whether the pointer at a pick-space point reaches `layerId`: always for a layer on screen, and for a World Layer
   * Component's layer only where its quad shows there unhidden and nearest, with Receive Input on (as `pickHits`).
   */
  pointerReaches(layerId: string, canvasX: number, canvasY: number): boolean {
    const record = this.byId.get(layerId);
    if (!record || !isWorldHost(record)) return true;
    return this.worldHostAt(canvasX, canvasY)?.record === record;
  }

  /**
   * The World Layer Component under a pick-space point, nearest first, and where on its canvas: the world camera's ray
   * through the point meets its quad (the core's geometry, as scripts' Project Cursor to Layer Component), unless a
   * nearer world mesh the camera draws is in the way. Null when none is hit.
   */
  private worldHostAt(canvasX: number, canvasY: number): { record: LayerRecord; u: number; v: number } | null {
    const camera = this.worldCamera();
    const scene = this.worldScene;
    if (!camera || !scene) return null;
    const ray = scene.createPickingRay(canvasX, canvasY, scratchIdentity, camera);
    const cursor = cursorRayOf(ray.origin, ray.direction, ray.length);
    let best: { record: LayerRecord; u: number; v: number; distance: number } | null = null;
    for (const record of this.byId.values()) {
      const host = record.host;
      if (!host || !isWorldHost(record) || !host.drawn || !host.props.receiveInput || !host.props.visible || !this.takesInput(record.layerId)) continue;
      const node = host.props.ownerSlotId === null ? null : this.hostNode(host.props.ownerSlotId, host.props.componentId) ?? null;
      if (!node || !node.isEnabled() || !host.quad?.mesh.isEnabled()) continue;
      const hit = layerQuadHit(cursor, node, host.props, fitsOrthographicDepth(camera));
      if (hit && (!best || hit.distance < best.distance)) best = { record, u: hit.u, v: hit.v, distance: hit.distance };
    }
    if (!best) return null;
    // Whatever the camera draws in front of the quad hides it: Play's world meshes are not pickable (game views keep no
    // selection), so drawn visibility decides, not `isPickable`.
    const blocker = scene.pickWithRay(ray, (mesh) => mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0 &&
      (mesh.layerMask & camera.layerMask) !== 0 &&
      !(mesh.metadata as { layerComponentQuad?: boolean } | null)?.layerComponentQuad, false);
    if (blocker?.hit && blocker.distance < best.distance - 1e-3) return null;
    return best;
  }

  /** A World host's layer point under a canvas pointer, wherever on its quad's plane: drag continuation for controls. */
  private worldHostCanvasToLayer(record: LayerRecord, x: number, y: number, width: number, height: number): { x: number; y: number } | null {
    const camera = this.worldCamera();
    const scene = this.worldScene;
    const host = record.host;
    if (!camera || !scene || !host) return null;
    const node = host.props.ownerSlotId === null ? null : this.hostNode(host.props.ownerSlotId, host.props.componentId) ?? null;
    if (!node) return null;
    const size = pickBufferSize(scene);
    const ray = scene.createPickingRay(x * size.width / Math.max(1, width), y * size.height / Math.max(1, height), scratchIdentity, camera);
    const hit = layerComponentRayHit(cursorRayOf(ray.origin, ray.direction, ray.length), nodeWorldPose(node), host.props, false);
    return hit ? this.hostLayerPoint(record, hit.u, hit.v) : null;
  }

  /** A canvas point (`u`, `v`) of a World host in its layer, as its camera frames the target. */
  private hostLayerPoint(record: LayerRecord, u: number, v: number): { x: number; y: number } {
    return sceneLayerCanvasToLayer(u, v, 1, 1, record.viewBounds, record.cameraState);
  }

  /** Whether layers drawn straight over the world leave out a depth-stencil clear the backbuffer already holds. */
  private skipsClears(): boolean {
    return this.skipClears && this.depthClears && !this.stack;
  }

  /** The backbuffer's clear counts as this frame's layer work starts: before the world, else at the layer pass. */
  private startBackbufferCount(): void {
    const tracker = this.backbuffer, start = this.backbufferStart;
    start.clears = tracker.clears;
    start.depthClears = tracker.depthClears;
    start.elided = tracker.elided;
    this.backbufferCounting = true;
  }

  render(presentingLayers: ReadonlySet<string> = NO_LAYERS, draw: DrawLayer = drawLayerNow): void {
    const stats = this.frameStats;
    const start = performance.now();
    stats.scenes = 0;
    stats.batchMs = 0;
    stats.clears = 0;
    stats.depthClears = 0;
    stats.targetSwitches = 0;
    stats.uploads = 0;
    if (!this.backbufferCounting) this.startBackbufferCount();
    const tracker = this.backbuffer;
    try {
      this.presenting = presentingLayers;
      this.drawOne = draw;
      countLayerPhase(this.engine, stats, this.drawLayers);
    } finally {
      this.drawOne = drawLayerNow;
      tracker.endLayerPass();
      setBackbufferDepthStencilFold(this.engine, false);
    }
    const from = this.backbufferStart;
    this.backbufferCounting = false;
    stats.backbuffer.clears = tracker.clears - from.clears;
    stats.backbuffer.depthClears = tracker.depthClears - from.depthClears;
    stats.backbuffer.elided = tracker.elided - from.elided;
    stats.ms = performance.now() - start;
  }

  private readonly drawLayers = (): void => {
    this.resize();
    this.placeScreenHosts(this.presenting);
    this.heldDrawn = false;
    // With no layer left, an ended stack's last composite has nothing to stand in for.
    if (this.byId.size === 0) this.releaseHeld();
    if (this.stack) {
      this.renderThroughStack(this.stack, this.presenting, this.drawOne);
      return;
    }
    // Its draws are followed only while it runs and leaves clears out: the world frame's own draws are untouched.
    if (this.skipsClears()) this.backbuffer.beginLayerPass();
    this.renderDirect();
  };

  /**
   * Draws the layers of a world that does not show (`isLayerHidden`), before the caller clears the frame and `render` draws
   * the others: their loading presentations complete and what they draw is compiled by the frame that shows them. Their
   * passes run over them only in a frame that shows no other layer, whose composite takes the same output.
   */
  renderHidden(presentingLayers: ReadonlySet<string>, draw: DrawLayer): void {
    this.resize();
    this.placeScreenHosts(presentingLayers);
    const draws = (record: LayerRecord) => this.isLayerReady(record.layerId) || presentingLayers.has(record.layerId);
    const hidden = this.drawOrder().filter((record) => this.isLayerHidden(record.layerId) && draws(record));
    if (!hidden.length) return;
    const stack = this.stack;
    let passesReady = !stack;
    if (stack) try { passesReady = this.stackReady(stack); } catch { passesReady = false; }
    let cleared = false;
    let failed = false;
    for (const record of hidden) {
      this.measureContent(record);
      this.bindHudCamera(record);
      this.fitDepth(record);
      draw(record.layerId, () => {
        const validate = this.validates(presentingLayers, record.layerId);
        const result = stack ? this.renderIntoStack(record, cleared, validate) : this.renderOverWorld(record, validate);
        if (!result.rendered) {
          failed = true;
          return false;
        }
        cleared = true;
        return result.readyForPresentation && passesReady;
      }, () => {});
    }
    if (!stack || !cleared || failed || this.drawOrder().some((record) => !this.isLayerHidden(record.layerId) && draws(record))) return;
    stack.scene.autoClear = true;
    stack.scene.autoClearDepthAndStencil = true;
    stack.renderer.render(false);
    // Its output holds what must not show: no later frame may take it for the last composite.
    stack.presented = false;
  }

  private layersChanged(): void {
    this.sortedCache = null;
    this.all = [...this.byId.values()];
    this.hosted = this.all.filter((layer) => layer.host);
  }

  /** One layer straight over the world, clearing only depth and stencil. */
  private renderOverWorld(record: LayerRecord, validate: boolean): ReturnType<SceneRenderCoordinator["render"]> {
    record.scene.autoClear = false;
    record.scene.autoClearDepthAndStencil = this.depthClears;
    return this.renderLayer(record, validate);
  }

  /** One layer into the shared target, which the frame's first one clears (`cleared`: it has been). */
  private renderIntoStack(record: LayerRecord, cleared: boolean, validate: boolean): ReturnType<SceneRenderCoordinator["render"]> {
    record.scene.autoClear = !cleared;
    record.scene.autoClearDepthAndStencil = !cleared || this.depthClears;
    // The shared target holds premultiplied colour and coverage, which the blit composites as such.
    beginPremultipliedLayerContent(this.engine);
    try { return this.renderLayer(record, validate); } finally { endPremultipliedLayerContent(this.engine); }
  }

  /** No passes: each layer draws straight over the world, clearing only depth and stencil. */
  private renderDirect(): void {
    const order = this.drawOrder();
    let drawn = 0;
    this.presentable = 0;
    for (let index = 0; index < order.length; index += 1) {
      const record = order[index]!;
      if (this.isLayerHidden(record.layerId) || (!this.isLayerReady(record.layerId) && !this.presenting.has(record.layerId))) continue;
      this.measureContent(record);
      this.bindHudCamera(record);
      this.fitDepth(record);
      drawn += 1;
      this.drawOne(record.layerId, record.overWorld, this.standIn);
    }
    // The ended stack's last composite stands in until every layer presents without it.
    if (this.held && drawn > 0 && this.presentable === drawn) this.releaseHeld();
  }

  /** Draws `record` straight over the world (`LayerRecord.overWorld`); whether it is ready to present. */
  private drawOverWorld(record: LayerRecord): boolean {
    const result = this.renderOverWorld(record, this.validates(this.presenting, record.layerId));
    if (!result.rendered) {
      this.drawHeld();
      return false;
    }
    if (result.readyForPresentation) this.presentable += 1;
    return result.readyForPresentation;
  }

  private readonly standIn = (): void => { this.drawHeld(); };

  /**
   * Passes: the layers draw into the shared transparent target in draw order (the first one drawn clears it), the
   * passes run over it, and the result is blended over the world. A layer that cannot draw shows the last composite
   * instead, so no layer drops out of a frame; one that is not presenting yet (`fallback`) is left out until it is.
   */
  private renderThroughStack(stack: LayerStack, presentingLayers: ReadonlySet<string>, draw: DrawLayer): void {
    let attempted = false;
    let cleared = false;
    let failed = false;
    let passesReady = false;
    try { passesReady = this.stackReady(stack); } catch { passesReady = false; }
    for (const record of this.drawOrder()) {
      if (this.isLayerHidden(record.layerId) || (!this.isLayerReady(record.layerId) && !presentingLayers.has(record.layerId))) continue;
      this.measureContent(record);
      this.bindHudCamera(record);
      this.fitDepth(record);
      attempted = true;
      draw(record.layerId, () => {
        const result = this.renderIntoStack(record, cleared, this.validates(presentingLayers, record.layerId));
        if (!result.rendered) {
          failed = true;
          return false;
        }
        cleared = true;
        return result.readyForPresentation && passesReady;
      }, () => {});
    }
    if (!attempted) return;
    if (!cleared || failed) {
      this.drawStackHeld(stack);
      return;
    }
    stack.scene.autoClear = true;
    stack.scene.autoClearDepthAndStencil = true;
    const capture = activeRenderFrameCapture(this.engine);
    // Only the release of the ended stack's last composite reads whether the passes' frame is ready to present.
    const validate = this.validates();
    const result = capture
      ? capture.stage(stack.scene, { name: "SceneLayer post-processing", kind: "composition" }, () => stack.renderer.render(validate))
      : stack.renderer.render(validate);
    if (!stack.blitReady) stack.blitReady = isSceneFrameReady(stack.blitScene);
    if (!result.rendered || !stack.blitReady) {
      this.drawStackHeld(stack);
      return;
    }
    this.blitStack(stack, false);
    stack.presented = true;
    if (result.readyForPresentation) this.releaseHeld();
  }

  /**
   * Whether a layer's (or, with no layer, the passes') frame validates its presentation: a second strict readiness
   * round after the draw, which only `readyForPresentation` reports. It is read while the layer presents for the first
   * time (`presentingLayers`, its loading owner), while the ended stack's last composite waits for every layer to present
   * without it (`held`), and in a captured frame report, which reports each stage as validated. A steady frame skips it,
   * as the world view's steady frames do: its draw is the same either way.
   */
  private validates(presentingLayers?: ReadonlySet<string>, layerId?: string): boolean {
    return (layerId !== undefined && presentingLayers?.has(layerId) === true) || this.held !== null ||
      activeRenderFrameCapture(this.engine) !== undefined;
  }

  private renderLayer(record: LayerRecord, validate: boolean): ReturnType<SceneRenderCoordinator["render"]> {
    // Its panels frame themselves with the camera as bound for this frame, before the layer's cull reads the masks.
    // A World host's panels frame its target's pixels; every other layer's, the output's.
    const target = record.host?.target;
    record.panels?.beforeRender(record.camera, target && isWorldHost(record) ? target.width : this.outputWidth,
      target && isWorldHost(record) ? target.height : this.outputHeight, this.postProcessingEnabled());
    this.frameStats.scenes += 1;
    const frameCapture = activeRenderFrameCapture(this.engine);
    return frameCapture ? renderCaptured(frameCapture, record, validate) : record.renderer.render(validate);
  }

  isReady(layerId?: string): boolean {
    if (layerId && !this.byId.has(layerId)) return false;
    let checked = false;
    for (const record of this.byId.values()) {
      if (layerId ? record.layerId !== layerId : !this.isLayerReady(record.layerId)) continue;
      checked = true;
      // Strict probes are cached per layer; the renderer's dirty flag re-opens
      // them after scene or rendering-definition changes.
      if (record.probedReady && !record.renderer.readinessDirty) continue;
      const ready = record.renderer.isReady();
      record.probedReady = ready;
      if (!ready) return false;
      warmSceneDrawBatches(record.scene);
    }
    // A layer reaches the screen only through the passes while there are any.
    return !checked || !this.stack || this.stackReady(this.stack);
  }

  /** The passes' renderer is strictly ready and the blit can draw its output. Cached until either changes. */
  private stackReady(stack: LayerStack): boolean {
    if (stack.probedReady && !stack.renderer.readinessDirty) return true;
    const ready = stack.renderer.isReady() &&
      (stack.blitReady || (stack.blitReady = isSceneFrameReady(stack.blitScene)));
    stack.probedReady = ready;
    return ready;
  }

  pickHits(
    canvasX: number,
    canvasY: number,
    options?: { minTargetPx?: number; canvasCssHeight?: number },
  ): OverlayPointerHit[] {
    return this.pick(canvasX, canvasY, options).map(({ hit }) => hit);
  }

  /** The mesh that keeps a pointer from what is behind it (Hit Test Block), its layer and, for a form control's part, that control's mesh. */
  blockerAt(canvasX: number, canvasY: number): { layerId: string; mesh: AbstractMesh; controlMeshName?: string } | undefined {
    const blocking = this.pick(canvasX, canvasY).find(({ hit }) => hit.hitTest === "block");
    return blocking && { layerId: blocking.hit.layerId, mesh: blocking.mesh, controlMeshName: blocking.hit.controlMeshName };
  }

  /**
   * What is under a point, front first within each layer and only what a blocking element leaves to be reached in it.
   * With `minTargetPx`, a finger that is on no button, joystick or control reaches the nearest one around it, which stands
   * before what blocks it in the layer that has it.
   */
  private pick(
    canvasX: number,
    canvasY: number,
    options?: { minTargetPx?: number; canvasCssHeight?: number },
  ): Array<{ hit: OverlayPointerHit; mesh: AbstractMesh }> {
    const hits: Array<{ hit: OverlayPointerHit; mesh: AbstractMesh }> = [];
    const seen = new Set<string>();

    const pushHit = (
      mesh: AbstractMesh,
      layerId: string,
      actorGuid: string,
      hitTest: SceneLayerHitTest,
      hasButton: boolean,
      componentId?: string,
      joystickMeshName?: string,
      controlMeshName?: string,
    ) => {
      // An actor's parts may differ in how they take a hit.
      const key = `${controlMeshName ?? joystickMeshName ?? (componentId ? `${actorGuid}:${componentId}` : actorGuid)}|${hitTest}`;
      if (!actorGuid || seen.has(key)) return;
      seen.add(key);
      hits.push({ mesh, hit: {
        layerId,
        actorGuid,
        hitTest,
        hasButton,
        ...(componentId ? { componentId } : {}),
        ...(joystickMeshName ? { joystickMeshName } : {}),
        ...(controlMeshName ? { controlMeshName } : {}),
      } });
    };

    const picks: LayerPick[] = [];
    const ordered = this.drawOrder();
    for (let index = ordered.length - 1; index >= 0; index--) {
      const layer = ordered[index]!;
      if (!this.takesInput(layer.layerId)) continue;
      // A Screen Layer Component off the output this frame shows nothing to hit.
      if (layer.host && !layer.host.shown) continue;
      this.bindHudCamera(layer);
      this.fitDepth(layer);
      // The pointer is in pick space (render size x hardware scaling level), as `scene.pick` expects.
      const pickSize = pickBufferSize(layer.scene);
      const pickWorld = sceneLayerCanvasToLayer(canvasX, canvasY, pickSize.width, pickSize.height, layer.viewBounds, layer.cameraState);
      const minWorld = overlayMinTargetWorldSize(
        options?.minTargetPx ?? 0,
        options?.canvasCssHeight ?? 0,
        layer.viewBounds.height / layer.cameraState.zoom,
      );
      picks.push(this.pickLayer(layer, layer.scene.createPickingRay(canvasX, canvasY, scratchIdentity, layer.camera), pickWorld,
        { x: canvasX * this.outputWidth / pickSize.width, y: canvasY * this.outputHeight / pickSize.height, height: this.outputHeight },
        minWorld, pushHit));
    }
    // Then the world: a World Layer Component's quad under the pointer, unless world geometry hides it there.
    const world = this.worldHostAt(canvasX, canvasY);
    if (world) {
      const layer = world.record;
      this.bindHudCamera(layer);
      const point = this.hostLayerPoint(layer, world.u, world.v);
      const target = layer.host!.target;
      // Touch targets widen by the same screen fraction of the canvas as the HUD's do of the output.
      const minWorld = overlayMinTargetWorldSize(options?.minTargetPx ?? 0, options?.canvasCssHeight ?? 0,
        layer.viewBounds.height / layer.cameraState.zoom);
      // Along +Z through the whole depth the layer's content spans (its depth fit's range, in layer pixels).
      this.fitDepth(layer);
      const { lo, hi } = layer.depth.range;
      picks.push(this.pickLayer(layer, new Ray(new Vector3(point.x, point.y, lo - 1), Vector3.Forward(), hi - lo + 2), point,
        target ? { x: world.u * target.width, y: world.v * target.height, height: target.height } : null, minWorld, pushHit));
    }
    // A finger on a control means that one, whichever layer has it. Off them all, the nearest of those it can reach.
    const blocking = picks.findIndex((pick) => pick.blocks), last = blocking < 0 ? picks.length - 1 : blocking;
    const reached = picks.slice(0, last + 1);
    const near = reached.some((pick) => pick.onControl) ? [] : reached.flatMap((pick) => pick.near);
    const nearest = Math.min(...near.map(({ distance }) => distance)) + 1e-6;
    picks.forEach((pick, index) => {
      for (const push of pick.hits) push();
      if (index === last) for (const { distance, push } of near) if (distance <= nearest) push();
      pick.blocker?.();
    });
    return hits;
  }

  /**
   * What one layer has along `ray` (layer space): the pickable meshes front first, down to one that blocks. With
   * `minWorld` and no touch target among them, also those around the point, in front of what blocks, whose laid-out box
   * widened to it holds `point`: a small button on a panel. `panelPoint` is the pointer in the pixels the layer draws to (the
   * output, or a World host's target), which Post-Processing Panels clip picks by.
   */
  private pickLayer(
    layer: LayerRecord,
    ray: Ray,
    pickWorld: { x: number; y: number },
    panelPoint: { x: number; y: number; height: number } | null,
    minWorld: number,
    pushHit: (mesh: AbstractMesh, layerId: string, actorGuid: string, hitTest: SceneLayerHitTest, hasButton: boolean, componentId?: string,
      joystickMeshName?: string, controlMeshName?: string) => void,
  ): LayerPick {
    const result: LayerPick = { hits: [], blocks: false, onControl: false, near: [] };
    const touch = minWorld > 0;
    const panels = layer.panels;
    // Content a Post-Processing Panel draws is hit only where it shows: inside the panel's rectangle.
    const panelAllows = (mesh: AbstractMesh) => !panels || !panelPoint || panels.allowsPick(mesh, panelPoint.x, panelPoint.y, panelPoint.height);
    const pickable = (mesh: AbstractMesh) => mesh.isEnabled() && mesh.isVisible && mesh.isPickable && overlayClipAllowsPoint(mesh, pickWorld.x, pickWorld.y, panels?.drawsTurned(mesh)) &&
      panelAllows(mesh);
    // The ray pick already offers every mesh of the scene to its predicate, in
    // scene order. Collect the interactive ones on that pass instead of walking
    // scene.meshes a second time per pointer event. Metadata, parents and the
    // mesh list change without any notification, so no cached list could be
    // trusted; reading them during the pass can't go stale.
    let offered = 0;
    const touchTargets: AbstractMesh[] = [];
    const transformed: AbstractMesh[] = [];
    const found: Array<{ mesh: AbstractMesh; depth: number; key: number }> = [];
    const consider = (mesh: AbstractMesh, distance: number) => {
      // An empty 0 × 0 element has no inverse to pick through: Babylon reports every ray as a hit.
      if (mesh.getWorldMatrix().determinant() !== 0) found.push({ mesh, depth: quantizeOverlayDepth(distance), key: overlaySortKey(mesh) });
    };
    const hits = layer.scene.multiPickWithRay(ray, (mesh, instance = -1) => {
      const eligible = pickable(mesh);
      if (touch && instance < 0) {
        offered += 1;
        if (eligible && isOverlayTouchTarget(overlayMetadataOf(mesh))) touchTargets.push(mesh);
      }
      // A render-transformed visual is hit at its laid-out pose (below), never where it draws.
      if (eligible && hasRenderTransform(mesh)) {
        if (instance < 0) transformed.push(mesh);
        return false;
      }
      return eligible;
    });
    for (const hit of hits ?? []) if (hit.pickedMesh) consider(hit.pickedMesh, hit.distance);
    for (const candidate of transformed) {
      const world = renderLayoutWorldMatrix(candidate, scratchLayoutPick);
      world.invertToRef(scratchLayoutInverse);
      Ray.TransformToRef(ray, scratchLayoutInverse, scratchPickRay);
      const hit = candidate.intersects(scratchPickRay, false, undefined, false, world, true);
      if (hit.hit) consider(candidate, hit.distance);
    }
    // The nearest first, and at one depth (one Z-Order) the one the paint order draws last.
    const nearer = (a: { depth: number; key: number }, b: { depth: number; key: number }) => a.depth - b.depth || b.key - a.key;
    found.sort(nearer);
    let blocked: { depth: number; key: number } | undefined;
    for (const { mesh: picked, depth, key } of found) {
      let mesh: {
        name: string;
        parent: unknown;
        metadata?: unknown;
        isPickable?: boolean;
      } | null = picked;
      let slotId: number | null = null;
      let metadata: OverlayMeshMetadata | null = null, stampedGuid: string | undefined;
      while (mesh) {
        const own = overlayMetadataOf(mesh);
        // The nearest stamp says what the mesh clicks: a part may click another button than its actor's other parts.
        if (own?.overlayHitTest) metadata ??= own;
        stampedGuid ??= own?.overlayButtonActorGuid ?? own?.overlayActorGuid;
        const match = /^actor-(\d+)$/.exec(mesh.name);
        if (match) {
          slotId = Number(match[1]);
          break;
        }
        mesh = (mesh.parent as typeof mesh) ?? null;
      }
      const actorGuid =
        stampedGuid ??
        (slotId != null ? this.slotActor.get(slotId) : undefined) ??
        "";
      if (!actorGuid) continue;
      const hitTest = parseSceneLayerHitTest(metadata?.overlayHitTest, "ignore");
      const push = () => pushHit(
        picked,
        layer.layerId,
        actorGuid,
        hitTest,
        metadata?.overlayHasButton === true,
        metadata ? hitComponentId(metadata) : undefined,
        metadata?.overlayJoystickMeshName,
        metadata?.overlayControlMeshName,
      );
      const control = isOverlayTouchTarget(metadata);
      if (control) result.onControl = true;
      result.blocks = hitTest === "block";
      if (!result.blocks || control) result.hits.push(push);
      else { result.blocker = push; blocked = { depth, key }; }
      if (result.blocks) break;
    }

    if (!touch || result.onControl) return result;
    // Should a Babylon version stop offering every mesh to the predicate, scan them all.
    for (const mesh of offered === layer.scene.meshes.length ? touchTargets : layer.scene.meshes) {
      // Same eligibility as Babylon's default ray pick above.
      if (!pickable(mesh)) continue;
      const metadata = overlayMetadataOf(mesh);
      if (!metadata || !isOverlayTouchTarget(metadata)) continue;
      const hitTest = parseSceneLayerHitTest(metadata.overlayHitTest, "ignore");
      if (hitTest === "ignore") continue;
      const slotMatch = /^actor-(\d+)$/.exec(mesh.name);
      const actorGuid =
        metadata.overlayButtonActorGuid ?? metadata.overlayActorGuid ??
        (slotMatch ? this.slotActor.get(Number(slotMatch[1])) : undefined) ??
        "";
      if (!actorGuid) continue;
      const world = mesh.computeWorldMatrix(true);
      const place = { depth: quantizeOverlayDepth(world.m[14]! - ray.origin.z), key: overlaySortKey(mesh) };
      if (blocked && nearer(place, blocked) >= 0) continue;
      // The laid-out box: a render transform moves only what is drawn.
      const box = renderLayoutWorldBounds(mesh);
      if (
        !pointInInflatedWorldAabb(
          pickWorld.x,
          pickWorld.y,
          (box.minX + box.maxX) / 2,
          (box.minY + box.maxY) / 2,
          (box.maxX - box.minX) / 2,
          (box.maxY - box.minY) / 2,
          minWorld,
        )
      ) {
        continue;
      }
      const outside = Math.hypot(Math.max(0, box.minX - pickWorld.x, pickWorld.x - box.maxX), Math.max(0, box.minY - pickWorld.y, pickWorld.y - box.maxY));
      result.near.push({ ...place, distance: outside / minWorld, push: () => pushHit(
        mesh,
        layer.layerId,
        actorGuid,
        hitTest,
        metadata.overlayHasButton === true,
        hitComponentId(metadata),
        metadata.overlayJoystickMeshName,
        metadata.overlayControlMeshName,
      ) });
    }
    result.near.sort(nearer);
    return result;
  }

  /**
   * Test builds: points in pick space (as `pickHits` takes them) over every enabled, visible, pickable mesh of a ready
   * layer that takes pointer input (a button, a joystick or a form control part): its projected bounds' centre and four
   * points halfway to its corners.
   */
  hitTargets(): Array<{ layerId: string; mesh: string; x: number; y: number }> {
    const points: Array<{ layerId: string; mesh: string; x: number; y: number }> = [];
    for (const layer of this.drawOrder()) {
      if (!this.takesInput(layer.layerId)) continue;
      this.bindHudCamera(layer);
      const size = pickBufferSize(layer.scene);
      const viewport = new Viewport(0, 0, size.width, size.height);
      const transform = layer.camera.getViewMatrix().multiply(layer.camera.getProjectionMatrix());
      for (const mesh of layer.scene.meshes) {
        if (!mesh.isEnabled() || !mesh.isVisible || !mesh.isPickable || !isOverlayTouchTarget(overlayMetadataOf(mesh))) continue;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const corner of renderLayoutWorldCorners(mesh)) {
          const projected = Vector3.Project(corner, Matrix.IdentityReadOnly, transform, viewport);
          minX = Math.min(minX, projected.x); maxX = Math.max(maxX, projected.x);
          minY = Math.min(minY, projected.y); maxY = Math.max(maxY, projected.y);
        }
        if (!Number.isFinite(minX + minY + maxX + maxY)) continue;
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, hx = (maxX - minX) / 4, hy = (maxY - minY) / 4;
        for (const [dx, dy] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const)
          points.push({ layerId: layer.layerId, mesh: mesh.name, x: cx + dx * hx, y: cy + dy * hy });
      }
    }
    return points;
  }

  dispose(): Promise<void> {
    this.clear();
    if (this.stack) this.retireStack(this.stack, false);
    this.stack = null;
    this.releaseHeld();
    const retired = this.retiredLayers.whenDisposed();
    // Callers that own shared resources await this; ignored teardown still has
    // its failures reported at the individual quarantined owner boundary.
    void retired.catch(() => {});
    return retired;
  }

  /** Actual Scene/target release, including generations whose bounded wait failed. */
  whenReleased(): Promise<void> { return this.retiredLayers.whenReleased(); }

  /**
   * Pin the camera to the layer's orthographic pose: 10 units in front of its
   * view's centre moved by its `cameraState` location, looking along +Z,
   * rolled by its rotation, with the view bounds divided by its zoom. Per-frame callers leave a camera alone
   * while its parent, position, rotation, mode, active-camera status and
   * orthographic bounds still match what the last bind wrote; Babylon
   * re-derives its view and projection when anything they read changes. A
   * mismatch, and create, resize, a camera change and preparation (force),
   * rebind those fields and force both matrices. The near and far planes are
   * the depth fit's (`fitDepth`), which also runs every frame; nothing else is
   * restored (target lock); Babylon re-derives the up vector from the roll.
   */
  private bindHudCamera(layer: LayerRecord, force = false): void {
    if (!force && this.hudCameraIntact(layer)) return;
    const x = layer.cameraState.x + layer.viewBounds.center[0];
    const y = layer.cameraState.y + layer.viewBounds.center[1];
    layer.camera.parent = null;
    layer.camera.position.set(x, y, -10);
    layer.camera.rotation.set(0, 0, 0);
    if (layer.camera.rotationQuaternion) {
      layer.camera.rotationQuaternion.set(0, 0, 0, 1);
    }
    layer.camera.setTarget(scratchTarget.set(x, y, 0));
    // setTarget clears the roll, so it is applied afterwards.
    const roll = layer.cameraState.rotation * Math.PI / 180;
    if (layer.camera.rotationQuaternion) Quaternion.RotationYawPitchRollToRef(0, 0, roll, layer.camera.rotationQuaternion);
    else layer.camera.rotation.z = roll;
    layer.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    layer.scene.activeCamera = layer.camera;
    this.applyOrtho(layer);
    layer.camera.getViewMatrix(true);
    layer.depth.apply(layer.camera);
    layer.camera.getProjectionMatrix(true);
    // Scene.render establishes Babylon's floating-origin scene before uploading
    // the scene matrices. Updating them here would cache the previous world
    // scene's offset/projection in this layer's GPU uniform buffer.
    const { position, rotation, rotationQuaternion: quaternion } = layer.camera;
    layer.hudPose = {
      position: [position.x, position.y, position.z],
      rotation: [rotation.x, rotation.y, rotation.z],
      quaternion: quaternion ? [quaternion.x, quaternion.y, quaternion.z, quaternion.w] : null,
    };
  }

  /** Widens the camera's depth planes to hold what the layer Scene now holds (`OrthographicDepthFit`). */
  private fitDepth(layer: LayerRecord): void {
    layer.depth.update();
    layer.host?.background?.placeBehind(layer.depth.range.hi);
    layer.depth.apply(layer.camera);
  }

  private hudCameraIntact(layer: LayerRecord): boolean {
    const { camera, scene, hudPose: pose } = layer;
    if (!pose || camera.parent !== null || camera.mode !== Camera.ORTHOGRAPHIC_CAMERA || scene.activeCamera !== camera) return false;
    const { position, rotation, rotationQuaternion: quaternion } = camera;
    if (position.x !== pose.position[0] || position.y !== pose.position[1] || position.z !== pose.position[2] ||
      rotation.x !== pose.rotation[0] || rotation.y !== pose.rotation[1] || rotation.z !== pose.rotation[2]) return false;
    if (quaternion) {
      const posed = pose.quaternion;
      if (!posed || quaternion.x !== posed[0] || quaternion.y !== posed[1] || quaternion.z !== posed[2] || quaternion.w !== posed[3]) return false;
    } else if (pose.quaternion) return false;
    const halfW = layer.viewBounds.width / 2 / layer.cameraState.zoom;
    const halfH = layer.viewBounds.height / 2 / layer.cameraState.zoom;
    return camera.orthoTop === halfH && camera.orthoBottom === -halfH && camera.orthoLeft === -halfW && camera.orthoRight === halfW;
  }

  private applyOrtho(layer: LayerRecord): void {
    const halfW = layer.viewBounds.width / 2 / layer.cameraState.zoom;
    const halfH = layer.viewBounds.height / 2 / layer.cameraState.zoom;
    layer.camera.orthoTop = halfH;
    layer.camera.orthoBottom = -halfH;
    layer.camera.orthoLeft = -halfW;
    layer.camera.orthoRight = halfW;
  }

  /**
   * Applies the shared stack as it is now. No enabled pass (or post-processing off): layers draw straight over the
   * world. Passes at the same output size: only the passes' renderer is replaced, and the layers keep drawing into the
   * same target. Otherwise a new target replaces the old one and every layer's renderer follows it; the old composite
   * stays on screen (`held`) while they prepare.
   */
  private rebuildStack(): void {
    const enabled = this.parameters.effective(this.postProcessStack).filter((entry) => entry.enabled);
    const current = this.stack;
    if (!this.postProcessingEnabled() || enabled.length === 0) {
      if (!current) return;
      this.stack = null;
      this.retireStack(current, true);
      for (const layer of this.byId.values()) if (!isWorldHost(layer)) this.replaceLayerRenderer(layer, null);
      return;
    }
    const width = Math.max(1, this.engine.getRenderWidth(true));
    const height = Math.max(1, this.engine.getRenderHeight(true));
    if (current && current.width === width && current.height === height) {
      this.attachPasses(current, enabled, true);
      return;
    }
    const next = this.buildStack(width, height);
    this.stack = next;
    if (current) this.retireStack(current, true);
    this.attachPasses(next, enabled, false);
    for (const layer of this.byId.values()) if (!isWorldHost(layer)) this.replaceLayerRenderer(layer, next);
  }

  /** The shared target, the Scene that draws it full screen through the passes, and the blit over the world. */
  private buildStack(width: number, height: number): LayerStack {
    const scene = this.ownScene(new Scene(this.engine));
    scene.autoClear = true;
    scene.autoClearDepthAndStencil = true;
    scene.clearColor = new Color4(0, 0, 0, 0);
    scene.skipPointerMovePicking = true;
    scene.lightsEnabled = false;
    this.preparePostProcessScene?.(scene);
    const camera = fullScreenCamera("sceneLayerPostProcessCamera", scene);
    // Every layer draws here through its own view, with depth cleared before each layer as over the world. A layer's
    // graph needs a depth texture to draw into a target directly; without one it would copy over the others.
    const target = createDepthTextureTarget("sceneLayerTarget", { width, height }, scene);
    // Transparent where no layer drew: the unlit Material reads a texture's alpha only when the texture advertises it.
    target.hasAlpha = true;
    const input = CreatePlane("sceneLayerPostProcessInput", { size: 2 }, scene);
    const copy = setUnlitMaterial(input, SCENE_LAYER_BLIT, {
      texture: target, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: true, textureAlpha: true,
    });
    // Over the passes' transparent clear, premultiplied blending (one, one minus source alpha) writes the layers'
    // colour and alpha unchanged, so the passes see exactly what the layers drew. Only this Scene uses this instance.
    copy.alphaMode = Constants.ALPHA_PREMULTIPLIED;
    // Colour only: the passes' graph draws through its chain's scene colour and depth and copies its result here.
    const output = new RenderTargetTexture("sceneLayerPostProcessOutput", { width, height }, scene, {
      generateMipMaps: false, generateDepthBuffer: false,
    });
    output.hasAlpha = true;
    camera.outputRenderTarget = output;
    return {
      width, height, scene, camera, target, output,
      renderer: new SceneRenderCoordinator(scene),
      attached: null,
      blitScene: this.createBlitScene(output),
      blitReady: false,
      probedReady: false,
      presented: false,
      retirements: new PostProcessRetirement(),
    };
  }

  /**
   * Attaches the enabled passes to the stack's renderer; `replace` first retires the renderer holding the previous
   * passes and makes a fresh one. Until the new one draws, `output` keeps the last composite, which frames show again.
   */
  private attachPasses(stack: LayerStack, enabled: SceneLayerPostProcessEntry[], replace: boolean): void {
    if (replace) {
      this.retireRenderer(stack.renderer, stack.attached, stack.retirements, "Scene Layer post-processing");
      stack.renderer = new SceneRenderCoordinator(stack.scene);
    }
    stack.probedReady = false;
    stack.attached = this.attachLayerPostProcess?.({ scene: stack.scene, camera: stack.camera }, enabled, stack.renderer) ?? null;
  }

  /**
   * Ends a stack: its passes' renderer and those it replaced are released before its Scenes (the shared target, the
   * input plane, the output and the blit). Each layer's view holds the target's textures until that layer's own
   * renderer released them. `keepPresented` keeps its last composite on screen as `held` until a frame presents
   * without it.
   */
  private retireStack(stack: LayerStack, keepPresented: boolean): void {
    let heldReleased = Promise.resolve();
    if (keepPresented && stack.presented) {
      this.releaseHeld();
      heldReleased = new Promise<void>((release) => { this.held = { scene: stack.blitScene, release }; });
    }
    this.retireRenderer(stack.renderer, stack.attached, stack.retirements, "Scene Layer post-processing");
    stack.attached = null;
    stack.camera.outputRenderTarget = null;
    const reported = stack.retirements.whenDisposed();
    const released = (async () => {
      await stack.retirements.whenReleased();
      await heldReleased;
      stack.blitScene.dispose();
      stack.scene.dispose();
    })();
    this.retiredLayers.add({ whenDisposed: () => reported, whenReleased: () => released });
    void released.catch((error: unknown) => {
      console.warn(`[render] Scene Layer post-processing target is quarantined until actual release: ${String(error)}`);
    });
  }

  /** Retires `renderer` and the passes attached to it into `retirements`: bounded cleanup reports apart from actual release. */
  private retireRenderer(renderer: SceneRenderCoordinator, attached: AttachedLayerPostProcess | null, retirements: PostProcessRetirement, owner: string): void {
    const reports: Promise<void>[] = [];
    try { attached?.dispose(); } catch (error) { reports.push(Promise.reject(error)); }
    try { reports.push(renderer.retire()); } catch (error) { reports.push(Promise.reject(error)); }
    // Bounded cleanup reporting stays separate from confirmed actual release:
    // an uncertain report never proves the target stopped being used.
    const reported = Promise.all(reports).then(
      () => {},
      (error: unknown) => {
        throw new Error(`${owner} retirement failed`, { cause: error });
      },
    );
    const released = renderer.whenReleased();
    retirements.add({ whenDisposed: () => reported, whenReleased: () => released });
    void reported.catch((error: unknown) => {
      console.warn(`[render] ${owner} cleanup report is uncertain: ${String(error)}`);
    });
  }

  /**
   * A layer's output follows the stack: a fresh renderer draws into the new target's view (or straight over the world),
   * and the old renderer and view are released once that renderer has released them.
   */
  private replaceLayerRenderer(layer: LayerRecord, stack: LayerStack | null): void {
    this.retireLayerRenderer(layer);
    layer.renderer = layerRenderer(layer.scene);
    if (stack) this.bindStackView(layer, stack);
    else {
      layer.scene.autoClear = false;
      layer.scene.autoClearDepthAndStencil = true;
      // Straight over the world again: its Multiply visuals multiply by their colour (`layerMultiplyAlphaMode`).
      setTargetedLayerScene(layer.scene, false);
    }
  }

  private retireLayerRenderer(layer: LayerRecord): void {
    const renderer = layer.renderer;
    const view = layer.view;
    layer.view = null;
    layer.camera.outputRenderTarget = null;
    layer.probedReady = false;
    const retired = new PostProcessRetirement();
    this.retireRenderer(renderer, null, retired, `SceneLayer ${layer.layerId}`);
    const released = (async () => {
      await retired.whenReleased();
      view?.dispose();
    })();
    layer.retirements.add({ whenDisposed: () => retired.whenDisposed(), whenReleased: () => released });
    void released.catch((error: unknown) => {
      console.warn(`[render] SceneLayer ${layer.layerId} target is quarantined until actual release: ${String(error)}`);
    });
  }

  /**
   * The layer's Scene draws into the shared target through a view of its own Scene (a renderer's output belongs to
   * its Scene): the same colour and depth textures, each referenced once more so the view's disposal releases only
   * its own reference.
   */
  private bindStackView(layer: LayerRecord, stack: LayerStack): void {
    const color = stack.target.getInternalTexture();
    const depth = stack.target.depthStencilTexture;
    if (!color) return;
    const view = new RenderTargetTexture(`sceneLayerView:${layer.layerId}`, { width: stack.width, height: stack.height }, layer.scene, {
      generateMipMaps: false, generateDepthBuffer: false, colorAttachment: color,
    });
    color.incrementReferences();
    if (depth && view.renderTarget) {
      view.renderTarget.setDepthStencilTexture(depth, false);
      depth.incrementReferences();
    }
    view.hasAlpha = true;
    layer.view = view;
    layer.camera.outputRenderTarget = view;
    // Before any of its Multiply visuals draws: they darken the shared target by their grey from now on.
    setTargetedLayerScene(layer.scene, true);
  }

  private createBlitScene(texture: RenderTargetTexture): Scene {
    const blitScene = this.ownScene(new Scene(this.engine));
    blitScene.autoClear = false;
    blitScene.autoClearDepthAndStencil = false;
    blitScene.skipPointerMovePicking = true;
    blitScene.lightsEnabled = false;
    fullScreenCamera("sceneLayerBlitCamera", blitScene);
    const plane = CreatePlane("sceneLayerBlitPlane", { size: 2 }, blitScene);
    // The passes' premultiplied colour over the world, which shows through by one minus its coverage. The held
    // composite redraws this Scene, so it composites the same way. Only this Scene uses this instance.
    const blit = setUnlitMaterial(plane, SCENE_LAYER_BLIT, {
      texture, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: true, textureAlpha: true,
    });
    blit.alphaMode = Constants.ALPHA_PREMULTIPLIED;
    // A full-screen composite over whatever the backbuffer's depth holds, which this Scene never clears: Play discards
    // that depth after each frame whose layers clear it before they read it (`invalidateBackbufferDepthStencil`).
    blit.depthFunction = Constants.ALWAYS;
    blit.disableDepthWrite = true;
    return blitScene;
  }

  /** Blends the stack's output over the world: this frame's composite, or (`held`) the last one again. */
  private blitStack(stack: LayerStack, held: boolean): void {
    const capture = activeRenderFrameCapture(this.engine);
    if (capture) capture.stage(stack.blitScene, held
      ? { name: "SceneLayer held output", kind: "composition", detail: "Previously coherent Scene Layer output; no new composite was produced." }
      : { name: "SceneLayer output composition", kind: "composition" }, () => stack.blitScene.render());
    else stack.blitScene.render();
  }

  /** No new composite this frame: the stack's last one, else the one an ended stack left. */
  private drawStackHeld(stack: LayerStack): void {
    if (stack.presented && stack.blitReady) this.blitStack(stack, true);
    else this.drawHeld();
  }

  /** An ended stack's last composite, at most once a frame. */
  private drawHeld(): void {
    const held = this.held;
    if (!held || this.heldDrawn || held.scene.isDisposed || !isSceneFrameReady(held.scene)) return;
    this.heldDrawn = true;
    const capture = activeRenderFrameCapture(this.engine);
    if (capture) capture.stage(held.scene, { name: "SceneLayer held output", kind: "composition",
      detail: "Previously coherent Scene Layer output; no new layer frame was produced." }, () => held.scene.render());
    else held.scene.render();
  }

  private releaseHeld(): void {
    this.held?.release();
    this.held = null;
  }
}

/** Renders `record` as a stage of a frame report. Its own function: a closure's variables are made at every call of the one that holds it. */
function renderCaptured(capture: NonNullable<ReturnType<typeof activeRenderFrameCapture>>, record: LayerRecord, validate: boolean): ReturnType<SceneRenderCoordinator["render"]> {
  return capture.stage(record.scene, { name: "SceneLayer scene output", kind: "composition", sceneId: record.layerId }, () => record.renderer.render(validate));
}

/** An orthographic camera framing a 2 × 2 plane at the origin: a full-screen draw. */
function fullScreenCamera(name: string, scene: Scene): UniversalCamera {
  const camera = new UniversalCamera(name, new Vector3(0, 0, -1), scene);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -1;
  camera.orthoRight = 1;
  camera.orthoTop = 1;
  camera.orthoBottom = -1;
  scene.activeCamera = camera;
  return camera;
}

/** What one layer has under a pointer (`pickLayer`); each entry adds its hit to the pick's. */
interface LayerPick {
  /** Front first, down to the first that blocks, but for a `blocker`. */
  hits: Array<() => void>;
  /** What blocks and is no button, joystick or control: a control near a finger comes before it. */
  blocker?: () => void;
  blocks: boolean;
  /** Whether one of `hits` is a button, joystick or control. */
  onControl: boolean;
  /** The ones a finger is near to, front first: how far it is off each, as a part of the smallest touch target. */
  near: Array<{ depth: number; key: number; distance: number; push: () => void }>;
}

type OverlayMeshMetadata = {
  overlayJoystickMeshName?: string;
  overlayControlMeshName?: string;
  overlayControlComponentId?: string;
  overlayHitTest?: SceneLayerHitTest;
  overlayActorGuid?: string;
  overlayHasButton?: boolean;
  overlayButtonComponentId?: string;
  overlayButtonActorGuid?: string;
};

/**
 * A layer's renderer, the first and every one that replaces it. A layer draws every frame: a visual that joins or
 * changes how it draws is probed for itself, not with every other visual of the layer.
 */
function layerRenderer(scene: Scene): SceneRenderCoordinator {
  return new SceneRenderCoordinator(scene, { scopedStrictProbes: true });
}

/** The sceneLayerCreate command's canvas; a degenerate one is 1 × 1 at its centre. */
function commandCanvas(command: SceneLayerCreateCommand): SceneLayerRect {
  const { rect } = command.canvas;
  return {
    width: rect.width > 0 ? rect.width : 1,
    height: rect.height > 0 ? rect.height : 1,
    center: [rect.center[0], rect.center[1]],
  };
}

/** The view the world draws through `camera`, as Layer Components are placed in it: one kept object, written anew each time it is asked. */
function worldView(camera: Camera): CameraView {
  readDrawnCameraView(camera, -1, scratchWorldView);
  scratchWorldView.twoD = fitsOrthographicDepth(camera);
  return scratchWorldView;
}
const scratchWorldView = { ...emptyDrawnCameraView(), twoD: false };

/** A World Layer Component's hosted layer: drawn into its own target, never on the output. */
function isWorldHost(layer: LayerRecord): boolean {
  return layer.host?.props.space === "world";
}

function sameRect(a: SceneLayerRect, b: SceneLayerRect): boolean {
  return a.width === b.width && a.height === b.height && a.center[0] === b.center[0] && a.center[1] === b.center[1];
}

interface ContentWatch {
  reader: RenderChangeReader;
  dirty: boolean;
  /** Marks it: what its reader visits each change with. */
  note(): void;
  release(): void;
}

/** Hears a layer Scene's content changes: mesh transform, visibility, enabled state and geometry, and added or removed meshes. */
function watchContent(scene: Scene): ContentWatch {
  const reader = openRenderChangeReader(scene, RenderChange.Transform | RenderChange.Visibility | RenderChange.Enabled | RenderChange.Geometry);
  const watch: ContentWatch = { reader, dirty: true, note: () => { watch.dirty = true; }, release: () => {} };
  const added = scene.onNewMeshAddedObservable.add(() => { watch.dirty = true; });
  const removed = scene.onMeshRemovedObservable.add(() => { watch.dirty = true; });
  watch.release = () => {
    reader.dispose();
    scene.onNewMeshAddedObservable.remove(added);
    scene.onMeshRemovedObservable.remove(removed);
  };
  return watch;
}

/**
 * The XY bounds of a layer Scene's drawn content: every enabled, visible mesh with vertices, as the editor's
 * `visualBounds2D` measures visuals, less `showcollision` collider outlines (draw batches are not in `scene.meshes`).
 * Null without any.
 */
export function sceneLayerContentBounds(scene: Scene, computeMatrices = false): SceneLayerContentBounds | null {
  let bounds: SceneLayerContentBounds | null = null;
  for (const mesh of scene.meshes) {
    if (!mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0 || mesh.getTotalVertices() === 0 || isColliderVisualMesh(mesh) ||
      isPostProcessPanelResult(mesh)) continue;
    // A frame's own render computed most matrices; one moved since is computed here, as that render would.
    mesh.computeWorldMatrix(computeMatrices);
    // The laid-out content: a render transform moves only what is drawn.
    const laidOut = renderLayoutWorldBounds(mesh);
    const min = { x: laidOut.minX, y: laidOut.minY }, max = { x: laidOut.maxX, y: laidOut.maxY };
    if (!Number.isFinite(min.x) || !Number.isFinite(max.x)) continue;
    bounds = bounds
      ? { minX: Math.min(bounds.minX, min.x), minY: Math.min(bounds.minY, min.y), maxX: Math.max(bounds.maxX, max.x), maxY: Math.max(bounds.maxY, max.y) }
      : { minX: min.x, minY: min.y, maxX: max.x, maxY: max.y };
  }
  return bounds;
}

function overlayMetadataOf(
  mesh: { metadata?: unknown } | null,
): OverlayMeshMetadata | null {
  if (!mesh?.metadata || typeof mesh.metadata !== "object") return null;
  return mesh.metadata as OverlayMeshMetadata;
}

/** What a hit on the mesh goes to: a form control or joystick, or the 2D Button it is part of, one that is disabled in it included. */
function hitComponentId({ overlayControlComponentId, overlayButtonComponentId, overlayHasButton }: OverlayMeshMetadata): string | undefined {
  return (overlayHasButton ? undefined : overlayControlComponentId) ?? (typeof overlayButtonComponentId === "string" && overlayButtonComponentId ? overlayButtonComponentId : undefined);
}

/** Buttons, joysticks and controls get their pick area widened to the touch floor. */
function isOverlayTouchTarget(metadata: OverlayMeshMetadata | null): boolean {
  return !!(metadata?.overlayHasButton || metadata?.overlayJoystickMeshName || metadata?.overlayControlMeshName);
}
