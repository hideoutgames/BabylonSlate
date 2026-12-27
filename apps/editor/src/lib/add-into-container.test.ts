import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, resolveOverlayLayout, resolvedOverlayActorSlot, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { addedComponentPlacement, componentPropertiesUnder, componentSlotUnder, placeIntoContainer, selectedPlaceContainer } from "./add-into-container";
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
  const panel = layerActor("panel", [component("panel-c", "2DPanelComponent")]);
  const slider = layerActor("slider", [component("slider-c", "2DSliderComponent")]);
  const button = layerActor("button", [component("button-c", "2DButtonComponent")]);
  const panelButton = layerActor("panel-button", [component("pb-panel", "2DPanelComponent"), component("pb-button", "2DButtonComponent")]);
  const textureButton = layerActor("texture-button", [component("tb-texture", "2DTextureComponent"), component("tb-button", "2DButtonComponent")]);
  const materialButton = layerActor("material-button", [component("mb-material", "2DMaterialComponent"), component("mb-button", "2DButtonComponent")]);
  const blur = layerActor("blur", [component("blur-c", "2DBackgroundBlurComponent")]);
  const blurButton = layerActor("blur-button", [component("bb-blur", "2DBackgroundBlurComponent"), component("bb-button", "2DButtonComponent")]);
  const postProcessing = layerActor("post-processing", [component("pp-c", "2DPostProcessingPanelComponent")]);
  const clickableText = layerActor("clickable-text", [component("ct-text", "2DTextComponent"), component("ct-button", "2DButtonComponent")]);
  const clickableRichText = layerActor("clickable-rich-text", [component("crt-text", "2DRichTextComponent"), component("crt-button", "2DButtonComponent")]);
  const labelledButton = layerActor("labelled-button", [component("lb-button", "2DButtonComponent"), { ...component("lb-text", "2DTextComponent"), parentId: "lb-button" }]);
  const labelledImage = layerActor("labelled-image", [component("li-texture", "2DTextureComponent"), component("li-text", "2DTextComponent"), component("li-button", "2DButtonComponent")]);
  const image = layerActor("image", [component("image-c", "2DTextureComponent")]);
  const imageClick = layerActor("image-click", [component("ic-button", "2DButtonComponent")], "image");
  const actors = [box, text, panel, slider, button, panelButton, textureButton, materialButton, blur, blurButton, postProcessing,
    clickableText, clickableRichText, labelledButton, labelledImage, image, imageClick];

  it.each([
    ["a layout box", "box"],
    ["a 2D Panel", "panel"],
    ["a 2D Button", "button"],
    ["a 2D Panel with a 2D Button", "panel-button"],
    ["an image button: a 2D Texture with a 2D Button", "texture-button"],
    ["an image button: a 2D Material with a 2D Button", "material-button"],
    ["a 2D Background Blur", "blur"],
    ["a 2D Background Blur with a 2D Button", "blur-button"],
    ["a Post-Processing Panel", "post-processing"],
  ])("is the one selected actor when it is %s", (_label, id) => {
    expect(selectedPlaceContainer(actors, [id])?.id).toBe(id);
  });

  it.each([
    ["nothing selected", []],
    ["several selected", ["box", "button"]],
    ["a 2D Text", ["text"]],
    ["a 2D Texture with no 2D Button", ["image"]],
    ["a 2D Slider, which holds children but is no container", ["slider"]],
    ["a 2D Text a 2D Button makes clickable, the text being its label", ["clickable-text"]],
    ["a 2D Rich Text a 2D Button makes clickable", ["clickable-rich-text"]],
    ["a 2D Button that already holds its 2D Text label", ["labelled-button"]],
    ["an image button whose actor already draws its 2D Text label", ["labelled-image"]],
    ["a 2D Button actor that only makes its parent's 2D Texture clickable", ["image-click"]],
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

  it("parents a new 2D Text under a 2D Button with no slot, which the button centres", () => {
    const button = layerActor("button", [component("button-c", "2DButtonComponent")]);
    const [label] = placeIntoContainer([button], [spawn("2d-text", "actor-2")], button);
    expect(label!.parentId).toBe("button");
    expect(label!.transform.position.slice(0, 2)).toEqual([0, 0]);
    expect(label!.layoutSlot).toBeUndefined();
    expect(resolvedOverlayActorSlot(label!, button)).toMatchObject({ horizontalAlignment: "center", verticalAlignment: "center" });
  });

  it.each([
    ["an image button centres", [component("t", "2DTextureComponent"), component("b", "2DButtonComponent")], "center"],
    ["a 2D Background Blur fills", [component("blur", "2DBackgroundBlurComponent")], "fill"],
    ["a Post-Processing Panel fills", [component("pp", "2DPostProcessingPanelComponent")], "fill"],
  ] as const)("stores no slot for a child that %s", (_label, components, alignment) => {
    const parent = layerActor("parent", [...components]);
    const [child] = placeIntoContainer([parent], [spawn("2d-text", "actor-2")], parent);
    expect(child!.parentId).toBe("parent");
    expect(child!.layoutSlot).toBeUndefined();
    expect(resolvedOverlayActorSlot(child!, parent)).toMatchObject({ horizontalAlignment: alignment, verticalAlignment: alignment });
  });

  it("gives each actor placed into a Uniform Grid the next free cell after its children", () => {
    const grid = layerActor("grid", [component("grid-c", "2DUniformGridComponent")]);
    const taken = { ...layerActor("a", [component("a-c", "2DTextComponent")], "grid"), layoutSlot: { row: 0, column: 0 } };
    const placed = placeIntoContainer([grid, taken], [spawn("2d-text", "actor-2"), spawn("2d-button", "actor-3")], grid);
    expect(placed.map((actor) => [actor.layoutSlot?.row ?? 0, actor.layoutSlot?.column ?? 0])).toEqual([[0, 1], [1, 0]]);
  });
});

