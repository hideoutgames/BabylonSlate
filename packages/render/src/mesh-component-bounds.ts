import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import { geometryRevision, watchGeometry } from "./geometry-revision";
import { meshGeometry, meshModelParts, type ModelPart } from "./mesh-file-axes";

/**
 * The box around what a component draws, in the component's own space: its middle and half its size along each axis, and
 * the sphere about that middle which holds every vertex. Unreal's `FBoxSphereBounds` of a mesh.
 */
export interface ComponentBounds { readonly center: Vector3; readonly extent: Vector3; readonly radius: number }
const NOTHING: ComponentBounds = { center: Vector3.Zero(), extent: Vector3.Zero(), radius: 0 };

const ofModel = new WeakMap<readonly ModelPart[], MeasuredBounds>();
/** With the revision of the vertices they were measured at. */
const ofShape = new WeakMap<Geometry, { revision: number; bounds: MeasuredBounds }>();

/** Of a geometry whose last vertices only hide something, how many of its first make up the object. */
const ownVertices = new WeakMap<Geometry, number>();
/** Leaves every vertex of `geometry` from `count` on out of what a Material reads of the object: a Landscape's skirts. */
export function setOwnVertexCount(geometry: Geometry, count: number): void {
  ownVertices.set(geometry, count);
}

/**
 * The bounds of the component `mesh` belongs to: of its whole model, with every mesh of its file as it rests, or of the
 * shape it is. Measured from the vertices the first time a Material asks. A shape is measured again once its vertices are
 * written (a cable that swings, a mesh that a script changes), which every writer tells of (`watchGeometry`), and never
 * while they stay. What moves vertices later (bones, morph targets, a Deformer, World Position Offset) has no part in it.
 */
export function meshComponentBounds(mesh: AbstractMesh): ComponentBounds {
  const model = meshModelParts(mesh);
  if (model) {
    let bounds = ofModel.get(model);
    if (!bounds) ofModel.set(model, (bounds = new MeasuredBounds(model)));
    return bounds;
  }
  const geometry = meshGeometry(mesh);
  if (!geometry) return NOTHING;
  let known = ofShape.get(geometry);
  // For good: the count goes with the geometry.
  if (!known) watchGeometry(geometry);
  // Uncountable where another owner replaced the count: then it is measured at every draw.
  const revision = geometryRevision(geometry)?.positions ?? NaN;
  if (!known) ofShape.set(geometry, (known = { revision, bounds: new MeasuredBounds([{ geometry, file: Matrix.IdentityReadOnly as Matrix }]) }));
  else if (known.revision !== revision) {
    known.bounds.measure();
    known.revision = revision;
  }
  return known.bounds;
}

class MeasuredBounds implements ComponentBounds {
  readonly center = new Vector3();
  readonly extent = new Vector3();
  private readonly parts: readonly ModelPart[];
  /** Below 0 until a Material reads the radius, which takes a second walk over the vertices. */
  private reach = -1;
  constructor(parts: readonly ModelPart[]) {
    this.parts = parts;
    this.measure();
  }
  get radius(): number {
    if (this.reach < 0) {
      let furthest = 0;
      eachVertex(this.parts, (place) => { furthest = Math.max(furthest, Vector3.DistanceSquared(place, this.center)); });
      this.reach = Math.sqrt(furthest);
    }
    return this.reach;
  }
  measure(): void {
    const min = lowest.setAll(Infinity), max = highest.setAll(-Infinity);
    eachVertex(this.parts, (place) => { min.minimizeInPlace(place); max.maximizeInPlace(place); });
    this.reach = -1;
    // Without a vertex there is nothing around nothing.
    if (!(min.x <= max.x)) { this.center.setAll(0); this.extent.setAll(0); return; }
    min.addToRef(max, this.center).scaleInPlace(0.5);
    max.subtractToRef(min, this.extent).scaleInPlace(0.5);
  }
}

const lowest = new Vector3(), highest = new Vector3(), place = new Vector3();
function eachVertex(parts: readonly ModelPart[], visit: (place: Vector3) => void): void {
  for (const { geometry, file } of parts) {
    const positions = geometry.getVerticesData("position"), end = Math.min(positions?.length ?? 0, (ownVertices.get(geometry) ?? Infinity) * 3);
    for (let at = 0; positions && at + 2 < end; at += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(positions[at]!, positions[at + 1]!, positions[at + 2]!, file, place);
      visit(place);
    }
  }
}
