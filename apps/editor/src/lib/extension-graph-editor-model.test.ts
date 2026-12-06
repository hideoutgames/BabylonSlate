import { describe, expect, it } from "vitest";
import { pruneExtensionGraphEdges, type ExtensionGraphDocument, type ExtensionGraphTypeContribution } from "@haptic/assets";
import type { SerializedPin } from "@haptic/graph-ui";
import {
  extensionGraphPaletteNodes, extensionGraphToSerialized, extensionPinsAreCompatible, serializedToExtensionGraph,
} from "./extension-graph-editor-model";

const graphType: ExtensionGraphTypeContribution = {
  id: "dialogue",
  displayName: "Dialogue",
  pinTypes: [{ id: "line", displayName: "Line", color: "#d97706" }, { id: "mood", displayName: "Mood", color: "#0ea5e9" }],
  nodes: [
    {
      id: "start", displayName: "Start", category: "Flow", keywords: [], weight: 9, entry: true, pure: false, latent: false,
      role: "event", execOutputs: [{ id: "then", name: "" }], inputs: [], outputs: [], fields: [],
    },
    {
      id: "say", displayName: "Say", category: "Dialogue", description: "Shows a line.", keywords: ["talk", "speak"],
      color: "#2563eb", iconKey: "Sparkles", weight: 7, entry: false, pure: false, latent: true, call: "say",
      execOutputs: [{ id: "then", name: "" }],
      inputs: [
        { id: "line", name: "Line", type: "line" },
        { id: "delay", name: "Delay", type: "float", default: 0.5 },
        { id: "portrait", name: "Portrait", type: "asset", assetTypes: ["Texture"] },
      ],
      outputs: [],
      fields: [{ id: "speaker", label: "Speaker", type: "text", default: "" }],
      titleField: "speaker",
    },
    {
      id: "choice", displayName: "Choice", category: "Dialogue", keywords: [], weight: 0, entry: false, pure: false, latent: false,
      call: "choice", execOutputs: [{ id: "timeout", name: "Timeout" }], dynamicExecOutputs: { field: "choices" },
      inputs: [], outputs: [],
      fields: [{
        id: "choices", label: "Choice", type: "list", default: [],
        of: { kind: "struct", labelField: "text", fields: [{ id: "text", label: "Text", type: "text", default: "" }] },
      }],
    },
    {
      id: "pickLine", displayName: "Pick Line", category: "Lines", keywords: [], weight: 0, entry: false, pure: true, latent: false,
      call: "pickLine", execOutputs: [], inputs: [], outputs: [{ id: "line", name: "Line", type: "line" }], fields: [],
    },
  ],
};

const pinsOf = (graph: ReturnType<typeof extensionGraphToSerialized>, nodeId: string) =>
  (graph.nodes.find((node) => node.id === nodeId)!.data.__pins as SerializedPin[]);

