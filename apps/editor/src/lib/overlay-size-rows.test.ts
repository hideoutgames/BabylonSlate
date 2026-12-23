import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import {
  overlayComponentSizeCandidate, overlaySizeCandidate, overlaySizeDrivable, overlaySizeEdit, overlayOwnSize, overlaySizePixels, overlaySizeRow, overlaySizeOwner, withOverlaySizeEdit,
  type OverlaySizeEdit, type OverlaySizeItem,
} from "./overlay-size-rows";

/** A 100 x 100 pixel visual (a 2D Panel at scale 1) at its own scale, under no inherited scale. */
const item = (scale: [number, number], extra: Partial<OverlaySizeItem> = {}): OverlaySizeItem =>
  ({ natural: [100, 100], inherited: [1, 1], scale: [scale[0], scale[1], 1], ...extra });
const vector = (row: PropertyRow) => {
  if (row.kind !== "vector3") throw new Error("expected a vector row");
  return row;
};

describe("Size and Scale", () => {
  it("shows the drawn size in pixels: natural size (layer units, which are pixels) times its own and inherited scale", () => {
    expect(overlaySizePixels(item([2, 0.5]))).toEqual([200, 50]);
    // A 200 x 100 px Texture is 200 x 100 layer units at scale 1.
    expect(overlaySizePixels(item([1, 1], { natural: [200, 100] }))).toEqual([200, 100]);
    // A parent scaled 3 x 2 draws it larger; a flipped scale is still a positive size.
    expect(overlaySizePixels(item([-1, 1], { inherited: [3, 2] }))).toEqual([300, 200]);
  });

  it("writes the scale that draws the entered pixels, keeping a flipped sign and making a zero scale positive", () => {
    expect(overlaySizeEdit(item([2, 1]), [300, 100])).toEqual({ scale: [3, 1, 1] });
    expect(overlaySizeEdit(item([-2, 1]), [300, 100])).toEqual({ scale: [-3, 1, 1] });
    expect(overlaySizeEdit(item([0, 1]), [50, 100])).toEqual({ scale: [0.5, 1, 1] });
    // Inherited scale divides out: 96 px under a 2x parent, natural 48 px, is scale 1.
    expect(overlaySizeEdit(item([4, 1], { natural: [48, 32], inherited: [2, 1] }), [96, 32])).toEqual({ scale: [1, 1, 1] });
    // Nothing changed, nothing written; an axis layout sets is never written.
    expect(overlaySizeEdit(item([2, 1]), [200, 100])).toBeNull();
    expect(overlaySizeEdit(item([2, 1]), [300, 400], { disabledAxes: [true, false] })).toEqual({ scale: [2, 4, 1] });
  });

  it("resets to the natural size: scale 1, and a text unwrapped", () => {
    expect(overlaySizeEdit(item([-3, 0.25]), [0, 0], { reset: true })).toEqual({ scale: [1, 1, 1] });
    const text = item([2, 2], { text: { unwrapped: [50, 20] } });
    expect(overlaySizeEdit(text, [0, 0], { reset: true })).toEqual({ scale: [1, 1, 1], wrap: { wrapWidth: 0, wrapHeight: 0 } });
  });

  it("sizes a single 2D Text through its wrap in pixels, as the transform box does, keeping its scale", () => {
    // Measured 50 x 25 px at scale 2 under a 1.5x parent: 150 x 75 px drawn.
    const text = item([2, 2], { natural: [50, 25], inherited: [1.5, 1.5], text: { unwrapped: [50, 25] } });
    expect(overlaySizePixels(text)).toEqual([150, 75]);
    // 300 px drawn is 100 px of the text's own units.
    expect(overlaySizeEdit(text, [300, 75])).toEqual({ wrap: { wrapWidth: expect.closeTo(100, 6) } });
    // A zero-scaled text draws nothing, so its wrap cannot be derived: it keeps Scale.
    expect(overlaySizeDrivable({ ...text, scale: [0, 2, 1] })).toBe(false);
    expect(overlaySizeDrivable(item([0, 1]))).toBe(true);
    expect(overlaySizeDrivable(item([1, 1], { natural: [0, 1] }))).toBe(false);
  });

  it("sizes a component that has its own Width and Height through them, keeping its scale, so it is never stretched", () => {
    // A 400 x 60 px Text Input at scale 1: 700 x 80 px writes its Width and Height, not a 1.75 x 1.33 scale.
    const input = item([1, 1], { natural: [400, 60], own: { width: 400, height: 60 } });
    expect(overlaySizeEdit(input, [700, 80])).toEqual({ size: { width: 700, height: 80 } });
    expect(overlaySizeEdit(input, [400, 80])).toEqual({ size: { height: 80 } });
    // Already stretched 2x under a 1.5x parent: the property is the drawn size over both, and the scale stays.
    const stretched = item([2, -1], { natural: [400, 60], inherited: [1.5, 1.5], own: { width: 400, height: 60 } });
    expect(overlaySizeEdit(stretched, [900, 90])).toEqual({ size: { width: expect.closeTo(300, 6) } });
    // A list whose height is its items (Height Mode Content) has only its Width: the other axis is still its scale.
    const list = item([1, 1], { natural: [400, 300], own: { width: 400 } });
    expect(overlaySizeEdit(list, [500, 600])).toEqual({ scale: [1, 2, 1], size: { width: 500 } });
    // Reset: scale 1 and the class's default Width and Height, which the row shows as its default.
    const resized = item([2, 1], { natural: [700, 80], own: { width: 400, height: 60 } });
    expect(overlaySizeEdit(resized, [0, 0], { reset: true })).toEqual({ scale: [1, 1, 1], size: { width: 400, height: 60 } });
    const row = vector(overlaySizeRow("actor-size", [resized], { write: () => {} }));
    expect(row).toMatchObject({ value: [1400, 80, 0], defaultValue: [400, 60, 0], description: "Drawn size in pixels; editing it sets this element's Width and Height." });
    // Drawn at no scale, the property cannot be derived: it keeps Scale.
    expect(overlaySizeDrivable({ ...input, scale: [0, 1, 1] })).toBe(false);
  });
});

