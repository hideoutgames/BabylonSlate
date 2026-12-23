import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import {
  componentLayoutAxes, componentPaddingPropertyRows, componentSizeLimitPropertyRows, keepSlottedPosition, overlayActorHoldsActors, overlayContainerPropertyRows, overlayElementSizeToContent, overlaySizeLimitPropertyRows,
  overlaySlotPropertyRows, overlayTransformGroups, slottedComponentTransformRows,
} from "./overlay-slot-property-rows";
import { componentPropertyRows, type ComponentPropertyContext } from "./component-property-rows";
import { spatialTransformPropertyRows } from "./transform-property-rows";
import { overlayLaidOut } from "./overlay-laid-out";
import { previewSceneFor } from "./prefab-preview";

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
    text("b", "panel", { layoutSlot: { horizontalAlignment: "right", paddingLeft: 25 } }),
    text("c", "column"),
    surface("d", "column", { layoutSlot: { size: "fill", fillWeight: 2 } }),
    createActor("free", "Free"),
  ];
  const lookup = (id: string) => actors.find((actor) => actor.id === id);
  const update = (ids: string[]) => (change: (actor: SerializedActor) => SerializedActor) => {
    actors = actors.map((actor) => ids.includes(actor.id) ? change(actor) : actor);
  };
  return { lookup, update, get: (id: string) => lookup(id)!, ids: actors.map((actor) => actor.id) };
}
const row = (rows: readonly PropertyRow[], id: string) => rows.find((entry) => entry.id === id)!;

describe("the Slot row of a child of an actor with Named Slots", () => {
  function card() {
    let actors: SerializedActor[] = [
      createActor("card", "Card", { classId: "SceneLayerActor", components: [
        { id: "frame", classId: "2DVerticalBoxComponent", properties: {} },
        { id: "content", classId: "2DNamedSlotComponent", properties: { slotName: "Content" }, parentId: "frame" },
        { id: "footer", classId: "2DNamedSlotComponent", properties: { slotName: "Footer" }, parentId: "frame" },
        { id: "unnamed", classId: "2DNamedSlotComponent", properties: { slotName: "" }, parentId: "frame" },
      ] }),
      text("plain", "card"),
      text("stale", "card", { layoutSlot: { slotName: "Sidebar" } }),
      text("column-child", "column"),
      createActor("column", "Column", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: {} }] }),
    ];
    const lookup = (id: string) => actors.find((actor) => actor.id === id);
    const update = (ids: string[]) => (change: (actor: SerializedActor) => SerializedActor) => { actors = actors.map((actor) => ids.includes(actor.id) ? change(actor) : actor); };
    return { lookup, update, get: (id: string) => lookup(id)! };
  }

  it("comes first, lists Default and each Slot Name in component order, and moving into a slot gives the Overlay Box's rows", () => {
    const doc = card();
    const rows = overlaySlotPropertyRows([doc.get("plain")], doc.lookup, doc.update(["plain"]));
    expect(rows[0]).toMatchObject({ id: "actor-slot-name", label: "Slot", value: "", options: [{ value: "", label: "Default" }, { value: "Content", label: "Content" }, { value: "Footer", label: "Footer" }] });
    expect(rows.some((entry) => entry.id === "actor-slot-size")).toBe(true);
    (rows[0] as Extract<PropertyRow, { kind: "enum" }>).onChange("Footer");
    expect(doc.get("plain").layoutSlot).toEqual({ slotName: "Footer" });
    const routed = overlaySlotPropertyRows([doc.get("plain")], doc.lookup, doc.update(["plain"]));
    expect(routed.some((entry) => entry.id === "actor-slot-size")).toBe(false);
    expect(row(routed, "actor-slot-horizontalAlignment")).toMatchObject({ value: "left" });
    (routed[0] as Extract<PropertyRow, { kind: "enum" }>).onChange("");
    expect(doc.get("plain").layoutSlot).toBeUndefined();
  });

  it("shows a name the parent no longer has as Missing, and is absent under a parent without Named Slots", () => {
    const doc = card();
    const rows = overlaySlotPropertyRows([doc.get("stale")], doc.lookup, doc.update(["stale"]));
    expect(rows[0]).toMatchObject({ value: "Sidebar", options: expect.arrayContaining([{ value: "Sidebar", label: "Missing: Sidebar" }]) });
    // It lays out as Default: the root Vertical Box's stack rows.
    expect(rows.some((entry) => entry.id === "actor-slot-size")).toBe(true);
    expect(overlaySlotPropertyRows([doc.get("column-child")], doc.lookup, doc.update(["column-child"])).some((entry) => entry.id === "actor-slot-name")).toBe(false);
  });
});

