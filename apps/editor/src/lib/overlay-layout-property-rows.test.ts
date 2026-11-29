import { describe, expect, it } from "vitest";
import { createActor, resolveOverlayLayout, type SerializedComponent } from "@haptic/core";
import { defaultPropertiesFor } from "../panels/add-component-catalog";
import { overlayLayoutPropertyRows } from "./overlay-layout-property-rows";

describe("SceneLayer layout authoring", () => {
  it("switches a box between fixed and content sizing and updates measured child layout", () => {
    const box: SerializedComponent = { id: "box", classId: "2DHorizontalBoxComponent", properties: defaultPropertiesFor("2DHorizontalBoxComponent") };
    const update = (key: string, value: unknown) => { box.properties[key] = value; };
    const before = overlayLayoutPropertyRows("actor", box, update);
    const mode = before.find(r => r.id.endsWith("-widthMode"));
    expect(mode?.kind).toBe("enum");
    if (mode?.kind === "enum") mode.onChange("content");
    expect(overlayLayoutPropertyRows("actor", box, update).some(r => r.id.endsWith("-width"))).toBe(false);
    const actor = createActor("actor", "Layout", { classId: "SceneLayerActor", components: [box, { id: "one", classId: "2DMaterialComponent", parentId: "box", properties: {} }, { id: "two", classId: "2DMaterialComponent", parentId: "box", properties: {} }] });
    expect(resolveOverlayLayout([actor]).entries.get("actor/box")?.rect.width).toBe(2);
  });
});

it("authors virtual item classes and safe-area edges through typed rows", () => {
  const virtual: SerializedComponent = { id: "list", classId: "2DVirtualizedListComponent", properties: defaultPropertiesFor("2DVirtualizedListComponent") };
  const rows = overlayLayoutPropertyRows("actor", virtual, (key, value) => { virtual.properties[key] = value; }, [{ id: "Entry", name: "Entry", group: "Project" }]);
  const itemClass = rows.find(row => row.label === "Item Class");
  if (itemClass?.kind !== "enum") throw new Error("Missing item class picker");
  itemClass.onChange("Entry");
  expect(virtual.properties.itemClassId).toBe("Entry");
  const safe: SerializedComponent = { id: "safe", classId: "2DSafeAreaComponent", properties: defaultPropertiesFor("2DSafeAreaComponent") };
  const left = overlayLayoutPropertyRows("actor", safe, (key, value) => { safe.properties[key] = value; }).find(row => row.label === "Safe Left");
  if (left?.kind !== "boolean") throw new Error("Missing safe-area edge toggle");
  left.onChange(false);
  expect(safe.properties.safeLeft).toBe(false);
});

it("edits a box's child alignment with Alignment rows and its padding and safe-area insets with one Margin row each", () => {
  const box: SerializedComponent = { id: "box", classId: "2DVerticalBoxComponent", properties: { paddingLeft: 0.1 } };
  const writes: Array<[string, unknown, Readonly<Record<string, unknown>> | undefined]> = [];
  const rows = overlayLayoutPropertyRows("actor", box, (key, value, alsoSet) => { writes.push([key, value, alsoSet]); });
  const horizontal = rows.find(row => row.id === "actor-box-horizontalAlignment");
  expect(horizontal).toMatchObject({ kind: "alignment", label: "Horizontal Alignment", axis: "horizontal", value: "start" });
  if (horizontal?.kind !== "alignment") throw new Error("Missing alignment row");
  expect(horizontal.options.map(option => [option.value, option.glyph])).toEqual([["start", "start"], ["center", "center"], ["end", "end"], ["stretch", "fill"]]);
  horizontal.onChange("stretch");
  const padding = rows.find(row => row.id === "actor-box-padding");
  expect(rows.filter(row => row.label.startsWith("Padding")).map(row => row.label)).toEqual(["Padding"]);
  if (padding?.kind !== "margin") throw new Error("Missing padding row");
  expect(padding.value).toEqual([0.1, 0, 0, 0]);
  // Only the sides that changed are written, in one update.
  padding.onChange([0.1, 0.2, 0, 0.4]);
  expect(writes).toEqual([["horizontalAlignment", "stretch", undefined], ["paddingTop", 0.2, { paddingBottom: 0.4 }]]);
  const safe: SerializedComponent = { id: "safe", classId: "2DSafeAreaComponent", properties: defaultPropertiesFor("2DSafeAreaComponent") };
  const inset = overlayLayoutPropertyRows("actor", safe, () => {}).find(row => row.label === "Inset");
  expect(inset).toMatchObject({ kind: "margin", id: "actor-safe-inset", min: 0 });
});
