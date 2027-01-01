import type { SceneLayerCanvasDesign } from "@haptic/core";
import { describe, expect, it } from "vitest";
import { isPlayEngineCommandType, type CommandMessage } from "@haptic/bridge";
import {
  createActor,
  createDefaultWaterDefinition,
  createDefaultSceneLayer,
  createDefaultSceneSettings,
  createMeshComponent,
  createText3DComponent,
  type SerializedActor,
  type SerializedScene,
  type SerializedSceneLayer,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import { dynamicRuntimeGeometry } from "./dynamic-runtime-mesh";
import type { CompiledScript } from "./script-host";

/** A Custom canvas of `width` × `height` design pixels, Root Center, fitted to the screen. */
function customCanvas(width: number, height: number): SceneLayerCanvasDesign {
  return { sizeMode: "custom", customSizePx: { width, height }, rootAnchor: "center", scaling: "fitToScreen" };
}


function sceneOf(actors: SerializedActor[]): SerializedScene {
  return {
    name: "Test",
    viewportMode: "3d",
    settings: createDefaultSceneSettings(),
    folders: [],
    actors,
  };
}

function script(source: string, extra?: Partial<CompiledScript>): CompiledScript {
  return {
    assetGuid: "hero-script",
    classId: "Hero",
    parentClassId: "Actor",
    source,
    anchors: [],
    entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
    ...extra,
  };
}

/** Spawns engine class `classId` from an actor in a layer, and from one in the world, where it has no layer. */
async function spawnBare(classId: string): Promise<void> {
  const hud: SerializedSceneLayer = { ...createDefaultSceneLayer(), name: "HUD", actors: [createActor("maker", "Maker", { classId: "Hero" })] };
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: sceneOf([]), sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command) });
  await runtime.loadScripts([script("export function Make(ctx) { ctx.args.out.push(ctx.spawnActor(ctx.args.classId, { position: { x: 10, y: 20, z: 0 } })); }",
    { parentClassId: "SceneLayerActor", entryPoints: [{ name: "Make", event: "Make", isAsync: false }] })]);
  runtime.realizePlayWorld();
  const layer = runtime.createSceneLayer("hud", 0)!;
  const out: Actor[] = [];
  runtime.invokeScriptEvent("Hero", "Make", runtime.getWorld().findActor(`${layer.guid}:maker`)!, { classId, out });
  expect(out[0]).toMatchObject({ classId, sceneLayerId: layer.guid, components: [] });
  expect(out[0]!.scriptTransform.position).toMatchObject({ x: 10, y: 20 });
  runtime.tick();
  expect(runtime.getWorld().findActor(out[0]!.guid)).toBe(out[0]);
  expect(runtime.spawnScriptedActor({ classId })).toBeNull();
  expect(commands.some((command) => command.type === "log" && /spawns only into a Scene Layer/.test(command.message))).toBe(true);
  runtime.removeSceneLayer(layer.guid);
  runtime.tick();
  expect(out[0]!.destroyed).toBe(true);
  runtime.stop();
}

