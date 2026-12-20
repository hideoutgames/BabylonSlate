import type { Rolldown } from "vite";

const BABYLON = /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?@babylonjs[\\/]/;
const BABYLON_CORE = /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?@babylonjs[\\/]core[\\/]/;

/** Places the modules a worker runs at start (`$initial`), except its entry module, in the group's chunk. */
function startGroup(name: string, test?: RegExp): Rolldown.CodeSplittingGroup {
  return { name: (id, context) => (context.getModuleInfo(id)?.isEntry ? null : name), tags: ["$initial"], test };
}

/**
 * Code splitting for a bundled worker build (`worker.rolldownOptions.output.codeSplitting`). A lazy chunk of a worker (a
 * physics backend, a Babylon loader or shader) must never import the entry file the worker started from: WebKit does
 * not resolve that import to the running module and evaluates the whole worker a second time, which then answers
 * messages as a worker that never started. Left alone, the bundler keeps the code the worker runs at start in its entry
 * file, so every lazy chunk would import it.
 *
 * Every module the worker runs at start except its entry module goes in a start chunk that the entry file imports and
 * lazy chunks import in its place: Babylon.js core in `worker-babylon`, the Babylon.js packages built on it (loaders,
 * serializers) in `worker-babylon-io`, and the rest in `worker-start`. A group takes the imports of its modules that no
 * earlier group took, so a later group imports earlier ones and never the reverse.
 */
export function workerCodeSplitting(groups: Rolldown.CodeSplittingGroup[] = []): Rolldown.CodeSplittingOptions {
  return {
    groups: [
      ...groups,
      startGroup("worker-babylon", BABYLON_CORE),
      startGroup("worker-babylon-io", BABYLON),
      startGroup("worker-start"),
    ],
  };
}
