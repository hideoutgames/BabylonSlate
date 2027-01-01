import { resolvePixelsPerUnit } from "@haptic/core";
import { buildParticleParameterCatalog, materialParameterTextureAssetGuids } from "@haptic/assets";
import { selectedAudioMixerVolumes } from "@haptic/render";
import { buildMaterialParameterCatalog } from "@haptic/shader-graph";
import type { CommandMessage } from "@haptic/bridge";
import type { RawInputEvent } from "@haptic/input";
import { createSessionSaveStorage, type CollisionTriangleMesh, type ExtensionGameLibrary, type ProjectDocument, type SaveGameStorage } from "@haptic/core";
import { applyRuntimeSourceControl, createPlayBootCoordinator, createRuntimeFromLoad, type RuntimeDriver } from "@haptic/runtime";
import { playAnimClipCatalog } from "../lib/anim-clip-catalog";
import { playRegistryViews } from "../lib/play-registry-views";
import { playAssetCatalog } from "../services/asset-catalog";
import { DocumentService } from "../services/document-service";
import { acquirePlayAssetSources, mergePreparedPlaySources, requiredProjectAssets, type PlayAssetSourceHost } from "../services/play-asset-sources";
import { createPlayContentService } from "../services/play-content-service";
import { playLoadControl, playPhysicsFromSceneSettings } from "../services/play-physics";
import type { ProjectService } from "../services/project-service";
import { prepareSaveGameConfiguration } from "../services/save-game-configuration";
import { projectTypeSchemas, requireSaveGameDefinition } from "../lib/save-game-catalog";

/*
 * Runs a project's scene headlessly, as editor Play does without a renderer: the same compile,
 * asset preparation, load control (Audio Mixer volumes and Material parameter catalog included) and boot sequence, in-process. Play's host side is answered at
 * once (nothing draws here): loading screens and models count as shown, Scene Layers and streamed
 * scenes as ready, and preloads and streamed scenes get their sources from the same preparation,
 * by the tick after the one that asked. A ragdoll takes a stand-in skeleton where its actor stands, so it simulates.
 * Havok loads its packaged wasm instead of the editor's URL, and save data stays in memory.
 * With `extensions`, the enabled gameplay extensions link for web Play and Workspace Trust is the
 * project's own, as in editor Play; without it, a trust-gated node refuses.
 */

/** Save storage with nothing saved; a session overlay keeps the run's writes in memory. */
export const emptySaveStorage: SaveGameStorage = {
  read: async () => null,
  write: async () => {},
  remove: async () => {},
  list: async () => [],
  withLock: (_key, operation) => operation(),
};

/** What the renderer captures for a ragdoll, without its Model: a person's spine and head above the actor's origin. */
export function standInPose(
  runtime: RuntimeDriver, { slotId, requestId, boneNames }: Extract<CommandMessage, { type: "captureRagdollPose" }>,
): Parameters<RuntimeDriver["applyRagdollPoseCaptured"]>[0] {
  const actor = runtime.getWorld().getActors().find((entry) => runtime.actorSlot(entry) === slotId);
  if (!actor) return { type: "ragdollPoseCaptured", slotId, requestId, error: "The ragdoll's actor is gone" };
  const { x, y, z } = actor.transform.position;
  const names = boneNames.length > 0 ? boneNames : ["hips", "chest", "head"];
  return { type: "ragdollPoseCaptured", slotId, requestId, bones: names.map((name, index) => ({
    name, parentName: names[index - 1] ?? null, position: { x, y: y + 90 + index * 35, z }, rotation: { x: 0, y: 0, z: 0, w: 1 },
  })) };
}

export type ProjectSceneRun = {
  /** Session errors: failed asserts, uncaught errors, failed scene loads and a failed boot. */
  problems: string[];
  /** Print String and Output Log lines, in order. */
  logs: string[];
  /** Ticks the session completed. */
  tickIndex: number;
};

