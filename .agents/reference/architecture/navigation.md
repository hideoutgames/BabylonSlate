# Navigation

Recast navmesh bake, Scene `navmesh` chunk, runtime crowd/obstacles/cost volumes, scripting hooks and debug overlays.

## Invariants

- `@haptic/navigation` may use Recast wasm (`@recast-navigation/core` / `generators`) but must not import React, Babylon, Capacitor or `@recast-navigation/babylon` (not a published package). Do not use Babylon `RecastJSPlugin`.
- `@haptic/scripting-nodes` must not import `@haptic/navigation`; graphs call `ctx.*` hooks.
- Play never generates a navmesh; it only imports baked bytes. Export never auto-bakes.
- `worldToRecast` / `recastToWorld` are the only 2D axis remap (world `(x, y)` ↔ Recast `(x, 0, y)`); no other code touches Recast axes.
- A navmesh is not a Content Browser asset: bytes live in the Scene's `navmesh` chunk.
- Units: world units are centimetres (`NAV_UNITS_PER_METRE`; this package does not depend on `@haptic/core`). Cell Size and Cell Height are world units (20 cm); every other bake setting is in cells, so it scales with them. Agent defaults, query extents, obstacle and cost-volume margins, the crowd's collision query range and the arrival speed are written in metres through it. Detour keeps a few absolute epsilons (path-corner and steering thresholds, about 1e-4 to 1e-2 units), which are tighter in metres at centimetre scale; crowd and path tests pass at it.
- Recast's module starts with a 64 MiB WebAssembly memory. It is held, never pinned: a backend holds it from its first `importNavMesh` until `dispose` (once, however often it imports), and `withNavigation` work (the main thread's navmesh overlay decoding a bake into debug triangles) holds it while it runs. When the last holder lets go the module unloads with its memory, so a stopped Play session or a Scene without a navmesh keeps none; `initNavigation` loads it again before the next import (`RuntimeNavigation.needsInitialization` asks `navigationLoaded()`). A bake (`generateNavMesh`) loads it without holding it.
- Recast's JavaScript wrappers leave heap objects behind; the backend frees them itself (no patch): `TileCache.destroy` leaves the tile cache's wrapper (`destroyTileCache`), `importNavMesh` / `importTileCache` the `NavMeshExport` request (`importBakedNavMesh`), `Crowd.addAgent` and `CrowdAgent.updateParameters` a `dtCrowdAgentParams` (`addCrowdAgent`; `updateAgent` writes the agent's own parameters, as Detour's copy does), and `TileCache.addCylinderObstacle` a `Vec3`. Recast's importer also never frees a tile-cache bake's compressed tiles on each import (no binding reaches them): unloading the module with its last holder is what returns them.
- Recast loads only through `initNavigation` or `withNavigation` (`init()` with no implementation, so tests and the dev server run the compat build's embedded wasm). Builds resolve that import to the package's file build and ship its wasm once, as `recast/recast-navigation.wasm`, which every Recast chunk fetches; the build fails unless the compat build embeds exactly that wasm ([exporter files](exporter.md#files-and-catalog)).

## Ownership

| Area | Source |
| --- | --- |
| Generate / export / import, tile cache, backend, remap, facing, blocker solids, chunk helpers, debug primitives, bake worker | [`packages/navigation/src/`](../../../packages/navigation/src/) (`recast-backend.ts`, `geometry.ts`, `blockers.ts`, `remap.ts`, `facing.ts`, `chunk.ts`, `debug-primitives.ts`, `bake-worker.ts`) |
| Play navigation state (`RuntimeNavigation`) | [`packages/runtime/src/runtime-navigation.ts`](../../../packages/runtime/src/runtime-navigation.ts) |
| Graph nodes (`ctx.findPathTo`, `ctx.moveTo`, …) | [`packages/scripting-nodes/src/navigation.ts`](../../../packages/scripting-nodes/src/navigation.ts) |
| Bake collect, modal, Save auto-bake | [`apps/editor/src/context/nav-bake-context.tsx`](../../../apps/editor/src/context/nav-bake-context.tsx), [`apps/editor/src/lib/nav-bake-save.ts`](../../../apps/editor/src/lib/nav-bake-save.ts) |
| Chunk write (`writeSceneNavmeshChunk`) | [`apps/editor/src/services/project-service.ts`](../../../apps/editor/src/services/project-service.ts) |
| Play bytes (Scene chunk selection in `selectedChunks`, read in `acquirePlayAssetSourcesAttempt`) | [`apps/editor/src/services/play-asset-sources.ts`](../../../apps/editor/src/services/play-asset-sources.ts) |
| Bake collect, editor and Play overlays | [`packages/render/src/`](../../../packages/render/src/) (`nav-bake-geometry.ts`, `nav-debug-overlay.ts`, `play-navigation-overlay.ts`) |

## Formats

| Field | Value |
| --- | --- |
| Parent | Scene `.scene.hasset` extra chunk |
| Chunk id | `NAVMESH_CHUNK_ID = "navmesh"` |
| Solo / tiled | `exportNavMesh()` bytes |
| Tile cache (dynamic obstacles) | magic `HPNT` + `exportTileCache()` |

- Scene Save preserves the stored chunk without reading it; `writeSceneNavmeshChunk` writes it after the other chunks. Readers load it by chunk id.
- `NavMeshSettings` stay in Recast's own units (cells, cell heights, degrees); generators apply conversions.

## Backend contracts

- `importNavMesh` decodes before releasing the live mesh, so a failed import keeps it. `findPath` returns empty when unreachable, never a partial path.
- Tile cache: 32-cell tiles, 128 obstacles; crowd: 128 agents. Full capacity returns `""` instead of throwing. Obstacle edits batch before the next query/crowd step.
- Obstacles and cost volumes take center `pose` and full `size`; cylinders use X/Z as diameters. Unwalkable obstacles carve; cost volumes set Detour poly areas and filter costs and never call `addObstacle`.
- Up to 62 distinct cost prices (area 63 is walkable); overlaps use the highest price; a 63rd distinct price throws before changing anything.
- `syncAgentPosition` projects a physics-resolved position onto the corridor without resetting the destination. It skips the closest-point query and the npos write when the position equals the last sync's, the agent's npos still equals that sync's projection (exact: both are float32) and the navmesh revision is unchanged; the revision advances on import and on every flush that rebuilt tiles or restamped cost areas, and the sync flushes first as the query would. `agentPositionInto` / `agentVelocityInto` read npos and velocity into caller storage. `dispose()` is idempotent and the backend can import again.
- Fixed-dt crowd steps with the same bytes must be identical across backends; if that breaks, record agent pose into traces instead of recomputing.

## Editor bake

- Place Actors **NavMesh** (`NavMeshComponent`) and **NavMesh Blocker** (`NavMeshBlockerComponent`) only; neither is an Add Component row.
- Bake runs one at a time in a dedicated worker behind a non-dismissable modal on a painted frame (collect → generate → write). Cancel only during generate; worker failure fails the bake instead of hanging.
- Auto Bake On Save (default off) awaits `flushNavBakeForSave()`. Closing the Scene tab unregisters the collector.
- 3D collect: world meshes of the `MeshComponent`s `meshAffectsNavigation` admits (visual children, winding reversed, pick proxies skipped; `affectsNavigation` `auto` takes only actors `navActorStaysPut` admits; `always` / `never` override; on an actor with both kinds the excluded components' visual subtrees, `EditorSceneSync.meshForComponent`, are skipped), Colliders `colliderAffectsNavigation(…, "3d")` admits (only `always`, moving actors included) as solids from `colliderBakePart` in `blockers.ts` (box and cylinder as themselves, sphere and capsule as upright bounding cylinders, convex as its local AABB box, triangle mesh as its triangles; component × actor-chain transform, no 0.05 floor), plus static unwalkable blockers. The Feature Test's own bake (`featureTestNavBakeInput`) mirrors the same rules. 2D collect: walkable quad around content, 2D collider shapes as walls (only Colliders `colliderAffectsNavigation` admits: `affectsNavigation` `auto` skips triggers, Light Only, actors whose body is dynamic or kinematic or that have Movement or a Nav Agent (`navActorStaysPut`, shared with Meshes; a bodiless actor without either stays put), and static actors under a moving ancestor; `always` / `never` override; a Sprite Collision Collider bakes its Sprite's physics shapes through `NavBakeCollectExtras.spriteAssets`, nothing when unresolved), editor Drop in 2D stands on the same Colliders, tilemap chains, static blockers by XY; MeshComponent XY verts are not used. Dynamic and cost blockers are skipped at bake. Bake Bounds clip inputs.
- Show Navmesh (`scene.settings.showNavmesh`, default off) owns the editor overlay; it rereads the chunk only after a registry change and redraws only when blockers, bake bytes or physics world changed (scene mesh churn re-probes shaders).

## Runtime

- Hosts pass `sceneNavmeshBytes` keyed by canonical scene guid; `loadNavMesh` imports before Play realizes. Editor Play and the exported player's worker send it without bytes, so the worker imports the startup Scene's catalogued mesh instead of a second copy. Change Scene selects the target mesh before Begin Play and clears navigation for unbaked targets. Stop disposes the session.
- `NavAgentComponent` registers agents after Begin Play, or lazily on the first Move To. Dynamic unwalkable blockers → `addObstacle`; cost blockers → `applyCostVolume` (re-stamped only when kind, cost or world pose changed). Streamed instances do not apply cost blockers.
- A Behaviour Tree Move To projects its destination onto the navmesh once per destination, backend and `navMeshRevision()` (kept per task memory); later ticks reuse the projected point or the failure. `navMeshRevision()` applies pending obstacle and cost changes as a query does and changes whenever a `closestPoint` result can (import, dispose, a flush that rebuilt tiles or restamped areas).
- A Move To (graph node or Behaviour Tree task) that produces no path is a Session Report warning (`warnMove` → host `warnActor`: `recordDiagnostic` plus a `diagnostic` command, severity `warning`, so it never pauses Play), once per actor and code per session; the message names the actor by display name and `assetGuid` is the asset holding it (`actorSourceAsset`, as `bt.missing_tree`). Codes: `nav.no_agent` (no Nav Agent), `nav.no_navmesh` (no loaded navmesh), `nav.destination_off_navmesh` (`closestPoint` found no polygon within the 4 m query extents per axis), `nav.agent_off_navmesh` (a non-physical agent Detour placed `INVALID`, which never moves; `agentOnNavMesh`) and `nav.unreachable` (`findPath` from the agent's crowd position is empty, i.e. another island). The first four refuse the move (the task fails); `nav.unreachable` keeps it, so the crowd walks the partial corridor and a task keeps running. The route check runs only after the crowd target is set, once per actor, destination, backend and navmesh revision (`routeChecks`), and not for a physical agent without a crowd agent yet. Unreported: a full crowd (`addAgent` returns `""`) and a streamed actor that is not ready.
- Graph Move To (`navigation.moveTo`): **Out** runs at once; **On Finished** (`latentOutput`, so an unwired one compiles to the plain `ctx.moveTo` call and the entry does not wait) is a forked wait (`forkOutputIf`: its own `__latent` generator, joined with `yield` after **Out**'s chain), so nothing **Out** waits on holds it back. `ctx.moveTo(…, true)` → `RuntimeNavigation.beginMove` returns a handle; `ctx.waitMoveTo` → `waitMove` (a `TickWait`, resumed through `continueSimulation`). **Result** (`engine:MoveToResult`: None, Success, Failed, Aborted) is None until On Finished. `settleMoves` runs every unpaused tick after the crowd step, with or without a navmesh, and reports a result only in a tick after the request's: Success within `DEFAULT_MOVE_TO_ACCEPT_RADIUS` (horizontal) of the projected target; Failed when the move could not start (each `nav.*` warning case except unreachable), when the actor lost its Nav Agent, or for `nav.unreachable` once the agent's horizontal speed drops under `MOVE_STOPPED_SPEED` after moving (or it never moved within `MOVE_START_TICKS`); Aborted when `setAgentTarget` (another Move To, a Behaviour Tree task) or `stopAgent` (Stop Movement) replaces it. A destroyed or departed actor, a Scene change or a navmesh import drops its requests unreported (`dropMoves`, `clearAgents`), so its On Finished never runs. The Code function (`nodeApiOmits`) is the plain call. Behaviour Tree Move To tasks are unchanged and report through their task result.
- The crowd tick composes Nav Agents and moving cost blockers through two `WorldTransformComposer`s over the World's live guid index (`World.liveActorsByGuid`), and keeps its posed-agent list, depth map and point reads in scratch it clears when the tick ends. Crowd poses write before the published frame, parents before children (sorted by depth only when a posed agent has a parent). Agents face velocity while moving (3D about +Y, 2D about +Z) and keep facing when idle.
- In 3D a dynamic RigidBody owns the actor position: navigation supplies XZ steering, preserves vertical velocity and syncs the crowd to the physics result.
- The crowd tick registers agents only while one may still register: after a pass that left no Nav Agent owner waiting (stream not ready, no reachable point, backend refused), it skips until `World.structuralRevision`, the backend or the agent set changes.
- Agent lookups use the World's GUID-to-actor map and component owner index ([object-model.md](object-model.md)), never a per-agent world scan.
- Debug overlays (`shownav`, `showpathfinding`, `shownavagent`) read live crowd telemetry (`agentDebugState`) at up to 5 Hz; they never issue extra path queries. Blocking Volumes belong to physics, not navigation.