describe("component script API", () => {
  it("sends attached fog volumes to both Play hosts and updates density without rebuilding actor meshes", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: sceneOf([createActor("mist", "Mist", { classId: "Hero", components: [
        { id: "offset", classId: "ActorComponent", properties: {}, transform: { position: [3, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
        { id: "fog", classId: "FogVolumeComponent", parentId: "offset", properties: { shape: "sphere", size: [4, 6, 8] } },
      ] })]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script('export function Update(ctx) { const c = ctx.getComponentById(ctx.self, "fog"); ctx.$setVariableOn(c, "density", 0.4); ctx.$setVariableOn(c, "size", { x: 2, y: 4, z: 6 }); ctx.$setVariableOn(c, "enabled", false); }',
        { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] })]);
      runtime.realizePlayWorld();
      const initial = commands.filter((command) => command.type === "setFogVolumes").at(-1)!;
      expect(isPlayEngineCommandType(initial.type)).toBe(true);
      expect(initial).toMatchObject({ actorId: "mist", volumes: [{ id: "fog", properties: { shape: "sphere", size: [4, 6, 8] },
        transforms: [{ position: [0, 0, 0] }, { position: [3, 0, 0] }] }] });
      const assigns = commands.filter((command) => command.type === "assignMesh").length;
      runtime.invokeScriptEvent("Hero", "Update", runtime.getWorld().findActor("mist")!);
      expect(commands.filter((command) => command.type === "assignMesh")).toHaveLength(assigns);
      expect(commands.filter((command) => command.type === "setFogVolumes").at(-1)).toMatchObject({
        volumes: [{ properties: { shape: "sphere", enabled: false, density: 0.4, size: [2, 4, 6] } }],
      });
    } finally { runtime.stop(); }
  });
  it.each(["WaterLakeComponent", "WaterOceanComponent"])("updates %s dimensions through normal component variables and queries the changed footprint", async (classId) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      waters: { water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } },
      playScene: sceneOf([createActor("lake", "Lake", { classId: "Hero", components: [
        { id: "surface", classId, properties: { assetGuid: "water", width: 2000 } },
      ] })]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script('export function Update(ctx) { const c = ctx.getComponentById(ctx.self, "surface"); ctx.$setVariable("before", ctx.sampleWater({x:500,y:0,z:0}).found); ctx.$setVariableOn(c, "width", 200); ctx.$setVariable("after", ctx.sampleWater({x:500,y:0,z:0}).found); }',
        { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] })]);
      runtime.realizePlayWorld();
      const actor = runtime.getWorld().findActor("lake")!;
      runtime.invokeScriptEvent("Hero", "Update", actor);
      expect(actor.getVariable("before")).toBe(true);
      expect(actor.getVariable("after")).toBe(false);
      expect(commands.filter((command) => command.type === "assignMesh").at(-1)).toMatchObject({
        parts: [{ componentId: "surface", meshKind: "water", water: { width: 200, assetGuid: "water" } }],
      });
    } finally { runtime.stop(); }
  });
  it("writes a project component's own variable without re-sending the actor's mesh", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: sceneOf([createActor("hero", "Hero", { classId: "Hero", components: [
        createMeshComponent("mesh"),
        { id: "stats", classId: "Stats", properties: {}, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
      ] })]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        script('export function Update(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "stats"), "health", 5); }',
          { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] }),
        // Stats is a project component: only its script reads its variables.
        script("export function onBeginPlay() {}", { assetGuid: "stats-script", classId: "Stats", parentClassId: "ActorComponent" }),
      ]);
      runtime.realizePlayWorld();
      const hero = runtime.getWorld().findActor("hero")!;
      const assigns = commands.filter((command) => command.type === "assignMesh").length;
      expect(assigns).toBeGreaterThan(0);
      runtime.invokeScriptEvent("Hero", "Update", hero);
      expect(hero.components.find((component) => component.classId === "Stats")!.getVariable("health")).toBe(5);
      expect(commands.filter((command) => command.type === "assignMesh")).toHaveLength(assigns);
    } finally {
      runtime.stop();
    }
  });

  it("realizes Global Water Volume in Play and queries distant water through the script API", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      waters: { water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } },
      playScene: sceneOf([createActor("global", "Global Water", { classId: "Hero", components: [
        { id: "surface", classId: "GlobalWaterVolumeComponent", properties: { assetGuid: "water", depth: 42 } },
      ] })]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script('export function Update(ctx) { ctx.$setVariable("found", ctx.sampleWater({x:10000,y:-1,z:-10000}).found); }',
        { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] })]);
      runtime.realizePlayWorld();
      const actor = runtime.getWorld().findActor("global")!;
      runtime.invokeScriptEvent("Hero", "Update", actor);
      expect(actor.getVariable("found")).toBe(true);
      expect(commands.filter((command) => command.type === "assignMesh").at(-1)).toMatchObject({
        parts: [{ componentId: "surface", meshKind: "water", water: { kind: "global", depth: 42 } }],
      });
    } finally { runtime.stop(); }
  });
  it("sends Water Removal Volumes to Play rendering and removes their water from queries", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      waters: { water: { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0 } },
      playScene: sceneOf([
        createActor("global", "Global Water", { classId: "Hero", components: [{ id: "surface", classId: "GlobalWaterVolumeComponent", properties: { assetGuid: "water" } }] }),
        createActor("hull", "Hull", { classId: "Hero", transform: { position: [20, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [
          { id: "hole", classId: "WaterRemovalVolumeComponent", properties: { shape: "cylinder", width: 4, height: 2 } },
        ] }),
      ]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script('export function Update(ctx) { ctx.$setVariable("inside", ctx.sampleWater({x:21,y:-0.5,z:0}).found); ctx.$setVariable("outside", ctx.sampleWater({x:24,y:-0.5,z:0}).found); }',
        { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] })]);
      runtime.realizePlayWorld();
      const actor = runtime.getWorld().findActor("global")!;
      runtime.invokeScriptEvent("Hero", "Update", actor);
      expect(actor.getVariable("inside")).toBe(false);
      expect(actor.getVariable("outside")).toBe(true);
      expect(commands.filter((command) => command.type === "assignMesh" && command.parts?.some((part) => part.componentId === "hole")).at(-1)).toMatchObject({
        parts: [{ componentId: "hole", meshKind: "waterRemoval", waterRemoval: { shape: "cylinder", width: 4, height: 2, enabled: true } }],
      });
    } finally { runtime.stop(); }
  });
  it("changes an actor's authored outline without rebuilding its mesh or changing a sibling", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: sceneOf(["a", "b"].map((id) => createActor(id, id, { classId: "Hero", components: [
        createMeshComponent(`${id}-mesh`),
        { id: `${id}-ink`, classId: "OutlineComponent", properties: { width: 1, color: [0.03, 0.03, 0.03] } },
      ] }))), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script('export function Update(ctx) { const c = ctx.getComponentById(ctx.self, "a-ink"); ctx.$setVariableOn(c, "color", { x: 1, y: 0.25, z: 0 }); ctx.$setVariableOn(c, "width", 3); ctx.$setVariableOn(c, "throughMeshes", true); }',
        { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] })]);
      runtime.realizePlayWorld();
      const before = commands.filter((command) => command.type === "assignMesh").length;
      const sibling = commands.filter((command) => command.type === "setActorOutlines" && command.actorId === "b").at(-1);
      runtime.invokeScriptEvent("Hero", "Update", runtime.getWorld().findActor("a")!);
      expect(commands.filter((command) => command.type === "assignMesh")).toHaveLength(before);
      expect(commands.filter((command) => command.type === "setActorOutlines" && command.actorId === "a").at(-1))
        .toMatchObject({ outlines: [{ actorId: "a", id: "a-ink", color: [1, 0.25, 0], width: 3, throughMeshes: true }] });
      expect(commands.filter((command) => command.type === "setActorOutlines" && command.actorId === "b").at(-1)).toBe(sibling);
    } finally { runtime.stop(); }
  });
  it("stores a graph Set Color on a 2D Text as its native RGB, so the text takes the colour instead of the white fallback", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: sceneOf([createActor("hero", "Hero", { classId: "Hero", components: [
        { id: "label", classId: "2DTextComponent", properties: { text: "Go", color: [0.66, 0.41, 0] } },
      ] })]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script('export function Update(ctx) { const c = ctx.getComponentById(ctx.self, "label"); ctx.$setVariableOn(c, "color", { x: 1, y: 0.5, z: 0, w: 1 }); }',
        { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] })]);
      runtime.realizePlayWorld();
      const actor = runtime.getWorld().findActor("hero")!;
      runtime.invokeScriptEvent("Hero", "Update", actor);
      expect(actor.components.find((component) => component.classId === "2DTextComponent")?.getVariable("color")).toEqual([1, 0.5, 0]);
      const sent = JSON.stringify(commands.filter((command) => command.type === "assignMesh").at(-1));
      expect(sent).toContain('"color":[1,0.5,0]');
    } finally { runtime.stop(); }
  });
  it("emits a spring arm with its attached camera beside a mesh and re-emits script lag writes", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: sceneOf([createActor("hero", "Hero", { classId: "Hero", components: [
        createMeshComponent("body"),
        { id: "arm", classId: "SpringArmComponent", properties: { armLength: 3, enableRotationLag: true } },
        { id: "cam", classId: "CameraComponent", parentId: "arm", properties: { nearClip: 0.2 } },
      ] })]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script('export function Update(ctx) { const c = ctx.getComponentById(ctx.self, "arm"); ctx.$setVariableOn(c, "armLength", 6); ctx.$setVariableOn(c, "rotationLagSpeed", 4); }',
        { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] })]);
      runtime.realizePlayWorld();
      const assigns = () => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> =>
        command.type === "assignMesh" && Boolean(command.parts?.some((part) => part.meshKind === "springarm")));
      expect(assigns().at(-1)).toMatchObject({
        camera: { nearClip: 0.2 },
        parts: [
          { componentId: "body", meshKind: "box" },
          { componentId: "arm", meshKind: "springarm", parentId: null, springArm: { armLength: 3, enableRotationLag: true } },
          { componentId: "cam", meshKind: "camera", parentId: "arm" },
        ],
      });
      runtime.invokeScriptEvent("Hero", "Update", runtime.getWorld().findActor("hero")!);
      expect(assigns().at(-1)?.parts?.[1]?.springArm).toMatchObject({ armLength: 6, rotationLagSpeed: 4 });
    } finally { runtime.stop(); }
  });
  it("updates a rectangular emitter alongside a render mesh through native component variables", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1,
      playScene: sceneOf([createActor("panel", "Panel", { classId: "Hero", components: [
        createMeshComponent("mesh"),
        { id: "area", classId: "AreaRectLightComponent", properties: { width: 2, textureGuid: "pattern" } },
      ] })]), onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([script('export function onBeginPlay(ctx) { const c = ctx.getComponentById(ctx.self, "area"); ctx.$setVariableOn(c, "width", 4); }')]);
    runtime.realizePlayWorld();
    const emissions = commands.filter((command) => command.type === "setAreaLights");
    expect(emissions.at(-1)).toMatchObject({ lights: [{ id: "area", properties: { width: 4, textureGuid: "pattern" } }] });
    expect(commands.some((command) => command.type === "assignMesh" && command.meshKind === "box")).toBe(true);
    runtime.stop();
  });
  it("sends an actor's 2D lights and a sprite's Shading Mode, and resends the lights when a script writes one", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1,
      playScene: sceneOf([createActor("lamp", "Lamp", { classId: "Hero", components: [
        { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: null, shadingMode: "3d" } },
        { id: "glow", classId: "Light2DComponent", properties: { radius: 4, outerAngle: 90 } },
      ] })]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script('export function Update(ctx) { const c = ctx.getComponentById(ctx.self, "glow"); ctx.$setVariableOn(c, "intensity", 3); }',
        { entryPoints: [{ name: "Update", event: "Update", isAsync: false }] })]);
      runtime.realizePlayWorld();
      const lights = () => commands.filter((command): command is Extract<CommandMessage, { type: "setLights2D" }> => command.type === "setLights2D");
      expect(lights().at(-1)?.lights).toEqual([{ id: "glow", transforms: [expect.any(Object)], properties: {
        enabled: true, lightKind: "point", color: [1, 1, 1], intensity: 1, radius: 4, innerRadius: 0, outerAngle: 90, innerAngle: 90, castShadows: true,
      } }]);
      const sprite = commands.find((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh");
      // The sprite is the actor's one visual (a 2D Light is not one), so the mode rides on the command itself.
      expect(sprite).toMatchObject({ meshKind: "sprite", shadingMode: "3d" });
      runtime.invokeScriptEvent("Hero", "Update", runtime.getWorld().findActor("lamp")!);
      expect(lights().at(-1)?.lights[0]?.properties.intensity).toBe(3);
    } finally { runtime.stop(); }
  });
  it("resends the lights, fog, decals, probes and captures a moved component carries, and only those", async () => {
    const commands: CommandMessage[] = [];
    const at = (x: number) => ({ position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: sceneOf([createActor("rig", "Rig", { classId: "Hero", components: [
        createMeshComponent("mesh"),
        { id: "glow", classId: "Light2DComponent", properties: {}, transform: at(1) },
        { id: "panel", classId: "AreaRectLightComponent", properties: {}, transform: at(2) },
        { id: "arm", classId: "ActorComponent", properties: {}, transform: at(3) },
        { id: "fog", classId: "FogVolumeComponent", parentId: "arm", properties: {} },
        { id: "decal", classId: "DecalComponent", parentId: "arm", properties: {} },
        { id: "lens", classId: "RenderTargetCaptureComponent", parentId: "arm", properties: {} },
        { id: "probe", classId: "ReflectionProbeComponent", properties: {} },
      ] })]), onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([script(`
        const move = (ctx, id, x) => ctx.setComponentTransform(ctx.getComponentById(ctx.self, id), "position", { x, y: 0, z: 0 }, "relative");
        export function MoveLights(ctx) { move(ctx, "glow", 50); move(ctx, "panel", 60); }
        export function MoveArm(ctx) { move(ctx, "arm", 70); }
        export function MoveMesh(ctx) { move(ctx, "mesh", 80); }`,
      { entryPoints: ["MoveLights", "MoveArm", "MoveMesh"].map((name) => ({ name, event: name, isAsync: false })) })]);
      runtime.realizePlayWorld();
      const rig = runtime.getWorld().findActor("rig")!;
      const sent = (event: string) => {
        commands.length = 0;
        runtime.invokeScriptEvent("Hero", event, rig);
        return Object.fromEntries(commands.map((command) => [command.type, command]));
      };
      const lights = sent("MoveLights");
      expect(Object.keys(lights).sort()).toEqual(["setAreaLights", "setComponentTransforms", "setLights2D"]);
      expect(lights.setLights2D).toMatchObject({ lights: [{ id: "glow", transforms: [{ position: [50, 0, 0] }] }] });
      expect(lights.setAreaLights).toMatchObject({ lights: [{ id: "panel", transforms: [{ position: [60, 0, 0] }] }] });
      // A parent carries its children: the fog volume, decal and capture lens under the arm follow it.
      const arm = sent("MoveArm");
      expect(Object.keys(arm).sort()).toEqual(["configureRenderTargetCapture", "setComponentTransforms", "setDecals", "setFogVolumes"]);
      expect(arm.setFogVolumes).toMatchObject({ volumes: [{ id: "fog", transforms: [{ position: [0, 0, 0] }, { position: [70, 0, 0] }] }] });
      expect(arm.setDecals).toMatchObject({ decals: [{ id: "decal", transforms: [{ position: [0, 0, 0] }, { position: [70, 0, 0] }] }] });
      expect(arm.configureRenderTargetCapture).toMatchObject({ transform: { position: { x: 70, y: 0, z: 0 } } });
      // A component that carries none of them resends none: a probe would capture again for a mesh that only spins.
      expect(Object.keys(sent("MoveMesh"))).toEqual(["setComponentTransforms"]);
    } finally { runtime.stop(); }
  });
  it("sends a 2D body's solid collider outlines as its 2D shadow casters, and none for a trigger", () => {
    const commands: CommandMessage[] = [];
    const scene = sceneOf([
      createActor("crate", "Crate", { components: [
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
        { id: "box", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 1, y: 0.5 } } } },
      ] }),
      createActor("zone", "Zone", { components: [
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
        { id: "trigger", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 1, y: 1 } }, isTrigger: true } },
      ] }),
      createActor("wall", "Wall", { components: [{ id: "volume", classId: "BlockingVolumeComponent", properties: {} }] }),
    ]);
    scene.settings.physicsWorld = "2d";
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, physicsWorld: "2d",
      playScene: scene, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      const sent = commands.filter((command): command is Extract<CommandMessage, { type: "setOccluders2D" }> => command.type === "setOccluders2D");
      expect(sent.filter((command) => command.shapes.length)).toHaveLength(1);
      expect(sent.find((command) => command.shapes.length)!.shapes).toEqual([{ closed: true, points: [-1, -0.5, 1, -0.5, 1, 0.5, -1, 0.5] }]);
      // A Blocking Volume casts its published box (1 m, 100 units, at scale 1) in its body's frame once physics has built it.
      expect(sent.find((command) => command.bodyShapes?.length)!.bodyShapes).toEqual([{ closed: true, points: [-50, -50, 50, -50, 50, 50, -50, 50] }]);
    } finally { runtime.stop(); }
  });
  it("sends a Sprite's Light Only shapes with no body, and none for a Physics Only Collider or Sprite shape", () => {
    const commands: CommandMessage[] = [];
    const scene = sceneOf([
      createActor("shade", "Shade", { components: [
        { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "shade-sprite" } },
      ] }),
      createActor("wall", "Wall", { components: [
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
        { id: "box", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 1, y: 0.5 } }, blocks: "physics" } },
      ] }),
    ]);
    scene.settings.physicsWorld = "2d";
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, physicsWorld: "2d", pixelsPerUnit: 100,
      sprites: { "shade-sprite": {
        textureGuid: null, pixelsPerUnit: 100, pivot: { x: 0.5, y: 0.5 }, width: 100, height: 100,
        collision: [
          { kind: "box", x: 0, y: 0, width: 0.5, height: 1, blocks: "light" },
          { kind: "box", x: 0.5, y: 0, width: 0.5, height: 1, blocks: "physics" },
        ],
      } },
      playScene: scene, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      const sent = commands.filter((command): command is Extract<CommandMessage, { type: "setOccluders2D" }> => command.type === "setOccluders2D");
      expect(sent).toHaveLength(1);
      expect(sent[0]!.shapes).toEqual([{ closed: true, points: [-0.5, -0.5, 0, -0.5, 0, 0.5, -0.5, 0.5] }]);
      const shade = runtime.getWorld().findActor("shade")!;
      expect(runtime.getPhysicsSync()!.publishedColliders(shade)).toBeUndefined();
    } finally { runtime.stop(); }
  });
  it("Set Text updates the component text, refreshes the mesh, and fires On Text Changed", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      playScene: {
        name: "Label",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("label", "Label", {
            classId: "Hero",
            components: [createText3DComponent("text-1")],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    const script: CompiledScript = {
      assetGuid: "hero-script",
      classId: "Hero",
      parentClassId: "Actor",
      source: [
        "export function onBeginPlay(ctx) {",
        '  const c = ctx.getComponentById(ctx.self, "text-1");',
        '  ctx.callComponentFunction(c, "setText", { text: "Hi" });',
        "}",
        "export function onTextChanged(ctx) {",
        '  ctx.log("log", "Changed", String(ctx.args.text ?? ""));',
        "}",
      ].join("\n"),
      anchors: [],
      entryPoints: [
        { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
        {
          name: "onTextChanged",
          event: "onTextChanged",
          isAsync: false,
          componentId: "text-1",
        },
      ],
    };
    await runtime.loadScripts([script]);
    runtime.realizePlayWorld();
    const actor = runtime.getWorld().findActor("label");
    const text = actor?.components.find((c) => c.guid === "text-1");
    expect(text?.getVariable("text")).toBe("Hi");
    expect(
      commands.some(
        (command) =>
          command.type === "log" &&
          command.category === "Changed" &&
          command.message === "Hi",
      ),
    ).toBe(true);
    const assigns = commands.filter(
      (command) =>
        command.type === "assignMesh" &&
        "text3d" in command &&
        command.text3d?.text === "Hi",
    );
    expect(assigns.length).toBeGreaterThan(0);
    runtime.stop();
  });

  it.each([
    {
      name: "Set Light Range emits setLight with the live range",
      component: { id: "c-1", classId: "LightComponent", properties: { lightKind: "point", range: 10, intensity: 1 } },
      writes: { range: 25 },
      expected: { type: "setLight", componentId: "c-1", light: expect.objectContaining({ range: 25 }) },
    },
    {
      name: "Set Camera Near Clip re-emits assignMesh with the live clip",
      component: { id: "c-1", classId: "CameraComponent", properties: { projectionMode: "perspective", nearClip: 0.1 } },
      writes: { nearClip: 0.5 },
      expected: { type: "assignMesh", camera: expect.objectContaining({ nearClip: 0.5 }) },
    },
    {
      name: "Set Mesh materialGuid emits assignMaterial",
      component: (() => {
        const mesh = createMeshComponent("c-1", "box");
        mesh.properties.materialGuid = null;
        return mesh;
      })(),
      writes: { materialGuid: "mat-rock" },
      expected: { type: "assignMaterial", materialAssetGuid: "mat-rock" },
    },
    {
      name: "Set Sprite sortingLayer stamps sorting on assignMesh",
      component: { id: "c-1", classId: "SpriteComponent", properties: { sortingLayer: "Default", orderInLayer: 0 } },
      writes: { sortingLayer: "UI", orderInLayer: 3 },
      expected: { type: "assignMesh", sortingLayer: "UI", orderInLayer: 3 },
    },
    {
      // A placed Sprite's authored asset must not keep drawing after Set Sprite.
      name: "Set Sprite re-emits assignMesh with the new Sprite",
      component: { id: "c-1", classId: "SpriteComponent", properties: { assetGuid: "idle", sortingLayer: "Default", orderInLayer: 0 } },
      writes: { assetGuid: "walk" },
      expected: { type: "assignMesh", meshKind: "sprite", meshAssetGuid: "walk" },
    },
    {
      // Beside another visual, as a part of its actor.
      name: "Set Texture on a 2D Texture draws the new Texture",
      component: { id: "c-1", classId: "2DTextureComponent", properties: { textureGuid: "closed" } },
      beside: { id: "c-2", classId: "2DTextureComponent", properties: {} },
      writes: { textureGuid: "open" },
      expected: { type: "assignMesh", meshAssetGuid: "open", parts: [{ componentId: "c-1", meshAssetGuid: "open" }, { componentId: "c-2" }] },
    },
    {
      name: "Set Texture to none on a 2D Texture leaves its plain square",
      component: { id: "c-1", classId: "2DTextureComponent", properties: { textureGuid: "closed" } },
      writes: { textureGuid: null },
      expected: { type: "assignMesh", meshKind: "2dtexture", meshAssetGuid: null },
    },
    {
      name: "Set Text Material leaves a 2D Text without a Font on the project's Default Font",
      component: { id: "c-1", classId: "2DTextComponent", properties: { text: "Hi", fontAssetGuid: null, materialGuid: "gold" } },
      writes: { materialGuid: "silver" },
      expected: { type: "assignMesh", text2d: { fontAssetGuid: null, materialGuid: "silver" } },
    },
    {
      name: "Set Particle System to none takes the effect away",
      component: { id: "c-1", classId: "ParticleComponent", properties: { particleSystemGuid: "sys-1" } },
      writes: { particleSystemGuid: null },
      expected: { type: "assignParticle", actorGuid: "target", componentId: "c-1", particleSystemGuid: null },
    },
    {
      name: "Set Particle System re-emits assignParticle with guid and sorting",
      component: {
        id: "c-1",
        classId: "ParticleComponent",
        properties: { particleSystemGuid: "sys-1", playOnStart: false, sortingLayer: "Default", orderInLayer: 0 },
      },
      writes: { particleSystemGuid: "sys-2", sortingLayer: "Foreground", orderInLayer: 4 },
      expected: {
        type: "assignParticle",
        actorGuid: "target",
        componentId: "c-1",
        particleSystemGuid: "sys-2",
        sortingLayer: "Foreground",
        orderInLayer: 4,
      },
    },
  ])("$name", async ({ component, beside, writes, expected }) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: sceneOf([createActor("target", "Target", { classId: "Hero", components: beside ? [component, beside] : [component] })]),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onBeginPlay(ctx) {",
          '  const c = ctx.getComponentById(ctx.self, "c-1");',
          ...Object.entries(writes).map(([key, value]) => `  ctx.$setVariableOn(c, ${JSON.stringify(key)}, ${JSON.stringify(value)});`),
          "}",
        ].join("\n"),
      ),
    ]);
    runtime.realizePlayWorld();
    const emitted = commands.filter((command) => command.type === expected.type);
    expect(emitted.at(-1)).toMatchObject(expected);
    runtime.stop();
  });
  it("does what Event Tick tells an actor it spawned right after its Begin Play, in the order it was told", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 1 / 60,
      playScene: sceneOf([createActor("hero", "Hero", { classId: "Hero" })]), onCommand: (command) => commands.push(command) });
    const event = (name: string) => ({ name, event: name, isAsync: false });
    await runtime.loadScripts([
      script(`
export function onTick(ctx) {
  if (ctx.tickIndex !== 1) return;
  const ball = ctx.spawnActor("Ball"), lost = ctx.spawnActor("Ball");
  const impulse = { x: 400, y: 0, z: 0 }, told = { value: "first", from: ctx.self };
  ctx.invokeCustomEvent(ball, "Told", told);
  ctx.addImpulse(ball, impulse, 1);
  // A call keeps the values it was made with.
  impulse.x = told.value = 0;
  ctx.callComponentFunction(ctx.getComponent(ball, "AudioComponent"), "playAudio", {});
  ctx.setPhysicsVelocity(ball, false, { x: 200, y: 0, z: 0 }, true);
  ctx.invokeFunction(ball, "arm", { value: "second" });
  ctx.callInterface(ball, "iface", "arm", { value: "third" });
  ctx.invokeCustomEvent(ctx.getComponent(ball, "Fuse"), "Told", { value: "fourth", from: ball });
  ctx.log("log", "saw", "weighs " + ctx.invokeFunction(ball, "weigh", {}).Weight);
  ctx.invokeCustomEvent(lost, "Told", { value: "lost", from: ctx.self });
  ctx.destroyActor(lost);
}`, { entryPoints: [event("onTick")] }),
      script(`
export function onBeginPlay(ctx) { ctx.log("log", "saw", "begins"); }
export function Told(ctx) { ctx.log("log", "saw", ctx.args.value + " from " + ctx.args.from.classId); }
export function arm(ctx) { ctx.log("log", "saw", ctx.args.value); return {}; }
export function weigh(ctx) { ctx.log("log", "saw", "weighed"); return { Weight: 5 }; }`, {
        assetGuid: "ball-script", classId: "Ball",
        entryPoints: [event("onBeginPlay"), event("Told"), { name: "arm", isAsync: false },
          { name: "weigh", isAsync: false, title: "Weigh", inputs: [], outputs: ["Weight"] }],
        implementedInterfaces: ["iface"], interfaceImplementations: [{ interfaceGuid: "iface", method: "arm", exportName: "arm" }],
        components: [
          { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 0, linearDamping: 0 } },
          { id: "shape", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 5, y: 5, z: 5 } } } },
          { id: "sound", classId: "AudioComponent", properties: { audioAssetGuid: "beep", playOnStart: false } },
          { id: "fuse", classId: "Fuse", properties: {} },
        ] }),
      script(`
let ticked = false;
export function onTick(ctx) { if (!ticked) ctx.log("log", "saw", "fuse ticks"); ticked = true; }
export function Told(ctx) { ctx.log("log", "saw", ctx.args.value + " from " + ctx.args.from.classId); }`, {
        assetGuid: "fuse-script", classId: "Fuse", parentClassId: "ActorComponent", entryPoints: [event("onTick"), event("Told")] }),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    for (let tick = 0; tick < 3; tick++) runtime.tick();
    const log = commands.flatMap((command) => command.type === "log" && command.category !== "input" ? [command.message] : []);
    expect(log).toEqual([
      '"Weigh" was called on a Ball spawned in the same tick, before its Begin Play. It runs right after Begin Play, so its outputs are empty here. Read them in a later tick, for example after Delay One Tick.',
      "weighs undefined",
      // The one destroyed in its own tick begins play too, and is gone before what it was told.
      "begins", "begins",
      "first from Hero", "second", "third", "fourth from Ball", "weighed", "fuse ticks",
    ]);
    const ball = runtime.getWorld().getActors().find((actor) => actor.classId === "Ball")!;
    // 400 on 1 kg and 200 more are 600 units a second: 10 a tick, in the tick that spawned it and the next.
    expect(ball.transform.position.x).toBeCloseTo(20);
    expect(commands.filter((command) => command.type === "playSound")).toMatchObject([{ assetGuid: "beep", emitterActorGuid: ball.guid }]);
    runtime.stop();
  });

  it("shapes the Dynamic Mesh and Deformer of an actor Event Tick spawned after its Begin Play too", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 1 / 60,
      playScene: sceneOf([createActor("maker", "Maker", { classId: "Maker" })]), onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([
      script(`
let done = false;
export function onTick(ctx) {
  if (done) return;
  done = true;
  const made = ctx.spawnActor("Shape");
  const call = (component, name, args) => ctx.callComponentFunction(ctx.getComponent(made, component), name, args);
  // A buffer Code fills again for its next mesh.
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  call("DynamicRuntimeMeshComponent", "setDynamicMeshGeometry", { positions, indices: [0, 1, 2], normals: [], uvs: [] });
  positions.fill(9);
  call("DynamicRuntimeMeshComponent", "updateDynamicMeshVertices", { firstVertex: 2, positions: [0, 5, 0], normals: [], uvs: [] });
  call("DeformerComponent", "setDeformerControlPointOffset", { index: 0, offset: { x: 1, y: 2, z: 3 } });
  call("DeformerComponent", "resetDeformerControlPoints", {});
  call("DeformerComponent", "setDeformerControlPointOffset", { index: 1, offset: { x: 4, y: 5, z: 6 } });
}`, { assetGuid: "maker-script", classId: "Maker", entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] }),
      script("", { assetGuid: "shape-script", classId: "Shape", entryPoints: [], components: [
        { id: "mesh", classId: "DynamicRuntimeMeshComponent", properties: {} }, { id: "cage", classId: "DeformerComponent", properties: {} },
      ] }),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    for (let tick = 0; tick < 3; tick++) runtime.tick();
    const made = runtime.getWorld().getActors().find((actor) => actor.classId === "Shape")!;
    const offsets = made.components.find((component) => component.classId === "DeformerComponent")!.getVariable("offsets") as number[];
    expect(offsets.slice(0, 6)).toEqual([0, 0, 0, 4, 5, 6]);
    const geometry = dynamicRuntimeGeometry(made.components.find((component) => component.classId === "DynamicRuntimeMeshComponent")!)!;
    expect([...geometry.positions]).toEqual([0, 0, 0, 1, 0, 0, 0, 5, 0]);
    expect(commands.some((command) => command.type === "dynamicMeshUpdate" || command.type === "assignMesh")).toBe(true);
    runtime.stop();
  });

  it("tells the 2D components of an actor Event Tick spawned after its Begin Play too", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "Menu" })];
    const painted: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, playScene: sceneOf([]),
      sceneLayerLibrary: { menu: layer }, onCommand: (command) => { if (command.type === "setPainter2D") painted.push(command); } });
    await runtime.loadScripts([
      script(`
let done = false;
export function onTick(ctx) {
  if (done) return;
  done = true;
  const row = ctx.spawnActor("Row");
  const call = (component, name, args) => ctx.callComponentFunction(ctx.getComponent(row, component), name, args);
  call("2DSliderComponent", "setUIControlValue", { value: 0.5 });
  call("2DSliderComponent", "incrementUIControl", { delta: 1 });
  call("2DSliderComponent", "setFocusTarget", {});
  call("2DPainterComponent", "painterDrawCircle", { center: { x: 0, y: 0 }, radius: 5 });
}`, { assetGuid: "menu-script", classId: "Menu", parentClassId: "SceneLayerActor", entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] }),
      script("", { assetGuid: "row-script", classId: "Row", parentClassId: "SceneLayerActor", entryPoints: [], components: [
        { id: "volume", classId: "2DSliderComponent", properties: { step: 0.25 } },
        { id: "ink", classId: "2DPainterComponent", properties: { clearEachFrame: false } },
      ] }),
    ]);
    runtime.realizePlayWorld();
    runtime.createSceneLayer("menu");
    runtime.start();
    for (let tick = 0; tick < 3; tick++) runtime.tick();
    const slider = runtime.getWorld().getActors().find((actor) => actor.classId === "Row")!.components.find((component) => component.classId === "2DSliderComponent")!;
    expect(slider.getVariable("value")).toBe(0.75);
    expect(slider.getVariable("focused")).toBe(true);
    expect(painted.at(-1)).toMatchObject({ painter: { commands: [{ kind: "draw" }] } });
    runtime.stop();
  });

  it("runs On Text Changed of an actor Event Tick spawned after its Begin Play, once for each text it was given", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 1 / 60,
      playScene: sceneOf([createActor("hero", "Hero", { classId: "Hero" })]), onCommand: (command) => commands.push(command) });
    const event = (name: string, componentId?: string) => ({ name, event: name, isAsync: false, ...(componentId ? { componentId } : {}) });
    await runtime.loadScripts([
      script(`
export function onTick(ctx) {
  if (ctx.tickIndex !== 1) return;
  const sign = ctx.spawnActor("Sign"), lost = ctx.spawnActor("Sign"), text = ctx.getComponent(sign, "Text3DComponent");
  ctx.callComponentFunction(text, "setText", { text: "One" });
  ctx.$setVariableOn(text, "text", "Two");
  ctx.invokeCustomEvent(sign, "Told", {});
  ctx.log("log", "saw", "reads " + text.getVariable("text"));
  ctx.callComponentFunction(ctx.getComponent(lost, "Text3DComponent"), "setText", { text: "Lost" });
  ctx.destroyActor(lost);
}`, { entryPoints: [event("onTick")] }),
      script(`
export function onBeginPlay(ctx) { ctx.log("log", "saw", "begins"); }
export function onTextChanged(ctx) {
  ctx.log("log", "saw", "changed to " + ctx.args.text);
  ctx.callComponentFunction(ctx.getComponentById(ctx.self, "label"), "setText", { text: "Two!" });
}
export function Told(ctx) { ctx.log("log", "saw", "told"); }`, {
        assetGuid: "sign-script", classId: "Sign",
        entryPoints: [event("onBeginPlay"), event("onTextChanged", "label"), event("Told")],
        components: [{ id: "label", classId: "Text3DComponent", properties: { text: "" } }] }),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    for (let tick = 0; tick < 3; tick++) runtime.tick();
    runtime.stop();
    const log = commands.flatMap((command) => command.type === "log" && command.category === "saw" ? [command.message] : []);
    // Its own handler's text applies without running it again.
    expect(log).toEqual(["reads Two", "begins", "begins", "changed to One", "changed to Two", "told"]);
  });

  it("Set RigidBody mass updates the physics backend, not only the Map", async () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      playScene: sceneOf([
        createActor("hero", "Hero", {
          classId: "Hero",
          components: [
            {
              id: "rb",
              classId: "RigidBodyComponent",
              properties: {
                motionType: "dynamic",
                mass: 1,
                gravityScale: 0,
                linearDamping: 0,
              },
            },
            {
              id: "col",
              classId: "ColliderComponent",
              properties: {
                shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
              },
            },
          ],
        }),
      ]),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onTick(ctx) {",
          "  if (ctx.tickIndex !== 1) return;",
          '  const rb = ctx.getComponentById(ctx.self, "rb");',
          '  ctx.$setVariableOn(rb, "mass", 10);',
          "  ctx.addImpulse(ctx.self, { x: 10, y: 0, z: 0 }, 1);",
          "}",
        ].join("\n"),
        {
          entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
        },
      ),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    runtime.tick();
    expect(runtime.getWorld().findActor("hero")?.transform.position.x).toBeCloseTo(
      1 / 60,
      5,
    );
    runtime.stop();
  });

  it("drops a non-finite impulse instead of driving the body to an infinite position", async () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      playScene: sceneOf([
        createActor("hero", "Hero", {
          classId: "Hero",
          components: [
            { id: "rb", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 0, linearDamping: 0 } },
            { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } },
          ],
        }),
      ]),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onTick(ctx) {",
          "  if (ctx.tickIndex !== 1) return;",
          "  ctx.addImpulse(ctx.self, { x: 1 / 0, y: 0, z: 0 }, 1);",
          "}",
        ].join("\n"),
        { entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] },
      ),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    runtime.tick();
    expect(runtime.getWorld().findActor("hero")?.transform.position.x).toBe(0);
    runtime.stop();
  });

  it("Set Collider isTrigger updates the live backend", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      playScene: sceneOf([
        createActor("sensor", "Sensor", {
          classId: "Hero",
          components: [
            {
              id: "rb",
              classId: "RigidBodyComponent",
              properties: { motionType: "kinematic", mass: 1, gravityScale: 0 },
            },
            {
              id: "col-sensor",
              classId: "ColliderComponent",
              properties: {
                shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
                isTrigger: false,
              },
            },
          ],
        }),
        createActor("other", "Other", {
          transform: {
            position: [0.25, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [
            {
              id: "rb-b",
              classId: "RigidBodyComponent",
              properties: { motionType: "kinematic", mass: 1, gravityScale: 0 },
            },
            {
              id: "col-b",
              classId: "ColliderComponent",
              properties: {
                shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
              },
            },
          ],
        }),
      ]),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onTick(ctx) {",
          "  if (ctx.tickIndex !== 1) return;",
          '  const col = ctx.getComponentById(ctx.self, "col-sensor");',
          '  ctx.$setVariableOn(col, "isTrigger", true);',
          "}",
          "export function onBeginOverlap(ctx) {",
          '  ctx.log("log", "Overlap", "yes");',
          "}",
        ].join("\n"),
        {
          entryPoints: [
            { name: "onTick", event: "onTick", isAsync: false },
            {
              name: "onBeginOverlap",
              event: "onBeginOverlap",
              isAsync: false,
              componentId: "col-sensor",
            },
          ],
        },
      ),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    expect(
      commands.some(
        (command) => command.type === "log" && command.category === "Overlap",
      ),
    ).toBe(false);
    runtime.tick();
    expect(
      commands.some(
        (command) => command.type === "log" && command.category === "Overlap",
      ),
    ).toBe(true);
    runtime.stop();
  });

  it("writes a top-level layer actor's design pose and Canvas slot from scripts, and the layout follows the view", async () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      settings: { ...createDefaultSceneLayer().settings, canvas: customCanvas(1600, 900) },
      actors: [
        createActor("badge", "Badge", {
          classId: "Hero",
          transform: { position: [-700, 400, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          components: [{ id: "texture", classId: "2DTextureComponent", properties: {} }],
          canvasSlot: { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 0, anchorMaxY: 0 },
        }),
        createActor("pin", "Pin", { classId: "Hero", parentId: "badge" }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: sceneOf([]),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onBeginPlay(ctx) {",
          "  if (ctx.self.getVariable(\"parentId\")) {",
          "    ctx.setLayoutBlock(ctx.self, \"canvas\", { alignment: { x: 0, y: 0 } });",
          "    return;",
          "  }",
          "  ctx.setLayoutBlock(ctx.self, \"canvas\", { anchorMin: { x: 1, y: 0 }, anchorMax: { x: 1, y: 0 } });",
          "  ctx.setActorLocation(ctx.self, { x: 600, y: 350, z: 0 });",
          "}",
        ].join("\n"),
      ),
    ]);
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0)!;
    const badge = runtime.getWorld().findActor(`${layer.guid}:badge`)!;
    expect(badge.getVariable("canvasSlot")).toEqual({ anchorMinX: 1, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 });
    // A 3200 × 900 window shows the 1600 × 900 canvas widened to 3200 × 900: the top-right corner moves 800 pixels right,
    // and the design position the script wrote moves with it.
    runtime.applySceneLayerResize(3200, 900);
    expect(badge.transform.position.x).toBeCloseTo(1400);
    expect(badge.transform.position.y).toBeCloseTo(350);
    // A child has no Canvas slot: the write warns and stores nothing.
    expect(runtime.getWorld().findActor(`${layer.guid}:pin`)?.getVariable("canvasSlot")).toBeUndefined();
    expect(commands.some((command) => command.type === "log" && command.severity === "warning" && /no parent/.test(String(command.message)))).toBe(true);
    runtime.stop();
  });

  it("measures distances between Scene Layer actors where they are drawn, while the actor's own location is its place on the canvas", async () => {
    const slot = { anchorMinX: 1, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 };
    const at = (x: number, y: number) => ({ position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(), name: "HUD",
      settings: { ...createDefaultSceneLayer().settings, canvas: customCanvas(1600, 900) },
      actors: [
        createActor("corner", "Corner", { classId: "SceneLayerActor", transform: at(600, 300), canvasSlot: slot }),
        createActor("held", "Held", { classId: "SceneLayerActor", parentId: "corner", transform: at(10, 0) }),
        createActor("middle", "Middle", { classId: "Hero" }),
      ],
    };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: sceneOf([]), sceneLayerLibrary: { hud } });
    await runtime.loadScripts([script([
      "export function Measure(ctx, dt, tick, args) {",
      "  const [corner, held] = ctx.args.others;",
      "  const near = ctx.findNearestActor({ x: 1400, y: 300, z: 0 }, [ctx.self, held, corner]);",
      "  ctx.args.out.push({ corner: ctx.getActorWorldLocation(corner).x, distance: Math.round(ctx.actorDistance(ctx.self, corner)),",
      "    direction: Math.round(ctx.directionToActor(corner, ctx.self).x * 1000) / 1000, nearest: near.actor === corner ? 'corner' : 'held', nearestDistance: Math.round(near.distance),",
      "    held: Math.round(ctx.getActorWorldLocation(held).x), heldDistance: Math.round(ctx.actorDistance(corner, held)) });",
      "}",
    ].join("\n"), { parentClassId: "SceneLayerActor", entryPoints: [{ name: "Measure", event: "Measure", isAsync: false }] })]);
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0)!;
    const find = (id: string) => runtime.getWorld().findActor(`${layer.guid}:${id}`)!;
    const out: unknown[] = [];
    for (const width of [1600, 3200]) {
      runtime.applySceneLayerResize(width, 900);
      runtime.invokeScriptEvent("Hero", "Measure", find("middle"), { others: [find("corner"), find("held")], out });
    }
    // The canvas's own size draws every actor at its place; the wide view draws the corner 800 pixels further right.
    expect(out).toEqual([
      { corner: 600, distance: 671, direction: -0.894, nearest: "held", nearestDistance: 790, held: 610, heldDistance: 10 },
      { corner: 600, distance: 1432, direction: -0.978, nearest: "corner", nearestDistance: 0, held: 1410, heldDistance: 10 },
    ]);
    expect(find("corner").transform.position.x).toBeCloseTo(1400);
    runtime.stop();
  });

  it("spawns the bare Scene Layer Actor into the layer of the actor that spawns it", async () => {
    await spawnBare("SceneLayerActor");
  });

  it("spawns the bare Scene Layer Actor Switcher into the layer of the actor that spawns it", async () => {
    await spawnBare("SceneLayerActorSwitcher");
  });

  it("Particle Play stamps componentId on setParticlePlaying", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: sceneOf([
        createActor("fx", "Sparks", {
          classId: "Hero",
          components: [
            {
              id: "particle-1",
              classId: "ParticleComponent",
              properties: { particleSystemGuid: "sys-1", playOnStart: false },
            },
          ],
        }),
      ]),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onBeginPlay(ctx) {",
          '  const c = ctx.getComponentById(ctx.self, "particle-1");',
          '  ctx.callComponentFunction(c, "playParticles", {});',
          "}",
        ].join("\n"),
      ),
    ]);
    runtime.realizePlayWorld();
    expect(
      commands.filter((command) => command.type === "setParticlePlaying"),
    ).toEqual([
      {
        type: "setParticlePlaying",
        actorGuid: "fx",
        componentId: "particle-1",
        playing: true,
        // Every Play names its generation, which the render host echoes when playback ends.
        generation: 1,
      },
    ]);
    runtime.stop();
  });

  it("Set Audio Volume emits setVoiceGain for the live voice", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: sceneOf([
        createActor("speaker", "Speaker", {
          classId: "Hero",
          components: [
            {
              id: "audio-1",
              classId: "AudioComponent",
              properties: {
                audioAssetGuid: "jump",
                playOnStart: true,
                volume: 1,
              },
            },
          ],
        }),
      ]),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onBeginPlay(ctx) {",
          '  const c = ctx.getComponentById(ctx.self, "audio-1");',
          '  ctx.$setVariableOn(c, "volume", 0.25);',
          "}",
        ].join("\n"),
      ),
    ]);
    runtime.realizePlayWorld();
    expect(
      commands.filter((command) => command.type === "setVoiceGain"),
    ).toEqual([
      { type: "setVoiceGain", voiceId: "audio-1", volume: 0.25 },
    ]);
    runtime.stop();
  });

  it("looks through the Camera component whose Possess ran, and starts through the one with Attempt Possess View Target", async () => {
    const commands: CommandMessage[] = [];
    const settings = createDefaultSceneSettings();
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      dt: 1 / 60,
      playScene: {
        name: "Cam",
        viewportMode: "3d",
        settings,
        folders: [],
        actors: [
          createActor("rig", "Rig", {
            classId: "Hero",
            components: [
              {
                id: "cam-1",
                classId: "CameraComponent",
                properties: { projectionMode: "perspective" },
              },
              { id: "cam-2", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } },
              { id: "cam-3", classId: "CameraComponent", properties: {} },
            ],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onTick(ctx) {",
          '  ctx.callComponentFunction(ctx.getComponentById(ctx.self, "cam-3"), "possessCamera", {});',
          "}",
        ].join("\n"),
        { entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] },
      ),
    ]);
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    runtime.stop();
    expect(commands.flatMap((command) => command.type === "possessCamera" ? [command.componentId] : [])).toEqual(["cam-2", "cam-3"]);
  });

  it("Add Impulse on a RigidBodyComponent moves the actor", async () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      playScene: sceneOf([
        createActor("hero", "Hero", {
          classId: "Hero",
          components: [
            {
              id: "rb",
              classId: "RigidBodyComponent",
              properties: {
                motionType: "dynamic",
                mass: 1,
                gravityScale: 0,
                linearDamping: 0,
              },
            },
            {
              id: "col",
              classId: "ColliderComponent",
              properties: {
                shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
              },
            },
          ],
        }),
      ]),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onTick(ctx) {",
          "  if (ctx.tickIndex !== 1) return;",
          '  const rb = ctx.getComponentById(ctx.self, "rb");',
          '  ctx.callComponentFunction(rb, "addImpulse", {',
          "    impulse: { x: 1, y: 0, z: 0 },",
          "    strength: 1,",
          "  });",
          "}",
        ].join("\n"),
        {
          entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
        },
      ),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    runtime.tick();
    expect(runtime.getWorld().findActor("hero")?.transform.position.x).toBeCloseTo(
      1 / 60,
      5,
    );
    runtime.stop();
  });

  it("audioVoiceEnded fires On Audio Finished on the matching AudioComponent", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: sceneOf([
        // A streamed copy of a duplicated scene keeps the original component id as its source.
        createActor("decoy", "Decoy", {
          classId: "Hero",
          components: [
            {
              id: "decoy-audio",
              sourceId: "audio-1",
              classId: "AudioComponent",
              properties: { audioAssetGuid: "jump", playOnStart: false },
            },
          ],
        }),
        createActor("speaker", "Speaker", {
          classId: "Hero",
          components: [
            {
              id: "audio-1",
              classId: "AudioComponent",
              properties: { audioAssetGuid: "jump", playOnStart: false },
            },
          ],
        }),
      ]),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      script(
        [
          "export function onAudioFinished(ctx) {",
          '  ctx.log("log", "Finished", String(ctx.self?.guid ?? ""));',
          "}",
        ].join("\n"),
        {
          entryPoints: [
            {
              name: "onAudioFinished",
              event: "onAudioFinished",
              isAsync: false,
              componentId: "audio-1",
            },
          ],
        },
      ),
    ]);
    runtime.realizePlayWorld();
    runtime.applyAudioVoiceEnded({
      type: "audioVoiceEnded",
      voiceId: "audio-1",
    });
    expect(
      commands.some(
        (command) =>
          command.type === "log" &&
          command.category === "Finished" &&
          command.message === "speaker",
      ),
    ).toBe(true);
    expect(commands.some((command) => command.type === "log" && command.category === "Finished" && command.message === "decoy")).toBe(false);
    runtime.stop();
  });

  it("looks for an ended voice's AudioComponent only on actors that own one, first owner in world order", async () => {
    const commands: CommandMessage[] = [];
    const audio = (id: string, sourceId?: string) =>
      ({ id, sourceId, classId: "AudioComponent", properties: { audioAssetGuid: "jump", playOnStart: false } });
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: sceneOf([
        createActor("bystander-1", "Bystander", { classId: "Hero", components: [{ id: "light-1", classId: "PointLightComponent", properties: {} }] }),
        createActor("removed", "Removed", { classId: "Hero", components: [audio("removed-audio")] }),
        createActor("speaker", "Speaker", { classId: "Hero", components: [audio("audio-1")] }),
        createActor("bystander-2", "Bystander", { classId: "Hero", components: [{ id: "light-2", classId: "PointLightComponent", properties: {} }] }),
        createActor("later", "Later", { classId: "Hero", components: [audio("later-audio", "audio-1")] }),
      ]),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([script(
      'export function onAudioFinished(ctx) { ctx.log("log", "Finished", String(ctx.self?.guid ?? "")); }',
      { entryPoints: ["audio-1", "removed-audio", "later-audio"].map((componentId) =>
        ({ name: "onAudioFinished", event: "onAudioFinished", isAsync: false, componentId })) },
    )]);
    runtime.realizePlayWorld();
    const world = runtime.getWorld();
    const searched = ["bystander-1", "bystander-2", "speaker", "later"].map((guid) => {
      const components = world.findActor(guid)!.components;
      let count = 0;
      const find = components.find.bind(components);
      components.find = ((...args: Parameters<typeof find>) => (count++, find(...args))) as typeof components.find;
      return () => [guid, count];
    });
    const finished = () => commands.flatMap((command) => (command.type === "log" && command.category === "Finished" ? [command.message] : []));
    // A script or Behaviour Tree voice is no component: no actor is looked at, and nothing runs.
    runtime.applyAudioVoiceEnded({ type: "audioVoiceEnded", voiceId: "script:3" });
    runtime.applyAudioVoiceEnded({ type: "audioVoiceEnded", voiceId: "bt:tree:node" });
    expect(finished()).toEqual([]);
    expect(searched.map((read) => read())).toEqual([["bystander-1", 0], ["bystander-2", 0], ["speaker", 0], ["later", 0]]);
    // Only the owners are looked at, and the first live one in world order ends the search.
    runtime.applyAudioVoiceEnded({ type: "audioVoiceEnded", voiceId: "audio-1" });
    expect(finished()).toEqual(["speaker"]);
    // (Running its event reads the speaker's components again.)
    expect(searched.map((read) => read()).filter(([guid]) => guid !== "speaker"))
      .toEqual([["bystander-1", 0], ["bystander-2", 0], ["later", 0]]);
    // A destroyed owner is passed over, and its own voice runs nothing.
    world.findActor("removed")!.destroyed = true;
    runtime.applyAudioVoiceEnded({ type: "audioVoiceEnded", voiceId: "removed-audio" });
    expect(finished()).toEqual(["speaker"]);
    runtime.applyAudioVoiceEnded({ type: "audioVoiceEnded", voiceId: "later-audio" });
    expect(finished().slice(1).every((guid) => guid === "later")).toBe(true);
    expect(finished().length).toBeGreaterThan(1);
    runtime.stop();
  });

  it("stops treating a dropped voice as playing without running Event On Audio Finished", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: sceneOf([createActor("speaker", "Speaker", {
        classId: "Hero",
        components: [{ id: "audio-1", classId: "AudioComponent", properties: { audioAssetGuid: "jump", playOnStart: true } }],
      })]),
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([script(
      'export function onAudioFinished(ctx) { ctx.log("log", "Finished", "ran"); }',
      { entryPoints: [{ name: "onAudioFinished", event: "onAudioFinished", isAsync: false, componentId: "audio-1" }] },
    )]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    const voices = (runtime as unknown as { voices: { isLive(voiceId: string): boolean } }).voices;
    expect(voices.isLive("audio-1")).toBe(true);

    // The host could not load the sound.
    runtime.applyAudioVoiceEnded({ type: "audioVoiceEnded", voiceId: "audio-1", dropped: true });

    expect(voices.isLive("audio-1")).toBe(false);
    expect(commands.some((command) => command.type === "log" && command.category === "Finished")).toBe(false);
    runtime.stop();
  });
});
