/**
 * Whether a file of the player's build holds only the builder of a Dynamic NavMesh, which packaging leaves out of a game
 * without one. The build fails when the builder is in a file this does not name (`apps/player/vite-dynamic-navmesh-file.ts`).
 */
export function isDynamicNavMeshFile(path: string): boolean {
  return /(?:^|\/)navigation-(?:ground|dynamic)-[^/]*\.js$/.test(path);
}
