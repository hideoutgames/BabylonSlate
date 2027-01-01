/**
 * Planar mirror passes shared by built-in water (Reflections = Planar) and Mirror components.
 *
 * A rigid camera at the view's eye reflected across a plane renders the scene into a leased target, with an oblique
 * near plane on the mirror plane (Lengyel), so nothing behind the mirror reflects and no material compiles a
 * clip-plane variant. The view x axis is flipped so the mirror view stays rigid: triangle winding and back-face
 * culling are unchanged, and the image is mirrored horizontally (a shader projects through the mirror camera's
 * view × projection, so it never needs to know). The pass is drawn capture-style (`drawBorrowedTarget`), never
 * through `scene.customRenderTargets`, which the Forward FrameGraph does not support.
 *
 * Readiness: the mirror camera and target never join the scene's cameras or textures (their construction blocks
 * entity collection), so allocating, resizing and releasing never changes scene membership.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { Color4 } from "@babylonjs/core/Maths/math.color";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import type { Scene } from "@babylonjs/core/scene";
import { FloatingOriginCurrentScene } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";
import { drawBorrowedTarget } from "./framegraph-borrowed-draw";
import {
  beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease, type ManagedRenderResource,
} from "./managed-render-resources";
import { notePassListed } from "./pass-list-signal";
import { markReflectionCamera } from "./reflection-camera";
import { ReflectionSunShadows } from "./reflection-sun-shadows";
import { isRenderTargetCaptureCandidate, renderTargetCaptureDrawing } from "./render-target-capture-state";
import { discardDepthAfterDraws } from "./render-target-depth";
import { renderTargetAllocationBytes } from "./render-target-resource-cost";
import { admittedSceneMeshes } from "./scene-stream-admission";
import { releaseTargetSceneColor, shareTargetSceneColor, type TargetPicture } from "./target-scene-color";
import { isInPlanes } from "./world-bounds";

/** A world plane `n·x + d = 0` with unit normal n; the reflective side is `n·x + d > 0`. */
export interface MirrorPlane {
  nx: number;
  ny: number;
  nz: number;
  d: number;
}

/** Target sizes snap up to this many pixels, so small resizes do not reallocate. */
const SIZE_STEP = 8;
const NO_PARTICLES: IParticleSystem[] = [];

/**
 * A rigid camera whose view matrix is written directly; its projection is frozen to an oblique matrix. A reflection
 * camera (`isReflectionCamera`): the light block draws its sun shadow only from maps of its own.
 */
export class PlanarMirrorCamera extends Camera {
  readonly mirrorView = Matrix.Identity();
  constructor(name: string, position: Vector3, scene: Scene, setActiveOnSceneIfNoneActive?: boolean) {
    super(name, position, scene, setActiveOnSceneIfNoneActive);
    markReflectionCamera(this);
  }
  override _getViewMatrix(): Matrix { return this.mirrorView; }
  override getClassName(): string { return "PlanarMirrorCamera"; }
}

/** A rectangle of a target, in its pixels from the bottom left. */
export interface TargetArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export class PlanarMirrorTarget extends RenderTargetTexture implements TargetPicture {
  /** The part a pass shades (a scissor), where anything samples it; null for all of it. */
  drawnArea: TargetArea | null = null;
  /** The cleared alpha, where the surface that reads the target shows its environment in place of it; null where it reads all of it. */
  openAlpha: 0 | 1 | null = null;

  configurePass(): void {
    this._objectRenderer.enableOutlineRendering = false;
    this._objectRenderer.disableDepthPrePass = true;
    // The clear covers the whole target, so a tile-based GPU loads none of its last contents; only the draws are cut.
    this.onClearObservable.add((engine) => {
      engine.clear(this.clearColor, true, true, true);
      const area = this.drawnArea;
      if (area) engine.enableScissor(area.x, area.y, area.width, area.height);
    });
    discardDepthAfterDraws(this._objectRenderer, this);
    shareTargetSceneColor(this, this);
  }