describe("Slot rows", () => {
  it("follow the parent's kind: a stack offers Size and Fill Weight and Fill defaults, one cell its parent's defaults", () => {
    const doc = document();
    const stacked = overlaySlotPropertyRows([doc.get("c")], doc.lookup, doc.update(["c"]));
    expect(stacked.map((entry) => entry.label)).toEqual(["Size", "Fill Weight", "Horizontal Alignment", "Vertical Alignment", "Padding"]);
    expect(row(stacked, "actor-slot-horizontalAlignment")).toMatchObject({ kind: "alignment", value: "fill", defaultValue: "fill" });
    // Fill Weight only acts in a Fill cell, and says so while it cannot.
    expect(row(stacked, "actor-slot-fill-weight")).toMatchObject({ value: 1, disabled: true, status: "Used when Size is Fill" });
    const celled = overlaySlotPropertyRows([doc.get("a")], doc.lookup, doc.update(["a"]));
    expect(celled.map((entry) => entry.label)).toEqual(["Horizontal Alignment", "Vertical Alignment", "Padding"]);
    // A 2D Panel's child fills it by default, as an Unreal Border's.
    expect(row(celled, "actor-slot-verticalAlignment")).toMatchObject({ value: "fill", defaultValue: "fill" });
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

  it("edits a mixed multi-selection: one alignment for all, one Padding field with each side mixed or shared", () => {
    const doc = document();
    const rows = overlaySlotPropertyRows([doc.get("a"), doc.get("b")], doc.lookup, doc.update(["a", "b"]));
    const horizontal = row(rows, "actor-slot-horizontalAlignment"), margin = row(rows, "actor-slot-padding");
    expect(horizontal).toMatchObject({ value: "fill", mixed: true });
    // Left, Top, Right, Bottom.
    expect(margin).toMatchObject({ kind: "margin", label: "Padding", unit: "px", mixed: true, mixedSides: [true, false, false, false], itemValues: [[0, 0, 0, 0], [25, 0, 0, 0]] });
    // The slot's Padding (around the element) and the container's (around its children) explain themselves apart.
    const container = row(overlayContainerPropertyRows([doc.get("panel")], doc.update([])), "actor-padding");
    expect(container).toMatchObject({ label: "Content Padding", unit: "px" });
    expect(margin.description).toBeTruthy();
    expect(container.description).toBeTruthy();
    expect(margin.description).not.toBe(container.description);
    if (margin.kind !== "margin" || horizontal.kind !== "alignment") throw new Error("unexpected row kinds");
    margin.onItemValuesChange!([[50, 0, 0, 0], [75, 0, 10, 0]]);
    expect([doc.get("a").layoutSlot, doc.get("b").layoutSlot]).toEqual([{ paddingLeft: 50 }, { horizontalAlignment: "right", paddingLeft: 75, paddingRight: 10 }]);
    horizontal.onChange("fill");
    expect([doc.get("a").layoutSlot?.horizontalAlignment, doc.get("b").layoutSlot?.horizontalAlignment]).toEqual(["fill", "fill"]);
    // A selection across a stack and a single cell offers no Size rows.
    expect(overlaySlotPropertyRows([doc.get("a"), doc.get("c")], doc.lookup, doc.update([])).map((entry) => entry.label)).toEqual(["Horizontal Alignment", "Vertical Alignment", "Padding"]);
  });

  it("offer Row, Column and spans under a grid and Fill Empty Space under a Wrap Box, without a stack's Size", () => {
    const box = (id: string, classId: string) => createActor(id, id, { classId: "SceneLayerActor", components: [{ id: "box", classId, properties: {} }] });
    let actors: SerializedActor[] = [box("grid", "2DGridPanelComponent"), box("uniform", "2DUniformGridComponent"), box("wrap", "2DWrapBoxComponent"),
      text("g", "grid", { layoutSlot: { row: 1, columnSpan: 2 } }), text("u", "uniform"), text("w", "wrap")];
    const lookup = (id: string) => actors.find((actor) => actor.id === id);
    const update = (change: (actor: SerializedActor) => SerializedActor) => { actors = actors.map(change); };
    const grid = overlaySlotPropertyRows([lookup("g")!], lookup, update);
    expect(grid.map((entry) => entry.label)).toEqual(["Row", "Column", "Row Span", "Column Span", "Horizontal Alignment", "Vertical Alignment", "Padding"]);
    expect(row(grid, "actor-slot-row")).toMatchObject({ value: 1, defaultValue: 0, min: 0 });
    expect(row(grid, "actor-slot-columnSpan")).toMatchObject({ value: 2, defaultValue: 1, min: 1 });
    const column = row(grid, "actor-slot-column");
    if (column.kind !== "number") throw new Error("expected a number row");
    column.onChange(3);
    expect(lookup("g")!.layoutSlot).toEqual({ row: 1, column: 3, columnSpan: 2 });
    expect(overlaySlotPropertyRows([lookup("u")!], lookup, update).map((entry) => entry.label)).toEqual(["Row", "Column", "Horizontal Alignment", "Vertical Alignment", "Padding"]);
    const wrap = overlaySlotPropertyRows([lookup("w")!], lookup, update);
    expect(wrap.map((entry) => entry.label)).toEqual(["Fill Empty Space", "Horizontal Alignment", "Vertical Alignment", "Padding"]);
    const fill = row(wrap, "actor-slot-fill-empty-space");
    if (fill.kind !== "boolean") throw new Error("expected a boolean row");
    fill.onChange(true);
    expect(lookup("w")!.layoutSlot).toEqual({ fillEmptySpace: true });
    // A selection across both grids shares Row and Column but not the Grid Panel's spans.
    expect(overlaySlotPropertyRows([lookup("g")!, lookup("u")!], lookup, update).map((entry) => entry.label).slice(0, 3)).toEqual(["Row", "Column", "Horizontal Alignment"]);
  });

  it("offers no Slot rows unless every selected actor is slotted", () => {
    const doc = document();
    expect(overlaySlotPropertyRows([doc.get("a"), doc.get("free")], doc.lookup, doc.update([]))).toEqual([]);
  });
});

describe("transform groups", () => {
  const transform = (actor: SerializedActor, onChange: (scale: number[]) => void = () => {}) =>
    spatialTransformPropertyRows("actor", "2d", actor.transform, (next) => onChange(next.scale));

  it("give a slotted element no Position, Rotation or Scale, its Size in pixels, and keep its Z-Order", () => {
    const doc = document();
    const groups = overlayTransformGroups(transform(doc.get("d")), [doc.get("d")], doc.lookup);
    expect(groups.transform).toEqual([]);
    expect(groups.zOrder.map((entry) => entry.id)).toEqual(["actor-z-order"]);
    // The column's children fill its width by default, and its Fill Size sets its height: Size says why it cannot be
    // set, and stays empty (not the stored scale, which is not what draws) until the layout inputs are ready.
    expect(groups.size).toMatchObject([{ kind: "text", label: "Size", value: "", readOnly: true, disabled: true, status: "Fill sets the width; Fill sets the height" }]);
    // A placed panel has no size of its own: in an Auto slot its content (none) sets its height, shown and not edited.
    const auto = { ...doc.get("d"), layoutSlot: {} };
    const hugged = overlayLaidOut(doc.ids.map(doc.get).map((actor) => actor.id === "d" ? auto : actor), {});
    expect(overlayTransformGroups(transform(auto), [auto], doc.lookup, hugged, doc.update(["d"])).size[0])
      .toMatchObject({ kind: "vector3", value: [400, 0, 0], disabled: true, status: "Fill sets the width; Content sets the size" });
    // A 2D Material keeps its own size: an Auto slot is its own height along the column, whatever its alignment, and Height edits its scale.
    const material = { ...auto, components: [{ id: "panel", classId: "2DMaterialComponent", properties: {} }] };
    const laidOut = overlayLaidOut(doc.ids.map(doc.get).map((actor) => actor.id === "d" ? material : actor), {});
    const size = overlayTransformGroups(transform(material), [material], doc.lookup, laidOut, doc.update(["d"])).size[0]!;
    expect(size).toMatchObject({ kind: "vector3", value: [400, 100, 0], disabledAxes: [true, false, false], status: "Fill sets the width" });
    if (size.kind !== "vector3") throw new Error("expected a vector row");
    size.onAxisChange!(1, 250);
    expect(doc.get("d").transform.scale).toEqual([1, 2.5, 1]);
    // A text sizes itself through its own rows.
    expect(overlayTransformGroups(transform(doc.get("c")), [doc.get("c")], doc.lookup).size).toEqual([]);
  });

  it("show a free 2D element's Size for its Scale, and keep Scale for one with nothing measured", () => {
    const doc = document();
    expect(overlayTransformGroups(transform(doc.get("free")), [doc.get("free")], doc.lookup).transform.map((entry) => entry.id))
      .toEqual(["actor-position", "actor-z-order", "actor-rotation", "actor-scale"]);
    const panel = { ...doc.get("panel"), transform: { ...identitySerializedTransform(), scale: [2, -0.5, 1] as [number, number, number] } };
    const laidOut = overlayLaidOut([panel], {});
    expect(overlayTransformGroups(transform(panel), [panel], doc.lookup).transform.map((entry) => entry.id))
      .toEqual(["actor-position", "actor-z-order", "actor-rotation", "actor-size"]);
    expect(row(overlayTransformGroups(transform(panel), [panel], doc.lookup, laidOut).transform, "actor-size"))
      .toMatchObject({ kind: "vector3", label: "Size", value: [200, 50, 0], defaultValue: [100, 100, 0] });
    const sized = { ...doc.get("panel"), layoutContainer: { sizeToContent: true } };
    expect(row(overlayTransformGroups(transform(sized), [sized], doc.lookup).transform, "actor-size")).toMatchObject({ kind: "text", disabled: true, status: "Size to Content sets the size" });
  });

  it("write a free form control's or virtualized list's Size to its Width and Height, never its Scale", () => {
    for (const [classId, natural] of [["2DTextInputComponent", [400, 60]], ["2DVirtualizedListComponent", [400, 400]]] as const) {
      let control: SerializedActor = createActor("control", "control", { classId: "SceneLayerActor", components: [{ id: "part", classId, properties: {} }] });
      const update = (change: (actor: SerializedActor) => SerializedActor) => { control = change(control); };
      const size = () => row(overlayTransformGroups(transform(control), [control], () => undefined, overlayLaidOut([control], {}), update).transform, "actor-size");
      const shown = size();
      if (shown.kind !== "vector3") throw new Error("expected a Size row");
      expect(shown.value).toEqual([...natural, 0]);
      shown.onChange([700, 80, 0]);
      expect(control.components[0]!.properties).toMatchObject({ width: 700, height: 80 });
      expect(control.transform.scale).toEqual([1, 1, 1]);
      // The row shows what now draws, and layout measures the same size.
      expect(size()).toMatchObject({ value: [700, 80, 0] });
    }
  });

  it("say on an empty Size to Content element's Size that its content will replace it, and not once it holds content or the setting is off", () => {
    const note = "Size to Content replaces this size once the element holds something; turn it off to keep it.";
    const fit = createActor("fit", "fit", { classId: "SceneLayerActor", components: [{ id: "panel", classId: "2DPanelComponent", properties: { layoutContainer: { sizeToContent: true } } }] });
    const fixed = surface("fixed", null);
    const child = createActor("child", "child", { classId: "SceneLayerActor", parentId: "fit", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: {} }] });
    const size = (actor: SerializedActor, all: SerializedActor[]) =>
      row(overlayTransformGroups(transform(actor), [actor], (id) => all.find((entry) => entry.id === id), overlayLaidOut(all, {})).transform, "actor-size");
    // Empty, it keeps its own editable Size, with the note as its tooltip.
    expect(size(fit, [fit])).toMatchObject({ kind: "vector3", value: [100, 100, 0], description: note });
    expect(size(fit, [fit])).not.toHaveProperty("disabled");
    // Size to Content off: the ordinary Size tooltip.
    expect(size(fixed, [fixed]).description).toBe("Drawn size in pixels; editing it sets Scale (Wrap Width and Wrap Height on a 2D Text).");
    // Holding a 400 x 400 box, its content sets the size: the row is disabled and says what sets it instead.
    const held = size(fit, [fit, child]);
    expect(held).toMatchObject({ disabled: true, status: "Size to Content sets the size", value: [400, 400, 0] });
    expect(held.description).not.toBe(note);
  });

  it("keep slotted actors' stored X and Y when a mixed selection's Position is edited", () => {
    const doc = document();
    const moved = (actor: SerializedActor) => ({ ...actor, transform: { ...actor.transform, position: [5, 6, 2] as [number, number, number] } });
    expect(keepSlottedPosition(doc.get("a"), moved(doc.get("a")), doc.lookup).transform.position).toEqual([0, 0, 2]);
    expect(keepSlottedPosition(doc.get("free"), moved(doc.get("free")), doc.lookup).transform.position).toEqual([5, 6, 2]);
  });
});

