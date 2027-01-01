import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { RenderingGroup } from "@babylonjs/core/Rendering/renderingGroup";
import { isPresortedPass, isRetiredQueueEntry, noteSortedPass, sceneDrawBatcher } from "./draw-batching";
import { drawCoveredInOrder } from "./covered-draws";
import { drawsInOverlayPaintOrder, overlaySortKey, quantizeOverlayDepth } from "./overlay-paint-order";
import { isMeshFrameReady } from "./scene-perf";
import { compareMeshDrawIdentity } from "./sprite-batch-handle";
import { isSorted2DVisual, planeDepth } from "./sprite-cover-order";
import { sortStable } from "./stable-sort";
import { waterDebugOff } from "./water-debug";
import { isWaterSurfaceMesh } from "./water-mesh-surface";

type SortCompare = (a: SubMesh, b: SubMesh) => number;
/** The Babylon 9.40 members `RenderingGroup._RenderSorted` reads; the sort is the group's (authored or default). */
type SortedGroup = { _transparentSortCompareFn?: SortCompare | null; disableDepthPrePass?: boolean };
type TransparentHook = (subMeshes: SmartArray<SubMesh>, group?: RenderingGroup) => void;

/** Whether one of `mesh`'s blended draws carries a depth pre-pass (`needDepthPrePass`). */
function drawsDepthPrePass(mesh: AbstractMesh): boolean {
  const parts = mesh.subMeshes;
  if (!parts) return false;
  for (let index = 0; index < parts.length; index += 1) {
    const material = parts[index]!.getMaterial();
    if (material?.needDepthPrePass && material.needAlphaBlendingForMesh(mesh)) return true;
  }
  return false;
}

/**
 * Transparent depth pre-passes drawn under their own render pass id.
 *
 * Babylon draws a `needDepthPrePass` material's pre-pass through the colour draw's per-pass draw wrapper and picks the
 * variant from the colour-write state (`DEPTHPREPASS`, a frame-bound define). Unfrozen materials therefore
 * re-prepare their effect (and rebind every uniform) for both draws of every frame. Frozen ones (Play's Intermediate
 * priority) re-prepare neither, so both draws bind whichever variant was prepared last: the full shader paid twice
 * per pixel, or the depth-only variant drawing opaque black in the colour pass after the material is marked dirty.
 *
 * `renderTransparent` replaces a rendering manager's sorted transparent rendering with the same order, frozen-list
 * clipping and state changes as Babylon's (`RenderingGroup._RenderSorted`), allocation-free, and draws each pre-pass
 * under `renderPassId`, so each variant keeps its own stable draw wrapper. Per-pass material overrides
 * (`setMaterialForRenderPass`) are not mirrored into the pre-pass; the passes that use this set none. A Scene that
 * batches its draws (`sceneDrawBatcher`, Scene Layers) hands the sorted list to its batcher, and a list a Scene Layer's
 * retained draw list put in place in draw order (`setPresortedPass`) is handed over as it is.
 */
export class TransparentDepthPrePass {
  /** Render pass id of the pre-pass draws (the colour draws keep their pass's own). */
  readonly renderPassId: number;
  private readonly scene: Scene;
  /** Per frame: the transparent submeshes in draw order, cleared after drawing. */
  private readonly sorted: (SubMesh | null)[] = [];
  private readonly room: (SubMesh | null)[] = [];
  private disposed = false;
  /** Whether the group drawing now draws pre-passes (its `disableDepthPrePass` is off). */
  private prePass = true;
  /** Whether water draws its pre-pass now (`waterdebug prepass off` measures it without). */
  private waterPrePass = true;

  constructor(scene: Scene, name: string) {
    this.scene = scene;
    this.renderPassId = scene.getEngine().createRenderPassId(`${name} depth pre-pass`);
  }

  /** A rendering manager's `customRenderTransparentSubMeshes`. */
  readonly renderTransparent: TransparentHook = (subMeshes, group) => {
    const scene = this.scene;
    if (scene.useOrderIndependentTransparency && scene.depthPeelingRenderer) {
      // As Babylon does: depth peeling draws what it can and the rest is sorted.
      const excluded = scene.depthPeelingRenderer.render(subMeshes);
      this.drawSorted(excluded, excluded.data, excluded.length, group);
      return;
    }
    const batcher = isPresortedPass(subMeshes) ? sceneDrawBatcher(scene) : undefined;
    if (batcher) {
      if (subMeshes.length === 0) return;
      this.setGroup(group);
      batcher.draw(subMeshes.data, subMeshes.length, true, this.drawOne);
      return;
    }
    this.drawSorted(subMeshes, subMeshes.data, subMeshes.length, group);
  };

