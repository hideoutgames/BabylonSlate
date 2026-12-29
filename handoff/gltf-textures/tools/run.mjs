// node handoff/gltf-textures/tools/run.mjs <tool> [arguments]: bundles tools/<tool>.ts and runs it. From the repository root.
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [tool, ...rest] = process.argv.slice(2);
const root = process.cwd(), here = path.join(root, "handoff/gltf-textures/tools");
if (!tool || !existsSync(path.join(here, `${tool}.ts`))) throw new Error("Run from the repository root with the name of a tool.");
const store = path.join(root, "node_modules/.pnpm");
const found = readdirSync(store).filter((name) => name.startsWith("esbuild@")).sort().at(-1);
const { build } = await import(pathToFileURL(path.join(store, found, "node_modules/esbuild/lib/main.js")).href).then((m) => m.default ?? m);
const outfile = path.join(root, ".cache/handoff/bundles", `${tool}.mjs`);
mkdirSync(path.dirname(outfile), { recursive: true });
await build({
  entryPoints: [path.join(here, `${tool}.ts`)], outfile, bundle: true, platform: "node", format: "esm", logLevel: "error",
  external: ["playwright", "@playwright/test"],
  alias: { "@haptic/core": path.join(root, "packages/core/src/index.ts"), "@haptic/assets": path.join(root, "packages/assets/src") },
  banner: { js: 'import { createRequire as __cr } from "node:module"; const __r = __cr(import.meta.url); var require = __r;' },
});
process.argv = [process.argv[0], outfile, ...rest];
await import(pathToFileURL(outfile).href);
