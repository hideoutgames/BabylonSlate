import { describe, expect, it, vi } from "vitest";
import { createDefaultScene, type SerializedGraph, type SerializedScene } from "@haptic/core";
import { engineParentOf } from "@haptic/editor-kit";
import { hydrateSerializedGraphForEditor } from "../services/graph-validation";
import { commitLogicGraph } from "./logic-graph-document";
import { logicGraphOrDefault } from "./logic-graph-or-default";
import {
  pinPromotion,
  promotePinMenuItems,
  promotePinToVariable,
  promoteTargets,
  type PromotePinOptions,
} from "./promote-pin-to-variable";

type Node = SerializedGraph["nodes"][number];
type Edge = SerializedGraph["edges"][number];

const node = (id: string, type: string, position = { x: 0, y: 0 }, data: Record<string, unknown> = {}): Node =>
  ({ id, type, position, data });
const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge =>
  ({ id: `e:${source}:${sourceHandle}:${target}:${targetHandle}`, source, sourceHandle, target, targetHandle });
/** The graph as the Script canvas shows it: hydrated pins. */
const shown = (graph: SerializedGraph) => hydrateSerializedGraphForEditor(graph);
const parentOf = (id: string) => engineParentOf(id) ?? null;

/** Promote `pinId` on the Event Graph `content`, with ids id0 (the variable) and id1 (its node). */
function promote(content: SerializedGraph, nodeId: string, pinId: string, extra: Partial<PromotePinOptions> = {}) {
  let next = 0;
  return promotePinToVariable({
    canvas: shown(content),
    content,
    nodeId,
    pinId,
    target: "class",
    functionId: null,
    classId: "Hero",
    idFactory: () => `id${next++}`,
    ...extra,
  });
}
const wires = (graph: SerializedGraph | undefined) =>
  graph?.edges.map((edge) => `${edge.source}.${edge.sourceHandle} -> ${edge.target}.${edge.targetHandle}`);

// Spawn Particles At Location: exec in and out, an Actor `Effect` output and literal inputs.
const spawn = () => node("spawn", "particles.spawnAtLocation");

describe("promotePinToVariable: output pins", () => {
  it("makes a variable of the pin's class and a Set beside the node, wired to its value and its free exec output", () => {
    const result = promote({ nodes: [spawn()], edges: [] }, "spawn", "effect");
    expect(result?.memberId).toBe("id0");
    expect(result?.nodeId).toBe("id1");
    expect(result?.graph.members).toEqual([
      { id: "id0", kind: "variable", name: "Effect", typeId: "object", typeClassId: "Actor" },
    ]);
    const set = result?.graph.nodes.find((entry) => entry.id === "id1");
    // Right of the 320-wide node, with 64 between them, at its height.
    expect(set).toMatchObject({
      type: "variables.set",
      position: { x: 384, y: 0 },
      data: { title: "Set Effect", variableId: "id0", variableName: "Effect", scope: "member", classId: "Hero" },
    });
    expect(wires(result?.graph)).toEqual(["spawn.effect -> id1.value", "spawn.execOut -> id1.execIn"]);
  });

  it("wires only the value when the node's exec output is already wired", () => {
    const content = { nodes: [spawn(), node("log", "debug.log", { x: 400, y: 400 })], edges: [wire("spawn", "execOut", "log", "execIn")] };
    expect(wires(promote(content, "spawn", "effect")?.graph)).toEqual([
      "spawn.execOut -> log.execIn",
      "spawn.effect -> id1.value",
    ]);
  });

  it("wires only the value from a pure node", () => {
    expect(wires(promote({ nodes: [node("owner", "actor.getOwner")], edges: [] }, "owner", "out")?.graph))
      .toEqual(["owner.out -> id1.value"]);
  });

  it("moves the new node down past a node in its spot", () => {
    const content = { nodes: [spawn(), node("concat", "string.concat", { x: 384, y: 0 })], edges: [] };
    // Concat is two rows tall (140); 24 clear below it.
    expect(promote(content, "spawn", "effect")?.graph.nodes.find((entry) => entry.id === "id1")?.position)
      .toEqual({ x: 384, y: 164 });
  });

  it("keeps an Array pin's container and element class, with an empty default", () => {
    const content = { nodes: [node("all", "actor.getAllOfClass", undefined, { "default:classId": "Enemy" })], edges: [] };
    expect(promote(content, "all", "out")?.graph.members).toEqual([
      { id: "id0", kind: "variable", name: "Out", typeId: "object", typeClassId: "Enemy", container: "array", defaultValue: [] },
    ]);
  });

  it("names the variable after the pin in Title Case, free among the graph's variables and the reserved names", () => {
    const tick = node("tick", "flow.event.tick");
    expect(promote({ nodes: [tick], edges: [] }, "tick", "deltaSeconds")?.graph.members?.[0]?.name).toBe("Delta Seconds");
    const content: SerializedGraph = {
      nodes: [spawn()],
      edges: [],
      members: [{ id: "taken", kind: "variable", name: "Effect", typeId: "float" }],
    };
    expect(promote(content, "spawn", "effect", { reservedNames: ["Effect_1"] })?.graph.members?.map((entry) => entry.name))
      .toEqual(["Effect", "Effect_2"]);
  });
});

