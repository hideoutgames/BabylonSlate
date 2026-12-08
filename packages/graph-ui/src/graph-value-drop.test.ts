import { describe, expect, it } from "vitest";
import type { SafeConnectPinRef, SnapConnectPin } from "./graph-connect";
import type { SerializedPin } from "./graph-types";
import { nearestValueDropTarget } from "./graph-value-drop";

const floatOut: SerializedPin = { id: "value", name: "Speed", kind: "data", direction: "out", type: { kind: "float" } };
const pin = (id: string, direction: "in" | "out", kind = "float"): SerializedPin => ({
  id,
  name: id,
  kind: "data",
  direction,
  type: { kind },
});

/** `mul` has float inputs `a` and `b`, a string input `text` and a float output `out`; `add` a float input `x`. */
const nodes = [
  { id: "mul", data: { __pins: [pin("a", "in"), pin("b", "in"), pin("text", "in", "string"), pin("out", "out")] } },
  { id: "add", data: { __pins: [pin("x", "in")] } },
];

/** Screen centres of the drawn pins, on one row 40 px apart. */
const centres: Record<string, { x: number; y: number }> = {
  "mul/a": { x: 500, y: 100 },
  "mul/b": { x: 500, y: 140 },
  "mul/text": { x: 500, y: 180 },
  "mul/out": { x: 700, y: 100 },
  "add/x": { x: 900, y: 100 },
};
const locate = (refs: SafeConnectPinRef[]): SnapConnectPin[] =>
  refs.flatMap((ref) => {
    const at = centres[`${ref.nodeId}/${ref.pinId}`];
    return at ? [{ ...ref, ...at }] : [];
  });

function targetAt(
  pointer: { x: number; y: number },
  zoom = 0.5,
  overrides: Partial<Parameters<typeof nearestValueDropTarget>[0]> = {},
) {
  return nearestValueDropTarget({
    pointer,
    zoom,
    source: floatOut,
    nodes,
    displayType: () => undefined,
    accepts: () => true,
    locate,
    ...overrides,
  });
}

describe("nearestValueDropTarget", () => {
  it("snaps within the wire release's snap radius, scaled with zoom", () => {
    // 96 px at the default zoom; half at 0.25; three times from 1.5 up.
    const cases: Array<[number, number, boolean]> = [
      [0.25, 47, true],
      [0.25, 49, false],
      [0.5, 95, true],
      [0.5, 97, false],
      [1, 191, true],
      [1, 193, false],
      [2, 287, true],
      [2, 289, false],
    ];
    for (const [zoom, distance, snaps] of cases) {
      expect(targetAt({ x: 500 - distance, y: 100 }, zoom), `zoom ${zoom}, ${distance} px`).toEqual(
        snaps ? { nodeId: "mul", pinId: "a" } : null,
      );
    }
  });

  it("takes the nearest of two compatible inputs", () => {
    expect(targetAt({ x: 480, y: 125 })).toEqual({ nodeId: "mul", pinId: "b" });
    expect(targetAt({ x: 480, y: 115 })).toEqual({ nodeId: "mul", pinId: "a" });
  });

  it("ignores incompatible inputs and outputs", () => {
    // Nearest is the String input, then the output: neither takes a Float.
    expect(targetAt({ x: 520, y: 200 }, 0.25)).toBeNull();
    expect(targetAt({ x: 700, y: 100 })).toBeNull();
    // A host rule that lets a Float into a String makes it a target.
    expect(targetAt({ x: 520, y: 200 }, 0.25, { rule: () => true })).toEqual({ nodeId: "mul", pinId: "text" });
  });

  it("judges an input by its resolved wildcard type", () => {
    const wild = [{ id: "sel", data: { __pins: [pin("w", "in", "wildcard")] } }];
    centres["sel/w"] = { x: 300, y: 300 };
    const at = (resolved?: string) =>
      targetAt({ x: 300, y: 300 }, 0.5, {
        nodes: wild,
        displayType: (nodeId, pinId) => (nodeId === "sel" && pinId === "w" && resolved ? { kind: resolved } : undefined),
      });
    expect(at()).toEqual({ nodeId: "sel", pinId: "w" });
    expect(at("float")).toEqual({ nodeId: "sel", pinId: "w" });
    expect(at("string")).toBeNull();
  });

  it("leaves out inputs the canvas refuses and pins that are not drawn", () => {
    expect(targetAt({ x: 500, y: 100 }, 0.5, { accepts: (target) => target.pinId !== "a" })).toEqual({ nodeId: "mul", pinId: "b" });
    expect(targetAt({ x: 500, y: 100 }, 0.5, { locate: () => [] })).toBeNull();
  });

  it("snaps to nothing on a read-only canvas or for an exec or input source", () => {
    expect(targetAt({ x: 500, y: 100 }, 0.5, { readOnly: true })).toBeNull();
    expect(targetAt({ x: 500, y: 100 }, 0.5, { source: { ...floatOut, direction: "in" } })).toBeNull();
    expect(targetAt({ x: 500, y: 100 }, 0.5, { source: { ...floatOut, kind: "exec", type: { kind: "exec" } } })).toBeNull();
  });
});
