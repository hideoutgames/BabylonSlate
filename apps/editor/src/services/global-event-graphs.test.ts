import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { searchPaletteNodes } from "@haptic/graph-ui";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { collectGlobalEventCatalog, type GlobalEventCatalogEntry } from "../lib/global-event-catalog";
import {
  hydrateSerializedGraphForEditor,
  materializeLogicGraph,
  scriptPaletteNodes,
  validateSerializedGraph,
} from "./graph-validation";
import { compileGraphDocument } from "./script-compiler";

const registry = createDefaultNodeRegistry();

const SCORE: GlobalEventCatalogEntry = {
  guid: "ge-score",
  name: "Score Changed",
  fields: [{ id: "f-points", name: "Points", typeId: "int" }, { id: "f-who", name: "Who", typeId: "object", typeClassId: "Actor" }],
};
const DOOR: GlobalEventCatalogEntry = { guid: "ge-door", name: "Door Opened", fields: [] };

const globalRows = (options: Parameters<typeof scriptPaletteNodes>[1]) =>
  scriptPaletteNodes(registry, { globalEvents: [DOOR, SCORE], ...options })
    .filter((row) => row.nodeType?.startsWith("globalEvent."))
    .map((row) => [row.title, row.category]);

describe("Global Events in Add Node", () => {
  it("lists Call Global and Add Global per Global Event in the Global Events category of a Class event graph", () => {
    expect(globalRows({ parentClass: "Actor" })).toEqual([
      ["Call Global Door Opened", "globalEvents"],
      ["Add Global Door Opened", "globalEvents"],
      ["Call Global Score Changed", "globalEvents"],
      ["Add Global Score Changed", "globalEvents"],
    ]);
    const add = scriptPaletteNodes(registry, { parentClass: "Actor", globalEvents: [SCORE] })
      .find((row) => row.id === "globalEvent.event:ge-score")!;
    expect([add.nodeTitle, add.defaultData?.title, add.pins?.map((pin) => pin.name)]).toEqual([
      "Global Score Changed", "Global Score Changed", ["then", "Points", "Who"],
    ]);
    // The generic catalog rows stay hidden.
    expect(scriptPaletteNodes(registry, { parentClass: "Actor" }).some((row) => row.id.startsWith("globalEvent."))).toBe(false);
  });

  it("is found by the event's name and by Global", () => {
    const rows = scriptPaletteNodes(registry, { parentClass: "Actor", globalEvents: [DOOR, SCORE] });
    expect(searchPaletteNodes(rows, "score changed").slice(0, 2).map((row) => row.title)).toEqual([
      "Call Global Score Changed", "Add Global Score Changed",
    ]);
    expect(searchPaletteNodes(rows, "global").filter((row) => row.nodeType?.startsWith("globalEvent.")).length).toBe(4);
  });

  it("offers the call wherever exec nodes go and the event only where a live object receives it", () => {
    const callOnly = [["Call Global Door Opened", "globalEvents"], ["Call Global Score Changed", "globalEvents"]];
    for (const options of [
      { parentClass: "Actor", activeFunctionId: "fn" },
      { parentClass: "FunctionLibrary" },
      { parentClass: "DebugCommand" },
      { parentClass: "BTDecorator" },
      { parentClass: "BTService" },
    ]) expect(globalRows(options), JSON.stringify(options)).toEqual(callOnly);
    for (const parentClass of ["ActorComponent", "Object", "GameInstance", "GameSubsystem", "SceneSubsystem", "BTTask", "Scene", "SceneLayer"]) {
      expect(globalRows({ parentClass }).length, parentClass).toBe(4);
    }
    expect(globalRows({ animationGraphHost: "object" }).length).toBe(4);
    // Pure-only graphs and editor-only graphs get neither.
    expect(globalRows({ animationGraphHost: "rule" })).toEqual([]);
    expect(globalRows({ parentClass: "EditorUtilityObject" })).toEqual([]);
  });
});

/** A Class graph with a Global Score Changed node saved with old fields and title. */
function savedGraph(guid = SCORE.guid): SerializedGraph {
  return {
    nodes: [{
      id: "ping",
      type: "globalEvent.event",
      position: { x: 0, y: 0 },
      data: {
        __nodeType: "globalEvent.event",
        globalEventGuid: guid,
        globalEventName: "Old Name",
        pins: [{ id: "f-points", name: "Old Points", typeId: "float", direction: "in" }],
        title: "Global Old Name",
      },
    }],
    edges: [],
  };
}

