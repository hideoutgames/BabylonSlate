import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { mergeEngineTypeSchemas, type TypeSchemas } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { hydrateSerializedGraphForEditor, materializeLogicGraph, scriptPaletteNodes, validateSerializedGraph } from "./graph-validation";
import type { DataGraphAssetEntry } from "../lib/data-graph";

const structures: TypeSchemas["structs"] = {
  weapon: { name: "Weapon", fields: [{ id: "damage", name: "Damage", typeId: "float", defaultValue: 10 }] },
  armor: { name: "Armor", fields: [{ id: "defense", name: "Defense", typeId: "float", defaultValue: 20 }] },
};
const dataAssets: DataGraphAssetEntry[] = [
  { guid: "sword", name: "Sword", type: "DataTree", entries: [{ id: "sword", path: "Weapons/Sword", parentPath: "Weapons", effectiveDefinitionGuid: "weapon" }] },
  { guid: "helmet", name: "Helmet", type: "DataTree", entries: [{ id: "helmet", path: "Armor/Helmet", parentPath: "Armor", effectiveDefinitionGuid: "armor" }] },
  { guid: "weapons", name: "Weapons", type: "DataTree", entries: [{ id: "sword", path: "Weapons/Sword", parentPath: "Weapons", effectiveDefinitionGuid: "weapon" }] },
];
const node = (id: string, type: string, data: Record<string, unknown> = {}): SerializedGraph["nodes"][number] => ({ id, type, position: { x: 0, y: 0 }, data });
const options = { assetGuid: "class", graphId: "graph", structs: structures, dataDefinitions: structures, dataAssets };

