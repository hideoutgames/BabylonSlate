import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { isUnlitMaterial } from "./unlit-material";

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
