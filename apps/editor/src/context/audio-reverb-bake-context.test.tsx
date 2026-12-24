import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { createActor, createMeshComponent, identitySerializedTransform } from "@haptic/core";
import { AudioReverbBakeProvider } from "./audio-reverb-bake-context";
import { flushAudioReverbForSave } from "../lib/audio-reverb-bake";

const log = vi.hoisted(() => vi.fn());
vi.mock("./play-context", () => ({ usePlayDiagnosticsActions: () => ({ appendLog: log }) }));
vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  withSceneWrite: async (work: (writer: unknown) => Promise<void>) => work({ writeSceneAudioReverbChunk: async () => {} }),
})));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("names a Scene whose reverb did not bake in the Output Log", async () => {
  // A worker script that does not load answers nothing and reports only an error event.
  vi.stubGlobal("Worker", class {
    onerror: ((event: { message: string }) => void) | null = null;
    postMessage() { this.onerror?.({ message: "" }); }
    terminate() {}
  });
  render(<AudioReverbBakeProvider>{null}</AudioReverbBakeProvider>);
  const wall = createActor("wall", "wall", {
    transform: { ...identitySerializedTransform(), scale: [4, 4, 4] },
    components: [createMeshComponent("wall-mesh", "box")],
  });
  await flushAudioReverbForSave([{ path: "assets/Halls/Main.scene.hasset", scene: { actors: [wall] } }]);
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0]![0]).toContain("The reverb of \"Main\" could not be baked");
});
