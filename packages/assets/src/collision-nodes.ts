/** The simple colliders a glTF file's collision nodes make. */
import { convexHull3d, type HullVec3 } from "./convex-hull";
import type { GltfCollisionNode } from "./glb-geometry";
import { createDefaultSimpleCollider, uniqueSimpleColliderName, type ModelSimpleCollider } from "./simple-collision";
import {
  depthInHull,
  reachOf,
  separateSolids,
  sturdyTriangles,
  triangleMiddles,
  weldTriangles,
  type TriangleSurface,
} from "./triangle-solids";

/**
 * The most corners a hull somebody shaped keeps, against `GENERATED_COLLISION_MAX_POINTS` for one made around a whole
 * model: Havok holds a hull of up to 64 corners exactly, and rounds a finer one off by less than thinning it out would.
 */
const AUTHORED_HULL_MAX_POINTS = 256;
/** A dent this deep, as a share of a solid's size, still counts as none: exporters allow about half of it. */
const DENT_SLACK = 0.01;

/** What a piece of a collision node collides as: the corners of a hull, or with `indices` the triangles they make. */
type CollisionShape = { points: HullVec3[]; indices?: number[] };

/**
 * A hull for each separate solid of a surface. A piece that is flat or has a dent after all keeps its triangles, so
 * nothing collides where there is no shape.
 */
function convexShapes(surface: TriangleSurface): CollisionShape[] {
  const pieces = separateSolids(surface).map((piece) => {
    const corners = convexHull3d(piece.points, AUTHORED_HULL_MAX_POINTS);
    return { piece, corners, depth: corners.length < 4 ? null : depthInHull(corners) };
  });
  return pieces.flatMap(({ piece, corners, depth }): CollisionShape[] => {
    const slack = reachOf(piece.points) * DENT_SLACK;
    if (depth) {
      // The depth of a triangle's middle is at least a third of the deepest it gets anywhere.
      const isSolid = triangleMiddles(piece).every((middle) => depth(middle) <= slack / 3);
      return isSolid ? [{ points: corners }] : [sturdyTriangles(piece)];
    }
    // Where a side of a solid is too thin, an exporter may leave two triangles back to back, which add nothing to it.
    const isFin = pieces.some((other) => other.depth && piece.points.every((point) => other.depth!(point) >= -slack));
    return isFin ? [] : [sturdyTriangles(piece)];
  });
}

function middleOf(points: readonly HullVec3[]): [number, number, number] {
  const middle = (axis: "x" | "y" | "z") => {
    let low = Infinity, high = -Infinity;
    for (const point of points) {
      low = Math.min(low, point[axis]);
      high = Math.max(high, point[axis]);
    }
    return (low + high) / 2;
  };
  return [middle("x"), middle("y"), middle("z")];
}

/**
 * The simple colliders of a model's collision nodes, named after them: a hull for each separate solid of a "convex"
 * node, and one collider of all triangles of a "mesh" node. Each stands at the middle of its shape, and with it the
 * Model editor's gizmo.
 */
export function cookCollisionNodes(nodes: readonly GltfCollisionNode[]): ModelSimpleCollider[] {
  const colliders: ModelSimpleCollider[] = [];
  for (const node of nodes) {
    const surface = weldTriangles(node.triangles);
    const shapes = (node.kind === "convex" ? convexShapes(surface) : [sturdyTriangles(surface)])
      .filter(({ points }) => points.length > 0);
    for (const [index, { points, indices }] of shapes.entries()) {
      const [x, y, z] = middleOf(points);
      // A scene numbers its nodes already ("Collision 2"), so a number alone would not tell their parts apart.
      const name = shapes.length > 1 ? `${node.name} Part ${index + 1}` : node.name;
      colliders.push({
        ...createDefaultSimpleCollider(indices ? "mesh" : "generated", { name: uniqueSimpleColliderName(colliders, name) }),
        position: [x, y, z],
        points: points.map((point) => ({ x: point.x - x, y: point.y - y, z: point.z - z })),
        ...(indices ? { indices } : {}),
      });
    }
  }
  return colliders;
}
