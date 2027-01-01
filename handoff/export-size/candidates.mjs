/** Each candidate's saving, one build each: `node candidates.mjs <repository> <work folder> [name…]`. */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const noFallback = { file: "apps/player/src/boot.ts", from: "const inProcess = createRuntimeFromLoad(", to: "throw error;\n    const inProcess = (undefined as any as typeof createRuntimeFromLoad)(" };
const noFallbackBoot = { file: "apps/player/src/boot.ts", from: "({ pauseGate, resetBoot } = bootRuntimeInProcess(", to: "({ pauseGate, resetBoot } = (undefined as any as typeof bootRuntimeInProcess)(" };
const DEBUGGER = ["^packages/debugger/src/", "^packages/runtime/src/(runtime-console|runtime-inspector|runtime-inspector-service|console-[\\w-]+|script-debug)\\.ts$", "^packages/render/src/(play-debug-draw|play-console-viz|[\\w-]*-debug|first-draw-stats|layer-frame-stats|shadow-diagnostics|nav-debug-overlay)\\.ts$", "^apps/player/src/(console-[\\w-]+|hud|print-overlay)\\.ts$"];
const DEBUG_LINES = ["^npm:@babylonjs/core/(Meshes/Builders/greasedLine|Meshes/GreasedLine/|Materials/GreasedLine/|Misc/greasedLineTools)"];
const CAMERAS = ["^npm:@babylonjs/core/Cameras/(arcRotateCamera|Inputs/arcRotate|arcRotateCameraInputsManager|Inputs/orbitCamera)"];
const CAPTURE = ["^packages/runtime/src/(simulation-scene-capture|simulation-capture-transport)\\.ts$"];
const SOFTWARE = ["^packages/physics/src/software-backend\\.ts$"];
const LTC = ["^packages/render/src/resources/area-lights-ltc\\.ts$"];
const CAMERA_MODEL = ["^packages/render/src/editor-camera(-model|-geometry)?\\.(ts|json)$"];
const FREE_INPUTS = ["^npm:@babylonjs/core/Cameras/Inputs/(freeCamera|BaseCamera)"];
const STANDARD = ["^npm:@babylonjs/core/Materials/standardMaterial", "^npm:@babylonjs/core/Shaders/default\\.", "^npm:@babylonjs/core/Particles/particleSystemSet"];
/** The page's own copy of the mesh simplifier, which the worker's file has too. */
const pageSimplifier = { file: "packages/render/src/model-lod.ts", from: 'import("meshoptimizer/simplifier")', to: '(Promise.reject(new Error("none")) as Promise<{ MeshoptSimplifier: typeof Simplifier }>)' };
const NOW = { stub: [...CAPTURE, ...CAMERAS, ...CAMERA_MODEL, ...FREE_INPUTS, ...LTC], replace: [pageSimplifier] };
export const CANDIDATES = {
  "page copy of the simplifier": { replace: [pageSimplifier] },
  "small ones together": NOW,
  "small ones and fallback": { stub: NOW.stub, replace: [pageSimplifier, noFallback, noFallbackBoot] },
  "small ones, fallback, debugger, standard material": { stub: [...NOW.stub, ...DEBUGGER, ...DEBUG_LINES, ...STANDARD], replace: [pageSimplifier, noFallback, noFallbackBoot] },
  "feature water": { stub: ["^packages/[\\w-]+/src/(.*/)?water[\\w-]*\\.ts$"] },
  "feature navigation": { stub: ["^packages/navigation/src/", "^packages/runtime/src/runtime-navigation\\.ts$", "^packages/render/src/nav-", "^npm:@recast-navigation/"] },
  "feature particles": { stub: ["^packages/particle-graph/src/", "^packages/render/src/particle[\\w-]*\\.ts$", "^packages/runtime/src/[\\w-]*particle[\\w-]*\\.ts$", "^npm:@babylonjs/core/Particles/"] },
  "feature portals": { stub: ["^packages/[\\w-]+/src/portal[\\w-]*\\.ts$"] },
  // A game runs on it until Havok or Rapier has loaded: measured, not a candidate.
  "software physics": { stub: SOFTWARE },
  "simulation capture": { stub: CAPTURE },
  "arc rotate camera": { stub: CAMERAS },
  "editor camera model": { stub: ["^packages/render/src/editor-camera(-model|-geometry)?\\.(ts|json)$"] },
  "debug lines": { stub: DEBUG_LINES },
  "debug draw": { stub: [...DEBUG_LINES, "^packages/render/src/play-debug-draw\\.ts$"] },
  "allocation account": { stub: ["^packages/debugger/src/allocation-account\\.ts$"] },
  "debugger and console": { stub: [...DEBUGGER, ...DEBUG_LINES] },
  "area light table": { stub: LTC },
  "brdf table": { stub: ["^npm:@babylonjs/core/Misc/brdfTextureTools"] },
  "meshopt decoder module": { stub: ["^npm:meshoptimizer/meshopt_decoder"] },
  "page simplifier": { stub: ["^npm:meshoptimizer/meshopt_simplifier"] },
  "edges, bounding boxes": { stub: ["^npm:@babylonjs/core/Rendering/(edgesRenderer|boundingBoxRenderer)"] },
  "in-process fallback": { replace: [noFallback, noFallbackBoot] },
  "standard material": { stub: ["^npm:@babylonjs/core/Materials/standardMaterial", "^npm:@babylonjs/core/Shaders/default\\."] },
  "particle system set": { stub: ["^npm:@babylonjs/core/Particles/particleSystemSet"] },
  "debug lines and standard material": { stub: [...DEBUG_LINES, "^npm:@babylonjs/core/Materials/standardMaterial", "^npm:@babylonjs/core/Shaders/default\\.", "^npm:@babylonjs/core/Particles/particleSystemSet"] },
  "free camera inputs": { stub: ["^npm:@babylonjs/core/Cameras/Inputs/(freeCamera|BaseCamera)"] },
  "never in a game": { stub: [...CAPTURE, ...CAMERAS, "^packages/render/src/editor-camera(-model|-geometry)?\\.(ts|json)$"] },
  "debugger, lines and standard material": { stub: [...DEBUGGER, ...DEBUG_LINES, "^npm:@babylonjs/core/Materials/standardMaterial", "^npm:@babylonjs/core/Shaders/default\\.", "^npm:@babylonjs/core/Particles/particleSystemSet"] },
  "fallback and never in a game": { replace: [noFallback, noFallbackBoot], stub: [...CAPTURE, ...CAMERAS, "^packages/render/src/editor-camera(-model|-geometry)?\\.(ts|json)$"] },
  "fallback, never in a game, debugger": { replace: [noFallback, noFallbackBoot], stub: [...CAPTURE, ...CAMERAS, "^packages/render/src/editor-camera(-model|-geometry)?\\.(ts|json)$", ...DEBUGGER, ...DEBUG_LINES] },
  "particle graph checks": { stub: ["^packages/particle-graph/src/validate\\.ts$"] },
};

