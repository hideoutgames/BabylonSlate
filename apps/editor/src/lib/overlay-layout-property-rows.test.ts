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
    // Two 100 px surfaces side by side.
    expect(resolveOverlayLayout([actor]).entries.get("actor/box")?.rect.width).toBe(200);
  });
});

it.each([
  ["2DScrollBoxComponent", "vertical", ["Width Mode", "Height"]], ["2DScrollBoxComponent", "horizontal", ["Width", "Height Mode"]], ["2DScrollBoxComponent", "both", ["Width", "Height"]],
  ["2DVirtualizedListComponent", "vertical", ["Width", "Height"]], ["2DVirtualizedGridComponent", "vertical", ["Width", "Height"]],
])("offers Content on a %s scrolling %s only where its children size it, and the size it has elsewhere", (classId, scrollAxis, labels) => {
  const properties = { width: 300, height: 200, widthMode: "content", heightMode: "content", scrollAxis };
  const rows = overlayLayoutPropertyRows("actor", { id: "box", classId, properties }, () => {});
  expect(rows.map((row) => row.label).filter((label) => /^(Width|Height)/.test(label))).toEqual(labels);
  // Content stored there means what it did: the box is as large as its Width or Height.
  const { rect } = resolveOverlayLayout([createActor("actor", "Box", { classId: "SceneLayerActor", components: [{ id: "box", classId, properties }, { id: "item", classId: "2DPainterComponent", parentId: "box", properties: { width: 50, height: 60 } }] })]).entries.get("actor/box")!;
  expect([rect.width, rect.height]).toEqual([labels.includes("Width") ? 300 : 50, labels.includes("Height") ? 200 : 60]);
});

it("authors virtual item classes and safe-area edges through typed rows", () => {
  const virtual: SerializedComponent = { id: "list", classId: "2DVirtualizedListComponent", properties: defaultPropertiesFor("2DVirtualizedListComponent") };
  const rows = overlayLayoutPropertyRows("actor", virtual, (key, value) => { virtual.properties[key] = value; }, [
    { id: "SceneLayerActor", name: "SceneLayerActor", group: "Engine" }, { id: "Entry", name: "Entry", group: "Project" }]);
  const itemClass = rows.find(row => row.label === "Item Class");
  if (itemClass?.kind !== "enum") throw new Error("Missing item class picker");
  expect(itemClass.options.map((option) => option.label)).toEqual(["None", "Scene Layer Actor", "Entry"]);
  itemClass.onChange("Entry");
  expect(virtual.properties.itemClassId).toBe("Entry");
  const safe: SerializedComponent = { id: "safe", classId: "2DSafeAreaComponent", properties: defaultPropertiesFor("2DSafeAreaComponent") };
  const left = overlayLayoutPropertyRows("actor", safe, (key, value) => { safe.properties[key] = value; }).find(row => row.label === "Safe Left");
  if (left?.kind !== "boolean") throw new Error("Missing safe-area edge toggle");
  left.onChange(false);
  expect(safe.properties.safeLeft).toBe(false);
});

it("sizes a box by its own Width and Height or its content, never Fill, and edits its padding and safe-area insets with one four-sided row each, in pixels", () => {
  const box: SerializedComponent = { id: "box", classId: "2DVerticalBoxComponent", properties: { paddingLeft: 10 } };
  const writes: Array<[string, unknown, Readonly<Record<string, unknown>> | undefined]> = [];
  const rows = overlayLayoutPropertyRows("actor", box, (key, value, alsoSet) => { writes.push([key, value, alsoSet]); });
  // Fill, Fill Weight and the children's alignment are each child's slot's, not the box's.
  expect(rows.map(row => row.label)).toEqual(["Width Mode", "Width", "Height Mode", "Height", "Gap", "Content Padding", "Opacity"]);
  const mode = rows.find(row => row.id === "actor-box-widthMode");
  if (mode?.kind !== "enum") throw new Error("Missing mode row");
  expect(mode.options.map(option => option.value)).toEqual(["fixed", "content"]);
  const padding = rows.find(row => row.id === "actor-box-padding");
  expect(rows.filter(row => row.label.endsWith("Padding")).map(row => row.label)).toEqual(["Content Padding"]);
  if (padding?.kind !== "margin") throw new Error("Missing padding row");
  expect(padding.value).toEqual([10, 0, 0, 0]);
  // Box sizes, Gap and Padding are pixels; the box's defaults are 400 × 400.
  for (const id of ["actor-box-width", "actor-box-height", "actor-box-gap", "actor-box-padding"]) expect(rows.find(row => row.id === id)).toMatchObject({ unit: "px" });
  expect(rows.find(row => row.id === "actor-box-width")).toMatchObject({ value: 400 });
  // Only the sides that changed are written, in one update.
  padding.onChange([10, 20, 0, 40]);
  expect(writes).toEqual([["paddingTop", 20, { paddingBottom: 40 }]]);
  const safe: SerializedComponent = { id: "safe", classId: "2DSafeAreaComponent", properties: defaultPropertiesFor("2DSafeAreaComponent") };
  const inset = overlayLayoutPropertyRows("actor", safe, () => {}).find(row => row.label === "Inset");
  expect(inset).toMatchObject({ kind: "margin", id: "actor-safe-inset", min: 0, unit: "px" });
});

