import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { classHeaderMeta, createDefaultScene, type GraphClassMember } from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { loadCodeTools } from "./code-tools";
import { codeComponentPropertyRows } from "./asset-component-property-rows";
import { codeAnnotationValueType } from "./code-types";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { savedCodeHeader } from "../testing/saved-code-header";
import { codeParentCatalog } from "./code-header";
import { createDefaultLogicGraphSerialized, defaultNodeRegistry } from "../services/graph-validation";
import { compileGraphDocuments } from "../services/script-compiler";

/**
 * A Code class's fields, parameters and return values are typed as a graph Class's variables and function pins of the
 * same types, so graphs, the Inspector and the runtime read both alike. The graph twin is built through the real Class
 * compile (`compileGraphDocuments`, `classHeaderMeta`) and compared field by field.
 */

/** The project's names the annotations below use: a Code class, an Enum and a Structure, from their asset headers. */
const ASSETS = [
  { path: "assets/Minion.code.hasset", header: { type: "Code", name: "Minion", guid: "minion-guid", payload: { codeClassName: "Minion" } } },
  { path: "assets/Mode.enum.hasset", header: { type: "Enum", name: "Mode", guid: "mode-guid" } },
  { path: "assets/Stats.structure.hasset", header: { type: "Structure", name: "Stats", guid: "stats-guid" } },
];

const CODE_STATS = `export default class CodeStats extends Actor {
  speed: number = 3;
  label: string = "a";
  alive: boolean = true;
  at = { x: 0, y: 1, z: 2 };
  aim = { x: 1, y: 2 };
  facing = { pitch: 0, yaw: 90, roll: 0 };
  scores: number[] = [1, 2];
  tags: readonly string[] = ["a"];
  flags: Array<boolean> = [true];
  lookup: Map<string, number> = new Map([["a", 1]]);
  inferred = new Map<string, number>();
  counts = [4, 5];
  target: Actor | null = null;
  buddy: Minion | null = null;
  spawned: Class<Minion> | null = null;
  skin: Texture | null = null;
  mode: Mode | null = null;
  stats: Stats | null = null;
  sum(values: number[]): number { return values.reduce((total, value) => total + value, 0); }
  table(names: Map<string, number>): Map<string, number> { return names; }
  pick(actor: Actor, level: Mode): Texture | null { return null; }
}
`;

