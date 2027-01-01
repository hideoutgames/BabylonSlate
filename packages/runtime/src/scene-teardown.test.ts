import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { sceneLayerAssetClassId } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import type { CompiledScript } from "./script-host";

function scene(count = 80) {
  return { ...createDefaultScene(), name: "World", actors: Array.from({ length: count }, (_, i) =>
    createActor(`actor-${i}`, `Actor ${i}`, { components: [createMeshComponent(`mesh-${i}`, "box")] })) };
}

function chunkGate() {
  let held = false;
  let release: (() => void) | null = null;
  return {
    stepsPerYield: 32,
    yieldControl: () => held ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve(),
    hold() { held = true; },
    async suspended() { await vi.waitFor(() => expect(release).not.toBeNull()); },
    open() { held = false; release?.(); release = null; },
  };
}

describe("runtime departing Scene loading", () => {
  it("paints before exit/removal, yields departing objects, and keeps Game Instance ticking with global layers retained", async () => {
    const chunks = chunkGate();
    const document = scene();
    const layerDocument = createDefaultSceneLayer();
    layerDocument.actors = [createActor("global", "Global", { classId: "SceneLayerActor" })];
    const commands: CommandMessage[] = [];
    const runtime: RuntimeDriver = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: document, playSceneGuid: "world", sceneLayerLibrary: { global: layerDocument },
      cooperativeSceneLoading: chunks, deferSceneLoadingPaint: true,
      onCommand(command) { commands.push(command); if (command.type === "sceneLoading" && command.sceneLoadId === 1) runtime.notifySceneLoadingPainted("world", 1); },
    });
    try {
      await runtime.realizePlayWorld();
      runtime.start();
      const world = runtime.getWorld();
      const globalLayer = runtime.createSceneLayer("global")!;
      const layerLoading = commands.find((command) => command.type === "sceneLayerLoading" && command.layerId === globalLayer.guid);
      if (layerLoading?.type !== "sceneLayerLoading") throw new Error("Missing layer loading identity");
      runtime.notifySceneLayerLoadingPainted(globalLayer.guid, layerLoading.layerLoadId);
      const globalGuid = globalLayer.guid + ":global";
      await vi.waitFor(() => expect(world.findActor(globalGuid)).toBeDefined());
      const globalActor = world.findActor(globalGuid)!;
      const previous = [...world.getActors()].filter((actor) => !actor.sceneLayerId);
      const exit = vi.spyOn(world, "exitActiveScene");
      const actorTick = vi.spyOn(previous[0]!, "callOnTick");
      const gameTick = vi.fn();
      world.setGameInstance(world.createGameInstance({ classId: "GameInstance", hooks: { onTick: gameTick } }));
      commands.length = 0;
      chunks.hold();
      runtime.executeConsoleCommand("changescene world");
      const loading = runtime.realizePlayWorld();
      await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneLoading" && command.sceneLoadId === 2)).toBe(true));
      expect(exit).not.toHaveBeenCalled();
      expect(previous.every((actor) => !actor.destroyed)).toBe(true);
      expect(commands.some((command) => command.type === "despawn")).toBe(false);
      runtime.tick();
      expect(gameTick).toHaveBeenCalledOnce();
      expect(actorTick).not.toHaveBeenCalled();
      runtime.notifySceneLoadingPainted("world", 2);
      await chunks.suspended();
      const removed = previous.filter((actor) => actor.destroyed).length;
      expect(removed).toBeGreaterThan(0);
      expect(removed).toBeLessThan(previous.length);
      expect(commands.some((command) => command.type === "activeScene")).toBe(false);
      runtime.tick();
      expect(gameTick).toHaveBeenCalledTimes(2);
      chunks.open();
      await loading;
      const activation = commands.findIndex((command) => command.type === "activeScene");
      expect(commands.filter((command) => command.type === "despawn")).toHaveLength(80);
      expect(commands.slice(activation).some((command) => command.type === "despawn")).toBe(false);
      expect(world.findActor(globalGuid)).toBe(globalActor);
      expect(world.findSceneLayer(globalLayer.guid)).toBe(globalLayer);
    } finally { chunks.open(); runtime.stop(); }
  });

  it("ignores a cancelled same-guid paint acknowledgment and follows the replacement without leaking departing actors", async () => {
    const commands: CommandMessage[] = [];
    const runtime: RuntimeDriver = createInProcessRuntime({ seed: 1, playScene: scene(2), playSceneGuid: "world", cooperativeSceneLoading: true, deferSceneLoadingPaint: true,
      onCommand(command) { commands.push(command); if (command.type === "sceneLoading" && command.sceneLoadId === 1) runtime.notifySceneLoadingPainted("world", 1); },
    });
    try {
      await runtime.realizePlayWorld();
      const old = runtime.getWorld().getActors()[0]!;
      runtime.executeConsoleCommand("changescene world");
      const loading = runtime.realizePlayWorld();
      await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneLoading" && command.sceneLoadId === 2)).toBe(true));
      runtime.executeConsoleCommand("changescene world");
      await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneLoading" && command.sceneLoadId === 3)).toBe(true));
      runtime.notifySceneLoadingPainted("world", 2);
      await Promise.resolve();
      expect(old.destroyed).toBe(false);
      runtime.notifySceneLoadingPainted("world", 3);
      await loading;
      expect(old.destroyed).toBe(true);
      expect(runtime.getWorld().getActors()).toHaveLength(2);
      expect(commands.filter((command) => command.type === "sceneRealized").map((command) => command.sceneLoadId)).toEqual([1, 3]);
    } finally { runtime.stop(); }
  });

  it("Stop cancels a held paint without allowing a late host acknowledgment to restart realization", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, playScene: scene(2), playSceneGuid: "world", cooperativeSceneLoading: true, deferSceneLoadingPaint: true, onCommand: (command) => commands.push(command) });
    // The first Scene departs from nothing and realizes without a paint.
    await runtime.realizePlayWorld();
    expect(commands.some((command) => command.type === "sceneLoading")).toBe(false);
    runtime.executeConsoleCommand("changescene world");
    const loading = Promise.resolve(runtime.realizePlayWorld());
    const rejected = expect(loading).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneLoading" && command.sceneLoadId === 2)).toBe(true));
    runtime.stop();
    await rejected;
    runtime.notifySceneLoadingPainted("world", 2);
    await Promise.resolve();
    expect(commands.some((command) => (command.type === "activeScene" || command.type === "sceneRealized") && command.sceneLoadId === 2)).toBe(false);
    expect(runtime.getWorld().getActors()).toHaveLength(0);
  });

  it("Stop retires the remaining owned objects while outgoing teardown is suspended", async () => {
    const chunks = chunkGate();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, playScene: scene(), playSceneGuid: "world", cooperativeSceneLoading: chunks, onCommand: (command) => commands.push(command) });
    try {
      await runtime.realizePlayWorld();
      const departing = [...runtime.getWorld().getActors()];
      chunks.hold();
      runtime.executeConsoleCommand("changescene world");
      const rejected = expect(runtime.realizePlayWorld()).rejects.toMatchObject({ name: "AbortError" });
      await chunks.suspended();
      expect(departing.some((actor) => actor.destroyed)).toBe(true);
      expect(departing.some((actor) => !actor.destroyed)).toBe(true);
      runtime.stop();
      await rejected;
      chunks.open();
      await Promise.resolve();
      expect(departing.every((actor) => actor.destroyed)).toBe(true);
      expect(runtime.getWorld().getActors()).toHaveLength(0);
      expect(commands.some((command) => (command.type === "activeScene" || command.type === "sceneRealized") && command.sceneLoadId === 2)).toBe(false);
    } finally { chunks.open(); runtime.stop(); }
  });

  it.each([false, true])("keeps what departing actors spawn as they die out of the next Scene (cooperative %s)", async (cooperativeSceneLoading) => {
    const actorClass = (classId: string, event: string, body: string, parentClassId = "Actor"): CompiledScript => ({ assetGuid: classId, classId, parentClassId, anchors: [],
      source: `export function run(ctx) { ${body} }`, entryPoints: [{ name: "run", event, isAsync: false }] });
    const layerDocument = { ...createDefaultSceneLayer(), actors: [createActor("bar", "Bar", { classId: "Bar" })] };
    const first = { ...createDefaultScene(), name: "First", actors: [
      createActor("enemy", "Enemy", { classId: "Enemy" }), createActor("other", "Other", { classId: "Enemy" }), createActor("late", "Late", { classId: "Late" })] };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, cooperativeSceneLoading, playScene: first, playSceneGuid: "first",
      sceneLibrary: { next: { ...createDefaultScene(), name: "Next", actors: [createActor("door", "Door"), createActor("guard", "Guard", { classId: "Enemy" })] } },
      sceneLayerLibrary: { hud: layerDocument }, onCommand: (command) => commands.push(command) });
    try {
      // Boom spawns another as it dies, which no sweep would ever finish.
      await runtime.loadScripts([
        actorClass("Boom", "onDestroyed", "ctx.spawnActor('Boom');"),
        actorClass("Enemy", "onDestroyed", "const boom = ctx.spawnActor('Boom'); ctx.log('log', 'Script', boom ? 'boom' : 'none');"),
        { assetGuid: "Late", classId: "Late", parentClassId: "Actor", anchors: [],
          source: `export async function begin(ctx) { ctx.$setVariable("waiting", await ctx.beginDeferredSpawnActorAsync("Boom")); }
            export function end(ctx) { ctx.finishDeferredSpawnActor(ctx.$getVariable("waiting")); }`,
          entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }, { name: "end", event: "onDestroyed", isAsync: false }] },
        actorClass("Bar", "onDestroyed", "ctx.spawnActor('Boom');", "SceneLayerActor"),
      ]);
      await runtime.realizePlayWorld();
      runtime.start();
      const world = runtime.getWorld();
      const hud = runtime.createSceneLayer("hud")!;
      await vi.waitFor(() => { runtime.tick(); expect(world.getActors().some((actor) => actor.classId === "Bar")).toBe(true); });
      const booms = () => world.getActors().filter((actor) => actor.classId === "Boom").length;
      // In play a death effect appears.
      world.destroyActorInstance(world.findActor("other")!);
      runtime.tick();
      expect(booms()).toBe(1);
      const waiting = world.findActor("late")!.getVariable("waiting");
      expect(waiting).toMatchObject({ classId: "Boom", destroyed: false });
      commands.length = 0;
      await runtime.changeSceneAsync("next");
      runtime.tick();
      expect(world.getActors().map((actor) => actor.classId).sort()).toEqual(["Actor", "Bar", "Enemy"]);
      expect(world.findSceneLayer(hud.guid)).toBe(hud);
      expect(waiting).toMatchObject({ destroyed: true });
      const logs = commands.flatMap((command) => command.type === "log" ? [`${command.severity} ${command.message}`] : []);
      expect(logs).toEqual(["log none"]);
      // The next Scene's own actors, and a layer that stayed, spawn as before.
      world.destroyActorInstance(world.findActor("guard")!);
      runtime.tick();
      expect(booms()).toBe(1);
      world.destroyActorInstance(world.getActors().find((actor) => actor.classId === "Bar")!);
      runtime.tick();
      expect(booms()).toBe(2);
    } finally { runtime.stop(); }
  });

  it("stops a departing Scene's layers before their actors go, runs their On Destroyed, and keeps a global layer running", async () => {
    const script = (classId: string, parentClassId: string, body: string, assetGuid = classId): CompiledScript => ({ assetGuid, classId, parentClassId, anchors: [],
      source: `export function tick(ctx) { ${body} }
        export function end(ctx) { ctx.log("log", "Script", "${classId} destroyed"); }`,
      entryPoints: [{ name: "tick", event: "onTick", isAsync: false }, { name: "end", event: "onDestroyed", isAsync: false }] });
    const say = (line: string) => `ctx.log("log", "Script", "${line}");`;
    const layer = (...classIds: string[]) => ({ ...createDefaultSceneLayer(), actors: classIds.map((classId) => createActor(classId, classId, { classId })) });
    const first = { ...createDefaultScene(), name: "First", actors: [createActor("prop", "Prop")] };
    first.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
    const resumes: Array<() => void> = [];
    let hold = false;
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: first, playSceneGuid: "first",
      sceneLibrary: { next: { ...createDefaultScene(), name: "Next" } }, sceneLayerLibrary: { hud: layer("Stick", "Badge"), pause: layer("Clock") },
      // One object a step, so ticks fall between the actors a departing layer loses.
      cooperativeSceneLoading: { stepsPerYield: 1, yieldControl: () => hold ? new Promise<void>((resolve) => { resumes.push(resolve); }) : Promise.resolve() },
      onCommand: (command) => commands.push(command) });
    const take = () => commands.splice(0).flatMap((command) => command.type === "log" && command.category === "Script" ? [command.message] : []);
    try {
      await runtime.loadScripts([script(sceneLayerAssetClassId("hud"), "SceneLayer", say("hud"), "hud"), script("Stick", "SceneLayerActor", say("stick")),
        script("Badge", "SceneLayerActor", say("badge")), script("Clock", "SceneLayerActor", say("clock"))]);
      await runtime.realizePlayWorld();
      runtime.start();
      runtime.createSceneLayer("pause");
      await vi.waitFor(() => { take(); runtime.tick(); expect(take().sort()).toEqual(["badge", "clock", "hud", "stick"]); });
      hold = true;
      const change = runtime.changeSceneAsync("next");
      const world = runtime.getWorld(), hud = () => world.getSceneLayers().some((entry) => entry.assetGuid === "hud");
      // Tick after every single removal until the layer itself has gone.
      const heard: string[] = [], ended: string[] = [];
      let partly = 0;
      while (hud()) {
        await vi.waitFor(() => expect(resumes.length).toBeGreaterThan(0));
        const left = world.getActors().filter((actor) => actor.classId === "Stick" || actor.classId === "Badge").length;
        if (left < 2 && hud()) partly++;
        ended.push(...take());
        runtime.tick();
        heard.push(...take());
        resumes.shift()!();
        await Promise.resolve();
      }
      expect(partly).toBeGreaterThan(0);
      expect(new Set(heard)).toEqual(new Set(["clock"]));
      hold = false;
      for (const resume of resumes.splice(0)) resume();
      await change;
      ended.push(...take());
      expect(ended.filter((line) => line.endsWith("destroyed")).sort()).toEqual(["Badge destroyed", "Stick destroyed", "SceneLayer:hud destroyed"].sort());
      runtime.tick();
      expect(take()).toEqual(["clock"]);
    } finally { hold = false; for (const resume of resumes.splice(0)) resume(); runtime.stop(); }
  });

  it("fails a missing host paint at the deadline without reporting the Scene ready", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, playScene: scene(2), playSceneGuid: "world", cooperativeSceneLoading: true, deferSceneLoadingPaint: true, onCommand: (command) => commands.push(command) });
    try {
      await runtime.realizePlayWorld();
      vi.useFakeTimers();
      runtime.executeConsoleCommand("changescene world");
      const loading = Promise.resolve(runtime.realizePlayWorld());
      const rejected = expect(loading).rejects.toThrow("loading deadline");
      await vi.advanceTimersByTimeAsync(30_000);
      await rejected;
      expect(commands.some((command) => command.type === "sceneLoadFailed" && command.sceneLoadId === 2)).toBe(true);
      expect(commands.some((command) => (command.type === "activeScene" || command.type === "sceneRealized") && command.sceneLoadId === 2)).toBe(false);
      runtime.notifySceneLoadingPainted("world", 2);
      await expect(runtime.realizePlayWorld()).rejects.toThrow("loading deadline");
    } finally { runtime.stop(); vi.useRealTimers(); }
  });
});
