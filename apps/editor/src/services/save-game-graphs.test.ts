import { describe, expect, it } from "vitest";
import type { SaveGameDefinition, SerializedGraph } from "@haptic/core";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { hydrateSerializedGraphForEditor, scriptPaletteNodes, validateSerializedGraph } from "./graph-validation";
import { compileGraphDocument } from "./script-compiler";

const registry = createDefaultNodeRegistry();
const COINS: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [{ id: "coins", name: "Coins", type: "int", defaultValue: 0 }] };

/** A graph saved with the Get, Set, Get Migration and Set Migration nodes Add Node offered for `definition`'s fields. */
function savedGraph(definition: SaveGameDefinition): SerializedGraph {
  const rows = scriptPaletteNodes(registry, { parentClass: "Actor", saveGameDefinition: definition })
    .filter((row) => row.nodeType?.startsWith("saveGame.") && row.id.includes(":"));
  return {
    nodes: rows.map((row, index) => ({ id: `n${index}`, type: row.nodeType!, position: { x: 0, y: index * 100 },
      data: { ...row.defaultData, __nodeType: row.nodeType, __pins: row.pins } })),
    edges: [],
  };
}

const shown = (graph: SerializedGraph) => graph.nodes.map((node) => {
  const value = (node.data.__pins as Array<{ id: string; name: string; type: { kind: string } }>).find((pin) => pin.id === "value")!;
  return [node.data.title, value.name, value.type.kind];
});

describe("Save Game field nodes", () => {
  it("follow a renamed and retyped field by its id, and keep their last name once it is deleted", () => {
    const saved = savedGraph(COINS);
    expect(shown(saved)).toEqual([
      ["Get Save Coins", "Coins", "int"], ["Set Save Coins", "Coins", "int"],
      ["Get Migration Coins", "Coins", "int"], ["Set Migration Coins", "Coins", "int"],
    ]);
    const renamed: SaveGameDefinition = { ...COINS, fields: [{ id: "coins", name: "Gold", type: "float", defaultValue: 0 }] };
    const hydrated = hydrateSerializedGraphForEditor(saved, registry, { saveGameDefinition: renamed });
    expect(shown(hydrated)).toEqual([
      ["Get Save Gold", "Gold", "float"], ["Set Save Gold", "Gold", "float"],
      ["Get Migration Gold", "Gold", "float"], ["Set Migration Gold", "Gold", "float"],
    ]);
    expect(hydrated.nodes.map((node) => [node.data.fieldId, node.data.fieldName, node.data.typeId])).toEqual(
      Array.from({ length: 4 }, () => ["coins", "Gold", "float"]),
    );
    // A field made into a Map of Strings to Integers: the pin becomes that Map.
    const map: SaveGameDefinition = { ...COINS, fields: [{ id: "coins", name: "Purse", type: "int", container: "map", keyType: "string", defaultValue: [] }] };
    const purse = hydrateSerializedGraphForEditor(saved, registry, { saveGameDefinition: map }).nodes[0]!;
    expect([purse.data.title, (purse.data.__pins as Array<{ type: unknown }>)[0]!.type]).toEqual(
      ["Get Save Purse", { kind: "map", key: { kind: "string" }, value: { kind: "int" } }],
    );

    const deleted = hydrateSerializedGraphForEditor(saved, registry, { saveGameDefinition: { ...COINS, fields: [] } });
    expect(shown(deleted)).toEqual(shown(saved));
  });

  it("report a Get or Set Save node whose field was deleted, by its last name, and leave migration nodes alone", () => {
    const saved = savedGraph(COINS);
    const check = (saveGameDefinition?: SaveGameDefinition) => validateSerializedGraph(saved, { assetGuid: "hero", graphId: "graph", saveGameDefinition })
      .filter((entry) => entry.code === "saveGame.missing_field")
      .map((entry) => [entry.severity, entry.nodeId, entry.message]);
    const message = "The Save Game field 'Coins' no longer exists. Delete the node or replace it with another field's";
    expect(check({ ...COINS, fields: [] })).toEqual([["error", "n0", message], ["error", "n1", message]]);
    expect(check(COINS)).toEqual([]);
    // Without the project's definition (none set, or not read yet) nothing is reported.
    expect(check(undefined)).toEqual([]);
  });

  it("compile with the field's current type, from a graph saved before it changed", () => {
    // Begin Play copies Get Save Coins into Set Save Coins.
    const rows = savedGraph(COINS);
    const saved: SerializedGraph = {
      nodes: [{ id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} }, ...rows.nodes.slice(0, 2)],
      edges: [
        { id: "run", source: "begin", sourceHandle: "execOut", target: "n1", targetHandle: "execIn" },
        { id: "copy", source: "n0", sourceHandle: "value", target: "n1", targetHandle: "value" },
      ],
    };
    const map: SaveGameDefinition = { ...COINS, fields: [{ id: "coins", name: "Purse", type: "int", container: "map", keyType: "string", defaultValue: [] }] };
    const source = (saveGameDefinition?: SaveGameDefinition) =>
      compileGraphDocument(saved, { path: "assets/Hero.class.hasset", saveGameDefinition })!.source;
    // The call the runtime converts by: a Map field reads and writes a Map.
    expect(source(map)).toContain('ctx.getSaveField("coins", "int", "map")');
    expect(source(map)).toContain('ctx.setSaveField("coins", ')
    expect(source(map)).not.toContain('"single"');
    expect(source(undefined)).toContain('ctx.getSaveField("coins", "int", "single")');
  });
});
