import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, overlayLayoutKey, type SerializedActor } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript, ScriptContext } from "./script-host";
import type { SceneLayerOverlay } from "./scene-layer-overlay";

const button = (id: string): SerializedActor => createActor(id, id, { classId: "SceneLayerActor", components: [{ id: `${id}-button`, classId: "2DButtonComponent", properties: {} }] });
/** A Class whose On Destroyed gives the focus to the layer's button, which lays the layers out while the actor is ending. */
const ending = (classId: string): CompiledScript => ({
  assetGuid: `${classId}.class`, classId, parentClassId: "SceneLayerActor", anchors: [],
  source: "export function onDestroyed(ctx) { globalThis.__ended(ctx); }", entryPoints: [{ name: "onDestroyed", event: "onDestroyed", isAsync: false }],
  components: [{ id: "visual", classId: "2DPanelComponent", properties: { opacity: 0.5 } }],
}) as unknown as CompiledScript;

async function layerRuntime(actors: SerializedActor[], scripts: CompiledScript[] = []) {
  const commands: CommandMessage[] = [];
  const layer = createDefaultSceneLayer();
  layer.actors = actors;
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command) });
  await runtime.loadScripts(scripts);
  runtime.realizePlayWorld();
  const { guid } = runtime.createSceneLayer("hud")!;
  runtime.start();
  runtime.tick();
  const overlay = (runtime as unknown as { overlay: SceneLayerOverlay }).overlay;
  const world = runtime.getWorld();
  let focused = 0;
  (globalThis as { __ended?: (ctx: ScriptContext) => void }).__ended = (ctx) => {
    focused++;
    ctx.callComponentFunction(world.findActor(`${guid}:go`)!.components[0]!, "setFocusTarget", {});
  };
  return {
    runtime, world, overlay, commands, guid, actor: (id: string) => world.findActor(`${guid}:${id}`)!, focused: () => focused,
    stop: () => { delete (globalThis as { __ended?: unknown }).__ended; runtime.stop(); },
  };
}

const list = (properties: Record<string, unknown> = {}): SerializedActor => createActor("list", "List", { classId: "SceneLayerActor", components: [
  { id: "rows", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 300, itemClassId: "Row", itemHeight: 40, itemCount: 3, ...properties } }] });

