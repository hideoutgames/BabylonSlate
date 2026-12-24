import { describe, expect, it } from "vitest";
import {
  BOOL,
  COLOR,
  FLOAT,
  INT,
  RESOLVING_WILDCARD,
  ROTATOR,
  STRING,
  TRANSFORM,
  VEC2,
  VEC3,
  VEC4,
  compileGraph,
  enumRef,
  pinTypeKey,
  resolveWildcardPinTypes,
  validateGraphs,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
  type PinType,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import {
  selectNodes,
  selectOptionPinId,
} from "./select";
import { enumMembersOf, enumValueOf } from "./enum";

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
  "default:index": "None",
};

describe("select nodes", () => {
  it("builds Select Bool with False/True options", () => {
    const pins = selectNodes.find((entry) => entry.id === "select.bool")!.pins({});
    expect(pins.map((pin) => pin.id)).toEqual([
      "index",
      "false",
      "true",
      "out",
    ]);
    expect(pins.find((pin) => pin.id === "index")?.type).toEqual(BOOL);
    expect(pins.find((pin) => pin.id === "false")?.type).toEqual(BOOL);
    expect(pins.find((pin) => pin.id === "out")?.type).toEqual(BOOL);
  });

  it("builds fixed typed Selects with a Bool Condition and False/True values", () => {
    const expected: Array<{ id: string; type: PinType; title: string }> = [
      { id: "select.int", type: INT, title: "Select Int" },
      { id: "select.float", type: FLOAT, title: "Select Float" },
      { id: "select.string", type: STRING, title: "Select String" },
      { id: "select.vec2", type: VEC2, title: "Select Vector2" },
      { id: "select.vec3", type: VEC3, title: "Select Vector3" },
      { id: "select.vec4", type: VEC4, title: "Select Vector4" },
      { id: "select.rotator", type: ROTATOR, title: "Select Rotator" },
      { id: "select.transform", type: TRANSFORM, title: "Select Transform" },
      { id: "select.color", type: COLOR, title: "Select Color" },
    ];
    for (const row of expected) {
      const def = selectNodes.find((entry) => entry.id === row.id)!;
      expect(def.title).toBe(row.title);
      const pins = def.pins({});
      expect(pins.map((pin) => pin.id)).toEqual([
        "index",
        "false",
        "true",
        "out",
      ]);
      expect(pins.find((pin) => pin.id === "index")?.type).toEqual(BOOL);
      expect(pins.find((pin) => pin.id === "false")?.type).toEqual(row.type);
      expect(pins.find((pin) => pin.id === "true")?.type).toEqual(row.type);
      expect(pins.find((pin) => pin.id === "out")?.type).toEqual(row.type);
    }
  });

  it("names the chooser Condition when it is a Bool, as Branch does, and Index when it is an Enum", () => {
    const chooser = (def: (typeof selectNodes)[number]) => def.pins(def.id === "enum.select" ? team : {}).find((pin) => pin.id === "index")!;
    for (const def of selectNodes) expect([def.id, chooser(def).name]).toEqual([def.id, chooser(def).type.kind === "bool" ? "Condition" : "Index"]);
  });

  it("builds enum Select with one enum index and shared resolving wildcard options", () => {
    const def = selectNodes.find((entry) => entry.id === "enum.select")!;
    expect(def.title).toBe("Select");
    const pins = def.pins(team);
    expect(pins.find((pin) => pin.id === "index")?.type).toEqual(
      enumRef("enum-team"),
    );
    expect(pins.map((pin) => pin.id)).toEqual([
      "index",
      selectOptionPinId("None"),
      selectOptionPinId("Red"),
      selectOptionPinId("Blue"),
      "out",
    ]);
    expect(pins.find((pin) => pin.id === selectOptionPinId("Red"))?.name).toBe("Red");
    const option = pins.find((pin) => pin.id === selectOptionPinId("None"))!;
    const out = pins.find((pin) => pin.id === "out")!;
    expect(option.type).toEqual(RESOLVING_WILDCARD);
    expect(out.type).toEqual(RESOLVING_WILDCARD);
    expect(option.type).toEqual(out.type);
    expect(option.optional).toBe(true);
    expect(pins.find((pin) => pin.id === selectOptionPinId("Red"))?.optional).toBe(
      true,
    );
    expect(pins.find((pin) => pin.id === "index")?.optional).toBeFalsy();
  });

  it("does not warn pin.missing_input for unconnected enum Select options", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: registry.get("flow.event.beginPlay")!.pins({}),
          properties: {},
        },
        node(registry, "sel", "enum.select", team),
        node(registry, "print", "debug.print", {}),
      ],
      edges: [
        {
          id: "e0",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "print",
          targetPinId: "execIn",
        },
        {
          id: "e1",
          sourceNodeId: "sel",
          sourcePinId: "out",
          targetNodeId: "print",
          targetPinId: "value",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" }, { registry });
    expect(diags.filter((d) => d.code === "pin.missing_input")).toEqual([]);
  });

  it("binds enum Select default index to the first member", () => {
    expect(enumValueOf({ ...team, value: undefined })).toBe("None");
    expect(enumMembersOf(team).map((member) => member.name)).toEqual([
      "None",
      "Red",
      "Blue",
    ]);
    const properties: Record<string, unknown> = { ...team };
    delete properties["default:index"];
    const pins = selectNodes.find((e) => e.id === "enum.select")!.pins(properties);
    expect(pins.some((pin) => pin.id === "index")).toBe(true);
  });

  it("resolves enum Select wildcards from a wired output consumer", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "sel", "enum.select", team),
        node(registry, "sink", "literal.makeFloat", {}),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "sel",
          sourcePinId: "out",
          targetNodeId: "sink",
          targetPinId: "in",
        },
      ],
    };
    const resolved = resolveWildcardPinTypes(graph);
    expect(resolved.resolved.get(pinTypeKey("sel", "out"))).toEqual(FLOAT);
    expect(
      resolved.resolved.get(pinTypeKey("sel", selectOptionPinId("Red"))),
    ).toEqual(FLOAT);
  });

  it("resolves enum Select option/output wildcards from a wired option", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "sel", "enum.select", team),
        node(registry, "lit", "literal.makeFloat", { "default:in": 1.5 }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "lit",
          sourcePinId: "out",
          targetNodeId: "sel",
          targetPinId: selectOptionPinId("Red"),
        },
      ],
    };
    const resolved = resolveWildcardPinTypes(graph);
    expect(resolved.resolved.get(pinTypeKey("sel", selectOptionPinId("None")))).toEqual(
      FLOAT,
    );
    expect(resolved.resolved.get(pinTypeKey("sel", "out"))).toEqual(FLOAT);
  });

  it("compiles fixed Select and runs enum Select with one Index read", () => {
    const registry = createDefaultNodeRegistry();
    const boolGraph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "sel", "select.bool", {
          "default:index": true,
          "default:false": false,
          "default:true": true,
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
          sourceNodeId: "sel",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const boolCompiled = compileGraph(boolGraph, { assetGuid: "a", registry });
    expect(boolCompiled.source).toMatch(/\?/);

    const enumGraph: LogicGraph = {
      id: "g2",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "team", "variables.get", {
          variableName: "Team",
          typeId: "enum",
          typeClassId: "enum-team",
          implicitSelf: true,
        }),
        node(registry, "sel", "enum.select", {
          ...team,
          [`default:${selectOptionPinId("None")}`]: "none",
          [`default:${selectOptionPinId("Red")}`]: "red",
          [`default:${selectOptionPinId("Blue")}`]: "blue",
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
          sourceNodeId: "sel",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
        {
          id: "e3",
          sourceNodeId: "team",
          sourcePinId: "value",
          targetNodeId: "sel",
          targetPinId: "index",
        },
      ],
    };
    const body = compileGraph(enumGraph, { assetGuid: "a", registry }).source
      .replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (
      ctx: unknown,
    ) => void;
    // A non-member Index, including the unset "", selects the first member.
    const indexes = ["Blue", "Red", "None", "Green", ""];
    const logged: unknown[] = [];
    let reads = 0;
    for (const index of indexes) {
      onBeginPlay({
        getVariable: () => {
          reads += 1;
          return index;
        },
        formatValue: (value: unknown) => value,
        log: (_severity: unknown, _category: unknown, message: unknown) => {
          logged.push(message);
        },
      });
    }
    expect(logged).toEqual(["blue", "red", "none", "none", "none"]);
    expect(reads).toBe(indexes.length);
  });
});
