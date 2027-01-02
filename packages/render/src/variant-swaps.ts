import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

/**
 * Variant swaps: a Material keeps drawing its previous Effect while a variant a change requested still compiles,
 * Babylon's `allowShaderHotSwapping`. Readiness probes never replace a drawn Effect. Inside `probeVariantSwaps(true, …)`
 * (a world view's steady frames) a swapping mesh is ready; otherwise (loading, presentation checks, previews) it is not
 * ready until its new variant is drawn.
 */
let tolerated = false;
let swaps = 0;
let unnamedSwaps = 0;
let swapping: Set<AbstractMesh> | undefined;

/** Runs `probe` with swapping meshes counted as ready (`tolerate`) or not. Nested scopes restore the outer one. */
export function probeVariantSwaps<T>(tolerate: boolean, probe: () => T): T {
  const outer = enterVariantSwaps(tolerate);
  try {
    return probe();
  } finally {
    leaveVariantSwaps(outer);
  }
}

/** Starts such a scope without a function to run in it, for what every frame asks; what it returns ends it (`leaveVariantSwaps`). */
export function enterVariantSwaps(tolerate: boolean): boolean {
  const outer = tolerated;
  tolerated = tolerate;
  return outer;
}

export function leaveVariantSwaps(outer: boolean): void {
  tolerated = outer;
}

export function variantSwapsTolerated(): boolean {
  return tolerated;
}

/**
 * A probe found `mesh` drawing its previous Effect, or hidden until its first one is ready; without a mesh, something
 * else that waits (a shadow map for its casters, a sky's light), which the next probe asks every mesh for.
 */
export function noteVariantSwap(mesh?: AbstractMesh): void {
  swaps += 1;
  if (mesh && swapping) swapping.add(mesh);
  else unnamedSwaps += 1;
}

/** Runs `probe` and leaves in `meshes` those it found swapping; false when it also found a swap no mesh names. */
export function collectSwappingMeshes(meshes: Set<AbstractMesh>, probe: () => void): boolean {
  const outer = swapping, unnamed = unnamedSwaps;
  meshes.clear();
  swapping = meshes;
  try {
    probe();
  } finally {
    swapping = outer;
    if (outer) for (const mesh of meshes) outer.add(mesh);
  }
  return unnamedSwaps === unnamed;
}

/** Monotonic count of swaps probes found; a probe compares it before and after. */
export function variantSwapCount(): number {
  return swaps;
}

const previousEffectScenes = new WeakSet<Scene>();

/**
 * Marks a world Scene (editor world view, Play, the exported player, Preview Build): its world views draw a Material's
 * previous Effect while its changed variant compiles. Previews and thumbnails wait for the new variant.
 */
export function setSceneBindsPreviousEffects(scene: Scene): void {
  previousEffectScenes.add(scene);
}

/** Whether a world view of the Scene may draw a Material's previous Effect while its changed variant compiles. */
export function sceneBindsPreviousEffects(scene: Scene): boolean {
  return previousEffectScenes.has(scene);
}

/**
 * Particle systems in a world view's steady frames. A particle system has no previous Effect to keep drawing: Babylon
 * draws nothing for one that is not ready. So a tolerant probe (a world view's steady frame) passes over an unready
 * system (a spawned effect whose Material, programs or textures are still preparing) and over the Scene readiness
 * checks its preparation adds: the system simply does not draw until it is ready, and the rest of the world keeps
 * presenting. Every other probe (a load, a presentation, a preview) still waits for it. No swap is counted: nothing is
 * hidden that a later round must reveal.
 */
const steadyTolerated = new WeakSet<object>();

/** Marks a Scene readiness check (`Scene.addIsReadyCheck`) that a tolerant probe passes over. Returns `check`. */
export function toleratedInSteadyFrames<T extends object>(check: T): T {
  steadyTolerated.add(check);
  return check;
}

/** Whether a probe passes over `check` when it is not ready: a tolerant one, and a check its owner marked. */
export function steadyFrameTolerates(check: object): boolean {
  return tolerated && steadyTolerated.has(check);
}

/**
 * Runs a probe of `scene`'s passes or render targets with their own particle checks (Babylon's ObjectRenderer asks
 * every particle system of its list) left out while the probe is tolerant: the scene probe (`isSceneFrameReady`)
 * decides about particle systems, tolerating an unready one in steady frames.
 */
export function withSteadyParticleChecks<T>(scene: Scene, probe: () => T): T {
  if (!tolerated || !scene.particlesEnabled) return probe();
  scene.particlesEnabled = false;
  try {
    return probe();
  } finally {
    scene.particlesEnabled = true;
  }
}
