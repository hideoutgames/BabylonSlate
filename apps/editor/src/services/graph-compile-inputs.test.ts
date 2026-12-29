import { expect, it, vi } from "vitest";
import { EXECUTE_SCRIPT_NODE_TYPE, type SaveGameDefinition } from "@haptic/core";
import { graphCompileInputs, type GraphCompileAsset } from "./graph-compile-inputs";

const asset = (guid: string, type: string, payload: Record<string, unknown>, parentClass?: string): GraphCompileAsset =>
  ({ path: `assets/${guid}.hasset`, header: { guid, type, name: guid, payload, ...(parentClass ? { parentClass } : {}) } });
const event = (field: string) => ({ name: "Ping", fields: [{ id: "f", name: field, typeId: "int" }] });
const SAVE: SaveGameDefinition = { id: "save", schemaVersion: 1, fields: [{ id: "coins", name: "Coins", type: "int", defaultValue: 0 }] };

/** One asset of every kind generated code depends on. */
const ASSETS = [
  asset("Hero", "Class", { functions: [{ id: "jump", name: "Jump" }] }, "Actor"),
  asset("ping", "GlobalEvent", event("Points")),
  asset("loco", "AnimationGraph3D", { variables: [{ name: "Stance", typeId: "enum", typeClassId: "stance" }] }),
  asset("stance", "Enum", { kind: "enum", members: [{ id: "m", name: "Standing", value: 0 }] }),
  asset("talks", "ScriptInterface", { methods: [{ id: "say", name: "Say", pins: [] }] }),
  asset("jump", "InputAxis", { valueType: "2d" }),
  asset("items", "DataTree", { kind: "dataTree", defaultDefinitionGuid: null, entries: [] }),
  asset("save", "SaveGame", {}),
];
const inputsOf = (documents: Parameters<typeof graphCompileInputs>[0]["documents"] = [], scripts: unknown = []) => graphCompileInputs({
  assets: ASSETS, documents, scripts, codeClasses: [{ classId: "Door", parentClassId: "Actor", asyncFunctions: ["Open"] }],
  settings: { tags: { tags: [] } as never, saveGame: { definitionGuid: "save" } }, loadDocument: vi.fn(async () => SAVE),
});

it("gives Classes and Animation Graphs every catalog their nodes compile against, from the assets' headers and the Save Game's file", async () => {
  const { classes, animations } = await inputsOf();
  expect(classes).toMatchObject({
    globalEvents: [{ guid: "ping", fields: [{ name: "Points" }] }],
    animGraphs: [{ guid: "loco", enums: { Stance: "stance" } }],
    enums: { stance: { members: [{ name: "Standing" }] } },
    scriptInterfaces: [{ guid: "talks", methods: [{ id: "say", name: "Say" }] }],
    inputAssets: [{ guid: "jump", valueType: "2d" }],
    dataAssets: [{ guid: "items" }],
    saveGameDefinition: { fields: [{ id: "coins" }] },
    spawnClassGraphs: { Hero: { members: [{ id: "jump", name: "Jump" }] } },
    codeClasses: [{ classId: "Door" }],
    tagRegistry: { tags: [] },
  });
  // Sucrase loads only for a script that has a body to strip.
  expect(classes.transformScriptBody).toBeUndefined();
  const { spawnClassGraphs, scriptInterfaces, animGraphs, ...shared } = classes;
  void [spawnClassGraphs, scriptInterfaces, animGraphs];
  expect(animations).toEqual(shared);
});

it("reads an open document before its asset's header, and loads what strips types for an Execute Script body", async () => {
  const body = { nodes: [{ id: "x", type: EXECUTE_SCRIPT_NODE_TYPE, position: { x: 0, y: 0 }, data: { body: "const a: number = 1;" } }], edges: [] };
  const { classes } = await inputsOf([{ ref: { kind: "global-event", path: "assets/ping.hasset" }, content: event("Score") }], [body]);
  expect(classes.globalEvents).toMatchObject([{ guid: "ping", fields: [{ name: "Score" }] }]);
  expect(classes.transformScriptBody).toBeDefined();
});
