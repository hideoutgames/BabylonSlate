import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, createTimelineClip, type SerializedScene, type SerializedTimelineClip } from "@haptic/core";
import { sceneAssetClassId, sceneLayerAssetClassId } from "@haptic/object-model";
import { compileGraph, STRING, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry, OWNED_ACTOR_GET_NODE_ID, OWNED_COMPONENT_GET_NODE_ID, OWNED_TIMELINE_CLIP_GET_NODE_ID,
  TIMELINE_FROM_ASSET_NODE_ID, TIMELINE_GET_CLIP_NODE_ID, TIMELINE_LOADED_CLIPS_NODE_ID } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

/** A SceneScript / SceneLayerScript that records its lifecycle on its owner and in the log. */
function lifecycleScript(classId: string, parentClassId: "Scene" | "SceneLayer"): CompiledScript {
  return {
    classId, parentClassId, assetGuid: classId.split(":")[1]!, anchors: [],
    variables: [{ name: "score", type: "int", defaultValue: 5 }],
    source: `export function begin(ctx) {
        ctx.self.setVariable("began", ctx.self.getVariable("$score"));
        ctx.log("log", "Script", "begin:" + ${JSON.stringify(classId)} + ":" + ctx.self.guid);
      }
      export function tick(ctx) { ctx.self.setVariable("ticks", Number(ctx.self.getVariable("ticks") ?? 0) + 1); }
      export function destroyed(ctx) { ctx.log("log", "Script", "destroyed:" + ${JSON.stringify(classId)} + ":" + ctx.self.guid); }`,
    entryPoints: [
      { name: "begin", event: "onBeginPlay", isAsync: false },
      { name: "tick", event: "onTick", isAsync: false },
      { name: "destroyed", event: "onDestroyed", isAsync: false },
    ],
  };
}

function logs(commands: readonly CommandMessage[]): string[] {
  return commands.flatMap((command) => command.type === "log" ? [String((command as { message: string }).message)] : []);
}

function scene(name: string, layers: string[] = []): SerializedScene {
  const value = { ...createDefaultScene(), name, actors: [createActor("hero", "Hero")] };
  value.settings.sceneLayers = layers.map((assetGuid, index) => ({ assetGuid, zOrder: index, enabled: true }));
  return value;
}

