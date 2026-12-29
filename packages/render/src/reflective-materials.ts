import type { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { MaterialParameterValue } from "@haptic/bridge";
import type { MaterialBuildPlan, MaterialOperand } from "@haptic/shader-graph";
import { setSceneReflectiveMaterials } from "./render-settings";

/*
 * Which Materials can show a Real-Time Reflection. The trace and the compose leave a pixel alone whose reflectance is
 * at most 0.04 (Babylon's threshold), and a non-metal of the default Specular, 0.5, writes just under it. So only a
 * metal or a higher Specular reflects: the Scene plans reflections once a Material that ever could has loaded
 * (`SceneEffectsInputs`), the trace idles while no mesh in view does now, and a geometry pass seeded from the scene's
 * depth draws these alone.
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
  return (plan.domain === "surface" || plan.domain === "landscape") && plan.shadingModel !== "unlit" && couldPass(plan);
}

/** Whether `plan`'s Metallic can pass 0 or its Specular the threshold's. */
function couldPass(plan: Pick<MaterialBuildPlan, "outputs" | "operations">): boolean {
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

/** What a Material that may ever reflect does with its parameters' values now; `ask` answers it anew after a write. */
type Reflection = { now: boolean; ask?: () => boolean; readonly scene: Scene };
/** Kept on the Material itself: a frame asks it of every mesh in view. */
const REFLECTION = Symbol("hapticReflection");
type ReflectiveMaterial = Material & { [REFLECTION]?: Reflection };
/** How many loaded Materials of a Scene reflect now: at 0 no view asks its meshes. */
const reflectingNow = new WeakMap<Scene, number>();

function setNow(reflection: Reflection, now: boolean): void {
  if (reflection.now === now) return;
  reflection.now = now;
  reflectingNow.set(reflection.scene, (reflectingNow.get(reflection.scene) ?? 0) + (now ? 1 : -1));
}

/**
 * Declares, as `material` is made, that what it draws may reflect (`planCouldReflect`). Its Scene plans reflections from
 * the first one on, for good: planned and idle they cost no frame time, while dropping them with the last such Material
 * would build the view's graph again each time an actor with one comes and goes.
 */
export function noteReflectiveMaterial(material: Material): void {
  if ((material as ReflectiveMaterial)[REFLECTION]) return;
  const scene = material.getScene();
  const reflection: Reflection = { now: false, scene };
  (material as ReflectiveMaterial)[REFLECTION] = reflection;
  setNow(reflection, true);
  setSceneReflectiveMaterials(scene);
  material.onDisposeObservable.addOnce(() => {
    reflection.ask = undefined;
    setNow(reflection, false);
  });
}

/**
 * Where only plain parameters decide whether `material` reflects (a Metallic parameter at 0), it reflects while `read`
 * gives one that does. Its owner calls `refreshReflection` after each write: the trace idles until a script raises one,
 * and runs in the frame it does.
 */
export function followReflectiveParameters(
  material: Material, plan: Pick<MaterialBuildPlan, "outputs" | "operations">, read: (name: string) => MaterialParameterValue | null,
): void {
  const reflection = (material as ReflectiveMaterial)[REFLECTION];
  if (!reflection) return;
  /** The parameter wired straight to `pin`, null where the pin is a constant, undefined for anything else. */
  const parameter = (pin: string): string | null | undefined => {
    const operand = plan.outputs[pin];
    if (!operand || operand.kind === "constant") return null;
    const operation = plan.operations.find(({ id }) => id === operand.operationId);
    if (operation?.nodeType.startsWith("const.")) return null;
    return operation?.nodeType === "param.float" && operation.properties.perInstance !== true && !operand.conversions?.length
      ? String(operation.properties.name ?? "").trim() : undefined;
  };
  const metallic = parameter("metallic"), specular = parameter("specular");
  if (metallic === undefined || specular === undefined) return;
  // A constant that reflects does so whatever the other pin's parameter holds.
  const constants = { ...plan.outputs };
  if (metallic !== null) constants.metallic = null;
  if (specular !== null) constants.specular = null;
  if (couldPass({ outputs: constants, operations: plan.operations })) return;
  const above = (name: string | null, limit: number): boolean => {
    if (name === null) return false;
    const value = read(name);
    return value?.kind !== "float" || !(value.value <= limit);
  };
  reflection.ask = () => above(metallic, 0) || above(specular, THRESHOLD_SPECULAR);
  refreshReflection(material);
}

/** Has `material` answer anew whether it reflects, after a write to its parameters. */
export function refreshReflection(material: Material): void {
  const reflection = (material as ReflectiveMaterial)[REFLECTION];
  if (reflection?.ask) setNow(reflection, reflection.ask());
}

/** Whether a mesh with `material` draws with one that may reflect, or with `now` that does; none is the default's, which never does. */
function reflects(material: Material | null, now: boolean): boolean {
  if (!material) return false;
  const reflection = (material as ReflectiveMaterial)[REFLECTION];
  if (reflection) return !now || reflection.now;
  if (material instanceof MultiMaterial) for (let index = 0; index < material.subMaterials.length; index++) if (reflects(material.subMaterials[index]!, now)) return true;
  return false;
}

/** Whether `mesh` draws with a Material that may ever reflect (`planCouldReflect`). */
export function couldReflect(mesh: AbstractMesh): boolean {
  return reflects(mesh.material, false);
}

/** Whether `mesh` may reflect as its Materials' parameters stand (`followReflectiveParameters`). */
export function mayReflectNow(mesh: AbstractMesh): boolean {
  return reflects(mesh.material, true);
}

/** Whether any of `meshes`, drawn in `scene`, may reflect now (`mayReflectNow`). */
export function anyReflectsNow(scene: Scene, meshes: readonly AbstractMesh[]): boolean {
  return (reflectingNow.get(scene) ?? 0) > 0 && meshes.some(mayReflectNow);
}
