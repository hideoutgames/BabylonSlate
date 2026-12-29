import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Bundles the transform functions of the tree as it stands: `node build.mjs <out.mjs> old|new` ("new" with the patch applied).
const [, , out, kind] = process.argv;
const root = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");
const store = `${root}/node_modules/.pnpm`;
const esbuild = readdirSync(store).filter((name) => name.startsWith("esbuild@")).sort().at(-1);
const { build } = createRequire(`${store}/${esbuild}/node_modules/esbuild/package.json`)("esbuild");
await build({
  stdin: { contents: `export { composeParentChildTransformInto, rotateVector, relativeTransform } from "${root}/packages/runtime/src/actor-world-transform.ts";
export { rotateQuatVec, multiplyQuat } from "${root}/packages/physics/src/collider-bake.ts";
export { benchCable } from "${root}/packages/runtime/src/cable-sync.ts";
export { DynamicMeshCollisionCache, benchLift } from "${root}/packages/runtime/src/dynamic-mesh-collision.ts";`, resolveDir: `${root}/packages/runtime`, loader: "ts" },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", treeShaking: true, external: ["@babylonjs/*"],
  nodePaths: [`${root}/packages/physics/node_modules`, `${root}/packages/assets/node_modules`, `${root}/packages/core/node_modules`, `${root}/node_modules/.pnpm/node_modules`],
  plugins: [{ name: "bench", setup(b) {
    b.onResolve({ filter: /^@haptic\// }, ({ path }) => {
      const [, name, ...rest] = path.split("/"), dir = `${root}/packages/${name}`;
      const exports = JSON.parse(readFileSync(`${dir}/package.json`, "utf8")).exports, to = exports[rest.length ? `./${rest.join("/")}` : "."];
      return { path: `${dir}/${typeof to === "string" ? to : to.default ?? to.import}` };
    });
    b.onLoad({ filter: /(cable-sync|dynamic-mesh-collision)\.ts$/ }, ({ path }) => {
      const cable = path.endsWith("cable-sync.ts"), src = readFileSync(path, "utf8");
      // The private helper as its own loop calls it.
      const add = cable ? (kind === "old" ? "export { transformPoint as benchCable };" : "export { liftPoint as benchCable };")
        : kind === "old" ? "export const benchLift = (p, t) => transformPoint(p, t);" : "export const benchLift = (p, t) => { transformPointInto(t, p.x, p.y, p.z, p, true); };";
      return { contents: src + "\n" + add, loader: "ts" };
    });
  } }],
});
