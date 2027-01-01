import { expect, it } from "vitest";
import { materialParameterTextures } from "@haptic/assets";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, createMeshComponent } from "@haptic/core";
import { createInProcessRuntime, runtimeOptionsFromLoadControl } from "@haptic/runtime";
import { compileGraph, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { buildMaterialParameterCatalog, createDefaultMaterialDocument } from "@haptic/shader-graph";
import { buildFloatDdsCubeFixture } from "@haptic/test-kit/environment-fixtures";

it("sets, gets and resets a cube on a Cube Texture Parameter with the nodes of a Texture Parameter, and refuses a Texture of the other kind with a script error", async () => {
  const material = createDefaultMaterialDocument("Glass"), position = { x: 0, y: 0 };
  material.nodes.push({ id: "sky", type: "param.textureCube", position, properties: { name: "Sky", textureGuid: "day" } }, { id: "reflected", type: "texture.sampleCube", position, properties: { "default:direction": [0, 1, 0] } });
  material.nodes.push({ id: "map", type: "param.texture", position, properties: { name: "Map", textureGuid: "wood" } }, { id: "read", type: "texture.sample", position, properties: {} });
  material.edges = material.edges.filter(({ targetPinId }) => targetPinId !== "baseColor" && targetPinId !== "emissive");
  for (const [from, out, to, input] of [["sky", "out", "reflected", "texture"], ["reflected", "rgb", "output", "emissive"], ["map", "out", "read", "texture"], ["read", "rgb", "output", "baseColor"]])
    material.edges.push({ id: `${from}-${to}`, sourceNodeId: from!, sourcePinId: out!, targetNodeId: to!, targetPinId: input! });
  const registry = createDefaultNodeRegistry();
  const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode => ({ id, typeId, position, properties, pins: registry.get(typeId)!.pins(properties) });
  const edge = (from: string, out: string, to: string, input: string) => ({ id: `${from}.${out}-${to}.${input}`, sourceNodeId: from, sourcePinId: out, targetNodeId: to, targetPinId: input });
  /** What a Set Material Texture Parameter node of its own event does, read back with Get Material Texture Parameter. */
  const setting = (event: string, name: string, texture: string): LogicGraph => ({ id: event, kind: "event", nodes: [
    node("begin", "flow.event.custom", { eventName: event, name: event }),
    node("mesh", "component.getNamed", { componentClassId: "MeshComponent", implicitSelf: true }),
    node("material", "variables.get", { variableName: "Material Object", propertyKey: "materialObject", typeId: "object", typeClassId: "MaterialObject", classId: "MeshComponent" }),
    node("set", "material.setTextureParameter", { "default:name": name, "default:value": texture }),
  ], edges: [edge("mesh", "out", "material", "target"), edge("begin", "execOut", "set", "execIn"), edge("material", "value", "set", "material")] });
  const commands: CommandMessage[] = [], mesh = createMeshComponent("mesh-1", "box");
  mesh.properties.materialGuid = "glass";
  const runtime = createInProcessRuntime({ preferSoftwarePhysics: true, ...runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "world",
    scene: { name: "Materials", viewportMode: "3d", folders: [], settings: createDefaultSceneSettings(), actors: [createActor("prop", "Prop", { classId: "Hero", components: [mesh] })] },
    materialParameterCatalog: structuredClone(buildMaterialParameterCatalog(new Map([["glass", material]]))),
    ...materialParameterTextures(new Map([["day", buildFloatDdsCubeFixture()], ["night", buildFloatDdsCubeFixture()], ["wood", new Uint8Array([0x89, 0x50, 0x4e, 0x47])], ["steel", new Uint8Array([0x89, 0x50, 0x4e, 0x47])]])) }),
    cooperativeSceneLoading: false, deferSceneModelsReady: false, deferSceneLoadingPaint: false, onCommand: (command) => commands.push(command) });
  const events = new Map<string, string>();
  const steps: Record<string, [name: string, texture: string]> = { toNight: ["Sky", "night"], pictureOnSky: ["Sky", "steel"], toSteel: ["Map", "steel"], cubeOnMap: ["Map", "night"] };
  try {
    await runtime.loadScripts([...Object.entries(steps).map(([event, [name, texture]]) => {
      const compiled = compileGraph(setting(event, name, texture), { assetGuid: event, registry });
      events.set(event, compiled.entryPoints[0]!.event!);
      return { ...compiled, assetGuid: event, classId: "Hero", parentClassId: "Actor" };
    }),
      { classId: "Hero", parentClassId: "Actor", assetGuid: "read", anchors: [], entryPoints: [{ name: "read", event: "read", isAsync: false }, { name: "reset", event: "reset", isAsync: false }],
        source: `const material = (ctx) => ctx.$getVariableFrom(ctx.getComponentById(ctx.self, "mesh-1"), "materialObject");
export function read(ctx) { ctx.self.setVariable("values", ["Sky", "Map"].map((name) => ctx.getMaterialTextureParameter(material(ctx), name))); }
export function reset(ctx) { ctx.self.setVariable("reset", ["Sky", "Map"].map((name) => ctx.resetMaterialTextureParameter(material(ctx), name))); }` }]);
    runtime.realizePlayWorld(); runtime.start();
    const prop = runtime.getWorld().findActor("prop")!;
    const sent = () => commands.flatMap((command) => command.type === "setMaterialParameter" && command.parameter.kind === "texture" ? [`${command.parameterName} ${command.parameter.textureAssetGuid}`] : []);
    const errors = () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []);
    const run = async (event: string) => { commands.length = 0; runtime.invokeScriptEvent("Hero", events.get(event) ?? event, prop); await Promise.resolve(); await new Promise((done) => setTimeout(done)); runtime.tick(); };
    const values = async () => { runtime.invokeScriptEvent("Hero", "read", prop); return (prop.getVariable("values") as { found: boolean; value: string }[]).map(({ found, value }) => found && value); };
    expect(await values()).toEqual(["day", "wood"]);
    await run("toNight");
    expect([sent(), errors(), await values()]).toEqual([["Sky night"], [], ["night", "wood"]]);
    await run("pictureOnSky");
    expect([sent(), errors().length, await values()]).toEqual([[], 1, ["night", "wood"]]);
    expect(errors()[0]).toContain('"Sky" takes cube Textures only');
    await run("toSteel");
    expect([sent(), errors(), await values()]).toEqual([["Map steel"], [], ["night", "steel"]]);
    await run("cubeOnMap");
    expect([sent(), errors().length, await values()]).toEqual([[], 1, ["night", "steel"]]);
    expect(errors()[0]).toContain('"Map" takes no cube Textures');
    await run("reset");
    expect([prop.getVariable("reset"), sent(), await values()]).toEqual([[true, true], ["Sky day", "Map wood"], ["day", "wood"]]);
  } finally { runtime.stop(); }
});
