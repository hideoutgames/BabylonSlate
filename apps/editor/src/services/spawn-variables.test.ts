import { describe, expect, it } from "vitest";
import type { GraphClassMember, SerializedGraph } from "@haptic/core";
import { classHeaderMeta } from "@haptic/core";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { hydrateSerializedGraphForEditor, materializeLogicGraph, validateSerializedGraph } from "./graph-validation";
import { compileGraphDocuments, GraphScriptCompileCache } from "./script-compiler";
import { scriptCatalogPaletteNode } from "./script-palette";
import { exposedSpawnVariables, spawnsOrCreates } from "./spawn-variables";

const registry = createDefaultNodeRegistry();
type Node = SerializedGraph["nodes"][number];
const node = (id: string, type: string, data: Record<string, unknown> = {}, x = 0): Node => ({ id, type, position: { x, y: 0 }, data });
const wire = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id, source, sourceHandle, target, targetHandle });
const variable = (id: string, name: string, typeId: string, defaultValue: unknown, extra: Partial<GraphClassMember> = {}): GraphClassMember =>
  ({ id, kind: "variable", name, typeId, defaultValue, ...extra });

/** Hero exposes Label; Champion, a Hero, exposes Rank and Tags; neither exposes the rest. */
function classGraphs(champion: GraphClassMember[] = [
  variable("var-rank", "Rank", "int", 1, { exposeOnSpawn: true }),
  variable("var-secret", "Secret", "bool", false),
  variable("var-tags", "Tags", "string", ["a"], { exposeOnSpawn: true, container: "array" }),
]): Record<string, SerializedGraph> {
  return {
    Hero: { nodes: [], edges: [], members: [variable("var-label", "Label", "string", "none", { exposeOnSpawn: true }), variable("var-hp", "Health", "float", 10)] },
    Champion: { nodes: [], edges: [], members: champion },
  };
}
const parents: Record<string, string> = { Hero: "Actor", Champion: "Hero", Spawner: "Actor" };
const parentOf = (id: string) => parents[id] ?? null;

function spawnerGraph(spawnData: Record<string, unknown>, extra: Partial<SerializedGraph> = {}): SerializedGraph {
  return {
    nodes: [node("begin", "flow.event.beginPlay"), node("spawn", "actor.spawn", spawnData, 200), ...(extra.nodes ?? [])],
    edges: [wire("x1", "begin", "execOut", "spawn", "execIn"), ...(extra.edges ?? [])],
    members: extra.members,
  };
}

function hydratedPins(graph: SerializedGraph, graphs = classGraphs()) {
  const hydrated = hydrateSerializedGraphForEditor(graph, registry, { classId: "Spawner", parentOf, otherClassGraphs: graphs });
  const spawn = hydrated.nodes.find((entry) => entry.id === "spawn")!;
  return { hydrated, spawn, pins: spawn.data.__pins as Array<{ id: string; name: string; direction: string; type: unknown; defaultValue?: unknown }> };
}

const extraInputs = (pins: ReturnType<typeof hydratedPins>["pins"]) =>
  pins.filter((pin) => pin.direction === "in" && !["execIn", "classId", "transform"].includes(pin.id));

