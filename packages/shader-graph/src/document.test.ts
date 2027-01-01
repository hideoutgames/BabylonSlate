import { describe, expect, it } from "vitest";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  createImportedMaterialDocument,
  materialBlendModesFor,
  materialDependencies,
  missingPackedMaterialTextureGuids,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  setMaterialDomain,
} from "./document";

describe("material document", () => {
  it("keeps new Color Parameter Vector4 connections intact", () => {
    const doc = normalizeMaterialDocument({
      nodes: [{ id: "tint", type: "param.color", properties: { name: "Tint" } }],
      edges: [{ id: "tint-edge", sourceNodeId: "tint", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" }],
    });
    expect(doc.nodes.find((node) => node.id === "tint")?.properties.value).toEqual([1, 1, 1, 1]);
    expect(doc.edges[0]?.sourcePinId).toBe("out");
  });
  it("creates a surface material whose default graph reaches the output", () => {
    const doc = createDefaultMaterialDocument("Rock");
    expect(doc.name).toBe("Rock");
    expect(doc.domain).toBe("surface");
    const terminal = doc.nodes.find((node) => node.type === "output.surface");
    expect(terminal).toBeDefined();
    expect(
      doc.edges.some((edge) => edge.targetNodeId === terminal!.id),
    ).toBe(true);
  });

  it("defaults the preview to a cube with no custom mesh", () => {
    const doc = createDefaultMaterialDocument();
    expect(doc.preview).toEqual({ mesh: "cube", customMeshGuid: null });
  });

  it("normalizes a custom preview without a picked model back to cube", () => {
    const doc = normalizeMaterialDocument({
      preview: { mesh: "custom", customMeshGuid: null },
    });
    expect(doc.preview).toEqual({ mesh: "cube", customMeshGuid: null });
  });

  it("keeps the 2D preview and drops an unknown preview mesh to cube", () => {
    expect(normalizeMaterialDocument({ preview: { mesh: "flat", customMeshGuid: "model-1" } }).preview)
      .toEqual({ mesh: "flat", customMeshGuid: null });
    expect(normalizeMaterialDocument({ preview: { mesh: "quad" } }).preview).toEqual({ mesh: "cube", customMeshGuid: null });
  });

  it("fills missing fields when normalizing an unknown payload", () => {
    const doc = normalizeMaterialDocument({}, "Fallback");
    expect(doc.name).toBe("Fallback");
    expect(doc.domain).toBe("surface");
    expect(doc.blendMode).toBe("opaque");
    expect(Array.isArray(doc.nodes)).toBe(true);
    expect(Array.isArray(doc.edges)).toBe(true);
  });

  it("keeps an explicit post-process domain and its terminal", () => {
    const doc = normalizeMaterialDocument({
      name: "Blur",
      domain: "postProcess",
      nodes: [],
      edges: [],
    });
    expect(doc.domain).toBe("postProcess");
    expect(doc.nodes.some((node) => node.type === "output.postProcess")).toBe(
      true,
    );
  });

  it("creates a User Interface Material with a Color constant wired into its output, unlit, two-sided and translucent", () => {
    const doc = createDefaultMaterialDocument("Panel", "ui");
    expect(doc).toMatchObject({ domain: "ui", shadingModel: "unlit", blendMode: "translucent", twoSided: true, preview: { mesh: "plane" } });
    expect(doc.nodes.map((node) => node.type).sort()).toEqual(["const.color", "output.ui"]);
    expect(doc.edges).toEqual([
      expect.objectContaining({ sourceNodeId: "color", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" }),
    ]);
  });

  it("keeps a User Interface domain on normalization and forces its settings", () => {
    const doc = normalizeMaterialDocument({ domain: "ui", shadingModel: "pbr", blendMode: "opaque", twoSided: false, nodes: [], edges: [] });
    expect(doc).toMatchObject({ domain: "ui", shadingModel: "unlit", blendMode: "translucent", twoSided: true });
    expect(doc.nodes.map((node) => node.type)).toEqual(["output.ui"]);
    expect(normalizeMaterialDocument({ domain: "ui", blendMode: "additive" }).blendMode).toBe("additive");
    expect(normalizeMaterialDocument({ domain: "ui", blendMode: "multiply" }).blendMode).toBe("multiply");
    expect(materialBlendModesFor("ui")).toEqual(["translucent", "additive", "multiply"]);
    expect(normalizeMaterialDocument({ domain: "ui", blendMode: "masked" }).blendMode).toBe("translucent");
    expect(normalizeMaterialDocument(JSON.parse(JSON.stringify(createDefaultMaterialDocument("Panel", "ui"))))).toEqual(
      createDefaultMaterialDocument("Panel", "ui"),
    );
  });

  it("cuts a Portal Material out or fades it: unlit, one-sided, its output beside an authored graph", () => {
    const doc = createDefaultMaterialDocument("Rift", "portal");
    expect(doc).toMatchObject({ domain: "portal", shadingModel: "unlit", blendMode: "masked", twoSided: false, preview: { mesh: "plane" } });
    expect(doc.nodes.map((node) => node.type)).toEqual(["output.portal"]);
    expect(materialBlendModesFor("portal")).toEqual(["masked", "translucent"]);
    expect(normalizeMaterialDocument({ domain: "portal", shadingModel: "pbr", blendMode: "additive", twoSided: true })).toMatchObject({ shadingModel: "unlit", blendMode: "masked", twoSided: false });
    // A switch replaces the output and takes the new domain's settings, both ways.
    const switched = setMaterialDomain(createDefaultMaterialDocument("Rock"), "portal");
    expect(switched).toMatchObject({ domain: "portal", shadingModel: "unlit", blendMode: "masked" });
    expect(switched.nodes.filter((node) => node.type.startsWith("output.")).map((node) => node.type)).toEqual(["output.portal"]);
    expect(setMaterialDomain(switched, "surface")).toMatchObject({ domain: "surface", shadingModel: "pbr", blendMode: "opaque" });
  });

  it("treats leftover interface domain strings as surface", () => {
    const doc = normalizeMaterialDocument({
      name: "HudGlow",
      domain: "interface",
      nodes: [],
      edges: [],
    });
    expect(doc.domain).toBe("surface");
    expect(doc.nodes.some((node) => node.type === "output.surface")).toBe(true);
    expect(doc.nodes.some((node) => node.type === "output.interface")).toBe(
      false,
    );
  });

  it("builds an imported Material whose texture feeds Base Color", () => {
    const doc = createImportedMaterialDocument({ textureGuid: "tex-1", shadingModel: "unlit" });
    expect(doc.domain).toBe("surface");
    expect(doc.shadingModel).toBe("unlit");
    expect(doc.edges).toContainEqual(expect.objectContaining({ sourceNodeId: "sample", targetNodeId: "output", targetPinId: "baseColor" }));
    const sample = doc.nodes.find((node) => node.type === "texture.sample");
    expect(sample).toBeDefined();
    expect(materialDependencies(doc).textures).toEqual(["tex-1"]);
  });

  it("collects texture, function and preview mesh dependencies deterministically", () => {
    const doc = createDefaultMaterialDocument();
    doc.preview = { mesh: "custom", customMeshGuid: "model-9" };
    doc.nodes.push(
      {
        id: "tex-b",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { textureGuid: "tex-b" },
      },
      {
        id: "tex-a",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { textureGuid: "tex-a" },
      },
      {
        id: "call",
        type: "function.call",
        position: { x: 0, y: 0 },
        properties: { functionGuid: "fn-1" },
      },
      // Triplanar samples only a wired texture: a guid left on it is no dependency.
      {
        id: "tri",
        type: "texture.triplanar",
        position: { x: 0, y: 0 },
        properties: { textureGuid: "tex-stray" },
      },
    );
    const deps = materialDependencies(doc);
    expect(deps.textures).toEqual(["tex-a", "tex-b"]);
    expect(deps.functions).toEqual(["fn-1"]);
    expect(deps.meshes).toEqual(["model-9"]);
    expect(deps.all).toEqual(["fn-1", "model-9", "tex-a", "tex-b"]);
  });

  it("lists Material texture guids missing from a packed Texture set", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "tex-a",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { textureGuid: "tex-1" },
      },
      {
        id: "tex-b",
        type: "param.texture",
        position: { x: 0, y: 80 },
        properties: { textureGuid: "tex-2" },
      },
    );
    expect(
      missingPackedMaterialTextureGuids([doc], new Set(["tex-1"])),
    ).toEqual(["tex-2"]);
    expect(
      missingPackedMaterialTextureGuids([doc], new Set(["tex-1", "tex-2"])),
    ).toEqual([]);
  });

  it("creates a material function with matching interface and plumbing nodes", () => {
    const fn = createDefaultMaterialFunctionDocument("Tint");
    expect(fn.inputs.length).toBeGreaterThan(0);
    expect(fn.outputs.length).toBeGreaterThan(0);
    expect(fn.nodes.some((node) => node.type === "function.input")).toBe(true);
    expect(fn.nodes.some((node) => node.type === "function.output")).toBe(true);
  });

  it("keeps only pin types that are vectors on a generic input of the node", () => {
    const doc = normalizeMaterialDocument({
      nodes: [
        { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: { "pinType:a": "vec3", "pinType:b": "float", "pinType:out": "vec2", "pinType:gone": "vec4", "default:b": [2] } },
        { id: "uv", type: "texture.transformUv", position: { x: 0, y: 0 }, properties: { "pinType:tiling": "vec3" } },
      ],
      edges: [],
    });
    expect(doc.nodes.find((node) => node.id === "mul")?.properties).toEqual({ "pinType:a": "vec3", "default:b": [2] });
    expect(doc.nodes.find((node) => node.id === "uv")?.properties).toEqual({});
  });

  it("keeps stable function pin ids when normalizing", () => {
    const fn = normalizeMaterialFunctionDocument({
      name: "Tint",
      inputs: [{ id: "in_color", name: "Renamed Color", type: "vec3" }],
      outputs: [{ id: "out_value", name: "Result", type: "vec3" }],
      nodes: [],
      edges: [],
    });
    expect(fn.inputs[0]?.id).toBe("in_color");
    expect(fn.inputs[0]?.name).toBe("Renamed Color");
    expect(fn.outputs[0]?.id).toBe("out_value");
  });
});

describe("switching material domain", () => {
  it("keeps a Landscape graph on normalization and drops its specific nodes when returning to Surface", () => {
    const doc = createDefaultMaterialDocument("Terrain", "landscape");
    doc.nodes.push({ id: "height", type: "landscape.height", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: "height-edge", sourceNodeId: "height", sourcePinId: "height", targetNodeId: "output", targetPinId: "roughness" });
    expect(normalizeMaterialDocument(doc).domain).toBe("landscape");
    const surface = setMaterialDomain(doc, "surface");
    expect(surface.nodes.some((node) => node.id === "height")).toBe(false);
    // Only the dropped node's wire goes; Base Color stays wired into the same output.
    expect(surface.edges.map((edge) => edge.id)).toEqual(["e-color-output"]);
    expect(surface.nodes.filter((node) => node.type === "output.surface")).toEqual([
      expect.objectContaining({ id: "output", position: { x: 400, y: 0 } }),
    ]);
  });

  it("keeps the Material Output with its position, pin defaults and wires across a Surface and Landscape round trip", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes = doc.nodes.map((node) =>
      node.id === "output"
        ? { ...node, position: { x: 640, y: 120 }, properties: { "default:metallic": [1] } }
        : node,
    );
    doc.nodes.push({ id: "rough", type: "const.float", position: { x: 0, y: 200 }, properties: { value: 0.2 } });
    doc.edges.push({ id: "rough-edge", sourceNodeId: "rough", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });

    const landscape = setMaterialDomain(doc, "landscape");
    expect(landscape.domain).toBe("landscape");
    expect(landscape.nodes).toEqual(doc.nodes);
    expect(landscape.edges).toEqual(doc.edges);

    const surface = setMaterialDomain(landscape, "surface");
    expect(surface.nodes).toEqual(doc.nodes);
    expect(surface.edges).toEqual(doc.edges);
  });

  it("creates a Decal Material, Translucent and lit, with its Base Color seed wired into a Decal Output", () => {
    const doc = createDefaultMaterialDocument("Scorch", "decal");
    expect(doc).toMatchObject({ domain: "decal", shadingModel: "pbr", blendMode: "translucent" });
    expect(doc.nodes.map((node) => node.type).sort()).toEqual(["const.color", "output.decal"]);
    expect(doc.edges).toEqual([expect.objectContaining({ sourceNodeId: "baseColor", targetNodeId: "output", targetPinId: "baseColor" })]);
    expect(normalizeMaterialDocument(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it("retypes the output between Surface and Decal, keeping the wires and defaults of the pins both have", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes = doc.nodes.map((node) =>
      node.id === "output" ? { ...node, position: { x: 640, y: 120 }, properties: { "default:metallic": [1], "default:specular": [0.2] } } : node);
    doc.nodes.push({ id: "offset", type: "const.vec3", position: { x: 0, y: 200 }, properties: { value: [0, 1, 0] } });
    doc.nodes.push({ id: "vertex", type: "input.vertexColor", position: { x: 0, y: 400 }, properties: {} });
    doc.edges.push({ id: "offset-edge", sourceNodeId: "offset", sourcePinId: "out", targetNodeId: "output", targetPinId: "worldPositionOffset" });

    const decal = setMaterialDomain(doc, "decal");
    const output = decal.nodes.find((node) => node.id === "output")!;
    expect(output).toEqual({ id: "output", type: "output.decal", position: { x: 640, y: 120 }, properties: { "default:metallic": [1] } });
    // World Position Offset has no Decal pin, and Vertex Color no meaning on a projected surface.
    expect(decal.edges.map((edge) => edge.id)).toEqual(["e-color-output"]);
    expect(decal.nodes.some((node) => node.type === "input.vertexColor")).toBe(false);

    const back = setMaterialDomain(decal, "surface");
    expect(back.nodes.find((node) => node.id === "output")).toMatchObject({ type: "output.surface", properties: { "default:metallic": [1] } });
    expect(back.edges.map((edge) => edge.id)).toEqual(["e-color-output"]);
  });

  it("puts a replaced output node where the old one was", () => {
    const doc = createDefaultMaterialDocument("Badge");
    doc.nodes = doc.nodes.map((node) => node.id === "output" ? { ...node, position: { x: 980, y: -40 } } : node);
    doc.nodes.push({ id: "sample", type: "texture.sample", position: { x: 340, y: 0 }, properties: {} });

    const ui = setMaterialDomain(doc, "ui");
    expect(ui.nodes.filter((node) => node.type === "output.ui")).toEqual([
      { id: "output", type: "output.ui", position: { x: 980, y: -40 }, properties: {} },
    ]);
    expect(ui.edges).toEqual([
      { id: "e-color-output", sourceNodeId: "baseColor", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" },
    ]);

    const particle = setMaterialDomain(ui, "particle");
    expect(particle.nodes.find((node) => node.type === "output.particle")).toMatchObject({ id: "output", position: { x: 980, y: -40 } });
    // Particle Color goes 400 left of the leftmost kept node (the sample; the untouched Base Color seed is dropped), level with the output.
    expect(particle.nodes.find((node) => node.type === "input.particleColor")!.position).toEqual({ x: -60, y: -40 });
  });

  it("keeps Multiply in every domain with blend modes, Text's blending ones included", () => {
    for (const domain of ["surface", "landscape", "decal"] as const) {
      expect(normalizeMaterialDocument({ ...createDefaultMaterialDocument("M", domain), blendMode: "multiply" }).blendMode, domain).toBe("multiply");
      expect(materialBlendModesFor(domain), domain).toEqual(["opaque", "masked", "translucent", "additive", "multiply"]);
    }
    const text = (blendMode: string) => normalizeMaterialDocument({ ...createDefaultMaterialDocument("T", "text"), blendMode } as never).blendMode;
    expect(text("multiply")).toBe("multiply");
    expect(text("additive")).toBe("additive");
    // Text always blends: a mode it does not offer reads as Translucent.
    expect(text("opaque")).toBe("translucent");
    expect(text("masked")).toBe("translucent");
    expect(materialBlendModesFor("text")).toEqual(["translucent", "additive", "multiply"]);
    expect(materialBlendModesFor("particle")).toEqual([]);
    expect(materialBlendModesFor("postProcess")).toEqual([]);
  });

  it("stores no Blend Mode of its own for a Post-Process Material, loaded or switched to", () => {
    expect(normalizeMaterialDocument({ ...createDefaultMaterialDocument("P", "postProcess"), blendMode: "masked" }).blendMode).toBe("opaque");
    const translucent = { ...createDefaultMaterialDocument("S"), blendMode: "translucent" as const };
    expect(setMaterialDomain(translucent, "postProcess").blendMode).toBe("opaque");
  });

  it("replaces the surface terminal with the post-process terminal", () => {
    const doc = setMaterialDomain(
      createDefaultMaterialDocument("Rock"),
      "postProcess",
    );
    expect(doc.domain).toBe("postProcess");
    expect(doc.nodes.some((node) => node.type === "output.surface")).toBe(false);
    expect(doc.nodes.some((node) => node.type === "output.postProcess")).toBe(
      true,
    );
  });

  it("drops edges into the terminal it removed", () => {
    const doc = setMaterialDomain(
      createDefaultMaterialDocument("Rock"),
      "postProcess",
    );
    expect(doc.edges).toEqual([]);
  });

  it("removes nodes that are illegal in the new domain", () => {
    const post = createDefaultMaterialDocument("Blur", "postProcess");
    const surface = setMaterialDomain(post, "surface");
    expect(
      surface.nodes.some((node) => node.type === "input.sceneColor"),
    ).toBe(false);
    // Nothing shows through an Opaque surface; through a see-through one Scene Color reads, and it stays.
    expect(setMaterialDomain({ ...post, blendMode: "translucent" }, "surface").nodes.some((node) => node.type === "input.sceneColor")).toBe(true);
    // Screen UV is legal in every domain, so it stays.
    expect(
      surface.nodes.some((node) => node.type === "input.screenUv"),
    ).toBe(true);
  });

  it("creates a particle-domain graph with Particle Color into the particle terminal", () => {
    const doc = createDefaultMaterialDocument("Sparks", "particle");
    expect(doc.domain).toBe("particle");
    expect(doc.nodes.some((node) => node.type === "input.particleColor")).toBe(
      true,
    );
    expect(doc.nodes.some((node) => node.type === "output.particle")).toBe(true);
    expect(doc.nodes.some((node) => node.type === "output.surface")).toBe(false);
  });

  it("normalizes domain particle without collapsing it to surface", () => {
    expect(normalizeMaterialDocument({ domain: "particle" }).domain).toBe(
      "particle",
    );
  });

  it("switches a surface material to a Particle Output fed by Particle Color", () => {
    const doc = setMaterialDomain(
      createDefaultMaterialDocument("Rock"),
      "particle",
    );
    expect(doc.domain).toBe("particle");
    // The untouched Base Color seed goes with the surface terminal it fed.
    expect(doc.nodes.map((node) => node.type).sort()).toEqual([
      "input.particleColor",
      "output.particle",
    ]);
    const color = doc.nodes.find((node) => node.type === "input.particleColor")!;
    const output = doc.nodes.find((node) => node.type === "output.particle")!;
    expect(doc.edges).toEqual([
      expect.objectContaining({
        sourceNodeId: color.id,
        sourcePinId: "color",
        targetNodeId: output.id,
        targetPinId: "color",
      }),
    ]);
  });

  it("keeps the Surface Shading Model and Blend Mode across a Particle round trip", () => {
    const doc = { ...createDefaultMaterialDocument("Rock"), blendMode: "masked" as const };
    const surface = setMaterialDomain(setMaterialDomain(doc, "particle"), "surface");
    expect(surface.shadingModel).toBe("pbr");
    expect(surface.blendMode).toBe("masked");
  });

  it("drops the Text-forced unlit, translucent and two-sided settings when leaving Text", () => {
    const surface = setMaterialDomain(createDefaultMaterialDocument("Label", "text"), "surface");
    expect(surface).toMatchObject({ shadingModel: "pbr", blendMode: "opaque", twoSided: false });
  });

  it("takes the User Interface settings and terminal when entering User Interface", () => {
    const doc = { ...createDefaultMaterialDocument("Rock"), blendMode: "masked" as const };
    doc.nodes.push(
      { id: "world", type: "input.worldPosition", position: { x: 0, y: 200 }, properties: {} },
      { id: "uv", type: "input.uv", position: { x: 0, y: 400 }, properties: {} },
    );
    const ui = setMaterialDomain(doc, "ui");
    expect(ui).toMatchObject({ domain: "ui", shadingModel: "unlit", blendMode: "translucent", twoSided: true });
    // The Surface terminal and the surface-only World Position go; UV is legal in both.
    expect(ui.nodes.map((node) => node.type).sort()).toEqual(["const.color", "input.uv", "output.ui"]);
    expect(ui.edges).toEqual([
      { id: "e-color-output", sourceNodeId: "baseColor", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" },
    ]);
  });

  it("carries what feeds the old output's color and Opacity into the User Interface Output", () => {
    const doc = createDefaultMaterialDocument("Badge");
    doc.nodes.push(
      { id: "sample", type: "texture.sample", position: { x: 0, y: 200 }, properties: {} },
      { id: "fade", type: "const.float", position: { x: 0, y: 400 }, properties: { value: [0.5] } },
    );
    doc.edges = [
      { id: "tint", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
      { id: "rough", sourceNodeId: "fade", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" },
      { id: "fade", sourceNodeId: "fade", sourcePinId: "out", targetNodeId: "output", targetPinId: "opacity" },
    ];
    for (const domain of ["surface", "landscape", "decal"] as const) {
      const ui = setMaterialDomain(setMaterialDomain(doc, domain), "ui");
      expect(ui.edges, domain).toEqual([
        { id: "tint", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "color" },
        { id: "fade", sourceNodeId: "fade", sourcePinId: "out", targetNodeId: "output", targetPinId: "opacity" },
      ]);
    }
    // Particle Color is a Particle-only node, so its wire goes with it.
    expect(setMaterialDomain(createDefaultMaterialDocument("Sparks", "particle"), "ui").edges).toEqual([]);
  });

  it("drops User Interface nodes and the forced settings when leaving User Interface", () => {
    const doc = createDefaultMaterialDocument("Panel", "ui");
    doc.nodes.push(
      { id: "shape", type: "ui.roundedRectangle", position: { x: 0, y: 200 }, properties: {} },
      { id: "element", type: "input.ui", position: { x: 0, y: 400 }, properties: {} },
    );
    doc.edges.push({ id: "fill", sourceNodeId: "shape", sourcePinId: "fill", targetNodeId: "output", targetPinId: "opacity" });
    const surface = setMaterialDomain(doc, "surface");
    expect(surface).toMatchObject({ shadingModel: "pbr", blendMode: "opaque", twoSided: false });
    expect(surface.nodes.map((node) => node.type).sort()).toEqual(["const.color", "output.surface"]);
    expect(surface.edges).toEqual([]);
    const text = setMaterialDomain(doc, "text");
    expect(text).toMatchObject({ shadingModel: "unlit", blendMode: "translucent", twoSided: true });
    expect(text.nodes.map((node) => node.type).sort()).toEqual(["const.color", "output.text"]);
  });

  it("keeps an edited Base Color constant when switching to Particle", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes = doc.nodes.map((node) =>
      node.id === "baseColor" ? { ...node, properties: { value: [1, 0, 0] } } : node,
    );
    const particle = setMaterialDomain(doc, "particle");
    const baseColor = particle.nodes.find((node) => node.id === "baseColor");
    expect(baseColor?.properties).toEqual({ value: [1, 0, 0] });
    // The added Particle Color (at least 320 wide) keeps an 80 gap from it.
    const color = particle.nodes.find((node) => node.type === "input.particleColor")!;
    expect(color.position.x + 320 + 80).toBeLessThanOrEqual(baseColor!.position.x);
  });

  it("wires one Particle Color however often the domain goes back and forth", () => {
    let doc = createDefaultMaterialDocument("Rock");
    for (const domain of ["particle", "surface", "particle"] as const) {
      doc = setMaterialDomain(doc, domain);
    }
    const colors = doc.nodes.filter((node) => node.type === "input.particleColor");
    expect(colors).toHaveLength(1);
    expect(doc.edges).toEqual([
      expect.objectContaining({ sourceNodeId: colors[0]!.id, targetPinId: "color" }),
    ]);

    // A Particle Color that survives the switch is wired rather than doubled
    // (copy it in a Particle Material, switch to Surface, paste, switch back).
    const stray = createDefaultMaterialDocument("Rock");
    stray.nodes.push({ id: "spare", type: "input.particleColor", position: { x: 0, y: 200 }, properties: {} });
    const wired = setMaterialDomain(stray, "particle");
    expect(wired.nodes.filter((node) => node.type === "input.particleColor").map((node) => node.id)).toEqual(["spare"]);
    expect(wired.edges).toEqual([expect.objectContaining({ sourceNodeId: "spare", targetPinId: "color" })]);
  });

  it("keeps nodes that are legal in both domains", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({
      id: "wave",
      type: "math.sin",
      position: { x: 0, y: 0 },
      properties: {},
    });
    const post = setMaterialDomain(doc, "postProcess");
    expect(post.nodes.some((node) => node.id === "wave")).toBe(true);
  });

  it("is a no-op when the domain is unchanged", () => {
    const doc = createDefaultMaterialDocument("Rock");
    expect(setMaterialDomain(doc, "surface")).toBe(doc);
  });
});
