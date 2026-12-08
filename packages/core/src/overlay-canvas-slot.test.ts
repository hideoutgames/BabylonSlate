import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "./scene";
import { resolveOverlayLayout } from "./overlay-layout";
import {
  normalizeOverlayCanvasSlot, OVERLAY_CANVAS_ANCHOR_PRESETS, overlayCanvasAnchorPreset, overlayCanvasOffsets, overlayCanvasPlace, overlayCanvasPoseFromOffsets,
  overlayCanvasUnplace, resolveOverlayCanvasSlot, sceneLayerRootAnchorFractions, type OverlayCanvasSlot, type ResolvedOverlayCanvasSlot,
} from "./overlay-canvas-slot";
import { sceneLayerLayoutCanvas, sceneLayerView, type SceneLayerRect } from "./scene-layer-canvas";

const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
const rounded = (rect: { x: number; y: number; width: number; height: number }) => ({ x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height) });
const component = (id: string, classId: string, properties: Record<string, unknown> = {}): SerializedComponent =>
  ({ id, classId, properties, parentId: null, transform: identitySerializedTransform() });
function actor(id: string, components: SerializedComponent[], options: { parentId?: string; position?: [number, number]; scale?: [number, number]; canvasSlot?: OverlayCanvasSlot } = {}): SerializedActor {
  return {
    ...createActor(id, id, { classId: "SceneLayerActor" }), parentId: options.parentId ?? null, components,
    transform: { position: [...(options.position ?? [0, 0]), 0], rotation: [0, 0, 0, 1], scale: [...(options.scale ?? [1, 1]), 1] },
    ...(options.canvasSlot ? { canvasSlot: options.canvasSlot } : {}),
  };
}
const panel = (id: string, position: [number, number], scale: [number, number], canvasSlot?: OverlayCanvasSlot, parentId?: string) =>
  actor(id, [component("panel", "2DPanelComponent")], { position, scale, canvasSlot, parentId });
const anchors = (min: [number, number], max: [number, number] = min): OverlayCanvasSlot =>
  ({ anchorMinX: min[0], anchorMinY: min[1], anchorMaxX: max[0], anchorMaxY: max[1] });

/** A Custom 400 × 300 px canvas at 100 px per unit, Root Center, Fit To Screen. */
const design: SceneLayerRect = { width: 4, height: 3, center: [0, 0] };
const viewAt = (aspect: number) => sceneLayerView(design, { sizeMode: "custom", rootAnchor: "center", scaling: "fitToScreen" }, { width: aspect * 9, height: 9 });
const wide = viewAt(16 / 9), same = viewAt(4 / 3), tall = viewAt(9 / 16);
const resolve = (source: SerializedActor[], view: SceneLayerRect) => resolveOverlayLayout(source, { pixelsPerUnit: 100, canvas: { design, view } });
const rect = (result: ReturnType<typeof resolveOverlayLayout>, key: string) => rounded(result.entries.get(key)!.rect);
const point = (min: [number, number], max = min): ResolvedOverlayCanvasSlot => ({ anchorMin: min, anchorMax: max, alignment: [0.5, 0.5] });

describe("Canvas slot data", () => {
  it("clamps anchors to 0–1, keeps Max at least Min, needs all four, and drops centred alignment", () => {
    expect(normalizeOverlayCanvasSlot({ anchorMinX: -1, anchorMinY: 0.8, anchorMaxX: 2, anchorMaxY: 0.2, alignmentX: 0.5, alignmentY: 1.5 }))
      .toEqual({ anchorMinX: 0, anchorMinY: 0.8, anchorMaxX: 1, anchorMaxY: 0.8, alignmentY: 1 });
    expect(normalizeOverlayCanvasSlot({ anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1 })).toBeUndefined();
    expect(normalizeOverlayCanvasSlot({ alignmentX: 0.5, alignmentY: 0.5 })).toBeUndefined();
    expect(normalizeOverlayCanvasSlot("topLeft")).toBeUndefined();
  });

  it("anchors an element without anchors at the canvas's Root Anchor, centred unless aligned", () => {
    expect(sceneLayerRootAnchorFractions("topLeft")).toEqual([0, 0]);
    expect(sceneLayerRootAnchorFractions("bottomCenter")).toEqual([0.5, 1]);
    expect(resolveOverlayCanvasSlot(undefined, "centerRight")).toEqual({ anchorMin: [1, 0.5], anchorMax: [1, 0.5], alignment: [0.5, 0.5] });
    expect(resolveOverlayCanvasSlot({ ...anchors([0, 0], [1, 0]), alignmentX: 0 }, "center"))
      .toEqual({ anchorMin: [0, 0], anchorMax: [1, 0], alignment: [0, 0.5] });
  });

  it("names Unreal's sixteen presets and nothing else", () => {
    expect(OVERLAY_CANVAS_ANCHOR_PRESETS).toHaveLength(16);
    expect(overlayCanvasAnchorPreset(point([1, 1]))).toBe("bottomRight");
    expect(overlayCanvasAnchorPreset(point([0, 0], [1, 0]))).toBe("topStretch");
    expect(overlayCanvasAnchorPreset(point([0, 0], [1, 1]))).toBe("fill");
    expect(overlayCanvasAnchorPreset(point([0.25, 0.5]))).toBeUndefined();
  });
});

