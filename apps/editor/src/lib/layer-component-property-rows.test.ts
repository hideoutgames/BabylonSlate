import { describe, expect, it, vi } from "vitest";
import type { PropertyRow } from "@haptic/editor-kit";
import type { SerializedComponent } from "@haptic/core";
import type { ComponentPropertyContext } from "./component-property-row-helpers";
import { layerComponentPropertyRows, layerComponentRowContext, parseLayerSourceValue } from "./layer-component-property-rows";

const context = (overrides: Partial<ComponentPropertyContext> = {}): ComponentPropertyContext => ({
  sortingLayers: [], collisionLayers: [], physicsWorld: "3d", assetLabel: () => undefined, onPickAsset: () => {},
  sceneLayerClasses: [{ id: "Badge", name: "Badge" }],
  sceneLayerAssets: [{ guid: "hud", name: "Hud" }],
  ...overrides,
});
const component = (properties: Record<string, unknown>): SerializedComponent => ({ id: "layer", classId: "LayerComponent", properties });
const labels = (rows: PropertyRow[]) => rows.map((row) => row.label);
const row = (rows: PropertyRow[], label: string) => rows.find((entry) => entry.label === label)!;

describe("layerComponentPropertyRows", () => {
  it("shows World rows in World space and Z-Order in Screen space", () => {
    expect(labels(layerComponentPropertyRows("a", component({}), () => {}, context()))).toEqual([
      "Source", "Space", "Draw Size", "Pivot", "Pixels Per Unit", "Blend Mode", "Two Sided", "Background Color",
      "Background Opacity", "Receive Input", "Max Draw Distance", "Update Rate", "Manual Redraw",
    ]);
    expect(labels(layerComponentPropertyRows("a", component({ space: "screen" }), () => {}, context()))).toEqual([
      "Source", "Space", "Draw Size", "Pivot", "Background Color", "Background Opacity", "Receive Input", "Max Draw Distance", "Z-Order",
    ]);
  });

  it("lists Classes and Scene Layers in one Source and writes one reference, clearing the other", () => {
    const update = vi.fn();
    const rows = layerComponentPropertyRows("a", component({ layerAssetGuid: "hud" }), update, context({
      layerSourceDrawSize: (source) => source.kind === "class" ? [300, 120] : null,
    }));
    const source = row(rows, "Source");
    if (source.kind !== "enum") throw new Error("Source is a list");
    expect(source.value).toBe("asset:hud");
    expect(source.options.map((option) => option.label)).toEqual(["None", "Badge (Scene Layer Actor)", "Hud (Scene Layer)"]);
    source.onChange("class:Badge");
    expect(update).toHaveBeenLastCalledWith("layerActorClassId", "Badge", { layerAssetGuid: "", drawSize: [300, 120] });
    source.onChange("asset:hud");
    expect(update).toHaveBeenLastCalledWith("layerActorClassId", "", { layerAssetGuid: "hud" });
    source.onChange("");
    expect(update).toHaveBeenLastCalledWith("layerActorClassId", "", { layerAssetGuid: "" });
  });

  it("flags a Class that is not a Scene Layer Actor and a missing Scene Layer", () => {
    expect(row(layerComponentPropertyRows("a", component({ layerActorClassId: "Door" }), () => {}, context()), "Source").error)
      .toBe("Door is not a Scene Layer Actor Class, so nothing shows.");
    expect(row(layerComponentPropertyRows("a", component({ layerAssetGuid: "gone" }), () => {}, context()), "Source").error)
      .toBe("This Scene Layer no longer exists, so nothing shows.");
    expect(row(layerComponentPropertyRows("a", component({ layerActorClassId: "Badge" }), () => {}, context()), "Source").error).toBeUndefined();
  });

  it("parses Source values", () => {
    expect(parseLayerSourceValue("class:Badge")).toEqual({ kind: "class", classId: "Badge" });
    expect(parseLayerSourceValue("asset:hud")).toEqual({ kind: "asset", assetGuid: "hud" });
    expect(parseLayerSourceValue("class:")).toBeNull();
  });
});

describe("layerComponentRowContext", () => {
  it("lists Scene Layer assets and offers a Custom frame or canvas as Draw Size", () => {
    const rows = layerComponentRowContext(
      [{ header: { guid: "z", name: "Zeta", type: "SceneLayer" } }, { header: { guid: "a", name: "Alpha", type: "SceneLayer" } }, { header: { guid: "t", name: "T", type: "Texture" } }],
      { Badge: { overlayDesign: { sizeMode: "custom", customSizePx: { width: 320, height: 96 } } }, Full: { overlayDesign: { sizeMode: "fullscreen" } } },
      { z: { settings: { canvas: { sizeMode: "custom", customSizePx: { width: 640, height: 360 } } } } },
    );
    expect(rows.sceneLayerAssets).toEqual([{ guid: "a", name: "Alpha" }, { guid: "z", name: "Zeta" }]);
    expect(rows.layerSourceDrawSize!({ kind: "class", classId: "Badge" })).toEqual([320, 96]);
    expect(rows.layerSourceDrawSize!({ kind: "class", classId: "Full" })).toBeNull();
    expect(rows.layerSourceDrawSize!({ kind: "asset", assetGuid: "z" })).toEqual([640, 360]);
    expect(rows.layerSourceDrawSize!({ kind: "asset", assetGuid: "a" })).toBeNull();
  });
});