  /**
   * Strict readiness of `mesh`'s pre-pass variants, probed as `isMeshFrameReady` probes its colour variants (call it
   * alongside), so the first presented frame already draws the pre-pass. True when the mesh draws none.
   */
  isReady(mesh: AbstractMesh): boolean {
    if (this.disposed || !drawsDepthPrePass(mesh)) return true;
    const engine = this.scene.getEngine();
    const pass = engine.currentRenderPassId, colorWrite = engine.getColorWrite();
    engine.currentRenderPassId = this.renderPassId;
    engine.setColorWrite(false);
    try {
      return isMeshFrameReady(mesh);
    } finally {
      engine.setColorWrite(colorWrite);
      engine.currentRenderPassId = pass;
    }
  }

  /** Releases the render pass id, which also drops every submesh's draw wrapper for it. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.getEngine().releaseRenderPassId(this.renderPassId);
  }

  /**
   * Draws one blended submesh: its depth pre-pass first when its Material has one, then its colour. An entry its mesh
   * released after it was queued (a draw's observer disposed it) is not drawn, as Babylon's loop skips it.
   *
   * Water's colour tests for exactly the depth its pre-pass left: the pre-pass discarded the water the Water Cut block
   * removes, which the colour then neither shades nor has to discard. The picture is the ordinary test's: both programs
   * place a vertex alike (`invariant gl_Position`), so the colour is nowhere nearer than its own pre-pass, except where that
   * was discarded, and there the colour discards too (it keeps the whole cut: another surface can lie at the very same depth).
   */
  readonly drawOne = (subMesh: SubMesh): void => {
    if (isRetiredQueueEntry(subMesh)) return;
    if (this.prePass && subMesh.getMaterial()?.needDepthPrePass && (this.waterPrePass || !isWaterSurfaceMesh(subMesh.getMesh()))) {
      const engine = this.scene.getEngine(), pass = engine.currentRenderPassId;
      engine.setColorWrite(false);
      engine.setAlphaMode(Constants.ALPHA_DISABLE);
      // Once disposed (its id released), pre-passes draw under the colour pass's id, as Babylon does.
      if (!this.disposed) engine.currentRenderPassId = this.renderPassId;
      let equal: boolean;
      try {
        subMesh.render(false);
        // A pre-pass whose program is not ready drew nothing: the colour then has no depth of its own to test for.
        equal = isWaterSurfaceMesh(subMesh.getMesh()) && subMesh.effect?.isReady() === true;
      } finally {
        engine.currentRenderPassId = pass;
        engine.setColorWrite(true);
      }
      if (equal) {
        const depth = engine.depthCullingState, func = depth.depthFunc;
        depth.depthFunc = Constants.EQUAL;
        try {
          subMesh.render(true);
        } finally {
          depth.depthFunc = func;
        }
        return;
      }
    }
    subMesh.render(true);
  };

  /** What the group drawing now asks of its pre-passes: before `drawOne` draws one of its submeshes. */
  setGroup(group: RenderingGroup | undefined): void {
    this.prePass = !(group as SortedGroup | undefined)?.disableDepthPrePass;
    this.waterPrePass = !waterDebugOff(this.scene, "prepass");
  }

  /** Sorts `list`'s live entries in place as `renderTransparent` draws them. */
  sort(list: SmartArray<SubMesh>, group: RenderingGroup | undefined): void {
    const camera = this.scene.activeCamera, eye = camera ? camera.globalPosition : Vector3.ZeroReadOnly;
    let live = 0;
    for (let index = 0; index < list.length; index += 1) {
      const subMesh = list.data[index]!;
      if (isRetiredQueueEntry(subMesh)) continue;
      setTransparentBlendKeys(subMesh, camera, eye);
      list.data[live++] = subMesh;
    }
    list.length = live;
    sortStable(list.data, live, blendedCompare(group), this.room);
  }

  private drawSorted(list: object, data: readonly SubMesh[], queued: number, group: RenderingGroup | undefined): void {
    if (queued === 0) return;
    const scene = this.scene;
    const camera = scene.activeCamera, eye = camera ? camera.globalPosition : Vector3.ZeroReadOnly;
    const sorted = this.sorted;
    sorted.length = queued;
    let live = 0;
    for (let index = 0; index < queued; index += 1) {
      const subMesh = data[index]!;
      // As Babylon: an entry its mesh released after it was queued is neither sorted nor drawn.
      if (isRetiredQueueEntry(subMesh)) continue;
      setTransparentBlendKeys(subMesh, camera, eye);
      sorted[live++] = subMesh;
    }
    sorted.length = live;
    if (live === 0) return;
    const count = live;
    (sorted as SubMesh[]).sort(blendedCompare(group));
    this.setGroup(group);
    try {
      const batcher = scene._activeMeshesFrozenButKeepClipping ? undefined : sceneDrawBatcher(scene);
      if (batcher) {
        noteSortedPass(scene, list, sorted as SubMesh[], count);
        batcher.draw(sorted as SubMesh[], count, true, this.drawOne);
        return;
      }
      for (let index = 0; index < count; index += 1) {
        const subMesh = sorted[index]!;
        if (scene._activeMeshesFrozenButKeepClipping && !subMesh.isInFrustum(scene._frustumPlanes)) continue;
        this.drawOne(subMesh);
      }
    } finally {
      // Hold no submesh between frames.
      for (let index = 0; index < count; index += 1) sorted[index] = null;
    }
  }
}

