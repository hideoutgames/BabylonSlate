import { describe, expect, it } from "vitest";
import { createDefaultMaterialDocument } from "./document";
import { lowerMaterialDocument } from "./lower";
import { newCustomGlslProperties } from "./custom-glsl";
import { createTypeResolver } from "./resolve";
import {
  listUnconnectedMaterialPinDefaults,
  materialPinDefaultPropertyKey,
  materialPinTypePropertyKey,
  readMaterialPinDefault,
  readMaterialPinType,
  setMaterialPinType,
} from "./pin-defaults";

describe("material pin defaults", () => {
  it("keys authored overrides by pin id", () => {
    expect(materialPinDefaultPropertyKey("roughness")).toBe("default:roughness");
  });

  it("reads an authored number-array override", () => {
    expect(
      readMaterialPinDefault({ "default:roughness": [0.8] }, "roughness"),
    ).toEqual([0.8]);
    expect(readMaterialPinDefault({}, "roughness")).toBeUndefined();
  });

  it("lists an unconnected generic default at the pin's own type, not its group's", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "vector", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: [1, 2, 3] } },
      { id: "add", type: "math.add", position: { x: 0, y: 0 }, properties: { "default:b": [0.5, 0.6, 0.7] } },
      { id: "mix", type: "math.mix", position: { x: 0, y: 0 }, properties: { "pinType:a": "vec3", "default:a": [0.5] } },
    );
    doc.edges.push({ id: "vector-add", sourceNodeId: "vector", sourcePinId: "out", targetNodeId: "add", targetPinId: "a" });
    // Add resolves Vector3 from its wire, but B is a Float pin: only its first component counts.
    expect(listUnconnectedMaterialPinDefaults(doc, "add")).toEqual([expect.objectContaining({ pinId: "b", type: "float", value: [0.5] })]);
    expect(listUnconnectedMaterialPinDefaults(doc, "mix").map((row) => [row.pinId, row.type, row.value])).toEqual([
      ["a", "vec3", [0.5, 0.5, 0.5]],
      ["b", "float", [1]],
      ["alpha", "float", [0.5]],
    ]);
  });

  it("reads a pin's own type, Float for a missing or unknown value", () => {
    expect(materialPinTypePropertyKey("b")).toBe("pinType:b");
    expect(readMaterialPinType({ "pinType:b": "vec2" }, "b")).toBe("vec2");
    expect(readMaterialPinType({ "pinType:b": "vec4" }, "a")).toBe("float");
    expect(readMaterialPinType({ "pinType:b": "texture" }, "b")).toBe("float");
    expect(readMaterialPinType({ "pinType:b": "float" }, "b")).toBe("float");
  });

  describe("setMaterialPinType", () => {
    const graph = (properties: Record<string, unknown>, type = "math.multiply") => ({
      nodes: [{ id: "node", type, position: { x: 0, y: 0 }, properties }],
      edges: [],
    });
    const propertiesAfter = (from: Record<string, unknown>, pinId: string, type: "float" | "vec2" | "vec3" | "vec4") =>
      setMaterialPinType(graph(from), "node", pinId, type)?.nodes[0]!.properties;

    it.each([
      ["Float 2 to Vector3", { "default:b": [2] }, "vec3", { "pinType:b": "vec3", "default:b": [2, 2, 2] }],
      ["Vector3 (1, 2, 3) to Float", { "pinType:b": "vec3", "default:b": [1, 2, 3] }, "float", { "default:b": [1] }],
      ["Vector2 (1, 2) to Vector4", { "pinType:b": "vec2", "default:b": [1, 2] }, "vec4", { "pinType:b": "vec4", "default:b": [1, 2, 0, 1] }],
    ] as const)("re-expresses the default when converting %s", (_label, from, type, expected) => {
      expect(propertiesAfter(from, "b", type)).toEqual(expected);
    });

    it("starts from the catalog default, and stores none while the new value is the catalog's own", () => {
      // Multiply's B defaults to 1: a Vector2 of (1, 1) is that default, so nothing is stored.
      expect(propertiesAfter({}, "b", "vec2")).toEqual({ "pinType:b": "vec2" });
      expect(propertiesAfter({ "pinType:b": "vec2" }, "b", "float")).toEqual({});
    });

    it("keeps other properties and pins, and changes nothing for a pin that has no own type", () => {
      expect(propertiesAfter({ "default:a": [3], other: true }, "b", "vec3")).toEqual({ "default:a": [3], other: true, "pinType:b": "vec3" });
      const unchanged = graph({ "pinType:b": "vec3" });
      expect(setMaterialPinType(unchanged, "node", "b", "vec3")).toBeNull();
      expect(setMaterialPinType(unchanged, "node", "out", "vec3")).toBeNull();
      expect(setMaterialPinType(unchanged, "missing", "b", "vec3")).toBeNull();
      expect(setMaterialPinType(graph({}, "texture.transformUv"), "node", "tiling", "vec3")).toBeNull();
      expect(setMaterialPinType(graph({ ...newCustomGlslProperties() }, "custom.glsl"), "node", "a", "vec3")).toBeNull();
    });
  });

  describe("own types in generic groups", () => {
    /** Multiply with A wired from `source` (if any) and B's own type set to `ownB`. */
    function multiply(source: "const.float" | "const.vec4" | null, ownB?: string, wireB = false) {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push({ id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: ownB ? { "pinType:b": ownB } : {} });
      if (source) {
        doc.nodes.push({ id: "source", type: source, position: { x: 0, y: 0 }, properties: {} });
        doc.edges.push({ id: "source-a", sourceNodeId: "source", sourcePinId: "out", targetNodeId: "mul", targetPinId: "a" });
        if (wireB) doc.edges.push({ id: "source-b", sourceNodeId: "source", sourcePinId: "out", targetNodeId: "mul", targetPinId: "b" });
      }
      return createTypeResolver(doc).genericOf("mul");
    }

    it.each([
      ["a wired Float and a Vector3 B", "const.float", "vec3", false, "vec3"],
      ["a wired Vector4 and a Vector3 B", "const.vec4", "vec3", false, "vec4"],
      ["nothing wired and a Vector2 B", null, "vec2", false, "vec2"],
      ["a Float wired into the Vector3 B too", "const.float", "vec3", true, "float"],
      ["a wired Float and a Float B", "const.float", undefined, false, "float"],
    ] as const)("resolves %s", (_label, source, ownB, wireB, expected) => {
      expect(multiply(source, ownB, wireB)).toBe(expected);
    });
  });

  it("lists catalog defaults for unconnected numeric and color pins", () => {
    const doc = createDefaultMaterialDocument();
    const listed = listUnconnectedMaterialPinDefaults(doc, "output");
    const byId = Object.fromEntries(listed.map((row) => [row.pinId, row]));
    expect(byId.baseColor).toBeUndefined();
    expect(byId.metallic).toMatchObject({
      name: "Metallic",
      type: "float",
      value: [0],
    });
    expect(byId.roughness).toMatchObject({
      name: "Roughness",
      type: "float",
      value: [0.5],
    });
    expect(byId.emissive).toMatchObject({
      colorHint: true,
      value: [0, 0, 0],
    });
    expect(byId.worldPositionOffset).toMatchObject({
      name: "World Position Offset",
      type: "vec3",
      value: [0, 0, 0],
    });
    // The two inputs the surface has its own values for are listed too, as blank until a value is typed.
    expect([byId.normal?.unset, byId.alphaClip?.unset, byId.metallic?.unset]).toEqual([true, true, undefined]);
    doc.nodes.find((node) => node.id === "output")!.properties = { "default:alphaClip": [0] };
    expect(listUnconnectedMaterialPinDefaults(doc, "output").find((row) => row.pinId === "alphaClip")).toMatchObject({ value: [0], unset: false });
  });

  it("lists the Vector4 and Vector2 defaults of the User Interface nodes, and their element pins as blank", () => {
    const doc = createDefaultMaterialDocument("Panel", "ui");
    doc.nodes.push(
      { id: "box", type: "ui.roundedRectangle", position: { x: 0, y: 0 }, properties: {} },
      { id: "bar", type: "ui.linearProgress", position: { x: 0, y: 0 }, properties: {} },
    );
    expect(listUnconnectedMaterialPinDefaults(doc, "box").map((row) => [row.pinId, row.type, row.unset ? "blank" : row.value])).toEqual([
      ["position", "vec2", "blank"],
      ["size", "vec2", "blank"],
      ["radius", "vec4", [8, 8, 8, 8]],
      ["border", "float", [0]],
    ]);
    expect(listUnconnectedMaterialPinDefaults(doc, "bar").map((row) => [row.pinId, row.type, row.unset ? "blank" : row.value])).toEqual([
      ["uv", "vec2", "blank"],
      ["progress", "float", [0.5]],
      ["direction", "vec2", [1, 0]],
    ]);
  });

  it("widens a short authored vector the same way for Details and the shader", () => {
    const doc = createDefaultMaterialDocument();
    const output = doc.nodes.find((node) => node.id === "output")!;
    output.properties = { "default:worldPositionOffset": [1, 2] };
    const listed = listUnconnectedMaterialPinDefaults(doc, "output");
    expect(listed.find((row) => row.pinId === "worldPositionOffset")?.value).toEqual([1, 2, 0]);
    const lowered = lowerMaterialDocument(doc);
    // (A Material Output literal is also marked hoisted, for programs that read the Material record.)
    expect(lowered.ok && lowered.plan.outputs.worldPositionOffset).toMatchObject({
      kind: "constant",
      type: "vec3",
      value: [1, 2, 0],
    });
  });

  it("uses the authored override and omits a pin once it is wired", () => {
    const doc = createDefaultMaterialDocument();
    const output = doc.nodes.find((node) => node.id === "output")!;
    output.properties = { "default:metallic": [0.25] };
    const listed = listUnconnectedMaterialPinDefaults(doc, "output");
    expect(listed.find((row) => row.pinId === "metallic")?.value).toEqual([
      0.25,
    ]);
    expect(listed.some((row) => row.pinId === "baseColor")).toBe(false);
  });
});
