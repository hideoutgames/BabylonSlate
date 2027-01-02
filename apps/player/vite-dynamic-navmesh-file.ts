import type { Plugin, Rolldown } from "vite";
import { isDynamicNavMeshFile } from "@haptic/core/player-file-names";

/** What starts the builder of a Dynamic NavMesh, and the game's runtime, which every game has. */
const BUILDER = /\/packages\/(?:runtime\/src\/(?:navigation-ground|ground-walks)|navigation\/src\/(?:navigation-dynamic|dynamic-navmesh))\.ts$/;
const RUNTIME = /\/packages\/runtime\/src\/driver\.ts$/;

/**
 * Why packaging could not leave the builder of a Dynamic NavMesh out of the games without one (`isDynamicNavMeshFile`):
 * a worker with the game's runtime has no such file, the builder is in a file of another name, or a file that every game
 * loads needs one of its files at start.
 */
export function dynamicNavMeshFileProblems(bundle: Rolldown.OutputBundle): string[] {
  const chunks = Object.values(bundle).filter((file) => file.type === "chunk"), problems: string[] = [];
  const holds = (chunk: Rolldown.OutputChunk, module: RegExp) => Object.keys(chunk.modules).some((id) => module.test(id.replace(/\\/g, "/").replace(/\?.*$/, "")));
  if (!chunks.some((chunk) => holds(chunk, RUNTIME))) return problems;
  if (!chunks.some((chunk) => holds(chunk, BUILDER) && isDynamicNavMeshFile(chunk.fileName))) problems.push("No file that isDynamicNavMeshFile names holds the builder of a Dynamic NavMesh.");
  for (const chunk of chunks) {
    if (isDynamicNavMeshFile(chunk.fileName)) continue;
    if (holds(chunk, BUILDER)) problems.push(`${chunk.fileName} holds the builder of a Dynamic NavMesh, so every game ships it: load it with import() only, and have isDynamicNavMeshFile name its file.`);
    for (const imported of chunk.imports) if (isDynamicNavMeshFile(imported)) problems.push(`${chunk.fileName} needs ${imported} at start, which a game without a Dynamic NavMesh does not ship.`);
  }
  return problems;
}

/** Fails the game worker's build when packaging could not leave the builder of a Dynamic NavMesh out. */
export function dynamicNavMeshFile(): Plugin {
  return {
    name: "player-dynamic-navmesh-file",
    generateBundle(_options, bundle) {
      const problems = dynamicNavMeshFileProblems(bundle);
      if (problems.length > 0) this.error(problems.join("\n"));
    },
  };
}
