import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import {
  createDefaultMaterialDocument,
  lowerMaterialDocument,
  materialPinDefaultPropertyKey,
  type MaterialBuildPlan,
  type MaterialDocument,
  type MaterialGraphNode,
} from "@haptic/shader-graph";
import { compileMaterialPlan, type CompiledMaterial } from "./material-compiler";

const ENGINE_DEFAULT_MATERIAL_NAME = "engineDefaultMaterial";
/**
 * Checker cells per world unit. Quarter-unit cells fit the default primitives' sizes (1.5 box and plane, 10 ground)
 * at whole-unit positions, and the 2D grid's minor lines.
 */
export const ENGINE_DEFAULT_CHECKER_CELLS_PER_UNIT = 4;
/** The checker's greys in sRGB: a new surface Material's Base Color (0.8) and a slightly darker one. */
export const ENGINE_DEFAULT_CHECKER_GREYS = [204 / 255, 166 / 255] as const;
/** 0 in 3D; 1 in 2D, where the Material emits its checker. */
const ENGINE_DEFAULT_EMISSION_PARAMETER = "Emission";

/**
 * The Material that surfaces with no Material of their own draw with: a lit grey checker built from the same graph
 * nodes as an authored Material, so it lights, shades in CEL and Unlit viewport mode, and casts shadows as one does.
 *
 * The checker is world-aligned, not UV-mapped: square cells of a fixed world size, projected along each surface's
 * dominant world axis, so scaling a mesh never stretches them and neighbouring meshes' cells line up. A moving mesh
 * slides under its cells. The cells are filtered by each pixel's footprint (screen-space derivatives), so far and
 * grazing surfaces fade to the average grey instead of shimmering.
 */