describe("placeIntoContainer into a 2D Scroll Box", () => {
  const scrollBox = (scrollAxis?: string) =>
    layerActor("scroll", [component("scroll-c", "2DScrollBoxComponent", { properties: scrollAxis ? { scrollAxis } : {} })]);
  const sizeOf = (actor: SerializedActor) => {
    const { widthMode, heightMode, width, height } = actor.components[0]!.properties;
    return { widthMode, heightMode, width, height };
  };

  it.each([
    ["a 2D Vertical Box in a vertical Scroll Box to Content width and height", undefined, "2d-vertical-box", { widthMode: "content", heightMode: "content", width: 400, height: 400 }],
    ["a 2D Wrap Box in a vertical Scroll Box to Content height alone", undefined, "2d-wrap-box", { widthMode: "fixed", heightMode: "content", width: 400, height: 400 }],
    ["a 2D Wrap Box in a Scroll Box scrolling both ways to Content width and height", "both", "2d-wrap-box", { widthMode: "content", heightMode: "content", width: 400, height: 400 }],
  ])("sizes %s", (_label, scrollAxis, placed, size) => {
    const scroll = scrollBox(scrollAxis);
    const [box] = placeIntoContainer([scroll], [spawn(placed, "actor-2")], scroll);
    expect(sizeOf(box!)).toEqual(size);
  });

  it("leaves a 2D Text placed into a Scroll Box as it spawns", () => {
    const scroll = scrollBox();
    const text = spawn("2d-text", "actor-2");
    const [placed] = placeIntoContainer([scroll], [text], scroll);
    expect(placed!.components).toEqual(text.components);
  });

  it.each(["2DVerticalBoxComponent", "2DPanelComponent", "2DButtonComponent"])("sizes a new Horizontal Box placed into a %s by its content", (classId) => {
    const outer = layerActor("outer", [component("outer-c", classId)]);
    const [box] = placeIntoContainer([outer], [spawn("2d-horizontal-box", "actor-2")], outer);
    expect(sizeOf(box!)).toEqual({ widthMode: "content", heightMode: "content", width: 400, height: 400 });
  });

  it("keeps the size a project Class gives its box", () => {
    const outer = layerActor("outer", [component("outer-c", "2DVerticalBoxComponent")]);
    const card = { ...spawn("2d-vertical-box", "actor-2"), classId: "Card" };
    expect(sizeOf(placeIntoContainer([outer], [card], outer)[0]!)).toMatchObject({ widthMode: "fixed", heightMode: "fixed" });
  });

  it("gives the Scroll Box a scroll range once the placed box's children run past its height", () => {
    const scroll = scrollBox();
    const [list] = placeIntoContainer([scroll], [spawn("2d-vertical-box", "list")], scroll);
    const rows = placeIntoContainer([scroll, list!], ["a", "b", "c", "d", "e", "f"].map((id) => spawn("2d-material", id)), list!);
    const result = resolveOverlayLayout([scroll, list!, ...rows]);
    // Six 100 pixel rows in a 400 pixel window.
    expect(result.entries.get("scroll/scroll-c")!.scroll).toMatchObject({ maxY: 200 });
  });
});

describe("componentPropertiesUnder", () => {
  const vertical = { widthMode: "fixed", heightMode: "fixed", width: 400, height: 400 };
  const content = { ...vertical, widthMode: "content", heightMode: "content" };
  it.each([
    ["a Vertical Box under a vertical Scroll Box", "2DVerticalBoxComponent", component("s", "2DScrollBoxComponent"), content],
    ["a Horizontal Box under a 2D Button", "2DHorizontalBoxComponent", component("b", "2DButtonComponent"), content],
    ["a Wrap Box under a Vertical Box", "2DWrapBoxComponent", component("v", "2DVerticalBoxComponent"), vertical],
    ["a Vertical Box at the root", "2DVerticalBoxComponent", undefined, vertical],
  ])("sizes %s", (_label, classId, parent, expected) => {
    expect(componentPropertiesUnder(classId, vertical, parent)).toEqual(expected);
  });

  it("leaves a 2D Text under a Scroll Box as it is", () => {
    expect(componentPropertiesUnder("2DTextComponent", { text: "Hi" }, component("s", "2DScrollBoxComponent"))).toEqual({ text: "Hi" });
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

  it("keeps a new 2D Text beside a 2D Button on the same actor, where the button makes it clickable", () => {
    expect(addedComponentPlacement([component("button", "2DButtonComponent")], "2DTextComponent")).toBeNull();
  });

  it.each([
    ["an image button", [component("t", "2DTextureComponent"), component("b", "2DButtonComponent")]],
    ["a 2D Background Blur", [component("blur", "2DBackgroundBlurComponent")]],
    ["a Post-Processing Panel", [component("pp", "2DPostProcessingPanelComponent")]],
  ])("keeps a new 2D Text a root component on %s, which only Place Actors places into", (_label, components) => {
    expect(addedComponentPlacement(components, "2DTextComponent")).toBeNull();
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
