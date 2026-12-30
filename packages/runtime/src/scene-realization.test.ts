import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent } from "@haptic/core";
import { readSnapshotHeader, snapshotFloatCount, type CommandMessage } from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import { createInProcessRuntime } from "./driver";
import type { RuntimeSceneSource } from "./scene-source";
import type { CompiledScript } from "./script-host";

function controlledYields() {
  let automatic = false;
  const pending: Array<() => void> = [];
  return {
    stepsPerYield: 32,
    yieldControl: (signal: AbortSignal) => automatic ? Promise.resolve() : new Promise<void>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      pending.push(() => { signal.removeEventListener("abort", abort); resolve(); });
    }),
    async next() {
      await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0));
      pending.shift()!();
      await Promise.resolve();
    },
    release() {
      automatic = true;
      for (const resolve of pending.splice(0)) resolve();
    },
  };
}

/**
 * A Tick script for the actors whose `callOnTick` the tests spy on: the World
 * skips an actor without a Tick hook before its admission check, so only a
 * hooked actor's `callOnTick` shows whether admission let it tick.
 */
const ticker: CompiledScript = { assetGuid: "ticker-script", classId: "Ticker", parentClassId: "Actor", anchors: [],
  source: `export function tick(ctx) { ctx.self.setVariable("ticked", true); }`,
  entryPoints: [{ name: "tick", event: "onTick", isAsync: false }] };

