import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createSeededRng, type SerializedActor } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import { RenderCommandEmitter } from "./render-command-emitter";
import type { SceneLayerButtonHelpersHost } from "./scene-layer-button-helpers";
import { sceneLayerTurnedOff } from "./scene-layer-turned-off";

const MATERIALS = { normalMaterialGuid: "normal", disabledMaterialGuid: "gray" };
const button = (id: string, properties: Record<string, unknown> = {}, parentId: string | null = null) => ({ id, classId: "2DButtonComponent", parentId, properties: { ...MATERIALS, ...properties } });

/** A game with one layer of `actors`, and what it tells the view. */
async function play(actors: SerializedActor[]) {
  const layer = createDefaultSceneLayer(), commands: CommandMessage[] = [];
  layer.actors = actors;
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command) });
  await runtime.loadScripts([{ assetGuid: "item", classId: "Item", parentClassId: "SceneLayerActor", anchors: [], source: "", entryPoints: [] }, { assetGuid: "menu", classId: "Menu", parentClassId: "SceneLayerActor", anchors: [],
    source: `const set = (ctx, id, key, value) => ctx.setVariableOn([ctx.self, ...ctx.getAllActorsOfClass("SceneLayerActor")].flatMap((actor) => actor.components).find((entry) => (entry.sourceId ?? entry.guid) === id), key, value);
      export function On(ctx) { set(ctx, "outer", "enabled", true); }
      export function Off(ctx) { set(ctx, "outer", "enabled", false); }
      export function Write(ctx) { set(ctx, ...ctx.self.getVariable("write")); }`,
    entryPoints: ["On", "Off", "Write"].map((name) => ({ name, event: name, isAsync: false })) }]);
  runtime.realizePlayWorld();
  const { guid } = runtime.createSceneLayer("hud")!;
  runtime.start(); runtime.tick();
  const world = runtime.getWorld(), actor = (id: string) => world.findActor(`${guid}:${id}`)!;
  const component = (id: string) => world.getActors().flatMap((entry) => entry.components).find((entry) => (entry.sourceId ?? entry.guid) === id)!;
  /** The Material a button was last sent: with its actor's visual, or on its own. */
  const material = (id: string) => {
    const target = component(id), slot = commands.flatMap((command) => command.type === "spawn" && command.actorGuid === target.owner!.guid ? [command.slotId] : [])[0];
    return commands.flatMap((command) => {
      if (command.type === "assignMaterial" && command.slotId === slot && (command.componentId === undefined || command.componentId === target.guid)) return [command.materialAssetGuid];
      if (command.type !== "assignMesh" || command.slotId !== slot) return [];
      return [command.parts ? command.parts.find((part) => part.componentId === target.guid)?.meshAssetGuid : command.meshAssetGuid];
    }).at(-1);
  };
  const run = (event: string) => { runtime.invokeScriptEvent("Menu", event, actor("menu")); runtime.tick(); };
  /** A graph writes a component's property. */
  const write = (id: string, key: string, value: unknown) => { actor("menu").setVariable("write", [id, key, value]); run("Write"); };
  return { runtime, world, actor, component, material, run, write };
}

