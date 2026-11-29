import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import {
  componentPaddingPropertyRows, componentSizeLimitPropertyRows, keepSlottedPosition, overlayContainerPropertyRows, overlaySizeLimitPropertyRows,
  overlaySlotPropertyRows, overlayTransformGroups, slottedComponentTransformRows,
} from "./overlay-slot-property-rows";
import { componentPropertyRows, type ComponentPropertyContext } from "./component-property-rows";
import { spatialTransformPropertyRows } from "./transform-property-rows";

const context: ComponentPropertyContext = { sortingLayers: ["Default"], collisionLayers: ["Default"], assetLabel: () => undefined, physicsWorld: "2d", onPickAsset: () => {} };

const text = (id: string, parentId: string, extra: Partial<SerializedActor> = {}) =>
  ({ ...createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: "text", classId: "2DTextComponent", properties: {} }] }), ...extra });
const surface = (id: string, parentId: string | null, extra: Partial<SerializedActor> = {}) =>
  ({ ...createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }), ...extra });

function document() {
  let actors: SerializedActor[] = [
    surface("panel", null),
    createActor("column", "Column", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: {} }] }),
    text("a", "panel"),
    text("b", "panel", { layoutSlot: { horizontalAlignment: "right", marginLeft: 0.25 } }),
    text("c", "column"),
    surface("d", "column", { layoutSlot: { size: "fill", fillWeight: 2 } }),
    createActor("free", "Free"),
  ];
  const lookup = (id: string) => actors.find((actor) => actor.id === id);
  const update = (ids: string[]) => (change: (actor: SerializedActor) => SerializedActor) => {
    actors = actors.map((actor) => ids.includes(actor.id) ? change(actor) : actor);
  };
  return { lookup, update, get: (id: string) => lookup(id)! };
}
const row = (rows: readonly PropertyRow[], id: string) => rows.find((entry) => entry.id === id)!;

describe("Slot rows", () => {
  it("follow the parent's kind: a stack offers Size and Fill Weight and Fill defaults, one cell Center defaults", () => {
    const doc = document();
    const stacked = overlaySlotPropertyRows([doc.get("c")], doc.lookup, doc.update(["c"]));
    expect(stacked.map((entry) => entry.label)).toEqual(["Size", "Fill Weight", "Horizontal Alignment", "Vertical Alignment", "Margin"]);
    expect(row(stacked, "actor-slot-horizontalAlignment")).toMatchObject({ kind: "alignment", value: "fill", defaultValue: "fill" });
    // Fill Weight only acts in a Fill cell, and says so while it cannot.
    expect(row(stacked, "actor-slot-fill-weight")).toMatchObject({ value: 1, disabled: true, status: "Used when Size is Fill" });
    const celled = overlaySlotPropertyRows([doc.get("a")], doc.lookup, doc.update(["a"]));
    expect(celled.map((entry) => entry.label)).toEqual(["Horizontal Alignment", "Vertical Alignment", "Margin"]);
    expect(row(celled, "actor-slot-verticalAlignment")).toMatchObject({ value: "center", defaultValue: "center" });
  });

  it("stores only the field a row writes, and Reset clears it back to the parent's default", () => {
    const doc = document();
    const vertical = row(overlaySlotPropertyRows([doc.get("c")], doc.lookup, doc.update(["c"])), "actor-slot-verticalAlignment");
    if (vertical.kind !== "alignment") throw new Error("expected an alignment row");
    vertical.onChange("bottom");
    expect(doc.get("c").layoutSlot).toEqual({ verticalAlignment: "bottom" });
    vertical.onChange(null);
    expect(doc.get("c").layoutSlot).toBeUndefined();
    const size = row(overlaySlotPropertyRows([doc.get("c")], doc.lookup, doc.update(["c"])), "actor-slot-size");
    if (size.kind !== "enum") throw new Error("expected an enum row");
    size.onChange("fill");
    expect(doc.get("c").layoutSlot).toEqual({ size: "fill" });
    expect(row(overlaySlotPropertyRows([doc.get("c")], doc.lookup, doc.update(["c"])), "actor-slot-fill-weight")).toMatchObject({ disabled: false });
  });

  it("edits a mixed multi-selection: one alignment for all, one Margin field with each side mixed or shared", () => {
    const doc = document();
    const rows = overlaySlotPropertyRows([doc.get("a"), doc.get("b")], doc.lookup, doc.update(["a", "b"]));
    const horizontal = row(rows, "actor-slot-horizontalAlignment"), margin = row(rows, "actor-slot-margin");
    expect(horizontal).toMatchObject({ value: "center", mixed: true });
    // Left, Top, Right, Bottom.
    expect(margin).toMatchObject({ kind: "margin", mixed: true, mixedSides: [true, false, false, false], itemValues: [[0, 0, 0, 0], [0.25, 0, 0, 0]] });
    if (margin.kind !== "margin" || horizontal.kind !== "alignment") throw new Error("unexpected row kinds");
    margin.onItemValuesChange!([[0.5, 0, 0, 0], [0.75, 0, 0.1, 0]]);
    expect([doc.get("a").layoutSlot, doc.get("b").layoutSlot]).toEqual([{ marginLeft: 0.5 }, { horizontalAlignment: "right", marginLeft: 0.75, marginRight: 0.1 }]);
    horizontal.onChange("fill");
    expect([doc.get("a").layoutSlot?.horizontalAlignment, doc.get("b").layoutSlot?.horizontalAlignment]).toEqual(["fill", "fill"]);
    // A selection across a stack and a single cell offers no Size rows.
    expect(overlaySlotPropertyRows([doc.get("a"), doc.get("c")], doc.lookup, doc.update([])).map((entry) => entry.label)).toEqual(["Horizontal Alignment", "Vertical Alignment", "Margin"]);
  });

  it("offers no Slot rows unless every selected actor is slotted", () => {
    const doc = document();
    expect(overlaySlotPropertyRows([doc.get("a"), doc.get("free")], doc.lookup, doc.update([]))).toEqual([]);
  });
});

