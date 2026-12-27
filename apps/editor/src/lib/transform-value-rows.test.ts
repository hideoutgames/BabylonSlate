import type { PropertyRow } from "@haptic/editor-kit";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { describe, expect, it } from "vitest";
import { pinDefaultPropertyRows, variableDefaultPropertyRows } from "./graph-inspector";
import { transformSummary } from "./transform-value-rows";

const spawn = { position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, scale: { x: 1, y: 1, z: 2 } };
type VectorRow = Extract<PropertyRow, { kind: "vector3" }>;
const vectors = (rows: PropertyRow[]) => rows as VectorRow[];

describe("stored Transform values", () => {
  it("edits a variable's Transform by Location, Rotation in degrees and Scale, keeping the other parts", () => {
    const written: unknown[] = [];
    const rows = vectors(variableDefaultPropertyRows("transform", spawn, (value) => written.push(value)));
    expect(rows.map((row) => [row.label, row.value.map((axis) => Math.round(axis * 1000) / 1000)])).toEqual([
      ["Location", [1, 2, 3]], ["Rotation", [0, 90, 0]], ["Scale", [1, 1, 2]],
    ]);
    rows[0]!.onChange([4, 5, 6]);
    rows[1]!.onChange([0, 0, 0]);
    expect(written).toEqual([{ ...spawn, position: { x: 4, y: 5, z: 6 } }, { ...spawn, rotation: { x: 0, y: 0, z: 0, w: 1 } }]);
  });

  it("edits a Transform field inside a Structure's value, but leaves a node pin of that Structure as it was", () => {
    const schemas = mergeEngineTypeSchemas({ structs: { gate: { name: "Gate", fields: [{ id: "at", name: "at", typeId: "transform" }] } } });
    const written: unknown[] = [];
    const rows = vectors(variableDefaultPropertyRows("struct", { at: spawn }, (value) => written.push(value), { typeClassId: "gate", schemas }));
    expect(rows.map((row) => row.label)).toEqual(["At Location", "At Rotation", "At Scale"]);
    rows[2]!.onChange([3, 3, 3]);
    expect(written).toEqual([{ at: { ...spawn, scale: { x: 3, y: 3, z: 3 } } }]);
    expect(pinDefaultPropertyRows([{ pinId: "gate", name: "Gate", type: { kind: "structRef", guid: "gate" }, value: { at: spawn } }], () => undefined, { schemas })).toEqual([]);
  });

  it("reads in one line in a table", () => {
    expect(transformSummary(spawn)).toBe("Location 1, 2, 3; Rotation 0°, 90°, 0°; Scale 1, 1, 2");
    expect(transformSummary({ position: { x: -0.126, y: 0, z: 0 } })).toBe("Location −0.13, 0, 0; Rotation 0°, 0°, 0°; Scale 1, 1, 1");
  });
});
