import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import { RenderingGroup } from "@babylonjs/core/Rendering/renderingGroup";
import type { Scene } from "@babylonjs/core/scene";
import type { Nullable } from "@babylonjs/core/types";

/**
 * Draw batching's hook into a Scene's sorted passes, a leaf the passes read without importing the batcher
 * (`overlay-draw-batcher.ts`, which Scene Layers turn on with `setSceneDrawBatching`).
 */
export interface SceneDrawBatcher {
  /**
   * Draws `count` submeshes of one pass in `sorted`'s order, as `drawOne` draws each, merging draws whose output cannot
   * differ from drawing them one by one.
   */
  draw(sorted: readonly SubMesh[], count: number, transparent: boolean, drawOne: (subMesh: SubMesh) => void): void;
  /**
   * The meshes the last Engine frame that drew any pass drew with: each batch's mesh and each draw made on its own (a
   * mesh once per draw). Read before this frame's first pass, it is the previous frame's.
   */
  outputs(): readonly AbstractMesh[];
  dispose(): void;
}

const batchers = new WeakMap<Scene, SceneDrawBatcher>();

/** The batcher drawing `scene`'s sorted passes, if it batches. */
export function sceneDrawBatcher(scene: Scene): SceneDrawBatcher | undefined {
  return batchers.get(scene);
}

/** Sets or clears the batcher of `scene`'s sorted passes; the previous one is disposed. */
export function setSceneDrawBatcher(scene: Scene, batcher: SceneDrawBatcher | null): void {
  const previous = batchers.get(scene);
  if (previous === batcher) return;
  previous?.dispose();
  if (batcher) {
    installSortedRender();
    batchers.set(scene, batcher);
  } else {
    batchers.delete(scene);
  }
}

/**
 * Sorted lists put in place already in draw order (a Scene Layer's retained draw list, `layer-draw-list.ts`): their pass
 * draws them as they are, without sorting again.
 */
const presorted = new WeakSet<object>();

/** Marks or unmarks `list` (a rendering group's `SmartArray`) as already in draw order. */
export function setPresortedPass(list: object, sorted: boolean): void {
  if (sorted) presorted.add(list);
  else presorted.delete(list);
}

/** Whether `list` was put in place already in draw order (`setPresortedPass`). */
export function isPresortedPass(list: object): boolean {
  return presorted.has(list);
}

/** Hears each sorted list a batching Scene's passes hand its batcher, by the rendering group array it came from. */
export type SortedPassObserver = (list: object, sorted: readonly SubMesh[], count: number) => void;
const sortedObservers = new WeakMap<Scene, SortedPassObserver>();

/** Sets or clears what hears `scene`'s sorted lists (`noteSortedPass`). */
export function observeSortedPasses(scene: Scene, observer: SortedPassObserver | null): void {
  if (observer) sortedObservers.set(scene, observer);
  else sortedObservers.delete(scene);
}

/** Lists noted whole before some of their draws moved (`noteWholePass`): what is left of one is not noted again. */
const notedWhole = new WeakSet<object>();

/** A batching Scene's pass is about to hand `count` entries of `sorted`, from the group array `list`, to its batcher. */
export function noteSortedPass(scene: Scene, list: object, sorted: readonly SubMesh[], count: number): void {
  if (!notedWhole.has(list)) sortedObservers.get(scene)?.(list, sorted, count);
}

/** Notes `list` with every draw it was given, in order, before some of them move elsewhere (`covered-draws.ts`). */
export function noteWholePass(scene: Scene, list: object, sorted: readonly SubMesh[], count: number): void {
  notedWhole.add(list);
  sortedObservers.get(scene)?.(list, sorted, count);
}

/** A new frame filled `list`: it is noted as it draws again. */
export function forgetWholePass(list: object): void {
  notedWhole.delete(list);
}

/** What an opaque or alpha-tested pass draws last, while it is `armed`: what it takes out of the list does not draw before. */
export interface PassEnding {
  armed: boolean;
  take(list: SmartArray<SubMesh>): void;
  draw(): void;
}
const endings = new WeakMap<object, PassEnding>();

/** What the next pass that draws `list` draws last, when it is armed. */
export const passEnding = (list: object): PassEnding | undefined => { const ending = endings.get(list); return ending?.armed ? ending : undefined; };

/** Ends the next pass that draws `list` (a rendering group's alpha-tested `SmartArray`, never an empty one) with `ending`. */
export function endSortedPass(list: object, ending: PassEnding): void {
  if (endings.get(list) === ending) return;
  installSortedRender();
  endings.set(list, ending);
}

type SortCompare = (a: SubMesh, b: SubMesh) => number;
/** Babylon 9.40's `RenderingGroup._RenderSorted`, which every sorted opaque and alpha-tested list of a group draws through. */
type RenderSorted = (
  subMeshes: SmartArray<SubMesh>, sortCompareFn: Nullable<SortCompare>, camera: Nullable<Camera>, transparent: boolean,
  disableDepthPrePass?: boolean, group?: RenderingGroup,
) => void;
/** A queue entry its mesh released after it was queued (`SubMesh.dispose`): Babylon 9.40 never draws it. */
type QueuedSubMesh = SubMesh & { _isDisposed: boolean; _isRetired(): boolean };
type QueueGroup = { _removeReleased(subMeshes: SmartArray<SubMesh>): void };
type RenderingGroupStatics = {
  _RenderSorted: RenderSorted;
  _RemoveRetired(subMeshes: SmartArray<SubMesh>, group?: RenderingGroup): void;
};

