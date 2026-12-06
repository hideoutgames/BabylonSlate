import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, type SerializedComponent } from "@haptic/core";
import { addedComponentPlacement, componentSlotUnder, placeIntoContainer, selectedPlaceContainer } from "./add-into-container";
import { placeActorsForHost, spawnPlacedActor } from "./place-actors";

const component = (id: string, classId: string, extra: Partial<SerializedComponent> = {}): SerializedComponent => ({
  id, classId, properties: {}, ...extra,
});
const layerActor = (id: string, components: SerializedComponent[], parentId: string | null = null) =>
  createActor(id, id, { classId: "SceneLayerActor", components, parentId });
const item = (id: string) => placeActorsForHost({ overlay: true }).find((entry) => entry.id === id)!;
const spawn = (id: string, actorId: string) =>
  spawnPlacedActor(createDefaultScene("2d"), item(id), actorId, [40, 30, 0], { overlay: true });

describe("selectedPlaceContainer", () => {
  const box = layerActor("box", [component("box-c", "2DVerticalBoxComponent")]);
  const text = layerActor("text", [component("text-c", "2DTextComponent")]);
  const anchor = layerActor("anchor", [component("anchor-c", "2DAnchorComponent")]);
  const panel = layerActor("panel", [component("panel-c", "2DPanelComponent")]);
  const slider = layerActor("slider", [component("slider-c", "2DSliderComponent")]);
  const actors = [box, text, anchor, panel, slider];

  it("is the one selected layout box or 2D Panel", () => {
    expect(selectedPlaceContainer(actors, ["box"])?.id).toBe("box");
    expect(selectedPlaceContainer(actors, ["panel"])?.id).toBe("panel");
  });

  it.each([
    ["nothing selected", []],
    ["several selected", ["box", "text"]],
    ["a 2D Text", ["text"]],
    ["a 2D Slider, which holds children but is no container", ["slider"]],
    ["a 2D Anchor", ["anchor"]],
  ])("is null with %s", (_label, ids) => {
    expect(selectedPlaceContainer(actors, ids)).toBeNull();
  });
});

describe("placeIntoContainer", () => {
  it("parents new actors at the container's origin with its default slot", () => {
    const box = layerActor("box", [component("box-c", "2DVerticalBoxComponent")]);
    const [child] = placeIntoContainer([box], [spawn("2d-text", "actor-2")], box);
    expect(child!.parentId).toBe("box");
    expect(child!.transform.position.slice(0, 2)).toEqual([0, 0]);
    expect(child!.layoutSlot).toBeUndefined();
  });

  it("gives each actor placed into a Uniform Grid the next free cell after its children", () => {
    const grid = layerActor("grid", [component("grid-c", "2DUniformGridComponent")]);
    const taken = { ...layerActor("a", [component("a-c", "2DTextComponent")], "grid"), layoutSlot: { row: 0, column: 0 } };
    const placed = placeIntoContainer([grid, taken], [spawn("2d-text", "actor-2"), spawn("2d-button", "actor-3")], grid);
    expect(placed.map((actor) => [actor.layoutSlot?.row ?? 0, actor.layoutSlot?.column ?? 0])).toEqual([[0, 1], [1, 0]]);
  });

  it("leaves a 2D Anchor at the root, where it pins to the layer", () => {
    const box = layerActor("box", [component("box-c", "2DOverlayBoxComponent")]);
    const [anchor] = placeIntoContainer([box], [spawn("2d-anchor", "actor-2")], box);
    expect(anchor!.parentId).toBeNull();
  });
});

describe("addedComponentPlacement", () => {
  it("puts a 2D element under the actor's root layout box with its default slot", () => {
    const components = [component("panel", "2DPanelComponent"), component("box", "2DVerticalBoxComponent")];
    expect(addedComponentPlacement(components, "2DTextComponent")).toEqual({ parentId: "box" });
  });

  it("falls back to a root 2D Panel", () => {
    expect(addedComponentPlacement([component("panel", "2DPanelComponent")], "2DTextComponent")).toEqual({ parentId: "panel" });
  });

  it("takes a Grid Panel's next free cell", () => {
    const components = [
      component("grid", "2DGridPanelComponent", { properties: { columnFill: [1, 1] } }),
      component("first", "2DTextComponent", { parentId: "grid" }),
    ];
    expect(addedComponentPlacement(components, "2DTextComponent")?.layoutSlot).toEqual({ column: 1 });
  });

  it("treats a project subclass of a 2D element as that element", () => {
    expect(addedComponentPlacement([component("box", "2DHorizontalBoxComponent")], "MyLabel", ["2DTextComponent", "ActorComponent"]))
      .toEqual({ parentId: "box" });
  });

  it.each([
    ["a helper", "2DFocusTargetComponent"],
    ["a non-UI component", "AudioComponent"],
  ])("keeps %s a root component", (_label, classId) => {
    expect(addedComponentPlacement([component("box", "2DVerticalBoxComponent")], classId)).toBeNull();
  });

  it("keeps a root component when the actor has no container", () => {
    expect(addedComponentPlacement([component("text", "2DTextComponent")], "2DTextComponent")).toBeNull();
    expect(addedComponentPlacement([component("slider", "2DSliderComponent")], "2DTextComponent")).toBeNull();
  });
});

describe("componentSlotUnder", () => {
  it("is the default slot under a box and the next cell under a Uniform Grid", () => {
    const box = component("box", "2DVerticalBoxComponent");
    expect(componentSlotUnder([box], box)).toBeUndefined();
    const grid = component("grid", "2DUniformGridComponent");
    const child = component("child", "2DTextComponent", { parentId: "grid" });
    expect(componentSlotUnder([grid, child], grid)).toEqual({ column: 1 });
  });
});
