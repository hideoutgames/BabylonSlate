import { describe, expect, it, vi } from "vitest";
import type { PropertyRow } from "@haptic/editor-kit";
import { COLOR, FLOAT, STRING, VEC2, VEC4, assetRef, classRef, enumRef, mergeEngineTypeSchemas, objectRef, pin, type PinType } from "@haptic/scripting";
import {
  collectEnumMembers,
  commandParameterRows,
  connectedEnumGuidFromSerialized,
  connectedInputPinIds,
  containerConstructorPropertyRows,
  dataNodePathOptions,
  nodeStatePropertyRows,
  enumNodePropertyRows,
  flowSwitchCaseListValues,
  flowSwitchCaseRefusal,
  inspectorLiteralPinDefaults,
  isFlowSwitchTypeId,
  logNodePropertyRows,
  executeScriptPinRows,
  executeScriptPinsFromRows,
  parameterTypeFromPin,
  patchFlowSwitchCases,
  pinDefaultPropertyRows,
  pinTypeFromParameterType,
  pinsFromNodeData,
  sequencePropertyRows,
  structNodePropertyRows,
  tagNodePropertyRows,
  assetPickerAllowedTypes,
  variableAssetPickerAllowedTypes,
  variableDefaultPropertyRows,
} from "./graph-inspector";

describe("Value units", () => {
  it("shows a declared unit on number and vector rows, including Structure fields, and nowhere else", () => {
    expect(variableDefaultPropertyRows("float", 15, vi.fn(), { unit: "deg" })[0]).toMatchObject({ kind: "number", unit: "deg" });
    expect(variableDefaultPropertyRows("vec2", undefined, vi.fn(), { unit: "px" })[0]).toMatchObject({ kind: "vector3", unit: "px" });
    expect(variableDefaultPropertyRows("string", "", vi.fn(), { unit: "px" })[0]).not.toHaveProperty("unit");
    const schemas = { structs: { size: { fields: [{ id: "Width", name: "Width", typeId: "float", unit: "px" }, { id: "Label", name: "Label", typeId: "string" }] } }, enums: {} };
    const rows = variableDefaultPropertyRows("struct", undefined, vi.fn(), { typeClassId: "size", schemas } as never);
    expect(rows.map((row) => [row.label, "unit" in row ? row.unit : undefined])).toEqual([["Width", "px"], ["Label", undefined]]);
  });
});

describe("Range Structure rows", () => {
  const schemas = mergeEngineTypeSchemas({ structs: {
    tuning: { name: "Tuning", fields: [{ id: "SpawnCount", name: "SpawnCount", typeId: "struct", typeClassId: "engine:IntRange" }, { id: "Label", name: "Label", typeId: "string" }] },
  } });

  it("edits a range variable as one Min – Max row and reads crossing ends as swapped", () => {
    const onChange = vi.fn();
    const [row, ...rest] = variableDefaultPropertyRows("struct", { Min: 5, Max: 2 }, onChange, { typeClassId: "engine:FloatRange", schemas, unit: "m/s" });
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ kind: "value-range", rangeKind: "float", value: { Min: 2, Max: 5 }, defaultValue: { Min: 0, Max: 1 }, unit: "m/s" });
    if (row?.kind !== "value-range") throw new Error("expected a range row");
    row.onChange({ Min: 1, Max: 3 });
    expect(onChange).toHaveBeenCalledWith({ Min: 1, Max: 3 });
  });

  it("shows the ends the game uses where none are stored: the Structure's defaults", () => {
    const range = (value: unknown) => variableDefaultPropertyRows("struct", value, vi.fn(), { typeClassId: "engine:FloatRange", schemas })[0];
    expect(range(undefined)).toMatchObject({ value: { Min: 0, Max: 1 } });
    expect(range({ Min: 0.5 })).toMatchObject({ value: { Min: 0.5, Max: 1 } });
  });

  it("gives a range field of a Structure its own row and writes it back into the Structure", () => {
    const onChange = vi.fn();
    const rows = variableDefaultPropertyRows("struct", { SpawnCount: { Min: 2, Max: 5 }, Label: "Goblin" }, onChange, { typeClassId: "tuning", schemas });
    expect(rows.map((row) => [row.label, row.kind])).toEqual([["SpawnCount", "value-range"], ["Label", "text"]]);
    const range = rows[0]!;
    if (range.kind !== "value-range") throw new Error("expected a range row");
    range.onChange({ Min: 3, Max: 6 });
    expect(onChange).toHaveBeenCalledWith({ SpawnCount: { Min: 3, Max: 6 }, Label: "Goblin" });
  });

  it("edits a curve variable or Structure field as one expanding curve row", () => {
    const onChange = vi.fn();
    const curve = { Keys: [{ Time: 0, Value: 1, Interpolation: "auto", ArriveTangent: 0, LeaveTangent: 0 }], Before: "constant", After: "linear" };
    const [row, ...rest] = variableDefaultPropertyRows("struct", curve, onChange, { typeClassId: "engine:FloatCurve", schemas });
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ kind: "value-curve", curveKind: "float", value: curve });
    const curveSchemas = mergeEngineTypeSchemas({ structs: { fx: { name: "Fx", fields: [{ id: "Tint", name: "Tint", typeId: "struct", typeClassId: "engine:ColorCurve" }] } } });
    const [tint] = variableDefaultPropertyRows("struct", {}, onChange, { typeClassId: "fx", schemas: curveSchemas });
    expect(tint).toMatchObject({ kind: "value-curve", curveKind: "color", label: "Tint" });
  });

  it("shows an unwired range pin as a range row", () => {
    const onPatch = vi.fn();
    const [row] = pinDefaultPropertyRows([{ pinId: "range", name: "Range", type: { kind: "structRef", guid: "engine:VectorRange" }, value: undefined }], onPatch, { schemas });
    expect(row).toMatchObject({ kind: "value-range", rangeKind: "vec3", value: { Min: { x: 0, y: 0, z: 0 }, Max: { x: 0, y: 0, z: 0 } } });
  });
});

