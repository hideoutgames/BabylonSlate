import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { overlayPaintOrder, overlaySlotParent, type SerializedActor } from "@haptic/core";
import { overlayClipAllowsPoint, overlayClipOf } from "./overlay-layout-render";
import { isDegenerateOverlayFrame, overlayBoxLocalBounds, overlayBoxWorldRect, overlayMinOutlineWorldSize } from "./overlay-transform-box";
import { projectToCanvas, type CanvasRect } from "./two-d";
import { isRevealPending } from "./reveal-pending";
import { hasRenderTransform, renderLayoutWorldMatrix } from "./render-transform";

/** What the overlay pick reads from the editor's scene sync. */
export interface OverlayPickSource {
  serializedScene(): { actors: readonly SerializedActor[] } | null;
  meshForActor(actorId: string): AbstractMesh | null;
  visualMeshesForActor(actorId: string): AbstractMesh[];
}

const scratchInverse = new Matrix();
const scratchOrigin = new Vector3();
const scratchDirection = new Vector3();

/** By-design unpickable actors (2D Anchor carriers, a 2D Button's helper root) and locked or hidden ones. */
function overlayPickRoot(actor: SerializedActor, source: OverlayPickSource): AbstractMesh | null {
  if (actor.locked || !actor.visible) return null;
  const mesh = source.meshForActor(actor.id);
  if (!mesh || !mesh.isPickable || !mesh.isVisible || !mesh.isEnabled() || isRevealPending(mesh)) return null;
  if ((mesh.metadata as { editorUnpickable?: boolean } | null)?.editorUnpickable) return null;
  return mesh;
}

/** Whether the picking ray crosses `origin`'s Z = 0 plane inside its 2D transform box rectangle. */
function rayInsideOverlayBox(scene: Scene, origin: AbstractMesh, visuals: readonly AbstractMesh[], x: number, y: number): boolean {
  const ray = scene.createPickingRay(x, y, null, scene.activeCamera);
  // The laid-out rectangle is the hit area: a render transform moves only what is drawn.
  renderLayoutWorldMatrix(origin, scratchInverse);
  // A zero-size element's frame cannot be inverted: only its minimum target (`rayInsideMinimum`) can hold the point.
  if (isDegenerateOverlayFrame(scratchInverse)) return false;
  const bounds = overlayBoxLocalBounds(origin, visuals);
  scratchInverse.invertToRef(scratchInverse);
  Vector3.TransformCoordinatesToRef(ray.origin, scratchInverse, scratchOrigin);
  Vector3.TransformNormalToRef(ray.direction, scratchInverse, scratchDirection);
  if (Math.abs(scratchDirection.z) < 1e-9) return false;
  const t = -scratchOrigin.z / scratchDirection.z;
  const localX = scratchOrigin.x + scratchDirection.x * t;
  const localY = scratchOrigin.y + scratchDirection.y * t;
  return localX >= bounds.minX && localX <= bounds.maxX && localY >= bounds.minY && localY <= bounds.maxY;
}

const scratchRayPoint = new Vector3();

/**
 * Whether the picking ray crosses a placed element's minimum tap target: its world rectangle (`overlayBoxWorldRect`)
 * grown to `min` (world units) on each side it is smaller on, about its centre. Only small elements have one.
 */
function rayInsideMinimum(scene: Scene, origin: AbstractMesh, visuals: readonly AbstractMesh[], x: number, y: number, min: number): boolean {
  if (!(min > 0)) return false;
  const rect = overlayBoxWorldRect(origin, visuals);
  if (rect.width >= min && rect.height >= min) return false;
  const ray = scene.createPickingRay(x, y, null, scene.activeCamera);
  if (Math.abs(ray.direction.z) < 1e-9) return false;
  const t = (rect.z - ray.origin.z) / ray.direction.z;
  const dx = ray.origin.x + ray.direction.x * t - rect.x, dy = ray.origin.y + ray.direction.y * t - rect.y;
  const c = Math.cos(rect.angle), s = Math.sin(rect.angle);
  const localX = c * dx + s * dy, localY = -s * dx + c * dy;
  return Math.abs(localX) <= Math.max(rect.width, min) / 2 && Math.abs(localY) <= Math.max(rect.height, min) / 2;
}

/**
 * Whether the canvas pick point (`x`, `y`) shows `mesh` at all: outside every clip that bounds it (a Scroll Box's, a
 * Mask's, a Mask Panel's, a virtualized list's or a Clip container's, `overlayClipAllowsPoint`, the rule Play's picks
 * use) the element draws nothing there, so it is not hit there.
 */
function rayVisibleOn(scene: Scene, mesh: AbstractMesh, x: number, y: number): boolean {
  const ray = scene.createPickingRay(x, y, null, scene.activeCamera);
  const z = mesh.getAbsolutePosition().z;
  if (Math.abs(ray.direction.z) < 1e-9) return false;
  const t = (z - ray.origin.z) / ray.direction.z;
  ray.origin.addToRef(ray.direction.scale(t), scratchRayPoint);
  return overlayClipAllowsPoint(mesh, scratchRayPoint.x, scratchRayPoint.y);
}

