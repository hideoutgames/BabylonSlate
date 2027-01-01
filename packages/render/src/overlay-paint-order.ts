import type { Node } from "@babylonjs/core/node";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import type { Scene } from "@babylonjs/core/scene";
import type { OverlayPaintEntry } from "@haptic/core";
import { noteRenderChange } from "./render-change-journal";
import { compareAlphaTestDraws, compareOpaqueDraws } from "./sorting";

/**
 * Scene Layer 2D paint order: one mechanism for the editor's Scene Layer view and Play's layer Scenes.
 *
 * Every 2D visual of an ordered rendering group draws in the group's blended list (the unlit Material blends such a
 * mesh, `drawsInOverlayPaintOrder`, and Scene Layer Materials compile blended), so opaque, cutout and translucent
 * visuals share one sort: back to front by depth along the camera's axis (Z-Order), then by paint key, then dispatch
 * order. Nothing in the group writes depth, so the sort alone is the picture.
 *
 * A paint key is `((rank × COMPONENT_SLOTS) + component slot) × PART_SLOTS + part`: the actor's rank in the layer's
 * hierarchy order (`overlayPaintOrder` in core), 0 for the actor's own root or 1 + the component's place in its
 * component order, and the mesh's own `alphaIndex` (a UI control's or Joystick's sub-part order, 0 by default). Keys
 * are held by mesh name (the actor root's and each component visual's, which survive a rebuild), and a mesh takes the
 * key of its nearest named ancestor, so glyphs, control parts and a rebuilt visual's meshes need no writes.
 */

export const OVERLAY_PAINT_COMPONENT_SLOTS = 1024;
export const OVERLAY_PAINT_PART_SLOTS = 64;
/** Depths closer than this (world units along the camera's axis) are one Z-Order: a rolled camera's rounding moves none. */
const DEPTH_QUANTUM = 1 / 65536;

/** The paint key of an actor's root (`component` undefined) or of its component at `component` in its component order. */
export function overlayPaintKey(rank: number, component?: number): number {
  const slot = component === undefined ? 0 : Math.min(OVERLAY_PAINT_COMPONENT_SLOTS - 1, component + 1);
  return (rank * OVERLAY_PAINT_COMPONENT_SLOTS + slot) * OVERLAY_PAINT_PART_SLOTS;
}

/** Paint keys by mesh name. One instance can serve several Scenes (Play's layer Scenes share one). */
export class OverlayPaintOrder {
  private readonly keys = new Map<string, number>();
  /** Advances with every change; an ordered Scene's draw lists re-sort when it moves. */
  revision = 0;

  get(name: string): number | undefined {
    return this.keys.get(name);
  }

  get size(): number {
    return this.keys.size;
  }

  /** Sets (or, with undefined, removes) `name`'s key. */
  set(name: string, key: number | undefined): void {
    if (this.keys.get(name) === key) return;
    if (key === undefined) this.keys.delete(name);
    else this.keys.set(name, key);
    this.revision += 1;
  }

  /** Replaces every key with `keys`; nothing changes (and the revision stays) when they are the same. */
  replace(keys: ReadonlyMap<string, number>): void {
    let same = keys.size === this.keys.size;
    if (same) for (const [name, key] of keys) if (this.keys.get(name) !== key) { same = false; break; }
    if (same) return;
    this.keys.clear();
    for (const [name, key] of keys) this.keys.set(name, key);
    this.revision += 1;
  }

  /** Removes every key whose name starts with `prefix`, but those in `keep`. */
  deletePrefix(prefix: string, keep?: ReadonlySet<string>): void {
    let changed = false;
    for (const name of this.keys.keys()) {
      if (name.startsWith(prefix) && !keep?.has(name)) { this.keys.delete(name); changed = true; }
    }
    if (changed) this.revision += 1;
  }
}

/**
 * The keys of a layer's actors (`overlayPaintOrder`) by mesh name: `rootName(actorId)` for each actor's root and
 * `componentName(actorId, componentId)` for each component visual.
 */
export function overlayPaintKeysByName(
  order: ReadonlyMap<string, OverlayPaintEntry>,
  rootName: (actorId: string) => string,
  componentName: (actorId: string, componentId: string) => string,
): Map<string, number> {
  const keys = new Map<string, number>();
  for (const [actorId, entry] of order) {
    keys.set(rootName(actorId), overlayPaintKey(entry.rank));
    entry.components.forEach((componentId, index) => keys.set(componentName(actorId, componentId), overlayPaintKey(entry.rank, index)));
  }
  return keys;
}

interface OrderedScene {
  order: OverlayPaintOrder;
  group: number;
  /** Whether its filtered cut-outs keep a hard edge (`setOverlayHardCutouts`). */
  hardCutouts: boolean;
}

const orderedScenes = new WeakMap<Scene, OrderedScene>();

/**
 * Draws `scene`'s rendering group `group` in 2D paint order from `order`'s keys: its blended draws sort by depth, then
 * paint key (`compareOverlayPaintDraws`), and the unlit Material blends every mesh in the group. Configured otherwise
 * than it was, it notes each mesh: which list a mesh draws in, and its place there, are read again. A frame graph
 * recorded before sorts its groups as it did (`configureRendererOverlayPaintOrder`) until it records again.
 */
