import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import type { TypeSchemas } from "@haptic/scripting";
import { compileGraphDocument } from "./script-compiler";
import { hydrateSerializedGraphForEditor, validateSerializedGraph } from "./graph-validation";

const node = (id: string, type: string, data: Record<string, unknown> = {}): SerializedGraph["nodes"][number] => ({ id, type, position: { x: 0, y: 0 }, data });
const structs: TypeSchemas["structs"] = {
  stats: { name: "Stats", fields: [{ id: "health", name: "HitPoints", typeId: "float", defaultValue: 0 }] },
};

function createGraph(type = "editorData.addEntry"): SerializedGraph {
  return {
    nodes: [node("entry", "flow.event.editorStartup"), node("write", type, {
      definitionGuid: "stats", "default:name": "Warrior", "default:tree": "warriors", "default:entryPath": "warrior",
      "default:values": { health: 10, "old-icon": "icon" },
      dataSchema: [
        { id: "health", name: "Health", typeId: "float" },
        { id: "old-icon", name: "RemovedIcon", typeId: "asset", typeClassId: "Texture" },
      ],
    })],
    edges: [{ id: "exec", source: "entry", sourceHandle: "execOut", target: "write", targetHandle: "execIn" }],
  };
}

describe("Compiled data literal schema changes", () => {
  it.each(["editorData.addEntry", "editorData.updateEntry"])("%s retains authored values after a stable field rename", async (type) => {
    const graph = createGraph(type);
    const compiled = compileGraphDocument(graph, { path: "assets/Build.class.hasset", parentClassId: "EditorUtilityObject", instrumentInfiniteLoops: false, enums: {}, structs, dataDefinitions: structs });
    expect(compiled).not.toBeNull();
    const js = compiled!.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const execute = new Function(`${js}\nreturn onEditorStartup;`)() as (ctx: Record<string, unknown>) => Promise<void>;
    const values: unknown[] = [];
    const write = (definition: string, value: unknown) => {
      values.push([definition, value]);
      return { success: true, value: "warrior", error: "" };
    };
    await execute({ editorData: {
      addEntry: async (_tree: string, _parentPath: string, _name: string, definition: string, value: unknown) => write(definition, value),
      updateEntry: async (_tree: string, _entryPath: string, definition: string, value: unknown) => write(definition, value),
    } });
    // The game is handed current fields by name; the deleted field's retained value has no name and stays only in the graph.
    expect(values).toEqual([["stats", { HitPoints: 10 }]]);
    expect(graph.nodes[1]?.data["default:values"]).toEqual({ health: 10, "old-icon": "icon" });
    expect(graph.nodes[1]?.data.dataSchema).toEqual([
      { id: "health", name: "Health", typeId: "float" },
      { id: "old-icon", name: "RemovedIcon", typeId: "asset", typeClassId: "Texture" },
    ]);
    const displayed = hydrateSerializedGraphForEditor(graph, undefined, { structs, dataDefinitions: structs });
    expect(displayed.nodes[1]?.data["default:values"]).toEqual({ health: 10, "old-icon": "icon" });
    expect(displayed.nodes[1]?.data.dataSchema).toEqual([
      { id: "health", name: "HitPoints", typeId: "float" },
      { id: "old-icon", name: "RemovedIcon", typeId: "asset", typeClassId: "Texture" },
    ]);
  });

  it("keeps incompatible changes as errors instead of replacing a literal with the new default", () => {
    const graph = createGraph();
    const changed: TypeSchemas["structs"] = { stats: { name: "Stats", fields: [
      { id: "health", name: "HitPoints", typeId: "string", defaultValue: "Default" },
    ] } };
    const hydrated = hydrateSerializedGraphForEditor(graph, undefined, { structs: changed, dataDefinitions: changed });
    expect(hydrated.nodes[1]?.data["default:values"]).toEqual({ health: 10, "old-icon": "icon" });
    expect(graph.nodes[1]?.data["default:values"]).toEqual({ health: 10, "old-icon": "icon" });
    expect(hydrated.nodes[1]?.data.dataSchema).toEqual([
      { id: "health", name: "HitPoints", typeId: "float" },
      { id: "old-icon", name: "RemovedIcon", typeId: "asset", typeClassId: "Texture" },
    ]);
    expect(validateSerializedGraph(graph, { assetGuid: "build", graphId: "graph", structs: changed, dataDefinitions: changed }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: "write", pinId: "values", severity: "error", code: "data.type-mismatch" })]));
  });
  it.each([null, "invalid", []])("reports a malformed literal without breaking graph hydration: %j", (literal) => {
    const graph = createGraph();
    graph.nodes[1]!.data["default:values"] = literal;
    expect(() => hydrateSerializedGraphForEditor(graph, undefined, { structs, dataDefinitions: structs })).not.toThrow();
    expect(validateSerializedGraph(graph, { assetGuid: "build", graphId: "graph", structs, dataDefinitions: structs }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: "write", pinId: "values", severity: "error", code: "data.invalid-values" })]));
  });

});