describe("SceneScript and SceneLayerScript", () => {
  it("runs the main Scene's script from its readiness until the Scene changes", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: scene("Level1"), playSceneGuid: "level-1",
      sceneLibrary: { "level-2": scene("Level2") },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([lifecycleScript(sceneAssetClassId("level-1"), "Scene")]);
    runtime.realizePlayWorld();
    const level1 = runtime.getWorld().currentScene!;
    expect(level1.classId).toBe(sceneAssetClassId("level-1"));
    // Class variable defaults apply before Begin Play reads them.
    expect(level1.getVariable("began")).toBe(5);
    expect(runtime.getWorld().findActor("hero")).toBeDefined();
    runtime.start();
    runtime.tick();
    runtime.tick();
    expect(level1.getVariable("ticks")).toBe(2);

    runtime.executeConsoleCommand("changescene Level2");
    expect(logs(commands)).toContain(`destroyed:${sceneAssetClassId("level-1")}:${level1.guid}`);
    runtime.tick();
    expect(level1.getVariable("ticks")).toBe(2);
    // Level2 has no script: nothing runs on it.
    expect(runtime.getWorld().currentScene?.getVariable("began")).toBeUndefined();
    runtime.stop();
  });

  it("applies a Scene's Script Set Gravity on Self to the world, as on a Scene reference", async () => {
    const registry = createDefaultNodeRegistry();
    const make = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
      ({ id, typeId, position: { x: 0, y: 0 }, properties, pins: registry.get(typeId)!.pins(properties) });
    const classId = sceneAssetClassId("level-1");
    const compiled = compileGraph({
      id: "event-graph", kind: "event",
      nodes: [
        make("begin", "flow.event.beginPlay"),
        make("set", "variables.set", {
          variableName: "Gravity", typeId: "vec3", implicitSelf: true, classId: "Scene", propertyKey: "gravity",
          "default:value": { x: 0, y: 12, z: 0 },
        }),
      ],
      edges: [{ id: "x", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "set", targetPinId: "execIn" }],
    }, { assetGuid: classId, registry });
    const level = scene("Level1");
    level.actors = [createActor("ball", "Ball", { components: [
      { id: "rb-ball", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 1 } },
      { id: "col-ball", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } },
    ] })];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, gravity: [0, -4, 0], playScene: level, playSceneGuid: "level-1" });
    await runtime.loadScripts([{ classId, parentClassId: "Scene", assetGuid: "level-1", source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints }]);
    runtime.realizePlayWorld();
    runtime.start();
    for (let index = 0; index < 45; index += 1) runtime.tick();
    expect(runtime.getWorld().currentScene!.getVariable("gravity")).toEqual({ x: 0, y: 12, z: 0 });
    // The world's gravity follows: the body rises.
    expect(runtime.getWorld().findActor("ball")!.transform.position.y).toBeGreaterThan(0);
    runtime.stop();
  });

  /**
   * A graph whose Event Destroyed calls its own Save custom event (Target left unwired), which sets Saved and logs
   * whether Self is valid.
   */
  function savingScript(classId: string, parentClassId: string): CompiledScript {
    const nodes = createDefaultNodeRegistry();
    return { ...compileClassScript({
      registry: nodes, classId, parentClassId,
      graph: {
        id: "event-graph", kind: "event",
        nodes: [
          graphNode(nodes, "begin", "flow.event.beginPlay"),
          graphNode(nodes, "end", "flow.event.destroyed"),
          graphNode(nodes, "call", "flow.event.call", { name: "Save", implicitSelf: true }),
          graphNode(nodes, "save", "flow.event.custom", { name: "Save" }),
          graphNode(nodes, "mark", "variables.set", { variableName: "Saved", typeId: "bool", implicitSelf: true, "default:value": true }),
          graphNode(nodes, "log", "debug.log", { category: "Saved" }),
          graphNode(nodes, "self", "actor.getSelf"),
          graphNode(nodes, "valid", "actor.isValid"),
        ],
        edges: [wire("end", "execOut", "call", "execIn"), wire("save", "execOut", "mark", "execIn"), wire("mark", "execOut", "log", "execIn"),
          wire("self", "out", "valid", "target"), wire("valid", "out", "log", "message")],
      },
    }), assetGuid: classId.split(":")[1] ?? classId };
  }

  it("lets a Scene, a Scene Layer and a streamed Scene call their own events in Event Destroyed, as an Actor can", async () => {
    const commands: CommandMessage[] = [];
    const saved = () => commands.flatMap((command) => command.type === "log" && command.category === "Saved" ? [command.message] : []);
    const level = scene("Level1", ["overlay"]);
    level.actors = [
      createActor("hero", "Hero", { classId: "Hero" }),
      createActor("portal", "Portal", { classId: "SceneStreamingActor",
        components: [{ id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "part", sceneName: "Part" } }] }),
    ];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: level, playSceneGuid: "level-1",
      sceneLibrary: { "level-2": scene("Level2"), part: { ...createDefaultScene(), name: "Part", actors: [] } },
      sceneLayerLibrary: { overlay: createDefaultSceneLayer() },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        savingScript("Hero", "Actor"),
        savingScript(sceneAssetClassId("level-1"), "Scene"),
        savingScript(sceneAssetClassId("part"), "Scene"),
        savingScript(sceneLayerAssetClassId("overlay"), "SceneLayer"),
      ]);
      runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      const world = runtime.getWorld();
      const main = world.currentScene!;
      const [layer] = world.getSceneLayers();
      const portal = world.findActor("portal")!;
      await runtime.loadSceneStream(portal);
      runtime.tick();

      // The control: an Actor.
      world.destroyActor("hero");
      world.flushPending();
      expect(saved()).toEqual(["true"]);
      await runtime.unloadSceneStream(portal);
      expect(saved()).toEqual(["true", "true"]);
      runtime.removeSceneLayer(layer!.guid);
      expect(saved()).toEqual(["true", "true", "true"]);
      runtime.executeConsoleCommand("changescene Level2");
      expect(saved()).toEqual(["true", "true", "true", "true"]);
      expect([main.destroyed, layer!.destroyed]).toEqual([true, true]);
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("lets a component and the Scene call their own events in the Event Destroyed they get when Play stops", async () => {
    const level = scene("Level1");
    level.actors = [createActor("hero", "Hero", { components: [{ id: "purse", classId: "Purse", properties: {} }] })];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: level, playSceneGuid: "level-1" });
    await runtime.loadScripts([savingScript("Purse", "ActorComponent"), savingScript(sceneAssetClassId("level-1"), "Scene")]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    const main = runtime.getWorld().currentScene!;
    const purse = runtime.getWorld().findActor("hero")!.components[0]!;
    runtime.stop();
    expect([main.getVariable("$Saved"), purse.getVariable("$Saved")]).toEqual([true, true]);
    expect([main.destroyed, purse.destroyed]).toEqual([true, true]);
  });

  it("runs Event Destroyed once when it destroys its own Scene Layer or changes the Scene again", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: scene("Level1", ["overlay"]), playSceneGuid: "level-1",
      sceneLibrary: { "level-2": scene("Level2"), "level-3": scene("Level3") },
      sceneLayerLibrary: { overlay: createDefaultSceneLayer() },
      onCommand: (command) => commands.push(command),
    });
    const ending = (classId: string, parentClassId: string, source: string): CompiledScript => ({
      classId, parentClassId, assetGuid: classId.split(":")[1]!, anchors: [],
      source: `export function begin() {}
        export function end(ctx) { ctx.log("log", "Script", "${parentClassId} " + !ctx.self.destroyed); ${source} }`,
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }, { name: "end", event: "onDestroyed", isAsync: false }],
    });
    try {
      await runtime.loadScripts([
        ending(sceneAssetClassId("level-1"), "Scene", 'ctx.changeScene("Level3");'),
        ending(sceneLayerAssetClassId("overlay"), "SceneLayer", "ctx.removeSceneLayer(ctx.self); ctx.clearSceneLayers();"),
      ]);
      runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      const main = runtime.getWorld().currentScene!;
      const [layer] = runtime.getWorld().getSceneLayers();
      runtime.executeConsoleCommand("changescene Level2");
      runtime.tick();
      expect(logs(commands).filter((message) => /^Scene/.test(message)).sort()).toEqual(["Scene true", "SceneLayer true"]);
      expect([main.destroyed, layer!.destroyed]).toEqual([true, true]);
    } finally { runtime.stop(); }
  });

  it("delivers touches and the cursor to a Scene's script", async () => {
    const classId = sceneAssetClassId("level-1");
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene("Level1"), playSceneGuid: "level-1" });
    await runtime.loadScripts([{
      classId, parentClassId: "Scene", assetGuid: "level-1", anchors: [],
      source: `export function input(ctx) {
          for (const touch of ctx.getTouchEvents()) ctx.self.setVariable("touch", touch.Phase);
        }
        export function tick(ctx) { ctx.self.setVariable("cursor", ctx.getCursorPosition().x); }`,
      entryPoints: [
        { name: "input", event: "onInput", isAsync: false },
        { name: "tick", event: "onTick", isAsync: false },
      ],
    }]);
    runtime.realizePlayWorld();
    const level = runtime.getWorld().currentScene!;
    runtime.start();

    runtime.pushInput([{ kind: "pointer", tick: 0, pointerId: 1, phase: "down", x: 80, y: 24, button: 0, pointerType: "touch" }]);
    runtime.tick();

    expect(level.getVariable("touch")).toBe("Began");
    expect(level.getVariable("cursor")).toBe(80);
    runtime.stop();
  });

  it("ticks every remaining Scene Layer in the frame one of them removes itself", async () => {
    const commands: CommandMessage[] = [];
    const overlay = createDefaultSceneLayer();
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: scene("Level1", ["first", "second"]), playSceneGuid: "level-1",
      sceneLayerLibrary: { first: overlay, second: overlay },
      onCommand: (command) => commands.push(command),
    });
    const ticking = (assetGuid: string, source: string): CompiledScript => ({
      ...lifecycleScript(sceneLayerAssetClassId(assetGuid), "SceneLayer"),
      source: `export function tick(ctx) { ctx.log("log", "Script", "${assetGuid}"); ${source} }`,
      entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
    });
    await runtime.loadScripts([ticking("first", "ctx.removeSceneLayer(ctx.self);"), ticking("second", "")]);
    runtime.realizePlayWorld();
    expect(runtime.getWorld().getSceneLayers()).toHaveLength(2);
    runtime.start();
    runtime.tick();
    expect(logs(commands)).toEqual(["first", "second"]);
    runtime.tick();
    expect(logs(commands)).toEqual(["first", "second", "second"]);
    runtime.stop();
  });

  it("gives each Scene Layer instance its own script, ended when its owning Scene unloads", async () => {
    const commands: CommandMessage[] = [];
    const overlay = { ...createDefaultSceneLayer(), actors: [createActor("panel", "Panel", {
      classId: "SceneLayerActor", components: [createMeshComponent("panel-mesh", "box")] })] };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: scene("Level1", ["overlay", "overlay"]), playSceneGuid: "level-1",
      sceneLibrary: { "level-2": scene("Level2") },
      sceneLayerLibrary: { overlay },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([lifecycleScript(sceneLayerAssetClassId("overlay"), "SceneLayer")]);
    runtime.realizePlayWorld();
    const layers = [...runtime.getWorld().getSceneLayers()];
    expect(layers).toHaveLength(2);
    for (const layer of layers) {
      expect(layer.classId).toBe(sceneLayerAssetClassId("overlay"));
      expect(layer.getVariable("began")).toBe(5);
    }
    runtime.start();
    runtime.tick();
    expect(layers.map((layer) => layer.getVariable("ticks"))).toEqual([1, 1]);

    runtime.executeConsoleCommand("changescene Level2");
    for (const layer of layers) {
      expect(logs(commands)).toContain(`destroyed:${sceneLayerAssetClassId("overlay")}:${layer.guid}`);
    }
    runtime.tick();
    expect(layers.map((layer) => layer.getVariable("ticks"))).toEqual([1, 1]);
    runtime.stop();
  });
});

