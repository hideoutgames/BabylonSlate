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
import { UNITS_PER_METRE } from "@haptic/core";
import { compileMaterialPlan, type CompiledMaterial } from "./material-compiler";
import { sceneRenderingSettings } from "./render-settings";

const ENGINE_DEFAULT_MATERIAL_NAME = "engineDefaultMaterial";
/**
 * Checker cells per world unit: 25 cm cells (world units are centimetres), which fit the default primitives' sizes
 * (1.5 m box and plane, 10 m ground) at whole-metre positions.
 */
export const ENGINE_DEFAULT_CHECKER_CELLS_PER_UNIT = 4 / UNITS_PER_METRE;
/**
 * The checker's greys in sRGB: two close mid-greys, so a scene blocked out in primitives shows its light and shadow
 * rather than its pattern, and sunlit ground keeps clear of white.
 */
export const ENGINE_DEFAULT_CHECKER_GREYS = [166 / 255, 148 / 255] as const;
/**
 * How much brighter (in linear light) the greys are drawn where they reach the screen as they are, without PBR's lit
 * exposure: in CEL, in 2D, on a Scene Layer and in the Unlit viewport mode. The lighter one is then a new surface
 * Material's Base Color (0.8 in sRGB).
 */
export const ENGINE_DEFAULT_FLAT_BRIGHTNESS = 1.58;
const ENGINE_DEFAULT_BRIGHTNESS_PARAMETER = "Brightness";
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
  // Babylon's NodeMaterial build walks every path from the outputs to each block, not each block once, so a value read
  // by several nodes costs once per reader and the cost multiplies down the graph. Every value here feeds as few
  // nodes as possible: the Material is built for every Scene, Play session and preview.
  //
  // The pattern is computed, not sampled, so no mipmap averages it. Each axis is a triangle wave over a pair of cells,
  // +1 at an even cell's centre and -1 at an odd one's, crossing 0 at the edges with a slope of 2 per cell: twice
  // the distance to the nearest edge, signed by the cell. Scaled by the inverse of the pixel's footprint in cells
  // (fwidth) and clamped, it approximates the cell's ±1 box-filtered by the pixel, so a pixel straddling an edge mixes
  // the two greys while a cell's interior stays exactly ±1.
  node("position", "input.worldPosition");
  node("pairs", "math.multiply", { [materialPinDefaultPropertyKey("b")]: pin(ENGINE_DEFAULT_CHECKER_CELLS_PER_UNIT / 2) });
  wire("position", "position", "pairs", "a");
  node("phase", "math.add", { [materialPinDefaultPropertyKey("b")]: pin(0.25) });
  wire("pairs", "out", "phase", "a");
  node("inPair", "math.fract");
  wire("phase", "out", "inPair", "value");
  node("centred", "math.subtract", { [materialPinDefaultPropertyKey("b")]: pin(0.5) });
  wire("inPair", "out", "centred", "a");
  node("fromCentre", "math.abs");
  wire("centred", "out", "fromCentre", "value");
  node("slope", "math.multiply", { [materialPinDefaultPropertyKey("b")]: pin(4) });
  wire("fromCentre", "out", "slope", "a");
  node("triangle", "math.subtract", { [materialPinDefaultPropertyKey("a")]: pin(1) });
  wire("slope", "out", "triangle", "b");
  node("pairWidth", "derivative.fwidth");
  wire("phase", "out", "pairWidth", "value");
  node("cellWidth", "math.multiply", { [materialPinDefaultPropertyKey("b")]: pin(2) });
  wire("pairWidth", "out", "cellWidth", "a");
  node("width", "math.max", { [materialPinDefaultPropertyKey("b")]: pin(1e-4) });
  wire("cellWidth", "out", "width", "a");
  // The gain 1/width filters the edges; less 2/3 and floored at 0, it also fades the wave to 0 (the average grey) by a
  // footprint of a cell and a half, where a box filter would still ring. Reading the width once keeps its paths few.
  node("inverseWidth", "math.reciprocal");
  wire("width", "out", "inverseWidth", "value");
  node("gain", "math.subtract", { [materialPinDefaultPropertyKey("b")]: pin(2 / 3) });
  wire("inverseWidth", "out", "gain", "a");
  node("fadedGain", "math.max", { [materialPinDefaultPropertyKey("b")]: pin(0) });
  wire("gain", "out", "fadedGain", "a");
  node("scaled", "math.multiply");
  wire("triangle", "out", "scaled", "a");
  wire("fadedGain", "out", "scaled", "b");
  node("wave", "math.clamp", { [materialPinDefaultPropertyKey("min")]: pin(-1), [materialPinDefaultPropertyKey("max")]: pin(1) });
  wire("scaled", "out", "wave", "value");
  // The dominant axis of the world normal (ties go to X, then Y) takes a wave of 1, leaving the two in-plane waves, so
  // a face lying on a cell boundary never flickers between cells. Per axis in scalars: a Step on a vector, or a Float
  // widened to one, reads its input once per channel.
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
  node("zOverY", "math.subtract", { [materialPinDefaultPropertyKey("a")]: pin(1) });
  wire("yOverZ", "out", "zOverY", "b");
  node("alongZ", "math.multiply");
  wire("notX", "out", "alongZ", "a");
  wire("zOverY", "out", "alongZ", "b");
  node("waveAxes", "vector.split");
  wire("wave", "out", "waveAxes", "value");
  for (const axis of ["X", "Y", "Z"]) {
    node(`wave${axis}`, "math.mix", { [materialPinDefaultPropertyKey("b")]: pin(1) });
    wire("waveAxes", axis.toLowerCase(), `wave${axis}`, "a");
    wire(`along${axis}`, "out", `wave${axis}`, "alpha");
  }
  // The product of the three is the two in-plane waves': +1 where their cells agree (light), -1 where they differ
  // (dark), and towards 0 as either is filtered away.
  node("waveXY", "math.multiply");
  wire("waveX", "out", "waveXY", "a");
  wire("waveY", "out", "waveXY", "b");
  node("agreement", "math.multiply");
  wire("waveXY", "out", "agreement", "a");
  wire("waveZ", "out", "agreement", "b");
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
  node("brightness", "param.float", { name: ENGINE_DEFAULT_BRIGHTNESS_PARAMETER, value: [1] });
  node("shown", "math.multiply");
  wire("checker", "out", "shown", "a");
  wire("brightness", "out", "shown", "b");
  wire("shown", "out", "output", "baseColor");
  node("emission", "param.float", { name: ENGINE_DEFAULT_EMISSION_PARAMETER, value: [0] });
  node("glow", "math.multiply");
  wire("shown", "out", "glow", "a");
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
  const { material } = result;
  compiled.set(material, result);
  const { listeners, mode } = sceneRenderingSettings(scene);
  const follow = (next: typeof mode) => writeLook(material, { cel: next === "cel" });
  listeners.add(follow);
  material.onDisposeObservable.addOnce(() => listeners.delete(follow));
  follow(mode);
  return material;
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

