import { describe, expect, it } from "vitest";
import {
  playInspectIdentityRows,
  playInspectPropertyRows,
  playInspectTransformRows,
  playInspectVariableRows,
} from "./play-inspect-rows";

describe("playInspectPropertyRows", () => {
  it("renders array elements and map keys and values with their declared Tag types", () => {
    const rows = playInspectPropertyRows([
      { id: "states", label: "States", type: "array:tag", value: [2, 7] },
      { id: "rules", label: "Rules", type: "map:tag=>struct:engine:TagContainer", value: [{ key: 2, value: { Tags: [7, 9] } }] },
      { id: "named", label: "Named", type: "map:string=>tag", value: { Alive: 7 } },
    ]);
    expect(rows).toMatchObject([
      { id: "states:0", kind: "tag", value: 2, disabled: true },
      { id: "states:1", kind: "tag", value: 7, disabled: true },
      { id: "rules:0:key", kind: "tag", value: 2, disabled: true },
      { id: "rules:0:value", kind: "tag-container", value: { Tags: [7, 9] }, disabled: true },
      { id: "named:0:key", kind: "text", value: "Alive", disabled: true },
      { id: "named:0:value", kind: "tag", value: 7, disabled: true },
    ]);
  });

  it("shows declared Palette Colors, alone or in arrays, as read-only palette rows of their reference", () => {
    const rows = playInspectPropertyRows([
      { id: "tint", label: "Tint", type: "paletteColor", value: { paletteId: "brand", swatchId: "primary" } },
      { id: "accents", label: "Accents", type: "array:paletteColor", value: [{ paletteId: "brand", swatchId: "accent" }, null] },
    ]);
    expect(rows).toMatchObject([
      { id: "tint", kind: "palette-color", value: { paletteId: "brand", swatchId: "primary" }, disabled: true },
      { id: "accents:0", kind: "palette-color", value: { paletteId: "brand", swatchId: "accent" }, disabled: true },
      { id: "accents:1", kind: "palette-color", value: { paletteId: "", swatchId: "" }, disabled: true },
    ]);
  });

  it("labels empty collections", () => {
    const rows = playInspectPropertyRows([
      { id: "array", label: "Array", type: "array:tag", value: [] },
      { id: "map", label: "Map", type: "map:tag=>tag", value: [] },
    ]);
    expect(rows).toMatchObject([
      { kind: "text", value: "Empty Array" }, { kind: "text", value: "Empty Map" },
    ]);
  });

  it("uses read-only Tag pickers for declared Tags and TagContainers", () => {
    const [tag, container, ordinaryStruct] = playInspectPropertyRows([
      { id: "state", label: "State", value: 7, type: "tag" },
      { id: "allowed", label: "Allowed", value: { Tags: [2, 7] }, type: "struct:engine:TagContainer" },
      { id: "stats", label: "Stats", value: { Tags: [2, 7] }, type: "struct" },
    ]);
    expect(tag).toMatchObject({ kind: "tag", value: 7, disabled: true });
    expect(container).toMatchObject({ kind: "tag-container", value: { Tags: [2, 7] }, disabled: true });
    expect(ordinaryStruct?.kind).toBe("text");
  });

  it("shows built-in range Structures as read-only range rows", () => {
    const [count, area, other] = playInspectPropertyRows([
      { id: "count", label: "Spawn Count", value: { Min: 5, Max: 2 }, type: "struct:engine:IntRange" },
      { id: "area", label: "Spawn Area", value: { Min: { x: -1, y: 0, z: -1 }, Max: { x: 1, y: 2, z: 1 } }, type: "struct:engine:VectorRange" },
      { id: "hit", label: "Hit", value: { Hit: false }, type: "struct:engine:HitResult" },
    ]);
    expect(count).toMatchObject({ kind: "value-range", rangeKind: "int", value: { Min: 2, Max: 5 }, disabled: true });
    expect(area).toMatchObject({ kind: "value-range", rangeKind: "vec3", disabled: true });
    expect(other?.kind).toBe("text");
  });

  it("shows built-in curve Structures as read-only curve rows", () => {
    const [falloff] = playInspectPropertyRows([
      { id: "falloff", label: "Falloff", value: { Keys: [{ Time: 0, Value: 1 }], Before: "constant", After: "constant" }, type: "struct:engine:FloatCurve" },
    ]);
    expect(falloff).toMatchObject({ kind: "value-curve", curveKind: "float", disabled: true });
  });

  it("maps bool values to disabled checkboxes", () => {
    const [row] = playInspectPropertyRows([
      { id: "alive", label: "alive", value: true, type: "bool" },
    ]);
    expect(row).toMatchObject({
      kind: "boolean",
      id: "alive",
      value: true,
      disabled: true,
    });
    if (row?.kind === "boolean") {
      row.onChange(false);
      expect(row.value).toBe(true);
    }
  });

  it("maps int, float, and inferred numbers to disabled numeric fields", () => {
    const [health] = playInspectPropertyRows([
      { id: "health", label: "health", value: 10, type: "float" },
    ]);
    expect(health).toMatchObject({
      kind: "number",
      value: 10,
      disabled: true,
    });
    const [count] = playInspectPropertyRows([
      { id: "count", label: "count", value: 3, type: "int" },
    ]);
    expect(count).toMatchObject({ kind: "number", value: 3, disabled: true });
    const [inferred] = playInspectPropertyRows([
      { id: "score", label: "score", value: 7 },
    ]);
    expect(inferred).toMatchObject({ kind: "number", value: 7, disabled: true });
  });

  it("maps vec2, vec3, tuples, and xyz objects to vector rows", () => {
    const [vec2] = playInspectPropertyRows([
      { id: "uv", label: "uv", value: [1, 2], type: "vec2" },
    ]);
    expect(vec2).toMatchObject({
      kind: "vector3",
      value: [1, 2, 0],
      axes: ["X", "Y"],
      disabled: true,
    });
    const [vec3] = playInspectPropertyRows([
      { id: "offset", label: "offset", value: { x: 1, y: 2, z: 3 } },
    ]);
    expect(vec3).toMatchObject({
      kind: "vector3",
      value: [1, 2, 3],
      axes: ["X", "Y", "Z"],
      disabled: true,
    });
    const [tuple] = playInspectPropertyRows([
      { id: "pos", label: "pos", value: [4, 5, 6] },
    ]);
    expect(tuple).toMatchObject({
      kind: "vector3",
      value: [4, 5, 6],
      disabled: true,
    });
  });

  it("maps color values to disabled color fields", () => {
    const [row] = playInspectPropertyRows([
      { id: "tint", label: "tint", value: [1, 0, 0], type: "color" },
    ]);
    expect(row).toMatchObject({
      kind: "color",
      value: [1, 0, 0],
      disabled: true,
    });
  });

  it("maps object refs to disabled picker identity rows", () => {
    const [row] = playInspectPropertyRows([
      {
        id: "target",
        label: "target",
        value: { guid: "a1", classId: "Actor" },
      },
    ]);
    expect(row).toMatchObject({
      kind: "asset",
      value: "a1",
      displayLabel: "Actor",
      displayType: "a1",
      disabled: true,
    });
    if (row?.kind === "asset") {
      row.onPick();
      row.onChange(null);
      expect(row.value).toBe("a1");
    }
  });

  it("maps object and class declared types to asset pickers", () => {
    const [objectRow] = playInspectPropertyRows([
      {
        id: "owner",
        label: "owner",
        value: { guid: "g1", classId: "Hero" },
        type: "object",
      },
    ]);
    expect(objectRow).toMatchObject({
      kind: "asset",
      displayLabel: "Hero",
      displayType: "g1",
    });
    const [classRow] = playInspectPropertyRows([
      { id: "kind", label: "kind", value: "Actor", type: "class" },
    ]);
    expect(classRow).toMatchObject({
      kind: "asset",
      value: "Actor",
      displayLabel: "Actor",
      displayType: "Actor",
    });
  });

  it("maps strings, enums, and unknown values to disabled text", () => {
    const [name] = playInspectPropertyRows([
      { id: "name", label: "name", value: "Hero" },
    ]);
    expect(name).toMatchObject({
      kind: "text",
      value: "Hero",
      disabled: true,
    });
    const [mode] = playInspectPropertyRows([
      { id: "mode", label: "mode", value: "idle", type: "enum" },
    ]);
    expect(mode).toMatchObject({ kind: "text", value: "idle", disabled: true });
    const [unknown] = playInspectPropertyRows([
      { id: "loop", label: "loop", value: { nested: true } },
    ]);
    expect(unknown).toMatchObject({
      kind: "text",
      disabled: true,
    });
    if (unknown?.kind === "text") {
      expect(unknown.value).toContain("nested");
    }
  });
});

