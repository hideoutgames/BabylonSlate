import { describe, expect, it } from "vitest";
import { createActor, type SerializedActor } from "@haptic/core";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

/** Exec chain `ids` from `event`, then one Print per `[nodeId, pinId]` output. */
function chain(event: string, steps: string[], prints: [string, string][], prefix: string): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [graphNode(registry, `${prefix}Event`, event)];
  const edges: GraphEdge[] = [];
  let previous = `${prefix}Event`;
  for (const step of steps) {
    edges.push(wire(previous, "execOut", step, "execIn"));
    previous = step;
  }
  prints.forEach(([nodeId, pinId], index) => {
    const print = graphNode(registry, `${prefix}Print${index}`, "debug.print");
    nodes.push(print);
    edges.push(wire(previous, "execOut", print.id, "execIn"), wire(nodeId, pinId, print.id, "value"));
    previous = print.id;
  });
  return { nodes, edges };
}

async function run(logic: LogicGraph, actor: SerializedActor, ticks: number) {
  const scenario = await startGraphScenario({
    scripts: [compileClassScript({ registry, classId: "Probe", graph: logic })],
    actors: [actor],
  });
  await scenario.tick(ticks);
  scenario.stop();
  return {
    prints: scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []),
    warnings: scenario.diagnostics().map((diagnostic) => diagnostic.message),
    logs: scenario.logs(),
  };
}

const component = (id: string, classId: string, properties: Record<string, unknown> = {}) => ({ id, classId, properties });

describe("Remove Component", () => {
  it("takes the component off its actor, leaves the reference invalid, and reports a second removal of it", async () => {
    const begin = chain("flow.event.beginPlay", ["remove", "removeAgain"], [["has", "out"], ["removedValid", "out"], ["otherValid", "out"]], "begin");
    const logic: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        ...begin.nodes,
        graphNode(registry, "light", "component.get", { "default:classId": "LightComponent" }),
        graphNode(registry, "audio", "component.get", { "default:classId": "AudioComponent" }),
        graphNode(registry, "remove", "component.remove"),
        graphNode(registry, "removeAgain", "component.remove"),
        graphNode(registry, "has", "component.has", { "default:classId": "LightComponent" }),
        graphNode(registry, "removedValid", "actor.isValid"),
        graphNode(registry, "otherValid", "actor.isValid"),
      ],
      edges: [
        ...begin.edges,
        wire("light", "out", "remove", "target"),
        wire("light", "out", "removeAgain", "target"),
        wire("light", "out", "removedValid", "target"),
        wire("audio", "out", "otherValid", "target"),
      ],
    };
    const { prints, logs } = await run(logic, createActor("probe", "Probe", {
      classId: "Probe",
      components: [component("light", "LightComponent"), component("audio", "AudioComponent")],
    }), 0);
    expect(prints).toEqual(["false", "false", "true"]);
    expect(logs.filter((line) => line.includes("Remove Component"))).toEqual(["Probe: \"Target\" on Remove Component is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first."]);
  });
});