describe("Data graph integration", () => {
  it("offers typed read nodes and keeps editor writes on editor utility hosts", () => {
    const registry = createDefaultNodeRegistry();
    const catalog = { dataDefinitions: [{ guid: "weapon", ...structures.weapon! }] };
    const game = scriptPaletteNodes(registry, { ...catalog, parentClass: "Actor" });
    const read = game.find((entry) => entry.id === "data.readEntry:weapon");
    expect(read?.title).toBe("Read Weapon Data");
    expect(read?.pins?.find((pin) => pin.id === "value")?.type).toEqual({ kind: "structRef", guid: "weapon" });
    expect(game.find((entry) => entry.id === "struct.break:weapon")?.title).toBe("Break Weapon Data");
    expect(game.some((entry) => entry.id.startsWith("editorData."))).toBe(false);
    const editor = scriptPaletteNodes(registry, { ...catalog, parentClass: "EditorUtilityObject" });
    expect(editor.find((entry) => entry.id === "editorData.updateEntry:weapon")?.pins?.find((pin) => pin.id === "values")?.type)
      .toEqual({ kind: "structRef", guid: "weapon" });
  });

  it("offers pure typed Definition nodes in transition rules without editor actions", () => {
    const rules = scriptPaletteNodes(createDefaultNodeRegistry(), {
      parentClass: "Object", animationGraphHost: "rule",
      dataDefinitions: [{ guid: "weapon", ...structures.weapon! }],
      enums: [{ guid: "quality", name: "Quality", members: [{ name: "Common", value: 0 }] }],
    });
    expect(rules.map((entry) => entry.id)).toEqual(expect.arrayContaining([
      "data.readEntry:weapon", "data.getDescendants", "struct.make:weapon", "struct.break:weapon", "enum.equals:quality",
    ]));
    expect(rules.every((entry) => entry.pure === true)).toBe(true);
    expect(rules.some((entry) => entry.id.startsWith("editorData."))).toBe(false);
    expect(rules.some((entry) => entry.id === "enum.switch:quality")).toBe(false);
  });

  it("infers an unwired literal's Data Definition and refreshes stale pins without losing compatible wires", () => {
    const graph: SerializedGraph = {
      nodes: [
        node("read", "data.readEntry", { "default:tree": "sword", "default:entryPath": "Weapons/Sword", __pins: [{ id: "value", direction: "out", kind: "data", type: { kind: "structRef", guid: "armor" } }] }),
        node("weapon", "struct.break", { structGuid: "weapon" }),
        node("armor", "struct.break", { structGuid: "armor" }),
        node("branch", "flow.branch"),
      ],
      edges: [
        { id: "compatible", source: "read", sourceHandle: "value", target: "weapon", targetHandle: "in" },
        { id: "incompatible", source: "read", sourceHandle: "value", target: "armor", targetHandle: "in" },
        { id: "found", source: "read", sourceHandle: "found", target: "branch", targetHandle: "condition" },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, undefined, options);
    expect(hydrated.nodes[0]?.data).toMatchObject({ definitionGuid: "weapon", title: "Read Weapon Data" });
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["compatible", "found"]);
    const materialized = materializeLogicGraph(graph, "graph", "event", options);
    expect(materialized.nodes[0]?.pins.find((pin) => pin.id === "value")?.type).toEqual({ kind: "structRef", guid: "weapon" });
  });

  it("reports missing schemas and incompatible or deleted literal assets inside function graphs", () => {
    const graph: SerializedGraph = {
      nodes: [node("untyped", "data.readEntry"), node("unknown", "data.readEntry", { definitionGuid: "removed" })],
      edges: [],
      functionGraphs: {
        lookup: { nodes: [
          node("mismatch", "data.readEntry", { definitionGuid: "weapon", "default:tree": "helmet", "default:entryPath": "Armor/Helmet" }),
          node("missing", "data.getDescendants", { "default:tree": "deleted" }),
        ], edges: [] },
      },
    };
    const diagnostics = validateSerializedGraph(graph, options).filter((entry) => entry.code.startsWith("data."));
    expect(diagnostics.map((entry) => [entry.nodeId, entry.code])).toEqual([
      ["untyped", "data.missing_definition"], ["unknown", "data.unknown_definition"],
      ["mismatch", "data.definition_mismatch"], ["missing", "data.missing_asset"],
    ]);
    expect(diagnostics.find((entry) => entry.nodeId === "mismatch")).toMatchObject({ graphId: "lookup", pinId: "entryPath" });
  });

  it("reports a literal Data Tree that cannot be read as a tree", () => {
    const graph: SerializedGraph = {
      nodes: [node("read", "data.readEntry", { definitionGuid: "weapon", "default:tree": "sword", "default:entryPath": "Weapons/Sword" })],
      edges: [],
    };
    const codes = (invalid: boolean) => validateSerializedGraph(graph, { ...options, dataAssets: [{ ...dataAssets[0]!, ...(invalid ? { invalid } : {}) }] })
      .map((entry) => entry.code).filter((code) => code.startsWith("data."));
    expect(codes(true)).toEqual(["data.invalid_tree"]);
    expect(codes(false)).toEqual([]);
  });

  it("ignores stale literal defaults when a reference pin is connected", () => {
    const graph: SerializedGraph = {
      nodes: [
        node("source", "variables.get", { name: "Weapon", typeId: "asset", typeClassId: "DataTree" }),
        node("read", "data.readEntry", { definitionGuid: "weapon", "default:tree": "deleted" }),
      ],
      edges: [{ id: "input", source: "source", sourceHandle: "value", target: "read", targetHandle: "tree" }],
    };
    expect(validateSerializedGraph(graph, options).filter((entry) => entry.code.startsWith("data."))).toEqual([]);
    graph.nodes[1]!.data.definitionGuid = "";
    expect(hydrateSerializedGraphForEditor(graph, undefined, options).nodes[1]?.data.definitionGuid).toBe("");
  });

  it("warns on unresolved literal entry paths without retargeting them after a rename", () => {
    const graph: SerializedGraph = {
      nodes: [node("read", "data.readEntry", { definitionGuid: "weapon", "default:tree": "sword", "default:entryPath": "Sword" })],
      edges: [],
    };
    const catalog = [{ ...dataAssets[0]!, entries: [{ id: "stable-entry", path: "Longsword", parentPath: "", effectiveDefinitionGuid: "weapon" }] }];
    const currentOptions = { ...options, dataAssets: catalog };
    expect(hydrateSerializedGraphForEditor(graph, undefined, currentOptions).nodes[0]?.data["default:entryPath"]).toBe("Sword");
    expect(validateSerializedGraph(graph, currentOptions).filter((entry) => entry.code === "data.missing_entry"))
      .toEqual([expect.objectContaining({ nodeId: "read", pinId: "entryPath", severity: "warning" })]);
    graph.nodes[0]!.data["default:entryPath"] = "Longsword";
    expect(validateSerializedGraph(graph, currentOptions).some((entry) => entry.code === "data.missing_entry")).toBe(false);
    graph.nodes[0]!.data["default:entryPath"] = "longsword";
    expect(validateSerializedGraph(graph, currentOptions).some((entry) => entry.code === "data.missing_entry")).toBe(true);
    graph.nodes.push(node("sheet", "variables.get", { name: "Sheet", typeId: "asset", typeClassId: "DataTree" }));
    graph.edges.push({ id: "sheet", source: "sheet", sourceHandle: "value", target: "read", targetHandle: "tree" });
    expect(validateSerializedGraph(graph, currentOptions).some((entry) => entry.code === "data.missing_entry")).toBe(false);
  });

  it("keeps an authored read type when an entry's inherited Definition changes and requires dynamic paths to choose a type", () => {
    const graph: SerializedGraph = { nodes: [node("read", "data.readEntry", {
      "default:tree": "sword", "default:entryPath": "Weapons/Sword", definitionGuid: "weapon",
    })], edges: [] };
    const changed = [{ ...dataAssets[0]!, entries: dataAssets[0]!.entries.map((entry) => ({ ...entry, effectiveDefinitionGuid: "armor" })) }];
    const hydrated = hydrateSerializedGraphForEditor(graph, undefined, { ...options, dataAssets: changed });
    expect(hydrated.nodes[0]?.data.definitionGuid).toBe("weapon");
    expect(validateSerializedGraph(graph, { ...options, dataAssets: changed })).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "data.definition_mismatch", pinId: "entryPath" }),
    ]));
    graph.nodes[0]!.data.definitionGuid = "";
    graph.nodes.push(node("path", "variables.get", { name: "Path", typeId: "string" }));
    graph.edges.push({ id: "path", source: "path", sourceHandle: "value", target: "read", targetHandle: "entryPath" });
    expect(validateSerializedGraph(graph, options)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "data.missing_definition", nodeId: "read" }),
    ]));
  });

  it("captures nested typed defaults for dependency traversal and preserves authored snapshots", () => {
    const structs: TypeSchemas["structs"] = {
      visual: { name: "Visual", fields: [{ id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model" }] },
      weapon: { name: "Weapon", fields: [{ id: "visual", name: "Visual", typeId: "struct", typeClassId: "visual" }] },
    };
    const graph = { nodes: [node("create", "editorData.addEntry", { definitionGuid: "weapon", "default:values": { visual: { mesh: "mesh" } } })], edges: [] };
    const hydrated = hydrateSerializedGraphForEditor(graph, undefined, { structs, dataDefinitions: structs });
    expect(hydrated.nodes[0]?.data.dataSchema).toEqual([
      { id: "visual", name: "Visual", typeId: "struct", typeClassId: "visual", fields: [
        { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model" },
      ] },
    ]);
    const renamed = { ...structs, weapon: { name: "Weapon", fields: [{ id: "visual", name: "Appearance", typeId: "struct", typeClassId: "visual" }] } };
    const updated = hydrateSerializedGraphForEditor(hydrated, undefined, { structs: renamed, dataDefinitions: renamed });
    expect(updated.nodes[0]?.data["default:values"]).toEqual({ visual: { mesh: "mesh" } });
    expect(updated.nodes[0]?.data.dataSchema).toEqual([
      { id: "visual", name: "Appearance", typeId: "struct", typeClassId: "visual", fields: [
        { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model" },
      ] },
    ]);
    expect(hydrated.nodes[0]?.data["default:values"]).toEqual({ visual: { mesh: "mesh" } });
    const read = { nodes: [node("read", "data.readEntry", { definitionGuid: "weapon" })], edges: [] };
    expect(hydrateSerializedGraphForEditor(read, undefined, { structs, dataDefinitions: structs }).nodes[0]?.data.dataSchema).toEqual([
      { id: "visual", name: "Visual", typeId: "struct", typeClassId: "visual" },
    ]);
  });
  it("checks inherited typed additions against the parent and tree default and requires Override for dynamic parents", () => {
    const graph: SerializedGraph = { nodes: [node("add", "editorData.addEntry", {
      definitionGuid: "weapon", definitionMode: "inherit", "default:tree": "tree", "default:parentPath": "",
      "default:values": { damage: 15 },
    })], edges: [] };
    const catalog: DataGraphAssetEntry[] = [{ guid: "tree", name: "Items", type: "DataTree", defaultDefinitionGuid: "weapon", entries: [
      { id: "armor", path: "Armor", parentPath: "", effectiveDefinitionGuid: "armor" },
      { id: "group", path: "Group", parentPath: "", effectiveDefinitionGuid: null },
      { id: "plate", path: "Armor/Plate", parentPath: "Armor", effectiveDefinitionGuid: null },
    ] }];
    const current = { ...options, classId: "EditorUtilityObject", dataAssets: catalog };
    const dataErrors = () => validateSerializedGraph(graph, current).filter((entry) => entry.code.startsWith("data."));
    expect(dataErrors()).toEqual([]);
    // A None parent is passed: its children take the tree default, or the nearest ancestor's Definition.
    graph.nodes[0]!.data["default:parentPath"] = "Group";
    expect(dataErrors()).toEqual([]);
    graph.nodes[0]!.data["default:parentPath"] = "Armor/Plate";
    expect(dataErrors()).toEqual([expect.objectContaining({ code: "data.definition_mismatch", pinId: "parentPath" })]);
    graph.nodes[0]!.data["default:parentPath"] = "Armor";
    expect(dataErrors()).toEqual([expect.objectContaining({ code: "data.definition_mismatch", pinId: "parentPath" })]);
    graph.nodes[0]!.data["default:parentPath"] = "";
    graph.nodes.push(node("path", "variables.get", { name: "Path", typeId: "string" }));
    graph.edges.push({ id: "path", source: "path", sourceHandle: "value", target: "add", targetHandle: "parentPath" });
    expect(dataErrors()).toEqual([expect.objectContaining({ code: "data.dynamic_inherited_values", message: expect.stringContaining("Use Override") })]);
    graph.nodes[0]!.data.definitionMode = "override";
    expect(dataErrors()).toEqual([]);
    graph.nodes[0]!.data.definitionMode = "inherit";
    graph.nodes[0]!.data.definitionGuid = "";
    expect(dataErrors()).toEqual([]);
  });
  it("types Unknown reads only from the picked Data Definition pin and retakes a saved schema snapshot", () => {
    const palette = scriptPaletteNodes(createDefaultNodeRegistry(), { dataDefinitions: [{ guid: "weapon", ...structures.weapon! }], parentClass: "Actor" });
    expect(palette.map((entry) => entry.id).filter((id) => /^data\.(readUnknownEntry|readEntryAsync)/.test(id)).sort())
      .toEqual(["data.readEntryAsync", "data.readUnknownEntry"]);
    const graph: SerializedGraph = {
      nodes: [
        node("sheet", "variables.get", { name: "Sheet", typeId: "asset", typeClassId: "DataTree" }),
        node("read", "data.readUnknownEntry", { "default:definition": "weapon" }),
        node("weapon", "struct.break", { structGuid: "weapon" }),
        node("saved", "data.readEntryAsync", { "default:definition": "armor", dataSchema: [{ id: "damage", name: "Damage", typeId: "float" }] }),
        node("literal", "data.readUnknownEntry", { "default:tree": "sword", "default:entryPath": "Weapons/Sword" }),
      ],
      edges: [
        { id: "sheet", source: "sheet", sourceHandle: "value", target: "read", targetHandle: "tree" },
        { id: "value", source: "read", sourceHandle: "value", target: "weapon", targetHandle: "in" },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, undefined, options);
    const data = (id: string) => hydrated.nodes.find((entry) => entry.id === id)!.data;
    expect(data("read")).toMatchObject({ "default:definition": "weapon", title: "Read Unknown Data Entry" });
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["sheet", "value"]);
    expect(data("saved")).toMatchObject({ "default:definition": "armor", dataSchema: [expect.objectContaining({ id: "defense" })] });
    expect(data("literal")).not.toHaveProperty("default:definition");
    expect(data("literal")).not.toHaveProperty("definitionGuid");
    const valueType = (id: string) => materializeLogicGraph(graph, "graph", "event", options).nodes
      .find((entry) => entry.id === id)!.pins.find((pin) => pin.id === "value")?.type;
    expect([valueType("read"), valueType("saved"), valueType("literal")]).toEqual([
      { kind: "structRef", guid: "weapon" }, { kind: "structRef", guid: "armor" }, { kind: "structRef", guid: "" },
    ]);

    const dataDiagnostics = () => validateSerializedGraph(graph, options).filter((entry) => entry.code.startsWith("data."))
      .map((entry) => [entry.nodeId, entry.code, entry.pinId]);
    expect(dataDiagnostics()).toEqual([["literal", "data.missing_definition", "definition"]]);
    graph.nodes[4]!.data["default:definition"] = "armor";
    expect(dataDiagnostics()).toEqual([["literal", "data.definition_mismatch", "entryPath"]]);
    graph.nodes[4]!.data["default:definition"] = "weapon";
    graph.nodes.push(node("schema", "variables.get", { name: "Schema", typeId: "asset", typeClassId: "DataDefinition" }));
    graph.edges.push({ id: "schema", source: "schema", sourceHandle: "value", target: "read", targetHandle: "definition" });
    expect(dataDiagnostics()).toEqual([["read", "data.wired_definition", "definition"]]);
  });

  it("rejects a plain Structure as the root Data Definition", () => {
    const graph = { nodes: [node("read", "data.readEntry", { definitionGuid: "weapon" })], edges: [] };
    expect(validateSerializedGraph(graph, { ...options, dataDefinitions: {} })).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "read", code: "data.unknown_definition", severity: "error" }),
    ]));
  });

});