describe("Tag property rows", () => {
  it.each<{ type: PinType; kind: "tag" | "tag-container"; value: unknown }>([
    { type: { kind: "tag" }, kind: "tag", value: 7 },
    { type: { kind: "structRef", guid: "engine:TagContainer" }, kind: "tag-container", value: { Tags: [7] } },
  ])("resolves unconnected Select by Tag options as $kind from its connected result", ({ type, kind, value }) => {
    const wildcard: PinType = { kind: "resolvingWildcard", group: "result" };
    const node = { id: "select", data: { __pins: [
      pin("option:7", "State.Alive", "in", wildcard),
      pin("default", "Default", "in", wildcard),
      pin("out", "Result", "out", wildcard),
    ], "default:option:7": value } };
    const consumer = { id: "consumer", data: { __pins: [pin("value", "Value", "in", type)] } };
    const edges = [{ source: "select", sourceHandle: "out", target: "consumer", targetHandle: "value" }];
    const rows = pinDefaultPropertyRows(inspectorLiteralPinDefaults(node, edges, [node, consumer]), vi.fn());
    expect(rows).toMatchObject([
      { id: "option:7", kind, value },
      { id: "default", kind, value: kind === "tag" ? 0 : { Tags: [] } },
    ]);
  });

  it("resolves the graph once for all its selected nodes, and again for another version of it", () => {
    let reads = 0;
    const source = pin("out", "Out", "out", FLOAT);
    const feeder = { id: "feeder", data: { get __pins() { reads += 1; return [source]; } } };
    const nodes = [feeder, ...Array.from({ length: 20 }, (_, index) => ({
      id: `node-${index}`,
      data: { __pins: [pin("value", "Value", "in", { kind: "resolvingWildcard", group: "value" } as PinType), pin("other", "Other", "in", { kind: "resolvingWildcard", group: "value" } as PinType)] },
    }))];
    const edges = nodes.slice(1).map((node) => ({ source: "feeder", sourceHandle: "out", target: node.id, targetHandle: "value" }));
    const listed = () => nodes.slice(1).map((node) => inspectorLiteralPinDefaults(node, edges, nodes));
    for (const rows of listed()) expect(rows).toMatchObject([{ pinId: "other", type: FLOAT }]);
    const once = reads;
    listed();
    expect(reads).toBe(once);
    // The feeder now gives a string.
    const changed = [{ id: "feeder", data: { __pins: [pin("out", "Out", "out", { kind: "string" })] } }, ...nodes.slice(1)];
    expect(inspectorLiteralPinDefaults(nodes[1]!, edges, changed)).toMatchObject([{ pinId: "other", type: { kind: "string" } }]);
  });

  it("keeps Tag defaults typed and patches numeric selections", () => {
    const patch = vi.fn();
    const [row] = pinDefaultPropertyRows([
      { pinId: "value", name: "Value", type: { kind: "tag" }, value: 12 },
    ], patch);
    if (row?.kind !== "tag") throw new Error("Expected Tag picker");
    expect(row.value).toBe(12);
    row.onChange(9);
    expect(patch).toHaveBeenCalledWith({ "default:value": 9 });
  });

  it("edits TagContainer as one selection and preserves unrelated nested fields", () => {
    const change = vi.fn();
    const rows = variableDefaultPropertyRows("struct", {
      State: 3, Allowed: { Tags: [2, 7, 2, 0] }, Score: 4,
    }, change, {
      typeClassId: "rules",
      schemas: {
        enums: {},
        structs: { rules: { name: "Rules", fields: [
          { id: "State", name: "State", typeId: "tag" },
          { id: "Allowed", name: "Allowed", typeId: "struct", typeClassId: "engine:TagContainer" },
          { id: "Score", name: "Score", typeId: "float" },
        ] } },
      },
    });
    const row = rows.find((entry) => entry.kind === "tag-container");
    if (row?.kind !== "tag-container") throw new Error("Expected TagContainer picker");
    expect(row.value).toEqual({ Tags: [2, 7] });
    row.onChange({ Tags: [9] });
    expect(change).toHaveBeenCalledWith({ State: 3, Allowed: { Tags: [9] }, Score: 4 });
    expect(rows.find((entry) => entry.kind === "tag")?.label).toBe("State");
  });

  it("provides empty Tag and TagContainer defaults without a schema lookup", () => {
    expect(variableDefaultPropertyRows("tag", undefined, vi.fn())[0]).toMatchObject({
      kind: "tag", value: 0,
    });
    expect(variableDefaultPropertyRows("struct", undefined, vi.fn(), {
      typeClassId: "engine:TagContainer",
    })[0]).toMatchObject({ kind: "tag-container", value: { Tags: [] } });
  });

  it.each(["tags.switch", "tags.select"])("stores readable cases for %s and removes deselected names", (typeId) => {
    const patch = vi.fn();
    const [row] = tagNodePropertyRows(typeId, {
      cases: [2, 3], caseNames: { 2: "Old", 3: "Missing.Path" },
    }, patch, [{ id: 2, path: "Actor.Alive" }, { id: 4, path: "Actor.Sleeping" }]);
    if (row?.kind !== "tag-container") throw new Error("Expected Tag cases picker");
    row.onChange({ Tags: [2, 4] });
    expect(patch).toHaveBeenCalledWith({ cases: [2, 4], caseNames: { 2: "Actor.Alive", 4: "Actor.Sleeping" } });
    row.onChange({ Tags: [] });
    expect(patch).toHaveBeenLastCalledWith({ cases: [], caseNames: {} });
  });
});

describe("Execute Script pin types", () => {
  it("preserves reference constraints and typed arrays and maps when editing pin names", () => {
    const pins = [
      { id: "object", name: "target", type: { kind: "objectRef", classId: "Hero" } },
      { id: "array", name: "items", type: { kind: "array", element: { kind: "structRef", guid: "item" } } },
      { id: "map", name: "lookup", type: { kind: "map", key: { kind: "enumRef", guid: "key" }, value: { kind: "assetRef", assetType: "Texture" } } },
    ];
    const rows = executeScriptPinRows(pins, "in");
    expect(rows[2]).toMatchObject({ type: "asset", typeClassId: "Texture", container: "map", keyTypeId: "enum", keyTypeClassId: "key" });
    rows[0]!.name = "actor";
    expect(executeScriptPinsFromRows(rows)).toEqual([{ ...pins[0], name: "actor" }, pins[1], pins[2]]);
  });
});

describe("structNodePropertyRows", () => {
  it("selects a live structure schema and clears defaults belonging to the previous type", () => {
    const patch = vi.fn();
    const rows = structNodePropertyRows("struct.make", {
      structGuid: "old", "default:Health": 99,
    }, patch, [{ guid: "stats", name: "Stats", fields: [{ id: "Health", name: "Health", typeId: "float", defaultValue: 10 }] }]);
    const row = rows[0]!;
    if (row.kind !== "enum") throw new Error("Expected type selector");
    row.onChange("stats");
    expect(patch).toHaveBeenCalledWith({
      structGuid: "stats", title: "Make Stats", "default:Health": undefined,
      fields: [{ id: "Health", name: "Health", typeId: "float", defaultValue: 10 }],
    });
  });
});

describe("assetPickerAllowedTypes", () => {
  it("admits live render output for a Texture pin without widening other asset types", () => {
    expect(assetPickerAllowedTypes("Texture")).toEqual(["Texture", "RenderTargetTexture"]);
    expect(assetPickerAllowedTypes("RenderTarget")).toEqual(["RenderTarget"]);
  });

  it("admits Material Instances for a Material pin", () => {
    expect(assetPickerAllowedTypes("Material")).toEqual(["Material", "MaterialInstance"]);
  });

  it("admits Sprite Animations for an Animation pin (Play Slot Animation in a 2D graph)", () => {
    expect(assetPickerAllowedTypes("Animation")).toEqual(["Animation", "SpriteAnimation"]);
  });

  it("lists every asset for a pin that accepts any asset instead of filtering to an empty type", () => {
    expect(assetPickerAllowedTypes("")).toEqual([]);
    expect(assetPickerAllowedTypes("  ")).toEqual([]);
  });
});

