import { BoundingSphere } from "@babylonjs/core/Culling/boundingSphere";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";

type SphereInternals = { _update: (this: BoundingSphere, world: Matrix) => void };

let installed = false;

/**
 * Babylon takes a bounding sphere's world scale from where the matrix sends (1, 1, 1), by the largest of its three
 * coordinates. For a mesh scaled along one axis and turned off the world's axes that is as little as 0.58 of the
 * scale, and a long mesh scaled along its length reaches past its own sphere: the view, the shadow maps' caster lists
 * and mirrors left it out while part of it still showed. The radius is now never less than the mesh reaches; where
 * Babylon's was already enough (no scale, the same scale on every axis, or on the world's axes) it stays as it was.
 */
export function coverScaledMeshesWithSpheres(): void {
  if (installed) return;
  installed = true;
  const prototype = BoundingSphere.prototype as unknown as SphereInternals;
  const update = prototype._update;
  if (typeof update !== "function") throw new Error("Babylon 9.40 BoundingSphere._update not found");
  prototype._update = function (world) {
    update.call(this, world);
    this.radiusWorld = coveredSphereRadius(world.m, this.radius, this.radiusWorld);
  };
}

/** The world radius of a sphere of `radius` under the matrix `m`, for which Babylon says `radiusWorld`; that until `coverScaledMeshesWithSpheres` ran. */
export function coveredSphereRadius(m: ArrayLike<number>, radius: number, radiusWorld: number): number {
  if (!installed) return radiusWorld;
  const x = m[0]! * m[0]! + m[1]! * m[1]! + m[2]! * m[2]!;
  const y = m[4]! * m[4]! + m[5]! * m[5]! + m[6]! * m[6]!;
  const z = m[8]! * m[8]! + m[9]! * m[9]! + m[10]! * m[10]!;
  // The axes stand at right angles unless a turned child of a stretched parent shears them: then what they share adds.
  const xy = Math.abs(m[0]! * m[4]! + m[1]! * m[5]! + m[2]! * m[6]!);
  const xz = Math.abs(m[0]! * m[8]! + m[1]! * m[9]! + m[2]! * m[10]!);
  const yz = Math.abs(m[4]! * m[8]! + m[5]! * m[9]! + m[6]! * m[10]!);
  const reach = Math.sqrt(Math.max(x + xy + xz, y + xy + yz, z + xz + yz)) * radius;
  return reach > radiusWorld * (1 + 1e-6) ? reach : radiusWorld;
}