function largeScene(count = 80, classId?: string) {
  return {
    ...createDefaultScene(),
    name: "Large",
    actors: Array.from({ length: count }, (_, index) => createActor(`actor-${index}`, `Actor ${index}`, {
      ...(classId ? { classId } : {}),
      parentId: index === 0 ? "actor-79" : null,
      transform: { position: [index === 0 ? 2 : 10, 3, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [createMeshComponent(`mesh-${index}`, "box")],
    })),
  };
}

function makeRuntime(options: Parameters<typeof createInProcessRuntime>[0]) {
  return createInProcessRuntime({ preferSoftwarePhysics: true, ...options });
}

describe("cooperative runtime scene realization", () => {
  it("ticks Game Instance while partial actor work is suspended, then publishes parented poses before ready", async () => {
    const chunks = controlledYields();
    const commands: CommandMessage[] = [];
    const runtime = makeRuntime({ seed: 1, playScene: largeScene(80, "Ticker"), playSceneGuid: "large", cooperativeSceneLoading: chunks, deferSceneModelsReady: true, onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([ticker]);
    runtime.beginPlayLoading();
    const loading = runtime.realizePlayWorld();
    try {
      while (runtime.getWorld().getActors().length === 0) await chunks.next();
      const actor = runtime.getWorld().getActors()[0]!;
      const actorTick = vi.spyOn(actor, "callOnTick");
      const physicsStep = vi.spyOn(runtime.getPhysicsSync()!, "step");
      const before = runtime.getWorld().gameInstance!.getVariable("ticks");
      runtime.tick();
      runtime.tick();
      expect(runtime.getWorld().gameInstance!.getVariable("ticks")).toBe(Number(before) + 2);
      expect(actorTick).not.toHaveBeenCalled();
      expect(physicsStep).not.toHaveBeenCalled();
      expect(commands.some((command) => command.type === "sceneRealized")).toBe(false);
      const snapshot = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
      expect(runtime.copySnapshot(snapshot)).toBe(false);
      chunks.release();
      await loading;
      expect(runtime.getWorld().getActors()).toHaveLength(80);
      expect(commands.filter((command) => command.type === "assignMesh")).toHaveLength(80);
      expect(runtime.copySnapshot(snapshot)).toBe(true);
      expect(readSnapshotHeader(snapshot).actorCount).toBe(80);
      expect(readActorSlot(snapshot, 0).position).toEqual({ x: 12, y: 6, z: 0 });
      runtime.finishPlayLoading();
      runtime.tick();
      expect(actorTick).not.toHaveBeenCalled();
      runtime.notifySceneModelsReady("large", 1);
      runtime.tick();
      expect(actorTick).toHaveBeenCalledOnce();
      expect(physicsStep).toHaveBeenCalledOnce();
    } finally { chunks.release(); runtime.stop(); }
  });

  it("finishes all owned SceneLayer passes before announcing the batch and preserves the immediate layer API", async () => {
    const chunks = controlledYields();
    const scene = largeScene(1);
    scene.settings.sceneLayers = [{ assetGuid: "layer", enabled: true, zOrder: 2 }];
    const layer = createDefaultSceneLayer();
    layer.actors = largeScene(40).actors.map((actor, index) => ({ ...actor, classId: "SceneLayerActor", parentId: index === 0 ? "actor-39" : null }));
    const commands: CommandMessage[] = [];
    const runtime = makeRuntime({ seed: 1, playScene: scene, playSceneGuid: "large", sceneLayerLibrary: { layer }, cooperativeSceneLoading: chunks, onCommand: (command) => commands.push(command) });
    const loading = runtime.realizePlayWorld();
    try {
      await chunks.next();
      expect(commands.some((command) => command.type === "sceneLayerCreate")).toBe(true);
      expect(commands.some((command) => command.type === "sceneRealized")).toBe(false);
      chunks.release();
      await loading;
      const assigned = commands.filter((command) => command.type === "assignMesh");
      expect(assigned).toHaveLength(41);
      expect(commands.at(-1)?.type).toBe("sceneRealized");
      const owned = runtime.getWorld().getSceneLayers()[0]!;
      const child = runtime.getWorld().getActors().find((actor) => actor.guid === `${owned.guid}:actor-0`)!;
      expect(child.getVariable("parentId")).toBe(owned.guid + ":actor-39");
      const second = runtime.createSceneLayer("layer");
      expect(second).not.toBeNull();
      await vi.waitFor(() => expect(runtime.getWorld().getActors().filter((actor) => actor.sceneLayerId === second!.guid)).toHaveLength(40));
    } finally { chunks.release(); runtime.stop(); }
  });

  it("follows a same-guid replacement and rejects the stale batch acknowledgement", async () => {
    const chunks = controlledYields();
    const scene = largeScene(80, "Ticker");
    const commands: CommandMessage[] = [];
    const runtime = makeRuntime({ seed: 1, playScene: scene, playSceneGuid: "large", sceneLibrary: { large: scene }, cooperativeSceneLoading: chunks, deferSceneModelsReady: true, onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([ticker]);
    const loading = runtime.realizePlayWorld();
    try {
      while (runtime.getWorld().getActors().length === 0) await chunks.next();
      const oldActor = runtime.getWorld().getActors()[0]!;
      expect(runtime.executeConsoleCommand("changescene large").success).toBe(true);
      chunks.release();
      await loading;
      const replacement = runtime.getWorld().findActor(oldActor.guid)!;
      expect(replacement).toBeDefined();
      expect(replacement).not.toBe(oldActor);
      expect(oldActor.destroyed).toBe(true);
      expect(runtime.getWorld().getActors()).toHaveLength(80);
      expect(commands.filter((command) => command.type === "sceneRealized")).toEqual([{ type: "sceneRealized", sceneAssetGuid: "large", sceneLoadId: 2 }]);
      runtime.start();
      const actorTick = vi.spyOn(replacement, "callOnTick");
      runtime.notifySceneModelsReady("large", 1);
      runtime.tick();
      expect(actorTick).not.toHaveBeenCalled();
      runtime.notifySceneModelsReady("large", 2);
      runtime.tick();
      expect(actorTick).toHaveBeenCalledOnce();
    } finally { chunks.release(); runtime.stop(); }
  });

  it("reloads a same-guid Actor at its authored pose while retaining global-layer body motion", async () => {
    const scene = largeScene(1);
    scene.actors[0]!.parentId = null;
    scene.settings.gravity = [0, 0, 0];
    scene.actors[0]!.components.push({ id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 0 } });
    const globalDocument = createDefaultSceneLayer();
    globalDocument.settings.gravity = [0, 0, 0];
    globalDocument.settings.physicsEnabled = true;
    globalDocument.actors = [createActor("global", "Global", { classId: "SceneLayerActor", components: [
      { id: "global-body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 0 } },
    ] })];
    const runtime = makeRuntime({ seed: 1, playScene: scene, playSceneGuid: "same", cooperativeSceneLoading: true, sceneLayerLibrary: { global: globalDocument } });
    try {
      await runtime.realizePlayWorld();
      const globalLayer = runtime.createSceneLayer("global")!;
      const globalGuid = globalLayer.guid + ":global";
      await vi.waitFor(() => expect(runtime.getWorld().findActor(globalGuid)).toBeDefined());
      runtime.start();
      runtime.tick();
      runtime.getPhysicsSync()!.setActorLinearVelocity("actor-0", { x: 60 });
      runtime.getSceneLayerPhysicsSync(globalLayer.guid)!.setActorLinearVelocity(globalGuid, { x: 6 });
      runtime.tick();
      const previous = runtime.getWorld().findActor("actor-0")!;
      expect(previous.transform.position.x).toBeCloseTo(3);
      const globalActor = runtime.getWorld().findActor(globalGuid)!;
      const globalBefore = globalActor.transform.position.x;
      runtime.executeConsoleCommand("changescene same");
      await runtime.realizePlayWorld();
      runtime.tick();
      const replacement = runtime.getWorld().findActor("actor-0")!;
      expect(replacement).not.toBe(previous);
      expect(replacement.transform.position.x).toBeCloseTo(2);
      expect(runtime.getWorld().findSceneLayer(globalLayer.guid)).toBe(globalLayer);
      expect(runtime.getWorld().findActor(globalGuid)).toBe(globalActor);
      expect(globalActor.transform.position.x).toBeCloseTo(globalBefore + 0.1);
    } finally { runtime.stop(); }
  });

  it("Stop cancels prepared and spawned objects without a late batch or successful retry latch", async () => {
    const chunks = controlledYields();
    const commands: CommandMessage[] = [];
    const runtime = makeRuntime({ seed: 1, playScene: largeScene(), playSceneGuid: "large", cooperativeSceneLoading: chunks, onCommand: (command) => commands.push(command) });
    runtime.beginPlayLoading();
    const loading = Promise.resolve(runtime.realizePlayWorld());
    const rejected = expect(loading).rejects.toMatchObject({ name: "AbortError" });
    while (runtime.getWorld().getActors().length === 0) await chunks.next();
    const old = [...runtime.getWorld().getActors()];
    runtime.stop();
    await rejected;
    chunks.release();
    await Promise.resolve();
    expect(runtime.getWorld().getActors()).toHaveLength(0);
    expect(old.every((actor) => actor.destroyed)).toBe(true);
    expect(commands.some((command) => command.type === "sceneRealized")).toBe(false);
    await expect(runtime.realizePlayWorld()).rejects.toMatchObject({ name: "AbortError" });
  });

  it("Game Instance scene changes stop the rest of the same tick, including physics and Actor ticks", async () => {
    const chunks = controlledYields();
    chunks.release();
    const next = largeScene();
    const runtime = makeRuntime({ seed: 1, playScene: largeScene(1, "Ticker"), playSceneGuid: "first", sceneLibrary: { next }, cooperativeSceneLoading: chunks });
    try {
      await runtime.loadScripts([ticker]);
      await runtime.realizePlayWorld();
      runtime.start();
      const world = runtime.getWorld();
      let changed = false;
      world.setGameInstance(world.createGameInstance({ classId: "GameInstance", hooks: { onTick: () => {
        if (!changed) { changed = true; runtime.executeConsoleCommand("changescene next"); }
      } } }));
      const actor = world.getActors()[0]!;
      expect(actor.ticks).toBe(true);
      const actorTick = vi.spyOn(actor, "callOnTick");
      const physicsStep = vi.spyOn(runtime.getPhysicsSync()!, "step");
      runtime.tick();
      expect(actorTick).not.toHaveBeenCalled();
      expect(physicsStep).not.toHaveBeenCalled();
      await runtime.realizePlayWorld();
      runtime.tick();
      expect(physicsStep).toHaveBeenCalledOnce();
    } finally { runtime.stop(); }
  });

  describe("Get Scene Loading Progress during a Change Scene", () => {
    /** A Game Instance that reads the node each Tick, a first Scene that is loaded and a next one the test delivers. */
    async function travelling(onYield = () => {}) {
      const loads: Array<{ guid: string; report: (progress: number) => void; finish: () => void; fail: (error: Error) => void }> = [];
      const commands: CommandMessage[] = [];
      const runtime = makeRuntime({ seed: 1, playScene: largeScene(1), playSceneGuid: "title", gameInstanceClass: "Game", deferSceneModelsReady: true,
        cooperativeSceneLoading: { stepsPerYield: 1, yieldControl: async () => onYield() },
        sceneGuidByKey: { level: "level", cave: "cave" },
        acquireScene: (guid, { onProgress }) => new Promise<RuntimeSceneSource>((resolve, reject) => {
          loads.push({ guid, report: onProgress!, finish: () => resolve({ scene: largeScene(80), release() {} }), fail: reject });
        }),
        onCommand: (command) => commands.push(command) });
      await runtime.loadScripts([{ assetGuid: "game", classId: "Game", parentClassId: "GameInstance", anchors: [],
        source: `export function tick(ctx) { ctx.self.setVariable("progress", ctx.getSceneLoadingProgress()); }`,
        entryPoints: [{ name: "tick", event: "onTick", isAsync: false }] }]);
      await runtime.realizePlayWorld();
      runtime.notifySceneModelsReady("title", 1);
      runtime.start();
      const read = () => { runtime.tick(); return Number(runtime.getWorld().gameInstance!.getVariable("progress")); };
      return { runtime, loads, commands, read };
    }

    it("moves through the files, the actors and the models, textures and shaders, and is 1 only once the Scene has loaded", async () => {
      const { runtime, loads, commands, read } = await travelling();
      try {
        expect(read()).toBe(1);
        const change = runtime.changeSceneAsync("level");
        await vi.waitFor(() => expect(loads).toHaveLength(1));
        expect(read()).toBe(0);
        loads[0]!.report(0.5);
        expect(read()).toBeCloseTo(0.2);
        loads[0]!.report(0.25);
        expect(read()).toBeCloseTo(0.2);
        loads[0]!.report(1);
        expect(read()).toBeCloseTo(0.4);
        loads[0]!.finish();
        const realized = () => commands.find((command) => command.type === "sceneRealized" && command.sceneAssetGuid === "level") as Extract<CommandMessage, { type: "sceneRealized" }> | undefined;
        await vi.waitFor(() => expect(realized()).toBeDefined());
        expect(read()).toBe(0.5);
        const { sceneLoadId } = realized()!;
        // The host's news of the Scene that left, or of an older load of this one.
        runtime.notifySceneLoadProgress("title", 1, 0.9);
        runtime.notifySceneLoadProgress("level", sceneLoadId - 1, 0.9);
        expect(read()).toBe(0.5);
        runtime.notifySceneLoadProgress("level", sceneLoadId, 0.5);
        expect(read()).toBe(0.75);
        runtime.notifySceneLoadProgress("level", sceneLoadId, 0.25);
        expect(read()).toBe(0.75);
        runtime.notifySceneLoadProgress("level", sceneLoadId, 1);
        expect(read()).toBeLessThan(1);
        runtime.notifySceneModelsReady("level", sceneLoadId);
        await change;
        expect(read()).toBe(1);
      } finally { runtime.stop(); }
    });

    it("moves with each actor it makes", async () => {
      const seen: number[] = [];
      let watching = false;
      const { runtime, loads, commands, read } = await travelling(() => { if (watching) seen.push(read()); });
      try {
        const change = runtime.changeSceneAsync("level");
        await vi.waitFor(() => expect(loads).toHaveLength(1));
        watching = true;
        loads[0]!.finish();
        await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneRealized" && command.sceneAssetGuid === "level")).toBe(true));
        watching = false;
        expect(seen[0]).toBe(0.4);
        expect(new Set(seen).size).toBe(81);
        expect(seen).toEqual([...seen].sort((left, right) => left - right));
        expect(seen.at(-1)).toBe(0.5);
        runtime.notifySceneModelsReady("level", 2);
        await change;
      } finally { runtime.stop(); }
    });

    it("starts over for another Scene and returns to the loaded one's when the files cannot be read", async () => {
      const { runtime, loads, read } = await travelling();
      try {
        const first = runtime.changeSceneAsync("level");
        first.catch(() => {});
        await vi.waitFor(() => expect(loads).toHaveLength(1));
        loads[0]!.report(0.75);
        expect(read()).toBeCloseTo(0.3);
        const second = runtime.changeSceneAsync("cave");
        await expect(first).rejects.toThrow();
        await vi.waitFor(() => expect(loads).toHaveLength(2));
        expect(read()).toBe(0);
        // The Scene that was given up says nothing about this one.
        loads[0]!.report(1);
        expect(read()).toBe(0);
        loads[1]!.fail(new Error("The file is damaged."));
        await expect(second).rejects.toThrow("damaged");
        expect(read()).toBe(1);
      } finally { runtime.stop(); }
    });
  });

  describe("Change Scene to the Scene that is loading", () => {
    /** A Game Instance that asks for Large on every Tick while `next` names it, over a host that hands out sources at once. */
    async function asking(level = largeScene(4)) {
      const loads: string[] = [], logs: string[] = [];
      const runtime = makeRuntime({ seed: 1, playScene: { ...createDefaultScene(), name: "Title" }, playSceneGuid: "title", gameInstanceClass: "Game",
        cooperativeSceneLoading: { stepsPerYield: 1, yieldControl: () => new Promise((resolve) => setTimeout(resolve, 0)) },
        sceneGuidByKey: { level: "level", cave: "cave" },
        acquireScene: async (guid) => {
          loads.push(guid);
          return { scene: guid === "level" ? level : { ...createDefaultScene(), name: "Cave" }, release() {} };
        },
        onCommand: (command) => { if (command.type === "log" && command.category === "Game") logs.push(command.message); } });
      await runtime.loadScripts([{ assetGuid: "game", classId: "Game", parentClassId: "GameInstance", anchors: [],
        source: `export function tick(ctx) { const next = ctx.self.getVariable("next"); if (next) ctx.changeScene(next); }
          export function finish(ctx, name) { ctx.log("log", "Game", ctx.args.sceneName); ctx.self.setVariable("next", ""); }`,
        entryPoints: [{ name: "tick", event: "onTick", isAsync: false }, { name: "finish", event: "onSceneFinishLoading", isAsync: false }] }]);
      await runtime.realizePlayWorld();
      runtime.start();
      const ask = (next: string) => runtime.getWorld().gameInstance!.setVariable("next", next);
      const frames = async (count: number) => { for (let frame = 0; frame < count; frame++) { runtime.tick(); await new Promise((resolve) => setTimeout(resolve, 0)); } };
      return { runtime, loads, logs, ask, frames };
    }

    it("keeps that load going however often it is asked, and reloads the Scene once it has loaded", async () => {
      const { runtime, loads, logs, ask, frames } = await asking();
      try {
        ask("level");
        await frames(30);
        expect(logs).toEqual(["Title", "Large"]);
        expect(loads).toEqual(["level"]);
        ask("level");
        await frames(30);
        expect(logs).toEqual(["Title", "Large", "Large"]);
        expect(loads).toEqual(["level", "level"]);
      } finally { runtime.stop(); }
    });

    it("goes back to it when another Scene was asked for in between, and retries it after it failed", async () => {
      const { runtime, loads, logs, ask, frames } = await asking();
      try {
        ask("level");
        await vi.waitFor(async () => { await frames(1); expect(loads).toEqual(["level"]); });
        await frames(1);
        ask("");
        expect(runtime.executeConsoleCommand("changescene cave").success).toBe(true);
        expect(runtime.executeConsoleCommand("changescene level").success).toBe(true);
        await frames(30);
        expect(logs).toEqual(["Title", "Large"]);
      } finally { runtime.stop(); }
      const twins = largeScene(2);
      twins.actors[1] = { ...twins.actors[1]!, id: twins.actors[0]!.id };
      const failing = await asking(twins);
      try {
        await expect(failing.runtime.changeSceneAsync("level")).rejects.toThrow();
        await expect(failing.runtime.changeSceneAsync("level")).rejects.toThrow();
        expect(failing.loads).toEqual(["level", "level"]);
      } finally { failing.runtime.stop(); }
    });
  });

  it("Stop from Game Instance ends the current driver tick without later frame commands", async () => {
    const commands: CommandMessage[] = [];
    let stoppedAt = 0;
    const runtime = makeRuntime({ seed: 1, playScene: largeScene(1), cooperativeSceneLoading: true, onCommand: (command) => commands.push(command) });
    await runtime.realizePlayWorld();
    const world = runtime.getWorld();
    world.setGameInstance(world.createGameInstance({ classId: "GameInstance", hooks: { onTick: () => {
      runtime.stop();
      stoppedAt = commands.length;
    } } }));
    runtime.start();
    runtime.tick();
    expect(stoppedAt).toBeGreaterThan(0);
    expect(commands).toHaveLength(stoppedAt);
    runtime.tick();
    expect(world.clock.tickIndex).toBe(1);
  });

  it("rolls back a renderer assignment failure and keeps the load failed", async () => {
    const commands: CommandMessage[] = [];
    let failed = false;
    const runtime = makeRuntime({ seed: 1, playScene: largeScene(4), playSceneGuid: "large", cooperativeSceneLoading: true, onCommand: (command) => {
      commands.push(command);
      if (command.type === "assignMesh" && !failed) { failed = true; throw new Error("Renderer assignment failed"); }
    } });
    try {
      await expect(runtime.realizePlayWorld()).rejects.toThrow("Renderer assignment failed");
      expect(runtime.getWorld().getActors()).toHaveLength(0);
      expect(runtime.getWorld().currentScene).toBeNull();
      expect(commands.some((command) => command.type === "sceneRealized")).toBe(false);
      runtime.notifySceneModelsReady("large", 1);
      await expect(runtime.realizePlayWorld()).rejects.toThrow("Renderer assignment failed");
    } finally { runtime.stop(); }
  });
});
