import { describe, expect, it } from "vitest";
import {
  INT,
  STRING,
  compileGraph,
  validateGraphs,
  structRef,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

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

const statsFields = [
  { name: "Health", typeId: "int" },
  { name: "Label", typeId: "string" },
];

describe("struct nodes", () => {
  it("types Make/Break pins from the Structure field snapshot", () => {
    const properties = {
      structGuid: "struct-stats",
      fields: statsFields,
    };
    const make = createDefaultNodeRegistry()
      .get("struct.make")!
      .pins(properties);
    expect(
      make.map((pin) => ({
        id: pin.id,
        type: pin.type,
        direction: pin.direction,
      })),
    ).toEqual([
      { id: "Health", type: INT, direction: "in" },
      { id: "Label", type: STRING, direction: "in" },
      { id: "out", type: structRef("struct-stats"), direction: "out" },
    ]);
    const brk = createDefaultNodeRegistry()
      .get("struct.break")!
      .pins(properties);
    expect(brk[0]).toMatchObject({
      id: "in",
      type: structRef("struct-stats"),
      direction: "in",
    });
    expect(brk.find((pin) => pin.id === "Health")?.type).toEqual(INT);
  });

  it("Title Cases Structure field pin displays while ids stay the field name", () => {
    const pins = createDefaultNodeRegistry()
      .get("struct.make")!
      .pins({
        structGuid: "struct-stats",
        fields: [{ name: "maxHealth", typeId: "int" }],
      });
    expect(pins.find((pin) => pin.id === "maxHealth")).toMatchObject({
      id: "maxHealth",
      name: "Max Health",
    });
    expect(pins.find((pin) => pin.id === "out")?.name).toBe("Out");
  });

  it("Title Cases engine Rotator, Color, and Transform pin displays", () => {
    const registry = createDefaultNodeRegistry();
    const rotator = registry.get("struct.makeRotator")!.pins({});
    expect(
      rotator.filter((pin) => pin.direction === "in").map((pin) => pin.name),
    ).toEqual(["Pitch", "Yaw", "Roll"]);
    const color = registry.get("struct.breakColor")!.pins({});
    expect(
      color.filter((pin) => pin.direction === "out").map((pin) => pin.name),
    ).toEqual(["R", "G", "B", "A"]);
    const transform = registry.get("struct.makeTransform")!.pins({});
    expect(
      transform.filter((pin) => pin.direction === "in").map((pin) => pin.name),
    ).toEqual(["Location", "Rotation", "Scale"]);
  });

  it("compiles Make Structure to an object literal keyed by field name", () => {
    const registry = createDefaultNodeRegistry();
    const properties = {
      structGuid: "struct-stats",
      fields: statsFields,
      "default:Health": 8,
      "default:Label": "ok",
    };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "struct.make", properties),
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
    expect(compiled.source).toContain("Health: 8");
    expect(compiled.source).toContain('Label: "ok"');
  });

  it("stores a field named __proto__ as a field, not the prototype", () => {
    const registry = createDefaultNodeRegistry();
    const properties = {
      structGuid: "struct-odd",
      fields: [{ name: "__proto__", typeId: "int" }],
      "default:__proto__": 5,
    };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "struct.make", properties),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "log", targetPinId: "message" },
      ],
    };
    const body = compileGraph(graph, { assetGuid: "a", registry }).source
      .replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const logs: unknown[] = [];
    (new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void)({
      formatValue: (value: unknown) => value,
      log: (_severity: string, _category: string, value: unknown) => logs.push(value),
    });
    const made = logs[0] as Record<string, unknown>;
    expect(Object.getPrototypeOf(made)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(made, "__proto__")?.value).toBe(5);
  });

  it("keeps fields named Out and In apart from the Make and Break structure pins", () => {
    const registry = createDefaultNodeRegistry();
    const properties = {
      structGuid: "struct-ports",
      fields: [
        { name: "out", typeId: "int", defaultValue: 7 },
        { name: "in", typeId: "string", defaultValue: "x" },
      ],
    };
    const brk = node(registry, "break", "struct.break", properties);
    const fieldPin = (name: string) => brk.pins.find((pin) => pin.direction === "out" && pin.name === name)!.id;
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "struct.make", properties),
        brk,
        node(registry, "logOut", "debug.log"),
        node(registry, "logIn", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "logOut", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "logOut", sourcePinId: "execOut", targetNodeId: "logIn", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "break", targetPinId: "in" },
        { id: "e4", sourceNodeId: "break", sourcePinId: fieldPin("Out"), targetNodeId: "logOut", targetPinId: "message" },
        { id: "e5", sourceNodeId: "break", sourcePinId: fieldPin("In"), targetNodeId: "logIn", targetPinId: "message" },
      ],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry }).filter((d) => d.code === "pin.direction")).toEqual([]);
    const body = compileGraph(graph, { assetGuid: "a", registry }).source
      .replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const logs: unknown[] = [];
    (new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void)({
      formatValue: (value: unknown) => value,
      log: (_severity: string, _category: string, value: unknown) => logs.push(value),
    });
    expect(logs).toEqual([7, "x"]);
  });

  it("keeps field pins by name when the snapshot is rewritten", () => {
    const def = createDefaultNodeRegistry().get("struct.make")!;
    const first = def.pins({
      structGuid: "s",
      fields: [
        { name: "Health", typeId: "int" },
        { name: "Mana", typeId: "float" },
      ],
    });
    const renamed = def.pins({
      structGuid: "s",
      fields: [
        { name: "Health", typeId: "int" },
        { name: "Armor", typeId: "float" },
      ],
    });
    expect(first.some((pin) => pin.id === "Mana")).toBe(true);
    expect(renamed.some((pin) => pin.id === "Mana")).toBe(false);
    expect(renamed.some((pin) => pin.id === "Health")).toBe(true);
    expect(renamed.some((pin) => pin.id === "Armor")).toBe(true);
  });

  it("uses schema defaults for local structs and lets authored values override them", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "defaults",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "struct.make", {
          structGuid: "binding-options",
          fields: [
            { name: "Scale", typeId: "float", defaultValue: 1 },
            { name: "Enabled", typeId: "bool", defaultValue: true },
            {
              name: "Key",
              typeId: "enum",
              typeClassId: "engine:Key",
              defaultValue: "Space",
            },
            { name: "Axis", typeId: "string", defaultValue: "x" },
          ],
          "default:Axis": "y",
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        {
          id: "exec",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "value",
          sourceNodeId: "make",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(
      /export\s+(async\s+)?function\s+/g,
      "$1function ",
    );
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (
      ctx: unknown,
    ) => void;
    const values: unknown[] = [];
    onBeginPlay({
      formatValue: (value: unknown) => value,
      log: (_severity: string, _category: string, value: unknown) =>
        values.push(value),
    });
    expect(values).toEqual([
      { Scale: 1, Enabled: true, Key: "Space", Axis: "y" },
    ]);
    expect(
      validateGraphs([graph], { assetGuid: "a" }, { registry }).filter(
        (diagnostic) =>
          diagnostic.nodeId === "make" &&
          diagnostic.code === "pin.missing_input",
      ),
    ).toEqual([]);
  });

  it.each([undefined, { x: 0, y: 2, z: 3 }])("executes Make Transform with authored or default scale %j", (scale) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "struct.makeTransform", {
          "default:location": { x: 1, y: 2, z: 3 },
          "default:rotation": { pitch: 0, yaw: 0, roll: 0 },
          ...(scale ? { "default:scale": scale } : {}),
        }),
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
    expect(compiled.source).toContain("position:");
    expect(compiled.source).toContain("ctx.rotatorToQuat");
    expect(compiled.source).toContain("scale:");
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const begin = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void;
    const values: unknown[] = [];
    begin({ rotatorToQuat: () => ({ x: 0, y: 0, z: 0, w: 1 }), formatValue: (value: unknown) => value,
      log: (_severity: string, _category: string, value: unknown) => values.push(value) });
    expect(values).toEqual([{ position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: scale ?? { x: 1, y: 1, z: 1 } }]);
  });
});

