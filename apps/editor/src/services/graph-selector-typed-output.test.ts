import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { classParentLookup } from "../lib/class-asset-lookup";
import {
  classHierarchyFromParentOf,
  hydrateSerializedGraphForEditor,
  materializeLogicGraph,
  validateSerializedGraph,
} from "./graph-validation";

const registry = createDefaultNodeRegistry();
const projectParents: Record<string, string> = { Hero: "Actor", Enemy: "Actor", Health: "ActorComponent" };
// The editor's own lookup: Scene Layer asset classes descend from Scene Layer.
const documentParentOf = classParentLookup([]);
const parentOf = (id: string) => projectParents[id] ?? documentParentOf(id);
const hierarchy = classHierarchyFromParentOf(parentOf);

type Node = SerializedGraph["nodes"][number];
const node = (id: string, type: string, data: Record<string, unknown>, x = 0): Node => ({ id, type, position: { x, y: 0 }, data });
/** A Set node of one of this Class's variables, typed as an object reference to `classId`. */
const setVariable = (id: string, classId: string): Node =>
  node(id, "variables.set", { variableName: id, typeId: "object", typeClassId: classId, implicitSelf: true }, 400);
const classVariable = (classId: string): Node =>
  node("kind", "variables.get", { variableName: "Kind", typeId: "class", typeClassId: classId, implicitSelf: true });
const wire = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id, source, sourceHandle, target, targetHandle });

/** Validation checks what runs: Event Begin Play runs the graph's exec nodes in order. */
function withBeginPlay(graph: SerializedGraph): SerializedGraph {
  const execNodes = graph.nodes.filter((entry) => registry.get(entry.type)?.pins({}).some((pin) => pin.id === "execIn"));
  const sources = ["begin", ...execNodes.map((entry) => entry.id)];
  return {
    nodes: [node("begin", "flow.event.beginPlay", {}), ...graph.nodes],
    edges: [...graph.edges, ...execNodes.map((entry, index) => wire(`x${index}`, sources[index]!, "execOut", entry.id, "execIn"))],
  };
}

function mismatches(graph: SerializedGraph): string[] {
  return validateSerializedGraph(withBeginPlay(graph), { assetGuid: "level", graphId: "main", classId: "Level", parentOf, hierarchy })
    .filter((entry) => entry.code === "type.mismatch")
    .map((entry) => entry.pinId ?? "");
}

function hydratedPinType(graph: SerializedGraph, nodeId: string, pinId: string): unknown {
  const hydrated = hydrateSerializedGraphForEditor(graph, registry, { parentOf });
  const pins = hydrated.nodes.find((entry) => entry.id === nodeId)?.data.__pins as Array<{ id: string; type: unknown }>;
  return pins.find((entry) => entry.id === pinId)?.type;
}

function materializedPinType(graph: SerializedGraph, nodeId: string, pinId: string): unknown {
  const logic = materializeLogicGraph(graph, "main", "event", { parentOf });
  return logic.nodes.find((entry) => entry.id === nodeId)?.pins.find((entry) => entry.id === pinId)?.type;
}