describe("variableAssetPickerAllowedTypes", () => {
  it("filters Default picks to the Asset Type when set", () => {
    expect(variableAssetPickerAllowedTypes("Audio")).toEqual(["Audio"]);
  });

  it("lists Content Browser kinds when Asset Type is empty", () => {
    expect(variableAssetPickerAllowedTypes("")).toContain("Audio");
    expect(variableAssetPickerAllowedTypes(undefined)).toContain("Texture");
    expect(variableAssetPickerAllowedTypes("")).not.toContain("");
  });
});

describe("containerConstructorPropertyRows", () => {
  it.each([
    { typeId: "array.make", label: "Items", defaultValue: 1 },
    { typeId: "map.make", label: "Pairs", defaultValue: 1 },
  ])("edits the dynamic pin count for $typeId", ({ typeId, label, defaultValue }) => {
    const onPatch = vi.fn();
    const rows = containerConstructorPropertyRows(typeId, { count: 3 }, onPatch);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "count",
      kind: "number",
      label,
      value: 3,
      defaultValue,
      min: 0,
      max: 32,
    });

    const row = rows[0]!;
    if (row.kind !== "number") throw new Error("expected number row");
    row.onChange(5);
    expect(onPatch).toHaveBeenCalledWith({ count: 5 });
    row.onChange(40);
    expect(onPatch).toHaveBeenLastCalledWith({ count: 32 });
    row.onChange(-2);
    expect(onPatch).toHaveBeenLastCalledWith({ count: 0 });
  });

  it.each(["array.make", "map.make"])("shows a new %s with one item or pair, and a stored 0 as 0", (typeId) => {
    expect(containerConstructorPropertyRows(typeId, {}, vi.fn())[0]).toMatchObject({ value: 1 });
    expect(containerConstructorPropertyRows(typeId, { count: 0 }, vi.fn())[0]).toMatchObject({ value: 0 });
  });

  it("returns no rows for static node types", () => {
    expect(containerConstructorPropertyRows("array.length", {}, vi.fn())).toEqual([]);
  });
});

describe("sequencePropertyRows", () => {
  it.each([
    [{ count: 4 }, 4],
    [{}, 2],
  ])("shows the Outputs of a Sequence with %o as %i", (data, outputs) => {
    const rows = sequencePropertyRows("flow.sequence", data, vi.fn());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "count", kind: "number", label: "Outputs", value: outputs, defaultValue: 2, min: 1, max: 32 });
  });

  it.each([
    [3, 3],
    [2.7, 2],
    [0, 1],
    [40, 32],
  ])("adds or removes Then outputs: %f stores count %i", (value, count) => {
    const onPatch = vi.fn();
    const row = sequencePropertyRows("flow.sequence", { count: 2 }, onPatch)[0]!;
    if (row.kind !== "number") throw new Error("expected number row");
    row.onChange(value);
    expect(onPatch).toHaveBeenCalledWith({ count });
  });

  it("returns no rows for other flow nodes", () => {
    expect(sequencePropertyRows("flow.branch", { count: 3 }, vi.fn())).toEqual([]);
  });
});

describe("flowSwitchCaseRefusal", () => {
  it("says why a Switch cannot take a case: one another row has, by its value, or no whole number", () => {
    const cases = ["1", "2"];
    expect(["3", " 4 "].map((name) => flowSwitchCaseRefusal("flow.switchInt", cases, name))).toEqual([undefined, undefined]);
    expect(["1", "01"].map((name) => flowSwitchCaseRefusal("flow.switchInt", cases, name)))
      .toEqual(['Case "1" already exists.', 'Case "1" already exists.']);
    expect(flowSwitchCaseRefusal("flow.switchInt", cases, "two")).toBe("Enter a whole number.");
    expect([flowSwitchCaseRefusal("flow.switchString", ["a"], "a"), flowSwitchCaseRefusal("flow.switchString", ["a"], "b")])
      .toEqual(['Case "a" already exists.', undefined]);
  });
});

describe("flowSwitchCaseListValues", () => {
  it("normalizes Switch on Int case rows for NamedListEditor", () => {
    expect(
      flowSwitchCaseListValues("flow.switchInt", { cases: [1, "", 1, "2"] }),
    ).toEqual(["1", "2"]);
    expect(
      patchFlowSwitchCases("flow.switchInt", ["3", "", "3", "x", "4"]),
    ).toEqual({ cases: [3, 4] });
  });

  it("normalizes Switch on String case rows for NamedListEditor", () => {
    expect(
      flowSwitchCaseListValues("flow.switchString", {
        cases: ["idle", "", "a/b", "idle"],
      }),
    ).toEqual(["idle", "a/b"]);
    expect(
      patchFlowSwitchCases("flow.switchString", ["run", "", "run", "jump"]),
    ).toEqual({ cases: ["run", "jump"] });
  });

  it("ignores unrelated node types", () => {
    expect(isFlowSwitchTypeId("flow.branch")).toBe(false);
    expect(isFlowSwitchTypeId("flow.switchInt")).toBe(true);
    expect(flowSwitchCaseListValues("flow.branch", { cases: ["1"] })).toEqual(
      [],
    );
    expect(patchFlowSwitchCases("flow.branch", ["1"])).toEqual({});
  });
});

describe("connectedInputPinIds", () => {
  it("collects target handles on the inspected node", () => {
    expect(
      connectedInputPinIds(
        [
          { target: "add", targetHandle: "a" },
          { target: "add", targetHandle: "b" },
          { target: "other", targetHandle: "a" },
          { target: "add" },
        ],
        "add",
      ),
    ).toEqual(new Set(["a", "b"]));
  });
});

describe("pinsFromNodeData", () => {
  it("reads hydrated __pins and ignores missing metadata", () => {
    const pins = [pin("a", "a", "in", FLOAT), pin("out", "out", "out", FLOAT)];
    expect(pinsFromNodeData({ __pins: pins })).toEqual(pins);
    expect(pinsFromNodeData({})).toEqual([]);
  });
});

