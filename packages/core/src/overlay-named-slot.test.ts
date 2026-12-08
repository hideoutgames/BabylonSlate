import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "./scene";
import { resolveOverlayLayout, type OverlayLayoutRect } from "./overlay-layout";
import { normalizeOverlayLayoutSlot, overlayNamedSlotComponent, overlaySlotSchema, resolvedOverlayActorSlot } from "./overlay-slot";
import type { Text2DFontSource } from "./text2d-layout";

const component = (id: string, classId: string, properties: Record<string, unknown> = {}, parentId: string | null = null): SerializedComponent =>
  ({ id, classId, properties, parentId, transform: identitySerializedTransform() });
const actor = (id: string, components: SerializedComponent[], parentId: string | null = null, extra: Partial<SerializedActor> = {}): SerializedActor =>
  ({ ...createActor(id, id, { classId: "SceneLayerActor" }), parentId, components, ...extra });
/** Every glyph 50 × (70 + 20) at the 100 px reference: a 32 px glyph is 0.2 units wide, a line 0.33 high. */
const source: Text2DFontSource = { glyph: () => ({ width: 50, ascent: 70, descent: 20 }), pixelGlyph: () => null, pixelLine: () => null };
const options = { pixelsPerUnit: 100, text: { source } };
const text = (id: string, value: string) => component(id, "2DTextComponent", { text: value, size: 32, wrapWidth: 0, wrapHeight: 0 });
const round = (value: number) => Math.round(value * 1e6) / 1e6;
const edges = (rect: OverlayLayoutRect) => ({ left: round(rect.x - rect.width / 2), top: round(rect.y + rect.height / 2), width: round(rect.width), height: round(rect.height) });

/**
 * A Card instance: a fixed 400 × 300 px Vertical Box holding a header text, then a Named Slot "Content", then a
 * Named Slot "Footer". Its children are placed in the box from its top-left corner (Fill alignment on the box's width).
 */
const card = (id: string, parentId: string | null = null, slots: SerializedComponent[] = [
  component("content", "2DNamedSlotComponent", { slotName: "Content", layoutSlot: { horizontalAlignment: "left" } }, "frame"),
  component("footer", "2DNamedSlotComponent", { slotName: "Footer", layoutSlot: { horizontalAlignment: "left" } }, "frame"),
]) => actor(id, [
  component("frame", "2DVerticalBoxComponent", { width: 400, height: 300 }),
  { ...text("header", "Ab"), parentId: "frame", properties: { ...text("header", "Ab").properties, layoutSlot: { horizontalAlignment: "left" } } },
  ...slots,
], parentId);
const child = (id: string, parentId: string, slotName?: string, value = "Xyz") =>
  actor(id, [text(`${id}-text`, value)], parentId, slotName === undefined ? {} : { layoutSlot: { slotName } });

