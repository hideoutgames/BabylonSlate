import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "./scene";
import { resolveOverlayLayout, overlayLayoutKey } from "./overlay-layout";

const component = (id: string, classId: string, properties: Record<string, unknown> = {}, parentId: string | null = null): SerializedComponent => ({ id, classId, properties, parentId, transform: identitySerializedTransform() });
function actor(id: string, components: SerializedComponent[], parentId: string | null = null): SerializedActor {
  return { ...createActor("SceneLayerActor", id), id, parentId, components };
}
describe("nested SceneLayer layout", () => {
  it("makes hidden actors and disabled or hidden component ancestors unavailable to scroll input", () => {
    const hiddenActor = actor("hidden", [component("scroll", "2DScrollBoxComponent")]);
    hiddenActor.visible = false;
    const source = [hiddenActor, actor("child", [component("scroll", "2DScrollBoxComponent")], "hidden"),
      actor("visible", [
        component("disabled", "2DOverlayBoxComponent", { enabled: false }),
        component("disabled-scroll", "2DScrollBoxComponent", {}, "disabled"),
        component("hidden", "2DOverlayBoxComponent", { visible: false }),
        component("hidden-scroll", "2DScrollBoxComponent", {}, "hidden"),
        component("active-scroll", "2DScrollBoxComponent"),
      ])];
    const result = resolveOverlayLayout(source);
    for (const key of ["hidden/scroll", "child/scroll", "visible/disabled-scroll", "visible/hidden-scroll"]) {
      expect(result.entries.get(key)).toMatchObject({ interactive: false });
    }
    expect(result.entries.get("visible/active-scroll")).toMatchObject({ interactive: true });
  });

  it("measures standalone visual bounds on request without arranging or cloning authored transforms", () => {
    const surface = component("surface", "2DTextureComponent", { textureGuid: "icon", paddingLeft: 4 });
    surface.transform!.position = [4, 2, 0];
    // A Focus Target is never slotted, so it keeps its authored place under the surface.
    const child = component("child", "2DFocusTargetComponent", {}, "surface");
    child.transform!.position = [1, 1, 0];
    const source = [actor("standalone", [surface, child])];
    source[0]!.transform.position = [5, 1, 0];
    const before = structuredClone(source);
    const result = resolveOverlayLayout(source, { includeUnmanagedBounds: true, textureSize: () => ({ width: 200, height: 100 }) });
    expect(result.entries.get("standalone/surface")!.rect).toEqual({ x: 9, y: 3, width: 2, height: 1 });
    expect(result.entries.get("standalone/child")!.rect).toEqual({ x: 10, y: 4, width: 1, height: 1 });
    expect(result.actors).toBe(source);
    expect(source).toEqual(before);
  });

  it("applies a root box's padding once without mutating authored data", () => {
    const source = [actor("root", [
      component("box", "2DOverlayBoxComponent", { width: 10, height: 8, paddingLeft: 1, paddingRight: 1, paddingTop: 1, paddingBottom: 1 }),
      component("content", "2DMaterialComponent", { widthMode: "fill", heightMode: "fill" }, "box"),
      component("focus", "2DFocusTargetComponent", {}, "box"),
      component("button", "2DButtonComponent", {}, "box"),
    ])];
    const before = structuredClone(source);
    const result = resolveOverlayLayout(source);
    expect(result.entries.get("root/box")!.rect).toEqual({ x: 0, y: 0, width: 10, height: 8 });
    expect(result.entries.get("root/content")!.rect).toEqual({ x: 0, y: 0, width: 8, height: 6 });
    expect(result.actors[0]!.components.find(c => c.id === "content")!.transform!.scale).toEqual([8, 6, 1]);
    expect(source).toEqual(before);
  });
  it("keeps interaction-only sibling components and helper actors out of a box's flow", () => {
    const source = [
      actor("root", [component("column", "2DVerticalBoxComponent", { width: 4, height: 8, gap: 1 }), component("focus", "2DFocusTargetComponent", {}, "column")]),
      actor("first", [component("surface", "2DMaterialComponent"), component("button", "2DButtonComponent"), component("focus", "2DFocusTargetComponent")], "root"),
      actor("helper", [component("focus", "2DFocusTargetComponent"), component("anchor", "2DAnchorComponent")], "root"),
      actor("second", [component("surface", "2DMaterialComponent")], "root"),
    ];
    const result = resolveOverlayLayout(source);
    expect(result.entries.get("first")!.rect).toEqual({ x: -1.5, y: 3.5, width: 1, height: 1 });
    expect(result.entries.get("second")!.rect).toEqual({ x: -1.5, y: 1.5, width: 1, height: 1 });
  });
  it("arranges descendants through chained Anchor carriers without giving the carriers a spatial pose or a flow slot", () => {
    const source = [
      actor("root", [component("column", "2DVerticalBoxComponent", { width: 4, height: 4 })]),
      actor("anchor", [component("pin", "2DAnchorComponent")], "root"),
      actor("nested-anchor", [component("pin", "2DAnchorComponent")], "anchor"),
      actor("content", [component("visual", "2DMaterialComponent")], "nested-anchor"),
      actor("sibling", [component("visual", "2DMaterialComponent")], "root"),
    ];
    const before = structuredClone(source);
    const result = resolveOverlayLayout(source);
    expect(result.actors.find(entry => entry.id === "anchor")!.transform).toEqual(identitySerializedTransform());
    expect(result.actors.find(entry => entry.id === "nested-anchor")!.transform).toEqual(identitySerializedTransform());
    expect(result.actors.find(entry => entry.id === "content")).toMatchObject({ parentId: "nested-anchor", transform: { position: [-1.5, 1.5, 0] } });
    expect(result.entries.get("content/visual")!.rect).toEqual({ x: -1.5, y: 1.5, width: 1, height: 1 });
    expect(result.entries.get("sibling/visual")!.rect).toEqual({ x: -1.5, y: 0.5, width: 1, height: 1 });
    expect(source).toEqual(before);
  });
  it("reports the scroll content viewport and scale independently of ancestor clipping", () => {
    const root = actor("root", [component("scroll", "2DScrollBoxComponent", { width: 6, height: 4, paddingLeft: 1, paddingRight: 1, paddingTop: 1 }),
      component("column", "2DVerticalBoxComponent", { width: 4, height: 10 }, "scroll")]);
    root.transform.scale = [2, 3, 1];
    const scroll = resolveOverlayLayout([root]).entries.get("root/scroll")!.scroll!;
    // The column is slotted: its 4 × 10 is its own, a third of the scroll box's local height over its 3 inner units.
    expect(scroll).toMatchObject({ viewport: { x: 0, y: -1.5, width: 8, height: 9 }, scaleX: 2, scaleY: 3 });
    expect(scroll.maxY).toBeCloseTo(10 / 3 - 3);
  });
  it("arranges Outliner children with nested component boxes, weighted spacers and parent padding", () => {
    const source = [
      actor("root", [component("column", "2DVerticalBoxComponent", { width: 10, height: 10, gap: 1, paddingTop: 1, paddingBottom: 1 })]),
      actor("row", [component("horizontal", "2DHorizontalBoxComponent", { widthMode: "fill", height: 2, gap: 1 }), component("left", "2DMaterialComponent", {}, "horizontal"), component("gap", "2DSpacerComponent", { widthMode: "fill" }, "horizontal"), component("right", "2DMaterialComponent", {}, "horizontal")], "root"),
      actor("bottom", [component("visual", "2DMaterialComponent")], "root"),
    ];
    const result = resolveOverlayLayout(source);
    expect(result.actors[1]!.transform.position.slice(0, 2)).toEqual([0, 3]);
    expect(result.actors[2]!.transform.position.slice(0, 2)).toEqual([-4.5, 0.5]);
    expect(result.entries.get("row/left")!.rect.x).toBe(-4.5);
    expect(result.entries.get("row/right")!.rect.x).toBe(4.5);
    expect(source[1]!.transform.position).toEqual([0, 0, 0]);
  });
  it("clamps scroll to measured content and intersects nested viewports", () => {
    const root = actor("root", [
      component("scroll", "2DScrollBoxComponent", { width: 4, height: 4, scrollY: 99 }),
      component("column", "2DVerticalBoxComponent", { width: 4, heightMode: "content", gap: 1 }, "scroll"),
      component("one", "2DMaterialComponent", { width: 2, height: 3, widthMode: "fixed", heightMode: "fixed" }, "column"),
      component("two", "2DMaterialComponent", { width: 2, height: 3, widthMode: "fixed", heightMode: "fixed" }, "column"),
    ]);
    const result = resolveOverlayLayout([root]);
    expect(result.entries.get("root/scroll")!.scroll).toMatchObject({ y: 3, maxY: 3 });
    expect(result.entries.get("root/two")!.rect).toEqual({ x: -1, y: -0.5, width: 2, height: 3 });
    expect(result.entries.get("root/one")!.clip).toEqual({ x: 0, y: 0, width: 4, height: 4 });
    expect(result.entries.get("root/two")!.scrollAncestors).toEqual([overlayLayoutKey("root", "scroll")]);
  });
  it("measures content boxes in child order and reflows when children become hidden", () => {
    const root = actor("root", [component("row", "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content", gap: 0.5 }), component("a", "2DMaterialComponent", {}, "row"), component("b", "2DMaterialComponent", { visible: false }, "row"), component("c", "2DMaterialComponent", {}, "row")]);
    const result = resolveOverlayLayout([root]);
    expect(result.entries.get("root/row")!.rect.width).toBe(2.5);
    expect(result.entries.get("root/a")!.rect.x).toBe(-0.75);
    expect(result.entries.get("root/c")!.rect.x).toBe(0.75);
  });
  it("uses authored texture pixels and text wrap sizes for desired dimensions", () => {
    const root = actor("root", [component("row", "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content" }), component("texture", "2DTextureComponent", { textureGuid: "image" }, "row"), component("text", "2DTextComponent", { wrapWidth: 200, wrapHeight: 50 }, "row")]);
    const result = resolveOverlayLayout([root], { pixelsPerUnit: 100, textureSize: () => ({ width: 300, height: 100 }) });
    expect(result.entries.get("root/row")!.rect).toMatchObject({ width: 5, height: 1 });
    expect(result.entries.get("root/text")!.rect).toMatchObject({ width: 2, height: 0.5 });
  });
  it("measures unwrapped text defaults and rich visible content instead of markup characters", () => {
    const root = actor("root", [
      component("row", "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content" }),
      component("default", "2DTextComponent", {}, "row"),
      component("rich", "2DRichTextComponent", { text: "[b]Hi[/b]\n[size=64]W[/size][img=icon size=16]" }, "row"),
    ]);
    const result = resolveOverlayLayout([root], { pixelsPerUnit: 100 });
    expect(result.entries.get("root/default")!.rect.width).toBeCloseTo(0.768);
    expect(result.entries.get("root/default")!.rect.height).toBeCloseTo(0.384);
    expect(result.entries.get("root/rich")!.rect.width).toBeCloseTo(0.544);
    expect(result.entries.get("root/rich")!.rect.height).toBeCloseTo(1.152);
    expect(result.entries.get("root/row")!.rect.width).toBeCloseTo(1.312);
  });
});

