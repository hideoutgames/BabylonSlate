import { activeRenderFrameCapture } from "./render-frame-report";
import { isSceneGameTimePaused } from "./scene-game-time";
import { pinFloatingOrigin, sceneReadinessRevision } from "./scene-readiness-signal";
import { forgetWholePass, reflectionDrewWhole } from "./reflection-pass-readiness";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Material } from "@babylonjs/core/Materials/material";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { FloatingOriginCurrentScene } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";
import {
  FrameMap, FrameSet, namePlaces,
  normalizeRenderTargetCaptureProperties, normalizeRenderTargetPayload, RENDER_TARGET_CAPTURE_QUALITY_LABELS,
  type RenderTargetCaptureProperties, type RenderTargetCaptureQuality, type RenderTargetPayload,
  type RenderTargetTexturePayload, type SerializedScene, type SerializedTransform, updateRateInterval,
} from "@haptic/core";
import { dueAtUpdateRate, sceneHonoursUpdateRates, takeUpdateRatePhase, updateRateTick } from "./update-rate-gate";
import { authoredActorMatrices, authoredComponentActorTransform, authoredTransformMatrix } from "./authored-transform-matrices";
import { beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease } from "./managed-render-resources";
import { followActiveCameraSun } from "./haptic-lights";
import { managedRenderTargetResources, renderTargetAllocationBytes } from "./render-target-resource-cost";
import { onContextRestored } from "./context-restore";
import { DisplayConversion } from "./display-conversion";
import { isUnlitMaterial } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";
import { isInstanceSource } from "./instance-source";
import { notePassListed, onPassListed } from "./pass-list-signal";
import { buildViewProjectionMatrix, drawsInsidePlanes } from "./planar-mirror";
import { drawBorrowedTarget } from "./framegraph-borrowed-draw";
import { discardDepthAfterDraws } from "./render-target-depth";
import { createRenderTargetDepthMaterial, createRenderTargetNormalMaterial } from "./render-target-normal-material";
import type { ResourceLease } from "./resource-cache";
import {
  ACTOR_LIST_FULL_CHECK_INTERVAL, isRenderTargetCaptureCandidate, noteCaptureActorListCheck, renderTargetCaptureDrawing,
  verifyingCaptureActorLists,
} from "./render-target-capture-state";
import { admittedSceneMeshes, admittedSceneParticles } from "./scene-stream-admission";
import { acquireAuthoredMaterialVariant, type AuthoredMaterialVariant } from "./material-compiler";
import { retireOwnedEffect } from "./owned-effect-retirement";
import type { AttachedPostProcessStack } from "./post-process-material";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { isPortalSurfaceMesh, portalViewDrawer, withPortalViewer } from "./portal-surface-state";
import { registerSceneAuxiliaryViews } from "./scene-auxiliary-views";
import { enterDrawPass, leaveDrawPass } from "./draw-passes";
import { setPixelArtTextureFilter } from "./nearest-textures";
import { borrowSunMaps } from "./shadow-caster-reach";
import { findSceneShadowController, type ViewShadows } from "./shadow-controller";
import { NodeTable } from "./node-table";
import { shareTargetSceneColor } from "./target-scene-color";

export { isRenderTargetCaptureCandidate } from "./render-target-capture-state";

/**
 * Attaches the scene's authored post-process stack to a Full Quality capture's
 * view, or null when the scene's own view runs none. High Quality views run none.
 */
export type RenderTargetCapturePostProcess = (renderer: SceneRenderCoordinator, camera: Camera) => AttachedPostProcessStack | null;
/** A High or Full Quality capture's attachment to the scene's gameplay outlines. */
export type RenderTargetCaptureOutlineView = {
  /** Republishes the outlines through the capture's current `includes`. */
  refresh(): void;
  detach(): void;
};
/**
 * Attaches the scene's gameplay outlines (Outline components and CEL outlines,
 * never the editor selection) to a High or Full Quality capture's view, keeping only
 * meshes `includes` accepts (the actors a Capture Only Actors capture draws).
 */
export type RenderTargetCaptureOutlines = (
  renderer: SceneRenderCoordinator,
  includes: (mesh: AbstractMesh) => boolean,
) => RenderTargetCaptureOutlineView;

/** One capture output's rendering state, for proofs and performance checks. */
export type RenderTargetCaptureDiagnostics = {
  actorId: string;
  renderTargetGuid: string;
  /** Effective quality: Depth Pass and World Normal targets always record with the fast pass. */
  quality: RenderTargetCaptureQuality;
  published: boolean;
  /** A High or Full Quality view's prepared graph tasks; [] for Fast or before preparation. */
  taskNames: string[];
  /** Render pass id of a High or Full Quality view's water scene copy, or null when it plans none. */
  waterSceneCopyPass: number | null;
  /** A High or Full Quality view's strict readiness probes so far; steady frames add none. */
  strictReadinessChecks: number;
  /**
   * What showed the output at the last scene render, which an every-frame capture draws for: a mesh in the view or a
   * reflection, a mesh another shown capture draws, or a consumer that cannot be placed. Null: nothing shows it.
   */
  shownBy: "view" | "reflection" | "another capture" | "unknown consumer" | "unplaced Material" | "another Scene" | null;
  /** Images this output published. */
  draws: number;
  /** Renders its capture sat out at its Update Rate, keeping its last image without listing or drawing anything. */
  rateSkips: number;
};

const controllers = new WeakMap<Scene, RenderTargetCaptures>();
/** How many captures' images may lie between an every-frame output and a view or reflection for it to keep drawing. */
const SHOWN_THROUGH_CAPTURES = 3;
/** What shows an every-frame output (`RenderTargetCaptures.findShown`), rewritten in place each frame. */
type ShownEntry = { frame: number; depth: number; by: "view" | "reflection" | "another capture" };
/** Whether `material` samples `texture`: a slot container when one of its children does. */
function samplesTexture(material: Material, texture: CaptureTexture): boolean {
  if (!(material instanceof MultiMaterial)) return material.hasTexture(texture);
  const children = material.subMaterials;
  for (let index = 0; index < children.length; index++) if (children[index]?.hasTexture(texture)) return true;
  return false;
}
/**
 * Whether `material` holds no capture's output at all, by one look at its textures: `hasTexture` looks at them all again
 * for each output it is asked for. Only for Babylon's own answer, which a plugin adds to; any other Material is asked.
 */
function holdsNoCapture(material: Material): boolean {
  if (!(material instanceof NodeMaterial) || material.pluginManager || material.hasTexture !== NodeMaterial.prototype.hasTexture) return false;
  const blocks = (material as unknown as { _sharedData?: { textureBlocks: readonly { texture?: unknown }[] } })._sharedData?.textureBlocks;
  if (blocks) for (let index = 0; index < blocks.length; index++) if (blocks[index]!.texture instanceof CaptureTexture) return false;
  return true;
}
/** Above 512 × 512 a High or Full Quality capture warns once: it costs about a second camera at its size. */
const VIEW_GUIDANCE_PIXELS = 512 * 512;
/** A High or Full Quality capture no wider or taller than this draws one sun cascade of its own. */
export const SMALL_CAPTURE_EDGE = 512;
/**
 * The most sun cascades a High or Full Quality capture's own maps take: one for a small target, whose texels each
 * cover more of the view than the near cascades add detail for (every cascade is another shadow pass each frame); the
 * scene view's count otherwise.
 */
export function captureSunCascades(definition: RenderTargetPayload): number | undefined {
  const { width, height } = normalizeRenderTargetPayload(definition);
  return Math.max(width, height) <= SMALL_CAPTURE_EDGE ? 1 : undefined;
}
const drawing = renderTargetCaptureDrawing;

function sameCaptureSettings(a: RenderTargetCaptureProperties, b: RenderTargetCaptureProperties): boolean {
  for (const key of Object.keys(a) as (keyof RenderTargetCaptureProperties)[]) {
    const x = a[key], y = b[key];
    if (Array.isArray(x) && Array.isArray(y) ? x.length !== y.length || x.some((entry, index) => entry !== y[index]) : x !== y) return false;
  }
  return true;
}

class CaptureTexture extends Texture {
  constructor(scene: Scene, name: string) {
    super(null, scene, true, false, Texture.NEAREST_SAMPLINGMODE);
    this.name = name;
    this.gammaSpace = false;
    this.wrapU = this.wrapV = Texture.CLAMP_ADDRESSMODE;
    // A capture's first row is its image's bottom; an engine UV puts V = 0 at an image's top, so a Material sampling
    // the capture with plain UVs reads it through V turned over (the texture matrix), upright like any Texture.
    this.vScale = -1;
    this.vOffset = 1;
  }
  // Gamma belongs to this asset, not its InternalTexture: color and data
  // aliases share the transparent fallback before their first capture.
  override get gammaSpace(): boolean { return this._gammaSpace; }
  override set gammaSpace(value: boolean) { this._gammaSpace = value; }
  bind(texture: InternalTexture, gammaSpace: boolean): boolean {
    const changed = this._texture !== texture || this.gammaSpace !== gammaSpace;
    if (this._texture !== texture) {
      texture.incrementReferences();
      this._texture?.dispose();
      this._texture = texture;
    }
    this.gammaSpace = gammaSpace;
    return changed;
  }
}

class CaptureRenderTarget extends RenderTargetTexture {
  configurePass(): void {
    this._objectRenderer.enableOutlineRendering = false;
    this._objectRenderer.disableDepthPrePass = true;
    discardDepthAfterDraws(this._objectRenderer, this);
  }
  renderPrepared(): void {
    this.render(false);
  }
}

