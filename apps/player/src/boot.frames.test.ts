import { afterEach, beforeEach, describe, vi } from "vitest";
import { createDefaultScene, DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { exportGame } from "@haptic/exporter";
import * as rendering from "@haptic/render";
import * as runtimes from "@haptic/runtime";
import { describeGameFrames, FrameTestWorker, type FrameHostPage, type FrameStage } from "@haptic/runtime/test-support/game-frame-cases";
import { loadGameFromFiles, type LoadedGame } from "./artifact";
import { startPlayer } from "./boot";

async function packedGame(): Promise<LoadedGame> {
  const packed = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "world", scripts: [], renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
    assets: [{ guid: "world", type: "Scene", sceneGuid: "world", name: "World", assetPath: "assets/World.scene.hasset", requiredDependencies: [],
      bytes: new TextEncoder().encode(JSON.stringify({ ...createDefaultScene(), actors: [] })) }] });
  if (!packed.ok) throw new Error("Fixture export failed");
  return loadGameFromFiles(packed.value.files);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() {} });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() {} });
});
afterEach(() => { document.body.replaceChildren(); });

describe.each(["exported", "preview"] as const)("the frames of a game in the player (%s)", (kind) => {
  describeGameFrames(kind, async (stage: FrameStage): Promise<FrameHostPage> => {
    const game = await packedGame();
    if (kind === "preview") game.manifest.bundleDebugger = true;
    const root = document.createElement("div");
    const canvas = document.createElement("canvas");
    root.append(canvas);
    document.body.append(root);
    vi.spyOn(rendering, "createGameEngine").mockReturnValue(stage.view as unknown as rendering.EngineHandle);
    vi.spyOn(runtimes, "createRuntimeFromLoad").mockImplementation((_load, onCommand) => { stage.emit = onCommand; return stage.runtime; });
    const session = startPlayer({ game, canvas, previewDiagnostics: kind === "preview",
      onStats: () => stage.log.push("stats"),
      onConsoleEvent: (event) => { if (event.type === "log") stage.log.push(`${event.severity} ${event.message}`); },
      onDiagnostic: () => stage.log.push("failed"),
    });
    return {
      tick: () => session.ticks(),
      stop: () => { session.stop(); },
      pause: (paused) => { FrameTestWorker.current.setPausedByConsole(paused); FrameTestWorker.current.command({ type: "sessionPaused", paused } as CommandMessage); },
      hide: (hidden) => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: !hidden } })); },
      graphicsLost: () => new rendering.RenderingContextLostError("Rendering context was lost during scene loading."),
    };
  });
});
