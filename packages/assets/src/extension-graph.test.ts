import { describe, expect, it } from "vitest";
import type { ExtensionField } from "./extension-fields";
import {
  emptyExtensionGraphDocument, extensionGraphAssetReferences, extensionGraphNodePins, normalizeExtensionGraphDocument,
  pruneExtensionGraphEdges, validateExtensionGraph,
  type ExtensionGraphDocument, type ExtensionGraphNode,
} from "./extension-graph";
import type { ExtensionGraphNodeContribution, ExtensionGraphTypeContribution } from "./extension-graph-types";

const choices: ExtensionField = {
  id: "choices", label: "Choice", type: "list", default: [],
  of: { kind: "struct", fields: [{ id: "text", label: "Text", type: "text", default: "" }], labelField: "text" },
};

function nodeType(partial: Partial<ExtensionGraphNodeContribution> & Pick<ExtensionGraphNodeContribution, "id" | "displayName">): ExtensionGraphNodeContribution {
  return {
    category: "Dialogue", keywords: [], weight: 0, entry: false, pure: false, latent: false,
    execOutputs: [{ id: "then", name: "" }], inputs: [], outputs: [], fields: [], ...partial,
  };
}

const dialogue: ExtensionGraphTypeContribution = {
  id: "dialogue", displayName: "Dialogue",
  pinTypes: [{ id: "line", displayName: "Line", color: "#f80" }],
  nodes: [
    nodeType({ id: "start", displayName: "Start", entry: true }),
    nodeType({ id: "say", displayName: "Say", call: "say",
      inputs: [{ id: "line", name: "Line", type: "line" }, { id: "speaker", name: "Speaker", type: "asset", assetTypes: ["Speaker"] }],
      fields: [{ id: "text", label: "Text", type: "multiline", default: "", required: true },
        { id: "portrait", label: "Portrait", type: "asset", assetTypes: ["Texture"], default: null }] }),
    nodeType({ id: "choice", displayName: "Choice", call: "choice", execOutputs: [{ id: "timeout", name: "Timeout" }],
      dynamicExecOutputs: { field: "choices" }, fields: [choices], outputs: [{ id: "picked", name: "Picked", type: "int" }] }),
    nodeType({ id: "pickLine", displayName: "Pick Line", call: "pickLine", pure: true, execOutputs: [],
      inputs: [{ id: "mood", name: "Mood", type: "string", default: "calm" }], outputs: [{ id: "line", name: "Line", type: "line" }] }),
    nodeType({ id: "count", displayName: "Count", call: "count", pure: true, execOutputs: [],
      inputs: [{ id: "value", name: "Value", type: "int" }], outputs: [{ id: "value", name: "Value", type: "int" }] }),
    nodeType({ id: "end", displayName: "End", call: "end", execOutputs: [] }),
  ],
};

function node(id: string, type: string, fields: ExtensionGraphNode["fields"] = {}, inputs: ExtensionGraphNode["inputs"] = {}): ExtensionGraphNode {
  return { id, type, position: { x: 0, y: 0 }, fields, inputs };
}

