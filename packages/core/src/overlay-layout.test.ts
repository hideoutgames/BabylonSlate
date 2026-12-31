import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "./scene";
import { resolveOverlayLayout, overlayLayoutKey, OVERLAY_LAYOUT_REVEALED_KEY } from "./overlay-layout";
import { normalizeOverlayLayoutSlot, overlaySlotSchema, overlaySlotSchemaForComponent, resolveOverlaySlot } from "./overlay-slot";
import { layoutText2DComponent, type Text2DFontSource } from "./text2d-layout";
import { createText2DComponent } from "./text2d";

const component = (id: string, classId: string, properties: Record<string, unknown> = {}, parentId: string | null = null): SerializedComponent => ({ id, classId, properties, parentId, transform: identitySerializedTransform() });
function actor(id: string, components: SerializedComponent[], parentId: string | null = null): SerializedActor {
  return { ...createActor("SceneLayerActor", id), id, parentId, components };
}
const round = (value: number) => Math.round(value * 1e6) / 1e6;
const rounded = (rect: { x: number; y: number; width: number; height: number }) => ({ x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height) });
const laid = (result: ReturnType<typeof resolveOverlayLayout>, id: string) => result.actors.find(entry => entry.id === id)!;
const rect = (result: ReturnType<typeof resolveOverlayLayout>, key: string) => rounded(result.entries.get(key)!.rect);
/** Every glyph advances 62.5 (a space 40) and is 70 + 20 high at the 100 px reference: at 32 px 20 px a glyph, in lines 33 px high (2 px padding above and below). */
const source: Text2DFontSource = {
  glyph: (_stack, ch) => ({ width: ch === " " ? 40 : 62.5, ascent: 70, descent: 20 }),
  pixelGlyph: () => null,
  pixelLine: () => null,
};
const measured = { text: { source } };
/** An unwrapped 32 px text: each glyph 20 px wide, lines 33 px high, a space 12.8 px. */
const label = (text: string, extra: Record<string, unknown> = {}) => ({ text, size: 32, wrapWidth: 0, wrapHeight: 0, ...extra });