describe("what a 2D Button that is off turns off in a game", () => {
  it("draws the Disabled Material of each button it holds, on its actor and on child actors, from the start and as it is turned off and on", async () => {
    for (const enabled of [true, false]) {
      const game = await play([createActor("menu", "Menu", { classId: "Menu", components: [button("outer", { enabled }), button("inner", {}, "outer")] }),
        createActor("row", "Row", { classId: "SceneLayerActor", parentId: "menu", components: [button("middle")] }), createActor("deep", "Deep", { classId: "SceneLayerActor", parentId: "row", components: [button("last")] }),
        createActor("beside", "Beside", { classId: "SceneLayerActor", components: [button("other")] })]);
      try {
        const all = () => ["outer", "inner", "middle", "last", "other"].map(game.material);
        const on = Array.from({ length: 5 }, () => "normal"), off = ["gray", "gray", "gray", "gray", "normal"];
        expect(all()).toEqual(enabled ? on : off);
        game.run(enabled ? "Off" : "On");
        expect(all()).toEqual(enabled ? off : on);
        game.run(enabled ? "On" : "Off");
        expect(all()).toEqual(enabled ? on : off);
      } finally { game.runtime.stop(); }
    }
  });

  it("keeps the items of a Virtualized List, which it turns off", async () => {
    for (const held of [true, false]) {
      const list = { id: "list", classId: "2DVirtualizedListComponent", parentId: held ? "outer" : null, properties: { width: 200, height: 100, itemClassId: "Item", itemCount: 3, itemHeight: 20 } };
      const game = await play(held ? [createActor("menu", "Menu", { classId: "Menu", components: [button("outer"), list] })]
        : [createActor("menu", "Menu", { classId: "Menu", components: [button("outer")] }), createActor("card", "Card", { classId: "SceneLayerActor", parentId: "menu", components: [list] })]);
      try {
        const items = () => game.world.getActors().filter((entry) => entry.classId === "Item" && !entry.destroyed).length;
        expect(items()).toBe(3);
        game.run("Off"); game.runtime.tick();
        expect([items(), sceneLayerTurnedOff(game.world).has(game.component("list"))]).toEqual([3, true]);
      } finally { game.runtime.stop(); }
    }
  });

  it("has a tap worked out again, as a graph writes a 2D Button, only for what may leave its tap to that one", async () => {
    for (const kind of ["2DSliderComponent", "2DButtonComponent"]) {
      const game = await play([createActor("menu", "Menu", { classId: "Menu", components: [button("outer", { enabled: false })] }), createActor("beside", "Beside", { classId: "SceneLayerActor", components: [button("other")] }), createActor("spare", "Spare", { classId: "SceneLayerActor", components: [] }),
        ...Array.from({ length: 30 }, (_, index) => createActor(`row${index}`, "Row", { classId: "SceneLayerActor", parentId: "menu", components: [{ id: `part${index}`, classId: kind, parentId: null, properties: kind === "2DButtonComponent" ? MATERIALS : {} }] }))]);
      try {
        const picked = vi.spyOn(RenderCommandEmitter.prototype, "refreshOverlayButtons");
        const count = (change: () => void) => { game.runtime.tick(); picked.mockClear(); change(); return new Set(picked.mock.calls.map(([actor]) => actor)).size; };
        /** Each write of a button's property after its first. */
        const writes = () => [["normalMaterialGuid", "gold", "normal"], ["hitTest", "passThrough", "block"], ["focusEnabled", false, true]].flatMap(([key, ...values]) => ["other", "outer"].map((id) => {
          for (const value of values) game.write(id, String(key), value);
          return Math.max(...values.map((value) => count(() => game.write(id, String(key), value))));
        }));
        // The button's own actor, which has no parent.
        expect(writes()).toEqual([1, 1, 1, 1, 1, 1]);
        expect(count(() => game.run("On"))).toBe(31);
        expect(writes()).toEqual([1, 1, 1, 1, 1, 1]);
        // What is off by itself goes by the Hit Test of the button that holds it.
        game.write("part7", "enabled", false);
        expect(writes()).toEqual([1, 1, 1, 2, 1, 1]);
        // Something else coming or going in the layer does not bring the rest back.
        game.run("Off");
        expect(count(() => { game.world.destroyActor(game.actor("spare").guid); game.write("outer", "normalMaterialGuid", "gold"); })).toBe(1);
      } finally { game.runtime.stop(); vi.restoreAllMocks(); }
    }
  });

  // Seeds that between them miss each part of what a write or a tree change has read again, were it left out.
  it.each([1, 2, 3, 12, 14, 32])("leaves no tap that working all of them out again would change, whatever a graph writes and the tree becomes (seed %i)", async (seed) => {
    const rng = createSeededRng(seed), pick = <T,>(values: readonly T[]): T => values[Math.floor(rng.nextFloat() * values.length)]!;
    const actor = (id: string, parentId: string | null, ...components: SerializedActor["components"]) => createActor(id, id, { classId: id === "menu" ? "Menu" : "SceneLayerActor", parentId, components });
    const part = (id: string, classId: string, parentId: string | null = null) => ({ id, classId, parentId, properties: {} });
    const game = await play([actor("menu", null, part("back", "2DPanelComponent"), part("outer", "2DButtonComponent", "back")), actor("click", "menu", part("area", "2DButtonComponent")), actor("value", "menu", part("slider", "2DSliderComponent")),
      actor("box", null, part("column", "2DVerticalBoxComponent"), part("ok", "2DButtonComponent", "column")), actor("row", "box", part("held", "2DButtonComponent")), actor("toggle", "row", part("check", "2DCheckboxComponent")), actor("last", "toggle", part("inner", "2DButtonComponent")),
      // Clickable by a child actor's button alone.
      actor("card", null, part("front", "2DPanelComponent")), actor("tap", "card", part("cover", "2DButtonComponent")), actor("knob", "card", part("range", "2DSliderComponent")),
      // A button in a box makes the panel around it clickable, or the card its actor joins, until a Material gives it a rectangle of its own.
      actor("sheet", null, part("paper", "2DPanelComponent"), part("stack", "2DVerticalBoxComponent", "paper"), part("go", "2DButtonComponent", "stack")), actor("dial", "sheet", part("turn", "2DSliderComponent")),
      actor("bar", null, part("strip", "2DHorizontalBoxComponent"), part("jump", "2DButtonComponent", "strip"))]);
    try {
      const { host } = (game.runtime as unknown as { overlay: { buttonHelpers: { host: SceneLayerButtonHelpersHost } } }).overlay.buttonHelpers;
      const sent = vi.spyOn(RenderCommandEmitter.prototype, "emitMeshAssignment");
      const actors = ["click", "value", "row", "toggle", "last", "tap", "knob", "dial", "bar", "bar"], buttons = ["outer", "area", "ok", "held", "inner", "cover", "go", "jump"];
      for (let step = 0; step < 800; step++) {
        const edit = rng.nextFloat();
        if (edit < 0.12) {
          const moved = pick(actors), parent = pick([null, null, "menu", "box", "card", "card", "card", "sheet", ...actors]);
          const under = (id: string | null): boolean => id !== null && (id === moved || under((game.actor(id).getVariable("parentId") as string | null | undefined)?.split(":").at(-1) ?? null));
          if (!under(parent)) { if (parent) game.actor(moved).setVariable("parentId", game.actor(parent).guid); else game.actor(moved).variables.delete("parentId"); }
          game.runtime.tick();
        } else if (edit < 0.45) game.write(pick([...buttons, "slider", "check", "range", "turn"]), "enabled", rng.nextFloat() < 0.6);
        else if (edit < 0.8) game.write(pick(buttons), "hitTest", pick(["block", "passThrough", "ignore"]));
        else game.write(pick(buttons), "normalMaterialGuid", pick([null, "gold"]));
        sent.mockClear();
        for (const live of game.world.getActors()) { const slot = host.slot(live); if (slot !== undefined) host.render.refreshOverlayButtons(live, slot); }
        expect(sent.mock.calls.map(([{ guid }]) => guid.split(":").at(-1)), `after step ${step}`).toEqual([]);
      }
    } finally { game.runtime.stop(); vi.restoreAllMocks(); }
  });

  it("is settled for what changed, as an Enabled or the tree changes, and not by a tick or another write", async () => {
    const rows = Array.from({ length: 20 }, (_, index) => createActor(`row${index}`, "Row", { classId: "SceneLayerActor", parentId: "box", components: [button(`button${index}`)] }));
    const game = await play([createActor("menu", "Menu", { classId: "Menu", components: [button("outer", { enabled: false })] }), createActor("held", "Held", { classId: "SceneLayerActor", parentId: "menu", components: [button("inner")] }),
      createActor("box", "Box", { classId: "SceneLayerActor", components: [{ id: "list", classId: "2DVerticalBoxComponent", properties: {} }] }), ...rows]);
    try {
      const resolve = vi.spyOn(sceneLayerTurnedOff(game.world) as unknown as { resolve(...args: unknown[]): void }, "resolve");
      for (let tick = 0; tick < 5; tick++) {
        game.component("button3").setVariable("hovered", tick % 2 === 0); game.component("outer").setVariable("hitTest", tick % 2 ? "block" : "ignore");
        game.runtime.tick();
      }
      expect(resolve).not.toHaveBeenCalled();
      game.run("On");
      // The button's actor and the one it holds.
      expect(resolve).toHaveBeenCalledTimes(2);
      resolve.mockClear();
      game.world.destroyActor(game.actor("row7").guid); game.runtime.tick();
      expect(resolve).toHaveBeenCalledTimes(1);
    } finally { game.runtime.stop(); }
  });
});