describe("2D Named Slot routing", () => {
  it("places a child naming a Named Slot inside it, at its top-left, and the slot hugs it", () => {
    const result = resolveOverlayLayout([card("card"), child("item", "card", "Content")], options);
    const slot = edges(result.entries.get("card/content")!.rect), item = edges(result.entries.get("item")!.rect);
    // The box's top is 1.5 above its centre; the header (0.33 high) comes first.
    expect(slot).toEqual({ left: -2, top: 1.17, width: 0.6, height: 0.33 });
    expect(item).toEqual(slot);
  });

  it.each([
    ["no slot name", undefined],
    ["a slot name no Named Slot has", "Sidebar"],
  ])("places a child with %s in the actor's root box, after the Class's own children", (_label, slotName) => {
    const result = resolveOverlayLayout([card("card"), child("item", "card", slotName)], options);
    // Header 0.33, two empty Named Slots 0 high, then the child: its top is 1.5 - 0.33 = 1.17.
    expect(edges(result.entries.get("item")!.rect)).toMatchObject({ left: -2, top: 1.17, width: 4 });
    expect(edges(result.entries.get("card/content")!.rect)).toMatchObject({ width: 0, height: 0 });
  });

  it("places each child in the slot it names and goes to the first of duplicate names", () => {
    const duplicated = card("card", null, [
      component("content", "2DNamedSlotComponent", { slotName: "Content", layoutSlot: { horizontalAlignment: "left" } }, "frame"),
      component("again", "2DNamedSlotComponent", { slotName: "Content", layoutSlot: { horizontalAlignment: "left" } }, "frame"),
      component("footer", "2DNamedSlotComponent", { slotName: "Footer", layoutSlot: { horizontalAlignment: "left" } }, "frame"),
    ]);
    const result = resolveOverlayLayout([duplicated, child("a", "card", "Content"), child("b", "card", "Footer", "Q")], options);
    expect(edges(result.entries.get("card/again")!.rect)).toMatchObject({ width: 0, height: 0 });
    expect(edges(result.entries.get("a")!.rect)).toEqual(edges(result.entries.get("card/content")!.rect));
    // The footer slot comes after the content slot: 1.5 - 0.33 - 0.33.
    expect(edges(result.entries.get("b")!.rect)).toEqual({ left: -2, top: 0.84, width: 0.2, height: 0.33 });
  });

  it("does not route into a Named Slot with an empty Slot Name", () => {
    const unnamed = card("card", null, [component("content", "2DNamedSlotComponent", { slotName: "" }, "frame")]);
    const result = resolveOverlayLayout([unnamed, child("item", "card", "")], options);
    expect(edges(result.entries.get("item")!.rect)).toMatchObject({ top: 1.17, width: 4 });
    expect(overlayNamedSlotComponent(unnamed.components, "")).toBeUndefined();
  });

  it("hides and takes no cell for what a Collapsed Named Slot holds, and draws nothing for a Hidden one's", () => {
    const collapsed = card("card", null, [component("content", "2DNamedSlotComponent", { slotName: "Content", visibility: "collapsed" }, "frame")]);
    const result = resolveOverlayLayout([collapsed, child("item", "card", "Content")], options);
    expect(result.entries.get("item")).toMatchObject({ drawn: false });
    const hidden = card("card", null, [component("content", "2DNamedSlotComponent", { slotName: "Content", visibility: "hidden", layoutSlot: { horizontalAlignment: "left" } }, "frame")]);
    const shown = resolveOverlayLayout([hidden, child("item", "card", "Content")], options);
    expect(shown.entries.get("item")).toMatchObject({ drawn: false });
    expect(edges(shown.entries.get("item")!.rect)).toMatchObject({ width: 0.6, height: 0.33 });
  });

  it("routes an instance placed in another instance's Named Slot, and a child of that inner instance into its own slot", () => {
    const outer = card("outer");
    const inner = { ...card("inner", "outer"), layoutSlot: { slotName: "Content", horizontalAlignment: "left" as const } };
    const result = resolveOverlayLayout([outer, inner, child("deep", "inner", "Footer", "Q")], options);
    const innerRect = edges(result.entries.get("inner")!.rect);
    expect(innerRect).toMatchObject({ left: -2, top: 1.17, width: 4, height: 3 });
    // Inside the inner card: its header, its empty Content slot, then Footer holding the text.
    expect(edges(result.entries.get("deep")!.rect)).toEqual({ left: -2, top: round(1.17 - 0.33), width: 0.2, height: 0.33 });
  });

  it("gives the routed child the Named Slot's schema: an Overlay Box's Left / Top defaults", () => {
    const parent = card("card");
    expect(overlaySlotSchema(parent, "Content")).toMatchObject({ kind: "cell", defaults: { horizontalAlignment: "left", verticalAlignment: "top" } });
    expect(overlaySlotSchema(parent)).toMatchObject({ kind: "stack" });
    expect(resolvedOverlayActorSlot({ layoutSlot: { slotName: "Content" } }, parent).horizontalAlignment).toBe("left");
    expect(normalizeOverlayLayoutSlot({ slotName: "" })).toBeUndefined();
  });
});
