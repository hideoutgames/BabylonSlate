import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, overlayLayoutKey, resolveOverlayLayout, type SerializedActor, type SerializedComponent, type SerializedScene } from "@haptic/core";
import {
  componentReplaceTarget, replaceComponentContainer, replaceSceneContainer, sceneReplaceTarget, wrapActorsRefusal, wrapComponents, wrapComponentsRefusal,
  wrapContainerSections, wrapSceneActors,
} from "./wrap-and-replace";

const component = (id: string, classId: string, extra: Partial<SerializedComponent> = {}): SerializedComponent => ({ id, classId, properties: {}, ...extra });
const layerActor = (id: string, components: SerializedComponent[], extra: Partial<SerializedActor> = {}): SerializedActor =>
  ({ ...createActor(id, id, { classId: "SceneLayerActor", components }), ...extra });
const at = (x: number, y: number, z = 0) => ({ position: [x, y, z] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
const layer = (actors: SerializedActor[]): SerializedScene => ({ ...createDefaultScene("2d"), actors });
const byId = (scene: SerializedScene, id: string) => scene.actors.find((actor) => actor.id === id)!;

describe("wrapContainerSections", () => {
  it("lists 2D Panel and 2D Button under Common, then the layout boxes, with Add Component's titles and no Named Slot, Spacer or Mask Panel", () => {
    expect(wrapContainerSections().map((section) => [section.label, section.elements.map((element) => element.title)])).toEqual([
      ["Common", ["2D Panel", "2D Button"]],
      ["Layout", ["2D Vertical Box", "2D Horizontal Box", "2D Overlay Box", "2D Size Box", "2D Scale Box", "2D Wrap Box", "2D Uniform Grid", "2D Grid Panel",
        "2D Scroll Box", "2D Safe Area"]],
    ]);
  });
});

describe("wrapSceneActors", () => {
  const scene = () => layer([
    layerActor("menu", [component("menu-c", "2DVerticalBoxComponent")]),
    layerActor("before", [component("before-c", "2DTextComponent")], { parentId: "menu" }),
    layerActor("title", [component("title-c", "2DTextComponent")], { parentId: "menu", layoutSlot: { horizontalAlignment: "center", paddingTop: 8, size: "fill" }, transform: at(3, 4, -2) }),
    layerActor("other", [component("other-c", "2DTextComponent")]),
    layerActor("body", [component("body-c", "2DTextComponent")], { parentId: "menu", layoutSlot: { paddingLeft: 5 }, transform: at(1, 1, -1) }),
  ]);

  it("puts a new container where the first selected actor was, taking its slot, and moves the selection into it in order with default slots", () => {
    const next = wrapSceneActors(scene(), ["body", "title"], "2DVerticalBoxComponent", "actor-9")!;
    expect(next.actors.map((actor) => [actor.id, actor.parentId])).toEqual([
      ["menu", null], ["before", "menu"], ["actor-9", "menu"], ["title", "actor-9"], ["other", null], ["body", "actor-9"],
    ]);
    const container = byId(next, "actor-9");
    expect(container.name).toBe("2D Vertical Box");
    expect(container.layoutSlot).toEqual({ horizontalAlignment: "center", paddingTop: 8, size: "fill" });
    expect(container.components).toEqual([expect.objectContaining({ classId: "2DVerticalBoxComponent",
      properties: expect.objectContaining({ widthMode: "content", heightMode: "content" }) })]);
    expect(byId(next, "title").layoutSlot).toBeUndefined();
    expect(byId(next, "body").layoutSlot).toBeUndefined();
    // The container has title's Z-Order, and a child's counts from its parent's: each keeps the one it drew at.
    expect(container.transform.position).toEqual([3, 4, -2]);
    expect(byId(next, "title").transform.position).toEqual([0, 0, 0]);
    expect(byId(next, "body").transform.position).toEqual([0, 0, 1]);
  });

  it("gives a free top-level actor's position and folder to its container", () => {
    const free = layer([
      layerActor("a", [component("a-c", "2DTextComponent")], { transform: at(120, -40, -3), folderId: "hud" }),
      layerActor("b", [component("b-c", "2DTextComponent")], { transform: at(-60, 10, -4), folderId: "hud" }),
    ]);
    const next = wrapSceneActors(free, ["a", "b"], "2DOverlayBoxComponent", "actor-3")!;
    const container = byId(next, "actor-3");
    expect([container.parentId, container.folderId, container.transform.position]).toEqual([null, "hud", [120, -40, -3]]);
    expect(next.actors.map((actor) => [actor.id, actor.parentId, actor.folderId, actor.transform.position.slice(0, 2)])).toEqual([
      ["actor-3", null, "hud", [120, -40]], ["a", "actor-3", "hud", [0, 0]], ["b", "actor-3", "hud", [0, 0]],
    ]);
  });

  it("gives each actor wrapped in a Uniform Grid the next free cell, dropping the cells they had", () => {
    const grid = layer([
      layerActor("a", [component("a-c", "2DTextComponent")], { layoutSlot: { row: 3, column: 2 } }),
      layerActor("b", [component("b-c", "2DTextComponent")]),
    ]);
    const next = wrapSceneActors(grid, ["a", "b"], "2DUniformGridComponent", "actor-3")!;
    expect([byId(next, "a").layoutSlot, byId(next, "b").layoutSlot]).toEqual([undefined, { column: 1 }]);
    expect(byId(next, "actor-3").layoutSlot).toEqual({ row: 3, column: 2 });
  });

  it("wraps in a 2D Panel, which its content sizes, and keeps a Scroll Box fixed along its scroll axis only", () => {
    const one = layer([layerActor("a", [component("a-c", "2DTextComponent")])]);
    const panel = wrapSceneActors(one, ["a"], "2DPanelComponent", "actor-2")!;
    expect(byId(panel, "actor-2").components[0]!.properties.layoutContainer).toEqual({ sizeToContent: true });
    const scroll = wrapSceneActors(one, ["a"], "2DScrollBoxComponent", "actor-2")!;
    expect(byId(scroll, "actor-2").components[0]!.properties).toEqual(expect.objectContaining({ widthMode: "content", heightMode: "fixed" }));
  });

  it("refuses actors under different parents", () => {
    const refused = scene();
    expect(wrapActorsRefusal(refused, ["title", "other"])).toEqual({ reason: "Select Actors That Share One Parent" });
    expect(wrapSceneActors(refused, ["title", "other"], "2DVerticalBoxComponent", "actor-9")).toBeUndefined();
  });

  it("gives the container a top-level actor's Canvas slot, which the wrapped actor no longer needs", () => {
    const anchored = layer([{ ...layerActor("badge", [component("badge-c", "2DPanelComponent")]), canvasSlot: { anchorMinX: 1, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 } }]);
    const wrapped = wrapSceneActors(anchored, ["badge"], "2DOverlayBoxComponent", "actor-2")!;
    expect(byId(wrapped, "actor-2").canvasSlot).toEqual({ anchorMinX: 1, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 });
    expect(byId(wrapped, "badge")).not.toHaveProperty("canvasSlot");
  });
});

describe("replaceSceneContainer", () => {
  const scene = (box: SerializedComponent, extra: Partial<SerializedActor> = {}) => layer([
    layerActor("menu", [box, component("label", "2DTextComponent", { parentId: box.id, properties: { layoutSlot: { size: "fill", horizontalAlignment: "right" } } })], {
      layoutSlot: { paddingTop: 4 }, visibility: "hidden", ...extra }),
    layerActor("a", [component("a-c", "2DTextComponent")], { parentId: "menu", layoutSlot: { size: "fill", fillWeight: 2, verticalAlignment: "bottom", row: 2, paddingLeft: 3 } }),
    layerActor("b", [component("b-c", "2DTextComponent")], { parentId: "menu" }),
  ]);
  const vertical = component("menu-c", "2DVerticalBoxComponent", { properties: {
    widthMode: "content", heightMode: "fixed", height: 250, gap: 12, paddingLeft: 6, paddingTop: 6, paddingRight: 6, paddingBottom: 6,
    layoutContainer: { clipping: "clip" }, layoutSize: { maxWidth: 300 }, opacity: 0.5 } });

  it("changes the container's class in place, keeping what both types have and each child's slot fields the new parent has", () => {
    const next = replaceSceneContainer(scene(vertical), "menu", "2DHorizontalBoxComponent")!;
    const menu = byId(next, "menu");
    expect([menu.id, menu.name, menu.layoutSlot, menu.visibility]).toEqual(["menu", "menu", { paddingTop: 4 }, "hidden"]);
    expect(menu.components[0]).toEqual(expect.objectContaining({ id: "menu-c", classId: "2DHorizontalBoxComponent" }));
    expect(menu.components[0]!.properties).toEqual(expect.objectContaining({
      widthMode: "content", heightMode: "fixed", height: 250, gap: 12, paddingLeft: 6, paddingBottom: 6, layoutContainer: { clipping: "clip" }, layoutSize: { maxWidth: 300 },
    }));
    expect(menu.components[0]!.properties).not.toHaveProperty("opacity");
    expect(byId(next, "a").layoutSlot).toEqual({ size: "fill", fillWeight: 2, verticalAlignment: "bottom", paddingLeft: 3 });
    expect(menu.components[1]!.properties.layoutSlot).toEqual({ size: "fill", horizontalAlignment: "right" });
  });

  it("drops stack fields for a one-cell container and keeps alignment and padding", () => {
    const next = replaceSceneContainer(scene(vertical), "menu", "2DOverlayBoxComponent")!;
    expect(byId(next, "a").layoutSlot).toEqual({ verticalAlignment: "bottom", paddingLeft: 3 });
    expect(byId(next, "menu").components[0]!.properties.gap).toBe(0);
  });

  it("gives children coming from no grid the next free cells of a new grid", () => {
    const next = replaceSceneContainer(scene(vertical), "menu", "2DUniformGridComponent")!;
    expect([byId(next, "a").layoutSlot, byId(next, "b").layoutSlot]).toEqual([{ verticalAlignment: "bottom", paddingLeft: 3 }, { column: 1 }]);
  });

  it("moves a box's Padding into a 2D Panel's container Padding with its Clipping", () => {
    const next = replaceSceneContainer(scene(vertical), "menu", "2DPanelComponent")!;
    expect(byId(next, "menu").components[0]!.properties.layoutContainer).toEqual({ paddingLeft: 6, paddingTop: 6, paddingRight: 6, paddingBottom: 6, sizeToContent: true, clipping: "clip" });
  });

  const panel = (sizeToContent: boolean) => component("c", "2DPanelComponent", { properties: { layoutContainer: { ...(sizeToContent ? { sizeToContent } : {}), paddingLeft: 10 } } });
  const box = (properties: Record<string, unknown>, classId = "2DVerticalBoxComponent") => component("c", classId, { properties: { width: 300, height: 200, ...properties } });
  it.each<[string, SerializedComponent, [number, number], string, [number, number]]>([
    ["a sized Panel to a Vertical Box", panel(false), [6, -4], "2DVerticalBoxComponent", [600, 400]],
    ["a sized Panel to a Size Box", panel(false), [6, 4], "2DSizeBoxComponent", [600, 400]],
    ["a sized Panel to a Button", panel(false), [6, 4], "2DButtonComponent", [600, 400]],
    ["a sized Panel to a Scroll Box", panel(false), [6, 4], "2DScrollBoxComponent", [600, 400]],
    ["a Panel its content sizes, resized once, to an Overlay Box", panel(true), [6, 4], "2DOverlayBoxComponent", [130, 80]],
    ["a scaled fixed box to a Panel", box({}), [2, 1], "2DPanelComponent", [600, 200]],
    ["a scaled fixed box to a Size Box", box({}), [2, 1], "2DSizeBoxComponent", [600, 200]],
    ["a content box to a Panel", box({ widthMode: "content", heightMode: "content", paddingLeft: 10 }), [1, 1], "2DPanelComponent", [130, 80]],
    ["a Size Box to a Horizontal Box", component("c", "2DSizeBoxComponent", { properties: { widthOverride: 250 } }), [1, 1], "2DHorizontalBoxComponent", [250, 80]],
    ["a Scroll Box fixed along its axis to an Overlay Box", box({ heightMode: "content" }, "2DScrollBoxComponent"), [1, 1], "2DOverlayBoxComponent", [300, 200]],
  ])("keeps the drawn size of %s", (_label, container, [x, y], classId, size) => {
    const before = layer([
      layerActor("menu", [container], { transform: { ...at(0, 0), scale: [x, y, 1] } }),
      layerActor("child", [component("child-c", "2DPainterComponent", { properties: { width: 120, height: 80 } })], { parentId: "menu" }),
    ]);
    const drawn = (scene: SerializedScene) => { const { width, height } = resolveOverlayLayout(scene.actors).entries.get(overlayLayoutKey("menu"))!.rect; return [width, height]; };
    expect(drawn(before)).toEqual(size.map((value) => expect.closeTo(value)));
    expect(drawn(replaceSceneContainer(before, "menu", classId)!)).toEqual(size.map((value) => expect.closeTo(value)));
  });

  it("leaves a Panel or Button another container places sized by its content", () => {
    const slotted = layer([
      layerActor("list", [box({})]), layerActor("menu", [panel(false)], { parentId: "list" }),
      layerActor("child", [component("child-c", "2DPainterComponent", { properties: { width: 120, height: 80 } })], { parentId: "menu" }),
    ]);
    expect(byId(replaceSceneContainer(slotted, "menu", "2DVerticalBoxComponent")!, "menu").components[0]!.properties).toMatchObject({ widthMode: "content", heightMode: "content" });
  });

  it("leaves the slot of a child a Named Slot of the actor holds", () => {
    const withSlot = scene({ ...vertical });
    const menu = byId(withSlot, "menu");
    menu.components.push(component("named", "2DNamedSlotComponent", { parentId: "menu-c", properties: { slotName: "Content" } }));
    withSlot.actors.push(layerActor("held", [component("held-c", "2DTextComponent")], { parentId: "menu", layoutSlot: { slotName: "Content", size: "fill" } }));
    const next = replaceSceneContainer(withSlot, "menu", "2DUniformGridComponent")!;
    expect(byId(next, "held").layoutSlot).toEqual({ slotName: "Content", size: "fill" });
    expect(byId(next, "b").layoutSlot).toEqual({ column: 1 });
  });

  it("is offered only on a container that holds children, and refused on a container that comes from the actor's Class", () => {
    expect(sceneReplaceTarget(layer([layerActor("empty", [component("e", "2DVerticalBoxComponent")])]), "empty")).toBeUndefined();
    expect(sceneReplaceTarget(scene(vertical), "a")).toBeUndefined();
    const instance = scene({ ...vertical, sourceId: "class-box" });
    expect(sceneReplaceTarget(instance, "menu")?.refusal).toEqual({ reason: "Its Container Comes From Its Class" });
    expect(replaceSceneContainer(instance, "menu", "2DHorizontalBoxComponent")).toBeUndefined();
  });
});

describe("Class component trees", () => {
  type Row = SerializedComponent & { inheritedFrom?: string };
  const rows = (): Row[] => [
    component("frame", "2DVerticalBoxComponent"),
    component("icon", "2DTextureComponent", { parentId: "frame", properties: { layoutSlot: { size: "fill" } } }),
    component("label", "2DTextComponent", { parentId: "frame", transform: at(9, 9, -1) }),
    component("script", "AudioComponent"),
  ];

  it("wraps sibling components in a new container in their place, which takes the first one's slot", () => {
    const next = wrapComponents(rows(), ["label", "icon"], "2DHorizontalBoxComponent", "prefab-component-5")!;
    expect(next.map((row) => [row.id, row.parentId ?? null])).toEqual([
      ["frame", null], ["prefab-component-5", "frame"], ["icon", "prefab-component-5"], ["label", "prefab-component-5"], ["script", null],
    ]);
    expect(next[1]!.properties).toEqual(expect.objectContaining({ layoutSlot: { size: "fill" }, widthMode: "content", heightMode: "content" }));
    expect(next[2]!.properties.layoutSlot).toBeUndefined();
    expect(next[3]!.transform?.position).toEqual([0, 0, -1]);
  });

  it("keeps the Z-Order each wrapped component drew at under a container that takes the first one's", () => {
    const raised = rows().map((row) => row.id === "icon" ? { ...row, transform: at(2, 3, -4) } : row);
    raised.splice(3, 0, component("plain", "2DTextComponent", { parentId: "frame" }));
    const next = wrapComponents(raised, ["icon", "label", "plain"], "2DOverlayBoxComponent", "prefab-component-5")!;
    expect(next.slice(1, 5).map((row) => [row.id, row.transform?.position])).toEqual([
      ["prefab-component-5", [2, 3, -4]], ["icon", [0, 0, 0]], ["label", [0, 0, 3]], ["plain", [0, 0, 4]],
    ]);
  });

  it.each([
    ["components under different parents", ["frame", "icon"], "Select Components That Share One Parent"],
    ["a component that is not laid out", ["script"], "Only Laid-Out 2D Components Can Be Wrapped"],
  ])("refuses to wrap %s", (_label, ids, reason) => {
    expect(wrapComponentsRefusal(rows(), ids)).toEqual({ reason });
  });

  it("refuses inherited components", () => {
    const inherited: Row[] = rows().map((row) => row.id === "icon" ? { ...row, inheritedFrom: "Base" } : row);
    expect(wrapComponentsRefusal(inherited, ["icon"])).toEqual({ reason: "Inherited Components Cannot Be Wrapped" });
    expect(componentReplaceTarget([{ ...rows()[0]!, inheritedFrom: "Base" }, rows()[1]!], "frame")?.refusal).toEqual({ reason: "Inherited Components Cannot Be Replaced" });
  });

  it("keeps the size a Class component's scale gave a Panel in the box that replaces it", () => {
    const root: Row[] = [component("p", "2DPanelComponent", { transform: { ...at(5, 0), scale: [6, 4, 1] } }), component("x", "2DTextComponent", { parentId: "p" })];
    const [next] = replaceComponentContainer(root, "p", "2DVerticalBoxComponent")!;
    expect(next!.transform).toEqual(at(5, 0));
    expect(next!.properties).toMatchObject({ width: 600, height: 400, widthMode: "fixed", heightMode: "fixed" });
  });

  it("replaces a grid with a grid keeping cells, and a container with children only", () => {
    const grid: Row[] = [component("g", "2DUniformGridComponent"), component("x", "2DTextComponent", { parentId: "g", properties: { layoutSlot: { row: 1, column: 2 } } })];
    const next = replaceComponentContainer(grid, "g", "2DGridPanelComponent")!;
    expect(next.map((row) => [row.id, row.classId, row.properties.layoutSlot])).toEqual([["g", "2DGridPanelComponent", undefined], ["x", "2DTextComponent", { row: 1, column: 2 }]]);
    expect(componentReplaceTarget(rows(), "label")).toBeUndefined();
  });
});