/**
 * The actors of a 2D overlay viewport (a Scene Layer or a SceneLayerActor Prefab) whose drawn 2D visual rectangle,
 * the one the transform box frames, holds canvas pick point (`x`, `y`), front first: the draw order, nearer world Z
 * (higher Z-Order) first, then later in the paint order (`overlayPaintOrder`: a child over its parent, a later sibling
 * over an earlier one). Opacity plays no part, so a faint or transparent visual
 * picks where the GPU id pass, which writes no id below an alpha of 0.4, sees nothing. A placed (slotted) element
 * smaller than `OVERLAY_MIN_OUTLINE_PX` is hit on that minimum, centred, as its outline shows it, so an empty panel or
 * button stays selectable. Where a clip cuts the element off it is not listed, as Play does not hit it there.
 */
export function overlayActorsAtCanvas(scene: Scene, source: OverlayPickSource, x: number, y: number): string[] {
  const actors = source.serializedScene()?.actors ?? [];
  if (!scene.activeCamera) return [];
  scene.updateTransformMatrix();
  const ranks = overlayPaintOrder(actors);
  const byId = new Map(actors.map((actor) => [actor.id, actor]));
  const min = overlayMinOutlineWorldSize(scene);
  const hits: Array<{ id: string; z: number; index: number }> = [];
  actors.forEach((actor) => {
    const index = ranks.get(actor.id)?.rank ?? 0;
    const origin = overlayPickRoot(actor, source);
    if (!origin) return;
    origin.computeWorldMatrix(true);
    const visuals = source.visualMeshesForActor(actor.id);
    if (!rayInsideOverlayBox(scene, origin, visuals, x, y)
      && !(overlaySlotParent(actor, (id) => byId.get(id)) && rayInsideMinimum(scene, origin, visuals, x, y, min))) return;
    // Clipped away there: the tap goes to what is visibly there instead.
    if (!rayVisibleOn(scene, origin, x, y)) return;
    hits.push({ id: actor.id, z: origin.getAbsolutePosition().z, index });
  });
  hits.sort((a, b) => a.z - b.z || b.index - a.index);
  return hits.map((hit) => hit.id);
}

function pickedThroughRenderTransform(source: OverlayPickSource, actorId: string): boolean {
  const root = source.meshForActor(actorId);
  return !!root && (hasRenderTransform(root) || source.visualMeshesForActor(actorId).some((mesh) => hasRenderTransform(mesh)));
}

/**
 * The actor an overlay viewport's tap selects: the front one among the GPU pick's actor (`picked`, which may lie
 * outside every rectangle, as a 3D mesh's part can) and the actors whose rectangle holds the point. A faint visual
 * drawn in front of an opaque one is chosen over it.
 */
export function overlayTapActor(scene: Scene, source: OverlayPickSource, x: number, y: number, picked: string | null): string | null {
  const covering = overlayActorsAtCanvas(scene, source, x, y);
  // A render-transformed visual drawn outside its rectangle is not its hit area: the GPU pick that saw it there is dropped.
  if (picked && !covering.includes(picked) && pickedThroughRenderTransform(source, picked)) picked = null;
  // Nor is a GPU pick of a part a clip cuts away there.
  const pickedRoot = picked && !covering.includes(picked) ? source.meshForActor(picked) : null;
  if (pickedRoot && !rayVisibleOn(scene, pickedRoot, x, y)) picked = null;
  if (!picked || covering.includes(picked)) return covering[0] ?? picked;
  const front = covering[0];
  if (!front) return picked;
  const ranks = overlayPaintOrder(source.serializedScene()?.actors ?? []);
  const order = (id: string) => {
    const mesh = source.meshForActor(id);
    mesh?.computeWorldMatrix(true);
    return { z: mesh?.getAbsolutePosition().z ?? 0, index: ranks.get(id)?.rank ?? -1 };
  };
  const a = order(front), b = order(picked);
  return a.z < b.z || (a.z === b.z && a.index > b.index) ? front : picked;
}

/**
 * Whether a marquee (`rect`, canvas pixels of a `width` × `height` canvas) meets the part of `mesh` its clips leave
 * visible: a mesh drawn through no clip always does (its origin decided), a clipped one only where its bounds and its
 * clip overlap inside the marquee.
 */
export function overlayMarqueeMeetsVisible(scene: Scene, mesh: AbstractMesh, rect: CanvasRect, width: number, height: number): boolean {
  const clip = overlayClipOf(mesh);
  if (!clip) return true;
  const box = mesh.getBoundingInfo().boundingBox;
  const left = Math.max(box.minimumWorld.x, clip.x - clip.width / 2), right = Math.min(box.maximumWorld.x, clip.x + clip.width / 2);
  const bottom = Math.max(box.minimumWorld.y, clip.y - clip.height / 2), top = Math.min(box.maximumWorld.y, clip.y + clip.height / 2);
  if (left > right || bottom > top) return false;
  const z = mesh.getAbsolutePosition().z;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [cx, cy] of [[left, bottom], [right, bottom], [left, top], [right, top]] as const) {
    const point = projectToCanvas(scene, new Vector3(cx, cy, z), width, height);
    if (!point) return true;
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  return minX <= rect.x + rect.width && maxX >= rect.x && minY <= rect.y + rect.height && maxY >= rect.y;
}
