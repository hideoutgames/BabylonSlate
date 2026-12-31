import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "./scene";
import { resolveOverlayLayout } from "./overlay-layout";
import {
  normalizeOverlayCanvasSlot, OVERLAY_CANVAS_ANCHOR_PRESETS, overlayCanvasAnchorPreset, overlayCanvasDesignPosition, overlayCanvasOffsets, overlayCanvasPlace, overlayCanvasPoseFromOffsets,
  overlayCanvasUnplace, resolveOverlayCanvasSlot, sameOverlayCanvasPlacement, sceneLayerRootAnchorFractions, type OverlayCanvasSlot, type ResolvedOverlayCanvasSlot,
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

/** A Custom 400 × 300 px canvas, Root Center, Fit to Screen. */
const design: SceneLayerRect = { width: 400, height: 300, center: [0, 0] };
const viewAt = (aspect: number) => sceneLayerView(design, { sizeMode: "custom", rootAnchor: "center", scaling: "fitToScreen" }, { width: aspect * 900, height: 900 });
const wide = viewAt(16 / 9), same = viewAt(4 / 3), tall = viewAt(9 / 16);
const resolve = (source: SerializedActor[], view: SceneLayerRect) => resolveOverlayLayout(source, { canvas: { design, view } });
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
  const box = { center: [130, -105] as const, size: [100, 50] as const };

  it("moves a point-anchored element by how far its anchor point moved, at its own size", () => {
    const right = overlayCanvasPlace(box, point([1, 1]), { design, view: wide }, true);
    expect(right.center.map(round)).toEqual([round(130 + 200 / 3), -105]);
    expect(right.size).toEqual([100, 50]);
    const down = overlayCanvasPlace(box, point([1, 1]), { design, view: tall }, true);
    expect(down.center.map(round)).toEqual([130, round(-105 - (3200 / 9 - 150))]);
    // A view the same as the canvas moves nothing; the Root Anchor point never moves when the view keeps the Root.
    for (const [slot, view] of [[point([0.3, 0.9]), same], [point([0.5, 0.5]), wide]] as const) {
      expect(overlayCanvasPlace(box, slot, { design, view }, true).center.map(round)).toEqual([130, -105]);
    }
  });

  it("keeps both edges' distances from a stretch's anchor lines on each axis", () => {
    const bar = { center: [0, 110] as const, size: [360, 40] as const };
    const horizontal = overlayCanvasPlace(bar, point([0, 0], [1, 0]), { design, view: wide }, true);
    expect(horizontal.center.map(round)).toEqual([0, 110]);
    expect(horizontal.size.map(round)).toEqual([round(360 + 400 / 3), 40]);
    const column = { center: [-160, 0] as const, size: [40, 260] as const };
    const vertical = overlayCanvasPlace(column, point([0, 0], [0, 1]), { design, view: tall }, true);
    expect(vertical.center.map(round)).toEqual([-160, 0]);
    expect(vertical.size.map(round)).toEqual([40, round(260 + 6400 / 9 - 300)]);
    // A span that shrinks past the element's size leaves it 0 wide, never negative.
    expect(overlayCanvasPlace({ center: [0, 0], size: [50, 100] }, point([0.25, 0.5], [0.75, 0.5]), { design, view: { width: 100, height: 300, center: [0, 0] } }, true).size[0]).toBe(0);
  });

  it("treats a stretch as a point at the middle of its anchors for an element that cannot stretch", () => {
    const placed = overlayCanvasPlace({ center: [0, 110], size: [360, 40] }, point([0, 0], [1, 0]), { design, view: tall }, false);
    expect(placed.size).toEqual([360, 40]);
    expect(placed.center.map(round)).toEqual([0, round(110 + 3200 / 9 - 150)]);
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
    const pose = { position: [70, -40] as const, size: [120, 60] as const };
    for (const preset of OVERLAY_CANVAS_ANCHOR_PRESETS) {
      const slot: ResolvedOverlayCanvasSlot = { anchorMin: preset.min, anchorMax: preset.max, alignment: [0.25, 0.75] };
      const offsets = overlayCanvasOffsets(pose, slot, design);
      const back = overlayCanvasPoseFromOffsets(offsets, slot, design);
      expect(back.position.map(round), preset.id).toEqual(pose.position.map(round));
      expect(back.size.map(round), preset.id).toEqual(pose.size.map(round));
    }
  });

  it("reads Offset from the anchor point to the Alignment point (Y down) and stretch insets from the anchor lines", () => {
    const pose = { position: [130, -105] as const, size: [100, 50] as const };
    const [x, y] = overlayCanvasOffsets(pose, { ...point([1, 1]), alignment: [1, 1] }, design);
    // Its bottom-right corner (its Alignment point) sits 70 px left of and 45 px above the canvas's bottom-right corner.
    expect(x).toEqual({ kind: "point", offset: -70, size: 100 });
    expect({ ...y, offset: round(y.kind === "point" ? y.offset : 0) }).toEqual({ kind: "point", offset: -45, size: 50 });
    const [left] = overlayCanvasOffsets({ position: [0, 110], size: [360, 40] }, point([0, 0], [1, 0]), design);
    expect(left.kind === "stretch" ? [round(left.start), round(left.end)] : left).toEqual([20, 20]);
  });
});