describe("Get <Actor> and Get <Component> (<Actor>)", () => {
  const registry = createDefaultNodeRegistry();
  const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode => ({
    id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties,
  });
  /** Begin Play logs the guid of the owner's `panel` actor and of its `panel-mesh` component. */
  function referenceScript(classId: string, parentClassId: "Scene" | "SceneLayer"): CompiledScript {
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("actor", OWNED_ACTOR_GET_NODE_ID, { sceneActorId: "panel", sceneActorName: "Panel", sceneActorClassId: "Actor" }),
        node("component", OWNED_COMPONENT_GET_NODE_ID, { sceneActorId: "panel", sceneActorName: "Panel", sceneComponentId: "panel-mesh", sceneComponentName: "Mesh", sceneComponentClassId: "MeshComponent" }),
        node("missing", OWNED_ACTOR_GET_NODE_ID, { sceneActorId: "gone", sceneActorName: "Gone" }),
        node("log", "debug.executeScript", {
          inputs: [{ name: "actor", type: STRING }, { name: "component", type: STRING }, { name: "missing", type: STRING }],
          outputs: [],
          body: 'ctx.log("log", "Script", "refs:" + ctx.self.guid + ":" + actor?.guid + ":" + component?.owner?.guid + ":" + component?.classId + ":" + missing);',
        }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "actor", sourcePinId: "actor", targetNodeId: "log", targetPinId: "in_actor" },
        { id: "e3", sourceNodeId: "component", sourcePinId: "component", targetNodeId: "log", targetPinId: "in_component" },
        { id: "e4", sourceNodeId: "missing", sourcePinId: "actor", targetNodeId: "log", targetPinId: "in_missing" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: classId, registry });
    return { classId, parentClassId, assetGuid: classId, source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints };
  }

  it("keeps only the SceneLayerScripts of layers with Tick on Pause ticking while the game is paused", async () => {
    const pauseMenu = { ...createDefaultSceneLayer(), settings: { ...createDefaultSceneLayer().settings, tickOnPause: true } };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: scene("Level1", ["hud", "pause-menu"]), playSceneGuid: "level-1",
      sceneLayerLibrary: { hud: createDefaultSceneLayer(), "pause-menu": pauseMenu },
    });
    await runtime.loadScripts([
      lifecycleScript(sceneAssetClassId("level-1"), "Scene"),
      lifecycleScript(sceneLayerAssetClassId("hud"), "SceneLayer"),
      lifecycleScript(sceneLayerAssetClassId("pause-menu"), "SceneLayer"),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    const world = runtime.getWorld();
    const ticks = () => [world.currentScene!, ...world.getSceneLayers()].map((owner) => [owner.classId, owner.getVariable("ticks") ?? 0]);
    runtime.tick();
    runtime.setGamePaused(true);
    runtime.tick();
    runtime.tick();
    expect(ticks()).toEqual([
      [sceneAssetClassId("level-1"), 1],
      [sceneLayerAssetClassId("hud"), 1],
      [sceneLayerAssetClassId("pause-menu"), 3],
    ]);
    runtime.stop();
  });

  it("resolves the owner's own placed actor and component, per Scene Layer instance", async () => {
    const commands: CommandMessage[] = [];
    const panel = (classId: string) => createActor("panel", "Panel", { classId, components: [createMeshComponent("panel-mesh", "box")] });
    const level = { ...scene("Level1", ["overlay", "overlay"]), actors: [panel("Actor")] };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: level, playSceneGuid: "level-1",
      sceneLayerLibrary: { overlay: { ...createDefaultSceneLayer(), actors: [panel("SceneLayerActor")] } },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      referenceScript(sceneAssetClassId("level-1"), "Scene"),
      referenceScript(sceneLayerAssetClassId("overlay"), "SceneLayer"),
    ]);
    runtime.realizePlayWorld();
    const world = runtime.getWorld();
    const references = logs(commands).filter((message) => message.startsWith("refs:"));
    // The main Scene's `panel` is its own actor, never a layer's of the same authored id.
    expect(references).toContain(`refs:${world.currentScene!.guid}:panel:panel:MeshComponent:null`);
    for (const layer of world.getSceneLayers()) {
      expect(references).toContain(`refs:${layer.guid}:${layer.guid}:panel:${layer.guid}:panel:MeshComponent:null`);
    }
    expect(references).toHaveLength(3);
    runtime.stop();
  });
});