export async function runProjectScene(options: {
  project: ProjectService;
  document: ProjectDocument;
  scenePath: string;
  ticks: number;
  /** Link the enabled gameplay extensions, and check Workspace Trust, through the project's extension service. */
  extensions?: boolean;
  /** Where the game saves; runs given the same one follow each other as launches of a packaged game do, whose saves nothing wipes. */
  saves?: SaveGameStorage;
  /** Input events pushed before a tick (0-based), as Play's frame signal carries what capture saw since the last frame. */
  input?: (tick: number) => readonly RawInputEvent[];
  /**
   * Follows the session: `command` sees each command the runtime emits, `ticked` runs after each tick (0-based) with the
   * tick's own milliseconds, before the frame boundary that follows it. Commands are then only passed on, not kept, so `logs` stays empty.
   */
  observe?: { command?: (command: CommandMessage) => void; ticked: (tick: number, elapsedMs: number, runtime: RuntimeDriver) => void };
}): Promise<ProjectSceneRun> {
  const { project, document } = options;
  const registry = project.registry!;
  const playContent = createPlayContentService({
    documents: new DocumentService(),
    project,
    readAssetChunk: (path, chunk) => project.readAssetChunk(path, chunk),
    projectDocument: () => document,
    onGameScriptsCompiled: () => {},
  });
  const host: PlayAssetSourceHost = {
    registry,
    project: document,
    createScope: (owner) => project.createAssetLoadScope(owner),
    traceExecution: true,
    compile: (required, storedDocuments) => playContent.compileGameScripts(required, undefined, document, { traceExecution: true, storedDocuments }),
    checkContent: playContent.checkPlayContent,
    ...(options.extensions ? { assertTrustGatedNodesAllowed: (findings) => project.extensions.assertTrustGatedNodesAllowed(findings) } : {}),
  };
  const extensionLibraries: ExtensionGameLibrary[] = options.extensions
    ? await project.extensions.gameLibraries({ platform: "web", editor: true })
    : [];
  const sceneGuid = registry.list().find((asset) => asset.path === options.scenePath)?.header.guid;
  if (!sceneGuid) throw new Error(`No scene at ${options.scenePath}`);
  const lifetime = new AbortController();
  const prepared = await acquirePlayAssetSources(host, [sceneGuid, ...requiredProjectAssets(registry, document)],
    { consumer: `Play Scene ${sceneGuid}`, signal: lifetime.signal });
  const sets = [prepared];
  const commands: CommandMessage[] = [];
  let runtime: RuntimeDriver | undefined;
  try {
    const { game, content } = prepared;
    const scene = game.scenes.get(sceneGuid)!;
    const physics = playPhysicsFromSceneSettings(scene.settings);
    const views = playRegistryViews(registry.list());
    const load = playLoadControl({
      sessionMode: "play",
      seed: 1,
      sceneAssetGuid: sceneGuid,
      scene,
      physicsWorld: physics.physicsWorld,
      gravity: physics.gravity,
      gameInstanceClass: document.settings.gameInstanceClass ?? undefined,
      scenes: [...game.scenes].map(([guid, entry]) => ({ guid, scene: entry })),
      sceneLayers: [...game.sceneLayers].map(([guid, layer]) => ({ guid, layer })),
      sceneNavmeshBytes: Object.fromEntries(game.navmeshBytes),
      ...(game.componentChunks && game.componentChunks.size > 0
        ? { sceneComponentChunks: Object.fromEntries(game.componentChunks) }
        : {}),
      saveGame: await prepareSaveGameConfiguration({
        projectId: project.guid,
        settings: document.settings.saveGame,
        loadDefinition: async (guid) => requireSaveGameDefinition(await project.loadDocument("save-game", registry.getByGuid(guid)!.path), projectTypeSchemas(registry.list(), [])),
        storage: createSessionSaveStorage(emptySaveStorage),
      }),
      inputAssets: await playContent.collectPlayInputAssets(prepared.game.decodedPayloads),
      dataAssets: content.dataAssets,
      curveAssets: content.curveAssets,
      cameraShakeAssets: content.cameraShakeAssets,
      globalParameterCatalog: content.globalParameterCatalog,
      timelineClipAssets: content.timelineClipAssets,
      ...playAssetCatalog({ registry, settings: document.settings, sceneGuid }),
      collisionPresets: document.settings.physics.collisionPresets,
      colorPalettes: document.settings.colorPalettes,
      // The project's physics timing and collection cadence, as Play sends them.
      physicsRate: document.settings.physics.physicsRate,
      maxPhysicsStepsPerFrame: document.settings.physics.maxPhysicsStepsPerFrame,
      garbageCollectionIntervalSeconds: document.settings.garbageCollectionIntervalSeconds,
      pixelsPerUnit: resolvePixelsPerUnit(document.settings.twoD.pixelsPerUnit),
      texturePixelSizes: Object.fromEntries(content.texturePixelSizes ?? []),
      audioAssetGuids: views.audioAssetGuids,
      // The selected Audio Mixer's volumes and the Material parameters scripts read and set, as Play sends them.
      audioMixer: selectedAudioMixerVolumes(content.audioLibrary),
      materialParameterCatalog: buildMaterialParameterCatalog(content.materialDocuments, content.materialFunctions),
      materialTextureAssetGuids: materialParameterTextureAssetGuids(game.textureBytes, content.renderTargetTextures),
      particleParameterCatalog: buildParticleParameterCatalog(content.particleLibrary),
      animClipCatalog: playAnimClipCatalog(registry.list(), content.animClipCatalog),
    });
    load.havokWasmUrl = undefined;
    load.sceneCatalog = views.sceneCatalog;
    load.classAssetGuids = views.classAssetGuids;
    load.consoleCommands = views.consoleCommands;
    if (extensionLibraries.length > 0) load.extensionLibraries = extensionLibraries;

    // Sources prepared later join the first ones, and the runtime takes the merged controls, as in Play.
    // As Play's sources do (`markSourceReady`), prepared assets read Loaded, so a Soft reference loaded first is ready.
    const publishReady = (required: ReadonlySet<string>) =>
      runtime!.setAssetLoadStates([...required].map((guid) => ({ guid, state: "ready" as const })));
    /** The source loads still running, which the next tick waits for. */
    const loading = new Set<Promise<unknown>>();
    const acquire = (guids: readonly string[], consumer: string, signal: AbortSignal) => {
      const load = (async () => {
        const next = await acquirePlayAssetSources(host, guids, { consumer, signal: AbortSignal.any([signal, lifetime.signal]) });
        sets.push(next);
        for (const control of mergePreparedPlaySources(sets)!.controls) await applyRuntimeSourceControl(runtime!, control);
        publishReady(next.required);
        return next;
      })();
      const settled = load.then(() => {}, () => {}).finally(() => loading.delete(settled));
      loading.add(settled);
      return load;
    };
    const answer = (command: CommandMessage) => {
      const session = runtime!;
      switch (command.type) {
        case "sceneLoading": session.notifySceneLoadingPainted(command.sceneAssetGuid, command.sceneLoadId); break;
        case "sceneRealized": session.notifySceneModelsReady(command.sceneAssetGuid, command.sceneLoadId); break;
        case "sceneLayerLoading": session.notifySceneLayerLoadingPainted(command.layerId, command.layerLoadId); break;
        case "sceneLayerRealized": session.notifySceneLayerReady(command.layerId, command.layerLoadId); break;
        case "sceneStreamRealized": session.notifySceneStreamReady(command.actorGuid, command.streamLoadId); break;
        case "requestModelTriangles":
          // The newest load first: an earlier one may have let go of its Models.
          void (async () => {
            let mesh: CollisionTriangleMesh | null = null;
            for (const set of [...sets].reverse()) if ((mesh = await set.cookComplexCollision(command.assetGuid).catch(() => null))) break;
            session.receiveModelTriangles(command.assetGuid, mesh && { positions: mesh.positions.slice(), indices: mesh.indices.slice() });
          })();
          break;
        case "captureRagdollPose": session.applyRagdollPoseCaptured(standInPose(session, command)); break;
        case "assetPreload":
          void acquire(command.assetGuids, command.ownerId, lifetime.signal).then(
            () => session.notifyAssetPreloadResult({ preloadId: command.preloadId, success: true, progress: 1 }),
            (error: unknown) => session.notifyAssetPreloadResult({ preloadId: command.preloadId, success: false, error: String(error) }));
          break;
      }
    };
    runtime = createRuntimeFromLoad(load, (command) => {
      if (!options.observe || command.type === "diagnostic" || command.type.endsWith("LoadFailed")) commands.push(command);
      options.observe?.command?.(command);
      // After the command returns, as a host's reply would arrive.
      queueMicrotask(() => answer(command));
    }, options.saves ?? createSessionSaveStorage(emptySaveStorage), {
      acquireScene: async (guid, request) => {
        const source = await acquire([guid], request.consumer, request.signal);
        // Released with the rest when the run ends.
        return { scene: source.game.scenes.get(guid)!, release: () => {} };
      },
    });
    for (const control of prepared.controls) await applyRuntimeSourceControl(runtime, control);
    publishReady(prepared.required);
    const problems: string[] = [];
    await createPlayBootCoordinator().play(runtime).catch((error: unknown) => {
      problems.push(`Play did not start: ${error instanceof Error ? error.message : String(error)}`);
    });
    if (!problems.length) {
      for (let tick = 0; tick < options.ticks; tick++) {
        const events = options.input?.(tick) ?? [];
        if (events.length) runtime.pushInput(events);
        const started = performance.now();
        runtime.tick();
        options.observe?.ticked(tick, performance.now() - started, runtime);
        // A frame boundary: latent work that waits on storage, console commands or sources settles between ticks, as between
        // Play frames. A source load gets the time it takes, so what a run does by which tick never depends on the machine.
        do {
          await Promise.all(loading);
          await new Promise((resolve) => setTimeout(resolve, 0));
        } while (loading.size > 0);
      }
    }
    const logs: string[] = [];
    for (const command of commands) {
      if (command.type === "log" || command.type === "print") logs.push(String((command as { message?: unknown }).message ?? ""));
      if (command.type === "diagnostic" && command.severity === "error") {
        problems.push(`${command.message} (${[command.assetGuid, command.nodeId].filter(Boolean).join(" › ") || command.code})`);
      } else if (command.type === "sceneLoadFailed" || command.type === "sceneLayerLoadFailed") {
        problems.push(command.message);
      }
    }
    return { problems, logs, tickIndex: runtime.getWorld().clock.tickIndex };
  } finally {
    runtime?.stop();
    lifetime.abort();
    for (const set of sets) set.release();
  }
}
