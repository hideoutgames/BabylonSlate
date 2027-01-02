import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createMeshComponent, type RuntimeAssetCatalogEntry, type SerializedScene } from "@haptic/core";
import { readSnapshotHeader, snapshotFloatCount, type CommandMessage } from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import { ActorComponent, sceneAssetClassId, type Actor } from "@haptic/object-model";
import type { ScriptedActorSpawn } from "./actor-realization";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import type { CompiledScript } from "./script-host";
import type { AcquireRuntimeScene } from "./scene-source";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";
import { variablesAtRelease } from "./testing/released-variables";

type StreamTransform = { position: [number, number, number]; rotation: [number, number, number, number]; scale: [number, number, number] };

function marker(id: string, x = 0, target = "child", stream: StreamTransform = { position: [3, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }) {
  return createActor(id, id, { classId: "SceneStreamingActor",
    transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] },
    components: [{ id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: target, sceneName: "Child" }, transform: stream },
    { id: "label", classId: "Text3DComponent", properties: { editorOnly: true, text: "Child" } }] });
}

function logic(classId: string, parentClassId = "Actor", begin = ""): CompiledScript {
  return { classId, parentClassId, assetGuid: `${classId}-script`, anchors: [],
    source: `export function begin(ctx) { ctx.self.setVariable("began", true); ${begin} }
      export function tick(ctx) { ctx.self.setVariable("ticks", Number(ctx.self.getVariable("ticks") ?? 0) + 1); }`,
    entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }, { name: "tick", event: "onTick", isAsync: false }] };
}

async function setup(options: { child?: SerializedScene; deferred?: boolean; scripts?: CompiledScript[]; scenes?: Record<string, SerializedScene>; assetCatalog?: RuntimeAssetCatalogEntry[]; streamTransform?: StreamTransform; acquireScene?: AcquireRuntimeScene; classAssetGuids?: Record<string, string>; yieldControl?: (signal: AbortSignal) => Promise<void> } = {}) {
  const commands: CommandMessage[] = [];
  const scene = { ...createDefaultScene(), actors: [marker("left", 10, "child", options.streamTransform), marker("right", 100),
    createActor("authored", "Parent", { classId: "Parent", components: [createMeshComponent("parent-mesh", "box")] })] };
  const child = options.child ?? { ...createDefaultScene(), name: "Child", actors: [
    createActor("authored", "Child Actor", { classId: "ChildActor",
      transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [createMeshComponent("mesh", "box"),
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
        { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } } ] })] };
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, assetCatalog: options.assetCatalog,
    playScene: scene, playSceneGuid: "parent", sceneLibrary: options.acquireScene ? undefined : { child, ...options.scenes },
    acquireScene: options.acquireScene, deferSceneModelsReady: options.deferred ?? true,
    ...(options.classAssetGuids ? { classAssetGuids: options.classAssetGuids } : {}),
    ...(options.yieldControl ? { cooperativeSceneLoading: { yieldControl: options.yieldControl, stepsPerYield: 32 } } : {}),
    onCommand: (command) => commands.push(command) });
  await runtime.loadScripts([logic("Parent"), logic("ChildActor"), ...(options.scripts ?? [])]);
  await runtime.realizePlayWorld();
  runtime.notifySceneModelsReady("parent", 1);
  runtime.start();
  return { runtime, commands, world: runtime.getWorld(), left: runtime.getWorld().findActor("left")!, right: runtime.getWorld().findActor("right")! };
}

async function realized(commands: CommandMessage[], actorGuid: string, afterId = 0) {
  await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneStreamRealized" && command.actorGuid === actorGuid && command.streamLoadId > afterId)).toBe(true));
  return [...commands].reverse().find((command): command is Extract<CommandMessage, { type: "sceneStreamRealized" }> =>
    command.type === "sceneStreamRealized" && command.actorGuid === actorGuid && command.streamLoadId > afterId)!;
}

/** The in-process runtime's script spawn surface, which `RuntimeDriver` narrows to plain spawns. */
type ScriptedSpawns = {
  spawnScriptedActor(options: ScriptedActorSpawn): Actor | null;
  prepareScriptedActor(options: ScriptedActorSpawn): Actor | null;
  finishScriptedActor(actor: Actor): Actor | null;
};
const spawns = (runtime: RuntimeDriver) => runtime as unknown as ScriptedSpawns;

function acknowledge(runtime: RuntimeDriver, command: { actorGuid: string; streamLoadId: number }) {
  runtime.notifySceneStreamReady(command.actorGuid, command.streamLoadId);
}