/** The same members, as a graph Class stores them. */
const GRAPH_MEMBERS: GraphClassMember[] = [
  { id: "1", kind: "variable", name: "Speed", typeId: "float", defaultValue: 3 },
  { id: "2", kind: "variable", name: "Label", typeId: "string", defaultValue: "a" },
  { id: "3", kind: "variable", name: "Alive", typeId: "bool", defaultValue: true },
  { id: "4", kind: "variable", name: "At", typeId: "vec3", defaultValue: { x: 0, y: 1, z: 2 } },
  { id: "5", kind: "variable", name: "Aim", typeId: "vec2", defaultValue: { x: 1, y: 2 } },
  { id: "6", kind: "variable", name: "Facing", typeId: "rotator", defaultValue: { pitch: 0, yaw: 90, roll: 0 } },
  { id: "7", kind: "variable", name: "Scores", typeId: "float", container: "array", defaultValue: [1, 2] },
  { id: "8", kind: "variable", name: "Tags", typeId: "string", container: "array", defaultValue: ["a"] },
  { id: "9", kind: "variable", name: "Flags", typeId: "bool", container: "array", defaultValue: [true] },
  { id: "10", kind: "variable", name: "Lookup", typeId: "float", container: "map", keyTypeId: "string", defaultValue: [{ key: "a", value: 1 }] },
  { id: "11", kind: "variable", name: "Inferred", typeId: "float", container: "map", keyTypeId: "string", defaultValue: [] },
  { id: "12", kind: "variable", name: "Counts", typeId: "float", container: "array", defaultValue: [4, 5] },
  { id: "13", kind: "variable", name: "Target", typeId: "object", typeClassId: "Actor", defaultValue: null },
  { id: "14", kind: "variable", name: "Buddy", typeId: "object", typeClassId: "Minion", defaultValue: null },
  { id: "spawned", kind: "variable", name: "Spawned", typeId: "class", typeClassId: "Minion", defaultValue: null },
  { id: "15", kind: "variable", name: "Skin", typeId: "asset", typeClassId: "Texture", defaultValue: null },
  { id: "16", kind: "variable", name: "Mode", typeId: "enum", typeClassId: "mode-guid", defaultValue: null },
  { id: "17", kind: "variable", name: "Stats", typeId: "struct", typeClassId: "stats-guid", defaultValue: null },
  { id: "f1", kind: "function", name: "Sum", overridable: true, pins: [
    { name: "Values", typeId: "float", container: "array", direction: "in" },
    { name: "Return Value", typeId: "float", direction: "out" },
  ] },
  { id: "f2", kind: "function", name: "Table", overridable: true, pins: [
    { name: "Names", typeId: "float", container: "map", direction: "in" },
    { name: "Return Value", typeId: "float", container: "map", direction: "out" },
  ] },
  { id: "f3", kind: "function", name: "Pick", overridable: true, pins: [
    { name: "Actor", typeId: "object", typeClassId: "Actor", direction: "in" },
    { name: "Level", typeId: "enum", typeClassId: "mode-guid", direction: "in" },
    { name: "Return Value", typeId: "asset", typeClassId: "Texture", direction: "out" },
  ] },
] as GraphClassMember[];

function graphClass(members: GraphClassMember[], parentClass = "Actor") {
  return { ...createDefaultLogicGraphSerialized(defaultNodeRegistry(), { parentClass }), members };
}

async function compileCode(docs: ReadonlyArray<{ name: string; parent: string; source: string }>, assets = ASSETS) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  const result = compileCodeDocumentsWith(tools, docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source },
  })), { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set([...parents.keys(), "Minion"]), parentCatalog: codeParentCatalog(assets) });
  expect(result.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
  return result.bundles;
}

/** The header a saved Code asset gets (`savedCodeHeader`), against the project's asset headers. */
async function codeCompileHeaderMeta(source: string, assets = ASSETS) {
  return (await savedCodeHeader({ source }, "Actor", assets, "Saved")).meta;
}

/** Header members without their ids and their pins' ids, which differ by design (`code:<field>`, `code:<method>:<param>`). */
function withoutIds<T extends { id: string; pins?: ReadonlyArray<{ id?: string }> }>(entries: readonly T[]): Array<Omit<T, "id">> {
  return entries.map((entry) => {
    const rest: Partial<T> = { ...entry };
    delete rest.id;
    if (entry.pins) {
      (rest as { pins?: unknown }).pins = entry.pins.map((pin) => {
        const row = { ...pin };
        delete row.id;
        return row;
      });
    }
    return rest as Omit<T, "id">;
  });
}

