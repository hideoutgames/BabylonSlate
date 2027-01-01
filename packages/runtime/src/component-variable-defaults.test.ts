/**
 * A component a script adds, and one a Scene places without some of its settings: every variable its Get nodes list reads
 * its class default, and the engine treats the component exactly as if that default were written in it.
 */
import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, ENGINE_COMPONENT_CLASS_IDS, type SerializedComponent } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { engineScriptApiFor, isSceneLayerAllowedComponent, isSceneLayerExclusiveComponent } from "@haptic/object-model";
import { componentVariableDefault, defaultComponentAuthoringProperties } from "./component-authoring";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

const listed = ENGINE_COMPONENT_CLASS_IDS.filter((id) => (engineScriptApiFor(id)?.variables?.length ?? 0) > 0);
const variablesOf = (classId: string) => engineScriptApiFor(classId)!.variables!;

/** Plays one actor `host` with `components` in a Scene, or in a Scene Layer for a component only one can hold. */
async function play(classId: string, world: "2d" | "3d", components: SerializedComponent[], scripts: CompiledScript[] = [], hostClass = "Host") {
  const commands: CommandMessage[] = [];
  const overlay = isSceneLayerExclusiveComponent(classId);
  const actors = [createActor("host", "Host", { classId: hostClass, components })];
  const scene = createDefaultScene(world);
  if (overlay) scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", physicsWorld: world, onCommand: (command) => commands.push(command),
    playScene: overlay ? { ...scene, actors: [] } : { ...scene, actors },
    ...(overlay ? { sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors } } } : {}),
  });
  await runtime.loadScripts([{ classId: "Host", parentClassId: overlay ? "SceneLayerActor" : "Actor", assetGuid: "host-script", anchors: [], source: "", entryPoints: [] }, ...scripts]);
  await runtime.realizePlayWorld();
  runtime.start();
  return { runtime, commands };
}

