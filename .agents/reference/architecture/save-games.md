# Save Games

Typed Save Game definitions, the save/load service shared by Play, Preview Build and the exported player, actor-state capture, migrations, and per-host storage.

## Decisions

- Save Games persist selected gameplay data **independently of project files**. A project selects one definition (`ProjectSettings.saveGame.definitionGuid`); scripts use one service in editor Play, Preview Build and the exported web player.
- Saves never serialize Babylon scenes, GPU resources, JavaScript closures, active timers or engine subsystems. Only definition fields and explicitly selected actor/component state persist.
- Every async operation returns `{ ok: true, value }` or `{ ok: false, error: { code, message } }`; storage failure never silently switches to temporary memory.
- Two alternating checksummed generations per slot; never overwrite the sole valid generation. Missing, corrupt and incompatible are distinct outcomes, and a newer incompatible save is never silently downgraded to an older generation.
- New Game is not consent to discard data: damaged or incompatible slots need an explicit delete. App exit and backgrounding are not reliable points to finish an async write.
- Actor persistence targets the active **main world scene** only. Streamed scenes and SceneLayers are excluded until their instance identities give a stable contract; store cross-scene progress in definition fields.
- Exported desktop, Android and iOS games wrap the web player in a plain web view (no preload, no Capacitor) and use its OPFS storage; the Electron and Capacitor adapters serve only the editor.

## Ownership

| Area | Source |
| --- | --- |
| Definition, field types, error codes, value validation, `generateSaveGameTypes` | [`packages/core/src/save-game.ts`](../../../packages/core/src/save-game.ts) |
| `SaveGameService` (generations, checksums, migrations, namespaces) | [`save-game-service.ts`](../../../packages/core/src/save-game-service.ts) |
| Storage RPC (worker / Preview iframe ↔ host) | [`save-game-rpc.ts`](../../../packages/core/src/save-game-rpc.ts), [`packages/exporter/src/preview-save-storage.ts`](../../../packages/exporter/src/preview-save-storage.ts) |
| Disposable Simulation overlay | [`session-save-storage.ts`](../../../packages/core/src/session-save-storage.ts) |
| Actor/component capture, staging, apply | [`packages/runtime/src/save-game-world.ts`](../../../packages/runtime/src/save-game-world.ts) |
| Script API (`ctx.saveGame`, …) | [`packages/runtime/src/script-host-members.ts`](../../../packages/runtime/src/script-host-members.ts) (save members), [`script-context-factory.ts`](../../../packages/runtime/src/script-context-factory.ts) (migration members) |
| Host adapters (OPFS, Web Locks, Electron, Capacitor, Node) | [`packages/vfs/src/`](../../../packages/vfs/src/) `save-game-*.ts` |
| Desktop IPC owner | [`apps/desktop/src/desktop-save-games.ts`](../../../apps/desktop/src/desktop-save-games.ts) |
| Definition editor, typed nodes, save manager | [`apps/editor/src/`](../../../apps/editor/src/) `panels/save-game-panels.tsx`, `lib/save-game-catalog.ts`, `components/project-save-games-settings.tsx` |

## Definitions

