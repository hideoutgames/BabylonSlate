import { describe, expect, it } from "vitest";
import { createDefaultScene, type SerializedScene } from "@haptic/core";
import { sceneLayerAnchorTicks, sceneLayerPreviewCanvas, sceneLayerPreviewScreenPx } from "./scene-layer-preview-size";

const context = { resolution: { width: 1920, height: 1080 }, pixelsPerUnit: 100 };
const layer = (layerCanvas: NonNullable<SerializedScene["settings"]["layerCanvas"]>): SerializedScene => {
  const scene = createDefaultScene("2d");
  return { ...scene, settings: { ...scene.settings, layerCanvas } };
};
const custom = layer({ sizeMode: "custom", customSizePx: { width: 800, height: 600 }, rootAnchor: "center", scaling: "fitToScreen" });
const custom800 = { width: 800, height: 600 };

describe("Preview Size", () => {
  it("widens or heightens the canvas's own pixels to an aspect preset, and takes Custom as given", () => {
    expect(sceneLayerPreviewScreenPx({ preset: "canvas", custom: custom800 }, custom800)).toBeNull();
    expect(sceneLayerPreviewScreenPx({ preset: "16:9", custom: custom800 }, custom800)).toEqual({ width: 1067, height: 600 });
    expect(sceneLayerPreviewScreenPx({ preset: "9:16", custom: custom800 }, custom800)).toEqual({ width: 800, height: 1422 });
    expect(sceneLayerPreviewScreenPx({ preset: "custom", custom: { width: 300, height: 900 } }, custom800)).toEqual({ width: 300, height: 900 });
  });

  it("lays the layer out for the view Play shows on that screen, and a Desired canvas only on itself", () => {
    expect(sceneLayerPreviewCanvas(custom, context, { preset: "canvas", custom: custom800 })).toBeNull();
    const wide = sceneLayerPreviewCanvas(custom, context, { preset: "16:9", custom: custom800 })!;
    expect(wide.design).toEqual({ width: 8, height: 6, center: [0, 0] });
    expect(wide.view.width).toBeCloseTo(10.67);
    expect(wide.view.height).toBe(6);
    expect(sceneLayerPreviewCanvas(layer({ ...custom.settings.layerCanvas!, sizeMode: "desired" }), context, { preset: "16:9", custom: custom800 })).toBeNull();
  });

  it("marks one cross for a point anchor and one per corner of a stretch", () => {
    const rect = { width: 8, height: 6, center: [0, 0] as const };
    const actor = (canvasSlot?: Record<string, number>) => ({ ...custom.actors[0], id: "a", canvasSlot }) as unknown as Parameters<typeof sceneLayerAnchorTicks>[0][number];
    const point = sceneLayerAnchorTicks([actor({ anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 })], "center", rect, 0.2);
    expect(point).toEqual([[3.9, -3, 4.1, -3], [4, -3.1, 4, -2.9]]);
    expect(sceneLayerAnchorTicks([actor({ anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 })], "center", rect, 0.2)).toHaveLength(4);
    expect(sceneLayerAnchorTicks([actor({ anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 1 })], "center", rect, 0.2)).toHaveLength(8);
    // Without anchors: the Root Anchor point.
    expect(sceneLayerAnchorTicks([actor()], "topLeft", rect, 0.2)[0]).toEqual([-4.1, 3, -3.9, 3]);
  });
});
