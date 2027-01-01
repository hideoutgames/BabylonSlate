import { describe, expect, it } from "vitest";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  normalizeMaterialDocument,
  type MaterialDocument,
} from "./document";
import { newCustomGlslProperties } from "./custom-glsl";
import { lowerMaterialDocument, materialCompileKeyFromLowering, MATERIAL_MAX_OPERATIONS } from "./lower";
import { isPerInstanceParameter } from "./parameters";

const materialCompileKey = (document: MaterialDocument) => materialCompileKeyFromLowering(document, lowerMaterialDocument(document));

function surfaceWithMultiply(): MaterialDocument {
  const doc = createDefaultMaterialDocument();
  doc.nodes.push(
    {
      id: "tint",
      type: "const.vec3",
      position: { x: 0, y: 0 },
      properties: { value: [1, 0, 0] },
    },
    {
      id: "mul",
      type: "math.multiply",
      position: { x: 0, y: 0 },
      properties: {},
    },
  );
  doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
  doc.edges.push(
    {
      id: "e-color-mul",
      sourceNodeId: "baseColor",
      sourcePinId: "out",
      targetNodeId: "mul",
      targetPinId: "a",
    },
    {
      id: "e-tint-mul",
      sourceNodeId: "tint",
      sourcePinId: "out",
      targetNodeId: "mul",
      targetPinId: "b",
    },
    {
      id: "e-mul-out",
      sourceNodeId: "mul",
      sourcePinId: "out",
      targetNodeId: "output",
      targetPinId: "baseColor",
    },
  );
  return doc;
}

