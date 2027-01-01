import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createSeededRng, overlayPaintOrder, type SerializedComponent } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript, ScriptContext } from "./script-host";
import type { SceneLayerButtonHelpers } from "./scene-layer-button-helpers";
import type { SceneLayerOverlay } from "./scene-layer-overlay";
import type { SceneLayerStructureChanges } from "./scene-layer-structure-changes";

const HIERARCHY = new Set<CommandMessage["type"]>(["assignMesh", "setOverlayPaintOrder", "setOverlayInheritedOpacity"]);
const CLASSES: Record<string, SerializedComponent[]> = {
  Label: [{ id: "text", classId: "2DTextComponent", properties: { text: "Go", opacity: 0.5 } }],
  // Makes its parent's visual clickable while it holds nothing.
  Click: [{ id: "button", classId: "2DButtonComponent", properties: {} }],
  Card: [{ id: "back", classId: "2DPanelComponent", properties: { opacity: 0.5 } }, { id: "icon", classId: "2DTextureComponent", parentId: "back", properties: {} }],
  Column: [{ id: "box", classId: "2DVerticalBoxComponent", properties: { opacity: 0.8 } }],
  Empty: [],
};

describe("Scene Layer hierarchy, read where it changed", () => {
  it.each([1, 2, 3, 4])("leaves nothing that reading every layer again would send (seed %i)", { timeout: 20_000 }, async (seed) => {
    // The breaks: a paint order, an inherited Opacity or a click area that a spawn, a destroy, a re-parent or a component
    // coming or going changed on an actor it did not name, or that a script's layout during an On Destroyed already read.
    const rng = createSeededRng(seed), pick = <T,>(values: readonly T[]): T => values[Math.floor(rng.nextFloat() * values.length)]!;
    const layer = createDefaultSceneLayer();
    layer.actors = ["Card", "Column", "Label", "Click", "Card", "Empty"].map((classId, index) =>
      createActor(`${index}`, `${classId} ${index}`, { classId, parentId: index % 2 ? `${index - 1}` : null, components: CLASSES[classId]!.map((entry) => ({ ...entry })) }));
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command) });
    let edit: ((ctx: ScriptContext) => void) | undefined;
    (globalThis as { __edit?: (ctx: ScriptContext) => void }).__edit = (ctx) => edit?.(ctx);
    try {
      await runtime.loadScripts(Object.entries(CLASSES).map(([classId, components]) => ({ assetGuid: `${classId}.class`, classId, parentClassId: "SceneLayerActor", anchors: [],
        source: "export function edit(ctx) { globalThis.__edit(ctx); }\nexport function ended() { globalThis.__ended?.(); }",
        entryPoints: [{ name: "edit", event: "edit", isAsync: false }, { name: "ended", event: "onDestroyed", isAsync: false }], components }) as unknown as CompiledScript));
      runtime.realizePlayWorld();
      const layers = [runtime.createSceneLayer("hud")!, runtime.createSceneLayer("hud")!];
      runtime.start();
      runtime.tick();
      const world = runtime.getWorld();
      const actors = () => world.getActors().filter((actor) => actor.sceneLayerId !== null && !actor.destroyed);
      const parentOf = (actor: Actor) => world.findActor(String(actor.getVariable("parentId") ?? ""));
      const run = (actor: Actor, change: (ctx: ScriptContext) => void) => { edit = change; runtime.invokeScriptEvent(actor.classId, "edit", actor); };
      const edits: Array<(actor: Actor) => void> = [
        (actor) => run(actor, (ctx) => { ctx.spawnActor(pick(Object.keys(CLASSES)), { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }); }),
        (actor) => run(actor, (ctx) => { ctx.spawnActor(pick(Object.keys(CLASSES)), { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }); }),
        (actor) => world.destroyActorInstance(actor),
        (actor) => {
          // Now and then one of the other layer, which passes nothing on.
          const across = rng.nextFloat() < 0.2, parent = pick([null, ...actors().filter((other) => across || other.sceneLayerId === actor.sceneLayerId)]);
          for (let at: Actor | undefined = parent ?? undefined; at; at = parentOf(at)) if (at === actor) return;
          if (parent) actor.setVariable("parentId", parent.guid); else actor.variables.delete("parentId");
        },
        (actor) => run(actor, (ctx) => { ctx.addComponent(actor, pick(["2DTextComponent", "2DButtonComponent", "2DPanelComponent"])); }),
        (actor) => run(actor, (ctx) => { if (actor.components.length) ctx.removeComponent(pick(actor.components)); }),
      ];
      const inside = runtime as unknown as { overlay: SceneLayerOverlay };
      const overlay = inside.overlay as unknown as { structure: SceneLayerStructureChanges; buttonHelpers: SceneLayerButtonHelpers; applyLayouts(): void };
      (globalThis as { __ended?: () => void }).__ended = () => { if (rng.nextFloat() < 0.5) overlay.applyLayouts(); };
      const ranks = new Map<number, Extract<CommandMessage, { type: "setOverlayPaintOrder" }>>();
      let read = 0, sent = 0;
      for (let step = 0; step < 150; step++) {
        for (const command of commands.splice(read)) if (command.type === "setOverlayPaintOrder") { ranks.set(command.slotId, command); if (step > 0) sent++; }
        read = 0;
        overlay.structure.reset();
        overlay.buttonHelpers.note();
        overlay.applyLayouts();
        expect(commands.filter((command) => HIERARCHY.has(command.type)), `after step ${step}`).toEqual([]);
        for (const { guid } of layers) {
          const live = actors().filter((actor) => actor.sceneLayerId === guid);
          const order = overlayPaintOrder(live.map((actor) => ({ id: actor.guid, parentId: parentOf(actor)?.guid ?? null,
            components: actor.components.filter((component) => !component.destroyed).map((component) => ({ id: component.guid, parentId: component.parentId })) })));
          const slotOf = (id: string) => (runtime as unknown as { guidSlot(guid: string): number }).guidSlot(id);
          expect([...order.keys()].sort((a, b) => ranks.get(slotOf(a))!.rank - ranks.get(slotOf(b))!.rank), `order after step ${step}`).toEqual([...order.keys()]);
          for (const [id, { components }] of order) expect(ranks.get(slotOf(id))!.components).toEqual(components);
        }
        const pool = actors();
        if (pool.length > 0) pick(edits)(pick(pool));
        runtime.tick();
      }
      // Far fewer than one for every actor after the one that changed.
      expect(sent).toBeLessThan(400);
    } finally {
      delete (globalThis as { __edit?: unknown }).__edit;
      delete (globalThis as { __ended?: unknown }).__ended;
      runtime.stop();
    }
  });

  it("makes a card clickable by a button that has just lost what it held, and not while it holds something", () => {
    const layer = createDefaultSceneLayer();
    const held = (id: string, classId: string, parentId: string | null) => createActor(id, id, { classId: "SceneLayerActor", parentId, components: CLASSES[classId]!.map((entry) => ({ ...entry })) });
    layer.actors = [held("card", "Card", null), held("click", "Click", "card"), held("label", "Label", "click"), held("aside", "Card", null)];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const { guid } = runtime.createSceneLayer("hud")!;
      runtime.start();
      runtime.tick();
      /** Whether what was last sent for the card says a 2D Button takes its clicks. */
      const clickable = () => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.actorGuid === `${guid}:card`).at(-1)!.hasButton === true;
      const label = runtime.getWorld().findActor(`${guid}:label`)!;
      expect(clickable()).toBe(false);
      label.setVariable("parentId", `${guid}:aside`);
      runtime.tick();
      expect(clickable()).toBe(true);
      label.setVariable("parentId", `${guid}:click`);
      runtime.tick();
      expect(clickable()).toBe(false);
      runtime.getWorld().destroyActorInstance(label);
      runtime.tick();
      expect(clickable()).toBe(true);
    } finally { runtime.stop(); }
  });

  it("takes the tap on a control that is off to the card that a button beside it makes clickable, and not while that button holds something", () => {
    const layer = createDefaultSceneLayer();
    const held = (id: string, classId: string, parentId: string | null) => createActor(id, id, { classId: "SceneLayerActor", parentId, components: CLASSES[classId]!.map((entry) => ({ ...entry })) });
    layer.actors = [held("card", "Card", null), held("click", "Click", "card"), { ...held("volume", "Empty", "card"), components: [{ id: "slider", classId: "2DSliderComponent", properties: { enabled: false } }] }, held("label", "Label", null)];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const { guid } = runtime.createSceneLayer("hud")!;
      runtime.start();
      runtime.tick();
      const taken = () => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.actorGuid === `${guid}:volume`).at(-1)!.hasButton === true;
      const label = runtime.getWorld().findActor(`${guid}:label`)!;
      expect(taken()).toBe(true);
      label.setVariable("parentId", `${guid}:click`);
      runtime.tick();
      expect(taken()).toBe(false);
      label.variables.delete("parentId");
      runtime.tick();
      expect(taken()).toBe(true);
    } finally { runtime.stop(); }
  });

  it("lets a button that stops taking hits by its Visibility go at once, also a disabled one", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("click", "Click", { classId: "SceneLayerActor", components: [{ id: "button", classId: "2DButtonComponent", properties: { enabled: false } }] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const { guid } = runtime.createSceneLayer("hud")!;
      runtime.start();
      runtime.tick();
      const hitTest = () => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.actorGuid === `${guid}:click`).at(-1)!.hitTest;
      const before = hitTest();
      expect(before).not.toBe("ignore");
      const { components: [button] } = runtime.getWorld().findActor(`${guid}:click`)!;
      button!.setVariable("visibility", "selfHitTestInvisible");
      runtime.tick();
      expect(hitTest()).toBe("ignore");
      button!.setVariable("visibility", "visible");
      runtime.tick();
      expect(hitTest()).toBe(before);
    } finally { runtime.stop(); }
  });
});
