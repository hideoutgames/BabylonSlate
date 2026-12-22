import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneLayer, type SerializedComponent } from "@haptic/core";
import { layerComponentPreviews } from "./layer-component-previews";

const layer = (id: string, properties: Record<string, unknown>): SerializedComponent => ({ id, classId: "LayerComponent", properties });
const text: SerializedComponent = { id: "prefab-label", classId: "2DTextComponent", properties: { text: "Hi" } };
const button: SerializedComponent = { id: "prefab-button", classId: "2DButtonComponent", properties: {} };

describe("layerComponentPreviews", () => {
  const hud = { ...createDefaultSceneLayer(), name: "Hud", actors: [createActor("panel", "Panel", { classId: "SceneLayerActor" })] };
  hud.settings.canvas = { ...hud.settings.canvas, rootAnchor: "topLeft" };
  const sources = {
    classOf: (classId: string) => classId === "Badge" ? { components: [text, button], properties: {}, switcher: false, name: "Badge" } : null,
    layerDocument: (guid: string) => guid === "hud" ? hud : null,
  };

  it("previews each source once per Draw Size: a Class as its Prefab stand-ins, a Scene Layer as its actors with its Root", () => {
    const { entries, contentActors } = layerComponentPreviews([
      createActor("a", "A", { components: [layer("l1", { layerActorClassId: "Badge", drawSize: [200, 60] }), layer("l2", { layerAssetGuid: "hud" })] }),
      createActor("b", "B", { components: [layer("l3", { layerActorClassId: "Badge", drawSize: [200, 60] }), layer("l4", { layerActorClassId: "Badge" })] }),
    ], sources);
    expect(entries.map((entry) => [entry.key, entry.drawSize, entry.rootAnchor])).toEqual([
      ["class:Badge@200x60", [200, 60], undefined],
      ["asset:hud@500x500", [500, 500], "topLeft"],
      ["class:Badge@500x500", [500, 500], undefined],
    ]);
    // The Class's components stand in as actors, as its Prefab editor shows them.
    expect(entries[0]!.scene.actors.some((actor) => actor.components.some((component) => component.classId === "2DTextComponent"))).toBe(true);
    // Its Button draws nothing of its own over the Class's surface, as in Play.
    expect(entries[0]!.scene.actors.some((actor) => actor.components.some((component) => component.classId === "2DButtonComponent"))).toBe(false);
    expect(entries[1]!.scene.actors.map((actor) => actor.id)).toEqual(["panel"]);
    // Every previewed actor joins the asset collection under an id of its own.
    expect(contentActors.every((actor) => actor.id.startsWith("layerPreview:"))).toBe(true);
    expect(new Set(contentActors.map((actor) => actor.id)).size).toBe(contentActors.length);
  });

  it("previews a Class's Button beside its label while the Button names a state Material", () => {
    const colored = { ...button, properties: { normalMaterialGuid: "blue" } };
    const { entries } = layerComponentPreviews([createActor("a", "A", { components: [layer("l1", { layerActorClassId: "Colored" })] })],
      { ...sources, classOf: () => ({ components: [text, colored], properties: {}, switcher: false, name: "Colored" }) });
    expect(entries[0]!.scene.actors.flatMap((actor) => actor.components.map((component) => component.classId))).toContain("2DButtonComponent");
  });

  it("previews a Class's labelled Buttons where its box places them, Material or not", () => {
    const menu: SerializedComponent[] = [{ id: "column", classId: "2DVerticalBoxComponent", properties: {} }, { ...button, parentId: "column" }, { ...text, parentId: button.id }];
    const { entries } = layerComponentPreviews([createActor("a", "A", { components: [layer("l1", { layerActorClassId: "Menu" })] })],
      { ...sources, classOf: () => ({ components: menu, properties: {}, switcher: false, name: "Menu" }) });
    expect(entries[0]!.scene.actors.map((actor) => [actor.id, actor.parentId])).toEqual(expect.arrayContaining([[button.id, "column"], [text.id, button.id]]));
  });

  it("previews nothing for a missing source or one still loading", () => {
    const { entries } = layerComponentPreviews([
      createActor("a", "A", { components: [layer("l1", { layerActorClassId: "Door" }), layer("l2", { layerAssetGuid: "loading" }), layer("l3", {})] }),
    ], sources);
    expect(entries).toEqual([]);
  });
});
