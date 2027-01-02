import { Camera } from "@babylonjs/core/Cameras/camera";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { childrenOf } from "./node-children";

/**
 * World Z every fitted view covers from the start: content within ±1000 (Z-Order -1000 … 1000) never moves the planes,
 * and the depth range (2000 units over a 24-bit buffer) stays finer than a perspective view's default 1 … 10000.
 */
export const ORTHO_DEPTH_BASE_EXTENT = 1000;

/**
 * Keeps an orthographic 2D view's near and far planes around everything its Scene holds, so a visual's depth (a Scene
 * Layer actor's Z-Order is its negated Z) only orders the draw and never clips it, however large, negative or sparse.
 *
 * The covered world Z range starts at ±`ORTHO_DEPTH_BASE_EXTENT` and only grows: a mesh added, or one whose world matrix
 * or geometry the render change journal names, that reaches past it widens it by a quarter of the new span on that side,
 * so content moving outward moves the planes rarely. A reader that fell behind rescans every mesh. Steady frames drain
 * an empty journal and write two numbers. A mesh met for the first time (its geometry applied, which the journal names
 * at once, or Babylon's deferred new-mesh notice) is placed then (its world matrix computed), so it draws on its first
 * frame wherever it is. A pose change is heard before the frame that draws it: Play computes a moved actor's world
 * matrix when it writes the pose (`snapshot-apply.ts`), and a moved node's children that its move left out of date are
 * computed here (Babylon would compute them during the frame, after the planes are set), so a visual moved past the
 * covered range is never drawn clipped. A pose written without computing its matrix (`position.copyFrom` alone) is heard
 * from the frame that computes it.
 */
export class OrthographicDepthFit {
  private lo = -ORTHO_DEPTH_BASE_EXTENT;
  private hi = ORTHO_DEPTH_BASE_EXTENT;
  private scanAll = true;
  private readonly added: AbstractMesh[] = [];
  /** Meshes whose world matrix this fit computed once, so their bounds are where their pose puts them. */
  private readonly placed = new WeakSet<AbstractMesh>();
  /** A mesh this fit places by the range itself (`ignore`), which its own depth must not widen. */
  private ignored: AbstractMesh | null = null;
  private readonly reader: RenderChangeReader;
  private readonly addedObserver: Observer<AbstractMesh> | null;
  private readonly visit = (node: Node): void => this.include(node);
  private readonly scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
    this.reader = openRenderChangeReader(scene, RenderChange.Transform | RenderChange.Geometry);
    this.addedObserver = scene.onNewMeshAddedObservable.add((mesh) => { this.added.push(mesh); });
  }

  /** The covered world Z range. */
  get range(): { readonly lo: number; readonly hi: number } {
    return { lo: this.lo, hi: this.hi };
  }

  /** Leaves `mesh` out of the range: it is placed at the range's end, so counting it would widen the range each rescan. */
  ignore(mesh: AbstractMesh | null): void {
    this.ignored = mesh;
  }

  /** Reads what changed since the last call and widens the range to hold it. */
  update(): void {
    if (this.scanAll || !this.reader.drain(this.visit)) {
      this.scanAll = false;
      this.added.length = 0;
      this.reader.drain(() => {});
      this.lo = -ORTHO_DEPTH_BASE_EXTENT;
      this.hi = ORTHO_DEPTH_BASE_EXTENT;
      for (const mesh of this.scene.meshes) {
        this.placed.add(mesh);
        mesh.computeWorldMatrix(true);
        this.include(mesh);
      }
      // Its own matrix computations are not changes to read again.
      this.reader.drain(() => {});
      return;
    }
    if (this.added.length === 0) return;
    for (const mesh of this.added) if (!mesh.isDisposed()) this.include(mesh);
    this.added.length = 0;
  }

  /**
   * Sets `camera`'s near and far planes (`minZ`, `maxZ`) to hold the range along its view axis, with 1% of the span
   * (at least 1 unit) to spare for a shake's tilt. The near plane may lie behind the eye: an orthographic projection
   * needs none in front. A perspective camera is left alone.
   */
  apply(camera: Camera): void {
    if (camera.mode !== Camera.ORTHOGRAPHIC_CAMERA) return;
    const m = camera.getViewMatrix().m;
    const a = m[10]!, b = m[14]!;
    const first = a * this.lo + b, second = a * this.hi + b;
    const margin = Math.max(1, Math.abs(second - first) * 0.01);
    const near = Math.min(first, second) - margin, far = Math.max(first, second) + margin;
    if (camera.minZ !== near) camera.minZ = near;
    if (camera.maxZ !== far) camera.maxZ = far;
  }

  dispose(): void {
    this.reader.dispose();
    if (this.addedObserver) this.scene.onNewMeshAddedObservable.remove(this.addedObserver);
    this.added.length = 0;
  }

  private include(node: Node): void {
    if (node === this.ignored) return;
    this.placeChildren(node);
    let min: number, max: number;
    if (node instanceof AbstractMesh) {
      if (!this.placed.has(node)) {
        this.placed.add(node);
        node.computeWorldMatrix(true);
      }
      const box = node.getBoundingInfo().boundingBox;
      min = box.minimumWorld.z;
      max = box.maximumWorld.z;
    } else if (node instanceof TransformNode) {
      min = max = node.getAbsolutePosition().z;
    } else return;
    if (!Number.isFinite(min) || !Number.isFinite(max)) return;
    if (min >= this.lo && max <= this.hi) return;
    const lo = Math.min(this.lo, min), hi = Math.max(this.hi, max), pad = (hi - lo) / 4;
    if (min < this.lo) this.lo = lo - pad;
    if (max > this.hi) this.hi = hi + pad;
  }

  /**
   * Computes now the children a moved node left out of date, which the frame would compute only after the planes are
   * set. Each computation notes the child, so the drain that called this visits it, and its children, next.
   */
  private placeChildren(node: Node): void {
    const children = childrenOf(node);
    if (!children) return;
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]!;
      if (child instanceof TransformNode && !child.isSynchronized()) child.computeWorldMatrix(true);
    }
  }
}