describe("nested SceneLayer layout", () => {
  it("makes hidden actors and disabled or hidden component ancestors unavailable to scroll input", () => {
    const hiddenActor = { ...actor("hidden", [component("scroll", "2DScrollBoxComponent")]), visibility: "hidden" as const };
    const source = [hiddenActor, actor("child", [component("scroll", "2DScrollBoxComponent")], "hidden"),
      actor("visible", [
        component("disabled", "2DOverlayBoxComponent", { enabled: false }),
        component("disabled-scroll", "2DScrollBoxComponent", {}, "disabled"),
        component("hidden", "2DOverlayBoxComponent", { visibility: "collapsed" }),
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
    const surface = component("surface", "2DTextureComponent", { textureGuid: "icon", paddingLeft: 400 });
    surface.transform!.position = [400, 200, 0];
    // A Focus Target is never slotted, so it keeps its authored place under the surface.
    const child = component("child", "2DFocusTargetComponent", {}, "surface");
    child.transform!.position = [100, 100, 0];
    const source = [actor("standalone", [surface, child])];
    source[0]!.transform.position = [500, 100, 0];
    const before = structuredClone(source);
    const result = resolveOverlayLayout(source, { includeUnmanagedBounds: true, textureSize: () => ({ width: 200, height: 100 }) });
    expect(result.entries.get("standalone/surface")!.rect).toEqual({ x: 900, y: 300, width: 200, height: 100 });
    // A Focus Target draws nothing: its rectangle is a 2D Button's 100 px square, which its scale sizes.
    expect(result.entries.get("standalone/child")!.rect).toEqual({ x: 1000, y: 400, width: 100, height: 100 });
    expect(result.actors).toBe(source);
    expect(source).toEqual(before);
  });

  it("applies a root box's padding once without mutating authored data", () => {
    const fill = { horizontalAlignment: "fill", verticalAlignment: "fill" };
    const source = [actor("root", [
      component("box", "2DOverlayBoxComponent", { width: 1000, height: 800, paddingLeft: 100, paddingRight: 100, paddingTop: 100, paddingBottom: 100 }),
      component("content", "2DMaterialComponent", { layoutSlot: fill }, "box"),
      component("focus", "2DFocusTargetComponent", {}, "box"),
      component("button", "2DButtonComponent", {}, "box"),
    ])];
    const before = structuredClone(source);
    const result = resolveOverlayLayout(source);
    expect(result.entries.get("root/box")!.rect).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
    expect(result.entries.get("root/content")!.rect).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    expect(result.actors[0]!.components.find(c => c.id === "content")!.transform!.scale).toEqual([8, 6, 1]);
    expect(source).toEqual(before);
  });

  it.each([[undefined, true], ["hitTestInvisible", true], ["hidden", false], ["collapsed", false]])("clips by a 2D Mask of Visibility %s, its own or its helper actor's: %s", (visibility, clips) => {
    const clip = (helper: Partial<SerializedActor>, mask: Record<string, unknown>) => resolveOverlayLayout([
      actor("root", [component("image", "2DMaterialComponent")]),
      { ...actor("helper", [component("mask", "2DMaskComponent", { width: 50, height: 60, ...mask })], "root"), ...helper },
    ]).entries.get("root/image")!.clip;
    const shape = clips ? expect.objectContaining({ width: 50, height: 60 }) : null;
    expect([clip({ visibility } as Partial<SerializedActor>, {}), clip({}, { visibility })]).toEqual([shape, shape]);
  });

  it("keeps interaction-only sibling components and helper actors out of a box's flow", () => {
    const source = [
      actor("root", [component("column", "2DVerticalBoxComponent", { width: 400, height: 800, gap: 100 }), component("focus", "2DFocusTargetComponent", {}, "column")]),
      actor("first", [component("surface", "2DMaterialComponent"), component("button", "2DButtonComponent"), component("focus", "2DFocusTargetComponent")], "root"),
      actor("helper", [component("focus", "2DFocusTargetComponent"), component("mask", "2DMaskComponent")], "root"),
      actor("second", [component("surface", "2DMaterialComponent")], "root"),
    ];
    const result = resolveOverlayLayout(source);
    // A stack's children fill its cross axis by default.
    expect(result.entries.get("first")!.rect).toEqual({ x: 0, y: 350, width: 400, height: 100 });
    expect(result.entries.get("second")!.rect).toEqual({ x: 0, y: 150, width: 400, height: 100 });
  });


  it("stacks a Scroll Box's content from its start, reports the viewport and clamps scroll to the content", () => {
    const root = actor("root", [
      component("scroll", "2DScrollBoxComponent", { width: 400, height: 400, paddingTop: 100, scrollY: 9900 }),
      component("one", "2DMaterialComponent", { layoutSlot: { horizontalAlignment: "left" } }, "scroll"),
      component("two", "2DMaterialComponent", {}, "scroll"),
    ]);
    root.components[1]!.transform!.scale = [2, 3, 1];
    root.components[2]!.transform!.scale = [2, 3, 1];
    const result = resolveOverlayLayout([root]);
    // Content 6 high in a 3 high viewport: scrolled by the most it can, 3.
    expect(result.entries.get("root/scroll")!.scroll).toMatchObject({ y: 300, maxY: 300, viewport: { x: 0, y: -50, width: 400, height: 300 } });
    expect(rect(result, "root/one")).toEqual({ x: -100, y: 250, width: 200, height: 300 });
    expect(rect(result, "root/two")).toEqual({ x: 0, y: -50, width: 400, height: 300 });
    expect(result.entries.get("root/one")!.clip).toEqual({ x: 0, y: -50, width: 400, height: 300 });
    expect(result.entries.get("root/two")!.scrollAncestors).toEqual([overlayLayoutKey("root", "scroll")]);
  });

  it("measures content boxes in child order and reflows when children become hidden", () => {
    const root = actor("root", [component("row", "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content", gap: 50 }), component("a", "2DMaterialComponent", {}, "row"), component("b", "2DMaterialComponent", { visibility: "collapsed" }, "row"), component("c", "2DMaterialComponent", {}, "row")]);
    const result = resolveOverlayLayout([root]);
    // Two 100-pixel materials and one 50-pixel gap; the hidden one takes no room.
    expect(result.entries.get("root/row")!.rect.width).toBe(250);
    expect(result.entries.get("root/a")!.rect.x).toBe(-75);
    expect(result.entries.get("root/c")!.rect.x).toBe(75);
  });

  it("uses authored texture pixels, and a slotted text's lines rather than its Wrap Width and Wrap Height, for desired dimensions", () => {
    const root = actor("root", [component("row", "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content" }),
      component("texture", "2DTextureComponent", { textureGuid: "image" }, "row"),
      component("text", "2DTextComponent", label("ab", { wrapWidth: 200, wrapHeight: 50, layoutSlot: { verticalAlignment: "top" } }), "row")]);
    const result = resolveOverlayLayout([root], { ...measured, textureSize: () => ({ width: 300, height: 100 }) });
    expect(result.entries.get("root/row")!.rect).toMatchObject({ width: 340, height: 100 });
    expect(rect(result, "root/text")).toEqual({ x: 150, y: 33.5, width: 40, height: 33 });
    // Its slot lays it out: it draws its lines unwrapped in a box as high as they are.
    expect(laid(result, "root").components.find(c => c.id === "text")!.properties).toMatchObject({ wrapWidth: 0, wrapHeight: 0 });
  });
});

describe("desired sizes", () => {
  const desired = (classId: string, properties: Record<string, unknown>, options = {}) => {
    const holder = actor("holder", [component("box", "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content" }), component("item", classId, { ...properties, layoutSlot: { verticalAlignment: "top" } }, "box")]);
    return rounded(resolveOverlayLayout([holder], { ...options }).entries.get("holder/item")!.rect);
  };

  it("measures text with the same glyph layout the renderer draws, single-line without a wrap width", () => {
    const properties = label("ab cd\nefg");
    const layout = layoutText2DComponent(properties, { rich: false, source });
    // Line one: four 20 px glyphs and a 12.8 px space; line two: three glyphs; two 33 px lines.
    expect([round(layout.width), round(layout.height)]).toEqual([92.8, 66]);
    expect(desired("2DTextComponent", properties, { text: { source } })).toMatchObject({ width: 92.8, height: 66 });
  });

  it("measures rich text by its visible content and inline images, not its markup", () => {
    const properties = label("[b]Hi[/b]\n[size=64]W[/size][img=icon size=16]");
    const layout = layoutText2DComponent(properties, { rich: true, source });
    expect(desired("2DRichTextComponent", properties, { text: { source } })).toMatchObject({ width: round(layout.width), height: round(layout.height) });
    // Line two: a 64 px W (40 px advance) and a 16 px image; it is the wider line.
    expect(round(layout.width)).toBe(56);
  });

  it.each([
    ["a UI control's Width and Height", "2DSliderComponent", { width: 200, height: 50 }, [200, 50]],
    ["a Joystick's radius as a square", "2DJoystickComponent", { radius: 75 }, [150, 150]],
    ["a Painter's Width and Height", "2DPainterComponent", { width: 300, height: 100 }, [300, 100]],
    ["a Spacer's Width and Height", "2DSpacerComponent", { width: 50, height: 25 }, [50, 25]],
  ] as const)("reports %s", (_name, classId, properties, [width, height]) => {
    expect(desired(classId, properties)).toMatchObject({ width, height });
  });

  it("reports an image-like visual's scale as its size, a Texture's pixels times it, and a Material's scale", () => {
    const holder = actor("holder", [component("box", "2DOverlayBoxComponent", { widthMode: "content", heightMode: "content" }), component("material", "2DMaterialComponent", { layoutSlot: { horizontalAlignment: "left" } }, "box"), component("texture", "2DTextureComponent", { textureGuid: "t", layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" } }, "box")]);
    holder.components[1]!.transform!.scale = [3, 2, 1];
    holder.components[2]!.transform!.scale = [0.5, 0.5, 1];
    const result = resolveOverlayLayout([holder], { textureSize: () => ({ width: 200, height: 100 }) });
    expect(result.entries.get("holder/box")!.rect).toMatchObject({ width: 300, height: 200 });
    expect(rect(result, "holder/texture")).toEqual({ x: 0, y: 0, width: 100, height: 50 });
  });

  it.each([["2DBackgroundBlurComponent", {}], ["2DPostProcessingPanelComponent", {}], ["2DPostProcessingPanelComponent", { enabled: false }]])(
    "gives a %s (%o) in a stack a cell, as a component holding another and as an empty actor with a Min Height", (classId, properties) => {
      const left = { layoutSlot: { horizontalAlignment: "left" } };
      const result = resolveOverlayLayout([
        actor("root", [component("column", "2DVerticalBoxComponent", { width: 400, height: 600 }), component("bar", "2DSliderComponent", { width: 200, height: 40, ...left }, "column"),
          component("panel", classId, { ...properties, ...left }, "column"), component("inside", "2DSliderComponent", { width: 100, height: 60 }, "panel")]),
        actor("empty", [component("effect", classId, { ...properties, layoutSize: { minHeight: 200 } })], "root"),
        actor("last", [component("text", "2DSliderComponent", { width: 200, height: 40 })], "root"),
      ]);
      expect(["root/bar", "root/panel", "root/inside", "empty", "last"].map((key) => { const { y, height } = rect(result, key); return [y, height]; })).toEqual([[280, 40], [230, 60], [230, 60], [100, 200], [-20, 40]]);
      expect(result.entries.get("root/inside")!.interactive).toBe(true);
    });

  it.each(["2DSliderComponent", "2DJoystickComponent"])("keeps a %s in its cell, sized by its slot and by Size to Content, with Enabled off", (classId) => {
    const column = (enabled: boolean) => resolveOverlayLayout([
      actor("column", [component("box", "2DVerticalBoxComponent", { width: 400, height: 400 })]),
      ...["first", "second", "third"].map((id) => actor(id, [component("control", classId, { width: 200, height: 40, radius: 20, ...(id === "second" ? { enabled } : {}) })], "column")),
      { ...actor("panel", [component("surface", "2DPanelComponent")]), layoutContainer: { sizeToContent: true } }, actor("held", [component("control", classId, { width: 200, height: 40, radius: 20, enabled })], "panel"),
    ]);
    for (const id of ["first", "second", "third", "panel", "held"]) expect([id, rect(column(false), id)]).toEqual([id, rect(column(true), id)]);
    expect(column(false).entries.get("second/control")!.interactive).toBe(false);
  });

  it.each([
    ["2DVirtualizedListComponent", {}, [600, 400]], ["2DVirtualizedGridComponent", {}, [600, 400]],
    ["2DScrollBoxComponent", { scrollAxis: "both" }, [600, 400]], ["2DScrollBoxComponent", { scrollAxis: "vertical" }, [50, 400]],
  ] as const)("grows a %s (%o) with its actor's scale on each side its content never sizes, whatever mode is stored", (classId, properties, [width, height]) => {
    const holder = actor("holder", [component("box", classId, { width: 300, height: 200, widthMode: "content", heightMode: "content", ...properties }), component("item", "2DPainterComponent", { width: 50, height: 60 }, "box")]);
    holder.transform = { ...holder.transform, scale: [2, 2, 1] };
    const result = rect(resolveOverlayLayout([holder]), "holder/box");
    expect([result.width, result.height]).toEqual([width, height]);
  });

  it.each(["2DPanelComponent", "2DButtonComponent", "2DBackgroundBlurComponent", "2DPostProcessingPanelComponent"])(
    "reports a slotted %s as its Padding alone when empty, whatever its scale or Size to Content", (classId) => {
      for (const sizeToContent of [false, true]) {
        const container = { paddingLeft: 20, paddingTop: 5, paddingRight: 20, paddingBottom: 5, ...(sizeToContent ? { sizeToContent } : {}) };
        const holder = actor("holder", [component("box", "2DOverlayBoxComponent", { widthMode: "content", heightMode: "content" }),
          component("item", classId, { layoutContainer: container }, "box")]);
        holder.components[1]!.transform!.scale = [3, 2, 1];
        const result = resolveOverlayLayout([holder]);
        expect(rect(result, "holder/item")).toEqual({ x: 0, y: 0, width: 40, height: 10 });
        expect(result.naturalSizes.get("holder/item")).toEqual([0, 0]);
        expect(result.contentSized.has("holder/item")).toBe(false);
      }
      // No Padding: an empty one asks for nothing, as an empty Border.
      const bare = actor("holder", [component("box", "2DOverlayBoxComponent", { widthMode: "content", heightMode: "content" }), component("item", classId, {}, "box")]);
      bare.components[1]!.transform!.scale = [3, 2, 1];
      expect(resolveOverlayLayout([bare]).entries.get("holder/box")!.rect).toMatchObject({ width: 0, height: 0 });
    });
});

describe("pixel layout values", () => {
  it("stores slot Padding under the padding keys and ignores margin keys", () => {
    expect(normalizeOverlayLayoutSlot({ paddingLeft: 12, paddingBottom: 4, marginTop: 8 })).toEqual({ paddingLeft: 12, paddingBottom: 4 });
    expect(normalizeOverlayLayoutSlot({ marginLeft: 5, marginTop: 5, marginRight: 5, marginBottom: 5 })).toBeUndefined();
    const panel = actor("panel", [component("surface", "2DPanelComponent")]);
    panel.transform.scale = [4, 2, 1];
    const child = { ...actor("child", [component("visual", "2DMaterialComponent")], "panel"), layoutSlot: { horizontalAlignment: "fill" as const, marginLeft: 100 } };
    expect(rect(resolveOverlayLayout([panel, child]), "child/visual")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });

  it("lays box sizes, box and slot Padding and Size Limits out in pixels", () => {
    // A 400 × 200 px box with 40 px of Padding on the left; its Fill child keeps 20 px of slot Padding on its left and a
    // Max Height of 60 px.
    const source = [actor("root", [
      component("box", "2DOverlayBoxComponent", { width: 400, height: 200, paddingLeft: 40 }),
      component("child", "2DMaterialComponent", { layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill", paddingLeft: 20 }, layoutSize: { maxHeight: 60 } }, "box"),
    ])];
    const result = resolveOverlayLayout(source);
    expect(rect(result, "root/box")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(rect(result, "root/child")).toEqual({ x: 30, y: 0, width: 340, height: 60 });
  });

  it("insets a panel's children by its container Padding in pixels", () => {
    // A panel's own size is its scale over a 100 px square; its container Padding of 50 px on top.
    const panel = actor("panel", [component("surface", "2DPanelComponent", { layoutContainer: { paddingTop: 50 } })]);
    panel.transform.scale = [4, 2, 1];
    const child = actor("child", [component("visual", "2DMaterialComponent")], "panel");
    expect(rect(resolveOverlayLayout([panel, child]), "child/visual")).toEqual({ x: 0, y: -25, width: 400, height: 150 });
  });

  it("gives an actor and its root visual one Content Padding, the visual's, for child actors and child components alike", () => {
    // A 400 × 200 px panel padded 50 px on top: a child actor and a child component both fill the same inset cell.
    const panel = actor("panel", [component("surface", "2DPanelComponent", { layoutContainer: { paddingTop: 50 } }),
      component("inner", "2DMaterialComponent", {}, "surface")]);
    panel.transform.scale = [4, 2, 1];
    const child = actor("child", [component("visual", "2DMaterialComponent")], "panel");
    const result = resolveOverlayLayout([panel, child]);
    expect(rect(result, "child/visual")).toEqual({ x: 0, y: -25, width: 400, height: 150 });
    expect(rect(result, "panel/inner")).toEqual({ x: 0, y: -25, width: 400, height: 150 });
    // A padding stored in the actor's own block is no second setting: it is not read.
    const stale = { ...panel, layoutContainer: { paddingTop: 80, paddingLeft: 40 } };
    expect(rect(resolveOverlayLayout([stale, child]), "child/visual")).toEqual({ x: 0, y: -25, width: 400, height: 150 });
  });

  it("measures controls, Painters, Joysticks and Spacers in pixels and writes their Fill sizes back in pixels", () => {
    const free = resolveOverlayLayout([actor("free", [component("slider", "2DSliderComponent", { width: 200, height: 50 })])], { includeUnmanagedBounds: true });
    expect(rect(free, "free/slider")).toMatchObject({ width: 200, height: 50 });
    // A 400 × 200 px panel (its scale) gives each Fill child its whole rectangle.
    const holder = (child: SerializedComponent) => {
      const panel = actor("panel", [component("surface", "2DPanelComponent")]);
      panel.transform.scale = [4, 2, 1];
      return [panel, { ...actor("child", [child], "panel"), layoutSlot: { horizontalAlignment: "fill" as const, verticalAlignment: "fill" as const } }];
    };
    const written = (child: SerializedComponent) => laid(resolveOverlayLayout(holder(child)), "child").components[0]!.properties;
    expect(written(component("c", "2DSliderComponent", { width: 10, height: 10 }))).toMatchObject({ width: 400, height: 200 });
    expect(written(component("c", "2DPainterComponent", { width: 10, height: 10 }))).toMatchObject({ width: 400, height: 200 });
    expect(written(component("c", "2DJoystickComponent", { radius: 10 })).radius).toBe(100);
    const spacer = resolveOverlayLayout([actor("s", [component("gap", "2DSpacerComponent", { width: 50, height: 25 })])], { includeUnmanagedBounds: true });
    expect(rect(spacer, "s/gap")).toMatchObject({ width: 50, height: 25 });
  });
});

describe("slot schemas", () => {
  it("gives stack children Fill on both axes and Auto size, and single-cell children their parent's default, as Unreal's slots", () => {
    const stack = overlaySlotSchemaForComponent({ classId: "2DVerticalBoxComponent" });
    expect(resolveOverlaySlot(undefined, stack)).toEqual({ horizontalAlignment: "fill", verticalAlignment: "fill", paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, size: "auto", fillWeight: 1,
      fillEmptySpace: false, row: 0, column: 0, rowSpan: 1, columnSpan: 1 });
    expect(stack).toMatchObject({ kind: "stack", axis: "vertical" });
    expect(overlaySlotSchemaForComponent({ classId: "2DScrollBoxComponent", properties: { scrollAxis: "horizontal" } })).toMatchObject({ kind: "stack", axis: "horizontal", defaults: { horizontalAlignment: "fill", verticalAlignment: "fill" } });
    const cells: Array<[string, string, string]> = [
      ["2DOverlayBoxComponent", "left", "top"],
      ["2DPanelComponent", "fill", "fill"], ["2DTextureComponent", "fill", "fill"], ["2DMaterialComponent", "fill", "fill"],
      ["2DBackgroundBlurComponent", "fill", "fill"], ["2DPostProcessingPanelComponent", "fill", "fill"],
      ["2DButtonComponent", "center", "center"], ["2DSliderComponent", "center", "center"],
      ["2DSizeBoxComponent", "fill", "fill"], ["2DSafeAreaComponent", "fill", "fill"],
      ["2DScaleBoxComponent", "center", "center"], ["2DMaskPanelComponent", "center", "center"],
    ];
    for (const [classId, horizontalAlignment, verticalAlignment] of cells) {
      const schema = overlaySlotSchemaForComponent({ classId });
      expect(schema.kind).toBe("cell");
      expect(resolveOverlaySlot(undefined, schema), classId).toMatchObject({ horizontalAlignment, verticalAlignment });
    }
    // A panel beside a 2D Button is a button: its children are centred.
    expect(overlaySlotSchemaForComponent({ classId: "2DPanelComponent" }, [{ classId: "2DPanelComponent" }, { classId: "2DButtonComponent" }]).defaults)
      .toMatchObject({ horizontalAlignment: "center", verticalAlignment: "center" });
    expect(overlaySlotSchemaForComponent({ classId: "2DVirtualizedListComponent" }).kind).toBe("generated");
  });

  it("gives an actor without a root box Center for a 2D Button (beside a panel too), Fill for a panel-like visual, else Center", () => {
    const actorDefaults = (...classIds: string[]) => overlaySlotSchema({ components: classIds.map((classId) => ({ classId, parentId: null })) }).defaults;
    expect(actorDefaults("2DButtonComponent")).toMatchObject({ horizontalAlignment: "center", verticalAlignment: "center" });
    expect(actorDefaults("2DPanelComponent", "2DButtonComponent")).toMatchObject({ horizontalAlignment: "center", verticalAlignment: "center" });
    expect(actorDefaults("2DPanelComponent")).toMatchObject({ horizontalAlignment: "fill", verticalAlignment: "fill" });
    expect(actorDefaults("2DTextureComponent")).toMatchObject({ horizontalAlignment: "fill", verticalAlignment: "fill" });
    expect(actorDefaults("2DSliderComponent")).toMatchObject({ horizontalAlignment: "center", verticalAlignment: "center" });
    expect(actorDefaults("2DOverlayBoxComponent")).toMatchObject({ horizontalAlignment: "left", verticalAlignment: "top" });
  });

  it("keeps stored fields over the parent's defaults and ignores Size and Fill Weight outside a stack", () => {
    const stored = { horizontalAlignment: "left", size: "fill", fillWeight: 3, paddingTop: 200 };
    expect(resolveOverlaySlot(stored, overlaySlotSchemaForComponent({ classId: "2DHorizontalBoxComponent" }))).toMatchObject({ horizontalAlignment: "left", verticalAlignment: "fill", size: "fill", fillWeight: 3, paddingTop: 200 });
    expect(resolveOverlaySlot(stored, overlaySlotSchemaForComponent({ classId: "2DButtonComponent" }))).toMatchObject({ horizontalAlignment: "left", verticalAlignment: "center", size: "auto", fillWeight: 1, paddingTop: 200 });
    // An actor parent takes its root box's schema.
    expect(overlaySlotSchema({ components: [{ classId: "2DHorizontalBoxComponent", parentId: null }] }).kind).toBe("stack");
    expect(overlaySlotSchema({ components: [{ classId: "2DPanelComponent", parentId: null }] }).kind).toBe("cell");
  });
});

describe("panel box slot schemas", () => {
  it("gives Wrap Box and Grid Panel children Fill alignments, and Uniform Grid children Left / Top", () => {
    const wrap = overlaySlotSchemaForComponent({ classId: "2DWrapBoxComponent" });
    expect(wrap).toMatchObject({ kind: "wrap", axis: "horizontal" });
    expect(overlaySlotSchemaForComponent({ classId: "2DWrapBoxComponent", properties: { orientation: "vertical" } })).toMatchObject({ kind: "wrap", axis: "vertical" });
    expect(resolveOverlaySlot(undefined, wrap)).toMatchObject({ horizontalAlignment: "fill", verticalAlignment: "fill", fillEmptySpace: false });
    for (const [classId, kind, horizontalAlignment, verticalAlignment] of [["2DUniformGridComponent", "uniformGrid", "left", "top"], ["2DGridPanelComponent", "grid", "fill", "fill"]] as const) {
      const schema = overlaySlotSchemaForComponent({ classId });
      expect(schema.kind).toBe(kind);
      expect(resolveOverlaySlot(undefined, schema)).toMatchObject({ horizontalAlignment, verticalAlignment, row: 0, column: 0, rowSpan: 1, columnSpan: 1 });
    }
  });

  it("applies each slot field only under the parent that has it", () => {
    const stored = { size: "fill", fillWeight: 2, fillEmptySpace: true, row: 2, column: 3, rowSpan: 2, columnSpan: 4 };
    const of = (classId: string) => resolveOverlaySlot(stored, overlaySlotSchemaForComponent({ classId }));
    expect(of("2DGridPanelComponent")).toMatchObject({ size: "auto", fillWeight: 1, fillEmptySpace: false, row: 2, column: 3, rowSpan: 2, columnSpan: 4 });
    expect(of("2DUniformGridComponent")).toMatchObject({ fillEmptySpace: false, row: 2, column: 3, rowSpan: 1, columnSpan: 1 });
    expect(of("2DWrapBoxComponent")).toMatchObject({ size: "auto", fillEmptySpace: true, row: 0, column: 0 });
    expect(of("2DVerticalBoxComponent")).toMatchObject({ size: "fill", fillWeight: 2, fillEmptySpace: false, row: 0, rowSpan: 1 });
  });

  it("stores whole grid indices and spans of at least one, leaving out the defaults", () => {
    expect(normalizeOverlayLayoutSlot({ row: 1.7, column: -2, rowSpan: 0, columnSpan: 2.2, fillEmptySpace: false })).toEqual({ row: 1, columnSpan: 2 });
    expect(normalizeOverlayLayoutSlot({ row: 0, column: 0, rowSpan: 1, columnSpan: 1 })).toBeUndefined();
  });
});

describe("stacks", () => {
  const surface = (id: string, scale: [number, number], slot: Record<string, unknown> = {}) => {
    const entry = component(id, "2DMaterialComponent", { layoutSlot: slot }, "row");
    entry.transform!.scale = [scale[0], scale[1], 1];
    return entry;
  };

  it("gives Auto children their desired size and shares the rest among Fill children by weight, after slot padding and gaps", () => {
    const row = actor("r", [component("row", "2DHorizontalBoxComponent", { width: 1200, height: 200, gap: 100 }),
      surface("auto", [2, 1], { paddingLeft: 50, verticalAlignment: "center" }),
      surface("one", [1, 1], { size: "fill" }),
      surface("three", [1, 1], { size: "fill", fillWeight: 3, paddingRight: 100 })]);
    const result = resolveOverlayLayout([row]);
    // 12 - (2 + 0.5) - 1 (padding) - 2 (gaps) = 6.5 shared 1 : 3.
    expect(rect(result, "r/auto")).toEqual({ x: -450, y: 0, width: 200, height: 100 });
    expect(rect(result, "r/one")).toEqual({ x: -168.75, y: 0, width: 162.5, height: 200 });
    expect(rect(result, "r/three")).toEqual({ x: 256.25, y: 0, width: 487.5, height: 200 });
  });

  it("keeps a Fill child's main-axis alignment inside its cell and lines Auto children up from the start", () => {
    const row = actor("r", [component("row", "2DHorizontalBoxComponent", { width: 1000, height: 200 }),
      surface("first", [1, 1]), surface("rest", [2, 1], { size: "fill", horizontalAlignment: "right", verticalAlignment: "bottom" })]);
    const result = resolveOverlayLayout([row]);
    expect(rect(result, "r/first")).toEqual({ x: -450, y: 0, width: 100, height: 200 });
    expect(rect(result, "r/rest")).toEqual({ x: 400, y: -50, width: 200, height: 100 });
  });

  it("gives Fill children of a content-sized box their desired size", () => {
    const row = actor("r", [component("row", "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content", gap: 50 }),
      surface("a", [1, 1], { size: "fill" }), surface("b", [3, 2], { size: "fill", fillWeight: 5 })]);
    const result = resolveOverlayLayout([row]);
    expect(result.entries.get("r/row")!.rect).toMatchObject({ width: 450, height: 200 });
    expect(rect(result, "r/a")).toEqual({ x: -175, y: 0, width: 100, height: 200 });
    expect(rect(result, "r/b")).toEqual({ x: 75, y: 0, width: 300, height: 200 });
  });

  it("lays a vertical stack out at its children's heights for the width each is given (height-for-width)", () => {
    const column = actor("c", [component("column", "2DVerticalBoxComponent", { width: 60, heightMode: "content" }),
      component("text", "2DTextComponent", label("ab cd"), "column"),
      component("after", "2DMaterialComponent", {}, "column")]);
    const result = resolveOverlayLayout([column], measured);
    // "ab cd" is 92.8 wide: at 60 it breaks before "c" into two 33 px lines, "ab " and "cd".
    expect(laid(result, "c").components.find(c => c.id === "text")!.properties.wrapWidth).toBeCloseTo(60);
    expect(rect(result, "c/text")).toEqual({ x: 0, y: 50, width: 60, height: 66 });
    expect(result.entries.get("c/column")!.rect.height).toBeCloseTo(166);
    expect(rect(result, "c/after")).toEqual({ x: 0, y: -33, width: 60, height: 100 });
  });
});

describe("layer pixels", () => {
  it("lands content authored in pixels at those pixels of a 320 × 180 canvas", () => {
    const at = (x: number, y: number, scale = 1) => ({ ...identitySerializedTransform(), position: [x, y, 0] as [number, number, number], scale: [scale, scale, 1] as [number, number, number] });
    const box = { ...actor("box", [component("column", "2DVerticalBoxComponent", { width: 120, height: 60 })]), transform: at(-100, 40) };
    const button = { ...actor("button", [component("surface", "2DPanelComponent"), component("press", "2DButtonComponent")]), transform: at(50, -30, 0.4) };
    const text = { ...actor("text", [component("label", "2DTextComponent", label("ab"))]), transform: at(100, 60) };
    const result = resolveOverlayLayout([box, button, text], measured);
    // Layer (x, y) is canvas pixel (160 + x, 90 - y): one layer unit is one pixel of the canvas.
    const canvasPixel = (key: string) => {
      const { x, y, width, height } = rect(result, key);
      return { left: 160 + x - width / 2, top: 90 - y - height / 2, width, height };
    };
    expect(canvasPixel("box/column")).toEqual({ left: 0, top: 20, width: 120, height: 60 });
    // Scale 0.4 of the 100 px surface: a 40 px square.
    expect(canvasPixel("button/surface")).toEqual({ left: 190, top: 100, width: 40, height: 40 });
    // Two 20 px glyphs on one 33 px line.
    expect(canvasPixel("text/label")).toEqual({ left: 240, top: 13.5, width: 40, height: 33 });
  });
});

describe("size limits", () => {
  it("clamps desired and arranged sizes: Max wins over Fill, Min over Max", () => {
    const column = actor("c", [component("column", "2DVerticalBoxComponent", { width: 1000, height: 1000 }),
      component("capped", "2DMaterialComponent", { layoutSize: { maxWidth: 400 } }, "column"),
      component("floored", "2DMaterialComponent", { layoutSize: { minHeight: 300 } }, "column"),
      component("conflict", "2DMaterialComponent", { layoutSize: { minWidth: 600, maxWidth: 200 }, layoutSlot: { horizontalAlignment: "left" } }, "column")]);
    const result = resolveOverlayLayout([column]);
    // A Fill child capped narrower than its cell stays centred in it.
    expect(rect(result, "c/capped")).toEqual({ x: 0, y: 450, width: 400, height: 100 });
    expect(rect(result, "c/floored")).toEqual({ x: 0, y: 250, width: 1000, height: 300 });
    expect(rect(result, "c/conflict")).toEqual({ x: -200, y: 50, width: 600, height: 100 });
  });

  it("limits a Size to Content visual's size and an actor's", () => {
    const panel = actor("panel", [component("surface", "2DPanelComponent")]);
    panel.layoutContainer = { sizeToContent: true };
    panel.layoutSize = { maxWidth: 100 };
    const child = actor("child", [component("visual", "2DMaterialComponent")], "panel");
    child.transform.scale = [3, 0.5, 1];
    const result = resolveOverlayLayout([panel, child]);
    expect(rect(result, "panel/surface")).toEqual({ x: 0, y: 0, width: 100, height: 50 });
  });
});

describe("slotted children", () => {
  const panel = (id: string, scale: [number, number], extra: Partial<SerializedActor> = {}, parentId: string | null = null) => {
    const entry = actor(id, [component("panel", "2DPanelComponent")], parentId);
    entry.transform.position = [1000, 0, 0];
    entry.transform.scale = [scale[0], scale[1], 1];
    return Object.assign(entry, extra);
  };
  /** A 2D Button actor (no surface of its own beside it) at 1000, 0. */
  const button = (id: string, scale: [number, number]) => {
    const entry = actor(id, [component("hit", "2DButtonComponent")]);
    entry.transform.position = [1000, 0, 0];
    entry.transform.scale = [scale[0], scale[1], 1];
    return entry;
  };
  // "abcde": a 100 × 33 px text (`measured`).
  const text = (id: string, parentId: string, extra: Partial<SerializedActor> = {}) => {
    const entry = actor(id, [component("text", "2DTextComponent", label("abcde"))], parentId);
    entry.transform.position = [300, 300, -2];
    return Object.assign(entry, extra);
  };

  it("centres a 2D Button's child by default, ignoring its authored position, and cancels the parent's scale", () => {
    const source = [button("button", [4, 2]), text("label", "button")];
    const before = structuredClone(source);
    const result = resolveOverlayLayout(source, measured);
    expect(rect(result, "label/text")).toEqual({ x: 1000, y: 0, width: 100, height: 33 });
    expect(laid(result, "label").transform).toMatchObject({ position: [0, 0, -2], scale: [0.25, 0.5, 1] });
    expect(source).toEqual(before);
  });

  it("fills a 2D Panel with its child by default", () => {
    const result = resolveOverlayLayout([panel("frame", [4, 2]), text("label", "frame")], measured);
    expect(rect(result, "label/text")).toEqual({ x: 1000, y: 0, width: 400, height: 200 });
    expect(laid(result, "label").components[0]!.properties).toMatchObject({ wrapWidth: 400, wrapHeight: 200 });
  });

  it.each([
    ["left", "top", -150, 83.5],
    ["center", "center", 0, 0],
    ["right", "bottom", 150, -83.5],
  ] as const)("aligns %s / %s inside the parent rectangle", (horizontalAlignment, verticalAlignment, x, y) => {
    const result = resolveOverlayLayout([panel("button", [4, 2]), text("label", "button", { layoutSlot: { horizontalAlignment, verticalAlignment } })], measured);
    expect(rect(result, "label/text")).toEqual({ x: 1000 + x, y, width: 100, height: 33 });
  });

  it("insets the alignment by the child's slot padding and the parent's container padding, given in pixels", () => {
    const padded = panel("button", [4, 2]);
    padded.components[0]!.properties.layoutContainer = { paddingRight: 25, paddingTop: 10 };
    const source = [padded,
      text("label", "button", { layoutSlot: { horizontalAlignment: "right", verticalAlignment: "top", paddingRight: 10, paddingTop: 20 } })];
    const box = resolveOverlayLayout(source, measured).entries.get("label/text")!.rect;
    expect(box.x).toBeCloseTo(1000 + 200 - 25 - 10 - 50);
    expect(box.y).toBeCloseTo(100 - 10 - 20 - 16.5);
  });

  it("keeps a child's own size whatever the parent's scale, follows the parent's rotation and never turns or shears", () => {
    const parent = panel("button", [8, 1]);
    parent.transform.rotation = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    const child = text("label", "button", { layoutSlot: { horizontalAlignment: "right", verticalAlignment: "center" } });
    // Its own rotation is a Render Transform's job, never layout's.
    child.transform.rotation = [0, 0, Math.sin(Math.PI / 12), Math.cos(Math.PI / 12)];
    const result = resolveOverlayLayout([parent, child], measured);
    // Turned a quarter: the parent's right edge is 4 units up, and the text box stands across it.
    expect(rect(result, "label/text")).toEqual({ x: 1000, y: 350, width: 33, height: 100 });
    // Babylon composes a child as its scale, then its parent's scale and rotation: with no local rotation the
    // non-uniform parent scale cannot shear it.
    expect(laid(result, "label").transform.rotation).toEqual([0, 0, 0, 1]);
    expect(laid(result, "label").transform.scale.map(round)).toEqual([0.125, 1, 1]);
  });

  it("fills by resizing: a text box's wrap, a control's width and height and a panel's scale", () => {
    const fill = { horizontalAlignment: "fill" as const, verticalAlignment: "fill" as const, paddingLeft: 50, paddingRight: 50 };
    const slider = actor("slider", [component("control", "2DSliderComponent", { width: 200, height: 50 })], "button");
    // A placed panel has no size of its own: its Min Height gives it one.
    const inner = panel("inner", [1, 1], { layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "center" }, layoutSize: { minHeight: 100 } }, "button");
    const result = resolveOverlayLayout([panel("button", [4, 2]), text("label", "button", { layoutSlot: fill }), { ...slider, layoutSlot: fill }, inner], measured);
    const label = laid(result, "label");
    expect(label.components[0]!.properties).toMatchObject({ wrapWidth: 300, wrapHeight: 200 });
    expect(label.transform.scale).toEqual([0.25, 0.5, 1]);
    expect(result.entries.get("label/text")!.rect).toEqual({ x: 1000, y: 0, width: 300, height: 200 });
    expect(laid(result, "slider").components[0]!.properties).toMatchObject({ width: 300, height: 200 });
    expect(laid(result, "inner").components[0]!.properties).toMatchObject({ layoutDestWidth: 4, layoutDestHeight: 1 });
    expect(laid(result, "inner").transform.scale).toEqual([1, 0.5, 1]);
  });

  it("sets a Joystick's radius from the smaller side of a Fill cell rather than scaling it", () => {
    const stick = actor("stick", [component("joystick", "2DJoystickComponent", { radius: 50 })], "button");
    stick.layoutSlot = { horizontalAlignment: "fill", verticalAlignment: "fill" };
    const result = resolveOverlayLayout([panel("button", [4, 2]), stick]);
    expect(laid(result, "stick").components[0]!.properties.radius).toBe(100);
    expect(laid(result, "stick").transform.scale).toEqual([0.25, 0.5, 1]);
    expect(result.entries.get("stick/joystick")!.rect).toEqual({ x: 1000, y: 0, width: 200, height: 200 });
  });

  it("lets a stack allocate each cell while slot alignment and padding place the child", () => {
    const source = [
      actor("column", [component("box", "2DVerticalBoxComponent", { width: 400, height: 400 })]),
      text("default", "column"),
      text("left", "column", { layoutSlot: { horizontalAlignment: "left", paddingLeft: 25, paddingTop: 50 } }),
      text("rest", "column", { layoutSlot: { size: "fill" } }),
    ];
    const result = resolveOverlayLayout(source, measured);
    expect(rect(result, "default/text")).toEqual({ x: 0, y: 183.5, width: 400, height: 33 });
    expect(laid(result, "default").components[0]!.properties.wrapWidth).toBe(400);
    // Below the first 33 px line and its own 50 px top padding: its line's top is 83 down from the stack's top (200).
    expect(rect(result, "left/text")).toEqual({ x: -125, y: 100.5, width: 100, height: 33 });
    // The rest: 400 less two 33 px lines and the 50 px padding.
    expect(rect(result, "rest/text")).toEqual({ x: 0, y: -58, width: 400, height: 284 });
  });

  it("leaves the interaction-only button helper covering its parent", () => {
    const helper = actor("hit", [component("button", "2DButtonComponent")], "button");
    helper.transform.position = [20, 10, 0];
    const source = [panel("button", [4, 2]), helper,
      text("label", "button", { layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" } })];
    const result = resolveOverlayLayout(source, measured);
    expect(laid(result, "hit").transform.position).toEqual([20, 10, 0]);
    expect(rect(result, "label/text")).toEqual({ x: 1000, y: 0, width: 100, height: 33 });
  });

  it("slots a component under a slot-parent component of the same actor, keeping its own size in a scaled actor", () => {
    const caption = component("label", "2DTextComponent", label("abcde", { layoutSlot: { horizontalAlignment: "right", verticalAlignment: "top", paddingRight: 25 } }), "hit");
    caption.transform!.position = [300, 300, -0.1];
    const button = { ...actor("button", [component("hit", "2DButtonComponent", { layoutContainer: { paddingTop: 10 } }), caption]), transform: { position: [1000, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] } };
    const result = resolveOverlayLayout([button], measured);
    const laidOut = laid(result, "button").components.find(c => c.id === "label")!.transform!;
    expect(rect(result, "button/label")).toEqual({ x: 1125, y: 73.5, width: 100, height: 33 });
    expect(laidOut.position.map(round)).toEqual([31.25, 36.75, -0.1]);
    expect(laidOut.scale).toEqual([0.25, 0.5, 1]);
  });

  it("fills a slotted component by size and slots a box component's children like actors", () => {
    const panelActor = { ...actor("panel", [
      component("surface", "2DPanelComponent"),
      component("caption", "2DTextComponent", label("abcde", { wrapWidth: 100, layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "center", paddingLeft: 50, paddingRight: 50 } }), "surface"),
      component("column", "2DVerticalBoxComponent", { width: 200, height: 100, layoutSlot: { horizontalAlignment: "center", verticalAlignment: "bottom" } }, "surface"),
      component("row", "2DTextComponent", label("ab", { wrapWidth: 50, wrapHeight: 20 }), "column"),
    ]), transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] } };
    const result = resolveOverlayLayout([panelActor], measured);
    expect(laid(result, "panel").components.find(c => c.id === "caption")!.properties.wrapWidth).toBe(300);
    expect(rect(result, "panel/caption")).toEqual({ x: 0, y: 0, width: 300, height: 33 });
    expect(result.entries.get("panel/column")!.rect).toEqual({ x: 0, y: -50, width: 200, height: 100 });
    expect(rect(result, "panel/row")).toEqual({ x: 0, y: -16.5, width: 200, height: 33 });
  });

  it("slices every panel component for the size it draws, a second one in the actor included", () => {
    const owner = { ...actor("owner", [component("back", "2DPanelComponent"), component("inset", "2DPanelComponent", { layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "center", paddingLeft: 50, paddingRight: 50 }, layoutSize: { minHeight: 100 } }, "back")]),
      transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] } };
    const result = resolveOverlayLayout([owner]);
    const [back, inset] = laid(result, "owner").components;
    expect(back!.properties).toMatchObject({ layoutDestWidth: 4, layoutDestHeight: 2 });
    expect(inset!.properties).toMatchObject({ layoutDestWidth: 3, layoutDestHeight: 1 });
  });

  it("places a Prefab preview's stand-ins as their components are placed in an instance", () => {
    const slot = { horizontalAlignment: "left" as const, paddingLeft: 20 };
    const instance = { ...actor("button", [component("hit", "2DPanelComponent"), component("label", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50, layoutSlot: slot }, "hit")]),
      transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] } };
    const panelStandIn = createActor("hit", "hit", { classId: "2DPanelComponent", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] }, components: [component("hit", "2DPanelComponent")] });
    const labelStandIn = createActor("label", "label", { classId: "2DTextComponent", parentId: "hit", layoutSlot: slot, components: [component("label", "2DTextComponent", { wrapWidth: 100, wrapHeight: 50, layoutSlot: slot })] });
    expect(resolveOverlayLayout([panelStandIn, labelStandIn]).entries.get("label/label")!.rect)
      .toEqual(resolveOverlayLayout([instance]).entries.get("button/label")!.rect);
  });

  it("places children in an interaction-only button's rectangle, as a stand-in and as a component", () => {
    const corner = { horizontalAlignment: "right" as const, verticalAlignment: "top" as const };
    const scaled = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 2, 1] as [number, number, number] };
    const instance = { ...actor("button", [component("panel", "2DPanelComponent"), component("hit", "2DButtonComponent", {}, "panel"),
      component("label", "2DTextComponent", label("abcde", { layoutSlot: corner }), "hit")]), transform: scaled };
    const standIns = [
      createActor("panel", "panel", { classId: "2DPanelComponent", transform: scaled, components: [component("panel", "2DPanelComponent")] }),
      createActor("hit", "hit", { classId: "2DButtonComponent", parentId: "panel", components: [component("hit", "2DButtonComponent")] }),
      createActor("label", "label", { classId: "2DTextComponent", parentId: "hit", layoutSlot: corner, components: [component("label", "2DTextComponent", label("abcde"))] }),
    ];
    const expected = { x: 150, y: 83.5, width: 100, height: 33 };
    expect(rect(resolveOverlayLayout([instance], measured), "button/label")).toEqual(expected);
    expect(rect(resolveOverlayLayout(standIns, measured), "label/label")).toEqual(expected);
  });

  it("stacks the labelled buttons of a menu built in one Class, each its label and padding wide, in a Scroll Box too", () => {
    const pad = { paddingLeft: 24, paddingRight: 24, paddingTop: 10, paddingBottom: 10 };
    const buttons = ["Play", "Options", "Quit"].flatMap((name, index) => [
      component(`button-${index}`, "2DButtonComponent", { layoutContainer: pad }, "column"),
      component(`label-${index}`, "2DTextComponent", label(name), `button-${index}`),
    ]);
    const column = (properties: Record<string, unknown>, parent: string | null = null) => component("column", "2DVerticalBoxComponent", { heightMode: "content", gap: 8, ...properties }, parent);
    const rects = (result: ReturnType<typeof resolveOverlayLayout>) => buttons.map(({ id }) => { const { x, y, width, height } = rect(result, `menu/${id}`); return [x, y, width, height]; });
    // "Options" is 140 × 33 px, padded to 188 × 53, and the buttons are 8 px apart.
    expect(rects(resolveOverlayLayout([actor("menu", [column({ widthMode: "content" }), ...buttons])], measured)))
      .toEqual([[0, 61, 188, 53], [0, 61, 80, 33], [0, 0, 188, 53], [0, 0, 140, 33], [0, -61, 188, 53], [0, -61, 80, 33]]);
    // 175 px of buttons in a 110 px high Scroll Box: from its top, 65 px left to scroll.
    const scrolled = resolveOverlayLayout([actor("menu", [component("scroll", "2DScrollBoxComponent", { width: 260, height: 110 }), column({ widthMode: "fixed", width: 260 }, "scroll"), ...buttons])], measured);
    expect(rects(scrolled)).toEqual([[0, 28.5, 260, 53], [0, 28.5, 80, 33], [0, -32.5, 260, 53], [0, -32.5, 140, 33], [0, -93.5, 260, 53], [0, -93.5, 80, 33]]);
    expect(scrolled.entries.get("menu/scroll")!.scroll!.maxY).toBe(65);
  });

  describe("a Class whose first root element is sized to its content", () => {
    /** A panel holding "abcde" (100 × 33 px) and 10 px of padding: 120 × 53. */
    const card = (position: [number, number] = [0, 0]): SerializedComponent[] => {
      const quad = component("card", "2DPanelComponent", { layoutContainer: { sizeToContent: true, paddingLeft: 10, paddingRight: 10, paddingTop: 10, paddingBottom: 10 } });
      quad.transform!.position = [...position, 0];
      return [quad, component("text", "2DTextComponent", label("abcde"), "card")];
    };
    const slider = component("slider", "2DSliderComponent", { width: 400, height: 60 });
    slider.transform!.position = [50, -150, 0];

    it("keeps a second one at its own size and place, whatever scale its actor stores and in a box too", () => {
      const menu = actor("menu", [...card(), slider]);
      const free = resolveOverlayLayout([menu], measured);
      expect(["menu", "menu/card", "menu/text", "menu/slider"].map(key => rect(free, key))).toEqual([
        { x: 0, y: 0, width: 120, height: 53 }, { x: 0, y: 0, width: 120, height: 53 }, { x: 0, y: 0, width: 100, height: 33 }, { x: 50, y: -150, width: 400, height: 60 }]);
      const scaled = resolveOverlayLayout([{ ...menu, transform: { ...menu.transform, scale: [4, 2, 1] } }], measured);
      for (const [key, entry] of free.entries) expect(scaled.entries.get(key)!.rect, key).toEqual(entry.rect);
      const boxed = resolveOverlayLayout([actor("column", [component("box", "2DVerticalBoxComponent", { width: 500, height: 200 })]), { ...menu, parentId: "column" }], measured);
      expect(["menu/card", "menu/slider"].map(key => rect(boxed, key))).toEqual([{ x: 0, y: 73.5, width: 500, height: 53 }, { x: 50, y: -76.5, width: 400, height: 60 }]);
    });

    it("keeps that element where it is placed, whatever its content", () => {
      expect(rect(resolveOverlayLayout([actor("menu", card([40, -30]))], measured), "menu/card")).toEqual({ x: 40, y: -30, width: 120, height: 53 });
    });

    it("measures its size by itself, not by a larger 2D Button beside it", () => {
      const icon = [component("icon", "2DTextureComponent", { textureGuid: "small", layoutContainer: { sizeToContent: true } }), component("text", "2DTextComponent", label("abcde"), "icon"), component("hit", "2DButtonComponent")];
      const result = resolveOverlayLayout([actor("pressable", icon)], { ...measured, textureSize: () => ({ width: 50, height: 25 }) });
      expect(rect(result, "pressable/icon")).toEqual({ x: 0, y: 0, width: 100, height: 33 });
    });
  });

  it("gives a Class's root component its Size Limits, under the actor's own", () => {
    const card = actor("card", [component("quad", "2DPanelComponent", { layoutContainer: { sizeToContent: true }, layoutSize: { minWidth: 300, minHeight: 80 } }),
      component("text", "2DTextComponent", label("abcde"), "quad")]);
    expect(rect(resolveOverlayLayout([card], measured), "card/quad")).toEqual({ x: 0, y: 0, width: 300, height: 80 });
    expect(rect(resolveOverlayLayout([{ ...card, layoutSize: { minWidth: 400 } }], measured), "card/quad")).toEqual({ x: 0, y: 0, width: 400, height: 80 });
  });

  it("keeps the children of actors that draw no rectangle free", () => {
    const caption = text("caption", "none");
    caption.parentId = null;
    caption.transform.scale = [2, 2, 1];
    const source = [caption, text("note", "caption")];
    expect(resolveOverlayLayout(source).actors).toBe(source);
  });
});