export function engineDefaultMaterialDocument(): MaterialDocument {
  const doc = createDefaultMaterialDocument(ENGINE_DEFAULT_MATERIAL_NAME);
  const output = doc.nodes.find((node) => node.type === "output.surface")!;
  const nodes: MaterialGraphNode[] = [output];
  const edges: MaterialDocument["edges"] = [];
  const node = (id: string, type: string, properties: Record<string, unknown> = {}) =>
    nodes.push({ id, type, position: { x: nodes.length * 160 - 1600, y: 0 }, properties });
  const pin = (value: number) => [value];
  const wire = (source: string, sourcePin: string, target: string, targetPin: string) =>
    edges.push({ id: `e-${source}-${target}-${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
  const [light, dark] = ENGINE_DEFAULT_CHECKER_GREYS;
  node("position", "input.worldPosition");
  node("cells", "math.multiply", { [materialPinDefaultPropertyKey("b")]: pin(ENGINE_DEFAULT_CHECKER_CELLS_PER_UNIT) });
  wire("position", "position", "cells", "a");
  // The pattern is computed, not sampled, so no mipmap averages it: each axis is a square wave (+1 on even cells, -1 on
  // odd ones) box-filtered by the pixel's footprint in cells (fwidth), so a pixel straddling an edge mixes the two
  // greys, and faded to 0 (the average grey) as the footprint grows to a cell and a half, where the exact filter
  // would still ring. The edge distance keeps a cell's interior exactly ±1 even where float precision blurs the edge.
  node("width", "derivative.fwidth");
  wire("cells", "out", "width", "value");
  node("minWidth", "math.max", { [materialPinDefaultPropertyKey("b")]: pin(1e-4) });
  wire("width", "out", "minWidth", "a");
  node("inCell", "math.fract");
  wire("cells", "out", "inCell", "value");
  node("centred", "math.subtract", { [materialPinDefaultPropertyKey("b")]: pin(0.5) });
  wire("inCell", "out", "centred", "a");
  node("fromCentre", "math.abs");
  wire("centred", "out", "fromCentre", "value");
  node("toEdge", "math.subtract", { [materialPinDefaultPropertyKey("a")]: pin(0.5) });
  wire("fromCentre", "out", "toEdge", "b");
  node("halfWidth", "math.multiply", { [materialPinDefaultPropertyKey("b")]: pin(0.5) });
  wire("minWidth", "out", "halfWidth", "a");
  node("edgeRatio", "math.divide");
  wire("toEdge", "out", "edgeRatio", "a");
  wire("halfWidth", "out", "edgeRatio", "b");
  node("coverage", "math.saturate");
  wire("edgeRatio", "out", "coverage", "value");
  node("fadeRamp", "math.subtract", { [materialPinDefaultPropertyKey("a")]: pin(1.5) });
  wire("minWidth", "out", "fadeRamp", "b");
  node("fade", "math.saturate");
  wire("fadeRamp", "out", "fade", "value");
  node("pairs", "math.multiply", { [materialPinDefaultPropertyKey("b")]: pin(0.5) });
  wire("cells", "out", "pairs", "a");
  node("inPair", "math.fract");
  wire("pairs", "out", "inPair", "value");
  node("oddCell", "math.step", { [materialPinDefaultPropertyKey("edge")]: pin(0.5) });
  wire("inPair", "out", "oddCell", "value");
  node("oddTwice", "math.multiply", { [materialPinDefaultPropertyKey("b")]: pin(2) });
  wire("oddCell", "out", "oddTwice", "a");
  node("parity", "math.subtract", { [materialPinDefaultPropertyKey("a")]: pin(1) });
  wire("oddTwice", "out", "parity", "b");
  node("edged", "math.multiply");
  wire("parity", "out", "edged", "a");
  wire("coverage", "out", "edged", "b");
  node("wave", "math.multiply");
  wire("edged", "out", "wave", "a");
  wire("fade", "out", "wave", "b");
  // One-hot dominant axis of the world normal (ties go to X, then Y). Dropping it leaves the two in-plane cell
  // indices, so a face lying on a cell boundary never flickers between cells.
  node("normal", "input.worldNormal");
  node("facing", "math.abs");
  wire("normal", "normal", "facing", "value");
  node("axes", "vector.split");
  wire("facing", "out", "axes", "value");
  node("acrossX", "math.max");
  wire("axes", "y", "acrossX", "a");
  wire("axes", "z", "acrossX", "b");
  node("alongX", "math.step");
  wire("acrossX", "out", "alongX", "edge");
  wire("axes", "x", "alongX", "value");
  node("yOverZ", "math.step");
  wire("axes", "z", "yOverZ", "edge");
  wire("axes", "y", "yOverZ", "value");
  node("notX", "math.subtract", { [materialPinDefaultPropertyKey("a")]: pin(1) });
  wire("alongX", "out", "notX", "b");
  node("alongY", "math.multiply");
  wire("yOverZ", "out", "alongY", "a");
  wire("notX", "out", "alongY", "b");
  node("alongZ", "math.subtract");
  wire("notX", "out", "alongZ", "a");
  wire("alongY", "out", "alongZ", "b");
  node("dominant", "vector.combine");
  wire("alongX", "out", "dominant", "x");
  wire("alongY", "out", "dominant", "y");
  wire("alongZ", "out", "dominant", "z");
  node("all", "const.vec3", { value: [1, 1, 1] });
  node("inPlane", "math.subtract");
  wire("all", "out", "inPlane", "a");
  wire("dominant", "xyz", "inPlane", "b");
  // The dominant axis's wave becomes 1, so the product of the three is the two in-plane waves': +1 where their cells
  // agree (light), -1 where they differ (dark), and towards 0 as either is filtered away.
  node("planar", "math.multiply");
  wire("wave", "out", "planar", "a");
  wire("inPlane", "out", "planar", "b");
  node("waves", "math.add");
  wire("planar", "out", "waves", "a");
  wire("dominant", "xyz", "waves", "b");
  node("waveAxes", "vector.split");
  wire("waves", "out", "waveAxes", "value");
  node("waveXY", "math.multiply");
  wire("waveAxes", "x", "waveXY", "a");
  wire("waveAxes", "y", "waveXY", "b");
  node("agreement", "math.multiply");
  wire("waveXY", "out", "agreement", "a");
  wire("waveAxes", "z", "agreement", "b");
  // 0 (light) where the cells agree, 1 (dark) where they differ, 0.5 (the average) once filtered away.
  node("halfAgreement", "math.multiply", { [materialPinDefaultPropertyKey("b")]: pin(0.5) });
  wire("agreement", "out", "halfAgreement", "a");
  node("odd", "math.subtract", { [materialPinDefaultPropertyKey("a")]: pin(0.5) });
  wire("halfAgreement", "out", "odd", "b");
  node("light", "const.color", { value: [light, light, light] });
  node("dark", "const.color", { value: [dark, dark, dark] });
  node("checker", "math.mix");
  wire("light", "out", "checker", "a");
  wire("dark", "out", "checker", "b");
  wire("odd", "out", "checker", "alpha");
  wire("checker", "out", "output", "baseColor");
  node("emission", "param.float", { name: ENGINE_DEFAULT_EMISSION_PARAMETER, value: [0] });
  node("glow", "math.multiply");
  wire("checker", "out", "glow", "a");
  wire("emission", "out", "glow", "b");
  wire("glow", "out", "output", "emissive");
  return { ...doc, nodes, edges };
}

let plan: MaterialBuildPlan | undefined;
const compiled = new WeakMap<Material, CompiledMaterial>();

function engineDefaultPlan(): MaterialBuildPlan {
  if (plan) return plan;
  const lowered = lowerMaterialDocument(engineDefaultMaterialDocument());
  if (!lowered.ok) throw new Error(`The engine default material does not lower: ${lowered.diagnostics.map((row) => row.message).join("; ")}`);
  return (plan = lowered.plan);
}

export function isEngineDefaultMaterial(material: Material | null | undefined): boolean {
  return !!material && compiled.has(material);
}

export function createEngineDefaultMaterial(scene: Scene): NodeMaterial {
  // The graph builds once its blocks' shader code has loaded, and only then creates the environment BRDF table every
  // lit Material samples. Creating the table now starts its decode with the Scene and keeps it out of later frames.
  GetEnvironmentBRDFTexture(scene);
  const result = compileMaterialPlan(engineDefaultPlan(), { scene, name: ENGINE_DEFAULT_MATERIAL_NAME });
  if (!result.ok) throw new Error(`The engine default material does not compile: ${result.diagnostics.map((row) => row.message).join("; ")}`);
  compiled.set(result.material, result);
  return result.material;
}

export function installEngineDefaultMaterial(scene: Scene): Material {
  const existing = scene.materials.find(isEngineDefaultMaterial);
  if (existing) {
    scene.defaultMaterial = existing;
    return existing;
  }
  const material = createEngineDefaultMaterial(scene);
  scene.defaultMaterial = material;
  return material;
}

/** Per default Material: whether its Scene asks it to emit (2D, a layer) and whether the Unlit viewport mode draws it. */
const emission = new WeakMap<Material, { emit: boolean; unlit: boolean }>();

function writeEmission(material: Material, state: { emit: boolean; unlit: boolean }): void {
  emission.set(material, state);
  // Unlit draws Base Color as it is and still adds the emission, which would show the checker twice as bright.
  compiled.get(material)!.setParameter(ENGINE_DEFAULT_EMISSION_PARAMETER, { kind: "float", value: state.emit && !state.unlit ? 1 : 0 });
}

/**
 * 2D scenes and Scene Layers have no lights, so a material-less primitive drawn with the lit default would be black. In
 * 2D and on a layer the default also emits its checker, so it shows its Base Color as the Unlit viewport mode (the
 * Scene Layer tab's) does; 3D stays purely lit.
 */
export function syncEngineDefaultMaterialEmission(scene: Scene, emit: boolean): void {
  const material = scene.materials.find(isEngineDefaultMaterial);
  if (material) writeEmission(material, { emit, unlit: emission.get(material)?.unlit ?? false });
}

/** Tells the default Material whether the Unlit viewport mode draws it (`ViewportShadingOverlay`); others are left alone. */
export function setEngineDefaultMaterialViewportUnlit(material: Material, unlit: boolean): void {
  if (!compiled.has(material)) return;
  const state = emission.get(material);
  if (state?.unlit === unlit) return;
  writeEmission(material, { emit: state?.emit ?? false, unlit });
}
