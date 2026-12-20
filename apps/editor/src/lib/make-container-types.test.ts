import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { pinTypeKey, resolveWildcardPinTypes } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileGraphDocument } from "../services/script-compiler";
import { hydrateSerializedGraphForEditor, materializeLogicGraph, validateSerializedGraph } from "../services/graph-validation";
import { assetHeaderDependencyMetadata } from "./asset-header-dependencies";
import { removePinListEntry } from "./graph-pin-lists";
import {
  canRetypeMakeContainer,
  makeContainerRetypePrompt,
  normalizeMakeContainerTypes,
  planMakeContainerRetype,
  type MakeContainerConnection,
} from "./make-container-types";

type Node = SerializedGraph["nodes"][number];
type Edge = SerializedGraph["edges"][number];

const registry = createDefaultNodeRegistry();
const INT = { kind: "int" };
const FLOAT = { kind: "float" };
const STRING = { kind: "string" };
const asset = (assetType: string) => ({ kind: "assetRef", assetType });
const T = { kind: "resolvingWildcard" };

/** A catalog node with its catalog pins, as a hydrated graph carries them. */
function catalog(id: string, type: string, data: Record<string, unknown> = {}): Node {
  return { id, type, position: { x: 0, y: 0 }, data: { ...data, __pins: registry.get(type)!.pins(data) } };
}

/** A stand-in node with one data pin of `type`. */
function pinNode(id: string, direction: "in" | "out", type: object, pinId = direction === "out" ? "out" : "in"): Node {
  return {
    id,
    type: `test.${id}`,
    position: { x: 0, y: 0 },
    data: { __pins: [{ id: pinId, name: pinId, kind: "data", direction, type }] },
  };
}

function wire(source: string, sourceHandle: string, target: string, targetHandle: string): Edge {
  return { id: `${source}.${sourceHandle}->${target}.${targetHandle}`, source, sourceHandle, target, targetHandle };
}

const nodeData = (graph: Pick<SerializedGraph, "nodes">, id: string) => graph.nodes.find((node) => node.id === id)!.data;
const pinTypes = (graph: Pick<SerializedGraph, "nodes">, id: string) =>
  (nodeData(graph, id).__pins as Array<{ id: string; type: unknown }>).map((pin) => [pin.id, pin.type]);

describe("normalizeMakeContainerTypes", () => {
  it("stores the type a Make Array's wires resolve once it holds a value, and types its pins with it", () => {
    const graph = {
      nodes: [pinNode("int", "out", INT), catalog("make", "array.make", { count: 2, "default:item0": 5 })],
      edges: [wire("int", "out", "make", "item1")],
    };
    const next = normalizeMakeContainerTypes(graph);
    expect(nodeData(next, "make").itemType).toEqual(INT);
    expect(pinTypes(next, "make")).toEqual([["item0", INT], ["item1", INT], ["out", { kind: "array", element: INT }]]);
  });

  it.each([
    { name: "holds no value", data: { count: 2 }, edges: [wire("int", "out", "make", "item1")] },
    { name: "holds only empty values", data: { count: 2, "default:item0": "", "default:item1": null }, edges: [wire("int", "out", "make", "item1")] },
    { name: "has no wire to type it", data: { count: 2, "default:item0": 5 }, edges: [] },
  ])("stores no type on a Make Array that $name", ({ data, edges }) => {
    const graph = { nodes: [pinNode("int", "out", INT), catalog("make", "array.make", data)], edges };
    expect(normalizeMakeContainerTypes(graph)).toBe(graph);
  });

  it("keeps the stored type and values when every wire is unhooked", () => {
    const graph = {
      nodes: [catalog("make", "array.make", { count: 1, itemType: asset("Texture"), "default:item0": "guid-a" })],
      edges: [],
    };
    expect(normalizeMakeContainerTypes(graph)).toBe(graph);
  });

  it("keeps a stored type with no values while a wire still uses it", () => {
    const graph = {
      nodes: [catalog("make", "array.make", { count: 1, itemType: INT }), catalog("len", "array.length")],
      edges: [wire("make", "out", "len", "array")],
    };
    expect(normalizeMakeContainerTypes(graph)).toBe(graph);
  });

  it("forgets the stored type once the node holds no value and has no wire, so its pins are wildcards again", () => {
    const graph = {
      nodes: [catalog("make", "array.make", { count: 1, itemType: INT, "default:item0": "" })],
      edges: [],
    };
    const next = normalizeMakeContainerTypes(graph);
    expect(nodeData(next, "make")).not.toHaveProperty("itemType");
    expect(pinTypes(next, "make")).toEqual([["item0", T], ["out", { kind: "array", element: T }]]);
  });

  it("removes a stored type that cannot be an item type", () => {
    const graph = { nodes: [catalog("make", "array.make", { count: 1, itemType: { kind: "exec" } })], edges: [] };
    expect(nodeData(normalizeMakeContainerTypes(graph), "make")).not.toHaveProperty("itemType");
  });

  it("forgets the type when Remove Pin drops the last value", () => {
    const make = catalog("make", "array.make", { count: 1, itemType: INT, "default:item0": 3 });
    const removed = removePinListEntry("array.make", "make", make.data, [], 0)!;
    const next = normalizeMakeContainerTypes({ nodes: [{ ...make, data: removed.data }], edges: removed.edges });
    expect(nodeData(next, "make")).not.toHaveProperty("itemType");
  });

  it("treats a Make Map's key and value sides apart", () => {
    const stamped = normalizeMakeContainerTypes({
      nodes: [
        pinNode("text", "out", STRING),
        pinNode("number", "out", FLOAT),
        catalog("make", "map.make", { count: 2, "default:key1": "b" }),
      ],
      edges: [wire("text", "out", "make", "key0"), wire("number", "out", "make", "value0")],
    });
    expect(nodeData(stamped, "make").keyType).toEqual(STRING);
    expect(nodeData(stamped, "make")).not.toHaveProperty("valueType");

    const unhooked = normalizeMakeContainerTypes({
      nodes: [catalog("make", "map.make", { count: 1, keyType: STRING, valueType: FLOAT, "default:key0": "a" })],
      edges: [],
    });
    expect(nodeData(unhooked, "make").keyType).toEqual(STRING);
    expect(nodeData(unhooked, "make")).not.toHaveProperty("valueType");
    expect(pinTypes(unhooked, "make")).toEqual([
      ["key0", STRING],
      ["value0", { kind: "resolvingWildcard", group: "V" }],
      ["out", { kind: "map", key: STRING, value: { kind: "resolvingWildcard", group: "V" } }],
    ]);
  });
});

