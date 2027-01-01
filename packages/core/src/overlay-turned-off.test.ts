import { describe, expect, it } from "vitest";
import { overlayTurnedOff } from "./overlay-turned-off";
import { createActor, type SerializedActor, type SerializedComponent } from "./scene";

const part = (id: string, classId: string, parentId: string | null = null, properties: Record<string, unknown> = {}): SerializedComponent => ({ id, classId, parentId, properties });
const off = (id: string, parentId: string | null = null) => part(id, "2DButtonComponent", parentId, { enabled: false });
const on = (id: string, parentId: string | null = null) => part(id, "2DButtonComponent", parentId);
const actor = (id: string, parentId: string | null, components: SerializedComponent[], more: Partial<SerializedActor> = {}) => ({ ...createActor(id, id, { classId: "SceneLayerActor", parentId: parentId ?? undefined, components }), ...more });
const turnedOff = (...actors: SerializedActor[]) => [...overlayTurnedOff(actors)].flatMap(([id, components]) => [...components].map((component) => `${id}/${component}`)).sort();

describe("what a 2D Button that is off turns off", () => {
  it("is nothing while every button is on, and never the button itself", () => {
    expect(turnedOff(actor("menu", null, [on("a"), part("s", "2DSliderComponent", "a")]))).toEqual([]);
    expect(turnedOff(actor("menu", null, [off("a")]))).toEqual([]);
  });

  it("is what it holds at any depth, also in a button that is on, and nothing beside it", () => {
    expect(turnedOff(actor("menu", null, [part("box", "2DVerticalBoxComponent"), off("a", "box"), part("inner", "2DHorizontalBoxComponent", "a"), on("b", "inner"), part("s", "2DSliderComponent", "b"), on("c", "box"), part("t", "2DSliderComponent", "c"), on("empty", "a")])))
      .toEqual(["menu/b", "menu/empty", "menu/inner", "menu/s"]);
  });

  it("is its child actors and theirs", () => {
    expect(turnedOff(actor("menu", null, [off("a")]), actor("row", "menu", [part("box", "2DVerticalBoxComponent"), part("s", "2DSliderComponent", "box")]), actor("deep", "row", [on("b")]), actor("beside", null, [on("c")])))
      .toEqual(["deep/b", "row/box", "row/s"]);
  });

  it("is what a visual holds that the button is on, or beside on its actor, unless another button there is on", () => {
    for (const parentId of [null, "panel"]) {
      const panel = (...buttons: SerializedComponent[]) => [actor("menu", null, [part("panel", "2DPanelComponent"), ...buttons, part("s", "2DSliderComponent", "panel"), part("t", "2DSliderComponent")]), actor("child", "menu", [part("u", "2DSliderComponent")])] as const;
      expect(turnedOff(...panel(off("a", parentId)))).toEqual(["child/u", "menu/s"]);
      expect(turnedOff(...panel(off("a", parentId), on("b", parentId)))).toEqual([]);
    }
  });

  it("is a child actor in the box or Named Slot that the button holds, and not one in a box beside it", () => {
    const slotted = (slotName: string) => turnedOff(actor("menu", null, [part("box", "2DVerticalBoxComponent"), off("a", "box"), part("in", "2DNamedSlotComponent", "a", { slotName: "In" }), part("out", "2DNamedSlotComponent", "box", { slotName: "Out" })]),
      actor("child", "menu", [part("s", "2DSliderComponent")], { layoutSlot: { slotName } as never })).includes("child/s");
    expect([slotted("In"), slotted("Out"), slotted("None")]).toEqual([true, false, false]);
    const item = (containerId: string) => turnedOff(actor("menu", null, [part("box", "2DVerticalBoxComponent"), off("a", "box"), part("list", "2DVirtualizedListComponent", "a"), part("other", "2DVirtualizedListComponent", "box")]),
      actor("child", "menu", [part("s", "2DSliderComponent")], { properties: { itemIndex: 0, virtualizedContainerId: containerId } })).includes("child/s");
    expect([item("list"), item("other")]).toEqual([true, false]);
  });

  it("is nothing of the parent or its other children for a button alone on a child actor, which makes the parent's visual clickable", () => {
    expect(turnedOff(actor("menu", null, [part("panel", "2DPanelComponent")]), actor("click", "menu", [off("a")]), actor("child", "menu", [part("s", "2DSliderComponent")]))).toEqual([]);
  });

  it("is the same for the actors that stand in for a Class's components", () => {
    const standIn = (id: string, classId: string, parentId: string | null, properties: Record<string, unknown> = {}) => actor(id, parentId, [part(id, classId, null, properties)]);
    expect(turnedOff(standIn("a", "2DButtonComponent", null, { enabled: false }), standIn("box", "2DVerticalBoxComponent", "a"), standIn("s", "2DSliderComponent", "box"), actor("item", "box", [part("t", "2DSliderComponent")]), standIn("u", "2DSliderComponent", null)))
      .toEqual(["box/box", "item/t", "s/s"]);
    for (const on of ["panel", null]) expect(turnedOff(standIn("panel", "2DPanelComponent", null), standIn("a", "2DButtonComponent", on, { enabled: false }), standIn("s", "2DSliderComponent", "panel"))).toContain("s/s");
  });

  it("has an answer for actors that are their own ancestors", () => {
    expect(turnedOff(actor("one", "two", [off("a"), part("s", "2DSliderComponent", "a")]), actor("two", "one", [part("t", "2DSliderComponent")]))).toContain("two/t");
  });
});
