import { describe, expect, it } from "vitest";
import { createActor, createText3DComponent } from "@haptic/core";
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

  it("runs an event bound to a forwarded component event when the component raises it", async () => {
    const graph: LogicGraph = {
      id: "g", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        actorOfClass("label", "Text3DActor"),
        graphNode(registry, "bind", "flow.dispatcher.bind", { name: "On Text Changed", classId: "Text3DActor", implicitSelf: false, pins: [] }),
        wrapperCall("set", "Text3DActor", "Set Text", { "default:text": "Changed" }),
        graphNode(registry, "changed", "flow.event.custom", { name: "Label Changed", pins: [] }),
        log("log", 'ctx.log("log", "Wrapper", "bound event ran");'),
      ],
      edges: [
        wire("begin", "execOut", "bind", "execIn"),
        wire("bind", "execOut", "set", "exec"),
        wire("label", "out", "bind", "target"),
        wire("label", "out", "set", "target"),
        wire("changed", "OutputDelegate", "bind", "event"),
        wire("changed", "execOut", "log", "execIn"),
      ],
    };
    const scenario = await startGraphScenario({ scripts: [director(graph)], actors: [label(), directorActor()] });
    expect(scenario.logs("Wrapper")).toEqual(["bound event ran"]);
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
    expect(scenario.logs().some((message) => message.includes("this 3D Text Actor has no 3D Text component"))).toBe(true);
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
});