describe("planMakeContainerRetype", () => {
  const texture = asset("Texture");
  const sprite = asset("Sprite");
  /** Make Array holding two Textures: a Texture wired into Item 2, Out into a Texture Array input and into Get Array Item. */
  function textureArray(): SerializedGraph {
    return {
      nodes: [
        catalog("make", "array.make", { count: 3, itemType: texture, "default:item0": "tex-a", "default:item1": "tex-b" }),
        pinNode("sprite", "out", sprite),
        pinNode("texture", "out", texture),
        pinNode("textures", "in", { kind: "array", element: texture }),
        pinNode("sprites", "in", { kind: "array", element: sprite }),
        catalog("get", "array.get"),
      ],
      edges: [
        wire("texture", "out", "make", "item2"),
        wire("make", "out", "textures", "in"),
        wire("make", "out", "get", "array"),
      ],
    };
  }
  const connect = (graph: SerializedGraph, source: string, sourceHandle: string, target: string, targetHandle: string): MakeContainerConnection => {
    const pin = (nodeId: string, pinId: string) =>
      (nodeData(graph, nodeId).__pins as Array<{ id: string; type: unknown }>).find((entry) => entry.id === pinId)!;
    return {
      source, sourceHandle, target, targetHandle,
      sourcePin: pin(source, sourceHandle),
      targetPin: pin(target, targetHandle),
      edge: wire(source, sourceHandle, target, targetHandle),
    };
  };

  it("retypes the items to the new wire's type, dropping the old values and the wires that no longer fit", () => {
    const graph = textureArray();
    const plan = planMakeContainerRetype(graph, connect(graph, "sprite", "out", "make", "item1"))!;
    expect(plan.changes).toEqual([{ side: "item", from: texture, to: sprite }]);
    expect(plan.droppedValues).toBe(2);
    // The Texture into Item 2 and Out into the Texture Array go; Get Array Item follows the new type.
    expect(plan.droppedWires).toBe(2);
    const make = nodeData(plan.graph, "make");
    expect(make.itemType).toEqual(sprite);
    expect(make).not.toHaveProperty("default:item0");
    expect(make).not.toHaveProperty("default:item1");
    expect(pinTypes(plan.graph, "make")[0]).toEqual(["item0", sprite]);
    expect(plan.graph.edges.map((edge) => edge.id)).toEqual([
      "make.out->get.array",
      "sprite.out->make.item1",
    ]);
    expect(makeContainerRetypePrompt(plan)).toEqual({
      title: "Change Item Type?",
      description:
        "Make Array holds Texture values. Changing it to Sprite removes 2 values that cannot be converted and disconnects 2 wires of the old type.",
    });
  });

  it("retypes from Out to the element type of the input it connects to", () => {
    const graph = textureArray();
    const plan = planMakeContainerRetype(graph, connect(graph, "make", "out", "sprites", "in"))!;
    expect(plan.changes).toEqual([{ side: "item", from: texture, to: sprite }]);
    expect(plan.graph.edges.map((edge) => edge.id)).toContain("make.out->sprites.in");
  });

  it("keeps values that are values of the new type, so widening Int to Float loses nothing", () => {
    const graph: SerializedGraph = {
      nodes: [catalog("make", "array.make", { count: 2, itemType: INT, "default:item0": 2 }), pinNode("float", "out", FLOAT)],
      edges: [],
    };
    const plan = planMakeContainerRetype(graph, connect(graph, "float", "out", "make", "item1"))!;
    expect(plan.droppedValues).toBe(0);
    expect(plan.droppedWires).toBe(0);
    expect(nodeData(plan.graph, "make")).toMatchObject({ itemType: FLOAT, "default:item0": 2 });
  });

  it("names both sides when a Make Map's Out retypes keys and values", () => {
    const graph: SerializedGraph = {
      nodes: [
        catalog("make", "map.make", { count: 1, keyType: STRING, valueType: INT, "default:key0": "a", "default:value0": 1 }),
        pinNode("lookup", "in", { kind: "map", key: INT, value: { kind: "bool" } }),
      ],
      edges: [],
    };
    const plan = planMakeContainerRetype(graph, connect(graph, "make", "out", "lookup", "in"))!;
    expect(makeContainerRetypePrompt(plan)).toEqual({
      title: "Change Key and Value Types?",
      description: "Make Map holds String keys and Int values. Changing them to Int keys and Bool values removes 2 values that cannot be converted.",
    });
  });

  it.each([
    {
      name: "a wire its stored type already accepts",
      graph: (): SerializedGraph => ({
        nodes: [catalog("make", "array.make", { count: 1, itemType: asset("Material"), "default:item0": "m" }), pinNode("instance", "out", asset("MaterialInstance"))],
        edges: [],
      }),
      ends: ["instance", "out", "make", "item0"] as const,
    },
    {
      name: "a node that stores no type",
      graph: (): SerializedGraph => ({
        nodes: [catalog("make", "array.make", { count: 1 }), pinNode("float", "out", FLOAT)],
        edges: [],
      }),
      ends: ["float", "out", "make", "item0"] as const,
    },
    {
      name: "Out onto an input that is not an array",
      graph: (): SerializedGraph => ({
        nodes: [catalog("make", "array.make", { count: 1, itemType: INT, "default:item0": 1 }), pinNode("number", "in", FLOAT)],
        edges: [],
      }),
      ends: ["make", "out", "number", "in"] as const,
    },
    {
      name: "a type that cannot be an item",
      graph: (): SerializedGraph => ({
        nodes: [catalog("make", "array.make", { count: 1, itemType: INT, "default:item0": 1 }), pinNode("list", "out", { kind: "array", element: INT })],
        edges: [],
      }),
      ends: ["list", "out", "make", "item0"] as const,
    },
  ])("offers no retype for $name", ({ graph, ends }) => {
    const current = graph();
    const [source, sourceHandle, target, targetHandle] = ends;
    const connection = connect(current, source, sourceHandle, target, targetHandle);
    expect(canRetypeMakeContainer(current, connection)).toBe(false);
    expect(planMakeContainerRetype(current, connection)).toBeNull();
  });
});

