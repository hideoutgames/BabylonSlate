import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import { meshGeometry, meshModelParts, type ModelPart } from "./mesh-file-axes";

/**
 * The box around what a component draws, in the component's own space: its middle and half its size along each axis, and
 * the sphere about that middle which holds every vertex. Unreal's `FBoxSphereBounds` of a mesh.
 */
export interface ComponentBounds { readonly center: Vector3; readonly extent: Vector3; readonly radius: number }
const NOTHING: ComponentBounds = { center: Vector3.Zero(), extent: Vector3.Zero(), radius: 0 };

const ofModel = new WeakMap<readonly ModelPart[], ComponentBounds>();
/** With the extents they were measured under, which Babylon replaces as a mesh's vertices change. */
const ofShape = new WeakMap<Geometry, { extend: Geometry["extend"]; bounds: ComponentBounds }>();

/**
 * The bounds of the component `mesh` belongs to: of its whole model, with every mesh of its file as it rests, or of the
 * shape it is. Measured from the vertices the first time a Material asks, and for a shape again once they change. What
 * moves vertices later (bones, morph targets, a Deformer, World Position Offset) has no part in it.
 */
export function meshComponentBounds(mesh: AbstractMesh): ComponentBounds {
  const model = meshModelParts(mesh);
  if (model) {
    let bounds = ofModel.get(model);
    if (!bounds) ofModel.set(model, (bounds = measure(model)));
    return bounds;
  }
  const geometry = meshGeometry(mesh);
  if (!geometry) return NOTHING;
  const known = ofShape.get(geometry);
  if (known?.extend === geometry.extend) return known!.bounds;
  const bounds = measure([{ geometry, file: Matrix.IdentityReadOnly as Matrix }]);
  ofShape.set(geometry, { extend: geometry.extend, bounds });
  return bounds;
}

function measure(parts: readonly ModelPart[]): ComponentBounds {
  const min = new Vector3(Infinity, Infinity, Infinity), max = min.negate();
  eachVertex(parts, (place) => { min.minimizeInPlace(place); max.maximizeInPlace(place); });
  if (!(min.x <= max.x)) return NOTHING;
  const center = min.add(max).scaleInPlace(0.5);
  let furthest = 0;
  eachVertex(parts, (place) => { furthest = Math.max(furthest, Vector3.DistanceSquared(place, center)); });
  return { center, extent: max.subtract(min).scaleInPlace(0.5), radius: Math.sqrt(furthest) };
}

function eachVertex(parts: readonly ModelPart[], visit: (place: Vector3) => void): void {
  const place = new Vector3();
  for (const { geometry, file } of parts) {
    const positions = geometry.getVerticesData("position");
    for (let at = 0; positions && at + 2 < positions.length; at += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(positions[at]!, positions[at + 1]!, positions[at + 2]!, file, place);
      visit(place);
    }
  }
}
