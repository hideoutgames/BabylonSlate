import { describe, expect, it } from "vitest";
import { createActor } from "@haptic/core";
import { compileGraph, ENGINE_SEED_STRUCT_ID, ENGINE_TIMER_HANDLE_STRUCT_ID, type GraphEdge, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import type { CompiledScript } from "./script-host";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
const n = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
  graphNode(registry, id, typeId, properties);
const held = { variableName: "Held", typeId: "object", typeClassId: "Chest", implicitSelf: true };

type Subject = {
  typeId: string;
  /** The reference input the Chest's variable is wired into. */
  pin: string;
  /** The Chest variable, as its Get node's properties name it. */
  variable: Record<string, unknown>;
  properties?: Record<string, unknown>;
  /** A pure subject's output, which a Log reads each Tick; an exec subject runs from Tick instead. */
  output?: string;
};

/**
 * Hero's Tick runs `subject` on its Chest variable through the Get node `loot`, whose Target is Hero's Held: None, or
 * (with `destroyed`) a Chest that Begin Play stored there and destroyed. Three frames; the Output Log errors and the
 * nodes the Session Report counts.
 */
async function play(subject: Subject, owner: "none" | "destroyed", extra: { nodes?: GraphNode[]; edges?: GraphEdge[]; scripts?: CompiledScript[] } = {}) {
  const nodes = [
    n("tick", "flow.event.tick"),
    n("held", "variables.get", held),
    n("loot", "variables.get", { classId: "Chest", ...subject.variable }),
    n("subject", subject.typeId, subject.properties ?? {}),
    n("after", "debug.log", { category: "After", ...(subject.output ? {} : { "default:message": "ran" }) }),
    ...(extra.nodes ?? []),
  ];
  const edges = [
    wire("held", "value", "loot", "target"), wire("loot", "value", "subject", subject.pin),
    ...(subject.output
      ? [wire("tick", "execOut", "after", "execIn"), wire("subject", subject.output, "after", "message")]
      : [wire("tick", "execOut", "subject", "execIn")]),
    ...(extra.edges ?? []),
  ];
  if (owner === "destroyed") {
    nodes.push(n("begin", "flow.event.beginPlay"), n("find", "actor.getOfClass", { "default:classId": "Chest" }),
      n("store", "variables.set", held), n("destroy", "actor.destroy"));
    edges.push(wire("begin", "execOut", "store", "execIn"), wire("find", "out", "store", "value"),
      wire("store", "execOut", "destroy", "execIn"), wire("find", "out", "destroy", "target"));
  }
  const graph: LogicGraph = { id: "event-graph", kind: "event", nodes, edges };
  const scenario = await startGraphScenario({
    scripts: [
      compileClassScript({ registry, classId: "Hero", graph, variables: [{ name: "Held", type: "object", typeClassId: "Chest", defaultValue: null }] }),
      compileClassScript({ registry, classId: "Chest", graph: { id: "event-graph", kind: "event", nodes: [], edges: [] } }),
      ...(extra.scripts ?? []),
    ],
    actors: [
      createActor("hero", "hero", { classId: "Hero" }),
      ...(owner === "destroyed" ? [createActor("chest", "Rook", { classId: "Chest" })] : []),
    ],
  });
  try {
    await scenario.tick(3);
  } finally {
    scenario.stop();
  }
  return {
    errors: scenario.commands.flatMap((command) => command.type === "log" && command.severity === "error" ? [command.message] : []),
    counted: scenario.diagnostics().map((entry) => [entry.code, entry.nodeId]),
  };
}

const noneAt = (pin: string, title: string, variable: string) =>
  `Hero: "${pin}" on ${title} is the variable "${variable}" of a Target that is None, so the node did nothing. ` +
  `Connect an object that exists to the Target of "${variable}", or check it with Is Valid first.`;
const destroyed = (tried: string) => `Tried to ${tried} a destroyed Chest, so nothing happened. Check the object with Is Valid before using it.`;
const thrice = (code: string, nodeId: string) => Array.from({ length: 3 }, () => [code, nodeId]);

const lootArray = { variableName: "Loot", typeId: "string", container: "array" };
const floatVariable = { variableName: "Speed", typeId: "float" };

/** Nodes that write the variable without reading it first: they report at themselves. */
const WRITERS: ReadonlyArray<[family: string, subject: Subject, pin: string, title: string]> = [
  ["a container node", { typeId: "array.append", pin: "target", variable: lootArray, properties: { "default:item": "gem" } }, "Target Array", "Append Array Item"],
  ["Assign Tag", { typeId: "tags.assign", pin: "target", variable: { variableName: "Mark", typeId: "tag" }, properties: { "default:value": 1 } }, "Target", "Assign Tag"],
  ["Set By-Ref Var", { typeId: "variables.setByRef", pin: "target", variable: floatVariable, properties: { "default:value": 3 } }, "Target", "Set By-Ref Var"],
  ["a value tween", { typeId: "tween.float", pin: "target", variable: floatVariable, properties: { "default:b": 1 } }, "Target", "Tween Float"],
];

describe("a node that writes a variable of a Target that is None or destroyed", () => {
  it.each(WRITERS)("%s does nothing, reports a None Target once at the node and counts each run", async (_family, subject, pin, title) => {
    const variable = String(subject.variable.variableName);
    const result = await play(subject, "none");
    expect(result.errors).toEqual([noneAt(pin, title, variable)]);
    expect(result.counted).toEqual(thrice("runtime.nullAccess", "subject"));
  });

  it.each(WRITERS)("%s does nothing, and reports a destroyed Target as setting the variable on it", async (_family, subject) => {
    const variable = String(subject.variable.variableName);
    const result = await play(subject, "destroyed");
    expect(result.errors).toEqual([destroyed(`set "${variable}" on`)]);
    expect(result.counted).toEqual(thrice("runtime.destroyedAccess", "subject"));
  });
});

/** Nodes that read the variable's value as well: the Get node reports its Target, once, and the node reports nothing more. */
const READERS: ReadonlyArray<[family: string, subject: Subject, variable: string]> = [
  ["Seeded Random Float", { typeId: "random.seededFloat", pin: "seed", output: "out", variable: { variableName: "Seed", typeId: "struct", typeClassId: ENGINE_SEED_STRUCT_ID } }, "Seed"],
  ["Clear and Invalidate Timer by Handle", { typeId: "timers.clearAndInvalidateTimer", pin: "handle", variable: { variableName: "Timer", typeId: "struct", typeClassId: ENGINE_TIMER_HANDLE_STRUCT_ID } }, "Timer"],
];

describe("a node that reads and writes a variable of a Target that is None or destroyed", () => {
  it.each(READERS)("%s: the variable's Get reports a None Target once", async (_family, subject, variable) => {
    const result = await play(subject, "none");
    expect(result.errors).toEqual([`Hero: "Target" on Get ${variable} is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.`]);
    expect(result.counted).toEqual(thrice("runtime.nullAccess", "loot"));
  });

  it.each(READERS)("%s: the variable's Get reports reading it from a destroyed Target", async (_family, subject, variable) => {
    const result = await play(subject, "destroyed");
    expect(result.errors).toEqual([destroyed(`read "${variable}" of`)]);
    expect(result.counted).toEqual(thrice("runtime.destroyedAccess", "loot"));
  });

  it("Seeded Shuffle Array reports its Target Array at itself and its Seed through the Seed's Get", async () => {
    const seed = { variableName: "Seed", typeId: "struct", typeClassId: ENGINE_SEED_STRUCT_ID };
    const result = await play({ typeId: "random.seededShuffleArray", pin: "target", variable: lootArray }, "none", {
      nodes: [n("seed", "variables.get", { classId: "Chest", ...seed })],
      edges: [wire("held", "value", "seed", "target"), wire("seed", "value", "subject", "seed")],
    });
    expect(result.errors).toEqual([
      noneAt("Target Array", "Seeded Shuffle Array", "Loot"),
      "Hero: \"Target\" on Get Seed is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.",
    ]);
  });

  it("a function's Pass-By-Reference input: the Call reads the variable, so its Get reports a None Target once", async () => {
    const rows = [
      { name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" },
      { name: "Amount", typeId: "float", direction: "in", byReference: true },
    ];
    const bump = compileGraph({
      id: "Bump", kind: "function",
      nodes: [n("input", "flow.function.input", { pins: rows }), n("set", "variables.setByRef", { "default:value": 9 }), n("output", "flow.function.output", { pins: rows })],
      edges: [wire("input", "exec", "set", "execIn"), wire("input", "Amount", "set", "target"), wire("set", "execOut", "output", "then")],
    }, { registry, className: "Hero", assetGuid: "Hero.Bump", exportName: "Bump" });
    const result = await play({
      typeId: "functions.call", pin: "Amount", variable: floatVariable,
      properties: { functionName: "Bump", classId: "Hero", implicitSelf: true, pins: rows },
    }, "none", {
      scripts: [{ assetGuid: "Hero.Bump", classId: "Hero", parentClassId: "Actor", source: bump.source, anchors: bump.anchors, entryPoints: bump.entryPoints }],
    });
    expect(result.errors).toEqual(["Hero: \"Target\" on Get Speed is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first."]);
    expect(result.counted).toEqual(thrice("runtime.nullAccess", "loot"));
  });
});