describe("a component a script adds", () => {
  it.each(listed)("%s reads every variable its Get nodes list as its class default at once", async (classId) => {
    const overlay = isSceneLayerExclusiveComponent(classId);
    const names = variablesOf(classId).map((variable) => variable.propertyKey);
    const { runtime, commands } = await play(classId, "3d", [], [{
      classId: "Adder", parentClassId: overlay ? "SceneLayerActor" : "Actor", assetGuid: "adder-script", anchors: [],
      source: `export function begin(ctx) {
        const added = ctx.addComponent(ctx.self, ${JSON.stringify(classId)});
        ctx.$setVariable("read", ${JSON.stringify(names)}.map((name) => [name, ctx.$getVariableFrom(added, name)]));
        ctx.$setVariable("stored", [...added.variables.keys()].length);
      }`,
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
    }], "Adder");
    try {
      runtime.tick();
      const adder = runtime.getWorld().getActors().find((actor) => actor.classId === "Adder")!;
      const read = new Map(adder.getVariable("read") as Array<[string, unknown]>);
      expect([...read].filter(([, value]) => value === undefined).map(([name]) => name)).toEqual([]);
      const editor = defaultComponentAuthoringProperties(classId, overlay ? "2d" : "3d", overlay ? "2d" : "3d");
      // Every layer: stored as an unsigned number, and read as the bitwise nodes give it.
      for (const name of names) if (editor[name] !== undefined) expect([name, read.get(name)]).toEqual([name, name === "mask" ? -1 : editor[name]]);
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  it("gives each reader arrays and vectors of its own, whole", () => {
    let objects = 0;
    for (const classId of listed) for (const { propertyKey } of variablesOf(classId)) {
      const read = () => componentVariableDefault(classId, propertyKey, "3d");
      const value = read();
      if (value === null || typeof value !== "object") continue;
      objects += 1;
      // One level deep, so the copy shares nothing.
      expect(Object.values(value).filter((entry) => entry !== null && typeof entry === "object"), `${classId}.${propertyKey}`).toEqual([]);
      const before = structuredClone(value);
      if (Array.isArray(value)) value.push(99); else Object.assign(value, { x: 99 });
      expect(read(), `${classId}.${propertyKey}`).toEqual(before);
    }
    expect(objects).toBeGreaterThan(20);
  });

  it("reads back what a script wrote, undefined included, but for a list property given none of its options, and another component's stays its default", async () => {
    const { runtime } = await play("RigidBodyComponent", "3d", [], [{
      classId: "Adder", parentClassId: "Actor", assetGuid: "adder-script", anchors: [],
      source: `export function begin(ctx) {
        const [one, two] = ["DeformerComponent", "DeformerComponent"].map((name) => ctx.addComponent(ctx.self, name));
        const read = (part, name) => ctx.$getVariableFrom(part, name), offsets = read(one, "offsets");
        offsets[0] = 7;
        const untouched = [read(one, "offsets")[0], read(two, "offsets")[0]];
        const [body, other] = ["RigidBodyComponent", "RigidBodyComponent"].map((name) => ctx.addComponent(ctx.self, name));
        ctx.$setVariableOn(body, "mass", 4);
        ctx.$setVariableOn(body, "motionType", null);
        ctx.$setVariableOn(body, "gravityScale", undefined);
        ctx.$setVariable("read", [untouched, ["mass", "motionType", "gravityScale"].map((name) => [read(body, name), read(other, name)])]);
      }`,
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
    }], "Adder");
    try {
      runtime.tick();
      const adder = runtime.getWorld().getActors().find((actor) => actor.classId === "Adder")!;
      expect(adder.getVariable("read")).toEqual([[0, 0], [[4, 1], ["dynamic", "dynamic"], [undefined, 1]]]);
    } finally {
      runtime.stop();
    }
  });

  it("answers for the variables Get nodes list only, by the physics world", () => {
    expect(componentVariableDefault("ColliderComponent", "collisionPreset", "3d")).toBeUndefined();
    expect(componentVariableDefault("PhysicsConstraintComponent", "axisA", "2d")).toEqual({ x: 0, y: 0, z: 1 });
    expect(componentVariableDefault("Actor", "name", "3d")).toBeUndefined();
  });
});

describe("a component without its settings", () => {
  const cases = (["3d", "2d"] as const).flatMap((world) => listed
    .filter((classId) => world === "2d" ? isSceneLayerAllowedComponent(classId) || classId === "CameraComponent" || classId.startsWith("Light") : true)
    .map((classId) => [classId, world] as const));

  it.each(cases)("%s is drawn and simulated in a %s world as with its defaults written in", async (classId, world) => {
    const kind = isSceneLayerExclusiveComponent(classId) ? "2d" : world;
    const written = Object.fromEntries(variablesOf(classId).filter((variable) => !variable.getOnly)
      .map((variable) => [variable.propertyKey, componentVariableDefault(classId, variable.propertyKey, kind)]));
    const run = async (properties: Record<string, unknown>) => {
      const { runtime, commands } = await play(classId, world, [{ id: "part", classId, properties }]);
      for (let index = 0; index < 5; index++) runtime.tick();
      const actor = runtime.getWorld().getActors().find((entry) => entry.classId === "Host")!;
      const pose = structuredClone(actor.transform);
      runtime.stop();
      // One clock counts every 2D Painter's drawings in the process.
      return { pose, commands: JSON.parse(JSON.stringify(commands.filter((command) => command.type !== "stats"), (key, value: unknown) => key === "revision" ? 0 : value)) as unknown };
    };
    expect(await run({})).toEqual(await run(written));
  });

  it("a Mesh without a Mesh Kind draws and collides as a Box", async () => {
    const { runtime, commands } = await play("MeshComponent", "3d", [{ id: "part", classId: "MeshComponent", properties: { collisionMode: "simple" } }], [{
      classId: "Tracer", parentClassId: "Actor", assetGuid: "tracer-script", anchors: [],
      source: `export function tick(ctx) {
        const hit = ctx.lineTrace({ x: -500, y: 0, z: 0 }, { x: 500, y: 0, z: 0 }, undefined, { drawDebug: false, ignoreSelf: false });
        ctx.$setVariable("hit", [hit.actor?.guid ?? null, Math.round(hit.location?.x ?? 0)]);
      }`,
      entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
    }], "Tracer");
    try {
      for (let index = 0; index < 3; index++) runtime.tick();
      expect(runtime.getWorld().findActor("host")!.getVariable("hit")).toEqual(["host", -75]);
      expect(commands.flatMap((command) => command.type === "assignMesh" && command.actorGuid === "host" ? [command.meshKind] : []).at(-1)).toBe("box");
    } finally {
      runtime.stop();
    }
  });
});