describe("inspectorLiteralPinDefaults", () => {
  it("H25: editing a Title Case pin updates its existing canonical default", () => {
    const pins = [pin("in", "In", "in", FLOAT)];
    let data: Record<string, unknown> = { __pins: pins, "default:in": 0 };
    const rows = pinDefaultPropertyRows(inspectorLiteralPinDefaults({ id: "literal", data }, []), (patch) => { data = { ...data, ...patch }; });
    const row = rows[0]!;
    if (row.kind !== "number") throw new Error("Expected Float input");
    row.onChange(42);
    expect(inspectorLiteralPinDefaults({ id: "literal", data }, [])[0]!.value).toBe(42);
    expect(data["default:in"]).toBe(42);
  });
  it("shows an unset pin's catalog default and resets to it, not to the type's", () => {
    const pins = [pin("a", "A", "in", FLOAT), pin("b", "B", "in", FLOAT, "data", false, 1)];
    const rows = pinDefaultPropertyRows(inspectorLiteralPinDefaults({ id: "add", data: { __pins: pins } }, []), vi.fn());
    expect(rows.map((row) => [row.id, "value" in row ? row.value : undefined, "defaultValue" in row ? row.defaultValue : undefined]))
      .toEqual([["a", 0, 0], ["b", 1, 1]]);
  });

  it("hides defaults for connected applicable inputs", () => {
    const pins = [
      pin("a", "a", "in", FLOAT),
      pin("b", "b", "in", FLOAT),
      pin("out", "out", "out", FLOAT),
    ];
    const listed = inspectorLiteralPinDefaults(
      {
        id: "add",
        data: { __pins: pins, "default:b": 9 },
      },
      [{ target: "add", targetHandle: "a" }],
    );
    expect(listed).toEqual([
      { pinId: "b", name: "b", type: FLOAT, value: 9 },
    ]);
  });

  it("lists classRef defaults and hides objectRef instance pins", () => {
    const listed = inspectorLiteralPinDefaults(
      {
        id: "spawn",
        data: {
          __pins: [
            pin("classId", "classId", "in", classRef("Actor")),
            pin("target", "target", "in", objectRef("Actor")),
          ],
          "default:classId": "Pawn",
        },
      },
      [],
    );
    expect(listed).toEqual([
      { pinId: "classId", name: "classId", type: classRef("Actor"), value: "Pawn" },
    ]);
  });
});

describe("pinDefaultPropertyRows", () => {
  it("leaves authored string fields editable regardless of input-related names", () => {
    const patch = vi.fn();
    const rows = pinDefaultPropertyRows([
      { pinId: "device", name: "Input Device", type: STRING, value: "Custom" },
      { pinId: "action", name: "action", type: STRING, value: "Describe" },
    ], patch);
    expect(rows.every((row) => row.kind === "text")).toBe(true);
    const row = rows[0]!;
    if (row.kind !== "text") throw new Error("Expected text");
    row.onChange("My Device");
    expect(patch).toHaveBeenCalledWith({ "default:device": "My Device" });
  });

  it("maps applicable pin defaults onto property-grid rows and writes default: keys", () => {
    const onPatch = vi.fn();
    const rows = pinDefaultPropertyRows(
      [
        { pinId: "a", name: "a", type: FLOAT, value: 2 },
        { pinId: "msg", name: "message", type: STRING, value: "hi" },
        { pinId: "uv", name: "uv", type: VEC2, value: { x: 1, y: 2 } },
        {
          pinId: "tint",
          name: "tint",
          type: COLOR,
          value: { x: 1, y: 0, z: 0, w: 0.5 },
        },
      ],
      onPatch,
    );
    expect(rows).toMatchObject([
      { kind: "number", id: "a", label: "a", value: 2 },
      { kind: "text", id: "msg", label: "message", value: "hi" },
      { kind: "vector3", id: "uv", label: "uv", value: [1, 2, 0], axes: ["X", "Y"] },
      // With its alpha: a pin whose default is transparent would otherwise stay invisible whatever color is typed.
      { kind: "color4", id: "tint", label: "tint", value: [1, 0, 0, 0.5] },
    ]);
    const numberRow = rows[0];
    if (numberRow?.kind === "number") numberRow.onChange(4);
    expect(onPatch).toHaveBeenCalledWith({ "default:a": 4 });
    const colorRow = rows[3];
    if (colorRow?.kind === "color4") colorRow.onChange([0, 1, 0, 0.75]);
    expect(onPatch).toHaveBeenCalledWith({
      "default:tint": { x: 0, y: 1, z: 0, w: 0.75 },
    });
  });

  it("maps vec4 to four-axis scrubs and enumRef to member options", () => {
    const onPatch = vi.fn();
    const rows = pinDefaultPropertyRows(
      [
        {
          pinId: "offset",
          name: "offset",
          type: VEC4,
          value: { x: 1, y: 2, z: 3, w: 4 },
        },
        {
          pinId: "state",
          name: "state",
          type: enumRef("enum-1"),
          value: "Idle",
        },
      ],
      onPatch,
      {
        enumMembers: { "enum-1": choices("None", "Idle", "Run") },
      },
    );
    expect(rows).toMatchObject([
      {
        kind: "vector3",
        id: "offset",
        value: [1, 2, 3, 4],
        axes: ["X", "Y", "Z", "W"],
      },
      { kind: "enum", id: "state", label: "state", value: "Idle" },
    ]);
    const vec = rows[0];
    if (vec?.kind === "vector3") {
      vec.onChange([9, 8, 7, 6]);
    }
    expect(onPatch).toHaveBeenCalledWith({
      "default:offset": { x: 9, y: 8, z: 7, w: 6 },
    });
    const state = rows[1];
    if (state?.kind === "enum") {
      expect(state.options.map((option) => option.value)).toEqual([
        "None",
        "Idle",
        "Run",
      ]);
      state.onChange("Run");
    }
    expect(onPatch).toHaveBeenCalledWith({ "default:state": "Run" });
  });

  it.each([undefined, ""])("shows an enumRef pin with value %o as the first member, which Reset restores", (value) => {
    const rows = pinDefaultPropertyRows(
      [{ pinId: "state", name: "state", type: enumRef("enum-1"), value }],
      vi.fn(),
      { enumMembers: { "enum-1": choices("Idle", "Run") } },
    );
    expect(rows[0]).toMatchObject({ kind: "enum", value: "Idle", defaultValue: "Idle" });
    if (rows[0]?.kind === "enum") {
      expect(rows[0].options.map((option) => option.value)).toEqual(["Idle", "Run"]);
    }
  });

  it("keeps a stored value naming a member the Enum no longer has, as Missing Member with the Enum's no longer has message", () => {
    const rows = pinDefaultPropertyRows(
      [
        {
          pinId: "state",
          name: "state",
          type: enumRef("enum-1"),
          value: "m-gone",
        },
      ],
      vi.fn(),
      { enumMembers: { "enum-1": [{ id: "m-idle", name: "Idle" }] }, schemas: { enums: { "enum-1": { name: "Stance", members: [{ id: "m-idle", name: "Idle", value: 0 }] } }, structs: {} } },
    );
    expect(rows[0]).toMatchObject({
      kind: "enum", value: "m-gone",
      options: [{ value: "m-idle", label: "Idle" }, { value: "m-gone", label: "Missing Member" }],
      error: "Stance no longer has the member this value was for. Choose another member",
    });
  });

  it("lists an Enum's members by id, labelled by name, so the value it writes is the member's id", () => {
    const onPatch = vi.fn();
    const [row] = pinDefaultPropertyRows([{ pinId: "state", name: "state", type: enumRef("enum-1"), value: "m-run" }], onPatch,
      { enumMembers: { "enum-1": [{ id: "m-idle", name: "Idle" }, { id: "m-run", name: "Run" }] } });
    expect(row).toMatchObject({ kind: "enum", value: "m-run", options: [{ value: "m-idle", label: "Idle" }, { value: "m-run", label: "Run" }] });
    expect(row).not.toHaveProperty("error");
    if (row?.kind === "enum") row.onChange("m-idle");
    expect(onPatch).toHaveBeenCalledWith({ "default:state": "m-idle" });
  });

  it("maps classRef defaults to class picker rows and skips object refs", () => {
    const onPatch = vi.fn();
    const onPickClass = vi.fn();
    const rows = pinDefaultPropertyRows(
      [
        {
          pinId: "classId",
          name: "classId",
          type: classRef("Actor"),
          value: "Pawn",
        },
        {
          pinId: "target",
          name: "target",
          type: objectRef("Actor"),
          value: "Hero",
        },
      ],
      onPatch,
      {
        classEntries: [
          { id: "Actor", name: "Actor" },
          { id: "Pawn", name: "Pawn" },
        ],
        onPickClass,
      },
    );
    expect(rows).toMatchObject([
      {
        kind: "asset",
        id: "classId",
        label: "classId",
        value: "Pawn",
        displayLabel: "Pawn",
        displayType: "Class",
        visual: { classId: "Pawn", family: "class" },
      },
    ]);
    const row = rows[0];
    if (row?.kind === "asset") row.onPick();
    expect(onPickClass).toHaveBeenCalledWith("classId", "Actor");
  });

  it("shows the folder of a Class pin's pick where another Class has the same name", () => {
    const rows = pinDefaultPropertyRows(
      [{ pinId: "classId", name: "Class", type: classRef("Actor"), value: "Enemy_2" }],
      vi.fn(),
      { classEntries: [
        { id: "Enemy", name: "Enemy", path: "Content/Enemy.class.hasset" },
        { id: "Enemy_2", name: "Enemy", path: "Content/Forest/Enemy_2.class.hasset" },
      ] },
    );
    expect(rows[0]).toMatchObject({ value: "Enemy_2", displayLabel: "Enemy (Content/Forest)", displayTooltip: "Enemy (Enemy_2)" });
  });

  it("shows an unset Class pin as None while its base class still filters the picker", () => {
    const onPickClass = vi.fn();
    const rows = pinDefaultPropertyRows(
      [{ pinId: "classId", name: "Class", type: classRef("Actor"), value: "" }],
      vi.fn(),
      { classEntries: [{ id: "Actor", name: "Actor" }], onPickClass },
    );
    expect(rows[0]).toMatchObject({ kind: "asset", value: null, placeholder: "None" });
    expect(rows[0]).toMatchObject({ displayLabel: undefined });
    const row = rows[0];
    if (row?.kind === "asset") row.onPick();
    expect(onPickClass).toHaveBeenCalledWith("classId", "Actor");
  });

  it("names an unset asset pin's type in words as its placeholder", () => {
    for (const [assetType, placeholder] of [
      ["SceneLayer", "Scene Layer"],
      ["TimelineClip2D", "2D Timeline Clip"],
      ["MaterialInstance", "Material Instance"],
      ["", "Any Asset"],
    ] as const) {
      const rows = pinDefaultPropertyRows([{ pinId: "asset", name: "Asset", type: assetRef(assetType), value: "" }], vi.fn(), { assetEntries: [] });
      expect(rows[0], assetType).toMatchObject({ kind: "asset", placeholder });
    }
  });

  it("maps assetRef defaults to an AssetPicker row", () => {
    const onPatch = vi.fn();
    const onPickAsset = vi.fn();
    const rows = pinDefaultPropertyRows(
      [
        {
          pinId: "asset",
          name: "asset",
          type: assetRef("Audio"),
          value: "audio-1",
        },
      ],
      onPatch,
      {
        assetEntries: [{ id: "audio-1", name: "Jump", type: "Audio" }],
        onPickAsset,
      },
    );
    expect(rows).toMatchObject([
      {
        kind: "asset",
        id: "asset",
        label: "asset",
        value: "audio-1",
        displayLabel: "Jump",
        displayType: "Audio",
        visual: { assetType: "Audio" },
      },
    ]);
    const row = rows[0];
    if (row?.kind === "asset") row.onPick();
    expect(onPickAsset).toHaveBeenCalledWith("asset", "Audio");
  });
});