describe("Global Event nodes follow their asset", () => {
  it("take the asset's current fields and name when the graph hydrates, so a rename retitles them", () => {
    const node = hydrateSerializedGraphForEditor(savedGraph(), registry, { globalEvents: [SCORE] }).nodes[0]!;
    const pins = (node.data.__pins as Array<{ id: string; type: { kind: string } }>).map((pin) => [pin.id, pin.type.kind]);
    expect([node.data.title, pins]).toEqual(["Global Score Changed", [["execOut", "exec"], ["f-points", "int"], ["f-who", "objectRef"]]]);
    // A node whose asset is gone keeps its last fields and title.
    const orphan = hydrateSerializedGraphForEditor(savedGraph("ge-gone"), registry, { globalEvents: [SCORE] }).nodes[0]!;
    expect([orphan.data.title, (orphan.data.__pins as unknown[]).length]).toEqual(["Global Old Name", 2]);
  });

  it("compile with the asset's current fields, even from a graph saved before they changed", () => {
    const script = compileGraphDocument(savedGraph(), { path: "assets/Hero.class.hasset", globalEvents: [SCORE] })!;
    expect(script.entryPoints.map((entry) => entry.event)).toEqual(["onGlobalEvent_ge_score"]);
    const logic = materializeLogicGraph(savedGraph(), "event-graph", "event", { globalEvents: [SCORE] });
    expect(logic.nodes[0]!.pins.map((pin) => pin.id)).toEqual(["execOut", "f-points", "f-who"]);
  });

  it("report a node whose Global Event no longer exists", () => {
    const codes = (globalEvents?: readonly GlobalEventCatalogEntry[]) =>
      validateSerializedGraph(savedGraph(), { assetGuid: "hero", graphId: "g", globalEvents })
        .filter((diagnostic) => diagnostic.code.startsWith("globalEvent."))
        .map((diagnostic) => [diagnostic.code, diagnostic.nodeId, diagnostic.message]);
    expect(codes([SCORE])).toEqual([]);
    expect(codes([DOOR])).toEqual([[
      "globalEvent.missing_asset", "ping",
      "The Global Event 'Old Name' no longer exists. Delete the node or replace it with another Global Event's",
    ]]);
    // Without a catalog nothing is known, so nothing is reported.
    expect(codes(undefined)).toEqual([]);
  });

  it("report a wire a retyped field no longer fits as a type mismatch, and a removed field's wire as a missing pin", () => {
    const graph: SerializedGraph = {
      nodes: [
        { id: "ping", type: "globalEvent.event", position: { x: 0, y: 0 }, data: { globalEventGuid: SCORE.guid, pins: SCORE.fields.map((field) => ({ ...field, direction: "in" })) } },
        { id: "sum", type: "math.add", position: { x: 300, y: 0 }, data: {} },
        { id: "who", type: "actor.getName", position: { x: 300, y: 200 }, data: {} },
      ],
      edges: [
        { id: "points", source: "ping", sourceHandle: "f-points", target: "sum", targetHandle: "a" },
        { id: "who", source: "ping", sourceHandle: "f-who", target: "who", targetHandle: "target" },
      ],
    };
    const codes = (fields: GlobalEventCatalogEntry["fields"]) =>
      validateSerializedGraph(graph, { assetGuid: "hero", graphId: "g", globalEvents: [{ ...SCORE, fields }] })
        .filter((diagnostic) => diagnostic.severity !== "warning")
        .map((diagnostic) => [diagnostic.code, diagnostic.nodeId, diagnostic.pinId]);
    expect(codes(SCORE.fields)).toEqual([]);
    expect(codes([{ id: "f-points", name: "Points", typeId: "string" }, SCORE.fields[1]!])).toEqual([["type.mismatch", "sum", "a"]]);
    expect(codes([SCORE.fields[0]!])).toEqual([]);
    // The removed field's wire carries nothing: Get Actor Name reads Self instead, so it is a warning.
    const removed = validateSerializedGraph(graph, { assetGuid: "hero", graphId: "g", globalEvents: [{ ...SCORE, fields: [SCORE.fields[0]!] }] })
      .filter((diagnostic) => diagnostic.code === "ref.missing_pin");
    expect(removed.map(({ severity, nodeId, relatedNodeId }) => ({ severity, nodeId, relatedNodeId })))
      .toEqual([{ severity: "warning", nodeId: "who", relatedNodeId: "ping" }]);
  });

  it("read the catalog from an open tab first, else the saved header, sorted by name", () => {
    const assets = [
      { path: "assets/score.globalevent.hasset", header: { guid: "ge-score", type: "GlobalEvent", name: "score", payload: { name: "Score", fields: [] } } },
      { path: "assets/door.globalevent.hasset", header: { guid: "ge-door", type: "GlobalEvent", name: "Door", payload: {} } },
      { path: "assets/hero.class.hasset", header: { guid: "hero", type: "Class", name: "Hero", payload: {} } },
    ];
    const open = [{ ref: { path: "assets/score.globalevent.hasset" }, content: { name: "Score Changed", fields: [{ id: "f-points", name: "Points", typeId: "int" }] } }];
    expect(collectGlobalEventCatalog(assets, open)).toEqual([
      { guid: "ge-door", name: "Door", fields: [] },
      { guid: "ge-score", name: "Score Changed", fields: [{ id: "f-points", name: "Points", typeId: "int" }] },
    ]);
  });
});
