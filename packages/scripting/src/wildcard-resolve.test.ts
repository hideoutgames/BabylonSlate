import { describe, expect, it } from "vitest";
import {
  pinTypeKey,
  resolveWildcardPinTypes,
  type WildcardGraph,
} from "./wildcard-resolve";
import {
  BOXED_WILDCARD,
  EXEC,
  FLOAT,
  INT,
  RESOLVING_WILDCARD,
  STRING,
  arrayOf,
  mapOf,
  pinTypeEquals,
  type PinType,
} from "./types";

const T = RESOLVING_WILDCARD;
const K: PinType = { kind: "resolvingWildcard", group: "K" };
const V: PinType = { kind: "resolvingWildcard", group: "V" };

function typeAt(
  map: Map<string, PinType>,
  nodeId: string,
  pinId: string,
): PinType {
  const type = map.get(pinTypeKey(nodeId, pinId));
  expect(type, `${nodeId}.${pinId}`).toBeDefined();
  return type!;
}

function arrayGetGraph(edges: WildcardGraph["edges"]): WildcardGraph {
  return {
    nodes: [
      {
        id: "src",
        pins: [{ id: "out", type: arrayOf(FLOAT) }],
      },
      {
        id: "get",
        pins: [
          { id: "array", type: arrayOf(T) },
          { id: "index", type: INT },
          { id: "out", type: T },
        ],
      },
    ],
    edges,
  };
}

function appendGraph(edges: WildcardGraph["edges"]): WildcardGraph {
  return {
    nodes: [
      { id: "itemSrc", pins: [{ id: "out", type: FLOAT }] },
      { id: "arraySrc", pins: [{ id: "out", type: arrayOf(STRING) }] },
      {
        id: "append",
        pins: [
          { id: "array", type: arrayOf(T) },
          { id: "item", type: T },
          { id: "out", type: arrayOf(T) },
        ],
      },
    ],
    edges,
  };
}