/** Id-less members (engine Enums, or a project Enum's test rows): each name is its id. */
function choices(...names: string[]) {
  return names.map((name) => ({ id: name, name }));
}

describe("collectEnumMembers", () => {
  it("reads Enum assets and lets open documents override registry members", () => {
    expect(
      collectEnumMembers(
        [
          {
            content: {
              kind: "enum",
              guid: "enum-1",
              members: [{ id: "m-idle", name: "Idle" }, { name: "Run" }],
            },
          },
        ],
        [
          {
            header: {
              guid: "enum-1",
              type: "Enum",
              payload: { members: [{ name: "None" }, { name: "Idle" }] },
            },
          },
          {
            header: {
              guid: "enum-2",
              type: "Enum",
              payload: { members: [{ name: "Red" }, { name: "Blue" }] },
            },
          },
        ],
      ),
    ).toMatchObject({
      "engine:Key": expect.arrayContaining(choices("KeyW", "MouseLeft", "Gamepad1Button0", "Gamepad1Axis0")),
      "engine:InputComponent": choices("X", "Y"),
      "engine:RenderMode": choices("pbr", "cel"),
      "engine:ScalabilityPreset": choices("low", "medium", "high", "ultra"),
      // A member's id is its stored id, else its name.
      "enum-1": [{ id: "m-idle", name: "Idle" }, { id: "Run", name: "Run" }],
      "enum-2": choices("Red", "Blue"),
      "engine:CollisionChannel": choices("All", "Static", "Dynamic", "Character", "Solid", "Triggers"),
    });
  });
});