  /** `render(false)`; the scissor over `drawnArea` never outlives it, however the pass ends. */
  renderArea(): void {
    try {
      this.render(false);
    } finally {
      if (this.drawnArea) this.getScene()!.getEngine().disableScissor();
    }
  }

  /** Frees the colour and depth storage; the target, its object renderer and its render pass stay for reuse. */
  releaseStorage(): void {
    releaseTargetSceneColor(this);
    this._renderTarget?.dispose();
    this._renderTarget = null;
    this._texture = null;
  }
}

/**
 * A mirror camera and target kept outside scene membership. `lease` is null while the target holds no GPU storage;
 * `thin` borrows the target's texture for sampling.
 */
export interface PlanarMirrorTargetState {
  texture: PlanarMirrorTarget;
  thin: ThinTexture;
  mirror: PlanarMirrorCamera;
  /** The mirror camera's frozen oblique projection, rewritten in place. */
  projection: Matrix;
  /** The mirror camera's own sun maps (Reflection Shadows), given back with the target's storage. */
  sunShadows: ReflectionSunShadows;
  lease: ManagedRenderLease | null;
  width: number;
  height: number;
  type: number;
}

function planarMirrorTargetBytes(width: number, height: number, type: number): number {
  return renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_RGBA, type }) +
    // Conservative depth bound; actual WebGL renderbuffers commit their real size.
    renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_DEPTH32FLOAT_STENCIL8, renderbuffer: true });
}

/** A target dimension: `scale` of the view's, snapped up to SIZE_STEP pixels. */
export function planarMirrorTargetSize(view: number, scale: number, maxSize: number): number {
  return Math.min(maxSize, Math.max(SIZE_STEP, Math.ceil(view * scale / SIZE_STEP) * SIZE_STEP));
}

/**
 * Creates a mirror camera and a target holding storage of this size and type, outside scene membership; null when
 * the managed ledger refuses the storage. `viewCamera` chooses levels of detail for the pass.
 */
export function createPlanarMirrorTarget(
  scene: Scene, name: string, viewCamera: Camera, width: number, height: number, type: number,
  resources: (texture: RenderTargetTexture) => ManagedRenderResource[],
  clearColor: Color4,
): PlanarMirrorTargetState | null {
  const engine = scene.getEngine();
  const lease = beginManagedRenderAllocation(engine, planarMirrorTargetBytes(width, height, type));
  if (!lease) return null;
  let mirror: PlanarMirrorCamera | undefined;
  let texture: PlanarMirrorTarget | undefined;
  try {
    // Neither joins scene.cameras or scene.textures: membership changes would re-probe strict readiness.
    const blocked = scene._blockEntityCollection;
    scene._blockEntityCollection = true;
    try {
      mirror = new PlanarMirrorCamera(name, Vector3.Zero(), scene, false);
      texture = new PlanarMirrorTarget(name, { width, height }, scene, {
        generateMipMaps: false, doNotChangeAspectRatio: true, type, format: Constants.TEXTUREFORMAT_RGBA,
        samplingMode: Texture.BILINEAR_SAMPLINGMODE, generateDepthBuffer: true,
        generateStencilBuffer: false,
      });
    } finally {
      scene._blockEntityCollection = blocked;
    }
    mirror.doNotSerialize = true;
    const projection = Matrix.Identity();
    mirror.freezeProjectionMatrix(projection);
    texture.configurePass();
    texture.activeCamera = mirror;
    // Level of detail follows the view (and reuses its per-frame choice), never a mirror camera.
    texture.cameraForLOD = viewCamera;
    texture.ignoreCameraViewport = true;
    texture.useCameraPostProcesses = false;
    texture.renderParticles = false;
    texture.renderSprites = false;
    texture.particleSystemList = NO_PARTICLES;
    texture.noPrePassRenderer = true;
    texture.clearColor = clearColor;
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    texture.renderList = [];
    lease.commit(resources(texture));
    const thin = new ThinTexture(texture.getInternalTexture());
    thin.wrapU = thin.wrapV = Texture.CLAMP_ADDRESSMODE;
    return { texture, thin, mirror, projection, sunShadows: new ReflectionSunShadows(scene, mirror, projection), lease, width, height, type };
  } catch (error) {
    texture?.dispose();
    mirror?.dispose();
    lease.release();
    throw error;
  }
}

