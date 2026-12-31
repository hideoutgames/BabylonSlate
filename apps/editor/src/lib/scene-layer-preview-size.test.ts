import { describe, expect, it } from "vitest";
import { createDefaultScene, type SerializedScene } from "@haptic/core";
import { sceneLayerAnchorPoints, sceneLayerPreviewCanvas } from "./scene-layer-preview-size";
import type { SceneLayerPreviewSize } from "./editor-session-state";

const layer = (layerCanvas: NonNullable<SerializedScene["settings"]["layerCanvas"]>): SerializedScene => {
  const scene = createDefaultScene("2d");
  return { ...scene, settings: { ...scene.settings, layerCanvas } };
};

type Canvas = NonNullable<SerializedScene["settings"]["layerCanvas"]>;
const canvas = (width: number, height: number, scaling: Canvas["scaling"]): Canvas =>
  ({ sizeMode: "custom", customSizePx: { width, height }, rootAnchor: "center", scaling });
const fullscreen: Canvas = { ...canvas(1, 1, "fitToScreen"), sizeMode: "fullscreen" };
const preset = (id: SceneLayerPreviewSize["preset"]): SceneLayerPreviewSize => ({ preset: id, custom: { width: 1, height: 1 } });
const custom = (width: number, height: number): SceneLayerPreviewSize => ({ preset: "custom", custom: { width, height } });
const phone = custom(844, 390);
/** A 320 × 180 game enlarged by whole multiples: 4 times on a 1366 × 768 screen. */
const pixelArt = { customResolution: true, width: 320, height: 180, blackBars: false, upscaling: "pixelated" } as const;

describe("Preview Size", () => {
  // Every expected view is what Play frames there: the design size widened to the screen, or the drawn pixel-art frame.
  it.each([
    ["a phone's pixels, as design pixels", fullscreen, undefined, phone, [2337.23, 1080]],
    ["a larger screen of the design's shape", fullscreen, undefined, custom(2560, 1440), [1920, 1080]],
    ["an aspect preset", fullscreen, undefined, preset("4:3"), [1920, 1440]],
    ["Fit to Screen, which keeps the canvas whole", canvas(800, 600, "fitToScreen"), undefined, preset("16:9"), [1066.67, 600]],
    ["Fit to Screen on a tall screen", canvas(800, 600, "fitToScreen"), undefined, preset("9:16"), [800, 1422.22]],
    ["True Pixel Size, which shows the canvas at its size on the real screen", canvas(400, 300, "truePixelSize"), undefined, preset("16:9"), [1920, 1080]],
    ["Black Bars, which keep the design's shape", fullscreen, { ...pixelArt, blackBars: true }, phone, [320, 180]],
    ["Pixelated upscaling, which extends past the design size", fullscreen, pixelArt, custom(1366, 768), [342, 192]],
  ] as const)("shows the view Play shows on that screen: %s", (_case, layerCanvas, render, size, [width, height]) => {
    const { view } = sceneLayerPreviewCanvas(layer(layerCanvas), render, size)!;
    expect(view.width).toBeCloseTo(width, 1);
    expect(view.height).toBeCloseTo(height, 1);
  });

  it("lays out on the canvas itself for Canvas, and always for a Desired canvas", () => {
    expect(sceneLayerPreviewCanvas(layer(fullscreen), undefined, preset("canvas"))).toBeNull();
    expect(sceneLayerPreviewCanvas(layer({ ...fullscreen, sizeMode: "desired" }), undefined, preset("16:9"))).toBeNull();
    expect(sceneLayerPreviewCanvas(layer(canvas(800, 600, "fitToScreen")), undefined, preset("16:9"))!.design).toEqual({ width: 800, height: 600, center: [0, 0] });
  });

  it("marks one point for a point anchor and one per corner of a stretch", () => {
    const rect = { width: 800, height: 600, center: [0, 0] as const };
    const actor = (canvasSlot?: Record<string, number>) => ({ id: "a", canvasSlot }) as unknown as Parameters<typeof sceneLayerAnchorPoints>[0][number];
    expect(sceneLayerAnchorPoints([actor({ anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 })], "center", rect)).toEqual([[400, -300]]);
    expect(sceneLayerAnchorPoints([actor({ anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 })], "center", rect)).toEqual([[-400, 300], [400, 300]]);
    expect(sceneLayerAnchorPoints([actor({ anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 1 })], "center", rect)).toHaveLength(4);
    // Without anchors: the Root Anchor point.
    expect(sceneLayerAnchorPoints([actor()], "topLeft", rect)).toEqual([[-400, 300]]);
  });
});
