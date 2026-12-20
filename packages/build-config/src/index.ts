/** Vite plugins and build helpers the editor and player builds share. */
export { copyEngineDefaultSkyboxFaces, engineDefaultSkyboxVitePlugin } from "./vite-engine-skybox.ts";
export { havokHostedWasmVitePlugin } from "./vite-havok-wasm.ts";
export { rapierHostedWasmVitePlugin } from "./vite-rapier-wasm.ts";
export { recastHostedWasmVitePlugin } from "./vite-recast-wasm.ts";
export { leaveOutUnusedBabylonModules } from "./vite-unused-babylon-modules.ts";
export { workerCodeSplitting } from "./vite-worker-chunks.ts";
export {
  DOCS_SUMMARY_MAX_LENGTH,
  docsNodeKey,
  docsPinKey,
  githubHeadingSlug,
  scriptGraphFolder,
  type DocsIndex,
  type DocsNodeGraph,
  type DocsNodeEntry,
  type DocsPageEntry,
} from "./docs-index-format.ts";
export {
  docsSitePath,
  markdownToPlainText,
  parseNodePage,
  parsePage,
  readDocsIndex,
} from "./docs-index.ts";
export { DOCS_INDEX_MODULE_ID, docsIndexModuleSource, docsIndexVitePlugin } from "./vite-docs-index.ts";