describe("custom easing curves in enum lists", () => {
  const assets = [
    { path: "assets/Curves/Snap.class.hasset", header: { guid: "snap", type: "Class", name: "Snap", parentClass: "CustomEasingCurve" } },
    { path: "assets/Curves/Overshoot.class.hasset", header: { guid: "over", type: "Class", name: "Overshoot", parentClass: "Snap" } },
    { path: "assets/Hero.class.hasset", header: { guid: "hero", type: "Class", name: "Hero", parentClass: "Actor" } },
  ];

  it("lists the project's curve Classes after the members of exactly the three curve enums", () => {
    const members = collectEnumMembers([], assets);
    for (const guid of ["engine:EasingCurve", "engine:CurveInterpolation", "engine:Text2DAppearTransition"]) {
      expect(members[guid]!.slice(-2), guid).toEqual(choices("class:Overshoot", "class:Snap"));
    }
    expect(members["engine:EasingCurve"]![0]).toEqual({ id: "linear", name: "linear" });
    expect(members["engine:TweenSpace"]!.map((member) => member.id)).not.toContain("class:Snap");
    expect(Object.values(members).flat().filter((member) => member.id === "class:Hero")).toEqual([]);
  });

  it("labels a stored curve after its Class, keeping one whose Class is gone", () => {
    const enumMembers = collectEnumMembers([], assets);
    const options = (value: string) => {
      const [row] = variableDefaultPropertyRows("enum", value, vi.fn(), { typeClassId: "engine:EasingCurve", enumMembers });
      if (row?.kind !== "enum") throw new Error("Expected an enum row");
      return { value: row.value, options: row.options.slice(-3) };
    };
    expect(options("class:Snap")).toEqual({ value: "class:Snap", options: [
      { value: "bounceInOut", label: "Bounce In Out" },
      { value: "class:Overshoot", label: "Overshoot (Custom)" },
      { value: "class:Snap", label: "Snap (Custom)" },
    ] });
    expect(options("class:Deleted")).toEqual({ value: "class:Deleted", options: [
      { value: "class:Overshoot", label: "Overshoot (Custom)" },
      { value: "class:Snap", label: "Snap (Custom)" },
      { value: "class:Deleted", label: "Deleted (Custom)" },
    ] });
  });

  it("starts Make Enum's Value at the new Enum Type's first member", () => {
    const patch = vi.fn();
    const rows = enumNodePropertyRows("enum.make", { enumGuid: "mode", "default:value": "m-walk" }, patch, {
      enums: [{ guid: "team", name: "Team", members: [{ id: "m-red", name: "Red" }, { id: "m-blue", name: "Blue" }] }],
    });
    // Value is the node's own pin, edited with its other pin Defaults.
    expect(rows.map((row) => row.id)).toEqual(["enumGuid"]);
    (rows[0] as { onChange: (guid: string) => void }).onChange("team");
    expect(patch).toHaveBeenCalledWith(expect.objectContaining({ enumGuid: "team", "default:value": "m-red" }));
  });

  it("offers the curves as key interpolations in a curve value's editor", () => {
    const enumMembers = collectEnumMembers([], assets);
    const [row] = variableDefaultPropertyRows("struct", { Keys: [], Before: "constant", After: "constant" }, vi.fn(), {
      typeClassId: "engine:FloatCurve", enumMembers,
    });
    expect(row).toMatchObject({ kind: "value-curve", customEasingCurves: ["class:Overshoot", "class:Snap"] });
  });
});

describe("variableDefaultPropertyRows structs and enums", () => {
  it("keeps an Int whole, cutting off a typed fraction as a node's pin does, alone and in a Structure", () => {
    const onChange = vi.fn();
    const intRow = (rows: PropertyRow[]) => rows.find((row): row is Extract<PropertyRow, { kind: "number" }> => row.kind === "number")!;
    const row = intRow(variableDefaultPropertyRows("int", 1, onChange));
    expect(row.precision).toBe(0);
    row.onChange(2.7);
    row.onChange(-2.7);
    intRow(variableDefaultPropertyRows("struct", { hp: 1 }, onChange, {
      typeClassId: "stats", schemas: { enums: {}, structs: { stats: { name: "Stats", fields: [{ id: "hp", name: "Health", typeId: "int" }] } } },
    })).onChange(3.9);
    intRow(variableDefaultPropertyRows("float", 1, onChange)).onChange(2.7);
    expect(onChange.mock.calls.map(([value]) => value)).toEqual([2, -2, { hp: 3 }, 2.7]);
  });

  it("expands nested Structure fields as Title Case rows", () => {
    const onChange = vi.fn();
    const schemas = {
      enums: {
        "enum-team": {
          name: "Team",
          members: [
            { name: "Red", value: 1 },
            { name: "Blue", value: 2 },
          ],
        },
      },
      structs: {
        "struct-inner": {
          name: "Inner",
          fields: [{ id: "armor", name: "armor", typeId: "int" }],
        },
        "struct-stats": {
          name: "Stats",
          fields: [
            { id: "health", name: "health", typeId: "int" },
            { id: "team", name: "team", typeId: "enum", typeClassId: "enum-team" },
            { id: "inner", name: "inner", typeId: "struct", typeClassId: "struct-inner" },
          ],
        },
      },
    };
    const rows = variableDefaultPropertyRows(
      "struct",
      { health: 8, team: "Blue", inner: { armor: 3 } },
      onChange,
      {
        typeClassId: "struct-stats",
        schemas,
        enumMembers: { "enum-team": choices("Red", "Blue") },
      },
    );
    expect(rows.map((row) => row.label)).toEqual([
      "Health",
      "Team",
      "Inner Armor",
    ]);
    const health = rows[0];
    if (health?.kind === "number") health.onChange(10);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ health: 10, team: "Blue" }),
    );
  });

  it("stops expanding a Structure field that re-enters a Structure already shown", () => {
    const schemas = { enums: {}, structs: {
      node: { name: "Node", fields: [
        { id: "value", name: "value", typeId: "int" },
        { id: "next", name: "next", typeId: "struct", typeClassId: "node" },
        { id: "link", name: "link", typeId: "struct", typeClassId: "link" },
      ] },
      link: { name: "Link", fields: [
        { id: "weight", name: "weight", typeId: "float" },
        { id: "back", name: "back", typeId: "struct", typeClassId: "node" },
      ] },
    } };
    const rows = variableDefaultPropertyRows("struct", { value: 1 }, vi.fn(), { typeClassId: "node", schemas });
    expect(rows.map((row) => row.label)).toEqual(["Value", "Link Weight"]);
  });

  it("never scalar-edits array or map fields while editing a sibling Structure field", () => {
    const onChange = vi.fn();
    const value = { health: 8, prices: [10, 20], labels: [{ key: 7, value: "Rare" }] };
    const rows = variableDefaultPropertyRows("struct", value, onChange, {
      typeClassId: "stats",
      schemas: { enums: {}, structs: { stats: { name: "Stats", fields: [
        { id: "health", name: "health", typeId: "float" },
        { id: "prices", name: "prices", typeId: "float", container: "array" },
        { id: "labels", name: "labels", typeId: "string", container: "map", keyTypeId: "int" },
      ] } } },
    });
    expect(rows.map((row) => row.label)).toEqual(["Health"]);
    const health = rows[0];
    if (health?.kind !== "number") throw new Error("Expected health editor");
    health.onChange(12);
    expect(onChange).toHaveBeenCalledWith({ health: 12, prices: [10, 20], labels: [{ key: 7, value: "Rare" }] });
  });

  it("shows an Enum Select for a bound enum variable", () => {
    const onChange = vi.fn();
    const rows = variableDefaultPropertyRows("enum", "Blue", onChange, {
      typeClassId: "enum-team",
      enumMembers: { "enum-team": choices("Red", "Blue") },
    });
    expect(rows).toMatchObject([
      { kind: "enum", label: "Default", value: "Blue" },
    ]);
    const row = rows[0];
    if (row?.kind === "enum") {
      expect(row.options).toEqual([
        { value: "Red", label: "Red" },
        { value: "Blue", label: "Blue" },
      ]);
    }
  });
});

