import type { Plugin, Rolldown } from "vite";

/** Code only the editor runs, which the shared packages must not bring into a game: a pattern of module paths, and what it is. */
const LEFT_OUT: readonly (readonly [RegExp, string])[] = [
  [/@babylonjs\/core\/Cameras\/(arcRotateCamera|Inputs\/(arcRotateCamera|orbitCamera))/, "Babylon's orbit camera, which only the editor's viewports use"],
  [/@babylonjs\/core\/Cameras\/Inputs\/(freeCamera|BaseCamera)/, "the inputs of Babylon's free camera, which a game attaches to nothing"],
  [/packages\/render\/src\/editor-(camera-model\.ts|camera-geometry\.json|billboard\.ts)$/, "the shapes and icons only the editor draws for what has no look of its own"],
  [/packages\/runtime\/src\/simulation-(scene-capture|capture-transport)\.ts$/, "the capture of a Simulation, which only the editor keeps changes from"],
];

/** Code of the game's worker that its page must not hold a second copy of. */
const WORKER_ONLY: readonly (readonly [RegExp, string])[] = [
  [/packages\/runtime\/src\/(driver|physics-sync|script-host)\.ts$/, "the game's runtime, which runs in its worker alone"],
  [/\/meshoptimizer\/meshopt_simplifier\.js$/, "the mesh simplifier of automatic LOD, which runs in its worker alone"],
];

function shortId(id: string): string {
  return id.replace(/^.*\/node_modules\//, "").replace(/^.*\/(packages|apps)\//, "$1/");
}

/**
 * The modules of `bundle`, the page's or a worker's, that it must not hold, each with what it is. A module whose code was
 * all dropped is not in it.
 */
export function leftOutModules(bundle: Rolldown.OutputBundle, of: "page" | "worker"): string[] {
  const patterns = of === "page" ? [...LEFT_OUT, ...WORKER_ONLY] : LEFT_OUT;
  return Object.values(bundle).flatMap((output) => output.type !== "chunk" ? [] : Object.entries(output.modules).flatMap(([id, { code }]) => {
    const normalized = id.replace(/\\/g, "/");
    const found = code ? patterns.find(([pattern]) => pattern.test(normalized)) : undefined;
    return found ? [`${shortId(normalized)} in ${output.fileName} (${found[1]})`] : [];
  }));
}

/** Fails a player build, of the page or of a worker, that holds code it never runs (`leftOutModules`). */
export function nothingLeftOut(of: "page" | "worker"): Plugin {
  return {
    name: "nothing-left-out",
    generateBundle(_options, bundle) {
      const found = leftOutModules(bundle, of);
      if (found.length > 0) this.error(`The player's ${of} holds modules it never runs:\n${found.join("\n")}\nImport what a game needs of them from a module of its own.`);
    },
  };
}
