import { describe, vi } from "vitest";
import { createDefaultScene } from "@haptic/core";
import type { ControlMessage } from "@haptic/bridge";
import { createEngine, RenderingContextLostError, type CommandSourceLoader } from "@haptic/render";
import { describeAssetSources, SOURCE_ASSETS, sourceClosure } from "@haptic/runtime/test-support/asset-source-cases";
import { describePlayAssetsForMessage, PlayAssetPreparationError } from "./play-asset-problems";
import { startPlaySession } from "./play-session";
import type { PlayAssetSourceLoader } from "./play-session-types";

vi.mock("@haptic/render", async (importOriginal) => ({ ...(await importOriginal<typeof import("@haptic/render")>()), createEngine: vi.fn() }));

vi.mock("@haptic/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/runtime")>();
  return { ...actual, createSourceScopes: (await import("@haptic/runtime/test-support/asset-source-cases")).watchSourceScopes(actual.createSourceScopes) };
});

const registry = { getByGuid: (guid: string) => SOURCE_ASSETS[guid] && { path: `assets/${guid}.hasset`, header: { guid, ...SOURCE_ASSETS[guid] } } } as unknown as Parameters<typeof describePlayAssetsForMessage>[0];

describe("the assets a game in Play loads", () => {
  describeAssetSources("play", async (stage) => {
    const scene = { ...createDefaultScene(), actors: [] };
    vi.mocked(createEngine).mockReturnValue(stage.view as unknown as ReturnType<typeof createEngine>);
    const setLoader = vi.fn<(loader: CommandSourceLoader | null) => void>();
    stage.view.setCommandSourceLoader = setLoader;
    const dependencies = new Map(Object.entries(SOURCE_ASSETS).map(([guid, { deps }]) => [guid, deps]));
    const controls = (): ControlMessage[] => [{ type: "loadSceneContent", assetGuids: stage.live() } as unknown as ControlMessage,
      { type: "loadScripts", replace: true, scripts: stage.scripts() }];
    stage.rendered = (sources) => (sources as { rendered: string[] }).rendered;
    const load: PlayAssetSourceLoader = async (guids, request) => {
      // As Play's own loader words a failure (`acquirePlayAssetSources`).
      request.onRequired?.(sourceClosure(guids));
      const { guids: required, release } = await stage.load(guids, request).catch((error: Error) => {
        throw new PlayAssetPreparationError(`Asset preparation for ${request.consumer} failed: ${error.message}`, { assets: describePlayAssetsForMessage(registry, guids), reason: error.message, cause: error });
      });
      return { sources: { rendered: [...required] } as never, required, coverage: { dependencies, typeOf: (guid) => SOURCE_ASSETS[guid]?.type, describe: (ids) => describePlayAssetsForMessage(registry, ids), current: () => true }, release, getControls: controls, controlsAfterRelease: controls };
    };
    const session = startPlaySession({
      canvas: document.createElement("canvas"),
      sharedEngine: { getLoadedTexturesCache: () => [] } as unknown as Parameters<typeof startPlaySession>[0]["sharedEngine"],
      sceneAssetGuid: "world", scene, scripts: [],
      acquireAssetSources: load,
      acquireSceneSources: async (guid, request) => ({ ...await load([guid], request), scene, audioReverb: null }),
      getAssetLoadState: (guid) => stage.loadState(guid),
      onAssetFailuresForgotten: (listener) => { stage.failuresForgotten = listener; return () => { stage.failuresForgotten = () => {}; }; },
      initialSourcesCurrent: () => !stage.savedSinceStart,
      releaseInitialSources: () => { stage.log.push("free first"); },
    });
    return {
      stop: () => { session.stop(); },
      command: (guids, request) => setLoader.mock.calls[0]![0]!(guids, { slotId: 1, consumer: "item", ...request }),
      voice: async (guid) => {
        const engine = vi.mocked(createEngine).mock.calls.at(-1)![1]!;
        const release = await engine.prepareAudioAsset!(guid, { consumer: "voice", signal: new AbortController().signal });
        // The renderer says so once it decoded the sound.
        engine.onAudioAssetReady!(guid);
        return release;
      },
      graphicsLost: () => new RenderingContextLostError("Rendering context was lost during scene loading."),
    };
  });
});