type Capture = {
  camera: UniversalCamera;
  settings: RenderTargetCaptureProperties;
  includeIds: ReadonlySet<string>;
  root: () => AbstractMesh | null;
  local: Matrix;
  fallback?: Matrix;
  requested: boolean;
  /** Renders between draws at its Update Rate (1, 2 or 4), and its stable offset among them. */
  interval: number;
  phase: number;
  /** Owed a draw: its rate's render or a settings change made it draw, and it has not published since. */
  due: boolean;
  /** Sits this render out at its Update Rate (`skipsByRate`). */
  skipping: boolean;
};
type CaptureBuffer = { texture: CaptureRenderTarget; lease: ManagedRenderLease };
/**
 * A High or Full Quality capture's own forward view: the scene's FrameGraph
 * pipeline for the capture camera, drawing the target's candidate lists into
 * `texture`. A High Quality view's graph leaves out the screen effects and
 * attaches no authored post-process stack.
 */
type CaptureView = {
  renderer: SceneRenderCoordinator;
  camera: UniversalCamera;
  postProcess: AttachedPostProcessStack | null;
  /** The controller's post-process source revision this view attached; -1 before the first. */
  postProcessRevision: number;
  outlines: RenderTargetCaptureOutlineView | null;
  /** The controller's outline source revision this view attached; -1 before the first. */
  outlineRevision: number;
  /**
   * The view's own sun maps, fitted to its camera; null until the scene has a
   * shadow owner. Released with the view.
   */
  shadows: ViewShadows | null;
};
type Target = CaptureBuffer & {
  key: string;
  definition: RenderTargetPayload;
  quality: RenderTargetCaptureQuality;
  /**
   * A Fast colour capture's own pass: the scene colour target, with the depth, it draws in with the view's programs.
   * One pass then stores that image display-referred in `texture` (`DisplayConversion`), which holds colour alone. So
   * a monitor inside its own capture samples the last stored image while the next is drawn: the pass never draws into
   * what its Materials sample. A data capture draws its override Materials straight into its output and has none.
   */
  scene?: CaptureBuffer;
  /** Whether `scene` holds linear colour, as the view's programs wrote when it was made. */
  linear: boolean;
  view?: CaptureView;
  owner: string;
  depth?: NodeMaterial;
  normals?: NodeMaterial;
  normalMaterials: Map<Material, CaptureMaterial>;
  normalSlots: Map<AbstractMesh, MultiMaterial>;
  materialRetirement: Promise<void>;
  usedNormalSources: FrameSet<Material>;
  overrides: FrameSet<AbstractMesh>;
  pendingOverrides: FrameSet<AbstractMesh>;
  meshes: AbstractMesh[];
  /** Lists made from the actors' meshes since the last full walk (`renderList`). */
  actorLists: number;
  particles: IParticleSystem[];
  published: boolean;
  /** Images published, and renders its capture sat out at its Update Rate (`RenderTargetCaptureDiagnostics`). */
  draws: number;
  rateSkips: number;
};
type CaptureMaterial = { material: NodeMaterial; mask: Texture | null; uvIndex: number; authored?: AuthoredMaterialVariant };

/** One scene owns its captures and outputs. Materials only borrow ordinary
 * textures, so sampling cannot enqueue RTTs or recursively render the scene. */
