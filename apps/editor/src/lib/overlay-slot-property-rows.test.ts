import { describe, expect, it } from "vitest";
import { createActor, type SerializedActor } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { overlayPaddingPropertyRows, overlaySlotPropertyRows, slottedTransformRows } from "./overlay-slot-property-rows";
import { spatialTransformPropertyRows } from "./transform-property-rows";

const text = (id: string, parentId: string, extra: Partial<SerializedActor> = {}) =>
  ({ ...createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: "text", classId: "2DTextComponent", properties: {} }] }), ...extra });

function document() {
  let actors: SerializedActor[] = [
    createActor("panel", "Panel", { classId: "SceneLayerActor", components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }),
    createActor("column", "Column", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: { horizontalAlignment: "end" } }] }),
    text("a", "panel"),
    text("b", "panel", { layoutSlot: { horizontalAlignment: "right", marginLeft: 0.25, marginRight: 0, marginTop: 0, marginBottom: 0 } }),
    text("c", "column"),
    createActor("free", "Free"),
  ];
  const lookup = (id: string) => actors.find((actor) => actor.id === id);
  const update = (ids: string[]) => (change: (actor: SerializedActor) => SerializedActor) => {
    actors = actors.map((actor) => ids.includes(actor.id) ? change(actor) : actor);
  };
  return { lookup, update, get: (id: string) => lookup(id)! };
}
const row = (rows: PropertyRow[], id: string) => rows.find((entry) => entry.id === id)!;

describe("Slot rows", () => {
  it("shows each slotted actor's resolved alignment, following a box parent when unset, and stores only what differs", () => {
    const doc = document();
    const own = overlaySlotPropertyRows([doc.get("c")], doc.lookup, doc.update(["c"]));
    expect(row(own, "actor-slot-horizontalAlignment")).toMatchObject({ value: "right", defaultValue: "right" });
    const vertical = row(own, "actor-slot-verticalAlignment");
    if (vertical.kind !== "enum") throw new Error("expected an enum row");
    expect(vertical.options.map((option) => option.label)).toEqual(["Top", "Center", "Bottom", "Fill"]);
    vertical.onChange("bottom");
    expect(doc.get("c").layoutSlot).toEqual({ verticalAlignment: "bottom", marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 });
    vertical.onChange("top");
    expect(doc.get("c").layoutSlot).toBeUndefined();
  });

  it("edits a mixed multi-selection: one alignment for all, each margin from its own value", () => {
    const doc = document();
    const rows = overlaySlotPropertyRows([doc.get("a"), doc.get("b")], doc.lookup, doc.update(["a", "b"]));
    const horizontal = row(rows, "actor-slot-horizontalAlignment"), margin = row(rows, "actor-slot-marginLeft");
    expect(horizontal).toMatchObject({ value: "center", mixed: true });
    expect(margin).toMatchObject({ mixed: true, itemValues: [0, 0.25] });
    if (margin.kind !== "number" || horizontal.kind !== "enum") throw new Error("unexpected row kinds");
    margin.onItemValuesChange!([0.5, 0.75]);
    expect([doc.get("a").layoutSlot?.marginLeft, doc.get("b").layoutSlot?.marginLeft]).toEqual([0.5, 0.75]);
    horizontal.onChange("fill");
    expect([doc.get("a").layoutSlot?.horizontalAlignment, doc.get("b").layoutSlot?.horizontalAlignment]).toEqual(["fill", "fill"]);
  });

  it("offers no Slot rows unless every selected actor is slotted", () => {
    const doc = document();
    expect(overlaySlotPropertyRows([doc.get("a"), doc.get("free")], doc.lookup, doc.update([]))).toEqual([]);
  });

  it("replaces Position and gives a reason where Fill sets the size", () => {
    const doc = document();
    const transform = (actor: SerializedActor) => spatialTransformPropertyRows("actor", "2d", actor.transform, () => {});
    const free = slottedTransformRows(transform(doc.get("free")), [doc.get("free")], doc.lookup);
    expect(free.some((entry) => entry.id === "actor-position")).toBe(true);
    const slotted = slottedTransformRows(transform(doc.get("a")), [doc.get("a")], doc.lookup);
    expect(slotted.map((entry) => entry.id)).toEqual(["actor-z-order", "actor-rotation", "actor-scale"]);
    expect(row(slotted, "actor-scale")).not.toHaveProperty("disabled");
    const filled = { ...doc.get("a"), layoutSlot: { horizontalAlignment: "fill" as const, verticalAlignment: "fill" as const, marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 } };
    expect(row(slottedTransformRows(transform(filled), [filled], doc.lookup), "actor-scale")).toMatchObject({ disabled: true, status: "Fill sets the width and height" });
  });
});

describe("Padding rows", () => {
  it("edits the padding of slot parents without a layout box, omitting it at 0", () => {
    const doc = document();
    expect(overlayPaddingPropertyRows([doc.get("column")], doc.update(["column"]))).toEqual([]);
    expect(overlayPaddingPropertyRows([doc.get("a")], doc.update(["a"]))).toEqual([]);
    const left = row(overlayPaddingPropertyRows([doc.get("panel")], doc.update(["panel"])), "actor-padding-left");
    expect(left.label).toBe("Padding Left");
    if (left.kind !== "number") throw new Error("expected a number row");
    left.onChange(0.5);
    expect(doc.get("panel").layoutPadding).toEqual({ left: 0.5, right: 0, top: 0, bottom: 0 });
    left.onChange(0);
    expect(doc.get("panel")).not.toHaveProperty("layoutPadding");
  });
});