describe("Code member types, as a graph Class's", () => {
  it("lists the same variables and function pins in the class header", async () => {
    const code = await codeCompileHeaderMeta(CODE_STATS, ASSETS);
    const graph = classHeaderMeta(graphClass(GRAPH_MEMBERS));
    expect(withoutIds(code.variables)).toEqual(withoutIds(graph.variables));
    expect(withoutIds(code.functions)).toEqual(withoutIds(graph.functions));
    // The values a Code Component's Inspector starts each field at: a Map's are its entries.
    const defaults = Object.fromEntries(code.variables.map((variable) => [variable.name, variable.defaultValue]));
    expect(defaults).toMatchObject({ Scores: [1, 2], Lookup: [{ key: "a", value: 1 }], Inferred: [], Counts: [4, 5] });
  });

  it("compiles to the same bundle variables, defaults included", async () => {
    const [code] = await compileCode([{ name: "CodeStats", parent: "Actor", source: CODE_STATS }]);
    const [graph] = compileGraphDocuments([{ path: "assets/GraphStats.class.hasset", content: graphClass(GRAPH_MEMBERS), parentClassId: "Actor" }]);
    // Their ids differ by design (`code:<field>` against the graph member's).
    const withoutId = (variables: typeof code.variables) => (variables ?? []).map((variable) => {
      const rest = { ...variable };
      delete rest.id;
      return rest;
    });
    expect(withoutId(code!.variables)).toEqual(withoutId(graph!.variables));
    expect(code!.variables?.[0]?.id).toBe("code:speed");
  });

  it.each([
    ["values: number[]", { typeId: "float", container: "array" }],
    ["values: Map<number, string>", { typeId: "wildcard" }],
    ["values: number[][]", { typeId: "wildcard" }],
    ["values: number | string", { typeId: "wildcard" }],
    ["values: Unknown", { typeId: "wildcard" }],
    ["values: Class", { typeId: "class" }],
    // Limited to one kind of class, as the engine functions' parameters are written.
    ["values: Class<Actor>", { typeId: "class", typeClassId: "Actor" }],
    ["values: Class<Slider2DComponent>[]", { typeId: "class", typeClassId: "2DSliderComponent", container: "array" }],
  ])("types the pin of %s as a graph function pin can be", async (param, pin) => {
    const code = await codeCompileHeaderMeta(`export default class Lib extends FunctionLibrary {\n  take(${param}) {}\n}\n`, ASSETS);
    expect(code.functions[0]!.pins).toEqual([{ id: "code:take:values", name: "Values", ...pin, direction: "in" }]);
  });

  it("keeps a field Wildcard when its literal names no one type: an empty Array, mixed elements", async () => {
    const code = await codeCompileHeaderMeta(`export default class Bag extends Actor {\n  empty = [];\n  mixed = [1, "a"];\n  blank = new Map();\n}\n`, ASSETS);
    expect(code.variables.map(({ name, typeId, container }) => ({ name, typeId, container }))).toEqual([
      { name: "Empty", typeId: "wildcard", container: undefined },
      { name: "Mixed", typeId: "wildcard", container: undefined },
      { name: "Blank", typeId: "wildcard", container: undefined },
    ]);
  });

  it("gives a Code Component's Array and Map fields no single-value row, as a graph Array variable has none", async () => {
    const header = await codeCompileHeaderMeta(`export default class Spinner extends ActorComponent {\n  speed = 2;\n  scores: number[] = [1, 2];\n  lookup = new Map([["a", 1]]);\n}\n`, ASSETS);
    const rows = codeComponentPropertyRows("actor", { id: "code", classId: "CodeComponent", properties: { codeGuid: "spinner" } }, () => {}, {
      assetLabel: () => "Spinner", assetPayload: () => header as unknown as Record<string, unknown>,
    } as unknown as Parameters<typeof codeComponentPropertyRows>[3]);
    expect(rows.map((row) => row.label)).toEqual(["Code", "Speed"]);
  });
});

