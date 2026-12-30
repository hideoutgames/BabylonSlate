import { describe, expect, it, vi } from "vitest";
import { createDefaultSceneLayer, createEmptyScene, sceneLayerToEditorScene, type SerializedScene } from "@haptic/core";
import { sceneDetailsSettingsRows } from "./scene-details-settings-rows";

function layerRows(scene: SerializedScene, mutate: (next: SerializedScene) => void) {
  return sceneDetailsSettingsRows({
    scene, projectDocument: null, classEntries: [], pickerAssets: [],
    changeScene: (update) => mutate(update(scene)),
    setEnvTexturePickOpen: () => {}, setCameraPickerOpen: () => {},
  }).overlaySettingsRows;
}

describe("Scene Layer settings rows", () => {
  it("shows Tick on Pause off by default and writes the layer setting", () => {
    const mutate = vi.fn();
    const scene = sceneLayerToEditorScene(createDefaultSceneLayer());
    const row = layerRows(scene, mutate).find((entry) => entry.id === "scene-layer-tick-on-pause");
    expect(row).toMatchObject({ kind: "boolean", label: "Tick on Pause", value: false, defaultValue: false });
    (row as { onChange: (value: boolean) => void }).onChange(true);
    expect((mutate.mock.calls[0]![0] as SerializedScene).settings.layerTickOnPause).toBe(true);
  });
});

describe("Scene settings rows", () => {
  it.each(["3d", "2d"] as const)("offers Reset on no row of a new %s Scene", (viewportMode) => {
    const { settingsRows } = sceneDetailsSettingsRows({
      scene: createEmptyScene(viewportMode), projectDocument: null, classEntries: [], pickerAssets: [],
      changeScene: () => {}, setEnvTexturePickOpen: () => {}, setCameraPickerOpen: () => {},
    });
    const changed = settingsRows.filter((row) =>
      "defaultValue" in row && row.defaultValue !== undefined && "value" in row
      && JSON.stringify(row.value) !== JSON.stringify(row.defaultValue));
    expect(changed.map((row) => row.id)).toEqual([]);
  });

  it.each([["scene-camera-bounds-width", "width"], ["scene-camera-bounds-height", "height"]] as const)("keeps %s above 0", (id, side) => {
    const scene = createEmptyScene("2d");
    let written = scene;
    const { settingsRows } = sceneDetailsSettingsRows({
      scene, projectDocument: null, classEntries: [], pickerAssets: [],
      changeScene: (update) => { written = update(scene); }, setEnvTexturePickOpen: () => {}, setCameraPickerOpen: () => {},
    });
    const row = settingsRows.find((entry) => entry.id === id) as { min?: number; onChange: (value: number) => void };
    expect(row.min).toBeGreaterThan(0);
    for (const value of [0, -5]) {
      row.onChange(value);
      expect(written.settings.cameraBounds2D[side]).toBeGreaterThan(0);
    }
    row.onChange(320);
    expect(written.settings.cameraBounds2D[side]).toBe(320);
  });
});
