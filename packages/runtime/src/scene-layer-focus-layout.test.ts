import { expect, it } from "vitest";
import { ClassRegistry, World } from "@haptic/object-model";
import { identityTransform, overlayLayoutKey } from "@haptic/core";
import { SceneLayerLayout } from "./scene-layer-layout";
import { SceneLayerFocusNavigation } from "./scene-layer-focus";
import { focusLayoutEntry, revealFocusedElement } from "./scene-layer-focus-layout";

it("keeps an offscreen focus target reachable and reveals nested scroll viewports from inside out", () => {
  const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
  const layer = world.createSceneLayer({ assetGuid: "menu", zOrder: 0 });
  const actor = world.createActor({ guid: "menu", classId: "SceneLayerActor", sceneLayerId: layer.guid });
  const attach = (id: string, classId: string, parentId: string | null, properties: Record<string, unknown>, transform?: ReturnType<typeof identityTransform>) => {
    const component = world.createComponent({ guid: id, classId, parentId, variables: properties, transform });
    actor.attachComponent(component); return component;
  };
  const outer = attach("outer", "2DScrollBoxComponent", null, { width: 400, height: 400 });
  const inner = attach("inner", "2DScrollBoxComponent", "outer", { width: 400, height: 800 });
  attach("list", "2DVerticalBoxComponent", "inner", { width: 400, heightMode: "content" });
  // A placed Button is its content: its Min Height makes each 200 high in the list, which fills its width.
  const buttons = Array.from({ length: 6 }, (_, index) => attach(`item-${index}`, "2DButtonComponent", "list", { layoutSize: { minHeight: 200 } }));
  world.spawnActorNow(actor);
  const layout = new SceneLayerLayout();
  layout.update(layer.guid, world.getActors());
  const target = buttons[5]!;
  const before = focusLayoutEntry(layout, world, actor, target)!;
  expect(before.rect.y + before.rect.height / 2).toBeLessThan(-200);
  const scrollOrder: string[] = [];
  const navigation = new SceneLayerFocusNavigation(world, undefined, {
    canRun: () => true, event: () => {},
    bounds: (owner, component) => focusLayoutEntry(layout, world, owner, component)?.rect,
    onFocusChange: (owner, component) => revealFocusedElement(layout, world, owner, component, (layerId, actorId, componentId, x, y) => {
      scrollOrder.push(componentId);
      const scroll = actor.components.find((entry) => entry.guid === componentId)!;
      const state = layout.entries(layerId).get(overlayLayoutKey(actorId, componentId))!.scroll!;
      scroll.setVariable("scrollX", Math.max(0, Math.min(state.maxX, state.x + x)));
      scroll.setVariable("scrollY", Math.max(0, Math.min(state.maxY, state.y + y)));
      layout.update(layerId, world.getActors());
    }),
  });
  expect(navigation.setFocus(target)).toBe(true);
  expect(scrollOrder).toEqual(["inner", "outer"]);
  expect(inner.getVariable("scrollY")).toBe(400);
  expect(outer.getVariable("scrollY")).toBe(400);
  const after = focusLayoutEntry(layout, world, actor, target)!;
  expect(after.rect.y - after.rect.height / 2).toBeGreaterThanOrEqual(-200);
  expect(after.rect.y + after.rect.height / 2).toBeLessThanOrEqual(200);
});

it("gives a button placed alone in a box its own bounds, and one that only makes a panel clickable the panel's", () => {
  const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
  const layer = world.createSceneLayer({ assetGuid: "menu", zOrder: 0 });
  const spawn = (id: string, classId: string, parentId: string | null, properties: Record<string, unknown> = {}) => {
    const actor = world.createActor({ guid: id, classId: "SceneLayerActor", sceneLayerId: layer.guid, variables: { ...(parentId ? { parentId } : {}), layoutSize: { minHeight: 40 } } });
    actor.attachComponent(world.createComponent({ guid: `${id}-part`, classId, variables: properties }));
    return world.spawnActorNow(actor);
  };
  spawn("menu", "2DVerticalBoxComponent", null, { width: 300, height: 300 });
  const buttons = ["play", "quit"].map((id) => spawn(id, "2DButtonComponent", "menu"));
  spawn("card", "2DPanelComponent", null, { width: 200, height: 100 });
  const hit = spawn("card-hit", "2DButtonComponent", "card");
  const layout = new SceneLayerLayout();
  layout.update(layer.guid, world.getActors());
  const bounds = (actor: (typeof buttons)[number]) => focusLayoutEntry(layout, world, actor, actor.components[0]!)!.rect;
  expect(bounds(buttons[0]!)).not.toEqual(bounds(buttons[1]!));
  expect(bounds(hit)).toEqual(layout.entries(layer.guid).get(overlayLayoutKey("card", "card-part"))!.rect);
});