function wire(source: string, sourcePin: string, target: string, targetPin: string) {
  return { id: `${source}.${sourcePin}->${target}.${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin };
}

const say = (id: string, text = "Hello") => node(id, "say", { text, portrait: null });
const type = (id: string) => dialogue.nodes.find((entry) => entry.id === id)!;
const codes = (document: ExtensionGraphDocument) => validateExtensionGraph(document, dialogue).map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.nodeId]);

describe("extensionGraphNodePins", () => {
  it("gives exec nodes an exec input, then data inputs, static then dynamic exec outputs, then data outputs", () => {
    const pins = extensionGraphNodePins(type("choice"), { choices: [{ id: "item-1", text: "Yes" }, { id: "item-7", text: " " }, { text: "no id" }] });
    expect(pins).toEqual([
      { id: "execIn", name: "", direction: "in", kind: "exec" },
      { id: "timeout", name: "Timeout", direction: "out", kind: "exec" },
      { id: "choices.item-1", name: "Yes", direction: "out", kind: "exec" },
      // A blank label reads as the field label and the item's position.
      { id: "choices.item-7", name: "Choice 2", direction: "out", kind: "exec" },
      { id: "picked", name: "Picked", direction: "out", kind: "data", type: "int" },
    ]);
  });

  it("gives entries no exec input and pure nodes no exec pins", () => {
    expect(extensionGraphNodePins(type("start"), {}).map((pin) => [pin.id, pin.direction])).toEqual([["then", "out"]]);
    expect(extensionGraphNodePins(type("pickLine"), {})).toEqual([
      { id: "mood", name: "Mood", direction: "in", kind: "data", type: "string", default: "calm" },
      { id: "line", name: "Line", direction: "out", kind: "data", type: "line" },
    ]);
    expect(extensionGraphNodePins(type("say"), {}).find((pin) => pin.id === "speaker")).toEqual(
      { id: "speaker", name: "Speaker", direction: "in", kind: "data", type: "asset", assetTypes: ["Speaker"] });
  });
});

describe("extension graph documents", () => {
  it("start with the first entry node type at the origin", () => {
    expect(emptyExtensionGraphDocument(dialogue)).toEqual({
      nodes: [{ id: "node-1", type: "start", position: { x: 0, y: 0 }, fields: {}, inputs: {} }], edges: [],
    });
  });

  it("normalise stored nodes: fields resolved, unknown inputs dropped, unknown node types kept as they were", () => {
    expect(normalizeExtensionGraphDocument({
      nodes: [
        { id: "a", type: "say", position: { x: 4, y: Number.NaN }, fields: { text: 3, stray: 1 }, inputs: { line: "x", ghost: 1 } },
        { id: "a", type: "end" },
        { type: "end" },
        { id: "b", type: "gone", fields: { kept: [1, 2] }, inputs: { any: "thing" } },
        { id: "c" },
        "junk",
      ],
      edges: [wire("a", "then", "n2", "execIn"), { sourceNodeId: "a" }],
    }, dialogue)).toEqual({
      nodes: [
        { id: "a", type: "say", position: { x: 4, y: 0 }, fields: { text: "", portrait: null }, inputs: { line: "x" } },
        { id: "node-2", type: "end", position: { x: 0, y: 0 }, fields: {}, inputs: {} },
        { id: "b", type: "gone", position: { x: 0, y: 0 }, fields: { kept: [1, 2] }, inputs: { any: "thing" } },
      ],
      edges: [wire("a", "then", "n2", "execIn")],
    });
    expect(normalizeExtensionGraphDocument(undefined, dialogue)).toEqual({ nodes: [], edges: [] });
  });

  it("prune wires whose node or pin is gone, keeping those of reroutes and of nodes of unknown types", () => {
    const document: ExtensionGraphDocument = {
      nodes: [node("s", "start"), node("c", "choice", { choices: [{ id: "item-1", text: "Yes" }] }), node("e", "end"), node("k", "reroute"), node("x", "gone")],
      edges: [
        wire("s", "then", "c", "execIn"),
        wire("c", "choices.item-1", "k", "in"),
        wire("k", "out", "e", "execIn"),
        wire("c", "choices.item-2", "e", "execIn"),
        wire("c", "timeout", "missing", "execIn"),
        wire("c", "timeout", "x", "whatever"),
        wire("e", "execIn", "c", "execIn"),
      ],
    };
    expect(pruneExtensionGraphEdges(document, dialogue).edges.map((edge) => edge.id)).toEqual([
      "s.then->c.execIn", "c.choices.item-1->k.in", "k.out->e.execIn", "c.timeout->x.whatever",
    ]);
    const clean = { nodes: document.nodes, edges: document.edges.slice(0, 3) };
    expect(pruneExtensionGraphEdges(clean, dialogue)).toBe(clean);
  });

  it("list every asset an asset field, a list item or an unwired asset input names, once", () => {
    const withLists: ExtensionGraphTypeContribution = { ...dialogue, nodes: [...dialogue.nodes, nodeType({ id: "cast", displayName: "Cast", call: "cast", fields: [
      { id: "actors", label: "Actor", type: "list", default: [], of: { kind: "value", field: { id: "actor", label: "Actor", type: "asset", assetTypes: [], default: null } } },
      { id: "props", label: "Prop", type: "list", default: [], of: { kind: "struct", fields: [{ id: "prop", label: "Prop", type: "asset", assetTypes: [], default: null }] } },
    ] })] };
    expect(extensionGraphAssetReferences({
      nodes: [
        node("a", "say", { text: "x", portrait: "tex-1" }, { speaker: "hero" }),
        node("b", "say", { text: "x", portrait: "tex-1" }, { speaker: "wired-speaker" }),
        node("c", "cast", { actors: ["hero", null, "villain"], props: [{ id: "item-1", prop: "sword" }, { id: "item-2", prop: null }] }),
        node("d", "gone", { portrait: "ignored" }),
      ],
      edges: [wire("p", "line", "b", "speaker")],
    }, withLists)).toEqual(["tex-1", "hero", "villain", "sword"]);
  });
});

describe("validateExtensionGraph", () => {
  const valid: ExtensionGraphDocument = {
    nodes: [node("s", "start"), say("a"), node("p", "pickLine", {}, { mood: "happy" }), node("e", "end")],
    edges: [wire("s", "then", "a", "execIn"), wire("a", "then", "e", "execIn"), wire("p", "line", "a", "line")],
  };

  it("finds nothing wrong with a valid graph", () => {
    expect(validateExtensionGraph(valid, dialogue)).toEqual([]);
  });

  it.each<[string, ExtensionGraphDocument, (string | undefined)[][]]>([
    ["a node type the graph type does not declare", { ...valid, nodes: [...valid.nodes, node("g", "gone")] }, [["graph.unknown_node", "error", "g"]]],
    ["no entry node", { nodes: [say("a")], edges: [] }, [["graph.no_entry", "error", undefined], ["graph.unreachable", "warning", "a"]]],
    ["two nodes of one entry type", { ...valid, nodes: [...valid.nodes, node("s2", "start")] }, [["graph.duplicate_entry", "error", "s2"]]],
    ["a wire to a missing node", { ...valid, edges: [...valid.edges, wire("a", "then", "missing", "execIn")] }, [["graph.dangling_edge", "error", "a"]]],
    ["a wire from a missing pin", { ...valid, edges: [...valid.edges, wire("s", "else", "e", "execIn")] }, [["graph.dangling_edge", "error", "e"]]],
    ["a wire into an entry", { ...valid, edges: [...valid.edges, wire("a", "then", "s", "execIn")] }, [["graph.dangling_edge", "error", "a"]]],
    ["exec wired to data", { ...valid, edges: [...valid.edges, wire("s", "then", "p", "mood")] }, [["graph.type_mismatch", "error", "p"]]],
    ["a wire between pin types", { ...valid, nodes: [...valid.nodes, node("n", "count")], edges: [...valid.edges, wire("n", "value", "p", "mood")] }, [["graph.type_mismatch", "error", "p"]]],
    ["a mismatched wire through a reroute", {
      nodes: [...valid.nodes, node("n", "count"), node("k", "reroute")],
      edges: [...valid.edges, wire("n", "value", "k", "in"), wire("k", "out", "p", "mood")],
    }, [["graph.type_mismatch", "error", "p"]]],
    ["pure nodes reading each other", {
      nodes: [...valid.nodes, node("n1", "count"), node("n2", "count")],
      edges: [...valid.edges, wire("n1", "value", "n2", "value"), wire("n2", "value", "n1", "value")],
    }, [["graph.data_cycle", "error", "n1"], ["graph.data_cycle", "error", "n2"]]],
    ["an empty required text field", { ...valid, nodes: [node("s", "start"), say("a", "  "), node("p", "pickLine"), node("e", "end")] }, [["graph.required_field", "error", "a"]]],
    ["an exec node no entry reaches", { ...valid, nodes: [...valid.nodes, say("lost")] }, [["graph.unreachable", "warning", "lost"]]],
  ])("reports %s", (_name, document, expected) => {
    expect(codes(document)).toEqual(expected);
  });

  it("accepts a wire from an asset output whose types the input accepts", () => {
    const assets: ExtensionGraphTypeContribution = { ...dialogue, nodes: [...dialogue.nodes,
      nodeType({ id: "find", displayName: "Find", call: "find", pure: true, execOutputs: [], outputs: [{ id: "who", name: "Who", type: "asset", assetTypes: ["Speaker"] }] }),
      nodeType({ id: "any", displayName: "Any", call: "any", pure: true, execOutputs: [], outputs: [{ id: "who", name: "Who", type: "asset" }] })] };
    const document = (source: string): ExtensionGraphDocument => ({ nodes: [...valid.nodes, node("f", source)], edges: [...valid.edges, wire("f", "who", "a", "speaker")] });
    expect(validateExtensionGraph(document("find"), assets)).toEqual([]);
    // An output of any asset type may hold an asset the input refuses.
    expect(validateExtensionGraph(document("any"), assets).map((diagnostic) => diagnostic.message)).toEqual([
      "A wire joins the asset pin Who to the asset pin Speaker, which do not match. Delete the wire.",
    ]);
  });
});