export function configureOverlayPaintOrder(scene: Scene, order: OverlayPaintOrder, group: number): void {
  const was = orderedScenes.get(scene);
  orderedScenes.set(scene, { order, group, hardCutouts: false });
  scene.setRenderingOrder(group, compareOpaqueDraws, compareAlphaTestDraws, compareOverlayPaintDraws);
  if (was?.order === order && was.group === group && !was.hardCutouts) return;
  for (const mesh of scene.meshes) noteRenderChange(mesh);
}

/**
 * Gives a frame graph object renderer of `scene` the Scene's 2D paint order (its own rendering groups sort as it says,
 * not as the Scene's do). Object renderers are built when a frame graph records, after `configureOverlayPaintOrder`.
 */
export function configureRendererOverlayPaintOrder(renderer: Pick<ObjectRenderer, "setRenderingOrder">, scene: Scene): void {
  const ordered = orderedScenes.get(scene);
  if (ordered) renderer.setRenderingOrder(ordered.group, compareOpaqueDraws, compareAlphaTestDraws, compareOverlayPaintDraws);
}

/** The paint order `scene` draws its 2D group in, if it has one. */
export function sceneOverlayPaintOrder(scene: Scene): OverlayPaintOrder | null {
  return orderedScenes.get(scene)?.order ?? null;
}

/** The revision of `scene`'s paint keys (`OverlayPaintOrder.revision`); -1 for a Scene that draws none. */
export function overlayPaintRevision(scene: Scene): number {
  return orderedScenes.get(scene)?.order.revision ?? -1;
}

/** Whether `mesh` draws in its Scene's 2D paint order: its rendering group is the Scene's ordered one. */
export function drawsInOverlayPaintOrder(mesh: AbstractMesh): boolean {
  const ordered = orderedScenes.get(mesh.getScene());
  return ordered !== undefined && mesh.renderingGroupId === ordered.group;
}

/**
 * Whether the filtered cut-outs (Bitmap 2D Text) `scene` draws in paint order end at whole pixels rather than smoothing
 * their edge over one: for a Scene whose pixels are shown enlarged as squares, where a half-lit pixel would be a grey
 * block, or shown through a mask, which keeps or drops whole pixels. Returns whether that changed; each mesh is then
 * noted, as its draw reads it.
 */
export function setOverlayHardCutouts(scene: Scene, hard: boolean): boolean {
  const ordered = orderedScenes.get(scene);
  if (!ordered || ordered.hardCutouts === hard) return false;
  ordered.hardCutouts = hard;
  for (const mesh of scene.meshes) noteRenderChange(mesh);
  return true;
}

/** Whether `scene`'s filtered cut-outs keep a hard edge (`setOverlayHardCutouts`). */
export function overlayHardCutouts(scene: Scene): boolean {
  return orderedScenes.get(scene)?.hardCutouts === true;
}

/** The mesh's own sub-part order: its `alphaIndex` when that is a small whole number (UI control and Joystick parts). */
function partOrder(mesh: AbstractMesh): number {
  const index = mesh.alphaIndex;
  return Number.isInteger(index) && index > 0 && index < OVERLAY_PAINT_PART_SLOTS ? index : 0;
}

/**
 * `mesh`'s blended sort key in an ordered Scene: its nearest named ancestor's (or its own) paint key plus its part
 * order; `alphaIndex` as Babylon's own sort keys it otherwise, or for a mesh with no named ancestor.
 */
export function overlaySortKey(mesh: AbstractMesh): number {
  const ordered = orderedScenes.get(mesh.getScene());
  if (!ordered || mesh.renderingGroupId !== ordered.group || ordered.order.size === 0) return mesh.alphaIndex;
  for (let node: Node | null = mesh; node; node = node.parent) {
    const key = ordered.order.get(node.name);
    if (key !== undefined) return key + partOrder(mesh);
  }
  return mesh.alphaIndex;
}

/** Depth along the camera's axis as an ordered Scene compares it: equal Z-Orders compare equal. */
export function quantizeOverlayDepth(depth: number): number {
  return Math.round(depth / DEPTH_QUANTUM) * DEPTH_QUANTUM;
}

/**
 * Writes `quantizeOverlayDepth(from[at] * sign)` to `to[slot]`, `sign` being 1 or -1: for a path that runs for each visual,
 * as V8 makes an object of each fraction that crosses a call it does not inline.
 */
export function writeOverlayDepth(from: Float64Array, at: number, sign: number, to: Float64Array, slot: number): void {
  to[slot] = Math.round((from[at]! * sign) / DEPTH_QUANTUM) * DEPTH_QUANTUM;
}

/**
 * The blended order of an ordered rendering group: back to front by depth (`_distanceToCamera`, Z-Order), then by
 * sort key (`_alphaIndex`, the paint key), ties left to dispatch order (a stable sort). Both keys are set by
 * `setTransparentBlendKeys`.
 */
export function compareOverlayPaintDraws(a: SubMesh, b: SubMesh): number {
  const depth = b._distanceToCamera - a._distanceToCamera;
  if (depth !== 0) return depth > 0 ? 1 : -1;
  return a._alphaIndex - b._alphaIndex;
}