describe("extensionGraphToSerialized and serializedToExtensionGraph", () => {
  const document: ExtensionGraphDocument = {
    nodes: [
      { id: "n1", type: "start", position: { x: 0, y: 0 }, fields: {}, inputs: {} },
      { id: "n2", type: "say", position: { x: 300, y: 20 }, fields: { speaker: "Ada" }, inputs: { delay: 2, portrait: "guid-7" } },
      { id: "n3", type: "reroute", position: { x: 200, y: 40 }, fields: {}, inputs: {} },
      { id: "n4", type: "say", position: { x: 600, y: 20 }, fields: { speaker: "  " }, inputs: {} },
    ],
    edges: [
      { id: "e1", sourceNodeId: "n1", sourcePinId: "then", targetNodeId: "n3", targetPinId: "in" },
      { id: "e2", sourceNodeId: "n3", sourcePinId: "out", targetNodeId: "n2", targetPinId: "execIn" },
    ],
  };

  it("stamps each node's title, colour, kind flags, pins and unwired input values", () => {
    const graph = extensionGraphToSerialized(document, graphType);
    // A role heads the node like engine nodes of that role; a hex colour paints it; never both.
    const start = graph.nodes.find((node) => node.id === "n1")!.data;
    expect(start.__role).toBe("event");
    expect(start).not.toHaveProperty("__headerColor");
    const say = graph.nodes.find((node) => node.id === "n2")!;
    expect(say.type).toBe("say");
    expect(say.data).toMatchObject({
      __nodeType: "say", title: "Ada", __headerColor: "#2563eb", __latent: true, __pure: false,
      __fields: { speaker: "Ada" }, "default:delay": 2, "default:portrait": "guid-7",
    });
    // An empty title field falls back to the display name.
    expect(graph.nodes.find((node) => node.id === "n4")!.data.title).toBe("Say");
    expect(pinsOf(graph, "n2").map((pin) => [pin.id, pin.direction, pin.kind, pin.type])).toEqual([
      ["execIn", "in", "exec", { kind: "exec" }],
      ["line", "in", "data", { kind: "extension", id: "line", color: "#d97706" }],
      ["delay", "in", "data", { kind: "float" }],
      ["portrait", "in", "data", { kind: "assetRef", assetType: "Texture", assetTypes: ["Texture"] }],
      ["then", "out", "exec", { kind: "exec" }],
    ]);
    expect(pinsOf(graph, "n2").find((pin) => pin.id === "delay")!.defaultValue).toBe(0.5);
    expect(graph.nodes.find((node) => node.id === "n3")!.data).toMatchObject({ __reroute: true, title: "Reroute" });
    expect(pinsOf(graph, "n3").every((pin) => pin.anyKind === true)).toBe(true);
    expect(graph.edges[1]).toEqual({ id: "e2", source: "n3", target: "n2", sourceHandle: "out", targetHandle: "execIn" });
  });

  it("reads the canvas back into the same document", () => {
    const graph = extensionGraphToSerialized(document, graphType);
    // The canvas drops __nodeType from data when it reports a change.
    const reported = { ...graph, nodes: graph.nodes.map((node) => ({ ...node, data: { ...node.data, __nodeType: undefined } })) };
    expect(serializedToExtensionGraph(reported, graphType)).toEqual(document);
  });

  it("takes an inline pin edit and a moved node from the canvas, keeping the fields", () => {
    const graph = extensionGraphToSerialized(document, graphType);
    const edited = {
      ...graph,
      nodes: graph.nodes.map((node) => node.id === "n2"
        ? { ...node, position: { x: 10, y: 10 }, data: { ...node.data, "default:delay": 4 } } : node),
    };
    const next = serializedToExtensionGraph(edited, graphType).nodes.find((node) => node.id === "n2")!;
    expect(next).toEqual({ id: "n2", type: "say", position: { x: 10, y: 10 }, fields: { speaker: "Ada" }, inputs: { delay: 4, portrait: "guid-7" } });
  });

  it("keeps a node whose type is gone, with wire ends for its wires", () => {
    const missing: ExtensionGraphDocument = {
      nodes: [
        { id: "n1", type: "start", position: { x: 0, y: 0 }, fields: {}, inputs: {} },
        { id: "old", type: "shout", position: { x: 1, y: 2 }, fields: { volume: 11 }, inputs: { at: 3 } },
      ],
      edges: [{ id: "e1", sourceNodeId: "n1", sourcePinId: "then", targetNodeId: "old", targetPinId: "execIn" }],
    };
    const graph = extensionGraphToSerialized(missing, graphType);
    expect(graph.nodes[1]!.data.title).toBe("Unknown Node: shout");
    expect(pinsOf(graph, "old").map((pin) => `${pin.direction}:${pin.id}`)).toEqual(["in:execIn"]);
    expect(serializedToExtensionGraph(graph, graphType)).toEqual(missing);
  });
});

describe("dynamic exec outputs", () => {
  const withChoices = (choices: Array<{ id: string; text: string }>): ExtensionGraphDocument => ({
    nodes: [
      { id: "c", type: "choice", position: { x: 0, y: 0 }, fields: { choices }, inputs: {} },
      { id: "s", type: "say", position: { x: 300, y: 0 }, fields: { speaker: "" }, inputs: {} },
    ],
    edges: [
      { id: "to-b", sourceNodeId: "c", sourcePinId: "choices.b", targetNodeId: "s", targetPinId: "execIn" },
      { id: "to-timeout", sourceNodeId: "c", sourcePinId: "timeout", targetNodeId: "s", targetPinId: "execIn" },
    ],
  });
  const execOutputs = (document: ExtensionGraphDocument) =>
    pinsOf(extensionGraphToSerialized(document, graphType), "c").filter((pin) => pin.direction === "out").map((pin) => [pin.id, pin.name]);

  it("follow the list by item id: a reorder keeps each wire, a removal drops only its wire", () => {
    expect(execOutputs(withChoices([{ id: "a", text: "Yes" }, { id: "b", text: "" }]))).toEqual([
      ["timeout", "Timeout"], ["choices.a", "Yes"], ["choices.b", "Choice 2"],
    ]);
    const reordered = withChoices([{ id: "b", text: "No" }, { id: "a", text: "Yes" }]);
    expect(execOutputs(reordered)).toEqual([["timeout", "Timeout"], ["choices.b", "No"], ["choices.a", "Yes"]]);
    expect(pruneExtensionGraphEdges(reordered, graphType).edges.map((edge) => edge.id)).toEqual(["to-b", "to-timeout"]);
    const removed = withChoices([{ id: "a", text: "Yes" }]);
    expect(execOutputs(removed)).toEqual([["timeout", "Timeout"], ["choices.a", "Yes"]]);
    expect(pruneExtensionGraphEdges(removed, graphType).edges.map((edge) => edge.id)).toEqual(["to-timeout"]);
  });

  it("mark only the list item outputs as the user's own text, shown as written; declared outputs keep Title Case", () => {
    const pins = pinsOf(extensionGraphToSerialized(withChoices([{ id: "a", text: "Of course, show me where it is" }]), graphType), "c");
    expect(pins.filter((pin) => pin.direction === "out").map((pin) => [pin.id, pin.literalLabel ?? false]))
      .toEqual([["timeout", false], ["choices.a", true]]);
  });

  it("clip a name past 32 characters to 31 and an ellipsis, so a long choice cannot widen its node without limit", () => {
    const exactly32 = "Ask about the lantern by the old";
    const longer = "Ask about the lantern by the old well, then leave";
    expect(execOutputs(withChoices([{ id: "a", text: exactly32 }, { id: "b", text: longer }]))).toEqual([
      ["timeout", "Timeout"], ["choices.a", exactly32], ["choices.b", "Ask about the lantern by the ol…"],
    ]);
  });
});