export class RenderTargetCaptures {
  private definitions: ReadonlyMap<string, RenderTargetPayload> = new Map();
  private textureDefinitions: ReadonlyMap<string, RenderTargetTexturePayload> = new Map();
  private readonly captures = new Map<string, Capture>();
  private readonly actorRoots = new Map<string, () => AbstractMesh | null>();
  private readonly rootOwners = new FrameMap<AbstractMesh, string>(new NodeTable<number>());
  /** `includedMeshes` scratch, and the full walk's list a check compares with. */
  private readonly included = new Set<AbstractMesh>();
  private readonly checkedMeshes: AbstractMesh[] = [];
  private rootsDirty = true;
  /** The pass that stores a Fast colour capture's drawn image display-referred; made at the first such draw. */
  private conversion: DisplayConversion | null = null;
  private readonly addedMesh: Observer<AbstractMesh>;
  private readonly removedMesh: Observer<AbstractMesh>;
  private readonly targets = new Map<string, Target>();
  private readonly textures = new Map<string, CaptureTexture>();
  private readonly frameOwners = new FrameSet<string>(namePlaces());
  private readonly consumerScenes = new Map<Scene, Observer<Scene>>();
  private fallback: RawTexture | undefined;
  private fallbackLease: ManagedRenderLease | undefined;
  private postProcess: RenderTargetCapturePostProcess | null = null;
  private postProcessRevision = 0;
  private outlines: RenderTargetCaptureOutlines | null = null;
  private outlineRevision = 0;
  /** Render Targets already warned about as too large for a capture view. */
  private readonly warnedLargeTargets = new Set<string>();
  /** Emitter meshes of the particle systems the capture being collected draws. */
  private readonly emitters = new FrameSet<AbstractMesh>(new NodeTable<number>());
  /** Fast captures that see a Portal, drawn after the High and Full Quality ones. */
  private readonly pendingPortalDraws: (() => void)[] = [];
  /** This frame's High and Full Quality captures, queued in `render()`. */
  private readonly pendingViews: { actorId: string; guid: string; capture: Capture; target: Target }[] = [];
  /** Capture views awaiting confirmed native release before their output and lease go. */
  private readonly releases = new Set<Promise<void>>();
  /** Render Targets whose capture view draw failed and warned, until retired. */
  private readonly failedDraws = new Set<string>();
  private releaseFailure: unknown;
  private readonly beforeRender: Observer<Scene>;
  private readonly releaseAuxiliaryViews: () => void;
  private disposed = false;
  /** Every-frame captures skip their draws while set (`setEveryFrameSuspended`); manual requests still draw. */
  private everyFrameSuspended = false;
  /**
   * Which every-frame outputs something shows (`findShown`): per Render Target, the last Engine frame in which a mesh
   * that samples it is drawn, and how many captures' images lie between it and a view or reflection (0: seen directly).
   */
  private readonly shown = new Map<string, ShownEntry>();
  /** The Scene's meshes that sample a capture's output this frame, each with the Render Targets it samples. */
  private readonly consumers = new FrameMap<AbstractMesh, readonly string[]>(new NodeTable<number>());
  /** This frame's output textures and the Render Target each shows (`findShown`), in the order of `textures`. */
  private readonly frameTextures: CaptureTexture[] = [];
  private readonly frameTargets: (string | undefined)[] = [];
  /** The lists `materialSamples` answers with, reused from frame to frame; the first `sampleListsUsed` hold answers. */
  private readonly sampleLists: string[][] = [];
  private sampleListsUsed = 0;
  /** Per Render Target, the one-entry answer for an unlit mesh bound to its output (`singleTarget`). */
  private readonly singleTargets = new Map<string, readonly string[]>();
  /** Render Targets some mesh's Material samples this frame, and those a Material no mesh draws with samples. */
  private readonly placed: string[] = [];
  private readonly unplaced: string[] = [];
  /** This frame's answer for each Material: the Render Targets it samples, or null. */
  private readonly materialTargets = new FrameMap<Material, readonly string[] | null>(new NodeTable<number>());
  /** Render Target Textures another Scene holds (a Scene Layer's): their targets always count as shown. */
  private readonly heldElsewhere = new Set<string>();
  private readonly viewPlanes = Frustum.GetPlanes(Matrix.Identity());
  private readonly shownViewProjection = Matrix.Identity();
  /** What showed each output at the last scene render that reached its capture (`diagnostics`). */
  private readonly lastShownBy = new Map<string, RenderTargetCaptureDiagnostics["shownBy"]>();
  private readonly releasePassLists: () => void;
  /** Whether manual captures not yet requested draw unpublished now (`rehearseManualCaptures`). */
  private rehearsing: () => boolean = () => false;
  /** Outputs rehearsed this starting state, and those tried and not yet drawn. */
  private readonly rehearsed = new Set<string>();
  private readonly pendingRehearsals = new Set<string>();
  private readonly position = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly scale = new Vector3();
  private readonly world = Matrix.Identity();
  /** A Fast capture's view: its camera's projection at its target's shape, and the planes its list is culled by. */
  private readonly projection = Matrix.Identity();
  private readonly viewProjection = Matrix.Identity();
  private readonly planes = Frustum.GetPlanes(Matrix.Identity());
  private readonly scene: Scene;
  constructor(scene: Scene) {
    this.scene = scene;
    this.beforeRender = scene.onBeforeRenderObservable.add(() => this.render())!;
    this.releaseAuxiliaryViews = registerSceneAuxiliaryViews(scene, this.drawPendingViews);
    this.releasePassLists = onPassListed(scene, (meshes, capture) => this.noteListed(meshes, capture));
    this.addedMesh = scene.onNewMeshAddedObservable.add(() => { this.rootsDirty = true; })!;
    this.removedMesh = scene.onMeshRemovedObservable.add(() => { this.rootsDirty = true; })!;
    // After the first render from the restored context, which draws the shadow maps the captures sample.
    onContextRestored(scene, () => { scene.onAfterRenderObservable.addOnce(() => this.drawAgain()); });
    scene.onDisposeObservable.addOnce(() => this.dispose());
  }
  /** The restored context's outputs are empty: every capture draws at the next render, a manual one that has drawn too. */
  private drawAgain(): void {
    for (const [actorId, capture] of this.captures) {
      capture.due = true;
      const guid = capture.settings.renderTargetGuid;
      const target = guid ? this.targets.get(guid) : undefined;
      if (target?.owner === actorId && target.published && !capture.settings.captureEveryFrame) capture.requested = true;
    }
  }
  setAssets(targets: ReadonlyMap<string, RenderTargetPayload> = new Map(), textures: ReadonlyMap<string, RenderTargetTexturePayload> = new Map()): void {
    if (this.definitions === targets && this.textureDefinitions === textures) return;
    this.definitions = targets;
    this.textureDefinitions = textures;
    // Clear incompatible outputs immediately; a manual target cannot keep an
    // old mode, old size or deleted asset alive until another capture request.
    for (const [guid, target] of this.targets) {
      const definition = targets.get(guid);
      if (!definition || target.key !== this.targetKey(definition, target.owner, target.quality)) this.retire(guid);
    }
    this.publishTextures();
  }
  /**
   * The scene view's authored post-process stack for Full Quality captures.
   * Each live view re-attaches on its next capture; null detaches.
   */
  setPostProcess(source: RenderTargetCapturePostProcess | null): void {
    this.postProcess = source;
    this.postProcessRevision += 1;
  }
  /** The scene's gameplay outlines for High and Full Quality captures; each live view re-attaches on its next capture. */
  setOutlines(source: RenderTargetCaptureOutlines | null): void {
    this.outlines = source;
    this.outlineRevision += 1;
  }
  /** Runtime parameter writes reach every Full Quality view's live stack, as they reach the scene view's. */
  setPostProcessParameter(...args: Parameters<AttachedPostProcessStack["setParameter"]>): void {
    for (const target of this.targets.values()) target.view?.postProcess?.setParameter(...args);
  }
  registerActor(actorId: string, root: () => AbstractMesh | null): void { this.actorRoots.set(actorId, root); this.rootsDirty = true; }
  removeActor(actorId: string): void {
    this.actorRoots.delete(actorId);
    this.rootsDirty = true;
    this.configure(actorId, null, () => null);
  }
  configure(actorId: string, properties: RenderTargetCaptureProperties | null, root: () => AbstractMesh | null, transform?: SerializedTransform, fallback?: Matrix): void {
    const previous = this.captures.get(actorId);
    if (!properties) {
      if (previous) {
        this.captures.delete(actorId);
        for (const [guid, target] of this.targets) if (target.owner === actorId) this.retire(guid);
        previous.camera.dispose();
        this.noteBorrowing();
      }
      return;
    }
    const settings = normalizeRenderTargetCaptureProperties(properties);
    const camera = previous?.camera ?? this.createCamera(actorId);
    const local = transform ? authoredTransformMatrix(transform) : Matrix.Identity();
    // A capture keeps its rate's phase while its rate stands. A changed setting draws at the next render whatever the
    // phase; a moved transform does not (it is what a reduced rate is for).
    const interval = updateRateInterval(settings.updateRate);
    this.captures.set(actorId, {
      camera, settings, includeIds: new Set(settings.actorIds), root, local, fallback,
      requested: settings.enabled && (previous?.requested ?? false),
      interval, phase: previous && previous.interval === interval ? previous.phase : takeUpdateRatePhase(this.scene, interval),
      due: !previous || previous.due || !sameCaptureSettings(previous.settings, settings), skipping: false,
    });
    this.noteBorrowing();
    camera.fov = settings.fieldOfView * Math.PI / 180;
    camera.minZ = settings.nearClip;
    camera.maxZ = settings.farClip;
    if (!settings.enabled || previous?.settings.renderTargetGuid !== settings.renderTargetGuid ||
      previous?.settings.quality !== settings.quality) {
      for (const [guid, target] of this.targets) if (target.owner === actorId) this.retire(guid);
    } else if (previous && (previous.settings.captureOnlyActors !== settings.captureOnlyActors ||
      previous.settings.actorIds.join("\n") !== settings.actorIds.join("\n"))) {
      // The outlines a capture of chosen actors draws follow its actor list.
      for (const target of this.targets.values()) if (target.owner === actorId) target.view?.outlines?.refresh();
    }
  }
  /** A Fast capture has no sun maps of its own (`attachView`): it reads the scene view's, which then keep every caster. */
  private noteBorrowing(): void {
    let borrows = false;
    for (const { settings } of this.captures.values()) if (settings.enabled && settings.quality === "fast") borrows = true;
    borrowSunMaps(this.scene, this, borrows);
  }
  syncAuthored(data: SerializedScene): void {
    const matrices = authoredActorMatrices(data.actors);
    const live = new Set<string>();
    this.actorRoots.clear();
    for (const actor of data.actors) {
      const root = () => this.scene.getMeshByName(`editorActor:${actor.id}`);
      this.registerActor(actor.id, root);
      const component = actor.components.find((entry) => entry.classId === "RenderTargetCaptureComponent");
      if (!component) continue;
      live.add(actor.id);
      this.configure(actor.id, normalizeRenderTargetCaptureProperties(component.properties), root,
        authoredComponentActorTransform(actor, component), matrices(actor));
    }
    for (const actorId of this.captures.keys()) if (!live.has(actorId)) this.configure(actorId, null, () => null);
  }
  /** Asks for one capture: none of one that is off, now or once it is on. One without a Render Target, as while it loads, waits for it. */
  request(actorId: string): void {
    const capture = this.captures.get(actorId);
    if (capture?.settings.enabled) capture.requested = true;
  }
  acquireTexture(guid: string, consumerScene: Scene = this.scene): ResourceLease<Texture> | null {
    if (!this.textureDefinitions.has(guid) || this.disposed || consumerScene.isDisposed || consumerScene.getEngine() !== this.scene.getEngine()) return null;
    if (!this.consumerScenes.has(consumerScene)) {
      this.consumerScenes.set(consumerScene, consumerScene.onDisposeObservable.addOnce(() => this.consumerScenes.delete(consumerScene))!);
    }
    if (consumerScene !== this.scene) this.heldElsewhere.add(guid);
    let texture = this.textures.get(guid);
    if (!texture) {
      texture = new CaptureTexture(this.scene, `renderTargetTexture:${guid}`);
      this.textures.set(guid, texture);
      this.publishTextures();
    }
    // The scene owner retains this stable wrapper across asset edits and mode
    // changes; material disposal must never dispose a capture's GPU output.
    return { resource: texture, key: `renderTargetTexture:${guid}`, release() {} };
  }
  /**
   * Debug (the `rendertargets` console command): suspends every-frame captures, which keep their outputs, targets and
   * views and publish nothing until resumed; manual captures still draw when requested.
   */
  setEveryFrameSuspended(suspended: boolean): void {
    this.everyFrameSuspended = suspended;
  }
  /** Whether every-frame captures are suspended (`setEveryFrameSuspended`). */
  isEveryFrameSuspended(): boolean {
    return this.everyFrameSuspended;
  }
  /**
   * Runs from the scene view's `onBeforeRender`: draws Fast captures now and
   * queues this frame's High and Full Quality captures, which the view's graph draws
   * after Babylon's evaluation (`drawSceneAuxiliaryViews`).
   */
  render(): void {
    this.pendingViews.length = this.pendingPortalDraws.length = 0;
    if (this.disposed || drawing.has(this.scene) || isSceneGameTimePaused(this.scene)) return;
    this.frameOwners.clear();
    const tick = updateRateTick(this.scene);
    const rates = sceneHonoursUpdateRates(this.scene);
    for (const [actorId, capture] of this.captures) capture.skipping = rates && this.skipsByRate(actorId, capture, tick);
    this.findShown();
    this.captures.forEach(this.renderCapture);
  }
  /** One capture's part of `render`; kept, as the draw below is a function of its own: what its closures hold is made at every call. */
  private readonly renderCapture = (capture: Capture, actorId: string): void => {
    const settings = capture.settings;
    const guid = settings.renderTargetGuid;
    if (!settings.enabled || !guid || this.frameOwners.has(guid)) return;
    if (this.everyFrameSuspended && settings.captureEveryFrame) return;
    const definition = this.definitions.get(guid);
    if (!definition) return;
    const root = capture.root();
    if (!root && !capture.fallback) return;
    // A staged producer cannot claim a loaded sibling's shared asset output.
    // Eligible producers retain stable actor insertion order.
    this.frameOwners.add(guid);
    // Off its Update Rate's renders the capture keeps its last image: no placement, listing, readiness ask or draw.
    if (capture.skipping) {
      this.targets.get(guid)!.rateSkips++;
      return;
    }
    // Play's starting-state draw rehearses a manual capture not yet requested: it draws once, unpublished, so its
    // variants (a data capture's override Materials) compile and first draw behind the loading screen.
    const rehearsal = !settings.captureEveryFrame && !capture.requested;
    if (rehearsal && (!this.rehearsing() || this.rehearsed.has(guid))) return;
    const actorWorld = root?.computeWorldMatrix(true) ?? capture.fallback!;
    capture.local.multiplyToRef(actorWorld, this.world);
    if (!this.world.decompose(this.scale, this.rotation, this.position)) return;
    capture.camera.position.copyFrom(this.position);
    capture.camera.rotationQuaternion!.copyFrom(this.rotation);
    // High and Full Quality render the lit scene; data passes always record with the fast pass.
    const quality = normalizeRenderTargetPayload(definition).mode === "SceneColor" ? settings.quality : "fast";
    const target = this.ensureTarget(guid, definition, actorId, capture.camera, quality);
    if (!target) return;
    // An every-frame capture nothing shows keeps its last image: no view, reflection or shown capture draws a mesh
    // that samples it. Its first image is always drawn.
    const shownBy = this.shownBy(guid);
    this.lastShownBy.set(guid, shownBy);
    if (settings.captureEveryFrame && target.published && shownBy === null) return;
    // A published output keeps what its last capture showed; capture views prepare in the starting state.
    if (rehearsal && (target.published || target.view)) return;
    if (rehearsal) this.pendingRehearsals.add(guid);
    // A manual colour capture keeps its request through the frame a shadow atlas resize frees the old atlas: no map
    // exists to draw it with until a later frame builds the new one, and it would keep that image without shadows.
    if (!rehearsal && !settings.captureEveryFrame && !target.depth && !target.normals &&
      findSceneShadowController(this.scene)?.atlasResizing()) return;
    if (target.view) {
      // Here, before the scene view's graph runs: a new map dirties lighting
      // state the graph's own frame must not see change.
      target.view.shadows ??= findSceneShadowController(this.scene)?.attachView(capture.camera, captureSunCascades(target.definition)) ?? null;
      // A capture of chosen actors outlines only them; actor roots can change with any mesh.
      if (settings.captureOnlyActors && this.refreshRoots()) this.refreshOutlineFilters();
      this.pendingViews.push({ actorId, guid, capture, target });
      return;
    }
    this.renderFast(capture, target, guid, actorId, rehearsal);
  };
  /** Draws a Fast capture now, or after the High and Full Quality ones when it sees a Portal. */
  private renderFast(capture: Capture, target: Target, guid: string, actorId: string, rehearsal: boolean): void {
    const meshes = this.collectCandidates(capture, target);
    const destination = target.texture;
    // A colour capture's pass draws its scene colour target, which one pass then stores in the destination.
    const pass = target.scene?.texture ?? destination;
    // The scene's clear colour is display colour; a linear pass is encoded for display once, with everything in it.
    if (!target.depth && !target.normals) {
      const clear = this.scene.clearColor;
      pass.clearColor = target.scene && target.linear ? clear.toLinearSpace(this.scene.getEngine().useExactSrgbConversions) : clear;
    }
    pass.renderList = meshes;
    pass.particleSystemList = target.particles;
    if (target.normals || target.depth) {
      target.pendingOverrides.clear();
      for (let index = 0; index < meshes.length; index++) target.pendingOverrides.add(meshes[index]!);
      target.usedNormalSources.clear();
      for (const mesh of target.overrides) if (!target.pendingOverrides.has(mesh) && !mesh.isDisposed()) target.texture.setMaterialForRendering(mesh, undefined);
      for (let index = 0; index < meshes.length; index++) this.overrideMaterial(target, meshes[index]!);
      const previousOverrides = target.overrides;
      target.overrides = target.pendingOverrides;
      target.pendingOverrides = previousOverrides;
      target.pendingOverrides.clear();
      if (target.normalSlots.size) for (const [mesh, material] of target.normalSlots) if (!target.overrides.has(mesh) || !(mesh.material instanceof MultiMaterial)) {
        target.normalSlots.delete(mesh);
        material.dispose(false, false);
      }
      for (const [source, material] of target.normalMaterials) if (!target.usedNormalSources.has(source)) {
        target.normalMaterials.delete(source);
        this.retireCaptureMaterial(target, material);
      }
    }
    const drawFast = () => {
      const drawn = this.stageDraw(target, guid, actorId, () => this.draw(() => withPortalViewer(this.scene, target, () => this.drawReady(pass,
        target.scene ? { texture: destination, linear: target.linear } : null))));
      if (!drawn) return;
      if (rehearsal) {
        this.pendingRehearsals.delete(guid);
        this.rehearsed.add(guid);
        return;
      }
      this.published(capture, target);
    };
    // What lies through a Portal it sees is a lit view, drawn once this frame's maps are: so is the capture, after it.
    if (!target.depth && !target.normals && meshes.some(isPortalSurfaceMesh)) this.pendingPortalDraws.push(() => {
      if (this.targets.get(guid) !== target || this.captures.get(actorId) !== capture) return;
      this.drawPortalViews(target, capture.camera, target);
      drawFast();
    });
    else drawFast();
  }
  /** Draws what lies through the Portals `camera` sees, for the capture `viewer` that draws into `target` next. */
  private drawPortalViews(viewer: object, camera: Camera, target: Target): void {
    const draw = portalViewDrawer(this.scene);
    if (!draw) return;
    const { width, height } = target.texture.getSize();
    const projection = new Matrix();
    buildViewProjectionMatrix(this.scene, camera, width / height, projection);
    draw(viewer, camera, width, height, projection);
  }
  /**
   * Play's starting state: while `active` holds, a manual capture not yet requested is rehearsed: it draws once into
   * its output, unpublished (its consumers keep the fallback), keeping its request state, so its variants (a data
   * capture's override Materials) compile and first draw behind the loading screen.
   */
  rehearseManualCaptures(active: () => boolean): void {
    this.rehearsing = active;
    this.rehearsed.clear();
    this.pendingRehearsals.clear();
  }
  /** A rehearsal tried and not yet drawn (its variants are preparing). */
  rehearsalPending(): boolean {
    return this.pendingRehearsals.size > 0;
  }
  /**
   * Whether a High or Full Quality capture's own view is preparing its graph and variants. A view whose preparation failed (a
   * refused budget) is not: it retries only from its own draw, inside the scene view's.
   */
  preparing(): boolean {
    for (const target of this.targets.values()) if (target.view?.renderer.preparing) return true;
    return false;
  }
  /** Rendering state of every capture output, in insertion order. */
  diagnostics(): RenderTargetCaptureDiagnostics[] {
    return [...this.targets].map(([renderTargetGuid, target]) => ({
      actorId: target.owner, renderTargetGuid, quality: target.quality, published: target.published,
      taskNames: target.view?.renderer.taskNames() ?? [],
      waterSceneCopyPass: target.view?.renderer.waterSceneCopyDiagnostics()?.renderPassId ?? null,
      strictReadinessChecks: target.view?.renderer.strictReadinessChecks ?? 0,
      shownBy: this.lastShownBy.get(renderTargetGuid) ?? null,
      draws: target.draws, rateSkips: target.rateSkips,
    }));
  }
  /** Settles once every retired capture view's native release confirmed and its output and lease are freed. */
  async whenReleased(): Promise<void> {
    while (this.releases.size) await Promise.allSettled([...this.releases]);
    if (this.releaseFailure !== undefined) throw this.releaseFailure;
  }
  private stageDraw(target: Target, guid: string, actorId: string, draw: () => boolean): boolean {
    const frameCapture = activeRenderFrameCapture(this.scene.getEngine());
    if (!frameCapture) return draw();
    const { width, height } = target.texture.getSize();
    return frameCapture.stage(this.scene, { name: `Render Target Capture: ${guid}`, kind: "auxiliary",
      actorGuid: actorId, detail: `${width} × ${height}; ${target.view ? `${RENDER_TARGET_CAPTURE_QUALITY_LABELS[target.quality]}; ` : ""}output asset ${guid}` }, draw);
  }
  /**
   * The queued High and Full Quality captures, drawn inside the scene view's graph after
   * Babylon's evaluation: skinning, LOD, particles and the view's shadow maps
   * are this frame's, and the view's own materials sample this frame's image.
   */
  private readonly drawPendingViews = (): void => {
    if (this.disposed || drawing.has(this.scene)) return;
    for (const { actorId, guid, capture, target } of this.pendingViews) {
      const view = target.view;
      // A command between the queue and the draw may have retired the target.
      if (!view || this.targets.get(guid) !== target || this.captures.get(actorId) !== capture) continue;
      // A failing capture keeps its last image; the scene view's frame and the
      // other captures go on, and it tries again next frame.
      try {
        this.collectCandidates(capture, target);
        this.drawPortalViews(view, view.camera, target);
        if (this.stageDraw(target, guid, actorId, () => this.drawView(view, target.quality, actorId))) {
          this.published(capture, target);
          // A capture that recovers warns again if it fails later.
          this.failedDraws.delete(guid);
        }
      } catch (error) {
        if (this.failedDraws.has(guid)) continue;
        this.failedDraws.add(guid);
        console.warn(`[render] ${RENDER_TARGET_CAPTURE_QUALITY_LABELS[target.quality]} capture into Render Target ${guid} keeps its last image: ${String(error)}`);
      }
    }
    this.pendingViews.length = 0;
    for (const draw of this.pendingPortalDraws.splice(0)) draw();
  };
  /** The capture's eligible meshes and (for color passes) particle systems, into the target's reused lists. */
  private collectCandidates(capture: Capture, target: Target): AbstractMesh[] {
    if (capture.settings.captureOnlyActors) this.refreshRoots();
    // Even with renderParticles=false Babylon probes particleSystemList
    // during readiness. Keep non-color passes independent of particles.
    let particleCount = 0;
    this.emitters.clear();
    if (!target.depth && !target.normals) {
      for (const system of admittedSceneParticles(this.scene) ?? this.scene.particleSystems) {
        const emitter = system.emitter;
        if (capture.settings.captureOnlyActors) {
          if (!emitter || !("parent" in emitter) || !capture.includeIds.has(this.ownerOf(emitter as Node) ?? "")) continue;
        }
        target.particles[particleCount++] = system;
        if (emitter && "position" in emitter) this.emitters.add(emitter);
      }
    }
    target.particles.length = particleCount;
    const meshes = this.renderList(capture, target);
    notePassListed(this.scene, meshes, capture.settings.renderTargetGuid ?? undefined);
    return meshes;
  }
  /**
   * Finds who samples each capture's output and marks the outputs the Scene's view shows this frame: one sampled by an
   * enabled, visible mesh inside the active camera's frustum (occlusion is not asked: it errs towards drawing). An
   * output also counts as shown while its consumers cannot be placed: one that no mesh's Material samples (a consumer
   * this scan does not know), or that a Material no mesh draws with samples (a post-process's, a particle system's).
   * Every mesh and Material is asked each frame, a Material once, so nothing is cached that a Material or binding
   * change could leave stale. Without an active camera every output counts as shown.
   */
  private findShown(): void {
    // A render every every-frame capture sits out at its Update Rate asks nothing and keeps the last render's answers:
    // a reflection drawn meanwhile still marks the outputs its meshes sample (`noteListed`).
    const everyFrame = this.everyFrameCaptures();
    if (this.textures.size && everyFrame === "skipping") return;
    this.consumers.clear();
    this.materialTargets.clear();
    this.placed.length = this.unplaced.length = 0;
    // The answers the cleared maps held are free again (`sampleList`).
    this.sampleListsUsed = 0;
    const textures = this.frameTextures;
    const targets = this.frameTargets;
    textures.length = targets.length = 0;
    // Only every-frame captures are held back: a Scene without one (many unlit sprites, no capture) asks no mesh.
    if (!this.textures.size || everyFrame === "none") return;
    // Each output texture with the Render Target it shows, in the order of `textures`, read once for every mesh.
    for (const [guid, texture] of this.textures) {
      textures.push(texture);
      targets.push(this.textureDefinitions.get(guid)?.renderTargetGuid ?? undefined);
    }
    const frame = updateRateTick(this.scene);
    const camera = this.scene.activeCamera;
    // The camera's pose as it is now, not the matrices its last render left: this runs before the view's own update.
    if (camera) {
      camera.getViewMatrix().multiplyToRef(camera.getProjectionMatrix(), this.shownViewProjection);
      Frustum.GetPlanesToRef(this.shownViewProjection, this.viewPlanes);
    }
    // A pooled primitive's instances come in runs of one Material: its answer is looked up once for a run.
    let last: Material | null = null, answer: readonly string[] | null = null;
    const { meshes, materials } = this.scene;
    for (let index = 0; index < meshes.length; index++) {
      const mesh = meshes[index]!, material = mesh.material;
      if (!material) continue;
      if (material !== last) {
        // An unlit Material's image is its mesh's own: each mesh is asked.
        last = isUnlitMaterial(material) ? null : material;
        answer = this.sampledTargets(mesh, material);
      }
      const sampled = answer;
      if (!sampled) continue;
      this.consumers.set(mesh, sampled);
      for (let at = 0; at < sampled.length; at++) if (!this.placed.includes(sampled[at]!)) this.placed.push(sampled[at]!);
      // A mesh that draws nothing itself shows nothing: one without geometry, or a source that only draws its
      // instances, each of which is asked for itself.
      if (mesh.getTotalVertices() === 0 || (mesh instanceof Mesh && isInstanceSource(mesh))) continue;
      if (camera && !(mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0 && (mesh.layerMask & camera.layerMask) !== 0 &&
        drawsInsidePlanes(mesh, this.viewPlanes))) continue;
      for (let at = 0; at < sampled.length; at++) this.markShown(sampled[at]!, frame, 0, "view");
    }
    for (let index = 0; index < materials.length; index++) {
      const material = materials[index]!;
      // A mesh's Material was asked above, an unlit Material's image is its mesh's.
      if (this.materialTargets.has(material) || isUnlitMaterial(material)) continue;
      const sampled = this.materialSamples(material);
      if (sampled) for (let at = 0; at < sampled.length; at++) if (!this.unplaced.includes(sampled[at]!)) this.unplaced.push(sampled[at]!);
    }
  }
  /** Records that `guid`'s output is shown in `frame`, rewriting its entry in place. */
  private markShown(guid: string, frame: number, depth: number, by: ShownEntry["by"]): void {
    const entry = this.shown.get(guid);
    if (!entry) {
      this.shown.set(guid, { frame, depth, by });
      return;
    }
    entry.frame = frame;
    entry.depth = depth;
    entry.by = by;
  }
  /**
   * The enabled every-frame captures this render: none, all sitting it out at their Update Rate, or some that may draw.
   */
  private everyFrameCaptures(): "none" | "skipping" | "drawing" {
    let any = false;
    for (const capture of this.captures.values()) {
      if (!capture.settings.enabled || !capture.settings.captureEveryFrame) continue;
      if (!capture.skipping) return "drawing";
      any = true;
    }
    return any ? "skipping" : "none";
  }
  /**
   * Whether an every-frame capture sits this render out at its Update Rate. It does not while its output has not
   * published (its first image, or a target made again for a new asset, quality or colour type) or while it is owed a
   * draw (its rate's render or a settings change made it draw, and it has not published since: one nothing showed, or
   * whose view was not ready, keeps asking every render); a render on its phase makes it owed.
   */
  private skipsByRate(actorId: string, capture: Capture, tick: number): boolean {
    const settings = capture.settings;
    if (!settings.enabled || !settings.captureEveryFrame || capture.interval <= 1 || capture.due) return false;
    const target = settings.renderTargetGuid ? this.targets.get(settings.renderTargetGuid) : undefined;
    if (!target?.published || target.owner !== actorId ||
      (target.scene && target.linear !== this.scene.imageProcessingConfiguration.applyByPostProcess)) return false;
    if (!dueAtUpdateRate(tick, capture.interval, capture.phase)) return true;
    capture.due = true;
    return false;
  }
  /** The Render Targets `mesh` samples through `material`: an unlit Material's image is its mesh's own binding. */
  private sampledTargets(mesh: AbstractMesh, material: Material): readonly string[] | null {
    if (isUnlitMaterial(material)) {
      const texture = unlitBinding(mesh).texture;
      const guid = texture instanceof CaptureTexture ? this.targetOf(texture) : undefined;
      return guid ? this.singleTarget(guid) : null;
    }
    const sampled = this.materialTargets.get(material);
    return sampled !== undefined ? sampled : this.materialSamples(material);
  }
  /** The Render Targets `material` samples (a slot container: its children, asked with it), kept for the frame. */
  private materialSamples(material: Material): readonly string[] | null {
    let found: string[] | null = null;
    const textures = this.frameTextures;
    const targets = this.frameTargets;
    if (!holdsNoCapture(material)) for (let index = 0; index < textures.length; index++) {
      const target = targets[index];
      if (!target || found?.includes(target)) continue;
      if (samplesTexture(material, textures[index]!)) (found ??= this.sampleList()).push(target);
    }
    this.materialTargets.set(material, found);
    if (material instanceof MultiMaterial) for (const entry of material.subMaterials) if (entry && !this.materialTargets.has(entry)) this.materialTargets.set(entry, null);
    return found;
  }
  /**
   * An empty list for one of this frame's answers (`materialSamples`). The lists are reused from frame to frame: the
   * maps holding them (`consumers`, `materialTargets`) are cleared whenever `findShown` asks again.
   */
  private sampleList(): string[] {
    const lists = this.sampleLists;
    const list = lists[this.sampleListsUsed] ?? (lists[this.sampleListsUsed] = []);
    this.sampleListsUsed++;
    list.length = 0;
    return list;
  }
  /** The one-entry answer for `guid` (an unlit mesh's binding), made once. */
  private singleTarget(guid: string): readonly string[] {
    let list = this.singleTargets.get(guid);
    if (!list) this.singleTargets.set(guid, (list = [guid]));
    return list;
  }
  /** The Render Target whose output `texture` shows. */
  private targetOf(texture: CaptureTexture): string | undefined {
    const textures = this.frameTextures;
    for (let index = 0; index < textures.length; index++) if (textures[index] === texture) return this.frameTargets[index];
    return undefined;
  }
  /**
   * A reflection or a capture is about to draw `meshes`: the outputs they sample are shown in the next render too (a
   * reflection lists after this frame's captures drew). An output seen only through another capture's image is one
   * image further from a view; past `SHOWN_THROUGH_CAPTURES` it no longer counts, so captures that only show each
   * other stop once no view or reflection shows either.
   */
  private noteListed(meshes: readonly AbstractMesh[], capture?: string): void {
    if (!this.consumers.size) return;
    const frame = updateRateTick(this.scene) + 1;
    const depth = capture === undefined ? 0 : (this.shown.get(capture)?.depth ?? 0) + 1;
    if (depth > SHOWN_THROUGH_CAPTURES) return;
    for (let index = 0; index < meshes.length; index++) {
      const sampled = this.consumers.get(meshes[index]!);
      if (!sampled) continue;
      for (let at = 0; at < sampled.length; at++) {
        const guid = sampled[at]!;
        if (guid === capture) continue;
        const entry = this.shown.get(guid);
        if (!entry || entry.frame < frame || entry.depth > depth) this.markShown(guid, frame, depth, capture === undefined ? "reflection" : "another capture");
      }
    }
  }
  /** What shows the output of `guid` this frame, or null when nothing does. */
  private shownBy(guid: string): RenderTargetCaptureDiagnostics["shownBy"] {
    if (!this.placed.includes(guid)) return "unknown consumer";
    if (this.unplaced.includes(guid)) return "unplaced Material";
    if (this.heldElsewhere.size) for (const texture of this.heldElsewhere) if (this.textureDefinitions.get(texture)?.renderTargetGuid === guid) return "another Scene";
    const entry = this.shown.get(guid);
    if (!entry || entry.frame < updateRateTick(this.scene)) return null;
    return entry.by;
  }
  /** Rebuilds the actor roots after any registration or mesh change; true when it did. */
  private refreshRoots(): boolean {
    if (!this.rootsDirty) return false;
    this.rootOwners.clear();
    for (const [id, resolve] of this.actorRoots) {
      const root = resolve();
      if (root) this.rootOwners.set(root, id);
    }
    this.rootsDirty = false;
    return true;
  }
  /** High and Full Quality captures of chosen actors republish their outlines through the current roots. */
  private refreshOutlineFilters(): void {
    for (const target of this.targets.values()) {
      if (!target.view?.outlines) continue;
      if (this.captures.get(target.owner)?.settings.captureOnlyActors) target.view.outlines.refresh();
    }
  }
  /** Whether `mesh` belongs to the actors a capture draws. */
  private includes(actorId: string, mesh: AbstractMesh): boolean {
    const capture = this.captures.get(actorId);
    if (!capture?.settings.captureOnlyActors) return true;
    this.refreshRoots();
    const owner = this.ownerOf(mesh);
    return owner !== undefined && capture.includeIds.has(owner);
  }
  /** A drawn frame consumes the manual request and publishes the front buffer. */
  private published(capture: Capture, target: Target): void {
    capture.requested = false;
    capture.due = false;
    target.draws++;
    const wasPublished = target.published;
    target.published = true;
    if (!wasPublished) this.publishTextures();
  }
  /**
   * Re-attach the scene's outlines, and for Full Quality its authored stack, when they changed, then draw the view if
   * it is ready.
   */
  private drawView(view: CaptureView, quality: RenderTargetCaptureQuality, actorId: string): boolean {
    if (quality === "fullQuality" && view.postProcessRevision !== this.postProcessRevision) {
      view.postProcess?.dispose();
      view.postProcess = null;
      view.postProcessRevision = this.postProcessRevision;
      view.postProcess = this.postProcess?.(view.renderer, view.camera) ?? null;
    }
    if (view.outlineRevision !== this.outlineRevision) {
      view.outlines?.detach();
      view.outlines = null;
      view.outlineRevision = this.outlineRevision;
      view.outlines = this.outlines?.(view.renderer, (mesh) => this.includes(actorId, mesh)) ?? null;
    }
    // Shader and graph preparation run asynchronously; until the view is ready
    // the target keeps its last image (or the transparent fallback).
    return this.draw(() => withPortalViewer(this.scene, view, () => view.renderer.render(false).rendered));
  }
  private createCamera(actorId: string): UniversalCamera {
    const previous = this.scene.activeCamera;
    const camera = new UniversalCamera(`renderTargetCapture:${actorId}`, Vector3.Zero(), this.scene);
    camera.rotationQuaternion = Quaternion.Identity();
    camera.inputs.clear();
    this.scene.activeCamera = previous;
    return camera;
  }
  private targetKey(definition: RenderTargetPayload, owner: string, quality: RenderTargetCaptureQuality): string {
    const value = normalizeRenderTargetPayload(definition);
    // A Fast colour capture's scene colour target is half-float only where the view's programs write linear colour.
    const linear = quality === "fast" && value.mode === "SceneColor" && this.scene.imageProcessingConfiguration.applyByPostProcess;
    return JSON.stringify([owner, value.mode, value.width, value.height, quality, linear]);
  }
  private ensureTarget(guid: string, definition: RenderTargetPayload, owner: string, camera: UniversalCamera,
    quality: RenderTargetCaptureQuality): Target | undefined {
    const previous = this.targets.get(guid);
    if (previous && previous.owner === owner && previous.definition === definition && previous.quality === quality &&
      (!previous.scene || previous.linear === this.scene.imageProcessingConfiguration.applyByPostProcess)) return previous;
    const key = this.targetKey(definition, owner, quality);
    if (previous?.key === key) { previous.definition = definition; return previous; }
    if (previous) this.retire(guid);
    if (quality !== "fast") return this.createViewTarget(guid, definition, owner, camera, key, quality);
    const colour = normalizeRenderTargetPayload(definition).mode === "SceneColor";
    const buffer = this.createBuffer(guid, definition, camera, colour ? "output" : "pass");
    if (!buffer) return undefined;
    const scene = colour ? this.createBuffer(`${guid}:scene`, definition, camera, "scene") : undefined;
    if (colour && !scene) {
      buffer.texture.dispose();
      buffer.lease.release();
      return undefined;
    }
    let normals: NodeMaterial | undefined;
    let depth: NodeMaterial | undefined;
    try {
      if (definition.mode === "DepthPass") depth = createRenderTargetDepthMaterial(this.scene);
      if (definition.mode === "WorldNormal") normals = createRenderTargetNormalMaterial(this.scene);
      const target: Target = {
        key, definition, quality, ...buffer, scene, linear: this.scene.imageProcessingConfiguration.applyByPostProcess, owner, depth, normals,
        normalMaterials: new Map(), normalSlots: new Map(), usedNormalSources: new FrameSet(), materialRetirement: Promise.resolve(),
        overrides: new FrameSet(), pendingOverrides: new FrameSet(), meshes: [], actorLists: 0, particles: [], published: false,
        draws: 0, rateSkips: 0,
      };
      this.targets.set(guid, target);
      return target;
    } catch (error) {
      depth?.dispose();
      normals?.dispose();
      buffer.texture.dispose();
      buffer.lease.release();
      scene?.texture.dispose();
      scene?.lease.release();
      throw error;
    }
  }
  /**
   * The output (display-encoded colour only: the view draws into its own scene
   * targets and copies colour) and the capture camera's own forward view, with
   * its own sun maps. A High Quality view's graph leaves out the screen
   * effects, so in Scene Linear its Display Color stage only encodes. Over
   * budget or beyond the device's texture size, the target keeps the
   * transparent fallback.
   */
  private createViewTarget(guid: string, definition: RenderTargetPayload, owner: string, camera: UniversalCamera, key: string,
    quality: Exclude<RenderTargetCaptureQuality, "fast">): Target | undefined {
    const { width, height } = normalizeRenderTargetPayload(definition);
    const engine = this.scene.getEngine();
    const caps = engine.getCaps();
    if (width > caps.maxTextureSize || height > caps.maxTextureSize || !caps.depthTextureExtension) return undefined;
    if (width * height > VIEW_GUIDANCE_PIXELS && !this.warnedLargeTargets.has(guid)) {
      this.warnedLargeTargets.add(guid);
      console.warn(`[render] ${RENDER_TARGET_CAPTURE_QUALITY_LABELS[quality]} capture into a ${width} × ${height} Render Target costs about a second camera at that size; keep it at 512 × 512 or smaller, or turn off Capture Every Frame.`);
    }
    const lease = beginManagedRenderAllocation(engine,
      renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_RGBA, type: Constants.TEXTURETYPE_UNSIGNED_BYTE }));
    if (!lease) return undefined;
    let texture: CaptureRenderTarget | undefined;
    let renderer: SceneRenderCoordinator | undefined;
    let shadows: ViewShadows | null = null;
    try {
      texture = new CaptureRenderTarget(`renderTarget:${guid}`, { width, height }, this.scene, {
        generateMipMaps: false, doNotChangeAspectRatio: false, type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
        format: Constants.TEXTUREFORMAT_RGBA, samplingMode: Texture.NEAREST_SAMPLINGMODE,
        generateDepthBuffer: false, generateStencilBuffer: false, gammaSpace: true,
      });
      // Only the view's graph writes this target; its own renderer never probes or draws the scene.
      texture.renderList = [];
      lease.commit(managedRenderTargetResources(texture.renderTarget!, { colorCategory: "sceneColor" }));
      const meshes: AbstractMesh[] = [];
      const particles: IParticleSystem[] = [];
      const objects: FrameGraphObjectList = { meshes, particleSystems: particles };
      camera.outputRenderTarget = texture;
      // Planar water mirrors are per scene view; capture water keeps its other reflections.
      renderer = new SceneRenderCoordinator(this.scene, { waterPlanarReflections: false, auxiliary: { camera, objects, screenEffects: quality === "fullQuality" } });
      shadows = findSceneShadowController(this.scene)?.attachView(camera, captureSunCascades(definition)) ?? null;
      const target: Target = {
        key, definition, quality, texture, lease, owner, linear: false,
        view: { renderer, camera, postProcess: null, postProcessRevision: -1, outlines: null, outlineRevision: -1, shadows },
        normalMaterials: new Map(), normalSlots: new Map(), usedNormalSources: new FrameSet(), materialRetirement: Promise.resolve(),
        overrides: new FrameSet(), pendingOverrides: new FrameSet(), meshes, actorLists: 0, particles, published: false,
        draws: 0, rateSkips: 0,
      };
      this.targets.set(guid, target);
      return target;
    } catch (error) {
      void shadows?.release().catch(() => {});
      renderer?.dispose();
      if (texture && camera.outputRenderTarget === texture) camera.outputRenderTarget = null;
      texture?.dispose();
      lease.release();
      throw error;
    }
  }
  /**
   * One of a Fast capture's buffers: the `pass` a data capture draws and publishes, a colour capture's `output` (what
   * it publishes: colour alone, written by the conversion pass) or its `scene` colour target (what its pass draws,
   * with the depth: half-float where the view's programs write linear colour).
   */
  private createBuffer(guid: string, definition: RenderTargetPayload, camera: UniversalCamera, role: "pass" | "output" | "scene"): CaptureBuffer | undefined {
    const { width, height, mode } = normalizeRenderTargetPayload(definition);
    const engine = this.scene.getEngine();
    if (width > engine.getCaps().maxTextureSize || height > engine.getCaps().maxTextureSize) return undefined;
    // Half-float wherever the view's own scene colour is (`ForwardSceneFrameGraph`): linear colour needs its range.
    const linear = role === "scene" && this.scene.imageProcessingConfiguration.applyByPostProcess;
    // A scalar floating-point depth image avoids packed RGBA decoding in the
    // material graph. Unsupported devices fail closed to the blank output.
    // Only red carries depth: an R16F target samples as (d, 0, 0, 1), as the
    // capture writes and clears it, at a quarter of RGBA16F's bytes.
    const type = mode === "DepthPass" || linear ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE;
    if (mode === "DepthPass" && !engine.getCaps().textureHalfFloatRender) return undefined;
    const format = mode === "DepthPass" ? Constants.TEXTUREFORMAT_R : Constants.TEXTUREFORMAT_RGBA;
    const depthBuffer = role !== "output";
    const bytes = renderTargetAllocationBytes({ width, height, format, type }) +
      (depthBuffer ? renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_DEPTH32FLOAT_STENCIL8, renderbuffer: true }) : 0);
    const lease = beginManagedRenderAllocation(engine, bytes);
    if (!lease) return undefined;
    let texture: CaptureRenderTarget | undefined;
    try {
      const captureTexture = new CaptureRenderTarget(`renderTarget:${guid}`, { width, height }, this.scene, {
        generateMipMaps: false, doNotChangeAspectRatio: false, type, format,
        samplingMode: Texture.NEAREST_SAMPLINGMODE, generateDepthBuffer: depthBuffer, generateStencilBuffer: false,
        gammaSpace: mode === "SceneColor" && !linear,
      });
      captureTexture.configurePass();
      if (role === "scene") shareTargetSceneColor(captureTexture);
      texture = captureTexture;
      texture.activeCamera = camera;
      texture.ignoreCameraViewport = true;
      texture.useCameraPostProcesses = false;
      texture.renderParticles = mode === "SceneColor";
      texture.particleSystemList = [];
      texture.renderSprites = false;
      texture.noPrePassRenderer = true;
      texture.clearColor = mode === "SceneColor" ? this.scene.clearColor.clone() : mode === "DepthPass" ? new Color4(1, 0, 0, 1) : new Color4(0, 0, 0, 0);
      lease.commit(managedRenderTargetResources(texture.renderTarget!, { colorCategory: mode === "SceneColor" ? "sceneColor" : "geometry" }));
      return { texture, lease };
    } catch (error) {
      texture?.dispose();
      lease.release();
      throw error;
    }
  }
  /**
   * What a capture draws: the eligible meshes its camera sees, in Scene order. Babylon culls no explicit list, so
   * without the test a capture drew every eligible mesh of the Scene, behind its camera included. A mesh is tested
   * where the capture's draw puts it: by the world matrix it holds under the current render id, as that draw reads it.
   * An emitter stays whatever the view: its particles draw only while it is in the list.
   *
   * A Capture Only Actors capture tests only the meshes under its actors' roots (`includedMeshes`): a mesh one of its
   * actors owns descends from that actor's root, so the list is the one the walk of every mesh makes. Every
   * `ACTOR_LIST_FULL_CHECK_INTERVAL`th list, and every list while `verifyCaptureActorLists` is on, is made by that walk
   * instead, and a list the actors' meshes would have made differently is counted.
   */
  private renderList(capture: Capture, target: Target): AbstractMesh[] {
    const meshes = admittedSceneMeshes(this.scene) ?? this.scene.meshes;
    const { width, height } = target.texture.getSize();
    buildViewProjectionMatrix(this.scene, capture.camera, width / height, this.projection);
    capture.camera.getViewMatrix().multiplyToRef(this.projection, this.viewProjection);
    Frustum.GetPlanesToRef(this.viewProjection, this.planes);
    const actors = capture.settings.captureOnlyActors;
    if (actors && !verifyingCaptureActorLists() && ++target.actorLists < ACTOR_LIST_FULL_CHECK_INTERVAL)
      return this.listMeshes(capture, target, meshes, this.includedMeshes(capture), target.meshes);
    this.listMeshes(capture, target, meshes, null, target.meshes);
    if (actors) {
      target.actorLists = 0;
      const listed = this.listMeshes(capture, target, meshes, this.includedMeshes(capture), this.checkedMeshes);
      let mismatch = listed.length !== target.meshes.length;
      for (let index = 0; !mismatch && index < listed.length; index++) mismatch = listed[index] !== target.meshes[index];
      noteCaptureActorListCheck(this.scene, mismatch);
      listed.length = 0;
    }
    return target.meshes;
  }
  /** Writes into `out` the meshes of `meshes` the capture draws, of those in `included` when given. */
  private listMeshes(capture: Capture, target: Target, meshes: readonly AbstractMesh[],
    included: ReadonlySet<AbstractMesh> | null, out: AbstractMesh[]): AbstractMesh[] {
    let count = 0;
    for (let index = 0; index < meshes.length; index++) {
      const mesh = meshes[index]!;
      if (included && !included.has(mesh)) continue;
      if (this.isEligible(capture, target, mesh) && (this.emitters.has(mesh) || drawsInsidePlanes(mesh, this.planes))) out[count++] = mesh;
    }
    out.length = count;
    return out;
  }
  /**
   * The capture's actors' roots and every mesh under them, into a reused set: every mesh its actors own, and meshes
   * under them that another actor owns, which `isEligible` then leaves out.
   */
  private includedMeshes(capture: Capture): ReadonlySet<AbstractMesh> {
    this.refreshRoots();
    const included = this.included;
    included.clear();
    this.rootOwners.forEach((id, root) => {
      if (!capture.includeIds.has(id)) return;
      included.add(root);
      for (const mesh of root.getChildMeshes(false)) included.add(mesh);
    });
    return included;
  }
  private isEligible(capture: Capture, target: Target, mesh: AbstractMesh): boolean {
    if (mesh.isDisposed() || !mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0 || !(mesh.layerMask & capture.camera.layerMask)) return false;
    // Geometry-less meshes draw nothing, except that Babylon draws a particle
    // system only while its emitter mesh (geometry-less from the particle
    // service) is in the pass's list.
    if (mesh.getTotalVertices() === 0 && !this.emitters.has(mesh)) return false;
    if (!isRenderTargetCaptureCandidate(mesh)) return false;
    if (capture.settings.captureOnlyActors) {
      const actorId = this.ownerOf(mesh);
      if (!actorId || !capture.includeIds.has(actorId)) return false;
    }
    if (target.depth && mesh.infiniteDistance) return false;
    if ((target.normals || target.depth) && mesh.material) {
      let opaque = false;
      if (mesh.material instanceof MultiMaterial) {
        for (const material of mesh.material.subMaterials) {
          if (material && !material.needAlphaBlendingForMesh(mesh) && (!target.depth || !material.disableDepthWrite)) { opaque = true; break; }
        }
      } else opaque = !mesh.material.needAlphaBlendingForMesh(mesh) && (!target.depth || !mesh.material.disableDepthWrite);
      if (!opaque) return false;
    }
    return true;
  }
  /**
   * Points `mesh`'s pass at its depth or normal variant (`normalMeshMaterial`, which also records the sources in use).
   * Babylon resets the pass's draw wrappers on every set, so a steady frame sets nothing and keeps their programs and
   * defines. A slot container whose children changed is the same Material: its submeshes' wrappers hold the old
   * children's programs, so it is set again (Babylon's `SubMesh.getMaterial` also drops every pass's wrappers of a
   * MultiMaterial mesh whenever its effective sub-material changes, as it does when the main and capture passes alternate).
   *
   * A kept wrapper still prepares its defines on each capture, as no dirty call is sure to reach it: `Material.markDirty`,
   * the define-dirty marks and `NodeMaterial.build` touch only submeshes whose material in the current pass (the main
   * pass, where they run) is theirs, never a variant's. A frozen variant (the editor freezes library Materials) would
   * otherwise answer from its last readiness after a define input changed in place, such as a lattice cage attaching to
   * or leaving the mesh, and draw the old program. Unchanged defines cost no new Effect.
   */
  private overrideMaterial(target: Target, mesh: AbstractMesh): void {
    const slots = target.normalSlots.get(mesh);
    const children = slots?.subMaterials;
    const material = this.normalMeshMaterial(target, mesh);
    const pass = target.texture.renderPassId;
    // An instance draws its source's pass material and submeshes.
    const source = mesh.isAnInstance ? (mesh as InstancedMesh).sourceMesh : mesh;
    if (source.getMaterialForRenderPass(pass) !== material || (material === slots && slots.subMaterials !== children)) {
      target.texture.setMaterialForRendering(mesh, material);
      forgetWholePass(target.texture);
      return;
    }
    const { subMeshes } = source;
    if (subMeshes) for (let index = 0; index < subMeshes.length; index++) {
      const wrapper = subMeshes[index]!._getDrawWrapper(pass);
      if (wrapper) wrapper._wasPreviouslyReady = false;
    }
  }
  /** The mesh's depth or normal variant: its source's, or a per-mesh slot container of its sub-materials' (null when blended). */
  private normalMeshMaterial(target: Target, mesh: AbstractMesh): Material {
    const source = mesh.material;
    if (!(source instanceof MultiMaterial)) return this.normalMaterial(target, source);
    let slots = target.normalSlots.get(mesh);
    if (!slots) {
      slots = new MultiMaterial("renderTarget:worldNormalSlots", this.scene);
      target.normalSlots.set(mesh, slots);
    }
    // Slot eligibility depends on this mesh's visibility/vertex alpha. Keep
    // containers per mesh, while sharing the opaque/cutout shader variants.
    // Null slots are skipped by Babylon's submesh rendering dispatch.
    const sourceSlots = source.subMaterials;
    let children: Array<Material | null> | null = sourceSlots.length === slots.subMaterials.length
      ? null
      : new Array<Material | null>(sourceSlots.length);
    for (let index = 0; index < sourceSlots.length; index++) {
      const child = sourceSlots[index];
      const material = child && !child.needAlphaBlendingForMesh(mesh) && (!target.depth || !child.disableDepthWrite)
        ? this.normalMaterial(target, child)
        : null;
      if (children) children[index] = material;
      else if (material !== slots.subMaterials[index]) {
        children = new Array<Material | null>(sourceSlots.length);
        for (let previous = 0; previous < index; previous++) children[previous] = slots.subMaterials[previous] ?? null;
        children[index] = material;
      }
    }
    if (children) slots.subMaterials = children;
    return slots;
  }
  private normalMaterial(target: Target, source: Material | null): Material {
    if (!source) return (target.normals ?? target.depth)!;
    target.usedNormalSources.add(source);
    const alpha = source.needAlphaTesting() ? source.getAlphaTestTexture() : null;
    const mask = alpha instanceof Texture ? alpha : null;
    const uvIndex = mask?.coordinatesIndex ?? 0;
    const existing = target.normalMaterials.get(source);
    if (existing && existing.mask === mask && existing.uvIndex === uvIndex) {
      existing.material.backFaceCulling = source.backFaceCulling;
      existing.material.cullBackFaces = source.cullBackFaces;
      return existing.material;
    }
    if (existing) this.retireCaptureMaterial(target, existing);
    const authored = acquireAuthoredMaterialVariant(source, target.depth ? "captureDepth" : "captureNormal");
    const material = authored?.compiled.material ?? (target.depth ? createRenderTargetDepthMaterial(this.scene, source) : createRenderTargetNormalMaterial(this.scene, source));
    material.backFaceCulling = source.backFaceCulling;
    material.cullBackFaces = source.cullBackFaces;
    target.normalMaterials.set(source, { material, mask, uvIndex, authored });
    return material;
  }
  private retireCaptureMaterial(target: Target, entry: CaptureMaterial): void {
    if (!entry.authored) { entry.material.dispose(false, false); return; }
    // The RTT owns pass wrappers; the compiled variant can be shared by other
    // captures. Release this pass's references before releasing its variant lease.
    // A source replacement is uncommon; retiring all this target's wrappers also
    // handles mixed slots whose source-to-wrapper association just changed.
    const pending: Promise<void>[] = [];
    // Every mesh's wrapper for the pass goes, and with the last one its program, which compiles again: the next draw
    // asks every mesh, as nothing marks the Scene for a Material's last mesh leaving the capture's view.
    forgetWholePass(target.texture);
    for (const mesh of this.scene.meshes) for (const subMesh of mesh.subMeshes ?? []) {
      const wrapper = subMesh._getDrawWrapper(target.texture.renderPassId);
      if (!wrapper) continue;
      subMesh._removeDrawWrapper(target.texture.renderPassId, false);
      if (wrapper.effect) subMesh.getRenderingMesh().geometry?._releaseVertexArrayObject(wrapper.effect);
      pending.push(retireOwnedEffect(wrapper.effect, () => wrapper.dispose(true)).released);
    }
    target.materialRetirement = Promise.all([target.materialRetirement, ...pending]).then(() => entry.authored!.release());
    void target.materialRetirement.catch((error: unknown) => {
      console.warn(`[render] Capture material is retained until native release: ${String(error)}`);
    });
  }
  private ownerOf(mesh: Node): string | undefined {
    for (let node: Node | null = mesh; node; node = node.parent) {
      const id = this.rootOwners.get(node as AbstractMesh);
      if (id) return id;
    }
    return undefined;
  }
  private draw(run: () => boolean): boolean {
    const engine = this.scene.getEngine();
    // A capture shows what it shows without Pixel Art: nearest-sampled textures read no mip level in it.
    setPixelArtTextureFilter(engine, false);
    enterDrawPass(engine, "captures", true);
    try {
      return drawOutsideSceneView(this.scene, run);
    } finally {
      leaveDrawPass(engine);
    }
  }
  /**
   * Draws `pass` once it is ready. A colour capture's pass drew with the view's own programs: `output` then takes its
   * image display-referred, as each Material wrote it when a capture drew with image processing in its Materials and
   * so compiled every one of them a second time.
   */
  private drawReady(pass: CaptureRenderTarget, output: { texture: CaptureRenderTarget; linear: boolean } | null): boolean {
    let ready = false;
    const conversion = output ? this.conversion ??= new DisplayConversion(this.scene.getEngine()) : null;
    // Readiness initializes the native renderer, so it needs the same
    // framebuffer/state protection as the draw.
    drawBorrowedTarget(this.scene, pass, () => {
      const engine = this.scene.getEngine();
      engine.setAlphaMode(Constants.ALPHA_DISABLE);
      engine.setDepthBuffer(true);
      engine.setDepthWrite(true);
      engine.setColorWrite(true);
      ready = (!conversion || conversion.ready(output!.linear)) &&
        (pass.particleSystemList ?? []).every((system) => system.isReady()) &&
        reflectionDrewWhole(pass, sceneReadinessRevision(this.scene), false);
      if (!ready) return;
      pass.renderPrepared();
      if (!conversion) return;
      const stored = output!.texture.renderTarget!;
      engine.bindFramebuffer(stored);
      conversion.draw(pass);
      engine.unBindFramebuffer(stored);
    }, CAPTURE_DRAW);
    return ready;
  }
  private publishTextures(): void {
    if (!this.textures.size) return;
    if (!this.fallback) {
      const lease = beginManagedRenderAllocation(this.scene.getEngine(), 4);
      if (!lease) throw new Error("Render target fallback exceeds the shared rendering budget.");
      try {
        this.fallback = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, this.scene, false, false, Texture.NEAREST_SAMPLINGMODE);
        this.fallback.gammaSpace = false;
        lease.commit([{ handle: this.fallback.getInternalTexture()!, bytes: 4, category: "geometry" }]);
        this.fallbackLease = lease;
      } catch (error) { this.fallback?.dispose(); this.fallback = undefined; lease.release(); throw error; }
    }
    const fallback = this.fallback.getInternalTexture()!;
    const changed = new Set<CaptureTexture>();
    for (const [guid, texture] of this.textures) {
      const source = this.textureDefinitions.get(guid)?.renderTargetGuid;
      const target = source ? this.targets.get(source) : undefined;
      const gammaSpace = !!source && this.definitions.get(source)?.mode === "SceneColor";
      if (texture.bind(target?.published ? target.texture.getInternalTexture()! : fallback, gammaSpace)) changed.add(texture);
    }
    if (!changed.size) return;
    // A new backing texture can change a consumer's defines (mode, size, the fallback's colour space).
    for (const scene of this.consumerScenes.keys()) for (const material of scene.materials) {
      if (material.getActiveTextures().some((texture) => changed.has(texture as CaptureTexture))) material.markDirty(true);
    }
  }
  private retire(guid: string): void {
    const target = this.targets.get(guid);
    if (!target) return;
    this.targets.delete(guid);
    this.failedDraws.delete(guid);
    this.publishTextures();
    if (target.view) { this.retireView(target, target.view); return; }
    for (const mesh of target.overrides) if (!mesh.isDisposed()) target.texture.setMaterialForRendering(mesh, undefined);
    target.depth?.dispose();
    for (const material of target.normalSlots.values()) material.dispose(false, false);
    for (const variant of target.normalMaterials.values()) this.retireCaptureMaterial(target, variant);
    target.normals?.dispose();
    target.texture.dispose();
    target.lease.release();
    target.scene?.texture.dispose();
    target.scene?.lease.release();
  }
  /**
   * The view's graph borrows the output: free the output and its lease only
   * after the graph confirms native release.
   * An uncertain release keeps both, quarantined.
   */
  private retireView(target: Target, view: CaptureView): void {
    if (view.camera.outputRenderTarget === target.texture) view.camera.outputRenderTarget = null;
    const engine = this.scene.getEngine();
    let released: Promise<void>;
    try {
      view.postProcess?.dispose();
      view.outlines?.detach();
      view.renderer.dispose();
      // The view's sun maps are bound by their generators, never by the graph: they go now.
      const shadows = view.shadows?.release() ?? Promise.resolve();
      view.shadows = null;
      released = Promise.all([view.renderer.whenReleased().then(() => {
        // Scene disposal already released every texture it owns.
        if (!this.scene.isDisposed) target.texture.dispose();
        return releaseManagedRenderLeaseAfterDisposal(engine, target.lease);
      }), shadows]).then(() => {});
    } catch (error) {
      released = Promise.reject(error);
    }
    this.releases.add(released);
    void released.then(() => { this.releases.delete(released); }, (error: unknown) => {
      this.releases.delete(released);
      this.releaseFailure ??= error;
      console.warn(`[render] ${RENDER_TARGET_CAPTURE_QUALITY_LABELS[target.quality]} capture resources are retained until native release: ${String(error)}`);
    });
  }
  clear(): void {
    for (const guid of [...this.targets.keys()]) this.retire(guid);
    for (const capture of this.captures.values()) capture.camera.dispose();
    this.captures.clear();
    this.actorRoots.clear();
    this.rootOwners.clear();
    this.rootsDirty = true;
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.onBeforeRenderObservable.remove(this.beforeRender);
    this.releaseAuxiliaryViews();
    this.releasePassLists();
    this.pendingViews.length = this.pendingPortalDraws.length = 0;
    this.scene.onNewMeshAddedObservable.remove(this.addedMesh);
    this.scene.onMeshRemovedObservable.remove(this.removedMesh);
    this.clear();
    for (const [scene, observer] of this.consumerScenes) scene.onDisposeObservable.remove(observer);
    this.consumerScenes.clear();
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
    this.frameTextures.length = this.frameTargets.length = 0;
    this.fallback?.dispose();
    this.fallbackLease?.release();
    this.conversion?.dispose();
    this.conversion = null;
  }
}

