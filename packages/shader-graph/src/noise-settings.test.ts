import { describe, expect, it } from "vitest";
import { createDefaultMaterialDocument, type MaterialDocument } from "./document";
import { nodeIsLegalInDomain } from "./catalog";
import { lowerMaterialDocument } from "./lower";
import { noiseSettings, vectorNoiseSettings } from "./noise-settings";

function noisy(type: string, pin: string, properties: Record<string, unknown>): MaterialDocument {
  const doc = createDefaultMaterialDocument("Noisy");
  doc.nodes.push({ id: "noise", type, position: { x: 0, y: 0 }, properties });
  doc.edges.push({ id: "noise-output", sourceNodeId: "noise", sourcePinId: pin, targetNodeId: "output", targetPinId: "roughness" });
  return doc;
}
function planOf(doc: MaterialDocument) {
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  return lowered.plan;
}

describe("Noise and Vector Noise", () => {
  it("cost as much as their function, times the Levels, in the Material's cost", () => {
    const weight = (properties: Record<string, unknown>) => planOf(noisy("noise.levels", "out", properties)).cost.weight;
    const one = weight({ function: "value", levels: 1 }), three = weight({ function: "value", levels: 3 }), five = weight({ function: "value", levels: 5 });
    expect(three - one).toBeGreaterThan(0);
    expect(five - three).toBe(three - one);
    expect(weight({ function: "voronoi", levels: 1 })).toBeGreaterThan(one);
    // Tiling costs each Level more, and Value the most: it is then no cheaper than Simplex.
    for (const fn of ["simplex", "gradient", "value", "voronoi"]) expect(weight({ function: fn, tiling: true }), fn).toBeGreaterThan(weight({ function: fn }));
    expect(weight({ function: "value" })).toBeLessThan(weight({ function: "simplex" }));
    expect(weight({ function: "value", tiling: true })).toBeGreaterThan(weight({ function: "simplex", tiling: true }));
    const vector = (fn: string) => planOf(noisy("noise.vector", "w", { function: fn })).cost.weight;
    expect(vector("voronoi")).toBeGreaterThan(vector("cell"));
  });

  it("compile another shader for another setting, and the same one for other numbers on the pins", () => {
    const program = (properties: Record<string, unknown>) => planOf(noisy("noise.levels", "out", properties)).programHash;
    expect(new Set([{}, { levels: 3 }, { function: "value" }, { turbulence: false }, { tiling: true }].map(program)).size).toBe(5);
    expect(program({ "default:outputMin": [0] })).not.toBe(program({ turbulence: false }));
  });

  it("read settings they cannot have as the ones they start with, and keep numbers within their range", () => {
    expect(noiseSettings({ properties: { function: "marble", levels: 40, repeatSize: -3.4 } })).toEqual({ function: "simplex", levels: 10, turbulence: true, tiling: false, repeatSize: 1 });
    expect(noiseSettings({ properties: { levels: 2.6, repeatSize: Number.NaN } })).toMatchObject({ levels: 3, repeatSize: 512 });
    expect(vectorNoiseSettings({ properties: { function: 4, tiling: "yes", tileSize: 12.2 } })).toEqual({ function: "cell", tiling: false, tileSize: 12 });
  });

  it("leave an unwired Position to the compiler, which feeds it the UV, and are for every kind of Material", () => {
    expect(planOf(noisy("noise.levels", "out", {})).operations.find(({ id }) => id === "noise")?.inputs).not.toHaveProperty("position");
    for (const type of ["noise.levels", "noise.vector"]) for (const domain of ["surface", "landscape", "postProcess", "particle", "text", "decal", "ui", "portal"] as const) expect(nodeIsLegalInDomain(type, domain), `${type} ${domain}`).toBe(true);
  });
});
