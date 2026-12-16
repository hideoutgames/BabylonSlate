import type { Scene } from "@babylonjs/core/scene";

/**
 * Variant swaps: a Material keeps drawing its previous Effect while a variant a change requested still compiles,
 * Babylon's `allowShaderHotSwapping`. Readiness probes never replace a drawn Effect. Inside `probeVariantSwaps(true, …)`
 * (a world view's steady frames) a swapping mesh is ready; otherwise (loading, presentation checks, previews) it is not
 * ready until its new variant is drawn.
 */
let tolerated = false;
let swaps = 0;

/** Runs `probe` with swapping meshes counted as ready (`tolerate`) or not. Nested scopes restore the outer one. */
export function probeVariantSwaps<T>(tolerate: boolean, probe: () => T): T {
  const outer = tolerated;
  tolerated = tolerate;
  try {
    return probe();
  } finally {
    tolerated = outer;
  }
}

export function variantSwapsTolerated(): boolean {
  return tolerated;
}

/** A probe found a mesh drawing its previous Effect. */
export function noteVariantSwap(): void {
  swaps += 1;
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