const [repository, work, ...names] = process.argv.slice(2);
const tool = fileURLToPath(new URL("./measure.mjs", import.meta.url));
const run = (name, { stub = [], replace = [] } = {}) => {
  const result = path.join(work, `${name.replace(/\W+/g, "-")}.json`);
  const { stdout, stderr, status } = spawnSync(process.execPath, [tool, repository, result], { encoding: "utf8", env: { ...process.env, STUB: stub.join("\n"), REPLACE: JSON.stringify(replace) } });
  if (status !== 0) { console.log(`${name}: FAILED ${stderr.slice(-600)}`); return null; }
  const { files, stubbed } = JSON.parse(readFileSync(result, "utf8"));
  const sum = (test) => files.filter(({ file }) => test(file)).reduce((total, { gzip }) => total + gzip, 0);
  return { total: sum(() => true), page: sum((file) => file === "player.js"), stubbed: stubbed.length, files: files.map(({ file }) => file) };
};
const base = run("base-now"), rows = [];
for (const name of names.length > 0 ? names : Object.keys(CANDIDATES)) {
  const now = run(name, CANDIDATES[name]);
  if (!now) continue;
  rows.push({ name, total: base.total - now.total, page: base.page - now.page, stubbed: now.stubbed, files: base.files.length - now.files.length });
  console.log(JSON.stringify(rows.at(-1)));
}
writeFileSync(path.join(work, "candidates.json"), JSON.stringify({ base: base.total, rows }, null, 1));