describe("additive scene streaming", () => {
  it("acquires cold sources only on demand and retains each instance through readiness and teardown", async () => {
    const child = { ...createDefaultScene(), name: "Cold Child", actors: [createActor("kid", "Kid", { classId: "ChildActor" })] };
    const releasedAtActorCounts: number[] = [];
    const acquire = vi.fn(async () => ({ scene: child, release: () => {
      releasedAtActorCounts.push(runtime.getWorld().getActors().filter((actor) => actor.classId === "ChildActor").length);
    } }));
    const { runtime, commands, left, right } = await setup({ acquireScene: acquire });
    try {
      expect(acquire).not.toHaveBeenCalled();
      const loading = runtime.loadSceneStream(left);
      const leftReady = await realized(commands, "left");
      expect(runtime.getSceneState(left)).toBe("Loading");
      expect(releasedAtActorCounts).toEqual([]);
      acknowledge(runtime, leftReady);
      await loading;
      const sibling = runtime.loadSceneStream(right);
      acknowledge(runtime, await realized(commands, "right"));
      await sibling;
      await runtime.unloadSceneStream(left);
      expect(releasedAtActorCounts).toEqual([1]);
      expect(runtime.getSceneState(right)).toBe("Loaded");
      await runtime.unloadSceneStream(right);
      expect(releasedAtActorCounts).toEqual([1, 0]);
    } finally { runtime.stop(); }
  });

  it("drops a Movement character that stands on a platform of a Scene that unloads", async () => {
    const child = { ...createDefaultScene(), name: "Child", actors: [createActor("lift", "Lift", { components: [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "kinematic" } },
      { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 200, y: 20, z: 200 } } } }] })] };
    const { runtime, commands, world, left } = await setup({ child });
    try {
      const loading = runtime.loadSceneStream(left);
      acknowledge(runtime, await realized(commands, "left"));
      await loading;
      const at = left.transform.position;
      const rider = world.findActor("authored")!;
      rider.transform.position = { x: at.x, y: at.y + 180, z: at.z };
      const motor = world.createComponent({ classId: "MovementComponent", variables: {} });
      rider.attachComponent(motor);
      for (let tick = 0; tick < 60; tick++) runtime.tick();
      expect(motor.getVariable("isGrounded")).toBe(true);
      const stood = rider.transform.position.y;
      await runtime.unloadSceneStream(left);
      for (let tick = 0; tick < 20; tick++) runtime.tick();
      expect(motor.getVariable("isGrounded")).toBe(false);
      expect(rider.transform.position.y).toBeLessThan(stood - 20);
    } finally { runtime.stop(); }
  });

  it("keeps an unloaded Scene's sources until an actor spawned from a Class they made ready holds it itself", async () => {
    const release = vi.fn();
    const spawner: CompiledScript = { classId: "Spawner", parentClassId: "Actor", assetGuid: "Spawner-script", anchors: [],
      source: `export function begin(ctx) { ctx.spawnActorAsync("Guard"); }`, entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }] };
    const { runtime, commands, world, left } = await setup({ scripts: [logic("Guard"), spawner], classAssetGuids: { Guard: "Guard-script", Spawner: "Spawner-script" },
      acquireScene: async () => ({ scene: { ...createDefaultScene(), name: "Child", actors: [createActor("kid", "Kid", { classId: "ChildActor" })] }, release }) });
    try {
      const loading = runtime.loadSceneStream(left);
      acknowledge(runtime, await realized(commands, "left"));
      await loading;
      // The streamed Scene uses the Class, so it is ready for everyone, and an actor of the main Scene spawns it.
      runtime.setAssetLoadStates([{ guid: "Guard-script", state: "ready" }]);
      runtime.spawnScriptedActor({ classId: "Spawner" });
      runtime.tick();
      const guard = world.getActors().find((actor) => actor.classId === "Guard")!;
      await runtime.unloadSceneStream(left);
      expect(runtime.getSceneState(left)).toBe("Unloaded");
      expect(release).not.toHaveBeenCalled();
      const [hold] = commands.flatMap((command) => command.type === "assetPreload" && command.ownerId === guard.guid ? [command] : []);
      runtime.notifyAssetPreloadResult({ preloadId: hold!.preloadId, success: true });
      expect(release).toHaveBeenCalledTimes(1);
    } finally { runtime.stop(); }
  });

  it("moves a cold stream's progress through its files, its actors and its resources, and never back", async () => {
    let report!: (progress: number) => void;
    let complete!: (value: { scene: SerializedScene; release: () => void }) => void;
    const { runtime, commands, left } = await setup({ acquireScene: (_guid, { onProgress }) =>
      new Promise((resolve) => { report = onProgress!; complete = resolve; }) });
    try {
      const loading = runtime.loadSceneStream(left);
      await vi.waitFor(() => expect(report).toBeDefined());
      expect(runtime.getSceneLoadProgress(left)).toBe(0);
      report(0.5);
      expect(runtime.getSceneLoadProgress(left)).toBeCloseTo(0.2);
      report(0.25);
      expect(runtime.getSceneLoadProgress(left)).toBeCloseTo(0.2);
      complete({ scene: { ...createDefaultScene(), name: "Child", actors: [createActor("kid", "Kid")] }, release: () => {} });
      const { actorGuid, streamLoadId } = await realized(commands, "left");
      expect(runtime.getSceneLoadProgress(left)).toBe(0.5);
      runtime.notifySceneStreamProgress(actorGuid, streamLoadId, 0.5);
      expect(runtime.getSceneLoadProgress(left)).toBe(0.75);
      // Late news of its files changes nothing.
      report(1);
      expect(runtime.getSceneLoadProgress(left)).toBe(0.75);
      runtime.notifySceneStreamProgress(actorGuid, streamLoadId, 1);
      expect(runtime.getSceneLoadProgress(left)).toBeLessThan(1);
      acknowledge(runtime, { actorGuid, streamLoadId });
      await loading;
      expect(runtime.getSceneLoadProgress(left)).toBe(1);
    } finally { runtime.stop(); }
  });

  it("reads the next Scene's progress, not a loaded Scene's, as Change Scene removes a streamed Scene's actors", async () => {
    const { runtime, commands, left } = await setup({
      acquireScene: async () => ({ scene: { ...createDefaultScene(), actors: [createActor("kid", "Kid", { classId: "Leaver" })] }, release: () => {} }),
      scripts: [{ classId: "Leaver", parentClassId: "Actor", assetGuid: "leaver-script", anchors: [],
        source: `export function gone(ctx) { ctx.log("log", "Script", "progress " + ctx.getSceneLoadingProgress()); }`,
        entryPoints: [{ name: "gone", event: "onDestroyed", isAsync: false }] }],
    });
    try {
      const loading = runtime.loadSceneStream(left);
      acknowledge(runtime, await realized(commands, "left"));
      await loading;
      const change = runtime.changeSceneAsync("next");
      const read = () => commands.flatMap((command) => command.type === "log" && command.message.startsWith("progress ") ? [command.message] : []);
      await vi.waitFor(() => expect(read()).toEqual(["progress 0.4"]));
      change.catch(() => {});
    } finally { runtime.stop(); }
  });

  it("names the Scene a script set as the target, also while its document is not loaded", async () => {
    const { runtime, left } = await setup({
      acquireScene: async () => ({ scene: createDefaultScene(), release: () => {} }),
      assetCatalog: [{ guid: "cave", name: "Cave", path: "assets/Cave.scene.hasset", type: "Scene" }] as RuntimeAssetCatalogEntry[],
    });
    try {
      const stream = left.components.find((component) => component.classId === "SceneStreamingComponent")!;
      expect(runtime.getTargetSceneName(left)).toBe("Child");
      stream.setVariable("sceneGuid", "cave");
      expect(runtime.getTargetSceneName(left)).toBe("Cave");
      stream.setVariable("sceneGuid", null);
      expect(runtime.getTargetSceneName(left)).toBe("");
    } finally { runtime.stop(); }
  });

  it("cancels cold loading before realization and releases an ignored cancellation's late source", async () => {
    let complete!: (value: { scene: SerializedScene; release: () => void }) => void;
    const release = vi.fn();
    const { runtime, commands, left } = await setup({ acquireScene: () => new Promise((resolve) => { complete = resolve; }) });
    try {
      const loading = runtime.loadSceneStream(left);
      await Promise.resolve();
      await runtime.unloadSceneStream(left);
      await expect(loading).rejects.toThrow();
      complete({ scene: createDefaultScene(), release });
      await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
      expect(runtime.getSceneState(left)).toBe("Unloaded");
      expect(commands.some((command) => command.type === "sceneStreamRealized")).toBe(false);
    } finally { runtime.stop(); }
  });

  it("instances the same scene at component origins and removes only the requested instance", async () => {
    const { runtime, commands, world, left, right } = await setup();
    try {
      const parentScene = world.currentScene;
      const first = runtime.loadSceneStream(left);
      const second = runtime.loadSceneStream(right);
      const firstReady = await realized(commands, "left");
      const secondReady = await realized(commands, "right");
      const children = world.getActors().filter((actor) => actor.classId === "ChildActor");
      expect(children).toHaveLength(2);
      expect(new Set(children.flatMap((actor) => [actor.guid, ...actor.components.map((component) => component.guid)])).size).toBe(8);
      expect(children.every((actor) => actor.getVariable("began") === undefined)).toBe(true);
      runtime.tick();
      expect(world.findActor("authored")!.getVariable("ticks")).toBe(1);
      expect(children.every((actor) => actor.getVariable("ticks") === undefined)).toBe(true);
      acknowledge(runtime, firstReady);
      acknowledge(runtime, secondReady);
      await Promise.all([first, second]);
      const snapshot = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
      expect(runtime.copySnapshot(snapshot)).toBe(true);
      const poses = Array.from({ length: readSnapshotHeader(snapshot).actorCount }, (_, index) => readActorSlot(snapshot, index));
      expect(poses.find((pose) => pose.slotId === firstReady.slotIds[0])?.position.x).toBe(18);
      expect(poses.find((pose) => pose.slotId === secondReady.slotIds[0])?.position.x).toBe(108);
      expect(world.currentScene).toBe(parentScene);
      expect(commands.filter((command) => command.type === "activeScene")).toHaveLength(1);
      expect(commands.some((command) => command.type === "assignMesh" && command.meshKind === "text3d")).toBe(false);
      await runtime.unloadSceneStream(left);
      expect(runtime.getSceneState(left)).toBe("Unloaded");
      expect(runtime.getSceneLoadProgress(left)).toBe(0);
      expect(runtime.getSceneState(right)).toBe("Loaded");
      expect(world.findActor("authored")?.destroyed).toBe(false);
      expect(world.getActors().filter((actor) => actor.classId === "ChildActor")).toHaveLength(1);
      runtime.tick();
      expect(world.getActors().find((actor) => actor.classId === "ChildActor")!.getVariable("ticks")).toBe(1);
    } finally { runtime.stop(); }
  });

  it("streams in at the socket of a Spring Arm that carries the stream component", async () => {
    const { runtime, commands, world, left } = await setup();
    try {
      left.attachComponent(new ActorComponent({ guid: "arm", classId: "SpringArmComponent", variables: { armLength: 300 } }));
      left.components.find((component) => component.classId === "SceneStreamingComponent")!.parentId = "arm";
      const loading = runtime.loadSceneStream(left);
      acknowledge(runtime, await realized(commands, "left"));
      await loading;
      expect(world.getActors().find((actor) => actor.classId === "ChildActor")!.transform.position).toEqual({ x: 4, y: 0, z: -300 });
    } finally { runtime.stop(); }
  });

  it("tells the host that a streamed Scene has begun after its first tick, and not when it unloads before one", async () => {
    const { runtime, commands, left, right } = await setup();
    const began = () => commands.flatMap((command) => command.type === "sceneStreamBegan" ? [command.actorGuid] : []);
    const load = async (actor: Actor) => {
      const loading = runtime.loadSceneStream(actor);
      acknowledge(runtime, await realized(commands, actor.guid));
      await loading;
    };
    await load(left);
    expect(began()).toEqual([]);
    runtime.tick();
    runtime.tick();
    expect(began()).toEqual(["left"]);
    await load(right);
    await runtime.unloadSceneStream(right);
    runtime.tick();
    expect(began()).toEqual(["left"]);
    // Paused before its first tick, it shows at once.
    const again = runtime.loadSceneStream(right);
    const command = await realized(commands, "right", 2);
    acknowledge(runtime, command);
    await again;
    runtime.pause();
    expect(began()).toEqual(["left", "right"]);
    runtime.stop();
  });

  it("retires a stream whose despawn throws so its actor can load the scene again", async () => {
    const { runtime, commands, world, left } = await setup();
    try {
      const first = runtime.loadSceneStream(left);
      const firstReady = await realized(commands, "left");
      acknowledge(runtime, firstReady);
      await first;
      vi.spyOn(world, "flushPending").mockImplementationOnce(() => { throw new Error("despawn failed"); });
      await expect(runtime.unloadSceneStream(left)).rejects.toThrow("despawn failed");
      expect(runtime.getSceneState(left)).toBe("Unloaded");
      expect(world.getActors().filter((actor) => actor.classId === "ChildActor")).toHaveLength(0);
      const second = runtime.loadSceneStream(left);
      acknowledge(runtime, await realized(commands, "left", firstReady.streamLoadId));
      await second;
      expect(runtime.getSceneState(left)).toBe("Loaded");
    } finally { runtime.stop(); }
  });

  it("rejects a load whose readiness admission throws instead of reporting it loaded", async () => {
    const { runtime, commands, world, left } = await setup();
    try {
      const load = runtime.loadSceneStream(left);
      const ready = await realized(commands, "left");
      vi.spyOn(world, "notifyStreamedSceneLoaded").mockImplementationOnce(() => { throw new Error("admission failed"); });
      acknowledge(runtime, ready);
      await expect(load).rejects.toThrow("admission failed");
      expect(runtime.getSceneState(left)).toBe("Unloaded");
    } finally { runtime.stop(); }
  });

  it("holds concurrent blocking loads through readiness without clearing manual pause", async () => {
    const { runtime, commands, world, left, right } = await setup();
    try {
      const first = runtime.loadSceneStream(left, true);
      const second = runtime.loadSceneStream(right, true);
      const firstReady = await realized(commands, "left");
      const secondReady = await realized(commands, "right");
      runtime.tick();
      expect(world.clock.tickIndex).toBe(0);
      expect(world.gameInstance!.getVariable("ticks")).toBe(0);
      runtime.notifySceneStreamProgress("left", firstReady.streamLoadId, 0.5);
      expect(runtime.getSceneLoadProgress(left)).toBe(0.75);
      expect(runtime.getSceneState(left)).toBe("Loading");
      acknowledge(runtime, firstReady);
      await first;
      runtime.tick();
      expect(world.clock.tickIndex).toBe(0);
      runtime.pause();
      acknowledge(runtime, secondReady);
      await second;
      runtime.tick();
      expect(world.clock.tickIndex).toBe(0);
      expect(world.getActors().filter((actor) => actor.classId === "ChildActor").every((actor) => actor.getVariable("began") === undefined)).toBe(true);
      runtime.resume();
      runtime.tick();
      expect(world.clock.tickIndex).toBe(1);
      expect(world.getActors().filter((actor) => actor.classId === "ChildActor").every((actor) => actor.getVariable("began") === true)).toBe(true);
      expect(runtime.getSceneLoadProgress(left)).toBe(1);
      expect(runtime.getSceneLoadProgress(right)).toBe(1);
      await runtime.loadSceneStream(left, true);
      expect(commands.filter((command) => command.type === "simulationBlocking")).toEqual([
        { type: "simulationBlocking", blocking: true }, { type: "simulationBlocking", blocking: false },
      ]);
    } finally { runtime.stop(); }
  });

  it("holds a blocking asset load and a blocking scene load as one simulation block that frees their callers together", async () => {
    const waiter: CompiledScript = { classId: "Parent", parentClassId: "Actor", assetGuid: "Parent-script", anchors: [],
      source: `export async function begin(ctx) {
        const result = await ctx.waitForAssetLoad(ctx.requestAssetLoad(["cold"]), { blocking: true });
        ctx.self.setVariable("loaded", result.success);
      }`,
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }] };
    const { runtime, commands, world, left } = await setup({ scripts: [waiter] });
    try {
      const authored = world.findActor("authored")!;
      await vi.waitFor(() => expect(commands.some((command) => command.type === "assetPreload")).toBe(true));
      const asset = commands.find((command): command is Extract<CommandMessage, { type: "assetPreload" }> => command.type === "assetPreload")!;
      const streaming = runtime.loadSceneStream(left, true);
      const ready = await realized(commands, "left");
      runtime.notifyAssetPreloadResult({ preloadId: asset.preloadId, success: true });
      await Promise.resolve();
      runtime.tick();
      expect(world.clock.tickIndex).toBe(0);
      expect(authored.getVariable("loaded")).toBeUndefined();
      acknowledge(runtime, ready);
      await streaming;
      await vi.waitFor(() => expect(authored.getVariable("loaded")).toBe(true));
      expect(commands.filter((command) => command.type === "simulationBlocking")).toEqual([
        { type: "simulationBlocking", blocking: true }, { type: "simulationBlocking", blocking: false },
      ]);
      runtime.tick();
      expect(world.clock.tickIndex).toBe(1);
    } finally { runtime.stop(); }
  });

  it("resolves component references in the explicit target's scene instance", async () => {
    const references: CompiledScript = { classId: "ChildActor", parentClassId: "Actor", assetGuid: "references", anchors: [],
      components: [createMeshComponent("mesh", "box")],
      source: `export function tick(ctx) {
        const other = ctx.getAllActorsOfClass("ChildActor").find(actor => actor !== ctx.self);
        ctx.$setVariable("ownMesh", ctx.getComponentById(ctx.self, "mesh"));
        ctx.$setVariable("otherMesh", ctx.getComponentById(other, "mesh"));
        ctx.$setVariable("sceneMesh", ctx.getComponentById(ctx.getSceneReference(), "mesh"));
        if (!ctx.$getVariable("didSpawn")) {
          ctx.$setVariable("didSpawn", true);
          const spawned = ctx.spawnActor("ChildActor");
          spawned.setVariable("didSpawn", true);
          ctx.$setVariable("spawnedMesh", ctx.getComponentById(spawned, "mesh"));
        }
      }`,
      entryPoints: [{ name: "tick", event: "onTick", isAsync: false }] };
    const child = { ...createDefaultScene(), actors: [createActor("authored", "Child", {
      classId: "ChildActor", components: [{ ...createMeshComponent("mesh", "box"), sourceId: "prefab-mesh" }],
    })] };
    const { runtime, world, left, right } = await setup({ child, deferred: false, scripts: [references] });
    try {
      await runtime.loadSceneStream(left);
      await runtime.loadSceneStream(right);
      const first = world.getActors().find((actor) => actor.classId === "ChildActor" && actor.getVariable("parentId") === "left")!;
      const second = world.getActors().find((actor) => actor.classId === "ChildActor" && actor.getVariable("parentId") === "right")!;
      const firstMesh = first.components.find((component) => component.classId === "MeshComponent")!;
      const secondMesh = second.components.find((component) => component.classId === "MeshComponent")!;
      runtime.tick();
      expect(first.getVariable("ownMesh")).toBe(firstMesh);
      expect(first.getVariable("otherMesh")).toBe(secondMesh);
      expect(first.getVariable("sceneMesh")).toBe(firstMesh);
      expect(second.getVariable("ownMesh")).toBe(secondMesh);
      expect(second.getVariable("otherMesh")).toBe(firstMesh);
      expect(second.getVariable("sceneMesh")).toBe(secondMesh);
      const spawnedLeft = world.getActors().find((actor) => actor.classId === "ChildActor" && actor !== first && actor.getVariable("parentId") === "left")!;
      const spawnedRight = world.getActors().find((actor) => actor.classId === "ChildActor" && actor !== second && actor.getVariable("parentId") === "right")!;
      expect(spawnedLeft).toBeDefined();
      expect(spawnedRight).toBeDefined();
      expect(first.getVariable("spawnedMesh")).toBe(spawnedLeft.components[0]);
      expect(second.getVariable("spawnedMesh")).toBe(spawnedRight.components[0]);
    } finally { runtime.stop(); }
  });

  it("leaves the actors of a Scene that is still loading out of world queries, until their Begin Play finds them", async () => {
    const find = `ctx.log("log", "found", [ctx.getAllActorsOfClass("ChildActor").length, ctx.getActorOfClass("ChildActor") !== null,
      ctx.getAllComponentsOfType("MeshComponent").length, ctx.getFirstComponentOfType("ColliderComponent") !== null].join(" "));`;
    const child = { ...createDefaultScene(), actors: ["one", "two"].map((id) => createActor(id, id, { classId: "ChildActor", components: [
      createMeshComponent("mesh", "box"), { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } } } } ] })) };
    const { runtime, commands, left, right } = await setup({ child, scripts: [
      { classId: "Parent", parentClassId: "Actor", assetGuid: "finder", anchors: [], source: `export function look(ctx) { ${find} }`, entryPoints: [{ name: "look", event: "onTick", isAsync: false }] },
      { classId: "ChildActor", parentClassId: "Actor", assetGuid: "child-finder", anchors: [], source: `export function born(ctx) { ${find} }`, entryPoints: [{ name: "born", event: "onBeginPlay", isAsync: false }] },
    ] });
    const found = () => commands.splice(0).flatMap((command) => command.type === "log" && command.category === "found" ? [command.message] : []);
    try {
      void runtime.loadSceneStream(left);
      const first = await realized(commands, "left");
      for (let tick = 0; tick < 3; tick++) runtime.tick();
      expect(found()).toEqual(["0 false 1 false", "0 false 1 false", "0 false 1 false"]);
      acknowledge(runtime, first);
      expect(found()).toEqual(["2 true 3 true", "2 true 3 true"]);
      void runtime.loadSceneStream(right);
      const second = await realized(commands, "right");
      runtime.tick();
      expect(found()).toEqual(["2 true 3 true"]);
      acknowledge(runtime, second);
      runtime.tick();
      expect(found()).toEqual(["4 true 5 true", "4 true 5 true", "4 true 5 true"]);
    } finally { runtime.stop(); }
  });

  it("cancels pending loads, ignores old acknowledgements, and releases blocking after failure", async () => {
    const { runtime, commands, world, left } = await setup();
    try {
      const first = runtime.loadSceneStream(left, true);
      const cancelled = expect(first).rejects.toMatchObject({ name: "AbortError" });
      const old = await realized(commands, "left");
      const unloading = runtime.unloadSceneStream(left, true);
      expect(runtime.getSceneState(left)).toBe("Unloading");
      await unloading;
      await cancelled;
      const next = runtime.loadSceneStream(left, true);
      const failed = expect(next).rejects.toThrow("Missing model");
      const latest = await realized(commands, "left", old.streamLoadId);
      acknowledge(runtime, old);
      expect(runtime.getSceneState(left)).toBe("Loading");
      runtime.notifySceneStreamFailed("left", latest.streamLoadId, "Missing model");
      await failed;
      expect(world.getActors()).toHaveLength(3);
      runtime.tick();
      expect(world.clock.tickIndex).toBe(1);
    } finally { runtime.stop(); }
  });

  it("owns Scene graph spawns and nested streams until the parent instance unloads", async () => {
    const child = { ...createDefaultScene(), name: "Child", actors: [marker("nested", 0, "leaf")] };
    const { runtime, world, left } = await setup({ child, deferred: false,
      scenes: { leaf: { ...createDefaultScene(), actors: [createActor("leaf-actor", "Leaf")] } },
      scripts: [logic("Spawned"), logic(sceneAssetClassId("child"), "Scene", 'ctx.spawnActor("Spawned"); ctx.self.setVariable("sceneReference", ctx.getSceneReference());')] });
    try {
      await runtime.loadSceneStream(left);
      const spawned = world.getActors().find((actor) => actor.classId === "Spawned")!;
      expect(spawned).toBeDefined();
      expect(spawned.getVariable("parentId")).toBe("left");
      const nested = world.getActors().find((actor) => actor.guid !== "left" && actor.guid !== "right" && actor.classId === "SceneStreamingActor")!;
      await runtime.loadSceneStream(nested);
      const leaf = world.getActors().find((actor) => actor.getVariable("parentId") === nested.guid)!;
      expect(leaf).toBeDefined();
      await runtime.unloadSceneStream(left);
      expect(spawned.destroyed).toBe(true);
      expect(nested.destroyed).toBe(true);
      expect(leaf.destroyed).toBe(true);
      expect(world.getActors()).toHaveLength(3);
    } finally { runtime.stop(); }
  });

  it("lets go of actors its scripts spawned once they are destroyed, so a long-played instance unloads as fast as a new one", async () => {
    const unloadSteps = async (shots: number) => {
      let steps = 0;
      const { runtime, world, left } = await setup({ child: { ...createDefaultScene(), name: "Child", actors: [createActor("gun", "Gun", { classId: "Gun" })] }, deferred: false,
        yieldControl: async () => { steps++; },
        scripts: [logic("Shot"), { classId: "Gun", parentClassId: "Actor", assetGuid: "gun-script", anchors: [], entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
          source: "export function tick(ctx) { const last = ctx.$getVariable('last'); if (last) ctx.destroyActor(last); ctx.$setVariable('last', ctx.spawnActor('Shot')); }" }] });
      try {
        await runtime.loadSceneStream(left);
        for (let shot = 0; shot < shots; shot++) runtime.tick();
        expect(world.getActors().filter((actor) => actor.classId === "Shot")).toHaveLength(1);
        steps = 0;
        await runtime.unloadSceneStream(left);
        expect(world.getActors().some((actor) => actor.classId === "Shot")).toBe(false);
        return steps;
      } finally { runtime.stop(); }
    };
    expect(await unloadSteps(400)).toBe(await unloadSteps(2));
  });

  it("spawns in the space a streamed actor's location is read in, applying the stream component's Transform once", async () => {
    const { runtime, world, left } = await setup({ deferred: false, scripts: [logic("Crate")] });
    try {
      await runtime.loadSceneStream(left);
      const member = world.getActors().find((actor) => actor.classId === "ChildActor")!;
      // Authored at (1, 0, 0) under the stream component's offset (3, 0, 0), relative to the streaming actor.
      expect(member.transform.position.x).toBe(4);
      const crate = spawns(runtime).spawnScriptedActor({ classId: "Crate", streamOwner: member, transform: member.transform })!;
      expect(crate.getVariable("parentId")).toBe(left.guid);
      expect(crate.transform.position.x).toBe(4);
    } finally { runtime.stop(); }
  });

  it("spawns on a streamed actor at its own location under a turned and scaled stream component, also after the component moves", async () => {
    // A quarter turn about Y takes +X to -Z; the component also doubles sizes.
    const { runtime, world, left } = await setup({ deferred: false, scripts: [logic("Crate")],
      streamTransform: { position: [3, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 2, 2] } });
    try {
      await runtime.loadSceneStream(left);
      runtime.tick();
      const member = world.getActors().find((actor) => actor.classId === "ChildActor")!;
      // Authored at (1, 0, 0): (3, 0, 0) plus the turned and doubled (1, 0, 0), relative to the streaming actor.
      expect(member.transform.position.x).toBeCloseTo(3, 6);
      expect(member.transform.position.z).toBeCloseTo(-2, 6);
      left.components.find((entry) => entry.classId === "SceneStreamingComponent")!.transform = {
        position: { x: 40, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
      const crate = spawns(runtime).prepareScriptedActor({ classId: "Crate", streamOwner: member, transform: member.transform })!;
      crate.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static" } }));
      crate.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
        shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } }));
      expect(spawns(runtime).finishScriptedActor(crate)).toBe(crate);
      runtime.tick();
      expect(crate.transform).toEqual(member.transform);
      // In the world: the streaming actor at x = 10 doubles (3, 0, -2).
      const backend = runtime.getPhysicsSync()!.getBackend();
      for (const actor of [member, crate]) {
        const body = backend.getBodyTransform(`body:${actor.guid}`)!;
        expect(body.position.x).toBeCloseTo(16, 5);
        expect(body.position.y).toBeCloseTo(0, 5);
        expect(body.position.z).toBeCloseTo(-4, 5);
        expect(Math.abs(body.rotation.y)).toBeCloseTo(Math.SQRT1_2, 5);
      }
    } finally { runtime.stop(); }
  });

  it("plays Spawn Particles effects where a streamed script asks, with the stream component's Transform applied once", async () => {
    const child = { ...createDefaultScene(), name: "Child", actors: [createActor("emitter", "Emitter", { classId: "Emitter",
      transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } })] };
    const { runtime, world, left } = await setup({ child, deferred: false,
      assetCatalog: [{ guid: "sparks", name: "Sparks", type: "ParticleSystem", path: "assets/Sparks.particles.hasset", dependencies: [], requiredDependencies: [] }],
      scripts: [{ classId: "Emitter", parentClassId: "Actor", assetGuid: "emitter-script", anchors: [], entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
        source: `export function begin(ctx) {
  ctx.$setVariable("here", ctx.spawnParticlesAtLocation("sparks", ctx.self.transform.position).guid);
  ctx.$setVariable("held", ctx.spawnParticlesAttached("sparks", ctx.self, "", { x: 0, y: 2, z: 0 }).guid);
}` }] });
    try {
      await runtime.loadSceneStream(left);
      runtime.tick();
      const emitter = world.getActors().find((actor) => actor.classId === "Emitter")!;
      expect(emitter.transform.position).toEqual({ x: 4, y: 0, z: 0 });
      // Relative to the streaming actor, as the emitter's own location is: the effect plays on the emitter.
      const here = world.findActor(String(emitter.getVariable("here")))!;
      expect(here.getVariable("parentId")).toBe(left.guid);
      expect(here.transform.position).toEqual({ x: 4, y: 0, z: 0 });
      // An attached effect keeps only its offset from the actor it follows.
      const held = world.findActor(String(emitter.getVariable("held")))!;
      expect(held.getVariable("parentId")).toBe(emitter.guid);
      expect(held.transform.position).toEqual({ x: 0, y: 2, z: 0 });
      await runtime.unloadSceneStream(left);
      expect(here.destroyed).toBe(true);
      expect(held.destroyed).toBe(true);
    } finally { runtime.stop(); }
  });

  it("gives a script spawn inside a streamed Scene its body without a whole-world physics sync", async () => {
    const { runtime, world, left } = await setup({ deferred: false, scripts: [logic("Crate")] });
    try {
      await runtime.loadSceneStream(left);
      runtime.tick();
      const member = world.getActors().find((actor) => actor.classId === "ChildActor")!;
      const sync = runtime.getPhysicsSync()!;
      const fullSyncs = vi.spyOn(sync as unknown as { runFullSync(): void }, "runFullSync");
      const crate = spawns(runtime).prepareScriptedActor({ classId: "Crate", streamOwner: member,
        transform: { position: { x: 3, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })!;
      crate.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static" } }));
      crate.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
        shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } }));
      expect(spawns(runtime).finishScriptedActor(crate)).toBe(crate);
      runtime.tick();
      expect(fullSyncs).not.toHaveBeenCalled();
      // Under the streaming actor at x = 10 (scale 2), at the spawn's own offset (3, 0, 0).
      expect(sync.getBackend().getBodyTransform(`body:${crate.guid}`)?.position).toEqual({ x: 16, y: 0, z: 0 });
    } finally { runtime.stop(); }
  });

  it("rejects invalid targets and incompatible physics before mutating the parent", async () => {
    const child = { ...createDefaultScene("2d"), actors: [] };
    const { runtime, world, left } = await setup({ child });
    try {
      await expect(runtime.loadSceneStream(null)).rejects.toThrow("Target");
      await expect(runtime.loadSceneStream(left)).rejects.toThrow("Physics World");
      expect(runtime.getSceneState(left)).toBe("Unloaded");
      expect(world.getActors()).toHaveLength(3);
    } finally { runtime.stop(); }
  });

  it("refuses to stream in the played scene, from the scene itself or from a scene it streamed in", async () => {
    const child = { ...createDefaultScene(), name: "Child", actors: [marker("back", 0, "parent")] };
    const { runtime, world, left } = await setup({ child, deferred: false, scenes: { parent: { ...createDefaultScene(), actors: [] } } });
    try {
      const self = world.findActor("left")!;
      self.components.find((component) => component.classId === "SceneStreamingComponent")!.setVariable("sceneGuid", "parent");
      await expect(runtime.loadSceneStream(self)).rejects.toThrow("Recursive scene streaming is not supported.");
      expect(runtime.getSceneState(self)).toBe("Unloaded");

      const right = world.findActor("right")!;
      await runtime.loadSceneStream(right);
      const back = world.getActors().find((actor) => actor.classId === "SceneStreamingActor" && ![left, right].includes(actor))!;
      expect(back).toBeDefined();
      const before = world.getActors().length;
      await expect(runtime.loadSceneStream(back)).rejects.toThrow("Recursive scene streaming is not supported.");
      expect(world.getActors()).toHaveLength(before);
    } finally { runtime.stop(); }
  });

  it("follows a load through the nodes: a new Target Scene waits for an unload, and a load asked for during one is refused", async () => {
    const registry = createDefaultNodeRegistry();
    const attic = { ...createDefaultScene(), name: "Attic", actors: [] };
    /** Every Tick reads the four nodes, then runs the operation its Do variable names. */
    const operation = (id: string, method: string) => ({
      id, nodes: [graphNode(registry, `${id}-do`, `sceneStreaming.${method}`),
        graphNode(registry, `${id}-then`, "debug.log", { category: "Then", "default:message": id })],
      edges: [wire("do", `case:${id}`, `${id}-do`, "execIn"), wire(`${id}-do`, "execOut", `${id}-then`, "execIn"), wire("find", "out", `${id}-do`, "target")],
    });
    const operations = [operation("Load", "loadSceneAsync"), operation("LoadBlocking", "loadSceneBlocking"), operation("Unload", "unloadSceneAsync"), operation("UnloadBlocking", "unloadSceneBlocking")];
    const reads = ["getSceneState", "getSceneLoadProgress", "isSceneLoaded", "getTargetSceneName"];
    const remote = compileClassScript({ registry, classId: "Remote", graph: { id: "event-graph", kind: "event",
      nodes: [graphNode(registry, "find", "actor.getOfClass", { "default:classId": "SceneStreamingActor" }), graphNode(registry, "tick", "flow.event.tick"),
        graphNode(registry, "wanted", "variables.get", { variableName: "Do", typeId: "string", implicitSelf: true }), graphNode(registry, "do", "flow.switchString", { cases: operations.map((entry) => entry.id) }),
        ...reads.flatMap((method) => [graphNode(registry, method, `sceneStreaming.${method}`), graphNode(registry, `log-${method}`, "debug.log", { category: "Read" })]),
        ...operations.flatMap((entry) => entry.nodes)],
      edges: [wire("wanted", "value", "do", "value"), wire(`log-${reads.at(-1)}`, "execOut", "do", "execIn"), ...reads.flatMap((method, index) => [wire("find", "out", method, "target"), wire(method, "out", `log-${method}`, "message"),
        wire(index === 0 ? "tick" : `log-${reads[index - 1]}`, "execOut", `log-${method}`, "execIn")]), ...operations.flatMap((entry) => entry.edges)] }, variables: [{ name: "Do", type: "string", defaultValue: "" }] });
    const { runtime, commands, world, left } = await setup({ deferred: false, scenes: { attic }, scripts: [remote] });
    const logs = (category: string) => commands.flatMap((command) => command.type === "log" && command.category === category ? [command.message] : []);
    try {
      const actor = spawns(runtime).spawnScriptedActor({ classId: "Remote" })!;
      const call = (name: string) => { actor.setVariable("$Do", name); runtime.tick(); actor.setVariable("$Do", ""); };
      const state = () => { runtime.tick(); return logs("Read").slice(-reads.length).join(" "); };
      expect(state()).toBe("Unloaded 0 false Child");
      call("UnloadBlocking");
      await vi.waitFor(() => expect(logs("Then")).toEqual(["UnloadBlocking"]));
      call("Load");
      expect(state()).toBe("Loading 0 false Child");
      await vi.waitFor(() => expect(state()).toBe("Loaded 1 true Child"));
      // The Scene that is loaded stays, whatever Target Scene says now.
      left.components[0]!.setVariable("sceneGuid", "attic");
      call("LoadBlocking");
      await vi.waitFor(() => expect(logs("Then")).toEqual(["UnloadBlocking", "Load", "LoadBlocking"]));
      expect(state()).toBe("Loaded 1 true Attic");
      expect(world.getActors().some((entry) => entry.classId === "ChildActor")).toBe(true);
      call("Unload");
      call("Load");
      expect(state()).toBe("Unloading 0 false Attic");
      await vi.waitFor(() => expect(commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : [])).toEqual(["The target scene is unloading."]));
      await vi.waitFor(() => expect(state()).toBe("Unloaded 0 false Attic"));
      call("LoadBlocking");
      await vi.waitFor(() => expect(state()).toBe("Loaded 1 true Attic"));
      expect(world.getActors().some((entry) => entry.classId === "ChildActor")).toBe(false);
    } finally { runtime.stop(); }
  });

  it("does not resume or spawn from a destroyed caller after a sibling blocking load completes", async () => {
    const caller: CompiledScript = { classId: "ChildActor", parentClassId: "Actor", assetGuid: "caller", anchors: [],
      source: `export async function begin(ctx) {
        if (ctx.self.getVariable("parentId") !== "left") return;
        const target = ctx.getAllActorsOfClass("SceneStreamingActor").find(actor => actor.guid === "right");
        try { await ctx.loadSceneBlocking(target); } catch (error) { ctx.log("log", "test", "ended " + error.message); throw error; }
        ctx.$setVariable("continued", true);
        ctx.spawnActor("Spawned");
      }
      export function end(ctx) { ctx.spawnActor("Spawned"); }`,
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }, { name: "end", event: "onDestroyed", isAsync: false }] };
    const { runtime, commands, world, left } = await setup({ scripts: [logic("Spawned"), caller] });
    try {
      const first = runtime.loadSceneStream(left);
      acknowledge(runtime, await realized(commands, "left"));
      await first;
      const waiting = world.getActors().find((actor) => actor.classId === "ChildActor" && actor.getVariable("parentId") === "left")!;
      const sibling = await realized(commands, "right");
      await runtime.unloadSceneStream(left);
      expect(waiting.destroyed).toBe(true);
      acknowledge(runtime, sibling);
      await vi.waitFor(() => expect(commands.some((command) => command.type === "log" && command.category === "test" &&
        command.message === "ended Script continuation cancelled: its owner was destroyed.")).toBe(true));
      expect(runtime.getDiagnostics().entries()).toEqual([]);
      expect(waiting.getVariable("continued")).toBeUndefined();
      expect(world.getActors().some((actor) => actor.classId === "Spawned")).toBe(false);
    } finally { runtime.stop(); }
  });

  it("reports no error for a Load Scene (Async) that is still loading when its stream goes away or the session stops", async () => {
    const loader: CompiledScript = { classId: "Parent", parentClassId: "Actor", assetGuid: "loader", anchors: [],
      source: `export function begin(ctx) { for (const stream of ctx.getAllActorsOfClass("SceneStreamingActor")) ctx.loadSceneAsync(stream); }`,
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }] };
    const { runtime, commands, world } = await setup({ scripts: [loader] });
    await realized(commands, "left");
    await realized(commands, "right");
    world.destroyActor("left");
    runtime.stop();
    await new Promise((resolve) => setTimeout(resolve));
    expect(runtime.getDiagnostics().entries()).toEqual([]);
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
  });

  it("releases a blocking lease and rolls back only the stream when native physics admission fails", async () => {
    const { runtime, commands, world, left } = await setup();
    try {
      const loading = runtime.loadSceneStream(left, true);
      const failure = expect(loading).rejects.toThrow("Body allocation failed");
      const ready = await realized(commands, "left");
      vi.spyOn(runtime.getPhysicsSync()!.getBackend(), "createBody").mockImplementationOnce(() => { throw new Error("Body allocation failed"); });
      expect(() => acknowledge(runtime, ready)).not.toThrow();
      await failure;
      expect(runtime.getSceneState(left)).toBe("Unloaded");
      expect(runtime.getSceneLoadProgress(left)).toBe(0);
      expect(world.getActors().map((actor) => actor.guid)).toEqual(["left", "right", "authored"]);
      runtime.tick();
      expect(world.clock.tickIndex).toBe(1);
    } finally { runtime.stop(); }
  });

  it("preserves ordinary Actor On Destroyed spawning outside a streamed instance", async () => {
    const death: CompiledScript = { classId: "Parent", parentClassId: "Actor", assetGuid: "death", anchors: [],
      source: 'export function end(ctx) { ctx.spawnActor("Spawned"); }',
      entryPoints: [{ name: "end", event: "onDestroyed", isAsync: false }] };
    const { runtime, world } = await setup({ scripts: [logic("Spawned"), death] });
    try {
      world.destroyActor("authored");
      runtime.tick();
      expect(world.findActor("authored")).toBeUndefined();
      expect(world.getActors().filter((actor) => actor.classId === "Spawned")).toHaveLength(1);
    } finally { runtime.stop(); }
  });

  it("holds nested scene publication and scripts until its containing stream is ready", async () => {
    const child = { ...createDefaultScene(), actors: [marker("nested", 0, "leaf")] };
    const { runtime, commands, world, left } = await setup({ child,
      scenes: { leaf: { ...createDefaultScene(), actors: [createActor("leaf", "Leaf", { classId: "ChildActor" })] } } });
    try {
      const outerLoad = runtime.loadSceneStream(left);
      const outerReady = await realized(commands, "left");
      const nested = world.getActors().find((actor) => actor.getVariable("parentId") === "left")!;
      const innerLoad = runtime.loadSceneStream(nested);
      await vi.waitFor(() => expect(world.getActors().some((actor) => actor.classId === "ChildActor")).toBe(true));
      expect(commands.some((command) => command.type === "sceneStreamRealized" && command.actorGuid === nested.guid)).toBe(false);
      runtime.tick();
      const leaf = world.getActors().find((actor) => actor.classId === "ChildActor")!;
      expect(leaf.getVariable("began")).toBeUndefined();
      expect(leaf.getVariable("ticks")).toBeUndefined();
      acknowledge(runtime, outerReady);
      await outerLoad;
      acknowledge(runtime, await realized(commands, nested.guid));
      await innerLoad;
      runtime.tick();
      expect(leaf.getVariable("began")).toBe(true);
      expect(leaf.getVariable("ticks")).toBe(1);
    } finally { runtime.stop(); }
  });

  it("cooperatively retires a nested subtree once while parent and sibling simulation continues", async () => {
    let hold = false;
    const releases: Array<() => void> = [];
    const leafScript = logic("LeafActor");
    leafScript.source += '\nexport function end(ctx) { ctx.$setVariable("destroyedCount", Number(ctx.$getVariable("destroyedCount") ?? 0) + 1); }';
    leafScript.entryPoints.push({ name: "end", event: "onDestroyed", isAsync: false });
    const child = { ...createDefaultScene(), actors: [marker("nested", 0, "leaf")] };
    const { runtime, world, left, right } = await setup({ child, deferred: false,
      scripts: [leafScript, logic("SiblingActor")],
      scenes: {
        leaf: { ...createDefaultScene(), actors: Array.from({ length: 96 }, (_, index) =>
          createActor(`leaf-${index}`, "Leaf", { classId: "LeafActor" })) },
        sibling: { ...createDefaultScene(), actors: [createActor("sibling", "Sibling", { classId: "SiblingActor" })] },
      },
      yieldControl: async () => { if (hold) await new Promise<void>((resolve) => { releases.push(resolve); }); } });
    try {
      await runtime.loadSceneStream(left);
      const nested = world.getActors().find((actor) => actor.getVariable("parentId") === "left")!;
      await runtime.loadSceneStream(nested);
      right.components.find((component) => component.classId === "SceneStreamingComponent")!.setVariable("sceneGuid", "sibling");
      await runtime.loadSceneStream(right);
      const leaves = world.getActors().filter((actor) => actor.classId === "LeafActor");
      const sibling = world.getActors().find((actor) => actor.classId === "SiblingActor")!;
      const releasedLeaves = leaves.map((leaf) => variablesAtRelease(leaf));
      runtime.tick();
      hold = true;
      const outerUnload = runtime.unloadSceneStream(left);
      await vi.waitFor(() => expect(releases).toHaveLength(1));
      const removed = leaves.filter((actor) => actor.destroyed).length;
      expect(removed).toBeGreaterThan(0);
      expect(removed).toBeLessThan(leaves.length);
      const nestedUnload = runtime.unloadSceneStream(nested);
      await vi.waitFor(() => expect(releases).toHaveLength(2));
      runtime.tick();
      expect(world.findActor("authored")!.getVariable("ticks")).toBe(2);
      expect(sibling.getVariable("ticks")).toBe(2);
      expect(leaves.filter((actor) => !actor.destroyed).every((actor) => actor.getVariable("ticks") === 1)).toBe(true);
      hold = false;
      releases.splice(0).forEach((release) => release());
      await Promise.all([outerUnload, nestedUnload]);
      expect(leaves.every((actor, index) => actor.destroyed && releasedLeaves[index]!.get("destroyedCount") === 1)).toBe(true);
      expect(nested.destroyed).toBe(true);
      expect(runtime.getSceneState(left)).toBe("Unloaded");
      expect(runtime.getSceneState(right)).toBe("Loaded");
      expect(world.getActors().filter((actor) => actor.classId === "LeafActor")).toHaveLength(0);
    } finally {
      hold = false;
      releases.splice(0).forEach((release) => release());
      runtime.stop();
    }
  });

  it("suspends loaded nested actors immediately while the containing async unload yields", async () => {
    let hold = false;
    let release: (() => void) | undefined;
    const child = { ...createDefaultScene(), actors: [
      ...Array.from({ length: 40 }, (_, index) => createActor(`filler-${index}`, "Filler")),
      marker("nested", 0, "leaf"),
    ] };
    const { runtime, world, left } = await setup({ child, deferred: false,
      scenes: { leaf: { ...createDefaultScene(), actors: [createActor("leaf", "Leaf", { classId: "ChildActor" })] } },
      yieldControl: async () => { if (hold) await new Promise<void>((resolve) => { release = resolve; }); } });
    try {
      await runtime.loadSceneStream(left);
      const nested = world.getActors().find((actor) => actor.classId === "SceneStreamingActor" && actor.guid !== "left" && actor.guid !== "right")!;
      await runtime.loadSceneStream(nested);
      const leaf = world.getActors().find((actor) => actor.classId === "ChildActor")!;
      runtime.tick();
      expect(leaf.getVariable("ticks")).toBe(1);
      hold = true;
      const unloading = runtime.unloadSceneStream(left);
      await vi.waitFor(() => expect(release).toBeDefined());
      expect(nested.destroyed).toBe(false);
      runtime.tick();
      expect(world.findActor("authored")!.getVariable("ticks")).toBe(2);
      expect(leaf.getVariable("ticks")).toBe(1);
      hold = false;
      release!();
      await unloading;
      expect(leaf.destroyed).toBe(true);
    } finally { hold = false; release?.(); runtime.stop(); }
  });
});
