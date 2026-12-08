import { describe, expect, it } from "vitest";
import { MATERIAL_CATALOG } from "./catalog";
import { MATERIAL_PALETTE_WEIGHTS, materialPaletteWeight } from "./palette-weights";
import { materialAddNodePalette, namedReroutePaletteNodes } from "./serialize-material";

describe("Material Add Node weights", () => {
  // Contract test: the weight table is keyed by catalog type, so a renamed or removed node must not leave a dead entry.
  it("names only real catalog types, each with an integer weight from 0 to 9", () => {
    const types = new Set(MATERIAL_CATALOG.map((definition) => definition.type));
    for (const [type, weight] of Object.entries(MATERIAL_PALETTE_WEIGHTS)) {
      expect(types.has(type), type).toBe(true);
      expect(Number.isInteger(weight) && weight >= 0 && weight <= 9, type).toBe(true);
    }
  });

  it("gives the Surface Add Node rows their weights", () => {
    const weights = Object.fromEntries(materialAddNodePalette("surface").map((row) => [row.id, row.weight]));
    expect(weights).toMatchObject({
      "math.multiply": 9,
      "texture.sample": 9,
      "input.uv": 8,
      "math.clamp": 7,
      "noise.perlin": 6,
      "function.call": 4,
      "derivative.ddx": 1,
      "custom.glsl": 1,
    });
  });

  it("lifts a domain's own nodes to at least 5 in that domain, but not surface-only nodes in Surface", () => {
    expect([
      materialPaletteWeight("input.cameraPosition", "surface"),
      materialPaletteWeight("input.cameraPosition", "postProcess"),
      materialPaletteWeight("input.sceneNormal", "postProcess"),
      materialPaletteWeight("input.worldTangent", "decal"),
      materialPaletteWeight("input.waterFoam", "surface"),
      materialPaletteWeight("input.waterFoam", "landscape"),
      materialPaletteWeight("input.ui", "ui"),
      materialPaletteWeight("math.multiply", "ui"),
    ]).toEqual([3, 5, 5, 5, 0, 0, 8, 9]);
  });

  it("weights Named Reroute rows and keeps per-graph usage rows out of Add Node history", () => {
    const graph = {
      nodes: [{ id: "decl", type: "reroute.declaration", position: { x: 0, y: 0 }, properties: { name: "Mask", color: [1, 0, 0] } }],
      edges: [],
    };
    const rows = namedReroutePaletteNodes(graph as Parameters<typeof namedReroutePaletteNodes>[0]);
    expect(rows.map((row) => [row.id, row.weight, row.noHistory === true])).toEqual([
      ["reroute.declaration", 4, false],
      ["reroute.usage:decl", 4, true],
    ]);
  });
});