describe("Expose on Spawn inputs", () => {
  it("adds one input per exposed variable of the picked Class and its parents, parents first, typed and defaulted as the variable", () => {
    const { pins, spawn } = hydratedPins(spawnerGraph({ "default:classId": "Champion" }));
    expect(extraInputs(pins)).toEqual([
      expect.objectContaining({ id: "var-label", name: "Label", type: { kind: "string" }, defaultValue: "none" }),
      expect.objectContaining({ id: "var-rank", name: "Rank", type: { kind: "int" }, defaultValue: 1 }),
      expect.objectContaining({ id: "var-tags", name: "Tags", type: { kind: "array", element: { kind: "string" } }, defaultValue: ["a"] }),
    ]);
    // The node keeps a snapshot of the rows, so a Class it cannot see still gives the same inputs.
    expect((spawn.data.spawnVariables as Array<{ id: string }>).map((row) => row.id)).toEqual(["var-label", "var-rank", "var-tags"]);
    expect(exposedSpawnVariables("Hero", parentOf, (id) => classGraphs()[id]).map((row) => row.name)).toEqual(["Label"]);
  });

  it("shows no inputs while the Class is wired in, or for an engine Class", () => {
    const wired = spawnerGraph({ "default:classId": "Champion", spawnVariables: [{ id: "var-rank", name: "Rank", typeId: "int" }] }, {
      nodes: [node("kind", "variables.get", { variableName: "Kind", typeId: "class", typeClassId: "Champion", implicitSelf: true })],
      edges: [wire("c1", "kind", "value", "spawn", "classId")],
    });
    expect(extraInputs(hydratedPins(wired).pins)).toEqual([]);
    expect(hydratedPins(wired).spawn.data).not.toHaveProperty("spawnVariables");
    expect(extraInputs(hydratedPins(spawnerGraph({ "default:classId": "Actor" })).pins)).toEqual([]);
  });

  it("keeps the saved inputs when the Class graphs are not known", () => {
    const graph = spawnerGraph({ "default:classId": "Champion", spawnVariables: [{ id: "var-rank", name: "Rank", typeId: "int" }] });
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, { parentOf });
    const pins = hydrated.nodes.find((entry) => entry.id === "spawn")!.data.__pins as Array<{ id: string }>;
    expect(pins.map((pin) => pin.id)).toContain("var-rank");
  });

  it("follows a rename and a retype on the same pin, and drops the wire of a variable no longer exposed", () => {
    const graph = spawnerGraph({ "default:classId": "Champion", "default:var-rank": 3 }, {
      nodes: [node("level", "variables.get", { variableName: "Level", typeId: "int", implicitSelf: true })],
      edges: [wire("w1", "level", "value", "spawn", "var-rank")],
      members: [variable("var-level", "Level", "int", 0)],
    });
    const renamed = hydratedPins(graph, classGraphs([variable("var-rank", "Tier", "float", 2, { exposeOnSpawn: true })]));
    expect(extraInputs(renamed.pins).map((pin) => [pin.id, pin.name, pin.type])).toEqual([
      ["var-label", "Label", { kind: "string" }],
      ["var-rank", "Tier", { kind: "float" }],
    ]);
    expect(renamed.hydrated.edges.map((edge) => edge.id)).toContain("w1");
    expect(renamed.spawn.data["default:var-rank"]).toBe(3);
    const hidden = hydratedPins(graph, classGraphs([variable("var-rank", "Rank", "int", 1)]));
    expect(extraInputs(hidden.pins).map((pin) => pin.id)).toEqual(["var-label"]);
    expect(hidden.hydrated.edges.map((edge) => edge.id)).not.toContain("w1");
  });

  it("gives Spawn Actor Deferred the same inputs, in a function graph's compile too", () => {
    const graph: SerializedGraph = {
      nodes: [], edges: [],
      members: [{ id: "fn-1", kind: "function", name: "Make", pins: [] }],
      functionGraphs: { "fn-1": {
        nodes: [node("in", "flow.function.input"), node("spawn", "actor.deferredSpawn", { "default:classId": "Hero", "default:var-label": "Gold" })],
        edges: [wire("x1", "in", "exec", "spawn", "execIn")],
      } },
    };
    const logic = materializeLogicGraph({ nodes: graph.functionGraphs!["fn-1"]!.nodes, edges: [] }, "fn", "function", {
      classId: "Spawner", parentOf, otherClassGraphs: classGraphs(),
    });
    expect(logic.nodes.find((entry) => entry.id === "spawn")!.pins.map((pin) => pin.id)).toContain("var-label");
    const [script] = compileGraphDocuments([
      { path: "assets/Spawner.class.hasset", content: graph, parentClassId: "Actor" },
      { path: "assets/Hero.class.hasset", content: classGraphs().Hero!, parentClassId: "Actor" },
    ]);
    expect(script!.source).toContain('ctx.$beginDeferredSpawnActorAsync("Hero", ');
    expect(script!.source).toMatch(/beginDeferredSpawnActorAsync\("Hero", [^;]*\{ \$Label: "Gold" \}\)/);
  });

  it("validates a wire into an exposed input against the variable's type", () => {
    const graph = spawnerGraph({ "default:classId": "Hero" }, {
      nodes: [node("hp", "variables.get", { variableName: "Ready", typeId: "bool", implicitSelf: true })],
      edges: [wire("w1", "hp", "value", "spawn", "var-label")],
      members: [variable("var-ready", "Ready", "bool", false)],
    });
    const diagnostics = validateSerializedGraph(graph, {
      assetGuid: "spawner", graphId: "main", classId: "Spawner", parentOf, otherClassGraphs: classGraphs(),
    });
    expect(diagnostics.filter((entry) => entry.code === "type.mismatch").map((entry) => entry.pinId)).toEqual(["var-label"]);
  });
});