/** How a default Material is drawn: in CEL, asked by its Scene to emit (2D, a layer), or by the Unlit viewport mode. */
type DefaultLook = { cel: boolean; emit: boolean; unlit: boolean };
const looks = new WeakMap<Material, DefaultLook>();

function writeLook(material: Material, change: Partial<DefaultLook>): void {
  const look = { cel: false, emit: false, unlit: false, ...looks.get(material), ...change };
  looks.set(material, look);
  const { setParameter } = compiled.get(material)!;
  // Unlit draws Base Color as it is and still adds the emission, which would show the checker twice as bright.
  setParameter(ENGINE_DEFAULT_EMISSION_PARAMETER, { kind: "float", value: look.emit && !look.unlit ? 1 : 0 });
  setParameter(ENGINE_DEFAULT_BRIGHTNESS_PARAMETER, { kind: "float", value: look.cel || look.emit || look.unlit ? ENGINE_DEFAULT_FLAT_BRIGHTNESS : 1 });
}

/**
 * 2D scenes and Scene Layers have no lights, so a material-less primitive drawn with the lit default would be black. In
 * 2D and on a layer the default also emits its checker, so it shows its Base Color as the Unlit viewport mode (the
 * Scene Layer tab's) does; 3D stays purely lit.
 */
export function syncEngineDefaultMaterialEmission(scene: Scene, emit: boolean): void {
  const material = scene.materials.find(isEngineDefaultMaterial);
  if (material) writeLook(material, { emit });
}

/** Tells the default Material whether the Unlit viewport mode draws it (`ViewportShadingOverlay`); others are left alone. */
export function setEngineDefaultMaterialViewportUnlit(material: Material, unlit: boolean): void {
  if (compiled.has(material) && looks.get(material)?.unlit !== unlit) writeLook(material, { unlit });
}