describe("panel box rows", () => {
  const rowsOf = (classId: string, properties: Record<string, unknown> = defaultPropertiesFor(classId)) => {
    const box: SerializedComponent = { id: "box", classId, properties };
    const writes: Array<[string, unknown]> = [];
    return { box, writes, rows: overlayLayoutPropertyRows("actor", box, (key, value) => { writes.push([key, value]); box.properties[key] = value; }) };
  };

  it("gives each box its own rows and no Gap unless it wraps", () => {
    expect(rowsOf("2DSizeBoxComponent").rows.map(row => row.label)).toEqual(["Width Override", "Height Override", "Min Desired Width", "Min Desired Height", "Max Desired Width", "Max Desired Height", "Min Aspect Ratio", "Max Aspect Ratio", "Content Padding", "Opacity"]);
    expect(rowsOf("2DScaleBoxComponent").rows.map(row => row.label)).toEqual(["Width Mode", "Width", "Height Mode", "Height", "Content Padding", "Stretch", "Stretch Direction", "User Specified Scale", "Opacity"]);
    expect(rowsOf("2DWrapBoxComponent").rows.map(row => row.label)).toEqual(["Width Mode", "Width", "Height Mode", "Height", "Orientation", "Gap", "Line Gap", "Wrap Size", "Content Padding", "Opacity"]);
    expect(rowsOf("2DUniformGridComponent").rows.map(row => row.label)).toEqual(["Width Mode", "Width", "Height Mode", "Height", "Content Padding", "Min Desired Slot Width", "Min Desired Slot Height", "Slot Padding", "Opacity"]);
    expect(rowsOf("2DGridPanelComponent").rows.map(row => row.label)).toEqual(["Width Mode", "Width", "Height Mode", "Height", "Content Padding", "Opacity"]);
  });

  it("gives a Named Slot its Slot Name, Padding and Opacity only, and writes the name as typed", () => {
    const { box, rows } = rowsOf("2DNamedSlotComponent");
    expect(rows.map(row => [row.label, row.kind === "text" ? row.value : undefined])).toEqual([["Slot Name", "Content"], ["Content Padding", undefined], ["Opacity", undefined]]);
    const name = rows[0]!;
    if (name.kind !== "text") throw new Error("Slot Name is a text row");
    name.onChange("Footer ");
    expect(box.properties.slotName).toBe("Footer ");
  });

  it("edits a Size Box's optional sizes as text that is empty when unset, storing a number or nothing", () => {
    const { box, rows } = rowsOf("2DSizeBoxComponent", { maxDesiredWidth: 200 });
    const max = rows.find(row => row.id === "actor-box-maxDesiredWidth"), min = rows.find(row => row.id === "actor-box-minDesiredWidth");
    if (max?.kind !== "text" || min?.kind !== "text") throw new Error("Missing size rows");
    expect([max.value, min.value]).toEqual(["200", ""]);
    expect([max.unit, min.unit]).toEqual(["px", "px"]);
    min.onChange(" 150 ");
    max.onChange("");
    min.onChange("-1");
    expect(box.properties).toEqual({ minDesiredWidth: 150, maxDesiredWidth: undefined });
    // The cleared size is unset, so layout reads the content alone.
    expect(resolveOverlayLayout([createActor("actor", "Box", { classId: "SceneLayerActor", components: [box] })]).entries.get("actor/box")?.rect.width).toBe(150);
  });

  it("offers every Stretch rule and uses User Specified Scale only with that rule", () => {
    const { rows } = rowsOf("2DScaleBoxComponent");
    const stretch = rows.find(row => row.id === "actor-box-stretch");
    if (stretch?.kind !== "enum") throw new Error("Missing Stretch row");
    expect(stretch.value).toBe("scaleToFit");
    expect(stretch.options.map(option => option.label)).toEqual(["None", "Fill", "Scale to Fit", "Scale to Fit X", "Scale to Fit Y", "Scale to Fill", "User Specified"]);
    expect(rows.find(row => row.id === "actor-box-userSpecifiedScale")).toMatchObject({ disabled: true, status: "Used when Stretch is User Specified" });
    const user = rowsOf("2DScaleBoxComponent", { stretch: "userSpecified" }).rows.find(row => row.id === "actor-box-userSpecifiedScale");
    expect(user).toMatchObject({ disabled: false });
  });

  it("edits a Uniform Grid's Slot Padding with one Margin row", () => {
    const { rows, writes } = rowsOf("2DUniformGridComponent");
    const padding = rows.find(row => row.id === "actor-box-slotPadding");
    if (padding?.kind !== "margin") throw new Error("Missing Slot Padding row");
    padding.onChange([0, 0.25, 0, 0]);
    expect(writes).toEqual([["slotPaddingTop", 0.25]]);
  });
});
