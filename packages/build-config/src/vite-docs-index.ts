import path from "node:path";
import type { Plugin } from "vite";
import { readDocsIndex } from "./docs-index.ts";

/** The module the editor imports, lazily, for its documentation index. */
export const DOCS_INDEX_MODULE_ID = "virtual:haptic-docs-index";
const RESOLVED_ID = `\0${DOCS_INDEX_MODULE_ID}`;

/** The module's source: the index of `docsRoot` as its default export. */
export function docsIndexModuleSource(docsRoot: string): string {
  // JSON.parse of a string literal parses faster than the same object literal.
  return `export default JSON.parse(${JSON.stringify(JSON.stringify(readDocsIndex(docsRoot)))});\n`;
}

/**
 * Serves `virtual:haptic-docs-index`, the documentation index read from the Markdown pages under `docsRoot`, to
 * builds, the dev server and tests. A changed page rebuilds it in dev; the editor reloads to show the new text.
 */
export function docsIndexVitePlugin(docsRoot: string): Plugin {
  let source: string | null = null;
  const isPage = (file: string) => file.endsWith(".md") && !path.relative(docsRoot, file).startsWith("..");
  return {
    name: "haptic-docs-index",
    resolveId(id) {
      return id === DOCS_INDEX_MODULE_ID ? RESOLVED_ID : undefined;
    },
    load(id) {
      if (id !== RESOLVED_ID) return undefined;
      source ??= docsIndexModuleSource(docsRoot);
      return source;
    },
    configureServer(server) {
      server.watcher.add(docsRoot);
      const changed = (file: string) => {
        if (!isPage(file)) return;
        source = null;
        const module = server.moduleGraph.getModuleById(RESOLVED_ID);
        if (!module) return;
        server.moduleGraph.invalidateModule(module);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("change", changed);
      server.watcher.on("add", changed);
      server.watcher.on("unlink", changed);
    },
  };
}
