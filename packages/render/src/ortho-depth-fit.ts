import { Camera } from "@babylonjs/core/Cameras/camera";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";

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
    for (const child of children) if (child instanceof TransformNode && !child.isSynchronized()) child.computeWorldMatrix(true);
  }
}

/** A node's children as Babylon holds them (Babylon 9.29 internals): `getChildren` would allocate on every visit. */
function childrenOf(node: Node): readonly Node[] | null | undefined {
  return (node as unknown as { _children?: Node[] | null })._children;
}

/** Fits `camera()`'s planes to `scene` before each of its renders (the editor's 2D overlay viewports). */
export function fitOrthographicDepthBeforeRender(scene: Scene, camera: () => Camera | null): () => void {
  const fit = new OrthographicDepthFit(scene);
  const observer = scene.onBeforeRenderObservable.add(() => {
    const active = camera();
    if (!active) return;
    fit.update();
    fit.apply(active);
  });
  return () => {
    scene.onBeforeRenderObservable.remove(observer);
    fit.dispose();
  };
}
