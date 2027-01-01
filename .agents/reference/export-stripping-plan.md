# Export Stripping Plan

Deferred design for per-project feature stripping: an exported game ships only the engine code its project uses. None of it is built. The first step of [Order](#order) writes the reference (a section of `architecture/exporter.md` and the player's feature registry); until then this file is the source of the decisions, and [engine-plan.md](engine-plan.md#export-stripping-planned) points here.

The aim is load time on the baseline iPad: less JavaScript to download, parse and compile before the first frame. Every export today carries the whole engine, about 2.7 MB gzipped at start whatever the game uses ([Feature inventory](#feature-inventory)).

## Scope

- In: prebuilt optional feature files in the player build, a feature list in `game.json` that the exporter computes from the export closure, the player loading only the listed features, export-time and player-side checks for a missing feature, a project setting that forces features in, and leaving the debugger and console out of games exported without the debugger.
- In, separately: the in-process runtime fallback, to remove or to load only when it is needed ([S0](#order)).
- Done, as ordinary bundle work (January 2027): code no game runs is out of the player, and its build fails when some comes back ([`vite-left-out-modules.ts`](../../apps/player/vite-left-out-modules.ts)): the editor's orbit camera, shapes and icons, the capture of a Simulation, and the inputs of Babylon's free camera. The rectangular lights' table is a data file a page loads when it needs it.
- Out: bundling per export (no bundler exists where exports run), changing what any feature does, stripping inside the editor bundle (editor Play keeps every feature), stripping assets (the closure already does), and dead-code removal that needs no project knowledge (ordinary bundle work, not this plan).

## How exports are assembled today

Check these against the code before building; they are a starting map, not a contract.

- **One prebuilt player per editor build.** The editor's `build` script builds `apps/player` first, and the player dist ships inside the editor as `player/` with `player-files.json` listing its files ([`apps/player/vite.config.ts`](../../apps/player/vite.config.ts)). No export runs a bundler: exports run in the browser, in the Electron editor and on iPad, none of which has the player's sources or a bundler.
- **Export copies a selection of those files.** `loadPlayerDistFiles` ([`apps/editor/src/services/load-player-files.ts`](../../apps/editor/src/services/load-player-files.ts)) fetches them; `exportGame` ([`packages/exporter/src/export-game.ts`](../../packages/exporter/src/export-game.ts)) passes them through `selectPlayerRuntimeFiles` ([`packages/exporter/src/player-files.ts`](../../packages/exporter/src/player-files.ts)), which already drops the Havok files without a 3D Scene, the Rapier files without a 2D Scene or physics Scene Layer, the platform modules of other platforms and the Preview diagnostics; then it writes `index.html`, the app icon, `game.json` and the asset files. Desktop, Android and iOS packages wrap the same files ([exporter.md](architecture/exporter.md#native-packages)); Preview Build packs the same way into memory ([exporter.md](architecture/exporter.md#preview-build)).
- **Layout.** `player.js` holds every page module a game runs; the game worker has its entry file and start chunks; the wasm glue for Rapier, Havok and Recast loads on demand in both ([exporter.md](architecture/exporter.md#files-and-catalog)).
- **The precedent to follow: platform modules.** A platform module is a whole file in a chunk of its own; plain code loads it only with `import()` behind a platform check; the build fails when a file mixes conditions or plain code imports one statically (`platformModuleProblems` in [`apps/player/vite-platform-modules.ts`](../../apps/player/vite-platform-modules.ts)); the build writes `platform-modules.json` and the exporter drops the files whose condition fails. Feature files work the same way, keyed by feature instead of platform.
- **What the exporter already knows:** the asset closure (`collectExportReachability` in [`packages/exporter/src/closure.ts`](../../packages/exporter/src/closure.ts)), every reached document parsed once, component class ids in Scenes, Scene Layers, Prefabs and Classes, asset types, project and render settings, each Scene's physics world, compiled graph code and `bundleDebugger`.

## Mechanisms

| Mechanism | Build | Player | Verdict |
| --- | --- | --- | --- |
| **M1** Prebuilt optional feature files, chosen at export from a feature list | Code-splitting groups put each feature's page modules in `player-feature-<name>.js` and its worker modules in a worker feature chunk; the build writes `feature-modules.json` (file to feature) and fails when plain code imports a feature module statically or a file mixes features | A feature registry maps component class ids, asset types and runtime services to loaders; boot loads the features `game.json` lists before the first Scene realizes | **Chosen.** Works where exports run, reuses the platform-module checks, and a full export behaves as today |
| M2 A few prebuilt player variants (full, 2D, 3D core) | One player build per variant with compile-time flags | Nothing new | Rejected: each variant adds about 3 MB to the editor and its build time, combinations multiply, and a coarse split saves far less than M1 |
| M3 Lazy files the exporter may omit, loaded at first use, tolerated when missing | As M1 without the build check | Loads on demand | Rejected: a wrong omission becomes a 404 or a stub call in a shipped game |
| M4 Bundling per export | A bundler and the player's sources in every editor | None | Rejected: impossible in the browser and on iPad without shipping a bundler and the engine sources |

## Feature inventory

Measured with the [method](#measurement-method) on 2026-12-20 at commit `418671cf2`: `main` at `8e98e3b85` plus the bundle reductions that removed about 120 KB of player JavaScript (glTF material modules, unused texture loaders, per-builder mesh imports, `sideEffects` for input, debugger and scripting). The player's JavaScript was then 2,790,167 bytes gzipped (test-mode build); on a `main` without those reductions it was 2,910,507 and the figures below are the same except glTF loading, which is about 84 KB larger. Figures are gzip savings when the feature's modules are stubbed; **Start** counts `player.js` and the game worker's start chunks, **Total** every player file. A shared dependency is freed only when every user of it goes, so single-feature figures do not add up.

Rows marked * were measured again on 2027-01-01, after the ordinary removals above, with the player at 3,024,358 bytes. It had grown by about 340 KB in the twelve days between, before they took 109 KB out. The other rows are of December and are likely too low by 10 to 20%. The modules of a feature were chosen by name both times, so a part of a difference can come from another choice, most of all for the debugger.

| Feature | Total (KB) | Start (KB) | Known at export from |
| --- | --- | --- | --- |
| In-process runtime fallback * (page copy of the game runtime) | 513.9 | 468.7 | Not a feature: the fallback when the game worker cannot start; [S0](#order) |
| Navigation * (runtime and Recast) | 132.4 | 50.0 | NavMesh and NavAgent components, navmesh sidecars, navigation nodes |
| Water * | 118.6 | 115.9 | Water component class ids |
| Particles * (renderer, with Babylon's particle systems, the graph compiler and the runtime) | 114.5 | 114.5 | ParticleComponent, particle assets, spawn nodes with an asset reference |
| Physics 2D (Rapier) | 83.9 | 5.5 | Each Scene's physics world, physics Scene Layers (wasm already stripped) |
| glTF and model loading | 76.3 | 76.3 | Model assets in the closure |
| Debugger, console and inspector * (118.9 with Babylon's `StandardMaterial`, which only its debug lines and type checks hold) | 100.4 | 100.3 | `bundleDebugger` |
| Physics 3D (Havok) | 54.9 | 17.8 | Each Scene's physics world (wasm already stripped) |
| Model automatic LOD | 43.0 | 22.8 | A Model's `autoLod` |
| Animation Graph | 42.8 | 42.8 | AnimationGraphComponent, Animation Graph assets |
| Save Game | 35.4 | 28.2 | Save Game asset, SaveGameComponent |
| Audio | 34.1 | 34.1 | Audio assets, AudioComponent |
| Behaviour Tree | 26.8 | 26.8 | BehaviourTreeComponent, Behaviour Tree assets |
| 2D text (bitmap and MSDF) | 23.9 | 23.9 | Text components, Fonts |
| Spatial effects (AO, SSR, volumetrics) | 23.0 | 23.0 | Render settings, post-process chains |
| Mirrors and reflection probes | 18.1 | 18.1 | MirrorComponent, ReflectionProbeComponent |
| Portals * | 18.5 | 18.5 | PortalComponent |
| Cables and splines | 17.1 | 17.1 | CableComponent, SplineComponent |
| Outlines | 16.7 | 16.7 | OutlineComponent, outline settings |
| Landscape and foliage | 15.5 | 15.5 | LandscapeComponent, FoliageComponent |
| UI controls 2D and joystick | 10.7 | 10.7 | 2D control components |
| Timeline | 10.5 | 10.5 | Timeline assets |
| Ragdolls | 10.4 | 10.4 | RagdollComponent |
| Lattice deformers | 10.2 | 10.2 | DeformerComponent |
| Tilemaps | 9.4 | 9.4 | TilemapComponent |
| Post-process materials and panels | 8.4 | 8.4 | Render settings, Scene Layer post-processing panels |
| Decals | 7.9 | 7.9 | DecalComponent |
| 3D text | 6.6 | 6.6 | Text3DComponent |
| Navigation debug overlay | 6.2 | 6.2 | Debug only |
| 2D lights and shadows | 5.7 | 5.7 | Light2DComponent |
| FSR upscaling | 3.6 | 3.6 | Render settings |
| Input gestures, motion and gamepad | 3.2 | 3.2 | Input assets (partly) |
| Fog volumes | 2.2 | 2.2 | FogVolumeComponent |

Combined profiles, each one build with all of its stripped features stubbed together:

- **Small 3D game** (keeps models, Havok, audio, 2D text, UI controls, Save Game): 818 KB less in total, **635 KB less at start**.
- **2D game** (keeps Rapier, sprites, tilemaps, particles, audio, text, UI controls, Save Game, Behaviour Trees, Timeline): 682 KB less in total, **540 KB less at start**.

S0 saves up to about 469 KB more at start for either, partly overlapping what the profiles already remove. The profiles are of December.

**Not knowable at export:** an **Add Component** node whose Class input is wired (a value at run time), Code assets and Execute Script bodies (any engine API), and gameplay Extension game libraries (they add components and spawn Classes through the object API). [Decisions](#decisions) says how these count.

## Failure and checks

- Without checks, a wrongly omitted feature fails in the shipped game: a stub call, a missing file or a component that silently draws nothing.
- **Export time:** the exporter computes the required features from the closure, counts every unknowable use as needing every feature it could reach, adds the project's always-included features, writes the list to `game.json` `features` and selects the files. A feature the closure needs whose file is missing from the player build fails the export by name.
- **Player:** before a Scene, Scene Layer or spawned Class realizes, its components and assets are checked against `features`; a missing one stops the game on the fatal error screen naming the feature and the asset that needed it (`player.feature.missing`), never a silent gap. Feature loading happens at boot, inside the existing scene-load readiness, never on a per-frame path.
- **Build:** the feature-module check (no static import of a feature module from plain code, no mixed files) and `scripts/chunk-cycles.mjs` (a lazy worker chunk must not import the worker entry file).

## Effects

- **Editor Play** runs in the editor's own bundle, which keeps every feature, so Play never shows a stripping mistake.
- **Preview Build** uses the same stripped selection as a real export ([Decisions](#decisions)), so stripping is exercised before any export. It keeps bundling the debugger, as today.
- **Extensions:** gameplay Extension game libraries run in the game worker without Babylon, so they cannot draw directly, but they add components and spawn Classes; they count as unknowable usage unless a later manifest field lets an Extension declare the features it needs.
- **Layout:** "one player bundle" becomes a core `player.js` plus the selected `player-feature-*.js` files on the page and worker feature chunks, up to about 20 more files, well under the itch.io cap of 1000 ([engine-plan.md](engine-plan.md#export-and-distribution)). exporter.md's file layout and `selectPlayerRuntimeFiles` change with it.
- **Budgets:** the Player JavaScript budget keeps measuring the whole player; stage 1 adds a budget for a minimal export's start files.

## Order

1. **S0: the in-process runtime fallback.** The page's own copy of the game runtime, for when starting the game worker throws. Which of these is [open](#open-decisions):
   - **Remove it.** 514 KB less in total and 469 KB less at start for every game, and each runtime change then counts once in the Player JavaScript budget, not twice. Where no worker can be made the game shows its fatal error screen.
   - **Load it late.** Its own file, loaded only then; the fallback branch of `apps/player/src/boot.ts` becomes async. 469 KB less at start; total size unchanged.

   When it runs: only when `new Worker` or the first post to it throws. A worker whose file does not load, that stops or never answers ends the game with the error screen already. In Chromium `new Worker` throws on a page opened from a file, where the browser refuses `player.js` itself so no game starts, and in a frame sandboxed without `allow-same-origin`, where a game starts only from a server that allows every origin, and then does run on the page (tried). A policy that forbids workers gives an error event, not a throw. The desktop, Android and iOS games serve page and worker from one origin (`app://game`, `https://appassets.androidplatform.net`, `app://game`) under a policy with `worker-src 'self'`, so nothing there should throw; that was read, not run on a device.
   Tests: the player's fallback path (unit), Export, Preview Build and Play browser specs, chunk-cycles, a start-files budget.
2. **S1: infrastructure and the largest features.** Feature chunk groups and the build check, `feature-modules.json`, the player's feature registry and boot loading, exporter detection and `game.json` `features`, the export-time and player-side checks, the always-included setting, debugger stripping. First features: water, particles (renderer, graph compiler, runtime), navigation, debugger and console. Up to about 465 KB less in total and 380 KB at start for a game that uses none of them (the single figures added up). Tests: exporter detection on fixtures, unknowable usage included; the build check (as `vite-platform-modules.test.ts`); the player's missing-feature error; a Feature Test export with every feature; a minimal export that boots without the stripped files; a game that adds a stripped feature's component at run time stops with the named error; the minimal-export budget.
3. **S2: the remaining 3D features.** Animation Graph, Behaviour Tree, glTF loading and automatic LOD, mirrors and probes, spatial effects, outlines, landscape and foliage, decals, cables and splines, lattice deformers, ragdolls, fog volumes, FSR, 3D text. About 300 KB more. Tests: detection fixtures and one export per feature group.
4. **S3: 2D, UI and audio.** Audio, 2D text, UI controls, tilemaps, 2D lights, Timeline, Save Game, input families. About 150 KB more, with the most unknowable usage (scripts playing sounds or showing text), so the widest inclusion rules. Tests: as S2.

## Decisions

Product decisions, 2026-12-21:

- **Unknowable usage** (a wired Add Component Class, Code assets, Execute Script, Extension game libraries) includes every feature that usage could reach, and a project setting **Always Include Engine Features** forces chosen features in.
- **Debugger and console code** is left out of a game exported without **Bundle Debugger**.
- **Preview Build** uses the same stripped selection as a real export.

## Open decisions

| Decision | Recommendation |
| --- | --- |
| File layout: one file per feature, or a few grouped files ("3D extras", "2D extras") | One file per feature: exact selection, and the file count stays far under the itch.io cap |
| When features load: at boot from `game.json` `features`, or at first use | At boot: no mid-game loads, and timing stays as today |
| Whether S0 goes first on its own | Yes: the largest single saving, and it needs no detection |
| What S0 does with the fallback: remove it, load it late, or leave it | Remove it, once an iPad and the Android app have been seen to start the worker |
| What an automatic level of detail does when its worker fails: the page's own copy of the simplifier (18.6 KB) makes the levels, or the Model has none | With S0: both are for a page that cannot make a worker |
| How many stages to build | S0 and S1 first, then measure on the iPad before S2 and S3 |

## Measurement method

- Build the player as CI measures it (`VITE_TEST_MODE=true VITE_BASE_PATH=/`, `vite build` in `apps/player`) through a wrapper Vite config that imports `apps/player/vite.config.ts` and adds two plugins to the page and the worker builds:
  - a measuring plugin that writes, per output chunk, each module's rendered length and gzip size and the chunk's own gzip size, and per build the module graph (importers and dynamic importers);
  - a stub plugin (`enforce: "pre"`) that loads every module matching a feature's path patterns as a stub: the module's named exports, read with the TypeScript parser, each `export const <name> = undefined`, its `export *` re-exports kept and a default export kept as `undefined`. The bundler then drops the feature's code and every dependency only it used, which is what an omitted feature file saves. The build-time third-party package check is left out of stubbed builds, since stubbing can remove whole packages.
- Count gzip sizes with the Node version CI uses, as `scripts/bundle-report.mjs` does: another zlib (Python's, a newer Node's) gave 10 KB less for the same player. To size one module, minify it without compression: a minifier that compresses drops what the module does not export.
- A feature's figure is the base build's gzip total minus the stubbed build's, for all files and for the start files (`player.js` and the game worker's entry and start chunks, never the on-demand wasm glue or other workers).
- The in-process fallback was measured by replacing its branch in `apps/player/src/boot.ts` with a rethrow.
- A graph-only estimate (modules unreachable once a feature's modules are removed) undercounts badly, because tree shaking keeps a module only for the exports that are used; it gave 119 KB against the measured 376 KB for the fallback, so every figure above comes from real builds.

## Not verified

- No figure was measured on an iPad or in WebKit. Sizes do not depend on the browser; the load-time effect does. Load time on the baseline A16 iPad is the measure that decides S2 and S3.
- The figures predate any implementation; each stage re-measures its own saving.
