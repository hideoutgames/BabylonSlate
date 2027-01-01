import { describe, expect, it } from "vitest";
import {
  MATERIAL_CATALOG,
  materialNodeDefinition,
  materialPaletteEntries,
  nodeIsLegalInDomain,
  nodeIsLegalInStage,
  parseMaterialDomain,
} from "./catalog";

/** GLSL ES 1.00/3.00 builtins the plan requires as first-class nodes. */
const REQUIRED_GLSL_NODES = [
  "math.add",
  "math.subtract",
  "math.multiply",
  "math.divide",
  "math.negate",
  "math.reciprocal",
  "math.radians",
  "math.degrees",
  "math.sin",
  "math.cos",
  "math.tan",
  "math.asin",
  "math.acos",
  "math.atan",
  "math.atan2",
  "math.pow",
  "math.exp",
  "math.exp2",
  "math.log",
  "math.log2",
  "math.sqrt",
  "math.inverseSqrt",
  "math.abs",
  "math.sign",
  "math.floor",
  "math.ceil",
  "math.round",
  "math.fract",
  "math.mod",
  "math.min",
  "math.max",
  "math.clamp",
  "math.saturate",
  "math.mix",
  "math.step",
  "math.smoothstep",
  "vector.dot",
  "vector.cross",
  "vector.length",
  "vector.distance",
  "vector.normalize",
  "vector.reflect",
  "vector.refract",
  "vector.combine",
  "vector.split",
  "logic.equal",
  "logic.notEqual",
  "logic.lessThan",
  "logic.greaterThan",
  "logic.select",
  "derivative.ddx",
  "derivative.ddy",
  "derivative.fwidth",
  "texture.sample",
  "texture.sampleLod",
];

