/**
 * What only a Dynamic NavMesh needs: the game worker imports this on demand, so a game without one loads none of it.
 * Packaging leaves its file out of such a game by its name (`selectPlayerRuntimeFiles`).
 */
export { DynamicNavMesh, type DynamicNavMeshFaultListener } from "./dynamic-navmesh";
export { DYNAMIC_NAVMESH } from "./dynamic-tuning";
export {
  blockerSolid,
  colliderLocalSolid,
  recastMeshesFromCollider2d,
  recastWalkableQuadFromXy,
  recastWallsFromXyChains,
  solidBlockerMesh,
  xyBoundsFromActors,
  type NavColliderShape,
} from "./blockers";
export { NavHeightSource, NavTriangleSource, NavVolumeSource, type NavHeightGrid } from "./tile-sources";
export { coarseTriangles, MODEL_CHUNK, type NavTriangles } from "./coarse-triangles";
export { largestScale, mirrors, NavMeshSource, NavTriangleIndex, sameValues } from "./tile-model";
export type { NavTileSource } from "./tile-input";
