import { describe, expect, it } from "vitest";
import { compileGraph, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

const registry = createDefaultNodeRegistry();
function node(id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, properties, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties) };
}
function edge(sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) {
  return { id: `${sourceNodeId}:${sourcePinId}:${targetNodeId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}
function compile(nodes: GraphNode[], edges: LogicGraph["edges"]) {
  const graph: LogicGraph = { id: "save", kind: "event", nodes, edges };
  const compiled = compileGraph(graph, { registry, assetGuid: "save-graph" });
  const source = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${source}\nreturn run;`)() as (ctx: Record<string, unknown>) => Promise<void>;
}

describe("Save Game graph execution", () => {
  it("types a Structure Save field's value pin as its Structure", () => {
    const properties = { fieldId: "spawn", fieldName: "Spawn", typeId: "struct", typeClassId: "engine:IntRange" };
    expect(node("get", "saveGame.getField", properties).pins.find((entry) => entry.id === "value")?.type)
      .toEqual({ kind: "structRef", guid: "engine:IntRange" });
    expect(node("set", "saveGame.setField", { ...properties, container: "array" }).pins.find((entry) => entry.id === "value")?.type)
      .toEqual({ kind: "array", element: { kind: "structRef", guid: "engine:IntRange" } });
  });

  it.each([
    [{ typeId: "enum", typeClassId: "difficulty-enum" }, { kind: "enumRef", guid: "difficulty-enum" }],
    [{ typeId: "tag" }, { kind: "tag" }],
    [{ typeId: "vector2" }, { kind: "vec2" }],
    [{ typeId: "vector4" }, { kind: "vec4" }],
    [{ typeId: "color" }, { kind: "color" }],
    [{ typeId: "transform" }, { kind: "transform" }],
    [{ typeId: "rotator" }, { kind: "rotator" }],
    [{ typeId: "float", container: "map", keyTypeId: "enum", keyTypeClassId: "difficulty-enum" },
      { kind: "map", key: { kind: "enumRef", guid: "difficulty-enum" }, value: { kind: "float" } }],
    [{ typeId: "actor", container: "map", keyTypeId: "string" }, { kind: "map", key: { kind: "string" }, value: { kind: "objectRef", classId: "Actor" } }],
  ])("types a %o Save field's value pin as its pin type", (properties, type) => {
    expect(node("get", "saveGame.getField", { fieldId: "field", fieldName: "Field", ...properties }).pins.find((entry) => entry.id === "value")?.type)
      .toEqual(type);
  });

  it("Is Loading has False above True and no data pins, in the Save Games group", () => {
    const loading = registry.get("saveGame.isLoading")!;
    expect([loading.title, loading.category, loading.pins({}).map((pin) => `${pin.direction} ${pin.type.kind} ${pin.name}`)])
      .toEqual(["Is Loading", registry.get("saveGame.loadGame")!.category, ["in exec Exec", "out exec False", "out exec True"]]);
  });

  it.each(["newGame", "saveGame", "loadGame", "listSaves", "deleteSave"])("%s waits and takes exactly the matching completion branch", async (method) => {
    const run = compile([
      node("entry", "flow.entry"), node("save", `saveGame.${method}`),
      node("success", "debug.executeScript", { body: "ctx.events.push('completed');" }),
      node("failure", "debug.executeScript", { inputs: [{ name: "code", type: { kind: "string" } }], body: "ctx.events.push(code);" }),
    ], [edge("entry", "execOut", "save", "execIn"), edge("save", "completed", "success", "execIn"),
      edge("save", "failed", "failure", "execIn"), edge("save", "errorCode", "failure", "in_code")]);
    for (const result of [{ ok: true, value: [] }, { ok: false, error: { code: "corrupt", message: "Invalid checksum" } }]) {
      const events: string[] = [];
      let complete!: (value: unknown) => void;
      const operation = run({ events, [method]: () => new Promise((resolve) => { complete = resolve; }) });
      expect(events).toEqual([]);
      complete(result);
      await operation;
      expect(events).toEqual([result.ok ? "completed" : "corrupt"]);
    }
  });

  it("gives a failed Load Game an empty Save, Actors Restored false and no Saved Scene", async () => {
    const run = compile([node("entry", "flow.entry"), node("load", "saveGame.loadGame"),
      node("read", "debug.executeScript", { inputs: [{ name: "save", type: { kind: "structRef", guid: "engine:SaveGameInfo" } },
        { name: "restored", type: { kind: "bool" } }, { name: "scene", type: { kind: "assetRef", assetType: "Scene" } }],
      body: "ctx.read.push({ save, restored, scene });" })],
    [edge("entry", "execOut", "load", "execIn"), edge("load", "completed", "read", "execIn"), edge("load", "failed", "read", "execIn"),
      edge("load", "value", "read", "in_save"), edge("load", "actorsRestored", "read", "in_restored"), edge("load", "savedScene", "read", "in_scene")]);
    const read: unknown[] = [];
    await run({ read, loadGame: async () => ({ ok: true, value: { slot: "a", actorsRestored: true, savedScene: "level-2" } }) });
    await run({ read, loadGame: async () => ({ ok: false, error: { code: "missing", message: "No save" } }) });
    expect(read).toEqual([{ save: { slot: "a" }, restored: true, scene: "level-2" }, { save: {}, restored: false, scene: "" }]);
  });

  it("passes explicit slots/profiles and leaves default selection to the service", async () => {
    const run = compile([node("entry", "flow.entry"), node("first", "saveGame.saveGame", { "default:slot": "checkpoint", "default:profile": "player-2" }),
      node("default", "saveGame.loadGame")], [edge("entry", "execOut", "first", "execIn"), edge("first", "completed", "default", "execIn")]);
    const saved: unknown[] = [];
    await run({ saveGame: async (options: unknown) => { saved.push(options); return { ok: true, value: {} }; },
      loadGame: async (options: unknown) => { saved.push(options); return { ok: true, value: {} }; } });
    expect(saved).toEqual([{ slot: "checkpoint", profile: "player-2" }, { slot: undefined, profile: undefined }]);
  });

  it("generated field access uses immutable field identity even when an old node still displays its previous name", async () => {
    const fields = new Map<string, unknown>([["coins-id", 17]]);
    const run = compile([node("entry", "flow.entry"), node("get", "saveGame.getField", { fieldId: "coins-id", fieldName: "Old Coins", typeId: "int" }),
      node("set", "saveGame.setField", { fieldId: "score-id", fieldName: "Score", typeId: "int" })],
    [edge("entry", "execOut", "set", "execIn"), edge("get", "value", "set", "value")]);
    await run({ getSaveField: (id: string) => fields.get(id), setSaveField: (id: string, value: unknown) => fields.set(id, value) });
    expect(fields.get("score-id")).toBe(17);
  });
});
