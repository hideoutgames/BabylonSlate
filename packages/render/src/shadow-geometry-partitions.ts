import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { UNITS_PER_METRE } from "@haptic/core";
import { hasDeformingShadowBounds } from "./shadow-mesh-policy";

/** Partition static index ranges without copying geometry or reordering faces. */
export function partitionShadowGeometry(mesh: AbstractMesh): void {
  if (
    !(mesh instanceof Mesh) ||
    hasDeformingShadowBounds(mesh) ||
    mesh.hasThinInstances ||
    mesh.instances.length
  )
    return;
  const vertexData = mesh.getVerticesData("position");
  if (
    !vertexData ||
    mesh.isVerticesDataPresent("matricesIndices") ||
    mesh.getTotalIndices() < 12_288
  )
    return;
  // Only meshes at least 64 m across: a smaller one culls well enough as one part.
  const box = mesh.getBoundingInfo().boundingBox;
  const span = 64 * UNITS_PER_METRE;
  if (box.maximumWorld.subtract(box.minimumWorld).lengthSquared() < span * span)
    return;
  const ranges = mesh.subMeshes.map((part) => ({
    material: part.materialIndex,
    start: part.indexStart,
    count: part.indexCount,
    verticesStart: part.verticesStart,
    verticesCount: part.verticesCount,
  }));
  if (!ranges.some((range) => range.count > 3072)) return;
  mesh.releaseSubMeshes();
  for (const range of ranges) {
    for (
      let start = range.start;
      start < range.start + range.count;
      start += 3072
    ) {
      new SubMesh(
        range.material,
        range.verticesStart,
        range.verticesCount,
        start,
        Math.min(3072, range.start + range.count - start),
        mesh,
      );
    }
  }
}
