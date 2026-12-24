import { describe, expect, it } from "vitest";
import { createActor } from "@haptic/core";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

/** `event` prints each `[nodeId, pinId]` output in order; `wires` connect the sources. */
function printing(event: string, outputs: [string, string][], sources: GraphNode[], wires: GraphEdge[] = []): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [graphNode(registry, `${event}Event`, event), ...sources];
  const edges: GraphEdge[] = [...wires];
  let previous = `${event}Event`;
  outputs.forEach(([nodeId, pinId], index) => {
    const print = graphNode(registry, `${event}Print${index}`, "debug.print");
    nodes.push(print);
    edges.push(wire(previous, "execOut", print.id, "execIn"), wire(nodeId, pinId, print.id, "value"));
    previous = print.id;
  });
  return { nodes, edges };
}

async function printed(logic: LogicGraph, ticks = 0): Promise<string[]> {
  const scenario = await startGraphScenario({
    scripts: [
      compileClassScript({ registry, classId: "Probe", graph: logic }),
      compileClassScript({ registry, classId: "Victim", graph: { id: "event-graph", kind: "event", nodes: [], edges: [] } }),
    ],
    actors: [createActor("probe", "Probe", { classId: "Probe" }), createActor("victim", "Victim", { classId: "Victim" })],
  });
  await scenario.tick(ticks);
  scenario.stop();
  return scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []);
}

const values = (typeId: string, a: unknown, b: unknown, id: string) =>
  graphNode(registry, id, typeId, { "default:a": a, "default:b": b });

describe("Equal and Not Equal", () => {
  it("compare Bool, vectors and rotators exactly, a rotator axis wrapping to one turn", async () => {
    const cases: Array<[string, unknown, unknown]> = [
      ["boolean.equals", true, true],
      ["boolean.equals", true, false],
      ["boolean.notEquals", false, true],
      ["vector.equals2", { x: 1, y: 2 }, { x: 1, y: 2 }],
      ["vector.equals2", { x: 1, y: 2 }, { x: 1, y: 2.00001 }],
      ["vector.equals", { x: 1, y: 2, z: 3 }, { x: 1, y: 2, z: 3 }],
      ["vector.notEquals", { x: 1, y: 2, z: 3 }, { x: 1, y: 2, z: 3 }],
      ["vector.equals4", { x: 1, y: 2, z: 3, w: 4 }, { x: 1, y: 2, z: 3, w: 5 }],
      ["vector.notEquals4", { x: 1, y: 2, z: 3, w: 4 }, { x: 1, y: 2, z: 3, w: 5 }],
      ["rotator.equals", { pitch: 0, yaw: 90, roll: 0 }, { pitch: 360, yaw: -270, roll: 0 }],
      ["rotator.equals", { pitch: 0, yaw: 90, roll: 0 }, { pitch: 0, yaw: 90.0001, roll: 0 }],
      ["rotator.notEquals", { pitch: 0, yaw: 90, roll: 0 }, { pitch: 0, yaw: 90.0001, roll: 0 }],
    ];
    const sources = cases.map(([typeId, a, b], index) => values(typeId, a, b, `case${index}`));
    const logic = printing("flow.event.beginPlay", cases.map((_, index) => [`case${index}`, "out"]), sources);
    expect(await printed({ id: "event-graph", kind: "event", ...logic })).toEqual([
      "true", "false", "true",
      "true", "false",
      "true", "false",
      "false", "true",
      "true", "false", "true",
    ]);
  });

  it("compare object references by identity, an unwired one and a destroyed one reading as None", async () => {
    const begin = printing("flow.event.beginPlay", [["selfSelf", "out"], ["selfVictim", "out"], ["victimNone", "out"], ["noneNone", "out"], ["victimNotNone", "out"]], [
      graphNode(registry, "self", "actor.getSelf"),
      graphNode(registry, "victim", "actor.getOfClass", { "default:classId": "Victim" }),
      graphNode(registry, "selfSelf", "object.equals"),
      graphNode(registry, "selfVictim", "object.equals"),
      graphNode(registry, "victimNone", "object.equals"),
      graphNode(registry, "noneNone", "object.equals"),
      graphNode(registry, "victimNotNone", "object.notEquals"),
    ], [
      wire("self", "out", "selfSelf", "a"), wire("self", "out", "selfSelf", "b"),
      wire("self", "out", "selfVictim", "a"), wire("victim", "out", "selfVictim", "b"),
      wire("victim", "out", "victimNone", "a"),
      wire("victim", "out", "victimNotNone", "a"),
    ]);
    // Begin Play keeps the Victim and destroys it; the next Tick compares what was kept.
    const kept = { variableName: "Kept", typeId: "object", typeClassId: "Victim", implicitSelf: true };
    const store = [
      graphNode(registry, "store", "variables.set", kept),
      graphNode(registry, "destroy", "actor.destroy"),
    ];
    const tick = printing("flow.event.tick", [["keptNone", "out"], ["keptNotNone", "out"]], [
      graphNode(registry, "readKept", "variables.get", kept),
      graphNode(registry, "keptNone", "object.equals"),
      graphNode(registry, "keptNotNone", "object.notEquals"),
    ], [wire("readKept", "value", "keptNone", "a"), wire("readKept", "value", "keptNotNone", "a")]);
    const lastBeginPrint = "flow.event.beginPlayPrint4";
    const logic: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [...begin.nodes, ...store, ...tick.nodes],
      edges: [
        ...begin.edges, ...tick.edges,
        wire(lastBeginPrint, "execOut", "store", "execIn"),
        wire("victim", "out", "store", "value"),
        wire("store", "execOut", "destroy", "execIn"),
        wire("victim", "out", "destroy", "target"),
      ],
    };
    expect(await printed(logic, 1)).toEqual(["true", "false", "false", "true", "true", "true", "false"]);
  });
});