describe("Size row", () => {
  it("shows Width and Height in pixels with the Scale row's lock, and resets each element to its own natural size", () => {
    const writes: Array<ReadonlyArray<OverlaySizeEdit | null>> = [];
    const onLinkedChange = () => {};
    const row = vector(overlaySizeRow("actor-size", [item([2, 1])], { link: { linked: true, onLinkedChange }, write: (edits) => writes.push(edits) }));
    expect(row).toMatchObject({ label: "Size", unit: "px", axes: ["W", "H"], value: [200, 100, 0], defaultValue: [100, 100, 0], linked: true, onLinkedChange });
    row.onChange([300, 150, 0]);
    row.onChange(row.defaultValue!);
    expect(writes).toEqual([[{ scale: [3, 1.5, 1] }], [{ scale: [1, 1, 1] }]]);
  });

  it("shows a multi-selection's differing sizes as mixed and sizes each element by its own natural size, in one write", () => {
    const writes: Array<ReadonlyArray<OverlaySizeEdit | null>> = [];
    // A panel at scale 2 x 1 and a 200 x 100 px texture at scale 0.5: 200 x 100 and 100 x 50 px.
    const row = vector(overlaySizeRow("actor-size", [item([2, 1]), item([0.5, 0.5], { natural: [200, 100] })], { write: (edits) => writes.push(edits) }));
    expect(row).toMatchObject({ value: [200, 100, 0], mixed: true, mixedAxes: [true, true, false], itemValues: [[200, 100, 0], [100, 50, 0]] });
    // One Width for both: each takes the scale that draws it.
    row.onAxisChange!(0, 400);
    // A linked edit scales each from its own values (the grid computes them) and reports them per item.
    row.onItemValuesChange!([[400, 200, 0], [200, 100, 0]]);
    expect(writes).toEqual([
      [{ scale: [4, 1, 1] }, { scale: [2, 0.5, 1] }],
      [{ scale: [4, 2, 1] }, { scale: [1, 1, 1] }],
    ]);
    // Reset gives each its own natural size.
    row.onChange(row.defaultValue!);
    expect(writes.at(-1)).toEqual([{ scale: [1, 1, 1] }, { scale: [1, 1, 1] }]);
  });

  it("disables an axis layout sets, showing the laid-out size and why, and all of it when layout sets both", () => {
    const fill = item([9, 1], { laid: [700, 200] });
    const writes: Array<ReadonlyArray<OverlaySizeEdit | null>> = [];
    const row = vector(overlaySizeRow("actor-size", [fill], { status: { width: "Fill sets the width" }, write: (edits) => writes.push(edits) }));
    expect(row).toMatchObject({ value: [700, 100, 0], disabledAxes: [true, false, false], status: "Fill sets the width" });
    expect(row.disabled).toBeUndefined();
    row.onChange([500, 300, 0]);
    expect(writes).toEqual([[{ scale: [9, 3, 1] }]]);
    const both = overlaySizeRow("actor-size", [fill], { status: { width: "Fill sets the width", height: "Fill sets the height" }, write: () => {} });
    expect(both).toMatchObject({ value: [700, 200, 0], disabled: true, status: "Fill sets the width; Fill sets the height" });
    expect("defaultValue" in both).toBe(false);
  });
});