describe("Set Structure Members", () => {
  const stats = { structGuid: "struct-stats", fields: statsFields };

  function loadModule(source: string): { run: (ctx: unknown) => void } {
    const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    return new Function(`${body}\nreturn { run };`)() as { run: (ctx: unknown) => void };
  }

  /** Make (Health 10, Label "Start") into Set Structure Members with `setProperties`, then logs Break's Health and Label. */
  function runSet(setProperties: Record<string, unknown>, wireLabel?: string): string[] {
    const registry = createDefaultNodeRegistry();
    const nodes = [
      node(registry, "entry", "flow.entry"),
      node(registry, "make", "struct.make", { ...stats, "default:Health": 10, "default:Label": "Start" }),
      node(registry, "set", "struct.setMembers", { ...stats, ...setProperties }),
      node(registry, "break", "struct.break", stats),
      node(registry, "health", "debug.log"),
      node(registry, "label", "debug.log"),
      ...(wireLabel === undefined ? [] : [node(registry, "text", "literal.makeString", { "default:in": wireLabel })]),
    ];
    const edges = [
      { id: "e1", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "health", targetPinId: "execIn" },
      { id: "e2", sourceNodeId: "health", sourcePinId: "execOut", targetNodeId: "label", targetPinId: "execIn" },
      { id: "e3", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "set", targetPinId: "in" },
      { id: "e4", sourceNodeId: "set", sourcePinId: "out", targetNodeId: "break", targetPinId: "in" },
      { id: "e5", sourceNodeId: "break", sourcePinId: "Health", targetNodeId: "health", targetPinId: "message" },
      { id: "e6", sourceNodeId: "break", sourcePinId: "Label", targetNodeId: "label", targetPinId: "message" },
      ...(wireLabel === undefined ? [] : [{ id: "e7", sourceNodeId: "text", sourcePinId: "out", targetNodeId: "set", targetPinId: "Label" }]),
    ];
    const graph: LogicGraph = { id: "g", kind: "event", nodes, edges };
    const logs: string[] = [];
    loadModule(compileGraph(graph, { assetGuid: "a", registry }).source).run({
      formatValue: (value: unknown) => String(value),
      log: (_s: string, _c: string, message: string) => logs.push(message),
    });
    return logs;
  }

  it.each([
    ["no field set: the value passes through unchanged", {}, undefined, ["10", "Start"]],
    ["a typed value replaces only its field", { "default:Health": 3 }, undefined, ["3", "Start"]],
    // A typed value equal to the type's default still sets the field: only an unset, unwired input leaves it.
    ["a typed default value replaces its field", { "default:Label": "" }, undefined, ["10", ""]],
    ["a wired value replaces its field", {}, "Wired", ["10", "Wired"]],
    ["typed and wired values together", { "default:Health": 0 }, "Wired", ["0", "Wired"]],
  ])("%s", (_case, setProperties, wireLabel, expected) => {
    expect(runSet(setProperties, wireLabel)).toEqual(expected);
  });

  it("types its pins from the Structure: the value in and out, and each field as an optional input", () => {
    const pins = createDefaultNodeRegistry().get("struct.setMembers")!.pins(stats);
    expect(pins.map((pin) => [pin.id, pin.direction, pin.type, pin.optional])).toEqual([
      ["in", "in", structRef("struct-stats"), false],
      ["Health", "in", INT, true],
      ["Label", "in", STRING, true],
      ["out", "out", structRef("struct-stats"), false],
    ]);
    expect(pins.some((pin) => pin.defaultValue !== undefined)).toBe(false);
  });

  it("gives a field missing from the incoming value its type's default", () => {
    const registry = createDefaultNodeRegistry();
    const older = { structGuid: "struct-stats", fields: [statsFields[0]!] };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "entry", "flow.entry"),
        node(registry, "make", "struct.make", { ...older, "default:Health": 4 }),
        node(registry, "set", "struct.setMembers", stats),
        node(registry, "break", "struct.break", stats),
        node(registry, "label", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "label", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "make", sourcePinId: "out", targetNodeId: "set", targetPinId: "in" },
        { id: "e3", sourceNodeId: "set", sourcePinId: "out", targetNodeId: "break", targetPinId: "in" },
        { id: "e4", sourceNodeId: "break", sourcePinId: "Label", targetNodeId: "label", targetPinId: "message" },
      ],
    };
    const logs: string[] = [];
    loadModule(compileGraph(graph, { assetGuid: "a", registry }).source).run({
      formatValue: (value: unknown) => JSON.stringify(value),
      log: (_s: string, _c: string, message: string) => logs.push(message),
    });
    expect(logs).toEqual(['""']);
  });
});
