import { afterEach, beforeEach, describe, vi } from "vitest";
import { createDefaultScene, DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "@haptic/core";
import { exportGame } from "@haptic/exporter";
import * as rendering from "@haptic/render";
import { describeAssetSources, SOURCE_ASSETS } from "@haptic/runtime/test-support/asset-source-cases";
import { loadGameFromFiles } from "./artifact";
import { startPlayer } from "./boot";

vi.mock("@haptic/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/runtime")>();
  return { ...actual, createSourceScopes: (await import("@haptic/runtime/test-support/asset-source-cases")).watchSourceScopes(actual.createSourceScopes) };
});

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { document.body.replaceChildren(); });

describe("the assets a game in the player loads", () => {
  describeAssetSources("player", async (stage) => {
    const scene = { ...createDefaultScene(), actors: [] };
    const packed = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "world", scripts: [], renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      assets: [{ guid: "world", type: "Scene", sceneGuid: "world", name: "World", requiredDependencies: [], bytes: new TextEncoder().encode(JSON.stringify(scene)) }] });
    if (!packed.ok) throw new Error("Fixture export failed");
    const game = await loadGameFromFiles(packed.value.files);
    for (const [guid, { type, name, deps }] of Object.entries(SOURCE_ASSETS))
      if (guid !== "world") game.manifest.assets.push({ guid, type, name, requiredDependencies: [...deps] } as never);
    game.scenes.set("level", scene);
    // What the renderer is given holds the Textures of a load by id, so every asset has one here to be known by.
    for (const guid of Object.keys(SOURCE_ASSETS)) game.textureBytes.set(guid, new Blob([new Uint8Array([1])]));
    stage.rendered = (sources) => [...(sources as rendering.SceneSourceAssets).assets!.textureBytes!.keys()];
    const load = async (ids: string[], request: { signal: AbortSignal; onProgress?: (progress: { completed: number; total: number }) => void }) => {
      const source = await stage.load(ids, { signal: request.signal, onProgress: (share) => request.onProgress?.({ completed: share, total: 1 }) });
      const scripts = () => { game.scripts.splice(0, game.scripts.length, ...stage.scripts()); };
      scripts();
      return { assetGuids: source.guids, release: () => {
        source.release();
        scripts();
        // The loader says so once an asset left it (`evict`).
        queueMicrotask(() => changed?.());
      } };
    };
    game.acquireAssets = load;
    let changed: (() => void) | undefined;
    stage.failuresForgotten = () => changed?.();
    game.onSourcesChanged = (listener) => { changed = listener; return () => { changed = undefined; }; };
    game.acquireScene = async (guid, request) => ({ ...await load([guid], request), scene });
    game.releaseStartup = () => { stage.log.push("free first"); };
    vi.spyOn(game.assets, "getLoadState").mockImplementation((guid) => guid === "world" ? "ready" : stage.loadState(guid));
    const canvas = document.createElement("canvas");
    document.body.append(canvas);
    vi.spyOn(rendering, "createGameEngine").mockReturnValue(stage.view as unknown as rendering.EngineHandle);
    const setLoader = vi.fn<(loader: rendering.CommandSourceLoader | null) => void>();
    stage.view.setCommandSourceLoader = setLoader;
    const session = startPlayer({ game, canvas });
    return {
      stop: () => { session.stop(); },
      command: (guids, request) => setLoader.mock.calls[0]![0]!(guids, { slotId: 1, consumer: "item", ...request }),
      voice: (guid) => vi.mocked(rendering.createGameEngine).mock.calls.at(-1)![1]!.prepareAudioAsset!(guid, { consumer: "voice", signal: new AbortController().signal }),
      graphicsLost: () => new rendering.RenderingContextLostError("Rendering context was lost during scene loading."),
    };
  });
});