/**
 * Gives `target` storage of this size (allocating or resizing it in place); false when the ledger refuses it, which
 * leaves the target without storage.
 */
export function resizePlanarMirrorTarget(
  scene: Scene, target: PlanarMirrorTargetState, width: number, height: number,
  resources: (texture: RenderTargetTexture) => ManagedRenderResource[],
): boolean {
  if (target.lease && target.width === width && target.height === height) return true;
  const engine = scene.getEngine();
  // Reserve the new storage while any current storage stays charged.
  const lease = beginManagedRenderAllocation(engine, planarMirrorTargetBytes(width, height, target.type));
  if (!lease) { releasePlanarMirrorStorage(scene, target); return false; }
  try {
    target.texture.resize({ width, height });
    lease.commit(resources(target.texture));
  } catch (error) {
    lease.release();
    releasePlanarMirrorStorage(scene, target);
    throw error;
  }
  if (target.lease) void releaseManagedRenderLeaseAfterDisposal(engine, target.lease);
  target.lease = lease;
  target.width = width;
  target.height = height;
  target.thin._texture = target.texture.getInternalTexture();
  return true;
}

/**
 * Frees the target's GPU storage and charge, and gives its mirror camera's sun maps back; the mirror camera and target
 * stay, outside scene membership.
 */
export function releasePlanarMirrorStorage(scene: Scene, target: PlanarMirrorTargetState): void {
  target.sunShadows.release();
  const lease = target.lease;
  if (!lease) return;
  target.lease = null;
  // The wrapper borrows the target's texture.
  target.thin._texture = null;
  target.texture.releaseStorage();
  void releaseManagedRenderLeaseAfterDisposal(scene.getEngine(), lease);
}

export function disposePlanarMirrorTarget(scene: Scene, target: PlanarMirrorTargetState): void {
  releasePlanarMirrorStorage(scene, target);
  target.texture.dispose();
  target.mirror.dispose();
}

/** The view camera's projection for `aspect`, as Babylon's Camera.getProjectionMatrix builds it. */
export function buildViewProjectionMatrix(scene: Scene, camera: Camera, aspect: number, out: Matrix): void {
  const engine = scene.getEngine();
  const reverse = engine.useReverseDepthBuffer;
  const minZ = camera.minZ <= 0 ? 0.1 : camera.minZ;
  const maxZ = camera.ignoreCameraMaxZ ? 0 : camera.maxZ;
  const vertical = camera.fovMode === Camera.FOVMODE_VERTICAL_FIXED;
  if (scene.useRightHandedSystem)
    Matrix.PerspectiveFovRHToRef(camera.fov, aspect, reverse ? maxZ : minZ, reverse ? minZ : maxZ, out, vertical, false, camera.projectionPlaneTilt, reverse);
  else
    Matrix.PerspectiveFovLHToRef(camera.fov, aspect, reverse ? maxZ : minZ, reverse ? minZ : maxZ, out, vertical, false, camera.projectionPlaneTilt, reverse);
}

/** One entry of the oblique projection's depth column: `plane` is a·C for the row, `w` the projection's w entry. */
function obliqueDepth(w: number, plane: number, reverse: boolean): number {
  // The near plane is at z = −w; reverse depth has its near plane at z = w.
  return reverse ? w - plane : plane - w;
}

/** Scratch of `obliqueNearPlane`, one per caller that keeps matrices of its own. */
export interface ObliqueScratch {
  readonly inverse: Matrix;
  readonly values: Float64Array;
}

/**
 * Writes `projection` into `out` with its depth column replaced (Lengyel), so its near plane is the view-space plane
 * (cx, cy, cz, cw), positive on the side drawn, and the far frustum corner toward that plane stays on the far plane.
 * False when the plane cannot clip this frustum, or for a degenerate projection. x, y and w stay the projection's.
 */