/** Cameras that are 2D views whatever their Scene is: the editor viewport's camera and Play's Layer Camera. */
const twoDViewCameras = new WeakSet<Camera>();
/** Scenes whose document is a 2D Scene (`viewportMode`), where every orthographic camera is a 2D view. */
const twoDScenes = new WeakSet<Scene>();
/** The near and far planes a camera draws with whenever its depth is not fitted (`setUnfittedCameraPlanes`). */
const unfittedPlanes = new WeakMap<Camera, { near: number; far: number }>();

/** Marks `camera` as a 2D view in any Scene: its planes are fitted whenever it is orthographic. */
export function markTwoDViewCamera(camera: Camera): void {
  twoDViewCameras.add(camera);
}

/**
 * Whether `camera` is a 2D view in any Scene (`markTwoDViewCamera`): Play's Layer Camera or the editor viewport's 2D
 * camera. It stands wherever its depth fits, so its distance to anything means nothing.
 */
export function isTwoDViewCamera(camera: Camera): boolean {
  return camera.mode === Camera.ORTHOGRAPHIC_CAMERA && twoDViewCameras.has(camera);
}

/** Records whether `scene`'s document is a 2D Scene (`applySceneEnvironment`), whose orthographic cameras fit depth. */
export function setSceneTwoD(scene: Scene, twoD: boolean): void {
  if (twoD) twoDScenes.add(scene);
  else twoDScenes.delete(scene);
}

/**
 * Sets the near and far planes `camera` draws with whenever its depth is not fitted (a Camera component's Near Clip and
 * Far Clip, the editor camera's 3D planes), and restores them when a fit lets it go.
 */
export function setUnfittedCameraPlanes(camera: Camera, near: number, far: number): void {
  unfittedPlanes.set(camera, { near, far });
  camera.minZ = near;
  camera.maxZ = far;
}

/**
 * The near and far planes `camera` would draw with were its depth not fitted: its own while it is not an orthographic 2D
 * view, else its Camera component's Near Clip and Far Clip (or the defaults it was given). What reads a camera's planes
 * as a view distance rather than as the depth it draws (a point or spot light's shadow depth, water haze and grids)
 * reads these, so a fitted 2D view, whose near plane may lie behind the eye, changes none of it.
 */
export function unfittedCameraPlanes(camera: Camera): { near: number; far: number } {
  if (fitsOrthographicDepth(camera)) {
    const planes = unfittedPlanes.get(camera);
    if (planes) return planes;
  }
  return { near: camera.minZ, far: camera.maxZ };
}

/** The near plane of `unfittedCameraPlanes`, for what reads it each frame. */
export function unfittedCameraNear(camera: Camera): number {
  return (fitsOrthographicDepth(camera) ? unfittedPlanes.get(camera)?.near : undefined) ?? camera.minZ;
}

/** The far plane of `unfittedCameraPlanes`, for the draws that read it each frame. */
export function unfittedCameraFar(camera: Camera): number {
  return (fitsOrthographicDepth(camera) ? unfittedPlanes.get(camera)?.far : undefined) ?? camera.maxZ;
}

/**
 * Whether `camera`'s planes are fitted to its Scene's content: an orthographic 2D view (a camera marked as one, or any
 * orthographic camera of a 2D Scene, `cameraFitsTwoDDepth`). A perspective camera and a 3D Scene's camera keep theirs.
 */
export function fitsOrthographicDepth(camera: Camera): boolean {
  return camera.mode === Camera.ORTHOGRAPHIC_CAMERA && (twoDViewCameras.has(camera) || twoDScenes.has(camera.getScene()));
}

/**
 * Fits the planes of the camera `camera()` names (the one the Scene draws through) to `scene` before each of its
 * renders while it is an orthographic 2D view (`fitsOrthographicDepth`): the editor viewport's 2D camera, Play's Layer
 * Camera and an orthographic camera actor of a 2D Scene, whatever their position and Z-Order. A camera that stops being
 * one gets its unfitted planes back (`setUnfittedCameraPlanes`). The fit, and its render change reader, exist only
 * while a 2D view draws, so a 3D view pays nothing. Register it after everything that moves the camera for the draw.
 */
export function fitOrthographicDepthBeforeRender(scene: Scene, camera: () => Camera | null): () => void {
  let fit: OrthographicDepthFit | null = null;
  let fitted: Camera | null = null;
  const release = () => {
    const planes = fitted && unfittedPlanes.get(fitted);
    if (fitted && planes && !fitted.isDisposed()) {
      fitted.minZ = planes.near;
      fitted.maxZ = planes.far;
    }
    fitted = null;
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    const active = camera();
    const target = active && fitsOrthographicDepth(active) ? active : null;
    if (fitted !== target) release();
    if (!target) {
      fit?.dispose();
      fit = null;
      return;
    }
    fitted = target;
    fit ??= new OrthographicDepthFit(scene);
    fit.update();
    fit.apply(target);
  });
  return () => {
    scene.onBeforeRenderObservable.remove(observer);
    release();
    fit?.dispose();
    fit = null;
  };
}
