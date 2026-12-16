import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { isUnlitMaterial } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";

/**
 * Empty 2D surfaces: a 2D Panel with no image or no User Interface Material, a 2D Material with no User Interface
 * Material, a 2D Button's surface. Such a surface draws nothing, in Play and in the editor: it keeps its mesh, its
 * layout, its clip, its hit test and its children, and, like a layout box, it is still picked and selected by its
 * rectangle, but its `visibility` is 0, so Babylon never makes it active (no list, no draw, no batch).
 *
 * A marked surface is empty while it draws the unlit Material (its construction look, `applyOverlayUnlitMaterial`); a
 * User Interface Material set on it shows it, and its fallback coming back (`restoreUserInterfaceFallback`) empties it
 * again. Every Material write reaches `syncEmptySurface` through the one hook on `AbstractMesh._setMaterial`.
 */

const empty = new WeakSet<AbstractMesh>();
/** Play sprites without a texture, with the pickability each has while it draws (`markMaterialOnlySprite`). */
const materialOnly = new WeakMap<AbstractMesh, { pickable: boolean; hidden: boolean }>();
let installed = false;

function install(): void {
  if (installed) return;
  installed = true;
  // Mesh's `material` setter calls it; the render change journal wraps it too, in either order.
  const prototype = AbstractMesh.prototype as unknown as { _setMaterial: (this: AbstractMesh, value: unknown) => void };
  const setMaterial = prototype._setMaterial;
  prototype._setMaterial = function (this: AbstractMesh, value: unknown) {
    setMaterial.call(this, value);
    if (empty.has(this)) syncEmptySurface(this);
    if (materialOnly.has(this)) syncMaterialOnlySprite(this);
  };
}

/** Marks `mesh` as a surface that draws nothing while it draws its construction look, and applies that now. */
export function markEmptySurface(mesh: AbstractMesh): void {
  install();
  empty.add(mesh);
  syncEmptySurface(mesh);
}

/** Whether `mesh` is a marked surface that draws nothing now. */
export function drawsEmptySurface(mesh: AbstractMesh): boolean {
  return empty.has(mesh) && isUnlitMaterial(mesh.material);
}

/** Hides a marked surface while it is empty and shows it while it draws a Material of its own. */
function syncEmptySurface(mesh: AbstractMesh): void {
  const visibility = drawsEmptySurface(mesh) ? 0 : 1;
  if (mesh.visibility !== visibility) mesh.visibility = visibility;
}

/**
 * Marks a Play sprite quad without a texture (no Sprite assigned yet): it draws only while a Material override draws it,
 * or once a texture is bound to it. Until then its `visibility` is 0 and it is not picked, so Play shows no white
 * placeholder quad. A Material override set on it (`applyMaterialToActorMeshes`) shows it at its own size; clearing the
 * override hides it again. Every Material write reaches `syncMaterialOnlySprite` through the `_setMaterial` hook, and
 * a bound albedo texture arrives with its unlit Material (`setUnlitMaterial` binds before it sets the Material).
 */
export function markMaterialOnlySprite(mesh: AbstractMesh): void {
  install();
  materialOnly.set(mesh, { pickable: mesh.isPickable, hidden: false });
  syncMaterialOnlySprite(mesh);
}

/** Whether `mesh` is a marked Play sprite that draws nothing now (`markMaterialOnlySprite`). */
export function drawsNoMaterialOnlySprite(mesh: AbstractMesh): boolean {
  return materialOnly.has(mesh) && (!mesh.material || (isUnlitMaterial(mesh.material) && !unlitBinding(mesh).texture));
}

/** Hides a marked sprite while it draws nothing, and shows it (fully, pickable as it was) once it draws something. */
function syncMaterialOnlySprite(mesh: AbstractMesh): void {
  const state = materialOnly.get(mesh)!;
  const hidden = drawsNoMaterialOnlySprite(mesh);
  if (hidden === state.hidden) return;
  state.hidden = hidden;
  mesh.visibility = hidden ? 0 : 1;
  mesh.isPickable = hidden ? false : state.pickable;
}