export function obliqueNearPlane(
  projection: Matrix, cx: number, cy: number, cz: number, cw: number, reverse: boolean, scratch: ObliqueScratch, out: Matrix,
): boolean {
  const { inverse, values } = scratch;
  const p = projection.m;
  projection.invertToRef(inverse);
  const inv = inverse.m;
  // The far frustum corner toward the plane (clip x, y signs of the plane), at far depth.
  const sx = cx < 0 ? -1 : 1, sy = cy < 0 ? -1 : 1, sz = reverse ? -1 : 1;
  const qx = sx * inv[0]! + sy * inv[4]! + sz * inv[8]! + inv[12]!;
  const qy = sx * inv[1]! + sy * inv[5]! + sz * inv[9]! + inv[13]!;
  const qz = sx * inv[2]! + sy * inv[6]! + sz * inv[10]! + inv[14]!;
  const qw = sx * inv[3]! + sy * inv[7]! + sz * inv[11]! + inv[15]!;
  const qC = qx * cx + qy * cy + qz * cz + qw * cw;
  const qW = qx * p[3]! + qy * p[7]! + qz * p[11]! + qw * p[15]!;
  if (!(qC > 1e-12)) return false;
  // Replace the depth column so the near plane is the plane and that corner stays on the far plane.
  const a = 2 * qW / qC;
  if (!Number.isFinite(a) || a <= 0) return false;
  for (let i = 0; i < 16; i++) values[i] = p[i]!;
  values[2] = obliqueDepth(p[3]!, a * cx, reverse);
  values[6] = obliqueDepth(p[7]!, a * cy, reverse);
  values[10] = obliqueDepth(p[11]!, a * cz, reverse);
  values[14] = obliqueDepth(p[15]!, a * cw, reverse);
  Matrix.FromArrayToRef(values, 0, out);
  return true;
}

/**
 * Mirror camera math with its own scratch. `mirror` writes a rigid camera at the eye reflected across a plane and
 * an oblique projection whose near plane is that plane; `rotation` and `eye` keep the last mirror's basis for
 * origin-relative matrices.
 */
export class PlanarMirrorMath implements ObliqueScratch {
  /** Mirror view rotation, row-major: rows are world axes, columns the mirror camera's view axes. */
  readonly rotation = new Float64Array(9);
  /** The reflected eye. */
  readonly eye = new Float64Array(3);
  readonly values = new Float64Array(16);
  readonly inverse = new Matrix();