describe("Select of references and Quaternions", () => {
  it("returns True's value when Condition is true and False's otherwise, an unwired object reference being None", async () => {
    const rotation = { x: 0, y: 0.7071, z: 0, w: 0.7071 };
    const identity = { x: 0, y: 0, z: 0, w: 1 };
    const logic = printing("flow.event.beginPlay", [
      ["quatTrue", "out"], ["quatFalse", "out"],
      ["classTrue", "out"], ["classFalse", "out"],
      ["assetTrue", "out"], ["assetFalse", "out"],
      ["objectTrueName", "out"], ["objectUnsetValid", "out"],
    ], [
      graphNode(registry, "quatTrue", "select.quat", { "default:index": true, "default:true": rotation, "default:false": identity }),
      graphNode(registry, "quatFalse", "select.quat", { "default:index": false, "default:true": rotation, "default:false": identity }),
      graphNode(registry, "classTrue", "select.class", { "default:index": true, "default:true": "Victim", "default:false": "Probe" }),
      graphNode(registry, "classFalse", "select.class", { "default:index": false, "default:true": "Victim", "default:false": "Probe" }),
      graphNode(registry, "assetTrue", "select.asset", { "default:index": true, "default:true": "asset-a", "default:false": "asset-b" }),
      graphNode(registry, "assetFalse", "select.asset", { "default:index": false, "default:true": "asset-a", "default:false": "asset-b" }),
      graphNode(registry, "victim", "actor.getOfClass", { "default:classId": "Victim" }),
      graphNode(registry, "objectTrue", "select.object", { "default:index": true }),
      graphNode(registry, "objectTrueName", "actor.getName"),
      graphNode(registry, "objectUnset", "select.object", { "default:index": false }),
      graphNode(registry, "objectUnsetValid", "actor.isValid"),
    ], [
      wire("victim", "out", "objectTrue", "true"),
      wire("objectTrue", "out", "objectTrueName", "target"),
      wire("victim", "out", "objectUnset", "true"),
      wire("objectUnset", "out", "objectUnsetValid", "target"),
    ]);
    expect(await printed({ id: "event-graph", kind: "event", ...logic })).toEqual([
      "{w: 0.7071, x: 0, y: 0.7071, z: 0}", "{w: 1, x: 0, y: 0, z: 0}",
      "Victim", "Probe",
      "asset-a", "asset-b",
      "Victim", "false",
    ]);
  });
});
