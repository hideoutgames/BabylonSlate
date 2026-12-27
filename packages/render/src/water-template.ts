import type { Material } from "@babylonjs/core/Materials/material";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Scene } from "@babylonjs/core/scene";
import { waterStyleDefinition, type WaterShading } from "@haptic/core";
import { createWaterMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan, type CompiledMaterial } from "./material-compiler";
import { drawnWaterStyling } from "./render-settings";

const templates = new WeakMap<Scene, Map<WaterShading, CompiledMaterial>>();
/** The graph Materials that draw built-in water (`builtInWaterMaterial`), and the shading each draws. */
const builtInMaterials = new WeakMap<Material, WaterShading>();

/** Whether `material` (a base Material, not a variant of one) draws built-in water. */
export function isBuiltInWaterMaterial(material: Material): boolean {
  return builtInMaterials.has(material);
}

function compileBuiltInWater(scene: Scene, shading: WaterShading): CompiledMaterial {
  const lowered = lowerMaterialDocument(createWaterMaterialDocument("Water"));
  if (!lowered.ok) throw new Error("The built-in water Material did not lower.");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "Built-in Water" });
  if (!compiled.ok) throw new Error("The built-in water Material did not compile.");
  builtInMaterials.set(compiled.material, shading);
  return compiled;
}

/**
 * The graph Material built-in water draws with under the scene's Water Style, or under one of another `shading`. It is the water starter
 * (`createWaterMaterialDocument`, what Edit as Material creates) for the style's shading, compiled when a style first
 * needs it, once per Scene, and shared by every water mesh without a Custom Material: each mesh's asset, terrain,
 * contacts and blend reach the water nodes through its own `WaterNodeSurface`, and its variants through its own draw
 * wrappers. Every realistic style shares one. Disposed with the Scene.
 */
export function builtInWaterMaterial(scene: Scene, shading: WaterShading = waterStyleDefinition(drawnWaterStyling(scene).style).shading): NodeMaterial {
  let compiled = templates.get(scene);
  if (!compiled) {
    const owned = compiled = new Map<WaterShading, CompiledMaterial>();
    templates.set(scene, owned);
    scene.onDisposeObservable.addOnce(() => { for (const entry of owned.values()) entry.dispose(); });
  }
  let entry = compiled.get(shading);
  if (!entry) compiled.set(shading, entry = compileBuiltInWater(scene, shading));
  return entry.material;
}
