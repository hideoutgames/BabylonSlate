import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, normalizeScene, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import "./simulation-capture";
import { simulationCaptureChunks } from "./simulation-capture-transport";

describe("Simulation final capture boundary", () => {
  it("refuses a capture in a runtime loaded without it, as a game's is, and says why", async () => {
    vi.resetModules();
    const { createInProcessRuntime: createGameRuntime } = await import("./driver");
    const runtime = createGameRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 6, sessionMode: "simulate",
      playScene: createDefaultScene(), playSceneGuid: "root", simulationAssetGuids: ["root"] });
    try {
      runtime.realizePlayWorld(); runtime.start();
      const boundary = await runtime.quiesceSimulation({ sessionGeneration: 6, requestId: 1 });
      const result = await runtime.captureSimulationState({ sessionGeneration: 6, requestId: 2, renderRevision: boundary.commandRevision });
      expect(result).toMatchObject({ ok: false, reason: "This runtime was loaded without the capture of a Simulation." });
    } finally { runtime.stop(); }
  });

  it("retains known cold asset references without treating their identity as a loaded resource", async () => {
    const baseline = { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero", properties: { lookup: "cold" } })] };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      sessionGeneration: 6, sessionMode: "simulate", playScene: baseline, playSceneGuid: "root", simulationAssetGuids: ["root", "hero-class", "cold"] });
    try {
      await runtime.loadScripts([{ classId: "Hero", parentClassId: "Actor", assetGuid: "hero-class", anchors: [], source: "", entryPoints: [],
        variables: [{ name: "lookup", type: "asset", defaultValue: null }] }]);
      runtime.registerSceneContent({ assetGuids: ["root", "hero-class"] });
      runtime.realizePlayWorld(); runtime.start();
      const boundary = await runtime.quiesceSimulation({ sessionGeneration: 6, requestId: 1 });
      const result = await runtime.captureSimulationState({ sessionGeneration: 6, requestId: 2, renderRevision: boundary.commandRevision });
      expect(result).toMatchObject({ ok: true, scene: { actors: [expect.objectContaining({ properties: expect.objectContaining({ lookup: "cold" }) })] } });
    } finally { runtime.stop(); }
  });

  it("keeps Materials drawn without a Material Object, texture-backed Sprites, set Vectors and Colors, and references to destroyed actors as empty", async () => {
    const component = (id: string, classId: string, properties: Record<string, unknown> = {}): SerializedComponent => ({ id, classId, properties, parentId: null });
    const baseline = normalizeScene({ ...createDefaultScene(), actors: [createActor("prop", "Prop", { classId: "Prop", components: [
      component("rope", "CableComponent", { materialGuid: "mat" }), component("mark", "DecalComponent", { materialGuid: "mat" }),
      component("picture", "SpriteComponent", { assetGuid: "texture-sprite:photo" }), component("lamp", "LightComponent"),
    ] }), createActor("enemy", "Enemy")] });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 6, sessionMode: "simulate",
      playScene: baseline, playSceneGuid: "root", simulationAssetGuids: ["root", "prop-class", "mat", "photo"] });
    try {
      await runtime.loadScripts([{ classId: "Prop", parentClassId: "Actor", assetGuid: "prop-class", anchors: [],
        variables: [{ id: "m-target", name: "Target", type: "object", typeClassId: "Actor", defaultValue: null }],
        entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
        source: `export function onBeginPlay(ctx) {
          const [rope, , , lamp] = ctx.self.components;
          ctx.$setVariableOn(rope, "endPosition", { x: 10, y: 20, z: 30 });
          ctx.$setVariableOn(lamp, "color", { x: 1, y: 0, z: 0, w: 1 });
        }` }]);
      runtime.realizePlayWorld(); runtime.start();
      const world = runtime.getWorld();
      world.findActor("prop")!.setVariable("$Target", world.findActor("enemy"));
      world.destroyActor("enemy");
      runtime.tick();
      const boundary = await runtime.quiesceSimulation({ sessionGeneration: 6, requestId: 1 });
      const result = await runtime.captureSimulationState({ sessionGeneration: 6, requestId: 2, renderRevision: boundary.commandRevision });
      expect(result).toMatchObject({ ok: true, scene: { actors: [{ id: "prop", components: [
        { id: "rope", properties: { materialGuid: "mat", endPosition: [10, 20, 30] } },
        { id: "mark", properties: { materialGuid: "mat" } },
        { id: "picture", properties: { assetGuid: "texture-sprite:photo" } },
        { id: "lamp", properties: { color: [1, 0, 0] } },
      ] }] } });
    } finally { runtime.stop(); }
  });

  it("captures gameplay gravity without mutating the frozen prepared document", async () => {
    const baseline = { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] };
    const gravity = [...baseline.settings.gravity];
    Object.freeze(baseline.settings); Object.freeze(baseline);
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      sessionGeneration: 6, sessionMode: "simulate", playScene: baseline, playSceneGuid: "root" });
    try {
      await runtime.loadScripts([{ classId: "Hero", parentClassId: "Actor", assetGuid: "hero", anchors: [],
        source: 'export function onBeginPlay(ctx) { ctx.$setVariableOn(ctx.getSceneReference(), "gravity", {x:1,y:-3,z:2}); }',
        entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }] }]);
      runtime.realizePlayWorld(); runtime.start();
      const boundary = await runtime.quiesceSimulation({ sessionGeneration: 6, requestId: 1 });
      const result = await runtime.captureSimulationState({ sessionGeneration: 6, requestId: 2, renderRevision: boundary.commandRevision });
      expect(result).toMatchObject({ ok: true, scene: { settings: { gravity: [1, -3, 2] } } });
      expect(baseline.settings.gravity).toEqual(gravity);
    } finally { runtime.stop(); }
  });

  it("captures before destructive End Play, hydrates retained references, and keeps the quiescent clock frozen", async () => {
    const baseline = { ...createDefaultScene(), actors: [createActor("before", "Before", { classId: "Hero" })] };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      sessionGeneration: 6, sessionMode: "simulate", playScene: baseline, playSceneGuid: "root" });
    let captured: Awaited<ReturnType<typeof runtime.captureSimulationState>> | undefined;
    try {
      await runtime.loadScripts([{ classId: "Hero", parentClassId: "Actor", assetGuid: "hero", source: "", anchors: [], entryPoints: [],
        variables: [{ name: "target", type: "actor", defaultValue: null }, { name: "health", type: "float", defaultValue: 1 }] }]);
      runtime.realizePlayWorld(); runtime.start();
      const world = runtime.getWorld();
      const spawned = world.createActor({ classId: "Hero", guid: "spawned", variables: { $health: 20 } });
      world.spawnActorNow(spawned); world.findActor("before")!.setVariable("$target", spawned);
      const boundary = await runtime.quiesceSimulation({ sessionGeneration: 6, requestId: 1 });
      expect(boundary.success).toBe(true);
      captured = await runtime.captureSimulationState({ sessionGeneration: 6, requestId: 2, renderRevision: boundary.commandRevision });
      expect(captured.ok).toBe(true);
      if (!captured.ok) throw new Error(captured.reason);
      expect(captured.scene.actors).toHaveLength(2);
      expect(baseline.actors).toHaveLength(1);
      expect(captured.scene.actors.find(actor => actor.id === "before")!.properties?.$target).toMatchObject({ $sceneValue: "reference" });
      runtime.resume("loading"); runtime.frame(200); runtime.tick();
      expect(world.clock.tickIndex).toBe(boundary.tickIndex);
    } finally { runtime.stop(); }
    if (!captured?.ok) throw new Error("capture unavailable");
    const loaded = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: captured.scene });
    try {
      loaded.realizePlayWorld();
      const before = loaded.getWorld().findActor("before")!;
      expect(before.getVariable("$target")).toBe(loaded.getWorld().getActors().find(actor => actor.guid !== "before"));
    } finally { loaded.stop(); }
  });

  it("rejects unmatched render ownership and capture budgets without stopping or changing authored data", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 8,
      sessionMode: "simulate", playScene: { ...createDefaultScene(), actors: [createActor("before", "Before")] }, playSceneGuid: "root" });
    try {
      runtime.realizePlayWorld(); runtime.start();
      expect((await runtime.captureSimulationState({ sessionGeneration: 8, requestId: 1, renderRevision: 0 })).ok).toBe(false);
      const boundary = await runtime.quiesceSimulation({ sessionGeneration: 8, requestId: 2 });
      expect(await runtime.captureSimulationState({ sessionGeneration: 8, requestId: 3, renderRevision: boundary.commandRevision - 1 })).toMatchObject({ ok: false, code: "boundary" });
      expect(await runtime.captureSimulationState({ sessionGeneration: 8, requestId: 4, renderRevision: boundary.commandRevision, maxBytes: 1 })).toMatchObject({ ok: false, code: "budget" });
      expect(runtime.getWorld().getActors()).toHaveLength(1);
      expect((await runtime.captureSimulationState({ sessionGeneration: 8, requestId: 5, renderRevision: boundary.commandRevision })).ok).toBe(true);
    } finally { runtime.stop(); }
  });

  it("answers a quiescence step that throws and accepts a retry with a newer request ID", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 9,
      sessionMode: "simulate", playScene: { ...createDefaultScene(), actors: [createActor("before", "Before")] }, playSceneGuid: "root" });
    // Any quiescence step may throw; the input reset is one the in-process runtime exposes.
    const reset = vi.spyOn(runtime as unknown as { resetInputState(): void }, "resetInputState");
    try {
      runtime.realizePlayWorld(); runtime.start();
      reset.mockImplementationOnce(() => { throw new Error("Input reset failed."); });
      expect(await runtime.quiesceSimulation({ sessionGeneration: 9, requestId: 1 })).toMatchObject({ success: false, reason: "Input reset failed." });
      const boundary = await runtime.quiesceSimulation({ sessionGeneration: 9, requestId: 2 });
      expect(boundary.success).toBe(true);
      expect((await runtime.captureSimulationState({ sessionGeneration: 9, requestId: 3, renderRevision: boundary.commandRevision })).ok).toBe(true);
    } finally { reset.mockRestore(); runtime.stop(); }
  });

  it("streams large escaped and Unicode values in bounded chunks without changing the JSON meaning", () => {
    const input = { crossed: "x".repeat(2047) + "🐿", title: '\\"\n😀'.repeat(12000), value: [null, true, 1, { reference: "actor" }] };
    const chunks = [...simulationCaptureChunks(input)];
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(chunk => chunk.byteLength <= 64 * 1024)).toBe(true);
    const decoder = new TextDecoder();
    const serialized = chunks.map(chunk => decoder.decode(chunk, { stream: true })).join("") + decoder.decode();
    expect(JSON.parse(serialized)).toEqual(input);
    expect(chunks.reduce((size, chunk) => size + chunk.byteLength, 0)).toBe(new TextEncoder().encode(JSON.stringify(input)).byteLength);
  });
});