/** The first Tick of a Class holding one `Purse` component runs `step`; Purse's Event Destroyed prints what it can still read. */
async function endPurse(step: "component.remove" | "actor.destroy") {
  const coins = { variableName: "Coins", typeId: "int", implicitSelf: true };
  const purse = chain("flow.event.destroyed", ["again"], [["valid", "out"], ["where", "out"], ["coins", "value"]], "purse");
  const owner = chain("flow.event.tick", ["once"], [], "owner");
  const scenario = await startGraphScenario({
    scripts: [
      compileClassScript({ registry, classId: "Purse", parentClassId: "ActorComponent", variables: [{ name: "Coins", type: "int", defaultValue: 5 }], graph: {
        id: "event-graph", kind: "event",
        nodes: [...purse.nodes, graphNode(registry, "self", "actor.getSelf"), graphNode(registry, "again", "component.remove"),
          graphNode(registry, "valid", "actor.isValid"), graphNode(registry, "where", "transform.getComponentWorldLocation"), graphNode(registry, "coins", "variables.get", coins)],
        edges: [...purse.edges, wire("self", "out", "again", "target"), wire("self", "out", "valid", "target"), wire("self", "out", "where", "target")],
      } }),
      compileClassScript({ registry, classId: "Owner", graph: {
        id: "event-graph", kind: "event",
        nodes: [...owner.nodes, graphNode(registry, "once", "flow.doOnce"), graphNode(registry, "end", step),
          graphNode(registry, "purse", "component.get", { "default:classId": "Purse" })],
        edges: [...owner.edges, wire("once", "then", "end", "execIn"), ...(step === "component.remove" ? [wire("purse", "out", "end", "target")] : [])],
      } }),
    ],
    actors: [createActor("parent", "Parent", { transform: { position: [1000, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }), createActor("owner", "Owner", {
      classId: "Owner", parentId: "parent", transform: { position: [100, 20, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ ...component("purse", "Purse"), transform: { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }],
    })],
  });
  const purseComponent = scenario.runtime.getWorld().findActor("owner")!.components[0];
  await scenario.tick(2);
  const result = {
    prints: scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []),
    diagnostics: scenario.diagnostics().map((diagnostic) => diagnostic.message),
    leftBehind: purseComponent?.getVariable("Coins"),
  };
  scenario.stop();
  return result;
}

describe("a component's Event Destroyed", () => {
  it.each(["component.remove", "actor.destroy"] as const)("on %s reads the component as valid and in place, and removing it again there does nothing", async (step) => {
    // The parent's 1000, the actor's 100 and the component's own 1 along X.
    expect(await endPurse(step)).toEqual({ prints: ["true", "{x: 1101, y: 22, z: 3}", "5"], diagnostics: [], leftBehind: undefined });
  });
});

describe("Set Collider Shape nodes", () => {
  /** Begin Play sets the shape; the first Tick asks which actors overlap a small sphere 150 units out on X. */
  function probe(setNode: string, properties: Record<string, unknown>): LogicGraph {
    const begin = chain("flow.event.beginPlay", ["set"], [], "begin");
    const tick = chain("flow.event.tick", ["overlap"], [["overlap", "count"]], "tick");
    return {
      id: "event-graph",
      kind: "event",
      nodes: [
        ...begin.nodes, ...tick.nodes,
        graphNode(registry, "collider", "component.get", { "default:classId": "ColliderComponent" }),
        graphNode(registry, "set", setNode, properties),
        graphNode(registry, "overlap", "physics.sphereOverlap", { "default:center": { x: 150, y: 0, z: 0 }, "default:radius": 10 }),
      ],
      edges: [...begin.edges, ...tick.edges, wire("collider", "out", "set", "target")],
    };
  }
  const body = (shape?: Record<string, unknown>) => createActor("probe", "Probe", {
    classId: "Probe",
    components: [
      component("body", "RigidBodyComponent", { motionType: "static" }),
      component("collider", "ColliderComponent", shape ? { shape } : {}),
    ],
  });

  it.each([
    // A 50-unit box reaches 50 out: the probe sphere at 150 misses it until the new shape reaches it.
    ["physics.setColliderBoxShape", { "default:halfExtents": { x: 200, y: 50, z: 50 } }, "1"],
    ["physics.setColliderSphereShape", { "default:radius": 200 }, "1"],
    ["physics.setColliderCapsuleShape", { "default:radius": 160, "default:halfHeight": 50 }, "1"],
    ["physics.setColliderSphereShape", { "default:radius": 100 }, "0"],
  ])("%s with %o makes the Collider overlap the probe: %s", async (node, properties, expected) => {
    const { prints } = await run(probe(node, properties), body({ kind: "box", halfExtents: { x: 50, y: 50, z: 50 } }), 1);
    expect(prints).toEqual([expected]);
  });

  it("reports an actor that is no Collider once per node and leaves it unchanged", async () => {
    const begin = chain("flow.event.beginPlay", ["set", "setAgain"], [], "begin");
    const logic: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        ...begin.nodes,
        graphNode(registry, "light", "component.get", { "default:classId": "LightComponent" }),
        graphNode(registry, "set", "physics.setColliderSphereShape"),
        graphNode(registry, "setAgain", "physics.setColliderSphereShape"),
      ],
      edges: [...begin.edges, wire("light", "out", "set", "target"), wire("light", "out", "setAgain", "target")],
    };
    const { warnings } = await run(logic, createActor("probe", "Probe", { classId: "Probe", components: [component("light", "LightComponent")] }), 0);
    const message = 'Set Collider Sphere Shape has no effect on "Probe": it is not a Collider component.';
    expect(warnings.filter((line) => line === message)).toHaveLength(2);
  });
});