describe("enumNodePropertyRows", () => {
  it("disables the type select when a wired guid is present", () => {
    const onPatch = vi.fn();
    const rows = enumNodePropertyRows(
      "enum.switch",
      { enumGuid: "enum-team" },
      onPatch,
      {
        enums: [{ guid: "enum-team", name: "Team", members: [{ name: "Red" }] }],
        typeSelectDisabled: true,
      },
    );
    expect(rows[0]).toMatchObject({
      id: "enumGuid",
      disabled: true,
      value: "enum-team",
    });
  });

  it("retitles Select and binds Index default when Enum Type changes", () => {
    const onPatch = vi.fn();
    const rows = enumNodePropertyRows(
      "enum.select",
      { enumGuid: "enum-team" },
      onPatch,
      {
        enums: [
          {
            guid: "enum-team",
            name: "Team",
            members: [{ name: "Red" }],
          },
          {
            guid: "enum-mode",
            name: "Mode",
            members: [{ name: "Idle" }, { name: "Run" }],
          },
        ],
      },
    );
    const typeRow = rows[0];
    expect(typeRow?.kind).toBe("enum");
    if (typeRow?.kind === "enum") {
      typeRow.onChange("enum-mode");
    }
    expect(onPatch).toHaveBeenCalledWith({
      enumGuid: "enum-mode",
      members: [{ name: "Idle" }, { name: "Run" }],
      "default:index": "Idle",
      title: "Select Mode",
    });
  });
});

describe("connectedEnumGuidFromSerialized", () => {
  it("reads the guid from a wired enumRef pin", () => {
    expect(
      connectedEnumGuidFromSerialized(
        {
          nodes: [
            {
              id: "make",
              data: {
                __pins: [
                  {
                    id: "out",
                    name: "out",
                    kind: "data",
                    direction: "out",
                    type: { kind: "enumRef", guid: "enum-team" },
                  },
                ],
              },
            },
            { id: "sw", data: {} },
          ],
          edges: [
            {
              source: "make",
              target: "sw",
              sourceHandle: "out",
              targetHandle: "value",
            },
          ],
        },
        "sw",
      ),
    ).toBe("enum-team");
  });
});

describe("nodeStatePropertyRows", () => {
  const OPTIONS = [
    { value: "enabled", label: "Enabled" },
    { value: "disabled", label: "Disabled" },
    { value: "developmentOnly", label: "Development Only" },
  ];

  it("shows Print as Development Only by default and stores nothing when set back to it", () => {
    const onPatch = vi.fn();
    const rows = nodeStatePropertyRows("debug.print", {}, onPatch);
    expect(rows).toEqual([
      expect.objectContaining({
        kind: "enum", id: "nodeState", label: "Node State", value: "developmentOnly", defaultValue: "developmentOnly", options: OPTIONS,
      }),
    ]);
    const row = rows[0]!;
    if (row.kind !== "enum") throw new Error("Node State is an enum row");
    row.onChange("enabled");
    expect(onPatch).toHaveBeenLastCalledWith({ enabledState: "enabled", autoDisabled: undefined });
    row.onChange("developmentOnly");
    expect(onPatch).toHaveBeenLastCalledWith({ enabledState: undefined, autoDisabled: undefined });
    expect(nodeStatePropertyRows("debug.drawLine", {}, onPatch)[0]).toMatchObject({ value: "developmentOnly" });
  });

  it("shows a stored state over the type default, and a user choice clears the auto-disabled mark", () => {
    const onPatch = vi.fn();
    expect(nodeStatePropertyRows("debug.log", {}, onPatch)[0]).toMatchObject({ value: "enabled", defaultValue: "enabled" });
    expect(nodeStatePropertyRows("debug.log", { enabledState: "disabled" }, onPatch)[0]).toMatchObject({ value: "disabled" });
    const event = nodeStatePropertyRows("flow.event.tick", { autoDisabled: true }, onPatch)[0]!;
    if (event.kind !== "enum") throw new Error("Node State is an enum row");
    event.onChange("disabled");
    expect(onPatch).toHaveBeenLastCalledWith({ enabledState: "disabled", autoDisabled: undefined });
  });

  it("has no row for a node without a state", () => {
    expect(nodeStatePropertyRows("flow.function.input", {}, vi.fn())).toEqual([]);
    expect(nodeStatePropertyRows("flow.reroute", {}, vi.fn())).toEqual([]);
  });
});

describe("logNodePropertyRows", () => {
  it("exposes Log severity and category as node properties", () => {
    const onPatch = vi.fn();
    const rows = logNodePropertyRows(
      { severity: "warning", category: "Combat" },
      onPatch,
    );
    expect(rows).toMatchObject([
      { kind: "enum", id: "severity", label: "severity", value: "warning" },
      { kind: "text", id: "category", label: "category", value: "Combat" },
    ]);
    const severity = rows[0];
    if (severity?.kind === "enum") severity.onChange("error");
    expect(onPatch).toHaveBeenCalledWith({ severity: "error" });
  });
});

describe("parameter type conversion", () => {
  it("keeps enum parameters and maps them onto string pins", () => {
    expect(parameterTypeFromPin("enum")).toBe("enum");
    expect(pinTypeFromParameterType("enum")).toEqual(STRING);
  });
});

describe("commandParameterRows", () => {
  it("keeps a parameter's row id while its name is typed", () => {
    // The parameter editor keys the name input on the row id.
    const typing = ["", "a", "am", "amount"].map((name) => commandParameterRows([{ name, type: "int" }])[0]?.id);
    expect(new Set(typing).size).toBe(1);
    expect(commandParameterRows([{ name: "b" }, { name: "a" }], ["row-a", "row-b"]).map((row) => row.id))
      .toEqual(["row-a", "row-b"]);
  });
});

describe("variableDefaultPropertyRows", () => {
  it("maps bool, number, text, and vector defaults onto PropertyGrid rows", () => {
    const onChange = vi.fn();
    const boolRows = variableDefaultPropertyRows("bool", true, onChange);
    expect(boolRows).toMatchObject([
      { kind: "boolean", id: "default", label: "Default", value: true },
    ]);
    const boolRow = boolRows[0];
    if (boolRow?.kind === "boolean") boolRow.onChange(false);
    expect(onChange).toHaveBeenCalledWith(false);

    const numberRows = variableDefaultPropertyRows("float", 8, onChange);
    expect(numberRows).toMatchObject([
      { kind: "number", id: "default", label: "Default", value: 8 },
    ]);

    const textRows = variableDefaultPropertyRows("string", "hello", onChange);
    expect(textRows).toMatchObject([
      { kind: "text", id: "default", label: "Default", value: "hello" },
    ]);
    const textRow = textRows[0];
    if (textRow?.kind === "text") textRow.onChange("world");
    expect(onChange).toHaveBeenCalledWith("world");

    const vecRows = variableDefaultPropertyRows(
      "vec3",
      { x: 1, y: 2, z: 3 },
      onChange,
    );
    expect(vecRows).toMatchObject([
      {
        kind: "vector3",
        id: "default",
        label: "Default",
        value: [1, 2, 3],
        axes: ["X", "Y", "Z"],
      },
    ]);
  });

  it("omits a Default row for object and class variables", () => {
    expect(variableDefaultPropertyRows("object", null, vi.fn())).toEqual([]);
    expect(variableDefaultPropertyRows("class", "Actor", vi.fn())).toEqual([]);
    expect(variableDefaultPropertyRows("wildcard", null, vi.fn())).toEqual([]);
    expect(
      variableDefaultPropertyRows("float", 1, vi.fn(), { container: "array" }),
    ).toEqual([]);
    expect(
      variableDefaultPropertyRows("float", 1, vi.fn(), { container: "map" }),
    ).toEqual([]);
  });

  it("maps asset defaults onto an AssetPicker Default row", () => {
    const onChange = vi.fn();
    const onPickAsset = vi.fn();
    const rows = variableDefaultPropertyRows("asset", "audio-1", onChange, {
      typeClassId: "Audio",
      assetEntries: [{ id: "audio-1", name: "Jump", type: "Audio" }],
      onPickAsset,
    });
    expect(rows).toMatchObject([
      {
        kind: "asset",
        id: "default",
        label: "Default",
        value: "audio-1",
        displayLabel: "Jump",
        displayType: "Audio",
      },
    ]);
    const row = rows[0];
    if (row?.kind === "asset") row.onPick();
    expect(onPickAsset).toHaveBeenCalledWith("default", "Audio");
  });

  it("labels per-entry default rows and can pick a Class value", () => {
    const onChange = vi.fn();
    const onPickClass = vi.fn();
    const rows = variableDefaultPropertyRows("class", "Actor", onChange, {
      typeClassId: "Actor",
      classEntries: [{ id: "Actor", name: "Actor" }],
      onPickClass,
      label: "Item 1",
      pinId: "item-0",
    });
    expect(rows).toMatchObject([
      {
        kind: "asset",
        id: "item-0",
        label: "Item 1",
        value: "Actor",
      },
    ]);
    const row = rows[0];
    if (row?.kind === "asset") row.onPick();
    expect(onPickClass).toHaveBeenCalledWith("item-0", "Actor");
  });
});