describe("selector-typed outputs in the editor", () => {
  it("feeds a Hero pin from Spawn Actor with Hero picked, without a Cast", () => {
    const graph: SerializedGraph = {
      nodes: [node("spawn", "actor.spawn", { "default:classId": "Hero" }), setVariable("hero", "Hero")],
      edges: [wire("d1", "spawn", "out", "hero", "value")],
    };
    expect(mismatches(graph)).toEqual([]);
    // The wire into the variable survives hydrate.
    expect(hydrateSerializedGraphForEditor(graph, registry, { parentOf }).edges.map((edge) => edge.id)).toEqual(["d1"]);
  });

  it("rejects the same wire while no Class is picked, as before", () => {
    const graph: SerializedGraph = {
      nodes: [node("spawn", "actor.spawn", {}), setVariable("hero", "Hero")],
      edges: [wire("d1", "spawn", "out", "hero", "value")],
    };
    expect(mismatches(graph)).toEqual(["value"]);
  });

  it("types the output from a Class variable wired into the selector, over the picked Class", () => {
    const graph: SerializedGraph = {
      nodes: [classVariable("Hero"), node("spawn", "actor.getOfClass", { "default:classId": "Enemy" }, 200), setVariable("hero", "Hero")],
      edges: [wire("c1", "kind", "value", "spawn", "classId"), wire("d1", "spawn", "out", "hero", "value")],
    };
    expect(hydratedPinType(graph, "spawn", "out")).toEqual({ kind: "objectRef", classId: "Hero" });
    expect(materializedPinType(graph, "spawn", "out")).toEqual({ kind: "objectRef", classId: "Hero" });
    expect(mismatches(graph)).toEqual([]);
  });

  it("falls back to the selector's declared Class when the wire into it names no Class", () => {
    const graph: SerializedGraph = {
      nodes: [node("gone", "variables.get", { variableName: "Gone", typeId: "float", implicitSelf: true }), node("get", "component.get", { "default:classId": "Health" }, 200)],
      edges: [wire("c1", "gone", "value", "get", "classId")],
    };
    expect(hydratedPinType(graph, "get", "out")).toEqual({ kind: "objectRef", classId: "ActorComponent" });
    expect(materializedPinType(graph, "get", "out")).toEqual({ kind: "objectRef", classId: "ActorComponent" });
  });

  it("follows a Make Class with Hero picked into Spawn Actor", () => {
    const graph: SerializedGraph = {
      nodes: [node("kind", "literal.makeClass", { "default:in": "Hero" }), node("spawn", "actor.spawn", {}, 200)],
      edges: [wire("c1", "kind", "out", "spawn", "classId")],
    };
    expect(hydratedPinType(graph, "spawn", "out")).toEqual({ kind: "objectRef", classId: "Hero" });
    expect(mismatches(graph)).toEqual([]);
  });

  it("regenerates stale saved base-typed pins, on the canvas and for compile alike", () => {
    const stale = [{ id: "out", name: "Out", kind: "data", direction: "out", type: { kind: "array", element: { kind: "objectRef", classId: "Actor" } } }];
    const graph: SerializedGraph = {
      nodes: [node("all", "actor.getAllOfClass", { "default:classId": "Hero", __nodeType: "actor.getAllOfClass", __pins: stale })],
      edges: [],
    };
    const expected = { kind: "array", element: { kind: "objectRef", classId: "Hero" } };
    expect(hydratedPinType(graph, "all", "out")).toEqual(expected);
    expect(materializedPinType(graph, "all", "out")).toEqual(expected);
  });

  it("drops a variable wire that no longer fits when the picked Class changes, and keeps one that still fits", () => {
    const graph: SerializedGraph = {
      nodes: [node("spawn", "actor.deferredSpawn", { "default:classId": "Enemy" }), setVariable("hero", "Hero"), setVariable("any", "Actor")],
      edges: [wire("toHero", "spawn", "out", "hero", "value"), wire("toActor", "spawn", "out", "any", "value")],
    };
    expect(hydrateSerializedGraphForEditor(graph, registry, { parentOf }).edges.map((edge) => edge.id)).toEqual(["toActor"]);
  });

  describe("Finish Deferred Spawn Actor", () => {
    const deferred = (data: Record<string, unknown>) => node("begin1", "actor.deferredSpawn", data);
    const finish = node("finish", "actor.finishDeferredSpawn", {}, 200);
    const toFinish = wire("a1", "begin1", "out", "finish", "actor");

    it("types Out as the Class of the Actor wired in, so it feeds a Hero pin without a Cast", () => {
      const graph: SerializedGraph = {
        nodes: [deferred({ "default:classId": "Hero" }), finish, setVariable("hero", "Hero")],
        edges: [toFinish, wire("d1", "finish", "out", "hero", "value")],
      };
      expect(hydratedPinType(graph, "finish", "out")).toEqual({ kind: "objectRef", classId: "Hero" });
      expect(materializedPinType(graph, "finish", "out")).toEqual({ kind: "objectRef", classId: "Hero" });
      expect(mismatches(graph)).toEqual([]);
      // The Class is derived from the wire, never stored on the node.
      const hydrated = hydrateSerializedGraphForEditor(graph, registry, { parentOf });
      expect(hydrated.nodes.find((entry) => entry.id === "finish")?.data).not.toHaveProperty("default:actor");
    });

    it("follows a Class wired into Spawn Actor Deferred through to Out", () => {
      const graph: SerializedGraph = {
        nodes: [classVariable("Hero"), deferred({ "default:classId": "Enemy" }), finish],
        edges: [wire("c1", "kind", "value", "begin1", "classId"), toFinish],
      };
      expect(hydratedPinType(graph, "finish", "out")).toEqual({ kind: "objectRef", classId: "Hero" });
      expect(materializedPinType(graph, "finish", "out")).toEqual({ kind: "objectRef", classId: "Hero" });
    });

    it("types a plain Actor while nothing is wired in, and rejects the Hero wire", () => {
      const graph: SerializedGraph = {
        nodes: [deferred({ "default:classId": "Hero" }), finish, setVariable("hero", "Hero")],
        edges: [wire("d1", "finish", "out", "hero", "value")],
      };
      expect(hydratedPinType(graph, "finish", "out")).toEqual({ kind: "objectRef", classId: "Actor" });
      expect(mismatches(graph)).toEqual(["value"]);
    });
  });

  describe("Create Scene Layer", () => {
    const layerClass = "SceneLayer:guid-hud";

    it("feeds a pin typed to the picked Scene Layer's class and a plain Scene Layer pin", () => {
      const graph: SerializedGraph = {
        nodes: [
          node("create", "scene-layer.create", { "default:asset": "guid-hud" }),
          setVariable("hud", layerClass),
          node("remove", "scene-layer.remove", {}, 400),
        ],
        edges: [wire("d1", "create", "out", "hud", "value"), wire("d2", "create", "out", "remove", "layer")],
      };
      expect(hydratedPinType(graph, "create", "out")).toEqual({ kind: "objectRef", classId: layerClass });
      expect(mismatches(graph)).toEqual([]);
    });

    it("types a plain Scene Layer with no asset picked, or with the asset wired in", () => {
      const unpicked: SerializedGraph = {
        nodes: [node("create", "scene-layer.create", {}), setVariable("hud", layerClass)],
        edges: [wire("d1", "create", "out", "hud", "value")],
      };
      expect(mismatches(unpicked)).toEqual(["value"]);
      const wired: SerializedGraph = {
        nodes: [
          node("asset", "variables.get", { variableName: "Layer", typeId: "asset", typeClassId: "SceneLayer", implicitSelf: true }),
          node("create", "scene-layer.create", { "default:asset": "guid-hud" }, 200),
        ],
        edges: [wire("a1", "asset", "value", "create", "asset")],
      };
      expect(hydratedPinType(wired, "create", "out")).toEqual({ kind: "objectRef", classId: "SceneLayer" });
      expect(materializedPinType(wired, "create", "out")).toEqual({ kind: "objectRef", classId: "SceneLayer" });
    });
  });
});