describe("Code containers at runtime, beside a graph Class's", () => {
  /** A graph child of `parent` that appends 3 to Scores and sets Lookup's b to 2 with Array and Map nodes and, given `sumClass`, stores its Sum(Scores) in Total. */
  function child(parent: string, sumClass?: string) {
    // Seeded as an Actor's, so it starts from Event Begin Play.
    const seeded = createDefaultLogicGraphSerialized(defaultNodeRegistry(), { parentClass: "Actor" });
    const beginPlay = seeded.nodes.find((node) => node.type === "flow.event.beginPlay")!;
    const at = { x: 0, y: 0 };
    const scores = { variableName: "Scores", typeId: "float", container: "array", implicitSelf: true };
    const lookup = { variableName: "Lookup", typeId: "float", container: "map", keyTypeId: "string", implicitSelf: true };
    const pins = [
      { name: "Values", typeId: "float", container: "array", direction: "in" as const },
      { name: "Return Value", typeId: "float", direction: "out" as const },
    ];
    return {
      ...seeded,
      members: [{ id: "total", kind: "variable" as const, name: "Total", typeId: "float", defaultValue: 0 }],
      nodes: [
        ...seeded.nodes,
        { id: "getScores", type: "variables.get", position: at, data: scores },
        { id: "append", type: "array.append", position: at, data: { "default:item": 3 } },
        { id: "getLookup", type: "variables.get", position: at, data: lookup },
        { id: "mapSet", type: "map.set", position: at, data: { "default:key": "b", "default:value": 2 } },
        { id: "getScores2", type: "variables.get", position: at, data: scores },
        { id: "sum", type: "functions.call", position: at, data: { functionName: "Sum", classId: sumClass ?? parent, implicitSelf: true, pins } },
        { id: "setTotal", type: "variables.set", position: at, data: { variableName: "Total", typeId: "float", implicitSelf: true } },
      ],
      edges: [
        ...seeded.edges.filter((edge) => edge.source !== beginPlay.id),
        { id: "e1", source: beginPlay.id, sourceHandle: "execOut", target: "append", targetHandle: "execIn" },
        { id: "e2", source: "getScores", sourceHandle: "value", target: "append", targetHandle: "target" },
        { id: "e4", source: "append", sourceHandle: "execOut", target: "mapSet", targetHandle: "execIn" },
        { id: "e5", source: "getLookup", sourceHandle: "value", target: "mapSet", targetHandle: "target" },
        ...sumClass ? [{ id: "e6", source: "mapSet", sourceHandle: "execOut", target: "sum", targetHandle: "execIn" }] : [],
        { id: "e7", source: "getScores2", sourceHandle: "value", target: "sum", targetHandle: "Values" },
        { id: "e8", source: "sum", sourceHandle: "execOut", target: "setTotal", targetHandle: "execIn" },
        { id: "e9", source: "sum", sourceHandle: "Return Value", target: "setTotal", targetHandle: "value" },
      ],
    };
  }

  async function run(scripts: ScriptBundleEntry[], classId: string) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command), playSceneGuid: "scene", playScene: createDefaultScene() });
    await runtime.loadScripts(scripts);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      const actor = runtime.spawnScriptedActor({ classId })!;
      runtime.tick();
      const registered = runtime.getWorld().classRegistry.inheritedVariables(classId).filter((variable) => variable.name !== "Total");
      return {
        scores: actor.getVariable("$Scores"),
        lookup: actor.getVariable("$Lookup"),
        total: actor.getVariable("$Total"),
        registered: registered.map(({ name, type, container, keyTypeId, defaultValue }) => ({ name, type, container, keyTypeId, defaultValue })),
        logs: commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []),
        errors: commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []),
      };
    } finally {
      runtime.stop();
    }
  }

  it("a graph reads and writes a Code class's Array and Map as a graph Class's, and the Code class reads the result", async () => {
    const code = await compileCode([{ name: "CodeBag", parent: "Actor", source: `export default class CodeBag extends Actor {
  scores: number[] = [1, 2];
  lookup: Map<string, number> = new Map([["a", 1]]);
  sum(values: number[]): number {
    this.log(this.scores.length, this.lookup.get("a"), this.lookup.get("b"));
    return values.reduce((total, value) => total + value, 0);
  }
}
` }]);
    const viaCode = await run([...code, ...compileGraphDocuments([{ path: "assets/CodeChild.class.hasset", content: child("CodeBag", "CodeBag"), parentClassId: "CodeBag" }])], "CodeChild");
    const graphParent = graphClass([
      { id: "s", kind: "variable", name: "Scores", typeId: "float", container: "array", defaultValue: [1, 2] },
      { id: "l", kind: "variable", name: "Lookup", typeId: "float", container: "map", keyTypeId: "string", defaultValue: [{ key: "a", value: 1 }] },
    ] as GraphClassMember[]);
    const viaGraph = await run(compileGraphDocuments([
      { path: "assets/GraphBag.class.hasset", content: graphParent, parentClassId: "Actor" },
      { path: "assets/GraphChild.class.hasset", content: child("GraphBag"), parentClassId: "GraphBag" },
    ]), "GraphChild");
    expect(viaCode.errors).toEqual([]);
    expect(viaCode.scores).toEqual([1, 2, 3]);
    expect(viaCode.lookup).toEqual(new Map([["a", 1], ["b", 2]]));
    expect(viaCode.total).toBe(6);
    // The Code class read the graph's writes through its own fields.
    expect(viaCode.logs).toEqual(["3 1 2"]);
    // A graph Class's twin observes the same values, from the same registered variables.
    expect(viaGraph.errors).toEqual([]);
    expect([viaGraph.scores, viaGraph.lookup]).toEqual([viaCode.scores, viaCode.lookup]);
    expect(viaCode.registered).toEqual(viaGraph.registered);
  });

  it("keeps a computed Array or Map initialiser: the object takes the value the instance computes", async () => {
    const code = await compileCode([{ name: "Lamp", parent: "Actor", source: `export default class Lamp extends Actor {
  items: string[] = this.makeItems();
  table: Map<string, number> = new Map([["n", this.items.length]]);
  makeItems() { return ["a", "b"]; }
  override beginPlay() { this.log(this.items.length, this.table.get("n")); }
}
` }]);
    expect(code[0]!.variables).toEqual([
      { id: "code:items", name: "Items", type: "string", container: "array" },
      { id: "code:table", name: "Table", type: "float", container: "map", keyTypeId: "string" },
    ]);
    const observed = await run(code, "Lamp");
    expect(observed.logs).toEqual(["2 2"]);
  });
});

