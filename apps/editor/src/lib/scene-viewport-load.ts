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
  resolvePixelArtSettings,
  type PixelArtOverrides,
  resolveWaterStyling,
  type WaterOverrides,
} from "@haptic/core";
import { holdEncodeQueuePause } from "../services/encode-queue-pause";

/**
 * Effect numbers a pass's program is built with: Occlusion Samples, Volumetric Steps, Volumetric Light Limit, Bloom
 * Kernel, and Bloom Scale, which scales that kernel.
 */
const PROGRAM_NUMBERS: ReadonlySet<string> = new Set(["samples", "steps", "maxLights", "kernel", "scale"]);

/** Shadow numbers a live shadow map takes as they are; the others size, count or choose the maps. */
const LIVE_SHADOW_NUMBERS: ReadonlySet<string> = new Set(["distance", "fadeFraction", "softness", "depthBias", "normalBias"]);

/** `settings` without its numbers that `live` names: what must compile or be allocated before the view shows again. */
function settingsStructure(settings: object, live: (key: string) => boolean): string {
  return JSON.stringify(settings, (key, value: unknown) => typeof value === "number" && live(key) ? undefined : value);
}

/**
 * Requested path changes enter the same shader/presentation barrier as other structural settings. `render` is the
 * project's rendering settings with this device's Scalability (`useRenderSettings`), so a Scalability change in Engine
 * Settings changes the key as a Project Settings edit does. A number of the Scene's own overrides that no program or
 * shadow map is built with (Bloom Weight, a CEL Threshold, the shadow Distance) is no path change: the view takes it live
 * with the Scene.
 */
export function sceneViewportRenderSettingsKey(
  render: RenderSettings | undefined,
  overrides?: CelShadingOverrides,
  shadowOverrides?: ShadowOverrides,
  environmentOverrides?: EnvironmentLightingOverrides,
  environmentSource: string | null = null,
  effectsOverrides?: RenderEffectsOverrides,
  pixelArtOverrides?: PixelArtOverrides,
  waterOverrides?: WaterOverrides,
): string {
  const project: Partial<RenderSettings> = render ?? {};
  return JSON.stringify({
    ...project,
    mode: project.mode ?? "pbr",
    effects: resolveRenderEffectsSettings(project.effects),
    // An effect the Scene's Post-Processing overrides turn on or off changes the plan as the project's do.
    sceneEffects: settingsStructure(resolveRenderEffectsSettings(project.effects, effectsOverrides), (key) => !PROGRAM_NUMBERS.has(key)),
    environmentLighting: {
      enabled: resolveEnvironmentLightingSettings(
        project.environmentLighting,
        environmentOverrides,
      ).enabled,
    },
    environmentSource,
    shadows: resolveShadowSettings(project.shadows),
    sceneShadows: settingsStructure(resolveShadowSettings(project.shadows, shadowOverrides), (key) => LIVE_SHADOW_NUMBERS.has(key)),
    ...(project.mode === "cel" ? {
      cel: resolveCelShadingSettings(project.cel),
      // Every CEL number and color is a uniform or an outline's own value.
      sceneCel: settingsStructure(resolveCelShadingSettings(project.cel, overrides), () => true),
    } : { cel: undefined }),
    // Whether the Scene draws Pixel Art, with or without outlines, and its picture's height build the view's chain; an
    // outline's width, tint and fade distances are read each frame.
    scenePixelArt: settingsStructure(resolvePixelArtSettings(project.pixelArt, pixelArtOverrides), (key) => key !== "height"),
    // A Scene's own Water Style may draw its water with another Material.
    sceneWater: resolveWaterStyling(project.water, waterOverrides),
  });
}

/**
 * Resource identity stays in the key; live environment scalars use latest defaults, and the view applies the Scene's
 * Post-Processing, Shadows and CEL overrides to the project's settings itself (`loadScene`).
 */
export function sceneViewportRenderSettings(
  key: string,
  environmentLighting?: EnvironmentLightingSettings,
): RenderSettings {
  const settings = JSON.parse(key) as RenderSettings & {
    environmentSource?: string | null;
    sceneEffects?: string;
    sceneShadows?: string;
    sceneCel?: string;
    scenePixelArt?: string;
    sceneWater?: unknown;
  };
  delete settings.environmentSource;
  delete settings.sceneEffects;
  delete settings.sceneShadows;
  delete settings.sceneCel;
  delete settings.scenePixelArt;
  delete settings.sceneWater;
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
