# Engine Plan

Authoritative product and architecture plan for Haptic: goals, non-goals, binding decisions with their reasons, open work and deliberate behaviour.

- The product is **Haptic**; naming rules are under [Naming](#naming).
- Package map, data flow and contributor rules: [architecture.md](architecture.md). Per-subsystem notes: [architecture/](architecture/). Import boundaries: `no-restricted-imports` in `eslint.config.js`.
- When this file and the code disagree, the code wins; fix this file in the same change.

## Naming

- Code uses the Haptic names: the `@haptic/*` package scope, `.hasset` / `.hproject` / `.hplugin` / `.hextension` / `.htrace` files with the `HAPT` container magic, `HAPTIC_*` environment variables, `haptic:` keys, events and script URLs, and `__haptic*` test hooks.
- These keep the old name, because changing them changes an identity outside the code: the GitHub repository and its Pages URLs (`/BabylonSlate/` base path); the bundle and app id `no.hideout.babylonslate`; the native `BabylonSlate*` Capacitor plugins, Keychain and Android secret store and the private `BabylonSlate/game-saves` folder; the desktop `app://babylonslate` origin, which IPC and the Content Security Policy check; and the signing and distribution variables (`BABYLONSLATE_ANDROID_*`, `BABYLONSLATE_DISTRIBUTION`, …). Rename them only as an explicit distribution change.
- Everything a user sees is Haptic: the desktop product name (`Haptic.app`, `Haptic.exe`, the Linux `haptic` executable and `haptic.desktop` entry), the installer and update artifacts (`Haptic-<version>-<arch>.<ext>`, `Haptic-<version>-android.apk`), the iOS and Android display names, and the folder mobile projects live in: `Projects` in the app's own storage, which the iOS Files app shows inside the **Haptic** folder. It is not `Haptic/projects` because Android keeps the app-private `Haptic/` data folder in the same directory. The author stays Hideout Games.
- Files and settings saved under the old names are not read: the rename was a clean break before the first release.

## Overview and goals

A touch-first Babylon.js game engine and editor whose baseline is an 11-inch A16 iPad. Goals:

- A worker runtime that keeps physics beside game logic, so a raycast answers on the execution pin that asked.
- Self-contained `.hasset` files in a plain project folder; a compressed KTX2 texture pipeline; a visibility-gated, byte-accounted renderer sized to the iPad memory and thermal ceiling.
- Unreal-style visual scripting compiled to JavaScript, validated continuously, with a post-Preview error report that navigates back to the offending node.
- Homepage and project browser, per-document undo, touch + gamepad + keyboard/mouse input.
- 3D and 2D as flagship modes sharing one scene graph and a viewport toggle; tilemaps and a dedicated 2D physics backend.
- Behaviour trees authored in React Flow over a Recast navmesh shared by 2D and 3D.
- Built-in Git sync (clone, publish, commit, pull, push with Git LFS) and Git LFS file locking for collaboration ([Source control](#source-control)); web-only game export.
- Built and maintained by parallel autonomous agents: narrow package boundaries, deterministic tests, goldens, automated review.

Shipped systems beyond the core (do not rebuild): Save Games (typed definitions, separate preview/player storage), `MovementComponent`, Scene streaming (`SceneStreamingActor`), SceneLayers (2D overlay documents), Game/Scene Subsystems, Design / Landscape / Foliage scene modes, Water, Render Targets, lattice `DeformerComponent`, automatic Model LOD, Data Definitions / Data Trees, Tags, Editor Extensions, PBR or native CEL project rendering.

## Non-goals

- No multiplayer or networking yet. A listen-server design is planned and deferred: [Multiplayer (planned)](#multiplayer-planned).
- Games export as a web zip or a native package that wraps the same web build (Electron for desktop, the system WebView on Android) for parity. Each editor build carries, as files loaded only when packaging, the prebuilt shells for the targets its platform can build; there is no download or release step ([exporter.md](architecture/exporter.md#native-packages)). Windows and Linux ship from every editor and macOS (Apple Silicon) from the macOS desktop editor, which signs with the user's own Developer ID and notarytool keychain profile. Android ships from the desktop editors as a generated Gradle project built with the user's JDK and Android SDK and signed with their keystore (no prebuilt shell: Gradle produces both APK and App Bundle, and target-SDK updates stay in one template). iOS ships from the macOS desktop editor only, as a generated Xcode project built and signed with the user's Xcode (automatic signing for their team), so the SDK Apple requires is the user's, not a prebuilt shell's.
- No native code plugins; plugins are content and classes.
- One parent world Scene and one physics world at a time. Streaming adds owned instances beneath it; SceneLayers are a separate overlay stack.
- No live property editing of authored content while playing (stop, edit, play). Simulate edits runtime objects only; authored documents stay read-only until it stops.
- No asset marketplace or remote asset fetching.
- No line-level merge, rebase, stash or submodules: conflicts are whole-file per asset.
- Undo does not cover asset file creation or deletion; those are confirmed instead.
- No game HUD / UserInterface / widget system (removed; see Asset type catalog). The Layer Component shows a Scene Layer in the world or at a world point; it is Scene Layers, not a widget system.

## Baseline device and performance budget (rules)

Baseline: 11-inch A16 iPad, 6 GB RAM, WebGL2, WKWebView. Budgets target it; desktop and web inherit headroom.

- Play/Preview and exported games run and render at the display's refresh rate by default (`playFrameCap` 0, Display Refresh Rate); an explicit cap paces at the largest even division of the measured refresh rate at or below it, so frames stay evenly spaced ([render.md](architecture/render.md#play-presentation-and-editor-views)). Resolution is a static per-tier Resolution Scale (Low 0.75, Medium 0.85, High and Ultra 1) plus the Engine Settings hardware scaling level; there is no runtime valve, since each scale step rebuilds the frame graph (a hitch), cannot relieve CPU-bound frames and WebKit reports no GPU time to drive it.
- A **visible** editor viewport (Scene, Prefab Preview) renders continuously at Engine Settings `viewportFrameCap` (default 60), at half the cap while idle when `viewportIdleHalfRate` (**Half Rate When Idle**, default on) is set, so animated materials, water and particles keep moving while the editor gets main-thread headroom ([render.md](architecture/render.md)). Hidden, zero-size, obstructed, modal-covered, backgrounded or Play-paused viewports render **zero** frames. Never dirty-skip a visible viewport.
- A game frame (its logic plus the physics steps it runs) fits the display's frame interval minus about 1 ms (15.7 ms at 60 Hz, 7.3 ms at 120 Hz), script and physics timed separately even though one worker runs both. Script cost scales with the display rate (logic runs once per frame: 2× at 120 Hz, 2.4× at 144 Hz) while physics cost per second stays at the Physics Rate, lumpy per frame above it (frames with zero or one step). The baseline 60 Hz A16 iPad is unchanged; a 120 Hz ProMotion device doubles script CPU per second and halves the frame budget, so a project that is script-heavy there sets a Play Frame Cap. An overrun lags logic; the renderer keeps drawing the latest snapshot. The Stats HUD, the Profiler and traces judge a frame by this budget (`gameFrameBudgetMs`: the paced frame interval less 1 ms, at least 2 ms, 60 Hz until measured), from the interval the host paces game frames at ([debugger.md](architecture/debugger.md)).
- Draw calls in the low hundreds (HUD warns at 400). Prefer instancing and merged static geometry.
- Memory budgets are accounted, not measured (Safari has no `performance.memory`, the web has no pressure event); the Electron and Capacitor hosts also report real process memory (`HostMemoryStats`, [device-memory.ts](../../packages/vfs/src/device-memory.ts)) in the Stats HUD and Copy Details, for diagnosis only. Defaults: texture budget per quality level (Low 384 MiB to Ultra 2 GiB) with unreferenced-LRU trim to 80%, never above the device profile's ceiling (768 MiB on phones and tablets); decoded audio 256 MiB LRU plus 32 voices; geometry warns at 512 MB (HUD only, not an LRU). Smaller iPad figures appear in settings copy as suggestions only. Constants: [perf-ceilings.ts](../../packages/render/src/perf-ceilings.ts), [stats.ts](../../packages/debugger/src/stats.ts).
- WebGL2 is the only GPU backend. WebGPU was removed to keep WebGL2 simple to maintain; it may return later as a deliberate re-introduction.
- CI enforces stats cadence, zero frames when obstructed and the draw-call warning, and holds GPU resources to exact counts rather than budgets: programs and textures across quality steps and Play stops ([create-engine.quality-memory.test.ts](../../packages/render/src/create-engine.quality-memory.test.ts)), released Effects ([scene-effects-graph.test.ts](../../packages/render/src/scene-effects-graph.test.ts)), the managed render-target ledger ([managed-render-resources.test.ts](../../packages/render/src/managed-render-resources.test.ts)) and render passes on real WebGL2 ([haptic-contact-shadows.spec.ts](../../e2e/haptic-contact-shadows.spec.ts)). The frame budget and byte ceilings are runtime HUD reports. A16 60 fps and 120 Hz ProMotion frame pacing are unproven on hardware ([device checks](development.md#device-checks-for-the-frame-model)).
- Desktop or SwiftShader numbers are not A16 qualification; do not quote device savings without a device profile.

## Target architecture

### Threading model

- Main thread: React editor UI, the Babylon renderer (editor and Play views), the bridge host. Game worker: frame scheduler, World, compiled scripts, physics, navigation queries and crowd, Animation Graph and behaviour-tree evaluators. The runtime also runs in-process so tests drive it deterministically without workers.
- Two transport classes. Hot transforms use a double-buffered `Float32Array`: `SharedArrayBuffer` + `Atomics` seq-lock when `crossOriginIsolated`, else transferable ping-pong (the worker currently always transfers; at most two pose snapshots in flight). Structural changes (spawn, despawn, mesh/material assignment, audio, particles) use a reliable ordered message channel, never the snapshot buffer.
- Cross-origin isolation is not guaranteed (GitHub Pages cannot set COOP/COEP): `coi-serviceworker.js` is vendored in `public/`. SAB is an optimisation, never a requirement; both transports are tested. The worker re-wraps every response to add the isolation headers; a null-body status (101, 103, 204, 205, 304) is re-wrapped without a body, because WebKit answers a revalidated script with a 304 that still carries an empty body stream, and wrapping that body failed the load (the Play worker's module). It always asks for COEP `require-corp`, never `credentialless`, which WebKit does not implement: a navigation its live worker answered with it (a reload) was not isolated.
- **Physics lives in the game worker** because `LineTrace`, overlaps and sweeps must return on the calling pin; across a worker boundary every one becomes latent. The physics backend interface stays transport-agnostic so a split stays possible. The shared tick budget is the accepted trade.
- Game logic (Event Tick, scripts, timers, tweens, input) runs once per presented frame with a variable Delta Seconds (the frame's real delta, clamped to Max Physics Steps per Frame physics steps, × time dilation); physics steps at the project's Physics Rate (default 60 Hz, at most Max Physics Steps per Frame steps, default 4, the excess dropped) from a real-time accumulator inside the frame. Play is not deterministic; tests, Step and trace replay drive explicit fixed frames. The page sends one frame signal per presented frame and shows each paired frame's pose as it is; physics poses are interpolated for display in the worker between their last two steps, and scripts read that displayed pose (as in Unity), while queries see the last step. The render side interpolates only when pairing breaks.
- One world-space contract: hierarchies compose before snapshots and body updates; physics results convert back to actor-local. Visuals stay hidden until a snapshot supplies their transform.
- No user-visible actor limit: recyclable dense slots and geometrically growing, generation-tagged layouts (256 is only the initial allocation).
- **One `Engine` per open project, many `Scene`s.** Play adds a Scene bound with `registerView(canvas, undefined, true)` and never creates an Engine (WebGL contexts are capped and Play is pressed hundreds of times). Prefab and Material previews draw on the same Engine through RTT + 2D blit. Preview Build's iframe is a separate document with its own Engine and must release it on close.
- Disposal is explicit and refcounted (Babylon does not garbage-collect GPU resources). Tests assert live object counts and `engine.getLoadedTexturesCache()` do not grow across a Play cycle.
- Play physics matches Preview Build: Havok loads lazily from a deployment-base-aware URL; hosts wait for the requested engines and stop with a diagnostic on init failure rather than simulating approximately.
- The editor render loop pauses while Play or Preview Build runs; Play disables docked Scene views for the session and re-enables them on close.

### Monorepo layout

`apps/` (editor, player, desktop, docs), `packages/` (24 packages, mapped in [architecture.md](architecture.md)), `engine-content/` (default skybox, billboards, starter art), `engine-plugins/`, `engine-extensions/`. Old names `shared`, `storage`, `engine`, `graph` are gone. Layering decisions:

- Pure packages (core, assets, edit, object-model, scripting, debugger, graph IRs, input, exporter, source-control, …) import neither React nor Babylon; they hold most engine logic and test fast.
- `assets` owns texture **encoding** (Basis wasm, no Babylon); `render` owns **decoding** (`KhronosTextureContainer2`).
- `physics` talks directly to `@babylonjs/havok` WASM (3D) and Rapier2D WASM (2D) with zero `@babylonjs/core`, so the game worker stays completely Babylon-free. `navigation` may load Recast wasm but not Babylon.
- Only `vfs` adapters touch Capacitor; platform detection is `getHostPlatform()`.

### Units

- **One world unit is one centimetre** in 3D, one pixel of 2D world content at the default Pixels per Unit (1), and one design pixel in Scene Layers, so 3D, 2D and layers share one scale. Real-world defaults are written in metres through `UNITS_PER_METRE` (100) in [`world-units.ts`](../../packages/core/src/world-units.ts): gravity `DEFAULT_GRAVITY` (0, -981, 0), the Movement capsule 40 × 180, a default camera 12 m out with 10 cm / 1 km clip planes, 1.5 m engine primitives (`PRIMITIVE_MESH_DIMENSIONS`), 1 m scale-sized volumes (`VOLUME_UNIT_SIZE`). glTF / OBJ / FBX / STL import at `DEFAULT_MODEL_IMPORT_SCALE` (100). Physics engines are told the scale (Rapier `lengthUnit`, Havok's speed limit) and inverse-square light falloff measures in metres, so Intensity keeps its meaning ([physics](architecture/physics.md#units)).

### Babylon integration constraints

- Babylon is left-handed (X right, Y up, Z into the screen). `scene.useRightHandedSystem` stays `false`; 2D conventions derive from it.
- 3D physics: direct `@babylonjs/havok` WASM C-API (`HP_World_*`, `HP_Body_*`, `HP_Shape_*`, `HP_Constraint_*`, `HP_QueryCollector_*`), Havok wasm loaded with `locateFile`, zero `@babylonjs/core` in the worker. `runtime` talks only to `PhysicsBackend`. Bodies never cross threads. 2D uses Rapier.
- Movement beside a dynamic Rigid Body steers that body's horizontal velocity and leaves gravity, collisions and impulses to physics (rotation locked); without a Rigid Body, or beside a kinematic one, a character controller moves a kinematic capsule. A static Rigid Body, Nav Agent, Ragdoll, Water Buoyancy or a second Movement stops it.
- Gameplay owns animation time: evaluators run in the worker and send state, normalised time and weights; the main thread poses clips with its own pose evaluator and never lets Babylon play gameplay animation (replay would break).
- The game HUD / UserInterface system is removed. Editor chrome and debug overlays (Print, Stats) are DOM. SceneLayers are 2D actor documents on a session compositor, not a HUD revival.
- Materials lower to NodeMaterial blocks, not shader source; the catalog is a curated view over blocks and composes missing builtins from blocks. `CustomBlock` (the Custom GLSL node) is the shader-source escape hatch. Materials pre-warm at load.
- Particle Graphs are our own IR lowered onto Node Particle blocks; never the NPE UI, snippet server, CDN or Babylon JSON.
- glTF import keeps the original bytes as a chunk plus extracted metadata; the runtime loads through Babylon's loader (the one non-pure importer, deliberately). FBX, OBJ and STL convert to GLB in the editor first.
- The KTX2 transcoder is self-hosted via `KhronosTextureContainer2.URLConfig` and must ship in the editor, player and every export.
- WebGL context loss is normal on iPad: restore keeps the hardware scaling level, Babylon rebuilds retained resources (the ResourceCache is not flushed), materials invalidate and the Output Log reports it.
- iOS blocks audio until a gesture: both hosts unlock on the first touch, never at load.
- `NullEngine` is the `render` test seam (and headless model-import converter); worker physics no longer uses it.
- Babylon is pinned to an exact version with a repository patch ([patches/](../../patches/), [pnpm-workspace.yaml](../../pnpm-workspace.yaml)); upgrades re-validate the patch.

### iPad memory and thermal architecture

Memory is a cliff (WKWebView kills the tab, it does not swap); sustained power is a slope (throttling slows the rest of the session).

- **Resolution is the cheapest lever.** The Engine uses `adaptToDeviceRatio: false`; `setHardwareScalingLevel` is the single knob for the editor default, Play quality tier, user preference and `quality resolution`; the level is static, set by the last of the tier's Resolution Scale and Engine Settings. Anti-aliasing has no device-class cap: the iPad baseline takes the same tiers as every other device (with the default MSAA method: Low FXAA, Medium and High MSAA 2x, Ultra MSAA 4x), limited only by the device's own sample count ([render.md](architecture/render.md#rendering-settings)).
- **One GPU texture per asset across Scenes.** Babylon caches `InternalTexture` per Engine keyed by URL *and* sampling flags, so the ResourceCache owns a stable blob URL per asset guid plus one canonical sampling set. Constructing an asset `Texture` outside the cache is prohibited; renderer-owned `RenderTargetTexture` / `RawTexture` are exempt but account bytes through `beginManagedRenderAllocation`.
- **The ResourceCache is a byte-ceilinged LRU, not only refcounts**: it evicts only unreferenced entries, logs evictions, exists once per Engine (`resourceCacheForEngine`), releases a handle's leases on dispose, and is disposed only at project Engine teardown ([resource-cache.ts](../../packages/render/src/resource-cache.ts)).
- **Catalog reads are bounded at storage.** The registry reads only a validated header prefix; payload chunks load on demand with revision, bounds, length and hash checks.
- **Referenced and required are separate dependency edges.** Loading follows required edges only; a declaration's Loading policy is Hard (Load With Owner, default) or Soft (Load on Demand), and an asset or Class picked on a node pin always loads with its owner. Script load handles take Low/Normal/High priority; blocking loads hold the simulation. Headers without dependency metadata are refused, never scanned.
- Content Browser thumbnails are small images generated at import, stored in derived data, decoded lazily, with their own LRU separate from scene resources.
- Large lists are windowed with the repository's arithmetic helper (no virtualizer library): Content Browser grid, Add Node body, Output Log, Compiler Results, SearchDialog pick lists, off-screen graph nodes. Place Actors, Add Component and Settings catalogs and the Global Search result body stay unwindowed.
- Global Search rebuilds when opened (async, chunked, includes open-document JSON); no warm index and no on-disk cache.
- Undo history is capped in entries **and** bytes; snapshot fallbacks record their captured bytes.
- Byte accounting is per uploaded format (RGBA8 = 4 B/texel, ASTC 4×4 = 1, about a third more for mips) and unit-tested; the HUD labels it as accounted bytes.
- Touch has no hover: `skipPointerMovePicking = true` in every world, editor and preview scene, except overlay SceneLayer Play scenes (2D Button hover).
- Play scenes run `ScenePerformancePriority.Intermediate` with `autoClear` restored to `true`, and cull by view: Intermediate would draw every mesh each frame, so Play clears its always-drawn mark on meshes whose bounds hold, and its load draws its starting state without view culling so meshes outside the starting view have drawn before gameplay shows them (only when the scene holds or may spawn a light, the spawn warm-up staged meshes, or a particle component is to play: an extra loading frame steps GPU particles, which a paused Simulation shows; its frames also draw the particle systems' programs, which gameplay would otherwise first draw all in one frame as it starts them). Editor scenes stay `BackwardCompatible` (gizmos need live bounds; never `Aggressive`) and take targeted wins: `freezeWorldMatrix` on static actors, `material.freeze` except open Material tabs, unique-id maps, load-time `forceCompilationAsync`. No active-mesh-queue freeze (the FrameGraph collects its own objects). Bulk snapshot apply runs inside `blockMaterialDirtyMechanism`.
- Shaders compile at load behind the loading UI; the material preview recompiles on a trailing debounce with a manual Render fallback.
- After the first frame, a mid-game shader compile never freezes the picture or pauses the game for something already on screen: a world view (Play, the exported player, Preview Build and the editor's world view) keeps drawing a Material's previous Effect while a changed variant compiles, so a changed light or shadow shows a few frames late. A changed shadow set rebuilds nothing: the view keeps drawing with the maps already drawn while a new map's casters compile, the new map reads as lit until it first draws, and it draws on the first frame its casters are ready. What Play may spawn compiles during loading (every surface Material and model its sources hold, against the scene's lighting; its staged meshes also draw once there, since a program's first draw holds iPad WebKit) and in Spawn Actor's preparation; a spawn anything missed is hidden, never the frame, until every variant it draws with is ready, and an actor's meshes appear together; once drawn, a mesh is never hidden again, and a visual re-sent unchanged (a script writing a component property every tick) keeps the meshes it built. Graph Materials hold no light defines, so a light change touches no geometry pass. The Effects Play's load draws in its starting state stay compiled for the level's lifetime; memory is spent for this on purpose. After the first frame each steady frame adopts at most a fixed number of new variants (`FIRST_DRAWS_PER_FRAME`: one), and a variant compiled but never drawn counts as new, so a burst of swaps or spawns spreads its first draws over frames. Loading still waits for every variant. Acceptance is CI only (the compile-hold harness with injected driver models and the real-GL variant swap proof), with no device measurement ([render.md](architecture/render.md#frame-path)).
- Play preparation caches compiled graphs by content hash; Audio source bytes load on the first `playSound`.
- Rendering quality is scalable per device (Low/Medium/High/Ultra, one resolver): Scalability (every quality group and Shadows) is an Engine Setting of the device, never project data. The project decides methods and content-dependent values (Anti-Aliasing Method, the shadow filter, contact hardening, bias and distance fade, Occlusion Culling); the device decides quality and cost (Anti-Aliasing Quality, every other shadow and quality field). Reason: a technique and a value tuned to the content must look the same on every device, while cost must fit each device; the editor, Play and Preview Build use the running device's, and packaging bakes the packaging device's into the game as its starting values. `quality` commands and Scalability nodes patch the session only, and reset returns to those starting values; their overrides of project-owned values (Set Anti-Aliasing Method, Set Occlusion Culling, Set Shadow Appearance, `antialiasing method`, `quality geometry occlusion`) are session overrides of the project's, which presets never touch. Models get automatic LOD with per-Model opt-out. Texture streaming is out of scope (Babylon 9.40 has no mip streaming API); use Downsample, Editor Texture LOD and the budget.
- No per-actor per-frame allocation in snapshot apply or the runtime frame (its physics steps included): reuse scratch math objects and buffers.
- Nothing invisible does work: `visibilitychange` and app-state events pause the render loop, worker tick and encode queue; closed tabs release Babylon resources.
- Document working set ([document-working-set.ts](../../apps/editor/src/lib/document-working-set.ts)): the active tab, Content Browser and open Scene tabs stay mounted; other tabs unmount 2 minutes after last use, at most 3 warm non-Content-Browser workspaces, idle clock paused while backgrounded. Undo stacks and document JSON never drop on unmount; remount restores layout, camera pose and graph view.
- Sprite alpha testing versus blending for fill rate on a dense A16 2D scene is still an unmeasured device question.

### Lighting and cameras

- Lights are data: one lighting function reads every light from one per-Scene uniform block and every shadow from one atlas. It lights every surface, so no light change compiles a shader ([render.md](architecture/render.md#lighting-and-shadows)).
  - Reason: Babylon bakes each light's type, shadow and filter into a receiver's defines. A switch, shadow start or spawn would be a new program, which a load either compiles ahead (minutes on iPad WebKit) or leaves to gameplay (hitches).
  - The block draws at most a per-device maximum of each light type, within the Local Light Budget. Past either, selection keeps global lights, explicit priority and nearby lights with hysteresis, and excluded light billboards turn yellow.
  - Shadow admission is a separate budget: the atlas's area.
- `LightComponent` kinds: point, directional, spot. `HemisphericFillLightComponent` is separate; `AreaRectLightComponent` is world-only and unshadowed. No implicit hemispheric light is planted; PBR with no lights and no IBL is dark by design. Viewport Unlit is a session overlay.
- Direction is actor world rotation × Babylon forward `(0, 0, 1)`; hemispheric fill uses world +Y; scale never aims a light.
- Light/camera sync is incremental (`authoredLight:<actorId>` / `authoredCamera:<actorId>`, updated in place). Play applies the same properties; white Play lights are a bug.
- Shadows are budgeted and camera-relative; one directional light illuminates at a time; helpers, skyboxes and debug overlays never cast or receive.
- Water bodies within the project **Water Blend Distance** merge into one surface through one shared kernel used by rendering and worker queries.
- IBL comes from the scene's explicit `environmentSource`: `none`, `skybox` (the visible Skybox's own cube, generated at runtime with no import or bake step; the Basic 3D starter scene uses it) or `texture` (`environmentTextureGuid`, kept while another source is chosen). A missing source follows the guid, so older scenes keep their look. The skybox mesh never writes `scene.environmentTexture`; the environment controller does. GPU and memory cost is acceptable here (the targets are CPU-bound), so prefer runtime generation to authoring steps.
- `SkyboxComponent` builds its own box (unlit PBR, `SKYBOX_MODE`, depth writes off, never `infiniteDistance`, never pickable, shadowed or nav geometry). Never call `scene.createDefaultSkybox`. Empty faces use the Engine-owned default cube from `engine-content/skybox`, which Play must not evict ([default-skybox](../../packages/render/src/default-skybox/)).
- Starter scenes (`createDefaultScene`): Basic 3D gets a locked skybox, a daylight directional sun that meets faces turned to the default camera at cos 0.6 (a grazing sun smears shadow-map edges) and a camera; Basic 2D's is camera-only, and its scaffold (`scaffoldBasic2D` → `applyBasic2DStarterScaffold` in `apps/editor/src/lib/scaffold-basic-2d.ts`, lazy like Basic 3D's) then imports the Kenney robot idle frame (`robotFramePath("idle")`, published through `FEATURE_TEST_ENGINE_CONTENT`) as Texture `Robot/RobotIdle` (Pixel Art usage: exact image, no encode job) and Sprite `Robot/Robot`, gives `main.class.hasset` (Actor) an authored Sprite component `prefab-sprite`, and places it at the origin as actor `actor-robot` whose row links by `sourceId`, so the scene opens in sync. A failed content fetch fails creation as Basic 3D's does. New Scene assets and the Blank template use `createEmptyScene`: no actors, environment source `none`, no Default Camera, black `environmentColor`, so a user starts from an empty Outliner.
- `environmentColor` is the clear colour wherever a world scene draws: Play and the editor viewport in 3D and in 2D, from the scene's first apply (`applySceneEnvironment`). A Scene Layer editor clears to opaque black (its `environmentColor`).
- Game cameras are detached `UniversalCamera`s posed from the actor, looking along local +Z; never `ArcRotateCamera` (that stays the editor orbit camera).
- Viewport **Game Camera** pilots the Default Camera actor ([game-camera-pilot.ts](../../packages/render/src/game-camera-pilot.ts)): `EditorTools.navigation` routes look, fly, pan and zoom to the actor's transform, and each input pause commits one undoable edit. No Default Camera actor with a Camera component, a locked one or Play leaves inputs off; the editor orbit camera is never moved.
- Every main Scene and every Scene Layer instance owns a **Layer Camera** (`LayerCamera` object: location, rotation, zoom; starts on the document's Camera Location, session state, never saved). Play looks through the main Scene's Layer Camera (orthographic, `WORLD_LAYER_CAMERA_DISTANCE` in front of the XY plane, planes fitted to the content like every 2D view's, Layer Camera Width × Height widened to the aspect) whenever no camera actor is possessed ([world-layer-camera.ts](../../packages/render/src/world-layer-camera.ts)). There is no other fallback camera and no Camera Mode setting. Its audio listener sits at its centre on the XY plane (z = 0), not at its depth.
- Possession: the Scene's start possesses its **Default Camera** (a placed actor id; its first CameraComponent), else the first `attemptPossessViewTarget` camera, unless a Begin Play **Possess Camera** already chose; neither leaves the Layer Camera. Possess Camera with None, an actor without a CameraComponent (warning) or a possessed actor that goes away returns the view to the Layer Camera. The runtime decides; the renderer only follows `possessCamera` (slot or null) and never picks a camera itself ([runtime-camera.ts](../../packages/runtime/src/runtime-camera.ts)). Scripts read the view through the session's **Scene Camera Manager** (Get Layer Camera, Get Camera Actor, Get Camera Component; None while the Layer Camera is in view); a Scene Layer's camera is reached only through its layer or its actors.
- The 2D viewport's orange outline is the start view's Layer Camera frame (`sceneLayerCameraFrame`), centred on Layer Camera Location; a world Scene that starts on a Default Camera actor draws none.
- Lens aspect is the buffer drawn (`applyAuthoredCameraLens`); a 0×0 buffer falls back to 16:9; orthographic half-width = half-height × live aspect. Never stretch with `object-fit: fill`; shared-Engine Play sizes with `setSize`, not `engine.resize()`.
- 2D game cameras are orthographic looking +Z; pixel-perfect position snapping applies to the game camera only. The 2D editor view with Pixel-Perfect Mode draws at device pixels and zooms smoothly, settling on whole device pixels per texel near them, instead. With Nearest Texture Filtering too, Play's orthographic cameras are pixel-matched: Pixels per Unit fixes the scale, authored sizes and zoom pick a whole ratio, and the view covers the output in design pixels like Scene Layers.
- New scene/component keys normalize to defaults. Before the first release the format changes in place, with no version bump ([schema versioning](#schema-versioning)).
- Out of scope: shadowed area lights, follow/virtual camera rigs, extra viewports, camera stacking.

### Audio

- The imported `Audio` asset is the sound asset (MP3, WAV, OGG; import-only, no separate Sound type). Payload: `volume`, `loop`, `playbackMode` (`"decoded"` | `"streamed"`), nullable `audioChannelGuid` and `soundAttenuationGuid`.
- `AudioChannel` routes and holds effects but has no volume; parent cycles are rejected. `AudioMixer` is a user asset selected in Project Settings (default none). `SoundAttenuation` opts a sound into 3D playback.
- The no-setup path is first-class: no mixer, channel or attenuation still plays at `assetVolume × callVolume`.
- `outputGain = assetVolume × callVolume × channelGain × parentGains… × globalGain`, every factor clamped `0..1`. Set Channel/Global Volume replace session values, never edit assets, and reset on Stop or scene change.
- One main-thread Babylon AudioV2 service in `render`, shared by overlay Play and the player; the worker only sends ordered commands. Decoded buffers are a guid-keyed, byte-accounted LRU separate from textures; streamed assets bypass the PCM LRU via AudioV2 `CreateStreamingSoundAsync` (ref-counted Blob URLs in Editor Play, standalone stream sidecar files in exports). A bounded pre-unlock queue starts after the first gesture. Decode or context failures report one diagnostic and the game continues.
- `AudioComponent` is optional; Play Sound needs none. The listener is the active game camera.
- Environmental reverb is a baked parametric bake (occupancy grid, sparse probes) feeding one shared bus, never runtime ray tracing or per-sound convolvers; a failed bake writes a marked dry fallback.
- Out of scope: microphone capture, waveform editing, DSP plugin code.

### Particles

- Wrap Babylon particle systems as billboard quads only. No custom simulator, thin-instance particles, SPS, mesh particles, `ParticleHelper`, NPE UI, snippets or Babylon JSON payloads; own the schema and apply/lower in `render`.
- Basic Particle Emitter (module stack): `GPUParticleSystem` where supported, else CPU `ParticleSystem` capped at 512. Particle Graph: own IR, CPU-only in Babylon 9.40, Compiler Results warning above 512; documents never store a backend. Particle System: up to 8 slots of either kind.
- The look is a particle-domain Material; emitters have no Texture field. A missing Material skips the emitter with `particle.missing_material`; no default Material ships.
- Units are seconds (`updateSpeed = 1/60`). Blend and billboard modes map to Babylon constants by name.
- Header versions follow [schema versioning](#schema-versioning): before the first release payloads change in place; after it, a normalizer may fill the default of a new optional field and any other payload change raises the version and adds a migration step.

## Asset system

### The .hasset container

- `magic "HAPT" | version u32 | headerLen u32 | header JSON | chunk bytes`. The header holds guid, type, name, engine version, optional parent class, `dependencies`, `requiredDependencies`, `dependencyMetadataVersion`, a metadata `payload` and a chunk table (id, kind, mime, length, locator, sha256). Document bodies live in a `document` chunk.
- Header keys serialise sorted, so files are byte-stable (hashing, dedup, goldens).
- Header-only reads are a first-class codec operation; the registry indexes a whole project without touching payloads.
- **thin** (in-project, deps by guid) vs **bundled** (deps embedded as nested chunks, deduped by hash on import).
- Large chunks externalise into the content-addressed blob store `assets/.blobs/<sha256>` so saving a graph never rewrites textures; it is a locator variation, not a format change.

### The project folder

- `MyGame/` with `project.json` (startup scene guid, GameInstance class, registered editor objects, plugin/extension overrides by guid, export settings), `layout.json`, `assets/` (this tree *is* the Content Browser), `assets/.blobs/`, `plugins/`, `extensions/`.
- Two backends, one codec: directory (OPFS on web, Documents or an external folder natively, desktop) and zip (Export Project). No `.hproject` suffix.
- Derived data (compiled scripts, thumbnails, import cache, recovery journal, traces) lives in app-private storage keyed by project guid, never in the project folder.
- The codec is parameterised by manifest kind; `.hplugin` is the same container with a different manifest.

### Import pipeline

- Import uses `pickImportFiles` on every host; on iPhone and iPad it offers every file and callers refuse wrong types. Importers are pure functions keyed by extension: images → Texture; glb/gltf → Model + Material + Texture + Animation; audio → Audio; woff2/woff/ttf/otf → Font (facetype JSON and MSDF pairs attach to an existing Font); `.hasset` → bundled unpack. A `.zip` imports its supported files into a new folder named after it, keeping its folders ([asset-registry](architecture/asset-registry.md#importers)).
- Guids are unique within a project and its plugins, not globally. Templates keep their guids; importing from another project remaps colliding guids and rewrites references.

### Schema versioning

- Every header carries `version`, and every asset type is registered (the version tables in `packages/assets/src/migration.ts` are exhaustive over `AssetType`). Reads are strict: any other stored version is refused with `AssetFormatVersionError`.
- Haptic is not released yet: formats change in place and every type stays at version 1. Do not raise versions, add upgrade steps or keep readers for old data; projects made with an earlier build are not expected to open.
- From the first release, `RELEASED_VERSIONS` is set to each type's version at that release, and every released version stays readable: a format change raises the type's current version and adds an upgrade step from the previous one (the step mechanism and its user prompt are added with the first such change), and a normalizer may fill the default of a new optional field without one. A type added later joins `RELEASED_VERSIONS` at its first version.
- Each upgrade step is tested with a committed golden of the version it reads, written before the format changes.
- Older versions are refused as "unsupported old format"; newer versions are refused as "made with a newer engine version". Never silently accept, upgrade or drop fields.

### Texture compression decision

- KTX2 with Basis Universal, transcoded at load (ASTC on Apple GPUs, BC7 on desktop, RGBA fallback), as an **import-pipeline** feature, not an export flag: the editor is the memory-constrained environment (2048² RGBA is 16 MB, ASTC 4×4 is 4 MB).
- UASTC + Zstd is the default (quality over download size; same VRAM as ETC1S). ETC1S is a per-texture option.
- Policy by usage: 3D material textures and normal maps → UASTC (normals never ETC1S); pixel-art sprites/tilesets, UI textures and fonts stay uncompressed. Compressed textures encode at a size rounded up to a multiple of 4 (the ASTC/BC7 4×4 block grid); atlases keep their size. Every default is a visible per-texture override.
- Encoding runs in one persistent dedicated import Worker (not a Service Worker or idle callbacks): one job at a time, transferable buffers, decode-then-clamp in the worker with a main-thread decode fallback, recycled after a few jobs (wasm heaps never shrink), paused during Preview and app background.
- The asset is usable from source bytes immediately. Compression states `pending` / `encoding` / `compressed` / `encode_failed` are badged in the Content Browser; Project Settings offers Retry Encoding. The editor never checks for the transcoder at runtime: a build without its transcoder files fails KTX2 texture loads rather than falling back to uncompressed textures. Silent fallback is not allowed.
- Both source and KTX2 chunks are stored and committed (derived data does not travel through git); exports ship only the KTX2 variant when present.
- Project max import dimension (default 2048) and per-texture Downsample are authored; Engine Settings Editor Texture LOD affects only the editor and overlay Play, never packed games.

## Asset type catalog

Header types come from [document.ts](../../packages/core/src/document.ts); New Asset groups from `CREATABLE_ASSET_TYPE_GROUPS` in [content-browser-helpers.ts](../../apps/editor/src/lib/content-browser-helpers.ts).

| Group | Types |
| --- | --- |
| Class | Class, Code (their own menu group, first after Folder) |
| World | Scene (one Scene tab at a time), SceneLayer (2D overlay), Prefab (placeable components without logic) |
| Scripting | Enum, Structure, ScriptInterface, GlobalEvent, SaveGame |
| Data and input | DataDefinition, DataTree, FloatCurve, VectorCurve, ColorCurve, InputAction, InputAxis |
| 2D and animation | Sprite, SpriteAnimation, Tileset, Tilemap, AnimationGraph3D, AnimationGraph2D, BlendSpace, SpriteBlendSpace |
| Rendering | Material (the shader graph; there is no separate Shader type), MaterialFunction, MaterialInstance, RenderTarget, RenderTargetTexture, Water, ParticleEmitter, ParticleGraph, ParticleSystem, SkyboxCreator (editor-only helper) |
| Audio | AudioMixer, AudioChannel, SoundAttenuation |
| AI | BehaviourTree, Blackboard |
| Import-only | Texture, Model, Skeleton, Animation, Audio, Font |
| Not Content Browser assets | PluginSettings (one per plugin), Trace (`.htrace` in derived data) |

- **Code** (`.code.hasset`): a TypeScript class as an asset ([Text scripting](#text-scripting)). Its parent is any engine base a Class can extend (`ENGINE_BASE_CLASSES`) or another Code asset, never a graph Class; a graph Class may extend a Code asset. Each base's events and overridable functions are one table (`codeBaseMembersFor`, [scripting.md](architecture/scripting.md#code-assets)) that New Asset's template, validation, completion, the compiler and the runtime read; the template is written only at creation, and reparenting rewrites only `extends`.
- **GlobalEvent** (`.globalevent.hasset`): one targetless event with ordered typed fields. `Call Global <Name>` runs it on every receiver in the running game, and a graph receives it by holding `Global <Name>`, from when its object is loaded (every object of a load listens before the load's first Begin Play, so a receiver can run before its own Begin Play): game-wide news without a sender knowing its listeners or binding at run time, which Event Dispatchers (one owner, bound listeners) and Script Interfaces (one target, return values) do not cover. Not trust-gated (no user code), never replicated, not reachable from Code assets yet ([scripting.md](architecture/scripting.md#global-events)).
- **Class parents, not file types**: Object, Actor, ActorComponent, GameInstance, GameSubsystem, SceneSubsystem (hidden abstract `Subsystem` is never offered), FunctionLibrary, EditorFunctionLibrary, EditorUtilityObject, DebugCommand, BTTask, BTDecorator, BTService, BTComposite, plus scene/streaming/capture actor bases ([ids.ts](../../packages/object-model/src/ids.ts)).
- Every creatable class picks a parent at creation; re-parenting is supported with cycle detection and a diff of broken inherited members.
- EditorUtilityObject and EditorFunctionLibrary are editor-only and stripped from Play and export; leftover `EditorUtilityInterface` strings stay editor-only.
- **UserInterface / game HUD is removed and must not be re-added**: no UserInterface asset, no `@haptic/ui-runtime`, no widget asset or widget component system of its own, no `ui.*` script nodes, no Play/player Babylon GUI (`AdvancedDynamicTexture`), no `.ui.hasset` migration. `documentKindForAssetType("UserInterface")` is `null`. In-game UI is Scene Layers, shown in the world or at a world point through the Layer Component (`LayerComponent`, which hosts a Scene Layer instance), and the **User Interface** Material domain (`ui`, its `output.ui` / `input.ui` and `ui.*` Material nodes) is the supported way to shade their 2D components ([shader-graph.md](architecture/shader-graph.md), [scene-layers.md](architecture/scene-layers.md)).

## Object model

- `Object` is the root class (TypeScript `EngineObject`: guid, class, variables, `OnCreation` / `OnTick` / `OnDestroyed`); `Actor` adds transform, component tree, world membership, spawn/destroy; `ActorComponent` attaches to an Actor with its own tick and is the component scripting host (each attachment its own object).
- `GameInstance`: one per session from Project Settings; On Init / Tick / End (End only on application stop, never `changeScene`) plus scene loading events.
- Subsystems are engine-created singletons: every leaf GameSubsystem lives for the session and wraps the Game Instance lifecycle; every leaf SceneSubsystem lives with each main Scene (never streamed sub-scenes or SceneLayers). Created in class-id order with fixed guids, no registration list; graphs reach them with pure **Get `<ClassId>`** nodes.
- Engine components are listed in [engine-components.ts](../../packages/core/src/engine-components.ts) with their world/overlay placement. Colliders cover 3D and 2D shapes; the scene's physics world decides which apply.
- Interface calls on a target that does not implement the interface no-op and return pin defaults.
- Deterministic frame order: GameInstance → GameSubsystems → SceneSubsystems (gated by scene readiness) → Actors in spawn order → their components → the frame's physics steps (each: Event Physics Tick for the owners that implement it, ragdolls, main and Scene Layer steps with Movement, Hit / Overlap events), then cables and spring arms → post-physics boundary (deferred spawn/destroy flush). Never depend on Map iteration order across engines.
- Object lifetime is reference-based, as in Unreal: owned objects end through their own routes; collectable objects (Create Object, plain Object classes only) live while a root reaches them through strong references and are collected by a deterministic end-of-tick pass. They tick only with the engine Tickable Object interface, in an Objects phase after components. Dispatcher bindings and Delegates are weak ([object-model.md](architecture/object-model.md#object-lifetime)).

## Visual scripting

- **Pin types**: exec, bool, int, float, string, vec2/3/4, rotator, quat, transform, color, `objectRef(class)` (live instance of the class or a subclass; an actor reference is `objectRef("Actor")` or an Actor subclass, never a separate kind), `classRef(class)` (class value, not an instance), `assetRef(type)`, struct and enum by guid (engine Hit Result, Collision Channel), array, map, delegate, wildcard, `tag`. Variables pick an inner type plus Container Single / Array / Map.
- **Assignability** lives only in [types.ts](../../packages/scripting/src/types.ts) with exhaustive tests: int → float widening; subclass → superclass of the same reference kind, decided by the class hierarchy alone; any reference → `objectRef("Object")`; empty `assetRef` type matches any. Narrowing needs Cast. `classRef` never assigns to instance pins. Literal defaults are allowed on `classRef` but rejected on object instance pins. Spawn Actor / Add Component `classId` pins are `classRef`, not strings.
- **Wildcards are two things**: a resolving wildcard is a compile-time generic shared by a resolution group (container nodes); a boxed wildcard is a runtime any (Print, user wildcard params). Anything boxes implicitly; unboxing is always explicit through the generated `WildcardTo*` family, which reports success plus fallback instead of throwing. `formatValue` in `core` backs Log, Print and `WildcardToString` and is golden-tested.
- Unconnected literal inputs edit inline on nodes; Engine Settings → Graph → Read-Only Pin Defaults locks them.
- **Compiler**: IR → deterministic plain JavaScript ES modules. The TypeScript inputs are Execute Script bodies and Code assets ([Text scripting](#text-scripting)): the editor strips their types with Sucrase when it validates and compiles (no type checking, every line kept), so the worker, the player and exports receive only JavaScript and never transpile. Exec flow becomes straight-line code with native `if`/`for`/`while`; pure nodes inline with CSE; latent nodes use async entry functions. Modules load by blob-URL dynamic import inside the worker. Each module gets `//# sourceURL=haptic:///<assetGuid>.js` and an anchor table (generated line/column → asset/graph/node); any pass that moves code rewrites anchors, and compiled game scripts are never minified.
- The node catalog in `scripting-nodes` is data-driven: id, title, category, pins, codegen; one test file per category.
- **Special compilation**:
  - Execute Script: typed input/output pin lists (valid unique identifiers), a TypeScript or plain JavaScript body whose types the editor strips before validation and codegen (`CompileOptions.transformScriptBody`), hoisted into a named module-scope function with pre-declared defaulted outputs, optional async (latent; a stored `async` property with no Inspector control). Body parse errors report line/column in Compiler Results. It is unsandboxed by design; importing a foreign asset that contains bodies discloses them before writing, and an untrusted project cannot Play, Simulate, Preview Build or package one ([Workspace Trust](architecture/editor-extensions.md#decisions)).
  - Log: severity + category to the Output Log and a capped ring buffer that survives without the console UI.
  - Print: wildcard value through `formatValue`, keyed entries replace in place, newest first, clipped; HUD in Play and the player regardless of debugger bundling.
  - Draw Debug: world-space wireframes through commands; duration 0 lasts one frame.
  - Assert, Assert Equal, Assert Is Valid: a failed check reports `Assertion failed: <message> (<detail>)` as an Error log (category Assert) plus a `runtime.assert` diagnostic mapped to the node, every time, and never throws; execution continues at `then`. Assert Equal compares with `scriptValuesEqual` (plain data by value, other objects by identity); Assert Is Valid matches Is Valid (not None and not destroyed).
  - ExecuteConsoleCommand: works in every build; a stripped command returns failure with a message rather than throwing.
  - Print, Print String, the Assert family and Draw Debug default to **Development Only**: kept in editor Play and Preview Build, skipped by release export codegen (`stripDevelopmentOnly`). Any node can carry the flag.
- **Validation**: one pure validator in `scripting` (catalog packages register rules through a hook; BT structure uses `validateBehaviourTree` with the same diagnostic shape). Same code runs on edit (250 ms debounce), on save, before Preview (the scene being played, GameInstance, subsystems, the classes they reference, enabled plugin editor objects), on export and in CI.
- Diagnostic shape: severity, message, `assetGuid`, `graphId`, `nodeId`, optional `pinId` / `relatedNodeId`, stable `code` (`type.mismatch`, `exec.cycle`, …). Compiler Results, node badges, Content Browser overlays and the session report share it.
- Rule families: structural (unrooted nodes are omitted, not warned), pin typing (data inputs take one wire; exec inputs fan in; scripting exec outputs drive one wire), references, signatures, semantic, ExecuteScript parse, behaviour tree. Export-preset rules (for example a debug-tier `ExecuteConsoleCommand`) run only at export.
- Warnings never block. Errors block Preview with a dialog that lists them with tap-to-navigate and **Play Anyway**; no persistent bypass. If the block is routinely bypassed, demote rules rather than harden the dialog.
- Data Definitions own typed fields and validation; Data Trees own hierarchical entries with stable ids; graphs read typed values from them.

## Text scripting

- One asset type, **Code**: TypeScript syntax (plain JavaScript is valid) in one `export default class <Name> extends <Parent>`. The editor strips the types with Sucrase line for line and parses with acorn (both lazy); no type checking; the worker, the player and exports never transpile. Code works wherever a Class does (placement, Spawn Actor, Create Object, class pickers, Game Instance and subsystems, component lists) and through the **Code Component**.
- Lifecycle methods match the parent's lifecycle as a graph Class of that parent offers it (`nativeEventStubs`): `beginPlay` / `tick` / `destroyed`, or `init` / `tick` / `end`; New Asset writes them each calling `super`. Public methods are graph functions; fields with initialisers are class variables backed by the object's variable store.
- Workspace Trust gates Code as it does Execute Script (trust kind `code`), and imports, plugin installs and New Project disclose Code sources before writing.
- Code calls the built-in nodes as functions (`Engine.<Category>.<function>`, the math categories also on `Math`), generated from the node registry by the graph compiler so a function is its node; flow control, events, variables and other things the language covers are not functions. Nothing in it loads or evaluates code; a trust-gated node stays gated when Code calls it.
- **App Store position (guideline 2.5.2, interpreted code)**, which nothing may break: Code is authored by the user in the app; its source is always fully viewable and editable (no opaque or obfuscated-only Code is shipped or accepted); it runs only in the web view's JavaScript engine with no native API beyond what graphs already reach; the editor never fetches and runs code by itself: imports and plugins disclose source before writing and Workspace Trust gates running; exported games bundle code compiled at build time and download none. There is no load-code-from-URL API, no hidden Code asset, and Code may not `import`.

## Editor windows, settings and undo

- Homepage owns create/open/close/recents; the editor shell runs only against an open project. Project tiers: app Documents (default on iPad, no picker), opt-in external folder (security-scoped, coordinated I/O, Reconnect flow), OPFS on web (Export Project to get a zip out).
- Every asset editor is a per-document DockView layout registered in [window-catalog.ts](../../apps/editor/src/shell/window-catalog.ts) so **Windows** can toggle panels and Focus can collapse to a keep-list ([dockview-editor-tabs.md](../rules/dockview-editor-tabs.md)). The pinned Content Browser is not a DockView document.
- Phone-sized windows show one dock window at a time without overwriting the saved tablet layout.
- **Engine Settings** are global to the install, stored outside projects through the `vfs` app-settings port (undo limits, viewport frame cap, budgets, debugger defaults, Focus keep-lists, graph defaults); they persist immediately.
- **Project Settings** live in `project.json` and save with Save All (startup scene, GameInstance, rendering incl. frame cap and game render size, texture policy, physics, plugins, extensions, source control mode/repo/branch, export presets, compile-on-save). Auto-Save and its interval are Engine Settings (per device, every project). Source control credentials are per device and host in the platform secret store, never in the file.
- Rule: if a setting should change the exported game, it belongs in Project Settings; if it only changes how the editor feels on this machine, it belongs in Engine Settings. The two are separate modals, never nested.
- Undo is **per document**, never global. `edit` command objects have `apply`, `invert` and a merge key; no surface mutates a document model directly. Continuous gestures coalesce into one entry; completed edits stay separate. Entry limit (default 50) and byte budget (default 16 MB) both apply.
- Undo boundary = asset-file boundary: everything inside a document (including adding/removing actors, nodes, components) is undoable; asset/folder/plugin/project create and delete are not, and deletion uses a destructive dialog that names the selection and lists inbound references.
- Autosave (every 2 minutes by default; writes new assets like Save All) and crash recovery: the command stream journals in batches to derived data; reopening seals the earlier session's records and offers recovery, which only Recover or Discard ends (saves, autosave and Close truncate only edits made since the reopen). Recovery reuses the command layer, never a second serialisation path.
- Preview Build is a Debug-menu **Play Mode** beside Play and Simulate (Play by default; the choice is remembered); overlay Play remains the default and is never replaced. **Start in Open Scene** (default on) seeds the open scene tab, else the project startup scene; Simulate always uses the open scene.

## Touch-first design system

- Canonical shadcn theme tokens live only in [tokens.css](../../packages/ui/src/styles/tokens.css), which [globals.css](../../packages/ui/src/styles/globals.css) imports; Scene, Prefab and graph canvases stay dark regardless of theme. Rules: [gesture rules](architecture.md#gesture-rules).
- Compose chrome from `@haptic/ui` and `@haptic/editor-kit`; no raw styled `<input>`, `<select>` or `<button>` in `apps/editor/src`. Pick lists use `SearchDialog` / `SearchDropdown`; no full-width bottom Sheets.
- Density: `--chrome-row` 28px for chrome, rows and tree items; in the touch layout `--touch-target` 44px is the press area (and graph pin rows and grips) and `--touch-control` the visible height, 32px on tablets and 44px on phones (**Touch Target Size** raises both up to 2×). Dock tab strips 28px. Compact desktop controls stay compact.
- Compact Mode is an application setting, on by default except on iOS and Android; touch-sized controls and rows appear only while it is off, so a touchscreen laptop stays compact and an iPad with a trackpad can opt in. Gestures always follow the real pointer.
- Rounded radius token scale; no square corners and no hardcoded radii.
- Text is not selectable by default (`user-select: none`, `-webkit-touch-callout: none`); inputs, `contenteditable` and `SelectableText` opt back in.
- Long-press (**Hold Time**, default 500 ms, 8px tolerance) is the primary context-menu gesture; right-click is the secondary path; the native menu is suppressed app-wide.
- No hover-only affordances; opening a catalog by touch does not focus its search (the iPad keyboard would cover it); Global Search may.
- Dockview `dndStrategy` is `'auto'` (pointer events for touch inside WKWebView).

## Debugging tiers

- The command system is always present; only the debugger UI and debug-tier commands are optional and tree-shaken out of non-debug exports.
- Core commands ship in every build: `changescene`, `quality` (and its groups), `framecap`, `volume`, `quit`, `help`, and every user `DebugCommand`. Debug-tier commands (`stat *`, `showcollision`, `wireframe`, `pause`, `step`, `slomo`, `freecam`, `possess`, `destroyactor`, `dumplog`, …) ship only with the bundled debugger ([packages/debugger/src](../../packages/debugger/src/)).
- Engine command names are reserved; a colliding user command fails at edit time.
- Stats HUD on the main thread at about 5 Hz, splitting render, script and physics time; memory shown as accounted bytes; per-channel bridge traffic. HUDs never `setState` at 60 Hz.
- The trace recorder spills `.htrace` (same container format) to derived data; with input stream and RNG seed it replays through the headless harness.
- Release exports honour bundle-debugger and `stripDevelopmentOnly`; Preview Build always bundles the debugger and keeps Development Only nodes.
- Preview session report: uncaught worker errors, Error logs, failed Assert nodes and BT node throws (a BT Failure is control flow, never an error), deduplicated by `diagnosticSourceKey` (code, asset and node; a node-less entry such as a Code asset's error by body line and column, else by message) with counts and a per-session cap; stack frames map to nodes through anchor tables; WebKit and V8 stack formats both parse. The report is nonmodal and only its own Close, title-bar close or Escape pressed while focus is inside it dismiss it; Escape elsewhere reaches the editor. A row opens the asset that owns the entry (Class scripts report their asset path; trees, Scenes, Scene Layers and Models their guid), focuses the node (a function graph's tab comes forward) and moves the keyboard into that document; an entry with no openable asset reads **No Source**, and a refused open is explained in the report.
- **Simulate** is a Debug-menu **Play Mode** that runs the open world Scene in its Scene Viewport with live runtime edits. **Keep Simulation Changes** (Engine Settings > Debugger, off by default) applies the complete final persistable scene as one **Apply Simulation Changes** undo step when it stops; a session holding unsupported scene instances, scene transitions or resources can only be discarded, never partially applied.
- Simulation graph debugging: with a Class, Behaviour Tree or Animation Graph open, a toolbar **Debug Instance** select follows one live object that runs it (a Class's exact instances, or the components that run the tree or graph); its nodes, wires and pins flash for a quarter second when they run. Class pins show their last value on hover or label tap; Behaviour Tree nodes show **Running**, **Success** or **Failure**; an Animation Graph flashes the states it samples and the transitions it takes. Editor-only, read-only, Simulation-only and free when unobserved.

## Plugins and extensions

- A plugin is a folder with one `PluginSettings` asset and its own `assets/`; it extends the engine only through things a project can already author (classes, graphs, editor utilities, interfaces, content). No dynamic code loading beyond compiled scripts.
- The registry is multi-root: the project plus one root per enabled plugin; references across roots are ordinary guid references.
- Assets and folders move between the project and writable plugins with their guids; the move copies their blob chunks into the target root's store. A move that leaves a plugin referencing outside content, or puts content in a plugin an export preset turns off, warns but does not block.
- The plugin guid, not the folder name, is identity. Disabling a plugin that content depends on warns first; a missing plugin resolves to guid-keeping placeholders, never data loss.
- Enable precedence: plugin default < project override (by guid in `project.json`) < export-preset override.
- Version differences are nonblocking warnings; missing dependencies and cycles block.
- `.hplugin` reuses the project codec; archives never appear as assets. Show Plugin Content is off by default. Engine plugin content is read-only; new projects copy bundled plugins into `plugins/` with the same guids.
- Disabled plugins contribute nothing to an exported game; Export Project is a full backup.
- Extensions are TS/JS packages (`extension.json`, an editor entry exporting `activate(api)`, `.hextension` archives) managed per project; imports stay disabled until enabled, and a project's own Extensions and Editor Utility Objects run, and its Code assets and Execute Script, Open URL and Extension nodes play or package, only once this computer trusts the project (Workspace Trust, a prompt only: trusted Extensions keep running in the editor realm, with no worker or iframe isolation; [editor-extensions.md](architecture/editor-extensions.md#decisions)). **Editor Only** (default on) keeps a package out of games. With it off, the package's game entry is linked in the editor and loaded before scripts in Play, Preview Build and exports as the `extensions.<libraryName>` library that Execute Script reaches (trusted code like Execute Script, not a new engine API), and its `assets/` mounts as an `extension:<guid>` content root. Extensions are not plugins: no Show Plugin Content, no export-preset overrides.
- Extensions extend authoring declaratively plus trusted UI code: asset types (fields, including asset references, vectors, colours, lists and custom values), graph types edited in the shared `GraphEditor` and compiled to a state machine that only the library's own `graphs.run` executes (graph assets never ship, only compiled graphs inside the game library), and React property editors and node bodies registered through `api.ui` against the `haptic:editor-ui` host module (editor only, JSX in `.tsx`/`.jsx`). No project text ever becomes code in a compiled graph. Comment nodes do not exist in any graph editor, extension graphs included. Gameplay extensions also declare enums and classes (`contributes.enums`, `contributes.classes`), lowered to read-only generated Enum and Class assets of parent Object, never a dynamic engine-class registry, so every Class consumer (pickers, Create Object, subclasses, compile, Play, export) treats them as project Classes; game code implements their functions and reaches their objects through `objects`. The bundled Dialogue extension (a Dialogue Player class running Dialogue graphs) is the worked example ([editor-extensions.md](architecture/editor-extensions.md#classes-and-enums)).

## Input

- One normalised stream from touch/pointer, gamepad, keyboard and mouse. Gamepads are polled once per frame on the main thread into the same ring buffer, which each frame signal drains and carries; the worker sees only actions and axes.
- Mappings live in InputAction / InputAxis assets with stable binding ids so player overrides survive renames. Only the Basic 3D template ships starter Input assets.
- Touch axes come from SceneLayer `2DJoystickComponent` controls. Set Input Mode chooses whether the Scene, Scene Layer controls or both take input ([input.md](architecture/input.md)).
- Every finger, pen tip and left mouse button is a touch with a stable finger slot, read by the touch nodes; the first one is still Mouse Left and the cursor. Pointers that SceneLayer joysticks, 2D controls or scroll drags own never reach game input.
- Gestures (tap, double tap, long press, swipes, pinch, two-finger rotate and drag) are `touch` binding codes recognized in the resolver with fixed thresholds; there are no gesture nodes or settings.
- Device motion (Tilt X/Y, Shake, Get Device Motion, Calibrate Tilt) starts only when a game uses it; iOS permission is asked on the next tap, never at load.
- Vibrate Device uses the Web Vibration API only: Android browsers and the Android app vibrate, iOS never does. Named haptic styles wait for a native game export.
- Every event is stamped with the frame it travels in (the frame signal's serial); input is tested by feeding synthetic streams to the deterministic harness.
- The game canvas uses pointer capture and `touch-action: none`. Focused UI (text fields, buttons, modals) owns keys before gameplay.
- Text: 3D Text is a flat TypeFace mesh (`CreateTextShapePaths` + `CreatePolygon` + `earcut`); 2D text uses Bitmap FontFace quads with optional MSDF; CSS FontFace registration from bytes is the only way custom fonts reach rendering. Fonts load before the text that uses them is built, and a face that cannot load fails its Scene or Scene Layer load instead of drawing a fallback. Font metrics are main-thread only.

## Source control

- Per project, `sourceControl.mode` **Off** (default), **Manual** or **Integrated**; Off has no polling, credential reads, network, tab or other UI difference. Hidden on production web. Details: [architecture/source-control.md](architecture/source-control.md).
- Manual: Git LFS locking only, behind a `LockProvider` port with a fake, while another Git app syncs.
- Integrated: Haptic is the folder's only Git client (isomorphic-git with Git LFS behind a `SyncPort` with a fake, loaded only for an Integrated project). Projects come from **Clone** (GitHub, GitLab or a URL, into app storage) or **Publish** (creates the repository through the host API); on desktop an existing working copy may switch after a warning, elsewhere it stays Manual. `project.json` records the team's mode, but on desktop Haptic runs Git in a working copy only once that warning was accepted on the device (asked once per folder, kept in the copy's own `.git/config`, undone with **Stop Using Haptic's Git Here**); Clone and Publish accept for the copies they make. The Source Control tab's **Changes** window, the status bar and the phone's More Tools commit (an asset with its blobs), pull (whole-file **Keep Mine** / **Take Theirs**, then the external-change reload) and push (lock verify first, optional release after). Choosing a change opens its decoded asset diff (Scenes by actor, graphs by node, Textures as images, other assets by field; computed on a worker) in the tab's **Actors** and **Diff** windows, against any of working copy, HEAD, the remote branch or a commit from History's list of the asset; **Revert Asset** writes the base version back through the pull's reload, and Pull Conflicts' **Compare** opens the incoming version's diff. The tab's **History** window pages an asset's or the branch's commits from the log (deepening a shallow clone on **Load Older History**), with **Compare With Working Copy** and **Revert to This Version**. Branches (listed from the Git ref advertisement, so any host) switch through the pull's save-or-discard, read-only hold and reload, and **New Branch…** starts one at HEAD that the next push publishes; the checked-out branch is the working copy's own (Git's HEAD), never `project.json`, whose branch is the team's default. Locks name the checked-out branch. **Remove Unused Files** removes the untracked blob files no asset header and no unpushed commit needs. Status is stat based after saves and on foreground; nothing polls. What remains is in [source-control-plan.md](source-control-plan.md).
- Credentials are per device and host origin, linked in Engine Settings → Source Control: GitHub and gitlab.com by OAuth device sign-in with public clients, tokens for self-managed GitLab and other hosts. No Haptic-run server; a token goes only to its own host; every link shows a use-at-your-own-risk warning.
- Auto-lock on first edit (the create call is the atomic check). Failure never blocks work; locks are advisory (read-only by default with Edit Anyway). `lockable` is never added to `.gitattributes`.
- Release is explicit only: per lock, Release All My Locks (with a warning), Release Pushed Locks (Manual), which releases only locks whose local file matches the remote branch read through the GitHub or GitLab API, or an Integrated push with Release Locks After Push. Never on a timer, close or heuristic.
- Locks live in the pinned Source Control tab, shown only while the mode is not Off.
- External change is normal: on foreground the registry rescans and offers reloads, warning loudly when a dirty document's file changed.
- Git status is never shown in Manual mode (it reads no git state beyond the `.git/config` prefill).
- A Save All that changes nothing leaves `project.json` untouched, so committed project settings never churn.

## 2D

- Same scene graph, actors, scripting and physics slot as 3D, viewed through an orthographic camera.
- Convention: XY plane, +Y up, +X right, camera at negative Z looking +Z (forced by Babylon's left-handedness). Depth ordering is a sorting concern.
- The viewport 2D/3D toggle switches camera, navigation (pan/zoom only), gizmos (XY translate, Z rotate, XY scale), grid and camera-bounds overlay. `viewportMode` is an authored, saved and undoable scene setting.
- **Sprites are quad meshes, not Babylon Sprites**: a Babylon `Sprite` cannot parent, take custom materials, carry physics shapes or join normal picking. Editor viewports use pickable quads; Play world sprites batch into persistent thin-instanced unit quads (`WorldSpriteBatcher`, with `LayerImageAtlas` auto-atlasing and automatic promotion to standalone quads for custom Materials, Deformers, Outlines, shadow casting and picking), and Scene Layer sprites batch through `OverlayDrawBatcher`.
- Sprites alpha-test by default (opaque pass, no sort); blending is opt-in. Pixel art uses nearest sampling, no mips, anisotropy 1, set at creation.
- Sprite holds atlas frames, look, pivot and collision shapes; SpriteAnimation is the separate pickable clip for Animation Graph. Tiles, Sprites and frames share one 2D collision model: a shape list (box, circle, polygon, chain), each shape blocking physics and light, physics only or light only.
- Tilemaps render as chunked `VertexData` from a pure golden-tested function (one draw per chunk per atlas, only affected chunks rebuilt), not `SpriteMap`. Painting is one undo entry per stroke. Autotile terrains live on the Tileset with a per-terrain style (4-side, 16 variants, or 8-neighbour blob, 47) and resolve at paint time into plain GIDs through a pure resolver with a deterministic closest match, so incomplete sheets still paint and nothing downstream reads terrain data ([tilemaps](architecture/tilemaps.md#terrains-autotile)).
- 2D physics is a dedicated Rapier backend (`@dimforge/rapier2d-deterministic-compat`), loaded only for 2D worlds, because constraining Havok to a plane needs an anchor body and 6DOF constraint per body and distorts impulses. A scene never mixes worlds; each physics-enabled SceneLayer gets its own 2D world. Tilemap collision merges solid full-tile boxes into chain loops per layer; other tile shapes stay per tile. Never substitute the software backend for a failed wasm load; never add `planck.js`.
- 2D lighting is its own component (`Light2DComponent`: Point with an optional cone, or Global), not the 3D Light: 3D shadow maps cannot cast along the plane. Sprites and Tilemaps stay unlit until their Scene holds a 2D Light; their Shading Mode (2D, 3D, Unlit) picks 2D lights, 3D lights or none. Point lights cast shadows from light-blocking 2D collision shapes of Colliders, Movement capsules, Blocking Volumes, Tilemaps and Sprites (a Sprite's Physics and Light shapes only through a Sprite Collision Collider; Light Only shapes need no body) (CPU polar shadow rows, not shadow maps).
- `pixelsPerUnit` (default `DEFAULT_PIXELS_PER_UNIT`, 1) is the single pixel ↔ world conversion for Scene (world) content; a new Sprite takes the project's. Scene Layers are in design pixels (`SCENE_LAYER_PIXELS_PER_UNIT` = 1): one layer unit is one pixel of the design resolution, so a layer's positions, sizes, text, sprites, tilemaps and physics never depend on it; a scale-sized 2D visual is `OVERLAY_SURFACE_SIZE` (100) pixels square at scale 1. Sorting is an explicit named layer list plus order, compiled to one key on `alphaIndex`; rendering groups are reserved for coarse separation.

## AI

- **Behaviour trees** are React Flow graphs in `graph-ui` with parent-child edges; sibling order is `children[]`, never wire topology. Decorators and services render as attached rows, not nodes. Positions (`editorPositions`) are optional; Format lays the tree out in `children[]` order and never changes it; the runtime ignores positions.
- Composites (Selector, Sequence, Parallel), tasks, decorators (gate entry, can abort Self / Lower Priority / Both) and services (interval tick). Every kind is an `Object` subclass implemented with visual scripting.
- Tree structure is data interpreted by a deterministic explicit-stack evaluator in the worker; node logic is compiled JS. Abort semantics get a table-driven test matrix.
- Blackboard keys use the pin type system; trees and blackboards are separate assets. `BehaviourTreeComponent` attaches to any Actor (no AI controller concept).
- **Navigation** uses `recast-navigation-js` for both bake (`@recast-navigation/generators`) and query (`@recast-navigation/core`) so the serialised navmesh is one library's own round trip. Babylon's `RecastJSPlugin` (Scene-coupled, main-thread-only) and `@recast-navigation/babylon` are not used.
- The editor bakes in a worker and stores bytes as a Scene chunk; the game worker imports and queries with no Babylon. Never generate a navmesh at game start.
- Geometry collection is main-thread work, so Bake opens a blocking modal before collecting (painted first, input captured, cancellable only while the worker generates). Auto-bake on save is opt-in and off by default.
- Crowd facing derives from velocity with a minimum-length guard. Dynamic rigid bodies keep physics and gravity while NavAgent steers.
- One navmesh system for 2D and 3D through a single pure XY ↔ Recast XZ conversion pair with round-trip property tests; nothing else touches Recast coordinates.

## Export and distribution

- `packages/exporter` builds a web/itch.io zip: `index.html` at the root, `player.js` with every module a game runs (workers and the page's on-demand wasm runtimes separate; [exporter.md](architecture/exporter.md#files-and-catalog)), `game.json` catalog, one `assets/data-<n>.bin` per reached asset with length and SHA-256 revision, compiled-script sidecars, separate wasm (physics, KTX2 transcoder) and `coi-serviceworker.js`.
- Tree-shake from `project.json` `startupSceneGuid` plus GameInstance references and every subsystem Class; strip editor-only types and disabled plugins. Never boot from a manifest path or guess `main.scene.hasset`. Every export still carries the whole engine; leaving out the engine features a project does not use is planned ([Export stripping (planned)](#export-stripping-planned)).
- Third-party notices are generated by `scripts/third-party-notices.mjs` from the installed production dependency tree plus `scripts/third-party-notices/vendored.json` (vendored runtime files). It writes `apps/editor/public/legal/THIRD-PARTY-NOTICES.txt` (player scope: only the npm packages listed in `scripts/third-party-notices/game-packages.json`, which the player build checks against its real bundle and fails on drift; refresh with `pnpm --filter player build` then `pnpm notices --from-player-build`; `legal/` ships in every export and Preview Build) and `apps/editor/src/lib/third-party-notices.json` (editor scope, lazily loaded by Manage Account > Application > Third-Party Notices), plus `apps/desktop/src/third-party-source-links.json` (the source pages desktop opens). Each package's source link is its repository address as an `https://` web page (`webSourceUrl`: npm shorthands, scp-style and `git+ssh://` / `ssh://` / `git://` / `git+https://` addresses, with credentials, port, `.git` and fragment removed), else its homepage's; a source that is not then `https:` is left out, never published. A tooling test fails when either is stale; regenerate after a dependency or vendored-file change. Havok (`@babylonjs/havok`) is MIT.
- itch.io caps uploads at 1000 files: the exporter reports the count, warns at 800 and fails at 1000 by default; the export smoke test asserts boot, ticks and file count on range-capable and range-blind servers.
- Preview Build packs the same way into memory and runs `apps/player` in a sandboxed iframe (never `window.open`): at its own origin (`app://preview`) on desktop, at the editor's on web and mobile; the pack is never written to the project and is rebuilt every time; messages check exact origin and window ([exporter.md](architecture/exporter.md#preview-build)).
- Editor hosts: Capacitor 8 iPad/Android with first-party native plugins (secrets, scoped storage, audio lifecycle, memory stats, file export, browser sign-in sessions) and Electron desktop with a Node VFS adapter.
- Packaging, signing, store upload and release publication follow [distribution.md](../rules/distribution.md) and require explicit authorisation.

## Dependency upgrade policy

- Babylon packages are pinned to one exact version across editor, player, render and physics, with a repository patch; an upgrade is its own change that re-applies the patch and re-checks particle, material and light block behaviour.
- Add a dependency only when it removes real risk; record the rejected alternative. Settled choices: `dockview-react` 8 (touch docking), `@xyflow/react` 12, Vitest 5, Playwright, `zod` 4, `fflate`, `fast-check`, Rapier deterministic 2D, recast-navigation core/generators, `d3-hierarchy` (not `elkjs`), CodeMirror 6 loaded lazily (not Monaco), `meshoptimizer`, `earcut` injected, `isomorphic-git` pinned exactly with the `buffer` polyfill it needs in WebViews (not host REST APIs or the `git` binary, [architecture/source-control.md](architecture/source-control.md#git-core)), `fontkit` pinned exactly (core + TrueType / WOFF / WOFF2 formats, editor-only, in the MSDF atlas worker) with our TypeScript port of msdfgen for in-engine MSDF atlases ([architecture/fonts.md](architecture/fonts.md#msdf-generation)). Rejected for MSDF: the npm msdfgen WebAssembly builds (`msdfgen-wasm`, `@zappar/msdf-generator`, `@playcanvas/msdfgen-wasm`), because none reads WOFF2 or instances a variable font, and `opentype.js` 2, which needs a separate WOFF2 decompressor; plain JavaScript also keeps WASM and `SharedArrayBuffer` out of the generator, so it runs in WKWebView without cross-origin isolation and ships inside the app bundle (App Store 2.5.2: no downloaded code).
- Deliberately absent: Comlink on the hot path, `planck.js`, `@recast-navigation/babylon`, `@babylonjs/addons` / `@babylonjs/materials`, a list virtualizer library.
- Vendored, never fetched from a CDN: `coi-serviceworker.js` (locally modified), the Basis encoder and KTX2 transcoder set, Havok wasm.
- Heavy optional runtimes (Rapier, Recast, CodeMirror, isomorphic-git, the MSDF atlas generator) load only when a scene or editor surface needs them.

## Multiplayer (planned)

Listen-server multiplayer is designed and deferred; nothing is built. Its decisions, scope and order live in [multiplayer-plan.md](multiplayer-plan.md).

## HapticCLI (planned)

A headless CLI (`haptic`), the shared authoring core (`@haptic/authoring`), the MCP server (`@haptic/mcp-server`) and the editor's opt-in external MCP endpoint are designed and deferred; nothing is built. The operation contract, command surface, live-editor coordination and order live in [cli-plan.md](cli-plan.md).

## Agents (planned)

Coding agents inside the editor (an Agents workspace in two modes, agents on the user's computer or a paired one, a built-in on-device agent, per-device connections) are designed and deferred on top of [cli-plan.md](cli-plan.md); nothing is built. The decisions, provider and App Store constraints and order live in [agents-plan.md](agents-plan.md).

## Export stripping (planned)

Exports that ship only the engine code a project uses (prebuilt optional feature files chosen at export, checked at export and in the player) are designed and deferred; nothing is built. The decisions, measured costs and order live in [export-stripping-plan.md](export-stripping-plan.md).

## Open work

- Built-in Git ([source-control-plan.md](source-control-plan.md)): the A16 iPad benchmark passed with 3 × 256 MiB LFS objects on the native file transfer. Integrated mode itself (clone, publish, commit, pull, push, branches, history and LFS against real GitHub and GitLab, on iPad, Android and desktop) still needs a hand check on devices.
- Source control sign-in needs registered apps and a hand check: create the GitHub OAuth App (Device Flow on; Haptic never refreshes a GitHub token, so a GitHub App whose user tokens expire means signing in again after each expiry; whether such tokens can be refreshed without the client secret is unverified) and the gitlab.com application, set `VITE_GITHUB_CLIENT_ID` and `VITE_GITLAB_CLIENT_ID` for distribution builds, and check with real sign-in tokens that each host accepts them with the stored username for Git, LFS transfer and LFS locks, and that GitLab's token refresh works against gitlab.com.
- Hardware-only device checks: the Working Copy / `NSFileCoordinator` Swift plugin, cold-launch reopen on iPad for both storage tiers, Capacitor write timings, WKWebView `Error.stack` parsing, and Play holding 60 fps on the A16.
- Water performance qualification: confirm the many-body CPU savings on the A16 iPad (Medium) and a budget Android phone (Low).
- Mid-game compiles still blocking or showing late: a spawn whose variant the load's warm-up missed (skinned, morphed or instanced meshes, a Material changed at runtime) appears a few frames late, as one actor once every variant its meshes draw with is ready. The first draw of each new program on iPad WebKit WebGL2 still blocks its thread (about 100 ms each) for anything the load did not draw or warm; spreading first draws across frames bounds how many land in one frame, nothing removes them. A new map waits, reading as lit, for its casters' depth variants before its first draw. Still open: a first directional map and the first draw itself.
- Lighting on the A16:
  - Play holds 60 fps on the A16 iPad only in the 2D scene.
  - Whether the lights scene holds 60 fps at the device's light maximum with light culling is unmeasured.
  - FT_World is GPU-bound.
  - The main and stress scenes are CPU-bound by their draw counts, far past the Medium draw-call warning.
- Occlusion culling (`render.occlusionCulling`) is a project setting, on by default (André's call, 2026-11-03), ahead of an iPad A/B; Breakdown's FT_Occlusion steps measure it. Its default changes if the A/B shows it costs more than it saves.
- Animation Graph: Layered Blend per Bone's mesh-space rotation blend and mesh-space additives for aim poses (both work in each bone's parent space today).
- Fewer material variants, decided separately and measured on its own: texture presence and similar defines as always-bound defaults.
- Environment quality: `.hdr` import converted to a cube at import (a low-dynamic-range sky lights flatly). Reflection probes capture after edits, at load or on demand, never per frame (each capture is six scene renders of CPU draw work); static actors of streamed scenes are not yet captured.
- Discord roles from subscriptions (not built). The free plan needs no database and no Discord sign-in scopes:
  - A Cloudflare Worker (free tier) receives RevenueCat webhooks, checks their `Authorization` header and re-reads the customer with `GET /v1/subscribers/{app_user_id}` instead of interpreting event types.
  - `app_user_id` is the Clerk user id; the Worker reads the Discord user id from that Clerk user's `oauth_discord` external account (Backend API).
  - The bot adds or removes the plan's role with `PUT` / `DELETE /guilds/{guild}/members/{user}/roles/{role}`; its own role must sit above the plan roles and hold Manage Roles. Worker secrets: RevenueCat secret key, Clerk secret key, bot token, webhook header value.
  - Rejected: RevenueCat's Discord integration only posts messages; Linked Roles need each member to opt in and still need a server; no-code tools need paid plans or their own checkout.
  - Gaps: only accounts with Discord linked get roles (desktop and mobile cannot link a second sign-in method yet). A subscriber who joins the server later waits for the next subscription event unless the launcher asks the Worker, with a verified Clerk session, to re-sync the signed-in account at most daily. Enterprise seats outside RevenueCat need their role set by hand.

## Key risks

- iPad memory and thermals; our accounting is the only memory signal, so a wrong bytes-per-texel constant silently breaks every budget.
- A visible editor viewport never freezes by itself; occlusion and modal detection must keep working.
- Physics and scripts share one frame budget; watch for scenes where physics alone exceeds its share, and for 120 and 144 Hz displays, where logic runs on every frame.
- SAB unavailable on the primary host; transferable fallback must stay exercised.
- Blob-URL module import and `Error.stack` parsing inside WKWebView underpin scripting and the session report.
- Scoped storage through external file providers (stale bookmarks, coordination) and many small writes across the Capacitor bridge; mitigated by dirty-only saves, the blob store and debounced writes (one file per asset, no pack format).
- Fonts can fail silently: Bitmap 2D Text rasterizes once, so a face that loads late, or a CSS stack that leaves out the Font, draws a fallback with no error. Play and the player hold text until its faces load, and a cold-load browser test checks laid-out advances in Play and Preview Build ([fonts.md](architecture/fonts.md#cold-load)).
- The light block is Haptic's own shader over Babylon's NodeMaterial block API. Tiles can bleed under PCF and PCSS kernels, and seams can show between a point light's six tiles.
- Two physics backends can drift; run shared scenario shapes against both.
- Tilemap chunk rebuild cost per stroke; Recast crowd determinism across builds; the 2D axis remap sign.
- Execute Script and Code assets run with full worker privileges (and on the editor main thread in the in-process Play fallback); the mitigations are disclosure on import and Workspace Trust for running them. A Pull into a trusted folder is not disclosed.
- CPU-only Particle Graphs on A16; untested device cost.
- File moves, including cross-root moves, copy then remove and are not crash-atomic: an interrupted move can leave a same-guid copy that scans keep unindexed. Class re-parenting invalidates inherited members.

## Intended behaviour

Deliberate product decisions that can look like bugs. Do not "fix" them without a product decision.

- Gameplay logic lives in Class event graphs; the scene's Game Instance row only displays the project setting; Material is the shader graph editor.
- Animation Graph variables are restricted to Bool, Int, Float, String, Tag and TagContainer.
- An Animation Graph is exactly one root State Machine, with no Anim Graph pose layer above it and no State Machine nodes, so Get Current State, Jump to State and the debugger always mean that one machine; layering is never a second State Machine ([anim-graph.md](architecture/anim-graph.md)).
- Windows and Focus are disabled on the pinned Content Browser; the last remaining dock panel cannot be closed.
- Toggling 2D/3D dirties the scene: it is an authored, undoable setting.
- Engine Settings save immediately; Project Settings save with Save All.
- Undoing back to the saved content makes a document clean again; Redo makes it dirty.
- Duplicate actor display names are allowed (ids are identity; Outliner and pickers disambiguate). Asset names are unique per type within a folder (the path, suffix included, is the identity: New Asset, Rename and Move compare paths, so a Material and a Float Curve may share a name; Duplicate/Copy pick a stem no sibling of any type has), folder names are unique within their parent, and Class/Code class ids are unique project-wide; Duplicate keeps the source transform (no automatic offset).
- Right-click or long-press on an unselected item replaces the selection; on a selected item it keeps the group.
- Multi-actor Inspector shows only what every selected actor shares: actor rows, and one card per component class all have (each actor's first of that class). An edit changes every selected actor as one Undo step; number math (`Mixed Values+4`) applies from each actor's own value.
- Escape in an Inspector field or colour picker cancels the uncommitted draft; Done/commit applies it.
- The Play Debug menu controls which overlay buttons exist; the Stats HUD starts collapsed until tapped.
- Print is HUD output; the console and log history are a separate sink. Development Only nodes run in editor Play and Preview Build and are stripped from release export.
- The Play Inspector is a read-only snapshot (plus Use Camera and Destroy Actor); runtime changes never write back to authored content.
- Play and Preview launch the open Scene tab (Start in Open Scene) or the startup scene, not the active asset tab.
- Spawning every Tick is allowed: there is no actor cap, throttle or kill-Z. An empty class reference spawns nothing (safe null); Destroy Actor on null no-ops. An Actor or Target pin left unwired means Self only where the node says so (a pin showing a `Self` field: every Actor Target except Attach to Bone's bone owner, Destroy Actor, Get/Has/Add Component, Attach to Bone's Actor, and the Target of Call Function, Call Custom Event, Call Interface Function and Get Component Ref on the graph's own class); a wired reference that is null never falls back to Self: the node does nothing and the runtime reports `runtime.nullAccess` at that node ("<Class>: "<Pin>" on <Node> is empty, so the node did nothing. …"), logged once per node and counted in its Session Report entry. A reference to a destroyed object is skipped the same way and reports `runtime.destroyedAccess` likewise per node and member ("Tried to read "<variable>" of a destroyed <Class>, …", or set / call), and Is Valid, Validated Get, Assert Is Valid, Cast and breakpoint conditions report it as not valid. The collector's next pass (about once a second) sets stored references to destroyed objects to None.
- Class references and actor references are distinct pin kinds; a wrong-type wire is rejected.
- Arrays, Maps and TagContainers are values, copied by value between variables. Nodes that change one are exec nodes that change the variable wired to their reference Target in place (no write-back); reading nodes stay pure. Value-type keys compare by value. Unwired impure nodes do not execute.
- Releasing a dragged pin in the empty-canvas safe zone breaks its wires; a data input takes one wire (a new wire replaces it).
- Trigger pairs raise Overlap and solid pairs raise Hit; a missing Collider is never auto-added. ColliderComponent editor outlines always draw; Show Collisions controls only Mesh outlines.
- Is Path Valid and Find Look at take From/To vectors; there is no path or actor overload.
- Get Axis returns a scalar magnitude; use Get Axis 2D for vectors.
- Infinite synchronous loops are guarded at runtime and warned at compile time where provable; termination of data-dependent loops is not decided at compile time.
- Particle capacity has a minimum of 16 and Pre Warm caps at 10 s.
- Basic 3D has no ambient fill light and the skybox supplies no IBL; unlit faces away from the sun are dark.
- Editor camera joystick is the Engine Setting `viewportJoystickEnabled` (default on; also every viewport's Viewport Settings menu), not scene data; `viewportDisableJoystickIn2D` (default on) hides it in 2D viewports.
- Console arguments containing spaces need quotes; `actorboundingbox` takes a Bool.
- Space activates a focused toolbar button (native button semantics) until focus returns to the canvas.
- No networking or replication exists yet ([Multiplayer (planned)](#multiplayer-planned)), and no game HUD or AI controller exists; their absence is scope, not a defect.
- Timeline Clips are authored per Scene and Scene Layer (`timelineClips`, Timeline mode) and play in Play per Scene or Scene Layer copy; keyframe editing, Play playback, Timeline Assets and Timeline Clip assets build on that field.
