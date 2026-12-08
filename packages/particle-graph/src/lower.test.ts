import { describe, expect, it } from "vitest";
import {
  createDefaultParticleGraphDocument,
  normalizeParticleGraphDocument,
  type ParticleGraphDocument,
  type ParticleGraphNode,
} from "./document";
import {
  lowerParticleGraphDocument,
  lowerParticleGraphDocumentCached,
  particleGraphCompileKey,
  type ParticleBuildPlan,
} from "./lower";

function plan(doc: ParticleGraphDocument): ParticleBuildPlan {
  const result = lowerParticleGraphDocument(doc);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.plan;
}

function edited(edit: (doc: ParticleGraphDocument) => void): ParticleGraphDocument {
  const doc = createDefaultParticleGraphDocument();
  edit(doc);
  return doc;
}

function nodeOf(doc: ParticleGraphDocument, id: string): ParticleGraphNode {
  return doc.nodes.find((node) => node.id === id)!;
}

function operation(result: ParticleBuildPlan, id: string) {
  return result.operations.find((entry) => entry.id === id)!;
}

describe("particle graph lowering", () => {
  it("orders operations topologically and ends with Emitter Output", () => {
    const result = plan(createDefaultParticleGraphDocument());
    const seen = new Set<string>();
    for (const entry of result.operations) {
      for (const operand of Object.values(entry.inputs)) {
        if (operand.kind === "operation") expect(seen.has(operand.operationId), entry.id).toBe(true);
      }
      seen.add(entry.id);
    }
    expect(result.operations.at(-1)?.id).toBe("output");
    expect(operation(result, "velocity").resolvedType).toBe("particle");
  });

  it("does not depend on the order of the node array", () => {
    const doc = createDefaultParticleGraphDocument();
    const reversed = { ...doc, nodes: [...doc.nodes].reverse(), edges: [...doc.edges].reverse() };
    expect(plan(reversed).operations.map((entry) => entry.id)).toEqual(plan(doc).operations.map((entry) => entry.id));
    expect(plan(reversed).hash).toBe(plan(doc).hash);
  });

  it("keeps the hash across layout, name, Material, stray nodes and defaults behind wires", () => {
    const hash = plan(createDefaultParticleGraphDocument()).hash;
    const same = [
      edited((doc) => (nodeOf(doc, "shape").position = { x: -500, y: 90 })),
      edited((doc) => (doc.name = "Sparks")),
      edited((doc) => (doc.materialGuid = "mat-1")),
      edited((doc) =>
        doc.nodes.push({ id: "stray", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [4] } }),
      ),
      edited((doc) => (nodeOf(doc, "updateColor").properties["default:color"] = [1, 0, 0, 1])),
      // Infinite never reads Duration.
      edited((doc) => (doc.settings.duration = 5)),
    ];
    for (const doc of same) expect(plan(doc).hash).toBe(hash);
    // Once never reads Pre Warm.
    const once = (prewarm: number) =>
      edited((doc) => {
        doc.settings.loop = "once";
        doc.settings.prewarm = prewarm;
      });
    expect(plan(once(2)).hash).toBe(plan(once(0)).hash);

    const changed = [
      edited((doc) => (nodeOf(doc, "gradient").properties.stops = [
        { position: 0, value: [1, 0, 0, 1] },
        { position: 1, value: [1, 1, 1, 0] },
      ])),
      edited((doc) => (nodeOf(doc, "create").properties["default:size"] = [0.5])),
      edited((doc) => (doc.settings.loop = "once")),
      edited((doc) => (doc.settings.prewarm = 1)),
    ];
    for (const doc of changed) expect(plan(doc).hash).not.toBe(hash);
  });

  it("marks Float wires into vectors as splats and widens Float defaults", () => {
    const doc = normalizeParticleGraphDocument({
      nodes: [
        ...createDefaultParticleGraphDocument().nodes,
        { id: "time", type: "input.system.time" },
        { id: "offset", type: "math.add" },
        { id: "up", type: "const.vec3", properties: { value: [0, 1, 0] } },
        { id: "sum", type: "math.add" },
        { id: "place", type: "update.position" },
      ],
      edges: [
        ...createDefaultParticleGraphDocument().edges.filter((edge) => edge.id !== "e-color-output"),
        { id: "t", sourceNodeId: "time", sourcePinId: "out", targetNodeId: "offset", targetPinId: "a" },
        { id: "u", sourceNodeId: "up", sourcePinId: "out", targetNodeId: "sum", targetPinId: "a" },
        { id: "o", sourceNodeId: "offset", sourcePinId: "out", targetNodeId: "sum", targetPinId: "b" },
        { id: "s", sourceNodeId: "sum", sourcePinId: "out", targetNodeId: "place", targetPinId: "position" },
        { id: "c", sourceNodeId: "updateColor", sourcePinId: "out", targetNodeId: "place", targetPinId: "particle" },
        { id: "p", sourceNodeId: "place", sourcePinId: "out", targetNodeId: "output", targetPinId: "particle" },
      ],
    });
    const result = plan(doc);
    expect(operation(result, "sum").resolvedType).toBe("vec3");
    expect(operation(result, "sum").inputs.b).toEqual({
      kind: "operation",
      operationId: "offset",
      pinId: "out",
      conversion: { kind: "splat", from: "float", to: "vec3" },
    });
    // Offset has only a Float input, so its unwired B stays a Float constant.
    expect(operation(result, "offset").inputs.b).toEqual({ kind: "constant", type: "float", value: [0] });

    const widened = normalizeParticleGraphDocument({
      ...doc,
      edges: doc.edges.filter((edge) => edge.id !== "o"),
    });
    expect(operation(plan(widened), "sum").inputs.b).toEqual({ kind: "constant", type: "vec3", value: [0, 0, 0] });
  });

  it("prepends a stop at 0 so Babylon never samples below the first stop", () => {
    const doc = edited((entry) => (nodeOf(entry, "gradient").properties.stops = [
      { position: 0.3, value: [1, 0, 0, 1] },
      { position: 1, value: [0, 0, 1, 0] },
    ]));
    expect(operation(plan(doc), "gradient").properties.stops).toEqual([
      { position: 0, value: [1, 0, 0, 1] },
      { position: 0.3, value: [1, 0, 0, 1] },
      { position: 1, value: [0, 0, 1, 0] },
    ]);
  });

  it("bounds Lifetime, wired or not, so Babylon never divides by zero", () => {
    const doc = edited((entry) => (nodeOf(entry, "create").properties["default:lifetime"] = [0]));
    expect(operation(plan(doc), "create").inputs.lifetime).toEqual({ kind: "constant", type: "float", value: [0.01] });
    const wired = edited((entry) => {
      entry.nodes.push({ id: "zero", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [0] } });
      entry.edges.push({ id: "e-zero", sourceNodeId: "zero", sourcePinId: "out", targetNodeId: "create", targetPinId: "lifetime" });
    });
    const bounded = plan(wired);
    expect(operation(bounded, "create").inputs.lifetime).toEqual({
      kind: "operation",
      operationId: "create/lifetime",
      pinId: "out",
    });
    expect(operation(bounded, "create/lifetime")).toEqual({
      id: "create/lifetime",
      nodeType: "math.max",
      resolvedType: "float",
      inputs: {
        a: { kind: "operation", operationId: "zero", pinId: "out" },
        b: { kind: "constant", type: "float", value: [0.01] },
      },
      properties: {},
    });
    const ids = bounded.operations.map((entry) => entry.id);
    expect(ids.indexOf("zero")).toBeLessThan(ids.indexOf("create/lifetime"));
    expect(ids.indexOf("create/lifetime")).toBeLessThan(ids.indexOf("create"));
  });

  it("lowers authored shape directions as operands and leaves unset ones out", () => {
    const radial = plan(createDefaultParticleGraphDocument());
    expect(operation(radial, "shape").inputs).not.toHaveProperty("direction1");
    const directed = edited((doc) => {
      nodeOf(doc, "shape").properties["default:direction1"] = [0, 1, 0];
      nodeOf(doc, "shape").properties["default:direction2"] = [0.2, 1, 0];
    });
    expect(operation(plan(directed), "shape").inputs).toMatchObject({
      direction1: { kind: "constant", type: "vec3", value: [0, 1, 0] },
      direction2: { kind: "constant", type: "vec3", value: [0.2, 1, 0] },
    });
  });

  it("remembers a lowering per document and keeps each validation context's warnings apart", () => {
    const doc = edited((document) => (document.materialGuid = "mat-1"));
    const plain = lowerParticleGraphDocumentCached(doc);
    const surface = { materialDomain: () => "surface" };
    const warned = lowerParticleGraphDocumentCached(doc, surface);

    const codes = (result: typeof plain) => result.diagnostics.map((row) => row.code);
    expect(codes(plain)).not.toContain("particle.materialDomain");
    expect(codes(warned)).toContain("particle.materialDomain");
    expect(codes(warned)).toEqual(codes(lowerParticleGraphDocument(doc, surface)));
    expect(lowerParticleGraphDocumentCached(doc)).toBe(plain);
    expect(lowerParticleGraphDocumentCached(doc, surface)).toBe(warned);

    // A replaced document is lowered afresh, so an edit is never answered from the old one.
    const capped = { ...doc, settings: { ...doc.settings, capacity: 64 } };
    const next = lowerParticleGraphDocumentCached(capped);
    expect(next.ok && plain.ok && next.plan.hash !== plain.plan.hash).toBe(true);
  });

  it("refuses invalid graphs and keys them without positions", () => {
    const broken = edited((doc) => {
      doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    });
    expect(lowerParticleGraphDocument(broken)).toMatchObject({ ok: false });
    const key = particleGraphCompileKey(broken);
    expect(key.startsWith("invalid:")).toBe(true);
    const moved = { ...broken, nodes: broken.nodes.map((node) => ({ ...node, position: { x: node.position.x + 40, y: 7 } })) };
    expect(particleGraphCompileKey(moved)).toBe(key);
    expect(particleGraphCompileKey({ ...broken, settings: { ...broken.settings, capacity: 64 } })).not.toBe(key);
  });

  it("feeds a degree-unit angle through Degrees To Radians, wired or literal, and keys the unit", () => {
    const literal = edited((doc) => {
      Object.assign(nodeOf(doc, "create").properties, { angleUnit: "degrees", "default:angle": [90] });
    });
    const lowered = plan(literal);
    expect(operation(lowered, "create").inputs.angle).toEqual({ kind: "operation", operationId: "create/angle", pinId: "out" });
    expect(operation(lowered, "create/angle")).toEqual({ id: "create/angle", nodeType: "math.radians", resolvedType: "float",
      inputs: { value: { kind: "constant", type: "float", value: [90] } }, properties: {} });
    // The same literal in radians reaches Create Particle directly.
    const radians = edited((doc) => Object.assign(nodeOf(doc, "create").properties, { angleUnit: "radians", "default:angle": [90] }));
    expect(operation(plan(radians), "create").inputs.angle).toEqual({ kind: "constant", type: "float", value: [90] });
    expect(particleGraphCompileKey(radians)).not.toBe(particleGraphCompileKey(literal));

    // A wired value goes through the conversion too; the Cone's degree bounds clamp a literal.
    const wired = edited((doc) => {
      doc.nodes.push({ id: "half", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [45] } });
      doc.edges.push({ id: "e-half", sourceNodeId: "half", sourcePinId: "out", targetNodeId: "create", targetPinId: "angle" });
      Object.assign(nodeOf(doc, "create").properties, { angleUnit: "degrees" });
      nodeOf(doc, "shape").type = "shape.cone";
      Object.assign(nodeOf(doc, "shape").properties, { angleUnit: "degrees", "default:angle": [400] });
    });
    const wiredPlan = plan(wired);
    expect(operation(wiredPlan, "create/angle").inputs.value).toEqual({ kind: "operation", operationId: "half", pinId: "out" });
    expect(operation(wiredPlan, "shape/angle").inputs.value).toEqual({ kind: "constant", type: "float", value: [180] });
  });

  it("lowers Align Angle's Alignment from degrees to the radians Babylon's block takes", () => {
    const aligned = (alignment: number) => edited((doc) => {
      doc.nodes.push({ id: "align", type: "update.alignAngle", position: { x: 0, y: 0 }, properties: { alignment } });
      doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
      doc.edges.push(
        { id: "e-color-align", sourceNodeId: "updateColor", sourcePinId: "out", targetNodeId: "align", targetPinId: "particle" },
        { id: "e-align-output", sourceNodeId: "align", sourcePinId: "out", targetNodeId: "output", targetPinId: "particle" },
      );
    });
    // 90° is π/2 (1.5707963…), Babylon's own default; 45° is π/4; -180° is -π.
    expect(operation(plan(aligned(90)), "align").properties.alignment).toBeCloseTo(1.5707963267948966, 12);
    expect(operation(plan(aligned(45)), "align").properties.alignment).toBeCloseTo(0.7853981633974483, 12);
    expect(operation(plan(aligned(-180)), "align").properties.alignment).toBeCloseTo(-3.141592653589793, 12);
    expect(particleGraphCompileKey(aligned(90))).not.toBe(particleGraphCompileKey(aligned(45)));
  });

  it("keys Parameter nodes by parameter id and type, never by name or default, and carries the parameters in the plan", () => {
    const withParameter = (parameter: { name: string; type: "float" | "vec3"; defaultValue: number[] }, id = "p1") => edited((doc) => {
      doc.parameters = [{ id, ...parameter }];
      doc.nodes.push({ id: "intensity", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: id, valueType: parameter.type } });
      doc.edges.push({ id: "e-intensity", sourceNodeId: "intensity", sourcePinId: "out", targetNodeId: "output", targetPinId: "emitRate" });
    });
    const base = withParameter({ name: "Intensity", type: "float", defaultValue: [10] });
    const lowered = plan(base);
    expect(lowered.parameters).toEqual([{ id: "p1", name: "Intensity", type: "float", defaultValue: [10] }]);
    expect(operation(lowered, "intensity")).toMatchObject({ nodeType: "input.parameter", resolvedType: "float",
      properties: { parameterId: "p1", valueType: "float" } });
    expect(operation(lowered, "output").inputs.emitRate).toEqual({ kind: "operation", operationId: "intensity", pinId: "out" });
    const key = particleGraphCompileKey(base);
    expect(particleGraphCompileKey(withParameter({ name: "Power", type: "float", defaultValue: [99] }))).toBe(key);
    expect(particleGraphCompileKey(withParameter({ name: "Intensity", type: "float", defaultValue: [10] }, "p2"))).not.toBe(key);
  });

  it("refuses a Parameter node whose parameter was deleted", () => {
    const doc = edited((entry) => {
      entry.nodes.push({ id: "orphan", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "gone", valueType: "float" } });
    });
    const result = lowerParticleGraphDocument(doc);
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "particle.parameterMissing", nodeId: "orphan", severity: "error" }),
    ]));
  });
});