/**
 * Babylon's blended order. Sorted 2D visuals it ties draw in the cut-out queue's order (`compareMeshDrawIdentity`), so one
 * that turns see-through keeps its place among those of its Z-Order, Sorting Layer and Order in Layer.
 */
export function compareBlendedDraws(a: SubMesh, b: SubMesh): number {
  const order = RenderingGroup.defaultTransparentSortCompare(a, b);
  if (order !== 0) return order;
  const left = a.getMesh(), right = b.getMesh();
  return left !== right && isSorted2DVisual(left) && isSorted2DVisual(right) ? compareMeshDrawIdentity(left, right) : 0;
}

/** What `group`'s blended submeshes sort by: its own compare function, or `compareBlendedDraws`. */
export function blendedCompare(group: object | undefined): SortCompare {
  return (group as SortedGroup | undefined)?._transparentSortCompareFn ?? compareBlendedDraws;
}

const blendKeyCenter = new Vector3();

/** Where sorted 2D visuals at Z 0 sort in a view along Z: every depth stays above their own keys, below `Number.MAX_VALUE`. */
const SORTED_2D_BASE = 2 ** 36;
const SORTED_2D_DEPTH_LIMIT = 2 ** 35;

/**
 * How much farther a sorted 2D visual (`applyComponentSorting`) is in a view along Z than one at Z 0: there its Z-Order
 * comes before its sort key, as the depth test has it for opaque ones. None in a view at an angle, where one plane has
 * many depths and the sort key alone tells what lies on what.
 */
function sorted2DDepth(mesh: AbstractMesh, z: number, camera: Camera | null | undefined): number | undefined {
  const depth = isSorted2DVisual(mesh) ? planeDepth(z, camera) : undefined;
  return depth === undefined ? undefined : Math.max(-SORTED_2D_DEPTH_LIMIT, Math.min(SORTED_2D_DEPTH_LIMIT, depth));
}

/**
 * Populates a transparent submesh's sort keys (`_alphaIndex`, `_distanceToCamera`): Babylon draws the lowest index
 * first, then the farthest. Sorted 2D visuals in a view along Z put their depth in the index and their sort key in the
 * distance, which orders them by Z-Order first.
 * Perspective views sort back-to-front by radial distance from `eye`; orthographic views sort by signed view-space
 * depth along the camera's forward axis so translating 2D/HUD elements in X/Y never disturbs draw order.
 */
export function setTransparentBlendKeys(subMesh: SubMesh, camera: Camera | null | undefined, eye: Vector3): void {
  const mesh = subMesh.getMesh();
  // A Scene Layer's 2D group sorts by paint key past depth (`overlay-paint-order.ts`); every other mesh by `alphaIndex`.
  const ordered = drawsInOverlayPaintOrder(mesh);
  subMesh._alphaIndex = ordered ? overlaySortKey(mesh) : mesh.alphaIndex;
  // A partial submesh created without bounds has none until its mesh synchronizes them: its key is its mesh's position.
  const bounds = subMesh.getBoundingInfo() as ReturnType<SubMesh["getBoundingInfo"]> | null;
  const center = bounds ? bounds.boundingSphere.centerWorld : mesh.getWorldMatrix().getTranslationToRef(blendKeyCenter);
  const sorted = ordered ? undefined : sorted2DDepth(mesh, center.z, camera);
  if (sorted !== undefined) {
    subMesh._alphaIndex = SORTED_2D_BASE - sorted;
    subMesh._distanceToCamera = -mesh.alphaIndex;
    return;
  }
  if (camera && camera.mode === Camera.ORTHOGRAPHIC_CAMERA) {
    const view = camera.getViewMatrix().m;
    const sign = camera.getScene().useRightHandedSystem ? -1 : 1;
    const depth = sign * (view[2]! * center.x + view[6]! * center.y + view[10]! * center.z + view[14]!);
    subMesh._distanceToCamera = ordered ? quantizeOverlayDepth(depth) : depth;
    return;
  }
  subMesh._distanceToCamera = Vector3.Distance(center, eye);
}

/**
 * Gives an object renderer's transparent depth pre-passes their own render pass id, and draws its covered see-through
 * Sprites and Tilemaps under what covers them (`covered-draws.ts`); dispose the result with it.
 */
export function attachObjectRendererDepthPrePass(scene: Scene, renderer: ObjectRenderer): TransparentDepthPrePass {
  const prePass = new TransparentDepthPrePass(scene, renderer.name);
  renderer.customRenderTransparentSubMeshes = prePass.renderTransparent;
  drawCoveredInOrder(scene, renderer, prePass);
  return prePass;
}
