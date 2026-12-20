import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import type { GraphPin } from "@haptic/scripting";
import { defaultNodeRegistry, hydrateSerializedGraphForEditor } from "./graph-hydration";
import { validateSerializedGraph } from "./graph-validation";
import { compileGraphDocument } from "./script-compiler";
import { toSerializedGraph } from "@haptic/graph-ui";
import { commitLogicGraph } from "../lib/logic-graph-document";

type Field = { id: string; name: string; typeId: string; typeClassId?: string };

const RANK = { "enum-rank": { name: "Rank", members: [{ id: "m-gold", name: "Gold", value: 0 }, { id: "m-bronze", name: "Bronze", value: 1 }] } };
const SCORE: Field = { id: "f-score", name: "Score", typeId: "int" };
const TITLE: Field = { id: "f-title", name: "Title", typeId: "string" };
const RANK_FIELD: Field = { id: "f-rank", name: "Rank", typeId: "enum", typeClassId: "enum-rank" };
const cards = (...fields: Field[]) => ({ "struct-card": { name: "Card", fields } });

const CARDS_VARIABLE = {
  variableId: "cards", variableName: "Cards", scope: "member", implicitSelf: true,
  typeId: "struct", typeClassId: "struct-card", container: "array",
};

/** Begin Play prints the Index Find Array Item By Field finds in the Cards variable, read through `through` (a node between them). */
function findGraph(fieldId: string, options: { through?: "slice"; valueWire?: boolean } = {}): SerializedGraph {
  const via = options.through === "slice";
  return {
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "get", type: "variables.get", position: { x: 0, y: 200 }, data: CARDS_VARIABLE },
      ...(via ? [{ id: "slice", type: "array.slice", position: { x: 200, y: 200 }, data: { "default:end": 10 } }] : []),
      { id: "find", type: "array.findByField", position: { x: 400, y: 200 }, data: { fieldId } },
      { id: "print", type: "debug.print", position: { x: 600, y: 0 }, data: {} },
      ...(options.valueWire ? [{ id: "seven", type: "literal.makeInt", position: { x: 200, y: 400 }, data: { "default:in": 7 } }] : []),
    ],
    edges: [
      { id: "e1", source: "begin", target: "print", sourceHandle: "execOut", targetHandle: "execIn" },
      ...(via
        ? [
          { id: "e2", source: "get", target: "slice", sourceHandle: "value", targetHandle: "array" },
          { id: "e3", source: "slice", target: "find", sourceHandle: "out", targetHandle: "array" },
        ]
        : [{ id: "e2", source: "get", target: "find", sourceHandle: "value", targetHandle: "array" }]),
      { id: "e4", source: "find", target: "print", sourceHandle: "index", targetHandle: "value" },
      ...(options.valueWire ? [{ id: "e5", source: "seven", target: "find", sourceHandle: "out", targetHandle: "value" }] : []),
    ],
    members: [{ id: "cards", kind: "variable", name: "Cards", typeId: "struct", typeClassId: "struct-card", container: "array" }],
  };
}

const registry = defaultNodeRegistry();
const hydrate = (graph: SerializedGraph, structs: ReturnType<typeof cards>) =>
  hydrateSerializedGraphForEditor(graph, registry, { structs, enums: RANK });
const findNode = (graph: SerializedGraph) => graph.nodes.find((node) => node.id === "find")!;
const valuePin = (graph: SerializedGraph) => (findNode(graph).data.__pins as GraphPin[]).find((pin) => pin.id === "value")!;
const fieldDiagnostics = (graph: SerializedGraph, structs: ReturnType<typeof cards>) =>
  validateSerializedGraph(graph, { assetGuid: "class-cards", graphId: "main", structs, enums: RANK })
    .filter((entry) => entry.code.startsWith("array.field_"))
    .map((entry) => ({ code: entry.code, severity: entry.severity, nodeId: entry.nodeId, message: entry.message }));

