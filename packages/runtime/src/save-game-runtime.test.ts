import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, type DataAssetCatalogEntry, type SaveGameDefinition, type SaveGameStorage, type SerializedComponent } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import type { RuntimeDriverOptions } from "./driver-types";
import type { CompiledScript } from "./script-host";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import type { LogicGraph } from "@haptic/scripting";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";
import type { Actor } from "@haptic/object-model";
import { variablesAtRelease } from "./testing/released-variables";

class MemoryStorage implements SaveGameStorage {
  readonly files = new Map<string, string>();
  async read(key: string) { return this.files.get(key) ?? null; }
  async write(key: string, text: string) { this.files.set(key, text); }
  async remove(key: string) { this.files.delete(key); }
  async list(prefix: string) { return [...this.files.keys()].filter((key) => key.startsWith(prefix)); }
  async withLock<T>(_key: string, operation: () => Promise<T>) { return operation(); }
}
const definition: SaveGameDefinition = {
  id: "progress", schemaVersion: 1, fields: [{ id: "coins", name: "coins", type: "int", defaultValue: 0 }],
};
// Actor selections name the Class variables by member id; the plain ActorComponent's property by its name.
const selected: SerializedComponent = {
  id: "save", classId: "SaveGameComponent",
  properties: { saveTransform: true, persistDestruction: true, actorVariables: ["m-health", "m-target", "m-target-component"], componentVariables: { inventory: ["charge"] } },
};
const components: SerializedComponent[] = [selected, { id: "inventory", classId: "ActorComponent", properties: { charge: 3 } }];
const heroScript: CompiledScript = {
  assetGuid: "hero-asset", classId: "Hero", parentClassId: "Actor", anchors: [], components,
  variables: [{ id: "m-health", name: "health", type: "float", defaultValue: 100 }, { id: "m-target", name: "target", type: "Actor" },
    { id: "m-target-component", name: "targetComponent", type: "ActorComponent" }, { id: "m-temporary", name: "temporary", type: "string" }],
  entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
  source: "export function begin(ctx) { ctx.self.setVariable('begins', 1); }",
};
/** The Game Instance's On Game Loaded, which runs `body` once a load has restored the world. */
function onGameLoaded(body: string): CompiledScript {
  return { assetGuid: "game-instance-asset", classId: "GameInstance", parentClassId: "GameInstance", anchors: [],
    entryPoints: [{ name: "loaded", event: "onGameLoaded", isAsync: false }], source: `export function loaded(ctx) { ${body} }` };
}
/** Records on each Hero what it held when On Game Loaded ran. */
const recordLoadedHeroes = onGameLoaded(`for (const hero of ctx.getAllActorsOfClass('Hero')) {
  hero.setVariable('loadedHealth', hero.getVariable('$health'));
  hero.setVariable('loadedCoins', ctx.getSaveData().coins);
  hero.setVariable('loadedTarget', hero.getVariable('$target'));
}`);
/** A Scene holding the Hero and the Door `boot` places, for a session with a Scene library. */
function levelScene() {
  const scene = createDefaultScene();
  scene.actors = [createActor("hero", "Hero", { classId: "Hero", components: structuredClone(components) }),
    createActor("door", "Door", { components: [{ id: "door-save", classId: "SaveGameComponent", properties: {} }] })];
  return scene;
}
async function boot(storage: MemoryStorage, options: { sceneId?: string; onCommand?: (command: CommandMessage) => void; scripts?: CompiledScript[]; actorScript?: CompiledScript; gameInstance?: CompiledScript; definition?: SaveGameDefinition; referenceTarget?: boolean; fieldsOnly?: boolean; classAssetGuids?: Record<string, string>; assetCatalog?: RuntimeDriverOptions["assetCatalog"] } = {}) {
  const scene = createDefaultScene();
  const actorScript = options.actorScript ?? heroScript;
  scene.actors = [createActor("hero", "Hero", { classId: actorScript.classId, components: structuredClone(components) }),
    createActor("door", "Door", { components: [{ id: "door-save", classId: "SaveGameComponent", properties: {} }] })];
  if (options.referenceTarget) scene.actors.push(createActor("reference-only", "Reference Target"));
  if (options.fieldsOnly) scene.actors = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
    playScene: scene, playSceneGuid: options.sceneId ?? "level", onCommand: options.onCommand, classAssetGuids: options.classAssetGuids, assetCatalog: options.assetCatalog });
  const service = runtime.configureSaveGame({ projectId: "project", definition: options.definition ?? definition, storage });
  await runtime.loadScripts([actorScript, options.gameInstance ?? recordLoadedHeroes, ...(options.scripts ?? [])]);
  await runtime.realizePlayWorld();
  runtime.start();
  return { runtime, service };
}
function hero(runtime: RuntimeDriver) { return runtime.getWorld().findActor("hero")!; }