describe("Expose on Spawn codegen", () => {
  function compileSpawner(spawnData: Record<string, unknown>, extra: Partial<SerializedGraph> = {}, graphs = classGraphs(), cache?: GraphScriptCompileCache) {
    return compileGraphDocuments([
      { path: "assets/Spawner.class.hasset", content: spawnerGraph(spawnData, extra), parentClassId: "Actor" },
      { path: "assets/Hero.class.hasset", content: graphs.Hero!, parentClassId: "Actor" },
      { path: "assets/Champion.class.hasset", content: graphs.Champion!, parentClassId: "Hero" },
    ], { cache })[0]!.source;
  }

  it("passes only the inputs wired or set on the node, keyed by variable name, as a values record", () => {
    const source = compileSpawner({ "default:classId": "Champion", "default:var-label": "Gold" }, {
      nodes: [node("level", "variables.get", { variableName: "Level", typeId: "int", implicitSelf: true })],
      edges: [wire("w1", "level", "value", "spawn", "var-rank")],
      members: [variable("var-level", "Level", "int", 0)],
    });
    const call = source.match(/yield ctx\.\$spawnActorAsync\("Champion", [^\n]*\)\)/)?.[0] ?? "";
    expect(call).toMatch(/\{ \$Label: "Gold", \$Rank: [^}]+\}\)\)$/);
    // Tags keeps the Class default: nothing is passed for it.
    expect(call).not.toContain("Tags");
  });

  it("passes no values record when nothing is set, so the spawn call keeps its two arguments", () => {
    const source = compileSpawner({ "default:classId": "Champion" });
    expect(source).toMatch(/yield ctx\.spawnActorAsync\("Champion", [^,()]+(\([^)]*\))?\)\)/);
    expect(source).not.toMatch(/spawnActorAsync\([^\n]*\{ (Label|Rank|Tags):/);
  });

  it("recompiles the spawning Class when the spawned Class exposes another variable", () => {
    const cache = new GraphScriptCompileCache();
    const data = { "default:classId": "Champion", "default:var-secret": true };
    expect(compileSpawner(data, {}, classGraphs(), cache)).not.toContain("Secret:");
    const exposed = classGraphs([variable("var-secret", "Secret", "bool", false, { exposeOnSpawn: true })]);
    expect(compileSpawner(data, {}, exposed, cache)).toContain("Secret: true");
  });

  it("keeps a closed Class's exposed variables and defaults in its header", () => {
    const header = classHeaderMeta({ members: classGraphs().Hero!.members });
    expect(header.variables).toEqual([
      expect.objectContaining({ id: "var-label", exposeOnSpawn: true, defaultValue: "none" }),
      expect.not.objectContaining({ exposeOnSpawn: true }),
    ]);
    const read = classGraphFromHeaderPayload(header as unknown as Record<string, unknown>);
    expect(read.members?.find((member) => member.id === "var-label")).toMatchObject({ exposeOnSpawn: true, defaultValue: "none" });
    expect(read.members?.find((member) => member.id === "var-hp")).not.toHaveProperty("exposeOnSpawn");
  });
});