it("says None for a value that is not set, and leaves an empty text empty", () => {
  const rows = playInspectPropertyRows([{ id: "parent", label: "Parent", value: null }, { id: "note", label: "Note", value: "" }]);
  expect(rows).toMatchObject([{ kind: "text", value: "None" }, { kind: "text", value: "" }]);
});

describe("playInspectIdentityRows", () => {
  it("maps class and GUID onto disabled text rows; the name heads them", () => {
    const rows = playInspectIdentityRows({ id: "hero", classId: "Actor" });
    expect(rows).toMatchObject([
      { kind: "text", id: "class", label: "Class", value: "Actor", disabled: true },
      { kind: "text", id: "guid", label: "GUID", value: "hero", disabled: true },
    ]);
  });
});

describe("playInspectTransformRows", () => {
  it("shows position and scale as they are and the rotation in rounded degrees, not as a quaternion", () => {
    const rows = playInspectTransformRows({
      position: [1, 2, 3],
      // A quarter turn around Y, as a 32-bit snapshot holds it.
      rotation: [0, 0.7071067690849304, 0, 0.7071067690849304],
      scale: [1, 1, 1],
    });
    expect(rows).toMatchObject([
      {
        kind: "vector3",
        id: "position",
        label: "Position",
        value: [1, 2, 3],
        axes: ["X", "Y", "Z"],
        disabled: true,
      },
      {
        kind: "vector3",
        id: "rotation",
        label: "Rotation",
        value: [0, 90, 0],
        axes: ["X", "Y", "Z"],
        unit: "°",
        disabled: true,
      },
      {
        kind: "vector3",
        id: "scale",
        label: "Scale",
        value: [1, 1, 1],
        axes: ["X", "Y", "Z"],
        disabled: true,
      },
    ]);
  });
});

