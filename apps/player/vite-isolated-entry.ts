import path from "node:path";
import { build, type Plugin } from "vite";

/**
 * Builds `source` into a file of its own beside the player, which loads it by a URL made at run time. Packaging leaves
 * the file out of the games that have no use for it (`selectPlayerRuntimeFiles`), and the player's bundle has none of it.
 */
export function isolatedEntry(rootDir: string, source: string, fileName: string): Plugin {
  return {
    name: `isolated-entry:${fileName}`,
    apply: "build",
    async buildStart() {
      const result = await build({
        configFile: false,
        root: rootDir,
        publicDir: false,
        logLevel: "error",
        build: {
          write: false, target: "es2022", cssCodeSplit: false,
          lib: { entry: path.join(rootDir, source), formats: ["es"] },
          rolldownOptions: { output: { codeSplitting: false, entryFileNames: fileName } },
        },
      });
      const outputs = Array.isArray(result) ? result : [result];
      const chunks = outputs.flatMap((output) => "output" in output ? output.output : []);
      if (chunks.length !== 1 || chunks[0]?.type !== "chunk") throw new Error(`${source} must build into one JavaScript file.`);
      this.emitFile({ type: "asset", fileName, source: chunks[0].code });
    },
  };
}
