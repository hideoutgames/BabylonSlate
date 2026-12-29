import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

const REACT_PATTERNS = ["react", "react/*", "react-dom", "react-dom/*"];
const BABYLON_PATTERNS = ["@babylonjs/*", "@babylonjs/**"];
const CAPACITOR_PATTERNS = ["@capacitor/*", "@capacitor/**"];

/**
 * A workspace reaches another only through that package's name and declared exports, never by a relative path into
 * its `src` or into another app: such a path skips the dependency declaration and the export list.
 */
const CROSS_WORKSPACE_PATTERNS = [
  {
    regex: "^(\\.\\./)+((packages|apps)/)?[^./][^/]*/src(/|$)",
    message:
      "Import another workspace through its package name and a declared export, not a relative path into its src.",
  },
  {
    regex: "^(\\.\\./)+(editor|player|desktop|docs)/",
    message: "Import another app through its package name and a declared export, not a relative path.",
  },
];

/**
 * Import-boundary rules from engineplan section 2.2. Patterns are used rather
 * than exact paths because Babylon and Capacitor are normally imported by
 * subpath, which an exact-name rule would not catch. Every boundary keeps the
 * cross-workspace patterns, because a later `no-restricted-imports` block replaces an earlier one's options.
 */
function boundary(name, files, groups, paths = []) {
  const patterns = [...groups, ...CROSS_WORKSPACE_PATTERNS];
  return {
    name,
    files,
    rules: {
      "no-restricted-imports": [
        "error",
        paths.length ? { patterns, paths } : { patterns },
      ],
    },
  };
}

/** Workspace files no narrower boundary covers still keep the cross-workspace patterns. */
const workspaceImports = boundary(
  "boundary/workspaces",
  ["apps/**/*.{ts,tsx,mjs,js}", "packages/**/*.{ts,tsx,mjs,js}"],
  [],
);

/**
 * Babylon marks every index barrel side-effectful, so one value import from the `@babylonjs/core` root bundles
 * all of Babylon. Code imports Babylon by module; type imports are erased. Tests follow the same rule: in a test the
 * root costs each isolated file about a second of loading and registers what production code would have to import.
 */
const BABYLON_ROOT_VALUE_IMPORT = {
  name: "@babylonjs/core",
  allowTypeImports: true,
  message:
    "Import Babylon values from their module (@babylonjs/core/<Path>/<module>), not the package root, which bundles all of Babylon.",
};

/** A boundary for code that may import Babylon: it also rejects value imports from the package root. */
function babylonBoundary(name, files, groups) {
  return boundary(name, files, groups, [BABYLON_ROOT_VALUE_IMPORT]);
}

const PURE_PACKAGE_GROUPS = [
  {
    group: REACT_PATTERNS,
    message:
      "core, assets, edit, object-model, bridge, runtime, debugger, anim-graph, behaviour-tree, shader-graph, particle-graph, input, scripting, scripting-nodes, exporter, source-control, and test-kit must not import React (engineplan section 2.2).",
  },
  {
    group: BABYLON_PATTERNS,
    message:
      "core, assets, edit, object-model, bridge, runtime, debugger, anim-graph, behaviour-tree, shader-graph, particle-graph, input, scripting, scripting-nodes, exporter, source-control, and test-kit must not import Babylon (engineplan section 2.2).",
  },
  {
    group: CAPACITOR_PATTERNS,
    message: "Only vfs adapters may import Capacitor (engineplan section 2.2).",
  },
];

const pureNoReactNoBabylon = boundary(
  "boundary/pure-packages",
  [
    "packages/core/**/*.{ts,tsx}",
    "packages/assets/**/*.{ts,tsx}",
    "packages/edit/**/*.{ts,tsx}",
    "packages/object-model/**/*.{ts,tsx}",
    "packages/bridge/**/*.{ts,tsx}",
    "packages/runtime/**/*.{ts,tsx}",
    "packages/anim-graph/**/*.{ts,tsx}",
    "packages/behaviour-tree/**/*.{ts,tsx}",
    "packages/shader-graph/**/*.{ts,tsx}",
    "packages/particle-graph/**/*.{ts,tsx}",
    "packages/input/**/*.{ts,tsx}",
    "packages/scripting/**/*.{ts,tsx}",
    "packages/scripting-nodes/**/*.{ts,tsx}",
    "packages/exporter/**/*.{ts,tsx}",
    "packages/source-control/**/*.{ts,tsx}",
    "packages/test-kit/**/*.{ts,tsx}",
  ],
  PURE_PACKAGE_GROUPS,
);

/**
 * The debugger is a pure package that takes only types from the bridge, which
 * owns the diagnostic wire types. It repeats the pure-package groups because a
 * later `no-restricted-imports` block replaces an earlier one's options.
 */
const debuggerTypesFromBridge = boundary(
  "boundary/debugger",
  ["packages/debugger/**/*.{ts,tsx}"],
  [
    ...PURE_PACKAGE_GROUPS,
    {
      group: ["@haptic/bridge", "@haptic/bridge/*"],
      allowTypeImports: true,
      message: "debugger may import only types from @haptic/bridge.",
    },
  ],
);

