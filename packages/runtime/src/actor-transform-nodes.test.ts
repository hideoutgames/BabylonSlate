import { describe, expect, it } from "vitest";
import { createActor, rotatorToQuat, type SerializedActor } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
const n = (id: string, typeId: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, typeId, properties);
const v3 = (id: string, x: number, y: number, z: number) => n(id, "vector.make3", { "default:x": x, "default:y": y, "default:z": z });
const rot = (id: string, pitch: number, yaw: number, roll: number) =>
  n(id, "struct.makeRotator", { "default:pitch": pitch, "default:yaw": yaw, "default:roll": roll });

/** A step is an exec node, or [node, output pin] to Print. */
type Step = GraphNode | [nodeId: string, pinId: string];

/** Begin Play runs `steps` in order; `sources` are the pure nodes they read. */
function beginPlay(steps: Step[], sources: GraphNode[], edges: GraphEdge[] = []): LogicGraph {
  const nodes: GraphNode[] = [n("event", "flow.event.beginPlay"), ...sources];
  const all: GraphEdge[] = [...edges];
  let previous = "event";
  steps.forEach((step, index) => {
    const node = Array.isArray(step) ? n(`print${index}`, "debug.print") : step;
    nodes.push(node);
    all.push(wire(previous, "execOut", node.id, "execIn"));
    if (Array.isArray(step)) all.push(wire(step[0], step[1], node.id, "value"));
    previous = node.id;
  });
  return { id: "event-graph", kind: "event", nodes, edges: all };
}

function pose(position: [number, number, number], yaw = 0, scale: [number, number, number] = [1, 1, 1]): SerializedActor["transform"] {
  const q = rotatorToQuat({ pitch: 0, yaw, roll: 0 });
  return { position, rotation: [q.x, q.y, q.z, q.w], scale } as SerializedActor["transform"];
}

async function play(graph: LogicGraph, actors: SerializedActor[], probe: Partial<SerializedActor> = {},
  variables?: Parameters<typeof compileClassScript>[0]["variables"]) {
  const scenario = await startGraphScenario({
    scripts: [compileClassScript({ registry, classId: "Probe", graph, variables })],
    actors: [...actors, createActor("probe", "Probe", { classId: "Probe", ...probe })],
  });
  await scenario.tick();
  scenario.stop();
  return scenario;
}

function printed(commands: readonly CommandMessage[]): Array<Record<string, number>> {
  return commands.flatMap((command) => {
    if (command.type !== "print") return [];
    const out: Record<string, number> = {};
    for (const match of command.message.matchAll(/(\w+): (-?[\d.e+-]+)(?=[,}])/g)) out[match[1]!] = Number(match[2]);
    return [out];
  });
}

function expectClose(actual: Record<string, number> | undefined, expected: Record<string, number>): void {
  expect(actual, "a printed value").toBeDefined();
  for (const key of Object.keys(expected)) expect(actual![key]!, `${key} of ${JSON.stringify(actual)}`).toBeCloseTo(expected[key]!, 4);
}