  /**
   * Writes `outView` (the view `view` from `eyePosition` reflected across `plane`, view x flipped so the basis stays
   * rigid) and `outProjection` (`projection` with its depth column replaced so the near plane is the mirror plane and
   * the far frustum corner toward the plane stays on the far plane). False when the plane cannot clip this frustum
   * (the eye on or behind the plane, or a degenerate projection).
   */
  mirror(
    view: Matrix, eyePosition: Vector3, plane: MirrorPlane, projection: Matrix, reverse: boolean,
    outView: Matrix, outProjection: Matrix,
  ): boolean {
    const v = view.m, n0 = plane.nx, n1 = plane.ny, n2 = plane.nz;
    const q = this.rotation, eye = this.eye, values = this.values;
    const distance = n0 * eyePosition.x + n1 * eyePosition.y + n2 * eyePosition.z + plane.d;
    if (!(distance > 1e-6)) return false;
    // Mirror view = reflect(world) · view · flipX, with reflect = I − 2nnᵀ.
    for (let j = 0; j < 3; j++) {
      const along = n0 * v[j]! + n1 * v[4 + j]! + n2 * v[8 + j]!;
      const sign = j === 0 ? -1 : 1;
      q[j] = sign * (v[j]! - 2 * n0 * along);
      q[3 + j] = sign * (v[4 + j]! - 2 * n1 * along);
      q[6 + j] = sign * (v[8 + j]! - 2 * n2 * along);
    }
    eye[0] = eyePosition.x - 2 * distance * n0;
    eye[1] = eyePosition.y - 2 * distance * n1;
    eye[2] = eyePosition.z - 2 * distance * n2;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) values[i * 4 + j] = q[i * 3 + j]!;
      values[i * 4 + 3] = 0;
    }
    for (let j = 0; j < 3; j++) values[12 + j] = -(eye[0] * q[j]! + eye[1] * q[3 + j]! + eye[2] * q[6 + j]!);
    values[15] = 1;
    Matrix.FromArrayToRef(values, 0, outView);
    // The plane in mirror view space, positive on the reflective side: (n in view axes, n·eye′ + d = −distance).
    const cx = n0 * q[0]! + n1 * q[3]! + n2 * q[6]!;
    const cy = n0 * q[1]! + n1 * q[4]! + n2 * q[7]!;
    const cz = n0 * q[2]! + n1 * q[5]! + n2 * q[8]!;
    const cw = -distance;
    return obliqueNearPlane(projection, cx, cy, cz, cw, reverse, this, outProjection);
  }

  /**
   * The last mirror's view × `projection` taking positions relative to `origin` (a shader's floating origin, or the
   * world origin): a fragment at relative position r on the mirror projects to clip c, and the texel holding what it
   * reflects is at uv = 0.5 + 0.5·c.xy/c.w.
   */
  relativeViewProjection(origin: Vector3, projection: Matrix, scratch: Matrix, out: Matrix): void {
    const q = this.rotation, eye = this.eye, values = this.values;
    const dx = origin.x - eye[0]!, dy = origin.y - eye[1]!, dz = origin.z - eye[2]!;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) values[i * 4 + j] = q[i * 3 + j]!;
      values[i * 4 + 3] = 0;
    }
    for (let j = 0; j < 3; j++) values[12 + j] = dx * q[j]! + dy * q[3 + j]! + dz * q[6 + j]!;
    values[15] = 1;
    Matrix.FromArrayToRef(values, 0, scratch);
    scratch.multiplyToRef(projection, out);
  }
}

/** Replaces `planes`' near plane (index 0, as Frustum.GetPlanesToRef orders them) with the mirror plane. */
export function clipFrustumAtMirror(viewProjection: Matrix, plane: MirrorPlane, planes: Plane[]): void {
  Frustum.GetPlanesToRef(viewProjection, planes);
  const near = planes[0]!;
  near.normal.set(plane.nx, plane.ny, plane.nz);
  near.d = plane.d;
}

/** Scenes whose mirror passes cull with the whole mirrored frustum (`setPlanarFootprintCulling`). */
const uncroppedScenes = new WeakSet<Scene>();

/** Test and proof hook: whether mirror passes crop their culling frustum to the surface's footprint (on by default). */
export function setPlanarFootprintCulling(scene: Scene, enabled: boolean): void {
  if (enabled) uncroppedScenes.delete(scene);
  else uncroppedScenes.add(scene);
}

export function planarFootprintCulling(scene: Scene): boolean {
  return !uncroppedScenes.has(scene);
}

const cropScratch = new Matrix();
/** Clip-space w below which a footprint point counts as behind the mirror camera. */
const MIN_W = 1e-6;

/**
 * Writes into `out` the culling view-projection `viewProjection` cropped to the screen bounds of a convex planar
 * footprint (`corners`, in order around it, world positions as `viewProjection` takes them) widened by `marginX` and
 * `marginY` (NDC units on each side). A mirror pass samples its target only where the footprint covers the view, so a
 * mesh outside the crop can never show in the reflection. The footprint is clipped against the mirror camera's eye
 * plane first, so a footprint reaching behind the eye still bounds what is in front. False, leaving `out` unwritten,
 * when the widened bounds cover the whole view or the footprint has no point in front of the eye.
 */
