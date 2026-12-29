import { afterEach, beforeEach, describe, vi } from "vitest";
import { createDefaultScene, DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "@haptic/core";
import { exportGame } from "@haptic/exporter";
import * as rendering from "@haptic/render";
import { describeAssetSources, SOURCE_ASSETS } from "@haptic/runtime/test-support/asset-source-cases";
import { loadGameFromFiles } from "./artifact";
import { startPlayer } from "./boot";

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
    const load = async (ids: string[], request: { signal: AbortSignal; onProgress?: (progress: { completed: number; total: number }) => void }) => {
      const source = await stage.load(ids, { signal: request.signal, onProgress: (share) => request.onProgress?.({ completed: share, total: 1 }) });
      const scripts = () => { game.scripts.splice(0, game.scripts.length, ...stage.scripts()); };
      scripts();
      return { assetGuids: source.guids, release: () => { source.release(); scripts(); } };
    };
    game.acquireAssets = load;
    game.acquireScene = async (guid, request) => ({ ...await load([guid], request), scene });
    game.releaseStartup = () => { stage.log.push("free first"); };
    vi.spyOn(game.assets, "getLoadState").mockImplementation((guid) => guid === "world" || stage.live().includes(guid) ? "ready" : "unloaded");
    const canvas = document.createElement("canvas");
    document.body.append(canvas);
    vi.spyOn(rendering, "createGameEngine").mockReturnValue(stage.view as unknown as rendering.EngineHandle);
    const setLoader = vi.fn<(loader: rendering.CommandSourceLoader | null) => void>();
    stage.view.setCommandSourceLoader = setLoader;
    const session = startPlayer({ game, canvas });
    const signal = new AbortController().signal;
    return {
      stop: () => { session.stop(); },
      command: (guids, fontModes) => setLoader.mock.calls[0]![0]!(guids, { slotId: 1, consumer: "item", signal, ...(fontModes ? { fontModes } : {}) }),
      voice: (guid) => vi.mocked(rendering.createGameEngine).mock.calls.at(-1)![1]!.prepareAudioAsset!(guid, { consumer: "voice", signal }),
      graphicsLost: () => new rendering.RenderingContextLostError("Rendering context was lost during scene loading."),
    };
  });
});
