import { describe, expect, it } from "vitest";
import type { OrientedConnection } from "./graph-connect";
import { findProximityConnections as findSuggestions, pinBox, pinBoxWithinReach, type ProximityPin } from "./graph-proximity";

const source: ProximityPin = {
  nodeId: "source",
  pinId: "value",
  direction: "out",
  x: 0,
  y: 0,
};
const target: ProximityPin = {
  nodeId: "target",
  pinId: "input",
  direction: "in",
  x: 30,
  y: 40,
};
const expectedConnection: OrientedConnection = {
  source: "source",
  sourceHandle: "value",
  target: "target",
  targetHandle: "input",
};
/** The suggested wires alone, for the cases that are not about replacement. */
function findProximityConnections(options: Parameters<typeof findSuggestions>[0]): OrientedConnection[] {
  return findSuggestions(options).map(({ connection }) => connection);
}

const defaults = {
  pins: [source, target],
  edges: [],
  movingNodeIds: new Set(["source"]),
  maxDistance: 50,
  isValidConnection: () => true,
};

describe("findProximityConnections", () => {
  it.each(["source", "target"])(
    "orients the connection when %s moves and includes the exact distance boundary",
    (movingNodeId) => {
      expect(
        findProximityConnections({
          ...defaults,
          movingNodeIds: new Set([movingNodeId]),
        }),
      ).toEqual([expectedConnection]);
      expect(
        findProximityConnections({
          ...defaults,
          movingNodeIds: new Set([movingNodeId]),
          maxDistance: 49.9,
        }),
      ).toEqual([]);
    },
  );

  it("rejects backwards wires and unmeasured handles", () => {
    for (const position of [
      { x: -1, y: 0 },
      { x: Number.NaN, y: 0 },
      { x: 0, y: Number.POSITIVE_INFINITY },
    ]) {
      expect(
        findProximityConnections({
          ...defaults,
          pins: [source, { ...target, ...position }],
        }),
      ).toEqual([]);
    }
  });

  describe("pins that already have wires", () => {
    const exclusiveInput = () => ({ source: false, target: true });
    const exclusiveOutput = () => ({ source: true, target: false });
    const intoTarget = { id: "into-target", source: "other", sourceHandle: "out", target: "target", targetHandle: "input" };
    const fromSource = { id: "from-source", source: "source", sourceHandle: "value", target: "other", targetHandle: "in" };

    it.each([
      { name: "a pin that takes several wires gains one", edges: [intoTarget, fromSource], replacesEnds: () => ({ source: false, target: false }), replaces: [] },
      { name: "an exclusive input swaps its wire", edges: [intoTarget, fromSource], replacesEnds: exclusiveInput, replaces: [intoTarget] },
      { name: "an exclusive output swaps its wire", edges: [intoTarget, fromSource], replacesEnds: exclusiveOutput, replaces: [fromSource] },
      { name: "both exclusive ends swap theirs", edges: [intoTarget, fromSource], replacesEnds: () => ({ source: true, target: true }), replaces: [fromSource, intoTarget] },
      // Endpoint matching follows the stored orientation, as manual wiring does.
      { name: "an input-first wire is not on the output", edges: [{ ...fromSource, source: "other", sourceHandle: "out", target: "source", targetHandle: "value" }], replacesEnds: exclusiveOutput, replaces: [] },
    ])("$name", ({ edges, replacesEnds, replaces }) => {
      expect(findSuggestions({ ...defaults, edges, replacesEnds })).toEqual([
        { connection: expectedConnection, distance: 50, replaces },
      ]);
    });

    it("never suggests a pair that is already wired", () => {
      expect(findSuggestions({ ...defaults, edges: [{ id: "wired", ...expectedConnection }], replacesEnds: exclusiveInput })).toEqual([]);
    });

    it("never replaces a wire inside the moving selection", () => {
      const options = {
        ...defaults,
        pins: [source, target, { nodeId: "peer", pinId: "in", direction: "in" as const, x: 500, y: 0 }],
        movingNodeIds: new Set(["source", "peer"]),
        edges: [{ id: "inside", source: "source", sourceHandle: "value", target: "peer", targetHandle: "in" }],
      };
      expect(findSuggestions({ ...options, replacesEnds: exclusiveOutput })).toEqual([]);
      // A pin that keeps its wires still gains one.
      expect(findProximityConnections(options)).toEqual([expectedConnection]);
    });

    // The moving output is wired to `held`, 40 away; `target` competes from 50, 40 or 20 away.
    const held = { id: "held-wire", source: "source", sourceHandle: "value", target: "held", targetHandle: "input" };
    it.each([
      { name: "a farther pin leaves the wire in range alone", at: { x: 30, y: 40 }, expected: [] },
      { name: "an equally near pin leaves it alone", at: { x: 0, y: 40 }, expected: [] },
      {
        name: "a strictly nearer pin replaces it",
        at: { x: 20, y: 0 },
        expected: [{ connection: expectedConnection, distance: 20, replaces: [held] }],
      },
    ])("$name", ({ at, expected }) => {
      expect(
        findSuggestions({
          ...defaults,
          pins: [source, { ...target, ...at }, { ...target, nodeId: "held", x: 40, y: 0 }],
          edges: [held],
          replacesEnds: exclusiveOutput,
        }),
      ).toEqual(expected);
    });

    // Only a replacement is held back by a wire in range: a pin that takes another wire gains one.
    const at = (nodeId: string, pinId: string, direction: "in" | "out", x: number): ProximityPin => ({ nodeId, pinId, direction, x, y: 0 });
    const link = (from: string, fromPin: string, to: string, toPin: string) => ({
      id: `${from}-${to}`,
      source: from,
      sourceHandle: fromPin,
      target: to,
      targetHandle: toPin,
    });
    const aToN = link("A", "then", "N", "execIn");
    const bToC = link("B", "then", "C", "execIn");
    const bToM = link("B", "then", "M", "execIn");
    it.each([
      {
        name: "a fan-out output wired to one moving input gains a wire to another",
        pins: [at("A", "out", "out", 0), at("N", "in1", "in", 10), at("N", "in2", "in", 20)],
        edges: [link("A", "out", "N", "in1")],
        moving: ["N"],
        replacesEnds: exclusiveInput,
        expected: [{ connection: { source: "A", sourceHandle: "out", target: "N", targetHandle: "in2" }, distance: 20, replaces: [] }],
      },
      {
        name: "a fan-in exec input wired from a nearer output gains a farther one",
        pins: [at("B", "then", "out", 0), at("A", "then", "out", 10), at("N", "execIn", "in", 40)],
        edges: [aToN],
        moving: ["N"],
        replacesEnds: () => ({ source: false, target: false }),
        expected: [{ connection: { source: "B", sourceHandle: "then", target: "N", targetHandle: "execIn" }, distance: 40, replaces: [] }],
      },
      {
        name: "a single-wire exec output swaps its wire between stationary nodes",
        pins: [at("B", "then", "out", 0), at("A", "then", "out", 10), at("N", "execIn", "in", 40), at("C", "execIn", "in", 60)],
        edges: [aToN, bToC],
        moving: ["N"],
        replacesEnds: exclusiveOutput,
        expected: [{ connection: { source: "B", sourceHandle: "then", target: "N", targetHandle: "execIn" }, distance: 40, replaces: [bToC] }],
      },
      {
        name: "a single-wire exec output keeps a nearer wire to a moving pin in range",
        pins: [at("B", "then", "out", 0), at("A", "then", "out", 10), at("N", "execIn", "in", 40), at("M", "execIn", "in", 5)],
        edges: [aToN, bToM],
        moving: ["N", "M"],
        replacesEnds: exclusiveOutput,
        expected: [],
      },
    ])("$name", ({ pins, edges, moving, replacesEnds, expected }) => {
      expect(findSuggestions({ ...defaults, pins, edges, movingNodeIds: new Set(moving), replacesEnds })).toEqual(expected);
    });

    it("lets a wire whose other pin is out of range be replaced", () => {
      const held = { id: "held-wire", source: "source", sourceHandle: "value", target: "held", targetHandle: "input" };
      expect(
        findSuggestions({
          ...defaults,
          pins: [source, target, { ...target, nodeId: "held", x: 60, y: 0 }],
          edges: [held],
          replacesEnds: exclusiveOutput,
        }),
      ).toEqual([{ connection: expectedConnection, distance: 50, replaces: [held] }]);
    });

    it("keeps the nearer of two suggestions that would replace each other's wire", () => {
      expect(
        findSuggestions({
          ...defaults,
          pins: [source, { ...source, nodeId: "second", y: 20 }, target],
          movingNodeIds: new Set(["source", "second"]),
          edges: [intoTarget],
          replacesEnds: exclusiveInput,
        }),
      ).toEqual([
        {
          connection: { ...expectedConnection, source: "second" },
          distance: Math.hypot(30, 20),
          replaces: [intoTarget],
        },
      ]);
    });
  });

  it("only connects across the moving selection boundary", () => {
    for (const movingNodeIds of [
      new Set<string>(),
      new Set(["other"]),
      new Set(["source", "target"]),
    ]) {
      expect(
        findProximityConnections({ ...defaults, movingNodeIds }),
      ).toEqual([]);
    }
    expect(
      findProximityConnections({
        ...defaults,
        pins: [source, { ...target, nodeId: "source" }],
      }),
    ).toEqual([]);
  });

  it("reserves each endpoint for its nearest valid match", () => {
    expect(
      findProximityConnections({
        ...defaults,
        pins: [
          source,
          { ...source, pinId: "second", y: 40 },
          { ...target, pinId: "near", x: 10, y: 0 },
          { ...target, pinId: "far", x: 10, y: 40 },
          { ...target, pinId: "incompatible", x: 1, y: 0 },
        ],
        isValidConnection: (connection) =>
          connection.targetHandle !== "incompatible",
      }),
    ).toEqual([
      { ...expectedConnection, sourceHandle: "second", targetHandle: "far" },
      { ...expectedConnection, targetHandle: "near" },
    ]);
  });

  it("breaks equal-distance ties consistently regardless of pin order", () => {
    const pins = [
      source,
      { ...source, nodeId: "second-source" },
      target,
      { ...target, nodeId: "second-target" },
    ];
    const options = {
      ...defaults,
      movingNodeIds: new Set(["source", "second-source"]),
    };
    const expected = [
      {
        source: "second-source",
        sourceHandle: "value",
        target: "second-target",
        targetHandle: "input",
      },
      expectedConnection,
    ];
    expect(findProximityConnections({ ...options, pins })).toEqual(expected);
    expect(
      findProximityConnections({ ...options, pins: [...pins].reverse() }),
    ).toEqual(expected);
  });

  it("uses the resolved handles for matching and compatibility", () => {
    expect(
      findProximityConnections({
        ...defaults,
        pins: [source, target, { ...target, pinId: "resolved", y: 0 }],
        resolveConnection: (connection) => ({
          ...connection,
          targetHandle: "resolved",
        }),
        isValidConnection: (connection) => connection.targetHandle === "resolved",
      }),
    ).toEqual([{ ...expectedConnection, targetHandle: "resolved" }]);
  });

  it("rechecks resolved pin availability, direction, selection, and distance", () => {
    const pins = [
      source,
      target,
      { ...target, pinId: "far", x: 100 },
      { ...target, pinId: "backwards", x: -10 },
      { ...target, pinId: "wrong-direction", direction: "out" as const },
      { ...target, nodeId: "also-moving" },
    ];
    const resolutions: Array<OrientedConnection | null> = [
      null,
      { ...expectedConnection, targetHandle: "missing" },
      { ...expectedConnection, targetHandle: "far" },
      { ...expectedConnection, targetHandle: "backwards" },
      { ...expectedConnection, targetHandle: "wrong-direction" },
      { ...expectedConnection, target: "also-moving" },
      { ...expectedConnection, target: "source", targetHandle: "value" },
    ];
    for (const resolution of resolutions) {
      expect(
        findProximityConnections({
          ...defaults,
          pins,
          movingNodeIds: new Set(["source", "also-moving"]),
          resolveConnection: () => resolution,
        }),
      ).toEqual([]);
    }
    expect(
      findProximityConnections({
        ...defaults,
        resolveConnection: (connection) => connection,
        isValidConnection: () => false,
      }),
    ).toEqual([]);
  });
});

