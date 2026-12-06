import { describe, expect, it } from "vitest";
import { normalizeExtensionContributions } from "./extension-fields";
import { normalizeExtensionGraphTypes } from "./extension-graph-types";

const start = { id: "start", displayName: "Start", entry: true };
const say = { id: "say", displayName: "Say", call: "say" };

/** A graph type with Start plus the given nodes. */
const graphType = (...nodes: unknown[]) => [{ id: "dialogue", displayName: "Dialogue", nodes: [start, ...nodes] }];

describe("normalizeExtensionGraphTypes", () => {
  it("fills each node's defaults and keeps what the manifest declares", () => {
    expect(normalizeExtensionGraphTypes([{
      id: "dialogue", displayName: "Dialogue",
      pinTypes: [{ id: "line", displayName: "Line", color: "#f80" }],
      nodes: [
        start,
        {
          id: "say", displayName: "Say", category: "Talk", description: "Shows a line.", keywords: ["talk", "line"],
          color: "#33aa77", iconKey: "MessageSquare", weight: 7, latent: true, call: "say",
          inputs: [{ id: "line", name: "Line", type: "line" }, { id: "speed", name: "Speed", type: "float", default: 1.5 }],
          outputs: [{ id: "speaker", name: "Speaker", type: "asset", assetTypes: ["extension.dialogue-guid.speaker"] }],
          fields: [{ id: "text", label: "Text", type: "multiline", required: true }],
          titleField: "text", body: "say",
        },
        { id: "branch", displayName: "Branch", call: "branch", execOutputs: [{ id: "yes", name: "Yes" }, { id: "no", name: "No" }] },
        { id: "end", displayName: "End", call: "end", execOutputs: [] },
        { id: "pick", displayName: "Pick Line", call: "pickLine", pure: true, outputs: [{ id: "line", name: "Line", type: "line" }] },
      ],
    }])).toEqual([{
      id: "dialogue", displayName: "Dialogue",
      pinTypes: [{ id: "line", displayName: "Line", color: "#f80" }],
      nodes: [
        { id: "start", displayName: "Start", category: "Dialogue", keywords: [], weight: 0, entry: true, pure: false, latent: false,
          execOutputs: [{ id: "then", name: "" }], inputs: [], outputs: [], fields: [] },
        {
          id: "say", displayName: "Say", category: "Talk", description: "Shows a line.", keywords: ["talk", "line"],
          color: "#33aa77", iconKey: "MessageSquare", weight: 7, entry: false, pure: false, latent: true, call: "say",
          execOutputs: [{ id: "then", name: "" }],
          inputs: [{ id: "line", name: "Line", type: "line" }, { id: "speed", name: "Speed", type: "float", default: 1.5 }],
          outputs: [{ id: "speaker", name: "Speaker", type: "asset", assetTypes: ["extension.dialogue-guid.speaker"] }],
          fields: [{ id: "text", label: "Text", type: "multiline", required: true, default: "" }],
          titleField: "text", body: "say",
        },
        { id: "branch", displayName: "Branch", category: "Dialogue", keywords: [], weight: 0, entry: false, pure: false, latent: false, call: "branch",
          execOutputs: [{ id: "yes", name: "Yes" }, { id: "no", name: "No" }], inputs: [], outputs: [], fields: [] },
        { id: "end", displayName: "End", category: "Dialogue", keywords: [], weight: 0, entry: false, pure: false, latent: false, call: "end",
          execOutputs: [], inputs: [], outputs: [], fields: [] },
        { id: "pick", displayName: "Pick Line", category: "Dialogue", keywords: [], weight: 0, entry: false, pure: true, latent: false, call: "pickLine",
          execOutputs: [], inputs: [], outputs: [{ id: "line", name: "Line", type: "line" }], fields: [] },
      ],
    }]);
    expect(normalizeExtensionGraphTypes(undefined)).toBeUndefined();
  });

  it("reads a node colour as a hex colour or a node role, and reads its normalised form back unchanged", () => {
    const types = normalizeExtensionGraphTypes(graphType(
      { ...say, id: "hex", color: "#3a7" },
      { ...say, id: "role", color: "call-parent" },
      { ...say, id: "plain" },
    ));
    expect(types?.[0]?.nodes.map(({ id, color, role }) => ({ id, color, role }))).toEqual([
      { id: "start", color: undefined, role: undefined },
      { id: "hex", color: "#3a7", role: undefined },
      { id: "role", color: undefined, role: "call-parent" },
      { id: "plain", color: undefined, role: undefined },
    ]);
    expect(types?.[0]?.nodes[2]).not.toHaveProperty("color");
    // Saved manifests hold the normalised form.
    expect(normalizeExtensionGraphTypes(JSON.parse(JSON.stringify(types)))).toEqual(types);
    expect(() => normalizeExtensionGraphTypes(graphType({ ...say, color: "green" }))).toThrow(
      "Graph type dialogue node say color must be a hex colour such as #3a7 or #33aa77, or a node role: event, function, pure, flow, variable, latent, debug or call-parent.",
    );
    expect(() => normalizeExtensionGraphTypes(graphType({ ...say, role: "loud" }))).toThrow(/or a node role/);
  });

  it.each([
    ["a graph type id that is not an id", [{ id: "1st", displayName: "X", nodes: [start] }], /Graph type id 1st must start with a letter/],
    ["two graph types with one id", [...graphType(), ...graphType()], /graph type ids must be unique/],
    ["a graph type without an entry node", [{ id: "dialogue", displayName: "Dialogue", nodes: [say] }], /needs an entry node/],
    ["the reserved node id reroute", graphType({ ...say, id: "reroute" }), /node id reroute is reserved/],
    ["two nodes with one id", graphType(say, say), /node ids must be unique/],
    ["a node id that is not an id", graphType({ ...say, id: "say line" }), /node id say line must start with a letter/],
    ["a non-entry node without a call", graphType({ id: "say", displayName: "Say" }), /node say needs a call/],
    ["a call that is not an identifier", graphType({ ...say, call: "say-line" }), /call say-line must be a JavaScript identifier/],
    ["an entry without a call that has data pins", graphType({ id: "begin", displayName: "Begin", entry: true, outputs: [{ id: "x", name: "X", type: "int" }] }), /needs a call to read or fill them/],
    ["a pure node without outputs", graphType({ ...say, pure: true }), /is pure, so it needs an output/],
    ["a pure, latent node", graphType({ ...say, pure: true, latent: true }), /cannot be an entry or latent/],
    ["a pure entry", graphType({ ...say, pure: true, entry: true }), /cannot be an entry or latent/],
    ["a pure node with exec outputs", graphType({ ...say, pure: true, outputs: [{ id: "x", name: "X", type: "int" }], execOutputs: [] }), /is pure, so it has no exec outputs/],
    ["dynamic exec outputs from a field that is not a list", graphType({ ...say, fields: [{ id: "choices", label: "Choices", type: "text" }], dynamicExecOutputs: { field: "choices" } }), /choices is not one/],
    ["dynamic exec outputs from a missing field", graphType({ ...say, dynamicExecOutputs: { field: "choices" } }), /choices is not one/],
    ["an unknown pin type", graphType({ ...say, inputs: [{ id: "x", name: "X", type: "line" }] }), /unknown type: line/],
    ["asset types on a pin that is not an asset pin", graphType({ ...say, inputs: [{ id: "x", name: "X", type: "string", assetTypes: ["Texture"] }] }), /only asset pins take/],
    ["an output default", graphType({ ...say, outputs: [{ id: "x", name: "X", type: "int", default: 1 }] }), /output x cannot have a default/],
    ["an input default of the wrong type", graphType({ ...say, inputs: [{ id: "x", name: "X", type: "int", default: "1" }] }), /does not match its type/],
    ["a default on a vector input", graphType({ ...say, inputs: [{ id: "x", name: "X", type: "vec3", default: 1 }] }), /does not match its type/],
    ["a pin id that is not an identifier", graphType({ ...say, inputs: [{ id: "my-pin", name: "X", type: "int" }] }), /must be a JavaScript identifier/],
    ["the reserved exec input as a data pin", graphType({ ...say, inputs: [{ id: "execIn", name: "X", type: "int" }] }), /other than execIn/],
    ["the reserved exec input as an exec output", graphType({ ...say, execOutputs: [{ id: "execIn", name: "" }] }), /execIn is reserved/],
    ["two pins with one id", graphType({ ...say, inputs: [{ id: "then", name: "X", type: "int" }] }), /duplicate pin ids/],
    ["a title field the node does not have", graphType({ ...say, titleField: "text" }), /titleField text is not one of its fields/],
    ["a fractional weight", graphType({ ...say, weight: 2.5 }), /weight must be a whole number from 0 to 9/],
    ["a weight above 9", graphType({ ...say, weight: 10 }), /weight must be a whole number from 0 to 9/],
    ["a node colour that is not hex", graphType({ ...say, color: "green" }), /must be a hex colour/],
    ["a pin type colour that is not hex", [{ id: "dialogue", displayName: "Dialogue", pinTypes: [{ id: "line", displayName: "Line", color: "#12" }], nodes: [start] }], /must be a hex colour/],
    ["a pin type named like a built-in one", [{ id: "dialogue", displayName: "Dialogue", pinTypes: [{ id: "asset", displayName: "Asset", color: "#123" }], nodes: [start] }], /uses a built-in pin type name/],
    ["a node field that does not normalise", graphType({ ...say, fields: [{ id: "x", label: "X", type: "slider" }] }), /unknown type/],
  ])("rejects %s", (_name, value, message) => {
    expect(() => normalizeExtensionGraphTypes(value)).toThrow(message);
  });
});

