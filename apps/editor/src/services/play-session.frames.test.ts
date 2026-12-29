import { describe, vi } from "vitest";
import { createDefaultScene } from "@haptic/core";
import { createEngine, RenderingContextLostError } from "@haptic/render";
import { createRuntimeFromLoad } from "@haptic/runtime";
import { describeGameFrames } from "@haptic/runtime/test-support/game-frame-cases";
import { startPlaySession } from "./play-session";

vi.mock("@haptic/render", async (importOriginal) => ({ ...(await importOriginal<typeof import("@haptic/render")>()), createEngine: vi.fn() }));
vi.mock("@haptic/runtime", async (importOriginal) => ({ ...(await importOriginal<typeof import("@haptic/runtime")>()), createRuntimeFromLoad: vi.fn() }));

describe("the frames of Play in the editor", () => {
  describeGameFrames("play", async (stage) => {
    vi.mocked(createEngine).mockReturnValue(stage.view as unknown as ReturnType<typeof createEngine>);
    vi.mocked(createRuntimeFromLoad).mockImplementation((_load, onCommand) => { stage.emit = onCommand; return stage.runtime; });
    const session = startPlaySession({
      canvas: document.createElement("canvas"),
      sharedEngine: { getLoadedTexturesCache: () => [] } as unknown as Parameters<typeof startPlaySession>[0]["sharedEngine"],
      sceneAssetGuid: "world",
      scene: { ...createDefaultScene(), actors: [] },
      scripts: [],
      onStats: () => stage.log.push("stats"),
      onLog: (message, severity) => stage.log.push(`${severity} ${message}`),
      onSceneLoadFailed: () => stage.log.push("failed"),
    });
    return {
      tick: () => session.lastTickIndex(),
      stop: () => { session.stop(); },
      pause: (paused) => session.setPauseReason("user", paused),
      // The Play overlay hears of a hidden page and pauses the session for it.
      hide: (hidden) => { void session.setPauseReason("lifecycle", hidden); },
      graphicsLost: () => new RenderingContextLostError("Rendering context was lost during scene loading."),
    };
  });
});
