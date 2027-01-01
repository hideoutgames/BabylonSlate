import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, renderTransformOf } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";
import type { RuntimePropertyWrites } from "./runtime-property-writes";

type Inherited = Extract<CommandMessage, { type: "setOverlayInheritedOpacity" }>;

describe("Scene Layer inherited Opacity", () => {
  it("fades and moves a child with the Named Slot it asks for, also after a script changes which one", async () => {
    const layer = createDefaultSceneLayer();
    const translation = renderTransformOf({ translation: [100, 0] });
    layer.actors = [
      createActor("card", "Card", { classId: "CardActor", components: [
        { id: "frame", classId: "2DVerticalBoxComponent", properties: {} },
        { id: "content", classId: "2DNamedSlotComponent", parentId: "frame", properties: { slotName: "Content", opacity: 0.2 } },
        { id: "footer", classId: "2DNamedSlotComponent", parentId: "frame", properties: { slotName: "Footer", opacity: 0.5, renderTransform: translation } },
      ] }),
      createActor("item", "Item", { classId: "CardActor", parentId: "card", layoutSlot: { slotName: "Content" }, components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Go" } }] }),
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "card", classId: "CardActor", parentClassId: "SceneLayerActor", anchors: [],
        source: ['export function toFooter(ctx) { ctx.setLayoutBlock(ctx.self, "slot", { slotName: "Footer" }); }',
          'export function rename(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "footer"), "slotName", "Other"); }'].join("\n"),
        entryPoints: [{ name: "toFooter", event: "ToFooter", isAsync: false }, { name: "rename", event: "Rename", isAsync: false }] }]);
      runtime.realizePlayWorld();
      const guid = runtime.createSceneLayer("hud")!.guid;
      runtime.start(); runtime.tick();
      const actor = (id: string) => runtime.getWorld().findActor(`${guid}:${id}`)!;
      const slotId = commands.flatMap((command) => command.type === "spawn" && command.actorGuid === `${guid}:item` ? [command.slotId] : [])[0];
      const drawn = () => {
        const opacity = commands.flatMap((command) => command.type === "setOverlayInheritedOpacity" && command.slotId === slotId ? [command.components.text] : []).at(-1);
        const boxes = commands.flatMap((command) => command.type === "setRenderTransforms" && command.slotId === slotId ? [command.boxes?.map((box) => [box.componentId, box.transform])] : []).at(-1);
        return [opacity, boxes];
      };
      expect(drawn()).toEqual([0.2, undefined]);
      runtime.invokeScriptEvent("CardActor", "ToFooter", actor("item")); runtime.tick();
      expect(drawn()).toEqual([0.5, [["footer", translation]]]);
      runtime.invokeScriptEvent("CardActor", "Rename", actor("card")); runtime.tick();
      expect(drawn()).toEqual([1, undefined]);
    } finally { runtime.stop(); }
  });

  it("sends each slot's inherited values, and on an Opacity write only the written subtree's changed slots", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
        { id: "list", classId: "2DVerticalBoxComponent", properties: { opacity: 0.5 } },
        { id: "frame", classId: "2DPanelComponent", parentId: "list", properties: { opacity: 0.5 } },
      ] }),
      createActor("row", "Row", { classId: "SceneLayerActor", parentId: "menu", components: [
        { id: "label", classId: "2DTextComponent", properties: { text: "Go", opacity: 0.8 } },
      ] }),
      createActor("icon", "Icon", { classId: "SceneLayerActor", parentId: "row", components: [{ id: "image", classId: "2DTextureComponent", properties: {} }] }),
      createActor("score", "Score", { classId: "SceneLayerActor", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "0", opacity: 0.5 } }] }),
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const liveLayer = runtime.createSceneLayer("hud")!;
      runtime.start(); runtime.tick();
      const world = runtime.getWorld();
      const guid = (id: string) => `${liveLayer.guid}:${id}`;
      const slotOf = (actorGuid: string) => commands.find((command): command is Extract<CommandMessage, { type: "spawn" }> =>
        command.type === "spawn" && command.actorGuid === actorGuid)!.slotId;
      const sent = () => commands.filter((command): command is Inherited => command.type === "setOverlayInheritedOpacity");
      const lastFor = (id: string) => sent().filter((command) => command.slotId === slotOf(guid(id))).at(-1);
      // A script's write: the variable, then the property write it reports.
      const writes = (runtime as unknown as { propertyWrites: RuntimePropertyWrites }).propertyWrites;
      const writeOpacity = (actorId: string, componentId: string, value: number) => {
        const component = world.findActor(guid(actorId))!.components.find((entry) => entry.guid === componentId)!;
        component.setVariable("opacity", value);
        writes.refreshComponent(component, "opacity");
      };
      // The frame is under the list; the row under the menu's root box, the list; the icon under the row's label.
      expect(lastFor("menu")?.components).toEqual({ frame: 0.5 });
      expect(lastFor("row")?.components).toEqual({ label: 0.5 });
      expect(lastFor("icon")?.components.image).toBeCloseTo(0.4);
      expect(lastFor("score")?.components).toEqual({ text: 1 });

      const count = sent().length;
      runtime.tick();
      expect(sent()).toHaveLength(count);

      // The row's own Opacity changes what its subtree inherits, not its own inherited value nor anything outside it.
      writeOpacity("row", "label", 0.25);
      runtime.tick();
      expect(sent().slice(count).map((command) => command.slotId)).toEqual([slotOf(guid("icon"))]);
      expect(lastFor("icon")?.components.image).toBeCloseTo(0.125);

      // A container's write reaches every descendant; the container itself draws nothing with it.
      const before = sent().length;
      writeOpacity("menu", "list", 1);
      runtime.tick();
      expect(sent().slice(before).map((command) => command.slotId).sort()).toEqual([slotOf(guid("menu")), slotOf(guid("row")), slotOf(guid("icon"))].sort());
      expect(lastFor("menu")?.components).toEqual({ frame: 1 });
      expect(lastFor("icon")?.components.image).toBeCloseTo(0.25);
      expect(commands.some((command) => command.type === "setOverlayVisualStyle" && command.componentId === "list")).toBe(false);

      // Re-parented out of the menu: only the moved branch is sent again.
      const moved = sent().length;
      world.findActor(guid("row"))!.setVariable("parentId", guid("score"));
      runtime.tick();
      expect(sent().slice(moved).map((command) => command.slotId).sort()).toEqual([slotOf(guid("row")), slotOf(guid("icon"))].sort());
      expect(lastFor("row")?.components).toEqual({ label: 0.5 });
      expect(lastFor("icon")?.components.image).toBeCloseTo(0.125);
    } finally { runtime.stop(); }
  });
});