describe("Create Object Expose on Spawn inputs", () => {
  /** Note (an Object) exposes Label; Memo, a Note, exposes a required Texture and Owner and a Count; Hidden is not exposed. */
  const objectGraphs = (): Record<string, SerializedGraph> => ({
    Note: { nodes: [], edges: [], members: [variable("var-label", "Label", "string", "none", { exposeOnSpawn: true })] },
    Memo: { nodes: [], edges: [], members: [
      variable("var-texture", "Texture", "asset", undefined, { typeClassId: "Texture", exposeOnSpawn: true, required: true }),
      variable("var-owner", "Owner", "object", undefined, { typeClassId: "Actor", exposeOnSpawn: true, required: true }),
      variable("var-count", "Count", "int", 2, { exposeOnSpawn: true }),
      variable("var-hidden", "Hidden", "bool", false),
    ] },
  });
  const objectParents: Record<string, string> = { ...parents, Note: "Object", Memo: "Note" };
  const objectParentOf = (id: string) => objectParents[id] ?? null;
  const makerGraph = (data: Record<string, unknown>, extra: Partial<SerializedGraph> = {}): SerializedGraph => ({
    nodes: [node("begin", "flow.event.beginPlay"), node("make", "object.create", data, 200), ...(extra.nodes ?? [])],
    edges: [wire("x1", "begin", "execOut", "make", "execIn"), ...(extra.edges ?? [])],
    members: extra.members,
  });
  const inputsOf = (graph: SerializedGraph) => {
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, { classId: "Spawner", parentOf: objectParentOf, otherClassGraphs: objectGraphs() });
    const pins = hydrated.nodes.find((entry) => entry.id === "make")!.data.__pins as Array<{ id: string; name: string; direction: string; type: unknown; defaultValue?: unknown }>;
    return pins.filter((pin) => pin.direction === "in" && pin.id !== "execIn" && pin.id !== "class");
  };
  const missingInputs = (data: Record<string, unknown>) => validateSerializedGraph(makerGraph(data), {
    assetGuid: "spawner", graphId: "main", classId: "Spawner", parentOf: objectParentOf, otherClassGraphs: objectGraphs(),
  }).filter((entry) => entry.code === "pin.missing_input").map((entry) => [entry.pinId, entry.severity]);

  it("adds one input per exposed variable of the picked Class and its parents, parents first", () => {
    expect(inputsOf(makerGraph({ "default:class": "Memo" })).map((pin) => [pin.id, pin.name, pin.type, pin.defaultValue])).toEqual([
      ["var-label", "Label", { kind: "string" }, "none"],
      ["var-texture", "Texture", { kind: "assetRef", assetType: "Texture" }, undefined],
      ["var-owner", "Owner", { kind: "objectRef", classId: "Actor" }, undefined],
      ["var-count", "Count", { kind: "int" }, 2],
    ]);
  });

  it("shows no inputs while the Class is wired in", () => {
    const wired = makerGraph({ "default:class": "Memo", spawnVariables: [{ id: "var-count", name: "Count", typeId: "int" }] }, {
      nodes: [node("kind", "variables.get", { variableName: "Kind", typeId: "class", typeClassId: "Memo", implicitSelf: true })],
      edges: [wire("c1", "kind", "value", "make", "class")],
    });
    expect(inputsOf(wired)).toEqual([]);
  });

  it("reports an empty required input as an error, and an empty optional one not at all", () => {
    expect(missingInputs({ "default:class": "Memo" })).toEqual([["var-texture", "error"], ["var-owner", "error"]]);
    // An emptied Asset pick is as unset as none.
    expect(missingInputs({ "default:class": "Memo", "default:var-texture": "" })).toEqual([["var-texture", "error"], ["var-owner", "error"]]);
    expect(missingInputs({ "default:class": "Memo", "default:var-texture": "texture-guid" })).toEqual([["var-owner", "error"]]);
  });

  it("passes only the inputs wired or set on the node as a values record, and none when nothing is set", () => {
    const compile = (data: Record<string, unknown>) => compileGraphDocuments([
      { path: "assets/Spawner.class.hasset", content: makerGraph(data), parentClassId: "Actor" },
      { path: "assets/Note.class.hasset", content: objectGraphs().Note!, parentClassId: "Object" },
      { path: "assets/Memo.class.hasset", content: objectGraphs().Memo!, parentClassId: "Note" },
    ])[0]!.source;
    expect(compile({ "default:class": "Memo", "default:var-label": "Gold", "default:var-texture": "texture-guid" }))
      .toMatch(/ctx\.\$createObject\("Memo", \{ \$Label: "Gold", \$Texture: "texture-guid" \}\);/);
    expect(compile({ "default:class": "Note" })).toMatch(/ctx\.createObject\("Note"\);/);
  });
});

describe("Spawn Actor presentation", () => {
  it.each(["actor.spawn", "actor.deferredSpawn"])("draws %s as a function in the graph and Add Node, while it still cannot run in a Pure function", (typeId) => {
    const { spawn } = hydratedPins({ nodes: [node("spawn", typeId, { "default:classId": "Hero" })], edges: [] });
    expect(spawn.data.__latent).toBe(false);
    expect(scriptCatalogPaletteNode(typeId)).toMatchObject({ latent: false });
    const graph: SerializedGraph = {
      nodes: [], edges: [],
      members: [{ id: "fn-1", kind: "function", name: "Make", pure: true, pins: [] }],
      functionGraphs: { "fn-1": { nodes: [node("spawn", typeId, { "default:classId": "Hero" })], edges: [] } },
    };
    const diagnostics = validateSerializedGraph(graph, { assetGuid: "spawner", graphId: "main", classId: "Spawner", parentOf });
    expect(diagnostics.map((entry) => entry.code)).toContain("function.pure_latent");
  });
});

describe("Expose on Spawn row", () => {
  const lineage: Record<string, string> = {
    Hero: "Actor", Badge: "SceneLayerActor", SceneLayerActor: "Actor", GameInstance: "Object", Actor: "Object",
    SceneLayer: "Object", Scene: "Object", GameSubsystem: "Object", Inventory: "Object",
  };
  const parentOfLineage = (id: string) => lineage[id] ?? null;
  it.each([
    ["an Actor Class", "Actor", true],
    ["a Class document with no parent yet (Actor)", null, true],
    ["a child of an Actor Class", "Hero", true],
    ["a Scene Layer Actor Class", "SceneLayerActor", true],
    ["a child of a Scene Layer Actor Class", "Badge", true],
    ["a plain Object Class (Create Object)", "Object", true],
    ["a child of a plain Object Class (Create Object)", "Inventory", true],
    ["a Game Instance", "GameInstance", false],
    ["a subsystem", "GameSubsystem", false],
    ["a Scene Layer's script", "SceneLayer", false],
    ["a Scene's script", "Scene", false],
  ] as const)("is offered on %s: %s", (_label, parentClass, offered) => {
    expect(spawnsOrCreates(parentClass, parentOfLineage)).toBe(offered);
  });
});