describe("Get <Name> Timeline Clip", () => {
  const registry = createDefaultNodeRegistry();
  const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode => ({
    id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties,
  });
  /** Moves `panel` along `axis` from 0 to 4 over 1 second. */
  const slide = (id: string, name: string, axis: "x" | "y", autoPlay: boolean): SerializedTimelineClip => ({
    ...createTimelineClip(id, name),
    length: 1,
    autoPlay,
    objects: [{ id: "o", actorId: "panel", tracks: [{
      id: "t", target: { kind: "transform", property: "location" }, valueType: "vec3",
      keys: [0, 1].map((Time) => ({
        id: `k${Time}`, Time, Value: { x: 0, y: 0, z: 0, [axis]: Time * 4 },
        Interpolation: "linear" as const, ArriveTangent: 0, LeaveTangent: 0,
      })),
    }] }],
  });
  /** Begin Play plays the owner's `reveal` clip and logs whether it is playing. */
  function playScript(classId: string): CompiledScript {
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("clip", OWNED_TIMELINE_CLIP_GET_NODE_ID, { sceneTimelineClipId: "reveal", sceneTimelineClipName: "Reveal" }),
        node("missing", OWNED_TIMELINE_CLIP_GET_NODE_ID, { sceneTimelineClipId: "gone", sceneTimelineClipName: "Gone" }),
        node("play", "debug.executeScript", {
          inputs: [{ name: "clip", type: STRING }, { name: "missing", type: STRING }],
          outputs: [],
          body: 'ctx.timelineClipControl(clip, "play", {}); ctx.log("log", "Script", "clip:" + clip?.classId + ":" + ctx.timelineClipState(clip, "playing") + ":" + missing);',
        }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "play", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "clip", sourcePinId: "clip", targetNodeId: "play", targetPinId: "in_clip" },
        { id: "e3", sourceNodeId: "missing", sourcePinId: "clip", targetNodeId: "play", targetPinId: "in_missing" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: classId, registry });
    return { classId, parentClassId: "SceneLayer", assetGuid: classId, source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints };
  }

  it("plays each Scene Layer copy's own clip, and Auto Plays the main Scene's", async () => {
    const commands: CommandMessage[] = [];
    const panel = () => createActor("panel", "Panel", { components: [createMeshComponent("panel-mesh", "box")] });
    const level = { ...scene("Level1", ["overlay", "overlay"]), actors: [panel()], timelineClips: [slide("intro", "Intro", "y", true)] };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: level, playSceneGuid: "level-1",
      sceneLayerLibrary: { overlay: { ...createDefaultSceneLayer(), actors: [panel()], timelineClips: [slide("reveal", "Reveal", "x", false)] } },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([playScript(sceneLayerAssetClassId("overlay"))]);
    runtime.realizePlayWorld();
    expect(logs(commands).filter((message) => message.startsWith("clip:"))).toEqual(["clip:TimelineClip:overlay:reveal:true:null", "clip:TimelineClip:overlay:reveal:true:null"]);
    runtime.start();
    const ticks = (count: number) => { for (let index = 0; index < count; index += 1) runtime.tick(); };
    ticks(30);
    const world = runtime.getWorld();
    const layers = world.getSceneLayers();
    expect(layers).toHaveLength(2);
    for (const layer of layers) {
      expect(world.findActor(`${layer.guid}:panel`)!.transform.position.x).toBeCloseTo(2, 1);
    }
    expect(world.findActor("panel")!.transform.position.y).toBeCloseTo(2, 1);
    ticks(60);
    for (const layer of layers) expect(world.findActor(`${layer.guid}:panel`)!.transform.position.x).toBe(4);
    expect(world.findActor("panel")!.transform.position).toMatchObject({ x: 0, y: 4 });
    runtime.stop();
  });

  it("runs events bound to the clip's Custom Event Track and On Finished, per copy", async () => {
    const commands: CommandMessage[] = [];
    const clipClass = "TimelineClip:overlay:reveal";
    const line = { name: "On Line", classId: clipClass, implicitSelf: false, pins: [{ name: "Text", typeId: "string", direction: "in" }] };
    const finished = { name: "On Finished", classId: "TimelineClip", implicitSelf: false, pins: [] };
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("clip", OWNED_TIMELINE_CLIP_GET_NODE_ID, { sceneTimelineClipId: "reveal", sceneTimelineClipName: "Reveal" }),
        node("bind-line", "flow.dispatcher.bind", line),
        node("bind-finished", "flow.dispatcher.bind", finished),
        node("play", "timelineClip.play"),
        node("on-line", "flow.event.custom", { name: "Show Line", pins: [{ name: "Said", typeId: "string", direction: "out" }] }),
        node("log-line", "debug.executeScript", {
          inputs: [{ name: "said", type: STRING }], outputs: [],
          body: 'ctx.log("log", "Script", "line:" + ctx.self.guid + ":" + said);',
        }),
        node("on-finished", "flow.event.custom", { name: "Done", pins: [] }),
        node("log-finished", "debug.executeScript", { inputs: [], outputs: [], body: 'ctx.log("log", "Script", "done:" + ctx.self.guid);' }),
      ],
      edges: [
        { id: "x1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "bind-line", targetPinId: "execIn" },
        { id: "x2", sourceNodeId: "bind-line", sourcePinId: "execOut", targetNodeId: "bind-finished", targetPinId: "execIn" },
        { id: "x3", sourceNodeId: "bind-finished", sourcePinId: "execOut", targetNodeId: "play", targetPinId: "execIn" },
        { id: "x4", sourceNodeId: "on-line", sourcePinId: "execOut", targetNodeId: "log-line", targetPinId: "execIn" },
        { id: "x5", sourceNodeId: "on-finished", sourcePinId: "execOut", targetNodeId: "log-finished", targetPinId: "execIn" },
        { id: "d1", sourceNodeId: "clip", sourcePinId: "clip", targetNodeId: "bind-line", targetPinId: "target" },
        { id: "d2", sourceNodeId: "clip", sourcePinId: "clip", targetNodeId: "bind-finished", targetPinId: "target" },
        { id: "d3", sourceNodeId: "clip", sourcePinId: "clip", targetNodeId: "play", targetPinId: "target" },
        { id: "d4", sourceNodeId: "on-line", sourcePinId: "OutputDelegate", targetNodeId: "bind-line", targetPinId: "event" },
        { id: "d5", sourceNodeId: "on-finished", sourcePinId: "OutputDelegate", targetNodeId: "bind-finished", targetPinId: "event" },
        { id: "d6", sourceNodeId: "on-line", sourcePinId: "Said", targetNodeId: "log-line", targetPinId: "in_said" },
      ],
    };
    const classId = sceneLayerAssetClassId("overlay");
    const compiled = compileGraph(graph, { assetGuid: classId, registry });
    const reveal = {
      ...slide("reveal", "Reveal", "x", false),
      eventTracks: [{ id: "lines", name: "On Line", inputs: line.pins.map((entry) => ({ ...entry, direction: "in" as const })),
        keys: [{ id: "k", time: 0.25, values: { Text: "Welcome" } }] }],
    };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: { ...scene("Level1", ["overlay", "overlay"]), actors: [] }, playSceneGuid: "level-1",
      sceneLayerLibrary: { overlay: { ...createDefaultSceneLayer(), actors: [createActor("panel", "Panel")], timelineClips: [reveal] } },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{ classId, parentClassId: "SceneLayer", assetGuid: classId, source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints }]);
    runtime.realizePlayWorld();
    runtime.start();
    for (let index = 0; index < 70; index += 1) runtime.tick();
    const layers = runtime.getWorld().getSceneLayers().map((layer) => layer.guid);
    const events = logs(commands).filter((message) => message.startsWith("line:") || message.startsWith("done:"));
    expect(events).toEqual(expect.arrayContaining(layers.flatMap((guid) => [`line:${guid}:Welcome`, `done:${guid}`])));
    expect(events).toHaveLength(4);
    runtime.stop();
  });

  it("plays a clip through its Timeline Asset's Timeline, which re-fires the clip's events", async () => {
    const commands: CommandMessage[] = [];
    const clipClass = "TimelineClip:overlay:reveal";
    const refired = {
      name: "On Line (Reveal)", classId: "Timeline:story", implicitSelf: false,
      pins: [{ name: "Text", typeId: "string", direction: "in" }, { name: "Timeline Clip", typeId: "object", typeClassId: clipClass, direction: "in" }],
    };
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("timeline", TIMELINE_FROM_ASSET_NODE_ID, { "default:timelineAsset": "story" }),
        node("clip", TIMELINE_GET_CLIP_NODE_ID, {
          timelineAssetGuid: "story", timelineClipDocument: "overlay", timelineClipId: "reveal", timelineClipName: "Reveal", timelineClipClassId: clipClass,
        }),
        node("loaded", TIMELINE_LOADED_CLIPS_NODE_ID),
        node("bind", "flow.dispatcher.bind", refired),
        node("play", "timelineClip.play"),
        node("log-loaded", "debug.executeScript", {
          inputs: [{ name: "clips", type: STRING }], outputs: [],
          body: 'ctx.log("log", "Script", "loaded:" + clips.map((entry) => entry.classId).join(","));',
        }),
        node("on-line", "flow.event.custom", { name: "Heard", pins: [
          { name: "Said", typeId: "string", direction: "out" },
          { name: "Clip", typeId: "object", typeClassId: clipClass, direction: "out" },
        ] }),
        node("log-line", "debug.executeScript", {
          inputs: [{ name: "said", type: STRING }, { name: "clip", type: STRING }], outputs: [],
          body: 'ctx.log("log", "Script", "refired:" + said + ":" + clip?.classId);',
        }),
      ],
      edges: [
        { id: "x1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "bind", targetPinId: "execIn" },
        { id: "x2", sourceNodeId: "bind", sourcePinId: "execOut", targetNodeId: "play", targetPinId: "execIn" },
        { id: "x3", sourceNodeId: "play", sourcePinId: "execOut", targetNodeId: "log-loaded", targetPinId: "execIn" },
        { id: "x4", sourceNodeId: "on-line", sourcePinId: "execOut", targetNodeId: "log-line", targetPinId: "execIn" },
        { id: "d1", sourceNodeId: "timeline", sourcePinId: "timeline", targetNodeId: "bind", targetPinId: "target" },
        { id: "d2", sourceNodeId: "timeline", sourcePinId: "timeline", targetNodeId: "clip", targetPinId: "target" },
        { id: "d3", sourceNodeId: "timeline", sourcePinId: "timeline", targetNodeId: "loaded", targetPinId: "target" },
        { id: "d4", sourceNodeId: "clip", sourcePinId: "clip", targetNodeId: "play", targetPinId: "target" },
        { id: "d5", sourceNodeId: "loaded", sourcePinId: "clips", targetNodeId: "log-loaded", targetPinId: "in_clips" },
        { id: "d6", sourceNodeId: "on-line", sourcePinId: "OutputDelegate", targetNodeId: "bind", targetPinId: "event" },
        { id: "d7", sourceNodeId: "on-line", sourcePinId: "Said", targetNodeId: "log-line", targetPinId: "in_said" },
        { id: "d8", sourceNodeId: "on-line", sourcePinId: "Clip", targetNodeId: "log-line", targetPinId: "in_clip" },
      ],
    };
    const classId = sceneLayerAssetClassId("overlay");
    const compiled = compileGraph(graph, { assetGuid: classId, registry });
    const reveal = {
      ...slide("reveal", "Reveal", "x", false),
      timelineAsset: "story",
      eventTracks: [{ id: "lines", name: "On Line", inputs: [{ name: "Text", typeId: "string", direction: "in" as const }],
        keys: [{ id: "k", time: 0.25, values: { Text: "Welcome" } }] }],
    };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: { ...scene("Level1", ["overlay"]), actors: [] }, playSceneGuid: "level-1",
      sceneLayerLibrary: { overlay: { ...createDefaultSceneLayer(), actors: [createActor("panel", "Panel")], timelineClips: [reveal] } },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{ classId, parentClassId: "SceneLayer", assetGuid: classId, source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints }]);
    runtime.realizePlayWorld();
    runtime.start();
    for (let index = 0; index < 30; index += 1) runtime.tick();
    expect(logs(commands).filter((message) => message.startsWith("loaded:") || message.startsWith("refired:")))
      .toEqual([`loaded:${clipClass}`, `refired:Welcome:${clipClass}`]);
    expect(runtime.getWorld().classRegistry.isA("Timeline:story", "Timeline")).toBe(true);
    runtime.stop();
  });
});