describe("Data Tree Entry rows", () => {
  const REF = "engine:DataTreeEntry";
  const schemas = mergeEngineTypeSchemas({
    structs: { loadout: { name: "Loadout", fields: [{ id: "f-main", name: "Main", typeId: "struct", typeClassId: REF }] } },
    dataEntryPaths: {
      items: { name: "Items", paths: { "i-sword": "Weapons/Blade" } },
      other: { name: "Other", paths: { "o-blade": "Weapons/Blade" } },
      empty: { name: "Empty", paths: {} },
    },
  });
  const stored = { Tree: "items", Entry: "Weapons/Sword", EntryId: "i-sword" };
  const rowsOf = (typeClassId: string, value: unknown, onChange: (value: unknown) => void, onPickAsset: ((id: string, type: string) => void) | undefined = vi.fn()) =>
    variableDefaultPropertyRows("struct", value, onChange, { typeClassId, schemas, onPickAsset });
  type AssetRow = Extract<PropertyRow, { kind: "asset" }>;
  type CustomRow = Extract<PropertyRow, { kind: "custom" }>;

  it("are a Tree of Data Trees and an Entry, named after the field that holds them", () => {
    const pick = vi.fn();
    const [tree, entry] = rowsOf(REF, stored, vi.fn(), pick) as [AssetRow, CustomRow];
    expect([tree.label, tree.kind, tree.value, tree.assetTypes]).toEqual(["Tree", "asset", "items", ["DataTree"]]);
    expect([entry.label, entry.kind]).toEqual(["Entry", "custom"]);
    tree.onPick?.();
    expect(pick).toHaveBeenCalledWith(tree.id, "DataTree");
    expect(rowsOf("loadout", { "f-main": stored }, vi.fn()).map((row) => row.label)).toEqual(["Main Tree", "Main Entry"]);
    expect(pinDefaultPropertyRows([{ pinId: "in", name: "In", type: { kind: "structRef", guid: REF }, value: stored }], vi.fn(), { onPickAsset: pick }).map((row) => row.label))
      .toEqual(["In Tree", "In Entry"]);
  });

  it.each([
    ["keeps the entry, by its new id, when the other tree has one at its current path", "other", { Tree: "other", Entry: "Weapons/Blade", EntryId: "o-blade" }],
    ["clears the entry when the other tree has none there", "empty", { Tree: "empty", Entry: "" }],
    ["clears the value for None", "", { Tree: "", Entry: "" }],
    ["stores the entry's current path for the same tree", "items", { ...stored, Entry: "Weapons/Blade" }],
  ])("another Tree %s", (_name, tree, expected) => {
    const onChange = vi.fn();
    (rowsOf(REF, stored, onChange)[0] as AssetRow).onChange(tree);
    expect(onChange).toHaveBeenCalledWith(expected);
    const nested = vi.fn();
    (rowsOf("loadout", { "f-main": stored }, nested)[0] as AssetRow).onChange(tree);
    expect(nested).toHaveBeenCalledWith({ "f-main": expected });
  });

  it("give Entry's Reset the default's entry with its id, and no rows where no asset can be picked", () => {
    const onChange = vi.fn();
    const entry = rowsOf(REF, { Tree: "items", Entry: "" }, onChange)[1] as CustomRow;
    entry.onChange!((rowsOf(REF, stored, vi.fn())[1] as CustomRow).value);
    expect(onChange).toHaveBeenCalledWith({ ...stored, Entry: "Weapons/Blade" });
    expect(variableDefaultPropertyRows("struct", stored, vi.fn(), { typeClassId: REF, schemas })).toEqual([]);
  });

  it.each([
    ["the entry at the default's path in the value's own Tree, by its id there", "other", { Entry: "Weapons/Blade", EntryId: "i-sword" }, { Tree: "other", Entry: "Weapons/Blade", EntryId: "o-blade" }],
    ["no entry when its own Tree has none there", "empty", { Entry: "Weapons/Blade", EntryId: "i-sword" }, { Tree: "empty", Entry: "" }],
    ["the default's entry when it is of the same Tree", "items", { Entry: "Weapons/Sword", EntryId: "i-sword" }, { Tree: "items", Entry: "Weapons/Blade", EntryId: "i-sword" }],
  ])("give a Reset of Entry alone, to a default of a level above, %s", (_name, tree, inherited, expected) => {
    const onChange = vi.fn();
    (rowsOf(REF, { Tree: tree, Entry: "" }, onChange)[1] as CustomRow).onChange!(inherited);
    expect(onChange).toHaveBeenCalledWith(expected);
  });

  it("offer the entries of the literal Tree to the Entry pin of Make and Set Members of this type alone", () => {
    const trees = [{ guid: "items", name: "Items", type: "DataTree" as const, entries: [{ id: "i", path: "Sword", parentPath: "", effectiveDefinitionGuid: null }] }];
    const data = { structGuid: REF, "default:Tree": "items" };
    for (const type of ["struct.make", "struct.setMembers"]) {
      expect(dataNodePathOptions(type, "Entry", data, trees)).toEqual({ entries: trees[0]!.entries, includeRoot: false });
      expect(dataNodePathOptions(type, "Tree", data, trees)).toBeUndefined();
      expect(dataNodePathOptions(type, "Entry", { structGuid: REF }, trees)).toBeUndefined();
      expect(dataNodePathOptions(type, "Entry", { ...data, structGuid: "loadout" }, trees)).toBeUndefined();
      expect(dataNodePathOptions(type, "Entry", data, trees, (pin) => pin === "Tree")).toBeUndefined();
    }
  });
});
