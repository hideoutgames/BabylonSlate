import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  LAYER_COMPONENT_MAX_LIVE,
  type SerializedComponent,
  type SerializedScene,
  type SerializedSceneLayer,
} from "@haptic/core";
import type { ActorComponent } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";

const layerComponent = (id: string, properties: Record<string, unknown>): SerializedComponent =>
  ({ id, classId: "LayerComponent", properties: { drawSize: [300, 100], ...properties } });

function sceneWith(components: SerializedComponent[], extraActors = 0): SerializedScene {
  const scene = createDefaultScene();
  return {
    ...scene,
    actors: [
      createActor("sign", "Sign", { components }),
      ...Array.from({ length: extraActors }, (_, index) => createActor(`extra-${index}`, `Extra ${index}`, {
        components: [layerComponent(`layer-${index}`, { layerActorClassId: "Badge" })],
      })),
    ],
  };
}

function hud(): SerializedSceneLayer {
  return { ...createDefaultSceneLayer(), name: "Hud", actors: [createActor("panel", "Panel", { classId: "SceneLayerActor" })] };
}

type ScriptContextLike = {
  callComponentFunction(target: unknown, name: string, args: Record<string, unknown>): Record<string, unknown>;
  $setVariableOn(target: unknown, key: string, value: unknown): void;
  destroyActor(actor: unknown): void;
  addComponent(actor: unknown, classId: string): unknown;
};

async function play(scene: SerializedScene, layer = hud()) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, playScene: scene, sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([{ assetGuid: "badge-guid", classId: "Badge", parentClassId: "SceneLayerActor", source: "", anchors: [], entryPoints: [],
    components: [{ id: "label", classId: "2DTextComponent", properties: { text: "Hi" } }] }]);
  runtime.realizePlayWorld();
  runtime.start();
  runtime.tick();
  const world = runtime.getWorld();
  const sign = world.getActors().find((actor) => actor.guid === "sign")!;
  const component = (id: string) => sign.components.find((entry) => entry.sourceId === id || entry.guid === id) as ActorComponent;
  const ctx = (runtime as unknown as { scriptHost: { createContext(self: null, dt: number, tick: number): ScriptContextLike } }).scriptHost.createContext(null, 0, 0);
  const call = (target: ActorComponent, name: string) => ctx.callComponentFunction(target, name, {});
  const set = (target: ActorComponent, name: string, value: unknown) => ctx.$setVariableOn(target, name, value);
  return { runtime, world, sign, component, commands, call, set, ctx };
}