describe("resolveWildcardPinTypes", () => {
  it("leaves unconnected resolving pins as resolvingWildcard", () => {
    const result = resolveWildcardPinTypes(arrayGetGraph([]));
    expect(typeAt(result.resolved, "get", "array")).toEqual(arrayOf(T));
    expect(typeAt(result.resolved, "get", "out")).toEqual(T);
    expect(typeAt(result.display, "get", "out")).toEqual(T);
    expect(result.conflicts).toEqual([]);
  });

  it("binds T from array<float> on Get Array Item and recolors out as float", () => {
    const result = resolveWildcardPinTypes(
      arrayGetGraph([
        {
          sourceNodeId: "src",
          sourcePinId: "out",
          targetNodeId: "get",
          targetPinId: "array",
        },
      ]),
    );
    expect(typeAt(result.resolved, "get", "array")).toEqual(arrayOf(FLOAT));
    expect(typeAt(result.resolved, "get", "out")).toEqual(FLOAT);
    expect(typeAt(result.display, "get", "array")).toEqual(arrayOf(FLOAT));
    expect(typeAt(result.display, "get", "out")).toEqual(FLOAT);
    expect(result.conflicts).toEqual([]);
  });

  it("binds T from a concrete item on Append so array pins become array<T>", () => {
    const result = resolveWildcardPinTypes(
      appendGraph([
        {
          sourceNodeId: "itemSrc",
          sourcePinId: "out",
          targetNodeId: "append",
          targetPinId: "item",
        },
      ]),
    );
    expect(typeAt(result.resolved, "append", "item")).toEqual(FLOAT);
    expect(typeAt(result.resolved, "append", "array")).toEqual(arrayOf(FLOAT));
    expect(typeAt(result.resolved, "append", "out")).toEqual(arrayOf(FLOAT));
    expect(result.conflicts).toEqual([]);
  });

  it("restores unbound T when the connecting edge is gone", () => {
    const connected = resolveWildcardPinTypes(
      arrayGetGraph([
        {
          sourceNodeId: "src",
          sourcePinId: "out",
          targetNodeId: "get",
          targetPinId: "array",
        },
      ]),
    );
    expect(typeAt(connected.resolved, "get", "out")).toEqual(FLOAT);

    const disconnected = resolveWildcardPinTypes(arrayGetGraph([]));
    expect(typeAt(disconnected.resolved, "get", "out")).toEqual(T);
    expect(typeAt(disconnected.display, "get", "out")).toEqual(T);
  });

  it("does not bind T when two incompatible concretes share a group", () => {
    const result = resolveWildcardPinTypes(
      appendGraph([
        {
          sourceNodeId: "itemSrc",
          sourcePinId: "out",
          targetNodeId: "append",
          targetPinId: "item",
        },
        {
          sourceNodeId: "arraySrc",
          sourcePinId: "out",
          targetNodeId: "append",
          targetPinId: "array",
        },
      ]),
    );
    expect(typeAt(result.resolved, "append", "item")).toEqual(T);
    expect(typeAt(result.resolved, "append", "array")).toEqual(arrayOf(T));
    expect(typeAt(result.resolved, "append", "out")).toEqual(arrayOf(T));
    expect(result.conflicts.length).toBeGreaterThan(0);
    expect(result.conflicts[0]?.nodeId).toBe("append");
  });

  it("names both types in a conflict, so two asset types read apart", () => {
    const result = resolveWildcardPinTypes({
      nodes: [
        { id: "texture", pins: [{ id: "out", type: { kind: "assetRef", assetType: "Texture" } }] },
        { id: "sprite", pins: [{ id: "out", type: arrayOf({ kind: "assetRef", assetType: "Sprite" }) }] },
        { id: "append", pins: [{ id: "array", type: arrayOf(T) }, { id: "item", type: T }, { id: "out", type: arrayOf(T) }] },
      ],
      edges: [
        { sourceNodeId: "texture", sourcePinId: "out", targetNodeId: "append", targetPinId: "item" },
        { sourceNodeId: "sprite", sourcePinId: "out", targetNodeId: "append", targetPinId: "array" },
      ],
    });
    expect(result.conflicts.map((conflict) => conflict.message)).toEqual([
      "Incompatible wildcard resolution: Texture vs Sprite",
    ]);
  });

  it("binds a parent class for it and its subclass in either edge order, and judges classes only with a hierarchy", () => {
    const actor: PinType = { kind: "objectRef", classId: "Actor" }, goblin: PinType = { kind: "objectRef", classId: "Goblin" };
    const graph = (array: PinType, item: PinType, itemFirst: boolean): WildcardGraph => {
      const edges = [
        { sourceNodeId: "array", sourcePinId: "out", targetNodeId: "append", targetPinId: "array" },
        { sourceNodeId: "item", sourcePinId: "out", targetNodeId: "append", targetPinId: "item" },
      ];
      return {
        nodes: [
          { id: "array", pins: [{ id: "out", type: arrayOf(array) }] }, { id: "item", pins: [{ id: "out", type: item }] },
          { id: "append", pins: [{ id: "array", type: arrayOf(T) }, { id: "item", type: T }] },
        ],
        edges: itemFirst ? edges.reverse() : edges,
      };
    };
    const hierarchy = { isSubclassOf: (child: string, parent: string) => child === parent || (child === "Goblin" && parent === "Actor") };
    for (const itemFirst of [false, true]) {
      const result = resolveWildcardPinTypes(graph(actor, goblin, itemFirst), hierarchy);
      expect(result.conflicts).toEqual([]);
      expect(typeAt(result.resolved, "append", "array")).toEqual(arrayOf(actor));
    }
    const door: PinType = { kind: "objectRef", classId: "Door" };
    expect(resolveWildcardPinTypes(graph(door, goblin, false), hierarchy).conflicts.map((conflict) => conflict.message))
      .toEqual(["Incompatible wildcard resolution: Door vs Goblin"]);
    expect(resolveWildcardPinTypes(graph(door, goblin, false)).conflicts).toEqual([]);
  });

  it("binds the parent among three classes in every edge order, and resolves what a conflicting group fed without it", () => {
    const object = (classId: string): PinType => ({ kind: "objectRef", classId });
    const hierarchy = { isSubclassOf: (child: string, parent: string) => child === parent || (parent === "Monster" && (child === "Goblin" || child === "Orc")) };
    // Make Array of three objects, whose output a Get Array Item reads.
    const graph = (order: string[]): WildcardGraph => ({
      nodes: [
        ...order.map((classId, index) => ({ id: `source${index}`, pins: [{ id: "out", type: object(classId) }] })),
        { id: "make", pins: [...order.map((_classId, index) => ({ id: `item${index}`, type: T })), { id: "out", type: arrayOf(T) }] },
        { id: "get", pins: [{ id: "array", type: arrayOf(T) }, { id: "out", type: T }] },
      ],
      edges: [
        { sourceNodeId: "make", sourcePinId: "out", targetNodeId: "get", targetPinId: "array" },
        ...order.map((_classId, index) => ({ sourceNodeId: `source${index}`, sourcePinId: "out", targetNodeId: "make", targetPinId: `item${index}` })),
      ],
    });
    for (const order of [["Goblin", "Orc", "Monster"], ["Goblin", "Monster", "Orc"], ["Monster", "Goblin", "Orc"], ["Orc", "Goblin", "Monster"]]) {
      const result = resolveWildcardPinTypes(graph(order), hierarchy);
      expect(result.conflicts).toEqual([]);
      expect(typeAt(result.resolved, "get", "out")).toEqual(object("Monster"));
    }
    const mixed = resolveWildcardPinTypes(graph(["Goblin", "Orc", "Door"]), hierarchy);
    expect(mixed.conflicts.map(({ nodeId, pinId, message }) => [nodeId, pinId, message])).toEqual([["make", "item1", "Incompatible wildcard resolution: Goblin vs Orc"]]);
    expect(typeAt(mixed.resolved, "get", "out")).toEqual(T);
  });

  it("propagates T from Get Array Item out into Append item", () => {
    const result = resolveWildcardPinTypes({
      nodes: [
        { id: "src", pins: [{ id: "out", type: arrayOf(FLOAT) }] },
        {
          id: "get",
          pins: [
            { id: "array", type: arrayOf(T) },
            { id: "out", type: T },
          ],
        },
        {
          id: "append",
          pins: [
            { id: "array", type: arrayOf(T) },
            { id: "item", type: T },
            { id: "out", type: arrayOf(T) },
          ],
        },
      ],
      edges: [
        {
          sourceNodeId: "src",
          sourcePinId: "out",
          targetNodeId: "get",
          targetPinId: "array",
        },
        {
          sourceNodeId: "get",
          sourcePinId: "out",
          targetNodeId: "append",
          targetPinId: "item",
        },
      ],
    });
    expect(typeAt(result.resolved, "get", "out")).toEqual(FLOAT);
    expect(typeAt(result.resolved, "append", "item")).toEqual(FLOAT);
    expect(typeAt(result.resolved, "append", "out")).toEqual(arrayOf(FLOAT));
    expect(result.conflicts).toEqual([]);
  });

  it("keeps boxedWildcard resolved type but displays the connected peer type", () => {
    const result = resolveWildcardPinTypes({
      nodes: [
        { id: "src", pins: [{ id: "out", type: FLOAT }] },
        { id: "print", pins: [{ id: "value", type: BOXED_WILDCARD }] },
      ],
      edges: [
        {
          sourceNodeId: "src",
          sourcePinId: "out",
          targetNodeId: "print",
          targetPinId: "value",
        },
      ],
    });
    expect(typeAt(result.resolved, "print", "value")).toEqual(BOXED_WILDCARD);
    expect(typeAt(result.display, "print", "value")).toEqual(FLOAT);
    expect(result.conflicts).toEqual([]);
  });

  it("binds Float for Int and Float wires in either edge order without conflict", () => {
    const floatEdge = {
      sourceNodeId: "floatSrc",
      sourcePinId: "out",
      targetNodeId: "select",
      targetPinId: "a",
    };
    const intEdge = {
      sourceNodeId: "intSrc",
      sourcePinId: "out",
      targetNodeId: "select",
      targetPinId: "b",
    };
    for (const edges of [[floatEdge, intEdge], [intEdge, floatEdge]]) {
      const result = resolveWildcardPinTypes({
        nodes: [
          { id: "floatSrc", pins: [{ id: "out", type: FLOAT }] },
          { id: "intSrc", pins: [{ id: "out", type: INT }] },
          {
            id: "select",
            pins: [
              { id: "a", type: T },
              { id: "b", type: T },
              { id: "out", type: T },
            ],
          },
        ],
        edges,
      });
      expect(typeAt(result.resolved, "select", "a")).toEqual(FLOAT);
      expect(typeAt(result.resolved, "select", "b")).toEqual(FLOAT);
      expect(typeAt(result.resolved, "select", "out")).toEqual(FLOAT);
      expect(result.conflicts).toEqual([]);
    }
  });

  it("resolves a long wildcard chain whose wires are stored downstream-first", () => {
    const length = 100;
    const nodes: WildcardGraph["nodes"] = [{ id: "src", pins: [{ id: "out", type: STRING }] }];
    const edges: WildcardGraph["edges"] = [];
    for (let i = 0; i < length; i++) {
      nodes.push({ id: `n${i}`, pins: [{ id: "in", type: T }, { id: "out", type: T }] });
      edges.unshift({
        sourceNodeId: i === 0 ? "src" : `n${i - 1}`,
        sourcePinId: "out",
        targetNodeId: `n${i}`,
        targetPinId: "in",
      });
    }
    const result = resolveWildcardPinTypes({ nodes, edges });
    expect(typeAt(result.resolved, `n${length - 1}`, "out")).toEqual(STRING);
    expect(result.conflicts).toEqual([]);
  });

  it("keeps independent groups K and V on the same node", () => {
    const result = resolveWildcardPinTypes({
      nodes: [
        {
          id: "src",
          pins: [{ id: "out", type: mapOf(STRING, FLOAT) }],
        },
        {
          id: "find",
          pins: [
            { id: "map", type: mapOf(K, V) },
            { id: "key", type: K },
            { id: "value", type: V },
          ],
        },
      ],
      edges: [
        {
          sourceNodeId: "src",
          sourcePinId: "out",
          targetNodeId: "find",
          targetPinId: "map",
        },
      ],
    });
    expect(pinTypeEquals(typeAt(result.resolved, "find", "key"), STRING)).toBe(
      true,
    );
    expect(pinTypeEquals(typeAt(result.resolved, "find", "value"), FLOAT)).toBe(
      true,
    );
    expect(typeAt(result.resolved, "find", "map")).toEqual(mapOf(STRING, FLOAT));
  });

  it("binds For Each Element to T from a typed array Get Variable", () => {
    const result = resolveWildcardPinTypes({
      nodes: [
        { id: "get", pins: [{ id: "out", type: arrayOf(FLOAT) }] },
        {
          id: "foreach",
          pins: [
            { id: "array", type: arrayOf(T) },
            { id: "element", type: T },
          ],
        },
      ],
      edges: [
        {
          sourceNodeId: "get",
          sourcePinId: "out",
          targetNodeId: "foreach",
          targetPinId: "array",
        },
      ],
    });
    expect(typeAt(result.resolved, "foreach", "array")).toEqual(arrayOf(FLOAT));
    expect(typeAt(result.resolved, "foreach", "element")).toEqual(FLOAT);
    expect(typeAt(result.display, "foreach", "element")).toEqual(FLOAT);
    expect(result.conflicts).toEqual([]);
  });

  it("binds For Each Map Key and Value from a typed map Get Variable", () => {
    const result = resolveWildcardPinTypes({
      nodes: [
        { id: "get", pins: [{ id: "out", type: mapOf(STRING, FLOAT) }] },
        {
          id: "foreach",
          pins: [
            { id: "map", type: mapOf(K, V) },
            { id: "key", type: K },
            { id: "value", type: V },
          ],
        },
      ],
      edges: [
        {
          sourceNodeId: "get",
          sourcePinId: "out",
          targetNodeId: "foreach",
          targetPinId: "map",
        },
      ],
    });
    expect(pinTypeEquals(typeAt(result.resolved, "foreach", "key"), STRING)).toBe(
      true,
    );
    expect(pinTypeEquals(typeAt(result.resolved, "foreach", "value"), FLOAT)).toBe(
      true,
    );
    expect(typeAt(result.display, "foreach", "key")).toEqual(STRING);
    expect(typeAt(result.display, "foreach", "value")).toEqual(FLOAT);
    expect(typeAt(result.resolved, "foreach", "map")).toEqual(
      mapOf(STRING, FLOAT),
    );
    expect(result.conflicts).toEqual([]);
  });
});