describe("material node catalog", () => {
  it("defines every required GLSL builtin node", () => {
    const missing = REQUIRED_GLSL_NODES.filter(
      (type) => materialNodeDefinition(type) === undefined,
    );
    expect(missing).toEqual([]);
  });

  it("gives every node a unique type and Title Case title", () => {
    const seen = new Set<string>();
    for (const definition of MATERIAL_CATALOG) {
      expect(seen.has(definition.type)).toBe(false);
      seen.add(definition.type);
      expect(definition.title).toMatch(/^[A-Z0-9]/);
      expect(definition.category.length).toBeGreaterThan(0);
    }
  });

  it("gives every pin a unique id inside its node", () => {
    for (const definition of MATERIAL_CATALOG) {
      const ids = [
        ...definition.inputs.map((pin) => pin.id),
        ...definition.outputs.map((pin) => pin.id),
      ];
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("types arithmetic generically for mixed numeric inputs", () => {
    const add = materialNodeDefinition("math.add");
    expect(add?.inputs.map((pin) => pin.type.kind)).toEqual([
      "generic",
      "generic",
    ]);
    expect(add?.outputs[0]?.type.kind).toBe("generic");
  });

  it("reduces dot and length to a float regardless of input width", () => {
    expect(materialNodeDefinition("vector.dot")?.outputs[0]?.type).toEqual({
      kind: "float",
    });
    expect(materialNodeDefinition("vector.length")?.outputs[0]?.type).toEqual({
      kind: "float",
    });
  });

  it("marks derivatives as needing the derivatives capability", () => {
    expect(materialNodeDefinition("derivative.fwidth")?.requires).toContain(
      "derivatives",
    );
  });

  it("restricts derivatives to the fragment stage", () => {
    expect(materialNodeDefinition("derivative.ddx")?.stages).toEqual([
      "fragment",
    ]);
  });

  it("scopes the scene's normal to post-process graphs, and its color and depth to those and Surface ones but no Landscape's", () => {
    expect(nodeIsLegalInDomain("input.sceneNormal", "postProcess")).toBe(true);
    expect(nodeIsLegalInDomain("input.sceneNormal", "surface")).toBe(false);
    expect(nodeIsLegalInDomain("input.sceneDepth", "postProcess")).toBe(true);
    expect(nodeIsLegalInDomain("input.sceneDepth", "surface")).toBe(true);
    // What reads the solid scene's depth draws after it, and the ground is that depth.
    for (const type of ["input.sceneDepth", "input.depthFade", "input.sceneColor"]) expect(nodeIsLegalInDomain(type, "landscape"), type).toBe(false);
    expect(nodeIsLegalInDomain("input.pixelDepth", "landscape")).toBe(true);
    expect(nodeIsLegalInDomain("input.depthFade", "postProcess")).toBe(false);
    expect(nodeIsLegalInDomain("input.sceneNormal", "postProcess")).toBe(true);
    expect(nodeIsLegalInDomain("input.sceneNormal", "surface")).toBe(false);
    expect(nodeIsLegalInDomain("output.surface", "postProcess")).toBe(false);
    expect(nodeIsLegalInDomain("output.postProcess", "surface")).toBe(false);
  });

  it("gives the Decal domain its own output, projected-surface inputs and no mesh, vertex or scene-buffer inputs", () => {
    expect(parseMaterialDomain("decal")).toBe("decal");
    expect(materialNodeDefinition("output.decal")).toMatchObject({ title: "Decal Output", terminal: "decal" });
    expect(materialNodeDefinition("output.decal")?.inputs.map((pin) => pin.name))
      .toEqual(["Base Color", "Opacity", "Normal", "Roughness", "Metallic", "Ambient Occlusion", "Emissive"]);
    for (const type of ["input.uv", "input.worldPosition", "input.worldNormal", "input.worldTangent", "input.viewDirection",
      "input.cameraPosition", "input.objectPosition", "shading.normalMap", "shading.fresnel", "texture.triplanar", "texture.sample",
      "input.screenUv", "math.mix", "noise.voronoi"]) expect(nodeIsLegalInDomain(type, "decal"), type).toBe(true);
    for (const type of ["input.vertexPosition", "input.vertexNormal", "input.vertexColor", "input.sceneColor", "input.sceneDepth",
      "input.sceneNormal", "input.particleColor", "input.waterSurface", "input.mirrorReflection", "landscape.height", "output.surface"])
      expect(nodeIsLegalInDomain(type, "decal"), type).toBe(false);
    // Decal nodes are not Surface ones: the Decal Output never reaches another domain's palette.
    expect(nodeIsLegalInDomain("output.decal", "surface")).toBe(false);
    expect(materialPaletteEntries("decal").some((entry) => entry.type === "input.sceneColor")).toBe(false);
  });

  it("offers a Portal Material the opening's World Position and a Fresnel, and none of a mesh's other inputs", () => {
    const offered = materialPaletteEntries("portal").map((entry) => entry.type);
    expect(offered).toEqual(expect.arrayContaining(["input.uv", "input.worldPosition", "shading.fresnel"]));
    for (const type of ["input.worldNormal", "input.viewDirection", "input.cameraPosition", "input.objectPosition", "shading.normalMap"]) expect(offered, type).not.toContain(type);
  });

  it("scopes Particle Color to the particle domain", () => {
    expect(materialNodeDefinition("input.particleColor")?.title).toBe(
      "Particle Color",
    );
    expect(nodeIsLegalInDomain("input.particleColor", "particle")).toBe(true);
    expect(nodeIsLegalInDomain("input.particleColor", "surface")).toBe(false);
    expect(nodeIsLegalInDomain("input.worldPosition", "particle")).toBe(false);
    expect(nodeIsLegalInDomain("shading.normalMap", "particle")).toBe(false);
    expect(nodeIsLegalInDomain("input.sceneColor", "particle")).toBe(false);
    expect(nodeIsLegalInDomain("output.surface", "particle")).toBe(false);
    expect(nodeIsLegalInDomain("math.mix", "particle")).toBe(true);
    expect(nodeIsLegalInDomain("vector.combine", "particle")).toBe(true);
  });

  it("allows shared math in both domains", () => {
    expect(nodeIsLegalInDomain("math.sin", "surface")).toBe(true);
    expect(nodeIsLegalInDomain("math.sin", "postProcess")).toBe(true);
  });

  it("parses known material domains and falls back to surface", () => {
    expect(parseMaterialDomain("particle")).toBe("particle");
    expect(parseMaterialDomain("postProcess")).toBe("postProcess");
    expect(parseMaterialDomain("surface")).toBe("surface");
    expect(parseMaterialDomain("ui")).toBe("ui");
    expect(parseMaterialDomain("nope")).toBe("surface");
    expect(parseMaterialDomain("UI")).toBe("surface");
  });

  const USER_INTERFACE_NODES = ["input.ui", "ui.roundedRectangle", "ui.ellipse", "ui.polygon", "ui.star", "ui.line", "ui.linearProgress", "ui.radialProgress"];

  it("offers the User Interface palette its output, its own nodes and the element and screen inputs, and no surface-only node", () => {
    const ui = materialPaletteEntries("ui").map((row) => row.type);
    expect(ui).toEqual(expect.arrayContaining([
      "output.ui", ...USER_INTERFACE_NODES, "input.uv", "input.screenUv", "input.screenSize", "input.time", "math.add", "const.color",
    ]));
    const surfaceOnly = MATERIAL_CATALOG.filter((definition) => definition.domains?.length === 1 && definition.domains[0] === "surface");
    expect(surfaceOnly.length).toBeGreaterThan(0);
    for (const definition of surfaceOnly) expect(ui, definition.type).not.toContain(definition.type);
    for (const type of ["output.surface", "output.text", "input.particleColor", "input.sceneColor", "landscape.height"]) {
      expect(ui, type).not.toContain(type);
    }
  });

  it("keeps the User Interface nodes and output out of every other domain", () => {
    for (const domain of ["surface", "landscape", "postProcess", "particle", "text"] as const) {
      for (const type of [...USER_INTERFACE_NODES, "output.ui"]) {
        expect(nodeIsLegalInDomain(type, domain), `${type} in ${domain}`).toBe(false);
      }
    }
  });

  it("offers Truncate and Sphere Mask in every domain and stage, Sphere Mask reducing to a Float mask", () => {
    for (const type of ["math.truncate", "math.sphereMask"]) {
      for (const domain of ["surface", "landscape", "postProcess", "particle", "text", "decal", "ui"] as const) {
        expect(nodeIsLegalInDomain(type, domain), `${type} in ${domain}`).toBe(true);
      }
      expect([nodeIsLegalInStage(type, "vertex"), nodeIsLegalInStage(type, "fragment")], type).toEqual([true, true]);
    }
    const sphereMask = materialNodeDefinition("math.sphereMask")!;
    expect(sphereMask.inputs.map((pin) => [pin.id, pin.type.kind])).toEqual([["a", "generic"], ["b", "generic"], ["radius", "float"], ["hardness", "float"]]);
    expect(sphereMask.outputs.map((pin) => [pin.name, pin.type.kind])).toEqual([["Mask", "float"]]);
  });

  it("filters palette entries by domain", () => {
    const surface = materialPaletteEntries("surface").map((row) => row.type);
    expect(surface).toContain("output.surface");
    expect(surface).not.toContain("output.postProcess");
    expect(surface).toContain("input.sceneColor");
    expect(surface).not.toContain("input.sceneNormal");
    expect(surface).not.toContain("input.particleColor");
    const particle = materialPaletteEntries("particle").map((row) => row.type);
    expect(particle).toContain("output.particle");
    expect(particle).toContain("input.particleColor");
    expect(particle).not.toContain("output.surface");
    expect(particle).not.toContain("input.worldPosition");
    expect(particle).not.toContain("input.sceneColor");
  });

  it("offers UV only where the domain has a UV attribute", () => {
    for (const domain of ["surface", "landscape", "particle", "text", "ui"] as const) {
      expect(nodeIsLegalInDomain("input.uv", domain), domain).toBe(true);
    }
    expect(nodeIsLegalInDomain("input.uv", "postProcess")).toBe(false);
  });

  it("gives unwired math inputs defaults with a defined result", () => {
    const defaultOf = (type: string, pin: string) =>
      materialNodeDefinition(type)!.inputs.find((entry) => entry.id === pin)!.defaultValue![0]!;
    for (const [type, pin] of [["math.divide", "b"], ["math.mod", "b"], ["math.pow", "exponent"], ["math.atan2", "x"]] as const) {
      expect(defaultOf(type, pin), `${type}.${pin}`).not.toBe(0);
    }
    for (const type of ["math.reciprocal", "math.log", "math.log2", "math.inverseSqrt"]) {
      expect(defaultOf(type, "value"), type).toBeGreaterThan(0);
    }
    expect(defaultOf("math.clamp", "max")).toBeGreaterThan(defaultOf("math.clamp", "min"));
    expect(defaultOf("math.smoothstep", "edgeB")).toBeGreaterThan(defaultOf("math.smoothstep", "edgeA"));
    expect(defaultOf("math.remap", "fromMax")).toBeGreaterThan(defaultOf("math.remap", "fromMin"));
    expect(defaultOf("math.remap", "toMax")).toBeGreaterThan(defaultOf("math.remap", "toMin"));
  });

  it("defaults a half-wired Multiply and Mix to something visible, and lists other engines' names for search", () => {
    const defaultOf = (type: string, pin: string) => materialNodeDefinition(type)!.inputs.find((entry) => entry.id === pin)!.defaultValue;
    // Multiply by 1 passes A through; by 0 an unwired B would turn the result black.
    expect(defaultOf("math.multiply", "b")).toEqual([1]);
    expect(defaultOf("math.mix", "alpha")).toEqual([0.5]);
    // Nodes of every kind take their aliases from the table, not only the generic math ones.
    expect(materialNodeDefinition("vector.combine")!.searchAliases).toContain("append");
    expect(materialNodeDefinition("math.oneMinus")!.searchAliases).toContain("1-x");
    expect(materialNodeDefinition("noise.perlin")!.searchAliases).toEqual(expect.arrayContaining(["simplex", "gradient noise"]));
  });

  it("costs a texture sample above a scalar multiply", () => {
    const sample = materialNodeDefinition("texture.sample")!;
    const multiply = materialNodeDefinition("math.multiply")!;
    expect(sample.cost).toBeGreaterThan(multiply.cost);
    expect(sample.samples).toBe(1);
  });

  it("gives Texture Sample LOD the channel outputs of Texture Sample", () => {
    const outputs = (type: string) => materialNodeDefinition(type)!.outputs.map((pin) => pin.id);
    // Both nodes share one realisation, which provides every channel.
    expect(outputs("texture.sampleLod")).toEqual(outputs("texture.sample"));
  });
});
