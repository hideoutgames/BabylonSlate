import {
  resolveShadowSettings,
  type ShadowOverrides,
  resolveCelShadingSettings,
  type CelShadingOverrides,
  type RenderSettings,
  resolveEnvironmentLightingSettings,
  normalizeEnvironmentLightingSettings,
  type EnvironmentLightingOverrides,
  type EnvironmentLightingSettings,
  resolveRenderEffectsSettings,
  type RenderEffectsOverrides,
  type RenderEffectsSettings,
} from "@haptic/core";
import { holdEncodeQueuePause } from "../services/encode-queue-pause";

/**
 * Effect numbers a pass's program is built with: Occlusion Samples, Volumetric Steps, Volumetric Light Limit, Bloom
 * Kernel, and Bloom Scale, which scales that kernel.
 */
const PROGRAM_NUMBERS: ReadonlySet<string> = new Set(["samples", "steps", "maxLights", "kernel", "scale"]);

/** Which effects run and how, without the numbers that only feed them: what must compile before the view shows again. */
function effectsStructure(effects: RenderEffectsSettings): string {
  return JSON.stringify(effects, (key, value: unknown) => typeof value === "number" && !PROGRAM_NUMBERS.has(key) ? undefined : value);
}

/**
 * Requested path changes enter the same shader/presentation barrier as other structural settings. `render` is the
 * project's rendering settings with this device's Scalability (`useRenderSettings`), so a Scalability change in Engine
 * Settings changes the key as a Project Settings edit does. A value of the Scene's Post-Processing overrides that no
 * program is built with (Bloom Weight) is no path change: the view takes it live with the Scene.
 */
export function sceneViewportRenderSettingsKey(
  render: RenderSettings | undefined,
  overrides?: CelShadingOverrides,
  shadowOverrides?: ShadowOverrides,
  environmentOverrides?: EnvironmentLightingOverrides,
  environmentSource: string | null = null,
  effectsOverrides?: RenderEffectsOverrides,
): string {
  const project: Partial<RenderSettings> = render ?? {};
  return JSON.stringify({
    ...project,
    mode: project.mode ?? "pbr",
    effects: resolveRenderEffectsSettings(project.effects),
    // An effect the Scene's Post-Processing overrides turn on or off changes the plan as the project's do.
    sceneEffects: effectsStructure(resolveRenderEffectsSettings(project.effects, effectsOverrides)),
    environmentLighting: {
      enabled: resolveEnvironmentLightingSettings(
        project.environmentLighting,
        environmentOverrides,
      ).enabled,
    },
    environmentSource,
    shadows: resolveShadowSettings(project.shadows, shadowOverrides),
    cel:
      project.mode === "cel"
        ? resolveCelShadingSettings(project.cel, overrides)
        : undefined,
  });
}

/**
 * Resource identity stays in the key; live environment scalars use latest defaults, and the view applies the Scene's
 * Post-Processing overrides to the project's effects itself (`loadScene`).
 */
export function sceneViewportRenderSettings(
  key: string,
  environmentLighting?: EnvironmentLightingSettings,
): RenderSettings {
  const settings = JSON.parse(key) as RenderSettings & {
    environmentSource?: string | null;
    sceneEffects?: string;
  };
  delete settings.environmentSource;
  delete settings.sceneEffects;
  return {
    ...settings,
    environmentLighting:
      normalizeEnvironmentLightingSettings(environmentLighting),
  };
}

export type SceneViewportLoadPhase =
  | "Preparing Scene"
  | "Loading Document"
  | "Collecting Assets"
  | "Realizing Scene"
  | "Loading Models"
  | "Compiling Shaders"
  | "Presenting First Frame";

/** First open / viewport remount for this engine generation — not gizmo apply. */
export function isSceneViewportRemountLoad(
  engineGeneration: number,
  completedGeneration: number,
): boolean {
  return engineGeneration !== completedGeneration;
}

import { waitForSceneLoadingPaint, type SceneLoadCount } from "@haptic/render/scene-load-readiness";

/** Two frame intervals at 60 Hz: a load that ran this long after its dialog painted has given the page paints. */
const PAINTED_LOAD_MS = 34;

export async function runSceneViewportBlockingLoad(options: {
  signal: AbortSignal;
  realize: () => void | Promise<void>;
  collect: () => Promise<void>;
  whenModelsReady: () => Promise<void>;
  /** `onCount` counts the warm-up's units as they compile. */
  warmShaders: (onCount: (count: SceneLoadCount) => void) => Promise<void>;
  presentFirstFrame: () => Promise<void>;
  onProgress: (value: number, phase: SceneViewportLoadPhase, count?: SceneLoadCount) => void;
  /** True when the caller already painted the loading modal (e.g. remount in useViewportEngine). */
  dialogAlreadyPainted?: boolean;
}): Promise<void> {
  options.signal.throwIfAborted();
  // Texture encodes compete with model parsing, texture decode and shader
  // compiles on few-core devices, so none starts while the dialog blocks.
  // Cancelling releases at once, even while a stage is still winding down.
  const releaseEncodes = holdEncodeQueuePause("scene-load");
  options.signal.addEventListener("abort", releaseEncodes, { once: true });
  try {
    await runBlockingLoadPhases(options);
  } finally {
    options.signal.removeEventListener("abort", releaseEncodes);
    releaseEncodes();
  }
}

async function runBlockingLoadPhases(options: Parameters<typeof runSceneViewportBlockingLoad>[0]): Promise<void> {
  options.onProgress(0, "Preparing Scene");
  if (!options.dialogAlreadyPainted) {
    await waitForSceneLoadingPaint(options.signal);
    options.signal.throwIfAborted();
  }
  const painted = performance.now();
  options.onProgress(10, "Collecting Assets");
  await options.collect();
  options.signal.throwIfAborted();
  options.onProgress(20, "Realizing Scene");
  await options.realize();
  options.signal.throwIfAborted();
  options.onProgress(45, "Loading Models");
  await options.whenModelsReady();
  options.signal.throwIfAborted();
  options.onProgress(70, "Compiling Shaders");
  await options.warmShaders((count) => options.onProgress(70, "Compiling Shaders", count));
  options.signal.throwIfAborted();
  options.onProgress(90, "Presenting First Frame");
  // Cached assets can finish all readiness work in one microtask batch. Give
  // the blocking phase a paint before a permitted frame can close the dialog;
  // a load that has run for frames since the dialog painted already had them.
  if (performance.now() - painted < PAINTED_LOAD_MS) {
    await waitForSceneLoadingPaint(options.signal);
    options.signal.throwIfAborted();
  }
  await options.presentFirstFrame();
  options.signal.throwIfAborted();
  options.onProgress(100, "Presenting First Frame");
}