describe("asset types that declare a graph", () => {
  const field = { id: "s", title: "S", fields: [{ id: "speaker", label: "Speaker", type: "text" }] };

  it("are gameplay types and need no sections", () => {
    const contributions = normalizeExtensionContributions({ graphTypes: graphType(), assetTypes: [{ id: "dialogue", title: "Dialogue", graph: "dialogue" }] });
    expect(contributions.assetTypes).toEqual([{ id: "dialogue", title: "Dialogue", editorOnly: false, sections: [], graph: "dialogue" }]);
    expect(contributions.graphTypes?.map((type) => type.id)).toEqual(["dialogue"]);
    // Saved manifests hold the normalized form, which reads back unchanged.
    expect(normalizeExtensionContributions(JSON.parse(JSON.stringify(contributions)))).toEqual(contributions);
  });

  it.each([
    ["an explicit Editor Only", { id: "dialogue", title: "Dialogue", graph: "dialogue", editorOnly: true }, /declares a graph, which reaches games, so it cannot be Editor Only/],
    ["a field with the graph payload's id", { id: "dialogue", title: "Dialogue", graph: "dialogue", sections: [{ ...field, fields: [{ id: "graph", label: "Graph", type: "text" }] }] }, /no field may use the id graph/],
    ["a graph type the extension does not declare", { id: "dialogue", title: "Dialogue", graph: "quest" }, /names an unknown graph type: quest/],
  ])("reject %s", (_name, assetType, message) => {
    expect(() => normalizeExtensionContributions({ graphTypes: graphType(), assetTypes: [assetType] })).toThrow(message);
  });

  it("reserve the asset type id graph, with or without a graph", () => {
    expect(() => normalizeExtensionContributions({ assetTypes: [{ id: "graph", title: "Graph", sections: [field] }] })).toThrow("Asset type id graph is reserved.");
    // Without a graph, a field may use the id graph.
    expect(normalizeExtensionContributions({ assetTypes: [{ id: "notes", title: "Notes", sections: [{ ...field, fields: [{ id: "graph", label: "Graph", type: "text" }] }] }] }).assetTypes?.[0]?.editorOnly).toBe(true);
  });
});