describe("resolveWildcardPinTypes on Reroute knots", () => {
  const knot = (id: string) => ({ id, pins: [{ id: "in", type: T }, { id: "out", type: T }] });
  const wire = (from: string, to: string) => {
    const [sourceNodeId, sourcePinId] = from.split(".") as [string, string];
    const [targetNodeId, targetPinId] = to.split(".") as [string, string];
    return { sourceNodeId, sourcePinId, targetNodeId, targetPinId };
  };
  const nodes = [
    { id: "event", pins: [{ id: "then", type: EXEC }] },
    { id: "print", pins: [{ id: "execIn", type: EXEC }, { id: "value", type: FLOAT }] },
    { id: "number", pins: [{ id: "value", type: FLOAT }] },
    knot("k1"),
    knot("k2"),
    knot("k3"),
  ];
  const kinds = (graph: WildcardGraph, ...pins: string[]) => {
    const result = resolveWildcardPinTypes(graph);
    return pins.map((entry) => {
      const [nodeId, pinId] = entry.split(".") as [string, string];
      return typeAt(result.resolved, nodeId, pinId).kind;
    });
  };

  it("binds to exec from an exec output", () => {
    expect(kinds({ nodes, edges: [wire("event.then", "k1.in")] }, "k1.in", "k1.out")).toEqual(["exec", "exec"]);
  });

  it("binds to the data type of a data output", () => {
    expect(kinds({ nodes, edges: [wire("number.value", "k1.in")] }, "k1.in", "k1.out")).toEqual(["float", "float"]);
  });

  it("takes the type of an exec or data input that only its output feeds", () => {
    expect(kinds({ nodes, edges: [wire("k1.out", "print.execIn")] }, "k1.in", "k1.out")).toEqual(["exec", "exec"]);
    expect(kinds({ nodes, edges: [wire("k1.out", "print.value")] }, "k1.in", "k1.out")).toEqual(["float", "float"]);
  });

  it("carries the type through a chain of knots in both directions", () => {
    const chain = [wire("k1.out", "k2.in"), wire("k2.out", "k3.in")];
    expect(kinds({ nodes, edges: [...chain, wire("event.then", "k1.in")] }, "k1.out", "k2.out", "k3.out"))
      .toEqual(["exec", "exec", "exec"]);
    expect(kinds({ nodes, edges: [...chain, wire("k3.out", "print.value")] }, "k1.in", "k2.in", "k3.in"))
      .toEqual(["float", "float", "float"]);
  });

  it("returns to a wildcard when unwired", () => {
    expect(kinds({ nodes, edges: [] }, "k1.in", "k1.out")).toEqual(["resolvingWildcard", "resolvingWildcard"]);
  });

  it("reports a conflict when one knot chain joins an exec output to a data input", () => {
    const result = resolveWildcardPinTypes({
      nodes,
      edges: [wire("event.then", "k1.in"), wire("k1.out", "k2.in"), wire("k2.out", "print.value")],
    });
    expect(result.conflicts).toEqual([{
      nodeId: "k2", pinId: "out", relatedNodeId: "print", relatedPinId: "value",
      message: "Cannot connect an Exec pin to a Float pin.",
    }]);
    const reverse = resolveWildcardPinTypes({ nodes, edges: [wire("number.value", "k1.in"), wire("k1.out", "print.execIn")] });
    expect(reverse.conflicts).toEqual([{
      nodeId: "k1", pinId: "out", relatedNodeId: "print", relatedPinId: "execIn",
      message: "Cannot connect a Float pin to an Exec pin.",
    }]);
  });

  it("takes the type of what feeds it over the type of what it feeds, in either wiring order", () => {
    const fed = [
      { id: "number", pins: [{ id: "value", type: FLOAT }] },
      knot("k1"),
      { id: "move", pins: [{ id: "offset", type: { kind: "vec3" } as PinType }] },
    ];
    const into = wire("number.value", "k1.in");
    const out = wire("k1.out", "move.offset");
    for (const edges of [[into, out], [out, into]]) {
      const result = resolveWildcardPinTypes({ nodes: fed, edges });
      expect(typeAt(result.resolved, "k1", "in")).toEqual(FLOAT);
      expect(typeAt(result.display, "k1", "out")).toEqual(FLOAT);
      expect(result.conflicts).toEqual([]);
    }
    // With nothing feeding it, it still takes the type of what it feeds.
    expect(typeAt(resolveWildcardPinTypes({ nodes: fed, edges: [out] }).display, "k1", "in")).toEqual({ kind: "vec3" });
  });
});