describe("material lowering", () => {
  it("preserves the normal fallback through saving and invalidates both material cache keys", () => {
    const doc = createDefaultMaterialDocument();
    const model = lowerMaterialDocument(doc);
    const flatDoc = normalizeMaterialDocument(JSON.parse(JSON.stringify({ ...doc, defaultNormals: "flat" })));
    const flat = lowerMaterialDocument(flatDoc);
    expect(model.ok && flat.ok).toBe(true);
    if (!model.ok || !flat.ok) return;
    expect(model.plan.defaultNormals).toBe("model");
    expect(flat.plan.defaultNormals).toBe("flat");
    expect(flat.plan.outputs.normal).toBeNull();
    expect(flat.plan.hash).not.toBe(model.plan.hash);
    expect(materialCompileKey(flatDoc)).not.toBe(materialCompileKey(doc));
    expect(normalizeMaterialDocument({ ...doc, defaultNormals: "invalid" }).defaultNormals).toBe("model");
  });
  it("lowers the default surface material to a build plan", () => {
    const plan = lowerMaterialDocument(createDefaultMaterialDocument());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.plan.domain).toBe("surface");
    expect(plan.plan.outputs.baseColor).not.toBeNull();
  });

  it("lowers the default User Interface material to its Color and Opacity outputs", () => {
    const plan = lowerMaterialDocument(createDefaultMaterialDocument("Panel", "ui"));
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.plan.domain).toBe("ui");
    expect(Object.keys(plan.plan.outputs).sort()).toEqual(["color", "opacity"]);
    expect(plan.plan.outputs.color).toEqual({ kind: "operation", operationId: "color", pinId: "out" });
    expect(plan.plan.outputs.opacity).toEqual({ kind: "constant", type: "float", value: [1], hoisted: true });
  });

  it("omits the unwired element pins of the User Interface nodes and keeps their vector defaults", () => {
    const doc = createDefaultMaterialDocument("Panel", "ui");
    doc.nodes.push(
      { id: "box", type: "ui.roundedRectangle", position: { x: 0, y: 0 }, properties: {} },
      { id: "oval", type: "ui.ellipse", position: { x: 0, y: 0 }, properties: {} },
      { id: "bar", type: "ui.linearProgress", position: { x: 0, y: 0 }, properties: { "default:direction": [0, 1] } },
      { id: "pie", type: "ui.radialProgress", position: { x: 0, y: 0 }, properties: {} },
      { id: "a", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
      { id: "b", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
      { id: "c", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
    );
    doc.edges.push(
      { id: "box-a", sourceNodeId: "box", sourcePinId: "fill", targetNodeId: "a", targetPinId: "a" },
      { id: "oval-a", sourceNodeId: "oval", sourcePinId: "borderMask", targetNodeId: "a", targetPinId: "b" },
      { id: "bar-b", sourceNodeId: "bar", sourcePinId: "mask", targetNodeId: "b", targetPinId: "a" },
      { id: "pie-b", sourceNodeId: "pie", sourcePinId: "mask", targetNodeId: "b", targetPinId: "b" },
      { id: "a-c", sourceNodeId: "a", sourcePinId: "out", targetNodeId: "c", targetPinId: "a" },
      { id: "b-c", sourceNodeId: "b", sourcePinId: "out", targetNodeId: "c", targetPinId: "b" },
      { id: "c-out", sourceNodeId: "c", sourcePinId: "out", targetNodeId: "output", targetPinId: "opacity" },
    );
    const result = lowerMaterialDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inputs = (id: string) => result.plan.operations.find((operation) => operation.id === id)!.inputs;
    expect(inputs("box")).toEqual({
      radius: { kind: "constant", type: "vec4", value: [8, 8, 8, 8] },
      border: { kind: "constant", type: "float", value: [0] },
    });
    expect(inputs("oval")).toEqual({ border: { kind: "constant", type: "float", value: [0] } });
    expect(inputs("bar")).toEqual({
      progress: { kind: "constant", type: "float", value: [0.5] },
      direction: { kind: "constant", type: "vec2", value: [0, 1] },
    });
    expect(inputs("pie")).toEqual({
      progress: { kind: "constant", type: "float", value: [0.5] },
      startAngle: { kind: "constant", type: "float", value: [0] },
    });
  });

  it("refuses to lower a graph with errors", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "bogus",
      type: "math.doesNotExist",
      position: { x: 0, y: 0 },
      properties: {},
    });
    const plan = lowerMaterialDocument(doc);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.diagnostics.some((row) => row.severity === "error")).toBe(true);
  });

  it("orders operations so every input is produced before it is consumed", () => {
    const result = lowerMaterialDocument(surfaceWithMultiply());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const seen = new Set<string>();
    for (const operation of result.plan.operations) {
      for (const operand of Object.values(operation.inputs)) {
        if (operand.kind === "operation") {
          expect(seen.has(operand.operationId)).toBe(true);
        }
      }
      seen.add(operation.id);
    }
  });

  it("records the resolved generic type on each operation", () => {
    const result = lowerMaterialDocument(surfaceWithMultiply());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const multiply = result.plan.operations.find(
      (operation) => operation.nodeType === "math.multiply",
    );
    expect(multiply?.resolvedType).toBe("vec3");
  });

  it.each([
    ["a Vector3 B as its own (1, 2, 3)", "const.float", { "pinType:b": "vec3", "default:b": [1, 2, 3] }, "vec3", [1, 2, 3]],
    ["a Float B by its first component", "const.float", { "default:b": [1, 2, 3] }, "float", [1]],
    ["a Vector2 B in a Vector4 group as (x, y, 0, 1)", "const.vec4", { "pinType:b": "vec2", "default:b": [5, 6] }, "vec4", [5, 6, 0, 1]],
    ["a Float B in a Vector4 group on every channel", "const.vec4", { "default:b": [2] }, "vec4", [2, 2, 2, 2]],
  ] as const)("lowers an unwired generic input at its own type, widened to the group: %s", (_label, source, properties, type, value) => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "source", type: source, position: { x: 0, y: 0 }, properties: {} },
      { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: { ...properties } },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      { id: "e-source-mul", sourceNodeId: "source", sourcePinId: "out", targetNodeId: "mul", targetPinId: "a" },
      { id: "e-mul-out", sourceNodeId: "mul", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
    );
    const result = lowerMaterialDocument(doc);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const multiply = result.plan.operations.find((operation) => operation.nodeType === "math.multiply")!;
    // A Float B in a Float group stays a Float; a Vector3 B widens the group, so the node is a Vector3 Multiply.
    expect(multiply.resolvedType).toBe(source === "const.vec4" ? "vec4" : type);
    expect(multiply.inputs.b).toMatchObject({ kind: "constant", type, value });
  });

  it("keeps the program of a Material whose only change is an own type that leaves the literal as it was", () => {
    const withB = (properties: Record<string, unknown>) => {
      const doc = surfaceWithMultiply();
      doc.edges = doc.edges.filter((edge) => edge.targetPinId !== "b" || edge.targetNodeId !== "mul");
      doc.nodes.find((node) => node.id === "mul")!.properties = properties;
      const result = lowerMaterialDocument(doc);
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      return result.plan;
    };
    // In a Vector3 group, a Float 2 and a Vector3 (2, 2, 2) are the same literal.
    const float = withB({ "default:b": [2] });
    const vector = withB({ "pinType:b": "vec3", "default:b": [2, 2, 2] });
    expect(vector.programHash).toBe(float.programHash);
    expect(vector.valueHash).toBe(float.valueHash);
  });

  it("records an explicit conversion when a float feeds a vector pin", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "scalar",
        type: "const.float",
        position: { x: 0, y: 0 },
        properties: { value: [0.25] },
      },
      { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-color-mul",
        sourceNodeId: "baseColor",
        sourcePinId: "out",
        targetNodeId: "mul",
        targetPinId: "a",
      },
      {
        id: "e-scalar-mul",
        sourceNodeId: "scalar",
        sourcePinId: "out",
        targetNodeId: "mul",
        targetPinId: "b",
      },
      {
        id: "e-mul-out",
        sourceNodeId: "mul",
        sourcePinId: "out",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = lowerMaterialDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const multiply = result.plan.operations.find(
      (operation) => operation.nodeType === "math.multiply",
    )!;
    expect(multiply.inputs.b).toMatchObject({
      conversions: [{ from: "float", to: "vec3" }],
    });
  });

  it("falls back to the pin default when nothing is wired in", () => {
    const result = lowerMaterialDocument(createDefaultMaterialDocument());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // A Material Output literal is hoisted, unless a flag leaves it out of the code (a zero World Position Offset).
    expect(result.plan.outputs.roughness).toEqual({
      kind: "constant",
      type: "float",
      value: [0.5],
      hoisted: true,
    });
    expect(result.plan.outputs.worldPositionOffset).toEqual({
      kind: "constant",
      type: "vec3",
      value: [0, 0, 0],
    });
    expect(result.plan.outputFlags.identityWorldPositionOffset).toBe(true);
  });

  it.each([true, false])("preserves narrowing through nested function boundaries (wired=%s)", (wired) => {
    const inner = createDefaultMaterialFunctionDocument("Inner");
    inner.inputs[0] = { ...inner.inputs[0]!, type: "vec2", defaultValue: [0, 0] };
    inner.outputs[0]!.type = "vec4";
    const outer = createDefaultMaterialFunctionDocument("Outer");
    outer.inputs[0] = { ...outer.inputs[0]!, type: "vec4", defaultValue: [2, 3, 4, 5] };
    outer.outputs[0]!.type = "vec4";
    outer.nodes.push({ id: "inner", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "inner" } });
    outer.edges = [
      { id: "in", sourceNodeId: "inputs", sourcePinId: "in_value", targetNodeId: "inner", targetPinId: "in_value" },
      { id: "out", sourceNodeId: "inner", sourcePinId: "out_value", targetNodeId: "outputs", targetPinId: "out_value" },
    ];
    const doc = createDefaultMaterialDocument("Round Trip", "postProcess");
    doc.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "outer" } });
    doc.edges = [{ id: "result", sourceNodeId: "call", sourcePinId: "out_value", targetNodeId: "output", targetPinId: "color" }];
    if (wired) {
      doc.nodes.push({ id: "source", type: "const.vec4", position: { x: 0, y: 0 }, properties: { value: [2, 3, 4, 5] } });
      doc.edges.push({ id: "value", sourceNodeId: "source", sourcePinId: "out", targetNodeId: "call", targetPinId: "in_value" });
    }
    const result = lowerMaterialDocument(doc, { functions: { inner, outer } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.outputs.color).toEqual(wired ? {
      kind: "operation", operationId: "source", pinId: "out",
      conversions: [{ from: "vec4", to: "vec2" }, { from: "vec2", to: "vec4" }],
    } : { kind: "constant", type: "vec4", value: [2, 3, 0, 1] });

    inner.inputs[0]!.type = "vec3";
    const changed = lowerMaterialDocument(doc, { functions: { inner, outer } });
    expect(changed.ok).toBe(true);
    if (changed.ok) expect(changed.plan.hash).not.toBe(result.plan.hash);
  });

  it("converts declared Custom GLSL inputs independently of its output width", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "custom", type: "custom.glsl", position: { x: 0, y: 0 }, properties: {
      inputs: [{ id: "value", name: "Value", type: "vec2" }],
      outputs: [{ id: "out", name: "Out", type: "float" }],
      body: "return Value.x;",
    } });
    doc.edges = [
      { id: "in", sourceNodeId: "baseColor", sourcePinId: "out", targetNodeId: "custom", targetPinId: "value" },
      { id: "out", sourceNodeId: "custom", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
    ];
    const result = lowerMaterialDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.operations.find((operation) => operation.id === "custom")?.inputs.value).toMatchObject({ conversions: [{ from: "vec3", to: "vec2" }] });
    expect(result.plan.outputs.baseColor).toMatchObject({ conversions: [{ from: "float", to: "vec3" }] });
  });

  it("prefers an authored default:pinId over the catalog default", () => {
    const doc = createDefaultMaterialDocument();
    const output = doc.nodes.find((node) => node.type === "output.surface");
    expect(output).toBeDefined();
    output!.properties = { "default:roughness": [0.8] };
    const result = lowerMaterialDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.outputs.roughness).toEqual({
      kind: "constant",
      type: "float",
      value: [0.8],
      hoisted: true,
    });
  });

  it("drops nodes that do not reach the output", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "orphan",
      type: "math.sin",
      position: { x: 0, y: 0 },
      properties: {},
    });
    const result = lowerMaterialDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.plan.operations.some((operation) => operation.id === "orphan"),
    ).toBe(false);
  });

  it("produces the same hash for the same graph and a different one otherwise", () => {
    const first = lowerMaterialDocument(createDefaultMaterialDocument());
    const second = lowerMaterialDocument(createDefaultMaterialDocument());
    const changed = lowerMaterialDocument(surfaceWithMultiply());
    expect(first.ok && second.ok && changed.ok).toBe(true);
    if (!first.ok || !second.ok || !changed.ok) return;
    expect(first.plan.hash).toBe(second.plan.hash);
    expect(first.plan.hash).not.toBe(changed.plan.hash);
  });

  it("splits the hash into the graph's shape, whatever its node ids, and the values it binds", () => {
    const plan = (doc: MaterialDocument) => {
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(lowered.diagnostics.map((row) => row.code).join(", "));
      return lowered.plan;
    };
    /** A Base Color parameter times a texture's colour, with the parameter's name, default and texture given. */
    const textured = (options: { ids?: string; name?: string; tint?: number[]; texture?: string; filter?: "nearest"; literal?: number } = {}) => {
      const doc = createDefaultMaterialDocument();
      const id = (base: string) => `${options.ids ?? ""}${base}`;
      const tint = doc.nodes.find((node) => node.id === "baseColor")!;
      tint.type = "param.color";
      tint.properties = { name: options.name ?? "Tint", value: options.tint ?? [1, 1, 1, 1] };
      doc.nodes.push(
        { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: options.texture ?? "stone", ...(options.filter ? { filter: options.filter } : {}) } },
        { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
        { id: "half", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [options.literal ?? 0.5] } },
      );
      doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
      doc.edges.push(
        { id: "e1", sourceNodeId: "baseColor", sourcePinId: "rgb", targetNodeId: "mul", targetPinId: "a" },
        { id: "e2", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "mul", targetPinId: "b" },
        { id: "e3", sourceNodeId: "mul", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
        { id: "e4", sourceNodeId: "half", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" },
      );
      doc.nodes = doc.nodes.map((node) => ({ ...node, id: id(node.id) }));
      doc.edges = doc.edges.map((edge) => ({ ...edge, id: id(edge.id), sourceNodeId: id(edge.sourceNodeId), targetNodeId: id(edge.targetNodeId) }));
      return plan(doc);
    };
    const base = textured();
    const renamed = textured({ ids: "imported7_" });
    // The ids are content to the full hash (diagnostics anchor to them); the program and the values never see them.
    expect(renamed.hash).not.toBe(base.hash);
    expect([renamed.programHash, renamed.valueHash]).toEqual([base.programHash, base.valueHash]);
    // A parameter's name and default, a texture and its filter are bound values: one program.
    for (const values of [
      textured({ name: "Colour" }),
      textured({ tint: [0.2, 0.4, 0.6, 1] }),
      textured({ texture: "moss" }),
      textured({ filter: "nearest" }),
    ]) {
      expect(values.programHash).toBe(base.programHash);
      expect(values.valueHash).not.toBe(base.valueHash);
    }
    // Bound and unset Texture Parameters share one program hash (the compiler binds a neutral fallback when unset).
    const paramTexPlan = (textureGuid?: string) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push(
        { id: "tex", type: "param.texture", position: { x: 0, y: 0 }, properties: textureGuid ? { name: "Albedo", textureGuid } : { name: "Albedo" } },
        { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
      );
      doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
      doc.edges.push(
        { id: "e1", sourceNodeId: "tex", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
        { id: "e2", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
      );
      return plan(doc);
    };
    const [boundTex, unsetTex] = [paramTexPlan("stone"), paramTexPlan()];
    expect(unsetTex.programHash).toBe(boundTex.programHash);
    expect(unsetTex.valueHash).not.toBe(boundTex.valueHash);
    // A Material Output literal is hoisted into the Material record, so it is a bound value rather than code.
    const literal = textured({ literal: 0.25 });
    expect([literal.programHash, literal.valueHash === base.valueHash]).toEqual([base.programHash, false]);
    expect(plan(surfaceWithMultiply()).programHash).not.toBe(plan(createDefaultMaterialDocument()).programHash);
  });

  it("gives a texture's Color readers and its Data and Custom GLSL readers each their own upload, wired to its source", () => {
    const GLSL = { inputs: [{ id: "map", name: "Map", type: "texture" }], outputs: [{ id: "out", name: "Result", type: "float" }], body: "return texture2D(Map, vec2(0.5)).r;" };
    /** Readers of one Texture Parameter, or of the texture picked on the first of them, as `<colorSpace>` samples or `glsl`; each `chained` one is wired to the one before. */
    const read = (readers: string[], { parameter = true, chained = false, filter = "linear" } = {}) => {
      const doc = createDefaultMaterialDocument();
      doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
      if (parameter) doc.nodes.push({ id: "map", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Map", textureGuid: "stone" } });
      readers.forEach((kind, index) => {
        const id = `r${index}`;
        doc.nodes.push(kind === "glsl"
          ? { id, type: "custom.glsl", position: { x: 0, y: 0 }, properties: GLSL }
          : { id, type: "texture.sample", position: { x: 0, y: 0 }, properties: { colorSpace: kind, ...(parameter || index ? {} : { textureGuid: "stone", filter }) } });
        const from = index && (chained || !parameter) ? `r${chained ? index - 1 : 0}` : parameter ? "map" : null;
        if (from) doc.edges.push({ id: `t${index}`, sourceNodeId: from, sourcePinId: from === "map" ? "out" : "textureOut", targetNodeId: id, targetPinId: kind === "glsl" ? "map" : "texture" });
        doc.edges.push({ id: `o${index}`, sourceNodeId: id, sourcePinId: kind === "glsl" ? "out" : "r", targetNodeId: "output", targetPinId: ["roughness", "metallic", "opacity"][index]! });
      });
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(lowered.diagnostics.map((row) => `${row.code} ${row.message}`).join(", "));
      const { operations, textures } = lowered.plan;
      return {
        uploads: textures.map(({ operationId, read: way = "linear" }) => `${operationId} ${way}`),
        reads: operations.filter(({ id }) => id.startsWith("r")).map(({ id, inputs }) => {
          const wired = inputs.texture ?? inputs.map;
          return `${id} ${wired?.kind === "operation" ? `${wired.operationId}.${wired.pinId}` : "own"}`;
        }).sort(),
      };
    };
    expect(read(["color"])).toEqual({ uploads: ["map linearColor"], reads: ["r0 map.out"] });
    expect(read(["data"])).toEqual({ uploads: ["map linear"], reads: ["r0 map.out"] });
    expect(read(["glsl"])).toEqual({ uploads: ["map linear"], reads: ["r0 map.out"] });
    expect(read(["color", "data", "color"])).toEqual({ uploads: ["map linear", "map linearColor"], reads: ["r0 map.out:color", "r1 map.out", "r2 map.out:color"] });
    // A sample that hands its texture on is no reader's source: the parameter is.
    expect(read(["color", "glsl"], { chained: true })).toEqual({ uploads: ["map linear", "map linearColor"], reads: ["r0 map.out:color", "r1 map.out"] });
    // A texture picked on a sample.
    expect(read(["color"], { parameter: false, filter: "nearest" })).toEqual({ uploads: ["r0 nearestColor"], reads: ["r0 own"] });
    expect(read(["data", "color"], { parameter: false })).toEqual({ uploads: ["r0 linear", "r0 linearColor"], reads: ["r0 own", "r1 r0.textureOut:color"] });
  });

  it("hoists the literals that meet a runtime value and keeps those that decide structure or compile-time choices", () => {
    const plan = (doc: MaterialDocument) => {
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(lowered.diagnostics.map((row) => row.code).join(", "));
      return lowered.plan;
    };
    /** Base Color = Time x Shade (a runtime value meets a Color literal); Roughness = sin(Angle) of literals only. */
    const graph = (shade: number[], angle: number, condition = 1) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push(
        { id: "time", type: "input.time", position: { x: 0, y: 0 }, properties: {} },
        { id: "shade", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: shade } },
        { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: { "default:b": [0.5] } },
        { id: "sin", type: "math.sin", position: { x: 0, y: 0 }, properties: { "default:value": [angle] } },
        { id: "pick", type: "logic.select", position: { x: 0, y: 0 }, properties: { "default:condition": [condition], "default:whenTrue": [0.25] } },
        { id: "glow", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: [0.1, 0.2, 0.3] } },
      );
      doc.edges = doc.edges.filter((edge) => !["baseColor", "roughness", "emissive", "metallic"].includes(edge.targetPinId));
      doc.edges.push(
        { id: "e1", sourceNodeId: "time", sourcePinId: "time", targetNodeId: "mul", targetPinId: "a" },
        { id: "e2", sourceNodeId: "shade", sourcePinId: "out", targetNodeId: "mul", targetPinId: "b" },
        { id: "e3", sourceNodeId: "mul", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
        { id: "e4", sourceNodeId: "sin", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" },
        { id: "e5", sourceNodeId: "time", sourcePinId: "time", targetNodeId: "pick", targetPinId: "whenFalse" },
        { id: "e6", sourceNodeId: "pick", sourcePinId: "out", targetNodeId: "output", targetPinId: "metallic" },
        { id: "e7", sourceNodeId: "glow", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" },
      );
      return plan(doc);
    };
    const base = graph([1, 0.5, 0.25], 0.5);
    const op = (id: string) => base.operations.find((operation) => operation.id === id)!;
    // Shade meets Time, and Glow feeds the Material Output: both hoisted.
    expect(base.hoistedConstants).toEqual(["shade", "glow"]);
    // sin(Angle) reads only a literal: kept. The Select's When True meets Time: hoisted; its Condition decides structure: kept.
    expect(op("sin").inputs.value).not.toHaveProperty("hoisted");
    expect(op("pick").inputs.whenTrue).toMatchObject({ kind: "constant", hoisted: true });
    expect(op("pick").inputs.condition).not.toHaveProperty("hoisted");
    // A hoisted literal is a bound value: another Shade or When True shares the program.
    const shaded = graph([0.2, 0.9, 0.4], 0.5);
    expect([shaded.programHash, shaded.valueHash === base.valueHash]).toEqual([base.programHash, false]);
    // A kept literal is code.
    expect(graph([1, 0.5, 0.25], 0.75).programHash).not.toBe(base.programHash);
    expect(graph([1, 0.5, 0.25], 0.5, 0).programHash).not.toBe(base.programHash);
  });

  it("names the compiler's choices from Material Output literals as flags, so only literals that agree on them share a program", () => {
    const plan = (defaults: Record<string, number[]>) => {
      const doc = createDefaultMaterialDocument();
      const output = doc.nodes.find((node) => node.id === "output")!;
      for (const [pin, value] of Object.entries(defaults)) output.properties[`default:${pin}`] = value;
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(lowered.diagnostics.map((row) => row.code).join(", "));
      return lowered.plan;
    };
    const base = plan({ emissive: [0, 0, 0], environmentInfluence: [1], ambientOcclusion: [1], specular: [0.5], worldPositionOffset: [0, 0, 0] });
    expect(base.outputFlags).toEqual({
      emissiveZero: true, environmentInfluenceOne: true, environmentInfluenceZero: false, ambientOcclusionOne: true, specularDefault: true, identityWorldPositionOffset: true,
    });
    // A literal each flag leaves out of the code is not hoisted (nothing reads it).
    expect(["emissive", "environmentInfluence", "ambientOcclusion", "specular", "worldPositionOffset"].map((pin) => base.outputs[pin])).toEqual([
      { kind: "constant", type: "vec3", value: [0, 0, 0] }, { kind: "constant", type: "float", value: [1] }, { kind: "constant", type: "float", value: [1] },
      { kind: "constant", type: "float", value: [0.5] }, { kind: "constant", type: "vec3", value: [0, 0, 0] },
    ]);
    // Each choice flips the program; values past it are bound and share it.
    const cases: Array<[Record<string, number[]>, Record<string, number[]>, keyof typeof base.outputFlags]> = [
      [{ emissive: [0.2, 0, 0] }, { emissive: [0, 0.9, 0.4] }, "emissiveZero"],
      [{ environmentInfluence: [0.7] }, { environmentInfluence: [0.3] }, "environmentInfluenceOne"],
      [{ ambientOcclusion: [0.7] }, { ambientOcclusion: [0] }, "ambientOcclusionOne"],
      [{ specular: [0.3] }, { specular: [0.8] }, "specularDefault"],
      [{ worldPositionOffset: [0, 0.1, 0] }, { worldPositionOffset: [0.5, 0, 0] }, "identityWorldPositionOffset"],
    ];
    for (const [first, second, flag] of cases) {
      const [a, b] = [plan(first), plan(second)];
      expect([a.outputFlags[flag], b.outputFlags[flag]], flag).toEqual([false, false]);
      expect(a.programHash, flag).not.toBe(base.programHash);
      expect([b.programHash, b.valueHash === a.valueHash], flag).toEqual([a.programHash, false]);
    }
    // Environment Influence 0 compiles the environment out: a program of its own.
    const unlitByEnvironment = plan({ environmentInfluence: [0] });
    expect(unlitByEnvironment.outputFlags.environmentInfluenceZero).toBe(true);
    expect(unlitByEnvironment.programHash).not.toBe(plan({ environmentInfluence: [0.3] }).programHash);
  });

  it("hoists no literal of a Particle or Post-Process plan, whose programs have no record", () => {
    const doc = createDefaultMaterialDocument("Post", "postProcess");
    doc.nodes.push({ id: "gain", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [0.5] } },
      { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-scene-output");
    doc.edges.push(
      { id: "e1", sourceNodeId: "sceneColor", sourcePinId: "color", targetNodeId: "mul", targetPinId: "a" },
      { id: "e2", sourceNodeId: "gain", sourcePinId: "out", targetNodeId: "mul", targetPinId: "b" },
      { id: "e3", sourceNodeId: "mul", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" },
    );
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(lowered.diagnostics.map((row) => row.code).join(", "));
    expect(lowered.plan.hoistedConstants).toEqual([]);
  });

  it("compiles a parameter marked Per Instance apart from the same parameter unmarked", () => {
    const tinted = (perInstance: boolean) => {
      const doc = createDefaultMaterialDocument();
      const tint = doc.nodes.find((node) => node.id === "baseColor")!;
      tint.type = "param.color";
      tint.properties = { name: "Tint", value: [1, 1, 1, 1], perInstance };
      doc.edges.find((edge) => edge.sourceNodeId === "baseColor")!.sourcePinId = "rgb";
      return lowerMaterialDocument(doc);
    };
    const [marked, unmarked] = [tinted(true), tinted(false)];
    expect(marked.ok && unmarked.ok).toBe(true);
    if (!marked.ok || !unmarked.ok) return;
    expect(marked.plan.hash).not.toBe(unmarked.plan.hash);
    // An attribute is code, not a bound value.
    expect(marked.plan.programHash).not.toBe(unmarked.plan.programHash);
    expect(isPerInstanceParameter("param.color", { perInstance: true })).toBe(true);
    expect([isPerInstanceParameter("param.texture", { perInstance: true }), isPerInstanceParameter("param.float", {})]).toEqual([false, false]);
  });

  it("ignores node positions in the hash", () => {
    const a = createDefaultMaterialDocument();
    const b = createDefaultMaterialDocument();
    b.nodes[0]!.position = { x: 999, y: -42 };
    const first = lowerMaterialDocument(a);
    const second = lowerMaterialDocument(b);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.plan.hash).toBe(second.plan.hash);
  });

  it("keeps the compile key stable when only node positions change", () => {
    const a = createDefaultMaterialDocument();
    const b = createDefaultMaterialDocument();
    b.nodes[0]!.position = { x: 999, y: -42 };
    expect(materialCompileKey(a)).toBe(materialCompileKey(b));
  });

  it("changes the compile key when a node property changes", () => {
    const a = createDefaultMaterialDocument();
    const b = createDefaultMaterialDocument();
    const color = b.nodes.find((node) => node.type === "const.color");
    expect(color).toBeDefined();
    color!.properties = { value: [1, 0, 0, 1] };
    expect(materialCompileKey(a)).not.toBe(materialCompileKey(b));
  });

  it("keys the exact alpha cutoff the compiler bakes", () => {
    const masked = (alphaCutoff: number) => ({
      ...createDefaultMaterialDocument(),
      blendMode: "masked" as const,
      alphaCutoff,
    });
    expect(materialCompileKey(masked(0.50001))).not.toBe(materialCompileKey(masked(0.50004)));
  });

  it("changes the compile key when a Custom GLSL body changes", () => {
    const withBody = (body: string) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push({
        id: "glsl",
        type: "custom.glsl",
        position: { x: 0, y: 0 },
        properties: { ...newCustomGlslProperties(), body },
      });
      doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
      doc.edges.push(
        {
          id: "e-color-a",
          sourceNodeId: "baseColor",
          sourcePinId: "out",
          targetNodeId: "glsl",
          targetPinId: "a",
        },
        {
          id: "e-glsl-out",
          sourceNodeId: "glsl",
          sourcePinId: "out",
          targetNodeId: "output",
          targetPinId: "baseColor",
        },
      );
      return doc;
    };
    expect(materialCompileKey(withBody("return A + B;"))).not.toBe(
      materialCompileKey(withBody("return A * B;")),
    );
  });

  it("keeps an invalid compile key stable across position-only edits", () => {
    const a = createDefaultMaterialDocument();
    a.nodes.push({
      id: "bogus",
      type: "math.doesNotExist",
      position: { x: 0, y: 0 },
      properties: {},
    });
    const b = createDefaultMaterialDocument();
    b.nodes.push({
      id: "bogus",
      type: "math.doesNotExist",
      position: { x: 40, y: 80 },
      properties: {},
    });
    expect(materialCompileKey(a)).toBe(materialCompileKey(b));
    expect(materialCompileKey(a).startsWith("invalid:")).toBe(true);
  });

  it("counts texture samples and cost for the preview policy", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "tex",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { name: "Texture", textureGuid: "tex-1" },
      },
      { id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} },
      {
        id: "sample",
        type: "texture.sample",
        position: { x: 0, y: 0 },
        properties: {},
      },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-tex",
        sourceNodeId: "tex",
        sourcePinId: "out",
        targetNodeId: "sample",
        targetPinId: "texture",
      },
      {
        id: "e-uv",
        sourceNodeId: "uv",
        sourcePinId: "uv",
        targetNodeId: "sample",
        targetPinId: "uv",
      },
      {
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = lowerMaterialDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.cost.textureSamples).toBe(1);
    expect(result.plan.cost.operations).toBeGreaterThan(0);
    expect(result.plan.textures).toEqual([
      { operationId: "tex", textureGuid: "tex-1", read: "linearColor" },
    ]);
  });

  it("binds an inline Texture asset on a sample node", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} },
      {
        id: "sample",
        type: "texture.sample",
        position: { x: 0, y: 0 },
        properties: { textureGuid: "tex-inline" },
      },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-uv",
        sourceNodeId: "uv",
        sourcePinId: "uv",
        targetNodeId: "sample",
        targetPinId: "uv",
      },
      {
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = lowerMaterialDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.textures).toEqual([
      { operationId: "sample", textureGuid: "tex-inline", read: "linearColor" },
    ]);
    expect(result.plan.dependencies.textures).toEqual(["tex-inline"]);
  });

  it("omits unwired Texture Sample UV and texture pins so the compiler can attach plumbing", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "sample",
      type: "texture.sample",
      position: { x: 0, y: 0 },
      properties: { textureGuid: "tex-inline" },
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push({
      id: "e-sample",
      sourceNodeId: "sample",
      sourcePinId: "rgb",
      targetNodeId: "output",
      targetPinId: "baseColor",
    });
    const result = lowerMaterialDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sample = result.plan.operations.find(
      (operation) => operation.nodeType === "texture.sample",
    );
    expect(sample).toBeDefined();
    expect(sample?.inputs.uv).toBeUndefined();
    expect(sample?.inputs.texture).toBeUndefined();
    expect(result.plan.textures).toEqual([
      { operationId: "sample", textureGuid: "tex-inline", read: "linearColor" },
    ]);
  });

  it("binds only the wired Texture Parameter when a sample node still holds an earlier texture of its own", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "albedo", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Albedo", textureGuid: "tex-wired" } },
      { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "tex-stale" } },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      { id: "e-texture", sourceNodeId: "albedo", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
      { id: "e-sample", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
    );
    const result = lowerMaterialDocument(doc);
    if (!result.ok) throw new Error(result.diagnostics.map((row) => row.code).join(", "));

    expect(result.plan.textures).toEqual([{ operationId: "albedo", textureGuid: "tex-wired", read: "linearColor" }]);
    expect(result.plan.dependencies.textures).toEqual(["tex-wired"]);
  });

  it("refuses a Material whose nested functions expand past the operation limit", () => {
    const edge = (id: string, sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
      ({ id, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
    /** `depth` functions, each calling the next one twice: 2^depth copies of the last. */
    const nested = (depth: number) => {
      const functions: Record<string, ReturnType<typeof createDefaultMaterialFunctionDocument>> = {};
      for (let level = 0; level < depth; level++) {
        const fn = createDefaultMaterialFunctionDocument(`Level ${level}`);
        const last = level === depth - 1;
        fn.nodes.push({ id: "mix", type: last ? "math.multiply" : "math.add", position: { x: 0, y: 0 }, properties: {} });
        if (last) {
          fn.edges = [edge("in", "inputs", "in_value", "mix", "a"), edge("out", "mix", "out", "outputs", "out_value")];
        } else {
          for (const side of ["a", "b"]) {
            fn.nodes.push({ id: side, type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: `fn-${level + 1}` } });
          }
          fn.edges = [
            edge("in-a", "inputs", "in_value", "a", "in_value"), edge("in-b", "inputs", "in_value", "b", "in_value"),
            edge("a-mix", "a", "out_value", "mix", "a"), edge("b-mix", "b", "out_value", "mix", "b"),
            edge("out", "mix", "out", "outputs", "out_value"),
          ];
        }
        functions[`fn-${level}`] = fn;
      }
      const doc = createDefaultMaterialDocument();
      doc.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "fn-0" } });
      doc.edges = doc.edges.filter((entry) => entry.id !== "e-color-output");
      doc.edges.push(edge("e-color-call", "baseColor", "out", "call", "in_value"), edge("e-call-output", "call", "out_value", "output", "baseColor"));
      return lowerMaterialDocument(doc, { functions });
    };

    const small = nested(4);
    expect(small.ok && small.plan.operations.length).toBeLessThan(MATERIAL_MAX_OPERATIONS);
    const huge = nested(14);
    expect(huge).toEqual({ ok: false, diagnostics: [expect.objectContaining({ code: "material.tooLarge", severity: "error" })] });
  });

  it("samples a Texture passed into a material function", () => {
    const fn = createDefaultMaterialFunctionDocument("Sampler");
    fn.inputs = [{ id: "image", name: "Image", type: "texture" }];
    fn.nodes.push({ id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} });
    fn.edges = [
      { id: "in", sourceNodeId: "inputs", sourcePinId: "image", targetNodeId: "sample", targetPinId: "texture" },
      { id: "out", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "outputs", targetPinId: "out_value" },
    ];
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "picture", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Picture", textureGuid: "tex-1" } },
      { id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "fn" } },
    );
    doc.edges = [{ id: "result", sourceNodeId: "call", sourcePinId: "out_value", targetNodeId: "output", targetPinId: "baseColor" }];
    expect(lowerMaterialDocument(doc, { functions: { fn } })).toMatchObject({ ok: false, diagnostics: [{ code: "material.missingInput", nodeId: "call", pinId: "image" }] });

    doc.edges.push({ id: "texture", sourceNodeId: "picture", sourcePinId: "out", targetNodeId: "call", targetPinId: "image" });
    const result = lowerMaterialDocument(doc, { functions: { fn } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.dependencies.textures).toEqual(["tex-1"]);
    expect(result.plan.operations.find((operation) => operation.nodeType === "texture.sample")?.inputs.texture)
      .toMatchObject({ kind: "operation", operationId: "picture" });
  });

  it("inlines a material function call with namespaced operation ids", () => {
    const fn = createDefaultMaterialFunctionDocument("Tint");
    fn.nodes.push({
      id: "boost",
      type: "math.multiply",
      position: { x: 0, y: 0 },
      properties: {},
    });
    fn.edges = [
      {
        id: "e-in-boost",
        sourceNodeId: "inputs",
        sourcePinId: "in_value",
        targetNodeId: "boost",
        targetPinId: "a",
      },
      {
        id: "e-boost-out",
        sourceNodeId: "boost",
        sourcePinId: "out",
        targetNodeId: "outputs",
        targetPinId: "out_value",
      },
    ];

    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "call",
      type: "function.call",
      position: { x: 0, y: 0 },
      properties: { functionGuid: "fn-tint" },
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-color-call",
        sourceNodeId: "baseColor",
        sourcePinId: "out",
        targetNodeId: "call",
        targetPinId: "in_value",
      },
      {
        id: "e-call-out",
        sourceNodeId: "call",
        sourcePinId: "out_value",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );

    const result = lowerMaterialDocument(doc, {
      functions: { "fn-tint": fn },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.plan.operations.some((operation) => operation.id === "call/boost"),
    ).toBe(true);
    expect(
      result.plan.operations.some(
        (operation) => operation.nodeType === "function.call",
      ),
    ).toBe(false);
  });

  it("maps an inlined operation back to its function and call node", () => {
    const fn = createDefaultMaterialFunctionDocument("Tint");
    fn.nodes.push({
      id: "boost",
      type: "math.multiply",
      position: { x: 0, y: 0 },
      properties: {},
    });
    fn.edges = [
      {
        id: "e-in-boost",
        sourceNodeId: "inputs",
        sourcePinId: "in_value",
        targetNodeId: "boost",
        targetPinId: "a",
      },
      {
        id: "e-boost-out",
        sourceNodeId: "boost",
        sourcePinId: "out",
        targetNodeId: "outputs",
        targetPinId: "out_value",
      },
    ];
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "call",
      type: "function.call",
      position: { x: 0, y: 0 },
      properties: { functionGuid: "fn-tint" },
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-color-call",
        sourceNodeId: "baseColor",
        sourcePinId: "out",
        targetNodeId: "call",
        targetPinId: "in_value",
      },
      {
        id: "e-call-out",
        sourceNodeId: "call",
        sourcePinId: "out_value",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = lowerMaterialDocument(doc, { functions: { "fn-tint": fn } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const inlined = result.plan.operations.find((operation) =>
      operation.id.startsWith("call/"),
    );
    expect(inlined?.source.callPath).toEqual(["call"]);
    expect(inlined?.source.functionGuid).toBe("fn-tint");
  });

  it("emits nothing for a function input the body never reads", () => {
    const fn = createDefaultMaterialFunctionDocument("Passthrough");
    fn.inputs.push({ id: "in_unused", name: "Unused", type: "float" });
    const doc = createDefaultMaterialDocument("Fx", "postProcess");
    doc.nodes.push(
      { id: "depth", type: "input.sceneDepth", position: { x: 0, y: 0 }, properties: {} },
      { id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "fn-pass" } },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-scene-output");
    doc.edges.push(
      { id: "e-uv-depth", sourceNodeId: "screenUv", sourcePinId: "uv", targetNodeId: "depth", targetPinId: "uv" },
      { id: "e-depth-call", sourceNodeId: "depth", sourcePinId: "depth", targetNodeId: "call", targetPinId: "in_unused" },
      { id: "e-color-call", sourceNodeId: "sceneColor", sourcePinId: "color", targetNodeId: "call", targetPinId: "in_value" },
      { id: "e-call-out", sourceNodeId: "call", sourcePinId: "out_value", targetNodeId: "output", targetPinId: "color" },
    );
    const result = lowerMaterialDocument(doc, { functions: { "fn-pass": fn } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.operations.map((operation) => operation.nodeType)).not.toContain("input.sceneDepth");
    expect(result.plan.bufferRequirements.sceneDepth).toBe(false);
    expect(result.plan.cost.usesSceneDepth).toBe(false);
  });

  it("records the scene's depth and its read for a Surface graph with Depth Fade, not for one with Pixel Depth alone", () => {
    const graph = (type: string, pin: string) => {
      const doc = createDefaultMaterialDocument("Pool");
      doc.nodes.push({ id: "node", type, position: { x: 0, y: 0 }, properties: {} });
      doc.edges.push({ id: "e-node", sourceNodeId: "node", sourcePinId: pin, targetNodeId: "output", targetPinId: "roughness" });
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error("did not lower");
      return lowered.plan;
    };
    const fade = graph("input.depthFade", "fade");
    expect(fade.bufferRequirements).toEqual({ sceneColor: false, sceneDepth: true, sceneNormal: false });
    expect(fade.cost).toMatchObject({ usesSceneDepth: true, textureSamples: 1 });
    expect(fade.operations.find((operation) => operation.nodeType === "input.depthFade")!.inputs.distance).toMatchObject({ kind: "constant", value: [100] });
    const own = graph("input.pixelDepth", "distance");
    expect(own.bufferRequirements.sceneDepth).toBe(false);
    expect(own.cost).toMatchObject({ usesSceneDepth: false, textureSamples: 0 });
  });

  it("records scene color, depth, and normal buffer requirements", () => {
    const color = lowerMaterialDocument(
      createDefaultMaterialDocument("Blur", "postProcess"),
    );
    expect(color.ok).toBe(true);
    if (!color.ok) return;
    expect(color.plan.bufferRequirements).toEqual({
      sceneColor: true,
      sceneDepth: false,
      sceneNormal: false,
    });
    expect(color.plan.cost.usesSceneDepth).toBe(false);
    expect(color.plan.cost.usesSceneNormal).toBe(false);

    const depth = lowerMaterialDocument(postProcessSampling("input.sceneDepth"));
    expect(depth.ok).toBe(true);
    if (!depth.ok) return;
    expect(depth.plan.bufferRequirements.sceneDepth).toBe(true);
    expect(depth.plan.cost.usesSceneDepth).toBe(true);

    const normal = lowerMaterialDocument(postProcessSampling("input.sceneNormal"));
    expect(normal.ok).toBe(true);
    if (!normal.ok) return;
    expect(normal.plan.bufferRequirements.sceneNormal).toBe(true);
    expect(normal.plan.cost.usesSceneNormal).toBe(true);
  });
});

function postProcessSampling(
  type: "input.sceneDepth" | "input.sceneNormal",
): MaterialDocument {
  const doc = createDefaultMaterialDocument("Fx", "postProcess");
  const outputPin = type === "input.sceneDepth" ? "depth" : "normal";
  const scaleFrom = type === "input.sceneNormal" ? "len" : "extra";
  const scalePin = type === "input.sceneNormal" ? "out" : outputPin;
  doc.nodes.push(
    { id: "extra", type, position: { x: 0, y: 0 }, properties: {} },
    { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
  );
  if (type === "input.sceneNormal") {
    doc.nodes.push({
      id: "len",
      type: "vector.length",
      position: { x: 0, y: 0 },
      properties: {},
    });
  }
  doc.edges.push(
    {
      id: "e-uv-extra",
      sourceNodeId: "screenUv",
      sourcePinId: "uv",
      targetNodeId: "extra",
      targetPinId: "uv",
    },
    {
      id: "e-color-mul",
      sourceNodeId: "sceneColor",
      sourcePinId: "color",
      targetNodeId: "mul",
      targetPinId: "a",
    },
    {
      id: "e-extra-mul",
      sourceNodeId: scaleFrom,
      sourcePinId: scalePin,
      targetNodeId: "mul",
      targetPinId: "b",
    },
  );
  if (type === "input.sceneNormal") {
    doc.edges.push({
      id: "e-normal-len",
      sourceNodeId: "extra",
      sourcePinId: "normal",
      targetNodeId: "len",
      targetPinId: "value",
    });
  }
  doc.edges = doc.edges.map((edge) =>
    edge.id === "e-scene-output"
      ? { ...edge, sourceNodeId: "mul", sourcePinId: "out" }
      : edge,
  );
  return doc;
}

describe("Named Reroute lowering", () => {
  const wire = (id: string, sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    ({ id, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  const declaration = (id: string, name: string) =>
    ({ id, type: "reroute.declaration", position: { x: 0, y: 0 }, properties: { name, color: [1, 0, 0] } });
  const usage = (id: string, declarationId: string) =>
    ({ id, type: "reroute.usage", position: { x: 0, y: 0 }, properties: { declarationId } });
  const lowered = (doc: MaterialDocument, functions = {}) => {
    const result = lowerMaterialDocument(doc, { functions });
    if (!result.ok) throw new Error(result.diagnostics.map((row) => row.code).join(", "));
    return result.plan;
  };

  it("lowers a graph wired through Named Reroutes to the same plan and hash as the direct wires", () => {
    const direct = surfaceWithMultiply();
    const rerouted = surfaceWithMultiply();
    rerouted.nodes.push(declaration("tintReroute", "Tint"), usage("tintUse", "tintReroute"), usage("spareUse", "tintReroute"),
      declaration("colorReroute", "Color"), usage("colorUse", "colorReroute"));
    rerouted.edges = rerouted.edges.filter((edge) => edge.id !== "e-tint-mul" && edge.id !== "e-color-mul");
    rerouted.edges.push(
      wire("e-tint-r", "tint", "out", "tintReroute", "in"), wire("e-r-mul", "tintUse", "out", "mul", "b"),
      wire("e-color-r", "baseColor", "out", "colorReroute", "in"), wire("e-c-mul", "colorUse", "out", "mul", "a"),
    );

    const plan = lowered(rerouted);
    expect(plan).toEqual(lowered(direct));
    expect(plan.operations.map((operation) => operation.nodeType)).toEqual(["const.color", "const.vec3", "math.multiply"]);
  });

  it("converts at the consumer's wire, from the type wired into the declaration", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "scalar", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [0.25] } },
      declaration("r", "Scalar"), usage("u", "r"));
    doc.edges = [wire("e-scalar-r", "scalar", "out", "r", "in"), wire("e-u-out", "u", "out", "output", "baseColor")];

    const plan = lowered(doc);
    expect(plan.outputs.baseColor).toEqual({ kind: "operation", operationId: "scalar", pinId: "out", conversions: [{ from: "float", to: "vec3" }] });
    const direct = createDefaultMaterialDocument();
    direct.nodes.push({ id: "scalar", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [0.25] } });
    direct.edges = [wire("e-direct", "scalar", "out", "output", "baseColor")];
    expect(plan.hash).toBe(lowered(direct).hash);
  });

  it("carries a Texture through a Named Reroute exactly as a direct wire, binding included", () => {
    const build = (rerouted: boolean) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push(
        { id: "albedo", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Albedo", textureGuid: "tex-albedo" } },
        { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
      );
      doc.edges = [wire("e-sample", "sample", "rgb", "output", "baseColor")];
      if (rerouted) {
        doc.nodes.push(declaration("r", "Albedo Texture"), usage("u", "r"));
        doc.edges.push(wire("e-albedo-r", "albedo", "out", "r", "in"), wire("e-u-sample", "u", "out", "sample", "texture"));
      } else {
        doc.edges.push(wire("e-albedo-sample", "albedo", "out", "sample", "texture"));
      }
      return lowered(doc);
    };

    const plan = build(true);
    expect(plan).toEqual(build(false));
    expect(plan.textures).toEqual([{ operationId: "albedo", textureGuid: "tex-albedo", read: "linearColor" }]);
    expect(plan.operations.find((operation) => operation.id === "sample")?.inputs.texture).toEqual({ kind: "operation", operationId: "albedo", pinId: "out" });
  });

  it("reads a Named Reroute inside a Material Function from that function's own graph", () => {
    const body = (rerouted: boolean) => {
      const fn = createDefaultMaterialFunctionDocument("Tint");
      fn.nodes.push({ id: "boost", type: "math.multiply", position: { x: 0, y: 0 }, properties: { "default:b": [2] } });
      fn.edges = [wire("e-in-boost", "inputs", "in_value", "boost", "a")];
      if (rerouted) {
        fn.nodes.push(declaration("r", "Boosted"), usage("u", "r"));
        fn.edges.push(wire("e-boost-r", "boost", "out", "r", "in"), wire("e-u-out", "u", "out", "outputs", "out_value"));
      } else {
        fn.edges.push(wire("e-boost-out", "boost", "out", "outputs", "out_value"));
      }
      return fn;
    };
    const material = () => {
      const doc = createDefaultMaterialDocument();
      // The Material has its own declaration under the same id; the body's usage must not read it.
      doc.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "fn" } }, declaration("r", "Outer"));
      doc.edges = [
        wire("e-color-call", "baseColor", "out", "call", "in_value"),
        wire("e-call-out", "call", "out_value", "output", "baseColor"),
        wire("e-color-r", "baseColor", "out", "r", "in"),
      ];
      return doc;
    };

    const plan = lowered(material(), { fn: body(true) });
    expect(plan).toEqual(lowered(material(), { fn: body(false) }));
    expect(plan.outputs.baseColor).toEqual({ kind: "operation", operationId: "call/boost", pinId: "out" });
  });

  it("reads 0 from a declaration with nothing wired into it", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(declaration("r", "Empty"), usage("u", "r"), usage("v", "r"));
    doc.edges = [wire("e-u-metallic", "u", "out", "output", "metallic"), wire("e-v-color", "v", "out", "output", "baseColor")];

    const plan = lowered(doc);
    expect(plan.outputs.metallic).toEqual({ kind: "constant", type: "float", value: [0], hoisted: true });
    expect(plan.outputs.baseColor).toEqual({ kind: "constant", type: "vec3", value: [0, 0, 0], hoisted: true });
    expect(plan.operations).toEqual([]);
  });
});