describe("pinBoxWithinReach", () => {
  it("leaves out only nodes whose pins could join no suggestion", () => {
    let seed = 11;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let trial = 0; trial < 40; trial++) {
      // Nodes of a few pins each; the first two move. Pins sit on both sides of each node.
      const nodes = Array.from({ length: 30 }, (_, index) => {
        const x = random() * 2000;
        const y = random() * 1200;
        return Array.from({ length: 4 }, (_, pin): ProximityPin => ({
          nodeId: `n${index}`,
          pinId: `p${pin}`,
          direction: pin % 2 === 0 ? "in" : "out",
          x: x + (pin % 2 === 0 ? 0 : 240),
          y: y + 40 * pin,
        }));
      });
      const movingNodeIds = new Set(["n0", "n1"]);
      const maxDistance = 20 + random() * 300;
      // Wires from the moving nodes hold their pins or are replaced, by distance.
      const edges = Array.from({ length: 6 }, (_, index) => ({
        id: `w${index}`,
        source: `n${index % 2}`,
        sourceHandle: index % 4 < 2 ? "p1" : "p3",
        target: `n${2 + Math.floor(random() * 28)}`,
        targetHandle: random() < 0.5 ? "p0" : "p2",
      }));
      const options = {
        edges,
        movingNodeIds,
        maxDistance,
        isValidConnection: () => true,
        replacesEnds: () => ({ source: true, target: true }),
      };
      const moving = nodes.slice(0, 2).flat();
      const reach = pinBox(moving)!;
      const kept = nodes.slice(2).filter((pins) => pinBoxWithinReach(pinBox(pins), reach, maxDistance));
      expect(findProximityConnections({ ...options, pins: [...moving, ...kept.flat()] }))
        .toEqual(findProximityConnections({ ...options, pins: nodes.flat() }));
    }
  });

  it("keeps a pin exactly at the reach and leaves out one just past it", () => {
    const reach = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    expect(pinBoxWithinReach({ minX: 60, minY: 0, maxX: 70, maxY: 0 }, reach, 50)).toBe(true);
    expect(pinBoxWithinReach({ minX: 60.5, minY: 0, maxX: 70, maxY: 0 }, reach, 50)).toBe(false);
    expect(pinBoxWithinReach({ minX: 0, minY: -40.5, maxX: 0, maxY: -40.5 }, reach, 40)).toBe(false);
    expect(pinBoxWithinReach(null, reach, 40)).toBe(false);
  });
});
