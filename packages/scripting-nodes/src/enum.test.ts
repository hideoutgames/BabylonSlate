import { describe, expect, it } from "vitest";
import {
  BOOL,
  ENGINE_ENUMS,
  compileGraph,
  enumRef,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import { enumSwitchCasePinId } from "./enum";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

const team = {
  enumGuid: "enum-team",
  members: [
    { name: "None", value: 0 },
    { name: "Red", value: 1 },
    { name: "Blue", value: 2 },
  ],
};

describe("enum nodes", () => {
  it("types Make/Equal/Switch from the bound enum guid and members", () => {
    const registry = createDefaultNodeRegistry();
    const makePins = registry.get("enum.make")!.pins({ ...team, "default:value": "Red" });
    expect(makePins).toEqual([
      expect.objectContaining({ id: "value", type: enumRef("enum-team"), direction: "in" }),
      expect.objectContaining({
        id: "out",
        type: enumRef("enum-team"),
        direction: "out",
      }),
    ]);
    const equalPins = registry.get("enum.equals")!.pins(team);
    expect(equalPins.find((pin) => pin.id === "a")?.type).toEqual(
      enumRef("enum-team"),
    );
    expect(equalPins.find((pin) => pin.id === "out")?.type).toEqual(BOOL);
    const sw = registry.get("enum.switch")!.pins(team);
    expect(sw.map((pin) => pin.id)).toEqual([
      "execIn",
      "value",
      enumSwitchCasePinId("None"),
      enumSwitchCasePinId("Red"),
      enumSwitchCasePinId("Blue"),
      "default",
    ]);
    expect(sw.find((pin) => pin.id === "value")?.type).toEqual(
      enumRef("enum-team"),
    );
    expect(sw.find((pin) => pin.name === "Default")?.kind).toBe("exec");
    const idleTeam = {
      enumGuid: "enum-idle",
      members: [{ name: "idle", value: 0 }],
    };
    const idlePins = registry.get("enum.switch")!.pins(idleTeam);
    expect(idlePins.find((pin) => pin.id === enumSwitchCasePinId("idle"))?.name).toBe(
      "idle",
    );
  });

  it("labels the Platform enum's cases with their own spelling", () => {
    const platform = ENGINE_ENUMS.find((entry) => entry.id === "engine:Platform")!;
    const cases = createDefaultNodeRegistry().get("enum.switch")!
      .pins({ enumGuid: platform.id, members: platform.members })
      .filter((pin) => pin.kind === "exec" && pin.direction === "out")
      .map((pin) => pin.name);
    expect(cases).toEqual(["iOS", "Android", "Windows", "macOS", "Linux", "Other", "Default"]);
  });

  it("compiles Make Enum to the selected member name string", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "enum.make", { ...team, "default:value": "Blue" }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "make",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain('"Blue"');
  });

  it("compiles Switch on Enum to if/else if/else on member names", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "enum.make", { ...team, "default:value": "Red" }),
        node(registry, "sw", "enum.switch", team),
        node(registry, "red", "debug.log", { "default:message": "red" }),
        node(registry, "fallback", "debug.log", { "default:message": "other" }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "sw",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "make",
          sourcePinId: "out",
          targetNodeId: "sw",
          targetPinId: "value",
        },
        {
          id: "e3",
          sourceNodeId: "sw",
          sourcePinId: enumSwitchCasePinId("Red"),
          targetNodeId: "red",
          targetPinId: "execIn",
        },
        {
          id: "e4",
          sourceNodeId: "sw",
          sourcePinId: "default",
          targetNodeId: "fallback",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain('=== "Red"');
    expect(compiled.source).toContain("} else {");
    expect(compiled.source).toContain('"red"');
    expect(compiled.source).toContain('"other"');
  });

  it("names Switch and Select pins as a project Enum's members are typed, and an engine Enum's in Title Case", () => {
    const registry = createDefaultNodeRegistry();
    const labels = (typeId: string, enumGuid: string, names: string[]) =>
      registry.get(typeId)!.pins({ enumGuid, members: names.map((name, value) => ({ id: `m${value}`, name, value })) })
        .filter((pin) => names.some((_, value) => pin.id.endsWith(`m${value}`)) || pin.literalLabel)
        .map((pin) => [pin.name, pin.literalLabel === true]);
    for (const typeId of ["enum.switch", "enum.select"]) {
      expect(labels(typeId, "enum-weapon", ["Sword_1", "maxHP"])).toEqual([["Sword_1", true], ["maxHP", true]]);
      expect(labels(typeId, "engine:InputMode", ["gameOnly"])).toEqual([["Game Only", false]]);
    }
  });

  it("compares Switch cases against the member name", () => {
    const registry = createDefaultNodeRegistry();
    const idle = {
      enumGuid: "enum-idle",
      members: [{ name: "idle", value: 0 }],
    };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "enum.make", { ...idle, "default:value": "idle" }),
        node(registry, "sw", "enum.switch", idle),
        node(registry, "log", "debug.log", { "default:message": "hit" }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "sw",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "make",
          sourcePinId: "out",
          targetNodeId: "sw",
          targetPinId: "value",
        },
        {
          id: "e3",
          sourceNodeId: "sw",
          sourcePinId: enumSwitchCasePinId("idle"),
          targetNodeId: "log",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain('=== "idle"');
    expect(compiled.source).not.toContain('=== "Idle"');
  });
});