describe("Canvas slot maths", () => {
  const box = { center: [1.3, -1.05] as const, size: [1, 0.5] as const };

  it("moves a point-anchored element by how far its anchor point moved, at its own size", () => {
    const right = overlayCanvasPlace(box, point([1, 1]), { design, view: wide }, true);
    expect(right.center.map(round)).toEqual([round(1.3 + 2 / 3), -1.05]);
    expect(right.size).toEqual([1, 0.5]);
    const down = overlayCanvasPlace(box, point([1, 1]), { design, view: tall }, true);
    expect(down.center.map(round)).toEqual([1.3, round(-1.05 - (32 / 9 - 1.5))]);
    // A view the same as the canvas moves nothing; the Root Anchor point never moves when the view keeps the Root.
    for (const [slot, view] of [[point([0.3, 0.9]), same], [point([0.5, 0.5]), wide]] as const) {
      expect(overlayCanvasPlace(box, slot, { design, view }, true).center.map(round)).toEqual([1.3, -1.05]);
    }
  });

  it("keeps both edges' distances from a stretch's anchor lines on each axis", () => {
    const bar = { center: [0, 1.1] as const, size: [3.6, 0.4] as const };
    const horizontal = overlayCanvasPlace(bar, point([0, 0], [1, 0]), { design, view: wide }, true);
    expect(horizontal.center.map(round)).toEqual([0, 1.1]);
    expect(horizontal.size.map(round)).toEqual([round(3.6 + 4 / 3), 0.4]);
    const column = { center: [-1.6, 0] as const, size: [0.4, 2.6] as const };
    const vertical = overlayCanvasPlace(column, point([0, 0], [0, 1]), { design, view: tall }, true);
    expect(vertical.center.map(round)).toEqual([-1.6, 0]);
    expect(vertical.size.map(round)).toEqual([0.4, round(2.6 + 64 / 9 - 3)]);
    // A span that shrinks past the element's size leaves it 0 wide, never negative.
    expect(overlayCanvasPlace({ center: [0, 0], size: [0.5, 1] }, point([0.25, 0.5], [0.75, 0.5]), { design, view: { width: 1, height: 3, center: [0, 0] } }, true).size[0]).toBe(0);
  });

  it("treats a stretch as a point at the middle of its anchors for an element that cannot stretch", () => {
    const placed = overlayCanvasPlace({ center: [0, 1.1], size: [3.6, 0.4] }, point([0, 0], [1, 0]), { design, view: tall }, false);
    expect(placed.size).toEqual([3.6, 0.4]);
    expect(placed.center.map(round)).toEqual([0, round(1.1 + 32 / 9 - 1.5)]);
  });

  it("maps a laid-out box back to the design canvas exactly", () => {
    for (const preset of OVERLAY_CANVAS_ANCHOR_PRESETS) {
      for (const view of [wide, tall]) {
        const slot = point([preset.min[0], preset.min[1]], [preset.max[0], preset.max[1]]);
        const placed = overlayCanvasPlace(box, slot, { design, view }, true);
        const back = overlayCanvasUnplace(placed, slot, { design, view }, true);
        expect(back.center.map(round), preset.id).toEqual(box.center.map(round));
        expect(back.size.map(round), preset.id).toEqual(box.size.map(round));
      }
    }
  });

  it("derives Unreal's offsets from the design pose and back for every preset", () => {
    const pose = { position: [0.7, -0.4] as const, size: [1.2, 0.6] as const };
    for (const preset of OVERLAY_CANVAS_ANCHOR_PRESETS) {
      const slot: ResolvedOverlayCanvasSlot = { anchorMin: preset.min, anchorMax: preset.max, alignment: [0.25, 0.75] };
      const offsets = overlayCanvasOffsets(pose, slot, design, 100);
      const back = overlayCanvasPoseFromOffsets(offsets, slot, design, 100);
      expect(back.position.map(round), preset.id).toEqual(pose.position.map(round));
      expect(back.size.map(round), preset.id).toEqual(pose.size.map(round));
    }
  });

  it("reads Offset from the anchor point to the Alignment point (Y down) and stretch insets from the anchor lines", () => {
    const pose = { position: [1.3, -1.05] as const, size: [1, 0.5] as const };
    const [x, y] = overlayCanvasOffsets(pose, { ...point([1, 1]), alignment: [1, 1] }, design, 100);
    // Its bottom-right corner (its Alignment point) sits 70 px left of and 45 px above the canvas's bottom-right corner.
    expect(x).toEqual({ kind: "point", offset: -70, size: 100 });
    expect({ ...y, offset: round(y.kind === "point" ? y.offset : 0) }).toEqual({ kind: "point", offset: -45, size: 50 });
    const [left] = overlayCanvasOffsets({ position: [0, 1.1], size: [3.6, 0.4] }, point([0, 0], [1, 0]), design, 100);
    expect(left.kind === "stretch" ? [round(left.start), round(left.end)] : left).toEqual([20, 20]);
  });
});

