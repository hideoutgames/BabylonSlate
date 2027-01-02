import type { Plugin, Rolldown } from "vite";
import { isDynamicNavMeshFile } from "@haptic/core/player-file-names";

/** What starts the builder of a Dynamic NavMesh, and the game's runtime, which every game has. */
const BUILDER = /\/packages\/(?:runtime\/src\/(?:navigation-ground|ground-walks)|navigation\/src\/(?:navigation-dynamic|dynamic-navmesh))\.ts$/;
const RUNTIME = "packages/runtime/src/driver.ts";

/** Whether one of the worker builds so far held the game's runtime: the others have no builder to look for. */
export interface DynamicNavMeshFileState { runtime: boolean }

const holds = (chunk: Rolldown.OutputChunk, found: (id: string) => boolean) => Object.keys(chunk.modules).some((id) => found(id.replace(/\\/g, "/").replace(/\?.*$/, "")));

/**
 * Why packaging could not leave the builder of a Dynamic NavMesh out of the games without one (`isDynamicNavMeshFile`):
 * a worker with the game's runtime has no such file, the builder is in a file of another name, or a file that every game
 * loads needs one of its files at start.
 */
export function dynamicNavMeshFileProblems(bundle: Rolldown.OutputBundle, state: DynamicNavMeshFileState = { runtime: false }): string[] {
  const chunks = Object.values(bundle).filter((file) => file.type === "chunk"), problems: string[] = [];
  if (!chunks.some((chunk) => holds(chunk, (id) => id.endsWith(`/${RUNTIME}`)))) return problems;
  state.runtime = true;
  const builds = (chunk: Rolldown.OutputChunk) => holds(chunk, (id) => BUILDER.test(id));
  if (!chunks.some((chunk) => builds(chunk) && isDynamicNavMeshFile(chunk.fileName))) problems.push("No file that isDynamicNavMeshFile names holds the builder of a Dynamic NavMesh.");
  for (const chunk of chunks) {
    if (isDynamicNavMeshFile(chunk.fileName)) continue;
    if (builds(chunk)) problems.push(`${chunk.fileName} holds the builder of a Dynamic NavMesh, so every game ships it: load it with import() only, and have isDynamicNavMeshFile name its file.`);
    for (const imported of chunk.imports) if (isDynamicNavMeshFile(imported)) problems.push(`${chunk.fileName} needs ${imported} at start, which a game without a Dynamic NavMesh does not ship.`);
  }
  return problems;
}

/** Why the check of a whole player's build proved nothing: no worker held the runtime it goes by. */
export function dynamicNavMeshFileUnchecked({ runtime }: DynamicNavMeshFileState): string | null {
  return runtime ? null : `No worker of this build holds ${RUNTIME}, so nobody checked that packaging can leave the builder of a Dynamic NavMesh out. If that file has moved, name it anew here.`;
}

/** Fails a build whose games could not leave the builder of a Dynamic NavMesh out. The page's build (`whole`) ends after its workers'. */
export function dynamicNavMeshFile(state: DynamicNavMeshFileState, { whole }: { whole: boolean }): Plugin {
  return {
    name: "player-dynamic-navmesh-file",
    generateBundle(_options, bundle) {
      const unchecked = whole ? dynamicNavMeshFileUnchecked(state) : null, problems = whole ? (unchecked ? [unchecked] : []) : dynamicNavMeshFileProblems(bundle, state);
      if (problems.length > 0) this.error(problems.join("\n"));
    },
  };
}