describe("slotted children", () => {
  const panel = (id: string, scale: [number, number], extra: Partial<SerializedActor> = {}, parentId: string | null = null) => {
    const entry = actor(id, [component("panel", "2DPanelComponent")], parentId);
    entry.transform.position = [10, 0, 0];
    entry.transform.scale = [scale[0], scale[1], 1];
    return Object.assign(entry, extra);
  };
  // A 100 × 50 px text box: 1 × 0.5 layer units at 100 Pixels Per Unit.
  const text = (id: string, parentId: string, extra: Partial<SerializedActor> = {}) => {
    const entry = actor(id, [component("text", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50 })], parentId);
    entry.transform.position = [3, 3, -2];
    return Object.assign(entry, extra);
  };
  const margins = { marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 };
  const laid = (result: ReturnType<typeof resolveOverlayLayout>, id: string) => result.actors.find(entry => entry.id === id)!;

  it("centres a child by default, ignoring its authored position, and cancels the parent's scale", () => {
    const source = [panel("button", [4, 2]), text("label", "button")];
    const before = structuredClone(source);
    const result = resolveOverlayLayout(source);
    expect(result.entries.get("label/text")!.rect).toEqual({ x: 10, y: 0, width: 1, height: 0.5 });
    expect(laid(result, "label").transform).toMatchObject({ position: [0, 0, -2], scale: [0.25, 0.5, 1] });
    expect(source).toEqual(before);
  });

  it.each([
    ["left", "top", -1.5, 0.75],
    ["center", "center", 0, 0],
    ["right", "bottom", 1.5, -0.75],
  ] as const)("aligns %s / %s inside the parent rectangle", (horizontalAlignment, verticalAlignment, x, y) => {
    const result = resolveOverlayLayout([panel("button", [4, 2]), text("label", "button", { layoutSlot: { horizontalAlignment, verticalAlignment, ...margins } })]);
    expect(result.entries.get("label/text")!.rect).toEqual({ x: 10 + x, y, width: 1, height: 0.5 });
  });

  it("insets the alignment by the child's margins and the parent's padding, in layer units", () => {
    const source = [panel("button", [4, 2], { layoutPadding: { left: 0, right: 0.25, top: 0.1, bottom: 0 } }),
      text("label", "button", { layoutSlot: { horizontalAlignment: "right", verticalAlignment: "top", ...margins, marginRight: 0.1, marginTop: 0.2 } })];
    const rect = resolveOverlayLayout(source).entries.get("label/text")!.rect;
    expect(rect.x).toBeCloseTo(10 + 2 - 0.25 - 0.1 - 0.5);
    expect(rect.y).toBeCloseTo(1 - 0.1 - 0.2 - 0.25);
  });

  it("keeps a child's own size whatever the parent's scale, and follows the parent's rotation", () => {
    const parent = panel("button", [8, 1]);
    parent.transform.rotation = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    const result = resolveOverlayLayout([parent, text("label", "button", { layoutSlot: { horizontalAlignment: "right", ...margins } })]);
    const rect = result.entries.get("label/text")!.rect;
    // Turned a quarter: the parent's right edge is 4 units up, and the text box stands across it.
    expect(rect.x).toBeCloseTo(10);
    expect(rect.y).toBeCloseTo(3.5);
    expect(rect.width).toBeCloseTo(0.5);
    expect(rect.height).toBeCloseTo(1);
  });

  it("fills by resizing: a text box's wrap, a control's width and height and a panel's scale", () => {
    const fill = { horizontalAlignment: "fill" as const, verticalAlignment: "fill" as const, ...margins, marginLeft: 0.5, marginRight: 0.5 };
    const slider = actor("slider", [component("control", "2DSliderComponent", { width: 2, height: 0.5 })], "button");
    const inner = panel("inner", [1, 1], { layoutSlot: { horizontalAlignment: "fill", ...margins } }, "button");
    const result = resolveOverlayLayout([panel("button", [4, 2]), text("label", "button", { layoutSlot: fill }), { ...slider, layoutSlot: fill }, inner], { pixelsPerUnit: 100 });
    const label = laid(result, "label");
    expect(label.components[0]!.properties).toMatchObject({ wrapWidth: 300, wrapHeight: 200 });
    expect(label.transform.scale).toEqual([0.25, 0.5, 1]);
    expect(result.entries.get("label/text")!.rect).toEqual({ x: 10, y: 0, width: 3, height: 2 });
    expect(laid(result, "slider").components[0]!.properties).toMatchObject({ width: 3, height: 2 });
    expect(laid(result, "inner").components[0]!.properties).toMatchObject({ layoutDestWidth: 4, layoutDestHeight: 1 });
    expect(laid(result, "inner").transform.scale).toEqual([1, 0.5, 1]);
  });

  it("lets a stack box allocate each cell while slot alignment and margins place the child, unset following the box", () => {
    const source = [
      actor("column", [component("box", "2DVerticalBoxComponent", { width: 4, height: 4, horizontalAlignment: "end" })]),
      text("follow", "column"),
      text("left", "column", { layoutSlot: { horizontalAlignment: "left", ...margins, marginLeft: 0.25, marginTop: 0.5 } }),
      text("wide", "column", { layoutSlot: { horizontalAlignment: "fill", ...margins } }),
    ];
    const result = resolveOverlayLayout(source, { pixelsPerUnit: 100 });
    expect(result.entries.get("follow/text")!.rect).toEqual({ x: 1.5, y: 1.75, width: 1, height: 0.5 });
    expect(result.entries.get("left/text")!.rect).toEqual({ x: -1.25, y: 0.75, width: 1, height: 0.5 });
    expect(result.entries.get("wide/text")!.rect).toEqual({ x: 0, y: 0.25, width: 4, height: 0.5 });
    expect(laid(result, "wide").components[0]!.properties.wrapWidth).toBe(400);
  });

  it("gives a Fill child of a vertical stack the leftover height", () => {
    const source = [
      actor("column", [component("box", "2DVerticalBoxComponent", { width: 4, height: 4 })]),
      text("top", "column"),
      text("rest", "column", { layoutSlot: { verticalAlignment: "fill", ...margins } }),
    ];
    const result = resolveOverlayLayout(source, { pixelsPerUnit: 100 });
    expect(result.entries.get("rest/text")!.rect).toEqual({ x: -1.5, y: -0.25, width: 1, height: 3.5 });
  });

  it("leaves the interaction-only button helper covering its parent and looks through anchor carriers", () => {
    const helper = actor("hit", [component("button", "2DButtonComponent")], "button");
    helper.transform.position = [0.2, 0.1, 0];
    const source = [panel("button", [4, 2]), helper, actor("pin", [component("anchor", "2DAnchorComponent")], "button"), text("label", "pin")];
    const result = resolveOverlayLayout(source);
    expect(laid(result, "hit").transform.position).toEqual([0.2, 0.1, 0]);
    expect(result.entries.get("label/text")!.rect).toEqual({ x: 10, y: 0, width: 1, height: 0.5 });
  });

  it("slots a component under a slot-parent component of the same actor, keeping its own size in a scaled actor", () => {
    const label = component("label", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50, layoutSlot: { horizontalAlignment: "right", verticalAlignment: "top", ...margins, marginRight: 0.25 } }, "hit");
    label.transform!.position = [3, 3, -0.1];
    const button = { ...actor("button", [component("hit", "2DButtonComponent", { layoutPadding: { left: 0, right: 0, top: 0.1, bottom: 0 } }), label]), transform: { position: [10, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] } };
    const result = resolveOverlayLayout([button], { pixelsPerUnit: 100 });
    const rect = result.entries.get("button/label")!.rect, laidOut = laid(result, "button").components.find(c => c.id === "label")!.transform!;
    expect([rect.x, rect.y, rect.width, rect.height].map(value => Number(value.toFixed(6)))).toEqual([11.25, 0.65, 1, 0.5]);
    expect(laidOut.position.map(value => Number(value.toFixed(6)))).toEqual([0.3125, 0.325, -0.1]);
    expect(laidOut.scale).toEqual([0.25, 0.5, 1]);
  });

  it("fills a slotted component by size and slots a box component's children like actors", () => {
    const fill = { horizontalAlignment: "fill" as const, ...margins, marginLeft: 0.5, marginRight: 0.5 };
    const panelActor = { ...actor("panel", [
      component("surface", "2DPanelComponent"),
      component("caption", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50, layoutSlot: fill }, "surface"),
      component("column", "2DVerticalBoxComponent", { width: 2, height: 1, horizontalAlignment: "end", layoutSlot: { verticalAlignment: "bottom", ...margins } }, "surface"),
      component("row", "2DTextComponent", { wrapWidth: 50, wrapHeight: 20 }, "column"),
    ]), transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] } };
    const result = resolveOverlayLayout([panelActor], { pixelsPerUnit: 100 });
    expect(laid(result, "panel").components.find(c => c.id === "caption")!.properties.wrapWidth).toBe(300);
    expect(result.entries.get("panel/caption")!.rect).toEqual({ x: 0, y: 0, width: 3, height: 0.5 });
    expect(result.entries.get("panel/column")!.rect).toEqual({ x: 0, y: -0.5, width: 2, height: 1 });
    // The row follows the column's End alignment at its own 0.5 × 0.2 size.
    const row = result.entries.get("panel/row")!.rect;
    expect([row.x, row.y, row.width, row.height].map(value => Number(value.toFixed(6)))).toEqual([0.75, -0.1, 0.5, 0.2]);
  });

  it("places a Prefab preview's stand-ins as their components are placed in an instance", () => {
    const slot = { horizontalAlignment: "left" as const, ...margins, marginLeft: 0.2 };
    const instance = { ...actor("button", [component("hit", "2DPanelComponent"), component("label", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50, layoutSlot: slot }, "hit")]),
      transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] } };
    const panelStandIn = createActor("hit", "hit", { classId: "2DPanelComponent", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] }, components: [component("hit", "2DPanelComponent")] });
    const labelStandIn = createActor("label", "label", { classId: "2DTextComponent", parentId: "hit", layoutSlot: slot, components: [component("label", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50, layoutSlot: slot })] });
    expect(resolveOverlayLayout([panelStandIn, labelStandIn]).entries.get("label/label")!.rect)
      .toEqual(resolveOverlayLayout([instance]).entries.get("button/label")!.rect);
  });

  it("places children in an interaction-only button's rectangle, as a stand-in and as a component", () => {
    const corner = { horizontalAlignment: "right" as const, verticalAlignment: "top" as const, ...margins };
    const scaled = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] };
    const instance = { ...actor("button", [component("panel", "2DPanelComponent"), component("hit", "2DButtonComponent", {}, "panel"),
      component("label", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50, layoutSlot: corner }, "hit")]), transform: scaled };
    const standIns = [
      createActor("panel", "panel", { classId: "2DPanelComponent", transform: scaled, components: [component("panel", "2DPanelComponent")] }),
      createActor("hit", "hit", { classId: "2DButtonComponent", parentId: "panel", components: [component("hit", "2DButtonComponent")] }),
      createActor("label", "label", { classId: "2DTextComponent", parentId: "hit", layoutSlot: corner, components: [component("label", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50 })] }),
    ];
    const expected = { x: 1.5, y: 0.75, width: 1, height: 0.5 };
    expect(resolveOverlayLayout([instance]).entries.get("button/label")!.rect).toEqual(expected);
    expect(resolveOverlayLayout(standIns).entries.get("label/label")!.rect).toEqual(expected);
  });

  it("keeps the children of actors that draw no rectangle free", () => {
    const caption = text("caption", "none");
    caption.parentId = null;
    caption.transform.scale = [2, 2, 1];
    const source = [caption, text("note", "caption")];
    expect(resolveOverlayLayout(source).actors).toBe(source);
  });
});