export function cropToFootprint(
  viewProjection: Matrix, corners: readonly Vector3[], marginX: number, marginY: number, out: Matrix,
  rect?: Float64Array,
): boolean {
  const m = viewProjection.m;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const include = (x: number, y: number, w: number) => {
    const nx = x / w, ny = y / w;
    if (nx < minX) minX = nx;
    if (nx > maxX) maxX = nx;
    if (ny < minY) minY = ny;
    if (ny > maxY) maxY = ny;
  };
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]!, b = corners[(i + 1) % corners.length]!;
    const ax = a.x * m[0]! + a.y * m[4]! + a.z * m[8]! + m[12]!;
    const ay = a.x * m[1]! + a.y * m[5]! + a.z * m[9]! + m[13]!;
    const aw = a.x * m[3]! + a.y * m[7]! + a.z * m[11]! + m[15]!;
    const bx = b.x * m[0]! + b.y * m[4]! + b.z * m[8]! + m[12]!;
    const by = b.x * m[1]! + b.y * m[5]! + b.z * m[9]! + m[13]!;
    const bw = b.x * m[3]! + b.y * m[7]! + b.z * m[11]! + m[15]!;
    if (aw > MIN_W) include(ax, ay, aw);
    // The edge crosses the eye plane: its point there bounds the part in front.
    if ((aw > MIN_W) !== (bw > MIN_W)) {
      const t = (MIN_W - aw) / (bw - aw);
      include(ax + (bx - ax) * t, ay + (by - ay) * t, MIN_W);
    }
  }
  if (!(minX <= maxX && minY <= maxY)) return false;
  minX = Math.max(-1, minX - marginX); maxX = Math.min(1, maxX + marginX);
  minY = Math.max(-1, minY - marginY); maxY = Math.min(1, maxY + marginY);
  if (minX <= -1 && maxX >= 1 && minY <= -1 && maxY >= 1) return false;
  if (!(maxX > minX && maxY > minY)) return false;
  if (rect) { rect[0] = minX; rect[1] = minY; rect[2] = maxX; rect[3] = maxY; }
  // Clip-space crop, row vectors: x′ = (x − cx·w)·sx, y′ = (y − cy·w)·sy.
  const sx = 2 / (maxX - minX), sy = 2 / (maxY - minY);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  Matrix.FromValuesToRef(sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, -cx * sx, -cy * sy, 0, 1, cropScratch);
  viewProjection.multiplyToRef(cropScratch, out);
  return true;
}

/**
 * The pixels of a `width` × `height` target that `rect` (NDC min x, min y, max x, max y) touches, written into `out`:
 * what a pass whose culling was cropped to that rectangle (`cropToFootprint`) needs to shade.
 */
export function footprintArea(rect: Float64Array, width: number, height: number, out: TargetArea): TargetArea {
  out.x = Math.max(0, Math.floor((rect[0]! + 1) / 2 * width));
  out.y = Math.max(0, Math.floor((rect[1]! + 1) / 2 * height));
  out.width = Math.min(width, Math.ceil((rect[2]! + 1) / 2 * width)) - out.x;
  out.height = Math.min(height, Math.ceil((rect[3]! + 1) / 2 * height)) - out.y;
  return out;
}

/**
 * Writes into `rect` (min x, min y, max x, max y) the NDC bounds, through `viewProjection`, of the part of the convex
 * hull of `points` in front of the eye (clip w above MIN_W): every segment between two points that crosses the eye plane
 * adds its crossing. Empty (min above max) when no point is in front.
 */
export function projectHullInFront(viewProjection: Matrix, points: readonly Vector3[], rect: Float64Array): void {
  const m = viewProjection.m;
  rect[0] = rect[1] = Infinity;
  rect[2] = rect[3] = -Infinity;
  const include = (x: number, y: number, w: number) => {
    const nx = x / w, ny = y / w;
    if (nx < rect[0]!) rect[0] = nx;
    if (ny < rect[1]!) rect[1] = ny;
    if (nx > rect[2]!) rect[2] = nx;
    if (ny > rect[3]!) rect[3] = ny;
  };
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const ax = a.x * m[0]! + a.y * m[4]! + a.z * m[8]! + m[12]!;
    const ay = a.x * m[1]! + a.y * m[5]! + a.z * m[9]! + m[13]!;
    const aw = a.x * m[3]! + a.y * m[7]! + a.z * m[11]! + m[15]!;
    if (aw > MIN_W) include(ax, ay, aw);
    for (let j = i + 1; j < points.length; j++) {
      const b = points[j]!;
      const bw = b.x * m[3]! + b.y * m[7]! + b.z * m[11]! + m[15]!;
      if ((aw > MIN_W) === (bw > MIN_W)) continue;
      const bx = b.x * m[0]! + b.y * m[4]! + b.z * m[8]! + m[12]!;
      const by = b.x * m[1]! + b.y * m[5]! + b.z * m[9]! + m[13]!;
      const t = (MIN_W - aw) / (bw - aw);
      include(ax + (bx - ax) * t, ay + (by - ay) * t, MIN_W);
    }
  }
}