function loadModule(source: string): { run: (ctx: unknown) => void } {
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${body}\nreturn { run };`)() as { run: (ctx: unknown) => void };
}

/** Runs `nodes` from an entry, logging each `[nodeId, pinId]` source in order; returns the logged messages. */
function runLogging(
  registry: NodeRegistry,
  nodes: GraphNode[],
  logged: ReadonlyArray<readonly [string, string]>,
): string[] {
  const graph: LogicGraph = {
    id: "g",
    kind: "event",
    nodes: [
      node(registry, "entry", "flow.entry"),
      ...nodes,
      ...logged.map((_, index) => node(registry, `log${index}`, "debug.log")),
    ],
    edges: logged.flatMap(([source, pinId], index) => [
      {
        id: `exec${index}`,
        sourceNodeId: index === 0 ? "entry" : `log${index - 1}`,
        sourcePinId: "execOut",
        targetNodeId: `log${index}`,
        targetPinId: "execIn",
      },
      { id: `data${index}`, sourceNodeId: source, sourcePinId: pinId, targetNodeId: `log${index}`, targetPinId: "message" },
    ]),
  };
  const logs: string[] = [];
  loadModule(compileGraph(graph, { assetGuid: "a", registry }).source).run({
    formatValue: (value: unknown) => String(value),
    log: (_s: string, _c: string, message: string) => logs.push(message),
    flowState: () => ({}),
  });
  return logs;
}

/** Values 0, 5 and 7 out of order, so a member's value, its index and its position differ. */
const ranks = {
  enumGuid: "enum-rank",
  members: [
    { name: "Bronze", value: 5 },
    { name: "Silver", value: 0 },
    { name: "Gold", value: 7 },
  ],
};

describe("enum conversion nodes", () => {
  it.each([
    ["Bronze", "5"],
    ["Silver", "0"],
    ["Gold", "7"],
    // A value that names no member, such as a custom easing curve: -1.
    ["Platinum", "-1"],
  ])("Enum to Int turns %s into its member's value %s", (member, expected) => {
    const registry = createDefaultNodeRegistry();
    const logs = runLogging(
      registry,
      [node(registry, "toInt", "enum.toInt", { ...ranks, "default:in": member })],
      [["toInt", "out"]],
    );
    expect(logs).toEqual([expected]);
  });

  it.each([
    [7, "Gold", "true"],
    [0, "Silver", "true"],
    // No member has the value: the first member, and Found is false.
    [3, "Bronze", "false"],
  ])("Int to Enum turns %i into %s (Found %s)", (value, member, found) => {
    const registry = createDefaultNodeRegistry();
    const logs = runLogging(
      registry,
      [node(registry, "fromInt", "enum.fromInt", { ...ranks, "default:in": value })],
      [["fromInt", "out"], ["fromInt", "found"]],
    );
    expect(logs).toEqual([member, found]);
  });

  it.each([
    ["Gold", "Gold", "true"],
    // Names match exactly, as stored values compare.
    ["gold", "Bronze", "false"],
    ["", "Bronze", "false"],
  ])("String to Enum turns %j into %s (Found %s)", (text, member, found) => {
    const registry = createDefaultNodeRegistry();
    const logs = runLogging(
      registry,
      [node(registry, "fromString", "enum.fromString", { ...ranks, "default:in": text })],
      [["fromString", "out"], ["fromString", "found"]],
    );
    expect(logs).toEqual([member, found]);
  });

  it("Int to Enum and String to Enum on an Enum with no members give an empty value and Found false", () => {
    const registry = createDefaultNodeRegistry();
    const empty = { enumGuid: "enum-empty", members: [] };
    const logs = runLogging(
      registry,
      [
        node(registry, "fromInt", "enum.fromInt", { ...empty, "default:in": 0 }),
        node(registry, "fromString", "enum.fromString", { ...empty, "default:in": "x" }),
      ],
      [["fromInt", "out"], ["fromInt", "found"], ["fromString", "out"], ["fromString", "found"]],
    );
    expect(logs).toEqual(["", "false", "", "false"]);
  });

  it.each([
    [ranks.members, "3"],
    [[], "0"],
  ])("Get Enum Count counts the members (%j)", (members, expected) => {
    const registry = createDefaultNodeRegistry();
    const logs = runLogging(
      registry,
      [node(registry, "count", "enum.count", { enumGuid: "enum-rank", members })],
      [["count", "out"]],
    );
    expect(logs).toEqual([expected]);
  });

  it("types the conversion pins by the bound Enum", () => {
    const registry = createDefaultNodeRegistry();
    const typeOf = (typeId: string, pinId: string) =>
      registry.get(typeId)!.pins(ranks).find((entry) => entry.id === pinId)?.type;
    expect(typeOf("enum.toInt", "in")).toEqual(enumRef("enum-rank"));
    expect(typeOf("enum.fromInt", "out")).toEqual(enumRef("enum-rank"));
    expect(typeOf("enum.fromString", "out")).toEqual(enumRef("enum-rank"));
    expect(typeOf("enum.forEach", "value")).toEqual(enumRef("enum-rank"));
  });
});

describe("For Each Enum", () => {
  function forEachGraph(registry: NodeRegistry, members: typeof ranks.members, withBreakAt?: number): LogicGraph {
    const loop = node(registry, "loop", "enum.forEach", { enumGuid: "enum-rank", members });
    const nodes: GraphNode[] = [
      node(registry, "entry", "flow.entry"),
      loop,
      node(registry, "name", "debug.log"),
      node(registry, "index", "debug.log"),
      node(registry, "done", "debug.log", { "default:message": "done" }),
    ];
    const edges = [
      { id: "e1", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "loop", targetPinId: "execIn" },
      { id: "e2", sourceNodeId: "loop", sourcePinId: "loopBody", targetNodeId: "name", targetPinId: "execIn" },
      { id: "e3", sourceNodeId: "loop", sourcePinId: "value", targetNodeId: "name", targetPinId: "message" },
      { id: "e4", sourceNodeId: "name", sourcePinId: "execOut", targetNodeId: "index", targetPinId: "execIn" },
      { id: "e5", sourceNodeId: "loop", sourcePinId: "index", targetNodeId: "index", targetPinId: "message" },
      { id: "e6", sourceNodeId: "loop", sourcePinId: "completed", targetNodeId: "done", targetPinId: "execIn" },
    ];
    if (withBreakAt !== undefined) {
      nodes.push(
        node(registry, "eq", "math.equals", { "default:b": withBreakAt }),
        node(registry, "branch", "flow.branch"),
        node(registry, "brk", "flow.break"),
      );
      edges.push(
        { id: "e7", sourceNodeId: "index", sourcePinId: "execOut", targetNodeId: "branch", targetPinId: "execIn" },
        { id: "e8", sourceNodeId: "loop", sourcePinId: "index", targetNodeId: "eq", targetPinId: "a" },
        { id: "e9", sourceNodeId: "eq", sourcePinId: "out", targetNodeId: "branch", targetPinId: "condition" },
        { id: "e10", sourceNodeId: "branch", sourcePinId: "true", targetNodeId: "brk", targetPinId: "execIn" },
      );
    }
    return { id: "g", kind: "event", nodes, edges };
  }

  function run(graph: LogicGraph, registry: NodeRegistry, loopChecks?: string[]): string[] {
    const logs: string[] = [];
    loadModule(compileGraph(graph, { assetGuid: "a", registry, instrumentInfiniteLoops: true }).source).run({
      formatValue: (value: unknown) => String(value),
      log: (_s: string, _c: string, message: string) => logs.push(message),
      checkInfiniteLoop: (location: { nodeId: string }) => loopChecks?.push(location.nodeId),
      flowState: () => ({}),
    });
    return logs;
  }

  it("runs Loop Body for each member in order with its index, then Completed, under the infinite-loop guard", () => {
    const registry = createDefaultNodeRegistry();
    const loopChecks: string[] = [];
    expect(run(forEachGraph(registry, ranks.members), registry, loopChecks)).toEqual(
      ["Bronze", "0", "Silver", "1", "Gold", "2", "done"],
    );
    expect(loopChecks.filter((nodeId) => nodeId === "loop")).toEqual(["loop", "loop", "loop"]);
  });

  it("runs only Completed for an Enum with no members", () => {
    const registry = createDefaultNodeRegistry();
    expect(run(forEachGraph(registry, []), registry)).toEqual(["done"]);
  });

  it("leaves the loop on Break and runs Completed", () => {
    const registry = createDefaultNodeRegistry();
    expect(run(forEachGraph(registry, ranks.members, 1), registry)).toEqual(
      ["Bronze", "0", "Silver", "1", "done"],
    );
  });
});