/**
 * Physics talks directly to `@babylonjs/havok` WASM (3D) and Rapier2D WASM (2D)
 * with zero `@babylonjs/core` dependency. It may import `@babylonjs/havok` only
 * among `@babylonjs/*` packages, and never React or Capacitor.
 */
const physicsNoReactNoCapacitor = boundary(
  "boundary/physics",
  ["packages/physics/**/*.{ts,tsx}"],
  [
    {
      group: REACT_PATTERNS,
      message: "physics must not import React (engineplan section 2.2).",
    },
    {
      // An allowlist, so @babylonjs/core and every other Babylon package are rejected by default.
      group: ["@babylonjs/*", "@babylonjs/**", "!@babylonjs/havok"],
      message:
        "physics talks directly to @babylonjs/havok WASM and must not import @babylonjs/core or other Babylon packages.",
    },
    {
      group: CAPACITOR_PATTERNS,
      message: "Only vfs adapters may import Capacitor (engineplan section 2.2).",
    },
  ],
);

/**
 * Navigation may load Recast wasm (`@recast-navigation/core` / `generators`)
 * but must not import React, Babylon, Capacitor, or `@recast-navigation/babylon`,
 * which is not a published package and must not be added (engineplan section 2.2 / §14.2).
 */
const navigationNoReactNoBabylon = boundary(
  "boundary/navigation",
  ["packages/navigation/**/*.{ts,tsx}"],
  [
    {
      group: REACT_PATTERNS,
      message: "navigation must not import React (engineplan section 2.2).",
    },
    {
      group: BABYLON_PATTERNS,
      message:
        "navigation may load recast wasm but must not import Babylon (engineplan section 2.2).",
    },
    {
      group: ["@recast-navigation/babylon", "@recast-navigation/babylon/*"],
      message:
        "@recast-navigation/babylon is not a published package and must not be added (engineplan section 2.2).",
    },
    {
      group: CAPACITOR_PATTERNS,
      message: "Only vfs adapters may import Capacitor (engineplan section 2.2).",
    },
  ],
);

const vfsNoReactNoBabylon = boundary(
  "boundary/vfs",
  ["packages/vfs/**/*.{ts,tsx}"],
  [
    {
      group: REACT_PATTERNS,
      message: "vfs must not import React (engineplan section 2.2).",
    },
    {
      group: BABYLON_PATTERNS,
      message: "vfs must not import Babylon (engineplan section 2.2).",
    },
  ],
);

const renderNoReact = babylonBoundary(
  "boundary/render",
  ["packages/render/**/*.{ts,tsx}"],
  [
    {
      group: REACT_PATTERNS,
      message: "render must not import React (engineplan section 2.2).",
    },
    {
      group: CAPACITOR_PATTERNS,
      message: "Only vfs adapters may import Capacitor (engineplan section 2.2).",
    },
  ],
);

/** Construct Babylon Texture only in resource-cache.ts (engineplan §2.4). */
const TEXTURE_CACHE_ONLY = {
  selector:
    "NewExpression[callee.name='Texture'], NewExpression[callee.property.name='Texture']",
  message:
    "Construct textures only via ResourceCache (engineplan section 2.4).",
};

/** Engine surfaces draw the unlit Material (unlit-material.ts), never a StandardMaterial of their own. */
const NO_STANDARD_MATERIAL = {
  selector:
    "NewExpression[callee.name='StandardMaterial'], NewExpression[callee.property.name='StandardMaterial']",
  message:
    "Draw engine surfaces with the unlit Material (setUnlitMaterial), not a StandardMaterial.",
};

/**
 * Render's construction bans. A later `no-restricted-syntax` block replaces an earlier one's options, so each file
 * set lists every ban it keeps: resource-cache.ts constructs textures.
 */
const RENDER_SYNTAX_EXCEPTIONS = {
  "packages/render/src/resource-cache.ts": [NO_STANDARD_MATERIAL],
};
const renderConstructionBans = [
  {
    name: "boundary/render-construction",
    files: ["packages/render/src/**/*.{ts,tsx}"],
    ignores: ["packages/render/src/**/*.test.ts", ...Object.keys(RENDER_SYNTAX_EXCEPTIONS)],
    rules: { "no-restricted-syntax": ["error", TEXTURE_CACHE_ONLY, NO_STANDARD_MATERIAL] },
  },
  ...Object.entries(RENDER_SYNTAX_EXCEPTIONS).map(([file, bans]) => ({
    name: `boundary/render-construction:${file}`,
    files: [file],
    rules: { "no-restricted-syntax": ["error", ...bans] },
  })),
];

