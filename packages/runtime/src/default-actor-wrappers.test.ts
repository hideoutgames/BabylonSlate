import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneLayer, createText3DComponent } from "@haptic/core";
import { engineScriptApiFor } from "@haptic/object-model";
import type { LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

/** A wrapper node as Add Node places it: the catalog member of a default actor class, marked with its component. */
function wrapperCall(id: string, classId: string, name: string, defaults: Record<string, unknown> = {}) {
  const api = engineScriptApiFor(classId)!;
  const fn = api.functions!.find((entry) => entry.name === name)!;
  return graphNode(registry, id, "functions.call", {
    functionName: fn.name, classId, runtime: fn.runtime, implicitSelf: false, pins: fn.pins,
    forwardComponentClassId: api.forwardComponentClassId, ...defaults,
  });
}

function wrapperGet(id: string, classId: string, propertyKey: string) {
  const api = engineScriptApiFor(classId)!;
  const variable = api.variables!.find((entry) => entry.propertyKey === propertyKey)!;
  return graphNode(registry, id, "variables.get", {
    variableName: variable.name, typeId: variable.typeId, classId, propertyKey, scope: "member", implicitSelf: false,
    forwardComponentClassId: api.forwardComponentClassId, title: `Get ${variable.name}`,
  });
}

function actorOfClass(id: string, classId: string) {
  return graphNode(registry, id, "actor.getOfClass", { "default:classId": classId });
}

function log(id: string, body: string, inputs: Array<{ name: string; type: { kind: string } }> = []) {
  return graphNode(registry, id, "debug.executeScript", { inputs, outputs: [], body });
}

function director(graph: LogicGraph) {
  return compileClassScript({ registry, classId: "Director", graph });
}

const label = () => createActor("label", "Label", { classId: "Text3DActor", components: [createText3DComponent("label-text")] });
const directorActor = () => createActor("director", "Director", { classId: "Director" });

describe("default actor wrappers in Play", () => {
  it("Set Text on a 3D Text Actor reference changes its component's text, and Get Text reads it back", async () => {
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        actorOfClass("label", "Text3DActor"),
        wrapperCall("set", "Text3DActor", "Set Text", { "default:text": "Hi" }),
        wrapperGet("get", "Text3DActor", "text"),
        log("log", 'ctx.log("log", "Wrapper", text);', [{ name: "text", type: { kind: "string" } }]),
      ],
      edges: [
        wire("begin", "execOut", "set", "exec"),
        wire("set", "then", "log", "execIn"),
        wire("label", "out", "set", "target"),
        wire("label", "out", "get", "target"),
        wire("get", "value", "log", "in_text"),
      ],
    };
    const scenario = await startGraphScenario({ scripts: [director(graph)], actors: [label(), directorActor()] });
    const component = scenario.runtime.getWorld().findActor("label")?.components.find((entry) => entry.guid === "label-text");
    expect(component?.getVariable("text")).toBe("Hi");
    expect(scenario.logs("Wrapper")).toEqual(["Hi"]);
    scenario.stop();
  });

  it("runs an event bound to a forwarded component event with its values when the component raises it", async () => {
    const dispatcher = engineScriptApiFor("Text3DActor")!.dispatchers!.find((entry) => entry.name === "On Text Changed")!;
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        actorOfClass("label", "Text3DActor"),
        graphNode(registry, "bind", "flow.dispatcher.bind", { name: dispatcher.name, classId: "Text3DActor", implicitSelf: false, pins: dispatcher.pins }),
        wrapperCall("set", "Text3DActor", "Set Text", { "default:text": "Changed" }),
        graphNode(registry, "changed", "flow.event.custom", { name: "Label Changed", pins: dispatcher.pins.map((entry) => ({ ...entry, direction: "out" as const })) }),
        log("log", 'ctx.log("log", "Wrapper", "bound event ran: " + text);', [{ name: "text", type: { kind: "string" } }]),
      ],
      edges: [
        wire("begin", "execOut", "bind", "execIn"),
        wire("bind", "execOut", "set", "exec"),
        wire("label", "out", "bind", "target"),
        wire("label", "out", "set", "target"),
        wire("changed", "OutputDelegate", "bind", "event"),
        wire("changed", "execOut", "log", "execIn"),
        wire("changed", "text", "log", "in_text"),
      ],
    };
    const scenario = await startGraphScenario({ scripts: [director(graph)], actors: [label(), directorActor()] });
    expect(scenario.logs("Wrapper")).toEqual(["bound event ran: Changed"]);
    scenario.stop();
  });

  it("passes a 2D Slider's new value to an event assigned to its On Value Changed when the player drags it", async () => {
    // Assign: a Bind of the Slider Actor's generated dispatcher, wired from a custom event with the dispatcher's inputs as outputs.
    const dispatcher = engineScriptApiFor("2DSliderActor")!.dispatchers!.find((entry) => entry.name === "On Value Changed")!;
    const outputs = dispatcher.pins.map((entry) => ({ ...entry, direction: "out" as const }));
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        actorOfClass("slider", "2DSliderActor"),
        graphNode(registry, "bind", "flow.dispatcher.bind", { name: dispatcher.name, classId: "2DSliderActor", implicitSelf: false, pins: dispatcher.pins }),
        graphNode(registry, "changed", "flow.event.custom", { name: "On Value Changed", pins: outputs }),
        log("log", 'ctx.log("log", "Slider", String(value));', [{ name: "value", type: { kind: "float" } }]),
      ],
      edges: [
        wire("begin", "execOut", "bind", "execIn"),
        wire("slider", "out", "bind", "target"),
        wire("changed", "OutputDelegate", "bind", "event"),
        wire("changed", "execOut", "log", "execIn"),
        wire("changed", "value", "log", "in_value"),
      ],
    };
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("slider", "Slider", { classId: "2DSliderActor", components: [{ id: "slider-control", classId: "2DSliderComponent", properties: { min: 0, max: 10, step: 1 } }] }),
      createActor("director", "Director", { classId: "Director" }),
    ];
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Director", parentClassId: "SceneLayerActor", graph })],
      runtime: { sceneLayerLibrary: { hud: layer } },
    });
    const live = scenario.runtime.createSceneLayer("hud")!;
    await scenario.tick();
    scenario.runtime.applySceneLayerControl({
      type: "sceneLayerControl", layerId: live.guid, actorGuid: `${live.guid}:slider`, componentId: "slider-control", action: "change", value: 7,
    });
    expect(scenario.logs("Slider")).toEqual(["7"]);
    scenario.stop();
  });

  it("acts on nothing and reports the missing component when the actor no longer has one", async () => {
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        actorOfClass("label", "Text3DActor"),
        wrapperCall("set", "Text3DActor", "Set Text", { "default:text": "Hi" }),
      ],
      edges: [wire("begin", "execOut", "set", "exec"), wire("label", "out", "set", "target")],
    };
    // A 3D Text Actor whose 3D Text was deleted in the editor: an allowed edit.
    const bare = createActor("label", "Label", { classId: "Text3DActor" });
    const scenario = await startGraphScenario({ scripts: [director(graph)], actors: [bare, directorActor()] });
    expect(scenario.logs().some((message) => message.includes("\"Target\" of Set Text has no 3D Text component, so the node did nothing. Connect a 3D Text Actor that has one."))).toBe(true);
    expect(scenario.runtime.getWorld().findActor("label")?.components).toEqual([]);
    scenario.stop();
  });

  it("Set Light Intensity takes a Light Actor as its Target", async () => {
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        actorOfClass("lamp", "LightActor"),
        graphNode(registry, "intensity", "light.setIntensity", { "default:intensity": 7 }),
      ],
      edges: [wire("begin", "execOut", "intensity", "execIn"), wire("lamp", "out", "intensity", "target")],
    };
    const lamp = createActor("lamp", "Lamp", {
      classId: "LightActor", components: [{ id: "lamp-light", classId: "LightComponent", properties: { lightKind: "point", intensity: 1 } }],
    });
    const scenario = await startGraphScenario({ scripts: [director(graph)], actors: [lamp, directorActor()] });
    expect(scenario.runtime.getWorld().findActor("lamp")?.components[0]?.getVariable("intensity")).toBe(7);
    scenario.stop();
  });

  it("spawns a default actor class with its component", async () => {
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        graphNode(registry, "spawn", "actor.spawn", { "default:classId": "LightActor" }),
      ],
      edges: [wire("begin", "execOut", "spawn", "execIn")],
    };
    const scenario = await startGraphScenario({ scripts: [director(graph)], actors: [directorActor()] });
    await scenario.tick();
    const spawned = scenario.runtime.getWorld().getActors().filter((actor) => actor.classId === "LightActor");
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.components.map((component) => component.classId)).toEqual(["LightComponent"]);
    // The editor's defaults for a new Light Component.
    expect(spawned[0]!.components[0]!.getVariable("lightKind")).toBe("point");
    // The only light in the scene reaches the renderer.
    expect(scenario.commands.some((command) => command.type === "assignMesh" && "light" in command && command.light)).toBe(true);
    scenario.stop();
  });

  it("spawns the bare Actor class as an empty actor that takes a component, has a place and can be destroyed", async () => {
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        graphNode(registry, "at", "struct.makeTransform", { "default:location": { x: 10, y: 20, z: 30 } }),
        graphNode(registry, "spawn", "actor.spawn", { "default:classId": "Actor" }),
        graphNode(registry, "add", "component.add", { "default:classId": "MeshComponent" }),
        graphNode(registry, "where", "transform.getLocation"),
        graphNode(registry, "print", "debug.print"),
        graphNode(registry, "wait", "timers.delay", { "default:duration": 0.05 }),
        graphNode(registry, "destroy", "actor.destroy"),
      ],
      edges: [
        wire("begin", "execOut", "spawn", "execIn"), wire("at", "out", "spawn", "transform"),
        wire("spawn", "execOut", "add", "execIn"), wire("spawn", "out", "add", "actor"),
        wire("add", "execOut", "print", "execIn"), wire("spawn", "out", "where", "target"), wire("where", "out", "print", "value"),
        wire("print", "execOut", "wait", "execIn"),
        wire("wait", "execOut", "destroy", "execIn"), wire("spawn", "out", "destroy", "target"),
      ],
    };
    const scenario = await startGraphScenario({ scripts: [director(graph)], actors: [directorActor()] });
    await scenario.tick();
    const empty = () => scenario.runtime.getWorld().getActors().filter((actor) => actor.classId === "Actor");
    expect(empty().map((actor) => actor.components.map((component) => component.classId))).toEqual([["MeshComponent"]]);
    expect(scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : [])).toEqual(["{x: 10, y: 20, z: 30}"]);
    expect(scenario.commands.some((command) => command.type === "assignMesh")).toBe(true);
    await scenario.tick(10);
    expect(empty()).toEqual([]);
    expect(scenario.logs("Script")).toEqual([]);
    scenario.stop();
  });

  it("spawns nothing for a project Class that did not load, or for an engine class that is no actor", async () => {
    const scenario = await startGraphScenario({ scripts: [director({ id: "g", kind: "event", nodes: [], edges: [] })], actors: [directorActor()] });
    for (const classId of ["Missing", "LightComponent", "Scene", "GameInstance"]) {
      expect(scenario.runtime.spawnScriptedActor({ classId }), classId).toBeNull();
    }
    scenario.stop();
  });
});
