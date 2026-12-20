import type { Rolldown } from "vite";

const NODE_MODULES = /[\\/]node_modules[\\/]/;
/** Babylon.js and the renderer package. Havok's wasm glue is a runtime the editor loads on demand, as the player does. */
const RENDERER = /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?@babylonjs[\\/](?!havok[\\/])|[\\/]packages[\\/]render[\\/]/;

function packages(names: readonly string[]): RegExp {
  return new RegExp(`[\\\\/]packages[\\\\/](?:${names.join("|")})[\\\\/]`);
}

/** Engine packages below `assets` in the package graph, so a module of theirs never imports one of `ENGINE_ASSETS`. */
const ENGINE_BASE = packages([
  "core", "vfs", "object-model", "edit", "shader-graph", "anim-graph", "particle-graph", "bridge", "input", "physics",
  "navigation", "debugger", "scripting", "scripting-nodes", "behaviour-tree", "source-control",
]);
const ENGINE_ASSETS = packages(["assets", "runtime", "render", "exporter"]);
/** Every engine package; the UI packages (`ui`, `editor-kit`, `graph-ui`) stay with the editor code that uses them. */
const ENGINE = packages([
  "core", "vfs", "object-model", "edit", "shader-graph", "anim-graph", "particle-graph", "bridge", "input", "physics",
  "navigation", "debugger", "scripting", "scripting-nodes", "behaviour-tree", "source-control", "assets", "runtime",
  "exporter",
]);

/**
 * The editor's chunks. The bundler on its own merges every module the boot path loads into the entry file and every
 * module the Editor route loads into the route's file, which leaves two files of over a megabyte gzipped. These groups
 * split the same code by layer instead, so no file is loaded earlier than before and each stays cacheable on its own:
 *
 * - Boot (`$initial`, what the Homepage loads before anything else): npm packages, the engine packages below `assets`,
 *   then `assets` and the runtime packages above it. Each group takes its modules' imports with it, so a lower layer
 *   never imports a higher one and the groups form no import cycle.
 * - Later (the Editor route, asset editor families, Play): Babylon.js with the renderer, then the other engine
 *   packages. `entriesAware` keeps a module with the dynamic imports that load it, so a renderer module only an asset
 *   import or a lazily compiled shader needs stays out of the route's files.
 *
 * Editor and UI code stays in the chunks the bundler gives it (the entry, each route and window family).
 */
export function editorCodeSplitting(): Rolldown.CodeSplittingOptions {
  return {
    groups: [
      { name: "boot-vendor", tags: ["$initial"], test: NODE_MODULES, priority: 5 },
      { name: "boot-engine", tags: ["$initial"], test: ENGINE_BASE, priority: 4 },
      { name: "boot-assets", tags: ["$initial"], test: ENGINE_ASSETS, priority: 3 },
      { name: "renderer", test: RENDERER, entriesAware: true, priority: 2 },
      { name: "engine", test: ENGINE, entriesAware: true, priority: 1 },
    ],
  };
}

/**
 * A group the module set of several entries splits into is named `<group>~<entry>~<entry>…`, which can name dozens of
 * entries; its file takes the group's name alone, and the hash tells the files apart.
 */
export function editorChunkFileName(chunk: Rolldown.PreRenderedChunk): string {
  const group = chunk.name.indexOf("~");
  return group < 0 ? "assets/[name]-[hash].js" : `assets/${chunk.name.slice(0, group)}-[hash].js`;
}