describe("Enum values whose member is gone", () => {
  it("keeps a Make Enum value, an input default and a variable default naming a deleted member, and warns by the Enum's name", () => {
    const enums: TypeSchemas["enums"] = { team: { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }] } };
    const at = { x: 0, y: 0 };
    const graph: SerializedGraph = {
      nodes: [
        { id: "make", type: "enum.make", position: at, data: { enumGuid: "team", "default:value": "m-gone" } },
        { id: "equal", type: "enum.equals", position: at, data: { enumGuid: "team", "default:a": "m-red", "default:b": "m-gone" } },
        { id: "fine", type: "enum.equals", position: at, data: { enumGuid: "team", "default:a": "m-red", "default:b": "m-red" } },
      ],
      edges: [],
      members: [{ id: "side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-gone" }],
    };
    const diagnostics = validateSerializedGraph(graph, { assetGuid: "hero", graphId: "main", classId: "Hero", enums })
      .filter((entry) => entry.code === "enum.missing_member");
    expect(diagnostics.map((entry) => [entry.severity, entry.nodeId, entry.message])).toEqual([
      ["warning", "make", "Make Team Value: Team no longer has the member this value was for, so the game uses its first member, Red. Choose another member."],
      ["warning", "equal", "Equal Team B: Team no longer has the member this value was for, so the game uses its first member, Red. Choose another member."],
      ["warning", undefined, "Side: Team no longer has the member this value was for, so the game uses its first member, Red. Choose another member."],
    ]);
    // The editor keeps the stored ids; only the compiled form reads names.
    expect(hydrateSerializedGraphForEditor(graph, undefined, { enums }).nodes[0]?.data["default:value"]).toBe("m-gone");
    expect(materializeLogicGraph(graph, "main", "event", { enums }).nodes[1]?.properties["default:b"]).toBe("Red");
  });
});