describe("Named Reroute loops in called Material Functions", () => {
  const wire = (id: string, sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    ({ id, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  const declaration = (id: string, name: string) =>
    ({ id, type: "reroute.declaration", position: { x: 0, y: 0 }, properties: { name, color: [1, 0, 0] } });
  const usage = (id: string, declarationId: string) =>
    ({ id, type: "reroute.usage", position: { x: 0, y: 0 }, properties: { declarationId } });
  const caller = () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "fn" } });
    doc.edges = [wire("e-color-call", "baseColor", "out", "call", "in_value"), wire("e-call-out", "call", "out_value", "output", "baseColor")];
    return doc;
  };

  it("reports a function whose usage feeds its own declaration instead of lowering forever", () => {
    const selfLoop = createDefaultMaterialFunctionDocument("Loop");
    selfLoop.nodes.push(declaration("d", "D"), usage("u", "d"));
    selfLoop.edges = [wire("e-u-d", "u", "out", "d", "in"), wire("e-u-out", "u", "out", "outputs", "out_value")];
    const mutual = createDefaultMaterialFunctionDocument("Mutual");
    mutual.nodes.push(declaration("x", "X"), usage("ux", "x"), declaration("y", "Y"), usage("uy", "y"));
    mutual.edges = [wire("e-uy-x", "uy", "out", "x", "in"), wire("e-ux-y", "ux", "out", "y", "in"), wire("e-ux-out", "ux", "out", "outputs", "out_value")];

    for (const [fn, loops] of [[selfLoop, ["call/d"]], [mutual, ["call/x", "call/y"]]] as const) {
      const result = lowerMaterialDocument(caller(), { functions: { fn } });
      expect(result.ok).toBe(false);
      expect(result.diagnostics.filter((row) => row.code === "material.reroute.selfUse").map((row) => row.nodeId)).toEqual(loops);
    }
  });
});

