# HapticCLI Plan

Deferred design for **HapticCLI** (`haptic`), the headless authoring core (`@haptic/authoring`), the MCP server (`@haptic/mcp-server`) and the editor's authoring host with its external MCP endpoint. None of it is built. The first step of [Order](#order) writes the reference (`architecture/authoring-and-cli.md`); until then this file is the source of the decisions, and [engine-plan.md](engine-plan.md#hapticcli-planned) points here.

It is built before editor agents ([agents-plan.md](agents-plan.md)), which sit on the same core. One authoring core and one operation contract serve scripts, CI, external MCP clients and in-editor agents, so they cannot drift apart.

## Scope

- In:
  - `@haptic/authoring`: project compile and validation, asset creation, prefab overrides, graph layout, the semantic operations, plugin install and export, navmesh bake, headless simulation, engine reference extraction, docs search, guarded text-file access.
  - `@haptic/mcp-server`: the same operations over stdio, loopback Streamable HTTP and in-process calls.
  - `haptic` (`apps/cli`), with every command in [Commands](#commands) in its first release.
  - The editor's authoring host and **Allow External MCP Clients**, so the CLI and external MCP clients edit an open Desktop project live.
  - Bundling in Haptic Desktop with **Install `haptic` Command in PATH**; a workspace package for CI.
- Out for now:
  - A GUI, renderer or interactive TUI in `haptic`. Rendering and viewport capture stay in the editor.
  - Running the CLI on the web or on mobile. The CLI is a Node program; `@haptic/authoring` and `@haptic/mcp-server` stay runtime-neutral so every editor host imports them.
  - Wrapping Git. `haptic diff` works as a `git difftool`.
  - Anything in `apps/player` or exported games.
  - Network access, telemetry or paid services at run time. Every command works offline.
  - Publishing `@haptic/cli` to a public registry. That is a distribution step ([distribution rule](../rules/distribution.md)), decided separately.

## Packages

| Workspace | Layer | Owns |
| --- | --- | --- |
| `packages/authoring` (`@haptic/authoring`) | Pure TypeScript: no React, Babylon or Capacitor; Node-only code under `@haptic/authoring/node`; banned from `apps/player` | The `AuthoringHost` port, `HeadlessAuthoringHost`, compiler and validator, asset factories, prefab sync, graph layout, plugin helpers, navmesh bake orchestration, operation executors, simulation runner, reference extractor, docs index, Files tools |
| `packages/mcp-server` (`@haptic/mcp-server`) | Pure TypeScript over `@haptic/authoring`; banned from `apps/player` | Tool registry and schemas, host-capability filtering, permission hook, primer, in-process adapter, stdio and Streamable HTTP transports, progress notifications |
| `apps/cli` (`haptic`) | Node | Command parser, TTY and `--json` output, exit codes, resource locator, Workspace Trust gate, live-editor check, `haptic mcp`, the Babylon `NullEngine` mesh converters, the Node texture encoder |
| `apps/editor/src/authoring/` | Editor | `EditorAuthoringHost` and the approval prompt for external callers |

- Code moves, it is not copied: script and Code compilation, graph validation, asset creation, graph layout and component schema introspection leave `apps/editor` for `@haptic/authoring`; the mac, iOS and Android packagers leave `apps/desktop` for a Node entry of `@haptic/exporter`. The editor and Desktop then call the shared code.
- `AuthoringHost` has two implementations:
  - `HeadlessAuthoringHost` over `NodeStorageAdapter`, the asset registry, `writeCodeAsset`, `RuntimeDriver`, the navmesh bake and `exportGame`. Writes go to disk through staged renames.
  - `EditorAuthoringHost` over `ProjectService`, `DocumentService`, `DocumentEditingService`, Source Control, Play and viewport capture. Edits are live and undoable ([Editor host](#editor-host)).
- A host declares capabilities (`hasEditorContext`, `canControlPlay`, `canCaptureViewport`, `supportsUndo`); the MCP server registers only the tools its host supports.
- `EditorAuthoringHost` and its approval prompt live outside the agents module: external MCP must work in a build without agents and with **Enable Agents** off.

## Operation contract

The CLI and the MCP server run the same operations. Raw `.hasset` dumps flood a model's context and break invariants (guids, pin keys, component defaults, binary chunks, Code sidecars); one tool per asset type multiplies schemas. A small set of semantic operations plus reference lookups covers everything authored, through Haptic's own parsers, normalizers and validators.

### Revisions

- Every read returns an opaque `revision` per document: the storage revision headless, the document's `contentRevision` in the editor (storage revision when the document is closed).
- Every mutation takes `expectedRevision`: required over MCP, optional for one-shot CLI commands unless `--if-match` is passed. A mismatch refuses with `{ conflict, currentRevision, summary }` and changes nothing.
- Binary and dense payloads (heightmaps, foliage instances, navmesh data, pixels, model and audio blobs) are summarized as metadata, never returned.

### Operations

| Group | Operations | Notes |
| --- | --- | --- |
| Read | `list_assets`, `search_project`, `read_asset_summary`, `read_asset_detail`, `read_settings`, `read_diagnostics` | `read_asset_detail` takes slices and pages. `read_diagnostics` returns validation and compile results and, in the editor, the Output Log. |
| Assets | `create_asset`, `rename_or_move_asset`, `delete_asset`, `import_project_file` | Every type in `ASSET_TYPES`. Rename, move and delete keep blobs and Code sidecars together; delete reports inbound references first. Over MCP, import takes only files already in the project folder. |
| Scenes | `read_scene_tree`, `read_actor`, `upsert_actor`, `delete_actor`, `patch_component`, `patch_scene_settings` | Scenes and Scene Layers. Actor ids stay unique; component patches run the component's normalizer and stamp Prefab overrides. |
| Graphs and Code | `read_graph`, `mutate_graph`, `read_code`, `write_code`, `patch_asset_document`, `patch_project_settings` | `mutate_graph` covers Class, Function Library, Macro Library, Material, Particle Graph, Animation Graph and Behaviour Tree. `write_code` goes only through `writeCodeAsset`. `patch_asset_document` covers every other authored kind through its normalizer. |
| Run | `compile_project`, `simulate_scene_headless`, `control_play`*, `capture_viewport`* | [Simulation](#headless-simulation). |
| Files | `list_files`, `read_text_file`, `write_text_file`, `search_text` | Text files with no editor operation. Refuses `.hasset`, the blob folder, `.git/`, `project.json`, `layout.json` and any `.ts` owned by a Code asset. |
| Knowledge | `get_editor_context`*, `search_docs`, `read_doc`, `lookup_reference`, `describe_reference` | [Reference and docs](#reference-and-docs). |

`*` Editor host only.

### Graph mutations

- One `mutate_graph` call takes an ordered batch of ops for the graph's family: nodes, links, pin defaults, node properties, variables, functions, interfaces and comments for script graphs; nodes and links for Material and Particle graphs; states, transitions, aliases, blend graphs and variables for Animation Graphs; nodes, decorators, services and the blackboard for Behaviour Trees. Every family has `format`.
- An `add` op may name a batch-local handle (`$n1`) that later ops in the batch use. The host allocates real ids, applies the batch atomically (any structural failure rolls all of it back), lays out the new nodes with the editor's own layout code, validates, and returns `{ createdIds, revision, diagnostics }`.

### Reference and docs

Reference output is read from the tables the editor uses, so it cannot drift.

- **Nodes:** the scripting node registry and `node-api-manifest.json` (`packages/scripting-nodes`), and the Material and Particle catalogs. Empty descriptions in the manifest are filled in as part of this work.
- **Components:** the Inspector's row builders (`componentPropertyRows`) run headlessly over `defaultComponentAuthoringProperties`, giving each property's key, type, label, unit, range, options, asset filter, default and description. A test covers every entry of `ENGINE_COMPONENT_DESCRIPTORS`.
- **Asset types, base classes, settings:** `ASSET_TYPES`, `ASSET_DOCUMENT_KINDS`, `ENGINE_BASE_CLASSES` and the settings catalogs.
- **Docs:** a build step packs the guide pages of `docs/` with an offline search index. Generated per-node pages are left out; `describe_reference` serves those.

## Headless simulation

`simulate_scene_headless` and `haptic simulate` run the real gameplay runtime in Node with no renderer.

- Compiles the project, loads the modules, and steps `RuntimeDriver` at the project's physics rate with the project's own physics engine (Havok or Rapier, as the game would use). The software backend is for unit tests and is never offered: its collision behaviour differs.
- Input: a Scene (default the startup Scene), a bounded length in frames or seconds, an optional seed, a timeline of input actions and console commands, and probes and assertions on Actors and variables.
- Output: logs, Print output, uncaught errors with their graph anchors, Actor snapshots, assertion results.
- Over MCP, length, wall time and output size have firm ceilings; CLI flags raise them for CI.
- It checks scripts, physics, movement, timers, events, saves and navigation. It draws nothing and plays no audio; visual checks use `capture_viewport` in the editor.

## CLI

`haptic <command> [subcommand] [args] [flags]`

- `--project <dir>`: the project folder (default: the nearest `project.json` at or above the working directory).
- `--json`: one envelope `{ ok, command, data, warnings, errors }` on stdout; progress on stderr. `--stream`: NDJSON progress for long commands.
- `--if-match <revision>`: require the revision before mutating.
- `--trust`: allow project Code, **Execute Script** and extensions to run in a non-interactive shell.
- `--standalone`: work on disk even though Desktop has the project open.

| Exit code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | Runtime, IO or usage error |
| 2 | The project failed: validation errors, compile errors or failed assertions |
| 3 | Refused: revision conflict, project open in Desktop, Source Control lock, or missing Workspace Trust |

### Commands

| Command | Does |
| --- | --- |
| `new <dir>` | Scaffolds a project from a starter |
| `info`, `doctor` | Project facts; readiness of the player runtime, packaging toolchains and the Desktop link |
| `settings` | Reads and sets project and Scene settings |
| `assets` | Lists, searches, reads, creates, renames, moves and deletes assets; shows dependencies |
| `scene` | Reads and edits Scenes and Scene Layers |
| `graph` | Reads graphs, applies mutation batches, formats |
| `code` | Reads, writes and checks Code assets |
| `patch` | Patches any other asset kind |
| `import` | Imports images, audio, fonts, models (`glb`, `gltf`, `obj`, `stl`, `fbx`), `.hasset` files and archives |
| `plugins` | Lists, installs, exports, enables, disables and removes plugins |
| `bake navmesh` | Bakes a Scene's navigation mesh |
| `validate`, `compile` | Whole-project validation and compilation, for CI gates |
| `simulate` | [Headless simulation](#headless-simulation) |
| `export web` | A web zip through `exportGame`; `--dry-run` checks the asset closure only |
| `package <windows\|linux\|mac\|ios\|android>` | A native package through the shared packagers and the local toolchain |
| `diff` | Semantic diff of two versions of an asset |
| `docs`, `ref` | Bundled guides; engine reference |
| `mcp` | Serves the MCP server over stdio, attached to Desktop when it has the project open ([Live editor](#live-editor)) |
| `bridge` | Later: the standalone Agent Bridge ([agents-plan.md](agents-plan.md#agent-bridge)) |

### Import, export and packaging

- Images, audio, fonts, `glb` and `gltf`, `.hasset`, `.hplugin` and archives import in plain Node. `obj`, `stl` and `fbx` use the render package's converters under Babylon's `NullEngine`, loaded by `apps/cli` only for those inputs, so `@haptic/authoring` stays free of Babylon.
- **Textures:** the editor encodes KTX2 in a browser worker. `haptic import` stores source pixels as the editor does before encoding. `export` and `package` encode what is pending with a Node build of the same encoder, so a CLI export matches an editor export. Until that encoder exists they refuse a project with pending textures instead of shipping source pixels.
- **Resources:** export, starters and packaging need the built player, engine content, engine plugins and platform templates. `haptic` finds them from a flag or environment override, then the resources shipped with it, then a repository checkout's build output.
- **Packaging** runs the shared Node packagers with the local toolchain (Xcode on macOS; JDK and Android SDK for Android). Signing secrets come from the environment or stdin, never from arguments.

## Editor host

What the editor gains so an outside caller can edit an open project safely. Agents use the same host.

- **Background documents:** `DocumentService.openDocument` accepts `background` for Scenes and Scene Layers, which it refuses today. A background Scene holds its document without mounting a viewport or closing the visible Scene. Opening it from a change list runs the normal Scene switch and keeps its dirty state and undo history. Background documents join Save All, Auto-Save, crash recovery and close prompts.
- **Revisions:** each open document carries a `contentRevision`, bumped on apply, undo, redo and reload.
- **Undo groups:** a host edit never coalesces with the user's previous edit or with another call.
- **Auto-Save:** the pause becomes a counted lease, so a mutating call holds Auto-Save without disturbing the close prompt's pause.
- **Locks:** an asset locked by someone else refuses. Where the project asks before locking, the lock joins the approval prompt.
- **Text files:** writes take `ProjectService.withExclusiveWrites` and tell the Desktop project watcher they are the editor's own.
- **Outside undo:** creating, renaming, moving and deleting assets and writing text files are not undoable, as for the user. The result says so.
- **Editor-only tools:** `get_editor_context` (active Scene, open documents, selection); `control_play` (start, stop, console command; refused while the user is in Play); `capture_viewport` (a bounded, downscaled PNG of the Scene or Play view).

## Live editor

`NodeStorageAdapter` cannot tell that Desktop has a project open, so the two coordinate explicitly.

- **Allow External MCP Clients** (Engine Settings, desktop only, per device, default off) is independent of agents. Off: Desktop binds no port and writes no descriptor.
- Desktop keeps `<userData>/active-projects.json` (project path, guid, process id, whether external MCP is on), written by rename; entries whose process is gone are ignored.
- With the setting on and the project trusted, Desktop serves the MCP server on loopback only, rejects any request carrying a browser `Origin`, and writes an owner-only descriptor `<userData>/mcp-sessions/<projectGuid>.json` with the URL and a session token, removed when the project closes. A token for other MCP clients is kept in the secret store, with **Copy MCP Config** and **Rotate Token**.
- Every mutating call from outside passes the approval prompt in the editor, under the same permission modes agents use ([agents-plan.md](agents-plan.md#permissions)). The server sends progress notifications while it waits, so the client does not time out.
- When Desktop has the project open:
  - Read commands run on disk and say that unsaved editor changes are not included.
  - Mutating commands and `haptic mcp` attach to Desktop when the setting is on, so edits are live with undo. When it is off they exit 3 and name the three ways forward: turn the setting on, close the project, or pass `--standalone`.
- **Workspace Trust:** `simulate`, and any import or compile that would run project scripts or extensions, apply the editor's trust rules (`trust-gate.ts`). A terminal asks once; a non-interactive shell needs `--trust` or exits 3.

## Distribution

- Desktop carries `haptic` and its resources and offers **Install `haptic` Command in PATH** and **Uninstall**: a symlink on macOS and Linux, a user-scoped launcher on Windows, only when the user asks. The command always matches the installed Desktop.
- The workspace package runs from a checkout (`pnpm haptic`) for CI.

## Engine integration points

What exists today and what each part must change. Check these against the code before building; they are a starting map, not a contract.

- **Ancestry helpers:** `engineParentOf` and `walkAncestry` live in `packages/editor-kit/src/type-visuals.tsx`, the UI import that ties `script-compiler.ts`, `code-compiler.ts`, `graph-validation.ts` (`apps/editor/src/services/`) and `apps/editor/src/lib/create-project-asset.ts` to React. They move to `@haptic/object-model`.
- **Graph layout:** `graph-format.ts`, `format-tree-layout.ts` and `format-state-machine-layout.ts` (`packages/graph-ui/src/`) are pure except for `humanizePropertyLabel` in `graph-connect.ts` and the `@xyflow/react` import in `anim-transition-path.ts`.
- **Component rows:** `PropertyRow` is declared in `packages/editor-kit/src/property-grid.tsx` and the builders in `apps/editor/src/lib/component-property-rows.ts` import from `@haptic/editor-kit`. The row types must leave the UI package before the builders run headlessly.
- **Node descriptions:** many entries in `packages/scripting-nodes/src/node-api-manifest.json` have an empty `description`.
- **Compilation and validation** are editor services today (`apps/editor/src/services/`); extracting them is the largest part of this work.
- **Background Scenes:** `openDocument` throws for them (`apps/editor/src/services/document-service.ts`); documents have no `contentRevision`; Auto-Save's pause is a boolean (`apps/editor/src/context/use-project-save.ts`).
- **Runs in Node already:** `RuntimeDriver` (`packages/runtime/src/driver.ts`), the module loader, the Havok loader (`packages/physics/src/havok-loader.ts`), the navmesh bake (`packages/navigation/src/bake.ts`), `NodeStorageAdapter` (`packages/vfs/src/node-adapter.ts`), `writeCodeAsset`, the plugin package and asset diff code (`packages/assets/src/`) and `exportGame` (`packages/exporter/src/export-game.ts`). Whether a whole Scene simulates in Node without the game worker's bridge is unproven.
- **Packagers:** Windows, Linux and desktop packaging are in `packages/exporter/src/`; `mac-game-package.ts`, `ios-game-package.ts` and `android-game-package.ts` in `apps/desktop/src/` import nothing from Electron.
- **Texture encoder:** `apps/editor/public/basis/encode-worker.js` is a browser worker; a Node build does not exist.
- **Starters:** `ProjectService.scaffoldNewProject` already goes through `StarterScaffoldHost` (`apps/editor/src/services/project-scaffold.ts`).
- **Desktop:** `apps/desktop/src/main.ts` gains the loopback server, the two files under `userData`, and checked IPC for the PATH install (`isEditorIpcSender`).
- **Boundaries:** `eslint.config.js` bans the new packages from `apps/player` and bans React, Babylon and Capacitor from `@haptic/authoring` and `@haptic/mcp-server`.
- **Docs:** `docs/cli/` pages ship with the commands; `docs/editor/settings.md` gains the setting.

## Order

1. Design and contract: `architecture/authoring-and-cli.md`.
2. Decoupling: ancestry helpers, graph layout, component row types, the three packagers, node descriptions.
3. `@haptic/authoring`: the extractions, `HeadlessAuthoringHost`, the operations, Files rules, simulation, reference, the docs pack.
4. Gate: in Node alone, create a project, author a Scene, a Class graph and a Code asset, bake a navmesh, validate, compile, simulate with assertions, and export a web zip.
5. `@haptic/mcp-server` and `apps/cli` with every command, the mesh converters and the Node texture encoder.
6. Desktop bundle and the PATH install.
7. Gate: an end-to-end run through the commands, and a scripted MCP client driving `haptic mcp` over stdio.
8. Editor host: background Scenes, revisions, undo groups, the Auto-Save lease, locks, viewport capture, `EditorAuthoringHost`, the approval prompt.
9. Live editor: the registry, **Allow External MCP Clients**, the loopback server, CLI attach.
10. Gate: from an external MCP client and from `haptic mcp`, edit an open Class, a closed Scene and a Code asset in an open Desktop project, simulate, refuse a stale write, undo, and see the change in Source Control.
11. Later: `haptic bridge`.

## Open decisions

| Decision | Recommendation |
| --- | --- |
| Publishing `@haptic/cli` to a registry | Not until the command surface is stable; Desktop's bundle and the workspace package cover the first users |
| Packaging outside Desktop | Cache the desktop runtime archives in the user's cache folder |
| Simulation without the game worker | Prove a whole Scene runs in Node at step 3; if it cannot, run the worker entry in a Node worker thread |
| Settings category for **Allow External MCP Clients** | An Engine Settings category owned by the editor, which the agents module adds its own rows to |
