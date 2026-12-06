# Plugins

Content plugins: PluginSettings identity, discovery and enablement, mounted content roots, engine plugins, `.hplugin` interchange and export.

## Decisions

- A plugin is **content and classes only**: one `PluginSettings` asset plus its own `assets/` root. No native code and no script loader beyond the compiled-graph pipeline. Code (editor tools, and game libraries with their own content root) is [extensions](editor-extensions.md), a separate format that never follows Show Plugin Content or export-preset plugin overrides.
- Identity is the PluginSettings **asset guid** (`pluginGuid` = header guid), never the folder name, so `pluginOverrides` stay keyed. The Inspector shows it read-only.
- Enablement layers, later wins: PluginSettings `enabledByDefault` < `project.json` `pluginOverrides[guid].enabled` (editor uses these two) < export-preset `pluginOverrides` (export / Preview Build only).
- Version differences (engine or dependency) are **warnings** and never block mounts, editor utilities, Play or export. Missing or disabled dependencies and cycles block the affected plugin and its dependents; independent plugins still mount.
- A missing plugin never loses data: unresolved guids become guid-keeping `Unresolved` placeholders, replaced when the plugin mounts again.
- Assets and folders move between the project and writable plugins (Content Browser **Move…** and tree drops) keeping their guids; the registry's fix-up pass copies blob chunks into the target root's store ([asset-registry](asset-registry.md#content-roots)). Engine plugin content never moves; Copy to Folder stays within one root.
- A move that changes behaviour warns but never blocks (`contentRootMoveWarnings` in [`plugin-ui.ts`](../../../apps/editor/src/lib/plugin-ui.ts)): a plugin that starts to reference content outside itself (the project, or a plugin its settings do not list as a dependency), since a copy exported or installed elsewhere misses it; and an export preset that turns the target plugin off while it ships the content's current root. A tree drop with a warning opens **Move…** at that destination instead of moving. Moves never edit `pluginDependencies`.
- Out of scope: native plugins, a marketplace.

## Ownership

| Area | Source |
| --- | --- |
| PluginSettings schema and defaults | [`plugin-settings.ts`](../../../packages/assets/src/plugin-settings.ts) |
| Discovery, shadowing, dependency graph, mounting, placeholders, diagnostics | [`plugin-host.ts`](../../../packages/assets/src/plugin-host.ts) |
| `.hplugin` export, inspect, import planning, engine library install | [`plugin-package.ts`](../../../packages/assets/src/plugin-package.ts) |
| Starter Content generator | [`test-support/starter-content.ts`](../../../packages/assets/src/test-support/starter-content.ts), committed tree [`engine-plugins/starter-content/`](../../../engine-plugins/starter-content/) |
| Engine Content (built-in) ids and fonts, generator | [`engine-content.ts`](../../../packages/assets/src/engine-content.ts), [`test-support/engine-content.ts`](../../../packages/assets/src/test-support/engine-content.ts), committed tree [`engine-plugins/engine-content/`](../../../engine-plugins/engine-content/) |
| EditorPrimitives generator | [`test-support/editor-primitives.ts`](../../../packages/assets/src/test-support/editor-primitives.ts) (Models, GLB, colliders), [`test-support/editor-primitive-geometry.ts`](../../../packages/assets/src/test-support/editor-primitive-geometry.ts) (meshes), committed tree [`engine-plugins/editor-primitives/`](../../../engine-plugins/editor-primitives/) |
| Engine plugin catalog build | [`apps/editor/vite-engine-plugins.ts`](../../../apps/editor/vite-engine-plugins.ts) |
| Read-only and HTTP catalog storage | [`read-only-storage.ts`](../../../packages/vfs/src/read-only-storage.ts), [`http-catalog-storage.ts`](../../../packages/vfs/src/http-catalog-storage.ts) |
| Editor utility merge, Project Settings rows | [`apps/editor/src/lib/plugin-ui.ts`](../../../apps/editor/src/lib/plugin-ui.ts) |
| Export layer-3 resolution | [`apps/editor/src/services/export-game.ts`](../../../apps/editor/src/services/export-game.ts) (`resolveExportPluginGraph`) |

## Layout and format

- On disk: `plugins/<folder>/<name>.plugin.hasset` (PluginSettings at the plugin root) and `plugins/<folder>/assets/` with its own `.blobs`, so a `.hplugin` is self-contained ([containers.md](containers.md)).
- `.hplugin` uses the project-tree codec with `kind: "plugin"`; `plugin.json` is the container manifest only, derived at export. In-project discovery scans for `type: "PluginSettings"` and never needs `plugin.json`. Archives are never listed as assets.
- PluginSettings is editor-only (`isEditorOnlyAssetType`), stripped from Play and export, and not a New Asset type; **New Plugin** in Project Settings creates the folder and settings.
- Fields: `displayName`, `pluginGuid`, author-controlled string `version`, `description`, `author`, `category`, optional Lucide `iconKey` (never generated art), `experimental` / `beta` (confirm before enable), `editorUtilityObjects`, `enabledByDefault`, recorded `engineVersion` and `pluginDependencies[] { guid, version }`.
- Compatibility stamps are recorded automatically from `release/version.json` and installed dependency versions only when the author Version or a plugin-owned asset document actually changes; reads, imports, re-exports and metadata-only saves preserve them.

## Host pipeline

`discoverProjectPlugins` / `discoverEnginePlugins` → `shadowEnginePlugins` (a project guid hides the engine original; one Project Settings row) → `resolvePluginGraph` (topological, over the enabled set) → `mountEnabledPlugins` → `indexUnresolvedPlaceholders`.

| Diagnostic | Severity |
| --- | --- |
| `plugin.engine_unsatisfiable`, `plugin.unsatisfiable` (recorded vs installed version) | Warning |
| `plugin.missing`, `plugin.cycle`, `plugin.dependency_blocked` (transitive) | Error |

- Mounted plugins are `plugin:<guid>` content roots ([asset-registry.md](asset-registry.md)); engine roots are `readOnly` and skip New / Import / Move / Delete. Disabling unmounts, so its assets leave the registry.
- Toggling a discovered plugin reuses the last discovery and only changes mounts; a new override guid, new engine storage or a project rescan rediscovers.
- `project.json` `scenes` / `graphs` stay project-root only (`listDocumentPaths({ rootId: "project" })` must not leak `plugins/…`). Play, compile and search iterate `registry.list()`.
- **Show Plugin Content** (Project Settings → Plugins, persisted in `layout.json`, default off) only hides tree roots; pickers, Play and search still see enabled plugin assets.

## Engine plugins

- Bundled plugins live in repo `engine-plugins/` (directory form). Vite emits each file as a content-addressed `content/<sha256>` part listed in `index.json`, plus `public/engine-plugins/<id>.hplugin`. The editor mounts `index.json` through a read-only `HttpCatalogStorageAdapter` that fetches parts on demand and never downloads the archives. A missing or invalid index yields empty read-only storage; neither it nor an Engine Plugins library built over it is cached, so the next use retries the index instead of creating projects without bundled plugins for the rest of the session. An index that loads is kept for the session even when it lists no plugins. Concurrent `ensureEnginePluginStorage` calls share one in-flight index load (one fetch, one result); it is dropped once settled, so a failed load is still retried by the next call.
- **Engine Settings → Engine Plugins** combines bundled entries with user-exported archives in the app-owned `__haptic_engine_plugins__` library (excluded from the project list). Bundled entries cannot be deleted or replaced.
- With a project open, its default switch asks Engine Only / Project Only / Project & Engine when the open project would change too ([editor-extensions.md](editor-extensions.md#extensions) describes the shared prompt); a disable names assets in other roots that still reference the plugin (`inboundRefsFromOtherRoots`).
- The library ([`engine-plugin-library.ts`](../../../apps/editor/src/lib/engine-plugin-library.ts)) shares its defaults file, name and guid conflict rules, operation queue helper (`createLibraryQueue`) and import rollback with Engine Extensions through [`engine-library.ts`](../../../apps/editor/src/lib/engine-library.ts). The queues themselves are separate: each Engine Extensions library keeps its own, while every Engine Plugins instance over the folder uses one module-level queue, so operations stay ordered while each call builds a new library over the uncached fallback.
- New projects copy the library into `plugins/<folder>/` with the same guids and the chosen default enabled state, except built-in Engine Content ([below](#engine-content)); later library changes never modify project copies. Opening an existing project copies nothing new; the bundled read-only fallback remains.
- Starter Content: `enabledByDefault: false`, Actor class StarterActor, Lucide `Puzzle`, no artwork, stable guids `c0ffee00-0000-4000-8000-000000000001` (plugin) and `…0002` (class). `UPDATE_GOLDENS=1` regenerates the committed tree from `buildStarterContentFiles()`.
- EditorPrimitives: `enabledByDefault: false`, Lucide `Box`, thirteen `Model` assets (`EDITOR_PRIMITIVES`) whose meshes deterministic code builds (runtime primitives, not artwork). Each is a GLB in glTF space (unit size, centred or flat side at the pivot, Wedge rising to +Z, which the loader's X reflection keeps) with one primitive, POSITION / NORMAL / TEXCOORD_0 and no glTF material, so its single empty slot 0 draws the engine default checker. Payloads carry an analytic simple collider (Generated hull for Hemisphere, Torus, Pyramid and Wedge; thin box or cylinder for flat shapes), the baked occluder, and `autoLod: false` on SubdividedPlane (64 × 64 quads), whose flat grid simplification would collapse. Coordinates round to 1e-6 so the bytes do not depend on `Math.sin`. Stable guids `c0ffee00-0001-4000-8000-000000000001` (plugin) and `…-0000000001NN` (Models); each collider id is its Model guid with `-8001-`. `UPDATE_GOLDENS=1` regenerates the committed tree from `buildEditorPrimitivesFiles()`; the golden test also fails on stray files.

## Engine Content

Built-in engine assets every project has: the Onest and Ark Pixel Fonts ([fonts.md](fonts.md#built-in-fonts)).

- A bundled engine plugin (`engine-plugins/engine-content/`, display name **Engine Content**, `enabledByDefault: true`, Lucide `Package`, plugin guid `c0ffee00-0002-4000-8000-000000000001`). Built-in status is `isBuiltInPlugin`: found in engine storage and in `BUILT_IN_PLUGIN_GUIDS`. It never comes from PluginSettings or an archive.
- Always enabled: `resolveDescriptorEnabled` returns true whatever project or export-preset overrides say (Content Browser, ProjectPlugins sync, export layer 3, move warnings). Never copied (`installEnginePluginDefaults`), never shadowed (`shadowEnginePlugins` drops a project folder with its guid), never exported or deleted; an incoming archive with its guid is remapped (`planPluginImport`). Hidden from Project Settings → Plugins and from the Engine Plugins library (`EnginePluginLibrary.list`); snapshots for new projects still mount it.
- Shown as a read-only Content Browser root only with Show Plugin Content; pickers, Play and search always see it. Content using it gets no "outside the plugin" move warning.
- Assets keep their chunks as blobs in `assets/.blobs/`, byte-identical to `engine-content/`, so git stores them once and an engine version change rewrites only small headers. Vite emits catalog parts but no `.hplugin` (built-ins are not in `index.json` `plugins`). Listing reads only header parts; chunk bytes fetch on first use.
- A project open without it (missing or failed index) gets one Output Log line (`ENGINE_CONTENT_UNAVAILABLE_MESSAGE`).
- Adding a built-in asset: give it a stable guid in `engine-content.ts`, write it in `buildEngineContentFiles`, regenerate with `UPDATE_GOLDENS=1` (`engine-content.test.ts` also fails on stray files). Export ships it only when reached.

## Interchange and export

- Export Plugin (to download or to the Engine Plugins library) uses `encodeProjectZip` with `kind: "plugin"`. Library name/guid collisions need a Replace confirmation; bundled collisions are errors.
- Import unpacks under `plugins/<safeName>/`. Dedupe by plugin guid + version: same guid and version → Keep / Replace; same guid, other version → update in place (asset ids kept); the plugin guid is remapped only if it collides with a different plugin or asset. A fresh install remaps colliding asset guids and rewrites references inside the pack. Placeholders do not count as collisions.
- Import validates relative paths and portable filename conflicts first, stages replacement outside discovery and backs up the installed tree; a failed replacement restores it (not atomic across a process crash).
- Execute Script: after the Keep / Replace decision and before anything is written, `ProjectPlugins.import` reads every `.hasset` of the archive (`executeScriptInPlugin`: document chunk through the archive's `.blobs`, header payload, nested assets) and returns `{ status: "executeScript", assets }` unless `allowExecuteScript` is passed; Project Settings → Plugins shows `ExecuteScriptImportDialog` and imports again with it. A document it cannot read fails the import. Enabling an Engine Plugins library entry in a project passes it only for an entry bundled with Haptic (`EnginePluginEntry.bundled`, set by which storage the library read it from, the app's catalog, never by the archive); any other entry goes through the same disclosure in Engine Settings → Engine Plugins, and Cancel leaves the project and the library default unchanged (`EngineLibraryProject.setEnabled` resolves false). New projects copy `createStorageSnapshot({ forNewProject: true, reviewExecuteScript })`: it scans every non-bundled entry (`executeScriptInPluginFiles`) inside the library queue, asks `reviewExecuteScript` once (outside the queue) with every entry holding Execute Script, and captures the scanned state (generations are immutable) with those entries only when it resolves true. Without the callback (tests, automation, any host without UI) or on false they are left out and the project is still created; an entry unreadable to tell is always left out; no such entry means no question. The Homepage passes it through `CreateProjectOptions.reviewExecuteScript` to `useProjectLifecycle.attachEnginePlugins` and answers with `ExecuteScriptImportDialog` (`purpose="newProject"`, **Include** / **Create Without**; `newProjectTrusted` says whether the included code runs at Play at once: true for a built-in starter). Including them does not trust the project: a starter (`createEmptyProject`) is trusted as before (`noteCreatedProject`, then persisted), a template project (`createFromTemplate`) is not, so Play refuses its Execute Script until it is trusted.
- Game export resolves plugins after project and preset overrides (`resolveExportPluginGraph`), then `collectExportReachability` walks only enabled roots ([exporter.md](exporter.md)). A separate registry loads preset-enabled plugins without changing editor mounts. Disabled plugins ship nothing, including their subsystems. Export Project is a full backup.
- Mounted plugins' `editorUtilityObjects` merge with the project list (`mergePluginEditorUtilityObjects`); enabling the plugin is the single switch ([editor-extensions.md](editor-extensions.md)).