describe("extensionGraphPaletteNodes", () => {
  it("lists nodes with their category, keywords, weight and colour, then Reroute", () => {
    const rows = extensionGraphPaletteNodes(graphType, { nodes: [], edges: [] });
    expect(rows.map((row) => row.id)).toEqual(["start", "say", "choice", "pickLine", "reroute"]);
    expect(rows[1]).toMatchObject({
      id: "say", title: "Say", category: "Dialogue", description: "Shows a line.", searchAliases: ["talk", "speak"],
      weight: 7, latent: true, pure: false, headerColor: "#2563eb",
      defaultData: { __fields: { speaker: "" }, __headerColor: "#2563eb" },
    });
    expect(rows[3]).toMatchObject({ pure: true, weight: 0 });
    expect(rows[3]!.headerColor).toBeUndefined();
    // A role reaches the row through its node data, which the Add Node chip and the added node read.
    expect(rows[0]!.defaultData).toMatchObject({ __role: "event" });
    expect(rows[0]!.headerColor).toBeUndefined();
    expect(rows[4]).toMatchObject({ title: "Reroute", defaultData: { __reroute: true } });
  });

  it("leaves out an entry node type the graph already holds", () => {
    const rows = extensionGraphPaletteNodes(graphType, {
      nodes: [{ id: "n1", type: "start", position: { x: 0, y: 0 }, fields: {}, inputs: {} }], edges: [],
    });
    expect(rows.map((row) => row.id)).toEqual(["say", "choice", "pickLine", "reroute"]);
  });
});

describe("extensionPinsAreCompatible", () => {
  const exec = { kind: "exec", type: { kind: "exec" } } as const;
  const data = (type: SerializedPin["type"]) => ({ kind: "data" as const, type });
  const line = data({ kind: "extension", id: "line", color: "#d97706" });
  const mood = data({ kind: "extension", id: "mood", color: "#0ea5e9" });
  const texture = data({ kind: "assetRef", assetType: "Texture", assetTypes: ["Texture"] });
  const anyAsset = data({ kind: "assetRef", assetType: "", assetTypes: [] });
  const textureOrMesh = data({ kind: "assetRef", assetType: "", assetTypes: ["Texture", "Mesh"] });
  const knot = data({ kind: "resolvingWildcard" });

  it.each([
    ["exec to exec", exec, exec, true],
    ["exec to data", exec, line, false],
    ["same extension pin type", line, line, true],
    ["different extension pin types", line, mood, false],
    ["extension to primitive", line, data({ kind: "string" }), false],
    ["equal primitives", data({ kind: "float" }), data({ kind: "float" }), true],
    ["different primitives", data({ kind: "int" }), data({ kind: "float" }), false],
    ["asset into an input of any asset type", texture, anyAsset, true],
    ["asset whose types are among the input's", texture, textureOrMesh, true],
    ["asset with a type the input does not take", textureOrMesh, texture, false],
    ["untyped asset into a typed input", anyAsset, texture, false],
    ["an untyped Reroute", line, knot, true],
  ])("%s", (_name, outgoing, incoming, expected) => {
    expect(extensionPinsAreCompatible(outgoing, incoming)).toBe(expected);
  });
});