/**
 * Whether a pass that draws an explicit list through `planes` draws `mesh` (Babylon's ObjectRenderer culls no such
 * list): a mesh that follows the camera or is marked always drawn passes whatever the view, any other by its bounds,
 * its transform compared once under the current render id.
 */
export function drawsInsidePlanes(mesh: AbstractMesh, planes: Plane[]): boolean {
  if (mesh.infiniteDistance || mesh.alwaysSelectAsActiveMesh) return true;
  mesh.computeWorldMatrix();
  return isInPlanes(mesh, planes);
}

/**
 * The part of a mirror pass's cull no view or plane changes, into `out` in the Scene's order: enabled, visible meshes in
 * the view's layers with geometry and an opaque material, never helpers, lines, blended meshes or what `excluded` names.
 * The passes of one Scene render share it while nothing has drawn since (`SceneMirrors`).
 */
export function collectPlanarMirrorCandidates(
  scene: Scene, out: AbstractMesh[], layerMask: number, excluded: (mesh: AbstractMesh) => boolean,
): void {
  const meshes = admittedSceneMeshes(scene) ?? scene.meshes;
  let count = 0;
  for (let i = 0; i < meshes.length; i++) {
    const mesh = meshes[i]!;
    if (mesh.isDisposed() || !mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0 || mesh.getTotalVertices() === 0 ||
      !(mesh.layerMask & layerMask) || excluded(mesh) || !isRenderTargetCaptureCandidate(mesh)) continue;
    const material = mesh.material;
    if (material) {
      let opaque = false;
      if (material instanceof MultiMaterial) {
        // Like captures: a multi-material mesh reflects when any slot is opaque.
        const slots = material.subMaterials;
        for (let s = 0; s < slots.length && !opaque; s++) opaque = slots[s] ? !slots[s]!.needAlphaBlendingForMesh(mesh) : false;
      } else opaque = !material.needAlphaBlendingForMesh(mesh);
      if (!opaque) continue;
    }
    out[count++] = mesh;
  }
  out.length = count;
}

/**
 * Keeps, in order, the `candidates` (`collectPlanarMirrorCandidates`) a pass through `planes` draws, into `list`, and
 * tells the Scene's captures what the pass lists unless `note` is false.
 */
export function cullPlanarMirrorCandidates(
  scene: Scene, candidates: readonly AbstractMesh[], list: AbstractMesh[], planes: Plane[], note = true,
): void {
  let count = 0;
  for (let i = 0; i < candidates.length; i++) {
    const mesh = candidates[i]!;
    if (drawsInsidePlanes(mesh, planes)) list[count++] = mesh;
  }
  list.length = count;
  // A capture whose image one of these shows keeps drawing while a reflection shows it.
  if (note) notePassListed(scene, list);
}

const collected: AbstractMesh[] = [];

/**
 * Pre-culled opaque list for a mirror pass (ObjectRenderer does not cull an explicit list): the candidates
 * (`collectPlanarMirrorCandidates`) inside `planes` (the skybox and always-active meshes follow the camera and always
 * pass).
 */
export function collectPlanarMirrorMeshes(
  scene: Scene, list: AbstractMesh[], layerMask: number, planes: Plane[], excluded: (mesh: AbstractMesh) => boolean,
  note = true,
): void {
  collectPlanarMirrorCandidates(scene, collected, layerMask, excluded);
  try {
    cullPlanarMirrorCandidates(scene, collected, list, planes, note);
  } finally {
    collected.length = 0;
  }
}