describe("transform groups", () => {
  const transform = (actor: SerializedActor, onChange: (scale: number[]) => void = () => {}) =>
    spatialTransformPropertyRows("actor", "2d", actor.transform, (next) => onChange(next.scale));

  it("give a slotted element no Position, Rotation or Scale, its Size as Width and Height, and keep its Z-Order", () => {
    const doc = document();
    const writes: number[][] = [];
    const groups = overlayTransformGroups(transform(doc.get("d"), (scale) => writes.push(scale)), [doc.get("d")], doc.lookup);
    expect(groups.transform).toEqual([]);
    expect(groups.zOrder.map((entry) => entry.id)).toEqual(["actor-z-order"]);
    expect(groups.size.map((entry) => entry.label)).toEqual(["Width", "Height"]);
    // The column's children fill its width by default: Width says why it cannot be set.
    // Empty, not the stored scale, which is not what draws.
    expect(groups.size[0]).toMatchObject({ kind: "text", value: "", readOnly: true, disabled: true, status: "Fill sets the width" });
    // Its Fill Size sets its height along the column too.
    expect(groups.size[1]).toMatchObject({ kind: "text", value: "", disabled: true, status: "Fill sets the height" });
    // An Auto slot is its own height along the column, whatever its alignment: Height edits its scale.
    const auto = { ...doc.get("d"), layoutSlot: {} };
    const height = overlayTransformGroups(transform(auto, (scale) => writes.push(scale)), [auto], doc.lookup).size[1]!;
    if (height.kind !== "number") throw new Error("expected a number row");
    height.onChange(2.5);
    expect(writes).toEqual([[1, 2.5, 1]]);
    // A text sizes itself through its own rows.
    expect(overlayTransformGroups(transform(doc.get("c")), [doc.get("c")], doc.lookup).size).toEqual([]);
  });

  it("keep a free element's rows, with Scale disabled while Size To Content sizes it", () => {
    const doc = document();
    expect(overlayTransformGroups(transform(doc.get("free")), [doc.get("free")], doc.lookup).transform.map((entry) => entry.id))
      .toEqual(["actor-position", "actor-z-order", "actor-rotation", "actor-scale"]);
    const sized = { ...doc.get("panel"), layoutContainer: { sizeToContent: true } };
    expect(row(overlayTransformGroups(transform(sized), [sized], doc.lookup).transform, "actor-scale")).toMatchObject({ disabled: true, status: "Size To Content sets the size" });
  });

  it("keep slotted actors' stored X and Y when a mixed selection's Position is edited", () => {
    const doc = document();
    const moved = (actor: SerializedActor) => ({ ...actor, transform: { ...actor.transform, position: [5, 6, 2] as [number, number, number] } });
    expect(keepSlottedPosition(doc.get("a"), moved(doc.get("a")), doc.lookup).transform.position).toEqual([0, 0, 2]);
    expect(keepSlottedPosition(doc.get("free"), moved(doc.get("free")), doc.lookup).transform.position).toEqual([5, 6, 2]);
  });
});