describe("Canvas slots in the layout", () => {
  const hud = () => [
    panel("button", [1.3, -1.05], [1, 0.5], anchors([1, 1])),
    panel("label", [-1.5, 1.25], [0.6, 0.2], anchors([0, 0])),
    panel("bar", [0, 1.1], [3.6, 0.4], anchors([0, 0], [1, 0])),
    panel("centre", [0, 0], [1, 1]),
  ];

  it("lays the HUD out at 16:9, 4:3 and 9:16 against a 400 × 300 canvas", () => {
    const atWide = resolve(hud(), wide);
    expect(rect(atWide, "button")).toEqual({ x: round(1.3 + 2 / 3), y: -1.05, width: 1, height: 0.5 });
    expect(rect(atWide, "label")).toEqual({ x: round(-1.5 - 2 / 3), y: 1.25, width: 0.6, height: 0.2 });
    expect(rect(atWide, "bar")).toEqual({ x: 0, y: 1.1, width: round(3.6 + 4 / 3), height: 0.4 });
    expect(rect(atWide, "centre")).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    // The stretched panel draws its new size: the layout writes its scale.
    expect(atWide.actors.find(a => a.id === "bar")!.transform.scale.slice(0, 2).map(round)).toEqual([round(3.6 + 4 / 3), 0.4]);

    const atSame = resolveOverlayLayout(hud(), { pixelsPerUnit: 100, canvas: { design, view: same }, includeUnmanagedBounds: true });
    for (const [key, expected] of [["button", { x: 1.3, y: -1.05, width: 1, height: 0.5 }], ["bar", { x: 0, y: 1.1, width: 3.6, height: 0.4 }]] as const) {
      expect(rect(atSame, key)).toEqual(expected);
    }

    const atTall = resolve(hud(), tall);
    const drop = 32 / 9 - 1.5;
    expect(rect(atTall, "button")).toEqual({ x: 1.3, y: round(-1.05 - drop), width: 1, height: 0.5 });
    expect(rect(atTall, "label")).toEqual({ x: -1.5, y: round(1.25 + drop), width: 0.6, height: 0.2 });
    expect(rect(atTall, "bar")).toEqual({ x: 0, y: round(1.1 + drop), width: 3.6, height: 0.4 });
  });

  it("moves nothing without a canvas, or for a view equal to it, and leaves the source alone", () => {
    const source = [panel("button", [1.3, -1.05], [1, 0.5], anchors([1, 1])), actor("sprite", [component("sprite", "SpriteComponent")], { canvasSlot: anchors([0, 0]) })];
    const before = structuredClone(source);
    expect(resolveOverlayLayout(source, { pixelsPerUnit: 100 }).actors).toBe(source);
    expect(resolve(source, same).actors).toBe(source);
    expect(resolve(source, wide).actors).not.toBe(source);
    expect(source).toEqual(before);
  });

  it("keeps a Sprite at its stretch's middle and moves a group actor with its children", () => {
    const sprite = actor("sprite", [component("sprite", "SpriteComponent")], { position: [0, 1.2], canvasSlot: anchors([0, 0], [1, 0]) });
    const group = actor("group", [], { position: [-1.8, -1.3], canvasSlot: anchors([0, 1]) });
    const child = panel("child", [0.2, 0.1], [0.4, 0.2], undefined, "group");
    const result = resolve([sprite, group, child], tall);
    const drop = 32 / 9 - 1.5;
    expect(result.actors.find(a => a.id === "sprite")!.transform.position.map(round)).toEqual([0, round(1.2 + drop), 0]);
    expect(result.actors.find(a => a.id === "group")!.transform.position.map(round)).toEqual([-1.8, round(-1.3 - drop), 0]);
    expect(rect(result, "child")).toEqual({ x: -1.6, y: round(-1.2 - drop), width: 0.4, height: 0.2 });
  });

  it("places a sized element by its Alignment point, which stays put as Size To Content grows it", () => {
    const box = (childWidth: number) => [
      { ...actor("box", [component("panel", "2DPanelComponent", { layoutContainer: { sizeToContent: true } })], { canvasSlot: { alignmentX: 0, alignmentY: 0 } }) },
      actor("child", [component("spacer", "2DSpacerComponent", { width: childWidth * 100, height: 100 })], { parentId: "box" }),
    ];
    // Its top-left corner is its Position (0, 0): it grows right and down.
    expect(rect(resolveOverlayLayout(box(2), { pixelsPerUnit: 100 }), "box")).toEqual({ x: 1, y: -0.5, width: 2, height: 1 });
    expect(rect(resolveOverlayLayout(box(3), { pixelsPerUnit: 100 }), "box")).toEqual({ x: 1.5, y: -0.5, width: 3, height: 1 });
    // Centred (the default), it grows about its Position.
    const centred = box(3);
    delete centred[0]!.canvasSlot;
    expect(rect(resolveOverlayLayout(centred, { pixelsPerUnit: 100 }), "box")).toEqual({ x: 0, y: 0, width: 3, height: 1 });
  });

  it("clips and hit-tests what a moved element holds where it is laid out", () => {
    const scroll = actor("list", [component("scroll", "2DScrollBoxComponent", { width: 100, height: 100, layoutContainer: { clipping: "clip" } })],
      { position: [1.5, -1], canvasSlot: anchors([1, 1]) });
    const item = panel("item", [0, 0], [0.5, 0.5], undefined, "list");
    const result = resolve([scroll, item], wide);
    const x = round(1.5 + 2 / 3);
    expect(rect(result, "list/scroll")).toEqual({ x, y: -1, width: 1, height: 1 });
    expect(rounded(result.entries.get("item")!.clip!)).toEqual({ x, y: -1, width: 1, height: 1 });
    expect(result.entries.get("item")!.rect.x).toBeCloseTo(x);
  });

  it("takes its views from the layer's canvas settings, and a Desired canvas lays out on itself", () => {
    const screen = { width: 16, height: 9 };
    expect(sceneLayerLayoutCanvas(design, { sizeMode: "custom", rootAnchor: "center", scaling: "fitToScreen" }, screen).view.width).toBeCloseTo(16 / 3);
    expect(sceneLayerLayoutCanvas(design, { sizeMode: "custom", rootAnchor: "center", scaling: "truePixelSize" }, screen).view).toEqual({ width: 16, height: 9, center: [0, 0] });
    expect(sceneLayerLayoutCanvas(design, { sizeMode: "desired", rootAnchor: "topLeft", scaling: "fitToScreen" }, screen))
      .toEqual({ design, view: design, rootAnchor: "topLeft" });
  });
});
