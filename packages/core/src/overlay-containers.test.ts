import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedComponent } from "./scene";
import { resolveOverlayLayout } from "./overlay-layout";
import { virtualizedOverlayWindow } from "./overlay-containers";

const component = (id: string, classId: string, properties: Record<string, unknown> = {}, parentId: string | null = null): SerializedComponent => ({ id, classId, properties, parentId, transform: identitySerializedTransform() });
describe("SceneLayer containers", () => {
  it("keeps virtualized grid item positions stable when only a middle window exists", () => {
    const root = createActor("root", "Root", { components: [component("grid", "2DVirtualizedGridComponent", {
      width: 600, height: 200, itemClassId: "Tile", itemCount: 10_000, itemWidth: 200, itemHeight: 100, scrollY: 50_000, overscan: 1,
    })] });
    const tile = createActor("tile", "Tile", { parentId: "root", components: [component("visual", "2DMaterialComponent")] });
    const result = resolveOverlayLayout([root, tile], { virtualItems: { tile: { containerId: "grid", index: 1503 } } });
    expect(result.entries.get("root/grid")).toMatchObject({ virtual: { first: 1497, end: 1509, columns: 3, count: 10_000 }, scroll: { y: 500, maxY: 3332 } });
    // The item is slotted in its cell: centred there at its own 1 × 1 size.
    expect(result.entries.get("tile")).toMatchObject({ rect: { x: -2, y: -0.5, width: 1, height: 1 }, realized: true });
    expect(tile.transform.position).toEqual([0, 0, 0]);
  });

  it("virtualizes authored list children and all of their descendants at viewport boundaries", () => {
    const root = createActor("root", "Root", { components: [component("list", "2DVirtualizedListComponent", { width: 400, height: 200, scrollY: 200, overscan: 0 })] });
    const items = Array.from({ length: 6 }, (_, index) => createActor(`item${index}`, "Item", { parentId: "root", components: [component("visual", "2DMaterialComponent")] }));
    const result = resolveOverlayLayout([root, ...items]);
    expect(items.filter(item => result.entries.get(item.id)?.realized).map(item => item.id)).toEqual(["item2", "item3"]);
    expect(result.entries.get("item1/visual")).toMatchObject({ realized: false, interactive: false });
    expect(result.entries.get("item2/visual")).toMatchObject({ realized: true, interactive: true });
  });

  it("keeps horizontal windows and hostile dimensions finite and bounds their resource demand", () => {
    expect(virtualizedOverlayWindow("2DVirtualizedListComponent", { itemClassId: "Item", itemCount: 20, itemWidth: 200, scrollAxis: "horizontal", scrollX: 10_000, overscan: 0 }, 4, 2))
      .toMatchObject({ first: 18, end: 20, scrollX: 36, scrollY: 0 });
    // Scroll X is stored in pixels: at 50 Pixels Per Unit, 100 px is 2 layer units, the third 4-unit item (200 px) on.
    expect(virtualizedOverlayWindow("2DVirtualizedListComponent", { itemClassId: "Item", itemCount: 20, itemWidth: 200, scrollAxis: "horizontal", scrollX: 100, overscan: 0 }, 4, 2, 0, 50))
      .toMatchObject({ visibleFirst: 0, visibleEnd: 2, scrollX: 2 });
    const range = virtualizedOverlayWindow("2DVirtualizedGridComponent", { itemClassId: "Item", itemCount: 1e308, columns: 1e308, overscan: 1e308, itemHeight: 0.00000001 }, 1e6, 1e6);
    expect(range.end - range.first).toBeLessThanOrEqual(2048);
    expect(Number.isFinite(range.contentHeight)).toBe(true);
    expect(virtualizedOverlayWindow("2DVirtualizedListComponent", { itemClassId: "Item", itemCount: 100 }, 0, 0)).toMatchObject({ first: 0, end: 0 });
  });

  it("combines device and authored safe insets in scaled containers and respects disabled sides", () => {
    const root = createActor("root", "Root", { components: [component("safe", "2DSafeAreaComponent", { width: 1000, height: 800, insetLeft: 100, safeRight: false }), component("child", "2DMaterialComponent", { layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill" } }, "safe")] });
    root.transform.scale = [2, 2, 1];
    const result = resolveOverlayLayout([root], { safeAreaInsets: { left: 2, right: 9, top: 2, bottom: 0 } });
    // Insets are layer units, as padding is: 1 authored + 2 device on the left, 2 on top, none on the disabled right.
    expect(result.entries.get("root/child")!.rect).toEqual({ x: 1.5, y: -1, width: 17, height: 14 });
    expect(root.components[1]!.transform).toEqual(identitySerializedTransform());

    // A content-sized safe area measures the same scaled inset it arranges with.
    const fitted = createActor("fitted", "Fitted", { components: [
      component("safe", "2DSafeAreaComponent", { widthMode: "content", heightMode: "content" }),
      { ...component("child", "2DMaterialComponent", {}, "safe"), transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 3, 1] } },
    ] });
    fitted.transform.scale = [2, 2, 1];
    const fittedResult = resolveOverlayLayout([fitted], { safeAreaInsets: { left: 2, top: 2 } });
    // The slotted child keeps its own 4 × 3 rather than the actor's scale; the safe area fits it plus the insets.
    expect(fittedResult.entries.get("fitted/safe")!.rect).toEqual({ x: 0, y: 0, width: 6, height: 5 });
    expect(fittedResult.entries.get("fitted/child")!.rect).toEqual({ x: 1, y: -1, width: 4, height: 3 });
  });

  it("clips a MaskPanel's contents and intersects an actor Mask across siblings and descendants", () => {
    const mask = component("mask", "2DMaskComponent", { width: 200, height: 400 });
    mask.transform!.position = [0.5, 0, 0];
    const root = createActor("root", "Root", { components: [
      component("panel", "2DMaskPanelComponent", { width: 400, height: 400, paddingLeft: 100 }),
      { ...component("content", "2DMaterialComponent", {}, "panel"), transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [8, 8, 1] } },
      component("sibling", "2DMaterialComponent"), mask,
    ] });
    const child = createActor("child", "Child", { parentId: "root", components: [component("visual", "2DMaterialComponent")] });
    const result = resolveOverlayLayout([root, child]);
    expect(result.entries.get("root/panel")!.clip).toEqual({ x: 0.5, y: 0, width: 2, height: 4 });
    expect(result.entries.get("root/content")!.clip).toEqual({ x: 0.5, y: 0, width: 2, height: 4 });
    expect(result.entries.get("root/sibling")!.clip).toEqual({ x: 0.5, y: 0, width: 2, height: 4 });
    expect(result.entries.get("child/visual")!.clip).toEqual({ x: 0.5, y: 0, width: 2, height: 4 });
    root.components = root.components.filter(c => c.id !== "mask");
    const panelOnly = resolveOverlayLayout([root]);
    expect(panelOnly.entries.get("root/panel")!.clip).toBeNull();
    expect(panelOnly.entries.get("root/content")!.clip).toEqual({ x: 0.5, y: 0, width: 3, height: 4 });
  });

  it("lets a mask-only helper actor clip its parent actor without occupying a layout slot", () => {
    const root = createActor("root", "Root", { components: [component("visual", "2DMaterialComponent")] });
    const helper = createActor("mask", "Mask", { parentId: "root", components: [component("mask", "2DMaskComponent", { width: 50, height: 50 })] });
    helper.transform.position[0] = 0.25;
    const result = resolveOverlayLayout([root, helper]);
    expect(result.entries.get("root/visual")!.rect).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(result.entries.get("root/visual")!.clip).toEqual({ x: 0.25, y: 0, width: 0.5, height: 0.5 });
  });
});