const CAPTURE_DRAW = { restoreAlpha: true, wrapDrawFailure: false, message: "Render target capture failed." } as const;

/**
 * Runs a capture draw outside the scene view's own pass, then restores that
 * view's camera, matrices, UBO, pass, viewport and floating-origin context.
 */
export function drawOutsideSceneView(scene: Scene, run: () => boolean): boolean {
  const camera = scene.activeCamera;
  const cameras = scene.activeCameras;
  const ubo = scene.getSceneUniformBuffer();
  // Manual captures can precede the scene's first main-camera render, when
  // its cached matrices are still unset. Restore the camera's valid matrices
  // in that case instead of handing undefined to setTransformMatrix.
  const view = scene.getViewMatrix() ?? camera?.getViewMatrix();
  const projection = scene.getProjectionMatrix() ?? camera?.getProjectionMatrix();
  const engine = scene.getEngine();
  const renderPass = engine.currentRenderPassId;
  const colorWrite = engine.getColorWrite();
  const viewport = engine.currentViewport ?? camera?.viewport;
  const width = engine.getRenderWidth();
  const height = engine.getRenderHeight();
  const outlines = scene.getOutlineRenderer?.();
  const outlinesEnabled = outlines?.enabled;
  // Manual RTT draws bypass Scene.render(), which normally selects this
  // global context. A sibling scene may still own it (or have no matrices).
  const unpin = pinFloatingOrigin(scene);
  drawing.add(scene);
  try {
    return run();
  } finally {
    try {
      scene.activeCamera = camera;
      // Babylon watches the list anew at every set, with five functions.
      if (scene.activeCameras !== cameras) scene.activeCameras = cameras;
      FloatingOriginCurrentScene.eyeAtCamera = true;
      scene.setSceneUniformBuffer(ubo);
      if (view && projection) scene.setTransformMatrix(view, projection);
      // A readiness probe inside `run` leaves the camera restored but the light block on the probed view's sun.
      followActiveCameraSun(scene);
      engine.currentRenderPassId = renderPass;
      engine.setColorWrite(colorWrite);
      scene.resetCachedMaterial();
      if (outlines) outlines.enabled = outlinesEnabled!;
      if (viewport) engine.setViewport(viewport, width, height);
    } finally {
      unpin();
      drawing.delete(scene);
    }
  }
}

export function sceneRenderTargetCaptures(scene: Scene): RenderTargetCaptures {
  let controller = controllers.get(scene);
  if (!controller) { controller = new RenderTargetCaptures(scene); controllers.set(scene, controller); }
  return controller;
}
