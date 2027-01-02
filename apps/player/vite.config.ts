import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import {
  copyEngineDefaultSkyboxFaces,
  havokHostedWasmVitePlugin,
  leaveOutUnusedBabylonModules,
  rapierHostedWasmVitePlugin,
  recastHostedWasmVitePlugin,
  workerCodeSplitting,
} from "@haptic/build-config";
import { bundledPackagesReport } from "./vite-bundled-packages";
import { inertCameraInputs } from "./vite-inert-camera-inputs";
import { dynamicNavMeshFile } from "./vite-dynamic-navmesh-file";
import { nothingOfTheEditor } from "./vite-left-out-modules";
import { createPlatformModules, platformModuleGroup, platformModules } from "./vite-platform-modules";
import { isolatedEntry } from "./vite-isolated-entry";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(rootDir, "../..");
const editorPublic = path.join(repoRoot, "apps/editor/public");
const bundledPackages = bundledPackagesReport({
  gamePackagesFile: path.join(repoRoot, "scripts/third-party-notices/game-packages.json"),
});
/** Platform modules of this build's page and worker, each in its own file that packaging can leave out. */
const platformModuleState = createPlatformModules();
/** Whether the check of the Dynamic NavMesh's file has seen the game's worker. */
const dynamicNavMeshFileState = { runtime: false };
/** npm packages only the iOS and Android games load (through the `vfs` platform modules): web and desktop games leave them out. */
const PLATFORM_PACKAGES = {
  "@capacitor/core": "WITH_MOBILE",
  "@capacitor/filesystem": "WITH_MOBILE",
  "@capacitor/synapse": "WITH_MOBILE",
};

/** The player cannot run without these tracked editor assets, so a missing one fails the build. */
function copyRequired(name: string, dest: string): void {
  const from = path.join(editorPublic, name);
  if (!existsSync(from)) {
    throw new Error(`Player runtime asset is missing: apps/editor/public/${name}`);
  }
  const to = path.join(dest, name);
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
}

function copyRuntimePublic(): Plugin {
  const dest = path.join(rootDir, "public");
  const copy = () => {
    for (const name of ["coi-serviceworker.js", "havok", "ktx2", "draco", "meshopt", "area-lights", "legal"]) {
      copyRequired(name, dest);
    }
    copyEngineDefaultSkyboxFaces(repoRoot, dest);
  };
  return {
    name: "copy-runtime-public",
    buildStart: copy,
    configureServer: copy,
  };
}

/** Files the editor fetches for the player. Dot-named markers (`ktx2/.keep`) are never player files. */
function listRelativeFiles(dir: string, prefix = ""): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...listRelativeFiles(path.join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name !== "player-files.json" && entry.name !== "bundled-packages.json") {
      out.push(rel);
    }
  }
  return out.sort();
}

function writePlayerFileList(): Plugin {
  return {
    name: "player-file-list",
    closeBundle() {
      const dist = path.join(rootDir, "dist");
      const files = listRelativeFiles(dist);
      writeFileSync(path.join(dist, "player-files.json"), `${JSON.stringify(files)}\n`);
    },
  };
}

/**
 * A web game's page names `player.js` with its build (`?v=`), so a file importing it back by its plain name would load a
 * second player. Only files that web games leave out may.
 */
function nothingImportsPlayerBack(): Plugin {
  return {
    name: "nothing-imports-player-back",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk" || !chunk.imports.includes("player.js") || /^player-platform-(mobile|desktop)-/.test(chunk.fileName)) continue;
        this.error(`${chunk.fileName} imports player.js, which a web game loads under another URL; keep what they share out of the entry.`);
      }
    },
  };
}

/** The light of glowing Materials (Emit Light), which the page loads only for a game that has some. */
const EMISSIVE_LIGHT = /[\\/](render[\\/]src[\\/]emissive-light-volume|shader-graph[\\/]src[\\/]emit-light)\.ts$/;

/** Wasm runtimes the player page imports only on demand; everything else but the light of glowing Materials is in `player.js`. */
const PAGE_ON_DEMAND_RUNTIME = /node_modules[\\/](@dimforge[\\/]rapier2d[^\\/]*|@babylonjs[\\/]havok|@recast-navigation[\\/]wasm)[\\/]/;

export default defineConfig({
  base: "./",
  plugins: [
    copyRuntimePublic(),
    havokHostedWasmVitePlugin(),
    rapierHostedWasmVitePlugin(),
    recastHostedWasmVitePlugin(),
    isolatedEntry(rootDir, "src/preview-diagnostics.ts", "player-preview-diagnostics.js"),
    isolatedEntry(rootDir, "src/debug-memory.ts", "player-debug-memory.js"),
    bundledPackages.main,
    writePlayerFileList(),
    leaveOutUnusedBabylonModules({ game: true }),
    inertCameraInputs(),
    nothingImportsPlayerBack(),
    nothingOfTheEditor(),
    dynamicNavMeshFile(dynamicNavMeshFileState, { whole: true }),
    platformModules(platformModuleState, { writeList: true, packages: PLATFORM_PACKAGES }),
  ],
  build: {
    target: "es2022",
    cssCodeSplit: false,
    rolldownOptions: {
      output: {
        format: "es",
        // One player bundle. `player.js` holds every module a game runs, Babylon's lazily imported
        // shaders and loaders included; the ones no game runs are left out (`leaveOutUnusedBabylonModules`).
        // The wasm runtimes the page itself loads on demand (Rapier 2D, Havok and Recast for the
        // in-process fallback and navigation debug) stay separate files, so a game that never needs
        // them never downloads them. Their names keep `rapier` / `havok`, which
        // `selectPlayerRuntimeFiles` uses to leave an unused engine out of an export. Each platform module's
        // condition gets a file of its own (`platform-modules.json`), which packaging leaves out for other platforms.
        codeSplitting: {
          groups: [
            platformModuleGroup(platformModuleState),
            { name: "emissive-light", test: EMISSIVE_LIGHT, includeDependenciesRecursively: false },
            {
              name: "main",
              test: (id: string) => !PAGE_ON_DEMAND_RUNTIME.test(id) && !EMISSIVE_LIGHT.test(id) && !platformModuleState.conditions.has(id),
            },
          ],
        },
        entryFileNames: "player.js",
        chunkFileNames: "player-[name]-[hash].js",
        assetFileNames: "player-[name][extname]",
      },
    },
  },
  worker: {
    format: "es",
    plugins: () => [
      havokHostedWasmVitePlugin(), rapierHostedWasmVitePlugin(), recastHostedWasmVitePlugin(), bundledPackages.worker(),
      leaveOutUnusedBabylonModules({ game: true }),
      nothingOfTheEditor(),
      dynamicNavMeshFile(dynamicNavMeshFileState, { whole: false }),
      platformModules(platformModuleState, { writeList: false, packages: PLATFORM_PACKAGES }),
    ],
    rolldownOptions: {
      output: {
        entryFileNames: "worker-[name]-[hash].js",
        codeSplitting: workerCodeSplitting([platformModuleGroup(platformModuleState)]),
      },
    },
  },
  // Localhost only by default; `--host` opts in to LAN access (see README).
  server: {
    port: 5174,
  },
});
