import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { componentPaddingPropertyRows, keepSlottedPosition, overlayPaddingPropertyRows, overlaySlotPropertyRows, slottedComponentTransformRows, slottedTransformRows } from "./overlay-slot-property-rows";
import { componentPropertyRows, type ComponentPropertyContext } from "./component-property-rows";

import { spatialTransformPropertyRows } from "./transform-property-rows";

const context: ComponentPropertyContext = { sortingLayers: ["Default"], collisionLayers: ["Default"], assetLabel: () => undefined, physicsWorld: "2d", onPickAsset: () => {} };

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
  it("shows an unset alignment as inherited from a box parent, and stores only what differs", () => {
    const doc = document();
    const own = overlaySlotPropertyRows([doc.get("c")], doc.lookup, doc.update(["c"]));
    expect(row(own, "actor-slot-horizontalAlignment")).toMatchObject({ kind: "alignment", value: null, inheritedValue: "right", defaultValue: null, mixed: false });
    expect(row(own, "actor-slot-horizontalAlignment").label).toBe("Horizontal Alignment");
    const vertical = row(own, "actor-slot-verticalAlignment");
    if (vertical.kind !== "alignment") throw new Error("expected an alignment row");
    expect(vertical.options.map((option) => [option.label, option.glyph])).toEqual([["Top", "start"], ["Center", "center"], ["Bottom", "end"], ["Fill", "fill"]]);
    vertical.onChange("bottom");
    expect(doc.get("c").layoutSlot).toEqual({ verticalAlignment: "bottom", marginLeft: 0, marginTop: 0, marginRight: 0, marginBottom: 0 });
    // The parent's value, and Reset, unset it again.
    vertical.onChange("top");
    expect(doc.get("c").layoutSlot).toBeUndefined();
    vertical.onChange("fill");
    vertical.onChange(null);
    expect(doc.get("c").layoutSlot).toBeUndefined();
  });

  it("edits a mixed multi-selection: one alignment for all, one Margin field with each side mixed or shared", () => {
    const doc = document();
    const rows = overlaySlotPropertyRows([doc.get("a"), doc.get("b")], doc.lookup, doc.update(["a", "b"]));
    const horizontal = row(rows, "actor-slot-horizontalAlignment"), margin = row(rows, "actor-slot-margin");
    expect(rows.map((entry) => entry.label)).toEqual(["Horizontal Alignment", "Vertical Alignment", "Margin"]);
    expect(horizontal).toMatchObject({ value: null, mixed: true });
    expect(row(rows, "actor-slot-verticalAlignment")).toMatchObject({ value: null, inheritedValue: "center", mixed: false });
    // Left, Top, Right, Bottom.
    expect(margin).toMatchObject({ kind: "margin", mixed: true, mixedSides: [true, false, false, false], itemValues: [[0, 0, 0, 0], [0.25, 0, 0, 0]] });
    if (margin.kind !== "margin" || horizontal.kind !== "alignment") throw new Error("unexpected row kinds");
    margin.onItemValuesChange!([[0.5, 0, 0, 0], [0.75, 0, 0.1, 0]]);
    expect([doc.get("a").layoutSlot, doc.get("b").layoutSlot?.marginRight]).toEqual([{ marginLeft: 0.5, marginTop: 0, marginRight: 0, marginBottom: 0 }, 0.1]);
    margin.onChange([1, 2, 3, 4]);
    expect(doc.get("b").layoutSlot).toEqual({ horizontalAlignment: "right", marginLeft: 1, marginTop: 2, marginRight: 3, marginBottom: 4 });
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

describe("component Slot and Padding rows", () => {
  const hit: SerializedComponent = { id: "hit", classId: "2DButtonComponent", properties: {} };
  const label: SerializedComponent = { id: "label", classId: "2DTextComponent", parentId: "hit", properties: {} };

  it("shows a slotted component's Slot rows in the component card, written as its layoutSlot property", () => {
    const writes: Array<[string, unknown]> = [];
    const rows = componentPropertyRows("button", label, (key, value) => writes.push([key, value]), { ...context, actorComponents: () => [hit, label] });
    expect(rows.slice(0, 3).map((entry) => entry.label)).toEqual(["Horizontal Alignment", "Vertical Alignment", "Margin"]);
    const [horizontal, , margin] = rows;
    if (horizontal?.kind !== "alignment" || margin?.kind !== "margin") throw new Error("expected alignment and margin rows");
    expect(horizontal).toMatchObject({ value: null, inheritedValue: "center", defaultValue: null });
    horizontal.onChange("right");
    margin.onChange([0.1, 0.2, 0.3, 0.4]);
    expect(writes).toEqual([
      ["layoutSlot", { horizontalAlignment: "right", marginLeft: 0, marginTop: 0, marginRight: 0, marginBottom: 0 }],
      ["layoutSlot", { marginLeft: 0.1, marginTop: 0.2, marginRight: 0.3, marginBottom: 0.4 }],
    ]);
    expect(componentPropertyRows("button", { ...label, parentId: null }, () => {}, { ...context, actorComponents: () => [hit, label] })
      .some((entry) => entry.label === "Horizontal Alignment")).toBe(false);
  });

  it("gives a slot-parent component Padding rows and a slotted one a transform without Position", () => {
    const writes: Array<[string, unknown]> = [];
    const [padding] = componentPaddingPropertyRows("button", hit, (key, value) => writes.push([key, value]));
    if (padding?.kind !== "margin") throw new Error("expected a margin row");
    expect(padding).toMatchObject({ label: "Padding", value: [0, 0, 0, 0], min: 0 });
    padding.onChange([0, 0.25, 0, 0]);
    expect(writes).toEqual([["layoutPadding", { left: 0, top: 0.25, right: 0, bottom: 0 }]]);
    expect(componentPaddingPropertyRows("button", label, () => {})).toEqual([]);
    const transform = spatialTransformPropertyRows("label", "2d", identitySerializedTransform(), () => {});
    expect(slottedComponentTransformRows(transform, label, [hit, label]).map((entry) => entry.id)).toEqual(["label-z-order", "label-rotation", "label-scale"]);
  });

  it("keeps slotted actors' stored X and Y when a mixed selection's Position is edited", () => {
    const doc = document();
    const moved = (actor: SerializedActor) => ({ ...actor, transform: { ...actor.transform, position: [5, 6, 2] as [number, number, number] } });
    expect(keepSlottedPosition(doc.get("a"), moved(doc.get("a")), doc.lookup).transform.position).toEqual([0, 0, 2]);
    expect(keepSlottedPosition(doc.get("free"), moved(doc.get("free")), doc.lookup).transform.position).toEqual([5, 6, 2]);
  });
});

describe("Padding rows", () => {
  it("edits the padding of slot parents without a layout box, omitting it at 0", () => {
    const doc = document();
    expect(overlayPaddingPropertyRows([doc.get("column")], doc.update(["column"]))).toEqual([]);
    expect(overlayPaddingPropertyRows([doc.get("a")], doc.update(["a"]))).toEqual([]);
    const padding = row(overlayPaddingPropertyRows([doc.get("panel")], doc.update(["panel"])), "actor-padding");
    expect(padding.label).toBe("Padding");
    if (padding.kind !== "margin") throw new Error("expected a margin row");
    padding.onChange([0.5, 0.1, 0.2, 0.3]);
    expect(doc.get("panel").layoutPadding).toEqual({ left: 0.5, top: 0.1, right: 0.2, bottom: 0.3 });
    padding.onChange([0, 0, 0, 0]);
    expect(doc.get("panel")).not.toHaveProperty("layoutPadding");
  });
});