describe("promotePinToVariable: input pins", () => {
  it("feeds an unwired input from a new Get to its left, carrying its literal into the variable's default", () => {
    const content = { nodes: [node("spawn", "particles.spawnAtLocation", { x: 0, y: 0 }, { "default:location": { x: 1, y: 2, z: 3 } })], edges: [] };
    const result = promote(content, "spawn", "location");
    expect(result?.graph.members).toEqual([
      { id: "id0", kind: "variable", name: "Location", typeId: "vec3", defaultValue: { x: 1, y: 2, z: 3 } },
    ]);
    expect(result?.graph.nodes.find((entry) => entry.id === "id1")).toMatchObject({
      type: "variables.get",
      position: { x: -384, y: 0 },
      data: { title: "Get Location", variableId: "id0" },
    });
    expect(wires(result?.graph)).toEqual(["id1.value -> spawn.location"]);
  });

  it("leaves the type default when the literal is not stored as the variable's default is", () => {
    const content = { nodes: [node("spawn", "particles.spawnAtLocation", undefined, { "default:location": "1,2,3" })], edges: [] };
    expect(promote(content, "spawn", "location")?.graph.members?.[0]?.defaultValue).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe("pinPromotion: pins that cannot be promoted", () => {
  const graph = shown({
    nodes: [spawn(), node("concat", "string.concat"), node("each", "flow.forEach")],
    edges: [wire("concat", "out", "spawn", "system")],
  });

  it.each([
    ["a wired input", "spawn", "system"],
    ["an exec pin", "spawn", "execOut"],
    ["an unresolved Wildcard", "each", "element"],
    ["a missing pin", "spawn", "nothing"],
  ])("refuses %s", (_label, nodeId, pinId) => {
    expect(pinPromotion(graph, nodeId, pinId)).toBeNull();
    expect(promotePinMenuItems(graph, nodeId, pinId, ["class", "local"], vi.fn())).toEqual([]);
  });

  it("offers the Class variant, then the Local one, and promotes to the picked one", () => {
    const promote = vi.fn();
    const items = promotePinMenuItems(graph, "spawn", "effect", ["class", "local"], promote);
    const actions = items.map((item) => {
      if (item.type !== undefined && item.type !== "item") throw new Error("Promote items are actions");
      return item;
    });
    expect(actions.map((item) => [item.label, item.testId])).toEqual([
      ["Promote to Variable", "graph-pin-promote-variable"],
      ["Promote to Local Variable", "graph-pin-promote-local-variable"],
    ]);
    actions[1]!.onSelect();
    expect(promote).toHaveBeenCalledWith("local");
  });
});

describe("promoteTargets", () => {
  it.each([
    ["a Class's Event Graph", { parentClass: "Actor", functionId: null }, ["class"]],
    ["a Class's function", { parentClass: "Actor", functionId: "fn" }, ["class", "local"]],
    ["a Function Library's function", { parentClass: "FunctionLibrary", functionId: "fn" }, ["local"]],
    ["an Animation Object", { parentClass: "Object", functionId: null, animationObject: true }, []],
  ])("in %s: %j", (_label, host, expected) => {
    expect(promoteTargets({ parentOf, ...host })).toEqual(expected);
  });
});

describe("promotePinToVariable in a function graph", () => {
  const content = (): SerializedGraph => ({
    nodes: [],
    edges: [],
    members: [{ id: "fn", kind: "function", name: "Fire", pins: [] }],
    functionGraphs: { fn: { nodes: [spawn()], edges: [] } },
  });
  const inFunction = (target: "class" | "local") => {
    const graph = content();
    let next = 0;
    return promotePinToVariable({
      canvas: shown({ ...graph.functionGraphs!.fn!, members: graph.members }),
      content: graph,
      nodeId: "spawn",
      pinId: "effect",
      target,
      functionId: "fn",
      idFactory: () => `id${next++}`,
    })!.graph;
  };

  it("declares a Local Variable of the function and places its Set in the function", () => {
    const graph = inFunction("local");
    expect(graph.members?.find((entry) => entry.id === "id0")).toMatchObject({ name: "Effect", functionId: "fn" });
    expect(graph.functionGraphs?.fn?.nodes.find((entry) => entry.id === "id1")?.data).toMatchObject({ scope: "local", functionId: "fn" });
    expect(wires(graph.functionGraphs?.fn)).toEqual(["spawn.effect -> id1.value", "spawn.execOut -> id1.execIn"]);
    expect(graph.nodes).toEqual([]);
  });

  it("declares a Class variable from a function and places its Set in the function", () => {
    const graph = inFunction("class");
    expect(graph.members?.find((entry) => entry.id === "id0")?.functionId).toBeUndefined();
    expect(graph.functionGraphs?.fn?.nodes.find((entry) => entry.id === "id1")?.data.scope).toBe("member");
  });

  it("makes no Local Variable outside a function", () => {
    expect(promote(content(), "spawn", "effect", { target: "local" })).toBeNull();
  });
});

it("keeps a never-edited Scene Layer script's seeded events, and only the one it wires loses its disabled mark", () => {
  const document = { ref: { kind: "scene-layer" }, content: createDefaultScene() };
  const content = logicGraphOrDefault(document, { parentClass: "SceneLayer", parentOf, assetType: "SceneLayer" })!;
  const result = promote(content, "event-tick", "deltaSeconds")!;
  const commit = commitLogicGraph("scene-layer", document.content, result.graph);
  if (commit.kind !== "scene") throw new Error("a Scene Layer commits its scene");
  const script = (commit.scene as SerializedScene).script!;
  expect(script.nodes.map((entry) => [entry.id, entry.type, entry.data.autoDisabled])).toEqual([
    ["event-begin-play", "flow.event.beginPlay", true],
    ["event-tick", "flow.event.tick", undefined],
    ["id1", "variables.set", undefined],
  ]);
  expect(script.members?.map((entry) => [entry.name, entry.typeId, entry.defaultValue])).toEqual([["Delta Seconds", "float", 0]]);
});
