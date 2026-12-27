import { expect, it, vi } from "vitest";
import type { IndexedAsset } from "@haptic/assets";
import type { SerializedScene } from "@haptic/core";
import { collectAreaEmissions } from "./collect-area-emissions";

it("reports an Emission Texture that is missing, not one the viewport is about to prepare", async () => {
  const scene = {
    actors: ["found", "gone"].map((guid) => ({
      id: guid, components: [{ id: "light", classId: "AreaRectLightComponent", properties: { textureGuid: guid } }],
    })),
  } as unknown as SerializedScene;
  const asset = { path: "assets/found.hasset", header: { guid: "found", name: "found", type: "Texture", payload: {}, chunks: [] } } as unknown as IndexedAsset;
  const onDiagnostic = vi.fn();
  const result = await collectAreaEmissions({ assets: [asset], scenes: [scene], readChunk: async () => null, onDiagnostic });
  expect(result.size).toBe(0);
  expect(onDiagnostic.mock.calls).toEqual([["Emission Texture gone is missing, so its rectangular light stays off."]]);
});
