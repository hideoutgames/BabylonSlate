import { describe, expect, it } from "vitest";
import { viewportToolbarCollapseLevel, viewportToolbarRowWidth, type ViewportToolbarControls } from "./viewport-toolbar-layout";

const SCENE_3D: ViewportToolbarControls = {
  rail: true, brush: null, gizmoSpace: true, dragSelect: true, drop: true,
  extraPx: 0, modeSwitch: true, gameCamera: true, shadingLabel: true,
};
const SCENE_LAYER: ViewportToolbarControls = {
  ...SCENE_3D, rail: false, gizmoSpace: false, modeSwitch: false, gameCamera: false, shadingLabel: false,
};
const LANDSCAPE: ViewportToolbarControls = {
  rail: true, brush: "landscape", gizmoSpace: false, dragSelect: false, drop: false,
  extraPx: 0, modeSwitch: false, gameCamera: false, shadingLabel: true,
};
const FOLIAGE: ViewportToolbarControls = { ...LANDSCAPE, brush: "foliage" };

describe("viewportToolbarCollapseLevel", () => {
  // Widths below are the rendered islands of each viewport, measured in the editor.
  it.each([
    ["a wide Scene", SCENE_3D, 1280, 0],
    ["a Scene just wide enough for labels", SCENE_3D, 619, 0],
    ["a Scene one pixel short of its labels", SCENE_3D, 618, 1],
    ["a Scene with room for every control unlabelled", SCENE_3D, 479, 1],
    ["a Scene one pixel short of that", SCENE_3D, 478, 2],
    ["a 360px Scene", SCENE_3D, 360, 2],
    ["a 360px Scene Layer", SCENE_LAYER, 360, 0],
    ["a 360px Landscape", LANDSCAPE, 360, 2],
    ["a wide Landscape", LANDSCAPE, 900, 0],
    ["a 520px Foliage", FOLIAGE, 520, 1],
  ] as const)("%s collapses to %#", (_name, controls, width, level) => {
    expect(viewportToolbarCollapseLevel(width, controls)).toBe(level);
  });

  it("shows everything before the panel is measured", () => {
    expect(viewportToolbarCollapseLevel(0, SCENE_3D)).toBe(0);
    expect(viewportToolbarCollapseLevel(Number.NaN, SCENE_3D)).toBe(0);
  });

  it("collapses sooner for a wider host control, such as the Custom Frame fields", () => {
    const prefab = { ...SCENE_3D, dragSelect: false };
    expect(viewportToolbarCollapseLevel(700, prefab)).toBe(0);
    expect(viewportToolbarCollapseLevel(700, { ...prefab, extraPx: 200 })).toBe(1);
  });

  it("never needs more room as it collapses, so a narrower panel never shows more", () => {
    for (const controls of [SCENE_3D, SCENE_LAYER, LANDSCAPE, FOLIAGE]) {
      expect(viewportToolbarRowWidth(1, controls)).toBeLessThanOrEqual(viewportToolbarRowWidth(0, controls));
      expect(viewportToolbarRowWidth(2, controls)).toBeLessThanOrEqual(viewportToolbarRowWidth(1, controls));
      let previous = 0;
      for (let width = 1400; width >= 200; width -= 10) {
        const level = viewportToolbarCollapseLevel(width, controls);
        expect(level).toBeGreaterThanOrEqual(previous);
        previous = level;
      }
    }
  });
});