describe("Scene Layer actors that end", () => {
  it("no longer pass their Opacity on once they ended, also when their On Destroyed laid the layer out", async () => {
    const f = await layerRuntime([
      createActor("panel", "Panel", { classId: "Fading", components: [{ id: "visual", classId: "2DPanelComponent", properties: { opacity: 0.5 } }] }),
      createActor("label", "Label", { classId: "SceneLayerActor", parentId: "panel", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Go" } }] }),
      button("go"),
    ], [ending("Fading")]);
    try {
      const inherited = () => f.commands.filter((command): command is Extract<CommandMessage, { type: "setOverlayInheritedOpacity" }> => command.type === "setOverlayInheritedOpacity" &&
        command.slotId === (f.runtime as unknown as { guidSlot(guid: string): number }).guidSlot(`${f.guid}:label`)).at(-1);
      expect(JSON.stringify(inherited())).toContain("0.5");
      f.world.destroyActorInstance(f.actor("panel"));
      f.runtime.tick();
      expect(f.focused()).toBe(1);
      expect(f.actor("label").destroyed).toBe(false);
      expect(JSON.stringify(inherited())).not.toContain("0.5");
    } finally { f.stop(); }
  });

  it("leave a virtualized list's row to be created again, also when their On Destroyed laid the layer out", async () => {
    const f = await layerRuntime([list(), button("go")], [ending("Row")]);
    try {
      const rows = () => f.world.getActors().filter((actor) => actor.classId === "Row" && !actor.destroyed).map((actor) => actor.getVariable("itemIndex")).sort();
      expect(rows()).toEqual([0, 1, 2]);
      f.world.destroyActorInstance(f.world.getActors().find((actor) => actor.getVariable("itemIndex") === 1)!);
      for (let tick = 0; tick < 3; tick++) f.runtime.tick();
      expect(f.focused()).toBe(1);
      expect(rows()).toEqual([0, 1, 2]);
    } finally { f.stop(); }
  });

  it("are reported gone from the layout with their render slot, not a layout after it", async () => {
    const f = await layerRuntime([list({ itemCount: 4 }), button("go")], [ending("Row")]);
    try {
      const rows = f.world.getActors().filter((actor) => actor.classId === "Row"), retired = rows.filter((actor) => Number(actor.getVariable("itemIndex")) > 0);
      expect(retired).toHaveLength(3);
      f.commands.length = 0;
      f.actor("list").components[0]!.setVariable("itemCount", 1);
      f.overlay.applyLayouts();
      const layouts = f.commands.filter((command): command is Extract<CommandMessage, { type: "sceneLayerLayout" }> => command.type === "sceneLayerLayout");
      expect(layouts).toHaveLength(1);
      // The World holds them until its next flush.
      expect(retired.every((actor) => !actor.destroyed)).toBe(true);
      expect([...layouts[0]!.removed ?? []].sort()).toEqual(expect.arrayContaining(retired.flatMap((actor) => [actor.guid, ...actor.components.map((component) => overlayLayoutKey(actor.guid, component.guid))])));
      expect(layouts[0]!.removed).not.toContain(rows.find((actor) => !retired.includes(actor))!.guid);
    } finally { f.stop(); }
  });

  it("are not kept by what follows the writes of a layer that was removed", async () => {
    const f = await layerRuntime([button("go"), button("stop")]);
    try {
      const { writes } = (f.overlay as unknown as { layout: { writes: { byLayer: Map<string, unknown> } } }).layout;
      expect(writes.byLayer.size).toBe(1);
      for (let turn = 0; turn < 3; turn++) {
        const { guid } = f.runtime.createSceneLayer("hud")!;
        f.runtime.tick();
        expect(writes.byLayer.size).toBe(2);
        f.runtime.removeSceneLayer(guid);
        f.runtime.tick();
      }
      expect(writes.byLayer.size).toBe(1);
    } finally { f.stop(); }
  });
});

describe("a virtualized list whose item Class loads after the layer was laid out", () => {
  it("creates its rows once it is there", async () => {
    const f = await layerRuntime([list({ itemClassId: "Late" }), button("go")]);
    try {
      const rows = () => f.world.getActors().filter((actor) => actor.classId === "Late" && !actor.destroyed).length;
      f.runtime.tick();
      expect(rows()).toBe(0);
      await f.runtime.loadScripts([ending("Late")]);
      for (let tick = 0; tick < 2; tick++) f.runtime.tick();
      expect(rows()).toBe(3);
    } finally { f.stop(); }
  });
});

describe("an element attached to an actor of another Scene Layer", () => {
  it("inherits no Opacity from it, whatever changed last", async () => {
    const f = await layerRuntime([
      createActor("panel", "Panel", { classId: "SceneLayerActor", components: [{ id: "visual", classId: "2DPanelComponent", properties: { opacity: 0.5 } }] }),
      createActor("label", "Label", { classId: "SceneLayerActor", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Go" } }] }),
    ]);
    try {
      const other = f.runtime.createSceneLayer("hud")!.guid, label = f.actor("label"), panel = f.world.findActor(`${other}:panel`)!;
      f.runtime.tick();
      const slot = (f.runtime as unknown as { guidSlot(guid: string): number }).guidSlot(label.guid);
      const inherited = () => Object.values(f.commands.filter((command): command is Extract<CommandMessage, { type: "setOverlayInheritedOpacity" }> => command.type === "setOverlayInheritedOpacity" && command.slotId === slot).at(-1)!.components);
      label.setVariable("parentId", f.actor("panel").guid);
      f.runtime.tick();
      expect(inherited()).toEqual([0.5]);
      label.setVariable("parentId", panel.guid);
      f.runtime.tick();
      expect(inherited()).toEqual([1]);
      panel.components[0]!.setVariable("opacity", 0.3);
      f.overlay.noteOpacity(panel);
      f.runtime.tick();
      expect(inherited()).toEqual([1]);
    } finally { f.stop(); }
  });
});