describe("Canvas slots in the layout", () => {
  const hud = () => [
    panel("button", [130, -105], [1, 0.5], anchors([1, 1])),
    panel("label", [-150, 125], [0.6, 0.2], anchors([0, 0])),
    panel("bar", [0, 110], [3.6, 0.4], anchors([0, 0], [1, 0])),
    panel("centre", [0, 0], [1, 1]),
  ];

  it("lays the HUD out at 16:9, 4:3 and 9:16 against a 400 × 300 canvas", () => {
    const atWide = resolve(hud(), wide);
    expect(rect(atWide, "button")).toEqual({ x: round(130 + 200 / 3), y: -105, width: 100, height: 50 });
    expect(rect(atWide, "label")).toEqual({ x: round(-150 - 200 / 3), y: 125, width: 60, height: 20 });
    expect(rect(atWide, "bar")).toEqual({ x: 0, y: 110, width: round(360 + 400 / 3), height: 40 });
    expect(rect(atWide, "centre")).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    // The stretched panel draws its new size: the layout writes its scale.
    expect(atWide.actors.find(a => a.id === "bar")!.transform.scale.slice(0, 2).map(round)).toEqual([round(3.6 + 4 / 3), 0.4]);

    const atSame = resolveOverlayLayout(hud(), { canvas: { design, view: same }, includeUnmanagedBounds: true });
    for (const [key, expected] of [["button", { x: 130, y: -105, width: 100, height: 50 }], ["bar", { x: 0, y: 110, width: 360, height: 40 }]] as const) {
      expect(rect(atSame, key)).toEqual(expected);
    }

    const atTall = resolve(hud(), tall);
    const drop = 3200 / 9 - 150;
    expect(rect(atTall, "button")).toEqual({ x: 130, y: round(-105 - drop), width: 100, height: 50 });
    expect(rect(atTall, "label")).toEqual({ x: -150, y: round(125 + drop), width: 60, height: 20 });
    expect(rect(atTall, "bar")).toEqual({ x: 0, y: round(110 + drop), width: 360, height: 40 });
  });

  it("keeps a stretched element mirrored, and what it holds as it was", () => {
    const at = (view: SceneLayerRect) => {
      const result = resolve([panel("bar", [0, 110], [-3.6, -0.4], anchors([0, 0], [1, 0])), panel("icon", [0, 0], [0.5, 0.2], undefined, "bar"),
        actor("slider", [component("slider", "2DSliderComponent", { width: 360, height: 40 })], { scale: [-1, 1], canvasSlot: anchors([0, 0], [1, 0]) })], view);
      const scaleOf = (id: string) => result.actors.find((entry) => entry.id === id)!.transform.scale.slice(0, 2).map(round);
      return { rect: rect(result, "bar"), bar: scaleOf("bar"), slider: scaleOf("slider"), icon: scaleOf("icon").map(Math.sign) };
    };
    const still = at(same), stretched = at(wide);
    expect(still).toMatchObject({ rect: { width: 360 }, bar: [-3.6, -0.4], slider: [-1, 1] });
    expect(stretched).toMatchObject({ rect: { width: round(360 + 400 / 3) }, bar: [round(-3.6 - 4 / 3), -0.4], slider: [-1, 1] });
    expect(stretched.icon).toEqual(still.icon);
  });

  it("moves nothing without a canvas, or for a view equal to it, and leaves the source alone", () => {
    const source = [panel("button", [130, -105], [1, 0.5], anchors([1, 1])), actor("sprite", [component("sprite", "SpriteComponent")], { canvasSlot: anchors([0, 0]) })];
    const before = structuredClone(source);
    expect(resolveOverlayLayout(source, {}).actors).toBe(source);
    expect(resolve(source, same).actors).toBe(source);
    expect(resolve(source, wide).actors).not.toBe(source);
    expect(source).toEqual(before);
  });

  it("keeps a Sprite at its stretch's middle and moves a group actor with its children", () => {
    const sprite = actor("sprite", [component("sprite", "SpriteComponent")], { position: [0, 120], canvasSlot: anchors([0, 0], [1, 0]) });
    const group = actor("group", [], { position: [-180, -130], canvasSlot: anchors([0, 1]) });
    const child = panel("child", [20, 10], [0.4, 0.2], undefined, "group");
    const result = resolve([sprite, group, child], tall);
    const drop = 3200 / 9 - 150;
    expect(result.actors.find(a => a.id === "sprite")!.transform.position.map(round)).toEqual([0, round(120 + drop), 0]);
    expect(result.actors.find(a => a.id === "group")!.transform.position.map(round)).toEqual([-180, round(-130 - drop), 0]);
    expect(rect(result, "child")).toEqual({ x: -160, y: round(-120 - drop), width: 40, height: 20 });
  });

  it("places a sized element by its Alignment point, which stays put as Size to Content grows it", () => {
    const box = (childWidth: number) => [
      { ...actor("box", [component("panel", "2DPanelComponent", { layoutContainer: { sizeToContent: true } })], { canvasSlot: { alignmentX: 0, alignmentY: 0 } }) },
      actor("child", [component("spacer", "2DSpacerComponent", { width: childWidth * 100, height: 100 })], { parentId: "box" }),
    ];
    // Its top-left corner is its Position (0, 0): it grows right and down.
    expect(rect(resolveOverlayLayout(box(2), {}), "box")).toEqual({ x: 100, y: -50, width: 200, height: 100 });
    expect(rect(resolveOverlayLayout(box(3), {}), "box")).toEqual({ x: 150, y: -50, width: 300, height: 100 });
    // Centred (the default), it grows about its Position.
    const centred = box(3);
    delete centred[0]!.canvasSlot;
    expect(rect(resolveOverlayLayout(centred, {}), "box")).toEqual({ x: 0, y: 0, width: 300, height: 100 });
  });

  it("stretches an empty Size to Content panel's own size between Fill anchors, and its content's size once it holds something", () => {
    // A 400 × 300 px panel, the whole canvas, anchored Fill, with Size to Content on (as a new panel has).
    const fit = () => {
      const entry = panel("fit", [0, 0], [4, 3], anchors([0, 0], [1, 1]));
      entry.components[0]!.properties.layoutContainer = { sizeToContent: true };
      return entry;
    };
    const box = actor("box", [component("column", "2DVerticalBoxComponent", { width: 100, height: 100 })], { parentId: "fit" });
    // Empty, it keeps its own size: it fills the canvas and the 16:9 view (533.33 × 300 px).
    expect(rect(resolve([fit()], same), "fit/panel")).toMatchObject({ width: 400, height: 300 });
    expect(rect(resolve([fit()], wide), "fit/panel")).toMatchObject({ width: 533.333333, height: 300 });
    // Holding a 100 × 100 px box, that is its size on the canvas; the anchors still add what the view is wider by.
    expect(rect(resolve([fit(), box], same), "fit/panel")).toMatchObject({ width: 100, height: 100 });
    expect(rect(resolve([fit(), box], wide), "fit/panel")).toMatchObject({ width: 233.333333, height: 100 });
  });

  it("clips and hit-tests what a moved element holds where it is laid out", () => {
    const scroll = actor("list", [component("scroll", "2DScrollBoxComponent", { width: 100, height: 100, layoutContainer: { clipping: "clip" } })],
      { position: [150, -100], canvasSlot: anchors([1, 1]) });
    const item = panel("item", [0, 0], [0.5, 0.5], undefined, "list");
    const result = resolve([scroll, item], wide);
    const x = round(150 + 200 / 3);
    expect(rect(result, "list/scroll")).toEqual({ x, y: -100, width: 100, height: 100 });
    expect(rounded(result.entries.get("item")!.clip!)).toEqual({ x, y: -100, width: 100, height: 100 });
    expect(result.entries.get("item")!.rect.x).toBeCloseTo(x);
  });

  it("takes its views from the layer's canvas settings, and a Desired canvas lays out on itself", () => {
    const screen = { width: 1600, height: 900 };
    expect(sceneLayerLayoutCanvas(design, { sizeMode: "custom", rootAnchor: "center", scaling: "fitToScreen" }, screen).view.width).toBeCloseTo(1600 / 3);
    expect(sceneLayerLayoutCanvas(design, { sizeMode: "custom", rootAnchor: "center", scaling: "truePixelSize" }, screen).view).toEqual({ width: 1600, height: 900, center: [0, 0] });
    expect(sceneLayerLayoutCanvas(design, { sizeMode: "desired", rootAnchor: "topLeft", scaling: "fitToScreen" }, screen))
      .toEqual({ design, view: design, rootAnchor: "topLeft" });
  });
});