describe("actor transform nodes", () => {
  it("returns each node's documented value on an empty reference and reports the empty reference once per node", async () => {
    // [node, output, documented value]: Target reads an actor that does not exist or an unset component variable.
    const table: Array<[typeId: string, pinId: string, target: "actor" | "component", expected: Record<string, number>]> = [
      ["transform.getLocation", "out", "actor", { x: 0, y: 0, z: 0 }],
      ["transform.getScale", "out", "actor", { x: 1, y: 1, z: 1 }],
      ["transform.getWorldLocation", "out", "actor", { x: 0, y: 0, z: 0 }],
      ["transform.getWorldScale", "out", "actor", { x: 1, y: 1, z: 1 }],
      ["transform.getComponentRelativeScale", "out", "component", { x: 1, y: 1, z: 1 }],
      ["transform.getComponentWorldScale", "out", "component", { x: 1, y: 1, z: 1 }],
      ["scene-layer.getRenderTransform", "scale", "actor", { x: 1, y: 1 }],
      ["scene-layer.getRenderTransform", "pivot", "actor", { x: 0.5, y: 0.5 }],
    ];
    const readers = table.map(([typeId], index) => n(`read${index}`, typeId));
    const graph = beginPlay(table.map((row, index): Step => [`read${index}`, row[1]]), [
      n("ghost", "actor.getOfClass", { "default:classId": "NoSuchClass" }),
      n("nobody", "variables.get", { variableName: "Nobody", typeId: "object", typeClassId: "ActorComponent", implicitSelf: true }),
      ...readers,
    ], table.map(([, , target], index) => wire(target === "actor" ? "ghost" : "nobody", target === "actor" ? "out" : "value", `read${index}`, "target")));
    const scenario = await play(graph, [], {}, [{ name: "Nobody", type: "object", typeClassId: "ActorComponent", defaultValue: null }] as never);
    const out = printed(scenario.commands);
    expect(out).toHaveLength(table.length);
    table.forEach(([, , , expected], index) => expectClose(out[index], expected));
    // One report for each reading node.
    expect(scenario.logs("Script")).toHaveLength(table.length);
  });

  describe("world space for an attached actor", () => {
    // Parent at (100, 0, 0), turned yaw 90 (its +Z is world +X), scale 2; the probe sits at (0, 0, 50) in it.
    const parent = createActor("parent", "Parent", { transform: pose([100, 0, 0], 90, [2, 2, 2]) });
    const attached: Partial<SerializedActor> = { parentId: "parent", transform: pose([0, 0, 50]) };

    it("reads the world location, rotation and scale, while the parent-relative nodes keep reading the parent's space", async () => {
      const graph = beginPlay([["worldAt", "out"], ["localAt", "out"], ["worldRot", "out"], ["worldScale", "out"], ["localScale", "out"]], [
        n("worldAt", "transform.getWorldLocation"), n("localAt", "transform.getLocation"), n("worldRot", "transform.getWorldRotation"),
        n("worldScale", "transform.getWorldScale"), n("localScale", "transform.getScale"),
      ]);
      const out = printed((await play(graph, [parent], attached)).commands);
      expect(out).toHaveLength(5);
      expectClose(out[0], { x: 200, y: 0, z: 0 });
      expectClose(out[1], { x: 0, y: 0, z: 50 });
      expectClose(out[2], { pitch: 0, yaw: 90, roll: 0 });
      expectClose(out[3], { x: 2, y: 2, z: 2 });
      expectClose(out[4], { x: 1, y: 1, z: 1 });
    });

    it("Add Actor World Offset moves along the world's axes, not the parent's", async () => {
      const graph = beginPlay([n("slide", "transform.addWorldOffset"), ["worldAt", "out"], ["localAt", "out"]],
        [v3("east", 10, 0, 0), n("worldAt", "transform.getWorldLocation"), n("localAt", "transform.getLocation")],
        [wire("east", "out", "slide", "offset")]);
      const out = printed((await play(graph, [parent], attached)).commands);
      expectClose(out[0], { x: 210, y: 0, z: 0 });
      expectClose(out[1], { x: 0, y: 0, z: 55 });
    });

    it.each([
      ["turned", [2, 2, 2], 90],
      ["mirrored", [-1, 1, 1], 0],
      ["mirrored and turned", [2, 2, -2], 90],
    ] as const)("Add Actor World Rotation turns about the world's axes under a %s parent", async (_name, scale, yaw) => {
      const frame = createActor("parent", "Parent", { transform: pose([100, 0, 0], yaw, [...scale]) });
      const graph = beginPlay([["before", "out"], n("turn", "transform.addWorldRotation"), ["after", "out"]],
        [rot("thirty", 0, 30, 0), n("before", "transform.getWorldRotation"), n("after", "transform.getWorldRotation")],
        [wire("thirty", "out", "turn", "rotation")]);
      const [before, after] = printed((await play(graph, [frame], attached)).commands) as Array<{ pitch: number; yaw: number; roll: number }>;
      expect([after!.pitch, after!.roll]).toEqual([before!.pitch, before!.roll]);
      expect((after!.yaw - before!.yaw + 360) % 360).toBeCloseTo(30, 3);
    });

    it.each([["stretched", [2, 1, 1]], ["stretched and mirrored", [-3, 1, 1]], ["flattened", [1, 1, 0]]] as const)("Add Actor World Rotation keeps turning under a %s parent", async (_name, scale) => {
      const frame = createActor("parent", "Parent", { transform: pose([0, 0, 0], 0, [...scale]) });
      const turns = ["a", "b", "c", "d", "e", "f"];
      const graph = beginPlay([...turns.map((id) => n(id, "transform.addWorldRotation")), ["after", "out"]],
        [rot("thirty", 0, 30, 0), n("after", "transform.getRotation")], turns.map((id) => wire("thirty", "out", id, "rotation")));
      const [after] = printed((await play(graph, [frame], attached)).commands) as Array<{ pitch: number; yaw: number; roll: number }>;
      expect(Math.abs(after!.pitch) + Math.abs(after!.roll)).toBeCloseTo(0, 6);
      expect(Math.abs(after!.yaw)).toBeCloseTo(180, 3);
    });

    it("Set Actor World Location, Rotation and Scale write the parent-relative values that reach them", async () => {
      const graph = beginPlay([
        n("place", "transform.setWorldLocation"), n("turn", "transform.setWorldRotation"), n("grow", "transform.setWorldScale"),
        ["localAt", "out"], ["localRot", "out"], ["localScale", "out"], ["worldAt", "out"], ["worldRot", "out"], ["worldScale", "out"],
      ], [
        v3("origin", 0, 0, 0), rot("level", 0, 0, 0), v3("four", 4, 4, 4),
        n("localAt", "transform.getLocation"), n("localRot", "transform.getRotation"), n("localScale", "transform.getScale"),
        n("worldAt", "transform.getWorldLocation"), n("worldRot", "transform.getWorldRotation"), n("worldScale", "transform.getWorldScale"),
      ], [wire("origin", "out", "place", "location"), wire("level", "out", "turn", "rotation"), wire("four", "out", "grow", "scale")]);
      const out = printed((await play(graph, [parent], attached)).commands);
      expect(out).toHaveLength(6);
      // World (0, 0, 0) is (-100, 0, 0) from the parent: (0, 0, -50) in its turned, doubled space.
      expectClose(out[0], { x: 0, y: 0, z: -50 });
      expectClose(out[1], { pitch: 0, yaw: -90, roll: 0 });
      expectClose(out[2], { x: 2, y: 2, z: 2 });
      expectClose(out[3], { x: 0, y: 0, z: 0 });
      expectClose(out[4], { pitch: 0, yaw: 0, roll: 0 });
      expectClose(out[5], { x: 4, y: 4, z: 4 });
    });

    it("composes every ancestor: a probe under a parent under a grandparent", async () => {
      // Grandparent at the origin, scale 2; parent at (10, 0, 0) in it, scale 3; the probe at (1, 0, 0) in the parent.
      const grandparent = createActor("grandparent", "Grandparent", { transform: pose([0, 0, 0], 0, [2, 2, 2]) });
      const middle = createActor("parent", "Parent", { parentId: "grandparent", transform: pose([10, 0, 0], 0, [3, 3, 3]) });
      const graph = beginPlay([
        ["worldAt", "out"], ["worldScale", "out"],
        n("slide", "transform.addWorldOffset"), ["localAt", "out"],
        n("place", "transform.setWorldLocation"), ["localAt", "out"],
        n("grow", "transform.setWorldScale"), ["localScale", "out"],
      ], [
        v3("six", 6, 0, 0), v3("at32", 32, 0, 0), v3("twelve", 12, 12, 12),
        n("worldAt", "transform.getWorldLocation"), n("worldScale", "transform.getWorldScale"),
        n("localAt", "transform.getLocation"), n("localScale", "transform.getScale"),
      ], [wire("six", "out", "slide", "offset"), wire("at32", "out", "place", "location"), wire("twelve", "out", "grow", "scale")]);
      const out = printed((await play(graph, [grandparent, middle], { parentId: "parent", transform: pose([1, 0, 0]) })).commands);
      expect(out).toHaveLength(5);
      expectClose(out[0], { x: 26, y: 0, z: 0 });
      expectClose(out[1], { x: 6, y: 6, z: 6 });
      // 6 world units are 1 in the parent's space (scale 6 in all).
      expectClose(out[2], { x: 2, y: 0, z: 0 });
      // World 32 is 12 past the parent's world origin (20): 2 in its space.
      expectClose(out[3], { x: 2, y: 0, z: 0 });
      expectClose(out[4], { x: 2, y: 2, z: 2 });
    });

    it("reads and writes world values directly on an actor without a parent", async () => {
      const graph = beginPlay([n("place", "transform.setWorldLocation"), ["worldAt", "out"], ["localAt", "out"]],
        [v3("spot", 3, 4, 5), n("worldAt", "transform.getWorldLocation"), n("localAt", "transform.getLocation")],
        [wire("spot", "out", "place", "location")]);
      const out = printed((await play(graph, [], { transform: pose([1, 1, 1], 45, [2, 2, 2]) })).commands);
      expectClose(out[0], { x: 3, y: 4, z: 5 });
      expectClose(out[1], { x: 3, y: 4, z: 5 });
    });
  });
});