- Asset type `SaveGame`, `.savegame.hasset`. Field types: `bool`, `int`, `float`, `string`, `tag` (unsigned 32-bit id, 0 = None), `enum` (with `enumId`; values are member names), `vector2`, `vector3`, `vector4`, `rotator` (`{ pitch, yaw, roll }`), `quat` and `color` (`{ x, y, z, w }`), `transform` (`position`, quaternion `rotation`, `scale`), `actor`, `class`, `asset`, `struct` (with `structId`, a Structure GUID or `engine:` id; values are plain records). `container` is omitted for one value, `array`, or `map`; a Map field names `keyType` (any type but `actor`, with `keyStructId` / `keyEnumId`) and stores `{ key, value }[]` with unique keys (compared as JSON). Vector, Rotator, Quaternion, Color and Transform records hold exactly their keys as finite numbers. The editor offers only Structures with no object, class, delegate, wildcard or actor field at any depth (`saveableStructures`); its **TagContainer** type is a `struct` field holding `engine:TagContainer`, as in Class variables. Field nodes carry `container`, the Structure or Enum as `typeClassId` (the property the type-reference validator reads) and a Map's `keyTypeId` / `keyTypeClassId`. Gameplay reads and writes a Map field as a JS `Map` (`ctx.getSaveField` / `setSaveField` and the migration accessors convert entries); `getSaveData()` exposes the stored entries. Actor, Class and Asset values persist stable ids or `null`.
- **Data Definition mode**: `dataDefinitionId` links a Data Definition; the stored asset then keeps `fields: []` and `defaults` (overrides by field id). `resolveSaveGameDefinition` (`apps/editor/src/lib/save-game-catalog.ts`) builds the fields, ids and defaults from the Data Definition each time a definition is read: the editor, Add Node, Play (`play-context` / `run-project-scene`), the settings save manager and Export all resolve, so Data Definition edits propagate without copying. An override wins only while it validates for the field; Data Definition fields a save cannot hold (object references) are skipped and listed. A missing Data Definition leaves no fields in the editor and fails Play and Export (`requireSaveGameDefinition`). The exported player only receives the resolved definition. The Data Definition is a required dependency of the Save Game asset, and Asset or Class overrides are dependencies typed by the Data Definition's fields. Linking a Save Game with fields of its own replaces them after confirmation; unlinking keeps the resolved fields as its own, ids unchanged.
- Each field has an immutable internal id separate from its editable name: renaming keeps existing saves; delete-and-add creates a different field. Raw ids are not shown in authoring controls. Added fields take their defaults when an older save loads.
- `schemaVersion` describes gameplay data and is separate from the save file format version and the project release version. The format version is 1; the service writes it and refuses every other version as `incompatible`. A generation file is one header line, `haptic-save <formatVersion> <sha256>`, a newline, then the JSON body written once; the checksum covers the body's UTF-8 bytes. A missing or malformed header or a checksum mismatch is `corrupt`.
- The default definition generates **Get/Set Save _Field_** nodes keyed by field id, and a `SaveData` interface (`generateSaveGameTypes`) for code tooling. JavaScript reads fields by name, so renames need code updates.
- Field nodes (`SAVE_FIELD_NODE_TYPE_IDS`, `apps/editor/src/lib/save-game-field-nodes.ts`) follow their field by id at hydrate (`applySaveFieldNodeSchema` with `HydrateGraphOptions.saveGameDefinition`): title, `fieldName` (the value pin's label), type, container and type references are the field's current ones and the pin regenerates. A field the definition no longer has leaves the node as saved (the refresh is not written back, so its name is the one last saved). Compile (`GraphCompileCacheOptions.saveGameDefinition`, keyed by `saveGameFingerprint`: field shapes without defaults) and `graphCompileSignature` take the definition too, so a retyped field recompiles its nodes; signatures read it from the open tab or the catalog header (`signatureSaveGameDefinition` in `play-content-service.ts`), compiles load it (`loadProjectSaveGameDefinition`). `saveGame.missing_field` (error, `graph-validation.ts`; helper `missingSaveFieldName`) names a Get or Set Save node whose `fieldId` the definition lacks, by its saved `fieldName`; migration field nodes are exempt (a migration may read a dropped field). Edit-time (graph panel), Play/Compile (`collectPlayPreviewScripts`) and export (fails with the message) apply it only when a resolved definition is available.
- Project defaults: `defaultProfile` and `defaultSlot` (`default`), `wipeOnPlay` (editor previews only).

## Service

- Operations: Get Save Data, New Game, Save Game, Load Game, List Saves, Delete Save (graph nodes and `ctx.*`). Empty Slot/Profile select the project defaults.

| Code | Meaning |
| --- | --- |
| `missing` | No save in that profile/slot |
| `corrupt` | Stored generations failed validation; preserve them |
| `incompatible` | Definition, schema or format not loadable by this build |
| `storage-full` | Write rejected for capacity; previous generation remains |
| `unavailable` | Storage backend unusable |
| `invalid` | Request or gameplay value invalid |
| `apply-failed` | Validated data could not be restored to the runtime |

- Namespace: `save-games/<projectId>/<preview|game>/<profile>/<slot>`, keyed by the stable project id so renames never change save identity. Editor previews and exported players never share a namespace; Reset only works on preview saves.
- Each ID is a URI-encoded segment of at most 120 encoded characters; `validateSaveGameId` applies that rule. The settings save manager names the profile and slot on every call and builds its service without the project defaults (editing them never rebuilds it), so it checks Default Slot and Default Profile with `validateSaveGameId` instead of the constructor, and words each failure for its field.
- Save Game snapshots the definition fields synchronously when called (`captureFields` before queueing; an invalid value fails that save with `invalid`); actor/component state (`captureState`) runs at the runtime simulation boundary (`atBoundary`); encoding, hashing and storage run afterwards. Async completion is not zero frame cost. A blocking load that holds the simulation (a Spawn Actor whose Class is still loading, Load Asset or Load Scene (Blocking)), also one another owner starts later in the requesting tick, passes no game time: the boundary waits for it to settle and never captures or applies inside it. A main Scene load or realization refuses the operation (`unavailable`), as Stop does, also while it waits.
- Conflicting operations are serialized; on web, Web Locks cover the full read/choose/write transaction across same-origin tabs. Native hosts need equivalent host-owned coordination.
- Loads validate format, definition, schema, field values and runtime state before applying; a failed load never replaces the current data. New Game and Load replace contents but keep the identity of the record from Get Save Data. Loads never write storage: only Save Game and Import commit a generation (`commit`), and the settings save manager's Inspect is a load on its own service.
- Each slot's `sequence` (shown as **Generation**) is a per-slot write counter: every commit writes the last valid generation's sequence + 1, stamped with the definition's `schemaVersion`.
- `incompatible` (`assertCompatible`, `migrate`, `restoreFields`): another project or definition id, a save schema higher than the definition's, a format version other than 1, a stored value that fails its field's current type without a migration, an incomplete chain or a failed migration. A lower schema with no registered migrations is not incompatible.
- Operations run in call order on one queue per service; Save Game's fields are the ones held at the call, so a field set after the call (same tick or from Completed) is not in that save, and of two saves to one slot the later call is the newer generation.
- A slot whose latest generation is `incompatible` (fails `migrate`/`restoreFields`) refuses Save Game with `incompatible`: only Delete Save frees it (never overwrite a save this build cannot read).
- `ctx.setSaveField` refuses a value the field cannot hold (any `SaveGameError` from `setField`) without throwing: the field keeps its value and `reportScriptDiagnostic` (`saveGame.invalid_value`, category Save Game) reports it at the node `locateScriptNode` finds, so the graph continues. Typed Set Save nodes cannot receive a wrong type from a wire (pin assignability); the path is Code, a by-id Set Save Field, or a node typed for another field.
- `ctx` members can be destructured but must not be enumerated or spread: the host shares most members through its prototype.

## Gameplay state

- **Save Game** component selects actor transforms, actor/script variables and component variables (inherited ones included). Each save captures the selection at that moment.
- Spawned actors must be registered with stable identities (`ctx.registerSaveActor(actor, persistentId)` before first capture). A restored spawned actor takes its persistent id as its guid; ids already used by a live actor are rejected. The tracked actors are forgotten when the main Scene departs (the same Scene loading again included) and when Play stops (`SessionBoundaries.resetForSceneLoad` / `dispose`); the next Scene's actors register as they realize.
- Transform saves include stable parent references; missing or cyclic parents reject the load. Actor references resolve after actors are restored and before **On Game Loaded**.
- Selected variables support nested Maps with string or finite-number keys (kept distinct). Cycles, unsupported keys or malformed Map data reject the operation without replacing the checkpoint.

## Migrations

- Migrations receive a detached document (`schemaVersion`, `fields` keyed by field id, optional `state`) and upgrade exactly one version; they may mutate or return a replacement, sync or async. Register them before loading (Register Save Migration / `ctx.registerSaveMigration`).
- They run on a validated copy; failure leaves stored generations intact. Loading a migrated save never rewrites its source; the first save after an upgrade archives the original (`original-v<n>-…`), kept until explicit delete.
- If any custom migration applies, every intermediate version must be registered (no-ops allowed); an incomplete chain rejects load and save. Without custom migrations, added defaults and id-stable renames upgrade automatically. Actor fields are persistent-id strings during migration.
- Inspection in the editor never runs game scripts or custom migrations. Its fields, or why it failed, render inside the inspected save's row.

## Storage hosts

| Host | Location |
| --- | --- |
| Web editor and exported web player | OPFS (`haptic-game-saves`), separate preview/game namespaces; subject to quota, eviction and user deletion |
| Exported desktop game (Electron, no preload) | The same OPFS folder in Chromium's storage under `userData` = `<appData>/Haptic Games/<projectId>` (`apps/desktop/src/game-host.ts`) |
| Exported Android game (WebView on `https://appassets.androidplatform.net/game/`) | The same OPFS folder in the app's WebView data |
| Exported iOS game (WKWebView on `app://game/`, default website data store) | The same OPFS folder in the app's WebKit website data. iOS 17-18 WebKit has OPFS but no `createWritable` (Safari 26): writes take the sync-access-handle path below |
| Electron editor | Dedicated subdirectory of `userData`, through desktop IPC |
| Capacitor editor | iOS `Library/Application Support`, Android internal files. Capacitor Filesystem removes the destination before moving, so the adapter replaces only the inactive generation and claims no atomic rename |
| Exported desktop game (Electron, no preload) | The same OPFS folder in Chromium's storage under `userData` = `<appData>/Haptic Games/<projectId>` (`apps/desktop/src/game-host.ts`) |
| Exported Android game (WebView on `https://appassets.androidplatform.net/game/`) | The same OPFS folder in the app's WebView data |
| Exported iOS game (WKWebView on `app://game/`, default website data store) | The same OPFS folder in the app's WebKit website data. iOS 17-18 WebKit has OPFS but no `createWritable` (Safari 26): writes take the sync-access-handle path below |

- `createSaveGameStorage` (`save-game-storage.ts`) picks the adapter from the host (`getHostPlatform`: Capacitor, then the Electron save bridge, else web); capability never picks it, so a slot is always read from the backend that wrote it. The player calls it on the main thread (`apps/player/src/boot.ts`, `createSaveStorageServer`); the game worker reaches it through the storage RPC.
- `WebSaveGameStorage` reads, lists and deletes on the calling thread and writes through `OpfsFileOps.writeBinary` (`opfs-file-ops.ts`; the shared storage worker on a page that can start one): `createWritable` where file handles have it, else a staged `.haptic-*.tmp` file written with a sync access handle (dedicated workers only) and moved over the target. Both write the same files, so a browser gaining `createWritable` reads the same saves. List skips staged names. A staged write is atomic per file; the two checksummed generations cover an interrupted one either way.
- No IndexedDB or native fallback: the service already needs a secure context (`crypto.subtle`), and every secure WebKit or Chromium context the hosts use has OPFS. Where it does not (no `navigator.storage.getDirectory`, as in a Safari private window) or neither write method exists, every operation fails `unavailable` with the adapter's message; a `QuotaExceededError` keeps its name and maps to `storage-full`. Storage errors reach the node result, never an uncaught exception.

- Preview Build forwards storage requests to the editor host through a scoped bridge, sharing Overlay Play's preview slots and reset controls.
- `createSessionSaveStorage` is the boundary for disposable Simulation sessions: untouched keys read through to the Preview namespace without copying; writes and deletes stay in a bounded local overlay dropped on dispose. It never writes the backing adapter or requests persistence. Its byte budget counts UTF-16 key/value data, not heap.
- `createSaveGameStorage` (`save-game-storage.ts`) picks the adapter from the host (`getHostPlatform`: Capacitor, then the Electron save bridge, else web); capability never picks it, so a slot is always read from the backend that wrote it. The player calls it on the main thread (`apps/player/src/boot.ts`, `createSaveStorageServer`); the game worker reaches it through the storage RPC.
- `WebSaveGameStorage` reads, lists and deletes on the calling thread and writes through `OpfsFileOps.writeBinary` (`opfs-file-ops.ts`; the shared storage worker on a page that can start one): `createWritable` where file handles have it, else a staged `.haptic-*.tmp` file written with a sync access handle (dedicated workers only) and moved over the target. Both write the same files, so a browser gaining `createWritable` reads the same saves. List skips staged names. A staged write is atomic per file; the two checksummed generations cover an interrupted one either way.
- No IndexedDB or native fallback: the service already needs a secure context (`crypto.subtle`), and every secure WebKit or Chromium context the hosts use has OPFS. Where it does not (no `navigator.storage.getDirectory`, as in a Safari private window) or neither write method exists, every operation fails `unavailable` with the adapter's message; a `QuotaExceededError` keeps its name and maps to `storage-full`. Storage errors reach the node result, never an uncaught exception.

- **Request Persistent Storage** only asks the browser to reduce eviction; export saves that need an independent backup. Import validates before committing as a new generation.