const uiNoBabylonNoCapacitor = boundary(
  "boundary/ui-packages",
  [
    "packages/ui/**/*.{ts,tsx}",
    "packages/editor-kit/**/*.{ts,tsx}",
    "packages/graph-ui/**/*.{ts,tsx}",
  ],
  [
    {
      group: BABYLON_PATTERNS,
      message:
        "UI packages never draw; the editor app does, through functions of @haptic/render.",
    },
    {
      group: CAPACITOR_PATTERNS,
      message: "Only vfs adapters may import Capacitor (engineplan section 2.2).",
    },
  ],
);

const playerNoReactNoCapacitor = babylonBoundary(
  "boundary/player",
  ["apps/player/**/*.{ts,tsx}"],
  [
    {
      group: REACT_PATTERNS,
      message: "apps/player must not import React (engineplan section 15).",
    },
    {
      group: CAPACITOR_PATTERNS,
      message: "apps/player must not import Capacitor (engineplan section 15).",
    },
    {
      group: [
        "@haptic/assets/hasset", "@haptic/navigation/bake", "@haptic/render/convert-obj-to-glb", "@haptic/render/convert-stl-to-glb",
        "@recast-navigation/generators", "@babylonjs/serializers", "@babylonjs/serializers/**", "zod", "@noble/hashes", "@noble/hashes/**",
        "@haptic/assets/msdf-atlas", "@haptic/assets/msdf-atlas-client", "fontkit", "fontkit/**",
      ],
      message: "Editor-only code (asset files, navmesh baking, model conversion, MSDF atlas generation) must stay out of exported games.",
    },
  ],
);

const APP_CAPACITOR_GROUP = {
  group: CAPACITOR_PATTERNS,
  message: "UI must not call Capacitor directly; go through @haptic/vfs.",
};

const appNoCapacitor = babylonBoundary(
  "boundary/app",
  ["apps/editor/src/**/*.{ts,tsx}"],
  [
    APP_CAPACITOR_GROUP,
  ],
);

/**
 * Editor components and panels, and the hooks they use, draw through functions of `@haptic/render`, so they
 * construct nothing of Babylon's and call none of its statics. They may name its types. Tests and the browser proof hooks (`src/testing`) build scenes.
 */
const APP_BABYLON_MESSAGE = "The editor draws through functions of @haptic/render; import only types from Babylon.";
const appBabylonTypes = boundary(
  "boundary/app-babylon-values",
  ["apps/editor/src/**/*.{ts,tsx}"],
  [APP_CAPACITOR_GROUP, { group: BABYLON_PATTERNS, allowTypeImports: true, message: APP_BABYLON_MESSAGE }],
);
const appNoBabylonValues = {
  ...appBabylonTypes,
  rules: {
    ...appBabylonTypes.rules,
    // `no-restricted-imports` does not see `import()`, whose path is a string or a template.
    "no-restricted-syntax": [
      "error",
      ...["source.value", "source.quasis.0.value.raw"].map((path) => ({
        selector: `ImportExpression[${path}=/^@babylonjs\\//]`,
        message: APP_BABYLON_MESSAGE,
      })),
    ],
  },
  ignores: [
    "apps/editor/src/testing/**",
    "**/*.test.{ts,tsx}",
  ],
};

export default defineConfig(
  {
    ignores: [
      "dist",
      "ios",
      "android",
      "node_modules",
      "coverage",
      "playwright-report",
      "test-results",
      ".cache",
      "apps/docs/.vitepress/cache",
      "apps/docs/.vitepress/dist",
      "apps/player/dist",
      "apps/editor/dist",
      "apps/desktop/dist",
      // Vendored decoder builds: no rule applies to them, and parsing them costs seconds per run.
      "apps/editor/public/basis/basis_encoder.js",
      "apps/editor/public/draco/draco_wasm_wrapper_gltf.js",
      "apps/editor/public/ktx2/babylon.ktx2Decoder.js",
      "apps/editor/public/ktx2/msc_basis_transcoder.js",
      "apps/editor/public/meshopt/meshopt_decoder.js",
    ],
  },
  {
    ...js.configs.recommended,
    // Node tooling: root scripts plus app-local scripts (apps/*/scripts).
    files: ["**/scripts/**/*.mjs", "eslint.config.js", "eslint.promises.config.js"],
    languageOptions: { globals: globals.node },
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      // Classic hooks rules only. The plugin's React Compiler rules (refs,
      // set-state-in-effect, immutability, ...) are intentionally not enabled.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
    },
  },
  workspaceImports,
  pureNoReactNoBabylon,
  debuggerTypesFromBridge,
  physicsNoReactNoCapacitor,
  navigationNoReactNoBabylon,
  vfsNoReactNoBabylon,
  renderNoReact,
  ...renderConstructionBans,
  uiNoBabylonNoCapacitor,
  appNoCapacitor,
  appNoBabylonValues,
  playerNoReactNoCapacitor,
  {
    files: ["apps/desktop/**/*.ts", "apps/player/vite.config.ts", "apps/editor/vite-player-host.ts", "packages/build-config/**/*.ts"],
    languageOptions: { globals: globals.node },
  },
);
