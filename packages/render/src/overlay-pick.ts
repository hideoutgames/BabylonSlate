import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { SerializedActor } from "@haptic/core";
import { overlayBoxLocalBounds } from "./overlay-transform-box";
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
  const bounds = overlayBoxLocalBounds(origin, visuals);
  const ray = scene.createPickingRay(x, y, null, scene.activeCamera);
  // The laid-out rectangle is the hit area: a render transform moves only what is drawn.
  renderLayoutWorldMatrix(origin, scratchInverse).invertToRef(scratchInverse);
  Vector3.TransformCoordinatesToRef(ray.origin, scratchInverse, scratchOrigin);
  Vector3.TransformNormalToRef(ray.direction, scratchInverse, scratchDirection);
  if (Math.abs(scratchDirection.z) < 1e-9) return false;
  const t = -scratchOrigin.z / scratchDirection.z;
  const localX = scratchOrigin.x + scratchDirection.x * t;
  const localY = scratchOrigin.y + scratchDirection.y * t;
  return localX >= bounds.minX && localX <= bounds.maxX && localY >= bounds.minY && localY <= bounds.maxY;
}

/**
 * The actors of a 2D overlay viewport (a Scene Layer or a SceneLayerActor Prefab) whose drawn 2D visual rectangle,
 * the one the transform box frames, holds canvas pick point (`x`, `y`), front first: the draw order, nearer world Z
 * (higher Z-Order) first, then later in the document. Opacity plays no part, so a faint or transparent visual
 * picks where the GPU id pass, which writes no id below an alpha of 0.4, sees nothing.
 */
export function overlayActorsAtCanvas(scene: Scene, source: OverlayPickSource, x: number, y: number): string[] {
  const actors = source.serializedScene()?.actors ?? [];
  if (!scene.activeCamera) return [];
  scene.updateTransformMatrix();
  const hits: Array<{ id: string; z: number; index: number }> = [];
  actors.forEach((actor, index) => {
    const origin = overlayPickRoot(actor, source);
    if (!origin) return;
    origin.computeWorldMatrix(true);
    if (!rayInsideOverlayBox(scene, origin, source.visualMeshesForActor(actor.id), x, y)) return;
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
  if (!picked || covering.includes(picked)) return covering[0] ?? picked;
  const front = covering[0];
  if (!front) return picked;
  const actors = source.serializedScene()?.actors ?? [];
  const order = (id: string) => {
    const mesh = source.meshForActor(id);
    mesh?.computeWorldMatrix(true);
    return { z: mesh?.getAbsolutePosition().z ?? 0, index: actors.findIndex((actor) => actor.id === id) };
  };
  const a = order(front), b = order(picked);
  return a.z < b.z || (a.z === b.z && a.index > b.index) ? front : picked;
}