const floatingOriginScenes = new WeakMap<Scene, () => Scene | undefined>();
/**
 * The view's matrices as a pass found them, one pair per nesting depth. The Scene holds the view camera's own matrix
 * objects, which Babylon can recompute in place while the pass's target is bound (a forced projection takes that
 * target's aspect ratio), so the restore reads copies, never those objects.
 */
const foundMatrices: Array<[Matrix, Matrix]> = [];
let passDepth = 0;

/**
 * Draws `pass` into `texture` capture-style and restores the view's camera, matrices, UBO, render pass, colour
 * writes, outlines and viewport. The mirror camera never stales the view's graph: the scene carries the Render
 * Target Capture readiness exemption while it draws. It is the scene's active camera for the pass, made so through
 * `activeCamera` (Babylon's object renderer swaps it without notice), so the light block writes the sun shadow it draws
 * with: its own cascades, or none (`sunShadowMap`).
 */
export function drawPlanarMirrorPass(
  scene: Scene, texture: RenderTargetTexture, pass: () => void,
  policy: { restoreAlpha: boolean; wrapDrawFailure: boolean; message: string },
): void {
  const engine = scene.getEngine();
  const camera = scene.activeCamera;
  const ubo = scene.getSceneUniformBuffer();
  const foundView = scene.getViewMatrix() ?? camera?.getViewMatrix();
  const foundProjection = scene.getProjectionMatrix() ?? camera?.getProjectionMatrix();
  const found = foundMatrices[passDepth] ??= [new Matrix(), new Matrix()];
  const [view, projection] = foundView && foundProjection
    ? [found[0].copyFrom(foundView), found[1].copyFrom(foundProjection)] : [null, null];
  const renderPass = engine.currentRenderPassId;
  const colorWrite = engine.getColorWrite();
  const viewport = engine.currentViewport ?? camera?.viewport;
  const width = engine.getRenderWidth();
  const height = engine.getRenderHeight();
  const outlines = scene.getOutlineRenderer?.();
  const outlinesEnabled = outlines?.enabled;
  const previousScene = FloatingOriginCurrentScene.getScene;
  const previousEyeAtCamera = FloatingOriginCurrentScene.eyeAtCamera;
  let floatingOriginScene = floatingOriginScenes.get(scene);
  if (!floatingOriginScene) {
    floatingOriginScene = () => scene.floatingOriginMode ? scene : undefined;
    floatingOriginScenes.set(scene, floatingOriginScene);
  }
  FloatingOriginCurrentScene.getScene = floatingOriginScene;
  FloatingOriginCurrentScene.eyeAtCamera = true;
  renderTargetCaptureDrawing.add(scene);
  passDepth++;
  try {
    if (texture.activeCamera) scene.activeCamera = texture.activeCamera;
    drawBorrowedTarget(scene, texture, pass, policy);
  } finally {
    try {
      scene.activeCamera = camera;
      scene.setSceneUniformBuffer(ubo);
      if (view && projection) scene.setTransformMatrix(view, projection);
      engine.currentRenderPassId = renderPass;
      engine.setColorWrite(colorWrite);
      scene.resetCachedMaterial();
      if (outlines) outlines.enabled = outlinesEnabled!;
      if (viewport) engine.setViewport(viewport, width, height);
    } finally {
      passDepth--;
      FloatingOriginCurrentScene.getScene = previousScene;
      FloatingOriginCurrentScene.eyeAtCamera = previousEyeAtCamera;
      renderTargetCaptureDrawing.delete(scene);
    }
  }
}

/** Opaque pass state for a mirror pass: runs inside drawBorrowedTarget, which restores it. */
export function beginPlanarMirrorPassState(engine: AbstractEngine): void {
  engine.setAlphaMode(Constants.ALPHA_DISABLE);
  engine.setDepthBuffer(true);
  engine.setDepthWrite(true);
  engine.setColorWrite(true);
}