describe("Size to Content", () => {
  /** A Size to Content panel padded by `padding` pixels all round. */
  const sizedPanel = (id: string, parentId: string | null, padding = 25) => {
    return actor(id, [component("surface", "2DPanelComponent", { layoutContainer: { sizeToContent: true, paddingLeft: padding, paddingTop: padding, paddingRight: padding, paddingBottom: padding } })], parentId);
  };

  it("sizes a free root visual to its children and padding about its position, ignoring its stored scale", () => {
    const root = sizedPanel("root", null);
    root.transform.position = [500, 100, 0];
    root.transform.scale = [9, 9, 1];
    const caption = actor("caption", [component("text", "2DTextComponent", label("abc"))], "root");
    const result = resolveOverlayLayout([root, caption], measured);
    // "abc": 60 × 33, padded by 25 all round.
    expect(rect(result, "root/surface")).toEqual({ x: 500, y: 100, width: 110, height: 83 });
    expect(laid(result, "root").transform.scale.map(round)).toEqual([1.1, 0.83, 1]);
    expect(laid(result, "root").transform.position).toEqual([500, 100, 0]);
    expect(rect(result, "caption/text")).toEqual({ x: 500, y: 100, width: 60, height: 33 });
  });

  it("grows a button in a box in a panel, each sized to its content", () => {
    const outer = sizedPanel("outer", null, 50);
    const column = actor("column", [component("box", "2DVerticalBoxComponent", { widthMode: "content", heightMode: "content", gap: 10 })], "outer");
    const title = actor("title", [component("text", "2DTextComponent", label("Title"))], "column");
    const button = sizedPanel("button", "column", 10);
    button.layoutSlot = { horizontalAlignment: "center" };
    const caption = actor("caption", [component("text", "2DTextComponent", label("A much longer label"))], "button");
    const result = resolveOverlayLayout([outer, column, title, button, caption], measured);
    const captionWidth = layoutText2DComponent(label("A much longer label"), { rich: false, source }).width;
    expect(result.entries.get("button/surface")!.rect.width).toBeCloseTo(captionWidth + 20);
    expect(result.entries.get("column/box")!.rect.width).toBeCloseTo(captionWidth + 20);
    expect(result.entries.get("outer/surface")!.rect.width).toBeCloseTo(captionWidth + 120);
    expect(result.entries.get("outer/surface")!.rect.height).toBeCloseTo(33 + 10 + 53 + 100);
    // The title fills the column's width; the button keeps its own, centred.
    expect(result.entries.get("title/text")!.rect.width).toBeCloseTo(captionWidth + 20);
    expect(result.entries.get("button/surface")!.rect.x).toBeCloseTo(0);
  });

  it("follows a Size to Revealed text as it reveals, the whole text at full reveal", () => {
    const button = sizedPanel("button", null, 10);
    const rich = { ...label("ab cd\nef"), appearModes: ["fade"], appearSizeToRevealed: true };
    const caption = actor("caption", [component("text", "2DRichTextComponent", rich)], "button");
    const at = (started: number | undefined) => {
      const properties = started === undefined ? rich : { ...rich, [OVERLAY_LAYOUT_REVEALED_KEY]: started };
      const result = resolveOverlayLayout([button, { ...caption, components: [component("text", "2DRichTextComponent", properties)] }], measured);
      return rect(result, "button/surface");
    };
    expect(at(0)).toEqual({ x: 0, y: 0, width: 20, height: 20 });
    // "a" started: one glyph of the first line.
    expect(at(1)).toEqual({ x: 0, y: 0, width: 40, height: 53 });
    // The space never counts on its own; "c" starts the line's last word.
    expect(at(3)).toEqual(at(2));
    expect(at(4)).toEqual({ x: 0, y: 0, width: 92.8, height: 53 });
    expect(at(6)).toEqual({ x: 0, y: 0, width: 112.8, height: 86 });
    expect(at(undefined)).toEqual({ x: 0, y: 0, width: 112.8, height: 86 });
  });
});