describe("Layer Component hosted layers", () => {
  it("hosts a Class as one root actor and a Scene Layer asset as its actors, each in its own hosted layer", async () => {
    const f = await play(sceneWith([
      layerComponent("byClass", { layerActorClassId: "Badge" }),
      layerComponent("byAsset", { layerAssetGuid: "hud", space: "screen" }),
    ]));
    try {
      const byClass = f.component("byClass");
      const byAsset = f.component("byAsset");
      const classLayer = f.call(byClass, "getLayerComponentSceneLayer").layer as { guid: string; ownerComponent: unknown; canvas: unknown };
      const assetLayer = f.call(byAsset, "getLayerComponentSceneLayer").layer as { guid: string; ownerComponent: unknown };
      expect(classLayer.ownerComponent).toBe(byClass);
      expect(assetLayer.ownerComponent).toBe(byAsset);
      expect(classLayer.canvas).toEqual({ sizeMode: "custom", customSizePx: { width: 300, height: 100 }, rootAnchor: "center", scaling: "truePixelSize" });
      const root = f.call(byClass, "getLayerActor").actor as { classId: string; sceneLayerId: string; components: unknown[] };
      expect(root.classId).toBe("Badge");
      expect(root.sceneLayerId).toBe(classLayer.guid);
      expect(root.components).toHaveLength(1);
      // An asset source has no single Layer Actor; its actors are the asset's.
      expect(f.call(byAsset, "getLayerActor").actor).toBeNull();
      expect(f.world.getActors().filter((actor) => actor.sceneLayerId === assetLayer.guid).map((actor) => actor.classId)).toEqual(["SceneLayerActor"]);
      const creates = f.commands.flatMap((command) => command.type === "sceneLayerCreate" ? [command] : []);
      expect(creates.map((command) => command.host?.space)).toEqual(["world", "screen"]);
      expect(creates[0]!.host).toMatchObject({ componentId: byClass.guid, ownerActorGuid: "sign", drawSize: [300, 100], visible: true });
    } finally { f.runtime.stop(); }
  });

  it("insets a Safe Area by the device's notch on the screen, never on a panel in the world", async () => {
    const layer = { ...hud(), actors: [createActor("safe", "Safe", { classId: "SceneLayerActor", components: [
      { id: "safe-box", classId: "2DSafeAreaComponent", properties: { width: 300, height: 100 } },
      { id: "content", classId: "2DMaterialComponent", parentId: "safe-box", properties: {} },
    ] })] };
    const f = await play(sceneWith([layerComponent("sign-panel", { layerAssetGuid: "hud", space: "world" }), layerComponent("tag", { layerAssetGuid: "hud", space: "screen" })]), layer);
    try {
      f.runtime.applySceneLayerResize(844, 390, 844, 390, { left: 84.4, right: 0, top: 0, bottom: 39 });
      const content = (id: string) => {
        const { guid } = f.call(f.component(id), "getLayerComponentSceneLayer").layer as { guid: string };
        const { width, height } = f.commands.flatMap((command) => command.type === "sceneLayerLayout" && command.layerId === guid ? command.entries : [])
          .filter((entry) => entry.componentId === "content").at(-1)!.rect;
        return [Math.round(width), Math.round(height)];
      };
      expect([content("sign-panel"), content("tag")]).toEqual([[300, 100], [270, 90]]);
      // Moved from the screen to the world, it is a panel there too.
      f.set(f.component("tag"), "space", "world");
      f.runtime.tick();
      expect(content("tag")).toEqual([300, 100]);
    } finally { f.runtime.stop(); }
  });

  it("keeps hosted layers out of Clear and Remove Scene Layer", async () => {
    const f = await play(sceneWith([layerComponent("byClass", { layerActorClassId: "Badge" })]));
    try {
      const component = f.component("byClass");
      const layer = f.call(component, "getLayerComponentSceneLayer").layer as { guid: string };
      f.runtime.clearSceneLayers();
      f.runtime.removeSceneLayer(layer.guid);
      expect(f.world.findSceneLayer(layer.guid)).toBe(layer);
    } finally { f.runtime.stop(); }
  });

  it("re-creates the layer when the source changes, updates it for other properties and removes it with its owner", async () => {
    const f = await play(sceneWith([layerComponent("byClass", { layerActorClassId: "Badge" })]));
    try {
      const component = f.component("byClass");
      const first = f.call(component, "getLayerComponentSceneLayer").layer as { guid: string; destroyed: boolean };
      f.commands.length = 0;
      f.set(component, "drawSize", { x: 640, y: 480 });
      expect(f.commands.filter((command) => command.type === "sceneLayerHost").map((command) => command.type === "sceneLayerHost" && command.host.drawSize))
        .toEqual([[640, 480]]);
      f.set(component, "layerAssetGuid", "hud");
      f.set(component, "layerActorClassId", "");
      const second = f.call(component, "getLayerComponentSceneLayer").layer as { guid: string; destroyed: boolean };
      expect(first.destroyed).toBe(true);
      expect(second.guid).not.toBe(first.guid);
      f.ctx.destroyActor(f.sign);
      f.runtime.tick();
      expect(second.destroyed).toBe(true);
      expect(f.commands.some((command) => command.type === "sceneLayerRemove" && command.layerId === second.guid)).toBe(true);
    } finally { f.runtime.stop(); }
  });

  it("projects the cursor onto a canvas whose Draw Size changed as onto one made at that size", async () => {
    const shown = async (drawSize: [number, number], changed?: { x: number; y: number }) => {
      const scene = sceneWith([layerComponent("panel", { layerAssetGuid: "hud", drawSize, pixelsPerUnit: 1 })]);
      scene.actors[0]!.transform.position = [0, 0, 500];
      const eye = createActor("eye", "Eye", { components: [{ id: "camera", classId: "CameraComponent", properties: { active: true } }] });
      const f = await play({ ...scene, actors: [...scene.actors, eye] });
      try {
        f.runtime.applySceneLayerResize(100, 100, 100, 100);
        f.runtime.pushInput([{ kind: "pointer", tick: 0, pointerId: 1, phase: "move", x: 60, y: 45, button: 0, pointerType: "mouse" }]);
        if (changed) f.set(f.component("panel"), "drawSize", changed);
        f.runtime.tick();
        const { hit, layerLocation, canvasPosition } = f.call(f.component("panel"), "projectCursorToLayerComponent") as
          { hit: boolean; layerLocation: { x: number; y: number }; canvasPosition: { x: number; y: number } };
        return { hit, layerLocation, canvasPosition };
      } finally { f.runtime.stop(); }
    };
    const made = await shown([600, 400]);
    expect(made.hit).toBe(true);
    // The Root is the canvas's centre.
    expect(made.layerLocation.x).toBeCloseTo(made.canvasPosition.x - 300);
    expect(made.layerLocation.y).toBeCloseTo(200 - made.canvasPosition.y);
    expect(await shown([300, 100], { x: 600, y: 400 })).toEqual(made);
  });

  it("shows at most the session cap and logs a warning for the next one", async () => {
    const f = await play(sceneWith([], LAYER_COMPONENT_MAX_LIVE + 1));
    try {
      expect(f.world.getSceneLayers().filter((layer) => layer.ownerComponent)).toHaveLength(LAYER_COMPONENT_MAX_LIVE);
      expect(f.commands.some((command) => command.type === "log" && command.severity === "warning" &&
        command.message.includes(`at most ${LAYER_COMPONENT_MAX_LIVE} Layer Components`))).toBe(true);
      const hosted = () => f.world.getSceneLayers().filter((layer) => layer.ownerComponent && !layer.destroyed);
      const extra = (index: number) => f.world.getActors().find((actor) => actor.guid === `extra-${index}`)!;
      const refused = extra(LAYER_COMPONENT_MAX_LIVE).components.find((component) => component.classId === "LayerComponent")!;
      expect(hosted().some((layer) => layer.ownerComponent === refused)).toBe(false);
      // A destroyed owner frees its place: the refused component shows.
      f.ctx.destroyActor(extra(0));
      f.runtime.tick();
      // From the next tick, once the leaving owner's slot is gone.
      f.runtime.tick();
      expect(hosted()).toHaveLength(LAYER_COMPONENT_MAX_LIVE);
      expect(hosted().some((layer) => layer.ownerComponent === refused)).toBe(true);
      // One added at runtime counts against the same cap, and shows once a place frees.
      const added = f.ctx.addComponent(f.sign, "LayerComponent") as ActorComponent;
      f.set(added, "layerActorClassId", "Badge");
      expect(hosted()).toHaveLength(LAYER_COMPONENT_MAX_LIVE);
      expect(f.call(added, "getLayerComponentSceneLayer").layer ?? null).toBeNull();
      f.ctx.destroyActor(extra(1));
      f.runtime.tick();
      f.runtime.tick();
      expect(hosted().some((layer) => layer.ownerComponent === added)).toBe(true);
    } finally { f.runtime.stop(); }
  });
});
