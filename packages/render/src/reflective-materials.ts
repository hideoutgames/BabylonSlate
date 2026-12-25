import type { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { MaterialBuildPlan, MaterialOperand } from "@haptic/shader-graph";
import { setSceneReflectiveMaterials } from "./render-settings";

/*
 * Which Materials can show a Real-Time Reflection. The trace and the compose leave a pixel alone whose reflectance is
 * at most 0.04 (Babylon's threshold), and a non-metal of the default Specular, 0.5, writes just under it. So only a
 * metal or a higher Specular reflects: the Scene plans reflections while one is loaded (`SceneEffectsInputs`), the
 * trace idles while none is in view, and a geometry pass seeded from the scene's depth draws these alone.
 */

/** The Specular whose reflectance (0.08 times it) is the reflections' threshold. */
const THRESHOLD_SPECULAR = 0.5;

/**
 * Whether a surface drawn with `plan` could ever reflect: its Metallic can pass 0, or its Specular 0.5. It asks what
 * the graph allows, not what a parameter holds now: a parameter, a texture or anything else computed counts, since a
 * script, an override or an instance may raise it without a new plan. Only a constant is known: a literal, a constant
 * node, and a product with a constant 0 (an imported non-metal's factor times its texture).
 */
export function planCouldReflect(plan: Pick<MaterialBuildPlan, "domain" | "shadingModel" | "outputs" | "operations">): boolean {
  if ((plan.domain !== "surface" && plan.domain !== "landscape") || plan.shadingModel === "unlit") return false;
  const highest = (operand: MaterialOperand | null | undefined, unset: number): number => {
    if (!operand) return unset;
    if (operand.kind === "constant") return Math.max(...operand.value);
    const operation = plan.operations.find(({ id }) => id === operand.operationId);
    const value = operation?.properties.value;
    if (operation?.nodeType.startsWith("const.") && Array.isArray(value)) return Math.max(...(value as number[]));
    if (operation?.nodeType === "math.multiply" && Object.values(operation.inputs).some((input) => isZero(input))) return 0;
    return Infinity;
  };
  const isZero = (operand: MaterialOperand): boolean => {
    if (operand.kind === "constant") return operand.value.every((component) => component === 0);
    const operation = plan.operations.find(({ id }) => id === operand.operationId);
    const value = operation?.properties.value;
    return !!operation?.nodeType.startsWith("const.") && Array.isArray(value) && value.length > 0 && value.every((component) => component === 0);
  };
  return highest(plan.outputs.metallic, 0) > 0 || highest(plan.outputs.specular, THRESHOLD_SPECULAR) > THRESHOLD_SPECULAR;
}

/**
 * How long a Scene keeps planning reflections once its last reflective Material is gone, in milliseconds. A plan change
 * builds the view's graph again, so an actor with a Material copy of its own that despawns and spawns again would
 * otherwise rebuild it each time.
 */
export const REFLECTIVE_RELEASE_MS = 10_000;

const reflective = new WeakSet<Material>();
/** The loaded reflective Materials of each Scene, and the wait after the last one went. */
type SceneReflective = { readonly loaded: Set<Material>; release?: ReturnType<typeof setTimeout> };
const scenes = new WeakMap<Scene, SceneReflective>();

function followScene(scene: Scene): SceneReflective {
  const state: SceneReflective = { loaded: new Set() };
  scenes.set(scene, state);
  scene.onDisposeObservable.addOnce(() => { clearTimeout(state.release); scenes.delete(scene); });
  return state;
}

/** Declares, as `material` is made, that what it draws may reflect (`planCouldReflect`), until it is disposed. */
export function noteReflectiveMaterial(material: Material): void {
  if (reflective.has(material)) return;
  reflective.add(material);
  const scene = material.getScene();
  const state = scenes.get(scene) ?? followScene(scene);
  state.loaded.add(material);
  clearTimeout(state.release);
  setSceneReflectiveMaterials(scene, true);
  material.onDisposeObservable.addOnce(() => {
    state.loaded.delete(material);
    if (state.loaded.size > 0 || scene.isDisposed || scenes.get(scene) !== state) return;
    state.release = setTimeout(() => setSceneReflectiveMaterials(scene, false), REFLECTIVE_RELEASE_MS);
  });
}

/** Whether `mesh` draws with a Material that may reflect; one with none draws the default, which does not. */
export function couldReflect(mesh: AbstractMesh): boolean {
  const material = mesh.material;
  if (!material) return false;
  return material instanceof MultiMaterial
    ? material.subMaterials.some((part) => part !== null && reflective.has(part))
    : reflective.has(material);
}