describe("Container and Size Limits rows", () => {
  it("edit a slot parent's Padding and Size to Content, omitted at their defaults", () => {
    const doc = document();
    expect(overlayContainerPropertyRows([doc.get("column")], doc.update(["column"]))).toEqual([]);
    expect(overlayContainerPropertyRows([doc.get("a")], doc.update(["a"]))).toEqual([]);
    const rows = overlayContainerPropertyRows([doc.get("panel")], doc.update(["panel"]));
    expect(rows.map((entry) => entry.label)).toEqual(["Content Padding", "Size to Content", "Clipping"]);
    const padding = row(rows, "actor-padding"), sized = row(rows, "actor-size-to-content");
    if (padding.kind !== "margin" || sized.kind !== "boolean") throw new Error("unexpected row kinds");
    padding.onChange([50, 10, 20, 30]);
    sized.onChange(true);
    // The actor and its panel are one element: Size to Content is stored on the panel, whose card shows it too.
    expect(doc.get("panel").layoutContainer).toEqual({ paddingLeft: 50, paddingTop: 10, paddingRight: 20, paddingBottom: 30 });
    expect(doc.get("panel").components[0]!.properties.layoutContainer).toEqual({ sizeToContent: true });
    padding.onChange([0, 0, 0, 0]);
    const off = row(overlayContainerPropertyRows([doc.get("panel")], doc.update(["panel"])), "actor-size-to-content");
    if (off.kind !== "boolean") throw new Error("expected a boolean row");
    expect(off.value).toBe(true);
    off.onChange(false);
    expect(doc.get("panel")).not.toHaveProperty("layoutContainer");
    expect(doc.get("panel").components[0]!.properties).not.toHaveProperty("layoutContainer");
  });

  it("show and write one Size to Content for an actor and its root visual, whichever block holds it", () => {
    let actor = surface("panel", null, { layoutContainer: { sizeToContent: true } });
    const update = (change: (entry: SerializedActor) => SerializedActor) => { actor = change(actor); };
    // Stored on the actor (a script's write): both rows read it.
    expect(row(overlayContainerPropertyRows([actor], update), "actor-size-to-content")).toMatchObject({ value: true });
    const card = () => row(componentPropertyRows("panel", actor.components[0]!, () => {}, {
      ...context, actorComponents: () => actor.components, elementSizeToContent: (_id, component) => overlayElementSizeToContent(actor, component, update),
    }), "panel-panel-size-to-content");
    expect(card()).toMatchObject({ value: true });
    const toggle = card();
    if (toggle.kind !== "boolean") throw new Error("expected a boolean row");
    toggle.onChange(false);
    expect(actor).not.toHaveProperty("layoutContainer");
    expect(row(overlayContainerPropertyRows([actor], update), "actor-size-to-content")).toMatchObject({ value: false });
    expect(card()).toMatchObject({ value: false });
    // Placed in a parent, the panel is always its content: neither the actor nor its panel's card has the row.
    const box = createActor("box", "Box", { classId: "SceneLayerActor", components: [{ id: "overlay", classId: "2DOverlayBoxComponent", properties: {} }] });
    const placed = { ...actor, parentId: "box" };
    const lookup = (id: string) => [box, placed].find((entry) => entry.id === id);
    expect(overlayContainerPropertyRows([placed], update, undefined, lookup).map((entry) => entry.label)).toEqual(["Content Padding", "Clipping"]);
    const placedCard = componentPropertyRows("panel", placed.components[0]!, () => {}, {
      ...context, actorComponents: () => placed.components, elementSizeToContent: (_id, component) => overlayElementSizeToContent(placed, component, update, lookup),
    });
    expect(placedCard.some((entry) => entry.label === "Size to Content")).toBe(false);
  });

  it("show only the Content Padding that has an effect: the actor's for child actors, its root visual's for child components", () => {
    const padding = { paddingLeft: 8 };
    const inner: SerializedComponent = { id: "inner", classId: "2DTextComponent", properties: {}, parentId: "panel" };
    const helper: SerializedComponent = { id: "focus", classId: "2DFocusTargetComponent", properties: {}, parentId: "panel" };
    const element = (own: Record<string, unknown>, ...held: SerializedComponent[]) => surface("panel", null, { components: [
      { id: "panel", classId: "2DPanelComponent", properties: own }, ...held] });
    const shown = (actor: SerializedActor, ...others: SerializedActor[]) => {
      const actors = [actor, ...others], lookup = (id: string) => actors.find((entry) => entry.id === id);
      const holds = (entry: SerializedActor) => overlayActorHoldsActors(entry, actors);
      const card = componentPropertyRows(actor.id, actor.components[0]!, () => {}, { ...context, actorComponents: () => actor.components,
        elementSizeToContent: (_id, component) => overlayElementSizeToContent(actor, component, () => {}, lookup, holds(actor)) });
      const rows = overlayContainerPropertyRows([actor], () => {}, undefined, lookup, holds);
      expect(rows.map((entry) => entry.label)).toEqual(expect.arrayContaining(["Size to Content", "Clipping"]));
      return [rows, card].map((list) => list.some((entry) => entry.label === "Content Padding"));
    };
    const child = text("child", "panel"), elsewhere = text("elsewhere", "other");
    expect(shown(element({}), child)).toEqual([true, false]);
    // One stored on the visual does nothing for child actors either.
    expect(shown(element({ layoutContainer: padding }), child)).toEqual([true, false]);
    expect(shown(element({}, inner), elsewhere)).toEqual([false, true]);
    expect(shown(element({}, inner), child)).toEqual([true, true]);
    // Holding nothing (a Focus Target takes no slot), the actor's row shows; a padding stored on the visual still sizes it.
    expect(shown(element({}, helper))).toEqual([true, false]);
    expect(shown(element({ layoutContainer: padding }))).toEqual([true, true]);
  });

  it("edit a container's Clipping, omitted at Inherit, showing what Inherit resolves to and a mixed selection", () => {
    const doc = document();
    const clipping = (ids: string[], resolved?: (id: string) => "overflow" | "clip") =>
      row(overlayContainerPropertyRows(ids.map(doc.get), doc.update(ids), resolved), "actor-clipping");
    const first = clipping(["panel"], () => "clip");
    if (first.kind !== "enum") throw new Error("expected an enum row");
    expect(first).toMatchObject({ value: "inherit", defaultValue: "inherit", mixed: false, status: "Inherits Clip" });
    expect(first.options.map((option) => option.label)).toEqual(["Inherit", "Allow Overflow", "Clip"]);
    // Unknown until the layout is ready: no status rather than a guess.
    expect(clipping(["panel"])).not.toHaveProperty("status");
    first.onChange("clip");
    expect(doc.get("panel").layoutContainer).toEqual({ clipping: "clip" });
    // A stored mode is what it says; a mixed selection shows neither value nor resolved state.
    expect(clipping(["panel"], () => "clip")).not.toHaveProperty("status");
    const both = clipping(["panel", "d"], () => "overflow");
    expect(both).toMatchObject({ value: "clip", mixed: true });
    expect(both).not.toHaveProperty("status");
    if (both.kind !== "enum") throw new Error("expected an enum row");
    both.onChange("inherit");
    expect(doc.get("panel")).not.toHaveProperty("layoutContainer");
    expect(doc.get("d")).not.toHaveProperty("layoutContainer");
    expect(clipping(["panel", "d"], (id) => id === "panel" ? "overflow" : "clip")).not.toHaveProperty("status");
    // The Inspector's resolved mode is the layout's: an Inherit panel inside a Clip one clips.
    const laid = overlayLaidOut([surface("outer", null, { layoutContainer: { clipping: "clip" } }), surface("inner", "outer"), text("label", "inner")], {});
    expect([laid.clipping("outer"), laid.clipping("inner")]).toEqual(["clip", "clip"]);
    expect(overlayLaidOut([surface("outer", null), surface("inner", "outer")], {}).clipping("inner")).toBe("overflow");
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
    expect(rows.slice(0, 3).map((entry) => entry.label)).toEqual(["Horizontal Alignment", "Vertical Alignment", "Padding"]);
    const [horizontal, , margin] = rows;
    if (horizontal?.kind !== "alignment" || margin?.kind !== "margin") throw new Error("expected alignment and padding rows");
    expect(horizontal).toMatchObject({ value: "fill", defaultValue: "fill" });
    // Beside a 2D Button the panel is a button: its children are centred.
    const pressable: SerializedComponent = { id: "press", classId: "2DButtonComponent", properties: {} };
    expect(componentPropertyRows("button", label, () => {}, { ...context, actorComponents: () => [hit, pressable, label] })[0]).toMatchObject({ value: "center", defaultValue: "center" });
    horizontal.onChange("right");
    margin.onChange([10, 20, 30, 40]);
    expect(writes).toEqual([
      ["layoutSlot", { horizontalAlignment: "right" }],
      ["layoutSlot", { paddingLeft: 10, paddingTop: 20, paddingRight: 30, paddingBottom: 40 }],
    ]);
    expect(componentSizeLimitPropertyRows("button", label, [hit, label], () => {}).map((entry) => entry.label)).toEqual(["Min Width", "Max Width", "Min Height", "Max Height"]);
    expect(componentPropertyRows("button", { ...label, parentId: null }, () => {}, { ...context, actorComponents: () => [hit, label] })
      .some((entry) => entry.label === "Horizontal Alignment")).toBe(false);
  });

  it("give a slot-parent component Container rows and a slotted one only its Z-Order and Size", () => {
    const writes: Array<[string, unknown]> = [];
    const rows = componentPaddingPropertyRows("button", hit, (key, value) => writes.push([key, value]));
    expect(rows.map((entry) => entry.label)).toEqual(["Content Padding", "Size to Content", "Clipping"]);
    const padding = rows[0]!;
    if (padding.kind !== "margin") throw new Error("expected a Padding row");
    padding.onChange([0, 25, 0, 0]);
    expect(writes).toEqual([["layoutContainer", { paddingTop: 25 }]]);
    expect(componentPaddingPropertyRows("button", label, () => {})).toEqual([]);
    // Layout boxes keep their own Padding but take a Clipping row; boxes that always clip take none.
    const writesBox: Array<[string, unknown]> = [];
    const column = componentPaddingPropertyRows("button", { id: "box", classId: "2DVerticalBoxComponent", properties: {} }, (key, value) => writesBox.push([key, value]), "clip");
    expect(column.map((entry) => [entry.label, entry.status])).toEqual([["Clipping", "Inherits Clip"]]);
    if (column[0]!.kind !== "enum") throw new Error("expected an enum row");
    column[0]!.onChange("overflow");
    expect(writesBox).toEqual([["layoutContainer", { clipping: "overflow" }]]);
    for (const classId of ["2DScrollBoxComponent", "2DMaskPanelComponent", "2DVirtualizedListComponent", "2DVirtualizedGridComponent"]) {
      expect(componentPaddingPropertyRows("button", { id: "box", classId, properties: {} }, () => {})).toEqual([]);
    }
    const inset: SerializedComponent = { id: "inset", classId: "2DPanelComponent", parentId: "hit", properties: { layoutSlot: { verticalAlignment: "fill" } } };
    const transform = spatialTransformPropertyRows("inset", "2d", identitySerializedTransform(), () => {});
    const slotted = slottedComponentTransformRows(transform, inset, [hit, inset]);
    expect(slotted.map((entry) => entry.label)).toEqual(["Z-Order", "Size"]);
    expect(slotted[1]).toMatchObject({ kind: "text", value: "", disabled: true, status: "Fill sets the width; Fill sets the height" });
    expect(slottedComponentTransformRows(transform, label, [hit, label]).map((entry) => entry.id)).toEqual(["inset-z-order"]);
  });
});