describe("Size candidates", () => {
  const actor = (components: SerializedActor["components"]) => createActor("a", "A", { classId: "SceneLayerActor", components });
  it("shows Size for bounded 2D visuals, and Scale for none, an unbounded visual or 3D geometry", () => {
    expect(overlaySizeCandidate(actor([{ id: "p", classId: "2DPanelComponent", properties: {} }]))).toBe(true);
    expect(overlaySizeCandidate(actor([{ id: "b", classId: "2DVerticalBoxComponent", properties: {} }]))).toBe(true);
    expect(overlaySizeCandidate(actor([]))).toBe(false);
    expect(overlaySizeCandidate(actor([{ id: "f", classId: "2DFocusTargetComponent", properties: {} }]))).toBe(false);
    // A Sprite draws its asset's quad: bounded, alone or beside a panel.
    expect(overlaySizeCandidate(actor([{ id: "s", classId: "SpriteComponent", properties: {} }]))).toBe(true);
    expect(overlaySizeCandidate(actor([{ id: "p", classId: "2DPanelComponent", properties: {} }, { id: "s", classId: "SpriteComponent", properties: {} }]))).toBe(true);
    // A Tilemap is its painted tiles and a Particle its moving particles: no fixed size for Size to set.
    expect(overlaySizeCandidate(actor([{ id: "t", classId: "TilemapComponent", properties: {} }]))).toBe(false);
    expect(overlaySizeCandidate(actor([{ id: "p", classId: "2DPanelComponent", properties: {} }, { id: "f", classId: "ParticleComponent", properties: {} }]))).toBe(false);
    // UI controls, Painters and Joysticks measure their own Width and Height.
    for (const classId of ["2DProgressBarComponent", "2DSliderComponent", "2DPainterComponent", "2DJoystickComponent", "2DTextureComponent"]) {
      expect(overlaySizeCandidate(actor([{ id: "c", classId, properties: {} }]))).toBe(true);
    }
    expect(overlaySizeCandidate(actor([{ id: "p", classId: "2DPanelComponent", properties: {} }, { id: "m", classId: "MeshComponent", properties: {} }]))).toBe(false);
  });

  it("shows Size for a Prefab's Sprite only in a SceneLayerActor Class", () => {
    const sprite = { id: "s", classId: "SpriteComponent", properties: {} };
    expect(overlayComponentSizeCandidate(sprite, true)).toBe(true);
    expect(overlayComponentSizeCandidate(sprite)).toBe(false);
    expect(overlayComponentSizeCandidate({ id: "p", classId: "2DPanelComponent", properties: {} })).toBe(true);
  });

  it("resizes a lone 2D Text by its wrap, and writes that wrap to it", () => {
    const text = { id: "t", classId: "2DTextComponent", properties: { text: "Hi" }, transform: identitySerializedTransform() };
    expect(overlaySizeOwner(actor([text]))?.id).toBe("t");
    // Beside another visual, or moved within the actor, the actor itself is resized by its scale.
    expect(overlaySizeOwner(actor([text, { id: "p", classId: "2DPanelComponent", properties: {} }]))).toBeUndefined();
    expect(overlaySizeOwner(actor([{ ...text, transform: { ...identitySerializedTransform(), scale: [2, 1, 1] } }]))).toBeUndefined();
    const edited = withOverlaySizeEdit(actor([text]), { wrap: { wrapWidth: 120 } });
    expect(edited.components[0]!.properties).toEqual({ text: "Hi", wrapWidth: 120 });
    expect(edited.transform).toEqual(identitySerializedTransform());
  });

  it("resizes a lone form control, Painter or virtualized list by its own Width and Height, and writes them to it", () => {
    const part = (classId: string, properties: Record<string, unknown> = {}) => ({ id: "c", classId, properties, transform: identitySerializedTransform() });
    expect(overlayOwnSize(part("2DTextInputComponent"))).toEqual({ width: 400, height: 60 });
    expect(overlayOwnSize(part("2DPainterComponent"))).toEqual({ width: 1000, height: 1000 });
    expect(overlayOwnSize(part("2DVirtualizedListComponent"))).toEqual({ width: 400, height: 400 });
    expect(overlayOwnSize(part("2DVirtualizedGridComponent", { heightMode: "content" }))).toEqual({ width: 400 });
    // A panel is its scale, a text its wrap, and another layout box keeps its scale.
    for (const classId of ["2DPanelComponent", "2DTextComponent", "2DVerticalBoxComponent"]) expect(overlayOwnSize(part(classId))).toBeUndefined();
    const input = part("2DTextInputComponent", { placeholder: "Name" });
    expect(overlaySizeOwner(actor([input]))?.id).toBe("c");
    expect(overlaySizeOwner(actor([input, { id: "p", classId: "2DPanelComponent", properties: {} }]))).toBeUndefined();
    const edited = withOverlaySizeEdit(actor([input]), { size: { width: 700, height: 80 } });
    expect(edited.components[0]!.properties).toEqual({ placeholder: "Name", width: 700, height: 80 });
    expect(edited.transform).toEqual(identitySerializedTransform());
  });
});