describe("runtime Save Game", () => {
  // What a script does after an await, such as one on Save Game, happens between two frames.
  it("saves and loads what a script destroyed in the same frame as destroyed", async () => {
    const { runtime, service } = await boot(new MemoryStorage());
    runtime.tick();
    const doors = () => runtime.getWorld().getActors().filter((actor) => actor.guid === "door").length;
    expect((await service.saveGame({ slot: "whole" })).ok).toBe(true);
    runtime.getWorld().destroyActor("door");
    expect((await service.saveGame({ slot: "without" })).ok).toBe(true);
    expect((await service.loadGame({ slot: "whole" })).ok).toBe(true);
    runtime.tick();
    expect(doors()).toBe(1);
    // Destroyed, then loaded at once: the load brings it back.
    runtime.getWorld().destroyActor("door");
    expect((await service.loadGame({ slot: "whole" })).ok).toBe(true);
    runtime.tick();
    expect(doors()).toBe(1);
    expect((await service.loadGame({ slot: "without" })).ok).toBe(true);
    runtime.tick();
    expect(doors()).toBe(0);
    runtime.stop();
  });

  it("re-hosts a Layer Component whose selected variables a load changed", async () => {
    const storage = new MemoryStorage();
    const badge: CompiledScript = { assetGuid: "badge-asset", classId: "Badge", parentClassId: "SceneLayerActor", anchors: [], entryPoints: [], source: "",
      components: [{ id: "label", classId: "2DTextComponent", properties: { text: "Hi" } }] };
    const start = async (onCommand?: (command: CommandMessage) => void) => {
      const scene = createDefaultScene();
      scene.actors = [createActor("sign", "Sign", { components: [
        { id: "sign-save", classId: "SaveGameComponent", properties: { componentVariables: { "sign-layer": ["space", "drawSize"] } } },
        { id: "sign-layer", classId: "LayerComponent", properties: { layerActorClassId: "Badge", drawSize: [300, 100] } },
      ] })];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene, playSceneGuid: "level", onCommand });
      const service = runtime.configureSaveGame({ projectId: "project", definition, storage });
      await runtime.loadScripts([badge]);
      await runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      return { runtime, service, layer: () => runtime.getWorld().findActor("sign")!.components.find((component) => component.classId === "LayerComponent")! };
    };
    const first = await start();
    try {
      first.layer().setVariable("space", "screen");
      first.layer().setVariable("drawSize", { x: 640, y: 200 });
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const commands: CommandMessage[] = [];
    const next = await start((command) => commands.push(command));
    try {
      commands.length = 0;
      expect((await next.service.loadGame()).ok).toBe(true);
      const hosts = commands.flatMap((command) => command.type === "sceneLayerHost" ? [command.host] : []);
      expect(hosts.at(-1)).toMatchObject({ space: "screen", drawSize: [640, 200] });
    } finally { next.runtime.stop(); }
  });

  it("runs virtualized overlay actor and component creation after restore and before On Game Loaded", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "list", classId: "2DVirtualizedListComponent", properties: { width: 4, height: 1, itemClassId: "Row", itemCount: 0, overscan: 0 } },
    ] })];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer } });
    const service = runtime.configureSaveGame({ projectId: "project", definition, storage: new MemoryStorage() });
    const entryPoints = ["onBeginPlay", "onDestroyed"].map((name) => ({ name, event: name, isAsync: false }));
    const source = `export function onBeginPlay(ctx) { ctx.self.setVariable('beganCoins', ctx.getSaveData().coins); }
      export function onDestroyed(ctx) { ctx.self.setVariable('ended', true); }`;
    try {
      await runtime.loadScripts([
        { assetGuid: "row", classId: "Row", parentClassId: "SceneLayerActor", anchors: [], entryPoints, source,
          components: [{ id: "row-state", classId: "RowState", properties: {} }] },
        { assetGuid: "row-state", classId: "RowState", parentClassId: "ActorComponent", anchors: [], entryPoints, source },
        // What each row and its component had begun with when On Game Loaded ran.
        onGameLoaded(`for (const row of ctx.getAllActorsOfClass('Row')) {
          for (const owner of [row, ...row.components.filter((component) => component.classId === 'RowState')]) {
            owner.setVariable('beganWhenLoaded', owner.getVariable('beganCoins'));
          }
        }`),
      ]);
      await runtime.realizePlayWorld();
      const menu = runtime.createSceneLayer("menu")!;
      runtime.start();
      service.getSaveData().coins = 7;
      expect((await service.saveGame()).ok).toBe(true);
      const list = runtime.getWorld().findActor(`${menu.guid}:menu`)!.components.find((component) => component.guid === "list")!;
      list.setVariable("itemCount", 1);
      service.getSaveData().coins = 99;
      expect((await service.loadGame()).ok).toBe(true);
      const row = runtime.getWorld().getActors().find((actor) => actor.classId === "Row")!;
      expect(row).toBeDefined();
      const component = row.components.find((item) => item.classId === "RowState")!;
      expect(row.getVariable("beganCoins")).toBe(7);
      expect(component.getVariable("beganCoins")).toBe(7);
      expect(row.getVariable("beganWhenLoaded")).toBe(7);
      expect(component.getVariable("beganWhenLoaded")).toBe(7);
      const [releasedRow, releasedComponent] = [variablesAtRelease(row), variablesAtRelease(component)];
      list.setVariable("itemCount", 0);
      expect((await service.loadGame()).ok).toBe(true);
      runtime.tick();
      expect(row.destroyed).toBe(true);
      expect(releasedRow.get("ended")).toBe(true);
      expect(releasedComponent.get("ended")).toBe(true);
    } finally { runtime.stop(); }
  });

  it("restores selected state, references and persisted destruction before On Game Loaded", async () => {
    const storage = new MemoryStorage();
    const first = await boot(storage);
    try {
      hero(first.runtime).setVariable("$health", 42);
      hero(first.runtime).setVariable("$temporary", "not selected");
      hero(first.runtime).transform.position.x = 12;
      hero(first.runtime).components.find((component) => component.guid === "inventory")!.setVariable("charge", 9);
      first.service.getSaveData().coins = 7;
      first.runtime.getWorld().destroyActor("door");
      first.runtime.getWorld().flushPending();
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const next = await boot(storage);
    try {
      hero(next.runtime).setVariable("$temporary", "keep current session value");
      const loaded = await next.service.loadGame();
      expect(loaded.ok).toBe(true);
      expect(hero(next.runtime).transform.position.x).toBe(12);
      expect(hero(next.runtime).getVariable("$health")).toBe(42);
      expect(hero(next.runtime).getVariable("$temporary")).toBe("keep current session value");
      expect(hero(next.runtime).components.find((component) => component.guid === "inventory")!.getVariable("charge")).toBe(9);
      expect(next.runtime.getWorld().findActor("door")).toBeUndefined();
      expect(hero(next.runtime).getVariable("loadedCoins")).toBe(7);
      expect(hero(next.runtime).getVariable("loadedHealth")).toBe(42);
      expect((await next.service.newGame()).ok).toBe(true);
      expect(hero(next.runtime).getVariable("$health")).toBe(100);
      expect(hero(next.runtime).transform.position.x).toBe(0);
      expect(next.runtime.getWorld().findActor("door")).toBeDefined();
      expect(next.service.getSaveData().coins).toBe(0);
    } finally { next.runtime.stop(); }
  });

  it("draws a loaded component's saved Sprite and Mesh, a texture-backed Sprite included, not the ones it was placed with", async () => {
    const placed: SerializedComponent[] = [
      { id: "save", classId: "SaveGameComponent", properties: { componentVariables: { sprite: ["assetGuid"], mesh: ["assetGuid"] } } },
      { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "idle" } },
      { id: "mesh", classId: "MeshComponent", properties: { meshKind: "box", assetGuid: "rock" } },
    ];
    const start = async (storage: MemoryStorage, commands: CommandMessage[] = []) => {
      const scene = createDefaultScene();
      scene.actors = [createActor("hero", "Hero", { components: structuredClone(placed) })];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene, playSceneGuid: "level",
        onCommand: (command) => commands.push(command) });
      const service = runtime.configureSaveGame({ projectId: "project", definition, storage });
      await runtime.realizePlayWorld();
      runtime.start();
      return { runtime, service };
    };
    const component = (runtime: RuntimeDriver, id: string) => hero(runtime).components.find((entry) => entry.guid === id)!;
    const storage = new MemoryStorage();
    const first = await start(storage);
    try {
      component(first.runtime, "sprite").setVariable("assetGuid", "texture-sprite:hero-art");
      component(first.runtime, "mesh").setVariable("assetGuid", "crate");
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const commands: CommandMessage[] = [];
    const next = await start(storage, commands);
    try {
      expect((await next.service.loadGame()).ok).toBe(true);
      next.runtime.tick();
      // The stub drawing and physics read first follows the loaded value.
      expect(component(next.runtime, "sprite").assetGuid).toBe("texture-sprite:hero-art");
      expect(component(next.runtime, "mesh").assetGuid).toBe("crate");
      const assigned = (kind: string) => commands.flatMap((command) =>
        command.type === "assignMesh" && command.meshKind === kind ? [command.meshAssetGuid] : []).at(-1);
      expect(assigned("sprite")).toBe("texture-sprite:hero-art");
    } finally { next.runtime.stop(); }
  });

  it("captures the Save Game component's current selection", async () => {
    const { runtime, service } = await boot(new MemoryStorage());
    try {
      const save = hero(runtime).components.find((component) => component.classId === "SaveGameComponent")!;
      save.setVariable("actorVariables", ["m-health", "m-temporary"]);
      hero(runtime).setVariable("$temporary", "saved");
      expect((await service.saveGame()).ok).toBe(true);
      hero(runtime).setVariable("$temporary", "changed");
      expect((await service.loadGame()).ok).toBe(true);
      expect(hero(runtime).getVariable("$temporary")).toBe("saved");
    } finally { runtime.stop(); }
  });

  it("recreates registered spawned actors with stable references despite different runtime spawn order", async () => {
    const storage = new MemoryStorage();
    const first = await boot(storage);
    try {
      const companion = first.runtime.spawnScriptedActor({ classId: "Hero" })!;
      first.runtime.registerSaveActor(companion, "companion");
      companion.setVariable("$health", 18);
      hero(first.runtime).setVariable("$target", companion);
      hero(first.runtime).setVariable("$targetComponent", companion.components.find((component) => component.sourceId === "inventory"));
      hero(first.runtime).setVariable("parentId", companion.guid);
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const next = await boot(storage);
    try {
      const extra = next.runtime.spawnScriptedActor({ classId: "Hero" })!;
      expect((await next.service.loadGame()).ok).toBe(true);
      const restored = next.runtime.getWorld().findActor("companion")!;
      expect(restored).toBeDefined();
      expect(restored.getVariable("$health")).toBe(18);
      expect(hero(next.runtime).getVariable("$target")).toBe(restored);
      expect(hero(next.runtime).getVariable("loadedTarget")).toBe(restored);
      expect(hero(next.runtime).getVariable("parentId")).toBe("companion");
      expect(hero(next.runtime).getVariable("$targetComponent")).toBe(restored.components.find((component) => component.sourceId === "inventory"));
      expect(restored.getVariable("begins")).toBeUndefined();
      expect(restored.getVariable("loadedHealth")).toBe(18);
      expect(extra.destroyed).toBe(true);
    } finally { next.runtime.stop(); }
  });

  it("recreates a spawned actor that nobody registered, and replaces the one the next session spawned itself", async () => {
    const storage = new MemoryStorage();
    const first = await boot(storage);
    try {
      first.runtime.spawnScriptedActor({ classId: "Hero" })!.setVariable("$health", 18);
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const next = await boot(storage);
    try {
      const own = next.runtime.spawnScriptedActor({ classId: "Hero" })!;
      expect((await next.service.loadGame()).ok).toBe(true);
      expect(own.destroyed).toBe(true);
      const heroes = next.runtime.getWorld().getActors().filter((actor) => actor.classId === "Hero" && actor.guid !== "hero");
      expect(heroes.map((actor) => actor.getVariable("$health"))).toEqual([18]);
    } finally { next.runtime.stop(); }
  });

  it("registers the actor Spawn Actor returned in the same Event Tick, so the next session finds it by its Persistent ID", async () => {
    const storage = new MemoryStorage(), registry = createDefaultNodeRegistry();
    const loot: CompiledScript = { assetGuid: "loot-asset", classId: "Loot", parentClassId: "Actor", anchors: [], entryPoints: [], source: "",
      components: [{ id: "loot-save", classId: "SaveGameComponent", properties: {} }] };
    const spawner = compileClassScript({ registry, classId: "Spawner", graph: { id: "event-graph", kind: "event",
      nodes: [graphNode(registry, "tick", "flow.event.tick"), graphNode(registry, "once", "flow.doOnce"),
        graphNode(registry, "spawn", "actor.spawn", { "default:classId": "Loot" }),
        graphNode(registry, "register", "saveGame.registerActor", { "default:persistentId": "loot-1" })],
      edges: [wire("tick", "execOut", "once", "execIn"), wire("once", "then", "spawn", "execIn"), wire("spawn", "execOut", "register", "execIn"),
        wire("spawn", "out", "register", "actor")] } });
    const commands: CommandMessage[] = [];
    const first = await boot(storage, { scripts: [loot, spawner], onCommand: (command) => commands.push(command) });
    try {
      first.runtime.spawnScriptedActor({ classId: "Spawner" });
      first.runtime.tick();
      expect(commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : [])).toEqual([]);
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const next = await boot(storage, { scripts: [loot, spawner] });
    try {
      expect(await next.service.loadGame()).toMatchObject({ ok: true });
      expect(next.runtime.getWorld().findActor("loot-1")?.classId).toBe("Loot");
    } finally { next.runtime.stop(); }
  });

  it("refuses a spawned actor identity that a live actor already uses as its id", async () => {
    const { runtime } = await boot(new MemoryStorage(), { referenceTarget: true });
    try {
      const companion = runtime.spawnScriptedActor({ classId: "Hero" })!;
      // Loading would recreate the companion with this id as its guid, beside the live actor.
      expect(() => runtime.registerSaveActor(companion, "reference-only")).toThrow(
        expect.objectContaining({ code: "incompatible", message: expect.stringContaining("reference-only") }));
      runtime.registerSaveActor(companion, "companion");
    } finally { runtime.stop(); }
  });

  it("lets a replacement take the Persistent ID of an actor that a script destroys in the same run", async () => {
    const storage = new MemoryStorage();
    const heroes = (runtime: Awaited<ReturnType<typeof boot>>["runtime"]) =>
      runtime.getWorld().getActors().filter((actor) => actor.classId === "Hero" && actor.guid !== "hero").map((actor) => [actor.guid === "boss", actor.getVariable("$health")]);
    /** Destroys the boss there is, spawns another and registers it, as one event does before the World lets go of the first. */
    const replace = (runtime: Awaited<ReturnType<typeof boot>>["runtime"], old: ReturnType<typeof hero>, health: number) => {
      runtime.getWorld().destroyActorInstance(old);
      const next = runtime.spawnScriptedActor({ classId: "Hero" })!;
      next.setVariable("$health", health);
      runtime.registerSaveActor(next, "boss");
      return next;
    };
    const first = await boot(storage);
    try {
      const boss = first.runtime.spawnScriptedActor({ classId: "Hero" })!;
      first.runtime.registerSaveActor(boss, "boss");
      const second = replace(first.runtime, boss, 7);
      first.runtime.tick();
      expect(heroes(first.runtime)).toEqual([[false, 7]]);
      // Saved once under the ID, and replaced again.
      expect((await first.service.saveGame()).ok).toBe(true);
      replace(first.runtime, second, 8);
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const next = await boot(storage);
    try {
      expect(await next.service.loadGame()).toMatchObject({ ok: true });
      expect(heroes(next.runtime)).toEqual([[true, 8]]);
      // The loaded one has the ID as its own id in the World.
      replace(next.runtime, next.runtime.getWorld().findActor("boss") as ReturnType<typeof hero>, 9);
      next.runtime.tick();
      expect((await next.service.saveGame()).ok).toBe(true);
      expect(await next.service.loadGame()).toMatchObject({ ok: true });
      next.runtime.tick();
      // Loading keeps the actor that has the identity.
      expect(heroes(next.runtime)).toEqual([[false, 9]]);
      // One that lives on keeps its ID.
      const other = next.runtime.spawnScriptedActor({ classId: "Hero" })!;
      expect(() => next.runtime.registerSaveActor(other, "boss")).toThrow(expect.objectContaining({ code: "incompatible" }));
    } finally { next.runtime.stop(); }
  });

  it("captures a Tick request after the full simulation tick and leaves paused sessions paused", async () => {
    const ticking: CompiledScript = {
      ...heroScript, assetGuid: "tick-asset", classId: "TickSaver",
      entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
      source: `export function tick(ctx) {
        ctx.self.setVariable('$health', 1);
        ctx.self.setVariable('pending', ctx.saveGame());
        ctx.self.setVariable('$health', 2);
      }`,
    };
    const { runtime, service } = await boot(new MemoryStorage(), { scripts: [ticking] });
    try {
      const actor = runtime.spawnScriptedActor({ classId: "TickSaver" })!;
      runtime.tick();
      const result = await actor.getVariable("pending") as { ok: boolean };
      expect(result.ok).toBe(true);
      actor.setVariable("$health", 99);
      runtime.pause();
      expect((await service.loadGame()).ok).toBe(true);
      expect(actor.getVariable("$health")).toBe(2);
      const tick = runtime.getWorld().clock.tickIndex;
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(tick);
    } finally { runtime.stop(); }
  });

  it("waits for a blocking load that starts later in the requesting tick, then captures what the tick left", async () => {
    // A Spawn Actor whose Class is still loading, or Load Asset (Blocking), in another owner's graph holds the simulation
    // after the Save Game request but before its boundary, as FT_GameInstance's deferred spawn does beside the Save Probe.
    const saver: CompiledScript = {
      ...heroScript, assetGuid: "saver-asset", classId: "Saver",
      entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
      source: `export function tick(ctx) {
        if (ctx.self.getVariable('pending')) return;
        ctx.self.setVariable('$health', 5);
        ctx.self.setVariable('pending', ctx.saveGame());
        ctx.waitForAssetLoad(ctx.requestAssetLoad(['cold'], { priority: 'High' }), { blocking: true });
      }`,
    };
    const commands: CommandMessage[] = [];
    const { runtime, service } = await boot(new MemoryStorage(), {
      scripts: [saver], onCommand: (command) => commands.push(command),
      classAssetGuids: { Hero: "hero-asset", Saver: "saver-asset", GameInstance: "game-instance-asset" },
    });
    try {
      const actor = runtime.spawnScriptedActor({ classId: "Saver" })!;
      runtime.tick();
      const request = commands.find((command) => command.type === "assetPreload");
      expect(commands.filter((command) => command.type === "simulationBlocking")).toEqual([{ type: "simulationBlocking", blocking: true }]);
      let settled = false;
      const pending = (actor.getVariable("pending") as Promise<{ ok: boolean; error?: { message: string } }>).finally(() => { settled = true; });
      for (let index = 0; index < 12; index++) await Promise.resolve();
      expect(settled).toBe(false);
      runtime.notifyAssetPreloadResult({ preloadId: (request as { preloadId: string }).preloadId, success: true });
      expect(await pending).toEqual(expect.objectContaining({ ok: true }));
      actor.setVariable("$health", 99);
      expect((await service.loadGame()).ok).toBe(true);
      expect(actor.getVariable("$health")).toBe(5);
    } finally { runtime.stop(); }
  });

  it("ends a Save Game still waiting for a blocking load at Stop without writing a save", async () => {
    const saver: CompiledScript = {
      ...heroScript, assetGuid: "saver-asset", classId: "Saver",
      entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
      source: `export function tick(ctx) {
        if (ctx.self.getVariable('pending')) return;
        ctx.self.setVariable('pending', ctx.saveGame());
        // Stop cancels the load's own continuation.
        ctx.waitForAssetLoad(ctx.requestAssetLoad(['cold'], { priority: 'High' }), { blocking: true }).catch(() => {});
      }`,
    };
    const storage = new MemoryStorage();
    const { runtime } = await boot(storage, {
      scripts: [saver], classAssetGuids: { Hero: "hero-asset", Saver: "saver-asset", GameInstance: "game-instance-asset" },
    });
    const actor = runtime.spawnScriptedActor({ classId: "Saver" })!;
    runtime.tick();
    const pending = actor.getVariable("pending") as Promise<unknown>;
    for (let index = 0; index < 12; index++) await Promise.resolve();
    runtime.stop();
    // The calling graph ends with the session; a wait that outlived Stop would leave this pending.
    await expect(pending).rejects.toMatchObject({ reason: "sessionStopped" });
    expect(storage.files.size).toBe(0);
  });

  /** A Game Instance that saves as the game ends, after its Scene and actors have gone. */
  const saveOnEnd: CompiledScript = {
    assetGuid: "game-instance-asset", classId: "GameInstance", parentClassId: "GameInstance", anchors: [],
    entryPoints: [{ name: "end", event: "onEnd", isAsync: false }],
    source: "export function end(ctx) { ctx.getSaveData().coins = 7; ctx.saveGame().catch(() => {}); }",
  };

  it("saves the fields and the actors as Play left them when Event On End saves", async () => {
    const storage = new MemoryStorage();
    const ended = await boot(storage, { gameInstance: saveOnEnd });
    hero(ended.runtime).setVariable("$health", 42);
    hero(ended.runtime).transform.position.x = 300;
    ended.runtime.tick();
    ended.runtime.stop();
    await ended.runtime.savesSettled();

    const next = await boot(storage);
    try {
      expect(await next.service.loadGame()).toMatchObject({ ok: true });
      expect(next.service.getSaveData()).toEqual({ coins: 7 });
      expect(hero(next.runtime).getVariable("$health")).toBe(42);
      expect(hero(next.runtime).transform.position.x).toBe(300);
      expect(next.runtime.getWorld().findActor("door")).toBeDefined();
    } finally { next.runtime.stop(); }
  });

  it("reports a save that fails as the game ends, when no graph is left to run Failed", async () => {
    const storage = new MemoryStorage();
    storage.write = async () => { throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); };
    const commands: CommandMessage[] = [];
    const { runtime } = await boot(storage, { gameInstance: saveOnEnd, onCommand: (command) => commands.push(command) });
    runtime.stop();
    await runtime.savesSettled();
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual([expect.objectContaining({
      code: "save.not_saved", severity: "warning",
      message: "The game ended without saving. There is not enough storage to save the game. The previous save is preserved.",
    })]);
  });

  it("loads a save that holds only fields in a Scene it was not made in, and names its Scene", async () => {
    const storage = new MemoryStorage();
    const first = await boot(storage, { sceneId: "level-2", fieldsOnly: true });
    try { first.service.getSaveData().coins = 5; expect((await first.service.saveGame()).ok).toBe(true); }
    finally { first.runtime.stop(); }
    const other = await boot(storage, { sceneId: "level-1", fieldsOnly: true });
    try {
      expect(await other.service.loadGame()).toMatchObject({ ok: true, value: { slot: "default", actorsRestored: false, savedScene: "level-2" } });
      expect(other.service.getSaveData().coins).toBe(5);
    } finally { other.runtime.stop(); }
  });

  it("loads the fields of a save made in another Scene and leaves this Scene's actors as they are", async () => {
    const storage = new MemoryStorage();
    const refs: SaveGameDefinition = { ...definition, fields: [...definition.fields,
      { id: "target", name: "target", type: "actor", defaultValue: null },
      { id: "party", name: "party", type: "actor", container: "array", defaultValue: [] },
      { id: "posts", name: "posts", type: "actor", container: "map", keyType: "string", defaultValue: [] }] };
    const first = await boot(storage, { sceneId: "level-2", definition: refs, referenceTarget: true });
    try {
      const companion = first.runtime.spawnScriptedActor({ classId: "Hero" })!;
      first.runtime.registerSaveActor(companion, "companion");
      hero(first.runtime).setVariable("$health", 42);
      hero(first.runtime).transform.position.x = 12;
      Object.assign(first.service.getSaveData(), { coins: 5, target: "reference-only", party: ["hero", "companion"], posts: [{ key: "gate", value: "hero" }] });
      first.runtime.getWorld().destroyActor("door");
      first.runtime.getWorld().flushPending();
      expect(await first.service.saveGame()).toMatchObject({ ok: true });
      expect(await first.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: true, savedScene: "level-2" } });
    } finally { first.runtime.stop(); }
    const original = [...storage.files];
    const other = await boot(storage, { sceneId: "level-1", definition: refs });
    try {
      const spawned = other.runtime.spawnScriptedActor({ classId: "Hero" })!;
      hero(other.runtime).setVariable("$health", 27);
      expect(await other.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: false, savedScene: "level-2" } });
      // Actor Reference fields name actors of the saved Scene, also where this Scene has an actor with the same id.
      expect(other.service.getSaveData()).toEqual({ coins: 5, target: null, party: [null, null], posts: [{ key: "gate", value: null }] });
      expect(hero(other.runtime).getVariable("$health")).toBe(27);
      expect(hero(other.runtime).transform.position.x).toBe(0);
      expect(other.runtime.getWorld().findActor("door")).toBeDefined();
      expect(other.runtime.getWorld().findActor("companion")).toBeUndefined();
      expect(spawned.destroyed).toBe(false);
      // The Game Instance hears of the load, with the loaded fields.
      expect(hero(other.runtime).getVariable("loadedCoins")).toBe(5);
      expect([...storage.files]).toEqual(original);
      // The next save is this Scene's own.
      expect(await other.service.saveGame()).toMatchObject({ ok: true });
      expect(await other.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: true, savedScene: "level-1" } });
    } finally { other.runtime.stop(); }
  });

  it("imports a save made in another Scene whole, without changing the running game", async () => {
    const storage = new MemoryStorage();
    const refs: SaveGameDefinition = { ...definition, fields: [...definition.fields, { id: "target", name: "target", type: "actor", defaultValue: null }] };
    const first = await boot(storage, { sceneId: "level-2", definition: refs });
    let file: string;
    try {
      hero(first.runtime).setVariable("$health", 42);
      Object.assign(first.service.getSaveData(), { coins: 5, target: "hero" });
      expect(await first.service.saveGame()).toMatchObject({ ok: true });
      const exported = await first.service.exportSave();
      if (!exported.ok) throw new Error(exported.error.message);
      file = exported.value;
    } finally { first.runtime.stop(); }
    const imported = new MemoryStorage();
    const other = await boot(imported, { sceneId: "level-1", definition: refs });
    try {
      hero(other.runtime).setVariable("$health", 27);
      expect(await other.service.importSave(file)).toMatchObject({ ok: true });
      expect(other.service.getSaveData()).toEqual({ coins: 0, target: null });
      expect(await other.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: false, savedScene: "level-2" } });
      expect(other.service.getSaveData()).toEqual({ coins: 5, target: null });
      expect(hero(other.runtime).getVariable("$health")).toBe(27);
    } finally { other.runtime.stop(); }
    // The imported save kept its actors and Actor Reference field: its own Scene restores both.
    const own = await boot(imported, { sceneId: "level-2", definition: refs });
    try {
      expect(await own.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: true, savedScene: "level-2" } });
      expect(own.service.getSaveData()).toEqual({ coins: 5, target: "hero" });
      expect(hero(own.runtime).getVariable("$health")).toBe(42);
    } finally { own.runtime.stop(); }
  });

  it.each([
    { saved: "level-1", from: "level-1", to: "level-2" },
    { saved: "level-2", from: "level-1", to: "level-2" },
  ])("fails a load of a $saved save when the Scene changes from $from to $to before it applies, and changes nothing", async ({ saved, from, to }) => {
    const storage = new MemoryStorage();
    const first = await boot(storage, { sceneId: saved });
    try {
      hero(first.runtime).setVariable("$health", 42);
      first.service.getSaveData().coins = 5;
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: levelScene(), playSceneGuid: from,
      sceneLibrary: { [to]: levelScene() }, onCommand: (command) => commands.push(command),
      gameInstanceClass: "Holder", classAssetGuids: { Hero: "hero-asset", Holder: "holder-asset" } });
    const service = runtime.configureSaveGame({ projectId: "project", definition, storage });
    // The Game Instance's blocking load holds the staged save at its boundary while the Scene changes.
    const holder: CompiledScript = { assetGuid: "holder-asset", classId: "Holder", parentClassId: "GameInstance", anchors: [],
      entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
      source: `export function tick(ctx) {
        if (ctx.self.getVariable('held')) return;
        ctx.self.setVariable('held', true);
        ctx.waitForAssetLoad(ctx.requestAssetLoad(['cold'], { priority: 'High' }), { blocking: true });
      }` };
    try {
      await runtime.loadScripts([heroScript, holder]);
      await runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      let settled = false;
      const loading = service.loadGame().finally(() => { settled = true; });
      for (let index = 0; index < 5; index++) await new Promise((resolve) => setTimeout(resolve, 0));
      await runtime.changeSceneAsync(to);
      expect(settled).toBe(false);
      const request = commands.find((command) => command.type === "assetPreload") as { preloadId: string };
      runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
      expect(await loading).toEqual({ ok: false, error: { code: "incompatible", message: "The scene changed while the save was loading." } });
      expect(service.getSaveData().coins).toBe(0);
      expect(hero(runtime).getVariable("$health")).toBe(100);
    } finally { runtime.stop(); }
  });

  it("lets a graph change to the saved Scene and load again to restore its actors", async () => {
    const storage = new MemoryStorage();
    const saved = await boot(storage, { sceneId: "level-2" });
    try {
      hero(saved.runtime).setVariable("$health", 42);
      saved.service.getSaveData().coins = 5;
      expect((await saved.service.saveGame()).ok).toBe(true);
    } finally { saved.runtime.stop(); }
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, typeId, properties);
    const resuming = { variableName: "Resuming", typeId: "bool", implicitSelf: true };
    const game = compileClassScript({ registry, classId: "Levels", parentClassId: "GameInstance",
      variables: [{ id: "m-resuming", name: "Resuming", type: "bool", defaultValue: false }],
      graph: { id: "levels", kind: "event", nodes: [
        node("first", "flow.event.firstSceneLoaded"), node("load", "saveGame.loadGame"),
        node("log", "debug.log", { category: "Load" }), node("restored", "flow.branch"),
        node("resume", "variables.set", { ...resuming, "default:value": true }), node("change", "scene.change"),
        node("finish", "flow.event.sceneFinishLoading"), node("read", "variables.get", resuming), node("again", "flow.branch"),
        node("done", "variables.set", { ...resuming, "default:value": false }), node("reload", "saveGame.loadGame"),
        node("relog", "debug.log", { category: "Load" }),
      ], edges: [
        wire("first", "execOut", "load", "execIn"), wire("load", "completed", "log", "execIn"), wire("load", "actorsRestored", "log", "message"),
        wire("log", "execOut", "restored", "execIn"), wire("load", "actorsRestored", "restored", "condition"),
        wire("restored", "false", "resume", "execIn"), wire("resume", "execOut", "change", "execIn"), wire("load", "savedScene", "change", "scene"),
        wire("finish", "execOut", "again", "execIn"), wire("read", "value", "again", "condition"),
        wire("again", "true", "done", "execIn"), wire("done", "execOut", "reload", "execIn"),
        wire("reload", "completed", "relog", "execIn"), wire("reload", "actorsRestored", "relog", "message"),
      ] } });
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), playSceneGuid: "level-1",
      sceneLibrary: { "level-2": levelScene() }, gameInstanceClass: "Levels", onCommand: (command) => commands.push(command) });
    const service = runtime.configureSaveGame({ projectId: "project", definition, storage });
    const loads = () => commands.flatMap((command) => command.type === "log" && command.category === "Load" ? [command.message] : []);
    try {
      await runtime.loadScripts([heroScript, game]);
      await runtime.realizePlayWorld();
      runtime.start();
      for (let index = 0; index < 40 && loads().length < 2; index++) {
        runtime.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(loads()).toEqual(["false", "true"]);
      expect(service.getSaveData().coins).toBe(5);
      expect(hero(runtime).getVariable("$health")).toBe(42);
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("rolls back selected values if a restored actor cannot be admitted by the renderer", async () => {
    const storage = new MemoryStorage();
    let reject = false;
    const { runtime, service } = await boot(storage, { onCommand: (command) => {
      if (reject && command.type === "spawn") { reject = false; throw new Error("renderer unavailable"); }
    } });
    try {
      const companion = runtime.spawnScriptedActor({ classId: "Hero" })!;
      runtime.registerSaveActor(companion, "companion");
      hero(runtime).setVariable("$health", 42);
      service.getSaveData().coins = 10;
      expect((await service.saveGame()).ok).toBe(true);
      runtime.getWorld().destroyActor(companion.guid);
      runtime.getWorld().flushPending();
      hero(runtime).setVariable("$health", 11);
      service.getSaveData().coins = 2;
      reject = true;
      expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "apply-failed" } });
      expect(hero(runtime).getVariable("$health")).toBe(11);
      expect(service.getSaveData().coins).toBe(2);
      expect(runtime.getWorld().findActor("companion")).toBeUndefined();
      expect((await service.loadGame()).ok).toBe(true);
      expect(runtime.getWorld().findActor("companion")?.getVariable("$health")).toBe(100);
    } finally { runtime.stop(); }
  });

  it("completes committed destruction and reports a rejected renderer notification separately", async () => {
    const storage = new MemoryStorage();
    const first = await boot(storage);
    try {
      first.runtime.getWorld().destroyActor("door");
      first.runtime.getWorld().flushPending();
      first.service.getSaveData().coins = 8;
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    let reject = false;
    const next = await boot(storage, { onCommand: (command) => {
      if (reject && command.type === "despawn") { reject = false; throw new Error("renderer disconnected"); }
    } });
    try {
      reject = true;
      expect((await next.service.loadGame()).ok).toBe(true);
      expect(next.runtime.getWorld().findActor("door")).toBeUndefined();
      expect(next.service.getSaveData().coins).toBe(8);
      expect(next.runtime.getDiagnostics().entries().some((entry) => entry.message.includes("renderer disconnected"))).toBe(true);
    } finally { next.runtime.stop(); }
  });

  it("saves an Actor Reference field that names an actor which is gone as empty, and goes on saving", async () => {
    const storage = new MemoryStorage();
    const refs: SaveGameDefinition = { ...definition, fields: [...definition.fields,
      { id: "target", name: "target", type: "actor", defaultValue: null },
      { id: "party", name: "party", type: "actor", container: "array", defaultValue: [] },
      { id: "posts", name: "posts", type: "actor", container: "map", keyType: "string", defaultValue: [] }] };
    const { runtime, service } = await boot(storage, { definition: refs, referenceTarget: true });
    try {
      const companion = runtime.spawnScriptedActor({ classId: "Hero" })!;
      runtime.registerSaveActor(companion, "companion");
      const data = { target: "companion", party: ["hero", "companion"], posts: [{ key: "gate", value: "reference-only" }, { key: "tower", value: "hero" }] };
      Object.assign(service.getSaveData(), { coins: 5, ...data });
      runtime.getWorld().destroyActor("reference-only");
      runtime.getWorld().destroyActor(companion.guid);
      runtime.getWorld().flushPending();
      expect(await service.saveGame()).toMatchObject({ ok: true });
      // The running game's own values are not touched.
      expect(service.getSaveData()).toEqual({ coins: 5, ...data });
      expect(await service.loadGame()).toMatchObject({ ok: true });
      expect(service.getSaveData()).toEqual({ coins: 5, target: null, party: ["hero", null], posts: [{ key: "gate", value: null }, { key: "tower", value: "hero" }] });
    } finally { runtime.stop(); }
  });

  it("loads the rest of a save whose actor fields name an actor the Scene no longer has, and warns once for each field", async () => {
    const storage = new MemoryStorage();
    const refs: SaveGameDefinition = { ...definition, fields: [...definition.fields,
      { id: "target", name: "target", type: "actor", defaultValue: null },
      { id: "party", name: "party", type: "actor", container: "array", defaultValue: [] }] };
    const first = await boot(storage, { definition: refs, referenceTarget: true });
    try {
      first.service.getSaveData().target = "reference-only";
      first.service.getSaveData().party = ["hero", "reference-only"];
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const warnings: string[] = [];
    const next = await boot(storage, { definition: refs, onCommand: (command) => { if (command.type === "diagnostic") warnings.push(command.message); } });
    try {
      hero(next.runtime).setVariable("$health", 23);
      expect(await next.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: true } });
      expect(next.service.getSaveData()).toMatchObject({ target: null, party: ["hero", null] });
      expect(hero(next.runtime).getVariable("$health")).toBe(100);
      expect(warnings).toEqual(["The loaded save has values the game no longer takes. The field target named an actor the Scene no longer has; it is empty. The field party named an actor the Scene no longer has; it is empty."]);
      // What loaded can be saved again.
      expect((await next.service.saveGame()).ok).toBe(true);
    } finally { next.runtime.stop(); }
  });

  it("restores renamed class assets and leaves out the actors of a different asset reusing the old class name", async () => {
    const storage = new MemoryStorage();
    const first = await boot(storage);
    try {
      const companion = first.runtime.spawnScriptedActor({ classId: "Hero" })!;
      first.runtime.registerSaveActor(companion, "companion");
      companion.setVariable("$health", 12);
      hero(first.runtime).setVariable("$health", 21);
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const renamed = await boot(storage, { actorScript: { ...heroScript, classId: "RenamedHero" } });
    try {
      expect((await renamed.service.loadGame()).ok).toBe(true);
      expect(hero(renamed.runtime).getVariable("$health")).toBe(21);
      expect(renamed.runtime.getWorld().findActor("companion")?.classId).toBe("RenamedHero");
      expect(renamed.runtime.getWorld().findActor("companion")?.getVariable("$health")).toBe(12);
    } finally { renamed.runtime.stop(); }
    const replaced = await boot(storage, { actorScript: { ...heroScript, assetGuid: "different-asset" } });
    try {
      expect(await replaced.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: true } });
      expect(hero(replaced.runtime).getVariable("$health")).toBe(100);
      expect(replaced.runtime.getWorld().findActor("companion")).toBeUndefined();
    } finally { replaced.runtime.stop(); }
  });

  describe("with Classes that load on demand", () => {
    const enemy: CompiledScript = { ...heroScript, assetGuid: "enemy-asset", classId: "Enemy" };
    const names = { Hero: "hero-asset", Enemy: "enemy-asset" };
    const catalog = (...guids: string[]) => guids.map((guid) => ({ guid, name: guid, type: "Class", path: `assets/${guid}.class.hasset`, dependencies: [], requiredDependencies: [] }));
    /** A session that loads Enemy's script when the runtime asks for it, or answers with `failure`. */
    async function session(storage: MemoryStorage, { failure, assetCatalog }: { failure?: string; assetCatalog?: ReturnType<typeof catalog> } = {}) {
      const asked: string[][] = [], warnings: string[] = [], released: string[] = [];
      const booted = await boot(storage, { classAssetGuids: names, assetCatalog, onCommand: (command) => {
        if (command.type === "diagnostic") warnings.push(command.message);
        if (command.type === "assetPreloadRelease") released.push(command.preloadId);
        if (command.type !== "assetPreload") return;
        asked.push([...command.assetGuids]);
        void (async () => {
          if (!failure && command.assetGuids.includes("enemy-asset")) await booted.runtime.loadScripts([enemy]);
          booted.runtime.notifyAssetPreloadResult(failure ? { preloadId: command.preloadId, success: false, error: failure } : { preloadId: command.preloadId, success: true });
        })();
      } });
      return { ...booted, asked, warnings, released, scout: () => booted.runtime.getWorld().findActor("scout") };
    }
    async function saved() {
      const storage = new MemoryStorage(), first = await boot(storage, { scripts: [enemy] });
      try {
        const scout = first.runtime.spawnScriptedActor({ classId: "Enemy" })!;
        first.runtime.registerSaveActor(scout, "scout");
        scout.setVariable("$health", 12);
        hero(first.runtime).setVariable("$health", 21);
        expect(await first.service.saveGame()).toMatchObject({ ok: true });
      } finally { first.runtime.stop(); }
      return storage;
    }

    it("loads the Class of a spawned actor that nothing has loaded yet, and holds it while the actor lives", async () => {
      const next = await session(await saved());
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: true } });
        expect(next.asked).toEqual([["enemy-asset"]]);
        expect([hero(next.runtime).getVariable("$health"), next.scout()?.classId, next.scout()?.getVariable("$health")]).toEqual([21, "Enemy", 12]);
        expect([next.warnings, next.released]).toEqual([[], []]);
        next.runtime.getWorld().destroyActor("scout");
        next.runtime.tick();
        expect(next.released).toHaveLength(1);
      } finally { next.runtime.stop(); }
    });

    it("counts a Class as gone that the packaged game would not have, though the project still has it", async () => {
      const next = await session(await saved(), { assetCatalog: catalog("hero-asset") });
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: true } });
        expect([hero(next.runtime).getVariable("$health"), next.scout(), next.asked]).toEqual([21, undefined, []]);
        expect(next.warnings).toEqual(["The loaded save has values the game no longer takes. 1 actor of the deleted Class Enemy is left out."]);
      } finally { next.runtime.stop(); }
    });

    it("refuses the save, and names the Class and the reason, when the Class cannot load", async () => {
      const next = await session(await saved(), { failure: "Enemy.code.hasset has an error on line 3" });
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: false, error: { code: "incompatible", message: "The save needs the Class Enemy, which could not load: Enemy.code.hasset has an error on line 3" } });
        expect(hero(next.runtime).getVariable("$health")).toBe(100);
      } finally { next.runtime.stop(); }
    });
  });

  it.each([
    ["the host names", { Crate: "crate-asset" }],
    ["nobody names", undefined],
  ])("restores a placed actor of a Class without a script, whose asset %s", async (_who, classAssetGuids) => {
    const storage = new MemoryStorage();
    const start = async (scripts: CompiledScript[] = []) => {
      const scene = createDefaultScene();
      scene.actors = [createActor("crate", "Crate", { classId: "Crate", components: [{ id: "crate-save", classId: "SaveGameComponent", properties: {} }] })];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene, playSceneGuid: "level", classAssetGuids });
      const service = runtime.configureSaveGame({ projectId: "project", definition, storage });
      await runtime.loadScripts(scripts);
      await runtime.realizePlayWorld();
      runtime.start();
      return { runtime, service, crate: () => runtime.getWorld().findActor("crate")! };
    };
    const first = await start();
    try {
      first.crate().transform.position.x = 40;
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const next = await start();
    try {
      expect(await next.service.loadGame()).toMatchObject({ ok: true, value: { actorsRestored: true } });
      expect(next.crate().transform.position.x).toBe(40);
    } finally { next.runtime.stop(); }
    if (!classAssetGuids) return;
    // The next version of the game gave the Class a script: it is the same asset.
    const later = await start([{ assetGuid: "crate-asset", classId: "Crate", parentClassId: "Actor", anchors: [], entryPoints: [], source: "" }]);
    try {
      expect(await later.service.loadGame()).toMatchObject({ ok: true });
      expect(later.crate().transform.position.x).toBe(40);
    } finally { later.runtime.stop(); }
  });

  it("restores selected Maps with distinct numeric/string keys and nested references before On Game Loaded", async () => {
    const storage = new MemoryStorage();
    const mapScript: CompiledScript = {
      ...heroScript,
      variables: [...heroScript.variables!, { id: "m-target", name: "target", type: "Actor", container: "map", keyTypeId: "string", defaultValue: [] }],
    };
    const recordLoadedMaps = onGameLoaded(`for (const hero of ctx.getAllActorsOfClass('Hero')) {
      const map = hero.getVariable('$target');
      if (!(map instanceof Map) || !map.has(1)) continue;
      hero.setVariable('loadedMapActor', map.get(1).get('friend'));
      const component = hero.components.find(item => item.guid === 'inventory');
      hero.setVariable('loadedMapComponent', component.getVariable('charge').get('nested').get(2).component);
    }`);
    const first = await boot(storage, { actorScript: mapScript, gameInstance: recordLoadedMaps });
    try {
      const companion = first.runtime.spawnScriptedActor({ classId: "Hero" })!;
      first.runtime.registerSaveActor(companion, "map-companion");
      const inventory = companion.components.find((component) => component.sourceId === "inventory")!;
      hero(first.runtime).setVariable("$target", new Map<string | number, unknown>([
        ["1", "string key"], [1, new Map([["friend", companion]])], ["__proto__", "safe map key"],
      ]));
      hero(first.runtime).components.find((component) => component.guid === "inventory")!.setVariable("charge",
        new Map([["nested", new Map([[2, { component: inventory, actors: [companion] }]])]]));
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const next = await boot(storage, { actorScript: mapScript, gameInstance: recordLoadedMaps });
    try {
      expect((await next.service.loadGame()).ok).toBe(true);
      const companion = next.runtime.getWorld().findActor("map-companion")!;
      const inventory = companion.components.find((component) => component.sourceId === "inventory")!;
      const map = hero(next.runtime).getVariable("$target") as Map<string | number, unknown>;
      expect(map).toBeInstanceOf(Map);
      expect([...map.keys()]).toEqual(["1", 1, "__proto__"]);
      expect(map.get("1")).toBe("string key");
      expect(map.get("__proto__")).toBe("safe map key");
      expect((map.get(1) as Map<string, unknown>).get("friend")).toBe(companion);
      const componentMap = hero(next.runtime).components.find((component) => component.guid === "inventory")!
        .getVariable("charge") as Map<string, Map<number, { component: unknown; actors: unknown[] }>>;
      expect(componentMap.get("nested")).toBeInstanceOf(Map);
      expect(componentMap.get("nested")!.get(2)!.component).toBe(inventory);
      expect(componentMap.get("nested")!.get(2)!.actors[0]).toBe(companion);
      expect(hero(next.runtime).getVariable("loadedMapActor")).toBe(companion);
      expect(hero(next.runtime).getVariable("loadedMapComponent")).toBe(inventory);
    } finally { next.runtime.stop(); }
  });

  it("preserves the last valid checkpoint when a selected Map contains a cycle", async () => {
    const storage = new MemoryStorage();
    const { runtime, service } = await boot(storage);
    try {
      hero(runtime).setVariable("$target", new Map([["checkpoint", 4]]));
      expect((await service.saveGame()).ok).toBe(true);
      const original = [...storage.files];
      const cycle = new Map<string, unknown>();
      cycle.set("path", { back: [cycle] });
      hero(runtime).setVariable("$target", cycle);
      expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
      expect([...storage.files]).toEqual(original);
      expect((await service.loadGame()).ok).toBe(true);
      expect((hero(runtime).getVariable("$target") as Map<string, number>).get("checkpoint")).toBe(4);
    } finally { runtime.stop(); }
  });

  it.each([
    { $saveReference: "map", entries: [["duplicate", 1], ["duplicate", 2]] },
    { $saveReference: "map", entries: [[{}, "invalid key"]] },
    { $saveReference: "map", entries: [["missing value"]] },
    { $saveReference: "map", entries: [], actor: "hero" },
  ])("rejects malformed imported Map data without replacing the checkpoint or live state: %j", async (invalidMap) => {
    const storage = new MemoryStorage();
    const { runtime, service } = await boot(storage);
    try {
      const liveMap = new Map([["checkpoint", 4]]);
      hero(runtime).setVariable("$target", liveMap);
      expect((await service.saveGame()).ok).toBe(true);
      const original = [...storage.files];
      const exported = await service.exportSave();
      if (!exported.ok) throw new Error(exported.error.message);
      // A save file is a `haptic-save <format> <sha256>` line, then the JSON body.
      const payload = JSON.parse(exported.value.slice(exported.value.indexOf("\n") + 1));
      payload.state.actors.find((actor: { id: string }) => actor.id === "hero").variables["m-target"] = invalidMap;
      const body = JSON.stringify(payload);
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
      const file = `haptic-save 1 ${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")}\n${body}`;
      expect(await service.importSave(file)).toMatchObject({ ok: false, error: { code: "corrupt" } });
      expect([...storage.files]).toEqual(original);
      expect(hero(runtime).getVariable("$target")).toBe(liveMap);
    } finally { runtime.stop(); }
  });

  describe("around actors a save cannot store as selected", () => {
    const actorSaving = (selection: Record<string, unknown>, extra: SerializedComponent[] = []) =>
      ({ components: [{ id: "save", classId: "SaveGameComponent", properties: selection }, ...extra] });
    async function level(actors: ReturnType<typeof createActor>[], scripts: CompiledScript[], storage = new MemoryStorage(), definitionOf = definition, dataAssets?: DataAssetCatalogEntry[]) {
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: { ...createDefaultScene(), actors },
        playSceneGuid: "level", dataAssets, onCommand: (command) => commands.push(command) });
      const service = runtime.configureSaveGame({ projectId: "project", definition: definitionOf, storage });
      await runtime.loadScripts(scripts);
      await runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      const reports = () => commands.flatMap((command) => command.type === "diagnostic" ? [`${command.severity}: ${command.message}`] : []);
      return { runtime, service, reports, commands };
    }
    /** An actor Class whose Begin Play runs `body`. */
    const beginning = (classId: string, body: string): CompiledScript => ({ assetGuid: `${classId}-asset`, classId, parentClassId: "Actor", anchors: [],
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }], source: `export function begin(ctx) { ${body} }` });

    describe("when the level changed after the save", () => {
      const at = (x: number) => ({ position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
      const guard: CompiledScript = { ...beginning("Guard", ""), variables: [{ id: "m-health", name: "health", type: "float", defaultValue: 100 }, { id: "m-target", name: "target", type: "Actor" },
        { id: "m-weapon", name: "weapon", type: "ActorComponent" }, { id: "m-seen", name: "seen", type: "Actor", container: "array" }] };
      const pick = { saveTransform: true, persistDestruction: true, actorVariables: ["m-health", "m-target", "m-weapon", "m-seen"] };
      const saver = (selection: Record<string, unknown> = pick) => ({ id: "save", classId: "SaveGameComponent", properties: selection });
      const placed = (id: string, x: number, extra: Parameters<typeof createActor>[2] = {}) => createActor(id, id, { classId: "Guard", transform: at(x), components: [saver()], ...extra });
      const before = () => [placed("guard", 100), placed("chest", 200, { components: [saver(), { id: "gun", classId: "ActorComponent", properties: {} }] }), placed("rider", 30, { parentId: "chest" })];

      /** Saves `before` with every guard at 40 health, 7 further, and loads that in the level `after`. */
      async function load(after: ReturnType<typeof createActor>[], prepare: (world: { find(id: string): Actor; destroy(id: string): void; runtime: Awaited<ReturnType<typeof level>>["runtime"] }) => void = () => {},
        { first: saved = [guard], next: scripts = [guard], start = () => {}, was = before(), dataAssets }: { dataAssets?: DataAssetCatalogEntry[]; first?: CompiledScript[]; next?: CompiledScript[]; start?: typeof prepare; was?: ReturnType<typeof before> } = {}) {
        const handles = (runtime: Awaited<ReturnType<typeof level>>["runtime"]) => {
          const world = runtime.getWorld();
          return { runtime, find: (id: string) => world.findActor(id)!, destroy: (id: string) => { world.destroyActor(id); world.flushPending(); } };
        };
        const storage = new MemoryStorage(), first = await level(was, saved, storage, undefined, dataAssets);
        try {
          for (const actor of first.runtime.getWorld().getActors()) { actor.setVariable("$health", 40); actor.transform.position.x += 7; }
          prepare(handles(first.runtime));
          expect(await first.service.saveGame()).toMatchObject({ ok: true });
        } finally { first.runtime.stop(); }
        const next = await level(after, scripts, storage, undefined, dataAssets);
        try {
          start(handles(next.runtime));
          const result = await next.service.loadGame(), again = await next.service.saveGame();
          const find = (id: string) => next.runtime.getWorld().findActor(id);
          const state = (id: string) => { const actor = find(id); return actor && [actor.getVariable("$health"), actor.transform.position.x, actor.getVariable("parentId") ?? null]; };
          return { result, again, find, state, warnings: next.reports() };
        } finally { next.runtime.stop(); }
      }
      const report = (...lines: string[]) => [`warning: The loaded save has values the game no longer takes. ${lines.join(" ")}`];

      it("leaves out a saved actor that was deleted from the Scene, and stands one attached to it where it stood", async () => {
        const { result, again, state, warnings } = await load([placed("guard", 100), placed("rider", 0)]);
        expect([result, again]).toMatchObject([{ ok: true, value: { actorsRestored: true } }, { ok: true }]);
        expect([state("guard"), state("chest"), state("rider")]).toEqual([[40, 107, null], undefined, [40, 207 + 37, null]]);
        expect(warnings).toEqual(report("The Scene no longer has the actor chest (Guard); its saved state is ignored.",
          "rider (Guard) was attached to an actor the Scene no longer has; it has no parent."));
      });

      it("leaves an actor attached to one whose place is not in the save where the Scene has it", async () => {
        const storage = new MemoryStorage(), cart = createActor("cart", "cart", { transform: at(500) });
        const first = await level([cart, placed("rider", 30, { parentId: "cart" })], [guard], storage);
        first.runtime.getWorld().findActor("rider")!.setVariable("$health", 40);
        expect(await first.service.saveGame()).toMatchObject({ ok: true });
        first.runtime.stop();
        const next = await level([placed("rider", 12)], [guard], storage);
        try {
          expect(await next.service.loadGame()).toMatchObject({ ok: true });
          const rider = next.runtime.getWorld().findActor("rider")!;
          expect([rider.getVariable("$health"), rider.transform.position.x, rider.getVariable("parentId") ?? null]).toEqual([40, 12, null]);
          expect(next.reports()).toEqual(report("rider (Guard) was attached to an actor the Scene no longer has; it has no parent and stays where the Scene has it."));
        } finally { next.runtime.stop(); }
      });

      it("empties what named the deleted actor or a deleted component, and keeps the rest of an array", async () => {
        const name = (world: { find(id: string): Actor }) => {
          const chest = world.find("chest"), holder = world.find("guard");
          holder.setVariable("$target", chest);
          holder.setVariable("$weapon", chest.components.find((component) => component.guid === "gun"));
          holder.setVariable("$seen", [chest, holder]);
        };
        const gone = await load([placed("guard", 100)], (world) => { name(world); world.destroy("rider"); });
        expect(gone.result).toMatchObject({ ok: true });
        const guardAfter = gone.find("guard")!;
        expect([guardAfter.getVariable("$target"), guardAfter.getVariable("$weapon"), guardAfter.getVariable("$seen")]).toEqual([null, null, [null, guardAfter]]);
        expect(gone.warnings).toEqual(report("The Scene no longer has the actor chest (Guard); its saved state is ignored.",
          ...["target", "weapon", "seen"].map((variable) => `Guard's ${variable} named an actor or component the Scene no longer has; it is empty there.`)));
        // The chest is still there, without its gun.
        const unarmed = await load([placed("guard", 100), placed("chest", 200), placed("rider", 30, { parentId: "chest" })], name);
        expect(unarmed.result).toMatchObject({ ok: true });
        const holder = unarmed.find("guard")!, chest = unarmed.find("chest")!;
        expect([holder.getVariable("$target"), holder.getVariable("$weapon"), holder.getVariable("$seen")]).toEqual([chest, null, [chest, holder]]);
        expect(unarmed.warnings).toEqual(report("Guard's weapon named an actor or component the Scene no longer has; it is empty there."));
      });

      it("leaves an actor alone that lost its Save Game component, or the choices in it", async () => {
        const bare = await load([placed("guard", 100), placed("chest", 200, { components: [] }), placed("rider", 30, { parentId: "chest" })], ({ find }) => find("guard").setVariable("$target", find("chest")));
        expect(bare.result).toMatchObject({ ok: true });
        expect([bare.state("guard"), bare.state("chest"), bare.state("rider")]).toEqual([[40, 107, null], [100, 200, null], [40, 37, "chest"]]);
        expect(bare.find("guard")!.getVariable("$target")).toBe(bare.find("chest"));
        expect(bare.warnings).toEqual(report("chest (Guard) no longer has a Save Game Component; its saved state is ignored."));
        const still = await load([placed("guard", 100, { components: [saver({ ...pick, saveTransform: false })] }), placed("chest", 200), placed("rider", 30, { parentId: "chest" })]);
        expect(still.result).toMatchObject({ ok: true });
        expect(still.state("guard")).toEqual([40, 100, null]);
        expect(still.warnings).toEqual(report("guard (Guard) no longer saves its transform; the saved one is ignored."));
      });

      it("says nothing of a destroyed actor that the Scene no longer has, and keeps one that no longer saves it", async () => {
        const gone = await load([placed("guard", 100)], ({ destroy }) => { destroy("rider"); destroy("chest"); });
        expect([gone.result, gone.state("guard"), gone.warnings]).toMatchObject([{ ok: true }, [40, 107, null], []]);
        const kept = await load([placed("guard", 100), placed("chest", 200, { components: [] })], ({ destroy }) => { destroy("rider"); destroy("chest"); });
        expect([kept.result, kept.state("chest")]).toMatchObject([{ ok: true }, [100, 200, null]]);
        expect(kept.warnings).toEqual(report("chest (Guard) no longer saves that it was destroyed; its saved state is ignored."));
      });

      describe("and a Class is gone or another one", () => {
        const scout: CompiledScript = { ...guard, assetGuid: "Scout-asset", classId: "Scout", components: [saver()] } as CompiledScript;
        const crate: CompiledScript = { ...guard, assetGuid: "Crate-asset", classId: "Crate" };
        const spawnScout = (classId: string) => ({ runtime }: { runtime: Awaited<ReturnType<typeof level>>["runtime"] }) => {
          const actor = runtime.spawnScriptedActor({ classId })!;
          runtime.registerSaveActor(actor, "scout");
          actor.setVariable("$health", 5);
          return actor;
        };
        const others = [placed("guard", 100), placed("rider", 30)];

        it.each([["nothing in its place", false], ["an actor of another Class under its identity", true]])("leaves out a spawned actor whose Class was deleted, with %s", async (_what, live) => {
          const { result, again, state, find, warnings } = await load(before(), (world) => {
            const actor = spawnScout("Scout")(world);
            world.find("guard").setVariable("$target", actor);
            world.find("rider").setVariable("parentId", actor.guid);
          }, { first: [guard, scout], next: [guard, ...(live ? [{ ...crate, components: [saver()] } as CompiledScript] : [])], start: live ? spawnScout("Crate") : undefined });
          expect([result, again]).toMatchObject([{ ok: true, value: { actorsRestored: true } }, { ok: true }]);
          expect([state("guard"), state("chest")]).toEqual([[40, 107, null], [40, 207, null]]);
          expect(state("rider")?.[0]).toBe(40);
          expect(warnings[0]).toContain(live ? "1 spawned actor of the Class Scout shares its identity with an actor of another Class now and is left out." : "1 actor of the deleted Class Scout is left out.");
          expect(warnings).toHaveLength(1);
          if (!live) {
            expect([find("guard")!.getVariable("$target"), state("rider")![2]]).toEqual([null, null]);
            expect(find("scout")).toBeUndefined();
          }
        });

        it.each([["is there", "Guard"], ["the game destroyed", "Guard"], ["is there", "Scout"], ["the game destroyed", "Scout"]])("leaves out a placed actor that is of another Class now and %s, saved as a %s", async (where, classId) => {
          const there = where === "is there";
          // No other actor is a Scout: the next version of the game has that Class no more.
          const { result, again, state, warnings } = await load([...others, placed("chest", 200, { classId: "Crate" })], undefined, {
            was: [placed("guard", 100), placed("chest", 200, { classId }), placed("rider", 30, { parentId: "chest" })],
            first: [guard, scout], next: [guard, crate], start: there ? undefined : ({ destroy }) => destroy("chest"),
          });
          expect([result, again]).toMatchObject([{ ok: true, value: { actorsRestored: true } }, { ok: true }]);
          expect([state("guard"), state("chest")]).toEqual([[40, 107, null], there ? [100, 200, null] : undefined]);
          expect(state("rider")).toEqual(there ? [40, 37, "chest"] : [40, 207 + 37, null]);
          expect(warnings).toEqual(report(`chest (Crate) is of another Class than in the save (${classId}); its saved state is ignored.`,
            ...there ? [] : ["rider (Guard) was attached to an actor the Scene no longer has; it has no parent."]));
        });

        it("counts the spawned actors of a deleted Class in one sentence", async () => {
          const { result, warnings } = await load(before(), ({ runtime }) => { for (let i = 0; i < 40; i++) runtime.spawnScriptedActor({ classId: "Scout" }); }, { first: [guard, scout] });
          expect(result).toMatchObject({ ok: true });
          expect(warnings).toEqual(report("40 actors of the deleted Class Scout are left out."));
        });

        it("empties a variable of a Class that the live actor it names no longer is, and keeps one of type Actor", async () => {
          const typed = { ...guard, variables: [...guard.variables!, { id: "m-chest", name: "chest", type: "object", typeClassId: "Guard" }, { id: "m-chests", name: "chests", type: "object", typeClassId: "Guard", container: "array" }] } as CompiledScript;
          const choose = { ...pick, actorVariables: [...pick.actorVariables, "m-chest", "m-chests"] };
          const holder = placed("guard", 100, { components: [saver(choose)] });
          const { result, find, warnings } = await load([holder, placed("rider", 30), placed("chest", 200, { classId: "Crate" })], ({ find }) => {
            const chest = find("chest"), guardActor = find("guard");
            guardActor.setVariable("$target", chest);
            guardActor.setVariable("$chest", chest);
            guardActor.setVariable("$chests", [chest, guardActor]);
          }, { was: [holder, placed("chest", 200), placed("rider", 30)], first: [typed], next: [typed, crate] });
          expect(result).toMatchObject({ ok: true });
          const after = find("guard")!;
          expect([after.getVariable("$target"), after.getVariable("$chest"), after.getVariable("$chests")]).toEqual([find("chest"), null, [null, after]]);
          expect(warnings).toEqual(report("chest (Crate) is of another Class than in the save (Guard); its saved state is ignored.",
            ...["chest", "chests"].map((variable) => `Guard's ${variable} named an actor or component the Scene no longer has; it is empty there.`)));
        });

        it("empties such a reference too when the game has loaded no actor of the variable's Class any more", async () => {
          const keeper = { ...guard, classId: "Keeper", assetGuid: "keeper-asset", variables: [{ id: "m-ally", name: "ally", type: "object", typeClassId: "Guard" }, { id: "m-any", name: "any", type: "object", typeClassId: "Actor" }] } as CompiledScript;
          const holder = placed("keeper", 100, { classId: "Keeper", components: [saver({ ...pick, actorVariables: ["m-ally", "m-any"], componentVariables: {} })] });
          const { result, find, warnings } = await load([holder, placed("chest", 200, { classId: "Crate" })], ({ find }) => {
            for (const name of ["$ally", "$any"]) find("keeper").setVariable(name, find("chest"));
          }, { was: [holder, placed("chest", 200)], first: [guard, keeper], next: [keeper, crate] });
          expect(result).toMatchObject({ ok: true });
          expect([find("keeper")!.getVariable("$ally"), find("keeper")!.getVariable("$any")]).toEqual([null, find("chest")]);
          expect(warnings).toEqual(report("chest (Crate) is of another Class than in the save (Guard); its saved state is ignored.", "Keeper's ally named an actor or component the Scene no longer has; it is empty there."));
        });

        it("empties such a reference in the values of a Map and in the fields of a Structure too, at any depth, and nothing beside it", async () => {
          const field = (id: string, name: string, extra: Record<string, unknown>) => ({ id, name, typeId: "object", typeClassId: "Guard", ...extra });
          const dataAssets: DataAssetCatalogEntry[] = [
            { guid: "post", name: "Post", type: "Structure", payload: { fields: [field("p-who", "Who", {}), field("p-any", "Anyone", { typeClassId: "Actor" }), { id: "p-note", name: "Note", typeId: "string" },
              field("p-by", "By Name", { container: "map", keyTypeId: "string" })] } },
            { guid: "round", name: "Round", type: "Structure", payload: { fields: [field("r-posts", "Posts", { typeId: "struct", typeClassId: "post", container: "array" })] } },
          ];
          const variable = (id: string, name: string, extra: Record<string, unknown>) => ({ id, name, type: "object", typeClassId: "Guard", ...extra });
          const typed = { ...guard, variables: [...guard.variables!, variable("m-watch", "watch", { container: "map", keyTypeId: "string" }),
            variable("m-round", "round", { type: "struct", typeClassId: "round" }), variable("m-rounds", "rounds", { type: "struct", typeClassId: "round", container: "map", keyTypeId: "string" })] } as CompiledScript;
          const choose = { ...pick, actorVariables: [...pick.actorVariables, "m-watch", "m-round", "m-rounds"] };
          const holder = placed("guard", 100, { components: [saver(choose)] });
          const { result, find, warnings } = await load([holder, placed("rider", 30), placed("chest", 200, { classId: "Crate" })], ({ find }) => {
            const chest = find("chest"), guardActor = find("guard");
            const post = () => ({ Who: chest, Anyone: chest, Note: "north", "By Name": new Map([["a", chest], ["b", guardActor]]) });
            guardActor.setVariable("$watch", new Map([["night", chest], ["day", guardActor]]));
            guardActor.setVariable("$round", { Posts: [post(), { ...post(), Who: guardActor }] });
            guardActor.setVariable("$rounds", new Map([["first", { Posts: [post()] }]]));
          }, { was: [holder, placed("chest", 200), placed("rider", 30)], first: [typed], next: [typed, crate], dataAssets });
          expect(result).toMatchObject({ ok: true });
          const after = find("guard")!, chest = find("chest")!;
          const post = (who: Actor | null) => ({ Who: who, Anyone: chest, Note: "north", "By Name": new Map([["a", null], ["b", after]]) });
          expect(after.getVariable("$watch")).toEqual(new Map([["night", null], ["day", after]]));
          expect(after.getVariable("$round")).toEqual({ Posts: [post(null), post(after)] });
          expect(after.getVariable("$rounds")).toEqual(new Map([["first", { Posts: [post(null)] }]]));
          expect(warnings).toEqual(report("chest (Crate) is of another Class than in the save (Guard); its saved state is ignored.",
            ...["watch", "round", "rounds"].map((name) => `Guard's ${name} named an actor or component the Scene no longer has; it is empty there.`)));
        });

        it("keeps an actor's present parent where the saved one is of another Class now and hangs on that actor itself", async () => {
          const { result, again, state, warnings } = await load([placed("guard", 100), placed("rider", 30), placed("chest", 200, { classId: "Crate", parentId: "rider" })], undefined, { next: [guard, crate] });
          expect([result, again]).toMatchObject([{ ok: true, value: { actorsRestored: true } }, { ok: true }]);
          expect([state("guard"), state("rider"), state("chest")]).toEqual([[40, 107, null], [40, 30, null], [100, 200, "rider"]]);
          expect(warnings).toEqual(report("chest (Crate) is of another Class than in the save (Guard); its saved state is ignored.",
            "rider (Guard) was attached to an actor that is attached to it now; it keeps its present parent and place."));
        });

        it("keeps a placed actor of another Class that the save holds as destroyed", async () => {
          const { result, state, warnings } = await load([...others, placed("chest", 200, { classId: "Crate" })], ({ destroy }) => { destroy("rider"); destroy("chest"); }, { next: [guard, crate] });
          expect([result, state("guard"), state("chest")]).toMatchObject([{ ok: true }, [40, 107, null], [100, 200, null]]);
          expect(warnings).toEqual(report("chest (Crate) is of another Class than in the save (Guard); its saved state is ignored."));
        });
      });

      it("names what New Game could not put back as New Game's, not as a loaded save's", async () => {
        const bare = { ...guard, entryPoints: [{ name: "lose", event: "lose", isAsync: false }], source: `export function lose(ctx) { ctx.removeComponent(ctx.self.components.find((entry) => entry.classId === "SaveGameComponent")); }` };
        const { runtime, service, reports } = await level([placed("guard", 100)], [bare], new MemoryStorage());
        try {
          const actor = runtime.getWorld().findActor("guard")!;
          runtime.invokeScriptEvent("Guard", "lose", actor, {});
          expect(await service.newGame()).toMatchObject({ ok: true });
          expect(reports()).toEqual(["warning: New Game could not put back everything as the Scene began. guard (Guard) no longer has a Save Game Component; its saved state is ignored."]);
        } finally { runtime.stop(); }
      });
    });

    it("spawns an actor whose saved variable names a spawned actor no save knows", async () => {
      const turret: CompiledScript = { assetGuid: "turret-asset", classId: "Turret", parentClassId: "Actor", anchors: [], entryPoints: [], source: "",
        ...actorSaving({ actorVariables: ["m-target"] }), variables: [{ id: "m-target", name: "target", type: "Actor" }] };
      const { runtime, reports } = await level([createActor("boss", "Boss", { classId: "Boss" })], [turret, beginning("Enemy", ""),
        beginning("Boss", `ctx.spawnActorAsync("Turret", undefined, { target: ctx.spawnActor("Enemy") });`)]);
      const spawned = runtime.getWorld().getActors().find((actor) => actor.classId === "Turret");
      const target = spawned?.getVariable("$target") as { classId?: string } | undefined;
      runtime.stop();
      expect(reports()).toEqual([]);
      expect(target?.classId).toBe("Enemy");
    });

    it("loads and saves a level whose Save Game Component still selects a deleted component", async () => {
      const chest = createActor("chest", "Chest", actorSaving({ componentVariables: { deleted: ["charge"], pack: ["charge"] } },
        [{ id: "pack", classId: "ActorComponent", properties: { charge: 3 } }]));
      const { runtime, service, reports } = await level([chest], []);
      try {
        const charge = () => runtime.getWorld().findActor("chest")!.components.find((component) => component.guid === "pack")!;
        expect((await service.saveGame()).ok).toBe(true);
        charge().setVariable("charge", 8);
        expect((await service.loadGame()).ok).toBe(true);
        expect(charge().getVariable("charge")).toBe(3);
        expect(reports()).toEqual([]);
      } finally { runtime.stop(); }
    });

    it("keeps saving after Remove Component took a selected component, and ignores an older save's values for it once reported", async () => {
      const drop: CompiledScript = { ...beginning("Hiker", ""), entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
        source: "export function tick(ctx) { if (ctx.$getVariable('drop')) ctx.removeComponent(ctx.self.components.find((entry) => entry.guid === 'pack')); ctx.$setVariable('drop', false); }" };
      const hiker = createActor("hiker", "Hiker", { classId: "Hiker", ...actorSaving({ componentVariables: { pack: ["charge"] } },
        [{ id: "pack", classId: "ActorComponent", properties: { charge: 3 } }]) });
      const { runtime, service, reports } = await level([hiker], [drop]);
      try {
        const actor = runtime.getWorld().findActor("hiker")!;
        expect((await service.saveGame({ slot: "before" })).ok).toBe(true);
        actor.setVariable("drop", true);
        runtime.tick();
        expect(actor.components.map((component) => component.guid)).toEqual(["save"]);
        expect((await service.saveGame({ slot: "after" })).ok).toBe(true);
        actor.transform.position.x = 50;
        expect((await service.loadGame({ slot: "after" })).ok).toBe(true);
        expect(actor.transform.position.x).toBe(0);
        expect(reports()).toEqual([]);
        expect((await service.loadGame({ slot: "before" })).ok).toBe(true);
        expect(reports()).toEqual([expect.stringMatching(/^warning: .*Hiker no longer has the component \(pack\)/)]);
      } finally { runtime.stop(); }
    });

    it("holds neither what a Cable's end was attached to nor a Deformer's Target Mesh: a load leaves them, and a new session starts as authored", async () => {
      const rig: CompiledScript = { ...beginning("Rig", ""), entryPoints: [{ name: "Call", event: "Call", isAsync: false }],
        source: `export function Call(ctx) { const own = (id) => ctx.getComponentById(ctx.self, id), { actor, mesh } = ctx.args;
          ctx.callComponentFunction(own("rope"), "setCableAttachEndTo", { actor, endPosition: { x: 0, y: 0, z: 0 } });
          ctx.callComponentFunction(own("cage"), "setDeformerTargetMesh", { mesh: own(mesh) }); }` };
      const actors = () => [createActor("rig", "Rig", { classId: "Rig", ...actorSaving({}, [createMeshComponent("body"), createMeshComponent("head"),
        { id: "rope", classId: "CableComponent", properties: { attachEnd: false } }, { id: "cage", classId: "DeformerComponent", properties: { enabled: true, targetMeshComponentId: "body" } }]) }),
      createActor("crane", "Crane"), createActor("winch", "Winch")];
      const storage = new MemoryStorage();
      const session = async (run: (world: { actor: Actor; choose(target: string, mesh: string): void; chosen(): unknown[]; service: Awaited<ReturnType<typeof level>>["service"] }) => Promise<void>) => {
        const { runtime, service, reports } = await level(actors(), [rig], storage), find = (id: string) => runtime.getWorld().findActor(id)!, actor = find("rig");
        const value = (id: string, key: string) => actor.components.find((component) => component.guid === id)!.getVariable(key);
        try {
          await run({ actor, service, choose: (target, mesh) => runtime.invokeScriptEvent("Rig", "Call", actor, { actor: find(target), mesh }),
            chosen: () => [value("rope", "attachEnd"), value("rope", "targetActorId") ?? "", value("cage", "targetMeshComponentId")] });
          expect(reports()).toEqual([]);
        } finally { runtime.stop(); }
      };
      await session(async ({ actor, choose, chosen, service }) => {
        choose("crane", "head");
        expect([(await service.saveGame()).ok, chosen()]).toEqual([true, [true, "crane", "head"]]);
        choose("winch", "body");
        actor.transform.position.x = 50;
        expect([(await service.loadGame()).ok, actor.transform.position.x, chosen()]).toEqual([true, 0, [true, "winch", "body"]]);
      });
      await session(async ({ chosen, service }) => {
        expect([(await service.loadGame()).ok, chosen()]).toEqual([true, [false, "", "body"]]);
      });
    });

    it("saves a destroyed actor or component a variable still names as empty", async () => {
      const turret: CompiledScript = { ...beginning("Turret", ""), variables: [{ id: "m-target", name: "target", type: "Actor" },
        { id: "m-weapon", name: "weapon", type: "ActorComponent" }, { id: "m-seen", name: "seen", type: "Actor", container: "array" }] };
      const { runtime, service } = await level([
        createActor("turret", "Turret", { classId: "Turret", ...actorSaving({ actorVariables: ["m-target", "m-weapon", "m-seen"] }) }),
        createActor("enemy", "Enemy", { components: [{ id: "gun", classId: "ActorComponent", properties: {} }] }),
      ], [turret]);
      try {
        const world = runtime.getWorld();
        const [actor, enemy] = [world.findActor("turret")!, world.findActor("enemy")!];
        actor.setVariable("$target", enemy);
        actor.setVariable("$weapon", enemy.components[0]);
        actor.setVariable("$seen", [enemy, actor]);
        world.destroyActor("enemy");
        world.flushPending();
        // Script references read as empty at once; the collector clears the variables on a later pass.
        expect((actor.getVariable("$target") as Actor).destroyed).toBe(true);
        expect(await service.saveGame()).toMatchObject({ ok: true });
        expect(await service.loadGame()).toMatchObject({ ok: true });
        expect(actor.getVariable("$target")).toBeNull();
        expect(actor.getVariable("$weapon")).toBeNull();
        expect(actor.getVariable("$seen")).toEqual([null, actor]);
      } finally { runtime.stop(); }
    });

    it("saves a spawned actor without a Save Game component, or a component of one, that a variable names as empty", async () => {
      const storage = new MemoryStorage();
      const turret: CompiledScript = { ...beginning("Turret", ""), variables: [{ id: "m-target", name: "target", type: "Actor" },
        { id: "m-weapon", name: "weapon", type: "ActorComponent" }, { id: "m-seen", name: "seen", type: "Actor", container: "array" }] };
      const enemy: CompiledScript = { ...beginning("Enemy", ""), components: [{ id: "gun", classId: "ActorComponent", properties: {} }] };
      const guard: CompiledScript = { ...beginning("Guard", ""), ...actorSaving({}) };
      const saver: CompiledScript = { ...beginning("Saver", `const turret = ctx.getAllActorsOfClass("Turret")[0]; const enemy = ctx.spawnActor("Enemy"), guard = ctx.spawnActor("Guard");
        ctx.registerSaveActor(guard, "guard"); turret.setVariable("$target", enemy); turret.setVariable("$weapon", enemy.components[0]); turret.setVariable("$seen", [enemy, guard, turret]);`) };
      const actors = () => [createActor("turret", "Turret", { classId: "Turret", ...actorSaving({ actorVariables: ["m-target", "m-weapon", "m-seen"] }) }), createActor("saver", "Saver", { classId: "Saver" })];
      const first = await level(actors(), [turret, enemy, guard, saver], storage);
      try {
        const actor = first.runtime.getWorld().findActor("turret")!, target = actor.getVariable("$target");
        expect(target).toMatchObject({ classId: "Enemy", destroyed: false });
        expect(await first.service.saveGame()).toMatchObject({ ok: true });
        // Saving empties nothing in the running game.
        expect(actor.getVariable("$target")).toBe(target);
        // Each variable is reported once, however often the game saves.
        expect(await first.service.saveGame()).toMatchObject({ ok: true });
        const enemy = "A save cannot name this Enemy, so no load finds it again: it was spawned during play and has no Save Game component.";
        expect(first.reports()).toEqual(["target", "weapon", "seen"].map((name) => `warning: The save holds the ${name} of Turret as empty. ${enemy}`));
      } finally { first.runtime.stop(); }
      const next = await level(actors(), [turret, enemy, guard, saver], storage);
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: true });
        const world = next.runtime.getWorld(), actor = world.findActor("turret")!;
        expect(actor.getVariable("$target")).toBeNull();
        expect(actor.getVariable("$weapon")).toBeNull();
        expect(actor.getVariable("$seen")).toEqual([null, world.getActors().find((entry) => entry.classId === "Guard"), actor]);
        expect(next.reports()).toEqual([]);
      } finally { next.runtime.stop(); }
    });

    it.each([
      ["the effect of Spawn Particles at Location", `ctx.spawnParticlesAtLocation("spark", { x: 0, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }, { x: 1, y: 1, z: 1 }, false)`],
      ["the effect of Spawn Particles Attached", `ctx.spawnParticlesAttached("spark", ctx.self, "", { x: 0, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }, false)`],
      ["a spawned actor that lost its Save Game component", `(() => { const guard = ctx.spawnActor("Guard"); ctx.registerSaveActor(guard, "guard"); ctx.removeComponent(guard.components.find((entry) => entry.classId === "SaveGameComponent")); return guard; })()`],
    ])("saves %s, which no load finds again, as empty in a variable that names it", async (_what, target) => {
      const storage = new MemoryStorage();
      const turret: CompiledScript = { ...beginning("Turret", ""), variables: [{ id: "m-target", name: "target", type: "Actor" }] };
      const scripts = [turret, { ...beginning("Guard", ""), ...actorSaving({}) }, beginning("Saver", `ctx.getAllActorsOfClass("Turret")[0].setVariable("$target", ${target});`)];
      const actors = () => [createActor("turret", "Turret", { classId: "Turret", ...actorSaving({ actorVariables: ["m-target"] }) }), createActor("saver", "Saver", { classId: "Saver" })];
      const first = await level(actors(), scripts, storage);
      try {
        expect(first.runtime.getWorld().findActor("turret")!.getVariable("$target")).toMatchObject({ destroyed: false });
        expect(await first.service.saveGame()).toMatchObject({ ok: true });
      } finally { first.runtime.stop(); }
      const next = await level(actors(), [turret, scripts[1]!, beginning("Saver", "")], storage);
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: true });
        expect(next.runtime.getWorld().findActor("turret")!.getVariable("$target")).toBeNull();
      } finally { next.runtime.stop(); }
    });

    it("says at Set Save why an Actor Reference field cannot name a spawned actor, and runs the rest of the event", async () => {
      const commands: CommandMessage[] = [];
      const area = createActor("area", "Area", { classId: "SceneStreamingActor", components: [{ id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "child", sceneName: "Child" } }] });
      const scene = { ...createDefaultScene(), actors: [createActor("saver", "Saver", { classId: "Saver" }), area] };
      scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene, playSceneGuid: "level",
        sceneLibrary: { child: { ...createDefaultScene(), actors: [createActor("door", "Door", { classId: "Door" })] } },
        sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("menu", "Menu", { classId: "Menu" })] } }, onCommand: (command) => commands.push(command) });
      const service = runtime.configureSaveGame({ projectId: "project", storage: new MemoryStorage(),
        definition: { id: "progress", schemaVersion: 1, fields: [{ id: "boss", name: "Boss", type: "actor", defaultValue: null }] } });
      const set = (spawn: string) => `const spawned = ${spawn}; ctx.setSaveField("boss", spawned, "actor", "single"); ctx.log("log", "After", ctx.self.classId);`;
      const label: CompiledScript = { ...beginning("Label", ""), parentClassId: "SceneLayerActor", ...actorSaving({}) };
      const menu: CompiledScript = { ...beginning("Menu", set(`ctx.spawnActor("Label")`)), parentClassId: "SceneLayerActor" };
      try {
        await runtime.loadScripts([beginning("Enemy", ""), { ...beginning("Guard", ""), ...actorSaving({}) }, label, menu,
          beginning("Saver", `${set(`ctx.spawnActor("Enemy")`)} { ${set(`ctx.beginDeferredSpawnActorAsync("Guard")`)} } { ${set(`ctx.spawnActor("Guard")`)} }`), beginning("Door", set(`ctx.spawnActor("Guard")`))]);
        await runtime.realizePlayWorld();
        runtime.start();
        runtime.tick();
        await runtime.loadSceneStream(runtime.getWorld().findActor("area")!);
        runtime.tick();
        const why = (classId: string, reason: string) => `A save cannot name this ${classId}, so no load finds it again: ${reason} The field keeps its value.`;
        expect(commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []).sort()).toEqual([
          why("Enemy", "it was spawned during play and has no Save Game component."),
          why("Guard", "it was spawned in a streamed Scene, whose actors are not saved."),
          why("Guard", "its spawn is not finished (Finish Deferred Spawn Actor)."),
          why("Label", "it was spawned in a Scene Layer, whose actors are not saved."),
        ].sort());
        expect(commands.flatMap((command) => command.type === "log" && command.category === "After" ? [command.message] : []).sort()).toEqual(["Door", "Menu", "Saver", "Saver", "Saver"]);
        // The Guard that the Saver spawned in the main Scene, in the same event.
        const { Boss } = service.getSaveData() as { Boss: string };
        expect(runtime.getWorld().getActors().find((actor) => actor.classId === "Guard" && Boss.startsWith("spawn:"))).toBeDefined();
      } finally { runtime.stop(); }
    });

    const bossField: SaveGameDefinition = { ...definition, fields: [...definition.fields, { id: "boss", name: "Boss", type: "actor", defaultValue: null }] };

    it("saves an Actor Reference field as empty whose actor lost its Save Game component since, and warns once, when it is written", async () => {
      const storage = new MemoryStorage();
      const scripts = [{ ...beginning("Guard", ""), ...actorSaving({}) }, beginning("Saver", `globalThis.__guard = ctx.spawnActor("Guard"); ctx.setSaveField("boss", globalThis.__guard, "actor", "single");`),
        { ...beginning("Saver", ""), assetGuid: "lose-asset", entryPoints: [{ name: "lose", event: "lose", isAsync: false }], source: `export function lose(ctx) { ctx.removeComponent(globalThis.__guard.components.find((entry) => entry.classId === "SaveGameComponent")); }` }];
      const first = await level([createActor("saver", "Saver", { classId: "Saver" })], scripts, storage, bossField);
      try {
        expect(first.service.getSaveData().Boss).toMatch(/^spawn:/);
        first.runtime.invokeScriptEvent("Saver", "lose", first.runtime.getWorld().findActor("saver")!, {});
        // A save that fails warns of nothing it would have left out.
        const write = storage.write.bind(storage);
        storage.write = async () => { throw new Error("The disk is full."); };
        expect(await first.service.saveGame()).toMatchObject({ ok: false });
        expect(first.reports()).toEqual([]);
        storage.write = write;
        for (let save = 0; save < 2; save++) expect(await first.service.saveGame()).toMatchObject({ ok: true });
        expect(first.reports()).toEqual(["warning: The save holds the field Boss as empty. A save cannot name this Guard, so no load finds it again: it was spawned during play and has no Save Game component."]);
      } finally { first.runtime.stop(); }
      const next = await level([createActor("saver", "Saver", { classId: "Saver" })], [scripts[0]!, beginning("Saver", "")], storage, bossField);
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: true });
        expect(next.service.getSaveData().Boss).toBeNull();
      } finally { next.runtime.stop(); }
    });

    it("names an actor in Set Save that got its Save Game component by Add Component in the same event", async () => {
      const { runtime, service, reports } = await level([createActor("saver", "Saver", { classId: "Saver" })], [beginning("Enemy", ""),
        beginning("Saver", `const enemy = ctx.spawnActor("Enemy"); ctx.addComponent(enemy, "SaveGameComponent"); ctx.setSaveField("boss", enemy, "actor", "single");`)], new MemoryStorage(), bossField);
      try {
        expect(reports()).toEqual([]);
        expect(service.getSaveData().Boss).toMatch(/^spawn:/);
        expect(await service.saveGame()).toMatchObject({ ok: true });
        const enemy = runtime.getWorld().getActors().find((actor) => actor.classId === "Enemy")!;
        enemy.transform.position.x = 50;
        expect(await service.loadGame()).toMatchObject({ ok: true });
        expect(reports()).toEqual([]);
      } finally { runtime.stop(); }
    });

    it("warns of nothing for a variable it saves whole after a save that failed beside an actor it leaves out", async () => {
      const turret: CompiledScript = { ...beginning("Turret", ""), variables: [{ id: "m-seen", name: "seen", type: "Actor", container: "array" }] };
      const { runtime, service, reports } = await level([createActor("turret", "Turret", { classId: "Turret", ...actorSaving({ actorVariables: ["m-seen"] }) })], [beginning("Enemy", ""), turret]);
      try {
        const actor = runtime.getWorld().findActor("turret")!;
        actor.setVariable("$seen", [runtime.spawnScriptedActor({ classId: "Enemy" }), Number.NaN]);
        expect(await service.saveGame()).toMatchObject({ ok: false });
        actor.setVariable("$seen", [actor]);
        expect(await service.saveGame()).toMatchObject({ ok: true });
        expect(reports().filter((line) => line.startsWith("warning: The save holds"))).toEqual([]);
      } finally { runtime.stop(); }
    });

    it("saves a child of a spawned actor without a Save Game component where it stands, without a parent", async () => {
      const storage = new MemoryStorage();
      const scripts = [beginning("Player", ""), beginning("Saver", `const player = ctx.spawnActor("Player"); ctx.attachActor(ctx.getAllActorsOfClass("Sword")[0], player);`)];
      const actors = () => [createActor("sword", "Sword", { classId: "Sword", transform: { position: [5, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, ...actorSaving({}) }), createActor("saver", "Saver", { classId: "Saver" })];
      const first = await level(actors(), [beginning("Sword", ""), ...scripts], storage);
      try {
        const sword = first.runtime.getWorld().findActor("sword")!;
        expect(sword.getVariable("parentId")).toEqual(expect.any(String));
        const player = first.runtime.getWorld().findActor(sword.getVariable("parentId") as string)!;
        Object.assign(player.transform.position, { x: 100 });
        Object.assign(player.transform.scale, { x: 2 });
        Object.assign(sword.transform.position, { x: 5, y: 1 });
        expect(await first.service.saveGame()).toMatchObject({ ok: true });
        expect(sword.getVariable("parentId")).toEqual(expect.any(String));
        expect(first.reports()).toEqual(["warning: The save holds Sword without its parent. A save cannot name this Player, so no load finds it again: it was spawned during play and has no Save Game component."]);
      } finally { first.runtime.stop(); }
      const next = await level(actors(), [beginning("Sword", ""), beginning("Saver", "")], storage);
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: true });
        const sword = next.runtime.getWorld().findActor("sword")!;
        expect(sword.getVariable("parentId")).toBeNull();
        expect(sword.transform.position).toMatchObject({ x: 110, y: 1, z: 0 });
        expect(sword.transform.scale.x).toBe(2);
      } finally { next.runtime.stop(); }
    });

    it("loads an actor that was on a bone of an actor the save holds at that actor's origin in a new session, off the bone", async () => {
      const storage = new MemoryStorage(), save = actorSaving({ transform: true });
      const actors = () => [createActor("rack", "Rack", { classId: "Rack", ...save }), createActor("shield", "Shield", { classId: "Shield", transform: { position: [70, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, ...save })];
      const first = await level(actors(), [beginning("Rack", ""), beginning("Shield", `ctx.attachToBone(ctx.self, ctx.getAllActorsOfClass("Rack")[0], "hook");`)], storage);
      try { expect(await first.service.saveGame()).toMatchObject({ ok: true }); } finally { first.runtime.stop(); }
      const next = await level(actors(), [beginning("Rack", ""), beginning("Shield", "")], storage);
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: true });
        const shield = next.runtime.getWorld().findActor("shield")!;
        expect([shield.getVariable("parentId"), { ...shield.transform.position }]).toEqual(["rack", { x: 0, y: 0, z: 0 }]);
        expect(next.commands.filter((command) => command.type === "attachToBone" && command.targetSlotId !== null)).toEqual([]);
      } finally { next.runtime.stop(); }
    });

    it("lets go of the bone that a loaded actor was attached to when the save holds it without that parent", async () => {
      const mesh = [{ id: "mesh", classId: "MeshComponent", properties: { meshKind: "box" } }] as SerializedComponent[];
      const { runtime, service, commands } = await level(
        [createActor("sword", "Sword", { classId: "Sword", ...actorSaving({}, mesh) }), createActor("shield", "Shield", { classId: "Sword", ...actorSaving({}, mesh) }), createActor("rack", "Rack", { components: mesh }), createActor("saver", "Saver", { classId: "Saver" })],
        [beginning("Sword", ""), { ...beginning("Player", ""), components: mesh }, beginning("Saver", `const [sword, shield] = ctx.getAllActorsOfClass("Sword");
          ctx.attachToBone(sword, ctx.spawnActor("Player"), "hand"); ctx.attachToBone(shield, ctx.getAllActorsOfClass("Actor").find((actor) => actor.guid === "rack"), "hook");`)]);
      try {
        const world = runtime.getWorld(), sword = world.findActor("sword")!, shield = world.findActor("shield")!;
        const attached = () => commands.flatMap((command) => command.type === "attachToBone" ? [[command.slotId, command.targetSlotId]] : []);
        const [[swordSlot, playerSlot], [shieldSlot]] = attached() as [[number, number], [number, number]];
        expect(playerSlot).toEqual(expect.any(Number));
        expect(await service.saveGame()).toMatchObject({ ok: true });
        expect(attached()).toHaveLength(2);
        expect(await service.loadGame()).toMatchObject({ ok: true });
        expect(sword.getVariable("parentId")).toBeNull();
        expect(attached().slice(2)).toEqual([[swordSlot, null]]);
        // One whose parent the save names keeps its place on the bone.
        expect(shield.getVariable("parentId")).toBe("rack");
        expect(shieldSlot).not.toBe(swordSlot);
      } finally { runtime.stop(); }
    });

    it("saves a child whose parent actor was destroyed, as an actor without a parent", async () => {
      const storage = new MemoryStorage();
      const actors = () => [createActor("crate", "Crate"),
        createActor("pickup", "Pickup", { parentId: "crate", ...actorSaving({}) })];
      const first = await level(actors(), [], storage);
      try {
        const world = first.runtime.getWorld();
        expect(world.findActor("pickup")!.getVariable("parentId")).toBe("crate");
        world.destroyActor("crate");
        world.flushPending();
        world.findActor("pickup")!.transform.position.x = 7;
        expect(await first.service.saveGame()).toMatchObject({ ok: true });
      } finally { first.runtime.stop(); }
      const next = await level(actors(), [], storage);
      try {
        expect(await next.service.loadGame()).toMatchObject({ ok: true });
        const pickup = next.runtime.getWorld().findActor("pickup")!;
        expect(pickup.getVariable("parentId")).toBeNull();
        expect(pickup.transform.position.x).toBe(7);
      } finally { next.runtime.stop(); }
    });

    it("streams a Scene whose actor has a Save Game component, and saves without that actor", async () => {
      const storage = new MemoryStorage();
      const commands: CommandMessage[] = [];
      const coin = createActor("coin", "Coin", { classId: "Coin", ...actorSaving({}) });
      const host = createActor("area", "Area", { classId: "SceneStreamingActor",
        components: [{ id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "child", sceneName: "Child" } }] });
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: { ...createDefaultScene(), actors: [host, structuredClone(coin)] },
        playSceneGuid: "level", sceneLibrary: { child: { ...createDefaultScene(), actors: [coin] } }, onCommand: (command) => commands.push(command) });
      const service = runtime.configureSaveGame({ projectId: "project", definition, storage });
      try {
        await runtime.loadScripts([beginning("Coin", "")]);
        await runtime.realizePlayWorld();
        runtime.start();
        const area = runtime.getWorld().findActor("area")!;
        await runtime.loadSceneStream(area);
        expect(runtime.getSceneState(area)).toBe("Loaded");
        const coins = runtime.getWorld().getActors().filter((actor) => actor.classId === "Coin");
        expect(coins).toHaveLength(2);
        expect(await service.saveGame()).toMatchObject({ ok: true });
        expect([...storage.files.values()][0]!.split('"classId":"Coin"')).toHaveLength(2);
        for (const actor of coins) actor.transform.position.x = 5;
        expect(await service.loadGame()).toMatchObject({ ok: true });
        expect(coins.map((actor) => [actor.guid === "coin", actor.transform.position.x]).sort()).toEqual([[false, 5], [true, 0]]);
        // Asking for it by name is still refused.
        expect(() => runtime.registerSaveActor(coins.find((actor) => actor.guid !== "coin")!, "streamed-coin")).toThrow("main world scene");
      } finally { runtime.stop(); }
    });

    it("loads a level holding a value no save can store, and says so when the game saves", async () => {
      const probe: CompiledScript = { ...beginning("Probe", ""), variables: [{ id: "m-range", name: "range", type: "float", defaultValue: Number.POSITIVE_INFINITY }] };
      const { runtime, service } = await level([createActor("probe", "Probe", { classId: "Probe", ...actorSaving({ actorVariables: ["m-range"] }) })], [probe]);
      try {
        expect(runtime.getWorld().findActor("probe")!.getVariable("$range")).toBe(Number.POSITIVE_INFINITY);
        expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
      } finally { runtime.stop(); }
    });
  });

  describe("where a restored actor's motion stands", () => {
    const bodyOf = (motion: Record<string, unknown>): SerializedComponent[] => [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 0, linearDamping: 0, angularDamping: 0, ...motion } },
      { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } },
    ];
    const saving = (properties: Record<string, unknown> = {}): SerializedComponent => ({ id: "save", classId: "SaveGameComponent", properties });
    async function moving() {
      const at = (x: number) => ({ position: [x, 50, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "level", playScene: { ...createDefaultScene(), actors: [
        createActor("crate", "Crate", { transform: at(0), components: [saving(), ...bodyOf({})] }),
        createActor("faller", "Faller", { transform: at(20), components: [saving(), { id: "movement", classId: "MovementComponent", properties: {} }] }),
        createActor("unsaved", "Unsaved", { transform: at(40), components: bodyOf({}) }),
        createActor("unplaced", "Unplaced", { transform: at(60), components: [saving({ saveTransform: false }), ...bodyOf({})] }),
      ] } });
      const service = runtime.configureSaveGame({ projectId: "project", definition, storage: new MemoryStorage() });
      await runtime.realizePlayWorld();
      runtime.start();
      const actor = (id: string) => runtime.getWorld().findActor(id)!;
      const speed = (id: string) => runtime.getPhysicsSync()!.actorBodyVelocity(id)!;
      const fall = () => actor("faller").components.find((component) => component.classId === "MovementComponent")!.getVariable("velocity") as { y: number };
      const push = () => {
        for (const id of ["crate", "unsaved", "unplaced"]) {
          runtime.getPhysicsSync()!.setActorLinearVelocity(id, { x: 0, y: 0, z: 4 });
          runtime.getPhysicsSync()!.setActorAngularVelocity(id, { x: 0, y: 2, z: 0 });
        }
        for (let index = 0; index < 20; index++) runtime.tick();
      };
      return { runtime, service, actor, speed, fall, push };
    }

    it.each(["loadGame", "newGame"] as const)("%s puts bodies and Movement at rest, and leaves the actors it does not place moving", async (operation) => {
      const { runtime, service, actor, speed, fall, push } = await moving();
      try {
        expect(await service.saveGame()).toMatchObject({ ok: true });
        push();
        expect(fall().y).toBeLessThan(-1);
        expect(speed("crate").linear.z).toBeCloseTo(4);
        expect(await service[operation]()).toMatchObject({ ok: true });
        expect(actor("crate").transform.position.z).toBeCloseTo(0);
        expect(speed("crate")).toMatchObject({ linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } });
        expect(actor("faller").transform.position.y).toBeCloseTo(50);
        expect(fall()).toEqual({ x: 0, y: 0, z: 0 });
        for (const id of ["unsaved", "unplaced"]) expect(speed(id).linear.z).toBeCloseTo(4);
      } finally { runtime.stop(); }
    });
  });

  it("keeps a Map in a Structure field through Set Save, a save and a load", async () => {
    const storage = new MemoryStorage();
    const inventory: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [
      { id: "f-bag", name: "Bag", type: "struct", structId: "bag", defaultValue: { Counts: [{ key: "rope", value: 1 }], Pouches: [] } },
    ] };
    const field = (id: string, name: string, extra: Record<string, unknown>) => ({ id, name, typeId: "int", ...extra });
    const dataAssets: DataAssetCatalogEntry[] = [
      { guid: "bag", name: "Bag", type: "Structure", payload: { fields: [
        field("s-counts", "Counts", { container: "map", keyTypeId: "string" }),
        field("s-pouches", "Pouches", { typeId: "struct", typeClassId: "pouch", container: "array" }),
      ] } },
      { guid: "pouch", name: "Pouch", type: "Structure", payload: { fields: [field("p-slots", "Slots", { container: "map", keyTypeId: "int" })] } },
    ];
    const keeper: CompiledScript = { assetGuid: "keeper-asset", classId: "Keeper", parentClassId: "Actor", anchors: [],
      entryPoints: [{ name: "read", event: "Read", isAsync: false }, { name: "write", event: "Write", isAsync: false }],
      source: `export function read(ctx) { ctx.self.setVariable("$bag", ctx.getSaveField("f-bag", "struct", "single")); }
        export function write(ctx) { ctx.setSaveField("f-bag", { Counts: new Map([["apple", 2]]), Pouches: [{ Slots: new Map([[3, 4]]) }] }, "struct", "single"); }` };
    const start = async () => {
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: { ...createDefaultScene(), actors: [createActor("keeper", "Keeper", { classId: "Keeper" })] },
        playSceneGuid: "level", dataAssets, onCommand: (command) => commands.push(command) });
      const service = runtime.configureSaveGame({ projectId: "project", definition: inventory, storage });
      await runtime.loadScripts([keeper]);
      await runtime.realizePlayWorld();
      runtime.start();
      const run = (event: string) => { const actor = runtime.getWorld().findActor("keeper")!; runtime.invokeScriptEvent("Keeper", event, actor); return actor.getVariable("$bag"); };
      return { runtime, service, run, errors: () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []) };
    };
    const written = { Counts: new Map([["apple", 2]]), Pouches: [{ Slots: new Map([[3, 4]]) }] };
    const first = await start();
    try {
      expect(first.run("Read")).toEqual({ Counts: new Map([["rope", 1]]), Pouches: [] });
      first.run("Write");
      expect(first.errors()).toEqual([]);
      expect(first.run("Read")).toEqual(written);
      expect(await first.service.saveGame()).toMatchObject({ ok: true });
    } finally { first.runtime.stop(); }
    const next = await start();
    try {
      expect(await next.service.loadGame()).toMatchObject({ ok: true });
      expect(next.run("Read")).toEqual(written);
      expect(next.errors()).toEqual([]);
    } finally { next.runtime.stop(); }
  });

  it("lists, deletes and resets saves through the nodes, each reporting what it found", async () => {
    const registry = createDefaultNodeRegistry(), commands: CommandMessage[] = [];
    const coins = { fieldId: "coins", fieldName: "coins", typeId: "int" };
    const nodes = [graphNode(registry, "begin", "flow.event.beginPlay")], edges: LogicGraph["edges"] = [];
    let last: [string, string] = ["begin", "execOut"];
    const then = (node: ReturnType<typeof graphNode>, out = "execOut") => { nodes.push(node); edges.push(wire(...last, node.id, "execIn")); last = [node.id, out]; };
    const read = (id: string, from: string, pin: string) => { then(graphNode(registry, id, "debug.log", { category: "Saves" })); edges.push(wire(from, pin, id, "message")); };
    const names = (id: string, from: string) => {
      then(graphNode(registry, id, "debug.executeScript", { inputs: [{ name: "saves", type: { kind: "wildcard" } }], outputs: [],
        body: 'ctx.log("log", "Saves", saves.map((save) => save.slot + ":" + save.status).join(","));' }));
      edges.push(wire(from, "value", id, "in_saves"));
    };
    then(graphNode(registry, "set", "saveGame.setField", { ...coins, "default:value": 5 }));
    for (const slot of ["b", "a"]) then(graphNode(registry, `save-${slot}`, "saveGame.saveGame", { "default:slot": slot }), "completed");
    then(graphNode(registry, "list", "saveGame.listSaves"), "completed");
    names("listed", "list");
    then(graphNode(registry, "delete", "saveGame.deleteSave", { "default:slot": "b" }), "completed");
    then(graphNode(registry, "listAgain", "saveGame.listSaves"), "completed");
    names("listedAgain", "listAgain");
    then(graphNode(registry, "new", "saveGame.newGame"), "completed");
    nodes.push(graphNode(registry, "coins", "saveGame.getField", coins));
    read("reset", "coins", "value");
    then(graphNode(registry, "load", "saveGame.loadGame", { "default:slot": "b" }), "failed");
    read("missing", "load", "errorCode");
    const saver = compileClassScript({ registry, classId: "Saver", graph: { id: "event-graph", kind: "event", nodes, edges } });
    const { runtime } = await boot(new MemoryStorage(), { scripts: [saver], fieldsOnly: true, onCommand: (command) => commands.push(command) });
    try {
      runtime.spawnScriptedActor({ classId: "Saver" });
      const saves = () => commands.flatMap((command) => command.type === "log" && command.category === "Saves" ? [command.message] : []);
      await vi.waitFor(() => { runtime.tick(); expect(saves()).toEqual(["a:ok,b:ok", "a:ok", "0", "missing"]); });
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally { runtime.stop(); }
  });

  describe("Set Save Field", () => {
    const registry = createDefaultNodeRegistry();
    const coins: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [{ id: "coins", name: "Coins", type: "int", defaultValue: 0 }] };
    /** Begin Play runs `steps` in order: each is [node, exec in, exec out]. */
    async function play(steps: Array<[ReturnType<typeof graphNode>, string?, string?]>) {
      const nodes = [graphNode(registry, "begin", "flow.event.beginPlay"), ...steps.map(([node]) => node)];
      const edges = steps.map(([node, execIn = "execIn"], index) => {
        const [previous, , previousOut = "execOut"] = index === 0 ? [nodes[0]!] : steps[index - 1]!;
        return wire(previous.id, previousOut, node.id, execIn);
      });
      const script = compileClassScript({ registry, classId: "Saver", graph: { id: "event-graph", kind: "event", nodes, edges } as LogicGraph });
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: { ...createDefaultScene(), actors: [createActor("saver", "Saver", { classId: "Saver" })] },
        playSceneGuid: "level", onCommand: (command) => commands.push(command) });
      const service = runtime.configureSaveGame({ projectId: "project", definition: coins, storage: new MemoryStorage() });
      await runtime.loadScripts([script]);
      await runtime.realizePlayWorld();
      runtime.start();
      for (let index = 0; index < 3; index++) { runtime.tick(); for (let turn = 0; turn < 12; turn++) await Promise.resolve(); }
      runtime.stop();
      return {
        service,
        logs: (category: string) => commands.flatMap((command) => command.type === "log" && command.category === category ? [command.message] : []),
        diagnostics: () => commands.flatMap((command) => command.type === "diagnostic" ? [[command.severity, command.nodeId, command.message]] : []),
      };
    }

    it("refuses a value its field cannot hold with an error at the node, keeps the field, and runs the rest of the event", async () => {
      // A by-id node typed String names the Int field Coins: the value reaches the field unconverted.
      const session = await play([
        [graphNode(registry, "set5", "saveGame.setField", { fieldId: "coins", fieldName: "Coins", typeId: "int", "default:value": 5 })],
        [graphNode(registry, "badSet", "saveGame.setField", { typeId: "string", "default:fieldId": "coins", "default:value": "lots" })],
        [graphNode(registry, "after", "debug.log", { category: "After", "default:message": "after" })],
      ]);
      expect(session.logs("After")).toEqual(["after"]);
      expect(session.service.getSaveData()).toEqual({ Coins: 5 });
      expect(session.diagnostics()).toEqual([["error", "badSet", expect.stringContaining("Coins")]]);
    });

    it("saves every world transform a graph reads, each a plain object as the saves, comparisons and prints of scripts expect", async () => {
      const at = (position: [number, number, number], scale: [number, number, number]) => ({ position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale });
      const place = { x: 120, y: 0, z: 0 }, size = { x: 2, y: 2, z: 2 }, turn = { pitch: 0, yaw: 0, roll: 0 };
      // The actor is attached and the component offset in it, so each value is composed and none is the actor's own.
      const reads = [
        ["transform.getWorldLocation", "vec3", place], ["transform.getWorldRotation", "rotator", turn], ["transform.getWorldScale", "vec3", size],
        ["transform.getComponentWorldLocation", "vec3", { x: 130, y: 0, z: 0 }], ["transform.getComponentWorldRotation", "rotator", turn],
        ["transform.getComponentWorldScale", "vec3", size],
        ["transform.getComponentWorldTransform", "transform", { position: { x: 130, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: size }],
      ] as const;
      const nine = { x: 9, y: 9, z: 9 };
      const unset = { vec3: nine, rotator: { pitch: 9, yaw: 9, roll: 9 }, transform: { position: nine, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: nine } };
      const nodes = [graphNode(registry, "begin", "flow.event.beginPlay"), graphNode(registry, "box", "component.getNamed", { componentClassId: "MeshComponent", implicitSelf: true })];
      const edges: ReturnType<typeof wire>[] = [];
      let previous = "begin";
      reads.forEach(([typeId, type], index) => {
        nodes.push(graphNode(registry, `read${index}`, typeId),
          graphNode(registry, `keep${index}`, "variables.set", { variableName: `value${index}`, typeId: type, implicitSelf: true }),
          graphNode(registry, `save${index}`, "saveGame.setField", { fieldId: `f${index}`, fieldName: `f${index}`, typeId: type }));
        if (typeId.includes("Component")) edges.push(wire("box", "out", `read${index}`, "target"));
        for (const step of [`keep${index}`, `save${index}`]) {
          edges.push(wire(previous, "execOut", step, "execIn"), wire(`read${index}`, "out", step, "value"));
          previous = step;
        }
      });
      const script = compileClassScript({ registry, classId: "Saver", graph: { id: "event-graph", kind: "event", nodes, edges } as LogicGraph });
      const scene = { ...createDefaultScene(), actors: [
        createActor("parent", "Parent", { transform: at([100, 0, 0], [2, 2, 2]) }),
        createActor("saver", "Saver", { classId: "Saver", parentId: "parent", transform: at([10, 0, 0], [1, 1, 1]),
          components: [{ id: "box", classId: "MeshComponent", properties: {}, transform: at([5, 0, 0], [1, 1, 1]) }] }),
      ] };
      const problems: string[] = [];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene, playSceneGuid: "level",
        onCommand: (command) => { if (command.type === "diagnostic") problems.push(command.message); } });
      const service = runtime.configureSaveGame({ projectId: "project", storage: new MemoryStorage(),
        definition: { id: "progress", schemaVersion: 1, fields: reads.map(([, type], index) => ({ id: `f${index}`, name: `f${index}`, type: type === "vec3" ? "vector3" as const : type, defaultValue: unset[type] })) } });
      try {
        await runtime.loadScripts([script]);
        await runtime.realizePlayWorld();
        runtime.start();
        runtime.tick();
        const saver = runtime.getWorld().findActor("saver")!;
        reads.forEach(([typeId, , expected], index) => {
          const value = saver.getVariable(`$value${index}`) as Record<string, unknown>;
          expect(value, typeId).toEqual(expected);
          // `toEqual` takes a class instance for the object it looks like.
          for (const part of [value, ...Object.values(value).filter((entry) => typeof entry === "object")]) expect(Object.getPrototypeOf(part), typeId).toBe(Object.prototype);
        });
        expect(problems).toEqual([]);
        expect(service.getSaveData()).toEqual(Object.fromEntries(reads.map(([, , expected], index) => [`f${index}`, expected])));
      } finally { runtime.stop(); }
    });
  });
});
