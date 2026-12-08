import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import {
  overlayComponentSizeCandidate, overlaySizeCandidate, overlaySizeDrivable, overlaySizeEdit, overlaySizePixels, overlaySizeRow, overlaySizeText, withOverlaySizeEdit,
  type OverlaySizeEdit, type OverlaySizeItem,
} from "./overlay-size-rows";

/** A 1 x 1 layer unit visual (a 2D Panel) at its own scale, under no inherited scale. */
const item = (scale: [number, number], extra: Partial<OverlaySizeItem> = {}): OverlaySizeItem =>
  ({ natural: [1, 1], inherited: [1, 1], scale: [scale[0], scale[1], 1], ...extra });
const vector = (row: PropertyRow) => {
  if (row.kind !== "vector3") throw new Error("expected a vector row");
  return row;
};

describe("Size and Scale", () => {
  it("shows the drawn size in pixels: natural size times its own and inherited scale times Pixels Per Unit", () => {
    expect(overlaySizePixels(item([2, 0.5]), 100)).toEqual([200, 50]);
    // A 200 x 100 px Texture at 32 Pixels Per Unit is 6.25 x 3.125 units; at scale 1 it is its pixels again.
    expect(overlaySizePixels(item([1, 1], { natural: [6.25, 3.125] }), 32)).toEqual([200, 100]);
    // A parent scaled 3 x 2 draws it larger; a flipped scale is still a positive size.
    expect(overlaySizePixels(item([-1, 1], { inherited: [3, 2] }), 100)).toEqual([300, 200]);
  });

  it("writes the scale that draws the entered pixels, keeping a flipped sign and making a zero scale positive", () => {
    expect(overlaySizeEdit(item([2, 1]), [300, 100], 100)).toEqual({ scale: [3, 1, 1] });
    expect(overlaySizeEdit(item([-2, 1]), [300, 100], 100)).toEqual({ scale: [-3, 1, 1] });
    expect(overlaySizeEdit(item([0, 1]), [50, 100], 100)).toEqual({ scale: [0.5, 1, 1] });
    // Inherited scale and Pixels Per Unit divide out: 96 px under a 2x parent at 32 ppu, natural 1.5 units, is scale 1.
    expect(overlaySizeEdit(item([4, 1], { natural: [1.5, 1], inherited: [2, 1] }), [96, 32], 32)).toEqual({ scale: [1, 1, 1] });
    // Nothing changed, nothing written; an axis layout sets is never written.
    expect(overlaySizeEdit(item([2, 1]), [200, 100], 100)).toBeNull();
    expect(overlaySizeEdit(item([2, 1]), [300, 400], 100, { disabledAxes: [true, false] })).toEqual({ scale: [2, 4, 1] });
  });

  it("resets to the natural size: scale 1, and a text unwrapped", () => {
    expect(overlaySizeEdit(item([-3, 0.25]), [0, 0], 100, { reset: true })).toEqual({ scale: [1, 1, 1] });
    const text = item([2, 2], { text: { unwrapped: [0.5, 0.2] } });
    expect(overlaySizeEdit(text, [0, 0], 100, { reset: true })).toEqual({ scale: [1, 1, 1], wrap: { wrapWidth: 0, wrapHeight: 0 } });
  });

  it("sizes a single 2D Text through its wrap in pixels, as the transform box does, keeping its scale", () => {
    // Measured 0.5 x 0.25 units at scale 2 under a 1.5x parent: 150 x 75 px drawn.
    const text = item([2, 2], { natural: [0.5, 0.25], inherited: [1.5, 1.5], text: { unwrapped: [0.5, 0.25] } });
    expect(overlaySizePixels(text, 100)).toEqual([150, 75]);
    // 300 px drawn is 100 px of the text's own units.
    expect(overlaySizeEdit(text, [300, 75], 100)).toEqual({ wrap: { wrapWidth: expect.closeTo(100, 6) } });
    // At 50 Pixels Per Unit the wrap is still the text's drawn pixels over its scale: 300 px at scale 2 x 1.5 is 100 px.
    expect(overlaySizeEdit(text, [300, 37.5], 50)).toEqual({ wrap: { wrapWidth: expect.closeTo(100, 6) } });
    // A zero-scaled text draws nothing, so its wrap cannot be derived: it keeps Scale.
    expect(overlaySizeDrivable({ ...text, scale: [0, 2, 1] })).toBe(false);
    expect(overlaySizeDrivable(item([0, 1]))).toBe(true);
    expect(overlaySizeDrivable(item([1, 1], { natural: [0, 1] }))).toBe(false);
  });
});

describe("Size row", () => {
  it("shows Width and Height in pixels with the Scale row's lock, and resets each element to its own natural size", () => {
    const writes: Array<ReadonlyArray<OverlaySizeEdit | null>> = [];
    const onLinkedChange = () => {};
    const row = vector(overlaySizeRow("actor-size", [item([2, 1])], 100, { link: { linked: true, onLinkedChange }, write: (edits) => writes.push(edits) }));
    expect(row).toMatchObject({ label: "Size", unit: "px", axes: ["W", "H"], value: [200, 100, 0], defaultValue: [100, 100, 0], linked: true, onLinkedChange });
    row.onChange([300, 150, 0]);
    row.onChange(row.defaultValue!);
    expect(writes).toEqual([[{ scale: [3, 1.5, 1] }], [{ scale: [1, 1, 1] }]]);
  });

  it("shows a multi-selection's differing sizes as mixed and sizes each element by its own natural size, in one write", () => {
    const writes: Array<ReadonlyArray<OverlaySizeEdit | null>> = [];
    // A 2 x 1 panel and a 200 x 100 px texture at scale 0.5: 200 x 100 and 100 x 50 px.
    const row = vector(overlaySizeRow("actor-size", [item([2, 1]), item([0.5, 0.5], { natural: [2, 1] })], 100, { write: (edits) => writes.push(edits) }));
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
    const fill = item([9, 1], { laid: [7, 2] });
    const writes: Array<ReadonlyArray<OverlaySizeEdit | null>> = [];
    const row = vector(overlaySizeRow("actor-size", [fill], 100, { status: { width: "Fill sets the width" }, write: (edits) => writes.push(edits) }));
    expect(row).toMatchObject({ value: [700, 100, 0], disabledAxes: [true, false, false], status: "Fill sets the width" });
    expect(row.disabled).toBeUndefined();
    row.onChange([500, 300, 0]);
    expect(writes).toEqual([[{ scale: [9, 3, 1] }]]);
    const both = overlaySizeRow("actor-size", [fill], 100, { status: { width: "Fill sets the width", height: "Fill sets the height" }, write: () => {} });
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
    expect(overlaySizeText(actor([text]))?.id).toBe("t");
    // Beside another visual, or moved within the actor, the actor itself is resized by its scale.
    expect(overlaySizeText(actor([text, { id: "p", classId: "2DPanelComponent", properties: {} }]))).toBeUndefined();
    expect(overlaySizeText(actor([{ ...text, transform: { ...identitySerializedTransform(), scale: [2, 1, 1] } }]))).toBeUndefined();
    const edited = withOverlaySizeEdit(actor([text]), { wrap: { wrapWidth: 120 } });
    expect(edited.components[0]!.properties).toEqual({ text: "Hi", wrapWidth: 120 });
    expect(edited.transform).toEqual(identitySerializedTransform());
  });
});
