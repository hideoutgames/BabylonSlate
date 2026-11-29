import { describe, expect, it } from "vitest";
import type { ProximityPin } from "./graph-proximity";
import { findWireInsertion, type InsertionWire } from "./graph-wire-insert";
import { wirePathDistance } from "./graph-wire-path";

function pin(nodeId: string, pinId: string, direction: "in" | "out", x: number, y: number): ProximityPin {
  return { nodeId, pinId, direction, x, y };
}

// A level wire is drawn straight, so distances to it are plain geometry.
function wire(id: string, y = 0, from = 0, to = 400, source = "S", target = "T"): InsertionWire {
  return { id, source: pin(source, "then", "out", from, y), target: pin(target, "exec", "in", to, y) };
}

const input = pin("M", "exec", "in", 150, 10);
const output = pin("M", "then", "out", 250, 10);
const defaults = { input, output, wires: [wire("w")], maxDistance: 48 };

describe("wirePathDistance", () => {
  it.each([
    { name: "above the middle", point: { x: 120, y: 30 }, distance: 30, t: 0.5 },
    { name: "past the target", point: { x: 270, y: 40 }, distance: 50, t: 1 },
    { name: "before the source", point: { x: -30, y: -40 }, distance: 50, t: 0 },
    { name: "on the wire", point: { x: 120, y: 0 }, distance: 0, t: 0.5 },
  ])("measures a point $name of a level wire", ({ point, distance, t }) => {
    const measured = wirePathDistance(point, { x: 0, y: 0 }, { x: 240, y: 0 });
    expect(measured.distance).toBeCloseTo(distance, 9);
    expect(measured.t).toBeCloseTo(t, 9);
  });

  it("follows the drawn curve rather than the straight line between the pins", () => {
    // Between pins 400 across and 200 apart the curve passes the middle at (200, 100) but
    // runs level near its ends: 20 across from the source it is still within a few units of y = 0.
    expect(wirePathDistance({ x: 200, y: 100 }, { x: 0, y: 0 }, { x: 400, y: 200 }).distance).toBeLessThan(0.5);
    expect(wirePathDistance({ x: 20, y: 0 }, { x: 0, y: 0 }, { x: 400, y: 200 }).distance).toBeLessThan(3);
    expect(wirePathDistance({ x: 20, y: 10 }, { x: 0, y: 0 }, { x: 400, y: 200 }).distance).toBeGreaterThan(5);
  });
});

describe("findWireInsertion", () => {
  it("inserts the node into a wire both of its pins are near", () => {
    expect(findWireInsertion(defaults)).toEqual({
      edgeId: "w",
      incoming: { source: "S", sourceHandle: "then", target: "M", targetHandle: "exec" },
      outgoing: { source: "M", sourceHandle: "then", target: "T", targetHandle: "exec" },
      distance: 10,
    });
  });

  it.each([
    { name: "only the input is near", options: { output: { ...output, y: 60 } } },
    { name: "only the output is near", options: { input: { ...input, y: -49 } } },
    { name: "the node faces against the wire", options: { input: { ...input, x: 250 }, output: { ...output, x: 150 } } },
    { name: "the wire is too short for the node", options: { wires: [wire("w", 0, 0, 120)] } },
    { name: "the wire leaves the node", options: { wires: [wire("w", 0, 0, 400, "M")] } },
    { name: "the wire enters the node", options: { wires: [wire("w", 0, 0, 400, "S", "M")] } },
    { name: "the host refuses a half", options: { isValidInsertion: () => false } },
    { name: "the pins belong to different nodes", options: { output: { ...output, nodeId: "N" } } },
  ])("suggests nothing when $name", ({ options }) => {
    expect(findWireInsertion({ ...defaults, ...options })).toBeNull();
  });

  it("includes the exact distance boundary", () => {
    expect(findWireInsertion({ ...defaults, input: { ...input, y: 48 } })?.distance).toBeCloseTo(48, 9);
    expect(findWireInsertion({ ...defaults, input: { ...input, y: 48.1 } })).toBeNull();
  });

  it("chooses the wire nearest the farther pin", () => {
    // Pins at y 10 and 10: the wire at y 0 is 10 away, the one at y 30 is 20 away.
    expect(findWireInsertion({ ...defaults, wires: [wire("far", 30), wire("near", 0)] })?.edgeId).toBe("near");
    // The input at y 25 is nearer the wire at y 30, but the output at y 10 is nearer the one at y 0.
    expect(
      findWireInsertion({ ...defaults, input: { ...input, y: 25 }, wires: [wire("low", 0), wire("high", 30)] }),
    ).toMatchObject({ edgeId: "high", distance: 20 });
  });

  it("breaks equal distances by edge id whatever the wire order", () => {
    for (const wires of [[wire("b"), wire("a")], [wire("a"), wire("b")]]) {
      expect(findWireInsertion({ ...defaults, wires })?.edgeId).toBe("a");
    }
  });

  it("passes over a refused wire to the next nearest", () => {
    expect(
      findWireInsertion({
        ...defaults,
        wires: [wire("near", 0), wire("far", 30, 0, 400, "S2", "T2")],
        isValidInsertion: (incoming) => incoming.source !== "S",
      })?.edgeId,
    ).toBe("far");
  });
});