describe("Find Array Item By Field in a graph", () => {
  it("takes the Structure and its fields from the Array wired in, and types Value as the picked field", () => {
    const hydrated = hydrate(findGraph("f-score"), cards(TITLE, SCORE));
    expect(findNode(hydrated).data).toMatchObject({ fieldId: "f-score", structGuid: "struct-card", fields: [TITLE, SCORE] });
    expect(valuePin(hydrated).type).toEqual({ kind: "int" });
    expect(fieldDiagnostics(findGraph("f-score"), cards(TITLE, SCORE))).toEqual([]);
  });

  it("follows the Array through a wildcard node such as Slice Array", () => {
    const hydrated = hydrate(findGraph("f-score", { through: "slice" }), cards(SCORE));
    expect(findNode(hydrated).data.structGuid).toBe("struct-card");
    expect(valuePin(hydrated).type).toEqual({ kind: "int" });
  });

  it("forgets the Structure once nothing is wired into Array, and keeps the picked field's id", () => {
    const graph = findGraph("f-score");
    const unwired = hydrate({ ...graph, edges: graph.edges.filter((edge) => edge.target !== "find" || edge.targetHandle !== "array") }, cards(SCORE));
    expect(findNode(unwired).data.fieldId).toBe("f-score");
    expect(findNode(unwired).data.structGuid).toBeUndefined();
    expect(findNode(unwired).data.fields).toBeUndefined();
  });

  it("keeps working when the field is renamed: the stored id is unchanged and the node reads the new name", () => {
    const renamed = cards({ ...SCORE, name: "Points" });
    const hydrated = hydrate(findGraph("f-score"), renamed);
    expect(findNode(hydrated).data.fieldId).toBe("f-score");
    expect(findNode(hydrated).data.fields).toEqual([{ ...SCORE, name: "Points" }]);
    expect(fieldDiagnostics(findGraph("f-score"), renamed)).toEqual([]);
  });

  it("keeps a deleted field's id, and validation names the node in an error", () => {
    const hydrated = hydrate(findGraph("f-score"), cards(TITLE));
    expect(findNode(hydrated).data.fieldId).toBe("f-score");
    expect(fieldDiagnostics(findGraph("f-score"), cards(TITLE))).toEqual([{
      code: "array.field_missing", severity: "error", nodeId: "find",
      message: "Find Array Item By Field's field is no longer in Card. Pick another field on the node.",
    }]);
  });

  it("retypes Value with its field, and flags a wire into it that no longer fits, as Break Structure's pins do", () => {
    const wired = findGraph("f-score", { valueWire: true });
    expect(valuePin(hydrate(wired, cards(SCORE))).type).toEqual({ kind: "int" });
    const retyped = cards({ ...SCORE, typeId: "vec3" });
    expect(valuePin(hydrate(wired, retyped)).type).toEqual({ kind: "vec3" });
    const mismatches = validateSerializedGraph(wired, { assetGuid: "class-cards", graphId: "main", structs: retyped, enums: RANK })
      .filter((entry) => entry.code === "type.mismatch");
    expect(mismatches.map((entry) => [entry.nodeId, entry.pinId])).toEqual([["find", "value"]]);
  });

  it("re-checks a retyped field: one Sort Array By Field cannot order is an error", () => {
    const graph: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "get", type: "variables.get", position: { x: 0, y: 200 }, data: CARDS_VARIABLE },
        { id: "sort", type: "array.sortByField", position: { x: 300, y: 0 }, data: { fieldId: "f-score" } },
      ],
      edges: [
        { id: "e1", source: "begin", target: "sort", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "e2", source: "get", target: "sort", sourceHandle: "value", targetHandle: "target" },
      ],
      members: findGraph("").members,
    };
    expect(fieldDiagnostics(graph, cards(SCORE))).toEqual([]);
    expect(fieldDiagnostics(graph, cards({ ...SCORE, typeId: "vec3" }))).toEqual([{
      code: "array.field_not_sortable", severity: "error", nodeId: "sort",
      message: "Sort Array By Field cannot order Card items by Score (Vector3). Pick an Int, Float, String, Bool, Enum or Tag field.",
    }]);
  });

  it("copies an Enum field's member names in member order, for Sort to order by", () => {
    const hydrated = hydrate(findGraph("f-rank"), cards(RANK_FIELD));
    expect(findNode(hydrated).data.enumMembers).toEqual(["Gold", "Bronze"]);
    expect(valuePin(hydrated).type).toEqual({ kind: "enumRef", guid: "enum-rank" });
  });

  it("compiles with the field's current name and its Value as the game reads it", () => {
    // Documents keep the field by id and an Enum Value by member id; the compiled game reads names.
    const stored = [TITLE, RANK_FIELD];
    const make = (id: string, title: string, rank: string) => ({
      id, type: "struct.make", position: { x: 0, y: 0 },
      data: { structGuid: "struct-card", fields: stored, "default:f-title": title, "default:f-rank": rank },
    });
    const content: SerializedGraph = {
      nodes: [
        { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
        make("gold", "first", "m-gold"),
        make("bronze", "second", "m-bronze"),
        { id: "list", type: "array.make", position: { x: 200, y: 0 }, data: { count: 2 } },
        { id: "find", type: "array.findByField", position: { x: 400, y: 0 }, data: { fieldId: "f-rank", "default:value": "m-bronze" } },
        { id: "break", type: "struct.break", position: { x: 600, y: 0 }, data: { structGuid: "struct-card", fields: stored } },
        { id: "log", type: "debug.log", position: { x: 800, y: 0 }, data: {} },
      ],
      edges: [
        { id: "e1", source: "gold", target: "list", sourceHandle: "out", targetHandle: "item0" },
        { id: "e2", source: "bronze", target: "list", sourceHandle: "out", targetHandle: "item1" },
        { id: "e3", source: "list", target: "find", sourceHandle: "out", targetHandle: "array" },
        { id: "e4", source: "find", target: "break", sourceHandle: "item", targetHandle: "in" },
        { id: "e5", source: "break", target: "log", sourceHandle: "f-title", targetHandle: "message" },
        { id: "e6", source: "tick", target: "log", sourceHandle: "execOut", targetHandle: "execIn" },
      ],
    };
    const renamed = { "struct-card": { name: "Card", fields: [{ ...TITLE, name: "Heading" }, { ...RANK_FIELD, name: "Tier" }] } };
    const script = compileGraphDocument(content, { path: "assets/Cards.class.hasset", enums: RANK, structs: renamed });
    expect(script!.source).toContain(`"Tier"`);
    expect(script!.source).not.toContain("f-rank");
    expect(script!.source).not.toContain("m-bronze");
    const logs: string[] = [];
    const body = script!.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onTick = new Function(`${body}\nreturn onTick;`)() as (ctx: unknown) => void;
    onTick({ checkInfiniteLoop: () => {}, formatValue: String, log: (_s: string, _c: string, message: string) => logs.push(message) });
    expect(logs).toEqual(["second"]);
  });

  it("stores only the picked field: what hydration copies from the wire is never saved, so opening changes nothing", () => {
    // A document as saved: the field by id, and a function graph holding a second node.
    const saved: SerializedGraph = {
      ...findGraph("f-rank"),
      functionGraphs: { pick: { nodes: [{ id: "sort", type: "array.sortByField", position: { x: 0, y: 0 }, data: { fieldId: "f-score" } }], edges: [] } },
    };
    const bytes = JSON.stringify(saved);
    const hydrated = hydrate(saved, cards(SCORE, RANK_FIELD));
    expect(JSON.stringify(saved)).toBe(bytes);
    expect(findNode(hydrated).data).toMatchObject({ structGuid: "struct-card", enumMembers: ["Gold", "Bronze"] });
    // Compiling (Play and Export) hydrates its own copy and leaves the document as it was.
    compileGraphDocument(saved, { path: "assets/Cards.class.hasset", enums: RANK, structs: cards(SCORE, RANK_FIELD) });
    expect(JSON.stringify(saved)).toBe(bytes);
    // An edit through the canvas stores the hydrated nodes back: the copies are dropped, the picked field kept.
    const canvas = toSerializedGraph(hydrated.nodes, hydrated.edges, { members: hydrated.members }) as SerializedGraph;
    const commit = commitLogicGraph("class", saved, { ...canvas, functionGraphs: {
      pick: { nodes: [{ id: "sort", type: "array.sortByField", position: { x: 0, y: 0 }, data: { fieldId: "f-score", structGuid: "struct-card", fields: [SCORE] } }], edges: [] },
    } });
    expect(commit.kind).toBe("graph");
    const stored = commit.kind === "graph" ? commit.graph : saved;
    const storedFind = stored.nodes.find((node) => node.id === "find")!.data;
    expect(storedFind.fieldId).toBe("f-rank");
    for (const key of ["structGuid", "fields", "enumMembers"]) {
      expect(storedFind).not.toHaveProperty(key);
      expect(stored.functionGraphs!.pick!.nodes[0]!.data).not.toHaveProperty(key);
    }
    // So no saved graph holds a field's name or type: renaming or retyping it rewrites none.
    expect(JSON.stringify(stored)).not.toContain("\"Rank\",\"typeId\"");
  });
});