describe("canvasPlacements", () => {
  const canvas = { design: { width: 1600, height: 900, center: [0, 0] as [number, number] }, view: { width: 2133.7, height: 911.3, center: [0, 0] as [number, number] } };
  const slot: OverlayCanvasSlot = { anchorMinX: 0.1, anchorMinY: 0, anchorMaxX: 0.7, anchorMaxY: 0, alignmentX: 0.2, alignmentY: 1 };
  const place = (position: [number, number], degrees = 0, view = canvas.view) => {
    const source = actor("a", [component("panel", "2DPanelComponent")], { position, scale: [2.3, 0.7], canvasSlot: slot });
    const angle = degrees * Math.PI / 180;
    source.transform.rotation = [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
    const { actors, canvasPlacements } = resolveOverlayLayout([source], { canvas: { ...canvas, view }, includeUnmanagedBounds: true });
    return { angle, drawn: actors[0]!.transform.position, placement: canvasPlacements.get("a")! };
  };

  it("are the same bit for bit wherever the element is and however it is turned, and differ in another view", () => {
    const first = place([0, 0]).placement;
    for (const position of [[1 / 3, -7.1], [612.77, 1e5 / 7], [-1e4, 0.1]] as Array<[number, number]>) {
      for (const degrees of [0, 33.3]) expect(sameOverlayCanvasPlacement(place(position, degrees).placement, first)).toBe(true);
    }
    expect(sameOverlayCanvasPlacement(place([0, 0], 0, canvas.design).placement, first)).toBe(false);
  });

  it("give back the design position from the drawn one", () => {
    for (const degrees of [0, 33.3, -120]) {
      const { angle, drawn, placement } = place([123.4, -56.7], degrees);
      const [x, y] = overlayCanvasDesignPosition([drawn[0], drawn[1]], angle, placement);
      expect([x, y]).toEqual([expect.closeTo(123.4, 6), expect.closeTo(-56.7, 6)]);
    }
  });
});
