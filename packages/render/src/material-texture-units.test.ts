import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, MATERIAL_CATALOG, materialTextureUnits, type MaterialDocument } from "@haptic/shader-graph";
import { texturesPastEmissiveLight } from "./haptic-lighting-block";
import { compileMaterialPlan } from "./material-compiler";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

const carriesNumbers = ({ type }: { type: unknown }) => !/texture|sampler|channel/i.test(JSON.stringify(type));
/** `types`, each with its first output added into the surface's Base Color. */
function reading(types: readonly string[], properties: Record<string, unknown> = {}, domain: "surface" | "decal" = "surface"): MaterialDocument {
  const document = createDefaultMaterialDocument("Reads", domain), position = { x: 0, y: 0 };
  const output = document.nodes.find(({ type }) => type.startsWith("output."))!.id;
  document.edges = document.edges.filter(({ targetPinId }) => targetPinId !== "baseColor");
  let last: [string, string] | null = null;
  types.forEach((type, index) => {
    const id = `node${index}`, pin = MATERIAL_CATALOG.find((node) => node.type === type)!.outputs.find(carriesNumbers)!.id;
    document.nodes.push({ id, type, position, properties: { name: id, textureGuid: `texture${index}`, ...properties } });
    if (!last) { last = [id, pin]; return; }
    const sum = `sum${index}`;
    document.nodes.push({ id: sum, type: "math.add", position, properties: {} });
    document.edges.push({ id: `${sum}a`, sourceNodeId: last[0], sourcePinId: last[1], targetNodeId: sum, targetPinId: "a" }, { id: `${sum}b`, sourceNodeId: id, sourcePinId: pin, targetNodeId: sum, targetPinId: "b" });
    last = [sum, "out"];
  });
  if (last) document.edges.push({ id: "color", sourceNodeId: last[0], sourcePinId: last[1], targetNodeId: output, targetPinId: "baseColor" });
  return document;
}
/** The names of the textures a Material's fragment program can read, and what its plan counts; null for a graph that does not lower alone. */
async function textures(document: MaterialDocument): Promise<{ names: string[]; counted: number; material: NodeMaterial } | null> {
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) return null;
  const engine = new NullEngine();
  engines.push(engine);
  engine.getCaps().textureLOD = true;
  const scene = new Scene(engine);
  const resolveTexture = (_guid: string, read?: string) => { const texture = new Texture(null, scene); if (read === "cube") Object.defineProperty(texture, "isCube", { value: true }); return texture; };
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "reads", resolveTexture });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  expect(await compiled.ready).toEqual([]);
  const [, fragment = ""] = compiled.material.compiledShaders.split("// Fragment shader");
  return { names: [...new Set([...fragment.matchAll(/^\s*uniform\s+(?:(?:lowp|mediump|highp)\s+)?\w*sampler\w*\s+(\w+)/gim)].map(([, name]) => name!))], counted: materialTextureUnits(lowered.plan), material: compiled.material };
}
/** The textures of its graph: those a Material with nothing but fixed values does not have. */
const own = async (document: MaterialDocument, domain: "surface" | "decal" = "surface") => {
  const found = await textures(document);
  if (!found) return null;
  const lighting = (await textures(reading([], {}, domain)))!.names;
  return { names: found.names.filter((name) => !lighting.includes(name)), counted: found.counted };
};

describe("materialTextureUnits", () => {
  it("counts every texture the program of each Surface node declares", async () => {
    const wrong: unknown[] = [];
    let compared = 0;
    for (const { type, domains, outputs } of MATERIAL_CATALOG) {
      if ((domains && !domains.includes("surface")) || !outputs.some(carriesNumbers)) continue;
      const found = await own(reading([type]));
      if (!found) continue;
      compared++;
      if (found.names.length !== found.counted) wrong.push([type, found.counted, found.names]);
    }
    expect(compared).toBeGreaterThan(80);
    expect(wrong).toEqual([]);
  });

  it("counts a texture that several nodes share once, and one of their own for each that has one", async () => {
    const water = ["input.waterWaves", "input.waterFoam", "input.waterDepthFade", "input.waterSceneColor", "input.waterReflection"];
    for (const nodes of [water, ["input.environmentSample", "input.environmentSample", "input.mirrorReflection", "input.sceneDepth", "texture.sample"], [...water, "input.environmentSample", "input.sceneDepth"]]) {
      const found = (await own(reading(nodes)))!;
      expect(found.counted, nodes.join()).toBe(found.names.length);
    }
  });

  it("counts a decal's own scene depth", async () => {
    const decal = (await textures(reading(["texture.sample"], {}, "decal")))!, lighting = (await textures(reading([])))!.names;
    expect(decal.names.filter((name) => !lighting.includes(name))).toHaveLength(decal.counted);
  });

  it("leaves the light of glowing Materials out of one whose Environment Sample takes the last place", async () => {
    const samples = Array<string>(9).fill("texture.sample");
    for (const [nodes, past] of [[samples, 0], [[...samples, "input.environmentSample"], 1], [[...samples.slice(1), "input.mirrorReflection"], 1]] as const) {
      const { material } = (await textures(reading(nodes)))!;
      expect(texturesPastEmissiveLight(material)).toBe(past);
    }
  });
});