describe("Container and Size Limits rows", () => {
  it("edit a slot parent's Padding and Size To Content, omitted at their defaults", () => {
    const doc = document();
    expect(overlayContainerPropertyRows([doc.get("column")], doc.update(["column"]))).toEqual([]);
    expect(overlayContainerPropertyRows([doc.get("a")], doc.update(["a"]))).toEqual([]);
    const rows = overlayContainerPropertyRows([doc.get("panel")], doc.update(["panel"]));
    expect(rows.map((entry) => entry.label)).toEqual(["Padding", "Size To Content"]);
    const padding = row(rows, "actor-padding"), sized = row(rows, "actor-size-to-content");
    if (padding.kind !== "margin" || sized.kind !== "boolean") throw new Error("unexpected row kinds");
    padding.onChange([0.5, 0.1, 0.2, 0.3]);
    sized.onChange(true);
    expect(doc.get("panel").layoutContainer).toEqual({ paddingLeft: 0.5, paddingTop: 0.1, paddingRight: 0.2, paddingBottom: 0.3, sizeToContent: true });
    padding.onChange([0, 0, 0, 0]);
    const off = row(overlayContainerPropertyRows([doc.get("panel")], doc.update(["panel"])), "actor-size-to-content");
    if (off.kind !== "boolean") throw new Error("expected a boolean row");
    off.onChange(false);
    expect(doc.get("panel")).not.toHaveProperty("layoutContainer");
  });

  it("edit size limits of slotted or content-sized elements as numbers, empty for none", () => {
    const doc = document();
    expect(overlaySizeLimitPropertyRows([doc.get("free")], doc.lookup, doc.update([]))).toEqual([]);
    const rows = overlaySizeLimitPropertyRows([doc.get("a"), doc.get("b")], doc.lookup, doc.update(["a", "b"]));
    expect(rows.map((entry) => [entry.label, entry.kind === "text" ? entry.value : null])).toEqual([["Min Width", ""], ["Max Width", ""], ["Min Height", ""], ["Max Height", ""]]);
    const maxWidth = row(rows, "actor-size-maxWidth");
    if (maxWidth.kind !== "text") throw new Error("expected a text row");
    maxWidth.onChange("2.5");
    maxWidth.onChange("not a number");
    expect([doc.get("a").layoutSize, doc.get("b").layoutSize]).toEqual([{ maxWidth: 2.5 }, { maxWidth: 2.5 }]);
    maxWidth.onChange("");
    expect(doc.get("a")).not.toHaveProperty("layoutSize");
  });
});

describe("component rows", () => {
  const hit: SerializedComponent = { id: "hit", classId: "2DPanelComponent", properties: {} };
  const label: SerializedComponent = { id: "label", classId: "2DTextComponent", parentId: "hit", properties: {} };

  it("show a slotted component's Slot rows first and its Size Limits, written as its own properties", () => {
    const writes: Array<[string, unknown]> = [];
    const rows = componentPropertyRows("button", label, (key, value) => writes.push([key, value]), { ...context, actorComponents: () => [hit, label] });
    expect(rows.slice(0, 3).map((entry) => entry.label)).toEqual(["Horizontal Alignment", "Vertical Alignment", "Margin"]);
    const [horizontal, , margin] = rows;
    if (horizontal?.kind !== "alignment" || margin?.kind !== "margin") throw new Error("expected alignment and margin rows");
    expect(horizontal).toMatchObject({ value: "center", defaultValue: "center" });
    horizontal.onChange("right");
    margin.onChange([0.1, 0.2, 0.3, 0.4]);
    expect(writes).toEqual([
      ["layoutSlot", { horizontalAlignment: "right" }],
      ["layoutSlot", { marginLeft: 0.1, marginTop: 0.2, marginRight: 0.3, marginBottom: 0.4 }],
    ]);
    expect(componentSizeLimitPropertyRows("button", label, [hit, label], () => {}).map((entry) => entry.label)).toEqual(["Min Width", "Max Width", "Min Height", "Max Height"]);
    expect(componentPropertyRows("button", { ...label, parentId: null }, () => {}, { ...context, actorComponents: () => [hit, label] })
      .some((entry) => entry.label === "Horizontal Alignment")).toBe(false);
  });

  it("give a slot-parent component Container rows and a slotted one only its Z-Order and Size", () => {
    const writes: Array<[string, unknown]> = [];
    const rows = componentPaddingPropertyRows("button", hit, (key, value) => writes.push([key, value]));
    expect(rows.map((entry) => entry.label)).toEqual(["Padding", "Size To Content"]);
    const padding = rows[0]!;
    if (padding.kind !== "margin") throw new Error("expected a margin row");
    padding.onChange([0, 0.25, 0, 0]);
    expect(writes).toEqual([["layoutContainer", { paddingTop: 0.25 }]]);
    expect(componentPaddingPropertyRows("button", label, () => {})).toEqual([]);
    const inset: SerializedComponent = { id: "inset", classId: "2DPanelComponent", parentId: "hit", properties: { layoutSlot: { verticalAlignment: "fill" } } };
    const transform = spatialTransformPropertyRows("inset", "2d", identitySerializedTransform(), () => {});
    const slotted = slottedComponentTransformRows(transform, inset, [hit, inset]);
    expect(slotted.map((entry) => entry.label)).toEqual(["Z-Order", "Width", "Height"]);
    expect(slotted[2]).toMatchObject({ kind: "text", value: "", disabled: true, status: "Fill sets the height" });
    expect(slotted[1]).toMatchObject({ kind: "number", value: 1 });
    expect(slottedComponentTransformRows(transform, label, [hit, label]).map((entry) => entry.id)).toEqual(["inset-z-order"]);
  });
});