describe("laid-out sizes", () => {
  // Hand-checked layouts: a 1000 x 200 Horizontal Box holding an Auto 2D Material 300 wide (scale 3) and Fill ones, and a free Size to Content panel.
  const options = {};
  /** A 2D Panel actor of `scale`. */
  const panel = (id: string, parentId: string | null, extra: Partial<SerializedActor> = {}, scale: [number, number, number] = [1, 1, 1]) =>
    ({ ...surface(id, parentId, extra), transform: { ...identitySerializedTransform(), scale } });
  /** A 2D Material actor of `scale`: a visual that keeps its own size in a slot. */
  const visual = (id: string, parentId: string | null, extra: Partial<SerializedActor> = {}, scale: [number, number, number] = [1, 1, 1]) => {
    const entry = panel(id, parentId, extra, scale);
    return { ...entry, components: [{ id: "panel", classId: "2DMaterialComponent", properties: {} }] };
  };
  function layout(children: SerializedActor[]) {
    const actors: SerializedActor[] = [
      createActor("row", "Row", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DHorizontalBoxComponent", properties: { width: 1000, height: 200 } }] }),
      visual("auto", "row", {}, [3, 1, 1]),
      ...children,
    ];
    const lookup = (id: string) => actors.find((actor) => actor.id === id);
    return { actors, lookup, get: (id: string) => lookup(id)!, laidOut: overlayLaidOut(actors, options) };
  }
  const transform = (actor: SerializedActor) => spatialTransformPropertyRows("actor", "2d", actor.transform, () => {});
  const size = (doc: ReturnType<typeof layout>, ids: string[]) =>
    overlayTransformGroups(transform(doc.get(ids[0]!)), ids.map(doc.get), doc.lookup, doc.laidOut).size;

  it("show what a Fill slot gives, as disabled numbers with the reason, never the stored scale", () => {
    const doc = layout([visual("fill", "row", { layoutSlot: { size: "fill" } }, [9, 9, 1])]);
    // 1000 less the Auto Material's 300; the row's Fill vertical alignment gives its 200.
    expect(size(doc, ["fill"])).toMatchObject([
      { kind: "vector3", label: "Size", value: [700, 200, 0], mixed: false, disabled: true, status: "Fill sets the width; Fill sets the height" },
    ]);
    // An Auto slot keeps its own, editable Width along the row.
    expect(size(doc, ["auto"])[0]).toMatchObject({ kind: "vector3", value: [300, 200, 0], disabledAxes: [false, true, false], status: "Fill sets the height" });
  });

  it("share a stack's Fill space by weight, and show a multi-selection's differing sizes as mixed", () => {
    const doc = layout([
      visual("one", "row", { layoutSlot: { size: "fill" } }),
      visual("three", "row", { layoutSlot: { size: "fill", fillWeight: 3 } }),
    ]);
    expect(size(doc, ["one"])[0]).toMatchObject({ value: [175, 200, 0] });
    expect(size(doc, ["three"])[0]).toMatchObject({ value: [525, 200, 0] });
    expect(size(doc, ["one", "three"])).toMatchObject([{ kind: "vector3", mixed: true, mixedAxes: [true, false, false] }]);
    // With an Auto panel too, layout still sets the width of some: shown, not edited, as the scale would not draw.
    expect(size(doc, ["auto", "one"])[0]).toMatchObject({ kind: "vector3", mixed: true, disabled: true, status: "Layout sets the width; Fill sets the height" });
  });

  it("clamp a Fill size by its Min and Max limits", () => {
    const doc = layout([visual("capped", "row", { layoutSlot: { size: "fill" }, layoutSize: { maxWidth: 400, minHeight: 300 } })]);
    expect(size(doc, ["capped"])[0]).toMatchObject({ value: [400, 300, 0] });
  });

  it("show a Size to Content element's laid-out size, slotted or free, and a placed panel's content size without it", () => {
    const padded = { paddingLeft: 50, paddingRight: 50 };
    const content = (id: string, parentId: string | null) => panel(id, parentId, { layoutContainer: { sizeToContent: true, ...padded } }, [8, 8, 1]);
    const doc = layout([visual("slotted", "row", { layoutContainer: { sizeToContent: true, ...padded } }, [8, 8, 1]), visual("inner", "slotted", {}, [2, 1, 1]),
      panel("hugging", "row", { layoutContainer: padded }, [8, 8, 1]), visual("held", "hugging", {}, [2, 1, 1]),
      content("free", null), visual("child", "free", {}, [1.5, 0.5, 1])]);
    // Size to Content sets its width; the row's Fill sets its height, whatever its content asks for.
    expect(size(doc, ["slotted"])).toMatchObject([{ kind: "vector3", value: [300, 200, 0], disabled: true, status: "Size to Content sets the size; Fill sets the height" }]);
    // A placed panel is its content and Padding with no Size to Content, and has no row for it.
    expect(size(doc, ["hugging"])).toMatchObject([{ kind: "vector3", value: [300, 200, 0], disabled: true, status: "Content sets the size; Fill sets the height" }]);
    expect(overlayContainerPropertyRows([doc.get("hugging")], () => {}, undefined, doc.lookup).map((entry) => entry.label)).toEqual(["Content Padding", "Clipping"]);
    expect(overlayContainerPropertyRows([doc.get("free")], () => {}, undefined, doc.lookup).map((entry) => entry.label)).toEqual(["Content Padding", "Size to Content", "Clipping"]);
    const free = row(overlayTransformGroups(transform(doc.get("free")), [doc.get("free")], doc.lookup, doc.laidOut).transform, "actor-size");
    // Its child's 150 x 50 (scale 1.5 x 0.5) plus Padding; the stored 8, 8 is not what draws.
    expect(free).toMatchObject({ kind: "vector3", value: [250, 50, 0], disabled: true, status: "Size to Content sets the size" });
  });

  it("show nothing until the layout inputs are ready", () => {
    const doc = layout([panel("fill", "row", { layoutSlot: { size: "fill" } })]);
    expect(overlayTransformGroups(transform(doc.get("fill")), [doc.get("fill")], doc.lookup, null).size[0]).toMatchObject({ kind: "text", value: "", status: "Fill sets the width; Fill sets the height" });
  });

  it("show a Fill text's Wrap Width in pixels and a slotted component's Size from its own layout", () => {
    const hit: SerializedComponent = { id: "hit", classId: "2DPanelComponent", properties: {}, transform: { ...identitySerializedTransform(), scale: [5, 1, 1] } };
    const label: SerializedComponent = { id: "label", classId: "2DTextComponent", parentId: "hit", properties: { text: "Hi", layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "center" } } };
    const button = createActor("button", "Button", { classId: "SceneLayerActor", components: [hit, label] });
    const laidOut = overlayLaidOut([button], options);
    const rows = componentPropertyRows("button", label, () => {}, {
      ...context, actorComponents: () => [hit, label],
      componentLayoutAxes: (_id, component) => componentLayoutAxes(button, component, () => undefined, laidOut),
    });
    // The 500 px wide panel's cell is the text's width: 500 px; its height stays its own.
    expect(row(rows, "button-label-wrapWidth")).toMatchObject({ kind: "number", value: 500, disabled: true, status: "Fill sets the width" });
    // A slotted text is as high as its lines: its Wrap Height shows that, and is not read.
    const lines = laidOut.size("button", "label")![1];
    expect(row(rows, "button-label-wrapHeight")).toMatchObject({ kind: "number", value: lines, disabled: true, status: "Lines set the height" });
    // With Auto Wrap Text off a Fill never resizes it: its Wrap Width stays its own maximum.
    const rigid = { ...label, properties: { ...label.properties, autoWrap: false } };
    const rigidButton = createActor("button", "Button", { classId: "SceneLayerActor", components: [hit, rigid] });
    const rigidRows = componentPropertyRows("button", rigid, () => {}, {
      ...context, actorComponents: () => [hit, rigid],
      componentLayoutAxes: (_id, component) => componentLayoutAxes(rigidButton, component, () => undefined, overlayLaidOut([rigidButton], options)),
    });
    expect(row(rigidRows, "button-label-wrapWidth")).toMatchObject({ kind: "slider", value: 0 });
    // With Ellipsis (or Clip) the Fill gives it its cell's box again, its lines still unwrapped.
    const boxed = { ...rigid, properties: { ...rigid.properties, overflowPolicy: "ellipsis" } };
    const boxedButton = createActor("button", "Button", { classId: "SceneLayerActor", components: [hit, boxed] });
    const boxedRows = componentPropertyRows("button", boxed, () => {}, {
      ...context, actorComponents: () => [hit, boxed],
      componentLayoutAxes: (_id, component) => componentLayoutAxes(boxedButton, component, () => undefined, overlayLaidOut([boxedButton], options)),
    });
    expect(row(boxedRows, "button-label-wrapWidth")).toMatchObject({ kind: "number", value: 500, disabled: true, status: "Fill sets the width" });
    expect(row(boxedRows, "button-label-overflowPolicy")).toMatchObject({ kind: "enum", value: "ellipsis", label: "Overflow Policy" });
    expect(row(boxedRows, "button-label-minDesiredWidth")).toMatchObject({ kind: "number", value: 0, unit: "px" });
    const inset: SerializedComponent = { id: "inset", classId: "2DMaterialComponent", parentId: "hit", properties: { layoutSlot: { horizontalAlignment: "center", verticalAlignment: "fill", paddingTop: 25 } } };
    const holder = createActor("holder", "Holder", { classId: "SceneLayerActor", components: [{ ...hit, transform: { ...identitySerializedTransform(), scale: [5, 2, 1] } }, inset] });
    // A SceneLayerActor Class's components lay out as its Prefab's stand-ins, by component id.
    const holderLaidOut = overlayLaidOut(previewSceneFor(holder.components).actors, options);
    const slotted = slottedComponentTransformRows(spatialTransformPropertyRows("inset", "2d", identitySerializedTransform(), () => {}), inset, holder.components, holderLaidOut);
    // A Joystick filling a 150 px high panel takes half the smaller side as its radius: 75, not its own 100.
    const pad: SerializedComponent = { id: "pad", classId: "2DJoystickComponent", parentId: "hit", properties: { radius: 100, layoutSlot: { verticalAlignment: "fill" } } };
    const stick = createActor("stick", "Stick", { classId: "SceneLayerActor", components: [{ ...hit, transform: { ...identitySerializedTransform(), scale: [5, 1.5, 1] } }, pad] });
    const stickRows = componentPropertyRows("stick", pad, () => {}, {
      ...context, actorComponents: () => stick.components,
      componentLayoutAxes: (_id, component) => componentLayoutAxes(stick, component, () => undefined, overlayLaidOut([stick], options)),
    });
    expect(row(stickRows, "stick-pad-radius")).toMatchObject({ kind: "number", value: 75, unit: "px", disabled: true, status: "Fill sets the radius" });
    // Unslotted, its Radius stays its own.
    const free = row(componentPropertyRows("stick", { ...pad, parentId: null }, () => {}, {
      ...context, actorComponents: () => stick.components,
      componentLayoutAxes: (_id, component) => componentLayoutAxes(stick, component, () => undefined, overlayLaidOut([stick], options)),
    }), "stick-pad-radius");
    expect(free).toMatchObject({ kind: "number", value: 100, unit: "px" });
    expect(free.disabled).toBeFalsy();
    // The 200 px high panel less the 25 px Top padding; its own Width is its scale 1.
    expect(slotted[1]).toMatchObject({ kind: "vector3", value: [100, 175, 0], disabledAxes: [false, true, false], status: "Fill sets the height" });
    // A placed panel component has no Width of its own: its content (none) sets it.
    const panelInset = { ...inset, classId: "2DPanelComponent" };
    const panelHolder = createActor("holder", "Holder", { classId: "SceneLayerActor", components: [{ ...hit, transform: { ...identitySerializedTransform(), scale: [5, 2, 1] } }, panelInset] });
    const hugged = slottedComponentTransformRows(spatialTransformPropertyRows("inset", "2d", identitySerializedTransform(), () => {}), panelInset, panelHolder.components,
      overlayLaidOut(previewSceneFor(panelHolder.components).actors, options));
    expect(hugged[1]).toMatchObject({ kind: "vector3", value: [0, 175, 0], disabled: true, status: "Content sets the size; Fill sets the height" });
  });
});