describe("Clipping", () => {
  /** A 400 × 200 px panel (at 1000, 0 when free) holding what it is given, padded by `padding` pixels. */
  const panel = (id: string, clipping?: "overflow" | "clip", padding = 0, parentId: string | null = null) => {
    const result = actor(id, [component(`${id}-quad`, "2DPanelComponent", padding ? { layoutContainer: { paddingLeft: padding, paddingTop: padding, paddingRight: padding, paddingBottom: padding } } : {})], parentId);
    result.transform.scale = [4, 2, 1];
    if (parentId === null) result.transform.position = [1000, 0, 0];
    if (clipping) result.layoutContainer = { clipping };
    return result;
  };
  /** A label of 0.2-unit glyphs: 40 of them are twice as wide as the panel. */
  const text = (id: string, parentId: string, content = "x".repeat(40)) => actor(id, [component(`${id}-text`, "2DTextComponent", label(content))], parentId);
  const clipOf = (result: ReturnType<typeof resolveOverlayLayout>, key: string) => {
    const clip = result.entries.get(key)!.clip;
    return clip ? rounded(clip) : null;
  };

  it("leaves a top-level Inherit container and an Allow Overflow one unclipped", () => {
    for (const clipping of [undefined, "overflow"] as const) {
      const result = resolveOverlayLayout([panel("panel", clipping), text("label", "panel")], measured);
      expect(result.entries.get("panel")!.clipping).toBe("overflow");
      expect(clipOf(result, "label")).toBeNull();
      expect(clipOf(result, "label/label-text")).toBeNull();
    }
  });

  it("says of a turned container's clip what the container itself keeps, also of one in another that stands turned alike", () => {
    const quarter = Math.PI / 6, turned = { ...identitySerializedTransform(), rotation: [0, 0, Math.sin(quarter / 2), Math.cos(quarter / 2)] as [number, number, number, number] };
    const page = { ...actor("page", [component("outer", "2DScrollBoxComponent", { width: 200, height: 100 }), component("inner", "2DScrollBoxComponent", { width: 100, height: 300, layoutSlot: { horizontalAlignment: "left" } }, "outer"), component("image", "2DPanelComponent", {}, "inner")]), transform: turned };
    const clip = (key: string) => {
      const { turned: box, ...upright } = resolveOverlayLayout([page]).entries.get(key)!.clip!;
      return [rounded(upright), box && { ...rounded(box), angle: round(box.angle) }];
    };
    const [cos, sin] = [Math.cos(quarter), Math.sin(quarter)];
    expect(clip("page/inner")).toEqual([rounded({ x: 0, y: 0, width: 200 * cos + 100 * sin, height: 200 * sin + 100 * cos }), { x: 0, y: 0, width: 200, height: 100, angle: round(quarter) }]);
    // The inner box is taller than the outer one, which starts at its top.
    expect(clip("page/image")[1]).toMatchObject({ width: 100, height: 100 });
    expect(resolveOverlayLayout([{ ...page, transform: identitySerializedTransform() }]).entries.get("page/image")!.clip!.turned).toBeUndefined();
  });

  it("clips what a Clip container holds to its full rectangle, whatever its padding, and never its own visual", () => {
    for (const padding of [0, 50]) {
      const result = resolveOverlayLayout([panel("panel", "clip", padding), text("label", "panel")], measured);
      expect(result.entries.get("panel")!.clipping).toBe("clip");
      expect(clipOf(result, "label")).toEqual({ x: 1000, y: 0, width: 400, height: 200 });
      expect(clipOf(result, "label/label-text")).toEqual({ x: 1000, y: 0, width: 400, height: 200 });
      expect(clipOf(result, "panel")).toBeNull();
      expect(clipOf(result, "panel/panel-quad")).toBeNull();
    }
    // A child its slot padding pushes past the panel's edge (a text that does not wrap keeps its size) still clips to the panel.
    const shifted = actor("label", [component("label-text", "2DTextComponent", label("ab", { autoWrap: false }))], "panel");
    shifted.layoutSlot = { horizontalAlignment: "left", paddingLeft: 390 };
    const result = resolveOverlayLayout([panel("panel", "clip"), shifted], measured);
    expect(rect(result, "label").x).toBeGreaterThan(1200);
    expect(clipOf(result, "label")).toEqual({ x: 1000, y: 0, width: 400, height: 200 });
  });

  it("resolves Inherit from the nearest slot container, and intersects nested clips", () => {
    const outer = panel("outer", "clip");
    outer.transform.scale = [6, 4, 1];
    const inner = (clipping?: "overflow" | "clip") => {
      const result = panel("inner", clipping, 0, "outer");
      result.layoutSlot = { horizontalAlignment: "right", verticalAlignment: "center" };
      // A placed panel is its content unless its Size Limits say otherwise: 4 × 2, as the free one.
      result.layoutSize = { minWidth: 400, maxWidth: 400, minHeight: 200, maxHeight: 200 };
      return result;
    };
    // Inherit under Clip: the inner panel clips to itself, inside the outer clip.
    let result = resolveOverlayLayout([outer, inner(), text("label", "inner")], measured);
    expect(result.entries.get("inner")!.clipping).toBe("clip");
    expect(clipOf(result, "inner")).toEqual({ x: 1000, y: 0, width: 600, height: 400 });
    expect(clipOf(result, "label")).toEqual({ x: 1100, y: 0, width: 400, height: 200 });
    // Allow Overflow under Clip: no clip of its own, still bounded by the outer one.
    result = resolveOverlayLayout([outer, inner("overflow"), text("label", "inner")], measured);
    expect(result.entries.get("inner")!.clipping).toBe("overflow");
    expect(clipOf(result, "label")).toEqual({ x: 1000, y: 0, width: 600, height: 400 });
    // Inherit under Allow Overflow under Clip: overflow, bounded by the outer clip.
    result = resolveOverlayLayout([outer, inner("overflow"), panel("deep", undefined, 0, "inner"), text("label", "deep")], measured);
    expect(result.entries.get("deep")!.clipping).toBe("overflow");
    expect(clipOf(result, "label")).toEqual({ x: 1000, y: 0, width: 600, height: 400 });
  });

  it("resolves component-level containers and counts Scroll Boxes, Mask Panels and Masks as Clip", () => {
    const button = actor("button", [
      component("quad", "2DPanelComponent", { layoutContainer: { clipping: "clip" } }),
      component("caption", "2DTextComponent", label("x".repeat(40)), "quad"),
    ]);
    button.transform.scale = [2, 1, 1];
    let result = resolveOverlayLayout([button], measured);
    expect(result.entries.get("button/quad")!.clipping).toBe("clip");
    expect(clipOf(result, "button/caption")).toEqual({ x: 0, y: 0, width: 200, height: 100 });
    expect(clipOf(result, "button/quad")).toBeNull();

    for (const classId of ["2DScrollBoxComponent", "2DMaskPanelComponent"]) {
      const holder = actor("holder", [component("box", classId, { width: 600, height: 400 })]);
      const inner = panel("inner", undefined, 0, "holder");
      inner.layoutSlot = { horizontalAlignment: "center", verticalAlignment: "center" };
      inner.layoutSize = { minWidth: 400, maxWidth: 400 };
      result = resolveOverlayLayout([holder, inner, text("label", "inner")], measured);
      expect(result.entries.get("holder/box")!.clipping).toBe("clip");
      expect(result.entries.get("inner")!.clipping).toBe("clip");
      expect(clipOf(result, "label")!.width).toBe(400);
    }
    // The Mask clips what its actor holds: its own Inherit still resolves from outside it.
    const masked = panel("masked");
    masked.components.push(component("mask", "2DMaskComponent", { width: 800, height: 800 }));
    result = resolveOverlayLayout([masked, panel("inner", undefined, 0, "masked"), text("label", "inner")], measured);
    expect(result.entries.get("masked")!.clipping).toBe("overflow");
    expect(result.entries.get("inner")!.clipping).toBe("clip");
    expect(clipOf(result, "label")!.width).toBe(400);
  });

  it("changes no desired size, arrangement or Size to Content", () => {
    const layout = (clipping?: "overflow" | "clip") => {
      const holder = panel("panel", clipping, 0.1);
      holder.layoutContainer = { ...holder.layoutContainer, sizeToContent: true };
      const result = resolveOverlayLayout([holder, text("label", "panel", "abc")], measured);
      return { sizes: [...result.sizes], rects: [...result.entries].map(([key, entry]) => [key, rounded(entry.rect)]), poses: result.actors.map((entry) => entry.transform) };
    };
    expect(layout("clip")).toEqual(layout());
    expect(layout("overflow")).toEqual(layout());
  });
});

