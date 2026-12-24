import { describe, expect, it, vi } from "vitest";
import { createActor, eulerDegreesToQuaternion, identitySerializedTransform, type SerializedTransform } from "@haptic/core";
import { selectionTransformPropertyRows } from "./selection-transform-property-rows";
import { spatialTransformPropertyRows } from "./transform-property-rows";

describe("spatialTransformPropertyRows", () => {
  it("shows Position XYZ in 3D and omits Z-Order", () => {
    const rows = spatialTransformPropertyRows(
      "actor",
      "3d",
      identitySerializedTransform(),
      vi.fn(),
    );
    const position = rows.find((row) => row.id === "actor-position");
    expect(position).toMatchObject({
      kind: "vector3",
      label: "Position",
      axes: ["X", "Y", "Z"],
    });
    expect(rows.find((row) => row.id === "actor-z-order")).toBeUndefined();
  });

  it("drags Position by a centimetre in the world and by a pixel in Scene Layers, one actor or several", () => {
    const step = (pixelUnits: boolean, mode: "2d" | "3d") => {
      const actors = [createActor("a", "A"), createActor("b", "B")];
      const rows = [
        ...spatialTransformPropertyRows("actor", mode, identitySerializedTransform(), vi.fn(), { pixelUnits }),
        ...selectionTransformPropertyRows(actors, mode, vi.fn(), undefined, pixelUnits),
      ].filter((row) => row.label === "Position");
      return rows.map((row) => (row.kind === "vector3" ? [row.sensitivity, row.unit] : row.kind));
    };
    expect(step(false, "3d")).toEqual([[1, undefined], [1, undefined]]);
    expect(step(true, "2d")).toEqual([[1, "px"], [1, "px"]]);
  });

  it.each(["2d", "3d"] as const)("shows Rotation in degrees for one %s actor and for several", (mode) => {
    const actors = [createActor("a", "A"), createActor("b", "B")];
    const rows = [
      ...spatialTransformPropertyRows("actor", mode, identitySerializedTransform(), vi.fn()),
      ...selectionTransformPropertyRows(actors, mode, vi.fn()),
    ].filter((row) => row.label === "Rotation");
    expect(rows.map((row) => row.unit)).toEqual(["deg", "deg"]);
  });

  it("shows Position XY plus a Z-Order scalar in 2D", () => {
    const transform = {
      ...identitySerializedTransform(),
      position: [1, 2, 3] as [number, number, number],
    };
    const rows = spatialTransformPropertyRows("actor", "2d", transform, vi.fn());
    expect(rows.find((row) => row.id === "actor-position")).toMatchObject({
      kind: "vector3",
      label: "Position",
      axes: ["X", "Y"],
    });
    expect(rows.find((row) => row.id === "actor-z-order")).toMatchObject({
      kind: "number",
      label: "Z-Order",
      // The 2D camera looks down +Z, so nearer (in front) is a smaller Z.
      value: -3,
    });
  });

  it("writes Z-Order as negated transform.position z without changing XY", () => {
    const onUpdate = vi.fn();
    const transform = {
      ...identitySerializedTransform(),
      position: [4, 5, 0] as [number, number, number],
    };
    const rows = spatialTransformPropertyRows("mesh", "2d", transform, onUpdate);
    const zOrder = rows.find((row) => row.id === "mesh-z-order");
    expect(zOrder?.kind).toBe("number");
    if (zOrder?.kind !== "number") return;
    zOrder.onChange(9);
    expect(onUpdate).toHaveBeenCalledWith({
      ...transform,
      position: [4, 5, -9],
    });
  });

  it("uses a prefab transform as the reset default", () => {
    const rows = spatialTransformPropertyRows(
      "mesh",
      "3d",
      {
        position: [9, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [2, 2, 2],
      },
      vi.fn(),
      {
        defaults: {
          position: [1, 2, 3],
          rotation: [0, 0, 0, 1],
          scale: [4, 4, 4],
        },
      },
    );
    expect(rows.find((row) => row.id === "mesh-position")).toMatchObject({
      defaultValue: [1, 2, 3],
    });
    expect(rows.find((row) => row.id === "mesh-scale")).toMatchObject({
      defaultValue: [4, 4, 4],
    });
  });

  /** Applies typed values one after another, as the Inspector does: each goes into the angles the row shows then. */
  function rotate(mode: "3d" | "2d", field: string, from: SerializedTransform, axis: number, values: readonly number[]) {
    let transform = from;
    const row = (owner = field) => {
      const found = spatialTransformPropertyRows("actor", mode, transform, (next) => { transform = structuredClone(next); }, { rotation: { field: owner } })
        .find((entry) => entry.id === "actor-rotation");
      if (found?.kind !== "vector3") throw new Error("Missing Rotation row");
      return found;
    };
    for (const value of values) {
      const next = [...row().value] as [number, number, number];
      next[axis] = value;
      row().onChange(next);
    }
    return { transform, shown: row().value, shownFor: (owner: string) => row(owner).value };
  }
  const turned = (angles: [number, number, number]) => ({ ...identitySerializedTransform(), rotation: eulerDegreesToQuaternion(angles) });

  it.each([
    ["180 typed for X", 0, [1, 18, 180], [0, 0, 0], [180, 0, 0]],
    ["X scrubbed past 90", 0, [85, 90, 95, 120], [80, 0, 0], [120, 0, 0]],
    ["30 typed for Z at X 90", 2, [3, 30], [90, 0, 0], [90, 0, 30]],
  ] as const)("turns only the edited axis and goes on showing it: %s", (_name, axis, values, from, wanted) => {
    const result = rotate("3d", "door", turned([...from]), axis, values);
    const expected = eulerDegreesToQuaternion([...wanted]);
    result.transform.rotation.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 6));
    expect(result.shown.map((value) => Math.round(value))).toEqual(wanted);
  });

  it("shows the rotation's own angles for another object and after a gizmo or Undo", () => {
    const { transform, shownFor } = rotate("3d", "door", identitySerializedTransform(), 0, [180]);
    expect(shownFor("door")).toEqual([180, 0, 0]);
    expect(shownFor("window").map((value) => Math.abs(Math.round(value)))).toEqual([0, 180, 180]);
    const angles = (current: SerializedTransform) => {
      const row = spatialTransformPropertyRows("actor", "3d", current, vi.fn(), { rotation: { field: "door" } }).find((entry) => entry.id === "actor-rotation");
      return row?.kind === "vector3" ? row.value.map((value) => Math.round(value)) : null;
    };
    expect(angles(turned([0, 45, 0]))).toEqual([0, 45, 0]);
    expect(angles(identitySerializedTransform())).toEqual([0, 0, 0]);
    expect(angles(transform)).toEqual([180, 0, 0]);
  });

  it("turns each actor of a selection on the typed axis and reads equal rotations as equal", () => {
    // Two copies of a wall turned by typing 180 for X, selected together.
    rotate("3d", "wall", identitySerializedTransform(), 0, [180]);
    let actors = ["wall", "copy"].map((id) => ({ ...createActor(id, id), transform: turned([180, 0, 0]) }));
    const row = () => {
      const found = selectionTransformPropertyRows(actors, "3d", (update) => { actors = actors.map(update); }).find((entry) => entry.id === "actor-rotation");
      if (found?.kind !== "vector3") throw new Error("Missing Rotation row");
      return found;
    };
    expect(row().mixed).toBe(false);
    for (const value of [1, 12, 120]) row().onAxisChange!(0, value);
    const expected = eulerDegreesToQuaternion([120, row().value[1]!, row().value[2]!]);
    for (const actor of actors) actor.transform.rotation.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 6));
    expect(row().value[0]).toBe(120);
    expect(row().mixed).toBe(false);
  });
});