describe("annotations with several parts", () => {
  // `Actor` stands beside or inside each one, so a wrong split would read it as the type.
  it.each([
    "(() => void) | null",
    "() => Actor",
    "() => Actor | null",
    "(() => Actor)[]",
    "Array<() => Actor>",
    "Array<() => Actor> | null",
    "Map<string, () => Actor>",
    "Map<() => void, Actor>",
    "Map<string, () => Actor> | undefined",
    "Promise<() => Actor>",
    "{ done: () => void } | Actor",
    "\"a|b\" | \"c\"",
    "Map<\"a,b\", Actor>",
    "Map<Actor>",
  ])("reads %s as a Wildcard", (annotation) => {
    expect(codeAnnotationValueType(annotation)).toEqual({ typeId: "wildcard" });
  });

  // The arrow closes no bracket, so what follows the class reference is still read.
  it.each([
    ["Class<() => Actor>", { typeId: "class" }],
    ["Class<() => Actor> | null", { typeId: "class" }],
    ["Array<Class<() => Actor>> | null", { typeId: "class", container: "array" }],
    ["Map<Class<() => Actor>, Actor>", { typeId: "object", typeClassId: "Actor", container: "map", keyTypeId: "class" }],
  ])("reads %s, whose class is given as a function type", (annotation, type) => {
    expect(codeAnnotationValueType(annotation)).toEqual(type);
  });

  it("reads the type beside null and undefined, and inside containers", () => {
    const actor = { typeId: "object", typeClassId: "Actor" };
    expect(codeAnnotationValueType("null | Actor | undefined")).toEqual(actor);
    expect(codeAnnotationValueType("(Actor | null)[]")).toEqual({ ...actor, container: "array" });
    expect(codeAnnotationValueType("Map<string, Actor | null> | null")).toEqual({ ...actor, container: "map", keyTypeId: "string" });
  });
});