describe("resolveOverlayLayout natural sizes of Sprites", () => {
  const sprite = (id: string, guid: string, scale: [number, number, number] = [1, 1, 1]): SerializedActor => {
    const part = component(`${id}-sprite`, "SpriteComponent", { assetGuid: guid });
    return { ...actor(id, [{ ...part, transform: { ...identitySerializedTransform(), scale } }]), transform: { ...identitySerializedTransform(), scale: [3, 2, 1] } };
  };
  const spriteSize = (guid: string) => guid === "hero" ? { width: 128, height: 64 } : { width: 100, height: 100 };

  it("are the Sprite's quad times its component scale, from spriteSize", () => {
    const result = resolveOverlayLayout([sprite("a", "hero", [2, 1, 1]), sprite("b", "")], { includeUnmanagedBounds: true, spriteSize });
    expect(result.naturalSizes.get(overlayLayoutKey("a"))).toEqual([256, 64]);
    // No Sprite picked: the default quad, as the renderer draws it.
    expect(result.naturalSizes.get(overlayLayoutKey("b"))).toEqual([100, 100]);
    expect(result.inheritedScales.get(overlayLayoutKey("a"))).toEqual([1, 1]);
  });

  it("are nothing without spriteSize, so nothing is shown for them", () => {
    const result = resolveOverlayLayout([sprite("a", "hero")], { includeUnmanagedBounds: true });
    expect(result.naturalSizes.get(overlayLayoutKey("a"))).toEqual([0, 0]);
  });
});