/** Draws `subMesh` unblended, as Babylon draws an opaque or alpha-tested one. */
export const renderOpaque = (subMesh: SubMesh): void => { subMesh.render(false); };
let installed = false;

/** Whether `subMesh` was released by its mesh after it was queued (Babylon's own queue check). */
export function isRetiredQueueEntry(subMesh: SubMesh): boolean {
  const entry = subMesh as QueuedSubMesh;
  return entry._isDisposed && entry._isRetired();
}

/** Babylon's own comparers that read `_distanceToCamera` (and `_alphaIndex`), whose keys `_RenderSorted` sets first. */
function setBuiltInSortKeys(subMeshes: SmartArray<SubMesh>, sortCompareFn: Nullable<SortCompare>, camera: Nullable<Camera>): void {
  const alphaIndex = sortCompareFn === RenderingGroup.defaultTransparentSortCompare;
  if (!alphaIndex && sortCompareFn !== RenderingGroup.frontToBackSortCompare && sortCompareFn !== RenderingGroup.backToFrontSortCompare) return;
  const eye = camera ? camera.globalPosition : Vector3.ZeroReadOnly;
  for (let index = 0; index < subMeshes.length; index += 1) {
    const subMesh = subMeshes.data[index]!;
    if (alphaIndex) subMesh._alphaIndex = subMesh.getMesh().alphaIndex;
    const bounds = subMesh.getBoundingInfo() as ReturnType<SubMesh["getBoundingInfo"]> | null;
    if (bounds) {
      subMesh._distanceToCamera = Vector3.Distance(bounds.boundingSphere.centerWorld, eye);
    } else if (!isRetiredQueueEntry(subMesh)) {
      const world = subMesh.getMesh().getWorldMatrix().m;
      subMesh._distanceToCamera = Math.hypot(world[12]! - eye.x, world[13]! - eye.y, world[14]! - eye.z);
    }
  }
}

/**
 * Routes the opaque and alpha-tested lists of a batching Scene through its batcher (a list of one too, which the
 * batcher counts): the same preparation and sort as Babylon's (`_RenderSorted`: its comparers' keys, a comparer of the
 * application given live entries only, the sort in place when the list fills its array), unless the list was put in
 * place in draw order (`setPresortedPass`), then the batcher draws them. An entry its mesh released after it was queued
 * leaves the list instead of drawing, as Babylon's loop skips it. Blended lists draw through the objects pass's own
 * sorted loop (`TransparentDepthPrePass`), which asks the batcher itself; every other Scene, a blended list and a Scene
 * whose active meshes are frozen keep Babylon's loop. A list with an ending (`endSortedPass`) draws it after its rest.
 */
function installSortedRender(): void {
  if (installed) return;
  installed = true;
  const groups = RenderingGroup as unknown as RenderingGroupStatics;
  const renderSorted = groups._RenderSorted;
  const render: RenderSorted = (subMeshes, sortCompareFn, camera, transparent, disableDepthPrePass, group) => {
    const scene = !transparent && subMeshes.length > 0 ? subMeshes.data[0]!.getMesh().getScene() : undefined;
    const batcher = scene && !scene._activeMeshesFrozenButKeepClipping ? batchers.get(scene) : undefined;
    if (!batcher) {
      renderSorted(subMeshes, sortCompareFn, camera, transparent, disableDepthPrePass, group);
      return;
    }
    const isPresorted = presorted.has(subMeshes);
    if (!isPresorted) {
      setBuiltInSortKeys(subMeshes, sortCompareFn, camera);
      if (sortCompareFn && group && sortCompareFn !== RenderingGroup.PainterSortCompare && sortCompareFn !== RenderingGroup.defaultTransparentSortCompare &&
        sortCompareFn !== RenderingGroup.frontToBackSortCompare && sortCompareFn !== RenderingGroup.backToFrontSortCompare) {
        (group as unknown as QueueGroup)._removeReleased(subMeshes);
      }
    }
    for (let index = 0; index < subMeshes.length; index += 1) {
      if (!isRetiredQueueEntry(subMeshes.data[index]!)) continue;
      groups._RemoveRetired(subMeshes, group);
      break;
    }
    const count = subMeshes.length;
    if (count === 0) return;
    // A list of one needs no sort, so no copy either: the batcher reads `count` entries.
    const sorted = count === 1 || count === subMeshes.data.length ? subMeshes.data : subMeshes.data.slice(0, count);
    if (sortCompareFn && count > 1 && !isPresorted) sorted.sort(sortCompareFn);
    noteSortedPass(scene!, subMeshes, sorted, count);
    batcher.draw(sorted, count, false, renderOpaque);
  };
  groups._RenderSorted = (subMeshes, sortCompareFn, camera, transparent, disableDepthPrePass, group) => {
    const ending = endings.get(subMeshes);
    if (!ending?.armed) {
      render(subMeshes, sortCompareFn, camera, transparent, disableDepthPrePass, group);
      return;
    }
    ending.armed = false;
    ending.take(subMeshes);
    if (subMeshes.length > 0) render(subMeshes, sortCompareFn, camera, transparent, disableDepthPrePass, group);
    ending.draw();
  };
}