describe("Data Tree Entry values whose entry is gone", () => {
  it("warn on a pin literal and a variable default with their place and the tree's name, follow the id, and let Read take a Definition with its pins wired", () => {
    const at = { x: 0, y: 0 };
    const REF = "engine:DataTreeEntry";
    const gone = { Tree: "sword", Entry: "Weapons/Old", EntryId: "gone" };
    const typed = mergeEngineTypeSchemas({ structs: structures, dataDefinitions: structures });
    const fields = typed.structs[REF]!.fields;
    const graph: SerializedGraph = {
      nodes: [
        { id: "break", type: "struct.break", position: at, data: { structGuid: REF, fields, "default:in": gone } },
        { id: "renamed", type: "struct.break", position: at, data: { structGuid: REF, fields, "default:in": { ...gone, EntryId: "sword" } } },
        { id: "read", type: "data.readEntry", position: at, data: { definitionGuid: "weapon" } },
      ],
      edges: [
        { id: "tree", source: "renamed", sourceHandle: "Tree", target: "read", targetHandle: "tree" },
        { id: "path", source: "renamed", sourceHandle: "Entry", target: "read", targetHandle: "entryPath" },
      ],
      members: [
        { id: "a", kind: "variable", name: "Favourite", typeId: "struct", typeClassId: REF, defaultValue: gone },
        { id: "b", kind: "variable", name: "Fine", typeId: "struct", typeClassId: REF, defaultValue: { ...gone, EntryId: "sword" } },
      ],
    };
    const diagnostics = validateSerializedGraph(graph, { ...options, ...typed });
    expect(diagnostics.filter((entry) => entry.code.startsWith("data.")).map((entry) => [entry.severity, entry.code, entry.nodeId, entry.pinId, entry.message])).toEqual([
      ["warning", "data.missing_entry", "break", "in", "Break Data Tree Entry In: 'Sword' has no entry at 'Weapons/Old'. Choose an existing entry."],
      ["warning", "data.missing_entry", undefined, undefined, "Favourite: 'Sword' has no entry at 'Weapons/Old'. Choose an existing entry."],
    ]);
    // Wired from the value's Break, the Read still gives the Data Definition chosen on the node.
    expect(materializeLogicGraph(graph, "graph", "event", { ...options, ...typed }).nodes.find((entry) => entry.id === "read")?.pins.find((pin) => pin.id === "value")?.type)
      .toEqual({ kind: "structRef", guid: "weapon" });
  });
});