describe("Make Array of assets into Get Array Item at a random index", () => {
  const guids = ["sound-a", "sound-b", "sound-c", "sound-d"];
  const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });
  function lootGraph(consumer: "play" | "print"): SerializedGraph {
    return {
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("make", "array.make", {
          count: 4,
          itemType: asset("Audio"),
          ...Object.fromEntries(guids.map((guid, index) => [`default:item${index}`, guid])),
        }),
        // Random Int In Range picks the index.
        node("random", "range.randomInt", { "default:min": 0, "default:max": 3 }),
        node("get", "array.get"),
        consumer === "play" ? node("use", "audio.playAtLocation") : node("use", "debug.print"),
      ],
      edges: [
        wire("begin", "execOut", "use", "execIn"),
        wire("make", "out", "get", "array"),
        wire("random", "value", "get", "index"),
        wire("get", "out", "use", consumer === "play" ? "asset" : "value"),
      ],
    };
  }

  it.each(["play", "print"] as const)("validates, compiles and records every asset when Get's Out feeds %s", (consumer) => {
    const graph = lootGraph(consumer);
    const diagnostics = validateSerializedGraph(graph, { assetGuid: "hero", graphId: "main", classId: "Hero" });
    expect(diagnostics.filter((entry) => entry.severity === "error" || entry.severity === "warning")).toEqual([]);

    const logic = materializeLogicGraph(graph, "main");
    expect(resolveWildcardPinTypes(logic).resolved.get(pinTypeKey("get", "out"))).toEqual(asset("Audio"));

    const compiled = compileGraphDocument(graph, { path: "assets/Hero.class.hasset", parentClassId: "Actor", instrumentInfiniteLoops: false });
    expect(compiled).not.toBeNull();
    for (const guid of guids) expect(compiled!.source).toContain(JSON.stringify(guid));

    const hydrated = hydrateSerializedGraphForEditor(graph);
    // Picked on pins, the four assets load with the Class: nothing is left to an on-demand load at Get Array Item.
    const metadata = assetHeaderDependencyMetadata("Class", hydrated as unknown as Record<string, unknown>);
    expect(metadata.dependencies).toEqual(expect.arrayContaining(guids));
    expect(metadata.requiredDependencies).toEqual(expect.arrayContaining(guids));
  });
});