describe("playInspectVariableRows", () => {
  it("names the asset a value refers to, and leaves a text that reads as one and an unknown guid alone", () => {
    const assetOf = (guid: string) => (guid === "g-rock" ? { name: "Rock", type: "Model" } : undefined);
    const rows = playInspectVariableRows(
      { meshAssetGuid: "g-rock", Skin: "g-rock", Pool: ["g-rock"], Note: "g-rock", Gone: "g-lost" },
      { Skin: "asset", Pool: "array:asset", Note: "string", Gone: "asset" },
      assetOf,
    );
    expect(rows.map((row) => [row.id, row.kind, row.kind === "asset" ? row.displayLabel : (row as { value: unknown }).value])).toEqual([
      ["meshAssetGuid", "asset", "Rock"], ["Skin", "asset", "Rock"], ["Pool:0", "asset", "Rock"], ["Note", "text", "g-rock"], ["Gone", "text", "g-lost"],
    ]);
  });

  it("uses registry types when present and infers otherwise", () => {
    const rows = playInspectVariableRows(
      {
        health: 10,
        alive: true,
        target: { guid: "a1", classId: "Actor" },
      },
      { health: "float" },
    );
    expect(rows.map((row) => row.id)).toEqual(["health", "alive", "target"]);
    expect(rows).toMatchObject([
      { kind: "number", id: "health", testId: "debug-inspect-var-health" },
      { kind: "boolean", id: "alive", testId: "debug-inspect-var-alive" },
      {
        kind: "asset",
        id: "target",
        displayLabel: "Actor",
        displayType: "a1",
        testId: "debug-inspect-var-target",
      },
    ]);
  });
});
