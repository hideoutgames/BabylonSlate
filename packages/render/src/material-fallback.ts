import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocumentCached, materialPinDefaultPropertyKey,
  type MaterialDocument, type MaterialDomain, type MaterialGraphNode } from "@haptic/shader-graph";
import { compileMaterialPlan, copyCompiledMaterial, materialCompileFailed, type CompiledMaterial } from "./material-compiler";

/** Checker cells along each UV axis: every engine primitive's face, sprite and element shows the whole pattern. */
const CELLS_PER_UV = 8;
const documents = new Map<MaterialDomain, MaterialDocument>();
const fallbacks = new WeakSet<Material>();

/**
 * The checkerboard as a graph of `domain`, so it draws wherever a Material of that domain does (a decal's projection,
 * a glyph, an element, a particle). It follows the UVs: a mesh without any lies in one cell, which is pink.
 */
function fallbackDocument(domain: MaterialDomain): MaterialDocument {
  const known = documents.get(domain);
  if (known) return known;
  const nodes: MaterialGraphNode[] = [];
  const edges: MaterialDocument["edges"] = [];
  /** Adds a node; `inputs` wires a pin to another node's output, or gives it a value. */
  const node = (id: string, type: string, inputs: Record<string, string | number[]> = {}, properties: Record<string, unknown> = {}) => {
    for (const [pin, input] of Object.entries(inputs)) {
      if (typeof input !== "string") { properties[materialPinDefaultPropertyKey(pin)] = input; continue; }
      const [sourceNodeId, sourcePinId = "out"] = input.split(".") as [string, string?];
      edges.push({ id: `${id}-${pin}`, sourceNodeId, sourcePinId, targetNodeId: id, targetPinId: pin });
    }
    nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  };
  // Particle and Text Outputs take a color with its alpha.
  const alpha = domain === "particle" || domain === "text";
  const color = (rgb: number[]) => ({ value: alpha ? [...rgb, 1] : rgb });
  node("uv", "input.uv");
  node("pairs", "math.multiply", { a: "uv.uv", b: [CELLS_PER_UV / 2, CELLS_PER_UV / 2] });
  node("within", "math.fract", { value: "pairs" });
  node("half", "math.step", { edge: [0.5, 0.5], value: "within" });
  node("axes", "vector.split", { value: "half" });
  node("differ", "math.subtract", { a: "axes.x", b: "axes.y" });
  node("odd", "math.abs", { value: "differ" });
  node("pink", alpha ? "const.vec4" : "const.color", {}, color([1, 0, 1]));
  node("black", alpha ? "const.vec4" : "const.color", {}, color([0, 0, 0]));
  node("checker", "math.mix", { a: "pink", b: "black", alpha: "odd" });
  node("output", `output.${domain}`, { [domain === "surface" || domain === "decal" ? "baseColor" : domain === "portal" ? "emissive" : "color"]: "checker" });
  const document: MaterialDocument = { ...createDefaultMaterialDocument("Material Fallback", domain), shadingModel: "unlit", twoSided: true, nodes, edges };
  documents.set(domain, document);
  return document;
}

/** Whether `material` is the checkerboard drawn instead of a Material that did not compile. */
export function isMaterialFallback(material: Material | null | undefined): boolean {
  return !!material && fallbacks.has(material);
}

/**
 * What draws instead of a Material of `domain` that does not compile: an unlit pink and black checkerboard, generated
 * here (no image). Null for a Post-Process Material: its pass is skipped, since a checkerboard would cover the game.
 */
export function createMaterialFallback(
  scene: Scene, domain: MaterialDomain, options: { unlit?: boolean; particlePreview?: boolean },
): CompiledMaterial | null {
  if (domain === "postProcess") return null;
  // A landscape's chunks draw a Surface Material with UVs of their own.
  const lowered = lowerMaterialDocumentCached(fallbackDocument(domain === "landscape" ? "surface" : domain), {}, options.unlit === true);
  if (!lowered.ok) return null;
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: `materialFallback:${domain}`, overlay: options.unlit, particlePreview: options.particlePreview });
  if (materialCompileFailed(compiled)) return null;
  fallbacks.add(compiled.material);
  return compiled;
}

/** Another Material that draws the checkerboard `shared`, its graph and program included: what it takes is a Material's own state. */
export function copyMaterialFallback(shared: CompiledMaterial): CompiledMaterial | null {
  const copy = copyCompiledMaterial(shared, { name: shared.material.name });
  if (copy) fallbacks.add(copy.material);
  return copy;
}