describe("panel boxes", () => {
  const visual = (id: string, parentId: string, scale: [number, number], slot?: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const entry = component(id, "2DMaterialComponent", { ...(slot ? { layoutSlot: slot } : {}), ...extra }, parentId);
    entry.transform!.scale = [scale[0], scale[1], 1];
    return entry;
  };
  const fill = { horizontalAlignment: "fill", verticalAlignment: "fill" };

  describe("Size Box", () => {
    it("asks for its content clamped by its Min and Max Desired sizes, and forces a Fill child to its size", () => {
      const source = [actor("s", [component("box", "2DSizeBoxComponent", { minDesiredWidth: 300, maxDesiredHeight: 100, paddingLeft: 50 }), visual("c", "box", [2, 2], fill)])];
      const result = resolveOverlayLayout(source);
      expect(rect(result, "s/box")).toEqual({ x: 0, y: 0, width: 300, height: 100 });
      expect(rect(result, "s/c")).toEqual({ x: 25, y: 0, width: 250, height: 100 });
    });

    it("takes its overrides whatever its content, which fills it by default and never passes it centred", () => {
      const sized = (slot?: Record<string, unknown>) => resolveOverlayLayout([actor("s", [component("box", "2DSizeBoxComponent", { widthOverride: 150, heightOverride: 75, minDesiredWidth: 900 }), visual("c", "box", [2, 2], slot)])]);
      expect(rect(sized(), "s/box")).toEqual({ x: 0, y: 0, width: 150, height: 75 });
      expect(rect(sized(), "s/c")).toEqual({ x: 0, y: 0, width: 150, height: 75 });
      expect(rect(sized({ horizontalAlignment: "center", verticalAlignment: "center" }), "s/c")).toEqual({ x: 0, y: 0, width: 150, height: 75 });
    });

    it("is stretched by a Fill slot in its parent, and its own Size Limits clamp after its overrides", () => {
      const column = (limits?: Record<string, number>) => [actor("col", [component("column", "2DVerticalBoxComponent", { width: 600, height: 400 }),
        component("box", "2DSizeBoxComponent", { widthOverride: 200, heightOverride: 100, ...(limits ? { layoutSize: limits } : {}) }, "column")])];
      expect(rect(resolveOverlayLayout(column()), "col/box")).toEqual({ x: 0, y: 150, width: 600, height: 100 });
      expect(rect(resolveOverlayLayout(column({ maxWidth: 400, minHeight: 150 })), "col/box")).toEqual({ x: 0, y: 125, width: 400, height: 150 });
    });

    it("measures its content at the width it takes (height-for-width)", () => {
      // "ab cd" is 92.8 wide; a Max Desired Width of 60 wraps it into two 33 px lines.
      const source = [actor("s", [component("box", "2DSizeBoxComponent", { maxDesiredWidth: 60 }), component("text", "2DTextComponent", label("ab cd", { layoutSlot: fill }), "box")])];
      const result = resolveOverlayLayout(source, measured);
      expect(rect(result, "s/box")).toEqual({ x: 0, y: 0, width: 60, height: 66 });
      expect(laid(result, "s").components.find(c => c.id === "text")!.properties.wrapWidth).toBeCloseTo(60);
    });
  });

  describe("Size Box aspect ratio", () => {
    /** A 400 × 200 box (its Width and Height overrides) holding a 100 × 100 material in `slot`. */
    const boxed = (ratios: Record<string, unknown>, slot: Record<string, unknown> = fill, size: [number, number] = [400, 200]) => resolveOverlayLayout([actor("s", [
      component("box", "2DSizeBoxComponent", { widthOverride: size[0], heightOverride: size[1], ...ratios }), visual("c", "box", [1, 1], slot)])]);

    it("narrows a wide box's content to its Max Aspect Ratio, centred by a Fill alignment", () => {
      const result = boxed({ maxAspectRatio: 1 });
      expect(rect(result, "s/box")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
      expect(rect(result, "s/c")).toEqual({ x: 0, y: 0, width: 200, height: 200 });
    });

    it("shortens a tall box's content to its Min Aspect Ratio", () => {
      expect(rect(boxed({ minAspectRatio: 2 }, fill, [200, 400]), "s/c")).toEqual({ x: 0, y: 0, width: 200, height: 100 });
      // A box already wider than Min, or narrower than Max, gives its content all of it.
      expect(rect(boxed({ minAspectRatio: 1, maxAspectRatio: 3 }), "s/c")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    });

    it("leaves the content whole without bounds, and never changes the box's own size", () => {
      expect(rect(boxed({}), "s/c")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
      // Bounds of 0 or less are unset.
      expect(rect(boxed({ maxAspectRatio: 0, minAspectRatio: -1 }), "s/c")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
      const content = resolveOverlayLayout([actor("s", [component("box", "2DSizeBoxComponent", { maxAspectRatio: 0.5 }), visual("c", "box", [3, 1], fill)])]);
      expect(rect(content, "s/box")).toEqual({ x: 0, y: 0, width: 300, height: 100 });
      expect(rect(content, "s/c")).toEqual({ x: 0, y: 0, width: 50, height: 100 });
    });

    it("places the reduced content by its alignment in the whole box", () => {
      // A 100 × 100 child, left-aligned, in a box whose Max leaves it a 200 × 200 area: at the box's left edge.
      expect(rect(boxed({ maxAspectRatio: 1 }, { horizontalAlignment: "left", verticalAlignment: "top" }), "s/c")).toEqual({ x: -150, y: 50, width: 100, height: 100 });
      // Right-aligned and filling up: against the right edge, as tall as the area.
      expect(rect(boxed({ maxAspectRatio: 1 }, { horizontalAlignment: "right", verticalAlignment: "fill" }), "s/c")).toEqual({ x: 150, y: 0, width: 100, height: 200 });
    });
  });

  describe("Scale Box", () => {
    const scaleBox = (properties: Record<string, unknown>, ...children: SerializedComponent[]) => [actor("s", [component("box", "2DScaleBoxComponent", { width: 400, height: 200, ...properties }), ...children])];

    it("scales its content to fit its area and centres it, as a layout scale on the child", () => {
      const result = resolveOverlayLayout(scaleBox({}, visual("c", "box", [1, 1])));
      expect(rect(result, "s/c")).toEqual({ x: 0, y: 0, width: 200, height: 200 });
      expect(laid(result, "s").components.find(c => c.id === "c")!.transform!.scale).toEqual([2, 2, 1]);
      // The Inspector's size is the child's own, before the box scales it.
      expect(result.sizes.get("s/c")).toEqual([100, 100]);
      expect(rect(resolveOverlayLayout(scaleBox({ stretchDirection: "downOnly" }, visual("c", "box", [1, 1]))), "s/c")).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    });

    it("aligns the scaled child by its slot and fills an axis with the child's unscaled size", () => {
      const result = resolveOverlayLayout(scaleBox({ stretch: "userSpecified", userSpecifiedScale: 0.5 }, visual("c", "box", [1, 1], { horizontalAlignment: "right", verticalAlignment: "fill" })));
      // Scale 0.5: Fill height takes 200 / 0.5 unscaled, drawn 200; the 100 wide child draws 50 wide at the right edge.
      expect(rect(result, "s/c")).toEqual({ x: 175, y: 0, width: 50, height: 200 });
      expect(result.sizes.get("s/c")).toEqual([100, 400]);
    });

    it("lays out what its content holds while it has no room, as an opening panel starts", () => {
      for (const width of [0, 400]) {
        const list = component("list", "2DVerticalBoxComponent", { width: 300, height: 100 }, "box");
        const result = resolveOverlayLayout(scaleBox({ width }, list, visual("row", "list", [1, 1])));
        const row = laid(result, "s").components.find(c => c.id === "row")!.transform!;
        expect([...row.position, ...row.scale, ...Object.values(rect(result, "s/row"))].every(Number.isFinite), `width ${width}`).toBe(true);
      }
    });

    it("lays text out unscaled and scales what it draws", () => {
      const fit = resolveOverlayLayout(scaleBox({ width: 100, height: 100 }, component("text", "2DTextComponent", label("ab cd"), "box")), measured);
      // 92.8 × 33 unwrapped scales by 100 / 92.8 to fit the width.
      expect(rect(fit, "s/text")).toEqual({ x: 0, y: 0, width: 100, height: round(33 * 100 / 92.8) });
      expect(laid(fit, "s").components.find(c => c.id === "text")!.properties.wrapWidth).toBe(0);
      const filled = resolveOverlayLayout(scaleBox({ width: 200, height: 100, stretch: "userSpecified", userSpecifiedScale: 2 },
        component("text", "2DTextComponent", label("ab cd", { layoutSlot: { horizontalAlignment: "fill" } }), "box")), measured);
      // A Fill width of 200 / 2 wraps at 100 px, where the text fits one line, drawn twice its size.
      expect(laid(filled, "s").components.find(c => c.id === "text")!.properties.wrapWidth).toBeCloseTo(100);
      expect(rect(filled, "s/text")).toEqual({ x: 0, y: 0, width: 200, height: 66 });
    });

    it("lays nested boxes out in the child's unscaled space and slices panels for their unscaled size", () => {
      const result = resolveOverlayLayout(scaleBox({ height: 400 },
        component("column", "2DVerticalBoxComponent", { widthMode: "content", heightMode: "content" }, "box"),
        visual("a", "column", [1, 1]),
        // A placed panel is its Size Limits here: 100 × 100, as the Material above it.
        { ...component("b", "2DPanelComponent", { layoutSize: { minWidth: 100, minHeight: 100 } }, "column") }));
      // The 100 × 200 column fits 400 × 400 at scale 2.
      expect(rect(result, "s/column")).toEqual({ x: 0, y: 0, width: 200, height: 400 });
      expect(rect(result, "s/a")).toEqual({ x: 0, y: 100, width: 200, height: 200 });
      expect(rect(result, "s/b")).toEqual({ x: 0, y: -100, width: 200, height: 200 });
      const b = laid(result, "s").components.find(c => c.id === "b")!;
      expect([b.properties.layoutDestWidth, b.properties.layoutDestHeight]).toEqual([1, 1]);
      const column = laid(result, "s").components.find(c => c.id === "column")!;
      expect([column.properties.layoutResolvedWidth, column.properties.layoutResolvedHeight]).toEqual([100, 200]);
    });

    it("clips Scale to Fill overflow only with Clipping on", () => {
      const child = () => visual("c", "box", [1, 1]);
      const overflow = resolveOverlayLayout(scaleBox({ width: 200, height: 100, stretch: "scaleToFill" }, child()));
      expect(rect(overflow, "s/c")).toEqual({ x: 0, y: 0, width: 200, height: 200 });
      expect(overflow.entries.get("s/c")!.clip).toBeNull();
      const clipped = resolveOverlayLayout(scaleBox({ width: 200, height: 100, stretch: "scaleToFill", layoutContainer: { clipping: "clip" } }, child()));
      expect(clipped.entries.get("s/c")!.clip).toEqual({ x: 0, y: 0, width: 200, height: 100 });
    });

    it("takes its child's desired size on a Content axis", () => {
      const result = resolveOverlayLayout(scaleBox({ widthMode: "content", height: 50 }, visual("c", "box", [2, 1])));
      expect(rect(result, "s/box")).toEqual({ x: 0, y: 0, width: 200, height: 50 });
      expect(rect(result, "s/c")).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    });
  });

  describe("Wrap Box", () => {
    const wrapBox = (properties: Record<string, unknown>, ...children: SerializedComponent[]) => [actor("w", [component("box", "2DWrapBoxComponent", properties), ...children])];

    it("wraps children onto lines from the top-left, each as thick as its thickest child, and grows a Content height to fit them", () => {
      const result = resolveOverlayLayout(wrapBox({ width: 500, heightMode: "content", gap: 100, lineGap: 50 },
        visual("a", "box", [2, 1]), visual("b", "box", [2, 1]), visual("c", "box", [2, 0.5]), visual("d", "box", [1, 1], { fillEmptySpace: true })));
      expect(rect(result, "w/box")).toEqual({ x: 0, y: 0, width: 500, height: 250 });
      expect(rect(result, "w/a")).toEqual({ x: -150, y: 75, width: 200, height: 100 });
      expect(rect(result, "w/b")).toEqual({ x: 150, y: 75, width: 200, height: 100 });
      // Fill across the line stretches the shorter child to its line; Fill Empty Space takes what the line leaves.
      expect(rect(result, "w/c")).toEqual({ x: -150, y: -75, width: 200, height: 100 });
      expect(rect(result, "w/d")).toEqual({ x: 150, y: -75, width: 200, height: 100 });
    });

    it("puts a child longer than a line alone on its line", () => {
      const result = resolveOverlayLayout(wrapBox({ width: 300, height: 200 }, visual("a", "box", [5, 1]), visual("b", "box", [1, 1])));
      expect(rect(result, "w/a")).toEqual({ x: 100, y: 50, width: 500, height: 100 });
      expect(rect(result, "w/b")).toEqual({ x: -100, y: -50, width: 100, height: 100 });
    });

    it("wraps at the width a parent gives it (height-for-width)", () => {
      const result = resolveOverlayLayout([actor("col", [component("column", "2DVerticalBoxComponent", { width: 300, height: 1000 }),
        component("box", "2DWrapBoxComponent", { widthMode: "content", heightMode: "content" }, "column"),
        visual("a", "box", [1, 1]), visual("b", "box", [1, 1]), visual("c", "box", [1, 1]), visual("d", "box", [1, 1])])]);
      expect(rect(result, "col/box")).toEqual({ x: 0, y: 400, width: 300, height: 200 });
      expect(rect(result, "col/d")).toEqual({ x: -100, y: 350, width: 100, height: 100 });
    });

    it("wraps columns at its height when vertical, and at its Wrap Size when set", () => {
      const vertical = resolveOverlayLayout(wrapBox({ orientation: "vertical", widthMode: "content", height: 200 }, visual("a", "box", [1, 1]), visual("b", "box", [1, 1]), visual("c", "box", [1, 1])));
      expect(rect(vertical, "w/box")).toEqual({ x: 0, y: 0, width: 200, height: 200 });
      expect(rect(vertical, "w/c")).toEqual({ x: 50, y: 50, width: 100, height: 100 });
      const sized = resolveOverlayLayout(wrapBox({ widthMode: "content", heightMode: "content", wrapSize: 200 }, visual("a", "box", [1, 1]), visual("b", "box", [1, 1]), visual("c", "box", [1, 1])));
      expect(rect(sized, "w/box")).toEqual({ x: 0, y: 0, width: 200, height: 200 });
    });
  });

  describe("Uniform Grid", () => {
    const children = () => [visual("a", "box", [1, 1]), visual("b", "box", [2, 0.5], { column: 1 }), visual("c", "box", [0.5, 1.5], { row: 1 })];
    const padding = { slotPaddingLeft: 10, slotPaddingTop: 10, slotPaddingRight: 10, slotPaddingBottom: 10 };

    it("sizes every cell to the largest child with its Slot Padding, at least the Min Desired Slot size", () => {
      const result = resolveOverlayLayout([actor("g", [component("box", "2DUniformGridComponent", { widthMode: "content", heightMode: "content", minDesiredSlotHeight: 100, ...padding }), ...children()])]);
      expect(rect(result, "g/box")).toEqual({ x: 0, y: 0, width: 440, height: 340 });
      // Cells of 220 × 170 (200 × 150 inside Slot Padding); children sit at their cell's top-left by default.
      expect(rect(result, "g/a")).toEqual({ x: -160, y: 110, width: 100, height: 100 });
      expect(rect(result, "g/b")).toEqual({ x: 110, y: 135, width: 200, height: 50 });
      expect(rect(result, "g/c")).toEqual({ x: -185, y: -85, width: 50, height: 150 });
    });

    it("divides a larger box evenly, fills a cell less its Slot Padding and overlaps children in one cell", () => {
      const result = resolveOverlayLayout([actor("g", [component("box", "2DUniformGridComponent", { width: 600, height: 400, ...padding }), ...children(),
        visual("d", "box", [1, 1], { ...fill, row: 1, column: 1 }), visual("e", "box", [0.5, 0.5])])]);
      expect(rect(result, "g/a")).toEqual({ x: -240, y: 140, width: 100, height: 100 });
      expect(rect(result, "g/e")).toEqual({ x: -265, y: 165, width: 50, height: 50 });
      expect(rect(result, "g/d")).toEqual({ x: 150, y: -100, width: 280, height: 180 });
    });
  });

  describe("Grid Panel", () => {
    const form = (properties: Record<string, unknown>, header: Record<string, unknown> = {}, input: Record<string, unknown> = {}) => [actor("g", [
      component("box", "2DGridPanelComponent", properties),
      visual("header", "box", [3, 0.5], { columnSpan: 2, ...header }),
      visual("label", "box", [1, 0.5], { row: 1 }), visual("input", "box", [1.5, 0.5], { row: 1, column: 1, ...input }),
      visual("label2", "box", [0.8, 0.5], { row: 2 }), visual("input2", "box", [1, 0.5], { row: 2, column: 1 })])];

    it("sizes Auto tracks to their content and spreads a spanning child's shortfall over its tracks", () => {
      const result = resolveOverlayLayout(form({ widthMode: "content", heightMode: "content" }));
      // Columns 100 and 150 grow by 25 each to hold the 300 wide header.
      expect(rect(result, "g/box")).toEqual({ x: 0, y: 0, width: 300, height: 150 });
      expect(rect(result, "g/header")).toEqual({ x: 0, y: 50, width: 300, height: 50 });
      // Children fill their cells by default.
      expect(rect(result, "g/label")).toEqual({ x: -87.5, y: 0, width: 125, height: 50 });
      expect(rect(result, "g/input")).toEqual({ x: 62.5, y: 0, width: 175, height: 50 });
    });

    it("gives Fill tracks what Auto tracks leave, by weight", () => {
      const result = resolveOverlayLayout(form({ width: 600, height: 300, columnFill: [0, 1], rowFill: [0, 0, 1] }, fill, { horizontalAlignment: "fill" }));
      // The header's 50 shortfall goes to the Auto column alone (150); the Fill column takes the other 450, the Fill row 200.
      expect(rect(result, "g/header")).toEqual({ x: 0, y: 125, width: 600, height: 50 });
      expect(rect(result, "g/input")).toEqual({ x: 75, y: 75, width: 450, height: 50 });
      expect(rect(result, "g/input2")).toEqual({ x: 75, y: -50, width: 450, height: 200 });
    });
  });
});

describe("Unreal-style text, cells and Size to Content", () => {
  /** A 2D Button actor of `scale` at the origin, padded by `padding` pixels; Size to Content on its button component (as a new one is placed) when `sized`. */
  const button = (id: string, scale: [number, number], options: { sized?: boolean; padding?: number; parentId?: string | null } = {}) => {
    const container = { ...(options.sized ? { sizeToContent: true } : {}),
      ...(options.padding ? { paddingLeft: options.padding, paddingTop: options.padding, paddingRight: options.padding, paddingBottom: options.padding } : {}) };
    const entry = actor(id, [component("hit", "2DButtonComponent", options.sized || options.padding ? { layoutContainer: container } : {})], options.parentId ?? null);
    entry.transform.scale = [scale[0], scale[1], 1];
    return entry;
  };
  /** A 2D Text actor as a new one is placed: no Wrap Width or Wrap Height, Auto Wrap Text on. */
  const caption = (id: string, parentId: string, text: string, extra: Record<string, unknown> = {}) =>
    actor(id, [component("text", "2DTextComponent", { ...createText2DComponent("text").properties, size: 32, text, ...extra })], parentId);
  const textOf = (result: ReturnType<typeof resolveOverlayLayout>, id: string) => laid(result, id).components[0]!.properties;

  it("sizes a placed button in an Overlay Box to its text's letters and its padding, at the box's top-left, Size to Content or not", () => {
    const box = actor("box", [component("overlay", "2DOverlayBoxComponent", { width: 1000, height: 1000 })]);
    for (const sized of [false, true]) {
      const result = resolveOverlayLayout([box, button("button", [3, 2], { sized, padding: 10, parentId: "box" }), caption("label", "button", "abcde")], measured);
      // "abcde": 100 × 33 px, padded by 10 all round.
      expect(rect(result, "button/hit")).toEqual({ x: -500 + 60, y: 500 - 26.5, width: 120, height: 53 });
      expect(rect(result, "label/text")).toEqual({ x: -440, y: 473.5, width: 100, height: 33 });
      // It has no size of its own to replace: Size to Content does not size it.
      expect(result.contentSized.has("button")).toBe(false);
      expect(result.naturalSizes.get("button")).toEqual([0, 0]);
      // Its laid-out scale is its size: the stored 3 × 2 is not read.
      expect(laid(result, "button").transform.scale.map(round)).toEqual([1.2, 0.53, 1]);
    }
    // A longer label grows it.
    const longer = resolveOverlayLayout([box, button("button", [3, 2], { padding: 10, parentId: "box" }), caption("label", "button", "abcdefgh")], measured);
    expect(rect(longer, "button/hit").width).toBeCloseTo(180);
  });

  it("gives a placed panel a fixed size only through Size Limits, a Fill or its cell", () => {
    const box = actor("box", [component("overlay", "2DOverlayBoxComponent", { width: 400, height: 300 })]);
    const panel = (extra: Partial<SerializedActor> = {}) => {
      const entry = { ...actor("panel", [component("quad", "2DPanelComponent")], "box"), ...extra };
      entry.transform.scale = [3, 2, 1];
      return entry;
    };
    const quad = (...source: SerializedActor[]) => rect(resolveOverlayLayout([box, ...source], measured), "panel/quad");
    // Empty, it is 0 × 0 at the box's top-left; holding a label, the label's size.
    expect(quad(panel())).toEqual({ x: -200, y: 150, width: 0, height: 0 });
    expect(quad(panel(), caption("label", "panel", "abcde"))).toMatchObject({ width: 100, height: 33 });
    // A Min Width widens it past its content; a Fill takes the cell; the cell caps it.
    expect(quad(panel({ layoutSize: { minWidth: 250 } }), caption("label", "panel", "abcde"))).toMatchObject({ width: 250, height: 33 });
    expect(quad(panel({ layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill" } }))).toEqual({ x: 0, y: 0, width: 400, height: 300 });
    expect(quad(panel(), caption("label", "panel", "x".repeat(40), { autoWrap: false }))).toMatchObject({ width: 400 });
  });

  it("sizes a placed panel-and-button actor to its content and keeps a free one's own size", () => {
    const pressable = (parentId: string | null) => {
      const entry = actor("pressable", [component("quad", "2DPanelComponent", { layoutContainer: { paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10 } }), component("hit", "2DButtonComponent")], parentId);
      entry.transform.scale = [4, 2, 1];
      return entry;
    };
    const box = actor("box", [component("overlay", "2DOverlayBoxComponent", { width: 1000, height: 1000 })]);
    const placed = resolveOverlayLayout([box, pressable("box"), caption("label", "pressable", "abcde")], measured);
    expect(rect(placed, "pressable/quad")).toMatchObject({ width: 120, height: 53 });
    // Free, its own scale is its size, as it was.
    const free = resolveOverlayLayout([pressable(null), caption("label", "pressable", "abcde")], measured);
    expect(rect(free, "pressable/quad")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(free.naturalSizes.get("pressable")).toEqual([100, 100]);
  });

  it("keeps a root button beside a text, and a root layout box, at their own sizes in a slot", () => {
    const box = actor("box", [component("overlay", "2DOverlayBoxComponent", { width: 1000, height: 1000 })]);
    // The button only makes the text clickable: the text is the element.
    const labelled = actor("labelled", [component("hit", "2DButtonComponent"), component("text", "2DTextComponent", label("abcde"))], "box");
    expect(rect(resolveOverlayLayout([box, labelled], measured), "labelled/text")).toMatchObject({ width: 100, height: 33 });
    const boxed = actor("boxed", [component("column", "2DVerticalBoxComponent", { width: 300, height: 200 }), component("quad", "2DPanelComponent", {}, "column")], "box");
    expect(rect(resolveOverlayLayout([box, boxed], measured), "boxed/column")).toMatchObject({ width: 300, height: 200 });
  });

  it("wraps a text with Auto Wrap Text inside a button narrower than its lines, its height following", () => {
    const result = resolveOverlayLayout([button("button", [0.6, 1]), caption("label", "button", "ab cd")], measured);
    // "ab cd" is 92.8 px wide: the 60 px cell breaks it before "c" into two 33 px lines, centred in the button.
    expect(rect(result, "label/text")).toEqual({ x: 0, y: 0, width: 60, height: 66 });
    expect(textOf(result, "label")).toMatchObject({ wrapWidth: 60, wrapHeight: 0 });
  });

  it("never resizes a text with Auto Wrap Text off: it keeps its lines, centred, and may overflow", () => {
    const result = resolveOverlayLayout([button("button", [0.6, 1]), caption("label", "button", "ab cd", { autoWrap: false })], measured);
    expect(rect(result, "label/text")).toEqual({ x: 0, y: 0, width: 92.8, height: 33 });
    expect(textOf(result, "label")).toMatchObject({ wrapWidth: 0, wrapHeight: 0 });
    // A Fill alignment centres it rather than resizing it.
    const filled = actor("label", [component("text", "2DTextComponent", label("ab", { autoWrap: false }))], "panel");
    filled.layoutSlot = { horizontalAlignment: "fill", verticalAlignment: "fill" };
    const panel = actor("panel", [component("quad", "2DPanelComponent")]);
    panel.transform.scale = [4, 2, 1];
    expect(rect(resolveOverlayLayout([panel, filled], measured), "label/text")).toEqual({ x: 0, y: 0, width: 40, height: 33 });
  });

  it("gives an unwrapped text with Clip or Ellipsis its cell's box without wrapping its lines", () => {
    for (const overflowPolicy of ["clip", "ellipsis"]) {
      const result = resolveOverlayLayout([button("button", [0.6, 1]), caption("label", "button", "ab cd", { autoWrap: false, overflowPolicy })], measured);
      // The 60 px cell caps the 92.8 px line: its box is the cell's width, its lines still one (they break nowhere).
      expect(rect(result, "label/text")).toEqual({ x: 0, y: 0, width: 60, height: 33 });
      expect(textOf(result, "label")).toMatchObject({ wrapWidth: 60, wrapHeight: 0, layoutLineWrap: 0 });
    }
    // Where its box is its lines, nothing records a line wrap.
    const roomy = resolveOverlayLayout([button("button", [2, 1]), caption("label", "button", "ab cd", { autoWrap: false, overflowPolicy: "ellipsis" })], measured);
    expect(textOf(roomy, "label")).not.toHaveProperty("layoutLineWrap");
  });

  it("gives a slotted text a box as short as its cell, and clips it there with Clip", () => {
    // Two 33 px lines in a 50 px high cell.
    const result = resolveOverlayLayout([button("button", [0.6, 0.5]), caption("label", "button", "ab cd", { overflowPolicy: "clip" })], measured);
    expect(rect(result, "label/text")).toEqual({ x: 0, y: 0, width: 60, height: 50 });
    expect(textOf(result, "label")).toMatchObject({ wrapWidth: 60, wrapHeight: 50 });
    const clip = result.entries.get("label/text")!.clip!;
    expect(rounded(clip)).toEqual({ x: 0, y: 0, width: 60, height: 50 });
    // The text is its actor's only visual: the actor's own entry clips with it.
    expect(rounded(result.entries.get("label")!.clip!)).toEqual({ x: 0, y: 0, width: 60, height: 50 });
    // Overflow and Ellipsis add no clip.
    for (const overflowPolicy of ["overflow", "ellipsis"]) {
      const other = resolveOverlayLayout([button("button", [0.6, 0.5]), caption("label", "button", "ab cd", { overflowPolicy })], measured);
      expect(other.entries.get("label/text")!.clip).toBeNull();
    }
  });

  it("clips a free text with Clip to its wrap box, and leaves one without a wrap alone", () => {
    const free = (extra: Record<string, unknown>) => resolveOverlayLayout([actor("free", [component("text", "2DTextComponent", label("ab cd", { overflowPolicy: "clip", ...extra }))])], measured);
    expect(rounded(free({ wrapWidth: 40, wrapHeight: 33 }).entries.get("free/text")!.clip!)).toEqual({ x: 0, y: 0, width: 40, height: 33 });
    expect(free({}).entries.get("free/text")!.clip).toBeNull();
  });

  it("raises what a slotted text asks for to its Min Desired Width, its lines aligned in that box; a free text ignores it", () => {
    const box = actor("box", [component("overlay", "2DOverlayBoxComponent", { width: 1000, height: 1000 })]);
    const result = resolveOverlayLayout([box, button("button", [3, 2], { parentId: "box" }), caption("label", "button", "ab", { minDesiredWidth: 150 })], measured);
    expect(rect(result, "button/hit")).toMatchObject({ width: 150, height: 33 });
    expect(rect(result, "label/text")).toMatchObject({ width: 150 });
    expect(textOf(result, "label")).toMatchObject({ wrapWidth: 150 });
    // Lines wider than it ask for their own width.
    const wide = resolveOverlayLayout([box, button("button", [3, 2], { parentId: "box" }), caption("label", "button", "abcdefghij", { minDesiredWidth: 150 })], measured);
    expect(rect(wide, "label/text")).toMatchObject({ width: 200 });
    // Auto Wrap Text off: the box is the Min Desired Width, the lines still break nowhere.
    const rigid = resolveOverlayLayout([box, button("button", [3, 2], { parentId: "box" }), caption("label", "button", "ab", { minDesiredWidth: 150, autoWrap: false })], measured);
    expect(textOf(rigid, "label")).toMatchObject({ wrapWidth: 150, layoutLineWrap: 0 });
    const free = resolveOverlayLayout([actor("free", [component("text", "2DTextComponent", label("ab", { minDesiredWidth: 150 }))])], { ...measured, includeUnmanagedBounds: true });
    expect(rect(free, "free/text")).toMatchObject({ width: 40 });
  });

  it("caps a slotted text's lines at its Wrap Width, and ignores its Wrap Height", () => {
    const capped = resolveOverlayLayout([button("button", [1, 1], { sized: true }), caption("label", "button", "ab cd", { wrapWidth: 60, wrapHeight: 300 })], measured);
    expect(rect(capped, "button/hit")).toEqual({ x: 0, y: 0, width: 60, height: 66 });
    expect(textOf(capped, "label")).toMatchObject({ wrapWidth: 60, wrapHeight: 0 });
    // A Wrap Width its lines never reach changes nothing: the text is its lines' width.
    const open = resolveOverlayLayout([button("button", [1, 1], { sized: true }), caption("label", "button", "ab cd", { wrapWidth: 200 })], measured);
    expect(rect(open, "button/hit")).toEqual({ x: 0, y: 0, width: 92.8, height: 33 });
    expect(textOf(open, "label")).toMatchObject({ wrapWidth: 0 });
  });

  it("keeps a free text's Wrap Width and Wrap Height", () => {
    const result = resolveOverlayLayout([actor("free", [component("text", "2DTextComponent", label("ab", { wrapWidth: 200, wrapHeight: 64 }))])], { ...measured, includeUnmanagedBounds: true });
    expect(rect(result, "free/text")).toEqual({ x: 0, y: 0, width: 200, height: 64 });
  });

  it("clamps a child larger than its cell to the cell, except where a Min Size Limit asks for more", () => {
    const child = (limits?: Record<string, number>) => {
      const entry = actor("child", [component("visual", "2DMaterialComponent")], "button");
      entry.transform.scale = [3, 0.5, 1];
      if (limits) entry.layoutSize = limits;
      return entry;
    };
    expect(rect(resolveOverlayLayout([button("button", [2, 1]), child()]), "child/visual")).toEqual({ x: 0, y: 0, width: 200, height: 50 });
    expect(rect(resolveOverlayLayout([button("button", [2, 1]), child({ minWidth: 250 })]), "child/visual")).toEqual({ x: 0, y: 0, width: 250, height: 50 });
  });

  it("clamps a stack child on its cross axis, never along the stack", () => {
    const column = actor("column", [component("box", "2DVerticalBoxComponent", { width: 200, height: 100 }),
      component("wide", "2DMaterialComponent", { layoutSlot: { horizontalAlignment: "center" } }, "box")]);
    column.components[1]!.transform!.scale = [3, 3, 1];
    const result = resolveOverlayLayout([column]);
    // Width clamped to the column's 200; an Auto child keeps its 300 along the column.
    expect(rect(result, "column/wide")).toEqual({ x: 0, y: -100, width: 200, height: 300 });
  });

  it("places an Overlay Box's child at its top-left, and centres a panel-and-button actor's child", () => {
    const overlay = actor("box", [component("overlay", "2DOverlayBoxComponent", { width: 400, height: 400 }), component("dot", "2DMaterialComponent", {}, "overlay")]);
    expect(rect(resolveOverlayLayout([overlay]), "box/dot")).toEqual({ x: -150, y: 150, width: 100, height: 100 });
    const pressable = actor("pressable", [component("quad", "2DPanelComponent"), component("hit", "2DButtonComponent")]);
    pressable.transform.scale = [4, 2, 1];
    const dot = actor("dot", [component("visual", "2DMaterialComponent")], "pressable");
    expect(rect(resolveOverlayLayout([pressable, dot]), "dot/visual")).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });

  it("keeps an empty Size to Content element at its own size", () => {
    const empty = button("button", [3, 1], { sized: true, padding: 20 });
    const hidden = caption("label", "button", "abc");
    hidden.visibility = "collapsed";
    const result = resolveOverlayLayout([empty, hidden], { ...measured, includeUnmanagedBounds: true });
    expect(rect(result, "button/hit")).toEqual({ x: 0, y: 0, width: 300, height: 100 });
    expect(result.contentSized.has("button")).toBe(false);
    expect(laid(result, "button").transform.scale).toEqual([3, 1, 1]);
    expect(result.naturalSizes.get("button")).toEqual([100, 100]);
  });

  it("sizes an actor whose own Size to Content holds its visual's child components", () => {
    const owner = actor("owner", [component("quad", "2DPanelComponent"), component("label", "2DTextComponent", label("abcde"), "quad")]);
    owner.layoutContainer = { sizeToContent: true };
    owner.components[0]!.properties.layoutContainer = { paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10 };
    const result = resolveOverlayLayout([owner], measured);
    expect(rect(result, "owner/quad")).toEqual({ x: 0, y: 0, width: 120, height: 53 });
    expect(rect(result, "owner/label")).toEqual({ x: 0, y: 0, width: 100, height: 33 });
    expect(result.contentSized.has("owner")).toBe(true);
  });

  it("sizes a root visual's own Size to Content to the actor's child actors", () => {
    const owner = actor("owner", [component("quad", "2DPanelComponent", { layoutContainer: { sizeToContent: true } })]);
    owner.transform.scale = [5, 5, 1];
    const result = resolveOverlayLayout([owner, caption("label", "owner", "abcde")], measured);
    expect(rect(result, "owner/quad")).toEqual({ x: 0, y: 0, width: 100, height: 33 });
  });

  it("lets a Fill slot stretch a Size to Content element past its content", () => {
    const column = actor("column", [component("box", "2DVerticalBoxComponent", { width: 400, height: 400 })]);
    const sized = button("button", [1, 1], { sized: true, parentId: "column" });
    sized.layoutSlot = { horizontalAlignment: "fill" };
    const result = resolveOverlayLayout([column, sized, caption("label", "button", "abcde")], measured);
    expect(rect(result, "button/hit")).toEqual({ x: 0, y: 183.5, width: 400, height: 33 });
  });
});

describe("Visibility", () => {
  /** A 400-pixel-wide Vertical Box whose children are 100-pixel-high Materials, the middle one in `state`. */
  const column = (state?: string, extra: Record<string, unknown> = {}) => [actor("column", [
    component("box", "2DVerticalBoxComponent", { width: 400, heightMode: "content" }),
    component("a", "2DMaterialComponent", {}, "box"),
    component("b", "2DMaterialComponent", { ...(state ? { visibility: state } : {}), ...extra }, "box"),
    component("c", "2DMaterialComponent", {}, "box"),
  ])];

  it("lets a Collapsed element free its cell and a Hidden one keep it, neither drawn nor interactive", () => {
    const shown = resolveOverlayLayout(column());
    expect(rect(shown, "column/c")).toMatchObject({ y: -100 });
    expect(shown.entries.get("column/b")).toMatchObject({ interactive: true });
    expect(shown.entries.get("column/b")!.drawn).toBeUndefined();
    const hidden = resolveOverlayLayout(column("hidden"));
    // Hidden keeps the stack's spacing: c stays where it was, the box keeps its 300 high.
    expect(rect(hidden, "column/c")).toMatchObject({ y: -100 });
    expect(rect(hidden, "column/box")).toMatchObject({ height: 300 });
    expect(hidden.entries.get("column/b")).toMatchObject({ drawn: false, interactive: false, hitTestable: false });
    expect(laid(hidden, "column").components.find(c => c.id === "b")!.properties.visible).toBe(false);
    const collapsed = resolveOverlayLayout(column("collapsed"));
    // Collapsed closes the gap: c moves up to b's place and the box is 200 high.
    expect(rect(collapsed, "column/c")).toMatchObject({ y: -50 });
    expect(rect(collapsed, "column/box")).toMatchObject({ height: 200 });
    expect(collapsed.entries.get("column/b")).toMatchObject({ drawn: false, interactive: false });
  });

  it("draws and lays out the Not Hit-Testable states, which take no pointer input", () => {
    for (const state of ["hitTestInvisible", "selfHitTestInvisible"]) {
      const result = resolveOverlayLayout(column(state));
      expect(rect(result, "column/c")).toMatchObject({ y: -100 });
      expect(result.entries.get("column/b")).toMatchObject({ interactive: true, hitTestable: false });
      expect(result.entries.get("column/b")!.drawn).toBeUndefined();
      expect(laid(result, "column").components.find(c => c.id === "b")!.properties.visible).toBeUndefined();
    }
  });

  it("applies a parent's Hidden, Collapsed and Not Hit-Testable (Self and All Children) to all it holds, Self Only to its own visuals", () => {
    const tree = (state: string) => {
      const parent = { ...actor("parent", [component("quad", "2DPanelComponent"), component("inner", "2DMaterialComponent", {}, "quad")]), visibility: state as SerializedActor["visibility"] };
      return [parent, actor("child", [component("visual", "2DMaterialComponent")], "parent"), actor("grandchild", [component("visual", "2DMaterialComponent")], "child")];
    };
    for (const state of ["hidden", "collapsed"]) {
      const result = resolveOverlayLayout(tree(state));
      for (const key of ["parent", "parent/quad", "parent/inner", "child", "child/visual", "grandchild/visual"]) {
        expect(result.entries.get(key)).toMatchObject({ drawn: false, interactive: false, hitTestable: false });
      }
      // What draws: the laid-out actors carry it for the viewport and Play.
      expect(result.actors.map(entry => entry.visible)).toEqual([false, false, false]);
      expect(laid(result, "child").components[0]!.properties.visible).toBe(false);
    }
    const all = resolveOverlayLayout(tree("hitTestInvisible"));
    for (const key of ["parent", "parent/quad", "parent/inner", "child/visual", "grandchild/visual"]) {
      expect(all.entries.get(key)).toMatchObject({ interactive: true, hitTestable: false });
    }
    const self = resolveOverlayLayout(tree("selfHitTestInvisible"));
    for (const key of ["parent", "parent/quad", "parent/inner"]) expect(self.entries.get(key)).toMatchObject({ hitTestable: false });
    for (const key of ["child", "child/visual", "grandchild/visual"]) expect(self.entries.get(key)!.hitTestable).toBeUndefined();
    expect(self.actors.every(entry => entry.visible)).toBe(true);
  });

  it("keeps a Hidden label's size in a placed panel, which a Collapsed one frees", () => {
    const box = actor("box", [component("overlay", "2DOverlayBoxComponent", { width: 1000, height: 1000 })]);
    const panel = actor("panel", [component("quad", "2DPanelComponent", { layoutContainer: { paddingLeft: 10, paddingRight: 10 } })], "box");
    const label = (state: SerializedActor["visibility"]) => ({ ...actor("label", [component("text", "2DTextComponent", label5())], "panel"), ...(state ? { visibility: state } : {}) });
    const label5 = () => ({ text: "abcde", size: 32, wrapWidth: 0, wrapHeight: 0 });
    expect(rect(resolveOverlayLayout([box, panel, label("hidden")], measured), "panel/quad")).toMatchObject({ width: 120, height: 33 });
    expect(rect(resolveOverlayLayout([box, panel, label("collapsed")], measured), "panel/quad")).toMatchObject({ width: 20, height: 0 });
  });

  it("does not read a 2D component's stored visible, nor change a world actor's", () => {
    const result = resolveOverlayLayout(column(undefined, { visible: false }));
    expect(result.entries.get("column/b")!.drawn).toBeUndefined();
    expect(rect(result, "column/c")).toMatchObject({ y: -100 });
    expect(laid(result, "column").components.find(c => c.id === "b")!.properties).not.toHaveProperty("visible");
    const world = { ...actor("world", []), visible: false };
    expect(resolveOverlayLayout([world]).actors[0]).toBe(world);
  });
});

describe("a 2D Panel beside another visual at its actor's root", () => {
  /** A panel with no Texture scaled to 500 × 90 and a "Row" label, both at the actor's root, as a list item Class has them. */
  const parts = (prefix: string): SerializedComponent[] => {
    const panel = component(`${prefix}-panel`, "2DPanelComponent", { tint: [0.2, 0.4, 0.5, 1] });
    panel.transform!.scale = [5, 0.9, 1];
    return [panel, component(`${prefix}-label`, "2DTextComponent", label("Row"))];
  };
  const list = actor("list", [component("items", "2DVirtualizedListComponent", { width: 560, height: 700, itemClassId: "Item", itemCount: 3, itemWidth: 500, itemHeight: 100, gap: 0, overscan: 0 })]);
  const item = { ...actor("item", parts("item"), "list"), properties: { itemIndex: 0, virtualizedContainerId: "items" } };
  const column = actor("column", [component("box", "2DVerticalBoxComponent", { widthMode: "fixed", heightMode: "fixed", width: 500, height: 500 })]);
  const row = actor("row", parts("row"), "column");

  it("keeps the actor's own size, so its label draws in a list item and in a box, as it does free", () => {
    const result = resolveOverlayLayout([list, item, column, row, actor("free", parts("free"))], measured);
    for (const id of ["item", "row", "free"]) {
      // The empty panel no longer sizes the whole actor, label included, to nothing.
      expect([rect(result, id).width, rect(result, id).height], id).toEqual([500, 90]);
      expect([rect(result, `${id}/${id}-label`).width, rect(result, `${id}/${id}-label`).height], id).toEqual([rect(result, "free/free-label").width, 33]);
    }
    expect(rect(result, "free/free-label").width).toBeGreaterThan(0);
  });

  it("still sizes a panel that is its actor's only visual to its content: an empty one is no taller than nothing", () => {
    // The column's default slot fills its width; the height is the panel's content, which it has none of.
    const alone = actor("alone", [parts("alone")[0]!], "column");
    expect(rect(resolveOverlayLayout([column, alone], measured), "alone")).toMatchObject({ width: 500, height: 0 });
  });
});
